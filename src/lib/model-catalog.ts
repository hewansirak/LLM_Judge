import { getApiKey, hasApiKey, type Provider } from "@/config/env";
import {
  type ModelCatalog,
  type ModelCategory,
  pickEmbeddingModel,
  rankGeminiModels,
  rankGroqModels,
} from "@/lib/models";
import { providerFetch } from "@/lib/providers/client";
import { retry, withTimeout } from "@/utils/async";

const CACHE_MS = 10 * 60 * 1000;

const LIST_URLS: Record<Provider, string> = {
  google:
    "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
  groq: "https://api.groq.com/openai/v1/models",
  openai: "https://api.openai.com/v1/models",
};

let cached: { at: number; catalog: ModelCatalog } | undefined;

async function fetchModelList(provider: Provider) {
  const key = getApiKey(provider);
  const headers: Record<string, string> =
    provider === "google"
      ? { "x-goog-api-key": key }
      : { Authorization: `Bearer ${key}` };
  return retry(
    () =>
      withTimeout(
        async signal => {
          const response = await providerFetch(provider, LIST_URLS[provider], {
            headers,
            signal,
          });
          return response.json();
        },
        20_000,
        `${provider} model list timed out`
      ),
    { maxAttempts: 3, maxRetryAfterMs: 10_000 }
  );
}

interface GoogleModel {
  name: string;
  supportedGenerationMethods?: string[];
}

async function listGoogle() {
  const data = await fetchModelList("google");
  const models = (data.models ?? []) as GoogleModel[];
  const supporting = (method: string) =>
    models
      .filter(m => m.supportedGenerationMethods?.includes(method))
      .map(m => m.name.replace(/^models\//, ""));
  return {
    chat: rankGeminiModels(supporting("generateContent")),
    embedding: pickEmbeddingModel(supporting("embedContent")),
  };
}

async function listIds(provider: "groq" | "openai"): Promise<string[]> {
  const data = await fetchModelList(provider);
  return ((data.data ?? []) as { id: string; active?: boolean }[])
    .filter(m => m.active !== false)
    .map(m => m.id);
}

function toCategory(
  category: string,
  provider: Provider,
  ids: string[]
): ModelCategory {
  return {
    category,
    provider,
    models: ids.map(id => ({ value: id, label: id })),
  };
}

/** Ask each configured provider which models this key can see right now. */
export async function getModelCatalog(refresh = false): Promise<ModelCatalog> {
  if (!refresh && cached && Date.now() - cached.at < CACHE_MS) {
    return cached.catalog;
  }

  const warnings: string[] = [];
  const categories: ModelCategory[] = [];
  let embeddingModel: string | null = null;

  const load = async (provider: Provider, fn: () => Promise<void>) => {
    if (!hasApiKey(provider)) {
      if (provider !== "openai") {
        warnings.push(
          `No ${provider} API key is configured, so its models are hidden.`
        );
      }
      return;
    }
    try {
      await fn();
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown error";
      warnings.push(`Could not list ${provider} models: ${reason}`);
    }
  };

  await load("google", async () => {
    const google = await listGoogle();
    embeddingModel = google.embedding;
    categories.push(toCategory("Google", "google", google.chat));
  });
  await load("groq", async () => {
    const ids = rankGroqModels(await listIds("groq"));
    categories.push(toCategory("Open-weight via Groq", "groq", ids));
    if (!ids.some(id => id.includes("llama"))) {
      warnings.push(
        "Groq lists no Llama chat model for this key. Its other open-weight models are offered instead."
      );
    }
  });
  await load("openai", async () => {
    const ids = (await listIds("openai"))
      .filter(id => /^gpt-\d[\w.]*(-mini|-nano)?$/.test(id))
      .sort()
      .reverse()
      .slice(0, 6);
    categories.push(toCategory("OpenAI", "openai", ids));
  });

  const catalog: ModelCatalog = {
    categories: categories.filter(c => c.models.length > 0),
    warnings,
    embeddingModel,
    fetchedAt: new Date().toISOString(),
  };
  if (catalog.categories.length > 0) cached = { at: Date.now(), catalog };
  return catalog;
}
