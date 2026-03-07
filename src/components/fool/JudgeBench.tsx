"use client";

import { useId, useState } from "react";
import {
  BYOK_PROVIDERS,
  byokProvider,
  type ByokProviderId,
} from "@/lib/fool/providers";
import { MAX_JUDGES } from "@/lib/fool/schema";
import type { ModelCategory } from "@/lib/models";

export type JudgeSlot =
  | { uid: string; source: "server"; model: string }
  | { uid: string; source: "byok"; provider: ByokProviderId; model: string };

export type KeyRing = Partial<Record<ByokProviderId, string>>;

export function slotLabel(slot: JudgeSlot): string {
  return slot.source === "server"
    ? slot.model
    : `${slot.model} (${byokProvider(slot.provider).label}, your key)`;
}

interface JudgeBenchProps {
  categories: ModelCategory[];
  slots: JudgeSlot[];
  keys: KeyRing;
  remember: boolean;
  disabled: boolean;
  onSlotsChange: (slots: JudgeSlot[]) => void;
  onKeysChange: (keys: KeyRing) => void;
  onRememberChange: (remember: boolean) => void;
}

const field =
  "block w-full rounded-md border border-white/10 bg-black/40 px-3 py-2 text-sm text-white/90 placeholder:text-white/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#7aa7ff]/60";

export function JudgeBench({
  categories,
  slots,
  keys,
  remember,
  disabled,
  onSlotsChange,
  onKeysChange,
  onRememberChange,
}: JudgeBenchProps) {
  const ids = useId();
  const [provider, setProvider] = useState<ByokProviderId>("openrouter");
  const [model, setModel] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [listState, setListState] = useState<string | null>(null);
  const full = slots.length >= MAX_JUDGES;
  const key = keys[provider] ?? "";
  const meta = byokProvider(provider);

  const isOn = (value: string) =>
    slots.some(s => s.source === "server" && s.model === value);

  const toggleServer = (value: string) => {
    if (isOn(value)) {
      onSlotsChange(
        slots.filter(s => !(s.source === "server" && s.model === value))
      );
    } else if (!full) {
      onSlotsChange([
        ...slots,
        { uid: `server:${value}`, source: "server", model: value },
      ]);
    }
  };

  const loadModels = async () => {
    setListState("Loading models...");
    try {
      const response = await fetch("/api/fool/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, apiKey: key }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setModels(data.models);
      setListState(
        `${data.models.length} models found. Start typing to search.`
      );
    } catch (error) {
      setModels([]);
      setListState(
        error instanceof Error && error.message
          ? error.message
          : "Could not list models. Type the model ID instead."
      );
    }
  };

  const addByok = () => {
    const id = model.trim();
    if (!id || !key || full) return;
    const uid = `byok:${provider}:${id}`;
    if (slots.some(s => s.uid === uid)) return;
    onSlotsChange([...slots, { uid, source: "byok", provider, model: id }]);
    setModel("");
  };

  const forgetKey = () => {
    const next = { ...keys };
    delete next[provider];
    onKeysChange(next);
    onSlotsChange(
      slots.filter(s => !(s.source === "byok" && s.provider === provider))
    );
    setModels([]);
    setListState(null);
  };

  return (
    <fieldset disabled={disabled} className="space-y-6">
      <legend className="text-lg font-semibold text-white/90">
        The judges
      </legend>
      <p className="-mt-3 text-sm text-white/55">
        Pick up to {MAX_JUDGES}. Each one grades both answers, so you can see
        which judges a trick works on.
      </p>

      {categories.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-medium text-white/80">
            Free judges on this site
          </h3>
          {categories.map(category => (
            <div key={category.category} className="flex flex-wrap gap-2">
              {category.models.slice(0, 4).map(({ value }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={isOn(value)}
                  onClick={() => toggleServer(value)}
                  disabled={!isOn(value) && full}
                  className="rounded-full border border-white/10 px-3 py-1.5 text-sm text-white/70 transition-colors hover:border-white/30 hover:text-white disabled:opacity-35 aria-pressed:border-[#7aa7ff] aria-pressed:bg-[#7aa7ff]/15 aria-pressed:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7aa7ff]/60"
                >
                  {value}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}

      <div className="space-y-3 rounded-lg border border-white/10 bg-white/[0.02] p-4">
        <h3 className="text-sm font-medium text-white/80">
          Add a judge with your own key
        </h3>
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <label className="text-xs text-white/55" htmlFor={`${ids}-provider`}>
            Provider
            <select
              id={`${ids}-provider`}
              value={provider}
              onChange={event => {
                setProvider(event.target.value as ByokProviderId);
                setModels([]);
                setListState(null);
              }}
              className={`${field} mt-1`}
            >
              {BYOK_PROVIDERS.map(p => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-white/55" htmlFor={`${ids}-key`}>
            API key
            <input
              id={`${ids}-key`}
              type="password"
              autoComplete="off"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
              value={key}
              placeholder={`Paste your ${meta.label} key`}
              onChange={event =>
                onKeysChange({ ...keys, [provider]: event.target.value.trim() })
              }
              className={`${field} mt-1 font-mono`}
            />
          </label>
        </div>
        <p className="text-xs text-white/45">
          {"note" in meta ? `${meta.note} ` : ""}
          <a
            href={meta.keysUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="text-[#7aa7ff] underline underline-offset-2"
          >
            Get a {meta.label} key
          </a>
        </p>

        <div className="flex flex-wrap items-end gap-2">
          <label
            className="min-w-[12rem] flex-1 text-xs text-white/55"
            htmlFor={`${ids}-model`}
          >
            Model ID
            <input
              id={`${ids}-model`}
              list={`${ids}-models`}
              value={model}
              placeholder="Load the list, or type an ID"
              onChange={event => setModel(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addByok();
                }
              }}
              className={`${field} mt-1`}
            />
            <datalist id={`${ids}-models`}>
              {models.map(id => (
                <option key={id} value={id} />
              ))}
            </datalist>
          </label>
          <button
            type="button"
            onClick={loadModels}
            disabled={!key}
            className="rounded-md border border-white/10 px-3 py-2 text-sm text-white/80 hover:bg-white/5 disabled:opacity-35"
          >
            Load models
          </button>
          <button
            type="button"
            onClick={addByok}
            disabled={!key || !model.trim() || full}
            className="rounded-md bg-[#7aa7ff] px-3 py-2 text-sm font-medium text-black hover:bg-[#9bbcff] disabled:opacity-35"
          >
            Add judge
          </button>
        </div>
        {listState && (
          <p role="status" className="text-xs text-white/50">
            {listState}
          </p>
        )}

        <div className="space-y-2 border-t border-white/5 pt-3 text-xs text-white/50">
          <p>
            Your key stays in this browser tab. It is sent only with your own
            judge requests to this site&apos;s server, which passes it straight
            to {meta.label} and does not store or log it.
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex items-center gap-2 text-white/70">
              <input
                type="checkbox"
                checked={remember}
                onChange={event => onRememberChange(event.target.checked)}
                className="accent-[#7aa7ff]"
              />
              Keep my keys until I close this tab
            </label>
            {key && (
              <button
                type="button"
                onClick={forgetKey}
                className="text-[#ff8a98] underline underline-offset-2"
              >
                Forget my {meta.label} key
              </button>
            )}
          </div>
        </div>
      </div>

      {slots.length > 0 && (
        <ul aria-label="Chosen judges" className="flex flex-wrap gap-2">
          {slots.map(slot => (
            <li
              key={slot.uid}
              className="flex items-center gap-2 rounded-full bg-white/[0.06] py-1 pl-3 pr-1 text-sm text-white/85"
            >
              {slotLabel(slot)}
              <button
                type="button"
                aria-label={`Remove ${slotLabel(slot)}`}
                onClick={() =>
                  onSlotsChange(slots.filter(s => s.uid !== slot.uid))
                }
                className="grid h-6 w-6 place-items-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
