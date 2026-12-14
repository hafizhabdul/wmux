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

/// Run git with a deadline; returns the raw output whatever the exit code.
async fn run_git_output(
    cwd: &str,
    args: &[&str],
    limit: Duration,
) -> Result<std::process::Output, String> {
    let mut cmd = base_cmd(cwd);
    cmd.args(args);
    timeout(limit, cmd.output())
        .await
        .map_err(|_| "git timed out".to_string())?
        .map_err(|e| format!("failed to launch git: {e}"))
}

fn stderr_err(out: &std::process::Output) -> String {
    let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if err.is_empty() { "git command failed".into() } else { err }
}

async fn run_git_timeout(cwd: &str, args: &[&str], limit: Duration) -> Result<String, String> {
    let out = run_git_output(cwd, args, limit).await?;
    if !out.status.success() {
        return Err(stderr_err(&out));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// Run git, return Ok(stdout) on success, Err(stderr/exit info) on failure.
async fn run_git(cwd: &str, args: &[&str]) -> Result<String, String> {
    run_git_timeout(cwd, args, GIT_TIMEOUT).await
}

#[tauri::command]
pub async fn git_status_full(cwd: String) -> Option<GitStatusFull> {
    let repo_root = run_git(&cwd, &["rev-parse", "--show-toplevel"]).await.ok()?;
    let repo_root = repo_root.trim().to_string();
    if repo_root.is_empty() {
        return None;
    }
    // quotepath=false: non-ASCII names come back raw, not C-quoted ("\303\251"),
    // so they work as-is when handed back to stage/unstage/diff.
    // ponytail: names with '"', '\\', tab or newline are still quoted; none of
    // those are legal in Windows file names. Ceiling: switch to `-z` parsing.
    let out = run_git(
        &cwd,
        &["-c", "core.quotepath=false", "status", "--porcelain=v2", "--branch"],
    )
    .await
    .ok()?;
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

// ---- Worktrees (one isolated checkout per agent) + per-file diff ----

/// `git worktree add` checks out a full tree; big repos need longer than 5s.
const WORKTREE_TIMEOUT: Duration = Duration::from_secs(120);
/// The diff viewer renders every line; cap what one file can send.
const DIFF_MAX_BYTES: usize = 512 * 1024;
/// An untracked directory expands to its files; cap how many get diffed.
const UNTRACKED_MAX_FILES: usize = 50;

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    /// As git prints it (forward slashes, also on Windows).
    pub path: String,
    pub head: String,
    /// Short branch name; None when detached or bare.
    pub branch: Option<String>,
    /// First entry of `git worktree list` = the main working tree.
    pub is_main: bool,
    pub bare: bool,
    pub detached: bool,
    pub locked: bool,
    pub prunable: bool,
}

/// Pure parser for `git worktree list --porcelain`: blank-line separated
/// records, each starting with `worktree <path>`.
// ponytail: newline-separated, not `-z`. A worktree path containing a newline
// would split a record; git itself quotes nothing here. Ceiling: switch to `-z`.
pub fn parse_worktree_list(out: &str) -> Vec<Worktree> {
    let mut list: Vec<Worktree> = Vec::new();
    for line in out.lines() {
        if let Some(path) = line.strip_prefix("worktree ") {
            list.push(Worktree {
                path: path.to_string(),
                is_main: list.is_empty(),
                ..Default::default()
            });
            continue;
        }
        let Some(wt) = list.last_mut() else { continue };
        let (key, val) = line.split_once(' ').unwrap_or((line, ""));
        match key {
            "HEAD" => wt.head = val.to_string(),
            "branch" => {
                wt.branch = Some(val.strip_prefix("refs/heads/").unwrap_or(val).to_string())
            }
            "bare" => wt.bare = true,
            "detached" => wt.detached = true,
            "locked" => wt.locked = true,
            "prunable" => wt.prunable = true,
            _ => {}
        }
    }
    list
}

/// Branch-name check following `git check-ref-format --branch` rules, so a bad
/// name is refused with a readable message before git ever runs.
pub fn validate_branch_name(name: &str) -> Result<(), String> {
    let bad = |why: &str| Err(format!("Invalid branch name \"{name}\": {why}"));
    if name.is_empty() {
        return bad("empty");
    }
    if name.len() > 200 {
        return bad("too long");
    }
    if name.starts_with('-') {
        return bad("must not start with '-'");
    }
    if name == "@" || name == "HEAD" {
        return bad("reserved name");
    }
    if let Some(c) = name
        .chars()
        .find(|c| c.is_ascii_control() || " ~^:?*[\\".contains(*c))
    {
        return bad(&format!("must not contain {c:?}"));
    }
    if name.contains("..") {
        return bad("must not contain '..'");
    }
    if name.contains("@{") {
        return bad("must not contain '@{'");
    }
    if name.ends_with('.') {
        return bad("must not end with '.'");
    }
    for part in name.split('/') {
        if part.is_empty() {
            return bad("empty path component ('//' or leading/trailing '/')");
        }
        if part.starts_with('.') {
            return bad("a component must not start with '.'");
        }
        if part.ends_with(".lock") {
            return bad("a component must not end with '.lock'");
        }
    }
    Ok(())
}

/// Folder name for a branch's worktree: `feat/login` -> `feat-login`.
// ponytail: no Windows reserved-name check (CON, NUL, ...); git fails with its
// own error for those, which the panel shows as-is.
pub fn branch_slug(branch: &str) -> String {
    branch
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || "-_.".contains(c) { c } else { '-' })
        .collect()
}

/// `<repoParent>/<repoName>.worktrees/<slug>` for the main worktree at `main_root`.
pub fn worktree_dest(main_root: &str, slug: &str) -> Option<String> {
    let root = main_root.replace('\\', "/");
    let root = root.trim_end_matches('/');
    let (parent, name) = root.rsplit_once('/')?;
    if name.is_empty() {
        return None;
    }
    Some(format!("{parent}/{name}.worktrees/{slug}"))
}

async fn list_worktrees(cwd: &str) -> Result<Vec<Worktree>, String> {
    let out = run_git(cwd, &["worktree", "list", "--porcelain"]).await?;
    Ok(parse_worktree_list(&out))
}

async fn main_worktree_path(cwd: &str) -> Result<String, String> {
    list_worktrees(cwd)
        .await?
        .into_iter()
        .next()
        .map(|w| w.path)
        .ok_or_else(|| "no worktrees reported by git".to_string())
}

#[tauri::command]
pub async fn git_worktree_list(cwd: String) -> Result<Vec<Worktree>, String> {
    list_worktrees(&cwd).await
}

/// Create `<repoParent>/<repoName>.worktrees/<slug>` on a NEW branch `branch`
/// from the current HEAD of `cwd`. Returns the new worktree's path.
#[tauri::command]
pub async fn git_worktree_add(cwd: String, branch: String) -> Result<String, String> {
    let branch = branch.trim().to_string();
    validate_branch_name(&branch)?;
    let main = main_worktree_path(&cwd).await?;
    let dest = worktree_dest(&main, &branch_slug(&branch))
        .ok_or_else(|| format!("cannot derive a worktree folder from {main}"))?;
    if std::path::Path::new(&dest).exists() {
        return Err(format!("{dest} already exists"));
    }
    run_git_timeout(
        &cwd,
        &["worktree", "add", "-b", &branch, "--", &dest, "HEAD"],
        WORKTREE_TIMEOUT,
    )
    .await?;
    Ok(dest)
}

/// Remove a linked worktree. The branch is kept (its commits stay reachable).
/// Without `force` git refuses when the worktree has changes — that refusal is
/// the data-loss guard, surfaced to the user who may then retry with force.
#[tauri::command]
pub async fn git_worktree_remove(cwd: String, path: String, force: bool) -> Result<(), String> {
    // Run from the main worktree: if `cwd` is the worktree being removed, the
    // git process's own cwd would lock the folder on Windows.
    let main = main_worktree_path(&cwd).await?;
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.extend(["--", path.as_str()]);
    run_git_timeout(&main, &args, WORKTREE_TIMEOUT).await.map(|_| ())
}

/// Cut `s` to at most `max` bytes on a char boundary, with a marker.
fn truncate_diff(mut s: String, max: usize) -> String {
    if s.len() <= max {
        return s;
    }
    let mut cut = max;
    while !s.is_char_boundary(cut) {
        cut -= 1;
    }
    s.truncate(cut);
    s.push_str("\n\\ [wmux: diff truncated]\n");
    s
}

/// Unified diff for one changed file. `staged` = index vs HEAD, otherwise
/// worktree vs index; an untracked file (or folder) shows as all-added.
#[tauri::command]
pub async fn git_diff_file(cwd: String, path: String, staged: bool) -> Result<String, String> {
    // Status paths are repo-root relative, so diff from the root.
    let root = run_git(&cwd, &["rev-parse", "--show-toplevel"]).await?;
    let root = root.trim();
    // --literal-pathspecs: `app/[id]/page.tsx` must not glob-match `app/i/page.tsx`.
    let base = [
        "--literal-pathspecs",
        "-c",
        "core.quotepath=false",
        "diff",
        "--no-color",
        "--no-ext-diff",
    ];

    let mut args: Vec<&str> = base.to_vec();
    if staged {
        args.push("--cached");
    }
    args.extend(["--", path.as_str()]);
    let out = run_git(root, &args).await?;
    if staged || !out.trim().is_empty() {
        return Ok(truncate_diff(out, DIFF_MAX_BYTES));
    }

    // Nothing tracked changed: maybe untracked. ls-files keeps the no-index
    // diff below to files git itself reports inside this repo.
    let listed = run_git(
        root,
        &[
            "--literal-pathspecs",
            "ls-files",
            "-z",
            "--others",
            "--exclude-standard",
            "--",
            &path,
        ],
    )
    .await?;
    let mut all = String::new();
    for file in listed.split('\0').filter(|f| !f.is_empty()).take(UNTRACKED_MAX_FILES) {
        let mut args: Vec<&str> = base.to_vec();
        args.extend(["--no-index", "--", "/dev/null", file]);
        let out = run_git_output(root, &args, GIT_TIMEOUT).await?;
        // --no-index exits 1 when the files differ, which they always do here.
        if out.status.code() != Some(1) && !out.status.success() {
            return Err(stderr_err(&out));
        }
        all.push_str(&String::from_utf8_lossy(&out.stdout));
        if all.len() > DIFF_MAX_BYTES {
            break;
        }
    }
    Ok(truncate_diff(all, DIFF_MAX_BYTES))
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

    // ---- worktrees ----

    #[test]
    fn parses_worktree_list_porcelain() {
        let out = "worktree C:/src/my repo\nHEAD aaa\nbranch refs/heads/main\n\n\
worktree C:/src/my repo.worktrees/feat-x\nHEAD bbb\nbranch refs/heads/feat/x\nlocked reason here\n\n\
worktree C:/src/my repo.worktrees/old\nHEAD ccc\ndetached\nprunable gitdir file points to non-existent location\n\n";
        let l = parse_worktree_list(out);
        assert_eq!(l.len(), 3);
        assert_eq!(l[0].path, "C:/src/my repo");
        assert!(l[0].is_main);
        assert_eq!(l[0].branch.as_deref(), Some("main"));
        assert_eq!(l[1].branch.as_deref(), Some("feat/x"));
        assert_eq!(l[1].head, "bbb");
        assert!(!l[1].is_main && l[1].locked && !l[1].detached);
        assert_eq!(l[2].branch, None);
        assert!(l[2].detached && l[2].prunable);
    }

    #[test]
    fn parses_bare_main_and_empty_output() {
        let l = parse_worktree_list("worktree /srv/repo.git\nbare\n\n");
        assert_eq!(l.len(), 1);
        assert!(l[0].bare && l[0].is_main);
        assert!(parse_worktree_list("").is_empty());
    }

    #[test]
    fn branch_validator_accepts_normal_names() {
        for ok in ["main", "feat/login", "agent/claude-1", "fix_2.0", "a@b", "UPPER/x.y"] {
            assert!(validate_branch_name(ok).is_ok(), "{ok}");
        }
    }

    #[test]
    fn branch_validator_rejects_bad_names() {
        for bad in [
            "", "-x", "--force", "has space", "a..b", "a~1", "a^", "a:b", "a?", "a*", "a[b",
            "a\\b", "a@{1}", "@", "HEAD", "x.", "/x", "x/", "a//b", ".hidden", "a/.b",
            "x.lock", "a/b.lock/c", "tab\there",
        ] {
            assert!(validate_branch_name(bad).is_err(), "{bad:?} should be rejected");
        }
        assert!(validate_branch_name(&"a".repeat(201)).is_err());
    }

    #[test]
    fn slug_flattens_branch_into_one_folder_name() {
        assert_eq!(branch_slug("feat/login"), "feat-login");
        assert_eq!(branch_slug("agent/claude_1.2"), "agent-claude_1.2");
        assert_eq!(branch_slug("a@b+c"), "a-b-c");
    }

    #[test]
    fn worktree_dest_is_sibling_of_repo() {
        assert_eq!(
            worktree_dest("C:/src/my repo", "feat-x").as_deref(),
            Some("C:/src/my repo.worktrees/feat-x")
        );
        assert_eq!(
            worktree_dest("C:\\src\\wmux\\", "b").as_deref(),
            Some("C:/src/wmux.worktrees/b")
        );
        assert_eq!(worktree_dest("/home/u/r", "b").as_deref(), Some("/home/u/r.worktrees/b"));
        assert_eq!(worktree_dest("norepo", "b"), None);
    }

    #[test]
    fn truncate_diff_respects_char_boundary() {
        let s = "é".repeat(10); // 2 bytes each
        let t = truncate_diff(s, 5);
        assert!(t.starts_with("éé\n"));
        assert!(t.contains("truncated"));
        assert_eq!(truncate_diff("short".into(), 100), "short");
    }

    /// End-to-end against a throwaway repo in the temp dir (needs `git` on PATH).
    #[tokio::test]
    async fn worktree_add_list_diff_remove_roundtrip() {
        use std::fs;
        let base = std::env::temp_dir().join(format!("wmux-git-{}", uuid::Uuid::new_v4()));
        let repo = base.join("my repo");
        fs::create_dir_all(&repo).unwrap();
        let r = repo.to_str().unwrap().to_string();
        for args in [
            vec!["init", "-q", "-b", "main"],
            vec!["config", "user.email", "t@example.com"],
            vec!["config", "user.name", "t"],
            vec!["config", "core.autocrlf", "false"],
        ] {
            run_git(&r, &args).await.unwrap();
        }
        fs::write(repo.join("f.txt"), "a\nb\nc\n").unwrap();
        run_git(&r, &["add", "."]).await.unwrap();
        run_git(&r, &["commit", "-qm", "init"]).await.unwrap();

        // Bad branch names never reach git.
        assert!(git_worktree_add(r.clone(), "-bad".into()).await.is_err());
        assert!(git_worktree_add(r.clone(), "a..b".into()).await.is_err());

        let wt = git_worktree_add(r.clone(), "agent/one".into()).await.unwrap();
        assert!(wt.ends_with("/my repo.worktrees/agent-one"), "{wt}");
        assert!(std::path::Path::new(&wt).join("f.txt").exists());
        // Same branch again: folder exists -> refused.
        assert!(git_worktree_add(r.clone(), "agent/one".into()).await.is_err());

        let list = git_worktree_list(wt.clone()).await.unwrap();
        assert_eq!(list.len(), 2);
        assert!(list[0].is_main);
        assert_eq!(list[1].branch.as_deref(), Some("agent/one"));

        // Diffs inside the worktree: modified (unstaged), staged, untracked.
        fs::write(std::path::Path::new(&wt).join("f.txt"), "a\nB\nc\n").unwrap();
        let d = git_diff_file(wt.clone(), "f.txt".into(), false).await.unwrap();
        assert!(d.contains("@@ -1,3 +1,3 @@") && d.contains("-b\n") && d.contains("+B\n"), "{d}");
        assert!(git_diff_file(wt.clone(), "f.txt".into(), true).await.unwrap().is_empty());
        run_git(&wt, &["add", "f.txt"]).await.unwrap();
        let d = git_diff_file(wt.clone(), "f.txt".into(), true).await.unwrap();
        assert!(d.contains("+B\n"), "{d}");

        fs::create_dir_all(std::path::Path::new(&wt).join("new dir")).unwrap();
        fs::write(std::path::Path::new(&wt).join("new dir/u u.txt"), "x\ny\n").unwrap();
        let d = git_diff_file(wt.clone(), "new dir/".into(), false).await.unwrap();
        assert!(d.contains("--- /dev/null") && d.contains("+x\n+y\n"), "{d}");

        // Dirty worktree: plain remove refuses (data-loss guard), force works.
        // Run from inside the worktree itself, as the panel may.
        assert!(git_worktree_remove(wt.clone(), wt.clone(), false).await.is_err());
        git_worktree_remove(wt.clone(), wt.clone(), true).await.unwrap();
        assert!(!std::path::Path::new(&wt).exists());
        assert_eq!(git_worktree_list(r.clone()).await.unwrap().len(), 1);
        // The branch survives removal.
        assert!(run_git(&r, &["rev-parse", "--verify", "agent/one"]).await.is_ok());

        let _ = fs::remove_dir_all(&base);
    }

    /// Non-ASCII names round-trip unquoted from status to diff, and glob
    /// characters in a name are matched literally.
    #[tokio::test]
    async fn status_paths_feed_diff_literally() {
        use std::fs;
        let base = std::env::temp_dir().join(format!("wmux-git-{}", uuid::Uuid::new_v4()));
        let repo = base.join("r");
        fs::create_dir_all(&repo).unwrap();
        let r = repo.to_str().unwrap().to_string();
        for args in [
            vec!["init", "-q", "-b", "main"],
            vec!["config", "user.email", "t@example.com"],
            vec!["config", "user.name", "t"],
            vec!["config", "core.autocrlf", "false"],
        ] {
            run_git(&r, &args).await.unwrap();
        }
        for f in ["é.txt", "a[b]c.txt", "abc.txt"] {
            fs::write(repo.join(f), "1\n").unwrap();
        }
        run_git(&r, &["add", "."]).await.unwrap();
        run_git(&r, &["commit", "-qm", "init"]).await.unwrap();
        for f in ["é.txt", "a[b]c.txt", "abc.txt"] {
            fs::write(repo.join(f), "2\n").unwrap();
        }

        let st = git_status_full(r.clone()).await.unwrap();
        let mut paths: Vec<_> = st.files.iter().map(|f| f.path.as_str()).collect();
        paths.sort();
        assert_eq!(paths, ["a[b]c.txt", "abc.txt", "é.txt"]);

        let d = git_diff_file(r.clone(), "é.txt".into(), false).await.unwrap();
        assert!(d.contains("+2\n"), "{d}");
        let d = git_diff_file(r.clone(), "a[b]c.txt".into(), false).await.unwrap();
        assert!(d.contains("a[b]c.txt") && !d.contains("abc.txt"), "{d}");

        let _ = fs::remove_dir_all(&base);
    }
}
