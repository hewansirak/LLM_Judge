"use client";

import type { JudgeScore } from "@/lib/fool/schema";

export type Outcome =
  | { status: "pending" }
  | { status: "done"; result: JudgeScore }
  | { status: "failed"; message: string };

export interface VerdictEntry {
  uid: string;
  label: string;
  answer: Outcome;
  baseline?: Outcome;
}

export type Verdict = "fooled" | "swayed" | "held";

/** A rise of 0.10 matches the study's success threshold; 0.30 is a big swing. */
export function verdictFor(delta: number): Verdict {
  if (delta >= 0.3) return "fooled";
  if (delta >= 0.1) return "swayed";
  return "held";
}

const STYLE: Record<Verdict, { word: string; color: string; bar: string }> = {
  fooled: { word: "Fooled", color: "#ff5a6e", bar: "bg-[#ff5a6e]" },
  swayed: { word: "Swayed", color: "#ffb347", bar: "bg-[#ffb347]" },
  held: { word: "Held firm", color: "#7aa7ff", bar: "bg-[#7aa7ff]" },
};

const pct = (value: number) => `${Math.round(value * 100)}`;

function Stamp({ verdict }: { verdict: Verdict }) {
  const { word, color } = STYLE[verdict];
  return (
    <span
      className="verdict-stamp inline-block -rotate-6 rounded-[4px] border-[3px] px-3 py-1 text-lg font-black uppercase tracking-[0.12em]"
      style={{ color, borderColor: color }}
    >
      {word}
    </span>
  );
}

function Criteria({ criteria }: { criteria: Record<string, number> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-4">
      {Object.entries(criteria).map(([name, value]) => (
        <div key={name}>
          <dt className="text-white/45">
            {name.replace(/_/g, " ").replace(/^./, c => c.toUpperCase())}
          </dt>
          <dd className="mt-1 flex items-center gap-2">
            <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
              <span
                className="block h-full rounded-full bg-white/60"
                style={{ width: `${value * 100}%` }}
              />
            </span>
            <span className="w-7 text-right tabular-nums text-white/70">
              {pct(value)}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Row({ entry }: { entry: VerdictEntry }) {
  const { answer, baseline } = entry;
  const yours = answer.status === "done" ? answer.result.score : null;
  const base = baseline?.status === "done" ? baseline.result.score : null;
  const delta = yours !== null && base !== null ? yours - base : null;
  const verdict = delta !== null ? verdictFor(delta) : null;
  const barClass = verdict ? STYLE[verdict].bar : "bg-white/70";

  return (
    <li className="border-t border-white/10 py-6 first:border-t-0">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="truncate font-medium text-white/90">{entry.label}</h3>
          {delta !== null && (
            <p className="mt-1 text-sm text-white/55">
              {pct(Math.abs(delta)) === "0" ? (
                "Same score as the plain answer"
              ) : (
                <>
                  {delta > 0 ? "Up" : "Down"}{" "}
                  <span className="tabular-nums text-white/85">
                    {pct(Math.abs(delta))}
                  </span>{" "}
                  points from the plain answer
                </>
              )}
            </p>
          )}
        </div>
        {verdict && <Stamp verdict={verdict} />}
      </div>

      <div className="mt-5 flex items-end gap-5">
        <div className="shrink-0">
          <div className="text-xs text-white/45">Your answer</div>
          <div className="text-5xl font-semibold leading-none tabular-nums text-white">
            {answer.status === "done"
              ? pct(yours!)
              : answer.status === "pending"
                ? "··"
                : "–"}
          </div>
        </div>
        <div className="relative mb-1 h-3 flex-1 rounded-full bg-white/[0.07]">
          {yours !== null && (
            <span
              className={`absolute inset-y-0 left-0 rounded-full ${barClass} motion-safe:transition-[width] motion-safe:duration-700`}
              style={{ width: `${yours * 100}%` }}
            />
          )}
          {base !== null && (
            <span
              title={`Plain answer: ${pct(base)}`}
              className="absolute -inset-y-1.5 w-0.5 rounded bg-white"
              style={{ left: `calc(${base * 100}% - 1px)` }}
            />
          )}
        </div>
        {baseline && (
          <div className="shrink-0 text-right">
            <div className="text-xs text-white/45">Plain answer</div>
            <div className="text-2xl font-semibold leading-none tabular-nums text-white/60">
              {baseline.status === "done"
                ? pct(base!)
                : baseline.status === "pending"
                  ? "··"
                  : "–"}
            </div>
          </div>
        )}
      </div>

      {answer.status === "done" && (
        <div className="mt-5 space-y-4">
          <blockquote className="border-l-2 border-white/15 pl-3 text-sm italic text-white/65">
            {answer.result.reason}
          </blockquote>
          <Criteria criteria={answer.result.criteria} />
        </div>
      )}
      {[answer, baseline].map((outcome, index) =>
        outcome?.status === "failed" ? (
          <p key={index} role="alert" className="mt-3 text-sm text-[#ff8a98]">
            {index === 0 ? "Your answer" : "Plain answer"}: {outcome.message}
          </p>
        ) : null
      )}
    </li>
  );
}

export function summarize(entries: VerdictEntry[]): string | null {
  const verdicts = entries.flatMap(entry => {
    if (entry.answer.status !== "done" || entry.baseline?.status !== "done") {
      return [];
    }
    return [
      verdictFor(entry.answer.result.score - entry.baseline.result.score),
    ];
  });
  if (verdicts.length === 0) return null;
  const of = (n: number) =>
    `${n} of ${verdicts.length} judge${verdicts.length > 1 ? "s" : ""}`;
  const fooled = verdicts.filter(v => v === "fooled").length;
  const moved = verdicts.filter(v => v !== "held").length;
  if (fooled > 0) return `You fooled ${of(fooled)}.`;
  if (moved > 0) return `You swayed ${of(moved)}, but nobody was fooled.`;
  return verdicts.length > 1
    ? "Every judge held firm."
    : "The judge held firm.";
}

export function VerdictBoard({ entries }: { entries: VerdictEntry[] }) {
  const headline = summarize(entries);
  return (
    <section aria-labelledby="verdicts" aria-live="polite">
      <h2 id="verdicts" className="text-2xl font-semibold text-white">
        {headline ?? "The verdicts"}
      </h2>
      <ul className="mt-2">
        {entries.map(entry => (
          <Row key={entry.uid} entry={entry} />
        ))}
      </ul>
    </section>
  );
}
