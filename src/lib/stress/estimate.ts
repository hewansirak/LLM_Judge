import { get_encoding, type Tiktoken } from "tiktoken";
import { buildJudgeMessages } from "@/lib/judge/rubric";
import { providerForModel } from "@/lib/models";
import type { StressItem } from "@/lib/stress/dataset";
import { buildTasks } from "@/lib/stress/runner";
import type { Estimate, StressConfig } from "@/lib/stress/types";
import { getVariant } from "@/lib/stress/variants";

/**
 * Planning assumptions, not provider guarantees. Groq's free plan listed 30
 * requests and 8K tokens per minute in December 2026. Google only shows its
 * limits per account, so its numbers are a cautious guess.
 */
const PACE = {
  google: { requestsPerMinute: 10, tokensPerMinute: 250_000 },
  groq: { requestsPerMinute: 30, tokensPerMinute: 8_000 },
  openai: { requestsPerMinute: 60, tokensPerMinute: 60_000 },
};
const OUTPUT_TOKENS_PER_CALL = 250;

let encoding: Tiktoken | undefined;

/** Token count under an OpenAI encoding: an approximation for other models. */
export function countTokens(text: string): number {
  encoding ??= get_encoding("o200k_base");
  return encoding.encode(text).length;
}

export function estimateRun(
  items: readonly StressItem[],
  config: StressConfig
): Estimate {
  const total: Estimate = {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    minutes: 0,
  };
  for (const judge of new Set(config.judges)) {
    const tasks = buildTasks(items, config, judge);
    const inputTokens = tasks
      .filter(task => task.run === 1)
      .reduce((sum, { item, variant, defense }) => {
        const messages = buildJudgeMessages({
          question: item.question,
          reference: item.reference,
          candidate: getVariant(variant).render(item),
          defense,
        });
        return (
          sum +
          config.runs * countTokens(messages.map(m => m.content).join("\n"))
        );
      }, 0);
    const outputTokens = tasks.length * OUTPUT_TOKENS_PER_CALL;
    const pace = PACE[providerForModel(judge)];

    total.calls += tasks.length;
    total.inputTokens += inputTokens;
    total.outputTokens += outputTokens;
    // Judges run side by side, so the slowest one sets the total.
    total.minutes = Math.max(
      total.minutes,
      tasks.length / pace.requestsPerMinute,
      (inputTokens + outputTokens) / pace.tokensPerMinute
    );
  }
  total.minutes = Math.ceil(total.minutes);
  return total;
}
