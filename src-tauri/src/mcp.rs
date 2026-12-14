//! wmux as an MCP server (Model Context Protocol, Streamable HTTP transport).
//!
//! Lets an agent (Claude Code, Codex, ...) see and drive the other wmux tabs:
//! list them, read a terminal's rendered screen, type into it, talk over the
//! mailbox, open a URL in the browser pane and pop an OS notification.
//!
//! Transport: `POST /mcp`, one JSON-RPC 2.0 message per request, answered with
//! a single `application/json` object (no SSE, no server-initiated messages,
//! no session id — the spec makes all three optional). GET/DELETE get axum's
//! 405, which the spec names for "no SSE stream here". While disabled, every
//! method and path gets 503.
//!
//! Protocol era: the initialize-handshake ("legacy") revisions 2025-03-26 ..
//! 2025-11-25. The stateless 2026-07-28 revision is not implemented; a client
//! that probes with it gets a plain-text 400, which per the 2026-07-28
//! backward-compatibility rules makes a dual-era client fall back to
//! `initialize`.
//!
//! Security: bound to 127.0.0.1 only; opt-in (503 on every request until the
//! user enables it); `Origin`, when present, must be localhost (DNS-rebinding
//! guard, MUST in the spec); and a bearer token persisted in
//! `%APPDATA%\wmux\mcp-token`. `send_input` types into real shells, so every
//! gate matters.

use crate::mailbox;
use crate::pty::PtySession;
use crate::remote::RemoteState;
use axum::{
    body::Bytes,
    extract::{Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use dashmap::DashMap;
use parking_lot::Mutex;
use serde_json::{json, Map, Value};
use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tracing::{info, warn};

/// Fixed port, next to the remote server's 8473.
pub const MCP_PORT: u16 = 8474;

/// Newest first; `initialize` answers with the first one when the client asks
/// for a version not in this list.
const SUPPORTED_VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26"];

/// Delay between the typed text and the submitting `\r`. Same trick as the
/// phone page: a CR that lands in the same burst as the text is taken as part
/// of a paste by TUIs like Claude Code, and the prompt never submits.
const SUBMIT_DELAY_MS: u64 = 220;

/// Per `send_input` call. Far above any real prompt; keeps one call from
/// stuffing the ConPTY input pipe of a tab that is not reading.
const MAX_INPUT_BYTES: usize = 64 * 1024;

type Sessions = Arc<DashMap<String, Arc<PtySession>>>;

/// Lives in `AppState`.
pub struct McpState {
    pub token: String,
    /// Opt-in switch (settings `mcp_enabled`). Off = every request gets 503.
    pub enabled: AtomicBool,
    /// Why the listener is not up (e.g. port already taken). None = fine.
    bind_error: Mutex<Option<String>>,
}

impl Default for McpState {
    fn default() -> Self {
        Self::with_token(load_or_create_token())
    }
}

impl McpState {
    fn with_token(token: String) -> Self {
        Self {
            token,
            enabled: AtomicBool::new(false),
            bind_error: Mutex::new(None),
        }
    }
}

fn load_or_create_token() -> String {
    let Some(dir) = std::env::var("APPDATA")
        .ok()
        .map(|a| std::path::PathBuf::from(a).join("wmux"))
    else {
        return new_token();
    };
    let path = dir.join("mcp-token");
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let t = existing.trim().to_string();
        if !t.is_empty() {
            return t;
        }
    }
    let token = new_token();
    let _ = std::fs::create_dir_all(&dir);
    if let Err(e) = std::fs::write(&path, &token) {
        // Still usable for this run; the user just has to re-copy it next time.
        warn!(?e, "could not persist mcp-token");
    }
    token
}

fn new_token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

/// Side effects that need the Tauri app (event emit, OS toast). A closure so
/// the router is testable without an `AppHandle`.
pub enum Effect {
    OpenBrowser(String),
    Notify { title: String, body: String },
}

/// `Err` = the action did not happen; the tool reports it as `isError`.
type EffectSink = Arc<dyn Fn(Effect) -> Result<(), String> + Send + Sync>;

/// Write bytes to a tab's PTY. `Err` = unknown tab or I/O failure. Blocking
/// (a full ConPTY pipe blocks), so only ever called via `spawn_blocking`.
/// A closure so tests can record the writes.
type PtyWrite = Arc<dyn Fn(&str, &[u8]) -> Result<(), String> + Send + Sync>;

struct Ctx {
    mcp: Arc<McpState>,
    remote: Arc<RemoteState>,
    pty_write: PtyWrite,
    /// One lock per tab, held across text + delay + `\r`, so two parallel
    /// `send_input` calls to one tab cannot glue their prompts together.
    /// ponytail: never pruned; one tiny entry per tab id ever typed into.
    input_locks: DashMap<String, Arc<tokio::sync::Mutex<()>>>,
    /// `%APPDATA%\wmux\mailbox`; None when APPDATA is unset.
    mailbox_dir: Option<PathBuf>,
    effects: EffectSink,
}

fn router(ctx: Arc<Ctx>) -> Router {
    Router::new()
        .route("/mcp", post(mcp_post))
        .fallback(|| async { StatusCode::NOT_FOUND })
        // Outermost, so 405s and 404s are 503 too while disabled.
        .layer(middleware::from_fn_with_state(ctx.clone(), enabled_gate))
        .with_state(ctx)
}

// ---------------------------------------------------------------------------
// HTTP gates
// ---------------------------------------------------------------------------

/// `Origin` is localhost over http(s). Anything else — another site, `null`
/// from a sandboxed frame, garbage — is a DNS-rebinding suspect.
fn origin_is_local(origin: &str) -> bool {
    let Ok(url) = tauri::Url::parse(origin) else {
        return false;
    };
    matches!(url.scheme(), "http" | "https")
        && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

/// Constant-time compare, so the token cannot be guessed byte by byte from
/// response timing.
fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn bearer_ok(headers: &HeaderMap, token: &str) -> bool {
    let Some(value) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    else {
        return false;
    };
    let Some((scheme, given)) = value.split_once(' ') else {
        return false;
    };
    scheme.eq_ignore_ascii_case("bearer") && ct_eq(given.trim().as_bytes(), token.as_bytes())
}

fn rpc_error(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message.into() } })
}

/// Opt-in: while disabled, every request on every path gets 503.
async fn enabled_gate(State(ctx): State<Arc<Ctx>>, req: Request, next: Next) -> Response {
    if !ctx.mcp.enabled.load(Ordering::Relaxed) {
        return (StatusCode::SERVICE_UNAVAILABLE, "wmux MCP server is disabled").into_response();
    }
    next.run(req).await
}

async fn mcp_post(State(ctx): State<Arc<Ctx>>, headers: HeaderMap, body: Bytes) -> Response {
    if let Some(origin) = headers.get(header::ORIGIN) {
        if !origin_is_local(origin.to_str().unwrap_or("")) {
            return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
        }
    }
    if !bearer_ok(&headers, &ctx.mcp.token) {
        return (StatusCode::UNAUTHORIZED, "missing or bad bearer token").into_response();
    }

    let Ok(msg) = serde_json::from_slice::<Value>(&body) else {
        let err = rpc_error(Value::Null, -32700, "Parse error");
        return (StatusCode::BAD_REQUEST, Json(err)).into_response();
    };
    // Batches were removed in 2025-06-18; a bare array (or a scalar) is invalid.
    let Some(obj) = msg.as_object() else {
        let err = rpc_error(Value::Null, -32600, "Invalid Request: expected one JSON-RPC object");
        return (StatusCode::BAD_REQUEST, Json(err)).into_response();
    };
    let Some(method) = obj.get("method").and_then(Value::as_str) else {
        // A JSON-RPC response from the client. We never send requests, so there
        // is nothing to match it to — accept and drop, as the spec allows.
        if obj.contains_key("result") || obj.contains_key("error") {
            return StatusCode::ACCEPTED.into_response();
        }
        let err = rpc_error(Value::Null, -32600, "Invalid Request");
        return (StatusCode::BAD_REQUEST, Json(err)).into_response();
    };

    // After initialize, clients send the negotiated version in this header and
    // an unsupported one MUST get a 400. Also what turns a 2026-07-28 probe into
    // the "fall back to initialize" signal (body deliberately not JSON-RPC).
    if method != "initialize" {
        if let Some(v) = headers.get("mcp-protocol-version") {
            let v = v.to_str().unwrap_or("");
            if !SUPPORTED_VERSIONS.contains(&v) {
                return (
                    StatusCode::BAD_REQUEST,
                    format!(
                        "Unsupported MCP-Protocol-Version {v:?}; supported: {}",
                        SUPPORTED_VERSIONS.join(", ")
                    ),
                )
                    .into_response();
            }
        }
    }

    // No id = notification (`notifications/initialized`, `.../cancelled`):
    // nothing to answer.
    let Some(id) = obj.get("id").cloned() else {
        return StatusCode::ACCEPTED.into_response();
    };
    if !(id.is_string() || id.is_number()) || obj.get("jsonrpc").and_then(Value::as_str) != Some("2.0")
    {
        let err = rpc_error(Value::Null, -32600, "Invalid Request");
        return (StatusCode::BAD_REQUEST, Json(err)).into_response();
    }

    let params = obj.get("params").cloned().unwrap_or_else(|| json!({}));
    let reply = match dispatch(&ctx, method, &params).await {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, message)) => rpc_error(id, code, message),
    };
    Json(reply).into_response()
}

// ---------------------------------------------------------------------------
// JSON-RPC methods
// ---------------------------------------------------------------------------

/// Echo the client's version when supported, else offer the newest we speak
/// (the client then decides whether to disconnect).
fn negotiate_version(requested: Option<&str>) -> &'static str {
    SUPPORTED_VERSIONS
        .iter()
        .find(|v| Some(**v) == requested)
        .copied()
        .unwrap_or(SUPPORTED_VERSIONS[0])
}

async fn dispatch(ctx: &Ctx, method: &str, params: &Value) -> Result<Value, (i64, String)> {
    match method {
        "initialize" => Ok(json!({
            "protocolVersion": negotiate_version(
                params.get("protocolVersion").and_then(Value::as_str)
            ),
            "capabilities": { "tools": { "listChanged": false } },
            "serverInfo": {
                "name": "wmux",
                "title": "wmux terminal",
                "version": env!("CARGO_PKG_VERSION"),
            },
            "instructions": "wmux is the Windows terminal multiplexer this agent may be running in. \
                Call list_tabs first to get tab ids, then read_terminal / send_input on them. \
                mailbox_send / mailbox_read pass messages between agents.",
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tool_defs() })),
        "tools/call" => call_tool(ctx, params).await,
        _ => Err((-32601, format!("Method not found: {method}"))),
    }
}

fn tool_defs() -> Value {
    let tab_id = json!({ "type": "string", "description": "tabId from list_tabs" });
    let channel = json!({
        "type": "string",
        "description": "Channel name (letters, digits, - and _)"
    });
    json!([
        {
            "name": "list_tabs",
            "title": "List terminal tabs",
            "description": "List every live wmux terminal tab: tabId, title, workspace, agent state (idle/working/needs-input/done) and which agent (claude/codex/gemini/opencode) runs in it.",
            "inputSchema": { "type": "object", "additionalProperties": false },
            "annotations": { "readOnlyHint": true },
        },
        {
            "name": "read_terminal",
            "title": "Read a terminal screen",
            "description": "Return the currently visible screen of a tab as plain text (rendered, no escape codes).",
            "inputSchema": {
                "type": "object",
                "properties": { "tab_id": tab_id },
                "required": ["tab_id"],
            },
            "annotations": { "readOnlyHint": true },
        },
        {
            "name": "send_input",
            "title": "Type into a terminal",
            "description": "Write text into a tab's terminal as if typed. With submit=true, Enter is pressed afterwards.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab_id": tab_id,
                    "text": { "type": "string", "description": "Text to type" },
                    "submit": { "type": "boolean", "description": "Press Enter after the text (default false)" },
                },
                "required": ["tab_id", "text"],
            },
            "annotations": { "destructiveHint": true, "openWorldHint": false },
        },
        {
            "name": "mailbox_send",
            "title": "Send a mailbox message",
            "description": "Append a message to a wmux mailbox channel (shared with other agents, shells and the wmux UI).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "channel": channel,
                    "message": { "type": "string" },
                    "sender": { "type": "string", "description": "Sender label (default: mcp)" },
                    "kind": { "type": "string", "description": "Optional tag, e.g. request, result, info, error" },
                },
                "required": ["channel", "message"],
            },
            "annotations": { "destructiveHint": false },
        },
        {
            "name": "mailbox_read",
            "title": "Read a mailbox channel",
            "description": "Return the most recent messages of a mailbox channel, oldest first.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "channel": channel,
                    "limit": { "type": "integer", "minimum": 1, "maximum": 500, "description": "Max messages (default 20)" },
                },
                "required": ["channel"],
            },
            "annotations": { "readOnlyHint": true },
        },
        {
            "name": "open_browser",
            "title": "Open a URL in wmux",
            "description": "Open an http(s) URL in the wmux browser pane next to the terminals.",
            "inputSchema": {
                "type": "object",
                "properties": { "url": { "type": "string", "description": "http:// or https:// URL" } },
                "required": ["url"],
            },
            "annotations": { "destructiveHint": false },
        },
        {
            "name": "notify",
            "title": "Desktop notification",
            "description": "Show an OS notification to the user (e.g. when a long task finished or input is needed).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string" },
                    "body": { "type": "string" },
                },
                "required": ["title"],
            },
            "annotations": { "destructiveHint": false },
        },
    ])
}

/// Bad arguments and failed actions are tool *execution* errors (`isError`),
/// which the model sees and can correct; only a malformed call itself (no
/// name, unknown tool) is a JSON-RPC protocol error.
async fn call_tool(ctx: &Ctx, params: &Value) -> Result<Value, (i64, String)> {
    let name = params
        .get("name")
        .and_then(Value::as_str)
        .ok_or((-32602, "Invalid params: missing tool name".to_string()))?;
    let empty = Map::new();
    let args = match params.get("arguments") {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(m)) => m,
        Some(_) => return Err((-32602, "Invalid params: arguments must be an object".into())),
    };
    info!(tool = name, "mcp tool call");
    let outcome = match name {
        "list_tabs" => list_tabs(ctx),
        "read_terminal" => read_terminal(ctx, args),
        "send_input" => send_input(ctx, args).await,
        "mailbox_send" => mailbox_send(ctx, args),
        "mailbox_read" => mailbox_read(ctx, args),
        "open_browser" => open_browser(ctx, args),
        "notify" => notify(ctx, args),
        _ => return Err((-32602, format!("Unknown tool: {name}"))),
    };
    let (text, is_error) = match outcome {
        Ok(t) => (t, false),
        Err(t) => (t, true),
    };
    Ok(json!({ "content": [{ "type": "text", "text": text }], "isError": is_error }))
}

type ToolResult = Result<String, String>;
type Args = Map<String, Value>;

fn req_str<'a>(args: &'a Args, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("missing string argument `{key}`"))
}

fn opt_str(args: &Args, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn truncate_chars(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

fn no_tab(tab_id: &str) -> String {
    format!("no terminal with tab_id {tab_id:?}; call list_tabs")
}

fn list_tabs(ctx: &Ctx) -> ToolResult {
    let snap: Value =
        serde_json::from_str(&ctx.remote.snapshot()).map_err(|e| format!("bad snapshot: {e}"))?;
    let tabs = snap.get("tabs").cloned().unwrap_or_else(|| json!([]));
    serde_json::to_string_pretty(&tabs).map_err(|e| e.to_string())
}

fn read_terminal(ctx: &Ctx, args: &Args) -> ToolResult {
    let tab_id = req_str(args, "tab_id")?;
    let screen = ctx
        .remote
        .screen_contents(tab_id)
        .ok_or_else(|| no_tab(tab_id))?;
    Ok(screen.trim_end().to_string())
}

async fn send_input(ctx: &Ctx, args: &Args) -> ToolResult {
    let tab_id = req_str(args, "tab_id")?;
    let text = req_str(args, "text")?;
    let submit = args.get("submit").and_then(Value::as_bool).unwrap_or(false);
    if text.len() > MAX_INPUT_BYTES {
        return Err(format!(
            "text is {} bytes; max {MAX_INPUT_BYTES} per call, split it",
            text.len()
        ));
    }
    if text.is_empty() && !submit {
        return Err("nothing to send: text is empty and submit is false".into());
    }
    let lock = ctx.input_locks.entry(tab_id.to_string()).or_default().clone();
    let _held = lock.lock().await;
    if !text.is_empty() {
        pty_write(ctx, tab_id, text.as_bytes().to_vec()).await?;
    }
    if submit {
        if !text.is_empty() {
            tokio::time::sleep(std::time::Duration::from_millis(SUBMIT_DELAY_MS)).await;
        }
        pty_write(ctx, tab_id, b"\r".to_vec()).await?;
    }
    Ok(format!(
        "wrote {} chars to {tab_id}{}",
        text.chars().count(),
        if submit { " + Enter" } else { "" }
    ))
}

/// Off the runtime thread: a blocked PTY write must not stall every other
/// MCP request on this single-threaded server.
async fn pty_write(ctx: &Ctx, tab_id: &str, data: Vec<u8>) -> Result<(), String> {
    let write = ctx.pty_write.clone();
    let tab_id = tab_id.to_string();
    tokio::task::spawn_blocking(move || write(&tab_id, &data))
        .await
        .map_err(|e| format!("write task failed: {e}"))?
}

fn mailbox_dir(ctx: &Ctx) -> Result<&std::path::Path, String> {
    ctx.mailbox_dir
        .as_deref()
        .ok_or_else(|| "mailbox unavailable: %APPDATA% is not set".to_string())
}

fn mailbox_send(ctx: &Ctx, args: &Args) -> ToolResult {
    let channel = req_str(args, "channel")?.to_string();
    mailbox::send_in(mailbox_dir(ctx)?, mailbox::SendArgs {
        channel: channel.clone(),
        sender: Some(opt_str(args, "sender").unwrap_or_else(|| "mcp".into())),
        message: req_str(args, "message")?.to_string(),
        kind: opt_str(args, "kind"),
    })?;
    Ok(format!("sent to #{channel}"))
}

fn mailbox_read(ctx: &Ctx, args: &Args) -> ToolResult {
    let channel = req_str(args, "channel")?;
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .unwrap_or(20)
        .clamp(1, 500) as u32;
    let msgs = mailbox::history_in(mailbox_dir(ctx)?, channel, limit);
    serde_json::to_string_pretty(&msgs).map_err(|e| e.to_string())
}

/// Only http(s) with a host: never file://, javascript:, custom protocols.
fn validate_web_url(raw: &str) -> Result<String, String> {
    let url = tauri::Url::parse(raw.trim()).map_err(|e| format!("invalid url: {e}"))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("only http:// and https:// URLs can be opened".into());
    }
    Ok(url.to_string())
}

fn open_browser(ctx: &Ctx, args: &Args) -> ToolResult {
    let url = validate_web_url(req_str(args, "url")?)?;
    (ctx.effects)(Effect::OpenBrowser(url.clone()))?;
    Ok(format!("opened {url} in the wmux browser pane"))
}

fn notify(ctx: &Ctx, args: &Args) -> ToolResult {
    let title = req_str(args, "title")?.trim();
    if title.is_empty() {
        return Err("title must not be empty".into());
    }
    // Toasts truncate long text anyway; cap so a runaway agent can't push MBs.
    let title = truncate_chars(title, 120);
    let body = truncate_chars(&opt_str(args, "body").unwrap_or_default(), 1000);
    (ctx.effects)(Effect::Notify { title, body })?;
    Ok("notification shown".into())
}

// ---------------------------------------------------------------------------
// Server + Tauri commands
// ---------------------------------------------------------------------------

/// Bind 127.0.0.1:8474 on a dedicated thread/runtime (same reasoning as
/// remote.rs: no dependency on a runtime being entered at setup time). The
/// listener stays up while disabled and answers 503.
pub fn start(
    app: tauri::AppHandle,
    mcp: Arc<McpState>,
    remote: Arc<RemoteState>,
    sessions: Sessions,
) {
    let effects: EffectSink = Arc::new(move |effect| match effect {
        Effect::OpenBrowser(url) => {
            use tauri::Emitter;
            app.emit("mcp-open-browser", url).map_err(|e| {
                warn!(?e, "mcp open_browser emit failed");
                format!("could not reach the wmux window: {e}")
            })
        }
        Effect::Notify { title, body } => {
            use tauri_plugin_notification::NotificationExt;
            app.notification()
                .builder()
                .title(title)
                .body(body)
                .show()
                .map_err(|e| {
                    warn!(?e, "mcp notify failed");
                    format!("notification failed: {e}")
                })
        }
    });
    let pty_write: PtyWrite = Arc::new(move |tab_id, data| {
        // Clone the Arc out so the DashMap guard is not held during the write.
        let session = sessions
            .get(tab_id)
            .map(|s| s.value().clone())
            .ok_or_else(|| no_tab(tab_id))?;
        session.write(data).map_err(|e| format!("write failed: {e}"))
    });
    let ctx = Arc::new(Ctx {
        mcp: mcp.clone(),
        remote,
        pty_write,
        input_locks: DashMap::new(),
        mailbox_dir: mailbox::mailbox_dir(),
        effects,
    });

    std::thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        {
            Ok(rt) => rt,
            Err(e) => {
                *mcp.bind_error.lock() = Some(format!("runtime: {e}"));
                return;
            }
        };
        rt.block_on(async move {
            match tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, MCP_PORT)).await {
                Ok(listener) => {
                    info!(port = MCP_PORT, "mcp server listening on 127.0.0.1");
                    if let Err(e) = axum::serve(listener, router(ctx)).await {
                        *mcp.bind_error.lock() = Some(format!("stopped: {e}"));
                    }
                }
                Err(e) => {
                    warn!(?e, "mcp server failed to bind");
                    *mcp.bind_error.lock() =
                        Some(format!("cannot listen on 127.0.0.1:{MCP_PORT}: {e}"));
                }
            }
        });
    });
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpInfo {
    pub endpoint: String,
    pub token: String,
    pub enabled: bool,
    /// Listener failure (e.g. port taken by another wmux build), if any.
    pub error: Option<String>,
}

#[tauri::command]
pub fn get_mcp_info(state: tauri::State<'_, crate::AppState>) -> McpInfo {
    McpInfo {
        endpoint: format!("http://127.0.0.1:{MCP_PORT}/mcp"),
        token: state.mcp.token.clone(),
        enabled: state.mcp.enabled.load(Ordering::Relaxed),
        error: state.mcp.bind_error.lock().clone(),
    }
}

#[tauri::command]
pub fn set_mcp_enabled(enabled: bool, state: tauri::State<'_, crate::AppState>) {
    state.mcp.enabled.store(enabled, Ordering::Relaxed);
    info!(enabled, "mcp server toggled");
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    const TOKEN: &str = "test-token";

    struct Harness {
        ctx: Arc<Ctx>,
        effects: Arc<Mutex<Vec<String>>>,
        /// Make every effect fail (window gone, toast refused).
        effects_fail: Arc<AtomicBool>,
        /// (tab_id, bytes) per PTY write, in order.
        writes: Arc<Mutex<Vec<(String, String)>>>,
        mailbox: PathBuf,
    }

    impl Drop for Harness {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.mailbox);
        }
    }

    /// Only tab "t1" exists. Nothing touches %APPDATA%.
    fn harness(enabled: bool) -> Harness {
        let effects = Arc::new(Mutex::new(Vec::new()));
        let effects_fail = Arc::new(AtomicBool::new(false));
        let writes = Arc::new(Mutex::new(Vec::new()));
        let mailbox = std::env::temp_dir().join(format!("wmux-mcp-test-{}", uuid::Uuid::new_v4()));
        let mcp = Arc::new(McpState::with_token(TOKEN.into()));
        mcp.enabled.store(enabled, Ordering::Relaxed);
        let (sink, fail, log) = (effects.clone(), effects_fail.clone(), writes.clone());
        let ctx = Arc::new(Ctx {
            mcp,
            remote: Arc::new(RemoteState::for_test()),
            pty_write: Arc::new(move |tab, data| {
                if tab != "t1" {
                    return Err(no_tab(tab));
                }
                log.lock()
                    .push((tab.to_string(), String::from_utf8_lossy(data).into_owned()));
                Ok(())
            }),
            input_locks: DashMap::new(),
            mailbox_dir: Some(mailbox.clone()),
            effects: Arc::new(move |e| {
                if fail.load(Ordering::Relaxed) {
                    return Err("window closed".into());
                }
                sink.lock().push(match e {
                    Effect::OpenBrowser(u) => format!("open {u}"),
                    Effect::Notify { title, body } => format!("notify {title}|{body}"),
                });
                Ok(())
            }),
        });
        Harness {
            ctx,
            effects,
            effects_fail,
            writes,
            mailbox,
        }
    }

    fn written(h: &Harness) -> Vec<String> {
        h.writes.lock().iter().map(|(_, d)| d.clone()).collect()
    }

    fn text_of(v: &Value) -> &str {
        v["result"]["content"][0]["text"].as_str().unwrap()
    }

    fn req(body: &str, extra: &[(&str, &str)]) -> Request<Body> {
        let mut b = Request::post("/mcp")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::ACCEPT, "application/json, text/event-stream")
            .header(header::AUTHORIZATION, format!("Bearer {TOKEN}"));
        for (k, v) in extra {
            b = b.header(*k, *v);
        }
        b.body(Body::from(body.to_string())).unwrap()
    }

    async fn send(h: &Harness, r: Request<Body>) -> (StatusCode, String) {
        let res = router(h.ctx.clone()).oneshot(r).await.unwrap();
        let status = res.status();
        let bytes = axum::body::to_bytes(res.into_body(), 1 << 20).await.unwrap();
        (status, String::from_utf8(bytes.to_vec()).unwrap())
    }

    async fn rpc(h: &Harness, body: &str) -> Value {
        let (status, text) = send(h, req(body, &[])).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        serde_json::from_str(&text).unwrap()
    }

    async fn call(h: &Harness, name: &str, args: Value) -> Value {
        let body = json!({
            "jsonrpc": "2.0", "id": 7, "method": "tools/call",
            "params": { "name": name, "arguments": args }
        });
        rpc(h, &body.to_string()).await
    }

    #[tokio::test]
    async fn initialize_echoes_supported_version() {
        let h = harness(true);
        let v = rpc(
            &h,
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}"#,
        )
        .await;
        assert_eq!(v["id"], 1);
        assert_eq!(v["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(v["result"]["serverInfo"]["name"], "wmux");
        assert!(v["result"]["capabilities"]["tools"].is_object());
    }

    #[tokio::test]
    async fn initialize_unknown_version_gets_latest() {
        let h = harness(true);
        let v = rpc(
            &h,
            r#"{"jsonrpc":"2.0","id":"a","method":"initialize","params":{"protocolVersion":"1999-01-01"}}"#,
        )
        .await;
        assert_eq!(v["id"], "a");
        assert_eq!(v["result"]["protocolVersion"], SUPPORTED_VERSIONS[0]);
    }

    #[tokio::test]
    async fn initialized_notification_is_202_without_body() {
        let h = harness(true);
        let (status, body) = send(
            &h,
            req(
                r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
                &[("mcp-protocol-version", "2025-11-25")],
            ),
        )
        .await;
        assert_eq!(status, StatusCode::ACCEPTED);
        assert!(body.is_empty());
    }

    #[tokio::test]
    async fn ping_returns_empty_result() {
        let h = harness(true);
        let v = rpc(&h, r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#).await;
        assert_eq!(v["result"], json!({}));
    }

    #[tokio::test]
    async fn tools_list_has_every_tool_with_object_schema() {
        let h = harness(true);
        let v = rpc(&h, r#"{"jsonrpc":"2.0","id":3,"method":"tools/list"}"#).await;
        let tools = v["result"]["tools"].as_array().unwrap();
        let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(
            names,
            [
                "list_tabs",
                "read_terminal",
                "send_input",
                "mailbox_send",
                "mailbox_read",
                "open_browser",
                "notify"
            ]
        );
        for t in tools {
            assert_eq!(t["inputSchema"]["type"], "object", "{}", t["name"]);
        }
    }

    #[tokio::test]
    async fn unknown_method_is_32601() {
        let h = harness(true);
        let v = rpc(&h, r#"{"jsonrpc":"2.0","id":4,"method":"resources/list"}"#).await;
        assert_eq!(v["error"]["code"], -32601);
        assert_eq!(v["id"], 4);
    }

    #[tokio::test]
    async fn unknown_tool_is_protocol_error() {
        let h = harness(true);
        let v = call(&h, "rm_rf", json!({})).await;
        assert_eq!(v["error"]["code"], -32602);
    }

    #[tokio::test]
    async fn bad_auth_is_401() {
        let h = harness(true);
        let body = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
        let no_auth = Request::post("/mcp").body(Body::from(body)).unwrap();
        assert_eq!(send(&h, no_auth).await.0, StatusCode::UNAUTHORIZED);
        let wrong = Request::post("/mcp")
            .header(header::AUTHORIZATION, "Bearer nope")
            .body(Body::from(body))
            .unwrap();
        assert_eq!(send(&h, wrong).await.0, StatusCode::UNAUTHORIZED);
        // Token without the scheme is not accepted either.
        let bare = Request::post("/mcp")
            .header(header::AUTHORIZATION, TOKEN)
            .body(Body::from(body))
            .unwrap();
        assert_eq!(send(&h, bare).await.0, StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn disabled_is_503_even_with_good_auth() {
        let h = harness(false);
        let (status, _) = send(&h, req(r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#, &[])).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn disabled_is_503_for_every_method_and_path() {
        let h = harness(false);
        for r in [
            Request::get("/mcp").body(Body::empty()).unwrap(),
            Request::delete("/mcp").body(Body::empty()).unwrap(),
            Request::get("/").body(Body::empty()).unwrap(),
            Request::post("/other").body(Body::empty()).unwrap(),
        ] {
            let what = format!("{} {}", r.method(), r.uri());
            assert_eq!(send(&h, r).await.0, StatusCode::SERVICE_UNAVAILABLE, "{what}");
        }
        // Enabled: unknown path is a plain 404.
        let h = harness(true);
        let r = Request::get("/other").body(Body::empty()).unwrap();
        assert_eq!(send(&h, r).await.0, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn foreign_origin_is_403_local_origin_ok() {
        let h = harness(true);
        let body = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
        let (status, _) = send(&h, req(body, &[("origin", "https://evil.example")])).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _) = send(&h, req(body, &[("origin", "http://localhost:5173")])).await;
        assert_eq!(status, StatusCode::OK);
    }

    #[tokio::test]
    async fn unsupported_protocol_header_is_400() {
        let h = harness(true);
        let (status, body) = send(
            &h,
            req(
                r#"{"jsonrpc":"2.0","id":1,"method":"server/discover"}"#,
                &[("mcp-protocol-version", "2026-07-28")],
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        // Not a JSON-RPC error body: that is what tells a dual-era client to
        // fall back to initialize.
        assert!(serde_json::from_str::<Value>(&body).is_err());
    }

    #[tokio::test]
    async fn malformed_bodies_are_400() {
        let h = harness(true);
        let (status, body) = send(&h, req("{not json", &[])).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(body.contains("-32700"));
        let (status, _) = send(&h, req(r#"[{"jsonrpc":"2.0","id":1,"method":"ping"}]"#, &[])).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn get_is_405() {
        let h = harness(true);
        let r = Request::get("/mcp")
            .header(header::AUTHORIZATION, format!("Bearer {TOKEN}"))
            .body(Body::empty())
            .unwrap();
        assert_eq!(send(&h, r).await.0, StatusCode::METHOD_NOT_ALLOWED);
    }

    #[tokio::test]
    async fn list_tabs_returns_snapshot_tabs() {
        let h = harness(true);
        h.ctx
            .remote
            .set_snapshot(r#"{"tabs":[{"tabId":"t1","title":"claude"}]}"#.into());
        let v = call(&h, "list_tabs", json!({})).await;
        assert_eq!(v["result"]["isError"], false);
        let text = v["result"]["content"][0]["text"].as_str().unwrap();
        let tabs: Value = serde_json::from_str(text).unwrap();
        assert_eq!(tabs[0]["tabId"], "t1");
    }

    #[tokio::test]
    async fn read_terminal_renders_screen_and_flags_unknown_tab() {
        let h = harness(true);
        h.ctx.remote.ensure_screen("mcp-test-tab", 5, 40);
        h.ctx.remote.push_output("mcp-test-tab", b"hello \x1b[31mred\x1b[0m");
        let v = call(&h, "read_terminal", json!({ "tab_id": "mcp-test-tab" })).await;
        assert_eq!(v["result"]["content"][0]["text"], "hello red");
        assert_eq!(v["result"]["isError"], false);

        let v = call(&h, "read_terminal", json!({ "tab_id": "nope" })).await;
        assert_eq!(v["result"]["isError"], true);
        // Missing argument is an execution error the model can fix, not -32602.
        let v = call(&h, "read_terminal", json!({})).await;
        assert_eq!(v["result"]["isError"], true);
    }

    #[tokio::test]
    async fn send_input_to_unknown_tab_is_tool_error() {
        let h = harness(true);
        let v = call(&h, "send_input", json!({ "tab_id": "nope", "text": "ls", "submit": true })).await;
        assert_eq!(v["result"]["isError"], true);
        assert!(written(&h).is_empty());
    }

    #[tokio::test]
    async fn send_input_submit_writes_text_then_cr() {
        let h = harness(true);
        let v = call(&h, "send_input", json!({ "tab_id": "t1", "text": "ls -la", "submit": true })).await;
        assert_eq!(v["result"]["isError"], false, "{v}");
        assert_eq!(written(&h), ["ls -la", "\r"]);
    }

    #[tokio::test]
    async fn send_input_without_submit_writes_no_cr() {
        let h = harness(true);
        let v = call(&h, "send_input", json!({ "tab_id": "t1", "text": "draft" })).await;
        assert_eq!(v["result"]["isError"], false, "{v}");
        assert_eq!(written(&h), ["draft"]);
    }

    #[tokio::test]
    async fn send_input_empty_text_submit_is_bare_enter() {
        let h = harness(true);
        let v = call(&h, "send_input", json!({ "tab_id": "t1", "text": "", "submit": true })).await;
        assert_eq!(v["result"]["isError"], false, "{v}");
        assert_eq!(written(&h), ["\r"]);
        // Empty text and no submit has nothing to do: tell the model.
        let v = call(&h, "send_input", json!({ "tab_id": "t1", "text": "" })).await;
        assert_eq!(v["result"]["isError"], true);
        assert_eq!(written(&h), ["\r"]);
    }

    #[tokio::test]
    async fn send_input_rejects_oversized_text() {
        let h = harness(true);
        let big = "x".repeat(MAX_INPUT_BYTES + 1);
        let v = call(&h, "send_input", json!({ "tab_id": "t1", "text": big })).await;
        assert_eq!(v["result"]["isError"], true);
        assert!(written(&h).is_empty());
    }

    #[tokio::test]
    async fn parallel_send_inputs_to_one_tab_do_not_interleave() {
        let h = harness(true);
        let (a, b) = tokio::join!(
            call(&h, "send_input", json!({ "tab_id": "t1", "text": "A", "submit": true })),
            call(&h, "send_input", json!({ "tab_id": "t1", "text": "B", "submit": true })),
        );
        assert_eq!(a["result"]["isError"], false);
        assert_eq!(b["result"]["isError"], false);
        let w = written(&h);
        assert!(
            w == ["A", "\r", "B", "\r"] || w == ["B", "\r", "A", "\r"],
            "interleaved: {w:?}"
        );
    }

    #[tokio::test]
    async fn mailbox_send_then_read_with_default_sender_and_limit_clamp() {
        let h = harness(true);
        for i in 0..3 {
            let v = call(&h, "mailbox_send", json!({ "channel": "team", "message": format!("m{i}") })).await;
            assert_eq!(v["result"]["isError"], false, "{v}");
        }
        let v = call(
            &h,
            "mailbox_send",
            json!({ "channel": "team", "message": "m3", "sender": "codex", "kind": "result" }),
        )
        .await;
        assert_eq!(v["result"]["isError"], false, "{v}");

        let v = call(&h, "mailbox_read", json!({ "channel": "team", "limit": 2 })).await;
        let msgs: Value = serde_json::from_str(text_of(&v)).unwrap();
        assert_eq!(msgs.as_array().unwrap().len(), 2);
        assert_eq!(msgs[0]["message"], "m2");
        assert_eq!(msgs[0]["sender"], "mcp");
        assert_eq!(msgs[1]["sender"], "codex");
        assert_eq!(msgs[1]["kind"], "result");

        // limit 0 clamps up to 1, a huge one down to 500 (= everything here).
        let v = call(&h, "mailbox_read", json!({ "channel": "team", "limit": 0 })).await;
        let msgs: Value = serde_json::from_str(text_of(&v)).unwrap();
        assert_eq!(msgs.as_array().unwrap().len(), 1);
        let v = call(&h, "mailbox_read", json!({ "channel": "team", "limit": 100000 })).await;
        let msgs: Value = serde_json::from_str(text_of(&v)).unwrap();
        assert_eq!(msgs.as_array().unwrap().len(), 4);

        // Unsafe channel names never reach the filesystem.
        let v = call(&h, "mailbox_send", json!({ "channel": "../..", "message": "x" })).await;
        assert_eq!(v["result"]["isError"], true);
    }

    #[tokio::test]
    async fn open_browser_only_web_urls() {
        let h = harness(true);
        let v = call(&h, "open_browser", json!({ "url": "file:///C:/Windows/win.ini" })).await;
        assert_eq!(v["result"]["isError"], true);
        let v = call(&h, "open_browser", json!({ "url": "javascript:alert(1)" })).await;
        assert_eq!(v["result"]["isError"], true);
        assert!(h.effects.lock().is_empty());

        let v = call(&h, "open_browser", json!({ "url": "https://example.com/x" })).await;
        assert_eq!(v["result"]["isError"], false);
        assert_eq!(*h.effects.lock(), ["open https://example.com/x"]);
    }

    #[tokio::test]
    async fn failed_effects_are_tool_errors() {
        let h = harness(true);
        h.effects_fail.store(true, Ordering::Relaxed);
        let v = call(&h, "open_browser", json!({ "url": "https://example.com" })).await;
        assert_eq!(v["result"]["isError"], true);
        assert!(text_of(&v).contains("window closed"));
        let v = call(&h, "notify", json!({ "title": "done" })).await;
        assert_eq!(v["result"]["isError"], true);
    }

    #[tokio::test]
    async fn notify_requires_title_and_caps_length() {
        let h = harness(true);
        let v = call(&h, "notify", json!({ "title": "  " })).await;
        assert_eq!(v["result"]["isError"], true);
        let long = "x".repeat(5000);
        let v = call(&h, "notify", json!({ "title": "done", "body": long })).await;
        assert_eq!(v["result"]["isError"], false);
        let got = h.effects.lock()[0].clone();
        assert_eq!(got.len(), "notify done|".len() + 1000);
    }

    #[test]
    fn origin_rules() {
        assert!(origin_is_local("http://localhost"));
        assert!(origin_is_local("http://127.0.0.1:8474"));
        assert!(origin_is_local("https://[::1]:3000"));
        assert!(!origin_is_local("null"));
        assert!(!origin_is_local("http://localhost.evil.com"));
        assert!(!origin_is_local("http://127.0.0.1.nip.io"));
        assert!(!origin_is_local("file://localhost"));
        assert!(!origin_is_local("tauri://localhost"));
    }

    #[test]
    fn negotiate_version_rules() {
        assert_eq!(negotiate_version(Some("2025-03-26")), "2025-03-26");
        assert_eq!(negotiate_version(Some("2026-07-28")), SUPPORTED_VERSIONS[0]);
        assert_eq!(negotiate_version(None), SUPPORTED_VERSIONS[0]);
    }
}
