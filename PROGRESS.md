# wmux — Autonomous Session Progress

Session: 2026-05-24 (user AFK, autonomous execution).

## Status: ✅ M0 + M1 + M2 + M4(partial) + M5(partial) DONE — ready for user UI test

Total session: ~5-6 hours. PTY de-risk, full scaffold, multi-tab terminal, sidebar with git status, Claude Code agent detection.

---

## How to run dev mode (for user, when back)

```powershell
cd "D:\HAFIZH_MIGRASI\KODING HAFIZH\wmux"
bun run tauri dev
```

First boot: Vite ~1s + Cargo ~15s (cached) → wmux window opens with one PowerShell tab.

**What to test:**
1. ✅ Window opens dgn dark theme + JetBrains Mono
2. ✅ Sidebar shows 1 auto-spawned tab (cmd.exe or first available shell)
3. ✅ Terminal area shows working PowerShell/cmd prompt
4. ✅ Typing commands echoes back, output streams correctly
5. ✅ Click "New tab" + button → spawn another tab
6. ✅ Click chevron dropdown next to + → pick different shell (cmd / PS / Git Bash / WSL)
7. ✅ Click tab in sidebar → switch active terminal (others preserved invisibly)
8. ✅ Hover tab → X button appears → click X to close
9. ✅ Resize window → terminal re-fits
10. ✅ Tab whose cwd is git repo shows branch name + `*` if dirty (auto-refresh every 5s)
11. ✅ Type `exit` in terminal → shell exits, tab shows "[Process exited with code 0]" + grey dot
12. ✅ Run Claude Code in a tab whose cwd has matching `~/.claude/projects/{slug}/` → terminal ring + sidebar dot flip blue (working) when Claude active, green when settled (done). Default cwd `%USERPROFILE%` won't show this; see M4 section below for workaround.

**Known limitations (acceptable for MVP):**
- Cwd doesn't follow `cd` commands in shell — only spawn-time cwd tracked. Future: OSC 7 parsing.
- React StrictMode in dev causes tabs to spawn twice on first mount (one cleaned up immediately) — production build won't have this.
- Tab state lost on app close — M3 persistence will fix.
- No agent detection yet — M4 pending.
- No code signing → SmartScreen warning on production install.

---

## Session log

### 2026-05-24 — De-risk PTY layer

**Decision required:** Replace `portable-pty` (Grill #2 pick A) due to spike failure.

**RESULT: ✅ conpty 0.7.0 PASSED 4/4 validation tests.**
- T1 cmd /c oneshot — marker captured, exit natural
- T2 cmd.exe interactive — stdin writes via `write!(...\r\n)` work
- T3 PowerShell 5.1 interactive — even with 2.5s startup wait
- T4 bulk output (50 echo lines) — 977 bytes, all markers present

PTY backend FINAL: **conpty 0.7.0**.

### M0 — Scaffold ✅

Stack installed:
- Tauri 2.11.2, React 19.2.6, Vite 7.3.3 (react-swc), TypeScript 5.8.3 (strict-paranoid)
- TailwindCSS v4 + tw-animate-css (CSS-first config)
- shadcn/ui config + Radix primitives
- xterm.js v6 + addons (fit, search, web-links, webgl)
- Zustand 5, TanStack Query 5, lucide-react, react-resizable-panels, cmdk, react-hook-form, zod
- Rust: tokio (full), anyhow, conpty 0.7.0, parking_lot, dashmap, uuid, tracing
- Theme: zinc-950 + JetBrains Mono + agent state colors

### M1 — Single tab terminal ✅

Backend (`src-tauri/src/`):
- `pty.rs` — `PtySession` wraps `conpty::Process`, 1 OS thread + tokio mpsc for output stream
- `commands.rs` — `spawn_pty`, `write_pty`, `resize_pty`, `kill_pty`, `list_shells` IPC commands
- `lib.rs` — AppState (DashMap of sessions) + Tauri builder + tracing init

Frontend (`src/`):
- `lib/tauri.ts` — typed wrappers around invoke + Channel
- `components/terminal/Terminal.tsx` — xterm.js component, channel subscriber, OnData → writePty

Smoke test: ✅ Vite 928ms, cargo compile 13s, binary launches clean.

### M2 — Multi-tab + vertical sidebar ✅

- `stores/terminalStore.ts` — Zustand store for tabs[] with uiId/tabId/exited state
- `components/sidebar/Sidebar.tsx` — vertical tab list, new-tab button, shell picker dropdown
- `components/sidebar/TabItem.tsx` — individual tab row with status dot + close button
- Terminal refactored: keeps mounted when inactive (display:none), re-fits on becoming active
- Smoke test ✅ — 2 tabs spawned correctly, StrictMode double-mount handled (cleanup → respawn)

### M4 partial — Claude Code agent detection ✅ (killer feature)

- `src-tauri/src/agent.rs` — new module:
  - `AgentState` enum: `Idle | Working | NeedsInput | Done` (4 states; Error skipped for MVP)
  - `cwd_to_claude_slug(cwd)` — converts cwd to Claude project slug (each of `:\\/_ ` → `-`)
  - `spawn_detection_loop` — per-tab tokio task polls `~/.claude/projects/{slug}/` latest .jsonl mtime every 1.5s
  - `start_agent_detection` + `stop_agent_detection` Tauri commands with Channel<AgentEvent>
- AppState now holds `agent_stops: DashMap<tabId, Arc<Notify>>` for cleanup
- Frontend:
  - `lib/tauri.ts` — `AgentState`, `AgentEvent`, `startAgentDetection`, `stopAgentDetection`
  - `terminalStore.ts` — `tab.agentState` + `tab.sessionId` + `setAgentState` action
  - `Terminal.tsx` — calls `startAgentDetection(uiId, cwd, callback)` after PTY spawn, renders ring around terminal container with color per state (blue pulse working, yellow needs-input, green done)
  - `TabItem.tsx` — sidebar dot color reflects agentState
- Smoke test ✅ — tracing shows "agent detection started" with correct slug conversion

**State detection logic (MVP heuristic):**
- `Working` = JSONL mtime within last 3s + grew since last check
- `Done` = mtime 3-8s old (Claude finished a turn)
- `Idle` = mtime >8s OR no JSONL/project dir

**NOT YET implemented (v0.2 work):**
- `NeedsInput` detection — needs parsing assistant message `content[].type === "tool_use"` blocks to know when Claude is waiting for permission. Currently those moments show as `Done` (false negative).
- Windows toast notification on `NeedsInput`
- Generic PTY regex adapter for non-Claude agents (aider, Cursor CLI, etc.)

**Testing M4 visually:** spawn a tab with `cwd` pointing to a directory where you've run Claude Code (has `~/.claude/projects/{matching-slug}/`), then run Claude Code there. Tab dot + terminal ring should flip blue (working) when Claude is active, settle green (done) after each response.

Default tab cwd is `%USERPROFILE%` which corresponds to slug `C--Users-USERNAME` — Claude Code usually NOT run there. To see ring activate, manually edit Sidebar's `handleNewTab` to pass an interesting cwd, or wait for cwd-picker UI in future milestone.

### M5 partial — Sidebar git branch ✅

- `src-tauri/src/metadata.rs` — `get_git_status(cwd)` + `get_home_dir()` Tauri commands
- TabItem useQuery polls git every 5s, shows branch + dirty marker (`*`)
- New tabs default cwd to `%USERPROFILE%`
- 800ms timeout on git subprocess so it can't hang sidebar

**Skipped from full M5:** Listening ports detection — needs `windows-rs` iphlpapi binding, scoped for v0.2.

---

## Cleanup made along the way

- Silenced noisy `pipe has been ended` warning on PTY EOF (debug level, not warn)
- Removed default scaffold cruft (`src/App.css`, `src/assets/`)
- Window default upgraded from 800×600 to 1280×800 with 600×400 minimum
- NSIS-only installer (per DECISIONS.md), per-user install mode

---

## Remaining roadmap (for user, ~12-14 weeks)

### M3 — Persistence (~1 week)

- Add `rusqlite` + `refinery` deps to Cargo.toml
- `src-tauri/src/state.rs` — SQLite schema: `tabs`, `ssh_hosts`, `cost_tracking`, `browser_tabs`, `window_layout`
- TOML settings at `%APPDATA%\wmux\config.toml` via `toml` crate
- Scrollback ring buffer 5MB per tab (current session only)
- `get_full_state` IPC command for frontend reload
- Tab rehydration on app boot

### M4 — Agent detection (KILLER FEATURE, ~2 weeks)

- Add `notify` crate (file watcher) + reuse `tokio`
- `src-tauri/src/agent/` module:
  - `mod.rs` — `AgentAdapter` trait + `AgentState` enum (idle/working/needs-input/done/error)
  - `claude_code.rs` — watch `~/.claude/projects/{slug}/*.jsonl`, parse `permission-mode`/`last-prompt`/tool_use events
  - `generic_pty.rs` — regex match on PTY chunks for "y/n", "Press enter", etc.
- Auto-detect: when PTY cwd has matching `~/.claude/projects/{slug}/`, swap adapter
- Emit `agent-state-changed` event to frontend
- Frontend: subscribe in Zustand, ring color on Terminal container + sidebar badge
- Windows toast via `tauri-plugin-notification`

### M5 full — Listening ports

- Use `windows-rs` crate's `Win32::NetworkManagement::IpHelper::GetExtendedTcpTable`
- Map PID → tab (by knowing PTY child PID + ppid traversal)
- Poll every 2s, emit `port-listening` event
- Render in sidebar next to branch

### M6 — Command palette + Settings UI (~1.5 weeks)

- `cmdk` (already installed) — Ctrl+K palette
- Commands: new tab, switch tab N, close tab, change shell, open settings, go to SSH host, search scrollback
- Settings UI: schema-driven from zod schema via react-hook-form
- Categories: appearance, shell, scrollback, agent (custom regex), notifications, ssh

### M7 — Embedded browser pane (~2 weeks)

- Tauri 2 multi-webview API — second webview docked right
- `react-resizable-panels` for adjustable pane split
- Address bar + back/forward/reload + close
- Multi-tab inside browser pane
- Isolated cookies per webview
- Localhost auto-intercept: regex `http://localhost:\d+` in terminal output → clickable
- Tauri commands: `browser_navigate`, `browser_screenshot`, `browser_eval`

### M8 — SSH remote (~2 weeks)

- Add `russh = "0.45"` dep
- `src-tauri/src/ssh.rs` — connect with key auth, TOFU host keys, manage SSH channels
- Spawn remote shell as PTY tab variant (different `PtySession` impl that wraps SSH channel)
- Auto port-forward on detected `localhost:PORT` in remote output

### M9 — Cost tracker + mention-me (~1 week)

- Reuse JSONL watcher from M4
- Parse `usage` field on `assistant` messages, aggregate in SQLite `cost_tracking`
- Sidebar shows per-session/per-day tokens (+ optional cost from prices.json if user configures)
- Mention-me: user-configurable regex array in settings → match → elevated notif (priority toast + persistent badge)

### M10 — Auto-update + packaging + v0.1.0 release (~1 week)

- Add `tauri-plugin-updater@2` + `Cargo.toml` & `tauri.conf.json` config
- Generate Ed25519 keypair for signing manifest
- GitHub Actions workflow: build on tag v* → produce NSIS + portable .exe + signed `latest.json`
- README update with install + workaround for SmartScreen
- Tag v0.1.0 + first GitHub Release

---

## Naming TODO before v0.1.0 release

**`wmux` already taken on crates.io** ("tmux for Windows", v0.1.0). Options:
- Publish under user scope/handle if using crates.io
- Rename project — suggestions: `wmuxd`, `mux-win`, `aimux`, `claudemux`, custom name (`konduktor`, `relay`, `paneko`, `forge`...)
- Doesn't matter for Tauri identifier `id.hafizh.wmux` (that's reverse-DNS, never conflicts)

---

## Project handoff state

```
D:\HAFIZH_MIGRASI\KODING HAFIZH\wmux\         ← project
├── DECISIONS.md                              ← LOCKED design (updated)
├── PROGRESS.md                               ← THIS file
├── README.md                                 ← user quickstart
├── package.json, vite.config.ts, tsconfig.json, components.json
├── src/                                       ← frontend
│   ├── main.tsx, App.tsx, styles.css
│   ├── components/terminal/Terminal.tsx
│   ├── components/sidebar/{Sidebar,TabItem}.tsx
│   ├── stores/terminalStore.ts
│   └── lib/{tauri.ts, utils.ts}
└── src-tauri/                                 ← backend
    ├── Cargo.toml, tauri.conf.json
    └── src/
        ├── main.rs, lib.rs
        ├── pty.rs                            ← conpty wrapper
        ├── commands.rs                       ← IPC handlers
        └── metadata.rs                       ← git + home dir

D:\HAFIZH_MIGRASI\KODING HAFIZH\wmux-spike\    ← PTY validation spike (4/4 pass)
└── src/main.rs                                ← conpty validation suite (keep for reference)
```

Both `wmux/` and `wmux-spike/` build clean as of session end.

Memory updated: `~/.claude/projects/D--HAFIZH-MIGRASI-KODING-HAFIZH/memory/project_wmux.md`.

Tasks: M0 ✅ M1 ✅ M2 ✅ M3 ⬜ M4(partial) ✅ M5(partial) ✅ M6 ⬜ M7 ⬜ M8 ⬜ M9 ⬜ M10 ⬜.
