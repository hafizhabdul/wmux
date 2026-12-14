# wmux v0.7.0 — AI upgrade (4 features, built in order)

Date: 2026-12-14. User asked (ID): "gaskan 4-nya secara berurut dan lakukan testing sebelum di push".

Ground rules for every feature:
- Follow existing patterns: Rust commands in `src-tauri/src/<module>.rs` registered in `lib.rs`;
  TS bindings in `src/lib/tauri.ts`; zustand stores in `src/stores`; overlays tracked by
  `useOverlayStore` so the native browser webview hides behind them.
- TS is `strict` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`.
- ponytail style: minimum code that works, no speculative abstraction, `ponytail:` comments on
  deliberate shortcuts. Never simplify away security, validation or data-loss protection.
- Pure logic gets a test: Rust `#[cfg(test)]` (run `cargo test` in `src-tauri`), TS pure helpers in
  `tests/*.test.ts` (run `bun test`).
- DO NOT modify or stage the user's pre-existing uncommitted edits in `src-tauri/src/remote.rs`
  and `src-tauri/src/ssh.rs`. If a feature truly needs an addition to `remote.rs`, keep it a
  small additive hunk and stage only that hunk (crafted patch + `git apply --cached`), verify with
  `git diff --cached`.

## F1 — AI Chat pane, bring-your-own-key (T3-Chat style)

Goal: chat with any model via an **OpenAI-compatible** endpoint: OpenRouter (incl. uncensored
models), OpenAI, Groq, DeepSeek, Together, and local servers (Ollama `http://localhost:11434/v1`,
LM Studio `http://localhost:1234/v1`, llama.cpp) where abliterated/"heretic" models run.

Backend `src-tauri/src/llm.rs`:
- Providers in `%APPDATA%\wmux\llm.toml`: `{ id, name, base_url, default_model }`. API key NEVER in
  that file: Windows Credential Manager via the `keyring` crate (service `wmux-llm`, user = provider
  id). Key optional (local servers). Frontend never receives the key back — only `has_key: bool`.
- Commands: `llm_list_providers`, `llm_save_provider(provider, api_key: Option<String>)`
  (None = keep existing key, Some("") = delete key), `llm_delete_provider(id)`,
  `llm_list_models(provider_id)` (GET `{base}/models`), `llm_chat(stream_id, provider_id, model,
  messages, temperature?, max_tokens?, on_event: Channel)`, `llm_cancel(stream_id)`.
- HTTP from Rust (`reqwest`, rustls, stream feature) — no CORS, key never in the webview.
  POST `{base}/chat/completions` with `stream: true`. Parse SSE (`data:` lines, `[DONE]`), handle
  chunks split across reads. Events: `delta {text}`, `reasoning {text}` (from
  `delta.reasoning_content` or `delta.reasoning`), `done {usage?}`, `error {message}`.
  Non-2xx → error event with status + body (truncated). Cancel via a per-stream AtomicBool/abort.
- Chat history: one JSON file per conversation in `%APPDATA%\wmux\chats\<id>.json`
  (`llm_list_chats` → id,title,updatedAt; `llm_load_chat`, `llm_save_chat`, `llm_delete_chat`).
  Validate ids (no path traversal).
- Tests: SSE parser (split chunks, [DONE], reasoning fields, comments/keepalives), id validation,
  and an integration test that runs a local axum mock OpenAI server streaming SSE and asserts the
  client emits the right deltas.

Frontend:
- Chat is an overlay over the main area like Kerjaan (terminals stay mounted): toggle button in
  `ActivityBar`, shortcut `Ctrl+Shift+A`, command-palette entry, help entry.
- Layout T3-style: left list of conversations (new / select / delete), main thread, model picker
  (provider + model, models fetched from provider, free-text model id allowed), system prompt +
  temperature in a small settings popover, composer (Enter send, Shift+Enter newline), Stop while
  streaming, regenerate last answer, copy message. Collapsible "reasoning" block when present.
- Markdown rendering: `react-markdown` + `remark-gfm` (no raw HTML). Code blocks with a copy button.
- Auto-title a chat from its first user message.
- Settings dialog: new "AI Providers" section: list, add (presets OpenRouter/OpenAI/Groq/DeepSeek/
  Ollama/LM Studio/Custom), edit, delete, "Test" = list models.

## F2 — Agent detection beyond Claude Code + Codex

`agent.rs` already detects Claude Code and Codex. Add **Gemini CLI** and **OpenCode** session
detection (research their on-disk session formats from official docs/source first; Gemini CLI
stores chats under `~/.gemini/tmp/<project-hash>/...`, OpenCode under `~/.local/share/opencode/
storage/...` — verify, do not guess). Pick the freshest source across all agents, as today.
Add `agent: Option<String>` ("claude"|"codex"|"gemini"|"opencode") to `AgentEvent`, keep it on the
Tab, and show which agent it is in the sidebar tab item (small label/tooltip) and remote snapshot
only if trivial. Unit tests for each new state-derivation function and the path/hash mapping.

## F3 — Git worktree per agent + diff review

- Backend (`git.rs`): `git_worktree_list(cwd)`, `git_worktree_add(cwd, branch)` → creates
  `<repoParent>/<repoName>.worktrees/<branch-slug>` on new branch `branch` from HEAD,
  `git_worktree_remove(cwd, path, force)`; `git_diff_file(cwd, path, staged)` returning unified diff
  text (untracked files: show as all-added). Validate branch names (git check-ref-format rules,
  at least: no spaces, no `..`, no leading `-`).
- Frontend: Source Control panel gets a "Worktrees" section: list, "New agent worktree" (branch
  name input) → creates worktree and opens a new tab whose cwd is that worktree (optionally types a
  launch command, e.g. `claude`, chosen from a small select: none/claude/codex/gemini/opencode);
  remove (confirm). Clicking a changed file opens a diff viewer overlay (colored +/- lines, hunk
  headers, file switcher, close with Esc).
- Tests: porcelain `worktree list --porcelain` parser, branch-name validator, slug.

## F4 — wmux as an MCP server

- New `src-tauri/src/mcp.rs`: axum server bound to **127.0.0.1 only**, port 8474, MCP Streamable
  HTTP transport, JSON responses (no SSE needed): `POST /mcp` JSON-RPC 2.0 handling `initialize`,
  `notifications/initialized`, `ping`, `tools/list`, `tools/call`. Protocol version negotiation per
  spec (echo client's version if supported, else latest supported). Reject requests whose `Origin`
  header is present and not localhost (DNS-rebinding protection, per MCP spec).
- Auth: `Authorization: Bearer <token>`, token persisted in `%APPDATA%\wmux\mcp-token`
  (random, created once). Opt-in: setting `mcp_enabled` default false; when disabled every request
  gets 503.
- Tools: `list_tabs` (from the frontend snapshot already pushed to RemoteState), `read_terminal`
  (tab_id → rendered screen text via RemoteState's vt100), `send_input` (tab_id, text, submit:
  bool → writes to PTY, `\r` when submit), `mailbox_send` / `mailbox_read` (reuse mailbox.rs),
  `open_browser` (url, http/https only → emit event the frontend handles by opening BrowserPane),
  `notify` (title, body → OS notification).
- Settings: "MCP Server" section: enable toggle, endpoint, token (masked + copy), ready-to-copy
  `claude mcp add --transport http wmux http://127.0.0.1:8474/mcp --header "Authorization: Bearer
  <token>"` command.
- Tests: JSON-RPC dispatch (initialize, tools/list, unknown method → -32601, bad auth → 401,
  disabled → 503, bad Origin → 403) via `tower::ServiceExt::oneshot` on the router.

## Release
Bump to 0.7.0 in the 4 places (package.json, Cargo.toml, tauri.conf.json, Sidebar.tsx label),
CHANGELOG entry, README features. Full verification before push: `tsc`, `vite build`, `bun test`,
`cargo test`, `cargo clippy` (no new warnings), plus launching the real app and exercising each
feature.
