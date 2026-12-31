import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AircraftRegistry, parseRegistry } from './aircraftRegistry.js';
import { parseAircraft } from './airspace.js';

const NOW = Date.parse('2026-12-31T20:00:00Z');
const CSV = `$ICAO,$Registration,$Operator,$Type,$ICAO Type,#CMPG,$Tag 1,$#Tag 2,$#Tag 3,Category,$#Link
3DF741,D-HNWR,Bundespolizei,Eurocopter EC145,EC45,Pol,Polente,Pol,Copper Chopper,Police Forces,https://w.wiki/Dfbn
3DE585,D-HHEB,Polizei Hessen,Eurocopter EC145,EC45,Pol,Polente,Pol,Copper Chopper,Police Forces,"https://x.test/0,1,2.html"
3DDDCC,D-HEGA,Bundespolizei,Eurocopter AS332,AS32,Pol,Polente,Pol,Copper Chopper,Police Forces,https://w.wiki/Dfbn
3DD001,D-HXYZ,ADAC Luftrettung,Eurocopter EC135,EC35,Civ,Big Bird,Chopper,Allgemeiner Deutscher Automobil-Club,Dogs with Jobs,https://x.test
3DD002,D-HDRF,Unicair GmbH,Learjet,LJ35,Civ,Air Ambo,Medical Evac,Saving Lives,Flying Doctors,https://x.test
3F0001,54+01,German Air Force,Airbus A400M,A400,Mil,A,B,C,GAF,https://x.test
3C0001,D-AVWA,Volkswagen Air Service,Falcon,F7X,Civ,A,B,C,As Seen on TV,https://x.test
3C0002,D-CFMD,Zoll,Dash 8,DH8A,Gov,A,B,C,Governments,https://x.test
kaputt`;

const ac = (hex: string, flight: string | null, r: string | null, dbFlags = 0) =>
  parseAircraft({ ac: [{ hex, flight, r, dbFlags, alt_baro: 1000, lat: 50.9, lon: 7, seen_pos: 1 }] }, NOW)[0];

function setup(file = join(mkdtempSync(join(tmpdir(), 'fr-reg-')), 'data', 'list.json')) {
  const state = { now: NOW, calls: 0, respond: () => new Response(CSV) };
  const make = () =>
    new AircraftRegistry({
      file, url: 'https://list.test', refreshMs: 7 * 86_400_000, retryAfterFailureMs: 3_600_000, timeoutMs: 1000, minEntries: 3,
      now: () => state.now,
      fetchImpl: (async () => (state.calls++, state.respond())) as typeof fetch,
    });
  return { state, make, file };
}
const kinds = (r: AircraftRegistry, ...list: Parameters<typeof ac>[]) => list.map((a) => { const c = r.classify(ac(...a)); return [c.kind, c.operator]; });

test('Flugzeugliste: Gruppen werden zu Arten, übrige Zivile entfallen', () => {
  const m = parseRegistry(CSV);
  assert.deepEqual([...m].map(([id, e]) => [id, e.kind]), [
    ['3df741', 'police'], ['3de585', 'police'], ['3dddcc', 'police'], ['3dd001', 'rescue'], ['3dd002', 'rescue'], ['3f0001', 'military'], ['3c0002', 'state'],
  ]);
});

test('Zuordnung: Rufname und Kennzeichen auch ohne Liste', () => {
  const r = setup().make();
  assert.deepEqual(kinds(r, ['3df799', 'HUMMEL6', null], ['3df73c', null, 'D-HNWM'], ['3dd9aa', 'CHX3', 'D-HZSA'], ['3c4965', 'DLH4AB', 'D-AIZC'], ['3f1234', 'GAF123', null, 1]), [
    ['police', 'Polizei Nordrhein-Westfalen'], ['police', 'Polizei Nordrhein-Westfalen'], ['rescue', null], ['civil', null], ['military', null],
  ]);
  // Gleicher Rufname, aber kein deutscher Hubschrauber
  assert.deepEqual(kinds(r, ['4083c0', 'PHOENIX1', 'G-ZONA'], ['3c1111', 'PHOENIX1', 'D-EABC'], ['3df799', 'HUMMEL', null]), [['civil', null], ['civil', null], ['civil', null]]);
});

test('Zuordnung: Liste gilt, falscher Betreiber wird korrigiert oder weggelassen', async () => {
  const r = setup().make();
  await r.refreshIfDue();
  assert.deepEqual(kinds(r, ['3df741', null, 'D-HNWR'], ['3de585', null, 'D-HHEB'], ['3dddcc', null, 'D-HEGA'], ['3f0001', null, '54+01'], ['3c0002', null, 'D-CFMD', 1]), [
    ['police', 'Polizei Nordrhein-Westfalen'], ['police', 'Polizei Hessen'], ['police', null], ['military', 'German Air Force'], ['military', 'Zoll'],
  ]);
});

test('Flugzeugliste: gespeichert, erst nach einer Woche neu, Ausfall behält den Stand', async () => {
  const { state, make } = setup();
  const first = make();
  await Promise.all([first.refreshIfDue(), first.refreshIfDue()]);
  assert.equal(state.calls, 1);
  const second = make();
  await second.refreshIfDue();
  assert.equal(state.calls, 1, 'Neustart nutzt die Datei');
  assert.equal(second.classify(ac('3dd001', null, 'D-HXYZ')).kind, 'rescue');

  state.now += 8 * 86_400_000;
  state.respond = () => new Response('<html>Wartung</html>');
  await second.refreshIfDue();
  await second.refreshIfDue();
  assert.equal(state.calls, 2, 'nach Fehler erst später erneut');
  assert.equal(second.classify(ac('3dd001', null, 'D-HXYZ')).kind, 'rescue');
  state.now += 3_600_001;
  state.respond = () => new Response(CSV);
  await second.refreshIfDue();
  assert.equal(state.calls, 3);
});

test('Flugzeugliste: beschädigte Datei wird ersetzt', async () => {
  const { state, make, file } = setup(join(mkdtempSync(join(tmpdir(), 'fr-reg-')), 'list.json'));
  writeFileSync(file, '{kaputt');
  const r = make();
  await r.refreshIfDue();
  assert.equal(state.calls, 1);
  assert.equal(r.classify(ac('3f0001', null, null)).kind, 'military');
});
