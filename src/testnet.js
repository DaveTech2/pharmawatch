// PharmaWatch on the QoreChain diana testnet, with @qorechain/rdk.
// Same posts and checks as the local model; here the chain does the work.
//
//   node src/testnet.js status            read-only: chain tip, RDK params, rollups (no account needed)
//   node src/testnet.js init              create throwaway testnet accounts in keys/ (0600, gitignored, never printed)
//   node src/testnet.js budget            read-only: live balances and what each account still needs
//   node src/testnet.js fund              operator pays fees + deposits to the watchtower and pharmacies
//   node src/testnet.js prepare           createRollup (qledger-v1, based), or reuse ours + submitter bond + KEM key
//   node src/testnet.js onboard <i|all>   register pharmacy i and deposit its stake
//   node src/testnet.js report <i> [json] post one encrypted report from pharmacy i (default: a bad-lot case)
//   node src/testnet.js batch [cheat]     plan and submit the next batch (anchor signed ML-DSA-87 by the RDK)
//   node src/testnet.js watch             watchtower: fraud check + challenge, report scan, post alerts
//   node src/testnet.js leave <i|all>     pharmacy asks to withdraw its deposit (signed qledger withdraw)
//   node src/testnet.js withdraw <n> [w]  after batch n is final: claim its withdrawals with Merkle proofs
//   node src/testnet.js receipt <n>       build and verify the settlement receipt of batch n
//   node src/testnet.js run               the whole profile in order (prepare, onboard, report, batch, watch)
//   node src/testnet.js docs              rewrite docs/TESTNET.md and web/data/testnet.json from the log
//
// PW_PROFILE=lean (default) or full; see src/config.js. Only the operator needs
// funding from outside: `fund` passes the rest on. The chain asks 10,000 QOR
// rollup stake and a 1,000 QOR submitter bond, so `budget` shows ~11,014 QOR
// for lean, more than the faucet's 100 QOR a day: ask the fest for a grant.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import {
  createRdkClient, RestClient, signerFromEnv, pqcKeypairFromEnv, generateMnemonic, planQledgerBatch, QledgerLedger,
  fetchQledgerEntries, buildQledgerFraudProof, buildSettlementReceipt, verifySettlementReceipt, decodeRdkTxError, bytesToHex, hexToBytes,
} from "@qorechain/rdk";
import { CHAIN_ID, ROLLUP_ID, MIN_STAKE_UQOR, PROFILE, PROFILE_NAME } from "./config.js";
import { prng, badLotCase } from "./synthetic.js";
import { buildLeavePost, buildClaims, checkClaims, packWithdrawals, unpackWithdrawals, isFinal } from "./withdrawals.js";
import { rand, pharmacyKeys, watchtowerKeys } from "./crypto.js";
import { encodeRegistration, encodeReport } from "./report.js";
import { Watchtower } from "./watchtower.js";

const ROOT = new URL("..", import.meta.url).pathname;
const DIR = process.env.PW_DIR ?? path.join(ROOT, "keys");
const LOG = path.join(ROOT, "docs", "testnet-log.json");
const EXPLORER = "https://dashboard.qorechain.io/explorer";
const log = existsSync(LOG) ? JSON.parse(readFileSync(LOG, "utf8")) : { network: CHAIN_ID, rollupId: ROLLUP_ID, accounts: {}, txs: [] };
const saveLog = () => { writeFileSync(LOG, JSON.stringify(log, null, 2) + "\n"); writeDocs(); };
const env = { chainId: CHAIN_ID, rollupId: ROLLUP_ID };
const rdk = createRdkClient({ network: "testnet" });
const rest = new RestClient(rdk.network.endpoints.rest);
const file = (n) => path.join(DIR, n);
const load = (n) => JSON.parse(readFileSync(file(n), "utf8"));
const stateFile = file("state.json");
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });

async function connect(name) {
  const acct = load(name);
  const e = { QORE_MNEMONIC: acct.mnemonic };
  const signer = await signerFromEnv(e);
  const [a] = await signer.getAccounts();
  const pqc = await pqcKeypairFromEnv(rdk, a.address, e);
  return rdk.connectTx(signer, { gasPrice: "0.15uqor", pqcKeypair: pqc.keypair, includePqcPublicKey: pqc.includePqcPublicKey });
}
function ok(res, what, from) {
  if (res.code !== 0) throw new Error(`${what} refused: ${decodeRdkTxError({ code: res.code, codespace: res.codespace ?? "", rawLog: res.rawLog }).message}`);
  console.log(`ok  ${what}  block ${res.height}  ${EXPLORER}/tx/${res.transactionHash}`);
  log.txs.push({ what, hash: res.transactionHash, height: Number(res.height), from: from ?? null, at: new Date().toISOString(), profile: PROFILE_NAME });
  saveLog();
  return res;
}
const addrOf = async (mnemonic) => (await (await signerFromEnv({ QORE_MNEMONIC: mnemonic })).getAccounts())[0].address;
const qor = (u) => `${(Number(u) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })} QOR`;
// Fees: gas at 0.15 uqor plus 10 uqor per posted byte (1 KiB minimum). A
// 3-4 KB registration or report costs well under 0.1 QOR; we budget 0.5 QOR
// of fees per account per step to stay clear of surprises.
const FEE_UQOR = 500_000n;
async function needs() {
  const params = await rest.getParams();
  const n = PROFILE.pharmacies;
  const ph = MIN_STAKE_UQOR + 3n * FEE_UQOR; // deposit + register/report/deposit fees
  const wt = 4n * FEE_UQOR; // PQC key, KEM key, alert, challenge
  const opOwn = BigInt(params.minStakeForRollup) + BigInt(params.minSubmitterBond) + 6n * FEE_UQOR;
  return { params, ph, wt, opOwn, opTotal: opOwn + wt + BigInt(n) * ph + 2n * FEE_UQOR };
}
function wtKeys() {
  const w = load("watchtower.json");
  return watchtowerKeys(hexToBytes(w.dsaSeed), hexToBytes(w.kemSeed));
}
function phKeys(i) { return pharmacyKeys(hexToBytes(load("pharmacies.json")[i].seed)); }

const cmds = {
  async status() {
    const [tip, params, rollups] = await Promise.all([rest.getLatestHeight(), rest.getParams(), rest.listRollups()]);
    console.log(`QoreChain testnet ${CHAIN_ID}, tip ${tip}`);
    console.log(`rollup stake ${Number(params.minStakeForRollup) / 1e6} QOR, submitter bond ${Number(params.minSubmitterBond ?? 0) / 1e6} QOR`);
    console.log(`${rollups.length} rollups on the testnet; ${rollups.filter((r) => r.executionVm === "qledger-v1").length} use qledger-v1`);
    const mine = rollups.find((r) => r.rollupId === ROLLUP_ID);
    console.log(mine ? `${ROLLUP_ID}: ${mine.status}` : `${ROLLUP_ID}: not created yet`);
  },
  async init() {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    for (const name of ["operator.json", "watchtower.json"]) {
      if (existsSync(file(name))) continue;
      const mnemonic = generateMnemonic();
      const extra = name === "watchtower.json" ? { dsaSeed: bytesToHex(rand(32)), kemSeed: bytesToHex(rand(64)) } : {};
      writeFileSync(file(name), JSON.stringify({ network: CHAIN_ID, mnemonic, ...extra }), { mode: 0o600 });
    }
    if (!existsSync(file("pharmacies.json"))) {
      const ph = Array.from({ length: 6 }, (_, i) => ({ label: `Demo Pharmacy ${i + 1}`, mnemonic: generateMnemonic(), seed: bytesToHex(rand(32)) }));
      writeFileSync(file("pharmacies.json"), JSON.stringify(ph), { mode: 0o600 });
    }
    log.accounts.operator = await addrOf(load("operator.json").mnemonic);
    log.accounts.watchtower = await addrOf(load("watchtower.json").mnemonic);
    log.accounts.pharmacies = await Promise.all(load("pharmacies.json").map(async (p) => ({ label: p.label, address: await addrOf(p.mnemonic), rollupAccount: bytesToHex(pharmacyKeys(hexToBytes(p.seed)).accountId) })));
    saveLog();
    console.log(`operator    ${log.accounts.operator}`);
    console.log(`watchtower  ${log.accounts.watchtower}`);
    log.accounts.pharmacies.forEach((p, i) => console.log(`pharmacy ${i}  ${p.address}`));
    console.log(`keys kept in ${DIR} (0600, gitignored). Only the operator needs outside funds: run  budget  then  fund.`);
  },
  async budget() {
    const { params, ph, wt, opTotal } = await needs();
    const bal = async (a) => BigInt(await rest.getBalance(a, "uqor").catch(() => "0"));
    console.log(`profile ${PROFILE_NAME}: ${PROFILE.pharmacies} pharmacies, fraud demo ${PROFILE.fraudDemo ? "on" : "off"}`);
    console.log(`chain asks: rollup stake ${qor(params.minStakeForRollup)} (${Number(params.rollupCreationBurnRate) * 100}% burned), submitter bond ${qor(params.minSubmitterBond)}, deposit >= ${qor(MIN_STAKE_UQOR)}`);
    const opBal = await bal(log.accounts.operator);
    const done = { created: !!state.created, bonded: !!state.bonded };
    const opNeed = opTotal - (done.created ? BigInt(params.minStakeForRollup) : 0n) - (done.bonded ? BigInt(params.minSubmitterBond) : 0n);
    console.log(`operator    ${log.accounts.operator}  has ${qor(opBal)}  needs ${qor(opNeed)} for the whole run (it funds the others)  short ${qor(opNeed > opBal ? opNeed - opBal : 0n)}`);
    console.log(`watchtower  ${log.accounts.watchtower}  has ${qor(await bal(log.accounts.watchtower))}  gets ${qor(wt)} from fund`);
    for (const [i, p] of log.accounts.pharmacies.slice(0, PROFILE.pharmacies).entries()) console.log(`pharmacy ${i}  ${p.address}  has ${qor(await bal(p.address))}  gets ${qor(ph)} from fund`);
  },
  async fund() {
    const { ph, wt } = await needs();
    const tx = await connect("operator.json");
    const targets = [[log.accounts.watchtower, wt, "watchtower"], ...log.accounts.pharmacies.slice(0, PROFILE.pharmacies).map((p, i) => [p.address, ph, `pharmacy ${i}`])];
    for (const [to, amount, label] of targets) {
      const have = BigInt(await rest.getBalance(to, "uqor").catch(() => "0"));
      if (have >= amount) { console.log(`${label} already has ${qor(have)}`); continue; }
      const msg = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: tx.address, toAddress: to, amount: [{ denom: "uqor", amount: String(amount - have) }] } };
      ok(await tx.broadcast([msg], { fee: "auto" }), `fund ${label} ${qor(amount - have)}`, tx.address);
    }
  },
  async prepare() {
    const tx = await connect("operator.json");
    const params = await rest.getParams();
    if (!state.created) {
      const existing = await rest.getRollup(ROLLUP_ID).catch(() => null);
      if (existing && existing.creator === tx.address) { console.log(`reusing ${ROLLUP_ID} (already created by the operator)`); state.created = true; save(); }
      else if (existing) throw new Error(`${ROLLUP_ID} belongs to ${existing.creator}; set PW_ROLLUP_ID to a free id`);
    }
    if (!state.created) { ok(await tx.createRollup({ rollupId: ROLLUP_ID, profile: "nft", vmType: "native", stakeAmount: params.minStakeForRollup, executionVm: "qledger-v1", sequencing: "based" }, { fee: "auto" }), `createRollup ${ROLLUP_ID} (stake ${qor(params.minStakeForRollup)})`, tx.address); state.created = true; save(); }
    if (!state.bonded) { ok(await tx.bondRollupSubmitter({ rollupId: ROLLUP_ID, amount: params.minSubmitterBond }, { fee: "auto" }), `bond submitter ${qor(params.minSubmitterBond)}`, tx.address); state.bonded = true; save(); }
    if (!state.kem) { const w = await connect("watchtower.json"); ok(await w.registerKemKey({ publicKey: wtKeys().kemPublicKey }, { fee: "auto" }), "watchtower ML-KEM-1024 key", w.address); state.kem = true; save(); }
  },
  async onboard(i) {
    if (i === "all") { for (let k = 0; k < PROFILE.pharmacies; k++) await cmds.onboard(String(k)); return; }
    state.onboarded ??= [];
    if (state.onboarded.includes(Number(i))) { console.log(`pharmacy ${i} already onboarded`); return; }
    const p = load("pharmacies.json")[Number(i)];
    const tx = await connectPharmacy(p);
    const keys = phKeys(Number(i));
    ok(await tx.postRollupData({ rollupId: ROLLUP_ID, data: encodeRegistration(env, keys, p.label) }, { fee: "auto" }), `register ${p.label}`, tx.address);
    ok(await tx.depositToRollup({ rollupId: ROLLUP_ID, account: keys.accountId, amount: MIN_STAKE_UQOR }, { fee: "auto" }), `stake ${qor(MIN_STAKE_UQOR)} (${p.label})`, tx.address);
    state.onboarded.push(Number(i)); save();
  },
  async report(i, json) {
    const p = load("pharmacies.json")[Number(i)];
    const kase = json ? JSON.parse(json) : badLotCase(prng(100 + Number(i)));
    const tx = await connectPharmacy(p);
    const wtAddr = (await (await signerFromEnv({ QORE_MNEMONIC: load("watchtower.json").mnemonic })).getAccounts())[0].address;
    const { post } = encodeReport(env, phKeys(Number(i)), kase, [{ member: wtAddr, encapsulationKey: wtKeys().kemPublicKey }]);
    ok(await tx.postRollupData({ rollupId: ROLLUP_ID, data: post }, { fee: "auto" }), `encrypted report from ${p.label} (${post.length} bytes)`, tx.address);
    state.reported ??= []; state.reported.push(Number(i)); save();
  },
  async batch(cheat) {
    const tx = await connect("operator.json");
    const ledger = state.ledger ? ledgerFrom(state.ledger) : new QledgerLedger();
    const plan = await planQledgerBatch(rest, { ...env, submitter: tx.address, ledger });
    const input = { ...plan.input };
    if (cheat === "cheat") { input.stateRoot = input.stateRoot.slice(); input.stateRoot[31] ^= 1; }
    ok(await tx.submitBatch(input, { fee: "auto", ...(cheat === "cheat" ? { anchor: "off" } : {}) }), `batch ${input.batchIndex}${cheat === "cheat" ? " (WRONG root on purpose)" : ""}`, tx.address);
    if (cheat !== "cheat" && plan.result.withdrawals.length) { state.withdrawals ??= {}; state.withdrawals[String(input.batchIndex)] = packWithdrawals(plan.result.withdrawals); save(); }
    if (cheat !== "cheat") { state.ledger = plan.ledger.accounts().map((a) => ({ id: bytesToHex(a.id), balance: String(a.balance), nonce: String(a.nonce) })); save(); }
  },
  // A pharmacy leaves: it posts a signed qledger withdraw of its deposit to its own QoreChain address.
  // The operator's next `batch` commits it; `withdraw <batch>` pays it once that batch is final.
  async leave(i) {
    if (i === "all") { for (const k of state.onboarded ?? []) await cmds.leave(String(k)); return; }
    state.left ??= [];
    if (state.left.includes(Number(i))) { console.log(`pharmacy ${i} already asked to leave`); return; }
    if (!(state.onboarded ?? []).includes(Number(i))) throw new Error(`pharmacy ${i} has no deposit yet (run onboard)`);
    const p = load("pharmacies.json")[Number(i)];
    const tx = await connectPharmacy(p);
    // The pharmacy's rollup account has sent no ledger tx before: its qledger nonce is 0.
    const post = buildLeavePost(env, phKeys(Number(i)), { nonce: 0n, recipient: tx.address, amount: MIN_STAKE_UQOR });
    ok(await tx.postRollupData({ rollupId: ROLLUP_ID, data: post }, { fee: "auto" }), `withdraw request ${qor(MIN_STAKE_UQOR)} (${p.label})`, tx.address);
    state.left.push(Number(i)); save();
  },
  // Claim withdrawals of a final batch with Merkle proofs (MsgExecuteWithdrawal). Paid once; a repeat is refused.
  async withdraw(n, which = "all") {
    if (n === undefined) throw new Error("usage: withdraw <batchIndex> [withdrawalIndex|all]");
    const listed = state.withdrawals?.[String(n)];
    if (!listed) throw new Error(`no withdrawals recorded for batch ${n}: run  leave all  then  batch  first`);
    const batch = await rest.getBatch(ROLLUP_ID, Number(n));
    if (!isFinal(batch)) throw new Error(`batch ${n} is ${batch.status}: withdrawals are paid only after the challenge window (1 h)`);
    const ws = unpackWithdrawals(listed);
    const claims = buildClaims(env, Number(n), ws);
    checkClaims(env, ws, claims, batch.withdrawalsRoot); // offline sanity check before we spend a fee
    const phs = log.accounts.pharmacies;
    for (const c of claims) {
      if (which !== "all" && String(c.withdrawal.index) !== String(which)) continue;
      const k = `${n}:${c.withdrawal.index}`;
      state.claimed ??= [];
      if (state.claimed.includes(k)) { console.log(`withdrawal ${k} already claimed`); continue; }
      const idx = phs.findIndex((p) => p.address === c.withdrawal.recipient);
      if (idx < 0) throw new Error(`withdrawal ${c.withdrawal.index} pays ${c.withdrawal.recipient}, which is not one of our pharmacies`);
      const tx = await connectPharmacy(load("pharmacies.json")[idx]);
      const before = BigInt(await rest.getBalance(c.withdrawal.recipient, "uqor"));
      ok(await tx.executeWithdrawal(c.input, { fee: "auto" }), `withdrawal #${c.withdrawal.index}: ${qor(c.withdrawal.amount)} to ${phs[idx].label} (${c.input.proof.length}-hash Merkle proof)`, tx.address);
      const after = BigInt(await rest.getBalance(c.withdrawal.recipient, "uqor"));
      console.log(`    ${phs[idx].label}: ${qor(before)} -> ${qor(after)} (fee paid from the same account)`);
      state.claimed.push(k); save();
      const again = await tx.executeWithdrawal(c.input, { fee: "auto" }).then((r) => r, (e) => ({ code: 1, rawLog: e.message }));
      const refused = again.code !== 0;
      console.log(`    same claim again: ${refused ? "REFUSED by the chain" : "PAID TWICE (should never happen)"}`);
      log.doublePay ??= {}; log.doublePay[k] = refused ? "refused" : "paid twice"; saveLog();
    }
  },
  async watch() {
    const tx = await connect("watchtower.json");
    const wt = new Watchtower(env, tx.address, wtKeys());
    const inbox = await rest.getInbox(ROLLUP_ID);
    const entries = await fetchQledgerEntries(rest, { ...env, from: 0n, to: BigInt(inbox.headSequence), accFrom: "" });
    const chainView = { entries: entries.map((e, k) => ({ seq: BigInt(k + 1), ...e })), batches: [] };
    for (const a of wt.scan(chainView)) ok(await tx.postRollupData({ rollupId: ROLLUP_ID, data: a.payload }, { fee: "auto" }), `ALERT ${a.alert.drug} lot ${a.alert.lot}`, tx.address);
    // Fraud: replay each open batch and challenge a wrong one.
    const batches = await rest.listBatches(ROLLUP_ID);
    let ledger = new QledgerLedger();
    for (const b of batches) {
      if (String(b.status).toUpperCase().includes("REJECT")) continue;
      const range = await rest.getInbox(ROLLUP_ID, BigInt(b.inboxEnd));
      const from = BigInt(b.inboxStart ?? 0); const accFrom = b.inboxAccFrom ?? range.consumedAcc;
      const es = await fetchQledgerEntries(rest, { ...env, from, to: BigInt(b.inboxEnd), accFrom });
      const { proof, honest } = buildQledgerFraudProof(env, ledger, accFrom, es);
      if (bytesToHex(honest.stateRoot) !== String(b.stateRoot).replace(/^0x/, "").toLowerCase() && !String(b.status).toUpperCase().includes("FINAL")) {
        ok(await tx.challengeBatch({ rollupId: ROLLUP_ID, batchIndex: BigInt(b.batchIndex), proof }, { fee: "auto" }), `challenge batch ${b.batchIndex}`, tx.address);
        break;
      }
      ledger = ledger.clone(); const { executeQledger } = await import("@qorechain/rdk"); executeQledger(env, ledger, es);
    }
  },
  async receipt(n = "0") {
    const r = await buildSettlementReceipt(rdk, ROLLUP_ID, Number(n));
    const v = await verifySettlementReceipt(r, { client: rdk });
    console.log(`receipt batch ${n}: ${v.valid ? "VALID" : "NOT VALID"}`, v.checks);
    log.receipts ??= {}; log.receipts[n] = { valid: v.valid, checks: v.checks, at: new Date().toISOString() }; saveLog();
  },
  async run() {
    await cmds.prepare();
    await cmds.onboard("all");
    for (let k = 0; k < PROFILE.pharmacies; k++) if (!(state.reported ?? []).includes(k)) await cmds.report(String(k));
    await cmds.batch();
    if (PROFILE.fraudDemo) { await cmds.batch("cheat"); }
    await cmds.watch();
    console.log("after the challenge window (1 h) closes:  node src/testnet.js receipt 0");
    console.log("to finish the story:  leave all  ->  batch  ->  (1 h)  ->  withdraw 1");
  },
  async docs() { writeDocs(); console.log("wrote docs/TESTNET.md and web/data/testnet.json"); },
};
async function connectPharmacy(p) {
  const e = { QORE_MNEMONIC: p.mnemonic };
  const signer = await signerFromEnv(e);
  const [a] = await signer.getAccounts();
  const pqc = await pqcKeypairFromEnv(rdk, a.address, e);
  return rdk.connectTx(signer, { gasPrice: "0.15uqor", pqcKeypair: pqc.keypair, includePqcPublicKey: pqc.includePqcPublicKey });
}
function ledgerFrom(accts) { const l = new QledgerLedger(); for (const a of accts) l.set(hexToBytes(a.id), BigInt(a.balance), BigInt(a.nonce)); return l; }

function writeDocs() {
  const a = log.accounts ?? {};
  const link = (x) => x ? `[\`${x}\`](${EXPLORER}/address/${x})` : "not created yet";
  const lines = [
    "# PharmaWatch on the QoreChain testnet", "",
    `Network \`${CHAIN_ID}\` · rollup id \`${ROLLUP_ID}\` (qledger-v1, based sequencing) · explorer ${EXPLORER}`, "",
    "This file is written by `node src/testnet.js docs` from `docs/testnet-log.json`. Only public addresses and transaction hashes are here; keys stay in the gitignored `keys/` folder.", "",
    "## Accounts", "",
    "| role | address |", "| --- | --- |",
    `| operator (creates the rollup, bonds, submits batches; funds the others) | ${link(a.operator)} |`,
    `| watchtower (ML-KEM-1024 key, fraud checks, alerts) | ${link(a.watchtower)} |`,
    ...(a.pharmacies ?? []).map((p, i) => `| pharmacy ${i}: ${p.label} (rollup account \`${p.rollupAccount.slice(0, 16)}…\`) | ${link(p.address)} |`), "",
    "## Transactions", "",
    ...(log.txs.length ? ["| # | step | block | tx |", "| --- | --- | --- | --- |", ...log.txs.map((t, i) => `| ${i + 1} | ${t.what} | ${t.height} | [\`${t.hash.slice(0, 12)}…\`](${EXPLORER}/tx/${t.hash}) |`)]
      : ["No write transaction has run yet: the operator account is waiting for test QOR (see below)."]), "",
    "## Funding", "",
    "The chain's own parameters set the floor (read live with `node src/testnet.js status`): 10,000 QOR rollup stake (1% burned at creation), 1,000 QOR submitter bond, 1 QOR minimum rollup deposit per pharmacy. The default `lean` profile (3 pharmacies, no deliberate fraud batch) needs about **11,014 QOR on the operator**, which `fund` passes on to the watchtower and pharmacies. The `full` profile (6 pharmacies, live fraud proof that slashes half the bond) needs about 11,021 QOR plus 500 QOR to re-bond after the slash.", "",
    "The public faucet (dashboard.qorechain.io/faucet) needs a sign-in and gives 100 QOR a day, so the run needs a testnet grant from the fest team.", "",
    "## Run it", "", "```sh", "node src/testnet.js init      # once", "node src/testnet.js budget    # balances and what is missing", "node src/testnet.js fund      # operator -> watchtower + pharmacies", "node src/testnet.js run       # prepare, onboard, report, batch, watch", "node src/testnet.js receipt 0 # after the 1 h challenge window", "node src/testnet.js leave all # pharmacies ask to withdraw their deposits", "node src/testnet.js batch     # commits the withdrawals", "node src/testnet.js withdraw 1 # after that batch is final (1 h): Merkle-proof claims", "```", "",
  ];
  if (log.receipts) lines.push("## Settlement receipts", "", ...Object.entries(log.receipts).map(([n, r]) => `- batch ${n}: ${r.valid ? "VALID" : "NOT VALID"} (${r.at})`), "");
  writeFileSync(path.join(ROOT, "docs", "TESTNET.md"), lines.join("\n"));
  writeFileSync(path.join(ROOT, "web", "data", "testnet.json"), JSON.stringify({ network: CHAIN_ID, rollupId: ROLLUP_ID, explorer: EXPLORER, accounts: { operator: a.operator ?? null, watchtower: a.watchtower ?? null, pharmacies: (a.pharmacies ?? []).map((p) => ({ label: p.label, address: p.address })) }, txs: log.txs, receipts: log.receipts ?? {}, updatedAt: new Date().toISOString() }, null, 2) + "\n");
}

const [cmd, ...args] = process.argv.slice(2);
if (!cmds[cmd]) { console.log(readFileSync(new URL(import.meta.url)).toString().split("\n").slice(3, 22).map((l) => l.replace(/^\/\/ ?/, "")).join("\n")); process.exit(cmd ? 1 : 0); }
if (!["status", "init", "receipt", "docs"].includes(cmd) && !existsSync(file("operator.json"))) { console.error("no testnet accounts yet: run  node src/testnet.js init  and fund them"); process.exit(1); }
cmds[cmd](...args).catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
