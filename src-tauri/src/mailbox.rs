use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tracing::warn;

/// One message in a mailbox channel. Stored as JSONL line in
/// `%APPDATA%\wmux\mailbox\{channel}.jsonl`.
///
/// Any process (shell, agent CLI, wmux UI) can append to a channel file;
/// any subscriber can read. This is the simplest cross-tab/cross-agent
/// communication primitive.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MailboxMessage {
    /// Unix epoch milliseconds.
    pub timestamp_ms: i64,
    /// Human-friendly sender label (defaults to USERNAME).
    pub sender: String,
    /// The message payload.
    pub message: String,
    /// Optional process id of the sender (useful to attribute to a specific
    /// shell/agent session).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<u32>,
    /// Optional tag/type label (e.g., "result", "request", "info", "error").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

pub fn mailbox_dir() -> Option<PathBuf> {
    let appdata = std::env::var("APPDATA").ok()?;
    let dir = PathBuf::from(appdata).join("wmux").join("mailbox");
    if let Err(e) = std::fs::create_dir_all(&dir) {
        warn!(?e, "failed to create mailbox dir");
        return None;
    }
    Some(dir)
}

/// Sanitize a channel name to a safe filename: keep alphanumeric, `-`, `_`.
fn safe_channel_name(channel: &str) -> Option<String> {
    let s: String = channel
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

fn channel_path(channel: &str) -> Option<PathBuf> {
    let safe = safe_channel_name(channel)?;
    Some(mailbox_dir()?.join(format!("{safe}.jsonl")))
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendArgs {
    pub channel: String,
    pub sender: Option<String>,
    pub message: String,
    pub kind: Option<String>,
}

#[tauri::command]
pub fn mailbox_send(args: SendArgs) -> Result<(), String> {
    send_in(&mailbox_dir().ok_or("mailbox dir unavailable")?, args)
}

/// `mailbox_send` against an explicit mailbox dir (mcp.rs, tests).
pub fn send_in(dir: &Path, args: SendArgs) -> Result<(), String> {
    let safe = safe_channel_name(&args.channel).ok_or("invalid channel name")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("create mailbox dir: {e}"))?;
    let path = dir.join(format!("{safe}.jsonl"));
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let sender = args
        .sender
        .unwrap_or_else(|| std::env::var("USERNAME").unwrap_or_else(|_| "wmux-ui".into()));
    let msg = MailboxMessage {
        timestamp_ms: now,
        sender,
        message: args.message,
        session_id: Some(std::process::id()),
        kind: args.kind,
    };
    let line = serde_json::to_string(&msg).map_err(|e| format!("serialize: {e}"))? + "\n";
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| format!("open mailbox file: {e}"))?;
    f.write_all(line.as_bytes())
        .map_err(|e| format!("write: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn mailbox_list_channels() -> Vec<String> {
    let Some(dir) = mailbox_dir() else { return vec![] };
    let Ok(entries) = std::fs::read_dir(&dir) else { return vec![] };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let p = e.path();
            if p.extension()?.to_str()? != "jsonl" {
                return None;
            }
            Some(p.file_stem()?.to_str()?.to_string())
        })
        .collect();
    names.sort();
    names
}

#[tauri::command]
pub fn mailbox_history(channel: String, limit: u32) -> Vec<MailboxMessage> {
    mailbox_dir()
        .map(|dir| history_in(&dir, &channel, limit))
        .unwrap_or_default()
}

/// `mailbox_history` against an explicit mailbox dir (mcp.rs, tests).
pub fn history_in(dir: &Path, channel: &str, limit: u32) -> Vec<MailboxMessage> {
    let Some(safe) = safe_channel_name(channel) else { return vec![] };
    let path = dir.join(format!("{safe}.jsonl"));
    let Ok(content) = std::fs::read_to_string(&path) else { return vec![] };
    let mut msgs: Vec<MailboxMessage> = content
        .lines()
        .filter_map(|line| {
            if line.trim().is_empty() {
                None
            } else {
                serde_json::from_str::<MailboxMessage>(line).ok()
            }
        })
        .collect();
    let len = msgs.len();
    if (limit as usize) < len {
        msgs.drain(..(len - limit as usize));
    }
    msgs
}

#[tauri::command]
pub fn mailbox_clear(channel: String) -> Result<(), String> {
    let path = channel_path(&channel).ok_or("invalid channel name")?;
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("remove: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn mailbox_helper_powershell() -> String {
    r#"# wmux-send: Append a message to a wmux mailbox channel.
# Add to your $PROFILE so any shell/agent can call it.
function wmux-send {
    param(
        [Parameter(Mandatory, Position=0)] [string] $Channel,
        [Parameter(Mandatory, Position=1, ValueFromRemainingArguments)] [string[]] $Message,
        [Parameter()] [string] $Kind,
        [Parameter()] [string] $Sender
    )
    $dir = Join-Path $env:APPDATA 'wmux\mailbox'
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $safe = ($Channel -replace '[^A-Za-z0-9_-]', '')
    if (-not $safe) { Write-Error 'channel name must contain at least one alphanumeric/-/_ char'; return }
    $file = Join-Path $dir ("$safe.jsonl")
    $obj = [ordered]@{
        timestampMs = [int64]([DateTimeOffset]::Now.ToUnixTimeMilliseconds())
        sender      = if ($Sender) { $Sender } else { $env:USERNAME }
        message     = ($Message -join ' ')
        sessionId   = $PID
    }
    if ($Kind) { $obj.kind = $Kind }
    $line = $obj | ConvertTo-Json -Compress
    Add-Content -Path $file -Value $line -Encoding UTF8
}

# wmux-recv: Read recent messages from a channel.
function wmux-recv {
    param(
        [Parameter(Mandatory, Position=0)] [string] $Channel,
        [int] $Tail = 20
    )
    $dir  = Join-Path $env:APPDATA 'wmux\mailbox'
    $file = Join-Path $dir ("$Channel.jsonl")
    if (-not (Test-Path $file)) { Write-Host "(empty)"; return }
    Get-Content -Path $file -Tail $Tail | ForEach-Object {
        try {
            $o = $_ | ConvertFrom-Json
            $ts = (Get-Date -UnixTimeSeconds ([math]::Floor($o.timestampMs / 1000))).ToString('HH:mm:ss')
            "[$ts $($o.sender)] $($o.message)"
        } catch { $_ }
    }
}
"#
    .to_string()
}

#[tauri::command]
pub fn mailbox_helper_bash() -> String {
    r#"# wmux-send: Append a message to a wmux mailbox channel.
# Add to ~/.bashrc, ~/.zshrc, or /etc/profile.d/wmux.sh so any shell/agent can call it.
wmux-send() {
    local channel="$1"; shift
    local message="$*"
    local appdata="${APPDATA:-/mnt/c/Users/$USER/AppData/Roaming}"
    local dir="$appdata/wmux/mailbox"
    local safe
    safe=$(echo "$channel" | tr -cd '[:alnum:]_-')
    if [ -z "$safe" ]; then echo "invalid channel" >&2; return 1; fi
    mkdir -p "$dir"
    local ts
    ts=$(date +%s%3N)  # epoch milliseconds
    printf '{"timestampMs":%s,"sender":"%s","message":"%s","sessionId":%s}\n' \
        "$ts" "${USER:-user}" "${message//\"/\\\"}" "$$" \
        >> "$dir/$safe.jsonl"
}

wmux-recv() {
    local channel="$1"
    local tail_n="${2:-20}"
    local appdata="${APPDATA:-/mnt/c/Users/$USER/AppData/Roaming}"
    local file="$appdata/wmux/mailbox/$channel.jsonl"
    if [ ! -f "$file" ]; then echo "(empty)"; return; fi
    tail -n "$tail_n" "$file"
}
"#
    .to_string()
}
