# Example vault deposit

Run `npm ci` and `npm run dev` from this directory. Open the displayed address
and choose **Connect wallet**. The Stellar Wallets Kit v2 modal offers Varial
(formerly Freighter), LOBSTR, xBull, and Albedo.

The example defaults to Stellar Testnet at `https://soroban-testnet.stellar.org`.
Copy `.env.example` to `.env` to configure the public RPC URL and network
passphrase. Set the wallet to the same network before signing. Some wallets
support only specific networks.

Enter a vault ID and an amount in the stake token's base units. With fee-bump
sponsorship selected, the wallet signs the inner deposit and the configured
relayer receives the signed XDR. See [Fee-bump sponsorship](../../docs/SPONSORSHIP.md).

The production build and wallet API integration were checked locally. Live
wallet connections and deposit approvals require browser wallets and remain
untested.
