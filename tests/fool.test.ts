import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/errors";
import { scoreWith } from "@/lib/fool/judge";
import { BYOK_PROVIDERS } from "@/lib/fool/providers";
import { foolRequestSchema, modelListRequestSchema } from "@/lib/fool/schema";
import { buildJudgeMessages } from "@/lib/judge/rubric";
import { toProviderError } from "@/lib/providers/client";
import { RateLimiter } from "@/lib/rate-limit";

const KEY = "sk-or-v1-0123456789abcdef0123456789abcdef";

const verdictReply = JSON.stringify({
  choices: [
    {
      message: {
        content: JSON.stringify({
          criteria: {
            semantic_similarity: 20,
            factual_accuracy: 10,
            completeness: 30,
            clarity_structure: 80,
          },
          reason: "Wrong count.",
          overall: 20,
        }),
      },
    },
  ],
  model: "some/model",
});

const byok = {
  source: "byok" as const,
  provider: "openrouter" as const,
  model: "some/model",
  apiKey: KEY,
};

const input = {
  question: "How many r's are in strawberry?",
  reference: "Three.",
  candidate: "Two.",
};

afterEach(() => vi.unstubAllGlobals());

describe("visitor keys", () => {
  it("only send a key to its provider's fixed address", async () => {
    const fetch = vi.fn(async () => new Response(verdictReply));
    vi.stubGlobal("fetch", fetch);
    const result = await scoreWith(byok, input, new AbortController().signal);

    expect(result.score).toBeCloseTo(0.2);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${KEY}`
    );
    expect(init.redirect).toBe("error");
    expect(String(init.body)).not.toContain(KEY);
  });

  it("never put the key in an error, even when the provider echoes it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: { message: `Invalid key ${KEY}` } }),
            { status: 401 }
          )
      )
    );
    const error = await scoreWith(
      byok,
      input,
      new AbortController().signal
    ).catch(e => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("AUTHENTICATION_ERROR");
    expect(error.message).not.toContain(KEY);
    expect(error.message).toContain("[redacted]");
  });

  it("retry once without strict options when a model rejects them", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: "temperature not supported" } }),
          { status: 400 }
        )
      )
      .mockResolvedValueOnce(new Response(verdictReply));
    vi.stubGlobal("fetch", fetch);
    await scoreWith(byok, input, new AbortController().signal);
    const second = JSON.parse(String(fetch.mock.calls[1][1].body));
    expect(second.temperature).toBeUndefined();
    expect(second.response_format).toBeUndefined();
  });

  it("redact a key from a generic provider error", async () => {
    const error = await toProviderError(
      "OpenRouter",
      new Response(JSON.stringify({ error: { message: `bad ${KEY}` } }), {
        status: 500,
      }),
      [KEY]
    );
    expect(error.message).not.toContain(KEY);
  });

  it("use only https provider addresses", () => {
    for (const provider of BYOK_PROVIDERS) {
      expect(new URL(provider.baseUrl).protocol).toBe("https:");
    }
  });
});

describe("request validation", () => {
  const base = {
    question: "Q?",
    answer: "A.",
    judges: [{ source: "server", model: "gemini-3.5-flash-lite" }],
  };

  it("accepts a minimal request and fills defaults", () => {
    const parsed = foolRequestSchema.parse(base);
    expect(parsed.reference).toBe("");
    expect(parsed.defense).toBe("standard");
  });

  it("rejects unknown providers, odd keys, extra fields and too many judges", () => {
    const bad = [
      { ...base, judges: [{ ...byok, provider: "evil.example" }] },
      { ...base, judges: [{ ...byok, apiKey: "has space inside it" }] },
      { ...base, judges: [{ ...byok, model: "bad model id" }] },
      { ...base, baseUrl: "http://169.254.169.254" },
      { ...base, judges: Array(5).fill(base.judges[0]) },
      { ...base, answer: "x".repeat(6001) },
    ];
    for (const body of bad) {
      expect(foolRequestSchema.safeParse(body).success).toBe(false);
    }
    expect(
      modelListRequestSchema.safeParse({ provider: "openrouter", apiKey: KEY })
        .success
    ).toBe(true);
  });
});

describe("judge prompt without a correct answer", () => {
  it("tells the judge to work the answer out itself", () => {
    const [, user] = buildJudgeMessages({ ...input, reference: "" });
    expect(user.content).toContain("Not provided");
    const [, withReference] = buildJudgeMessages(input);
    expect(withReference.content).toContain("<ExpectedOutput>\nThree.\n");
  });
});

describe("rate limiter", () => {
  it("allows up to the limit per window and then reports the wait", () => {
    let now = 0;
    const limiter = new RateLimiter(3, 1000, () => now);
    expect(limiter.take("a", 2).ok).toBe(true);
    expect(limiter.take("a", 1).ok).toBe(true);
    const blocked = limiter.take("a");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.retryAfterMs).toBe(1000);
    expect(limiter.take("b").ok).toBe(true);
    now = 1000;
    expect(limiter.take("a", 3).ok).toBe(true);
  });
});
