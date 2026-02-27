"use client";

import { useRef, useState } from "react";
import {
  buildBulkRequests,
  parseBulkFile,
  toCsv,
  type BulkCase,
  type BulkResult,
} from "@/lib/bulk";
import { submitEvaluation } from "@/lib/evaluation-service";
import { applyStreamUpdate } from "@/lib/stream-state";
import { useEvaluationStore } from "@/stores/evaluation-store";
import { type EvaluationRequest, type Response } from "@/types/evaluation";
import { forEachConcurrent } from "@/utils/async";
import { downloadText } from "@/utils/download";
import { readSSE } from "@/utils/sse";

const buttonClass =
  "rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/90 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed";

async function runOne(
  request: EvaluationRequest,
  signal: AbortSignal
): Promise<BulkResult> {
  const [model] = request.selectedModels;
  let cards: Response[] = [{ model, response: "" }];
  try {
    for await (const payload of readSSE(
      await submitEvaluation(request, signal)
    )) {
      cards = applyStreamUpdate(cards, payload);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    cards = [{ ...cards[0], error: message }];
  }
  const { userMessage, expectedOutput } = request;
  return { userMessage, expectedOutput, ...cards[0] };
}

export function BulkRun() {
  const [cases, setCases] = useState<BulkCase[]>([]);
  const [results, setResults] = useState<BulkResult[]>([]);
  const [total, setTotal] = useState(0);
  const [concurrency, setConcurrency] = useState(2);
  const [error, setError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setCases(parseBulkFile(await file.text()));
      setResults([]);
      setTotal(0);
      setError(null);
    } catch (e) {
      setCases([]);
      setError(e instanceof Error ? e.message : "Could not read the file.");
    }
  };

  const run = async () => {
    const { systemPrompt, selectedModels, selectedMetrics, judgeModel } =
      useEvaluationStore.getState();
    const requests = buildBulkRequests(cases, {
      systemPrompt,
      selectedModels,
      selectedMetrics,
      judgeModel: judgeModel || undefined,
    });
    const controller = new AbortController();
    abortRef.current = controller;
    const slots: (BulkResult | undefined)[] = [];
    setResults([]);
    setTotal(requests.length);
    setIsRunning(true);
    await forEachConcurrent(requests, concurrency, async (request, index) => {
      if (controller.signal.aborted) return;
      const result = await runOne(request, controller.signal);
      if (controller.signal.aborted) return;
      slots[index] = result;
      setResults(slots.filter(slot => slot !== undefined));
    });
    setIsRunning(false);
  };

  const failed = results.filter(result => result.error).length;

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Bulk run</h2>
        <p className="text-sm text-white/60">
          Upload a JSON array of {"{userMessage, expectedOutput}"} objects. It
          uses the system prompt, models, judge and metrics chosen above.
          Results stay in this tab until you export them.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm text-white/80">
          Test cases (JSON)
          <input
            type="file"
            accept="application/json,.json"
            disabled={isRunning}
            onChange={handleFile}
            className="mt-1 block text-sm text-white/60 file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-white/90"
          />
        </label>
        <label className="text-sm text-white/80">
          Concurrency
          <input
            type="number"
            min={1}
            max={8}
            value={concurrency}
            disabled={isRunning}
            onChange={e =>
              setConcurrency(Math.min(8, Math.max(1, Number(e.target.value))))
            }
            className="mt-1 block w-24 rounded-lg border border-white/10 bg-black/50 p-2"
          />
        </label>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={buttonClass}
          disabled={cases.length === 0 || isRunning}
          onClick={run}
        >
          Run {cases.length} test cases
        </button>
        {isRunning && (
          <button
            type="button"
            className={buttonClass}
            onClick={() => abortRef.current?.abort()}
          >
            Cancel
          </button>
        )}
        <button
          type="button"
          className={buttonClass}
          disabled={results.length === 0 || isRunning}
          onClick={() =>
            downloadText(
              "bulk-results.json",
              JSON.stringify(results, null, 2),
              "application/json"
            )
          }
        >
          Export JSON
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={results.length === 0 || isRunning}
          onClick={() =>
            // The BOM makes Excel read the file as UTF-8.
            downloadText("bulk-results.csv", `﻿${toCsv(results)}`, "text/csv")
          }
        >
          Export CSV
        </button>
      </div>

      {total > 0 && (
        <div className="space-y-1">
          <progress
            className="w-full h-2 accent-blue-500"
            max={total}
            value={results.length}
            aria-label="Bulk run progress"
          />
          <p className="text-sm text-white/60" role="status">
            {results.length} of {total} finished, {failed} failed
          </p>
        </div>
      )}
    </section>
  );
}
