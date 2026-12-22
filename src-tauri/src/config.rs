use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    Ru,
    En,
}

impl Language {
    pub fn as_str(&self) -> &'static str {
        match self {
            Language::Ru => "ru",
            Language::En => "en",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum BindLanguage {
    Ru,
    En,
    All,
}

impl BindLanguage {
    pub fn matches(&self, lang: Language) -> bool {
        match (self, lang) {
            (BindLanguage::All, _) => true,
            (BindLanguage::Ru, Language::Ru) => true,
            (BindLanguage::En, Language::En) => true,
            _ => false,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SttMode {
    Local,
    Groq,
    Deepgram,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TriggerType {
    Speech,
    Sound,
}

impl Default for TriggerType {
    fn default() -> Self {
        TriggerType::Speech
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ActionType {
    Key,
    Macro,
    Launch,
}

impl Default for ActionType {
    fn default() -> Self {
        ActionType::Key
    }
}

pub const DEFAULT_MACRO_HOLD_MIN_MS: u64 = 22;
pub const DEFAULT_MACRO_DELAY_MIN_MS: u64 = 25;
pub const MAX_MACRO_STEPS: usize = 64;

fn default_macro_hold_min() -> u64 {
    DEFAULT_MACRO_HOLD_MIN_MS
}

fn default_macro_delay_min() -> u64 {
    DEFAULT_MACRO_DELAY_MIN_MS
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MacroStep {
    pub key: String,
    #[serde(default = "default_macro_hold_min", alias = "hold_ms")]
    pub hold_ms: u64,
    #[serde(default, alias = "hold_max_ms")]
    pub hold_max_ms: Option<u64>,
    #[serde(default = "default_macro_delay_min", alias = "delay_after_ms")]
    pub delay_after_ms: u64,
    #[serde(default, alias = "delay_after_max_ms")]
    pub delay_after_max_ms: Option<u64>,
}

pub fn format_macro_label(steps: &[MacroStep]) -> String {
    steps
        .iter()
        .map(|s| s.key.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" → ")
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RecognitionPriority {
    SpeechFirst,
    SoundFirst,
    SpeechOnly,
    SoundOnly,
}

impl RecognitionPriority {
    pub fn speech_enabled(&self) -> bool {
        matches!(
            self,
            RecognitionPriority::SpeechFirst
                | RecognitionPriority::SoundFirst
                | RecognitionPriority::SpeechOnly
        )
    }

    pub fn sound_enabled(&self) -> bool {
        matches!(
            self,
            RecognitionPriority::SpeechFirst
                | RecognitionPriority::SoundFirst
                | RecognitionPriority::SoundOnly
        )
    }
}

impl Default for RecognitionPriority {
    fn default() -> Self {
        RecognitionPriority::SpeechFirst
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum LocalEngineId {
    GigaamParakeet,
    #[serde(rename = "gigaam_v4")]
    GigaAmV4,
    #[serde(rename = "t_one")]
    Tone,
    Kws,
    Whisper,
}

impl<'de> Deserialize<'de> for LocalEngineId {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let raw = String::deserialize(deserializer)?;
        match raw.trim().to_ascii_lowercase().as_str() {
            "gigaam_parakeet" => Ok(LocalEngineId::GigaamParakeet),
            "gigaam_v4" | "gigaamv4" => Ok(LocalEngineId::GigaAmV4),
            "t_one" | "tone" => Ok(LocalEngineId::Tone),
            "kws" => Ok(LocalEngineId::Kws),
            "whisper" => Ok(LocalEngineId::Whisper),
            _ => Ok(LocalEngineId::GigaamParakeet),
        }
    }
}

impl LocalEngineId {
    pub const ALL: [LocalEngineId; 5] = [
        LocalEngineId::GigaamParakeet,
        LocalEngineId::GigaAmV4,
        LocalEngineId::Tone,
        LocalEngineId::Kws,
        LocalEngineId::Whisper,
    ];

    pub fn as_str(&self) -> &'static str {
        match self {
            LocalEngineId::GigaamParakeet => "gigaam_parakeet",
            LocalEngineId::GigaAmV4 => "gigaam_v4",
            LocalEngineId::Tone => "t_one",
            LocalEngineId::Kws => "kws",
            LocalEngineId::Whisper => "whisper",
        }
    }

    pub fn from_str(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "gigaam_parakeet" => Some(LocalEngineId::GigaamParakeet),
            "gigaam_v4" | "gigaamv4" => Some(LocalEngineId::GigaAmV4),
            "t_one" | "tone" => Some(LocalEngineId::Tone),
            "kws" => Some(LocalEngineId::Kws),
            "whisper" => Some(LocalEngineId::Whisper),
            _ => None,
        }
    }

    pub fn needs_vad(&self) -> bool {
        matches!(
            self,
            LocalEngineId::GigaamParakeet | LocalEngineId::GigaAmV4 | LocalEngineId::Whisper
        )
    }

    pub fn is_multilingual(&self) -> bool {
        matches!(self, LocalEngineId::GigaAmV4 | LocalEngineId::Whisper)
    }

    pub fn is_russian_only(&self) -> bool {
        matches!(self, LocalEngineId::Tone)
    }
}

pub fn default_engine_precisions() -> HashMap<String, String> {
    let mut map = HashMap::new();
    for eng in LocalEngineId::ALL {
        let prec = if eng == LocalEngineId::Tone {
            "fp32"
        } else {
            "int8"
        };
        map.insert(eng.as_str().to_string(), prec.to_string());
    }
    map
}

pub const DEFAULT_FOLDER_ID: &str = "general";

fn default_true() -> bool {
    true
}

fn default_phase2_duration_sec() -> u64 {
    45
}

fn default_phase2_reset_hotkey() -> String {
    "f8".to_string()
}

fn default_hold_to_listen_key() -> String {
    "f9".to_string()
}

fn default_discord_ptt_key() -> String {
    "v".to_string()
}

fn default_emergency_stop_hotkey() -> String {
    "f10".to_string()
}

pub const DEFAULT_VAD_MIN_SILENCE_SEC: f32 = 0.15;

fn default_vad_min_silence_sec() -> f32 {
    DEFAULT_VAD_MIN_SILENCE_SEC
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ListenMode {
    Always,
    HoldToListen,
}

impl Default for ListenMode {
    fn default() -> Self {
        ListenMode::Always
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Phase2Mode {
    Timer,
    Infinite,
}

impl Default for Phase2Mode {
    fn default() -> Self {
        Phase2Mode::Timer
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PhaseScope {
    Both,
    Phase1,
    Phase2,
}

impl Default for PhaseScope {
    fn default() -> Self {
        PhaseScope::Both
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BindFolder {
    pub id: String,
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default, alias = "icon_url")]
    pub icon_url: Option<String>,
    #[serde(default, alias = "phase2_mode")]
    pub phase2_mode: Phase2Mode,
    #[serde(default = "default_phase2_duration_sec", alias = "phase2_duration_sec")]
    pub phase2_duration_sec: u64,
    #[serde(default, alias = "keep_base_binds_active")]
    pub keep_base_binds_active: bool,
}

impl BindFolder {
    pub fn default_general(ui_en: bool) -> Self {
        Self {
            id: DEFAULT_FOLDER_ID.to_string(),
            name: if ui_en {
                "General".to_string()
            } else {
                "Общие".to_string()
            },
            enabled: true,
            icon_url: None,
            phase2_mode: Phase2Mode::Timer,
            phase2_duration_sec: default_phase2_duration_sec(),
            keep_base_binds_active: false,
        }
    }
}

/// Disables every folder in the config and clears the global `all_binds_disabled` flag
/// so the user can re-enable any single folder in one click.
pub fn disable_all_folders_in_config(cfg: &mut AppConfig) {
    for folder in &mut cfg.folders {
        folder.enabled = false;
    }
    cfg.settings.all_binds_disabled = false;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedFolderBundle {
    pub folder: BindFolder,
    pub binds: Vec<BindEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BindEntry {
    pub id: String,
    #[serde(default, alias = "trigger_type")]
    pub trigger_type: TriggerType,
    #[serde(default)]
    pub phrases: Vec<String>,
    pub key: String,
    pub enabled: bool,
    pub language: BindLanguage,
    #[serde(default, alias = "cooldown_ms")]
    pub cooldown_ms: Option<u64>,
    #[serde(default, alias = "hold_duration_ms")]
    pub hold_duration_ms: Option<u64>,
    #[serde(default, alias = "sound_samples")]
    pub sound_samples: Vec<String>,
    #[serde(default, alias = "sound_threshold")]
    pub sound_threshold: Option<f32>,
    #[serde(default)]
    pub threshold: Option<f32>,
    #[serde(default, alias = "action_type")]
    pub action_type: ActionType,
    #[serde(default, alias = "launch_target")]
    pub launch_target: Option<String>,
    #[serde(default, alias = "macro_steps")]
    pub macro_steps: Option<Vec<MacroStep>>,
    #[serde(default, alias = "folder_id")]
    pub folder_id: Option<String>,
    #[serde(default, alias = "triggers_phase2")]
    pub triggers_phase2: bool,
    #[serde(default, alias = "phase_scope")]
    pub phase_scope: PhaseScope,
    #[serde(default, alias = "phase2_phrases")]
    pub phase2_phrases: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct AppSettings {
    #[serde(alias = "ui_language")]
    pub ui_language: Option<String>,
    pub language: Language,
    pub stt_mode: SttMode,
    #[serde(alias = "local_engine")]
    pub local_engine: LocalEngineId,
    #[serde(alias = "engine_precisions")]
    pub engine_precisions: HashMap<String, String>,
    pub input_device: Option<String>,
    pub noise_gate_rms: f32,
    #[serde(default, alias = "noise_suppression_enabled")]
    pub noise_suppression_enabled: bool,
    pub hotwords_score: f32,
    pub cooldown_ms: u64,
    pub key_hold_ms: u64,
    pub fuzzy_threshold: f32,
    pub minimize_to_tray: bool,
    pub simple_glass: bool,
    #[serde(alias = "startup_animation")]
    pub startup_animation: bool,
    pub groq_api_key: String,
    pub groq_base_url: String,
    pub groq_model: String,
    pub groq_vad_silence_ms: u64,
    pub deepgram_api_key: String,
    pub deepgram_model: String,
    #[serde(default, alias = "recognition_priority")]
    pub recognition_priority: RecognitionPriority,
    #[serde(default, alias = "all_binds_disabled")]
    pub all_binds_disabled: bool,
    #[serde(default = "default_phase2_reset_hotkey", alias = "phase2_reset_hotkey")]
    pub phase2_reset_hotkey: String,
    #[serde(default, alias = "listen_mode")]
    pub listen_mode: ListenMode,
    #[serde(default = "default_hold_to_listen_key", alias = "hold_to_listen_key")]
    pub hold_to_listen_key: String,
    #[serde(default, alias = "discord_ptt_suppression")]
    pub discord_ptt_suppression: bool,
    #[serde(default = "default_discord_ptt_key", alias = "discord_ptt_key")]
    pub discord_ptt_key: String,
    #[serde(default = "default_emergency_stop_hotkey", alias = "emergency_stop_hotkey")]
    pub emergency_stop_hotkey: String,
    #[serde(default = "default_vad_min_silence_sec", alias = "vad_min_silence_sec")]
    pub vad_min_silence_sec: f32,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            ui_language: None,
            language: Language::Ru,
            stt_mode: SttMode::Local,
            local_engine: LocalEngineId::GigaamParakeet,
            engine_precisions: default_engine_precisions(),
            input_device: None,
            noise_gate_rms: 0.012,
            noise_suppression_enabled: false,
            hotwords_score: 2.0,
            cooldown_ms: 400,
            key_hold_ms: 30,
            fuzzy_threshold: 0.84,
            minimize_to_tray: true,
            simple_glass: false,
            startup_animation: true,
            groq_api_key: String::new(),
            groq_base_url: "https://api.groq.com/openai/v1/audio/transcriptions".to_string(),
            groq_model: "whisper-large-v3-turbo".to_string(),
            groq_vad_silence_ms: 300,
            deepgram_api_key: String::new(),
            deepgram_model: String::new(),
            recognition_priority: RecognitionPriority::SpeechFirst,
            all_binds_disabled: false,
            phase2_reset_hotkey: default_phase2_reset_hotkey(),
            listen_mode: ListenMode::Always,
            hold_to_listen_key: default_hold_to_listen_key(),
            discord_ptt_suppression: false,
            discord_ptt_key: default_discord_ptt_key(),
            emergency_stop_hotkey: default_emergency_stop_hotkey(),
            vad_min_silence_sec: DEFAULT_VAD_MIN_SILENCE_SEC,
        }
    }
}

impl AppSettings {
    pub fn precision_for(&self, engine: LocalEngineId) -> &'static str {
        match self
            .engine_precisions
            .get(engine.as_str())
            .map(|s| s.trim().to_ascii_lowercase())
            .as_deref()
        {
            Some("fp32") => "fp32",
            _ => "int8",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub settings: AppSettings,
    #[serde(default)]
    pub folders: Vec<BindFolder>,
    pub binds: Vec<BindEntry>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            settings: AppSettings::default(),
            folders: vec![BindFolder::default_general(false)],
            binds: vec![
                BindEntry {
                    id: "starter-ru-jump".to_string(),
                    trigger_type: TriggerType::Speech,
                    phrases: vec!["прыжок".to_string(), "прыгай".to_string()],
                    key: "space".to_string(),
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
                    folder_id: Some(DEFAULT_FOLDER_ID.to_string()),
                    triggers_phase2: false,
                    phase_scope: PhaseScope::Both,
                    phase2_phrases: None,
                },
                BindEntry {
                    id: "starter-ru-reload".to_string(),
                    trigger_type: TriggerType::Speech,
                    phrases: vec!["перезарядка".to_string(), "релоад".to_string()],
                    key: "r".to_string(),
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
                    folder_id: Some(DEFAULT_FOLDER_ID.to_string()),
                    triggers_phase2: false,
                    phase_scope: PhaseScope::Both,
                    phase2_phrases: None,
                },
                BindEntry {
                    id: "starter-en-jump".to_string(),
                    trigger_type: TriggerType::Speech,
                    phrases: vec!["jump".to_string()],
                    key: "space".to_string(),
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
                    folder_id: Some(DEFAULT_FOLDER_ID.to_string()),
                    triggers_phase2: false,
                    phase_scope: PhaseScope::Both,
                    phase2_phrases: None,
                },
                BindEntry {
                    id: "starter-en-reload".to_string(),
                    trigger_type: TriggerType::Speech,
                    phrases: vec!["reload".to_string()],
                    key: "r".to_string(),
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
                    folder_id: Some(DEFAULT_FOLDER_ID.to_string()),
                    triggers_phase2: false,
                    phase_scope: PhaseScope::Both,
                    phase2_phrases: None,
                },
            ],
        }
    }
}

pub fn config_file_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("binds.json")
}

pub fn load_config(app_data_dir: &Path) -> AppConfig {
    let path = config_file_path(app_data_dir);
    if path.exists() {
        match fs::read_to_string(&path) {
            Ok(raw) => match serde_json::from_str::<AppConfig>(&raw) {
                Ok(mut cfg) => {
                    sanitize_config(&mut cfg);
                    return cfg;
                }
                Err(err) => {
                    backup_corrupt_config(app_data_dir, &path);
                    eprintln!("[VoiceBind][config] Failed to parse binds.json ({err}); backed up before resetting");
                }
            },
            Err(err) => {
                backup_corrupt_config(app_data_dir, &path);
                eprintln!("[VoiceBind][config] Failed to read binds.json ({err}); backed up before resetting");
            }
        }
    }
    let cfg = AppConfig::default();
    let _ = save_config(app_data_dir, &cfg);
    cfg
}

fn backup_corrupt_config(app_data_dir: &Path, path: &Path) {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let backup = app_data_dir.join(format!("binds.json.corrupt.{ts}.bak"));
    let _ = fs::copy(path, &backup);
}

pub fn save_config(app_data_dir: &Path, cfg: &AppConfig) -> Result<(), String> {
    use std::io::Write;
    fs::create_dir_all(app_data_dir)
        .map_err(|e| format!("Failed to create app data dir: {e}"))?;
    let path = config_file_path(app_data_dir);
    let tmp_path = app_data_dir.join(format!("binds.{}.tmp", std::process::id()));
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Failed to serialize binds.json: {e}"))?;
    {
        let mut file = fs::File::create(&tmp_path)
            .map_err(|e| format!("Failed to create temp binds.json: {e}"))?;
        file.write_all(json.as_bytes())
            .map_err(|e| format!("Failed to write temp binds.json: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("Failed to sync temp binds.json: {e}"))?;
    }
    // Never delete the live binds.json before rename succeeds; retry briefly for AV locks.
    let mut last_err = None;
    for attempt in 0..5 {
        match fs::rename(&tmp_path, &path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = Some(e);
                if attempt < 4 {
                    std::thread::sleep(std::time::Duration::from_millis(15 * (attempt as u64 + 1)));
                }
            }
        }
    }
    let _ = fs::remove_file(&tmp_path);
    Err(format!(
        "Failed to finalize binds.json: {}",
        last_err.map_or_else(|| "unknown error".to_string(), |e| e.to_string())
    ))
}

pub fn sanitize_config(cfg: &mut AppConfig) {
    cfg.settings.ui_language = cfg.settings.ui_language.as_deref().and_then(|s| {
        match s.trim().to_ascii_lowercase().as_str() {
            "ru" => Some("ru".to_string()),
            "en" => Some("en".to_string()),
            _ => None,
        }
    });
    let mut normalized_precisions = default_engine_precisions();
    for eng in LocalEngineId::ALL {
        let key = eng.as_str();
        if let Some(raw) = cfg.settings.engine_precisions.get(key) {
            let p = if eng == LocalEngineId::Tone {
                "fp32"
            } else if eng == LocalEngineId::GigaAmV4 {
                "int8"
            } else {
                match raw.trim().to_ascii_lowercase().as_str() {
                    "fp32" => "fp32",
                    _ => "int8",
                }
            };
            normalized_precisions.insert(key.to_string(), p.to_string());
        }
    }
    cfg.settings.engine_precisions = normalized_precisions;
    cfg.settings.noise_gate_rms = cfg.settings.noise_gate_rms.clamp(0.0, 0.25);
    cfg.settings.hotwords_score = cfg.settings.hotwords_score.clamp(0.1, 10.0);
    cfg.settings.cooldown_ms = cfg.settings.cooldown_ms.min(1500);
    cfg.settings.key_hold_ms = cfg.settings.key_hold_ms.clamp(15, 100);
    cfg.settings.fuzzy_threshold = cfg.settings.fuzzy_threshold.clamp(0.70, 1.00);
    cfg.settings.groq_vad_silence_ms = cfg.settings.groq_vad_silence_ms.clamp(150, 1000);
    if !cfg.settings.vad_min_silence_sec.is_finite() {
        cfg.settings.vad_min_silence_sec = DEFAULT_VAD_MIN_SILENCE_SEC;
    }
    cfg.settings.vad_min_silence_sec = cfg.settings.vad_min_silence_sec.clamp(0.08, 1.50);
    if cfg.settings.groq_base_url.trim().is_empty() {
        cfg.settings.groq_base_url = "https://api.groq.com/openai/v1/audio/transcriptions".to_string();
    }
    if cfg.settings.groq_model.trim().is_empty() {
        cfg.settings.groq_model = "whisper-large-v3-turbo".to_string();
    }
    let hk = cfg.settings.phase2_reset_hotkey.trim().to_lowercase();
    cfg.settings.phase2_reset_hotkey = if hk.is_empty() {
        default_phase2_reset_hotkey()
    } else {
        hk
    };
    let htk = cfg.settings.hold_to_listen_key.trim().to_lowercase();
    cfg.settings.hold_to_listen_key = if htk.is_empty() {
        default_hold_to_listen_key()
    } else {
        htk
    };
    let dpk = cfg.settings.discord_ptt_key.trim().to_lowercase();
    cfg.settings.discord_ptt_key = if dpk.is_empty() {
        default_discord_ptt_key()
    } else {
        dpk
    };
    let esk = cfg.settings.emergency_stop_hotkey.trim().to_lowercase();
    cfg.settings.emergency_stop_hotkey = if esk.is_empty() {
        default_emergency_stop_hotkey()
    } else {
        esk
    };
    for bind in &mut cfg.binds {
        let min_th = if bind.trigger_type == TriggerType::Sound {
            crate::sound_trigger::MIN_SOUND_THRESHOLD
        } else {
            0.40
        };
        bind.threshold = bind.threshold.map(|v| v.clamp(min_th, 0.98));
        bind.sound_threshold = bind
            .sound_threshold
            .map(|v| v.clamp(crate::sound_trigger::MIN_SOUND_THRESHOLD, 0.98));
    }
    let ui_en = cfg.settings.ui_language.as_deref() == Some("en");
    if cfg.folders.is_empty() {
        cfg.folders.push(BindFolder::default_general(ui_en));
    }
    for folder in &mut cfg.folders {
        folder.id = folder.id.trim().to_string();
        folder.name = folder.name.trim().to_string();
        if folder.name.is_empty() {
            folder.name = if ui_en {
                "Folder".to_string()
            } else {
                "Папка".to_string()
            };
        }
        folder.icon_url = folder
            .icon_url
            .take()
            .map(|u| u.trim().to_string())
            .filter(|u| !u.is_empty());
        folder.phase2_duration_sec = folder.phase2_duration_sec.clamp(1, 3600);
    }
    cfg.folders.retain(|f| !f.id.is_empty());
    if cfg.folders.is_empty() {
        cfg.folders.push(BindFolder::default_general(ui_en));
    }
    let fallback_folder_id = cfg
        .folders
        .iter()
        .find(|f| f.id == DEFAULT_FOLDER_ID)
        .map(|f| f.id.clone())
        .unwrap_or_else(|| cfg.folders[0].id.clone());

    for bind in &mut cfg.binds {
        let valid_folder = bind
            .folder_id
            .as_deref()
            .map(str::trim)
            .filter(|id| !id.is_empty() && cfg.folders.iter().any(|f| f.id == *id))
            .map(|s| s.to_string());
        bind.folder_id = Some(valid_folder.unwrap_or_else(|| fallback_folder_id.clone()));
        if let Some(p2) = bind.phase2_phrases.take() {
            let cleaned: Vec<String> = p2
                .into_iter()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
            bind.phase2_phrases = if cleaned.is_empty() {
                None
            } else {
                Some(cleaned)
            };
        }
        bind.phrases = bind
            .phrases
            .iter()
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty())
            .collect();
        bind.key = bind.key.trim().to_lowercase();
        if let Some(cd) = bind.cooldown_ms {
            bind.cooldown_ms = Some(match bind.action_type {
                ActionType::Launch => cd.clamp(crate::actions::MIN_LAUNCH_COOLDOWN_MS, 60_000),
                ActionType::Key | ActionType::Macro => cd.min(5000),
            });
        }
        if let Some(steps) = bind.macro_steps.take() {
            let cleaned: Vec<MacroStep> = steps
                .into_iter()
                .filter_map(|mut step| {
                    step.key = step.key.trim().to_lowercase();
                    if step.key.is_empty() {
                        return None;
                    }
                    step.hold_ms = step.hold_ms.clamp(15, 60_000);
                    step.hold_max_ms = step
                        .hold_max_ms
                        .map(|m| m.clamp(step.hold_ms, 60_000))
                        .filter(|&m| m > step.hold_ms);
                    step.delay_after_ms = step.delay_after_ms.min(60_000);
                    step.delay_after_max_ms = step
                        .delay_after_max_ms
                        .map(|m| m.clamp(step.delay_after_ms, 60_000))
                        .filter(|&m| m > step.delay_after_ms);
                    Some(step)
                })
                .take(MAX_MACRO_STEPS)
                .collect();
            bind.macro_steps = if cleaned.is_empty() {
                None
            } else {
                Some(cleaned)
            };
        }
        if let Some(hold) = bind.hold_duration_ms {
            bind.hold_duration_ms = Some(hold.clamp(15, 60_000));
        }
        if let Some(th) = bind.sound_threshold {
            bind.sound_threshold = Some(th.clamp(crate::sound_trigger::MIN_SOUND_THRESHOLD, 0.98));
        }
        bind.sound_samples = bind
            .sound_samples
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| {
                !s.is_empty()
                    && !s.contains("..")
                    && !s.contains('/')
                    && !s.contains('\\')
            })
            .take(5)
            .collect();
        if let Some(target) = bind.launch_target.as_deref() {
            let norm = crate::actions::normalize_launch_target(target);
            bind.launch_target = if norm.is_empty() { None } else { Some(norm) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_clamps_ranges_and_normalizes_keys() {
        let mut cfg = AppConfig::default();
        cfg.settings.cooldown_ms = 0;
        cfg.settings.noise_gate_rms = 0.0;
        cfg.settings.key_hold_ms = 500;
        cfg.settings.fuzzy_threshold = 0.2;
        cfg.settings.hotwords_score = -1.0;
        cfg.settings.groq_base_url = "   ".to_string();
        cfg.binds[0].key = "  Ctrl+C ".to_string();

        sanitize_config(&mut cfg);

        assert_eq!(cfg.settings.cooldown_ms, 0);
        assert_eq!(cfg.settings.noise_gate_rms, 0.0);
        assert_eq!(cfg.settings.key_hold_ms, 100);
        assert_eq!(cfg.settings.recognition_priority, RecognitionPriority::SpeechFirst);
        assert!((cfg.settings.fuzzy_threshold - 0.70).abs() < 1e-6);
        assert!((cfg.settings.hotwords_score - 0.1).abs() < 1e-6);
        assert_eq!(
            cfg.settings.groq_base_url,
            "https://api.groq.com/openai/v1/audio/transcriptions"
        );
        assert_eq!(cfg.binds[0].key, "ctrl+c");
        assert_eq!(cfg.settings.ui_language, None);

        cfg.settings.ui_language = Some(" EN ".to_string());
        sanitize_config(&mut cfg);
        assert_eq!(cfg.settings.ui_language.as_deref(), Some("en"));

        cfg.settings.ui_language = Some("fr".to_string());
        sanitize_config(&mut cfg);
        assert_eq!(cfg.settings.ui_language, None);

        assert_eq!(cfg.settings.local_engine, LocalEngineId::GigaamParakeet);
        assert_eq!(
            cfg.settings.precision_for(LocalEngineId::GigaamParakeet),
            "int8"
        );
        cfg.settings
            .engine_precisions
            .insert("whisper".to_string(), " FP32 ".to_string());
        cfg.settings
            .engine_precisions
            .insert("kws".to_string(), "unknown".to_string());
        cfg.settings
            .engine_precisions
            .insert("zipformer".to_string(), "fp32".to_string());
        sanitize_config(&mut cfg);
        assert_eq!(cfg.settings.precision_for(LocalEngineId::Whisper), "fp32");
        assert_eq!(cfg.settings.precision_for(LocalEngineId::Kws), "int8");
        assert!(!cfg.settings.engine_precisions.contains_key("unknown_legacy"));
        assert!(cfg.settings.startup_animation);
    }

    #[test]
    fn unknown_legacy_engine_falls_back_safely_preserving_binds() {
        let legacy_json = r#"{
            "settings": {
                "uiLanguage": "ru",
                "language": "ru",
                "sttMode": "local",
                "localEngine": "legacy_engine",
                "enginePrecisions": { "legacy_engine": "fp32", "kws": "int8" }
            },
            "binds": [
                {
                    "id": "custom-1",
                    "phrases": ["ульта"],
                    "key": "r",
                    "enabled": true,
                    "language": "ru"
                }
            ]
        }"#;
        let mut cfg: AppConfig =
            serde_json::from_str(legacy_json).expect("legacy json must deserialize");
        sanitize_config(&mut cfg);
        assert_eq!(cfg.settings.local_engine, LocalEngineId::GigaamParakeet);
        assert_eq!(cfg.binds.len(), 1);
        assert_eq!(cfg.binds[0].id, "custom-1");
        assert!(!cfg.settings.engine_precisions.contains_key("legacy_engine"));
    }

    #[test]
    fn disable_all_folders_clears_global_flag_and_allows_reenable_one() {
        let mut cfg = AppConfig::default();
        cfg.folders.push(BindFolder {
            id: "invoker".to_string(),
            name: "Invoker".to_string(),
            enabled: true,
            icon_url: None,
            phase2_mode: Phase2Mode::Timer,
            phase2_duration_sec: 45,
            keep_base_binds_active: false,
        });
        cfg.settings.all_binds_disabled = true;

        disable_all_folders_in_config(&mut cfg);

        assert!(!cfg.settings.all_binds_disabled);
        assert!(cfg.folders.iter().all(|f| !f.enabled));

        cfg.folders[1].enabled = true;
        assert!(!cfg.folders[0].enabled);
        assert!(cfg.folders[1].enabled);
        assert!(!cfg.settings.all_binds_disabled);
    }

    #[test]
    fn bind_folder_deserializes_without_keep_base_binds_active() {
        let legacy_folder = r#"{
            "id": "f1",
            "name": "Legacy",
            "enabled": true,
            "phase2Mode": "timer",
            "phase2DurationSec": 30
        }"#;
        let folder: BindFolder =
            serde_json::from_str(legacy_folder).expect("legacy folder json must deserialize");
        assert!(!folder.keep_base_binds_active);
    }
}
