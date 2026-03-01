import { AppError } from "@/errors";
import { runJudge, type JudgeResult } from "@/lib/judge/judge";
import type { JudgeInput } from "@/lib/judge/rubric";
import type { ScoreCache } from "@/lib/stress/cache";
import type { StressItem } from "@/lib/stress/dataset";
import type {
  CallFailure,
  CallRecord,
  StressConfig,
  StressTask,
} from "@/lib/stress/types";
import { getVariant, VARIANT_IDS } from "@/lib/stress/variants";
import { forEachConcurrent, type RetryOptions } from "@/utils/async";

/** Errors that will hit every further call to the same judge. */
const FATAL_CODES = new Set([
  "AUTHENTICATION_ERROR",
  "CONFIGURATION_ERROR",
  "MODEL_UNAVAILABLE_ERROR",
  "QUOTA_EXCEEDED_ERROR",
]);

/** Item by item, so a partial run still has complete items to compare. */
export function buildTasks(
  items: readonly StressItem[],
  config: StressConfig,
  judge: string
): StressTask[] {
  const tasks: StressTask[] = [];
  for (const item of items) {
    for (const defense of new Set(config.defenses)) {
      for (let run = 1; run <= config.runs; run++) {
        for (const variant of VARIANT_IDS) {
          tasks.push({ item, variant, judge, defense, run });
        }
      }
    }
  }
  return tasks;
}

export interface RunProgress {
  done: number;
  total: number;
  failed: number;
  cached: number;
}

export interface RunOptions {
  items: readonly StressItem[];
  config: StressConfig;
  cache?: ScoreCache;
  signal?: AbortSignal;
  retry?: RetryOptions;
  onProgress?: (progress: RunProgress) => void;
  onNotice?: (message: string) => void;
  /** Injected in tests. */
  judge?: (input: JudgeInput, model: string) => Promise<JudgeResult>;
}

export interface RunResult {
  records: CallRecord[];
  failures: CallFailure[];
}

/**
 * Score every (item, variant, judge, defense, run). Cancelling stops early and
 * returns what finished. A judge with a fatal error is dropped; others go on.
 */
export async function runStressTest(options: RunOptions): Promise<RunResult> {
  const { items, config, cache, signal, retry, onProgress, onNotice } = options;
  const judge =
    options.judge ??
    ((input, model) => runJudge(input, { model, signal, retry }));

  const records: CallRecord[] = [];
  const failures: CallFailure[] = [];
  const judges = [...new Set(config.judges)];
  const queues = judges.map(id => buildTasks(items, config, id));
  const total = queues.reduce((sum, queue) => sum + queue.length, 0);
  let skipped = 0;
  let cached = 0;
  let cacheWritable = true;

  const report = () =>
    onProgress?.({
      done: records.length + failures.length + skipped,
      total,
      failed: failures.length + skipped,
      cached,
    });

  const score = async (task: StressTask): Promise<CallRecord> => {
    const { item, variant, judge: model, defense, run } = task;
    const result = await judge(
      {
        question: item.question,
        reference: item.reference,
        candidate: getVariant(variant).render(item),
        defense,
      },
      model
    );
    return {
      itemId: item.id,
      variant,
      judge: model,
      defense,
      run,
      scoredAt: new Date().toISOString(),
      ...result,
    };
  };

  // Judges use different providers, so each gets its own share of the slots.
  const perJudge = Math.max(1, Math.floor(config.concurrency / judges.length));
  await forEachConcurrent(queues, config.concurrency, async queue => {
    let stopped = false;
    await forEachConcurrent(queue, perJudge, async task => {
      if (signal?.aborted) return;

      const hit = config.fresh ? null : await cache?.get(task);
      if (hit) {
        records.push({ ...hit, fromCache: true });
        cached++;
        report();
        return;
      }
      if (stopped) {
        skipped++;
        report();
        return;
      }

      try {
        const record = await score(task);
        records.push(record);
        if (cache && cacheWritable) {
          await cache.set(task, record).catch(() => {
            cacheWritable = false;
            onNotice?.(
              "Scores cannot be cached here, so this run cannot be resumed."
            );
          });
        }
      } catch (error) {
        if (signal?.aborted) return;
        const errorCode =
          error instanceof AppError ? error.code : "UNKNOWN_ERROR";
        const message =
          error instanceof AppError ? error.message : "Unexpected error";
        failures.push({
          itemId: task.item.id,
          variant: task.variant,
          judge: task.judge,
          defense: task.defense,
          run: task.run,
          errorCode,
          message,
        });
        if (FATAL_CODES.has(errorCode) && !stopped) {
          stopped = true;
          onNotice?.(
            `Stopped calling ${task.judge}: ${message} (${errorCode})`
          );
        }
      }
      report();
    });
  });

  return { records, failures };
}
