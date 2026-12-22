use crate::config::{AppSettings, Language, LocalEngineId};
use bzip2::read::BzDecoder;
use serde::Serialize;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tar::Archive;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelLangStatus {
    pub lang: String,
    pub int8_installed: bool,
    pub fp32_installed: bool,
    pub supports_int8: bool,
    pub supports_fp32: bool,
    pub int8_size_bytes: u64,
    pub fp32_size_bytes: u64,
    pub active_installed: bool,
    pub can_delete: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalEngineStatus {
    pub id: LocalEngineId,
    pub is_multilingual: bool,
    pub needs_vad: bool,
    pub active_precision: String,
    pub active_ready: bool,
    pub any_installed: bool,
    pub vad_ready: bool,
    pub total_disk_bytes: u64,
    pub languages: Vec<ModelLangStatus>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelsCatalog {
    pub models_dir: String,
    pub vad_ready: bool,
    pub engines: Vec<LocalEngineStatus>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgressEvent {
    pub stage: String,
    pub engine_id: String,
    pub language: String,
    pub precision: String,
    pub current_file: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub message: String,
}

#[derive(Debug, Clone)]
pub struct ResolvedTransducerFiles {
    pub encoder: PathBuf,
    pub decoder: PathBuf,
    pub joiner: PathBuf,
    pub tokens: PathBuf,
}

#[derive(Debug, Clone)]
pub struct ResolvedSingleModelFiles {
    pub model: PathBuf,
    pub tokens: PathBuf,
}

#[derive(Debug, Clone)]
pub struct ResolvedWhisperFiles {
    pub encoder: PathBuf,
    pub decoder: PathBuf,
    pub tokens: PathBuf,
}

enum DownloadSource {
    TarBz2 {
        url: &'static str,
        archive_name: &'static str,
        kind: ExtractKind,
    },
    DirectFiles {
        files: &'static [(&'static str, &'static str)],
    },
}

#[derive(Clone, Copy)]
enum ExtractKind {
    KwsRu { fp32: bool },
    KwsEn { fp32: bool },
    GigaAmRu,
    ToneRu,
    ParakeetEn { fp32: bool },
    WhisperMultiFp32,
}

const SILERO_VAD_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx";

const GIGAAM_V4_INT8_FILES: &[(&str, &str)] = &[
    (
        "https://huggingface.co/Dmitriy-yiu/sherpa-onnx-nemo-transducer-punct-giga-am-v4-ru-en-2026-11-28/resolve/main/encoder.int8.onnx",
        "encoder.int8.onnx",
    ),
    (
        "https://huggingface.co/Dmitriy-yiu/sherpa-onnx-nemo-transducer-punct-giga-am-v4-ru-en-2026-11-28/resolve/main/decoder.onnx",
        "decoder.onnx",
    ),
    (
        "https://huggingface.co/Dmitriy-yiu/sherpa-onnx-nemo-transducer-punct-giga-am-v4-ru-en-2026-11-28/resolve/main/joiner.onnx",
        "joiner.onnx",
    ),
    (
        "https://huggingface.co/Dmitriy-yiu/sherpa-onnx-nemo-transducer-punct-giga-am-v4-ru-en-2026-11-28/resolve/main/tokens.txt",
        "tokens.txt",
    ),
];

const WHISPER_INT8_FILES: &[(&str, &str)] = &[
    (
        "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-encoder.int8.onnx",
        "base-encoder.int8.onnx",
    ),
    (
        "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-decoder.int8.onnx",
        "base-decoder.int8.onnx",
    ),
    (
        "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/main/base-tokens.txt",
        "base-tokens.txt",
    ),
];

pub fn normalize_precision(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "fp32" => "fp32",
        _ => "int8",
    }
}

pub fn engine_languages(engine: LocalEngineId) -> &'static [&'static str] {
    if engine.is_multilingual() {
        &["multi"]
    } else if engine.is_russian_only() {
        &["ru"]
    } else {
        &["ru", "en"]
    }
}

pub fn supports_int8(engine: LocalEngineId, lang: &str) -> bool {
    !(engine == LocalEngineId::Tone && lang == "ru")
}

pub fn supports_fp32(engine: LocalEngineId, lang: &str) -> bool {
    !((engine == LocalEngineId::GigaamParakeet && lang == "ru")
        || engine == LocalEngineId::GigaAmV4)
}

pub fn effective_precision(engine: LocalEngineId, lang: &str, requested: &str) -> &'static str {
    if engine == LocalEngineId::Tone {
        return "fp32";
    }
    if engine == LocalEngineId::GigaAmV4 {
        return "int8";
    }
    let norm = normalize_precision(requested);
    if norm == "fp32" && supports_fp32(engine, lang) {
        "fp32"
    } else {
        "int8"
    }
}

fn approx_size_bytes(engine: LocalEngineId, lang: &str, precision: &str) -> u64 {
    match (engine, lang, precision) {
        (LocalEngineId::Kws, "ru", "int8") => 29_000_000,
        (LocalEngineId::Kws, "ru", "fp32") => 94_000_000,
        (LocalEngineId::Kws, "en", "int8") => 11_000_000,
        (LocalEngineId::Kws, "en", "fp32") => 15_000_000,
        (LocalEngineId::GigaamParakeet, "ru", _) => 236_000_000,
        (LocalEngineId::GigaamParakeet, "en", "int8") => 140_000_000,
        (LocalEngineId::GigaamParakeet, "en", "fp32") => 477_000_000,
        (LocalEngineId::GigaAmV4, "multi", _) => 247_400_177,
        (LocalEngineId::Tone, "ru", _) => 285_000_000,
        (LocalEngineId::Whisper, "multi", "int8") => 161_000_000,
        (LocalEngineId::Whisper, "multi", "fp32") => 292_000_000,
        _ => 100_000_000,
    }
}

pub fn models_root_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("models")
}

pub fn model_slot_dir(
    app_data_dir: &Path,
    engine: LocalEngineId,
    lang: &str,
    precision: &str,
) -> PathBuf {
    models_root_dir(app_data_dir)
        .join(engine.as_str())
        .join(lang)
        .join(precision)
}

pub fn silero_vad_file_path(app_data_dir: &Path) -> PathBuf {
    models_root_dir(app_data_dir).join("vad").join("silero_vad.onnx")
}

pub fn resolve_silero_vad_path(app_data_dir: &Path, model_roots: &[PathBuf]) -> Option<PathBuf> {
    let primary = silero_vad_file_path(app_data_dir);
    if primary.is_file() {
        return Some(primary);
    }
    for root in model_roots {
        let candidate = root.join("vad").join("silero_vad.onnx");
        if candidate.is_file() {
            return Some(candidate);
        }
        let direct = root.join("silero_vad.onnx");
        if direct.is_file() {
            return Some(direct);
        }
    }
    None
}

fn candidate_dirs_for(
    app_data_dir: &Path,
    _model_roots: &[PathBuf],
    engine: LocalEngineId,
    lang: &str,
    precision: &str,
) -> Vec<PathBuf> {
    let eff = effective_precision(engine, lang, precision);
    vec![model_slot_dir(app_data_dir, engine, lang, eff)]
}

pub fn select_onnx(files: &[PathBuf], prefix: &str, fp32: bool) -> Option<PathBuf> {
    let mut matches: Vec<PathBuf> = files
        .iter()
        .filter(|path| {
            let name = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !name.starts_with(prefix) || !name.ends_with(".onnx") {
                return false;
            }
            if fp32 {
                !name.contains("int8")
            } else {
                name.contains("int8")
            }
        })
        .cloned()
        .collect();

    matches.sort_by(|a, b| {
        let sa = a.to_string_lossy();
        let sb = b.to_string_lossy();
        let a_128 = sa.contains("left-128");
        let b_128 = sb.contains("left-128");
        b_128.cmp(&a_128).then_with(|| sa.cmp(&sb))
    });

    matches.into_iter().next()
}

fn dir_files(dir: &Path) -> Vec<PathBuf> {
    let Ok(rd) = fs::read_dir(dir) else {
        return Vec::new();
    };
    rd.filter_map(|e| e.ok().map(|entry| entry.path()))
        .filter(|p| p.is_file())
        .collect()
}

fn find_transducer_in_dir(dir: &Path, fp32: bool) -> Option<ResolvedTransducerFiles> {
    let tokens = dir.join("tokens.txt");
    if !tokens.is_file() {
        return None;
    }
    let files = dir_files(dir);
    let encoder = select_onnx(&files, "encoder", fp32)?;
    let joiner = select_onnx(&files, "joiner", fp32)
        // GigaAM v4 NeMo transducer ships FP32 `joiner.onnx` alongside `encoder.int8.onnx`
        .or_else(|| select_onnx(&files, "joiner", true))?;
    let decoder = select_onnx(&files, "decoder", fp32)
        // Russian streaming transducer & GigaAM v4 ship FP32 `decoder.onnx` for both int8 & fp32
        .or_else(|| select_onnx(&files, "decoder", true))?;
    Some(ResolvedTransducerFiles {
        encoder,
        decoder,
        joiner,
        tokens,
    })
}

fn find_single_model_in_dir(dir: &Path, fp32: bool) -> Option<ResolvedSingleModelFiles> {
    let tokens = dir.join("tokens.txt");
    if !tokens.is_file() {
        return None;
    }
    let files = dir_files(dir);
    let model = select_onnx(&files, "model", fp32)?;
    Some(ResolvedSingleModelFiles { model, tokens })
}

fn find_tone_in_dir(dir: &Path) -> Option<ResolvedSingleModelFiles> {
    let tokens = dir.join("tokens.txt");
    if !tokens.is_file() {
        return None;
    }
    let files = dir_files(dir);
    // Official T-one release ships FP32 `model.onnx`; accept `model.int8.onnx` as fallback if supplied.
    let model = select_onnx(&files, "model", true)
        .or_else(|| select_onnx(&files, "model", false))?;
    Some(ResolvedSingleModelFiles { model, tokens })
}

pub fn resolve_tone_files(
    app_data_dir: &Path,
    model_roots: &[PathBuf],
) -> Option<ResolvedSingleModelFiles> {
    let primary = model_slot_dir(app_data_dir, LocalEngineId::Tone, "ru", "fp32");
    if let Some(found) = find_tone_in_dir(&primary) {
        return Some(found);
    }
    for root in model_roots {
        for candidate in [
            root.join("t_one").join("ru").join("fp32"),
            root.join("t_one").join("ru"),
            root.join("t_one"),
        ] {
            if let Some(found) = find_tone_in_dir(&candidate) {
                return Some(found);
            }
        }
    }
    None
}

fn find_whisper_in_dir(dir: &Path, fp32: bool) -> Option<ResolvedWhisperFiles> {
    let tokens = ["base-tokens.txt", "tokens.txt"]
        .iter()
        .map(|name| dir.join(name))
        .find(|p| p.is_file())?;
    let files = dir_files(dir);
    let encoder = select_onnx(&files, "base-encoder", fp32)
        .or_else(|| select_onnx(&files, "encoder", fp32))?;
    let decoder = select_onnx(&files, "base-decoder", fp32)
        .or_else(|| select_onnx(&files, "decoder", fp32))?;
    Some(ResolvedWhisperFiles {
        encoder,
        decoder,
        tokens,
    })
}

pub fn resolve_transducer_files(
    app_data_dir: &Path,
    model_roots: &[PathBuf],
    engine: LocalEngineId,
    lang: &str,
    precision: &str,
) -> Option<ResolvedTransducerFiles> {
    let eff = effective_precision(engine, lang, precision);
    let fp32 = eff == "fp32";
    for dir in candidate_dirs_for(app_data_dir, model_roots, engine, lang, eff) {
        if let Some(found) = find_transducer_in_dir(&dir, fp32) {
            return Some(found);
        }
    }
    if engine == LocalEngineId::GigaAmV4 {
        for root in model_roots {
            for candidate in [
                root.join("gigaam_v4").join("multi").join("int8"),
                root.join("gigaam_v4").join("multi"),
                root.join("gigaam_v4"),
            ] {
                if let Some(found) = find_transducer_in_dir(&candidate, false) {
                    return Some(found);
                }
            }
        }
    }
    None
}

pub fn resolve_single_model_files(
    app_data_dir: &Path,
    model_roots: &[PathBuf],
    engine: LocalEngineId,
    lang: &str,
    precision: &str,
) -> Option<ResolvedSingleModelFiles> {
    let eff = effective_precision(engine, lang, precision);
    let fp32 = eff == "fp32";
    for dir in candidate_dirs_for(app_data_dir, model_roots, engine, lang, eff) {
        if let Some(found) = find_single_model_in_dir(&dir, fp32) {
            return Some(found);
        }
    }
    None
}

pub fn resolve_whisper_files(
    app_data_dir: &Path,
    model_roots: &[PathBuf],
    precision: &str,
) -> Option<ResolvedWhisperFiles> {
    let fp32 = normalize_precision(precision) == "fp32";
    for dir in candidate_dirs_for(app_data_dir, model_roots, LocalEngineId::Whisper, "multi", precision) {
        if let Some(found) = find_whisper_in_dir(&dir, fp32) {
            return Some(found);
        }
    }
    None
}

pub fn is_slot_ready(
    app_data_dir: &Path,
    model_roots: &[PathBuf],
    engine: LocalEngineId,
    lang: &str,
    precision: &str,
) -> bool {
    match engine {
        LocalEngineId::Kws => {
            resolve_transducer_files(app_data_dir, model_roots, engine, lang, precision).is_some()
        }
        LocalEngineId::GigaamParakeet => {
            if lang == "ru" {
                resolve_single_model_files(app_data_dir, model_roots, engine, lang, precision)
                    .is_some()
            } else {
                resolve_transducer_files(app_data_dir, model_roots, engine, lang, precision)
                    .is_some()
            }
        }
        LocalEngineId::GigaAmV4 => {
            lang == "multi"
                && precision == "int8"
                && resolve_transducer_files(app_data_dir, model_roots, engine, lang, precision)
                    .is_some()
        }
        LocalEngineId::Tone => {
            lang == "ru"
                && precision == "fp32"
                && resolve_tone_files(app_data_dir, model_roots).is_some()
        }
        LocalEngineId::Whisper => resolve_whisper_files(app_data_dir, model_roots, precision).is_some(),
    }
}

fn dir_size_bytes(dir: &Path) -> u64 {
    let Ok(rd) = fs::read_dir(dir) else {
        return 0;
    };
    let mut sum = 0u64;
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_file() {
            if let Ok(meta) = entry.metadata() {
                sum = sum.saturating_add(meta.len());
            }
        }
    }
    sum
}

fn slot_disk_bytes(
    app_data_dir: &Path,
    model_roots: &[PathBuf],
    engine: LocalEngineId,
    lang: &str,
    precision: &str,
) -> u64 {
    let primary = model_slot_dir(app_data_dir, engine, lang, precision);
    let primary_bytes = dir_size_bytes(&primary);
    if primary_bytes > 0 {
        return primary_bytes;
    }
    if engine == LocalEngineId::Tone {
        return resolve_tone_files(app_data_dir, model_roots)
            .and_then(|f| f.model.parent().map(dir_size_bytes))
            .unwrap_or(0);
    }
    if engine == LocalEngineId::GigaAmV4 {
        return resolve_transducer_files(app_data_dir, model_roots, engine, lang, precision)
            .and_then(|f| f.encoder.parent().map(dir_size_bytes))
            .unwrap_or(0);
    }
    0
}

pub fn build_models_catalog(
    app_data_dir: &Path,
    model_roots: &[PathBuf],
    settings: &AppSettings,
) -> LocalModelsCatalog {
    let vad_ready = resolve_silero_vad_path(app_data_dir, model_roots).is_some();
    let active_lang = settings.language;

    let engines = LocalEngineId::ALL
        .iter()
        .map(|&engine| {
            let active_prec = settings.precision_for(engine).to_string();
            let needs_vad = engine.needs_vad();
            let is_multilingual = engine.is_multilingual();
            let mut langs_status = Vec::new();
            let mut total_disk = 0u64;
            let mut any_installed = false;

            for &lang in engine_languages(engine) {
                let has_int8_variant = supports_int8(engine, lang);
                let int8_ready = has_int8_variant
                    && is_slot_ready(app_data_dir, model_roots, engine, lang, "int8");
                let has_fp32_variant = supports_fp32(engine, lang);
                let fp32_ready = has_fp32_variant
                    && is_slot_ready(app_data_dir, model_roots, engine, lang, "fp32");

                let int8_disk = if int8_ready {
                    slot_disk_bytes(app_data_dir, model_roots, engine, lang, "int8")
                } else {
                    0
                };
                let fp32_disk = if fp32_ready {
                    slot_disk_bytes(app_data_dir, model_roots, engine, lang, "fp32")
                } else {
                    0
                };

                total_disk = total_disk.saturating_add(int8_disk).saturating_add(fp32_disk);

                let eff = effective_precision(engine, lang, &active_prec);
                let active_installed = if eff == "fp32" { fp32_ready } else { int8_ready };
                if int8_ready || fp32_ready {
                    any_installed = true;
                }

                let managed_lang_dir = models_root_dir(app_data_dir).join(engine.as_str()).join(lang);
                let can_delete = managed_lang_dir.exists() && dir_size_bytes(&managed_lang_dir.join("fp32")) > 0
                    || managed_lang_dir.exists() && dir_size_bytes(&managed_lang_dir.join("int8")) > 0;

                langs_status.push(ModelLangStatus {
                    lang: lang.to_string(),
                    int8_installed: int8_ready,
                    fp32_installed: fp32_ready,
                    supports_int8: has_int8_variant,
                    supports_fp32: has_fp32_variant,
                    int8_size_bytes: if int8_disk > 0 {
                        int8_disk
                    } else {
                        approx_size_bytes(engine, lang, "int8")
                    },
                    fp32_size_bytes: if fp32_disk > 0 {
                        fp32_disk
                    } else {
                        approx_size_bytes(engine, lang, "fp32")
                    },
                    active_installed,
                    can_delete,
                });
            }

            let lang_ready = if is_multilingual || engine.is_russian_only() {
                langs_status.first().map(|s| s.active_installed).unwrap_or(false)
            } else {
                let target_lang = match active_lang {
                    Language::Ru => "ru",
                    Language::En => "en",
                };
                langs_status
                    .iter()
                    .find(|s| s.lang == target_lang)
                    .map(|s| s.active_installed)
                    .unwrap_or(false)
            };

            let active_ready = lang_ready && (!needs_vad || vad_ready);

            LocalEngineStatus {
                id: engine,
                is_multilingual,
                needs_vad,
                active_precision: active_prec,
                active_ready,
                any_installed,
                vad_ready: !needs_vad || vad_ready,
                total_disk_bytes: total_disk,
                languages: langs_status,
            }
        })
        .collect();

    LocalModelsCatalog {
        models_dir: models_root_dir(app_data_dir).to_string_lossy().to_string(),
        vad_ready,
        engines,
    }
}

fn validate_lang_for_engine(engine: LocalEngineId, lang: &str) -> Result<String, String> {
    let norm = lang.trim().to_ascii_lowercase();
    if engine.is_multilingual() {
        if norm == "multi" || norm == "ru" || norm == "en" {
            return Ok("multi".to_string());
        }
    } else if engine.is_russian_only() {
        if norm == "ru" {
            return Ok("ru".to_string());
        }
    } else if norm == "ru" || norm == "en" {
        return Ok(norm);
    }
    Err(format!(
        "Unsupported language '{lang}' for engine '{}'",
        engine.as_str()
    ))
}

fn download_source_for(
    engine: LocalEngineId,
    lang: &str,
    precision: &str,
) -> Result<DownloadSource, String> {
    let eff = effective_precision(engine, lang, precision);
    match (engine, lang, eff) {
        (LocalEngineId::Kws, "ru", "int8") => Ok(DownloadSource::TarBz2 {
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-small-ru-vosk-int8-2025-08-16.tar.bz2",
            archive_name: "kws-ru-int8.tar.bz2",
            kind: ExtractKind::KwsRu { fp32: false },
        }),
        (LocalEngineId::Kws, "ru", "fp32") => Ok(DownloadSource::TarBz2 {
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-small-ru-vosk-2025-08-16.tar.bz2",
            archive_name: "kws-ru-fp32.tar.bz2",
            kind: ExtractKind::KwsRu { fp32: true },
        }),
        (LocalEngineId::Kws, "en", "int8") => Ok(DownloadSource::TarBz2 {
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2",
            archive_name: "kws-en-gigaspeech.tar.bz2",
            kind: ExtractKind::KwsEn { fp32: false },
        }),
        (LocalEngineId::Kws, "en", "fp32") => Ok(DownloadSource::TarBz2 {
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2",
            archive_name: "kws-en-gigaspeech.tar.bz2",
            kind: ExtractKind::KwsEn { fp32: true },
        }),

        (LocalEngineId::GigaamParakeet, "ru", _) => Ok(DownloadSource::TarBz2 {
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-ctc-giga-am-v2-russian-2025-04-19.tar.bz2",
            archive_name: "gigaam-v2-ru-int8.tar.bz2",
            kind: ExtractKind::GigaAmRu,
        }),
        (LocalEngineId::GigaAmV4, "multi", _) => Ok(DownloadSource::DirectFiles {
            files: GIGAAM_V4_INT8_FILES,
        }),
        (LocalEngineId::Tone, "ru", _) => Ok(DownloadSource::TarBz2 {
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-t-one-russian-2025-09-08.tar.bz2",
            archive_name: "t-one-ru.tar.bz2",
            kind: ExtractKind::ToneRu,
        }),
        (LocalEngineId::GigaamParakeet, "en", "int8") => Ok(DownloadSource::TarBz2 {
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8.tar.bz2",
            archive_name: "parakeet-110m-en-int8.tar.bz2",
            kind: ExtractKind::ParakeetEn { fp32: false },
        }),
        (LocalEngineId::GigaamParakeet, "en", "fp32") => Ok(DownloadSource::TarBz2 {
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000.tar.bz2",
            archive_name: "parakeet-110m-en-fp32.tar.bz2",
            kind: ExtractKind::ParakeetEn { fp32: true },
        }),

        (LocalEngineId::Whisper, "multi", "int8") => Ok(DownloadSource::DirectFiles {
            files: WHISPER_INT8_FILES,
        }),
        (LocalEngineId::Whisper, "multi", "fp32") => Ok(DownloadSource::TarBz2 {
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-base.tar.bz2",
            archive_name: "whisper-base.tar.bz2",
            kind: ExtractKind::WhisperMultiFp32,
        }),

        _ => Err(format!(
            "No download source configured for {} / {} / {}",
            engine.as_str(),
            lang,
            eff
        )),
    }
}

pub async fn download_local_model_impl(
    app: &AppHandle,
    app_data_dir: &Path,
    engine_id: &str,
    language: &str,
    precision: &str,
    ui_en: bool,
) -> Result<(), String> {
    let engine = LocalEngineId::from_str(engine_id)
        .ok_or_else(|| format!("Unknown local engine: {engine_id}"))?;
    let norm_lang = validate_lang_for_engine(engine, language)?;
    let eff_prec = effective_precision(engine, &norm_lang, precision);

    let temp_dir = std::env::temp_dir().join("voicebind_models_dl");
    fs::create_dir_all(&temp_dir)
        .map_err(|e| format!("Failed to create temp directory: {e}"))?;

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(1800))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))?;

    // 1. Download shared Silero VAD once when needed by offline VAD-backed engines
    if engine.needs_vad() {
        let vad_dest = silero_vad_file_path(app_data_dir);
        if !vad_dest.is_file() {
            if let Some(parent) = vad_dest.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create VAD dir: {e}"))?;
            }
            emit_progress(
                app,
                "downloading",
                engine.as_str(),
                &norm_lang,
                eff_prec,
                "silero_vad.onnx",
                0,
                0,
                2.0,
                if ui_en {
                    "Downloading Silero VAD…".to_string()
                } else {
                    "Загрузка Silero VAD…".to_string()
                },
            );
            download_to_path_atomic(
                app,
                &client,
                SILERO_VAD_URL,
                &vad_dest,
                engine.as_str(),
                &norm_lang,
                eff_prec,
                "silero_vad.onnx",
                0.0,
                8.0,
                if ui_en {
                    "Downloading Silero VAD…".to_string()
                } else {
                    "Загрузка Silero VAD…".to_string()
                },
            )
            .await?;
        }
    }

    let base_pct = if engine.needs_vad() { 8.0 } else { 0.0 };
    let target_dir = model_slot_dir(app_data_dir, engine, &norm_lang, eff_prec);
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed to create model directory: {e}"))?;

    let lang_badge = if norm_lang == "multi" {
        "RU+EN".to_string()
    } else {
        norm_lang.to_uppercase()
    };

    match download_source_for(engine, &norm_lang, eff_prec)? {
        DownloadSource::TarBz2 {
            url,
            archive_name,
            kind,
        } => {
            let archive_path = temp_dir.join(archive_name);
            let dl_span = (100.0 - base_pct) * 0.85;
            let label = if ui_en {
                format!(
                    "Downloading {} ({}, {})…",
                    engine.as_str(),
                    lang_badge,
                    eff_prec.to_uppercase()
                )
            } else {
                format!(
                    "Загрузка {} ({}, {})…",
                    engine.as_str(),
                    lang_badge,
                    eff_prec.to_uppercase()
                )
            };

            let res = download_to_path_atomic(
                app,
                &client,
                url,
                &archive_path,
                engine.as_str(),
                &norm_lang,
                eff_prec,
                archive_name,
                base_pct,
                dl_span,
                label,
            )
            .await;

            if let Err(err) = res {
                let _ = fs::remove_file(&archive_path);
                emit_error(app, engine.as_str(), &norm_lang, eff_prec, archive_name, &err);
                return Err(err);
            }

            emit_progress(
                app,
                "extracting",
                engine.as_str(),
                &norm_lang,
                eff_prec,
                archive_name,
                0,
                0,
                base_pct + dl_span,
                if ui_en {
                    format!("Extracting {} ({})…", engine.as_str(), lang_badge)
                } else {
                    format!("Распаковка {} ({})…", engine.as_str(), lang_badge)
                },
            );

            let archive_clone = archive_path.clone();
            let dest_clone = target_dir.clone();
            let extract_res = tokio::task::spawn_blocking(move || {
                extract_selected_from_tar_bz2(&archive_clone, &dest_clone, kind)
            })
            .await
            .map_err(|e| format!("Extraction thread failed: {e}"))?;

            let _ = fs::remove_file(&archive_path);
            if let Err(err) = extract_res {
                emit_error(app, engine.as_str(), &norm_lang, eff_prec, archive_name, &err);
                return Err(err);
            }
        }
        DownloadSource::DirectFiles { files } => {
            let count = files.len().max(1) as f64;
            let total_span = 100.0 - base_pct;
            for (idx, (url, file_name)) in files.iter().enumerate() {
                let dest = target_dir.join(file_name);
                let step_base = base_pct + (idx as f64 / count) * total_span;
                let step_span = total_span / count;
                let label = if ui_en {
                    format!("Downloading {file_name} ({lang_badge})…")
                } else {
                    format!("Загрузка {file_name} ({lang_badge})…")
                };
                if let Err(err) = download_to_path_atomic(
                    app,
                    &client,
                    url,
                    &dest,
                    engine.as_str(),
                    &norm_lang,
                    eff_prec,
                    file_name,
                    step_base,
                    step_span,
                    label,
                )
                .await
                {
                    emit_error(app, engine.as_str(), &norm_lang, eff_prec, file_name, &err);
                    return Err(err);
                }
            }
        }
    }

    emit_progress(
        app,
        "done",
        engine.as_str(),
        &norm_lang,
        eff_prec,
        "",
        0,
        0,
        100.0,
        if ui_en {
            format!("{} ({} · {}) ready", engine.as_str(), lang_badge, eff_prec.to_uppercase())
        } else {
            format!("{} ({} · {}) готова", engine.as_str(), lang_badge, eff_prec.to_uppercase())
        },
    );

    Ok(())
}

pub fn delete_local_model_impl(
    app_data_dir: &Path,
    engine_id: &str,
    language: Option<&str>,
) -> Result<(), String> {
    let engine = LocalEngineId::from_str(engine_id)
        .ok_or_else(|| format!("Unknown local engine: {engine_id}"))?;
    let engine_dir = models_root_dir(app_data_dir).join(engine.as_str());

    if let Some(lang) = language {
        let norm = validate_lang_for_engine(engine, lang)?;
        let lang_dir = engine_dir.join(norm);
        if lang_dir.exists() {
            fs::remove_dir_all(&lang_dir)
                .map_err(|e| format!("Failed to delete {}: {e}", lang_dir.display()))?;
        }
        // Clean up empty parent engine directory if nothing left
        if engine_dir.exists()
            && fs::read_dir(&engine_dir)
                .map(|mut rd| rd.next().is_none())
                .unwrap_or(false)
        {
            let _ = fs::remove_dir(&engine_dir);
        }
    } else if engine_dir.exists() {
        fs::remove_dir_all(&engine_dir)
            .map_err(|e| format!("Failed to delete {}: {e}", engine_dir.display()))?;
    }

    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn download_to_path_atomic(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
    dest_path: &Path,
    engine_id: &str,
    language: &str,
    precision: &str,
    file_label: &str,
    pct_base: f64,
    pct_span: f64,
    status_message: String,
) -> Result<(), String> {
    let parent = dest_path
        .parent()
        .ok_or_else(|| "Invalid destination path".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("Failed to create dir: {e}"))?;

    let tmp_path = parent.join(format!(
        "{}.part",
        dest_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("download")
    ));

    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("HTTP request failed ({file_label}): {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {} ({url})", resp.status().as_u16()));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    emit_progress(
        app,
        "downloading",
        engine_id,
        language,
        precision,
        file_label,
        0,
        total_bytes,
        pct_base,
        status_message.clone(),
    );

    let mut file = File::create(&tmp_path)
        .map_err(|e| format!("Failed to create {}: {e}", tmp_path.display()))?;
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Download stream error ({file_label}): {e}"))?
    {
        if let Err(err) = file.write_all(&chunk) {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Failed to write {}: {err}", tmp_path.display()));
        }
        downloaded = downloaded.saturating_add(chunk.len() as u64);

        if last_emit.elapsed() >= Duration::from_millis(120) {
            last_emit = Instant::now();
            let frac = if total_bytes > 0 {
                (downloaded as f64 / total_bytes as f64).min(1.0)
            } else {
                0.5
            };
            let pct = pct_base + frac * pct_span;
            emit_progress(
                app,
                "downloading",
                engine_id,
                language,
                precision,
                file_label,
                downloaded,
                total_bytes,
                pct,
                status_message.clone(),
            );
        }
    }

    file.flush()
        .map_err(|e| format!("Failed to flush {}: {e}", tmp_path.display()))?;
    drop(file);

    fs::rename(&tmp_path, dest_path)
        .or_else(|_| {
            let _ = fs::remove_file(dest_path);
            fs::rename(&tmp_path, dest_path)
        })
        .map_err(|e| format!("Failed to finalize {}: {e}", dest_path.display()))?;

    Ok(())
}

fn should_extract_entry(lower_name: &str, kind: ExtractKind) -> bool {
    match kind {
        ExtractKind::KwsRu { fp32 } => {
            if lower_name == "tokens.txt" || lower_name == "bpe.model" || lower_name == "decoder.onnx"
            {
                return true;
            }
            if !lower_name.ends_with(".onnx") {
                return false;
            }
            let is_enc_join = lower_name.starts_with("encoder") || lower_name.starts_with("joiner");
            if fp32 {
                is_enc_join && !lower_name.contains("int8")
            } else {
                is_enc_join && lower_name.contains("int8")
            }
        }
        ExtractKind::KwsEn { fp32 } => {
            if lower_name == "tokens.txt" || lower_name == "bpe.model" {
                return true;
            }
            if !lower_name.ends_with(".onnx") {
                return false;
            }
            let is_triplet = lower_name.starts_with("encoder")
                || lower_name.starts_with("decoder")
                || lower_name.starts_with("joiner");
            if fp32 {
                is_triplet && !lower_name.contains("int8")
            } else {
                is_triplet && lower_name.contains("int8")
            }
        }
        ExtractKind::GigaAmRu => lower_name == "tokens.txt" || lower_name == "model.int8.onnx",
        ExtractKind::ToneRu => lower_name == "tokens.txt" || lower_name == "model.onnx",
        ExtractKind::ParakeetEn { fp32 } => {
            if lower_name == "tokens.txt" {
                return true;
            }
            if !lower_name.ends_with(".onnx") {
                return false;
            }
            let is_triplet = lower_name.starts_with("encoder")
                || lower_name.starts_with("decoder")
                || lower_name.starts_with("joiner");
            if fp32 {
                is_triplet && !lower_name.contains("int8")
            } else {
                is_triplet && lower_name.contains("int8")
            }
        }
        ExtractKind::WhisperMultiFp32 => {
            lower_name == "base-tokens.txt"
                || lower_name == "base-encoder.onnx"
                || lower_name == "base-decoder.onnx"
        }
    }
}

fn extract_selected_from_tar_bz2(
    archive_path: &Path,
    target_dir: &Path,
    kind: ExtractKind,
) -> Result<(), String> {
    fs::create_dir_all(target_dir)
        .map_err(|e| format!("Failed to create target dir {}: {e}", target_dir.display()))?;

    let file = File::open(archive_path)
        .map_err(|e| format!("Failed to open archive {}: {e}", archive_path.display()))?;
    let bz = BzDecoder::new(file);
    let mut archive = Archive::new(bz);
    let entries = archive
        .entries()
        .map_err(|e| format!("Failed to read tar.bz2 entries: {e}"))?;

    let mut extracted_count = 0usize;
    for entry_res in entries {
        let mut entry = entry_res.map_err(|e| format!("Corrupt tar.bz2 entry: {e}"))?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let raw_path = entry
            .path()
            .map_err(|e| format!("Invalid tar entry path: {e}"))?
            .to_path_buf();
        let Some(file_name) = raw_path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let lower = file_name.to_ascii_lowercase();
        if !should_extract_entry(&lower, kind) {
            continue;
        }

        let dest = target_dir.join(file_name);
        let tmp = target_dir.join(format!("{file_name}.part"));
        {
            let mut out = File::create(&tmp)
                .map_err(|e| format!("Failed to create {}: {e}", tmp.display()))?;
            let mut buf = [0u8; 64 * 1024];
            loop {
                let n = entry
                    .read(&mut buf)
                    .map_err(|e| format!("Read error extracting {file_name}: {e}"))?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n])
                    .map_err(|e| format!("Write error extracting {file_name}: {e}"))?;
            }
            out.flush()
                .map_err(|e| format!("Flush error extracting {file_name}: {e}"))?;
        }

        fs::rename(&tmp, &dest)
            .or_else(|_| {
                let _ = fs::remove_file(&dest);
                fs::rename(&tmp, &dest)
            })
            .map_err(|e| format!("Failed to finalize {}: {e}", dest.display()))?;
        extracted_count += 1;
    }

    if extracted_count == 0 {
        return Err("Archive did not contain expected model files".to_string());
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn emit_progress(
    app: &AppHandle,
    stage: &str,
    engine_id: &str,
    language: &str,
    precision: &str,
    current_file: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
    percent: f64,
    message: String,
) {
    let _ = app.emit(
        "download-progress",
        DownloadProgressEvent {
            stage: stage.to_string(),
            engine_id: engine_id.to_string(),
            language: language.to_string(),
            precision: precision.to_string(),
            current_file: current_file.to_string(),
            downloaded_bytes,
            total_bytes,
            percent,
            message,
        },
    );
}

fn emit_error(
    app: &AppHandle,
    engine_id: &str,
    language: &str,
    precision: &str,
    current_file: &str,
    err: &str,
) {
    emit_progress(
        app,
        "error",
        engine_id,
        language,
        precision,
        current_file,
        0,
        0,
        0.0,
        err.to_string(),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kws_extract_filter_separates_int8_and_fp32() {
        assert!(should_extract_entry(
            "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
            ExtractKind::KwsEn { fp32: false }
        ));
        assert!(!should_extract_entry(
            "encoder-epoch-12-avg-2-chunk-16-left-64.onnx",
            ExtractKind::KwsEn { fp32: false }
        ));
        assert!(should_extract_entry(
            "encoder-epoch-12-avg-2-chunk-16-left-64.onnx",
            ExtractKind::KwsEn { fp32: true }
        ));
        assert!(!should_extract_entry(
            "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
            ExtractKind::KwsEn { fp32: true }
        ));
        assert!(should_extract_entry("tokens.txt", ExtractKind::KwsEn { fp32: true }));
    }

    #[test]
    fn gigaam_ru_effective_precision_falls_back_to_int8() {
        assert_eq!(
            effective_precision(LocalEngineId::GigaamParakeet, "ru", "fp32"),
            "int8"
        );
        assert_eq!(
            effective_precision(LocalEngineId::GigaamParakeet, "en", "fp32"),
            "fp32"
        );
        assert_eq!(
            effective_precision(LocalEngineId::Whisper, "multi", "fp32"),
            "fp32"
        );
    }

    #[test]
    fn tone_model_metadata_and_extract_filter() {
        assert_eq!(engine_languages(LocalEngineId::Tone), &["ru"]);
        assert_eq!(effective_precision(LocalEngineId::Tone, "ru", "int8"), "fp32");
        assert!(!supports_int8(LocalEngineId::Tone, "ru"));
        assert!(supports_fp32(LocalEngineId::Tone, "ru"));
        assert!(validate_lang_for_engine(LocalEngineId::Tone, "ru").is_ok());
        assert!(validate_lang_for_engine(LocalEngineId::Tone, "en").is_err());
        assert!(should_extract_entry("model.onnx", ExtractKind::ToneRu));
        assert!(should_extract_entry("tokens.txt", ExtractKind::ToneRu));
        assert!(!should_extract_entry("test.wav", ExtractKind::ToneRu));
        assert_eq!(LocalEngineId::from_str("t_one"), Some(LocalEngineId::Tone));
    }

    #[test]
    fn gigaam_v4_model_metadata_and_urls() {
        assert_eq!(engine_languages(LocalEngineId::GigaAmV4), &["multi"]);
        assert_eq!(effective_precision(LocalEngineId::GigaAmV4, "multi", "fp32"), "int8");
        assert!(!supports_fp32(LocalEngineId::GigaAmV4, "multi"));
        assert!(LocalEngineId::GigaAmV4.needs_vad());
        assert!(LocalEngineId::GigaAmV4.is_multilingual());
        assert_eq!(LocalEngineId::from_str("gigaam_v4"), Some(LocalEngineId::GigaAmV4));
        assert_eq!(GIGAAM_V4_INT8_FILES.len(), 4);
    }
}
