// Run the whole story locally and write web/data/state.json for the dashboard.
import { writeFileSync, mkdirSync } from "node:fs";
import { runScenario } from "../src/scenario.js";
import { hex } from "../src/bytes.js";
import { parseReport, decodeRegistration } from "../src/report.js";
import { decodeAlert } from "../src/alert.js";

const s = runScenario({ quiet: false });
const kindOf = (e) => e.poster.startsWith("deposit:") ? "deposit" : decodeRegistration(s.env, e.payload) ? "register" : parseReport(e.payload) ? "report" : decodeAlert(e.payload) ? "alert" : "qledger tx";
const label = new Map(s.pharmacies.map((p) => [p.addr, p.label]));
label.set(s.op.address, "Operator"); label.set(s.wt.address, "Watchtower");
const state = {
  generatedAt: new Date().toISOString(), env: s.env, height: s.chain.height,
  public: s.chain.entries.map((e) => ({ seq: String(e.seq), height: e.height, kind: kindOf(e), poster: label.get(e.poster.replace("deposit:", "")) ?? e.poster, bytes: e.payload.length, report: (() => { const r = parseReport(e.payload); return r ? { account: hex(r.accountId).slice(0, 12), commitment: hex(r.commitment).slice(0, 16), envelopeBytes: r.envelope.length } : null; })() })),
  batches: s.chain.batches.map((b) => ({ batchIndex: b.batchIndex, status: b.status, entries: Number(b.inboxEnd - b.inboxStart), stateRoot: hex(b.stateRoot).slice(0, 16), anchored: b.anchored, submittedAt: b.submittedAt, finalizedAt: b.finalizedAt ?? null })),
  pharmacies: s.pharmacies.map((p) => ({ label: p.label, account: hex(p.keys.accountId).slice(0, 12), staked: p.staked, rollupBalance: String(s.wt.live.get(p.keys.accountId).balance) })),
  watchtower: { reports: s.wt.reports.map((r) => ({ seq: String(r.seq), height: r.height, pharmacy: r.label, drug: r.body.drug, lot: r.body.lot, reaction: r.body.reaction, severity: r.body.severity, ageBand: r.body.ageBand })), dropped: s.wt.dropped.map((d) => ({ ...d, pharmacy: s.pharmacies.find((p) => hex(p.keys.accountId) === d.account)?.label })), events: s.wt.events },
  alerts: s.alerts.map((a) => ({ ...a.alert, bytes: a.payload.length })),
  verification: s.verification && { valid: s.verification.valid, checks: s.verification.checks },
  tampered: s.tampered && { valid: s.tampered.valid, checks: s.tampered.checks },
  fraud: s.fraud, receipt: { ...s.receipt, signature: s.receipt.signature.slice(0, 32) + "…" }, receiptCheck: s.receiptCheck, forgedReceiptValid: s.forgedReceipt.valid,
  withdrawal: s.withdrawal, log: s.chain.log,
};
mkdirSync(new URL("../web/data/", import.meta.url), { recursive: true });
writeFileSync(new URL("../web/data/state.json", import.meta.url), JSON.stringify(state, null, 2));
console.log("\nwrote web/data/state.json  (open the dashboard with: npm run dashboard)");
