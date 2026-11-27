// The PharmaWatch watchtower has two jobs:
//  1. Settlement safety: replay every batch from the inbox and challenge any
//     batch whose state root or withdrawals root is wrong (qledger fraud proof,
//     re-executed by the chain itself, bond slashed).
//  2. Signal detection: decrypt the ML-KEM report envelopes it is a recipient
//     of, count distinct staked pharmacies per drug lot inside a time window,
//     and publish an ML-DSA-87 signed alert when the threshold is crossed.
import { QledgerLedger, executeQledger, buildQledgerFraudProof } from "@qorechain/rdk";
import { THRESHOLD, WINDOW_BLOCKS, MIN_STAKE_UQOR } from "./config.js";
import { hex, eq } from "./bytes.js";
import { parseReport, decodeRegistration, verifyReportSignature, openReport } from "./report.js";
import { encodeAlert } from "./alert.js";

export class Watchtower {
  constructor(env, address, keys, { threshold = THRESHOLD, windowBlocks = WINDOW_BLOCKS, minStake = MIN_STAKE_UQOR } = {}) {
    Object.assign(this, { env, address, keys, threshold, windowBlocks, minStake });
    this.member = address;
    this.batchLedgers = [new QledgerLedger()];
    this.judged = new Set();
    this.live = new QledgerLedger(); // replay of every inbox entry, in order
    this.seen = 0;
    this.registry = new Map();
    this.reports = []; // decrypted, for the watchtower only
    this.dropped = [];
    this.alerted = new Set();
    this.alerts = [];
    this.events = [];
  }
  ev(kind, detail) { this.events.push({ kind, ...detail }); }

  /** Job 1: check every new batch, challenge the bad ones. */
  checkBatches(chain) {
    const out = [];
    for (const b of chain.batches) {
      const key = `${b.batchIndex}:${hex(b.stateRoot)}`;
      if (b.status !== "submitted" || this.judged.has(key)) continue;
      this.judged.add(key);
      const accepted = chain.batches.filter((x) => x.status !== "rejected" && x.batchIndex < b.batchIndex).length;
      this.batchLedgers.length = accepted + 1;
      const parent = this.batchLedgers[accepted];
      const entries = chain.inboxRange(b.inboxStart, b.inboxEnd).map((e) => ({ height: e.height, poster: e.poster, payload: e.payload }));
      const { proof, honest } = buildQledgerFraudProof(this.env, parent, b.accFrom, entries);
      const ok = eq(honest.stateRoot, b.stateRoot) && eq(honest.withdrawalsRoot, b.withdrawalsRoot);
      if (ok) {
        const l = parent.clone(); executeQledger(this.env, l, entries); this.batchLedgers.push(l);
        this.ev("batchOk", { batchIndex: b.batchIndex });
        out.push({ batchIndex: b.batchIndex, ok: true });
      } else {
        const upheld = chain.challenge(this.address, b.batchIndex, proof);
        this.ev("fraudCaught", { batchIndex: b.batchIndex, claimed: hex(b.stateRoot), honest: hex(honest.stateRoot), upheld });
        out.push({ batchIndex: b.batchIndex, ok: false, upheld, honestRoot: hex(honest.stateRoot) });
      }
    }
    return out;
  }

  /** Job 2: read new inbox posts, decrypt reports, look for clusters. */
  scan(chain) {
    const newAlerts = [];
    for (; this.seen < chain.entries.length; this.seen++) {
      const e = chain.entries[this.seen];
      executeQledger(this.env, this.live, [{ height: e.height, poster: e.poster, payload: e.payload }]);
      const reg = decodeRegistration(this.env, e.payload);
      if (reg) { this.registry.set(hex(reg.accountId), reg); this.ev("registered", { label: reg.label, seq: String(e.seq) }); continue; }
      const rep = parseReport(e.payload);
      if (!rep) continue;
      const id = hex(rep.accountId);
      const reg2 = this.registry.get(id);
      const why = !reg2 ? "unregistered" : !verifyReportSignature(this.env, rep, reg2.publicKey) ? "bad signature" : this.live.get(rep.accountId).balance < this.minStake ? "no stake" : null;
      if (why) { this.dropped.push({ seq: String(e.seq), account: id, why }); this.ev("dropped", { seq: String(e.seq), why }); continue; }
      let body;
      try { body = openReport(this.env, rep, this.member, this.keys.kemSeed); } catch (err) { this.dropped.push({ seq: String(e.seq), account: id, why: "cannot open" }); continue; }
      this.reports.push({ seq: e.seq, height: e.height, account: id, label: reg2.label, body });
      const a = this.evaluate(e.height, body.drug, body.lot);
      if (a) newAlerts.push(a);
    }
    return newAlerts;
  }

  /** Distinct pharmacies per (drug, lot) in the window ending now. One report per pharmacy counts. */
  evaluate(now, drug, lot) {
    const key = `${drug}|${lot}`;
    if (this.alerted.has(key)) return null;
    const recent = this.reports.filter((r) => r.body.drug === drug && r.body.lot === lot && now - r.height <= this.windowBlocks);
    const firstPerPharmacy = new Map();
    for (const r of recent) if (!firstPerPharmacy.has(r.account)) firstPerPharmacy.set(r.account, r);
    if (firstPerPharmacy.size < this.threshold) return null;
    this.alerted.add(key);
    const picked = [...firstPerPharmacy.values()];
    const alert = {
      v: 1, chainId: this.env.chainId, rollupId: this.env.rollupId, drug, lot,
      threshold: this.threshold, windowBlocks: this.windowBlocks, minStake: String(this.minStake), issuedAt: now,
      reactions: Object.fromEntries(Object.entries(picked.reduce((m, r) => ((m[r.body.reaction] = (m[r.body.reaction] ?? 0) + 1), m), {}))),
      reports: picked.map((r) => ({ seq: String(r.seq), reaction: r.body.reaction, salt: r.body.salt })),
    };
    const payload = encodeAlert(alert, this.keys.dsaSecretKey);
    this.alerts.push({ alert, payload });
    this.ev("alert", { drug, lot, pharmacies: picked.length });
    return { alert, payload };
  }
}
