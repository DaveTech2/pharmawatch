// Wire formats of the PharmaWatch posts that ride in the rollup inbox.
//
// qledger-v1 skips any inbox entry that is not a qledger transaction or a
// deposit, so these posts are ordered and committed by QoreChain (based
// sequencing, inbox accumulator, batch dataHash) without changing balances.
import { sha256 } from "@noble/hashes/sha2.js";
import { qledgerAccountId, QLEDGER_MAX_POST_BYTES } from "@qorechain/rdk";
import { MAGIC_REGISTER, MAGIC_REPORT } from "./config.js";
import { te, td, h, lp, concat, Reader, hex, eq } from "./bytes.js";
import { sign44, verify44, seal, unseal, rand } from "./crypto.js";

const magic = (m) => te.encode(m);
const hasMagic = (b, m) => b.length >= 4 && td.decode(b.subarray(0, 4)) === m;

// ---------- registration: binds an ML-DSA-44 key (= rollup account) to a pharmacy label
export function registerMessage(env, pk, label) {
  return h("pharmawatch/register/v1", te.encode(env.chainId), te.encode(env.rollupId), pk, te.encode(label));
}
export function encodeRegistration(env, keys, label) {
  const sig = sign44(registerMessage(env, keys.publicKey, label), keys.secretKey);
  return concat(magic(MAGIC_REGISTER), lp(keys.publicKey), lp(te.encode(label)), lp(sig));
}
export function decodeRegistration(env, payload) {
  if (!hasMagic(payload, MAGIC_REGISTER)) return null;
  try {
    const r = new Reader(payload.subarray(4));
    const pk = r.lp().slice(); const label = td.decode(r.lp()); const sig = r.lp().slice();
    if (!r.done()) return null;
    if (!verify44(sig, registerMessage(env, pk, label), pk)) return null;
    return { publicKey: pk, label, accountId: qledgerAccountId(pk) };
  } catch { return null; }
}

// ---------- report
/** Commitment to the public facts an alert may later reveal: drug, lot, reaction class. */
export function lotCommitment(env, { drug, lot, reaction }, salt) {
  return h("pharmawatch/lot/v1", te.encode(env.chainId), te.encode(env.rollupId), te.encode(drug), te.encode(lot), te.encode(reaction), salt);
}
export function reportMessage(env, accountId, commitment, reportId, envelope) {
  return h("pharmawatch/report/v1", te.encode(env.chainId), te.encode(env.rollupId), accountId, commitment, reportId, sha256(envelope));
}

/**
 * Build a report post. `body` is the full synthetic case (drug, lot, reaction,
 * severity, ageBand, sex, onsetDays, caseRef); everything in it is encrypted.
 * Only the account id, a salted commitment and a random id stay public.
 */
export function encodeReport(env, keys, body, recipients) {
  const salt = rand(32);
  const reportId = rand(16);
  const commitment = lotCommitment(env, body, salt);
  const plaintext = te.encode(JSON.stringify({ ...body, salt: hex(salt) }));
  const envelope = seal({ ...env, recipients, plaintext });
  const sig = sign44(reportMessage(env, keys.accountId, commitment, reportId, envelope), keys.secretKey);
  const post = concat(magic(MAGIC_REPORT), keys.accountId, commitment, reportId, lp(envelope), lp(sig));
  if (post.length > QLEDGER_MAX_POST_BYTES) throw new Error(`report is ${post.length} bytes, over the ${QLEDGER_MAX_POST_BYTES} byte post limit`);
  return { post, salt, commitment, reportId };
}

/** Parse the public part of a report (anyone can do this). */
export function parseReport(payload) {
  if (!hasMagic(payload, MAGIC_REPORT)) return null;
  try {
    const r = new Reader(payload.subarray(4));
    const accountId = r.take(32).slice(); const commitment = r.take(32).slice(); const reportId = r.take(16).slice();
    const envelope = r.lp().slice(); const sig = r.lp().slice();
    if (!r.done()) return null;
    return { accountId, commitment, reportId, envelope, sig };
  } catch { return null; }
}

export function verifyReportSignature(env, rep, publicKey) {
  if (!eq(qledgerAccountId(publicKey), rep.accountId)) return false;
  return verify44(rep.sig, reportMessage(env, rep.accountId, rep.commitment, rep.reportId, rep.envelope), publicKey);
}

/** Decrypt a report as a key holder (the watchtower) and check it matches its commitment. */
export function openReport(env, rep, member, kemSeed) {
  const body = JSON.parse(td.decode(unseal({ ...env, envelope: rep.envelope, member, kemSeed })));
  const salt = Buffer.from(body.salt, "hex");
  if (!eq(lotCommitment(env, body, new Uint8Array(salt)), rep.commitment)) throw new Error("report body does not match its public commitment");
  return body;
}
