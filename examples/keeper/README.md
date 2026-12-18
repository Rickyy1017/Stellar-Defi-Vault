# Vault keeper

From the repository root run `npm install`, then use a funded **dedicated,
low-balance** testnet account. Dry runs need only its public address.

```sh
export VAULT_ID=C... KEEPER_PUBLIC=G...
export TASKS=ttl,snapshot INTERVAL_MS=600000
npx tsx examples/keeper/index.ts --once --dry-run
# Cron example after injecting KEEPER_SECRET from a secret manager
# */10 * * * * cd /srv/vault && ./node_modules/.bin/tsx examples/keeper/index.ts --once --submit
```

Without --once the process repeats after INTERVAL_MS. Without --submit
it only reads and simulates. Run separate processes for different schedules
or dry-run policies. Configure RPC_URL and NETWORK_PASSPHRASE together for
other networks. Never store seeds in source, arguments, cron or logs. Rotate
keys and revoke delegated access when retiring a keeper.

Check the deployed ABI before enabling tasks. This checkout does not expose
every extension in the root build. Unsupported calls fail rather than guessing.

- ttl compares instance lifetime with get_ttl_extension_threshold before extend_contract_ttl.
- snapshot requires take_share_price_snapshot to simulate a new sample.
- compound uses comma-separated USERS, the persistent auto_comp opt-in,
  calc_pending_reward and public compound. The contract rechecks opt-in. A compounded
  event must be present in simulation.
- queue requires process_withdrawal_queue and a wq_proc event. QUEUE_BATCH
  defaults to 5. This extension requires the admin. Leave it disabled on
  ordinary keepers. Never give a keeper the production admin seed.
- skim requires a deployment exposing get_skimmable_donations() returning
  raw units and skim_donations() routing to a contract-defined destination.
  This optional ABI is absent from the current root vault. Reward surplus
  is not a substitute for donations.

MIN_AMOUNT (default 1 raw unit) gates skim and compound. Logs are JSON lines.
One-shot exits 0 on skips, successful simulations or confirmed transactions,
1 on any task failure and 2 on invalid configuration. The daemon continues
after task errors. Check pending hashes after a timeout before retrying.
Run offline tests with `npx tsx --test examples/keeper/index.test.ts`.
