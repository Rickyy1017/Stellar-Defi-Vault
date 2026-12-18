import { AlbedoModule } from "@creit.tech/stellar-wallets-kit/modules/albedo";
import { LobstrModule } from "@creit.tech/stellar-wallets-kit/modules/lobstr";
import { VarialModule } from "@creit.tech/stellar-wallets-kit/modules/varial";
import { xBullModule } from "@creit.tech/stellar-wallets-kit/modules/xbull";
import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { Keypair, Networks, StrKey, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { buildAndSubmitDeposit } from "./sponsor-mode";

const passphrase = import.meta.env.VITE_STELLAR_NETWORK_PASSPHRASE?.trim() || Networks.TESTNET;
const rpcUrl = import.meta.env.VITE_STELLAR_RPC_URL?.trim() ||
  (passphrase === Networks.TESTNET ? "https://soroban-testnet.stellar.org" : "");
const wallet = document.querySelector<HTMLButtonElement>("#wallet")!;
const walletAddress = document.querySelector("#wallet-address")!;
const deposit = document.querySelector<HTMLButtonElement>("#deposit")!;
const form = document.querySelector<HTMLFormElement>("#deposit-form")!;
const contract = document.querySelector<HTMLInputElement>("#contract-id")!;
const input = document.querySelector<HTMLInputElement>("#amount")!;
const sponsor = document.querySelector<HTMLInputElement>("#sponsor-mode-toggle")!;
const sponsorRow = document.querySelector<HTMLElement>("#sponsor-url-row")!;
const sponsorUrl = document.querySelector<HTMLInputElement>("#sponsor-url")!;
const status = document.querySelector("#status")!;
let address: string | undefined;

StellarWalletsKit.init({ modules: [new VarialModule(), new LobstrModule(), new xBullModule(), new AlbedoModule()] });
const moduleNetwork = Object.values(Networks).find((network) => network === passphrase);
if (moduleNetwork) StellarWalletsKit.setNetwork(moduleNetwork);

async function assertWalletNetwork() {
  // Some wallets accept the requested network at signing time but have no network getter.
  if (!StellarWalletsKit.selectedModule.getNetwork) return;
  const current = await StellarWalletsKit.getNetwork().catch((error: unknown) => {
    if (error && typeof error === "object" && "code" in error && error.code === -3 &&
        "message" in error && typeof error.message === "string" && error.message.includes("getNetwork")) {
      return undefined;
    }
    throw error;
  });
  if (current && current.networkPassphrase !== passphrase) {
    throw new Error("Switch your wallet to the configured Stellar network and try again.");
  }
}

wallet.addEventListener("click", async () => {
  wallet.disabled = deposit.disabled = true;
  address = undefined;
  walletAddress.textContent = "";
  status.textContent = "";
  try {
    const connected = await StellarWalletsKit.authModal();
    await assertWalletNetwork();
    address = connected.address;
    walletAddress.textContent = address;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Wallet connection was canceled or unavailable.";
  } finally {
    wallet.textContent = address ? "Change wallet" : "Connect wallet";
    wallet.disabled = false;
    deposit.disabled = !address;
  }
});

sponsor.addEventListener("change", () => {
  sponsorRow.hidden = !sponsor.checked;
  sponsorUrl.required = sponsor.checked;
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!address) return;
  const user = address;
  const contractId = contract.value.trim();
  const amount = BigInt(input.value);
  if (!rpcUrl || !moduleNetwork) {
    status.textContent = "Configure a supported Stellar network and its RPC URL.";
    return;
  }
  if (!StrKey.isValidContract(contractId) || amount <= 0n || amount >= 2n ** 127n) {
    status.textContent = "Enter a valid vault contract ID and a positive amount in token base units.";
    return;
  }
  wallet.disabled = deposit.disabled = true;
  status.textContent = "Preparing deposit…";
  try {
    await assertWalletNetwork();
    const result = await buildAndSubmitDeposit({
      contractId, userPublicKey: user, amount, rpcUrl, networkPassphrase: passphrase,
      sponsorshipMode: sponsor.checked ? "fee-bump" : "none",
      sponsorEndpoint: sponsor.checked ? sponsorUrl.value.trim() : undefined,
      async signTransaction(unsignedXdr) {
        status.textContent = "Approve the deposit in your wallet.";
        const { signedTxXdr } = await StellarWalletsKit.signTransaction(unsignedXdr, {
          address: user, networkPassphrase: passphrase,
        }).catch(() => { throw new Error("Signature was declined or unavailable. Check the wallet and try again."); });
        const unsigned = TransactionBuilder.fromXdr(unsignedXdr, passphrase);
        const signed = TransactionBuilder.fromXdr(signedTxXdr, passphrase);
        const expectedHash = unsigned.hash();
        const signer = Keypair.fromPublicKey(user);
        if (!(signed instanceof Transaction) ||
            !signed.hash().every((byte, index) => byte === expectedHash[index]) ||
            !signed.signatures.some((signature) => signer.verify(expectedHash, signature.signature))) {
          throw new Error("The wallet returned a signature for a different account, transaction, or network.");
        }
        status.textContent = "Submitting deposit…";
        return signedTxXdr;
      },
    });
    status.textContent = `Submitted transaction ${result.hash}`;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Deposit failed. Check the wallet and try again.";
  } finally {
    wallet.disabled = deposit.disabled = false;
  }
});
