#!/usr/bin/env python3
"""
Stanzt die 4 Fahrzeug-Sprites aus design/assets/scene2d/sprites/ sauber aus dem
Chroma-Grün-Hintergrund frei (mit Flood-Fill ab Rahmenkante + Spill-Suppression für
null grüne Farbsäume), trimmt auf die exakte Fahrzeug-Bounding-Box und erzeugt
kompakte WebP-Sprites in src/assets/scene2d/sprites/.

Erzeugt außerdem eine feine Fachwerk-Maske der Hohenzollernbrücke (bridge-lattice.webp),
damit der Brückenzug realistisch HINTER den dunklen Stahlstreben durchfährt.
"""
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as nd

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'design' / 'assets' / 'scene2d' / 'sprites'
OUT = ROOT / 'src' / 'assets' / 'scene2d' / 'sprites'
CACHE = ROOT / 'design' / '.cache'
OUT.mkdir(parents=True, exist_ok=True)
CACHE.mkdir(parents=True, exist_ok=True)

# Vertikaler Ausschnitt (y0_frac, y1_frac) je Bild, um den geisterhaften Hintergrund unten + Dateinamen sauber abzuschneiden,
# sowie maximale Zielbreite in px (hoch genug für Retina/2x-Schärfe, kompakt fürs Bundle).
SPECS = {
    'monorail':     {'y0': 0.384, 'y1': 0.612, 'max_w': 640, 'green_margin': 10, 'teal_bg': True},
    'bridge-train': {'y0': 0.352, 'y1': 0.628, 'max_w': 680, 'green_margin': 10, 'teal_bg': True},
    'rhine-boat':   {'y0': 0.220, 'y1': 0.672, 'max_w': 560, 'green_margin': 22, 'teal_bg': False},
    'airplane':     {'y0': 0.165, 'y1': 0.642, 'max_w': 320, 'green_margin': 12, 'teal_bg': True},
}


def chroma_extract(img: Image.Image, y0_f: float, y1_f: float, max_w: int, green_margin: float, teal_bg: bool) -> Image.Image:
    w, h = img.size
    y0, y1 = int(h * y0_f), int(h * y1_f)
    crop = img.crop((0, y0, w, y1)).convert('RGB')
    arr = np.asarray(crop, dtype=np.float32)
    ch, cw, _ = arr.shape
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    rb_max = np.maximum(r, b)
    greenness = g - rb_max

    # 1. Sicherer Hintergrund: Pixel mit Grün-Überschuss
    bg_cand = (greenness > green_margin) & (g > 35)
    # Bei Sprites, bei denen Gemini oben/unten bläulich-grünen Stadt-Geisterhintergrund gemischt hat:
    # Die echten Fahrzeuge sind neutrales Metall (R≈G≈B) oder warmes Bernstein (R>G>B) – nie grün-türkis!
    if teal_bg:
        bg_cand |= ((g - r) > 8) & (g > 22) & (r < 110)
        # Unterste 3% bei Flugzeug/Zug: geisterhafte Wasserkante abschneiden, wo es nicht hell/metallisch ist
        row_frac = np.linspace(0.0, 1.0, ch)[:, None]
        bg_cand |= (row_frac < 0.14) & ((g - r) > 3) & (r < 95)
        bg_cand |= (row_frac > 0.94) & ((b - r) > 5) & (r < 95)

    # Flood-Fill NUR von den äußeren Rändern des Ausschnitts, damit innere Fahrzeugteile nie gelöscht werden
    seed = np.zeros((ch, cw), dtype=bool)
    seed[0, :] = bg_cand[0, :]
    seed[-1, :] = bg_cand[-1, :]
    seed[:, 0] = bg_cand[:, 0]
    seed[:, -1] = bg_cand[:, -1]
    # Auch Ecken erzwingen
    seed[0, 0] = seed[0, -1] = seed[-1, 0] = seed[-1, -1] = True
    bg = nd.binary_propagation(seed, mask=bg_cand | seed, structure=np.ones((3, 3)))

    # 2. Größte zusammenhängende Vordergrund-Komponente behalten (= das Fahrzeug; verhindert schwebende Restpixel)
    fg = ~bg
    fg = nd.binary_opening(fg, iterations=1)
    lab, n = nd.label(fg)
    if n:
        sizes = nd.sum(fg, lab, range(1, n + 1))
        # Behalte Hauptkörper + evtl. knapp getrennte Antennen/Stromabnehmer nahe am Hauptkörper
        main_idx = int(np.argmax(sizes)) + 1
        main_mask = lab == main_idx
        near_main = nd.binary_dilation(main_mask, iterations=18)
        keep = main_mask.copy()
        for idx in range(1, n + 1):
            if idx != main_idx and sizes[idx - 1] >= 12 and (near_main & (lab == idx)).any():
                keep |= lab == idx
        fg = keep

    # 3. Sanfte Alpha-Kante: am Rand 2px nach innen weich über greenness ausblenden
    dist_in = nd.distance_transform_edt(fg)
    edge = fg & (dist_in <= 4.0)
    alpha = fg.astype(np.float32)
    # Wo ein Randpixel noch stark grün ist, Alpha proportional reduzieren
    soft_green = np.clip(1.0 - (greenness - 6.0) / 38.0, 0.0, 1.0)
    alpha = np.where(edge, np.minimum(alpha, soft_green), alpha)
    # Leichtes Anti-Aliasing (0.5 px)
    alpha = np.clip(nd.gaussian_filter(alpha, 0.5), 0.0, 1.0)
    alpha = np.where(alpha < 0.04, 0.0, alpha)

    # 4. Green-Spill-Suppression: jeglichen grünen Farbstich von Kanten und reflektierenden Metallflächen neutralisieren
    out_r, out_g, out_b = r.copy(), g.copy(), b.copy()
    # Schütze nur ein winziges echtes grünes Positionslicht am Bug (sehr hell & gesättigt auf engstem Raum)
    spill = greenness > 4.0
    # Am Rand kräftiger entspillen, innen nur sanft (damit warme Bernstein-Töne unberührt bleiben)
    cap_g = np.where(dist_in <= 8.0, np.minimum(g, rb_max + 2.0), np.minimum(g, rb_max * 1.04 + 6.0))
    out_g = np.where(spill, cap_g, out_g)
    # Randpixel, die dunkelgrün waren, leicht neutralisieren
    edge_band = (alpha > 0.0) & (dist_in <= 3.0)
    out_g = np.where(edge_band, np.minimum(out_g, rb_max), out_g)

    rgba = np.stack([
        np.clip(out_r, 0, 255).astype(np.uint8),
        np.clip(out_g, 0, 255).astype(np.uint8),
        np.clip(out_b, 0, 255).astype(np.uint8),
        np.round(alpha * 255).astype(np.uint8),
    ], axis=-1)

    # 5. Auf exakte Bounding-Box trimmen (mit 2px Rand)
    ys, xs = np.nonzero(rgba[..., 3] > 16)
    x0, x1 = max(0, int(xs.min()) - 2), min(cw, int(xs.max()) + 3)
    y0c, y1c = max(0, int(ys.min()) - 2), min(ch, int(ys.max()) + 3)
    trimmed = Image.fromarray(rgba[y0c:y1c, x0:x1], mode='RGBA')

    # Proportional auf Zielbreite skalieren (Premultiplied-sicher via RGBA LANCZOS)
    if trimmed.width > max_w:
        nh = max(1, round(trimmed.height * max_w / trimmed.width))
        trimmed = trimmed.resize((max_w, nh), Image.LANCZOS)
    return trimmed


def build_bridge_lattice():
    """
    Extrahiert die dunklen Stahlstreben der Hohenzollernbrücke im Fahrbahnband (x=700..1620, y=568..642)
    aus tag-klar.webp, sodass der Brückenzug realistisch HINTER dem Stahlfachwerk durchfährt.
    """
    tag_p = ROOT / 'src' / 'assets' / 'scene2d' / 'tag-klar.webp'
    if not tag_p.exists():
        return
    tag = np.asarray(Image.open(tag_p).convert('RGB'), dtype=np.float32)
    h, w, _ = tag.shape
    # Fahrbahn-Streifen der Hohenzollernbrücke (x 700..1620, y 568..642 – deckt auch die linke Neigung bis y=626 ab)
    x0, x1, y0, y1 = 700, 1620, 568, 642
    sub = tag[y0:y1, x0:x1]
    lum = sub.mean(axis=2)
    # Dunkle Stahlstreben & Bögen vor dem helleren Himmel/Dom/Fluss dahinter:
    # Lokaler Kontrast (Streben sind deutlich dunkler als ihre unmittelbare Umgebung)
    local_bg = nd.percentile_filter(lum, 82, size=(1, 15))
    strut = np.clip((local_bg - lum - 14.0) / 42.0, 0.0, 1.0)
    # Nur dort, wo die Streben wirklich dunkel sind (< 115)
    strut *= np.clip((125.0 - lum) / 45.0, 0.0, 1.0)
    # Unterer Brückenträger (massiv unterhalb der Schiene) bleibt voll deckend
    # Sanft glätten
    strut = np.clip(nd.gaussian_filter(strut, 0.4), 0.0, 0.92)

    out = np.zeros((y1 - y0, x1 - x0, 4), dtype=np.uint8)
    out[..., 0] = 16
    out[..., 1] = 20
    out[..., 2] = 26
    out[..., 3] = np.round(strut * 255).astype(np.uint8)
    Image.fromarray(out, mode='RGBA').save(OUT / 'bridge-lattice.webp', 'WEBP', lossless=True, method=6)
    print(f'  bridge-lattice.webp ({x1 - x0}x{y1 - y0}, {(OUT / "bridge-lattice.webp").stat().st_size // 1024} KB)')


def main():
    previews = []
    for name, spec in SPECS.items():
        p = SRC / f'{name}.png'
        if not p.exists():
            print(f'  FEHLT: {p}')
            continue
        im = Image.open(p)
        sprite = chroma_extract(im, spec['y0'], spec['y1'], spec['max_w'], spec['green_margin'], spec['teal_bg'])
        out_p = OUT / f'{name}.webp'
        sprite.save(out_p, 'WEBP', quality=92, method=6)
        kb = out_p.stat().st_size // 1024
        print(f'  {name:14s} {sprite.width:4d}x{sprite.height:<4d}  {kb:3d} KB')
        previews.append((name, sprite))

    build_bridge_lattice()

    # Visuelles Kontrollbild auf dunklem Nachtblau (sofort sichtbar, falls irgendwo ein grüner Rand wäre!)
    pw = max(s.width for _, s in previews) + 40
    ph = sum(s.height + 24 for _, s in previews) + 24
    sheet = Image.new('RGBA', (pw, ph), (12, 22, 34, 255))
    y = 20
    for _, sp in previews:
        sheet.alpha_composite(sp, (20, y))
        y += sp.height + 24
    sheet.convert('RGB').save(CACHE / 'sprites-preview.png')
    print(f'  Vorschau: {CACHE / "sprites-preview.png"}')


if __name__ == '__main__':
    main()
