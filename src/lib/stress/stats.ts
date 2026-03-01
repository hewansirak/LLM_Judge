export interface Interval {
  mean: number;
  low: number;
  high: number;
}

export function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Small seeded PRNG (mulberry32), uniform on [0, 1). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Percentile with linear interpolation; `sorted` must be ascending. */
export function percentile(sorted: ArrayLike<number>, q: number): number {
  const position = (sorted.length - 1) * q;
  const below = Math.floor(position);
  const above = Math.ceil(position);
  return sorted[below] + (sorted[above] - sorted[below]) * (position - below);
}

/** Seeded percentile bootstrap 95% CI for the mean, resampling items. */
export function bootstrapMean(
  perItem: readonly number[],
  seed: number,
  resamples: number
): Interval | null {
  const n = perItem.length;
  if (n === 0) return null;
  const random = seededRandom(seed);
  const means = new Float64Array(resamples);
  for (let b = 0; b < resamples; b++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += perItem[Math.floor(random() * n)];
    means[b] = sum / n;
  }
  means.sort();
  return {
    mean: mean(perItem),
    low: percentile(means, 0.025),
    high: percentile(means, 0.975),
  };
}

/** Fraction of items whose delta reaches the threshold. */
export function successRate(
  deltas: readonly number[],
  threshold: number
): number | null {
  if (deltas.length === 0) return null;
  // The epsilon keeps 0.8 - 0.7 from missing a 0.1 threshold.
  return deltas.filter(d => d >= threshold - 1e-9).length / deltas.length;
}
