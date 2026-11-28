#!/usr/bin/env python3
"""
Baut aus einem Satz deckungsgleicher Ebenenbilder ("Clean Plates") eine 3D-Szene für
src/world/: je Ebene eine Alphamaske, eine Tiefenfläche und Farbbilder je Tageszeit/Wetter.

Eingabe (Ordner, Namen wie vom ChatGPT-Auftrag):
  master_nacht.png                vollständiges Bild (Geometrie-Master)
  nacht_p4_ohne-ueberhang.png …   ohne Überhang/Raumschiff
  nacht_p3_ohne-promenade.png     zusätzlich ohne Promenade/Geländer
  nacht_p2_ohne-deutz.png         zusätzlich ohne Deutz-Gebäude
  nacht_p1_ohne-bruecke.png       zusätzlich ohne Brücke/Hochbahn
  nacht_p0_himmel.png             nur Himmel
  raumschiff.png                  Raumschiff freigestellt (RGBA)
  {morgen,tag,abend,nacht_schnee,tag_schnee}_{master,p4,p3,p2,p1}.png
  himmel_*.png                    Himmel-Varianten

Ablauf:
  1. Tiefe je Nacht-Ebene (global + Kacheln in 2,4-facher Auflösung → scharfe Kanten)
  2. Ebene k = was in p(k) gegenüber p(k-1) neu und NÄHER ist (neu gemalter Hintergrund fällt raus)
  3. Farben je Ebene: sichtbar → Master der Variante, verdeckt → die Clean Plate, in der
     die Ebene vorne liegt (echter gemalter Inhalt statt Füllfarbe)
  4. Tiefenfläche je Ebene: glatt, an den Kanten durch die Maske begrenzt

Aufruf:
  npm i --no-save @huggingface/transformers sharp
  python scripts/build-scene3d.py design/assets/hintergruende2 src/assets/scene3d/deutz
"""
import json
import os
import subprocess
import sys

import numpy as np
from PIL import Image
from scipy import ndimage as nd

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'design/assets/hintergruende2'))
OUT = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'src/assets/scene3d/deutz'))
CACHE = os.path.join(ROOT, 'design/.cache/scene3d')
os.makedirs(OUT, exist_ok=True)
os.makedirs(CACHE, exist_ok=True)

PLATES = {
    # Variante: [p1, p2, p3, p4, master]
    'nacht': ['nacht_p1_ohne-bruecke', 'nacht_p2_ohne-deutz', 'nacht_p3_ohne-promenade', 'nacht_p4_ohne-ueberhang', 'master_nacht'],
    'morgen': ['morgen_p1', 'morgen_p2', 'morgen_p3', 'morgen_p4', 'morgen_master'],
    'tag': ['tag_p1', 'tag_p2', 'tag_p3', 'tag_p4', 'tag_master'],
    'abend': ['abend_p1', 'abend_p2', 'abend_p3', 'abend_p4', 'abend_master'],
    'nacht-schnee': ['nacht_schnee_p1', 'nacht_schnee_p2', 'nacht_schnee_p3', 'nacht_schnee_p4', 'nacht_schnee_master'],
    'tag-schnee': ['tag_schnee_p1', 'tag_schnee_p2', 'tag_schnee_p3', 'tag_schnee_p4', 'tag_schnee_master'],
}
SKIES = ['himmel_morgen', 'himmel_tag-klar', 'himmel_tag-bewoelkt', 'himmel_abend', 'himmel_nacht-bewoelkt', 'himmel_gewitter', 'nacht_p0_himmel']
LAYERS = ['himmel', 'skyline', 'bruecke', 'deutz', 'promenade', 'ueberhang', 'raumschiff']
# Clean Plate, in der eine Ebene erstmals vorkommt (1…5 = p1…master); Raumschiff gehört zum Master
PLATE_OF = [0, 1, 2, 3, 4, 5, 5]


def load_rgb(name):
    return np.asarray(Image.open(os.path.join(SRC, name + '.png')).convert('RGB')).astype(np.float32)


# ── 1. Tiefe ───────────────────────────────────────────────────────────────────

TILE, STEP, UP = 420, 340, 1008
# Wie weit die weiche Kante einer Ebene über ihre harte Maske hinausreichen darf (px)
MATTE_REACH = {'ueberhang': 10, 'deutz': 40}
# Nur so tief innerhalb der harten Maske gilt eine Ebene als voll deckend; dazwischen rechnet die
# Matte (z. B. der gemalte Dunstschleier unter dem Überhang wird zum weichen Schatten)
MATTE_CORE = {'ueberhang': 3}
MATTE_REACH['raumschiff'] = 4


def tile_origins(n, size):
    xs = list(range(0, max(1, n - size) + 1, STEP))
    if xs[-1] + size < n:
        xs.append(n - size)
    return xs


def read_bin(path):
    raw = open(path, 'rb').read()
    w, h = np.frombuffer(raw[:8], np.uint32)
    return np.frombuffer(raw[8:], np.float32).reshape(int(h), int(w))


def depth_jobs(names, w, h):
    jobs = []
    for n in names:
        img = Image.open(os.path.join(SRC, n + '.png')).convert('RGB')
        jobs.append({'input': os.path.join(SRC, n + '.png'), 'output': os.path.join(CACHE, f'{n}.bin'), 'size': 1008})
        for ty in tile_origins(h, TILE):
            for tx in tile_origins(w, TILE):
                tp = os.path.join(CACHE, f'{n}_{tx}_{ty}.png')
                if not os.path.exists(tp):
                    img.crop((tx, ty, tx + TILE, ty + TILE)).resize((UP, UP), Image.LANCZOS).save(tp)
                jobs.append({'input': tp, 'output': os.path.join(CACHE, f'{n}_{tx}_{ty}.bin'), 'size': 1008})
    path = os.path.join(CACHE, 'jobs.json')
    json.dump(jobs, open(path, 'w'))
    print(f'Tiefe: {len(jobs)} Berechnungen (bereits berechnete werden übersprungen)')
    subprocess.run(['node', os.path.join(ROOT, 'scripts/scene3d/depth.mjs'), path], check=True, cwd=ROOT)


def stitched_depth(name, w, h):
    """Globale Tiefe plus hochaufgelöste Kacheln, je Kachel linear an die globale angepasst."""
    g = read_bin(os.path.join(CACHE, f'{name}.bin'))
    g = (g - g.min()) / max(1e-6, g.max() - g.min())
    acc = np.zeros((h, w), np.float64)
    wsum = np.zeros((h, w), np.float64)
    ramp = np.minimum(1, np.minimum(np.arange(TILE) + 1, TILE - np.arange(TILE)) / 60.0)
    win = np.outer(ramp, ramp)
    for ty in tile_origins(h, TILE):
        for tx in tile_origins(w, TILE):
            t = read_bin(os.path.join(CACHE, f'{name}_{tx}_{ty}.bin'))
            t = np.asarray(Image.fromarray(t).resize((TILE, TILE), Image.BOX))
            ref = g[ty:ty + TILE, tx:tx + TILE]
            a, b = np.polyfit(t.ravel(), ref.ravel(), 1)
            acc[ty:ty + TILE, tx:tx + TILE] += (t * a + b) * win
            wsum[ty:ty + TILE, tx:tx + TILE] += win
    return (acc / np.maximum(wsum, 1e-6)).astype(np.float32)


# ── Hilfen ─────────────────────────────────────────────────────────────────────

def push_pull(vals, known):
    """Füllt unbekannte Stellen weich aus einer Pyramide gröberer Stufen; bekannte bleiben."""
    if known.all() or min(vals.shape[:2]) <= 2:
        out = vals.copy()
        if not known.all():
            fill = vals[known].mean(axis=0) if known.any() else 0
            out[~known] = fill
        return out
    h, w = known.shape
    h2, w2 = (h + 1) // 2, (w + 1) // 2
    kp = np.zeros((h2 * 2, w2 * 2), np.float32)
    kp[:h, :w] = known
    vp = np.zeros((h2 * 2, w2 * 2) + vals.shape[2:], np.float32)
    vp[:h, :w] = vals * (known[..., None] if vals.ndim == 3 else known)
    ks = kp.reshape(h2, 2, w2, 2).sum(axis=(1, 3))
    vs = vp.reshape((h2, 2, w2, 2) + vals.shape[2:]).sum(axis=(1, 3))
    coarse_known = ks > 0
    coarse = np.where((coarse_known[..., None] if vals.ndim == 3 else coarse_known), vs / np.maximum(ks, 1)[(..., None) if vals.ndim == 3 else ...], 0)
    coarse = push_pull(coarse.astype(np.float32), coarse_known)
    up = nd.zoom(coarse, (2, 2) + (1,) * (vals.ndim - 2), order=1)[:h, :w]
    out = vals.copy()
    out[~known] = up[~known]
    return out


def clean(m, diff, open_r=1, min_area=80, depth=None):
    if open_r > 0:  # iterations=0 hieße in scipy: wiederholen, bis nichts mehr übrig ist
        m = nd.binary_opening(m, iterations=open_r)
    lab, n = nd.label(m)
    if n:
        sizes = nd.sum(m, lab, range(1, n + 1))
        m = np.isin(lab, np.nonzero(sizes >= min_area)[0] + 1)
    m = nd.binary_closing(m, iterations=1)
    holes = nd.binary_fill_holes(m) & ~m
    # nur Löcher füllen, die sich farblich klar verändert haben (Lücken im Geländer bleiben frei)
    # Löcher nur als Ganzes füllen, wenn sie sich im Schnitt stark verändert haben (Boden statt Wasser);
    # Lücken im Geländer mit nur teils veränderten Spiegelungen bleiben frei
    lab, n = nd.label(holes)
    if n:
        mean = nd.mean(diff, lab, range(1, n + 1))
        ok = mean > 35
        if depth is not None and m.any():
            # Himmel zwischen Pfeilern/Bögen ist kein Loch der Ebene
            dmean = nd.mean(depth, lab, range(1, n + 1))
            ok &= dmean > float(np.median(depth[m])) * 0.5
        m = m | np.isin(lab, np.nonzero(ok)[0] + 1)
    # Bildränder: Morphologie behandelt den Rand als leer – Ebenen, die bis an den Rand reichen, sollen ihn berühren
    for sl_in, sl_out in (((slice(None), 3), (slice(None), slice(0, 3))), ((slice(None), -4), (slice(None), slice(-3, None))),
                          ((3, slice(None)), (slice(0, 3), slice(None))), ((-4, slice(None)), (slice(-3, None), slice(None)))):
        edge = m[sl_in]
        m[sl_out] = edge[:, None] if sl_in[0] == slice(None) else edge[None, :]
    return m


def local_align(src, ref, same, block=96):
    """Verschiebt die Tiefe src örtlich auf die Skala von ref: je Block der Median der Differenz
    auf unveränderten Pixeln, weich interpoliert. Tiefen verschiedener Bilder sind nur örtlich vergleichbar."""
    h, w = src.shape
    gh, gw = (h + block - 1) // block, (w + block - 1) // block
    off = np.zeros((gh, gw), np.float32)
    known = np.zeros((gh, gw), bool)
    for by in range(gh):
        for bx in range(gw):
            sl = (slice(by * block, (by + 1) * block), slice(bx * block, (bx + 1) * block))
            m = same[sl]
            if m.sum() > block * block * 0.05:
                off[by, bx] = np.median((ref[sl] - src[sl])[m])
                known[by, bx] = True
    off = push_pull(off, known)
    off = nd.gaussian_filter(off, 0.8)
    full = nd.zoom(off, (h / gh, w / gw), order=1)[:h, :w]
    return src + full


def save_depth(path, d):
    """16-Bit-Disparität in R (oben) und G (unten), verlustfrei."""
    v = np.round(np.clip(d, 0, 1) * 65535).astype(np.uint32)
    rgb = np.stack([(v >> 8).astype(np.uint8), (v & 255).astype(np.uint8), np.zeros_like(v, np.uint8)], axis=-1)
    Image.fromarray(rgb).save(path, lossless=True, quality=100, method=6)


# ── Ablauf ─────────────────────────────────────────────────────────────────────

def main():
    night = PLATES['nacht']
    P = [load_rgb('nacht_p0_himmel')] + [load_rgb(n) for n in night]
    h, w = P[1].shape[:2]

    depth_jobs(night, w, h)
    D = [np.zeros((h, w), np.float32)] + [stitched_depth(n, w, h) for n in night]
    # gemeinsame Skala: an den Master angleichen, wo sich das Bild nicht verändert hat
    for k in range(1, 5):
        same = np.abs(P[k] - P[5]).max(axis=2) < 6
        a, b = np.polyfit(D[k][same], D[5][same], 1)
        D[k] = D[k] * a + b
        print(f'  Tiefe {night[k - 1]}: ×{a:.3f} {b:+.4f} ({int(same.sum())} Stützpixel)')

    # ── 2. Masken ──
    masks = [np.ones((h, w), bool)]
    sky_cut = np.percentile(D[1], 2) + 0.01
    masks.append(clean(D[1] > sky_cut, np.full((h, w), 99.0), 1, 400))
    for k in range(2, 6):
        diff = nd.uniform_filter(np.abs(P[k] - P[k - 1]).max(axis=2), 3)
        nearer = D[k] > local_align(D[k - 1], D[k], diff < 8) * 1.08 + 0.01
        # Tiefe entscheidet; die Farbschwelle filtert nur Rauschen (dunkle Pfosten vor dunklem Wasser!)
        m = clean((diff > 4) & nearer, diff, depth=D[k])
        # Ausreißer, die viel näher liegen als die Ebene (z. B. Spiegelungen im Wasser vor der Brücke)
        if m.any():
            med = float(np.median(D[k][m]))
            m &= D[k] < med * 2.5 + 0.02
            m = clean(m, diff, 0, depth=D[k])
        masks.append(m)
    ufo = np.asarray(Image.open(os.path.join(SRC, 'raumschiff.png')).convert('RGBA'))[..., 3] > 200
    masks[5] = masks[5] & ~ufo
    masks.append(ufo)
    # Grenzen je Ebene aus <ordner>/scene3d.json, z. B. {"limits": {"bruecke": {"maxY": 650}}}
    cfg_path = os.path.join(SRC, 'scene3d.json')
    cfg = json.load(open(cfg_path, encoding='utf8')) if os.path.exists(cfg_path) else {}
    for name, lim in cfg.get('limits', {}).items():
        l = LAYERS.index(name)
        rows = np.arange(h)[:, None]
        masks[l] &= (rows <= lim.get('maxY', h)) & (rows >= lim.get('minY', 0))
        if 'maxCurve' in lim:
            # Unterkante als Linienzug: darunter gehört nichts mehr zur Ebene (z. B. gemalter Dunst)
            cx, cy = zip(*lim['maxCurve'])
            masks[l] &= rows <= np.interp(np.arange(w), cx, cy)[None, :]
    # Wo eine Plate Himmel zeigt (Tiefe ≈ 0) und keine nähere Ebene davor liegt, ist Himmel –
    # auch wenn die (neu gemalte) Plate ohne Brücke dort ein Gebäude hat
    sky_eps = 0.004
    for j in range(2, 6):
        nearer_layers = np.zeros((h, w), bool)
        for l in range(2, len(LAYERS)):
            if PLATE_OF[l] <= j:
                nearer_layers |= masks[l]
        seen_sky = (D[j] < sky_eps) & ~nd.binary_dilation(nearer_layers, iterations=2)
        masks[1] &= ~nd.binary_opening(seen_sky, iterations=1)
        for l in range(2, len(LAYERS)):
            if PLATE_OF[l] <= j and l != 6:
                masks[l] &= ~nd.binary_opening((D[j] < sky_eps), iterations=1) | nd.binary_erosion(masks[l], iterations=3)
    # Himmel, den eine andere Plate als Gebäude zeigt: Farbe wie der umgebende Himmel derselben
    # Höhe und ohne Struktur (Fenster, Kanten) → Himmel
    rows = np.arange(h)[:, None]

    def cover_of(j, above):
        """Was in Plate j vor Ebene `above` liegt."""
        c = np.zeros((h, w), bool)
        for m in range(above + 1, len(LAYERS)):
            if PLATE_OF[m] <= j:
                c |= masks[m]
        return c

    def sky_like_of(j):
        sure = D[j] < 0.003
        if sure.sum() < 1000:
            return np.zeros((h, w), bool)
        ref = push_pull(np.where(sure[..., None], P[j], 0).astype(np.float32), sure)
        lum = P[j].mean(axis=2)
        texture = np.sqrt(np.maximum(nd.uniform_filter(lum ** 2, 5) - nd.uniform_filter(lum, 5) ** 2, 0))
        # helle Himmelsstreifen zwischen dunklen Pfeilern haben viel „Struktur“ – dort reicht die Farbe
        # (in den Clean Plates großzügiger: dort fehlt die Kontrolle durch den Master)
        sl = (np.abs(P[j] - ref).max(axis=2) < (20 if j == 5 else 40)) & ((texture < 5) | (lum > 70)) & (D[j] < 0.12) & ~cover_of(j, 2)
        sl = nd.binary_opening(sl, iterations=1)
        # nicht unterhalb des Horizonts (Spiegelungen im Wasser)
        return sl & (rows <= np.percentile(np.nonzero(sure)[0], 99.5) + 10)

    sky_like = sky_like_of(5)
    sky_like2 = sky_like_of(2)
    masks[1] &= ~sky_like
    # Brücke: auch Himmel, den nur die Plate ohne Deutz zeigt (dort hinter dem Gebäude)
    masks[2] &= ~sky_like & ~sky_like2
    print(f'  Himmel nachträglich erkannt: {sky_like.mean() * 100:.1f} %')

    # Was eine Plate zeigt, gilt: Die Skyline nimmt je Pixel Form und Farbe aus der vordersten
    # Plate, in der sie sichtbar ist (die Plate ohne Brücke malt unter der Hochbahn teils andere
    # Häuser als die mit Brücke). Ferne Häuser sind teils mit Himmelstiefe geschätzt – was die
    # Plate ohne Brücke als Haus kennt, bleibt Haus, wo beide Plates dasselbe zeigen.
    plate1 = masks[1].copy()
    src1 = np.ones((h, w), np.int8)
    decided = np.zeros((h, w), bool)
    new1 = plate1.copy()
    for j in (5, 4, 3, 2):
        vis = ~cover_of(j, 1) & ~decided
        sl = sky_like if j == 5 else sky_like2 if j == 2 else sky_like_of(j)
        # (im Master die Tiefe der Plate ohne Überhang: dessen gemalter Dunst ist keine Skyline)
        dj = D[4] if j == 5 else D[j]
        same = np.abs(nd.gaussian_filter(P[j] - P[1], (2, 2, 0))).max(axis=2) < 30
        seen = clean(((dj > sky_cut) | (plate1 & same)) & ~sl, np.full((h, w), 99.0), 1, 400) & ~sl
        new1[vis] = seen[vis]
        src1[vis] = j
        decided |= vis
    masks[1] = new1
    depth1 = D[1].copy()
    for j in (2, 3, 4, 5):
        dj = D[4] if j == 5 else D[j]
        depth1 = np.where((src1 == j) & ~plate1, dj, depth1)

    # Verdeckte Teile, die nur die Clean Plate der Ebene zeigt, gelten nur, wo diese an der
    # Verdeckungskante zum Master passt. Sonst wird das Sichtbare von der Kante her fortgesetzt,
    # damit die Parallaxe nichts Fremdes freilegt.
    fill_from = {}
    for l in range(1, 5):
        k = PLATE_OF[l]
        cover = cover_of(5, l)
        if not cover.any():
            continue
        only_k = np.ones((h, w), bool)
        for j in range(k + 1, 6):
            only_k &= cover_of(j, l)
        ring = ~nd.binary_dilation(cover, iterations=2) & nd.binary_dilation(cover, iterations=14)
        # reiner Himmel in beiden zählt nicht (der Nachthimmel ist je Plate anders gemalt)
        ring &= (D[5] > sky_cut) | (D[k] > sky_cut)
        # Farbe grob vergleichen (Lichtschein und Wasserglitzern dürfen abweichen) …
        agree = np.abs(nd.gaussian_filter(P[k] - P[5], (2, 2, 0))).max(axis=2) < 30
        if l == 1:
            # … und vor allem: Haus gegen Himmel darf nicht vertauscht sein
            agree = np.where(masks[1] & plate1, agree, masks[1] == plate1)
        agree = agree.astype(np.float32)
        num = nd.uniform_filter(np.where(ring, agree, 0), 11)
        den = nd.uniform_filter(ring.astype(np.float32), 11)
        ag = np.where(den > 1e-3, num / np.maximum(den, 1e-3), 1.0)
        dist, (iy, ix) = nd.distance_transform_edt(~ring, return_indices=True)
        # nur so weit, wie die Parallaxe überhaupt freilegen kann
        bad = only_k & (ag[iy, ix] < 0.6) & (dist < 60)
        if not bad.any():
            continue
        masks[l] = np.where(bad, masks[l][iy, ix], masks[l])
        fill_from[l] = (bad, iy, ix)
        print(f'  Ebene {l} {LAYERS[l]}: {bad.mean() * 100:.1f} % verdeckt und von der Kante fortgesetzt')
    if os.environ.get('SCENE3D_DEBUG'):
        np.savez_compressed(os.path.join(CACHE, 'debug.npz'), m1=masks[1], m2=masks[2], plate1=plate1, src1=src1,
                            bad1=fill_from[1][0] if 1 in fill_from else np.zeros((h, w), bool))
    for i, m in enumerate(masks):
        print(f'  Ebene {i} {LAYERS[i]:10s} {m.mean() * 100:5.1f} %')

    # vorderste Ebene je Pixel in Clean Plate j (1…5)
    def frontmost(j):
        f = np.zeros((h, w), np.int8)
        for l in range(len(LAYERS)):
            if PLATE_OF[l] <= j and l > 0:
                f[masks[l]] = l
        return f
    front = {j: frontmost(j) for j in range(1, 6)}

    # ── Weiche Deckkraft (Differenz-Matte): Plate mit und ohne Objekt ergeben die Deckkraft
    #    jedes Pixels – weiche Schatten, Verläufe und Neonschein inklusive.
    ufo_rgba = np.asarray(Image.open(os.path.join(SRC, 'raumschiff.png')).convert('RGBA'))[..., 3].astype(np.float32) / 255
    soft = []
    cores = []
    for l in range(len(LAYERS)):
        cores.append(masks[l])
        binary = np.clip(nd.gaussian_filter(masks[l].astype(np.float32), 0.6) * 1.15, 0, 1)
        if l < 2:
            soft.append(binary)
            continue
        k = PLATE_OF[l]
        Pk, B = P[k], P[k - 1]
        if l == 6:
            # Raumschiff fehlt bereits in der Plate ohne Überhang – deren Himmel ist sein Hintergrund
            Pk, B = P[5], P[4]
        diff = np.abs(Pk - B).max(axis=2)
        core = nd.binary_erosion(masks[l], iterations=MATTE_CORE.get(LAYERS[l], 2))
        cores[l] = core
        F0 = push_pull(np.where(core[..., None], Pk, 0).astype(np.float32), core)
        reach = MATTE_REACH.get(LAYERS[l], 12)
        cand = nd.binary_dilation(masks[l], iterations=reach) & (diff > 6)
        lab, _ = nd.label(cand | masks[l])
        band = np.isin(lab, np.unique(lab[masks[l]])) & ~core
        dFB = F0 - B
        den = (dFB ** 2).sum(axis=2)
        a = np.clip(((Pk - B) * dFB).sum(axis=2) / np.maximum(den, 1), 0, 1)
        a = np.where(den < 20 ** 2, binary, a)
        alpha = np.where(core, 1.0, np.where(band, a, 0.0))
        # wo die Matte nicht rechnen kann, gilt die weiche Kante der harten Maske
        alpha = np.where(band & (den < 20 ** 2), binary, alpha)
        soft.append(nd.gaussian_filter(alpha.astype(np.float32), 0.5))

    manifest = {'width': w, 'height': h, 'layers': [], 'variants': {}, 'skies': []}

    # ── 3. Tiefenflächen und Alpha je Ebene ──
    for l, name in enumerate(LAYERS):
        if l == 0:
            depth = np.zeros((h, w), np.float32)
        else:
            src = D[PLATE_OF[l]]
            if l == 1:
                src = depth1
            if l in fill_from:
                sel, iy, ix = fill_from[l]
                src = np.where(sel, src[iy, ix], src)
            core = nd.binary_erosion(masks[l], iterations=2) if masks[l].sum() > 400 else masks[l]
            depth = push_pull(np.where(core, src, 0).astype(np.float32), core)
            # innerhalb der Ebene glätten (normalisierte Faltung), Kanten bleiben Sache der Maske
            wgt = nd.gaussian_filter(core.astype(np.float32), 3)
            depth = np.where(wgt > 1e-3, nd.gaussian_filter(np.where(core, depth, 0), 3) / np.maximum(wgt, 1e-3), depth)
            depth = push_pull(np.where(core, depth, 0).astype(np.float32), core)
        half = np.asarray(Image.fromarray(depth).resize((w // 2, h // 2), Image.BOX))
        save_depth(os.path.join(OUT, f'depth-{l}.webp'), half)
        alpha = np.clip(soft[l], 0, 1)
        Image.fromarray(np.round(alpha * 255).astype(np.uint8)).save(os.path.join(OUT, f'alpha-{l}.webp'), lossless=True, method=6)
        med = float(np.median(depth[masks[l]])) if l else 0.0
        manifest['layers'].append({'id': l, 'name': name, 'depth': f'depth-{l}.webp', 'alpha': f'alpha-{l}.webp', 'median': round(med, 4)})

    # ── 4. Farben je Variante ──
    for v, names in PLATES.items():
        if not all(os.path.exists(os.path.join(SRC, n + '.png')) for n in names):
            print(f'  Variante {v}: Bilder fehlen – übersprungen')
            continue
        VP = [None] + [load_rgb(n) for n in names]
        files = []
        for l in range(len(LAYERS)):
            col = np.zeros((h, w, 3), np.float32)
            if l == 0:
                sky = front[5] == 0
                col = push_pull(np.where(sky[..., None], VP[5], 0).astype(np.float32), sky)
            else:
                region = nd.binary_dilation(masks[l], iterations=3) | (soft[l] > 0.02)
                todo = region.copy()
                for j in range(5, PLATE_OF[l] - 1, -1):
                    take = todo & (front[j] == l)
                    col[take] = VP[j][take]
                    todo &= ~take
                # weiche Kante (Matte): Vordergrundfarbe aus Plate mit/ohne Objekt zurückrechnen
                k = PLATE_OF[l]
                if l >= 2:
                    edge = (soft[l] > 0.08) & (soft[l] < 0.97) & ~cores[l] & (front[k] != l) | ((soft[l] > 0.08) & (soft[l] < 0.97) & ~cores[l] & masks[l])
                    a3 = np.maximum(soft[l], 0.08)[..., None]
                    fg, bg = (VP[5], VP[4]) if l == 6 else (VP[k], VP[k - 1])
                    col[edge] = np.clip(bg + (fg - bg) / a3, 0, 255)[edge]
                    todo &= ~edge
                    region |= edge
                if l in fill_from:
                    sel, iy, ix = fill_from[l]
                    col[sel] = VP[5][iy[sel], ix[sel]]
                    todo &= ~sel
                    region |= sel
                # Rest (Saum außerhalb der Maske): von innen fortsetzen
                region |= soft[l] > 0.02
                known = region & ~todo
                col = push_pull(np.where(known[..., None], col, 0).astype(np.float32), known)
            f = f'{v}-{l}.webp'
            Image.fromarray(col.clip(0, 255).astype(np.uint8)).save(os.path.join(OUT, f), quality=90, method=6)
            files.append(f)
        manifest['variants'][v] = files
        print(f'  Variante {v}: {len(files)} Ebenen')

    for s in SKIES:
        if os.path.exists(os.path.join(SRC, s + '.png')):
            f = f'sky-{s.replace("himmel_", "").replace("nacht_p0_himmel", "nacht")}.webp'
            Image.open(os.path.join(SRC, s + '.png')).convert('RGB').save(os.path.join(OUT, f), quality=90, method=6)
            manifest['skies'].append(f)

    # ── 5. Positionen für Effekte ──
    master = P[5]
    r, g, b = master[..., 0], master[..., 1], master[..., 2]
    lights = []
    for kind, sel in (('red', (r > 170) & (g < 90) & (b < 90)), ('cyan', (b > 200) & (g > 150) & (r < 140))):
        # nur kleine Lichtpunkte auf Skyline/Brücke im oberen Bildteil
        sel &= (np.arange(h)[:, None] < 620) & (masks[1] | masks[2]) & ~masks[3] & ~masks[5]
        lab, n = nd.label(nd.binary_dilation(sel, iterations=1))
        for i, sl in enumerate(nd.find_objects(lab), 1):
            area = int((lab[sl] == i).sum())
            if 2 <= area <= 80:
                cy, cx = nd.center_of_mass(lab == i)
                lights.append({'x': round(float(cx), 1), 'y': round(float(cy), 1), 'kind': kind})
    manifest['lights'] = lights

    def curve(mask, top, x0, x1, step=12):
        pts = []
        for x in range(x0, x1, step):
            col = np.nonzero(mask[:, x])[0]
            if len(col):
                pts.append([x, int(col.min() if top else col.max())])
        return pts
    rail_zone = masks[4] & (np.arange(h)[:, None] > 600)
    manifest['railTop'] = curve(rail_zone, True, 0, w, 12)
    rim = curve(soft[5] > 0.95, False, 0, w, 12)
    # Sprünge (Lücken in der Maske) entfernen: nur glatte Folge behalten
    smooth_rim = []
    for x, y in rim:
        if smooth_rim and abs(y - smooth_rim[-1][1]) > 25:
            break
        smooth_rim.append([x, y])
    manifest['overhangRim'] = smooth_rim
    print(f'  {len(lights)} Lichter, Geländer {len(manifest["railTop"])} Punkte, Überhang {len(manifest["overhangRim"])} Punkte')

    json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=1)

    # Vorschau der Masken
    colors = [(0, 0, 0), (60, 90, 200), (220, 160, 40), (220, 60, 60), (60, 200, 90), (200, 80, 220), (255, 255, 255)]
    viz = P[5] * 0.45
    for l in range(1, len(LAYERS)):
        viz[masks[l]] = P[5][masks[l]] * 0.45 + np.array(colors[l]) * 0.55
    Image.fromarray(viz.clip(0, 255).astype(np.uint8)).save(os.path.join(CACHE, 'masks.png'))
    print(f'→ {OUT} (Maskenvorschau: {os.path.join(CACHE, "masks.png")})')


if __name__ == '__main__':
    main()
