# Launch checklist

Pre-flight before going **public** (HN / Reddit / ProductHunt / X).

## Tier 1 — Required for any public launch

- [ ] **Screenshots filled in** — at minimum `01-main-ui.png` + `03-agent-detection.png` (the killer feature). See [`assets/screenshots/CAPTURE.md`](assets/screenshots/CAPTURE.md).
- [ ] **One animated demo GIF** showing agent state ring transitions (the most compelling 10 seconds). 5-10 MB max so GitHub will inline-render it.
- [ ] **Test the installer on a clean Windows 11 VM** (different machine than dev). Verify:
  - SmartScreen warning is dismissible → install proceeds
  - First launch: tray icon appears, window opens, default tab spawns successfully
  - All keyboard shortcuts work
  - Mailbox PowerShell helper paste works end-to-end
- [ ] **Update version + URLs in README** — current placeholder is `github.com/hafizh/wmux`. Replace with your actual repo URL.
- [ ] **GitHub release** with `wmux_0.1.0_x64-setup.exe` attached.
- [ ] **Tag + commit message** for v0.1.0.

## Tier 2 — Strongly recommended

- [ ] **Code signing via Azure Trusted Signing** (~$10/month). Removes SmartScreen warning entirely — easily 50% adoption boost. https://azure.microsoft.com/en-us/products/trusted-signing
- [ ] **Auto-updater** wired up (`tauri-plugin-updater` + signed `latest.json` on GH Releases). So users don't have to manually re-download.
- [ ] **CHANGELOG.md** at repo root for release notes.
- [ ] **Test SSH workflow** with a real VPS (DigitalOcean droplet, etc.) — verify key auth, port forwarding, agent state on remote `claude` (will fall back to generic — no JSONL detection over SSH yet).

## Tier 3 — Nice to have

- [ ] **Custom domain** (e.g., `wmux.dev`) pointing to GitHub Pages with screenshots + download button.
- [ ] **CI** — GitHub Actions building installer on every tag, attaching to release.
- [ ] **Issue templates** in `.github/ISSUE_TEMPLATE/` (bug report, feature request).
- [ ] **CONTRIBUTING.md** with dev setup + PR guidelines.
- [ ] **Security policy** (`SECURITY.md`) explaining how to report vulns.

## Submission text (templates)

### HackerNews "Show HN" title

> Show HN: wmux – Windows terminal that detects when Claude Code needs your input

### One-liner for social / dev.to

> wmux: AI-aware terminal multiplexer for Windows. Splits panes, watches your Claude Code JSONL log, flips a sidebar dot blue/yellow/green so you know when to come back. Built with Tauri. 1.7 MB installer.

### ProductHunt tagline

> The terminal that knows when your AI agents need you

### Reddit `/r/programming` / `/r/rust` post body

```
I built wmux because I kept missing Claude Code's "need permission?" prompts while it was running in the background. It's a Windows-native multi-pane terminal (think tmux, but with a GUI) that watches the JSONL session logs Claude Code writes — and turns the sidebar dot blue when it's working, yellow when waiting for input, green when done.

A few things that make it different from existing options:
- Cross-agent mailbox — agents can send each other messages via a file-based channel
- Cost tracker that aggregates real token usage from Claude's JSONL
- Embedded browser pane that intercepts `localhost:NNNN` links
- True binary tree pane splits (Ctrl+D / Ctrl+Shift+D from any pane)
- SSH remote shells via Windows built-in OpenSSH

Built with Tauri 2 + Rust + React. Installer is 1.7 MB. Source: github.com/hafizh/wmux

Roadmap and known limitations in the README.
```

## Post-launch monitoring

- [ ] GitHub issues bell on for early bug reports
- [ ] Twitter/X search for "wmux" mentions
- [ ] Track download count via GH releases API
- [ ] First 3 days: respond to comments/issues within ~6h for momentum
