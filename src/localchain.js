// A local, in-memory model of the QoreChain settlement rules a qledger-v1
// optimistic rollup lives under. It reuses the RDK's own functions (inbox
// accumulator, range hash, qledger execution, fraud check, withdrawal leaves)
// so a batch accepted or rejected here is accepted or rejected the same way by
// the diana testnet. It exists so the demo and tests run with no testnet funds.
// For the live path see src/testnet.js.
import {
  inboxAccumulate, inboxRangeHash, postedDataHash, encodeQledgerDeposit, EMPTY_INBOX_ACC,
  checkQledgerFraud, qledgerEmptyRoot, qledgerWithdrawalLeaf, qorehash, QLEDGER_MAX_POST_BYTES,
  QLEDGER_MAX_BATCH_ENTRIES, QLEDGER_DEPOSIT_POSTER_PREFIX, QLEDGER_SLASH_BURN_PERCENT,
} from "@qorechain/rdk";
import { LOCAL_CHALLENGE_BLOCKS } from "./config.js";
import { h, te, u64, hex, eq } from "./bytes.js";
import { verify87 } from "./crypto.js";

export function anchorMessage(env, b) {
  return h("pharmawatch/anchor/v1", te.encode(env.chainId), te.encode(env.rollupId), u64(b.batchIndex), b.prevStateRoot, b.stateRoot, b.dataHash, b.withdrawalsRoot);
}

/** Check a withdrawal Merkle path the way MsgExecuteWithdrawal does. */
export function verifyWithdrawalPath(env, w, path, root) {
  let node = qledgerWithdrawalLeaf(env.chainId, env.rollupId, w.index, w.recipient, w.amount);
  let idx = Number(w.index % (1n << BigInt(path.length)));
  for (const sib of path) {
    node = idx & 1 ? qorehash(sib, node) : qorehash(node, sib);
    idx >>= 1;
  }
  return eq(node, root);
}

export class LocalQoreChain {
  constructor(env, { challengeBlocks = LOCAL_CHALLENGE_BLOCKS, minBond = 1_000_000_000n } = {}) {
    this.env = env;
    this.height = 1;
    this.bank = new Map(); // address -> uqor
    this.pqcKeys = new Map(); // address -> ML-DSA-87 public key (registered on chain)
    this.entries = []; // inbox: { seq, height, poster, payload }
    this.accs = [EMPTY_INBOX_ACC]; // accs[seq] after post seq
    this.consumed = 0n;
    this.batches = [];
    this.bonds = new Map();
    this.escrow = 0n;
    this.burned = 0n;
    this.paid = new Set();
    this.log = [];
    this.challengeBlocks = challengeBlocks;
    this.minBond = minBond;
  }
  note(kind, detail) { this.log.push({ height: this.height, kind, ...detail }); }
  mint(addr, amount) { this.bank.set(addr, (this.bank.get(addr) ?? 0n) + BigInt(amount)); }
  balance(addr) { return this.bank.get(addr) ?? 0n; }
  spend(addr, amount) {
    const b = this.balance(addr); if (b < amount) throw new Error(`${addr} has ${b} uqor, needs ${amount}`);
    this.bank.set(addr, b - amount);
  }
  registerPqcKey(addr, pk) { this.pqcKeys.set(addr, pk); }
  advance(n = 1) { this.height += n; this.finalize(); }

  createRollup(creator) { this.creator = creator; this.note("createRollup", { creator }); }
  bond(addr, amount) { this.spend(addr, amount); this.bonds.set(addr, (this.bonds.get(addr) ?? 0n) + amount); this.note("bond", { addr, amount: String(amount) }); }

  push(poster, payload) {
    if (payload.length > QLEDGER_MAX_POST_BYTES) throw new Error(`post of ${payload.length} bytes is over the ${QLEDGER_MAX_POST_BYTES} byte limit`);
    const seq = BigInt(this.entries.length + 1);
    const acc = inboxAccumulate({ ...this.env, prevAcc: this.accs[this.accs.length - 1], sequence: seq, height: this.height, poster, dataHash: postedDataHash(payload) });
    this.entries.push({ seq, height: this.height, poster, payload });
    this.accs.push(acc);
    return seq;
  }
  /** MsgDepositToRollup: QOR moves to the rollup escrow and a deposit entry joins the inbox. */
  deposit(from, accountId, amount) {
    this.spend(from, amount); this.escrow += amount;
    const seq = this.push(QLEDGER_DEPOSIT_POSTER_PREFIX + from, encodeQledgerDeposit(accountId, amount));
    this.note("deposit", { from, account: hex(accountId), amount: String(amount), seq: String(seq) });
    return seq;
  }
  /** MsgPostRollupData. */
  post(poster, payload, kind = "post") {
    const seq = this.push(poster, payload);
    this.note(kind, { poster, seq: String(seq), bytes: payload.length });
    return seq;
  }
  inboxRange(from, to) { return this.entries.slice(Number(from), Number(to)); }
  rangeHash(from, to) { return inboxRangeHash({ ...this.env, from, to, accFrom: this.accs[Number(from)], accTo: this.accs[Number(to)] }); }
  latestRoot() {
    const live = this.batches.filter((b) => b.status !== "rejected");
    return live.length ? live[live.length - 1].stateRoot : qledgerEmptyRoot();
  }

  /** MsgSubmitBatch with an ML-DSA-87 anchor signature. */
  submitBatch(submitter, b) {
    if ((this.bonds.get(submitter) ?? 0n) < this.minBond) throw new Error("submitter bond below the minimum");
    const end = BigInt(b.inboxEnd);
    if (end <= this.consumed || end > BigInt(this.entries.length)) throw new Error("bad inbox range");
    if (end - this.consumed > BigInt(QLEDGER_MAX_BATCH_ENTRIES)) throw new Error("too many entries in one batch");
    if (!eq(b.dataHash, this.rangeHash(this.consumed, end))) throw new Error("dataHash does not match the inbox range");
    if (!eq(b.prevStateRoot, this.latestRoot())) throw new Error("prevStateRoot is not the latest state root");
    const live = this.batches.filter((x) => x.status !== "rejected");
    const batchIndex = live.length;
    const anchored = b.anchorSignature && submitter === this.creator && verify87(b.anchorSignature, anchorMessage(this.env, { ...b, batchIndex }), this.pqcKeys.get(submitter));
    const batch = { ...b, batchIndex, inboxStart: this.consumed, inboxEnd: end, accFrom: this.accs[Number(this.consumed)], submitter, submittedAt: this.height, status: "submitted", anchored: !!anchored };
    this.batches.push(batch);
    this.consumed = end;
    this.note("submitBatch", { batchIndex, entries: Number(end - batch.inboxStart), anchored: !!anchored, stateRoot: hex(b.stateRoot) });
    return batch;
  }
  /** MsgChallengeBatch: the chain re-executes the batch from the proof. */
  challenge(challenger, batchIndex, proof) {
    const batch = this.batches.find((x) => x.batchIndex === batchIndex && x.status === "submitted");
    if (!batch) throw new Error("no open batch with that index");
    if (this.height - batch.submittedAt > this.challengeBlocks) throw new Error("challenge window closed");
    const fraud = checkQledgerFraud(this.env, { inboxStart: batch.inboxStart, inboxEnd: batch.inboxEnd, dataHash: batch.dataHash, prevStateRoot: batch.prevStateRoot, stateRoot: batch.stateRoot, withdrawalsRoot: batch.withdrawalsRoot }, proof);
    if (!fraud) { this.note("challengeRefused", { batchIndex }); return false; }
    // Upheld: this batch and every later unfinalized one are rejected; the inbox rewinds.
    for (const x of this.batches) if (x.batchIndex >= batchIndex && x.status === "submitted") x.status = "rejected";
    this.consumed = batch.inboxStart;
    const bond = this.bonds.get(batch.submitter) ?? 0n;
    const burn = (bond * BigInt(QLEDGER_SLASH_BURN_PERCENT)) / 100n;
    this.bonds.set(batch.submitter, 0n); this.burned += burn; this.mint(challenger, bond - burn);
    this.note("challengeUpheld", { batchIndex, slashed: String(bond), toChallenger: String(bond - burn) });
    return true;
  }
  finalize() {
    for (const b of this.batches) if (b.status === "submitted" && this.height - b.submittedAt >= this.challengeBlocks) { b.status = "finalized"; b.finalizedAt = this.height; this.note("finalized", { batchIndex: b.batchIndex }); }
  }
  /** MsgExecuteWithdrawal: paid once, only from a finalized batch, with a Merkle path. */
  executeWithdrawal(batchIndex, w, path) {
    const b = this.batches.find((x) => x.batchIndex === batchIndex && x.status !== "rejected");
    if (!b || b.status !== "finalized") throw new Error("withdrawals are paid only after the challenge window");
    const key = `${String(w.index)}`;
    if (this.paid.has(key)) throw new Error("withdrawal already paid");
    if (!verifyWithdrawalPath(this.env, w, path, b.withdrawalsRoot)) throw new Error("bad withdrawal proof");
    if (this.escrow < w.amount) throw new Error("escrow too small");
    this.paid.add(key); this.escrow -= w.amount; this.mint(w.recipient, w.amount);
    this.note("withdrawal", { batchIndex, index: String(w.index), recipient: w.recipient, amount: String(w.amount) });
  }
}

/** A portable settlement receipt for a batch, and a verifier that re-reads the chain. */
export function buildLocalReceipt(chain, batchIndex) {
  const b = chain.batches.find((x) => x.batchIndex === batchIndex && x.status !== "rejected");
  if (!b || !b.anchored) throw new Error("no anchored batch with that index");
  return { version: 1, chainId: chain.env.chainId, rollupId: chain.env.rollupId, batchIndex, creator: b.submitter, algorithm: "ML-DSA-87", stateRoot: hex(b.stateRoot), prevStateRoot: hex(b.prevStateRoot), dataHash: hex(b.dataHash), withdrawalsRoot: hex(b.withdrawalsRoot), signature: hex(b.anchorSignature) };
}
export function verifyLocalReceipt(chain, r) {
  const b = chain.batches.find((x) => x.batchIndex === r.batchIndex && x.status !== "rejected");
  const pk = chain.pqcKeys.get(r.creator);
  const fromHex = (s) => new Uint8Array(Buffer.from(s, "hex"));
  const checks = {
    chainBinding: r.chainId === chain.env.chainId && r.rollupId === chain.env.rollupId,
    batchStateRoot: !!b && hex(b.stateRoot) === r.stateRoot && hex(b.dataHash) === r.dataHash && hex(b.withdrawalsRoot) === r.withdrawalsRoot,
    creatorAuthority: !!pk && r.creator === chain.creator,
    pqcSignature: !!pk && verify87(fromHex(r.signature), anchorMessage(chain.env, { batchIndex: r.batchIndex, prevStateRoot: fromHex(r.prevStateRoot), stateRoot: fromHex(r.stateRoot), dataHash: fromHex(r.dataHash), withdrawalsRoot: fromHex(r.withdrawalsRoot) }), pk),
  };
  return { valid: Object.values(checks).every(Boolean), checks, status: b?.status };
}
