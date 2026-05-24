# Changelog

All notable changes to wmux are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versioning follows [SemVer](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
