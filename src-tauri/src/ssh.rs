//! SSH remote sessions via Windows built-in OpenSSH (`ssh.exe`).
//!
//! Approach: spawn `ssh.exe` as a normal child process via ConPTY (using the
//! same PtySession pipeline). All auth (keys, ssh-agent, ~/.ssh/config),
//! host key verification (known_hosts), and advanced features (port
//! forwarding, agent forwarding) are handled by the OpenSSH binary itself
//! — wmux just streams the I/O.
//!
//! Win10/11 ships OpenSSH by default at C:\Windows\System32\OpenSSH\ssh.exe.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SshConnectArgs {
    pub host: String,
    pub port: Option<u16>,
    pub user: String,
    /// Optional path to private key. If absent, ssh.exe uses defaults from
    /// ~/.ssh/config or its own probing (~/.ssh/id_ed25519, id_rsa, etc.).
    pub key_path: Option<String>,
    /// Optional local port forwards as ["LOCAL:HOST:REMOTE", ...] strings,
    /// passed as `-L` flags. e.g., "3000:localhost:3000".
    #[serde(default)]
    pub local_forwards: Vec<String>,
    /// Optional extra ssh.exe arguments appended verbatim (advanced users).
    #[serde(default)]
    pub extra_args: Vec<String>,
    pub rows: u16,
    pub cols: u16,
}

impl SshConnectArgs {
    /// Build the argv for ssh.exe. Returns (program, args).
    pub fn to_ssh_command(&self) -> (String, Vec<String>) {
        let mut argv: Vec<String> = vec![];

        // -tt: force PTY allocation. Critical for interactive shell over ConPTY.
        argv.push("-tt".into());

        if let Some(port) = self.port {
            if port != 22 {
                argv.push("-p".into());
                argv.push(port.to_string());
            }
        }

        if let Some(kp) = &self.key_path {
            if !kp.trim().is_empty() {
                argv.push("-i".into());
                argv.push(kp.clone());
            }
        }

        for fwd in &self.local_forwards {
            argv.push("-L".into());
            argv.push(fwd.clone());
        }

        // Reduce noise — prevent ssh from cluttering with banner if not interactive
        argv.push("-o".into());
        argv.push("LogLevel=ERROR".into());

        for a in &self.extra_args {
            argv.push(a.clone());
        }

        // Final argument: user@host
        argv.push(format!("{}@{}", self.user, self.host));

        ("ssh.exe".to_string(), argv)
    }
}

/// Read host aliases from ~/.ssh/config (light parser).
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SshConfigEntry {
    pub alias: String,
    pub host_name: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub identity_file: Option<String>,
}

#[tauri::command]
pub fn ssh_list_config_hosts() -> Vec<SshConfigEntry> {
    let Ok(home) = std::env::var("USERPROFILE") else { return vec![] };
    let path = PathBuf::from(home).join(".ssh").join("config");
    let Ok(content) = std::fs::read_to_string(&path) else { return vec![] };

    let mut entries: Vec<SshConfigEntry> = vec![];
    let mut current: Option<SshConfigEntry> = None;

    for raw in content.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (key, val) = match line.split_once(char::is_whitespace) {
            Some((k, v)) => (k.to_lowercase(), v.trim().to_string()),
            None => continue,
        };
        match key.as_str() {
            "host" => {
                if let Some(prev) = current.take() {
                    if !prev.alias.contains('*') && !prev.alias.is_empty() {
                        entries.push(prev);
                    }
                }
                current = Some(SshConfigEntry {
                    alias: val,
                    ..Default::default()
                });
            }
            "hostname" => {
                if let Some(e) = &mut current {
                    e.host_name = Some(val);
                }
            }
            "user" => {
                if let Some(e) = &mut current {
                    e.user = Some(val);
                }
            }
            "port" => {
                if let Some(e) = &mut current {
                    e.port = val.parse().ok();
                }
            }
            "identityfile" => {
                if let Some(e) = &mut current {
                    // Expand ~ to USERPROFILE
                    let expanded = if val.starts_with("~") {
                        std::env::var("USERPROFILE")
                            .map(|h| val.replacen('~', &h, 1))
                            .unwrap_or(val)
                    } else {
                        val
                    };
                    e.identity_file = Some(expanded);
                }
            }
            _ => {}
        }
    }
    if let Some(prev) = current {
        if !prev.alias.contains('*') && !prev.alias.is_empty() {
            entries.push(prev);
        }
    }
    entries
}

/// A host previously connected to, read from ~/.ssh/known_hosts.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct KnownHost {
    pub host: String,
    pub port: u16,
}

/// List unique hosts from ~/.ssh/known_hosts as quick-connect suggestions.
/// Skips hashed entries (`|1|...`, written when HashKnownHosts=yes) since the
/// real hostname can't be recovered from those. Parses `[host]:port` and bare
/// `host` forms, dedups, and drops obvious non-SSH git hosts is intentionally
/// NOT done — users may want to ssh github too.
#[tauri::command]
pub fn ssh_list_known_hosts() -> Vec<KnownHost> {
    let Ok(home) = std::env::var("USERPROFILE") else { return vec![] };
    let path = PathBuf::from(home).join(".ssh").join("known_hosts");
    let Ok(content) = std::fs::read_to_string(&path) else { return vec![] };

    let mut seen: std::collections::HashSet<(String, u16)> = std::collections::HashSet::new();
    let mut out: Vec<KnownHost> = vec![];

    for raw in content.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        // First whitespace-delimited field is the host spec (may be
        // comma-separated host list, e.g. "host1,host2 ssh-ed25519 AAAA...").
        let Some(host_field) = line.split_whitespace().next() else { continue };
        // Skip hashed entries — opaque, can't display a real hostname.
        if host_field.starts_with("|1|") || host_field.starts_with('|') {
            continue;
        }
        for spec in host_field.split(',') {
            let spec = spec.trim();
            if spec.is_empty() {
                continue;
            }
            // Forms: "[host]:port", "[host]", "host:port" (rare), "host".
            let (host, port) = if let Some(rest) = spec.strip_prefix('[') {
                // "[host]:port" or "[host]"
                if let Some((h, p)) = rest.split_once("]:") {
                    (h.to_string(), p.parse::<u16>().unwrap_or(22))
                } else {
                    (rest.trim_end_matches(']').to_string(), 22u16)
                }
            } else {
                (spec.to_string(), 22u16)
            };
            if host.is_empty() {
                continue;
            }
            if seen.insert((host.clone(), port)) {
                out.push(KnownHost { host, port });
            }
        }
    }
    out
}

#[tauri::command]
pub fn ssh_check_available() -> bool {
    // Cheap check: is ssh.exe on PATH or at the well-known Windows location?
    std::path::Path::new(r"C:\Windows\System32\OpenSSH\ssh.exe").exists()
        || which::which("ssh.exe").is_ok()
}
