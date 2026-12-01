import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InstagramProvider, normalizeInstagramAccount, parseCompactCount, parseInstagramProfile } from './instagram.js';

/** Ausschnitt der echten Profilseite für einfache Clients (Stand 12/2026). */
export function instagramPage(handle: string, followersText: string, lang: 'en' | 'de' = 'en'): string {
  const desc =
    lang === 'en'
      ? `${followersText} Followers, 575 Following, 289 Posts - See Instagram photos and videos from Wessy (&#064;${handle})`
      : `${followersText} Follower, 575 gefolgt, 289 Beitr&#xe4;ge &#x2013; Sieh dir Instagram-Fotos und -Videos von Wessy (&#064;${handle}) an`;
  return `<!DOCTYPE html><html><head><meta property="og:title" content="Wessy (&#064;${handle}) &#x2022; Instagram photos and videos" /><meta property="og:description" content="${desc}" /></head><body></body></html>`;
}

test('Instagram: Kontoname wird geprüft und normalisiert', () => {
  assert.equal(normalizeInstagramAccount('@daniel_westermann'), 'daniel_westermann');
  assert.equal(normalizeInstagramAccount('daniel.w'), 'daniel.w');
  assert.equal(normalizeInstagramAccount('../x'), null);
  assert.equal(normalizeInstagramAccount('x'.repeat(31)), null);
});

test('Instagram: gekürzte und getrennte Zahlen', () => {
  assert.deepEqual(parseCompactCount('251'), { value: 251, rounded: false });
  assert.deepEqual(parseCompactCount('1,234'), { value: 1234, rounded: false });
  assert.deepEqual(parseCompactCount('1.234'), { value: 1234, rounded: false });
  assert.deepEqual(parseCompactCount('12.5K'), { value: 12500, rounded: true });
  assert.deepEqual(parseCompactCount('12,5K'), { value: 12500, rounded: true });
  assert.deepEqual(parseCompactCount('1.2M'), { value: 1_200_000, rounded: true });
  assert.deepEqual(parseCompactCount('1,2 Mio.'), { value: 1_200_000, rounded: true });
  assert.equal(parseCompactCount('12,34'), null);
});

test('Instagram: Follower aus der Profilseite lesen (englisch und deutsch)', () => {
  assert.deepEqual(parseInstagramProfile(instagramPage('daniel_westermann', '251'), 'daniel_westermann'), {
    account: '@daniel_westermann',
    followers: 251,
    rounded: false,
  });
  assert.equal(parseInstagramProfile(instagramPage('daniel_westermann', '1.234', 'de'), 'daniel_westermann')?.followers, 1234);
  assert.equal(parseInstagramProfile(instagramPage('daniel_westermann', '12.5K'), 'daniel_westermann')?.rounded, true);
  // anderes Konto bzw. Login-Hülle ohne Vorschau
  assert.equal(parseInstagramProfile(instagramPage('jemand', '5'), 'daniel_westermann'), null);
  assert.equal(parseInstagramProfile('<html><title>Instagram</title></html>', 'daniel_westermann'), null);
});

test('Instagram: Anbieter ruft die Profilseite ab und meldet Fehler', async () => {
  const urls: string[] = [];
  let ok = true;
  const fetchImpl = (async (input: string | URL | Request) => {
    urls.push(String(input));
    if (!ok) return new Response('rate limited', { status: 429 });
    return new Response(instagramPage('daniel_westermann', '251'), { status: 200, headers: { 'content-type': 'text/html' } });
  }) as typeof fetch;
  const p = new InstagramProvider({ account: 'daniel_westermann', timeoutMs: 1000, fetchImpl, now: () => Date.parse('2026-12-01T10:00:00Z') });
  const m = await p.fetchMetric();
  assert.equal(urls[0], 'https://www.instagram.com/daniel_westermann/');
  assert.deepEqual(
    { followers: m.followers, likes: m.likes, status: m.status, account: m.account, message: m.message },
    { followers: 251, likes: null, status: 'connected', account: '@daniel_westermann', message: null },
  );
  ok = false;
  await assert.rejects(p.fetchMetric(), /HTTP 429/);
});
