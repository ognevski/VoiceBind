import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  AudioLines,
  Download,
  Flame,
  FolderPlus,
  Keyboard,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Timer,
  Trash2,
  Upload,
  UploadCloud,
  Zap,
} from "lucide-react";
import { FolderAvatar } from "./FolderAvatar";
import { formatMacroChain } from "./MacroEditor";
import { engineShortName, type Translations } from "../i18n";
import type {
  BindEntry,
  BindFolder,
  Language,
  LocalEngineId,
  LocalModelsCatalog,
  MacroStep,
  ModelPrecision,
  Phase2StateEvent,
  RecognitionPriority,
  SttMode,
} from "../types";

interface BindsTabProps {
  t: Translations;
  folders: BindFolder[];
  selectedFolderId: string | "all";
  onSelectFolder: (id: string | "all") => void;
  onAddFolder: () => void;
  onEditFolder: (folder: BindFolder) => void;
  onDeleteFolder: (folderId: string) => void;
  onToggleFolder: (folderId: string, enabled: boolean) => void;
  onExportFolder: (folderId: string) => void;
  onPublishFolder: (folderId: string) => void;
  onImportFolder: () => void;
  phase2States: Record<string, Phase2StateEvent>;
  onResetPhase2: (folderId: string) => void;
  binds: BindEntry[];
  activeLanguage: Language;
  sttMode: SttMode;
  localEngine: LocalEngineId;
  enginePrecisions: Record<string, ModelPrecision>;
  recognitionPriority?: RecognitionPriority;
  catalog: LocalModelsCatalog | null;
  onAddBind: () => void;
  onEditBind: (bind: BindEntry) => void;
  onDeleteBind: (bindId: string) => void;
  onToggleBind: (bindId: string, enabled: boolean) => void;
  onTestBind: (key: string, holdDurationMs?: number | null) => void;
  onTestMacro: (steps: MacroStep[]) => void;
  onTestLaunch: (target: string) => void;
  onRecheckModels: () => void;
  onGoToSettings: () => void;
}

function formatLaunchBadge(raw: string): string {
  const trimmed = raw.trim().replace(/^"(.*)"$/, "$1");
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("steam://rungameid/")) {
    const id = trimmed.slice("steam://rungameid/".length).split("/")[0]?.trim();
    if (id) return `Steam #${id}`;
  }
  if (/^\d+$/.test(trimmed)) {
    return `Steam #${trimmed}`;
  }
  if (lower.startsWith("http://") || lower.startsWith("https://")) {
    const host = trimmed.split("://")[1]?.split(/[/?#]/)[0] ?? trimmed;
    return host.replace(/^www\./i, "");
  }
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? trimmed;
}

export const BindsTab: React.FC<BindsTabProps> = ({
  t,
  folders,
  selectedFolderId,
  onSelectFolder,
  onAddFolder,
  onEditFolder,
  onDeleteFolder,
  onToggleFolder,
  onExportFolder,
  onPublishFolder,
  onImportFolder,
  phase2States,
  onResetPhase2,
  binds,
  activeLanguage,
  sttMode,
  localEngine,
  enginePrecisions,
  recognitionPriority = "speech_first",
  catalog,
  onAddBind,
  onEditBind,
  onDeleteBind,
  onToggleBind,
  onTestBind,
  onTestMacro,
  onTestLaunch,
  onRecheckModels,
  onGoToSettings,
}) => {
  const [query, setQuery] = useState("");
  const [langFilter, setLangFilter] = useState<"all" | "current">("all");
  const [testedId, setTestedId] = useState<string | null>(null);

  const activeEngineStatus = catalog?.engines.find((e) => e.id === localEngine);
  const activePrecision: ModelPrecision =
    enginePrecisions?.[localEngine] === "fp32" ? "fp32" : "int8";
  const isMultilingualLocal =
    sttMode === "local" && (localEngine === "whisper" || localEngine === "gigaam_v4");
  const missingLocalModel =
    recognitionPriority !== "sound_only" &&
    sttMode === "local" &&
    activeEngineStatus !== undefined &&
    !activeEngineStatus.activeReady;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return binds.filter((b) => {
      if (selectedFolderId !== "all" && (b.folderId ?? "general") !== selectedFolderId) {
        return false;
      }
      const isSound = b.triggerType === "sound";
      if (
        !isSound &&
        langFilter === "current" &&
        b.language !== "all" &&
        b.language !== activeLanguage
      ) {
        return false;
      }
      if (!q) return true;
      const isLaunch = b.actionType === "launch";
      const isMacro = b.actionType === "macro";
      return (
        b.key.toLowerCase().includes(q) ||
        (isMacro &&
          ((b.macroSteps ?? []).some((s) => s.key.toLowerCase().includes(q)) ||
            q.includes("macro") ||
            q.includes("макрос"))) ||
        (isLaunch &&
          ((b.launchTarget ?? "").toLowerCase().includes(q) ||
            q.includes("launch") ||
            q.includes("запуск") ||
            q.includes("steam"))) ||
        b.phrases.some((p) => p.toLowerCase().includes(q)) ||
        (isSound &&
          (q.includes("sound") ||
            q.includes("звук") ||
            q.includes("dsp")))
      );
    });
  }, [binds, query, langFilter, activeLanguage, selectedFolderId]);

  const formatHold = (ms: number): string => {
    if (ms >= 1000) {
      const sec = ms / 1000;
      const formatted = Number.isInteger(sec) ? String(sec) : sec.toFixed(2).replace(/\.?0+$/, "");
      return `${formatted} ${t.modal.unitSec}`;
    }
    return `${ms} ${t.modal.unitMs}`;
  };

  const handleTest = (bind: BindEntry) => {
    setTestedId(bind.id);
    if (bind.actionType === "launch" && bind.launchTarget) {
      onTestLaunch(bind.launchTarget);
    } else if (bind.actionType === "macro" && (bind.macroSteps?.length ?? 0) > 0) {
      onTestMacro(bind.macroSteps ?? []);
    } else {
      onTestBind(bind.key, bind.holdDurationMs ?? null);
    }
    window.setTimeout(() => {
      setTestedId((prev) => (prev === bind.id ? null : prev));
    }, 650);
  };

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden">
      {/* Model missing alert in Local mode */}
      {missingLocalModel && (
        <div className="liquid-glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border-[#FFD60A]/35 bg-[#FFD60A]/10 px-4 py-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#FFD60A]" />
            <div className="text-xs leading-relaxed">
              <div className="font-semibold text-white">
                {t.binds.missingModelTitle(
                  engineShortName(localEngine),
                  isMultilingualLocal ? "RU+EN" : activeLanguage.toUpperCase(),
                  activePrecision
                )}
              </div>
              <div className="text-white/70">{t.binds.missingModelHint}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRecheckModels}
              className="flex items-center gap-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{t.binds.checkModels}</span>
            </button>
            <button
              type="button"
              onClick={onGoToSettings}
              className="rounded-xl bg-[#0A84FF]/85 hover:bg-[#0A84FF] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              {t.binds.goSettings}
            </button>
          </div>
        </div>
      )}

      {/* Folders (Profiles) Bar */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scroll">
        <button
          type="button"
          onClick={() => onSelectFolder("all")}
          className={`shrink-0 flex items-center gap-2 rounded-2xl border px-3 py-2 text-xs font-semibold transition-all cursor-pointer ${
            selectedFolderId === "all"
              ? "bg-[#0A84FF]/22 border-[#0A84FF]/55 text-white shadow-[0_4px_14px_rgba(10,132,255,0.25)]"
              : "bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-white/65 hover:text-white"
          }`}
        >
          <span>{t.folders.all}</span>
          <span className="rounded-md bg-black/30 px-1.5 py-0.5 font-mono text-[10px] text-white/70">
            {binds.length}
          </span>
        </button>

        {folders.map((folder) => {
          const isSelected = selectedFolderId === folder.id;
          const count = binds.filter((b) => (b.folderId ?? "general") === folder.id).length;
          const p2 = phase2States[folder.id];
          const p2Active = Boolean(p2?.active);
          return (
            <div
              key={folder.id}
              onClick={() => onSelectFolder(folder.id)}
              className={`shrink-0 flex items-center gap-2 rounded-2xl border px-2.5 py-1.5 transition-all cursor-pointer ${
                p2Active
                  ? "bg-gradient-to-r from-[#FF9F0A]/22 to-[#FF453A]/12 border-[#FF9F0A]/60 shadow-[0_0_16px_rgba(255,159,10,0.28)]"
                  : isSelected
                    ? "bg-[#0A84FF]/20 border-[#0A84FF]/55 shadow-[0_4px_14px_rgba(10,132,255,0.22)]"
                    : "bg-white/[0.04] hover:bg-white/[0.08] border-white/12"
              } ${!folder.enabled ? "opacity-55" : ""}`}
            >
              <FolderAvatar name={folder.name} iconUrl={folder.iconUrl} size="sm" />
              <div className="flex flex-col leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="max-w-[120px] truncate text-xs font-semibold text-white">
                    {folder.name}
                  </span>
                  <span className="font-mono text-[10px] text-white/50">{count}</span>
                </div>
                {p2Active && (
                  <div className="mt-0.5 flex items-center gap-1">
                    <span className="inline-flex items-center gap-0.5 rounded bg-[#FF9F0A]/25 px-1.5 py-0.2 font-mono text-[9px] font-bold text-[#FFD08A]">
                      <Flame className="h-2.5 w-2.5" />
                      {p2.mode === "infinite"
                        ? t.folders.phase2ActiveInfinite
                        : t.folders.phase2ActiveTimer(p2.remainingSec ?? 0)}
                    </span>
                    <button
                      type="button"
                      title={t.folders.resetBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        onResetPhase2(folder.id);
                      }}
                      className="rounded bg-black/40 hover:bg-[#FF453A]/40 p-0.5 text-white/80 cursor-pointer"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                    </button>
                  </div>
                )}
              </div>

              <div
                className="ml-1 flex items-center gap-1"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  title={t.folders.enableTooltip}
                  onClick={() => onToggleFolder(folder.id, !folder.enabled)}
                  className={`h-2.5 w-2.5 rounded-full border transition-colors cursor-pointer ${
                    folder.enabled
                      ? "bg-[#30D158] border-[#6EE78F]"
                      : "bg-white/20 border-white/30"
                  }`}
                />
                <button
                  type="button"
                  title={t.catalog.publishFolderTooltip}
                  onClick={() => onPublishFolder(folder.id)}
                  className="rounded-lg p-1 text-[#DA8FFF]/70 hover:bg-[#BF5AF2]/20 hover:text-[#DA8FFF] cursor-pointer"
                >
                  <UploadCloud className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title={t.folders.exportTooltip}
                  onClick={() => onExportFolder(folder.id)}
                  className="rounded-lg p-1 text-white/45 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <Download className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title={t.folders.editTooltip}
                  onClick={() => onEditFolder(folder)}
                  className="rounded-lg p-1 text-white/45 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                {folders.length > 1 && (
                  <button
                    type="button"
                    title={t.folders.deleteTooltip}
                    onClick={() => onDeleteFolder(folder.id)}
                    className="rounded-lg p-1 text-white/40 hover:bg-[#FF453A]/20 hover:text-[#FF6961] cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        <button
          type="button"
          onClick={onAddFolder}
          className="shrink-0 flex items-center gap-1.5 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-dashed border-white/20 px-3 py-2 text-xs font-medium text-white/80 hover:text-white cursor-pointer"
        >
          <FolderPlus className="h-3.5 w-3.5 text-[#64D2FF]" />
          <span>{t.folders.addFolder}</span>
        </button>

        <button
          type="button"
          onClick={onImportFolder}
          className="shrink-0 flex items-center gap-1.5 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 px-3 py-2 text-xs font-medium text-white/75 hover:text-white cursor-pointer"
        >
          <Upload className="h-3.5 w-3.5 text-[#BF5AF2]" />
          <span>{t.folders.importJson}</span>
        </button>
      </div>

      {/* Search + Filters + Add Bind */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 items-center gap-2.5 min-w-[240px]">
          <div className="liquid-glass-card flex flex-1 items-center gap-2.5 rounded-2xl px-3.5 py-2.5">
            <Search className="h-4 w-4 text-white/45" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.binds.searchPlaceholder}
              className="w-full bg-transparent text-sm text-white placeholder:text-white/35 focus:outline-none"
            />
          </div>

          <div className="flex items-center rounded-2xl bg-black/25 p-1 border border-white/10">
            <button
              type="button"
              onClick={() => setLangFilter("all")}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                langFilter === "all"
                  ? "bg-white/15 text-white border border-white/15"
                  : "text-white/55 hover:text-white border border-transparent"
              }`}
            >
              {t.binds.filterAll}
            </button>
            <button
              type="button"
              onClick={() => setLangFilter("current")}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                langFilter === "current"
                  ? "bg-white/15 text-white border border-white/15"
                  : "text-white/55 hover:text-white border border-transparent"
              }`}
            >
              {t.binds.filterOnly(activeLanguage.toUpperCase())}
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onAddBind}
          className="btn-accent-shimmer flex items-center gap-2 rounded-2xl bg-gradient-to-b from-[#0A84FF] to-[#0066D6] hover:from-[#1E90FF] hover:to-[#0A74FF] px-4 py-2.5 text-sm font-semibold text-white border border-white/25 shadow-[0_10px_24px_-6px_rgba(10,132,255,0.55),inset_0_1px_1px_rgba(255,255,255,0.35)] cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>{t.binds.addBind}</span>
        </button>
      </div>

      {/* Bind Cards Grid */}
      <div className="custom-scroll flex-1 overflow-y-auto pr-1 space-y-2.5">
        {filtered.length === 0 ? (
          <div className="liquid-glass-card flex flex-col items-center justify-center rounded-3xl py-14 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.06] border border-white/15">
              <Keyboard className="h-6 w-6 text-white/45" />
            </div>
            <p className="text-sm font-medium text-white/80">
              {binds.length === 0 ? t.binds.emptyTitle : t.binds.emptySearchTitle}
            </p>
            <p className="mt-1 text-xs text-white/45">{t.binds.emptyHint}</p>
          </div>
        ) : (
          filtered.map((bind) => {
            const isSound = bind.triggerType === "sound";
            const matchesActiveLang =
              isSound ||
              isMultilingualLocal ||
              bind.language === "all" ||
              bind.language === activeLanguage;
            const thresholdPct = Math.round((bind.soundThreshold ?? 0.78) * 100);
            const isLaunch = bind.actionType === "launch";
            const isMacro = bind.actionType === "macro";
            const macroLabel = isMacro ? formatMacroChain(bind.macroSteps ?? []) : "";
            const launchLabel = isLaunch
              ? formatLaunchBadge(bind.launchTarget ?? "")
              : "";
            return (
              <div
                key={bind.id}
                className={`liquid-glass-card group flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3.5 transition-all ${
                  !bind.enabled ? "opacity-55" : !matchesActiveLang ? "opacity-75" : ""
                }`}
              >
                {/* Left: Type/Lang + Phrases/Name -> Key badge + Hold badge */}
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
                  {isSound ? (
                    <span className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider border bg-[#BF5AF2]/18 text-[#DA8FFF] border-[#BF5AF2]/40">
                      <AudioLines className="h-3 w-3" />
                      <span>
                        {t.binds.soundBadge} · {t.binds.soundDspBadge}
                      </span>
                    </span>
                  ) : (
                    <span
                      className={`rounded-lg px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
                        bind.language === "ru"
                          ? "bg-[#0A84FF]/15 text-[#64D2FF] border-[#0A84FF]/30"
                          : bind.language === "en"
                            ? "bg-[#BF5AF2]/15 text-[#DA8FFF] border-[#BF5AF2]/30"
                            : "bg-[#30D158]/15 text-[#66E585] border-[#30D158]/30"
                      }`}
                    >
                      {bind.language === "all" ? "RU+EN" : bind.language}
                    </span>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    {bind.phrases.map((phrase, idx) => (
                      <span
                        key={idx}
                        className="rounded-xl bg-white/[0.07] border border-white/12 px-2.5 py-1 text-sm font-medium text-white"
                      >
                        {phrase}
                      </span>
                    ))}
                    {isSound && (
                      <span className="rounded-lg bg-white/[0.05] border border-white/10 px-2 py-0.5 text-[10px] font-mono text-white/60">
                        {`${t.binds.samplesCount(bind.soundSamples?.length ?? 0)} · ${thresholdPct}%`}
                      </span>
                    )}
                  </div>

                  <ArrowRight className="h-4 w-4 shrink-0 text-white/35" />

                  {isLaunch ? (
                    <span
                      title={bind.launchTarget ?? undefined}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1 font-mono text-xs font-bold border transition-all max-w-[230px] ${
                        testedId === bind.id
                          ? "bg-[#30D158]/25 text-[#30D158] border-[#30D158]/60 scale-105 shadow-[0_0_16px_rgba(48,209,88,0.45)]"
                          : "bg-gradient-to-b from-[#0A84FF]/28 to-[#64D2FF]/14 text-[#B8E8FF] border-[#64D2FF]/45 shadow-[inset_0_1px_1px_rgba(255,255,255,0.28),0_4px_12px_rgba(10,132,255,0.2)]"
                      }`}
                    >
                      <Rocket className="h-3.5 w-3.5 shrink-0 text-[#64D2FF]" />
                      <span className="truncate">{launchLabel}</span>
                    </span>
                  ) : isMacro ? (
                    <span
                      title={macroLabel}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1 font-mono text-xs font-bold border transition-all max-w-[250px] ${
                        testedId === bind.id
                          ? "bg-[#30D158]/25 text-[#30D158] border-[#30D158]/60 scale-105 shadow-[0_0_16px_rgba(48,209,88,0.45)]"
                          : "bg-gradient-to-b from-[#FF9F0A]/26 to-[#FF6B00]/14 text-[#FFD08A] border-[#FF9F0A]/45 shadow-[inset_0_1px_1px_rgba(255,255,255,0.22),0_4px_12px_rgba(255,159,10,0.18)]"
                      }`}
                    >
                      <Zap className="h-3.5 w-3.5 shrink-0 text-[#FF9F0A]" />
                      <span className="truncate">{macroLabel}</span>
                    </span>
                  ) : (
                    <span
                      className={`inline-flex items-center rounded-xl px-3 py-1 font-mono text-xs font-bold uppercase tracking-wider border transition-all ${
                        testedId === bind.id
                          ? "bg-[#30D158]/25 text-[#30D158] border-[#30D158]/60 scale-105 shadow-[0_0_16px_rgba(48,209,88,0.45)]"
                          : "bg-gradient-to-b from-white/15 to-white/[0.06] text-white border-white/25 shadow-[inset_0_1px_1px_rgba(255,255,255,0.35),0_4px_12px_rgba(0,0,0,0.3)]"
                      }`}
                    >
                      {bind.key}
                    </span>
                  )}

                  {!isLaunch &&
                    !isMacro &&
                    typeof bind.holdDurationMs === "number" &&
                    bind.holdDurationMs > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#0A84FF]/14 border border-[#0A84FF]/30 px-2 py-0.5 font-mono text-[10px] font-medium text-[#8CCBFF]">
                        <Timer className="h-3 w-3" />
                        <span>{t.binds.holdBadge(formatHold(bind.holdDurationMs))}</span>
                      </span>
                    )}

                  {bind.triggersPhase2 && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#FF9F0A]/20 border border-[#FF9F0A]/45 px-2 py-0.5 font-mono text-[10px] font-bold text-[#FFD08A]">
                      <Flame className="h-3 w-3" />
                      <span>{t.folders.phase2BadgeTrigger}</span>
                    </span>
                  )}

                  {bind.phaseScope === "phase1" && (
                    <span className="rounded-lg bg-white/10 border border-white/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white/65">
                      {t.folders.phase2BadgeScope1}
                    </span>
                  )}

                  {bind.phaseScope === "phase2" && (
                    <span className="rounded-lg bg-[#FF9F0A]/15 border border-[#FF9F0A]/35 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#FFD08A]">
                      {t.folders.phase2BadgeScope2}
                    </span>
                  )}

                  {!matchesActiveLang && (
                    <span className="text-[11px] text-white/40">
                      {t.binds.forLangMode(bind.language.toUpperCase())}
                    </span>
                  )}
                </div>

                {/* Right: iOS Toggle + Test / Edit / Delete */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleTest(bind)}
                    title={
                      isLaunch
                        ? t.binds.testLaunchTooltip
                        : isMacro
                          ? t.binds.testMacroTooltip
                          : t.binds.testTooltip
                    }
                    className="flex items-center gap-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/12 px-2.5 py-1.5 text-xs font-medium text-white/80 hover:text-white transition-all cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5 text-[#30D158]" />
                    <span>{t.binds.test}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onEditBind(bind)}
                    title={t.binds.editTooltip}
                    className="rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/12 p-2 text-white/75 hover:text-white transition-all cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteBind(bind.id)}
                    title={t.binds.deleteTooltip}
                    className="rounded-xl bg-white/[0.07] hover:bg-[#FF453A]/20 border border-white/12 hover:border-[#FF453A]/40 p-2 text-white/70 hover:text-[#FF453A] transition-all cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>

                  {/* iOS Switch */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={bind.enabled}
                    onClick={() => onToggleBind(bind.id, !bind.enabled)}
                    className={`relative ml-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200 cursor-pointer ${
                      bind.enabled
                        ? "bg-[#30D158] border-[#6EE78F]/50 shadow-[0_0_14px_rgba(48,209,88,0.4)]"
                        : "bg-white/15 border-white/20"
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform duration-200 ${
                        bind.enabled ? "translate-x-5.5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
