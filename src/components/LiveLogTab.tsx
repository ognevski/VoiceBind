import React, { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Activity, AudioLines, Clock, Cpu, FileAudio, Flame, Layers, Loader2, Rocket, ShieldAlert, Trash2, Zap } from "lucide-react";
import type { Translations } from "../i18n";
import type { LogEntry, PipelineDiagnosticsEvent, UiLanguage } from "../types";

interface LiveLogTabProps {
  t: Translations;
  uiLanguage: UiLanguage;
  logs: LogEntry[];
  listening: boolean;
  testingWav?: boolean;
  wavTestMessage?: string | null;
  onTestWav?: () => void;
  onClear: () => void;
}

const formattedTimeCache = new Map<string, string>();
const MAX_TIME_CACHE = 512;

function formatTime(ts: number, uiLanguage: UiLanguage): string {
  const key = `${uiLanguage}:${ts}`;
  const cached = formattedTimeCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const d = new Date(ts);
  const base = d.toLocaleTimeString(uiLanguage === "en" ? "en-US" : "ru-RU", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const ms = String(d.getMilliseconds()).padStart(3, "0");
  const value = `${base}.${ms}`;
  if (formattedTimeCache.size >= MAX_TIME_CACHE) {
    const oldest = formattedTimeCache.keys().next().value;
    if (oldest !== undefined) formattedTimeCache.delete(oldest);
  }
  formattedTimeCache.set(key, value);
  return value;
}

export const LiveLogTab: React.FC<LiveLogTabProps> = ({
  t,
  uiLanguage,
  logs,
  listening,
  testingWav = false,
  wavTestMessage = null,
  onTestWav,
  onClear,
}) => {
  const [diagnostics, setDiagnostics] = useState<PipelineDiagnosticsEvent | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void listen<PipelineDiagnosticsEvent>("pipeline_diagnostics", (ev) => {
      if (!cancelled) {
        setDiagnostics(ev.payload);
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
  return (
    <div className="flex h-full flex-col gap-3.5 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-2xl bg-white/[0.06] border border-white/15 px-3.5 py-1.5 text-xs">
            <span
              className={`h-2 w-2 rounded-full ${
                listening ? "bg-[#30D158] shadow-[0_0_8px_#30D158]" : "bg-white/30"
              }`}
            />
            <span className="font-medium text-white/80">
              {listening ? t.log.streamActive : t.log.streamPaused}
            </span>
          </div>

          {diagnostics && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-black/30 border border-white/12 px-3 py-1 text-[11px] font-mono text-white/75">
              <span className="inline-flex items-center gap-1 text-[#64D2FF]">
                <Cpu className="h-3 w-3" />
                {t.log.diagDsp}: {diagnostics.dspEngineMs.toFixed(2)} {t.log.ms}
              </span>
              <span className="text-white/25">|</span>
              <span className="inline-flex items-center gap-1 text-[#30D158]">
                <Clock className="h-3 w-3" />
                {t.log.diagBuffer}: {diagnostics.bufferMs.toFixed(1)} {t.log.ms}
              </span>
              <span className="text-white/25">|</span>
              <span className="inline-flex items-center gap-1 text-[#FFD08A]">
                <Layers className="h-3 w-3" />
                {t.log.diagQueue}: {diagnostics.queueLen}
              </span>
              {(diagnostics.activeModeLabel.includes("DTW") ||
                (diagnostics.dtwTemplatesLoaded ?? 0) > 0 ||
                (diagnostics.bestDtwScore ?? 0) > 0) && (
                <>
                  <span className="text-white/25">|</span>
                  <span className="inline-flex items-center gap-1 text-[#DA8FFF]">
                    <AudioLines className="h-3 w-3" />
                    {(diagnostics.dtwTemplatesLoaded ?? 0) === 0
                      ? "DTW: 0"
                      : diagnostics.bestDtwName && (diagnostics.bestDtwScore ?? 0) > 0
                        ? `DTW: ${diagnostics.bestDtwName} ${Math.round((diagnostics.bestDtwScore ?? 0) * 100)}%`
                        : `DTW (${diagnostics.dtwTemplatesLoaded}): —`}
                  </span>
                </>
              )}
              {diagnostics.pttSuppressed && (
                <>
                  <span className="text-white/25">|</span>
                  <span className="inline-flex items-center gap-1 rounded-md bg-[#FF453A]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#FF6961]">
                    <ShieldAlert className="h-3 w-3" />
                    {t.log.diagPttMuted}
                  </span>
                </>
              )}
              {listening && !diagnostics.holdActive && (
                <>
                  <span className="text-white/25">|</span>
                  <span className="rounded-md bg-[#FF9F0A]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#FFD08A]">
                    {t.log.diagHoldWait}
                  </span>
                </>
              )}
            </div>
          )}

          <span className="text-xs text-white/40">{t.log.entriesCount(logs.length)}</span>
        </div>

        <div className="flex items-center gap-2">
          {onTestWav && (
            <button
              type="button"
              onClick={onTestWav}
              disabled={testingWav}
              className="flex items-center gap-1.5 rounded-xl bg-[#0A84FF]/18 hover:bg-[#0A84FF]/28 border border-[#64D2FF]/35 px-3 py-1.5 text-xs font-semibold text-[#7CE0FF] hover:text-white disabled:opacity-50 cursor-pointer"
            >
              {testingWav ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileAudio className="h-3.5 w-3.5" />
              )}
              <span>{testingWav ? t.log.testingWavLabel : t.log.testWavBtn}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClear}
            disabled={logs.length === 0}
            className="flex items-center gap-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] border border-white/15 px-3 py-1.5 text-xs font-medium text-white/75 hover:text-white disabled:opacity-40 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{t.log.clear}</span>
          </button>
        </div>
      </div>

      {wavTestMessage && (
        <div className="rounded-2xl bg-[#0A84FF]/14 border border-[#64D2FF]/30 px-3.5 py-2 text-xs text-[#9CE7FF]">
          {wavTestMessage}
        </div>
      )}

      <div className="liquid-glass-card custom-scroll flex-1 overflow-y-auto rounded-3xl p-3 space-y-2">
        {logs.length === 0 ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.06] border border-white/15">
              <Activity className="h-6 w-6 text-white/40" />
            </div>
            <p className="text-sm font-medium text-white/75">{t.log.emptyTitle}</p>
            <p className="mt-1 max-w-md text-xs text-white/45">{t.log.emptyHint}</p>
          </div>
        ) : (
          logs.map((item) => {
            if (item.kind === "phase2") {
              const active = Boolean(item.phase2Active);
              const isEmergency = item.phase2Reason === "emergency_stop";
              return (
                <div
                  key={item.id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-2 ${
                    isEmergency
                      ? "bg-gradient-to-r from-[#FF453A]/20 via-[#FF453A]/10 to-transparent border-[#FF453A]/40"
                      : active
                        ? "bg-gradient-to-r from-[#00E5FF]/18 via-[#0A84FF]/14 to-transparent border-[#38BDF8]/40"
                        : "bg-white/[0.04] border-white/[0.10]"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-lg ${
                        isEmergency
                          ? "bg-[#FF453A]/22 text-[#FF6961]"
                          : active
                            ? "bg-[#0A84FF]/22 text-[#00E5FF]"
                            : "bg-white/10 text-white/55"
                      }`}
                    >
                      {isEmergency ? (
                        <ShieldAlert className="h-3.5 w-3.5" />
                      ) : (
                        <Flame className={`h-3.5 w-3.5 ${active ? "fill-[#38BDF8]/40" : ""}`} />
                      )}
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        isEmergency
                          ? "text-[#FF8B84]"
                          : active
                            ? "text-[#99F6FF]"
                            : "text-white/70"
                      }`}
                    >
                      {item.text}
                    </span>
                  </div>
                  <span className="text-[11px] tabular-nums text-white/40">
                    {formatTime(item.timestampMs, uiLanguage)}
                  </span>
                </div>
              );
            }

            if (item.kind === "trigger") {
              const simPct = Math.round((item.score ?? 1) * 100);
              const isLaunch = item.actionType === "launch";
              const isMacro = item.actionType === "macro";
              const isSound =
                item.triggerKind === "sound" ||
                item.engine === "Sound Trigger" ||
                item.engine.includes("DTW");
              const isDuplicate = item.status === "DUPLICATE";
              const launchDisplay = item.launchTarget || item.key || "";
              return (
                <div
                  key={item.id}
                  className={`flex flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-gradient-to-r px-4 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] border ${
                    isDuplicate
                      ? "from-[#FF9F0A]/10 via-white/[0.02] to-transparent border-[#FF9F0A]/30 opacity-80"
                      : isLaunch
                        ? "from-[#64D2FF]/18 via-[#0A84FF]/14 to-transparent border-[#64D2FF]/45"
                        : isMacro
                          ? "from-[#FF9F0A]/20 via-[#FF6B00]/12 to-transparent border-[#FF9F0A]/45"
                          : isSound
                            ? "from-[#BF5AF2]/20 via-[#0A84FF]/12 to-transparent border-[#BF5AF2]/45"
                            : "from-[#30D158]/16 via-[#0A84FF]/12 to-transparent border-[#30D158]/40"
                  }`}
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] tabular-nums text-white/45">
                      [{formatTime(item.timestampMs, uiLanguage)}]
                    </span>
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-lg ${
                        isLaunch
                          ? "bg-[#64D2FF]/22 text-[#64D2FF]"
                          : isMacro
                            ? "bg-[#FF9F0A]/25 text-[#FFD08A]"
                            : isSound
                              ? "bg-[#BF5AF2]/25 text-[#DA8FFF]"
                              : "bg-[#30D158]/25 text-[#30D158]"
                      }`}
                    >
                      {isLaunch ? (
                        <Rocket className="h-3.5 w-3.5" />
                      ) : isMacro ? (
                        <Zap className="h-3.5 w-3.5" />
                      ) : isSound ? (
                        <AudioLines className="h-3.5 w-3.5" />
                      ) : (
                        <Zap className="h-3.5 w-3.5" />
                      )}
                    </span>
                    <span className="text-sm font-medium text-white">«{item.phrase}»</span>
                    <span
                      className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] font-bold ${
                        isMacro
                          ? "bg-[#FF9F0A]/18 border-[#FF9F0A]/40 text-[#FFD08A]"
                          : "bg-white/15 border-white/25 text-white"
                      }`}
                    >
                      {isLaunch ? `🚀 ${item.key}` : isMacro ? `⚡ ${item.key}` : (item.key ?? "").toUpperCase()}
                    </span>
                    <span className="rounded-md bg-white/[0.08] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white/85">
                      {simPct}%
                    </span>
                    <span className="hidden xl:inline text-xs text-white/45 max-w-[200px] truncate" title={launchDisplay}>
                      {isLaunch ? t.log.launchInfo(launchDisplay) : isSound ? t.log.soundMatchInfo(simPct) : t.log.matchInfo(item.text, simPct)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/65">
                    <span className="rounded-md bg-black/30 px-2 py-0.5 text-white/70">
                      {item.engine}
                    </span>
                    <span className="flex items-center gap-1 font-mono font-semibold text-[#64D2FF]">
                      <Clock className="h-3 w-3" />
                      {item.latencyMs} {t.log.ms}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold tracking-wide ${
                        isDuplicate
                          ? "bg-[#FF9F0A]/18 border-[#FF9F0A]/45 text-[#FFD08A]"
                          : "bg-[#30D158]/18 border-[#30D158]/45 text-[#6EE78F]"
                      }`}
                    >
                      {isDuplicate ? t.log.statusDuplicate : t.log.statusAccepted}
                    </span>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/[0.035] border border-white/[0.08] px-3.5 py-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="font-mono text-[11px] tabular-nums text-white/40">
                    [{formatTime(item.timestampMs, uiLanguage)}]
                  </span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                      item.isFinal
                        ? "bg-[#0A84FF]/20 text-[#64D2FF] border border-[#0A84FF]/35"
                        : "bg-white/10 text-white/55 border border-white/10"
                    }`}
                  >
                    {item.isFinal ? "final" : "partial"}
                  </span>
                  <span className="truncate text-sm text-white/85">{item.text}</span>
                </div>

                <div className="flex items-center gap-3 text-[11px] text-white/45">
                  <span>{item.engine}</span>
                  <span className="font-mono tabular-nums text-[#64D2FF]/85">
                    {item.latencyMs} {t.log.ms}
                  </span>
                  {typeof item.utteranceMs === "number" && item.utteranceMs > 0 && (
                    <span className="font-mono tabular-nums text-[10px] text-white/40">
                      ({t.log.phraseLabel(item.utteranceMs)})
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
