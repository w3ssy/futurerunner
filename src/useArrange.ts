import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { COLS, ROWS, cookieFor, describe, moveTo, place, readCookie, snap, widths, type Arrangement, type Rect, type Rects, type Size } from './arrange';
import { PANELS, type PanelId } from './panels';

/** Darunter stehen alle Felder untereinander, dort gibt es nichts anzuordnen. */
const WIDE = '(min-width: 781px)';
/** Weniger Bewegung (px) gilt als Klick auf die Titelzeile. */
const DRAG_START = 5;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const save = (plan: Arrangement | null) => {
  document.cookie = cookieFor(plan, location.protocol === 'https:');
};

/**
 * Felder im Stadtfenster an der Titelzeile verschieben (oder Umschalt + Pfeiltasten),
 * solange das Stadtfenster `data-editing` trägt.
 * Ohne eigene Anordnung gilt das normale CSS-Layout. Mit eigener schreibt der Hook Ort und
 * Breite als CSS-Variablen direkt an die Felder, ohne React bei jeder Bewegung neu zu zeichnen.
 * `revision` ändert sich, wenn ein Feld hinzukommt oder verschwindet.
 */
export function useArrange(viewportRef: RefObject<HTMLDivElement | null>, revision: unknown) {
  const [custom, setCustom] = useState(false);
  const planRef = useRef<Arrangement | null>(null);
  const applyRef = useRef<() => void>(() => {});
  const observeRef = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const viewport = viewportRef.current!;
    const ghost = viewport.querySelector<HTMLElement>('.arrange-ghost')!;
    const wide = matchMedia(WIDE);
    /** Letzte Höhe je Feld: Die groß geöffnete Karte liefert keine brauchbare. */
    const heights: Partial<Record<PanelId, number>> = {};
    let rects: Rects = {};
    let stopDrag: ((commit: boolean) => void) | null = null;

    const unlocked = () => wide.matches && viewport.hasAttribute('data-editing');
    const panels = () =>
      [...viewport.querySelectorAll<HTMLElement>('[data-panel]')].map((el) => [el.dataset.panel as PanelId, el] as const);
    const metrics = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      // --view-pad ist ein clamp(); als Außenabstand der unteren Zone steht er in Pixeln bereit
      const pad = parseFloat(getComputedStyle(viewport.querySelector('.viewport-base')!).marginLeft);
      const area: Size = { w: viewport.clientWidth - pad * 2, h: viewport.clientHeight - pad * 2 };
      const minW = Object.fromEntries(PANELS.map((id) => [id, (['ticker', 'forecast', 'control'].includes(id) ? 21 : 16) * rem])) as Record<PanelId, number>;
      return { pad, area, gap: rem / 2, minW };
    };
    const put = (el: HTMLElement, r: { x: number; y: number }, pad: number) => {
      el.style.setProperty('--px', `${r.x + pad}px`);
      el.style.setProperty('--py', `${r.y + pad}px`);
    };

    const apply = () => {
      if (stopDrag) return;
      const plan = planRef.current;
      const free = Boolean(plan) && wide.matches;
      viewport.toggleAttribute('data-free', free);
      if (!plan || !free) return;
      const { pad, area, gap, minW } = metrics();
      const w = widths(plan, area, minW);
      const list = panels();
      // Erst alle Breiten setzen, dann messen: Die Höhe hängt von der Breite ab
      for (const [id, el] of list) el.style.setProperty('--pw', `${w[id]}px`);
      const sizes: Partial<Record<PanelId, Size>> = {};
      for (const [id, el] of list) {
        if (el.dataset.expanded !== 'true') heights[id] = el.offsetHeight;
        sizes[id] = { w: w[id], h: heights[id] ?? 0 };
      }
      rects = place(plan, sizes, area, gap);
      for (const [id, el] of list) put(el, rects[id]!, pad);
    };
    applyRef.current = apply;

    /** Übernimmt beim ersten Verschieben die sichtbare Standard-Anordnung. */
    const adopt = () => {
      if (planRef.current) return;
      const { pad, area, gap } = metrics();
      const origin = viewport.getBoundingClientRect();
      const now: Rects = {};
      for (const [id, el] of panels()) {
        const r = el.getBoundingClientRect();
        now[id] = { x: r.x - origin.x - viewport.clientLeft - pad, y: r.y - origin.y - viewport.clientTop - pad, w: r.width, h: r.height };
      }
      planRef.current = describe(now, area, gap);
      apply();
    };
    const commit = (next: Rects) => {
      const { area, gap } = metrics();
      planRef.current = describe(next, area, gap, planRef.current ?? {});
      save(planRef.current);
      setCustom(true);
    };

    const startDrag = (id: PanelId, el: HTMLElement, head: HTMLElement, down: PointerEvent) => {
      const before = planRef.current;
      const rest = el.getBoundingClientRect();
      adopt();
      const { pad, area, gap } = metrics();
      const base = rects;
      const from = base[id]!;
      // Beim Übernehmen kann sich das Feld um ein paar Pixel verschieben; es soll trotzdem am Zeiger bleiben
      const now = el.getBoundingClientRect();
      const grab = { x: down.clientX + now.x - rest.x, y: down.clientY + now.y - rest.y };
      let result = base;
      head.setPointerCapture(down.pointerId);
      viewport.toggleAttribute('data-dragging', true);
      el.toggleAttribute('data-dragged', true);

      stopDrag = (ok) => {
        stopDrag = null;
        if (head.hasPointerCapture(down.pointerId)) head.releasePointerCapture(down.pointerId);
        ghost.hidden = true;
        el.removeAttribute('data-dragged');
        const moved = ok && result !== base;
        if (moved) commit(result);
        else planRef.current = before;
        apply();
        // Übergang zum Zielplatz noch laufen lassen
        setTimeout(() => stopDrag ?? viewport.removeAttribute('data-dragging'), 220);
      };

      return (e: PointerEvent) => {
        const raw: Rect = { ...from, x: from.x + e.clientX - grab.x, y: from.y + e.clientY - grab.y };
        const others = PANELS.filter((o) => o !== id && base[o]).map((o) => base[o]!);
        const target = snap(raw, others, area, gap);
        // Kein Platz zum Ausweichen: Der letzte gültige Zielplatz bleibt stehen
        result = moveTo(base, id, target, area, gap) ?? result;
        for (const [o, node] of panels()) put(node, o === id ? raw : result[o]!, pad);
        const g = result[id]!;
        ghost.hidden = false;
        Object.assign(ghost.style, { left: `${g.x + pad}px`, top: `${g.y + pad}px`, width: `${g.w}px`, height: `${g.h}px` });
      };
    };

    let release: (() => void) | null = null;
    const onPointerDown = (down: PointerEvent) => {
      const target = down.target as Element;
      const head = target.closest<HTMLElement>('.spanel-head');
      const el = head?.closest<HTMLElement>('[data-panel]');
      if (!head || !el || release || down.button !== 0 || !down.isPrimary || !unlocked()) return;
      if (target.closest('button:not(.spanel-toggle)')) return;
      let drag: ((e: PointerEvent) => void) | null = null;
      const onMove = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        if (!drag && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > DRAG_START) {
          drag = startDrag(el.dataset.panel as PanelId, el, head, down);
        }
        drag?.(e);
      };
      const finish = (ok: boolean) => {
        release?.();
        if (!drag) return;
        stopDrag?.(ok);
        // Der Klick nach dem Loslassen soll das Feld nicht auch noch einklappen
        const swallow = (e: Event) => {
          e.preventDefault();
          e.stopPropagation();
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, true));
      };
      const onUp = (e: PointerEvent) => e.pointerId === down.pointerId && finish(true);
      const onCancel = (e: PointerEvent) => e.pointerId === down.pointerId && finish(false);
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || !drag) return;
        e.preventDefault();
        stopDrag?.(false);
        // Taste ist noch gedrückt: erst mit dem Loslassen ist der Zug vorbei
        window.removeEventListener('pointermove', onMove);
      };
      release = () => {
        release = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKey);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey);
    };
    const onDragStart = (e: DragEvent) => {
      // Links in der Titelzeile (Köln Live) sonst als Link-Ziehen
      if ((e.target as Element).closest?.('.spanel-head')) e.preventDefault();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const dir = ARROWS[e.key];
      const el = (e.target as Element).closest('.spanel-toggle')?.closest<HTMLElement>('[data-panel]');
      if (!dir || !el || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || stopDrag || !unlocked()) return;
      e.preventDefault();
      const id = el.dataset.panel as PanelId;
      const before = planRef.current;
      adopt();
      const { area, gap } = metrics();
      const r = rects[id]!;
      // Zur nächsten Rasterlinie; ist dort kein Platz (großes Nachbarfeld), zur übernächsten usw.
      const next = (v: number, step: number, d: number) => (d ? (d > 0 ? Math.floor(v / step + 1.01) : Math.ceil(v / step - 1.01)) * step : v);
      let goal = r;
      for (let i = 0; i < COLS; i++) {
        const to = {
          ...goal,
          x: Math.max(0, Math.min(area.w - r.w, next(goal.x, area.w / COLS, dir[0]))),
          y: Math.max(0, Math.min(area.h - r.h, next(goal.y, area.h / ROWS, dir[1]))),
        };
        if (to.x === goal.x && to.y === goal.y) break;
        goal = to;
        const result = moveTo(rects, id, goal, area, gap);
        if (!result) continue;
        commit(result);
        apply();
        return;
      }
      planRef.current = before;
      apply();
    };

    const observer = new ResizeObserver(apply);
    observeRef.current = () => {
      observer.disconnect();
      observer.observe(viewport);
      for (const [, el] of panels()) observer.observe(el);
    };
    planRef.current = readCookie(document.cookie);
    setCustom(Boolean(planRef.current));
    viewport.addEventListener('pointerdown', onPointerDown);
    viewport.addEventListener('dragstart', onDragStart);
    viewport.addEventListener('keydown', onKeyDown);
    wide.addEventListener('change', apply);
    return () => {
      release?.();
      stopDrag?.(false);
      observer.disconnect();
      viewport.removeEventListener('pointerdown', onPointerDown);
      viewport.removeEventListener('dragstart', onDragStart);
      viewport.removeEventListener('keydown', onKeyDown);
      wide.removeEventListener('change', apply);
    };
  }, [viewportRef]);

  useLayoutEffect(() => {
    observeRef.current();
    applyRef.current();
  }, [revision]);

  const reset = useCallback(() => {
    planRef.current = null;
    save(null);
    setCustom(false);
    applyRef.current();
  }, []);

  return { custom, reset };
}
