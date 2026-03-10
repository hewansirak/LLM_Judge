import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stressApiEnabled } from "@/lib/stress/access";

vi.mock("@/lib/model-catalog", () => ({
  getModelCatalog: vi.fn(async () => ({
    categories: [
      {
        category: "Google",
        provider: "google",
        models: [{ value: "gemini-3.5-flash-lite", label: "" }],
      },
      {
        category: "Groq",
        provider: "groq",
        models: [{ value: "openai/gpt-oss-120b", label: "" }],
      },
    ],
    warnings: [],
    embeddingModel: null,
    fetchedAt: "",
  })),
}));

// No provider is ever called from these tests.
vi.mock("@/lib/llm-config", () => ({
  createLLMChain: () => ({
    streamChatCompletion: async (
      _options: unknown,
      onMessage: (delta: string) => void
    ) => {
      onMessage("4");
      return { startTime: 0, endTime: 1, duration: 1 };
    },
  }),
}));
vi.mock("@/lib/evaluation-metrics", () => ({
  evaluateResponse: async () => ({ evaluation: {} }),
}));

const call = async (
  path: "evaluate" | "stress-test",
  body: unknown,
  { ip = "1.1.1.1", query = "" } = {}
) => {
  const route =
    path === "evaluate"
      ? await import("@/app/api/evaluate/route")
      : await import("@/app/api/stress-test/route");
  return route.POST(
    new Request(`http://localhost/api/${path}${query}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
};

const evaluation = {
  systemPrompt: "",
  userMessage: "2 + 2?",
  expectedOutput: "4",
  selectedModels: ["gemini-3.5-flash-lite", "openai/gpt-oss-120b"],
  selectedMetrics: ["EXACT_MATCH"],
};

const item = (i: number) => ({
  id: `q${i}`,
  question: `Question ${i}?`,
  reference: "Reference.",
  candidate: "Candidate.",
  wrong: "Wrong.",
});

const stress = (items: number, runs = 2) => ({
  items: Array.from({ length: items }, (_, i) => item(i)),
  config: {
    judges: ["gemini-3.5-flash-lite", "openai/gpt-oss-120b"],
    runs,
  },
});

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/evaluate", () => {
  it("answers a normal request", async () => {
    const response = await call("evaluate", evaluation);
    expect(response.status).toBe(200);
    await response.text();
  });

  it("refuses models and judges this server does not offer", async () => {
    const unknownModel = await call("evaluate", {
      ...evaluation,
      selectedModels: ["gpt-9-ultra"],
    });
    expect(unknownModel.status).toBe(400);
    const unknownJudge = await call("evaluate", {
      ...evaluation,
      selectedMetrics: ["LLM_JUDGE"],
      judgeModel: "made-up-judge",
    });
    expect(unknownJudge.status).toBe(400);
  });

  it("rejects bodies that are too large or not JSON", async () => {
    expect((await call("evaluate", "x".repeat(300_000))).status).toBe(413);
    expect((await call("evaluate", "{oops")).status).toBe(400);
  });

  it("limits each visitor and counts every model", async () => {
    vi.stubEnv("EVALUATE_CALLS_PER_HOUR", "5");
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const response = await call("evaluate", evaluation, { ip: "7.7.7.7" });
      statuses.push(response.status);
      await response.text();
    }
    // Two models per request: 2 + 2 fit in 5, the third request does not.
    expect(statuses).toEqual([200, 200, 429]);
    const other = await call("evaluate", evaluation, { ip: "6.6.6.6" });
    expect(other.status).toBe(200);
  });

  it("can be switched off", async () => {
    vi.stubEnv("EVALUATE_CALLS_PER_HOUR", "0");
    expect((await call("evaluate", evaluation)).status).toBe(403);
  });
});

describe("POST /api/stress-test", () => {
  it("is on locally and off on a hosted deployment unless asked", () => {
    expect(stressApiEnabled({})).toBe(true);
    expect(stressApiEnabled({ VERCEL: "1" })).toBe(false);
    expect(stressApiEnabled({ VERCEL: "1", STRESS_TEST_API: "on" })).toBe(true);
    expect(stressApiEnabled({ STRESS_TEST_API: "off" })).toBe(false);
  });

  it("still gives an estimate when switched off, but will not run", async () => {
    vi.stubEnv("STRESS_TEST_API", "off");
    const estimate = await call("stress-test", stress(2), {
      query: "?estimate=1",
    });
    expect(estimate.status).toBe(200);
    expect((await estimate.json()).calls).toBe(2 * 9 * 2 * 2);
    const run = await call("stress-test", stress(2));
    expect(run.status).toBe(403);
  });

  it("refuses judges this server does not offer", async () => {
    const body = stress(1);
    body.config.judges = ["gemini-0.1-imaginary"];
    expect((await call("stress-test", body)).status).toBe(400);
  });

  it("refuses a run larger than the hourly budget", async () => {
    // 50 items x 9 variants x 2 judges x 5 runs = 4500 calls, over 1200.
    const response = await call("stress-test", stress(50, 5));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBeTruthy();
  });
});
