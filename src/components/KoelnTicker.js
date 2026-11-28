import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useLayoutEffect, useRef, useState } from 'react';
import { formatTime } from '../format';
/** Laufgeschwindigkeit in CSS-Pixeln pro Sekunde – ruhig lesbar wie bei TV-Tickern. */
const SPEED = 70;
/** Meldungen jünger als das gelten als „Neu“. */
const FRESH_MS = 45 * 60_000;
/**
 * Laufband im n-tv-Stil mit Kölner Lokalnachrichten (Kölner Stadt-Anzeiger),
 * auf der Metallschiene aus dem Grafikpaket (ticker-rail / ticker-badge).
 * Die Liste steht zweimal hintereinander, damit das Band nahtlos endlos läuft;
 * die Kopie ist für Screenreader und Tastatur ausgeblendet. Anhalten per
 * Pausentaste, Maus oder Fokus; bei „Bewegung reduzieren“ steht das Band
 * still und lässt sich seitlich scrollen.
 */
export function KoelnTicker({ data, error, now }) {
    const trackRef = useRef(null);
    const [paused, setPaused] = useState(false);
    const items = data?.items ?? [];
    // Dauer aus der tatsächlichen Breite, damit das Tempo unabhängig von der Textmenge ist
    useLayoutEffect(() => {
        const track = trackRef.current;
        if (!track)
            return;
        const update = () => {
            const half = track.scrollWidth / 2;
            track.style.setProperty('--ticker-dur', `${Math.max(20, half / SPEED).toFixed(1)}s`);
        };
        update();
        const ro = new ResizeObserver(update);
        ro.observe(track);
        return () => ro.disconnect();
    }, [items]);
    const led = data ? (data.stale ? 'stale' : 'live') : error ? 'error' : 'wait';
    return (_jsxs("section", { className: "ticker", "aria-labelledby": "ticker-title", "data-paused": paused || undefined, children: [_jsxs("h2", { id: "ticker-title", className: "ticker-badge", children: [_jsx("span", { className: "ticker-led", "data-state": led, "aria-hidden": "true" }), "K\u00F6ln ", _jsx("span", { className: "ticker-badge-live", children: "Live" })] }), _jsx("div", { className: "ticker-window", children: items.length ? (_jsxs("div", { ref: trackRef, className: "ticker-track", children: [_jsx(TickerList, { items: items, now: now }), _jsx(TickerList, { items: items, now: now, copy: true })] })) : (_jsx("p", { className: "ticker-wait", role: "status", children: error ? `Nicht abrufbar: ${error}` : 'Meldungen werden geladen …' })) }), data ? (_jsxs("p", { className: "ticker-status", "data-state": led, title: data.stale && data.staleReason ? data.staleReason : undefined, children: [data.stale ? _jsx("span", { className: "ticker-state", children: "Veraltet" }) : _jsx("span", { className: "ticker-state ticker-state--live", children: "Stand" }), _jsx("time", { className: "ticker-stand", dateTime: data.fetchedAt, children: formatTime(data.fetchedAt) }), _jsxs("a", { className: "ticker-source", href: data.sourceUrl, target: "_blank", rel: "noopener noreferrer", children: ["KStA", _jsxs("span", { className: "sr-only", children: [" \u2013 ", data.source] })] })] })) : null, items.length ? (_jsx("button", { type: "button", className: "ticker-pause", "aria-pressed": paused, "aria-label": paused ? 'Laufband fortsetzen' : 'Laufband anhalten', title: paused ? 'Fortsetzen' : 'Anhalten', onClick: () => setPaused((p) => !p), children: paused ? (_jsx("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", children: _jsx("path", { d: "M4.5 2.5v11l9-5.5z", fill: "currentColor" }) })) : (_jsx("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", children: _jsx("path", { d: "M4 2.5h3v11H4zM9 2.5h3v11H9z", fill: "currentColor" }) })) })) : null] }));
}
function TickerList({ items, now, copy = false }) {
    return (_jsx("ul", { className: "ticker-list", "aria-hidden": copy || undefined, children: items.map((item) => {
            const fresh = now - Date.parse(item.publishedAt) < FRESH_MS;
            return (_jsxs("li", { className: "ticker-item", children: [fresh ? _jsx("span", { className: "ticker-new", children: "Neu" }) : null, _jsx("time", { className: "ticker-time", dateTime: item.publishedAt, children: formatTime(item.publishedAt) }), _jsx("span", { className: "ticker-section", children: item.section }), _jsx("a", { className: "ticker-title", href: item.url, target: "_blank", rel: "noopener noreferrer", tabIndex: copy ? -1 : undefined, children: item.title }), item.paid ? (_jsx("span", { className: "ticker-plus", title: "Artikel hinter der Bezahlschranke", children: "KStA+" })) : null] }, item.id));
        }) }));
}
