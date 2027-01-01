import { test } from 'node:test';
import assert from 'node:assert/strict';
import { civilKind, stack, topAt, weatherKind, WarningSpots, type Shape } from './warningKinds.js';

test('Warnarten: Namen von DWD und NINA', () => {
  const weather = { Windböen: 'wind', 'Orkanartige Böen': 'wind', 'Leichter Schneefall': 'snow', Schneeverwehung: 'snow', Glätte: 'ice', Glatteis: 'ice', Frost: 'frost', 'Schweres Gewitter Mit Orkanböen Und Heftigem Starkregen': 'thunder', Dauerregen: 'rain', Nebel: 'fog', 'Starke Hitze': 'heat', Sonstiges: 'other' };
  for (const [name, kind] of Object.entries(weather)) assert.equal(weatherKind(name), kind, name);
  const civil = {
    'Hochwasserwarnung vor Ausuferungen und Überschwemmungen': 'flood',
    'Bakteriologische Beeinträchtigung des Trinkwassers - Chlorung': 'water',
    'Schadenfeuer mit Rauchentwicklung - Großenwiehe': 'fire',
    'Großbrand in Weinheim': 'fire',
    'Sperrung in Brandenburg': 'other',
    'Feuerwerk verboten': 'other',
    'Fund einer Weltkriegsbombe': 'bomb',
    'Austritt von Gefahrstoffen': 'chemical',
    'Ausfall Notruf 112': 'outage',
    Stromausfall: 'outage',
  };
  for (const [name, kind] of Object.entries(civil)) assert.equal(civilKind(name), kind, name);
});

const rect = (l: number, t: number, r: number, b: number) => ({ xy: new Float64Array([l, t, r, t, r, b, l, b, l, t]), box: [l, t, r, b] as [number, number, number, number] });
const shape = (kind: Shape['kind'], level: number, active: boolean, ...areas: Shape['areas']): Shape => ({ id: `${kind}${level}${active}`, kind, level, active, areas });
/** Ein Quadrat von 0,004 Weltbreite ist bei diesem Maßstab 400 Bildpunkte breit. */
const SCALE = 100_000;

test('Ebenen: nur die oberste ist zu sehen, die Auswahl liegt über allem', () => {
  const small = [rect(0.504, 0.504, 0.506, 0.506)];
  const wind = shape('wind', 1, true, [rect(0.5, 0.5, 0.51, 0.51)]);
  const list = [shape('snow', 1, true, small), shape('frost', 2, false, [rect(0.505, 0.503, 0.507, 0.507)]), wind, shape('ice', 1, false, small)];
  const layers = stack(list);
  assert.deepEqual(layers.map((l) => l.kind), ['ice', 'wind', 'snow', 'frost']);
  assert.equal(topAt(layers, 0.501, 0.501)?.kind, 'wind');
  assert.equal(topAt(layers, 0.5045, 0.505)?.kind, 'snow');
  assert.equal(topAt(layers, 0.5055, 0.505)?.kind, 'frost');
  assert.equal(topAt(layers, 0.52, 0.505), null);
  assert.equal(topAt(stack(list, wind), 0.5055, 0.505)?.kind, 'wind');
});

test('Ebenen: Gleichartiges liegt zusammen auf einer', () => {
  const layers = stack([shape('wind', 1, true, [rect(0, 0, 0.5, 1)]), shape('wind', 1, true, [rect(0.5, 0, 1, 1)]), shape('wind', 2, true, [rect(0, 0, 0.1, 0.1)])]);
  assert.deepEqual(layers.map((l) => [l.level, l.shapes.length]), [[1, 2], [2, 1]]);
});

test('Zeichen: eines je Fläche, mitten darin; angrenzende Gebiete derselben Ebene zählen als eine', () => {
  const spots = new WarningSpots(stack([shape('wind', 1, true, [rect(0.5, 0.5, 0.502, 0.502)]), shape('wind', 1, true, [rect(0.502, 0.5, 0.503, 0.502)]), shape('snow', 1, true, [rect(0.51, 0.5, 0.512, 0.502)])])).at(SCALE);
  assert.deepEqual(spots.map((s) => s.kind).sort(), ['snow', 'wind']);
  const snow = spots.find((s) => s.kind === 'snow')!;
  assert.ok(Math.hypot(snow.x - 0.511, snow.y - 0.501) < 0.0002);
});

test('Zeichen: weichen Löchern und verdeckenden Ebenen aus', () => {
  const wind = shape('wind', 1, true, [rect(0.5, 0.5, 0.503, 0.503), rect(0.501, 0.501, 0.502, 0.502)]);
  const snow = shape('snow', 2, true, [rect(0.5, 0.5, 0.5025, 0.503)]);
  const at = (...list: Shape[]) => new WarningSpots(stack(list)).at(SCALE).find((s) => s.kind === 'wind')!;
  const a = at(wind);
  assert.ok(!(a.x > 0.501 && a.x < 0.502 && a.y > 0.501 && a.y < 0.502));
  assert.ok(at(wind, snow).x > 0.5025);
});

test('Zeichen: kleine Flächen erst beim Hineinzoomen, große mehrfach mit Abstand', () => {
  const small = new WarningSpots(stack([shape('wind', 1, true, [rect(0.5, 0.5, 0.5003, 0.5003)])]));
  assert.equal(small.at(20_000).length, 0);
  assert.equal(small.at(200_000).length, 1);
  const large = new WarningSpots(stack([shape('wind', 1, true, [rect(0.5, 0.5, 0.52, 0.52)])])).at(SCALE);
  assert.ok(large.length > 4);
  const gaps = large.flatMap((s, i) => large.slice(i + 1).map((o) => Math.hypot(s.x - o.x, s.y - o.y) * SCALE));
  assert.ok(Math.min(...gaps) >= 380);
  assert.deepEqual(new WarningSpots([]).at(SCALE), []);
});
