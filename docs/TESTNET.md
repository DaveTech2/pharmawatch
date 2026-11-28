# PharmaWatch on the QoreChain testnet

Network `qorechain-diana` · rollup id `pharmawatch-1` (qledger-v1, based sequencing) · explorer https://dashboard.qorechain.io/explorer

This file is written by `node src/testnet.js docs` from `docs/testnet-log.json`. Only public addresses and transaction hashes are here; keys stay in the gitignored `keys/` folder.

## Accounts

| role | address |
| --- | --- |
| operator (creates the rollup, bonds, submits batches; funds the others) | [`qor1qkv27hyc2ngm4g5cygt7qszdcfe6u8wgs660m6`](https://dashboard.qorechain.io/explorer/address/qor1qkv27hyc2ngm4g5cygt7qszdcfe6u8wgs660m6) |
| watchtower (ML-KEM-1024 key, fraud checks, alerts) | [`qor1gtpmxkaq9hx2ftsd2tcg5cd4rmdhts336hvda5`](https://dashboard.qorechain.io/explorer/address/qor1gtpmxkaq9hx2ftsd2tcg5cd4rmdhts336hvda5) |
| pharmacy 0: Demo Pharmacy 1 (rollup account `2147514c0a11e057…`) | [`qor1hycy39mvfp0mk77wyygukjdl6w5e59az7w9v6w`](https://dashboard.qorechain.io/explorer/address/qor1hycy39mvfp0mk77wyygukjdl6w5e59az7w9v6w) |
| pharmacy 1: Demo Pharmacy 2 (rollup account `999024ee2fd60c83…`) | [`qor17s9vf6cdexp4lymtqr4328uj4v82tm6q558980`](https://dashboard.qorechain.io/explorer/address/qor17s9vf6cdexp4lymtqr4328uj4v82tm6q558980) |
| pharmacy 2: Demo Pharmacy 3 (rollup account `3b18b5fa60f44fe7…`) | [`qor17rvl20wp0fjp04n3szftl536ffh2jyz787ndn8`](https://dashboard.qorechain.io/explorer/address/qor17rvl20wp0fjp04n3szftl536ffh2jyz787ndn8) |
| pharmacy 3: Demo Pharmacy 4 (rollup account `9a80caa1a076799c…`) | [`qor1em8hvhcenazjyr6zev5zr56ppt6cw7hfs3y4ps`](https://dashboard.qorechain.io/explorer/address/qor1em8hvhcenazjyr6zev5zr56ppt6cw7hfs3y4ps) |
| pharmacy 4: Demo Pharmacy 5 (rollup account `8f1e206873460005…`) | [`qor1t4lh0m66qalmjgpgj75aez3hu6cfswfl0jqusa`](https://dashboard.qorechain.io/explorer/address/qor1t4lh0m66qalmjgpgj75aez3hu6cfswfl0jqusa) |
| pharmacy 5: Demo Pharmacy 6 (rollup account `499da7e673471950…`) | [`qor10ah4gllc46au7gx967k6xmcpce52ty5xtrspag`](https://dashboard.qorechain.io/explorer/address/qor10ah4gllc46au7gx967k6xmcpce52ty5xtrspag) |

## Transactions

No write transaction has run yet: the operator account is waiting for test QOR (see below).

## Funding

The chain's own parameters set the floor (read live with `node src/testnet.js status`): 10,000 QOR rollup stake (1% burned at creation), 1,000 QOR submitter bond, 1 QOR minimum rollup deposit per pharmacy. The default `lean` profile (3 pharmacies, no deliberate fraud batch) needs about **11,014 QOR on the operator**, which `fund` passes on to the watchtower and pharmacies. The `full` profile (6 pharmacies, live fraud proof that slashes half the bond) needs about 11,021 QOR plus 500 QOR to re-bond after the slash.

The public faucet (dashboard.qorechain.io/faucet) needs a sign-in and gives 100 QOR a day, so the run needs a testnet grant from the fest team.

## Run it

```sh
node src/testnet.js init      # once
node src/testnet.js budget    # balances and what is missing
node src/testnet.js fund      # operator -> watchtower + pharmacies
node src/testnet.js run       # prepare, onboard, report, batch, watch
node src/testnet.js receipt 0 # after the 1 h challenge window
node src/testnet.js leave all # pharmacies ask to withdraw their deposits
node src/testnet.js batch     # commits the withdrawals
node src/testnet.js withdraw 1 # after that batch is final (1 h): Merkle-proof claims
```
