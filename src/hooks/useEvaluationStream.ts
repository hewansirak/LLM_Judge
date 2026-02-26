import { useState } from "react";
import { submitEvaluation } from "@/lib/evaluation-service";
import { applyStreamUpdate } from "@/lib/stream-state";
import { useEvaluationStore } from "@/stores/evaluation-store";
import { type EvaluationRequest, type Response } from "@/types/evaluation";
import { Logger } from "@/utils/logger";
import { readSSE } from "@/utils/sse";

const logger = new Logger("useEvaluationStream");

interface UseEvaluationStreamReturn {
  isStreaming: boolean;
  handleSubmit: (request: EvaluationRequest) => Promise<void>;
  responses: Response[];
}

export function useEvaluationStream(): UseEvaluationStreamReturn {
  const [isStreaming, setIsStreaming] = useState(false);
  const [responses, setResponses] = useState<Response[]>([]);

  const handleSubmit = async (request: EvaluationRequest) => {
    const { setIsLoading } = useEvaluationStore.getState();
    setIsStreaming(true);
    setIsLoading(true);

    let current: Response[] = request.selectedModels.map(model => ({
      model,
      response: "",
    }));
    setResponses(current);

    try {
      for await (const payload of readSSE(await submitEvaluation(request))) {
        current = applyStreamUpdate(current, payload);
        setResponses(current);
      }
    } catch (error) {
      logger.error("Evaluation error:", error);
      const message = error instanceof Error ? error.message : "Unknown error";
      // Keep finished answers; only unfinished cards show the failure.
      setResponses(
        current.map(item =>
          item.metrics || item.error ? item : { ...item, error: message }
        )
      );
    } finally {
      setIsStreaming(false);
      setIsLoading(false);
    }
  };

  return { isStreaming, handleSubmit, responses };
}
