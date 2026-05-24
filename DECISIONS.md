# wmux — Locked Design Decisions

Output dari grilling session 2026-05-24. Ini single source of truth untuk arsitektur & scope. Jangan deviate tanpa update doc ini.

## TL;DR

Windows-native multi-pane terminal app yang detect kapan AI coding agent (Claude Code first, others later) butuh attention. Built with Rust + Tauri 2 + React. Inspired by [manaflow-ai/cmux](https://github.com/manaflow-ai/cmux) (macOS-only, GPL — wmux ditulis ulang dari scratch, MIT).

## Scope (Tier C — full cmux parity)

- Vertical tabs + multi-session
- Multi-shell: PowerShell 7, cmd, WSL bash, Git Bash, custom
- Sidebar metadata real-time: git branch, cwd, listening ports
- Agent detection (5 states: idle / working / needs-input / done / error)
- SSH remote workspace
- Embedded browser pane (multi-tab) dgn scriptable API
- Command palette (Ctrl+K)
- Settings UI (full)
- Auto-update
- Cost tracker + "mention me" notification

**Explicitly OUT of scope MVP:** auto-summarize via LLM (cost-keluar), VSCode-style Remote-SSH file sync, Claude Code Teams integration, Linux/macOS port.

## PTY Backend (revised 2026-05-24 after spike)

**Original pick:** `portable-pty` (WezTerm crate). **REVISED to `conpty` 0.7.0** after spike revealed portable-pty 0.9.0 + Windows 11 26200 ConPTY incompatibility: child output never reaches reader despite successful spawn. Conpty crate validated 4/4 tests (oneshot + interactive cmd + interactive PS + bulk output). See `wmux-spike/` folder for repro.

Implication: keeps pure-Rust no-Node-bundle goal intact. Trade-off: conpty crate is Windows-only (we already are), less battle-tested than node-pty but verified working on user's Win11 26200 setup.

## Stack

### Backend (Rust)

| Layer | Library | Versi target |
|-------|---------|--------------|
| Runtime | tokio | latest |
| App framework | Tauri | 2.x |
| PTY | `conpty` (Windows ConPTY wrapper) | 0.7.0 |
| SSH | `russh` | latest |
| File watcher (JSONL) | `notify` | latest |
| DB | `rusqlite` + `refinery` (migrations) | latest |
| Settings | `toml` + `serde` | latest |
| Updater | `tauri-plugin-updater` | 2.x |

Backend mulai **flat single-crate** di `src-tauri/src/`. Refactor ke Rust workspace setelah >5k LOC.

### Frontend (React)

| Layer | Pick |
|-------|------|
| Framework | React 19 + TypeScript |
| TS config | `strict: true` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` |
| Build tool | Vite + `@vitejs/plugin-react-swc` |
| Styling | Tailwind CSS v4 + `tailwind-merge` + `tailwindcss-animate` |
| Components | shadcn/ui (copy-paste, Radix-based) |
| Icons | lucide-react |
| Layout | react-resizable-panels |
| Command palette | cmdk |
| Terminal renderer | @xterm/xterm + addons: fit, web-links, search, webgl |
| Client state | Zustand |
| Server state / IPC cache | TanStack Query |
| Routing | NONE (single window) |
| Form | react-hook-form + zod |

**Visual theme:** Pro-dev dark (zinc-950 bg, accent biru, JetBrains Mono).

## IPC Architecture

```
Rust backend
├── invoke commands (RPC): spawn_pty, write_pty, resize_pty, kill_pty,
│                          get_scrollback, get_full_state, ssh_connect, etc.
├── Channels (streaming):  per-tab PTY output as Vec<u8>
└── emit events (low-freq): agent-state-changed, git-status-changed, port-listening
```

- **PTY data format:** Raw `Vec<u8>` via Tauri 2 Channels → xterm `.write(Uint8Array)`
- **Backpressure:** Bounded mpsc 1MB per tab → apply backpressure to PTY reads
- **Threading:** 1 OS thread (blocking pty read) + 1 tokio task (forward to channel) per tab
- **Scrollback:** 5MB ring buffer per tab in backend (source of truth) + xterm 2000 lines frontend cache
- **State reload:** Frontend `invoke("get_full_state")` on mount → returns all tabs + scrollback

## Agent Detection (killer feature)

**Hybrid adapter pattern** per terminal tab:

```rust
struct AgentDetector {
    adapter: Box<dyn AgentAdapter>,
}

trait AgentAdapter {
    fn on_pty_chunk(&mut self, bytes: &[u8]);
    fn on_external_event(&mut self, evt: ExternalEvent);
    fn current_state(&self) -> AgentState;
}

// Implementations:
// - ClaudeCodeAdapter:  tail ~/.claude/projects/{slug}/{session}.jsonl via notify crate
// - GenericPtyAdapter:  regex match on PTY output (fallback for unknown agents)
// - (future) AiderAdapter, CursorCliAdapter, GeminiCliAdapter
```

Auto-detect Claude Code: watch `~/.claude/projects/{cwd-slug}/` — new .jsonl file appears after PTY spawn → swap to `ClaudeCodeAdapter` (sticky after confirm).

**5 states + visual:**

| State | Visual | OS Toast |
|-------|--------|----------|
| `idle` | no ring | – |
| `working` | subtle blue pulse | – |
| `needs-input` | yellow sticky ring + sidebar badge | ✅ Windows toast |
| `done` | green flash 2s → idle | optional |
| `error` | red sticky ring | ✅ Windows toast |

**Future enhancements (post-MVP):**
- Cost tracker (parse JSONL untuk hitung token usage Claude Code)
- "Mention me" elevation (custom keyword di agent output → high-priority notif)

## SSH

- `russh` (pure Rust async)
- Scope MVP: pure remote shell (`ssh user@host` → spawn remote shell → stream PTY). No SFTP, no file sync.
- Auth: key-only (`~/.ssh/config` + `~/.ssh/id_*`). NO password, NO ssh-agent/Pageant.
- Host keys: TOFU (append `~/.ssh/known_hosts` on first connect)
- Port forwarding: AUTO — detect "preview at localhost:PORT" di remote PTY output → forward port ke local → link clickable
- **Limitation acknowledged:** Claude Code on remote = JSONL detection BREAK. Falls back to `GenericPtyAdapter`. Post-MVP: ship `wmux-agent` remote binary yang stream events back via SSH channel.

## Embedded Browser

- **Tauri 2 multi-webview** docked right-pane (via react-resizable-panels)
- **Multi-tab dalam 1 pane** — multiple webview lazy-loaded
- Address bar + back/forward/reload + close
- Isolated cookies per webview (default Tauri behavior)
- **Localhost auto-intercept:** terminal output yg match `http://localhost:\d+` → clickable link → klik buka di embedded pane
- **Scriptable API (3 cmd via Tauri command):** `browser.navigate(url)`, `browser.screenshot()`, `browser.eval(script)`. Exposed via MCP server kecil ship bareng wmux untuk Claude Code consume.

## Persistence

- `%APPDATA%\wmux\config.toml` — user-editable settings (theme, font, regex, keybindings, etc.)
- `%APPDATA%\wmux\state.db` — SQLite via `rusqlite` + `refinery` migrations
  - tables: `tabs`, `ssh_hosts`, `cost_tracking`, `browser_tabs`, `window_layout`
- Scrollback persistence: **current session only** — flush on graceful shutdown, hapus on crash (LZ4 compressed blob per tab)
- Settings schema: JSON + zod di frontend → settings UI auto-generates dari schema

## Auto-update

- `tauri-plugin-updater` v2
- Manifest hosted on GitHub Releases: `latest.json` per release
- Ed25519 signed manifest (Tauri default)
- Stable channel only (MVP). Beta channel post-1.0.
- Background download + prompt restart

## Code Signing

- **MVP: SKIP** (unsigned). Document workaround di README: "Right-click installer → Properties → Unblock → run lagi"
- **Post-traction (100+ users / revenue):** upgrade ke **Azure Trusted Signing** (~$10/bulan, zero SmartScreen warning, no HSM needed)
- ❌ Don't go EV cert + HSM (outdated workflow)

## Installer

- **NSIS** (default Tauri, ~15-25MB) — main distribution
- **Portable .exe** (no install, run anywhere) — second artifact
- Release both per version via GitHub Action

## Repo & License

- **Name:** `wmux`
- **License:** MIT
- **Visibility:** Public
- **Repo URL:** TBD (github.com/{username}/wmux)
- **Telemetry:** NONE (privacy-friendly). Maybe opt-in Sentry post-MVP.

## Folder Structure

```
wmux/
├── src/                          # React frontend
│   ├── main.tsx
│   ├── App.tsx
│   ├── components/{ui,terminal,sidebar,browser-pane,settings}/
│   ├── stores/                   # Zustand
│   ├── hooks/                    # useTauriChannel, etc.
│   ├── lib/
│   └── types/
├── src-tauri/                    # Rust backend
│   ├── src/{pty,ssh,agent,state,browser,ipc}/
│   ├── Cargo.toml
│   └── tauri.conf.json
├── package.json
├── vite.config.ts
├── tsconfig.json
├── tailwind.config.ts
├── README.md
└── DECISIONS.md                  # this file
```

## CI/CD

- **Day-1: NONE.** Build locally, commit & push manually.
- **Post-MVP:** GitHub Action — push main = artifact build, tag v* = signed release with NSIS + portable.

## Environment (verified 2026-05-24)

- Rust 1.95.0 stable (x86_64-pc-windows-msvc) ✅
- MSVC linker (link.exe) ✅
- Node v24.15.0 + bun 1.3.13 + pnpm 11.0.9 ✅
- WebView2 Runtime 148.x ✅
- git 2.54 ✅
- Path: `D:\HAFIZH_MIGRASI\KODING HAFIZH\wmux` (note: contains space — flag jika ada build issue)
