// PharmaWatch playground engine. The same rules as src/ (report, watchtower,
// alert), rewritten to run in a browser with crypto injected:
//   pq.dsa44 / pq.dsa87 : ML-DSA (FIPS 204) keygen, sign, verify
//   pq.kem              : ML-KEM-1024 (FIPS 203) keygen, encapsulate, decapsulate
//   pq.shake            : SHAKE-256, 32-byte output
// The chain is a local model: an ordered inbox with block heights. Nothing
// leaves the page.

export const CHAIN_ID = "qorechain-diana";
export const ROLLUP_ID = "pharmawatch-try";
export const THRESHOLD = 3;
export const WINDOW_BLOCKS = 600;
export const MIN_STAKE = 1_000_000n; // 1 QOR in uqor

export const te = new TextEncoder();
export const td = new TextDecoder();
export const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const unhex = (s) => {
  const h = String(s).replace(/^0x/, "");
  if (h.length % 2 || /[^0-9a-f]/i.test(h)) throw new Error("not hex");
  return Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
};
export const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, false); return b; };
const lp = (b) => concat(u32(b.length), b);

export function makeEngine(pq) {
  const env = { chainId: CHAIN_ID, rollupId: ROLLUP_ID };
  // Domain-tagged hash, same shape as src/bytes.js h().
  const h = (domain, ...parts) => pq.shake(concat(lp(te.encode(domain)), ...parts.map(lp)));
  const E = (s) => te.encode(s);
  const accountIdOf = (pk) => h("pharmawatch/account/v1", pk);

  const registerMessage = (pk, label) => h("pharmawatch/register/v1", E(env.chainId), E(env.rollupId), pk, E(label));
  const lotCommitment = ({ drug, lot, reaction }, salt) => h("pharmawatch/lot/v1", E(env.chainId), E(env.rollupId), E(drug), E(lot), E(reaction), salt);
  const reportMessage = (acct, commitment, reportId, envelope) => h("pharmawatch/report/v1", E(env.chainId), E(env.rollupId), acct, commitment, reportId, pq.shake(envelope));
  const alertMessage = (json) => h("pharmawatch/alert/v1", pq.shake(json));

  // ML-KEM-1024 envelope: kem ciphertext | 12-byte nonce | AES-256-GCM(body).
  async function aesKey(ss, usage) {
    const k = h("pharmawatch/envelope/v1", ss, E(env.chainId), E(env.rollupId));
    return crypto.subtle.importKey("raw", k, "AES-GCM", false, [usage]);
  }
  async function seal(kemPk, plaintext) {
    const { cipherText, sharedSecret } = pq.kem.encap(kemPk);
    const iv = pq.random(12);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: E(env.rollupId) }, await aesKey(sharedSecret, "encrypt"), plaintext));
    return concat(lp(cipherText), iv, ct);
  }
  async function unseal(kemSk, envelope) {
    const n = new DataView(envelope.buffer, envelope.byteOffset).getUint32(0, false);
    const kct = envelope.subarray(4, 4 + n), iv = envelope.subarray(4 + n, 16 + n), ct = envelope.subarray(16 + n);
    const ss = pq.kem.decap(kct, kemSk);
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: E(env.rollupId) }, await aesKey(ss, "decrypt"), ct));
  }

  const state = {
    height: 1, seq: 0, inbox: [], pharmacies: [], balances: new Map(),
    wt: null, wtReports: [], wtLog: [], alerts: [], alerted: new Set(), processed: 0,
  };

  function post(kind, poster, data) {
    const e = { seq: ++state.seq, height: state.height, kind, poster, ...data };
    state.inbox.push(e);
    return e;
  }

  function initWatchtower() {
    const dsa = pq.dsa87.keygen(pq.random(32));
    const kem = pq.kem.keygen();
    state.wt = { dsaPk: dsa.publicKey, dsaSk: dsa.secretKey, kemPk: kem.publicKey, kemSk: kem.secretKey };
    return state.wt;
  }

  function createPharmacy(label, { own = false } = {}) {
    const keys = pq.dsa44.keygen(pq.random(32));
    const p = { label, own, publicKey: keys.publicKey, secretKey: keys.secretKey, accountId: accountIdOf(keys.publicKey) };
    const sig = pq.dsa44.sign(registerMessage(p.publicKey, label), p.secretKey);
    post("register", label, { publicKey: p.publicKey, label, sig, bytes: 4 + 4 + p.publicKey.length + 4 + E(label).length + 4 + sig.length });
    state.pharmacies.push(p);
    state.balances.set(hex(p.accountId), 0n);
    return p;
  }
  const balanceOf = (p) => state.balances.get(hex(p.accountId)) ?? 0n;
  function stake(p) {
    post("deposit", p.label, { account: p.accountId, amount: MIN_STAKE, bytes: 44 });
    state.balances.set(hex(p.accountId), balanceOf(p) + MIN_STAKE);
  }
  function unstake(p) {
    const amt = balanceOf(p);
    if (amt <= 0n) return;
    post("withdraw", p.label, { account: p.accountId, amount: amt, bytes: 52 });
    state.balances.set(hex(p.accountId), 0n);
  }

  /** File a report as pharmacy p. `forge` signs with a fresh key that is not p's. */
  async function report(p, body, { forge = false } = {}) {
    const t0 = performance.now();
    const salt = pq.random(32), reportId = pq.random(16);
    const commitment = lotCommitment(body, salt);
    const plaintext = E(JSON.stringify({ ...body, salt: hex(salt) }));
    const envelope = await seal(state.wt.kemPk, plaintext);
    const t1 = performance.now();
    const sk = forge ? pq.dsa44.keygen(pq.random(32)).secretKey : p.secretKey;
    const sig = pq.dsa44.sign(reportMessage(p.accountId, commitment, reportId, envelope), sk);
    const t2 = performance.now();
    const bytes = 4 + 32 + 32 + 16 + 4 + envelope.length + 4 + sig.length;
    const e = post("report", p.label, { account: p.accountId, commitment, reportId, envelope, sig, bytes, plainBytes: plaintext.length, forged: forge });
    return { entry: e, salt, ms: { seal: t1 - t0, sign: t2 - t1 } };
  }

  function advance(blocks) { state.height += blocks; }

  // Public replay: who is registered, and each account's balance when a given seq landed.
  function replay(entries) {
    const regs = new Map(), bal = new Map(), at = new Map();
    for (const e of entries) {
      if (e.kind === "register") {
        if (pq.dsa44.verify(e.sig, registerMessage(e.publicKey, e.label), e.publicKey)) regs.set(hex(accountIdOf(e.publicKey)), { publicKey: e.publicKey, label: e.label });
      } else if (e.kind === "deposit") bal.set(hex(e.account), (bal.get(hex(e.account)) ?? 0n) + BigInt(e.amount));
      else if (e.kind === "withdraw") bal.set(hex(e.account), 0n);
      else if (e.kind === "report") at.set(e.seq, bal.get(hex(e.account)) ?? 0n);
    }
    return { regs, at };
  }
  const verifyReportSig = (e, pk) => eq(accountIdOf(pk), e.account) && pq.dsa44.verify(e.sig, reportMessage(e.account, e.commitment, e.reportId, e.envelope), pk);

  /** Watchtower: read new inbox entries, decrypt reports, count clusters, sign alerts. */
  async function watch() {
    const fresh = state.inbox.slice(state.processed);
    state.processed = state.inbox.length;
    const { regs, at } = replay(state.inbox);
    const log = (seq, ok, why, extra = {}) => state.wtLog.unshift({ seq, ok, why, height: state.height, ...extra });
    const newAlerts = [];
    for (const e of fresh) {
      if (e.kind !== "report") continue;
      const reg = regs.get(hex(e.account));
      if (!reg) { log(e.seq, false, "not registered"); continue; }
      if (!verifyReportSig(e, reg.publicKey)) { log(e.seq, false, "bad signature", { label: reg.label }); continue; }
      if ((at.get(e.seq) ?? 0n) < MIN_STAKE) { log(e.seq, false, "no stake", { label: reg.label }); continue; }
      let body;
      try {
        body = JSON.parse(td.decode(await unseal(state.wt.kemSk, e.envelope)));
        if (!eq(lotCommitment(body, unhex(body.salt)), e.commitment)) throw new Error("commitment mismatch");
      } catch { log(e.seq, false, "does not open", { label: reg.label }); continue; }
      const r = { seq: e.seq, height: e.height, account: hex(e.account), label: reg.label, body };
      state.wtReports.push(r);
      const dup = state.wtReports.some((x) => x !== r && x.account === r.account && x.body.drug === body.drug && x.body.lot === body.lot && r.height - x.height <= WINDOW_BLOCKS);
      log(e.seq, true, dup ? "counted once (same pharmacy)" : "counted", { label: reg.label, body });
      const a = await maybeAlert(body.drug, body.lot);
      if (a) newAlerts.push(a);
    }
    return newAlerts;
  }

  function clusterFor(drug, lot, now = state.height) {
    const recent = state.wtReports.filter((r) => r.body.drug === drug && r.body.lot === lot && now - r.height <= WINDOW_BLOCKS);
    const first = new Map();
    for (const r of recent) if (!first.has(r.account)) first.set(r.account, r);
    return [...first.values()];
  }

  async function maybeAlert(drug, lot) {
    const key = `${drug}|${lot}`;
    if (state.alerted.has(key)) return null;
    const hits = clusterFor(drug, lot);
    if (hits.length < THRESHOLD) return null;
    state.alerted.add(key);
    const alert = {
      v: 1, chainId: env.chainId, rollupId: env.rollupId, drug, lot,
      threshold: THRESHOLD, windowBlocks: WINDOW_BLOCKS, minStake: String(MIN_STAKE), height: state.height,
      reports: hits.map((r) => ({ seq: r.seq, reaction: r.body.reaction, salt: r.body.salt })),
    };
    const json = E(JSON.stringify(alert));
    const sig = pq.dsa87.sign(alertMessage(json), state.wt.dsaSk);
    const a = { alert, json: JSON.stringify(alert), sig: hex(sig), reactions: hits.map((r) => r.body.reaction) };
    state.alerts.push(a);
    post("alert", "Watchtower", { bytes: 4 + 4 + json.length + 4 + sig.length });
    return a;
  }

  /**
   * Check an alert from public data only: the inbox and the watchtower's
   * ML-DSA-87 public key. `jsonText` is the alert exactly as published.
   */
  function verifyAlert(jsonText, sigHex) {
    const checks = {};
    let alert, sig;
    try { alert = JSON.parse(jsonText); sig = unhex(sigHex); checks.format = Array.isArray(alert.reports); }
    catch { return { valid: false, checks: { format: false } }; }
    if (!checks.format) return { valid: false, checks };
    checks.watchtowerSignature = pq.dsa87.verify(sig, alertMessage(E(jsonText)), state.wt.dsaPk);
    checks.chainBinding = alert.chainId === env.chainId && alert.rollupId === env.rollupId;
    const { regs, at } = replay(state.inbox);
    const bySeq = new Map(state.inbox.map((e) => [e.seq, e]));
    let registered = true, sigs = true, opens = true, staked = true;
    const accts = new Set(), heights = [];
    for (const x of alert.reports) {
      const e = bySeq.get(Number(x.seq));
      if (!e || e.kind !== "report") { sigs = false; continue; }
      const reg = regs.get(hex(e.account));
      if (!reg) { registered = false; continue; }
      if (!verifyReportSig(e, reg.publicKey)) sigs = false;
      try { if (!eq(lotCommitment({ drug: alert.drug, lot: alert.lot, reaction: x.reaction }, unhex(x.salt)), e.commitment)) opens = false; }
      catch { opens = false; }
      if ((at.get(e.seq) ?? 0n) < BigInt(alert.minStake ?? MIN_STAKE)) staked = false;
      accts.add(hex(e.account)); heights.push(e.height);
    }
    checks.reportsRegistered = registered;
    checks.reportSignatures = sigs;
    checks.commitmentsOpen = opens;
    checks.stakedAtReport = staked;
    checks.distinctPharmacies = accts.size >= THRESHOLD && Number(alert.threshold) >= THRESHOLD;
    checks.withinWindow = heights.length > 0 && Math.max(...heights) - Math.min(...heights) <= Math.min(Number(alert.windowBlocks), WINDOW_BLOCKS);
    return { valid: Object.values(checks).every(Boolean), checks };
  }

  /** Flip one byte of an inbox report (as if a relay tampered with it). */
  function tamperEntry(seq) {
    const e = state.inbox.find((x) => x.seq === seq);
    if (!e || e.kind !== "report") return false;
    e.envelope = e.envelope.slice(); e.envelope[e.envelope.length - 1] ^= 1; e.tampered = true;
    return true;
  }

  return { env, state, initWatchtower, createPharmacy, stake, unstake, balanceOf, report, advance, watch, clusterFor, verifyAlert, tamperEntry, unseal };
}
