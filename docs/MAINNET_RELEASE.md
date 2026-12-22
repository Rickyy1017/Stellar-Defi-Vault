# Mainnet Release Procedure

Mainnet signing keys must **never** be stored in CI secrets. CI builds and prepares release artifacts; humans sign and submit transactions offline.

## Workflows

### Testnet deploy (tag-driven)

- Workflow: `.github/workflows/deploy-testnet.yml`
- Trigger: push of a release tag matching `v*.*.*`
- Environment: `testnet` (GitHub environment; holds low-value testnet secrets only)
- Required secrets/vars:
  - `TESTNET_DEPLOYER_SECRET` (secret): low-value testnet deployer secret key
  - `TESTNET_ADMIN_ADDRESS` (secret/var): admin address passed to constructor
  - `TESTNET_TOKEN_ADDRESS` (variable): token contract address
- Output: deployed testnet contract ID and WASM artifact

This workflow may sign on testnet because the key is low-value and testnet-only. Do not reuse this pattern for mainnet.

### Mainnet prepare (manual, approval-gated)

- Workflow: `.github/workflows/prepare-mainnet.yml`
- Trigger: `workflow_dispatch` only
- Environment: `mainnet-release` (configure required reviewers in GitHub environment protection rules)
- Inputs: `network` (`mainnet`), `admin_address`, `token_address`, `deployer_public_key`, optional `salt`
- What CI does:
  1. Builds the optimized Wasm (`stellar contract build --package stellar-defi-vault`).
  2. Records SHA-256 hash (`stellar_defi_vault.wasm.sha256`).
  3. Generates build metadata (`mainnet-release-metadata.txt`).
  4. Builds an **unsigned** deploy transaction XDR (`stellar contract deploy --build-only ...`) using only the deployer *public key*.
  5. Attests the Wasm build provenance.
  6. Uploads artifacts: Wasm, hash, unsigned XDR, metadata.
- What CI does **not** do: sign or submit any mainnet transaction.

## Offline Signing and Submission (Mainnet)

Perform these steps on an air-gapped or tightly controlled machine with access to the approved signer hardware/wallet. Never paste mainnet secret keys into CI, chat, or shared logs.

1. **Review and approve the workflow run**
   - Confirm the `prepare-mainnet` run was dispatched from the intended tag/commit.
   - Confirm the protected `mainnet-release` environment approval was granted by the required reviewers.

2. **Download artifacts** from the approved run:
   - `stellar_defi_vault.wasm`
   - `stellar_defi_vault.wasm.sha256`
   - `unsigned-mainnet-deploy.xdr`
   - `mainnet-release-metadata.txt`

3. **Verify artifact integrity**
   ```bash
   sha256sum -c stellar_defi_vault.wasm.sha256
   ```
   Confirm the hash matches the value recorded in release notes / review ticket.

4. **Verify unsigned XDR contents**
   Inspect the transaction before signing (use a trusted Stellar CLI / XDR viewer on the offline machine):
   ```bash
   stellar tx decode --xdr "$(cat unsigned-mainnet-deploy.xdr)"
   ```
   Verify:
   - network is Mainnet (`Public Global Stellar Network ; September 2015`)
   - source account is the expected deployer public key
   - operation is a contract deploy/install+create for the expected Wasm hash
   - constructor args (`admin`, `token`) match the intended mainnet values
   - fee/resource limits are acceptable

5. **Sign offline**
   Sign the XDR with the approved mainnet deployer key on the offline/controlled system. Example (hardware/key managed outside CI):
   ```bash
   stellar tx sign \
     --sign-with-key <OFFLINE_SIGNER_REFERENCE> \
     --network mainnet \
     --xdr "$(cat unsigned-mainnet-deploy.xdr)" \
     > signed-mainnet-deploy.xdr
   ```
   Use your organization's approved signer method (`--sign-with-key`, hardware wallet flow, or HSM-backed process). Do not use CI secrets.

6. **Submit from a networked machine (after signing)**
   ```bash
   stellar tx send --network mainnet --xdr "$(cat signed-mainnet-deploy.xdr)"
   ```
   Capture the transaction hash, ledger, and resulting contract ID.

7. **Post-deploy verification**
   - Verify deployed contract Wasm hash matches the artifact hash.
   - Record contract ID, Wasm SHA-256, tx hash, signer identity (role, not secret), and approving reviewers in release notes.
   - Run post-deploy invariant/health checks per `docs/RELEASING.md`.

## Controls Checklist

- [ ] Mainnet keys are not present in GitHub Actions secrets, variables, or workflow files.
- [ ] `mainnet-release` GitHub environment requires maintainer approval.
- [ ] `.github/workflows/` changes require CODEOWNERS review.
- [ ] Unsigned XDR was decoded and reviewed before signing.
- [ ] Signed transaction was submitted only after human approval.
