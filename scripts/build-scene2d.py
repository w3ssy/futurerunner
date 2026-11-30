#!/usr/bin/env python3
"""
Bereitet die 12 hochauflösenden 2D-Szenenbilder aus design/assets/scene2d/ auf und
erzeugt eine pixelgenaue 3-Zonen-Maske (R = Himmel, G = Wasser, B = Vordergrund) sowie
Koordinaten-Metadaten für die Living-2D-Engine.

Ausgabe in src/assets/scene2d/:
  <zeit>-<zustand>.webp      (1920×1072, scharf für Desktop/Retina)
  <zeit>-<zustand>-1024.webp (1024×572, für schmale Viewports)
  mask.webp                  (1920×1072, verlustfrei: R=Himmel, G=Wasser, B=Vordergrund)
  meta.json                  (Lichtpositionen, Neon-Rechteck, Uferlinie, Geländerkurve)
"""
import json
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'design' / 'assets' / 'scene2d'
OUT = ROOT / 'src' / 'assets' / 'scene2d'
CACHE = ROOT / 'design' / '.cache'
OUT.mkdir(parents=True, exist_ok=True)
CACHE.mkdir(parents=True, exist_ok=True)

TIMES = ('morgen', 'tag', 'abend', 'nacht')
STATES = ('klar', 'nass', 'schnee')
SIZE_BIG = (1920, 1072)
SIZE_SMALL = (1024, 572)


def find_source(stem: str) -> Path:
    for ext in ('.png', '.jpg', '.jpeg', '.webp'):
        p = SRC / f'{stem}{ext}'
        if p.exists():
            return p
    raise FileNotFoundError(f'Fehlt: {SRC / stem}.(png|jpg|webp)')


def load_resized(stem: str, size=SIZE_BIG) -> Image.Image:
    return Image.open(find_source(stem)).convert('RGB').resize(size, Image.LANCZOS)


def build_plates():
    imgs = {}
    for t in TIMES:
        for s in STATES:
            key = f'{t}-{s}'
            src_p = find_source(key)
            big_p = OUT / f'{key}.webp'
            sm_p = OUT / f'{key}-1024.webp'
            need_save = not big_p.exists() or not sm_p.exists() or src_p.stat().st_mtime > big_p.stat().st_mtime
            if need_save:
                im = load_resized(key, SIZE_BIG)
                im.save(big_p, 'WEBP', quality=88, method=6)
                sm = im.resize(SIZE_SMALL, Image.LANCZOS)
                sm.save(sm_p, 'WEBP', quality=82, method=6)
                kb_big = big_p.stat().st_size // 1024
                kb_sm = sm_p.stat().st_size // 1024
                print(f'  {key:16s} {kb_big:4d} KB / {kb_sm:3d} KB')
                if key in ('tag-klar', 'nacht-klar', 'morgen-klar', 'abend-klar', 'tag-schnee', 'nacht-nass'):
                    imgs[key] = np.asarray(im, dtype=np.float32)
            elif key in ('tag-klar', 'nacht-klar', 'morgen-klar', 'abend-klar', 'tag-schnee', 'nacht-nass'):
                imgs[key] = np.asarray(Image.open(big_p).convert('RGB'), dtype=np.float32)
    return imgs


def build_sky_mask(tag: np.ndarray, morgen: np.ndarray) -> np.ndarray:
    """
    Himmel aus tag-klar.png: klarer blauer Himmel oben, scharf getrennt von Skyline,
    Domtürmen, Hochbahn und Deutz-Gebäude. Flood-Fill von der oberen Kante.
    """
    h, w, _ = tag.shape
    r, g, b = tag[..., 0], tag[..., 1], tag[..., 2]
    # Klarer Taghimmel: deutlich blau-hell (B > 180, B > R + 12, G > 145)
    # In Horizontnähe heller/blasser (R~190..235, G~210..240, B~230..255)
    mr, mg, mb = morgen[..., 0], morgen[..., 1], morgen[..., 2]
    morgen_lum = (mr + mg + mb) / 3.0

    # Himmels-Kandidaten (nur oberhalb der Wasserlinie y < 64% der Höhe)
    y_grid = np.arange(h)[:, None]
    blue_sky = (b > 175) & (g > 145) & ((b - r) > 14) & (b > g - 5)
    pale_horizon_sky = (b > 205) & (g > 195) & (r > 175) & (b >= r - 2) & (morgen_lum > 170)
    cand = (blue_sky | pale_horizon_sky) & (y_grid < int(h * 0.63))

    # Auch kleine Lücken zwischen Hochbahn-Stützen / Brückenbögen erfassen, aber
    # nur mit dem oberen Himmel verbundene Bereiche + klare Himmelstaschen unter der Hochbahn
    seed = np.zeros((h, w), dtype=bool)
    seed[0, :] = cand[0, :]
    sky = nd.binary_propagation(seed, mask=cand, structure=np.ones((3, 3)))

    # Zusätzlich klare Himmels-Taschen unter dem Hochbahn-Bogen rechts (y 220..520, x 1100..1650)
    # die durch die Hochbahn vom oberen Himmel getrennt sind
    under_track = (
        (y_grid > int(h * 0.24)) & (y_grid < int(h * 0.56))
        & (np.arange(w)[None, :] > int(w * 0.56)) & (np.arange(w)[None, :] < int(w * 0.86))
        & (b > 192) & (g > 175) & ((b - r) > 16) & (morgen_lum > 155)
    )
    lab, n = nd.label(under_track)
    if n:
        sizes = nd.sum(under_track, lab, range(1, n + 1))
        sky |= np.isin(lab, np.nonzero(sizes >= 80)[0] + 1)

    # Kante leicht säubern (einzelne 1px-Störpixel entfernen, feine Domspitzen behalten)
    sky = nd.binary_closing(sky, iterations=1)
    sky = nd.binary_fill_holes(sky)
    # Sehr feines Anti-Aliasing (0.7 px)
    sky_f = np.clip(nd.gaussian_filter(sky.astype(np.float32), 0.7), 0.0, 1.0)
    return sky_f


def build_foreground_and_water(tag: np.ndarray, nacht: np.ndarray, schnee: np.ndarray, sky_f: np.ndarray):
    """
    Erzeugt:
      - foreground (B): Deutz-Gebäude rechts + Geländer (Pfosten & Querstangen) + Promenade unten
      - water (G): Rhein von der Uferlinie bis hinter die Promenade (inkl. Lücken im Geländer!)
    """
    h, w, _ = tag.shape
    y_grid = np.arange(h)[:, None]
    x_grid = np.arange(w)[None, :]

    # 1. Grobe Geometrie der Promenade (gemessen an 2752×1536, skaliert auf w×h):
    #    - Uferlinie (water_top): ca. y = 0.628 * h
    #    - Oberkante Geländer-Handlauf: links ca. y = 0.758*h, rechts (bei x=0.83*w) ca. y = 0.678*h
    #    - Oberkante Boden (wo Geländer-Öffnungen enden): links ca. y = 0.918*h, rechts (x=0.83*w) ca. y = 0.728*h
    water_top_y = int(round(h * 0.625))

    # Handlauf-Linie (etwas darüber als Suchobergrenze)
    rail_top_line = h * (0.768 - 0.098 * np.clip(x_grid / (w * 0.85), 0.0, 1.0))
    # Boden-Linie (alles darunter ist sicher Promenade/Vordergrund)
    floor_line = h * (0.912 - 0.195 * np.clip(x_grid / (w * 0.85), 0.0, 1.0))

    # 2. Deutz-Gebäude rechts (x > 0.79*w):
    #    In tag-klar ist das Gebäude warm-beige Beton (R >= G >= B - 5, kaum blau),
    #    während Himmel & Wasser links davon deutlich blauer sind!
    r, g, b = tag[..., 0], tag[..., 1], tag[..., 2]
    nr, ng, nb = nacht[..., 0], nacht[..., 1], nacht[..., 2]

    # Rechte Gebäudekante je Zeile bestimmen: von rechts (w-1) nach links laufen, solange nicht Himmel/Wasser/Hintergrund
    # Besser: direkt anhand der charakteristischen Deutz-Fassaden-Region (x >= 0.805*w) +
    # Balkon-Auskragung (x >= 0.812*w im Bereich y=0.25..0.63*h) + Sockel (x >= 0.805*w, y=0.60..0.74*h).
    # Wir erkennen Wasser sehr sauber als bläulich/türkis in tag-klar im Band y=water_top_y..floor_line!
    is_water_color_tag = (
        (b > r + 10)
        & (g > r + 4)
        & (b > 65)
        & (r < 140)
    )
    # In tag-schnee bleibt das Wasser ebenfalls blau-türkis, während Geländer & Promenade
    # oben schneeweiß (R,G,B > 160, |B-R|<25) oder dunkel-grau/braun sind!
    sr, sg, sb = schnee[..., 0], schnee[..., 1], schnee[..., 2]
    is_water_color_snow = (
        (sb > sr + 14)
        & (sg > sr + 6)
        & (sb > 75)
        & (sr < 135)
    )

    # Wasser-Zone: zwischen Uferlinie und Boden-Linie, links vom Deutz-Gebäude
    # Zunächst den offenen Fluss (über dem Handlauf) + Blick durchs Geländer bestimmen:
    river_band = (y_grid >= water_top_y) & (y_grid < floor_line) & (x_grid < int(w * 0.855))

    # Über dem Handlauf bis knapp unter der Uferlinie: fast alles links von Deutz ist Wasser,
    # außer Brückenpfeilern (dunkel/warm in tag-klar, nicht blau-türkis) und Deutz-Sockel rechts.
    # Unter dem Handlauf (Geländer-Band): nur wo tag-klar UND tag-schnee klar Wasserfarbe zeigen!
    in_railing = (y_grid >= rail_top_line - 12) & (y_grid < floor_line + 10)
    above_railing = (y_grid >= water_top_y) & (y_grid < rail_top_line - 12)

    # Offenes Wasser oberhalb des Geländers (ohne Brückenpfeiler & Deutz-Sockel)
    open_water_cand = above_railing & (x_grid < int(w * 0.83)) & (is_water_color_tag | is_water_color_snow)
    # Brückenpfeiler-Spiegelungen am oberen Rand sind manchmal weniger blau; wir füllen kleine Lücken
    # aber NICHT die soliden Brückenpfeiler (x ~ 0.47..0.52 und 0.625..0.675, y < 0.648*h)
    open_water = nd.binary_closing(open_water_cand, iterations=3)
    # Größte zusammenhängende Wasserfläche behalten
    lab, n = nd.label(open_water)
    if n:
        sizes = nd.sum(open_water, lab, range(1, n + 1))
        open_water = lab == (int(np.argmax(sizes)) + 1)

    # Wasser DURCH die Geländer-Lücken: sehr sauber per Kombination aus tag-klar & tag-schnee
    gap_water_cand = in_railing & (x_grid < int(w * 0.82)) & is_water_color_tag & is_water_color_snow
    # Kleine Rauschpixel weg, klare rechteckige Lücken erhalten
    gap_water = nd.binary_opening(gap_water_cand, iterations=1)
    gap_water = nd.binary_closing(gap_water, iterations=1)
    lab, n = nd.label(gap_water)
    if n:
        sizes = nd.sum(gap_water, lab, range(1, n + 1))
        gap_water = np.isin(lab, np.nonzero(sizes >= 60)[0] + 1)

    water = open_water | gap_water

    # 3. Vordergrund:
    #    a) Kompletter Promenaden-Boden (unterhalb floor_line)
    #    b) Geländer-Struktur (in_railing & ~water & unterhalb der echten Handlauf-Oberkante)
    #    c) Deutz-Gebäude rechts (rechts von Himmel & Wasser ab x ~ 0.805*w)
    promenade = y_grid >= floor_line
    railing_struct = (y_grid >= rail_top_line) & (y_grid < floor_line) & ~water

    # Deutz-Gebäude rechts: Polygon-Umriss sauber an der Gebäude-Silhouette (gemessen auf 1920×1072),
    # verfeinert mit ~sky_f & ~water
    deutz_poly = np.zeros((h, w), dtype=bool)
    # Grobe linke Grenze des Deutz-Gebäudes (x/w als Funktion von y/h) – sauber entlang Balkon & Fassade
    deutz_pts = [
        (0.950, 0.000),
        (0.946, 0.056),
        (0.875, 0.068),
        (0.868, 0.135),
        (0.856, 0.275),
        (0.836, 0.315),
        (0.822, 0.375),
        (0.814, 0.415),
        (0.816, 0.480),
        (0.836, 0.495),
        (0.836, 0.598),
        (0.816, 0.628),
        (0.808, 0.680),
        (0.805, 1.000),
        (1.000, 1.000),
        (1.000, 0.000),
    ]
    poly_img = Image.new('L', (w, h), 0)
    ImageDraw.Draw(poly_img).polygon([(x * w, y * h) for x, y in deutz_pts], fill=255)
    deutz_rough = np.asarray(poly_img) > 128
    # Schneide Himmel und Wasser sauber ab, sodass die echten Kanten des Gebäudes erhalten bleiben
    deutz = deutz_rough & (sky_f < 0.5) & ~water
    # Löcher im Gebäude (z. B. Fenster) füllen
    deutz = nd.binary_fill_holes(deutz)

    fg = promenade | railing_struct | deutz
    # Wasser darf niemals über Vordergrund liegen
    water = water & ~fg
    # Himmel darf niemals über Vordergrund oder Wasser liegen
    sky_clean = sky_f * (1.0 - np.clip(nd.gaussian_filter(fg.astype(np.float32), 0.7), 0, 1))
    water_f = np.clip(nd.gaussian_filter(water.astype(np.float32), 0.8), 0.0, 1.0)
    fg_f = np.clip(nd.gaussian_filter(fg.astype(np.float32), 0.7), 0.0, 1.0)

    return sky_clean, water_f, fg_f, water_top_y, rail_top_line[0]


def detect_metadata(nacht: np.ndarray, sky_f: np.ndarray, water_f: np.ndarray, fg_f: np.ndarray, water_top_y: int):
    h, w, _ = nacht.shape
    r, g, b = nacht[..., 0], nacht[..., 1], nacht[..., 2]
    y_grid = np.arange(h)[:, None]
    x_grid = np.arange(w)[None, :]

    # 1. Kuratierte Dachlichter: nur im oberen Skyline-Bereich (y < 0.46*h, weit über der Brücke!)
    lights = []
    # Rote Flugwarnlichter auf Hochhaus-Dächern
    red_sel = (r > 145) & (g < 75) & (b < 75) & (y_grid < int(h * 0.44)) & (x_grid < int(w * 0.89))
    # Blaue/Cyan Dachbaken auf Hochhäusern
    cyan_sel = (b > 175) & (g > 140) & (r < 110) & (y_grid < int(h * 0.48)) & (x_grid < int(w * 0.86))

    for kind, sel in (('red', red_sel), ('cyan', cyan_sel)):
        lab, n = nd.label(nd.binary_dilation(sel, iterations=2))
        for i, sl in enumerate(nd.find_objects(lab), 1):
            area = int((lab[sl] == i).sum())
            if 4 <= area <= 1800:
                cy, cx = nd.center_of_mass(lab == i)
                # Doppelte nah beieinander vermeiden
                if any(abs(l['x'] - cx) < 16 and abs(l['y'] - cy) < 16 and l['kind'] == kind for l in lights):
                    continue
                # Keine Lichter mitten auf dem Deutz-Balkon
                if cx > 1620 and cy > 250:
                    continue
                lights.append({'x': round(float(cx), 1), 'y': round(float(cy), 1), 'kind': kind})

    # Zusätzliche dezente rote Flugwarnlichter auf den markanten Turmspitzen der neuen Skyline
    extra_red = [
        (652.0, 272.0),   # hoher linker Turm (Spitze)
        (1334.0, 182.0),  # hoher Turm rechts vom Dom
        (1676.0, 86.0),   # Dachkante Deutz-Gebäude
    ]
    for cx, cy in extra_red:
        if not any(abs(l['x'] - cx) < 18 and abs(l['y'] - cy) < 18 for l in lights):
            lights.append({'x': cx, 'y': cy, 'kind': 'red'})

    # Hochbahn-Strecke: exakt auf der Oberkante der Betontrasse (auf 10px-Raster gemessen,
    # rechtes Ende am 30.11.2026 in der Vorschau nachgemessen – stieg dort zu steil an)
    monorail = [
        [1665, 302, 1.04],
        [1600, 317, 0.98],
        [1520, 335, 0.91],
        [1440, 354, 0.84],
        [1365, 373, 0.77],
        [1305, 391, 0.69],
        [1272, 406, 0.60],
        [1258, 422, 0.50],
    ]

    # Hohenzollernbrücke: exakt gemessene Schienen-Oberkante (rechts y=606, links y=626)
    bridge = {
        'x0': 710,
        'x1': 1618,
        'y0': 626,
        'y1': 606,
    }

    # 2. DEUTZ Neonschild-Box exakt aus nacht-klar messen (x > 0.88*w, y in 0.18..0.60*h)
    neon_sel = (r > 210) & (g > 130) & (b < 110) & (x_grid > int(w * 0.89)) & (x_grid < int(w * 0.96)) & (y_grid > int(h * 0.18)) & (y_grid < int(h * 0.60))
    ys, xs = np.nonzero(neon_sel)
    if len(xs) > 50:
        x0, x1 = int(xs.min()) - 8, int(xs.max()) + 8
        y0, y1 = int(ys.min()) - 8, int(ys.max()) + 8
        neon_rect = [x0, y0, x1 - x0, y1 - y0]
        neon_glow = [round((x0 + x1) / 2), round((y0 + y1) / 2), round((x1 - x0) * 1.6), round((y1 - y0) * 0.95)]
    else:
        neon_rect = [1732, 238, 86, 360]
        neon_glow = [1775, 418, 138, 340]

    # 3. Geländer-Oberkante (für Spritzer/Lichterketten)
    rail_pts = []
    fg_bin = fg_f > 0.5
    for x in range(0, int(w * 0.82), 32):
        col = np.nonzero(fg_bin[int(h * 0.64):, x])[0]
        if len(col):
            rail_pts.append([x, int(col[0] + int(h * 0.64))])

    return {
        'width': w,
        'height': h,
        'waterTop': water_top_y,
        'waterBottom': int(round(h * 0.91)),
        'neon': {'rect': neon_rect, 'glow': neon_glow},
        'lights': lights,
        'railTop': rail_pts,
        'monorail': monorail,
        'bridge': bridge,
    }


def main():
    print('1. WebP-Varianten erzeugen ...')
    imgs = build_plates()

    print('2. 3-Zonen-Maske erzeugen (R=Himmel, G=Wasser, B=Vordergrund) ...')
    sky_f = build_sky_mask(imgs['tag-klar'], imgs['morgen-klar'])
    sky_f, water_f, fg_f, water_top_y, _ = build_foreground_and_water(
        imgs['tag-klar'], imgs['nacht-klar'], imgs['tag-schnee'], sky_f
    )
    mask_rgb = np.stack([
        np.round(np.clip(sky_f, 0, 1) * 255).astype(np.uint8),
        np.round(np.clip(water_f, 0, 1) * 255).astype(np.uint8),
        np.round(np.clip(fg_f, 0, 1) * 255).astype(np.uint8),
    ], axis=-1)
    Image.fromarray(mask_rgb).save(OUT / 'mask.webp', 'WEBP', lossless=True, quality=100, method=6)
    print(f'  mask.webp: Himmel={sky_f.mean()*100:.1f}%, Wasser={water_f.mean()*100:.1f}%, Vordergrund={fg_f.mean()*100:.1f}%')

    print('3. Metadaten messen ...')
    meta = detect_metadata(imgs['nacht-klar'], sky_f, water_f, fg_f, water_top_y)
    (OUT / 'meta.json').write_text(json.dumps(meta, indent=2), encoding='utf8')
    print(f'  {len(meta["lights"])} Dachlichter, Neon={meta["neon"]["rect"]}, waterTop={water_top_y}')

    # Debug-Vorschau
    base = imgs['nacht-klar'] * 0.55
    viz = base.copy()
    viz[..., 2] = np.clip(viz[..., 2] + sky_f * 130, 0, 255)        # Blau = Himmel
    viz[..., 1] = np.clip(viz[..., 1] + water_f * 140, 0, 255)      # Grün/Cyan = Wasser
    viz[..., 0] = np.clip(viz[..., 0] + fg_f * 135, 0, 255)         # Rot = Vordergrund
    dbg = Image.fromarray(viz.astype(np.uint8))
    draw = ImageDraw.Draw(dbg)
    nx, ny, nw, nh = meta['neon']['rect']
    draw.rectangle([nx, ny, nx + nw, ny + nh], outline=(255, 220, 40), width=3)
    for l in meta['lights']:
        c = (255, 60, 60) if l['kind'] == 'red' else (60, 230, 255)
        draw.ellipse([l['x'] - 7, l['y'] - 7, l['x'] + 7, l['y'] + 7], outline=c, width=2)
    # Hochbahn-Spline und Brückendeck einzeichnen
    mono = [(p[0], p[1]) for p in meta['monorail']]
    draw.line(mono, fill=(255, 220, 40), width=3)
    br = meta['bridge']
    draw.line([(br['x0'], br['y0']), (br['x1'], br['y1'])], fill=(255, 140, 40), width=2)
    dbg.save(CACHE / 'scene2d-debug.png')
    print(f'  Debug-Vorschau: {CACHE / "scene2d-debug.png"}')


if __name__ == '__main__':
    main()
