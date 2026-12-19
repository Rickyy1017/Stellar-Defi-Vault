# `try_invoke_contract` Partial-State Audit

In Soroban, catching a failed `try_invoke_contract` rolls back the callee's storage writes while preserving the caller's prior writes in the current frame. Below is the inventory of all `try_invoke_contract` call sites and their partial-state behavior.

## Call-Site Inventory

| File | Line | Target / Method | Pre-Call State Writes | Recovery / Ordering |
| --- | --- | --- | --- | --- |
| `src/stake_hooks.rs` | 55 | Hook `try_invoke_contract` | None in helper; caller updates stake state before best-effort hook | Best-effort hook; failure is ignored and does not invalidate stake accounting |
| `src/vault_extensions_761_764.rs` | 167 | Adapter `deposit` | None before call | Result checked before updating adapter state |
| `src/vault_extensions_761_764.rs` | 176 | Adapter `withdraw` | None before call | Result checked before updating adapter state |
| `src/vault_extensions_761_764.rs` | 186 | Adapter `total_assets` | None (read-only query) | Falls back on error |
| `src/vault_extensions_890.rs` | 149 | Generic proposal target | None before call (reads & hashes only) | Writes `Executed` or `Failed` after `try_invoke_contract` returns |
| `src/synchronized_pause.rs` | 72 | Linked contract `pause` | None before loop | Best-effort fan-out; records per-target result |
| `src/synchronized_pause.rs` | 137 | Linked contract `unpause` | None before loop | Best-effort fan-out; records per-target result |
| `src/vault_extensions_765_768.rs` | 128 | Adapter `withdraw` | None before call | Updates `StrategyRecord` only after handling result |
| `src/vault_extensions_765_768.rs` | 262 | Adapter `deposit` | `set_strategy_records` & `token_client.transfer` before notify | Notification is best-effort after token transfer; funds already transferred to adapter |
| `src/vault_extensions_765_768.rs` | 340 | Adapter `assets` | None (read-only query) | Uses fallback on error |
| `src/vault_extensions_765_768.rs` | 423 | Adapter `assets` | None (read-only query) | Uses fallback on error |
| `src/vault_extensions_765_768.rs` | 513 | Adapter `withdraw` | None before call | Updates records after call |
| `src/vault.rs` | 11001 | External price/yield query | None (read-only query) | Propagates or falls back cleanly |

## Protocol Rollback Semantics

Confirmed against the pinned `soroban-sdk` version in `Cargo.toml`: `env.try_invoke_contract` isolates callee state changes on `Err(...)`, while caller state writes prior to the invocation remain committed unless the outer transaction returns an error or panics.
