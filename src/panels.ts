import { useCallback, useState } from 'react';

/** Einklappbare Felder im Stadtfenster. */
export const PANELS = ['clock', 'weather', 'rhine', 'map', 'ticker', 'forecast', 'control'] as const;
export type PanelId = (typeof PANELS)[number];
export interface PanelState {
  id: PanelId;
  open: boolean;
  /** Layout entsperrt: Das Feld lässt sich verschieben. */
  movable: boolean;
  onToggle: () => void;
}

const KEY = 'fr-panels-closed';

/** Merkt sich im Browser, welche Felder eingeklappt sind. */
export function usePanels(movable: boolean): (id: PanelId) => PanelState {
  const [closed, setClosed] = useState<ReadonlySet<PanelId>>(() => {
    try {
      const saved = (localStorage.getItem(KEY) ?? '').split(',');
      return new Set(PANELS.filter((p) => saved.includes(p)));
    } catch {
      return new Set();
    }
  });
  const toggle = useCallback((id: PanelId) => {
    setClosed((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      try {
        localStorage.setItem(KEY, [...next].join());
      } catch {
        /* gilt dann nur bis zum Neuladen */
      }
      return next;
    });
  }, []);
  return (id) => ({ id, movable, open: !closed.has(id), onToggle: () => toggle(id) });
}
