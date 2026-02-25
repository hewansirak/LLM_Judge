import { z } from "zod";
import { evaluateResponse } from "@/lib/evaluation-metrics";
import { createLLMChain } from "@/lib/llm-config";
import { envLimit, RateLimiter } from "@/lib/rate-limit";
import {
  assertCatalogModels,
  chargeOrReject,
  errorResponse,
  readJsonBody,
} from "@/lib/request-guard";
import {
  EvaluationError,
  EvaluationMetric,
  type EvaluationRequest,
} from "@/types/evaluation";
import { Logger } from "@/utils/logger";
import {
  createResponseStream,
  createStreamResponse,
  writeStreamUpdate,
} from "@/utils/stream";

export const runtime = "nodejs";
export const maxDuration = 300;

const logger = new Logger("evaluation-api");

const MAX_BODY_BYTES = 256 * 1024;

// One call here is one model answer plus its metrics, including a judge call.
const calls = new RateLimiter(
  envLimit("EVALUATE_CALLS_PER_HOUR", 120),
  60 * 60 * 1000
);

const requestSchema = z.object({
  systemPrompt: z.string().max(20_000),
  userMessage: z.string().min(1).max(20_000),
  expectedOutput: z.string().max(20_000),
  selectedModels: z.array(z.string().min(1).max(100)).min(1).max(6),
  selectedMetrics: z.array(z.enum(EvaluationMetric)).min(1),
  judgeModel: z.string().min(1).max(100).optional(),
});

async function processModelEvaluation(
  modelId: string,
  request: EvaluationRequest,
  writer: WritableStreamDefaultWriter<Uint8Array>,
  signal: AbortSignal
): Promise<void> {
  let response = "";
  try {
    await writeStreamUpdate(writer, { model: modelId, response, delta: "" });

    const timing = await createLLMChain(modelId).streamChatCompletion(
      {
        model: modelId,
        messages: [
          { role: "system", content: request.systemPrompt },
          { role: "user", content: request.userMessage },
        ],
        signal,
      },
      async delta => {
        response += delta;
        await writeStreamUpdate(writer, { model: modelId, response, delta });
      }
    );

    const results = await evaluateResponse({
      question: request.userMessage,
      response,
      expectedOutput: request.expectedOutput,
      metrics: request.selectedMetrics,
      judgeModel: request.judgeModel,
      signal,
    });

    await writeStreamUpdate(writer, {
      model: modelId,
      response,
      metrics: { ...timing, ...results },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error occurred";
    if (!signal.aborted) {
      await writeStreamUpdate(writer, {
        model: modelId,
        response,
        error: message,
      });
    }
    throw new EvaluationError(message, modelId);
  }
}

export async function POST(request: Request) {
  const json = await readJsonBody(request, MAX_BODY_BYTES);
  if (!json.ok) return json.response;
  const body = requestSchema.safeParse(json.value);
  if (!body.success) {
    const fields = body.error.issues.map(i => i.path.join(".") || "body");
    return errorResponse(
      `Invalid request: ${[...new Set(fields)].join(", ")}`,
      400
    );
  }

  const { selectedModels, judgeModel, selectedMetrics } = body.data;
  const usesJudge = selectedMetrics.includes(EvaluationMetric.LLM_JUDGE);
  try {
    await assertCatalogModels(
      usesJudge && judgeModel ? [...selectedModels, judgeModel] : selectedModels
    );
  } catch (error) {
    return errorResponse(
      error instanceof Error ? error.message : "Unknown model.",
      400
    );
  }
  if (calls.limit === 0) {
    return errorResponse(
      "Model comparison is switched off on this server.",
      403
    );
  }
  const limited = chargeOrReject(
    calls,
    request,
    selectedModels.length,
    minutes =>
      `This server limits how many answers each visitor can request. Try again in about ${minutes} min.`
  );
  if (limited) return limited;

  const { stream, writer } = createResponseStream();
  const { data } = body;

  // Models stream in parallel; one failing must not stop the others.
  void (async () => {
    const results = await Promise.allSettled(
      data.selectedModels.map(modelId =>
        processModelEvaluation(modelId, data, writer, request.signal)
      )
    );
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        logger.warn(`Model ${data.selectedModels[index]} failed`, {
          reason: String(result.reason?.message ?? "unknown"),
        });
      }
    });
    // The writer is already errored when the client has disconnected.
    await writer.close().catch(() => undefined);
  })();

  return createStreamResponse(stream);
}
