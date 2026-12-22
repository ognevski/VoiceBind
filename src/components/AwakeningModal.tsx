import React, { useEffect, useState } from "react";
import { AudioLines, Flame, Infinity as InfinityIcon, Mic, Timer, X } from "lucide-react";
import type { Translations } from "../i18n";
import type { BindEntry, BindFolder, Language, Phase2Mode, TriggerType } from "../types";

interface AwakeningModalProps {
  t: Translations;
  open: boolean;
  folder: BindFolder | null;
  existingTrigger: BindEntry | null;
  defaultLanguage: Language;
  onClose: () => void;
  onSaveFolder: (folder: BindFolder) => Promise<void>;
  onSaveBind: (bind: BindEntry) => Promise<void>;
}

export const AwakeningModal: React.FC<AwakeningModalProps> = ({
  t,
  open,
  folder,
  existingTrigger,
  defaultLanguage,
  onClose,
  onSaveFolder,
  onSaveBind,
}) => {
  const [triggerType, setTriggerType] = useState<TriggerType>("speech");
  const [phrasesInput, setPhrasesInput] = useState("");
  const [phase2Mode, setPhase2Mode] = useState<Phase2Mode>("timer");
  const [durationSec, setDurationSec] = useState("45");
  const [keepBaseBindsActive, setKeepBaseBindsActive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !folder) return;
    setError(null);
    setPhase2Mode(folder.phase2Mode ?? "timer");
    setDurationSec(String(folder.phase2DurationSec ?? 45));
    setKeepBaseBindsActive(Boolean(folder.keepBaseBindsActive));
    setTriggerType(existingTrigger?.triggerType ?? "speech");
    setPhrasesInput((existingTrigger?.phrases ?? []).join(", "));
  }, [open, folder, existingTrigger]);

  if (!open || !folder) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const phrases = phrasesInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (phrases.length === 0) {
      setError(t.folders.errEmptyAwakeningPhrase);
      return;
    }

    const sec = Math.max(1, Math.min(3600, Math.round(Number(durationSec) || 45)));
    setSaving(true);
    setError(null);
    try {
      await onSaveFolder({
        ...folder,
        phase2Mode,
        phase2DurationSec: sec,
        keepBaseBindsActive,
      });

      const nextBind: BindEntry = existingTrigger
        ? {
            ...existingTrigger,
            triggerType,
            phrases,
            triggersPhase2: true,
            phaseScope: "phase1",
            folderId: folder.id,
          }
        : {
            id: `awaken-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            triggerType,
            phrases,
            key: "",
            enabled: true,
            language: defaultLanguage,
            cooldownMs: null,
            holdDurationMs: null,
            soundSamples: [],
            soundThreshold: triggerType === "sound" ? 0.78 : null,
            threshold: null,
            actionType: "key",
            launchTarget: null,
            macroSteps: null,
            folderId: folder.id,
            triggersPhase2: true,
            phaseScope: "phase1",
            phase2Phrases: null,
          };

      await onSaveBind(nextBind);
      onClose();
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="liquid-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
      <div className="liquid-glass-modal modal-enter w-full max-w-md rounded-3xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0A84FF]/20 border border-[#38BDF8]/40 shadow-[0_0_16px_-4px_rgba(0,245,255,0.45)]">
              <Flame className="h-4.5 w-4.5 text-[#00F5FF]" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold text-white">
                {t.folders.awakeningModalTitle}
              </h2>
              <p className="truncate text-xs text-white/50">
                {folder.name} · {t.folders.awakeningModalSubtitle}
              </p>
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
          {/* Trigger mode: Voice or Sound */}
          <div>
            <span className="mb-1.5 block text-xs font-medium text-white/75">
              {t.folders.awakeningTriggerModeLabel}
            </span>
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/35 p-1 border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setTriggerType("speech")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold cursor-pointer ${
                  triggerType === "speech"
                    ? "bg-[#0A84FF] text-white shadow-[0_2px_10px_rgba(10,132,255,0.4)]"
                    : "text-white/60 hover:text-white"
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
                <span>{t.folders.awakeningTriggerVoice}</span>
              </button>
              <button
                type="button"
                onClick={() => setTriggerType("sound")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold cursor-pointer ${
                  triggerType === "sound"
                    ? "bg-[#0A84FF] text-white shadow-[0_2px_10px_rgba(10,132,255,0.4)]"
                    : "text-white/60 hover:text-white"
                }`}
              >
                <AudioLines className="h-3.5 w-3.5" />
                <span>{t.folders.awakeningTriggerSound}</span>
              </button>
            </div>
          </div>

          {/* Activation phrase */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-white/75">
              {t.folders.awakeningTriggerPhraseLabel}
            </label>
            <input
              type="text"
              value={phrasesInput}
              onChange={(e) => setPhrasesInput(e.target.value)}
              placeholder={t.folders.awakeningTriggerPhrasePlaceholder}
              autoFocus
              className="w-full rounded-2xl bg-black/35 border border-white/[0.12] px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#38BDF8] focus:outline-none"
            />
            {triggerType === "sound" && (
              <p className="mt-1 text-[10px] text-white/45">{t.folders.awakeningSoundHint}</p>
            )}
          </div>

          {/* Duration mode */}
          <div className="rounded-2xl bg-black/25 border border-white/[0.08] p-3.5 space-y-3">
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-black/35 p-1 border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setPhase2Mode("timer")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold cursor-pointer ${
                  phase2Mode === "timer"
                    ? "bg-[#0A84FF] text-white shadow"
                    : "text-white/60 hover:text-white"
                }`}
              >
                <Timer className="h-3.5 w-3.5" />
                <span>{t.folders.phase2Timer}</span>
              </button>
              <button
                type="button"
                onClick={() => setPhase2Mode("infinite")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold cursor-pointer ${
                  phase2Mode === "infinite"
                    ? "bg-[#0A84FF] text-white shadow"
                    : "text-white/60 hover:text-white"
                }`}
              >
                <InfinityIcon className="h-3.5 w-3.5" />
                <span>{t.folders.phase2Infinite}</span>
              </button>
            </div>

            {phase2Mode === "timer" && (
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-white/75">{t.folders.phase2DurationLabel}</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={3600}
                    value={durationSec}
                    onChange={(e) => setDurationSec(e.target.value)}
                    className="w-20 rounded-xl bg-black/40 border border-white/[0.12] px-2.5 py-1.5 text-center font-mono text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                  />
                  <span className="text-xs text-white/50">{t.modal.unitSec}</span>
                </div>
              </div>
            )}
          </div>

          {/* Keep base binds active toggle */}
          <div className="flex items-start justify-between gap-3 rounded-2xl bg-black/25 border border-white/[0.08] p-3.5">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white">
                {t.folders.keepBaseBindsLabel}
              </div>
              <p className="mt-0.5 text-[10px] leading-relaxed text-white/50">
                {t.folders.keepBaseBindsHint}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={keepBaseBindsActive}
              onClick={() => setKeepBaseBindsActive((v) => !v)}
              className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200 cursor-pointer ${
                keepBaseBindsActive
                  ? "bg-[#30D158] border-[#6EE78F]/50 shadow-[0_0_12px_rgba(48,209,88,0.4)]"
                  : "bg-white/15 border-white/20"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform duration-200 ${
                  keepBaseBindsActive ? "translate-x-5.5" : "translate-x-0.5"
                }`}
              />
            </button>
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
              {saving ? t.modal.saving : t.modal.save}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
