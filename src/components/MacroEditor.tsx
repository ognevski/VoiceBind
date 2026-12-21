import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Keyboard,
  Plus,
  Radio,
  Trash2,
  Zap,
} from "lucide-react";
import type { Translations } from "../i18n";
import type { MacroStep } from "../types";

export const DEFAULT_MACRO_HOLD_MIN = 22;
export const DEFAULT_MACRO_HOLD_MAX = 32;
export const DEFAULT_MACRO_DELAY_MIN = 25;
export const DEFAULT_MACRO_DELAY_MAX = 35;

export function formatMacroChain(steps: MacroStep[]): string {
  return steps
    .map((s) => s.key.trim().toUpperCase())
    .filter(Boolean)
    .join(" → ");
}

interface MacroEditorProps {
  t: Translations;
  steps: MacroStep[];
  onChange: (steps: MacroStep[]) => void;
  codeToKeyName: (code: string, key: string) => string | null;
  isModifierCode: (code: string) => boolean;
  onRecordingChange?: (active: boolean) => void;
}

export const MacroEditor: React.FC<MacroEditorProps> = ({
  t,
  steps,
  onChange,
  codeToKeyName,
  isModifierCode,
  onRecordingChange,
}) => {
  const [bulkHoldMin, setBulkHoldMin] = useState(String(DEFAULT_MACRO_HOLD_MIN));
  const [bulkHoldMax, setBulkHoldMax] = useState(String(DEFAULT_MACRO_HOLD_MAX));
  const [bulkDelayMin, setBulkDelayMin] = useState(String(DEFAULT_MACRO_DELAY_MIN));
  const [bulkDelayMax, setBulkDelayMax] = useState(String(DEFAULT_MACRO_DELAY_MAX));

  const [capturingIndex, setCapturingIndex] = useState<number | null>(null);
  const [recordingChain, setRecordingChain] = useState(false);

  useEffect(() => {
    onRecordingChange?.(recordingChain || capturingIndex !== null);
    return () => {
      onRecordingChange?.(false);
    };
  }, [recordingChain, capturingIndex, onRecordingChange]);

  const parseBulkTiming = () => {
    const hMin = Math.max(15, Math.min(60000, Math.round(Number(bulkHoldMin) || DEFAULT_MACRO_HOLD_MIN)));
    const hMaxRaw = bulkHoldMax.trim();
    const hMaxNum = hMaxRaw ? Math.round(Number(hMaxRaw)) : NaN;
    const hMax = Number.isFinite(hMaxNum) && hMaxNum > hMin ? Math.min(60000, hMaxNum) : null;

    const dMin = Math.max(0, Math.min(60000, Math.round(Number(bulkDelayMin) || 0)));
    const dMaxRaw = bulkDelayMax.trim();
    const dMaxNum = dMaxRaw ? Math.round(Number(dMaxRaw)) : NaN;
    const dMax = Number.isFinite(dMaxNum) && dMaxNum > dMin ? Math.min(60000, dMaxNum) : null;

    return { holdMs: hMin, holdMaxMs: hMax, delayAfterMs: dMin, delayAfterMaxMs: dMax };
  };

  useEffect(() => {
    if (!recordingChain && capturingIndex === null) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.code === "Escape") {
        setRecordingChain(false);
        setCapturingIndex(null);
        return;
      }

      if (e.repeat) return;
      if (isModifierCode(e.code)) return;

      const mainKey = codeToKeyName(e.code, e.key);
      if (!mainKey) return;

      const mods: string[] = [];
      if (e.ctrlKey) mods.push("ctrl");
      if (e.shiftKey) mods.push("shift");
      if (e.altKey) mods.push("alt");
      if (e.metaKey) mods.push("win");
      const combo = [...mods, mainKey].join("+");

      if (recordingChain) {
        if (steps.length >= 64) {
          setRecordingChain(false);
          return;
        }
        const defaults = parseBulkTiming();
        onChange([...steps, { key: combo, ...defaults }]);
      } else if (capturingIndex !== null) {
        const next = steps.map((s, idx) =>
          idx === capturingIndex ? { ...s, key: combo } : s
        );
        onChange(next);
        setCapturingIndex(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [recordingChain, capturingIndex, steps, onChange, codeToKeyName, isModifierCode, bulkHoldMin, bulkHoldMax, bulkDelayMin, bulkDelayMax]);

  const handleAddKey = () => {
    if (steps.length >= 64) return;
    setRecordingChain(false);
    const defaults = parseBulkTiming();
    const nextIdx = steps.length;
    onChange([...steps, { key: "q", ...defaults }]);
    setCapturingIndex(nextIdx);
  };

  const handleApplyToAll = () => {
    const timing = parseBulkTiming();
    onChange(steps.map((s) => ({ ...s, ...timing })));
  };

  const updateStep = (index: number, patch: Partial<MacroStep>) => {
    onChange(steps.map((s, idx) => (idx === index ? { ...s, ...patch } : s)));
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    onChange(next);
    if (capturingIndex === index) setCapturingIndex(target);
    else if (capturingIndex === target) setCapturingIndex(index);
  };

  const deleteStep = (index: number) => {
    onChange(steps.filter((_, idx) => idx !== index));
    if (capturingIndex === index) setCapturingIndex(null);
    else if (capturingIndex !== null && capturingIndex > index) {
      setCapturingIndex(capturingIndex - 1);
    }
  };

  const chainPreview = formatMacroChain(steps);

  return (
    <div className="rounded-2xl bg-black/25 border border-[#FF9F0A]/25 p-3.5 space-y-3">
      {/* Apply timings to all steps panel */}
      <div className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-white/85">
            {t.modal.macroBulkTitle}
          </span>
          <button
            type="button"
            disabled={steps.length === 0}
            onClick={handleApplyToAll}
            className="rounded-lg bg-[#FF9F0A]/20 hover:bg-[#FF9F0A]/32 border border-[#FF9F0A]/45 px-2.5 py-1 text-[10px] font-semibold text-[#FFD08A] disabled:opacity-35 cursor-pointer"
          >
            {t.modal.macroApplyAllBtn}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[10px]">
          <div className="space-y-1">
            <span className="text-white/55">{t.modal.macroHoldRangeLabel}</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={15}
                max={60000}
                value={bulkHoldMin}
                onChange={(e) => setBulkHoldMin(e.target.value)}
                placeholder={t.modal.macroMinPlaceholder}
                className="w-full rounded-lg bg-black/40 border border-white/12 px-2 py-1 font-mono text-[11px] text-white focus:border-[#FF9F0A] focus:outline-none"
              />
              <span className="text-white/35">–</span>
              <input
                type="number"
                min={15}
                max={60000}
                value={bulkHoldMax}
                onChange={(e) => setBulkHoldMax(e.target.value)}
                placeholder={t.modal.macroMaxPlaceholder}
                className="w-full rounded-lg bg-black/40 border border-white/12 px-2 py-1 font-mono text-[11px] text-white placeholder:text-white/25 focus:border-[#FF9F0A] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-white/55">{t.modal.macroDelayRangeLabel}</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={60000}
                value={bulkDelayMin}
                onChange={(e) => setBulkDelayMin(e.target.value)}
                placeholder={t.modal.macroMinPlaceholder}
                className="w-full rounded-lg bg-black/40 border border-white/12 px-2 py-1 font-mono text-[11px] text-white focus:border-[#FF9F0A] focus:outline-none"
              />
              <span className="text-white/35">–</span>
              <input
                type="number"
                min={0}
                max={60000}
                value={bulkDelayMax}
                onChange={(e) => setBulkDelayMax(e.target.value)}
                placeholder={t.modal.macroMaxPlaceholder}
                className="w-full rounded-lg bg-black/40 border border-white/12 px-2 py-1 font-mono text-[11px] text-white placeholder:text-white/25 focus:border-[#FF9F0A] focus:outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Controls row: + Add Key | Quick Chain Record | Clear */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleAddKey}
          className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5 text-[#FFD08A]" />
          <span>{t.modal.macroAddKeyBtn}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setCapturingIndex(null);
            setRecordingChain((v) => !v);
          }}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold border cursor-pointer ${
            recordingChain
              ? "bg-[#FF453A]/90 border-[#FF6961]/75 text-white shadow-[0_0_16px_rgba(255,69,58,0.5)]"
              : "bg-gradient-to-b from-[#FF9F0A]/28 to-[#FF9F0A]/14 hover:from-[#FF9F0A]/40 hover:to-[#FF9F0A]/22 border-[#FF9F0A]/50 text-[#FFD08A]"
          }`}
        >
          <Radio className={`h-3.5 w-3.5 ${recordingChain ? "animate-pulse" : ""}`} />
          <span>
            {recordingChain ? t.modal.macroStopRecordBtn : t.modal.macroQuickRecordBtn}
          </span>
        </button>

        {steps.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setCapturingIndex(null);
              setRecordingChain(false);
              onChange([]);
            }}
            className="ml-auto rounded-xl bg-white/[0.05] hover:bg-[#FF453A]/18 border border-white/10 hover:border-[#FF453A]/35 px-2.5 py-1.5 text-[11px] font-medium text-white/60 hover:text-[#FF6961] cursor-pointer"
          >
            {t.modal.macroClearBtn}
          </button>
        )}
      </div>

      {recordingChain && (
        <div className="rounded-xl bg-[#FF453A]/12 border border-[#FF453A]/35 px-3 py-1.5 text-[11px] text-[#FF8B84]">
          {t.modal.macroRecordingHint}
        </div>
      )}

      {/* Preview chain badge */}
      {chainPreview && (
        <div className="flex items-center gap-2 rounded-xl bg-[#FF9F0A]/10 border border-[#FF9F0A]/25 px-3 py-1.5">
          <Zap className="h-3.5 w-3.5 shrink-0 text-[#FF9F0A]" />
          <span className="truncate font-mono text-xs font-bold text-[#FFD08A]">
            {chainPreview}
          </span>
        </div>
      )}

      {/* Steps list */}
      {steps.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/15 py-5 text-center text-xs text-white/45">
          {t.modal.macroEmptyHint}
        </div>
      ) : (
        <div className="custom-scroll max-h-56 overflow-y-auto pr-0.5 space-y-1.5">
          {steps.map((step, idx) => {
            const isCap = capturingIndex === idx;
            return (
              <div
                key={idx}
                className="flex flex-wrap items-center gap-2 rounded-xl bg-white/[0.045] border border-white/10 px-2.5 py-2"
              >
                <span className="w-5 shrink-0 text-center font-mono text-[10px] font-semibold text-white/40">
                  {idx + 1}
                </span>

                {/* Clickable Key capture button */}
                <button
                  type="button"
                  onClick={() => {
                    setRecordingChain(false);
                    setCapturingIndex(isCap ? null : idx);
                  }}
                  title={t.modal.macroCaptureStepTooltip}
                  className={`inline-flex min-w-[66px] items-center justify-center gap-1 rounded-lg border px-2 py-1 font-mono text-xs font-bold uppercase cursor-pointer ${
                    isCap
                      ? "bg-[#0A84FF]/28 border-[#0A84FF] text-[#64D2FF] shadow-[0_0_12px_rgba(10,132,255,0.45)]"
                      : "bg-black/40 hover:bg-white/[0.1] border-white/20 text-white"
                  }`}
                >
                  <Keyboard className="h-3 w-3 shrink-0 opacity-65" />
                  <span>{isCap ? "…" : step.key || "?"}</span>
                </button>

                {/* Hold min-max */}
                <div className="flex items-center gap-1 text-[10px] text-white/50">
                  <span className="shrink-0">{t.modal.macroHoldShort}</span>
                  <input
                    type="number"
                    min={15}
                    max={60000}
                    value={step.holdMs}
                    onChange={(e) => {
                      const val = Math.max(15, Math.min(60000, Math.round(Number(e.target.value) || 15)));
                      updateStep(idx, {
                        holdMs: val,
                        holdMaxMs:
                          typeof step.holdMaxMs === "number" && step.holdMaxMs > val
                            ? step.holdMaxMs
                            : null,
                      });
                    }}
                    className="w-12 rounded-md bg-black/40 border border-white/12 px-1.5 py-0.5 text-center font-mono text-[10px] text-white focus:border-[#FF9F0A] focus:outline-none"
                  />
                  <span>–</span>
                  <input
                    type="number"
                    min={15}
                    max={60000}
                    value={step.holdMaxMs ?? ""}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      if (!raw) {
                        updateStep(idx, { holdMaxMs: null });
                        return;
                      }
                      const num = Math.round(Number(raw));
                      updateStep(idx, {
                        holdMaxMs: Number.isFinite(num) && num > 0 ? Math.min(60000, num) : null,
                      });
                    }}
                    placeholder="="
                    className="w-12 rounded-md bg-black/40 border border-white/12 px-1.5 py-0.5 text-center font-mono text-[10px] text-white placeholder:text-white/25 focus:border-[#FF9F0A] focus:outline-none"
                  />
                </div>

                {/* Delay after min-max */}
                <div className="flex items-center gap-1 text-[10px] text-white/50">
                  <span className="shrink-0">{t.modal.macroDelayShort}</span>
                  <input
                    type="number"
                    min={0}
                    max={60000}
                    value={step.delayAfterMs}
                    onChange={(e) => {
                      const val = Math.max(0, Math.min(60000, Math.round(Number(e.target.value) || 0)));
                      updateStep(idx, {
                        delayAfterMs: val,
                        delayAfterMaxMs:
                          typeof step.delayAfterMaxMs === "number" && step.delayAfterMaxMs > val
                            ? step.delayAfterMaxMs
                            : null,
                      });
                    }}
                    className="w-12 rounded-md bg-black/40 border border-white/12 px-1.5 py-0.5 text-center font-mono text-[10px] text-white focus:border-[#FF9F0A] focus:outline-none"
                  />
                  <span>–</span>
                  <input
                    type="number"
                    min={0}
                    max={60000}
                    value={step.delayAfterMaxMs ?? ""}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      if (!raw) {
                        updateStep(idx, { delayAfterMaxMs: null });
                        return;
                      }
                      const num = Math.round(Number(raw));
                      updateStep(idx, {
                        delayAfterMaxMs:
                          Number.isFinite(num) && num >= 0 ? Math.min(60000, num) : null,
                      });
                    }}
                    placeholder="="
                    className="w-12 rounded-md bg-black/40 border border-white/12 px-1.5 py-0.5 text-center font-mono text-[10px] text-white placeholder:text-white/25 focus:border-[#FF9F0A] focus:outline-none"
                  />
                </div>

                {/* Move up/down + delete */}
                <div className="ml-auto flex items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveStep(idx, -1)}
                    className="rounded-md bg-white/[0.06] hover:bg-white/[0.14] border border-white/10 p-1 text-white/65 disabled:opacity-25 cursor-pointer"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === steps.length - 1}
                    onClick={() => moveStep(idx, 1)}
                    className="rounded-md bg-white/[0.06] hover:bg-white/[0.14] border border-white/10 p-1 text-white/65 disabled:opacity-25 cursor-pointer"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteStep(idx)}
                    className="rounded-md bg-white/[0.06] hover:bg-[#FF453A]/20 border border-white/10 hover:border-[#FF453A]/40 p-1 text-white/60 hover:text-[#FF6961] cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p className="text-[10px] text-white/40">{t.modal.macroRandomHint}</p>
    </div>
  );
};
