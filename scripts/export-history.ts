#!/usr/bin/env tsx
import { parseArgs } from "node:util";
import {
  Account, Address, Contract, Networks, StrKey, TransactionBuilder, rpc, scValToNative,
} from "@stellar/stellar-sdk";
import { RpcClient } from "./rpc.js";

interface HistoryRow {
  kind: "deposit" | "withdrawal" | "claim" | "fee" | "transfer";
  token: string;
  amount: bigint;
  stakeDelta: bigint;
  counterparty?: string;
  claimId?: number;
}

const usage = "CONTRACT_ID=C... npm run export-history -- --address G... --from YYYY-MM-DD --to YYYY-MM-DD";

function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected an event address or symbol");
  return value;
}

function amount(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  throw new Error("Expected an integer amount in the vault event");
}

export function decodeHistoryEvent(
  event: rpc.Api.EventResponse,
  user: string,
  stakeToken: string,
  rewardToken: string,
): HistoryRow[] {
  if (!event.inSuccessfulContractCall) return [];
  const [name, owner, second] = event.topic.map(scValToNative);
  if (!["deposit", "dep_from", "withdraw", "emg_wdraw", "claimed", "clm_rcpt",
    "claim_fee_collected", "fee_dist", "pos_xfer", "pos_xf_rw"].includes(name)) return [];

  const data: unknown = scValToNative(event.value);
  if (!Array.isArray(data)) throw new Error(`Unexpected payload for event ${event.id}`);
  if (name === "dep_from" && data[0] === user) {
    return [{ kind: "deposit", token: stakeToken, amount: amount(data[1]), stakeDelta: amount(data[1]), counterparty: text(second) }];
  }
  if (name === "claim_fee_collected" && data[0] === user) {
    return [{ kind: "fee", token: rewardToken, amount: -amount(data[2]), stakeDelta: 0n }];
  }
  if ((name === "pos_xfer" || name === "pos_xf_rw") && (owner === user || data[0] === user)) {
    const outgoing = owner === user;
    const delta = (outgoing ? -1n : 1n) * amount(data[1]);
    return [{ kind: "transfer", token: stakeToken, amount: delta, stakeDelta: delta, counterparty: text(outgoing ? data[0] : owner) }];
  }
  if (owner !== user) return [];
  switch (name) {
    case "deposit":
      return [{ kind: "deposit", token: stakeToken, amount: amount(data[0]), stakeDelta: amount(data[0]) }];
    case "withdraw":
    case "emg_wdraw": {
      const withdrawn = amount(data[name === "withdraw" ? 1 : 0]);
      return [{ kind: "withdrawal", token: stakeToken, amount: -withdrawn, stakeDelta: -withdrawn }];
    }
    case "clm_rcpt": {
      const claimId = Number(amount(data[0]));
      if (!Number.isSafeInteger(claimId) || claimId <= 0) throw new Error("Invalid claim receipt ID");
      const token = text(data[2]);
      const fee = amount(data[5]);
      const claim: HistoryRow = { kind: "claim", token, amount: amount(data[1]), stakeDelta: 0n, counterparty: text(data[4]), claimId };
      return fee ? [claim, { kind: "fee", token, amount: -fee, stakeDelta: 0n, claimId }] : [claim];
    }
    case "claimed":
      return [{ kind: "claim", token: rewardToken, amount: amount(data[0]), stakeDelta: 0n }];
    case "fee_dist":
      return [{ kind: "fee", token: stakeToken, amount: amount(data[0]), stakeDelta: 0n }];
    default:
      return [];
  }
}

type DecodedEvent = { event: rpc.Api.EventResponse; rows: HistoryRow[] };

/** Receipt-aware contracts also emit the legacy claim event for the same payment. */
export function deduplicateClaims(events: DecodedEvent[]): DecodedEvent[] {
  const receiptPayments = new Map<string, number>();
  const key = (event: rpc.Api.EventResponse, row: HistoryRow) =>
    `${event.txHash}:${event.operationIndex}:${row.amount}`;
  for (const { event, rows } of events) {
    for (const row of rows) {
      if (row.kind === "claim" && row.claimId !== undefined) {
        const receipt = key(event, row);
        receiptPayments.set(receipt, (receiptPayments.get(receipt) ?? 0) + 1);
      }
    }
  }
  return events.map(({ event, rows }) => ({
    event,
    rows: rows.filter((row) => {
      if (row.kind !== "claim" || row.claimId !== undefined) return true;
      const legacy = key(event, row);
      const matches = receiptPayments.get(legacy) ?? 0;
      if (matches === 0) return true;
      receiptPayments.set(legacy, matches - 1);
      return false;
    }),
  }));
}

function timestamp(input: string): number {
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(input)) {
    throw new Error("Use a UTC date or an ISO timestamp with a time zone");
  }
  const value = Date.parse(input);
  if (!Number.isFinite(value) || new Date(Date.parse(input.slice(0, 10))).toISOString().slice(0, 10) !== input.slice(0, 10)) {
    throw new Error(`Invalid date ${input}`);
  }
  return value;
}

function csv(fields: (bigint | number | string | undefined)[]): string {
  return fields.map((field) => {
    const value = field?.toString() ?? "";
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  }).join(",");
}

async function main() {
  const { formatAmount } = await import("../packages/sdk/src/amount.js");
  const { values } = parseArgs({ options: {
    address: { type: "string" }, from: { type: "string" }, to: { type: "string" },
    help: { type: "boolean" },
  } });
  if (values.help) { console.log(usage); return; }
  const user = values.address ?? "";
  const vaultId = process.env.CONTRACT_ID ?? "";
  if (!StrKey.isValidEd25519PublicKey(user) || !StrKey.isValidContract(vaultId) || !values.from || !values.to) {
    throw new Error(usage);
  }
  const from = timestamp(values.from);
  const to = timestamp(values.to);
  if (to <= from) throw new Error("--to must be after --from (exclusive)");
  const passphrase = process.env.NETWORK_PASSPHRASE ?? Networks.TESTNET;
  if (passphrase !== Networks.TESTNET && !process.env.RPC_URL && !process.env.RPC_URLS) {
    throw new Error("Configure RPC_URL or RPC_URLS when selecting a different network");
  }
  const client = new RpcClient(process.env.RPC_URL ?? (process.env.RPC_URLS ? undefined : "https://soroban-testnet.stellar.org"));
  const network = await client.read((server) => server.getNetwork());
  if (network.passphrase !== passphrase) throw new Error("RPC network does not match NETWORK_PASSPHRASE");
  const vault = new Contract(vaultId);
  const address = Address.fromString(user).toScVal();
  async function simulate(contract: Contract, method: string, ...args: typeof address[]) {
    const tx = new TransactionBuilder(new Account(user, "0"), { fee: "100", networkPassphrase: passphrase })
      .addOperation(contract.call(method, ...args)).setTimeout(30).build();
    const response = await client.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(response) || !response.result) throw new Error(`Simulation failed for ${method}`);
    return { value: scValToNative(response.result.retval) as unknown, ledger: response.latestLedger };
  }
  const [stake, reward, latest] = await Promise.all([
    simulate(vault, "get_stake_token"), simulate(vault, "get_reward_token"), client.getLatestLedger(),
  ]);
  const stakeToken = text(stake.value);
  const rewardToken = text(reward.value);
  const retention = await client.read((server) => server.getLedgers({
    startLedger: latest.sequence, pagination: { limit: 1 },
  }));
  if (from < retention.oldestLedgerCloseTime * 1_000) {
    throw new Error("Requested history starts before this RPC's retained ledgers. Use an archival endpoint or a later --from.");
  }

  const events: DecodedEvent[] = [];
  const seen = new Set<string>();
  const filters = [{ type: "contract" as const, contractIds: [vaultId] }];
  let cursor: string | undefined;
  while (true) {
    const page: rpc.Api.GetEventsResponse = await client.getEvents(cursor
      ? { cursor, filters, limit: 200 }
      : { startLedger: retention.oldestLedger, endLedger: latest.sequence + 1, filters, limit: 200 });
    for (const event of page.events) {
      if (event.ledger > latest.sequence || seen.has(event.id)) continue;
      seen.add(event.id);
      const rows = decodeHistoryEvent(event, user, stakeToken, rewardToken);
      if (rows.length) events.push({ event, rows });
    }
    if (!page.events.length || (page.events.at(-1)?.ledger ?? 0) > latest.sequence) break;
    if (!page.cursor || page.cursor === cursor) throw new Error("RPC event pagination did not advance");
    cursor = page.cursor;
  }

  const rows = deduplicateClaims(events).flatMap(({ event, rows }) => rows.map((row) => ({ event, row })));
  const receipts = new Set(rows.flatMap(({ row }) => row.claimId === undefined ? [] : [row.claimId]));
  const retainedPosition = rows.reduce((total, { row }) => total + row.stakeDelta, 0n);
  const retainedClaims = rows.reduce((total, { row }) => row.kind === "claim" && row.token === rewardToken ? total + row.amount : total, 0n);
  const [position, lifetime, claimCount] = await Promise.all([
    simulate(vault, "position_of", address),
    simulate(vault, "staking_efficiency_score", address),
    simulate(vault, "get_claim_count", address),
  ]);
  const currentPosition = position.value == null ? 0n : amount((position.value as { amount: unknown }).amount);
  const lifetimeClaimed = amount((lifetime.value as { total_claimed: unknown }).total_claimed);
  const completeReceipts = BigInt(receipts.size) === amount(claimCount.value);
  const lifetimeAvailable = lifetimeClaimed > 0n || retainedClaims === 0n && amount(claimCount.value) === 0n;
  const comparable = [position, lifetime, claimCount].every((item) => item.ledger === latest.sequence);
  const reconciled = comparable && currentPosition === retainedPosition && lifetimeAvailable &&
    retainedClaims === lifetimeClaimed && completeReceipts;
  console.error(`Reconciliation ${reconciled ? "matched" : "inconclusive or mismatched"} at ledger ${latest.sequence}: position ${retainedPosition}/${currentPosition}, claims ${retainedClaims}/${lifetimeAvailable ? lifetimeClaimed : "unavailable"}, receipts ${receipts.size}/${claimCount.value}`);
  if (!reconciled) process.exitCode = 2;

  const output = rows.filter(({ event }) => {
    const closed = Date.parse(event.ledgerClosedAt);
    if (!Number.isFinite(closed)) throw new Error(`Invalid ledger close timestamp for event ${event.id}`);
    return closed >= from && closed < to;
  });
  const tokens = [...new Set(output.map(({ row }) => row.token))];
  const decimals = new Map(await Promise.all(tokens.map(async (token) => [
    token, Number(amount((await simulate(new Contract(token), "decimals")).value)),
  ] as const)));
  const lines = output.map(({ event, row }) => csv([
    event.ledger, event.ledgerClosedAt, event.txHash, event.id, row.kind, row.token,
    row.amount, formatAmount(row.amount, decimals.get(row.token)!), row.counterparty, row.claimId,
  ]));
  console.log(["ledger,ledger_closed_at,transaction_hash,event_id,kind,token,amount_raw,amount_decimal,counterparty,claim_id", ...lines].join("\n"));
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
