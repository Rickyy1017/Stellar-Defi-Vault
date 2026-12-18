#!/usr/bin/env tsx
/**
 * Example script: wrap a user-signed `deposit` transaction in a sponsor-signed
 * Stellar fee-bump transaction so the user pays 0 XLM in fees.
 *
 * Usage:
 *   CONTRACT_ID=C... USER_SECRET=S... SPONSOR_SECRET=S... AMOUNT=10000000 \
 *     npx tsx scripts/fee-bump-deposit.ts
 */

import {
  Contract,
  FeeBumpTransaction,
  Keypair,
  Networks,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import { RpcClient } from "./rpc.js";

function requiredEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) {
    throw new Error(`${name} environment variable is required`);
  }
  return val;
}

async function buildUserSignedDeposit(
  server: RpcClient,
  contractId: string,
  user: Keypair,
  amount: bigint,
  networkPassphrase: string,
): Promise<Transaction> {
  const userAccount = await server.getAccount(user.publicKey());
  const contract = new Contract(contractId);

  const rawTx = new TransactionBuilder(userAccount, {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(
      contract.call(
        "deposit",
        nativeToScVal(user.publicKey(), { type: "address" }),
        nativeToScVal(amount, { type: "i128" }),
        xdr.ScVal.scvVoid(),
      ),
    )
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(rawTx);
  prepared.sign(user);
  return prepared;
}

function wrapInFeeBump(
  innerTx: Transaction,
  sponsor: Keypair,
  maxFeeStroops: string,
  networkPassphrase: string,
): FeeBumpTransaction {
  const innerFee = BigInt(innerTx.fee);
  const cap = BigInt(maxFeeStroops);
  if (innerFee > cap) {
    throw new Error(
      `Inner tx fee (${innerFee}) exceeds sponsor maxFee cap (${cap})`,
    );
  }

  const feeBump = TransactionBuilder.buildFeeBumpTransaction(
    sponsor,
    maxFeeStroops,
    innerTx,
    networkPassphrase,
  );
  feeBump.sign(sponsor);
  return feeBump;
}

async function main(): Promise<void> {
  const contractId = requiredEnv("CONTRACT_ID");
  const user = Keypair.fromSecret(requiredEnv("USER_SECRET"));
  const sponsor = Keypair.fromSecret(requiredEnv("SPONSOR_SECRET"));
  const amount = BigInt(process.env.AMOUNT ?? "10000000");
  const maxFeeStroops = process.env.MAX_SPONSOR_FEE ?? "500000";
  const rpcUrl =
    process.env.RPC_URL?.trim() ?? "https://soroban-testnet.stellar.org";
  const networkPassphrase =
    process.env.NETWORK_PASSPHRASE?.trim() ?? Networks.TESTNET;

  const server = new RpcClient(rpcUrl);

  console.log(`Building user-signed deposit (${amount} stroops) for ${user.publicKey()}...`);
  const innerTx = await buildUserSignedDeposit(
    server,
    contractId,
    user,
    amount,
    networkPassphrase,
  );

  console.log(`Wrapping inner tx in fee-bump sponsored by ${sponsor.publicKey()} (maxFee=${maxFeeStroops})...`);
  const feeBumpTx = wrapInFeeBump(
    innerTx,
    sponsor,
    maxFeeStroops,
    networkPassphrase,
  );

  const confirmed = await server.submit(feeBumpTx);
  console.log(`Confirmed in ledger ${confirmed.ledger} (hash: ${feeBumpTx.hash().toString("hex")})`);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
