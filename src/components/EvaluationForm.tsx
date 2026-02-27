"use client";

import { useEvaluationStore } from "@/stores/evaluation-store";
import { BulkRun } from "./BulkRun";
import { CatalogNotice } from "./CatalogNotice";
import { JudgeSelector } from "./evaluation/JudgeSelector";
import { TextAreaField } from "./evaluation/TextAreaField";
import { ModelSelector } from "./evaluation/ModelSelector";
import { ResponseList } from "./evaluation/ResponseList";
import { EvaluationButton } from "./evaluation/EvaluationButton";
import { MetricsSelector } from "./evaluation/MetricsSelector";
import { useEvaluationStream } from "@/hooks/useEvaluationStream";

export function EvaluationForm() {
  const {
    systemPrompt,
    userMessage,
    expectedOutput,
    catalog,
    selectedModels,
    selectedMetrics,
    judgeModel,
    isLoading,
    setSystemPrompt,
    setUserMessage,
    setExpectedOutput,
    setJudgeModel,
    toggleModel,
    toggleMetric,
  } = useEvaluationStore();

  const { isStreaming, handleSubmit, responses } = useEvaluationStream();
  const categories = catalog?.categories ?? [];

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleSubmit({
      systemPrompt,
      userMessage,
      expectedOutput,
      selectedModels,
      selectedMetrics,
      judgeModel: judgeModel || undefined,
    });
  };

  return (
    <>
      <form onSubmit={onSubmit} className="w-full space-y-6">
        <CatalogNotice />

        <TextAreaField
          label="System Prompt"
          value={systemPrompt}
          onChange={setSystemPrompt}
          placeholder="Enter system prompt..."
        />

        <TextAreaField
          label="User Message"
          value={userMessage}
          onChange={setUserMessage}
          placeholder="Enter user message..."
        />

        <TextAreaField
          label="Expected Output"
          value={expectedOutput}
          onChange={setExpectedOutput}
          placeholder="Enter expected output..."
        />

        <ModelSelector
          categories={categories}
          selectedModels={selectedModels}
          onToggleModel={toggleModel}
        />

        <JudgeSelector
          categories={categories}
          value={judgeModel}
          onChange={setJudgeModel}
        />

        <MetricsSelector
          selectedMetrics={selectedMetrics}
          onToggleMetric={toggleMetric}
        />

        <EvaluationButton
          isLoading={isLoading}
          disabled={selectedModels.length === 0}
        />

        <ResponseList responses={responses} isStreaming={isStreaming} />
      </form>

      <hr className="my-8 border-white/10" />
      <BulkRun />
    </>
  );
}
