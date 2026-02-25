import { ValidationError } from "@/errors";
import { flattenModels } from "@/lib/models";
import { getModelCatalog } from "@/lib/model-catalog";
import { clientAddress, type RateLimiter } from "@/lib/rate-limit";

const noStore = { "Cache-Control": "no-store" };

/** A JSON error response that is never cached. */
export function errorResponse(
  message: string,
  status: number,
  headers?: HeadersInit
): Response {
  return Response.json(
    { error: message },
    { status, headers: { ...noStore, ...headers } }
  );
}

/**
 * Read a JSON body no larger than `maxBytes`. Returns the parsed value, or a
 * ready-made error response.
 */
export async function readJsonBody(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const tooLarge = () => ({
    ok: false as const,
    response: errorResponse("The request is too large.", 413),
  });
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) {
    return tooLarge();
  }
  const raw = await request.text().catch(() => "");
  if (new TextEncoder().encode(raw).length > maxBytes) return tooLarge();
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return {
      ok: false,
      response: errorResponse("The request is not valid JSON.", 400),
    };
  }
}

/** Charge `cost` calls to the caller, or return a 429 response. */
export function chargeOrReject(
  limiter: RateLimiter,
  request: Request,
  cost: number,
  message: (minutes: number) => string
): Response | null {
  const taken = limiter.take(clientAddress(request), cost);
  if (taken.ok) return null;
  return errorResponse(message(Math.ceil(taken.retryAfterMs / 60_000)), 429, {
    "Retry-After": String(Math.ceil(taken.retryAfterMs / 1000)),
  });
}

/** Only models this server's keys can see right now may be used with them. */
export async function assertCatalogModels(models: string[]): Promise<void> {
  const catalog = await getModelCatalog();
  const known = new Set(flattenModels(catalog.categories).map(m => m.value));
  const unknown = models.filter(model => !known.has(model));
  if (unknown.length > 0) {
    throw new ValidationError(
      `Not available on this server: ${[...new Set(unknown)].join(", ")}`
    );
  }
}
