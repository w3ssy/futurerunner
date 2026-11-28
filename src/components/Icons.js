import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
function Svg({ title, children, ...rest }) {
    return (_jsxs("svg", { viewBox: "0 0 24 24", width: "1em", height: "1em", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "square", strokeLinejoin: "miter", role: title ? 'img' : undefined, "aria-hidden": title ? undefined : true, ...rest, children: [title ? _jsx("title", { children: title }) : null, children] }));
}
const cloud = _jsx("path", { d: "M6.5 18h11a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 7.3 9.6 4.2 4.2 0 0 0 6.5 18Z" });
const cloudHigh = _jsx("path", { d: "M6.5 14.5h11a3.2 3.2 0 0 0 .3-6.4A5 5 0 0 0 7.4 6.8a3.9 3.9 0 0 0-.9 7.7Z" });
export function WeatherIcon({ condition, isDay = true, ...rest }) {
    switch (condition) {
        case 'clear':
            return isDay ? (_jsxs(Svg, { ...rest, children: [_jsx("circle", { cx: "12", cy: "12", r: "4.2" }), _jsx("path", { d: "M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" })] })) : (_jsx(Svg, { ...rest, children: _jsx("path", { d: "M15.5 3.8A8.3 8.3 0 1 0 20.2 15a6.6 6.6 0 0 1-4.7-11.2Z" }) }));
        case 'partly':
            return (_jsxs(Svg, { ...rest, children: [isDay ? (_jsx("path", { d: "M8.5 3v1.8M3 8.5h1.8M4.6 4.6l1.3 1.3M12.4 4.6l-1.3 1.3M5.6 11.3a3.6 3.6 0 1 1 6.4-3.5" })) : (_jsx("path", { d: "M9.8 2.8a5.4 5.4 0 1 0 3 8" })), _jsx("path", { d: "M8 20h9.5a3.2 3.2 0 0 0 .3-6.4 5 5 0 0 0-9.4-1.3A3.9 3.9 0 0 0 8 20Z" })] }));
        case 'cloudy':
            return (_jsxs(Svg, { ...rest, children: [_jsx("path", { d: "M4.5 9.5a4 4 0 0 1 7-2.3" }), cloud] }));
        case 'fog':
            return (_jsxs(Svg, { ...rest, children: [cloudHigh, _jsx("path", { d: "M3 17.5h13M7 20.5h14M3 14.5h3" })] }));
        case 'drizzle':
            return (_jsxs(Svg, { ...rest, children: [cloudHigh, _jsx("path", { d: "M8 18v.6M12 19.5v.6M16 18v.6M10 21.5v.6M14 21.5v.6" })] }));
        case 'rain':
            return (_jsxs(Svg, { ...rest, children: [cloudHigh, _jsx("path", { d: "M8.5 17l-1 3.5M12.5 17l-1 3.5M16.5 17l-1 3.5" })] }));
        case 'sleet':
            return (_jsxs(Svg, { ...rest, children: [cloudHigh, _jsx("path", { d: "M8.5 17l-1 3.5M15.5 17l-1 3.5" }), _jsx("path", { d: "M12 18.2v3M10.7 19.7h2.6" })] }));
        case 'snow':
            return _jsx(SnowflakeIcon, { ...rest });
        case 'storm':
            return (_jsxs(Svg, { ...rest, children: [cloudHigh, _jsx("path", { d: "M12.8 15.5l-2.6 3.6h3.2l-2.4 3.4" })] }));
    }
}
export function SnowflakeIcon(props) {
    return (_jsxs(Svg, { ...props, children: [_jsx("path", { d: "M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5" }), _jsx("path", { d: "M9.6 3.9 12 6.2l2.4-2.3M9.6 20.1 12 17.8l2.4 2.3M4 10.4l3.2.9-.8-3.2M20 13.6l-3.2-.9.8 3.2M4 13.6l3.2-.9-.8 3.2M20 10.4l-3.2.9.8-3.2" })] }));
}
export function WarningIcon(props) {
    return (_jsxs(Svg, { ...props, children: [_jsx("path", { d: "M12 3 2.5 20h19L12 3Z" }), _jsx("path", { d: "M12 9.5v5M12 16.8v.6" })] }));
}
export function RefreshIcon(props) {
    return (_jsxs(Svg, { ...props, children: [_jsx("path", { d: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3" }), _jsx("path", { d: "M19.5 3.5v4.2h-4.2" })] }));
}
/** Würfel: 3D-Welt an/aus. */
export function CubeIcon(props) {
    return (_jsxs(Svg, { ...props, children: [_jsx("path", { d: "M12 2.8 20 7.2v9.6L12 21.2 4 16.8V7.2Z" }), _jsx("path", { d: "M4 7.2 12 11.6 20 7.2M12 11.6v9.6" })] }));
}
export function PowerIcon(props) {
    return (_jsxs(Svg, { ...props, children: [_jsx("path", { d: "M12 2.8v8.4" }), _jsx("path", { d: "M7 5.6a7.6 7.6 0 1 0 10 0" })] }));
}
export function SunMoonIcon({ mode, ...props }) {
    return mode === 'day' ? (_jsxs(Svg, { ...props, children: [_jsx("circle", { cx: "12", cy: "12", r: "4" }), _jsx("path", { d: "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" })] })) : (_jsx(Svg, { ...props, children: _jsx("path", { d: "M15.5 3.8A8.3 8.3 0 1 0 20.2 15a6.6 6.6 0 0 1-4.7-11.2Z" }) }));
}
export function ClockIcon(props) {
    return (_jsxs(Svg, { ...props, children: [_jsx("circle", { cx: "12", cy: "12", r: "8.5" }), _jsx("path", { d: "M12 7v5.2l3.4 2" })] }));
}
/** Wortmarke: schräges Parallelogramm mit Horizontlinie – eigenes Zeichen. */
export function BrandMark(props) {
    return (_jsxs("svg", { viewBox: "0 0 40 24", width: "2.5em", height: "1.5em", "aria-hidden": "true", ...props, children: [_jsx("path", { d: "M8 1h31l-7 22H1L8 1Z", fill: "var(--c-amber)" }), _jsx("path", { d: "M6.2 13.5h27.6", stroke: "var(--c-bg)", strokeWidth: "2.2" }), _jsx("path", { d: "M8.6 18.5h21.2", stroke: "var(--c-bg)", strokeWidth: "1.2" }), _jsx("circle", { cx: "22", cy: "8.4", r: "3.4", fill: "var(--c-bg)" })] }));
}
export function DropIcon(props) {
    return (_jsx(Svg, { ...props, children: _jsx("path", { d: "M12 3.2c3 4 5.6 7.3 5.6 10.3a5.6 5.6 0 0 1-11.2 0c0-3 2.6-6.3 5.6-10.3Z" }) }));
}
export function WaveIcon(props) {
    return (_jsxs(Svg, { ...props, children: [_jsx("path", { d: "M2.5 8.5c1.6 0 1.6-1.6 3.2-1.6s1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3 1.6" }), _jsx("path", { d: "M2.5 13.5c1.6 0 1.6-1.6 3.2-1.6s1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3 1.6" }), _jsx("path", { d: "M2.5 18.5c1.6 0 1.6-1.6 3.2-1.6s1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3 1.6" })] }));
}
