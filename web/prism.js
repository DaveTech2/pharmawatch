// Hero: a glass prism on black. A white beam (raw reports) enters, refracts
// by Snell's law per wavelength and leaves as a spectrum (the signal).
// Canvas 2D, additive light, redrawn only while something moves.
const BANDS = [
  // [n, r, g, b]   red bends least, violet most (dispersion exaggerated for the eye)
  [1.470, 255, 40, 40], [1.490, 255, 120, 20], [1.510, 255, 215, 40], [1.532, 70, 235, 90],
  [1.556, 40, 210, 255], [1.580, 60, 90, 255], [1.606, 160, 60, 255],
];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, s) => [a[0] * s, a[1] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const norm = (a) => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };

function hit(o, d, tri, skip) {
  let best = null;
  for (let i = 0; i < 3; i++) {
    if (i === skip) continue;
    const a = tri[i], b = tri[(i + 1) % 3], e = sub(b, a);
    const den = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(den) < 1e-9) continue;
    const w = sub(a, o);
    const t = (w[0] * e[1] - w[1] * e[0]) / den;
    const u = (w[0] * d[1] - w[1] * d[0]) / den;
    if (t > 1e-6 && u >= 0 && u <= 1 && (!best || t < best.t)) best = { t, i, p: add(o, mul(d, t)), n: norm([e[1], -e[0]]) };
  }
  return best;
}
function refract(d, n, n1, n2) {
  let c = -dot(n, d); if (c < 0) { n = mul(n, -1); c = -c; }
  const r = n1 / n2, k = 1 - r * r * (1 - c * c);
  if (k < 0) return null; // total internal reflection
  return norm(add(mul(d, r), mul(n, r * c - Math.sqrt(k))));
}
const reflect = (d, n) => sub(d, mul(n, 2 * dot(d, n)));

export function mountPrism(canvas) {
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0, dpr = 1, tri, grain;
  const soft = document.createElement("canvas"), sctx = soft.getContext("2d"); const SOFT = 0.25;
  const target = { x: 0.32, y: 0.38 }, cur = { x: 0.32, y: 0.38 };
  let lastMove = -1e9, visible = true, raf = 0, t0 = performance.now();
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  function makeGrain() {
    const g = document.createElement("canvas"); g.width = g.height = 160;
    const c = g.getContext("2d"), im = c.createImageData(160, 160);
    for (let i = 0; i < im.data.length; i += 4) { const v = Math.random() * 255; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 10; }
    c.putImageData(im, 0, 0); return ctx.createPattern(g, "repeat");
  }
  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const mobile = W < 900;
    const s = mobile ? Math.min(W * 0.78, H * 0.78) : Math.min(H * 0.7, W * 0.36);
    const cx = mobile ? W * 0.54 : W * 0.66, cy = mobile ? H * 0.52 : H * 0.52;
    const h = s * Math.sqrt(3) / 2;
    tri = [[cx, cy - h * 2 / 3], [cx + s / 2, cy + h / 3], [cx - s / 2, cy + h / 3]];
    soft.width = Math.max(1, Math.round(W * SOFT)); soft.height = Math.max(1, Math.round(H * SOFT));
    grain = makeGrain();
    draw(performance.now());
  }

  function trace(o, d, n) {
    const pts = [o];
    let h1 = hit(o, d, tri, -1);
    if (!h1) return { pts: [o, add(o, mul(d, 4000))], out: d, entry: null };
    pts.push(h1.p);
    let dir = refract(d, h1.n, 1, n), edge = h1.i, p = h1.p;
    if (!dir) return { pts, out: reflect(d, h1.n), entry: h1 };
    for (let k = 0; k < 4; k++) {
      const h2 = hit(p, dir, tri, edge);
      if (!h2) break;
      pts.push(h2.p);
      const out = refract(dir, h2.n, n, 1);
      if (out) return { pts, out, entry: h1, exit: h2 };
      dir = reflect(dir, h2.n); edge = h2.i; p = h2.p;
    }
    return { pts, out: dir, entry: h1 };
  }

  function line(a, b, w, col) { ctx.lineWidth = w; ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
  function glow(p, r, a) {
    const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], r);
    g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g; ctx.fillRect(p[0] - r, p[1] - r, r * 2, r * 2);
  }

  function draw(now) {
    const t = (now - t0) / 1000;
    ctx.globalCompositeOperation = "source-over";
    const bg = ctx.createRadialGradient(W * 0.62, H * 0.5, 0, W * 0.62, H * 0.5, Math.max(W, H) * 0.8);
    bg.addColorStop(0, "#0d0d0d"); bg.addColorStop(1, "#030303");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    // the incoming beam: from the upper left, aimed at the left face of the prism
    const L = tri[0], BL = tri[2];
    const u = 0.42 + 0.4 * cur.x;
    const aim = add(L, mul(sub(BL, L), u));
    const e = sub(L, BL), cen = [(tri[0][0] + tri[1][0] + tri[2][0]) / 3, (tri[0][1] + tri[1][1] + tri[2][1]) / 3];
    let nin = norm([e[1], -e[0]]); if (dot(nin, sub(cen, aim)) < 0) nin = mul(nin, -1);
    const th = (-38 - 34 * cur.y) * Math.PI / 180;
    const d = norm([nin[0] * Math.cos(th) - nin[1] * Math.sin(th), nin[0] * Math.sin(th) + nin[1] * Math.cos(th)]);
    const origin = sub(aim, mul(d, Math.hypot(W, H) * 1.5));
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    const traces = BANDS.map(([n]) => trace(origin, d, n));
    const entry = traces[0].pts[1];

    // white beam in
    line(origin, entry, 26, "rgba(255,255,255,0.025)");
    line(origin, entry, 9, "rgba(255,255,255,0.06)");
    line(origin, entry, 3, "rgba(255,255,255,0.35)");
    line(origin, entry, 1.2, "rgba(255,255,255,0.95)");
    // faint surface reflection: a short glint, not a line to the top of the frame
    if (traces[0].entry) {
      const rd = reflect(d, traces[0].entry.n);
      const far = add(entry, mul(rd, Math.min(88, Math.hypot(W, H) * 0.05)));
      const g = ctx.createLinearGradient(entry[0], entry[1], far[0], far[1]);
      g.addColorStop(0, "rgba(255,255,255,0.2)"); g.addColorStop(0.55, "rgba(255,255,255,0.05)"); g.addColorStop(1, "rgba(255,255,255,0)");
      line(entry, far, 1.2, g);
    }
    // inside the glass
    for (const tr of traces) for (let i = 1; i < tr.pts.length - 1; i++) line(tr.pts[i], tr.pts[i + 1], 2.2, "rgba(255,255,255,0.07)");

    // spectrum out: a fan of wedges between neighbouring bands, fading with distance
    const ends = traces.map((tr) => { const p = tr.pts[tr.pts.length - 1]; return { p, q: add(p, mul(tr.out, Math.hypot(W, H) * 1.3)) }; });
    // soft pass at quarter resolution, scaled up: a natural bloom for free
    sctx.setTransform(SOFT, 0, 0, SOFT, 0, 0); sctx.clearRect(0, 0, W, H); sctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < BANDS.length; i++) {
      const [, r, g, b] = BANDS[i];
      const a = ends[i], c = ends[i + 1] ?? { p: a.p, q: add(a.q, sub(a.q, ends[i - 1].q)) };
      const gr = sctx.createLinearGradient(a.p[0], a.p[1], a.q[0], a.q[1]);
      gr.addColorStop(0, `rgba(${r},${g},${b},0.85)`); gr.addColorStop(0.3, `rgba(${r},${g},${b},0.35)`); gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
      sctx.fillStyle = gr; sctx.beginPath(); sctx.moveTo(a.p[0], a.p[1]); sctx.lineTo(a.q[0], a.q[1]); sctx.lineTo(c.q[0], c.q[1]); sctx.lineTo(c.p[0], c.p[1]); sctx.closePath(); sctx.fill();
    }
    sctx.lineCap = "round"; sctx.lineWidth = 16; sctx.strokeStyle = "rgba(255,255,255,0.10)"; sctx.beginPath(); sctx.moveTo(origin[0], origin[1]); sctx.lineTo(entry[0], entry[1]); sctx.stroke();
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(soft, 0, 0, W, H);
    ctx.globalAlpha = 0.55; ctx.drawImage(soft, 0, 0, W, H); ctx.globalAlpha = 1;
    for (let i = 0; i < BANDS.length; i++) {
      const [, r, g, b] = BANDS[i], a = ends[i];
      const gl = ctx.createLinearGradient(a.p[0], a.p[1], a.q[0], a.q[1]);
      gl.addColorStop(0, `rgba(${r},${g},${b},0.7)`); gl.addColorStop(0.4, `rgba(${r},${g},${b},0.1)`); gl.addColorStop(1, `rgba(${r},${g},${b},0)`);
      line(a.p, a.q, 1, gl);
    }
    // the glass
    ctx.globalCompositeOperation = "source-over";
    const [A, B, C] = tri;
    const body = ctx.createLinearGradient(A[0], A[1], (B[0] + C[0]) / 2, B[1]);
    body.addColorStop(0, "rgba(255,255,255,0.05)"); body.addColorStop(1, "rgba(255,255,255,0.015)");
    ctx.fillStyle = body; ctx.beginPath(); ctx.moveTo(...A); ctx.lineTo(...B); ctx.lineTo(...C); ctx.closePath(); ctx.fill();
    ctx.globalCompositeOperation = "lighter";
    const shimmer = 0.5 + 0.5 * Math.sin(t * 0.6);
    const edges = [[A, B, 0.55 + 0.25 * shimmer], [B, C, 0.28], [C, A, 0.75]];
    for (const [p, q, a] of edges) {
      const g = ctx.createLinearGradient(p[0], p[1], q[0], q[1]);
      g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(0.5, `rgba(255,255,255,${a * 0.35})`); g.addColorStop(1, `rgba(255,255,255,${a * 0.8})`);
      line(p, q, 1.6, g);
      line(p, q, 6, `rgba(255,255,255,${a * 0.05})`);
    }
    // inner bevel
    const cen2 = [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3];
    const inset = tri.map((p) => add(cen2, mul(sub(p, cen2), 0.9)));
    ctx.strokeStyle = "rgba(255,255,255,0.09)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(...inset[0]); ctx.lineTo(...inset[1]); ctx.lineTo(...inset[2]); ctx.closePath(); ctx.stroke();
    // glints where the light touches the glass
    glow(entry, 30, 0.5);
    const ex = traces[3].pts[traces[3].pts.length - 1];
    glow(ex, 22, 0.25);
    glow(A, 18, 0.25 + 0.2 * shimmer);

    // floor reflection of the spectrum
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = grain; ctx.fillRect(0, 0, W, H);
    const vig = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    vig.addColorStop(0, "rgba(0,0,0,0)"); vig.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = vig; ctx.fillRect(0, 0, W, H);
  }

  function loop(now) {
    raf = 0;
    if (!visible) return;
    const idle = now - lastMove > 2500;
    if (idle && !reduce) {
      const t = (now - t0) / 1000;
      target.x = 0.5 + 0.38 * Math.sin(t * 0.23);
      target.y = 0.42 + 0.3 * Math.sin(t * 0.17 + 1.3);
    }
    cur.x += (target.x - cur.x) * 0.06; cur.y += (target.y - cur.y) * 0.06;
    draw(now);
    if (!reduce || Math.abs(target.x - cur.x) + Math.abs(target.y - cur.y) > 0.001) raf = requestAnimationFrame(loop);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };
  const onMove = (x, y) => { const r = canvas.getBoundingClientRect(); target.x = Math.min(1, Math.max(0, (x - r.left) / r.width)); target.y = Math.min(1, Math.max(0, (y - r.top) / r.height)); lastMove = performance.now(); kick(); };
  addEventListener("pointermove", (e) => onMove(e.clientX, e.clientY), { passive: true });
  canvas.parentElement.addEventListener("touchmove", (e) => onMove(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) kick(); }).observe(canvas);
  new ResizeObserver(resize).observe(canvas);
  resize(); kick();
}
