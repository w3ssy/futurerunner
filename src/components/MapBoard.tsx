import { useMemo, type ReactNode } from 'react';
import type { Aircraft, HazardsPayload, HazardSource } from '../../shared/types';
import { count, formatTime, relativeAge } from '../format';
import { aircraftName, EMERGENCY_LABEL } from '../map/aircraft';
import type { Box, LatLon } from '../map/geo';
import { CIVIL_COLOR, CIVIL_LABEL, dose, mag, WARNING_COLOR, WARNING_LABEL } from '../map/hazards';
import { civilKind, weatherKind } from '../map/warningKinds';
import { inViewFrom, nearestIn, RADIATION_USUAL_MAX, type Layers } from '../map/layers';
import { away, KindIcon, NewBadge, period, SourceStatus, span, WarningSymbol } from './mapBits';

/** Strahlung: Hunderte Messstellen sehen gleich aus, wichtig sind nur die höchsten Werte. */
const RADIATION_LENGTH = 10;

interface Props {
  centre: LatLon;
  box: Box;
  layers: Layers;
  hazards: HazardsPayload | null;
  hazardError: string | null;
  /** Ein Teil Deutschlands ist im Bild. */
  covered: boolean;
  /** Kennungen, die seit dem letzten Ansehen neu sind (nur zu Hause). */
  fresh: Set<string>;
  /** Flugzeuge im Ausschnitt, das nächste zuerst; null = noch keine Daten. */
  flights: { a: Aircraft; km: number }[] | null;
  flightsAt: string | null;
  flightProblem: string | null;
  /** Notfälle aus ganz Deutschland. */
  alerts: Aircraft[];
  /** Internet-Störungen; null = Ebene aus. */
  internet: string[] | null;
  internetProblem: string | null;
  internetAt: string | null;
  /** Auf der Karte zeigen. */
  onShow: (id: string) => void;
  onShowAlert: (id: string) => void;
}

/** Alles im Ausschnitt ungekürzt: liegt als Übersicht über der großen Karte. */
export function MapBoard(p: Props) {
  const { centre, box, layers, hazards, hazardError, covered, fresh, flights } = p;
  const now = Date.now();
  // Kennung als Art: Hier wird nichts zusammengefasst
  const weather = useMemo(() => (layers.warnings ? inViewFrom(hazards?.warnings.items ?? [], centre, box, (w) => w.id) : []), [layers.warnings, hazards, centre, box]);
  const civil = useMemo(() => (layers.nina ? inViewFrom(hazards?.nina.items ?? [], centre, box, (w) => w.id) : []), [layers.nina, hazards, centre, box]);
  const quakes = useMemo(() => (layers.quakes ? nearestIn(hazards?.quakes.items ?? [], centre, box) : []), [layers.quakes, hazards, centre, box]);
  const radiation = useMemo(
    () => (layers.radiation ? nearestIn(hazards?.radiation.items ?? [], centre, box).sort((a, b) => b.item.value - a.item.value) : []),
    [layers.radiation, hazards, centre, box],
  );
  const status = (source: HazardSource<unknown> | undefined, empty: boolean, none: string) =>
    hazardError ? <p className="spanel-warn">{hazardError}</p> : <SourceStatus source={source} empty={empty} none={none} />;
  const abroad = <p className="lmap-dim">Hier gibt es keine Warnungen: Die Quellen decken nur Deutschland ab.</p>;
  const nothing = !layers.warnings && !layers.nina && !layers.flights && !layers.quakes && !layers.radiation && !p.internet;

  return (
    <div id="lmap-board" className="lmap-board" role="region" aria-label="Alle Angaben im Ausschnitt" tabIndex={0}>
      {p.alerts.length ? (
        <p className="lmap-alert lmap-board-alert" role="alert">
          {p.alerts.map((a) => (
            <button key={a.id} type="button" className="lmap-alert-btn" onClick={() => p.onShowAlert(a.id)}>
              {aircraftName(a)}: {EMERGENCY_LABEL[a.emergency!]}
            </button>
          ))}
        </p>
      ) : null}
      {nothing ? <p className="lmap-dim">Alle Ebenen mit Live-Daten sind ausgeschaltet.</p> : null}

      {layers.warnings ? (
        <Column title="Unwetter" n={weather.length} at={hazards?.warnings.fetchedAt}>
          {covered ? status(hazards?.warnings, !weather.length, 'Keine Unwetterwarnung') : abroad}
          <ul className="lmap-list">
            {weather.map(({ w, km }) => (
              <li key={w.id} className="lmap-warning" style={{ borderColor: WARNING_COLOR[w.level] }}>
                <button type="button" className="lmap-warning-btn" title="Auf der Karte hervorheben" onClick={() => p.onShow(w.id)}>
                  <WarningSymbol kind={weatherKind(w.event)} color={WARNING_COLOR[w.level]} active={Date.parse(w.onset) <= now} /> {fresh.has(w.id) ? <NewBadge /> : null} <strong>{w.event}</strong>{' '}
                  <span className="lmap-dim">
                    {WARNING_LABEL[w.level]}
                    {away(km)}
                  </span>
                </button>
                <p>
                  {period(w.onset, w.expires)}
                  <span className="lmap-dim"> · {Date.parse(w.onset) <= now ? 'gilt jetzt' : 'angekündigt'}</span>
                </p>
                {w.description ? <p className="lmap-text lmap-dim">{w.description}</p> : null}
              </li>
            ))}
          </ul>
        </Column>
      ) : null}

      {layers.nina ? (
        <Column title="NINA" n={civil.length} at={hazards?.nina.fetchedAt}>
          {covered ? status(hazards?.nina, !civil.length, 'Keine NINA-Warnung') : abroad}
          <ul className="lmap-list">
            {civil.map(({ w, km }) => (
              <li key={w.id} className="lmap-warning" style={{ borderColor: CIVIL_COLOR[w.level] }}>
                <button type="button" className="lmap-warning-btn" title="Auf der Karte zeigen" onClick={() => p.onShow(w.id)}>
                  <WarningSymbol kind={civilKind(w.title)} color={CIVIL_COLOR[w.level]} active /> {fresh.has(w.id) ? <NewBadge /> : null} <strong>{w.title}</strong>
                </button>
                <p className="lmap-dim">
                  {CIVIL_LABEL[w.level]}
                  {away(km)} · {w.sender}
                </p>
                <p>{period(w.onset, w.expires)}</p>
                {w.instruction ? (
                  <>
                    <h4 className="lmap-sub">Was tun</h4>
                    <p className="lmap-text">{w.instruction}</p>
                  </>
                ) : null}
                {w.description ? (
                  <>
                    <h4 className="lmap-sub">Meldung</h4>
                    <p className="lmap-text lmap-dim">{w.description}</p>
                  </>
                ) : null}
                {w.web ? (
                  <a className="lmap-link" href={w.web} target="_blank" rel="noopener noreferrer">
                    Mehr beim Absender
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </Column>
      ) : null}

      {layers.flights ? (
        <Column title="Flugzeuge" n={flights?.length ?? 0} at={p.flightsAt}>
          {p.flightProblem ? <p className="spanel-warn">{p.flightProblem}</p> : null}
          {!flights ? p.flightProblem ? null : <p className="lmap-dim">wird geladen …</p> : flights.length ? null : <p className="lmap-dim">Keine Flugzeuge im Ausschnitt</p>}
          <ol className="lmap-list">
            {(flights ?? []).map(({ a, km }) => (
              <li key={a.id}>
                <button type="button" className="lmap-row lmap-row--board" title="Auf der Karte zeigen" onClick={() => p.onShow(a.id)}>
                  <span className="lmap-row-name">
                    <KindIcon kind={a.kind} helicopter={a.helicopter} title /> {aircraftName(a)}
                  </span>
                  <span className="lmap-dim">{a.type ?? ''}</span>
                  <span className="lmap-row-km">{count(a.altM)} m</span>
                  <span className="lmap-row-km">{km.toFixed(0)} km</span>
                </button>
              </li>
            ))}
          </ol>
        </Column>
      ) : null}

      {layers.quakes || layers.radiation || p.internet ? (
        <div className="lmap-board-col">
          {p.internet ? (
            <Group title="Internet Köln und NRW" at={p.internetAt}>
              {p.internetProblem ? <p className="spanel-warn">{p.internetProblem}</p> : null}
              {p.internet.map((m) => (
                <p key={m} className="spanel-warn">
                  {m}
                </p>
              ))}
              {p.internet.length || p.internetProblem ? null : <p className="lmap-dim">{p.internetAt ? 'Keine Störung' : 'wird geladen …'}</p>}
            </Group>
          ) : null}
          {layers.quakes ? (
            <Group title="Erdbeben, 30 Tage" n={quakes.length} at={hazards?.quakes.fetchedAt}>
              {status(hazards?.quakes, !quakes.length, 'Keine Beben im Ausschnitt')}
              <ul className="lmap-list">
                {quakes.map(({ item, km }) => (
                  <li key={item.id}>
                    <button type="button" className="lmap-row lmap-row--point" title="Auf der Karte zeigen" onClick={() => p.onShow(item.id)}>
                      <strong>{mag(item.magnitude)}</strong>
                      <span className="lmap-dim">
                        {relativeAge(item.at, now)}
                        {item.depthKm === null ? '' : ` · ${count(Math.round(item.depthKm))} km tief`}
                      </span>
                      <span className="lmap-row-km">{km.toFixed(0)} km</span>
                    </button>
                  </li>
                ))}
              </ul>
            </Group>
          ) : null}
          {layers.radiation ? (
            <Group title="Strahlung" n={radiation.length} at={hazards?.radiation.fetchedAt}>
              {status(hazards?.radiation, !radiation.length, 'Keine Messstelle im Ausschnitt')}
              {radiation.length > RADIATION_LENGTH ? <p className="lmap-dim">Die {RADIATION_LENGTH} höchsten Werte</p> : null}
              <ul className="lmap-list">
                {radiation.slice(0, RADIATION_LENGTH).map(({ item }) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="lmap-row lmap-row--station"
                      title={`Stand ${span.format(new Date(item.at))} · auf der Karte zeigen`}
                      onClick={() => p.onShow(item.id)}
                    >
                      <span>{item.name}</span>
                      <span className={item.value > RADIATION_USUAL_MAX ? 'lmap-row-km spanel-warn' : 'lmap-row-km'}>{dose(item.value)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </Group>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface GroupProps {
  title: string;
  n?: number;
  at?: string | null;
  children: ReactNode;
}
function Group({ title, n, at, children }: GroupProps) {
  return (
    <section className="lmap-board-group">
      <h3 className="lmap-board-title">
        {title}
        {n ? <span className="lmap-board-n">{count(n)}</span> : null}
        {at ? <span className="lmap-dim lmap-board-at">Stand {formatTime(at)}</span> : null}
      </h3>
      {children}
    </section>
  );
}
const Column = (props: GroupProps) => (
  <div className="lmap-board-col">
    <Group {...props} />
  </div>
);
