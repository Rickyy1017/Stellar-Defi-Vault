import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Account,
  Keypair,
  StrKey,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import { run, settings } from "./index";

const env = {
  VAULT_ID: StrKey.encodeContract(Buffer.alloc(32, 1)),
  KEEPER_PUBLIC: Keypair.random().publicKey(),
  KEEPER_SECRET: "unreadable sentinel",
};
function fixture(values: unknown[], topic?: string) {
  const c = settings(env, ["--dry-run"]);
  const event = {
    inSuccessfulContractCall: () => true,
    event: () => ({
      contractId: () => Buffer.alloc(32, 1),
      body: () => ({
        v0: () => ({ topics: () => [xdr.ScVal.scvSymbol(topic!)] }),
      }),
    }),
  };
  Object.assign(c.server, {
    getAccount: async () => new Account(c.account, "1"),
    getContractData: async () => ({
      liveUntilLedgerSeq: 200,
      val: {
        contractData: () => ({ val: () => nativeToScVal(values.shift()) }),
      },
    }),
    getLatestLedger: async () => ({ sequence: 100 }),
    simulateTransaction: async () => {
      assert.ok(values.length);
      return {
        _parsed: true,
        transactionData: {},
        events: topic ? [event] : [],
        result: { retval: nativeToScVal(values.shift()) },
      };
    },
    sendTransaction: () => assert.fail("dry run submitted"),
  });
  return c;
}

test("TTL, snapshot and skim only run when needed", async () => {
  assert.equal(await run(fixture([100]), "ttl"), "skip");
  assert.equal(await run(fixture([101, null]), "ttl"), "dry-run");
  assert.equal(await run(fixture([false]), "snapshot"), "skip");
  assert.equal(await run(fixture([true]), "snapshot"), "dry-run");
  assert.equal(await run(fixture([0]), "skim"), "skip");
  assert.equal(await run(fixture([1, null]), "skim"), "dry-run");
});
test("queue and compound require actual simulated activity", async () => {
  assert.equal(await run(fixture([env.KEEPER_PUBLIC, null]), "queue"), "skip");
  assert.equal(
    await run(fixture([env.KEEPER_PUBLIC, null], "wq_proc"), "queue"),
    "dry-run",
  );
  assert.equal(
    await run(fixture([false]), "compound", env.KEEPER_PUBLIC),
    "skip",
  );
  assert.equal(
    await run(
      fixture([true, 2, null], "compounded"),
      "compound",
      env.KEEPER_PUBLIC,
    ),
    "dry-run",
  );
  await assert.rejects(run(fixture(["other"]), "queue"), /admin/);
});
test("invalid options fail closed", () => {
  assert.throws(() => settings(env, ["--submit", "--dry-run"]));
  assert.throws(() => settings({ ...env, INTERVAL_MS: "0" }, []));
  assert.throws(() => settings({ ...env, TASKS: "compound" }, []));
});
