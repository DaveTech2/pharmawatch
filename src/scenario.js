// The full PharmaWatch story on the local settlement model:
// register -> stake -> encrypted reports -> batches -> fraud caught ->
// cluster alert -> alert verified -> finality -> receipt -> stake withdrawn.
import { signQledgerTx, encodeQledgerTx, qledgerWithdrawalProof, hexToBech32 } from "@qorechain/rdk";
import { sha256 } from "@noble/hashes/sha2.js";
import { CHAIN_ID, ROLLUP_ID, MIN_STAKE_UQOR, LOCAL_CHALLENGE_BLOCKS } from "./config.js";
import { hex } from "./bytes.js";
import { rand, pharmacyKeys, watchtowerKeys } from "./crypto.js";
import { encodeRegistration, encodeReport, parseReport } from "./report.js";
import { LocalQoreChain, buildLocalReceipt, verifyLocalReceipt } from "./localchain.js";
import { Operator } from "./operator.js";
import { Watchtower } from "./watchtower.js";
import { verifyAlert, decodeAlert, encodeAlert } from "./alert.js";
import { prng, PHARMACIES, backgroundCase, badLotCase } from "./synthetic.js";

// Demo addresses on the settlement layer (labels; the local model does not sign Cosmos txs).
// Deterministic, valid bech32 qor1 addresses derived from a name (no keys behind them).
const addr = (name) => hexToBech32(hex(sha256(new TextEncoder().encode(name)).slice(0, 20)), "qor");

export function runScenario({ seed = 7, quiet = true } = {}) {
  const say = (...a) => { if (!quiet) console.log(...a); };
  const env = { chainId: CHAIN_ID, rollupId: ROLLUP_ID };
  const r = prng(seed);
  const chain = new LocalQoreChain(env, { challengeBlocks: LOCAL_CHALLENGE_BLOCKS });

  const opAddr = addr("operator"); const wtAddr = addr("watchtower");
  const opKeys = watchtowerKeys(rand(32), rand(64)); // operator only uses its ML-DSA-87 key
  const wtKeys = watchtowerKeys(rand(32), rand(64));
  chain.mint(opAddr, 12_010_000_000n); chain.mint(wtAddr, 5_000_000n);
  chain.registerPqcKey(opAddr, opKeys.dsaPublicKey); chain.registerPqcKey(wtAddr, wtKeys.dsaPublicKey);
  chain.createRollup(opAddr); chain.bond(opAddr, 1_000_000_000n);
  const op = new Operator(env, opAddr, opKeys);
  const wt = new Watchtower(env, wtAddr, wtKeys);
  const recipients = [{ member: wtAddr, encapsulationKey: wtKeys.kemPublicKey }];
  say("1. rollup created, operator bonded, watchtower ML-KEM key published");

  // Pharmacies: 6 staked, 1 that registers but never stakes (spam test).
  const pharmacies = PHARMACIES.slice(0, 7).map((label, i) => ({ label, addr: addr(`ph${i}${label}`), keys: pharmacyKeys(rand(32)), nonce: 0n, staked: i < 6 }));
  for (const p of pharmacies) {
    chain.mint(p.addr, 5_000_000n);
    chain.post(p.addr, encodeRegistration(env, p.keys, p.label), "register");
    if (p.staked) chain.deposit(p.addr, p.keys.accountId, MIN_STAKE_UQOR);
  }
  chain.advance(1);
  say(`2. ${pharmacies.length} pharmacies registered ML-DSA-44 keys, ${pharmacies.filter((p) => p.staked).length} locked a ${Number(MIN_STAKE_UQOR) / 1e6} QOR deposit`);

  const report = (p, body) => {
    const { post } = encodeReport(env, p.keys, body, recipients);
    const seq = chain.post(p.addr, post, "report");
    return { seq, bytes: post.length, label: p.label, public: { account: hex(p.keys.accountId).slice(0, 16), commitment: hex(parseReport(post).commitment).slice(0, 16) }, body };
  };
  const sent = [];
  // Background noise: mild reactions on random lots.
  for (let i = 0; i < 10; i++) { sent.push(report(pharmacies[Math.floor(r() * 6)], backgroundCase(r))); if (i % 3 === 2) chain.advance(1); }
  // The spam pharmacy (no stake) floods the bad lot to try to fake a signal.
  for (let i = 0; i < 3; i++) sent.push(report(pharmacies[6], badLotCase(r, "Paracetamol 500 mg", "PCM-2611-12")));
  chain.advance(1);
  // Batch 0, honest.
  op.submit(chain); wt.checkBatches(chain);
  let alerts = wt.scan(chain);
  say(`3. ${sent.length} encrypted reports posted; batch 0 submitted and checked; alerts so far: ${alerts.length}`);

  // The bad lot shows up at four pharmacies, one of them twice.
  const bad = [0, 2, 3, 3, 5];
  for (const i of bad) { sent.push(report(pharmacies[i], badLotCase(r))); chain.advance(2); }
  sent.push(report(pharmacies[1], backgroundCase(r)));
  chain.advance(1);
  // Batch 1: the operator lies about the state root.
  op.submit(chain, { cheat: true });
  const fraud = wt.checkBatches(chain);
  say(`4. batch 1 had a wrong state root: watchtower challenge upheld = ${fraud[0]?.upheld}`);
  // The operator re-bonds (its bond was slashed) and resubmits batch 1 honestly.
  chain.bond(opAddr, 1_000_000_000n);
  op.submit(chain); wt.checkBatches(chain);

  alerts = wt.scan(chain);
  for (const a of alerts) chain.post(wtAddr, a.payload, "alert");
  say(`5. watchtower alerts: ${alerts.map((a) => `${a.alert.drug} lot ${a.alert.lot} (${a.alert.reports.length} pharmacies)`).join(", ") || "none"}`);

  // Two pharmacies withdraw their deposits; they are paid once the batch settles.
  const leavers = [pharmacies[4], pharmacies[1]];
  for (const p of leavers) {
    const wtx = signQledgerTx({ ...env, ...p.keys, nonce: p.nonce++, recipient: p.addr, amount: MIN_STAKE_UQOR });
    chain.post(p.addr, encodeQledgerTx(wtx), "withdrawRequest");
  }
  chain.advance(1);
  const b2 = op.submit(chain); wt.checkBatches(chain); wt.scan(chain);
  const earlyTry = (() => { try { chain.executeWithdrawal(b2.batchIndex, b2.withdrawals[0], qledgerWithdrawalProof(env.chainId, env.rollupId, b2.withdrawals, 0)); return "paid early"; } catch (e) { return `refused: ${e.message}`; } })();
  chain.advance(LOCAL_CHALLENGE_BLOCKS + 1);
  const ws = b2.withdrawals;
  const leaver = leavers[0];
  const before = chain.balance(leaver.addr);
  const paths = ws.map((_, i) => qledgerWithdrawalProof(env.chainId, env.rollupId, ws, i));
  ws.forEach((w, i) => chain.executeWithdrawal(b2.batchIndex, w, paths[i]));
  const path = paths[0];
  let doublePay = "paid twice";
  try { chain.executeWithdrawal(b2.batchIndex, ws[0], path); } catch (e) { doublePay = `refused: ${e.message}`; }
  say(`6. before finality the withdrawal was ${earlyTry}; after it ${leavers.length} pharmacies withdrew ${Number(ws[0].amount) / 1e6} QOR each with ${path.length}-hash Merkle proofs; second try ${doublePay}`);

  // Anyone can verify the alert from public data.
  const alertEntry = chain.entries.find((e) => decodeAlert(e.payload));
  const verification = alertEntry ? verifyAlert(env, alertEntry.payload, wtKeys.dsaPublicKey, chain.entries, { batches: chain.batches, rangeHash: (a, b) => chain.rangeHash(a, b) }) : null;
  // Tamper test: claim a different lot.
  let tampered = null;
  if (alertEntry) {
    const forged = decodeAlert(alertEntry.payload).alert; forged.lot = "ART-2611-08";
    tampered = verifyAlert(env, encodeAlert(forged, wtKeys.dsaSecretKey), wtKeys.dsaPublicKey, chain.entries);
  }
  const receipt = buildLocalReceipt(chain, 1);
  const receiptCheck = verifyLocalReceipt(chain, receipt);
  const forgedReceipt = verifyLocalReceipt(chain, { ...receipt, stateRoot: receipt.stateRoot.slice(0, -1) + (receipt.stateRoot.endsWith("0") ? "1" : "0") });
  say(`7. alert verified from public data: ${verification?.valid}; forged lot verifies: ${tampered?.valid}; receipt batch 1: ${receiptCheck.valid}, forged receipt: ${forgedReceipt.valid}`);

  return { env, chain, op, wt, pharmacies, sent, alerts, fraud, verification, tampered, receipt, receiptCheck, forgedReceipt, withdrawal: { earlyTry, count: ws.length, label: leaver.label, amount: String(ws[0].amount), proofLength: path.length, before: String(before), after: String(chain.balance(leaver.addr)), doublePay } };
}
