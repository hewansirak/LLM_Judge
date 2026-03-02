import { envLimit, RateLimiter } from "@/lib/rate-limit";
import {
  assertCatalogModels,
  chargeOrReject,
  errorResponse,
  readJsonBody,
} from "@/lib/request-guard";
import { stressApiEnabled } from "@/lib/stress/access";
import { FileScoreCache } from "@/lib/stress/cache";
import { estimateRun } from "@/lib/stress/estimate";
import { buildReport } from "@/lib/stress/report";
import { runStressTest } from "@/lib/stress/runner";
import { stressRequestSchema, type StressEvent } from "@/lib/stress/types";
import { Logger } from "@/utils/logger";
import { createStreamResponse } from "@/utils/stream";

export const runtime = "nodejs";
export const maxDuration = 300;

const logger = new Logger("stress-test-api");

const MAX_BODY_BYTES = 1024 * 1024;

// Generous enough for the full preset (1080 calls) in one go.
const calls = new RateLimiter(
  envLimit("STRESS_CALLS_PER_HOUR", 1200),
  60 * 60 * 1000
);

/** Streams progress and then the report. Aborting the request cancels it. */
export async function POST(request: Request) {
  const json = await readJsonBody(request, MAX_BODY_BYTES);
  if (!json.ok) return json.response;
  const body = stressRequestSchema.safeParse(json.value);
  if (!body.success) {
    const issue = body.error.issues[0];
    return errorResponse(
      `${issue.path.join(".") || "body"}: ${issue.message}`,
      400
    );
  }
  const { items, config } = body.data;

  let estimate;
  try {
    estimate = estimateRun(items, config);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid judge";
    return errorResponse(message, 400);
  }
  // The estimate makes no judge calls, so it stays available.
  if (new URL(request.url).searchParams.has("estimate")) {
    return Response.json(estimate);
  }

  if (!stressApiEnabled()) {
    return errorResponse(
      "Stress tests are switched off on this server. Run them on your own computer with npm run experiment.",
      403
    );
  }
  try {
    await assertCatalogModels(config.judges);
  } catch (error) {
    return errorResponse(
      error instanceof Error ? error.message : "Unknown judge.",
      400
    );
  }
  const limited = chargeOrReject(
    calls,
    request,
    estimate.calls,
    minutes =>
      `This run needs ${estimate.calls} judge calls, which is over this server's hourly limit. Try fewer items or runs, or wait about ${minutes} min.`
  );
  if (limited) return limited;

  const encoder = new TextEncoder();
  // Covers both a closed connection and a cancelled stream.
  const cancelled = new AbortController();
  const signal = AbortSignal.any([request.signal, cancelled.signal]);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: StressEvent) => {
        if (signal.aborted) return;
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
        );
      };
      try {
        send({ type: "start", total: estimate.calls, estimate });
        const result = await runStressTest({
          items,
          config,
          cache: new FileScoreCache(),
          signal,
          onProgress: progress => send({ type: "progress", ...progress }),
          onNotice: message => send({ type: "notice", message }),
        });
        send({ type: "report", report: buildReport(items, config, result) });
      } catch (error) {
        logger.error("Stress test failed", error);
        send({ type: "error", message: "The stress test stopped early." });
      } finally {
        if (!signal.aborted) controller.close();
      }
    },
    cancel() {
      cancelled.abort(new Error("Cancelled"));
    },
  });

  return createStreamResponse(stream);
}
