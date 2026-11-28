import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { api, ApiRequestError } from '../api';
import { CityScene } from './CityScene';
import { BrandMark } from './Icons';
function mmss(seconds) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
}
export function Login({ notice, onSuccess }) {
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [lockedUntil, setLockedUntil] = useState(null);
    const [remaining, setRemaining] = useState(0);
    const inputRef = useRef(null);
    useEffect(() => {
        inputRef.current?.focus();
    }, []);
    useEffect(() => {
        if (!lockedUntil)
            return;
        const tick = () => {
            const left = Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
            setRemaining(left);
            if (left === 0) {
                setLockedUntil(null);
                setError(null);
                inputRef.current?.focus();
            }
        };
        tick();
        const timer = window.setInterval(tick, 1000);
        return () => window.clearInterval(timer);
    }, [lockedUntil]);
    async function submit(e) {
        e.preventDefault();
        if (!password || busy || lockedUntil)
            return;
        setBusy(true);
        setError(null);
        try {
            const session = await api.login(password);
            setPassword('');
            onSuccess(session);
        }
        catch (err) {
            setPassword('');
            if (err instanceof ApiRequestError && err.status === 429) {
                setLockedUntil(Date.now() + (err.body?.retryAfterSeconds ?? 60) * 1000);
                setError('Zu viele Fehlversuche. Der Zugang ist vorübergehend gesperrt.');
            }
            else if (err instanceof ApiRequestError && err.status === 401) {
                const left = err.body?.attemptsRemaining;
                setError(`Passwort nicht korrekt.${left !== undefined ? ` Noch ${left} ${left === 1 ? 'Versuch' : 'Versuche'} bis zur Sperre.` : ''}`);
            }
            else if (err instanceof ApiRequestError) {
                setError(err.message);
            }
            else {
                setError('Anmeldung fehlgeschlagen.');
            }
            inputRef.current?.focus();
        }
        finally {
            setBusy(false);
        }
    }
    const locked = lockedUntil !== null;
    return (_jsxs("div", { className: "login", children: [_jsx(CityScene, {}), _jsxs("main", { className: "login-panel", children: [_jsxs("p", { className: "brand", children: [_jsx(BrandMark, {}), _jsx("span", { className: "brand-name", children: "Futurerunner" })] }), _jsx("h1", { className: "login-title", children: "Zugang" }), _jsx("p", { className: "login-lead", children: "Privates Terminal. Nur mit Passwort." }), notice ? (_jsx("p", { className: "login-notice", role: "status", children: notice })) : null, _jsxs("form", { onSubmit: submit, noValidate: true, children: [_jsx("input", { type: "text", name: "username", autoComplete: "username", value: "futurerunner", readOnly: true, hidden: true }), _jsx("label", { htmlFor: "password", className: "field-label", children: "Passwort" }), _jsx("input", { ref: inputRef, id: "password", name: "password", type: "password", className: "field", autoComplete: "current-password", required: true, value: password, onChange: (e) => setPassword(e.target.value), disabled: locked, "aria-invalid": error && !locked ? true : undefined, "aria-describedby": error ? 'login-error' : undefined }), _jsx("button", { type: "submit", className: "btn btn--primary", disabled: busy || locked || !password, children: busy ? 'Prüfe …' : locked ? `Gesperrt · ${mmss(remaining)}` : 'Entsperren' }), _jsxs("p", { id: "login-error", className: "login-error", role: "alert", children: [error ? _jsxs(_Fragment, { children: ["\u2715 ", error] }) : null, locked ? _jsxs(_Fragment, { children: [" Erneut m\u00F6glich in ", mmss(remaining), " Min."] }) : null] })] })] })] }));
}
