import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  AudioLines,
  Flame,
  FolderOpen,
  HelpCircle,
  Keyboard,
  Loader2,
  Mic,
  Rocket,
  Sparkles,
  Square,
  X,
  Zap,
} from "lucide-react";
import { MacroEditor } from "./MacroEditor";
import { SampleEditorCard } from "./SampleEditorCard";
import { Tooltip } from "./Tooltip";
import type { Translations } from "../i18n";
import type {
  ActionType,
  BindEntry,
  BindFolder,
  BindLanguage,
  Language,
  MacroStep,
  PhaseScope,
  SampleEditInfo,
  SoundRecordLevelEvent,
  TriggerType,
} from "../types";

interface BindModalProps {
  t: Translations;
  open: boolean;
  editingBind: BindEntry | null;
  folders: BindFolder[];
  defaultFolderId: string;
  initialPhaseScope?: PhaseScope;
  defaultLanguage: Language;
  defaultCooldownMs: number;
  defaultKeyHoldMs: number;
  onClose: () => void;
  onSave: (bind: BindEntry) => Promise<void>;
}

const PRESET_KEYS = ["space", "r", "f1", "1", "ctrl+c", "alt+tab", "shift+1"];

const MAX_SAMPLES_PER_BIND = 5;
const MAX_RECORDING_MS = 10_000;

interface LocalSampleSlot {
  slot: number; // 1..5
  fileName: string;
  info: SampleEditInfo | null;
}

function codeToKeyName(code: string, key: string): string | null {
  if (code.startsWith("Key") && code.length === 4) {
    return code.slice(3).toLowerCase();
  }
  if (code.startsWith("Digit") && code.length === 6) {
    return code.slice(5);
  }
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) {
    return code.toLowerCase();
  }
  if (code.startsWith("Numpad") && /^Numpad[0-9]$/.test(code)) {
    return `num${code.slice(6)}`;
  }

  const codeMap: Record<string, string> = {
    Space: "space",
    Enter: "enter",
    NumpadEnter: "enter",
    Escape: "esc",
    Tab: "tab",
    Backspace: "backspace",
    CapsLock: "capslock",
    ArrowUp: "up",
    ArrowDown: "down",
    ArrowLeft: "left",
    ArrowRight: "right",
    Insert: "insert",
    Delete: "delete",
    Home: "home",
    End: "end",
    PageUp: "pageup",
    PageDown: "pagedown",
    PrintScreen: "printscreen",
    Pause: "pause",
    ScrollLock: "scrolllock",
    NumLock: "numlock",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Semicolon: ";",
    Quote: "'",
    Backquote: "`",
    Backslash: "\\",
    Comma: ",",
    Period: ".",
    Slash: "/",
    NumpadAdd: "numadd",
    NumpadSubtract: "numsub",
    NumpadMultiply: "nummul",
    NumpadDivide: "numdiv",
    NumpadDecimal: "numdec",
    ControlLeft: "ctrl",
    ControlRight: "rctrl",
    ShiftLeft: "shift",
    ShiftRight: "rshift",
    AltLeft: "alt",
    AltRight: "ralt",
    MetaLeft: "win",
    MetaRight: "rwin",
  };

  if (codeMap[code]) return codeMap[code];
  const lower = key.toLowerCase();
  if (lower.length === 1 && /[a-z0-9]/.test(lower)) return lower;
  return null;
}

function isModifierCode(code: string): boolean {
  return (
    code === "ControlLeft" ||
    code === "ControlRight" ||
    code === "ShiftLeft" ||
    code === "ShiftRight" ||
    code === "AltLeft" ||
    code === "AltRight" ||
    code === "MetaLeft" ||
    code === "MetaRight"
  );
}

function parseSlotNumber(fileName: string, fallback: number): number {
  const m = fileName.match(/_([1-5])\.wav$/i);
  if (m) return Number(m[1]);
  return fallback;
}

export const BindModal: React.FC<BindModalProps> = ({
  t,
  open,
  editingBind,
  folders,
  defaultFolderId,
  initialPhaseScope = "both",
  defaultLanguage,
  defaultCooldownMs,
  defaultKeyHoldMs,
  onClose,
  onSave,
}) => {
  const [draftId, setDraftId] = useState("");
  const [triggerType, setTriggerType] = useState<TriggerType>("speech");
  const [phrasesInput, setPhrasesInput] = useState("");
  const [soundNameInput, setSoundNameInput] = useState("");
  const [samples, setSamples] = useState<LocalSampleSlot[]>([]);
  const [soundThreshold, setSoundThreshold] = useState(0.68);
  const [customThreshold, setCustomThreshold] = useState<number | null>(null);
  const [recordingSlot, setRecordingSlot] = useState<number | null>(null);
  const [recElapsedMs, setRecElapsedMs] = useState(0);
  const [recRms, setRecRms] = useState(0);
  const [editingFile, setEditingFile] = useState<string | null>(null);
  const [playingFile, setPlayingFile] = useState<string | null>(null);

  const [actionType, setActionType] = useState<ActionType>("key");
  const [macroSteps, setMacroSteps] = useState<MacroStep[]>([]);
  const [macroCapturing, setMacroCapturing] = useState(false);
  const [launchTarget, setLaunchTarget] = useState("");
  const [browsingFile, setBrowsingFile] = useState(false);

  const [keyInput, setKeyInput] = useState("space");
  const [language, setLanguage] = useState<BindLanguage>(defaultLanguage);
  const [folderId, setFolderId] = useState(defaultFolderId);
  const [triggersPhase2, setTriggersPhase2] = useState(false);
  const [phaseScope, setPhaseScope] = useState<PhaseScope>("both");
  const [phase2PhrasesInput, setPhase2PhrasesInput] = useState("");
  const [cooldownInput, setCooldownInput] = useState("");
  const [holdValueInput, setHoldValueInput] = useState("");
  const [holdUnit, setHoldUnit] = useState<"ms" | "sec">("ms");
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(open);

  const pendingModifierRef = useRef<string | null>(null);
  const savedRef = useRef(false);
  const stoppingRecRef = useRef(false);
  const recordingSlotRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const playReqIdRef = useRef(0);

  useEffect(() => {
    recordingSlotRef.current = recordingSlot;
  }, [recordingSlot]);

  const stopPlayback = () => {
    playReqIdRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setPlayingFile(null);
  };

  const cancelActiveRecording = () => {
    if (recordingSlotRef.current !== null) {
      recordingSlotRef.current = null;
      stoppingRecRef.current = false;
      setRecordingSlot(null);
      setRecElapsedMs(0);
      setRecRms(0);
      void invoke("cancel_manual_sound_recording").catch(() => {});
    }
  };

  const finalizeManualRecording = async (slot: number) => {
    if (stoppingRecRef.current) return;
    stoppingRecRef.current = true;
    try {
      const info = await invoke<SampleEditInfo>("stop_manual_sound_recording");
      setSamples((prev) => {
        const filtered = prev.filter((item) => item.slot !== slot);
        return [...filtered, { slot, fileName: info.fileName, info }].sort(
          (a, b) => a.slot - b.slot
        );
      });
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
    } finally {
      recordingSlotRef.current = null;
      stoppingRecRef.current = false;
      setRecordingSlot(null);
      setRecElapsedMs(0);
      setRecRms(0);
    }
  };

  useEffect(() => {
    if (open) {
      setMounted(true);
      const r1 = window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setVisible(true);
        });
      });
      return () => window.cancelAnimationFrame(r1);
    }
    cancelActiveRecording();
    stopPlayback();
    setVisible(false);
    const tmr = window.setTimeout(() => setMounted(false), 170);
    return () => window.clearTimeout(tmr);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let unlistenRec: (() => void) | null = null;
    void listen<SoundRecordLevelEvent>("sound-record-level", (ev) => {
      if (cancelled) return;
      setRecElapsedMs(ev.payload.elapsedMs);
      setRecRms(ev.payload.rms);
      if (ev.payload.autoStopped && recordingSlotRef.current !== null) {
        void finalizeManualRecording(recordingSlotRef.current);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenRec = fn;
    });
    return () => {
      cancelled = true;
      if (unlistenRec) unlistenRec();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    savedRef.current = false;
    stoppingRecRef.current = false;
    setError(null);
    setCapturing(false);
    setRecordingSlot(null);
    setRecElapsedMs(0);
    setRecRms(0);
    setEditingFile(null);
    pendingModifierRef.current = null;

    if (editingBind) {
      setDraftId(editingBind.id);
      const kind = editingBind.triggerType === "sound" ? "sound" : "speech";
      setTriggerType(kind);
      setPhrasesInput(kind === "speech" ? editingBind.phrases.join(", ") : "");
      setSoundNameInput(kind === "sound" ? editingBind.phrases[0] ?? "" : "");
      const initialFiles = editingBind.soundSamples ?? [];
      setSamples(
        initialFiles.map((fileName, idx) => ({
          slot: parseSlotNumber(fileName, idx + 1),
          fileName,
          info: null,
        }))
      );
      if (initialFiles.length > 0) {
        void Promise.all(
          initialFiles.map(async (fileName) => {
            try {
              const info = await invoke<SampleEditInfo>("get_sound_sample_info", { fileName });
              return { fileName, info };
            } catch {
              return null;
            }
          })
        ).then((results) => {
          if (cancelled) return;
          const infoMap = new Map<string, SampleEditInfo>();
          for (const item of results) {
            if (item) infoMap.set(item.fileName, item.info);
          }
          if (infoMap.size === 0) return;
          setSamples((prev) =>
            prev.map((s) =>
              infoMap.has(s.fileName) ? { ...s, info: infoMap.get(s.fileName) ?? s.info } : s
            )
          );
        });
      }
      setSoundThreshold(editingBind.soundThreshold ?? 0.68);
      setCustomThreshold(
        editingBind.threshold !== undefined && editingBind.threshold !== null
          ? editingBind.threshold
          : null
      );
      setActionType(
        editingBind.actionType === "launch"
          ? "launch"
          : editingBind.actionType === "macro"
            ? "macro"
            : "key"
      );
      setMacroSteps(
        editingBind.macroSteps ? editingBind.macroSteps.map((s) => ({ ...s })) : []
      );
      setMacroCapturing(false);
      setLaunchTarget(editingBind.launchTarget ?? "");
      setKeyInput(editingBind.key || "space");
      setLanguage(editingBind.language);
      setFolderId(editingBind.folderId || defaultFolderId);
      setTriggersPhase2(Boolean(editingBind.triggersPhase2));
      setPhaseScope(editingBind.phaseScope ?? "both");
      setPhase2PhrasesInput((editingBind.phase2Phrases ?? []).join(", "));
      setCooldownInput(
        editingBind.cooldownMs !== undefined && editingBind.cooldownMs !== null
          ? String(editingBind.cooldownMs)
          : ""
      );
      if (editingBind.holdDurationMs !== undefined && editingBind.holdDurationMs !== null) {
        if (editingBind.holdDurationMs >= 1000 && editingBind.holdDurationMs % 100 === 0) {
          setHoldUnit("sec");
          setHoldValueInput(String(editingBind.holdDurationMs / 1000));
        } else {
          setHoldUnit("ms");
          setHoldValueInput(String(editingBind.holdDurationMs));
        }
      } else {
        setHoldUnit("ms");
        setHoldValueInput("");
      }
    } else {
      setDraftId(`bind-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
      setTriggerType("speech");
      setPhrasesInput("");
      setSoundNameInput("");
      setSamples([]);
      setSoundThreshold(0.68);
      setCustomThreshold(null);
      setActionType("key");
      setMacroSteps([]);
      setMacroCapturing(false);
      setLaunchTarget("");
      setKeyInput("space");
      setLanguage(defaultLanguage);
      setFolderId(defaultFolderId);
      setTriggersPhase2(false);
      setPhaseScope(initialPhaseScope);
      setPhase2PhrasesInput("");
      setCooldownInput("");
      setHoldUnit("ms");
      setHoldValueInput("");
    }
    return () => {
      cancelled = true;
    };
  }, [open, editingBind, defaultLanguage, initialPhaseScope]);

  useEffect(() => {
    if (!capturing) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (isModifierCode(e.code)) {
        pendingModifierRef.current = codeToKeyName(e.code, e.key);
        return;
      }

      const mainKey = codeToKeyName(e.code, e.key);
      if (!mainKey) return;

      const mods: string[] = [];
      if (e.ctrlKey) mods.push("ctrl");
      if (e.shiftKey) mods.push("shift");
      if (e.altKey) mods.push("alt");
      if (e.metaKey) mods.push("win");

      pendingModifierRef.current = null;
      setKeyInput([...mods, mainKey].join("+"));
      setCapturing(false);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (isModifierCode(e.code) && pendingModifierRef.current) {
        setKeyInput(pendingModifierRef.current);
        pendingModifierRef.current = null;
        setCapturing(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("keyup", handleKeyUp, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("keyup", handleKeyUp, true);
    };
  }, [capturing]);

  if (!mounted) return null;

  const handleClose = () => {
    cancelActiveRecording();
    stopPlayback();
    // Clean up orphaned sample files recorded for an unsaved new bind
    if (!editingBind && !savedRef.current && samples.length > 0 && draftId) {
      void invoke("cleanup_bind_sound_samples", { bindId: draftId }).catch(() => {});
    }
    onClose();
  };

  const handleToggleHoldUnit = (nextUnit: "ms" | "sec") => {
    if (nextUnit === holdUnit) return;
    const raw = holdValueInput.trim().replace(",", ".");
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) {
      if (nextUnit === "sec") {
        setHoldValueInput(String(Number((parsed / 1000).toFixed(2))));
      } else {
        setHoldValueInput(String(Math.round(parsed * 1000)));
      }
    }
    setHoldUnit(nextUnit);
  };

  const nextAvailableSlot = (): number | null => {
    for (let s = 1; s <= MAX_SAMPLES_PER_BIND; s += 1) {
      if (!samples.some((item) => item.slot === s)) return s;
    }
    return null;
  };

  const handleStartRecording = async (slot: number) => {
    if (recordingSlot !== null || editingFile !== null || !draftId) return;
    stopPlayback();
    setError(null);
    setRecElapsedMs(0);
    setRecRms(0);
    stoppingRecRef.current = false;
    recordingSlotRef.current = slot;
    setRecordingSlot(slot);
    try {
      await invoke("start_manual_sound_recording", {
        bindId: draftId,
        slot,
      });
    } catch (err) {
      recordingSlotRef.current = null;
      setRecordingSlot(null);
      setError(typeof err === "string" ? err : String(err));
    }
  };

  const handleStopRecording = () => {
    const slot = recordingSlotRef.current;
    if (slot !== null) {
      void finalizeManualRecording(slot);
    }
  };

  const runSampleEdit = async (
    fileName: string,
    command: string,
    args: Record<string, unknown>
  ) => {
    if (editingFile !== null || recordingSlot !== null) return;
    if (playingFile === fileName) {
      stopPlayback();
    }
    setError(null);
    setEditingFile(fileName);
    try {
      const updated = await invoke<SampleEditInfo>(command, args);
      setSamples((prev) =>
        prev.map((s) => (s.fileName === fileName ? { ...s, info: updated } : s))
      );
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
    } finally {
      setEditingFile(null);
    }
  };

  const handleTrimSample = (fileName: string, startMs: number, endMs: number) => {
    void runSampleEdit(fileName, "trim_sound_sample", { fileName, startMs, endMs });
  };

  const handleAutoTrimSample = (fileName: string) => {
    void runSampleEdit(fileName, "auto_trim_sound_sample", { fileName });
  };

  const handleDenoiseSample = (fileName: string) => {
    void runSampleEdit(fileName, "denoise_sound_sample", { fileName });
  };

  const handleResetSample = (fileName: string) => {
    void runSampleEdit(fileName, "reset_sound_sample", { fileName });
  };

  const handlePlaySample = async (fileName: string) => {
    if (playingFile === fileName) {
      stopPlayback();
      return;
    }
    stopPlayback();
    const reqId = playReqIdRef.current;
    setError(null);
    try {
      const bytes = await invoke<number[]>("get_sound_sample_wav", { fileName });
      if (playReqIdRef.current !== reqId) return;
      const blob = new Blob([new Uint8Array(bytes)], { type: "audio/wav" });
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      setPlayingFile(fileName);
      audio.onended = () => stopPlayback();
      audio.onerror = () => stopPlayback();
      await audio.play();
    } catch (err) {
      if (playReqIdRef.current !== reqId) return;
      stopPlayback();
      setError(typeof err === "string" ? err : String(err));
    }
  };

  const handleDeleteSample = async (item: LocalSampleSlot) => {
    if (playingFile === item.fileName) {
      stopPlayback();
    }
    setSamples((prev) => prev.filter((s) => s.slot !== item.slot));
    if (!editingBind || !editingBind.soundSamples.includes(item.fileName)) {
      void invoke("delete_sound_sample", { fileName: item.fileName }).catch(() => {});
    }
  };

  const handleBrowseLaunchFile = async () => {
    if (browsingFile) return;
    setError(null);
    setBrowsingFile(true);
    try {
      const picked = await invoke<string | null>("pick_launch_file");
      if (picked) {
        setLaunchTarget(picked);
      }
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
    } finally {
      setBrowsingFile(false);
    }
  };

  const normalizedLaunchPreview = (() => {
    const raw = launchTarget.trim().replace(/^"(.*)"$/, "$1");
    if (raw && /^\d+$/.test(raw)) {
      return `steam://rungameid/${raw}`;
    }
    return null;
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    let phrases: string[] = [];
    if (triggerType === "speech") {
      phrases = phrasesInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (phrases.length === 0) {
        setError(t.modal.errEmptyPhrases);
        return;
      }
    } else {
      const name = soundNameInput.trim();
      if (!name) {
        setError(t.modal.errEmptySoundName);
        return;
      }
      if (samples.length === 0) {
        setError(t.modal.errNoSamples);
        return;
      }
      phrases = [name];
    }

    let cleanKey = "";
    let cleanLaunchTarget: string | null = null;
    let cleanMacroSteps: MacroStep[] | null = null;
    if (actionType === "key") {
      cleanKey = keyInput.trim().toLowerCase();
      if (!cleanKey && !triggersPhase2) {
        setError(t.modal.errEmptyKey);
        return;
      }
    } else if (actionType === "macro") {
      if (macroSteps.length === 0) {
        setError(t.modal.errEmptyMacro);
        return;
      }
      cleanMacroSteps = macroSteps.map((s) => ({
        key: s.key.trim().toLowerCase(),
        holdMs: Math.max(15, Math.min(60_000, Math.round(s.holdMs || 22))),
        holdMaxMs:
          typeof s.holdMaxMs === "number" && s.holdMaxMs > Math.max(15, Math.round(s.holdMs || 22))
            ? Math.min(60_000, Math.round(s.holdMaxMs))
            : null,
        delayAfterMs: Math.max(0, Math.min(60_000, Math.round(s.delayAfterMs || 0))),
        delayAfterMaxMs:
          typeof s.delayAfterMaxMs === "number" &&
          s.delayAfterMaxMs > Math.max(0, Math.round(s.delayAfterMs || 0))
            ? Math.min(60_000, Math.round(s.delayAfterMaxMs))
            : null,
      }));
    } else {
      const trimmed = launchTarget.trim().replace(/^"(.*)"$/, "$1");
      if (!trimmed) {
        setError(t.modal.errEmptyLaunchTarget);
        return;
      }
      cleanLaunchTarget = /^\d+$/.test(trimmed)
        ? `steam://rungameid/${trimmed}`
        : trimmed;
    }

    const parsedCd = cooldownInput.trim() ? Number(cooldownInput.trim()) : null;
    if (parsedCd !== null && (!Number.isFinite(parsedCd) || parsedCd < 0)) {
      setError(t.modal.errMinCooldown);
      return;
    }

    let holdDurationMs: number | null = null;
    if (actionType === "key") {
      const rawHold = holdValueInput.trim().replace(",", ".");
      if (rawHold) {
        const parsedHold = Number(rawHold);
        if (!Number.isFinite(parsedHold) || parsedHold <= 0) {
          setError(t.modal.errInvalidHold);
          return;
        }
        holdDurationMs = Math.round(holdUnit === "sec" ? parsedHold * 1000 : parsedHold);
        if (holdDurationMs < 15 || holdDurationMs > 60_000) {
          setError(t.modal.errInvalidHold);
          return;
        }
      }
    }

    setSaving(true);
    try {
      await onSave({
        id: draftId,
        triggerType,
        phrases,
        key: cleanKey,
        enabled: editingBind?.enabled ?? true,
        language: triggerType === "sound" ? "all" : language,
        cooldownMs: parsedCd,
        holdDurationMs,
        soundSamples:
          triggerType === "sound" ? samples.map((s) => s.fileName) : [],
        soundThreshold: triggerType === "sound" ? soundThreshold : null,
        threshold: triggerType === "sound" ? soundThreshold : customThreshold,
        actionType,
        launchTarget: cleanLaunchTarget,
        macroSteps: cleanMacroSteps,
        folderId: folderId || defaultFolderId,
        triggersPhase2,
        phaseScope,
        phase2Phrases:
          triggerType === "speech"
            ? (() => {
                const list = phase2PhrasesInput
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);
                return list.length > 0 ? list : null;
              })()
            : null,
      });
      savedRef.current = true;
      onClose();
    } catch (err) {
      setError(typeof err === "string" ? err : String(err));
    } finally {
      setSaving(false);
    }
  };

  const freeSlot = nextAvailableSlot();

  return (
    <div
      className={`liquid-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 ${
        visible ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
      style={{
        transition: "opacity 160ms cubic-bezier(0.16, 1, 0.3, 1)",
      }}
    >
      <div
        className="liquid-glass-modal custom-scroll max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-3xl p-6"
        style={{
          opacity: visible ? 1 : 0,
          transform: visible ? "translateY(0) scale(1)" : "translateY(-6px) scale(0.96)",
          transition:
            "opacity 160ms cubic-bezier(0.16, 1, 0.3, 1), transform 160ms cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0A84FF]/20 border border-[#0A84FF]/40">
              {triggerType === "sound" ? (
                <AudioLines className="h-4.5 w-4.5 text-[#DA8FFF]" />
              ) : (
                <Sparkles className="h-4.5 w-4.5 text-[#64D2FF]" />
              )}
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                {editingBind ? t.modal.editTitle : t.modal.newTitle}
              </h2>
              <p className="text-xs text-white/50">{t.modal.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-xl bg-white/10 hover:bg-white/15 p-2 text-white/65 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Trigger Mode Switcher: Voice | Sound */}
        <div className="mb-4 grid grid-cols-2 gap-1.5 rounded-2xl bg-black/35 p-1 border border-white/12">
          <button
            type="button"
            onClick={() => {
              cancelActiveRecording();
              stopPlayback();
              setError(null);
              setTriggerType("speech");
            }}
            className={`flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold cursor-pointer ${
              triggerType === "speech"
                ? "bg-[#0A84FF] text-white shadow-[0_2px_12px_rgba(10,132,255,0.45)]"
                : "text-white/60 hover:text-white"
            }`}
          >
            <Mic className="h-3.5 w-3.5" />
            <span>{t.modal.modeVoice}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setTriggerType("sound");
            }}
            className={`flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold cursor-pointer ${
              triggerType === "sound"
                ? "bg-gradient-to-r from-[#BF5AF2] to-[#0A84FF] text-white shadow-[0_2px_14px_rgba(191,90,242,0.45)]"
                : "text-white/60 hover:text-white"
            }`}
          >
            <AudioLines className="h-3.5 w-3.5" />
            <span>{t.modal.modeSound}</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {triggerType === "speech" ? (
            <>
              {/* Voice phrases */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-white/75">
                  {t.modal.phrasesLabel}
                </label>
                <input
                  type="text"
                  value={phrasesInput}
                  onChange={(e) => setPhrasesInput(e.target.value)}
                  placeholder={t.modal.phrasesPlaceholder}
                  autoFocus
                  className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
                />
              </div>

              {/* Language selector */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-white/75">
                  {t.modal.triggerLangLabel}
                </label>
                <div className="flex items-center rounded-2xl bg-black/35 p-1 border border-white/12">
                  {(
                    [
                      { id: "ru", label: "RU" },
                      { id: "en", label: "EN" },
                      { id: "all", label: "RU + EN" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setLanguage(item.id)}
                      className={`flex-1 rounded-xl py-1.5 text-xs font-semibold cursor-pointer ${
                        language === item.id
                          ? "bg-[#0A84FF] text-white shadow"
                          : "text-white/55 hover:text-white"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Per-bind individual threshold slider */}
              <div className="space-y-1.5 rounded-2xl bg-black/25 border border-white/10 p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-white/80">{t.modal.bindThresholdLabel}</span>
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg bg-white/10 px-2 py-0.5 font-mono text-[11px] font-semibold border border-white/12 text-[#64D2FF]">
                      {customThreshold !== null
                        ? `${Math.round(customThreshold * 100)}%`
                        : t.modal.bindThresholdDefault}
                    </span>
                    {customThreshold !== null && (
                      <button
                        type="button"
                        onClick={() => setCustomThreshold(null)}
                        className="text-[10px] text-white/50 hover:text-white cursor-pointer"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  min={50}
                  max={98}
                  step={1}
                  value={Math.round((customThreshold ?? 0.84) * 100)}
                  onChange={(e) => setCustomThreshold(Number(e.target.value) / 100)}
                  className="glass-slider w-full"
                />
                <p className="text-[10px] text-white/45">{t.modal.bindThresholdHint}</p>
              </div>
            </>
          ) : (
            <>
              {/* Sound Trigger Name */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-white/75">
                  {t.modal.soundNameLabel}
                </label>
                <input
                  type="text"
                  value={soundNameInput}
                  onChange={(e) => setSoundNameInput(e.target.value)}
                  placeholder={t.modal.soundNamePlaceholder}
                  autoFocus
                  className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:border-[#BF5AF2] focus:outline-none"
                />
              </div>

              {/* Manual Recorded Samples (1..5 takes, up to 10s, with mini editor) */}
              <div className="rounded-2xl bg-black/25 border border-white/12 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-white/90">
                      {t.modal.samplesLabel}
                    </div>
                    <p className="text-[10px] text-white/50">{t.modal.samplesHint}</p>
                    </div>

                    {recordingSlot !== null ? (
                      <button
                        type="button"
                        onClick={handleStopRecording}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#FF453A]/90 hover:bg-[#FF453A] px-3.5 py-1.5 text-xs font-semibold text-white border border-[#FF6961]/70 shadow-[0_0_18px_rgba(255,69,58,0.55)] cursor-pointer"
                      >
                        <Square className="h-3 w-3 fill-current" />
                        <span>{t.modal.stopRecordBtn}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={freeSlot === null || editingFile !== null}
                        onClick={() => {
                          if (freeSlot !== null) void handleStartRecording(freeSlot);
                        }}
                        className="btn-accent-shimmer inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-b from-[#BF5AF2] to-[#8944AB] hover:from-[#CC73F8] hover:to-[#9B4FC2] px-3.5 py-1.5 text-xs font-semibold text-white border border-white/25 cursor-pointer disabled:opacity-45"
                      >
                        <Mic className="h-3.5 w-3.5" />
                        <span>{t.modal.recordSoundBtn}</span>
                      </button>
                    )}
                  </div>

                  {/* Live recording timer + RMS level bar */}
                  {recordingSlot !== null && (
                    <div className="rounded-xl bg-[#FF453A]/10 border border-[#FF453A]/35 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#FF6961]">
                          <span className="h-2 w-2 rounded-full bg-[#FF453A] animate-pulse" />
                          <span>
                            {t.modal.recordingSoundBtn} ({t.modal.sampleTakeLabel(recordingSlot)})
                          </span>
                        </span>
                        <span className="font-mono text-white/85">
                          {t.modal.recordingTimer(
                            (recElapsedMs / 1000).toFixed(1),
                            (MAX_RECORDING_MS / 1000).toFixed(1)
                          )}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#FF453A] to-[#FF9F0A] transition-all duration-75"
                          style={{
                            width: `${Math.min(100, (recElapsedMs / MAX_RECORDING_MS) * 100)}%`,
                          }}
                        />
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-black/40">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#30D158] via-[#64D2FF] to-[#BF5AF2] transition-all duration-75"
                          style={{
                            width: `${Math.min(100, recRms * 550)}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {samples.length > 0 && (
                    <div className="space-y-2">
                      {samples.map((s) => (
                        <SampleEditorCard
                          key={`${s.slot}-${s.fileName}`}
                          t={t}
                          slot={s.slot}
                          fileName={s.fileName}
                          info={s.info}
                          playing={playingFile === s.fileName}
                          busy={editingFile === s.fileName}
                          disabled={recordingSlot !== null || (editingFile !== null && editingFile !== s.fileName)}
                          onPlay={() => void handlePlaySample(s.fileName)}
                          onReRecord={() => void handleStartRecording(s.slot)}
                          onDelete={() => void handleDeleteSample(s)}
                          onTrim={(startMs, endMs) => handleTrimSample(s.fileName, startMs, endMs)}
                          onAutoTrim={() => handleAutoTrimSample(s.fileName)}
                          onDenoise={() => handleDenoiseSample(s.fileName)}
                          onReset={() => handleResetSample(s.fileName)}
                        />
                      ))}
                    </div>
                  )}
                </div>

              {/* Sound Sensitivity Threshold Slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <Tooltip
                    title={t.tooltips.soundThreshold.title}
                    content={t.tooltips.soundThreshold.body}
                  >
                    <span className="inline-flex items-center gap-1.5 font-medium text-white/80 cursor-help">
                      <span>{t.modal.soundThresholdLabel}</span>
                      <HelpCircle className="h-3.5 w-3.5 text-white/35" />
                    </span>
                  </Tooltip>
                  <span className="rounded-lg bg-white/10 px-2 py-0.5 font-mono text-[11px] font-semibold border border-white/12 text-[#DA8FFF]">
                    {Math.round(soundThreshold * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={95}
                  step={1}
                  value={Math.round(soundThreshold * 100)}
                  onChange={(e) => setSoundThreshold(Number(e.target.value) / 100)}
                  className="glass-slider w-full"
                />
              </div>
            </>
          )}

          {/* Action Switcher: Key | Macro | Launch */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-white/75">
              {t.modal.actionTypeLabel}
            </label>
            <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-black/35 p-1 border border-white/12">
              <button
                type="button"
                onClick={() => {
                  setMacroCapturing(false);
                  setError(null);
                  setActionType("key");
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold cursor-pointer ${
                  actionType === "key"
                    ? "bg-[#0A84FF] text-white shadow-[0_2px_12px_rgba(10,132,255,0.45)]"
                    : "text-white/60 hover:text-white"
                }`}
              >
                <Keyboard className="h-3.5 w-3.5" />
                <span>{t.modal.actionKey}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCapturing(false);
                  setError(null);
                  setActionType("macro");
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold cursor-pointer ${
                  actionType === "macro"
                    ? "bg-gradient-to-r from-[#FF9F0A] to-[#FF6B00] text-white shadow-[0_2px_14px_rgba(255,159,10,0.42)]"
                    : "text-white/60 hover:text-white"
                }`}
              >
                <Zap className="h-3.5 w-3.5" />
                <span>{t.modal.actionMacro}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCapturing(false);
                  setMacroCapturing(false);
                  setError(null);
                  setActionType("launch");
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold cursor-pointer ${
                  actionType === "launch"
                    ? "bg-gradient-to-r from-[#0A84FF] to-[#64D2FF] text-white shadow-[0_2px_14px_rgba(100,210,255,0.4)]"
                    : "text-white/60 hover:text-white"
                }`}
              >
                <Rocket className="h-3.5 w-3.5" />
                <span>{t.modal.actionLaunch}</span>
              </button>
            </div>
          </div>

          {actionType === "macro" ? (
            <div className="space-y-3">
              <MacroEditor
                t={t}
                steps={macroSteps}
                onChange={setMacroSteps}
                codeToKeyName={codeToKeyName}
                isModifierCode={isModifierCode}
                onRecordingChange={setMacroCapturing}
              />
              <div>
                <label className="mb-1.5 block text-xs font-medium text-white/75">
                  {t.modal.cooldownLabel(defaultCooldownMs)}
                </label>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  step={50}
                  value={cooldownInput}
                  onChange={(e) => setCooldownInput(e.target.value)}
                  placeholder={t.modal.cooldownPlaceholder(defaultCooldownMs)}
                  className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2 text-sm text-white placeholder:text-white/30 focus:border-[#FF9F0A] focus:outline-none"
                />
              </div>
            </div>
          ) : actionType === "key" ? (
            <>
              {/* Cooldown + Individual Key Hold Duration row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-white/75">
                    {t.modal.cooldownLabel(defaultCooldownMs)}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    step={50}
                    value={cooldownInput}
                    onChange={(e) => setCooldownInput(e.target.value)}
                    placeholder={t.modal.cooldownPlaceholder(defaultCooldownMs)}
                    className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2 text-sm text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-white/75">
                    <Tooltip
                      title={t.tooltips.holdPerBind.title}
                      content={t.tooltips.holdPerBind.body}
                    >
                      <span className="inline-flex items-center gap-1 cursor-help">
                        <span>{t.modal.holdLabel(defaultKeyHoldMs)}</span>
                        <HelpCircle className="h-3.5 w-3.5 text-white/35" />
                      </span>
                    </Tooltip>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={holdUnit === "sec" ? 0.02 : 15}
                      max={holdUnit === "sec" ? 60 : 60000}
                      step={holdUnit === "sec" ? 0.1 : 10}
                      value={holdValueInput}
                      onChange={(e) => setHoldValueInput(e.target.value)}
                      placeholder={
                        holdUnit === "sec"
                          ? (defaultKeyHoldMs / 1000).toFixed(2)
                          : t.modal.holdPlaceholder(defaultKeyHoldMs)
                      }
                      className="min-w-0 flex-1 rounded-2xl bg-black/35 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/30 focus:border-[#0A84FF] focus:outline-none"
                    />
                    <div className="flex shrink-0 rounded-xl bg-black/35 p-0.5 border border-white/12">
                      {(["ms", "sec"] as const).map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => handleToggleHoldUnit(u)}
                          className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold cursor-pointer ${
                            holdUnit === u
                              ? "bg-[#0A84FF] text-white"
                              : "text-white/55 hover:text-white"
                          }`}
                        >
                          {u === "ms" ? t.modal.unitMs : t.modal.unitSec}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Key Capture Field */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-white/75">
                  {t.modal.keyCaptureLabel}
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCapturing((v) => !v)}
                    className={`flex flex-1 items-center justify-between rounded-2xl border px-4 py-3 text-left cursor-pointer ${
                      capturing
                        ? "bg-[#0A84FF]/20 border-[#0A84FF] shadow-[0_0_24px_rgba(10,132,255,0.35)]"
                        : "bg-black/35 border-white/15 hover:border-white/30"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Keyboard
                        className={`h-4 w-4 ${capturing ? "text-[#64D2FF]" : "text-white/50"}`}
                      />
                      <span
                        className={`font-mono text-sm font-semibold uppercase ${
                          capturing ? "text-[#64D2FF]" : "text-white"
                        }`}
                      >
                        {capturing ? t.modal.pressAnyKey : keyInput || t.modal.notSelected}
                      </span>
                    </div>
                    <span className="rounded-lg bg-white/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-white/65">
                      {capturing ? t.modal.listeningBadge : t.modal.captureBadge}
                    </span>
                  </button>

                  <input
                    type="text"
                    value={keyInput}
                    onChange={(e) => {
                      setCapturing(false);
                      setKeyInput(e.target.value);
                    }}
                    title={t.modal.manualKeyTitle}
                    placeholder="space"
                    className="w-32 rounded-2xl bg-black/35 border border-white/15 px-3 py-2 text-center font-mono text-xs font-semibold uppercase text-white focus:border-[#0A84FF] focus:outline-none"
                  />
                </div>

                {/* Quick presets */}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-white/40 mr-1">{t.modal.quickPresets}</span>
                  {PRESET_KEYS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setCapturing(false);
                        setKeyInput(preset);
                      }}
                      className={`rounded-lg px-2 py-0.5 font-mono text-[11px] uppercase border cursor-pointer ${
                        keyInput.toLowerCase() === preset
                          ? "bg-[#0A84FF]/30 text-[#64D2FF] border-[#0A84FF]/60"
                          : "bg-white/[0.06] text-white/60 hover:text-white border-white/10"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            /* Launch App / Game / Steam / URL */
            <div className="rounded-2xl bg-black/25 border border-[#64D2FF]/25 p-3.5 space-y-3">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-white/80">
                  <span>{t.modal.launchTargetLabel}</span>
                  <Tooltip
                    title={t.tooltips.steamAppId.title}
                    content={t.tooltips.steamAppId.body}
                  >
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#64D2FF]/90 cursor-help">
                      <HelpCircle className="h-3.5 w-3.5" />
                      <span>Steam AppID</span>
                    </span>
                  </Tooltip>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={launchTarget}
                    onChange={(e) => setLaunchTarget(e.target.value)}
                    placeholder={t.modal.launchTargetPlaceholder}
                    className="min-w-0 flex-1 rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2.5 text-sm font-mono text-white placeholder:text-white/30 focus:border-[#64D2FF] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={browsingFile}
                    onClick={() => void handleBrowseLaunchFile()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                  >
                    {browsingFile ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FolderOpen className="h-3.5 w-3.5 text-[#64D2FF]" />
                    )}
                    <span>{t.modal.browseFileBtn}</span>
                  </button>
                </div>
                {normalizedLaunchPreview && (
                  <p className="mt-1.5 font-mono text-[11px] text-[#64D2FF]">
                    → {t.modal.launchAutoSteamHint(normalizedLaunchPreview)}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-white/75">
                  {t.modal.cooldownLabel(Math.max(defaultCooldownMs, 5000))}
                </label>
                <input
                  type="number"
                  min={5000}
                  max={60000}
                  step={500}
                  value={cooldownInput}
                  onChange={(e) => setCooldownInput(e.target.value)}
                  placeholder="5000"
                  className="w-full rounded-2xl bg-black/35 border border-white/15 px-3.5 py-2 text-sm text-white placeholder:text-white/30 focus:border-[#64D2FF] focus:outline-none"
                />
                <p className="mt-1.5 text-[10px] text-white/50">{t.modal.launchCooldownNote}</p>
              </div>
            </div>
          )}

          {/* Folder + Phase 2 / Awakening controls */}
          <div className="rounded-2xl bg-black/25 border border-white/[0.08] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-white/75">
                {t.folders.folderLabel}
              </label>
              <select
                value={folderId}
                onChange={(e) => setFolderId(e.target.value)}
                className="rounded-xl bg-black/40 border border-white/[0.12] px-3 py-1.5 text-xs text-white focus:border-[#0A84FF] focus:outline-none"
              >
                {folders.map((f) => (
                  <option key={f.id} value={f.id} className="bg-[#0e1220]">
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={triggersPhase2}
                onChange={(e) => setTriggersPhase2(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#0A84FF] rounded cursor-pointer"
              />
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#A5F3FC]">
                  <Flame className="h-3.5 w-3.5 text-[#00F5FF]" />
                  <span>{t.folders.triggersPhase2Label}</span>
                </div>
                <p className="text-[10px] text-white/45">{t.folders.triggersPhase2Hint}</p>
              </div>
            </label>

            <div>
              <span className="mb-1.5 block text-[11px] font-medium text-white/65">
                {t.folders.phaseScopeLabel}
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-black/35 p-1 border border-white/[0.08]">
                {(
                  [
                    { id: "both" as PhaseScope, label: t.folders.scopeBoth },
                    { id: "phase1" as PhaseScope, label: t.folders.scopePhase1 },
                    { id: "phase2" as PhaseScope, label: t.folders.scopePhase2 },
                  ]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPhaseScope(opt.id)}
                    className={`rounded-lg py-1 text-[11px] font-semibold cursor-pointer ${
                      phaseScope === opt.id
                        ? opt.id === "phase2"
                          ? "bg-[#0A84FF]/85 text-white shadow-[0_0_10px_rgba(0,245,255,0.28)]"
                          : "bg-[#0A84FF] text-white"
                        : "text-white/55 hover:text-white"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {triggerType === "speech" && (
              <div>
                <label className="mb-1 block text-[11px] font-medium text-white/65">
                  {t.folders.phase2PhrasesLabel}
                </label>
                <input
                  type="text"
                  value={phase2PhrasesInput}
                  onChange={(e) => setPhase2PhrasesInput(e.target.value)}
                  placeholder={t.folders.phase2PhrasesPlaceholder}
                  className="w-full rounded-xl bg-black/35 border border-white/[0.12] px-3 py-2 text-xs text-white placeholder:text-white/30 focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-2xl bg-[#FF453A]/15 border border-[#FF453A]/40 px-3.5 py-2.5 text-xs text-[#FF6961]">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 px-4 py-2 text-sm font-medium text-white/80 cursor-pointer"
            >
              {t.modal.cancel}
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                recordingSlot !== null ||
                editingFile !== null ||
                macroCapturing
              }
              className="btn-accent-shimmer rounded-2xl bg-gradient-to-b from-[#0A84FF] to-[#0066D6] hover:from-[#1E90FF] hover:to-[#0A74FF] px-5 py-2 text-sm font-semibold text-white border border-white/25 shadow-[0_8px_22px_-4px_rgba(10,132,255,0.5)] disabled:opacity-50 cursor-pointer"
            >
              {saving ? t.modal.saving : t.modal.save}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
