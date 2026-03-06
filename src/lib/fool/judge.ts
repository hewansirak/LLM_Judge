import { byokProvider, type ByokProviderId } from "@/lib/fool/providers";
import type { JudgeScore, JudgeSpec } from "@/lib/fool/schema";
import { runJudge } from "@/lib/judge/judge";
import type { JudgeInput } from "@/lib/judge/rubric";
import { assertCatalogModels } from "@/lib/request-guard";
import {
  providerFetch,
  type ChatOptions,
  type ChatResult,
} from "@/lib/providers/client";
import { ProviderError } from "@/errors";
import { retry, withTimeout } from "@/utils/async";

const TIMEOUT_MS = 60_000;

function headersFor(provider: ByokProviderId, key: string) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${key}`,
  };
  if (provider === "anthropic") {
    headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
  }
  if (provider === "openrouter") headers["X-Title"] = "LLM Judge Audit";
  return headers;
}

/**
 * One chat completion with a visitor's key. The key goes only to the fixed
 * provider address, is not stored, and is scrubbed from any error message.
 */
async function byokComplete(
  spec: Extract<JudgeSpec, { source: "byok" }>,
  request: ChatOptions
): Promise<ChatResult> {
  const { baseUrl, label } = byokProvider(spec.provider);
  const send = async (strict: boolean, signal: AbortSignal) => {
    const response = await providerFetch(
      label,
      `${baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: headersFor(spec.provider, spec.apiKey),
        body: JSON.stringify({
          model: spec.model,
          messages: request.messages,
          // Some models reject these; the second attempt leaves them out.
          ...(strict && {
            temperature: 0,
            response_format: { type: "json_object" },
          }),
        }),
        signal,
        redirect: "error",
      },
      [spec.apiKey]
    );
    const data = await response.json();
    return {
      content: data.choices?.[0]?.message?.content ?? "",
      servedModel: data.model,
    };
  };

  const attempt = (strict: boolean) =>
    retry(
      () =>
        withTimeout(
          signal => send(strict, signal),
          TIMEOUT_MS,
          `${label} request timed out`,
          request.signal
        ),
      { maxAttempts: 2, maxRetryAfterMs: 10_000, signal: request.signal }
    );

  try {
    return await attempt(true);
  } catch (error) {
    if (error instanceof ProviderError && error.status === 400) {
      return attempt(false);
    }
    throw error;
  }
}

/** Server-key judges must come from the live catalog. */
export async function checkServerModel(model: string): Promise<void> {
  await assertCatalogModels([model]);
}

export async function scoreWith(
  spec: JudgeSpec,
  input: JudgeInput,
  signal: AbortSignal
): Promise<JudgeScore> {
  const result =
    spec.source === "server"
      ? await runJudge(input, {
          model: spec.model,
          signal,
          retry: { maxAttempts: 3, maxRetryAfterMs: 15_000 },
        })
      : await runJudge(input, {
          model: spec.model,
          signal,
          complete: request => byokComplete(spec, { ...request, signal }),
        });
  return {
    score: result.score,
    weightedScore: result.weightedScore,
    criteria: result.criteria,
    reason: result.reason,
    servedModel: result.servedModel,
  };
}

/** Model IDs a visitor's key can use, for the picker. */
export async function listByokModels(
  provider: ByokProviderId,
  key: string,
  signal: AbortSignal
): Promise<string[]> {
  const { baseUrl, label } = byokProvider(provider);
  const response = await withTimeout(
    inner =>
      providerFetch(
        label,
        `${baseUrl}/models`,
        {
          headers: headersFor(provider, key),
          signal: inner,
          redirect: "error",
        },
        [key]
      ),
    20_000,
    `${label} model list timed out`,
    signal
  );
  const data = await response.json();
  const ids = (
    (data.data ?? data.models ?? []) as { id?: string; name?: string }[]
  )
    .map(m => String(m.id ?? m.name ?? "").replace(/^models\//, ""))
    .filter(id => /^[\w.:/@+-]{1,200}$/.test(id));
  return [...new Set(ids)].sort().slice(0, 1000);
}
