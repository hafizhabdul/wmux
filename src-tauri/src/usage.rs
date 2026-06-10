//! Local agent plan-usage snapshots.
//!
//! Claude Code exposes rate limits through the wmux status-line dump at
//! `%APPDATA%\wmux\claude-usage.json`. Codex CLI writes `token_count` events
//! with rate-limit snapshots under `%USERPROFILE%\.codex\sessions`.

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

fn claude_usage_file() -> Option<PathBuf> {
    let appdata = std::env::var("APPDATA").ok()?;
    Some(PathBuf::from(appdata).join("wmux").join("claude-usage.json"))
}

fn codex_sessions_root() -> Option<PathBuf> {
    if let Ok(home) = std::env::var("CODEX_HOME") {
        return Some(PathBuf::from(home).join("sessions"));
    }
    let home = std::env::var("USERPROFILE").ok()?;
    Some(PathBuf::from(home).join(".codex").join("sessions"))
}

fn file_mtime_secs(path: &Path) -> Option<i64> {
    std::fs::metadata(path)
        .ok()?
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs() as i64)
}

fn read_claude_usage() -> Option<Value> {
    let path = claude_usage_file()?;
    let content = std::fs::read_to_string(&path).ok()?;
    let trimmed = content.trim_start_matches('\u{feff}');
    let mut value: Value = serde_json::from_str(trimmed).ok()?;
    if value.get("updatedAt").is_none() {
        value["updatedAt"] = Value::from(file_mtime_secs(&path).unwrap_or(0));
    }
    value["provider"] = Value::from("Claude");
    Some(value)
}

fn collect_jsonl_recursive(root: &Path) -> Vec<PathBuf> {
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

fn latest_codex_usage() -> Option<Value> {
    let root = codex_sessions_root()?;
    let mut files = collect_jsonl_recursive(&root);
    files.sort_by_key(|p| file_mtime_secs(p).unwrap_or(0));
    files.reverse();

    for path in files {
        let Ok(content) = std::fs::read_to_string(&path) else { continue };
        for line in content.lines().rev() {
            if !line.contains("\"token_count\"") || !line.contains("\"rate_limits\"") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
            let Some(rate_limits) = v.get("payload").and_then(|p| p.get("rate_limits")) else {
                continue;
            };
            let Some(primary) = rate_limits.get("primary") else { continue };
            let used = primary.get("used_percent").and_then(|x| x.as_f64());
            let resets_at = primary.get("resets_at").and_then(|x| x.as_i64());
            if used.is_none() && resets_at.is_none() {
                continue;
            }

            let mut primary_window = serde_json::Map::new();
            if let Some(used) = used {
                primary_window.insert("used_percentage".into(), Value::from(used));
            }
            if let Some(resets_at) = resets_at {
                primary_window.insert("resets_at".into(), Value::from(resets_at));
            }

            let mut windows = serde_json::Map::new();
            windows.insert("codex".into(), Value::Object(primary_window.clone()));
            windows.insert("primary".into(), Value::Object(primary_window));

            let mut out = serde_json::Map::new();
            out.insert("updatedAt".into(), Value::from(file_mtime_secs(&path).unwrap_or(0)));
            out.insert("provider".into(), Value::from("Codex"));
            if let Some(plan_type) = rate_limits.get("plan_type").and_then(|x| x.as_str()) {
                out.insert("planType".into(), Value::from(plan_type));
            }
            out.insert("rateLimits".into(), Value::Object(windows));
            return Some(Value::Object(out));
        }
    }
    None
}

fn updated_at(value: &Value) -> i64 {
    value.get("updatedAt").and_then(|x| x.as_i64()).unwrap_or(0)
}

/// Latest plan-usage snapshot from Claude Code or Codex CLI, or null if neither
/// agent has written local usage data yet.
#[tauri::command]
pub fn get_claude_usage() -> Option<Value> {
    match (read_claude_usage(), latest_codex_usage()) {
        (Some(claude), Some(codex)) => {
            if updated_at(&codex) >= updated_at(&claude) {
                Some(codex)
            } else {
                Some(claude)
            }
        }
        (Some(claude), None) => Some(claude),
        (None, Some(codex)) => Some(codex),
        (None, None) => None,
    }
}
