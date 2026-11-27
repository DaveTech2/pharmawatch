// Post-quantum primitives used by PharmaWatch.
//  - Pharmacies sign with ML-DSA-44: the same key that controls their qledger-v1
//    rollup account (deposit and withdrawal), so one key = one identity.
//  - The watchtower signs alerts with ML-DSA-87 (FIPS 204), the scheme
//    QoreChain accounts and rollup anchors use.
//  - Report bodies are ML-KEM-1024 envelopes (FIPS 203) built with the RDK.
import { ml_dsa44, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { randomBytes } from "node:crypto";
import { qledgerKeypairFromSeed, kemKeypairFromSeed, sealEnvelope, openEnvelope } from "@qorechain/rdk";

export const rand = (n) => new Uint8Array(randomBytes(n));

export function pharmacyKeys(seed32) {
  return qledgerKeypairFromSeed(seed32); // { publicKey, secretKey, accountId }
}
export const sign44 = (msg, sk) => ml_dsa44.sign(msg, sk);
export const verify44 = (sig, msg, pk) => { try { return ml_dsa44.verify(sig, msg, pk); } catch { return false; } };

export function watchtowerKeys(seed32, kemSeed64) {
  const dsa = ml_dsa87.keygen(seed32);
  const kem = kemKeypairFromSeed(kemSeed64);
  return { dsaPublicKey: dsa.publicKey, dsaSecretKey: dsa.secretKey, kemPublicKey: kem.publicKey, kemSeed: kemSeed64 };
}
export const sign87 = (msg, sk) => ml_dsa87.sign(msg, sk);
export const verify87 = (sig, msg, pk) => { try { return ml_dsa87.verify(sig, msg, pk); } catch { return false; } };

export function seal({ chainId, rollupId, recipients, plaintext }) {
  return sealEnvelope({ chainId, rollupId, epoch: 0, recipients, plaintext });
}
export function unseal({ chainId, rollupId, envelope, member, kemSeed }) {
  return openEnvelope({ envelope, chainId, rollupId, member, decapsulationKey: kemSeed });
}
