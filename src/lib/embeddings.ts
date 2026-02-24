import { getApiKey } from "@/config/env";
import { ConfigurationError, ProviderError } from "@/errors";
import { getModelCatalog } from "@/lib/model-catalog";
import { providerFetch } from "@/lib/providers/client";
import { retry, withTimeout } from "@/utils/async";

async function embed(model: string, text: string): Promise<number[]> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent`;
  const data = await retry(() =>
    withTimeout(
      async signal => {
        const response = await providerFetch("google", url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": getApiKey("google"),
          },
          body: JSON.stringify({
            model: `models/${model}`,
            content: { parts: [{ text }] },
          }),
          signal,
        });
        return response.json();
      },
      30_000,
      "Embedding request timed out"
    )
  );
  const values = data.embedding?.values;
  if (!Array.isArray(values)) {
    throw new ProviderError("Embedding response had no values", {
      provider: "google",
    });
  }
  return values;
}

export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  return magA && magB ? dot / Math.sqrt(magA * magB) : 0;
}

/** Cosine similarity of two texts, clamped to 0-1 like the other metrics. */
export async function textSimilarity(a: string, b: string): Promise<number> {
  const { embeddingModel } = await getModelCatalog();
  if (!embeddingModel) {
    throw new ConfigurationError(
      "Cosine similarity is off: no Google embedding model is available."
    );
  }
  const [left, right] = await Promise.all([
    embed(embeddingModel, a),
    embed(embeddingModel, b),
  ]);
  return Math.min(1, Math.max(0, cosine(left, right)));
}
