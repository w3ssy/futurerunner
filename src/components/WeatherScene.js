import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { clockParts, cm, compass, dayName, formatLongDate, formatTime, relativeAge, shortDate, temp } from '../format';
import { LiveClock, SecondsRuler } from './SegmentClock';
import { RhineCapsule } from './RhineCapsule';
import { RefreshIcon, SnowflakeIcon, WarningIcon, WeatherIcon } from './Icons';
export function snowState(data) {
    if (!data)
        return 'none';
    if (data.current.condition === 'snow' || data.current.snowfall > 0)
        return 'now';
    if (data.nextSnow && data.nextSnow.daysAhead <= 4)
        return 'soon';
    return 'none';
}
/**
 * Regenstärke (0–1) für die Animation im Hintergrund. Das Bild zeigt ohnehin Regen,
 * darum bleibt bei trockenem Wetter ein Hauch übrig; bei Schneefall gar keiner.
 */
export function rainLevel(data) {
    if (!data)
        return 0.45;
    const c = data.current;
    if (snowState(data) === 'now')
        return 0;
    const byCondition = {
        storm: 1,
        rain: 0.75,
        sleet: 0.55,
        drizzle: 0.4,
    };
    const fromAmount = c.precipitation > 0 ? 0.35 + c.precipitation * 0.15 : 0;
    return Math.min(1, Math.max(byCondition[c.condition] ?? 0.1, fromAmount));
}
/**
 * Wie oft es im Hintergrund hinter den Wolken blitzt: bei Gewitter oft, bei Regen am
 * Abend und in der Nacht selten, sonst nie (tagsüber würde der helle Himmel ausbrennen).
 */
export function lightningLevel(data, time) {
    if (!data || snowState(data) === 'now')
        return 'off';
    switch (data.current.condition) {
        case 'storm':
            return 'often';
        case 'rain':
        case 'sleet':
            return time === 'abend' || time === 'nacht' ? 'rare' : 'off';
        default:
            return 'off';
    }
}
/** Hauptanzeige über der Stadt: Ort, Uhr, aktuelles Wetter, Schnee, Abrufstatus. */
export function WeatherReadout({ data, error, loading, now, snow, onRefresh, rhine }) {
    const { hhmm, ss } = clockParts(now);
    return (_jsxs("section", { className: "readout", "aria-labelledby": "scene-title", children: [_jsx("h1", { id: "scene-title", className: "readout-place", tabIndex: -1, children: "K\u00F6ln-Deutz" }), _jsx("p", { className: "readout-date", children: formatLongDate(now) }), _jsx(LiveClock, { hhmm: hhmm, iso: new Date(now).toISOString() }), _jsx(SecondsRuler, { seconds: Number(ss) }), data ? (_jsxs(_Fragment, { children: [_jsx(Current, { data: data, snow: snow }), rhine ? (_jsx("div", { className: "capsules", children: _jsx(RhineCapsule, { data: rhine.data, error: rhine.error }) })) : null, _jsxs("div", { className: "fetch", children: [_jsx(FetchStatus, { data: data, now: now, clientError: error }), _jsxs("button", { type: "button", className: "chip-btn", onClick: onRefresh, disabled: loading, children: [_jsx(RefreshIcon, { className: loading ? 'spin' : undefined }), _jsx("span", { children: loading ? 'Lädt …' : 'Aktualisieren' })] })] })] })) : (_jsx(ErrorOrLoading, { error: error, loading: loading, onRefresh: onRefresh }))] }));
}
function Current({ data, snow }) {
    const c = data.current;
    const rounded = Math.round(c.temperature);
    return (_jsxs("div", { className: "current", children: [_jsx("h2", { className: "sr-only", children: "Aktuelles Wetter" }), _jsx(WeatherIcon, { condition: c.condition, isDay: c.isDay, className: "current-icon" }), _jsxs("p", { className: "current-temp", children: [_jsx("span", { className: "sr-only", children: "Temperatur " }), _jsx("span", { className: "current-value", children: `${rounded < 0 ? '−' : ''}${Math.abs(rounded)}` }), _jsx("span", { className: "current-unit", children: "\u00B0C" })] }), _jsxs("div", { className: "current-text", children: [_jsx("p", { className: "current-label", children: c.label }), _jsxs("dl", { className: "current-facts", children: [_jsxs("div", { children: [_jsx("dt", { children: "Gef\u00FChlt" }), _jsx("dd", { children: temp(c.apparentTemperature) })] }), _jsxs("div", { children: [_jsx("dt", { children: "Wind" }), _jsxs("dd", { children: [Math.round(c.windSpeed), " km/h ", compass(c.windDirection)] })] }), _jsxs("div", { children: [_jsx("dt", { children: "Feuchte" }), _jsxs("dd", { children: [Math.round(c.humidity), " %"] })] }), c.precipitation > 0 ? (_jsxs("div", { children: [_jsx("dt", { children: "Niederschlag" }), _jsxs("dd", { children: [c.precipitation.toLocaleString('de-DE'), " mm"] })] })) : null, _jsx(SnowFact, { data: data, state: snow })] })] })] }));
}
/**
 * Schnee als dezenter Eintrag in der Faktenzeile. Kommt Schnee oder schneit es,
 * wird der Eintrag eisblau mit „!“-Plakette; Einzelheiten stehen im Tooltip
 * und für Screenreader im Text.
 */
function SnowFact({ data, state }) {
    const s = data.nextSnow;
    let short;
    let detail;
    if (state === 'now') {
        const todayAmount = data.days[0]?.snowfallSum ?? 0;
        short = todayAmount >= 0.1 ? `es schneit · ca. ${cm(todayAmount)}` : 'es schneit';
        detail = todayAmount >= 0.1 ? `Heute insgesamt ca. ${cm(todayAmount)} erwartet` : 'Menge laut Prognose gering';
    }
    else if (s) {
        const when = s.daysAhead === 0 ? 'heute' : s.daysAhead === 1 ? 'morgen' : `${dayName(s.date, data.today, true)}, ${shortDate(s.date)}`;
        short = s.amountCm !== null ? `${when} · ca. ${cm(s.amountCm)}` : when;
        const parts = [s.amountCm !== null ? `ca. ${cm(s.amountCm)} Neuschnee` : 'Menge nicht angegeben'];
        if (s.daysAhead > 1)
            parts.push(`in ${s.daysAhead} Tagen`);
        if (s.probability !== null)
            parts.push(`Niederschlagsrisiko ${s.probability} %`);
        detail = parts.join(' · ');
    }
    else {
        short = 'nicht in Sicht';
        detail = `Keine Schneeprognose für die nächsten ${data.snowHorizonDays} Tage`;
    }
    return (_jsxs("div", { className: "snow-fact", "data-state": state, title: detail, children: [_jsxs("dt", { children: [state !== 'none' ? (_jsx("span", { className: "snow-flag", "aria-hidden": "true", children: "!" })) : (_jsx(SnowflakeIcon, { className: "snow-fact-icon" })), "Schnee"] }), _jsxs("dd", { children: [short, _jsxs("span", { className: "sr-only", children: [" (", detail, ")"] })] })] }));
}
function FetchStatus({ data, now, clientError }) {
    if (data.stale || clientError) {
        const reason = data.stale ? data.staleReason ?? 'Anbieter nicht erreichbar' : clientError;
        return (_jsxs("p", { className: "stale", role: "status", children: [_jsx(WarningIcon, {}), _jsxs("span", { children: [_jsx("strong", { children: "Veraltet" }), " \u00B7 ", reason, ". Letzter erfolgreicher Abruf ", formatTime(data.fetchedAt), " Uhr (", relativeAge(data.fetchedAt, now), ")"] })] }));
    }
    return (_jsxs("p", { className: "fetch-status", children: ["Abruf ", formatTime(data.fetchedAt), " \u00B7 Messung ", formatTime(data.current.observedAt), " \u00B7 ", data.source] }));
}
function ErrorOrLoading({ error, loading, onRefresh }) {
    if (!error) {
        return (_jsx("p", { className: "readout-wait", role: "status", children: loading ? 'Wetterdaten werden geladen …' : 'Noch keine Wetterdaten.' }));
    }
    return (_jsxs("div", { className: "readout-error", role: "alert", children: [_jsx(WarningIcon, { className: "readout-error-icon" }), _jsxs("div", { children: [_jsx("h2", { children: "Keine Wetterdaten verf\u00FCgbar" }), _jsxs("p", { children: [error, ". Es liegt noch kein fr\u00FCherer Abruf vor, der angezeigt werden k\u00F6nnte."] }), _jsx("p", { children: "Neuer Versuch automatisch alle 5 Minuten." }), _jsxs("button", { type: "button", className: "btn", onClick: onRefresh, disabled: loading, children: [_jsx(RefreshIcon, {}), _jsx("span", { children: "Jetzt erneut versuchen" })] })] })] }));
}
