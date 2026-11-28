import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { countdown, formatTime, launchStatus, launchWhen } from '../format';
import { YouTubePlayer } from './YouTubePlayer';
import { WarningIcon } from './Icons';
import shellImg from '../assets/design/orbit-tv-shell.webp';
import knobImg from '../assets/design/orbit-selector.webp';
import standbyImg from '../assets/design/orbit-standby.webp';
import standbySmall from '../assets/design/orbit-standby-960.webp';
const MODES = [
    { value: 'auto', label: 'Auto' },
    { value: 'iss', label: 'ISS' },
    { value: 'replay', label: 'Replay' },
];
/** Fehlgeschlagene Videos werden so lange übersprungen, danach erneut versucht. */
const FAIL_TTL_MS = 10 * 60_000;
function readStored(key, allowed, fallback) {
    try {
        const v = localStorage.getItem(key);
        return v && allowed.includes(v) ? v : fallback;
    }
    catch {
        return fallback;
    }
}
function useStored(key, allowed, fallback) {
    const [value, setValue] = useState(() => readStored(key, allowed, fallback));
    return [
        value,
        (v) => {
            setValue(v);
            try {
                localStorage.setItem(key, v);
            }
            catch {
                /* nur für diese Sitzung */
            }
        },
    ];
}
function useReducedMotion() {
    const query = '(prefers-reduced-motion: reduce)';
    const [reduced, setReduced] = useState(() => window.matchMedia?.(query).matches ?? false);
    useEffect(() => {
        const mq = window.matchMedia?.(query);
        if (!mq)
            return;
        const on = () => setReduced(mq.matches);
        mq.addEventListener('change', on);
        return () => mq.removeEventListener('change', on);
    }, []);
    return reduced;
}
function hostOf(url) {
    try {
        const h = new URL(url).hostname.replace(/^www\./, '');
        return h === 'x.com' || h === 'twitter.com' ? 'X' : h;
    }
    catch {
        return 'Anbieter';
    }
}
const via = (w) => (w.kind === 'youtube' ? `${w.publisher ?? 'YouTube'} · YouTube` : w.kind === 'x' ? `${w.publisher && w.publisher !== 'X' ? `${w.publisher} · ` : ''}X` : w.publisher ?? hostOf(w.url));
const launchTitle = (l) => l.mission ?? l.name;
export function OrbitTv({ data, error, now }) {
    const [mode, setMode] = useStored('fr-tv-mode', ['auto', 'iss', 'replay'], 'auto');
    const [power, setPower] = useStored('fr-tv-power', ['on', 'off'], 'on');
    const [muted, setMuted] = useState(true); // startet immer stumm
    const [failed, setFailed] = useState({});
    const [apiDown, setApiDown] = useState(false);
    const sticky = useRef(null);
    const reducedMotion = useReducedMotion();
    const isFailed = (id) => failed[id] !== undefined && now - failed[id] < FAIL_TTL_MS;
    const markFailed = (id) => setFailed((f) => ({ ...f, [id]: Date.now() }));
    // ── Sender bestimmen ────────────────────────────────────────────────
    const external = [];
    let target = null;
    const issChannel = data?.channels.find((c) => c.status !== 'offline' && c.status !== 'blocked' && !isFailed(c.videoId)) ?? null;
    const issTarget = issChannel
        ? {
            videoId: issChannel.videoId,
            kind: 'iss',
            program: `ISS live · ${issChannel.key === 'sen' ? 'Sen 4K' : 'NASA HD'}`,
            sourceName: `${issChannel.name} · YouTube`,
            sourceUrl: issChannel.watchUrl,
        }
        : null;
    if (data && !apiDown) {
        if (mode === 'auto') {
            const live = data.live.filter((b) => !isFailed(b.videoId));
            // Stabil bleiben: laufende Übertragung behalten, solange sie live ist
            const pick = live.find((b) => b.videoId === sticky.current) ?? live[0] ?? null;
            sticky.current = pick?.videoId ?? null;
            target = pick
                ? {
                    videoId: pick.videoId,
                    kind: 'live',
                    program: `Live · ${pick.launchName}`,
                    sourceName: `${pick.publisher ?? 'YouTube'} · YouTube`,
                    sourceUrl: pick.url,
                }
                : issTarget;
            // Übertragungen, die hier nicht laufen (X, gesperrt, nicht bestätigt): Link zum Anbieter
            for (const l of data.onAir) {
                if (pick && pick.launchId === l.id)
                    continue;
                const w = l.webcasts.find((x) => x.kind !== 'youtube') ?? l.webcasts[0];
                external.push({ key: l.id, text: `${launchTitle(l)} – Übertragungsfenster läuft`, url: w.url, via: via(w) });
            }
        }
        else if (mode === 'replay') {
            const r = data.replay;
            const playable = r?.webcast.videoId && r.embeddable !== false && !isFailed(r.webcast.videoId);
            if (r && playable) {
                target = {
                    videoId: r.webcast.videoId,
                    kind: 'replay',
                    program: `Replay · ${launchTitle(r.launch)} · ${launchWhen(r.launch.net, r.launch.precision?.id ?? null)}`,
                    sourceName: via(r.webcast),
                    sourceUrl: r.webcast.url,
                };
            }
            else {
                target = issTarget;
                if (r)
                    external.push({ key: 'replay', text: `Replay ${launchTitle(r.launch)} ist hier nicht abspielbar`, url: r.webcast.url, via: via(r.webcast) });
            }
        }
        else {
            target = issTarget;
        }
    }
    function onError(videoId, code) {
        if (code === -1)
            setApiDown(true);
        markFailed(videoId);
    }
    function onEnded(videoId) {
        // Livestream beendet → nächster Sender. Ein zu Ende gespieltes Replay bleibt stehen.
        if (target?.kind !== 'replay')
            markFailed(videoId);
    }
    // ── Darstellung ─────────────────────────────────────────────────────
    const on = power === 'on';
    let screen;
    if (!on) {
        screen = _jsx("p", { className: "tv-off", children: "Aus" });
    }
    else if (target) {
        screen = (_jsx(YouTubePlayer, { videoId: target.videoId, title: `Orbit TV: ${target.program}`, muted: muted, autoplay: !reducedMotion, onError: onError, onEnded: onEnded }));
    }
    else if (!data) {
        screen = (_jsx(Standby, { children: _jsx("p", { className: "tv-wait", role: "status", children: error ? `Programm nicht abrufbar: ${error}` : 'Programm wird geladen …' }) }));
    }
    else {
        screen = (_jsx(Standby, { children: _jsxs("div", { className: "tv-nosignal", role: "status", children: [_jsx("p", { className: "tv-nosignal-title", children: "Kein Signal" }), _jsx("p", { children: apiDown ? 'YouTube-Player nicht erreichbar.' : 'Beide ISS-Sender sind gerade nicht verfügbar.' })] }) }));
    }
    const program = !on ? 'Ausgeschaltet' : target ? target.program : data ? 'Kein Signal' : '–';
    return (_jsxs("section", { className: "tv", "aria-labelledby": "tv-title", "data-power": power, "data-kind": on ? target?.kind ?? 'none' : 'off', children: [_jsxs("div", { className: "tv-set", children: [_jsx("div", { className: "tv-screen", children: screen }, power), _jsx("img", { className: "tv-case", src: shellImg, alt: "", width: 1374, height: 1145 }), _jsx("h2", { id: "tv-title", className: "tv-title", children: "Orbit TV" }), _jsx("button", { type: "button", className: "tv-power", "aria-pressed": on, onClick: () => setPower(on ? 'off' : 'on'), "aria-label": "Fernseher an", title: on ? 'Fernseher ausschalten' : 'Fernseher einschalten' }), _jsx("button", { type: "button", className: "tv-knob", "aria-pressed": !muted, "aria-label": "Ton", title: muted ? 'Ton einschalten' : 'Ton ausschalten', onClick: () => setMuted((v) => !v), disabled: !on, children: _jsx("img", { src: knobImg, alt: "", width: 256, height: 256, "data-pos": muted ? 'off' : 'on' }) }), _jsx("div", { className: "tv-modes", role: "group", "aria-label": "Senderwahl", children: MODES.map((m) => (_jsx("button", { type: "button", className: "tv-key", "data-mode": m.value, "aria-pressed": mode === m.value, onClick: () => setMode(m.value), title: m.value === 'auto' && data && !data.youtube.enabled ? 'Ohne YouTube-Schlüssel bleibt Auto bei der ISS' : undefined, children: _jsx("span", { className: "tv-key-cap", children: m.label }) }, m.value))) })] }), _jsx("div", { className: "panel tv-panel", children: _jsxs("div", { className: "tv-info", children: [_jsxs("p", { className: "tv-line", children: [_jsx("span", { className: "tv-field", children: "L\u00E4uft" }), on && target ? (_jsx("span", { className: "tv-badge", "data-kind": target.kind, children: target.kind === 'replay' ? '▶ Replay' : '● Live' })) : null, _jsx("span", { className: "tv-program", children: program }), on ? _jsx("span", { className: "tv-badge tv-badge--sound", children: muted ? 'Ton aus' : 'Ton an' }) : null, on && target ? (_jsxs("a", { className: "tv-source", href: target.sourceUrl, target: "_blank", rel: "noopener noreferrer", children: [_jsx("span", { className: "sr-only", children: "Quelle: " }), target.sourceName, " \u2197"] })) : null] }), on && mode === 'auto' && data?.youtube.checkPhase && target?.kind !== 'live' ? (_jsx("p", { className: "tv-hint", children: "Pr\u00FCfphase: Auto schaltet um, sobald die \u00DCbertragung live ist." })) : null, external.slice(0, 2).map((x) => (_jsxs("p", { className: "tv-external", children: [_jsx("span", { children: x.text }), _jsxs("a", { href: x.url, target: "_blank", rel: "noopener noreferrer", children: ["Beim Anbieter ansehen (", x.via, ") \u2197"] })] }, x.key))), _jsx(NextLaunch, { data: data, now: now })] }) })] }));
}
/** Illustriertes Standbild hinter Lade- und Störungsmeldungen – sichtbar als „Standbild“ gekennzeichnet. */
function Standby({ children }) {
    return (_jsxs("div", { className: "tv-standby", children: [_jsx("img", { className: "tv-standby-img", src: standbyImg, srcSet: `${standbySmall} 960w, ${standbyImg} 1672w`, sizes: "(max-width: 780px) 90vw, 30vw", alt: "Standbild: die Erde aus dem Orbit", width: 1672, height: 941, decoding: "async" }), _jsx("span", { className: "tv-standby-tag", children: "Standbild" }), children] }));
}
function NextLaunch({ data, now }) {
    if (!data)
        return null;
    const n = data.next;
    return (_jsxs("div", { className: "tv-next", children: [_jsxs("p", { className: "tv-line", children: [_jsx("span", { className: "tv-field", children: "N\u00E4chster Start" }), n ? (_jsxs("span", { className: "tv-next-when", children: [launchWhen(n.net, n.precision?.id ?? null), n.precision && n.precision.id <= 2 ? _jsxs("span", { className: "tv-countdown", children: [" ", countdown(n.net, now)] }) : null] })) : (_jsx("span", { className: "tv-next-when", children: data.launches.fetchedAt ? 'Kein Start bekannt' : 'Startkalender nicht verfügbar' }))] }), n ? (_jsxs("p", { className: "tv-next-what", children: [_jsx("span", { className: "tv-next-name", children: [n.rocket, launchTitle(n), n.provider].filter(Boolean).join(' · ') }), n.estimated ? (_jsx("span", { className: "tv-tag", "data-tag": "estimated", children: "\u2248 gesch\u00E4tzt" })) : null, n.delayed && n.previousNet ? (_jsxs("span", { className: "tv-tag", "data-tag": "delayed", children: ["\u21B7 verschoben, zuvor ", launchWhen(n.previousNet, n.precision?.id ?? null)] })) : null, n.status.id !== 1 ? _jsx("span", { className: "tv-tag", children: launchStatus(n.status.id, n.status.name) }) : null] })) : null, data.launches.stale ? (_jsxs("p", { className: "tv-stale", role: "status", children: [_jsx(WarningIcon, {}), _jsxs("span", { title: data.launches.staleReason ?? undefined, children: ["Startdaten veraltet", data.launches.fetchedAt ? ` · Stand ${formatTime(data.launches.fetchedAt)} Uhr` : '', _jsxs("span", { className: "sr-only", children: [" \u00B7 ", data.launches.staleReason] })] })] })) : null] }));
}
