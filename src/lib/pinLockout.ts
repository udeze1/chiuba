// ── Local wrong-PIN lockout (pure) ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 5 wrong tries lock the PIN screen; each further round of 5 doubles the lock (1 min, 2, 4 ... capped at 15 min). The state is stored in the secure store, so it survives
// closing and restarting the app. It also remembers the last time it was updated and never lets the phone's clock run BACKWARDS past that moment, so setting the clock
// back does not release a lock. (Setting it forwards can: a phone has no trustworthy clock, which is one reason the PIN is not the app's only protection.)
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCK_BASE_MS = 60_000;
export const PIN_LOCK_MAX_MS = 15 * 60_000;

export type PinLockStored = { failures: number; lockedUntil: number; lastSeen: number };
export type PinLockState = { failures: number; lockedUntil: number | null; attemptsLeft: number };

export function parsePinLock(raw: string | null): PinLockStored {
  if (!raw) return { failures: 0, lockedUntil: 0, lastSeen: 0 };
  const [f, l, s] = raw.split("|");
  const n = (v: string | undefined) => { const x = Number.parseInt(v ?? "", 10); return Number.isFinite(x) && x >= 0 ? x : 0; };
  return { failures: n(f), lockedUntil: n(l), lastSeen: n(s) };            // the old two-field format has no lastSeen (0) and still parses
}
export const serializePinLock = (s: PinLockStored): string => `${s.failures}|${s.lockedUntil}|${s.lastSeen}`;

/** Time as the lock sees it: never earlier than the last recorded moment. */
export const effectiveNow = (now: number, stored: PinLockStored): number => Math.max(now, stored.lastSeen);

export function pinLockState(stored: PinLockStored, now: number): PinLockState {
  const t = effectiveNow(now, stored);
  const locked = stored.lockedUntil > t;
  return { failures: stored.failures, lockedUntil: locked ? stored.lockedUntil : null, attemptsLeft: locked ? 0 : PIN_MAX_ATTEMPTS - (stored.failures % PIN_MAX_ATTEMPTS) };
}

/** The state after one more wrong PIN. */
export function afterWrongPin(prev: PinLockStored, now: number): PinLockStored {
  const t = effectiveNow(now, prev);
  const failures = prev.failures + 1;
  let lockedUntil = prev.lockedUntil;
  if (failures % PIN_MAX_ATTEMPTS === 0) {
    const rounds = failures / PIN_MAX_ATTEMPTS;
    lockedUntil = t + Math.min(PIN_LOCK_BASE_MS * 2 ** (rounds - 1), PIN_LOCK_MAX_MS);
  }
  return { failures, lockedUntil, lastSeen: t };
}
