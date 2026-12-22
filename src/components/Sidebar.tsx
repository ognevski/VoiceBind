import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  AudioLines,
  AudioWaveform,
  ChevronDown,
  Compass,
  Cpu,
  Download,
  Flame,
  FolderOpen,
  Globe,
  Keyboard,
  Layers,
  Mic,
  Minimize2,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  PowerOff,
  Radio,
  Search,
  Settings,
  Trash2,
  Upload,
  UploadCloud,
  Zap,
} from "lucide-react";
import { FolderAvatar } from "./FolderAvatar";
import type { Translations } from "../i18n";
import type {
  ActiveTab,
  BindEntry,
  BindFolder,
  EngineStatusEvent,
  Language,
  LocalEngineId,
  ModelPrecision,
  Phase2StateEvent,
  RecognitionPriority,
  SttMode,
  VoiceLevelEvent,
} from "../types";

interface SidebarProps {
  t: Translations;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  triggerCount: number;
  language: Language;
  onLanguageChange: (lang: Language) => void;
  onHideToTray: () => void;
  // Folders
  folders: BindFolder[];
  binds: BindEntry[];
  selectedFolderId: string | "all";
  onSelectFolder: (id: string | "all") => void;
  onAddFolder: () => void;
  onImportFolder: () => void;
  onDisableAllFolders: () => void;
  onToggleFolder: (folderId: string, enabled: boolean) => void;
  onEditFolder: (folder: BindFolder) => void;
  onExportFolder: (folderId: string) => void;
  onPublishFolder: (folderId: string) => void;
  onDeleteFolder: (folderId: string) => void;
  phase2States: Record<string, Phase2StateEvent>;
  // Bottom listening/engine block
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

interface SidebarMicMeterProps {
  t: Translations;
  collapsed: boolean;
  listening: boolean;
  noiseGateRms: number;
  sttMode: SttMode;
  localEngine: LocalEngineId;
  enginePrecisions: Record<string, ModelPrecision>;
  recognitionPriority: RecognitionPriority;
  status: EngineStatusEvent | null;
  lastPartial: string;
}

/**
 * Isolated 25 FPS `voice_level` subscriber so mic RMS ticks never re-render App or Sidebar lists.
 */
const SidebarMicMeter: React.FC<SidebarMicMeterProps> = React.memo(
  ({
    t,
    collapsed,
    listening,
    noiseGateRms,
    sttMode,
    localEngine,
    enginePrecisions,
    recognitionPriority,
    status,
    lastPartial,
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
    const hasError = Boolean(status && !status.ready && status.error);

    const engineBadge = (() => {
      if (recognitionPriority === "sound_only") {
        return {
          label: t.dock.soundOnlyLabel,
          icon: <AudioLines className="h-3.5 w-3.5 text-[#64D2FF]" />,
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
        icon: <Globe className="h-3.5 w-3.5 text-[#64D2FF]" />,
        hint: t.dock.groqHint,
      };
    })();

    if (collapsed) {
      return (
        <div
          className="flex flex-col items-center gap-1.5"
          title={`${engineBadge.label} · ${engineBadge.hint}`}
        >
          <div className="relative flex h-8 w-8 items-center justify-center rounded-xl bg-black/30 border border-white/[0.08]">
            {engineBadge.icon}
            <span
              className={`absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ${
                hasError
                  ? "bg-[#FF453A]"
                  : listening
                    ? aboveGate
                      ? "bg-[#30D158] shadow-[0_0_6px_#30D158]"
                      : "bg-[#30D158]/80"
                    : "bg-white/30"
              }`}
            />
          </div>
          <div className="relative h-1.5 w-10 overflow-hidden rounded-full bg-black/45 border border-white/[0.08]">
            <div
              className={`h-full w-full origin-left rounded-full transition-transform duration-75 ${
                aboveGate
                  ? "bg-gradient-to-r from-[#0A84FF] to-[#30D158]"
                  : "bg-white/25"
              }`}
              style={{ transform: `scaleX(${listening ? normLevel : 0})` }}
            />
          </div>
        </div>
      );
    }

    return (
      <div className="rounded-xl bg-black/25 border border-white/[0.08] p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {engineBadge.icon}
            <span className="truncate text-[11px] font-semibold text-white/90">
              {engineBadge.label}
            </span>
          </div>
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              hasError
                ? "bg-[#FF453A] shadow-[0_0_6px_#FF453A]"
                : listening
                  ? "bg-[#30D158] shadow-[0_0_6px_#30D158]"
                  : "bg-white/30"
            }`}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px] text-white/45">
          <span className="truncate">{engineBadge.hint}</span>
          <span className="shrink-0 tabular-nums font-mono text-white/40">
            {(voiceLevel.rms * 1000).toFixed(0)}/{(noiseGateRms * 1000).toFixed(0)}
          </span>
        </div>

        {/* Linear RMS bar with Noise Gate marker */}
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-black/50 border border-white/[0.08]">
          <div
            className={`h-full w-full origin-left rounded-full transition-transform duration-75 ${
              aboveGate
                ? "bg-gradient-to-r from-[#0A84FF] via-[#30D158] to-[#64D2FF]"
                : "bg-white/25"
            }`}
            style={{ transform: `scaleX(${listening ? normLevel : 0})` }}
          />
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-[#FFD60A]/90"
            style={{ left: `${normGate * 100}%` }}
            title={`${t.dock.noiseGateTooltip}: ${noiseGateRms.toFixed(3)}`}
          />
        </div>

        <div className="min-h-[14px] truncate text-[10px]">
          {hasError ? (
            <span className="text-[#FF6961]">{status?.error}</span>
          ) : lastPartial ? (
            <span className="text-[#64D2FF]">«{lastPartial}»</span>
          ) : listening ? (
            aboveGate ? (
              <span className="text-[#30D158]">{t.dock.speechAboveGate}</span>
            ) : (
              <span className="text-white/45">
                {status?.deviceName || t.dock.microphoneFallback}
              </span>
            )
          ) : (
            <span className="text-white/40">{t.dock.pressListenHint}</span>
          )}
        </div>
      </div>
    );
  }
);

SidebarMicMeter.displayName = "SidebarMicMeter";

interface OpenMenuState {
  folderId: string;
  top: number;
  left: number;
  openUp: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  t,
  collapsed,
  onToggleCollapsed,
  activeTab,
  onTabChange,
  triggerCount,
  language,
  onLanguageChange,
  onHideToTray,
  folders,
  binds,
  selectedFolderId,
  onSelectFolder,
  onAddFolder,
  onImportFolder,
  onDisableAllFolders,
  onToggleFolder,
  onEditFolder,
  onExportFolder,
  onPublishFolder,
  onDeleteFolder,
  phase2States,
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
  const [foldersOpen, setFoldersOpen] = useState(true);
  const [folderQuery, setFolderQuery] = useState("");
  const [menuState, setMenuState] = useState<OpenMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: "binds", label: t.nav.binds, icon: <Keyboard className="h-4 w-4 shrink-0" /> },
    { id: "catalog", label: t.nav.catalog, icon: <Compass className="h-4 w-4 shrink-0" /> },
    {
      id: "log",
      label: t.nav.liveLog,
      icon: <Activity className="h-4 w-4 shrink-0" />,
      badge: triggerCount > 0 ? triggerCount : undefined,
    },
    { id: "settings", label: t.nav.settings, icon: <Settings className="h-4 w-4 shrink-0" /> },
  ];

  const allFoldersOff = useMemo(
    () => folders.length > 0 && folders.every((f) => !f.enabled),
    [folders]
  );

  const bindCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of binds) {
      const fid = b.folderId ?? "general";
      map.set(fid, (map.get(fid) ?? 0) + 1);
    }
    return map;
  }, [binds]);

  const filteredFolders = useMemo(() => {
    const q = folderQuery.trim().toLowerCase();
    if (!q) return folders;
    return folders.filter((f) => f.name.toLowerCase().includes(q));
  }, [folders, folderQuery]);

  const activeMenuFolder = useMemo(
    () => (menuState ? folders.find((f) => f.id === menuState.folderId) ?? null : null),
    [menuState, folders]
  );

  // Close folder portal menu on outside click, Escape, or scroll/resize
  useEffect(() => {
    if (!menuState) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      if ((target as Element | null)?.closest?.("[data-folder-menu-trigger='true']")) return;
      setMenuState(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuState(null);
    };
    const closeMenu = () => setMenuState(null);
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", closeMenu);
    window.addEventListener("scroll", closeMenu, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", closeMenu);
      window.removeEventListener("scroll", closeMenu, true);
    };
  }, [menuState]);

  const openFolderMenu = (e: React.MouseEvent<HTMLButtonElement>, folderId: string) => {
    e.stopPropagation();
    if (menuState?.folderId === folderId) {
      setMenuState(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const estimatedHeight = 168;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estimatedHeight + 12 && rect.top > estimatedHeight;
    const menuWidth = 188;
    const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
    const top = openUp ? rect.top - 6 : rect.bottom + 6;
    setMenuState({ folderId, top, left, openUp });
  };

  const handleSelectFolderClick = (id: string | "all") => {
    onSelectFolder(id);
    if (activeTab !== "binds") {
      onTabChange("binds");
    }
  };

  return (
    <aside
      className={`liquid-glass relative z-20 flex h-full shrink-0 flex-col border-y-0 border-l-0 border-r border-white/[0.10] transition-[width] duration-200 ease-out ${
        collapsed ? "w-[68px]" : "w-[252px]"
      }`}
    >
      {/* Header */}
      <div
        className={`flex shrink-0 border-b border-white/[0.08] ${
          collapsed
            ? "flex-col items-center gap-2 px-2 py-3"
            : "items-center justify-between gap-2 px-3.5 py-3"
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0A84FF]/35 via-[#38BDF8]/25 to-[#6366F1]/30 border border-white/15 shadow-[inset_0_1px_1px_rgba(255,255,255,0.28)]">
            <AudioWaveform className="h-4.5 w-4.5 text-[#64D2FF]" />
          </div>
          {!collapsed && (
            <span className="truncate text-[15px] font-semibold tracking-tight text-white">
              VoiceBind
            </span>
          )}
        </div>

        <div className={`flex items-center gap-1 ${collapsed ? "flex-col" : "shrink-0"}`}>
          <button
            type="button"
            onClick={onHideToTray}
            title={t.nav.toTrayTooltip}
            aria-label={t.nav.toTray}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-white/60 hover:text-white cursor-pointer"
          >
            <Minimize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuState(null);
              onToggleCollapsed();
            }}
            title={collapsed ? t.nav.expandSidebar : t.nav.collapseSidebar}
            aria-label={collapsed ? t.nav.expandSidebar : t.nav.collapseSidebar}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-white/60 hover:text-white cursor-pointer"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Navigation */}
      <nav className={`shrink-0 space-y-1 ${collapsed ? "px-2 py-2.5" : "px-2.5 py-2.5"}`}>
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              title={collapsed ? item.label : undefined}
              className={`relative flex w-full items-center rounded-xl border text-[13px] font-medium cursor-pointer ${
                collapsed ? "justify-center px-0 py-2.5" : "justify-between gap-2 px-3 py-2"
              } ${
                isActive
                  ? "bg-[#0A84FF]/18 text-white border-[#0A84FF]/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
                  : "text-white/65 hover:text-white hover:bg-white/[0.06] border-transparent"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className={isActive ? "text-[#64D2FF]" : "text-white/55"}>
                  {item.icon}
                </span>
                {!collapsed && <span className="truncate whitespace-nowrap">{item.label}</span>}
              </span>
              {item.badge !== undefined &&
                (collapsed ? (
                  <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-[#64D2FF]" />
                ) : (
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-[#0A84FF]/25 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-[#64D2FF] border border-[#0A84FF]/35">
                    {item.badge > 99 ? "99+" : item.badge}
                  </span>
                ))}
            </button>
          );
        })}
      </nav>

      <div className="mx-3 h-px shrink-0 bg-white/[0.08]" />

      {/* Folders Section */}
      {collapsed ? (
        <div className="custom-scroll flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-y-auto px-2 py-2.5">
          <button
            type="button"
            onClick={() => handleSelectFolderClick("all")}
            title={t.folders.all}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border cursor-pointer ${
              selectedFolderId === "all" && activeTab === "binds"
                ? "bg-[#0A84FF]/22 border-[#0A84FF]/50 text-white"
                : "bg-white/[0.04] hover:bg-white/[0.10] border-white/[0.08] text-white/65"
            }`}
          >
            <Layers className="h-4 w-4" />
          </button>

          {folders.map((folder) => {
            const isSelected = selectedFolderId === folder.id && activeTab === "binds";
            const p2Active = Boolean(phase2States[folder.id]?.active);
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => handleSelectFolderClick(folder.id)}
                title={`${folder.name} (${bindCounts.get(folder.id) ?? 0})`}
                className={`relative shrink-0 rounded-xl border p-0.5 cursor-pointer ${
                  p2Active
                    ? "border-[#00F5FF]/75 shadow-[0_0_10px_rgba(0,245,255,0.45)]"
                    : isSelected
                      ? "border-[#0A84FF]/65 bg-[#0A84FF]/15"
                      : "border-transparent hover:border-white/20"
                } ${!folder.enabled ? "opacity-45" : ""}`}
              >
                <FolderAvatar name={folder.name} iconUrl={folder.iconUrl} size="md" />
                {p2Active && (
                  <Flame className="blue-flame-badge absolute -right-1 -top-1 h-3.5 w-3.5 text-[#00F5FF] fill-[#0A84FF]" />
                )}
              </button>
            );
          })}

          <button
            type="button"
            onClick={onAddFolder}
            title={t.folders.addFolder}
            className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-dashed border-white/20 bg-white/[0.04] hover:bg-white/[0.10] text-white/60 hover:text-white cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-2.5 py-2.5">
          {/* Folders Section Header */}
          <div className="flex shrink-0 items-center justify-between gap-1 px-1 pb-1.5">
            <button
              type="button"
              onClick={() => setFoldersOpen((v) => !v)}
              className="flex min-w-0 items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-white/50 hover:text-white/85 cursor-pointer"
            >
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                  foldersOpen ? "rotate-0" : "-rotate-90"
                }`}
              />
              <span className="truncate">{t.folders.sectionTitle}</span>
            </button>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={onAddFolder}
                title={t.folders.addFolder}
                aria-label={t.folders.addFolder}
                className="flex h-6 w-6 items-center justify-center rounded-lg bg-white/[0.05] hover:bg-white/[0.13] border border-white/[0.08] text-white/65 hover:text-white cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onImportFolder}
                title={t.folders.importJson}
                aria-label={t.folders.importJson}
                className="flex h-6 w-6 items-center justify-center rounded-lg bg-white/[0.05] hover:bg-white/[0.13] border border-white/[0.08] text-white/65 hover:text-white cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Collapsible Folder Controls + List */}
          <div
            className="collapse-grid min-h-0 flex-1"
            data-open={foldersOpen ? "true" : "false"}
          >
            <div className="collapse-grid-inner flex h-full min-h-0 flex-col gap-2">
              {/* Disable All button directly under header */}
              <button
                type="button"
                disabled={allFoldersOff}
                onClick={onDisableAllFolders}
                title={allFoldersOff ? t.folders.allFoldersDisabled : t.folders.disableAllFoldersTooltip}
                className={`flex shrink-0 w-full items-center justify-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium cursor-pointer ${
                  allFoldersOff
                    ? "bg-white/[0.03] border-white/[0.06] text-white/35 cursor-default"
                    : "bg-white/[0.05] hover:bg-[#FF453A]/16 border-white/[0.08] hover:border-[#FF453A]/35 text-white/75 hover:text-[#FF8B84]"
                }`}
              >
                <PowerOff className="h-3 w-3 shrink-0" />
                <span className="truncate whitespace-nowrap">
                  {allFoldersOff ? t.folders.allFoldersDisabled : t.folders.disableAllFolders}
                </span>
              </button>

              {/* Folder Search Input */}
              <div className="flex shrink-0 items-center gap-1.5 rounded-xl bg-black/30 border border-white/[0.08] px-2.5 py-1.5 focus-within:border-[#0A84FF]/50">
                <Search className="h-3 w-3 shrink-0 text-white/40" />
                <input
                  type="text"
                  value={folderQuery}
                  onChange={(e) => setFolderQuery(e.target.value)}
                  placeholder={t.folders.searchPlaceholder}
                  className="w-full min-w-0 bg-transparent text-[11px] text-white placeholder:text-white/35 focus:outline-none"
                />
              </div>

              {/* Scrollable Folder List */}
              <div className="custom-scroll flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
                {!folderQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => handleSelectFolderClick("all")}
                    className={`flex shrink-0 w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs font-medium cursor-pointer ${
                      selectedFolderId === "all" && activeTab === "binds"
                        ? "bg-[#0A84FF]/18 border-[#0A84FF]/40 text-white"
                        : "bg-transparent hover:bg-white/[0.06] border-transparent text-white/70 hover:text-white"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#64D2FF]" />
                      <span className="truncate">{t.folders.all}</span>
                    </span>
                    <span className="shrink-0 rounded-md bg-black/30 px-1.5 py-0.5 font-mono text-[10px] text-white/55">
                      {binds.length}
                    </span>
                  </button>
                )}

                {filteredFolders.length === 0 ? (
                  <div className="px-2 py-4 text-center text-[11px] text-white/35">
                    {t.folders.noFoldersMatch}
                  </div>
                ) : (
                  filteredFolders.map((folder) => {
                    const isSelected = selectedFolderId === folder.id && activeTab === "binds";
                    const count = bindCounts.get(folder.id) ?? 0;
                    const p2Active = Boolean(phase2States[folder.id]?.active);
                    const menuOpen = menuState?.folderId === folder.id;

                    return (
                      <div
                        key={folder.id}
                        onClick={() => handleSelectFolderClick(folder.id)}
                        className={`group relative flex shrink-0 items-center gap-2 rounded-xl border px-2 py-1.5 cursor-pointer transition-colors ${
                          p2Active
                            ? "bg-[#0A84FF]/16 border-[#00F5FF]/50 shadow-[0_0_14px_-4px_rgba(0,245,255,0.45)]"
                            : isSelected
                              ? "bg-[#0A84FF]/16 border-[#0A84FF]/40 text-white"
                              : "bg-transparent hover:bg-white/[0.06] border-transparent text-white/80"
                        } ${!folder.enabled ? "opacity-55" : ""}`}
                      >
                        <FolderAvatar name={folder.name} iconUrl={folder.iconUrl} size="sm" />

                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-white">
                            {folder.name}
                          </span>
                          {p2Active && (
                            <Flame
                              className="blue-flame-badge h-3.5 w-3.5 shrink-0 text-[#00F5FF] fill-[#0A84FF]"
                              aria-label="Awakening active"
                            />
                          )}
                          <span className="shrink-0 font-mono text-[10px] text-white/40">
                            {count}
                          </span>
                        </div>

                        <div
                          className="flex shrink-0 items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            data-folder-menu-trigger="true"
                            onClick={(e) => openFolderMenu(e, folder.id)}
                            title={t.folders.menuTooltip}
                            className={`flex h-5 w-5 items-center justify-center rounded-md text-white/55 hover:bg-white/12 hover:text-white cursor-pointer transition-opacity ${
                              isSelected || menuOpen
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100"
                            }`}
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={folder.enabled}
                            title={t.folders.enableTooltip}
                            onClick={() => onToggleFolder(folder.id, !folder.enabled)}
                            className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors duration-150 cursor-pointer ${
                              folder.enabled
                                ? "bg-[#30D158] border-[#6EE78F]/50"
                                : "bg-white/15 border-white/15"
                            }`}
                          >
                            <span
                              className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform duration-150 ${
                                folder.enabled ? "translate-x-3.5" : "translate-x-0.5"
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
          </div>
        </div>
      )}

      {/* Bottom Control Block (replaces StatusDock) */}
      <div className="mt-auto shrink-0 space-y-2 border-t border-white/[0.08] p-2.5">
        <SidebarMicMeter
          t={t}
          collapsed={collapsed}
          listening={listening}
          noiseGateRms={noiseGateRms}
          sttMode={sttMode}
          localEngine={localEngine}
          enginePrecisions={enginePrecisions}
          recognitionPriority={recognitionPriority}
          status={status}
          lastPartial={lastPartial}
        />

        {/* Primary Listen / Listening button */}
        <button
          type="button"
          onClick={onToggleListening}
          title={collapsed ? (listening ? t.dock.listening : t.dock.listen) : undefined}
          className={`btn-listen-pill flex w-full items-center justify-center gap-2 rounded-xl border font-semibold cursor-pointer ${
            collapsed ? "h-10 px-0" : "py-2.5 px-3 text-sm"
          } ${
            listening
              ? "listen-btn-active bg-gradient-to-b from-[#34C759] to-[#248A3D] text-white border-[#86EFAC]/50"
              : "bg-gradient-to-b from-[#0A84FF] to-[#0060DF] hover:from-[#1A8EFF] hover:to-[#0A74FF] text-white border-white/25 shadow-[0_8px_22px_-6px_rgba(10,132,255,0.55),inset_0_1px_1px_rgba(255,255,255,0.3)]"
          }`}
        >
          {listening ? (
            <>
              <Mic className="h-4 w-4 shrink-0" />
              {!collapsed && (
                <>
                  <span className="truncate whitespace-nowrap">{t.dock.listening}</span>
                  <Zap className="h-3.5 w-3.5 shrink-0 text-white/90" />
                </>
              )}
            </>
          ) : (
            <>
              <Mic className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate whitespace-nowrap">{t.dock.listen}</span>}
            </>
          )}
        </button>

        {/* Compact Speech Language switcher (RU / EN) */}
        {collapsed ? (
          <button
            type="button"
            title={t.nav.speechLangTooltip}
            onClick={() => onLanguageChange(language === "ru" ? "en" : "ru")}
            className="flex w-full items-center justify-center rounded-xl bg-black/30 hover:bg-white/[0.08] border border-white/[0.08] py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#64D2FF] cursor-pointer"
          >
            {language}
          </button>
        ) : (
          <div
            className="grid grid-cols-2 gap-1 rounded-xl bg-black/30 p-1 border border-white/[0.08]"
            title={t.nav.speechLangTooltip}
          >
            {(["ru", "en"] as const).map((lang) => {
              const active = language === lang;
              return (
                <button
                  key={lang}
                  type="button"
                  onClick={() => onLanguageChange(lang)}
                  className={`rounded-lg py-1 text-[11px] font-semibold uppercase tracking-wider cursor-pointer ${
                    active
                      ? "bg-[#0A84FF] text-white shadow-[0_2px_10px_rgba(10,132,255,0.4),inset_0_1px_1px_rgba(255,255,255,0.28)]"
                      : "text-white/55 hover:text-white"
                  }`}
                >
                  {lang}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Folder Context Menu Portal */}
      {menuState &&
        activeMenuFolder &&
        createPortal(
          <div
            ref={menuRef}
            className="liquid-glass-modal modal-enter fixed z-[9999] w-[188px] rounded-xl p-1.5 space-y-0.5"
            style={{
              left: `${menuState.left}px`,
              top: menuState.openUp ? undefined : `${menuState.top}px`,
              bottom: menuState.openUp
                ? `${window.innerHeight - menuState.top}px`
                : undefined,
            }}
          >
            <button
              type="button"
              onClick={() => {
                const target = activeMenuFolder;
                setMenuState(null);
                onEditFolder(target);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-white/85 hover:bg-white/[0.10] hover:text-white cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5 text-white/55" />
              <span>{t.folders.editTooltip}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const fid = activeMenuFolder.id;
                setMenuState(null);
                onExportFolder(fid);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-white/85 hover:bg-white/[0.10] hover:text-white cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-white/55" />
              <span>{t.folders.exportTooltip}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const fid = activeMenuFolder.id;
                setMenuState(null);
                onPublishFolder(fid);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-white/85 hover:bg-white/[0.10] hover:text-white cursor-pointer"
            >
              <UploadCloud className="h-3.5 w-3.5 text-[#64D2FF]" />
              <span>{t.catalog.publishFolderTooltip}</span>
            </button>

            {folders.length > 1 && (
              <>
                <div className="my-1 h-px bg-white/[0.08]" />
                <button
                  type="button"
                  onClick={() => {
                    const fid = activeMenuFolder.id;
                    setMenuState(null);
                    onDeleteFolder(fid);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#FF8B84] hover:bg-[#FF453A]/18 hover:text-[#FF6961] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t.folders.deleteTooltip}</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}
    </aside>
  );
};
