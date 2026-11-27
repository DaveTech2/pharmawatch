// Verifiable alerts. An alert names a drug lot and the inbox posts that
// triggered it, and opens only each report's salted commitment (drug, lot,
// reaction class). Patient fields stay inside the ML-KEM envelopes.
import { sha256 } from "@noble/hashes/sha2.js";
import { QledgerLedger, executeQledger } from "@qorechain/rdk";
import { MAGIC_ALERT, MIN_STAKE_UQOR } from "./config.js";
import { te, td, h, lp, concat, Reader, hex, eq } from "./bytes.js";
import { sign87, verify87 } from "./crypto.js";
import { parseReport, decodeRegistration, verifyReportSignature, lotCommitment } from "./report.js";

const canon = (a) => te.encode(JSON.stringify(a));
export const alertMessage = (json) => h("pharmawatch/alert/v1", sha256(json));

export function encodeAlert(alert, wtSecretKey) {
  const json = canon(alert);
  const sig = sign87(alertMessage(json), wtSecretKey);
  return concat(te.encode(MAGIC_ALERT), lp(json), lp(sig));
}
export function decodeAlert(payload) {
  if (payload.length < 4 || td.decode(payload.subarray(0, 4)) !== MAGIC_ALERT) return null;
  const r = new Reader(payload.subarray(4));
  const json = r.lp().slice(); const sig = r.lp().slice();
  return { alert: JSON.parse(td.decode(json)), json, sig };
}

/**
 * Check an alert using only public data: the inbox entries (posted data any
 * node serves) and the watchtower's ML-DSA-87 public key. Optionally pass the
 * batches to also check the reports are covered by committed batches.
 */
export function verifyAlert(env, payload, wtPublicKey, entries, { batches, rangeHash } = {}) {
  const d = decodeAlert(payload);
  if (!d) return { valid: false, checks: { format: false } };
  const { alert, json, sig } = d;
  const checks = { format: true, watchtowerSignature: verify87(sig, alertMessage(json), wtPublicKey), chainBinding: alert.chainId === env.chainId && alert.rollupId === env.rollupId };
  const bySeq = new Map(entries.map((e) => [String(e.seq), e]));
  const regs = new Map();
  const ledger = new QledgerLedger();
  const stakeAt = new Map();
  // Replay the public inbox: registrations, deposits and qledger txs.
  const wanted = new Set(alert.reports.map((x) => String(x.seq)));
  for (const e of entries) {
    const reg = decodeRegistration(env, e.payload);
    if (reg) regs.set(hex(reg.accountId), reg);
    executeQledger(env, ledger, [{ height: e.height, poster: e.poster, payload: e.payload }]);
    if (wanted.has(String(e.seq))) {
      const rep = parseReport(e.payload);
      if (rep) stakeAt.set(String(e.seq), ledger.get(rep.accountId).balance);
    }
  }
  let sigOk = true, commitOk = true, stakeOk = true, registered = true, sameLot = true;
  const accounts = new Set(); const heights = [];
  for (const x of alert.reports) {
    const e = bySeq.get(String(x.seq));
    const rep = e && parseReport(e.payload);
    if (!rep) { sigOk = false; continue; }
    const reg = regs.get(hex(rep.accountId));
    if (!reg) { registered = false; continue; }
    if (!verifyReportSignature(env, rep, reg.publicKey)) sigOk = false;
    if (!eq(lotCommitment(env, { drug: alert.drug, lot: alert.lot, reaction: x.reaction }, new Uint8Array(Buffer.from(x.salt, "hex"))), rep.commitment)) commitOk = false;
    if ((stakeAt.get(String(x.seq)) ?? 0n) < BigInt(alert.minStake ?? MIN_STAKE_UQOR)) stakeOk = false;
    accounts.add(hex(rep.accountId)); heights.push(e.height);
  }
  checks.reportsRegistered = registered;
  checks.reportSignatures = sigOk;
  checks.commitmentsOpen = commitOk && sameLot;
  checks.stakedAtReport = stakeOk;
  checks.distinctPharmacies = accounts.size >= alert.threshold;
  checks.withinWindow = heights.length > 0 && Math.max(...heights) - Math.min(...heights) <= alert.windowBlocks;
  if (batches && rangeHash) {
    checks.inCommittedBatch = alert.reports.every((x) => batches.some((b) => b.status !== "rejected" && BigInt(x.seq) > b.inboxStart && BigInt(x.seq) <= b.inboxEnd && eq(b.dataHash, rangeHash(b.inboxStart, b.inboxEnd))));
  }
  return { valid: Object.values(checks).every(Boolean), checks, alert, distinct: accounts.size };
}
