import {
  Address,
  StrKey,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { setTimeout as sleep } from "node:timers/promises";

const tasks = ["ttl", "skim", "snapshot", "queue", "compound"] as const;
type Task = (typeof tasks)[number];
type Settings = ReturnType<typeof settings>;
const log = (event: string, data: object) =>
  console.log(
    JSON.stringify({ time: new Date().toISOString(), event, ...data }),
  );

function positive(value: string, name: string) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647)
    throw Error("Invalid " + name);
  return n;
}

export function settings(env: NodeJS.ProcessEnv, args: string[]) {
  if (
    args.some((arg) => !["--once", "--submit", "--dry-run"].includes(arg)) ||
    (args.includes("--submit") && args.includes("--dry-run"))
  )
    throw Error("Invalid options");
  const submit = args.includes("--submit");
  const selected = (env.TASKS ?? "ttl,snapshot").split(",") as Task[];
  if (selected.some((t) => !tasks.includes(t))) throw Error("Unknown task");
  const users = [...new Set(env.USERS?.split(",").filter(Boolean) ?? [])];
  if (selected.includes("compound") && !users.length)
    throw Error("Set USERS for compound");
  users.forEach((user) => Address.fromString(user));
  const account = Keypair.fromPublicKey(env.KEEPER_PUBLIC ?? "").publicKey();
  const signer = submit
    ? Keypair.fromSecret(env.KEEPER_SECRET ?? "")
    : undefined;
  if (signer && signer.publicKey() !== account)
    throw Error("Keeper key mismatch");
  const contract = new Contract(env.VAULT_ID ?? "");
  const interval = positive(env.INTERVAL_MS ?? "600000", "INTERVAL_MS");
  const batch = positive(env.QUEUE_BATCH ?? "5", "QUEUE_BATCH");
  const minimum = positive(env.MIN_AMOUNT ?? "1", "MIN_AMOUNT");
  const network = env.NETWORK_PASSPHRASE ?? Networks.TESTNET;
  if (network !== Networks.TESTNET && !env.RPC_URL) throw Error("Set RPC_URL");
  const server = new rpc.Server(
    env.RPC_URL ?? "https://soroban-testnet.stellar.org",
  );
  return {
    selected,
    users,
    account,
    signer,
    contract,
    interval,
    batch,
    minimum,
    network,
    server,
  };
}

export async function run(c: Settings, task: Task, user?: string) {
  const { server, account, contract, signer } = c;
  const caller = Address.fromString(account).toScVal();
  const simulate = async (name: string, ...args: xdr.ScVal[]) => {
    const tx = new TransactionBuilder(await server.getAccount(account), {
      fee: "100",
      networkPassphrase: c.network,
    })
      .addOperation(contract.call(name, ...args))
      .setTimeout(90)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (
      !rpc.Api.isSimulationSuccess(sim) ||
      rpc.Api.isSimulationRestore(sim) ||
      !sim.result
    )
      throw Error("Simulation unavailable: " + name);
    return { tx, sim, value: scValToNative(sim.result.retval) };
  };
  let plan;
  switch (task) {
    case "ttl": {
      const threshold = (await simulate("get_ttl_extension_threshold")).value;
      const entry = await server.getContractData(
        contract,
        xdr.ScVal.scvLedgerKeyContractInstance(),
      );
      if (entry.liveUntilLedgerSeq == null || !(threshold > 0))
        throw Error("Missing TTL data");
      if (
        entry.liveUntilLedgerSeq - (await server.getLatestLedger()).sequence >=
        threshold
      )
        return "skip";
      plan = await simulate("extend_contract_ttl", caller);
      break;
    }
    case "snapshot":
      plan = await simulate("take_share_price_snapshot");
      if (plan.value !== true) return "skip";
      break;
    case "skim":
      if (
        BigInt((await simulate("get_skimmable_donations")).value) <
        BigInt(c.minimum)
      )
        return "skip";
      plan = await simulate("skim_donations");
      break;
    case "queue":
      if ((await simulate("get_admin")).value !== account)
        throw Error("Queue requires admin");
      plan = await simulate(
        "process_withdrawal_queue",
        caller,
        nativeToScVal(c.batch, { type: "u32" }),
      );
      break;
    case "compound": {
      const owner = Address.fromString(user!).toScVal();
      // Same persistent opt-in key as vault_extensions_502_505::compound.
      const optIn = await server.getContractData(
        contract,
        xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("auto_comp"), owner]),
      );
      if (scValToNative(optIn.val.contractData().val()) !== true) return "skip";
      if (
        BigInt((await simulate("calc_pending_reward", owner)).value) <
        BigInt(c.minimum)
      )
        return "skip";
      plan = await simulate("compound", owner);
      break;
    }
  }
  if (task === "queue" || task === "compound") {
    const topic = task === "queue" ? "wq_proc" : "compounded";
    const changed = plan.sim.events.some((event) => {
      const e = event.event();
      const id = e.contractId();
      return (
        event.inSuccessfulContractCall() &&
        Buffer.isBuffer(id) &&
        id.equals(StrKey.decodeContract(contract.contractId())) &&
        e
          .body()
          .v0()
          .topics()
          .some((t) => scValToNative(t) === topic)
      );
    });
    if (!changed) return "skip";
  }
  if (!signer) return "dry-run";
  const tx = rpc.assembleTransaction(plan.tx, plan.sim).build();
  tx.sign(signer);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") throw Error("Submission " + sent.status);
  log("pending", { task, user, hash: sent.hash });
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    const result = await server.getTransaction(sent.hash);
    if (result.status === "SUCCESS") return "confirmed";
    if (result.status === "FAILED") throw Error("Transaction failed");
  }
  throw Error("Confirmation timeout");
}

async function main() {
  let config;
  try {
    config = settings(process.env, process.argv.slice(2));
  } catch {
    log("invalid_config", {});
    process.exitCode = 2;
    return;
  }
  do {
    let failed = false;
    for (const task of config.selected) {
      for (const user of task === "compound" ? config.users : [undefined]) {
        try {
          log(await run(config, task, user), { task, user });
        } catch (err) {
          failed = true;
          const message = err instanceof Error ? err.message : "";
          log("failed", {
            task,
            user,
            reason:
              /^(Simulation unavailable: \w+|Queue requires admin|Transaction failed|Confirmation timeout)$/.test(
                message,
              )
                ? message
                : "Check contract ABI, RPC and authorization",
          });
        }
      }
    }
    if (process.argv.includes("--once")) {
      process.exitCode = failed ? 1 : 0;
      return;
    }
    await sleep(config.interval);
  } while (true);
}

if (require.main === module) void main();
