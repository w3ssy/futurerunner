import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { Aircraft, AircraftPhoto, CivilWarning, HazardsPayload, HazardSource, WeatherWarning } from '../../shared/types';
import { api } from '../api';
import { compass, count, formatTime, relativeAge } from '../format';
import { usePolling } from '../hooks';
import { aircraftName, BAND_COLOR, BAND_LABEL, EMERGENCY_LABEL, Tracks, typeName } from '../map/aircraft';
import { drawBase, loadBaseMap, type BaseMap } from '../map/baseMap';
import { CIVIL_COLOR, CIVIL_LABEL, dose, drawCivil, drawPoints, drawWarningMarks, drawWarnings, hazardPoints, hitCivil, hitPoint, hitWarning, mag, WARNING_COLOR, WARNING_LABEL, type HazardPoint } from '../map/hazards';
import { Follower } from '../map/follow';
import { HELICOPTER_ICON, KIND_COLOR, KIND_LABEL, KINDS } from '../map/kinds';
import { civilNear, covers, inViewFrom, LAYERS, nearestIn, parseLayers, RADIATION_USUAL_MAX, touches, warningsAt, type InView, type LayerId, type Layers } from '../map/layers';
import { civilKey, isNew, markSeen, parseSeen, updateSeen, weatherKey, type Seen } from '../map/seen';
import { drawRadar, RADAR_MAX_AGE_MS, RadarImages } from '../map/radar';
import { drawNet, loadNetSites, NET_COLOR, netPoints, netTrouble, netVisible, networkName, type NetPoint, type NetSites } from '../map/internet';
import { civilKind, weatherKind } from '../map/warningKinds';
import type { PanelState } from '../panels';
import type { MapEvent } from '../presentation/slides';
import { loadWorldMap, type WorldMap } from '../map/worldMap';
import { centreOf, clampView, countryView, distanceKm, inBox, isOverview, latOf, moved, pan, toScreen, viewAround, visibleBox, worldView, worldX, worldY, zoomAt, type AltitudeBand, type LatLon, type Size, type View } from '../map/geo';
import { WarningIcon } from './Icons';
import { away, KindIcon, NewBadge, period, SourceStatus, span, WarningSymbol } from './mapBits';
import { MapBoard } from './MapBoard';
import { RadarBar } from './RadarBar';
import { PanelHead } from './ScenePanel';

const SMALL_SPAN_KM = 90;
const LARGE_SPAN_KM = 110;
const SMALL_POLL = 30_000;
const LARGE_POLL = 10_000;
/** NINA-Warnungen sind eilig; der Server holt die übrigen Quellen seltener. */
const HAZARD_POLL = 2 * 60_000;
const RADAR_POLL = 60_000;
const INTERNET_POLL = 5 * 60_000;
/** Bildwechsel beim Abspielen; am Ende länger stehen lassen. */
const RADAR_STEP_MS = 450;
const RADAR_END_MS = 1500;
/** Wo ein verfolgtes Flugzeug steht (Anteil der Höhe); schmal weiter oben, weil unten die Angaben liegen. */
const followHeight = () => (window.matchMedia('(max-width: 780px)').matches ? 0.33 : 0.5);
const LIST_LENGTH = 6;
const WARNINGS_LENGTH = 3;
/** Die Angaben neben der Karte folgen dem Ausschnitt in diesem Takt; beim Verfolgen bewegt er sich ständig. */
const FOCUS_MS = 250;
const FOCUS_FOLLOW_MS = 1000;
/** Präsentation: Zeichen und Schrift der Karte aus der Ferne lesbar. */
const SHOW_ZOOM = 1.4;
const LAYER_KEY = 'fr-map-layers';
const SEEN_KEY = 'fr-map-seen';
const RADAR_BAR_KEY = 'fr-map-radar-bar';

/** Präsentation: große Karte ohne Bedienung, der Ablauf gibt Ausschnitt und Auswahl vor. */
export interface MapShow {
  /** Karte ist zu sehen; sonst holt sie nur Daten und meldet Ereignisse. */
  active: boolean;
  view: 'home' | 'country';
  /** Gerade gezeigtes Ereignis. */
  event: MapEvent | null;
  onEvents: (events: MapEvent[]) => void;
}

interface Props {
  /** Zuhause: Startpunkt, Markierung, Entfernungen und örtliche Warnungen. */
  home: LatLon;
  panel: PanelState;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onExpired: () => void;
  show?: MapShow;
}

/** Live-Karte im Stadtfenster: klein als Übersicht, groß zum Verschieben, Zoomen und Auswählen. */
export function LiveMap({ home, panel, expanded, onExpandedChange, onExpired, show }: Props) {
  const { data, error } = usePolling(api.airspace, expanded && (!show || show.active) ? LARGE_POLL : SMALL_POLL, onExpired, true);

  const { data: hazards, error: hazardError } = usePolling(api.hazards, HAZARD_POLL, onExpired);
  const [layers, setLayers] = useState<Layers>(() => {
    // Ereignisse und Radar gehören zur Präsentation, auch wenn sie im Dashboard ausgeschaltet sind
    const always = show ? { flights: true, warnings: true, nina: true, radar: true } : {};
    try {
      return { ...parseLayers(localStorage.getItem(LAYER_KEY)), ...always };
    } catch {
      return { ...parseLayers(null), ...always };
    }
  });
  function toggleLayer(id: LayerId) {
    const next = { ...layers, [id]: !layers[id] };
    setLayers(next);
    setSelected(null);
    try {
      localStorage.setItem(LAYER_KEY, JSON.stringify(next));
    } catch {
      /* gilt dann nur bis zum Neuladen */
    }
  }
  const loadRadar = useCallback(() => (layers.radar ? api.radar() : Promise.resolve(null)), [layers.radar]);
  const { data: radarData, error: radarError } = usePolling(loadRadar, RADAR_POLL, onExpired, true);
  const radar = layers.radar ? radarData : null;
  const loadInternet = useCallback(() => (layers.internet ? api.internet() : Promise.resolve(null)), [layers.internet]);
  const { data: internet, error: internetError } = usePolling(loadInternet, INTERNET_POLL, onExpired, true);
  const [sites, setSites] = useState<NetSites | null>(null);
  const [sitesError, setSitesError] = useState(false);
  const sitesWanted = expanded && layers.exchanges && !sites;
  useEffect(() => {
    if (!sitesWanted) return;
    let active = true;
    setSitesError(false);
    loadNetSites().then((s) => active && setSites(s), () => active && setSitesError(true));
    return () => {
      active = false;
    };
  }, [sitesWanted]);
  const trouble = useMemo(() => netTrouble(layers.internet ? internet : null, Date.now()), [internet, layers.internet]);
  const net = useMemo(() => (expanded ? netPoints(trouble, sites, layers) : []), [expanded, trouble, sites, layers]);
  /** Abstand zur neuesten Messung in Minuten; bleibt gleich, wenn eine neue eintrifft. */
  const [radarMinutes, setRadarMinutes] = useState(0);
  const [radarPlaying, setRadarPlaying] = useState(false);
  const [radarBarOpen, setRadarBarOpen] = useState(() => {
    if (show) return true;
    try {
      return localStorage.getItem(RADAR_BAR_KEY) !== 'zu';
    } catch {
      return true;
    }
  });
  function toggleRadarBar(open: boolean) {
    setRadarBarOpen(open);
    try {
      localStorage.setItem(RADAR_BAR_KEY, open ? 'auf' : 'zu');
    } catch {
      /* gilt dann nur bis zum Neuladen */
    }
  }
  const [, setRadarLoads] = useState(0);
  const [radarImages] = useState(() => new RadarImages(() => setRadarLoads((n) => n + 1)));
  const radarIndex = radar ? radar.frames.findIndex((f) => f.minutes === (expanded ? radarMinutes : 0)) : -1;
  const radarFrame = radar?.frames[radarIndex] ?? null;
  const radarOld = radar !== null && Date.now() - Date.parse(radar.reference) > RADAR_MAX_AGE_MS;
  /** Zuletzt fertiges Bild bleibt stehen, bis das nächste geladen ist. */
  const radarShown = useRef<HTMLCanvasElement | null>(null);
  if (!radarFrame || (!expanded && radarOld)) radarShown.current = null;
  else radarShown.current = radarImages.ready(radarFrame.id) ?? radarShown.current;
  const radarImage = radarShown.current;

  const [seen, setSeen] = useState<Seen>(() => {
    try {
      return parseSeen(localStorage.getItem(SEEN_KEY));
    } catch {
      return parseSeen(null);
    }
  });
  const [map, setMap] = useState<BaseMap | null>(null);
  const [mapError, setMapError] = useState(false);
  const [world, setWorld] = useState<WorldMap | null>(null);
  const [worldError, setWorldError] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  /** Flugzeug, dem die Karte folgt: erst auf „Flugzeug folgen“, bis man sie selbst verschiebt oder etwas anderes auswählt. */
  const [followId, setFollowId] = useState<string | null>(null);
  const followed = expanded && layers.flights && followId !== null && followId === selected ? followId : null;
  const follower = useRef(new Follower());
  useEffect(() => {
    setFollowId((id) => (id === selected ? id : null));
  }, [selected]);
  /** Übersicht mit allen Angaben liegt über der Karte. */
  const [boardOpen, setBoardOpen] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const boardRef = useRef<HTMLButtonElement>(null);
  const tracks = useRef(new Tracks());
  const view = useRef<View | null>(null);
  const size = useRef<Size>({ w: 0, h: 0 });
  /** Bildpunkte je Karteneinheit: In der Präsentation wachsen Zeichen und Schrift mit dem Bildschirm. */
  const unit = useRef(1);
  const redraw = useRef(true);
  /** Ausschnitt, auf den sich die Angaben neben der Karte beziehen. */
  const [focus, setFocus] = useState<{ view: View; size: Size } | null>(null);
  const radarBounds = radar?.bounds ?? null;
  const live = useRef({ map, world, net, selected, expanded, layers, hazards, radarImage, radarBounds, followed, hidden: false });
  live.current = { map, world, net, selected, expanded, layers, hazards, radarImage, radarBounds, followed, hidden: show?.active === false };

  useEffect(() => {
    let active = true;
    loadBaseMap().then((m) => active && setMap(m), () => active && setMapError(true));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!expanded || world) return;
    let active = true;
    setWorldError(false);
    loadWorldMap().then((m) => active && setWorld(m), () => active && setWorldError(true));
    return () => {
      active = false;
    };
  }, [expanded, world]);

  useEffect(() => {
    if (data) tracks.current.update(data.aircraft, Date.now());
  }, [data]);
  useEffect(() => {
    redraw.current = true;
  }, [data, map, world, net, selected, layers, hazards, radarImage, followed, show?.active]);
  useEffect(() => {
    follower.current.stop();
  }, [followed]);
  useEffect(() => {
    if (expanded) return;
    setFollowId(null);
    setBoardOpen(false);
  }, [expanded]);

  // Radar: gezeigtes Bild holen, beim Abspielen die nächsten vorab
  useEffect(() => {
    if (radar) radarImages.keep(radar.frames.map((f) => f.id));
  }, [radar, radarImages]);
  useEffect(() => {
    if (!radar || radarIndex < 0) return;
    for (let i = 0; i < (radarPlaying ? 4 : 1); i++) radarImages.load(radar.frames[(radarIndex + i) % radar.frames.length].id, radar.bounds);
  }, [radar, radarIndex, radarPlaying, radarImages]);
  const radarNext = radar && radarPlaying ? radar.frames[(radarIndex + 1) % radar.frames.length] : null;
  const radarNextState = radarNext && radarImages.state(radarNext.id);
  useEffect(() => {
    if (!radarNext || (radarNextState !== 'ready' && radarNextState !== 'failed')) return;
    const last = radarNext.minutes === radar?.frames[0].minutes;
    const timer = window.setTimeout(() => setRadarMinutes(radarNext.minutes), last ? RADAR_END_MS : RADAR_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [radar, radarNext, radarNextState]);
  useEffect(() => {
    if (expanded && layers.radar) return;
    setRadarPlaying(false);
    setRadarMinutes(0);
  }, [expanded, layers.radar]);
  const showing = show?.active;
  useEffect(() => {
    if (showing === undefined) return;
    setRadarPlaying(showing);
    if (!showing) setRadarMinutes(0);
  }, [showing]);

  const showCountryView = show?.view === 'country';
  const event = show?.event ?? null;
  // Ausschnitt an die Größe anpassen; beim Wechsel klein ↔ groß neu auf Zuhause ausrichten
  useEffect(() => {
    const canvas = canvasRef.current!;
    let fitted = false;
    const fit = () => {
      // In der Umgebung ist Platz für größere Zeichen, über ganz Deutschland lägen sie aufeinander
      unit.current = show ? (parseFloat(getComputedStyle(document.documentElement).fontSize) / 16) * (showCountryView ? 1 : SHOW_ZOOM) : 1;
      size.current = { w: canvas.clientWidth / unit.current, h: canvas.clientHeight / unit.current };
      if (!size.current.w || !size.current.h) return;
      if (showCountryView) view.current = countryView(size.current);
      else if (!expanded || !fitted) view.current = viewAround(home, expanded ? LARGE_SPAN_KM : SMALL_SPAN_KM, size.current);
      else if (view.current) view.current = clampView({ ...view.current, scale: Math.max(view.current.scale, worldView(size.current).scale) }, size.current);
      fitted = true;
      redraw.current = true;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [expanded, home, showCountryView, event]);

  // Zeichnen: Grundkarte nur bei geändertem Ausschnitt, Flugzeuge laufend
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    const base = document.createElement('canvas');
    const baseCtx = base.getContext('2d')!;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let baseKey = '';
    let baseParts: unknown[] = [];
    let last = 0;
    let raf = 0;
    let told: { view: View; size: Size } | null = null;
    let toldAt = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const cur = live.current;
      if (cur.hidden) return;
      if (view.current && (view.current !== told?.view || size.current !== told.size) && t - toldAt >= (cur.followed ? FOCUS_FOLLOW_MS : FOCUS_MS)) {
        told = { view: view.current, size: size.current };
        toldAt = t;
        setFocus(told);
      }
      if (!redraw.current && t - last < (cur.expanded && !reduced.matches ? 50 : 1000)) return;
      let v = view.current;
      const { w, h } = size.current;
      if (!v || !cur.map || !w || !h) return;
      redraw.current = false;
      last = t;
      const dpr = Math.min(window.devicePixelRatio || 1, 2) * unit.current;
      const [pw, ph] = [Math.round(w * dpr), Math.round(h * dpr)];
      const now = Date.now();
      const at = cur.followed ? tracks.current.where(cur.followed, now) : null;
      if (at) {
        const target = { x: worldX(at.lon), y: worldY(at.lat) + ((0.5 - followHeight()) * h) / v.scale };
        const next = follower.current.step(v, target, t, reduced.matches);
        v = view.current = next.view;
        redraw.current = next.moving;
      }
      // Minute im Schlüssel: Angekündigte Warnungen werden gültig, abgelaufene verschwinden
      const key = [v.x, v.y, v.scale, pw, ph, cur.expanded, document.fonts.status, Math.floor(now / 60_000)].join();
      const parts = [cur.map, cur.world, cur.layers, cur.hazards, cur.radarImage, cur.selected];
      if (key !== baseKey || parts.some((p, i) => p !== baseParts[i])) {
        baseKey = key;
        baseParts = parts;
        for (const c of [canvas, base]) if (c.width !== pw || c.height !== ph) [c.width, c.height] = [pw, ph];
        baseCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawBase(baseCtx, cur.map, cur.expanded ? cur.world : null, v, size.current, home, !cur.expanded, cur.layers, () => {
          if (cur.radarImage && cur.radarBounds) drawRadar(baseCtx, cur.radarImage, cur.radarBounds, v, size.current, !cur.expanded);
          if (!cur.layers.warnings || !cur.hazards) return;
          drawWarnings(baseCtx, cur.hazards.warnings.items, v, size.current, now, cur.selected);
        });
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, pw, ph);
      ctx.drawImage(base, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // In der Übersicht steht nur der Umriss Deutschlands
      if (cur.expanded && isOverview(v)) return;
      drawHome(ctx, home, v, size.current);
      if (cur.net.length) drawNet(ctx, cur.net, v, size.current, cur.selected);
      // Im kleinen Feld wäre dafür kein Platz
      if (cur.expanded && cur.layers.warnings && cur.hazards) drawWarningMarks(ctx, cur.hazards.warnings.items, v, size.current, now, cur.selected);
      if (cur.layers.nina && cur.hazards) drawCivil(ctx, cur.hazards.nina.items, v, size.current, !cur.expanded, cur.selected);
      if (cur.hazards) drawPoints(ctx, cur.hazards, cur.layers, v, size.current, !cur.expanded, cur.selected);
      if (cur.layers.flights) tracks.current.draw(ctx, v, size.current, now, cur.selected, !cur.expanded);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [home]);

  // Groß: Der Rest des Stadtfensters liegt darunter und ist nicht bedienbar
  const wasExpanded = useRef(false);
  useEffect(() => {
    if (!expanded) {
      if (wasExpanded.current) {
        openRef.current?.focus();
        acknowledge.current();
      }
      wasExpanded.current = false;
      return;
    }
    wasExpanded.current = true;
    if (show) return;
    const root = rootRef.current!;
    const others = [...(root.parentElement?.children ?? [])].filter((el) => el !== root);
    others.forEach((el) => el.setAttribute('inert', ''));
    closeRef.current?.focus({ preventScroll: true });
    root.scrollIntoView({ block: 'nearest' });
    return () => others.forEach((el) => el.removeAttribute('inert'));
  }, [expanded]);

  const change = useCallback((next: (v: View) => View) => {
    if (view.current) view.current = next(view.current);
    redraw.current = true;
  }, []);
  /** Beim Folgen bleibt das Flugzeug beim Zoomen stehen, sonst der Punkt unter dem Zeiger. */
  const zoomTo = useCallback(
    (v: View, factor: number, px: number, py: number) => {
      const { w, h } = size.current;
      return live.current.followed ? zoomAt(v, factor, w / 2, h * followHeight(), size.current) : clampView(zoomAt(v, factor, px, py, size.current), size.current);
    },
    [],
  );
  const zoom = (factor: number) => change((v) => zoomTo(v, factor, size.current.w / 2, size.current.h / 2));
  const drag = (dx: number, dy: number) => {
    setFollowId(null);
    change((v) => pan(v, dx, dy, size.current));
  };
  const reset = () => {
    setFollowId(null);
    change(() => viewAround(home, LARGE_SPAN_KM, size.current));
  };
  /** Notfälle können außerhalb des Ausschnitts liegen: einmal hinspringen, ohne zu folgen. */
  const showAlert = (id: string) => {
    setSelected(id);
    setFollowId(null);
    const at = tracks.current.where(id, Date.now());
    if (at) change((v) => clampView({ ...v, x: worldX(at.lon), y: worldY(at.lat) + ((0.5 - followHeight()) * size.current.h) / v.scale }, size.current));
  };
  const showWorld = () => {
    setFollowId(null);
    change(() => worldView(size.current));
  };
  const showCountry = () => {
    setFollowId(null);
    change(() => countryView(size.current));
  };

  // Mausrad braucht einen nicht-passiven Listener, sonst scrollt die Seite mit
  useEffect(() => {
    if (!expanded) return;
    const canvas = canvasRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const lines = e.deltaMode === 1 ? 30 : 1;
      change((v) => zoomTo(v, Math.exp(-e.deltaY * lines * 0.0015), e.clientX - r.left, e.clientY - r.top));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [expanded, change, zoomTo]);

  const points = useMemo(() => hazardPoints(hazards, layers), [hazards, layers]);
  const civil = layers.nina ? hazards?.nina.items ?? [] : [];
  const civilChosen = civil.find((w) => w.id === selected) ?? null;
  const weatherChosen = (layers.warnings && hazards?.warnings.items.find((w) => w.id === selected)) || null;
  /** Zuletzt angeklickte Stelle, für „Hier auch gemeldet“. */
  const [clicked, setClicked] = useState<LatLon | null>(null);
  const point = points.find((p) => p.item.id === selected) ?? null;
  const netPoint = net.find((p) => p.item.id === selected) ?? null;

  // Ziehen mit einem, Zoomen mit zwei Fingern; ohne Bewegung ist es ein Klick
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const travelled = useRef(0);
  function onPointerDown(e: PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!pointers.current.size) travelled.current = 0;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  function onPointerMove(e: PointerEvent<HTMLCanvasElement>) {
    const p = pointers.current.get(e.pointerId);
    if (!p) return;
    const [dx, dy] = [e.clientX - p.x, e.clientY - p.y];
    travelled.current += Math.abs(dx) + Math.abs(dy);
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const before = Math.hypot(p.x - other.x, p.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      const r = e.currentTarget.getBoundingClientRect();
      const [mx, my] = [(e.clientX + other.x) / 2 - r.left, (e.clientY + other.y) / 2 - r.top];
      if (before > 10) change((v) => zoomTo(live.current.followed ? v : pan(v, dx / 2, dy / 2, size.current), after / before, mx, my));
    } else if (travelled.current > 4) {
      drag(dx, dy);
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  function onPointerUp(e: PointerEvent<HTMLCanvasElement>) {
    if (!pointers.current.delete(e.pointerId) || e.type !== 'pointerup') return;
    if (travelled.current > 4 || !view.current || isOverview(view.current)) return;
    const r = e.currentTarget.getBoundingClientRect();
    const [px, py] = [e.clientX - r.left, e.clientY - r.top];
    const reach = e.pointerType === 'touch' ? 28 : 18;
    const flight = layers.flights ? tracks.current.hit(px, py, view.current, size.current, Date.now(), reach) : null;
    if (flight) return setSelected(flight);
    setClicked({ lat: latOf(view.current.y + (py - size.current.h / 2) / view.current.scale), lon: (view.current.x + (px - size.current.w / 2) / view.current.scale) * 360 - 180 });
    setSelected(
      hitPoint([...points, ...netVisible(net, view.current)], px, py, view.current, size.current, reach) ??
        hitCivil(civil, px, py, view.current, size.current, reach) ??
        (layers.warnings && hazards ? hitWarning(hazards.warnings.items, null, px, py, view.current, size.current, Date.now()) : null),
    );
  }

  const overview = expanded && focus !== null && isOverview(focus.view);
  const board = expanded && boardOpen && !overview && focus !== null;
  // Die Bedienelemente der Karte verschwinden mit dem Öffnen, der Umschalter bleibt
  useEffect(() => {
    if (expanded) boardRef.current?.focus({ preventScroll: true });
  }, [board]);

  // Am Dokument, weil der Fokus nach „Auswahl aufheben“ auf <body> fällt; andere Bereiche behalten ihre Tasten
  const onKeyDown = useRef<(e: KeyboardEvent) => void>(() => {});
  onKeyDown.current = (e) => {
    if (e.target !== document.body && !rootRef.current?.contains(e.target as Node)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Die Karte ist verdeckt: Pfeiltasten scrollen die Übersicht
    if (board) {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      return setBoardOpen(false);
    }
    // Zeitleiste des Radars behält ihre Pfeiltasten
    if (e.target instanceof HTMLInputElement && e.key !== 'Escape') return;
    const step = 80;
    const actions: Record<string, () => void> = {
      Escape: () => onExpandedChange(false),
      '+': () => zoom(1.5),
      '-': () => zoom(1 / 1.5),
      '0': reset,
      ArrowLeft: () => drag(step, 0),
      ArrowRight: () => drag(-step, 0),
      ArrowUp: () => drag(0, step),
      ArrowDown: () => drag(0, -step),
    };
    if (!actions[e.key]) return;
    e.preventDefault();
    actions[e.key]();
  };
  useEffect(() => {
    if (!expanded || show) return;
    const listener = (e: KeyboardEvent) => onKeyDown.current(e);
    document.addEventListener('keydown', listener);
    return () => document.removeEventListener('keydown', listener);
  }, [expanded]);

  const centre = useMemo(() => focus && centreOf(focus.view), [focus]);
  const box = useMemo(() => focus && visibleBox(focus.view, focus.size), [focus]);
  const flying = useMemo(() => {
    const now = Date.now();
    return (data?.aircraft ?? []).map((a) => ({ a, ...moved(a, now) }));
  }, [data]);
  const list = useMemo(() => (centre && box ? nearestIn(flying, centre, box).map(({ item, km }) => ({ a: item.a, km })) : []), [flying, centre, box]);
  const reported = layers.flights ? flying.find((x) => x.a.id === selected) ?? null : null;
  // Fehlt das ausgewählte Flugzeug in den Daten, bleiben die letzten Angaben stehen, solange die Karte es noch zeigt
  const lost = layers.flights && data && selected && !reported ? tracks.current.get(selected, Date.now()) : null;
  const chosen = reported ?? (lost && { a: lost.a, ...lost.pos });
  const lostId = lost?.a.id ?? null;
  useEffect(() => {
    if (!lostId) return;
    const timer = window.setTimeout(() => setSelected((id) => (id === lostId ? null : id)), tracks.current.get(lostId, Date.now())?.left ?? 0);
    return () => window.clearTimeout(timer);
  }, [lostId]);
  // Notfälle sind selten und wichtig: aus ganz Deutschland, nicht nur aus dem Ausschnitt
  const alerts = layers.flights ? flying.filter((x) => x.a.emergency) : [];
  /** Wetterdienst und NINA warnen nur für Deutschland; im Ausland wäre „Keine Warnung“ falsch. */
  const inGermany = useMemo(() => !map || !box || touches({ areas: map.germanyAreas }, box), [map, box]);
  const weatherHere = useMemo(
    () => (expanded && layers.warnings && centre && box ? inViewFrom(hazards?.warnings.items ?? [], centre, box, weatherKey) : []),
    [expanded, layers.warnings, hazards, centre, box],
  );
  const civilHere = useMemo(
    () => (expanded && layers.nina && centre && box ? inViewFrom(hazards?.nina.items ?? [], centre, box, (w) => `${w.title}|${w.level}`) : []),
    [expanded, layers.nina, hazards, centre, box],
  );
  const flightProblem = !layers.flights ? null : data?.stale ? `Veraltet · ${data.staleReason}` : error;
  // Unser Server antwortet nicht: Die angezeigten Warnungen können überholt sein
  const hazardProblem = hazardError && (layers.warnings || layers.nina) ? `Warnungen nicht aktuell · ${hazardError}` : null;
  const problem = mapError ? 'Karte konnte nicht geladen werden' : hazardProblem ?? flightProblem ?? (expanded && worldError ? 'Weltkarte konnte nicht geladen werden' : null);
  const local = useMemo(() => (layers.warnings ? warningsAt(hazards, home) : []), [hazards, home, layers.warnings]);
  const civilLocal = useMemo(() => (layers.nina ? civilNear(hazards, home) : []), [hazards, home, layers.nina]);
  // Titelzeile: alles, was hier gilt, aus der Umgebung nur Gefahr. DWD-Stufe 1 kommt fast täglich vor und steht nur in der großen Karte
  const headlines = [
    ...civilLocal.filter((x) => x.km === 0 || x.w.level >= 3).map(({ w }) => ({ title: w.title, fresh: isNew(seen, 'nina', civilKey(w)) })),
    ...trouble.messages.map((title) => ({ title, fresh: false })),
    ...local.filter((w) => w.level >= 2).map((w) => ({ title: w.event, fresh: isNew(seen, 'dwd', weatherKey(w)) })),
  ];
  const headline = headlines.find((h) => h.fresh) ?? headlines[0] ?? null;

  // „Neu“ bleibt, bis die große Karte nach dem Ansehen geschlossen wird
  useEffect(() => {
    if (!hazards) return;
    const ok = (s: HazardSource<unknown>) => s.fetchedAt !== null && !s.error;
    setSeen((s) =>
      updateSeen(s, {
        dwd: ok(hazards.warnings) ? warningsAt(hazards, home).map(weatherKey) : null,
        nina: ok(hazards.nina) ? civilNear(hazards, home).map((x) => civilKey(x.w)) : null,
      }),
    );
  }, [hazards, home]);
  useEffect(() => {
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
    } catch {
      /* gilt dann nur bis zum Neuladen */
    }
  }, [seen]);
  const acknowledge = useRef(() => {});
  acknowledge.current = () => setSeen((s) => markSeen(s, { dwd: local.map(weatherKey), nina: civilLocal.map((x) => civilKey(x.w)) }));
  const fresh = new Set([
    ...local.filter((w) => isNew(seen, 'dwd', weatherKey(w))).map((w) => w.id),
    ...civilLocal.filter((x) => isNew(seen, 'nina', civilKey(x.w))).map((x) => x.w.id),
  ]);
  // Präsentation: Ereignisse melden, auch während eine andere Folie läuft
  const events: MapEvent[] = show
    ? [
        ...alerts.map(({ a }) => ({ key: `flug|${a.id}`, id: a.id, title: `${aircraftName(a)}: ${EMERGENCY_LABEL[a.emergency!]}` })),
        ...civilLocal.filter((x) => (x.km === 0 || x.w.level >= 3) && isNew(seen, 'nina', civilKey(x.w))).map(({ w }) => ({ key: `nina|${civilKey(w)}`, id: w.id, title: w.title })),
        ...local.filter((w) => w.level >= 2 && isNew(seen, 'dwd', weatherKey(w))).map((w) => ({ key: `dwd|${weatherKey(w)}`, id: w.id, title: w.event })),
      ]
    : [];
  const onEvents = useRef(show?.onEvents);
  onEvents.current = show?.onEvents;
  const eventList = JSON.stringify(events);
  useEffect(() => {
    onEvents.current?.(JSON.parse(eventList) as MapEvent[]);
    // Mit jedem Datenstand, damit ein andauerndes Ereignis bekannt bleibt
  }, [eventList, data, hazards]);
  // Der DWD vergibt beim Verlängern neue Kennungen; der Schlüssel bleibt
  const eventId = event && (events.find((e) => e.key === event.key)?.id ?? event.id);
  useEffect(() => {
    if (!show) return;
    if (eventId) showAlert(eventId);
    else setSelected(null);
  }, [eventId]);
  // Gezeigt ist gesehen: nach dem Ereignis und nach jeder Kartenfolie
  useEffect(() => {
    if (!showing) return;
    return () => acknowledge.current();
  }, [showing, event]);

  const shown = data ? (overview ? `${count(data.aircraft.length)} Flüge` : expanded ? `${count(list.length)} von ${count(data.aircraft.length)} Flügen` : `${count(list.length)} Flüge`) : flightProblem ? '–' : 'lädt …';
  /** Anzahl, Stand bzw. Störung je Ebene für die Schalter. */
  const layerInfo = (id: LayerId): { text: string; failed: boolean; at: string | null } | null => {
    if (id === 'flights') return { text: data ? count(data.aircraft.length) : flightProblem ? 'Fehler' : '…', failed: Boolean(flightProblem), at: data?.fetchedAt ?? null };
    if (id === 'radar') {
      const failed = Boolean(radarError ?? radar?.error);
      return { text: failed ? 'Fehler' : radar ? '' : '…', failed, at: radar?.reference ?? null };
    }
    if (id === 'internet') {
      const failed = Boolean(internetError ?? internet?.probes.error ?? internet?.region.error);
      return { text: failed ? 'Fehler' : internet ? (trouble.messages.length ? 'gestört' : 'ok') : '…', failed, at: internet?.probes.fetchedAt ?? null };
    }
    if (id === 'exchanges') return { text: sites ? count(sites.exchanges.length + sites.dataCenters.length) : sitesError ? 'Fehler' : '…', failed: sitesError, at: null };
    if (id !== 'warnings' && id !== 'nina' && id !== 'quakes' && id !== 'radiation') return null;
    const src: HazardSource<unknown> | undefined = hazards?.[id];
    const reason = hazardError ?? src?.error;
    return { text: src?.fetchedAt ? count(src.items.length) : reason ? 'Fehler' : '…', failed: Boolean(reason), at: src?.fetchedAt ?? null };
  };

  return (
    <section
      ref={rootRef}
      className={expanded ? 'lmap' : 'lmap spanel'}
      data-panel={panel.id}
      data-expanded={expanded}
      data-show={show ? '' : undefined}
      data-radar={radarFrame ? (radarBarOpen ? 'open' : 'closed') : undefined}
      data-open={expanded || panel.open}
      aria-labelledby="lmap-title"
    >
      {expanded ? (
        <header className="lmap-head">
          <h2 id="lmap-title" className="spanel-title">
            Lagekarte
          </h2>
          {layers.flights && data ? (
            <p className="lmap-count">
              {shown}
              <span className="lmap-dim">{overview ? '' : ' im Bild'} · Stand {formatTime(data.fetchedAt)}</span>
            </p>
          ) : null}
          {overview || show ? null : (
            <button ref={boardRef} type="button" className="lmap-btn lmap-board-toggle" aria-expanded={board} onClick={() => setBoardOpen(!board)}>
              {board ? 'Zur Karte' : 'Alle Angaben'}
            </button>
          )}
          {show ? null : (
            <button ref={closeRef} type="button" className="lmap-btn lmap-close" onClick={() => onExpandedChange(false)}>
              Schließen
            </button>
          )}
        </header>
      ) : (
        <PanelHead
          id="lmap-title"
          title="Lagekarte"
          name="Lagekarte"
          panel={panel}
          meta={
            headline ? (
              <>
                {headline.fresh ? <NewBadge /> : null}
                {headline.fresh && panel.open ? null : <span className="spanel-warn" title={headline.title}>{headline.title}</span>}
              </>
            ) : layers.flights ? (
              shown
            ) : null
          }
          actions={
            <button ref={openRef} type="button" className="spanel-action" aria-label="Lagekarte groß öffnen" title="Groß öffnen" onClick={() => onExpandedChange(true)}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" fill="none" stroke="currentColor" strokeWidth="1.6" />
              </svg>
            </button>
          }
        />
      )}
      <div className="lmap-stage" inert={!expanded && !panel.open}>
        <canvas
          ref={canvasRef}
          className="lmap-canvas"
          aria-hidden="true"
          {...(expanded ? { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } : { onClick: () => onExpandedChange(true) })}
        />
        {problem ? (
          <p className="lmap-problem" role="status">
            <WarningIcon /> {problem}
          </p>
        ) : null}
        {/* In der Titelzeile ist neben „Neu“ und für Internet-Störungen zu wenig Platz */}
        {!expanded && headline && (headline.fresh || trouble.messages.includes(headline.title)) ? <p className="lmap-problem">{headline.title}</p> : null}
        {expanded ? null : <p className="lmap-credit">© OpenStreetMap · {data?.source ?? 'adsb.fi'} · DWD · BBK</p>}
      </div>

      {board && centre && box ? (
        <MapBoard
          centre={centre}
          box={box}
          layers={layers}
          hazards={hazards}
          hazardError={hazardError}
          covered={inGermany}
          fresh={fresh}
          flights={data ? list : null}
          flightsAt={data?.fetchedAt ?? null}
          flightProblem={flightProblem}
          alerts={alerts.map((x) => x.a)}
          internet={layers.internet ? trouble.messages : null}
          internetProblem={internetError ?? internet?.probes.error ?? internet?.region.error ?? null}
          internetAt={internet?.probes.fetchedAt ?? null}
          onShow={(id) => {
            setSelected(id);
            setBoardOpen(false);
          }}
          onShowAlert={(id) => {
            showAlert(id);
            setBoardOpen(false);
          }}
        />
      ) : null}
      {expanded && !board ? (
        <>
          {show ? null : (
            <div className="lmap-left">
              <div className="lmap-zoom" role="group" aria-label="Ausschnitt und Ebenen">
                <button type="button" className="lmap-btn" aria-label="Vergrößern" onClick={() => zoom(1.5)}>
                  +
                </button>
                <button type="button" className="lmap-btn" aria-label="Verkleinern" onClick={() => zoom(1 / 1.5)}>
                  −
                </button>
                <button type="button" className="lmap-btn" aria-label="Auf Zuhause zentrieren" title="Auf Zuhause zentrieren" onClick={reset}>
                  ⌖
                </button>
                <button type="button" className="lmap-btn lmap-btn--text" aria-label="Ganz Deutschland zeigen" title="Ganz Deutschland zeigen" onClick={showCountry}>
                  DE
                </button>
                <button type="button" className="lmap-btn" aria-label="Ganze Welt zeigen" title="Ganze Welt zeigen" onClick={showWorld}>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M8 2a6 6 0 1 0 0 12A6 6 0 1 0 8 2M2 8h12M8 2c-3.4 3.4-3.4 8.6 0 12M8 2c3.4 3.4 3.4 8.6 0 12" fill="none" stroke="currentColor" strokeWidth="1.2" />
                  </svg>
                </button>
                <details className="lmap-layers">
                  <summary className="lmap-btn" aria-label="Ebenen" title="Ebenen">
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M8 2 14 5.2 8 8.4 2 5.2ZM2 8.1l6 3.2 6-3.2M2 11l6 3.2 6-3.2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
                    </svg>
                  </summary>
                  <div className="lmap-box lmap-layers-panel">
                    {(['live', 'base'] as const).map((group) => (
                      <ul key={group} className="lmap-list">
                        {LAYERS.filter((l) => l.group === group).map((l) => {
                          const info = layerInfo(l.id);
                          return (
                            <li key={l.id}>
                              <button type="button" role="switch" aria-checked={layers[l.id]} className="lmap-layer" onClick={() => toggleLayer(l.id)}>
                                <span className="lmap-switch" aria-hidden="true" />
                                <span>
                                  {l.label}
                                  {l.source ? (
                                    <span className="lmap-dim lmap-src">
                                      {l.source}
                                      {info?.at && layers[l.id] ? ` · Stand ${formatTime(info.at)}` : ''}
                                    </span>
                                  ) : null}
                                </span>
                                {info && layers[l.id] ? <span className={info.failed ? 'spanel-warn' : 'lmap-dim'}>{info.text}</span> : null}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ))}
                  </div>
                </details>
              </div>
            </div>
          )}
          <div className="lmap-box lmap-side">
            {alerts.length ? (
              <p className="lmap-alert" role="alert">
                {alerts.map(({ a }) => (
                  <button key={a.id} type="button" className="lmap-alert-btn" onClick={() => showAlert(a.id)}>
                    {aircraftName(a)}: {EMERGENCY_LABEL[a.emergency!]}
                  </button>
                ))}
              </p>
            ) : null}
            {chosen ? <Details a={chosen.a} lost={lostId !== null} km={distanceKm(home, chosen)} followed={followed !== null} onFollow={() => setFollowId(chosen.a.id)} onClose={() => setSelected(null)} /> : null}
            {point ? <PointDetails home={home} point={point} onClose={() => setSelected(null)} /> : null}
            {netPoint ? <NetDetails home={home} point={netPoint} onClose={() => setSelected(null)} /> : null}
            {weatherChosen ? (
              <WeatherDetails
                w={weatherChosen}
                // Aus der Liste gewählt: Die zuletzt angeklickte Stelle hat damit nichts zu tun
                others={clicked && covers(weatherChosen, clicked) ? warningsAt(hazards, clicked).filter((w) => w.id !== weatherChosen.id) : []}
                onSelect={setSelected}
                onClose={() => setSelected(null)}
              />
            ) : null}
            {civilChosen ? <CivilDetails w={civilChosen} onClose={() => setSelected(null)} /> : null}
            {overview ? <p className="lmap-dim">Näher heranzoomen, um Flugzeuge und Warnungen zu sehen.</p> : null}
            {!overview && (layers.warnings || layers.nina) ? (
              <WarningsInView hazards={hazards} error={hazardError} layers={layers} weather={weatherHere} civil={civilHere} covered={inGermany} fresh={fresh} selected={selected} onSelect={setSelected} onMore={() => setBoardOpen(true)} />
            ) : null}
            {trouble.messages.length && box && inBox(home, box) ? (
              <div className="lmap-net" role="status">
                <h3 className="lmap-sub">Internet</h3>
                {trouble.messages.map((m) => (
                  <p key={m} className="spanel-warn">
                    {m}
                  </p>
                ))}
              </div>
            ) : null}
            {layers.exchanges ? (
              <p className="lmap-dim lmap-net-key">
                <span className="lmap-key lmap-key--box" style={{ borderColor: NET_COLOR.dataCenter }} /> Rechenzentrum
                <span className="lmap-key lmap-key--box" style={{ borderColor: NET_COLOR.exchange, background: NET_COLOR.exchange }} /> Vermittlung
              </p>
            ) : null}
            {layers.flights && data && !overview ? (
              <div className="lmap-near">
                <h3 className="lmap-sub">Nächste zur Kartenmitte</h3>
                {list.length ? null : <p className="lmap-dim">Keine Flugzeuge im Ausschnitt</p>}
                <ol className="lmap-list">
                  {list.slice(0, LIST_LENGTH).map(({ a, km }) => (
                    <li key={a.id}>
                      <button type="button" className="lmap-row" aria-pressed={a.id === selected} onClick={() => setSelected(a.id === selected ? null : a.id)}>
                        <span className="lmap-row-name">
                          <KindIcon kind={a.kind} helicopter={a.helicopter} title /> {aircraftName(a)}
                        </span>
                        <span className="lmap-dim">{a.type ?? ''}</span>
                        <span className="lmap-row-km">{km.toFixed(0)} km</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </div>
          {radar && radarFrame ? (
            <RadarBar
              frames={radar.frames}
              index={radarIndex}
              playing={radarPlaying}
              open={radarBarOpen}
              note={
                radarError ?? radar.error
                  ? { text: radarError ?? radar.error!, failed: true }
                  : radarImages.state(radarFrame.id) === 'failed'
                    ? { text: 'Bild fehlt', failed: true }
                    : radarImages.ready(radarFrame.id)
                      ? null
                      : { text: 'lädt …', failed: false }
              }
              onIndex={(i) => {
                setRadarPlaying(false);
                setRadarMinutes(radar.frames[i].minutes);
              }}
              onPlay={setRadarPlaying}
              onOpen={toggleRadarBar}
            />
          ) : null}
          {layers.flights ? (
            <ul className="lmap-legend" aria-label="Zeichenerklärung: Flughöhe und Art">
              {(Object.keys(BAND_LABEL) as AltitudeBand[]).map((b) => (
                <li key={b}>
                  <span className="lmap-key" style={{ background: BAND_COLOR[b] }} /> {BAND_LABEL[b]}
                </li>
              ))}
              {KINDS.map((k) => (
                <li key={k}>
                  <KindIcon kind={k} /> {KIND_LABEL[k]}
                </li>
              ))}
              <li>
                <svg className="lmap-kind" viewBox="0 0 12 12" aria-hidden>
                  <path d={HELICOPTER_ICON} fill={KIND_COLOR.civil} />
                </svg>{' '}
                Hubschrauber
              </li>
            </ul>
          ) : null}
          <p className="lmap-credit">
            Flugdaten{' '}
            <a href="https://adsb.fi" target="_blank" rel="noopener noreferrer">
              adsb.fi
            </a>
            , Reserve{' '}
            <a href="https://adsb.lol" target="_blank" rel="noopener noreferrer">
              adsb.lol
            </a>
            ,{' '}
            <a href="https://github.com/sdr-enthusiasts/plane-alert-db" target="_blank" rel="noopener noreferrer">
              plane-alert-db
            </a>{' '}
            (ODbL) · DWD · BBK (NINA) · EMSC · BfS · RIPE Atlas · IODA (Georgia Tech) · Karte{' '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
              © OpenStreetMap-Mitwirkende
            </a>
            , Küsten und Welt Natural Earth
          </p>
        </>
      ) : null}
    </section>
  );
}

/** Liste kürzen; was fehlt, steht als Zahl darunter. */
const MoreInView = ({ n, onClick }: { n: number; onClick: () => void }) =>
  n > 0 ? (
    <button type="button" className="lmap-more" onClick={onClick}>
      und {count(n)} weitere im Ausschnitt
    </button>
  ) : null;
/** Was in der Kartenmitte gilt, steht immer da, aus der Umgebung nur das Wichtigste. */
const shortened = <T,>(list: InView<T>[]) => list.slice(0, Math.max(WARNINGS_LENGTH, list.filter((x) => !x.km).length));

interface WarningsInViewProps {
  hazards: HazardsPayload | null;
  error: string | null;
  layers: Layers;
  weather: InView<WeatherWarning>[];
  civil: InView<CivilWarning>[];
  /** Ein Teil Deutschlands ist im Bild. */
  covered: boolean;
  /** Kennungen, die seit dem letzten Ansehen neu sind (nur zu Hause). */
  fresh: Set<string>;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Übersicht mit allen Angaben öffnen. */
  onMore: () => void;
}

/** Warnungen im sichtbaren Ausschnitt. „Keine“ nur, wenn die Quelle wirklich geantwortet hat und dort zuständig ist. */
function WarningsInView({ hazards, error, layers, weather, civil, covered, fresh, selected, onSelect, onMore }: WarningsInViewProps) {
  if (!covered) return <p className="lmap-dim">Hier gibt es keine Warnungen: Die Quellen decken nur Deutschland ab.</p>;
  return (
    <div className="lmap-warnings">
      <h3 className="lmap-sub">Warnungen im Ausschnitt</h3>
      <ul className="lmap-list">
        {shortened(civil).map(({ w, km, more }) => (
          <li key={w.id} className="lmap-warning" style={{ borderColor: CIVIL_COLOR[w.level] }}>
            <button type="button" className="lmap-warning-btn" aria-pressed={w.id === selected} onClick={() => onSelect(w.id === selected ? null : w.id)}>
              <WarningSymbol kind={civilKind(w.title)} color={CIVIL_COLOR[w.level]} active /> {fresh.has(w.id) ? <NewBadge /> : null} <strong>{w.title}</strong>
              <br />
              <span className="lmap-dim">
                NINA · {CIVIL_LABEL[w.level]}
                {away(km)}
                {more ? ` · ${count(more)} weitere` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <MoreInView n={civil.length - shortened(civil).length} onClick={onMore} />
      <ul className="lmap-list">
        {shortened(weather).map(({ w, km, more }) => (
          <li key={w.id} className="lmap-warning" style={{ borderColor: WARNING_COLOR[w.level] }} title={w.description}>
            <button type="button" className="lmap-warning-btn" aria-pressed={w.id === selected} onClick={() => onSelect(w.id === selected ? null : w.id)}>
              <WarningSymbol kind={weatherKind(w.event)} color={WARNING_COLOR[w.level]} active={Date.parse(w.onset) <= Date.now()} /> {fresh.has(w.id) ? <NewBadge /> : null} <strong>{w.event}</strong>{' '}
              <span className="lmap-dim">
                {WARNING_LABEL[w.level]}
                {away(km)}
              </span>
              <br />
              {period(w.onset, w.expires)}
              {more ? <span className="lmap-dim"> · {count(more)} weitere</span> : null}
            </button>
          </li>
        ))}
      </ul>
      <MoreInView n={weather.length - shortened(weather).length} onClick={onMore} />
      {/* Erreicht der Browser unseren Server nicht, ist auch „Keine Warnung“ nicht mehr sicher */}
      {error ? <p className="spanel-warn">{error}</p> : null}
      {layers.nina && !error ? <SourceStatus source={hazards?.nina} empty={!civil.length} none="Keine NINA-Warnung" /> : null}
      {layers.warnings && !error ? <SourceStatus source={hazards?.warnings} empty={!weather.length} none="Keine Unwetterwarnung" /> : null}
    </div>
  );
}

function WeatherDetails({ w, others, onSelect, onClose }: { w: WeatherWarning; others: WeatherWarning[]; onSelect: (id: string) => void; onClose: () => void }) {
  return (
    <div className="lmap-detail">
      <button type="button" className="lmap-btn lmap-detail-close" aria-label="Auswahl aufheben" onClick={onClose}>
        ×
      </button>
      <h3 className="lmap-detail-name lmap-detail-name--text">{w.event}</h3>
      <p>
        <strong style={{ color: WARNING_COLOR[w.level] }}>{WARNING_LABEL[w.level]}</strong> <span className="lmap-dim">{period(w.onset, w.expires)}</span>
      </p>
      <p className="lmap-dim">Deutscher Wetterdienst · {Date.parse(w.onset) <= Date.now() ? 'gilt jetzt' : 'angekündigt'}</p>
      {w.description ? (
        <>
          <h4 className="lmap-sub">Meldung</h4>
          <p className="lmap-text">{w.description}</p>
        </>
      ) : null}
      {others.length ? (
        <>
          <h4 className="lmap-sub">Hier auch gemeldet</h4>
          <ul className="lmap-list">
            {others.map((o) => (
              <li key={o.id} className="lmap-warning" style={{ borderColor: WARNING_COLOR[o.level] }}>
                <button type="button" className="lmap-warning-btn" onClick={() => onSelect(o.id)}>
                  <WarningSymbol kind={weatherKind(o.event)} color={WARNING_COLOR[o.level]} active={Date.parse(o.onset) <= Date.now()} /> <strong>{o.event}</strong>
                  <br />
                  <span className="lmap-dim">{period(o.onset, o.expires)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function CivilDetails({ w, onClose }: { w: CivilWarning; onClose: () => void }) {
  return (
    <div className="lmap-detail">
      <button type="button" className="lmap-btn lmap-detail-close" aria-label="Auswahl aufheben" onClick={onClose}>
        ×
      </button>
      <h3 className="lmap-detail-name lmap-detail-name--text">{w.title}</h3>
      <p>
        <strong style={{ color: CIVIL_COLOR[w.level] }}>{CIVIL_LABEL[w.level]}</strong> <span className="lmap-dim">{period(w.onset, w.expires)}</span>
      </p>
      <p className="lmap-dim">{w.sender}</p>
      {w.instruction ? (
        <>
          <h4 className="lmap-sub">Was tun</h4>
          <p className="lmap-text">{w.instruction}</p>
        </>
      ) : null}
      {w.description ? (
        <>
          <h4 className="lmap-sub">Meldung</h4>
          <p className="lmap-text">{w.description}</p>
        </>
      ) : null}
      {w.web ? (
        <a className="lmap-link" href={w.web} target="_blank" rel="noopener noreferrer">
          Mehr beim Absender
        </a>
      ) : null}
    </div>
  );
}

function PointDetails({ home, point, onClose }: { home: LatLon; point: HazardPoint; onClose: () => void }) {
  const { kind, item } = point;
  const rows: [string, string][] =
    kind === 'quake'
      ? [
          ['Zeit', `${span.format(new Date(item.at))} (${relativeAge(item.at, Date.now())})`],
          ['Tiefe', item.depthKm === null ? '–' : `${count(Math.round(item.depthKm))} km`],
        ]
      : [
          ['Messwert', dose(item.value)],
          ['Einordnung', item.value > RADIATION_USUAL_MAX ? 'über dem üblichen Bereich' : 'üblicher Bereich'],
          ['Stand', `${formatTime(item.at)} Uhr`],
        ];
  return (
    <div className="lmap-detail">
      <button type="button" className="lmap-btn lmap-detail-close" aria-label="Auswahl aufheben" onClick={onClose}>
        ×
      </button>
      <h3 className="lmap-detail-name">{kind === 'quake' ? `Beben ${mag(item.magnitude)}` : item.name}</h3>
      <dl>
        {[...rows, ['Bis Zuhause', `${distanceKm(home, item).toFixed(0)} km`]].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function NetDetails({ home, point, onClose }: { home: LatLon; point: NetPoint; onClose: () => void }) {
  const { kind, item } = point;
  const title = kind === 'probe' ? networkName(item) : (item.name ?? item.operator ?? (kind === 'dataCenter' ? 'Rechenzentrum' : 'Vermittlungsstelle'));
  const label = kind === 'probe' ? (item.anchor ? 'Messpunkt, fest betrieben' : 'Messpunkt') : kind === 'dataCenter' ? 'Rechenzentrum' : 'Vermittlungsstelle';
  const rows: [string, string][] =
    kind === 'probe'
      ? [
          ['Status', item.connected ? 'verbunden' : 'ausgefallen'],
          ['Seit', relativeAge(item.since, Date.now())],
          ...(item.asn === null ? [] : [['Netz', `AS${item.asn}`] as [string, string]]),
        ]
      : [
          ...(item.operator && item.operator !== title ? [['Betreiber', item.operator] as [string, string]] : []),
          ...(item.address ? [['Adresse', item.address] as [string, string]] : []),
        ];
  return (
    <div className="lmap-detail">
      <button type="button" className="lmap-btn lmap-detail-close" aria-label="Auswahl aufheben" onClick={onClose}>
        ×
      </button>
      <h3 className="lmap-detail-name lmap-detail-name--text">{title}</h3>
      <p className="lmap-dim">{label}{kind === 'probe' ? ' · Standort auf etwa 1 km genau' : ''}</p>
      <dl>
        {[...rows, ['Bis Zuhause', `${distanceKm(home, item).toFixed(0)} km`]].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Details({ a, lost, km, followed, onFollow, onClose }: { a: Aircraft; lost: boolean; km: number; followed: boolean; onFollow: () => void; onClose: () => void }) {
  const climb = a.verticalMs > 1.5 ? '↗ steigt' : a.verticalMs < -1.5 ? '↘ sinkt' : '→ hält Höhe';
  return (
    <div className="lmap-detail">
      <button type="button" className="lmap-btn lmap-detail-close" aria-label="Auswahl aufheben" onClick={onClose}>
        ×
      </button>
      {/* „~“: keine echte ICAO-Adresse; ohne Kennzeichen lässt sich das Foto nicht prüfen */}
      {a.id.startsWith('~') || !a.registration ? null : <Photo key={a.id} id={a.id} registration={a.registration} />}
      <h3 className="lmap-detail-name">{aircraftName(a)}</h3>
      <p className="lmap-dim">
        {a.helicopter ? 'Hubschrauber · ' : ''}
        {typeName(a.type)}
        {a.registration ? ` · ${a.registration}` : ''}
      </p>
      {lost ? (
        <p className="spanel-warn" role="status">
          Kein Signal · letzte Position {formatTime(a.at)}
        </p>
      ) : null}
      <p>
        <KindIcon kind={a.kind} helicopter={a.helicopter} /> <strong style={{ color: KIND_COLOR[a.kind] }}>{KIND_LABEL[a.kind]}</strong>
        {a.operator ? <span className="lmap-dim"> {a.operator}</span> : null}
      </p>
      <dl>
        <div>
          <dt>Höhe</dt>
          <dd>
            {count(a.altM)} m <span className="lmap-dim">{climb}</span>
          </dd>
        </div>
        <div>
          <dt>Tempo</dt>
          <dd>{count(Math.round(a.speedMs * 3.6))} km/h</dd>
        </div>
        <div>
          <dt>Kurs</dt>
          <dd>
            {compass(a.trackDeg)} <span className="lmap-dim">{Math.round(a.trackDeg)}°</span>
          </dd>
        </div>
        <div>
          <dt>Bis Zuhause</dt>
          <dd>{km.toFixed(0)} km</dd>
        </div>
      </dl>
      {lost ? null : followed ? (
        <p className="lmap-dim lmap-follow">Karte folgt</p>
      ) : (
        <button type="button" className="lmap-btn lmap-follow" onClick={onFollow}>
          Flugzeug folgen
        </button>
      )}
    </div>
  );
}

/** Kopfbild der Angaben; ohne Foto bleibt der Kopf schlicht. */
function Photo({ id, registration }: { id: string; registration: string }) {
  const [photo, setPhoto] = useState<AircraftPhoto | null>(null);
  useEffect(() => {
    let active = true;
    api.aircraftPhoto(id, registration).then(
      (r) => active && setPhoto(r.photo),
      () => {
        /* Schmuck, die Angaben stehen auch ohne Foto */
      },
    );
    return () => {
      active = false;
    };
  }, [id, registration]);
  if (!photo) return null;
  return (
    <figure className="lmap-photo">
      <a href={photo.link} target="_blank" rel="noopener noreferrer" title="Großes Foto auf airport-data.com">
        <img src={photo.image} alt={`Foto von ${registration}`} width={150} height={100} />
      </a>
      <figcaption>
        © {photo.photographer} ·{' '}
        <a href={photo.link} target="_blank" rel="noopener noreferrer">
          airport-data.com
        </a>
      </figcaption>
    </figure>
  );
}

function drawHome(ctx: CanvasRenderingContext2D, home: LatLon, v: View, size: Size) {
  const [x, y] = toScreen(home, v, size);
  ctx.strokeStyle = '#ff9a2e';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, Math.PI * 2);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    ctx.moveTo(x + dx * 4, y + dy * 4);
    ctx.lineTo(x + dx * 9, y + dy * 9);
  }
  ctx.stroke();
}
