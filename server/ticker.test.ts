import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeXmlText, parseTickerFeed, parseTickerItem, TickerService, TickerUnavailableError } from './ticker.js';

const NOW = Date.parse('2026-11-26T21:00:00Z');

function item(opts: { title: string; link: string; date: string; guid?: string; restriction?: string }) {
  return `<item>
    <category domain="https://www.dumont.de/content-restriction">${opts.restriction ?? 'free'}</category>
    <title>${opts.title}</title>
    <link>${opts.link}</link>
    <description>Teaser</description>
    <pubDate>${opts.date}</pubDate>
    ${opts.guid ? `<guid isPermaLink="true">${opts.guid}</guid>` : ''}
  </item>`;
}

function feed(...items: string[]) {
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Köln</title><link>https://www.ksta.de/koeln</link>${items.join('')}</channel></rss>`;
}

const SAMPLE = feed(
  item({ title: 'Älteste Meldung', link: 'https://www.ksta.de/koeln/aelteste-1', date: 'Thu, 26 Nov 2026 08:00:00 +0100', guid: 'https://www.ksta.de/1' }),
  item({ title: 'Neueste: Dom &amp; Rhein &#8222;heute&#8220;', link: 'https://www.ksta.de/koeln/ehrenfeld/neu-2', date: 'Thu, 26 Nov 2026 21:30:00 +0100', guid: 'https://www.ksta.de/2', restriction: 'paid' }),
  item({ title: 'Derby am Wochenende', link: 'https://www.ksta.de/sport/koelner-sport/derby-3', date: 'Thu, 26 Nov 2026 18:00:00 +0100', guid: 'https://www.ksta.de/3' }),
  item({ title: 'Gewinnspiel', link: 'https://www.ksta.de/gewinnspiele/tickets-4', date: 'Thu, 26 Nov 2026 20:00:00 +0100' }),
  item({ title: 'Fremder Link', link: 'https://example.com/koeln/x', date: 'Thu, 26 Nov 2026 20:00:00 +0100' }),
  item({ title: 'Böser Link', link: 'javascript:alert(1)', date: 'Thu, 26 Nov 2026 20:00:00 +0100' }),
  item({ title: 'Uralt', link: 'https://www.ksta.de/koeln/alt-5', date: 'Sun, 15 Nov 2026 14:28:04 +0100' }),
  item({ title: 'Derby am Wochenende', link: 'https://www.ksta.de/sport/derby-kopie-6', date: 'Thu, 26 Nov 2026 17:00:00 +0100' }),
);

test('Ticker: XML-Text wird dekodiert, Tags und CDATA entfernt', () => {
  assert.equal(decodeXmlText('Dom &amp; Rhein &#8222;x&#8220; &#x2013; ok'), 'Dom & Rhein „x“ – ok');
  assert.equal(decodeXmlText('<![CDATA[Fett <b>gedruckt</b>]]>'), 'Fett gedruckt');
});

test('Ticker: Feed wird gefiltert, sortiert und entdoppelt', () => {
  const items = parseTickerFeed(SAMPLE, NOW, 36 * 3_600_000, 20);
  assert.deepEqual(
    items.map((i) => i.title),
    ['Neueste: Dom & Rhein „heute“', 'Derby am Wochenende', 'Älteste Meldung'],
  );
  assert.equal(items[0].section, 'Ehrenfeld');
  assert.equal(items[0].paid, true);
  assert.equal(items[1].section, 'Sport');
  assert.equal(items[2].section, 'Köln');
  assert.equal(items[2].paid, false);
  assert.ok(items.every((i) => i.url.startsWith('https://www.ksta.de/')));
});

test('Ticker: Limit greift', () => {
  assert.equal(parseTickerFeed(SAMPLE, NOW, 36 * 3_600_000, 1).length, 1);
});

test('Ticker: unvollständige Einträge werden verworfen', () => {
  assert.equal(parseTickerItem('<title>Nur Titel</title>'), null);
  assert.equal(parseTickerItem('<title>X</title><link>https://www.ksta.de/koeln/x</link><pubDate>kein Datum</pubDate>'), null);
});

test('Ticker-Dienst: Cache, Veraltet-Markierung und 503-Fall', async () => {
  let t = NOW;
  let ok = true;
  let calls = 0;
  const fetchImpl = (async () => {
    calls++;
    if (!ok) throw new Error('offline');
    return new Response(SAMPLE, { status: 200, headers: { 'content-type': 'application/rss+xml' } });
  }) as typeof fetch;
  const opts = { feedUrl: 'https://feed.example/rss', cacheTtlMs: 300_000, retryAfterFailureMs: 120_000, timeoutMs: 1000, limit: 20, maxAgeMs: 36 * 3_600_000, fetchImpl, now: () => t };

  // Ohne jeden Stand: Fehler
  ok = false;
  await assert.rejects(new TickerService(opts).get(), TickerUnavailableError);

  ok = true;
  calls = 0;
  const svc = new TickerService(opts);
  const first = await svc.get();
  assert.equal(first.items.length, 3);
  assert.equal(first.stale, false);
  assert.equal(first.source, 'Kölner Stadt-Anzeiger');

  // Innerhalb des Caches kein neuer Abruf
  t += 60_000;
  await svc.get();
  assert.equal(calls, 1);

  // Nach Ablauf und mit Ausfall: alter Stand, als veraltet markiert
  t += 300_000;
  ok = false;
  const stale = await svc.get();
  assert.equal(calls, 2);
  assert.equal(stale.stale, true);
  assert.equal(stale.items.length, 3);

  // Wartezeit nach Fehler: kein sofortiger neuer Versuch
  t += 30_000;
  await svc.get();
  assert.equal(calls, 2);
});
