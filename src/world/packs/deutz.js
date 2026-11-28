import manifestJson from '../../assets/scene3d/deutz/manifest.json';
import { SPOTS } from '../../components/lightning';
/**
 * Köln-Deutz: Promenade mit Geländer, Rhein, Hohenzollernbrücke, Hochbahn, Dom, Skyline,
 * Deutz-Gebäude mit Neonschild, Überhang und Raumschiff. Ebenen aus
 * design/assets/hintergruende2 → scripts/build-scene3d.py → src/assets/scene3d/deutz.
 */
const manifest = manifestJson;
const files = import.meta.glob('../../assets/scene3d/deutz/*.webp', { eager: true, import: 'default' });
const byName = {};
for (const [path, url] of Object.entries(files))
    byName[path.split('/').pop()] = url;
const W = manifest.width;
const H = manifest.height;
/** Oberkante des Wassers (Uferlinie). */
const WATER_TOP = 626;
/** Handlauf des Geländers bei x (aus dem Build-Manifest). */
const railTop = (x) => {
    const r = manifest.railTop;
    if (!r.length)
        return 780;
    const i = r.findIndex((p) => p[0] >= x);
    if (i < 0)
        return r[r.length - 1][1];
    if (i === 0)
        return r[0][1];
    const [x0, y0] = r[i - 1];
    const [x1, y1] = r[i];
    return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
};
/** Positionslichter aus dem Bild (rote Flugwarnlichter, blaue Dachbaken), zufällig getaktet. */
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const lights = manifest.lights.map((l) => ({
    ...l,
    dur: l.kind === 'red' ? 2.4 + rnd() * 1.4 : 3.8 + rnd() * 1.2,
    delay: rnd() * 3,
}));
export const deutz = {
    id: 'deutz',
    width: W,
    height: H,
    plates: {
        manifest,
        files: byName,
        look(time, weather) {
            const snowy = weather === 'schnee';
            const day = time === 'tag' || time === 'morgen';
            const variant = snowy ? (day ? 'tag-schnee' : 'nacht-schnee') : time;
            // Himmel: klar = der gemalte der Variante; sonst passende Wolken
            let sky = null;
            if (weather === 'bewoelkt' || weather === 'nebel' || snowy)
                sky = day ? 'sky-tag-bewoelkt.webp' : 'sky-nacht-bewoelkt.webp';
            if (weather === 'regen')
                sky = time === 'tag' ? 'sky-tag-bewoelkt.webp' : 'sky-gewitter.webp';
            return { variant, sky };
        },
        waterLayer: 1,
        neonLayer: 3,
    },
    camera: { vfov: 38, near: 2.6, far: 420, drift: 1, overscan: 1.035 },
    water: { top: WATER_TOP, bottom: 900 },
    lights,
    neon: { rect: [1508, 255, 70, 316], glow: [1543, 411, 96, 300] },
    lightning: SPOTS,
    // Rheinboulevard Deutz, Blick über den Rhein auf den Dom
    geo: { lat: 50.9372, lon: 6.9706, altM: 10, heading: 293, horizonY: WATER_TOP - 4, skyBand: [4.5, 15] },
    events: {
        garlands: [
            // auf dem Handlauf des Geländers
            { points: manifest.railTop.filter((_, i) => i % 3 === 0).map(([x, y]) => [x, y + 2]), sag: 9, spacing: 11, layer: 4 },
            // an der festen Unterkante des Überhangs (im Bild gemessen; darunter liegt nur gemalter Dunst)
            {
                points: [[0, 297], [150, 291], [300, 284], [400, 275], [500, 262], [600, 251], [700, 239], [800, 223], [860, 213], [920, 197]],
                sag: 10,
                spacing: 12,
                layer: 5,
            },
        ],
        fireworks: { x0: 980, x1: 1470, y0: 40, y1: 250, launchY: 610 },
    },
    splash() {
        // gut ein Drittel auf dem Wasser, der Rest auf der Promenade
        const x = Math.random() * W;
        const rt = railTop(x);
        if (Math.random() < 0.38 && x < 1340) {
            const y = WATER_TOP + 8 + Math.random() * Math.max(10, rt - WATER_TOP - 14);
            return { x, y, size: 2 + ((y - WATER_TOP) / Math.max(1, rt - WATER_TOP)) * 4 };
        }
        const top = rt + 110;
        const y = top + Math.random() * Math.max(10, H - top);
        return { x, y, size: 3 + ((y - top) / Math.max(1, H - top)) * 8 };
    },
};
