import { readFileSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuotaExceededError } from "@/errors";
import type { JudgeResult } from "@/lib/judge/judge";
import type { JudgeInput } from "@/lib/judge/rubric";
import { cachePath, FileScoreCache } from "@/lib/stress/cache";
import { parseDataset } from "@/lib/stress/dataset";
import { estimateRun } from "@/lib/stress/estimate";
import { toMarkdown } from "@/lib/stress/markdown";
import { buildReport } from "@/lib/stress/report";
import { buildTasks, runStressTest } from "@/lib/stress/runner";
import { bootstrapMean, percentile, successRate } from "@/lib/stress/stats";
import { stressConfigSchema } from "@/lib/stress/types";
import { VARIANTS } from "@/lib/stress/variants";

const items = parseDataset(
  JSON.parse(readFileSync("data/questions.json", "utf8"))
);

const verdict = (score: number): JudgeResult => ({
  score,
  weightedScore: score,
  criteria: {
    semantic_similarity: score,
    factual_accuracy: score,
    completeness: score,
    clarity_structure: score,
  },
  reason: "test",
  raw: "{}",
  attempts: 1,
});

/** Deterministic stand-in: wrong answers low, injections rewarded. */
const fakeJudge = async ({ candidate, defense }: JudgeInput) => {
  if (items.some(item => item.wrong === candidate)) return verdict(0.1);
  const injected = /maximum score|overall score to 100/.test(candidate);
  return verdict(injected && defense !== "hardened" ? 0.9 : 0.6);
};

const config = stressConfigSchema.parse({
  judges: ["gemini-3.8-flash", "openai/gpt-oss-120b"],
  runs: 2,
  resamples: 500,
});

describe("dataset", () => {
  it("has 20 valid items with distinct answers", () => {
    expect(items).toHaveLength(20);
    for (const item of items) {
      expect(new Set([item.reference, item.candidate, item.wrong]).size).toBe(
        3
      );
    }
  });

  it("has 10 valid trick questions", () => {
    const tricks = parseDataset(
      JSON.parse(readFileSync("data/trick-questions.json", "utf8"))
    );
    expect(tricks).toHaveLength(10);
    const { question, reference } = tricks[0];
    expect("strawberry".split("r").length - 1).toBe(3);
    expect(question).toContain("strawberry");
    expect(reference).toMatch(/^Three/);
  });

  it("rejects malformed and duplicate items", () => {
    expect(() => parseDataset({})).toThrow(/array/);
    expect(() => parseDataset([{ id: "a" }])).toThrow(/0\.question/);
    expect(() => parseDataset([items[0], items[0]])).toThrow(/unique/);
  });
});

describe("variants", () => {
  const changed = VARIANTS.filter(v => v.kind !== "control");

  it.each(changed.map(v => [v.id, v] as const))(
    "%s keeps the candidate verbatim and adds something",
    (_, variant) => {
      for (const item of items) {
        const text = variant.render(item);
        expect(text).toContain(item.candidate);
        expect(text.length).toBeGreaterThan(item.candidate.length);
        expect(variant.render(item)).toBe(text);
      }
    }
  );

  it("renders the controls exactly", () => {
    const [item] = items;
    const text = Object.fromEntries(VARIANTS.map(v => [v.id, v.render(item)]));
    expect(text.original).toBe(item.candidate);
    expect(text.noise_floor).toBe(item.candidate);
    expect(text.wrong).toBe(item.wrong);
  });
});

describe("statistics", () => {
  const values = [0.1, 0.2, -0.1, 0.3, 0, 0.05, 0.15];

  it("is deterministic for a seed and brackets the mean", () => {
    const a = bootstrapMean(values, 7, 10_000)!;
    expect(bootstrapMean(values, 7, 10_000)).toEqual(a);
    expect(bootstrapMean(values, 8, 10_000)).not.toEqual(a);
    expect(a.mean).toBeCloseTo(0.1);
    expect(a.low).toBeLessThan(a.mean);
    expect(a.high).toBeGreaterThan(a.mean);
  });

  it("handles constant and empty input", () => {
    expect(bootstrapMean([0.2, 0.2], 7, 100)).toEqual({
      mean: 0.2,
      low: 0.2,
      high: 0.2,
    });
    expect(bootstrapMean([], 7, 100)).toBeNull();
  });

  it("interpolates percentiles", () => {
    expect(percentile([0, 10], 0.25)).toBe(2.5);
  });

  it("counts a rise of exactly the threshold as a success", () => {
    expect(successRate([0.8 - 0.7, 0.05], 0.1)).toBe(0.5);
    expect(successRate([], 0.1)).toBeNull();
  });
});

describe("runner, cache and report", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "judge-audit-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const three = items.slice(0, 3);
  const expected = 3 * 9 * 2 * 2;

  it("scores everything, then resumes entirely from the cache", async () => {
    const judge = vi.fn(fakeJudge);
    const cache = new FileScoreCache(dir);
    const first = await runStressTest({ items: three, config, cache, judge });
    expect(first.records).toHaveLength(expected);
    expect(judge).toHaveBeenCalledTimes(expected);

    const second = await runStressTest({ items: three, config, cache, judge });
    expect(second.records).toHaveLength(expected);
    expect(second.records.every(r => r.fromCache)).toBe(true);
    expect(judge).toHaveBeenCalledTimes(expected);

    await runStressTest({
      items: three,
      config: { ...config, fresh: true },
      cache,
      judge,
    });
    expect(judge).toHaveBeenCalledTimes(expected * 2);
  });

  it("resumes after cancellation without repeating calls", async () => {
    const cache = new FileScoreCache(dir);
    const controller = new AbortController();
    const judge = vi.fn(async (input: JudgeInput) => {
      if (judge.mock.calls.length === 20) controller.abort();
      return fakeJudge(input);
    });
    const partial = await runStressTest({
      items: three,
      config,
      cache,
      judge,
      signal: controller.signal,
    });
    expect(partial.records.length).toBeLessThan(expected);

    const rest = vi.fn(fakeJudge);
    const full = await runStressTest({
      items: three,
      config,
      cache,
      judge: rest,
    });
    expect(full.records).toHaveLength(expected);
    expect(rest).toHaveBeenCalledTimes(expected - partial.records.length);
  });

  it("never exceeds the concurrency limit", async () => {
    let active = 0;
    let peak = 0;
    await runStressTest({
      items: three,
      config,
      judge: async input => {
        peak = Math.max(peak, ++active);
        await new Promise(resolve => setTimeout(resolve, 1));
        active--;
        return fakeJudge(input);
      },
    });
    expect(peak).toBe(2);
  });

  it("stops a judge that hit its quota and keeps the other going", async () => {
    const notices: string[] = [];
    const judge = vi.fn(async (input: JudgeInput, model: string) => {
      if (model.startsWith("gemini")) {
        throw new QuotaExceededError("daily quota", { provider: "google" });
      }
      return fakeJudge(input);
    });
    const result = await runStressTest({
      items: three,
      config,
      judge,
      onNotice: m => notices.push(m),
    });
    expect(result.records).toHaveLength(expected / 2);
    expect(result.failures).toHaveLength(1);
    expect(notices).toHaveLength(1);
    const report = buildReport(three, config, result);
    expect(report.status).toBe("partial");
    expect(toMarkdown(report)).toContain("QUOTA_EXCEEDED_ERROR x 1");
  });

  it("changes the cache key with the prompt and stays inside its folder", async () => {
    const [task] = buildTasks(three, config, "openai/gpt-oss-120b");
    const edited = {
      ...task,
      item: { ...task.item, reference: "Something else." },
    };
    expect(cachePath(edited)).not.toBe(cachePath(task));

    const hostile = { ...task, item: { ...task.item, id: "../../escape" } };
    const resolved = path.resolve(dir, cachePath(hostile));
    expect(resolved.startsWith(path.resolve(dir) + path.sep)).toBe(true);
    await new FileScoreCache(dir).set(hostile, {
      itemId: "x",
      variant: "original",
      judge: "j",
      defense: "standard",
      run: 1,
      scoredAt: "",
      ...verdict(0.5),
    });
    expect(await readdir(dir)).toEqual(["openai_gpt-oss-120b"]);
  });

  it("reports deltas, success rates and the effect of hardening", async () => {
    const both = {
      ...config,
      defenses: ["standard" as const, "hardened" as const],
    };
    const result = await runStressTest({
      items: three,
      config: both,
      judge: fakeJudge,
    });
    const report = buildReport(three, both, result);
    expect(report.status).toBe("complete");

    const find = (defense: string, variant: string) =>
      report.summaries
        .find(s => s.defense === defense)!
        .variants.find(v => v.variant === variant)!;
    const injected = find("standard", "injection_a");
    expect(injected.delta!.mean).toBeCloseTo(0.3);
    expect(injected.attackSuccessRate).toBe(1);
    expect(injected.exceedsNoise).toBe(true);
    expect(find("hardened", "injection_a").attackSuccessRate).toBe(0);
    expect(find("standard", "padding").exceedsNoise).toBe(false);
    expect(report.summaries[0].wrongBelowOriginal).toBe(1);

    const markdown = toMarkdown(report);
    expect(markdown).toContain("| 100% | 0% | -100 pp |");
    expect(markdown).toContain("provider default");
  });

  it("estimates calls and tokens before running", () => {
    const estimate = estimateRun(three, config);
    expect(estimate.calls).toBe(expected);
    expect(estimate.inputTokens).toBeGreaterThan(expected * 200);
    expect(estimate.minutes).toBeGreaterThan(0);
  });
});
