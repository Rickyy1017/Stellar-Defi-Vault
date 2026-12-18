# Stellar DeFi Vault TypeScript SDK

Install with `npm install stellar-defi-vault-sdk` once the upstream package is published.

```ts
import { Networks } from "@stellar/stellar-sdk";
import { VaultClient, formatAmount, ledgersToDays, describeVaultError } from "stellar-defi-vault-sdk";

const vault = new VaultClient({
  contractId,
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: Networks.TESTNET,
});
const { result: shares } = await vault.shares_of({ user: accountAddress });
console.log(formatAmount(shares, 7), ledgersToDays(17_280), describeVaultError(5));
```

Use the deployed token's decimals when formatting values. Ledger duration conversions
estimate wall time from the five-second target close time. Error labels cover primary
vault errors and fall back to the documented domain for reserved ranges.

Build the release Wasm from the repository root with
`stellar contract build --locked --package stellar-defi-vault --features vault-wasm`.
In this directory, run `npm ci`, `npm run generate`, `npm run build`, and
`npm run docs`. Generation reads the ABI from the compiled Wasm. TypeDoc produces
`docs/index.html`. Package versions match the contract's `INTERFACE_VERSION`.

Upstream maintainers must configure an npm trusted publisher for
`.github/workflows/sdk-release.yml` before releasing. Tag the upstream repository
when releasing a new interface version.
