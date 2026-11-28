import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { formatTime } from '../format';
import { WaveIcon } from './Icons';
const TREND = {
    steigend: { arrow: '↗', text: 'steigend' },
    fallend: { arrow: '↘', text: 'fallend' },
    gleich: { arrow: '→', text: 'gleichbleibend' },
};
const meters = (cm) => (cm / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Wasserstand am Pegel Köln als Kapsel neben der Schneemeldung. */
export function RhineCapsule({ data, error }) {
    if (!data) {
        if (!error)
            return null;
        return (_jsxs("div", { className: "capsule plate rhine", "data-state": "error", role: "group", "aria-labelledby": "rhine-title", children: [_jsx(WaveIcon, { className: "rhine-icon" }), _jsxs("div", { children: [_jsx("h2", { id: "rhine-title", className: "rhine-headline", children: "Rhein" }), _jsxs("p", { className: "rhine-detail", children: ["Pegel nicht abrufbar: ", error] })] })] }));
    }
    const trend = TREND[data.trend];
    const flag = data.alert === 'mark2'
        ? 'Hochwasser · Marke II'
        : data.alert === 'mark1'
            ? 'Hochwasser · Marke I'
            : data.state === 'high'
                ? 'Hochwasser'
                : data.state === 'low'
                    ? 'Niedrigwasser'
                    : null;
    const state = data.alert || data.state === 'high' ? 'high' : data.state === 'low' ? 'low' : 'normal';
    const facts = [];
    if (data.waterTempC !== null)
        facts.push(`${data.waterTempC.toLocaleString('de-DE', { maximumFractionDigits: 1 })} °C`);
    if (data.dischargeM3s !== null)
        facts.push(`${Math.round(data.dischargeM3s).toLocaleString('de-DE')} m³/s`);
    return (_jsxs("div", { className: "capsule plate rhine", "data-state": state, role: "group", "aria-labelledby": "rhine-title", children: [_jsx(WaveIcon, { className: "rhine-icon" }), _jsxs("div", { className: "rhine-text", children: [_jsxs("h2", { id: "rhine-title", className: "rhine-headline", children: [_jsx("span", { className: "rhine-name", children: "Rhein" }), _jsxs("span", { className: "rhine-level", children: [meters(data.levelCm), " m"] }), _jsxs("span", { className: "rhine-trend", "data-trend": data.trend, children: [_jsx("span", { "aria-hidden": "true", children: trend.arrow }), " ", trend.text] })] }), flag ? _jsx("p", { className: "rhine-flag", children: flag }) : null, _jsxs("p", { className: "rhine-detail", children: [facts.join(' · '), facts.length ? ' · ' : '', data.stale ? (_jsxs("span", { className: "rhine-stale", title: data.staleReason ?? undefined, children: ["Veraltet, Stand ", formatTime(data.measuredAt)] })) : (_jsxs(_Fragment, { children: ["Stand ", formatTime(data.measuredAt)] }))] })] }), _jsx(Sparkline, { data: data })] }));
}
/** Verlauf der letzten 48 h als Linie; für Screenreader als Text mit Spanne. */
function Sparkline({ data }) {
    const pts = data.history;
    if (pts.length < 2)
        return null;
    const values = pts.map((p) => p.v);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = Math.max(max - min, 4); // flache Linien nicht künstlich aufblasen
    const mid = (min + max) / 2;
    const W = 100;
    const H = 30;
    const points = values
        .map((v, i) => `${((i / (values.length - 1)) * W).toFixed(1)},${(H / 2 - ((v - mid) / span) * (H - 6)).toFixed(1)}`)
        .join(' ');
    const last = points.split(' ').at(-1).split(',');
    return (_jsxs("figure", { className: "rhine-spark", children: [_jsxs("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", "aria-hidden": "true", children: [_jsx("polyline", { points: points, fill: "none", stroke: "currentColor", strokeWidth: "1.6", vectorEffect: "non-scaling-stroke" }), _jsx("circle", { cx: last[0], cy: last[1], r: "2.2", fill: "currentColor" })] }), _jsx("figcaption", { className: "rhine-spark-label", children: "48 h" }), _jsxs("span", { className: "sr-only", children: ["Verlauf der letzten 48 Stunden zwischen ", meters(min), " und ", meters(max), " Metern."] })] }));
}
