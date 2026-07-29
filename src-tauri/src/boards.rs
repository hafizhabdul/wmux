//! Per-project Excalidraw boards: %APPDATA%\wmux\boards\<projectId>.json
//!
//! ponytail: the JSON payload is an opaque String — Rust never parses it. Zero
//! risk of dropping a field, zero maintenance when Excalidraw changes its
//! schema. Ceiling: if Rust ever needs to read a board (cross-board search or
//! an index), switch to a verbatim `serde_json::Value` like
//! `PersistedTabGroup.root` (persistence.rs:31).

use std::path::PathBuf;
use tracing::{debug, warn};

fn boards_dir() -> Option<PathBuf> {
    let appdata = std::env::var("APPDATA").ok()?;
    let dir = PathBuf::from(appdata).join("wmux").join("boards");
    if let Err(e) = std::fs::create_dir_all(&dir) {
        warn!(?e, "failed to create boards dir");
        return None;
    }
    Some(dir)
}

/// Sanitize a board id to a safe filename: keep alphanumeric, `-`, `_`.
/// Without this, an id containing `..\..` would write/delete outside
/// %APPDATA%\wmux. Pattern: mailbox.rs:42.
fn safe_id(id: &str) -> Option<String> {
    let s: String = id
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

fn board_path(id: &str) -> Option<PathBuf> {
    let safe = safe_id(id)?;
    Some(boards_dir()?.join(format!("{safe}.json")))
}

/// Raw board JSON. `Ok(None)` means "this project has no board file yet" and
/// NOTHING ELSE: any other io error is an `Err`. Deliberately NOT infallible
/// like persistence.rs:113 — a transient read failure (antivirus scan, sync
/// tool, a concurrent rename holding the file) returned as `None` reads to the
/// frontend as "empty board", and the debounced save would then overwrite the
/// real board with an empty canvas. Losing a board is worse than an error.
#[tauri::command]
pub fn load_board(id: String) -> Result<Option<String>, String> {
    let path = board_path(&id).ok_or_else(|| "invalid board id".to_string())?;
    match std::fs::read_to_string(&path) {
        Ok(s) => {
            debug!(id = %id, bytes = s.len(), "loaded board");
            Ok(Some(s))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            debug!(id = %id, "no board on disk");
            Ok(None)
        }
        Err(e) => {
            warn!(id = %id, ?e, "failed to read board");
            Err(format!("read board failed: {e}"))
        }
    }
}

/// Atomic write: temp file then rename, so closing the app mid-save can never
/// leave a truncated (corrupt) board. On Windows `fs::rename` overwrites.
#[tauri::command]
pub fn save_board(id: String, json: String) -> Result<(), String> {
    let path = board_path(&id).ok_or_else(|| "invalid board id".to_string())?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json.as_bytes()).map_err(|e| format!("write board tmp failed: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("rename board failed: {e}"))?;
    Ok(())
}

/// Removing a board that was never drawn on is not an error.
#[tauri::command]
pub fn delete_board(id: String) -> Result<(), String> {
    let path = board_path(&id).ok_or_else(|| "invalid board id".to_string())?;
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("remove board failed: {e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    if tmp.exists() {
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_path_traversal() {
        assert_eq!(safe_id(r"..\..\config").as_deref(), Some("config"));
        assert_eq!(safe_id("a/b").as_deref(), Some("ab"));
    }

    #[test]
    fn keeps_base36_ids() {
        assert_eq!(safe_id("k3f9xq2a").as_deref(), Some("k3f9xq2a"));
        assert_eq!(safe_id("my-board_1").as_deref(), Some("my-board_1"));
    }

    #[test]
    fn rejects_empty_after_sanitize() {
        assert!(safe_id("").is_none());
        assert!(safe_id(r"..\..").is_none());
        assert!(safe_id("///").is_none());
    }
}
