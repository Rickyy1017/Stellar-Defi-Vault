# Instance Storage Size Audit

Instance storage is loaded in full on every contract invocation. Hot core config stays in instance storage while rarely-read per-feature config belongs in persistent storage behind typed accessors.

## Key Inventory

| Key / Module | Approx. Size | Read Frequency | Classification | Storage Tier |
| --- | --- | --- | --- | --- |
| `admin`, `token`, `mode`, core rates (`src/admin.rs`, `src/vault.rs`) | ~128 B | Every deposit / withdraw / admin call | Hot core | `instance` |
| `LOCK_DAYS_KEY`, `SLASH_RISK_KEY`, `AUDITED_KEY` (`src/comfort_score.rs`) | ~24 B | Comfort-score queries only | Per-feature | `persistent` (migrated) |
| `METADATA_KEY`, `REVISION_KEY` (`src/pool_metadata.rs`) | ~256 B | Metadata / UI queries | Per-feature | Candidate for `persistent` |
| `NEXT_ID_KEY`, `FEATURED_LATEST_KEY` (`src/daily_community_tip.rs`) | ~64 B | Tip submissions / queries | Per-feature | Candidate for `persistent` |
| `BOND_AMOUNT_KEY`, `CUTOFF_KEY` (`src/proposal_cancel.rs`) | ~32 B | Governance cancel only | Per-feature | Candidate for `persistent` |
| `MAX_ACTIVE_KEY`, `ACTIVE_IDS_KEY` (`src/proposal_limits.rs`) | ~128 B+ | Governance proposal creation | Per-feature | Candidate for `persistent` |
| `FLAG_KEY` (`src/feature_flags.rs`) | ~32 B/flag | Feature-gated calls | Hot / Medium | `instance` |
