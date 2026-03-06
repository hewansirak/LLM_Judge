import { AppError } from "@/errors";
import { listByokModels } from "@/lib/fool/judge";
import { modelListRequestSchema } from "@/lib/fool/schema";
import { clientAddress, RateLimiter } from "@/lib/rate-limit";
import { readJsonBody } from "@/lib/request-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const lookups = new RateLimiter(30, 60 * 60 * 1000);
const noStore = { "Cache-Control": "no-store" };

/** List the models a visitor's own key can use. The key is not kept. */
export async function POST(request: Request) {
  const json = await readJsonBody(request, 4 * 1024);
  if (!json.ok) return json.response;
  const body = modelListRequestSchema.safeParse(json.value);
  if (!body.success) {
    return Response.json(
      { error: "Choose a provider and paste a key." },
      { status: 400, headers: noStore }
    );
  }
  if (!lookups.take(clientAddress(request)).ok) {
    return Response.json(
      { error: "Too many model list requests. Type the model ID instead." },
      { status: 429, headers: noStore }
    );
  }
  try {
    const models = await listByokModels(
      body.data.provider,
      body.data.apiKey,
      request.signal
    );
    return Response.json({ models }, { headers: noStore });
  } catch (error) {
    const message =
      error instanceof AppError
        ? error.message
        : "Could not list models. Type the model ID instead.";
    return Response.json({ error: message }, { status: 502, headers: noStore });
  }
}
