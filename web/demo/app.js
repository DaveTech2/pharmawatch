const s = await (await fetch("../data/state.json")).json();
const live = await fetch("../data/testnet.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
let view = "public";
const $ = (sel) => document.querySelector(sel);
const qor = (u) => `${(Number(u) / 1e6).toLocaleString()} QOR`;
const pill = (ok, yes = "yes", no = "no") => `<span class="pill ${ok ? "ok" : "bad"}">${ok ? "✓ " + yes : "✗ " + no}</span>`;
const shortId = (h, n = 8) => h ? `${h.slice(0, n)}…` : "-";
const shortAddr = (a) => a && a.length > 20 ? `${a.slice(0, 12)}…${a.slice(-5)}` : (a || "-");

function render() {
  const reports = s.public.filter((e) => e.kind === "report").length;
  $("#hero").innerHTML = [
    [s.pharmacies.length, "pharmacies registered"], [reports, "encrypted reports"], [s.batches.filter((b) => b.status === "finalized").length + " / " + s.batches.length, "batches final / total"],
    [s.alerts.length, "verified alerts"], [s.batches.filter((b) => b.status === "rejected").length, "fraud batches caught"],
  ].map(([b, t]) => `<div class="stat"><b>${b}</b><span>${t}</span></div>`).join("");

  $("#alerts .body").innerHTML = s.alerts.map((a) => `
    <div class="alert"><h3>⚠ ${a.drug} · lot ${a.lot}</h3>
      <div>${a.reports.length} independent staked pharmacies within ${a.windowBlocks} blocks (threshold ${a.threshold}).</div>
      <div class="hint">Reactions: ${Object.entries(a.reactions).map(([k, v]) => `${k} ×${v}`).join(", ")} · inbox posts ${a.reports.map((r) => "#" + r.seq).join(", ")} · ${a.bytes} bytes, ML-DSA-87</div>
      <div class="checks">${Object.entries(s.verification.checks).map(([k, v]) => `<span class="pill ${v ? "ok" : "bad"}">${v ? "✓" : "✗"} ${k}</span>`).join("")}</div>
      <div class="hint" style="margin-top:8px">Same alert with the lot changed to another lot: ${pill(s.tampered.valid, "verifies", "rejected")}. No patient field is in the alert.</div>
    </div>`).join("") || `<div class="hint">No cluster has crossed the threshold.</div>`;

  $("#batches .body").innerHTML = `<div class="scroll-x"><table><tr><th>#</th><th>status</th><th>entries</th><th>state root</th><th>anchor</th></tr>${s.batches.map((b) => `
    <tr><td>${b.batchIndex}</td><td><span class="pill ${b.status === "finalized" ? "ok" : b.status === "rejected" ? "bad" : "warn"}">${b.status}</span></td><td>${b.entries}</td><td class="mono" title="${b.stateRoot}">${shortId(b.stateRoot, 10)}</td><td>${b.anchored ? "ML-DSA-87" : "-"}</td></tr>`).join("")}</table></div>
    ${s.fraud.filter((f) => !f.ok).map((f) => `<div class="hint" style="margin-top:8px">Batch ${f.batchIndex}: operator published a wrong root. Watchtower replayed the inbox, honest root <span class="mono">${shortId(f.honestRoot, 16)}</span>; challenge ${f.upheld ? "upheld, bond slashed" : "refused"}.</div>`).join("")}`;

  $("#pharmacies .body").innerHTML = `<div class="pharm-list">${s.pharmacies.map((p) => {
    const status = !p.staked
      ? `<span class="pill bad">unstaked</span><span class="hint">reports ignored</span>`
      : BigInt(p.rollupBalance) > 0n
        ? `<span class="pill ok">${qor(p.rollupBalance)}</span>`
        : `<span class="pill">withdrawn</span>`;
    return `<div class="pharm"><div class="pharm-name">${p.label}</div><div class="pharm-status">${status}</div><div class="mono pharm-id" title="${p.account}">${shortId(p.account)}</div></div>`;
  }).join("")}</div>`;

  const w = s.withdrawal;
  $("#proofs .body").innerHTML = `
    <div class="proof">
      <div class="proof-h"><b>Settlement receipt, batch ${s.receipt.batchIndex}</b> ${pill(s.receiptCheck.valid, "valid", "invalid")} ${pill(!s.forgedReceiptValid, "forged root rejected", "forged root accepted")}</div>
      <div class="checks">${Object.entries(s.receiptCheck.checks).map(([k, v]) => `<span class="pill ${v ? "ok" : "bad"}">${v ? "✓" : "✗"} ${k}</span>`).join("")}</div>
    </div>
    <div class="proof">
      <div class="proof-h"><b>Deposit withdrawal</b></div>
      <div>${w.count} pharmacies, ${qor(w.amount)} each, ${w.proofLength}-hash Merkle proof.</div>
      <div class="hint">Before finality: ${w.earlyTry}</div>
      <div class="hint">Paid twice: ${w.doublePay}</div>
    </div>
    <div class="proof">
      <div class="proof-h"><b>Watchtower ignored</b></div>
      <div>${s.watchtower.dropped.length} reports (${[...new Set(s.watchtower.dropped.map((d) => d.why))].join(", ")}).</div>
    </div>`;

  $("#banner").innerHTML = `<b>Replay.</b> The full PharmaWatch story, run on the local settlement model with the RDK's own qledger-v1 rules (${new Date(s.generatedAt).toISOString().slice(0, 10)}). Switch to the watchtower view to see what decryption reveals.`;
  const L = live;
  if (L) {
    const acc = (a) => a ? `<a class="mono" href="${L.explorer}/address/${a}" target="_blank" rel="noopener" title="${a}">${shortAddr(a)}</a>` : "-";
    $("#liveHint").textContent = L.txs.length ? `${L.txs.length} transactions recorded` : "accounts ready, waiting for the testnet grant";
    $("#live .body").innerHTML = `<div class="scroll-x"><table><tr><th>role</th><th>address</th></tr>
      <tr><td>operator</td><td>${acc(L.accounts.operator)}</td></tr><tr><td>watchtower</td><td>${acc(L.accounts.watchtower)}</td></tr>
      ${L.accounts.pharmacies.slice(0, 3).map((p, i) => `<tr><td>pharmacy ${i + 1}</td><td>${acc(p.address)}</td></tr>`).join("")}</table></div>
      ${L.txs.length ? `<div class="scroll-x" style="margin-top:10px"><table><tr><th>step</th><th>block</th><th>tx</th></tr>${L.txs.map((t) => `<tr><td>${t.what}</td><td>${t.height}</td><td><a class="mono" href="${L.explorer}/tx/${t.hash}" target="_blank" rel="noopener" title="${t.hash}">${shortId(t.hash, 16)}</a></td></tr>`).join("")}</table></div>`
        : `<div class="hint" style="margin-top:10px">Rollup <span class="mono">${L.rollupId}</span> is created once the operator holds the chain's 10,000 QOR rollup stake and 1,000 QOR submitter bond.</div>`}`;
  } else $("#live").remove();
  $("#inboxHint").textContent = view === "public" ? "what anyone reading QoreChain sees" : "what the watchtower sees after ML-KEM decryption";
  const byseq = new Map(s.watchtower.reports.map((r) => [r.seq, r]));
  $("#inbox .body").innerHTML = `<div class="scroll inbox-list">${s.public.map((e) => {
    let c = `${e.bytes} bytes`;
    if (e.kind === "report") {
      const r = byseq.get(e.seq);
      c = view === "public" ? `<span class="locked">🔒 envelope ${e.report.envelopeBytes} B · commitment <span class="mono">${shortId(e.report.commitment, 12)}</span></span>`
        : r ? `${r.drug} · <b>${r.lot}</b> · ${r.reaction} (${r.severity}) · age ${r.ageBand}` : `<span class="pill bad">ignored</span>`;
    }
    return `<div class="inbox-row"><div class="inbox-meta"><span class="mono">#${e.seq}</span><span>${e.kind}</span><span class="hint">block ${e.height}</span></div><div class="inbox-poster">${e.poster}</div><div class="inbox-content">${c}</div></div>`;
  }).join("")}</div>`;
}
document.querySelectorAll(".view button").forEach((b) => b.addEventListener("click", () => {
  view = b.dataset.view; document.querySelectorAll(".view button").forEach((x) => x.classList.toggle("on", x === b)); render();
}));
render();
