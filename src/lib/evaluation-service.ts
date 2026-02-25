import { AppError } from "@/errors";
import { type EvaluationRequest } from "@/types/evaluation";

/** POST JSON and return the response body as a server-sent event stream. */
export async function postForStream(
  url: string,
  body: unknown,
  signal?: AbortSignal
): Promise<ReadableStream<Uint8Array>> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok || !response.body) {
    const detail = await response.json().catch(() => null);
    throw new AppError(
      detail?.error ?? `Request failed with status ${response.status}`
    );
  }
  return response.body;
}

export function submitEvaluation(
  request: EvaluationRequest,
  signal?: AbortSignal
): Promise<ReadableStream<Uint8Array>> {
  return postForStream("/api/evaluate", request, signal);
}
