// The rollup operator (sequencer): turns the inbox into qledger-v1 batches and
// signs each batch's anchor with ML-DSA-87. With based sequencing it cannot
// reorder or drop posts, only summarise them.
import { QledgerLedger, executeQledger, QLEDGER_MAX_BATCH_ENTRIES } from "@qorechain/rdk";
import { anchorMessage } from "./localchain.js";
import { sign87 } from "./crypto.js";

export class Operator {
  constructor(env, address, keys) {
    this.env = env; this.address = address; this.keys = keys;
    this.ledgers = [new QledgerLedger()]; // ledger after each accepted batch; [0] = empty
  }
  parentLedger(chain) {
    const accepted = chain.batches.filter((b) => b.status !== "rejected").length;
    this.ledgers.length = accepted + 1; // drop ledgers of rejected batches
    return this.ledgers[accepted];
  }
  plan(chain, { maxEntries = QLEDGER_MAX_BATCH_ENTRIES } = {}) {
    const from = chain.consumed;
    const head = BigInt(chain.entries.length);
    if (head === from) return null;
    const end = from + BigInt(Math.min(Number(head - from), maxEntries));
    const entries = chain.inboxRange(from, end).map((e) => ({ height: e.height, poster: e.poster, payload: e.payload }));
    const ledger = this.parentLedger(chain).clone();
    const prevStateRoot = ledger.root();
    const res = executeQledger(this.env, ledger, entries);
    return { input: { inboxEnd: end, prevStateRoot, stateRoot: res.stateRoot, dataHash: chain.rangeHash(from, end), withdrawalsRoot: res.withdrawalsRoot, txCount: entries.length }, ledger, withdrawals: res.withdrawals, entries };
  }
  /** Submit the next batch. `cheat` flips one bit of the state root on purpose. */
  submit(chain, { cheat = false } = {}) {
    const p = this.plan(chain);
    if (!p) return null;
    const input = { ...p.input, stateRoot: p.input.stateRoot.slice() };
    if (cheat) input.stateRoot[31] ^= 1;
    const batchIndex = chain.batches.filter((b) => b.status !== "rejected").length;
    input.anchorSignature = sign87(anchorMessage(this.env, { ...input, batchIndex }), this.keys.dsaSecretKey);
    const batch = chain.submitBatch(this.address, input);
    batch.withdrawals = p.withdrawals;
    this.ledgers.push(p.ledger); // a rejected batch is dropped again by parentLedger()
    return batch;
  }
}
