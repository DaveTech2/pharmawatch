# AI usage

PharmaWatch was built by David Chinonso Obasi (GitHub: DaveTech2) working with an AI coding assistant (Grok Bot). The AI wrote most of the code, documentation and visuals. David set the direction and made the decisions.

## What David did

- Chose the idea: pharmacies report adverse drug reactions privately, and a public alert goes out when several of them see trouble with the same drug lot.
- Chose the fest, the Protocol Builders category and the project name, tagline and description.
- Registered for the fest, linked the QoreX wallet, and approved each step the AI took: creating the public repo, creating the testnet keys, pushing to GitHub and deploying the live demo.
- Decided what to build next and what to hold back (for example, waiting on the testnet grant and holding the demo video).
- Owns the submission and is responsible for what it claims.

## What the AI did

- Read the QoreChain workshop material and the `@qorechain/rdk` source, then proposed the design: app-level ML-KEM-1024 envelopes inside a qledger-v1 optimistic rollup, salted commitments so an alert can be checked without any patient data, a stake to make spam costly, and a watchtower that replays batches and raises alerts.
- Wrote the code in `src/` and `scripts/`: the report and alert formats, the watchtower, the operator, the local settlement model, the synthetic data, and the testnet command line (`src/testnet.js`, `src/withdrawals.js`).
- Wrote the tests in `test/` and ran them.
- Built the dashboard in `web/` and deployed it as a read-only site on Vercel.
- Wrote the README, the threat model, the requirement mapping and `docs/TESTNET.md`.
- Made the featured image by rendering the real dashboard in a browser, with a title around it. It is not generated art.

## What is real and what is not

- All data is synthetic. No real patient or pharmacy data is used anywhere.
- The live demo site is a replay of the local settlement model plus the testnet account list. It does not read from the chain.
- The playground at `/try/` runs real post-quantum crypto in the visitor's browser, but on a local model of the rollup inbox. Its envelope is a simplified browser version (ML-KEM-1024 + AES-256-GCM), not the RDK's `sealEnvelope`.
- The testnet commands in `src/testnet.js` are written and the offline parts are tested, but they have not run against the chain yet because the operator account has no test QOR. `docs/TESTNET.md` lists transactions only once they exist.
- The post-quantum cryptography comes from `@qorechain/rdk` and `@noble/post-quantum`. Nothing was implemented from scratch.

## Checked by hand

The tests pass (`npm test`), and the demo and dashboard run locally. A full human review of the code and the threat model is still open, and anything David changes after review will show in the commit history.
