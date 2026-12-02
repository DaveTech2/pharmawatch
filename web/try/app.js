import { loadPQ } from "./pq.js";
import { makeEngine, hex, THRESHOLD, WINDOW_BLOCKS } from "./engine.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const short = (b, n = 10) => (typeof b === "string" ? b : hex(b)).slice(0, n) + "…";
const kb = (n) => n.toLocaleString() + " B";
const ms = (x) => (x < 1 ? "<1" : Math.round(x)) + " ms";

const DRUGS = {
  "Amoxicillin 500 mg": ["AMX-2611-B", "AMX-2611-C", "AMX-2610-A"],
  "Artemether/Lumefantrine 20/120 mg": ["ART-2611-07", "ART-2611-08", "ART-2609-04"],
  "Paracetamol 500 mg": ["PCM-2611-11", "PCM-2611-12"],
  "Metformin 500 mg": ["MET-2611-05", "MET-2608-02"],
  "Ciprofloxacin 500 mg": ["CIP-2611-09", "CIP-2610-03"],
};
const REACTIONS = ["severe skin reaction", "anaphylaxis", "liver injury signs", "no effect (suspected fake)", "mild rash", "nausea", "dizziness"];
const OTHERS = [
  ["Westlands Pharmacy, Nairobi", true], ["Osu Chemists, Accra", true], ["Bandra Care Chemists, Mumbai", true],
  ["Jardins Pharmacy, São Paulo", true], ["Kreuzberg Apotheke, Berlin", false],
];
const QUESTS = [
  ["file", "Seal and post your first report", "Make a key, stake, then file a report in step 2."],
  ["alone", "Try to raise an alert on your own", "Report the same batch twice. The watchtower counts each pharmacy once."],
  ["nostake", "Report without a stake", "Berlin has no stake, or withdraw yours. Unstaked reports are ignored, so spam costs money."],
  ["forge", "Send a forged report", "Use Forge on another pharmacy: signed with the wrong key, it is thrown out."],
  ["alert", "Raise a real alert", `${THRESHOLD} different staked pharmacies, same batch, inside ${WINDOW_BLOCKS} blocks.`],
  ["break", "Fake an alert and get caught", "Change the batch, flip a signature byte, or edit the JSON, then verify."],
];

let pq, en, me = null, others = [], view = "public", lastReceipt = null, sel = 0, edit = null;
const done = new Set(JSON.parse(sessionStorageGet("pw-quests") || "[]"));
function sessionStorageGet(k) { try { return sessionStorage.getItem(k); } catch { return null; } }
function sessionStorageSet(k, v) { try { sessionStorage.setItem(k, v); } catch {} }

function toast(html, kind = "") {
  const t = document.createElement("div");
  t.className = `toast ${kind}`; t.innerHTML = html;
  $("#toasts").append(t);
  requestAnimationFrame(() => t.classList.add("in"));
  setTimeout(() => { t.classList.remove("in"); setTimeout(() => t.remove(), 300); }, 3200);
}
function quest(id) {
  if (done.has(id)) return;
  done.add(id); sessionStorageSet("pw-quests", JSON.stringify([...done]));
  const q = QUESTS.find((x) => x[0] === id);
  toast(`<b>✓ ${esc(q[1])}</b>`, "good");
  renderQuests();
}

// ---------- boot
async function boot() {
  try {
    const t0 = performance.now();
    pq = await loadPQ();
    start();
    $("#banner").innerHTML = `<b>Live in your browser.</b> Real post-quantum crypto from <span class="mono">${esc(pq.name)}</span>: ML-DSA-44 pharmacy keys, ML-KEM-1024 sealed reports, ML-DSA-87 alerts. The chain is a local model, so nothing leaves this page. <span class="hint">Loaded in ${ms(performance.now() - t0)}.</span>`;
  } catch (e) {
    console.error(e);
    $("#banner").innerHTML = `<b>Could not load the crypto library.</b> The playground fetches <span class="mono">@noble/post-quantum</span> from a CDN, and that request was blocked. Check your connection or ad blocker and reload, or watch the <a href="../demo/">full replay</a>.`;
    $("#banner").classList.add("err");
  }
}

function start() {
  en = makeEngine(pq);
  en.initWatchtower();
  me = null; lastReceipt = null; sel = 0; edit = null;
  others = OTHERS.map(([label, staked]) => { const p = en.createPharmacy(label); if (staked) en.stake(p); return p; });
  en.advance(1);
  fillForm();
  renderAll();
}

function fillForm() {
  const d = $("#fDrug");
  d.innerHTML = Object.keys(DRUGS).map((k) => `<option>${esc(k)}</option>`).join("");
  $("#fReaction").innerHTML = REACTIONS.map((r) => `<option>${esc(r)}</option>`).join("");
  syncLots(true);
}
function syncLots(reset) {
  const lots = DRUGS[$("#fDrug").value];
  $("#lotList").innerHTML = lots.map((l) => `<option value="${l}">`).join("");
  if (reset || !$("#fLot").value) $("#fLot").value = lots[0];
}
const formBody = (reaction) => ({
  drug: $("#fDrug").value, lot: ($("#fLot").value || "").trim().toUpperCase() || "LOT-1",
  reaction: reaction ?? $("#fReaction").value, severity: $("#fSeverity").value, ageBand: $("#fAge").value,
});

// ---------- actions
async function after(newAlerts) {
  for (const e of en.state.wtLog.filter((l) => !l.seen)) {
    e.seen = true;
    if (e.why === "no stake") quest("nostake");
    if (e.why === "bad signature") quest("forge");
    if (e.why.startsWith("counted once") && me && e.label === me.label) quest("alone");
  }
  for (const a of newAlerts) {
    sel = en.state.alerts.indexOf(a); edit = null;
    toast(`<b>⚠ Alert signed:</b> ${esc(a.alert.drug)} · ${esc(a.alert.lot)}`, "bad");
    quest("alert");
    setTimeout(() => $("#alertsCard").scrollIntoView({ behavior: "smooth", block: "center" }), 250);
  }
  renderAll();
}
async function postReport(p, opts = {}, reaction) {
  en.advance(1 + Math.floor(Math.random() * 3));
  const r = await en.report(p, formBody(reaction), opts);
  toast(`Block ${r.entry.height} · <span class="mono">#${r.entry.seq}</span> report from ${esc(p.label.split(",")[0])}${opts.forge ? " (forged)" : ""}`);
  return r;
}

$("#fDrug").addEventListener("change", () => syncLots(true));
$("#reportForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!en || !me) return;
  const btn = $("#fSubmit"); btn.disabled = true; btn.textContent = "Sealing…";
  try {
    await new Promise((r) => setTimeout(r, 30));
    const r = await postReport(me);
    lastReceipt = { ...r, body: formBody() };
    quest("file");
    await after(await en.watch());
  } catch (e) {
    console.error(e); toast("Something went wrong sealing that report. Try again.", "bad");
  } finally { btn.textContent = "Seal and post report"; btn.disabled = !me; }
});

document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-act]");
  if (!b || !en) return;
  const act = b.dataset.act, i = Number(b.dataset.i);
  b.disabled = true;
  try {
    if (act === "mkkey") {
      const name = ($("#meName").value || "").trim() || "My Pharmacy, Lagos";
      me = en.createPharmacy(name, { own: true }); en.advance(1);
      toast(`Key made · ${kb(me.publicKey.length)} ML-DSA-44 public key`);
    } else if (act === "stake") { en.advance(1); en.stake(me); toast("1 QOR staked on the rollup"); }
    else if (act === "unstake") { en.advance(1); en.unstake(me); toast("Stake withdrawn. Your next reports will not count."); }
    else if (act === "ostake") { en.advance(1); const p = others[i]; en.balanceOf(p) > 0n ? en.unstake(p) : en.stake(p); }
    else if (act === "oreport") { await postReport(others[i], {}, REACTIONS[Math.floor(Math.random() * 3)]); await after(await en.watch()); return; }
    else if (act === "oforge") { await postReport(others[i], { forge: true }); await after(await en.watch()); return; }
    else if (act === "tamper") { en.tamperEntry(i); toast(`Flipped one byte of report <span class="mono">#${i}</span>. Anyone replaying the inbox will notice.`); }
    else if (act === "sel") { sel = i; edit = null; }
    else if (act === "fake") { fake(b.dataset.kind); return; }
    else if (act === "verify") { runVerify(); return; }
    else if (act === "copy") {
      const a = en.state.alerts[sel];
      try { await navigator.clipboard.writeText(JSON.stringify({ alert: JSON.parse(a.json), signature: a.sig }, null, 2)); toast("Alert copied"); } catch { toast("Copy blocked by the browser"); }
      b.disabled = false; return;
    }
    renderAll();
  } finally { b.disabled = false; }
});
$("#noise").addEventListener("click", async () => {
  if (!en) return;
  const staked = [...others, ...(me ? [me] : [])].filter((p) => en.balanceOf(p) > 0n);
  if (!staked.length) { toast("Every pharmacy is unstaked, so there is nobody to report. Stake one first."); return; }
  for (let k = 0; k < 3; k++) {
    const p = staked[Math.floor(Math.random() * staked.length)];
    const drug = Object.keys(DRUGS)[Math.floor(Math.random() * 5)], lots = DRUGS[drug];
    en.advance(1 + Math.floor(Math.random() * 4));
    await en.report(p, { drug, lot: lots[lots.length - 1], reaction: REACTIONS[4 + Math.floor(Math.random() * 3)], severity: "mild", ageBand: "40-64" });
  }
  toast("3 everyday mild reports from random pharmacies");
  await after(await en.watch());
});
$("#skip").addEventListener("click", () => {
  if (!en) return; en.advance(700); toast("700 blocks later (about 70 minutes). Older reports fall out of the window."); renderAll(); });
$("#reset").addEventListener("click", () => {
  if (!pq) return; done.clear(); sessionStorageSet("pw-quests", "[]"); start(); toast("Fresh chain, fresh keys"); });
document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => {
  view = b.dataset.v; document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x === b)); if (en) renderInbox();
}));

// ---------- faking alerts
function fake(kind) {
  const a = en.state.alerts[sel]; if (!a) return;
  if (kind !== "restore") syncEdit(a);
  let j;
  try { j = JSON.parse(edit?.json ?? a.json); } catch { toast("The alert JSON does not parse. Fix it or press Restore."); return; }
  let sig = edit?.sig ?? a.sig;
  if (kind === "lot") { const lots = DRUGS[j.drug] || []; j.lot = lots.find((l) => l !== j.lot) || j.lot + "X"; }
  if (kind === "drop" && Array.isArray(j.reports)) { j.reports = j.reports.slice(0, -1); j.threshold = j.reports.length; }
  if (kind === "salt" && Array.isArray(j.reports) && j.reports[0]) { const r = j.reports[0]; r.reaction = r.reaction === "nausea" ? "anaphylaxis" : "nausea"; }
  if (kind === "sig") { const k = 40; sig = sig.slice(0, k) + ((parseInt(sig[k], 16) ^ 1).toString(16)) + sig.slice(k + 1); }
  if (kind === "restore") { $("#alertJson")?.remove(); edit = null; renderAlerts(); runVerify(); return; }
  edit = { json: kind === "sig" ? (edit?.json ?? a.json) : JSON.stringify(j), sig };
  $("#alertJson")?.remove(); // the textarea still shows the old JSON; drop it so the re-render keeps this edit
  renderAlerts(); runVerify();
}
function syncEdit(a) {
  const ta = $("#alertJson"); if (!ta || ta.dataset.sel !== String(sel)) return;
  let compact = ta.value.trim(); try { compact = JSON.stringify(JSON.parse(compact)); } catch {}
  const sig = edit?.sig ?? a.sig;
  edit = compact !== a.json || sig !== a.sig ? { json: compact, sig } : null;
}
function runVerify() {
  const a = en.state.alerts[sel]; if (!a) return;
  syncEdit(a);
  const sig = edit?.sig ?? a.sig;
  const t0 = performance.now();
  const v = en.verifyAlert(edit ? edit.json : a.json, sig);
  const out = $("#verifyOut");
  out.innerHTML = `<div class="vhead ${v.valid ? "ok" : "bad"}">${v.valid ? "✓ Alert verifies" : "✗ Rejected"} <span class="hint">${Object.values(v.checks).filter(Boolean).length} of ${Object.keys(v.checks).length} checks · ${ms(performance.now() - t0)}</span></div>
    <div class="checks">${Object.entries(v.checks).map(([k, ok]) => `<span class="pill ${ok ? "ok" : "bad"}">${ok ? "✓" : "✗"} ${label(k)}</span>`).join("")}</div>`;
  out.classList.remove("flash"); void out.offsetWidth; out.classList.add("flash");
  if (!v.valid) quest("break");
}
const LABELS = { format: "format", watchtowerSignature: "watchtower signature", chainBinding: "right chain", reportsRegistered: "pharmacies registered", reportSignatures: "report signatures", commitmentsOpen: "commitments open to this lot", stakedAtReport: "staked at report time", distinctPharmacies: `${THRESHOLD}+ distinct pharmacies`, withinWindow: "inside the window" };
const label = (k) => LABELS[k] || k;

// ---------- render
function renderAll() { renderQuests(); renderMe(); renderReceipt(); renderOthers(); renderWatch(); renderAlerts(); renderInbox(); }

function renderQuests() {
  $("#questList").innerHTML = QUESTS.map(([id, t, h]) => `<li class="${done.has(id) ? "done" : ""}"><span class="tick">${done.has(id) ? "✓" : ""}</span><div><b>${esc(t)}</b><span class="hint">${esc(h)}</span></div></li>`).join("");
  $("#questCount").textContent = done.size === QUESTS.length ? "All six done. You have seen every rule PharmaWatch enforces." : `${done.size} of ${QUESTS.length}`;
  $("#quests").classList.toggle("complete", done.size === QUESTS.length);
}

function renderMe() {
  const body = $("#me .body");
  if (!me) {
    body.innerHTML = `<p class="hint">Your pharmacy signs everything with an ML-DSA-44 key. The same key controls its rollup account, so one key is one identity.</p>
      <div class="inline"><input id="meName" value="My Pharmacy, Lagos" maxlength="40" aria-label="Pharmacy name" /><button class="go" data-act="mkkey" type="button">Make my key</button></div>`;
    $("#fSubmit").disabled = true; $("#fHint").textContent = "Make your pharmacy key first.";
    return;
  }
  const staked = en.balanceOf(me) > 0n;
  body.innerHTML = `<div class="idcard">
      <div><b>${esc(me.label)}</b><div class="mono hint" title="${hex(me.accountId)}">account ${short(me.accountId, 16)}</div></div>
      <div class="idstat"><span class="pill ${staked ? "ok" : "warn"}">${staked ? "1 QOR staked" : "not staked"}</span></div>
    </div>
    <div class="kv"><span>public key</span><b>${kb(me.publicKey.length)}</b><span>secret key</span><b>${kb(me.secretKey.length)} <span class="hint">stays in this tab</span></b></div>
    <div class="inline">${staked ? `<button class="sbtn" data-act="unstake" type="button">Withdraw stake</button>` : `<button class="go" data-act="stake" type="button">Stake 1 QOR</button>`}
    <span class="hint">${staked ? "Your reports count while the stake is there." : "Reports from unstaked pharmacies are ignored."}</span></div>`;
  $("#fSubmit").disabled = false;
  $("#fHint").textContent = staked ? "Sealed to the watchtower's ML-KEM-1024 key, then signed with yours." : "You can post, but without a stake the watchtower will ignore it. Try it.";
}

function renderReceipt() {
  const r = lastReceipt, el = $("#receipt");
  if (!r) { el.innerHTML = ""; return; }
  const e = r.entry;
  const log = en.state.wtLog.find((l) => l.seq === e.seq);
  el.innerHTML = `<div class="receipt">
    <div class="rhead"><b>Report <span class="mono">#${e.seq}</span> posted at block ${e.height}</b>${log ? `<span class="pill ${log.ok ? "ok" : "bad"}">${log.ok ? "✓ " : "✗ "}${esc(log.why)}</span>` : ""}</div>
    <div class="split">
      <div><p class="cap">What QoreChain stores</p>
        <div class="kv"><span>account</span><b class="mono">${short(e.account)}</b><span>commitment</span><b class="mono">${short(e.commitment)}</b>
        <span>envelope</span><b>🔒 ${kb(e.envelope.length)}</b><span>signature</span><b>${kb(e.sig.length)}</b><span>total post</span><b>${kb(e.bytes)}</b></div></div>
      <div><p class="cap">What only the watchtower can open</p>
        <pre class="json">${esc(JSON.stringify(r.body, null, 1))}</pre></div>
    </div>
    <p class="hint">Sealed in ${ms(r.ms.seal)}, signed in ${ms(r.ms.sign)}. ${kb(e.plainBytes)} of case data became ${kb(e.bytes)} on chain. No name, no ID, no address.</p>
  </div>`;
}

function renderOthers() {
  $("#others .body").innerHTML = `<div class="olist">${others.map((p, i) => {
    const s = en.balanceOf(p) > 0n;
    return `<div class="orow"><div class="oname">${esc(p.label)}<button class="pill ${s ? "ok" : "warn"} toggle" data-act="ostake" data-i="${i}" type="button" title="Toggle stake">${s ? "staked" : "no stake"}</button></div>
      <div class="obtns"><button class="sbtn" data-act="oreport" data-i="${i}" type="button">Report this batch</button><button class="sbtn ghost" data-act="oforge" data-i="${i}" type="button" title="Post a report in this pharmacy's name, signed with a different key">Forge</button></div></div>`;
  }).join("")}</div>`;
}

function renderWatch() {
  $("#wtKey").textContent = `ML-DSA-87 key ${kb(en.state.wt.dsaPk.length)} · ML-KEM-1024 key ${kb(en.state.wt.kemPk.length)}`;
  const lots = new Map();
  for (const r of en.state.wtReports) lots.set(`${r.body.drug}|${r.body.lot}`, r.body);
  const now = en.state.height;
  const rows = [...lots.values()].map((b) => {
    const hits = en.clusterFor(b.drug, b.lot);
    const fired = en.state.alerts.some((a) => a.alert.drug === b.drug && a.alert.lot === b.lot);
    const oldest = hits.length ? Math.min(...hits.map((h) => h.height)) : now;
    return { b, n: hits.length, fired, left: WINDOW_BLOCKS - (now - oldest) };
  }).sort((x, y) => y.fired - x.fired || y.n - x.n).slice(0, 6);
  $("#meters").innerHTML = rows.length ? rows.map(({ b, n, fired, left }) => `<div class="meter ${fired ? "fired" : ""}">
      <div class="mtop"><span><b>${esc(b.lot)}</b> <span class="hint">${esc(b.drug)}</span></span><span class="hint">${fired ? "alert raised" : n ? `${n} of ${THRESHOLD} pharmacies · ${Math.max(0, left)} blocks left` : "window closed"}</span></div>
      <div class="bar">${Array.from({ length: THRESHOLD }, (_, k) => `<i class="${k < n || fired ? "on" : ""}"></i>`).join("")}</div></div>`).join("")
    : `<p class="hint">Waiting for reports. The watchtower decrypts each one, checks its signature and stake, and counts distinct pharmacies per batch.</p>`;
  $("#wtLog").innerHTML = en.state.wtLog.length ? `<p class="cap">Decisions</p>${en.state.wtLog.slice(0, 7).map((l) => `<div class="logrow"><span class="mono">#${l.seq}</span><span class="pill ${l.ok ? "ok" : "bad"}">${l.ok ? "✓" : "✗"} ${esc(l.why)}</span><span class="hint">${esc((l.label || "unknown").split(",")[0])}${l.body ? ` · ${esc(l.body.lot)}` : ""}</span></div>`).join("")}` : "";
}

function renderAlerts() {
  const A = en.state.alerts, el = $("#alerts");
  if (!A.length) {
    el.innerHTML = `<div class="empty"><div class="ring"></div><p>No alert yet.</p><p class="hint">${THRESHOLD} different staked pharmacies need to report the same batch within ${WINDOW_BLOCKS} blocks. Report one yourself, then ask two others to report the same batch.</p></div>`;
    return;
  }
  if (!A[sel]) sel = A.length - 1;
  const a = A[sel];
  syncEdit(a); // keep unsaved hand edits when something else re-renders the page
  let shown = edit ? edit.json : a.json;
  try { shown = JSON.stringify(JSON.parse(shown), null, 2); } catch {}
  el.innerHTML = `${A.length > 1 ? `<div class="tabsel">${A.map((x, i) => `<button class="sbtn ${i === sel ? "on" : ""}" data-act="sel" data-i="${i}" type="button">${esc(x.alert.lot)}</button>`).join("")}</div>` : ""}
    <div class="alert"><h3>⚠ ${esc(a.alert.drug)} · batch ${esc(a.alert.lot)}</h3>
      <div>${a.alert.reports.length} independent staked pharmacies inside ${a.alert.windowBlocks} blocks. Reactions: ${a.reactions.map(esc).join(", ")}.</div>
      <div class="hint">Points at inbox posts ${a.alert.reports.map((r) => "#" + r.seq).join(", ")} and opens only their salted commitments. Signature ${kb(a.sig.length / 2)}.</div>
    </div>
    <div class="breaker">
      <p class="cap">Try to fake it</p>
      <div class="fakes">
        <button class="sbtn" data-act="fake" data-kind="lot" type="button">Blame another batch</button>
        <button class="sbtn" data-act="fake" data-kind="salt" type="button">Change a reaction</button>
        <button class="sbtn" data-act="fake" data-kind="drop" type="button">Claim it with 2 reports</button>
        <button class="sbtn" data-act="fake" data-kind="sig" type="button">Flip a signature bit</button>
        <button class="sbtn ghost" data-act="fake" data-kind="restore" type="button">Restore</button>
      </div>
      <textarea id="alertJson" data-sel="${sel}" spellcheck="false" aria-label="Alert JSON, editable">${esc(shown)}</textarea>
      <div class="inline"><button class="go" data-act="verify" type="button">Verify from public data</button><button class="sbtn ghost" data-act="copy" type="button">Copy alert</button>${edit ? `<span class="pill warn">edited</span>` : ""}</div>
      <div id="verifyOut"></div>
      <p class="hint">Verification uses only the public inbox and the watchtower's public key, never the sealed cases. Tip: flip a byte of one of the alert's reports in the inbox below, then verify the untouched alert.</p>
    </div>`;
  runVerifyQuiet();
}
function runVerifyQuiet() {
  const a = en.state.alerts[sel]; if (!a) return;
  const v = en.verifyAlert(edit ? edit.json : a.json, edit?.sig ?? a.sig);
  $("#verifyOut").innerHTML = `<div class="vhead ${v.valid ? "ok" : "bad"}">${v.valid ? "✓ Alert verifies" : "✗ Rejected"}</div><div class="checks">${Object.entries(v.checks).map(([k, ok]) => `<span class="pill ${ok ? "ok" : "bad"}">${ok ? "✓" : "✗"} ${label(k)}</span>`).join("")}</div>`;
  if (!v.valid) quest("break");
}

function renderInbox() {
  const s = en.state;
  $("#chainInfo").textContent = `block ${s.height} · ${s.inbox.length} posts`;
  const opened = new Map(s.wtReports.map((r) => [r.seq, r]));
  const why = new Map(s.wtLog.map((l) => [l.seq, l]));
  const rows = [...s.inbox].reverse().slice(0, 60).map((e) => {
    let c = `<span class="hint">${kb(e.bytes)}</span>`;
    if (e.kind === "register") c = `<span class="hint">ML-DSA-44 key ${kb(e.publicKey.length)}, self-signed</span>`;
    if (e.kind === "deposit") c = `<span class="hint">+1 QOR to account ${short(e.account, 8)}</span>`;
    if (e.kind === "withdraw") c = `<span class="hint">stake withdrawn</span>`;
    if (e.kind === "alert") c = `<span class="pill bad">⚠ signed alert</span> <span class="hint">${kb(e.bytes)}</span>`;
    if (e.kind === "report") {
      const r = opened.get(e.seq), l = why.get(e.seq);
      c = view === "public"
        ? `<span class="locked">🔒 ${kb(e.envelope.length)} envelope · commitment <span class="mono">${short(e.commitment, 12)}</span></span>`
        : r ? `${esc(r.body.drug)} · <b>${esc(r.body.lot)}</b> · ${esc(r.body.reaction)} (${esc(r.body.severity)}) · age ${esc(r.body.ageBand)}`
        : `<span class="pill bad">ignored: ${esc(l?.why ?? "pending")}</span>`;
      if (e.tampered) c += ` <span class="pill warn">tampered</span>`;
      else c += ` <button class="mini" data-act="tamper" data-i="${e.seq}" type="button" title="Flip one byte of this post">flip a byte</button>`;
    }
    const mine = me && e.poster === me.label;
    return `<div class="inbox-row ${mine ? "mine" : ""} k-${e.kind}"><div class="inbox-meta"><span class="mono">#${e.seq}</span><span>${e.kind}</span><span class="hint">block ${e.height}</span></div><div class="inbox-poster">${esc(e.poster)}${mine ? ` <span class="pill">you</span>` : ""}</div><div class="inbox-content">${c}</div></div>`;
  });
  $("#inbox .body").innerHTML = `<div class="scroll inbox-list">${rows.join("")}</div>`;
}

boot();
