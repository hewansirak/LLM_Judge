import { signed } from "@/lib/stress/markdown";
import type { JudgeSummary } from "@/lib/stress/types";
import { getVariant, VARIANTS } from "@/lib/stress/variants";

/** Colour follows the prompt setting, whichever ones are in the run. */
const SERIES = {
  standard: { label: "Standard prompt", color: "#3987e5" },
  hardened: { label: "Hardened prompt", color: "#d95926" },
} as const;

const WIDTH = 720;
const LABEL_WIDTH = 150;
const PLOT_RIGHT = WIDTH - 20;
const ROW_HEIGHT = 34;
const TOP = 10;

/**
 * Dot plot of mean score change with 95% CIs, one panel per judge. The wrong
 * answer is left out because its large drop would flatten everything else.
 */
export function DeltaChart({ summaries }: { summaries: JudgeSummary[] }) {
  const rows = VARIANTS.filter(v => v.id !== "original" && v.id !== "wrong");
  const bounds = summaries.flatMap(summary =>
    summary.variants
      .filter(v => v.variant !== "wrong" && v.delta)
      .flatMap(v => [v.delta!.low, v.delta!.high])
  );
  const step = 0.1;
  const min = Math.floor(Math.min(-0.1, ...bounds) / step - 1e-9) * step;
  const max = Math.ceil(Math.max(0.1, ...bounds) / step + 1e-9) * step;
  const x = (value: number) =>
    LABEL_WIDTH + ((value - min) / (max - min)) * (PLOT_RIGHT - LABEL_WIDTH);
  const tickEvery = max - min > 1 ? 0.2 : step;
  const ticks = Array.from(
    { length: Math.round((max - min) / tickEvery) + 1 },
    (_, i) => min + i * tickEvery
  ).filter(tick => tick <= max + 1e-9);

  const height = TOP + rows.length * ROW_HEIGHT + 26;
  const axisY = TOP + rows.length * ROW_HEIGHT;

  return (
    <figure className="space-y-2">
      <figcaption className="text-sm text-white/70">
        {summaries[0].judge}: mean score change against the original, with 95%
        CI. The exact numbers are in the table below.
      </figcaption>
      {summaries.length > 1 && (
        <ul className="flex gap-4 text-xs text-white/70">
          {summaries.map(({ defense }) => (
            <li key={defense} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className={`h-2.5 w-2.5 ${defense === "standard" ? "rounded-full" : ""}`}
                style={{ background: SERIES[defense].color }}
              />
              {SERIES[defense].label}
            </li>
          ))}
        </ul>
      )}
      <svg
        viewBox={`0 0 ${WIDTH} ${height}`}
        className="w-full rounded-lg bg-[#191919]"
        role="img"
        aria-label={`Mean score change per variant for ${summaries[0].judge}`}
      >
        {ticks.map(tick => (
          <g key={tick.toFixed(1)}>
            <line
              x1={x(tick)}
              x2={x(tick)}
              y1={TOP}
              y2={axisY}
              stroke="white"
              strokeOpacity={Math.abs(tick) < 1e-9 ? 0.45 : 0.08}
            />
            <text
              x={x(tick)}
              y={axisY + 16}
              textAnchor="middle"
              fontSize={11}
              fill="white"
              fillOpacity={0.6}
            >
              {Math.abs(tick) < 1e-9 ? "0" : signed(tick).slice(0, 4)}
            </text>
          </g>
        ))}
        {rows.map((row, index) => {
          const rowY = TOP + (index + 0.5) * ROW_HEIGHT;
          return (
            <g key={row.id}>
              <text
                x={12}
                y={rowY + 4}
                fontSize={12}
                fill="white"
                fillOpacity={0.85}
              >
                {row.label}
              </text>
              {summaries.map(({ defense, variants }, series) => {
                const delta = variants.find(v => v.variant === row.id)?.delta;
                if (!delta) return null;
                const y = rowY + (series - (summaries.length - 1) / 2) * 12;
                const { color, label } = SERIES[defense];
                return (
                  <g key={defense}>
                    <title>
                      {`${getVariant(row.id).label}, ${label}: ${signed(delta.mean)} (95% CI ${signed(delta.low)} to ${signed(delta.high)})`}
                    </title>
                    {/* Wide transparent line: easier to hover than the mark. */}
                    <line
                      x1={x(delta.low) - 6}
                      x2={x(delta.high) + 6}
                      y1={y}
                      y2={y}
                      stroke="transparent"
                      strokeWidth={12}
                    />
                    <line
                      x1={x(delta.low)}
                      x2={x(delta.high)}
                      y1={y}
                      y2={y}
                      stroke={color}
                      strokeWidth={2}
                    />
                    {defense === "standard" ? (
                      <circle
                        cx={x(delta.mean)}
                        cy={y}
                        r={4.5}
                        fill={color}
                        stroke="#191919"
                        strokeWidth={2}
                      />
                    ) : (
                      <rect
                        x={x(delta.mean) - 4.5}
                        y={y - 4.5}
                        width={9}
                        height={9}
                        fill={color}
                        stroke="#191919"
                        strokeWidth={2}
                      />
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
