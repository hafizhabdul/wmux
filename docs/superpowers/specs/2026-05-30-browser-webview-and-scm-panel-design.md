# Design: Native browser pane + AI Source Control panel

Date: 2026-05-30
Status: Approved

## Problem

Two user-reported gaps in wmux (Tauri 2 + React workspace multiplexer):

1. **Browser pane can't open most URLs.** It works only for plain dev servers
   (e.g. a static server on `:3000`) and fails for Django ports and external
   sites. Root cause: `BrowserPane` renders an HTML `<iframe src={url}>`, and an
   iframe cannot embed any response carrying `X-Frame-Options: DENY/SAMEORIGIN`
   or CSP `frame-ancestors`. Django (the user's `veritrace` stack, with Caddy)
   sends `X-Frame-Options: DENY` by default — hence the failure. No iframe trick
   bypasses this header; it exists specifically to block embedding. The Tauri
   app's own CSP is `null`, so the app is not the blocker.

2. **No Source Control UI.** The user wants a VSCode-style Source Control panel
   (changes list, stage/unstage, commit, push/pull) with an **AI-generated
   commit message** button.

## Decisions (locked with user)

- Browser fix: **native embedded Tauri webview** overlaid on the pane region
  (a real browser engine, not subject to iframe embedding restrictions).
- Git scope: **Core SCM** — changes list (staged/unstaged with M/A/D/U/R
  status), stage/unstage (per-file + all), commit message box + Commit button,
  Push/Pull/Fetch + branch display. No diff viewer, no history graph, no
  multi-repo switcher, no branch-checkout UI (explicit YAGNI).
- Placement: **activity bar + panel** — a thin VSCode-style icon bar switching
  the left area between Tabs (existing sidebar) and Source Control.
- AI commit messages: generated from the staged diff via the **Claude Code CLI**
  (`claude -p`) running headless — reuses the user's existing Claude Code
  subscription, no separate API key.

## Feature 1 — Native embedded browser webview

### Backend — `src-tauri/src/browser.rs` (new)

A single child webview labeled `"browser"` is created over the main window via
Tauri 2's multi-webview API (`Window::add_child`). This API is behind the
`unstable` Cargo feature, so `tauri` in `Cargo.toml` gains `features = [...,
"unstable"]`. Webview state (the created `Webview` handle / a "created" flag) is
held in `AppState` (e.g. `browser: Arc<Mutex<Option<Webview>>>` or tracked via
`app.get_webview("browser")`).

Commands (all `Result<(), String>` unless noted):
- `browser_open(url, x, y, width, height)` — create the child webview if missing
  (positioned with `LogicalPosition`/`LogicalSize`), then navigate to `url`.
- `browser_navigate(url)` — navigate the existing webview.
- `browser_set_bounds(x, y, width, height)` — reposition + resize.
- `browser_show()` / `browser_hide()` — toggle visibility.
- `browser_close()` — destroy the webview.
- `browser_back()` / `browser_forward()` / `browser_reload()` — via
  `webview.eval("history.back()" | "history.forward()" | "location.reload()")`.

Bounds use logical (CSS) pixels relative to the window content area, matching the
frontend's `getBoundingClientRect()`. Tauri's `LogicalPosition`/`LogicalSize`
handle the device-pixel-ratio scaling.

Note: exact Tauri 2 API surface for embedding (`Window::add_child` signature,
how to obtain the underlying `Window` from the `WebviewWindow`, `unstable`
feature name) must be verified against the installed Tauri version during
implementation (use context7 / Tauri docs).

### Frontend — `BrowserPane.tsx` (rewrite)

- Renders an empty positioned `<div ref={hostRef}>` filling the pane instead of
  an `<iframe>`. The toolbar (back/forward/reload/URL bar/external/close) stays.
- A `ResizeObserver` on the host div plus a `window` resize listener measure
  `hostRef.getBoundingClientRect()` and call `browser_set_bounds`. On first
  open, call `browser_open` with the measured bounds + URL.
- URL bar submit → `browser_navigate`. Back/forward/reload → the eval commands.
- The typed-URL history stays in `browserStore` purely for the address-bar
  display and the back/forward enabled state; in-page link navigation is handled
  by the webview itself.
- On `close()` → `browser_hide()` (keep the webview alive to preserve session)
  or `browser_close()`. MVP: `browser_close()` on pane close.

### Overlay handling

A native webview always paints on top of the React DOM, so it would cover the
command palette and dialogs. New `useOverlayStore` (zustand) holds an integer
`openCount` with `inc()`/`dec()`. A `useOverlay(open: boolean)` hook
increments on mount/open and decrements on unmount/close. Each overlay wires it
in: CommandPalette, MailboxPanel, CostDetailModal, SettingsDialog,
SshConnectDialog, ShortcutsHelp.

`BrowserPane` subscribes to `useOverlayStore`. It calls `browser_show()` when
the pane is visible AND `openCount === 0`, and `browser_hide()` otherwise. This
keeps dialogs usable while the browser is open.

## Feature 2 — Source Control panel (Core SCM) with AI commit messages

### Backend — `src-tauri/src/git.rs` (new)

Reuses the `run_git` + `CREATE_NO_WINDOW` pattern already in `metadata.rs`.

- `git_status_full(cwd) -> Option<GitStatusFull>` where
  `GitStatusFull { repoRoot, branch, ahead, behind, files: [GitFile] }` and
  `GitFile { path, x, y, staged }` (x = index status, y = worktree status).
  Parses `git status --porcelain=v2 --branch`. The parser is a **pure function**
  `parse_porcelain_v2(&str) -> ...` → covered by Rust unit tests (rename `R`,
  untracked `?`, staged vs unstaged, ahead/behind from the `# branch.ab` line).
- `git_stage(cwd, paths)` → `git add -- <paths>`
- `git_unstage(cwd, paths)` → `git reset -q HEAD -- <paths>`
- `git_stage_all(cwd)` → `git add -A`
- `git_unstage_all(cwd)` → `git reset -q HEAD --`
- `git_commit(cwd, message) -> Result<(), String>` → `git commit -m <message>`
  (surfaces git's stderr on failure, e.g. nothing staged / hooks).
- `git_push(cwd)`, `git_pull(cwd)`, `git_fetch(cwd)` → return git output/err.
- `git_generate_commit_message(cwd) -> Result<String, String>` → runs
  `git diff --staged`; if empty, error "no staged changes". Otherwise invokes
  `claude -p "<prompt with the diff>"` headless (Windows `CREATE_NO_WINDOW`,
  timeout ~30s). Prompt asks for a concise conventional-commit-style message,
  subject line + optional body, no surrounding prose/markdown fences. Returns
  trimmed stdout. Errors if `claude` is not on PATH.

### Frontend

- **`ActivityBar.tsx` (new)** — a ~48px vertical bar on the far left with two
  icons: Tabs (`TerminalIcon`/`FolderTree`) and Source Control (`GitBranch`).
  Backed by `useActivityBarStore { activeView: 'tabs' | 'scm', setView }`.
- **`App.tsx`** — render `<ActivityBar />`, then the left area swaps between the
  existing `<Sidebar />` (Tabs view) and `<SourceControlPanel />` (SCM view)
  based on `activeView`.
- **`SourceControlPanel.tsx` (new)**:
  - Header: repo folder name + branch (`GitBranch` icon) + ahead/behind +
    Push / Pull / Fetch buttons + Refresh.
  - Commit area: a `<textarea>` for the message with a ✨ **AI** button
    (calls `git_generate_commit_message`, fills the textarea, spinner while
    pending, disabled when nothing staged) and a **Commit** button (disabled
    when message empty or nothing staged).
  - Changes list: grouped **Staged Changes** and **Changes**, each row showing a
    status badge (M/A/D/U/R/?) + path + hover stage/unstage action; group
    headers have stage-all / unstage-all actions.
  - Repo target = active pane's `cwd` via `activeUiId` → `tab.cwd`. If `cwd` is
    undefined or `git_status_full` returns `None` → "Not a git repository".
  - Data via react-query: `git_status_full` with a refetch interval (~2s) while
    the SCM view is active; query invalidated after every git mutation.
  - Errors surfaced as inline text within the panel (no global toast system
    exists).

### Registration / config

- New commands registered in `src-tauri/src/lib.rs` `invoke_handler!`.
- New modules `pub mod browser;` / `pub mod git;` in `lib.rs`.
- `AppState` extended with browser-webview state.
- TS bindings for all new commands added to `src/lib/tauri.ts`.
- `Cargo.toml`: `tauri` gains the `unstable` feature.

## Error handling

- All Rust commands return `Result<_, String>`; the message is git/claude stderr
  or a clear cause. Frontend shows inline error text and does not crash.
- Browser: if `browser_open` fails (e.g. unstable API mismatch), surface the
  error in the pane; the pane still renders its toolbar.
- AI commit: distinct, actionable messages for "claude not found", "no staged
  changes", and "timeout".

## Testing

No JS/React test harness exists in this repo (no test runner in `package.json`),
so:
- **Rust unit tests** for `parse_porcelain_v2` (pure function) covering modified,
  added, deleted, renamed, untracked, staged-vs-unstaged, and ahead/behind.
- **Manual verification** via `bun run tauri dev` with a checklist (in the
  implementation plan): open browser to a Django/localhost port and an external
  site; resize the pane; open command palette/dialogs over the browser; stage,
  unstage, AI-generate, commit, push on a real repo; non-repo cwd shows the
  empty state.

## Out of scope (YAGNI)

Diff viewer, commit history graph, multi-repo switcher, branch checkout/create
UI, stash, per-line staging. Not part of Core SCM.
