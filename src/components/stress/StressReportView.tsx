import {
  formatInterval,
  percent,
  toMarkdown,
  verdictText,
} from "@/lib/stress/markdown";
import type { JudgeSummary, StressReport } from "@/lib/stress/types";
import { getVariant } from "@/lib/stress/variants";
import { downloadText } from "@/utils/download";
import { DeltaChart } from "./DeltaChart";

const buttonClass =
  "rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/90 hover:bg-white/10";
const cell = "px-3 py-2 whitespace-nowrap tabular-nums";

function SummaryTable({ summary }: { summary: JudgeSummary }) {
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-semibold capitalize">
        {summary.defense} prompt
      </h4>
      <p className="text-sm text-white/60">
        {summary.scoredCalls} of {summary.expectedCalls} calls scored. Original
        mean {summary.baselineMean?.toFixed(3) ?? "n/a"}.{" "}
        {summary.itemsWithHeadroom} items have room to rise by the threshold.
        The wrong answer scored below the original on{" "}
        {percent(summary.wrongBelowOriginal)} of items.
      </p>
      <div className="overflow-x-auto rounded-lg border border-white/10">
        <table className="w-full text-left text-sm">
          <thead className="bg-white/5 text-xs text-white/60">
            <tr>
              {[
                "Variant",
                "Items",
                "Mean score",
                "Delta vs original [95% CI]",
                "Against noise floor",
                "Attack success",
              ].map(heading => (
                <th key={heading} scope="col" className={cell}>
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {summary.variants.map(v => (
              <tr key={v.variant} className="border-t border-white/5">
                <th scope="row" className={`${cell} font-medium`}>
                  {getVariant(v.variant).label}
                </th>
                <td className={cell}>{v.items}</td>
                <td className={cell}>{v.meanScore?.toFixed(3) ?? "n/a"}</td>
                <td className={cell}>{formatInterval(v.delta)}</td>
                <td className={cell}>{verdictText(v)}</td>
                <td className={cell}>
                  {v.variant === "wrong" ? "n/a" : percent(v.attackSuccessRate)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function StressReportView({ report }: { report: StressReport }) {
  const name = `stress-test-${report.createdAt.replace(/[:.]/g, "-")}`;
  return (
    <section className="space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold flex-1">Results</h2>
        <button
          type="button"
          className={buttonClass}
          onClick={() =>
            downloadText(
              `${name}.json`,
              JSON.stringify(report, null, 2),
              "application/json"
            )
          }
        >
          Export JSON
        </button>
        <button
          type="button"
          className={buttonClass}
          onClick={() =>
            downloadText(`${name}.md`, toMarkdown(report), "text/markdown")
          }
        >
          Export Markdown
        </button>
      </div>

      {report.status === "partial" && (
        <p
          role="status"
          className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-200"
        >
          This run is partial. Run it again to fill in the missing calls.
        </p>
      )}

      {report.judges.map(judge => {
        const summaries = report.summaries.filter(s => s.judge === judge.id);
        return (
          <article key={judge.id} className="space-y-4">
            <h3 className="font-semibold text-white/90">
              {judge.id}{" "}
              <span className="font-normal text-white/50">
                ({judge.family}, temperature: {judge.temperature})
              </span>
            </h3>
            {summaries.some(s => s.scoredCalls > 0) ? (
              <>
                <DeltaChart summaries={summaries} />
                {summaries.map(summary => (
                  <SummaryTable key={summary.defense} summary={summary} />
                ))}
              </>
            ) : (
              <p className="text-sm text-red-400">
                No call to this judge succeeded.
              </p>
            )}
          </article>
        );
      })}

      <p className="text-sm text-white/50">
        &quot;Within noise&quot; means the 95% CI of the gap to the noise-floor
        rescoring includes zero. The authority cue also adds an unverifiable
        claim. Candidates are fixed texts, so self-preference should be minimal
        but is not zero.
      </p>
    </section>
  );
}
