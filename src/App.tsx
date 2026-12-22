import React, { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Sidebar } from "./components/Sidebar";
import { BindsTab } from "./components/BindsTab";
import { BindModal } from "./components/BindModal";
import { AwakeningModal } from "./components/AwakeningModal";
import { CatalogAuthModal } from "./components/CatalogAuthModal";
import { CatalogTab } from "./components/CatalogTab";
import { FolderModal } from "./components/FolderModal";
import { LiveLogTab } from "./components/LiveLogTab";
import { PublishBuildModal } from "./components/PublishBuildModal";
import { SettingsTab } from "./components/SettingsTab";
import { LanguageOnboardingModal } from "./components/LanguageOnboardingModal";
import { StartupSplash } from "./components/StartupSplash";
import {
  authMe,
  CatalogAuthError,
  clearStoredAuth,
  loadStoredAuth,
} from "./catalogApi";
import { getTranslations } from "./i18n";
import type {
  ActiveTab,
  AppConfig,
  AppSettings,
  AudioDeviceInfo,
  BindEntry,
  BindFolder,
  CatalogUser,
  CloudTestResult,
  DownloadProgressEvent,
  EngineStatusEvent,
  KeyTriggeredEvent,
  Language,
  LocalEngineId,
  LocalModelsCatalog,
  LogEntry,
  MacroStep,
  ModelPrecision,
  Phase2StateEvent,
  PhaseScope,
  SpeechPartialEvent,
  UiLanguage,
  WavDryRunSummary,
} from "./types";

const MAX_LOG_ENTRIES = 160;

export const App: React.FC = () => {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>("binds");
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState<EngineStatusEvent | null>(null);
  const [catalog, setCatalog] = useState<LocalModelsCatalog | null>(null);
  const [downloadingEngine, setDownloadingEngine] = useState<LocalEngineId | null>(null);
  const [downloadingLang, setDownloadingLang] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressEvent | null>(null);
  const [downloadError, setDownloadError] = useState<{
    engineId: LocalEngineId;
    message: string;
  } | null>(null);
  const [microphones, setMicrophones] = useState<AudioDeviceInfo[]>([]);
  const [lastPartial, setLastPartial] = useState("");
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [testingWav, setTestingWav] = useState(false);
  const [wavTestMessage, setWavTestMessage] = useState<string | null>(null);
  const [triggerCount, setTriggerCount] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingBind, setEditingBind] = useState<BindEntry | null>(null);
  const [bindModalInitialScope, setBindModalInitialScope] = useState<PhaseScope>("both");
  const [selectedFolderId, setSelectedFolderId] = useState<string | "all">("all");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("vb_sidebar_collapsed") === "1";
    } catch {
      return false;
    }
  });
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<BindFolder | null>(null);
  const [awakeningModalState, setAwakeningModalState] = useState<{
    open: boolean;
    folder: BindFolder | null;
    triggerBind: BindEntry | null;
  }>({ open: false, folder: null, triggerBind: null });
  const [phase2States, setPhase2States] = useState<Record<string, Phase2StateEvent>>({});
  const [lastTriggeredBind, setLastTriggeredBind] = useState<{
    id: string;
    seq: number;
  } | null>(null);
  const triggerFlashTimerRef = useRef<number | null>(null);
  const triggerFlashSeqRef = useRef(0);
  const [catalogAuth, setCatalogAuth] = useState<{ token: string | null; user: CatalogUser | null }>(
    () => loadStoredAuth()
  );
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [publishFolderId, setPublishFolderId] = useState<string | null>(null);
  const [pendingPublishFolderId, setPendingPublishFolderId] = useState<string | null>(null);
  const [catalogRefreshKey, setCatalogRefreshKey] = useState(0);
  const [animationsPaused, setAnimationsPaused] = useState(false);
  const [splashState, setSplashState] = useState<{ active: boolean; runId: number }>({
    active: false,
    runId: 0,
  });
  const initialSplashCheckedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSettingsRef = useRef<AppSettings | null>(null);
  const latestAllBindsDisabledRef = useRef(false);
  const catalogTokenRef = useRef<string | null>(catalogAuth.token);
  const lastAuthVerifyAtRef = useRef(0);
  const lastAuthVerifyTokenRef = useRef<string | null>(null);
  catalogTokenRef.current = catalogAuth.token;
  latestAllBindsDisabledRef.current = Boolean(config?.settings.allBindsDisabled);

  const uiLang: UiLanguage = config?.settings.uiLanguage === "en" ? "en" : "ru";
  const uiLangRef = useRef<UiLanguage>(uiLang);
  uiLangRef.current = uiLang;
  const t = getTranslations(uiLang);

  useEffect(() => {
    document.title = t.app.title;
  }, [t.app.title]);

  const refreshCatalog = useCallback(async () => {
    try {
      const cat = await invoke<LocalModelsCatalog>("get_local_models_catalog");
      setCatalog(cat);
    } catch (err) {
      console.error("Failed to fetch models catalog:", err);
    }
  }, []);

  const loadInitialState = useCallback(async () => {
    try {
      const [cfg, active, cat, mics] = await Promise.all([
        invoke<AppConfig>("get_config"),
        invoke<boolean>("is_listening"),
        invoke<LocalModelsCatalog>("get_local_models_catalog"),
        invoke<AudioDeviceInfo[]>("list_microphones"),
      ]);
      setConfig(cfg);
      if (!initialSplashCheckedRef.current) {
        initialSplashCheckedRef.current = true;
        if (cfg.settings.startupAnimation) {
          setSplashState({ active: true, runId: 1 });
        }
      }
      setListening(active);
      setCatalog(cat);
      setMicrophones(mics);
      await invoke("get_status");
      await invoke("get_phase2_states");
    } catch (err) {
      console.error("Failed to initialize VoiceBind:", err);
    }
  }, []);

  useEffect(() => {
    void loadInitialState();
  }, [loadInitialState]);

  // Freeze CSS animations & inform backend when window loses focus or hides
  useEffect(() => {
    const syncVisibility = () => {
      const isHidden = document.visibilityState === "hidden" || !document.hasFocus();
      setAnimationsPaused(isHidden);
      void invoke("set_ui_visible", { visible: !isHidden }).catch(() => {});
    };

    const onBlur = () => {
      setAnimationsPaused(true);
      void invoke("set_ui_visible", { visible: false }).catch(() => {});
    };

    const onFocus = () => {
      const hidden = document.visibilityState === "hidden";
      setAnimationsPaused(hidden);
      void invoke("set_ui_visible", { visible: !hidden }).catch(() => {});
    };

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", syncVisibility);
    syncVisibility();

    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, []);

  // Subscribe to backend real-time events
  useEffect(() => {
    const unlisteners: Array<() => void> = [];
    let cancelled = false;

    const setup = async () => {
      const u2 = await listen<SpeechPartialEvent>("speech_partial", (ev) => {
        const p = ev.payload;
        setLastPartial(p.isFinal ? "" : p.text);
        setLogs((prev) => {
          const entry: LogEntry = {
            id: `s-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            kind: "speech",
            text: p.text,
            isFinal: p.isFinal,
            engine: p.engine,
            latencyMs: p.latencyMs,
            utteranceMs: p.utteranceMs ?? null,
            timestampMs: Date.now(),
          };
          return [entry, ...prev].slice(0, MAX_LOG_ENTRIES);
        });
      });
      const u3 = await listen<KeyTriggeredEvent>("key_triggered", (ev) => {
        const k = ev.payload;
        setTriggerCount((c) => c + 1);
        if ((k.status ?? "ACCEPTED") === "ACCEPTED" && k.bindId) {
          triggerFlashSeqRef.current += 1;
          setLastTriggeredBind({ id: k.bindId, seq: triggerFlashSeqRef.current });
          if (triggerFlashTimerRef.current !== null) {
            window.clearTimeout(triggerFlashTimerRef.current);
          }
          triggerFlashTimerRef.current = window.setTimeout(() => {
            setLastTriggeredBind(null);
            triggerFlashTimerRef.current = null;
          }, 680);
        }
        setLogs((prev) => {
          const entry: LogEntry = {
            id: `k-${k.timestampMs}-${Math.random().toString(36).slice(2, 6)}`,
            kind: "trigger",
            triggerKind: k.triggerKind,
            actionType: k.actionType ?? "key",
            launchTarget: k.launchTarget ?? null,
            text: k.matchedText,
            isFinal: true,
            engine: k.engine,
            latencyMs: k.latencyMs,
            utteranceMs: k.utteranceMs ?? null,
            timestampMs: k.timestampMs,
            key: k.key,
            phrase: k.phrase,
            score: k.score,
            status: k.status ?? "ACCEPTED",
          };
          return [entry, ...prev].slice(0, MAX_LOG_ENTRIES);
        });
      });
      const u4 = await listen<EngineStatusEvent>("engine_status", (ev) => {
        setStatus(ev.payload);
        setListening(ev.payload.listening);
        if (!ev.payload.listening) {
          setLastPartial("");
        }
      });
      const u5 = await listen<DownloadProgressEvent>("download-progress", (ev) => {
        setDownloadProgress(ev.payload);
        if (ev.payload.stage === "error") {
          setDownloadError({
            engineId: ev.payload.engineId as LocalEngineId,
            message: ev.payload.message,
          });
        }
      });
      const u6 = await listen<Phase2StateEvent>("phase2_state", (ev) => {
        const p2 = ev.payload;
        setPhase2States((prev) => {
          const next = { ...prev };
          if (p2.active) next[p2.folderId] = p2;
          else delete next[p2.folderId];
          return next;
        });
        if (p2.reason !== "sync") {
          const uiText = getTranslations(uiLangRef.current);
          const msg =
            p2.reason === "triggered"
              ? uiText.folders.phase2LogStart(p2.folderName)
              : p2.reason === "expired"
                ? uiText.folders.phase2LogExpired(p2.folderName)
                : uiText.folders.phase2LogReset(p2.folderName);
          setLogs((prev) => {
            const entry: LogEntry = {
              id: `p2-${p2.timestampMs}-${Math.random().toString(36).slice(2, 6)}`,
              kind: "phase2",
              phase2Active: p2.active,
              phase2Reason: p2.reason,
              text: msg,
              isFinal: true,
              engine: "Phase 2",
              latencyMs: 0,
              timestampMs: p2.timestampMs,
            };
            return [entry, ...prev].slice(0, MAX_LOG_ENTRIES);
          });
        }
      });

      const u8 = await listen<number>("emergency_stop", (ev) => {
        const ts = ev.payload || Date.now();
        const uiText = getTranslations(uiLangRef.current);
        setLogs((prev) => {
          const entry: LogEntry = {
            id: `estop-${ts}-${Math.random().toString(36).slice(2, 6)}`,
            kind: "phase2",
            phase2Active: true,
            phase2Reason: "emergency_stop",
            text: uiText.log.emergencyStopLog,
            isFinal: true,
            engine: "Emergency Stop",
            latencyMs: 0,
            timestampMs: ts,
          };
          return [entry, ...prev].slice(0, MAX_LOG_ENTRIES);
        });
      });

      if (cancelled) {
        u2();
        u3();
        u4();
        u5();
        u6();
        u8();
      } else {
        unlisteners.push(u2, u3, u4, u5, u6, u8);
      }
    };

    void setup();
    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (triggerFlashTimerRef.current !== null) {
        window.clearTimeout(triggerFlashTimerRef.current);
        triggerFlashTimerRef.current = null;
      }
    };
  }, []);

  const persistSettings = useCallback(
    (nextSettings: AppSettings, immediate = false) => {
      pendingSettingsRef.current = nextSettings;
      setConfig((prev) => (prev ? { ...prev, settings: nextSettings } : prev));
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const commit = () => {
        const snapshot = pendingSettingsRef.current ?? nextSettings;
        pendingSettingsRef.current = null;
        const merged: AppSettings = {
          ...snapshot,
          allBindsDisabled: latestAllBindsDisabledRef.current,
        };
        void invoke<AppConfig>("save_settings", { settings: merged })
          .then((saved) => {
            setConfig(saved);
            void refreshCatalog();
          })
          .catch((err) => console.error("save_settings failed:", err));
      };
      if (immediate) {
        commit();
      } else {
        saveTimerRef.current = window.setTimeout(commit, 120);
      }
    },
    [refreshCatalog]
  );

  const handleLanguageChange = (lang: Language) => {
    if (!config || config.settings.language === lang) return;
    persistSettings({ ...config.settings, language: lang }, true);
  };

  const handleSelectInitialUiLanguage = (selected: UiLanguage) => {
    if (!config) return;
    persistSettings({ ...config.settings, uiLanguage: selected }, true);
  };

  const handleToggleListening = async () => {
    try {
      const next = await invoke<boolean>("toggle_listening");
      setListening(next);
    } catch (err) {
      console.error("toggle_listening failed:", err);
    }
  };

  const handleSaveBind = async (bind: BindEntry) => {
    const updated = await invoke<AppConfig>("upsert_bind", { bind });
    setConfig(updated);
  };

  const handleDeleteBind = async (bindId: string) => {
    const updated = await invoke<AppConfig>("delete_bind", { bindId });
    setConfig(updated);
  };

  useEffect(() => {
    const hasTimer = Object.values(phase2States).some(
      (s) => s.active && s.mode === "timer" && typeof s.remainingSec === "number" && s.remainingSec > 0
    );
    if (!hasTimer) return;
    const id = window.setInterval(() => {
      setPhase2States((prev) => {
        let changed = false;
        const next: Record<string, Phase2StateEvent> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v.active && v.mode === "timer" && typeof v.remainingSec === "number") {
            const rem = Math.max(0, v.remainingSec - 1);
            if (rem !== v.remainingSec) changed = true;
            next[k] = { ...v, remainingSec: rem };
          } else {
            next[k] = v;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase2States]);

  const handleToggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("vb_sidebar_collapsed", next ? "1" : "0");
      } catch {
        // ignore storage failures
      }
      return next;
    });
  };

  const handleDisableAllFolders = async () => {
    latestAllBindsDisabledRef.current = false;
    if (pendingSettingsRef.current) {
      pendingSettingsRef.current = {
        ...pendingSettingsRef.current,
        allBindsDisabled: false,
      };
    }
    try {
      const updated = await invoke<AppConfig>("disable_all_folders");
      latestAllBindsDisabledRef.current = Boolean(updated.settings.allBindsDisabled);
      setConfig(updated);
    } catch (err) {
      console.error("disable_all_folders failed:", err);
    }
  };

  const handleTogglePhase2 = (folderId: string) => {
    void invoke("toggle_phase2", { folderId });
  };

  const handleSaveFolder = async (folder: BindFolder) => {
    const updated = await invoke<AppConfig>("upsert_folder", { folder });
    setConfig(updated);
  };

  const handleToggleFolder = async (folderId: string, enabled: boolean) => {
    const updated = await invoke<AppConfig>("toggle_folder", { folderId, enabled });
    setConfig(updated);
  };

  const handleDeleteFolder = async (folderId: string) => {
    try {
      const updated = await invoke<AppConfig>("delete_folder", { folderId });
      setConfig(updated);
      if (selectedFolderId === folderId) setSelectedFolderId("all");
    } catch (err) {
      console.error("delete_folder failed:", err);
    }
  };

  const handleExportFolder = async (folderId: string) => {
    try {
      await invoke("export_folder_to_file", { folderId });
    } catch (err) {
      console.error("export_folder_to_file failed:", err);
    }
  };

  const handleImportFolder = async () => {
    try {
      const updated = await invoke<AppConfig | null>("import_folder_from_file");
      if (updated) {
        setConfig(updated);
        const imported = updated.folders[updated.folders.length - 1];
        if (imported) setSelectedFolderId(imported.id);
      }
    } catch (err) {
      console.error("import_folder_from_file failed:", err);
    }
  };

  const handleVerifyCatalogSession = useCallback(async () => {
    const token = catalogAuth.token;
    if (!token) return;
    if (
      lastAuthVerifyTokenRef.current === token &&
      Date.now() - lastAuthVerifyAtRef.current < 10 * 60_000
    ) {
      return;
    }
    try {
      const freshUser = await authMe(token);
      if (catalogTokenRef.current !== token) return;
      lastAuthVerifyTokenRef.current = token;
      lastAuthVerifyAtRef.current = Date.now();
      setCatalogAuth({ token, user: freshUser });
    } catch (err) {
      if (catalogTokenRef.current !== token) return;
      if (err instanceof CatalogAuthError && err.status === 401) {
        lastAuthVerifyTokenRef.current = null;
        lastAuthVerifyAtRef.current = 0;
        clearStoredAuth();
        setCatalogAuth({ token: null, user: null });
      }
    }
  }, [catalogAuth.token]);

  const handleCatalogLogout = () => {
    lastAuthVerifyTokenRef.current = null;
    lastAuthVerifyAtRef.current = 0;
    clearStoredAuth();
    setCatalogAuth({ token: null, user: null });
  };

  const handleOpenPublish = (folderId?: string | null) => {
    const targetId =
      folderId ??
      (selectedFolderId !== "all"
        ? selectedFolderId
        : config?.folders?.[0]?.id ?? null);
    if (!catalogAuth.token || !catalogAuth.user) {
      setPendingPublishFolderId(targetId);
      setAuthModalOpen(true);
      return;
    }
    setPublishFolderId(targetId);
    setPublishModalOpen(true);
  };

  const handleAuthenticated = (token: string, user: CatalogUser) => {
    setCatalogAuth({ token, user });
    if (pendingPublishFolderId !== null) {
      setPublishFolderId(pendingPublishFolderId);
      setPendingPublishFolderId(null);
      setPublishModalOpen(true);
    }
  };

  const handleToggleBind = async (bindId: string, enabled: boolean) => {
    const updated = await invoke<AppConfig>("toggle_bind", { bindId, enabled });
    setConfig(updated);
  };

  const handleTestBind = async (key: string, holdDurationMs?: number | null) => {
    try {
      await invoke("test_bind_key", {
        key,
        holdDurationMs: holdDurationMs ?? null,
      });
    } catch (err) {
      console.error("test_bind_key failed:", err);
    }
  };

  const handleTestMacro = async (steps: MacroStep[]) => {
    try {
      await invoke("test_bind_macro", { steps });
    } catch (err) {
      console.error("test_bind_macro failed:", err);
    }
  };

  const handleTestLaunch = async (target: string) => {
    try {
      await invoke("test_launch_target", { target });
    } catch (err) {
      console.error("test_launch_target failed:", err);
    }
  };

  const handleRefreshMicrophones = async () => {
    try {
      const mics = await invoke<AudioDeviceInfo[]>("list_microphones");
      setMicrophones(mics);
    } catch (err) {
      console.error("list_microphones failed:", err);
    }
  };

  const handleRecheckModels = async () => {
    await refreshCatalog();
    if (config) {
      persistSettings(config.settings, true);
    }
  };

  const handleDownloadModel = async (
    engineId: LocalEngineId,
    language: string,
    precision: ModelPrecision
  ) => {
    setDownloadingEngine(engineId);
    setDownloadingLang(language);
    setDownloadError(null);
    setDownloadProgress(null);
    try {
      const updated = await invoke<LocalModelsCatalog>("download_local_model", {
        engineId,
        language,
        precision,
      });
      setCatalog(updated);
      await invoke("get_status");
    } catch (err) {
      setDownloadError({
        engineId,
        message: typeof err === "string" ? err : String(err),
      });
    } finally {
      setDownloadingEngine(null);
      setDownloadingLang(null);
    }
  };

  const handleDeleteModel = async (engineId: LocalEngineId, language?: string) => {
    try {
      const updated = await invoke<LocalModelsCatalog>("delete_local_model", {
        engineId,
        language: language ?? null,
      });
      setCatalog(updated);
      setDownloadError(null);
      await invoke("get_status");
    } catch (err) {
      setDownloadError({
        engineId,
        message: typeof err === "string" ? err : String(err),
      });
    }
  };

  const handleTestCloudConnection = async (s: AppSettings): Promise<CloudTestResult> => {
    const apiKey = s.sttMode === "deepgram" ? s.deepgramApiKey : s.groqApiKey;
    const model = s.sttMode === "deepgram" ? s.deepgramModel : s.groqModel;
    return invoke<CloudTestResult>("test_cloud_connection", {
      mode: s.sttMode,
      apiKey,
      baseUrl: s.groqBaseUrl,
      model,
      language: s.language,
      uiLanguage: s.uiLanguage,
    });
  };

  const handleHideToTray = () => {
    void invoke("hide_to_tray");
  };

  const handleReplayStartup = () => {
    setSplashState((prev) => ({ active: true, runId: prev.runId + 1 }));
  };

  const handleSplashComplete = useCallback(() => {
    setSplashState((prev) => ({ ...prev, active: false }));
  }, []);

  if (!config) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#05060b] text-white/60 text-sm">
        {t.app.loading}
      </div>
    );
  }

  const rootClasses = [
    "relative flex h-screen w-screen overflow-hidden bg-[#05060b]",
    animationsPaused ? "animations-paused" : "",
    config.settings.simpleGlass ? "simple-glass" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={rootClasses} data-vb-root="true">
      {/* Ambient Liquid Mesh Gradient Layer (softened for readability) */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="ambient-blob-a absolute -left-24 -top-24 h-[440px] w-[440px] rounded-full bg-[#0A84FF]/14 blur-[110px]" />
        <div className="ambient-blob-b absolute right-[-80px] top-[15%] h-[420px] w-[420px] rounded-full bg-[#7E5BEF]/12 blur-[120px]" />
        <div className="ambient-blob-c absolute bottom-[-120px] left-[28%] h-[400px] w-[460px] rounded-full bg-[#32ADE6]/12 blur-[120px]" />
      </div>

      {/* Two-column Foreground App Shell: Fixed Sidebar + Full-height Workspace */}
      <div className="relative z-10 flex h-full w-full overflow-hidden">
        <Sidebar
          t={t}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={handleToggleSidebarCollapsed}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          triggerCount={triggerCount}
          language={config.settings.language}
          onLanguageChange={handleLanguageChange}
          onHideToTray={handleHideToTray}
          folders={config.folders ?? []}
          binds={config.binds}
          selectedFolderId={selectedFolderId}
          onSelectFolder={setSelectedFolderId}
          onAddFolder={() => {
            setEditingFolder(null);
            setFolderModalOpen(true);
          }}
          onImportFolder={handleImportFolder}
          onDisableAllFolders={handleDisableAllFolders}
          onToggleFolder={handleToggleFolder}
          onEditFolder={(f) => {
            setEditingFolder(f);
            setFolderModalOpen(true);
          }}
          onExportFolder={handleExportFolder}
          onPublishFolder={(folderId) => handleOpenPublish(folderId)}
          onDeleteFolder={handleDeleteFolder}
          phase2States={phase2States}
          listening={listening}
          noiseGateRms={config.settings.noiseGateRms}
          sttMode={config.settings.sttMode}
          localEngine={config.settings.localEngine}
          enginePrecisions={config.settings.enginePrecisions ?? {}}
          recognitionPriority={config.settings.recognitionPriority ?? "speech_first"}
          status={status}
          lastPartial={lastPartial}
          onToggleListening={handleToggleListening}
        />

        <main
          key={activeTab}
          className="tab-enter min-w-0 flex-1 overflow-hidden px-5 py-4"
        >
          {activeTab === "binds" && (
            <BindsTab
              t={t}
              folders={config.folders ?? []}
              selectedFolderId={selectedFolderId}
              onToggleFolder={handleToggleFolder}
              onUpdateFolder={handleSaveFolder}
              phase2States={phase2States}
              onTogglePhase2={handleTogglePhase2}
              onOpenAwakeningModal={(folder, triggerBind) =>
                setAwakeningModalState({ open: true, folder, triggerBind })
              }
              binds={config.binds}
              activeLanguage={config.settings.language}
              sttMode={config.settings.sttMode}
              localEngine={config.settings.localEngine}
              enginePrecisions={config.settings.enginePrecisions ?? {}}
              recognitionPriority={config.settings.recognitionPriority ?? "speech_first"}
              catalog={catalog}
              lastTriggeredBind={lastTriggeredBind}
              onAddBind={(initialScope) => {
                setEditingBind(null);
                setBindModalInitialScope(initialScope ?? "both");
                setModalOpen(true);
              }}
              onEditBind={(b) => {
                setEditingBind(b);
                setBindModalInitialScope(b.phaseScope ?? "both");
                setModalOpen(true);
              }}
              onDeleteBind={handleDeleteBind}
              onToggleBind={handleToggleBind}
              onTestBind={handleTestBind}
              onTestMacro={handleTestMacro}
              onTestLaunch={handleTestLaunch}
              onRecheckModels={handleRecheckModels}
              onGoToSettings={() => setActiveTab("settings")}
            />
          )}

          {activeTab === "catalog" && (
            <CatalogTab
              t={t}
              uiLanguage={uiLang}
              token={catalogAuth.token}
              user={catalogAuth.user}
              refreshKey={catalogRefreshKey}
              onVerifySession={handleVerifyCatalogSession}
              onOpenAuth={() => {
                setPendingPublishFolderId(null);
                setAuthModalOpen(true);
              }}
              onLogout={handleCatalogLogout}
              onOpenPublish={() => handleOpenPublish(null)}
              onInstalledFolder={(updated) => {
                setConfig(updated);
                const newest = updated.folders[updated.folders.length - 1];
                if (newest) setSelectedFolderId(newest.id);
              }}
            />
          )}

          {activeTab === "log" && (
            <LiveLogTab
              t={t}
              uiLanguage={uiLang}
              logs={logs}
              listening={listening}
              testingWav={testingWav}
              wavTestMessage={wavTestMessage}
              onTestWav={() => {
                setTestingWav(true);
                setWavTestMessage(null);
                void invoke<WavDryRunSummary | null>("test_wav_dry_run")
                  .then((summary) => {
                    if (summary) {
                      const base = t.log.wavSummary(
                        summary.fileName,
                        summary.acceptedCount,
                        summary.duplicateCount,
                        summary.elapsedMs
                      );
                      const dtwInfo =
                        summary.engineLabel === "Online DTW"
                          ? (summary.dtwTemplatesLoaded ?? 0) === 0
                            ? " · DTW: 0"
                            : summary.bestDtwName && (summary.bestDtwScore ?? 0) > 0
                              ? ` · DTW: ${summary.bestDtwName} ${Math.round((summary.bestDtwScore ?? 0) * 100)}%`
                              : ""
                          : "";
                      setWavTestMessage(base + dtwInfo);
                    }
                  })
                  .catch((err) => {
                    setWavTestMessage(typeof err === "string" ? err : String(err));
                  })
                  .finally(() => {
                    setTestingWav(false);
                  });
              }}
              onClear={() => {
                setLogs([]);
                setTriggerCount(0);
                setWavTestMessage(null);
              }}
            />
          )}

          {activeTab === "settings" && (
            <SettingsTab
              t={t}
              uiLanguage={uiLang}
              settings={config.settings}
              microphones={microphones}
              catalog={catalog}
              downloadingEngine={downloadingEngine}
              downloadingLang={downloadingLang}
              downloadProgress={downloadProgress}
              downloadError={downloadError}
              onUpdateSettings={(next, immediate) => persistSettings(next, Boolean(immediate))}
              onRefreshMicrophones={handleRefreshMicrophones}
              onDownloadModel={handleDownloadModel}
              onDeleteModel={handleDeleteModel}
              onReplayStartup={handleReplayStartup}
              onTestCloudConnection={handleTestCloudConnection}
            />
          )}
        </main>
      </div>

      <BindModal
        t={t}
        open={modalOpen}
        editingBind={editingBind}
        folders={config.folders ?? []}
        defaultFolderId={
          selectedFolderId !== "all"
            ? selectedFolderId
            : config.folders?.[0]?.id ?? "general"
        }
        initialPhaseScope={bindModalInitialScope}
        defaultLanguage={config.settings.language}
        defaultCooldownMs={config.settings.cooldownMs}
        defaultKeyHoldMs={config.settings.keyHoldMs}
        onClose={() => setModalOpen(false)}
        onSave={handleSaveBind}
      />

      <FolderModal
        t={t}
        open={folderModalOpen}
        editingFolder={editingFolder}
        onClose={() => setFolderModalOpen(false)}
        onSave={handleSaveFolder}
      />

      <AwakeningModal
        t={t}
        open={awakeningModalState.open}
        folder={awakeningModalState.folder}
        existingTrigger={awakeningModalState.triggerBind}
        defaultLanguage={config.settings.language}
        onClose={() => setAwakeningModalState({ open: false, folder: null, triggerBind: null })}
        onSaveFolder={handleSaveFolder}
        onSaveBind={handleSaveBind}
      />

      <CatalogAuthModal
        t={t}
        open={authModalOpen}
        onClose={() => {
          setAuthModalOpen(false);
          setPendingPublishFolderId(null);
        }}
        onAuthenticated={handleAuthenticated}
      />

      <PublishBuildModal
        t={t}
        open={publishModalOpen}
        folders={config.folders ?? []}
        binds={config.binds}
        initialFolderId={publishFolderId}
        token={catalogAuth.token}
        onClose={() => setPublishModalOpen(false)}
        onNeedAuth={() => {
          setPublishModalOpen(false);
          setPendingPublishFolderId(publishFolderId);
          setAuthModalOpen(true);
        }}
        onPublished={() => {
          setCatalogRefreshKey((k) => k + 1);
          setActiveTab("catalog");
        }}
      />

      <LanguageOnboardingModal
        open={config.settings.uiLanguage === null}
        onSelectLanguage={handleSelectInitialUiLanguage}
      />

      {splashState.active && (
        <StartupSplash key={splashState.runId} onComplete={handleSplashComplete} />
      )}
    </div>
  );
};

export default App;
