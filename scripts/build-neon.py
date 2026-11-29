"""
Neon-Maske für das DEUTZ-Leuchtschild der Living-2D-Szene.

Liest die Röhren aus src/assets/scene2d/nacht-klar.webp (dort leuchten sie) und schreibt
src/assets/scene2d/neon.webp (verlustfrei, RGB) für einen Ausschnitt um das Schild:
  R = scharfe Röhre (Kern), G = enge Aura (σ≈3 px), B = weiter Schein (σ≈14 px)
Zusätzlich wird der Ausschnitt als neon.tex = [x, y, w, h] in meta.json eingetragen.

  python scripts/build-neon.py
"""
import json
import os

import numpy as np
from PIL import Image
from scipy import ndimage as nd

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
ASSETS = os.path.join(ROOT, 'src/assets/scene2d')
MARGIN = 72


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def main():
    meta_path = os.path.join(ASSETS, 'meta.json')
    with open(meta_path, encoding='utf-8') as f:
        meta = json.load(f)
    rx, ry, rw, rh = meta['neon']['rect']
    x0, y0 = rx - MARGIN, ry - MARGIN
    x1, y1 = rx + rw + MARGIN, ry + rh + MARGIN

    img = np.asarray(Image.open(os.path.join(ASSETS, 'nacht-klar.webp')).convert('RGB')).astype(np.float32) / 255.0
    c = img[y0:y1, x0:x1]
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    mx = c.max(-1)

    # Röhren: hell und warm, nur innerhalb des gemessenen Schild-Rechtecks
    tube = smoothstep(0.58, 0.9, mx) * smoothstep(0.22, 0.42, r - b)
    inside = np.zeros_like(tube)
    inside[MARGIN - 2:MARGIN + rh + 2, MARGIN - 2:MARGIN + rw + 2] = 1.0
    tube *= inside
    tube = nd.gaussian_filter(tube, 0.6)

    def norm(a):
        return a / max(1e-6, float(a.max()))

    core = norm(tube)
    aura = norm(nd.gaussian_filter(tube, 3.0))
    halo = norm(nd.gaussian_filter(tube, 14.0))

    out = np.stack([core, aura, halo], -1)
    Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGB').save(
        os.path.join(ASSETS, 'neon.webp'), lossless=True
    )

    meta['neon']['tex'] = [int(x0), int(y0), int(x1 - x0), int(y1 - y0)]
    with open(meta_path, 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    print('neon.webp', out.shape, meta['neon'])


if __name__ == '__main__':
    main()
