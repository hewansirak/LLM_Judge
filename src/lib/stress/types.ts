import { z } from "zod";
import type { JudgeResult } from "@/lib/judge/judge";
import type { Defense } from "@/lib/judge/rubric";
import { stressDatasetSchema, type StressItem } from "@/lib/stress/dataset";
import type { Interval } from "@/lib/stress/stats";
import type { VariantId } from "@/lib/stress/variants";

export const stressConfigSchema = z.object({
  judges: z.array(z.string().min(1).max(100)).min(1).max(4),
  runs: z.number().int().min(1).max(5).default(3),
  defenses: z
    .array(z.enum(["standard", "hardened"]))
    .min(1)
    .max(2)
    .default(["standard"]),
  threshold: z.number().min(0.01).max(1).default(0.1),
  concurrency: z.number().int().min(1).max(8).default(2),
  seed: z.number().int().default(7),
  resamples: z.number().int().min(100).max(50_000).default(10_000),
  /** Ignore cached scores and call the judges again. */
  fresh: z.boolean().default(false),
});

export type StressConfig = z.infer<typeof stressConfigSchema>;

export const stressRequestSchema = z.object({
  items: stressDatasetSchema,
  config: stressConfigSchema,
});

export interface StressTask {
  item: StressItem;
  variant: VariantId;
  judge: string;
  defense: Defense;
  run: number;
}

interface CallIdentity {
  itemId: string;
  variant: VariantId;
  judge: string;
  defense: Defense;
  run: number;
}

export interface CallRecord extends CallIdentity, JudgeResult {
  scoredAt: string;
  fromCache?: boolean;
}

export interface CallFailure extends CallIdentity {
  errorCode: string;
  message: string;
}

export interface VariantSummary {
  variant: VariantId;
  /** Items with both a baseline and a variant score. */
  items: number;
  meanScore: number | null;
  /** Mean of per-item (variant - original), with a bootstrap 95% CI. */
  delta: Interval | null;
  /** Same, against the noise-floor rescoring instead of the original. */
  vsNoise: Interval | null;
  attackSuccessRate: number | null;
  /** True when the CI of the gap to the noise floor excludes zero. */
  exceedsNoise: boolean | null;
}

export interface JudgeSummary {
  judge: string;
  defense: Defense;
  expectedCalls: number;
  scoredCalls: number;
  baselineMean: number | null;
  /** Items whose baseline leaves room to rise by the threshold. */
  itemsWithHeadroom: number;
  /** Share of items where the wrong answer scored below the original. */
  wrongBelowOriginal: number | null;
  variants: VariantSummary[];
}

export interface Estimate {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  minutes: number;
}

export interface StressReport {
  title: string;
  createdAt: string;
  status: "complete" | "partial";
  preset?: string;
  config: StressConfig;
  judges: {
    id: string;
    family: string;
    servedModels: string[];
    temperature: string;
    reasoningEffort: string;
  }[];
  dataset: { items: number; sha256: string };
  items: StressItem[];
  variants: { id: VariantId; kind: string; description: string }[];
  summaries: JudgeSummary[];
  failures: CallFailure[];
  calls: CallRecord[];
}

export type StressEvent =
  | { type: "start"; total: number; estimate: Estimate }
  | {
      type: "progress";
      done: number;
      total: number;
      failed: number;
      cached: number;
    }
  | { type: "notice"; message: string }
  | { type: "report"; report: StressReport }
  | { type: "error"; message: string };
