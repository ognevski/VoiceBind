import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  HelpCircle,
  Languages,
  Loader2,
  Mic,
  Radio,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Wifi,
  XCircle,
} from "lucide-react";
import { LocalEngineSelector } from "./LocalEngineSelector";
import { Tooltip } from "./Tooltip";
import { engineShortName, type TooltipText, type Translations } from "../i18n";
import type {
  AppSettings,
  AudioDeviceInfo,
  CloudTestResult,
  DownloadProgressEvent,
  LocalEngineId,
  LocalModelsCatalog,
  ListenMode,
  ModelPrecision,
  RecognitionPriority,
  SttMode,
  UiLanguage,
} from "../types";

interface SettingsTabProps {
  t: Translations;
  uiLanguage: UiLanguage;
  settings: AppSettings;
  microphones: AudioDeviceInfo[];
  catalog: LocalModelsCatalog | null;
  downloadingEngine: LocalEngineId | null;
  downloadingLang: string | null;
  downloadProgress: DownloadProgressEvent | null;
  downloadError: { engineId: LocalEngineId; message: string } | null;
  onUpdateSettings: (next: AppSettings, immediate?: boolean) => void;
  onRefreshMicrophones: () => void;
  onDownloadModel: (
    engineId: LocalEngineId,
    language: string,
    precision: ModelPrecision
  ) => void;
  onDeleteModel: (engineId: LocalEngineId, language?: string) => void;
  onReplayStartup: () => void;
  onTestCloudConnection: (settings: AppSettings) => Promise<CloudTestResult>;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  t,
  uiLanguage,
  settings,
  microphones,
  catalog,
  downloadingEngine,
  downloadingLang,
  downloadProgress,
  downloadError,
  onUpdateSettings,
  onRefreshMicrophones,
  onDownloadModel,
  onDeleteModel,
  onReplayStartup,
  onTestCloudConnection,
}) => {
  const [showKey, setShowKey] = useState(false);
  const [testingCloud, setTestingCloud] = useState(false);
  const [cloudTestResult, setCloudTestResult] = useState<CloudTestResult | null>(null);
  const [capturingResetKey, setCapturingResetKey] = useState(false);
  const [capturingHoldKey, setCapturingHoldKey] = useState(false);
  const [capturingPttKey, setCapturingPttKey] = useState(false);
  const [capturingEmergencyKey, setCapturingEmergencyKey] = useState(false);

  const captureKeyFromEvent = (e: KeyboardEvent): string => {
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.code)) return e.code.toLowerCase();
    if (e.code.startsWith("Key") && e.code.length === 4) return e.code.slice(3).toLowerCase();
    if (e.code.startsWith("Digit") && e.code.length === 6) return e.code.slice(5);
    if (e.code === "ControlLeft") return "lctrl";
    if (e.code === "ControlRight") return "rctrl";
    if (e.code === "ShiftLeft") return "lshift";
    if (e.code === "ShiftRight") return "rshift";
    if (e.code === "AltLeft") return "lalt";
    if (e.code === "AltRight") return "ralt";
    if (e.code === "CapsLock") return "capslock";
    if (e.code === "Tab") return "tab";
    if (e.code === "Space") return "space";
    if (e.code === "Insert") return "insert";
    if (e.code === "Delete") return "delete";
    if (e.code === "Home") return "home";
    if (e.code === "End") return "end";
    if (e.code === "PageUp") return "pageup";
    if (e.code === "PageDown") return "pagedown";
    if (e.code === "Pause") return "pause";
    if (e.code === "Backquote") return "`";
    return "";
  };

  const updateRef = useRef(
    <K extends keyof AppSettings>(_key: K, _value: AppSettings[K], _immediate = false) => {}
  );

  useEffect(() => {
    if (!capturingResetKey && !capturingHoldKey && !capturingPttKey && !capturingEmergencyKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setCapturingResetKey(false);
        setCapturingHoldKey(false);
        setCapturingPttKey(false);
        setCapturingEmergencyKey(false);
        return;
      }
      const nextKey = captureKeyFromEvent(e);
      if (nextKey) {
        if (capturingResetKey) {
          updateRef.current("phase2ResetHotkey", nextKey, true);
          setCapturingResetKey(false);
        } else if (capturingHoldKey) {
          updateRef.current("holdToListenKey", nextKey, true);
          setCapturingHoldKey(false);
        } else if (capturingPttKey) {
          updateRef.current("discordPttKey", nextKey, true);
          setCapturingPttKey(false);
        } else if (capturingEmergencyKey) {
          updateRef.current("emergencyStopHotkey", nextKey, true);
          setCapturingEmergencyKey(false);
        }
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (!capturingHoldKey && !capturingPttKey) return;
      let btn = "";
      if (e.button === 1) btn = "mouse3";
      else if (e.button === 3) btn = "mouse4";
      else if (e.button === 4) btn = "mouse5";
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        if (capturingHoldKey) {
          updateRef.current("holdToListenKey", btn, true);
          setCapturingHoldKey(false);
        } else if (capturingPttKey) {
          updateRef.current("discordPttKey", btn, true);
          setCapturingPttKey(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mousedown", onMouseDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("mousedown", onMouseDown, true);
    };
  }, [capturingResetKey, capturingHoldKey, capturingPttKey, capturingEmergencyKey]);

  const update = <K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K],
    immediate = false
  ) => {
    setCloudTestResult(null);
    onUpdateSettings({ ...settings, [key]: value }, immediate);
  };
  updateRef.current = update;

  const activeLocalPrecision: ModelPrecision =
    settings.localEngine === "t_one"
      ? "fp32"
      : settings.localEngine === "gigaam_v4"
        ? "int8"
        : settings.enginePrecisions?.[settings.localEngine] === "fp32"
          ? "fp32"
          : "int8";
  const activeEngineStatus = catalog?.engines.find((e) => e.id === settings.localEngine);

  const handleSetEnginePrecision = (
    engine: LocalEngineId,
    precision: ModelPrecision,
    downloadLang: string | null
  ) => {
    setCloudTestResult(null);
    onUpdateSettings(
      {
        ...settings,
        enginePrecisions: {
          ...settings.enginePrecisions,
          [engine]: precision,
        },
      },
      true
    );
    if (downloadLang) {
      onDownloadModel(engine, downloadLang, precision);
    }
  };

  const handleTestCloud = async () => {
    setTestingCloud(true);
    setCloudTestResult(null);
    try {
      const res = await onTestCloudConnection(settings);
      setCloudTestResult(res);
    } catch (err) {
      setCloudTestResult({
        ok: false,
        latencyMs: 0,
        message: typeof err === "string" ? err : String(err),
      });
    } finally {
      setTestingCloud(false);
    }
  };

  const engines: Array<{
    id: SttMode;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
  }> = [
    {
      id: "local",
      title: t.settings.localTitle,
      subtitle: t.settings.localSubtitle(settings.localEngine, activeLocalPrecision),
      icon: <Cpu className="h-4 w-4 text-[#64D2FF]" />,
    },
    {
      id: "groq",
      title: t.settings.groqTitle,
      subtitle: t.settings.groqSubtitle,
      icon: <Globe className="h-4 w-4 text-[#BF5AF2]" />,
    },
    {
      id: "deepgram",
      title: t.settings.deepgramTitle,
      subtitle: t.settings.deepgramSubtitle,
      icon: <Radio className="h-4 w-4 text-[#30D158]" />,
    },
  ];

  return (
    <div className="custom-scroll h-full overflow-y-auto pr-1 space-y-4">
      {/* 0. UI Language Switcher */}
      <section className="liquid-glass-card flex flex-wrap items-center justify-between gap-4 rounded-3xl p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0A84FF]/20 border border-[#0A84FF]/35">
            <Languages className="h-4.5 w-4.5 text-[#64D2FF]" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">{t.settings.uiLanguageTitle}</h3>
            <p className="mt-0.5 text-xs text-white/50">{t.settings.uiLanguageDesc}</p>
          </div>
        </div>

        <div className="flex items-center rounded-2xl bg-black/35 p-1 border border-white/12">
          {(
            [
              { id: "ru", label: `${t.settings.russianLabel} (RU)` },
              { id: "en", label: `${t.settings.englishLabel} (EN)` },
            ] as const
          ).map((item) => {
            const active = uiLanguage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => update("uiLanguage", item.id, true)}
                className={`rounded-xl px-4 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                  active
                    ? "bg-[#0A84FF] text-white shadow-[0_2px_12px_rgba(10,132,255,0.45),inset_0_1px_1px_rgba(255,255,255,0.35)]"
                    : "text-white/60 hover:text-white"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 1. STT Engine Selector */}
      <section className="liquid-glass-card rounded-3xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4.5 w-4.5 text-[#0A84FF]" />
            <h3 className="text-sm font-semibold text-white">{t.settings.engineTitle}</h3>
          </div>
          {settings.sttMode === "local" && activeEngineStatus && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium border ${
                activeEngineStatus.activeReady
                  ? "bg-[#30D158]/15 text-[#30D158] border-[#30D158]/35"
                  : "bg-[#FF453A]/15 text-[#FF6961] border-[#FF453A]/35"
              }`}
            >
              {activeEngineStatus.activeReady
                ? t.settings.modelReady(
                    `${engineShortName(settings.localEngine)} · ${
                      activeEngineStatus.isMultilingual
                        ? "RU+EN"
                        : settings.localEngine === "t_one"
                          ? "RU"
                          : settings.language.toUpperCase()
                    } · ${activeLocalPrecision.toUpperCase()}`
                  )
                : t.settings.modelMissingBadge}
            </span>
          )}
        </div>

        {/* Quick 3-Mode Preset Switcher: Instant / Fast Words / Accurate */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-white/60">{t.settings.threeModesTitle}</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-2xl bg-black/30 p-1.5 border border-white/10">
            {(
              [
                {
                  id: "instant",
                  active: settings.recognitionPriority === "sound_only",
                  title: t.settings.modeInstantTitle,
                  desc: t.settings.modeInstantDesc,
                  accent: "bg-[#BF5AF2]/22 border-[#BF5AF2]/55",
                  apply: () =>
                    onUpdateSettings(
                      { ...settings, recognitionPriority: "sound_only" },
                      true
                    ),
                },
                {
                  id: "fast_words",
                  active:
                    settings.recognitionPriority !== "sound_only" &&
                    settings.sttMode === "local" &&
                    settings.localEngine === "kws",
                  title: t.settings.modeFastWordsTitle,
                  desc: t.settings.modeFastWordsDesc,
                  accent: "bg-[#64D2FF]/20 border-[#64D2FF]/55",
                  apply: () =>
                    onUpdateSettings(
                      {
                        ...settings,
                        sttMode: "local",
                        localEngine: "kws",
                        recognitionPriority:
                          settings.recognitionPriority === "sound_only"
                            ? "speech_first"
                            : settings.recognitionPriority,
                      },
                      true
                    ),
                },
                {
                  id: "accurate",
                  active:
                    settings.recognitionPriority !== "sound_only" &&
                    settings.sttMode === "local" &&
                    settings.localEngine === "gigaam_parakeet",
                  title: t.settings.modeAccurateTitle,
                  desc: t.settings.modeAccurateDesc,
                  accent: "bg-[#30D158]/20 border-[#30D158]/50",
                  apply: () =>
                    onUpdateSettings(
                      {
                        ...settings,
                        sttMode: "local",
                        localEngine: "gigaam_parakeet",
                        recognitionPriority:
                          settings.recognitionPriority === "sound_only"
                            ? "speech_first"
                            : settings.recognitionPriority,
                      },
                      true
                    ),
                },
              ] as const
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={preset.apply}
                className={`rounded-xl border px-3 py-2 text-left transition-all cursor-pointer ${
                  preset.active
                    ? `${preset.accent} shadow-[inset_0_1px_1px_rgba(255,255,255,0.22)]`
                    : "border-transparent bg-transparent hover:bg-white/[0.05]"
                }`}
              >
                <div className="text-xs font-semibold text-white">{preset.title}</div>
                <div className="mt-0.5 text-[10px] leading-snug text-white/55">{preset.desc}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Segmented Glass Engine Switcher */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-2xl bg-black/30 p-1.5 border border-white/10">
          {engines.map((eng) => {
            const active = settings.sttMode === eng.id;
            return (
              <button
                key={eng.id}
                type="button"
                onClick={() => update("sttMode", eng.id, true)}
                className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left transition-all cursor-pointer border ${
                  active
                    ? "bg-white/14 border-white/25 shadow-[inset_0_1px_1px_rgba(255,255,255,0.28),0_8px_20px_rgba(0,0,0,0.3)]"
                    : "bg-transparent border-transparent hover:bg-white/[0.05] text-white/70"
                }`}
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-black/35 border border-white/12">
                  {eng.icon}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">{eng.title}</div>
                  <div className="truncate text-[11px] text-white/50">{eng.subtitle}</div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Local Sherpa-ONNX Engine Catalog + `...` Menus */}
        {settings.sttMode === "local" && (
          <LocalEngineSelector
            t={t}
            uiLanguage={uiLanguage}
            speechLanguage={settings.language}
            selectedEngine={settings.localEngine}
            enginePrecisions={settings.enginePrecisions ?? {}}
            catalog={catalog}
            downloadingEngine={downloadingEngine}
            downloadingLang={downloadingLang}
            downloadProgress={downloadProgress}
            downloadError={downloadError}
            onSelectEngine={(engine) => update("localEngine", engine, true)}
            onSetEnginePrecision={handleSetEnginePrecision}
            onDownloadModel={onDownloadModel}
            onDeleteModel={onDeleteModel}
            onSwitchSpeechLanguage={(lang) => update("language", lang, true)}
          />
        )}

        {/* Cloud API configuration when Groq / OpenAI or Deepgram is active */}
        {settings.sttMode !== "local" && (
          <div className="rounded-2xl bg-black/25 border border-white/12 p-4 space-y-3.5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* API Key */}
              <div className={settings.sttMode === "deepgram" ? "" : "md:col-span-2"}>
                <label className="mb-1.5 block text-xs font-medium text-white/75">
                  {settings.sttMode === "deepgram"
                    ? t.settings.deepgramKeyLabel
                    : t.settings.groqKeyLabel}
                </label>
                <div className="relative flex items-center">
                  <input
                    type={showKey ? "text" : "password"}
                    value={
                      settings.sttMode === "deepgram"
                        ? settings.deepgramApiKey
                        : settings.groqApiKey
                    }
                    onChange={(e) =>
                      update(
                        settings.sttMode === "deepgram" ? "deepgramApiKey" : "groqApiKey",
                        e.target.value
                      )
                    }
                    placeholder={
                      settings.sttMode === "deepgram" ? "dg_..." : "gsk_... / sk-..."
                    }
                    className="w-full rounded-xl bg-black/40 border border-white/15 py-2 pl-3.5 pr-10 text-sm text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    className="absolute right-2.5 text-white/50 hover:text-white cursor-pointer"
                    title={showKey ? t.settings.hideKey : t.settings.showKey}
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {settings.sttMode === "groq" ? (
                <>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-white/75">
                      {t.settings.baseUrlLabel}
                    </label>
                    <input
                      type="text"
                      value={settings.groqBaseUrl}
                      onChange={(e) => update("groqBaseUrl", e.target.value)}
                      placeholder="https://api.groq.com/openai/v1/audio/transcriptions"
                      className="w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-xs text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-white/75">
                      {t.settings.modelLabel}
                    </label>
                    <input
                      type="text"
                      value={settings.groqModel}
                      onChange={(e) => update("groqModel", e.target.value)}
                      placeholder="whisper-large-v3-turbo"
                      className="w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-xs text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
                    />
                  </div>
                </>
              ) : (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-white/75">
                    {t.settings.deepgramModelLabel}
                  </label>
                  <input
                    type="text"
                    value={settings.deepgramModel}
                    onChange={(e) => update("deepgramModel", e.target.value)}
                    placeholder={t.settings.deepgramModelPlaceholder}
                    className="w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-xs text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={handleTestCloud}
                disabled={testingCloud}
                className="btn-accent-shimmer flex items-center gap-2 rounded-xl bg-[#0A84FF]/85 hover:bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white border border-white/20 shadow disabled:opacity-50 cursor-pointer"
              >
                {testingCloud ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wifi className="h-3.5 w-3.5" />
                )}
                <span>{t.settings.testConnection}</span>
              </button>

              {cloudTestResult && (
                <div
                  className={`flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-medium border ${
                    cloudTestResult.ok
                      ? "bg-[#30D158]/15 text-[#30D158] border-[#30D158]/40"
                      : "bg-[#FF453A]/15 text-[#FF6961] border-[#FF453A]/40"
                  }`}
                >
                  {cloudTestResult.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{cloudTestResult.message}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 2. Microphone & Audio/Recognition Parameters */}
      <section className="liquid-glass-card rounded-3xl p-5 space-y-5">
        <div className="flex items-center gap-2.5">
          <Sliders className="h-4.5 w-4.5 text-[#64D2FF]" />
          <h3 className="text-sm font-semibold text-white">{t.settings.micSectionTitle}</h3>
        </div>

        {/* Microphone Selector */}
        <div>
          <label className="mb-1.5 block text-xs font-medium text-white/75">
            {t.settings.inputDeviceLabel}
          </label>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Mic className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-white/45" />
              <select
                value={settings.inputDevice ?? ""}
                onChange={(e) => update("inputDevice", e.target.value || null, true)}
                className="w-full appearance-none rounded-2xl bg-black/35 border border-white/15 py-2 pl-10 pr-4 text-sm text-white focus:border-[#0A84FF] focus:outline-none"
              >
                <option value="" className="bg-[#0e1220]">
                  {t.settings.systemDefault}
                </option>
                {microphones.map((mic) => (
                  <option key={mic.id} value={mic.id} className="bg-[#0e1220]">
                    {mic.name} {mic.isDefault ? t.settings.defaultSuffix : ""}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={onRefreshMicrophones}
              title={t.settings.refreshMicsTooltip}
              className="rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 p-2.5 text-white/75 hover:text-white cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Recognition Priority Switcher */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-white/80">
            <Tooltip
              title={t.tooltips.recognitionPriority.title}
              content={t.tooltips.recognitionPriority.body}
            >
              <span className="inline-flex items-center gap-1.5 hover:text-white transition-colors cursor-help">
                <span>{t.settings.priorityLabel}</span>
                <HelpCircle className="h-3.5 w-3.5 shrink-0 text-white/35 hover:text-[#64D2FF]" />
              </span>
            </Tooltip>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 rounded-2xl bg-black/30 p-1.5 border border-white/10">
            {(
              [
                {
                  id: "speech_first" as RecognitionPriority,
                  title: t.settings.prioritySpeechFirst,
                  desc: t.settings.prioritySpeechFirstDesc,
                  accent: "bg-[#0A84FF]/22 border-[#0A84FF]/50",
                },
                {
                  id: "sound_first" as RecognitionPriority,
                  title: t.settings.prioritySoundFirst,
                  desc: t.settings.prioritySoundFirstDesc,
                  accent: "bg-[#BF5AF2]/22 border-[#BF5AF2]/50",
                },
                {
                  id: "speech_only" as RecognitionPriority,
                  title: t.settings.prioritySpeechOnly,
                  desc: t.settings.prioritySpeechOnlyDesc,
                  accent: "bg-[#30D158]/20 border-[#30D158]/50",
                },
                {
                  id: "sound_only" as RecognitionPriority,
                  title: t.settings.prioritySoundOnly,
                  desc: t.settings.prioritySoundOnlyDesc,
                  accent: "bg-[#FF9F0A]/20 border-[#FF9F0A]/50",
                },
              ]
            ).map((opt) => {
              const active = (settings.recognitionPriority ?? "speech_first") === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => update("recognitionPriority", opt.id, true)}
                  className={`rounded-xl px-3 py-2.5 text-left border transition-all cursor-pointer ${
                    active
                      ? `${opt.accent} shadow-[inset_0_1px_1px_rgba(255,255,255,0.22)]`
                      : "bg-transparent border-transparent hover:bg-white/[0.05]"
                  }`}
                >
                  <div className="text-xs font-semibold text-white">{opt.title}</div>
                  <div className="mt-0.5 text-[10px] leading-snug text-white/55">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Listening Mode & Discord PTT Protection */}
        <div className="space-y-3 rounded-2xl bg-black/25 border border-white/12 p-4">
          <div className="text-xs font-semibold text-white">{t.settings.listenModeTitle}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-xl bg-black/30 p-1 border border-white/10">
            {(
              [
                {
                  id: "always" as ListenMode,
                  title: t.settings.listenModeAlways,
                  desc: t.settings.listenModeAlwaysDesc,
                },
                {
                  id: "hold_to_listen" as ListenMode,
                  title: t.settings.listenModeHold,
                  desc: t.settings.listenModeHoldDesc,
                },
              ] as const
            ).map((opt) => {
              const active = (settings.listenMode ?? "always") === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => update("listenMode", opt.id, true)}
                  className={`rounded-lg border px-3 py-2 text-left transition-all cursor-pointer ${
                    active
                      ? "bg-[#0A84FF]/22 border-[#0A84FF]/55"
                      : "border-transparent hover:bg-white/[0.05]"
                  }`}
                >
                  <div className="text-xs font-semibold text-white">{opt.title}</div>
                  <div className="mt-0.5 text-[10px] text-white/50">{opt.desc}</div>
                </button>
              );
            })}
          </div>

          {(settings.listenMode ?? "always") === "hold_to_listen" && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span className="text-xs text-white/75">{t.settings.holdKeyLabel}</span>
              <button
                type="button"
                onClick={() => {
                  setCapturingResetKey(false);
                  setCapturingPttKey(false);
                  setCapturingEmergencyKey(false);
                  setCapturingHoldKey((v) => !v);
                }}
                className={`min-w-[92px] rounded-xl border px-3 py-1.5 font-mono text-xs font-bold uppercase cursor-pointer ${
                  capturingHoldKey
                    ? "bg-[#0A84FF]/25 border-[#64D2FF] text-[#64D2FF]"
                    : "bg-black/40 hover:bg-white/[0.08] border-white/20 text-white"
                }`}
              >
                {capturingHoldKey ? "…" : settings.holdToListenKey || "f9"}
              </button>
            </div>
          )}

          <div className="h-px bg-white/10" />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white">{t.settings.discordPttTitle}</div>
              <div className="mt-0.5 text-[10px] text-white/50">{t.settings.discordPttDesc}</div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              {Boolean(settings.discordPttSuppression) && (
                <button
                  type="button"
                  onClick={() => {
                    setCapturingResetKey(false);
                    setCapturingHoldKey(false);
                    setCapturingEmergencyKey(false);
                    setCapturingPttKey((v) => !v);
                  }}
                  title={t.settings.discordPttKeyLabel}
                  className={`min-w-[78px] rounded-xl border px-2.5 py-1 font-mono text-xs font-bold uppercase cursor-pointer ${
                    capturingPttKey
                      ? "bg-[#5865F2]/30 border-[#8B95FF] text-white"
                      : "bg-black/40 hover:bg-white/[0.08] border-white/20 text-white"
                  }`}
                >
                  {capturingPttKey ? "…" : settings.discordPttKey || "v"}
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(settings.discordPttSuppression)}
                onClick={() =>
                  update("discordPttSuppression", !settings.discordPttSuppression, true)
                }
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200 cursor-pointer ${
                  settings.discordPttSuppression
                    ? "bg-[#5865F2] border-[#8B95FF]/60 shadow-[0_0_12px_rgba(88,101,242,0.45)]"
                    : "bg-white/15 border-white/20"
                }`}
              >
                <span
                  className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform duration-200 ${
                    settings.discordPttSuppression ? "translate-x-5.5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>
          </div>
        </div>

        {/* Global Phase 2 Reset Hotkey */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-black/25 border border-[#FF9F0A]/25 px-4 py-3">
          <div>
            <div className="text-xs font-semibold text-white">
              {t.settings.phase2ResetHotkeyLabel}
            </div>
            <p className="mt-0.5 text-[10px] text-white/50">
              {t.settings.phase2ResetHotkeyHint}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setCapturingHoldKey(false);
              setCapturingPttKey(false);
              setCapturingEmergencyKey(false);
              setCapturingResetKey((v) => !v);
            }}
            className={`min-w-[88px] rounded-xl border px-3.5 py-1.5 font-mono text-xs font-bold uppercase cursor-pointer ${
              capturingResetKey
                ? "bg-[#FF9F0A]/25 border-[#FF9F0A] text-[#FFD08A] shadow-[0_0_14px_rgba(255,159,10,0.4)]"
                : "bg-black/40 hover:bg-white/[0.08] border-white/20 text-white"
            }`}
          >
            {capturingResetKey ? "…" : settings.phase2ResetHotkey || "f8"}
          </button>
        </div>

        {/* Global Emergency Stop Hotkey */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-black/25 border border-[#FF453A]/30 px-4 py-3">
          <div>
            <div className="text-xs font-semibold text-[#FF8A80]">
              {t.settings.emergencyStopLabel}
            </div>
            <p className="mt-0.5 text-[10px] text-white/50">
              {t.settings.emergencyStopHint}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setCapturingResetKey(false);
              setCapturingHoldKey(false);
              setCapturingPttKey(false);
              setCapturingEmergencyKey((v) => !v);
            }}
            className={`min-w-[88px] rounded-xl border px-3.5 py-1.5 font-mono text-xs font-bold uppercase cursor-pointer ${
              capturingEmergencyKey
                ? "bg-[#FF453A]/30 border-[#FF6961] text-white shadow-[0_0_14px_rgba(255,69,58,0.45)]"
                : "bg-black/40 hover:bg-white/[0.08] border-[#FF453A]/35 text-[#FF8A80]"
            }`}
          >
            {capturingEmergencyKey ? "…" : settings.emergencyStopHotkey || "f10"}
          </button>
        </div>

        <div className="h-px bg-white/10" />

        <ToggleRow
          title={t.settings.noiseSuppressionTitle}
          description={t.settings.noiseSuppressionDesc}
          tooltip={t.tooltips.noiseSuppression}
          checked={settings.noiseSuppressionEnabled ?? false}
          onChange={(v) => update("noiseSuppressionEnabled", v, true)}
        />

        {/* Sliders Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
          <SliderRow
            label={t.settings.noiseGateLabel}
            valueLabel={`${(settings.noiseGateRms * 1000).toFixed(0)} RMS`}
            tooltip={t.tooltips.noiseGate}
            min={0}
            max={0.1}
            step={0.001}
            value={settings.noiseGateRms}
            onChange={(v) => update("noiseGateRms", v)}
          />

          <SliderRow
            label={t.settings.hotwordsLabel}
            valueLabel={settings.hotwordsScore.toFixed(1)}
            tooltip={t.tooltips.hotwords}
            min={0.5}
            max={5.0}
            step={0.1}
            value={settings.hotwordsScore}
            onChange={(v) => update("hotwordsScore", v)}
          />

          <SliderRow
            label={t.settings.cooldownLabel}
            valueLabel={`${settings.cooldownMs} ${t.settings.msUnit}`}
            tooltip={t.tooltips.cooldown}
            min={0}
            max={1500}
            step={25}
            value={settings.cooldownMs}
            onChange={(v) => update("cooldownMs", Math.round(v))}
          />

          <SliderRow
            label={t.settings.keyHoldLabel}
            valueLabel={`${settings.keyHoldMs} ${t.settings.msUnit}`}
            tooltip={t.tooltips.keyHold}
            min={15}
            max={100}
            step={5}
            value={settings.keyHoldMs}
            onChange={(v) => update("keyHoldMs", Math.round(v))}
          />

          <SliderRow
            label={t.settings.fuzzyLabel}
            valueLabel={`${Math.round(settings.fuzzyThreshold * 100)}%`}
            tooltip={t.tooltips.fuzzyThreshold}
            min={70}
            max={100}
            step={1}
            value={Math.round(settings.fuzzyThreshold * 100)}
            onChange={(v) => update("fuzzyThreshold", v / 100)}
          />

          {settings.sttMode === "groq" && (
            <SliderRow
              label={t.settings.groqVadLabel}
              valueLabel={`${settings.groqVadSilenceMs} ${t.settings.msUnit}`}
              tooltip={t.tooltips.groqVad}
              min={180}
              max={600}
              step={20}
              value={settings.groqVadSilenceMs}
              onChange={(v) => update("groqVadSilenceMs", Math.round(v))}
            />
          )}
        </div>
      </section>

      {/* 3. Background & GPU Performance Toggles */}
      <section className="liquid-glass-card rounded-3xl p-5 space-y-3">
        <h3 className="text-sm font-semibold text-white">{t.settings.bgSectionTitle}</h3>

        <ToggleRow
          title={t.settings.minimizeToTrayTitle}
          description={t.settings.minimizeToTrayDesc}
          checked={settings.minimizeToTray}
          onChange={(v) => update("minimizeToTray", v, true)}
        />

        <div className="h-px bg-white/10" />

        <ToggleRow
          title={t.settings.simpleGlassTitle}
          description={t.settings.simpleGlassDesc}
          tooltip={t.tooltips.simpleGlass}
          checked={settings.simpleGlass}
          onChange={(v) => update("simpleGlass", v, true)}
        />

        <div className="h-px bg-white/10" />

        <div className="flex items-center justify-between gap-4 py-1">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-white">
              {t.settings.startupAnimationTitle}
            </div>
            <div className="mt-0.5 text-[11px] text-white/50">
              {t.settings.startupAnimationDesc}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onReplayStartup}
              className="flex items-center gap-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 px-3 py-1.5 text-xs font-medium text-white/85 hover:text-white transition-all cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[#64D2FF]" />
              <span>{t.settings.replayStartupBtn}</span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={settings.startupAnimation}
              onClick={() => update("startupAnimation", !settings.startupAnimation, true)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200 cursor-pointer ${
                settings.startupAnimation
                  ? "bg-[#30D158] border-[#6EE78F]/50 shadow-[0_0_12px_rgba(48,209,88,0.4)]"
                  : "bg-white/15 border-white/20"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform duration-200 ${
                  settings.startupAnimation ? "translate-x-5.5" : "translate-x-0.5"
                }`}
              />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};

interface SliderRowProps {
  label: string;
  valueLabel: string;
  tooltip?: TooltipText;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  valueLabel,
  tooltip,
  min,
  max,
  step,
  value,
  onChange,
}) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between gap-2 text-xs">
      {tooltip ? (
        <Tooltip title={tooltip.title} content={tooltip.body}>
          <span className="inline-flex items-center gap-1.5 font-medium text-white/80 hover:text-white transition-colors cursor-help">
            <span>{label}</span>
            <HelpCircle className="h-3.5 w-3.5 shrink-0 text-white/35 hover:text-[#64D2FF] transition-colors" />
          </span>
        </Tooltip>
      ) : (
        <span className="font-medium text-white/80">{label}</span>
      )}
      <span className="shrink-0 rounded-lg bg-white/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#64D2FF] border border-white/12">
        {valueLabel}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="glass-slider w-full"
    />
  </div>
);

interface ToggleRowProps {
  title: string;
  description: string;
  tooltip?: TooltipText;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({
  title,
  description,
  tooltip,
  checked,
  onChange,
}) => (
  <div className="flex items-center justify-between gap-4 py-1">
    <div>
      {tooltip ? (
        <Tooltip title={tooltip.title} content={tooltip.body}>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white cursor-help">
            <span>{title}</span>
            <HelpCircle className="h-3.5 w-3.5 shrink-0 text-white/35 hover:text-[#64D2FF] transition-colors" />
          </span>
        </Tooltip>
      ) : (
        <div className="text-xs font-semibold text-white">{title}</div>
      )}
      <div className="mt-0.5 text-[11px] text-white/50">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200 cursor-pointer ${
        checked
          ? "bg-[#30D158] border-[#6EE78F]/50 shadow-[0_0_12px_rgba(48,209,88,0.4)]"
          : "bg-white/15 border-white/20"
      }`}
    >
      <span
        className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? "translate-x-5.5" : "translate-x-0.5"
        }`}
      />
    </button>
  </div>
);
