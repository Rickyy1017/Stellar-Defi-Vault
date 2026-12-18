# Versioning Policy

Integrators care about the **on-chain interface**, not the Rust crate number.
This policy separates `INTERFACE_VERSION` from the crate version.

## Two independent versions

| Constant | Meaning | Bumped when |
|---|---|---|
| `INTERFACE_VERSION` | On-chain callable interface and event schema | Any interface or event schema change |
| `CONTRACT_VERSION` / crate `version` | Rust crate / build version | Any crate release, including internal-only changes |

Both are returned by `get_contract_version()` as `ContractVersionInfo { interface_version, crate_version }`.

## Rules for `INTERFACE_VERSION`

- **Minor bump** (`1.0` → `1.1`): purely **additive** functions or event fields.
  Existing integrators keep working.
- **Major bump** (`1.x` → `2.0`): any **signature change**, removed function,
  renamed event/topic, or changed event data layout.

## Snapshot tests

Interface and event snapshot tests are tied to the interface version bump:

- `src/test_runbook_interface_snapshot.rs` — callable entrypoints used by the
  incident runbook must match the generated client.
- `src/test_event_snapshots.rs` — `insta` snapshots of event topics and data
  for public entrypoints.

An intentional interface or event schema change **must**:

1. Bump `INTERFACE_VERSION` in `src/vault.rs`.
2. Update the interface snapshot test if entrypoints changed.
3. Accept the event snapshot diff (`cargo insta accept`) and review it.
4. Note the interface version in the PR / changelog.
