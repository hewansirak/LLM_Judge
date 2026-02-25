import { type Response, type StreamUpdate } from "@/types/evaluation";

/** Fold one server event into the per-model cards, errors included. */
export function applyStreamUpdate(
  responses: Response[],
  payload: string
): Response[] {
  const update: StreamUpdate = JSON.parse(payload);
  return responses.map(item =>
    item.model === update.model
      ? {
          ...item,
          response: update.response || item.response,
          error: update.error ?? item.error,
          metrics: update.metrics ?? item.metrics,
        }
      : item
  );
}
