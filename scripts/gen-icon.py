"""
Generate wmux app icon as a 1024x1024 PNG with `>_w` prompt-style design.

Design:
- Square with rounded corners — like a chat bubble / terminal window
- Black/zinc-950 background (matches app theme)
- macOS-style traffic light dots in top-left (subtle decoration)
- Big monospace `>_w` text centered
  - `>` in primary blue
  - `_` (cursor) — animated in real UI but static here, white with subtle glow
  - `w` in bright white
- Subtle border / inner shadow for depth

Output: 1024x1024 PNG at src-tauri/icons/source.png
Then run `pnpm tauri icon scripts/source.png` (or via `bun x tauri icon`) to
regenerate all platform icons (.ico, .icns, .png variants).

Usage:
    python scripts/gen-icon.py
    bun x tauri icon src-tauri/icons/source.png
"""
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import os
import sys

SIZE = 1024
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src-tauri", "icons", "source.png")

# Colors (zinc-950 / shadcn dark palette)
BG_OUTER = (10, 10, 10)       # outside the icon (transparent in final)
BG_TERMINAL = (18, 18, 22)    # terminal window background
BG_TITLE = (24, 24, 28)        # title bar background
BORDER = (39, 39, 42)          # zinc-700

# Traffic lights — softened tones
DOT_RED = (239, 68, 68, 255)      # red-500
DOT_YELLOW = (234, 179, 8, 255)   # yellow-500
DOT_GREEN = (34, 197, 94, 255)    # green-500

# Text
PROMPT_COLOR = (96, 165, 250, 255)  # blue-400 — `>`
CURSOR_COLOR = (250, 250, 250, 255) # cursor underscore
LETTER_COLOR = (244, 244, 245, 255) # zinc-100 — `w`


def find_mono_font():
    """Try common monospace fonts on Windows. Fall back to PIL default."""
    candidates = [
        # JetBrains Mono if installed
        r"C:\Windows\Fonts\JetBrainsMono-Bold.ttf",
        r"C:\Users\LENOVO\AppData\Local\Microsoft\Windows\Fonts\JetBrainsMono-Bold.ttf",
        # Cascadia (default in Windows Terminal)
        r"C:\Windows\Fonts\CascadiaMono-Bold.ttf",
        r"C:\Windows\Fonts\CascadiaCode-Bold.ttf",
        # Consolas
        r"C:\Windows\Fonts\consola.ttf",
        r"C:\Windows\Fonts\consolab.ttf",  # bold variant
    ]
    for p in candidates:
        if os.path.exists(p):
            return p
    return None


def rounded_rectangle(draw, xy, radius, fill, outline=None, width=0):
    """Draw a rounded rectangle (Pillow ≥9.2 has this builtin)."""
    draw.rounded_rectangle(xy, radius=radius, fill=fill, outline=outline, width=width)


def main():
    # Start fully transparent
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Outer rounded square — the "terminal window"
    margin = 60
    radius = 180
    rounded_rectangle(
        draw,
        [margin, margin, SIZE - margin, SIZE - margin],
        radius=radius,
        fill=BG_TERMINAL + (255,) if len(BG_TERMINAL) == 3 else BG_TERMINAL,
        outline=BORDER + (255,) if len(BORDER) == 3 else BORDER,
        width=4,
    )

    # Title bar (slightly lighter) — top portion
    title_h = 140
    title_box = [margin, margin, SIZE - margin, margin + title_h]
    # Top corners rounded, bottom flat — emulate by drawing a slightly
    # smaller rounded rect then masking. Simpler: just draw a thin separator.
    draw.line(
        [(margin + 4, margin + title_h), (SIZE - margin - 4, margin + title_h)],
        fill=BORDER + (255,),
        width=3,
    )

    # Traffic lights — three dots
    dot_y = margin + title_h // 2
    dot_size = 40
    dot_gap = 28
    start_x = margin + 60
    for i, color in enumerate([DOT_RED, DOT_YELLOW, DOT_GREEN]):
        cx = start_x + i * (dot_size + dot_gap)
        draw.ellipse(
            [cx, dot_y - dot_size // 2, cx + dot_size, dot_y + dot_size // 2],
            fill=color,
        )

    # Main text: `>_w`
    font_path = find_mono_font()
    if not font_path:
        print("warn: no monospace font found, using PIL default (icon may look bad)", file=sys.stderr)
        font = ImageFont.load_default()
        font_size = 200
    else:
        # Tune size so `>_w` fills the body nicely
        font_size = 480
        font = ImageFont.truetype(font_path, font_size)

    # We'll draw each glyph separately so we can color them differently.
    # Layout: center-align all three glyphs horizontally.
    glyphs = [(">", PROMPT_COLOR), ("_", CURSOR_COLOR), ("w", LETTER_COLOR)]

    # Measure each glyph
    widths = []
    heights = []
    for ch, _ in glyphs:
        bbox = font.getbbox(ch)
        widths.append(bbox[2] - bbox[0])
        heights.append(bbox[3] - bbox[1])
    total_w = sum(widths) + 30 * (len(glyphs) - 1)  # small gap between glyphs
    max_h = max(heights)

    # Vertical center within the body area (below title bar)
    body_top = margin + title_h
    body_bottom = SIZE - margin
    body_center_y = (body_top + body_bottom) // 2
    text_top = body_center_y - max_h // 2 - 40  # small offset upward for visual balance

    text_x = (SIZE - total_w) // 2
    for (ch, color), w in zip(glyphs, widths):
        # Get bbox to anchor properly (since fonts have varying baseline offsets)
        bbox = font.getbbox(ch)
        # Special-case the underscore: drop it down to look like a cursor sitting on baseline
        if ch == "_":
            # Position bottom of underscore at the visual baseline of other letters
            draw.text(
                (text_x - bbox[0], text_top - bbox[1] + max_h // 4),
                ch,
                fill=color,
                font=font,
            )
        else:
            draw.text(
                (text_x - bbox[0], text_top - bbox[1]),
                ch,
                fill=color,
                font=font,
            )
        text_x += w + 30

    # Subtle inner glow on the cursor (`_`) — a slightly blurred copy
    # For simplicity, skip the glow effect (would need separate compositing).

    # Save
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    img.save(OUT, "PNG", optimize=True)
    print(f"Wrote {OUT} ({SIZE}x{SIZE})")
    print()
    print("Next: regenerate platform icons via tauri-cli:")
    print(f"  bun x tauri icon {os.path.relpath(OUT)}")


if __name__ == "__main__":
    main()
