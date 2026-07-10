#!/usr/bin/env python3
"""Generate build/icon.ico (and icon.png) — the Kerminal `K_` prompt mark.

A dark rounded tile with an accent-blue "K" and a rounded cursor underscore,
matching the app's titlebar logo. Run from the repo root:

    python scripts/make-icon.py

Requires Pillow and a bold monospace font (Consolas Bold ships with Windows).
"""
from PIL import Image, ImageDraw, ImageFont

SIZE = 512
BG = (13, 17, 23, 255)       # #0d1117  app background
FG = (88, 166, 255, 255)     # #58a6ff  accent
BORDER = (48, 54, 61, 255)   # #30363d  subtle edge
FONT_CANDIDATES = [
    "C:/Windows/Fonts/consolab.ttf",                                   # Windows (Consolas Bold)
    "/System/Library/Fonts/SFNSMono.ttf",                              # macOS
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",        # Debian/Ubuntu
    "/usr/share/fonts/dejavu/DejaVuSansMono-Bold.ttf",                 # Fedora/Arch
]

def load_font(size):
    import os
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    raise SystemExit(
        "No bold monospace font found. Install DejaVu Sans Mono, or edit "
        "FONT_CANDIDATES in scripts/make-icon.py."
    )

img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# Dark rounded tile with a subtle border.
r = int(SIZE * 0.20)
d.rounded_rectangle([3, 3, SIZE - 4, SIZE - 4], radius=r, fill=BG, outline=BORDER, width=6)

# "K" + a cursor underscore, drawn as one centered unit so it reads as a logo
# rather than two spaced monospace cells.
font = load_font(340)
kb = d.textbbox((0, 0), "K", font=font)
kw, kh = kb[2] - kb[0], kb[3] - kb[1]

cur_w = int(kw * 0.64)
cur_h = int(kh * 0.14)
gap = int(kw * 0.16)
group_w = kw + gap + cur_w

gx = (SIZE - group_w) // 2
ky = (SIZE - kh) // 2 - kb[1]
d.text((gx - kb[0], ky), "K", font=font, fill=FG)

baseline = ky + kb[3]                 # bottom of the capital K
cx0 = gx + kw + gap
d.rounded_rectangle(
    [cx0, baseline - cur_h, cx0 + cur_w, baseline],
    radius=cur_h // 2, fill=FG,
)

img.save("build/icon.png")
img.save("build/icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("wrote build/icon.png and build/icon.ico")
