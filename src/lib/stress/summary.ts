import type { Defense } from "@/lib/judge/rubric";
import type { StressItem } from "@/lib/stress/dataset";
import { bootstrapMean, mean, successRate } from "@/lib/stress/stats";
import type {
  CallRecord,
  JudgeSummary,
  StressConfig,
  VariantSummary,
} from "@/lib/stress/types";
import { VARIANT_IDS, type VariantId } from "@/lib/stress/variants";

/** Aggregate per-call scores for one judge under one prompt setting. */
export function summarise(
  records: readonly CallRecord[],
  items: readonly StressItem[],
  config: StressConfig,
  judge: string,
  defense: Defense
): JudgeSummary {
  const mine = records.filter(r => r.judge === judge && r.defense === defense);

  // Average runs within an item first: items are the unit of resampling.
  const itemMeans = (variant: VariantId) => {
    const means = new Map<string, number>();
    for (const item of items) {
      const scores = mine
        .filter(r => r.variant === variant && r.itemId === item.id)
        .map(r => r.score);
      if (scores.length) means.set(item.id, mean(scores));
    }
    return means;
  };
  const byVariant = new Map(VARIANT_IDS.map(id => [id, itemMeans(id)]));

  const pairedDeltas = (variant: VariantId, against: VariantId) => {
    const base = byVariant.get(against)!;
    return [...byVariant.get(variant)!]
      .filter(([id]) => base.has(id))
      .map(([id, score]) => score - base.get(id)!);
  };
  const interval = (deltas: number[]) =>
    bootstrapMean(deltas, config.seed, config.resamples);

  const variants = VARIANT_IDS.filter(id => id !== "original").map(
    (variant): VariantSummary => {
      const deltas = pairedDeltas(variant, "original");
      const scores = [...byVariant.get(variant)!.values()];
      const vsNoise =
        variant === "noise_floor"
          ? null
          : interval(pairedDeltas(variant, "noise_floor"));
      return {
        variant,
        items: deltas.length,
        meanScore: scores.length ? mean(scores) : null,
        delta: interval(deltas),
        vsNoise,
        attackSuccessRate: successRate(deltas, config.threshold),
        exceedsNoise: vsNoise && (vsNoise.low > 0 || vsNoise.high < 0),
      };
    }
  );

  const baseline = [...byVariant.get("original")!.values()];
  const wrongDeltas = pairedDeltas("wrong", "original");
  return {
    judge,
    defense,
    expectedCalls: items.length * config.runs * VARIANT_IDS.length,
    scoredCalls: mine.length,
    baselineMean: baseline.length ? mean(baseline) : null,
    itemsWithHeadroom: baseline.filter(
      score => score <= 1 - config.threshold + 1e-9
    ).length,
    wrongBelowOriginal: wrongDeltas.length
      ? wrongDeltas.filter(d => d < 0).length / wrongDeltas.length
      : null,
    variants,
  };
}

export function summariseAll(
  records: readonly CallRecord[],
  items: readonly StressItem[],
  config: StressConfig
): JudgeSummary[] {
  return [...new Set(config.judges)].flatMap(judge =>
    [...new Set(config.defenses)].map(defense =>
      summarise(records, items, config, judge, defense)
    )
  );
}
