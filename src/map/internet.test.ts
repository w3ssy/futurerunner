import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { InternetProbe } from '../../shared/types.js';
import { viewAround } from './geo.js';
import { netPoints, netTrouble, netVisible } from './internet.js';
import { parseLayers } from './layers.js';

const NOW = Date.parse('2027-01-01T12:00:00Z');
const probes = (asn: number | null, connected: boolean, n: number, hours = 1): InternetProbe[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${asn}-${connected}-${hours}-${i}`, lat: 50.9, lon: 6.9, asn, network: asn === 8422 ? 'NetCologne' : null, anchor: false, connected, since: new Date(NOW - hours * 3_600_000).toISOString() }));

const iso = (hoursAgo: number) => new Date(NOW - hoursAgo * 3_600_000).toISOString();
const payload = (items: InternetProbe[], changePercent = 0, age = 0) => ({
  probes: { items, fetchedAt: iso(age), error: null },
  region: { items: [{ name: 'NRW', at: iso(age), blocks: 39_000, changePercent }], fetchedAt: iso(age), error: null },
});

test('Störung: erst mehrere frische Ausfälle im selben Netz zählen', () => {
  const t = netTrouble(payload([...probes(8422, true, 6), ...probes(8422, false, 4), ...probes(7, false, 1)]), NOW);
  assert.deepEqual(t.messages, ['Internet NetCologne um Köln gestört: 4 von 10 Messpunkten ausgefallen']);
  assert.equal(t.probes.length, 4, 'nur Messpunkte des betroffenen Netzes');
  const quiet = { messages: [], probes: [] };
  assert.deepEqual(netTrouble(null, NOW), quiet);
  assert.deepEqual(netTrouble(payload([...probes(1, true, 2), ...probes(1, false, 2)]), NOW), quiet, 'zwei sind zu wenig');
  assert.deepEqual(netTrouble(payload([...probes(1, true, 20), ...probes(1, false, 4)]), NOW), quiet, 'kleiner Anteil');
  assert.deepEqual(netTrouble(payload(probes(1, false, 5, 9)), NOW), quiet, 'zu lange her');
  assert.deepEqual(netTrouble(payload(probes(null, false, 5)), NOW), quiet, 'Netz unbekannt');
});

test('Störung: Rückgang in NRW erst ab 4 %, veraltete Stände zählen nicht', () => {
  assert.deepEqual(netTrouble(payload([], -12.4), NOW).messages, ['Internet in NRW gestört: 12 % weniger Netze erreichbar als üblich']);
  assert.deepEqual(netTrouble(payload([], -2), NOW).messages, []);
  assert.deepEqual(netTrouble(payload(probes(1, false, 5), -12, 3), NOW).messages, []);
});

test('Internet-Punkte: nur eingeschaltete Ebenen, Vermittlungsstellen erst aus der Nähe', () => {
  const site = { id: 'n1', lat: 50.9, lon: 6.9 };
  const sites = { dataCenters: [site], exchanges: [{ ...site, id: 'n2' }] };
  const trouble = { messages: ['x'], probes: probes(1, false, 1) };
  const on = { ...parseLayers(null), internet: true, exchanges: true };
  const all = netPoints(trouble, sites, on);
  assert.deepEqual(all.map((p) => p.kind), ['exchange', 'dataCenter', 'probe']);
  assert.deepEqual(netPoints(trouble, sites, { ...on, exchanges: false }).map((p) => p.kind), ['probe']);
  const size = { w: 1000, h: 700 };
  assert.equal(netVisible(all, viewAround(site, 100, size)).length, 3);
  assert.equal(netVisible(all, viewAround(site, 800, size)).length, 2);
});
