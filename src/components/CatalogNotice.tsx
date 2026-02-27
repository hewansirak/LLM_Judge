"use client";

import { useEffect } from "react";
import { useEvaluationStore } from "@/stores/evaluation-store";

/** Loads the model catalog and shows any provider problem in plain words. */
export function CatalogNotice() {
  const { catalog, catalogError, loadCatalog } = useEvaluationStore();

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const messages = catalogError ? [catalogError] : (catalog?.warnings ?? []);
  if (!catalog && !catalogError) {
    return (
      <p className="text-sm text-white/50">
        Checking which models are available...
      </p>
    );
  }
  if (messages.length === 0) return null;
  return (
    <ul
      role="status"
      className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-200 space-y-1"
    >
      {messages.map(message => (
        <li key={message}>{message}</li>
      ))}
    </ul>
  );
}
