import { getApiKey, redactSecrets, type Provider } from "@/config/env";
import {
  AuthenticationError,
  ModelUnavailableError,
  ProviderError,
  QuotaExceededError,
  RateLimitError,
} from "@/errors";
import { samplingPolicy } from "@/lib/models";
import type { TimingInfo } from "@/types/evaluation";
import {
  isRetryable,
  retry,
  withTimeout,
  type RetryOptions,
} from "@/utils/async";
import { readSSE } from "@/utils/sse";

const BASE_URLS: Record<Provider, string> = {
  google: "https://generativelanguage.googleapis.com/v1beta/openai",
  groq: "https://api.groq.com/openai/v1",
  openai: "https://api.openai.com/v1",
};

const REQUEST_TIMEOUT_MS = 90_000;

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  model: string;
  messages: ChatMessage[];
  /** Dropped for model families that no longer accept it. */
  temperature?: number;
  /** Ask the provider for a JSON object. */
  json?: boolean;
  signal?: AbortSignal;
  retry?: RetryOptions;
}

export interface ChatResult {
  content: string;
  /** Model ID the provider reports having served. */
  servedModel?: string;
  usage?: { promptTokens: number; completionTokens: number };
}

/** Parse a Retry-After header given as seconds or an HTTP date. */
export function parseRetryAfter(
  value: string | null,
  now = Date.now()
): number | undefined {
  if (!value?.trim()) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/** Remove configured keys, key-shaped strings and any extra secrets. */
function scrub(text: string, secrets: readonly string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (secret) result = result.split(secret).join("[redacted]");
  }
  return redactSecrets(result);
}

/**
 * Turn a failed HTTP response into a typed error with a redacted message.
 * `secrets` are values that must never appear in it, such as a user's own key.
 */
export async function toProviderError(
  provider: string,
  response: Response,
  secrets: readonly string[] = []
): Promise<ProviderError> {
  const { status } = response;
  const body = await response.text().catch(() => "");
  const detail =
    body.match(/"message"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? "no details";
  const message = `${provider} request failed (HTTP ${status}): ${scrub(detail, secrets).slice(0, 300)}`;
  const bodyDelay = body.match(/"retryDelay"\s*:\s*"([\d.]+)s"/)?.[1];
  const options = {
    provider,
    status,
    retryAfterMs:
      parseRetryAfter(response.headers.get("retry-after")) ??
      (bodyDelay ? Number(bodyDelay) * 1000 : undefined),
  };

  if (
    status === 404 ||
    /model_(not_found|decommissioned|permission)/i.test(body)
  ) {
    return new ModelUnavailableError(message, options);
  }
  if (status === 401 || status === 403 || /API key not valid/i.test(body)) {
    return new AuthenticationError(message, options);
  }
  if (status === 429) {
    // Google reports daily quotas with a short retryDelay that does not help.
    return /PerDay/i.test(body)
      ? new QuotaExceededError(message, options)
      : new RateLimitError(message, options);
  }
  return new ProviderError(message, options);
}

/** fetch() whose network failures surface as retryable provider errors. */
export async function providerFetch(
  provider: string,
  url: string,
  init: RequestInit,
  secrets: readonly string[] = []
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store" });
  } catch (error) {
    if (init.signal?.aborted) throw init.signal.reason;
    const reason = error instanceof Error ? error.message : String(error);
    throw new ProviderError(
      `${provider} request failed: ${scrub(reason, secrets)}`,
      { provider }
    );
  }
  if (!response.ok) throw await toProviderError(provider, response, secrets);
  return response;
}

/** Chat client for providers that expose an OpenAI-compatible endpoint. */
export class ChatClient {
  constructor(readonly provider: Provider) {}

  private post(options: ChatOptions, stream: boolean, signal: AbortSignal) {
    const policy = samplingPolicy(this.provider, options.model);
    return providerFetch(
      this.provider,
      `${BASE_URLS[this.provider]}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getApiKey(this.provider)}`,
        },
        // Undefined fields are dropped by JSON.stringify.
        body: JSON.stringify({
          model: options.model,
          messages: options.messages,
          temperature: policy.acceptsTemperature
            ? options.temperature
            : undefined,
          reasoning_effort: policy.reasoningEffort,
          response_format: options.json ? { type: "json_object" } : undefined,
          stream,
        }),
        signal,
      }
    );
  }

  async chatCompletion(options: ChatOptions): Promise<ChatResult> {
    const attempt = async (signal: AbortSignal): Promise<ChatResult> => {
      const response = await this.post(options, false, signal);
      const data = await response.json();
      return {
        content: data.choices?.[0]?.message?.content ?? "",
        servedModel: data.model,
        usage: data.usage && {
          promptTokens: data.usage.prompt_tokens ?? 0,
          completionTokens: data.usage.completion_tokens ?? 0,
        },
      };
    };
    return retry(
      () =>
        withTimeout(
          attempt,
          REQUEST_TIMEOUT_MS,
          `${this.provider} request timed out`,
          options.signal
        ),
      { ...options.retry, signal: options.signal }
    );
  }

  /** Stream a completion. Retries only until the first token arrives. */
  async streamChatCompletion(
    options: ChatOptions,
    onMessage: (delta: string) => Promise<void> | void
  ): Promise<TimingInfo> {
    const startTime = performance.now();
    let firstTokenAt: number | undefined;
    let chunks = 0;
    let completionTokens: number | undefined;

    const attempt = async (signal: AbortSignal) => {
      const response = await this.post(options, true, signal);
      if (!response.body) return;
      for await (const payload of readSSE(response.body)) {
        if (payload === "[DONE]") return;
        const data = JSON.parse(payload);
        completionTokens =
          data.usage?.completion_tokens ??
          data.x_groq?.usage?.completion_tokens ??
          completionTokens;
        const delta = data.choices?.[0]?.delta?.content;
        if (!delta) continue;
        firstTokenAt ??= performance.now();
        chunks++;
        await onMessage(delta);
      }
    };

    await retry(
      () =>
        withTimeout(
          attempt,
          REQUEST_TIMEOUT_MS,
          `${this.provider} request timed out`,
          options.signal
        ),
      {
        ...options.retry,
        signal: options.signal,
        shouldRetry: error => firstTokenAt === undefined && isRetryable(error),
      }
    );

    const endTime = performance.now();
    const duration = endTime - startTime;
    const totalTokens = completionTokens ?? chunks;
    return {
      startTime,
      endTime,
      duration,
      streaming: {
        timeToFirstToken: (firstTokenAt ?? endTime) - startTime,
        tokensPerSecond: duration > 0 ? (totalTokens * 1000) / duration : 0,
        totalResponseTime: duration,
        totalTokens,
      },
    };
  }
}
