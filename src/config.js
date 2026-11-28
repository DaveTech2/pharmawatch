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

// Testnet run profile (PW_PROFILE). The chain fixes the big costs (rollup
// stake, submitter bond, 1 QOR minimum deposit); the profile trims the rest.
//   full : 6 pharmacies, includes the deliberate wrong-root batch so the
//          watchtower can prove fraud live (slashes half the 1,000 QOR bond).
//   lean : THRESHOLD pharmacies (3), no fraud batch, one honest batch.
//          Still shows register, stake, encrypted reports, a batch with an
//          ML-DSA-87 anchor, the alert and a settlement receipt.
export const PROFILES = {
  full: { pharmacies: 6, fraudDemo: true },
  lean: { pharmacies: THRESHOLD, fraudDemo: false },
};
export const PROFILE_NAME = process.env.PW_PROFILE === "full" ? "full" : "lean";
export const PROFILE = PROFILES[PROFILE_NAME];
