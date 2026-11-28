import { test } from "node:test";
import assert from "node:assert/strict";
import { QLEDGER_MAX_POST_BYTES, qledgerWithdrawalProof, qledgerWithdrawalsRoot, signQledgerTx, encodeQledgerTx } from "@qorechain/rdk";
import { runScenario } from "../src/scenario.js";
import { rand, pharmacyKeys, watchtowerKeys } from "../src/crypto.js";
import { encodeRegistration, decodeRegistration, encodeReport, parseReport, verifyReportSignature, openReport } from "../src/report.js";
import { decodeAlert, encodeAlert, verifyAlert } from "../src/alert.js";
import { LocalQoreChain, verifyWithdrawalPath } from "../src/localchain.js";
import { Operator } from "../src/operator.js";
import { Watchtower } from "../src/watchtower.js";
import { td } from "../src/bytes.js";

const env = { chainId: "qorechain-diana", rollupId: "pharmawatch-test" };
const wtAddr = "qor1watchtower";
const wt = watchtowerKeys(rand(32), rand(64));
const recips = [{ member: wtAddr, encapsulationKey: wt.kemPublicKey }];
const body = { drug: "Amoxicillin 500 mg", lot: "AMX-1", reaction: "severe skin reaction", severity: "serious", ageBand: "18-39", sex: "F", onsetDays: 2, caseRef: "SYN-1" };

test("registration proves key possession and is bound to the rollup", () => {
  const k = pharmacyKeys(rand(32));
  const post = encodeRegistration(env, k, "Test Pharmacy");
  assert.equal(decodeRegistration(env, post).label, "Test Pharmacy");
  assert.equal(decodeRegistration({ ...env, rollupId: "other" }, post), null);
});

test("report: public part reveals no case data, fits the post limit, opens only for the watchtower", () => {
  const k = pharmacyKeys(rand(32));
  const { post } = encodeReport(env, k, body, recips);
  assert.ok(post.length <= QLEDGER_MAX_POST_BYTES);
  const raw = td.decode(post);
  for (const s of ["AMX-1", "Amoxicillin", "skin", "SYN-1", "18-39"]) assert.ok(!raw.includes(s), `leaks ${s}`);
  const rep = parseReport(post);
  assert.ok(verifyReportSignature(env, rep, k.publicKey));
  assert.deepEqual(openReport(env, rep, wtAddr, wt.kemSeed).lot, "AMX-1");
  const other = watchtowerKeys(rand(32), rand(64));
  assert.throws(() => openReport(env, rep, wtAddr, other.kemSeed));
});

test("report signature fails if any byte of the envelope is changed", () => {
  const k = pharmacyKeys(rand(32));
  const rep = parseReport(encodeReport(env, k, body, recips).post);
  rep.envelope[100] ^= 1;
  assert.equal(verifyReportSignature(env, rep, k.publicKey), false);
});

test("full scenario: fraud caught, alert raised and verifiable, withdrawals after finality only", () => {
  const s = runScenario({ seed: 3 });
  assert.equal(s.fraud.length, 1);
  assert.equal(s.fraud[0].ok, false);
  assert.equal(s.fraud[0].upheld, true);
  assert.equal(s.alerts.length, 1, "exactly one alert (the planted lot)");
  assert.equal(s.alerts[0].alert.lot, "ART-2611-07");
  assert.ok(s.alerts[0].payload.length <= QLEDGER_MAX_POST_BYTES);
  assert.equal(s.verification.valid, true, JSON.stringify(s.verification.checks));
  assert.equal(s.tampered.valid, false);
  assert.equal(s.tampered.checks.commitmentsOpen, false);
  assert.equal(s.receiptCheck.valid, true);
  assert.equal(s.forgedReceipt.valid, false);
  assert.match(s.withdrawal.earlyTry, /refused/);
  assert.match(s.withdrawal.doublePay, /refused/);
  assert.equal(BigInt(s.withdrawal.after) - BigInt(s.withdrawal.before), 1_000_000n);
});

test("anti-spam: reports from an unstaked pharmacy never count", () => {
  const s = runScenario({ seed: 5 });
  const spam = s.wt.dropped.filter((d) => d.why === "no stake");
  assert.equal(spam.length, 3);
  assert.ok(!s.alerts.some((a) => a.alert.lot === "PCM-2611-12"));
});

test("dedupe: one pharmacy reporting the same lot many times cannot trigger an alert alone", () => {
  const chain = new LocalQoreChain(env);
  const w = new Watchtower(env, wtAddr, wt, { threshold: 3 });
  const k = pharmacyKeys(rand(32));
  chain.post("qor1p", encodeRegistration(env, k, "Solo"));
  chain.mint("qor1p", 5_000_000n);
  chain.deposit("qor1p", k.accountId, 1_000_000n);
  for (let i = 0; i < 5; i++) chain.post("qor1p", encodeReport(env, k, body, recips).post);
  assert.equal(w.scan(chain).length, 0);
  assert.equal(w.reports.length, 5, "all five were read, but they count as one pharmacy");
});

test("alert signed by a different key does not verify", () => {
  const s = runScenario({ seed: 9 });
  const e = s.chain.entries.find((x) => decodeAlert(x.payload));
  const imposter = watchtowerKeys(rand(32), rand(64));
  const forged = encodeAlert(decodeAlert(e.payload).alert, imposter.dsaSecretKey);
  const v = verifyAlert(s.env, forged, s.wt.keys.dsaPublicKey, s.chain.entries);
  assert.equal(v.checks.watchtowerSignature, false);
  assert.equal(v.valid, false);
});

test("withdrawal Merkle path matches the chain's rule and rejects a changed amount", () => {
  const ws = [{ index: 0n, recipient: "qor1a", amount: 5n }, { index: 1n, recipient: "qor1b", amount: 7n }, { index: 2n, recipient: "qor1c", amount: 9n }];
  const root = qledgerWithdrawalsRoot(env.chainId, env.rollupId, ws);
  for (let i = 0; i < ws.length; i++) assert.ok(verifyWithdrawalPath(env, ws[i], qledgerWithdrawalProof(env.chainId, env.rollupId, ws, i), root));
  assert.equal(verifyWithdrawalPath(env, { ...ws[1], amount: 8n }, qledgerWithdrawalProof(env.chainId, env.rollupId, ws, 1), root), false);
});

test("a batch with a wrong dataHash or parent root is refused by the settlement rules", () => {
  const chain = new LocalQoreChain(env);
  const opKeys = watchtowerKeys(rand(32), rand(64));
  chain.mint("qor1op", 2_000_000_000n); chain.registerPqcKey("qor1op", opKeys.dsaPublicKey); chain.createRollup("qor1op"); chain.bond("qor1op", 1_000_000_000n);
  const k = pharmacyKeys(rand(32));
  chain.mint("qor1p", 5_000_000n); chain.deposit("qor1p", k.accountId, 1_000_000n);
  const op = new Operator(env, "qor1op", opKeys);
  const p = op.plan(chain);
  assert.throws(() => chain.submitBatch("qor1op", { ...p.input, dataHash: new Uint8Array(32) }), /dataHash/);
  assert.throws(() => chain.submitBatch("qor1op", { ...p.input, prevStateRoot: new Uint8Array(32).fill(1) }), /prevStateRoot/);
  const b = op.submit(chain);
  assert.equal(b.anchored, true);
});

test("an honest batch cannot be challenged", () => {
  const chain = new LocalQoreChain(env);
  const opKeys = watchtowerKeys(rand(32), rand(64));
  chain.mint("qor1op", 2_000_000_000n); chain.registerPqcKey("qor1op", opKeys.dsaPublicKey); chain.createRollup("qor1op"); chain.bond("qor1op", 1_000_000_000n);
  const k = pharmacyKeys(rand(32));
  chain.mint("qor1p", 5_000_000n); chain.deposit("qor1p", k.accountId, 2_000_000n);
  chain.post("qor1p", encodeQledgerTx(signQledgerTx({ ...env, ...k, nonce: 0n, to: rand(32), amount: 1n })));
  const op = new Operator(env, "qor1op", opKeys);
  op.submit(chain);
  const w = new Watchtower(env, "qor1wt", wt);
  const r = w.checkBatches(chain);
  assert.equal(r[0].ok, true);
  assert.equal(chain.batches[0].status, "submitted");
});


test("lean testnet profile still has enough pharmacies to trigger an alert", async () => {
  const { PROFILES, THRESHOLD, MIN_STAKE_UQOR } = await import("../src/config.js");
  const { MIN_ROLLUP_DEPOSIT_UQOR } = await import("@qorechain/rdk");
  assert.ok(PROFILES.lean.pharmacies >= THRESHOLD);
  assert.equal(PROFILES.lean.fraudDemo, false);
  assert.ok(PROFILES.full.pharmacies > PROFILES.lean.pharmacies);
  assert.ok(MIN_STAKE_UQOR >= MIN_ROLLUP_DEPOSIT_UQOR);
});

test("testnet withdrawal path (offline): leave posts, batch commits them, claims verify against the batch root", async () => {
  const { hexToBech32 } = await import("@qorechain/rdk");
  const { buildLeavePost, buildClaims, checkClaims, claimMsg, packWithdrawals, unpackWithdrawals, isFinal } = await import("../src/withdrawals.js");
  const chain = new LocalQoreChain(env);
  const opKeys = watchtowerKeys(rand(32), rand(64));
  chain.mint("qor1op", 2_000_000_000n); chain.registerPqcKey("qor1op", opKeys.dsaPublicKey); chain.createRollup("qor1op"); chain.bond("qor1op", 1_000_000_000n);
  const addr = (b) => hexToBech32(Buffer.alloc(20, b).toString("hex"), "qor");
  const ph = [1, 2, 3].map((b) => ({ keys: pharmacyKeys(rand(32)), l1: addr(b) }));
  for (const p of ph) { chain.mint(p.l1, 5_000_000n); chain.deposit(p.l1, p.keys.accountId, 1_000_000n); }
  // two of three pharmacies leave, exactly as `testnet.js leave` builds the post
  for (const p of ph.slice(0, 2)) chain.post(p.l1, buildLeavePost(env, p.keys, { nonce: 0n, recipient: p.l1, amount: 1_000_000n }), "withdrawRequest");
  const op = new Operator(env, "qor1op", opKeys);
  const b = op.submit(chain);
  assert.equal(b.withdrawals.length, 2);
  // state.json round trip
  const ws = unpackWithdrawals(JSON.parse(JSON.stringify(packWithdrawals(b.withdrawals))));
  const claims = buildClaims(env, b.batchIndex, ws);
  assert.equal(claims.length, 2);
  checkClaims(env, ws, claims, Buffer.from(b.withdrawalsRoot).toString("hex"));
  for (const c of claims) { assert.equal(c.input.denom, "uqor"); assert.ok(c.input.proof.length >= 1); assert.ok(claimMsg(c.input.recipient, c.input)); assert.deepEqual((await import("@qorechain/rdk")).withdrawalErrors({ submitter: c.input.recipient, ...c.input }), []); }
  // wrong or incomplete list is caught before any fee is spent
  assert.throws(() => checkClaims(env, ws.slice(0, 1), buildClaims(env, 0, ws.slice(0, 1)), Buffer.from(b.withdrawalsRoot).toString("hex")), /wrong or incomplete/);
  // a changed amount fails its proof
  const bad = claims.map((c) => ({ ...c, withdrawal: { ...c.withdrawal, amount: c.withdrawal.amount + 1n } }));
  assert.throws(() => checkClaims(env, ws, bad), /does not verify/);
  // paid once, only after finality (local model of the chain rule)
  assert.throws(() => chain.executeWithdrawal(b.batchIndex, ws[0], claims[0].input.proof), /challenge window/);
  chain.advance(20);
  chain.executeWithdrawal(b.batchIndex, ws[0], claims[0].input.proof);
  assert.throws(() => chain.executeWithdrawal(b.batchIndex, ws[0], claims[0].input.proof), /already paid/);
  assert.equal(isFinal({ status: "BATCH_STATUS_FINALIZED" }), true);
  assert.equal(isFinal({ status: "BATCH_STATUS_SUBMITTED" }), false);
});
