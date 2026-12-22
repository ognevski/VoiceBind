use crate::actions::{format_launch_label, launch_target_async, MIN_LAUNCH_COOLDOWN_MS};
use crate::audio::{
    AudioCapture, AudioChunk, AudioRingConsumer, CausalDenoiser, FRAME_HOP_SAMPLES,
    TARGET_SAMPLE_RATE,
};
use crate::cloud::{
    is_cloud_response_expired, DeepgramEngine, GroqOpenAiEngine, CLOUD_RESPONSE_TTL_MS,
};
use crate::config::{
    format_macro_label, ActionType, AppSettings, BindEntry, BindFolder, Language, ListenMode,
    LocalEngineId, MacroStep, Phase2Mode, PhaseScope, RecognitionPriority, SttMode, TriggerType,
    DEFAULT_FOLDER_ID,
};
use crate::keys::KeyExecutor;
use crate::models::{
    effective_precision, resolve_silero_vad_path, resolve_single_model_files, resolve_tone_files,
    resolve_transducer_files, resolve_whisper_files, ResolvedSingleModelFiles,
    ResolvedTransducerFiles, ResolvedWhisperFiles,
};
use crate::sound_trigger::SoundTriggerEngine;
use crossbeam_channel::{bounded, select, Receiver, RecvTimeoutError, Sender};
use serde::Serialize;
use sherpa_onnx::{
    KeywordSpotter, KeywordSpotterConfig, LinearResampler, OfflineNemoEncDecCtcModelConfig,
    OfflineRecognizer, OfflineRecognizerConfig, OfflineTransducerModelConfig,
    OfflineWhisperModelConfig, OnlineRecognizer, OnlineRecognizerConfig, OnlineStream,
    OnlineToneCtcModelConfig, OnlineTransducerModelConfig, SileroVadModelConfig, VadModelConfig,
    VoiceActivityDetector,
};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use strsim::normalized_levenshtein;
use tauri::{AppHandle, Emitter};

const GLOBAL_SPEECH_GUARD_MS: u64 = 200;
const SOUND_CLAIM_DEDUP_MS: u64 = 260;
const SPEECH_CLAIM_SOUND_SUPPRESS_MS: u64 = 250;
/// Throttle UI `voice_level` emits to 25 FPS (40 ms) so 10 ms audio hops never spam WebView IPC.
const VOICE_LEVEL_INTERVAL: Duration = Duration::from_millis(40);
const DIAGNOSTICS_INTERVAL: Duration = Duration::from_millis(500);
const IDLE_POLL_TIMEOUT: Duration = Duration::from_millis(25);
const KWS_SILENCE_FLUSH_MS: u64 = 120;
const KWS_MULTIWORD_SILENCE_FLUSH_MS: u64 = 230;
const KWS_TAIL_PADDING_SAMPLES: usize = 12_800; // 0.8 s trailing silence at 16 kHz
static KWS_TAIL_ZEROS: [f32; KWS_TAIL_PADDING_SAMPLES] = [0.0; KWS_TAIL_PADDING_SAMPLES];
const TONE_SAMPLE_RATE: i32 = 8_000;
const TONE_SILENCE_FLUSH_MS: u64 = 140;
const TONE_SILENCE_FLUSH_SAMPLES: usize =
    (TARGET_SAMPLE_RATE as usize * TONE_SILENCE_FLUSH_MS as usize) / 1000; // 2_240 samples at 16 kHz
// 0.4 s trailing silence at 8 kHz so the final word clears T-one's ~300 ms streaming block.
const TONE_TAIL_PADDING_SAMPLES_8K: usize = 3_200;
static TONE_TAIL_ZEROS_8K: [f32; TONE_TAIL_PADDING_SAMPLES_8K] =
    [0.0; TONE_TAIL_PADDING_SAMPLES_8K];

/// Lock-free-style atomic snapshot holder providing the exact `load()` / `store()` API
/// of `arc-swap` safely in std Rust (zero `unsafe`, ~10 ns uncontended SRWLOCK read).
pub struct AtomicContext<T> {
    inner: RwLock<Arc<T>>,
}

impl<T> AtomicContext<T> {
    pub fn new(initial: Arc<T>) -> Self {
        Self {
            inner: RwLock::new(initial),
        }
    }

    #[inline]
    pub fn load(&self) -> Arc<T> {
        self.inner.read().unwrap().clone()
    }

    #[inline]
    pub fn store(&self, next: Arc<T>) {
        *self.inner.write().unwrap() = next;
    }
}

/// Immutable recognition snapshot swapped atomically whenever folders, Phase 2,
/// `all_binds_disabled`, or per-bind thresholds change — without stopping audio capture
/// or clearing the streaming ring buffer.
/// Returns whether a bind with `scope` in `folder_id` is allowed to trigger given
/// the currently active Phase 2 folders and folders opting to keep base binds active.
#[inline]
pub fn is_bind_in_phase_scope(
    scope: PhaseScope,
    folder_id: &str,
    phase2_active: &HashSet<String>,
    keep_base_folders: &HashSet<String>,
) -> bool {
    let in_p2 = phase2_active.contains(folder_id);
    match scope {
        PhaseScope::Both => true,
        PhaseScope::Phase1 => !in_p2 || keep_base_folders.contains(folder_id),
        PhaseScope::Phase2 => in_p2,
    }
}

#[derive(Debug, Clone)]
pub struct RecognitionContext {
    pub all_binds_disabled: bool,
    pub enabled_folders: HashSet<String>,
    pub phase2_active: HashSet<String>,
    pub keep_base_folders: HashSet<String>,
    pub sound_thresholds: HashMap<String, f32>,
    pub generation: u64,
}

fn build_recognition_context(
    all_binds_disabled: bool,
    enabled_folders: &HashSet<String>,
    keep_base_folders: &HashSet<String>,
    phase2_active: HashSet<String>,
    binds: &[BindEntry],
    generation: u64,
) -> RecognitionContext {
    let mut sound_thresholds = HashMap::new();
    for b in binds {
        if b.trigger_type == TriggerType::Sound {
            if let Some(t) = b.threshold.or(b.sound_threshold) {
                sound_thresholds.insert(
                    b.id.clone(),
                    t.clamp(crate::sound_trigger::MIN_SOUND_THRESHOLD, 0.98),
                );
            }
        }
    }
    RecognitionContext {
        all_binds_disabled,
        enabled_folders: enabled_folders.clone(),
        phase2_active,
        keep_base_folders: keep_base_folders.clone(),
        sound_thresholds,
        generation,
    }
}

#[derive(Debug, Clone)]
pub struct SttTranscript {
    pub text: String,
    pub is_final: bool,
    pub latency_ms: u64,
    pub utterance_ms: Option<u64>,
    pub should_reset_on_match: bool,
    /// Sample interval `[start_sample, end_sample)` at 16 kHz for overlap-based deduplication
    /// on repeated back-to-back identical words (e.g. «бласт бласт»).
    pub span: Option<(u64, u64)>,
    /// PTT session generation tagged by cloud engines to discard stale late replies.
    pub ptt_gen: Option<u64>,
    /// Timestamp when the cloud utterance ended / request was dispatched (for TTL checks).
    pub sent_at: Option<Instant>,
    /// Optional KWS/pipeline wait duration from last active speech frame to decode start.
    pub wait_ms: Option<u64>,
    /// Optional raw inference duration.
    pub infer_ms: Option<u64>,
    /// When `true`, skips the global 200 ms cross-bind guard (used by T-one partial streaming,
    /// where deduplication is tracked per bind / word position instead).
    pub disable_global_guard: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WavDryRunSummary {
    pub file_name: String,
    pub duration_ms: u64,
    pub accepted_count: usize,
    pub duplicate_count: usize,
    pub elapsed_ms: u64,
    pub engine_label: String,
    pub best_dtw_name: Option<String>,
    pub best_dtw_score: f32,
    pub dtw_templates_loaded: usize,
}

pub trait SttEngine: Send {
    fn name(&self) -> &'static str;
    fn process_chunk(
        &mut self,
        samples_16k: &[f32],
        above_gate: bool,
        captured_at: Instant,
    ) -> Result<Vec<SttTranscript>, String>;
    fn reset_stream(&mut self);
    fn update_config(&mut self, settings: &AppSettings, binds: &[BindEntry]) -> Result<(), String>;
    /// Returns `true` when the speech engine is actively tracking an in-progress utterance
    /// (e.g. Silero VAD segment open), used to avoid firing a sound bind over an active voice bind.
    fn is_speech_active(&self) -> bool {
        false
    }
    /// Advances a streaming partial matcher's consumed word prefix after matching `count` words
    /// from the emitted unconsumed suffix (used by T-one partial command matching).
    fn advance_consumed_words(&mut self, _count: usize) {}
    /// Finalizes any accumulated utterance when PTT is released (tagging emitted transcripts
    /// with `session_gen`) and immediately clears capture buffers so nothing leaks into the next press.
    fn flush_utterance(&mut self, _session_gen: u64) -> Result<Vec<SttTranscript>, String> {
        self.reset_stream();
        Ok(Vec::new())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceLevelEvent {
    pub rms: f32,
    pub threshold: f32,
    pub above_gate: bool,
    pub listening: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechPartialEvent {
    pub text: String,
    pub is_final: bool,
    pub engine: String,
    pub latency_ms: u64,
    pub utterance_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyTriggeredEvent {
    pub bind_id: String,
    pub trigger_kind: TriggerType,
    pub action_type: ActionType,
    pub launch_target: Option<String>,
    pub phrase: String,
    pub matched_text: String,
    pub key: String,
    pub score: f64,
    pub latency_ms: u64,
    pub utterance_ms: Option<u64>,
    pub engine: String,
    pub status: &'static str,
    pub timestamp_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PipelineDiagnosticsEvent {
    pub dsp_engine_ms: f32,
    pub buffer_ms: f32,
    pub queue_len: usize,
    pub hold_active: bool,
    pub ptt_suppressed: bool,
    pub listening: bool,
    pub active_mode_label: String,
    pub context_generation: u64,
    pub best_dtw_name: Option<String>,
    pub best_dtw_score: f32,
    pub dtw_templates_loaded: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatusEvent {
    pub listening: bool,
    pub mode: SttMode,
    pub language: Language,
    pub local_engine: LocalEngineId,
    pub engine_label: String,
    pub ready: bool,
    pub error: Option<String>,
    pub device_name: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Phase2StateEvent {
    pub folder_id: String,
    pub folder_name: String,
    pub active: bool,
    pub mode: Phase2Mode,
    pub remaining_sec: Option<u64>,
    pub reason: String,
    pub timestamp_ms: u64,
}

pub enum PipelineCommand {
    SetListening(bool),
    UpdateConfig {
        settings: AppSettings,
        folders: Vec<BindFolder>,
        binds: Vec<BindEntry>,
    },
    ReloadEngine {
        settings: AppSettings,
        folders: Vec<BindFolder>,
        binds: Vec<BindEntry>,
    },
    ReloadSoundEngine {
        binds: Vec<BindEntry>,
    },
    SetSampleRecorder(Option<Sender<AudioChunk>>),
    ResetPhase2 {
        folder_id: Option<String>,
    },
    TogglePhase2 {
        folder_id: String,
    },
    EmitPhase2States,
    EmitStatus,
    Shutdown,
}

struct Phase2Tracker {
    active: HashMap<String, Option<Instant>>, // folder_id -> deadline (None = infinite)
}

impl Phase2Tracker {
    fn new() -> Self {
        Self {
            active: HashMap::new(),
        }
    }

    fn active_set(&self) -> HashSet<String> {
        self.active.keys().cloned().collect()
    }

    fn now_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    fn trigger_event(&mut self, folder: &BindFolder) -> Phase2StateEvent {
        let deadline = match folder.phase2_mode {
            Phase2Mode::Timer => {
                Some(Instant::now() + Duration::from_secs(folder.phase2_duration_sec.max(1)))
            }
            Phase2Mode::Infinite => None,
        };
        let remaining_sec = match folder.phase2_mode {
            Phase2Mode::Timer => Some(folder.phase2_duration_sec.max(1)),
            Phase2Mode::Infinite => None,
        };
        self.active.insert(folder.id.clone(), deadline);
        Phase2StateEvent {
            folder_id: folder.id.clone(),
            folder_name: folder.name.clone(),
            active: true,
            mode: folder.phase2_mode,
            remaining_sec,
            reason: "triggered".to_string(),
            timestamp_ms: Self::now_ms(),
        }
    }

    #[allow(dead_code)]
    fn trigger(&mut self, app: &AppHandle, folder: &BindFolder) {
        let ev = self.trigger_event(folder);
        let _ = app.emit("phase2_state", ev);
    }

    fn expire_due(&mut self, app: &AppHandle, folders: &[BindFolder]) -> bool {
        let now = Instant::now();
        let expired: Vec<String> = self
            .active
            .iter()
            .filter_map(|(id, dl)| match dl {
                Some(deadline) if now >= *deadline => Some(id.clone()),
                _ => None,
            })
            .collect();
        let changed = !expired.is_empty();
        for id in expired {
            self.active.remove(&id);
            let folder_name = folders
                .iter()
                .find(|f| f.id == id)
                .map(|f| f.name.clone())
                .unwrap_or_else(|| id.clone());
            let mode = folders
                .iter()
                .find(|f| f.id == id)
                .map(|f| f.phase2_mode)
                .unwrap_or(Phase2Mode::Timer);
            let _ = app.emit(
                "phase2_state",
                Phase2StateEvent {
                    folder_id: id,
                    folder_name,
                    active: false,
                    mode,
                    remaining_sec: Some(0),
                    reason: "expired".to_string(),
                    timestamp_ms: Self::now_ms(),
                },
            );
        }
        changed
    }

    fn reset(&mut self, app: &AppHandle, folders: &[BindFolder], target: Option<&str>) {
        let to_reset: Vec<String> = match target {
            Some(id) => {
                if self.active.contains_key(id) {
                    vec![id.to_string()]
                } else {
                    Vec::new()
                }
            }
            None => self.active.keys().cloned().collect(),
        };
        for id in to_reset {
            self.active.remove(&id);
            let folder_name = folders
                .iter()
                .find(|f| f.id == id)
                .map(|f| f.name.clone())
                .unwrap_or_else(|| id.clone());
            let mode = folders
                .iter()
                .find(|f| f.id == id)
                .map(|f| f.phase2_mode)
                .unwrap_or(Phase2Mode::Timer);
            let _ = app.emit(
                "phase2_state",
                Phase2StateEvent {
                    folder_id: id,
                    folder_name,
                    active: false,
                    mode,
                    remaining_sec: Some(0),
                    reason: "reset".to_string(),
                    timestamp_ms: Self::now_ms(),
                },
            );
        }
    }

    fn emit_all(&self, app: &AppHandle, folders: &[BindFolder]) {
        let now = Instant::now();
        for (id, dl) in &self.active {
            let folder = folders.iter().find(|f| f.id == *id);
            let folder_name = folder.map(|f| f.name.clone()).unwrap_or_else(|| id.clone());
            let mode = folder.map(|f| f.phase2_mode).unwrap_or(Phase2Mode::Timer);
            let remaining_sec = dl.map(|deadline| deadline.saturating_duration_since(now).as_secs());
            let _ = app.emit(
                "phase2_state",
                Phase2StateEvent {
                    folder_id: id.clone(),
                    folder_name,
                    active: true,
                    mode,
                    remaining_sec,
                    reason: "sync".to_string(),
                    timestamp_ms: Self::now_ms(),
                },
            );
        }
    }

    fn prune_missing(&mut self, folders: &[BindFolder]) {
        let existing: HashSet<&str> = folders.iter().map(|f| f.id.as_str()).collect();
        self.active.retain(|id, _| existing.contains(id.as_str()));
    }
}

fn enabled_folder_ids(folders: &[BindFolder]) -> HashSet<String> {
    folders
        .iter()
        .filter(|f| f.enabled)
        .map(|f| f.id.clone())
        .collect()
}

fn keep_base_folder_ids(folders: &[BindFolder]) -> HashSet<String> {
    folders
        .iter()
        .filter(|f| f.keep_base_binds_active)
        .map(|f| f.id.clone())
        .collect()
}

#[derive(Clone)]
pub struct SttController {
    cmd_tx: Sender<PipelineCommand>,
    listening: Arc<AtomicBool>,
    context: Arc<AtomicContext<RecognitionContext>>,
    next_gen: Arc<AtomicU64>,
    worker_handle: Arc<Mutex<Option<thread::JoinHandle<()>>>>,
}

impl SttController {
    #[allow(clippy::too_many_arguments)]
    pub fn spawn(
        app: AppHandle,
        app_data_dir: PathBuf,
        model_roots: Vec<PathBuf>,
        initial_settings: AppSettings,
        initial_folders: Vec<BindFolder>,
        initial_binds: Vec<BindEntry>,
        ui_visible: Arc<AtomicBool>,
        hold_key_down: Arc<AtomicBool>,
        discord_ptt_down: Arc<AtomicBool>,
        key_executor: KeyExecutor,
        on_listening_change: impl Fn(bool) + Send + 'static,
    ) -> Self {
        let (cmd_tx, cmd_rx) = bounded::<PipelineCommand>(32);
        let listening = Arc::new(AtomicBool::new(false));
        let listening_clone = Arc::clone(&listening);
        let initial_enabled = enabled_folder_ids(&initial_folders);
        let initial_keep_base = keep_base_folder_ids(&initial_folders);
        let context = Arc::new(AtomicContext::new(Arc::new(build_recognition_context(
            initial_settings.all_binds_disabled,
            &initial_enabled,
            &initial_keep_base,
            HashSet::new(),
            &initial_binds,
            1,
        ))));
        let next_gen = Arc::new(AtomicU64::new(2));
        let ctx_thread = Arc::clone(&context);
        let gen_thread = Arc::clone(&next_gen);

        let handle = thread::Builder::new()
            .name("voicebind-stt".to_string())
            .spawn(move || {
                run_pipeline_loop(
                    app,
                    app_data_dir,
                    model_roots,
                    initial_settings,
                    initial_folders,
                    initial_binds,
                    ui_visible,
                    hold_key_down,
                    discord_ptt_down,
                    ctx_thread,
                    gen_thread,
                    key_executor,
                    listening_clone,
                    cmd_rx,
                    on_listening_change,
                );
            })
            .expect("Failed to spawn dedicated VoiceBind STT thread");

        Self {
            cmd_tx,
            listening,
            context,
            next_gen,
            worker_handle: Arc::new(Mutex::new(Some(handle))),
        }
    }

    pub fn context_snapshot(&self) -> Arc<RecognitionContext> {
        self.context.load()
    }

    pub fn swap_context(
        &self,
        all_binds_disabled: bool,
        folders: &[BindFolder],
        binds: &[BindEntry],
    ) {
        let cur = self.context.load();
        let enabled = enabled_folder_ids(folders);
        let keep_base = keep_base_folder_ids(folders);
        let gen = self.next_gen.fetch_add(1, Ordering::Relaxed);
        let next = build_recognition_context(
            all_binds_disabled,
            &enabled,
            &keep_base,
            cur.phase2_active.clone(),
            binds,
            gen,
        );
        self.context.store(Arc::new(next));
    }

    pub fn is_listening(&self) -> bool {
        self.listening.load(Ordering::Relaxed)
    }

    pub fn set_listening(&self, active: bool) {
        let _ = self.cmd_tx.send(PipelineCommand::SetListening(active));
    }

    pub fn toggle_listening(&self) -> bool {
        let next = !self.is_listening();
        self.set_listening(next);
        next
    }

    pub fn update_config(
        &self,
        settings: AppSettings,
        folders: Vec<BindFolder>,
        binds: Vec<BindEntry>,
    ) {
        let _ = self.cmd_tx.send(PipelineCommand::UpdateConfig {
            settings,
            folders,
            binds,
        });
    }

    pub fn reload_engine(
        &self,
        settings: AppSettings,
        folders: Vec<BindFolder>,
        binds: Vec<BindEntry>,
    ) {
        let _ = self.cmd_tx.send(PipelineCommand::ReloadEngine {
            settings,
            folders,
            binds,
        });
    }

    pub fn reset_phase2(&self, folder_id: Option<String>) {
        let _ = self.cmd_tx.send(PipelineCommand::ResetPhase2 { folder_id });
    }

    pub fn toggle_phase2(&self, folder_id: String) {
        let _ = self.cmd_tx.send(PipelineCommand::TogglePhase2 { folder_id });
    }

    pub fn emit_phase2_states(&self) {
        let _ = self.cmd_tx.send(PipelineCommand::EmitPhase2States);
    }

    pub fn reload_sound_engine(&self, binds: Vec<BindEntry>) {
        let _ = self
            .cmd_tx
            .send(PipelineCommand::ReloadSoundEngine { binds });
    }

    pub fn set_sample_recorder(&self, recorder: Option<Sender<AudioChunk>>) {
        let _ = self.cmd_tx.send(PipelineCommand::SetSampleRecorder(recorder));
    }

    pub fn emit_status(&self) {
        let _ = self.cmd_tx.send(PipelineCommand::EmitStatus);
    }

    pub fn shutdown(&self) {
        let _ = self
            .cmd_tx
            .send_timeout(PipelineCommand::Shutdown, Duration::from_secs(2));
        if let Ok(mut slot) = self.worker_handle.lock() {
            if let Some(handle) = slot.take() {
                let _ = handle.join();
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn run_pipeline_loop(
    app: AppHandle,
    app_data_dir: PathBuf,
    model_roots: Vec<PathBuf>,
    mut settings: AppSettings,
    mut folders: Vec<BindFolder>,
    mut binds: Vec<BindEntry>,
    ui_visible: Arc<AtomicBool>,
    hold_key_down: Arc<AtomicBool>,
    discord_ptt_down: Arc<AtomicBool>,
    context: Arc<AtomicContext<RecognitionContext>>,
    next_gen: Arc<AtomicU64>,
    key_executor: KeyExecutor,
    listening_flag: Arc<AtomicBool>,
    cmd_rx: Receiver<PipelineCommand>,
    on_listening_change: impl Fn(bool) + Send + 'static,
) {
    crate::audio::elevate_current_thread_priority();
    let mut matcher = BindMatcher::new(&binds);
    let mut sound_engine = SoundTriggerEngine::new(&app_data_dir, &model_roots, &binds);
    let mut denoiser = CausalDenoiser::new(TARGET_SAMPLE_RATE);
    let mut denoised_buf = Vec::<f32>::with_capacity(FRAME_HOP_SAMPLES);
    let mut phase2 = Phase2Tracker::new();
    let mut enabled_folders = enabled_folder_ids(&folders);
    let mut keep_base_folders = keep_base_folder_ids(&folders);
    let mut sound_claimed_until: Option<Instant> = None;
    let mut speech_sound_suppress_until: Option<Instant> = None;
    let mut last_any_trigger_time: Option<Instant> = None;
    let mut last_level_emit_at: Option<Instant> = None;
    let mut last_diag_emit_at = Instant::now();
    let mut diag_frame_sum_us: u64 = 0;
    let mut diag_frame_count: u64 = 0;
    let mut last_tick_at = Instant::now();
    let mut sample_recorder: Option<Sender<AudioChunk>> = None;
    let mut active_capture: Option<(AudioCapture, AudioRingConsumer)> = None;
    let ptt_generation = Arc::new(AtomicU64::new(0));
    let mut prev_triggers_allowed = false;
    let mut ptt_flush_drain_until: Option<Instant> = None;

    let store_context = |all_disabled: bool,
                         en_folders: &HashSet<String>,
                         kb_folders: &HashSet<String>,
                         p2: &Phase2Tracker,
                         bs: &[BindEntry]| {
        let gen = next_gen.fetch_add(1, Ordering::Relaxed);
        let next = build_recognition_context(
            all_disabled,
            en_folders,
            kb_folders,
            p2.active_set(),
            bs,
            gen,
        );
        context.store(Arc::new(next));
    };

    let build_engine =
        |s: &AppSettings, b: &[BindEntry]| -> Result<Box<dyn SttEngine>, String> {
            match s.stt_mode {
                SttMode::Local => build_local_engine(&app_data_dir, &model_roots, s, b),
                SttMode::Deepgram => Ok(Box::new(DeepgramEngine::new(s, Arc::clone(&ptt_generation))?)),
                SttMode::Groq => Ok(Box::new(GroqOpenAiEngine::new(s, Arc::clone(&ptt_generation))?)),
            }
        };

    let (mut engine, mut engine_error): (Option<Box<dyn SttEngine>>, Option<String>) =
        if settings.recognition_priority.speech_enabled() && settings.stt_mode == SttMode::Local {
            match build_engine(&settings, &binds) {
                Ok(e) => (Some(e), None),
                Err(err) => (None, Some(err)),
            }
        } else {
            (None, None)
        };

    let mut is_listening = false;
    emit_status(
        &app,
        is_listening,
        &settings,
        engine.as_deref(),
        engine_error.as_deref(),
        None,
    );

    let mut shutting_down = false;
    let mut deferred_cmd: Option<PipelineCommand> = None;
    loop {
        // 1. Drain control commands without blocking the real-time audio loop.
        let mut pending_cmds = Vec::new();
        if let Some(cmd) = deferred_cmd.take() {
            pending_cmds.push(cmd);
        }
        while let Ok(cmd) = cmd_rx.try_recv() {
            pending_cmds.push(cmd);
        }
        if pending_cmds.is_empty() && !is_listening {
            match cmd_rx.recv_timeout(IDLE_POLL_TIMEOUT) {
                Ok(cmd) => pending_cmds.push(cmd),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }

        for cmd in pending_cmds {
            match cmd {
                PipelineCommand::EmitStatus => {
                    emit_status(
                        &app,
                        is_listening,
                        &settings,
                        engine.as_deref(),
                        engine_error.as_deref(),
                        active_capture.as_ref().map(|(c, _)| c.device_name.as_str()),
                    );
                }
                PipelineCommand::EmitPhase2States => {
                    phase2.expire_due(&app, &folders);
                    phase2.emit_all(&app, &folders);
                }
                PipelineCommand::ResetPhase2 { folder_id } => {
                    phase2.reset(&app, &folders, folder_id.as_deref());
                    store_context(
                        settings.all_binds_disabled,
                        &enabled_folders,
                        &keep_base_folders,
                        &phase2,
                        &binds,
                    );
                }
                PipelineCommand::TogglePhase2 { folder_id } => {
                    if phase2.active.contains_key(&folder_id) {
                        phase2.reset(&app, &folders, Some(&folder_id));
                    } else if let Some(folder) = folders.iter().find(|f| f.id == folder_id) {
                        let ev = phase2.trigger_event(folder);
                        let _ = app.emit("phase2_state", ev);
                    }
                    store_context(
                        settings.all_binds_disabled,
                        &enabled_folders,
                        &keep_base_folders,
                        &phase2,
                        &binds,
                    );
                }
                PipelineCommand::SetSampleRecorder(rec) => {
                    sample_recorder = rec;
                    sound_engine.reset_stream();
                    denoiser.reset();
                }
                PipelineCommand::Shutdown => {
                    key_executor.cancel_all();
                    drop(active_capture.take());
                    drop(engine.take());
                    shutting_down = true;
                    break;
                }
                PipelineCommand::SetListening(want_listen) => {
                    if want_listen == is_listening {
                        continue;
                    }
                    if want_listen {
                        let had_engine_error = engine_error.is_some();
                        engine_error = None;
                        if settings.recognition_priority.speech_enabled() {
                            if engine.is_none()
                                || settings.stt_mode == SttMode::Deepgram
                                || had_engine_error
                            {
                                match build_engine(&settings, &binds) {
                                    Ok(eng) => {
                                        engine = Some(eng);
                                        engine_error = None;
                                        matcher.clear_spans();
                                    }
                                    Err(err) => {
                                        engine = None;
                                        engine_error = Some(err);
                                    }
                                }
                            }
                        } else {
                            // `sound_only` mode: allow listening even without any speech model
                            engine = None;
                            engine_error = None;
                        }
                        if engine_error.is_none() {
                            let ui_en = settings.ui_language.as_deref() == Some("en");
                            match AudioCapture::start_ring(settings.input_device.as_deref(), ui_en) {
                                Ok(pair) => {
                                    active_capture = Some(pair);
                                    denoiser.reset();
                                    last_level_emit_at = None;
                                    is_listening = true;
                                    listening_flag.store(true, Ordering::Relaxed);
                                    on_listening_change(true);
                                }
                                Err(err) => {
                                    engine_error = Some(err);
                                    is_listening = false;
                                    listening_flag.store(false, Ordering::Relaxed);
                                    on_listening_change(false);
                                }
                            }
                        } else {
                            is_listening = false;
                            listening_flag.store(false, Ordering::Relaxed);
                            on_listening_change(false);
                        }
                    } else {
                        key_executor.cancel_all();
                        drop(active_capture.take());
                        if let Some(eng) = engine.as_mut() {
                            eng.reset_stream();
                        }
                        sound_engine.reset_stream();
                        denoiser.reset();
                        if settings.stt_mode == SttMode::Deepgram {
                            engine = None;
                        }
                        is_listening = false;
                        listening_flag.store(false, Ordering::Relaxed);
                        prev_triggers_allowed = false;
                        ptt_flush_drain_until = None;
                        on_listening_change(false);
                        if ui_visible.load(Ordering::Relaxed) {
                            let _ = app.emit(
                                "voice_level",
                                VoiceLevelEvent {
                                    rms: 0.0,
                                    threshold: settings.noise_gate_rms,
                                    above_gate: false,
                                    listening: false,
                                },
                            );
                        }
                    }
                    emit_status(
                        &app,
                        is_listening,
                        &settings,
                        engine.as_deref(),
                        engine_error.as_deref(),
                        active_capture.as_ref().map(|(c, _)| c.device_name.as_str()),
                    );
                }
                PipelineCommand::ReloadSoundEngine { binds: new_binds } => {
                    binds = new_binds;
                    sound_engine.reload(&app_data_dir, &model_roots, &binds);
                    store_context(
                        settings.all_binds_disabled,
                        &enabled_folders,
                        &keep_base_folders,
                        &phase2,
                        &binds,
                    );
                }
                PipelineCommand::ReloadEngine {
                    settings: new_settings,
                    folders: new_folders,
                    binds: new_binds,
                } => {
                    let device_changed = new_settings.input_device != settings.input_device;
                    let just_disabled_all =
                        !settings.all_binds_disabled && new_settings.all_binds_disabled;
                    settings = new_settings;
                    folders = new_folders;
                    enabled_folders = enabled_folder_ids(&folders);
                    keep_base_folders = keep_base_folder_ids(&folders);
                    phase2.prune_missing(&folders);
                    binds = new_binds;
                    matcher.update_binds(&binds);
                    sound_engine.reload(&app_data_dir, &model_roots, &binds);
                    store_context(
                        settings.all_binds_disabled,
                        &enabled_folders,
                        &keep_base_folders,
                        &phase2,
                        &binds,
                    );
                    if just_disabled_all {
                        key_executor.cancel_all();
                    }

                    if !settings.recognition_priority.speech_enabled() {
                        engine = None;
                        engine_error = None;
                        matcher.clear_spans();
                    } else if settings.stt_mode == SttMode::Local || is_listening {
                        match build_engine(&settings, &binds) {
                            Ok(eng) => {
                                engine = Some(eng);
                                engine_error = None;
                                matcher.clear_spans();
                            }
                            Err(err) => {
                                engine = None;
                                engine_error = Some(err);
                                matcher.clear_spans();
                                if is_listening {
                                    key_executor.cancel_all();
                                    drop(active_capture.take());
                                    is_listening = false;
                                    listening_flag.store(false, Ordering::Relaxed);
                                    on_listening_change(false);
                                }
                            }
                        }
                    }

                    if is_listening && device_changed && engine_error.is_none() {
                        drop(active_capture.take());
                        let ui_en = settings.ui_language.as_deref() == Some("en");
                        match AudioCapture::start_ring(settings.input_device.as_deref(), ui_en) {
                            Ok(pair) => {
                                active_capture = Some(pair);
                                denoiser.reset();
                            }
                            Err(err) => {
                                engine_error = Some(err);
                                is_listening = false;
                                listening_flag.store(false, Ordering::Relaxed);
                                on_listening_change(false);
                            }
                        }
                    }

                    emit_status(
                        &app,
                        is_listening,
                        &settings,
                        engine.as_deref(),
                        engine_error.as_deref(),
                        active_capture.as_ref().map(|(c, _)| c.device_name.as_str()),
                    );
                }
                PipelineCommand::UpdateConfig {
                    settings: new_settings,
                    folders: new_folders,
                    binds: new_binds,
                } => {
                    let mode_changed = new_settings.stt_mode != settings.stt_mode;
                    let priority_changed =
                        new_settings.recognition_priority != settings.recognition_priority;
                    let prev_speech_enabled = settings.recognition_priority.speech_enabled();
                    let local_engine_changed = new_settings.local_engine != settings.local_engine;
                    let prev_prec = settings.precision_for(settings.local_engine).to_string();
                    let next_prec = new_settings
                        .precision_for(new_settings.local_engine)
                        .to_string();
                    let precision_changed = prev_prec != next_prec;
                    let device_changed = new_settings.input_device != settings.input_device;
                    let lang_changed = new_settings.language != settings.language;
                    let ui_lang_changed = new_settings.ui_language != settings.ui_language;
                    let vad_silence_changed =
                        (new_settings.vad_min_silence_sec - settings.vad_min_silence_sec).abs()
                            > 1e-4;
                    let just_disabled_all =
                        !settings.all_binds_disabled && new_settings.all_binds_disabled;
                    let cloud_creds_changed = new_settings.deepgram_api_key
                        != settings.deepgram_api_key
                        || new_settings.deepgram_model != settings.deepgram_model
                        || new_settings.groq_api_key != settings.groq_api_key
                        || new_settings.groq_base_url != settings.groq_base_url
                        || new_settings.groq_model != settings.groq_model;

                    settings = new_settings;
                    folders = new_folders;
                    enabled_folders = enabled_folder_ids(&folders);
                    keep_base_folders = keep_base_folder_ids(&folders);
                    phase2.prune_missing(&folders);
                    binds = new_binds;
                    let speech_enabled = settings.recognition_priority.speech_enabled();
                    let sound_enabled = settings.recognition_priority.sound_enabled();
                    matcher.update_binds(&binds);
                    sound_engine.reload(&app_data_dir, &model_roots, &binds);
                    store_context(
                        settings.all_binds_disabled,
                        &enabled_folders,
                        &keep_base_folders,
                        &phase2,
                        &binds,
                    );
                    if just_disabled_all {
                        key_executor.cancel_all();
                    }
                    if !settings.noise_suppression_enabled {
                        denoiser.reset();
                    }
                    if !sound_enabled {
                        sound_engine.reset_stream();
                    }
                    if priority_changed {
                        sound_claimed_until = None;
                        speech_sound_suppress_until = None;
                    }

                    let lang_requires_reload = lang_changed
                        && (settings.stt_mode != SttMode::Local
                            || (!settings.local_engine.is_multilingual()
                                && !settings.local_engine.is_russian_only()));

                    let need_rebuild = speech_enabled
                        && (!prev_speech_enabled
                            || mode_changed
                            || local_engine_changed
                            || precision_changed
                            || lang_requires_reload
                            || cloud_creds_changed
                            || (vad_silence_changed
                                && settings.stt_mode == SttMode::Local
                                && settings.local_engine.needs_vad())
                            || (settings.stt_mode == SttMode::Local && engine.is_none()));

                    if !speech_enabled {
                        engine = None;
                        engine_error = None;
                        matcher.clear_spans();
                    } else if need_rebuild {
                        if settings.stt_mode == SttMode::Local || is_listening {
                            match build_engine(&settings, &binds) {
                                Ok(eng) => {
                                    engine = Some(eng);
                                    engine_error = None;
                                    matcher.clear_spans();
                                }
                                Err(err) => {
                                    engine = None;
                                    engine_error = Some(err);
                                    matcher.clear_spans();
                                    if is_listening {
                                        key_executor.cancel_all();
                                        drop(active_capture.take());
                                        is_listening = false;
                                        listening_flag.store(false, Ordering::Relaxed);
                                        on_listening_change(false);
                                    }
                                }
                            }
                        } else {
                            engine = None;
                            engine_error = None;
                            matcher.clear_spans();
                        }
                    } else if let Some(eng) = engine.as_mut() {
                        if ui_lang_changed
                            || settings.stt_mode == SttMode::Local
                            || settings.stt_mode == SttMode::Groq
                        {
                            if let Err(err) = eng.update_config(&settings, &binds) {
                                engine_error = Some(err);
                            }
                        }
                    }

                    if is_listening && device_changed && engine_error.is_none() {
                        drop(active_capture.take());
                        let ui_en = settings.ui_language.as_deref() == Some("en");
                        match AudioCapture::start_ring(settings.input_device.as_deref(), ui_en) {
                            Ok(pair) => {
                                active_capture = Some(pair);
                                denoiser.reset();
                            }
                            Err(err) => {
                                engine_error = Some(err);
                                is_listening = false;
                                listening_flag.store(false, Ordering::Relaxed);
                                on_listening_change(false);
                            }
                        }
                    }

                    emit_status(
                        &app,
                        is_listening,
                        &settings,
                        engine.as_deref(),
                        engine_error.as_deref(),
                        active_capture.as_ref().map(|(c, _)| c.device_name.as_str()),
                    );
                }
            }
        }

        if shutting_down {
            break;
        }

        // 2. Drain lock-free SPSC ring buffer directly in 10 ms causal frames (hot path strictly in Rust).
        let mut drained = 0usize;
        let mut pending_status_emit = false;
        let mut latest_level: Option<(f32, bool)> = None;
        let hold_active = settings.listen_mode == ListenMode::Always
            || hold_key_down.load(Ordering::Relaxed);
        let ptt_suppressed = settings.discord_ptt_suppression
            && discord_ptt_down.load(Ordering::Relaxed);
        let triggers_allowed = hold_active && !ptt_suppressed;
        if is_listening {
            if !prev_triggers_allowed && triggers_allowed {
                // PTT pressed (or Discord PTT released): start a fresh session generation and clear
                // any leftover capture/decoder buffers so stale audio never leaks into this press.
                let next_ptt_gen = ptt_generation.fetch_add(1, Ordering::AcqRel) + 1;
                eprintln!("[VoiceBind][ptt] Session started -> generation={next_ptt_gen}");
                ptt_flush_drain_until = None;
                if let Some(eng) = engine.as_mut() {
                    eng.reset_stream();
                }
                sound_engine.reset_stream();
                denoiser.reset();
                sound_claimed_until = None;
                speech_sound_suppress_until = None;
            } else if prev_triggers_allowed && !triggers_allowed {
                // PTT released (or Discord PTT pressed): flush the accumulated phrase tagged with
                // THIS session's generation (without bumping ptt_generation!), then clear capture buffers.
                let session_gen = ptt_generation.load(Ordering::Acquire);
                eprintln!("[VoiceBind][ptt] Session released -> flushing generation={session_gen}");
                if settings.recognition_priority.speech_enabled() {
                    if let Some(eng) = engine.as_mut() {
                        let ctx = context.load();
                        match eng.flush_utterance(session_gen) {
                            Ok(transcripts) if !transcripts.is_empty() => {
                                let (_, p2_chg) = handle_transcripts(
                                    &app,
                                    eng.as_mut(),
                                    &mut matcher,
                                    &mut last_any_trigger_time,
                                    &key_executor,
                                    &settings,
                                    &folders,
                                    &ctx,
                                    &mut phase2,
                                    &ui_visible,
                                    false,
                                    true,
                                    session_gen,
                                    transcripts,
                                );
                                if p2_chg {
                                    store_context(
                                        settings.all_binds_disabled,
                                        &enabled_folders,
                                        &keep_base_folders,
                                        &phase2,
                                        &binds,
                                    );
                                }
                            }
                            Err(err) => {
                                engine_error = Some(err);
                                pending_status_emit = true;
                            }
                            _ => {}
                        }
                    }
                    if settings.stt_mode != SttMode::Local {
                        ptt_flush_drain_until =
                            Some(Instant::now() + Duration::from_millis(CLOUD_RESPONSE_TTL_MS));
                    }
                }
                sound_engine.reset_stream();
                denoiser.reset();
                sound_claimed_until = None;
                speech_sound_suppress_until = None;
            }
            prev_triggers_allowed = triggers_allowed;
        }
        let current_ptt_gen = ptt_generation.load(Ordering::Acquire);

        if is_listening {
            let stream_err = active_capture
                .as_ref()
                .and_then(|(cap, _)| cap.take_stream_error());
            if let Some(err) = stream_err {
                key_executor.cancel_all();
                drop(active_capture.take());
                sound_engine.reset_stream();
                denoiser.reset();
                is_listening = false;
                listening_flag.store(false, Ordering::Relaxed);
                on_listening_change(false);
                engine_error = Some(err);
                pending_status_emit = true;
            } else if active_capture
                .as_ref()
                .map_or(false, |(cap, _)| cap.should_fallback_to_default_buffer())
            {
                drop(active_capture.take());
                let ui_en = settings.ui_language.as_deref() == Some("en");
                match AudioCapture::start_ring_with_buffer_mode(
                    settings.input_device.as_deref(),
                    ui_en,
                    true,
                ) {
                    Ok(pair) => {
                        active_capture = Some(pair);
                        denoiser.reset();
                    }
                    Err(err) => {
                        key_executor.cancel_all();
                        sound_engine.reset_stream();
                        denoiser.reset();
                        is_listening = false;
                        listening_flag.store(false, Ordering::Relaxed);
                        prev_triggers_allowed = false;
                        ptt_flush_drain_until = None;
                        on_listening_change(false);
                        engine_error = Some(err);
                        pending_status_emit = true;
                    }
                }
            }
        }

        if is_listening {
            if let Some((_, consumer)) = active_capture.as_mut() {
                drained = consumer.drain_frames(FRAME_HOP_SAMPLES, |raw_slice, raw_rms, captured_at| {
                    let frame_t0 = Instant::now();
                    // Load immutable RecognitionContext snapshot atomically (never resets audio buffer).
                    let ctx = context.load();

                    // Optional causal denoiser (disabled by default so clicks/whistles pass untouched).
                    let frame: &[f32] = if settings.noise_suppression_enabled {
                        denoiser.process_frame(raw_slice, &mut denoised_buf);
                        denoised_buf.as_slice()
                    } else {
                        raw_slice
                    };
                    let rms = if settings.noise_suppression_enabled {
                        crate::audio::compute_rms(frame)
                    } else {
                        raw_rms
                    };
                    let above_gate = rms >= settings.noise_gate_rms;

                    // If UI is recording a custom sound sample, tap raw live chunks and skip triggers.
                    if let Some(rec_tx) = sample_recorder.as_ref() {
                        match rec_tx.try_send(AudioChunk {
                            samples: raw_slice.to_vec(),
                            rms: raw_rms,
                            captured_at,
                        }) {
                            Err(crossbeam_channel::TrySendError::Disconnected(_)) => {
                                sample_recorder = None;
                            }
                            _ => {}
                        }
                    }
                    let sample_recording = sample_recorder.is_some();

                    let mode = settings.recognition_priority;
                    let speech_enabled = mode.speech_enabled();
                    let sound_enabled = mode.sound_enabled();
                    let sound_first = mode == RecognitionPriority::SoundFirst;
                    let sound_only = mode == RecognitionPriority::SoundOnly;
                    let mut sound_matched_now = false;
                    let mut phase2_changed = false;

                    // A. Sound-first / Sound-only: run causal OnlineDtw + KeywordGate on EVERY 10 ms frame!
                    // Keystrokes are enqueued into the FIFO thread BEFORE emitting UI events.
                    if (sound_first || sound_only) && !sample_recording && sound_engine.has_triggers()
                    {
                        let hits = sound_engine.process_streaming(
                            frame,
                            ctx.all_binds_disabled,
                            &ctx.enabled_folders,
                            &ctx.phase2_active,
                            &ctx.keep_base_folders,
                            &ctx.sound_thresholds,
                            triggers_allowed,
                            true,
                        );
                        if !hits.is_empty() {
                            let (accepted, p2_chg) = dispatch_sound_batch(
                                &app,
                                &key_executor,
                                &settings,
                                &folders,
                                &mut phase2,
                                &ui_visible,
                                hits,
                            );
                            if accepted {
                                sound_matched_now = true;
                            }
                            if p2_chg {
                                phase2_changed = true;
                            }
                            if sound_matched_now && speech_enabled {
                                sound_claimed_until = Some(
                                    Instant::now() + Duration::from_millis(SOUND_CLAIM_DEDUP_MS),
                                );
                                if let Some(eng) = engine.as_mut() {
                                    eng.reset_stream();
                                }
                            }
                        }
                    }

                    // B. Speech branch (completely bypassed in `sound_only` mode or while Hold/PTT gates it)
                    let mut speech_matched_now = false;
                    let sound_claim_active =
                        sound_claimed_until.map_or(false, |until| Instant::now() < until);
                    if speech_enabled && !sound_matched_now && triggers_allowed {
                        if let Some(eng) = engine.as_mut() {
                            match eng.process_chunk(frame, above_gate, captured_at) {
                                Ok(transcripts) => {
                                    if !sound_claim_active {
                                        let (matched, p2_chg) = handle_transcripts(
                                            &app,
                                            eng.as_mut(),
                                            &mut matcher,
                                            &mut last_any_trigger_time,
                                            &key_executor,
                                            &settings,
                                            &folders,
                                            &ctx,
                                            &mut phase2,
                                            &ui_visible,
                                            triggers_allowed,
                                            false,
                                            current_ptt_gen,
                                            transcripts,
                                        );
                                        speech_matched_now = matched;
                                        if p2_chg {
                                            phase2_changed = true;
                                        }
                                    }
                                }
                                Err(err) => {
                                    engine_error = Some(err);
                                    pending_status_emit = true;
                                }
                            }
                        }
                    }

                    if speech_matched_now {
                        speech_sound_suppress_until = Some(
                            Instant::now() + Duration::from_millis(SPEECH_CLAIM_SOUND_SUPPRESS_MS),
                        );
                    }

                    // C. Speech-first: still advance OnlineDtw on every 10 ms frame so combo word
                    // boundaries are never lost; suppress emission only while speech/PTT/Hold gates it.
                    if mode == RecognitionPriority::SpeechFirst
                        && sound_enabled
                        && !sample_recording
                        && sound_engine.has_triggers()
                    {
                        let speech_busy = engine
                            .as_deref()
                            .map_or(false, |e| e.is_speech_active());
                        let speech_suppressed = speech_sound_suppress_until
                            .map_or(false, |until| Instant::now() < until);
                        let allow_emit = triggers_allowed
                            && !speech_matched_now
                            && !speech_suppressed;
                        let allow_long_emit = !speech_busy;
                        let hits = sound_engine.process_streaming(
                            frame,
                            ctx.all_binds_disabled,
                            &ctx.enabled_folders,
                            &ctx.phase2_active,
                            &ctx.keep_base_folders,
                            &ctx.sound_thresholds,
                            allow_emit,
                            allow_long_emit,
                        );
                        if !hits.is_empty() {
                            let (any_accepted, p2_chg) = dispatch_sound_batch(
                                &app,
                                &key_executor,
                                &settings,
                                &folders,
                                &mut phase2,
                                &ui_visible,
                                hits,
                            );
                            if p2_chg {
                                phase2_changed = true;
                            }
                            if any_accepted {
                                sound_claimed_until = Some(
                                    Instant::now() + Duration::from_millis(SOUND_CLAIM_DEDUP_MS),
                                );
                            }
                        }
                    }

                    // Atomically swap RecognitionContext on Phase 2 transitions without clearing audio buffers.
                    if phase2_changed {
                        store_context(
                            settings.all_binds_disabled,
                            &enabled_folders,
                            &keep_base_folders,
                            &phase2,
                            &binds,
                        );
                    }

                    diag_frame_sum_us += frame_t0.elapsed().as_micros() as u64;
                    diag_frame_count += 1;
                    latest_level = Some((rms, above_gate));
                });
            }
        }

        // D. Emit `voice_level` strictly AFTER draining & dispatching all hot-path frames (25 FPS cap).
        if let Some((rms, above_gate)) = latest_level {
            if ui_visible.load(Ordering::Relaxed)
                && last_level_emit_at.map_or(true, |t| t.elapsed() >= VOICE_LEVEL_INTERVAL)
            {
                last_level_emit_at = Some(Instant::now());
                let _ = app.emit(
                    "voice_level",
                    VoiceLevelEvent {
                        rms,
                        threshold: settings.noise_gate_rms,
                        above_gate,
                        listening: is_listening,
                    },
                );
            }
        }

        if pending_status_emit {
            emit_status(
                &app,
                is_listening,
                &settings,
                engine.as_deref(),
                engine_error.as_deref(),
                active_capture.as_ref().map(|(c, _)| c.device_name.as_str()),
            );
        }

        // 3. Periodic Phase 2 expiration, cloud flush (25 ms), and latency diagnostics (500 ms).
        if last_tick_at.elapsed() >= IDLE_POLL_TIMEOUT {
            last_tick_at = Instant::now();
            if phase2.expire_due(&app, &folders) {
                store_context(
                    settings.all_binds_disabled,
                    &enabled_folders,
                    &keep_base_folders,
                    &phase2,
                    &binds,
                );
            }
            let cloud_flush_active = ptt_flush_drain_until
                .map_or(false, |dl| Instant::now() < dl);
            if !cloud_flush_active {
                ptt_flush_drain_until = None;
            }
            if is_listening
                && (triggers_allowed || cloud_flush_active)
                && settings.recognition_priority.speech_enabled()
                && settings.stt_mode != SttMode::Local
            {
                let sound_claim_active =
                    sound_claimed_until.map_or(false, |until| Instant::now() < until);
                if !sound_claim_active {
                    let ctx = context.load();
                    if let Some(eng) = engine.as_mut() {
                        match eng.process_chunk(&[], false, Instant::now()) {
                            Ok(transcripts) if !transcripts.is_empty() => {
                                let (matched, p2_chg) = handle_transcripts(
                                    &app,
                                    eng.as_mut(),
                                    &mut matcher,
                                    &mut last_any_trigger_time,
                                    &key_executor,
                                    &settings,
                                    &folders,
                                    &ctx,
                                    &mut phase2,
                                    &ui_visible,
                                    triggers_allowed,
                                    cloud_flush_active,
                                    current_ptt_gen,
                                    transcripts,
                                );
                                if p2_chg {
                                    store_context(
                                        settings.all_binds_disabled,
                                        &enabled_folders,
                                        &keep_base_folders,
                                        &phase2,
                                        &binds,
                                    );
                                }
                                if matched {
                                    speech_sound_suppress_until = Some(
                                        Instant::now()
                                            + Duration::from_millis(SPEECH_CLAIM_SOUND_SUPPRESS_MS),
                                    );
                                }
                            }
                            Err(err) => {
                                engine_error = Some(err);
                                emit_status(
                                    &app,
                                    is_listening,
                                    &settings,
                                    Some(eng.as_ref()),
                                    engine_error.as_deref(),
                                    active_capture.as_ref().map(|(c, _)| c.device_name.as_str()),
                                );
                            }
                            _ => {}
                        }
                    }
                }
            }
        }

        if last_diag_emit_at.elapsed() >= DIAGNOSTICS_INTERVAL {
            last_diag_emit_at = Instant::now();
            let avg_ms = if diag_frame_count > 0 {
                (diag_frame_sum_us as f32) / (diag_frame_count as f32) / 1000.0
            } else {
                0.0
            };
            diag_frame_sum_us = 0;
            diag_frame_count = 0;
            if ui_visible.load(Ordering::Relaxed) {
                let buf_ms = active_capture
                    .as_ref()
                    .map_or(0.0, |(_, c)| c.buffered_ms());
                let active_mode_label = if settings.recognition_priority == RecognitionPriority::SoundOnly {
                    "Instant (Online DTW)".to_string()
                } else if settings.stt_mode == SttMode::Local {
                    match settings.local_engine {
                        LocalEngineId::Kws => "Fast Words (KWS)".to_string(),
                        LocalEngineId::Tone => "T-one (RU Streaming · 8 kHz)".to_string(),
                        LocalEngineId::GigaamParakeet => "Accurate (GigaAM v2 / Parakeet)".to_string(),
                        LocalEngineId::GigaAmV4 => "GigaAM v4 (RU+EN)".to_string(),
                        LocalEngineId::Whisper => "Whisper Base".to_string(),
                    }
                } else {
                    engine.as_deref().map_or("Cloud", |e| e.name()).to_string()
                };
                let ctx = context.load();
                let (best_dtw_name, best_dtw_score) = sound_engine.take_window_best();
                let dtw_templates_loaded = sound_engine.trigger_count();
                let _ = app.emit(
                    "pipeline_diagnostics",
                    PipelineDiagnosticsEvent {
                        dsp_engine_ms: avg_ms,
                        buffer_ms: buf_ms,
                        queue_len: key_executor.queue_len(),
                        hold_active,
                        ptt_suppressed,
                        listening: is_listening,
                        active_mode_label,
                        context_generation: ctx.generation,
                        best_dtw_name,
                        best_dtw_score,
                        dtw_templates_loaded,
                    },
                );
            }
        }

        // 4. Event-driven wait when ring buffer is empty: wake immediately on cpal callback,
        // control command, stream error/stop, or 25 ms safety timeout (Phase 2 / cloud flush / diagnostics).
        if is_listening && drained == 0 {
            if let Some((_, consumer)) = active_capture.as_ref() {
                select! {
                    recv(consumer.wake_rx()) -> _ => {}
                    recv(cmd_rx) -> res => {
                        match res {
                            Ok(cmd) => deferred_cmd = Some(cmd),
                            Err(_) => {
                                key_executor.cancel_all();
                                drop(active_capture.take());
                                drop(engine.take());
                                break;
                            }
                        }
                    }
                    default(IDLE_POLL_TIMEOUT) => {}
                }
            } else if let Ok(cmd) = cmd_rx.recv_timeout(IDLE_POLL_TIMEOUT) {
                deferred_cmd = Some(cmd);
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn handle_transcripts(
    app: &AppHandle,
    eng: &mut dyn SttEngine,
    matcher: &mut BindMatcher,
    last_any_trigger_time: &mut Option<Instant>,
    key_executor: &KeyExecutor,
    settings: &AppSettings,
    folders: &[BindFolder],
    ctx: &RecognitionContext,
    phase2: &mut Phase2Tracker,
    ui_visible: &AtomicBool,
    triggers_allowed: bool,
    allow_post_release: bool,
    current_ptt_gen: u64,
    transcripts: Vec<SttTranscript>,
) -> (bool, bool) {
    let engine_name = eng.name();
    let visible = ui_visible.load(Ordering::Relaxed);
    let mut any_speech_matched = false;
    let mut phase2_changed = false;
    let mut deferred_partials: Vec<SpeechPartialEvent> = Vec::new();
    let mut deferred_key_events: Vec<KeyTriggeredEvent> = Vec::new();
    let mut deferred_phase2: Vec<Phase2StateEvent> = Vec::new();
    let mut deferred_latency_logs: Vec<(&'static str, String, u64, u64, u64)> = Vec::new();

    // Hot path first: match and enqueue ALL keypresses/macros before any IPC or stderr I/O.
    for tr in transcripts {
        if !triggers_allowed && !(allow_post_release && tr.ptt_gen == Some(current_ptt_gen)) {
            eprintln!(
                "[VoiceBind][ptt] Dropped transcript \"{}\" because PTT is inactive (tr_gen={:?}, cur_gen={current_ptt_gen})",
                tr.text, tr.ptt_gen
            );
            continue;
        }
        if let Some(tr_gen) = tr.ptt_gen {
            if tr_gen != current_ptt_gen {
                eprintln!(
                    "[VoiceBind][ptt] Dropped stale transcript \"{}\" (gen {tr_gen} != {current_ptt_gen})",
                    tr.text
                );
                continue;
            }
        }
        if let Some(sent_at) = tr.sent_at {
            let elapsed_ms = sent_at.elapsed().as_millis() as u64;
            if is_cloud_response_expired(elapsed_ms, CLOUD_RESPONSE_TTL_MS) {
                eprintln!(
                    "[VoiceBind][cloud] Dropped expired transcript \"{}\" before dispatch ({elapsed_ms} ms > {CLOUD_RESPONSE_TTL_MS} ms TTL)",
                    tr.text
                );
                continue;
            }
        }
        let has_text = !tr.text.trim().is_empty();
        if has_text && visible {
            deferred_partials.push(SpeechPartialEvent {
                text: tr.text.clone(),
                is_final: tr.is_final,
                engine: engine_name.to_string(),
                latency_ms: tr.latency_ms,
                utterance_ms: tr.utterance_ms,
            });
        }
        if has_text {
            if let (Some(wait_ms), Some(infer_ms)) = (tr.wait_ms, tr.infer_ms) {
                deferred_latency_logs.push((
                    engine_name,
                    tr.text.clone(),
                    wait_ms,
                    infer_ms,
                    tr.latency_ms,
                ));
            }
        }

        if has_text && !ctx.all_binds_disabled {
            let (outcomes, max_end_word) = matcher.match_all_text_with_span_and_end(
                &tr.text,
                settings,
                &ctx.enabled_folders,
                &ctx.phase2_active,
                &ctx.keep_base_folders,
                tr.span,
            );
            if !outcomes.is_empty() {
                any_speech_matched = true;
                if max_end_word > 0 {
                    eng.advance_consumed_words(max_end_word);
                }
                // Evaluate global speech guard ONCE per transcript so multiple distinct commands
                // in the same phrase (e.g. «прыжок перезарядка») never block one another.
                let speech_guard_ms = settings.cooldown_ms.min(GLOBAL_SPEECH_GUARD_MS);
                let within_global = should_apply_global_speech_guard(&tr)
                    && speech_guard_ms > 0
                    && last_any_trigger_time
                        .map_or(false, |t| t.elapsed() < Duration::from_millis(speech_guard_ms));
                let mut accepted_in_transcript = false;

                for outcome in outcomes {
                    let (matched, is_dup_by_cd) = match outcome {
                        MatchOutcome::Accepted(m) => (m, false),
                        MatchOutcome::Duplicate(m) => (m, true),
                    };
                    let is_duplicate = is_dup_by_cd || within_global;
                    let event_key = if is_duplicate {
                        match matched.action_type {
                            ActionType::Key => matched.key.clone(),
                            ActionType::Macro => {
                                format_macro_label(matched.macro_steps.as_deref().unwrap_or(&[]))
                            }
                            ActionType::Launch => {
                                format_launch_label(matched.launch_target.as_deref().unwrap_or(""))
                            }
                        }
                    } else {
                        accepted_in_transcript = true;
                        let key_label = match matched.action_type {
                            ActionType::Key => {
                                let hold_ms =
                                    matched.hold_duration_ms.unwrap_or(settings.key_hold_ms);
                                let _ = key_executor.trigger(&matched.key, hold_ms);
                                matched.key.clone()
                            }
                            ActionType::Macro => {
                                let steps = matched.macro_steps.clone().unwrap_or_default();
                                let label = format_macro_label(&steps);
                                let _ = key_executor.trigger_macro(steps);
                                label
                            }
                            ActionType::Launch => {
                                let target = matched.launch_target.clone().unwrap_or_default();
                                let label = format_launch_label(&target);
                                launch_target_async(target);
                                label
                            }
                        };
                        if matched.triggers_phase2 {
                            if let Some(folder) = folders.iter().find(|f| f.id == matched.folder_id)
                            {
                                deferred_phase2.push(phase2.trigger_event(folder));
                                phase2_changed = true;
                            }
                        }
                        key_label
                    };
                    if visible {
                        let ts = SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .map(|d| d.as_millis() as u64)
                            .unwrap_or(0);
                        deferred_key_events.push(KeyTriggeredEvent {
                            bind_id: matched.bind_id,
                            trigger_kind: TriggerType::Speech,
                            action_type: matched.action_type,
                            launch_target: matched.launch_target,
                            phrase: matched.phrase,
                            matched_text: tr.text.clone(),
                            key: event_key,
                            score: matched.score,
                            latency_ms: tr.latency_ms,
                            utterance_ms: tr.utterance_ms,
                            engine: engine_name.to_string(),
                            status: if is_duplicate { "DUPLICATE" } else { "ACCEPTED" },
                            timestamp_ms: ts,
                        });
                    }
                }

                if accepted_in_transcript {
                    *last_any_trigger_time = Some(Instant::now());
                }
                if tr.should_reset_on_match {
                    eng.reset_stream();
                }
            }
        }
    }

    // Defer all IPC emissions strictly until after keystrokes/macros are enqueued.
    for ev in deferred_phase2 {
        let _ = app.emit("phase2_state", ev);
    }
    for ev in deferred_partials {
        let _ = app.emit("speech_partial", ev);
    }
    for ev in deferred_key_events {
        let _ = app.emit("key_triggered", ev);
    }
    for (eng_lbl, text, wait_ms, infer_ms, total_ms) in deferred_latency_logs {
        eprintln!(
            "[VoiceBind][latency] {eng_lbl} \"{text}\" wait={wait_ms}ms infer={infer_ms}ms total={total_ms}ms"
        );
    }

    (any_speech_matched, phase2_changed)
}

#[allow(clippy::too_many_arguments)]
fn dispatch_sound_batch(
    app: &AppHandle,
    key_executor: &KeyExecutor,
    settings: &AppSettings,
    folders: &[BindFolder],
    phase2: &mut Phase2Tracker,
    ui_visible: &AtomicBool,
    hits: Vec<crate::sound_trigger::SoundMatch>,
) -> (bool, bool) {
    let visible = ui_visible.load(Ordering::Relaxed);
    let mut any_accepted = false;
    let mut phase2_changed = false;
    let mut deferred_phase2: Vec<Phase2StateEvent> = Vec::new();
    let mut deferred_key_events: Vec<KeyTriggeredEvent> = Vec::new();

    for sm in hits {
        let is_accepted = sm.status == "ACCEPTED";
        if is_accepted {
            any_accepted = true;
        }
        let event_key = if is_accepted {
            let label = match sm.action_type {
                ActionType::Key => {
                    let hold_ms = sm.hold_duration_ms.unwrap_or(settings.key_hold_ms);
                    let _ = key_executor.trigger(&sm.key, hold_ms);
                    sm.key.clone()
                }
                ActionType::Macro => {
                    let steps = sm.macro_steps.clone().unwrap_or_default();
                    let label = format_macro_label(&steps);
                    let _ = key_executor.trigger_macro(steps);
                    label
                }
                ActionType::Launch => {
                    let target = sm.launch_target.clone().unwrap_or_default();
                    let label = format_launch_label(&target);
                    launch_target_async(target);
                    label
                }
            };
            if sm.triggers_phase2 {
                if let Some(folder) = folders.iter().find(|f| f.id == sm.folder_id) {
                    deferred_phase2.push(phase2.trigger_event(folder));
                    phase2_changed = true;
                }
            }
            label
        } else {
            match sm.action_type {
                ActionType::Key => sm.key.clone(),
                ActionType::Macro => format_macro_label(sm.macro_steps.as_deref().unwrap_or(&[])),
                ActionType::Launch => format_launch_label(sm.launch_target.as_deref().unwrap_or("")),
            }
        };
        if visible {
            let ts = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            deferred_key_events.push(KeyTriggeredEvent {
                bind_id: sm.bind_id,
                trigger_kind: TriggerType::Sound,
                action_type: sm.action_type,
                launch_target: sm.launch_target,
                phrase: sm.name,
                matched_text: sm.matched_label,
                key: event_key,
                score: sm.score,
                latency_ms: sm.latency_ms,
                utterance_ms: Some(sm.utterance_ms),
                engine: sm.engine_label.to_string(),
                status: sm.status,
                timestamp_ms: ts,
            });
        }
    }

    for ev in deferred_phase2 {
        let _ = app.emit("phase2_state", ev);
    }
    for ev in deferred_key_events {
        let _ = app.emit("key_triggered", ev);
    }

    (any_accepted, phase2_changed)
}

fn default_local_engine_label(engine: LocalEngineId, lang: Language) -> &'static str {
    match engine {
        LocalEngineId::Kws => "Sherpa KWS",
        LocalEngineId::Tone => "T-one RU",
        LocalEngineId::GigaamParakeet => match lang {
            Language::Ru => "GigaAM v2",
            Language::En => "Parakeet TDT",
        },
        LocalEngineId::GigaAmV4 => "GigaAM v4",
        LocalEngineId::Whisper => "Whisper Base",
    }
}

fn emit_status(
    app: &AppHandle,
    listening: bool,
    settings: &AppSettings,
    engine: Option<&dyn SttEngine>,
    error: Option<&str>,
    device_name: Option<&str>,
) {
    let engine_label = if settings.recognition_priority == RecognitionPriority::SoundOnly {
        if settings.ui_language.as_deref() == Some("en") {
            "Sounds Only (DSP)".to_string()
        } else {
            "Только звуки (DSP)".to_string()
        }
    } else {
        engine
            .map(|e| e.name().to_string())
            .unwrap_or_else(|| match settings.stt_mode {
                SttMode::Local => default_local_engine_label(settings.local_engine, settings.language).to_string(),
                SttMode::Deepgram => "Deepgram Live".to_string(),
                SttMode::Groq => "Groq API".to_string(),
            })
    };
    let _ = app.emit(
        "engine_status",
        EngineStatusEvent {
            listening,
            mode: settings.stt_mode,
            language: settings.language,
            local_engine: settings.local_engine,
            engine_label,
            ready: error.is_none(),
            error: error.map(|s| s.to_string()),
            device_name: device_name.map(|s| s.to_string()),
        },
    );
}

// ============================================================================
// Local Engine Dispatcher
// ============================================================================

fn build_local_engine(
    app_data_dir: &Path,
    model_roots: &[PathBuf],
    settings: &AppSettings,
    binds: &[BindEntry],
) -> Result<Box<dyn SttEngine>, String> {
    match settings.local_engine {
        LocalEngineId::Kws => Ok(Box::new(LocalKwsEngine::new(
            app_data_dir,
            model_roots,
            settings,
            binds,
        )?)),
        LocalEngineId::Tone => Ok(Box::new(LocalToneEngine::new(
            app_data_dir,
            model_roots,
            settings,
        )?)),
        LocalEngineId::GigaamParakeet | LocalEngineId::GigaAmV4 | LocalEngineId::Whisper => {
            Ok(Box::new(LocalVadOfflineEngine::new(
                app_data_dir,
                model_roots,
                settings,
                binds,
            )?))
        }
    }
}

fn missing_model_msg(ui_en: bool, title: &str, lang: &str, precision: &str) -> String {
    if ui_en {
        format!("{title} model ({lang}, {}) is not downloaded. Download it in Settings.", precision.to_uppercase())
    } else {
        format!("Модель {title} ({lang}, {}) не скачана. Загрузите её в Настройках.", precision.to_uppercase())
    }
}

// ============================================================================
// 1. Keyword Spotter Engine (KWS + Auto-generated keywords.txt)
// ============================================================================

pub(crate) fn select_kws_silence_flush_ms(keywords_buf: &str) -> u64 {
    let has_multiword = keywords_buf.lines().any(|line| {
        if let Some(tag_pos) = line.rfind('@') {
            return line[tag_pos + 1..].trim().contains('_');
        }
        false
    });
    if has_multiword {
        KWS_MULTIWORD_SILENCE_FLUSH_MS
    } else {
        KWS_SILENCE_FLUSH_MS
    }
}

#[inline]
pub(crate) fn should_apply_global_speech_guard(tr: &SttTranscript) -> bool {
    tr.span.is_none() && !tr.disable_global_guard
}

struct LocalKwsEngine {
    files: ResolvedTransducerFiles,
    vocab: TokenVocabulary,
    spotter: Option<(KeywordSpotter, OnlineStream)>,
    language: Language,
    keywords_score: f32,
    keywords_buf: String,
    silence_flush_ms: u64,
    silence_flush_samples: usize,
    pre_roll: VecDeque<Vec<f32>>,
    hangover_chunks: usize,
    speech_started_at: Option<Instant>,
    has_active_speech: bool,
    silence_samples: usize,
    flushed: bool,
    last_active_at: Option<Instant>,
    last_active_end_sample: u64,
    total_samples_fed: u64,
    span_start_sample: u64,
}

impl LocalKwsEngine {
    fn new(
        app_data_dir: &Path,
        model_roots: &[PathBuf],
        settings: &AppSettings,
        binds: &[BindEntry],
    ) -> Result<Self, String> {
        let ui_en = settings.ui_language.as_deref() == Some("en");
        let lang_str = settings.language.as_str();
        let prec = settings.precision_for(LocalEngineId::Kws);

        let files = resolve_transducer_files(
            app_data_dir,
            model_roots,
            LocalEngineId::Kws,
            lang_str,
            prec,
        )
        .ok_or_else(|| missing_model_msg(ui_en, "KWS", &lang_str.to_uppercase(), prec))?;

        let vocab = TokenVocabulary::load(&files.tokens)?;
        let keywords_buf = build_kws_keywords_buf(&vocab, settings.language, binds, settings.hotwords_score);
        let silence_flush_ms = select_kws_silence_flush_ms(&keywords_buf);
        let silence_flush_samples =
            (TARGET_SAMPLE_RATE as usize * silence_flush_ms as usize) / 1000;
        eprintln!(
            "[VoiceBind][kws] Silence flush threshold: {silence_flush_ms} ms ({silence_flush_samples} samples)"
        );

        let spotter = if keywords_buf.trim().is_empty() {
            None
        } else {
            let ks = Self::create_spotter(&files, &keywords_buf, settings.hotwords_score, ui_en)?;
            let stream = ks.create_stream();
            Some((ks, stream))
        };

        Ok(Self {
            files,
            vocab,
            spotter,
            language: settings.language,
            keywords_score: settings.hotwords_score,
            keywords_buf,
            silence_flush_ms,
            silence_flush_samples,
            pre_roll: VecDeque::with_capacity(2),
            hangover_chunks: 0,
            speech_started_at: None,
            has_active_speech: false,
            silence_samples: 0,
            flushed: false,
            last_active_at: None,
            last_active_end_sample: 0,
            total_samples_fed: 0,
            span_start_sample: 0,
        })
    }

    fn create_spotter(
        files: &ResolvedTransducerFiles,
        keywords_buf: &str,
        keywords_score: f32,
        ui_en: bool,
    ) -> Result<KeywordSpotter, String> {
        let mut cfg = KeywordSpotterConfig::default();
        cfg.feat_config.sample_rate = 16000;
        cfg.feat_config.feature_dim = 80;
        cfg.model_config.transducer = OnlineTransducerModelConfig {
            encoder: Some(files.encoder.to_string_lossy().to_string()),
            decoder: Some(files.decoder.to_string_lossy().to_string()),
            joiner: Some(files.joiner.to_string_lossy().to_string()),
        };
        cfg.model_config.tokens = Some(files.tokens.to_string_lossy().to_string());
        cfg.model_config.num_threads = 1;
        cfg.model_config.provider = Some("cpu".to_string());
        cfg.max_active_paths = 4;
        // Minimum trailing blanks so Fast Words emits immediately on the final phoneme without silence waits.
        cfg.num_trailing_blanks = 0;
        cfg.keywords_score = keywords_score.max(0.5);
        cfg.keywords_threshold = 0.25;
        cfg.keywords_buf = Some(keywords_buf.to_string());

        KeywordSpotter::create(&cfg).ok_or_else(|| {
            if ui_en {
                "Failed to initialize Sherpa-ONNX Keyword Spotter".to_string()
            } else {
                "Не удалось инициализировать Sherpa-ONNX KWS".to_string()
            }
        })
    }
}

impl SttEngine for LocalKwsEngine {
    fn name(&self) -> &'static str {
        "Sherpa KWS"
    }

    fn process_chunk(
        &mut self,
        samples_16k: &[f32],
        above_gate: bool,
        captured_at: Instant,
    ) -> Result<Vec<SttTranscript>, String> {
        if samples_16k.is_empty() {
            return Ok(Vec::new());
        }

        // Stream continuously into KWS without silence gating so back-to-back word combos
        // never lose soft word onsets or wait for pauses between words.
        let chunk_start = self.total_samples_fed;
        self.total_samples_fed = self.total_samples_fed.saturating_add(samples_16k.len() as u64);
        if above_gate {
            if !self.has_active_speech {
                self.speech_started_at = Some(captured_at);
                self.span_start_sample = chunk_start;
            }
            self.has_active_speech = true;
            self.silence_samples = 0;
            self.flushed = false;
            self.last_active_at = Some(captured_at);
            self.last_active_end_sample = self.total_samples_fed;
        } else if self.has_active_speech && !self.flushed {
            self.silence_samples = self.silence_samples.saturating_add(samples_16k.len());
        }

        if let Some((spotter, stream)) = self.spotter.as_ref() {
            let t0 = Instant::now();
            stream.accept_waveform(16000, samples_16k);
            while spotter.is_ready(stream) {
                spotter.decode(stream);
            }

            if let Some(res) = spotter.get_result(stream) {
                let clean = clean_kws_keyword(&res.keyword);
                if !clean.is_empty() {
                    let infer_ms = t0.elapsed().as_millis() as u64;
                    let wait_ms = self
                        .last_active_at
                        .map(|t| t0.saturating_duration_since(t).as_millis() as u64)
                        .unwrap_or(0);
                    let total_ms = self
                        .last_active_at
                        .map(|t| t.elapsed().as_millis() as u64)
                        .unwrap_or(infer_ms);
                    let utterance_ms = self
                        .speech_started_at
                        .map(|t| t.elapsed().as_millis() as u64);
                    let end_sample = self.total_samples_fed;
                    let start_sample = self.span_start_sample.min(end_sample.saturating_sub(1));
                    // Reset only the KWS beam hypothesis (NOT the shared audio ring buffer).
                    spotter.reset(stream);
                    self.speech_started_at = None;
                    self.has_active_speech = false;
                    self.silence_samples = 0;
                    self.flushed = false;
                    self.last_active_at = None;
                    self.hangover_chunks = 0;
                    self.pre_roll.clear();
                    self.span_start_sample = end_sample;
                    self.last_active_end_sample = end_sample;
                    return Ok(vec![SttTranscript {
                        text: clean,
                        is_final: true,
                        latency_ms: total_ms,
                        utterance_ms,
                        should_reset_on_match: false,
                        span: Some((start_sample, end_sample)),
                        ptt_gen: None,
                        sent_at: None,
                        wait_ms: Some(wait_ms),
                        infer_ms: Some(infer_ms),
                        disable_global_guard: false,
                    }]);
                }
            }

            // One-shot silence flush: adaptive threshold (120 ms single-word / 230 ms multi-word).
            if self.has_active_speech
                && !self.flushed
                && self.silence_samples >= self.silence_flush_samples
            {
                let t_flush = Instant::now();
                let last_active = self.last_active_at.take();
                let started_at = self.speech_started_at.take();
                let start_sample = self.span_start_sample;
                let end_sample = self
                    .last_active_end_sample
                    .max(start_sample.saturating_add(1))
                    .min(self.total_samples_fed);

                stream.accept_waveform(16000, &KWS_TAIL_ZEROS);
                while spotter.is_ready(stream) {
                    spotter.decode(stream);
                }
                let flushed_text = spotter
                    .get_result(stream)
                    .map(|r| clean_kws_keyword(&r.keyword))
                    .unwrap_or_default();

                spotter.reset(stream);
                self.has_active_speech = false;
                self.silence_samples = 0;
                self.flushed = true;
                self.hangover_chunks = 0;
                self.pre_roll.clear();
                self.span_start_sample = self.total_samples_fed;
                self.last_active_end_sample = self.total_samples_fed;

                if !flushed_text.is_empty() {
                    let infer_ms = t_flush.elapsed().as_millis() as u64;
                    let wait_ms = last_active
                        .map(|t| t_flush.saturating_duration_since(t).as_millis() as u64)
                        .unwrap_or(0);
                    let total_ms = last_active
                        .map(|t| t.elapsed().as_millis() as u64)
                        .unwrap_or(infer_ms);
                    let utterance_ms = started_at.map(|t| t.elapsed().as_millis() as u64);
                    return Ok(vec![SttTranscript {
                        text: flushed_text,
                        is_final: true,
                        latency_ms: total_ms,
                        utterance_ms,
                        should_reset_on_match: false,
                        span: Some((start_sample, end_sample)),
                        ptt_gen: None,
                        sent_at: None,
                        wait_ms: Some(wait_ms),
                        infer_ms: Some(infer_ms),
                        disable_global_guard: false,
                    }]);
                }
            }
        } else if self.has_active_speech
            && !self.flushed
            && self.silence_samples >= self.silence_flush_samples
        {
            self.has_active_speech = false;
            self.silence_samples = 0;
            self.flushed = true;
            self.last_active_at = None;
            self.speech_started_at = None;
        }

        Ok(Vec::new())
    }

    fn reset_stream(&mut self) {
        if let Some((spotter, stream)) = self.spotter.as_ref() {
            spotter.reset(stream);
        }
        self.speech_started_at = None;
        self.has_active_speech = false;
        self.silence_samples = 0;
        self.flushed = false;
        self.last_active_at = None;
        self.last_active_end_sample = self.total_samples_fed;
        self.hangover_chunks = 0;
        self.pre_roll.clear();
    }

    fn update_config(&mut self, settings: &AppSettings, binds: &[BindEntry]) -> Result<(), String> {
        let next_buf = build_kws_keywords_buf(&self.vocab, self.language, binds, settings.hotwords_score);
        let changed = next_buf != self.keywords_buf
            || (settings.hotwords_score - self.keywords_score).abs() > 0.01;
        if !changed {
            return Ok(());
        }
        let ui_en = settings.ui_language.as_deref() == Some("en");
        let next_flush_ms = select_kws_silence_flush_ms(&next_buf);
        let next_flush_samples = (TARGET_SAMPLE_RATE as usize * next_flush_ms as usize) / 1000;
        if next_flush_ms != self.silence_flush_ms {
            eprintln!(
                "[VoiceBind][kws] Silence flush threshold updated: {next_flush_ms} ms ({next_flush_samples} samples)"
            );
        }
        self.keywords_buf = next_buf;
        self.keywords_score = settings.hotwords_score;
        self.silence_flush_ms = next_flush_ms;
        self.silence_flush_samples = next_flush_samples;
        self.spotter = if self.keywords_buf.trim().is_empty() {
            None
        } else {
            let ks = Self::create_spotter(
                &self.files,
                &self.keywords_buf,
                self.keywords_score,
                ui_en,
            )?;
            let stream = ks.create_stream();
            Some((ks, stream))
        };
        self.speech_started_at = None;
        self.has_active_speech = false;
        self.silence_samples = 0;
        self.flushed = false;
        self.last_active_at = None;
        self.last_active_end_sample = self.total_samples_fed;
        self.hangover_chunks = 0;
        Ok(())
    }

    fn flush_utterance(&mut self, session_gen: u64) -> Result<Vec<SttTranscript>, String> {
        if !self.has_active_speech {
            self.reset_stream();
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        if let Some((spotter, stream)) = self.spotter.as_ref() {
            let t_flush = Instant::now();
            let last_active = self.last_active_at;
            let started_at = self.speech_started_at;
            let start_sample = self.span_start_sample;
            let end_sample = self
                .last_active_end_sample
                .max(start_sample.saturating_add(1))
                .min(self.total_samples_fed);
            stream.accept_waveform(16000, &KWS_TAIL_ZEROS);
            while spotter.is_ready(stream) {
                spotter.decode(stream);
            }
            let flushed_text = spotter
                .get_result(stream)
                .map(|r| clean_kws_keyword(&r.keyword))
                .unwrap_or_default();
            if !flushed_text.is_empty() {
                let infer_ms = t_flush.elapsed().as_millis() as u64;
                let wait_ms = last_active
                    .map(|t| t_flush.saturating_duration_since(t).as_millis() as u64)
                    .unwrap_or(0);
                let total_ms = last_active
                    .map(|t| t.elapsed().as_millis() as u64)
                    .unwrap_or(infer_ms);
                let utterance_ms = started_at.map(|t| t.elapsed().as_millis() as u64);
                out.push(SttTranscript {
                    text: flushed_text,
                    is_final: true,
                    latency_ms: total_ms,
                    utterance_ms,
                    should_reset_on_match: false,
                    span: Some((start_sample, end_sample)),
                    ptt_gen: Some(session_gen),
                    sent_at: None,
                    wait_ms: Some(wait_ms),
                    infer_ms: Some(infer_ms),
                    disable_global_guard: false,
                });
            }
        }
        self.reset_stream();
        self.span_start_sample = self.total_samples_fed;
        self.last_active_end_sample = self.total_samples_fed;
        Ok(out)
    }
}

fn build_kws_keywords_buf(
    vocab: &TokenVocabulary,
    lang: Language,
    binds: &[BindEntry],
    score: f32,
) -> String {
    let mut lines = Vec::new();
    let mut seen = HashSet::new();
    let clamped_score = score.clamp(0.5, 10.0);

    for bind in binds {
        if !bind.enabled
            || bind.trigger_type != TriggerType::Speech
            || !bind.language.matches(lang)
        {
            continue;
        }
        let all_phrases = bind
            .phrases
            .iter()
            .chain(bind.phase2_phrases.as_deref().unwrap_or(&[]).iter());
        for phrase in all_phrases {
            let Some(tokenized) = vocab.tokenize_phrase(phrase) else {
                eprintln!(
                    "[VoiceBind][kws] Skipping phrase {phrase:?} for {:?}: cannot segment with model tokens.txt",
                    lang
                );
                continue;
            };

            let all_tokens_valid = tokenized
                .split_whitespace()
                .all(|tok| vocab.is_valid_token(tok));
            if !all_tokens_valid {
                eprintln!(
                    "[VoiceBind][kws] Skipping phrase {phrase:?} for {:?}: contains invalid tokens",
                    lang
                );
                continue;
            }

            if seen.insert(tokenized.clone()) {
                let display = normalize_text(phrase)
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join("_");
                if display.is_empty() {
                    lines.push(tokenized);
                } else {
                    lines.push(format!("{tokenized} :{clamped_score:.2} #0.25 @{display}"));
                }
            }
        }
    }
    lines.join("\n")
}

fn clean_kws_keyword(raw: &str) -> String {
    raw.trim()
        .trim_start_matches('@')
        .replace('\u{2581}', " ")
        .replace('_', " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

// ============================================================================
// 1b. Streaming T-one CTC Engine (Russian, 8 kHz, ~300 ms blocks)
// ============================================================================

struct LocalToneEngine {
    recognizer: OnlineRecognizer,
    stream: OnlineStream,
    resampler: LinearResampler,
    speech_started_at: Option<Instant>,
    has_active_speech: bool,
    silence_samples: usize,
    flushed: bool,
    last_active_at: Option<Instant>,
    last_raw_text: String,
    last_emitted_suffix: String,
    consumed_word_prefix: usize,
}

impl LocalToneEngine {
    fn new(
        app_data_dir: &Path,
        model_roots: &[PathBuf],
        settings: &AppSettings,
    ) -> Result<Self, String> {
        let ui_en = settings.ui_language.as_deref() == Some("en");
        let files = resolve_tone_files(app_data_dir, model_roots)
            .ok_or_else(|| missing_model_msg(ui_en, "T-one", "RU", "fp32"))?;

        let recognizer = Self::create_recognizer(&files, ui_en)?;
        let resampler = LinearResampler::create(TARGET_SAMPLE_RATE as i32, TONE_SAMPLE_RATE)
            .ok_or_else(|| {
                if ui_en {
                    "Failed to create 16 kHz -> 8 kHz resampler for T-one".to_string()
                } else {
                    "Не удалось создать ресемплер 16 кГц -> 8 кГц для T-one".to_string()
                }
            })?;
        let stream = recognizer.create_stream();

        Ok(Self {
            recognizer,
            stream,
            resampler,
            speech_started_at: None,
            has_active_speech: false,
            silence_samples: 0,
            flushed: false,
            last_active_at: None,
            last_raw_text: String::new(),
            last_emitted_suffix: String::new(),
            consumed_word_prefix: 0,
        })
    }

    fn create_recognizer(
        files: &ResolvedSingleModelFiles,
        ui_en: bool,
    ) -> Result<OnlineRecognizer, String> {
        let mut cfg = OnlineRecognizerConfig::default();
        cfg.feat_config.sample_rate = TONE_SAMPLE_RATE;
        cfg.model_config.t_one_ctc = OnlineToneCtcModelConfig {
            model: Some(files.model.to_string_lossy().to_string()),
        };
        cfg.model_config.tokens = Some(files.tokens.to_string_lossy().to_string());
        cfg.model_config.num_threads = 2;
        cfg.model_config.provider = Some("cpu".to_string());
        cfg.decoding_method = Some("greedy_search".to_string());
        cfg.enable_endpoint = true;
        cfg.rule1_min_trailing_silence = 1.2;
        cfg.rule2_min_trailing_silence = 0.6;
        cfg.rule3_min_utterance_length = 12.0;

        let recognizer = OnlineRecognizer::create(&cfg).ok_or_else(|| {
            if ui_en {
                "Failed to initialize Sherpa-ONNX T-one (RU, 8 kHz)".to_string()
            } else {
                "Не удалось инициализировать Sherpa-ONNX T-one (RU, 8 кГц)".to_string()
            }
        })?;

        // Warm up the ONNX session once so lazy allocations don't hitch on the first command.
        let warm_stream = recognizer.create_stream();
        let warm_pcm_8k = [0.0f32; 2_400]; // 300 ms at 8 kHz
        warm_stream.accept_waveform(TONE_SAMPLE_RATE, &warm_pcm_8k);
        while recognizer.is_ready(&warm_stream) {
            recognizer.decode(&warm_stream);
        }
        eprintln!("[VoiceBind][onnx] Warmed up T-one RU (8kHz, provider=cpu, num_threads=2)");

        Ok(recognizer)
    }

    fn reset_utterance_state(&mut self) {
        // Recreate stream instead of `reset()` because `sherpa-onnx 2.0.4` forbids
        // `AcceptWaveform` on a T-one stream after `input_finished()`.
        self.stream = self.recognizer.create_stream();
        self.resampler.reset();
        self.speech_started_at = None;
        self.has_active_speech = false;
        self.silence_samples = 0;
        self.flushed = true;
        self.last_active_at = None;
        self.last_raw_text.clear();
        self.last_emitted_suffix.clear();
        self.consumed_word_prefix = 0;
    }
}

pub(crate) fn unconsumed_suffix_from(norm_text: &str, consumed_words: usize) -> (String, usize) {
    let words: Vec<&str> = norm_text.split_whitespace().collect();
    if words.len() < consumed_words {
        // Guard against CTC text shrinking inside the same utterance.
        return (String::new(), words.len());
    }
    let suffix = words[consumed_words..].join(" ");
    (suffix, consumed_words)
}

impl SttEngine for LocalToneEngine {
    fn name(&self) -> &'static str {
        "T-one RU"
    }

    fn process_chunk(
        &mut self,
        samples_16k: &[f32],
        above_gate: bool,
        captured_at: Instant,
    ) -> Result<Vec<SttTranscript>, String> {
        if samples_16k.is_empty() {
            return Ok(Vec::new());
        }

        if above_gate {
            if !self.has_active_speech {
                self.speech_started_at = Some(captured_at);
            }
            self.has_active_speech = true;
            self.silence_samples = 0;
            self.flushed = false;
            self.last_active_at = Some(captured_at);
        } else if self.has_active_speech && !self.flushed {
            self.silence_samples = self.silence_samples.saturating_add(samples_16k.len());
        }

        let mut out = Vec::new();
        let t0 = Instant::now();
        let pcm_8k = self.resampler.resample(samples_16k, false);
        if !pcm_8k.is_empty() {
            self.stream.accept_waveform(TONE_SAMPLE_RATE, &pcm_8k);
        }
        while self.recognizer.is_ready(&self.stream) {
            self.recognizer.decode(&self.stream);
        }

        let raw_text = self
            .recognizer
            .get_result(&self.stream)
            .map(|r| clean_offline_transcript(&r.text))
            .unwrap_or_default();
        if !raw_text.is_empty() && raw_text != self.last_raw_text {
            let norm = normalize_text(&raw_text);
            let (suffix, next_consumed) = unconsumed_suffix_from(&norm, self.consumed_word_prefix);
            self.consumed_word_prefix = next_consumed;
            self.last_raw_text = raw_text;
            if !suffix.is_empty() && suffix != self.last_emitted_suffix {
                let infer_ms = t0.elapsed().as_millis() as u64;
                let wait_ms = self
                    .last_active_at
                    .map(|t| t0.saturating_duration_since(t).as_millis() as u64)
                    .unwrap_or(0);
                let total_ms = self
                    .last_active_at
                    .map(|t| t.elapsed().as_millis() as u64)
                    .unwrap_or(infer_ms);
                let utterance_ms = self
                    .speech_started_at
                    .map(|t| t.elapsed().as_millis() as u64);
                self.last_emitted_suffix = suffix.clone();
                out.push(SttTranscript {
                    text: suffix,
                    is_final: false,
                    latency_ms: total_ms,
                    utterance_ms,
                    should_reset_on_match: false,
                    span: None,
                    ptt_gen: None,
                    sent_at: None,
                    wait_ms: Some(wait_ms),
                    infer_ms: Some(infer_ms),
                    disable_global_guard: true,
                });
            }
        }

        let endpoint = self.recognizer.is_endpoint(&self.stream);
        let silence_flush = self.has_active_speech
            && !self.flushed
            && self.silence_samples >= TONE_SILENCE_FLUSH_SAMPLES;

        if endpoint || silence_flush {
            let t_flush = Instant::now();
            let last_active = self.last_active_at;
            let started_at = self.speech_started_at;
            let tail_res = self.resampler.resample(&[], true);
            if !tail_res.is_empty() {
                self.stream.accept_waveform(TONE_SAMPLE_RATE, &tail_res);
            }
            self.stream
                .accept_waveform(TONE_SAMPLE_RATE, &TONE_TAIL_ZEROS_8K);
            self.stream.input_finished();
            while self.recognizer.is_ready(&self.stream) {
                self.recognizer.decode(&self.stream);
            }

            let final_text = self
                .recognizer
                .get_result(&self.stream)
                .map(|r| clean_offline_transcript(&r.text))
                .unwrap_or_default();
            if !final_text.is_empty() {
                let norm = normalize_text(&final_text);
                let (suffix, next_consumed) =
                    unconsumed_suffix_from(&norm, self.consumed_word_prefix);
                self.consumed_word_prefix = next_consumed;
                if !suffix.is_empty() && suffix != self.last_emitted_suffix {
                    let infer_ms = t_flush.elapsed().as_millis() as u64;
                    let wait_ms = last_active
                        .map(|t| t_flush.saturating_duration_since(t).as_millis() as u64)
                        .unwrap_or(0);
                    let total_ms = last_active
                        .map(|t| t.elapsed().as_millis() as u64)
                        .unwrap_or(infer_ms);
                    let utterance_ms = started_at.map(|t| t.elapsed().as_millis() as u64);
                    out.push(SttTranscript {
                        text: suffix,
                        is_final: true,
                        latency_ms: total_ms,
                        utterance_ms,
                        should_reset_on_match: false,
                        span: None,
                        ptt_gen: None,
                        sent_at: None,
                        wait_ms: Some(wait_ms),
                        infer_ms: Some(infer_ms),
                        disable_global_guard: true,
                    });
                }
            }

            self.reset_utterance_state();
        }

        Ok(out)
    }

    fn reset_stream(&mut self) {
        self.reset_utterance_state();
    }

    fn update_config(
        &mut self,
        _settings: &AppSettings,
        _binds: &[BindEntry],
    ) -> Result<(), String> {
        Ok(())
    }

    fn is_speech_active(&self) -> bool {
        self.has_active_speech
    }

    fn advance_consumed_words(&mut self, count: usize) {
        self.consumed_word_prefix = self.consumed_word_prefix.saturating_add(count);
        self.last_emitted_suffix.clear();
    }

    fn flush_utterance(&mut self, session_gen: u64) -> Result<Vec<SttTranscript>, String> {
        if !self.has_active_speech {
            self.reset_utterance_state();
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        let t_flush = Instant::now();
        let last_active = self.last_active_at;
        let started_at = self.speech_started_at;
        let tail_res = self.resampler.resample(&[], true);
        if !tail_res.is_empty() {
            self.stream.accept_waveform(TONE_SAMPLE_RATE, &tail_res);
        }
        self.stream
            .accept_waveform(TONE_SAMPLE_RATE, &TONE_TAIL_ZEROS_8K);
        self.stream.input_finished();
        while self.recognizer.is_ready(&self.stream) {
            self.recognizer.decode(&self.stream);
        }
        let final_text = self
            .recognizer
            .get_result(&self.stream)
            .map(|r| clean_offline_transcript(&r.text))
            .unwrap_or_default();
        if !final_text.is_empty() {
            let norm = normalize_text(&final_text);
            let (suffix, next_consumed) =
                unconsumed_suffix_from(&norm, self.consumed_word_prefix);
            self.consumed_word_prefix = next_consumed;
            if !suffix.is_empty() && suffix != self.last_emitted_suffix {
                let infer_ms = t_flush.elapsed().as_millis() as u64;
                let wait_ms = last_active
                    .map(|t| t_flush.saturating_duration_since(t).as_millis() as u64)
                    .unwrap_or(0);
                let total_ms = last_active
                    .map(|t| t.elapsed().as_millis() as u64)
                    .unwrap_or(infer_ms);
                let utterance_ms = started_at.map(|t| t.elapsed().as_millis() as u64);
                out.push(SttTranscript {
                    text: suffix,
                    is_final: true,
                    latency_ms: total_ms,
                    utterance_ms,
                    should_reset_on_match: false,
                    span: None,
                    ptt_gen: Some(session_gen),
                    sent_at: None,
                    wait_ms: Some(wait_ms),
                    infer_ms: Some(infer_ms),
                    disable_global_guard: true,
                });
            }
        }
        self.reset_utterance_state();
        Ok(out)
    }
}

// ============================================================================
// 2. Shared Silero VAD + OfflineRecognizer (GigaAM v2 / Parakeet / Whisper)
// ============================================================================

const VAD_WINDOW_SIZE: usize = 512;
const VAD_PRE_ROLL_SAMPLES: usize = 16_000 * 180 / 1000; // 180 ms pre-roll

struct LocalVadOfflineEngine {
    engine_id: LocalEngineId,
    language: Language,
    vad: VoiceActivityDetector,
    recognizer: OfflineRecognizer,
    pending_pcm: Vec<f32>,
    pre_roll: VecDeque<f32>,
    hangover_samples: usize,
    hangover_limit_samples: usize,
    speech_started_at: Option<Instant>,
    last_active_at: Option<Instant>,
}

impl LocalVadOfflineEngine {
    fn new(
        app_data_dir: &Path,
        model_roots: &[PathBuf],
        settings: &AppSettings,
        _binds: &[BindEntry],
    ) -> Result<Self, String> {
        let ui_en = settings.ui_language.as_deref() == Some("en");
        let engine_id = settings.local_engine;
        let prec = settings.precision_for(engine_id);

        let vad_path = resolve_silero_vad_path(app_data_dir, model_roots).ok_or_else(|| {
            if ui_en {
                "Silero VAD (silero_vad.onnx) is missing. Download the model in Settings to install it automatically.".to_string()
            } else {
                "Файл Silero VAD (silero_vad.onnx) не найден. Скачайте модель в Настройках — VAD докачается автоматически.".to_string()
            }
        })?;

        let min_silence_sec = settings.vad_min_silence_sec.clamp(0.08, 1.50);
        // Trailing silence hangover stays 180 ms above Silero `min_silence_duration` so VAD closes naturally.
        let hangover_limit_samples = ((min_silence_sec + 0.18) * 16_000.0) as usize;

        let mut vad_cfg = VadModelConfig::default();
        vad_cfg.silero_vad = SileroVadModelConfig {
            model: Some(vad_path.to_string_lossy().to_string()),
            threshold: 0.42,
            min_silence_duration: min_silence_sec,
            min_speech_duration: 0.12,
            window_size: VAD_WINDOW_SIZE as i32,
            max_speech_duration: 8.0,
        };
        vad_cfg.sample_rate = 16000;
        vad_cfg.num_threads = 1;
        vad_cfg.provider = Some("cpu".to_string());

        let vad = VoiceActivityDetector::create(&vad_cfg, 30.0).ok_or_else(|| {
            if ui_en {
                "Failed to initialize Silero VAD".to_string()
            } else {
                "Не удалось инициализировать Silero VAD".to_string()
            }
        })?;

        let recognizer = Self::create_recognizer(app_data_dir, model_roots, settings, prec, ui_en)?;

        Ok(Self {
            engine_id,
            language: settings.language,
            vad,
            recognizer,
            pending_pcm: Vec::with_capacity(VAD_WINDOW_SIZE * 4),
            pre_roll: VecDeque::with_capacity(VAD_PRE_ROLL_SAMPLES),
            hangover_samples: 0,
            hangover_limit_samples,
            speech_started_at: None,
            last_active_at: None,
        })
    }

    fn create_recognizer(
        app_data_dir: &Path,
        model_roots: &[PathBuf],
        settings: &AppSettings,
        prec: &str,
        ui_en: bool,
    ) -> Result<OfflineRecognizer, String> {
        let mut cfg = OfflineRecognizerConfig::default();
        cfg.feat_config.sample_rate = 16000;
        cfg.feat_config.feature_dim = 80;
        // Balanced gaming latency tuning: 2 ONNX CPU threads for faster offline decode
        // while keeping Silero VAD at 1 thread.
        cfg.model_config.num_threads = 2;
        cfg.model_config.provider = Some("cpu".to_string());
        cfg.decoding_method = Some("greedy_search".to_string());

        match settings.local_engine {
            LocalEngineId::GigaamParakeet => match settings.language {
                Language::Ru => {
                    let eff = effective_precision(LocalEngineId::GigaamParakeet, "ru", prec);
                    let files: ResolvedSingleModelFiles = resolve_single_model_files(
                        app_data_dir,
                        model_roots,
                        LocalEngineId::GigaamParakeet,
                        "ru",
                        eff,
                    )
                    .ok_or_else(|| missing_model_msg(ui_en, "GigaAM v2", "RU", eff))?;

                    cfg.feat_config.feature_dim = 64;
                    cfg.model_config.nemo_ctc = OfflineNemoEncDecCtcModelConfig {
                        model: Some(files.model.to_string_lossy().to_string()),
                    };
                    cfg.model_config.tokens = Some(files.tokens.to_string_lossy().to_string());
                }
                Language::En => {
                    let files: ResolvedTransducerFiles = resolve_transducer_files(
                        app_data_dir,
                        model_roots,
                        LocalEngineId::GigaamParakeet,
                        "en",
                        prec,
                    )
                    .ok_or_else(|| missing_model_msg(ui_en, "Parakeet TDT", "EN", prec))?;

                    cfg.model_config.transducer = OfflineTransducerModelConfig {
                        encoder: Some(files.encoder.to_string_lossy().to_string()),
                        decoder: Some(files.decoder.to_string_lossy().to_string()),
                        joiner: Some(files.joiner.to_string_lossy().to_string()),
                    };
                    cfg.model_config.model_type = Some("nemo_transducer".to_string());
                    cfg.model_config.tokens = Some(files.tokens.to_string_lossy().to_string());
                }
            },
            LocalEngineId::GigaAmV4 => {
                let files: ResolvedTransducerFiles = resolve_transducer_files(
                    app_data_dir,
                    model_roots,
                    LocalEngineId::GigaAmV4,
                    "multi",
                    "int8",
                )
                .ok_or_else(|| missing_model_msg(ui_en, "GigaAM v4", "RU+EN", "int8"))?;

                cfg.feat_config.feature_dim = 64;
                cfg.model_config.transducer = OfflineTransducerModelConfig {
                    encoder: Some(files.encoder.to_string_lossy().to_string()),
                    decoder: Some(files.decoder.to_string_lossy().to_string()),
                    joiner: Some(files.joiner.to_string_lossy().to_string()),
                };
                cfg.model_config.model_type = Some("nemo_transducer".to_string());
                cfg.model_config.tokens = Some(files.tokens.to_string_lossy().to_string());
            }
            LocalEngineId::Whisper => {
                let files: ResolvedWhisperFiles =
                    resolve_whisper_files(app_data_dir, model_roots, prec)
                        .ok_or_else(|| missing_model_msg(ui_en, "Whisper Base", "RU+EN", prec))?;

                cfg.model_config.whisper = OfflineWhisperModelConfig {
                    encoder: Some(files.encoder.to_string_lossy().to_string()),
                    decoder: Some(files.decoder.to_string_lossy().to_string()),
                    language: Some(String::new()), // auto-detect RU + EN
                    task: Some("transcribe".to_string()),
                    tail_paddings: -1,
                    enable_token_timestamps: false,
                    enable_segment_timestamps: false,
                };
                cfg.model_config.tokens = Some(files.tokens.to_string_lossy().to_string());
            }
            _ => {
                return Err("Unsupported VAD offline engine".to_string());
            }
        }

        let recognizer = OfflineRecognizer::create(&cfg).ok_or_else(|| {
            if ui_en {
                format!(
                    "Failed to initialize {}",
                    default_local_engine_label(settings.local_engine, settings.language)
                )
            } else {
                format!(
                    "Не удалось инициализировать {}",
                    default_local_engine_label(settings.local_engine, settings.language)
                )
            }
        })?;

        // Warm up the ONNX Runtime session once with a short silent buffer so lazy arena
        // allocations happen at load time instead of causing a first-command hitch in-game.
        let warmup_pcm = [0.0f32; 8_000];
        let warmup_stream = recognizer.create_stream();
        warmup_stream.accept_waveform(16000, &warmup_pcm);
        recognizer.decode(&warmup_stream);
        eprintln!(
            "[VoiceBind][onnx] Warmed up {} (provider=cpu, num_threads=2)",
            default_local_engine_label(settings.local_engine, settings.language)
        );

        Ok(recognizer)
    }

    fn feed_vad_windows(&mut self) {
        while self.pending_pcm.len() >= VAD_WINDOW_SIZE {
            self.vad.accept_waveform(&self.pending_pcm[..VAD_WINDOW_SIZE]);
            self.pending_pcm.drain(..VAD_WINDOW_SIZE);
        }
    }
}

impl SttEngine for LocalVadOfflineEngine {
    fn name(&self) -> &'static str {
        default_local_engine_label(self.engine_id, self.language)
    }

    fn process_chunk(
        &mut self,
        samples_16k: &[f32],
        above_gate: bool,
        captured_at: Instant,
    ) -> Result<Vec<SttTranscript>, String> {
        if samples_16k.is_empty() {
            return Ok(Vec::new());
        }

        if above_gate {
            if self.speech_started_at.is_none() {
                if !self.pre_roll.is_empty() {
                    self.pending_pcm
                        .extend_from_slice(self.pre_roll.make_contiguous());
                    self.pre_roll.clear();
                }
                self.speech_started_at = Some(captured_at);
            }
            self.hangover_samples = self.hangover_limit_samples;
            self.last_active_at = Some(captured_at);
            self.pending_pcm.extend_from_slice(samples_16k);
            self.feed_vad_windows();
        } else if self.hangover_samples > 0 {
            self.hangover_samples = self.hangover_samples.saturating_sub(samples_16k.len());
            self.pending_pcm.extend_from_slice(samples_16k);
            self.feed_vad_windows();
            if self.hangover_samples == 0 && self.vad.detected() {
                self.vad.flush();
            }
        } else {
            let overflow = (self.pre_roll.len() + samples_16k.len())
                .saturating_sub(VAD_PRE_ROLL_SAMPLES);
            for _ in 0..overflow {
                self.pre_roll.pop_front();
            }
            self.pre_roll.extend(samples_16k.iter().copied());
            self.pending_pcm.clear();
            if !self.vad.detected() && self.vad.is_empty() {
                self.speech_started_at = None;
            }
        }

        let mut transcripts = Vec::new();
        while !self.vad.is_empty() {
            if let Some(seg) = self.vad.front() {
                let seg_samples = seg.samples();
                if !seg_samples.is_empty() {
                    let t0 = Instant::now();
                    let stream = self.recognizer.create_stream();
                    stream.accept_waveform(16000, seg_samples);
                    self.recognizer.decode(&stream);
                    if let Some(res) = stream.get_result() {
                        let clean = clean_offline_transcript(&res.text);
                        if !clean.is_empty() {
                            let latency_ms = t0.elapsed().as_millis() as u64;
                            let wait_ms = self
                                .last_active_at
                                .map(|t| t0.saturating_duration_since(t).as_millis() as u64);
                            let seg_ms = (seg_samples.len() as u64 * 1000) / 16_000;
                            transcripts.push(SttTranscript {
                                text: clean,
                                is_final: true,
                                latency_ms,
                                utterance_ms: Some(seg_ms),
                                should_reset_on_match: false,
                                span: None,
                                ptt_gen: None,
                                sent_at: None,
                                wait_ms,
                                infer_ms: Some(latency_ms),
                                disable_global_guard: false,
                            });
                        }
                    }
                }
            }
            self.vad.pop();
        }

        if self.hangover_samples == 0 && !above_gate && !self.vad.detected() {
            self.speech_started_at = None;
        }

        Ok(transcripts)
    }

    fn reset_stream(&mut self) {
        self.vad.clear();
        self.vad.reset();
        self.pending_pcm.clear();
        self.pre_roll.clear();
        self.hangover_samples = 0;
        self.speech_started_at = None;
        self.last_active_at = None;
    }

    fn flush_utterance(&mut self, session_gen: u64) -> Result<Vec<SttTranscript>, String> {
        let has_speech = self.speech_started_at.is_some()
            || self.vad.detected()
            || !self.vad.is_empty()
            || self.hangover_samples > 0;
        if !has_speech {
            self.reset_stream();
            return Ok(Vec::new());
        }

        if !self.pending_pcm.is_empty() {
            let rem = self.pending_pcm.len() % VAD_WINDOW_SIZE;
            if rem > 0 {
                let pad = VAD_WINDOW_SIZE - rem;
                self.pending_pcm
                    .resize(self.pending_pcm.len() + pad, 0.0);
            }
            self.feed_vad_windows();
        }
        self.vad.flush();

        let mut transcripts = Vec::new();
        while !self.vad.is_empty() {
            if let Some(seg) = self.vad.front() {
                let seg_samples = seg.samples();
                if !seg_samples.is_empty() {
                    let t0 = Instant::now();
                    let stream = self.recognizer.create_stream();
                    stream.accept_waveform(16000, seg_samples);
                    self.recognizer.decode(&stream);
                    if let Some(res) = stream.get_result() {
                        let clean = clean_offline_transcript(&res.text);
                        if !clean.is_empty() {
                            let latency_ms = t0.elapsed().as_millis() as u64;
                            let wait_ms = self
                                .last_active_at
                                .map(|t| t0.saturating_duration_since(t).as_millis() as u64);
                            let seg_ms = (seg_samples.len() as u64 * 1000) / 16_000;
                            transcripts.push(SttTranscript {
                                text: clean,
                                is_final: true,
                                latency_ms,
                                utterance_ms: Some(seg_ms),
                                should_reset_on_match: false,
                                span: None,
                                ptt_gen: Some(session_gen),
                                sent_at: None,
                                wait_ms,
                                infer_ms: Some(latency_ms),
                                disable_global_guard: false,
                            });
                        }
                    }
                }
            }
            self.vad.pop();
        }

        self.reset_stream();
        Ok(transcripts)
    }

    fn update_config(&mut self, settings: &AppSettings, _binds: &[BindEntry]) -> Result<(), String> {
        self.language = settings.language;
        Ok(())
    }

    fn is_speech_active(&self) -> bool {
        self.vad.detected() || !self.vad.is_empty()
    }
}

fn clean_offline_transcript(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find("<|") {
        out.push_str(&rest[..start]);
        let after_start = &rest[start + 2..];
        if let Some(end) = after_start.find("|>") {
            rest = &after_start[end + 2..];
        } else {
            break;
        }
    }
    out.push_str(rest);
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

// ============================================================================
// Tokenization of Hotwords / KWS against tokens.txt (BPE & Character models)
// ============================================================================

struct TokenVocabulary {
    tokens: HashSet<String>,
    uses_sentencepiece_space: bool,
    prefer_uppercase: bool,
}

impl TokenVocabulary {
    fn load(tokens_path: &Path) -> Result<Self, String> {
        let raw = fs::read_to_string(tokens_path)
            .map_err(|e| format!("Failed to read {}: {e}", tokens_path.display()))?;
        let mut tokens = HashSet::new();
        let mut sp_count = 0usize;
        let mut upper_count = 0usize;
        let mut lower_count = 0usize;

        for line in raw.lines() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            if let Some((tok, _id)) = line.rsplit_once(char::is_whitespace) {
                let tok = tok.trim();
                if tok.is_empty()
                    || tok.starts_with(['<', '#', ':', '@'])
                    || tok.chars().any(char::is_whitespace)
                {
                    continue;
                }
                if tok.starts_with('\u{2581}') {
                    sp_count += 1;
                }
                for ch in tok.chars() {
                    if ch.is_alphabetic() {
                        if ch.is_uppercase() {
                            upper_count += 1;
                        } else if ch.is_lowercase() {
                            lower_count += 1;
                        }
                    }
                }
                tokens.insert(tok.to_string());
            }
        }

        Ok(Self {
            tokens,
            uses_sentencepiece_space: sp_count > 0,
            prefer_uppercase: upper_count > lower_count,
        })
    }

    fn is_valid_token(&self, tok: &str) -> bool {
        !tok.is_empty()
            && !tok.starts_with(['<', '#', ':', '@'])
            && !tok.chars().any(char::is_whitespace)
            && self.tokens.contains(tok)
    }

    fn tokenize_phrase(&self, phrase: &str) -> Option<String> {
        let cleaned = normalize_text(phrase);
        if cleaned.is_empty() {
            return None;
        }
        let mut out_tokens = Vec::new();
        for word in cleaned.split_whitespace() {
            let cased = if self.prefer_uppercase {
                word.to_uppercase()
            } else {
                word.to_lowercase()
            };
            let segmented = if self.uses_sentencepiece_space {
                let target = format!("\u{2581}{cased}");
                self.dp_segment(&target).or_else(|| self.dp_segment(&cased))
            } else {
                self.dp_segment(&cased)
            }?;
            out_tokens.extend(segmented);
        }
        if out_tokens.is_empty() {
            None
        } else {
            Some(out_tokens.join(" "))
        }
    }

    fn dp_segment(&self, input: &str) -> Option<Vec<String>> {
        let chars: Vec<(usize, char)> = input.char_indices().collect();
        let n = chars.len();
        if n == 0 {
            return Some(Vec::new());
        }
        let byte_pos = |idx: usize| -> usize {
            if idx < n {
                chars[idx].0
            } else {
                input.len()
            }
        };

        let mut dp: Vec<Option<(usize, usize)>> = vec![None; n + 1];
        dp[n] = Some((0, n));

        for i in (0..n).rev() {
            let start_byte = byte_pos(i);
            let mut best: Option<(usize, usize)> = None;
            for j in ((i + 1)..=n).rev() {
                let end_byte = byte_pos(j);
                let sub = &input[start_byte..end_byte];
                if self.tokens.contains(sub) {
                    if let Some((next_count, _)) = dp[j] {
                        let cand_count = next_count + 1;
                        if best.map_or(true, |(b_count, _)| cand_count < b_count) {
                            best = Some((cand_count, j));
                        }
                    }
                }
            }
            dp[i] = best;
        }

        dp[0]?;
        let mut res = Vec::new();
        let mut idx = 0;
        while idx < n {
            let (_, next_idx) = dp[idx]?;
            res.push(input[byte_pos(idx)..byte_pos(next_idx)].to_string());
            idx = next_idx;
        }
        Some(res)
    }
}

// ============================================================================
// Fast Exact + Fuzzy Bind Matcher (`strsim`)
// ============================================================================

#[derive(Debug, Clone)]
struct CompiledBind {
    bind_id: String,
    folder_id: String,
    triggers_phase2: bool,
    phase_scope: PhaseScope,
    action_type: ActionType,
    launch_target: Option<String>,
    macro_steps: Option<Vec<MacroStep>>,
    key: String,
    language: crate::config::BindLanguage,
    cooldown_ms: Option<u64>,
    hold_duration_ms: Option<u64>,
    custom_threshold: Option<f32>,
    phrases: Vec<(String, String, usize)>,
    phase2_phrases: Vec<(String, String, usize)>,
}

#[derive(Debug, Clone)]
pub enum MatchOutcome {
    Accepted(BindMatch),
    Duplicate(BindMatch),
}

#[derive(Debug, Clone)]
pub struct BindMatch {
    pub bind_id: String,
    pub folder_id: String,
    pub triggers_phase2: bool,
    pub action_type: ActionType,
    pub launch_target: Option<String>,
    pub macro_steps: Option<Vec<MacroStep>>,
    pub phrase: String,
    pub key: String,
    pub hold_duration_ms: Option<u64>,
    pub score: f64,
}

pub struct BindMatcher {
    compiled: Vec<CompiledBind>,
    cooldowns: HashMap<String, Instant>,
    last_accepted_spans: HashMap<String, (u64, u64)>,
}

impl BindMatcher {
    pub fn new(binds: &[BindEntry]) -> Self {
        let mut m = Self {
            compiled: Vec::new(),
            cooldowns: HashMap::new(),
            last_accepted_spans: HashMap::new(),
        };
        m.update_binds(binds);
        m
    }

    pub fn clear_spans(&mut self) {
        self.last_accepted_spans.clear();
    }

    pub fn update_binds(&mut self, binds: &[BindEntry]) {
        let compile_phrases = |list: &[String]| -> Vec<(String, String, usize)> {
            list.iter()
                .filter_map(|orig| {
                    let norm = normalize_text(orig);
                    if norm.is_empty() {
                        None
                    } else {
                        let wc = norm.split_whitespace().count();
                        Some((orig.clone(), norm, wc))
                    }
                })
                .collect()
        };
        self.compiled = binds
            .iter()
            .filter(|b| b.enabled && b.trigger_type == TriggerType::Speech)
            .map(|b| {
                let phrases = compile_phrases(&b.phrases);
                let phase2_phrases = b
                    .phase2_phrases
                    .as_deref()
                    .map(compile_phrases)
                    .unwrap_or_default();
                CompiledBind {
                    bind_id: b.id.clone(),
                    folder_id: b
                        .folder_id
                        .clone()
                        .unwrap_or_else(|| DEFAULT_FOLDER_ID.to_string()),
                    triggers_phase2: b.triggers_phase2,
                    phase_scope: b.phase_scope,
                    action_type: b.action_type,
                    launch_target: b.launch_target.clone(),
                    macro_steps: b.macro_steps.clone(),
                    key: b.key.clone(),
                    language: b.language,
                    cooldown_ms: b.cooldown_ms,
                    hold_duration_ms: b.hold_duration_ms,
                    custom_threshold: b.threshold.map(|v| v.clamp(0.40, 0.98)),
                    phrases,
                    phase2_phrases,
                }
            })
            .collect();
    }

    pub fn match_text(
        &mut self,
        raw_text: &str,
        settings: &AppSettings,
        enabled_folders: &HashSet<String>,
        phase2_active: &HashSet<String>,
    ) -> Option<BindMatch> {
        match self.match_text_with_status(raw_text, settings, enabled_folders, phase2_active) {
            Some(MatchOutcome::Accepted(m)) => Some(m),
            _ => None,
        }
    }

    pub fn match_text_with_status(
        &mut self,
        raw_text: &str,
        settings: &AppSettings,
        enabled_folders: &HashSet<String>,
        phase2_active: &HashSet<String>,
    ) -> Option<MatchOutcome> {
        self.match_text_with_span(raw_text, settings, enabled_folders, phase2_active, None)
    }

    /// Interval-aware single-match helper delegating to `match_all_text_with_span`.
    pub fn match_text_with_span(
        &mut self,
        raw_text: &str,
        settings: &AppSettings,
        enabled_folders: &HashSet<String>,
        phase2_active: &HashSet<String>,
        span: Option<(u64, u64)>,
    ) -> Option<MatchOutcome> {
        let outcomes = self.match_all_text_with_span(
            raw_text,
            settings,
            enabled_folders,
            phase2_active,
            span,
        );
        let mut first_dup = None;
        for outcome in outcomes {
            match outcome {
                MatchOutcome::Accepted(m) => return Some(MatchOutcome::Accepted(m)),
                MatchOutcome::Duplicate(m) => {
                    if first_dup.is_none() {
                        first_dup = Some(MatchOutcome::Duplicate(m));
                    }
                }
            }
        }
        first_dup
    }

    /// Finds ALL non-overlapping bind matches in a transcript (e.g. «прыжок перезарядка»),
    /// preferring longer phrases on overlap, then higher score, sorted left-to-right.
    /// Enforces per-bind cooldowns and sample-span overlap checks independently.
    pub fn match_all_text_with_span(
        &mut self,
        raw_text: &str,
        settings: &AppSettings,
        enabled_folders: &HashSet<String>,
        phase2_active: &HashSet<String>,
        span: Option<(u64, u64)>,
    ) -> Vec<MatchOutcome> {
        let empty_keep = HashSet::new();
        self.match_all_text_with_span_and_end(
            raw_text,
            settings,
            enabled_folders,
            phase2_active,
            &empty_keep,
            span,
        )
        .0
    }

    /// Same as `match_all_text_with_span`, also returning the exclusive max word index consumed
    /// across matched binds so streaming partial engines (T-one) can advance their prefix cleanly.
    pub fn match_all_text_with_span_and_end(
        &mut self,
        raw_text: &str,
        settings: &AppSettings,
        enabled_folders: &HashSet<String>,
        phase2_active: &HashSet<String>,
        keep_base_folders: &HashSet<String>,
        span: Option<(u64, u64)>,
    ) -> (Vec<MatchOutcome>, usize) {
        if settings.all_binds_disabled {
            return (Vec::new(), 0);
        }
        let norm_text = normalize_text(raw_text);
        if norm_text.is_empty() {
            return (Vec::new(), 0);
        }
        let words: Vec<&str> = norm_text.split_whitespace().collect();
        if words.is_empty() {
            return (Vec::new(), 0);
        }

        struct MatchCandidate {
            start_word: usize,
            end_word: usize,
            phrase_chars: usize,
            on_cooldown: bool,
            matched: BindMatch,
        }

        let multilingual_active =
            settings.stt_mode == SttMode::Local && settings.local_engine.is_multilingual();
        let now = Instant::now();
        let global_threshold = settings.fuzzy_threshold as f64;
        let mut candidates: Vec<MatchCandidate> = Vec::new();

        for bind in &self.compiled {
            if !enabled_folders.contains(&bind.folder_id) {
                continue;
            }
            let in_p2 = phase2_active.contains(&bind.folder_id);
            if !is_bind_in_phase_scope(
                bind.phase_scope,
                &bind.folder_id,
                phase2_active,
                keep_base_folders,
            ) {
                continue;
            }
            if !multilingual_active && !bind.language.matches(settings.language) {
                continue;
            }
            let on_cooldown = if let Some((s, e)) = span {
                let overlaps_prev = self
                    .last_accepted_spans
                    .get(&bind.bind_id)
                    .map_or(false, |&(ps, pe)| s < pe && ps < e);
                let wall_cd = self
                    .cooldowns
                    .get(&bind.bind_id)
                    .map_or(false, |&until| now < until);
                overlaps_prev || wall_cd
            } else {
                self.cooldowns
                    .get(&bind.bind_id)
                    .map_or(false, |&until| now < until)
            };
            let threshold = bind
                .custom_threshold
                .map_or(global_threshold, |v| v as f64);

            let active_phrases = if in_p2 && !bind.phase2_phrases.is_empty() {
                &bind.phase2_phrases
            } else {
                &bind.phrases
            };

            for (orig_phrase, norm_phrase, wc) in active_phrases {
                if *wc == 0 || words.len() < *wc {
                    continue;
                }
                let phrase_chars = norm_phrase.chars().count();
                for start in 0..=words.len() - *wc {
                    let window = &words[start..start + *wc];
                    let sim = if window_equals_phrase(window, norm_phrase) {
                        1.0
                    } else if *wc == 1 {
                        normalized_levenshtein(window[0], norm_phrase)
                    } else {
                        let joined = window.join(" ");
                        normalized_levenshtein(&joined, norm_phrase)
                    };

                    if sim >= threshold {
                        candidates.push(MatchCandidate {
                            start_word: start,
                            end_word: start + *wc,
                            phrase_chars,
                            on_cooldown,
                            matched: BindMatch {
                                bind_id: bind.bind_id.clone(),
                                folder_id: bind.folder_id.clone(),
                                triggers_phase2: bind.triggers_phase2,
                                action_type: bind.action_type,
                                launch_target: bind.launch_target.clone(),
                                macro_steps: bind.macro_steps.clone(),
                                phrase: orig_phrase.clone(),
                                key: bind.key.clone(),
                                hold_duration_ms: bind.hold_duration_ms,
                                score: sim,
                            },
                        });
                    }
                }
            }
        }

        if candidates.is_empty() {
            return (Vec::new(), 0);
        }

        // Prefer longer multi-word spans on overlap, then higher similarity, then longer char count,
        // then non-cooldown binds, then earlier position.
        candidates.sort_by(|a, b| {
            let span_a = a.end_word - a.start_word;
            let span_b = b.end_word - b.start_word;
            span_b
                .cmp(&span_a)
                .then_with(|| {
                    b.matched
                        .score
                        .partial_cmp(&a.matched.score)
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .then_with(|| b.phrase_chars.cmp(&a.phrase_chars))
                .then_with(|| (!b.on_cooldown).cmp(&(!a.on_cooldown)))
                .then_with(|| a.start_word.cmp(&b.start_word))
        });

        let mut occupied = vec![false; words.len()];
        let mut selected: Vec<MatchCandidate> = Vec::new();
        for cand in candidates {
            if occupied[cand.start_word..cand.end_word]
                .iter()
                .any(|&used| used)
            {
                continue;
            }
            for slot in &mut occupied[cand.start_word..cand.end_word] {
                *slot = true;
            }
            selected.push(cand);
        }

        // Execute commands strictly left-to-right in spoken order.
        selected.sort_by_key(|c| c.start_word);
        let max_end_word = selected.iter().map(|c| c.end_word).max().unwrap_or(0);

        let mut outcomes = Vec::with_capacity(selected.len());
        for cand in selected {
            let active_cd = cand.on_cooldown
                || self
                    .cooldowns
                    .get(&cand.matched.bind_id)
                    .map_or(false, |&until| now < until);
            if active_cd {
                outcomes.push(MatchOutcome::Duplicate(cand.matched));
                continue;
            }
            let base_cd = if span.is_some() {
                // In KWS (interval-aware streaming mode), apply wall-clock cooldown ONLY
                // when explicitly set (> 0) on the specific bind; never impose the global 400 ms default.
                self.compiled
                    .iter()
                    .find(|b| b.bind_id == cand.matched.bind_id)
                    .and_then(|b| b.cooldown_ms)
                    .unwrap_or(0)
            } else {
                self.compiled
                    .iter()
                    .find(|b| b.bind_id == cand.matched.bind_id)
                    .and_then(|b| b.cooldown_ms)
                    .unwrap_or(settings.cooldown_ms)
            };
            let cooldown_ms = if cand.matched.action_type == ActionType::Launch {
                base_cd.max(MIN_LAUNCH_COOLDOWN_MS)
            } else {
                base_cd
            };
            if cooldown_ms > 0 {
                self.cooldowns.insert(
                    cand.matched.bind_id.clone(),
                    now + Duration::from_millis(cooldown_ms),
                );
            }
            if let Some(sp) = span {
                self.last_accepted_spans
                    .insert(cand.matched.bind_id.clone(), sp);
            }
            outcomes.push(MatchOutcome::Accepted(cand.matched));
        }

        (outcomes, max_end_word)
    }
}

fn window_equals_phrase(window: &[&str], norm_phrase: &str) -> bool {
    let mut phrase_words = norm_phrase.split_whitespace();
    for &w in window {
        if phrase_words.next() != Some(w) {
            return false;
        }
    }
    phrase_words.next().is_none()
}

pub fn normalize_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_space = true;
    for ch in input.chars() {
        let lower = match ch {
            'Ё' | 'ё' => 'е',
            _ => ch,
        };
        if lower.is_alphanumeric() {
            for lc in lower.to_lowercase() {
                out.push(lc);
            }
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::BindLanguage;
    use crate::models::select_onnx;

    #[test]
    fn matcher_handles_exact_fuzzy_yo_cooldown_and_multilingual() {
        let mut settings = AppSettings::default();
        settings.language = Language::Ru;
        settings.fuzzy_threshold = 0.80;
        settings.cooldown_ms = 400;

        let binds = vec![
            BindEntry {
                id: "b1".into(),
                trigger_type: TriggerType::Speech,
                phrases: vec!["прыжок".into(), "прыгай".into()],
                key: "space".into(),
                enabled: true,
                language: BindLanguage::Ru,
                cooldown_ms: None,
                hold_duration_ms: Some(1800),
                sound_samples: Vec::new(),
                sound_threshold: None,
                threshold: None,
                action_type: ActionType::Key,
                launch_target: None,
                macro_steps: None,
                folder_id: Some(DEFAULT_FOLDER_ID.into()),
                triggers_phase2: false,
                phase_scope: PhaseScope::Both,
                phase2_phrases: None,
            },
            BindEntry {
                id: "b2".into(),
                trigger_type: TriggerType::Speech,
                phrases: vec!["вперед".into()],
                key: "w".into(),
                enabled: true,
                language: BindLanguage::Ru,
                cooldown_ms: None,
                hold_duration_ms: None,
                sound_samples: Vec::new(),
                sound_threshold: None,
                threshold: None,
                action_type: ActionType::Key,
                launch_target: None,
                macro_steps: None,
                folder_id: Some(DEFAULT_FOLDER_ID.into()),
                triggers_phase2: false,
                phase_scope: PhaseScope::Both,
                phase2_phrases: None,
            },
            BindEntry {
                id: "b3".into(),
                trigger_type: TriggerType::Speech,
                phrases: vec!["jump".into()],
                key: "space".into(),
                enabled: true,
                language: BindLanguage::En,
                cooldown_ms: None,
                hold_duration_ms: None,
                sound_samples: Vec::new(),
                sound_threshold: None,
                threshold: None,
                action_type: ActionType::Key,
                launch_target: None,
                macro_steps: None,
                folder_id: Some(DEFAULT_FOLDER_ID.into()),
                triggers_phase2: false,
                phase_scope: PhaseScope::Both,
                phase2_phrases: None,
            },
            BindEntry {
                id: "b-sound".into(),
                trigger_type: TriggerType::Sound,
                phrases: vec!["хлопок".into()],
                key: "f".into(),
                enabled: true,
                language: BindLanguage::All,
                cooldown_ms: None,
                hold_duration_ms: None,
                sound_samples: Vec::new(),
                sound_threshold: Some(0.78),
                threshold: None,
                action_type: ActionType::Key,
                launch_target: None,
                macro_steps: None,
                folder_id: Some(DEFAULT_FOLDER_ID.into()),
                triggers_phase2: false,
                phase_scope: PhaseScope::Both,
                phase2_phrases: None,
            },
            BindEntry {
                id: "b-launch".into(),
                trigger_type: TriggerType::Speech,
                phrases: vec!["запусти кс".into()],
                key: String::new(),
                enabled: true,
                language: BindLanguage::Ru,
                cooldown_ms: Some(400),
                hold_duration_ms: None,
                sound_samples: Vec::new(),
                sound_threshold: None,
                threshold: None,
                action_type: ActionType::Launch,
                launch_target: Some("steam://rungameid/730".into()),
                macro_steps: None,
                folder_id: Some(DEFAULT_FOLDER_ID.into()),
                triggers_phase2: false,
                phase_scope: PhaseScope::Both,
                phase2_phrases: None,
            },
        ];

        let mut matcher = BindMatcher::new(&binds);
        let enabled_folders: HashSet<String> = [DEFAULT_FOLDER_ID.to_string()].into_iter().collect();
        let no_phase2: HashSet<String> = HashSet::new();

        // Sound trigger titles must never fire from speech transcripts
        assert!(matcher
            .match_text("хлопок", &settings, &enabled_folders, &no_phase2)
            .is_none());

        let m1 = matcher
            .match_text("так прыжок", &settings, &enabled_folders, &no_phase2)
            .expect("should match");
        assert_eq!(m1.bind_id, "b1");
        assert_eq!(m1.key, "space");
        assert_eq!(m1.hold_duration_ms, Some(1800));
        assert!(matcher
            .match_text("прыжок", &settings, &enabled_folders, &no_phase2)
            .is_none());

        let m2 = matcher
            .match_text("вперёд!", &settings, &enabled_folders, &no_phase2)
            .expect("yo normalized match");
        assert_eq!(m2.bind_id, "b2");
        assert_eq!(m2.key, "w");

        // Launch bind enforces built-in minimum 5000ms cooldown
        let ml = matcher
            .match_text("запусти кс", &settings, &enabled_folders, &no_phase2)
            .expect("launch bind should match");
        assert_eq!(ml.bind_id, "b-launch");
        assert_eq!(ml.action_type, ActionType::Launch);
        assert_eq!(ml.launch_target.as_deref(), Some("steam://rungameid/730"));
        assert!(matcher
            .match_text("запусти кс", &settings, &enabled_folders, &no_phase2)
            .is_none());
        let cd_until = *matcher.cooldowns.get("b-launch").unwrap();
        assert!(cd_until.saturating_duration_since(Instant::now()) >= Duration::from_millis(4500));

        // Language isolation in monolingual RU mode (GigaAM v2 / KWS)
        assert!(matcher
            .match_text("jump", &settings, &enabled_folders, &no_phase2)
            .is_none());

        // Multilingual engine (Whisper) matches EN binds even when toggle is RU
        settings.local_engine = LocalEngineId::Whisper;
        let m3 = matcher
            .match_text("jump", &settings, &enabled_folders, &no_phase2)
            .expect("whisper matches both languages");
        assert_eq!(m3.bind_id, "b3");

        // Global disable suppresses all binds
        settings.all_binds_disabled = true;
        assert!(matcher
            .match_text("jump", &settings, &enabled_folders, &no_phase2)
            .is_none());
    }

    #[test]
    fn atomic_context_swaps_and_per_bind_threshold_and_duplicate_status() {
        let mut settings = AppSettings::default();
        settings.fuzzy_threshold = 0.70;
        let binds = vec![BindEntry {
            id: "short-bind".into(),
            trigger_type: TriggerType::Speech,
            phrases: vec!["бласт".into()],
            key: "b".into(),
            enabled: true,
            language: BindLanguage::Ru,
            cooldown_ms: Some(500),
            hold_duration_ms: None,
            sound_samples: Vec::new(),
            sound_threshold: None,
            threshold: Some(0.95), // strict individual threshold overrides global 0.70
            action_type: ActionType::Key,
            launch_target: None,
            macro_steps: None,
            folder_id: Some(DEFAULT_FOLDER_ID.into()),
            triggers_phase2: false,
            phase_scope: PhaseScope::Both,
            phase2_phrases: None,
        }];
        let enabled: HashSet<String> = [DEFAULT_FOLDER_ID.to_string()].into_iter().collect();
        let ctx_holder = AtomicContext::new(Arc::new(build_recognition_context(
            false,
            &enabled,
            &HashSet::new(),
            HashSet::new(),
            &binds,
            1,
        )));
        assert_eq!(ctx_holder.load().generation, 1);

        let mut matcher = BindMatcher::new(&binds);
        // "блас" is ~0.80 similarity: passes global 0.70, must be rejected by per-bind 0.95!
        assert!(matcher
            .match_text_with_status("блас", &settings, &enabled, &HashSet::new())
            .is_none());
        // Exact hit is ACCEPTED, immediate repeat is DUPLICATE.
        assert!(matches!(
            matcher.match_text_with_status("бласт", &settings, &enabled, &HashSet::new()),
            Some(MatchOutcome::Accepted(_))
        ));
        assert!(matches!(
            matcher.match_text_with_status("бласт", &settings, &enabled, &HashSet::new()),
            Some(MatchOutcome::Duplicate(_))
        ));

        // Atomic swap increments generation without losing prior readers.
        let old_snap = ctx_holder.load();
        let mut p2 = HashSet::new();
        p2.insert(DEFAULT_FOLDER_ID.to_string());
        ctx_holder.store(Arc::new(build_recognition_context(
            false,
            &enabled,
            &HashSet::new(),
            p2,
            &binds,
            2,
        )));
        assert!(!old_snap.phase2_active.contains(DEFAULT_FOLDER_ID));
        assert!(ctx_holder.load().phase2_active.contains(DEFAULT_FOLDER_ID));
    }

    #[test]
    fn clean_offline_transcript_strips_tags() {
        assert_eq!(
            clean_offline_transcript("<|en|><|NEUTRAL|><|Speech|> hello  world "),
            "hello world"
        );
        assert_eq!(clean_offline_transcript("  прыжок  "), "прыжок");
    }

    #[test]
    fn token_vocabulary_segments_sentencepiece_bpe() {
        let tokens: HashSet<String> = [
            "\u{2581}RE",
            "LOAD",
            "\u{2581}JUMP",
            "J",
            "U",
            "M",
            "P",
        ]
        .into_iter()
        .map(str::to_string)
        .collect();

        let vocab = TokenVocabulary {
            tokens,
            uses_sentencepiece_space: true,
            prefer_uppercase: true,
        };

        assert_eq!(vocab.tokenize_phrase("reload").as_deref(), Some("\u{2581}RE LOAD"));
        assert_eq!(vocab.tokenize_phrase("jump").as_deref(), Some("\u{2581}JUMP"));
        assert!(vocab.tokenize_phrase("прыжок").is_none());
    }

    #[test]
    fn kws_creates_cleanly_with_ru_model_if_present() {
        let ru_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("models").join("ru");
        if !ru_dir.join("tokens.txt").is_file() {
            return;
        }
        let files = ResolvedTransducerFiles {
            encoder: ru_dir.join("encoder.int8.onnx"),
            decoder: ru_dir.join("decoder.onnx"),
            joiner: ru_dir.join("joiner.int8.onnx"),
            tokens: ru_dir.join("tokens.txt"),
        };
        let vocab = TokenVocabulary::load(&files.tokens).expect("load ru tokens");
        let test_binds = vec![
            BindEntry {
                id: "b-multi".into(),
                trigger_type: TriggerType::Speech,
                phrases: vec!["первый скилл".into(), "прыжок".into()],
                key: "1".into(),
                enabled: true,
                language: BindLanguage::All,
                cooldown_ms: None,
                hold_duration_ms: None,
                sound_samples: Vec::new(),
                sound_threshold: None,
                threshold: None,
                action_type: ActionType::Key,
                launch_target: None,
                macro_steps: None,
                folder_id: Some(DEFAULT_FOLDER_ID.into()),
                triggers_phase2: false,
                phase_scope: PhaseScope::Both,
                phase2_phrases: None,
            },
            BindEntry {
                id: "b-en-oov".into(),
                trigger_type: TriggerType::Speech,
                phrases: vec!["ultimate jump".into(), "123".into()],
                key: "2".into(),
                enabled: true,
                language: BindLanguage::All,
                cooldown_ms: None,
                hold_duration_ms: None,
                sound_samples: Vec::new(),
                sound_threshold: None,
                threshold: None,
                action_type: ActionType::Key,
                launch_target: None,
                macro_steps: None,
                folder_id: Some(DEFAULT_FOLDER_ID.into()),
                triggers_phase2: false,
                phase_scope: PhaseScope::Both,
                phase2_phrases: None,
            },
        ];
        let buf = build_kws_keywords_buf(&vocab, Language::Ru, &test_binds, 2.0);
        assert!(
            buf.contains("@первый_скилл"),
            "Multi-word @ tag must use underscores instead of spaces: {buf}"
        );
        assert!(!buf.contains("@первый скилл"));
        assert!(!buf.contains("ultimate") && !buf.contains("123"));

        let spotter = LocalKwsEngine::create_spotter(&files, &buf, 2.0, true);
        assert!(
            spotter.is_ok(),
            "KeywordSpotter must initialize cleanly with RU transducer multi-word & filtered binds: {:?}",
            spotter.err()
        );
        assert_eq!(clean_kws_keyword("@первый_скилл"), "первый скилл");
    }

    #[test]
    fn select_onnx_distinguishes_int8_and_fp32_with_left_128_priority() {
        let files = vec![
            PathBuf::from("encoder-epoch-99-avg-1-chunk-16-left-64.int8.onnx"),
            PathBuf::from("encoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx"),
            PathBuf::from("encoder-epoch-99-avg-1-chunk-16-left-64.onnx"),
            PathBuf::from("encoder-epoch-99-avg-1-chunk-16-left-128.onnx"),
        ];

        assert_eq!(
            select_onnx(&files, "encoder", false).unwrap().file_name().unwrap(),
            "encoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx"
        );
        assert_eq!(
            select_onnx(&files, "encoder", true).unwrap().file_name().unwrap(),
            "encoder-epoch-99-avg-1-chunk-16-left-128.onnx"
        );
    }

    #[test]
    fn bind_matcher_allows_non_overlapping_repeated_words_and_blocks_overlaps() {
        let mut settings = AppSettings::default();
        settings.cooldown_ms = 0;
        let binds = vec![BindEntry {
            id: "blast".into(),
            trigger_type: TriggerType::Speech,
            phrases: vec!["бласт".into(), "бластик".into()],
            key: "b".into(),
            enabled: true,
            language: BindLanguage::Ru,
            cooldown_ms: Some(500),
            hold_duration_ms: None,
            sound_samples: Vec::new(),
            sound_threshold: None,
            threshold: None,
            action_type: ActionType::Key,
            launch_target: None,
            macro_steps: None,
            folder_id: Some(DEFAULT_FOLDER_ID.into()),
            triggers_phase2: false,
            phase_scope: PhaseScope::Both,
            phase2_phrases: None,
        }];
        let enabled: HashSet<String> = [DEFAULT_FOLDER_ID.to_string()].into_iter().collect();
        let p2: HashSet<String> = HashSet::new();

        // 1. Without explicit per-bind cooldown (cooldown_ms = None) even when global default is 400 ms:
        //    KWS allows non-overlapping back-to-back repeats ("бласт бласт") and blocks overlapping spans.
        let mut settings_global_cd = AppSettings::default();
        settings_global_cd.cooldown_ms = 400;
        let mut no_explicit_cd_binds = binds.clone();
        no_explicit_cd_binds[0].cooldown_ms = None;
        let mut no_cd_matcher = BindMatcher::new(&no_explicit_cd_binds);
        assert!(matches!(
            no_cd_matcher.match_text_with_span("бласт", &settings_global_cd, &enabled, &p2, Some((0, 4800))),
            Some(MatchOutcome::Accepted(_))
        ));
        assert!(matches!(
            no_cd_matcher.match_text_with_span("бласт", &settings_global_cd, &enabled, &p2, Some((3200, 6400))),
            Some(MatchOutcome::Duplicate(_))
        ));
        assert!(matches!(
            no_cd_matcher.match_text_with_span("бласт", &settings_global_cd, &enabled, &p2, Some((4800, 9600))),
            Some(MatchOutcome::Accepted(_))
        ));

        // 2. With explicit per-bind cooldown_ms = Some(500), KWS fires once and marks repeat DUPLICATE.
        let mut explicit_cd_matcher = BindMatcher::new(&binds);
        assert!(matches!(
            explicit_cd_matcher.match_text_with_span("бласт", &settings_global_cd, &enabled, &p2, Some((0, 4800))),
            Some(MatchOutcome::Accepted(_))
        ));
        assert!(matches!(
            explicit_cd_matcher.match_text_with_span("бласт", &settings_global_cd, &enabled, &p2, Some((4800, 9600))),
            Some(MatchOutcome::Duplicate(_))
        ));
    }

    #[test]
    fn bind_matcher_matches_multiple_commands_in_one_phrase() {
        let mut settings = AppSettings::default();
        settings.language = Language::Ru;
        settings.cooldown_ms = 400;
        let mk = |id: &str, phrases: Vec<&str>, key: &str| BindEntry {
            id: id.into(),
            trigger_type: TriggerType::Speech,
            phrases: phrases.into_iter().map(str::to_string).collect(),
            key: key.into(),
            enabled: true,
            language: BindLanguage::Ru,
            cooldown_ms: None,
            hold_duration_ms: None,
            sound_samples: Vec::new(),
            sound_threshold: None,
            threshold: None,
            action_type: ActionType::Key,
            launch_target: None,
            macro_steps: None,
            folder_id: Some(DEFAULT_FOLDER_ID.into()),
            triggers_phase2: false,
            phase_scope: PhaseScope::Both,
            phase2_phrases: None,
        };
        let binds = vec![
            mk("jump", vec!["прыжок"], "space"),
            mk("reload", vec!["перезарядка"], "r"),
            mk("first_skill", vec!["первый скилл"], "1"),
            mk("skill", vec!["скилл"], "2"),
        ];
        let enabled: HashSet<String> = [DEFAULT_FOLDER_ID.to_string()].into_iter().collect();
        let p2: HashSet<String> = HashSet::new();
        let mut matcher = BindMatcher::new(&binds);

        // Two distinct commands in one phrase fire left-to-right.
        let hits = matcher.match_all_text_with_span("прыжок перезарядка", &settings, &enabled, &p2, None);
        let ids: Vec<&str> = hits
            .iter()
            .filter_map(|o| match o {
                MatchOutcome::Accepted(m) => Some(m.bind_id.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(ids, vec!["jump", "reload"]);

        // Immediate repeat marks both as DUPLICATE (per-bind cooldown).
        let dups = matcher.match_all_text_with_span("прыжок перезарядка", &settings, &enabled, &p2, None);
        assert_eq!(dups.len(), 2);
        assert!(dups.iter().all(|o| matches!(o, MatchOutcome::Duplicate(_))));

        // Multi-word phrase wins over overlapping shorter single-word phrase.
        let overlap_hits = matcher.match_all_text_with_span("первый скилл", &settings, &enabled, &p2, None);
        let overlap_ids: Vec<&str> = overlap_hits
            .iter()
            .filter_map(|o| match o {
                MatchOutcome::Accepted(m) => Some(m.bind_id.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(overlap_ids, vec!["first_skill"]);

        // Order follows spoken left-to-right order regardless of bind list order.
        let mut m2 = BindMatcher::new(&binds);
        let rev_hits = m2.match_all_text_with_span("перезарядка первый скилл прыжок", &settings, &enabled, &p2, None);
        let rev_ids: Vec<&str> = rev_hits
            .iter()
            .filter_map(|o| match o {
                MatchOutcome::Accepted(m) => Some(m.bind_id.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(rev_ids, vec!["reload", "first_skill", "jump"]);
    }

    #[test]
    fn tone_unconsumed_suffix_tracks_partial_and_multiword_progress() {
        assert_eq!(
            unconsumed_suffix_from("первый скилл", 0),
            ("первый скилл".to_string(), 0)
        );
        assert_eq!(
            unconsumed_suffix_from("прыжок перезарядка", 1),
            ("перезарядка".to_string(), 1)
        );
        assert_eq!(
            unconsumed_suffix_from("прыжок перезарядка", 2),
            (String::new(), 2)
        );
        // CTC shrink guard
        assert_eq!(unconsumed_suffix_from("прыжок", 3), (String::new(), 1));
    }

    #[test]
    fn tone_creates_cleanly_with_ru_model_if_present() {
        let model_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("models")
            .join("t_one")
            .join("ru")
            .join("fp32");
        if !model_dir.join("model.onnx").is_file() || !model_dir.join("tokens.txt").is_file() {
            return;
        }
        let files = ResolvedSingleModelFiles {
            model: model_dir.join("model.onnx"),
            tokens: model_dir.join("tokens.txt"),
        };
        let rec = LocalToneEngine::create_recognizer(&files, true);
        assert!(rec.is_ok(), "T-one recognizer must initialize cleanly: {:?}", rec.err());
    }

    #[test]
    fn kws_selects_adaptive_silence_flush_threshold() {
        let single_word_buf = "▁прыж ок :2.00 #0.25 @прыжок\n▁хил :2.00 #0.25 @хил";
        assert_eq!(select_kws_silence_flush_ms(single_word_buf), 120);

        let multi_word_buf = "▁прыж ок :2.00 #0.25 @прыжок\n▁открой ▁карту :2.00 #0.25 @открой_карту";
        assert_eq!(select_kws_silence_flush_ms(multi_word_buf), 230);
    }

    #[test]
    fn tone_back_to_back_commands_within_200ms_both_fire() {
        let mut settings = AppSettings::default();
        settings.language = Language::Ru;
        settings.cooldown_ms = 400;
        let mk = |id: &str, phrase: &str, key: &str| BindEntry {
            id: id.into(),
            trigger_type: TriggerType::Speech,
            phrases: vec![phrase.into()],
            key: key.into(),
            enabled: true,
            language: BindLanguage::Ru,
            cooldown_ms: None,
            hold_duration_ms: None,
            sound_samples: Vec::new(),
            sound_threshold: None,
            threshold: None,
            action_type: ActionType::Key,
            launch_target: None,
            macro_steps: None,
            folder_id: Some(DEFAULT_FOLDER_ID.into()),
            triggers_phase2: false,
            phase_scope: PhaseScope::Both,
            phase2_phrases: None,
        };
        let binds = vec![mk("jump", "прыжок", "space"), mk("reload", "перезарядка", "r")];
        let enabled: HashSet<String> = [DEFAULT_FOLDER_ID.to_string()].into_iter().collect();
        let p2: HashSet<String> = HashSet::new();
        let mut matcher = BindMatcher::new(&binds);

        let tone_tr = |text: &str| SttTranscript {
            text: text.to_string(),
            is_final: false,
            latency_ms: 50,
            utterance_ms: Some(150),
            should_reset_on_match: false,
            span: None,
            ptt_gen: None,
            sent_at: None,
            wait_ms: Some(0),
            infer_ms: Some(50),
            disable_global_guard: true,
        };

        // 1. T-one emits partial "прыжок" -> global 200 ms guard MUST be bypassed.
        let mut consumed = 0usize;
        let tr1 = tone_tr(&unconsumed_suffix_from("прыжок", consumed).0);
        assert!(!should_apply_global_speech_guard(&tr1));
        let (o1, end1) = matcher.match_all_text_with_span_and_end(
            &tr1.text,
            &settings,
            &enabled,
            &p2,
            &HashSet::new(),
            None,
        );
        assert!(matches!(o1.as_slice(), [MatchOutcome::Accepted(m)] if m.bind_id == "jump"));
        consumed += end1;

        // 2. < 200 ms later, partial updates to "прыжок перезарядка" -> only suffix "перезарядка"
        //    is checked, and global guard does NOT suppress it.
        let (s2, c2) = unconsumed_suffix_from("прыжок перезарядка", consumed);
        consumed = c2;
        let tr2 = tone_tr(&s2);
        assert!(!should_apply_global_speech_guard(&tr2));
        let (o2, end2) = matcher.match_all_text_with_span_and_end(
            &tr2.text,
            &settings,
            &enabled,
            &p2,
            &HashSet::new(),
            None,
        );
        assert!(matches!(o2.as_slice(), [MatchOutcome::Accepted(m)] if m.bind_id == "reload"));
        consumed += end2;

        // 3. Repeated partial update "прыжок перезарядка" produces empty suffix (no duplicate fire).
        let (s3, _) = unconsumed_suffix_from("прыжок перезарядка", consumed);
        assert!(s3.is_empty());
    }

    #[test]
    fn awakening_phase_scope_respects_keep_base_binds_active() {
        let mut settings = AppSettings::default();
        settings.language = Language::Ru;
        settings.all_binds_disabled = false;
        settings.cooldown_ms = 0;

        let make_bind = |id: &str, phrase: &str, key: &str, scope: PhaseScope| BindEntry {
            id: id.to_string(),
            trigger_type: TriggerType::Speech,
            phrases: vec![phrase.to_string()],
            key: key.to_string(),
            enabled: true,
            language: BindLanguage::Ru,
            cooldown_ms: None,
            hold_duration_ms: None,
            sound_samples: Vec::new(),
            sound_threshold: None,
            threshold: None,
            action_type: ActionType::Key,
            launch_target: None,
            macro_steps: None,
            folder_id: Some("invoker".to_string()),
            triggers_phase2: false,
            phase_scope: scope,
            phase2_phrases: None,
        };

        let binds = vec![
            make_bind("base", "торнадо", "q", PhaseScope::Phase1),
            make_bind("awakened", "метеор", "e", PhaseScope::Phase2),
            make_bind("always", "бкб", "b", PhaseScope::Both),
        ];
        let mut matcher = BindMatcher::new(&binds);
        let enabled: HashSet<String> = ["invoker".to_string()].into_iter().collect();
        let no_p2: HashSet<String> = HashSet::new();
        let p2: HashSet<String> = ["invoker".to_string()].into_iter().collect();
        let no_keep: HashSet<String> = HashSet::new();
        let keep: HashSet<String> = ["invoker".to_string()].into_iter().collect();

        // Phase 1 active: base + always fire; awakened does not.
        let (hits, _) = matcher.match_all_text_with_span_and_end(
            "торнадо метеор бкб",
            &settings,
            &enabled,
            &no_p2,
            &no_keep,
            None,
        );
        let ids: Vec<String> = hits
            .into_iter()
            .filter_map(|o| match o {
                MatchOutcome::Accepted(m) => Some(m.bind_id),
                _ => None,
            })
            .collect();
        assert_eq!(ids, vec!["base", "always"]);

        // Phase 2 active with keep_base_binds_active = false: base is hidden, awakened + always fire.
        matcher.clear_spans();
        let (hits_hide, _) = matcher.match_all_text_with_span_and_end(
            "торнадо метеор бкб",
            &settings,
            &enabled,
            &p2,
            &no_keep,
            None,
        );
        let ids_hide: Vec<String> = hits_hide
            .into_iter()
            .filter_map(|o| match o {
                MatchOutcome::Accepted(m) => Some(m.bind_id),
                _ => None,
            })
            .collect();
        assert_eq!(ids_hide, vec!["awakened", "always"]);

        // Phase 2 active with keep_base_binds_active = true: base + awakened + always all fire.
        matcher.clear_spans();
        let (hits_keep, _) = matcher.match_all_text_with_span_and_end(
            "торнадо метеор бкб",
            &settings,
            &enabled,
            &p2,
            &keep,
            None,
        );
        let ids_keep: Vec<String> = hits_keep
            .into_iter()
            .filter_map(|o| match o {
                MatchOutcome::Accepted(m) => Some(m.bind_id),
                _ => None,
            })
            .collect();
        assert_eq!(ids_keep, vec!["base", "awakened", "always"]);
    }
}

/// Runs a selected WAV file through the active engine in 10 ms chunks WITHOUT pressing
/// any keys, launching apps, or mutating live Phase 2 state (dry-run calibration mode).
pub fn run_wav_dry_run(
    app: &AppHandle,
    app_data_dir: &Path,
    model_roots: &[PathBuf],
    wav_path: &Path,
    settings: &AppSettings,
    folders: &[BindFolder],
    binds: &[BindEntry],
    phase2_active: &HashSet<String>,
) -> Result<WavDryRunSummary, String> {
    let t_total = Instant::now();
    let samples = crate::sound_trigger::load_wav_file_resampled_16k(wav_path)?;
    let duration_ms = ((samples.len() as u64) * 1000) / (TARGET_SAMPLE_RATE as u64);
    let file_name = wav_path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| wav_path.display().to_string());

    let enabled_folders = enabled_folder_ids(folders);
    let keep_base_folders = keep_base_folder_ids(folders);
    let mut accepted_count = 0usize;
    let mut duplicate_count = 0usize;
    let mut best_dtw_name: Option<String> = None;
    let mut best_dtw_score = 0.0f32;
    let mut dtw_templates_loaded = 0usize;
    let base_ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let emit_dry_event = |bind_id: String,
                          trigger_kind: TriggerType,
                          action_type: ActionType,
                          launch_target: Option<String>,
                          phrase: String,
                          matched_text: String,
                          key: String,
                          score: f64,
                          latency_ms: u64,
                          utterance_ms: Option<u64>,
                          engine: String,
                          status: &'static str,
                          offset_ms: u64| {
        let _ = app.emit(
            "key_triggered",
            KeyTriggeredEvent {
                bind_id,
                trigger_kind,
                action_type,
                launch_target,
                phrase,
                matched_text,
                key,
                score,
                latency_ms,
                utterance_ms,
                engine,
                status,
                timestamp_ms: base_ts + offset_ms,
            },
        );
    };

    let engine_label = if settings.recognition_priority == RecognitionPriority::SoundOnly {
        let mut sound_engine = SoundTriggerEngine::new(app_data_dir, model_roots, binds);
        dtw_templates_loaded = sound_engine.trigger_count();
        let mut thresholds = HashMap::new();
        for b in binds {
            if b.trigger_type == TriggerType::Sound {
                if let Some(t) = b.threshold.or(b.sound_threshold) {
                    thresholds.insert(
                        b.id.clone(),
                        t.clamp(crate::sound_trigger::MIN_SOUND_THRESHOLD, 0.98),
                    );
                }
            }
        }
        let mut denoiser = CausalDenoiser::new(TARGET_SAMPLE_RATE);
        let mut denoised_buf = Vec::<f32>::with_capacity(FRAME_HOP_SAMPLES);

        for (idx, chunk) in samples.chunks(FRAME_HOP_SAMPLES).enumerate() {
            let offset_ms = ((idx as u64) * (FRAME_HOP_SAMPLES as u64) * 1000) / (TARGET_SAMPLE_RATE as u64);
            let frame: &[f32] = if settings.noise_suppression_enabled {
                denoiser.process_frame(chunk, &mut denoised_buf);
                denoised_buf.as_slice()
            } else {
                chunk
            };
            let hits = sound_engine.process_streaming(
                frame,
                false,
                &enabled_folders,
                phase2_active,
                &keep_base_folders,
                &thresholds,
                true,
                true,
            );
            for sm in hits {
                if sm.status == "ACCEPTED" {
                    accepted_count += 1;
                } else {
                    duplicate_count += 1;
                }
                let key_lbl = match sm.action_type {
                    ActionType::Key => sm.key,
                    ActionType::Macro => format_macro_label(sm.macro_steps.as_deref().unwrap_or(&[])),
                    ActionType::Launch => format_launch_label(sm.launch_target.as_deref().unwrap_or("")),
                };
                emit_dry_event(
                    sm.bind_id,
                    TriggerType::Sound,
                    sm.action_type,
                    sm.launch_target,
                    sm.name,
                    sm.matched_label,
                    key_lbl,
                    sm.score,
                    sm.latency_ms,
                    Some(sm.utterance_ms),
                    "WAV Test · Online DTW".to_string(),
                    sm.status,
                    offset_ms,
                );
            }
        }
        let (name, score) = sound_engine.take_window_best();
        best_dtw_name = name;
        best_dtw_score = score;
        "Online DTW".to_string()
    } else if settings.stt_mode == SttMode::Local {
        let mut local_settings = settings.clone();
        local_settings.all_binds_disabled = false;
        let mut eng = build_local_engine(app_data_dir, model_roots, &local_settings, binds)?;
        let label = eng.name().to_string();
        let mut matcher = BindMatcher::new(binds);
        let mut denoiser = CausalDenoiser::new(TARGET_SAMPLE_RATE);
        let mut denoised_buf = Vec::<f32>::with_capacity(FRAME_HOP_SAMPLES);

        let now = Instant::now();
        for (idx, chunk) in samples.chunks(FRAME_HOP_SAMPLES).enumerate() {
            let offset_ms = ((idx as u64) * (FRAME_HOP_SAMPLES as u64) * 1000) / (TARGET_SAMPLE_RATE as u64);
            let frame: &[f32] = if local_settings.noise_suppression_enabled {
                denoiser.process_frame(chunk, &mut denoised_buf);
                denoised_buf.as_slice()
            } else {
                chunk
            };
            let rms = crate::audio::compute_rms(frame);
            let above_gate = rms >= local_settings.noise_gate_rms;
            if let Ok(transcripts) = eng.process_chunk(frame, above_gate, now) {
                for tr in transcripts {
                    if tr.text.trim().is_empty() {
                        continue;
                    }
                    let (outcomes, max_end_word) = matcher.match_all_text_with_span_and_end(
                        &tr.text,
                        &local_settings,
                        &enabled_folders,
                        phase2_active,
                        &keep_base_folders,
                        tr.span,
                    );
                    if max_end_word > 0 {
                        eng.advance_consumed_words(max_end_word);
                    }
                    for outcome in outcomes {
                        let (matched, status) = match outcome {
                            MatchOutcome::Accepted(m) => {
                                accepted_count += 1;
                                (m, "ACCEPTED")
                            }
                            MatchOutcome::Duplicate(m) => {
                                duplicate_count += 1;
                                (m, "DUPLICATE")
                            }
                        };
                        let key_lbl = match matched.action_type {
                            ActionType::Key => matched.key,
                            ActionType::Macro => format_macro_label(matched.macro_steps.as_deref().unwrap_or(&[])),
                            ActionType::Launch => format_launch_label(matched.launch_target.as_deref().unwrap_or("")),
                        };
                        emit_dry_event(
                            matched.bind_id,
                            TriggerType::Speech,
                            matched.action_type,
                            matched.launch_target,
                            matched.phrase,
                            tr.text.clone(),
                            key_lbl,
                            matched.score,
                            tr.latency_ms,
                            tr.utterance_ms,
                            format!("WAV Test · {label}"),
                            status,
                            offset_ms,
                        );
                    }
                }
            }
        }
        // Flush trailing silence (~400 ms) so VAD-based engines (GigaAM/Parakeet/Whisper) finalize the last word.
        let tail_silence = [0.0f32; FRAME_HOP_SAMPLES];
        let base_offset = duration_ms;
        for j in 0..45u64 {
            if let Ok(transcripts) = eng.process_chunk(&tail_silence, false, now) {
                for tr in transcripts {
                    if tr.text.trim().is_empty() {
                        continue;
                    }
                    let (outcomes, max_end_word) = matcher.match_all_text_with_span_and_end(
                        &tr.text,
                        &local_settings,
                        &enabled_folders,
                        phase2_active,
                        &keep_base_folders,
                        tr.span,
                    );
                    if max_end_word > 0 {
                        eng.advance_consumed_words(max_end_word);
                    }
                    for outcome in outcomes {
                        let (matched, status) = match outcome {
                            MatchOutcome::Accepted(m) => {
                                accepted_count += 1;
                                (m, "ACCEPTED")
                            }
                            MatchOutcome::Duplicate(m) => {
                                duplicate_count += 1;
                                (m, "DUPLICATE")
                            }
                        };
                        let key_lbl = match matched.action_type {
                            ActionType::Key => matched.key,
                            ActionType::Macro => format_macro_label(matched.macro_steps.as_deref().unwrap_or(&[])),
                            ActionType::Launch => format_launch_label(matched.launch_target.as_deref().unwrap_or("")),
                        };
                        emit_dry_event(
                            matched.bind_id,
                            TriggerType::Speech,
                            matched.action_type,
                            matched.launch_target,
                            matched.phrase,
                            tr.text.clone(),
                            key_lbl,
                            matched.score,
                            tr.latency_ms,
                            tr.utterance_ms,
                            format!("WAV Test · {label}"),
                            status,
                            base_offset + j * 10,
                        );
                    }
                }
            }
        }
        label
    } else {
        return Err(if settings.ui_language.as_deref() == Some("en") {
            "WAV dry-run tester works with local engines (Instant DTW, Fast Words KWS, Accurate GigaAM/Whisper).".to_string()
        } else {
            "Тестер по WAV работает с локальными движками (Instant DTW, Fast Words KWS, Accurate GigaAM/Whisper).".to_string()
        });
    };

    Ok(WavDryRunSummary {
        file_name,
        duration_ms,
        accepted_count,
        duplicate_count,
        elapsed_ms: t_total.elapsed().as_millis() as u64,
        engine_label,
        best_dtw_name,
        best_dtw_score,
        dtw_templates_loaded,
    })
}
