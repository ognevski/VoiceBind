import React, { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AudioLines, Cpu, Globe, Mic, MicOff, Radio, Zap } from "lucide-react";
import type { Translations } from "../i18n";
import type {
  EngineStatusEvent,
  LocalEngineId,
  ModelPrecision,
  RecognitionPriority,
  SttMode,
  VoiceLevelEvent,
} from "../types";

interface StatusDockProps {
  t: Translations;
  listening: boolean;
  noiseGateRms: number;
  sttMode: SttMode;
  localEngine: LocalEngineId;
  enginePrecisions: Record<string, ModelPrecision>;
  recognitionPriority?: RecognitionPriority;
  status: EngineStatusEvent | null;
  lastPartial: string;
  onToggleListening: () => void;
}

const BAR_WEIGHTS = [0.35, 0.55, 0.8, 1.0, 0.9, 0.65, 0.95, 0.75, 0.5, 0.85, 0.6, 0.4];

export const StatusDock: React.FC<StatusDockProps> = ({
  t,
  listening,
  noiseGateRms,
  sttMode,
  localEngine,
  enginePrecisions,
  recognitionPriority = "speech_first",
  status,
  lastPartial,
  onToggleListening,
}) => {
  const [voiceLevel, setVoiceLevel] = useState<VoiceLevelEvent>({
    rms: 0,
    threshold: noiseGateRms,
    aboveGate: false,
    listening: false,
  });

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void listen<VoiceLevelEvent>("voice_level", (ev) => {
      if (!cancelled) {
        setVoiceLevel(ev.payload);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!listening) {
      setVoiceLevel((prev) =>
        prev.rms === 0 && !prev.aboveGate && !prev.listening
          ? prev
          : { ...prev, rms: 0, aboveGate: false, listening: false }
      );
    }
  }, [listening]);

  const normLevel = Math.min(1, Math.pow(voiceLevel.rms / 0.14, 0.65));
  const normGate = Math.min(0.95, Math.pow(noiseGateRms / 0.14, 0.65));
  const aboveGate = listening && voiceLevel.aboveGate;
  const activePrecision: ModelPrecision =
    enginePrecisions?.[localEngine] === "fp32" ? "fp32" : "int8";

  const engineBadge = (() => {
    if (recognitionPriority === "sound_only") {
      return {
        label: t.dock.soundOnlyLabel,
        icon: <AudioLines className="h-3.5 w-3.5 text-[#FF9F0A]" />,
        hint: t.dock.soundOnlyHint,
      };
    }
    if (sttMode === "local") {
      return {
        label: "Sherpa Local",
        icon: <Cpu className="h-3.5 w-3.5 text-[#64D2FF]" />,
        hint: t.dock.offlineEngine(localEngine, activePrecision),
      };
    }
    if (sttMode === "deepgram") {
      return {
        label: "Deepgram Live",
        icon: <Radio className="h-3.5 w-3.5 text-[#30D158]" />,
        hint: t.dock.deepgramHint,
      };
    }
    return {
      label: "Groq API",
      icon: <Globe className="h-3.5 w-3.5 text-[#BF5AF2]" />,
      hint: t.dock.groqHint,
    };
  })();

  const hasError = Boolean(status && !status.ready && status.error);

  return (
    <footer className="mx-5 mb-4 mt-2 flex justify-center">
      <div className="liquid-glass flex w-full max-w-4xl items-center justify-between gap-4 rounded-3xl px-4 py-2.5">
        {/* Left: Live voice level + Noise Gate marker */}
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <div className="flex items-center gap-1 h-8 px-1.5 rounded-xl bg-black/30 border border-white/10">
            {BAR_WEIGHTS.map((w, idx) => {
              const scaleY = listening
                ? Math.max(0.16, Math.min(1, (normLevel * w * 115 + (aboveGate ? 14 : 4)) / 100))
                : 0.16;
              return (
                <span
                  key={idx}
                  className={`h-full w-1 origin-bottom rounded-full transition-transform duration-75 ${
                    aboveGate
                      ? "bg-gradient-to-t from-[#30D158] to-[#64D2FF]"
                      : listening
                        ? "bg-white/35"
                        : "bg-white/15"
                  }`}
                  style={{ transform: `scaleY(${scaleY})` }}
                />
              );
            })}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="truncate font-medium text-white/75">
                {hasError ? (
                  <span className="text-[#FF453A]">{status?.error}</span>
                ) : lastPartial ? (
                  <span className="text-[#64D2FF]">«{lastPartial}»</span>
                ) : listening ? (
                  aboveGate ? (
                    <span className="text-[#30D158]">{t.dock.speechAboveGate}</span>
                  ) : (
                    <span className="text-white/55">
                      {t.dock.waitingCommand} ({status?.deviceName || t.dock.microphoneFallback})
                    </span>
                  )
                ) : (
                  <span className="text-white/50">{t.dock.pressListenHint}</span>
                )}
              </span>
              <span className="shrink-0 tabular-nums text-[10px] text-white/40">
                RMS {(voiceLevel.rms * 1000).toFixed(0)} / {(noiseGateRms * 1000).toFixed(0)}
              </span>
            </div>

            {/* Linear Noise Gate meter with threshold marker */}
            <div className="relative mt-1.5 h-2 w-full overflow-hidden rounded-full bg-black/40 border border-white/10">
              <div
                className={`h-full w-full origin-left rounded-full transition-transform duration-75 ${
                  aboveGate
                    ? "bg-gradient-to-r from-[#0A84FF] via-[#30D158] to-[#64D2FF]"
                    : "bg-white/25"
                }`}
                style={{ transform: `scaleX(${listening ? normLevel : 0})` }}
              />
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-[#FFD60A] shadow-[0_0_8px_rgba(255,214,10,0.9)]"
                style={{ left: `${normGate * 100}%` }}
                title={`${t.dock.noiseGateTooltip}: ${noiseGateRms.toFixed(3)}`}
              />
            </div>
          </div>
        </div>

        {/* Middle: Active STT Engine pill */}
        <div className="hidden md:flex items-center gap-2 rounded-2xl bg-white/[0.06] border border-white/15 px-3 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]">
          {engineBadge.icon}
          <div className="leading-tight">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <span>{engineBadge.label}</span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  hasError
                    ? "bg-[#FF453A] shadow-[0_0_6px_#FF453A]"
                    : listening
                      ? "bg-[#30D158] shadow-[0_0_6px_#30D158]"
                      : "bg-white/35"
                }`}
              />
            </div>
            <div className="text-[10px] text-white/45">{engineBadge.hint}</div>
          </div>
        </div>

        {/* Right: Primary Start / Pause Listening Pill */}
        <button
          type="button"
          onClick={onToggleListening}
          className={`btn-listen-pill flex shrink-0 items-center gap-2 rounded-2xl px-5 py-2.5 text-sm font-semibold cursor-pointer border ${
            listening
              ? "listen-btn-active bg-gradient-to-b from-[#34C759] to-[#248A3D] text-white border-[#86EFAC]/50"
              : "bg-gradient-to-b from-[#0A84FF]/90 to-[#0060DF]/90 hover:from-[#1A8EFF] hover:to-[#0A74FF] text-white border-white/25 shadow-[0_10px_28px_-6px_rgba(10,132,255,0.55),inset_0_1px_1px_rgba(255,255,255,0.35)]"
          }`}
        >
          {listening ? (
            <>
              <Mic className="h-4 w-4" />
              <span>{t.dock.listening}</span>
              <Zap className="h-3.5 w-3.5 text-white/90" />
            </>
          ) : (
            <>
              <MicOff className="h-4 w-4" />
              <span>{t.dock.listen}</span>
            </>
          )}
        </button>
      </div>
    </footer>
  );
};
