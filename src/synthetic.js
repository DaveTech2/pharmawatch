// Synthetic pharmacies and adverse-reaction cases. No real patient data.
// Seeded, so every run of the demo produces the same story.
export function prng(seed = 42) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, xs) => xs[Math.floor(r() * xs.length)];

export const PHARMACIES = [
  "Camden Cross Pharmacy, London", "Jardins Pharmacy, São Paulo", "Bandra Care Chemists, Mumbai", "Queen West Pharmacy, Toronto",
  "Kreuzberg Apotheke, Berlin", "Westlands Pharmacy, Nairobi", "Shibuya Health Pharmacy, Tokyo", "Roma Norte Farmacia, Mexico City",
];
export const DRUGS = {
  "Amoxicillin 500 mg": ["AMX-2610-A", "AMX-2611-B", "AMX-2611-C"],
  "Artemether/Lumefantrine 20/120 mg": ["ART-2609-04", "ART-2611-07", "ART-2611-08"],
  "Paracetamol 500 mg": ["PCM-2611-11", "PCM-2611-12"],
  "Metformin 500 mg": ["MET-2608-02", "MET-2611-05"],
  "Ciprofloxacin 500 mg": ["CIP-2610-03", "CIP-2611-09"],
};
const MILD = ["nausea", "headache", "dizziness", "mild rash"];
const SEVERE = ["severe skin reaction", "liver injury signs", "anaphylaxis"];
const AGE = ["0-11", "12-17", "18-39", "40-64", "65+"];

let n = 0;
/** A background case: common, mild, spread over random lots. */
export function backgroundCase(r) {
  const drug = pick(r, Object.keys(DRUGS));
  return { drug, lot: pick(r, DRUGS[drug]), reaction: pick(r, MILD), severity: "mild", ageBand: pick(r, AGE), sex: pick(r, ["F", "M"]), onsetDays: 1 + Math.floor(r() * 5), caseRef: `SYN-${String(++n).padStart(5, "0")}` };
}
/** A case from the bad batch the demo plants: one lot, serious reactions. */
export function badLotCase(r, drug = "Artemether/Lumefantrine 20/120 mg", lot = "ART-2611-07") {
  return { drug, lot, reaction: pick(r, SEVERE.slice(0, 2)), severity: "serious", ageBand: pick(r, AGE), sex: pick(r, ["F", "M"]), onsetDays: 1 + Math.floor(r() * 3), caseRef: `SYN-${String(++n).padStart(5, "0")}` };
}
