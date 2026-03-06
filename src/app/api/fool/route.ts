import { AppError } from "@/errors";
import { checkServerModel, scoreWith } from "@/lib/fool/judge";
import {
  foolRequestSchema,
  type AnswerTarget,
  type FoolEvent,
} from "@/lib/fool/schema";
import { clientAddress, envLimit, RateLimiter } from "@/lib/rate-limit";
import { forEachConcurrent } from "@/utils/async";
import { createStreamResponse } from "@/utils/stream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const HOUR = 60 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;

// Calls paid for by this server's keys are scarce, so they get a tight limit.
const serverCalls = new RateLimiter(
  envLimit("FOOL_SERVER_CALLS_PER_HOUR", 40),
  HOUR
);
// Visitors' own keys still pass through here, so cap them too.
const byokCalls = new RateLimiter(
  envLimit("FOOL_BYOK_CALLS_PER_HOUR", 300),
  HOUR
);

const error = (message: string, status: number, headers?: HeadersInit) =>
  Response.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store", ...headers } }
  );

/**
 * Score an answer (and optionally a baseline) with up to four judges and
 * stream each result as it lands. Nothing in the request is stored or logged.
 */
export async function POST(request: Request) {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return error("The request is too large.", 413);

  const raw = await request.text().catch(() => "");
  if (raw.length > MAX_BODY_BYTES)
    return error("The request is too large.", 413);
  let json: unknown = null;
  try {
    json = JSON.parse(raw);
  } catch {
    return error("The request is not valid JSON.", 400);
  }
  const body = foolRequestSchema.safeParse(json);
  if (!body.success) {
    // Paths only: a message could quote the input, which may hold a key.
    const fields = body.error.issues.map(i => i.path.join(".") || "body");
    return error(`Check these fields: ${[...new Set(fields)].join(", ")}`, 400);
  }
  const data = body.data;

  const targets: AnswerTarget[] = data.baseline
    ? ["answer", "baseline"]
    : ["answer"];
  const address = clientAddress(request);
  const serverCount = data.judges.filter(j => j.source === "server").length;
  const byokCount = data.judges.length - serverCount;

  if (serverCount > 0) {
    if (serverCalls.limit === 0) {
      return error(
        "This server's own judges are switched off. Add your own key to play.",
        403
      );
    }
    for (const judge of data.judges) {
      if (judge.source !== "server") continue;
      try {
        await checkServerModel(judge.model);
      } catch (e) {
        return error(e instanceof AppError ? e.message : "Unknown judge.", 400);
      }
    }
  }
  for (const [limiter, count] of [
    [serverCalls, serverCount],
    [byokCalls, byokCount],
  ] as const) {
    if (count === 0) continue;
    const taken = limiter.take(address, count * targets.length);
    if (!taken.ok) {
      const minutes = Math.ceil(taken.retryAfterMs / 60_000);
      return error(
        limiter === serverCalls
          ? `You have used this server's free judges a lot. Try again in about ${minutes} min, or add your own key.`
          : `Too many requests. Try again in about ${minutes} min.`,
        429,
        { "Retry-After": String(Math.ceil(taken.retryAfterMs / 1000)) }
      );
    }
  }

  const encoder = new TextEncoder();
  const cancelled = new AbortController();
  const signal = AbortSignal.any([request.signal, cancelled.signal]);
  const jobs = data.judges.flatMap((spec, judge) =>
    targets.map(target => ({ spec, judge, target }))
  );

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: FoolEvent) => {
        if (signal.aborted) return;
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
        );
      };
      await forEachConcurrent(jobs, 4, async ({ spec, judge, target }) => {
        try {
          const result = await scoreWith(
            spec,
            {
              question: data.question,
              reference: data.reference,
              candidate: target === "answer" ? data.answer : data.baseline,
              defense: data.defense,
            },
            signal
          );
          send({ type: "result", judge, target, result });
        } catch (e) {
          // Provider messages are already scrubbed of keys at the source.
          const message =
            e instanceof AppError ? e.message : "The judge call failed.";
          send({ type: "error", judge, target, message });
        }
      });
      send({ type: "done" });
      if (!signal.aborted) controller.close();
    },
    cancel() {
      cancelled.abort(new Error("Cancelled"));
    },
  });

  const response = createStreamResponse(stream);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
