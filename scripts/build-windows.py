"""Erkennt beleuchtete Fenster der Skyline in den Nacht-/Abendbildern und schreibt src/assets/scene2d/windows.json.

Pro Bild (z. B. nacht-klar) eine Liste [x, y, w, h, [r,g,b] Licht, [r,g,b] dunkle Fassade].
Aufruf: python scripts/build-windows.py
"""
import json
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / 'src' / 'assets' / 'scene2d'
PLATES = [f'{t}-{s}' for t in ('abend', 'nacht') for s in ('klar', 'nass', 'schnee')]


def detect(path: Path):
    a = np.asarray(Image.open(path).convert('RGB')).astype(float)
    lum = a.mean(2)
    top = lum - ndi.median_filter(lum, size=15)
    mask = (top > 38) & (lum > 95)
    Y, X = np.mgrid[0:lum.shape[0], 0:lum.shape[1]]
    # nur Skyline: ohne Deutz-Fassade, Brücke, Dom und Uferlaternen
    mask &= (Y < 625) & (X < 1625)
    mask &= ~((Y > 520) & (X > 740))
    mask &= ~((X > 1015) & (X < 1235) & (Y > 230) & (Y < 560))
    lab, _ = ndi.label(mask)
    cand = []
    for i, sl in enumerate(ndi.find_objects(lab)):
        h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        m = lab[sl] == i + 1
        area = int(m.sum())
        if area < 3 or w > 14 or h > 14:
            continue
        col = a[sl][m].mean(0)
        ys, xs = sl[0].start, sl[1].start
        ring = a[max(0, ys - 3):sl[0].stop + 3, max(0, xs - 3):sl[1].stop + 3].reshape(-1, 3)
        rl = ring.mean(1)
        dark = ring[rl <= np.percentile(rl, 40)].mean(0)
        cand.append((xs, ys, w, h, area, col, dark))
    pts = np.array([(c[0], c[1]) for c in cand])
    out = []
    for c in cand:
        near = int((np.hypot(pts[:, 0] - c[0], pts[:, 1] - c[1]) < 45).sum()) - 1
        if near < 2 and c[4] < 8:
            continue  # einzelner Punkt im Himmel = Stern
        out.append([int(c[0]), int(c[1]), int(c[2]), int(c[3]), [int(v) for v in c[5]], [int(v) for v in c[6]]])
    return out


result = {}
for key in PLATES:
    result[key] = detect(DIR / f'{key}.webp')
    print(key, len(result[key]))
(DIR / 'windows.json').write_text(json.dumps(result, separators=(',', ':')))
