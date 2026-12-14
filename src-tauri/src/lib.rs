pub mod agent;
pub mod boards;
pub mod browser;
pub mod commands;
pub mod cost;
pub mod git;
pub mod llm;
pub mod mailbox;
pub mod mcp;
pub mod mention;
pub mod metadata;
pub mod persistence;
pub mod pty;
pub mod remote;
pub mod ssh;
pub mod tray;
pub mod usage;

use dashmap::DashMap;
use mention::MentionWatcher;
use pty::PtySession;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

#[derive(Default)]
pub struct AppState {
    pub sessions: Arc<DashMap<String, Arc<PtySession>>>,
    pub agent_stops: Arc<DashMap<String, Arc<AtomicBool>>>,
    pub mention_watcher: Arc<MentionWatcher>,
    pub remote: Arc<remote::RemoteState>,
    pub browser_open: Arc<AtomicBool>,
    /// In-flight AI chat streams: stream id -> cancel signal (llm.rs).
    pub llm_streams: Arc<DashMap<String, Arc<tokio::sync::Notify>>>,
    /// wmux-as-MCP-server switch + token (mcp.rs).
    pub mcp: Arc<mcp::McpState>,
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
        // Single-instance: if user launches wmux while one is already running,
        // bring the existing window to focus instead of spawning a duplicate.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        // Persists window size/position to %APPDATA%\{identifier}\.window-state
        // and restores on next launch.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(AppState::default())
        .setup(|app| {
            use tauri::Manager;
            tray::create_tray(app.handle())?;

            // Remote access over Tailscale: starts a tiny HTTP server bound to
            // the tailnet IP (no-op if not on a tailnet). Gated by token + the
            // `enabled` flag (default off; user opts in from Settings).
            {
                let st = app.state::<AppState>();
                remote::start(st.remote.clone(), st.sessions.clone());
                // MCP server on 127.0.0.1:8474 — 503 until enabled in Settings.
                mcp::start(
                    app.handle().clone(),
                    st.mcp.clone(),
                    st.remote.clone(),
                    st.sessions.clone(),
                );
            }
            // Auto-open devtools for v0.1.0 debugging release binary.
            // TODO: gate behind WMUX_DEBUG env var or remove in v0.2.
            #[cfg(any(debug_assertions, feature = "devtools"))]
            {
                if std::env::var("WMUX_DEVTOOLS").is_ok() {
                    if let Some(w) = app.get_webview_window("main") {
                        w.open_devtools();
                    }
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Intercept close: hide to tray instead of exit
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::spawn_pty,
            commands::write_pty,
            commands::resize_pty,
            commands::kill_pty,
            commands::list_shells,
            metadata::get_git_status,
            metadata::get_home_dir,
            git::git_status_full,
            git::git_stage,
            git::git_unstage,
            git::git_stage_all,
            git::git_unstage_all,
            git::git_commit,
            git::git_push,
            git::git_pull,
            git::git_fetch,
            git::git_generate_commit_message,
            git::git_worktree_list,
            git::git_worktree_add,
            git::git_worktree_remove,
            git::git_diff_file,
            browser::browser_open,
            browser::browser_navigate,
            browser::browser_set_bounds,
            browser::browser_show,
            browser::browser_hide,
            browser::browser_close,
            browser::browser_back,
            browser::browser_forward,
            browser::browser_reload,
            agent::start_agent_detection,
            agent::stop_agent_detection,
            persistence::load_state,
            persistence::save_state,
            persistence::load_settings,
            persistence::save_settings,
            persistence::open_data_dir,
            boards::load_board,
            boards::save_board,
            boards::delete_board,
            llm::llm_list_providers,
            llm::llm_save_provider,
            llm::llm_delete_provider,
            llm::llm_list_models,
            llm::llm_chat,
            llm::llm_cancel,
            llm::llm_list_chats,
            llm::llm_load_chat,
            llm::llm_save_chat,
            llm::llm_delete_chat,
            mailbox::mailbox_send,
            mailbox::mailbox_list_channels,
            mailbox::mailbox_history,
            mailbox::mailbox_clear,
            mailbox::mailbox_helper_powershell,
            mailbox::mailbox_helper_bash,
            cost::get_cost_today,
            cost::get_cost_total,
            cost::get_cost_sessions,
            ssh::ssh_list_config_hosts,
            ssh::ssh_list_known_hosts,
            ssh::ssh_check_available,
            mention::set_mention_keywords,
            remote::get_remote_info,
            remote::set_remote_enabled,
            remote::remote_update_snapshot,
            mcp::get_mcp_info,
            mcp::set_mcp_enabled,
            usage::get_claude_usage,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
