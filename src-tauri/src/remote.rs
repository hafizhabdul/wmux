//! Remote access over Tailscale.
//!
//! Spins up a tiny HTTP server bound to the machine's Tailscale interface
//! (100.64.0.0/10 CGNAT range) so a phone on the same tailnet can:
//!   - see the live agent state of every tab (pushed from the frontend), and
//!   - inject input into the *real* PTY session running on this machine.
//!
//! Security model: bound to the tailnet IP only (not 0.0.0.0, so it is not
//! reachable from regular LAN/WiFi), plus a random token required on every
//! `/api/*` request. Injecting into a terminal is powerful, so both gates
//! matter.

use crate::pty::PtySession;
use dashmap::DashMap;
use parking_lot::Mutex;
use regex::Regex;
use serde::Deserialize;
use std::net::Ipv4Addr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tracing::{info, warn};

use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};

/// Fixed port for the remote server. Bound only on the tailnet IP.
const REMOTE_PORT: u16 = 8473;

/// Max bytes of recent output kept per tab for the phone "tail" view.
const TAIL_CAP: usize = 8192;

type Sessions = Arc<DashMap<String, Arc<PtySession>>>;

/// Shared remote state, lives in `AppState`.
pub struct RemoteState {
    /// Secret required as `?t=` on every /api request.
    pub token: String,
    /// Master on/off switch (live-togglable from Settings).
    pub enabled: AtomicBool,
    /// JSON snapshot of tabs+states, pushed from the frontend. Opaque here.
    snapshot: Mutex<String>,
    /// Recent raw PTY output per backend tabId (for the phone tail view).
    tails: DashMap<String, Vec<u8>>,
    /// Full phone URL incl. token, set once the server binds. None = not bound.
    url: Mutex<Option<String>>,
}

impl Default for RemoteState {
    fn default() -> Self {
        Self::new()
    }
}

impl RemoteState {
    pub fn new() -> Self {
        Self {
            token: load_or_create_token(),
            // Default OFF: user opts in from Settings. The server still binds,
            // but every request is rejected until enabled.
            enabled: AtomicBool::new(false),
            snapshot: Mutex::new("{\"tabs\":[]}".to_string()),
            tails: DashMap::new(),
            url: Mutex::new(None),
        }
    }

    pub fn set_snapshot(&self, json: String) {
        *self.snapshot.lock() = json;
    }

    /// Append a chunk of PTY output to a tab's tail ring buffer.
    pub fn push_output(&self, tab_id: &str, chunk: &[u8]) {
        let mut e = self.tails.entry(tab_id.to_string()).or_default();
        e.extend_from_slice(chunk);
        let len = e.len();
        if len > TAIL_CAP {
            e.drain(0..len - TAIL_CAP);
        }
    }

    pub fn drop_tab(&self, tab_id: &str) {
        self.tails.remove(tab_id);
    }

    pub fn url(&self) -> Option<String> {
        self.url.lock().clone()
    }
}

/// Find this machine's Tailscale IPv4 (100.64.0.0/10), if connected.
fn tailscale_ipv4() -> Option<Ipv4Addr> {
    let addrs = if_addrs::get_if_addrs().ok()?;
    addrs.into_iter().find_map(|iface| match iface.addr {
        if_addrs::IfAddr::V4(v4) => {
            let o = v4.ip.octets();
            // 100.64.0.0/10  =>  first octet 100, second in 64..=127
            if o[0] == 100 && (64..=127).contains(&o[1]) {
                Some(v4.ip)
            } else {
                None
            }
        }
        _ => None,
    })
}

/// Persisted secret token. Stored next to the rest of wmux's data.
fn load_or_create_token() -> String {
    let dir = std::env::var("APPDATA")
        .ok()
        .map(|a| std::path::PathBuf::from(a).join("wmux"));
    if let Some(dir) = &dir {
        let path = dir.join("remote-token.txt");
        if let Ok(existing) = std::fs::read_to_string(&path) {
            let t = existing.trim().to_string();
            if !t.is_empty() {
                return t;
            }
        }
        let token = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let _ = std::fs::create_dir_all(dir);
        let _ = std::fs::write(&path, &token);
        return token;
    }
    // Fallback: ephemeral token (no APPDATA).
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

struct Ctx {
    remote: Arc<RemoteState>,
    sessions: Sessions,
    ansi: Regex,
}

#[derive(Deserialize)]
struct Auth {
    t: Option<String>,
}

#[derive(Deserialize)]
struct InputBody {
    #[serde(rename = "tabId")]
    tab_id: String,
    /// Raw bytes (as a string) to write to the PTY. The page builds the right
    /// escape sequences (bracketed paste, arrows, Ctrl-C, etc.).
    data: String,
}

/// Returns Some(error_response) when the request should be rejected.
fn gate(ctx: &Ctx, auth: &Auth) -> Option<Response> {
    if !ctx.remote.enabled.load(Ordering::Relaxed) {
        return Some((StatusCode::SERVICE_UNAVAILABLE, "remote access disabled").into_response());
    }
    if auth.t.as_deref() != Some(ctx.remote.token.as_str()) {
        return Some((StatusCode::UNAUTHORIZED, "bad token").into_response());
    }
    None
}

async fn index() -> Html<&'static str> {
    Html(PAGE)
}

async fn state_handler(State(ctx): State<Arc<Ctx>>, Query(auth): Query<Auth>) -> Response {
    if let Some(err) = gate(&ctx, &auth) {
        return err;
    }
    let snap = ctx.remote.snapshot.lock().clone();
    ([(header::CONTENT_TYPE, "application/json")], snap).into_response()
}

async fn tail_handler(
    State(ctx): State<Arc<Ctx>>,
    Path(id): Path<String>,
    Query(auth): Query<Auth>,
) -> Response {
    if let Some(err) = gate(&ctx, &auth) {
        return err;
    }
    let bytes = ctx
        .remote
        .tails
        .get(&id)
        .map(|v| v.clone())
        .unwrap_or_default();
    let text = String::from_utf8_lossy(&bytes);
    let clean = ctx.ansi.replace_all(&text, "");
    ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], clean.into_owned()).into_response()
}

async fn input_handler(
    State(ctx): State<Arc<Ctx>>,
    Query(auth): Query<Auth>,
    Json(body): Json<InputBody>,
) -> Response {
    if let Some(err) = gate(&ctx, &auth) {
        return err;
    }
    match ctx.sessions.get(&body.tab_id) {
        Some(session) => match session.write(body.data.as_bytes()) {
            Ok(()) => (StatusCode::OK, "ok").into_response(),
            Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, format!("write failed: {e}"))
                .into_response(),
        },
        None => (StatusCode::NOT_FOUND, "tab not found").into_response(),
    }
}

/// Start the remote server on the tailnet IP (no-op if not on a tailnet).
pub fn start(remote: Arc<RemoteState>, sessions: Sessions) {
    let Some(ip) = tailscale_ipv4() else {
        warn!("no Tailscale interface found; remote access unavailable");
        return;
    };

    let url = format!("http://{ip}:{REMOTE_PORT}/?t={}", remote.token);
    *remote.url.lock() = Some(url.clone());

    // ANSI/control stripper for the readable phone tail view. Keeps \n and \t.
    let ansi = Regex::new(
        r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>]|[\x00-\x08\x0b-\x1f\x7f]",
    )
    .expect("valid ansi regex");

    let ctx = Arc::new(Ctx {
        remote,
        sessions,
        ansi,
    });

    // Run on a dedicated thread with its own runtime so we don't depend on a
    // tokio runtime being entered at Tauri setup() time.
    std::thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        {
            Ok(rt) => rt,
            Err(e) => {
                warn!(?e, "remote server runtime build failed");
                return;
            }
        };
        rt.block_on(async move {
            let app = Router::new()
                .route("/", get(index))
                .route("/api/state", get(state_handler))
                .route("/api/tail/{id}", get(tail_handler))
                .route("/api/input", post(input_handler))
                .with_state(ctx);

            match tokio::net::TcpListener::bind((ip, REMOTE_PORT)).await {
                Ok(listener) => {
                    info!(%ip, port = REMOTE_PORT, "remote server listening on tailnet");
                    if let Err(e) = axum::serve(listener, app).await {
                        warn!(?e, "remote server stopped");
                    }
                }
                Err(e) => warn!(?e, %ip, "remote server failed to bind"),
            }
        });
    });
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    /// Full phone URL incl. token, or null if not on a tailnet.
    pub url: Option<String>,
    pub enabled: bool,
}

#[tauri::command]
pub fn get_remote_info(state: tauri::State<'_, crate::AppState>) -> RemoteInfo {
    RemoteInfo {
        url: state.remote.url(),
        enabled: state.remote.enabled.load(Ordering::Relaxed),
    }
}

#[tauri::command]
pub fn set_remote_enabled(enabled: bool, state: tauri::State<'_, crate::AppState>) {
    state.remote.enabled.store(enabled, Ordering::Relaxed);
    info!(enabled, "remote access toggled");
}

#[tauri::command]
pub fn remote_update_snapshot(json: String, state: tauri::State<'_, crate::AppState>) {
    state.remote.set_snapshot(json);
}

// ---------------------------------------------------------------------------
// Embedded mobile page
// ---------------------------------------------------------------------------

const PAGE: &str = include_str!("remote_page.html");
