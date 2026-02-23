import { z } from "zod";
import { ConfigurationError } from "@/errors";

export type Provider = "google" | "groq" | "openai";

export const PROVIDER_KEYS: Record<Provider, string> = {
  google: "GOOGLE_API_KEY",
  groq: "GROQ_API_KEY",
  openai: "OPENAI_API_KEY",
};

const keySchema = z.string().trim().min(1);

export function hasApiKey(provider: Provider): boolean {
  return keySchema.safeParse(process.env[PROVIDER_KEYS[provider]]).success;
}

/** Read a key at the moment it is needed, so unused providers need no key. */
export function getApiKey(provider: Provider): string {
  const name = PROVIDER_KEYS[provider];
  const parsed = keySchema.safeParse(process.env[name]);
  if (!parsed.success) {
    throw new ConfigurationError(
      `${name} is not set. Add it to .env.local to use ${provider} models.`
    );
  }
  return parsed.data;
}

/** Strip configured keys and key-shaped strings from text. */
export function redactSecrets(text: string): string {
  let result = text;
  for (const name of Object.values(PROVIDER_KEYS)) {
    const value = process.env[name]?.trim();
    if (value) result = result.split(value).join("[redacted]");
  }
  return result.replace(
    /(AIza[\w-]{10,}|AQ\.[\w-]{10,}|gsk_\w{8,}|\bsk-[\w-]{8,})/g,
    "[redacted]"
  );
}
