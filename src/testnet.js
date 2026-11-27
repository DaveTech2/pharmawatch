// PharmaWatch on the QoreChain diana testnet, with @qorechain/rdk.
// Same posts and checks as the local model; here the chain does the work.
//
//   node src/testnet.js status            read-only: chain tip, RDK params, rollups (no account needed)
//   node src/testnet.js init              create throwaway testnet accounts in $PW_DIR (0600, never printed)
//   node src/testnet.js prepare           createRollup (qledger-v1, based) + submitter bond + watchtower KEM key
//   node src/testnet.js onboard <i>       register pharmacy i and deposit its stake
//   node src/testnet.js report <i> <json> post one encrypted report from pharmacy i
//   node src/testnet.js batch [cheat]     plan and submit the next batch (anchor signed ML-DSA-87 by the RDK)
//   node src/testnet.js watch             watchtower: fraud check + challenge, report scan, post alerts
//   node src/testnet.js receipt <n>       build and verify the settlement receipt of batch n
//
// Write commands need funded testnet accounts: the operator needs about 12,010
// test QOR (10,000 stake, 1,000 sidechain slot, 1,000 bond), which is more than
// the faucet's 100 QOR a day. Ask the fest team for a testnet grant.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createRdkClient, RestClient, signerFromEnv, pqcKeypairFromEnv, generateMnemonic, planQledgerBatch, QledgerLedger,
  fetchQledgerEntries, buildQledgerFraudProof, buildSettlementReceipt, verifySettlementReceipt, decodeRdkTxError, bytesToHex, hexToBytes,
} from "@qorechain/rdk";
import { CHAIN_ID, ROLLUP_ID, MIN_STAKE_UQOR } from "./config.js";
import { rand, pharmacyKeys, watchtowerKeys } from "./crypto.js";
import { encodeRegistration, encodeReport } from "./report.js";
import { Watchtower } from "./watchtower.js";

const DIR = process.env.PW_DIR ?? path.join(os.homedir(), ".config", "pharmawatch");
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
function ok(res, what) {
  if (res.code !== 0) throw new Error(`${what} refused: ${decodeRdkTxError({ code: res.code, codespace: res.codespace ?? "", rawLog: res.rawLog }).message}`);
  console.log(`ok  ${what}  block ${res.height}  https://dashboard.qorechain.io/explorer/tx/${res.transactionHash}`);
  return res;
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
    for (const name of ["operator.json", "watchtower.json"]) {
      const [a] = await (await signerFromEnv({ QORE_MNEMONIC: load(name).mnemonic })).getAccounts();
      console.log(`${name.padEnd(16)} ${a.address}`);
    }
    console.log(`keys kept in ${DIR} (readable only by you). Fund these from the faucet; register each account's ML-DSA-87 key first.`);
  },
  async prepare() {
    const tx = await connect("operator.json");
    const params = await rest.getParams();
    if (!state.created) { ok(await tx.createRollup({ rollupId: ROLLUP_ID, profile: "nft", vmType: "native", stakeAmount: params.minStakeForRollup, executionVm: "qledger-v1", sequencing: "based" }, { fee: "auto" }), "createRollup"); state.created = true; save(); }
    if (!state.bonded) { ok(await tx.bondRollupSubmitter({ rollupId: ROLLUP_ID, amount: params.minSubmitterBond }, { fee: "auto" }), "bond submitter"); state.bonded = true; save(); }
    if (!state.kem) { const w = await connect("watchtower.json"); ok(await w.registerKemKey({ publicKey: wtKeys().kemPublicKey }, { fee: "auto" }), "watchtower ML-KEM-1024 key"); state.kem = true; save(); }
  },
  async onboard(i) {
    const p = load("pharmacies.json")[Number(i)];
    const tx = await connectPharmacy(p);
    const keys = phKeys(Number(i));
    ok(await tx.postRollupData({ rollupId: ROLLUP_ID, data: encodeRegistration(env, keys, p.label) }, { fee: "auto" }), `register ${p.label}`);
    ok(await tx.depositToRollup({ rollupId: ROLLUP_ID, account: keys.accountId, amount: MIN_STAKE_UQOR }, { fee: "auto" }), `stake ${Number(MIN_STAKE_UQOR) / 1e6} QOR`);
  },
  async report(i, json) {
    const p = load("pharmacies.json")[Number(i)];
    const tx = await connectPharmacy(p);
    const wtAddr = (await (await signerFromEnv({ QORE_MNEMONIC: load("watchtower.json").mnemonic })).getAccounts())[0].address;
    const { post } = encodeReport(env, phKeys(Number(i)), JSON.parse(json), [{ member: wtAddr, encapsulationKey: wtKeys().kemPublicKey }]);
    ok(await tx.postRollupData({ rollupId: ROLLUP_ID, data: post }, { fee: "auto" }), `encrypted report (${post.length} bytes)`);
  },
  async batch(cheat) {
    const tx = await connect("operator.json");
    const ledger = state.ledger ? ledgerFrom(state.ledger) : new QledgerLedger();
    const plan = await planQledgerBatch(rest, { ...env, submitter: tx.address, ledger });
    const input = { ...plan.input };
    if (cheat === "cheat") { input.stateRoot = input.stateRoot.slice(); input.stateRoot[31] ^= 1; }
    ok(await tx.submitBatch(input, { fee: "auto", ...(cheat === "cheat" ? { anchor: "off" } : {}) }), `batch ${input.batchIndex}${cheat === "cheat" ? " (WRONG root on purpose)" : ""}`);
    if (cheat !== "cheat") { state.ledger = plan.ledger.accounts().map((a) => ({ id: bytesToHex(a.id), balance: String(a.balance), nonce: String(a.nonce) })); save(); }
  },
  async watch() {
    const tx = await connect("watchtower.json");
    const wt = new Watchtower(env, tx.address, wtKeys());
    const inbox = await rest.getInbox(ROLLUP_ID);
    const entries = await fetchQledgerEntries(rest, { ...env, from: 0n, to: BigInt(inbox.headSequence), accFrom: "" });
    const chainView = { entries: entries.map((e, k) => ({ seq: BigInt(k + 1), ...e })), batches: [] };
    for (const a of wt.scan(chainView)) ok(await tx.postRollupData({ rollupId: ROLLUP_ID, data: a.payload }, { fee: "auto" }), `ALERT ${a.alert.drug} lot ${a.alert.lot}`);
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
        ok(await tx.challengeBatch({ rollupId: ROLLUP_ID, batchIndex: BigInt(b.batchIndex), proof }, { fee: "auto" }), `challenge batch ${b.batchIndex}`);
        break;
      }
      ledger = ledger.clone(); const { executeQledger } = await import("@qorechain/rdk"); executeQledger(env, ledger, es);
    }
  },
  async receipt(n = "0") {
    const r = await buildSettlementReceipt(rdk, ROLLUP_ID, Number(n));
    const v = await verifySettlementReceipt(r, { client: rdk });
    console.log(`receipt batch ${n}: ${v.valid ? "VALID" : "NOT VALID"}`, v.checks);
  },
};
async function connectPharmacy(p) {
  const e = { QORE_MNEMONIC: p.mnemonic };
  const signer = await signerFromEnv(e);
  const [a] = await signer.getAccounts();
  const pqc = await pqcKeypairFromEnv(rdk, a.address, e);
  return rdk.connectTx(signer, { gasPrice: "0.15uqor", pqcKeypair: pqc.keypair, includePqcPublicKey: pqc.includePqcPublicKey });
}
function ledgerFrom(accts) { const l = new QledgerLedger(); for (const a of accts) l.set(hexToBytes(a.id), BigInt(a.balance), BigInt(a.nonce)); return l; }

const [cmd, ...args] = process.argv.slice(2);
if (!cmds[cmd]) { console.log(readFileSync(new URL(import.meta.url)).toString().split("\n").slice(3, 13).map((l) => l.replace(/^\/\/ ?/, "")).join("\n")); process.exit(cmd ? 1 : 0); }
if (!["status", "init", "receipt"].includes(cmd) && !existsSync(file("operator.json"))) { console.error("no testnet accounts yet: run  node src/testnet.js init  and fund them"); process.exit(1); }
cmds[cmd](...args).catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
