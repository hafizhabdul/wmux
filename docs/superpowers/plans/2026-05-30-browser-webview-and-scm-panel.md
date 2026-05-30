# Native Browser Webview + AI Source Control Panel — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. NOTE: this plan is being executed via the Workflow tool at the user's request.

**Goal:** Replace the iframe browser pane with a real embedded native webview (so any localhost port and external sites load), and add a VSCode-style Source Control panel with stage/unstage, commit, push/pull, and AI-generated commit messages via the Claude Code CLI.

**Architecture:** Tauri 2 backend gains two new modules — `git.rs` (shells out to `git`, parses `--porcelain=v2`, generates commit messages via `claude -p`) and `browser.rs` (creates a child webview over the main window via the `unstable` multiwebview API, positioned to match a React host div). Frontend gains an activity bar that switches the left area between the existing Tabs sidebar and a new Source Control panel, plus a rewritten `BrowserPane` that positions the native webview and hides it when overlays are open.

**Tech Stack:** Rust + Tauri 2 (`unstable` feature), React 19, Zustand, TanStack Query, Tailwind, lucide-react, react-resizable-panels.

**Environment:** Windows. Build/run with `bun run tauri dev`. Type-check frontend with `bun run build` (runs `tsc`). Check Rust with `cargo check` (run from `src-tauri/`).

**Conventions to follow (already in repo):**
- Rust commands return `Result<T, String>` or `Option<T>`; use `#[serde(rename_all = "camelCase")]` on structs crossing IPC.
- Spawn git/CLI subprocesses with `CREATE_NO_WINDOW` on Windows (see `metadata.rs`) to avoid console flashes.
- TS IPC wrappers live in `src/lib/tauri.ts`.
- Zustand stores in `src/stores/`, components in `src/components/<area>/`.
- Commit message trailer: `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## File Structure

**Create:**
- `src-tauri/src/git.rs` — git status parsing + stage/unstage/commit/push/pull + AI message
- `src-tauri/src/browser.rs` — embedded native webview lifecycle commands
- `src/stores/activityBarStore.ts` — which left view is active (`tabs` | `scm`)
- `src/stores/overlayStore.ts` — count of open modal overlays (to hide the native webview)
- `src/hooks/useOverlay.ts` — register/unregister an open overlay
- `src/components/sidebar/ActivityBar.tsx` — thin icon bar (Tabs / Source Control)
- `src/components/scm/SourceControlPanel.tsx` — the git panel

**Modify:**
- `src-tauri/Cargo.toml` — add `unstable` to tauri features
- `src-tauri/src/lib.rs` — `pub mod git; pub mod browser;`, extend `AppState`, register commands
- `src/lib/tauri.ts` — TS bindings for all new commands
- `src/App.tsx` — render `ActivityBar` + swap Sidebar/SCM; measure & drive the browser webview; wire overlays
- `src/components/browser/BrowserPane.tsx` — rewrite to host the native webview
- `src/components/palette/CommandPalette.tsx`, `mailbox/MailboxPanel.tsx`, `cost/CostWidget.tsx` (CostDetailModal), `settings/SettingsDialog.tsx`, `ssh/SshConnectDialog.tsx`, `help/ShortcutsHelp.tsx` — call `useOverlay(open)`

---

## PHASE 1 — Git backend

### Task 1: `git.rs` module with porcelain-v2 parser (TDD) + git commands

**Files:**
- Create: `src-tauri/src/git.rs`

The parser is the only unit-testable unit; write it test-first. The command wrappers are thin shells verified manually later.

- [ ] **Step 1: Create `git.rs` with types, the parser, and failing tests**

Create `src-tauri/src/git.rs` with exactly this content:

```rust
use serde::Serialize;
use std::time::Duration;
use tokio::process::Command;
use tokio::time::timeout;

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const GIT_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    pub path: String,
    pub orig_path: Option<String>,
    /// Index (staged) status char: ".", "M", "A", "D", "R", "C", "?".
    pub x: String,
    /// Worktree (unstaged) status char: ".", "M", "D", "?".
    pub y: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedStatus {
    pub branch: String,
    pub ahead: i32,
    pub behind: i32,
    pub files: Vec<GitFile>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusFull {
    pub repo_root: String,
    pub branch: String,
    pub ahead: i32,
    pub behind: i32,
    pub files: Vec<GitFile>,
}

/// Pure parser for `git status --porcelain=v2 --branch` output.
pub fn parse_porcelain_v2(out: &str) -> ParsedStatus {
    let mut branch = String::new();
    let (mut ahead, mut behind) = (0, 0);
    let mut files: Vec<GitFile> = Vec::new();

    for line in out.lines() {
        if let Some(rest) = line.strip_prefix("# branch.head ") {
            branch = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            // format: "+<ahead> -<behind>"
            for tok in rest.split_whitespace() {
                if let Some(n) = tok.strip_prefix('+') {
                    ahead = n.parse().unwrap_or(0);
                } else if let Some(n) = tok.strip_prefix('-') {
                    behind = n.parse().unwrap_or(0);
                }
            }
        } else if let Some(rest) = line.strip_prefix("1 ") {
            // ordinary: "<XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>"
            let mut it = rest.splitn(8, ' ');
            let xy = it.next().unwrap_or("..");
            let path = it.nth(6).unwrap_or("").to_string();
            files.push(make_file(xy, path, None));
        } else if let Some(rest) = line.strip_prefix("2 ") {
            // rename/copy: "<XY> <sub> <mH> <mI> <mW> <hH> <hI> <Xscore> <path>\t<origPath>"
            let mut it = rest.splitn(9, ' ');
            let xy = it.next().unwrap_or("..");
            let paths = it.nth(7).unwrap_or("");
            let (path, orig) = match paths.split_once('\t') {
                Some((p, o)) => (p.to_string(), Some(o.to_string())),
                None => (paths.to_string(), None),
            };
            files.push(make_file(xy, path, orig));
        } else if let Some(rest) = line.strip_prefix("u ") {
            // unmerged: "<XY> <sub> ... <path>" — treat as both-modified conflict
            let path = rest.rsplit(' ').next().unwrap_or("").to_string();
            files.push(GitFile { path, orig_path: None, x: "U".into(), y: "U".into() });
        } else if let Some(rest) = line.strip_prefix("? ") {
            files.push(GitFile {
                path: rest.to_string(),
                orig_path: None,
                x: "?".into(),
                y: "?".into(),
            });
        }
        // "! " ignored entries are skipped.
    }

    ParsedStatus { branch, ahead, behind, files }
}

fn make_file(xy: &str, path: String, orig_path: Option<String>) -> GitFile {
    let mut chars = xy.chars();
    let x = chars.next().unwrap_or('.').to_string();
    let y = chars.next().unwrap_or('.').to_string();
    GitFile { path, orig_path, x, y }
}

fn base_cmd(cwd: &str) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Run git, return Ok(stdout) on success, Err(stderr/exit info) on failure.
async fn run_git(cwd: &str, args: &[&str]) -> Result<String, String> {
    let mut cmd = base_cmd(cwd);
    cmd.args(args);
    let out = timeout(GIT_TIMEOUT, cmd.output())
        .await
        .map_err(|_| "git timed out".to_string())?
        .map_err(|e| format!("failed to launch git: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() { "git command failed".into() } else { err });
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

#[tauri::command]
pub async fn git_status_full(cwd: String) -> Option<GitStatusFull> {
    let repo_root = run_git(&cwd, &["rev-parse", "--show-toplevel"]).await.ok()?;
    let repo_root = repo_root.trim().to_string();
    if repo_root.is_empty() {
        return None;
    }
    let out = run_git(&cwd, &["status", "--porcelain=v2", "--branch"]).await.ok()?;
    let p = parse_porcelain_v2(&out);
    Some(GitStatusFull {
        repo_root,
        branch: p.branch,
        ahead: p.ahead,
        behind: p.behind,
        files: p.files,
    })
}

#[tauri::command]
pub async fn git_stage(cwd: String, paths: Vec<String>) -> Result<(), String> {
    let mut args: Vec<&str> = vec!["add", "--"];
    for p in &paths {
        args.push(p);
    }
    run_git(&cwd, &args).await.map(|_| ())
}

#[tauri::command]
pub async fn git_unstage(cwd: String, paths: Vec<String>) -> Result<(), String> {
    let mut args: Vec<&str> = vec!["reset", "-q", "HEAD", "--"];
    for p in &paths {
        args.push(p);
    }
    run_git(&cwd, &args).await.map(|_| ())
}

#[tauri::command]
pub async fn git_stage_all(cwd: String) -> Result<(), String> {
    run_git(&cwd, &["add", "-A"]).await.map(|_| ())
}

#[tauri::command]
pub async fn git_unstage_all(cwd: String) -> Result<(), String> {
    run_git(&cwd, &["reset", "-q", "HEAD", "--"]).await.map(|_| ())
}

#[tauri::command]
pub async fn git_commit(cwd: String, message: String) -> Result<(), String> {
    if message.trim().is_empty() {
        return Err("Commit message is empty".into());
    }
    run_git(&cwd, &["commit", "-m", &message]).await.map(|_| ())
}

#[tauri::command]
pub async fn git_push(cwd: String) -> Result<String, String> {
    run_git(&cwd, &["push"]).await
}

#[tauri::command]
pub async fn git_pull(cwd: String) -> Result<String, String> {
    run_git(&cwd, &["pull"]).await
}

#[tauri::command]
pub async fn git_fetch(cwd: String) -> Result<String, String> {
    run_git(&cwd, &["fetch"]).await
}

/// Generate a commit message from the staged diff via the Claude Code CLI.
/// The short prompt goes via -p; the (large) diff is piped on stdin.
#[tauri::command]
pub async fn git_generate_commit_message(cwd: String) -> Result<String, String> {
    use std::process::Stdio;
    use tokio::io::AsyncWriteExt;

    let diff = run_git(&cwd, &["diff", "--staged"]).await?;
    if diff.trim().is_empty() {
        return Err("No staged changes to summarize".into());
    }
    // Keep stdin bounded.
    let diff = if diff.len() > 16000 {
        format!("{}\n...[diff truncated]", &diff[..16000])
    } else {
        diff
    };

    let prompt = "You are writing a git commit message. Read the staged diff provided on stdin and \
output ONLY a commit message: a concise imperative subject line under 72 chars using \
conventional-commit style (feat:, fix:, refactor:, docs:, chore:), optionally followed by a blank \
line and a short body. No markdown fences, no preamble, no quotes.";

    // On Windows the CLI may be installed as claude.cmd; try candidates in order.
    #[cfg(windows)]
    let candidates: &[&str] = &["claude.cmd", "claude.exe", "claude"];
    #[cfg(not(windows))]
    let candidates: &[&str] = &["claude"];

    let mut last_err = String::from("Claude Code CLI not found on PATH");
    for prog in candidates {
        let mut cmd = Command::new(prog);
        cmd.arg("-p")
            .arg(prompt)
            .current_dir(&cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                last_err = format!("could not launch {prog}: {e}");
                continue;
            }
        };
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(diff.as_bytes()).await;
            drop(stdin);
        }
        let out = timeout(Duration::from_secs(60), child.wait_with_output())
            .await
            .map_err(|_| "claude timed out".to_string())?
            .map_err(|e| format!("claude failed: {e}"))?;
        if !out.status.success() {
            return Err(format!(
                "claude exited with error: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        let msg = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if msg.is_empty() {
            return Err("claude returned an empty message".into());
        }
        return Ok(msg);
    }
    Err(format!(
        "{last_err}. Install the Claude Code CLI and ensure `claude` is on PATH."
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_branch_and_ahead_behind() {
        let out = "# branch.oid abc123\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +2 -3\n";
        let p = parse_porcelain_v2(out);
        assert_eq!(p.branch, "main");
        assert_eq!(p.ahead, 2);
        assert_eq!(p.behind, 3);
        assert!(p.files.is_empty());
    }

    #[test]
    fn parses_modified_staged_and_unstaged() {
        // "1 MM ..." → staged modified + worktree modified
        let out = "# branch.head main\n1 MM N... 100644 100644 100644 hH hI src/app.ts\n";
        let p = parse_porcelain_v2(out);
        assert_eq!(p.files.len(), 1);
        let f = &p.files[0];
        assert_eq!(f.path, "src/app.ts");
        assert_eq!(f.x, "M");
        assert_eq!(f.y, "M");
    }

    #[test]
    fn parses_staged_only_and_unstaged_only() {
        let out = "# branch.head main\n1 M. N... 1 1 1 h h staged.ts\n1 .M N... 1 1 1 h h unstaged.ts\n";
        let p = parse_porcelain_v2(out);
        assert_eq!(p.files[0].x, "M");
        assert_eq!(p.files[0].y, ".");
        assert_eq!(p.files[1].x, ".");
        assert_eq!(p.files[1].y, "M");
    }

    #[test]
    fn parses_added_and_deleted() {
        let out = "# branch.head main\n1 A. N... 1 1 1 h h new.ts\n1 .D N... 1 1 1 h h gone.ts\n";
        let p = parse_porcelain_v2(out);
        assert_eq!(p.files[0].x, "A");
        assert_eq!(p.files[1].y, "D");
    }

    #[test]
    fn parses_untracked() {
        let out = "# branch.head main\n? notes.txt\n";
        let p = parse_porcelain_v2(out);
        assert_eq!(p.files[0].path, "notes.txt");
        assert_eq!(p.files[0].x, "?");
        assert_eq!(p.files[0].y, "?");
    }

    #[test]
    fn parses_rename_with_orig_path() {
        // type 2: rename, paths are "<new>\t<old>"
        let out = "# branch.head main\n2 R. N... 1 1 1 h h R100 new/name.ts\told/name.ts\n";
        let p = parse_porcelain_v2(out);
        assert_eq!(p.files[0].path, "new/name.ts");
        assert_eq!(p.files[0].orig_path.as_deref(), Some("old/name.ts"));
        assert_eq!(p.files[0].x, "R");
    }

    #[test]
    fn parses_path_with_spaces() {
        let out = "# branch.head main\n1 .M N... 1 1 1 h h dir with space/file.ts\n";
        let p = parse_porcelain_v2(out);
        assert_eq!(p.files[0].path, "dir with space/file.ts");
    }

    #[test]
    fn detached_head_reports_branch_token() {
        let out = "# branch.head (detached)\n";
        let p = parse_porcelain_v2(out);
        assert_eq!(p.branch, "(detached)");
    }
}
```

- [ ] **Step 2: Run the parser tests and confirm they fail to compile (module not wired)**

The module isn't declared in `lib.rs` yet, so `cargo test` won't see it. Temporarily, run only this file's tests after Step 3 wiring. For now run:

Run (from `src-tauri/`): `cargo test git:: 2>&1 | head -40`
Expected: compile error / no tests found (module not declared). This is expected before Task 2.

- [ ] **Step 3: Declare the module so tests compile (partial of Task 2, needed to run tests)**

In `src-tauri/src/lib.rs`, add to the `pub mod` block near the top (after `pub mod cost;`):

```rust
pub mod browser;
pub mod git;
```

(`browser` is created in Phase 3; declaring it now will fail until the file exists. So in THIS step add only `pub mod git;`. Add `pub mod browser;` in Task 6.)

- [ ] **Step 4: Run the parser tests — they must pass**

Run (from `src-tauri/`): `cargo test git:: 2>&1 | tail -25`
Expected: all 9 `git::tests::*` tests pass.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/git.rs src-tauri/src/lib.rs
git commit -m "feat(git): porcelain-v2 parser + git command backend"
```

---

### Task 2: Register git commands + TS bindings

**Files:**
- Modify: `src-tauri/src/lib.rs`
- Modify: `src/lib/tauri.ts`

- [ ] **Step 1: Register the git commands in the invoke handler**

In `src-tauri/src/lib.rs`, inside `tauri::generate_handler![ ... ]`, add after `metadata::get_home_dir,`:

```rust
            git::git_status_full,
            git::git_stage,
            git::git_unstage,
            git::git_stage_all,
            git::git_unstage_all,
            git::git_commit,
            git::git_push,
            git::git_pull,
            git::git_fetch,
            git::git_generate_commit_message,
```

- [ ] **Step 2: Add TS bindings**

Append to `src/lib/tauri.ts`:

```ts
// ---- Source Control (git) ----

export interface GitFile {
  path: string;
  origPath: string | null;
  /** Index (staged) status: ".", "M", "A", "D", "R", "C", "?". */
  x: string;
  /** Worktree (unstaged) status: ".", "M", "D", "?". */
  y: string;
}

export interface GitStatusFull {
  repoRoot: string;
  branch: string;
  ahead: number;
  behind: number;
  files: GitFile[];
}

export async function gitStatusFull(cwd: string): Promise<GitStatusFull | null> {
  return invoke<GitStatusFull | null>("git_status_full", { cwd });
}

export async function gitStage(cwd: string, paths: string[]): Promise<void> {
  return invoke<void>("git_stage", { cwd, paths });
}

export async function gitUnstage(cwd: string, paths: string[]): Promise<void> {
  return invoke<void>("git_unstage", { cwd, paths });
}

export async function gitStageAll(cwd: string): Promise<void> {
  return invoke<void>("git_stage_all", { cwd });
}

export async function gitUnstageAll(cwd: string): Promise<void> {
  return invoke<void>("git_unstage_all", { cwd });
}

export async function gitCommit(cwd: string, message: string): Promise<void> {
  return invoke<void>("git_commit", { cwd, message });
}

export async function gitPush(cwd: string): Promise<string> {
  return invoke<string>("git_push", { cwd });
}

export async function gitPull(cwd: string): Promise<string> {
  return invoke<string>("git_pull", { cwd });
}

export async function gitFetch(cwd: string): Promise<string> {
  return invoke<string>("git_fetch", { cwd });
}

export async function gitGenerateCommitMessage(cwd: string): Promise<string> {
  return invoke<string>("git_generate_commit_message", { cwd });
}
```

- [ ] **Step 3: Verify Rust compiles**

Run (from `src-tauri/`): `cargo check 2>&1 | tail -20`
Expected: compiles (warnings ok). `git_generate_commit_message` unused-import warnings are fine.

- [ ] **Step 4: Commit**

```bash
git add src-tauri/src/lib.rs src/lib/tauri.ts
git commit -m "feat(git): register commands + add TS bindings"
```

---

## PHASE 2 — Source Control frontend

### Task 3: Activity bar store + component, wire into App

**Files:**
- Create: `src/stores/activityBarStore.ts`
- Create: `src/components/sidebar/ActivityBar.tsx`
- Modify: `src/App.tsx`

- [ ] **Step 1: Create the activity bar store**

Create `src/stores/activityBarStore.ts`:

```ts
import { create } from "zustand";

export type ActivityView = "tabs" | "scm";

interface ActivityBarStore {
  activeView: ActivityView;
  setView: (v: ActivityView) => void;
}

export const useActivityBarStore = create<ActivityBarStore>((set) => ({
  activeView: "tabs",
  setView: (v) => set({ activeView: v }),
}));
```

- [ ] **Step 2: Create the ActivityBar component**

Create `src/components/sidebar/ActivityBar.tsx`:

```tsx
import { PanelLeft, GitBranch } from "lucide-react";
import { useActivityBarStore, type ActivityView } from "@/stores/activityBarStore";
import { cn } from "@/lib/utils";

const ITEMS: { view: ActivityView; icon: typeof PanelLeft; label: string }[] = [
  { view: "tabs", icon: PanelLeft, label: "Tabs" },
  { view: "scm", icon: GitBranch, label: "Source Control" },
];

export function ActivityBar() {
  const activeView = useActivityBarStore((s) => s.activeView);
  const setView = useActivityBarStore((s) => s.setView);

  return (
    <nav className="flex h-full w-12 shrink-0 flex-col items-center gap-1 border-r border-border bg-card/60 py-2">
      {ITEMS.map(({ view, icon: Icon, label }) => {
        const active = activeView === view;
        return (
          <button
            key={view}
            type="button"
            onClick={() => setView(view)}
            title={label}
            aria-label={label}
            aria-pressed={active}
            className={cn(
              "relative flex size-10 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground",
              active && "text-foreground",
            )}
          >
            {active && (
              <span className="absolute left-0 top-1/2 h-6 w-0.5 -translate-y-1/2 rounded-r bg-primary" />
            )}
            <Icon className="size-5" />
          </button>
        );
      })}
    </nav>
  );
}
```

- [ ] **Step 3: Wire ActivityBar + view switch into App.tsx**

In `src/App.tsx`:

Add imports near the other component imports:
```tsx
import { ActivityBar } from "@/components/sidebar/ActivityBar";
import { SourceControlPanel } from "@/components/scm/SourceControlPanel";
import { useActivityBarStore } from "@/stores/activityBarStore";
```

Inside the component body (with the other store hooks), add:
```tsx
  const activeView = useActivityBarStore((s) => s.activeView);
```

Replace the `<Sidebar />` line in the returned JSX with:
```tsx
      <ActivityBar />
      {activeView === "tabs" ? <Sidebar /> : <SourceControlPanel />}
```

NOTE: `SourceControlPanel` is created in Task 4. This step will not type-check until Task 4 is done — implement Task 4 immediately after, then run the check in Task 4 Step 4. (If executing strictly sequentially, you may temporarily stub `SourceControlPanel` as `export function SourceControlPanel() { return null; }`.)

- [ ] **Step 4: Commit**

```bash
git add src/stores/activityBarStore.ts src/components/sidebar/ActivityBar.tsx src/App.tsx
git commit -m "feat(scm): activity bar to switch Tabs/Source Control views"
```

---

### Task 4: SourceControlPanel component

**Files:**
- Create: `src/components/scm/SourceControlPanel.tsx`

- [ ] **Step 1: Create the panel**

Create `src/components/scm/SourceControlPanel.tsx`:

```tsx
import { useState } from "react";
import {
  GitBranch,
  RefreshCw,
  ArrowUp,
  ArrowDown,
  Check,
  Plus,
  Minus,
  Sparkles,
  Loader2,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTerminalStore } from "@/stores/terminalStore";
import {
  gitStatusFull,
  gitStage,
  gitUnstage,
  gitStageAll,
  gitUnstageAll,
  gitCommit,
  gitPush,
  gitPull,
  gitFetch,
  gitGenerateCommitMessage,
  type GitFile,
} from "@/lib/tauri";
import { cn } from "@/lib/utils";

/** Files whose index (staged) side has a change. */
const isStaged = (f: GitFile) => f.x !== "." && f.x !== "?";
/** Files whose worktree (unstaged) side has a change (incl. untracked). */
const isUnstaged = (f: GitFile) => f.y !== ".";

function statusLabel(c: string): string {
  switch (c) {
    case "M": return "M";
    case "A": return "A";
    case "D": return "D";
    case "R": return "R";
    case "C": return "C";
    case "U": return "U";
    case "?": return "U";
    default: return c;
  }
}

function statusColor(c: string): string {
  switch (c) {
    case "M": return "text-amber-400";
    case "A": case "?": return "text-emerald-400";
    case "D": return "text-red-400";
    case "R": case "C": return "text-sky-400";
    case "U": return "text-orange-400";
    default: return "text-muted-foreground";
  }
}

function baseName(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}
function dirName(p: string): string {
  const i = p.replace(/\\/g, "/").lastIndexOf("/");
  return i >= 0 ? p.slice(0, i) : "";
}

export function SourceControlPanel() {
  const activeUiId = useTerminalStore((s) => s.activeUiId);
  const tabs = useTerminalStore((s) => s.tabs);
  const cwd = tabs.find((t) => t.uiId === activeUiId)?.cwd;

  const qc = useQueryClient();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: status, isFetching } = useQuery({
    queryKey: ["git-status", cwd],
    queryFn: () => (cwd ? gitStatusFull(cwd) : Promise.resolve(null)),
    enabled: !!cwd,
    refetchInterval: 2500,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["git-status", cwd] });

  const run = async (fn: () => Promise<unknown>) => {
    if (!cwd) return;
    setError(null);
    setBusy(true);
    try {
      await fn();
      await invalidate();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const onCommit = async () => {
    if (!cwd || !message.trim()) return;
    setError(null);
    setBusy(true);
    try {
      await gitCommit(cwd, message);
      setMessage("");
      await invalidate();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const onGenerate = async () => {
    if (!cwd) return;
    setError(null);
    setAiBusy(true);
    try {
      const msg = await gitGenerateCommitMessage(cwd);
      setMessage(msg);
    } catch (e) {
      setError(String(e));
    } finally {
      setAiBusy(false);
    }
  };

  if (!cwd) {
    return (
      <aside className="flex h-full w-72 flex-col border-r border-border bg-card/40 select-none">
        <Header />
        <div className="flex flex-1 items-center justify-center px-4 text-center font-mono text-xs text-muted-foreground">
          Open a terminal in a folder to use Source Control.
        </div>
      </aside>
    );
  }

  if (status === null || status === undefined) {
    return (
      <aside className="flex h-full w-72 flex-col border-r border-border bg-card/40 select-none">
        <Header />
        <div className="flex flex-1 items-center justify-center px-4 text-center font-mono text-xs text-muted-foreground">
          {isFetching ? "Loading…" : "Not a git repository."}
        </div>
      </aside>
    );
  }

  const files = status.files;
  const staged = files.filter(isStaged);
  const unstaged = files.filter(isUnstaged);
  const hasStaged = staged.length > 0;

  const repoName = baseName(status.repoRoot);

  return (
    <aside className="flex h-full w-72 flex-col border-r border-border bg-card/40 select-none">
      <Header />

      {/* Repo + branch */}
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <GitBranch className="size-3.5 shrink-0 text-primary/80" />
        <span className="truncate font-mono text-xs text-foreground" title={status.repoRoot}>
          {repoName}
        </span>
        <span className="ml-auto flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
          {status.branch}
          {status.behind > 0 && (
            <span className="flex items-center"><ArrowDown className="size-3" />{status.behind}</span>
          )}
          {status.ahead > 0 && (
            <span className="flex items-center"><ArrowUp className="size-3" />{status.ahead}</span>
          )}
        </span>
      </div>

      {/* Sync actions */}
      <div className="flex items-center gap-1 border-b border-border px-2 py-1">
        <ToolbarBtn title="Pull" onClick={() => run(() => gitPull(cwd))} disabled={busy}>
          <ArrowDown className="size-3.5" />
        </ToolbarBtn>
        <ToolbarBtn title="Push" onClick={() => run(() => gitPush(cwd))} disabled={busy}>
          <ArrowUp className="size-3.5" />
        </ToolbarBtn>
        <ToolbarBtn title="Fetch" onClick={() => run(() => gitFetch(cwd))} disabled={busy}>
          <RefreshCw className="size-3.5" />
        </ToolbarBtn>
        <ToolbarBtn title="Refresh" onClick={() => invalidate()} disabled={busy}>
          <RefreshCw className={cn("size-3.5", isFetching && "animate-spin")} />
        </ToolbarBtn>
      </div>

      {/* Commit message + actions */}
      <div className="border-b border-border p-2">
        <div className="relative">
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={`Message (commit on "${status.branch}")`}
            rows={3}
            className="w-full resize-none rounded border border-border bg-background px-2 py-1.5 pr-8 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/50 focus:border-primary/50"
          />
          <button
            type="button"
            onClick={onGenerate}
            disabled={aiBusy || !hasStaged}
            title={hasStaged ? "Generate commit message with AI" : "Stage changes first"}
            className="absolute right-1.5 top-1.5 rounded p-1 text-muted-foreground hover:bg-accent hover:text-primary disabled:opacity-30"
          >
            {aiBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
          </button>
        </div>
        <button
          type="button"
          onClick={onCommit}
          disabled={busy || !message.trim() || !hasStaged}
          className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded bg-primary/90 px-2 py-1.5 font-mono text-xs text-primary-foreground transition-colors hover:bg-primary disabled:opacity-40"
        >
          <Check className="size-3.5" />
          Commit
        </button>
        {error && (
          <p className="mt-1.5 max-h-20 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] text-destructive">
            {error}
          </p>
        )}
      </div>

      {/* Changes list */}
      <div className="flex-1 overflow-y-auto">
        {staged.length > 0 && (
          <FileGroup
            title="Staged Changes"
            count={staged.length}
            action={{ icon: Minus, title: "Unstage all", onClick: () => run(() => gitUnstageAll(cwd)) }}
            files={staged}
            side="staged"
            onAct={(p) => run(() => gitUnstage(cwd, [p]))}
            actIcon={Minus}
            actTitle="Unstage"
          />
        )}
        {unstaged.length > 0 && (
          <FileGroup
            title="Changes"
            count={unstaged.length}
            action={{ icon: Plus, title: "Stage all", onClick: () => run(() => gitStageAll(cwd)) }}
            files={unstaged}
            side="unstaged"
            onAct={(p) => run(() => gitStage(cwd, [p]))}
            actIcon={Plus}
            actTitle="Stage"
          />
        )}
        {files.length === 0 && (
          <p className="px-3 py-6 text-center font-mono text-xs text-muted-foreground">
            No changes.
          </p>
        )}
      </div>
    </aside>
  );
}

function Header() {
  return (
    <div className="flex items-center gap-1.5 border-b border-border px-3 py-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60">
      <GitBranch className="size-3" />
      Source Control
    </div>
  );
}

function ToolbarBtn({
  children, title, onClick, disabled,
}: { children: React.ReactNode; title: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function FileGroup({
  title, count, action, files, side, onAct, actIcon: ActIcon, actTitle,
}: {
  title: string;
  count: number;
  action: { icon: typeof Plus; title: string; onClick: () => void };
  files: GitFile[];
  side: "staged" | "unstaged";
  onAct: (path: string) => void;
  actIcon: typeof Plus;
  actTitle: string;
}) {
  return (
    <div>
      <div className="group flex items-center gap-1 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/60">
        <span>{title}</span>
        <span className="rounded bg-muted px-1 text-[9px] text-muted-foreground">{count}</span>
        <button
          type="button"
          title={action.title}
          aria-label={action.title}
          onClick={action.onClick}
          className="ml-auto rounded p-0.5 opacity-0 transition-opacity hover:bg-accent group-hover:opacity-100"
        >
          <action.icon className="size-3.5" />
        </button>
      </div>
      <ul>
        {files.map((f) => {
          const code = side === "staged" ? f.x : f.y;
          return (
            <li
              key={`${side}-${f.path}`}
              className="group flex items-center gap-2 px-3 py-1 font-mono text-xs hover:bg-accent/40"
            >
              <span className="truncate text-foreground" title={f.path}>
                {baseName(f.path)}
              </span>
              <span className="truncate text-[10px] text-muted-foreground/60">{dirName(f.path)}</span>
              <span className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  title={actTitle}
                  aria-label={`${actTitle} ${f.path}`}
                  onClick={() => onAct(f.path)}
                  className="rounded p-0.5 opacity-0 hover:bg-accent group-hover:opacity-100"
                >
                  <ActIcon className="size-3.5" />
                </button>
                <span className={cn("w-3 text-center font-semibold", statusColor(code))}>
                  {statusLabel(code)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
```

- [ ] **Step 2: Type-check the frontend**

Run: `bun run build 2>&1 | tail -25`
Expected: `tsc` passes (no type errors). Vite build completes.

- [ ] **Step 3: Manual smoke (run the app)**

Run: `bun run tauri dev` (let it build; this is slow the first time).
Verify: click the Source Control icon in the activity bar → panel shows the repo + branch for the active terminal's folder; editing a file shows it under "Changes"; stage moves it to "Staged Changes"; commit clears it; the ✨ button fills the message (with `claude` installed).
Note: capture any errors shown in the panel's red error text.

- [ ] **Step 4: Commit**

```bash
git add src/components/scm/SourceControlPanel.tsx
git commit -m "feat(scm): Source Control panel with stage/commit/push + AI message"
```

---

## PHASE 3 — Browser backend (native webview)

### Task 5: Cargo `unstable` feature + `browser.rs` + AppState + registration + TS bindings

**Files:**
- Modify: `src-tauri/Cargo.toml`
- Create: `src-tauri/src/browser.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src/lib/tauri.ts`

> **IMPORTANT — API verification:** The embedded multiwebview API (`Window::add_child`, `Webview::set_position`/`set_size`/`navigate`/`eval`/`show`/`hide`/`close`) is behind the `unstable` feature and its exact signatures can vary by Tauri 2 minor version. After writing the code, run `cargo check` and fix any signature mismatches against the installed version (consult context7 `/tauri-apps/tauri` or `cargo doc`). The shapes below are the expected ones for Tauri 2.x.

- [ ] **Step 1: Add the `unstable` feature**

In `src-tauri/Cargo.toml`, change the tauri line:
```toml
tauri = { version = "2", features = ["tray-icon", "image-png", "devtools", "unstable"] }
```

- [ ] **Step 2: Create `browser.rs`**

Create `src-tauri/src/browser.rs`:

```rust
use crate::AppState;
use tauri::{AppHandle, Manager, State};
use tauri::{LogicalPosition, LogicalSize, WebviewUrl};

const BROWSER_LABEL: &str = "wmux_browser";

fn parse_url(url: &str) -> Result<url::Url, String> {
    url::Url::parse(url).map_err(|e| format!("invalid url '{url}': {e}"))
}

/// Create the child webview if it does not exist, then navigate + position it.
#[tauri::command]
pub async fn browser_open(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let parsed = parse_url(&url)?;

    if let Some(webview) = app.get_webview(BROWSER_LABEL) {
        webview.set_position(LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        webview.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
        webview.navigate(parsed).map_err(|e| e.to_string())?;
        let _ = webview.show();
        return Ok(());
    }

    let window = app
        .get_window("main")
        .ok_or_else(|| "main window not found".to_string())?;

    let builder = tauri::webview::WebviewBuilder::new(
        BROWSER_LABEL,
        WebviewUrl::External(parsed),
    );
    window
        .add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(width, height),
        )
        .map_err(|e| format!("failed to create browser webview: {e}"))?;

    state.browser_open.store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn browser_navigate(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = parse_url(&url)?;
    let webview = app
        .get_webview(BROWSER_LABEL)
        .ok_or_else(|| "browser webview not open".to_string())?;
    webview.navigate(parsed).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_set_bounds(
    app: AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    if let Some(webview) = app.get_webview(BROWSER_LABEL) {
        webview.set_position(LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        webview.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_show(app: AppHandle) -> Result<(), String> {
    if let Some(webview) = app.get_webview(BROWSER_LABEL) {
        webview.show().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_hide(app: AppHandle) -> Result<(), String> {
    if let Some(webview) = app.get_webview(BROWSER_LABEL) {
        webview.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_close(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if let Some(webview) = app.get_webview(BROWSER_LABEL) {
        webview.close().map_err(|e| e.to_string())?;
    }
    state.browser_open.store(false, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

fn eval_browser(app: &AppHandle, js: &str) -> Result<(), String> {
    let webview = app
        .get_webview(BROWSER_LABEL)
        .ok_or_else(|| "browser webview not open".to_string())?;
    webview.eval(js).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_back(app: AppHandle) -> Result<(), String> {
    eval_browser(&app, "window.history.back()")
}

#[tauri::command]
pub async fn browser_forward(app: AppHandle) -> Result<(), String> {
    eval_browser(&app, "window.history.forward()")
}

#[tauri::command]
pub async fn browser_reload(app: AppHandle) -> Result<(), String> {
    eval_browser(&app, "window.location.reload()")
}
```

NOTE: `url` crate — Tauri re-exports `Url`. If `url` is not a direct dependency, either add `url = "2"` to `Cargo.toml` `[dependencies]` OR use `tauri::Url` (`use tauri::Url;` and `Url::parse`). Prefer `tauri::Url` to avoid a new dependency; adjust `parse_url` accordingly and remove the `url::` path. Confirm with `cargo check`.

- [ ] **Step 3: Extend AppState**

In `src-tauri/src/lib.rs`, add the field to `AppState`:
```rust
#[derive(Default)]
pub struct AppState {
    pub sessions: Arc<DashMap<String, Arc<PtySession>>>,
    pub agent_stops: Arc<DashMap<String, Arc<AtomicBool>>>,
    pub mention_watcher: Arc<MentionWatcher>,
    pub remote: Arc<remote::RemoteState>,
    pub browser_open: Arc<AtomicBool>,
}
```
(`AtomicBool` is already imported via `use std::sync::atomic::AtomicBool;`.)

- [ ] **Step 4: Declare module + register commands**

In `src-tauri/src/lib.rs`, ensure `pub mod browser;` is present in the module block (added alongside `pub mod git;`). Then in `generate_handler![ ... ]` add after the git commands:
```rust
            browser::browser_open,
            browser::browser_navigate,
            browser::browser_set_bounds,
            browser::browser_show,
            browser::browser_hide,
            browser::browser_close,
            browser::browser_back,
            browser::browser_forward,
            browser::browser_reload,
```

- [ ] **Step 5: Add TS bindings**

Append to `src/lib/tauri.ts`:
```ts
// ---- Native browser webview ----

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function browserOpen(url: string, b: BrowserBounds): Promise<void> {
  return invoke<void>("browser_open", { url, ...b });
}
export async function browserNavigate(url: string): Promise<void> {
  return invoke<void>("browser_navigate", { url });
}
export async function browserSetBounds(b: BrowserBounds): Promise<void> {
  return invoke<void>("browser_set_bounds", { ...b });
}
export async function browserShow(): Promise<void> {
  return invoke<void>("browser_show");
}
export async function browserHide(): Promise<void> {
  return invoke<void>("browser_hide");
}
export async function browserClose(): Promise<void> {
  return invoke<void>("browser_close");
}
export async function browserBack(): Promise<void> {
  return invoke<void>("browser_back");
}
export async function browserForward(): Promise<void> {
  return invoke<void>("browser_forward");
}
export async function browserReload(): Promise<void> {
  return invoke<void>("browser_reload");
}
```

- [ ] **Step 6: Verify Rust compiles (fix unstable-API mismatches here)**

Run (from `src-tauri/`): `cargo check 2>&1 | tail -40`
Expected: compiles. If `add_child` / `get_webview` / `set_position` signatures differ, adjust per compiler errors and context7 docs. Common fixes:
- `app.get_window` vs `app.get_webview_window(...).map(|w| w.as_ref().window())`.
- `eval` may take `impl Into<String>` — pass `js.to_string()`.

- [ ] **Step 7: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/src/browser.rs src-tauri/src/lib.rs src/lib/tauri.ts
git commit -m "feat(browser): embedded native webview backend + bindings"
```

---

## PHASE 4 — Browser frontend (rewrite pane + overlay handling)

### Task 6: Overlay store + hook + wire all dialogs

**Files:**
- Create: `src/stores/overlayStore.ts`
- Create: `src/hooks/useOverlay.ts`
- Modify: `CommandPalette.tsx`, `MailboxPanel.tsx`, `CostWidget.tsx`, `SettingsDialog.tsx`, `SshConnectDialog.tsx`, `ShortcutsHelp.tsx`

- [ ] **Step 1: Create the overlay store**

Create `src/stores/overlayStore.ts`:
```ts
import { create } from "zustand";

interface OverlayStore {
  openCount: number;
  inc: () => void;
  dec: () => void;
}

export const useOverlayStore = create<OverlayStore>((set) => ({
  openCount: 0,
  inc: () => set((s) => ({ openCount: s.openCount + 1 })),
  dec: () => set((s) => ({ openCount: Math.max(0, s.openCount - 1) })),
}));
```

- [ ] **Step 2: Create the hook**

Create `src/hooks/useOverlay.ts`:
```ts
import { useEffect } from "react";
import { useOverlayStore } from "@/stores/overlayStore";

/** While `open` is true, count this overlay so the native browser webview hides. */
export function useOverlay(open: boolean): void {
  const inc = useOverlayStore((s) => s.inc);
  const dec = useOverlayStore((s) => s.dec);
  useEffect(() => {
    if (!open) return;
    inc();
    return () => dec();
  }, [open, inc, dec]);
}
```

- [ ] **Step 3: Wire each dialog**

In each of these components, import the hook and call it with the component's open state. Add at the top of the component body (after props destructure):
```tsx
import { useOverlay } from "@/hooks/useOverlay";
// ...inside the component:
useOverlay(open);
```
- `src/components/mailbox/MailboxPanel.tsx` — has `open` prop → `useOverlay(open)`
- `src/components/cost/CostWidget.tsx` (the `CostDetailModal` export) — `useOverlay(open)`
- `src/components/settings/SettingsDialog.tsx` — `useOverlay(open)`
- `src/components/ssh/SshConnectDialog.tsx` — `useOverlay(open)`
- `src/components/help/ShortcutsHelp.tsx` — `useOverlay(open)`
- `src/components/palette/CommandPalette.tsx` — uses internal `open` state; add `useOverlay(open)` referencing that state variable.

For components that early-return `null` when closed, call `useOverlay(open)` BEFORE any conditional return (hooks must run unconditionally).

- [ ] **Step 4: Type-check**

Run: `bun run build 2>&1 | tail -20`
Expected: passes.

- [ ] **Step 5: Commit**

```bash
git add src/stores/overlayStore.ts src/hooks/useOverlay.ts src/components/mailbox/MailboxPanel.tsx src/components/cost/CostWidget.tsx src/components/settings/SettingsDialog.tsx src/components/ssh/SshConnectDialog.tsx src/components/help/ShortcutsHelp.tsx src/components/palette/CommandPalette.tsx
git commit -m "feat(browser): overlay tracking to hide native webview behind modals"
```

---

### Task 7: Rewrite BrowserPane to host the native webview

**Files:**
- Modify: `src/components/browser/BrowserPane.tsx`

- [ ] **Step 1: Replace BrowserPane with the native-webview host**

Replace the entire content of `src/components/browser/BrowserPane.tsx` with:

```tsx
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, RotateCw, X, Globe, ExternalLink } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useBrowserStore } from "@/stores/browserStore";
import { useOverlayStore } from "@/stores/overlayStore";
import {
  browserOpen,
  browserNavigate,
  browserSetBounds,
  browserShow,
  browserHide,
  browserClose,
  browserBack,
  browserForward,
  browserReload,
  type BrowserBounds,
} from "@/lib/tauri";

function measure(el: HTMLElement): BrowserBounds {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

export function BrowserPane() {
  const visible = useBrowserStore((s) => s.visible);
  const history = useBrowserStore((s) => s.history);
  const historyIdx = useBrowserStore((s) => s.historyIdx);
  const close = useBrowserStore((s) => s.close);
  const navigate = useBrowserStore((s) => s.navigate);
  const goBack = useBrowserStore((s) => s.goBack);
  const goForward = useBrowserStore((s) => s.goForward);

  const overlayCount = useOverlayStore((s) => s.openCount);

  const currentUrl = history[historyIdx] ?? null;
  const canGoBack = historyIdx > 0;
  const canGoForward = historyIdx >= 0 && historyIdx < history.length - 1;

  const hostRef = useRef<HTMLDivElement>(null);
  const [inputUrl, setInputUrl] = useState("");
  const openedRef = useRef(false);

  useEffect(() => {
    setInputUrl(currentUrl ?? "");
  }, [currentUrl]);

  // Open / navigate the native webview whenever the current URL changes.
  useLayoutEffect(() => {
    if (!visible || !currentUrl || !hostRef.current) return;
    const bounds = measure(hostRef.current);
    if (!openedRef.current) {
      openedRef.current = true;
      browserOpen(currentUrl, bounds).catch(console.error);
    } else {
      browserNavigate(currentUrl).catch(console.error);
    }
  }, [visible, currentUrl]);

  // Keep the native webview positioned over the host div.
  useLayoutEffect(() => {
    if (!visible || !hostRef.current) return;
    const el = hostRef.current;
    const sync = () => {
      if (openedRef.current) browserSetBounds(measure(el)).catch(() => {});
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener("resize", sync);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [visible, currentUrl]);

  // Show/hide based on pane visibility + open overlays (webview paints on top
  // of the DOM, so it must hide when any modal is open).
  useEffect(() => {
    if (!openedRef.current) return;
    if (visible && overlayCount === 0) browserShow().catch(() => {});
    else browserHide().catch(() => {});
  }, [visible, overlayCount]);

  // Destroy the native webview when the pane is fully closed.
  useEffect(() => {
    if (visible) return;
    if (openedRef.current) {
      browserClose().catch(() => {});
      openedRef.current = false;
    }
  }, [visible]);

  if (!visible) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let url = inputUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) {
      if (/^[\w.-]+(:\d+)?(\/|$)/.test(url)) url = `http://${url}`;
      else url = `https://${url}`;
    }
    navigate(url);
  };

  const openExternal = () => {
    if (currentUrl) openUrl(currentUrl).catch(console.error);
  };

  return (
    <div className="flex h-full flex-col border-l border-border bg-card/20">
      <div className="flex items-center gap-1 border-b border-border bg-card/40 px-2 py-1.5">
        <button type="button" onClick={() => { goBack(); browserBack().catch(() => {}); }}
          disabled={!canGoBack}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-30"
          aria-label="Back" title="Back">
          <ArrowLeft className="size-3.5" />
        </button>
        <button type="button" onClick={() => { goForward(); browserForward().catch(() => {}); }}
          disabled={!canGoForward}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-30"
          aria-label="Forward" title="Forward">
          <ArrowRight className="size-3.5" />
        </button>
        <button type="button" onClick={() => browserReload().catch(() => {})}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          aria-label="Reload" title="Reload">
          <RotateCw className="size-3.5" />
        </button>
        <form onSubmit={handleSubmit} className="flex flex-1 items-center">
          <Globe className="size-3 text-muted-foreground/60" />
          <input type="text" value={inputUrl} onChange={(e) => setInputUrl(e.target.value)}
            placeholder="Enter URL or localhost:port"
            className="flex-1 bg-transparent px-2 py-0.5 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/50"
            spellCheck={false} />
        </form>
        {currentUrl && (
          <button type="button" onClick={openExternal}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            aria-label="Open in external browser" title="Open in external browser">
            <ExternalLink className="size-3.5" />
          </button>
        )}
        <button type="button" onClick={close}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          aria-label="Close browser" title="Close browser">
          <X className="size-3.5" />
        </button>
      </div>
      {/* Host region — the native webview is positioned over this div. */}
      <div ref={hostRef} className="flex-1 overflow-hidden bg-background">
        {!currentUrl && (
          <div className="flex h-full items-center justify-center font-mono text-sm text-muted-foreground">
            Enter a URL above to start browsing
          </div>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Type-check**

Run: `bun run build 2>&1 | tail -20`
Expected: passes.

- [ ] **Step 3: Manual verification (the critical test)**

Run: `bun run tauri dev`
Verify ALL of:
1. Command palette → "Open localhost:3000" (or type a Django port like `localhost:8000`) → page loads in the right pane (this is what the iframe could NOT do).
2. Type an external site (e.g. `github.com`) in the URL bar → loads.
3. Drag the pane divider / resize the window → the webview follows the host region.
4. Open the command palette (Ctrl+K/the palette hotkey) while the browser is open → palette is visible ON TOP (webview hidden); close it → webview reappears.
5. Open Settings / Mailbox / Help → same hide/show behavior.
6. Close the browser pane (X) → webview disappears; reopen → works again.
7. Switching workspaces/tabs does not crash; back/forward/reload work.

Capture a screenshot of a Django/localhost page rendered in the pane as evidence.

- [ ] **Step 4: Commit**

```bash
git add src/components/browser/BrowserPane.tsx
git commit -m "feat(browser): host native webview in pane (replaces iframe)"
```

---

### Task 8: App.tsx — keep webview bounds correct under the resizable layout

**Files:**
- Modify: `src/App.tsx`

The `BrowserPane` self-measures, but the resizable Panel divider drag resizes the host without a window resize event in all cases. The `ResizeObserver` in BrowserPane already covers element-size changes, so no extra wiring is strictly required. This task only verifies that and adds a safety re-sync on panel resize if needed.

- [ ] **Step 1: Confirm ResizeObserver covers divider drags**

During the Task 7 manual test, drag the divider slowly. If the webview tracks correctly, NO change is needed here — mark this task done.

- [ ] **Step 2: (Only if tracking lags) add onResize hook to the browser Panel**

If and only if the webview does not follow divider drags, in `src/App.tsx` add to the browser `<Panel>`:
```tsx
<Panel id="browser-pane" defaultSize={40} minSize={20} className="overflow-hidden"
  onResize={() => window.dispatchEvent(new Event("resize"))}>
```
This nudges BrowserPane's `window resize` listener. Re-test.

- [ ] **Step 3: Commit (only if changed)**

```bash
git add src/App.tsx
git commit -m "fix(browser): re-sync webview bounds on panel resize"
```

---

## PHASE 5 — Final verification

### Task 9: Full build + checklist + branch wrap-up

- [ ] **Step 1: Rust check + tests**

Run (from `src-tauri/`): `cargo test git:: 2>&1 | tail -15` → all parser tests pass.
Run (from `src-tauri/`): `cargo check 2>&1 | tail -15` → compiles.

- [ ] **Step 2: Frontend type-check + build**

Run: `bun run build 2>&1 | tail -15` → `tsc` + vite succeed.

- [ ] **Step 3: End-to-end manual checklist (in `bun run tauri dev`)**

Browser:
- [ ] localhost non-3000 port (Django) loads
- [ ] external site loads
- [ ] resize tracks
- [ ] hides under command palette/dialogs, returns after close
- [ ] close + reopen works

Source Control:
- [ ] panel shows repo + branch for active terminal's folder
- [ ] non-repo folder shows "Not a git repository"
- [ ] stage / unstage (single + all) reflects in the lists
- [ ] commit clears staged + message
- [ ] ✨ AI button fills a sensible message from staged diff
- [ ] push / pull / fetch run (errors surface as red text, no crash)

- [ ] **Step 4: Confirm everything is committed**

Run: `git status` → clean tree on `feat/browser-webview-scm-panel`.

---

## Self-Review notes (author)

- Spec coverage: browser native webview (Tasks 5,7,8) ✔; overlay hiding (Task 6) ✔; Core SCM list/stage/unstage/commit/push/pull (Tasks 1,2,4) ✔; activity bar placement (Task 3) ✔; AI commit message via claude CLI (Task 1 `git_generate_commit_message`, Task 4 button) ✔; Rust unit tests for parser (Task 1) ✔.
- Type consistency: `GitStatusFull`/`GitFile` fields (`repoRoot`, `branch`, `ahead`, `behind`, `files`, `path`, `origPath`, `x`, `y`) identical across `git.rs` serde (camelCase) and `tauri.ts`. `BrowserBounds {x,y,width,height}` matches `browser_*` Rust args (`x,y,width,height`). Command names match between `invoke(...)` strings and `#[tauri::command]` fn names.
- Risk flagged inline: Tauri `unstable` multiwebview API signatures must be reconciled via `cargo check` (Task 5 Step 6). `url` vs `tauri::Url` import noted. `claude` CLI resolution handles Windows `.cmd`.
- No JS test harness exists → UI/native verified manually (documented checklists), parser verified by unit tests. This matches the spec's testing section.
