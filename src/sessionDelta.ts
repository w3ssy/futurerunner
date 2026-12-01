/**
 * Erster gesehener Wert je Kennzahl, seit das Dashboard offen ist. Liegt außerhalb der
 * Komponenten, damit ein Umschalten der Anzeige (z. B. kurz „Fehler“ oder „Veraltet“)
 * den Ausgangswert nicht zurücksetzt. Nach dem Neuladen der Seite beginnt die Zählung neu.
 */
const baseline = new Map<string, number>();

/** Änderung einer Kennzahl seit dem Öffnen des Dashboards (positiv, negativ oder 0). */
export function sessionDelta(id: string, value: number): number {
  if (!baseline.has(id)) baseline.set(id, value);
  return value - (baseline.get(id) ?? value);
}
