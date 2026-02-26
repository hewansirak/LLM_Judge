"use client";

import { type ModelCategory } from "@/lib/models";

interface JudgeSelectorProps {
  categories: ModelCategory[];
  value: string;
  onChange: (model: string) => void;
}

export function JudgeSelector({
  categories,
  value,
  onChange,
}: JudgeSelectorProps) {
  return (
    <label className="block text-sm font-medium text-white/90">
      Judge Model
      <select
        value={value}
        onChange={event => onChange(event.target.value)}
        className="mt-1.5 block w-full rounded-lg bg-[#0a0a0a] border border-white/10 text-white/90 p-3 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
      >
        {categories.length === 0 && (
          <option value="">No judge available</option>
        )}
        {categories.map(category => (
          <optgroup key={category.category} label={category.category}>
            {category.models.map(model => (
              <option key={model.value} value={model.value}>
                {model.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
