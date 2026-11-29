#!/usr/bin/env python3
"""
Erzeugt aus den sauberen Posen in design/assets/scene2d/sprites/cat-idle.png
(Frame 1 = stehend, Frame 4 = sitzend) drei perfekt ausgerichtete, kompakte
WebP-Sprite-Sheets mit identischer Pfoten-Bodenlinie und null Wackeln:

  src/assets/scene2d/sprites/cat-walk.webp   (8 Frames × 160×120 = 1280×120, echter 4-Bein-Gang)
  src/assets/scene2d/sprites/cat-stand.webp  (1 Frame  × 160×120)
  src/assets/scene2d/sprites/cat-sit.webp    (6 Frames × 160×120 = 960×120, sanftes Schwanzwedeln)
"""
import math
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'design' / 'assets' / 'scene2d' / 'sprites' / 'cat-idle.png'
OUT = ROOT / 'src' / 'assets' / 'scene2d' / 'sprites'
CACHE = ROOT / 'design' / '.cache'
OUT.mkdir(parents=True, exist_ok=True)
CACHE.mkdir(parents=True, exist_ok=True)

FRAME_W, FRAME_H = 160, 120
BASELINE_Y = 114


def chroma_clean(im: Image.Image, box) -> Image.Image:
    crop = im.crop(box).convert('RGB')
    arr = np.asarray(crop, dtype=np.float32)
    ch, cw, _ = arr.shape
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    rb = np.maximum(r, b)
    gn = g - rb
    bg_cand = (gn > 18) & (g > 45)
    seed = np.zeros((ch, cw), bool)
    seed[0, :] = bg_cand[0, :]
    seed[-1, :] = bg_cand[-1, :]
    seed[:, 0] = bg_cand[:, 0]
    seed[:, -1] = bg_cand[:, -1]
    bg = nd.binary_propagation(seed, mask=bg_cand | seed, structure=np.ones((3, 3)))
    fg = nd.binary_opening(~bg, iterations=1)
    lab, n = nd.label(fg)
    if n:
        sizes = nd.sum(fg, lab, range(1, n + 1))
        fg = lab == (int(np.argmax(sizes)) + 1)
    dist_in = nd.distance_transform_edt(fg)
    alpha = fg.astype(np.float32)
    alpha = np.where(fg & (dist_in <= 4), np.minimum(alpha, np.clip(1.0 - (gn - 6.0) / 36.0, 0.0, 1.0)), alpha)
    alpha = np.clip(nd.gaussian_filter(alpha, 0.5), 0.0, 1.0)
    alpha = np.where(alpha < 0.04, 0.0, alpha)
    out_g = np.where(gn > 4.0, np.minimum(g, rb + 2.0), g)
    rgba = np.stack([r, out_g, b, alpha * 255.0], axis=-1).clip(0, 255).astype(np.uint8)
    ys, xs = np.nonzero(rgba[..., 3] > 16)
    return Image.fromarray(rgba[max(0, ys.min() - 2):ys.max() + 3, max(0, xs.min() - 2):xs.max() + 3], 'RGBA')


def poly_mask(size, pts, feather=6.0) -> np.ndarray:
    m = Image.new('L', size, 0)
    ImageDraw.Draw(m).polygon(pts, fill=255)
    arr = np.asarray(m, dtype=np.float32) / 255.0
    if feather > 0:
        arr = nd.gaussian_filter(arr, feather)
    return arr


def cut_part(rgba: np.ndarray, mask: np.ndarray, darken=1.0) -> Image.Image:
    out = rgba.astype(np.float32).copy()
    if darken != 1.0:
        out[..., :3] *= darken
    out[..., 3] = np.clip(out[..., 3] * mask, 0, 255)
    return Image.fromarray(out.clip(0, 255).astype(np.uint8), 'RGBA')


def place_rotated(canvas: Image.Image, part: Image.Image, pivot: tuple[float, float], deg: float, dx=0.0, dy=0.0):
    """Dreht `part` um `pivot` (in Part-Koordinaten) und setzt ihn mit (dx, dy) aufs Canvas."""
    pw, ph = part.size
    # Auf Canvas-Größe mit Pivot an (px, py) platzieren, dann um Pivot drehen
    px, py = pivot
    rad = math.radians(-deg)  # PIL rotate ist gegen den Uhrzeigersinn; wir nutzen +deg = nach vorne/rechts schwingen
    c, s = math.cos(rad), math.sin(rad)
    # Affine Rückwärts-Matrix für PIL.Image.transform (Ziel → Quelle)
    # Wir wollen Punkt (px, py) auf (px + dx, py + dy) abbilden und um deg drehen
    tx, ty = px + dx, py + dy
    # src = R^-1 * (dst - t) + p
    a = c
    b = s
    cc = px - a * tx - b * ty
    d = -s
    e = c
    ff = py - d * tx - e * ty
    warped = part.transform(canvas.size, Image.AFFINE, (a, b, cc, d, e, ff), resample=Image.BICUBIC)
    canvas.alpha_composite(warped)


def fit_to_frame(im: Image.Image, ref_scale: float, foot_y_src: float) -> Image.Image:
    """Skaliert mit festem ref_scale und setzt foot_y_src exakt auf BASELINE_Y (zentriert in x)."""
    nw = max(1, round(im.width * ref_scale))
    nh = max(1, round(im.height * ref_scale))
    scaled = im.resize((nw, nh), Image.LANCZOS)
    frame = Image.new('RGBA', (FRAME_W, FRAME_H), (0, 0, 0, 0))
    # Horizontal am Schwerpunkt/Mitte ausrichten
    arr = np.asarray(scaled)[..., 3]
    ys, xs = np.nonzero(arr > 20)
    if len(xs):
        cx = (xs.min() + xs.max()) / 2.0
    else:
        cx = nw / 2.0
    ox = round(FRAME_W * 0.5 - cx)
    oy = round(BASELINE_Y - foot_y_src * ref_scale)
    frame.alpha_composite(scaled, (ox, oy))
    return frame


def build_walk_and_stand(stand: Image.Image):
    """
    Segmentiert Schwanz, 4 Beine und Rumpf aus der gestochen scharfen stehenden Katze (1070×662)
    und erzeugt 8 geschmeidige, wackelfreie Geh-Frames (echter diagonaler 4-Bein-Gang).
    """
    sw, sh = stand.size
    arr = np.asarray(stand)

    # Arbeitsfläche mit etwas Rand, damit schwingende Pfoten & Schwanz nie beschnitten werden
    pad_l, pad_t, pad_r, pad_b = 120, 100, 120, 100
    cw, ch = sw + pad_l + pad_r, sh + pad_t + pad_b
    padded = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
    padded.alpha_composite(stand, (pad_l, pad_t))
    parr = np.asarray(padded)

    def P(pts):
        return [(x + pad_l, y + pad_t) for x, y in pts]

    # Masken für Körperteile (exakt an cat-stand-grid.png 1070×662 abgelesen)
    m_tail = poly_mask((cw, ch), P([
        (-20, 180), (298, 195), (275, 315), (225, 420), (160, 560), (-20, 560),
    ]), feather=7.0)

    # Hinteres (nahes) Hinterbein: links (x 195..365, ab Hüfte y=340)
    m_hind_near = poly_mask((cw, ch), P([
        (240, 345), (380, 345), (365, 470), (315, 675), (185, 675), (195, 445),
    ]), feather=8.0)

    # Fernes Hinterbein: rechts daneben (x 360..560, ab y=365)
    m_hind_far = poly_mask((cw, ch), P([
        (365, 365), (555, 395), (565, 665), (355, 665), (365, 465),
    ]), feather=8.0)

    # Nahes Vorderbein: x 685..835, ab Schulter y=345
    m_front_near = poly_mask((cw, ch), P([
        (680, 345), (812, 345), (816, 575), (842, 675), (690, 675), (685, 455),
    ]), feather=8.0)

    # Rumpf + Kopf (alles minus Schwanz & untere Beine, weiche Hüft-/Schulter-Übergänge!)
    legs_lower = np.maximum.reduce([
        poly_mask((cw, ch), P([(180, 415), (565, 415), (565, 680), (180, 680)]), feather=10.0),
        poly_mask((cw, ch), P([(680, 412), (900, 412), (900, 680), (680, 680)]), feather=10.0),
    ])
    m_body = np.clip(1.0 - np.maximum(m_tail, legs_lower), 0.0, 1.0)

    tail_img = cut_part(parr, m_tail)
    hind_near_img = cut_part(parr, m_hind_near)
    hind_far_img = cut_part(parr, m_hind_far, darken=0.88)
    front_near_img = cut_part(parr, m_front_near)
    # Für das ferne Vorderbein nutzen wir das saubere nahe Vorderbein leicht abgedunkelt → beide Vorderbeine komplett frei!
    front_far_img = cut_part(parr, m_front_near, darken=0.78)
    body_img = cut_part(parr, m_body)

    # Gelenk-Pivots (in gepaddeten Koordinaten)
    piv_tail = (284 + pad_l, 248 + pad_t)
    piv_hn = (325 + pad_l, 358 + pad_t)
    piv_hf = (412 + pad_l, 368 + pad_t)
    piv_fn = (754 + pad_l, 355 + pad_t)
    piv_ff = (754 + pad_l, 355 + pad_t)  # wird per dx=+34 an die vordere Schulter gesetzt

    # Fester Maßstab: Zielhöhe ~74 px für die stehende Katze (auf 160×120 Frame)
    ref_scale = 76.0 / sh
    foot_y_padded = (sh - 4) + pad_t

    # 8 Walk-Frames: echter diagonaler Katzen-Passgang (Phase φ = 0..2π)
    #  - Vorderbein nah (fn) & Hinterbein fern (hf) schwingen zusammen
    #  - Vorderbein fern (ff) & Hinterbein nah (hn) schwingen genau gegenphasig (+π)
    #  - Beim Vorwärtsschwingen (cos(φ) > 0) hebt sich die Pfote leicht an (dy < 0)
    walk_frames = []
    for i in range(8):
        phi = (i / 8.0) * math.tau
        # Beinwinkel (Grad: negativ = nach vorne rechts strecken, positiv = nach hinten abstoßen)
        a_fn = -math.sin(phi) * 23.0
        a_ff = -math.sin(phi + math.pi) * 23.0
        a_hf = -math.sin(phi + 0.45) * 20.0
        a_hn = -math.sin(phi + math.pi + 0.45) * 20.0

        # Pfote anheben in der Schwungphase (wenn Bein nach vorn wandert)
        lift_fn = -max(0.0, math.cos(phi)) * 28.0
        lift_ff = -max(0.0, math.cos(phi + math.pi)) * 28.0
        lift_hf = -max(0.0, math.cos(phi + 0.45)) * 24.0
        lift_hn = -max(0.0, math.cos(phi + math.pi + 0.45)) * 24.0

        # Leichtes organisches Körper-Wippen (doppelte Frequenz: 2 Schritte je Zyklus)
        bob = math.sin(phi * 2.0) * 10.0
        # Sanftes Schwanz-Wiegen
        a_tail = -8.0 + math.sin(phi) * 11.0

        canvas = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
        # Zuerst ferne Beine (hinter dem Körper)
        place_rotated(canvas, hind_far_img, piv_hf, a_hf, dx=-18, dy=bob * 0.6 + lift_hf)
        place_rotated(canvas, front_far_img, piv_ff, a_ff, dx=32, dy=bob * 0.6 + lift_ff - 8)
        # Schwanz + Rumpf
        place_rotated(canvas, tail_img, piv_tail, a_tail, dx=0, dy=bob)
        canvas.alpha_composite(body_img, (0, round(bob)))
        # Nahe Beine (vor dem Körper)
        place_rotated(canvas, hind_near_img, piv_hn, a_hn, dx=0, dy=bob * 0.6 + lift_hn)
        place_rotated(canvas, front_near_img, piv_fn, a_fn, dx=0, dy=bob * 0.6 + lift_fn)

        walk_frames.append(fit_to_frame(canvas, ref_scale, foot_y_padded))

    stand_frame = fit_to_frame(padded, ref_scale, foot_y_padded)
    return walk_frames, stand_frame, ref_scale


def build_sit(sit: Image.Image, ref_scale: float):
    """Erzeugt 6 ruhige Sitz-Frames mit sanftem Schwanzwedeln bei exakt gleicher Größe & Bodenlinie."""
    sw, sh = sit.size
    pad_l, pad_t, pad_r, pad_b = 110, 80, 80, 80
    cw, ch = sw + pad_l + pad_r, sh + pad_t + pad_b
    padded = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
    padded.alpha_composite(sit, (pad_l, pad_t))
    parr = np.asarray(padded)

    def P(pts):
        return [(x + pad_l, y + pad_t) for x, y in pts]

    # Schwanz links (x 0..315, y 435..740), Wurzel bei (308, 675)
    m_tail = poly_mask((cw, ch), P([
        (-20, 420), (312, 440), (312, 745), (-20, 745),
    ]), feather=8.0)
    m_body = np.clip(1.0 - m_tail, 0.0, 1.0)
    tail_img = cut_part(parr, m_tail)
    body_img = cut_part(parr, m_body)
    piv_tail = (305 + pad_l, 668 + pad_t)
    foot_y_padded = (sh - 6) + pad_t

    frames = []
    for i in range(6):
        phi = (i / 6.0) * math.tau
        a_tail = math.sin(phi) * 11.0
        canvas = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
        place_rotated(canvas, tail_img, piv_tail, a_tail, dx=0, dy=0)
        canvas.alpha_composite(body_img, (0, 0))
        frames.append(fit_to_frame(canvas, ref_scale, foot_y_padded))
    return frames


def pack_strip(frames: list[Image.Image]) -> Image.Image:
    strip = Image.new('RGBA', (FRAME_W * len(frames), FRAME_H), (0, 0, 0, 0))
    for i, f in enumerate(frames):
        strip.alpha_composite(f, (i * FRAME_W, 0))
    return strip


def main():
    im = Image.open(SRC)
    w, h = im.size
    stand = chroma_clean(im, (0, 0, int(w * 0.27), h))
    sit = chroma_clean(im, (int(w * 0.75), 0, w, h))

    walk_frames, stand_frame, ref_scale = build_walk_and_stand(stand)
    sit_frames = build_sit(sit, ref_scale)

    walk_strip = pack_strip(walk_frames)
    sit_strip = pack_strip(sit_frames)

    walk_strip.save(OUT / 'cat-walk.webp', 'WEBP', quality=92, method=6)
    stand_frame.save(OUT / 'cat-stand.webp', 'WEBP', quality=92, method=6)
    sit_strip.save(OUT / 'cat-sit.webp', 'WEBP', quality=92, method=6)

    print(f'  cat-walk.webp  {walk_strip.size}  {(OUT / "cat-walk.webp").stat().st_size // 1024} KB')
    print(f'  cat-stand.webp {stand_frame.size}  {(OUT / "cat-stand.webp").stat().st_size // 1024} KB')
    print(f'  cat-sit.webp   {sit_strip.size}  {(OUT / "cat-sit.webp").stat().st_size // 1024} KB')

    # Visuelle Vorschau aller Frames auf dunklem Nachtblau mit Bodenlinie
    pw = FRAME_W * 8
    ph = FRAME_H * 2 + 20
    prev = Image.new('RGBA', (pw, ph), (12, 22, 34, 255))
    prev.alpha_composite(walk_strip, (0, 0))
    prev.alpha_composite(stand_frame, (0, FRAME_H + 10))
    prev.alpha_composite(sit_strip, (FRAME_W, FRAME_H + 10))
    d = ImageDraw.Draw(prev)
    d.line([(0, BASELINE_Y), (pw, BASELINE_Y)], fill=(255, 165, 60, 120), width=1)
    d.line([(0, FRAME_H + 10 + BASELINE_Y), (pw, FRAME_H + 10 + BASELINE_Y)], fill=(255, 165, 60, 120), width=1)
    prev.convert('RGB').save(CACHE / 'cat-sheet-preview.png')
    print(f'  Vorschau: {CACHE / "cat-sheet-preview.png"}')


if __name__ == '__main__':
    main()
