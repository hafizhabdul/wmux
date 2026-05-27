use crate::pty::{PtySession, PtySpawnResult};
use crate::AppState;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tracing::{info, warn};
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SpawnPtyArgs {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: Option<String>,
    pub rows: u16,
    pub cols: u16,
}

#[derive(Serialize, Clone)]
#[serde(tag = "type", content = "data", rename_all = "camelCase")]
pub enum PtyEvent {
    #[serde(rename = "output")]
    Output(Vec<u8>),
    #[serde(rename = "exit")]
    Exit { code: u32 },
}

#[tauri::command]
pub async fn spawn_pty(
    app: AppHandle,
    state: State<'_, AppState>,
    args: SpawnPtyArgs,
    on_event: Channel<PtyEvent>,
) -> Result<String, String> {
    let result = PtySession::spawn(
        &args.program,
        &args.args,
        args.cwd.as_deref(),
        args.rows,
        args.cols,
    )
    .map_err(|e| format!("spawn failed: {e:#}"))?;

    let PtySpawnResult {
        session,
        mut output_rx,
    } = result;
    let session = Arc::new(session);
    let tab_id = Uuid::new_v4().to_string();
    info!(tab_id, program = %args.program, "pty spawned");

    state.sessions.insert(tab_id.clone(), session.clone());
    // Initialise the headless emulator for the phone remote view at the real
    // PTY size, before any output arrives.
    state.remote.ensure_screen(&tab_id, args.rows, args.cols);

    let sessions = state.sessions.clone();
    let watcher = state.mention_watcher.clone();
    let remote = state.remote.clone();
    let tid = tab_id.clone();
    tokio::spawn(async move {
        while let Some(chunk) = output_rx.recv().await {
            // Scan output for mention keywords; throttled to 1/5s per tab.
            crate::mention::emit_mention(&app, &watcher, &tid, &chunk);
            // Keep a short tail of recent output for the phone remote view.
            remote.push_output(&tid, &chunk);
            if on_event.send(PtyEvent::Output(chunk)).is_err() {
                warn!(tab_id = %tid, "channel send failed, stopping forwarder");
                break;
            }
        }
        let _ = on_event.send(PtyEvent::Exit { code: 0 });
        sessions.remove(&tid);
        remote.drop_tab(&tid);
        info!(tab_id = %tid, "pty session cleaned up");
    });

    Ok(tab_id)
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WritePtyArgs {
    pub tab_id: String,
    pub data: Vec<u8>,
}

#[tauri::command]
pub fn write_pty(state: State<'_, AppState>, args: WritePtyArgs) -> Result<(), String> {
    let session = state
        .sessions
        .get(&args.tab_id)
        .ok_or_else(|| format!("tab not found: {}", args.tab_id))?;
    session.write(&args.data).map_err(|e| format!("write failed: {e:#}"))
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResizePtyArgs {
    pub tab_id: String,
    pub rows: u16,
    pub cols: u16,
}

#[tauri::command]
pub fn resize_pty(state: State<'_, AppState>, args: ResizePtyArgs) -> Result<(), String> {
    let session = state
        .sessions
        .get(&args.tab_id)
        .ok_or_else(|| format!("tab not found: {}", args.tab_id))?;
    // Keep the remote emulator's screen in sync with the real PTY size.
    state.remote.ensure_screen(&args.tab_id, args.rows, args.cols);
    session
        .resize(args.rows, args.cols)
        .map_err(|e| format!("resize failed: {e:#}"))
}

#[tauri::command]
pub fn kill_pty(state: State<'_, AppState>, tab_id: String) -> Result<(), String> {
    let (_, session) = state
        .sessions
        .remove(&tab_id)
        .ok_or_else(|| format!("tab not found: {tab_id}"))?;
    session.kill();
    Ok(())
}


#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ShellInfo {
    pub name: String,
    pub program: String,
    pub args: Vec<String>,
    pub built_in: bool,
}

#[tauri::command]
pub fn list_shells() -> Vec<ShellInfo> {
    let mut shells = vec![
        ShellInfo {
            name: "Windows PowerShell".into(),
            program: "powershell.exe".into(),
            args: vec!["-NoLogo".into()],
            built_in: true,
        },
        ShellInfo {
            name: "Command Prompt".into(),
            program: "cmd.exe".into(),
            args: vec![],
            built_in: true,
        },
    ];

    if probe_console_cmd("pwsh.exe", &["-Version"]) {
        shells.push(ShellInfo {
            name: "PowerShell 7".into(),
            program: "pwsh.exe".into(),
            args: vec!["-NoLogo".into()],
            built_in: false,
        });
    }

    for p in [
        r"C:\Program Files\Git\bin\bash.exe",
        r"C:\Program Files (x86)\Git\bin\bash.exe",
    ] {
        if std::path::Path::new(p).exists() {
            shells.push(ShellInfo {
                name: "Git Bash".into(),
                program: p.into(),
                args: vec!["-i".into(), "-l".into()],
                built_in: false,
            });
            break;
        }
    }

    if probe_console_cmd("wsl.exe", &["--status"]) {
        shells.push(ShellInfo {
            name: "WSL".into(),
            program: "wsl.exe".into(),
            args: vec![],
            built_in: false,
        });
    }

    shells
}

#[cfg(windows)]
fn probe_console_cmd(program: &str, args: &[&str]) -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new(program)
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .is_ok()
}

#[cfg(not(windows))]
fn probe_console_cmd(program: &str, args: &[&str]) -> bool {
    std::process::Command::new(program)
        .args(args)
        .output()
        .is_ok()
}
