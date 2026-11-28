import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { cm, dayName, shortDate, temp } from '../format';
import { DropIcon, SnowflakeIcon, WeatherIcon } from './Icons';
/** Fünf Tage als durchgehende Leiste am unteren Rand der Szene. */
export function ForecastTape({ data }) {
    return (_jsxs("section", { className: "tape plate", "aria-labelledby": "tape-title", children: [_jsx("h2", { id: "tape-title", className: "sr-only", children: "Vorschau f\u00FCr f\u00FCnf Tage" }), data ? (_jsx("ol", { className: "tape-days", children: data.days.map((d) => {
                    const today = d.date === data.today;
                    const snowy = d.snowfallSum >= 0.1;
                    return (_jsxs("li", { className: "tape-day", "data-today": today || undefined, "data-snow": snowy || undefined, children: [_jsxs("p", { className: "tape-name", children: [dayName(d.date, data.today), _jsx("span", { className: "tape-date", children: shortDate(d.date) })] }), _jsxs("div", { className: "tape-main", children: [_jsx(WeatherIcon, { condition: d.condition, className: "tape-icon" }), _jsxs("p", { className: "tape-temps", children: [_jsxs("span", { className: "sr-only", children: [d.label, ". H\u00F6chstwert "] }), _jsx("span", { className: "tape-max", children: temp(d.tempMax) }), _jsx("span", { className: "sr-only", children: " Tiefstwert " }), _jsx("span", { className: "tape-min", children: temp(d.tempMin) })] })] }), _jsx("p", { className: "tape-extra", children: snowy ? (_jsxs("span", { className: "tape-snow", children: [_jsx(SnowflakeIcon, {}), _jsx("span", { className: "sr-only", children: "Schnee " }), cm(d.snowfallSum)] })) : (_jsxs("span", { className: "tape-precip", title: "Niederschlagsrisiko", children: [_jsx(DropIcon, {}), _jsx("span", { className: "sr-only", children: "Niederschlagsrisiko " }), d.precipitationProbability !== null ? `${d.precipitationProbability} %` : '–'] })) })] }, d.date));
                }) })) : (_jsx("p", { className: "tape-empty", children: "Vorschau erscheint, sobald Wetterdaten vorliegen." }))] }));
}
