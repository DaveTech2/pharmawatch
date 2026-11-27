// Shared settings for PharmaWatch. Testnet only: QoreChain "diana".
export const CHAIN_ID = process.env.PW_CHAIN_ID ?? "qorechain-diana";
export const ROLLUP_ID = process.env.PW_ROLLUP_ID ?? "pharmawatch-1";

// Anti-spam: a pharmacy's reports count only while its rollup account holds
// at least this much (uqor). 1 QOR = 1,000,000 uqor.
export const MIN_STAKE_UQOR = 1_000_000n;

// Cluster rule: an alert fires when at least THRESHOLD distinct, staked
// pharmacies report a reaction for the same drug lot inside WINDOW_BLOCKS.
export const THRESHOLD = 3;
export const WINDOW_BLOCKS = 600; // about 1 hour at ~6 s blocks

// Local challenge window (blocks). On the testnet the chain's own window
// applies (3,600 s at the time of writing).
export const LOCAL_CHALLENGE_BLOCKS = 10;

// Post magic bytes (inbox entries that are not qledger txs are skipped by
// qledger-v1 execution, so they never touch the state root).
export const MAGIC_REGISTER = "PWK1";
export const MAGIC_REPORT = "PWR1";
export const MAGIC_ALERT = "PWA1";

export const ENVELOPE_PURPOSE_EPOCH = 0;
