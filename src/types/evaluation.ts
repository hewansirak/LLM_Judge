import type { JudgeVerdict } from "@/lib/judge/parse";

export interface StreamingMetrics {
  timeToFirstToken: number;
  tokensPerSecond: number;
  totalResponseTime: number;
  totalTokens: number;
}

export enum EvaluationMetric {
  EXACT_MATCH = "EXACT_MATCH",
  COSINE_SIMILARITY = "COSINE_SIMILARITY",
  LLM_JUDGE = "LLM_JUDGE",
}

/** Every metric is on a 0-1 scale. A failed metric has an error instead. */
export interface EvaluationResults {
  evaluation: { [key in EvaluationMetric]?: number };
  evaluationErrors?: { [key in EvaluationMetric]?: string };
  judge?: JudgeVerdict & { model: string };
}

export interface TimingInfo {
  startTime: number;
  endTime: number;
  duration: number;
  streaming?: StreamingMetrics;
}

export type ResponseMetricsData = TimingInfo & Partial<EvaluationResults>;

export interface EvaluationRequest {
  systemPrompt: string;
  userMessage: string;
  expectedOutput: string;
  selectedModels: string[];
  selectedMetrics: EvaluationMetric[];
  judgeModel?: string;
}

export interface Response {
  model: string;
  response: string;
  error?: string;
  metrics?: ResponseMetricsData;
}

export interface ResponseListProps {
  responses: Response[];
  isStreaming?: boolean;
}

export interface StreamUpdate {
  model: string;
  response: string;
  delta?: string;
  error?: string;
  metrics?: ResponseMetricsData;
}

export class EvaluationError extends Error {
  constructor(
    message: string,
    public readonly model?: string
  ) {
    super(message);
    this.name = "EvaluationError";
  }
}
