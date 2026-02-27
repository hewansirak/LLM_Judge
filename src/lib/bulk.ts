import { z } from "zod";
import { ValidationError } from "@/errors";
import {
  EvaluationMetric,
  type EvaluationRequest,
  type Response,
} from "@/types/evaluation";

export const MAX_BULK_CASES = 100;

const bulkSchema = z
  .array(
    z.object({
      userMessage: z.string().trim().min(1).max(20_000),
      expectedOutput: z.string().max(20_000),
    })
  )
  .min(1)
  .max(MAX_BULK_CASES);

export type BulkCase = z.infer<typeof bulkSchema>[number];

export type BulkResult = BulkCase & Response;

/** Parse and validate an uploaded file's text. */
export function parseBulkFile(text: string): BulkCase[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ValidationError("The file is not valid JSON.");
  }
  const parsed = bulkSchema.safeParse(data);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new ValidationError(
    `Expected an array of 1-${MAX_BULK_CASES} objects with string userMessage and expectedOutput. Problem at ${issue.path.join(".") || "the top level"}: ${issue.message}`
  );
}

/** One request per (case, model), so the concurrency limit is exact. */
export function buildBulkRequests(
  cases: BulkCase[],
  base: Omit<EvaluationRequest, "userMessage" | "expectedOutput">
): EvaluationRequest[] {
  return cases.flatMap(testCase =>
    base.selectedModels.map(model => ({
      ...base,
      ...testCase,
      selectedModels: [model],
    }))
  );
}

function csvCell(value: string | number | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "number") return String(value);
  // A leading quote stops spreadsheets running model output as a formula.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv(results: BulkResult[]): string {
  const metrics = Object.values(EvaluationMetric);
  const rows = results.map(result => [
    result.userMessage,
    result.expectedOutput,
    result.model,
    result.response,
    ...metrics.map(metric => result.metrics?.evaluation?.[metric]),
    result.metrics?.judge?.model,
    result.metrics?.judge?.reason,
    result.metrics?.duration,
    result.error ??
      Object.values(result.metrics?.evaluationErrors ?? {}).join("; "),
  ]);
  const header = [
    "userMessage",
    "expectedOutput",
    "model",
    "response",
    ...metrics,
    "judgeModel",
    "judgeReason",
    "durationMs",
    "error",
  ];
  return [header, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
}
