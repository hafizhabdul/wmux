use serde::{Deserialize, Serialize};
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, SystemTime};
use tauri::ipc::Channel;
use tracing::{debug, info, warn};

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum AgentState {
    /// No agent detected, or quiet >30s, or last event is non-stateful
    Idle,
    /// Claude is actively processing (last event = user, OR assistant streaming)
    Working,
    /// Claude is waiting for permission / explicit input from user
    NeedsInput,
    /// Claude finished a turn — last event = assistant, settled, no new user event
    Done,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentEvent {
    pub tab_id: String,
    pub state: AgentState,
    pub project_dir: Option<String>,
    pub session_id: Option<String>,
    /// Which agent the freshest session belongs to:
    /// "claude" | "codex" | "gemini" | "opencode". None until a session is seen.
    pub agent: Option<String>,
}

/// Convert a cwd to its Claude Code project slug.
/// Each of `:`, `\`, `/`, `_`, ` ` becomes `-` (matches Claude's convention).
pub fn cwd_to_claude_slug(cwd: &str) -> String {
    cwd.chars()
        .map(|c| match c {
            ':' | '\\' | '/' | '_' | ' ' => '-',
            c => c,
        })
        .collect()
}

fn claude_projects_root() -> Option<PathBuf> {
    let home = std::env::var("USERPROFILE").ok()?;
    Some(PathBuf::from(home).join(".claude").join("projects"))
}

fn codex_sessions_root() -> Option<PathBuf> {
    if let Ok(home) = std::env::var("CODEX_HOME") {
        return Some(PathBuf::from(home).join("sessions"));
    }
    let home = std::env::var("USERPROFILE").ok()?;
    Some(PathBuf::from(home).join(".codex").join("sessions"))
}

fn latest_jsonl(project_dir: &PathBuf) -> Option<(PathBuf, SystemTime)> {
    std::fs::read_dir(project_dir)
        .ok()?
        .filter_map(Result::ok)
        .filter(|e| {
            e.path()
                .extension()
                .map(|x| x == "jsonl")
                .unwrap_or(false)
        })
        .filter_map(|e| {
            let mt = e.metadata().ok()?.modified().ok()?;
            Some((e.path(), mt))
        })
        .max_by_key(|(_, mt)| *mt)
}

fn session_id_from_path(p: &PathBuf) -> Option<String> {
    p.file_stem().and_then(|s| s.to_str()).map(String::from)
}

fn codex_session_id_from_path(p: &PathBuf) -> Option<String> {
    let stem = p.file_stem()?.to_str()?;
    stem.rsplit('-').next().map(String::from)
}

/// Read the last non-empty line of a file efficiently by seeking from the end.
fn read_last_line(path: &PathBuf) -> Option<String> {
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    if len == 0 {
        return None;
    }
    // Read up to last 8 KB (one JSONL line should fit even for messy assistant events)
    let chunk = 8192u64.min(len);
    f.seek(SeekFrom::End(-(chunk as i64))).ok()?;
    let mut buf = vec![0u8; chunk as usize];
    f.read_exact(&mut buf).ok()?;
    let s = String::from_utf8_lossy(&buf);
    s.lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .map(String::from)
}

/// Parse `type` field from a JSONL line.
fn event_type(line: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(line).ok()?;
    v.get("type")?.as_str().map(String::from)
}

fn codex_session_cwd(path: &PathBuf) -> Option<String> {
    let content = std::fs::read_to_string(path).ok()?;
    for line in content.lines().take(20) {
        if !line.contains("\"session_meta\"") {
            continue;
        }
        let v: serde_json::Value = serde_json::from_str(line).ok()?;
        return v.get("payload")?.get("cwd")?.as_str().map(String::from);
    }
    None
}

fn collect_jsonl_recursive(root: &PathBuf) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(root) else { return out };
    for entry in entries.filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.is_dir() {
            out.extend(collect_jsonl_recursive(&path));
        } else if path.extension().and_then(|x| x.to_str()) == Some("jsonl") {
            out.push(path);
        }
    }
    out
}

fn latest_codex_for_cwd(cwd: &str) -> Option<(PathBuf, SystemTime)> {
    let root = codex_sessions_root()?;
    let cwd_norm = normalize_path_for_match(cwd);
    collect_jsonl_recursive(&root)
        .into_iter()
        .filter_map(|path| {
            let session_cwd = codex_session_cwd(&path)?;
            if normalize_path_for_match(&session_cwd) != cwd_norm {
                return None;
            }
            let mt = std::fs::metadata(&path).ok()?.modified().ok()?;
            Some((path, mt))
        })
        .max_by_key(|(_, mt)| *mt)
}

fn normalize_path_for_match(path: &str) -> String {
    path.trim_end_matches(['\\', '/'])
        .replace('/', "\\")
        .to_ascii_lowercase()
}

/// Derive agent state from latest JSONL event + age.
fn derive_state(last_event_type: Option<&str>, age: Duration) -> AgentState {
    // No event ever recorded → idle
    let Some(et) = last_event_type else {
        return AgentState::Idle;
    };

    // Very stale (>60s with no activity) → idle regardless of last event
    if age > Duration::from_secs(60) {
        return AgentState::Idle;
    }

    match et {
        // User just sent input → Claude is processing
        "user" => AgentState::Working,
        // Assistant message — fresh (<4s) means streaming chunk; stale means turn done
        "assistant" => {
            if age < Duration::from_secs(4) {
                AgentState::Working
            } else {
                AgentState::Done
            }
        }
        // Permission mode change — likely Claude wants approval
        "permission-mode" => AgentState::NeedsInput,
        // File edits / snapshots are part of Claude working
        "file-history-snapshot" => AgentState::Working,
        // Non-stateful events: ignore, treat as Done if recent else Idle
        // (ai-title, last-prompt, attachment, etc.)
        _ => {
            if age < Duration::from_secs(8) {
                AgentState::Done
            } else {
                AgentState::Idle
            }
        }
    }
}

fn derive_codex_state(last_line: Option<&str>, age: Duration) -> AgentState {
    let Some(line) = last_line else {
        return AgentState::Idle;
    };
    if age > Duration::from_secs(60) {
        return AgentState::Idle;
    }
    let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else {
        return AgentState::Idle;
    };
    let top_type = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
    match top_type {
        "turn_context" | "session_meta" => AgentState::Working,
        "response_item" => {
            let payload_type = v
                .get("payload")
                .and_then(|p| p.get("type"))
                .and_then(|x| x.as_str())
                .unwrap_or("");
            match payload_type {
                "function_call" | "function_call_output" => AgentState::Working,
                "message" => {
                    let role = v
                        .get("payload")
                        .and_then(|p| p.get("role"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("");
                    if role == "user" || age < Duration::from_secs(4) {
                        AgentState::Working
                    } else {
                        AgentState::Done
                    }
                }
                _ => {
                    if age < Duration::from_secs(8) {
                        AgentState::Working
                    } else {
                        AgentState::Done
                    }
                }
            }
        }
        "event_msg" => {
            let payload_type = v
                .get("payload")
                .and_then(|p| p.get("type"))
                .and_then(|x| x.as_str())
                .unwrap_or("");
            match payload_type {
                "task_started" => AgentState::Working,
                "token_count" => {
                    if age < Duration::from_secs(4) {
                        AgentState::Working
                    } else {
                        AgentState::Done
                    }
                }
                "turn_aborted" => AgentState::NeedsInput,
                _ => {
                    if age < Duration::from_secs(8) {
                        AgentState::Working
                    } else {
                        AgentState::Done
                    }
                }
            }
        }
        _ => {
            if age < Duration::from_secs(8) {
                AgentState::Working
            } else {
                AgentState::Done
            }
        }
    }
}

// ---- Gemini CLI ----
//
// Format verified against google-gemini/gemini-cli v0.73.0 (npm
// @google/gemini-cli-core 0.73.0):
// - packages/core/src/utils/paths.ts: `homedir()` = $GEMINI_CLI_HOME or os.homedir();
//   GEMINI_DIR = ".gemini".
// - packages/core/src/config/storage.ts: project temp dir = `~/.gemini/tmp/<id>`, where
//   <id> is the short slug from `~/.gemini/projects.json` (ProjectRegistry). Older
//   installs used `sha256(projectRoot)` hex as <id> (`performMigration` moves those).
// - packages/core/src/config/projectRegistry.ts: projects.json =
//   `{ "projects": { "<path.resolve(root), lowercased on win32>": "<slug [a-z0-9-]+>" } }`.
// - packages/core/src/services/chatRecordingService.ts + chatRecordingTypes.ts: chats live
//   in `<tmp>/<id>/chats/session-<YYYY-MM-DDTHH-MM>-<8 char id>.jsonl` (subagents nest
//   one dir deeper; ignored here). JSONL: line 1 = metadata {sessionId, projectHash,..},
//   then one MessageRecord per line ({id, timestamp, type: user|gemini|info|error|warning,
//   content, toolCalls?}) interleaved with `{"$set":..}` / `{"$patch":..}` /
//   `{"$rewindTo":..}` bookkeeping lines. Legacy `.json` files hold one whole
//   ConversationRecord ({sessionId, .., messages: [..]}).
// - geminiChat.js: the gemini message is recorded after the stream ends; its tool calls
//   are written with status "scheduled" and rewritten on completion with the scheduler
//   status (success | error | cancelled). "awaiting_approval" exists in the Status type
//   but v0.73.0 does not persist it, so a pending approval reads as Working.

fn gemini_root() -> Option<PathBuf> {
    let home = std::env::var("GEMINI_CLI_HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()?;
    Some(PathBuf::from(home).join(".gemini"))
}

/// Look up a cwd's slug in Gemini's `projects.json`. The slug is validated to Gemini's own
/// `[a-z0-9-]+` schema, so a tampered registry can't point us outside `~/.gemini/tmp`.
fn gemini_registry_slug(registry_json: &str, cwd: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(registry_json).ok()?;
    let want = normalize_path_for_match(cwd);
    v.get("projects")?
        .as_object()?
        .iter()
        .find(|(path, _)| normalize_path_for_match(path) == want)
        .and_then(|(_, slug)| slug.as_str())
        .filter(|s| {
            !s.is_empty()
                && s.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
        .map(String::from)
}

/// Legacy Gemini project id: sha256 hex of the project root as Node's `path.resolve`
/// prints it (backslashes on Windows, no trailing separator).
fn gemini_legacy_hash(cwd: &str) -> String {
    use sha2::{Digest, Sha256};
    let root = cwd.replace('/', "\\");
    let root = root.trim_end_matches('\\');
    // keep "C:\" a valid drive root
    let root = if root.ends_with(':') { format!("{root}\\") } else { root.to_string() };
    format!("{:x}", Sha256::digest(root.as_bytes()))
}

/// `chats` dirs that may hold this cwd's Gemini sessions (slug dir first, legacy hash dir).
fn gemini_chat_dirs(gemini_root: &std::path::Path, cwd: &str) -> Vec<PathBuf> {
    let tmp = gemini_root.join("tmp");
    let mut dirs = Vec::new();
    if let Some(slug) = std::fs::read_to_string(gemini_root.join("projects.json"))
        .ok()
        .and_then(|j| gemini_registry_slug(&j, cwd))
    {
        dirs.push(tmp.join(slug).join("chats"));
    }
    dirs.push(tmp.join(gemini_legacy_hash(cwd)).join("chats"));
    dirs
}

fn latest_gemini_for_cwd(cwd: &str) -> Option<(PathBuf, SystemTime)> {
    let root = gemini_root()?;
    gemini_chat_dirs(&root, cwd)
        .iter()
        .filter_map(|dir| std::fs::read_dir(dir).ok())
        .flat_map(|rd| rd.filter_map(Result::ok))
        .filter(|e| {
            let name = e.file_name();
            let name = name.to_string_lossy();
            name.starts_with("session-") && (name.ends_with(".jsonl") || name.ends_with(".json"))
        })
        .filter_map(|e| {
            let md = e.metadata().ok()?;
            md.is_file().then_some(())?;
            Some((e.path(), md.modified().ok()?))
        })
        .max_by_key(|(_, mt)| *mt)
}

/// Read at most the last `max` bytes of a file (lossy UTF-8).
fn read_tail(path: &PathBuf, max: u64) -> Option<String> {
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let chunk = max.min(len);
    f.seek(SeekFrom::End(-(chunk as i64))).ok()?;
    let mut buf = vec![0u8; chunk as usize];
    f.read_exact(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

/// Last MessageRecord of a Gemini session file + its sessionId.
/// `jsonl`: scan lines from the end, skipping `$set`/`$patch`/`$rewindTo` bookkeeping
/// and a possibly truncated first line. Legacy `.json`: `messages.last()`.
fn gemini_last_message(content: &str, jsonl: bool) -> Option<serde_json::Value> {
    if !jsonl {
        let v: serde_json::Value = serde_json::from_str(content).ok()?;
        return v.get("messages")?.as_array()?.last().cloned();
    }
    content.lines().rev().find_map(|line| {
        let v: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
        let is_msg = v.get("id").is_some_and(|x| x.is_string())
            && v.get("type").is_some_and(|x| x.is_string())
            && v.get("$patch").is_none();
        is_msg.then_some(v)
    })
}

fn gemini_session_id(path: &PathBuf, jsonl: bool) -> Option<String> {
    let first = if jsonl {
        use std::io::BufRead;
        let f = std::fs::File::open(path).ok()?;
        std::io::BufReader::new(f).lines().next()?.ok()?
    } else {
        std::fs::read_to_string(path).ok()?
    };
    let v: serde_json::Value = serde_json::from_str(&first).ok()?;
    v.get("sessionId")?.as_str().map(String::from)
}

fn derive_gemini_state(last_msg: Option<&serde_json::Value>, age: Duration) -> AgentState {
    let Some(msg) = last_msg else {
        return AgentState::Idle;
    };
    if age > Duration::from_secs(60) {
        return AgentState::Idle;
    }
    match msg.get("type").and_then(|x| x.as_str()).unwrap_or("") {
        // Prompt recorded, model response not yet (it's written when the stream ends).
        "user" => AgentState::Working,
        "gemini" => {
            let statuses: Vec<&str> = msg
                .get("toolCalls")
                .and_then(|x| x.as_array())
                .map(|calls| {
                    calls
                        .iter()
                        .filter_map(|c| c.get("status")?.as_str())
                        .collect()
                })
                .unwrap_or_default();
            if statuses.contains(&"awaiting_approval") {
                AgentState::NeedsInput
            } else if statuses.contains(&"cancelled") {
                // user declined / aborted a tool → turn over, ball in user's court
                AgentState::NeedsInput
            } else if !statuses.is_empty() {
                // scheduled/executing, or finished and results are going back to the model
                AgentState::Working
            } else if age < Duration::from_secs(4) {
                AgentState::Working
            } else {
                AgentState::Done
            }
        }
        // info / error / warning
        _ => {
            if age < Duration::from_secs(8) {
                AgentState::Done
            } else {
                AgentState::Idle
            }
        }
    }
}

// ---- OpenCode ----
//
// Format verified against anomalyco/opencode (formerly sst/opencode) v1.19.6. Current
// OpenCode keeps sessions in SQLite, NOT the old `storage/session/**.json` tree (that
// layout is only read by the one-time migrations in packages/opencode/src/storage/storage.ts,
// so pre-SQLite installs are not supported here):
// - packages/core/src/global.ts: data dir = `xdg-basedir` xdgData + "opencode" =
//   $XDG_DATA_HOME or `~/.local/share` (on Windows too) + `/opencode`.
// - packages/core/src/database/database.ts: DB = $OPENCODE_DB (absolute, or relative to
//   the data dir) else `<data>/opencode.db` for the latest/beta/prod channels (other
//   channels use `opencode-<channel>.db`, not handled). WAL journal mode.
// - packages/core/src/session/sql.ts: tables `session(id, parent_id, directory,
//   time_archived, ..)`, `message(id, session_id, time_created, time_updated, data JSON)`,
//   `part(id, message_id, session_id, time_created, time_updated, data JSON)`.
// - packages/core/src/database/path.ts: on win32 `directory` is stored with `/` separators.
// - packages/schema/src/v1/session.ts: message data = User {role:"user"} | Assistant
//   {role:"assistant", time:{created, completed?}, error?:{name}, finish?}; tool part
//   data = {type:"tool", state:{status: pending|running|completed|error}}.
// - packages/opencode/src/session/prompt.ts: the agent loop keeps going while the last
//   assistant `finish` is "tool-calls" or "unknown". Permission prompts are in-memory
//   only, so a pending approval reads as Working.

fn opencode_db_path() -> Option<PathBuf> {
    let data = match std::env::var("XDG_DATA_HOME") {
        Ok(d) if !d.is_empty() => PathBuf::from(d),
        _ => PathBuf::from(std::env::var("USERPROFILE").ok()?)
            .join(".local")
            .join("share"),
    }
    .join("opencode");
    match std::env::var("OPENCODE_DB") {
        Ok(db) if db == ":memory:" => None,
        Ok(db) if !db.is_empty() => Some(data.join(db)), // join keeps absolute paths as-is
        _ => Some(data.join("opencode.db")),
    }
}

struct OpenCodeLatest {
    session_id: String,
    message: String,
    parts: Vec<String>,
    updated_ms: i64,
}

// Pick the root session whose newest message is newest (one index seek per
// session on message(session_id, time_created, id)), then read that session's
// newest message. A plain JOIN + ORDER BY m.time_created walks every message
// of every session in the folder and sorts them in a temp B-tree, every tick.
const OPENCODE_LATEST_SQL: &str =
    "SELECT m.id, m.session_id, m.data, m.time_updated FROM message m \
     WHERE m.session_id = ( \
       SELECT s.id FROM session s \
       WHERE s.parent_id IS NULL AND s.time_archived IS NULL \
         AND rtrim(lower(replace(s.directory, '\\', '/')), '/') = ?1 \
       ORDER BY (SELECT x.time_created FROM message x WHERE x.session_id = s.id \
                 ORDER BY x.time_created DESC LIMIT 1) DESC LIMIT 1) \
     ORDER BY m.time_created DESC, m.id DESC LIMIT 1";

/// Newest top-level session message for `cwd` in an OpenCode DB, with its parts.
fn query_opencode(db: &std::path::Path, cwd: &str) -> rusqlite::Result<Option<OpenCodeLatest>> {
    use rusqlite::{params, OpenFlags, OptionalExtension};
    let conn = rusqlite::Connection::open_with_flags(
        db,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(Duration::from_millis(200))?;
    let dir = normalize_path_for_match(cwd).replace('\\', "/");
    let row = conn
        .query_row(
            OPENCODE_LATEST_SQL,
            params![dir],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                ))
            },
        )
        .optional()?;
    let Some((message_id, session_id, message, msg_updated)) = row else {
        return Ok(None);
    };
    let mut stmt = conn.prepare("SELECT data, time_updated FROM part WHERE message_id = ?1")?;
    let mut parts = Vec::new();
    let mut updated_ms = msg_updated;
    for row in stmt.query_map(params![message_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    })? {
        let (data, t) = row?;
        updated_ms = updated_ms.max(t);
        parts.push(data);
    }
    Ok(Some(OpenCodeLatest { session_id, message, parts, updated_ms }))
}

fn derive_opencode_state(message: &str, parts: &[String], age: Duration) -> AgentState {
    if age > Duration::from_secs(60) {
        return AgentState::Idle;
    }
    let Ok(msg) = serde_json::from_str::<serde_json::Value>(message) else {
        return AgentState::Idle;
    };
    if msg.get("role").and_then(|x| x.as_str()) == Some("user") {
        return AgentState::Working;
    }
    let tool_running = parts.iter().any(|p| {
        serde_json::from_str::<serde_json::Value>(p).is_ok_and(|v| {
            v.get("type").and_then(|x| x.as_str()) == Some("tool")
                && matches!(
                    v.get("state").and_then(|s| s.get("status")).and_then(|x| x.as_str()),
                    Some("pending" | "running")
                )
        })
    });
    let completed = msg.get("time").and_then(|t| t.get("completed")).is_some_and(|c| !c.is_null());
    if tool_running || !completed {
        return AgentState::Working;
    }
    if let Some(err) = msg.get("error").filter(|e| !e.is_null()) {
        return if err.get("name").and_then(|x| x.as_str()) == Some("MessageAbortedError") {
            AgentState::NeedsInput
        } else {
            AgentState::Done
        };
    }
    match msg.get("finish").and_then(|x| x.as_str()) {
        Some("tool-calls" | "unknown") | None => AgentState::Working,
        Some(_) => AgentState::Done,
    }
}

fn latest_opencode_for_cwd(cwd: &str) -> Option<LatestAgentSnapshot> {
    let db = opencode_db_path()?;
    if !db.is_file() {
        return None;
    }
    let latest = query_opencode(&db, cwd)
        .map_err(|e| debug!(error = %e, "opencode db query failed"))
        .ok()??;
    let mtime = SystemTime::UNIX_EPOCH + Duration::from_millis(latest.updated_ms.max(0) as u64);
    let age = SystemTime::now().duration_since(mtime).unwrap_or(Duration::ZERO);
    Some(LatestAgentSnapshot {
        state: derive_opencode_state(&latest.message, &latest.parts, age),
        session_id: Some(latest.session_id),
        source_dir: db.parent().and_then(|p| p.to_str()).map(String::from),
        path: db,
        mtime,
        source: "opencode",
        age,
    })
}

struct LatestAgentSnapshot {
    path: PathBuf,
    mtime: SystemTime,
    session_id: Option<String>,
    state: AgentState,
    source_dir: Option<String>,
    /// Agent id sent to the frontend: "claude" | "codex" | "gemini" | "opencode".
    source: &'static str,
    age: Duration,
}

/// Spawn background detection loop for one tab. Returns immediately.
/// The detection loop terminates when the `stop` flag goes true.
pub fn spawn_detection_loop(
    tab_id: String,
    cwd: String,
    on_event: Channel<AgentEvent>,
    stop: Arc<std::sync::atomic::AtomicBool>,
) {
    tokio::spawn(async move {
        let projects_root = match claude_projects_root() {
            Some(p) => p,
            None => {
                warn!("no USERPROFILE env, Claude detection disabled");
                PathBuf::new()
            }
        };

        let slug = cwd_to_claude_slug(&cwd);
        let project_dir = projects_root.join(&slug);

        info!(tab_id = %tab_id, cwd = %cwd, slug = %slug, "agent detection started");

        let mut current_state = AgentState::Idle;
        let mut current_session: Option<String> = None;
        let mut current_agent: Option<&'static str> = None;

        // Initial state emit
        let _ = on_event.send(AgentEvent {
            tab_id: tab_id.clone(),
            state: AgentState::Idle,
            project_dir: project_dir.to_str().map(String::from),
            session_id: None,
            agent: None,
        });

        let mut interval = tokio::time::interval(Duration::from_millis(500));
        loop {
            interval.tick().await;
            if stop.load(std::sync::atomic::Ordering::Relaxed) {
                info!(tab_id = %tab_id, "agent detection stopped");
                break;
            }

            let claude_latest = if project_dir.exists() {
                latest_jsonl(&project_dir).map(|(path, mtime)| {
                    let age = SystemTime::now()
                        .duration_since(mtime)
                        .unwrap_or(Duration::ZERO);
                    let last_line = read_last_line(&path);
                    let last_type = last_line.as_deref().and_then(event_type);
                    LatestAgentSnapshot {
                        session_id: session_id_from_path(&path),
                        path,
                        mtime,
                        state: derive_state(last_type.as_deref(), age),
                        source_dir: project_dir.to_str().map(String::from),
                        source: "claude",
                        age,
                    }
                })
            } else {
                None
            };
            let codex_latest = latest_codex_for_cwd(&cwd).map(|(path, mtime)| {
                let age = SystemTime::now()
                    .duration_since(mtime)
                    .unwrap_or(Duration::ZERO);
                let last_line = read_last_line(&path);
                LatestAgentSnapshot {
                    session_id: codex_session_id_from_path(&path),
                    source_dir: path.parent().and_then(|p| p.to_str()).map(String::from),
                    path,
                    mtime,
                    state: derive_codex_state(last_line.as_deref(), age),
                    source: "codex",
                    age,
                }
            });

            let gemini_latest = latest_gemini_for_cwd(&cwd).map(|(path, mtime)| {
                let age = SystemTime::now()
                    .duration_since(mtime)
                    .unwrap_or(Duration::ZERO);
                let jsonl = path.extension().is_some_and(|x| x == "jsonl");
                // ponytail: 256 KB tail; a single message line bigger than that (huge
                // tool output) reads as "no message" → Idle until the next record.
                let content = if jsonl {
                    read_tail(&path, 256 * 1024)
                } else {
                    std::fs::read_to_string(&path).ok()
                };
                let last = content.as_deref().and_then(|c| gemini_last_message(c, jsonl));
                LatestAgentSnapshot {
                    session_id: gemini_session_id(&path, jsonl)
                        .or_else(|| session_id_from_path(&path)),
                    source_dir: path.parent().and_then(|p| p.to_str()).map(String::from),
                    state: derive_gemini_state(last.as_ref(), age),
                    path,
                    mtime,
                    source: "gemini",
                    age,
                }
            });
            // SQLite I/O (with a 200 ms busy timeout) stays off the async workers.
            let oc_cwd = cwd.clone();
            let opencode_latest = tokio::task::spawn_blocking(move || latest_opencode_for_cwd(&oc_cwd))
                .await
                .ok()
                .flatten();

            // Freshest source wins; on a tie the later entry wins (codex over claude, as before).
            let Some(snapshot) = [claude_latest, codex_latest, gemini_latest, opencode_latest]
                .into_iter()
                .flatten()
                .max_by_key(|s| s.mtime)
            else {
                continue;
            };
            let session_id = snapshot.session_id;
            let new_state = snapshot.state;

            let session_changed = session_id != current_session;
            if new_state != current_state || session_changed || current_agent != Some(snapshot.source) {
                current_state = new_state;
                current_session = session_id.clone();
                current_agent = Some(snapshot.source);
                debug!(
                    tab_id = %tab_id,
                    source = %snapshot.source,
                    ?new_state,
                    path = %snapshot.path.display(),
                    age_ms = snapshot.age.as_millis() as u64,
                    "agent state"
                );
                let _ = on_event.send(AgentEvent {
                    tab_id: tab_id.clone(),
                    state: new_state,
                    project_dir: snapshot.source_dir,
                    session_id,
                    agent: Some(snapshot.source.to_string()),
                });
            }
        }
    });
}

#[tauri::command]
pub async fn start_agent_detection(
    tab_id: String,
    cwd: String,
    on_event: Channel<AgentEvent>,
    state: tauri::State<'_, crate::AppState>,
) -> Result<(), String> {
    // Stop previous detection for this tab (set old AtomicBool to true)
    if let Some((_, old_stop)) = state.agent_stops.remove(&tab_id) {
        old_stop.store(true, std::sync::atomic::Ordering::Relaxed);
    }
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    state.agent_stops.insert(tab_id.clone(), stop.clone());
    spawn_detection_loop(tab_id, cwd, on_event, stop);
    Ok(())
}

#[tauri::command]
pub fn stop_agent_detection(tab_id: String, state: tauri::State<'_, crate::AppState>) {
    if let Some((_, stop)) = state.agent_stops.remove(&tab_id) {
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const FRESH: Duration = Duration::from_secs(1);
    const SETTLED: Duration = Duration::from_secs(10);
    const STALE: Duration = Duration::from_secs(120);

    #[test]
    fn gemini_registry_slug_matches_case_and_separators() {
        let reg = r#"{"projects":{"d:\\hafizh\\koding hafizh\\wmux":"wmux","c:\\other":"other-1"}}"#;
        assert_eq!(
            gemini_registry_slug(reg, "D:/HAFIZH/KODING HAFIZH/wmux/").as_deref(),
            Some("wmux")
        );
        assert_eq!(gemini_registry_slug(reg, r"C:\Other").as_deref(), Some("other-1"));
        assert_eq!(gemini_registry_slug(reg, r"C:\missing"), None);
        assert_eq!(gemini_registry_slug("not json", r"C:\other"), None);
    }

    #[test]
    fn gemini_registry_slug_rejects_traversal() {
        let reg = r#"{"projects":{"c:\\p":"..\\..\\evil","c:\\q":"Upper"}}"#;
        assert_eq!(gemini_registry_slug(reg, r"C:\p"), None);
        assert_eq!(gemini_registry_slug(reg, r"C:\q"), None);
    }

    #[test]
    fn gemini_legacy_hash_is_sha256_of_resolved_root() {
        // Expected values from Node: crypto.createHash('sha256').update(root).digest('hex')
        let want = "a280039dab135f8bf1d8ed3ae0d144da0e1767cf39c397e61fb2ded3ad53f1b8";
        assert_eq!(gemini_legacy_hash(r"C:\Users\me\proj"), want);
        assert_eq!(gemini_legacy_hash("C:/Users/me/proj/"), want);
        assert_eq!(
            gemini_legacy_hash(r"D:\HAFIZH_MIGRASI\KODING HAFIZH\wmux"),
            "edaac4578b26b9e3a8909bd311da3e2e74e19ac2aebed1ee5d9e6d88d06debfc"
        );
    }

    #[test]
    fn gemini_chat_dirs_prefers_registry_slug() {
        let root = std::env::temp_dir().join(format!("wmux-gemini-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join("projects.json"),
            r#"{"projects":{"c:\\users\\me\\proj":"proj"}}"#,
        )
        .unwrap();
        let dirs = gemini_chat_dirs(&root, r"C:\Users\me\proj");
        assert_eq!(dirs[0], root.join("tmp").join("proj").join("chats"));
        assert_eq!(
            dirs[1],
            root.join("tmp").join(gemini_legacy_hash(r"C:\Users\me\proj")).join("chats")
        );
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn gemini_last_message_skips_bookkeeping_lines() {
        let jsonl = [
            r#"{"sessionId":"abc","projectHash":"h","startTime":"t","lastUpdated":"t"}"#,
            r#"{"id":"m1","timestamp":"t","type":"user","content":[{"text":"hi"}]}"#,
            r#"{"$set":{"lastUpdated":"t2"}}"#,
            r#"{"id":"m2","timestamp":"t","type":"gemini","content":"yo"}"#,
            r#"{"$patch":{"id":"m2","content":"yo!"}}"#,
            r#"{"$set":{"lastUpdated":"t3"}}"#,
            "",
        ]
        .join("\n");
        let m = gemini_last_message(&jsonl, true).unwrap();
        assert_eq!(m["id"], "m2");
        // truncated first line from a tail read is skipped, not fatal
        assert_eq!(gemini_last_message("e\":\"x\"}\n{\"$set\":{}}", true), None);
        // legacy single-JSON file
        let legacy = r#"{"sessionId":"s","messages":[{"id":"a","type":"user"},{"id":"b","type":"gemini"}]}"#;
        assert_eq!(gemini_last_message(legacy, false).unwrap()["id"], "b");
    }

    #[test]
    fn gemini_state_derivation() {
        let user = json!({"id":"1","type":"user"});
        let answer = json!({"id":"2","type":"gemini","content":"done"});
        let scheduled = json!({"id":"3","type":"gemini","toolCalls":[{"id":"t","status":"scheduled"}]});
        let ran = json!({"id":"3","type":"gemini","toolCalls":[{"id":"t","status":"success"}]});
        let cancelled = json!({"id":"3","type":"gemini","toolCalls":[{"id":"t","status":"cancelled"}]});
        let approval = json!({"id":"3","type":"gemini","toolCalls":[{"id":"t","status":"awaiting_approval"}]});
        let info = json!({"id":"4","type":"info"});

        assert_eq!(derive_gemini_state(None, FRESH), AgentState::Idle);
        assert_eq!(derive_gemini_state(Some(&user), SETTLED), AgentState::Working);
        assert_eq!(derive_gemini_state(Some(&user), STALE), AgentState::Idle);
        assert_eq!(derive_gemini_state(Some(&answer), FRESH), AgentState::Working);
        assert_eq!(derive_gemini_state(Some(&answer), SETTLED), AgentState::Done);
        assert_eq!(derive_gemini_state(Some(&scheduled), SETTLED), AgentState::Working);
        assert_eq!(derive_gemini_state(Some(&ran), SETTLED), AgentState::Working);
        assert_eq!(derive_gemini_state(Some(&cancelled), FRESH), AgentState::NeedsInput);
        assert_eq!(derive_gemini_state(Some(&approval), FRESH), AgentState::NeedsInput);
        assert_eq!(derive_gemini_state(Some(&info), FRESH), AgentState::Done);
        assert_eq!(derive_gemini_state(Some(&info), SETTLED), AgentState::Idle);
    }

    #[test]
    fn opencode_state_derivation() {
        let tool = |status: &str| json!({"type":"tool","tool":"bash","state":{"status":status}}).to_string();
        let user = json!({"role":"user","time":{"created":1}}).to_string();
        let streaming = json!({"role":"assistant","time":{"created":1}}).to_string();
        let step = json!({"role":"assistant","time":{"created":1,"completed":2},"finish":"tool-calls"}).to_string();
        let stop = json!({"role":"assistant","time":{"created":1,"completed":2},"finish":"stop"}).to_string();
        let aborted = json!({"role":"assistant","time":{"created":1,"completed":2},
            "error":{"name":"MessageAbortedError","data":{"message":"x"}}}).to_string();
        let api_err = json!({"role":"assistant","time":{"created":1,"completed":2},
            "error":{"name":"APIError","data":{}}}).to_string();

        assert_eq!(derive_opencode_state(&user, &[], SETTLED), AgentState::Working);
        assert_eq!(derive_opencode_state(&streaming, &[], SETTLED), AgentState::Working);
        assert_eq!(derive_opencode_state(&step, &[], SETTLED), AgentState::Working);
        assert_eq!(derive_opencode_state(&stop, &[], FRESH), AgentState::Done);
        assert_eq!(derive_opencode_state(&stop, &[tool("running")], FRESH), AgentState::Working);
        assert_eq!(derive_opencode_state(&stop, &[tool("completed")], FRESH), AgentState::Done);
        assert_eq!(derive_opencode_state(&aborted, &[], FRESH), AgentState::NeedsInput);
        assert_eq!(derive_opencode_state(&api_err, &[], FRESH), AgentState::Done);
        assert_eq!(derive_opencode_state(&streaming, &[], STALE), AgentState::Idle);
        assert_eq!(derive_opencode_state("garbage", &[], FRESH), AgentState::Idle);
    }

    #[test]
    fn opencode_query_picks_latest_root_message_for_cwd() {
        let db = std::env::temp_dir().join(format!("wmux-opencode-{}.db", uuid::Uuid::new_v4()));
        {
            let c = rusqlite::Connection::open(&db).unwrap();
            // OpenCode runs its DB in WAL mode; make sure a read-only open copes.
            c.pragma_update(None, "journal_mode", "WAL").unwrap();
            // Subset of packages/core/src/session/sql.ts (opencode v1.19.6)
            c.execute_batch(
                "CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT NOT NULL,
                    time_archived INTEGER);
                 CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL,
                    time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);
                 CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL,
                    time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);
                 CREATE INDEX message_session_time_created_id_idx ON message (session_id, time_created, id);
                 INSERT INTO session VALUES ('ses_a', NULL, 'C:/Users/me/proj', NULL);
                 INSERT INTO session VALUES ('ses_child', 'ses_a', 'C:/Users/me/proj', NULL);
                 INSERT INTO session VALUES ('ses_other', NULL, 'C:/Users/me/other', NULL);
                 INSERT INTO message VALUES ('msg_1', 'ses_a', 100, 100, '{\"role\":\"user\"}');
                 INSERT INTO message VALUES ('msg_2', 'ses_a', 200, 210, '{\"role\":\"assistant\"}');
                 INSERT INTO message VALUES ('msg_3', 'ses_child', 300, 300, '{\"role\":\"user\"}');
                 INSERT INTO message VALUES ('msg_4', 'ses_other', 400, 400, '{\"role\":\"user\"}');
                 INSERT INTO part VALUES ('prt_1', 'msg_2', 'ses_a', 200, 250, '{\"type\":\"text\"}');",
            )
            .unwrap();
        }
        // while a writer is still connected (live OpenCode) ...
        let writer = rusqlite::Connection::open(&db).unwrap();
        assert!(query_opencode(&db, r"C:\Users\me\proj").unwrap().is_some());
        drop(writer);
        // ... and after it closed (no -wal/-shm left behind)
        let got = query_opencode(&db, r"c:\users\me\PROJ\").unwrap().unwrap();
        assert_eq!(got.session_id, "ses_a");
        assert_eq!(got.message, r#"{"role":"assistant"}"#);
        assert_eq!(got.parts, vec![r#"{"type":"text"}"#.to_string()]);
        assert_eq!(got.updated_ms, 250);
        assert!(query_opencode(&db, r"C:\nowhere").unwrap().is_none());

        let c = rusqlite::Connection::open(&db).unwrap();
        // A second root session with more but older messages does not win ...
        c.execute_batch(
            "INSERT INTO session VALUES ('ses_b', NULL, 'C:/Users/me/proj', NULL);
             INSERT INTO message VALUES ('msg_b1', 'ses_b', 110, 110, '{\"role\":\"user\"}');
             INSERT INTO message VALUES ('msg_b2', 'ses_b', 150, 150, '{\"role\":\"assistant\"}');",
        )
        .unwrap();
        assert_eq!(query_opencode(&db, r"C:\Users\me\proj").unwrap().unwrap().session_id, "ses_a");
        // ... until it gets the newest message.
        c.execute("INSERT INTO message VALUES ('msg_b3', 'ses_b', 500, 500, '{\"role\":\"user\"}')", [])
            .unwrap();
        let got = query_opencode(&db, r"C:\Users\me\proj").unwrap().unwrap();
        assert_eq!((got.session_id.as_str(), got.updated_ms), ("ses_b", 500));
        // Every message lookup goes through the (session_id, time_created, id) index:
        // no full message scan, no temp B-tree over messages.
        let plan: Vec<String> = c
            .prepare(&format!("EXPLAIN QUERY PLAN {OPENCODE_LATEST_SQL}"))
            .unwrap()
            .query_map(["c:/users/me/proj"], |r| r.get::<_, String>(3))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert!(plan.iter().all(|l| !l.starts_with("SCAN m") && !l.starts_with("SCAN x")), "{plan:?}");
        assert_eq!(plan.iter().filter(|l| l.contains("message_session_time_created_id_idx")).count(), 2, "{plan:?}");
        drop(c);
        for ext in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{ext}", db.display()));
        }
    }
}
