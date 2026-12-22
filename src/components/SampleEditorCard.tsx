import React, { useEffect, useRef, useState } from "react";
import {
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from "lucide-react";
import type { Translations } from "../i18n";
import type { SampleEditInfo } from "../types";

export interface SampleEditorCardProps {
  t: Translations;
  slot: number;
  fileName: string;
  info: SampleEditInfo | null;
  playing: boolean;
  busy: boolean;
  disabled: boolean;
  onPlay: () => void;
  onReRecord: () => void;
  onDelete: () => void;
  onTrim: (startMs: number, endMs: number) => void;
  onAutoTrim: () => void;
  onDenoise: () => void;
  onReset: () => void;
}

const MIN_SELECTION_MS = 40;

function formatDuration(ms: number, unitMs: string, unitSec: string): string {
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)} ${unitSec}`;
  }
  return `${Math.round(ms)} ${unitMs}`;
}

export const SampleEditorCard: React.FC<SampleEditorCardProps> = ({
  t,
  slot,
  fileName,
  info,
  playing,
  busy,
  disabled,
  onPlay,
  onReRecord,
  onDelete,
  onTrim,
  onAutoTrim,
  onDenoise,
  onReset,
}) => {
  const durationMs = info?.durationMs ?? 0;
  const [startMs, setStartMs] = useState(0);
  const [endMs, setEndMs] = useState(durationMs);
  const [dragging, setDragging] = useState<"start" | "end" | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setStartMs(0);
    setEndMs(info?.durationMs ?? 0);
  }, [fileName, info?.durationMs, info?.waveform]);

  const controlsLocked = busy || disabled;
  const waveform = info?.waveform ?? [];
  const safeDuration = Math.max(durationMs, 1);
  const startPct = Math.max(0, Math.min(100, (startMs / safeDuration) * 100));
  const endPct = Math.max(startPct, Math.min(100, (endMs / safeDuration) * 100));
  const minGap = Math.min(MIN_SELECTION_MS, durationMs);
  const canTrim =
    durationMs > minGap &&
    (startMs >= 10 || durationMs - endMs >= 10) &&
    endMs - startMs >= minGap;

  const clientXToMs = (clientX: number): number => {
    const el = trackRef.current;
    if (!el || durationMs <= 0) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(ratio * durationMs);
  };

  const handlePointerDown = (handle: "start" | "end") => (e: React.PointerEvent<HTMLDivElement>) => {
    if (controlsLocked || durationMs <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(handle);
    const ms = clientXToMs(e.clientX);
    if (handle === "start") {
      setStartMs(Math.max(0, Math.min(ms, endMs - minGap)));
    } else {
      setEndMs(Math.min(durationMs, Math.max(ms, startMs + minGap)));
    }
  };

  const handlePointerMove = (handle: "start" | "end") => (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging !== handle || durationMs <= 0) return;
    e.preventDefault();
    const ms = clientXToMs(e.clientX);
    if (handle === "start") {
      setStartMs(Math.max(0, Math.min(ms, endMs - minGap)));
    } else {
      setEndMs(Math.min(durationMs, Math.max(ms, startMs + minGap)));
    }
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(null);
  };

  return (
    <div className="rounded-xl bg-white/[0.045] border border-white/10 p-2.5 space-y-2">
      {/* Header row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs text-white/85">
          <span className="shrink-0 rounded-md bg-[#BF5AF2]/20 border border-[#BF5AF2]/35 px-1.5 py-0.5 text-[10px] font-bold text-[#DA8FFF]">
            {t.modal.sampleTakeLabel(slot)}
          </span>
          {info ? (
            <span className="font-mono text-[10px] text-white/60">
              {formatDuration(info.durationMs, t.modal.unitMs, t.modal.unitSec)}
            </span>
          ) : (
            <Loader2 className="h-3 w-3 animate-spin text-white/40" />
          )}
          {canTrim && (
            <span className="truncate font-mono text-[10px] text-[#64D2FF]">
              {formatDuration(startMs, t.modal.unitMs, t.modal.unitSec)}–
              {formatDuration(endMs, t.modal.unitMs, t.modal.unitSec)}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            title={playing ? t.modal.stopSampleTooltip : t.modal.playSampleTooltip}
            onClick={onPlay}
            className={`rounded-lg border p-1.5 disabled:opacity-40 cursor-pointer ${
              playing
                ? "bg-[#30D158]/25 border-[#30D158]/50 text-[#30D158]"
                : "bg-white/[0.07] hover:bg-white/[0.15] border-white/12 text-white/80"
            }`}
          >
            {playing ? <Square className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            disabled={controlsLocked}
            title={t.modal.reRecordTooltip}
            onClick={onReRecord}
            className="rounded-lg bg-white/[0.07] hover:bg-white/[0.15] border border-white/12 p-1.5 text-white/75 disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={controlsLocked}
            title={t.modal.deleteSampleTooltip}
            onClick={onDelete}
            className="rounded-lg bg-white/[0.07] hover:bg-[#FF453A]/20 border border-white/12 hover:border-[#FF453A]/40 p-1.5 text-white/65 hover:text-[#FF6961] disabled:opacity-40 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Waveform trim track */}
      <div className="space-y-1">
        <div
          ref={trackRef}
          className="relative h-12 w-full select-none touch-none overflow-visible rounded-lg bg-black/45 border border-white/10 px-1.5 flex items-center"
        >
          {/* Selected window tint */}
          {durationMs > 0 && (
            <div
              className="pointer-events-none absolute top-0 bottom-0 rounded-md bg-[#BF5AF2]/12 border-y border-[#DA8FFF]/25"
              style={{
                left: `${startPct}%`,
                width: `${Math.max(0, endPct - startPct)}%`,
              }}
            />
          )}

          {/* Bars */}
          <div className="relative z-10 flex h-9 w-full items-center gap-[1px]">
            {waveform.length > 0 ? (
              waveform.map((amp, idx) => {
                const posPct = waveform.length > 1 ? (idx / (waveform.length - 1)) * 100 : 50;
                const inside = posPct >= startPct && posPct <= endPct;
                const barH = Math.max(8, Math.min(100, Math.round(amp * 100)));
                return (
                  <div
                    key={idx}
                    className={`flex-1 rounded-full transition-opacity duration-75 ${
                      inside
                        ? "bg-gradient-to-t from-[#BF5AF2] via-[#DA8FFF] to-[#64D2FF]"
                        : "bg-white/20"
                    }`}
                    style={{ height: `${barH}%` }}
                  />
                );
              })
            ) : (
              <div className="flex w-full items-center justify-center text-[10px] text-white/35">
                {info ? "—" : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              </div>
            )}
          </div>

          {/* Start handle */}
          {durationMs > 0 && (
            <div
              role="slider"
              aria-label="Trim start"
              aria-valuemin={0}
              aria-valuemax={Math.max(0, endMs - minGap)}
              aria-valuenow={startMs}
              onPointerDown={handlePointerDown("start")}
              onPointerMove={handlePointerMove("start")}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
              className="absolute top-[-3px] bottom-[-3px] z-20 flex w-3 -translate-x-1/2 items-center justify-center cursor-ew-resize group"
              style={{ left: `${startPct}%` }}
            >
              <div
                className={`h-full w-[2px] rounded-full ${
                  dragging === "start" ? "bg-[#64D2FF] shadow-[0_0_8px_#64D2FF]" : "bg-[#64D2FF]/90 group-hover:bg-white"
                }`}
              />
              <div className="absolute h-4 w-2 rounded-sm bg-[#64D2FF] border border-white/60 shadow" />
            </div>
          )}

          {/* End handle */}
          {durationMs > 0 && (
            <div
              role="slider"
              aria-label="Trim end"
              aria-valuemin={Math.min(durationMs, startMs + minGap)}
              aria-valuemax={durationMs}
              aria-valuenow={endMs}
              onPointerDown={handlePointerDown("end")}
              onPointerMove={handlePointerMove("end")}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
              className="absolute top-[-3px] bottom-[-3px] z-20 flex w-3 -translate-x-1/2 items-center justify-center cursor-ew-resize group"
              style={{ left: `${endPct}%` }}
            >
              <div
                className={`h-full w-[2px] rounded-full ${
                  dragging === "end" ? "bg-[#DA8FFF] shadow-[0_0_8px_#DA8FFF]" : "bg-[#DA8FFF]/90 group-hover:bg-white"
                }`}
              />
              <div className="absolute h-4 w-2 rounded-sm bg-[#DA8FFF] border border-white/60 shadow" />
            </div>
          )}
        </div>

        {durationMs > 0 && (
          <div className="flex items-center justify-between gap-2 px-0.5 font-mono text-[9px] text-white/40">
            <span className="shrink-0">{formatDuration(startMs, t.modal.unitMs, t.modal.unitSec)}</span>
            <span className="truncate text-center font-sans text-[9px] text-white/35">
              {t.modal.sampleEditorHint}
            </span>
            <span className="shrink-0">{formatDuration(endMs, t.modal.unitMs, t.modal.unitSec)}</span>
          </div>
        )}
      </div>

      {/* Mini editor action buttons */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={controlsLocked || !canTrim}
          onClick={() => onTrim(startMs, endMs)}
          className="inline-flex items-center gap-1 rounded-lg bg-[#0A84FF]/18 hover:bg-[#0A84FF]/30 border border-[#0A84FF]/35 px-2 py-1 text-[10px] font-semibold text-[#8EC5FF] disabled:opacity-35 cursor-pointer"
        >
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Scissors className="h-3 w-3" />}
          <span>{t.modal.trimBtn}</span>
        </button>

        <button
          type="button"
          disabled={controlsLocked || !info}
          onClick={onAutoTrim}
          className="inline-flex items-center gap-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/12 px-2 py-1 text-[10px] font-semibold text-white/80 hover:text-white disabled:opacity-35 cursor-pointer"
        >
          <Wand2 className="h-3 w-3" />
          <span>{t.modal.autoTrimBtn}</span>
        </button>

        <button
          type="button"
          disabled={controlsLocked || !info}
          onClick={onDenoise}
          className="inline-flex items-center gap-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/12 px-2 py-1 text-[10px] font-semibold text-white/80 hover:text-white disabled:opacity-35 cursor-pointer"
        >
          <Sparkles className="h-3 w-3" />
          <span>{t.modal.denoiseBtn}</span>
        </button>

        {info?.hasBackup && (
          <button
            type="button"
            disabled={controlsLocked}
            onClick={onReset}
            className="ml-auto inline-flex items-center gap-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 px-2 py-1 text-[10px] font-medium text-white/75 disabled:opacity-35 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{t.modal.resetSampleBtn}</span>
          </button>
        )}
      </div>
    </div>
  );
};
