const s = await (await fetch("data/state.json")).json();
const live = await fetch("data/testnet.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
let view = "public";
const $ = (sel) => document.querySelector(sel);
const qor = (u) => `${(Number(u) / 1e6).toLocaleString()} QOR`;
const pill = (ok, yes = "yes", no = "no") => `<span class="pill ${ok ? "ok" : "bad"}">${ok ? "✓ " + yes : "✗ " + no}</span>`;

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

  $("#batches .body").innerHTML = `<table><tr><th>#</th><th>status</th><th>entries</th><th>state root</th><th>anchor</th></tr>${s.batches.map((b) => `
    <tr><td>${b.batchIndex}</td><td><span class="pill ${b.status === "finalized" ? "ok" : b.status === "rejected" ? "bad" : "warn"}">${b.status}</span></td><td>${b.entries}</td><td class="mono">${b.stateRoot}…</td><td>${b.anchored ? "ML-DSA-87" : "-"}</td></tr>`).join("")}</table>
    ${s.fraud.filter((f) => !f.ok).map((f) => `<div class="hint" style="margin-top:8px">Batch ${f.batchIndex}: operator published a wrong root. Watchtower replayed the inbox, honest root <span class="mono">${f.honestRoot.slice(0, 16)}…</span>; challenge ${f.upheld ? "upheld, bond slashed" : "refused"}.</div>`).join("")}`;

  $("#pharmacies .body").innerHTML = `<table><tr><th>pharmacy</th><th>rollup account</th><th>deposit</th></tr>${s.pharmacies.map((p) => `
    <tr><td>${p.label}</td><td class="mono">${p.account}…</td><td>${p.staked ? (BigInt(p.rollupBalance) > 0n ? qor(p.rollupBalance) : '<span class="pill">withdrawn</span>') : '<span class="pill bad">none: reports ignored</span>'}</td></tr>`).join("")}</table>`;

  const w = s.withdrawal;
  $("#proofs .body").innerHTML = `
    <div><b>Settlement receipt, batch ${s.receipt.batchIndex}</b> ${pill(s.receiptCheck.valid, "valid", "invalid")} · forged root ${pill(!s.forgedReceiptValid, "rejected", "accepted")}</div>
    <div class="checks">${Object.entries(s.receiptCheck.checks).map(([k, v]) => `<span class="pill ${v ? "ok" : "bad"}">${v ? "✓" : "✗"} ${k}</span>`).join("")}</div>
    <div style="margin-top:12px"><b>Deposit withdrawal</b>: ${w.count} pharmacies, ${qor(w.amount)} each, ${w.proofLength}-hash Merkle proof.</div>
    <div class="hint">Before finality: ${w.earlyTry}. Paid twice: ${w.doublePay}.</div>
    <div style="margin-top:12px"><b>Watchtower ignored</b>: ${s.watchtower.dropped.length} reports (${[...new Set(s.watchtower.dropped.map((d) => d.why))].join(", ")}).</div>`;

  $("#banner").innerHTML = `<b>Read-only demo.</b> The panels below replay the full PharmaWatch story (generated ${new Date(s.generatedAt).toISOString().slice(0, 10)}) on the local settlement model, which runs the RDK's own qledger-v1 rules. Synthetic data, no keys in this page.`;
  const L = live;
  if (L) {
    const acc = (a) => a ? `<a class="mono" href="${L.explorer}/address/${a}" target="_blank" rel="noopener">${a}</a>` : "-";
    $("#liveHint").textContent = L.txs.length ? `${L.txs.length} transactions recorded` : "accounts ready, waiting for the testnet grant";
    $("#live .body").innerHTML = `<table><tr><th>role</th><th>address</th></tr>
      <tr><td>operator</td><td>${acc(L.accounts.operator)}</td></tr><tr><td>watchtower</td><td>${acc(L.accounts.watchtower)}</td></tr>
      ${L.accounts.pharmacies.slice(0, 3).map((p, i) => `<tr><td>pharmacy ${i}</td><td>${acc(p.address)}</td></tr>`).join("")}</table>
      ${L.txs.length ? `<table style="margin-top:10px"><tr><th>step</th><th>block</th><th>tx</th></tr>${L.txs.map((t) => `<tr><td>${t.what}</td><td>${t.height}</td><td><a class="mono" href="${L.explorer}/tx/${t.hash}" target="_blank" rel="noopener">${t.hash.slice(0, 16)}…</a></td></tr>`).join("")}</table>`
        : `<div class="hint" style="margin-top:10px">Rollup <span class="mono">${L.rollupId}</span> is created once the operator holds the chain's 10,000 QOR rollup stake and 1,000 QOR submitter bond.</div>`}`;
  } else $("#live").remove();
  $("#inboxHint").textContent = view === "public" ? "what anyone reading QoreChain sees" : "what the watchtower sees after ML-KEM decryption";
  const byseq = new Map(s.watchtower.reports.map((r) => [r.seq, r]));
  $("#inbox .body").innerHTML = `<div class="scroll"><table><tr><th>seq</th><th>block</th><th>type</th><th>poster</th><th>${view === "public" ? "public content" : "decrypted content"}</th></tr>${s.public.map((e) => {
    let c = `${e.bytes} bytes`;
    if (e.kind === "report") {
      const r = byseq.get(e.seq);
      c = view === "public" ? `<span class="locked">🔒 envelope ${e.report.envelopeBytes} B · commitment <span class="mono">${e.report.commitment}…</span></span>`
        : r ? `${r.drug} · <b>${r.lot}</b> · ${r.reaction} (${r.severity}) · age ${r.ageBand}` : `<span class="pill bad">ignored</span>`;
    }
    return `<tr><td>${e.seq}</td><td>${e.height}</td><td>${e.kind}</td><td>${e.poster.length > 40 ? e.poster.slice(0, 16) + "…" : e.poster}</td><td>${c}</td></tr>`;
  }).join("")}</table></div>`;
}
document.querySelectorAll(".view button").forEach((b) => b.addEventListener("click", () => {
  view = b.dataset.view; document.querySelectorAll(".view button").forEach((x) => x.classList.toggle("on", x === b)); render();
}));
render();
