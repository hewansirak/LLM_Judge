import type { Provider } from "@/config/env";

export interface LLMModel {
  value: string;
  label: string;
}

export interface ModelCategory {
  category: string;
  provider: Provider;
  models: LLMModel[];
}

export interface ModelCatalog {
  categories: ModelCategory[];
  /** Provider problems worth showing. Never contains key material. */
  warnings: string[];
  embeddingModel: string | null;
  fetchedAt: string;
}

/** Which provider serves a model ID. Groq hosts every open-weight family. */
export function providerForModel(modelId: string): Provider {
  if (/^gemini-/.test(modelId)) return "google";
  if (/^gpt-\d/.test(modelId)) return "openai";
  if (/^(llama-|meta-llama\/|openai\/gpt-oss|qwen\/)/.test(modelId)) {
    return "groq";
  }
  throw new Error(`Unsupported model: ${modelId}`);
}

/** Broad model family, used to check that two judges are not siblings. */
export function modelFamily(modelId: string): string {
  if (modelId.startsWith("gemini-")) return "Gemini";
  if (/llama/.test(modelId)) return "Llama";
  if (modelId.startsWith("qwen/")) return "Qwen";
  if (/gpt-oss/.test(modelId)) return "GPT-OSS";
  return "GPT";
}

function geminiVersion(modelId: string): number {
  return Number(modelId.match(/^gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);
}

export interface SamplingPolicy {
  acceptsTemperature: boolean;
  reasoningEffort?: string;
}

/**
 * Per-family request parameters. Gemini 3.5 and later ignore or reject
 * temperature, so it is omitted there. Reasoning is kept as low as each
 * family allows, to stay inside free-tier token limits.
 */
export function samplingPolicy(
  provider: Provider,
  modelId: string
): SamplingPolicy {
  if (provider === "google") {
    const version = geminiVersion(modelId);
    return {
      acceptsTemperature: version < 3.5,
      reasoningEffort: version >= 2.5 ? "low" : undefined,
    };
  }
  if (modelId.startsWith("openai/gpt-oss")) {
    return { acceptsTemperature: true, reasoningEffort: "low" };
  }
  if (modelId.startsWith("qwen/")) {
    return { acceptsTemperature: true, reasoningEffort: "none" };
  }
  return { acceptsTemperature: true };
}

/** Stable Gemini flash-class models: flash before flash-lite, newest first. */
export function rankGeminiModels(ids: string[]): string[] {
  return ids
    .filter(id => /^gemini-\d+(\.\d+)?-flash(-lite)?$/.test(id))
    .sort(
      (a, b) =>
        Number(a.endsWith("-lite")) - Number(b.endsWith("-lite")) ||
        geminiVersion(b) - geminiVersion(a)
    );
}

const GROQ_PREFERENCE = [
  /^(llama-|meta-llama\/llama-).*70b/,
  /^meta-llama\/llama-\d/,
  /^llama-\d/,
  /^openai\/gpt-oss-120b$/,
  /^qwen\/qwen/,
  /^openai\/gpt-oss-20b$/,
];

/** Groq chat models: Llama first, then the other open-weight families. */
export function rankGroqModels(ids: string[]): string[] {
  const rank = (id: string) => GROQ_PREFERENCE.findIndex(re => re.test(id));
  return ids
    .filter(id => rank(id) >= 0 && !id.includes("guard"))
    .sort((a, b) => rank(a) - rank(b) || b.localeCompare(a));
}

/** General-purpose Google embedding model, preferring the newest stable one. */
export function pickEmbeddingModel(ids: string[]): string | null {
  const version = (id: string) =>
    Number(id.match(/^gemini-embedding-(\d+)$/)?.[1] ?? -1);
  const stable = ids
    .filter(id => version(id) >= 0)
    .sort((a, b) => version(b) - version(a));
  return stable[0] ?? ids.find(id => id.includes("embedding")) ?? null;
}

export function flattenModels(categories: ModelCategory[]): LLMModel[] {
  return categories.flatMap(category => category.models);
}

/** Top-ranked model per free provider, so a comparison spans two families. */
export function defaultModels(categories: ModelCategory[]): string[] {
  return categories
    .filter(category => category.provider !== "openai")
    .flatMap(category => category.models.slice(0, 1).map(m => m.value));
}
