<div align="center">

<img src="assets/banner.png" alt="wmux banner" width="100%" />

# wmux

### Stop babysitting your AI agents. wmux tells you the moment they need you.

A Windows-native, multi-pane terminal for people who run **Claude Code** (and friends) all day. Run an agent in one pane, your dev server in another, a remote box over SSH in a third — wmux flips a colored dot the instant any agent finishes, stalls, or asks for permission. Alt-Tab away with confidence.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-v0.1.0-blue.svg)]()
[![Platform: Windows 10+](https://img.shields.io/badge/Platform-Windows%2010%2B-0078D6.svg)]()
[![Made with Tauri](https://img.shields.io/badge/Made%20with-Tauri%202-24C8DB.svg)](https://tauri.app)
[![Installer: 4.8 MB](https://img.shields.io/badge/installer-4.8%20MB-brightgreen.svg)]()

[Install](#install) · [Features](#features) · [Screenshots](#screenshots) · [Why wmux](#why-wmux) · [Architecture](#architecture)

<br />

<!-- The single most compelling visual. Capture per assets/screenshots/CAPTURE.md → "animated demo". -->
<img src="assets/screenshots/demo-agent-state.gif" alt="wmux agent state detection demo" width="90%" />

<sub>Agent dot flips 🔵 working → 🟢 done → 🟡 needs-you, live, while you work elsewhere.</sub>

</div>

---

## Why wmux

You know the dance. You fire off a prompt to your agent, Alt-Tab to Slack while it thinks, and 40 seconds later it's been sitting there waiting for a `y/n` permission the whole time. Or it finished two minutes ago and you didn't notice. You babysit the terminal because it can't tell you anything.

**wmux makes your terminal talk back.** It tails Claude Code's session log in real time and turns "what is the agent doing right now" into a glanceable colored dot — per pane, per tab, across every workspace. Plus everything you'd want from a modern terminal: nested splits, an embedded localhost browser, live cost tracking, SSH, and native Windows polish in a **4.8 MB installer** with no bundled Chromium.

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
- 💬 **AI Chat, bring your own key**: a T3-style chat overlay (`Ctrl+Shift+A`) for any OpenAI-compatible endpoint, including OpenRouter, OpenAI, Groq, DeepSeek, and local Ollama / LM Studio for uncensored models. Keys are stored in Windows Credential Manager.
- 🌲 **Worktree per agent + diff viewer**: spin up a git worktree on a new branch with an agent already running in it, then review its changes file by file.
- 🔌 **MCP server**: an opt-in localhost endpoint that lets Claude Code and other agents list tabs, read and type into terminals, use the mailbox, and open the browser pane.
- 🪟 **Native Windows polish** — tray icon, hide-to-tray, single-instance, folder pickers, NSIS installer. **4.8 MB installer**, ~8.7 MB binary. No bundled Chromium.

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

<details>
<summary>📸 <strong>Click to expand the gallery</strong> — real daily-driver sessions (workspace names, paths & a personal portfolio are blurred).</summary>

<br />

**Main view** — terminal with a live Claude Code session
![Main UI](assets/screenshots/01-main-ui.png)

**Command palette** — search every action (Ctrl+K)
![Command palette](assets/screenshots/02-command-palette.png)

**Nested splits** — many panes in one tab
![Splits](assets/screenshots/06-splits.png)

**Right-click pane menu** — copy / paste / split / clear / close
![Pane context menu](assets/screenshots/07-context-menu.png)

**Move a tab between workspaces**
![Move to workspace](assets/screenshots/08-move-to-workspace.png)

**Cost tracker** — Claude Code token usage live
![Cost tracker](assets/screenshots/05-cost-tracker.png)

**Settings & themes** — live-apply, 8 presets
![Settings and themes](assets/screenshots/03-settings-themes.png)

**Cross-agent mailbox**
![Mailbox](assets/screenshots/04-mailbox.png)

**Embedded browser** — localhost preview in a docked pane
![Browser pane](assets/screenshots/09-browser-pane.png)

**Phone remote over Tailscale** — every tab's live agent state on your phone, and reply straight into the real session

<p>
<img src="assets/screenshots/10-remote-phone.png" width="280" alt="Phone remote — tab list with live agent state" />
&nbsp;&nbsp;
<img src="assets/screenshots/11-remote-detail.png" width="280" alt="Phone remote — terminal view + reply box" />
</p>

</details>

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

Reply to your agent from your phone without being at your desk. It runs over [Tailscale](https://tailscale.com) — a free private mesh VPN — so your terminal is **never exposed to the public internet**.

**Setup (one-time):**
1. Install Tailscale on **this PC** ([tailscale.com/download](https://tailscale.com/download)) and sign in.
2. Install the **Tailscale app on your phone** and sign in to the **same account**.
3. In wmux: **Settings → Remote (phone)** → toggle **Enable remote access** → **Save**.
4. Copy the **Phone URL** shown there (it contains your machine's tailnet IP + a secret token) and open it in your phone's browser. On iOS, *Share → Add to Home Screen* gives it an app icon.

**How it works:** wmux runs a tiny HTTP server bound **only** to your Tailscale interface (the `100.64.0.0/10` range), so it's unreachable from regular WiFi/LAN. Every request also needs the secret token (auto-generated per machine, stored in `%APPDATA%\wmux\remote-token.txt`, embedded in the URL). The toggle is **off by default** — opt-in only.

On the phone you get a mobile page that:
- lists every tab with its live agent-state dot (pushed from the desktop UI),
- shows the **rendered** terminal screen for a tab — output runs through a headless `vt100` emulator on the backend, so you see the actual screen grid instead of a raw escape-code stream,
- lets you type a reply (multi-line, sent as a bracketed paste so it lands intact) plus quick keys (↑ ↓ ⏎ esc ^C 1/2/3 y/n) — written straight into the real PTY on your machine.

**Notes:**
- It's connectivity + reply, not push — Tailscale can't wake a locked phone, so you open the page to check rather than getting buzzed.
- No Tailscale interface → the server simply doesn't start and Settings shows "No Tailscale interface detected"; every other wmux feature still works.
- If the phone can't connect, allow inbound port `8473` through Windows Firewall.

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

Key design decisions are documented in [`DECISIONS.md`](DECISIONS.md).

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
| Installer size                  | 4.8 MB | n/a                                       | n/a                                                     | Store            |
| License                         | MIT  | GPL-3.0                                     | MIT                                                     | MIT              |

## Known limitations
- 🟡 **No code signing** → SmartScreen warning on first install. Workaround: right-click installer → Properties → Unblock.
- 🟡 **Agent detection works for Claude Code only.** Other CLI agents fall back to generic (no detection — terminal still works, just no visual ring).
- 🟡 **Embedded browser** is iframe-based — works for localhost; external URLs (Google, etc.) that set `X-Frame-Options: DENY` open in default OS browser instead.
- 🟡 **Single-window app.** Tear-off panes / multi-window not supported.

## License

MIT — see [LICENSE](LICENSE).

## Acknowledgements

- [`manaflow-ai/cmux`](https://github.com/manaflow-ai/cmux) — original macOS implementation, design inspiration
- [`mkurman/cmux-windows`](https://github.com/mkurman/cmux-windows) — independent Windows port (command logs / session vault ideas)
- [Tauri](https://tauri.app) — desktop runtime
- [xterm.js](https://xtermjs.org) — terminal renderer
- [`conpty` crate](https://crates.io/crates/conpty) — Windows ConPTY wrapper that actually works in our setup
