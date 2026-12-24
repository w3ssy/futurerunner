import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesMission, TvService, xBroadcastId, youtubeId, type TvOptions } from './tv.js';

const T0 = Date.parse('2026-12-01T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

interface Ll2Launch {
  id: string;
  name: string;
  net: string;
  net_precision?: { id: number; name: string };
  status?: { id: number; abbrev: string; name: string };
  vid_urls?: { url: string; priority?: number; publisher?: string; title?: string }[];
  mission?: { name: string };
  rocket?: { configuration: { name: string } };
  launch_service_provider?: { id?: number; name: string; abbrev?: string };
}

const GO = { id: 1, abbrev: 'Go', name: 'Go for Launch' };
const SUCCESS = { id: 3, abbrev: 'Success', name: 'Launch Successful' };
const SPACEX = { id: 121, name: 'SpaceX' };
const MIN = { id: 1, name: 'Minute' };

interface Yt {
  id: string;
  embeddable?: boolean;
  start?: string | null;
  end?: string | null;
}

function harness(opts: Partial<TvOptions> = {}) {
  const clock = { t: T0 };
  const state = {
    upcoming: [] as Ll2Launch[],
    previous: [] as Ll2Launch[],
    yt: [] as Yt[],
    ll2Status: 200,
    ll2Calls: [] as string[],
    ytCalls: [] as string[],
    x: {} as Record<string, object>,
    xStatus: 200,
    xCalls: [] as string[],
    spacexId: null as string | null,
    spacexCalls: 0,
    retryAfter: null as string | null,
  };
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith('https://ll.test')) {
      state.ll2Calls.push(url);
      if (state.ll2Status === 429) {
        return new Response(JSON.stringify({ detail: 'Request was throttled. Expected available in 1800 seconds.' }), {
          status: 429,
          headers: state.retryAfter ? { 'retry-after': state.retryAfter } : {},
        });
      }
      const results = url.includes('/upcoming/') ? state.upcoming : state.previous;
      return Response.json({ count: results.length, results });
    }
    if (url.startsWith('https://www.googleapis.com/youtube/v3/videos')) {
      state.ytCalls.push(url);
      const ids = new URL(url).searchParams.get('id')!.split(',');
      const items = state.yt
        .filter((v) => ids.includes(v.id))
        .map((v) => ({
          id: v.id,
          snippet: { title: `Video ${v.id}` },
          status: { embeddable: v.embeddable ?? true, privacyStatus: 'public' },
          liveStreamingDetails: { actualStartTime: v.start ?? undefined, actualEndTime: v.end ?? undefined },
        }));
      return Response.json({ items });
    }
    if (url.startsWith('https://api.x.com/')) {
      state.xCalls.push(url);
      if (state.xStatus !== 200) return new Response('', { status: state.xStatus });
      return Response.json({ broadcasts: Object.fromEntries(new URL(url).searchParams.getAll('ids').map((id) => [id, state.x[id] ?? {}])) });
    }
    if (url.startsWith('https://content.spacex.com/')) {
      state.spacexCalls++;
      if (url.endsWith('/upcoming')) return Response.json([{ link: 'sl-15-2' }, { link: 'sl-15-21' }]);
      assert.match(url, /\/missions\/sl-15-21$/);
      return Response.json({ webcasts: state.spacexId ? [{ videoId: state.spacexId, streamingVideoType: 'x-live-studio' }] : [] });
    }
    throw new Error(`unerwartete URL ${url}`);
  }) as typeof fetch;

  const service = new TvService({
    senVideoId: 'SENxxxxxxxx',
    nasaVideoId: 'NASAxxxxxxx',
    youtubeApiKey: null,
    ll2BaseUrl: 'https://ll.test/2.3.0',
    upcomingIntervalMs: 900_000,
    previousIntervalMs: 3_600_000,
    maxLl2RequestsPerHour: 12,
    youtubeIntervalMs: 900_000,
    youtubeLiveIntervalMs: 60_000,
    timeoutMs: 5_000,
    fetchImpl,
    now: () => clock.t,
    ...opts,
  });
  return { service, clock, state };
}

const yt = (id: string, priority = 5, publisher = 'Anbieter') => ({ url: `https://www.youtube.com/watch?v=${id}`, priority, publisher, title: `Webcast ${id}` });

test('TV: YouTube-IDs aus üblichen Links', () => {
  assert.equal(youtubeId('https://www.youtube.com/watch?v=fO9e9jnhYK8&t=1'), 'fO9e9jnhYK8');
  assert.equal(youtubeId('https://youtu.be/ROboUHfPUrU'), 'ROboUHfPUrU');
  assert.equal(youtubeId('https://www.youtube.com/live/ROboUHfPUrU?si=x'), 'ROboUHfPUrU');
  assert.equal(youtubeId('https://www.youtube.com/@SpaceX/live'), null);
  assert.equal(youtubeId('https://x.com/i/broadcasts/abc'), null);
});

test('TV: nächster Start, geschätzt, Replay = jüngster Start mit YouTube, X nur als Link', async () => {
  const { service, state } = harness();
  state.upcoming = [
    { id: 'b', name: 'Falcon 9 | Starlink', net: iso(T0 + 5 * 3_600_000), net_precision: MIN, status: GO, mission: { name: 'Starlink 12-3' }, rocket: { configuration: { name: 'Falcon 9' } }, launch_service_provider: SPACEX, vid_urls: [{ url: 'https://x.com/i/broadcasts/1', priority: 10, publisher: 'X' }] },
    { id: 'a', name: 'Long March 2D | ?', net: iso(T0 + 2 * 3_600_000), net_precision: { id: 2, name: 'Hour' }, status: GO },
  ];
  state.previous = [
    { id: 'p2', name: 'Electron | X-only', net: iso(T0 - 3_600_000), status: SUCCESS, vid_urls: [{ url: 'https://x.com/i/broadcasts/2' }] },
    { id: 'p1', name: 'Ariane 6 | LE-04', net: iso(T0 - 26 * 3_600_000), status: SUCCESS, mission: { name: 'LE-04' }, vid_urls: [yt('REPLAYaaaaa', 9), yt('REPLAYbbbbb', 8)] },
  ];
  const p = await service.get();
  assert.equal(p.next?.id, 'b', 'SpaceX hat Vorrang vor einem früheren Start');
  assert.equal(p.next?.spacex, true);
  assert.equal(p.upcoming[0].id, 'a', 'Liste bleibt zeitlich sortiert');
  assert.equal(p.upcoming[0].estimated, true, 'Stunden-Genauigkeit gilt als geschätzt');
  assert.equal(p.upcoming[1].estimated, false);
  assert.equal(p.upcoming[1].webcasts[0].kind, 'x');
  assert.equal(p.replay?.launch.id, 'p1', 'jüngster Start mit YouTube-Webcast');
  assert.equal(p.replay?.webcast.videoId, 'REPLAYbbbbb', 'Webcast mit höchster Priorität');
  assert.equal(p.replay?.embeddable, null, 'ohne Schlüssel ungeprüft');
  assert.equal(p.youtube.enabled, false);
  assert.deepEqual(p.live, [], 'ohne Schlüssel kein automatisches Umschalten');
  assert.equal(p.channels[0].status, 'unknown');
  assert.equal(state.ytCalls.length, 0, 'ohne Schlüssel keine YouTube-Anfrage');
});

test('TV: SpaceX hat Vorrang bei Live und Replay, andere Anbieter als Rückfall', async () => {
  const { service, state, clock } = harness({ youtubeApiKey: 'k' });
  const other = { id: 147, name: 'Rocket Lab' };
  state.upcoming = [
    { id: 'o', name: 'Electron', net: iso(T0 + 5 * 60_000), net_precision: MIN, status: GO, launch_service_provider: other, vid_urls: [yt('OTHERLIVEaa')] },
    { id: 's', name: 'Falcon 9', net: iso(T0 + 20 * 60_000), net_precision: MIN, status: GO, launch_service_provider: SPACEX, vid_urls: [yt('SPACEXLIVEa')] },
  ];
  // Vier jüngere Starts anderer Anbieter dürfen die Prüfung des SpaceX-Replays nicht verdrängen
  state.previous = [
    ...[1, 2, 3, 4].map((i) => ({ id: `o${i}`, name: 'Electron', net: iso(T0 - i * 3_600_000), status: SUCCESS, launch_service_provider: other, vid_urls: [yt(`OTHERREPLA${i}`)] })),
    { id: 'sp', name: 'Falcon 9', net: iso(T0 - 48 * 3_600_000), status: SUCCESS, launch_service_provider: SPACEX, vid_urls: [yt('SPACEXREPLA')] },
  ];
  state.yt = [
    { id: 'OTHERLIVEaa', start: iso(T0) },
    { id: 'SPACEXLIVEa', start: iso(T0) },
    { id: 'SPACEXREPLA' },
    ...[1, 2, 3, 4].map((i) => ({ id: `OTHERREPLA${i}` })),
  ];
  let p = await service.get();
  assert.deepEqual(p.live.map((l) => [l.videoId, l.spacex]), [['SPACEXLIVEa', true], ['OTHERLIVEaa', false]]);
  assert.deepEqual(p.onAir.slice(0, 2).map((l) => l.id), ['s', 'o']);
  assert.equal(p.replay?.launch.id, 'sp');
  assert.equal(p.replay?.embeddable, true, 'SpaceX-Replay wurde geprüft');

  // Ohne SpaceX: nächster bzw. jüngster Start eines anderen Anbieters
  state.upcoming = [state.upcoming[0]];
  state.previous = state.previous.slice(0, 4);
  clock.t += 61 * 60_000;
  state.upcoming[0].net = iso(clock.t + 5 * 3_600_000);
  p = await service.get();
  assert.equal(p.next?.id, 'o');
  assert.equal(p.replay?.launch.id, 'o1');
});

const NET = T0 + 40 * 60_000;
const starlink = (over: Partial<Ll2Launch> = {}): Ll2Launch => ({
  id: 's', name: 'Falcon 9 | Starlink Group 15-21', mission: { name: 'Starlink Group 15-21' }, net: iso(NET), net_precision: MIN, status: GO, launch_service_provider: SPACEX, ...over,
});
const xCast = (id: string) => ({ url: `https://x.com/i/broadcasts/${id}`, priority: 10, publisher: 'X' });

test('TV + X: Broadcast-IDs und Zuordnung der SpaceX-Missionen', () => {
  assert.equal(xBroadcastId('https://x.com/i/broadcasts/2YRrVkRznZoApm'), '2YRrVkRznZoApm');
  assert.equal(xBroadcastId('https://x.com/SpaceX'), null);
  assert.equal(xBroadcastId('https://evil.test/i/broadcasts/2YRrVkRznZoApm'), null);
  assert.equal(matchesMission('Falcon 9 Block 5 | Starlink Group 15-21', 'sl-15-21'), true);
  assert.equal(matchesMission('Falcon 9 Block 5 | Starlink Group 15-21', 'sl-15-2'), false);
  assert.equal(matchesMission('Falcon 9 Block 5 | USSF-494', 'ussf494'), true);
  assert.equal(matchesMission('Starship | Flight 16', 'starship-flight-1'), false);
});

test('TV + X: Originalstream ohne YouTube-Schlüssel, nur solange er läuft, danach als Replay', async () => {
  const { service, state, clock } = harness();
  state.upcoming = [starlink({ vid_urls: [yt('YTxxxxxxxxx', 1), xCast('XLIVEaaaaaaaaa')] })];
  state.x.XLIVEaaaaaaaaa = { state: 'NOT_STARTED' };
  let p = await service.get();
  assert.deepEqual(p.live, [], 'geplant ist nicht live');
  assert.equal(p.youtube.checkPhase, true);
  await service.get();
  assert.equal(state.xCalls.length, 1, 'höchstens einmal pro Minute');

  state.x.XLIVEaaaaaaaaa = { state: 'RUNNING', start_ms: String(T0 + 60_000), status: 'Starlink Mission' };
  clock.t += 61_000;
  p = await service.get();
  assert.deepEqual(p.live.map((l) => [l.player, l.videoId, l.publisher]), [['x', 'XLIVEaaaaaaaaa', 'SpaceX']]);
  assert.equal(state.spacexCalls, 0, 'ID bekannt → keine Anfrage bei SpaceX');

  state.x.XLIVEaaaaaaaaa = { state: 'ENDED', start_ms: String(T0), end_ms: String(NET + 3_600_000), available_for_replay: true };
  state.previous = [starlink({ status: SUCCESS, vid_urls: [yt('YTxxxxxxxxx', 1), xCast('XLIVEaaaaaaaaa')] })];
  state.upcoming = [];
  clock.t = NET + 65 * 60_000;
  p = await service.get();
  assert.deepEqual(p.live, []);
  assert.equal(p.replay?.webcast.broadcastId, 'XLIVEaaaaaaaaa', 'Original vor YouTube');
  assert.equal(p.replay?.embeddable, true);
});

test('TV + X: beim Eintritt in die Prüfphase sofort prüfen, nicht erst nach 15 Minuten', async () => {
  const { service, state, clock } = harness();
  state.upcoming = [starlink({ net: iso(T0 + 62 * 60_000), vid_urls: [xCast('XLIVEaaaaaaaaa')] })];
  state.x.XLIVEaaaaaaaaa = { state: 'NOT_STARTED' };
  await service.get();
  state.x.XLIVEaaaaaaaaa = { state: 'RUNNING', start_ms: String(T0 + 60_000) };
  clock.t += 3 * 60_000;
  assert.equal((await service.get()).live.length, 1);
});

test('TV + X: ID von SpaceX; Übertragung eines abgebrochenen Versuchs zählt nicht, neue ID wird gefunden', async () => {
  const { service, state, clock } = harness();
  state.upcoming = [starlink()];
  state.spacexId = 'XOLDaaaaaaaaaa';
  state.x.XOLDaaaaaaaaaa = { state: 'ENDED', start_ms: String(T0 - 9e7), end_ms: String(T0 - 8.9e7), available_for_replay: true };
  let p = await service.get();
  assert.equal(state.spacexCalls, 2);
  assert.deepEqual(p.next?.webcasts, [], 'abgebrochener Versuch wird nicht verlinkt');
  clock.t += 5 * 60_000;
  await service.get();
  assert.equal(state.spacexCalls, 2, 'bei SpaceX höchstens alle 10 Minuten');

  state.spacexId = 'XNEWaaaaaaaaaa';
  state.x.XNEWaaaaaaaaaa = { state: 'RUNNING', start_ms: String(T0) };
  clock.t += 5 * 60_000;
  p = await service.get();
  assert.deepEqual(p.live.map((l) => l.videoId), ['XNEWaaaaaaaaaa']);
});

test('TV + X: Statusabfrage gestört → X-Player nur rund um T-0, mit Pause nach 429', async () => {
  const { service, state, clock } = harness();
  state.upcoming = [starlink({ vid_urls: [xCast('XLIVEaaaaaaaaa')] })];
  state.xStatus = 429;
  assert.deepEqual((await service.get()).live, []);
  clock.t += 10 * 60_000;
  await service.get();
  assert.equal(state.xCalls.length, 1, '15 Minuten Pause');
  clock.t = NET - 4 * 60_000;
  assert.equal((await service.get()).live[0]?.player, 'x');
  clock.t = NET + 31 * 60_000;
  assert.deepEqual((await service.get()).live, []);
});

test('TV: verschobener Start wird erkannt und mit altem Termin gekennzeichnet', async () => {
  const { service, state, clock } = harness();
  state.upcoming = [{ id: 'a', name: 'Vulcan | X', net: iso(T0 + 3_600_000), net_precision: MIN, status: GO }];
  assert.equal((await service.get()).next?.delayed, false);
  clock.t += 16 * 60_000;
  state.upcoming = [{ id: 'a', name: 'Vulcan | X', net: iso(T0 + 26 * 3_600_000), net_precision: MIN, status: { id: 5, abbrev: 'Hold', name: 'On Hold' } }];
  const p = await service.get();
  assert.equal(p.next?.delayed, true);
  assert.equal(p.next?.previousNet, iso(T0 + 3_600_000));
  assert.equal(p.next?.status.abbrev, 'Hold');
});

test('TV-Abrufschutz Launch Library: 15-min-Intervall, gemeinsames Budget, Tabs teilen den Cache', async () => {
  const { service, state, clock } = harness({ maxLl2RequestsPerHour: 3 });
  await Promise.all(Array.from({ length: 20 }, () => service.get()));
  assert.equal(state.ll2Calls.length, 2, 'erste Anfrage: kommende + vergangene, gemeinsam für alle Tabs');
  for (let i = 0; i < 14; i++) {
    clock.t += 60_000;
    await service.get();
  }
  assert.equal(state.ll2Calls.length, 2, '14 Minuten lang keine weitere Anfrage');
  clock.t += 60_000;
  await service.get();
  assert.equal(state.ll2Calls.length, 3, 'nach 15 Minuten nur „kommende“ neu');
  clock.t += 15 * 60_000;
  await service.get();
  assert.equal(state.ll2Calls.length, 3, 'Budget von 3 Anfragen pro Stunde ausgeschöpft');
  clock.t += 30 * 60_000;
  await service.get();
  assert.equal(state.ll2Calls.length, 5, 'nach einer Stunde: Budget frei, kommende + vergangene fällig');
});

test('TV-Abrufschutz Launch Library: 429 → Backoff nach Angabe des Servers', async () => {
  const { service, state, clock } = harness();
  state.ll2Status = 429;
  let p = await service.get();
  assert.equal(state.ll2Calls.length, 1, 'nach 429 auch „vergangene“ nicht mehr anfragen');
  assert.equal(p.launches.stale, true);
  assert.match(p.launches.staleReason ?? '', /Abruflimit/);
  assert.equal(p.channels.length, 2, 'ISS bleibt verfügbar');
  state.ll2Status = 200;
  clock.t += 29 * 60_000;
  await service.get();
  assert.equal(state.ll2Calls.length, 1, 'Pause laut „available in 1800 seconds“');
  clock.t += 2 * 60_000;
  p = await service.get();
  assert.equal(state.ll2Calls.length, 3);
  assert.equal(p.launches.stale, false);
});

test('TV + YouTube: gebündelte Prüfung, Umschalten nur bei echtem, einbettbarem Livestream, Rückkehr nach Ende', async () => {
  const { service, state, clock } = harness({ youtubeApiKey: 'geheim-123' });
  const net = T0 + 20 * 60_000;
  state.upcoming = [
    { id: 'L1', name: 'Falcon 9 | Crew-14', net: iso(net), net_precision: MIN, status: GO, mission: { name: 'Crew-14' }, vid_urls: [yt('LIVEaaaaaaa', 1, 'SpaceX'), yt('BLOCKEDbbbb', 2, 'NASA')] },
    { id: 'L2', name: 'Fern', net: iso(T0 + 48 * 3_600_000), status: GO, vid_urls: [yt('FARxxxxxxxx')] },
  ];
  state.yt = [
    { id: 'SENxxxxxxxx', start: iso(T0 - 9e8) },
    { id: 'NASAxxxxxxx', start: iso(T0 - 9e8), embeddable: false },
    { id: 'LIVEaaaaaaa', start: null },
    { id: 'BLOCKEDbbbb', start: iso(T0), embeddable: false },
  ];

  let p = await service.get();
  assert.equal(state.ytCalls.length, 1);
  const ids = new URL(state.ytCalls[0]).searchParams.get('id')!.split(',');
  assert.deepEqual(ids.sort(), ['BLOCKEDbbbb', 'LIVEaaaaaaa', 'NASAxxxxxxx', 'SENxxxxxxxx'], 'ein Aufruf, nur Kandidaten in der Prüfphase');
  assert.equal(p.youtube.checkPhase, true);
  assert.deepEqual(p.live, [], 'noch nicht gestartet / nicht einbettbar → nicht umschalten');
  assert.equal(p.channels[0].status, 'live');
  assert.equal(p.channels[1].status, 'blocked');
  assert.equal(JSON.stringify(p).includes('geheim-123'), false, 'Schlüssel nie in der Antwort');

  // Prüfphase: jede Minute
  clock.t += 30_000;
  await service.get();
  assert.equal(state.ytCalls.length, 1, 'nicht öfter als einmal pro Minute');
  state.yt[2] = { id: 'LIVEaaaaaaa', start: iso(clock.t) };
  clock.t += 31_000;
  p = await service.get();
  assert.equal(state.ytCalls.length, 2);
  assert.deepEqual(p.live.map((l) => l.videoId), ['LIVEaaaaaaa']);
  assert.equal(p.live[0].launchName, 'Crew-14');

  // Übertragung endet → keine Live-Kandidaten mehr (AUTO kehrt zur ISS zurück)
  state.yt[2] = { id: 'LIVEaaaaaaa', start: iso(T0), end: iso(clock.t + 30_000) };
  clock.t += 60_000;
  p = await service.get();
  assert.deepEqual(p.live, []);

  // Nach der Prüfphase nur noch alle 15 Minuten
  clock.t = net + 2 * 3_600_000;
  await service.get();
  const before = state.ytCalls.length;
  for (let i = 0; i < 10; i++) {
    clock.t += 60_000;
    await service.get();
  }
  assert.equal(state.ytCalls.length, before, 'außerhalb der Prüfphase kein Minutentakt');
});
