import { JudgeOutputError } from "@/errors";
import { buildJudgeMessages, type JudgeInput } from "@/lib/judge/rubric";
import { parseVerdict, type JudgeVerdict } from "@/lib/judge/parse";
import { createLLMChain } from "@/lib/llm-config";
import type { ChatOptions, ChatResult } from "@/lib/providers/client";
import type { RetryOptions } from "@/utils/async";

export interface JudgeResult extends JudgeVerdict {
  raw: string;
  servedModel?: string;
  usage?: ChatResult["usage"];
  /** 1, or 2 when the first reply failed validation. */
  attempts: number;
}

export interface JudgeOptions {
  model: string;
  signal?: AbortSignal;
  retry?: RetryOptions;
  /** Injected in tests. */
  complete?: (options: ChatOptions) => Promise<ChatResult>;
}

/** Grade one candidate. An unusable reply is retried once, then surfaced. */
export async function runJudge(
  input: JudgeInput,
  options: JudgeOptions
): Promise<JudgeResult> {
  const { model, signal, retry } = options;
  const complete =
    options.complete ??
    (request => createLLMChain(model).chatCompletion(request));
  const request: ChatOptions = {
    model,
    messages: buildJudgeMessages(input),
    temperature: 0,
    json: true,
    signal,
    retry,
  };

  for (let attempts = 1; ; attempts++) {
    const reply = await complete(request);
    try {
      return {
        ...parseVerdict(reply.content),
        raw: reply.content,
        servedModel: reply.servedModel,
        usage: reply.usage,
        attempts,
      };
    } catch (error) {
      if (!(error instanceof JudgeOutputError) || attempts >= 2) throw error;
    }
  }
}
