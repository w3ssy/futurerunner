import { createHash } from 'node:crypto';
import { readFileSync, statSync, unlinkSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isValidPasswordHash } from './password.js';

/** Inhalt von <DATA_DIR>/password.json – dasselbe Format schreibt scripts/set-password.mjs. */
interface StoredPassword {
  hash: string;
  changedAt: string;
  /** Fingerabdruck des DASHBOARD_PASSWORD_HASH, der beim Setzen galt. */
  envFingerprint: string;
}

/** Muss mit scripts/set-password.mjs übereinstimmen. */
export function envFingerprint(envHash: string): string {
  return createHash('sha256').update(envHash).digest('base64url').slice(0, 16);
}

export interface PasswordStoreOptions {
  now?: () => number;
  /** Datei wurde von außen geändert oder gelöscht (z. B. per set-password) und der Hash ist ein anderer. */
  onExternalChange?: () => void;
  onWarn?: (msg: string) => void;
}

type Loaded = { hash: string; changedAt: string | null; stale: boolean };

/**
 * Hält den gültigen Passwort-Hash. Startwert ist DASHBOARD_PASSWORD_HASH. Wurde das Passwort in der
 * Oberfläche oder per `set-password` gesetzt, liegt der neue Hash in <DATA_DIR>/password.json und hat
 * Vorrang – solange DASHBOARD_PASSWORD_HASH derselbe ist wie beim Setzen. Wer den Hash in der Umgebung
 * bewusst neu setzt, setzt damit das Passwort zurück.
 *
 * Die Datei wird bei jeder Passwortprüfung auf Änderungen geprüft (ein stat), daher wirkt
 * `set-password` ohne Neustart.
 */
export class PasswordStore {
  private hash: string;
  private changedAt: string | null = null;
  private stamp: string | null = null;
  /** true, wenn beim Start eine password.json wegen geändertem DASHBOARD_PASSWORD_HASH verworfen wurde. */
  readonly resetFromEnv: boolean = false;
  private readonly fingerprint: string;
  private readonly now: () => number;

  constructor(
    private readonly envHash: string,
    private readonly filePath: string,
    private readonly opts: PasswordStoreOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.hash = envHash;
    this.fingerprint = envFingerprint(envHash);
    const stamp = this.readStamp();
    if (stamp === null) return;
    const loaded = this.load(); // wirft bei beschädigter Datei: lieber nicht starten als raten
    if (loaded.stale) {
      this.resetFromEnv = true;
      this.discardStale();
      return;
    }
    this.apply(loaded, stamp);
  }

  current(): string {
    this.refresh();
    return this.hash;
  }

  /** Zeitpunkt der letzten Änderung (Oberfläche oder Befehl), sonst null (Hash aus der Umgebung). */
  lastChanged(): string | null {
    return this.changedAt;
  }

  /** Speichert den neuen Hash atomar (temporäre Datei + rename) und nur für den Besitzer lesbar. */
  async set(hash: string): Promise<void> {
    if (!isValidPasswordHash(hash)) throw new Error('Ungültiger Passwort-Hash');
    const changedAt = new Date(this.now()).toISOString();
    const body: StoredPassword = { hash, changedAt, envFingerprint: this.fingerprint };
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
    await rename(tmp, this.filePath);
    this.apply({ hash, changedAt, stale: false }, this.readStamp());
  }

  /** Übernimmt Änderungen an der Datei, die nicht von diesem Prozess stammen. */
  private refresh(): void {
    const stamp = this.readStamp();
    if (stamp === this.stamp) return;
    const before = this.hash;
    if (stamp === null) {
      // Datei gelöscht → wieder DASHBOARD_PASSWORD_HASH
      this.apply({ hash: this.envHash, changedAt: null, stale: false }, null);
    } else {
      let loaded: Loaded;
      try {
        loaded = this.load();
      } catch (err) {
        // Halb geschrieben oder beschädigt: beim bisherigen Hash bleiben und später erneut prüfen
        this.opts.onWarn?.((err as Error).message);
        return;
      }
      if (loaded.stale) {
        this.opts.onWarn?.(`${this.filePath} gehört zu einem anderen DASHBOARD_PASSWORD_HASH und wird ignoriert`);
        this.stamp = stamp;
        return;
      }
      this.apply(loaded, stamp);
    }
    if (this.hash !== before) this.opts.onExternalChange?.();
  }

  private load(): Loaded {
    let stored: Partial<StoredPassword> | null = null;
    try {
      stored = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<StoredPassword>;
    } catch {
      stored = null;
    }
    if (!stored || typeof stored.hash !== 'string' || !isValidPasswordHash(stored.hash)) {
      throw new Error(`${this.filePath} ist beschädigt. Datei löschen, dann gilt wieder DASHBOARD_PASSWORD_HASH.`);
    }
    return {
      hash: stored.hash,
      changedAt: typeof stored.changedAt === 'string' ? stored.changedAt : null,
      stale: stored.envFingerprint !== this.fingerprint,
    };
  }

  private apply(loaded: Loaded, stamp: string | null): void {
    this.hash = loaded.hash;
    this.changedAt = loaded.changedAt;
    this.stamp = stamp;
  }

  private discardStale(): void {
    try {
      unlinkSync(this.filePath);
      this.stamp = null;
    } catch {
      // nicht löschbar: Stand merken, damit sie nicht bei jeder Prüfung erneut gemeldet wird
      this.stamp = this.readStamp();
    }
  }

  private readStamp(): string | null {
    try {
      const st = statSync(this.filePath);
      return `${st.mtimeMs}:${st.size}:${st.ino}`;
    } catch {
      return null;
    }
  }
}
