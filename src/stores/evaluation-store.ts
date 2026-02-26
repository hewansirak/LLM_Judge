import { create } from "zustand";
import { defaultModels, flattenModels, type ModelCatalog } from "@/lib/models";
import { EvaluationMetric } from "@/types/evaluation";

interface EvaluationStore {
  systemPrompt: string;
  userMessage: string;
  expectedOutput: string;
  catalog: ModelCatalog | null;
  catalogError: string | null;
  selectedModels: string[];
  selectedMetrics: EvaluationMetric[];
  judgeModel: string;
  isLoading: boolean;
  setSystemPrompt: (prompt: string) => void;
  setUserMessage: (message: string) => void;
  setExpectedOutput: (output: string) => void;
  loadCatalog: () => Promise<void>;
  setJudgeModel: (model: string) => void;
  toggleModel: (value: string) => void;
  toggleMetric: (value: EvaluationMetric) => void;
  setIsLoading: (isLoading: boolean) => void;
}

/** The server answers at most this many models per request. */
export const MAX_COMPARED_MODELS = 6;

/** Toggle membership, but never remove the last entry or exceed `max`. */
function toggle<T>(list: T[], value: T, max = Infinity): T[] {
  if (!list.includes(value)) {
    return list.length >= max ? list : [...list, value];
  }
  return list.length === 1 ? list : list.filter(item => item !== value);
}

export const useEvaluationStore = create<EvaluationStore>((set, get) => ({
  systemPrompt: "You are a helpful assistant.",
  userMessage: "What was the French Revolution? Answer in 3 sentences.",
  expectedOutput:
    "The French Revolution was a period of radical political and social change in France that began in 1789 and ended in 1799. It abolished the absolute monarchy and feudal privileges, and Louis XVI was executed in 1793. It ended with Napoleon Bonaparte's rise to power and spread ideas of citizenship, equality and popular sovereignty.",
  catalog: null,
  catalogError: null,
  selectedModels: [],
  selectedMetrics: [
    EvaluationMetric.EXACT_MATCH,
    EvaluationMetric.COSINE_SIMILARITY,
    EvaluationMetric.LLM_JUDGE,
  ],
  judgeModel: "",
  isLoading: false,
  setSystemPrompt: systemPrompt => set({ systemPrompt }),
  setUserMessage: userMessage => set({ userMessage }),
  setExpectedOutput: expectedOutput => set({ expectedOutput }),
  loadCatalog: async () => {
    if (get().catalog) return;
    try {
      const response = await fetch("/api/models");
      if (!response.ok) throw new Error(`status ${response.status}`);
      const catalog: ModelCatalog = await response.json();
      const defaults = defaultModels(catalog.categories);
      const available = flattenModels(catalog.categories).map(m => m.value);
      set({
        catalog,
        catalogError: null,
        selectedModels: defaults.length ? defaults : available.slice(0, 1),
        judgeModel: defaults[0] ?? available[0] ?? "",
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown error";
      set({ catalogError: `Could not load the model list: ${reason}` });
    }
  },
  setJudgeModel: judgeModel => set({ judgeModel }),
  toggleModel: value =>
    set(state => ({
      selectedModels: toggle(state.selectedModels, value, MAX_COMPARED_MODELS),
    })),
  toggleMetric: value =>
    set(state => ({ selectedMetrics: toggle(state.selectedMetrics, value) })),
  setIsLoading: isLoading => set({ isLoading }),
}));
