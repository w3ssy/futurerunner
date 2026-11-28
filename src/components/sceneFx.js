/**
 * Bewegte Effekte über dem Deutz-Bild, gezeichnet auf zwei Canvas:
 * – Wasser-Canvas (nur der Streifen WATER_BOX, liegt in .city-stage):
 *   Wellenbewegung der Lichtspiegelungen auf dem Rhein, läuft dauerhaft.
 * – Regen-Canvas (ganze Bildfläche): Regen in zwei Tiefenschichten und
 *   Spritzer auf Boden und Wasser. Zeichnet nur, solange es regnet –
 *   sonst bleibt die Ebene leer und kostet keine Frames.
 *
 * Getrennt, weil ein vollflächiges Canvas, das 30-mal pro Sekunde neu
 * gezeichnet wird, den Browser zwingt, die ganze Szene ständig neu
 * zusammenzusetzen – auch bei trockenem Wetter.
 *
 * Alle Motivkoordinaten beziehen sich auf das Originalbild (1672 × 941).
 * Das Regen-Canvas deckt dieselbe Fläche ab wie das <img> mit object-fit: cover;
 * die Bildposition kommt aus den CSS-Variablen --pos-x / --pos-y.
 */
export const IMG_W = 1672;
export const IMG_H = 941;
/** Wasserfläche zwischen Brückenpfeilern und Oberkante Geländer. */
export const WATER_TOP = 596;
export const WATER_POLY = [
    [0, WATER_TOP],
    [1352, WATER_TOP],
    [1352, 646],
    [1100, 660],
    [850, 678],
    [400, 705],
    [0, 728],
];
/**
 * Fläche des Wasser-Canvas in Bildkoordinaten, mit etwas Rand für die
 * Verschiebung der Streifen. Muss zu .city-water in scene.css passen.
 */
export const WATER_BOX = { x: 0, y: 590, w: 1360, h: 142 };
export const waterBottom = (x) => 728 - Math.min(x, 1352) * 0.061;
/** Oberkante des sichtbaren Bodens (hinter dem Geländer). */
export const floorTop = (x) => Math.max(702, 872 - x * 0.124);
/** Regen braucht flüssige Bewegung … */
const RAIN_FPS = 30;
/** … die Wasserspiegelung bewegt sich nur um wenige Pixel und wirkt mit 20 fps genauso ruhig. */
const WATER_FPS = 20;
const MAX_DROPS = 420;
function surface(canvas) {
    return { canvas, ctx: canvas.getContext('2d'), W: 0, H: 0, s: 1, ox: 0, oy: 0 };
}
export function startSceneFx(waterCanvas, rainCanvas, initialImg, initialRain) {
    let img = initialImg;
    let prevImg = null;
    let fadeStart = 0;
    let fadeMs = 0;
    let flow = 1;
    let targetFlow = 1;
    /** Phase der Wasserbewegung – läuft mit dem Strömungstempo, nicht mit der Uhr. */
    let tw = 0;
    const water = surface(waterCanvas);
    const wet = surface(rainCanvas);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let targetRain = clamp01(initialRain);
    let rain = targetRain;
    let raf = 0;
    let lastTick = 0;
    let lastWater = 0;
    let lastRain = 0;
    let t = 0;
    let dpr = 1;
    /** Regen-Canvas enthält noch Gezeichnetes und muss beim Aufhören einmal geleert werden. */
    let wetDirty = false;
    const drops = [];
    const splashes = [];
    let splashDebt = 0;
    function size(sf) {
        const rect = sf.canvas.getBoundingClientRect();
        sf.W = Math.max(1, Math.round(rect.width * dpr));
        sf.H = Math.max(1, Math.round(rect.height * dpr));
        sf.canvas.width = sf.W;
        sf.canvas.height = sf.H;
    }
    function measure() {
        dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        // Wasser: Canvas sitzt in .city-stage genau über WATER_BOX
        size(water);
        water.s = water.W / WATER_BOX.w;
        water.ox = -WATER_BOX.x * water.s;
        water.oy = -WATER_BOX.y * water.s;
        // Regen: ganze Bildfläche wie das Foto mit object-fit: cover
        size(wet);
        const cs = getComputedStyle(wet.canvas);
        const px = parseFloat(cs.getPropertyValue('--pos-x')) || 0.5;
        const py = parseFloat(cs.getPropertyValue('--pos-y')) || 0.5;
        wet.s = Math.max(wet.W / IMG_W, wet.H / IMG_H);
        wet.ox = (wet.W - IMG_W * wet.s) * px;
        wet.oy = (wet.H - IMG_H * wet.s) * py;
        wetDirty = true;
        drops.length = 0;
        for (let i = 0; i < MAX_DROPS; i++)
            drops.push(newDrop(true));
    }
    function newDrop(anywhere) {
        const { W, H } = wet;
        const near = Math.random() < 0.28;
        const len = (near ? 22 + Math.random() * 22 : 9 + Math.random() * 11) * dpr;
        return {
            x: Math.random() * (W + H * 0.1),
            y: anywhere ? Math.random() * H : -len - Math.random() * H * 0.2,
            len,
            speed: H * (near ? 1.5 + Math.random() * 0.5 : 0.85 + Math.random() * 0.3),
            near,
        };
    }
    // Eigene Kopie der gerade gewählten srcset-Variante: Beim <img> meldet naturalWidth
    // eine auf die Pixeldichte umgerechnete Breite, drawImage arbeitet aber in Bitmap-Pixeln.
    const sources = new Map();
    function sourceImage(el) {
        const url = el.currentSrc || el.src;
        if (!url)
            return null;
        let source = sources.get(url);
        if (!source) {
            if (sources.size >= 4)
                sources.delete(sources.keys().next().value);
            source = new Image();
            source.decoding = 'async';
            source.src = url;
            sources.set(url, source);
        }
        return source.complete && source.naturalWidth ? source : null;
    }
    function drawWater(now) {
        const cur = sourceImage(img);
        if (!cur)
            return;
        const k = prevImg && fadeMs > 0 ? Math.min(1, (now - fadeStart) / fadeMs) : 1;
        const prev = k < 1 && prevImg ? sourceImage(prevImg) : null;
        if (k >= 1)
            prevImg = null;
        if (prev) {
            drawWaterFrom(prev, 1);
            drawWaterFrom(cur, k);
        }
        else {
            drawWaterFrom(cur, 1);
        }
    }
    function drawWaterFrom(src, alpha) {
        const { ctx, s, ox, oy } = water;
        if (!ctx)
            return;
        const ss = src.naturalWidth / IMG_W;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        WATER_POLY.forEach(([x, y], i) => (i ? ctx.lineTo(ox + x * s, oy + y * s) : ctx.moveTo(ox + x * s, oy + y * s)));
        ctx.closePath();
        ctx.clip();
        const bottom = 728;
        const step = 2;
        for (let y = WATER_TOP; y < bottom; y += step) {
            const depth = (y - WATER_TOP) / (bottom - WATER_TOP);
            // feine Kräuselung der Lichtspiegelungen
            const ripple = Math.sin(y * 0.45 - tw * 1.7 + Math.sin(y * 0.06 + tw * 0.45) * 2.2) * (0.5 + depth * 2.4);
            // langsame, breite Dünung: der Fluss hebt und senkt sich ganz leicht
            const swell = Math.sin(y * 0.07 - tw * 0.55) * (0.8 + depth * 2.2);
            const dy = Math.sin(tw * 0.4 + y * 0.025) * (0.4 + depth * 0.9);
            const dx = ripple + swell;
            ctx.drawImage(src, 0, (y + dy) * ss, src.naturalWidth, step * ss, ox + dx * s, oy + y * s, IMG_W * s, step * s + 0.6);
        }
        ctx.restore();
    }
    function drawRain(dt, active, slant) {
        const { ctx, H } = wet;
        if (!ctx || active === 0)
            return;
        for (const near of [false, true]) {
            ctx.beginPath();
            for (let i = 0; i < active; i++) {
                const d = drops[i];
                if (d.near !== near)
                    continue;
                d.y += d.speed * dt;
                d.x -= d.speed * dt * slant;
                if (d.y - d.len > H)
                    Object.assign(d, newDrop(false));
                ctx.moveTo(d.x, d.y);
                ctx.lineTo(d.x - d.len * slant, d.y + d.len);
            }
            ctx.lineWidth = (near ? 1.3 : 0.8) * dpr;
            ctx.strokeStyle = near ? 'rgba(205, 230, 242, 0.32)' : 'rgba(170, 205, 222, 0.22)';
            ctx.stroke();
        }
    }
    function drawSplashes(dt, level) {
        const { ctx, s, ox, oy } = wet;
        if (!ctx)
            return;
        splashDebt += level * 38 * dt;
        while (splashDebt >= 1) {
            splashDebt -= 1;
            const x = Math.random() * IMG_W;
            let y;
            let size;
            if (Math.random() < 0.38 && x < 1352) {
                const yb = waterBottom(x);
                y = WATER_TOP + 6 + Math.random() * (yb - WATER_TOP - 8);
                size = 2 + ((y - WATER_TOP) / (yb - WATER_TOP)) * 4;
            }
            else {
                const top = floorTop(x);
                y = top + Math.random() * (IMG_H - top);
                size = 3 + ((y - 700) / (IMG_H - 700)) * 7;
            }
            splashes.push({ x, y, age: 0, life: 0.45 + Math.random() * 0.35, size });
        }
        ctx.lineWidth = 1 * dpr;
        for (let i = splashes.length - 1; i >= 0; i--) {
            const p = splashes[i];
            p.age += dt;
            if (p.age >= p.life) {
                splashes.splice(i, 1);
                continue;
            }
            const k = p.age / p.life;
            const rx = p.size * (0.3 + k) * s;
            ctx.beginPath();
            ctx.ellipse(ox + p.x * s, oy + p.y * s, rx, rx * 0.3, 0, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(215, 235, 245, ${(0.45 * (1 - k)).toFixed(3)})`;
            ctx.stroke();
        }
    }
    function frame(now) {
        raf = requestAnimationFrame(frame);
        // Zustand läuft mit jedem Browser-Frame weiter, gezeichnet wird je Ebene im eigenen Takt
        const tick = lastTick ? Math.min((now - lastTick) / 1000, 0.1) : 0;
        lastTick = now;
        t += tick;
        flow += (targetFlow - flow) * Math.min(1, tick * 0.3);
        tw += tick * flow;
        rain += (targetRain - rain) * Math.min(1, tick * 0.8);
        if (rain < 0.002 && targetRain === 0)
            rain = 0;
        // 2 ms Spielraum, damit bei 60 Hz exakt jeder 3. (Wasser) bzw. 2. Frame (Regen) zeichnet
        if (water.ctx && now - lastWater >= 1000 / WATER_FPS - 2) {
            lastWater = now;
            water.ctx.clearRect(0, 0, water.W, water.H);
            drawWater(now);
        }
        // Böen: Zwei langsame, gegeneinander verschobene Wellen (≈ 48 s und 2 min)
        // lassen den Regen mal anschwellen, mal nachlassen – und dabei schräger fallen.
        const g = 0.5 + 0.5 * (0.6 * Math.sin(t * 0.13) + 0.4 * Math.sin(t * 0.052 + 1.3));
        const level = Math.min(1, rain * (0.5 + 0.8 * g));
        const slant = 0.04 + 0.07 * g;
        const active = Math.round(level * MAX_DROPS);
        if (!wet.ctx)
            return;
        if (active === 0 && splashes.length === 0 && level === 0) {
            // Trocken: Ebene einmal leeren und danach in Ruhe lassen
            if (wetDirty) {
                wet.ctx.clearRect(0, 0, wet.W, wet.H);
                wetDirty = false;
            }
            return;
        }
        if (now - lastRain < 1000 / RAIN_FPS - 2)
            return;
        const dt = lastRain ? Math.min((now - lastRain) / 1000, 0.1) : 1 / RAIN_FPS;
        lastRain = now;
        wet.ctx.clearRect(0, 0, wet.W, wet.H);
        wetDirty = true;
        drawSplashes(dt, level);
        drawRain(dt, active, slant);
    }
    function clearAll() {
        water.ctx?.clearRect(0, 0, water.W, water.H);
        wet.ctx?.clearRect(0, 0, wet.W, wet.H);
        wetDirty = false;
    }
    function run() {
        cancelAnimationFrame(raf);
        raf = 0;
        if (reduced.matches || document.hidden) {
            clearAll();
            return;
        }
        lastTick = 0;
        lastWater = 0;
        lastRain = 0;
        raf = requestAnimationFrame(frame);
    }
    const ro = new ResizeObserver(() => {
        measure();
    });
    ro.observe(waterCanvas);
    ro.observe(rainCanvas);
    measure();
    document.addEventListener('visibilitychange', run);
    reduced.addEventListener('change', run);
    run();
    return {
        setRain(level) {
            targetRain = clamp01(level);
        },
        setImage(next, ms) {
            if (next === img)
                return;
            prevImg = img;
            img = next;
            fadeStart = performance.now();
            fadeMs = Math.max(0, ms);
        },
        setFlow(factor) {
            targetFlow = Number.isFinite(factor) ? Math.min(1.8, Math.max(0.6, factor)) : 1;
        },
        stop() {
            cancelAnimationFrame(raf);
            ro.disconnect();
            document.removeEventListener('visibilitychange', run);
            reduced.removeEventListener('change', run);
        },
    };
}
function clamp01(n) {
    return Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
}
