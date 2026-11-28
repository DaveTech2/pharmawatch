// Withdrawal helpers shared by the testnet CLI and the offline tests.
// A pharmacy leaves by posting a signed qledger withdraw (recipient = its
// QoreChain address). The operator's next batch commits it in the batch's
// withdrawals root. Once that batch is final, the pharmacy claims the deposit
// with MsgExecuteWithdrawal and a Merkle proof built from the batch's list.
import { signQledgerTx, encodeQledgerTx, qledgerWithdrawalProof, qledgerWithdrawalsRoot, executeWithdrawalMsg, bytesToHex } from "@qorechain/rdk";
import { verifyWithdrawalPath } from "./localchain.js";

/** The signed, encoded withdraw post for one pharmacy. */
export function buildLeavePost(env, keys, { nonce, recipient, amount }) {
  return encodeQledgerTx(signQledgerTx({ ...env, ...keys, nonce, recipient, amount }));
}

/** JSON-safe form of a batch's withdrawals (for state.json). */
export const packWithdrawals = (ws) => ws.map((w) => ({ index: String(w.index), recipient: w.recipient, amount: String(w.amount) }));
export const unpackWithdrawals = (ws) => ws.map((w) => ({ index: BigInt(w.index), recipient: w.recipient, amount: BigInt(w.amount) }));

/**
 * One MsgExecuteWithdrawal input per withdrawal of a batch, each with its
 * Merkle proof. `ws` must be the batch's complete list, in order.
 */
export function buildClaims(env, batchIndex, ws) {
  return ws.map((w, i) => ({
    withdrawal: w,
    input: { rollupId: env.rollupId, batchIndex, withdrawalIndex: w.index, recipient: w.recipient, denom: "uqor", amount: w.amount, proof: qledgerWithdrawalProof(env.chainId, env.rollupId, ws, i) },
  }));
}

/** Check every claim against the batch's withdrawals root, the way the chain does. Returns the root hex. */
export function checkClaims(env, ws, claims, rootHex) {
  const root = qledgerWithdrawalsRoot(env.chainId, env.rollupId, ws);
  const want = String(rootHex ?? bytesToHex(root)).replace(/^0x/, "").toLowerCase();
  if (bytesToHex(root) !== want) throw new Error("withdrawals list does not match the batch's withdrawals root: wrong or incomplete list");
  for (const c of claims) if (!verifyWithdrawalPath(env, c.withdrawal, c.input.proof, root)) throw new Error(`proof for withdrawal ${c.withdrawal.index} does not verify`);
  return want;
}

/** The unsigned chain message for a claim (throws on a malformed input). */
export const claimMsg = (submitter, input) => executeWithdrawalMsg({ submitter, ...input });

export const isFinal = (batch) => String(batch?.status ?? "").toUpperCase().includes("FINAL");
