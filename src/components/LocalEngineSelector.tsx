import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  HelpCircle,
  Loader2,
  MoreHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";
import { InfoHint, Tooltip } from "./Tooltip";
import type { Translations } from "../i18n";
import type {
  DownloadProgressEvent,
  Language,
  LocalEngineId,
  LocalEngineStatus,
  LocalModelsCatalog,
  ModelPrecision,
  UiLanguage,
} from "../types";

interface LocalEngineSelectorProps {
  t: Translations;
  uiLanguage: UiLanguage;
  speechLanguage: Language;
  selectedEngine: LocalEngineId;
  enginePrecisions: Record<string, ModelPrecision>;
  catalog: LocalModelsCatalog | null;
  downloadingEngine: LocalEngineId | null;
  downloadingLang: string | null;
  downloadProgress: DownloadProgressEvent | null;
  downloadError: { engineId: LocalEngineId; message: string } | null;
  onSelectEngine: (engine: LocalEngineId) => void;
  onSetEnginePrecision: (
    engine: LocalEngineId,
    precision: ModelPrecision,
    downloadLang: string | null
  ) => void;
  onDownloadModel: (
    engine: LocalEngineId,
    language: string,
    precision: ModelPrecision
  ) => void;
  onDeleteModel: (engine: LocalEngineId, language?: string) => void;
  onSwitchSpeechLanguage?: (lang: Language) => void;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  right: number;
  placement: "down" | "up";
}

const ENGINE_ORDER: LocalEngineId[] = [
  "gigaam_parakeet",
  "gigaam_v4",
  "t_one",
  "kws",
  "whisper",
];

function badgeClassForTone(tone: "recommended" | "stable" | "fast" | undefined): string {
  switch (tone) {
    case "recommended":
      return "bg-gradient-to-r from-[#FFD60A]/20 via-[#0A84FF]/22 to-[#64D2FF]/20 border-[#FFD60A]/45 text-[#FFE066] shadow-[0_0_12px_-3px_rgba(255,214,10,0.45)]";
    case "stable":
      return "bg-[#30D158]/14 border-[#30D158]/40 text-[#6EE78F]";
    case "fast":
      return "bg-[#64D2FF]/14 border-[#64D2FF]/40 text-[#7CE0FF]";
    default:
      return "bg-white/10 border-white/15 text-white/75";
  }
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

function buildInstalledBadge(
  status: LocalEngineStatus | undefined,
  activePrec: ModelPrecision
): string | null {
  if (!status || !status.anyInstalled) return null;
  if (status.isMultilingual) {
    const multi = status.languages[0];
    if (!multi) return null;
    if (multi.activeInstalled) {
      return `RU+EN · ${activePrec.toUpperCase()}`;
    }
    const alt = multi.fp32Installed ? "FP32" : "INT8";
    return `RU+EN · ${alt}`;
  }

  const ru = status.languages.find((l) => l.lang === "ru");
  const en = status.languages.find((l) => l.lang === "en");
  const parts: string[] = [];
  if (ru && (ru.int8Installed || ru.fp32Installed)) {
    parts.push("RU");
  }
  if (en && (en.int8Installed || en.fp32Installed)) {
    parts.push("EN");
  }
  if (parts.length === 0) return null;
  return `${parts.join("+")} · ${activePrec.toUpperCase()}`;
}

export const LocalEngineSelector: React.FC<LocalEngineSelectorProps> = ({
  t,
  uiLanguage,
  speechLanguage,
  selectedEngine,
  enginePrecisions,
  catalog,
  downloadingEngine,
  downloadingLang,
  downloadProgress,
  downloadError,
  onSelectEngine,
  onSetEnginePrecision,
  onDownloadModel,
  onDeleteModel,
  onSwitchSpeechLanguage,
}) => {
  const [openMenuEngine, setOpenMenuEngine] = useState<LocalEngineId | null>(null);
  const [renderedEngine, setRenderedEngine] = useState<LocalEngineId | null>(null);
  const [menuVisible, setMenuVisible] = useState(false);
  const [menuCoords, setMenuCoords] = useState<MenuCoords>({
    top: 0,
    right: 24,
    placement: "down",
  });

  const buttonRefs = useRef<Partial<Record<LocalEngineId, HTMLButtonElement | null>>>({});
  const menuRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const computeCoords = useCallback((engineId: LocalEngineId): MenuCoords => {
    const btn = buttonRefs.current[engineId];
    if (!btn) {
      return { top: 100, right: 24, placement: "down" };
    }
    const rect = btn.getBoundingClientRect();
    const measuredH = menuRef.current?.offsetHeight || 290;
    // Leave safe clearance for bottom StatusDock (~88px)
    const spaceBelow = window.innerHeight - 92 - rect.bottom - 8;
    const spaceAbove = rect.top - 16 - 8;
    const openUpward = spaceBelow < measuredH && spaceAbove > spaceBelow;
    const right = Math.max(12, window.innerWidth - rect.right);

    if (openUpward) {
      const bottom = Math.max(12, window.innerHeight - rect.top + 8);
      return { bottom, right, placement: "up" };
    }
    const maxTop = Math.max(12, window.innerHeight - measuredH - 12);
    const top = Math.min(rect.bottom + 8, maxTop);
    return { top, right, placement: "down" };
  }, []);

  const openMenuFor = useCallback(
    (engineId: LocalEngineId) => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setOpenMenuEngine(engineId);
      setRenderedEngine(engineId);
      setMenuCoords(computeCoords(engineId));
      setMenuVisible(false);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setMenuVisible(true);
        });
      });
    },
    [computeCoords]
  );

  const closeMenu = useCallback(() => {
    if (openMenuEngine === null && renderedEngine === null) return;
    setOpenMenuEngine(null);
    setMenuVisible(false);
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      setRenderedEngine(null);
      closeTimerRef.current = null;
    }, 170);
  }, [openMenuEngine, renderedEngine]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!renderedEngine) return;
    setMenuCoords(computeCoords(renderedEngine));
  }, [renderedEngine, catalog, activePrecisionKey(enginePrecisions, renderedEngine), computeCoords]);

  useEffect(() => {
    if (!openMenuEngine) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const anchorBtn = buttonRefs.current[openMenuEngine];
      if (menuRef.current?.contains(target)) return;
      if (anchorBtn?.contains(target)) return;
      closeMenu();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeMenu();
      }
    };
    const handleScrollOrResize = () => {
      closeMenu();
    };

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScrollOrResize, { capture: true, passive: true });
    window.addEventListener("resize", handleScrollOrResize);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScrollOrResize, { capture: true });
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [openMenuEngine, closeMenu]);

  const busyDownloading = downloadingEngine !== null;

  const portalStatus = renderedEngine
    ? catalog?.engines.find((e) => e.id === renderedEngine)
    : undefined;
  const portalPrecision: ModelPrecision =
    renderedEngine === "t_one"
      ? "fp32"
      : renderedEngine === "gigaam_v4"
        ? "int8"
        : renderedEngine && enginePrecisions[renderedEngine] === "fp32"
          ? "fp32"
          : "int8";
  const portalMultilingual =
    portalStatus?.isMultilingual ?? (renderedEngine === "whisper" || renderedEngine === "gigaam_v4");
  const isDownloadingPortalEngine =
    renderedEngine !== null && downloadingEngine === renderedEngine;

  return (
    <div className="rounded-2xl bg-black/25 border border-white/12 p-4 space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-white/90">
            <Cpu className="h-4 w-4 text-[#64D2FF]" />
            <span>{t.settings.localCatalogTitle}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-white/50">{t.settings.localCatalogSubtitle}</p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] border ${
            catalog?.vadReady
              ? "bg-[#30D158]/12 text-[#30D158] border-[#30D158]/30"
              : "bg-white/[0.06] text-white/60 border-white/12"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              catalog?.vadReady ? "bg-[#30D158]" : "bg-white/40"
            }`}
          />
          <span>{catalog?.vadReady ? t.settings.vadReadyBadge : t.settings.vadAutoBadge}</span>
        </span>
      </div>

      {/* Engine Cards List */}
      <div className="space-y-2.5">
        {ENGINE_ORDER.map((engineId) => {
          const meta = t.settings.engines[engineId];
          const status = catalog?.engines.find((e) => e.id === engineId);
          const isSelected = selectedEngine === engineId;
          const activePrec: ModelPrecision =
            engineId === "t_one"
              ? "fp32"
              : engineId === "gigaam_v4"
                ? "int8"
                : enginePrecisions[engineId] === "fp32"
                  ? "fp32"
                  : "int8";
          const isMultilingual =
            status?.isMultilingual ?? (engineId === "whisper" || engineId === "gigaam_v4");
          const isRussianOnly = engineId === "t_one";

          const smartLang = isMultilingual
            ? "multi"
            : isRussianOnly
              ? "ru"
              : uiLanguage === "ru"
                ? "ru"
                : "en";
          const smartBadge = isMultilingual ? "RU+EN" : smartLang.toUpperCase();

          const activeLangSlotKey = isMultilingual
            ? "multi"
            : isRussianOnly
              ? "ru"
              : speechLanguage;
          const activeLangSlot = status?.languages.find((l) => l.lang === activeLangSlotKey);
          const missingSelectedSpeechLang =
            isSelected &&
            !isRussianOnly &&
            Boolean(status) &&
            status!.anyInstalled &&
            activeLangSlot !== undefined &&
            !activeLangSlot.activeInstalled;

          const installedBadge = buildInstalledBadge(status, activePrec);
          const isDownloadingCard = downloadingEngine === engineId;
          const menuOpen = openMenuEngine === engineId;

          const cardError =
            downloadError && downloadError.engineId === engineId ? downloadError.message : null;
          const isRecommendedCard = engineId === "gigaam_parakeet";

          const smartCtaLabel =
            engineId === "t_one"
              ? t.settings.downloadToneRuBtn
              : engineId === "gigaam_parakeet"
                ? smartLang === "ru"
                  ? t.settings.downloadGigaamRuBtn
                  : t.settings.downloadParakeetEnBtn
                : t.settings.downloadSmartBtn(smartBadge);

          const missingLangCtaLabel =
            engineId === "gigaam_parakeet"
              ? speechLanguage === "ru"
                ? t.settings.downloadGigaamRuBtn
                : t.settings.downloadParakeetEnBtn
              : t.settings.downloadSmartBtn(speechLanguage.toUpperCase());

          return (
            <div
              key={engineId}
              onClick={() => onSelectEngine(engineId)}
              className={`tactile-card relative rounded-2xl border px-3.5 py-3 cursor-pointer ${
                isSelected
                  ? isRecommendedCard
                    ? "bg-gradient-to-br from-[#0A84FF]/18 via-[#0A84FF]/12 to-[#6366F1]/14 border-[#38BDF8]/75 shadow-[0_0_26px_-6px_rgba(56,189,248,0.45),0_8px_24px_rgba(10,132,255,0.22),inset_0_1px_1px_rgba(255,255,255,0.28)]"
                    : "bg-[#0A84FF]/14 border-[#0A84FF]/65 shadow-[0_8px_24px_rgba(10,132,255,0.18),inset_0_1px_1px_rgba(255,255,255,0.22)]"
                  : isRecommendedCard
                    ? "bg-gradient-to-br from-[#0A84FF]/[0.08] via-white/[0.045] to-[#6366F1]/[0.06] border-[#38BDF8]/35 hover:border-[#38BDF8]/55 shadow-[0_0_22px_-10px_rgba(56,189,248,0.38)]"
                    : "bg-white/[0.04] border-white/12 hover:bg-white/[0.075] hover:border-white/22"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                {/* Left: Title, Highlight Badge, Latency, Description */}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 transition-all duration-200 ${
                        isSelected
                          ? "bg-[#0A84FF] shadow-[0_0_8px_#0A84FF]"
                          : isRecommendedCard
                            ? "bg-[#38BDF8]/70 shadow-[0_0_6px_rgba(56,189,248,0.6)]"
                            : "bg-white/25"
                      }`}
                    />
                    <Tooltip
                      title={t.tooltips.engines[engineId].title}
                      content={t.tooltips.engines[engineId].body}
                    >
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                        <span>{meta.title}</span>
                        <HelpCircle className="h-3.5 w-3.5 text-white/35 hover:text-[#64D2FF] transition-colors" />
                      </span>
                    </Tooltip>

                    {meta.badge && (
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-tight ${badgeClassForTone(
                          meta.badgeTone
                        )}`}
                      >
                        {meta.badge}
                      </span>
                    )}

                    <span className="rounded-lg bg-white/[0.07] border border-white/10 px-2 py-0.5 font-mono text-[10px] text-[#64D2FF]">
                      {meta.latency}
                    </span>

                    {installedBadge ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#30D158]/15 border border-[#30D158]/35 px-2 py-0.5 text-[10px] font-semibold text-[#30D158]">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>{installedBadge}</span>
                      </span>
                    ) : (
                      <span className="rounded-full bg-white/[0.06] border border-white/12 px-2 py-0.5 text-[10px] text-white/50">
                        {t.settings.modelMissingBadge}
                      </span>
                    )}

                    {isSelected && status?.activeReady && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#0A84FF]/25 border border-[#0A84FF]/45 px-2 py-0.5 text-[10px] font-semibold text-[#8CCBFF]">
                        <Sparkles className="h-2.5 w-2.5" />
                        <span>{t.settings.activePill}</span>
                      </span>
                    )}
                  </div>
                  <p className="pl-4 text-[11px] leading-relaxed text-white/55">{meta.desc}</p>
                </div>

                {/* Right: Smart Download CTA + `...` Menu Button */}
                <div
                  className="flex shrink-0 items-center gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  {isDownloadingCard ? (
                    <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#0A84FF]/20 border border-[#0A84FF]/40 px-3 py-1.5 text-[11px] font-semibold text-[#8CCBFF]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{t.settings.downloadingLabel}</span>
                    </span>
                  ) : !status?.anyInstalled ? (
                    <button
                      type="button"
                      disabled={busyDownloading}
                      onClick={() => {
                        onSelectEngine(engineId);
                        onDownloadModel(engineId, smartLang, activePrec);
                      }}
                      className="btn-accent-shimmer inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-b from-[#0A84FF] to-[#0066D6] hover:from-[#1E90FF] hover:to-[#0A74FF] px-3 py-1.5 text-[11px] font-semibold text-white border border-white/25 shadow-[0_6px_16px_rgba(10,132,255,0.35)] disabled:opacity-50 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{smartCtaLabel}</span>
                    </button>
                  ) : missingSelectedSpeechLang ? (
                    <button
                      type="button"
                      disabled={busyDownloading}
                      onClick={() => onDownloadModel(engineId, speechLanguage, activePrec)}
                      className="btn-accent-shimmer inline-flex items-center gap-1.5 rounded-xl bg-[#0A84FF]/30 hover:bg-[#0A84FF]/50 border border-[#0A84FF]/55 px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{missingLangCtaLabel}</span>
                    </button>
                  ) : null}

                  <button
                    ref={(el) => {
                      buttonRefs.current[engineId] = el;
                    }}
                    type="button"
                    aria-expanded={menuOpen}
                    title={t.settings.menuBtnTooltip}
                    onClick={() => {
                      if (openMenuEngine === engineId) {
                        closeMenu();
                      } else {
                        openMenuFor(engineId);
                      }
                    }}
                    className={`flex h-8 w-8 items-center justify-center rounded-xl border cursor-pointer ${
                      menuOpen
                        ? "bg-white/20 border-white/35 text-white shadow-[0_4px_14px_rgba(10,132,255,0.35)]"
                        : "bg-white/[0.07] hover:bg-white/[0.14] border-white/15 text-white/75 hover:text-white"
                    }`}
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Card-level download progress bar */}
              {isDownloadingCard && downloadProgress && downloadProgress.stage !== "error" && (
                <div className="mt-2.5 pl-4 space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10 border border-white/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0A84FF] via-[#64D2FF] to-[#30D158] transition-all duration-150"
                      style={{
                        width: `${Math.max(2, Math.min(100, downloadProgress.percent))}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px] text-white/55 tabular-nums">
                    <span className="truncate">{downloadProgress.message}</span>
                    <span className="shrink-0 font-mono text-[#64D2FF]">
                      {downloadProgress.totalBytes > 0
                        ? `${formatSize(downloadProgress.downloadedBytes)} / ${formatSize(
                            downloadProgress.totalBytes
                          )} · `
                        : ""}
                      {Math.round(downloadProgress.percent)}%
                    </span>
                  </div>
                </div>
              )}

              {isSelected && isRussianOnly && speechLanguage !== "ru" && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="mt-2 ml-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FF9F0A]/14 border border-[#FF9F0A]/35 px-3 py-2 text-[11px] text-[#FFD68A]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#FF9F0A]" />
                    <span className="leading-snug">{t.settings.toneRuOnlyWarning}</span>
                  </div>
                  {onSwitchSpeechLanguage && (
                    <button
                      type="button"
                      onClick={() => onSwitchSpeechLanguage("ru")}
                      className="shrink-0 rounded-lg bg-[#FF9F0A]/25 hover:bg-[#FF9F0A]/35 border border-[#FF9F0A]/50 px-2.5 py-1 text-[10px] font-semibold text-white cursor-pointer"
                    >
                      {t.settings.toneSwitchToRuBtn}
                    </button>
                  )}
                </div>
              )}

              {cardError && (
                <div className="mt-2 ml-4 rounded-xl bg-[#FF453A]/15 border border-[#FF453A]/35 px-3 py-1.5 text-[11px] text-[#FF6961]">
                  {cardError}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Fixed Portal Dropdown Menu (`z-[9999]`, dynamic placement & spring transition) */}
      {renderedEngine &&
        portalStatus &&
        createPortal(
          <div
            ref={menuRef}
            onClick={(e) => e.stopPropagation()}
            className="liquid-glass-modal fixed z-[9999] w-76 rounded-2xl p-3 space-y-3"
            style={{
              top: menuCoords.top !== undefined ? `${menuCoords.top}px` : undefined,
              bottom: menuCoords.bottom !== undefined ? `${menuCoords.bottom}px` : undefined,
              right: `${menuCoords.right}px`,
              transformOrigin:
                menuCoords.placement === "up" ? "bottom right" : "top right",
              opacity: menuVisible ? 1 : 0,
              transform: menuVisible
                ? "translateY(0) scale(1)"
                : menuCoords.placement === "up"
                  ? "translateY(6px) scale(0.96)"
                  : "translateY(-6px) scale(0.96)",
              pointerEvents: menuVisible ? "auto" : "none",
              transition:
                "opacity 160ms cubic-bezier(0.16, 1, 0.3, 1), transform 160ms cubic-bezier(0.16, 1, 0.3, 1)",
            }}
          >
            {/* 1. Languages Section */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-white/45 px-1">
                <span>{t.settings.menuLanguages}</span>
                {portalStatus.totalDiskBytes > 0 && (
                  <span className="inline-flex items-center gap-1 font-mono text-white/55">
                    <HardDrive className="h-3 w-3" />
                    {formatSize(portalStatus.totalDiskBytes)}
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                {portalStatus.languages.map((langItem) => {
                  const langTitle =
                    langItem.lang === "ru"
                      ? t.settings.menuLangRu
                      : langItem.lang === "en"
                        ? t.settings.menuLangEn
                        : t.settings.menuLangMulti;

                  const effPrec: ModelPrecision =
                    renderedEngine === "t_one"
                      ? "fp32"
                      : renderedEngine === "gigaam_v4"
                        ? "int8"
                        : portalPrecision === "fp32" && langItem.supportsFp32
                          ? "fp32"
                          : "int8";
                  const installedInEff =
                    effPrec === "fp32" ? langItem.fp32Installed : langItem.int8Installed;
                  const sizeBytes =
                    effPrec === "fp32" ? langItem.fp32SizeBytes : langItem.int8SizeBytes;
                  const downloadingThisLang =
                    isDownloadingPortalEngine && downloadingLang === langItem.lang;

                  return (
                    <div
                      key={langItem.lang}
                      className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.05] border border-white/10 px-2.5 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-white">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              installedInEff ? "bg-[#30D158]" : "bg-white/25"
                            }`}
                          />
                          <span className="truncate">{langTitle}</span>
                        </div>
                        <div className="pl-3 text-[10px] text-white/45 tabular-nums">
                          {effPrec.toUpperCase()} · {formatSize(sizeBytes)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {downloadingThisLang ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-[#0A84FF]/20 px-2 py-1 text-[10px] font-mono text-[#64D2FF]">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            <span>
                              {downloadProgress
                                ? `${Math.round(downloadProgress.percent)}%`
                                : "..."}
                            </span>
                          </span>
                        ) : installedInEff ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-[#30D158]/15 border border-[#30D158]/30 px-2 py-1 text-[10px] font-semibold text-[#30D158]">
                            <Check className="h-3 w-3" />
                            <span>{t.settings.menuInstalledLabel}</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyDownloading}
                            onClick={() =>
                              onDownloadModel(renderedEngine, langItem.lang, effPrec)
                            }
                            className="btn-accent-shimmer inline-flex items-center gap-1 rounded-lg bg-[#0A84FF]/85 hover:bg-[#0A84FF] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-45 cursor-pointer"
                          >
                            <Download className="h-3 w-3" />
                            <span>{t.settings.menuDownloadAction}</span>
                          </button>
                        )}

                        {langItem.canDelete && (
                          <button
                            type="button"
                            disabled={busyDownloading}
                            title={t.settings.menuDeleteLangTooltip}
                            onClick={() => onDeleteModel(renderedEngine, langItem.lang)}
                            className="rounded-lg bg-white/[0.06] hover:bg-[#FF453A]/20 border border-white/10 hover:border-[#FF453A]/40 p-1.5 text-white/60 hover:text-[#FF453A] disabled:opacity-40 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="h-px bg-white/10" />

            {/* 2. Quantization Section */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-white/45">
                  {t.settings.menuQuantization}
                </span>
                <InfoHint
                  title={t.tooltips.quantizationOverview.title}
                  content={t.tooltips.quantizationOverview.body}
                />
              </div>

              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/35 p-1 border border-white/10">
                {(["int8", "fp32"] as const).map((prec) => {
                  const active = portalPrecision === prec;
                  const disabledByModel =
                    (renderedEngine === "t_one" && prec === "int8") ||
                    (renderedEngine === "gigaam_v4" && prec === "fp32");
                  const qTip =
                    prec === "int8"
                      ? t.tooltips.quantizationInt8
                      : t.tooltips.quantizationFp32;
                  return (
                    <Tooltip
                      key={prec}
                      title={qTip.title}
                      content={qTip.body}
                      className="w-full"
                    >
                      <button
                        type="button"
                        disabled={busyDownloading || disabledByModel}
                        onClick={() => {
                          const targetLang = portalMultilingual
                            ? "multi"
                            : renderedEngine === "t_one"
                              ? "ru"
                              : speechLanguage;
                          const targetSlot = portalStatus.languages.find(
                            (l) => l.lang === targetLang
                          );
                          const supportsTarget =
                            prec === "int8"
                              ? targetSlot?.supportsInt8 !== false
                              : Boolean(targetSlot?.supportsFp32);
                          const isAlreadyInstalled =
                            prec === "int8"
                              ? Boolean(targetSlot?.int8Installed)
                              : Boolean(targetSlot?.fp32Installed);

                          const autoDownloadLang =
                            supportsTarget && !isAlreadyInstalled ? targetLang : null;
                          onSetEnginePrecision(renderedEngine, prec, autoDownloadLang);
                        }}
                        className={`w-full rounded-lg px-2 py-1.5 text-[11px] font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          active
                            ? "bg-[#0A84FF] text-white shadow-[0_2px_10px_rgba(10,132,255,0.45)]"
                            : "text-white/60 hover:text-white hover:bg-white/[0.06]"
                        }`}
                      >
                        {prec === "int8" ? t.settings.menuInt8 : t.settings.menuFp32}
                      </button>
                    </Tooltip>
                  );
                })}
              </div>

              {renderedEngine === "gigaam_parakeet" && (
                <p className="px-1 text-[10px] leading-snug text-white/45">
                  {t.settings.menuGigaamInt8Note}
                </p>
              )}
              {renderedEngine === "gigaam_v4" && (
                <p className="px-1 text-[10px] leading-snug text-white/45">
                  {t.settings.menuGigaamV4Int8Note}
                </p>
              )}
              {renderedEngine === "t_one" && (
                <p className="px-1 text-[10px] leading-snug text-white/45">
                  {t.settings.menuToneFp32Note}
                </p>
              )}
            </div>

            <div className="h-px bg-white/10" />

            {/* 3. Delete All Model Files */}
            <button
              type="button"
              disabled={!portalStatus.anyInstalled || busyDownloading}
              onClick={() => {
                onDeleteModel(renderedEngine);
                closeMenu();
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#FF453A]/12 hover:bg-[#FF453A]/22 border border-[#FF453A]/30 px-3 py-2 text-xs font-semibold text-[#FF6961] disabled:opacity-40 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t.settings.menuDeleteModel}</span>
            </button>
          </div>,
          document.body
        )}
    </div>
  );
};

function activePrecisionKey(
  map: Record<string, ModelPrecision>,
  engine: LocalEngineId | null
): string {
  return engine ? map[engine] ?? "int8" : "none";
}
