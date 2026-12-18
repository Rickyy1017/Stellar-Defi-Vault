import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Address, Keypair, StrKey, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { decodeHistoryEvent, deduplicateClaims } from "./export-history.js";

const user = Keypair.random().publicKey();
const sender = Keypair.random().publicKey();
const stake = StrKey.encodeContract(Buffer.alloc(32, 1));
const reward = StrKey.encodeContract(Buffer.alloc(32, 2));
const symbol = (name: string) => xdr.ScVal.scvSymbol(name);
const address = (id: string) => Address.fromString(id).toScVal();

function event(id: string, topic: xdr.ScVal[], data: xdr.ScVal[], operationIndex = 1): rpc.Api.EventResponse {
  return { id, txHash: "transaction", type: "contract", ledger: 10, ledgerClosedAt: "2026-12-18T00:00:00Z",
    transactionIndex: 1, operationIndex, inSuccessfulContractCall: true, topic, value: xdr.ScVal.scvVec(data) };
}

test("decodes raw quantities, including an incoming transfer with the sender in the topic", () => {
  const raw = 123456789123456789n;
  const deposit = event("deposit", [symbol("deposit"), address(user)], [nativeToScVal(raw, { type: "i128" })]);
  const transfer = event("transfer", [symbol("pos_xfer"), address(sender)],
    [address(user), nativeToScVal(raw, { type: "i128" })]);
  assert.equal(decodeHistoryEvent(deposit, user, stake, reward)[0].amount, raw);
  assert.deepEqual(decodeHistoryEvent(transfer, user, stake, reward),
    [{ kind: "transfer", token: stake, amount: raw, stakeDelta: raw, counterparty: sender }]);
  assert.equal(decodeHistoryEvent({ ...transfer, inSuccessfulContractCall: false }, user, stake, reward).length, 0);
});

test("uses claim receipts and retains unrelated older claim events", () => {
  const legacy = event("legacy", [symbol("claimed"), address(user)], [nativeToScVal(10n, { type: "i128" })]);
  const receipt = event("receipt", [symbol("clm_rcpt"), address(user)], [
    xdr.ScVal.scvU32(1), nativeToScVal(10n, { type: "i128" }), address(reward), xdr.ScVal.scvU32(10),
    address(user), nativeToScVal(1n, { type: "i128" }),
  ]);
  const older = { ...legacy, id: "older", operationIndex: 2 };
  const decoded = deduplicateClaims([legacy, receipt, older].map((item) => ({
    event: item, rows: decodeHistoryEvent(item, user, stake, reward),
  })));
  assert.deepEqual(decoded.map(({ rows }) => rows.map(({ kind, amount }) => [kind, amount])),
    [[], [["claim", 10n], ["fee", -1n]], [["claim", 10n]]]);
});
