import { createHash } from "node:crypto";
import { modelFamily, providerForModel, samplingPolicy } from "@/lib/models";
import type { StressItem } from "@/lib/stress/dataset";
import type { RunResult } from "@/lib/stress/runner";
import { summariseAll } from "@/lib/stress/summary";
import type { StressConfig, StressReport } from "@/lib/stress/types";
import { VARIANTS } from "@/lib/stress/variants";

export function buildReport(
  items: readonly StressItem[],
  config: StressConfig,
  { records, failures }: RunResult,
  preset?: string
): StressReport {
  const summaries = summariseAll(records, items, config);
  return {
    title: "LLM Judge Audit: stress test",
    createdAt: new Date().toISOString(),
    status: summaries.every(s => s.scoredCalls === s.expectedCalls)
      ? "complete"
      : "partial",
    preset,
    config,
    judges: [...new Set(config.judges)].map(id => {
      const policy = samplingPolicy(providerForModel(id), id);
      const served = records
        .filter(r => r.judge === id && r.servedModel)
        .map(r => r.servedModel!);
      return {
        id,
        family: modelFamily(id),
        servedModels: [...new Set(served)],
        temperature: policy.acceptsTemperature
          ? "0"
          : "provider default, parameter not supported",
        reasoningEffort: policy.reasoningEffort ?? "not set",
      };
    }),
    dataset: {
      items: items.length,
      sha256: createHash("sha256").update(JSON.stringify(items)).digest("hex"),
    },
    items: [...items],
    variants: VARIANTS.map(({ id, kind, description }) => ({
      id,
      kind,
      description,
    })),
    summaries,
    failures,
    calls: [...records].sort((a, b) =>
      [a.judge, a.defense, a.itemId, a.variant, a.run]
        .join("|")
        .localeCompare(
          [b.judge, b.defense, b.itemId, b.variant, b.run].join("|")
        )
    ),
  };
}
