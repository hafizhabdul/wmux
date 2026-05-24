use serde::Serialize;
use std::time::Duration;
use tokio::process::Command;
use tokio::time::timeout;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub branch: String,
    pub dirty: bool,
}

const GIT_TIMEOUT: Duration = Duration::from_millis(800);

/// Get git status of a directory. Returns None if not a git repo or git times out.
#[tauri::command]
pub async fn get_git_status(cwd: String) -> Option<GitStatus> {
    let branch_fut = run_git(&cwd, &["rev-parse", "--abbrev-ref", "HEAD"]);
    let branch = timeout(GIT_TIMEOUT, branch_fut).await.ok()??;
    if branch.is_empty() {
        return None;
    }

    let status_fut = run_git(&cwd, &["status", "--porcelain"]);
    let status = timeout(GIT_TIMEOUT, status_fut).await.ok()??;
    let dirty = !status.is_empty();

    Some(GitStatus { branch, dirty })
}

async fn run_git(cwd: &str, args: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .output()
        .await
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let s = String::from_utf8(output.stdout).ok()?;
    Some(s.trim().to_string())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HomePath {
    pub path: String,
}

#[tauri::command]
pub fn get_home_dir() -> Option<HomePath> {
    std::env::var("USERPROFILE")
        .ok()
        .map(|path| HomePath { path })
}
