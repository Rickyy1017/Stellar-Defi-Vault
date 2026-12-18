/**
 * Shared ledger-time conversion helpers.
 *
 * Stellar ledger close time is not fixed at five seconds; these helpers use the
 * protocol's single `LEDGERS_PER_DAY` constant (mirroring `src/constants.rs`)
 * so every TypeScript call site converts the same way. All results are
 * approximate wall-clock estimates — see `docs/TIME.md`.
 */

/** Mirrors `src/constants::LEDGERS_PER_DAY` (86_400s / 5s target close). */
export const LEDGERS_PER_DAY = 17_280;

/** Mirrors `src/constants::LEDGERS_PER_WEEK`. */
export const LEDGERS_PER_WEEK = LEDGERS_PER_DAY * 7;

/** Mirrors `src/constants::STELLAR_LEDGERS_PER_YEAR`. */
export const STELLAR_LEDGERS_PER_YEAR = LEDGERS_PER_DAY * 365;

/** Default padding (basis points) added by `daysToLedgersPadded` for calendar deadlines. */
export const DEFAULT_CALENDAR_PAD_BPS = 1_000; // 10%

/**
 * Convert a (possibly fractional) day count to ledgers at the 5s target.
 * Rounds to the nearest whole ledger. See `docs/TIME.md`.
 */
export function daysToLedgers(days: number): number {
  if (!Number.isFinite(days) || days < 0) {
    throw new RangeError(`days must be a finite number >= 0, got ${days}`);
  }
  return Math.round(days * LEDGERS_PER_DAY);
}

/**
 * Convert a ledger count to (fractional) days at the 5s target.
 * See `docs/TIME.md` — wall-clock duration is approximate.
 */
export function ledgersToDays(ledgers: number): number {
  if (!Number.isFinite(ledgers) || ledgers < 0) {
    throw new RangeError(`ledgers must be a finite number >= 0, got ${ledgers}`);
  }
  return ledgers / LEDGERS_PER_DAY;
}

/**
 * Like `daysToLedgers`, but pads for close-time variance when the result is
 * used as a calendar-facing deadline. `padBps` is in basis points (10_000 = 100%).
 */
export function daysToLedgersPadded(
  days: number,
  padBps: number = DEFAULT_CALENDAR_PAD_BPS,
): number {
  if (!Number.isFinite(padBps) || padBps < 0) {
    throw new RangeError(`padBps must be a finite number >= 0, got ${padBps}`);
  }
  const base = daysToLedgers(days);
  return Math.round(base * (1 + padBps / 10_000));
}
