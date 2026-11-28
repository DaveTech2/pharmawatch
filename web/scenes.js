// Small canvas scenes for the "How it works" stage. One per step, all drawn
// in 2D with additive light on black, all driven by time and the pointer.
const TAU = Math.PI * 2;
const mono = (px) => `${px}px "Geist Mono", ui-monospace, monospace`;
const rnd = (s) => () => ((s = (s * 16807) % 2147483647) / 2147483647);

function dot(c, x, y, r, a, col = "255,255,255") { c.fillStyle = `rgba(${col},${a})`; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }
function glow(c, x, y, r, col, a) { const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(${col},${a})`); g.addColorStop(1, `rgba(${col},0)`); c.fillStyle = g; c.fillRect(x - r, y - r, 2 * r, 2 * r); }
function seg(c, x1, y1, x2, y2, w, s) { c.lineWidth = w; c.strokeStyle = s; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); }
function rrect(c, x, y, w, h, r) { c.beginPath(); c.roundRect ? c.roundRect(x, y, w, h, r) : c.rect(x, y, w, h); }
const hexs = (n, r) => Array.from({ length: n }, () => "0123456789abcdef"[Math.floor(r() * 16)]).join("");

// 1. A lattice of points: the ML-DSA key lives in a lattice. One path lights up.
function keys(c, w, h, t, m) {
  const N = 9, ry = t * 0.25 + (m.x - 0.5) * 1.4, rx = -0.5 + (m.y - 0.5) * 0.8, S = Math.min(w, h) * 0.075;
  const pts = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) for (let k = 0; k < 3; k++) {
    let x = (i - (N - 1) / 2) * S, y = (k - 1) * S * 1.6, z = (j - (N - 1) / 2) * S;
    [x, z] = [x * Math.cos(ry) - z * Math.sin(ry), x * Math.sin(ry) + z * Math.cos(ry)];
    [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
    const f = 700 / (700 + z);
    pts.push({ x: w / 2 + x * f, y: h / 2 + y * f, z, i, j, k });
  }
  pts.sort((a, b) => b.z - a.z);
  for (const p of pts) dot(c, p.x, p.y, 1.3, 0.12 + 0.5 * (1 - (p.z + 400) / 800));
  const path = pts.filter((p) => p.k === 1 && (p.i + p.j * 2) % 7 === Math.floor(t * 1.5) % 7).sort((a, b) => a.i - b.i);
  for (let n = 1; n < path.length; n++) seg(c, path[n - 1].x, path[n - 1].y, path[n].x, path[n].y, 1, "rgba(160,200,255,.55)");
  for (const p of path) glow(c, p.x, p.y, 14, "160,200,255", 0.5);
  c.font = mono(11); c.fillStyle = "rgba(255,255,255,.55)"; c.fillText("ml-dsa-44 public key  1312 bytes  = rollup account", 20, h - 42);
}

// 2. Deposits: three pharmacies stream QOR into the rollup escrow.
function stake(c, w, h, t, m) {
  const cx = w * 0.62, cy = h * 0.5, R = Math.min(w, h) * 0.2;
  for (let k = 0; k < 3; k++) { const a = t * 0.4 + k * 2.1; c.strokeStyle = `rgba(255,255,255,${0.08 + k * 0.05})`; c.lineWidth = 1; c.beginPath(); c.ellipse(cx, cy, R * (1 + k * 0.18), R * (0.32 + k * 0.06), 0.25, a, a + 4.5); c.stroke(); }
  glow(c, cx, cy, R * 1.2, "255,220,150", 0.18 + 0.08 * Math.sin(t * 2));
  const src = [0.25, 0.5, 0.75].map((f) => [w * 0.12, h * f]);
  src.forEach(([x, y], i) => {
    dot(c, x, y, 4, 0.9); c.font = mono(11); c.fillStyle = "rgba(255,255,255,.6)"; c.fillText(`pharmacy ${i + 1}`, x - 22, y - 14);
    for (let k = 0; k < 14; k++) {
      const f = (t * 0.35 + k / 14 + i * 0.13) % 1, e = f * f * (3 - 2 * f);
      const px = x + (cx - x) * e, py = y + (cy - y) * e + Math.sin(f * Math.PI) * (i - 1) * -60 * (1 - m.y);
      dot(c, px, py, 1.6, (1 - f) * 0.9, "255,214,140");
    }
  });
  c.font = mono(13); c.fillStyle = "#fff"; c.textAlign = "center"; c.fillText("rollup escrow", cx, cy + 5); c.textAlign = "left";
  c.fillStyle = "rgba(255,255,255,.55)"; c.font = mono(11); c.fillText("1 QOR each · reports count only while staked", 20, h - 22);
}

// 3. Report: plain fields go through glass and come out as ciphertext.
const FIELDS = ["drug     Artemether/Lumefantrine", "lot      ART-2611-07", "reaction severe skin reaction", "age      18-39   sex F", "onset    2 days", "case     SYN-00042"];
function report(c, w, h, t, m) {
  const r = rnd(7 + Math.floor(t * 8)), gx = w * (0.42 + (m.x - 0.5) * 0.08), lh = Math.min(26, h / 10), y0 = h / 2 - (FIELDS.length - 1) * lh / 2;
  const slab = c.createLinearGradient(gx - 30, 0, gx + 30, 0);
  slab.addColorStop(0, "rgba(255,255,255,0)"); slab.addColorStop(0.5, "rgba(255,255,255,.08)"); slab.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = slab; c.fillRect(gx - 30, h * 0.12, 60, h * 0.76);
  seg(c, gx, h * 0.12, gx, h * 0.88, 1, "rgba(255,255,255,.35)");
  const fs = Math.max(9, Math.min(13, w / 62)); c.font = mono(fs);
  FIELDS.forEach((f0, i) => {
    const y = y0 + i * lh, slide = ((t * 0.18 + i * 0.07) % 1);
    const x = w * 0.04 + slide * w * 0.03;
    let f = f0; while (f.length > 4 && c.measureText(f).width > gx - x - 14) f = f.slice(0, -1);
    c.fillStyle = `rgba(255,255,255,${0.75 - slide * 0.3})`; c.fillText(f, x, y);
    c.fillStyle = `rgba(140,220,170,${0.35 + 0.4 * Math.abs(Math.sin(t * 2 + i))})`; c.fillText(hexs(Math.floor(w / 26), r), gx + 40, y);
  });
  c.fillStyle = "rgba(255,255,255,.55)"; c.font = mono(11);
  c.fillText(w > 600 ? "ML-KEM-1024 envelope to the watchtower  +  salted commitment  +  ML-DSA-44 signature" : "ML-KEM-1024 envelope + commitment + ML-DSA-44", 20, h - 22);
}

// 4 and 5. Batches on the chain; in "watch" one root is wrong and gets caught.
function chain(c, w, h, t, m, fraud) {
  const bw = Math.max(118, Math.min(160, w / 5.5)), bh = 84, gap = bw * 0.3, y = h * 0.5 - bh / 2, speed = 26;
  const fadeW = Math.max(48, Math.min(80, w * 0.12));
  const off = (t * speed) % (bw + gap);
  seg(c, fadeW, h * 0.5, w - fadeW, h * 0.5, 1, "rgba(255,255,255,.12)");
  for (let k = -1; k < w / (bw + gap) + 2; k++) {
    const x = k * (bw + gap) - off + fadeW, idx = Math.floor(t * speed / (bw + gap)) + k;
    const bad = fraud && idx % 4 === 1;
    const scan = fraud ? (t * 0.25 % 1) * w : -999;
    const caught = bad && x + bw < scan;
    c.fillStyle = caught ? "rgba(255,60,80,.12)" : "rgba(255,255,255,.035)"; rrect(c, x, y, bw, bh, 10); c.fill();
    c.strokeStyle = caught ? "rgba(255,90,110,.9)" : "rgba(255,255,255,.28)"; c.lineWidth = 1; rrect(c, x, y, bw, bh, 10); c.stroke();
    c.font = mono(11); c.fillStyle = caught ? "#ff8a9a" : "rgba(255,255,255,.85)"; c.fillText(`batch ${Math.max(0, idx)}`, x + 12, y + 22);
    c.fillStyle = "rgba(255,255,255,.45)"; c.fillText(caught ? "wrong root" : "root " + hexs(6, rnd(idx + 3)), x + 12, y + 42);
    c.fillText(caught ? "slashed" : "ML-DSA-87", x + 12, y + bh - 14);
    for (let d = 0; d < 5; d++) { const f = (t * 0.9 + d * 0.21 + k * 0.37) % 1; dot(c, x + 14 + d * (bw - 28) / 4, y - 40 + f * 40, 1.6, (1 - f) * 0.8, "160,200,255"); }
  }
  if (fraud) {
    const sx = (t * 0.25 % 1) * w; const g = c.createLinearGradient(sx - 80, 0, sx, 0);
    g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(1, "rgba(255,255,255,.14)"); c.fillStyle = g; c.fillRect(sx - 80, h * 0.2, 80, h * 0.6);
    seg(c, sx, h * 0.18, sx, h * 0.82, 1, "rgba(255,255,255,.7)");
  }
  // fade the sides so a block leaving or entering never sits hard-clipped at the edge
  c.globalCompositeOperation = "source-over";
  let fg = c.createLinearGradient(0, 0, fadeW, 0);
  fg.addColorStop(0, "#020202"); fg.addColorStop(0.4, "#020202"); fg.addColorStop(1, "rgba(2,2,2,0)");
  c.fillStyle = fg; c.fillRect(0, 0, fadeW, h);
  fg = c.createLinearGradient(w - fadeW, 0, w, 0);
  fg.addColorStop(0, "rgba(2,2,2,0)"); fg.addColorStop(0.6, "#020202"); fg.addColorStop(1, "#020202");
  c.fillStyle = fg; c.fillRect(w - fadeW, 0, fadeW, h);
  c.font = mono(11); c.fillStyle = "rgba(255,255,255,.55)";
  c.fillText(fraud ? "watchtower replays every batch from the inbox" : (w > 600 ? "based sequencing: the inbox order is fixed on QoreChain, the operator only summarises" : "based sequencing: inbox order fixed on QoreChain"), 20, h - 22);
}

// 6. Detect: pharmacies around a ring, reports converge on lots; one lot crosses the threshold.
function detect(c, w, h, t, m) {
  const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.38, N = 7, lots = 4;
  const phase = (t * 0.5) % 4, hits = Math.min(3, Math.floor(phase));
  for (let i = 0; i < N; i++) {
    const a = -Math.PI / 2 + i * TAU / N + (m.x - 0.5) * 0.3, x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R;
    dot(c, x, y, 3.5, 0.9);
    const target = i < 3 ? 0 : 1 + (i % 3);
    const la = target * TAU / lots + t * 0.1, lx = cx + Math.cos(la) * R * 0.28, ly = cy + Math.sin(la) * R * 0.28;
    const on = i < 3 && i < hits;
    seg(c, x, y, lx, ly, on ? 1.4 : 0.8, on ? "rgba(255,120,120,.85)" : "rgba(255,255,255,.12)");
  }
  for (let l = 0; l < lots; l++) {
    const la = l * TAU / lots + t * 0.1, lx = cx + Math.cos(la) * R * 0.28, ly = cy + Math.sin(la) * R * 0.28;
    if (l === 0) { glow(c, lx, ly, 26 + hits * 8, "255,90,90", 0.25 + hits * 0.12); c.strokeStyle = "rgba(255,120,120,.9)"; c.lineWidth = 2; c.beginPath(); c.arc(lx, ly, 16, -Math.PI / 2, -Math.PI / 2 + TAU * hits / 3); c.stroke(); }
    dot(c, lx, ly, 4, l === 0 ? 1 : 0.5, l === 0 ? "255,140,140" : "255,255,255");
  }
  c.font = mono(12); c.fillStyle = "#fff"; c.fillText(`lot ART-2611-07   ${hits} / 3 pharmacies`, 20, 34);
  c.font = mono(11); c.fillStyle = "rgba(255,255,255,.55)"; c.fillText(w > 600 ? "distinct, staked pharmacies · same lot · within 600 blocks" : "3 distinct staked pharmacies · 600 blocks", 20, h - 22);
}

// 7. Alert: a signed public alert; the ten public checks tick one by one.
const CHECKS = ["format", "watchtowerSignature", "chainBinding", "reportsRegistered", "reportSignatures", "commitmentsOpen", "stakedAtReport", "distinctPharmacies", "withinWindow", "inCommittedBatch"];
function alert(c, w, h, t) {
  const narrow = w < 520, cw = Math.min(460, w * (narrow ? 0.9 : 0.8)), ch = narrow ? h * 0.92 : Math.min(h * 0.8, 330), x = (w - cw) / 2, y = (h - ch) / 2;
  glow(c, w / 2, h / 2, cw * 0.8, "255,80,90", 0.12);
  c.fillStyle = "rgba(255,255,255,.04)"; rrect(c, x, y, cw, ch, 14); c.fill();
  c.strokeStyle = "rgba(255,110,120,.6)"; c.lineWidth = 1; rrect(c, x, y, cw, ch, 14); c.stroke();
  c.font = mono(11); c.fillStyle = "#ff9aa5"; c.fillText("VERIFIED ALERT · ML-DSA-87", x + 20, y + 30);
  c.font = `500 ${Math.min(20, cw / 22)}px Geist, sans-serif`; c.fillStyle = "#fff"; c.fillText(narrow ? "lot ART-2611-07" : "Artemether/Lumefantrine · lot ART-2611-07", x + 20, y + 58);
  const cols = narrow ? 1 : 2, n = Math.min(CHECKS.length, Math.floor((t * 2.2) % 14)), colW = (cw - 40) / cols, rowH = Math.min(24, (ch - 100) / (10 / cols));
  c.font = mono(narrow ? 10.5 : 11.5);
  CHECKS.forEach((k, i) => {
    const cx = x + 20 + (i % cols) * colW, cy = y + 88 + Math.floor(i / cols) * rowH, ok = i < n;
    c.fillStyle = ok ? "rgba(110,231,160,.95)" : "rgba(255,255,255,.25)"; c.fillText(`${ok ? "✓" : "·"} ${k}`, cx, cy);
  });
}

// 8. Withdraw: a Merkle path from one leaf to the batch's withdrawals root.
function withdraw(c, w, h, t, m) {
  const levels = 4, top = h * 0.2, bottom = h * 0.7, leaf = Math.floor(t * 0.6) % 8;
  const pos = (lv, i) => [w * ((i + 0.5) / 2 ** (levels - 1 - lv)) * 0.84 + w * 0.08, bottom - (bottom - top) * lv / (levels - 1)];
  for (let lv = 0; lv < levels - 1; lv++) for (let i = 0; i < 2 ** (levels - 1 - lv); i++) { const [x, y] = pos(lv, i), [px, py] = pos(lv + 1, i >> 1); seg(c, x, y, px, py, 1, "rgba(255,255,255,.14)"); }
  let i = leaf; const f = (t * 0.6) % 1;
  for (let lv = 0; lv < levels - 1; lv++) {
    const [x, y] = pos(lv, i), [px, py] = pos(lv + 1, i >> 1), sib = pos(lv, i ^ 1);
    seg(c, x, y, px, py, 1.6, "rgba(255,214,140,.85)");
    c.strokeStyle = "rgba(160,200,255,.8)"; c.lineWidth = 1; c.beginPath(); c.arc(sib[0], sib[1], 9, 0, TAU); c.stroke();
    const e = Math.min(1, Math.max(0, f * (levels - 1) - lv)); if (e > 0 && e < 1) glow(c, x + (px - x) * e, y + (py - y) * e, 16, "255,214,140", 0.8);
    i >>= 1;
  }
  for (let lv = 0; lv < levels; lv++) for (let k = 0; k < 2 ** (levels - 1 - lv); k++) { const [x, y] = pos(lv, k); dot(c, x, y, lv === levels - 1 ? 6 : 3.2, 0.9); }
  const [rx, ry] = pos(levels - 1, 0); glow(c, rx, ry, 40, "255,214,140", 0.35);
  c.font = mono(11); c.fillStyle = "rgba(255,255,255,.8)"; c.textAlign = "center"; c.fillText("withdrawals root (in the batch)", rx, ry - 18);
  const [lx, ly] = pos(0, leaf); c.fillStyle = "rgba(255,214,140,.9)"; c.fillText("1 QOR → pharmacy", Math.min(w - 70, Math.max(70, lx)), ly + 22); c.textAlign = "left";
  c.fillStyle = "rgba(255,255,255,.55)"; c.fillText(w > 600 ? "paid once, only after the 1 h challenge window · blue rings: the proof's sibling hashes" : "paid once, after the challenge window", 20, h - 14);
}

export const SCENES = { keys, stake, report, chain: (c, w, h, t, m) => chain(c, w, h, t, m, false), watch: (c, w, h, t, m) => chain(c, w, h, t, m, true), detect, alert, withdraw };

export function mountScene(canvas) {
  const c = canvas.getContext("2d"); let W = 0, H = 0, cur = "keys", visible = true, raf = 0; const m = { x: 0.5, y: 0.5 }; const t0 = performance.now();
  function resize() { const d = Math.min(devicePixelRatio || 1, 2); W = canvas.clientWidth; H = canvas.clientHeight; canvas.width = W * d; canvas.height = H * d; c.setTransform(d, 0, 0, d, 0, 0); }
  function frame(now) {
    raf = 0; if (!visible) return;
    const t = (now - t0) / 1000;
    c.globalCompositeOperation = "source-over";
    const bg = c.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.7); bg.addColorStop(0, "#111"); bg.addColorStop(1, "#020202");
    c.fillStyle = bg; c.fillRect(0, 0, W, H);
    c.globalCompositeOperation = "lighter"; c.lineCap = "round";
    SCENES[cur](c, W, H, t, m);
    raf = requestAnimationFrame(frame);
  }
  canvas.addEventListener("pointermove", (e) => { const r = canvas.getBoundingClientRect(); m.x = (e.clientX - r.left) / r.width; m.y = (e.clientY - r.top) / r.height; }, { passive: true });
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !raf) raf = requestAnimationFrame(frame); }).observe(canvas);
  new ResizeObserver(resize).observe(canvas); resize();
  return { set(name) { cur = name; } };
}
