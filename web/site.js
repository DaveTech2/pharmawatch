import { mountPrism } from "./prism.js";
import { mountScene } from "./scenes.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

mountPrism($("#prism"));

// hero tabs
const TABS = [
  "Report a bad reaction in a sealed envelope. Only the watchtower can open it.",
  "Read every post, catch a dishonest operator, and raise the alert when three pharmacies agree.",
  "Check any alert yourself, from public chain data. No patient field is ever revealed.",
  '<a href="try/" style="color:#fff;border-bottom:1px solid rgba(255,255,255,.4)">Open the playground</a>: real post-quantum keys in your browser. Or <code>npm i &amp;&amp; npm run demo</code>',
];
const tabs = [...document.querySelectorAll(".tabs button")], bar = $("#tabbar"), tt = $("#tabtext");
function selectTab(i) {
  tabs.forEach((b, k) => b.setAttribute("aria-selected", String(k === i)));
  const b = tabs[i], base = tabs[0].offsetLeft;
  bar.style.left = `${b.offsetLeft - base}px`; bar.style.width = `${b.offsetWidth}px`;
  tt.style.opacity = 0; setTimeout(() => { tt.innerHTML = TABS[i]; tt.style.opacity = 1; }, 160);
}
tabs.forEach((b, i) => b.addEventListener("click", () => selectTab(i)));
document.fonts?.ready.then(() => selectTab(0)); selectTab(0);

// how it works
const STEPS = [
  { id: "keys", name: "Register", badge: "ML-DSA-44", t: "linear-gradient(135deg,#9cc3ff,#1d2b55)",
    desc: "Each pharmacy holds a post-quantum signing key. That key is also its account inside the rollup, and it registers it with a signed proof that it owns it.",
    file: "src/report.js", code: `export function encodeRegistration(env, keys, label) {
  const sig = sign44(registerMessage(env, keys.publicKey, label), keys.secretKey);
  return concat(magic(MAGIC_REGISTER), lp(keys.publicKey), lp(te.encode(label)), lp(sig));
}` },
  { id: "stake", name: "Stake", badge: "depositToRollup", t: "radial-gradient(circle at 60% 50%,#ffd590,#3a2508 70%)",
    desc: "A pharmacy puts 1 QOR into its rollup account. Its reports count only while that deposit is there, so spam costs money.",
    file: "src/testnet.js", code: `ok(await tx.postRollupData({ rollupId: ROLLUP_ID, data: encodeRegistration(env, keys, p.label) }), \`register \${p.label}\`);
ok(await tx.depositToRollup({ rollupId: ROLLUP_ID, account: keys.accountId, amount: MIN_STAKE_UQOR }), "stake 1 QOR");` },
  { id: "report", name: "Report", badge: "ML-KEM-1024", t: "linear-gradient(90deg,#eee 0 45%,#3fbf7f 55%)",
    desc: "The case (drug, lot, reaction, age band) is sealed to the watchtower. In public there is only an account id, a random id and a salted commitment to the lot.",
    file: "src/report.js", code: `const commitment = lotCommitment(env, body, salt);
const plaintext = te.encode(JSON.stringify({ ...body, salt: hex(salt) }));
const envelope = seal({ ...env, recipients, plaintext });
const sig = sign44(reportMessage(env, keys.accountId, commitment, reportId, envelope), keys.secretKey);
const post = concat(magic(MAGIC_REPORT), keys.accountId, commitment, reportId, lp(envelope), lp(sig));` },
  { id: "chain", name: "Order and settle", badge: "qledger-v1 · based", t: "repeating-linear-gradient(90deg,#666 0 5px,#111 5px 8px)",
    desc: "Posts go through the rollup inbox on QoreChain, so nobody can reorder or drop them. The operator summarises them in batches and signs each anchor with ML-DSA-87.",
    file: "src/testnet.js", code: `const plan = await planQledgerBatch(rest, { ...env, submitter: tx.address, ledger });
ok(await tx.submitBatch(plan.input, { fee: "auto" }), \`batch \${plan.input.batchIndex}\`);` },
  { id: "watch", name: "Watch", badge: "fraud proof", t: "linear-gradient(90deg,#222 0 50%,#ff5a6e 50%)",
    desc: "A watchtower replays every batch. If a state root is wrong it proves it on chain, the batch is thrown out and the operator loses half its bond.",
    file: "src/testnet.js", code: `const { proof, honest } = buildQledgerFraudProof(env, ledger, accFrom, es);
if (bytesToHex(honest.stateRoot) !== b.stateRoot && !isFinal(b))
  ok(await tx.challengeBatch({ rollupId: ROLLUP_ID, batchIndex: BigInt(b.batchIndex), proof }), "challenge");` },
  { id: "detect", name: "Detect", badge: "threshold 3", t: "radial-gradient(circle,#ff7a7a 0 25%,#111 30%)",
    desc: "The watchtower opens the reports sent to it and counts distinct, staked pharmacies per drug lot. Three inside 600 blocks and the cluster is real.",
    file: "src/watchtower.js", code: `const recent = this.reports.filter((r) => r.body.drug === drug && r.body.lot === lot && now - r.height <= this.windowBlocks);
const firstPerPharmacy = new Map();
for (const r of recent) if (!firstPerPharmacy.has(r.account)) firstPerPharmacy.set(r.account, r);
if (firstPerPharmacy.size < this.threshold) return null;` },
  { id: "alert", name: "Alert", badge: "ML-DSA-87", t: "linear-gradient(135deg,#ff5a6e,#2a0a10)",
    desc: "The alert names the drug and lot and opens only the commitments behind it. Anyone can check ten things from public data. Patient fields stay sealed.",
    file: "src/alert.js", code: `const checks = { format: true,
  watchtowerSignature: verify87(sig, alertMessage(json), wtPublicKey),
  chainBinding: alert.chainId === env.chainId && alert.rollupId === env.rollupId };
// then: registered, signed, staked at report time, commitments open to the lot,
// distinct pharmacies, inside the window, inside a committed batch` },
  { id: "withdraw", name: "Withdraw", badge: "Merkle proof", t: "linear-gradient(180deg,#ffd590,#111)",
    desc: "A pharmacy that leaves signs a withdrawal. Once the batch is final, the deposit is paid on QoreChain with a Merkle proof. A second claim is refused.",
    file: "src/withdrawals.js", code: `export function buildClaims(env, batchIndex, ws) {
  return ws.map((w, i) => ({ withdrawal: w, input: { rollupId: env.rollupId, batchIndex,
    withdrawalIndex: w.index, recipient: w.recipient, denom: "uqor", amount: w.amount,
    proof: qledgerWithdrawalProof(env.chainId, env.rollupId, ws, i) } }));
}` },
];
const KW = new Set(["const", "let", "export", "function", "return", "await", "if", "for", "of", "new", "null", "true"]);
function hl(code) {
  const re = /(\/\/.*$)|("[^"\n]*"|`[^`]*`)|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Za-z_$][\w$]*)/gm;
  let out = "", last = 0, m;
  while ((m = re.exec(code))) {
    out += esc(code.slice(last, m.index)); last = re.lastIndex;
    const [tok, c, s, f, w] = m;
    if (c) out += `<span class="tk-c">${esc(c)}</span>`;
    else if (s) out += `<span class="tk-s">${esc(s)}</span>`;
    else if (f) out += KW.has(f) ? `<span class="tk-k">${f}</span>` : `<span class="tk-f">${f}</span>`;
    else out += KW.has(w) ? `<span class="tk-k">${w}</span>` : esc(tok);
  }
  return out + esc(code.slice(last));
}
const scene = mountScene($("#scene"));
const list = $("#steps");
list.innerHTML = STEPS.map((s, i) => `<li><button data-i="${i}"><span class="thumb" style="--t:${s.t}"></span>${s.name}</button></li>`).join("");
let cur = 0;
function show(i) {
  cur = i; const s = STEPS[i];
  list.querySelectorAll("button").forEach((b) => b.setAttribute("aria-current", String(+b.dataset.i === i)));
  $("#st-title").textContent = s.name; $("#st-desc").textContent = s.desc; $("#st-badge").textContent = s.badge;
  $("#st-file").innerHTML = `<span class="on">${s.file}</span><span>config.js</span><span>README.md</span>`;
  $("#st-code").innerHTML = hl(s.code);
  scene.set(s.id);
}
list.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) show(+b.dataset.i); });
show(0);
$("#copy").addEventListener("click", async (e) => {
  const btn = e.currentTarget, span = btn.querySelector("span");
  try { await navigator.clipboard.writeText(STEPS[cur].code); span.textContent = "Copied"; } catch { span.textContent = "Select and copy"; }
  setTimeout(() => (span.textContent = "Copy code"), 1400);
});

// nav colour follows the section under it
const nav = $("#nav");
function navState() {
  const y = 30, el = document.elementFromPoint(innerWidth / 2, y + 30);
  const light = el?.closest(".light");
  nav.classList.toggle("on-light", !!light);
  nav.classList.toggle("solid", scrollY > 40 && !light);
}
addEventListener("scroll", navState, { passive: true }); navState();
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || /input|textarea|select/i.test(e.target.tagName)) return;
  if (e.key === "t" || e.key === "T") location.href = "try/";
  if (e.key === "d" || e.key === "D") location.href = "demo/";
});

// reveal on scroll
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: 0.15 });
document.querySelectorAll(".reveal").forEach((el) => io.observe(el));

// live testnet panel
fetch("data/testnet.json").then((r) => r.json()).then((L) => {
  const row = (role, a, href, cls = "") => `<div class="row ${cls}"><span class="role">${role}</span><a class="addr" href="${href}" target="_blank" rel="noopener">${a}</a><a class="go" href="${href}" target="_blank" rel="noopener">explorer ↗</a></div>`;
  const ex = L.explorer;
  let html = row("operator", L.accounts.operator, `${ex}/address/${L.accounts.operator}`) + row("watchtower", L.accounts.watchtower, `${ex}/address/${L.accounts.watchtower}`);
  html += L.accounts.pharmacies.slice(0, 3).map((p, i) => row(`pharmacy ${i + 1}`, p.address, `${ex}/address/${p.address}`)).join("");
  html += L.txs.map((t) => row(t.what, t.hash, `${ex}/tx/${t.hash}`, "tx")).join("");
  $("#live-table").innerHTML = html;
  const st = $("#live-status");
  if (L.txs.length) { st.classList.add("ok"); st.innerHTML = `<i></i>${L.txs.length} transactions on chain`; $("#live-note").textContent = `Rollup ${L.rollupId} on ${L.network}. Every hash links to the QoreChain explorer.`; }
  else { st.innerHTML = "<i></i>keys ready · awaiting testnet QOR"; $("#live-note").textContent = `Rollup ${L.rollupId} goes live as soon as the operator holds the chain's 10,000 QOR rollup stake and 1,000 QOR submitter bond. The demo replay runs the same rules today.`; }
}).catch(() => { $("#live").style.display = "none"; });
