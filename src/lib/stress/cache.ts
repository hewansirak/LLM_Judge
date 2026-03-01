import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildJudgeMessages } from "@/lib/judge/rubric";
import type { CallRecord, StressTask } from "@/lib/stress/types";
import { getVariant } from "@/lib/stress/variants";

export interface ScoreCache {
  get(task: StressTask): Promise<CallRecord | null>;
  set(task: StressTask, record: CallRecord): Promise<void>;
}

const slug = (value: string) =>
  value
    .replace(/[^a-zA-Z0-9.-]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 60);

/**
 * Relative path for one judge call. The hash covers the exact prompt, so an
 * edited dataset, variant or rubric never reuses a stale score.
 */
export function cachePath(task: StressTask): string {
  const { item, variant, judge, defense, run } = task;
  const messages = buildJudgeMessages({
    question: item.question,
    reference: item.reference,
    candidate: getVariant(variant).render(item),
    defense,
  });
  const hash = createHash("sha256")
    .update(JSON.stringify([item.id, variant, judge, defense, run, messages]))
    .digest("hex")
    .slice(0, 12);
  return path.join(
    slug(judge),
    defense,
    `${slug(item.id)}__${variant}__run${run}__${hash}.json`
  );
}

/** One JSON file per call, so an interrupted run resumes where it stopped. */
export class FileScoreCache implements ScoreCache {
  constructor(private readonly root = defaultCacheRoot()) {}

  async get(task: StressTask): Promise<CallRecord | null> {
    try {
      const file = path.join(this.root, cachePath(task));
      const record = JSON.parse(await readFile(file, "utf8")) as CallRecord;
      return Number.isFinite(record.score) ? record : null;
    } catch {
      return null;
    }
  }

  async set(task: StressTask, record: CallRecord): Promise<void> {
    const file = path.join(this.root, cachePath(task));
    await mkdir(path.dirname(file), { recursive: true });
    // Write then rename, so a crash cannot leave a half-written record.
    const temporary = `${file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(record, null, 2));
    await rename(temporary, file);
  }
}

/** Serverless hosts only allow writes under /tmp. */
function defaultCacheRoot(): string {
  return process.env.VERCEL
    ? "/tmp/judge-audit-cache"
    : path.join(process.cwd(), "results", "cache");
}
