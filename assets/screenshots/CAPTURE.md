# Screenshot Capture Guide

To fill in the README screenshots, run `bun run tauri dev` and capture each of the
following views. Save as PNG in this folder with the matching filename. Use a
windowed wmux at **1280×800 minimum** for clarity.

> Tools: Windows **Snipping Tool** (Win+Shift+S), [ShareX](https://getsharex.com),
> or for animated GIFs [ScreenToGif](https://www.screentogif.com).

---

## `01-main-ui.png`
**What:** Default view with one PowerShell tab running, sidebar visible.

**Setup:**
1. Fresh launch
2. Sidebar shows "Workspace 1", one tab
3. Terminal has some content — run `Get-ChildItem` or `dir` to fill some lines
4. Cost widget at sidebar footer visible (might say `—` if no Claude usage today)

**Crop:** full window, ~1280×800.

---

## `02-splits.png`
**What:** 4 panes in a roughly 2×2 layout showing the nested split feature.

**Setup:**
1. New tab
2. **Ctrl+D** → 2 panes side by side
3. Click left pane → **Ctrl+Shift+D** → splits left vertically (now 3 panes: L-top / L-bot / Right)
4. Click right pane → **Ctrl+Shift+D** → splits right vertically (now 4 panes)
5. Run different commands in each pane so they're visually distinct
   - Top-left: `tree` or `ls -la`
   - Top-right: `Get-Process | Select-Object -First 10`
   - Bottom-left: `Get-Date`
   - Bottom-right: `npm run dev` or similar

**Crop:** main area + sidebar (sidebar shows the tab with `[4]` pane count badge).

---

## `03-agent-detection.png`
**What:** Claude Code running with the agent state ring visible.

**Setup:**
1. cd into a directory that has a `~/.claude/projects/{slug}/` entry
2. Run `claude` (or `claude --dangerously-skip-permissions`)
3. Type a prompt, hit Enter
4. **Capture while Claude is "Shimmying..."** so the **blue working ring** is visible
   around the terminal, and the **sidebar dot is blue/pulsing**.

Alt shot: capture after Claude finishes a turn → **green ring** for "done".

---

## `04-mailbox.png`
**What:** Mailbox panel open with at least one channel + some messages.

**Setup:**
1. Press **Ctrl+Shift+M**
2. Type a channel name (e.g., `results`) → click `+`
3. Send a few messages from the UI input
4. From a terminal tab (after setting up the PowerShell helper):
   `wmux-send results "build complete from CLI"`
5. Capture with channel list on left + messages on right.

---

## `05-cost-tracker.png`
**What:** Cost detail modal showing real Claude usage.

**Setup:**
1. Click the **cost widget** at the bottom of the sidebar (the `$X.XX · NNk tok · today` line)
2. Modal opens — capture the **"Today"** tab first
3. Optional second shot: switch to **"By session"** tab — shows top sessions list

---

## `06-ssh-dialog.png`
**What:** SSH connect dialog with form filled in.

**Setup:**
1. Ctrl+K → "New SSH connection..." (or sidebar shell picker chevron → "SSH remote...")
2. Fill: host `example.com`, port `22`, user `ubuntu`
3. If you have hosts in `~/.ssh/config`, the left sidebar of the dialog shows them
4. Capture the populated form.

---

## `07-settings.png`
**What:** Settings dialog open on the "Behavior" or "Mailbox" section.

**Setup:**
1. Press **Ctrl+,**
2. Click "Behavior" tab in the left sidebar
3. Capture the form (default cwd field + **Browse** button + scrollback field visible)

---

## `08-browser-pane.png`
**What:** Terminal on the left, embedded browser pane on the right showing a localhost dev server.

**Setup:**
1. Start any local dev server (e.g., `bun run tauri dev` of wmux itself runs on `localhost:1420`)
2. In a wmux terminal, run something that prints the URL — or just type the URL
3. Ctrl+K → "Open localhost:5173" / "Open localhost:3000" (or type address bar manually)
4. Capture with terminal on left + browser pane on right showing the rendered page.

---

## `09-themes.png`
**What:** Settings → Appearance showing the theme dropdown + live color preview.

**Setup:**
1. Press **Ctrl+,** → "Appearance" tab
2. Open the **Theme** dropdown so the 8 presets are visible (Dracula, Tokyo Night, Gruvbox, Nord, Catppuccin Mocha, One Dark, Solarized Dark, wmux-default)
3. The **Theme preview** box below shows the ANSI color swatches
4. Capture the dropdown + preview together.

Alt shot: pick a vivid theme (e.g. Dracula), close Settings, and capture the actual terminal recolored — even more convincing than the preview.

---

## `10-remote-phone.png`
**What:** The phone remote page open in mobile Safari, showing the rendered
terminal + reply box.

**Setup:**
1. Settings → Remote (phone) → **Enable** → Save. Copy the URL.
2. On your iPhone (same Tailscale account), open the URL in Safari.
3. Tap a tab that has Claude running → the rendered screen + key buttons +
   "Type a prompt" box are visible.
4. Take an iOS screenshot (Side + Volume Up). Crop the Safari chrome if you want
   a cleaner shot, or leave it to show it's genuinely on a phone.

Alt: capture the tab-list view first (colored state dots per tab) — it reads as
"glanceable agent state, now on mobile."

---

## Optional: animated demo

A short (10-20s) GIF showing the agent state ring flipping blue → green is the
**single most compelling visual** for the README. Record with ScreenToGif:
1. Position wmux window
2. Type a prompt to Claude
3. Record the 10-second window where you see "thinking → response streaming → settled"
4. Save as `assets/screenshots/demo-agent-state.gif`, reference in README.
