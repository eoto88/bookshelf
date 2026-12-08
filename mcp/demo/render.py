"""Turns demo/transcript.json (real MCP calls, see record.ts) into docs/screenshots/mcp-demo.gif.

    python3 demo/render.py      (from mcp/, needs Pillow)
"""
import json
import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).parent
OUT = HERE.parent.parent / "docs" / "screenshots" / "mcp-demo.gif"

W, H = 1000, 540
PAD_X, TOP, BAR = 22, 56, 38
FONT = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", 15)
BOLD = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", 15)
LINE_H = 21
CHAR_W = FONT.getlength("m")
COLS = int((W - 2 * PAD_X) / CHAR_W)
ROWS = (H - TOP - 14) // LINE_H

# Wood-and-brass palette of the app, dark variant.
COLORS = {
    "bg": "#1b1612", "bar": "#2b221a", "title": "#d9a441", "subtitle": "#9c8f7d",
    "caption": "#7fa7b8", "prompt": "#d9a441", "request": "#f2e6d0",
    "text": "#e8dcc8", "dim": "#9c8f7d", "accent": "#d9a441", "ok": "#8fbf6a", "err": "#e07a5f", "warn": "#e6c36a",
}


def wrap(style, text, indent=4):
    """Splits a line to the terminal width, continuation lines indented."""
    lead = len(text) - len(text.lstrip(" "))
    parts = textwrap.wrap(text, COLS, subsequent_indent=" " * (lead + indent), drop_whitespace=False) or [""]
    return [(style, p.rstrip()) for p in parts]


def frame(lines, cursor=False):
    img = Image.new("RGB", (W, H), COLORS["bg"])
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, BAR], fill=COLORS["bar"])
    for i, c in enumerate(("#e07a5f", "#e6c36a", "#8fbf6a")):
        d.ellipse([16 + i * 20, 13, 28 + i * 20, 25], fill=c)
    d.text((86, 10), "bookshelf MCP server", font=BOLD, fill=COLORS["title"])
    d.text((86 + BOLD.getlength("bookshelf MCP server  "), 10),
           "· real calls over stdio · demo library · scripted client", font=FONT, fill=COLORS["subtitle"])
    visible = lines[-ROWS:]
    y = TOP
    for style, text in visible:
        font = BOLD if style in ("prompt", "caption") else FONT
        if style == "prompt":  # "→ tool { args }": arrow in brass, request in light
            d.text((PAD_X, y), "→", font=BOLD, fill=COLORS["prompt"])
            d.text((PAD_X + 2 * CHAR_W, y), text[2:], font=FONT, fill=COLORS["request"])
        else:
            d.text((PAD_X, y), text, font=font, fill=COLORS[style])
        y += LINE_H
    if cursor and visible:
        style, text = visible[-1]
        x = PAD_X + FONT.getlength(text) + 2
        d.rectangle([x, y - LINE_H + 3, x + CHAR_W - 1, y - 3], fill=COLORS["request"])
    return img


def main():
    steps = json.loads((HERE / "transcript.json").read_text())
    frames, durations = [], []
    lines = []

    def add(ms, cursor=False):
        frames.append(frame(lines, cursor))
        durations.append(ms)

    add(700)
    for i, step in enumerate(steps):
        if i:
            lines.append(("text", ""))
        lines.append(("caption", f"# {step['caption']}"))
        add(500)
        # Type the request a few characters at a time.
        request = "→ " + step["request"]
        typed = [("prompt", "")]
        lines.extend(typed)
        for n in range(2, len(request) + 4, 4):
            shown = wrap("prompt", request[:n], indent=2)
            del lines[-len(typed):]
            typed = [("prompt", shown[0][1])] + [("request", t) for _, t in shown[1:]]
            lines.extend(typed)
            add(28, cursor=True)
        add(450)
        for style, text in step["lines"]:
            for part in wrap(style, text):
                lines.append(part)
            add(110)
        add(2600 if i < len(steps) - 1 else 5000)

    # Fixed palette shared by all frames: smaller file, no colour flicker.
    palette = frames[-1].quantize(colors=32, method=Image.Quantize.MEDIANCUT)
    images = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    images[0].save(OUT, save_all=True, append_images=images[1:], duration=durations, loop=0, optimize=True, disposal=1)
    print(f"{OUT.relative_to(HERE.parent.parent)}: {len(images)} frames, {sum(durations) / 1000:.1f} s, {OUT.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
