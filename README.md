# wmux

> Windows-native multi-pane terminal yang tahu kapan AI coding agent lu butuh attention. Inspired by [cmux](https://github.com/manaflow-ai/cmux) (macOS-only).

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Status: pre-alpha](https://img.shields.io/badge/Status-pre--alpha-orange.svg)]()
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2B-blue.svg)]()

## Why?

cmux di macOS udah memecahkan "AI agent kerja di background → gua dipanggil pas perlu" — tapi Windows ga punya equivalent. **wmux** adalah terminal multiplexer untuk Windows dengan:

- 🤖 **Agent state detection** — sidebar dot color flip biru/kuning/hijau saat Claude Code (lokal) lagi working / needs-input / done. Detection via tailing `~/.claude/projects/{slug}/*.jsonl` real-time.
- 🪟 **Multi-tab vertical sidebar** — switch tab via klik atau Ctrl+Tab. Each tab independent shell session.
- 🌐 **Embedded browser pane** — klik link `http://localhost:3000` di terminal → buka di pane kanan tanpa Alt+Tab ke browser luar.
- 🔍 **Command palette** — Ctrl+K untuk new tab, switch tab, open browser, dll.
- 🌿 **Live git branch** di sidebar — auto-refresh tiap 5s. Cwd-aware (detect `cd` lewat prompt regex).
- 💾 **Tab persistence** — close app, buka lagi, tab lu balik (cwd + shell preserved).
- 🐚 **Multi-shell** — PowerShell, cmd, Git Bash, WSL, custom.

## Stack

| Layer | Tech |
|-------|------|
| Backend | Rust + [Tauri 2](https://tauri.app) + tokio + [conpty](https://crates.io/crates/conpty) (Windows ConPTY wrapper) |
| Frontend | React 19 + TypeScript (strict) + Vite 7 + Tailwind v4 + shadcn/ui |
| Terminal renderer | [xterm.js v6](https://xtermjs.org) + addons (fit, search, web-links, webgl) |
| State | Zustand + TanStack Query |
| Distribution | NSIS installer (per-user install mode) |

**Bundle size**: ~15-20 MB installed (Tauri's native webview, no Chromium bundled).

## Install

### Pre-requisites

- Windows 10 1809+ (ConPTY required); tested on Windows 11 26200
- [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) — pre-installed on Windows 11, otherwise grab from Microsoft

### From release (when v0.1.0 ships)

Download `wmux_0.1.0_x64-setup.exe` from [Releases](https://github.com/hafizh/wmux/releases) and run.

> ⚠️ **SmartScreen warning**: wmux is currently unsigned. Windows will warn you on first run. Click **More info → Run anyway**. Code signing planned post-MVP via Azure Trusted Signing.

### From source

```powershell
git clone https://github.com/hafizh/wmux.git
cd wmux
bun install
bun run tauri dev    # dev mode
bun run tauri build  # release installer at src-tauri/target/release/bundle/nsis/
```

Dev prerequisites:

- Rust 1.95+ stable with `x86_64-pc-windows-msvc` target
- MSVC C++ Build Tools (VS 2022 Build Tools with "Desktop development with C++" workload)
- Node 18+ or Bun 1.3+
- Git

## Keyboard shortcuts

| Key | Action |
|-----|--------|
| `Ctrl+K` | Open command palette |
| `Ctrl+Tab` | Switch to next tab |
| `Ctrl+Shift+Tab` | Switch to previous tab |
| `Esc` | Close palette / browser modal |

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│ React frontend (Vite + xterm.js)                            │
│  ┌─────────┐  ┌─────────────┐  ┌────────────────────────┐   │
│  │ Sidebar │  │   Terminal  │  │   Browser pane         │   │
│  │ (tabs   │  │   (xterm    │  │   (iframe, optional)   │   │
│  │  list)  │  │    +cwd     │  │                        │   │
│  │         │  │    detect)  │  │                        │   │
│  └─────────┘  └─────────────┘  └────────────────────────┘   │
└──────────────────┬──────────────────────────────────────────┘
                   │ Tauri IPC (invoke + Channel)
┌──────────────────┴──────────────────────────────────────────┐
│ Rust backend                                                │
│  ┌────────────────┐  ┌──────────────┐  ┌──────────────────┐ │
│  │ PTY (conpty)   │  │ Agent detect │  │ Persistence      │ │
│  │ 1 thread + 1   │  │ tail JSONL   │  │ TOML config +    │ │
│  │ tokio task/tab │  │ per cwd      │  │ JSON state       │ │
│  └────────────────┘  └──────────────┘  └──────────────────┘ │
│  ┌────────────────┐  ┌──────────────┐                       │
│  │ Git status     │  │ Shell list   │                       │
│  │ subprocess     │  │ discovery    │                       │
│  └────────────────┘  └──────────────┘                       │
└─────────────────────────────────────────────────────────────┘
```

See [DECISIONS.md](DECISIONS.md) for locked design decisions and rationale.

## Agent detection deep-dive

When you `cd` into a directory that you've used Claude Code in, wmux watches `~/.claude/projects/{slug}/*.jsonl` (Claude Code's session log). It maps the cwd to the slug by replacing `:\\/_ ` chars with `-` (Claude's convention).

State machine derived from last JSONL event type + age:

| Last event type | Age | State |
|-----------------|-----|-------|
| `user` (you sent input) | any | **Working** 🔵 — Claude is processing |
| `assistant` | <4s | **Working** 🔵 — streaming response |
| `assistant` | 4-60s | **Done** 🟢 — turn finished |
| `permission-mode` | any | **NeedsInput** 🟡 — Claude wants approval |
| `file-history-snapshot` | <60s | **Working** 🔵 — Claude editing files |
| any | >60s | **Idle** ⚫ |

Polling at 500ms — snappy without burning CPU.

## Cwd tracking

Tab cwd auto-detects from PowerShell/cmd default prompt format (`PS X:\path>` / `X:\path>`) regex on PTY output. For custom prompts (oh-my-posh, starship), the app reads OSC 7 escape sequences (`\x1b]7;file://host/path\x07`) if your shell emits them.

To make starship emit OSC 7 automatically, add to your `~/.config/starship.toml`:

```toml
[character]
success_symbol = "[➜](bold green)"
```

For PowerShell custom prompt, add to your `$PROFILE`:

```powershell
function global:Set-CwdOsc7 {
  $cwd = (Get-Location).Path -replace '\\','/'
  Write-Host -NoNewline ([char]27 + "]7;file://${env:COMPUTERNAME}/${cwd}" + [char]7)
}
$_origPrompt = Get-Command prompt
function global:prompt { Set-CwdOsc7; & $_origPrompt }
```

## Project layout

```
wmux/
├── src/                          # React frontend
│   ├── components/
│   │   ├── terminal/             # xterm.js wrapper
│   │   ├── sidebar/              # vertical tab list + git/agent dots
│   │   ├── palette/              # Ctrl+K command palette
│   │   └── browser/              # embedded iframe browser pane
│   ├── stores/                   # Zustand stores
│   ├── lib/                      # tauri IPC wrapper, cwd detection
│   └── styles.css                # Tailwind v4 + dark theme
├── src-tauri/                    # Rust backend
│   ├── src/
│   │   ├── pty.rs                # conpty wrapper
│   │   ├── commands.rs           # PTY IPC handlers
│   │   ├── agent.rs              # Claude Code JSONL watcher
│   │   ├── metadata.rs           # git status + home dir
│   │   └── persistence.rs        # JSON state + TOML config
│   ├── Cargo.toml
│   └── tauri.conf.json
├── DECISIONS.md                  # locked design + rationale
├── PROGRESS.md                   # session log + roadmap
└── README.md                     # this file
```

## Known limitations (pre-alpha)

- **Detection only for Claude Code** locally. Other agents (aider, Cursor CLI, Codex CLI) → generic PTY regex adapter is planned but not implemented.
- **SSH remote sessions** → not yet supported. cmux on macOS does this; wmux planned for v0.2.
- **`needs-input` heuristic** is coarse — currently triggered only by `permission-mode` events. Future: parse assistant message `content[].type === "tool_use"` to detect waiting-for-approval more precisely.
- **No code signing** → SmartScreen warning on first install. Workaround: right-click installer → Properties → Unblock → run.
- **Embedded browser** is iframe-based — works for localhost preview, fails for sites that set `X-Frame-Options: DENY` (Google, GitHub, etc.). External URLs auto-open in default browser instead.
- **Settings UI** not yet implemented. Settings file at `%APPDATA%\wmux\config.toml` can be edited manually.
- **Multi-window** not supported (single-window app).

## Roadmap (post-MVP)

- [ ] Full settings UI (schema-driven via zod + react-hook-form)
- [ ] SSH remote workspaces (russh + key auth + TOFU)
- [ ] Cost tracker (parse JSONL `usage` field, per-session token aggregate)
- [ ] Listening port detection (windows-rs iphlpapi binding)
- [ ] Auto-update via `tauri-plugin-updater` + GitHub Releases
- [ ] Code signing via Azure Trusted Signing (~$10/month)
- [ ] Generic PTY adapter for non-Claude agents
- [ ] Scrollback persistence (LZ4-compressed per tab, current session)
- [ ] Mention-me regex notifications (custom keyword → priority toast)
- [ ] Custom themes / color schemes
- [ ] Split panes (vertical/horizontal terminal split within tab)

## License

MIT. See [LICENSE](LICENSE).

## Acknowledgements

- [cmux](https://github.com/manaflow-ai/cmux) — design inspiration (macOS original)
- [Tauri](https://tauri.app) — desktop runtime
- [xterm.js](https://xtermjs.org) — terminal renderer
- [conpty crate](https://crates.io/crates/conpty) — Windows ConPTY wrapper that actually works
