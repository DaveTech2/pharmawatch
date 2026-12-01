# PharmaWatch

A post-quantum private sidechain where pharmacies report adverse drug reactions in encrypted form, and a watchtower raises a public, verifiable alert when several pharmacies see trouble with the same drug lot. No patient data is ever exposed.

Built for **Build Before Q-Day: The QoreChain Developer Fest**, category **Protocol Builders**. Runs on the QoreChain testnet (`qorechain-diana`) with the Rollup Development Kit (`@qorechain/rdk`). All data is synthetic.

**Live demo:** https://pharmawatch-pink.vercel.app · **Try it yourself:** [/try/](https://pharmawatch-pink.vercel.app/try/) (run a pharmacy in your browser with real ML-DSA and ML-KEM keys, raise an alert, then try to fake one) · **Testnet record:** [docs/TESTNET.md](docs/TESTNET.md)

![PharmaWatch](docs/featured.png)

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
npm test            # 12 tests
npm run demo        # the full story on the local settlement model; writes web/data/state.json
npm run dashboard   # http://localhost:5177 (site) and /demo/ (dashboard: Public view vs Watchtower view)
node src/testnet.js status   # read-only check of the diana testnet, no account needed
```

### Local settlement model vs testnet

`src/localchain.js` is an in-memory model of the QoreChain rules for a qledger-v1 rollup. It calls the RDK's own functions (inbox accumulator, range hash, `executeQledger`, `checkQledgerFraud`, withdrawal leaves) so that what it accepts or refuses matches the chain. It lets the demo and tests run with no funds.

`src/testnet.js` runs the same flow on diana: `init`, `budget`, `fund`, `prepare` (createRollup with `qledger-v1` and `based` sequencing, or reuse ours; submitter bond; watchtower KEM key), `onboard`, `report`, `batch [cheat]`, `watch`, `leave`, `withdraw`, `receipt`, or `run` for all of it. Keys live in the gitignored `keys/` folder (0600) and are never printed. Every transaction is appended to `docs/testnet-log.json`, which regenerates [docs/TESTNET.md](docs/TESTNET.md) and the dashboard's live panel.

`PW_PROFILE` picks how much test QOR the run burns. The chain itself fixes the big items (10,000 QOR rollup stake, 1% burned at creation; 1,000 QOR submitter bond; 1 QOR minimum deposit), so the profile trims everything else:

| profile | pharmacies | live fraud proof | operator needs |
| --- | --- | --- | --- |
| `lean` (default) | 3 (= alert threshold) | no (fraud proof shown on the local model) | about 11,014 QOR |
| `full` | 6 | yes, slashes half the bond | about 11,021 QOR + 500 to re-bond |

Only the operator needs outside funds; `fund` passes fees and deposits on to the watchtower and pharmacies, so one grant covers the run. If the rollup already exists under the operator, `prepare` reuses it instead of paying the stake again.

### Testnet accounts

| role | address |
| --- | --- |
| operator | [`qor1qkv27hyc2ngm4g5cygt7qszdcfe6u8wgs660m6`](https://dashboard.qorechain.io/explorer/address/qor1qkv27hyc2ngm4g5cygt7qszdcfe6u8wgs660m6) |
| watchtower | [`qor1gtpmxkaq9hx2ftsd2tcg5cd4rmdhts336hvda5`](https://dashboard.qorechain.io/explorer/address/qor1gtpmxkaq9hx2ftsd2tcg5cd4rmdhts336hvda5) |
| pharmacy 0 | [`qor1hycy39mvfp0mk77wyygukjdl6w5e59az7w9v6w`](https://dashboard.qorechain.io/explorer/address/qor1hycy39mvfp0mk77wyygukjdl6w5e59az7w9v6w) |
| pharmacy 1 | [`qor17s9vf6cdexp4lymtqr4328uj4v82tm6q558980`](https://dashboard.qorechain.io/explorer/address/qor17s9vf6cdexp4lymtqr4328uj4v82tm6q558980) |
| pharmacy 2 | [`qor17rvl20wp0fjp04n3szftl536ffh2jyz787ndn8`](https://dashboard.qorechain.io/explorer/address/qor17rvl20wp0fjp04n3szftl536ffh2jyz787ndn8) |

Rollup id `pharmawatch-1`. The operator is waiting for a testnet grant; transaction hashes are added to [docs/TESTNET.md](docs/TESTNET.md) as the live run goes.

## How it's made

**Architecture.** PharmaWatch is an optimistic rollup on QoreChain using the `qledger-v1` execution VM with based sequencing. QoreChain is the settlement and ordering layer: every pharmacy post goes through the rollup inbox on L1, so the operator cannot reorder, drop or invent reports. Four roles, each its own key set:

- **Pharmacy**: an ML-DSA-44 key that is also its 32-byte qledger account id. It registers the key with a signed proof of possession, deposits a stake into its rollup account, then posts reports. A report is an RDK envelope sealed with ML-KEM-1024 to the watchtower, plus a salted SHAKE-256 commitment to (drug, lot, reaction class), all signed ML-DSA-44.
- **Operator**: creates the rollup, bonds as submitter, plans batches with `planQledgerBatch` and submits them; the RDK signs each batch anchor with ML-DSA-87.
- **Watchtower**: registers its ML-KEM-1024 key on chain, replays every batch from the inbox (`fetchQledgerEntries`, `executeQledger`), challenges a wrong root with `buildQledgerFraudProof` + `challengeBatch`, decrypts reports addressed to it and runs the cluster rule (3 distinct staked pharmacies, same lot, 600 blocks).
- **Anyone**: verifies an alert from public chain data only (`src/alert.js`): registration, signatures, stake at report time, commitments opening to the lot, distinctness, window and inclusion in a committed batch. Settlement receipts are rebuilt and checked with `buildSettlementReceipt` / `verifySettlementReceipt`.

**Kits and network features used.** The QoreChain Rollup Development Kit `@qorechain/rdk` 0.9.0: `createRollup` (qledger-v1, based), `bondRollupSubmitter`, `depositToRollup`, `postRollupData`, `submitBatch` with ML-DSA-87 anchors, `challengeBatch` fraud proofs, qledger withdrawals with `qledgerWithdrawalProof` Merkle proofs (exercised on the local model; on testnet: `leave all`, then `batch`, then `withdraw <n>` once that batch is final; the claim, its Merkle proof and the root check are unit tested offline in `src/withdrawals.js`), `registerKemKey` + `sealEnvelope` / `openEnvelope`, settlement receipts, and hybrid post-quantum transaction signing (`pqcKeypairFromEnv`, `MsgRegisterPQCKeyV2`). Network features: QoreChain's PQC account keys, the on-chain KEM key registry, the rollup inbox accumulator, the 1 h challenge window and bond slashing, posted-data fees and retention. `@noble/post-quantum` supplies ML-DSA-44/87 for the app-level signatures.

**What was hard.**

- *Privacy vs. verifiability.* Alerts have to be checkable by anyone, but reports must stay sealed. The fix was a salted commitment per report: the alert reveals only the salt and reaction class for the triggering reports, so the public can open the commitment to the lot without ever seeing patient fields.
- *Spam and Sybils without identity.* One pharmacy must count once per lot, and only while staked. Reports are tied to the ML-DSA-44 account id, and the watchtower checks the rollup balance at the report's inbox position, not at alert time.
- *Size.* ML-DSA and ML-KEM objects are large (a registration is about 3.7 KB, a report about 4.5 KB), so wire formats are tight binary with magic tags, and qledger-v1 skips any post that is not a ledger tx, so reports are committed in each batch's data hash without touching balances.
- *Testing a chain we could not afford to run all day.* The live flow needs over 11,000 test QOR, so `src/localchain.js` models the settlement rules by calling the RDK's own functions; the same code paths then run on diana through `src/testnet.js`.
- *Cost.* The run profiles, single-account funding and rollup reuse bring the live run down to the chain's fixed stake and bond plus about 14 QOR.

**Live site.** `web/` is a static site with no build step and no dependencies. The landing page has a hand-written Canvas 2D hero (a glass prism that refracts a beam per wavelength with Snell's law and follows the pointer), a step-by-step walkthrough with one animated scene per protocol step and the real code behind it, and the live testnet panel from `web/data/testnet.json`. The dashboard lives at `/demo/` and replays `web/data/state.json` from `npm run demo`. The playground at `/try/` lets visitors run the protocol themselves: it loads `@noble/post-quantum` 0.7.1 (the same version as the Node code) from a CDN, gives the visitor an ML-DSA-44 pharmacy key, seals each report with ML-KEM-1024 to an in-browser watchtower, counts distinct staked pharmacies per batch, signs alerts with ML-DSA-87, and verifies them from the public inbox. Visitors can try spam, unstaked and forged reports, flip bytes in posts, and edit alert JSON to watch verification fail. The chain there is a local model (`web/try/engine.js`); nothing is sent anywhere. Deployed at https://pharmawatch-pink.vercel.app.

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
src/withdrawals.js  leave posts, withdrawal claims and Merkle proof checks
src/testnet.js      the same flow on qorechain-diana (keys in gitignored keys/)
web/                site (index.html, prism.js, scenes.js), dashboard (demo/) and playground (try/)
test/               node:test suite
docs/               threat model, requirement mapping, TESTNET.md, featured.png
```

## Credits

- [`@qorechain/rdk`](https://www.npmjs.com/package/@qorechain/rdk) 0.9.0 (Apache-2.0): rollup lifecycle, qledger-v1, fraud proofs, withdrawals, envelopes, receipts.
- [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) and [`@noble/hashes`](https://github.com/paulmillr/noble-hashes) (MIT): ML-DSA and SHAKE-256.
- The rollup flow follows the Workshop 4 example in [qorechain/build-before-qday](https://github.com/qorechain/build-before-qday) (Apache-2.0).

## License

Apache-2.0. See [LICENSE](LICENSE).
