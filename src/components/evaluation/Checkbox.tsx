"use client";

interface CheckboxProps {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onCheckedChange: () => void;
}

export function Checkbox({
  checked,
  label,
  disabled,
  onCheckedChange,
}: CheckboxProps) {
  return (
    <label className="flex items-center gap-2 cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={onCheckedChange}
        className="h-4 w-4 rounded accent-blue-500 disabled:opacity-50"
      />
      <span className="text-sm flex-1">{label}</span>
    </label>
  );
}
