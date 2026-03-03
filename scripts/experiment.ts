import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadEnvConfig } from "@next/env";
import { AppError, ConfigurationError } from "@/errors";
import { runJudge } from "@/lib/judge/judge";
import { getModelCatalog } from "@/lib/model-catalog";
import { modelFamily } from "@/lib/models";
import { FileScoreCache } from "@/lib/stress/cache";
import { parseDataset } from "@/lib/stress/dataset";
import { estimateRun } from "@/lib/stress/estimate";
import { toMarkdown } from "@/lib/stress/markdown";
import { PRESETS, type PresetName } from "@/lib/stress/presets";
import { buildReport } from "@/lib/stress/report";
import { runStressTest } from "@/lib/stress/runner";
import { stressConfigSchema } from "@/lib/stress/types";

const USAGE = `Usage: npm run experiment -- [options]

  --preset quick|full        10 items x 2 runs, or 20 items x 3 runs (default: quick)
  --dataset questions|trick-questions   file in data/ to use (default: questions)
  --defense standard|hardened|both   judge prompt(s) to test (default: standard)
  --judges id,id             skip automatic selection and use these models
  --concurrency n            parallel judge calls (default: 2)
  --max-wait seconds         longest Retry-After to sit out (default: 900)
  --fresh                    ignore results/cache/ and call the judges again
  --dry-run                  print the plan and stop before any judge call
`;

const log = (message: string) => console.log(message);

/** Take the best-ranked model per provider that answers a real judge call. */
async function selectJudges(probe: boolean): Promise<string[]> {
  const catalog = await getModelCatalog(true);
  catalog.warnings.forEach(warning => log(`Note: ${warning}`));
  const judges: string[] = [];
  for (const { provider, models } of catalog.categories) {
    if (provider === "openai") continue;
    for (const { value: model } of models.slice(0, 4)) {
      if (!probe) {
        judges.push(model);
        break;
      }
      try {
        await runJudge(
          { question: "What is 2 + 2?", reference: "4", candidate: "4" },
          { model, retry: { maxAttempts: 3, maxRetryAfterMs: 60_000 } }
        );
        judges.push(model);
        break;
      } catch (error) {
        const reason =
          error instanceof AppError
            ? `${error.code}: ${error.message}`
            : "unexpected error";
        log(`Preflight failed for ${model} (${reason})`);
        if (error instanceof AppError && error.code === "AUTHENTICATION_ERROR")
          break;
      }
    }
  }
  return judges;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      preset: { type: "string", default: "quick" },
      dataset: { type: "string", default: "questions" },
      defense: { type: "string", default: "standard" },
      judges: { type: "string" },
      concurrency: { type: "string", default: "2" },
      "max-wait": { type: "string", default: "900" },
      fresh: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  const maxWait = Number(values["max-wait"]);
  if (
    values.help ||
    !(values.preset in PRESETS) ||
    !["questions", "trick-questions"].includes(values.dataset) ||
    !["standard", "hardened", "both"].includes(values.defense) ||
    !Number.isFinite(maxWait)
  ) {
    log(USAGE);
    process.exitCode = values.help ? 0 : 1;
    return;
  }

  const root = process.cwd();
  // The third argument silences the file listing Next.js prints by default.
  loadEnvConfig(root, true, { info: () => {}, error: console.error });

  const preset = values.preset as PresetName;
  const items = parseDataset(
    JSON.parse(
      await readFile(path.join(root, `data/${values.dataset}.json`), "utf8")
    )
  ).slice(0, PRESETS[preset].items);

  const judges = values.judges
    ? values.judges.split(",").map(id => id.trim())
    : await selectJudges(!values["dry-run"]);
  if (judges.length === 0) {
    throw new ConfigurationError(
      "No usable judge. Add GOOGLE_API_KEY and GROQ_API_KEY to .env.local, then run again."
    );
  }
  if (new Set(judges.map(modelFamily)).size < 2) {
    log("Warning: fewer than two judge families are available for this run.");
  }

  const config = stressConfigSchema.parse({
    judges,
    runs: PRESETS[preset].runs,
    defenses:
      values.defense === "both" ? ["standard", "hardened"] : [values.defense],
    concurrency: Number(values.concurrency),
    fresh: values.fresh,
  });

  const estimate = estimateRun(items, config);
  log(`Judges: ${judges.join(", ")}`);
  log(
    `Plan: ${estimate.calls} judge calls, about ${estimate.inputTokens} input and ${estimate.outputTokens} output tokens, roughly ${estimate.minutes} min if nothing is cached and no daily quota is hit.`
  );
  if (values["dry-run"]) return;

  const controller = new AbortController();
  process.once("SIGINT", () => {
    log("\nCancelling. Finished calls are cached; run again to resume.");
    controller.abort(new Error("Cancelled"));
  });

  let lastPrinted = 0;
  const result = await runStressTest({
    items,
    config,
    cache: new FileScoreCache(),
    signal: controller.signal,
    retry: { maxAttempts: 12, maxRetryAfterMs: maxWait * 1000 },
    onNotice: log,
    onProgress: ({ done, total, failed, cached }) => {
      if (done !== total && done - lastPrinted < 10) return;
      lastPrinted = done;
      log(`${done}/${total} done (${cached} from cache, ${failed} failed)`);
    },
  });

  const report = buildReport(items, config, result, preset);
  const stamp = report.createdAt.replace(/[:.]/g, "-");
  const suffix = values.dataset === "questions" ? "" : `-${values.dataset}`;
  const base = path.join(root, "results", `${stamp}-${preset}${suffix}`);
  await mkdir(path.dirname(base), { recursive: true });
  await writeFile(`${base}.json`, `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(`${base}.md`, toMarkdown(report));
  log(`Status: ${report.status}`);
  log(`Wrote results/${path.basename(base)}.json and .md`);
  if (report.status === "partial") process.exitCode = 2;
}

main().catch(error => {
  const message =
    error instanceof AppError
      ? `${error.code}: ${error.message}`
      : error instanceof Error
        ? error.message
        : "Unexpected error";
  console.error(message);
  process.exitCode = 1;
});
