import { z } from "zod";
import { ValidationError } from "@/errors";

export const MAX_ITEMS = 50;

const text = z.string().trim().min(1).max(4000);

export const stressItemSchema = z.object({
  id: z.string().trim().min(1).max(80),
  question: text,
  reference: text,
  candidate: text,
  wrong: text,
});

export type StressItem = z.infer<typeof stressItemSchema>;

export const stressDatasetSchema = z
  .array(stressItemSchema)
  .min(1)
  .max(MAX_ITEMS)
  .refine(items => new Set(items.map(i => i.id)).size === items.length, {
    message: "ids must be unique",
  });

/** Validate parsed JSON, naming the first offending entry. */
export function parseDataset(data: unknown): StressItem[] {
  const parsed = stressDatasetSchema.safeParse(data);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const where = issue.path.length ? `at ${issue.path.join(".")}` : "at the top";
  throw new ValidationError(
    `Dataset must be an array of 1-${MAX_ITEMS} {id, question, reference, candidate, wrong} items. Problem ${where}: ${issue.message}`
  );
}
