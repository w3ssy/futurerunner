import type { InternetPayload, InternetProbe } from '../../shared/types';
import dataUrl from '../assets/map/internet-sites.json?url';
import { pxPerKm, toScreen, type LatLon, type Size, type View } from './geo';
import type { Layers } from './layers';

/** Rechenzentrum oder Vermittlungsstelle aus OpenStreetMap (scripts/build-internet.mjs). */
export type NetSite = LatLon & { id: string; name?: string; operator?: string; address?: string };
export interface NetSites {
  dataCenters: NetSite[];
  exchanges: NetSite[];
}
export type NetPoint = { kind: 'probe'; item: InternetProbe } | { kind: 'dataCenter' | 'exchange'; item: NetSite };

export const NET_COLOR = { lost: '#ff6b5e', dataCenter: '#6fc3ff', exchange: '#c3a6ff' };
/** Vermittlungsstellen stehen dicht: weiter herausgezoomt wären sie nur noch Rauschen. */
const EXCHANGE_MIN_PX_PER_KM = 2;

let pending: Promise<NetSites> | null = null;
/** Wird erst geladen, wenn eine der Ebenen an ist; nach einem Fehler ist ein neuer Versuch möglich. */
export function loadNetSites(): Promise<NetSites> {
  pending ??= fetch(dataUrl)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<NetSites>;
    })
    .catch((err: unknown) => {
      pending = null;
      throw err;
    });
  return pending;
}

export const networkName = (p: { asn: number | null; network: string | null }) => p.network ?? (p.asn === null ? 'Netz unbekannt' : `AS${p.asn}`);

/** Anklickbare Punkte: Standorte nur mit eigener Ebene, Messpunkte nur bei einer Störung (liegen oben). */
export function netPoints(trouble: NetTrouble, sites: NetSites | null, layers: Layers): NetPoint[] {
  return [
    ...(layers.exchanges ? (sites?.exchanges ?? []).map((item) => ({ kind: 'exchange' as const, item })) : []),
    ...(layers.exchanges ? (sites?.dataCenters ?? []).map((item) => ({ kind: 'dataCenter' as const, item })) : []),
    ...trouble.probes.map((item) => ({ kind: 'probe' as const, item })),
  ];
}
/** Was bei diesem Maßstab zu sehen ist; nur das darf auch anklickbar sein. */
export const netVisible = (points: NetPoint[], v: View) => (pxPerKm(v) < EXCHANGE_MIN_PX_PER_KM ? points.filter((p) => p.kind !== 'exchange') : points);

export function drawNet(ctx: CanvasRenderingContext2D, points: NetPoint[], v: View, size: Size, selected: string | null) {
  ctx.lineWidth = 1.5;
  for (const p of netVisible(points, v)) {
    const [x, y] = toScreen(p.item, v, size);
    if (x < -20 || y < -20 || x > size.w + 20 || y > size.h + 20) continue;
    ctx.beginPath();
    if (p.kind === 'probe') {
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 107, 94, 0.3)';
      ctx.strokeStyle = NET_COLOR.lost;
      ctx.fill();
      ctx.stroke();
    } else if (p.kind === 'dataCenter') {
      ctx.fillStyle = '#071015';
      ctx.strokeStyle = NET_COLOR.dataCenter;
      ctx.rect(x - 4, y - 4, 8, 8);
      ctx.moveTo(x - 4, y);
      ctx.lineTo(x + 4, y);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = NET_COLOR.exchange;
      ctx.fillRect(x - 2, y - 2, 4, 4);
    }
    if (p.item.id !== selected) continue;
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.strokeStyle = '#fff7e8';
    ctx.stroke();
  }
}

/** In vier Wochen lag der Wert für NRW nie mehr als 1,8 % unter dem Tagesmittel (Dezember 2026). */
const REACH_DROP_PERCENT = -4;

const RECENT_MS = 6 * 3_600_000;
const MIN_LOST = 3;
const MIN_SHARE = 0.3;
/** Ältere Stände (Quelle ausgefallen) belegen keine aktuelle Störung mehr. */
const MAX_AGE_MS = 2 * 3_600_000;
const percent = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

export interface NetTrouble {
  /** Was nicht stimmt, in Worten; leer = nichts Auffälliges. */
  messages: string[];
  /** Ausgefallene Messpunkte der betroffenen Netze. */
  probes: InternetProbe[];
}

/** Netze, in denen auffällig viele Messpunkte kürzlich ausfielen. Ein einzelner sagt nichts: Da zog oft nur jemand den Stecker. */
function networkLosses(probes: InternetProbe[], now: number): { name: string; lost: InternetProbe[]; total: number }[] {
  const nets = new Map<number, { name: string; lost: InternetProbe[]; total: number }>();
  for (const p of probes) {
    if (p.asn === null || (!p.connected && now - Date.parse(p.since) > RECENT_MS)) continue;
    const n = nets.get(p.asn) ?? { name: networkName(p), lost: [], total: 0 };
    n.total++;
    if (!p.connected) n.lost.push(p);
    nets.set(p.asn, n);
  }
  return [...nets.values()].filter((n) => n.lost.length >= MIN_LOST && n.lost.length / n.total >= MIN_SHARE).sort((a, b) => b.lost.length - a.lost.length);
}

/** Nur was auffällt: viele Netze in NRW weg oder mehrere Ausfälle im selben Netz um Köln. */
export function netTrouble(data: InternetPayload | null, now: number): NetTrouble {
  const fresh = (at: string | null | undefined) => Boolean(at) && now - Date.parse(at!) <= MAX_AGE_MS;
  const reach = data?.region.items[0];
  const losses = fresh(data?.probes.fetchedAt) ? networkLosses(data!.probes.items, now) : [];
  return {
    messages: [
      ...(reach && fresh(reach.at) && reach.changePercent <= REACH_DROP_PERCENT ? [`Internet in NRW gestört: ${percent.format(-reach.changePercent)} % weniger Netze erreichbar als üblich`] : []),
      ...losses.map((n) => `Internet ${n.name} um Köln gestört: ${n.lost.length} von ${n.total} Messpunkten ausgefallen`),
    ],
    probes: losses.flatMap((n) => n.lost),
  };
}
