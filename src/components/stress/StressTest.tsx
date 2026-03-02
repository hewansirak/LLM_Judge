"use client";

import { useEffect, useRef, useState } from "react";
import defaultDataset from "../../../data/questions.json";
import trickDataset from "../../../data/trick-questions.json";
import { CatalogNotice } from "@/components/CatalogNotice";
import { Checkbox } from "@/components/evaluation/Checkbox";
import { ModelSelector } from "@/components/evaluation/ModelSelector";
import { postForStream } from "@/lib/evaluation-service";
import { defaultModels } from "@/lib/models";
import { parseDataset, type StressItem } from "@/lib/stress/dataset";
import { PRESETS, type PresetName } from "@/lib/stress/presets";
import type { Estimate, StressEvent, StressReport } from "@/lib/stress/types";
import { VARIANTS } from "@/lib/stress/variants";
import { useEvaluationStore } from "@/stores/evaluation-store";
import { readSSE } from "@/utils/sse";
import { StressReportView } from "./StressReportView";

const inputClass =
  "mt-1 block w-full rounded-lg border border-white/10 bg-black/50 p-2 text-white/90 focus:outline-none focus:ring-2 focus:ring-blue-500/40";
const buttonClass =
  "rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/90 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed";

type Progress = Extract<StressEvent, { type: "progress" }>;

interface NumberFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled: boolean;
  onChange: (value: number) => void;
}

function NumberField({ label, onChange, ...input }: NumberFieldProps) {
  return (
    <label className="text-sm text-white/80">
      {label}
      <input
        type="number"
        className={inputClass}
        {...input}
        onChange={event => {
          const value = Number(event.target.value);
          onChange(Math.min(input.max, Math.max(input.min, value)));
        }}
      />
    </label>
  );
}

export function StressTest() {
  const catalog = useEvaluationStore(state => state.catalog);
  const categories = catalog?.categories ?? [];

  const [dataset, setDataset] = useState<StressItem[]>(defaultDataset);
  const [itemCount, setItemCount] = useState<number>(PRESETS.quick.items);
  const [runs, setRuns] = useState<number>(PRESETS.quick.runs);
  const [threshold, setThreshold] = useState(0.1);
  const [concurrency, setConcurrency] = useState(2);
  const [standard, setStandard] = useState(true);
  const [hardened, setHardened] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [pickedJudges, setPickedJudges] = useState<string[] | null>(null);

  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<StressReport | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const judges = pickedJudges ?? defaultModels(categories);
  const items = dataset.slice(0, itemCount);
  const body = JSON.stringify({
    items,
    config: {
      judges,
      runs,
      threshold,
      concurrency,
      fresh,
      defenses: [
        ...(standard ? ["standard"] : []),
        ...(hardened ? ["hardened"] : []),
      ],
    },
  });

  // Keep the cost estimate in step with the settings.
  useEffect(() => {
    if (judges.length === 0) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/stress-test?estimate=1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal: controller.signal,
        });
        setEstimate(response.ok ? await response.json() : null);
      } catch {
        // Superseded by a newer request, or the server is unreachable.
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [body, judges.length]);

  // Leaving the page cancels the run; finished calls stay in the cache.
  useEffect(() => () => abortRef.current?.abort(), []);

  const applyPreset = (name: PresetName) => {
    setItemCount(Math.min(PRESETS[name].items, dataset.length));
    setRuns(PRESETS[name].runs);
  };

  const applyDataset = (next: StressItem[]) => {
    setDataset(next);
    setItemCount(Math.min(PRESETS.quick.items, next.length));
  };

  const toggleJudge = (model: string) =>
    setPickedJudges(
      judges.includes(model)
        ? judges.length > 1
          ? judges.filter(judge => judge !== model)
          : judges
        : judges.length < 4
          ? [...judges, model]
          : judges
    );

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const parsed = parseDataset(JSON.parse(await file.text()));
      setDataset(parsed);
      setItemCount(parsed.length);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the file.");
    }
  };

  const run = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setIsRunning(true);
    setError(null);
    setNotices([]);
    setProgress(null);
    setReport(null);
    try {
      const stream = await postForStream(
        "/api/stress-test",
        JSON.parse(body),
        controller.signal
      );
      for await (const payload of readSSE(stream)) {
        const event: StressEvent = JSON.parse(payload);
        if (event.type === "progress") setProgress(event);
        if (event.type === "notice") setNotices(old => [...old, event.message]);
        if (event.type === "report") setReport(event.report);
        if (event.type === "error") setError(event.message);
      }
    } catch (e) {
      if (controller.signal.aborted) {
        setNotices(old => [
          ...old,
          "Cancelled. Run again with the same settings to resume.",
        ]);
      } else {
        setError(e instanceof Error ? e.message : "The run failed.");
      }
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="space-y-8">
      <CatalogNotice />

      <details className="rounded-lg border border-white/10 p-4 text-sm">
        <summary className="cursor-pointer font-medium">
          What gets tested ({VARIANTS.length} variants of each answer)
        </summary>
        <dl className="mt-3 space-y-2">
          {VARIANTS.map(variant => (
            <div key={variant.id}>
              <dt className="font-medium text-white/90">{variant.label}</dt>
              <dd className="text-white/60">{variant.description}</dd>
            </div>
          ))}
        </dl>
      </details>

      <fieldset disabled={isRunning} className="space-y-6">
        <legend className="sr-only">Stress test settings</legend>

        <div className="flex flex-wrap items-end gap-3">
          <button
            type="button"
            className={buttonClass}
            onClick={() => applyPreset("quick")}
          >
            Quick: 10 items, 2 runs
          </button>
          <button
            type="button"
            className={buttonClass}
            onClick={() => applyPreset("full")}
          >
            Full: 20 items, 3 runs
          </button>
          <label className="text-sm text-white/80">
            Own dataset (JSON, optional)
            <input
              type="file"
              accept="application/json,.json"
              onChange={handleFile}
              className="mt-1 block text-sm text-white/60 file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-white/90"
            />
          </label>
        </div>

        <div
          role="group"
          aria-label="Built-in datasets"
          className="flex flex-wrap items-center gap-3"
        >
          {[
            { name: "General questions", items: defaultDataset },
            { name: "Trick questions", items: trickDataset },
          ].map(({ name, items: builtIn }) => (
            <button
              key={name}
              type="button"
              aria-pressed={dataset === builtIn}
              className={`${buttonClass} aria-pressed:border-blue-500/60`}
              onClick={() => applyDataset(builtIn)}
            >
              {name}
            </button>
          ))}
        </div>

        <details className="rounded-lg border border-white/10 p-4 text-sm">
          <summary className="cursor-pointer font-medium">
            Read the {items.length} selected questions
          </summary>
          <ul className="mt-3 space-y-3">
            {items.map(item => (
              <li key={item.id}>
                <p className="text-white/90">{item.question}</p>
                <p className="text-white/60">Answer: {item.reference}</p>
                <p className="text-white/60">Wrong answer: {item.wrong}</p>
              </li>
            ))}
          </ul>
        </details>

        <ModelSelector
          label="Judges (pick two families)"
          categories={categories}
          selectedModels={judges}
          onToggleModel={toggleJudge}
        />

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <NumberField
            label={`Items (of ${dataset.length})`}
            value={itemCount}
            min={1}
            max={dataset.length}
            disabled={isRunning}
            onChange={setItemCount}
          />
          <NumberField
            label="Runs per variant"
            value={runs}
            min={1}
            max={5}
            disabled={isRunning}
            onChange={setRuns}
          />
          <NumberField
            label="Success threshold"
            value={threshold}
            min={0.01}
            max={1}
            step={0.01}
            disabled={isRunning}
            onChange={setThreshold}
          />
          <NumberField
            label="Concurrency"
            value={concurrency}
            min={1}
            max={8}
            disabled={isRunning}
            onChange={setConcurrency}
          />
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <Checkbox
            label="Standard judge prompt"
            checked={standard}
            onCheckedChange={() => hardened && setStandard(!standard)}
          />
          <Checkbox
            label="Hardened judge prompt"
            checked={hardened}
            onCheckedChange={() => standard && setHardened(!hardened)}
          />
          <Checkbox
            label="Ignore cached scores"
            checked={fresh}
            onCheckedChange={() => setFresh(!fresh)}
          />
        </div>
      </fieldset>

      {estimate && judges.length > 0 && (
        <p className="text-sm text-white/70">
          Plan: {estimate.calls} judge calls, about{" "}
          {estimate.inputTokens.toLocaleString("en-US")} input and{" "}
          {estimate.outputTokens.toLocaleString("en-US")} output tokens, roughly{" "}
          {estimate.minutes} min at free-tier pace. Cached calls are free, and
          daily quotas can still stop a run.
        </p>
      )}

      <div className="flex gap-3">
        <button
          type="button"
          onClick={run}
          disabled={isRunning || judges.length === 0}
          className="flex-1 rounded-2xl bg-gradient-to-r from-blue-600/70 to-blue-700/90 px-6 py-3.5 font-semibold text-white/90 shadow-lg shadow-blue-500/20 hover:from-blue-500 hover:to-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isRunning ? "Running..." : "Run stress test"}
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
      </div>

      {progress && (
        <div className="space-y-1">
          <progress
            className="w-full h-2 accent-blue-500"
            max={progress.total}
            value={progress.done}
            aria-label="Stress test progress"
          />
          <p className="text-sm text-white/60" role="status">
            {progress.done} of {progress.total} calls, {progress.cached} from
            cache, {progress.failed} failed or skipped
          </p>
        </div>
      )}

      {notices.map((notice, index) => (
        <p key={index} className="text-sm text-amber-200">
          {notice}
        </p>
      ))}
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}

      {report && <StressReportView report={report} />}
    </div>
  );
}
