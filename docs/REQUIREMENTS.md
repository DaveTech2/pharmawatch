# Protocol Builders requirements, mapped

From https://build.qorechain.io/prizes and the FAQ: "ML-DSA-signed batches, withdrawal, verified settlement receipt, watchtower, ML-KEM data protection, threat model, shown with real diana transactions."

| # | Requirement | PharmaWatch feature | Status |
| --- | --- | --- | --- |
| 1 | ML-DSA-signed batches | Operator signs every batch anchor with ML-DSA-87 (RDK on testnet) | Local: done and tested. Testnet: code ready, needs funded operator |
| 2 | Withdrawal | Pharmacy deposit withdrawn via qledger withdraw + Merkle proof after finality | Local: done and tested. Testnet: needs a final batch |
| 3 | Verified settlement receipt | `buildSettlementReceipt` + `verifySettlementReceipt` (6 chain checks) | Testnet only for the real one; local checker done |
| 4 | Watchtower | Fraud watch + challenge, plus cluster detector with verifiable alerts | Done locally; testnet `watch` written, not yet run live |
| 5 | ML-KEM data protection | ML-KEM-1024 envelopes for every report, watchtower KEM key registered on chain | Done locally; `registerKemKey` in `prepare` |
| 6 | Threat model | docs/THREAT_MODEL.md | Done |

## Gaps to close before submission

1. **Real diana transactions.** The rubric checks features "verified in the repo and on chain". The operator needs about 12,010 test QOR; ask the fest team for a grant.
2. **Team size.** Protocol Builders takes teams of 2 to 4. A second registered member is required.
3. **Private rollup mode.** QoreChain's chain-level `privacy: "encapsulated"` needs zk settlement with a Groth16 key, and qledger-v1 needs "no privacy". PharmaWatch therefore encrypts at the application layer (ML-KEM envelopes in an optimistic qledger rollup). Say this plainly in the video.
4. Project page items: featured image, video up to 3 minutes, testnet addresses, public repo with this license.
