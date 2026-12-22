export type Language = "ru" | "en";
export type UiLanguage = "ru" | "en";
export type BindLanguage = "ru" | "en" | "all";
export type TriggerType = "speech" | "sound";
export type ActionType = "key" | "macro" | "launch";
export type Phase2Mode = "timer" | "infinite";
export type PhaseScope = "both" | "phase1" | "phase2";
export type ListenMode = "always" | "hold_to_listen";

export interface BindFolder {
  id: string;
  name: string;
  enabled: boolean;
  iconUrl?: string | null;
  phase2Mode: Phase2Mode;
  phase2DurationSec: number;
  keepBaseBindsActive?: boolean;
}

export interface Phase2StateEvent {
  folderId: string;
  folderName: string;
  active: boolean;
  mode: Phase2Mode;
  remainingSec?: number | null;
  reason: "triggered" | "expired" | "reset" | "sync" | string;
  timestampMs: number;
}

export interface MacroStep {
  key: string;
  holdMs: number;
  holdMaxMs?: number | null;
  delayAfterMs: number;
  delayAfterMaxMs?: number | null;
}
export type RecognitionPriority =
  | "speech_first"
  | "sound_first"
  | "speech_only"
  | "sound_only";
export type SttMode = "local" | "groq" | "deepgram";
export type ModelPrecision = "int8" | "fp32";
export type LocalEngineId =
  | "gigaam_parakeet"
  | "gigaam_v4"
  | "t_one"
  | "kws"
  | "whisper";
export type ActiveTab = "binds" | "catalog" | "log" | "settings";

export type CatalogSort = "popular" | "new";

export interface CatalogUser {
  id: string;
  username: string;
  email?: string;
}

export interface CatalogBuildSummary {
  id: string;
  userId: string;
  authorName: string;
  name: string;
  game: string;
  description: string;
  iconUrl: string | null;
  bindsCount: number;
  downloads: number;
  likes: number;
  createdAt?: string | null;
}

export interface CatalogBuildFull extends CatalogBuildSummary {
  folderData: string;
}

export interface BindEntry {
  id: string;
  triggerType: TriggerType;
  phrases: string[];
  key: string;
  enabled: boolean;
  language: BindLanguage;
  cooldownMs?: number | null;
  holdDurationMs?: number | null;
  soundSamples: string[];
  soundThreshold?: number | null;
  threshold?: number | null;
  actionType?: ActionType;
  launchTarget?: string | null;
  macroSteps?: MacroStep[] | null;
  folderId?: string | null;
  triggersPhase2?: boolean;
  phaseScope?: PhaseScope;
  phase2Phrases?: string[] | null;
}

export interface SampleEditInfo {
  fileName: string;
  durationMs: number;
  peakRms: number;
  waveform: number[];
  hasBackup: boolean;
}

export interface SoundRecordLevelEvent {
  elapsedMs: number;
  maxMs: number;
  rms: number;
  autoStopped: boolean;
}

export interface AppSettings {
  uiLanguage: UiLanguage | null;
  language: Language;
  sttMode: SttMode;
  localEngine: LocalEngineId;
  enginePrecisions: Record<string, ModelPrecision>;
  inputDevice: string | null;
  noiseGateRms: number;
  noiseSuppressionEnabled?: boolean;
  hotwordsScore: number;
  cooldownMs: number;
  keyHoldMs: number;
  fuzzyThreshold: number;
  minimizeToTray: boolean;
  simpleGlass: boolean;
  startupAnimation: boolean;
  groqApiKey: string;
  groqBaseUrl: string;
  groqModel: string;
  groqVadSilenceMs: number;
  deepgramApiKey: string;
  deepgramModel: string;
  recognitionPriority?: RecognitionPriority;
  allBindsDisabled?: boolean;
  phase2ResetHotkey?: string;
  listenMode?: ListenMode;
  holdToListenKey?: string;
  discordPttSuppression?: boolean;
  discordPttKey?: string;
  emergencyStopHotkey?: string;
  vadMinSilenceSec?: number;
}

export interface AppConfig {
  settings: AppSettings;
  folders: BindFolder[];
  binds: BindEntry[];
}

export interface AudioDeviceInfo {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface ModelLangStatus {
  lang: string;
  int8Installed: boolean;
  fp32Installed: boolean;
  supportsInt8?: boolean;
  supportsFp32: boolean;
  int8SizeBytes: number;
  fp32SizeBytes: number;
  activeInstalled: boolean;
  canDelete: boolean;
}

export interface LocalEngineStatus {
  id: LocalEngineId;
  isMultilingual: boolean;
  needsVad: boolean;
  activePrecision: ModelPrecision;
  activeReady: boolean;
  anyInstalled: boolean;
  vadReady: boolean;
  totalDiskBytes: number;
  languages: ModelLangStatus[];
}

export interface LocalModelsCatalog {
  modelsDir: string;
  vadReady: boolean;
  engines: LocalEngineStatus[];
}

export interface DownloadProgressEvent {
  stage: "downloading" | "extracting" | "done" | "error";
  engineId: string;
  language: string;
  precision: string;
  currentFile: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  message: string;
}

export interface VoiceLevelEvent {
  rms: number;
  threshold: number;
  aboveGate: boolean;
  listening: boolean;
}

export interface SpeechPartialEvent {
  text: string;
  isFinal: boolean;
  engine: string;
  latencyMs: number;
  utteranceMs?: number | null;
}

export interface KeyTriggeredEvent {
  bindId: string;
  triggerKind: TriggerType;
  actionType?: ActionType;
  launchTarget?: string | null;
  phrase: string;
  matchedText: string;
  key: string;
  score: number;
  latencyMs: number;
  utteranceMs?: number | null;
  engine: string;
  status?: "ACCEPTED" | "DUPLICATE" | string;
  timestampMs: number;
}

export interface PipelineDiagnosticsEvent {
  dspEngineMs: number;
  bufferMs: number;
  queueLen: number;
  holdActive: boolean;
  pttSuppressed: boolean;
  listening: boolean;
  activeModeLabel: string;
  contextGeneration: number;
  bestDtwName?: string | null;
  bestDtwScore?: number;
  dtwTemplatesLoaded?: number;
}

export interface WavDryRunSummary {
  fileName: string;
  durationMs: number;
  acceptedCount: number;
  duplicateCount: number;
  elapsedMs: number;
  engineLabel: string;
  bestDtwName?: string | null;
  bestDtwScore?: number;
  dtwTemplatesLoaded?: number;
}

export interface EngineStatusEvent {
  listening: boolean;
  mode: SttMode;
  language: Language;
  localEngine: LocalEngineId;
  engineLabel: string;
  ready: boolean;
  error: string | null;
  deviceName: string | null;
}

export interface CloudTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

export interface LogEntry {
  id: string;
  kind: "speech" | "trigger" | "phase2";
  phase2Active?: boolean;
  phase2Reason?: string;
  triggerKind?: TriggerType;
  actionType?: ActionType;
  launchTarget?: string | null;
  text: string;
  isFinal: boolean;
  engine: string;
  latencyMs: number;
  utteranceMs?: number | null;
  timestampMs: number;
  key?: string;
  phrase?: string;
  score?: number;
  status?: "ACCEPTED" | "DUPLICATE" | string;
}

export interface CatalogMacroStepPreview {
  key: string;
  holdMs: number;
  holdMaxMs?: number | null;
  delayAfterMs: number;
  delayAfterMaxMs?: number | null;
}

export interface CatalogMacroPreviewItem {
  name: string;
  steps: CatalogMacroStepPreview[];
  removedSteps: number;
}

export interface CatalogImportPreview {
  folderName: string;
  totalBinds: number;
  removedLaunchCount: number;
  removedWinKeyBinds: number;
  strippedMacroSteps: number;
  removedEmptyMacros: number;
  macros: CatalogMacroPreviewItem[];
}
