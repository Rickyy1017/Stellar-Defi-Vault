# Keeper Entrypoint Idempotency

Keepers retry calls and may race with each other. The table below documents the
same-ledger repeat behavior of every keeper-callable entrypoint covered by issue
`#996`. Tests live in `src/test_keeper_idempotency.rs`.

| Entrypoint | Caller / authorization | Same-ledger repeat behavior | State effect and typed result |
| --- | --- | --- | --- |
| `compound(user)` | Permissionless; the user must already have enabled auto-compound | Clean `Ok(())` once pending rewards are zero. Without opt-in, both calls revert. | First call compounds positive accrued rewards, clears accrued rewards, and mints shares once. Repeat does not mint again. No opt-in returns `VaultFeature5Error::AutoCompoundNotEnabled`. |
| `compound_for(keeper, user)` | `keeper` must be authorized by `user` | Clean `Ok(())` after rewards are already compounded | Delegates to `compound`; repeat does not mint again. Unauthorized keeper returns `VaultFeature6Error::KeeperNotAuthorized`; disabled auto-compound returns `VaultFeature6Error::AutoCompoundNotEnabled`. |
| `process_withdrawal_queue(admin, max_entries)` | Admin authorization required | Clean `Ok(())`; an empty or already-drained queue does nothing | Successful entries are removed from the queue and paid once. Processing stops at the first entry that cannot be unstaked and still returns `Ok(())`. |
| `take_share_price_snapshot()` | Permissionless | First call returns `true`; a repeat within `LEDGERS_PER_DAY` returns `false` without adding history | Rate-limited to one snapshot per `LEDGERS_PER_DAY`. The second call is a clean boolean no-op, not a revert. |
| `take_value_snapshot(user)` | Permissionless (documented as owner or keeper; no auth guard) | Clean `Ok(ValueSnapshot)`; a same-ledger repeat appends a second identical entry and reports `0` bps appreciation since the previous snapshot | Never changes shares, accrued rewards, total shares, or total deposited. The per-user log is bounded at 52 entries and retains every call as an audit entry. |
| `extend_contract_ttl(caller)` | Any authenticated caller | Clean return (`()`); repeating while TTL is already at or above the threshold is a no-op | Extends only instance storage TTL to the configured threshold, clamped to the network maximum. Has no typed error return. |
| `harvest(caller)` | Any authenticated caller | Clean `Ok(0)` when no strategy has gained above its high-water mark | Realizes gain above the high-water mark once, updates tracked allocation and high-water mark once, and returns `0` on the repeat. |
| `record_apy_snapshot(keeper)` | Any authenticated caller (also attributed to the keeper registry when registered) | Second call in the same ledger or within `LEDGERS_PER_DAY` reverts with `VaultError::EpochNotFinalized`; no history entry is added | This entrypoint intentionally reverts on a too-soon no-op. After `LEDGERS_PER_DAY` elapses, the next call records one snapshot. |
| `skim_donations()` | Not exposed in the current Rust contract | Not callable; no Rust entrypoint exists | Only `examples/keeper/index.ts` and its README reference `get_skimmable_donations` and `skim_donations`. Add tests if/when the contract entrypoint is implemented. |

Notes:

- `process_*_queue` in the current contract is `process_withdrawal_queue`; `src/deposit_waitlist.rs` defines `process_waitlist`, but that module is not registered in `src/lib.rs` on this baseline and is therefore not part of the callable surface covered here.
- `take_value_snapshot` is idempotent with respect to position value and financial state, but its history log intentionally records each call; repeated same-ledger calls do not change the reported appreciation or any accounting state.
