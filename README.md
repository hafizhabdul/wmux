<div align="center">

<img src="assets/banner.png" alt="wmux banner" width="100%" />

# wmux

### Stop babysitting your AI agents. wmux tells you the moment they need you.

A Windows-native, multi-pane terminal for people who run **Claude Code** (and friends) all day. Run an agent in one pane, your dev server in another, a remote box over SSH in a third — wmux flips a colored dot the instant any agent finishes, stalls, or asks for permission. Alt-Tab away with confidence.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-v0.1.0-blue.svg)]()
[![Platform: Windows 10+](https://img.shields.io/badge/Platform-Windows%2010%2B-0078D6.svg)]()
[![Made with Tauri](https://img.shields.io/badge/Made%20with-Tauri%202-24C8DB.svg)](https://tauri.app)
[![Installer: 2.2 MB](https://img.shields.io/badge/installer-2.2%20MB-brightgreen.svg)]()

[Install](#install) · [Features](#features) · [Screenshots](#screenshots) · [Why wmux](#why-wmux) · [Architecture](#architecture)

<br />

<!-- The single most compelling visual. Capture per assets/screenshots/CAPTURE.md → "animated demo". -->
<img src="assets/screenshots/demo-agent-state.gif" alt="wmux agent state detection demo" width="90%" />

<sub>Agent dot flips 🔵 working → 🟢 done → 🟡 needs-you, live, while you work elsewhere.</sub>

</div>

---

## Why wmux

You know the dance. You fire off a prompt to your agent, Alt-Tab to Slack while it thinks, and 40 seconds later it's been sitting there waiting for a `y/n` permission the whole time. Or it finished two minutes ago and you didn't notice. You babysit the terminal because it can't tell you anything.

**wmux makes your terminal talk back.** It tails Claude Code's session log in real time and turns "what is the agent doing right now" into a glanceable colored dot — per pane, per tab, across every workspace. Plus everything you'd want from a modern terminal: nested splits, an embedded localhost browser, live cost tracking, SSH, and native Windows polish in a **2.2 MB installer** with no bundled Chromium.

Inspired by [`manaflow-ai/cmux`](https://github.com/manaflow-ai/cmux) (macOS-only), rebuilt from scratch for Windows — with a few tricks the original doesn't have.

## Features

- 🤖 **Agent state detection** — a sidebar dot flips blue / yellow / green based on what your AI agent is doing, by tailing Claude Code's session JSONL (`~/.claude/projects/`) in real time. The killer feature: never wonder "is it still thinking, or waiting for me?" again.
- 🌳 **True tree pane splits** — `Ctrl+D` / `Ctrl+Shift+D` from *any* pane, nest arbitrarily. Not capped at 2 panes per tab.
- 📁 **Workspaces** — group tabs by project. Switch contexts instantly — sessions stay alive in the background, nothing gets killed. Right-click a tab to move it between workspaces.
- 🎨 **8 built-in themes** — Dracula, Tokyo Night, Gruvbox, Nord, Catppuccin & more. Live-apply, no restart. `Ctrl +`/`-`/`0` to zoom font on the fly.
- 📬 **Cross-agent mailbox** — agents (or you) post to channels via a small shell helper; wmux shows a live feed. Coordinate parallel agent sessions.
- 🌐 **Embedded browser pane** — click a `http://localhost:3000` link in any terminal and it opens in a docked pane. No Alt-Tab to Chrome to check your dev server.
- 💰 **Cost tracker** — parses Claude Code's `usage` fields and shows live token total + estimated $ right in the sidebar.
- 🌿 **Live git branch + cwd auto-track** — sidebar shows branch & dirty state per pane; `cd` is followed automatically via prompt regex / OSC 7.
- 🔐 **SSH remote sessions** — spawn a tab whose shell runs on a remote server (uses Windows' built-in OpenSSH, so your keys/config just work). Recently-connected hosts are auto-suggested from `known_hosts`.
- 📱 **Control from your phone (Tailscale)** — walk away from your desk and still reply to your agent. wmux serves a mobile page bound *only* to your private tailnet (token-protected), showing each tab's live state + the rendered terminal; type a reply and it lands in the real session. Opt-in, off by default.
- 🪟 **Native Windows polish** — tray icon, hide-to-tray, single-instance, folder pickers, NSIS installer. **2.2 MB installer**, ~5 MB binary. No bundled Chromium.

## Install

### From release (recommended)

Download the latest `wmux_0.1.0_x64-setup.exe` from [Releases](https://github.com/hafizh/wmux/releases) and run it.

> ⚠️ **SmartScreen warning** — wmux is currently unsigned. On first run Windows will warn. Click **More info → Run anyway**, or right-click the installer → Properties → check **Unblock** → run again. Code signing is planned post-MVP.

### From source

```powershell
git clone https://github.com/hafizh/wmux.git
cd wmux
bun install
bun run tauri dev     # dev mode with hot reload
bun run tauri build   # release installer at src-tauri/target/release/bundle/nsis/
```

**Requirements:**
- Windows 10 1809+ (ConPTY) — tested on Windows 11 build 26200
- [Rust](https://rustup.rs) 1.75+ stable with `x86_64-pc-windows-msvc` target
- [MSVC C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) (the "Desktop development with C++" workload)
- [Bun](https://bun.sh) 1.3+ or Node 18+
- [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) (pre-installed on Win11)

## Quick start

After install, wmux opens with one PowerShell tab in your default working directory.

### Essential keybindings

| Key | Action |
|-----|--------|
| `Ctrl+K` | Command palette (search every action) |
| `Ctrl+D` | Split active pane → **right** |
| `Ctrl+Shift+D` | Split active pane → **down** |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Switch tabs |
| `Ctrl+` `+` / `-` / `0` | Zoom terminal font in / out / reset |
| `Ctrl+Shift+M` | Open Mailbox (cross-agent channels) |
| `Ctrl+,` | Open Settings |
| `Ctrl+?` | Keyboard shortcuts cheatsheet |
| Right-click in any pane | Context menu: Copy / Paste / Split / Clear / Close |

### Try the killer feature

1. `cd` into any directory where you've run Claude Code before
2. Run `claude` in that tab
3. Watch the sidebar dot turn **blue** when Claude is working, **green** when done, **yellow** when it needs permission
4. Alt+Tab to whatever — the dot updates live; come back when you see yellow

### Set up the cross-agent mailbox

1. Press `Ctrl+Shift+M` → click **"PowerShell helper"** → click **Copy**
2. Paste that function into your `$PROFILE` (run `notepad $PROFILE`)
3. Reload: `. $PROFILE`
4. From any shell now: `wmux-send results "build complete"`
5. Open Mailbox panel → see the message land live in `#results`

Use case: agent A finishes a long task, posts to `#results`; agent B (in another tab) is subscribed; you (in any tab) `wmux-recv` to see history.

## Screenshots

> 📸 Screenshots below are placeholders. To fill them, run `bun run tauri dev` and capture each of these views. Save as PNG in `assets/screenshots/` with the matching filename. See [`assets/screenshots/CAPTURE.md`](assets/screenshots/CAPTURE.md) for exact framing notes.

### Main view — multi-pane terminal with agent state ring
![Main UI](assets/screenshots/01-main-ui.png)

### Nested splits — 4 panes in a 2×2 grid
![Splits](assets/screenshots/02-splits.png)

### Agent state detection — Claude Code working / done / needs-input
![Agent detection](assets/screenshots/03-agent-detection.png)

### Mailbox — cross-agent communication channels
![Mailbox](assets/screenshots/04-mailbox.png)

### Cost tracker — Claude Code token usage live
![Cost tracker](assets/screenshots/05-cost-tracker.png)

### SSH remote connection dialog
![SSH dialog](assets/screenshots/06-ssh-dialog.png)

### Settings
![Settings](assets/screenshots/07-settings.png)

### Embedded browser — localhost preview in a docked pane
![Browser pane](assets/screenshots/08-browser-pane.png)

### Themes — 8 built-in presets, live-apply
![Themes](assets/screenshots/09-themes.png)

### Phone remote — reply to your agent over Tailscale
![Phone remote](assets/screenshots/10-remote-phone.png)

## Features in detail

<details>
<summary><strong>Agent state detection (Claude Code)</strong></summary>

wmux watches `~/.claude/projects/{slug}/*.jsonl` (where Claude Code writes its session log) and parses the latest event type + age to derive state:

| Last event | Age | State |
|------------|-----|-------|
| `user` | any | 🔵 Working (Claude is processing your input) |
| `assistant` | < 4s | 🔵 Working (response streaming) |
| `assistant` | 4-60s | 🟢 Done (turn complete) |
| `permission-mode` | any | 🟡 Needs input (Claude waiting for approval) |
| `file-history-snapshot` | < 60s | 🔵 Working (editing files) |
| any | > 60s | ⚫ Idle |

The cwd is auto-tracked from prompt regex (`PS X:\path>` / `X:\path>`) or OSC 7 escape sequences, so when you `cd` into a different project mid-session, agent detection follows.

</details>

<details>
<summary><strong>True tree pane splits</strong></summary>

Each pane is a leaf in a binary tree. Splits create new leaves. Closing a leaf collapses its parent split. No artificial cap — split as many times as you want.

The data model is a recursive `PaneNode { kind: "leaf", tabUiId } | { kind: "split", direction, first, second }` stored per-tab-group. See `src/lib/paneTree.ts`.

</details>

<details>
<summary><strong>Cross-agent mailbox</strong></summary>

A file-based pub/sub: each channel is a JSONL file in `%APPDATA%\wmux\mailbox\{channel}.jsonl`. Any process (shell function, agent CLI, the wmux UI) can append a message; subscribers poll for new lines.

The UI provides:
- Channel list (auto-discovered from filesystem)
- Live message feed per channel (1.5s poll while panel open)
- Send box for posting from the UI
- PowerShell + Bash helper functions to copy to `$PROFILE` so any shell can send

Schema: `{ timestampMs, sender, message, sessionId?, kind? }`.

Use cases: coordinate parallel agent sessions, push build status from CI scripts running in wmux tabs, leave yourself notes between tasks.

</details>

<details>
<summary><strong>SSH remote workspace</strong></summary>

A new SSH tab spawns `C:\Windows\System32\OpenSSH\ssh.exe` through wmux's ConPTY pipeline. Because it's the real OpenSSH binary, you get:

- Key-based auth (uses `~/.ssh/id_*` defaults, or specify a path)
- `~/.ssh/config` aliases — the connect dialog auto-shows them
- TOFU host key verification (`~/.ssh/known_hosts`)
- Local port forwarding (`-L LOCAL:HOST:REMOTE` in dialog)
- ssh-agent support
- ProxyJump, etc. — anything ssh.exe supports

Open the dialog via Ctrl+K → "New SSH connection..." or the sidebar shell picker's "SSH remote..." item.

</details>

<details>
<summary><strong>Phone remote control (over Tailscale)</strong></summary>

Reply to your agent from your phone without being at your desk. Enable it in Settings → Remote (phone); wmux then runs a tiny HTTP server bound **only** to your Tailscale interface (the `100.64.0.0/10` CGNAT range), so it's unreachable from regular WiFi/LAN. Every request also needs a secret token (stored in `%APPDATA%\wmux\remote-token.txt` and embedded in the URL shown in Settings).

On the phone you get a mobile page that:
- lists every tab with its live agent-state dot (pushed from the desktop UI),
- shows the **rendered** terminal screen for a tab — output is run through a headless `vt100` emulator on the backend, so you see the actual screen grid instead of a raw escape-code stream,
- lets you type a reply (multi-line, sent as a bracketed paste so it lands intact) plus quick keys (↑ ↓ ⏎ esc ^C 1/2/3 y/n) — written straight into the real PTY on your machine.

Note: it's connectivity + reply only, not push — Tailscale can't wake a locked phone, so you check the page rather than getting buzzed. If the phone can't connect, allow inbound port `8473` through Windows Firewall.

</details>

<details>
<summary><strong>Embedded browser pane</strong></summary>

When a terminal prints `http://localhost:NNNN`, the URL becomes clickable (xterm.js web-links addon). Click → opens in a docked iframe pane on the right. Resizable via the splitter.

Backed by Windows WebView2 (same as the wmux UI). Works for any localhost preview; external sites that set `X-Frame-Options: DENY` (Google, GitHub) auto-open in your default OS browser instead.

</details>

<details>
<summary><strong>Cost tracker</strong></summary>

Scans all of `~/.claude/projects/**/*.jsonl`, parses every `assistant` event's `message.usage` field (input/output/cache_read/cache_creation tokens), aggregates by today / all-time / per-session.

The estimated $ figure uses Sonnet 4.6 pricing as baseline (`$3/Mtok in, $15/Mtok out, $3.75/Mtok cache write, $0.30/Mtok cache read`). Actual costs vary by model — treat as a ballpark.

</details>

## Architecture

```
┌─ React + TypeScript (Vite) ─────────────────────────────────────────┐
│  Sidebar          Terminal area (xterm.js)         Browser pane     │
│  ▣ Workspaces     ┌─────────┬─────────┐            (iframe)         │
│  ─ + New tab      │ Pane A  │ Pane B  │                              │
│  ● Tab 1   [4]    │ Claude  │ npm     │  CommandPalette (cmdk)       │
│  ● Tab 2          ├─────────┴─────────┤  MailboxPanel                │
│  ─ Cost: $0.13    │ Pane C            │  SettingsDialog              │
│  ─ wmux v0.1.0    └───────────────────┘  SshConnectDialog            │
└──────────────────────┬───────────────────────────────────────────────┘
                       │ Tauri IPC (invoke + Channel)
┌──────────────────────┴───────────────────────────────────────────────┐
│  Rust backend (Tauri 2)                                              │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────┐ │
│  │ PTY (conpty) │  │ Agent detect │  │ Persistence  │  │ Mailbox  │ │
│  │ 1 OS thread  │  │ tail JSONL   │  │ TOML+JSON    │  │ JSONL    │ │
│  │ + tokio task │  │ per tab cwd  │  │              │  │ files    │ │
│  │ per PTY      │  │ 500ms poll   │  │              │  │          │ │
│  └──────────────┘  └──────────────┘  └──────────────┘  └──────────┘ │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────┐ │
│  │ Cost scanner │  │ Git status   │  │ Tray icon    │  │ SSH      │ │
│  │ (Claude      │  │ (subprocess  │  │ + single-    │  │ (spawn   │ │
│  │  JSONL parse)│  │  no console  │  │  instance)   │  │ ssh.exe  │ │
│  │              │  │  flash)      │  │              │  │ via PTY) │ │
│  └──────────────┘  └──────────────┘  └──────────────┘  └──────────┘ │
└──────────────────────────────────────────────────────────────────────┘
```

Key design decisions documented in [`DECISIONS.md`](DECISIONS.md). Session log + roadmap detail in [`PROGRESS.md`](PROGRESS.md).

## Comparison vs alternatives

|                                | wmux | [cmux](https://github.com/manaflow-ai/cmux) | [cmux-windows](https://github.com/mkurman/cmux-windows) | Windows Terminal |
|--------------------------------|:----:|:-------------------------------------------:|:-------------------------------------------------------:|:----------------:|
| Multi-tab + workspaces         | ✅   | ✅                                          | ✅                                                      | ✅               |
| Nested pane splits             | ✅   | ✅                                          | ✅                                                      | ✅               |
| Right-click context menu       | ✅   | ✅                                          | ✅                                                      | partial          |
| **Agent state detection**      | ✅   | ✅                                          | ❌                                                      | ❌               |
| **Embedded browser pane**      | ✅   | ✅                                          | ❌                                                      | ❌               |
| **Cross-agent mailbox**        | ✅   | ❌                                          | ❌                                                      | ❌               |
| **Cost tracker (Claude)**      | ✅   | ❌                                          | ❌                                                      | ❌               |
| **Git branch + cwd auto-track**| ✅   | ✅                                          | ❌                                                      | ❌               |
| SSH remote                     | ✅   | ✅                                          | ❌                                                      | ✅               |
| Command logs viewer / replay   | ❌   | ❌                                          | ✅                                                      | ❌               |
| Session vault (snapshots)      | ❌   | ❌                                          | ✅                                                      | ❌               |
| Windows-native                  | ✅   | ❌ (macOS only)                              | ✅                                                      | ✅               |
| Installer size                  | 2.2 MB | n/a                                       | n/a                                                     | Store            |
| License                         | MIT  | GPL-3.0                                     | MIT                                                     | MIT              |

## Roadmap

### Shipped (v0.1.0)
- ✅ Multi-tab + workspaces
- ✅ True tree pane splits
- ✅ Right-click context menu
- ✅ Agent state detection (Claude Code, hybrid adapter)
- ✅ Embedded browser pane + localhost intercept
- ✅ Cross-agent mailbox + CLI helpers
- ✅ Cost tracker
- ✅ Live git branch + cwd auto-track
- ✅ SSH remote workspace (via OpenSSH client) + `known_hosts` quick-connect
- ✅ Phone remote control over Tailscale (live state + reply, vt100-rendered, token-gated)
- ✅ Move tab between workspaces (right-click)
- ✅ Persistence (tabs, workspaces, splits, settings)
- ✅ Tray icon + hide-to-tray
- ✅ Single-instance guard
- ✅ Command palette
- ✅ Settings UI + native folder picker for default cwd
- ✅ 8 terminal themes + live-apply font/scrollback (no restart) + `Ctrl +/-/0` font zoom

### Planned
- ⬜ Code signing (Azure Trusted Signing) — remove SmartScreen warning
- ⬜ Auto-updater (`tauri-plugin-updater` + GitHub Releases)
- ⬜ Generic PTY agent adapter (aider, Cursor CLI, Codex CLI — currently only Claude Code is detected reliably)
- ⬜ Listening ports detection in sidebar (`windows-rs` iphlpapi)
- ⬜ Scrollback persistence across restarts (LZ4-compressed per pane)
- ⬜ More precise `needs-input` detection (parse `tool_use` blocks in assistant messages)
- ⬜ Command logs viewer + replay
- ⬜ Custom user-defined themes (beyond the 8 built-ins)

### Known limitations
- 🟡 **No code signing** → SmartScreen warning on first install. Workaround: right-click installer → Properties → Unblock.
- 🟡 **Agent detection works for Claude Code only.** Other CLI agents fall back to generic (no detection — terminal still works, just no visual ring).
- 🟡 **Embedded browser** is iframe-based — works for localhost; external URLs (Google, etc.) that set `X-Frame-Options: DENY` open in default OS browser instead.
- 🟡 **Single-window app.** Tear-off panes / multi-window not supported.

## Development

### Project layout
```
wmux/
├── src/                              # React frontend
│   ├── components/
│   │   ├── terminal/                 # xterm.js wrapper + PaneTree
│   │   ├── sidebar/                  # workspaces + tab list + cost widget
│   │   ├── palette/                  # Ctrl+K command palette
│   │   ├── mailbox/                  # cross-agent channels UI
│   │   ├── cost/                     # cost tracker widget + modal
│   │   ├── settings/                 # settings dialog
│   │   ├── ssh/                      # SSH connect dialog
│   │   └── browser/                  # embedded iframe pane
│   ├── stores/                       # Zustand stores
│   ├── lib/                          # Tauri IPC wrapper, cwd detection, pane tree ops
│   └── styles.css                    # Tailwind v4 + dark theme
├── src-tauri/                        # Rust backend
│   └── src/
│       ├── pty.rs                    # conpty wrapper
│       ├── commands.rs               # PTY IPC handlers
│       ├── agent.rs                  # Claude Code JSONL detection
│       ├── mailbox.rs                # channels file persistence
│       ├── cost.rs                   # Claude usage parser
│       ├── ssh.rs                    # ssh.exe arg builder + ~/.ssh/config parser
│       ├── metadata.rs               # git status + home dir
│       ├── persistence.rs            # settings/state save/load
│       └── tray.rs                   # system tray icon
├── scripts/
│   ├── gen-icon.py                   # regenerate app icon from PIL script
│   └── gen-banner.py                 # regenerate README banner
├── assets/                            # banner.png + screenshots/
├── DECISIONS.md                       # locked design decisions
└── PROGRESS.md                        # session log + roadmap
```

### Build commands

```powershell
bun run dev              # Vite dev server only (no Tauri shell)
bun run tauri dev        # full app in dev mode (Tauri + Vite + Cargo)
bun run build            # frontend production build only
bun run tauri build      # full release installer
```

### Regenerate assets

```powershell
python scripts/gen-icon.py
bun x tauri icon src-tauri/icons/source.png
python scripts/gen-banner.py
```

## License

MIT — see [LICENSE](LICENSE).

## Acknowledgements

- [`manaflow-ai/cmux`](https://github.com/manaflow-ai/cmux) — original macOS implementation, design inspiration
- [`mkurman/cmux-windows`](https://github.com/mkurman/cmux-windows) — independent Windows port (command logs / session vault ideas)
- [Tauri](https://tauri.app) — desktop runtime
- [xterm.js](https://xtermjs.org) — terminal renderer
- [`conpty` crate](https://crates.io/crates/conpty) — Windows ConPTY wrapper that actually works in our setup
