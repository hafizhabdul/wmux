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
