import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SessionRole } from '../shared/types.js';

export interface Session {
  id: string;
  createdAt: number;
  expiresAt: number;
  role: SessionRole;
}

/** Vergleich ohne Rückschluss über die Laufzeit; gehasht, damit auch die Länge nichts verrät. */
export function sameSecret(a: string, b: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/**
 * Sitzungen liegen nur im Speicher. Ein Neustart des Dienstes meldet ab –
 * für einen einzelnen Zugang ohne Datenbank ist das gewollt.
 */
export class SessionStore {
  private sessions = new Map<string, Session>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  create(role: SessionRole = 'full'): Session {
    const id = randomBytes(32).toString('base64url');
    const createdAt = this.now();
    const session = { id, createdAt, expiresAt: createdAt + this.ttlMs, role };
    this.sessions.set(id, session);
    return session;
  }

  get(id: string): Session | null {
    const session = this.sessions.get(id);
    if (!session) return null;
    if (session.expiresAt <= this.now()) {
      this.sessions.delete(id);
      return null;
    }
    return session;
  }

  destroy(id: string): void {
    this.sessions.delete(id);
  }

  destroyAll(): void {
    this.sessions.clear();
  }

  /** Meldet alle anderen Sitzungen ab (z. B. nach einer Passwortänderung). */
  destroyAllExcept(id: string): void {
    for (const key of this.sessions.keys()) if (key !== id) this.sessions.delete(key);
  }

  sweep(): void {
    const now = this.now();
    for (const [id, s] of this.sessions) if (s.expiresAt <= now) this.sessions.delete(id);
  }
}

interface FailureRecord {
  count: number;
  windowStart: number;
  lockedUntil: number;
}

export interface LimiterOptions {
  maxFailuresPerIp: number;
  windowMs: number;
  lockoutMs: number;
  maxFailuresGlobal: number;
}

export type LimitDecision = { allowed: true } | { allowed: false; retryAfterMs: number };

/**
 * Begrenzt fehlgeschlagene Logins pro IP und zusätzlich global
 * (Schutz gegen verteilte Versuche über viele Adressen).
 */
export class LoginLimiter {
  private perIp = new Map<string, FailureRecord>();
  private global: FailureRecord = { count: 0, windowStart: 0, lockedUntil: 0 };

  constructor(
    private readonly opts: LimiterOptions,
    private readonly now: () => number = Date.now,
  ) {}

  check(ip: string): LimitDecision {
    const now = this.now();
    if (this.global.lockedUntil > now) return { allowed: false, retryAfterMs: this.global.lockedUntil - now };
    const rec = this.perIp.get(ip);
    if (rec && rec.lockedUntil > now) return { allowed: false, retryAfterMs: rec.lockedUntil - now };
    return { allowed: true };
  }

  /** Registriert einen Fehlversuch und liefert die verbleibenden Versuche für diese IP. */
  fail(ip: string): number {
    const now = this.now();
    this.bump(this.global, now, this.opts.maxFailuresGlobal);
    let rec = this.perIp.get(ip);
    if (!rec) {
      rec = { count: 0, windowStart: now, lockedUntil: 0 };
      this.perIp.set(ip, rec);
    }
    this.bump(rec, now, this.opts.maxFailuresPerIp);
    return rec.lockedUntil > now ? 0 : Math.max(0, this.opts.maxFailuresPerIp - rec.count);
  }

  success(ip: string): void {
    this.perIp.delete(ip);
  }

  sweep(): void {
    const now = this.now();
    for (const [ip, rec] of this.perIp) {
      if (rec.lockedUntil <= now && now - rec.windowStart > this.opts.windowMs) this.perIp.delete(ip);
    }
  }

  private bump(rec: FailureRecord, now: number, max: number): void {
    if (now - rec.windowStart > this.opts.windowMs) {
      rec.count = 0;
      rec.windowStart = now;
    }
    rec.count += 1;
    if (rec.count >= max) {
      rec.lockedUntil = now + this.opts.lockoutMs;
      rec.count = 0;
      rec.windowStart = now;
    }
  }
}
