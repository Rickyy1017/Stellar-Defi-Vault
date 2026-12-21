# Stellar Contract Build Verification (SEP-55)

Third parties can verify the repository and commit associated with deployed
Stellar contract WASM through SEP-55 build metadata and GitHub build
attestations.

The SEP-55 draft is 0.4.1 (status: Draft). Stellar CLI 23.0.1 and newer
support `stellar contract info build`, which reads contract build metadata
and looks up the corresponding GitHub attestation.

## Verify a deployed contract

1. Obtain the deployed WASM hash:

   ```sh
   stellar contract info hash --contract-id <CONTRACT_ID> --network <network>
   ```

2. Query SEP-55 build information:

   ```sh
   stellar contract info build \
     --wasm-hash <DEPLOYED_WASM_HASH> \
     --network <network>
   ```

   Alternatively, pass `--contract-id <CONTRACT_ID>` when Stellar CLI is
   configured for the target network.

3. Confirm that the returned source repository is
   `github:Rickyy1017/Stellar-Defi-Vault`, the subject digest is the deployed
   hash, and the attested GitHub commit matches the release commit.

The SEP-55 metadata key is `source_repo=github:Rickyy1017/Stellar-Defi-Vault`.
Do not treat attestation presence as a source-code or security audit. Review
the workflow, repository commit, WASM subject digest, and contract behavior
independently.

## Release workflow verification

Tag releases require `DEPLOYED_WASM_HASH` as a repository variable. A manual
release-dispatch also accepts `deployed_wasm_hash` and verifies that hash
against GitHub attestations. The workflow fails if the hash is absent or
Stellar CLI cannot verify its attestation/build metadata.
