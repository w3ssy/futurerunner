#!/usr/bin/env python3
"""
Erzeugt aus den Greenscreen-Sheets in design/assets/scene2d/sprites/
  gull-fly.png  (8×2 Flugposen, Seitenansicht, Blick nach rechts)
  gull-sit.png  (4×2 Sitzposen: stehen, ducken, sitzen, rufen – zwei Varianten je Pose)
zwei kompakte WebP-Streifen mit transparentem Hintergrund:

  src/assets/scene2d/sprites/gull-fly.webp  (FLY_ORDER-Frames, nach Flügelstellung sortiert:
                                            Frame 0 = Flügel ganz unten … letzter = ganz oben)
  src/assets/scene2d/sprites/gull-sit.webp  (4 Frames: stehen, ducken, sitzen, sitzen+rufen)

Flug-Frames sind am Schnabel ausgerichtet (Körper bleibt beim Flügelschlag ruhig),
Sitz-Frames auf gemeinsamer Fuß-Bodenlinie und gleicher Brustlinie.
"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'design' / 'assets' / 'scene2d' / 'sprites'
OUT = ROOT / 'src' / 'assets' / 'scene2d' / 'sprites'
CACHE = ROOT / 'design' / '.cache'
CACHE.mkdir(parents=True, exist_ok=True)

# Maßstab des Sitz-Sheets; das Flug-Sheet wird auf dieselbe Körperlänge normiert
SCALE = 0.36
FLY_BODY_LEN = 204  # Schwanz → Schnabel im fertigen Flug-Frame (px)
PAD = 3


def key_sheet(path: Path, cols: int, rows: int):
    """Stellt alle Vögel eines Sheets frei und liefert sie in Leserichtung (Zeile für Zeile)."""
    im = np.asarray(Image.open(path).convert('RGB'), dtype=np.float32)
    H, W, _ = im.shape
    r, g, b = im[..., 0], im[..., 1], im[..., 2]
    rb = np.maximum(r, b)
    gn = g - rb
    bg = (gn > 30) & (g > 90)
    fg = nd.binary_opening(~bg, iterations=2)
    lab, n = nd.label(fg)
    sizes = nd.sum(fg, lab, range(1, n + 1))
    coms = nd.center_of_mass(fg, lab, range(1, n + 1))
    cells: dict[int, np.ndarray] = {}
    for k in range(n):
        if sizes[k] < 400:
            continue
        cy, cx = coms[k]
        cell = int(cy // (H / rows)) * cols + int(cx // (W / cols))
        m = lab == (k + 1)
        cells[cell] = m if cell not in cells else (cells[cell] | m)

    # Weiche Kante + Grünstich (Spill) entfernen
    alpha_all = np.zeros((H, W), np.float32)
    out = []
    for idx in range(cols * rows):
        m = cells[idx]
        m = nd.binary_fill_holes(m)
        dist = nd.distance_transform_edt(m)
        a = m.astype(np.float32)
        edge = m & (dist <= 3)
        a = np.where(edge, np.minimum(a, np.clip(1.0 - (gn - 8.0) / 40.0, 0.0, 1.0)), a)
        a = np.clip(nd.gaussian_filter(a, 0.6), 0, 1)
        a = np.where(a < 0.05, 0, a)
        g2 = np.where(gn > 2.0, np.minimum(g, rb + 2.0), g)
        rgba = np.stack([r, g2, b, a * 255.0], -1).clip(0, 255).astype(np.uint8)
        ys, xs = np.nonzero(a > 0.06)
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        crop = rgba[y0:y1, x0:x1]
        out.append(crop)
        alpha_all += a
    return out


def beak_tip(rgba: np.ndarray):
    """Rechtester Punkt des gelben Schnabels."""
    r, g, b, a = [rgba[..., i].astype(np.float32) for i in range(4)]
    yellow = (a > 128) & (r > 150) & (g > 110) & (b < 110) & (r - b > 70)
    ys, xs = np.nonzero(yellow)
    i = np.argmax(xs)
    return float(xs[i]), float(ys[i])


def chest_and_base(rgba: np.ndarray):
    """Unterkante (Füße) und Brust-Vorderkante im unteren Körperdrittel (ohne Schnabel)."""
    a = rgba[..., 3] > 100
    ys, xs = np.nonzero(a)
    base = float(ys.max())
    h = base - ys.min()
    band = a[int(base - h * 0.45):int(base - h * 0.15)]
    bx = np.nonzero(band.any(0))[0]
    return float(bx.max()), base


def layout(items, scale: float):
    """items: [(rgba, ankerpunkt)] → gemeinsame Framegröße und Ankerposition (alles ganzzahlig)."""
    l = t = r = b = 0.0
    for rgba, (ax, ay) in items:
        h, w = rgba.shape[:2]
        l, t = max(l, ax * scale), max(t, ay * scale)
        r, b = max(r, (w - ax) * scale), max(b, (h - ay) * scale)
    fw = int(np.ceil(l + r)) + 2 * PAD
    fh = int(np.ceil(t + b)) + 2 * PAD
    fw += fw % 2
    fh += fh % 2
    return fw, fh, (PAD + int(np.ceil(l)), PAD + int(np.ceil(t)))


def body_len(rgba: np.ndarray) -> float:
    """Schwanzspitze → Schnabelspitze (Quellpixel), gemessen im Band um die Schnabelhöhe."""
    bx, by = beak_tip(rgba)
    band = (rgba[..., 3] > 100)[int(by) - 10:int(by) + 60]
    return bx - float(np.nonzero(band.any(0))[0].min())


def place(rgba: np.ndarray, fw: int, fh: int, src_pt, dst_pt, scale: float) -> Image.Image:
    img = Image.fromarray(rgba, 'RGBA')
    img = img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)
    frame = Image.new('RGBA', (fw, fh), (0, 0, 0, 0))
    ox = round(dst_pt[0] - src_pt[0] * scale)
    oy = round(dst_pt[1] - src_pt[1] * scale)
    frame.alpha_composite(img, (ox, oy))
    # Beschnitt prüfen
    if ox < 0 or oy < 0 or ox + img.width > fw or oy + img.height > fh:
        print(f'  ! Frame beschnitten: off=({ox},{oy}) size={img.size} frame={fw}x{fh}')
    return frame


def wing_height(rgba: np.ndarray) -> float:
    """Höhe der Flügelspitzen relativ zum Schnabel (positiv = oben)."""
    bx, by = beak_tip(rgba)
    a = rgba[..., 3] > 100
    ys, xs = np.nonzero(a)
    top = ys.min()
    bottom = ys.max()
    # Flügel unten: Unterkante deutlich unter dem Körper
    return (by - top) - max(0.0, (bottom - by) - 120) * 1.5


def strip(frames: list[Image.Image]) -> Image.Image:
    fw, fh = frames[0].size
    s = Image.new('RGBA', (fw * len(frames), fh), (0, 0, 0, 0))
    for i, f in enumerate(frames):
        s.alpha_composite(f, (i * fw, 0))
    return s


def main():
    fly = key_sheet(SRC / 'gull-fly.png', 8, 2)
    sit = key_sheet(SRC / 'gull-sit.png', 4, 2)

    # Flug: nach Flügelhöhe sortieren (unten → oben). Fast identische Hochposen zusammenfassen.
    hs = [(wing_height(f), i) for i, f in enumerate(fly)]
    hs.sort()
    print('  Flügelhöhen:', [(i, round(h)) for h, i in hs])
    order = []
    for h, i in hs:
        if order and abs(h - hs[[j for _, j in hs].index(order[-1])][0]) < 12:
            continue
        order.append(i)
    print('  Flug-Reihenfolge (Sheet-Index):', order)
    items = [(fly[i], beak_tip(fly[i])) for i in order]
    fly_scale = FLY_BODY_LEN / float(np.median([body_len(f) for f in fly]))
    print(f'  Flug-Maßstab {fly_scale:.3f}')
    FLY_W, FLY_H, fa = layout(items, fly_scale)
    fly_frames = [place(rgba, FLY_W, FLY_H, pt, fa, fly_scale) for rgba, pt in items]
    print(f'  Flug-Frame {FLY_W}x{FLY_H}, Schnabel bei {fa}')

    # Sitz: obere Zeile (stehen, ducken, sitzen, rufen)
    items = [(sit[i], chest_and_base(sit[i])) for i in range(4)]
    SIT_W, SIT_H, sa = layout(items, SCALE)
    sit_frames = [place(rgba, SIT_W, SIT_H, pt, sa, SCALE) for rgba, pt in items]
    print(f'  Sitz-Frame {SIT_W}x{SIT_H}, Brust/Fuß bei {sa}')

    fs, ss = strip(fly_frames), strip(sit_frames)
    fs.save(OUT / 'gull-fly.webp', 'WEBP', quality=90, method=6)
    ss.save(OUT / 'gull-sit.webp', 'WEBP', quality=90, method=6)
    print(f'  gull-fly.webp {fs.size} {(OUT / "gull-fly.webp").stat().st_size // 1024} KB')
    print(f'  gull-sit.webp {ss.size} {(OUT / "gull-sit.webp").stat().st_size // 1024} KB')

    # Vorschau auf Himmelblau und Nachtblau
    pw = max(fs.width, ss.width)
    prev = Image.new('RGBA', (pw, (FLY_H + SIT_H) * 2), (150, 180, 205, 255))
    ImageDraw.Draw(prev).rectangle([0, FLY_H + SIT_H, pw, prev.height], fill=(14, 22, 36, 255))
    for k in range(2):
        y = k * (FLY_H + SIT_H)
        prev.alpha_composite(fs, (0, y))
        prev.alpha_composite(ss, (0, y + FLY_H))
    prev.convert('RGB').save(CACHE / 'gull-sheet-preview.png')
    print(f'  Vorschau: {CACHE / "gull-sheet-preview.png"}')


if __name__ == '__main__':
    main()
