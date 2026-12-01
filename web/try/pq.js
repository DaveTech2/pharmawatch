// Loads the audited @noble post-quantum libraries in the browser: the same
// packages and versions PharmaWatch's Node code uses (see package-lock.json).
const CDNS = [
  (p) => `https://esm.sh/${p}`,
  (p) => `https://cdn.jsdelivr.net/npm/${p}/+esm`,
];
async function load(path) {
  let last;
  for (const url of CDNS) {
    try { return await import(url(path)); } catch (e) { last = e; }
  }
  throw last;
}

export async function loadPQ() {
  if (globalThis.PW_CRYPTO) return globalThis.PW_CRYPTO; // test harness hook
  const [dsa, kem, sha3] = await Promise.all([
    load("@noble/post-quantum@0.7.1/ml-dsa.js"),
    load("@noble/post-quantum@0.7.1/ml-kem.js"),
    load("@noble/hashes@2.4.0/sha3.js"),
  ]);
  const signer = (s) => ({
    keygen: (seed) => s.keygen(seed),
    sign: (msg, sk) => s.sign(msg, sk),
    verify: (sig, msg, pk) => { try { return s.verify(sig, msg, pk); } catch { return false; } },
  });
  return {
    name: "@noble/post-quantum 0.7.1",
    dsa44: signer(dsa.ml_dsa44),
    dsa87: signer(dsa.ml_dsa87),
    kem: {
      keygen: () => kem.ml_kem1024.keygen(),
      encap: (pk) => kem.ml_kem1024.encapsulate(pk),
      decap: (ct, sk) => kem.ml_kem1024.decapsulate(ct, sk),
    },
    shake: (b) => sha3.shake256(b, { dkLen: 32 }),
    random: (n) => crypto.getRandomValues(new Uint8Array(n)),
  };
}
