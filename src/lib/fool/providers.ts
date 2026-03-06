/**
 * Providers a visitor can bring their own key for. Every one exposes an
 * OpenAI-compatible chat endpoint. The list is fixed on purpose: the server
 * only ever sends a visitor's key to one of these addresses.
 */
export const BYOK_PROVIDERS = [
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    keysUrl: "https://openrouter.ai/keys",
    note: "One key for hundreds of models from many labs.",
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    keysUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    keysUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "google",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keysUrl: "https://aistudio.google.com/apikey",
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    keysUrl: "https://console.groq.com/keys",
  },
  {
    id: "mistral",
    label: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    keysUrl: "https://console.mistral.ai/api-keys",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    keysUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "xai",
    label: "xAI",
    baseUrl: "https://api.x.ai/v1",
    keysUrl: "https://console.x.ai",
  },
] as const satisfies readonly {
  id: string;
  label: string;
  baseUrl: string;
  keysUrl: string;
  note?: string;
}[];

export type ByokProviderId = (typeof BYOK_PROVIDERS)[number]["id"];

export const BYOK_PROVIDER_IDS = BYOK_PROVIDERS.map(p => p.id) as [
  ByokProviderId,
  ...ByokProviderId[],
];

export function byokProvider(id: ByokProviderId) {
  return BYOK_PROVIDERS.find(provider => provider.id === id)!;
}
