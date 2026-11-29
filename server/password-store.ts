import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isValidPasswordHash } from './password.js';

interface StoredPassword {
  hash: string;
  changedAt: string;
}

/**
 * Hält den gültigen Passwort-Hash. Startwert ist DASHBOARD_PASSWORD_HASH; wurde das Passwort
 * in der Oberfläche geändert, liegt der neue Hash in <DATA_DIR>/password.json und hat Vorrang.
 */
export class PasswordStore {
  private hash: string;
  private changedAt: string | null = null;

  constructor(
    envHash: string,
    private readonly filePath: string,
    private readonly now: () => number = Date.now,
  ) {
    this.hash = envHash;
    if (!existsSync(filePath)) return;
    let stored: Partial<StoredPassword> | null = null;
    try {
      stored = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<StoredPassword>;
    } catch {
      stored = null;
    }
    if (!stored || typeof stored.hash !== 'string' || !isValidPasswordHash(stored.hash)) {
      throw new Error(`${filePath} ist beschädigt. Datei löschen, dann gilt wieder DASHBOARD_PASSWORD_HASH.`);
    }
    this.hash = stored.hash;
    this.changedAt = typeof stored.changedAt === 'string' ? stored.changedAt : null;
  }

  current(): string {
    return this.hash;
  }

  /** Zeitpunkt der letzten Änderung in der Oberfläche, sonst null (Hash aus der Umgebung). */
  lastChanged(): string | null {
    return this.changedAt;
  }

  /** Speichert den neuen Hash atomar (temporäre Datei + rename) und nur für den Besitzer lesbar. */
  async set(hash: string): Promise<void> {
    if (!isValidPasswordHash(hash)) throw new Error('Ungültiger Passwort-Hash');
    const changedAt = new Date(this.now()).toISOString();
    const body: StoredPassword = { hash, changedAt };
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
    await rename(tmp, this.filePath);
    this.hash = hash;
    this.changedAt = changedAt;
  }
}
