# PharmaWatch threat model

## What we protect

- **Patient case data** (reaction details, age band, sex, onset, case reference): must stay confidential, now and against a future quantum attacker who records traffic today.
- **Integrity of alerts**: an alert must not be faked, and a real cluster must not be hidden by the operator.
- **Deposits**: a pharmacy's stake must only leave through a valid withdrawal, once.
- **Rollup state**: balances must follow the posted transactions.

## Actors

| Actor | Trusted for | Not trusted for |
| --- | --- | --- |
| Pharmacy | its own reports | anyone else's reports, spam |
| Operator (sequencer) | liveness (posting batches) | correct state roots, ordering, inclusion |
| Watchtower | reading reports and raising alerts | nothing else: alerts are checkable by anyone |
| Public observer | nothing | gets no case data |
| QoreChain validators | settlement rules, fraud re-execution | |

## Threats and mitigations

| # | Threat | Mitigation | Where |
| --- | --- | --- | --- |
| T1 | Harvest-now-decrypt-later of report bodies | ML-KEM-1024 (FIPS 203) envelopes; only the KEM key holder can open them | `src/report.js`, `src/crypto.js` |
| T2 | Forged report in a pharmacy's name | ML-DSA-44 signature over chain id, rollup id, account, commitment, report id and SHA-256 of the envelope; key bound by a signed registration | `src/report.js` |
| T3 | A leaked classical (ECDSA) key | Settlement txs are hybrid secp256k1 + ML-DSA-87; rollup identities and alerts use ML-DSA only | RDK `connectTx` with `pqcKeypair` |
| T4 | Spam / Sybil reports to fake a signal | Report counts only if its account holds the stake when it is posted; one count per pharmacy per lot; distinct-pharmacy threshold | `src/watchtower.js`, tests |
| T5 | Operator publishes a wrong state root (e.g. to steal deposits) | Watchtower replays the inbox, builds a qledger fraud proof; the chain re-executes, rejects the batch and slashes the bond | `src/watchtower.js`, `src/localchain.js` |
| T6 | Operator reorders or drops reports to hide a cluster | Based sequencing: order comes from the QoreChain inbox accumulator; a batch's `dataHash` must match the inbox range | `src/localchain.js` (`submitBatch`) |
| T7 | Watchtower fakes an alert | Alerts are ML-DSA-87 signed and verified from public data: report existence, signatures, registration, stake, commitment opening, distinctness, window, batch inclusion. A changed lot fails | `src/alert.js`, tests |
| T8 | Double withdrawal or early withdrawal | Paid only from a finalized batch, once per withdrawal index, with a Merkle path to the batch's withdrawals root | `src/localchain.js`, tests |
| T9 | Replay across chains or rollups | Every signed message includes chain id and rollup id | `src/report.js`, `src/alert.js` |
| T10 | Forged settlement receipt | Receipt checks re-read chain state; the signing key is read from the chain, not the receipt | RDK `verifySettlementReceipt`; local checker |
| T11 | Alert reveals patients | Alerts reveal drug, lot and reaction class only, through salted commitments; other fields never leave the envelope | `src/alert.js` |

## Known limits (honest list)

- **The watchtower can read reports.** It is the designated recipient (think: national pharmacovigilance desk). A curious watchtower sees case details. Next step: threshold decryption across several watchtowers, or MPC counting so no single party sees a case.
- **The watchtower can stay silent.** It cannot fake an alert, but it can fail to raise one. Mitigation: several independent watchtowers as envelope recipients (the post limit allows two to three).
- **Stake is not slashable for spam.** qledger-v1 accounts are single-key, so the deposit is a cost and a counting rule, not an escrow anyone can seize. A pharmacy that withdraws before its report's batch is final is ignored from that point.
- **Metadata is public.** Who posted, when and how big is visible. Report sizes are uniform, which hides the content length, not the count per pharmacy.
- **Lot privacy until alert.** The lot is hidden behind a salted commitment until an alert opens it.
- **Local model.** `src/localchain.js` mirrors the settlement rules with RDK functions but is not the chain. The testnet run is the reference.
- **Library review.** QoreSeal/RDK envelopes are pending external review before 1.0, per their README.
