export const PRESETS = {
  quick: { items: 10, runs: 2 },
  full: { items: 20, runs: 3 },
} as const;

export type PresetName = keyof typeof PRESETS;
