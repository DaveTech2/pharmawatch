# PharmaWatch

A post-quantum private sidechain where pharmacies report adverse drug reactions in encrypted form, and a watchtower raises a public, verifiable alert when several pharmacies see trouble with the same drug lot. No patient data is ever exposed.

Built for **Build Before Q-Day: The QoreChain Developer Fest**, category **Protocol Builders**. Runs on the QoreChain testnet (`qorechain-diana`) with the Rollup Development Kit (`@qorechain/rdk`). All data is synthetic.

## The problem

Pharmacies often see the first signs of a bad drug batch: unusual side effects in a few patients. That signal stays in each pharmacy. Nobody connects the dots until much later. Pooling the reports is hard because they are about patients, and because a shared system needs to resist spam and a dishonest operator.

## How it works

```
 Pharmacy (ML-DSA-44 key = rollup account)          Watchtower (ML-DSA-87 + ML-KEM-1024 keys)
   | 1. register key (signed, proof of possession)        ^
   | 2. deposit stake  ---- MsgDepositToRollup ---->      |  reads the inbox
   | 3. report: ML-KEM-1024 envelope + salted commitment  |  - replays batches, challenges fraud
   |    + ML-DSA-44 signature ---- MsgPostRollupData -->  |  - decrypts reports, counts lots
   v                                                      |  - posts ML-DSA-87 signed alert
 +-------------------- QoreChain diana (settlement) -----------------------------+
 | qledger-v1 optimistic rollup, based sequencing: inbox accumulator orders posts |
 | Operator submits batches; anchor (state root) signed ML-DSA-87                 |
 | 1 h challenge window; fraud proof re-executed by the chain; bond slashed      |
 | Final batch -> withdrawal paid with a Merkle proof, once                      |
 | Settlement receipt: anyone re-checks the batch against chain state            |
 +-------------------------------------------------------------------------------+
```

1. **Register.** Each pharmacy has an ML-DSA-44 key. That key is also its account inside the qledger-v1 rollup. It posts a registration signed with the key.
2. **Stake.** It deposits 1 QOR into its rollup account (`depositToRollup`). Reports only count while the stake is there. This makes spam cost money.
3. **Report.** A case (drug, lot, reaction, age band, sex, onset, case ref) is sealed in an ML-KEM-1024 envelope to the watchtower. In public, the post shows only the account id, a random report id and a salted SHAKE-256 commitment to `(drug, lot, reaction class)`. The pharmacy signs it all with ML-DSA-44.
4. **Order and settle.** Posts go through the rollup inbox on QoreChain (based sequencing), so the operator cannot reorder or drop them. qledger-v1 skips any post that is not a ledger transaction, so reports are committed in each batch's `dataHash` but never change balances. The operator signs each batch's anchor with ML-DSA-87.
5. **Watch.** The watchtower replays every batch from the inbox. If a batch's state root or withdrawals root is wrong, it builds the qledger fraud proof and calls `challengeBatch`. The chain re-executes the batch, rejects it and slashes the operator's bond.
6. **Detect.** It decrypts the reports it is a recipient of and counts distinct staked pharmacies per drug lot inside a time window (default: 3 pharmacies within 600 blocks). One pharmacy counts once per lot, however many times it reports.
7. **Alert.** When the threshold is crossed, it posts an alert signed with ML-DSA-87. The alert names the drug and lot, and for each triggering report it gives the inbox sequence, the reaction class and the salt. **Anyone** can then check, from public chain data only, that the reports exist, are signed by registered and staked pharmacies, open to this lot, are distinct and within the window, and sit in committed batches. The patient fields stay encrypted.
8. **Withdraw.** When a pharmacy leaves, it signs a qledger withdraw. After the batch is final, the deposit is paid on QoreChain with a Merkle proof. A second claim is refused.

## Requirements of the Protocol Builders category

| Requirement | Where in PharmaWatch |
| --- | --- |
| ML-DSA-signed batches | Every batch anchor is signed ML-DSA-87 by the rollup creator (`src/operator.js`; on testnet the RDK builds the chain's anchor). Reports are ML-DSA-44, alerts ML-DSA-87. |
| Withdrawal | Deposit stake is withdrawn through a qledger-v1 withdraw, then `executeWithdrawal` with a Merkle proof after finality. Early and double claims are refused (`src/scenario.js`, tests). |
| Verified settlement receipt | `buildSettlementReceipt` / `verifySettlementReceipt` on testnet (`node src/testnet.js receipt <n>`); a local receipt checker with the same field checks (`src/localchain.js`). Forged receipts fail. |
| Watchtower | `src/watchtower.js`: replays batches and challenges fraud with a qledger fraud proof, and runs the cluster detector that issues alerts. |
| ML-KEM data protection | Report bodies are ML-KEM-1024 envelopes (`sealEnvelope` from the RDK) to the watchtower's registered KEM key (`registerKemKey`). |
| Threat model | [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md). |

More detail and known gaps: [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md).

## Run it

Needs Node.js 20 or newer.

```sh
npm install
npm test            # 10 tests
npm run demo        # the full story on the local settlement model; writes web/data/state.json
npm run dashboard   # http://localhost:5177  (Public view vs Watchtower view)
node src/testnet.js status   # read-only check of the diana testnet, no account needed
```

### Local settlement model vs testnet

`src/localchain.js` is an in-memory model of the QoreChain rules for a qledger-v1 rollup. It calls the RDK's own functions (inbox accumulator, range hash, `executeQledger`, `checkQledgerFraud`, withdrawal leaves) so that what it accepts or refuses matches the chain. It lets the demo and tests run with no funds.

`src/testnet.js` runs the same flow on diana: `init`, `prepare` (createRollup with `qledger-v1` and `based` sequencing, submitter bond, watchtower KEM key), `onboard`, `report`, `batch [cheat]`, `watch`, `receipt`. The operator account needs about 12,010 test QOR (10,000 rollup stake, 1,000 sidechain slot, 1,000 bond, plus fees). The faucet gives 100 QOR a day, so a grant from the fest team is needed. Testnet addresses used will be listed here after the live run.

## Layout

```
src/config.js       chain id, rollup id, threshold, window, stake
src/crypto.js       ML-DSA-44, ML-DSA-87, ML-KEM-1024 helpers
src/report.js       registration and report wire formats
src/alert.js        alert format and the public verifier
src/watchtower.js   fraud watch + cluster detector
src/operator.js     batch builder, ML-DSA-87 anchor
src/localchain.js   local model of the settlement rules, local receipts
src/synthetic.js    seeded synthetic pharmacies and cases
src/scenario.js     the end-to-end story
src/testnet.js      the same flow on qorechain-diana
web/                dashboard
test/               node:test suite
docs/               threat model, requirement mapping
```

## Credits

- [`@qorechain/rdk`](https://www.npmjs.com/package/@qorechain/rdk) 0.9.0 (Apache-2.0): rollup lifecycle, qledger-v1, fraud proofs, withdrawals, envelopes, receipts.
- [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) and [`@noble/hashes`](https://github.com/paulmillr/noble-hashes) (MIT): ML-DSA and SHAKE-256.
- The rollup flow follows the Workshop 4 example in [qorechain/build-before-qday](https://github.com/qorechain/build-before-qday) (Apache-2.0).

## License

Apache-2.0. See [LICENSE](LICENSE).
