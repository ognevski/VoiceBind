import React, { useEffect, useState } from "react";
import { FolderPlus, X } from "lucide-react";
import { FolderAvatar } from "./FolderAvatar";
import type { Translations } from "../i18n";
import type { BindFolder } from "../types";

interface FolderModalProps {
  t: Translations;
  open: boolean;
  editingFolder: BindFolder | null;
  onClose: () => void;
  onSave: (folder: BindFolder) => Promise<void>;
}

export const FolderModal: React.FC<FolderModalProps> = ({
  t,
  open,
  editingFolder,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState("");
  const [iconUrl, setIconUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingFolder) {
      setName(editingFolder.name);
      setIconUrl(editingFolder.iconUrl ?? "");
    } else {
      setName("");
      setIconUrl("");
    }
  }, [open, editingFolder]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError(t.folders.errEmptyName);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({
        id: editingFolder?.id ?? `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        enabled: editingFolder?.enabled ?? true,
        iconUrl: iconUrl.trim() || null,
        // Preserve existing Awakening settings when editing folder metadata.
        phase2Mode: editingFolder?.phase2Mode ?? "timer",
        phase2DurationSec: editingFolder?.phase2DurationSec ?? 45,
        keepBaseBindsActive: editingFolder?.keepBaseBindsActive ?? false,
      });
      onClose();
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="liquid-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="liquid-glass-modal modal-enter w-full max-w-md rounded-3xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0A84FF]/20 border border-[#0A84FF]/35">
              <FolderPlus className="h-4.5 w-4.5 text-[#64D2FF]" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                {editingFolder ? t.folders.editTitle : t.folders.newTitle}
              </h2>
              <p className="text-xs text-white/50">{t.folders.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-white/[0.08] hover:bg-white/[0.14] p-2 text-white/65 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-white/75">
              {t.folders.nameLabel}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.folders.namePlaceholder}
              autoFocus
              className="w-full rounded-2xl bg-black/35 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-white/75">
              {t.folders.iconUrlLabel}
            </label>
            <div className="flex items-center gap-3">
              <FolderAvatar name={name || "?"} iconUrl={iconUrl} size="lg" />
              <input
                type="url"
                value={iconUrl}
                onChange={(e) => setIconUrl(e.target.value)}
                placeholder="https://example.com/avatar.png"
                className="min-w-0 flex-1 rounded-2xl bg-black/35 border border-white/[0.12] px-3.5 py-2.5 text-xs font-mono text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
              />
            </div>
            <p className="mt-1 text-[10px] text-white/45">{t.folders.iconUrlHint}</p>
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
              className="rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.12] px-4 py-2 text-sm font-medium text-white/80 cursor-pointer"
            >
              {t.modal.cancel}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-accent-shimmer rounded-2xl bg-gradient-to-b from-[#0A84FF] to-[#0066D6] hover:from-[#1E90FF] hover:to-[#0A74FF] px-5 py-2 text-sm font-semibold text-white border border-white/25 disabled:opacity-50 cursor-pointer"
            >
              {saving ? t.modal.saving : t.folders.saveBtn}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
