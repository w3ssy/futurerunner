"""Bereitet die Hintergründe der Stadtszene für das Frontend auf.

Aufruf:  python scripts/build-scenes.py      (benötigt Pillow)
Quelle:  design/assets/hintergruende/<tageszeit>-<wetter>.webp  (je 1672x941)
Ausgabe: src/assets/design/scene/<name>.webp      (1672 px breit)
         src/assets/design/scene/<name>-960.webp  (960 px breit, für schmale Fenster)

Tageszeiten: morgen, tag, abend, nacht – Wetter: klar, bewoelkt, nebel, regen, schnee.
Alle Bilder haben denselben Bildausschnitt; die Effekt-Koordinaten in
src/components/sceneFx.ts und CityScene.tsx gelten für jedes von ihnen.
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'design' / 'assets' / 'hintergruende'
OUT = ROOT / 'src' / 'assets' / 'design' / 'scene'
OUT.mkdir(parents=True, exist_ok=True)

TIMES = ('morgen', 'tag', 'abend', 'nacht')
WEATHERS = ('klar', 'bewoelkt', 'nebel', 'regen', 'schnee')
SIZE = (1672, 941)

missing = []
for t in TIMES:
    for w in WEATHERS:
        name = f'{t}-{w}'
        path = SRC / f'{name}.webp'
        if not path.exists():
            missing.append(name)
            continue
        img = Image.open(path).convert('RGB')
        if img.size != SIZE:
            img = img.resize(SIZE, Image.LANCZOS)
        img.save(OUT / f'{name}.webp', 'WEBP', quality=80, method=6)
        small = img.resize((960, round(960 * SIZE[1] / SIZE[0])), Image.LANCZOS)
        small.save(OUT / f'{name}-960.webp', 'WEBP', quality=78, method=6)
        big_kb = (OUT / f'{name}.webp').stat().st_size // 1024
        small_kb = (OUT / f'{name}-960.webp').stat().st_size // 1024
        print(f'{name:16} {big_kb:4} KB / {small_kb:3} KB')

if missing:
    raise SystemExit(f'Fehlende Hintergründe: {", ".join(missing)}')
