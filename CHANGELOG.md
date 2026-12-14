# Changelog

All notable changes to wmux are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versioning follows [SemVer](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **AI Chat, bring your own key** (`Ctrl+Shift+A`, or the ✦ button in the
  activity bar). A T3-Chat-style overlay: conversation list, provider + model
  picker, streaming replies with markdown and code blocks, a collapsible
  reasoning block, Stop / Regenerate / Copy, a system prompt and temperature per
  chat. It talks to any **OpenAI-compatible** endpoint: OpenRouter, OpenAI, Groq,
  DeepSeek, or local servers (Ollama, LM Studio, llama.cpp) for uncensored or
  abliterated models. Add providers in Settings → AI Providers. Requests run in
  Rust, so there is no CORS and the key never reaches the webview. Keys live in
  Windows Credential Manager, providers in `llm.toml`, chats in `chats\*.json`.
- **Gemini CLI + OpenCode detection.** The agent dot now also tracks Gemini CLI
  and OpenCode sessions (alongside Claude Code and Codex), and the sidebar shows
  which agent is running in each tab.
- **Worktree per agent + diff viewer.** Source Control → Worktrees creates
  `<repo>.worktrees/<branch>` on a new branch and opens a tab there, optionally
  launching claude/codex/gemini/opencode, so parallel agents never step on each
  other. Click a changed file to open a diff overlay.
- **wmux as an MCP server** (opt-in, Settings → MCP Server). Listens on
  `127.0.0.1:8474/mcp` with a bearer token and exposes list_tabs, read_terminal,
  send_input, mailbox_send/read, open_browser and notify, so an agent can watch
  and drive the other panes. The settings page has a ready-to-copy
  `claude mcp add` line.

### Fixed
- The browser pane and the Kerjaan task list opened as 38 px slivers:
  react-resizable-panels v4 reads numeric sizes as pixels, so sizes are now
  percentages.

### Added (0.5.0 – 0.6.0)
- **Kanban board inside Kerjaan** — a `[List] [Kanban]` toggle in the Kerjaan
  header swaps the list+board split for three status columns: **BELUM ‖
  DIKERJAIN ‖ KELAR**. Drag a card between columns, or use the arrow buttons if
  you'd rather not touch the mouse. Nothing new is stored for "status": it is
  derived from `startedAt` + `doneAt`, so an impossible state (done with no
  timestamp) cannot be typed, and v0.5.0 tasks load unchanged. Two things the
  section list could not say: cards in DIKERJAIN show how long they've been
  there ("sejak 8 hari", flagged past 72 h), and the KELAR column keeps the last
  7 days — so a task you ticked yesterday by mistake can be dragged back.
  Dropping a card never touches its date; the list marks in-progress tasks with
  a small ▶ instead. Requires `dragDropEnabled: false` (HTML5 drag on Windows),
  which is why the app now guards `dragover`/`drop` globally: without it,
  dropping a file on the window would navigate the webview away from the app.
- **Kerjaan — office task list + scribble board** (`Ctrl+Shift+T`, or the ☑ button
  under the divider in the activity bar). Left: your work tasks in auto-sorted
  sections (Kelewat with an age badge → Hari ini → Terjadwal → Suatu hari → Kelar
  hari ini), one quick-add line per section so the date comes from *where* you
  type. Right: an Excalidraw board per project — click a task row and the board
  follows its project. Tasks live in localStorage; boards are one file per project
  in `%APPDATA%\wmux\boards\` (atomic write, 800 ms debounce). Deliberately
  separate from terminal workspaces: this is office work, not coding sessions.
  Excalidraw fonts ship locally, so the board works offline (CJK glyphs excepted).
  Also: a *Salin laporan* button that copies a per-project markdown summary of
  what you finished today / this week, and an optional morning reminder
  ("N task hari ini, M nunggak") at a configurable time in Settings → Behavior.
- **Plan usage widget** — shows your Claude subscription limits (5-hour session +
  weekly) right under the cost tracker, so you don't have to keep opening
  claude.ai/settings/usage. Reads `rate_limits` from Claude Code's status-line
  payload (dumped to a local file by the status line script) — no network/API
  call. Optional desktop notification when usage crosses a configurable % (default
  80, set 0 to disable) in Settings → Behavior.
- **Remote access from your phone over Tailscale** — a tiny HTTP server bound
  only to the machine's tailnet IP (`100.64.0.0/10`), token-protected. From a
  phone on the same tailnet you see every tab's live agent state and type
  replies straight into the real PTY session (multi-line via bracketed paste).
  Terminal output is rendered through a headless emulator (`vt100`) so the phone
  shows the actual screen, not a raw escape-code stream. Opt-in toggle + copyable
  URL in Settings → Remote (phone). Default off.
- **Move tab to another workspace** — right-click a tab in the sidebar → *Move to
  workspace*. Sessions keep running across the move.
- Terminal font zoom — Ctrl+= / Ctrl+- / Ctrl+0 (reset), applies live to all panes
- Theme presets (Dracula, Tokyo Night, Gruvbox, Nord, Catppuccin Mocha, One Dark,
  Solarized Dark, wmux-default) with live preview in Settings → Appearance
- Folder picker (Browse button) for the default working directory in Settings
- SSH "Recently connected" — quick-connect list built from `~/.ssh/known_hosts`

### Fixed
- **Workspace assignment now persists across restarts.** The backend persistence
  schema was missing the `tabGroups` field, so every save silently dropped which
  workspace each tab belonged to — on restart all tabs collapsed into the top
  workspace. Root is now stored verbatim, so layout + workspace stick.
- **WebView reload no longer kills sessions.** Ctrl+R / Ctrl+Shift+R / F5 and the
  native right-click menu (Refresh/Inspect) reloaded the whole frontend, orphaning
  live PTY sessions and reshuffling tabs. Reload keys are blocked (Ctrl+R still
  reaches the terminal for reverse-search) and the native context menu is disabled.
- Switching workspaces, opening the browser pane, and mention notifications could
  unmount terminals and kill Claude PTY sessions — terminals now stay mounted
  (hidden via CSS) instead of being conditionally rendered.

## [0.1.0] — 2026-05-24

Initial release.

### Core
- Multi-tab terminal with vertical sidebar
- Named workspaces (group tabs by project)
- True binary-tree pane splits (Ctrl+D right, Ctrl+Shift+D down — from any pane, arbitrarily nested)
- Right-click pane context menu (Copy / Paste / Select All / Split Right / Split Down / Clear / Close)
- Persistence: tabs, splits, workspaces, settings restore across restarts (`%APPDATA%\wmux\`)
- Tray icon with hide-to-tray on window close + Show/Hide/Quit menu
- Single-instance guard (running wmux twice brings the existing window to focus)
- Command palette (Ctrl+K) — fuzzy search across all actions
- Settings UI (Ctrl+,) — appearance, behavior, mailbox, advanced sections

### AI-specific features
- **Agent state detection** — tails `~/.claude/projects/{slug}/*.jsonl` and parses last event type + age to derive working/done/needs-input/idle state per pane
- Visual ring around active pane + sidebar dot color reflects agent state in real time
- **Cross-agent mailbox** — file-based pub/sub at `%APPDATA%\wmux\mailbox\{channel}.jsonl`, with UI panel (Ctrl+Shift+M) and PowerShell/Bash helper functions for shell-side `wmux-send`/`wmux-recv`
- **Cost tracker** — parses Claude Code JSONL `usage` fields, aggregates today/all-time/per-session, sidebar widget shows live `$X.XX · NNk tokens · today`
- Cwd auto-tracking via prompt regex (default `PS X:\path>` and `X:\path>` formats) + OSC 7 escape sequence support

### Shells & remote
- Multi-shell discovery: PowerShell 5.1, PowerShell 7 (if installed), cmd.exe, Git Bash (if installed), WSL (if installed) — plus custom shells via settings
- **SSH remote workspace** — spawns Windows built-in `ssh.exe` via ConPTY pipeline. Uses all standard OpenSSH features (`~/.ssh/config` aliases, key auth, known_hosts, agent, port forwarding `-L`). Dialog at Ctrl+K → "New SSH connection..."

### UX polish
- Live git branch + dirty marker per pane in sidebar (30s refresh, no console window flash)
- Embedded browser pane (Tauri 2 multi-webview) with localhost auto-intercept — clicking `http://localhost:NNNN` in a terminal opens it in the docked browser pane instead of an external browser
- Pro-dev dark theme: zinc-950 background, JetBrains Mono font, agent state color palette
- Custom `>_w` terminal-window app icon

### Stack
- Tauri 2.11 + Rust 1.95 + React 19 + Vite 7 + TypeScript (strict + paranoid options) + Tailwind v4 + shadcn/ui
- xterm.js v6 + addons (fit, search, web-links, webgl)
- Zustand + TanStack Query
- `conpty` 0.7.0 (Windows ConPTY wrapper)
- 1.7 MB NSIS installer · 5 MB binary

### Known limitations
- Unsigned binary → Windows SmartScreen warning on first run (planned: Azure Trusted Signing)
- Agent state detection currently only for Claude Code; other CLI agents (aider, Cursor CLI, Codex CLI) work but no detection ring
- Embedded browser is iframe-based — sites with `X-Frame-Options: DENY` (Google, GitHub) auto-open in OS browser
- Single window only (no tear-off panes / multi-window)
