import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTikTokAccount, parseTikTokProfile, TikTokProvider } from './tiktok.js';

/** Minimaler Ausschnitt der echten Profilseite (Aufbau wie www.tiktok.com/@konto, Stand 12/2026). */
export function tiktokPage(handle: string, followers: number, likes: number): string {
  const data = {
    __DEFAULT_SCOPE__: {
      'webapp.app-context': { language: 'de-DE' },
      'webapp.user-detail': {
        statusCode: 0,
        userInfo: {
          user: { id: '1', uniqueId: handle, nickname: 'Cat Volunteer' },
          stats: { followerCount: followers, followingCount: 14, heart: likes, heartCount: likes, videoCount: 29 },
          statsV2: { followerCount: String(followers), followingCount: '14', heart: String(likes), heartCount: String(likes) },
        },
      },
    },
  };
  return `<!DOCTYPE html><html><head><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(data)}</script></head><body></body></html>`;
}

test('TikTok: Kontoname wird geprüft und normalisiert', () => {
  assert.equal(normalizeTikTokAccount('@catvolunteergermany'), 'catvolunteergermany');
  assert.equal(normalizeTikTokAccount(' cat.volunteer_de '), 'cat.volunteer_de');
  assert.equal(normalizeTikTokAccount('@a'), null);
  assert.equal(normalizeTikTokAccount('../admin'), null);
  assert.equal(normalizeTikTokAccount('x'.repeat(25)), null);
});

test('TikTok: Follower und Likes aus der Profilseite lesen', () => {
  assert.deepEqual(parseTikTokProfile(tiktokPage('catvolunteergermany', 81, 1357), 'catvolunteergermany'), {
    account: '@catvolunteergermany',
    followers: 81,
    likes: 1357,
  });
  // anderes Konto auf der Seite → keine Übernahme
  assert.equal(parseTikTokProfile(tiktokPage('jemandanders', 5, 6), 'catvolunteergermany'), null);
  // Bot-Sperre / leere Seite
  assert.equal(parseTikTokProfile('<html><body>Bitte bestätigen</body></html>', 'catvolunteergermany'), null);
});

test('TikTok: Rückfall ohne Rehydration-Skript', () => {
  const html = `<script>window.x={"uniqueId":"catvolunteergermany","stats":{"followerCount":81,"followingCount":14,"heart":1357,"heartCount":1357}}</script>`;
  assert.deepEqual(parseTikTokProfile(html, 'catvolunteergermany'), { account: '@catvolunteergermany', followers: 81, likes: 1357 });
});

test('TikTok: Anbieter ruft die Profilseite ab und meldet Fehler', async () => {
  const urls: string[] = [];
  let ok = true;
  const fetchImpl = (async (input: string | URL | Request) => {
    urls.push(String(input));
    if (!ok) return new Response('blocked', { status: 403 });
    return new Response(tiktokPage('catvolunteergermany', 81, 1357), { status: 200, headers: { 'content-type': 'text/html' } });
  }) as typeof fetch;
  const p = new TikTokProvider({ account: '@catvolunteergermany', timeoutMs: 1000, fetchImpl, now: () => Date.parse('2026-12-01T10:00:00Z') });
  const m = await p.fetchMetric();
  assert.equal(urls[0], 'https://www.tiktok.com/@catvolunteergermany');
  assert.deepEqual(
    { followers: m.followers, likes: m.likes, status: m.status, source: m.source, account: m.account, timestamp: m.timestamp },
    { followers: 81, likes: 1357, status: 'connected', source: 'api', account: '@catvolunteergermany', timestamp: '2026-12-01T10:00:00.000Z' },
  );
  ok = false;
  await assert.rejects(p.fetchMetric(), /HTTP 403/);
  assert.throws(() => new TikTokProvider({ account: 'ungültig name', timeoutMs: 1000 }));
});
