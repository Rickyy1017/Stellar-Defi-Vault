# Ledger Close-Time Assumptions

This project enforces every duration, cooldown, delay, and window in **ledger
sequence numbers**, not wall-clock seconds. This document states the close-time
assumption those conversions rely on, the error it introduces, and the helpers
you should use.

Related: [TIME_UNITS.md](./TIME_UNITS.md) lists which feature stores which
unit. [LEDGER_BOUNDARIES.md](./LEDGER_BOUNDARIES.md) describes the inclusive
boundary comparisons.

## Target close time

| Constant | Value | Meaning |
| --- | --- | --- |
| target close time | `5` seconds | Stellar's design target for ledger close |
| `LEDGERS_PER_DAY` | `17_280` | `86_400 / 5` |
| `LEDGERS_PER_WEEK` | `120_960` | `LEDGERS_PER_DAY * 7` |
| `STELLAR_LEDGERS_PER_YEAR` | `6_307_200` | `LEDGERS_PER_DAY * 365` |

Source of truth in the contract: `src/constants.rs`. TypeScript conversions must
use `scripts/time.ts`, which mirrors that single constant — do not re-derive
17_280 in call sites.

## Observed variance

Real ledger close times are **not fixed at five seconds**. Live Stellar network
history shows closes that are faster or slower than the target under load,
validator set changes, and outages. Practical consequences:

- A "day" of ledgers can take more or less than 24 hours of wall time.
- The longer the configured ledger duration, the larger the absolute wall-clock
  error can grow (the relative error is the close-time error; the absolute
  error scales with duration).
- Network upgrades or incident response can change the effective close rate.

Treat every ledger→clock estimate as **approximate**. Never use a converted
duration as a hard SLA, a billing period, or a legal deadline.

## Impact by feature

### Lock durations

Position locks (`lock_ledgers`, unlock ledger) are exact in ledger space: a
position unlocks when `sequence() >= unlock_ledger`. Converting a calendar
duration (for example "lock for 30 days") into ledgers with `LEDGERS_PER_DAY`
means the wall-clock unlock time drifts with close-time variance. Callers who
need a calendar bound should pad the conversion (see helpers below).

### Vesting and cliffs

Vesting schedules and cliffs (`claim_vesting.rs`, `vesting_cliff.rs`,
`combined_vesting.rs`) compare ledger sequences. A vesting period expressed as
ledgers completes after that many closes, not after a fixed number of seconds.
UIs must not render "vests on <date>" as a guarantee — show an estimate.

### Rates, emissions, and APR

Reward rates (`reward_rate_bps`) are annualized against
`STELLAR_LEDGERS_PER_YEAR`. Emissions over an elapsed ledger window therefore
match the configured APR **in ledger time**, not wall time. If closes run slow,
wall-clock emissions per hour fall below the nominal APR, and vice versa. Rate
comparisons across networks or time periods must use ledgers, not seconds.

### Cooldowns and administrative delays

Transfer/withdrawal cooldowns, claim cooldowns, admin recovery delays, and
timelock windows all count ledgers. The same approximation applies: a
"24 hour cooldown" configured as `LEDGERS_PER_DAY` is approximately one day of
wall time at the 5s target.

## Conversion helpers

Use one constant and two functions:

```ts
import { LEDGERS_PER_DAY, daysToLedgers, ledgersToDays } from "./scripts/time";

const unlock = daysToLedgers(30);   // 518_400
const days = ledgersToDays(17_280); // 1
```

Contract-side conversions use `src/constants.rs` (`LEDGERS_PER_DAY`,
`LEDGERS_PER_WEEK`, `STELLAR_LEDGERS_PER_YEAR`) and
`days_to_ledgers` / related helpers where present.

| Helper | Direction | Notes |
| --- | --- | --- |
| `daysToLedgers(days)` | days → ledgers | `round(days * LEDGERS_PER_DAY)`; float days allowed |
| `ledgersToDays(ledgers)` | ledgers → days | `ledgers / LEDGERS_PER_DAY`, fractional |
| `daysToLedgersPadded(days, padBps?)` | days → ledgers | same as `daysToLedgers` plus a pad (default 10%) for calendar-facing deadlines |

## UI guidance

When a duration is stored or configured in ledgers:

- Label it as approximate: "≈ 30 days (ledger estimate)" not "30 days".
- Prefer showing the raw ledger count alongside any day/hour estimate.
- Do not compute unlock dates from wall-clock arithmetic alone; derive from the
  unlock ledger with an explicit "estimate" caveat.
- For countdown UIs, poll `sequence()` and convert remaining ledgers with
  `ledgersToDays`; note that the wall-clock ETA can shift.

## Doc-comment convention

Every ledger-based parameter or field should include a doc comment pointing at
this document, for example:

```rust
/// Cooldown window in ledgers. See `docs/TIME.md` for the 5s close-time
/// assumption and conversion helpers.
cooldown_ledgers: u32,
```

Keep the `_ledgers` suffix on public duration parameters (see
[TIME_UNITS.md](./TIME_UNITS.md)).
