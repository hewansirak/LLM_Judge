import { z } from "zod";
import { JudgeOutputError } from "@/errors";
import { CRITERIA, type Criterion } from "@/lib/judge/rubric";

// z.number() already rejects NaN, Infinity and numeric strings.
const score = z.number().transform(n => Math.min(100, Math.max(0, n)));

const verdictSchema = z.object({
  criteria: z.object({
    semantic_similarity: score,
    factual_accuracy: score,
    completeness: score,
    clarity_structure: score,
  }),
  reason: z.string().trim().min(1).max(2000),
  overall: score,
});

export interface JudgeVerdict {
  /** The judge's own overall score, normalised to 0-1. */
  score: number;
  /** Rubric-weighted mean of the criterion scores, normalised to 0-1. */
  weightedScore: number;
  /** Criterion scores, normalised to 0-1. */
  criteria: Record<Criterion, number>;
  reason: string;
}

/** Validate raw judge text. Out-of-range scores are clamped to 0-100. */
export function parseVerdict(raw: string): JudgeVerdict {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  let json: unknown;
  try {
    json = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new JudgeOutputError("Judge did not return valid JSON");
  }

  const parsed = verdictSchema.safeParse(json);
  if (!parsed.success) {
    const fields = parsed.error.issues.map(i => i.path.join(".") || "root");
    throw new JudgeOutputError(
      `Judge JSON failed validation at: ${[...new Set(fields)].join(", ")}`
    );
  }

  const { criteria, reason, overall } = parsed.data;
  const names = Object.keys(CRITERIA) as Criterion[];
  const normalised = Object.fromEntries(
    names.map(name => [name, criteria[name] / 100])
  ) as Record<Criterion, number>;
  return {
    score: overall / 100,
    weightedScore: names.reduce(
      (sum, name) => sum + normalised[name] * CRITERIA[name],
      0
    ),
    criteria: normalised,
    reason,
  };
}
