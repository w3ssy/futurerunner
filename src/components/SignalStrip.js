import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { count, formatTime } from '../format';
const PLATFORM = {
    instagram: 'Instagram',
    tiktok: 'TikTok',
    x: 'X',
};
/** Status immer mit Symbol und Text, nie nur über die Farbe. */
const STATUS = {
    not_connected: { symbol: '○', text: 'Nicht verbunden' },
    connected: { symbol: '●', text: 'Verbunden' },
    demo: { symbol: '◆', text: 'Demo' },
    error: { symbol: '✕', text: 'Fehler' },
};
/** Social-Zahlen als schmale Statuszeile am unteren Rand. */
export function SignalStrip({ data, error }) {
    const items = data?.items ?? placeholders();
    // Ohne Zahlen und mit gleichem Status reicht eine gemeinsame Angabe – wie im Entwurf.
    const uniform = items.every((m) => m.followers === null && m.status === items[0].status);
    return (_jsxs("section", { className: "signals", "aria-labelledby": "signals-title", children: [_jsx("h2", { id: "signals-title", className: "signals-title", children: "Signale" }), data?.demoMode ? (_jsx("p", { className: "demo-tag", role: "note", children: "Demo-Modus \u00B7 fiktive Zahlen" })) : null, error && !data ? (_jsxs("p", { className: "signals-error", role: "status", children: ["\u2715 Nicht abrufbar: ", error] })) : null, uniform ? (_jsxs("p", { className: "signal-group", "data-status": items[0].status, children: [_jsx("span", { className: "signal-names", children: items.map((m) => PLATFORM[m.platform]).join(' · ') }), _jsx(StatusText, { status: items[0].status })] })) : (_jsx("ul", { className: "signal-list", children: items.map((m) => (_jsx(Signal, { metric: m }, m.platform))) }))] }));
}
function StatusText({ status, time }) {
    const s = STATUS[status];
    return (_jsxs("span", { className: "signal-state", children: [_jsx("span", { className: "signal-symbol", "aria-hidden": "true", children: s.symbol }), ' ', s.text, time ? _jsxs("span", { className: "signal-time", children: [" ", formatTime(time)] }) : null] }));
}
function Signal({ metric }) {
    return (_jsxs("li", { className: "signal", "data-status": metric.status, title: metric.account ?? undefined, children: [_jsx("span", { className: "signal-name", children: PLATFORM[metric.platform] }), metric.followers !== null ? (_jsxs("span", { className: "signal-number", children: [count(metric.followers), _jsx("span", { className: "sr-only", children: " Follower" })] })) : null, _jsx(StatusText, { status: metric.status, time: metric.timestamp })] }));
}
function placeholders() {
    return ['instagram', 'tiktok', 'x'].map((platform) => ({
        platform,
        account: null,
        followers: null,
        timestamp: null,
        status: 'not_connected',
        source: 'none',
        message: null,
    }));
}
