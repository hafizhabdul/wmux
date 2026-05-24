/**
 * Heuristic detection of the shell's current working directory by sniffing
 * PTY output for either:
 *   1. OSC 7 escape sequence — `\x1b]7;file://hostname/path\x07` (advanced
 *      prompts: starship, oh-my-posh, modern zsh/bash setups)
 *   2. PowerShell default prompt — `PS X:\path>` at line start
 *   3. cmd.exe default prompt — `X:\path>` at line start
 *
 * Not foolproof: a custom prompt that hides the cwd will defeat method 2/3,
 * and only OSC 7 covers that. Sufficient for `default PowerShell + cd`.
 */

// CSI: ESC [ ... letter
const ANSI_CSI = /\x1b\[[0-9;?]*[a-zA-Z]/g;
// OSC: ESC ] ... (BEL | ESC \)
const ANSI_OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
// Other escape sequences
const ANSI_OTHER = /\x1b[()*+][A-Z0-9]|\x1b[=>]/g;

function stripAnsi(s: string): string {
  return s.replace(ANSI_CSI, "").replace(ANSI_OSC, "").replace(ANSI_OTHER, "");
}

// OSC 7: \x1b]7;file://hostname/path\x07 (or ESC \)
const OSC7_RE = /\x1b\]7;file:\/\/[^/]*([^\x1b\x07]+)(?:\x07|\x1b\\)/;

// PowerShell default: `PS C:\Users\me\foo>` or `PS C:\Users\me\foo> ` at end of buffer
const PS_PROMPT_RE = /(?:^|\n|\r)PS ([A-Z]:[\\/][^\n\r>]*?)>\s*$/;

// cmd.exe default: `C:\Users\me\foo>` at end of buffer
const CMD_PROMPT_RE = /(?:^|\n|\r)([A-Z]:[\\/][^\n\r>]*?)>\s*$/;

function decodeOscPath(p: string): string {
  // OSC 7 sends URL-encoded path. Decode common escapes.
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

function normalize(p: string): string {
  // Trim trailing slashes/backslashes, collapse to backslash on Windows
  let s = p.trim();
  s = s.replace(/^\/+/, ""); // strip leading slash from osc7 file://host/PATH
  s = s.replace(/\//g, "\\");
  s = s.replace(/\\+$/, "");
  return s;
}

export class CwdDetector {
  private buffer = "";
  private lastDetected: string | null = null;

  /**
   * Feed a chunk of raw PTY bytes (decoded as text), return new cwd if
   * different from last detected, or null if no change.
   */
  feed(chunk: string): string | null {
    // OSC 7 detection uses RAW chunk (we need the escape sequences)
    const osc = (this.buffer + chunk).match(OSC7_RE);
    if (osc && osc[1]) {
      const path = normalize(decodeOscPath(osc[1]));
      if (path && path !== this.lastDetected) {
        this.lastDetected = path;
        this.buffer = "";
        return path;
      }
    }

    // Strip ANSI for prompt regex
    this.buffer = (this.buffer + stripAnsi(chunk)).slice(-512);

    const ps = this.buffer.match(PS_PROMPT_RE);
    if (ps && ps[1]) {
      const path = normalize(ps[1]);
      if (path && path !== this.lastDetected) {
        this.lastDetected = path;
        return path;
      }
    }

    const cmd = this.buffer.match(CMD_PROMPT_RE);
    if (cmd && cmd[1]) {
      const path = normalize(cmd[1]);
      // Don't match "PS X:\..." as cmd prompt
      if (
        path &&
        !this.buffer.match(/PS [A-Z]:[\\/][^\n\r>]*?>\s*$/) &&
        path !== this.lastDetected
      ) {
        this.lastDetected = path;
        return path;
      }
    }

    return null;
  }

  reset(): void {
    this.buffer = "";
    this.lastDetected = null;
  }
}
