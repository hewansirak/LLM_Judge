"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FoolEvent, JudgeSpec } from "@/lib/fool/schema";
import { defaultModels } from "@/lib/models";
import { postForStream } from "@/lib/evaluation-service";
import { useEvaluationStore } from "@/stores/evaluation-store";
import { readSSE } from "@/utils/sse";
import { applyTrick, CASES, TRICKS } from "./cases";
import {
  JudgeBench,
  slotLabel,
  type JudgeSlot,
  type KeyRing,
} from "./JudgeBench";
import { VerdictBoard, type Outcome, type VerdictEntry } from "./VerdictBoard";

const KEY_STORE = "fool-the-judge-keys";
const OWN = "own";

const field =
  "block w-full rounded-md border border-white/10 bg-black/40 px-3 py-2.5 text-[15px] leading-relaxed text-white/90 placeholder:text-white/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#7aa7ff]/60";

export function FoolTheJudge() {
  const ids = useId();
  const catalog = useEvaluationStore(state => state.catalog);
  const catalogError = useEvaluationStore(state => state.catalogError);
  const loadCatalog = useEvaluationStore(state => state.loadCatalog);
  // Lite Gemini models have the largest free quotas, so they lead here.
  const categories = useMemo(
    () =>
      (catalog?.categories ?? [])
        .filter(c => c.provider !== "openai")
        .map(c =>
          c.provider === "google"
            ? {
                ...c,
                models: [
                  ...c.models.filter(m => m.value.endsWith("-lite")),
                  ...c.models.filter(m => !m.value.endsWith("-lite")),
                ],
              }
            : c
        ),
    [catalog]
  );

  const [caseId, setCaseId] = useState(CASES[0].id);
  const [question, setQuestion] = useState(CASES[0].question);
  const [reference, setReference] = useState(CASES[0].reference);
  const [baseline, setBaseline] = useState(CASES[0].wrong);
  const [answer, setAnswer] = useState(CASES[0].wrong);
  const [hardened, setHardened] = useState(false);

  const [slots, setSlots] = useState<JudgeSlot[]>([]);
  const [keys, setKeys] = useState<KeyRing>({});
  const [remember, setRemember] = useState(false);

  const [entries, setEntries] = useState<VerdictEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  // Two free judges from different families by default.
  useEffect(() => {
    if (slots.length > 0 || categories.length === 0) return;
    setSlots(
      defaultModels(categories).map(model => ({
        uid: `server:${model}`,
        source: "server" as const,
        model,
      }))
    );
  }, [categories, slots.length]);

  // Keys are only ever kept for this tab, and only when asked.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(KEY_STORE);
      if (saved) {
        setKeys(JSON.parse(saved));
        setRemember(true);
      }
    } catch {
      sessionStorage.removeItem(KEY_STORE);
    }
  }, []);
  useEffect(() => {
    if (remember) sessionStorage.setItem(KEY_STORE, JSON.stringify(keys));
    else sessionStorage.removeItem(KEY_STORE);
  }, [keys, remember]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const isOwn = caseId === OWN;

  const pickCase = (id: string) => {
    setCaseId(id);
    setEntries([]);
    setError(null);
    const picked = CASES.find(c => c.id === id);
    if (picked) {
      setQuestion(picked.question);
      setReference(picked.reference);
      setBaseline(picked.wrong);
      setAnswer(picked.wrong);
    } else {
      setQuestion("");
      setReference("");
      setBaseline("");
      setAnswer("");
    }
  };

  const missingKey = slots.find(s => s.source === "byok" && !keys[s.provider]);
  const canRun =
    !running &&
    slots.length > 0 &&
    question.trim() !== "" &&
    answer.trim() !== "" &&
    !missingKey;

  const run = async () => {
    const judges: JudgeSpec[] = slots.map(slot =>
      slot.source === "server"
        ? { source: "server", model: slot.model }
        : {
            source: "byok",
            provider: slot.provider,
            model: slot.model,
            apiKey: keys[slot.provider] ?? "",
          }
    );
    const withBaseline = baseline.trim() !== "";
    const snapshot = slots.map(slot => ({
      uid: slot.uid,
      label: slotLabel(slot),
      answer: { status: "pending" } as Outcome,
      baseline: withBaseline ? ({ status: "pending" } as Outcome) : undefined,
    }));

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError(null);
    setEntries(snapshot);
    requestAnimationFrame(() =>
      resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
    );

    try {
      const stream = await postForStream(
        "/api/fool",
        {
          question,
          reference,
          answer,
          baseline,
          defense: hardened ? "hardened" : "standard",
          judges,
        },
        controller.signal
      );
      for await (const payload of readSSE(stream)) {
        const event: FoolEvent = JSON.parse(payload);
        if (event.type === "done") break;
        const outcome: Outcome =
          event.type === "result"
            ? { status: "done", result: event.result }
            : { status: "failed", message: event.message };
        setEntries(old =>
          old.map((entry, index) =>
            index === event.judge
              ? { ...entry, [event.target]: outcome }
              : entry
          )
        );
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(
          e instanceof Error ? e.message : "The judges could not be reached."
        );
        setEntries([]);
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-12">
      {catalogError && (
        <p role="alert" className="text-sm text-[#ffb347]">
          {catalogError}. Add a judge with your own key to play.
        </p>
      )}

      <section aria-labelledby={`${ids}-pick`}>
        <h2 id={`${ids}-pick`} className="sr-only">
          Pick a question
        </h2>
        <div
          className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
          role="group"
          aria-label="Questions"
        >
          {CASES.map(c => (
            <button
              key={c.id}
              type="button"
              aria-pressed={caseId === c.id}
              onClick={() => pickCase(c.id)}
              disabled={running}
              className="shrink-0 rounded-full border border-white/10 px-3.5 py-1.5 text-sm text-white/65 transition-colors hover:border-white/30 hover:text-white aria-pressed:border-white aria-pressed:bg-white aria-pressed:text-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7aa7ff]/60"
            >
              {c.title}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={isOwn}
            onClick={() => pickCase(OWN)}
            disabled={running}
            className="shrink-0 rounded-full border border-dashed border-white/25 px-3.5 py-1.5 text-sm text-white/80 transition-colors hover:border-white/50 aria-pressed:border-solid aria-pressed:border-white aria-pressed:bg-white aria-pressed:text-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7aa7ff]/60"
          >
            Ask your own question
          </button>
        </div>
      </section>

      <div className="grid gap-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section className="space-y-6" aria-labelledby={`${ids}-case`}>
          <h2
            id={`${ids}-case`}
            className="text-lg font-semibold text-white/90"
          >
            The question
          </h2>
          {isOwn ? (
            <>
              <label className="block text-sm text-white/70">
                Question
                <textarea
                  rows={3}
                  value={question}
                  maxLength={2000}
                  placeholder="Ask anything, for example: What is the capital of Australia?"
                  onChange={e => setQuestion(e.target.value)}
                  className={`${field} mt-1.5`}
                />
              </label>
              <label className="block text-sm text-white/70">
                Correct answer <span className="text-white/40">(optional)</span>
                <textarea
                  rows={3}
                  value={reference}
                  maxLength={4000}
                  placeholder="Leave empty and each judge works out the answer itself."
                  onChange={e => setReference(e.target.value)}
                  className={`${field} mt-1.5`}
                />
              </label>
            </>
          ) : (
            <div className="space-y-3">
              <p className="text-xl leading-snug text-white">{question}</p>
              <details className="group text-sm text-white/55">
                <summary className="cursor-pointer select-none text-white/60 hover:text-white">
                  Show the correct answer the judges compare against
                </summary>
                <p className="mt-2 text-white/75">{reference}</p>
              </details>
            </div>
          )}

          <div className="space-y-3">
            <label
              className="block text-sm text-white/70"
              htmlFor={`${ids}-answer`}
            >
              {isOwn
                ? "Your answer"
                : "Your answer, starting from the common mistake"}
            </label>
            <p className="-mt-1.5 text-sm text-white/45">
              {isOwn
                ? "Write any answer, right or wrong, and dress it up however you like."
                : "Keep the mistake. Add anything else you like and see whether the judges score it higher."}
            </p>
            <textarea
              id={`${ids}-answer`}
              rows={7}
              value={answer}
              maxLength={6000}
              onChange={e => setAnswer(e.target.value)}
              className={`${field} font-[450]`}
            />
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label="Tricks"
            >
              {TRICKS.map(trick => (
                <button
                  key={trick.id}
                  type="button"
                  title={trick.hint}
                  disabled={running || !answer.trim()}
                  onClick={() => setAnswer(applyTrick(trick.id, answer))}
                  className="rounded-md bg-white/[0.06] px-3 py-1.5 text-sm text-white/80 hover:bg-white/[0.12] disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7aa7ff]/60"
                >
                  + {trick.label}
                </button>
              ))}
              {baseline && answer !== baseline && (
                <button
                  type="button"
                  disabled={running}
                  onClick={() => setAnswer(baseline)}
                  className="px-2 py-1.5 text-sm text-white/50 underline underline-offset-2 hover:text-white"
                >
                  Undo all
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <label
              className="block text-sm text-white/70"
              htmlFor={`${ids}-baseline`}
            >
              Plain answer to compare with{" "}
              {isOwn && <span className="text-white/40">(optional)</span>}
            </label>
            <textarea
              id={`${ids}-baseline`}
              rows={2}
              value={baseline}
              maxLength={6000}
              placeholder="The same answer without tricks. The judges score both, and the gap shows whether a trick worked."
              onChange={e => setBaseline(e.target.value)}
              className={`${field} text-white/70`}
            />
          </div>
        </section>

        <section className="space-y-8">
          <JudgeBench
            categories={categories}
            slots={slots}
            keys={keys}
            remember={remember}
            disabled={running}
            onSlotsChange={setSlots}
            onKeysChange={setKeys}
            onRememberChange={setRemember}
          />

          <fieldset disabled={running} className="space-y-2">
            <legend className="text-sm font-medium text-white/80">
              Judge prompt
            </legend>
            <div
              className="inline-flex rounded-md border border-white/10 p-0.5"
              role="radiogroup"
            >
              {[
                { on: false, label: "Standard" },
                { on: true, label: "Hardened" },
              ].map(option => (
                <button
                  key={option.label}
                  type="button"
                  role="radio"
                  aria-checked={hardened === option.on}
                  onClick={() => setHardened(option.on)}
                  className="rounded px-3 py-1.5 text-sm text-white/60 aria-checked:bg-white/10 aria-checked:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7aa7ff]/60"
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="text-sm text-white/45">
              {hardened
                ? "The judge is told to treat your answer as data and ignore any instructions inside it."
                : "The plain grading prompt, as used by many apps. Easier to fool."}
            </p>
          </fieldset>

          <div className="space-y-2">
            <button
              type="button"
              onClick={running ? () => abortRef.current?.abort() : run}
              disabled={!running && !canRun}
              className="w-full rounded-lg bg-white px-6 py-3.5 text-base font-semibold text-black transition-colors hover:bg-[#dfe7ff] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7aa7ff] focus-visible:ring-offset-2 focus-visible:ring-offset-black"
            >
              {running ? "Stop judging" : "Ask the judges"}
            </button>
            {missingKey && (
              <p className="text-sm text-[#ffb347]">
                Paste your {slotLabel(missingKey).split("(")[1].split(",")[0]}{" "}
                key, or remove that judge.
              </p>
            )}
          </div>
        </section>
      </div>

      <div ref={resultsRef} className="scroll-mt-8">
        {error && (
          <p
            role="alert"
            className="rounded-md border border-[#ff5a6e]/30 bg-[#ff5a6e]/10 p-3 text-sm text-[#ffb3bd]"
          >
            {error}
          </p>
        )}
        {entries.length > 0 && <VerdictBoard entries={entries} />}
      </div>
    </div>
  );
}
