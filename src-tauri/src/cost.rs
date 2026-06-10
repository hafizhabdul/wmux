use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tracing::debug;

/// Aggregated token usage across supported agent CLI sessions.
#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CostSummary {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_creation_tokens: u64,
    /// Estimated USD cost. Claude is estimated from known local usage fields;
    /// Codex ChatGPT-plan usage exposes tokens/limits locally, not billable USD.
    pub estimated_usd: f64,
    /// Number of sessions (jsonl files) included.
    pub session_count: u32,
    /// Number of assistant turns with usage data parsed.
    pub turn_count: u32,
}

/// Pricing constants per million tokens (Claude Sonnet 4.6 baseline as of 2026).
/// User can override via settings later.
const PRICE_INPUT_PER_MTOK: f64 = 3.00;
const PRICE_OUTPUT_PER_MTOK: f64 = 15.00;
const PRICE_CACHE_WRITE_PER_MTOK: f64 = 3.75;
const PRICE_CACHE_READ_PER_MTOK: f64 = 0.30;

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

#[derive(Deserialize)]
struct UsageInner {
    #[serde(default)]
    input_tokens: u64,
    #[serde(default)]
    output_tokens: u64,
    #[serde(default)]
    cache_read_input_tokens: u64,
    #[serde(default)]
    cache_creation_input_tokens: u64,
}

#[derive(Deserialize)]
struct MessageInner {
    #[serde(default)]
    usage: Option<UsageInner>,
}

#[derive(Deserialize)]
struct AssistantEvent {
    #[serde(rename = "type")]
    type_field: String,
    #[serde(default)]
    message: Option<MessageInner>,
}

#[derive(Deserialize)]
struct CodexUsageTotals {
    #[serde(default)]
    input_tokens: u64,
    #[serde(default)]
    cached_input_tokens: u64,
    #[serde(default)]
    output_tokens: u64,
    #[serde(default)]
    reasoning_output_tokens: u64,
}

#[derive(Deserialize)]
struct CodexTokenInfo {
    #[serde(default)]
    last_token_usage: Option<CodexUsageTotals>,
}

#[derive(Deserialize)]
struct CodexPayload {
    #[serde(rename = "type")]
    type_field: String,
    #[serde(default)]
    info: Option<CodexTokenInfo>,
}

#[derive(Deserialize)]
struct CodexEvent {
    #[serde(rename = "type")]
    type_field: String,
    #[serde(default)]
    payload: Option<CodexPayload>,
}

fn estimate_usd(s: &CostSummary) -> f64 {
    (s.input_tokens as f64 / 1_000_000.0) * PRICE_INPUT_PER_MTOK
        + (s.output_tokens as f64 / 1_000_000.0) * PRICE_OUTPUT_PER_MTOK
        + (s.cache_creation_tokens as f64 / 1_000_000.0) * PRICE_CACHE_WRITE_PER_MTOK
        + (s.cache_read_tokens as f64 / 1_000_000.0) * PRICE_CACHE_READ_PER_MTOK
}

/// Parse a single JSONL file and add its usage to the summary.
/// Optionally filter to only events newer than `since_ms` (millis since epoch).
fn accumulate_from_file(path: &PathBuf, summary: &mut CostSummary, since_ms: Option<i64>) {
    let Ok(content) = std::fs::read_to_string(path) else { return };
    for line in content.lines() {
        if line.trim().is_empty() {
            continue;
        }
        // Cheap pre-filter: assistant events have "type":"assistant"
        if !line.contains("\"assistant\"") {
            continue;
        }
        // Optional date filter via embedded timestamp (best-effort regex would be faster
        // but we parse fully for safety)
        if since_ms.is_some() {
            // We rely on file mtime instead — see scan_all
        }
        let Ok(evt) = serde_json::from_str::<AssistantEvent>(line) else { continue };
        if evt.type_field != "assistant" {
            continue;
        }
        let Some(msg) = evt.message else { continue };
        let Some(usage) = msg.usage else { continue };
        summary.input_tokens += usage.input_tokens;
        summary.output_tokens += usage.output_tokens;
        summary.cache_read_tokens += usage.cache_read_input_tokens;
        summary.cache_creation_tokens += usage.cache_creation_input_tokens;
        summary.turn_count += 1;
    }
}

fn accumulate_codex_from_file(path: &PathBuf, summary: &mut CostSummary) {
    let Ok(content) = std::fs::read_to_string(path) else { return };
    for line in content.lines() {
        if line.trim().is_empty() || !line.contains("\"token_count\"") {
            continue;
        }
        let Ok(evt) = serde_json::from_str::<CodexEvent>(line) else { continue };
        if evt.type_field != "event_msg" {
            continue;
        }
        let Some(payload) = evt.payload else { continue };
        if payload.type_field != "token_count" {
            continue;
        }
        let Some(info) = payload.info else { continue };
        let Some(usage) = info.last_token_usage else { continue };
        summary.input_tokens += usage.input_tokens.saturating_sub(usage.cached_input_tokens);
        summary.cache_read_tokens += usage.cached_input_tokens;
        summary.output_tokens += usage.output_tokens + usage.reasoning_output_tokens;
        summary.turn_count += 1;
    }
}

fn scan_all(only_today: bool) -> CostSummary {
    let mut summary = CostSummary::default();

    // Compute today's start (local midnight) as SystemTime for mtime filter
    let now = SystemTime::now();
    let today_start_secs: Option<u64> = if only_today {
        let secs = now.duration_since(UNIX_EPOCH).ok().map(|d| d.as_secs());
        secs.map(|s| s - (s % 86_400))
    } else {
        None
    };

    if let Some(root) = claude_projects_root() {
        if let Ok(projects) = std::fs::read_dir(&root) {
            for project in projects.filter_map(|e| e.ok()) {
                let Ok(files) = std::fs::read_dir(project.path()) else { continue };
                for f in files.filter_map(|e| e.ok()) {
                    let path = f.path();
                    if path.extension().and_then(|x| x.to_str()) != Some("jsonl") {
                        continue;
                    }
                    if !is_in_day_window(&f, today_start_secs) {
                        continue;
                    }
                    let before = summary.turn_count;
                    summary.session_count += 1;
                    accumulate_from_file(&path, &mut summary, None);
                    if summary.turn_count == before {
                        summary.session_count = summary.session_count.saturating_sub(1);
                    }
                }
            }
        }
    }

    let claude_usage = summary.clone();
    summary.estimated_usd = estimate_usd(&claude_usage);

    if let Some(root) = codex_sessions_root() {
        for path in collect_jsonl_recursive(&root) {
            let Ok(meta) = std::fs::metadata(&path) else { continue };
            if !modified_in_day_window(&meta, today_start_secs) {
                continue;
            }
            let before = summary.turn_count;
            accumulate_codex_from_file(&path, &mut summary);
            if summary.turn_count > before {
                summary.session_count += 1;
            }
        }
    }

    debug!(?summary, "cost summary computed");
    summary
}

fn is_in_day_window(entry: &std::fs::DirEntry, today_start_secs: Option<u64>) -> bool {
    let Some(today_secs) = today_start_secs else { return true };
    let Ok(meta) = entry.metadata() else { return false };
    modified_in_day_window(&meta, Some(today_secs))
}

fn modified_in_day_window(meta: &std::fs::Metadata, today_start_secs: Option<u64>) -> bool {
    let Some(today_secs) = today_start_secs else { return true };
    let Ok(mtime) = meta.modified() else { return false };
    let mtime_secs = mtime
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    mtime_secs >= today_secs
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

#[tauri::command]
pub async fn get_cost_today() -> CostSummary {
    // Run on blocking pool — file I/O could be slow with many projects.
    tokio::task::spawn_blocking(|| scan_all(true))
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn get_cost_total() -> CostSummary {
    tokio::task::spawn_blocking(|| scan_all(false))
        .await
        .unwrap_or_default()
}

/// Per-session breakdown for the cost detail view.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SessionCost {
    pub provider: String,
    pub project: String,
    pub session_id: String,
    pub last_modified_ms: i64,
    pub usage: CostSummary,
}

#[tauri::command]
pub async fn get_cost_sessions(limit: u32) -> Vec<SessionCost> {
    tokio::task::spawn_blocking(move || {
        let mut sessions: Vec<SessionCost> = vec![];
        if let Some(root) = claude_projects_root() {
            if let Ok(projects) = std::fs::read_dir(&root) {
                for project in projects.filter_map(|e| e.ok()) {
                    let project_name = project
                        .file_name()
                        .to_str()
                        .unwrap_or("")
                        .to_string();
                    let Ok(files) = std::fs::read_dir(project.path()) else { continue };
                    for f in files.filter_map(|e| e.ok()) {
                        let path = f.path();
                        if path.extension().and_then(|x| x.to_str()) != Some("jsonl") {
                            continue;
                        }
                        let Ok(meta) = f.metadata() else { continue };
                        let mtime_ms = meta
                            .modified()
                            .ok()
                            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                            .map(|d| d.as_millis() as i64)
                            .unwrap_or(0);
                        let mut s = CostSummary {
                            session_count: 1,
                            ..Default::default()
                        };
                        accumulate_from_file(&path, &mut s, None);
                        if s.turn_count == 0 {
                            continue;
                        }
                        s.estimated_usd = estimate_usd(&s);
                        let session_id = path
                            .file_stem()
                            .and_then(|x| x.to_str())
                            .unwrap_or("")
                            .to_string();
                        sessions.push(SessionCost {
                            provider: "Claude".into(),
                            project: project_name.clone(),
                            session_id,
                            last_modified_ms: mtime_ms,
                            usage: s,
                        });
                    }
                }
            }
        }
        if let Some(root) = codex_sessions_root() {
            for path in collect_jsonl_recursive(&root) {
                let Ok(meta) = std::fs::metadata(&path) else { continue };
                let mtime_ms = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                let mut s = CostSummary {
                    session_count: 1,
                    ..Default::default()
                };
                accumulate_codex_from_file(&path, &mut s);
                if s.turn_count == 0 {
                    continue;
                }
                let session_id = path
                    .file_stem()
                    .and_then(|x| x.to_str())
                    .unwrap_or("")
                    .to_string();
                sessions.push(SessionCost {
                    provider: "Codex".into(),
                    project: codex_project_from_file(&path).unwrap_or_else(|| "Codex session".into()),
                    session_id,
                    last_modified_ms: mtime_ms,
                    usage: s,
                });
            }
        }
        // Sort by mtime desc, take top `limit`
        sessions.sort_by(|a, b| b.last_modified_ms.cmp(&a.last_modified_ms));
        sessions.truncate(limit as usize);
        sessions
    })
    .await
    .unwrap_or_default()
}

fn codex_project_from_file(path: &PathBuf) -> Option<String> {
    let content = std::fs::read_to_string(path).ok()?;
    for line in content.lines().take(20) {
        if !line.contains("\"session_meta\"") {
            continue;
        }
        let v: serde_json::Value = serde_json::from_str(line).ok()?;
        let cwd = v.get("payload")?.get("cwd")?.as_str()?;
        return PathBuf::from(cwd)
            .file_name()
            .and_then(|x| x.to_str())
            .map(String::from)
            .or_else(|| Some(cwd.to_string()));
    }
    None
}

// Tag the duration as used for tests/lints (also future-proofing).
#[allow(dead_code)]
fn _hour() -> Duration {
    Duration::from_secs(3600)
}
