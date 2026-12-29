// The demo-scale constants on their own, so /hr can show the switch without loading the generator (src/lib/scale.ts).
export const SCALE = {
  SEED: 20261223,
  JOINERS: 200,
  /** Journey days drawn from this range: a week or two before Day 1 up to Day 90. */
  MIN_DAY: -14,
  MAX_DAY: 90,
  LABEL: "Demo scale (~200 joiners, 8 departments)",
  NOTE: "Synthetic demo data, generated from a fixed seed — not real people, not stored, and not used by the agents or the AI Control Room.",
} as const;
