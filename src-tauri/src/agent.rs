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

struct LatestAgentSnapshot {
    path: PathBuf,
    mtime: SystemTime,
    session_id: Option<String>,
    state: AgentState,
    source_dir: Option<String>,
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

        // Initial state emit
        let _ = on_event.send(AgentEvent {
            tab_id: tab_id.clone(),
            state: AgentState::Idle,
            project_dir: project_dir.to_str().map(String::from),
            session_id: None,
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
                        source: "Claude",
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
                    source: "Codex",
                    age,
                }
            });

            let Some(snapshot) = (match (claude_latest, codex_latest) {
                    (Some(claude), Some(codex)) => {
                        if codex.mtime >= claude.mtime {
                            Some(codex)
                        } else {
                            Some(claude)
                        }
                    }
                    (Some(claude), None) => Some(claude),
                    (None, Some(codex)) => Some(codex),
                    (None, None) => None,
                })
            else {
                continue;
            };
            let session_id = snapshot.session_id;
            let new_state = snapshot.state;

            let session_changed = session_id != current_session;
            if new_state != current_state || session_changed {
                current_state = new_state;
                current_session = session_id.clone();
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
