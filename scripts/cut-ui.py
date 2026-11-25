"""Schneidet die UI-Grafiken aus dem Entwurf design/futurerunner-mockup.png (1672x941).

Aufruf:  python scripts/cut-ui.py      (benötigt Pillow)
Ausgabe: src/assets/ui/*.webp

Eingebrannte Texte werden entfernt, indem die Innenfläche aus einem sauberen
Stück desselben Materials neu gekachelt wird. Rahmen werden so geschnitten,
dass sie als 9-Slice (CSS border-image) skalieren. Koordinaten = Pixel im Entwurf.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SRC = Image.open(ROOT / 'design' / 'futurerunner-mockup.png').convert('RGBA')
OUT = ROOT / 'src' / 'assets' / 'ui'
OUT.mkdir(parents=True, exist_ok=True)


def save(img, name, q=88):
    img.save(OUT / f'{name}.webp', 'WEBP', quality=q, method=6)
    print(f'{name}.webp  {img.width}x{img.height}')


def tile(patch, w, h):
    """Kachelt ein Materialstück, jede zweite Kachel gespiegelt, damit keine harten Nähte entstehen."""
    out = Image.new('RGBA', (w, h))
    pw, ph = patch.size
    for j, y in enumerate(range(0, h, ph)):
        for i, x in enumerate(range(0, w, pw)):
            p = patch
            if i % 2:
                p = ImageOps.mirror(p)
            if j % 2:
                p = ImageOps.flip(p)
            out.paste(p, (x, y))
    return out


def refill(img, box, patch):
    """Ersetzt box (relativ zu img) durch gekacheltes Material."""
    x0, y0, x1, y1 = box
    img.paste(tile(patch, x1 - x0, y1 - y0), (x0, y0))
    return img


def clear_outside(img, thresh=26):
    """Dunklen Hintergrund, der von den Bildrändern aus erreichbar ist, transparent machen."""
    img = img.copy()
    w, h = img.size
    seeds = [(x, 0) for x in range(0, w, 6)] + [(x, h - 1) for x in range(0, w, 6)]
    seeds += [(0, y) for y in range(0, h, 6)] + [(w - 1, y) for y in range(0, h, 6)]
    for s in seeds:
        r, g, b, a = img.getpixel(s)
        if a and r + g + b < 3 * 40:
            ImageDraw.floodfill(img, s, (0, 0, 0, 0), thresh=thresh)
    return img


def rounded_hole(img, box, radius):
    mask = Image.new('L', img.size, 255)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=radius, fill=0)
    mask = mask.filter(ImageFilter.GaussianBlur(0.6))
    img.putalpha(Image.composite(img.getchannel('A'), Image.new('L', img.size, 0), mask))
    return img


def circle(img, cx, cy, r):
    c = img.crop((cx - r, cy - r, cx + r, cy + r))
    m = Image.new('L', (r * 8, r * 8), 0)
    ImageDraw.Draw(m).ellipse((0, 0, r * 8 - 1, r * 8 - 1), fill=255)
    c.putalpha(m.resize((2 * r, 2 * r), Image.LANCZOS))
    return c


def clean_key(box, clean_x, pad=11):
    """Taste ohne Beschriftung: linke/rechte Kappe bleiben, die Mitte wird aus einer sauberen Spalte gezogen."""
    k = SRC.crop(box)
    col = k.crop((clean_x, 0, clean_x + 1, k.height))
    k.paste(col.resize((k.width - 2 * pad, k.height)), (pad, 0))
    return k


# ── Orbit TV ────────────────────────────────────────────────────────────
TV = (1128, 64, 1660, 546)
tv = clear_outside(SRC.crop(TV))
# Glas (1192,148)-(1610,422) leicht nach innen versetzt ausschneiden: der Rahmen überdeckt die Videokante
rounded_hole(tv, (1192 - TV[0] + 3, 148 - TV[1] + 3, 1610 - TV[0] - 3, 422 - TV[1] - 3), radius=30)
key = clean_key((1280, 463, 1378, 501), clean_x=9)
key_on = clean_key((1393, 461, 1490, 505), clean_x=10)
# Eingebrannte Tasten im Gehäuse durch blanke ersetzen (auch den orangen Schein unter „ISS“),
# damit allein die echten Tasten den Zustand zeigen.
for y0, y1 in ((450, 462), (505, 522)):  # Creme ober- und unterhalb der Tastenleiste
    refill(tv, (1386 - TV[0], y0 - TV[1], 1497 - TV[0], y1 - TV[1]), SRC.crop((1290, y0, 1370, y1)))
tray = SRC.crop((1379, 466, 1391, 500))
refill(tv, (1386 - TV[0], 463 - TV[1], 1497 - TV[0], 503 - TV[1]), tray)
for x0, x1 in ((1280, 1378), (1393, 1490), (1504, 1612)):
    tv.paste(key.resize((x1 - x0, key.height)), (x0 - TV[0], 463 - TV[1]))
save(tv, 'tv-case')
save(key, 'tv-key')
save(key_on, 'tv-key-on')
save(circle(SRC, 1208, 482, 31), 'tv-knob')

# ── Metallpaneel (Hacker News, Programmanzeige) ─────────────────────────
PANEL = (1132, 543, 1658, 842)
panel = clear_outside(SRC.crop(PANEL))
panel_patch = SRC.crop((1200, 793, 1600, 816))
refill(panel, (20, 17, panel.width - 20, panel.height - 20), panel_patch)
save(panel, 'panel')

# ── Kapsel (Schnee) ─────────────────────────────────────────────────────
CHIP = (50, 490, 480, 558)
chip = clear_outside(SRC.crop(CHIP))
refill(chip, (30, 9, chip.width - 32, chip.height - 9), SRC.crop((372, 499, 446, 549)))
save(chip, 'chip')

# ── Vorschauleiste ──────────────────────────────────────────────────────
TAPE = (33, 738, 1118, 851)
tape = clear_outside(SRC.crop(TAPE))
refill(tape, (16, 14, tape.width - 16, tape.height - 14), panel_patch)
save(tape, 'tape')

# ── Kopfleiste ──────────────────────────────────────────────────────────
save(SRC.crop((0, 0, 474, 62)), 'bar-brand')          # Markenschild mit Logo und Schriftzug
save(SRC.crop((474, 0, 860, 62)), 'bar-light')        # Leuchtfuge mit Schraffur
save(SRC.crop((900, 0, 1140, 62)), 'bar-fill')        # glattes Metall, wird gekachelt
right = SRC.crop((1150, 0, 1672, 62))
refill(right, (60, 12, right.width - 34, 50), SRC.crop((1190, 12, 1270, 50)))
save(right, 'bar-actions')

# ── Fußleiste ───────────────────────────────────────────────────────────
foot = SRC.crop((0, 862, 1672, 930))
refill(foot, (44, 12, 1372, foot.height - 12), SRC.crop((820, 874, 1300, 918)))
save(foot, 'bar-foot')
