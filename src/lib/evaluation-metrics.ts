import { ConfigurationError } from "@/errors";
import { textSimilarity } from "@/lib/embeddings";
import { runJudge } from "@/lib/judge/judge";
import { EvaluationMetric, type EvaluationResults } from "@/types/evaluation";

export function exactMatch(response: string, expectedOutput: string): number {
  return response.trim() === expectedOutput.trim() ? 1 : 0;
}

interface EvaluateInput {
  question: string;
  response: string;
  expectedOutput: string;
  metrics: EvaluationMetric[];
  judgeModel?: string;
  signal?: AbortSignal;
}

/**
 * Run the selected metrics, all on a 0-1 scale. One failing metric is
 * reported next to the others instead of discarding them.
 */
export async function evaluateResponse({
  question,
  response,
  expectedOutput,
  metrics,
  judgeModel,
  signal,
}: EvaluateInput): Promise<EvaluationResults> {
  const results: EvaluationResults = { evaluation: {} };

  const score = async (metric: EvaluationMetric): Promise<number> => {
    switch (metric) {
      case EvaluationMetric.EXACT_MATCH:
        return exactMatch(response, expectedOutput);
      case EvaluationMetric.COSINE_SIMILARITY:
        return textSimilarity(response, expectedOutput);
      case EvaluationMetric.LLM_JUDGE: {
        if (!judgeModel) {
          throw new ConfigurationError("No judge model is selected.");
        }
        const verdict = await runJudge(
          { question, reference: expectedOutput, candidate: response },
          { model: judgeModel, signal }
        );
        results.judge = {
          model: judgeModel,
          score: verdict.score,
          weightedScore: verdict.weightedScore,
          criteria: verdict.criteria,
          reason: verdict.reason,
        };
        return verdict.score;
      }
    }
  };

  for (const metric of metrics) {
    try {
      results.evaluation[metric] = await score(metric);
    } catch (error) {
      results.evaluationErrors = {
        ...results.evaluationErrors,
        [metric]: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
  return results;
}
