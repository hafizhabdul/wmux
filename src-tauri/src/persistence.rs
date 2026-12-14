use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tracing::{debug, warn};

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PersistedTab {
    pub ui_id: String,
    pub shell_program: String,
    pub shell_args: Vec<String>,
    pub shell_name: String,
    pub cwd: Option<String>,
    pub title: String,
    #[serde(default)]
    pub split_with_ui_id: Option<String>,
    #[serde(default)]
    pub split_direction: Option<String>,
    #[serde(default)]
    pub workspace_id: Option<String>,
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PersistedWorkspace {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub created_at: u64,
}

/// A sidebar "tab" = a pane tree pinned to one workspace. The `root` is an
/// opaque serialized pane tree (shape owned by the frontend) — stored verbatim
/// so we never drop layout/workspace info on the round-trip.
#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PersistedTabGroup {
    pub id: String,
    pub workspace_id: String,
    pub root: serde_json::Value,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub created_at: u64,
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppPersistedState {
    #[serde(default)]
    pub workspaces: Vec<PersistedWorkspace>,
    #[serde(default)]
    pub active_workspace_id: Option<String>,
    pub tabs: Vec<PersistedTab>,
    /// New tree-based layout. Absent in legacy files (frontend migrates those).
    #[serde(default)]
    pub tab_groups: Vec<PersistedTabGroup>,
    pub active_ui_id: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub default_cwd: Option<String>,
    pub font_size: u16,
    pub scrollback: u32,
    /// Custom regex/literal patterns that fire OS notifications when matched
    /// in any pane's output.
    pub mention_keywords: Vec<String>,
    /// xterm theme preset id (see src/lib/themes.ts).
    #[serde(default = "default_theme")]
    pub theme_name: String,
    /// Remote access (phone over Tailscale) on/off. Default off; opt-in.
    #[serde(default)]
    pub remote_enabled: bool,
    /// wmux as an MCP server on 127.0.0.1:8474 (mcp.rs). Default off; opt-in.
    #[serde(default)]
    pub mcp_enabled: bool,
    /// Fire an OS notification when Claude plan usage (5h/weekly) crosses this
    /// percentage. 0 disables. Default 80.
    #[serde(default = "default_usage_alert")]
    pub usage_alert_percent: u16,
    /// Morning reminder for the Kerjaan view: one OS notification per day.
    /// Defaults to ON — a plain #[serde(default)] would give `false` (bool's
    /// Default) to every existing config.toml and ship the whole feature dead.
    #[serde(default = "default_kerjaan_reminder_enabled")]
    pub kerjaan_reminder_enabled: bool,
    /// "HH:MM" 24h local time.
    #[serde(default = "default_kerjaan_reminder_time")]
    pub kerjaan_reminder_time: String,
}

fn default_usage_alert() -> u16 {
    80
}

fn default_theme() -> String {
    "wmux-default".to_string()
}

fn default_kerjaan_reminder_enabled() -> bool {
    true
}

fn default_kerjaan_reminder_time() -> String {
    "09:00".to_string()
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            default_cwd: None,
            font_size: 13,
            scrollback: 2000,
            mention_keywords: vec![],
            theme_name: default_theme(),
            remote_enabled: false,
            mcp_enabled: false,
            usage_alert_percent: default_usage_alert(),
            kerjaan_reminder_enabled: default_kerjaan_reminder_enabled(),
            kerjaan_reminder_time: default_kerjaan_reminder_time(),
        }
    }
}

fn data_dir() -> Option<PathBuf> {
    let appdata = std::env::var("APPDATA").ok()?;
    let dir = PathBuf::from(appdata).join("wmux");
    if let Err(e) = std::fs::create_dir_all(&dir) {
        warn!(?e, "failed to create data dir");
        return None;
    }
    Some(dir)
}

#[tauri::command]
pub fn load_state() -> Option<AppPersistedState> {
    let dir = data_dir()?;
    let path = dir.join("state.json");
    let content = std::fs::read_to_string(&path).ok()?;
    match serde_json::from_str::<AppPersistedState>(&content) {
        Ok(s) => {
            debug!(tabs = s.tabs.len(), "loaded persisted state");
            Some(s)
        }
        Err(e) => {
            warn!(?e, "failed to parse state.json, ignoring");
            None
        }
    }
}

#[tauri::command]
pub fn save_state(state: AppPersistedState) -> Result<(), String> {
    let dir = data_dir().ok_or_else(|| "no APPDATA".to_string())?;
    let path = dir.join("state.json");
    let content = serde_json::to_string_pretty(&state)
        .map_err(|e| format!("serialize state failed: {e}"))?;
    std::fs::write(&path, content).map_err(|e| format!("write state failed: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn load_settings() -> Settings {
    let Some(dir) = data_dir() else {
        return Settings::default();
    };
    let path = dir.join("config.toml");
    let Ok(content) = std::fs::read_to_string(&path) else {
        return Settings::default();
    };
    match toml::from_str(&content) {
        Ok(s) => s,
        Err(e) => {
            warn!(?e, "failed to parse config.toml, using defaults");
            // Move the broken file aside first. Without this the next save
            // writes those defaults straight over it and every hand-edited
            // setting is gone for good over a single typo.
            let _ = std::fs::rename(&path, dir.join("config.toml.bad"));
            Settings::default()
        }
    }
}

#[tauri::command]
pub fn save_settings(settings: Settings) -> Result<(), String> {
    let dir = data_dir().ok_or_else(|| "no APPDATA".to_string())?;
    let path = dir.join("config.toml");
    let content = toml::to_string_pretty(&settings)
        .map_err(|e| format!("serialize settings failed: {e}"))?;
    std::fs::write(&path, content).map_err(|e| format!("write settings failed: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn open_data_dir() -> Result<String, String> {
    let dir = data_dir().ok_or_else(|| "no APPDATA".to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}
