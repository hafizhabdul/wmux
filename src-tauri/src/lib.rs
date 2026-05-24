pub mod agent;
pub mod commands;
pub mod metadata;
pub mod pty;

use dashmap::DashMap;
use pty::PtySession;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

#[derive(Default)]
pub struct AppState {
    pub sessions: Arc<DashMap<String, Arc<PtySession>>>,
    pub agent_stops: Arc<DashMap<String, Arc<AtomicBool>>>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("wmux=info")),
        )
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::spawn_pty,
            commands::write_pty,
            commands::resize_pty,
            commands::kill_pty,
            commands::list_shells,
            metadata::get_git_status,
            metadata::get_home_dir,
            agent::start_agent_detection,
            agent::stop_agent_detection,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
