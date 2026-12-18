import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Account, Keypair, Networks, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { retryRpc, rpcUrls, submitAndConfirm, TransactionStatusUnknown } from "./rpc.js";

const wait = async () => {};
const signer = Keypair.random();
const transaction = new TransactionBuilder(new Account(signer.publicKey(), "0"), {
  fee: "100", networkPassphrase: Networks.TESTNET,
}).addOperation(Operation.manageData({ name: "fixture", value: "test" })).setTimeout(30).build();
transaction.sign(signer);
const hash = transaction.hash().toString("hex");
const ledgerState = { txHash: hash, latestLedger: 10, latestLedgerCloseTime: 0, oldestLedger: 1, oldestLedgerCloseTime: 0 };
const missing = { status: rpc.Api.GetTransactionStatus.NOT_FOUND, ...ledgerState } as const;

test("fails over ordered endpoints after rate limits and network timeouts", async () => {
  const calls: string[] = [];
  const attempts: number[] = [];
  const endpoints = rpcUrls("primary", " primary, backup, last ");
  const result = await retryRpc(endpoints, async (url) => {
    calls.push(url);
    if (url === "primary") throw { response: { status: 429 } };
    if (url === "backup") throw { code: "ETIMEDOUT" };
    return "healthy";
  }, async (ms) => { attempts.push(ms); });
  assert.equal(result, "healthy");
  assert.deepEqual(calls, ["primary", "backup", "last"]);
  assert.ok(attempts[0] < 250 && attempts[1] < 500);
});

test("rejects permanent errors without retrying", async () => {
  let calls = 0;
  const badRequest = { status: 400 };
  await assert.rejects(retryRpc(["primary", "backup"], async () => {
    calls++;
    throw badRequest;
  }, wait), (error) => error === badRequest);
  assert.equal(calls, 1);
});

test("polls the locally derived transaction hash after an ambiguous send", async () => {
  let sends = 0;
  let polls = 0;
  await assert.rejects(submitAndConfirm(transaction, async () => {
    sends++;
    throw { code: "ETIMEDOUT" };
  }, async (id) => {
    assert.equal(id, hash);
    polls++;
    if (polls === 1) throw { response: { status: 503 } };
    return missing;
  }, { polls: 3, wait }), (error) => error instanceof TransactionStatusUnknown && error.hash === hash);
  assert.equal(sends, 1);
  assert.equal(polls, 3);
});

test("classifies protocol rejection as failed without polling", async () => {
  await assert.rejects(submitAndConfirm(transaction, async () => ({ status: "ERROR" }),
    async () => assert.fail("Rejected transactions must not be polled")), /failed \(submission rejected\)/);
});
