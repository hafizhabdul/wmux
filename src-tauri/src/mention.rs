//! Mention-me: scan PTY output for user-defined keywords/patterns, emit
//! `mention` Tauri events when matched. Frontend handles OS notification.

use parking_lot::RwLock;
use regex::RegexSet;
use serde::Serialize;
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, Emitter};
use tracing::{debug, info, warn};

pub struct MentionWatcher {
    patterns: RwLock<Option<RegexSet>>,
    keywords: RwLock<Vec<String>>,
    last_fired: dashmap::DashMap<String, Instant>,
}

impl Default for MentionWatcher {
    fn default() -> Self {
        Self {
            patterns: RwLock::new(None),
            keywords: RwLock::new(vec![]),
            last_fired: dashmap::DashMap::new(),
        }
    }
}

impl MentionWatcher {
    pub fn set_keywords(&self, keywords: Vec<String>) {
        let trimmed: Vec<String> = keywords
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if trimmed.is_empty() {
            *self.patterns.write() = None;
            *self.keywords.write() = vec![];
            info!("mention keywords cleared");
            return;
        }
        let safe_patterns: Vec<String> = trimmed
            .iter()
            .map(|k| {
                if regex::Regex::new(&format!("(?i){k}")).is_ok() {
                    format!("(?i){k}")
                } else {
                    format!("(?i){}", regex::escape(k))
                }
            })
            .collect();
        match RegexSet::new(&safe_patterns) {
            Ok(set) => {
                *self.patterns.write() = Some(set);
                *self.keywords.write() = trimmed.clone();
                info!(count = trimmed.len(), "mention keywords updated");
            }
            Err(e) => {
                warn!(?e, "failed to compile mention RegexSet");
                *self.patterns.write() = None;
                *self.keywords.write() = vec![];
            }
        }
    }

    pub fn scan(&self, chunk: &[u8]) -> Option<String> {
        let patterns = self.patterns.read();
        let set = patterns.as_ref()?;
        let text = std::str::from_utf8(chunk).ok()?;
        let matches: Vec<usize> = set.matches(text).into_iter().collect();
        if matches.is_empty() {
            return None;
        }
        self.keywords.read().get(matches[0]).cloned()
    }

    pub fn should_fire(&self, tab_id: &str) -> bool {
        let now = Instant::now();
        const THROTTLE: std::time::Duration = std::time::Duration::from_secs(5);
        if let Some(prev) = self.last_fired.get(tab_id) {
            if now.duration_since(*prev) < THROTTLE {
                return false;
            }
        }
        self.last_fired.insert(tab_id.to_string(), now);
        true
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MentionEvent {
    pub tab_id: String,
    pub keyword: String,
    pub snippet: String,
}

pub fn snippet_around(text: &str, keyword: &str) -> String {
    let lower = text.to_lowercase();
    let kw_lower = keyword.to_lowercase();
    let Some(idx) = lower.find(&kw_lower) else {
        return text.chars().take(80).collect();
    };
    let start = idx.saturating_sub(40);
    let end = (idx + kw_lower.len() + 40).min(text.len());
    let mut s = text[start..end]
        .replace('\n', " ")
        .replace('\r', " ")
        .chars()
        .filter(|c| !c.is_control() || c.is_whitespace())
        .collect::<String>();
    s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.len() > 120 {
        s = s.chars().take(120).collect();
    }
    s
}

pub fn emit_mention(app: &AppHandle, watcher: &MentionWatcher, tab_id: &str, chunk: &[u8]) {
    let Some(keyword) = watcher.scan(chunk) else { return };
    if !watcher.should_fire(tab_id) {
        debug!(tab_id, "mention throttled");
        return;
    }
    let text = std::str::from_utf8(chunk).unwrap_or("");
    let snippet = snippet_around(text, &keyword);
    let event = MentionEvent {
        tab_id: tab_id.to_string(),
        keyword: keyword.clone(),
        snippet,
    };
    if let Err(e) = app.emit("mention", &event) {
        warn!(?e, "emit mention failed");
    } else {
        info!(tab_id, %keyword, "mention emitted");
    }
}

#[tauri::command]
pub fn set_mention_keywords(
    state: tauri::State<'_, crate::AppState>,
    keywords: Vec<String>,
) {
    state.mention_watcher.set_keywords(keywords);
}

#[allow(dead_code)]
pub type SharedMentionWatcher = Arc<MentionWatcher>;
