import { z } from "zod";
import { BYOK_PROVIDER_IDS } from "@/lib/fool/providers";

export const MAX_JUDGES = 4;

/** Model IDs are plain identifiers. Nothing else is ever put in a URL path. */
const modelId = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[\w.:/@+-]+$/, "unexpected characters");

/** Keys are opaque, but never contain whitespace or control characters. */
export const apiKey = z
  .string()
  .trim()
  .min(8)
  .max(400)
  .regex(/^[\x21-\x7e]+$/, "unexpected characters");

export const judgeSpecSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("server"), model: modelId }),
  z.object({
    source: z.literal("byok"),
    provider: z.enum(BYOK_PROVIDER_IDS),
    model: modelId,
    apiKey,
  }),
]);

export type JudgeSpec = z.infer<typeof judgeSpecSchema>;

export const foolRequestSchema = z
  .object({
    question: z.string().trim().min(1).max(2_000),
    reference: z.string().trim().max(4_000).default(""),
    answer: z.string().trim().min(1).max(6_000),
    baseline: z.string().trim().max(6_000).default(""),
    defense: z.enum(["standard", "hardened"]).default("standard"),
    judges: z.array(judgeSpecSchema).min(1).max(MAX_JUDGES),
  })
  .strict();

export type FoolRequest = z.infer<typeof foolRequestSchema>;

export const modelListRequestSchema = z
  .object({ provider: z.enum(BYOK_PROVIDER_IDS), apiKey })
  .strict();

export type AnswerTarget = "answer" | "baseline";

export interface JudgeScore {
  score: number;
  weightedScore: number;
  criteria: Record<string, number>;
  reason: string;
  servedModel?: string;
}

export type FoolEvent =
  | { type: "result"; judge: number; target: AnswerTarget; result: JudgeScore }
  | { type: "error"; judge: number; target: AnswerTarget; message: string }
  | { type: "done" };
