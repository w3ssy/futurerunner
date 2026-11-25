import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TvService, youtubeId, type TvOptions } from './tv.js';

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
  launch_service_provider?: { name: string; abbrev?: string };
}

const GO = { id: 1, abbrev: 'Go', name: 'Go for Launch' };
const SUCCESS = { id: 3, abbrev: 'Success', name: 'Launch Successful' };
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
    { id: 'b', name: 'Falcon 9 | Starlink', net: iso(T0 + 5 * 3_600_000), net_precision: MIN, status: GO, mission: { name: 'Starlink 12-3' }, rocket: { configuration: { name: 'Falcon 9' } }, launch_service_provider: { name: 'SpaceX' }, vid_urls: [{ url: 'https://x.com/i/broadcasts/1', priority: 10, publisher: 'X' }] },
    { id: 'a', name: 'Long March 2D | ?', net: iso(T0 + 2 * 3_600_000), net_precision: { id: 2, name: 'Hour' }, status: GO },
  ];
  state.previous = [
    { id: 'p2', name: 'Electron | X-only', net: iso(T0 - 3_600_000), status: SUCCESS, vid_urls: [{ url: 'https://x.com/i/broadcasts/2' }] },
    { id: 'p1', name: 'Ariane 6 | LE-04', net: iso(T0 - 26 * 3_600_000), status: SUCCESS, mission: { name: 'LE-04' }, vid_urls: [yt('REPLAYaaaaa', 9), yt('REPLAYbbbbb', 8)] },
  ];
  const p = await service.get();
  assert.equal(p.next?.id, 'a', 'frühester künftiger Start');
  assert.equal(p.next?.estimated, true, 'Stunden-Genauigkeit gilt als geschätzt');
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
