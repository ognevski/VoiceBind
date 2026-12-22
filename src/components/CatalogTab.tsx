import React, { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  CheckCircle2,
  Compass,
  Download,
  Heart,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  UploadCloud,
  User,
  X,
  XCircle,
} from "lucide-react";
import {
  CatalogAuthError,
  deleteBuild,
  fetchBuildById,
  fetchBuilds,
  likeBuild,
  loadLikedIds,
  saveLikedIds,
  trackBuildDownload,
  unlikeBuild,
} from "../catalogApi";
import { FolderAvatar } from "./FolderAvatar";
import type { Translations } from "../i18n";
import type {
  AppConfig,
  CatalogBuildSummary,
  CatalogImportPreview,
  CatalogSort,
  CatalogUser,
  UiLanguage,
} from "../types";

interface CatalogTabProps {
  t: Translations;
  uiLanguage: UiLanguage;
  token: string | null;
  user: CatalogUser | null;
  refreshKey: number;
  onVerifySession: () => Promise<void>;
  onOpenAuth: () => void;
  onLogout: () => void;
  onOpenPublish: () => void;
  onInstalledFolder: (updatedConfig: AppConfig, buildName: string) => void;
}

function formatBuildDate(
  iso: string | null | undefined,
  uiLanguage: UiLanguage,
  t: Translations
): { label: string; fullTitle: string } | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;

  const locale = uiLanguage === "en" ? "en-US" : "ru-RU";
  const timeFmt = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const timeStr = timeFmt.format(date);

  const fullTitle = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);

  const now = new Date();
  const isSameLocalDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (isSameLocalDay(date, now)) {
    return { label: t.catalog.dateToday(timeStr), fullTitle };
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameLocalDay(date, yesterday)) {
    return { label: t.catalog.dateYesterday(timeStr), fullTitle };
  }

  const sameYear = date.getFullYear() === now.getFullYear();
  const dateStr = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);

  return { label: `${dateStr}, ${timeStr}`, fullTitle };
}

export const CatalogTab: React.FC<CatalogTabProps> = ({
  t,
  uiLanguage,
  token,
  user,
  refreshKey,
  onVerifySession,
  onOpenAuth,
  onLogout,
  onOpenPublish,
  onInstalledFolder,
}) => {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [sort, setSort] = useState<CatalogSort>("popular");
  const [builds, setBuilds] = useState<CatalogBuildSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    build: CatalogBuildSummary;
    folderData: string;
    preview: CatalogImportPreview;
  } | null>(null);
  const [installedId, setInstalledId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [likingIds, setLikingIds] = useState<Set<string>>(() => new Set());
  const [likedIds, setLikedIds] = useState<Set<string>>(() => loadLikedIds());
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    void onVerifySession();
  }, [onVerifySession]);

  useEffect(() => {
    if (query.trim() === debouncedQuery.trim()) return;
    const id = window.setTimeout(() => setDebouncedQuery(query.trim()), 400);
    return () => window.clearTimeout(id);
  }, [query, debouncedQuery]);

  const loadSeqRef = React.useRef(0);
  const prevRefreshKeyRef = React.useRef(refreshKey);
  const loadBuilds = useCallback(
    async (forceRefresh = false) => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      try {
        const list = await fetchBuilds(debouncedQuery, sort, forceRefresh);
        if (loadSeqRef.current !== seq) return;
        setBuilds(list);
      } catch (err) {
        if (loadSeqRef.current !== seq) return;
        setNotice({
          kind: "err",
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        if (loadSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [debouncedQuery, sort]
  );

  useEffect(() => {
    const force = refreshKey !== prevRefreshKeyRef.current;
    prevRefreshKeyRef.current = refreshKey;
    void loadBuilds(force);
  }, [loadBuilds, refreshKey]);

  const handleInstall = async (build: CatalogBuildSummary) => {
    if (installingId) return;
    setNotice(null);
    setInstallingId(build.id);
    try {
      const full = await fetchBuildById(build.id);
      if (!full.folderData || full.folderData === "{}") {
        throw new Error(t.catalog.errEmptyFolderData);
      }
      const preview = await invoke<CatalogImportPreview>("preview_catalog_import", {
        jsonStr: full.folderData,
      });
      setPendingImport({ build, folderData: full.folderData, preview });
    } catch (err) {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setInstallingId(null);
    }
  };

  const handleConfirmInstall = async () => {
    if (!pendingImport || installingId) return;
    const { build, folderData } = pendingImport;
    setNotice(null);
    setInstallingId(build.id);
    try {
      const updated = await invoke<AppConfig>("import_folder_from_json", {
        jsonStr: folderData,
      });
      setPendingImport(null);
      // Fire download counter in background without blocking UX
      void trackBuildDownload(build.id);
      setBuilds((prev) =>
        prev.map((item) =>
          item.id === build.id ? { ...item, downloads: item.downloads + 1 } : item
        )
      );
      setInstalledId(build.id);
      window.setTimeout(() => {
        setInstalledId((cur) => (cur === build.id ? null : cur));
      }, 2200);
      setNotice({ kind: "ok", text: t.catalog.installedNotice(build.name) });
      onInstalledFolder(updated, build.name);
    } catch (err) {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setInstallingId(null);
    }
  };

  const handleLike = async (build: CatalogBuildSummary) => {
    if (likingIds.has(build.id)) return;
    const wasLiked = likedIds.has(build.id);
    const prevLikes = build.likes;

    setLikingIds((prev) => {
      const next = new Set(prev);
      next.add(build.id);
      return next;
    });

    // Optimistic UI toggle
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (wasLiked) next.delete(build.id);
      else next.add(build.id);
      saveLikedIds(next);
      return next;
    });
    setBuilds((prev) =>
      prev.map((item) =>
        item.id === build.id
          ? {
              ...item,
              likes: wasLiked ? Math.max(0, item.likes - 1) : item.likes + 1,
            }
          : item
      )
    );

    try {
      const serverLikes = wasLiked
        ? await unlikeBuild(build.id)
        : await likeBuild(build.id);
      if (serverLikes !== null) {
        setBuilds((prev) =>
          prev.map((item) =>
            item.id === build.id ? { ...item, likes: serverLikes } : item
          )
        );
      }
    } catch (err) {
      // Roll back optimistic state on failure
      setLikedIds((prev) => {
        const reverted = new Set(prev);
        if (wasLiked) reverted.add(build.id);
        else reverted.delete(build.id);
        saveLikedIds(reverted);
        return reverted;
      });
      setBuilds((prev) =>
        prev.map((item) =>
          item.id === build.id ? { ...item, likes: prevLikes } : item
        )
      );
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLikingIds((prev) => {
        const next = new Set(prev);
        next.delete(build.id);
        return next;
      });
    }
  };

  const handleDelete = async (build: CatalogBuildSummary) => {
    if (!token || deletingId) return;
    setDeletingId(build.id);
    setNotice(null);
    try {
      await deleteBuild(build.id, token);
      setBuilds((prev) => prev.filter((item) => item.id !== build.id));
      setNotice({ kind: "ok", text: t.catalog.deletedNotice(build.name) });
    } catch (err) {
      if (err instanceof CatalogAuthError && err.status === 401) {
        onLogout();
        onOpenAuth();
      }
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="flex h-full flex-col gap-3.5 overflow-hidden">
      {/* Header Controls: Search + Sort + Refresh + Publish + Auth */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-[240px] flex-1 flex-wrap items-center gap-2">
          <div className="liquid-glass-card flex min-w-[200px] flex-1 items-center gap-2.5 rounded-2xl px-3.5 py-2">
            <Search className="h-4 w-4 shrink-0 text-white/45" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.catalog.searchPlaceholder}
              className="w-full bg-transparent text-sm text-white placeholder:text-white/35 focus:outline-none"
            />
          </div>

          <div className="flex items-center rounded-2xl bg-black/25 p-1 border border-white/10">
            {(
              [
                { id: "popular" as CatalogSort, label: t.catalog.sortPopular },
                { id: "new" as CatalogSort, label: t.catalog.sortNew },
              ]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSort(opt.id)}
                className={`rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  sort === opt.id
                    ? "bg-white/15 text-white border border-white/15"
                    : "text-white/55 hover:text-white border border-transparent"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadBuilds(true)}
            title={t.catalog.refreshTooltip}
            disabled={loading}
            className="rounded-2xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 p-2.5 text-white/75 hover:text-white disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenPublish}
            className="btn-accent-shimmer inline-flex items-center gap-1.5 rounded-2xl bg-gradient-to-b from-[#BF5AF2] to-[#8944AB] hover:from-[#CC73F8] hover:to-[#9B4FC2] px-3.5 py-2 text-xs font-semibold text-white border border-white/25 cursor-pointer"
          >
            <UploadCloud className="h-3.5 w-3.5" />
            <span>{t.catalog.publishBtn}</span>
          </button>

          {user ? (
            <div className="flex items-center gap-1.5 rounded-2xl bg-white/[0.07] border border-white/15 pl-3 pr-1.5 py-1">
              <User className="h-3.5 w-3.5 text-[#64D2FF]" />
              <span className="max-w-[120px] truncate text-xs font-semibold text-white">
                {user.username}
              </span>
              <button
                type="button"
                onClick={onLogout}
                title={t.catalog.logoutBtn}
                className="inline-flex items-center gap-1 rounded-xl bg-black/30 hover:bg-[#FF453A]/25 px-2.5 py-1 text-[11px] font-medium text-white/75 hover:text-[#FF8B84] cursor-pointer"
              >
                <LogOut className="h-3 w-3" />
                <span>{t.catalog.logoutBtn}</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              <LogIn className="h-3.5 w-3.5 text-[#64D2FF]" />
              <span>{t.catalog.authBtn}</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline status notice */}
      {notice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-xs ${
            notice.kind === "ok"
              ? "bg-[#30D158]/14 border-[#30D158]/40 text-[#7CEB98]"
              : "bg-[#FF453A]/14 border-[#FF453A]/40 text-[#FF8B84]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {notice.kind === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0" />
            )}
            <span className="truncate">{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-white/60 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Builds Grid */}
      <div className="custom-scroll flex-1 overflow-y-auto pr-1">
        {loading && builds.length === 0 ? (
          <div className="liquid-glass-card flex flex-col items-center justify-center rounded-3xl py-16 text-white/60 gap-2.5">
            <Loader2 className="h-6 w-6 animate-spin text-[#64D2FF]" />
            <span className="text-xs">{t.catalog.loading}</span>
          </div>
        ) : builds.length === 0 ? (
          <div className="liquid-glass-card flex flex-col items-center justify-center rounded-3xl py-16 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.06] border border-white/15">
              <Compass className="h-6 w-6 text-white/45" />
            </div>
            <p className="text-sm font-medium text-white/80">{t.catalog.emptyTitle}</p>
            <p className="mt-1 text-xs text-white/45">{t.catalog.emptyHint}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {builds.map((build) => {
              const isLiked = likedIds.has(build.id);
              const isLiking = likingIds.has(build.id);
              const isOwner = Boolean(user && user.id && user.id === build.userId);
              const isInstalling = installingId === build.id;
              const isInstalled = installedId === build.id;
              const isDeleting = deletingId === build.id;
              const formattedDate = formatBuildDate(build.createdAt, uiLanguage, t);

              return (
                <div
                  key={build.id}
                  className="liquid-glass-card flex flex-col justify-between gap-3 rounded-2xl p-4"
                >
                  <div className="space-y-2.5">
                    {/* Top: Avatar + Name + Game + Author */}
                    <div className="flex items-start gap-3">
                      <FolderAvatar name={build.name} iconUrl={build.iconUrl} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="truncate text-sm font-semibold text-white">
                            {build.name}
                          </h3>
                          <span className="shrink-0 rounded-lg bg-[#0A84FF]/18 border border-[#0A84FF]/35 px-2 py-0.5 text-[10px] font-semibold text-[#8EC5FF]">
                            {build.game}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-white/50">
                          <p className="truncate">{t.catalog.byAuthor(build.authorName)}</p>
                          {formattedDate && (
                            <span
                              className="shrink-0 whitespace-nowrap text-[10px] text-white/40"
                              title={formattedDate.fullTitle}
                            >
                              {formattedDate.label}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Description */}
                    {build.description && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-white/70">
                        {build.description}
                      </p>
                    )}

                    {/* Stats row */}
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/55 font-mono">
                      <span className="rounded-md bg-white/[0.06] border border-white/10 px-2 py-0.5">
                        {t.catalog.bindsStat(build.bindsCount)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Download className="h-3 w-3 text-[#64D2FF]" />
                        {build.downloads}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Heart className="h-3 w-3 text-[#FF6482]" />
                        {build.likes}
                      </span>
                    </div>
                  </div>

                  {/* Card Actions */}
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isInstalling}
                      onClick={() => void handleInstall(build)}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold border cursor-pointer disabled:opacity-55 ${
                        isInstalled
                          ? "bg-[#30D158]/25 border-[#30D158]/55 text-[#7CEB98]"
                          : "btn-accent-shimmer bg-gradient-to-b from-[#0A84FF] to-[#0066D6] hover:from-[#1E90FF] hover:to-[#0A74FF] border-white/25 text-white"
                      }`}
                    >
                      {isInstalling ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : isInstalled ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {isInstalling
                          ? t.catalog.installingBtn
                          : isInstalled
                            ? t.catalog.installedBtn
                            : t.catalog.installBtn}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isLiking}
                      onClick={() => void handleLike(build)}
                      title={isLiked ? t.catalog.likedTooltip : t.catalog.likeTooltip}
                      className={`rounded-xl border p-2 cursor-pointer disabled:opacity-55 ${
                        isLiked
                          ? "bg-[#FF375F]/20 border-[#FF375F]/50 text-[#FF6482] hover:bg-[#FF375F]/28"
                          : "bg-white/[0.07] hover:bg-[#FF375F]/18 border-white/15 hover:border-[#FF375F]/40 text-white/70 hover:text-[#FF6482]"
                      }`}
                    >
                      <Heart className={`h-3.5 w-3.5 ${isLiked ? "fill-current" : ""}`} />
                    </button>

                    {isOwner && (
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleDelete(build)}
                        title={t.catalog.deleteTooltip}
                        className="rounded-xl bg-white/[0.07] hover:bg-[#FF453A]/20 border border-white/15 hover:border-[#FF453A]/45 p-2 text-white/65 hover:text-[#FF6961] disabled:opacity-45 cursor-pointer"
                      >
                        {isDeleting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {pendingImport && (
        <div className="liquid-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="liquid-glass-modal flex max-h-[85vh] w-full max-w-xl flex-col gap-3 rounded-3xl p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  {t.catalog.previewTitle(pendingImport.preview.folderName)}
                </h3>
                <p className="mt-0.5 text-xs text-white/60">
                  {t.catalog.previewSummary(pendingImport.preview.totalBinds)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingImport(null)}
                className="rounded-xl p-1.5 text-white/60 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {(pendingImport.preview.removedLaunchCount > 0 ||
              pendingImport.preview.removedWinKeyBinds > 0 ||
              pendingImport.preview.strippedMacroSteps > 0 ||
              pendingImport.preview.removedEmptyMacros > 0) && (
              <div className="flex items-start gap-2 rounded-2xl border border-[#FF9F0A]/45 bg-[#FF9F0A]/12 px-3.5 py-2.5 text-xs text-[#FFD08A]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#FF9F0A]" />
                <span>
                  {t.catalog.previewSanitizedWarning(
                    pendingImport.preview.removedLaunchCount,
                    pendingImport.preview.removedWinKeyBinds,
                    pendingImport.preview.strippedMacroSteps,
                    pendingImport.preview.removedEmptyMacros
                  )}
                </span>
              </div>
            )}

            <div className="custom-scroll flex-1 space-y-2 overflow-y-auto pr-1">
              <div className="text-xs font-semibold text-white/80">
                {pendingImport.preview.macros.length > 0
                  ? t.catalog.previewMacrosHeading(pendingImport.preview.macros.length)
                  : t.catalog.previewNoMacros}
              </div>
              {pendingImport.preview.macros.map((m, idx) => (
                <div
                  key={`${idx}-${m.name}`}
                  className="rounded-2xl border border-white/12 bg-black/30 p-3 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{m.name}</span>
                    {m.removedSteps > 0 && (
                      <span className="rounded-md bg-[#FF453A]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#FF6961]">
                        {t.catalog.previewRemovedStepsBadge(m.removedSteps)}
                      </span>
                    )}
                  </div>
                  {m.steps.length === 0 ? (
                    <div className="text-[11px] text-[#FF8B84]">
                      {t.catalog.previewEmptyMacroDropped}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {m.steps.map((s, si) => {
                        const hold =
                          s.holdMaxMs && s.holdMaxMs > s.holdMs
                            ? `${s.holdMs}-${s.holdMaxMs}ms`
                            : `${s.holdMs}ms`;
                        const delay =
                          s.delayAfterMaxMs && s.delayAfterMaxMs > s.delayAfterMs
                            ? `${s.delayAfterMs}-${s.delayAfterMaxMs}ms`
                            : `${s.delayAfterMs}ms`;
                        return (
                          <span
                            key={si}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] text-[#FFD08A]"
                          >
                            <span className="font-bold uppercase text-white">{s.key}</span>
                            <span className="text-white/45">
                              ({hold}
                              {si + 1 < m.steps.length ? ` / +${delay}` : ""})
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingImport(null)}
                className="rounded-xl border border-white/15 bg-white/[0.07] px-4 py-2 text-xs font-semibold text-white/80 hover:bg-white/[0.12] cursor-pointer"
              >
                {t.catalog.previewCancelBtn}
              </button>
              <button
                type="button"
                disabled={installingId !== null}
                onClick={() => void handleConfirmInstall()}
                className="btn-accent-shimmer inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-gradient-to-b from-[#0A84FF] to-[#0066D6] px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-55"
              >
                {installingId !== null && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{t.catalog.previewConfirmBtn}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
