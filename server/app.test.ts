import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { buildApp, SESSION_COOKIE } from './app.js';
import { loadConfig } from './config.js';
import { hashPassword } from './password.js';
import { instagramPage } from './instagram.test.js';
import { tiktokPage } from './tiktok.test.js';
import { CachedProvider, parseSocialMetric, type SocialProvider } from './social.js';
import { parseNewsItem } from './news.js';
import type { NewsPayload, SocialMetric, SocialPayload, WeatherPayload } from '../shared/types.js';

const PASSWORD = 'korrektes-pferd-batterie';
const HASH = await hashPassword(PASSWORD, 2 ** 14);
const START = Date.parse('2026-12-01T09:00:00Z'); // 10:00 in Berlin

function fixture() {
  const dates = Array.from({ length: 16 }, (_, i) => new Date(START + i * 86_400_000).toISOString().slice(0, 10));
  return {
    utc_offset_seconds: 3600,
    current: {
      time: '2026-12-01T10:00',
      temperature_2m: 1.4,
      apparent_temperature: -1.9,
      relative_humidity_2m: 88,
      weather_code: 61,
      wind_speed_10m: 14.2,
      wind_direction_10m: 240,
      precipitation: 0.3,
      snowfall: 0,
      is_day: 1,
    },
    daily: {
      time: dates,
      weather_code: dates.map((_, i) => (i === 3 ? 73 : 3)),
      temperature_2m_max: dates.map(() => 4),
      temperature_2m_min: dates.map(() => -1),
      precipitation_sum: dates.map(() => 0.5),
      precipitation_probability_max: dates.map(() => 40),
      snowfall_sum: dates.map((_, i) => (i === 3 ? 2.37 : 0)),
      sunrise: dates.map((d) => `${d}T08:15`),
      sunset: dates.map((d) => `${d}T16:28`),
    },
  };
}

const HN_IDS = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112];

function hnItem(id: number): unknown {
  if (id === 103) return { id, type: 'story', title: 'Gelöscht', deleted: true };
  if (id === 104) return { id, type: 'story', title: 'Böser Link', url: 'javascript:alert(1)', score: 5, time: 1_700_000_000 };
  if (id === 105) return { id, type: 'story', title: 'Ask HN: Ohne Link?', by: 'pg', score: 50, descendants: 12, time: 1_700_000_000 };
  return { id, type: 'story', title: `Beitrag ${id}`, url: `https://www.example.com/${id}`, by: 'autor', score: 200 - id, descendants: 30, time: 1_700_000_000 };
}

interface Harness {
  app: Awaited<ReturnType<typeof buildApp>>;
  clock: { t: number };
  upstream: { ok: boolean; calls: number };
  hn: { ok: boolean; calls: number; refreshes: number };
  tiktok: { calls: number };
  dataDir: string;
}

async function setup(env: Record<string, string> = {}): Promise<Harness> {
  const clock = { t: START };
  const upstream = { ok: true, calls: 0 };
  const hn = { ok: true, calls: 0, refreshes: 0 };
  const tiktok = { calls: 0 };
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith('https://ll.test')) return Response.json({ count: 0, results: [] });
    if (url.startsWith('https://www.instagram.com/')) {
      return new Response(instagramPage('daniel_westermann', '251'), { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (url.startsWith('https://www.tiktok.com/@')) {
      tiktok.calls++;
      return new Response(tiktokPage('catvolunteergermany', 81, 1357), { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (url.startsWith('https://hn.test')) {
      hn.calls++;
      if (url.endsWith('/topstories.json')) hn.refreshes++;
      if (!hn.ok) throw new TypeError('fetch failed');
      const m = /\/item\/(\d+)\.json$/.exec(url);
      const body = m ? hnItem(Number(m[1])) : HN_IDS;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    upstream.calls++;
    if (!upstream.ok) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(fixture()), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const config = loadConfig({
    DASHBOARD_PASSWORD_HASH: HASH,
    SESSION_SECRET: 'x'.repeat(40),
    SESSION_TTL_HOURS: '1',
    WEATHER_CACHE_SECONDS: '600',
    WEATHER_RETRY_SECONDS: '60',
    HN_API_URL: 'https://hn.test/v0',
    LL2_API_URL: 'https://ll.test/2.3.0',
    HN_ITEMS: '10',
    DATA_DIR: mkdtempSync(join(tmpdir(), 'fr-test-')),
    STATS_POLL: 'false',
    ...env,
  });
  config.login.failureDelayMs = 0;
  const app = await buildApp(config, { fetchImpl, now: () => clock.t, logger: false });
  return { app, clock, upstream, hn, tiktok, dataDir: config.dataDir };
}

async function login(app: Harness['app'], password = PASSWORD, headers: Record<string, string> = {}) {
  return app.inject({ method: 'POST', url: '/api/login', payload: { password }, headers });
}

function sessionCookie(res: { cookies: { name: string; value: string }[] }): string {
  const c = res.cookies.find((x) => x.name === SESSION_COOKIE);
  assert.ok(c, 'Session-Cookie fehlt');
  return `${SESSION_COOKIE}=${c.value}`;
}

test('Zuhause: kommt nur mit Sitzung, unvollständige Angaben fallen auf', async () => {
  const { app } = await setup({ HOME_LAT: '50.1', HOME_LON: '7.2' });
  assert.ok(!(await app.inject({ url: '/api/session' })).body.includes('50.1'));
  const res = await login(app);
  assert.deepEqual(res.json().home, { lat: 50.1, lon: 7.2 });
  const session = await app.inject({ url: '/api/session', headers: { cookie: sessionCookie(res) } });
  assert.deepEqual(session.json().home, { lat: 50.1, lon: 7.2 });
  await assert.rejects(setup({ HOME_LAT: '50.1' }), /HOME_LAT und HOME_LON/);
  await assert.rejects(setup({ HOME_LAT: '91', HOME_LON: '7' }), /höchstens 90/);
});

const DISPLAY_KEY = 'd'.repeat(40);
const displayLogin = (app: Harness['app'], key = DISPLAY_KEY, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/api/display-login', payload: { key }, headers });

test('Wandbildschirm: Schlüssel ergibt eine Sitzung, die lesen, aber kein Passwort ändern darf', async () => {
  const { app } = await setup({ DISPLAY_KEY });
  const res = await displayLogin(app);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().role, 'display');
  const cookie = sessionCookie(res);
  assert.equal((await app.inject({ url: '/api/weather', headers: { cookie } })).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/session', headers: { cookie } })).json().role, 'display');
  const change = await app.inject({
    method: 'POST',
    url: '/api/password',
    headers: { cookie },
    payload: { currentPassword: PASSWORD, newPassword: 'ein ganz neues Passwort' },
  });
  assert.equal(change.statusCode, 403);
  assert.equal((await login(app)).json().role, 'full');
});

test('Wandbildschirm: falscher Schlüssel zählt auf die Login-Sperre, fremde Herkunft wird abgelehnt', async () => {
  const { app } = await setup({ DISPLAY_KEY });
  assert.equal((await displayLogin(app, DISPLAY_KEY, { origin: 'https://boese.example' })).statusCode, 403);
  for (let i = 0; i < 5; i++) {
    const res = await displayLogin(app, 'falsch');
    assert.equal(res.statusCode, 401);
    assert.equal(res.cookies.length, 0);
  }
  assert.equal((await displayLogin(app)).statusCode, 429);
  assert.equal((await login(app)).statusCode, 429);
});

test('QR-Code: Schlüssel nur für volle Sitzungen und nur, wenn eingerichtet', async () => {
  const get = (app: Harness['app'], cookie?: string) => app.inject({ url: '/api/display-key', headers: cookie ? { cookie } : {} });
  const { app } = await setup({ DISPLAY_KEY });
  assert.equal((await get(app)).statusCode, 401);
  const wall = await displayLogin(app);
  assert.equal(wall.json().displayLink, false);
  const denied = await get(app, sessionCookie(wall));
  assert.equal(denied.statusCode, 403);
  assert.ok(!denied.body.includes(DISPLAY_KEY));
  const full = await login(app);
  assert.equal(full.json().displayLink, true);
  const res = await get(app, sessionCookie(full));
  assert.deepEqual(res.json(), { key: DISPLAY_KEY });
  assert.equal(res.headers['cache-control'], 'no-store');

  const { app: without } = await setup();
  const session = await login(without);
  assert.equal(session.json().displayLink, false);
  assert.equal((await get(without, sessionCookie(session))).statusCode, 404);
});

test('Wandbildschirm: ohne DISPLAY_KEY aus, zu kurzer Schlüssel fällt beim Start auf', async () => {
  const { app } = await setup();
  assert.equal((await displayLogin(app)).statusCode, 404);
  await assert.rejects(setup({ DISPLAY_KEY: 'kurz' }), /DISPLAY_KEY/);
});

test('private Endpunkte verlangen eine Sitzung', async () => {
  const { app } = await setup();
  for (const url of ['/api/session', '/api/weather', '/api/social', '/api/airspace', '/api/aircraft-photo/3c6444/D-AIBD', '/api/hazards', '/api/internet', '/api/radar', '/api/radar/29000000-29000000']) {
    const res = await app.inject({ url });
    assert.equal(res.statusCode, 401, url);
  }
  const health = await app.inject({ url: '/healthz' });
  assert.equal(health.statusCode, 200);
});

test('falsches Passwort → 401, richtiges Passwort → sicheres Cookie', async () => {
  const { app } = await setup({ NODE_ENV: 'production' });
  const bad = await login(app, 'falsch');
  assert.equal(bad.statusCode, 401);
  assert.equal(bad.json().attemptsRemaining, 4);
  assert.equal(bad.cookies.length, 0);

  const ok = await login(app);
  assert.equal(ok.statusCode, 200);
  const raw = String(ok.headers['set-cookie']);
  assert.match(raw, /HttpOnly/);
  assert.match(raw, /SameSite=Lax/);
  assert.match(raw, /Secure/);

  const session = await app.inject({ url: '/api/session', headers: { cookie: sessionCookie(ok) } });
  assert.equal(session.statusCode, 200);
});

test('ohne Produktion kein Secure-Flag (lokale Entwicklung über http)', async () => {
  const { app } = await setup();
  const ok = await login(app);
  assert.doesNotMatch(String(ok.headers['set-cookie']), /Secure/);
});

test('manipuliertes Cookie wird abgelehnt', async () => {
  const { app } = await setup();
  const ok = await login(app);
  const cookie = sessionCookie(ok);
  const tampered = cookie.slice(0, -3) + 'abc';
  const res = await app.inject({ url: '/api/weather', headers: { cookie: tampered } });
  assert.equal(res.statusCode, 401);
});

test('Logout beendet die Sitzung serverseitig', async () => {
  const { app } = await setup();
  const cookie = sessionCookie(await login(app));
  const out = await app.inject({ method: 'POST', url: '/api/logout', headers: { cookie } });
  assert.equal(out.statusCode, 204);
  assert.match(String(out.headers['set-cookie']), /Max-Age=0|Expires=Thu, 01 Jan 1970/);
  const after = await app.inject({ url: '/api/session', headers: { cookie } });
  assert.equal(after.statusCode, 401);
});

test('späte Anfrage mit alter Sitzung löscht das Cookie der neuen Anmeldung nicht', async () => {
  const { app } = await setup({ DISPLAY_KEY });
  const old = sessionCookie(await displayLogin(app));
  const again = await app.inject({ method: 'POST', url: '/api/login', payload: { password: PASSWORD }, headers: { cookie: old } });
  assert.equal(again.statusCode, 200);
  const late = await app.inject({ url: '/api/weather', headers: { cookie: old } });
  assert.equal(late.statusCode, 401);
  assert.equal(late.headers['set-cookie'], undefined);
  assert.equal((await app.inject({ url: '/api/weather', headers: { cookie: sessionCookie(again) } })).statusCode, 200);
});

test('Sitzung läuft nach SESSION_TTL_HOURS ab', async () => {
  const { app, clock } = await setup();
  const cookie = sessionCookie(await login(app));
  clock.t += 59 * 60_000;
  assert.equal((await app.inject({ url: '/api/session', headers: { cookie } })).statusCode, 200);
  clock.t += 2 * 60_000;
  assert.equal((await app.inject({ url: '/api/session', headers: { cookie } })).statusCode, 401);
});

test('nach 5 Fehlversuchen gesperrt – auch für das richtige Passwort', async () => {
  const { app, clock } = await setup();
  for (let i = 0; i < 5; i++) await login(app, 'falsch');
  const blocked = await login(app);
  assert.equal(blocked.statusCode, 429);
  assert.ok(Number(blocked.headers['retry-after']) > 0);
  clock.t += 16 * 60_000;
  assert.equal((await login(app)).statusCode, 200);
});

test('Login von fremder Origin wird abgelehnt', async () => {
  const { app } = await setup();
  const res = await login(app, PASSWORD, { origin: 'https://evil.example', host: 'start.example.lan' });
  assert.equal(res.statusCode, 403);
  const same = await login(app, PASSWORD, { origin: 'https://start.example.lan', host: 'start.example.lan' });
  assert.equal(same.statusCode, 200);
});

test('Wetter: Normalisierung, fünf Tage, nächster Schneetag mit Menge', async () => {
  const { app } = await setup();
  const cookie = sessionCookie(await login(app));
  const res = await app.inject({ url: '/api/weather', headers: { cookie } });
  assert.equal(res.statusCode, 200);
  const w = res.json<WeatherPayload>();
  assert.equal(w.today, '2026-12-01');
  assert.equal(w.days.length, 5);
  assert.equal(w.current.label, 'Leichter Regen');
  assert.equal(w.current.observedAt, '2026-12-01T10:00:00+01:00');
  assert.deepEqual(
    { date: w.nextSnow?.date, amount: w.nextSnow?.amountCm, ahead: w.nextSnow?.daysAhead },
    { date: '2026-12-04', amount: 2.4, ahead: 3 },
  );
  assert.equal(w.stale, false);
  assert.equal(w.fetchedAt, new Date(START).toISOString());
});

test('Wetter: Cache, Ausfall → letzter Stand mit Kennzeichnung', async () => {
  const { app, clock, upstream } = await setup();
  const cookie = sessionCookie(await login(app));
  await app.inject({ url: '/api/weather', headers: { cookie } });
  await app.inject({ url: '/api/weather', headers: { cookie } });
  assert.equal(upstream.calls, 1, 'zweiter Aufruf aus dem Cache');

  upstream.ok = false;
  clock.t += 11 * 60_000;
  const res = await app.inject({ url: '/api/weather', headers: { cookie } });
  assert.equal(res.statusCode, 200);
  const w = res.json<WeatherPayload>();
  assert.equal(w.stale, true);
  assert.ok(w.staleReason);
  assert.equal(w.fetchedAt, new Date(START).toISOString());

  upstream.ok = true;
  clock.t += 60_000;
  const recovered = (await app.inject({ url: '/api/weather', headers: { cookie } })).json<WeatherPayload>();
  assert.equal(recovered.stale, false);
});

test('Wetter: Tagesgrenze Europe/Berlin auch für älteren Stand', async () => {
  const { app, clock, upstream } = await setup({ SESSION_TTL_HOURS: '24' });
  const cookie = sessionCookie(await login(app));
  await app.inject({ url: '/api/weather', headers: { cookie } });
  upstream.ok = false;
  clock.t = Date.parse('2026-12-01T23:30:00Z'); // 00:30 am 2.12. in Berlin
  const w = (await app.inject({ url: '/api/weather', headers: { cookie } })).json<WeatherPayload>();
  assert.equal(w.today, '2026-12-02');
  assert.equal(w.days[0].date, '2026-12-02');
  assert.equal(w.nextSnow?.daysAhead, 2);
});

test('Wetter: ohne jeden erfolgreichen Abruf → 503 mit verständlicher Meldung', async () => {
  const { app, upstream } = await setup();
  upstream.ok = false;
  const cookie = sessionCookie(await login(app));
  const res = await app.inject({ url: '/api/weather', headers: { cookie } });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error, 'weather_unavailable');
});

test('Social: Normalbetrieb „Nicht verbunden“, Demo nur ausdrücklich', async () => {
  const normal = await setup();
  let cookie = sessionCookie(await login(normal.app));
  const s = (await normal.app.inject({ url: '/api/social', headers: { cookie } })).json<SocialPayload>();
  assert.equal(s.demoMode, false);
  assert.deepEqual(s.items.map((i) => i.platform), ['instagram', 'tiktok']);
  assert.ok(s.items.every((i) => i.status === 'not_connected' && i.followers === null));

  const demo = await setup({ SOCIAL_DEMO_MODE: 'true' });
  cookie = sessionCookie(await login(demo.app));
  const d = (await demo.app.inject({ url: '/api/social', headers: { cookie } })).json<SocialPayload>();
  assert.equal(d.demoMode, true);
  assert.ok(d.items.every((i) => i.status === 'demo' && typeof i.followers === 'number'));
});

test('Social: TikTok-Konto liefert echte Follower und Likes über /api/social', async () => {
  const { app, tiktok } = await setup({ TIKTOK_ACCOUNT: '@catvolunteergermany' });
  const cookie = sessionCookie(await login(app));
  const s = (await app.inject({ url: '/api/social', headers: { cookie } })).json<SocialPayload>();
  const t = s.items.find((i) => i.platform === 'tiktok');
  assert.ok(t);
  assert.equal(t.status, 'connected');
  assert.equal(t.account, '@catvolunteergermany');
  assert.equal(t.followers, 81);
  assert.equal(t.likes, 1357);
  assert.ok(s.items.filter((i) => i.platform !== 'tiktok').every((i) => i.status === 'not_connected'));
  await app.inject({ url: '/api/social', headers: { cookie } });
  assert.equal(tiktok.calls, 1, 'zweiter Aufruf kommt aus dem Cache');
});

test('Statistik: Tagesänderung kommt mit /api/social, Verlauf über /api/stats', async () => {
  const { app } = await setup({ INSTAGRAM_ACCOUNT: 'daniel_westermann', TIKTOK_ACCOUNT: '@catvolunteergermany' });
  const cookie = sessionCookie(await login(app));
  const s = (await app.inject({ url: '/api/social', headers: { cookie } })).json<SocialPayload>();
  assert.deepEqual(s.dayDelta, { 'instagram:followers': 0, 'tiktok:followers': 0, 'tiktok:likes': 0 });
  const stats = (await app.inject({ url: '/api/stats?days=7', headers: { cookie } })).json();
  assert.equal(stats.metrics['social:tiktok:likes'].current, 1357);
  const csv = await app.inject({ url: '/api/stats?format=csv', headers: { cookie } });
  assert.match(csv.headers['content-type'] as string, /text\/csv/);
  assert.match(csv.body, /social:tiktok:followers;81;81;0/);
  assert.equal((await app.inject({ url: '/api/stats' })).statusCode, 401);
});

test('Statistik: Server holt die Zahlen selbst, ohne dass ein Browser fragt', async () => {
  const { app, dataDir } = await setup({ STATS_POLL: 'true', TIKTOK_ACCOUNT: '@catvolunteergermany', INSTAGRAM_ACCOUNT: 'daniel_westermann' });
  await app.ready();
  await new Promise((r) => setTimeout(r, 1300));
  const state = JSON.parse(readFileSync(join(dataDir, 'stats', 'state.json'), 'utf8'));
  assert.equal(state.metrics['social:tiktok:likes'].value, 1357);
  assert.equal(state.metrics['social:instagram:followers'].value, 251);
  await app.close();
});

test('Social: Instagram-Konto liefert echte Follower über /api/social', async () => {
  const { app } = await setup({ INSTAGRAM_ACCOUNT: 'daniel_westermann', TIKTOK_ACCOUNT: '@catvolunteergermany' });
  const cookie = sessionCookie(await login(app));
  const s = (await app.inject({ url: '/api/social', headers: { cookie } })).json<SocialPayload>();
  const ig = s.items.find((i) => i.platform === 'instagram');
  assert.ok(ig);
  assert.equal(ig.status, 'connected');
  assert.equal(ig.account, '@daniel_westermann');
  assert.equal(ig.followers, 251);
  assert.equal(s.items.find((i) => i.platform === 'tiktok')?.followers, 81);
  await assert.rejects(setup({ INSTAGRAM_ACCOUNT: 'kein name!' }), /INSTAGRAM_ACCOUNT/);
});

test('Social: ungültiger TIKTOK_ACCOUNT wird beim Start abgelehnt', async () => {
  await assert.rejects(setup({ TIKTOK_ACCOUNT: 'kein gültiger name!' }), /TIKTOK_ACCOUNT/);
});

test('Social: Validierung des gemeinsamen Formats', () => {
  const valid = { platform: 'instagram', account: '@a', followers: 3, timestamp: '2026-12-01T10:00:00Z', status: 'connected', source: 'n8n', message: null };
  assert.ok(parseSocialMetric(valid));
  assert.equal(parseSocialMetric({ ...valid, platform: 'myspace' }), null);
  assert.equal(parseSocialMetric({ ...valid, followers: -1 }), null);
  assert.equal(parseSocialMetric({ ...valid, timestamp: 'gestern' }), null);
});

// ── Schutz externer APIs ─────────────────────────────────────────────────

test('Abrufschutz Wetter: viele Tabs/Refreshes → genau ein externer Abruf je Cache-Fenster', async () => {
  const { app, clock, upstream } = await setup();
  const cookie = sessionCookie(await login(app));
  // 20 gleichzeitige Anfragen
  await Promise.all(Array.from({ length: 20 }, () => app.inject({ url: '/api/weather', headers: { cookie } })));
  assert.equal(upstream.calls, 1, 'gleichzeitige Anfragen teilen sich einen Abruf');
  // 9 Minuten lang jede Minute 5 Anfragen
  for (let m = 0; m < 9; m++) {
    clock.t += 60_000;
    for (let i = 0; i < 5; i++) await app.inject({ url: '/api/weather', headers: { cookie } });
  }
  assert.equal(upstream.calls, 1, 'innerhalb von 10 Minuten kein weiterer Abruf');
  clock.t += 61_000;
  await app.inject({ url: '/api/weather', headers: { cookie } });
  assert.equal(upstream.calls, 2, 'nach Ablauf des Caches genau ein neuer Abruf');
});

test('Abrufschutz Wetter: nach Fehler Wartezeit statt Dauerfeuer', async () => {
  const { app, clock, upstream } = await setup();
  upstream.ok = false;
  const cookie = sessionCookie(await login(app));
  for (let i = 0; i < 10; i++) {
    await app.inject({ url: '/api/weather', headers: { cookie } });
    clock.t += 5_000;
  }
  assert.equal(upstream.calls, 1, '50 s lang nur ein Versuch');
  clock.t += 15_000;
  await app.inject({ url: '/api/weather', headers: { cookie } });
  assert.equal(upstream.calls, 2, 'nach 60 s ein neuer Versuch');
});

test('Abrufschutz: Anfragen ohne Sitzung lösen keinen externen Abruf aus', async () => {
  const { app, upstream } = await setup();
  for (let i = 0; i < 10; i++) await app.inject({ url: '/api/weather' });
  assert.equal(upstream.calls, 0);
});

test('Abrufschutz: zu kurze Intervalle in der Konfiguration werden abgelehnt', () => {
  const base = { DASHBOARD_PASSWORD_HASH: HASH, SESSION_SECRET: 'x'.repeat(40) };
  assert.throws(() => loadConfig({ ...base, WEATHER_CACHE_SECONDS: '5' }), /WEATHER_CACHE_SECONDS/);
  assert.throws(() => loadConfig({ ...base, WEATHER_RETRY_SECONDS: '0' }), /WEATHER_RETRY_SECONDS/);
  assert.throws(() => loadConfig({ ...base, SOCIAL_CACHE_SECONDS: '10' }), /SOCIAL_CACHE_SECONDS/);
});

test('Abrufschutz Social: Cache, Bündelung, Wartezeit und letzter Stand bei Fehler', async () => {
  const clock = { t: START };
  let calls = 0;
  let fail = false;
  const inner: SocialProvider = {
    platform: 'instagram',
    async fetchMetric(): Promise<SocialMetric> {
      calls++;
      if (fail) throw new Error('API down');
      return { platform: 'instagram', account: '@a', followers: 100 + calls, timestamp: new Date(clock.t).toISOString(), status: 'connected', source: 'api', message: null };
    },
  };
  const p = new CachedProvider(inner, { cacheTtlMs: 900_000, retryAfterFailureMs: 300_000, now: () => clock.t });

  await Promise.all(Array.from({ length: 10 }, () => p.fetchMetric()));
  assert.equal(calls, 1);
  clock.t += 14 * 60_000;
  await p.fetchMetric();
  assert.equal(calls, 1, 'innerhalb von 15 Minuten aus dem Cache');

  fail = true;
  clock.t += 2 * 60_000;
  const stale = await p.fetchMetric();
  assert.equal(calls, 2);
  assert.equal(stale.followers, 101, 'letzter guter Wert bleibt sichtbar');
  assert.match(stale.message ?? '', /Letzter Stand/);
  assert.equal(stale.status, 'error', 'Fehler wird angezeigt, obwohl der letzte Wert bleibt');
  clock.t += 60_000;
  await p.fetchMetric();
  assert.equal(calls, 2, 'Wartezeit nach Fehler');
});

// ── Hacker News ──────────────────────────────────────────────────────────

test('News: Top-Beiträge mit Rang, nur sichere Links, gelöschte entfallen', async () => {
  const { app, hn } = await setup();
  const cookie = sessionCookie(await login(app));
  assert.equal((await app.inject({ url: '/api/news' })).statusCode, 401);
  const res = await app.inject({ url: '/api/news', headers: { cookie } });
  assert.equal(res.statusCode, 200);
  const body = res.json<NewsPayload>();
  assert.equal(hn.calls, 11, '1× Liste + 10 Beiträge');
  assert.equal(body.items.length, 9, 'gelöschter Beitrag fehlt');
  assert.deepEqual(body.items.slice(0, 3).map((i) => i.rank), [1, 2, 4]);
  assert.equal(body.items[0].domain, 'example.com');
  const evil = body.items.find((i) => i.id === 104)!;
  assert.equal(evil.url, null, 'javascript:-Link wird verworfen');
  assert.equal(evil.discussionUrl, 'https://news.ycombinator.com/item?id=104');
  const ask = body.items.find((i) => i.id === 105)!;
  assert.equal(ask.url, null);
  assert.equal(ask.comments, 12);
  assert.equal(body.stale, false);
});

test('Abrufschutz News: Cache, Bündelung, Wartezeit, letzter Stand als veraltet, 503 ohne Daten', async () => {
  const { app, clock, hn } = await setup();
  const cookie = sessionCookie(await login(app));
  await Promise.all(Array.from({ length: 15 }, () => app.inject({ url: '/api/news', headers: { cookie } })));
  assert.equal(hn.refreshes, 1, 'gleichzeitige Anfragen teilen sich einen Abruf');
  clock.t += 9 * 60_000;
  await app.inject({ url: '/api/news', headers: { cookie } });
  assert.equal(hn.refreshes, 1, 'innerhalb von 10 Minuten aus dem Cache');

  hn.ok = false;
  clock.t += 2 * 60_000;
  const stale = (await app.inject({ url: '/api/news', headers: { cookie } })).json<NewsPayload>();
  assert.equal(hn.refreshes, 2);
  assert.equal(stale.stale, true);
  assert.equal(stale.items.length, 9, 'letzter Stand bleibt sichtbar');
  clock.t += 60_000;
  await app.inject({ url: '/api/news', headers: { cookie } });
  assert.equal(hn.refreshes, 2, 'Wartezeit nach Fehler');

  const fresh = await setup();
  fresh.hn.ok = false;
  const c2 = sessionCookie(await login(fresh.app));
  const res = await fresh.app.inject({ url: '/api/news', headers: { cookie: c2 } });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error, 'news_unavailable');
});

test('News: Konfigurationsgrenzen', () => {
  const base = { DASHBOARD_PASSWORD_HASH: HASH, SESSION_SECRET: 'x'.repeat(40) };
  assert.throws(() => loadConfig({ ...base, HN_CACHE_SECONDS: '30' }), /HN_CACHE_SECONDS/);
  assert.throws(() => loadConfig({ ...base, HN_RETRY_SECONDS: '10' }), /HN_RETRY_SECONDS/);
  assert.throws(() => loadConfig({ ...base, HN_ITEMS: '100' }), /HN_ITEMS/);
  assert.equal(parseNewsItem({ id: 1, type: 'comment', text: 'x' }, 1), null);
});

test('Orbit TV: Programm nur mit Sitzung, Konfiguration geprüft', async () => {
  const { app } = await setup();
  assert.equal((await app.inject({ url: '/api/tv' })).statusCode, 401);
  const cookie = sessionCookie(await login(app));
  const res = await app.inject({ url: '/api/tv', headers: { cookie } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().channels.map((c: { videoId: string }) => c.videoId), ['fO9e9jnhYK8', 'ROboUHfPUrU']);
  assert.match(String(res.headers['content-security-policy']), /frame-src https:\/\/www\.youtube-nocookie\.com[^;]* https:\/\/studio\.x\.com/);
  const base = { DASHBOARD_PASSWORD_HASH: HASH, SESSION_SECRET: 'x'.repeat(40) };
  assert.throws(() => loadConfig({ ...base, TV_SEN_VIDEO_ID: 'https://youtube.com/x' }), /TV_SEN_VIDEO_ID/);
  assert.throws(() => loadConfig({ ...base, LL2_UPCOMING_SECONDS: '60' }), /LL2_UPCOMING_SECONDS/);
  assert.throws(() => loadConfig({ ...base, LL2_MAX_REQUESTS_PER_HOUR: '40' }), /LL2_MAX_REQUESTS_PER_HOUR/);
  assert.throws(() => loadConfig({ ...base, YOUTUBE_LIVE_CHECK_SECONDS: '5' }), /YOUTUBE_LIVE_CHECK_SECONDS/);
});

test('Konfiguration verweigert Start ohne Geheimnisse', () => {
  assert.throws(() => loadConfig({}), /DASHBOARD_PASSWORD_HASH fehlt[\s\S]*SESSION_SECRET/);
});

function changePassword(app: Harness['app'], cookie: string, currentPassword: string, newPassword: string, headers: Record<string, string> = {}) {
  return app.inject({ method: 'POST', url: '/api/password', payload: { currentPassword, newPassword }, headers: { cookie, ...headers } });
}

test('Passwort ändern: neues gilt sofort, altes nicht mehr, andere Sitzungen abgemeldet', async () => {
  const { app, dataDir } = await setup();
  const cookie = sessionCookie(await login(app));
  const other = sessionCookie(await login(app));

  const res = await changePassword(app, cookie, PASSWORD, 'ganz-neues-passwort-42');
  assert.equal(res.statusCode, 204);

  assert.equal((await app.inject({ url: '/api/session', headers: { cookie } })).statusCode, 200, 'eigene Sitzung bleibt');
  assert.equal((await app.inject({ url: '/api/session', headers: { cookie: other } })).statusCode, 401, 'andere Sitzung abgemeldet');
  assert.equal((await login(app)).statusCode, 401, 'altes Passwort gilt nicht mehr');
  assert.equal((await login(app, 'ganz-neues-passwort-42')).statusCode, 200);

  const file = join(dataDir, 'password.json');
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  assert.match(stored.hash, /^scrypt:/);
  assert.ok(!readFileSync(file, 'utf8').includes('ganz-neues-passwort-42'), 'kein Klartext auf der Platte');
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0, 'nur für den Besitzer lesbar');
});

test('Passwort ändern: übersteht einen Neustart (Datei hat Vorrang vor der Umgebung)', async () => {
  const first = await setup();
  const cookie = sessionCookie(await login(first.app));
  assert.equal((await changePassword(first.app, cookie, PASSWORD, 'nach-dem-neustart-1')).statusCode, 204);

  const second = await setup({ DATA_DIR: first.dataDir });
  assert.equal((await login(second.app)).statusCode, 401);
  assert.equal((await login(second.app, 'nach-dem-neustart-1')).statusCode, 200);
});

test('Passwort ändern: falsches aktuelles Passwort → 403 und zählt auf die Sperre', async () => {
  const { app } = await setup();
  const cookie = sessionCookie(await login(app));
  const bad = await changePassword(app, cookie, 'falsch', 'ganz-neues-passwort-42');
  assert.equal(bad.statusCode, 403);
  assert.equal(bad.json().error, 'invalid_credentials');
  assert.equal(bad.json().attemptsRemaining, 4);
  for (let i = 0; i < 4; i++) await changePassword(app, cookie, 'falsch', 'ganz-neues-passwort-42');
  assert.equal((await changePassword(app, cookie, PASSWORD, 'ganz-neues-passwort-42')).statusCode, 429);
  assert.equal((await login(app)).statusCode, 429, 'Sperre gilt auch für den Login');
});

test('Passwort ändern: Regeln, Sitzungspflicht, Herkunft', async () => {
  const { app } = await setup();
  assert.equal((await changePassword(app, '', PASSWORD, 'ganz-neues-passwort-42')).statusCode, 401);
  const cookie = sessionCookie(await login(app));
  const short = await changePassword(app, cookie, PASSWORD, 'kurz');
  assert.equal(short.statusCode, 400);
  assert.equal(short.json().error, 'password_too_short');
  assert.equal((await changePassword(app, cookie, PASSWORD, PASSWORD)).json().error, 'password_unchanged');
  const foreign = await changePassword(app, cookie, PASSWORD, 'ganz-neues-passwort-42', { origin: 'https://evil.example' });
  assert.equal(foreign.statusCode, 403);
  assert.equal(foreign.json().error, 'forbidden');
  assert.equal((await login(app)).statusCode, 200, 'Passwort unverändert');
});

test('Passwort zurücksetzen: neuer DASHBOARD_PASSWORD_HASH schlägt das in der Oberfläche geänderte Passwort', async () => {
  const first = await setup();
  const cookie = sessionCookie(await login(first.app));
  assert.equal((await changePassword(first.app, cookie, PASSWORD, 'in-der-ui-gesetzt-1')).statusCode, 204);

  // Gleiche Umgebung → Datei gilt weiter
  const same = await setup({ DATA_DIR: first.dataDir });
  assert.equal((await login(same.app, 'in-der-ui-gesetzt-1')).statusCode, 200);

  // Neuer Hash in der Umgebung → er gilt, Datei wird verworfen
  const RESET = 'zurueckgesetzt-per-env-1';
  const reset = await setup({ DATA_DIR: first.dataDir, DASHBOARD_PASSWORD_HASH: await hashPassword(RESET, 2 ** 14) });
  assert.equal((await login(reset.app, 'in-der-ui-gesetzt-1')).statusCode, 401);
  assert.equal((await login(reset.app, RESET)).statusCode, 200);
  assert.ok(!existsSync(join(first.dataDir, 'password.json')), 'veraltete Datei entfernt');
});

test('Passwort zurücksetzen: password.json ohne Fingerabdruck (ältere Version) gilt als veraltet', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fr-test-'));
  writeFileSync(join(dir, 'password.json'), JSON.stringify({ hash: await hashPassword('alte-ui-version-1', 2 ** 14), changedAt: '2026-11-29T18:00:00Z' }));
  const { app } = await setup({ DATA_DIR: dir });
  assert.equal((await login(app)).statusCode, 200, 'DASHBOARD_PASSWORD_HASH gilt');
});

function runSetPassword(dataDir: string, password: string, envHash = HASH) {
  return execFileSync(process.execPath, [join(process.cwd(), 'scripts/set-password.mjs')], {
    input: password,
    cwd: dataDir, // keine .env aus dem Projekt laden
    env: { ...process.env, DATA_DIR: dataDir, DASHBOARD_PASSWORD_HASH: envHash },
    encoding: 'utf8',
  });
}

test('set-password: Befehl setzt das Passwort ohne .env und ohne Neustart, alle Sitzungen abgemeldet', async () => {
  const { app, dataDir } = await setup();
  const cookie = sessionCookie(await login(app));

  assert.match(runSetPassword(dataDir, 'per-befehl-gesetzt-1'), /Passwort gesetzt/);

  assert.equal((await app.inject({ url: '/api/session', headers: { cookie } })).statusCode, 401, 'laufende Sitzung abgemeldet');
  assert.equal((await login(app)).statusCode, 401, 'altes Passwort gilt nicht mehr');
  const ok = await login(app, 'per-befehl-gesetzt-1');
  assert.equal(ok.statusCode, 200, 'neues Passwort gilt sofort');

  // Danach in der Oberfläche ändern funktioniert weiter
  assert.equal((await changePassword(app, sessionCookie(ok), 'per-befehl-gesetzt-1', 'danach-in-der-ui-1')).statusCode, 204);
  assert.equal((await login(app, 'danach-in-der-ui-1')).statusCode, 200);

  // Übersteht den Neustart
  const again = await setup({ DATA_DIR: dataDir });
  assert.equal((await login(again.app, 'danach-in-der-ui-1')).statusCode, 200);
});

test('set-password: zu kurz wird abgelehnt, Datei löschen → wieder DASHBOARD_PASSWORD_HASH', async () => {
  const { app, dataDir } = await setup();
  assert.throws(() => runSetPassword(dataDir, 'kurz'), /12 Zeichen/);
  assert.ok(!existsSync(join(dataDir, 'password.json')));

  runSetPassword(dataDir, 'per-befehl-gesetzt-2');
  assert.equal((await login(app, 'per-befehl-gesetzt-2')).statusCode, 200);
  rmSync(join(dataDir, 'password.json'));
  assert.equal((await login(app)).statusCode, 200, 'ohne Datei gilt wieder die Umgebung');
});

test('Passwort-Datei beschädigt → Start mit klarer Meldung', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fr-test-'));
  writeFileSync(join(dir, 'password.json'), '{"hash":"kaputt"}');
  await assert.rejects(() => setup({ DATA_DIR: dir }), /beschädigt/);
});
