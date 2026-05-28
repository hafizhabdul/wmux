//! Claude plan-usage snapshot.
//!
//! Claude Code hands its status line a JSON payload that includes
//! `rate_limits` (5-hour session window, and weekly limits if present). Our
//! status line script dumps that to `%APPDATA%\wmux\claude-usage.json` on every
//! render. This just reads it back — purely local, no network/API call.

use serde_json::Value;
use std::path::PathBuf;

fn usage_file() -> Option<PathBuf> {
    let appdata = std::env::var("APPDATA").ok()?;
    Some(PathBuf::from(appdata).join("wmux").join("claude-usage.json"))
}

/// Latest usage snapshot, or null if Claude Code hasn't rendered a status line
/// since wmux was installed (file absent / unreadable).
#[tauri::command]
pub fn get_claude_usage() -> Option<Value> {
    let path = usage_file()?;
    let content = std::fs::read_to_string(&path).ok()?;
    let trimmed = content.trim_start_matches('\u{feff}'); // tolerate UTF-8 BOM
    serde_json::from_str(trimmed).ok()
}
