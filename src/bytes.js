import { shake256 } from "@noble/hashes/sha3.js";

export const te = new TextEncoder();
export const td = new TextDecoder();
export const hex = (b) => Buffer.from(b).toString("hex");
export const unhex = (s) => new Uint8Array(Buffer.from(s.replace(/^0x/, ""), "hex"));
export const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

export function concat(...parts) {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function u32(n) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, false); return b; }
export function u64(n) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), false); return b; }
/** Length-prefixed bytes. */
export const lp = (b) => concat(u32(b.length), b);

/** SHAKE-256 with a domain tag, 32 bytes, every part length-prefixed. */
export function h(domain, ...parts) {
  return shake256(concat(lp(te.encode(domain)), ...parts.map(lp)), { dkLen: 32 });
}

/** A tiny reader for the length-prefixed formats below. */
export class Reader {
  constructor(b) { this.b = b; this.o = 0; }
  take(n) { if (this.o + n > this.b.length) throw new Error("truncated"); const s = this.b.subarray(this.o, this.o + n); this.o += n; return s; }
  u32() { return new DataView(this.take(4).slice().buffer).getUint32(0, false); }
  u64() { return new DataView(this.take(8).slice().buffer).getBigUint64(0, false); }
  lp() { return this.take(this.u32()); }
  done() { return this.o === this.b.length; }
}
