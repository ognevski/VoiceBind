import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  AudioLines,
  Flame,
  FolderOpen,
  Infinity as InfinityIcon,
  Keyboard,
  Pencil,
  Play,
  Plus,
  Power,
  RefreshCw,
  Rocket,
  Search,
  Settings2,
  Timer,
  Trash2,
  Zap,
} from "lucide-react";
import { BlueFireEffect } from "./BlueFireEffect";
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
  onToggleFolder: (folderId: string, enabled: boolean) => void;
  onUpdateFolder: (folder: BindFolder) => Promise<void>;
  phase2States: Record<string, Phase2StateEvent>;
  onTogglePhase2: (folderId: string) => void;
  onOpenAwakeningModal: (folder: BindFolder, triggerBind: BindEntry | null) => void;
  binds: BindEntry[];
  activeLanguage: Language;
  sttMode: SttMode;
  localEngine: LocalEngineId;
  enginePrecisions: Record<string, ModelPrecision>;
  recognitionPriority?: RecognitionPriority;
  catalog: LocalModelsCatalog | null;
  lastTriggeredBind: { id: string; seq: number } | null;
  onAddBind: (initialPhaseScope?: "both" | "phase1" | "phase2") => void;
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
  onToggleFolder,
  onUpdateFolder,
  phase2States,
  onTogglePhase2,
  onOpenAwakeningModal,
  binds,
  activeLanguage,
  sttMode,
  localEngine,
  enginePrecisions,
  recognitionPriority = "speech_first",
  catalog,
  lastTriggeredBind,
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

  const selectedFolder = useMemo(
    () =>
      selectedFolderId === "all"
        ? null
        : folders.find((f) => f.id === selectedFolderId) ?? null,
    [folders, selectedFolderId]
  );

  const folderMap = useMemo(() => {
    const map = new Map<string, BindFolder>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const folderBinds = useMemo(() => {
    if (!selectedFolder) return binds;
    return binds.filter((b) => (b.folderId ?? "general") === selectedFolder.id);
  }, [binds, selectedFolder]);

  const awakeningTrigger = useMemo(() => {
    if (!selectedFolder) return null;
    return folderBinds.find((b) => Boolean(b.triggersPhase2)) ?? null;
  }, [folderBinds, selectedFolder]);

  const phase2SkillsCount = useMemo(() => {
    if (!selectedFolder) return 0;
    return folderBinds.filter((b) => b.phaseScope === "phase2").length;
  }, [folderBinds, selectedFolder]);

  const selectedP2State = selectedFolder ? phase2States[selectedFolder.id] : undefined;
  const selectedP2Active = Boolean(selectedP2State?.active);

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
    return folderBinds.filter((b) => {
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
        (isSound && (q.includes("sound") || q.includes("звук") || q.includes("dsp")))
      );
    });
  }, [folderBinds, query, langFilter, activeLanguage]);

  const formatHold = (ms: number): string => {
    if (ms >= 1000) {
      const sec = ms / 1000;
      const formatted = Number.isInteger(sec)
        ? String(sec)
        : sec.toFixed(2).replace(/\.?0+$/, "");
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

  const handleToggleKeepBase = () => {
    if (!selectedFolder) return;
    void onUpdateFolder({
      ...selectedFolder,
      keepBaseBindsActive: !selectedFolder.keepBaseBindsActive,
    });
  };

  return (
    <div className="flex h-full flex-col gap-3.5 overflow-hidden">
      {/* Model missing alert in Local mode */}
      {missingLocalModel && (
        <div className="liquid-glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border-[#FFD60A]/30 bg-[#FFD60A]/[0.08] px-4 py-2.5">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-[#FFD60A]" />
            <div className="text-xs leading-relaxed">
              <div className="font-semibold text-white">
                {t.binds.missingModelTitle(
                  engineShortName(localEngine),
                  isMultilingualLocal ? "RU+EN" : activeLanguage.toUpperCase(),
                  activePrecision
                )}
              </div>
              <div className="text-white/65">{t.binds.missingModelHint}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRecheckModels}
              className="flex items-center gap-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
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

      {/* Clean Header: left = folder title / count / toggle, right = search / filter / + Add Bind */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-3 min-w-0">
          {selectedFolder ? (
            <FolderAvatar name={selectedFolder.name} iconUrl={selectedFolder.iconUrl} size="md" />
          ) : (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0A84FF]/18 border border-[#0A84FF]/30">
              <FolderOpen className="h-4 w-4 text-[#64D2FF]" />
            </div>
          )}

          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="truncate text-lg font-semibold tracking-tight text-white">
              {selectedFolder ? selectedFolder.name : t.folders.all}
            </h1>
            <span className="shrink-0 rounded-lg bg-white/[0.06] border border-white/[0.08] px-2 py-0.5 font-mono text-[11px] font-medium text-white/60">
              {folderBinds.length}
            </span>
          </div>

          {selectedFolder && (
            <>
              <button
                type="button"
                role="switch"
                aria-checked={selectedFolder.enabled}
                title={t.folders.enableTooltip}
                onClick={() => onToggleFolder(selectedFolder.id, !selectedFolder.enabled)}
                className={`relative ml-1 inline-flex h-5.5 w-10 shrink-0 items-center rounded-full border transition-colors duration-200 cursor-pointer ${
                  selectedFolder.enabled
                    ? "bg-[#30D158] border-[#6EE78F]/50 shadow-[0_0_12px_rgba(48,209,88,0.35)]"
                    : "bg-white/15 border-white/15"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${
                    selectedFolder.enabled ? "translate-x-5" : "translate-x-0.5"
                  }`}
                />
              </button>
              {!selectedFolder.enabled && (
                <span className="shrink-0 whitespace-nowrap rounded-lg bg-white/[0.06] border border-white/[0.10] px-2 py-0.5 text-[11px] font-medium text-white/55">
                  {t.folders.folderDisabledBadge}
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl bg-black/30 border border-white/[0.08] px-3 py-2 focus-within:border-[#0A84FF]/50 w-[200px] sm:w-[230px]">
            <Search className="h-3.5 w-3.5 shrink-0 text-white/40" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.binds.searchPlaceholder}
              className="w-full min-w-0 bg-transparent text-xs text-white placeholder:text-white/35 focus:outline-none"
            />
          </div>

          <div className="flex items-center rounded-xl bg-black/30 p-0.5 border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setLangFilter("all")}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                langFilter === "all"
                  ? "bg-white/14 text-white border border-white/[0.12]"
                  : "text-white/55 hover:text-white border border-transparent"
              }`}
            >
              {t.binds.filterAll}
            </button>
            <button
              type="button"
              onClick={() => setLangFilter("current")}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                langFilter === "current"
                  ? "bg-white/14 text-white border border-white/[0.12]"
                  : "text-white/55 hover:text-white border border-transparent"
              }`}
            >
              {t.binds.filterOnly(activeLanguage.toUpperCase())}
            </button>
          </div>

          <button
            type="button"
            onClick={() => onAddBind("both")}
            className="btn-accent-shimmer flex items-center gap-1.5 rounded-xl bg-gradient-to-b from-[#0A84FF] to-[#0066D6] hover:from-[#1E90FF] hover:to-[#0A74FF] px-3.5 py-2 text-xs font-semibold text-white border border-white/25 shadow-[0_8px_20px_-6px_rgba(10,132,255,0.55),inset_0_1px_1px_rgba(255,255,255,0.3)] cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t.binds.addBind}</span>
          </button>
        </div>
      </div>

      {/* Awakening / Phase 2 Card inside a selected folder */}
      {selectedFolder &&
        (!awakeningTrigger && !selectedP2Active && phase2SkillsCount === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-black/25 border border-dashed border-white/[0.12] px-4 py-2.5">
            <div className="flex items-center gap-2.5 text-xs text-white/60">
              <Flame className="h-4 w-4 text-[#38BDF8]/70" />
              <span className="font-medium text-white/80">{t.folders.phase2Title}</span>
              <span className="hidden sm:inline text-white/40">— {t.folders.awakeningNoTriggerHint}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenAwakeningModal(selectedFolder, null)}
                className="flex items-center gap-1.5 rounded-xl bg-[#0A84FF]/15 hover:bg-[#0A84FF]/25 border border-[#38BDF8]/30 px-3 py-1.5 text-xs font-semibold text-[#8ED8FF] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t.folders.addAwakeningBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => onTogglePhase2(selectedFolder.id)}
                title={t.folders.activateAwakeningBtn}
                className="flex items-center gap-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.10] px-2.5 py-1.5 text-xs font-medium text-white/75 hover:text-white cursor-pointer"
              >
                <Power className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>{t.folders.activateAwakeningBtn}</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`relative rounded-2xl px-4 py-3 transition-all duration-300 ${
              selectedP2Active
                ? "mt-4 bg-gradient-to-r from-[#0A84FF]/22 via-[#0A1A3A]/80 to-[#2541FF]/22 border border-transparent"
                : "mt-0 liquid-glass-card border-white/[0.10]"
            }`}
          >
            <BlueFireEffect active={selectedP2Active} />

            <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
              {/* Left: status + trigger info + options */}
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
                <div className="flex items-center gap-2">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${
                      selectedP2Active
                        ? "bg-[#00F5FF]/20 border-[#00F5FF]/55 shadow-[0_0_16px_rgba(0,245,255,0.4)]"
                        : "bg-[#0A84FF]/14 border-[#38BDF8]/25"
                    }`}
                  >
                    <Flame
                      className={`h-4 w-4 ${
                        selectedP2Active
                          ? "text-[#00F5FF] fill-[#38BDF8]"
                          : "text-[#38BDF8]"
                      }`}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-white">
                        {t.folders.phase2Title}
                      </span>
                      {selectedP2Active && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[#00F5FF]/20 border border-[#00F5FF]/45 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#A5F3FC]">
                          {selectedP2State?.mode === "infinite"
                            ? t.folders.phase2ActiveInfinite
                            : t.folders.phase2ActiveTimer(selectedP2State?.remainingSec ?? 0)}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-white/55">
                      {awakeningTrigger ? (
                        <span className="truncate">
                          {t.folders.awakeningExistingTrigger(
                            awakeningTrigger.phrases.join(", ")
                          )}
                        </span>
                      ) : (
                        <span>{t.folders.awakeningNoTriggerHint}</span>
                      )}
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-white/45">
                        {selectedFolder.phase2Mode === "infinite" ? (
                          <>
                            <InfinityIcon className="h-3 w-3" />
                            <span>{t.folders.phase2Infinite}</span>
                          </>
                        ) : (
                          <>
                            <Timer className="h-3 w-3" />
                            <span>
                              {selectedFolder.phase2DurationSec} {t.modal.unitSec}
                            </span>
                          </>
                        )}
                      </span>
                      <span className="font-mono text-[10px] text-[#64D2FF]/80">
                        {t.folders.phase2SkillsCount(phase2SkillsCount)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Inline keepBaseBindsActive toggle */}
                <label className="flex items-center gap-2 rounded-xl bg-black/25 border border-white/[0.08] px-2.5 py-1 text-[11px] text-white/75 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedFolder.keepBaseBindsActive)}
                    onChange={handleToggleKeepBase}
                    className="h-3.5 w-3.5 accent-[#0A84FF] rounded cursor-pointer"
                  />
                  <span>
                    {selectedFolder.keepBaseBindsActive
                      ? t.folders.keepBaseActiveBadge
                      : t.folders.hideBaseActiveBadge}
                  </span>
                </label>
              </div>

              {/* Right: P2 skill, configure, manual Activate/Deactivate */}
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => onAddBind("phase2")}
                  className="flex items-center gap-1 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.10] px-2.5 py-1.5 text-xs font-medium text-white/80 hover:text-white cursor-pointer whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5 text-[#64D2FF]" />
                  <span>{t.folders.addPhase2SkillBtn}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenAwakeningModal(selectedFolder, awakeningTrigger)}
                  title={t.folders.editAwakeningBtn}
                  className="flex items-center gap-1 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.10] p-1.5 text-white/70 hover:text-white cursor-pointer"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => onTogglePhase2(selectedFolder.id)}
                  className={`relative flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                    selectedP2Active
                      ? "bg-gradient-to-b from-[#00C8FF] to-[#0A84FF] text-white border-[#A5F3FC]/70 shadow-[0_0_18px_rgba(0,245,255,0.45)]"
                      : "bg-[#0A84FF]/18 hover:bg-[#0A84FF]/28 text-[#8ED8FF] border-[#38BDF8]/40"
                  }`}
                >
                  <Flame className="h-3.5 w-3.5" />
                  <span>
                    {selectedP2Active
                      ? t.folders.deactivateAwakeningBtn
                      : t.folders.activateAwakeningBtn}
                  </span>
                </button>
              </div>
            </div>
          </div>
        ))}

      {/* Bind Cards Grid */}
      <div
        className={`custom-scroll flex-1 overflow-y-auto pr-1 space-y-2 transition-opacity duration-200 ${
          selectedFolder && !selectedFolder.enabled ? "opacity-60" : ""
        }`}
      >
        {filtered.length === 0 ? (
          <div className="liquid-glass-card flex flex-col items-center justify-center rounded-3xl py-14 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.06] border border-white/[0.10]">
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
            const bindFolder = folderMap.get(bind.folderId ?? "general");
            const folderP2Active = bindFolder ? Boolean(phase2States[bindFolder.id]?.active) : false;
            const hiddenByPhase2 =
              folderP2Active &&
              !bindFolder?.keepBaseBindsActive &&
              bind.phaseScope === "phase1";
            const inactivePhase2 = !folderP2Active && bind.phaseScope === "phase2";
            const isFlashing = lastTriggeredBind?.id === bind.id;
            const matchesActiveLang =
              isSound ||
              isMultilingualLocal ||
              bind.language === "all" ||
              bind.language === activeLanguage;
            const thresholdPct = Math.round((bind.soundThreshold ?? 0.78) * 100);
            const isLaunch = bind.actionType === "launch";
            const isMacro = bind.actionType === "macro";
            const macroLabel = isMacro ? formatMacroChain(bind.macroSteps ?? []) : "";
            const launchLabel = isLaunch ? formatLaunchBadge(bind.launchTarget ?? "") : "";

            return (
              <div
                key={bind.id}
                className={`liquid-glass-card group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl px-4 py-3 transition-colors ${
                  isFlashing ? "bind-triggered-flash" : ""
                } ${
                  !bind.enabled
                    ? "opacity-45"
                    : hiddenByPhase2
                      ? "opacity-40"
                      : inactivePhase2
                        ? "opacity-70"
                        : !matchesActiveLang
                          ? "opacity-75"
                          : ""
                }`}
              >
                {/* Left aligned grid row: fixed-width badge | phrases | arrow | action badge | meta */}
                <div className="grid min-w-0 grid-cols-[92px_minmax(0,1fr)_20px_auto] items-center gap-3">
                  {/* Fixed-width type/language badge */}
                  {isSound ? (
                    <span className="inline-flex w-[92px] shrink-0 items-center justify-center gap-1 rounded-lg border border-[#38BDF8]/35 bg-[#0A84FF]/16 px-1.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#8ED8FF] whitespace-nowrap text-center">
                      <AudioLines className="h-3 w-3 shrink-0" />
                      <span>{t.binds.soundDspBadge}</span>
                    </span>
                  ) : (
                    <span
                      className={`inline-flex w-[92px] shrink-0 items-center justify-center rounded-lg border px-1.5 py-1 text-[10px] font-bold uppercase tracking-wider whitespace-nowrap text-center ${
                        bind.language === "ru"
                          ? "bg-[#0A84FF]/14 text-[#64D2FF] border-[#0A84FF]/30"
                          : bind.language === "en"
                            ? "bg-white/[0.08] text-white/80 border-white/[0.14]"
                            : "bg-[#30D158]/14 text-[#66E585] border-[#30D158]/30"
                      }`}
                    >
                      {bind.language === "all" ? "RU+EN" : bind.language}
                    </span>
                  )}

                  {/* Phrases / Sound Name + Meta badges */}
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {bind.phrases.map((phrase, idx) => (
                      <span
                        key={idx}
                        className="rounded-xl bg-white/[0.06] border border-white/[0.09] px-2.5 py-0.5 text-sm font-medium text-white"
                      >
                        {phrase}
                      </span>
                    ))}
                    {isSound && (
                      <span className="rounded-lg bg-white/[0.04] border border-white/[0.08] px-2 py-0.5 text-[10px] font-mono text-white/55">
                        {`${t.binds.samplesCount(bind.soundSamples?.length ?? 0)} · ${thresholdPct}%`}
                      </span>
                    )}
                    {bind.triggersPhase2 && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#0A84FF]/20 border border-[#00F5FF]/45 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#A5F3FC]">
                        <Flame className="h-3 w-3 text-[#00F5FF]" />
                        <span>{t.folders.phase2BadgeTrigger}</span>
                      </span>
                    )}
                    {bind.phaseScope === "phase1" && (
                      <span className="rounded-lg bg-white/[0.07] border border-white/[0.10] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white/60">
                        {hiddenByPhase2
                          ? t.folders.hiddenInPhase2Badge
                          : t.folders.phase2BadgeScope1}
                      </span>
                    )}
                    {bind.phaseScope === "phase2" && (
                      <span className="rounded-lg bg-[#0A84FF]/16 border border-[#38BDF8]/35 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#8ED8FF]">
                        {t.folders.phase2BadgeScope2}
                      </span>
                    )}
                    {!matchesActiveLang && (
                      <span className="text-[10px] text-white/40">
                        {t.binds.forLangMode(bind.language.toUpperCase())}
                      </span>
                    )}
                  </div>

                  {/* Aligned arrow */}
                  <ArrowRight className="h-4 w-4 justify-self-center text-white/30" />

                  {/* Key / Macro / Launch + optional Hold badge */}
                  <div className="flex items-center gap-1.5 justify-end">
                    {isLaunch ? (
                      <span
                        title={bind.launchTarget ?? undefined}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1 font-mono text-xs font-bold border transition-all max-w-[200px] ${
                          testedId === bind.id
                            ? "bg-[#30D158]/25 text-[#30D158] border-[#30D158]/60 scale-105 shadow-[0_0_14px_rgba(48,209,88,0.4)]"
                            : "bg-[#0A84FF]/20 text-[#B8E8FF] border-[#64D2FF]/35"
                        }`}
                      >
                        <Rocket className="h-3.5 w-3.5 shrink-0 text-[#64D2FF]" />
                        <span className="truncate">{launchLabel}</span>
                      </span>
                    ) : isMacro ? (
                      <span
                        title={macroLabel}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1 font-mono text-xs font-bold border transition-all max-w-[220px] ${
                          testedId === bind.id
                            ? "bg-[#30D158]/25 text-[#30D158] border-[#30D158]/60 scale-105 shadow-[0_0_14px_rgba(48,209,88,0.4)]"
                            : "bg-[#0A84FF]/16 text-[#BAE6FD] border-[#38BDF8]/35"
                        }`}
                      >
                        <Zap className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
                        <span className="truncate">{macroLabel}</span>
                      </span>
                    ) : bind.triggersPhase2 && !bind.key.trim() ? (
                      <span className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1 font-mono text-[11px] font-bold border bg-[#0A84FF]/18 text-[#A5F3FC] border-[#00F5FF]/40">
                        <Flame className="h-3 w-3 text-[#00F5FF]" />
                        <span>Awakening</span>
                      </span>
                    ) : (
                      <span
                        className={`inline-flex items-center rounded-xl px-3 py-1 font-mono text-xs font-bold uppercase tracking-wider border transition-all ${
                          testedId === bind.id
                            ? "bg-[#30D158]/25 text-[#30D158] border-[#30D158]/60 scale-105 shadow-[0_0_14px_rgba(48,209,88,0.4)]"
                            : "bg-white/[0.09] text-white border-white/[0.16]"
                        }`}
                      >
                        {bind.key}
                      </span>
                    )}

                    {!isLaunch &&
                      !isMacro &&
                      typeof bind.holdDurationMs === "number" &&
                      bind.holdDurationMs > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-[#0A84FF]/12 border border-[#0A84FF]/25 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#8CCBFF] whitespace-nowrap">
                          <Timer className="h-3 w-3" />
                          <span>{t.binds.holdBadge(formatHold(bind.holdDurationMs))}</span>
                        </span>
                      )}
                  </div>
                </div>

                {/* Right: Test / Edit / Delete / Toggle */}
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={bind.triggersPhase2 && !isLaunch && !isMacro && !bind.key.trim()}
                    onClick={() => handleTest(bind)}
                    title={
                      isLaunch
                        ? t.binds.testLaunchTooltip
                        : isMacro
                          ? t.binds.testMacroTooltip
                          : t.binds.testTooltip
                    }
                    className="flex items-center gap-1 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] px-2.5 py-1.5 text-xs font-medium text-white/80 hover:text-white disabled:opacity-30 cursor-pointer"
                  >
                    <Play className="h-3 w-3 text-[#30D158]" />
                    <span className="hidden xl:inline">{t.binds.test}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onEditBind(bind)}
                    title={t.binds.editTooltip}
                    className="rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] p-1.5 text-white/70 hover:text-white cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteBind(bind.id)}
                    title={t.binds.deleteTooltip}
                    className="rounded-xl bg-white/[0.06] hover:bg-[#FF453A]/18 border border-white/[0.09] hover:border-[#FF453A]/35 p-1.5 text-white/65 hover:text-[#FF6961] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={bind.enabled}
                    onClick={() => onToggleBind(bind.id, !bind.enabled)}
                    className={`relative ml-1 inline-flex h-5.5 w-10 shrink-0 items-center rounded-full border transition-colors duration-200 cursor-pointer ${
                      bind.enabled
                        ? "bg-[#30D158] border-[#6EE78F]/50 shadow-[0_0_12px_rgba(48,209,88,0.35)]"
                        : "bg-white/15 border-white/15"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${
                        bind.enabled ? "translate-x-5" : "translate-x-0.5"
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
