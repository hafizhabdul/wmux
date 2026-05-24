"""
Generate a hero banner for the README — 1280x400 with logo + name + tagline.
Mirrors the icon style: terminal-window aesthetic on dark zinc background.
"""
from PIL import Image, ImageDraw, ImageFont
import os

W, H = 1280, 400
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "banner.png")

BG = (10, 10, 11)               # zinc-950
PANEL = (24, 24, 27)             # zinc-900
BORDER = (39, 39, 42)            # zinc-800
PROMPT = (96, 165, 250)          # blue-400
CURSOR = (250, 250, 250)
LETTER = (244, 244, 245)
TITLE = (244, 244, 245)
TAGLINE = (161, 161, 170)        # zinc-400

# State-color dots (matches in-app agent state palette)
DOT_RED = (239, 68, 68)
DOT_YELLOW = (234, 179, 8)
DOT_GREEN = (34, 197, 94)


def find_mono_font():
    for p in [
        r"C:\Windows\Fonts\JetBrainsMono-Bold.ttf",
        r"C:\Windows\Fonts\CascadiaMono-Bold.ttf",
        r"C:\Windows\Fonts\CascadiaCode-Bold.ttf",
        r"C:\Windows\Fonts\consolab.ttf",
        r"C:\Windows\Fonts\consola.ttf",
    ]:
        if os.path.exists(p):
            return p
    return None


def find_sans_font():
    for p in [
        r"C:\Windows\Fonts\segoeuib.ttf",  # Segoe UI Bold
        r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ]:
        if os.path.exists(p):
            return p
    return None


def main():
    img = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(img)

    # Big terminal window on the left side
    panel_x0, panel_y0, panel_x1, panel_y1 = 60, 60, 460, 340
    radius = 24
    draw.rounded_rectangle(
        [panel_x0, panel_y0, panel_x1, panel_y1],
        radius=radius,
        fill=PANEL,
        outline=BORDER,
        width=2,
    )
    # Title bar separator
    draw.line(
        [(panel_x0 + 8, panel_y0 + 44), (panel_x1 - 8, panel_y0 + 44)],
        fill=BORDER,
        width=2,
    )
    # Traffic lights
    dot_y = panel_y0 + 22
    dot_size = 12
    for i, color in enumerate([DOT_RED, DOT_YELLOW, DOT_GREEN]):
        cx = panel_x0 + 20 + i * 22
        draw.ellipse(
            [cx, dot_y - dot_size // 2, cx + dot_size, dot_y + dot_size // 2],
            fill=color,
        )

    # `>_w` text inside panel
    mono_path = find_mono_font()
    if mono_path:
        font = ImageFont.truetype(mono_path, 140)
    else:
        font = ImageFont.load_default()

    # Center text in panel body
    body_x_center = (panel_x0 + panel_x1) // 2
    body_y_center = (panel_y0 + 44 + panel_y1) // 2 - 10

    glyphs = [(">", PROMPT), ("_", CURSOR), ("w", LETTER)]
    widths = []
    for ch, _ in glyphs:
        bbox = font.getbbox(ch)
        widths.append(bbox[2] - bbox[0])
    total_w = sum(widths) + 10 * (len(glyphs) - 1)
    text_x = body_x_center - total_w // 2

    for (ch, color), w in zip(glyphs, widths):
        bbox = font.getbbox(ch)
        if ch == "_":
            draw.text(
                (text_x - bbox[0], body_y_center - bbox[1] - 20),
                ch,
                fill=color,
                font=font,
            )
        else:
            draw.text(
                (text_x - bbox[0], body_y_center - bbox[3] // 2 - bbox[1]),
                ch,
                fill=color,
                font=font,
            )
        text_x += w + 10

    # Right side: title + tagline
    sans_path = find_sans_font()
    title_font = ImageFont.truetype(sans_path, 96) if sans_path else font
    tagline_font = ImageFont.truetype(sans_path, 24) if sans_path else font

    rx = 520
    # Title "wmux"
    draw.text((rx, 110), "wmux", fill=TITLE, font=title_font)

    # Tagline (two lines)
    line1 = "AI-aware terminal multiplexer"
    line2 = "for Windows — knows when your agents need you."
    draw.text((rx, 230), line1, fill=TAGLINE, font=tagline_font)
    draw.text((rx, 268), line2, fill=TAGLINE, font=tagline_font)

    # Tiny version/status line
    mini_font = ImageFont.truetype(sans_path, 16) if sans_path else font
    draw.text(
        (rx, 320),
        "v0.1.0 · MIT · Tauri + Rust + React",
        fill=(82, 82, 91),
        font=mini_font,
    )

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    img.save(OUT, "PNG", optimize=True)
    print(f"Wrote {OUT} ({W}x{H})")


if __name__ == "__main__":
    main()
