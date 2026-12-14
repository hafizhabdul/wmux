//! AI chat, bring-your-own-key, over any OpenAI-compatible endpoint
//! (OpenRouter, OpenAI, Groq, DeepSeek, Ollama, LM Studio, llama.cpp...).
//!
//! - Providers: `%APPDATA%\wmux\llm.toml` (`[[providers]]` id/name/baseUrl/
//!   defaultModel). The API key is NEVER in that file: it lives in Windows
//!   Credential Manager (service `wmux-llm`, user = provider id) and never goes
//!   back to the webview — the frontend only ever sees `hasKey`.
//! - HTTP happens here in Rust: no CORS, and the key never touches JS.
//! - Chats: one JSON file per conversation in `%APPDATA%\wmux\chats\<id>.json`.
//!   Opaque to Rust except `id/title/updatedAt` for the list (same trick as
//!   boards.rs: Rust can never drop a field the frontend added).

use crate::AppState;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::State;
use tokio::sync::Notify;
use tracing::{debug, warn};

const KEYRING_SERVICE: &str = "wmux-llm";

// ---------------------------------------------------------------------------
// Providers

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub base_url: String,
    #[serde(default)]
    pub default_model: String,
}

/// What the frontend gets: the provider plus whether a key is stored. The key
/// itself is never returned.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInfo {
    #[serde(flatten)]
    pub provider: Provider,
    pub has_key: bool,
}

#[derive(Serialize, Deserialize, Default, Debug, PartialEq)]
struct LlmConfig {
    #[serde(default)]
    providers: Vec<Provider>,
}

fn wmux_dir() -> Result<PathBuf, String> {
    let appdata = std::env::var("APPDATA").map_err(|_| "APPDATA not set".to_string())?;
    let dir = PathBuf::from(appdata).join("wmux");
    std::fs::create_dir_all(&dir).map_err(|e| format!("create data dir failed: {e}"))?;
    Ok(dir)
}

fn config_path() -> Result<PathBuf, String> {
    Ok(wmux_dir()?.join("llm.toml"))
}

/// Missing file = no providers yet. A file that exists but does not parse is
/// an ERROR, not an empty list: the next save would otherwise overwrite the
/// user's hand-edited llm.toml with whatever is left.
fn load_config(path: &Path) -> Result<LlmConfig, String> {
    match std::fs::read_to_string(path) {
        Ok(s) => toml::from_str(&s).map_err(|e| format!("llm.toml is invalid: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(LlmConfig::default()),
        Err(e) => Err(format!("read llm.toml failed: {e}")),
    }
}

fn save_config(path: &Path, cfg: &LlmConfig) -> Result<(), String> {
    let s = toml::to_string_pretty(cfg).map_err(|e| format!("serialize llm.toml failed: {e}"))?;
    write_atomic(path, s.as_bytes())
}

/// Temp file + rename: closing the app mid-save never leaves a truncated file.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(|e| format!("write failed: {e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("rename failed: {e}"))
}

/// Provider and chat ids become a file name or a Credential Manager entry:
/// strict allowlist, rejected (not sanitized) so two ids can never collapse
/// into the same file. Blocks `..\..\x` path traversal.
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Trim, require http(s), drop trailing slashes (we append `/models` etc).
fn normalize_base_url(url: &str) -> Result<String, String> {
    let u = url.trim().trim_end_matches('/');
    if !(u.starts_with("http://") || u.starts_with("https://")) || u.len() <= "https://".len() {
        return Err("base URL must start with http:// or https://".into());
    }
    Ok(u.to_string())
}

fn key_entry(provider_id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, provider_id)
        .map_err(|e| format!("credential store unavailable: {e}"))
}

fn get_key(provider_id: &str) -> Result<Option<String>, String> {
    match key_entry(provider_id)?.get_password() {
        Ok(k) => Ok(Some(k)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("read API key failed: {e}")),
    }
}

fn delete_key(provider_id: &str) -> Result<(), String> {
    match key_entry(provider_id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("delete API key failed: {e}")),
    }
}

fn find_provider(id: &str) -> Result<Provider, String> {
    load_config(&config_path()?)?
        .providers
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| format!("unknown provider '{id}'"))
}

#[tauri::command]
pub fn llm_list_providers() -> Result<Vec<ProviderInfo>, String> {
    let cfg = load_config(&config_path()?)?;
    Ok(cfg
        .providers
        .into_iter()
        .map(|p| {
            // A broken credential store must not hide the provider list.
            let has_key = matches!(get_key(&p.id), Ok(Some(_)));
            ProviderInfo {
                provider: p,
                has_key,
            }
        })
        .collect())
}

/// Upsert by id. `api_key`: None = keep the stored key, Some("") = delete it,
/// Some(k) = store k.
#[tauri::command]
pub fn llm_save_provider(provider: Provider, api_key: Option<String>) -> Result<(), String> {
    if !valid_id(&provider.id) {
        return Err("invalid provider id".into());
    }
    let name = provider.name.trim();
    if name.is_empty() {
        return Err("provider name is required".into());
    }
    let provider = Provider {
        id: provider.id.clone(),
        name: name.to_string(),
        base_url: normalize_base_url(&provider.base_url)?,
        default_model: provider.default_model.trim().to_string(),
    };

    let path = config_path()?;
    let mut cfg = load_config(&path)?;

    // Key first: if the credential store refuses, the config is left untouched.
    match api_key.as_deref().map(str::trim) {
        None => {}
        Some("") => delete_key(&provider.id)?,
        Some(k) => key_entry(&provider.id)?
            .set_password(k)
            .map_err(|e| format!("store API key failed: {e}"))?,
    }

    match cfg.providers.iter_mut().find(|p| p.id == provider.id) {
        Some(existing) => *existing = provider,
        None => cfg.providers.push(provider),
    }
    save_config(&path, &cfg)
}

#[tauri::command]
pub fn llm_delete_provider(id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("invalid provider id".into());
    }
    let path = config_path()?;
    let mut cfg = load_config(&path)?;
    cfg.providers.retain(|p| p.id != id);
    save_config(&path, &cfg)?;
    delete_key(&id)
}

// ---------------------------------------------------------------------------
// HTTP

fn http_client() -> Result<reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c.clone());
    }
    let c = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        // Per-read, not total: a long answer may stream for minutes, but a
        // server silent for 5 min is dead (reasoning models stream thinking).
        .read_timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| format!("http client init failed: {e}"))?;
    Ok(CLIENT.get_or_init(|| c).clone())
}

/// Char-boundary-safe truncation for error bodies (HTML error pages are huge).
fn truncate(s: &str, max: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max).collect();
    out.push('…');
    out
}

async fn list_models(base_url: &str, api_key: Option<&str>) -> Result<Vec<String>, String> {
    let client = http_client()?;
    let mut req = client
        .get(format!("{}/models", base_url.trim_end_matches('/')))
        .timeout(Duration::from_secs(20));
    if let Some(k) = api_key {
        req = req.bearer_auth(k);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| format!("read failed: {e}"))?;
    if !status.is_success() {
        return Err(format!("HTTP {status}: {}", truncate(&text, 500)));
    }
    parse_models(&text)
}

/// OpenAI shape `{ "data": [ { "id": ... } ] }`. Sorted, deduped.
fn parse_models(text: &str) -> Result<Vec<String>, String> {
    let v: Value = serde_json::from_str(text).map_err(|e| format!("bad /models JSON: {e}"))?;
    let mut ids: Vec<String> = v
        .get("data")
        .and_then(Value::as_array)
        .ok_or("bad /models JSON: no `data` array")?
        .iter()
        .filter_map(|m| m.get("id").and_then(Value::as_str).map(String::from))
        .collect();
    ids.sort();
    ids.dedup();
    Ok(ids)
}

#[tauri::command]
pub async fn llm_list_models(provider_id: String) -> Result<Vec<String>, String> {
    let p = find_provider(&provider_id)?;
    let key = get_key(&p.id)?;
    list_models(&p.base_url, key.as_deref()).await
}

// ---------------------------------------------------------------------------
// Streaming chat

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LlmEvent {
    Delta { text: String },
    Reasoning { text: String },
    Done { usage: Option<Value> },
    Error { message: String },
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct WireMessage {
    pub role: String,
    pub content: String,
}

/// Incremental Server-Sent-Events decoder. Bytes, not chars: a network read
/// can end in the middle of a multi-byte UTF-8 char or in the middle of a line.
/// Returns the `data` payload of every event completed by this chunk.
#[derive(Default)]
struct SseParser {
    buf: Vec<u8>,
    data: Vec<String>,
}

impl SseParser {
    fn push(&mut self, chunk: &[u8]) -> Vec<String> {
        self.buf.extend_from_slice(chunk);
        let mut out = Vec::new();
        while let Some(nl) = self.buf.iter().position(|&b| b == b'\n') {
            let raw: Vec<u8> = self.buf.drain(..=nl).collect();
            let line = String::from_utf8_lossy(&raw[..nl]);
            self.line(line.strip_suffix('\r').unwrap_or(&line), &mut out);
        }
        out
    }

    /// Stream ended: a final event without its terminating blank line still counts.
    fn finish(&mut self) -> Vec<String> {
        let mut out = Vec::new();
        if !self.buf.is_empty() {
            let rest = std::mem::take(&mut self.buf);
            let line = String::from_utf8_lossy(&rest).into_owned();
            self.line(line.strip_suffix('\r').unwrap_or(&line), &mut out);
        }
        self.line("", &mut out);
        out
    }

    fn line(&mut self, line: &str, out: &mut Vec<String>) {
        if line.is_empty() {
            // Blank line dispatches the event (multi-line data joins with \n).
            if !self.data.is_empty() {
                out.push(self.data.join("\n"));
                self.data.clear();
            }
        } else if let Some(d) = line.strip_prefix("data:") {
            self.data.push(d.strip_prefix(' ').unwrap_or(d).to_string());
        }
        // `:` comments (keepalives), `event:`, `id:`, `retry:` are ignored.
    }
}

#[derive(Debug, PartialEq)]
enum Parsed {
    Done,
    Error(String),
    Chunk {
        text: Option<String>,
        reasoning: Option<String>,
        usage: Option<Value>,
    },
}

/// One `data:` payload of an OpenAI-compatible chat stream.
fn parse_data(data: &str) -> Option<Parsed> {
    let data = data.trim();
    if data == "[DONE]" {
        return Some(Parsed::Done);
    }
    let v: Value = serde_json::from_str(data).ok()?;
    // OpenRouter & co. report upstream failures mid-stream as `{"error":...}`.
    if let Some(err) = v.get("error").filter(|e| !e.is_null()) {
        let msg = err
            .get("message")
            .and_then(Value::as_str)
            .map(String::from)
            .unwrap_or_else(|| err.to_string());
        return Some(Parsed::Error(msg));
    }
    let delta = v.pointer("/choices/0/delta");
    let s = |k: &str| {
        delta
            .and_then(|d| d.get(k))
            .and_then(Value::as_str)
            .filter(|t| !t.is_empty())
            .map(String::from)
    };
    Some(Parsed::Chunk {
        text: s("content"),
        // DeepSeek/vLLM/LM Studio: reasoning_content. OpenRouter/Ollama: reasoning.
        reasoning: s("reasoning_content").or_else(|| s("reasoning")),
        usage: v.get("usage").filter(|u| !u.is_null()).cloned(),
    })
}

/// POST `{base}/chat/completions` with `stream: true` and turn the SSE stream
/// into events. Ends with exactly one `Done` or `Error`.
async fn stream_chat(
    client: &reqwest::Client,
    base_url: &str,
    api_key: Option<&str>,
    body: &Value,
    emit: &mut impl FnMut(LlmEvent),
) {
    let mut req = client
        .post(format!(
            "{}/chat/completions",
            base_url.trim_end_matches('/')
        ))
        .json(body);
    if let Some(k) = api_key {
        req = req.bearer_auth(k);
    }
    let mut resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            return emit(LlmEvent::Error {
                message: format!("request failed: {e}"),
            })
        }
    };
    let status = resp.status();
    if !status.is_success() {
        let text = resp.text().await.unwrap_or_default();
        return emit(LlmEvent::Error {
            message: format!("HTTP {status}: {}", truncate(&text, 500)),
        });
    }

    let mut parser = SseParser::default();
    let mut usage = None;
    // A 2xx that never carries a `data:` line is not a stream at all: a JSON
    // error sent with 200 (LM Studio on a wrong path), a server ignoring
    // `stream: true`, a captive-portal page. Keep its head to report it.
    let mut saw_data = false;
    let mut head: Vec<u8> = Vec::new();
    const HEAD_MAX: usize = 4096;
    // Returns true once the stream is finished (Done/Error emitted).
    let mut handle = |data: String, usage: &mut Option<Value>| -> bool {
        match parse_data(&data) {
            None => {
                debug!(%data, "ignoring non-JSON SSE data");
                false
            }
            Some(Parsed::Done) => {
                emit(LlmEvent::Done {
                    usage: usage.take(),
                });
                true
            }
            Some(Parsed::Error(message)) => {
                emit(LlmEvent::Error { message });
                true
            }
            Some(Parsed::Chunk {
                text,
                reasoning,
                usage: u,
            }) => {
                if let Some(t) = reasoning {
                    emit(LlmEvent::Reasoning { text: t });
                }
                if let Some(t) = text {
                    emit(LlmEvent::Delta { text: t });
                }
                if u.is_some() {
                    *usage = u;
                }
                false
            }
        }
    };

    loop {
        match resp.chunk().await {
            Ok(Some(bytes)) => {
                if !saw_data && head.len() < HEAD_MAX {
                    let n = bytes.len().min(HEAD_MAX - head.len());
                    head.extend_from_slice(&bytes[..n]);
                }
                for data in parser.push(&bytes) {
                    saw_data = true;
                    if handle(data, &mut usage) {
                        return;
                    }
                }
            }
            Ok(None) => break,
            Err(e) => {
                return emit(LlmEvent::Error {
                    message: format!("stream interrupted: {e}"),
                });
            }
        }
    }
    for data in parser.finish() {
        saw_data = true;
        if handle(data, &mut usage) {
            return;
        }
    }
    if !saw_data {
        return emit(LlmEvent::Error {
            message: format!(
                "HTTP {status}: response was not an event stream: {}",
                truncate(&String::from_utf8_lossy(&head), 500)
            ),
        });
    }
    // Some local servers close the connection without `[DONE]`.
    emit(LlmEvent::Done { usage });
}

/// `stream_chat` that stops as soon as `cancel` is notified. Dropping the
/// in-flight future drops the response, which closes the connection — so a
/// cancel also stops the server from generating (and billing) further tokens.
async fn run_cancellable(
    client: &reqwest::Client,
    base_url: &str,
    api_key: Option<&str>,
    body: &Value,
    cancel: &Notify,
    emit: &mut impl FnMut(LlmEvent),
) {
    tokio::select! {
        _ = cancel.notified() => debug!("llm stream cancelled"),
        _ = stream_chat(client, base_url, api_key, body, emit) => {}
    }
}

fn build_body(
    model: &str,
    messages: &[WireMessage],
    temperature: Option<f64>,
    max_tokens: Option<u32>,
) -> Value {
    let mut body = json!({ "model": model, "messages": messages, "stream": true });
    if let Some(t) = temperature {
        body["temperature"] = json!(t);
    }
    if let Some(m) = max_tokens {
        body["max_tokens"] = json!(m);
    }
    body
}

/// Resolves when the stream is over (done, error or cancelled). Every failure
/// after argument parsing arrives as an `error` event, never as a rejection.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn llm_chat(
    state: State<'_, AppState>,
    stream_id: String,
    provider_id: String,
    model: String,
    messages: Vec<WireMessage>,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    on_event: Channel<LlmEvent>,
) -> Result<(), String> {
    let mut emit = |e: LlmEvent| {
        if on_event.send(e).is_err() {
            warn!("llm channel send failed");
        }
    };
    let setup = (|| {
        let p = find_provider(&provider_id)?;
        let key = get_key(&p.id)?;
        Ok::<_, String>((p, key, http_client()?))
    })();
    let (p, key, client) = match setup {
        Ok(v) => v,
        Err(message) => {
            emit(LlmEvent::Error { message });
            return Ok(());
        }
    };
    let body = build_body(&model, &messages, temperature, max_tokens);

    let cancel = Arc::new(Notify::new());
    state.llm_streams.insert(stream_id.clone(), cancel.clone());
    run_cancellable(
        &client,
        &p.base_url,
        key.as_deref(),
        &body,
        &cancel,
        &mut emit,
    )
    .await;
    state.llm_streams.remove(&stream_id);
    Ok(())
}

#[tauri::command]
pub fn llm_cancel(state: State<'_, AppState>, stream_id: String) {
    if let Some((_, cancel)) = state.llm_streams.remove(&stream_id) {
        // notify_one stores a permit if the select! is not polling yet.
        cancel.notify_one();
    }
}

// ---------------------------------------------------------------------------
// Chat history

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChatMeta {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub updated_at: u64,
}

fn chats_dir() -> Result<PathBuf, String> {
    let dir = wmux_dir()?.join("chats");
    std::fs::create_dir_all(&dir).map_err(|e| format!("create chats dir failed: {e}"))?;
    Ok(dir)
}

fn chat_path(id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("invalid chat id".into());
    }
    Ok(chats_dir()?.join(format!("{id}.json")))
}

/// Newest first. A corrupt file is skipped (logged), not fatal for the list.
/// ponytail: parses every file on each list call. Fine for hundreds of chats;
/// ceiling ~thousands — then keep an index file.
fn list_chats_in(dir: &Path) -> Result<Vec<ChatMeta>, String> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(|e| format!("read chats dir failed: {e}"))? {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        match std::fs::read_to_string(&path)
            .map_err(|e| e.to_string())
            .and_then(|s| serde_json::from_str::<ChatMeta>(&s).map_err(|e| e.to_string()))
        {
            Ok(m) => out.push(m),
            Err(e) => warn!(path = %path.display(), %e, "skipping unreadable chat"),
        }
    }
    out.sort_by_key(|m| std::cmp::Reverse(m.updated_at));
    Ok(out)
}

#[tauri::command]
pub fn llm_list_chats() -> Result<Vec<ChatMeta>, String> {
    list_chats_in(&chats_dir()?)
}

/// `Ok(None)` = no such chat. Any other read failure is an `Err`, never
/// "empty": the frontend would then save an empty chat over the real one.
#[tauri::command]
pub fn llm_load_chat(id: String) -> Result<Option<Value>, String> {
    match std::fs::read_to_string(chat_path(&id)?) {
        Ok(s) => serde_json::from_str(&s)
            .map(Some)
            .map_err(|e| format!("chat file is corrupt: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("read chat failed: {e}")),
    }
}

#[tauri::command]
pub fn llm_save_chat(id: String, chat: Value) -> Result<(), String> {
    let path = chat_path(&id)?;
    let bytes = serde_json::to_vec(&chat).map_err(|e| format!("serialize chat failed: {e}"))?;
    write_atomic(&path, &bytes)
}

#[tauri::command]
pub fn llm_delete_chat(id: String) -> Result<(), String> {
    let path = chat_path(&id)?;
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("delete chat failed: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("wmux-llm-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    // ---- SSE parser

    #[test]
    fn sse_parses_events_split_across_reads() {
        let mut p = SseParser::default();
        assert!(p.push(b"data: {\"a\"").is_empty());
        assert!(p.push(b":1}\n").is_empty()); // line done, event not yet
        assert_eq!(p.push(b"\ndata: x\n\n"), vec!["{\"a\":1}", "x"]);
    }

    #[test]
    fn sse_handles_crlf_and_utf8_split_mid_char() {
        let mut p = SseParser::default();
        let bytes = "data: héllo 🌍\r\n\r\n".as_bytes();
        // Split inside the 4-byte emoji.
        let cut = bytes.len() - 6;
        assert!(p.push(&bytes[..cut]).is_empty());
        assert_eq!(p.push(&bytes[cut..]), vec!["héllo 🌍"]);
    }

    #[test]
    fn sse_ignores_comments_and_other_fields() {
        let mut p = SseParser::default();
        let out = p.push(
            b": OPENROUTER PROCESSING\n\nevent: message\nid: 7\nretry: 100\ndata: y\n\n:\n\n",
        );
        assert_eq!(out, vec!["y"]);
    }

    #[test]
    fn sse_joins_multiline_data_and_flushes_on_finish() {
        let mut p = SseParser::default();
        assert_eq!(p.push(b"data: a\ndata:b\n\n"), vec!["a\nb"]);
        assert!(p.push(b"data: [DONE]").is_empty());
        assert_eq!(p.finish(), vec!["[DONE]"]);
    }

    // ---- payload interpretation

    #[test]
    fn parses_done_content_reasoning_usage_and_errors() {
        assert_eq!(parse_data("[DONE]"), Some(Parsed::Done));
        assert_eq!(parse_data("not json"), None);
        assert_eq!(
            parse_data(r#"{"choices":[{"delta":{"content":"hi"}}]}"#),
            Some(Parsed::Chunk {
                text: Some("hi".into()),
                reasoning: None,
                usage: None
            })
        );
        assert_eq!(
            parse_data(r#"{"choices":[{"delta":{"reasoning_content":"think","content":null}}]}"#),
            Some(Parsed::Chunk {
                text: None,
                reasoning: Some("think".into()),
                usage: None
            })
        );
        assert_eq!(
            parse_data(r#"{"choices":[{"delta":{"reasoning":"hmm","content":""}}]}"#),
            Some(Parsed::Chunk {
                text: None,
                reasoning: Some("hmm".into()),
                usage: None
            })
        );
        assert_eq!(
            parse_data(r#"{"choices":[],"usage":{"total_tokens":5}}"#),
            Some(Parsed::Chunk {
                text: None,
                reasoning: None,
                usage: Some(json!({"total_tokens":5}))
            })
        );
        assert_eq!(
            parse_data(r#"{"error":{"message":"rate limited","code":429}}"#),
            Some(Parsed::Error("rate limited".into()))
        );
    }

    #[test]
    fn parses_models_sorted_and_deduped() {
        let t = r#"{"object":"list","data":[{"id":"b"},{"id":"a"},{"id":"b"},{"x":1}]}"#;
        assert_eq!(parse_models(t).unwrap(), vec!["a", "b"]);
        assert!(parse_models("{}").is_err());
    }

    #[test]
    fn truncate_is_char_safe() {
        assert_eq!(truncate("héllo", 2), "hé…");
        assert_eq!(truncate("  ok  ", 10), "ok");
    }

    // ---- validation

    #[test]
    fn id_validation_blocks_traversal() {
        assert!(valid_id("openrouter"));
        assert!(valid_id("k3f9xq2a-b_1"));
        assert!(!valid_id(""));
        assert!(!valid_id(r"..\..\config"));
        assert!(!valid_id("a/b"));
        assert!(!valid_id("a.json"));
        assert!(!valid_id(&"x".repeat(65)));
        assert!(chat_path("../evil").is_err());
    }

    #[test]
    fn base_url_normalized_and_validated() {
        assert_eq!(
            normalize_base_url(" http://localhost:11434/v1/ ").unwrap(),
            "http://localhost:11434/v1"
        );
        assert!(normalize_base_url("file:///etc/passwd").is_err());
        assert!(normalize_base_url("localhost:1234").is_err());
        assert!(normalize_base_url("https://").is_err());
    }

    #[test]
    fn body_includes_optional_params_only_when_set() {
        let msgs = vec![WireMessage {
            role: "user".into(),
            content: "hi".into(),
        }];
        let b = build_body("m", &msgs, None, None);
        assert_eq!(
            b,
            json!({"model":"m","messages":[{"role":"user","content":"hi"}],"stream":true})
        );
        let b = build_body("m", &msgs, Some(0.5), Some(100));
        assert_eq!(b["temperature"], json!(0.5));
        assert_eq!(b["max_tokens"], json!(100));
    }

    // ---- files

    #[test]
    fn config_roundtrip_and_corrupt_file_is_an_error() {
        let dir = temp_dir("cfg");
        let path = dir.join("llm.toml");
        assert_eq!(load_config(&path).unwrap(), LlmConfig::default());
        let cfg = LlmConfig {
            providers: vec![Provider {
                id: "ollama".into(),
                name: "Ollama".into(),
                base_url: "http://localhost:11434/v1".into(),
                default_model: "llama3".into(),
            }],
        };
        save_config(&path, &cfg).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(
            !text.to_lowercase().contains("key"),
            "no key material in llm.toml"
        );
        assert_eq!(load_config(&path).unwrap(), cfg);
        std::fs::write(&path, "providers = 3 = 4").unwrap();
        assert!(load_config(&path).is_err());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn chat_list_newest_first_skips_garbage() {
        let dir = temp_dir("chats");
        std::fs::write(
            dir.join("a.json"),
            r#"{"id":"a","title":"A","updatedAt":1,"messages":[]}"#,
        )
        .unwrap();
        std::fs::write(
            dir.join("b.json"),
            r#"{"id":"b","title":"B","updatedAt":5}"#,
        )
        .unwrap();
        std::fs::write(dir.join("c.json"), "{not json").unwrap();
        std::fs::write(dir.join("d.tmp"), "{}").unwrap();
        let list = list_chats_in(&dir).unwrap();
        let ids: Vec<_> = list.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, vec!["b", "a"]);
        let _ = std::fs::remove_dir_all(dir);
    }

    // ---- integration: real localhost socket, axum mock OpenAI server

    mod mock {
        use axum::body::Body;
        use axum::http::{HeaderMap, StatusCode};
        use axum::response::{IntoResponse, Response};
        use axum::routing::{get, post};
        use axum::Router;
        use futures_util::StreamExt;
        use std::time::Duration;

        /// Chunks are cut mid-line, mid-JSON and mid-UTF-8 char and sent with
        /// delays, so the client really sees them as separate socket reads.
        fn sse_chunks() -> Vec<Vec<u8>> {
            let full = concat!(
                ": keepalive\n\n",
                "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"reasoning_content\":\"thinking\"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"lo 🌍\"}}]}\r\n\r\n",
                "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":2,\"total_tokens\":5}}\n\n",
                "data: [DONE]\n\n",
            )
            .as_bytes()
            .to_vec();
            let emoji = full.windows(4).position(|w| w == "🌍".as_bytes()).unwrap();
            let cuts = [7, 40, 95, emoji + 2, full.len() - 9];
            let mut out = Vec::new();
            let mut prev = 0;
            for c in cuts {
                out.push(full[prev..c].to_vec());
                prev = c;
            }
            out.push(full[prev..].to_vec());
            out
        }

        fn slow_body(chunks: Vec<Vec<u8>>, hang: bool) -> Body {
            let s = futures_util::stream::iter(chunks)
                .then(|c| async move {
                    tokio::time::sleep(Duration::from_millis(15)).await;
                    Ok::<_, std::io::Error>(axum::body::Bytes::from(c))
                })
                .chain(futures_util::stream::once(async move {
                    if hang {
                        std::future::pending::<()>().await;
                    }
                    Ok(axum::body::Bytes::new())
                }));
            Body::from_stream(s)
        }

        async fn chat(headers: HeaderMap, body: String) -> Response {
            let auth = headers.get("authorization").and_then(|v| v.to_str().ok());
            if auth != Some("Bearer sk-test") {
                return (StatusCode::UNAUTHORIZED, "{\"error\":\"bad key\"}").into_response();
            }
            let v: serde_json::Value = serde_json::from_str(&body).unwrap();
            assert_eq!(v["stream"], true);
            if v["model"] == "json" {
                // LM Studio on a base URL without /v1: 200 + JSON, no SSE.
                return (
                    StatusCode::OK,
                    [("content-type", "application/json")],
                    "{\"error\":\"Unexpected endpoint or method. (POST /chat/completions)\"}",
                )
                    .into_response();
            }
            let hang = v["model"] == "hang";
            let chunks = if hang {
                vec![b"data: {\"choices\":[{\"delta\":{\"content\":\"first\"}}]}\n\n".to_vec()]
            } else {
                sse_chunks()
            };
            Response::builder()
                .header("content-type", "text/event-stream")
                .body(slow_body(chunks, hang))
                .unwrap()
        }

        async fn models() -> &'static str {
            r#"{"object":"list","data":[{"id":"z-model"},{"id":"a-model"}]}"#
        }

        /// Returns the base URL (`http://127.0.0.1:<port>/v1`).
        pub async fn start() -> String {
            let app = Router::new()
                .route("/v1/chat/completions", post(chat))
                .route("/v1/models", get(models));
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            format!("http://{addr}/v1")
        }
    }

    fn user_msg() -> Vec<WireMessage> {
        vec![WireMessage {
            role: "user".into(),
            content: "hi".into(),
        }]
    }

    #[tokio::test]
    async fn streams_deltas_from_mock_server() {
        let base = mock::start().await;
        let client = http_client().unwrap();
        let body = build_body("m", &user_msg(), Some(0.2), None);
        let mut events = Vec::new();
        stream_chat(&client, &base, Some("sk-test"), &body, &mut |e| {
            events.push(e)
        })
        .await;

        assert_eq!(
            events,
            vec![
                LlmEvent::Reasoning {
                    text: "thinking".into()
                },
                LlmEvent::Delta { text: "Hel".into() },
                LlmEvent::Delta {
                    text: "lo 🌍".into()
                },
                LlmEvent::Done {
                    usage: Some(json!({"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}))
                },
            ]
        );
    }

    #[tokio::test]
    async fn non_2xx_becomes_error_event_with_status_and_body() {
        let base = mock::start().await;
        let client = http_client().unwrap();
        let mut events = Vec::new();
        let body = build_body("m", &user_msg(), None, None);
        stream_chat(&client, &base, Some("wrong"), &body, &mut |e| {
            events.push(e)
        })
        .await;
        assert_eq!(events.len(), 1);
        let LlmEvent::Error { message } = &events[0] else {
            panic!("{events:?}")
        };
        assert!(message.contains("401"), "{message}");
        assert!(message.contains("bad key"), "{message}");
    }

    #[tokio::test]
    async fn non_sse_2xx_body_becomes_error_event() {
        let base = mock::start().await;
        let client = http_client().unwrap();
        let mut events = Vec::new();
        let body = build_body("json", &user_msg(), None, None);
        stream_chat(&client, &base, Some("sk-test"), &body, &mut |e| {
            events.push(e)
        })
        .await;
        assert_eq!(events.len(), 1, "{events:?}");
        let LlmEvent::Error { message } = &events[0] else {
            panic!("{events:?}")
        };
        assert!(message.contains("200"), "{message}");
        assert!(message.contains("not an event stream"), "{message}");
        assert!(message.contains("Unexpected endpoint"), "{message}");
    }

    #[tokio::test]
    async fn cancel_aborts_a_stalled_stream() {
        let base = mock::start().await;
        let client = http_client().unwrap();
        let cancel = Arc::new(Notify::new());
        let body = build_body("hang", &user_msg(), None, None);
        let c2 = cancel.clone();
        let mut events = Vec::new();
        let mut emit = |e| {
            // Server goes silent after this one; cancel as soon as it lands.
            c2.notify_one();
            events.push(e);
        };
        let run = run_cancellable(&client, &base, Some("sk-test"), &body, &cancel, &mut emit);
        tokio::time::timeout(Duration::from_secs(5), run)
            .await
            .expect("cancel must end a stream the server never finishes");
        assert_eq!(
            events,
            vec![LlmEvent::Delta {
                text: "first".into()
            }]
        );
    }

    #[tokio::test]
    async fn lists_models_from_mock_server() {
        let base = mock::start().await;
        assert_eq!(
            list_models(&base, None).await.unwrap(),
            vec!["a-model", "z-model"]
        );
    }
}
