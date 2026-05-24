# wmux

Windows-native multi-pane terminal app yang detect kapan AI coding agent (Claude Code first, others later) butuh attention. Inspired by [cmux](https://github.com/manaflow-ai/cmux) (macOS-only).

> Status: **pre-alpha**. M0+M1 (scaffold + single terminal) selesai. M2-M10 ongoing — see [PROGRESS.md](./PROGRESS.md) + [DECISIONS.md](./DECISIONS.md).

## Stack

- **Backend:** Rust + Tauri 2 + tokio + [conpty](https://crates.io/crates/conpty) (Windows ConPTY wrapper)
- **Frontend:** React 19 + TypeScript (strict-paranoid) + Vite 7 + Tailwind v4 + shadcn/ui
- **Terminal renderer:** [xterm.js v6](https://xtermjs.org/) + addons (fit, search, web-links, webgl)
- **State:** Zustand + TanStack Query

## Quick start

### Prereq

- Windows 10 1809+ (ConPTY required) — verified on Windows 11 26200
- Rust 1.95+ stable (`x86_64-pc-windows-msvc` target)
- MSVC Build Tools (VS 2022 Build Tools with **Desktop development with C++** workload)
- Node 18+ atau Bun 1.3+
- WebView2 Runtime (built into Windows 11, otherwise install from Microsoft)

### Run dev mode

```powershell
# from project root
bun install
bun run tauri dev
```

This:
1. Starts Vite dev server on `http://localhost:1420`
2. Compiles Rust backend (first build ~2-3 min, subsequent ~10s)
3. Opens wmux window — should show terminal with first available shell (cmd.exe → PowerShell → Git Bash → WSL)

### Build release installer

```powershell
bun run tauri build
```

Output: `src-tauri/target/release/bundle/nsis/wmux_0.1.0_x64-setup.exe`

## Project structure

```
wmux/
├── src/                    # React frontend
│   ├── components/
│   │   └── terminal/       # xterm.js wrapper
│   ├── lib/                # tauri IPC wrapper, utils
│   ├── App.tsx
│   ├── main.tsx
│   └── styles.css          # Tailwind v4 + theme
├── src-tauri/              # Rust backend
│   ├── src/
│   │   ├── lib.rs          # app entry, state, IPC handler registry
│   │   ├── pty.rs          # conpty wrapper (PtySession)
│   │   └── commands.rs     # Tauri command handlers
│   ├── Cargo.toml
│   └── tauri.conf.json
├── DECISIONS.md            # locked design decisions (source of truth)
├── PROGRESS.md             # session log + status
└── README.md
```

## Available IPC commands

| Command | Purpose |
|---------|---------|
| `spawn_pty(args, on_event: Channel)` | Spawn PTY, return tabId. Streams `output` and `exit` events via channel |
| `write_pty({ tab_id, data })` | Write bytes to PTY stdin (typed input) |
| `resize_pty({ tab_id, rows, cols })` | Resize PTY to match xterm dimensions |
| `kill_pty(tab_id)` | Kill PTY process and remove from state |
| `list_shells()` | Returns available shells (cmd, PS 5.1, PS 7 if installed, Git Bash, WSL) |

## License

MIT. See LICENSE (TODO).
