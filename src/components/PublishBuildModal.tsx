import React, { useEffect, useMemo, useState } from "react";
import { Loader2, ShieldAlert, UploadCloud, X } from "lucide-react";
import { buildSafeExportBundle, CatalogAuthError, publishBuild } from "../catalogApi";
import { FolderAvatar } from "./FolderAvatar";
import type { Translations } from "../i18n";
import type { BindEntry, BindFolder } from "../types";

const GAME_PRESETS = ["Dota 2", "CS2", "Roblox", "Valorant", "Other"];

interface PublishBuildModalProps {
  t: Translations;
  open: boolean;
  folders: BindFolder[];
  binds: BindEntry[];
  initialFolderId: string | null;
  token: string | null;
  onClose: () => void;
  onNeedAuth: () => void;
  onPublished: (buildName: string) => void;
}

export const PublishBuildModal: React.FC<PublishBuildModalProps> = ({
  t,
  open,
  folders,
  binds,
  initialFolderId,
  token,
  onClose,
  onNeedAuth,
  onPublished,
}) => {
  const [selectedFolderId, setSelectedFolderId] = useState("");
  const [name, setName] = useState("");
  const [iconUrl, setIconUrl] = useState("");
  const [game, setGame] = useState("Dota 2");
  const [description, setDescription] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const targetId =
      initialFolderId && folders.some((f) => f.id === initialFolderId)
        ? initialFolderId
        : folders[0]?.id ?? "";
    setSelectedFolderId(targetId);
    const folder = folders.find((f) => f.id === targetId);
    if (folder) {
      setName(folder.name);
      setIconUrl(folder.iconUrl ?? "");
    }
    setDescription("");
  }, [open, initialFolderId, folders]);

  const activeFolder = folders.find((f) => f.id === selectedFolderId) ?? null;

  const stats = useMemo(() => {
    if (!activeFolder) return null;
    return buildSafeExportBundle(activeFolder, binds);
  }, [activeFolder, binds]);

  if (!open) return null;

  const handleFolderChange = (nextId: string) => {
    setSelectedFolderId(nextId);
    const folder = folders.find((f) => f.id === nextId);
    if (folder) {
      setName(folder.name);
      setIconUrl(folder.iconUrl ?? "");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      onNeedAuth();
      return;
    }
    if (!activeFolder || !stats) {
      setError(t.catalog.errNoFolderSelected);
      return;
    }
    const cleanName = name.trim();
    if (!cleanName) {
      setError(t.folders.errEmptyName);
      return;
    }
    const cleanGame = game.trim() || "Other";
    setError(null);
    setPublishing(true);
    try {
      await publishBuild(
        {
          name: cleanName,
          game: cleanGame,
          description: description.trim(),
          icon_url: iconUrl.trim() || null,
          folder_data: {
            folder: {
              ...stats.folderData.folder,
              name: cleanName,
              iconUrl: iconUrl.trim() || null,
            },
            binds: stats.folderData.binds,
          },
        },
        token
      );
      onPublished(cleanName);
      onClose();
    } catch (err) {
      if (err instanceof CatalogAuthError && err.status === 401) {
        onNeedAuth();
      }
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="liquid-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="liquid-glass-modal modal-enter custom-scroll max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-3xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#BF5AF2]/20 border border-[#BF5AF2]/40">
              <UploadCloud className="h-4.5 w-4.5 text-[#DA8FFF]" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">{t.catalog.publishTitle}</h2>
              <p className="text-xs text-white/50">{t.catalog.publishSubtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-white/10 hover:bg-white/15 p-2 text-white/65 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Folder selector */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-white/75">
              {t.catalog.selectFolderLabel}
            </label>
            <select
              value={selectedFolderId}
              onChange={(e) => handleFolderChange(e.target.value)}
              className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2.5 text-sm text-white focus:border-[#BF5AF2] focus:outline-none"
            >
              {folders.map((f) => (
                <option key={f.id} value={f.id} className="bg-[#0e1220]">
                  {f.name}
                </option>
              ))}
            </select>
          </div>

          {/* Preview + Name + Icon URL */}
          <div className="flex items-start gap-3">
            <FolderAvatar name={name || "?"} iconUrl={iconUrl} size="lg" className="mt-5" />
            <div className="min-w-0 flex-1 space-y-2.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-white/75">
                  {t.catalog.buildNameLabel}
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t.folders.namePlaceholder}
                  className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2 text-sm text-white placeholder:text-white/30 focus:border-[#BF5AF2] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-white/75">
                  {t.folders.iconUrlLabel}
                </label>
                <input
                  type="url"
                  value={iconUrl}
                  onChange={(e) => setIconUrl(e.target.value)}
                  placeholder="https://example.com/avatar.png"
                  className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2 text-xs font-mono text-white placeholder:text-white/30 focus:border-[#BF5AF2] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Game input + quick chips */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-white/75">
              {t.catalog.gameLabel}
            </label>
            <input
              type="text"
              value={game}
              onChange={(e) => setGame(e.target.value)}
              placeholder="Dota 2, CS2, Roblox, Other..."
              className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2 text-sm text-white placeholder:text-white/30 focus:border-[#BF5AF2] focus:outline-none"
            />
            <div className="flex flex-wrap gap-1.5">
              {GAME_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setGame(preset)}
                  className={`rounded-lg border px-2.5 py-0.5 text-[11px] font-medium cursor-pointer ${
                    game.trim().toLowerCase() === preset.toLowerCase()
                      ? "bg-[#BF5AF2]/25 border-[#BF5AF2]/55 text-white"
                      : "bg-white/[0.06] border-white/12 text-white/65 hover:text-white"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-white/75">
              {t.catalog.descriptionLabel}
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t.catalog.descriptionPlaceholder}
              className="w-full resize-none rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#BF5AF2] focus:outline-none"
            />
          </div>

          {/* Security notice */}
          <div className="flex items-start gap-2.5 rounded-2xl bg-[#FFD60A]/10 border border-[#FFD60A]/30 px-3.5 py-2.5 text-[11px] text-[#FFE082]">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#FFD60A]" />
            <div className="space-y-0.5">
              <p>{t.catalog.publishSafetyNote}</p>
              {stats && (
                <p className="font-mono text-[10px] text-white/70">
                  {t.catalog.publishStatsSummary(
                    stats.keptBinds,
                    stats.excludedLaunchCount,
                    stats.strippedSoundSamplesCount
                  )}
                </p>
              )}
            </div>
          </div>

          {error && (
            <div className="rounded-2xl bg-[#FF453A]/15 border border-[#FF453A]/40 px-3.5 py-2 text-xs text-[#FF6961]">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 px-4 py-2 text-sm font-medium text-white/80 cursor-pointer"
            >
              {t.modal.cancel}
            </button>
            <button
              type="submit"
              disabled={publishing}
              className="btn-accent-shimmer inline-flex items-center gap-2 rounded-2xl bg-gradient-to-b from-[#BF5AF2] to-[#8944AB] hover:from-[#CC73F8] hover:to-[#9B4FC2] px-5 py-2 text-sm font-semibold text-white border border-white/25 disabled:opacity-50 cursor-pointer"
            >
              {publishing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <UploadCloud className="h-4 w-4" />
              )}
              <span>{publishing ? t.catalog.publishingBtn : t.catalog.publishSubmitBtn}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
