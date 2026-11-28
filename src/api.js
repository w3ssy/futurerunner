/** Sitzung fehlt oder ist abgelaufen. */
export class UnauthorizedError extends Error {
}
export class ApiRequestError extends Error {
    status;
    body;
    constructor(status, body) {
        super(body?.message ?? `HTTP ${status}`);
        this.status = status;
        this.body = body;
    }
}
async function call(path, init = {}) {
    let res;
    try {
        res = await fetch(path, {
            credentials: 'same-origin',
            ...init,
            headers: {
                accept: 'application/json',
                ...(init.body ? { 'content-type': 'application/json' } : {}),
            },
        });
    }
    catch {
        throw new ApiRequestError(0, { error: 'network', message: 'Server nicht erreichbar' });
    }
    if (res.status === 401 && path !== '/api/login')
        throw new UnauthorizedError();
    if (res.status === 204)
        return undefined;
    const body = (await res.json().catch(() => null));
    if (!res.ok)
        throw new ApiRequestError(res.status, body);
    return body;
}
export const api = {
    session: () => call('/api/session'),
    login: (password) => call('/api/login', { method: 'POST', body: JSON.stringify({ password }) }),
    logout: () => call('/api/logout', { method: 'POST' }),
    weather: () => call('/api/weather'),
    social: () => call('/api/social'),
    news: () => call('/api/news'),
    ticker: () => call('/api/ticker'),
    rhine: () => call('/api/rhine'),
    flights: () => call('/api/flights'),
    tv: () => call('/api/tv'),
};
