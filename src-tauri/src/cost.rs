use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tracing::debug;

/// Aggregated token usage across Claude Code sessions.
#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CostSummary {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_creation_tokens: u64,
    /// Estimated USD cost (best-effort, uses Sonnet 4.6 pricing as baseline).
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

fn scan_all(only_today: bool) -> CostSummary {
    let mut summary = CostSummary::default();
    let Some(root) = claude_projects_root() else { return summary };
    let Ok(projects) = std::fs::read_dir(&root) else { return summary };

    // Compute today's start (local midnight) as SystemTime for mtime filter
    let now = SystemTime::now();
    let today_start_secs: Option<u64> = if only_today {
        let secs = now.duration_since(UNIX_EPOCH).ok().map(|d| d.as_secs());
        secs.map(|s| s - (s % 86_400))
    } else {
        None
    };

    for project in projects.filter_map(|e| e.ok()) {
        let Ok(files) = std::fs::read_dir(project.path()) else { continue };
        for f in files.filter_map(|e| e.ok()) {
            let path = f.path();
            if path.extension().and_then(|x| x.to_str()) != Some("jsonl") {
                continue;
            }
            if let Some(today_secs) = today_start_secs {
                let Ok(meta) = f.metadata() else { continue };
                let Ok(mtime) = meta.modified() else { continue };
                let mtime_secs = mtime
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                if mtime_secs < today_secs {
                    continue;
                }
            }
            summary.session_count += 1;
            accumulate_from_file(&path, &mut summary, None);
        }
    }

    summary.estimated_usd = estimate_usd(&summary);
    debug!(?summary, "cost summary computed");
    summary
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
    pub project: String,
    pub session_id: String,
    pub last_modified_ms: i64,
    pub usage: CostSummary,
}

#[tauri::command]
pub async fn get_cost_sessions(limit: u32) -> Vec<SessionCost> {
    tokio::task::spawn_blocking(move || {
        let mut sessions: Vec<SessionCost> = vec![];
        let Some(root) = claude_projects_root() else { return sessions };
        let Ok(projects) = std::fs::read_dir(&root) else { return sessions };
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
                let mut s = CostSummary::default();
                s.session_count = 1;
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
                    project: project_name.clone(),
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

// Tag the duration as used for tests/lints (also future-proofing).
#[allow(dead_code)]
fn _hour() -> Duration {
    Duration::from_secs(3600)
}
