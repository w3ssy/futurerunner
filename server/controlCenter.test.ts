import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ControlCenterService, ControlCenterUnavailableError, parseKennzahlen } from './controlCenter.js';

const NOW = Date.parse('2026-11-30T09:00:00+01:00');

/** Antwort im Format des n8n-Workflows „API · Control Center Kennzahlen“. */
function sample() {
  return {
    schema_version: 1,
    quelle: 'FW+ Control Center',
    generated_at: '2026-11-30T09:00:00.000+01:00',
    zeitraum: { seit: '2026-11-24', tage: 7 },
    arbeit: {
      offen: 12,
      neu_7_tage: 5,
      erledigt_7_tage: 7,
      gesamt: 240,
      it_tickets_offen: 4,
      it_tickets_nach_quelle: { 'Zammad FWP': 3, 'Zammad Ayvens': 1 },
    },
    infrastruktur: {
      speicher: [
        { system: 'FWP App V3', frei_gb: 55, belegt_gb: 145, gesamt_gb: 200, auslastung_prozent: 72.5, aktualisiert: '2026-11-30T08:45:00.000Z' },
        { system: 'Zammad FWP', frei_gb: 10, belegt_gb: 90, gesamt_gb: 100, auslastung_prozent: null, aktualisiert: null },
      ],
    },
  };
}

test('Control Center: Antwort wird übernommen', () => {
  const d = parseKennzahlen(sample());
  assert.ok(d);
  assert.deepEqual(d.work, {
    open: 12,
    new7d: 5,
    done7d: 7,
    total: 240,
    ticketsOpen: 4,
    ticketsBySource: [
      { source: 'Zammad FWP', count: 3 },
      { source: 'Zammad Ayvens', count: 1 },
    ],
  });
  assert.equal(d.storage.length, 2);
  assert.equal(d.storage[0].usagePercent, 72.5);
  // Fehlende Prozentangabe wird aus belegt/gesamt berechnet
  assert.equal(d.storage[1].usagePercent, 90);
  assert.equal(d.storage[1].updatedAt, null);
});

test('Control Center: Unplausibles wird verworfen', () => {
  assert.equal(parseKennzahlen(null), null);
  assert.equal(parseKennzahlen({ ...sample(), schema_version: 2 }), null);
  assert.equal(parseKennzahlen({ ...sample(), arbeit: { ...sample().arbeit, offen: '12' } }), null);
  assert.equal(parseKennzahlen({ ...sample(), arbeit: { ...sample().arbeit, offen: -1 } }), null);

  const s = sample();
  s.infrastruktur.speicher.push({ system: '', frei_gb: 1, belegt_gb: 1, gesamt_gb: 2, auslastung_prozent: 50, aktualisiert: null });
  s.infrastruktur.speicher.push({ system: 'Kaputt', frei_gb: Number.NaN, belegt_gb: 1, gesamt_gb: 2, auslastung_prozent: 50, aktualisiert: null });
  s.infrastruktur.speicher.push({ system: 'Zu viel', frei_gb: 0, belegt_gb: 5, gesamt_gb: 5, auslastung_prozent: 140, aktualisiert: 'nie' });
  const d = parseKennzahlen(s);
  assert.ok(d);
  assert.deepEqual(
    d.storage.map((x) => [x.system, x.usagePercent, x.updatedAt]),
    [
      ['FWP App V3', 72.5, '2026-11-30T08:45:00.000Z'],
      ['Zammad FWP', 90, null],
      ['Zu viel', 100, null],
    ],
  );
});

test('Control-Center-Dienst: Header, Cache, Veraltet und Fehlergründe', async () => {
  let t = NOW;
  let mode: 'ok' | 'forbidden' | 'html' | 'offline' = 'ok';
  let calls = 0;
  let header: string | null = null;
  const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
    calls++;
    header = new Headers(init?.headers).get('futurerunner');
    if (mode === 'offline') throw new Error('offline');
    if (mode === 'forbidden') return new Response('Authorization data is wrong!', { status: 403 });
    if (mode === 'html') return new Response('<!DOCTYPE html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    return new Response(JSON.stringify(sample()), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
  }) as typeof fetch;
  const opts = {
    url: 'https://hub.example/api/v1/control-center/kennzahlen',
    headerName: 'futurerunner',
    token: 'geheim',
    cacheTtlMs: 300_000,
    retryAfterFailureMs: 120_000,
    timeoutMs: 1000,
    fetchImpl,
    now: () => t,
  };

  // Falsches Token: verständlicher Grund, ohne Stand → Fehler
  mode = 'forbidden';
  await assert.rejects(new ControlCenterService(opts).get(), (err: Error) => {
    assert.ok(err instanceof ControlCenterUnavailableError);
    assert.match(err.message, /Token prüfen/);
    return true;
  });
  // n8n liefert bei falschem Pfad die Editor-Seite (HTML, Status 200)
  mode = 'html';
  await assert.rejects(new ControlCenterService(opts).get(), /Unerwartete Antwort/);

  mode = 'ok';
  calls = 0;
  const svc = new ControlCenterService(opts);
  const first = await svc.get();
  assert.equal(calls, 1);
  assert.equal(header, 'geheim');
  assert.equal(first.work.open, 12);
  assert.equal(first.stale, false);

  t += 60_000;
  await svc.get();
  assert.equal(calls, 1);

  t += 300_000;
  mode = 'offline';
  const stale = await svc.get();
  assert.equal(stale.stale, true);
  assert.equal(stale.staleReason, 'Control Center nicht erreichbar');
  assert.equal(stale.work.open, 12);

  // Wartezeit nach Fehler: kein erneuter Abruf
  t += 60_000;
  await svc.get();
  assert.equal(calls, 2);
});
