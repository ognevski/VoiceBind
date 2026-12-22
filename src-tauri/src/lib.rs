pub mod actions;
pub mod audio;
pub mod cloud;
pub mod config;
pub mod keys;
pub mod models;
pub mod sound_trigger;
pub mod stt;
pub mod tray;

use actions::{
    launch_target_async, pick_launch_file_dialog, pick_open_json_dialog, pick_open_wav_dialog,
    pick_save_json_dialog, validate_launch_target,
};
use audio::{list_input_devices, AudioCapture, AudioChunk, AudioDeviceInfo, TARGET_SAMPLE_RATE};
use cloud::{test_cloud_connection_impl, CloudTestResult};
use config::{
    load_config, sanitize_config, save_config, ActionType, AppConfig, AppSettings, BindEntry,
    BindFolder, ExportedFolderBundle, Language, MacroStep, SttMode, TriggerType,
    DEFAULT_FOLDER_ID,
};
use crossbeam_channel::bounded;
use keys::{
    combo_contains_esc, is_windows_system_key, key_to_vk_code, macro_step_ctrl_transition,
    validate_combo, KeyExecutor,
};
use models::{
    build_models_catalog, delete_local_model_impl, download_local_model_impl, LocalModelsCatalog,
};
use serde::Serialize;
use sound_trigger::{
    auto_trim_sound_sample_file, delete_all_samples_for_bind, delete_sound_sample_file,
    denoise_sound_sample_file, get_sound_sample_edit_info, read_sound_sample_bytes,
    reset_sound_sample_file, save_raw_sound_sample_wav, trim_sound_sample_file, SampleEditInfo,
    MAX_SAMPLE_SAMPLES, MAX_SAMPLE_SECONDS,
};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use stt::{run_wav_dry_run, SttController, WavDryRunSummary};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tray::{hide_main_window, TrayController};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SoundRecordLevelEvent {
    elapsed_ms: u64,
    max_ms: u64,
    rms: f32,
    auto_stopped: bool,
}

pub struct ManualRecorderSession {
    bind_id: String,
    slot: usize,
    stop_flag: Arc<AtomicBool>,
    samples: Arc<Mutex<Vec<f32>>>,
    join_handle: Option<std::thread::JoinHandle<()>>,
    uses_live_tap: bool,
}

pub struct AppState {
    pub app_data_dir: PathBuf,
    pub user_models_dir: PathBuf,
    pub model_roots: Vec<PathBuf>,
    pub config: Mutex<AppConfig>,
    pub ui_visible: Arc<AtomicBool>,
    pub model_downloading: Arc<AtomicBool>,
    pub sound_recording: Arc<AtomicBool>,
    pub manual_recorder: Mutex<Option<ManualRecorderSession>>,
    pub stt: SttController,
    pub key_executor: KeyExecutor,
    pub reset_hotkey_vk: Arc<AtomicI32>,
    pub hold_to_listen_vk: Arc<AtomicI32>,
    pub discord_ptt_vk: Arc<AtomicI32>,
    pub emergency_stop_vk: Arc<AtomicI32>,
    pub hold_key_down: Arc<AtomicBool>,
    pub discord_ptt_down: Arc<AtomicBool>,
    pub hotkey_stop: Arc<AtomicBool>,
    pub hotkey_handle: Mutex<Option<std::thread::JoinHandle<()>>>,
    pub tray: Mutex<Option<TrayController>>,
}

fn store_vk(slot: &AtomicI32, vk: Option<i32>) {
    slot.store(vk.unwrap_or(-1), Ordering::Relaxed);
}

fn load_vk(slot: &AtomicI32) -> Option<i32> {
    let v = slot.load(Ordering::Relaxed);
    if v >= 0 {
        Some(v)
    } else {
        None
    }
}

fn shutdown_runtime(state: &AppState) {
    state.hotkey_stop.store(true, Ordering::Release);
    if let Ok(mut slot) = state.hotkey_handle.lock() {
        if let Some(handle) = slot.take() {
            let _ = handle.join();
        }
    }
    state.stt.shutdown();
    state.key_executor.shutdown();
}

#[tauri::command]
fn get_config(state: State<AppState>) -> AppConfig {
    state.config.lock().unwrap().clone()
}

#[tauri::command]
fn is_listening(state: State<AppState>) -> bool {
    state.stt.is_listening()
}

#[tauri::command]
fn toggle_listening(state: State<AppState>) -> bool {
    let next = state.stt.toggle_listening();
    if let Some(tray) = state.tray.lock().unwrap().as_ref() {
        tray.set_listening_state(next);
    }
    next
}

#[tauri::command]
fn save_settings(state: State<AppState>, settings: AppSettings) -> Result<AppConfig, String> {
    let mut cfg = state.config.lock().unwrap();
    cfg.settings = settings;
    sanitize_config(&mut cfg);
    save_config(&state.app_data_dir, &cfg)?;
    store_vk(
        &state.reset_hotkey_vk,
        key_to_vk_code(&cfg.settings.phase2_reset_hotkey),
    );
    store_vk(
        &state.hold_to_listen_vk,
        key_to_vk_code(&cfg.settings.hold_to_listen_key),
    );
    store_vk(
        &state.discord_ptt_vk,
        key_to_vk_code(&cfg.settings.discord_ptt_key),
    );
    store_vk(
        &state.emergency_stop_vk,
        key_to_vk_code(&cfg.settings.emergency_stop_hotkey),
    );
    state
        .stt
        .swap_context(cfg.settings.all_binds_disabled, &cfg.folders, &cfg.binds);
    if let Some(tray) = state.tray.lock().unwrap().as_ref() {
        tray.set_ui_language(cfg.settings.ui_language.as_deref());
    }
    state
        .stt
        .update_config(cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone());
    Ok(cfg.clone())
}

#[tauri::command]
fn set_all_binds_disabled(state: State<AppState>, disabled: bool) -> Result<AppConfig, String> {
    let mut cfg = state.config.lock().unwrap();
    cfg.settings.all_binds_disabled = disabled;
    save_config(&state.app_data_dir, &cfg)?;
    state
        .stt
        .swap_context(cfg.settings.all_binds_disabled, &cfg.folders, &cfg.binds);
    state
        .stt
        .update_config(cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone());
    Ok(cfg.clone())
}

#[tauri::command]
fn disable_all_folders(state: State<AppState>) -> Result<AppConfig, String> {
    let mut cfg = state.config.lock().unwrap();
    crate::config::disable_all_folders_in_config(&mut cfg);
    save_config(&state.app_data_dir, &cfg)?;
    state
        .stt
        .swap_context(cfg.settings.all_binds_disabled, &cfg.folders, &cfg.binds);
    state
        .stt
        .update_config(cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone());
    Ok(cfg.clone())
}

#[tauri::command]
fn toggle_phase2(state: State<AppState>, folder_id: String) {
    state.stt.toggle_phase2(folder_id);
}

#[tauri::command]
fn upsert_folder(state: State<AppState>, folder: BindFolder) -> Result<AppConfig, String> {
    let mut cfg = state.config.lock().unwrap();
    if let Some(existing) = cfg.folders.iter_mut().find(|f| f.id == folder.id) {
        *existing = folder;
    } else {
        cfg.folders.push(folder);
    }
    sanitize_config(&mut cfg);
    save_config(&state.app_data_dir, &cfg)?;
    state
        .stt
        .update_config(cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone());
    Ok(cfg.clone())
}

#[tauri::command]
fn toggle_folder(
    state: State<AppState>,
    folder_id: String,
    enabled: bool,
) -> Result<AppConfig, String> {
    let mut cfg = state.config.lock().unwrap();
    if let Some(f) = cfg.folders.iter_mut().find(|f| f.id == folder_id) {
        f.enabled = enabled;
    }
    save_config(&state.app_data_dir, &cfg)?;
    state
        .stt
        .swap_context(cfg.settings.all_binds_disabled, &cfg.folders, &cfg.binds);
    state
        .stt
        .update_config(cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone());
    Ok(cfg.clone())
}

#[tauri::command]
fn delete_folder(state: State<AppState>, folder_id: String) -> Result<AppConfig, String> {
    let mut cfg = state.config.lock().unwrap();
    let ui_en = cfg.settings.ui_language.as_deref() == Some("en");
    if cfg.folders.len() <= 1 {
        return Err(if ui_en {
            "Cannot delete the last remaining folder".to_string()
        } else {
            "Нельзя удалить единственную папку".to_string()
        });
    }
    cfg.folders.retain(|f| f.id != folder_id);
    let fallback_id = cfg
        .folders
        .iter()
        .find(|f| f.id == DEFAULT_FOLDER_ID)
        .map(|f| f.id.clone())
        .unwrap_or_else(|| cfg.folders[0].id.clone());
    for bind in &mut cfg.binds {
        if bind.folder_id.as_deref() == Some(folder_id.as_str()) {
            bind.folder_id = Some(fallback_id.clone());
        }
    }
    sanitize_config(&mut cfg);
    save_config(&state.app_data_dir, &cfg)?;
    state
        .stt
        .update_config(cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone());
    Ok(cfg.clone())
}

#[tauri::command]
fn reset_phase2(state: State<AppState>, folder_id: Option<String>) {
    state.stt.reset_phase2(folder_id);
}

#[tauri::command]
fn get_phase2_states(state: State<AppState>) {
    state.stt.emit_phase2_states();
}

#[tauri::command]
async fn export_folder_to_file(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    folder_id: String,
) -> Result<Option<String>, String> {
    let (ui_en, bundle) = {
        let cfg = state.config.lock().unwrap();
        let en = cfg.settings.ui_language.as_deref() == Some("en");
        let Some(folder) = cfg.folders.iter().find(|f| f.id == folder_id).cloned() else {
            return Err(if en {
                "Folder not found".to_string()
            } else {
                "Папка не найдена".to_string()
            });
        };
        let binds: Vec<BindEntry> = cfg
            .binds
            .iter()
            .filter(|b| b.folder_id.as_deref() == Some(folder_id.as_str()))
            .cloned()
            .collect();
        (en, ExportedFolderBundle { folder, binds })
    };

    let safe_name: String = bundle
        .folder
        .name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let default_file = format!(
        "voicebind-{}.json",
        if safe_name.trim_matches('_').is_empty() {
            "folder"
        } else {
            safe_name.trim_matches('_')
        }
    );

    #[cfg(windows)]
    let owner_hwnd = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner_hwnd = {
        let _ = window;
        0isize
    };

    let Some(path) = tokio::task::spawn_blocking(move || {
        pick_save_json_dialog(owner_hwnd, &default_file, ui_en)
    })
    .await
    .map_err(|e| format!("Save dialog thread failed: {e}"))??
    else {
        return Ok(None);
    };

    let json = serde_json::to_string_pretty(&bundle)
        .map_err(|e| format!("Failed to serialize folder: {e}"))?;
    std::fs::write(&path, json).map_err(|e| format!("Failed to write file: {e}"))?;
    Ok(Some(path))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CatalogMacroStepPreview {
    key: String,
    hold_ms: u64,
    hold_max_ms: Option<u64>,
    delay_after_ms: u64,
    delay_after_max_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CatalogMacroPreviewItem {
    name: String,
    steps: Vec<CatalogMacroStepPreview>,
    removed_steps: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CatalogImportPreview {
    folder_name: String,
    total_binds: usize,
    removed_launch_count: usize,
    removed_win_key_binds: usize,
    stripped_macro_steps: usize,
    removed_empty_macros: usize,
    macros: Vec<CatalogMacroPreviewItem>,
}

fn sanitize_catalog_bundle(
    mut bundle: ExportedFolderBundle,
) -> (ExportedFolderBundle, CatalogImportPreview) {
    let mut removed_launch_count = 0usize;
    let mut removed_win_key_binds = 0usize;
    let mut stripped_macro_steps = 0usize;
    let mut removed_empty_macros = 0usize;
    let mut macros = Vec::new();
    let mut safe_binds = Vec::new();

    for mut bind in bundle.binds.into_iter() {
        if bind.action_type == ActionType::Launch {
            removed_launch_count += 1;
            continue;
        }
        if bind.action_type == ActionType::Key && is_windows_system_key(&bind.key) {
            removed_win_key_binds += 1;
            continue;
        }
        if bind.action_type == ActionType::Macro {
            let orig_steps = bind.macro_steps.take().unwrap_or_default();
            let mut safe_steps = Vec::with_capacity(orig_steps.len());
            let mut removed_here = 0usize;
            let mut ctrl_held = false;
            for step in orig_steps {
                let ctrl_transition = macro_step_ctrl_transition(&step.key);
                let is_esc_while_ctrl_held = ctrl_held && combo_contains_esc(&step.key);
                if is_windows_system_key(&step.key) || is_esc_while_ctrl_held {
                    removed_here += 1;
                    stripped_macro_steps += 1;
                    continue;
                }
                if let Some(down) = ctrl_transition {
                    ctrl_held = down;
                }
                safe_steps.push(step);
            }
            let bind_name = bind
                .phrases
                .first()
                .cloned()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "Macro".to_string());
            if safe_steps.is_empty() {
                removed_empty_macros += 1;
                if removed_here > 0 {
                    macros.push(CatalogMacroPreviewItem {
                        name: bind_name,
                        steps: Vec::new(),
                        removed_steps: removed_here,
                    });
                }
                continue;
            }
            macros.push(CatalogMacroPreviewItem {
                name: bind_name,
                steps: safe_steps
                    .iter()
                    .map(|s| CatalogMacroStepPreview {
                        key: s.key.clone(),
                        hold_ms: s.hold_ms,
                        hold_max_ms: s.hold_max_ms,
                        delay_after_ms: s.delay_after_ms,
                        delay_after_max_ms: s.delay_after_max_ms,
                    })
                    .collect(),
                removed_steps: removed_here,
            });
            bind.macro_steps = Some(safe_steps);
        }
        safe_binds.push(bind);
    }

    let total_binds = safe_binds.len();
    bundle.binds = safe_binds;
    let preview = CatalogImportPreview {
        folder_name: bundle.folder.name.clone(),
        total_binds,
        removed_launch_count,
        removed_win_key_binds,
        stripped_macro_steps,
        removed_empty_macros,
        macros,
    };
    (bundle, preview)
}

fn import_bundle_from_json_str(
    state: &State<'_, AppState>,
    raw: &str,
    ui_en: bool,
    from_catalog: bool,
) -> Result<AppConfig, String> {
    static IMPORT_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

    let parsed: ExportedFolderBundle = serde_json::from_str(raw).map_err(|e| {
        if ui_en {
            format!("Invalid folder JSON: {e}")
        } else {
            format!("Неверный формат JSON-файла папки: {e}")
        }
    })?;

    let mut bundle = if from_catalog {
        sanitize_catalog_bundle(parsed).0
    } else {
        parsed
    };

    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = IMPORT_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let new_folder_id = format!("folder-{ts}-{seq}");
    bundle.folder.id = new_folder_id.clone();

    let mut cfg = state.config.lock().unwrap();
    cfg.folders.push(bundle.folder);
    for (idx, mut bind) in bundle.binds.into_iter().enumerate() {
        bind.id = format!("bind-{ts}-{seq}-{idx}");
        bind.folder_id = Some(new_folder_id.clone());
        // Strip orphaned local WAV filenames on cross-PC / catalog imports
        if bind.trigger_type == TriggerType::Sound {
            if from_catalog {
                bind.sound_samples.clear();
            } else {
                bind.sound_samples.retain(|f| {
                    state
                        .app_data_dir
                        .join("sound_samples")
                        .join(f)
                        .is_file()
                });
            }
        }
        cfg.binds.push(bind);
    }
    sanitize_config(&mut cfg);
    save_config(&state.app_data_dir, &cfg)?;
    state
        .stt
        .update_config(cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone());
    Ok(cfg.clone())
}

#[tauri::command]
fn preview_catalog_import(
    state: State<'_, AppState>,
    json_str: String,
) -> Result<CatalogImportPreview, String> {
    let ui_en = state.config.lock().unwrap().settings.ui_language.as_deref() == Some("en");
    let parsed: ExportedFolderBundle = serde_json::from_str(&json_str).map_err(|e| {
        if ui_en {
            format!("Invalid folder JSON: {e}")
        } else {
            format!("Неверный формат JSON-файла папки: {e}")
        }
    })?;
    Ok(sanitize_catalog_bundle(parsed).1)
}

#[tauri::command]
fn import_folder_from_json(
    state: State<'_, AppState>,
    json_str: String,
) -> Result<AppConfig, String> {
    let ui_en = state.config.lock().unwrap().settings.ui_language.as_deref() == Some("en");
    import_bundle_from_json_str(&state, &json_str, ui_en, true)
}

#[tauri::command]
async fn import_folder_from_file(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<AppConfig>, String> {
    let ui_en = state.config.lock().unwrap().settings.ui_language.as_deref() == Some("en");

    #[cfg(windows)]
    let owner_hwnd = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner_hwnd = {
        let _ = window;
        0isize
    };

    let Some(path) = tokio::task::spawn_blocking(move || pick_open_json_dialog(owner_hwnd, ui_en))
        .await
        .map_err(|e| format!("Open dialog thread failed: {e}"))??
    else {
        return Ok(None);
    };

    let raw = std::fs::read_to_string(&path).map_err(|e| format!("Failed to read file: {e}"))?;
    let cfg = import_bundle_from_json_str(&state, &raw, ui_en, false)?;
    Ok(Some(cfg))
}

#[tauri::command]
fn upsert_bind(state: State<AppState>, mut bind: BindEntry) -> Result<AppConfig, String> {
    let ui_en = state.config.lock().unwrap().settings.ui_language.as_deref() == Some("en");
    match bind.action_type {
        ActionType::Key => {
            bind.key = validate_combo(&bind.key)?;
            bind.launch_target = None;
            bind.macro_steps = None;
        }
        ActionType::Macro => {
            let steps = bind.macro_steps.take().unwrap_or_default();
            if steps.is_empty() {
                return Err(if ui_en {
                    "Add at least one key step to the macro".to_string()
                } else {
                    "Добавьте хотя бы один шаг клавиши в макрос".to_string()
                });
            }
            let mut validated = Vec::with_capacity(steps.len());
            for mut step in steps {
                step.key = validate_combo(&step.key)?;
                validated.push(step);
            }
            bind.macro_steps = Some(validated);
            bind.key.clear();
            bind.launch_target = None;
            bind.hold_duration_ms = None;
        }
        ActionType::Launch => {
            let raw = bind.launch_target.as_deref().unwrap_or("");
            bind.launch_target = Some(validate_launch_target(raw, ui_en)?);
            bind.key.clear();
            bind.hold_duration_ms = None;
            bind.macro_steps = None;
        }
    }
    bind.phrases = bind
        .phrases
        .into_iter()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();
    if bind.trigger_type == TriggerType::Speech && bind.phrases.is_empty() {
        return Err(if ui_en {
            "Add at least one voice phrase".to_string()
        } else {
            "Добавьте хотя бы одну голосовую фразу".to_string()
        });
    }
    if bind.trigger_type == TriggerType::Sound {
        if bind.phrases.is_empty() {
            bind.phrases.push(if ui_en {
                "Sound Trigger".to_string()
            } else {
                "Звуковой триггер".to_string()
            });
        }
        if bind.sound_samples.is_empty() {
            return Err(if ui_en {
                "Record at least one sound sample".to_string()
            } else {
                "Запишите хотя бы один звуковой образец".to_string()
            });
        }
    }

    let mut cfg = state.config.lock().unwrap();
    if let Some(existing) = cfg.binds.iter_mut().find(|b| b.id == bind.id) {
        *existing = bind;
    } else {
        cfg.binds.push(bind);
    }
    sanitize_config(&mut cfg);
    save_config(&state.app_data_dir, &cfg)?;
    state
        .stt
        .update_config(cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone());
    Ok(cfg.clone())
}

#[tauri::command]
fn delete_bind(state: State<AppState>, bind_id: String) -> Result<AppConfig, String> {
    let mut cfg = state.config.lock().unwrap();
    cfg.binds.retain(|b| b.id != bind_id);
    delete_all_samples_for_bind(&state.app_data_dir, &bind_id);
    save_config(&state.app_data_dir, &cfg)?;
    state
        .stt
        .update_config(cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone());
    Ok(cfg.clone())
}

#[tauri::command]
fn toggle_bind(state: State<AppState>, bind_id: String, enabled: bool) -> Result<AppConfig, String> {
    let mut cfg = state.config.lock().unwrap();
    if let Some(b) = cfg.binds.iter_mut().find(|b| b.id == bind_id) {
        b.enabled = enabled;
    }
    save_config(&state.app_data_dir, &cfg)?;
    state
        .stt
        .update_config(cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone());
    Ok(cfg.clone())
}

#[tauri::command]
fn test_bind_key(
    state: State<AppState>,
    key: String,
    hold_duration_ms: Option<u64>,
) -> Result<(), String> {
    let default_hold_ms = state.config.lock().unwrap().settings.key_hold_ms;
    let hold_ms = hold_duration_ms.unwrap_or(default_hold_ms).clamp(15, 60_000);
    let normalized = validate_combo(&key)?;
    state.key_executor.trigger(&normalized, hold_ms)
}

#[tauri::command]
fn test_bind_macro(state: State<AppState>, steps: Vec<MacroStep>) -> Result<(), String> {
    if steps.is_empty() {
        return Err("Empty macro sequence".to_string());
    }
    state.key_executor.trigger_macro(steps)
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err("Only https:// URLs are allowed".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("Invalid characters in URL".to_string());
    }
    launch_target_async(trimmed.to_string());
    Ok(())
}

#[tauri::command]
fn test_launch_target(state: State<AppState>, target: String) -> Result<(), String> {
    let ui_en = state.config.lock().unwrap().settings.ui_language.as_deref() == Some("en");
    let normalized = validate_launch_target(&target, ui_en)?;
    launch_target_async(normalized);
    Ok(())
}

#[tauri::command]
async fn pick_launch_file(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let ui_en = state.config.lock().unwrap().settings.ui_language.as_deref() == Some("en");
    #[cfg(windows)]
    let owner_hwnd = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner_hwnd = {
        let _ = window;
        0isize
    };
    tokio::task::spawn_blocking(move || pick_launch_file_dialog(owner_hwnd, ui_en))
        .await
        .map_err(|e| format!("File picker thread failed: {e}"))?
}

#[tauri::command]
fn delete_sound_sample(state: State<AppState>, file_name: String) -> Result<(), String> {
    delete_sound_sample_file(&state.app_data_dir, &file_name)
}

#[tauri::command]
fn cleanup_bind_sound_samples(state: State<AppState>, bind_id: String) -> Result<(), String> {
    // Only remove unreferenced samples if bind isn't currently saved
    let exists = state
        .config
        .lock()
        .unwrap()
        .binds
        .iter()
        .any(|b| b.id == bind_id);
    if !exists {
        delete_all_samples_for_bind(&state.app_data_dir, &bind_id);
    }
    Ok(())
}

#[tauri::command]
fn get_sound_sample_wav(state: State<AppState>, file_name: String) -> Result<Vec<u8>, String> {
    read_sound_sample_bytes(&state.app_data_dir, &file_name)
}

#[tauri::command]
fn start_manual_sound_recording(
    app: AppHandle,
    state: State<AppState>,
    bind_id: String,
    slot: usize,
) -> Result<(), String> {
    let (ui_en, input_device) = {
        let cfg = state.config.lock().unwrap();
        (
            cfg.settings.ui_language.as_deref() == Some("en"),
            cfg.settings.input_device.clone(),
        )
    };

    if state
        .sound_recording
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(if ui_en {
            "A sound recording is already in progress".to_string()
        } else {
            "Запись звука уже выполняется".to_string()
        });
    }

    let stt = state.stt.clone();
    let is_listening = stt.is_listening();
    let (tx, rx) = bounded::<AudioChunk>(256);

    // Confirm temporary AudioCapture can start before spawning the recorder thread
    let (init_tx, init_rx) = bounded::<Result<(), String>>(1);

    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_flag_bg = Arc::clone(&stop_flag);
    let samples = Arc::new(Mutex::new(Vec::<f32>::with_capacity(MAX_SAMPLE_SAMPLES)));
    let samples_bg = Arc::clone(&samples);
    let stt_bg = stt.clone();
    let app_bg = app.clone();
    let max_ms = (MAX_SAMPLE_SECONDS * 1000) as u64;

    if is_listening {
        stt.set_sample_recorder(Some(tx.clone()));
    }

    let join_handle = std::thread::Builder::new()
        .name("voicebind-manual-rec".to_string())
        .spawn(move || {
            let _temp_capture = if is_listening {
                let _ = init_tx.send(Ok(()));
                None
            } else {
                match AudioCapture::start(input_device.as_deref(), tx, ui_en) {
                    Ok(cap) => {
                        let _ = init_tx.send(Ok(()));
                        Some(cap)
                    }
                    Err(err) => {
                        let _ = init_tx.send(Err(err));
                        return;
                    }
                }
            };

            let mut last_emit = Instant::now();
            while !stop_flag_bg.load(Ordering::Relaxed) {
                match rx.recv_timeout(Duration::from_millis(40)) {
                    Ok(chunk) => {
                        let (collected_len, hit_limit) = {
                            let mut buf = samples_bg.lock().unwrap();
                            let rem = MAX_SAMPLE_SAMPLES.saturating_sub(buf.len());
                            let take = rem.min(chunk.samples.len());
                            buf.extend_from_slice(&chunk.samples[..take]);
                            (buf.len(), buf.len() >= MAX_SAMPLE_SAMPLES)
                        };
                        let elapsed_ms = ((collected_len as u64) * 1000) / (TARGET_SAMPLE_RATE as u64);
                        if hit_limit {
                            let _ = app_bg.emit(
                                "sound-record-level",
                                SoundRecordLevelEvent {
                                    elapsed_ms: max_ms,
                                    max_ms,
                                    rms: chunk.rms,
                                    auto_stopped: true,
                                },
                            );
                            break;
                        }
                        if last_emit.elapsed() >= Duration::from_millis(55) {
                            last_emit = Instant::now();
                            let _ = app_bg.emit(
                                "sound-record-level",
                                SoundRecordLevelEvent {
                                    elapsed_ms,
                                    max_ms,
                                    rms: chunk.rms,
                                    auto_stopped: false,
                                },
                            );
                        }
                    }
                    Err(crossbeam_channel::RecvTimeoutError::Timeout) => continue,
                    Err(crossbeam_channel::RecvTimeoutError::Disconnected) => break,
                }
            }

            if is_listening {
                stt_bg.set_sample_recorder(None);
            }
        })
        .map_err(|e| {
            if is_listening {
                stt.set_sample_recorder(None);
            }
            state.sound_recording.store(false, Ordering::SeqCst);
            format!("Failed to start recording thread: {e}")
        })?;

    match init_rx.recv_timeout(Duration::from_secs(5)) {
        Ok(Ok(())) => {
            *state.manual_recorder.lock().unwrap() = Some(ManualRecorderSession {
                bind_id,
                slot,
                stop_flag,
                samples,
                join_handle: Some(join_handle),
                uses_live_tap: is_listening,
            });
            Ok(())
        }
        Ok(Err(err)) => {
            stop_flag.store(true, Ordering::SeqCst);
            let _ = join_handle.join();
            state.sound_recording.store(false, Ordering::SeqCst);
            Err(err)
        }
        Err(_) => {
            stop_flag.store(true, Ordering::SeqCst);
            if is_listening {
                stt.set_sample_recorder(None);
            }
            state.sound_recording.store(false, Ordering::SeqCst);
            Err("Timed out initializing microphone recording".to_string())
        }
    }
}

#[tauri::command]
async fn stop_manual_sound_recording(state: State<'_, AppState>) -> Result<SampleEditInfo, String> {
    let ui_en = state.config.lock().unwrap().settings.ui_language.as_deref() == Some("en");
    let session_opt = state.manual_recorder.lock().unwrap().take();
    let Some(mut session) = session_opt else {
        state.sound_recording.store(false, Ordering::SeqCst);
        return Err(if ui_en {
            "No active recording".to_string()
        } else {
            "Нет активной записи".to_string()
        });
    };

    session.stop_flag.store(true, Ordering::SeqCst);
    let stt = state.stt.clone();
    let app_data_dir = state.app_data_dir.clone();
    let rec_flag = Arc::clone(&state.sound_recording);

    let res = tokio::task::spawn_blocking(move || {
        if let Some(handle) = session.join_handle.take() {
            let _ = handle.join();
        }
        if session.uses_live_tap {
            stt.set_sample_recorder(None);
        }
        let collected = session.samples.lock().unwrap().clone();
        rec_flag.store(false, Ordering::SeqCst);
        save_raw_sound_sample_wav(&app_data_dir, &session.bind_id, session.slot, &collected, ui_en)
    })
    .await
    .map_err(|e| format!("Failed to finalize recording: {e}"))?;

    if res.is_ok() {
        let binds = state.config.lock().unwrap().binds.clone();
        state.stt.reload_sound_engine(binds);
    }
    res
}

#[tauri::command]
fn cancel_manual_sound_recording(state: State<AppState>) {
    let session_opt = state.manual_recorder.lock().unwrap().take();
    if let Some(mut session) = session_opt {
        session.stop_flag.store(true, Ordering::SeqCst);
        if session.uses_live_tap {
            state.stt.set_sample_recorder(None);
        }
        if let Some(handle) = session.join_handle.take() {
            let _ = handle.join();
        }
    }
    state.sound_recording.store(false, Ordering::SeqCst);
}

#[tauri::command]
fn get_sound_sample_info(state: State<AppState>, file_name: String) -> Result<SampleEditInfo, String> {
    get_sound_sample_edit_info(&state.app_data_dir, &file_name)
}

#[tauri::command]
fn trim_sound_sample(
    state: State<AppState>,
    file_name: String,
    start_ms: u64,
    end_ms: u64,
) -> Result<SampleEditInfo, String> {
    let ui_en = state.config.lock().unwrap().settings.ui_language.as_deref() == Some("en");
    let info = trim_sound_sample_file(&state.app_data_dir, &file_name, start_ms, end_ms, ui_en)?;
    let binds = state.config.lock().unwrap().binds.clone();
    state.stt.reload_sound_engine(binds);
    Ok(info)
}

#[tauri::command]
fn auto_trim_sound_sample(
    state: State<AppState>,
    file_name: String,
) -> Result<SampleEditInfo, String> {
    let ui_en = state.config.lock().unwrap().settings.ui_language.as_deref() == Some("en");
    let info = auto_trim_sound_sample_file(&state.app_data_dir, &file_name, ui_en)?;
    let binds = state.config.lock().unwrap().binds.clone();
    state.stt.reload_sound_engine(binds);
    Ok(info)
}

#[tauri::command]
fn denoise_sound_sample(
    state: State<AppState>,
    file_name: String,
) -> Result<SampleEditInfo, String> {
    let info = denoise_sound_sample_file(&state.app_data_dir, &file_name)?;
    let binds = state.config.lock().unwrap().binds.clone();
    state.stt.reload_sound_engine(binds);
    Ok(info)
}

#[tauri::command]
fn reset_sound_sample(
    state: State<AppState>,
    file_name: String,
) -> Result<SampleEditInfo, String> {
    let ui_en = state.config.lock().unwrap().settings.ui_language.as_deref() == Some("en");
    let info = reset_sound_sample_file(&state.app_data_dir, &file_name, ui_en)?;
    let binds = state.config.lock().unwrap().binds.clone();
    state.stt.reload_sound_engine(binds);
    Ok(info)
}

#[tauri::command]
fn list_microphones() -> Result<Vec<AudioDeviceInfo>, String> {
    list_input_devices()
}

#[tauri::command]
fn get_local_models_catalog(state: State<AppState>) -> LocalModelsCatalog {
    let settings = state.config.lock().unwrap().settings.clone();
    build_models_catalog(&state.app_data_dir, &state.model_roots, &settings)
}

#[tauri::command]
async fn download_local_model(
    app: AppHandle,
    state: State<'_, AppState>,
    engine_id: String,
    language: String,
    precision: String,
) -> Result<LocalModelsCatalog, String> {
    let ui_en = state.config.lock().unwrap().settings.ui_language.as_deref() == Some("en");
    if state
        .model_downloading
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(if ui_en {
            "A model download is already in progress".to_string()
        } else {
            "Загрузка модели уже выполняется".to_string()
        });
    }

    struct ResetFlag(Arc<AtomicBool>);
    impl Drop for ResetFlag {
        fn drop(&mut self) {
            self.0.store(false, Ordering::SeqCst);
        }
    }
    let _guard = ResetFlag(Arc::clone(&state.model_downloading));

    download_local_model_impl(
        &app,
        &state.app_data_dir,
        &engine_id,
        &language,
        &precision,
        ui_en,
    )
    .await?;

    let (settings, folders, binds) = {
        let cfg = state.config.lock().unwrap();
        (cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone())
    };
    if settings.stt_mode == SttMode::Local && settings.local_engine.as_str() == engine_id {
        state.stt.reload_engine(settings.clone(), folders, binds);
    }

    Ok(build_models_catalog(
        &state.app_data_dir,
        &state.model_roots,
        &settings,
    ))
}

#[tauri::command]
fn delete_local_model(
    state: State<AppState>,
    engine_id: String,
    language: Option<String>,
) -> Result<LocalModelsCatalog, String> {
    delete_local_model_impl(&state.app_data_dir, &engine_id, language.as_deref())?;

    let (settings, folders, binds) = {
        let cfg = state.config.lock().unwrap();
        (cfg.settings.clone(), cfg.folders.clone(), cfg.binds.clone())
    };
    if settings.stt_mode == SttMode::Local && settings.local_engine.as_str() == engine_id {
        state.stt.reload_engine(settings.clone(), folders, binds);
    }

    Ok(build_models_catalog(
        &state.app_data_dir,
        &state.model_roots,
        &settings,
    ))
}

#[tauri::command]
async fn test_cloud_connection(
    state: State<'_, AppState>,
    mode: SttMode,
    api_key: String,
    base_url: String,
    model: String,
    language: Language,
    ui_language: Option<String>,
) -> Result<CloudTestResult, String> {
    let ui_en = ui_language
        .or_else(|| state.config.lock().unwrap().settings.ui_language.clone())
        .as_deref()
        == Some("en");
    test_cloud_connection_impl(mode, api_key, base_url, model, language, ui_en).await
}

#[tauri::command]
fn hide_to_tray(app: AppHandle, state: State<AppState>) {
    hide_main_window(&app, &state.ui_visible);
}

#[tauri::command]
fn set_ui_visible(state: State<AppState>, visible: bool) {
    state.ui_visible.store(visible, Ordering::Relaxed);
    if visible {
        state.stt.emit_status();
    }
}

#[tauri::command]
fn get_status(state: State<AppState>) {
    state.stt.emit_status();
}

#[tauri::command]
async fn test_wav_dry_run(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<WavDryRunSummary>, String> {
    let (settings, folders, binds, ui_en) = {
        let cfg = state.config.lock().unwrap();
        let en = cfg.settings.ui_language.as_deref() == Some("en");
        (
            cfg.settings.clone(),
            cfg.folders.clone(),
            cfg.binds.clone(),
            en,
        )
    };
    #[cfg(windows)]
    let owner_hwnd = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner_hwnd = {
        let _ = window;
        0
    };

    let Some(path_str) =
        tokio::task::spawn_blocking(move || pick_open_wav_dialog(owner_hwnd, ui_en))
            .await
            .map_err(|e| format!("WAV dialog task error: {e}"))??
    else {
        return Ok(None);
    };

    let app = window.app_handle().clone();
    let app_data_dir = state.app_data_dir.clone();
    let model_roots = state.model_roots.clone();
    let phase2_active = state.stt.context_snapshot().phase2_active.clone();

    let summary = tokio::task::spawn_blocking(move || {
        run_wav_dry_run(
            &app,
            &app_data_dir,
            &model_roots,
            std::path::Path::new(&path_str),
            &settings,
            &folders,
            &binds,
            &phase2_active,
        )
    })
    .await
    .map_err(|e| format!("WAV dry-run task error: {e}"))??;

    Ok(Some(summary))
}

fn spawn_global_hotkey_listener(
    app: AppHandle,
    reset_hotkey_vk: Arc<AtomicI32>,
    hold_to_listen_vk: Arc<AtomicI32>,
    discord_ptt_vk: Arc<AtomicI32>,
    emergency_stop_vk: Arc<AtomicI32>,
    hold_key_down: Arc<AtomicBool>,
    discord_ptt_down: Arc<AtomicBool>,
    stop_flag: Arc<AtomicBool>,
    key_executor: KeyExecutor,
    stt: SttController,
) -> Option<std::thread::JoinHandle<()>> {
    #[cfg(windows)]
    {
        #[link(name = "user32")]
        extern "system" {
            fn GetAsyncKeyState(v_key: i32) -> i16;
        }
        std::thread::Builder::new()
            .name("voicebind-global-hotkeys".to_string())
            .spawn(move || {
                let mut reset_was_down = false;
                let mut stop_was_down = false;
                while !stop_flag.load(Ordering::Acquire) {
                    if let Some(vk) = load_vk(&reset_hotkey_vk) {
                        let is_down = (unsafe { GetAsyncKeyState(vk) } as u16 & 0x8000) != 0;
                        if is_down && !reset_was_down {
                            stt.reset_phase2(None);
                        }
                        reset_was_down = is_down;
                    } else {
                        reset_was_down = false;
                    }

                    if let Some(vk) = load_vk(&emergency_stop_vk) {
                        let is_down = (unsafe { GetAsyncKeyState(vk) } as u16 & 0x8000) != 0;
                        if is_down && !stop_was_down {
                            key_executor.cancel_all();
                            let ts = std::time::SystemTime::now()
                                .duration_since(std::time::UNIX_EPOCH)
                                .map(|d| d.as_millis() as u64)
                                .unwrap_or(0);
                            let _ = app.emit("emergency_stop", ts);
                        }
                        stop_was_down = is_down;
                    } else {
                        stop_was_down = false;
                    }

                    let hold_down = load_vk(&hold_to_listen_vk)
                        .map_or(false, |vk| (unsafe { GetAsyncKeyState(vk) } as u16 & 0x8000) != 0);
                    hold_key_down.store(hold_down, Ordering::Relaxed);

                    let ptt_down = load_vk(&discord_ptt_vk)
                        .map_or(false, |vk| (unsafe { GetAsyncKeyState(vk) } as u16 & 0x8000) != 0);
                    discord_ptt_down.store(ptt_down, Ordering::Relaxed);

                    std::thread::sleep(Duration::from_millis(10));
                }
            })
            .ok()
    }
    #[cfg(not(windows))]
    {
        let _ = (
            app,
            reset_hotkey_vk,
            hold_to_listen_vk,
            discord_ptt_vk,
            emergency_stop_vk,
            hold_key_down,
            discord_ptt_down,
            stop_flag,
            key_executor,
            stt,
        );
        None
    }
}

fn resolve_model_roots(app: &AppHandle, user_models_dir: &PathBuf) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = vec![user_models_dir.clone()];
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("models"));
    }
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            candidates.push(exe_dir.join("models"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("models"));
        candidates.push(cwd.join("src-tauri").join("models"));
    }
    // Compile-time manifest dir fallback only for local dev builds
    #[cfg(debug_assertions)]
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("models"));

    let mut deduped = Vec::new();
    for cand in candidates {
        if !deduped.contains(&cand) {
            deduped.push(cand);
        }
    }
    deduped
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(state) = app.try_state::<AppState>() {
            tray::show_main_window(app, &state.ui_visible);
        } else if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));

    builder
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| {
                    dirs::data_dir()
                        .unwrap_or_else(|| PathBuf::from("."))
                        .join("VoiceBind")
                });
            let user_models_dir = app_data_dir.join("models");
            let model_roots = resolve_model_roots(app.handle(), &user_models_dir);
            let initial_cfg = load_config(&app_data_dir);
            let ui_visible = Arc::new(AtomicBool::new(true));
            let hold_key_down = Arc::new(AtomicBool::new(false));
            let discord_ptt_down = Arc::new(AtomicBool::new(false));
            let key_executor = KeyExecutor::spawn();

            let app_handle_for_cb = app.handle().clone();
            let stt = SttController::spawn(
                app.handle().clone(),
                app_data_dir.clone(),
                model_roots.clone(),
                initial_cfg.settings.clone(),
                initial_cfg.folders.clone(),
                initial_cfg.binds.clone(),
                Arc::clone(&ui_visible),
                Arc::clone(&hold_key_down),
                Arc::clone(&discord_ptt_down),
                key_executor.clone(),
                move |listening| {
                    if let Some(state) = app_handle_for_cb.try_state::<AppState>() {
                        if let Some(tray) = state.tray.lock().unwrap().as_ref() {
                            tray.set_listening_state(listening);
                        }
                    }
                },
            );

            let reset_hotkey_vk = Arc::new(AtomicI32::new(
                key_to_vk_code(&initial_cfg.settings.phase2_reset_hotkey).unwrap_or(-1),
            ));
            let hold_to_listen_vk = Arc::new(AtomicI32::new(
                key_to_vk_code(&initial_cfg.settings.hold_to_listen_key).unwrap_or(-1),
            ));
            let discord_ptt_vk = Arc::new(AtomicI32::new(
                key_to_vk_code(&initial_cfg.settings.discord_ptt_key).unwrap_or(-1),
            ));
            let emergency_stop_vk = Arc::new(AtomicI32::new(
                key_to_vk_code(&initial_cfg.settings.emergency_stop_hotkey).unwrap_or(-1),
            ));
            let hotkey_stop = Arc::new(AtomicBool::new(false));
            let hotkey_handle = spawn_global_hotkey_listener(
                app.handle().clone(),
                Arc::clone(&reset_hotkey_vk),
                Arc::clone(&hold_to_listen_vk),
                Arc::clone(&discord_ptt_vk),
                Arc::clone(&emergency_stop_vk),
                Arc::clone(&hold_key_down),
                Arc::clone(&discord_ptt_down),
                Arc::clone(&hotkey_stop),
                key_executor.clone(),
                stt.clone(),
            );

            let stt_for_toggle = stt.clone();
            let app_for_quit = app.handle().clone();
            let tray = TrayController::setup(
                app.handle(),
                initial_cfg.settings.ui_language.as_deref(),
                Arc::clone(&ui_visible),
                move || stt_for_toggle.toggle_listening(),
                move || {
                    if let Some(state) = app_for_quit.try_state::<AppState>() {
                        shutdown_runtime(&state);
                    }
                },
            )
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;

            app.manage(AppState {
                app_data_dir,
                user_models_dir,
                model_roots,
                config: Mutex::new(initial_cfg),
                ui_visible,
                model_downloading: Arc::new(AtomicBool::new(false)),
                sound_recording: Arc::new(AtomicBool::new(false)),
                manual_recorder: Mutex::new(None),
                stt,
                key_executor,
                reset_hotkey_vk,
                hold_to_listen_vk,
                discord_ptt_vk,
                emergency_stop_vk,
                hold_key_down,
                discord_ptt_down,
                hotkey_stop,
                hotkey_handle: Mutex::new(hotkey_handle),
                tray: Mutex::new(Some(tray)),
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            let Some(state) = window.try_state::<AppState>() else {
                return;
            };
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let minimize = state.config.lock().unwrap().settings.minimize_to_tray;
                    if minimize {
                        state.ui_visible.store(false, Ordering::Relaxed);
                        let _ = window.hide();
                        api.prevent_close();
                    } else {
                        shutdown_runtime(&state);
                        tray::remove_tray_icon(window.app_handle());
                    }
                }
                WindowEvent::Focused(focused) => {
                    let visible = window.is_visible().unwrap_or(*focused);
                    let now_visible = *focused && visible;
                    state.ui_visible.store(now_visible, Ordering::Relaxed);
                    if now_visible {
                        state.stt.emit_status();
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            is_listening,
            toggle_listening,
            save_settings,
            set_all_binds_disabled,
            disable_all_folders,
            toggle_phase2,
            upsert_folder,
            toggle_folder,
            delete_folder,
            reset_phase2,
            get_phase2_states,
            export_folder_to_file,
            import_folder_from_file,
            preview_catalog_import,
            import_folder_from_json,
            upsert_bind,
            delete_bind,
            toggle_bind,
            test_bind_key,
            test_bind_macro,
            open_external_url,
            test_launch_target,
            pick_launch_file,
            delete_sound_sample,
            cleanup_bind_sound_samples,
            get_sound_sample_wav,
            start_manual_sound_recording,
            stop_manual_sound_recording,
            cancel_manual_sound_recording,
            get_sound_sample_info,
            trim_sound_sample,
            auto_trim_sound_sample,
            denoise_sound_sample,
            reset_sound_sample,
            list_microphones,
            get_local_models_catalog,
            download_local_model,
            delete_local_model,
            test_cloud_connection,
            hide_to_tray,
            set_ui_visible,
            get_status,
            test_wav_dry_run,
        ])
        .build(tauri::generate_context!())
        .expect("error while building VoiceBind")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<AppState>() {
                    shutdown_runtime(&state);
                }
                tray::remove_tray_icon(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use config::{BindLanguage, MacroStep, PhaseScope};

    #[test]
    fn sanitize_catalog_bundle_strips_win_keys_and_launch_binds() {
        let mk_step = |key: &str| MacroStep {
            key: key.to_string(),
            hold_ms: 30,
            hold_max_ms: None,
            delay_after_ms: 20,
            delay_after_max_ms: None,
        };
        let bundle = ExportedFolderBundle {
            folder: BindFolder::default_general(true),
            binds: vec![
                BindEntry {
                    id: "b1".into(),
                    trigger_type: TriggerType::Speech,
                    phrases: vec!["attack".into()],
                    key: "Win+R".into(),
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
                    folder_id: None,
                    triggers_phase2: false,
                    phase_scope: PhaseScope::Both,
                    phase2_phrases: None,
                },
                BindEntry {
                    id: "b2".into(),
                    trigger_type: TriggerType::Speech,
                    phrases: vec!["run".into()],
                    key: String::new(),
                    enabled: true,
                    language: BindLanguage::En,
                    cooldown_ms: None,
                    hold_duration_ms: None,
                    sound_samples: Vec::new(),
                    sound_threshold: None,
                    threshold: None,
                    action_type: ActionType::Launch,
                    launch_target: Some("cmd.exe".into()),
                    macro_steps: None,
                    folder_id: None,
                    triggers_phase2: false,
                    phase_scope: PhaseScope::Both,
                    phase2_phrases: None,
                },
                BindEntry {
                    id: "b3".into(),
                    trigger_type: TriggerType::Speech,
                    phrases: vec!["combo".into()],
                    key: String::new(),
                    enabled: true,
                    language: BindLanguage::En,
                    cooldown_ms: None,
                    hold_duration_ms: None,
                    sound_samples: Vec::new(),
                    sound_threshold: None,
                    threshold: None,
                    action_type: ActionType::Macro,
                    launch_target: None,
                    macro_steps: Some(vec![
                        mk_step("LWin+r"),
                        mk_step("q"),
                        mk_step("Meta+d"),
                        mk_step("Super"),
                        mk_step("rwin"),
                        mk_step("ctrl+c"),
                    ]),
                    folder_id: None,
                    triggers_phase2: false,
                    phase_scope: PhaseScope::Both,
                    phase2_phrases: None,
                },
                BindEntry {
                    id: "b4".into(),
                    trigger_type: TriggerType::Speech,
                    phrases: vec!["bad_macro".into()],
                    key: String::new(),
                    enabled: true,
                    language: BindLanguage::En,
                    cooldown_ms: None,
                    hold_duration_ms: None,
                    sound_samples: Vec::new(),
                    sound_threshold: None,
                    threshold: None,
                    action_type: ActionType::Macro,
                    launch_target: None,
                    macro_steps: Some(vec![mk_step("win+r")]),
                    folder_id: None,
                    triggers_phase2: false,
                    phase_scope: PhaseScope::Both,
                    phase2_phrases: None,
                },
            ],
        };

        let (clean, preview) = sanitize_catalog_bundle(bundle);
        assert_eq!(preview.removed_win_key_binds, 1);
        assert_eq!(preview.removed_launch_count, 1);
        assert_eq!(preview.stripped_macro_steps, 5);
        assert_eq!(preview.removed_empty_macros, 1);
        assert_eq!(clean.binds.len(), 1);
        let kept_steps: Vec<&str> = clean.binds[0]
            .macro_steps
            .as_ref()
            .unwrap()
            .iter()
            .map(|s| s.key.as_str())
            .collect();
        assert_eq!(kept_steps, vec!["q", "ctrl+c"]);
    }

    #[test]
    fn sanitize_catalog_bundle_blocks_ctrl_esc_combo_and_held_sequence() {
        let mk_step = |key: &str| MacroStep {
            key: key.to_string(),
            hold_ms: 30,
            hold_max_ms: None,
            delay_after_ms: 20,
            delay_after_max_ms: None,
        };
        let mk_bind = |id: &str, action_type: ActionType, key: &str, steps: Option<Vec<MacroStep>>| {
            BindEntry {
                id: id.into(),
                trigger_type: TriggerType::Speech,
                phrases: vec![id.into()],
                key: key.into(),
                enabled: true,
                language: BindLanguage::En,
                cooldown_ms: None,
                hold_duration_ms: None,
                sound_samples: Vec::new(),
                sound_threshold: None,
                threshold: None,
                action_type,
                launch_target: None,
                macro_steps: steps,
                folder_id: None,
                triggers_phase2: false,
                phase_scope: PhaseScope::Both,
                phase2_phrases: None,
            }
        };
        let bundle = ExportedFolderBundle {
            folder: BindFolder::default_general(true),
            binds: vec![
                mk_bind("k1", ActionType::Key, "Ctrl+Esc", None),
                mk_bind("k2", ActionType::Key, "LCtrl+Shift+Escape", None),
                mk_bind(
                    "m1",
                    ActionType::Macro,
                    "",
                    Some(vec![
                        mk_step("RCtrl+Escape"),
                        mk_step("Control+Esc"),
                        mk_step("e"),
                        mk_step("KeyDown(Ctrl)"),
                        mk_step("esc"),
                        mk_step("KeyUp(Ctrl)"),
                        mk_step("esc"),
                    ]),
                ),
            ],
        };

        let (clean, preview) = sanitize_catalog_bundle(bundle);
        assert_eq!(preview.removed_win_key_binds, 2);
        assert_eq!(preview.stripped_macro_steps, 3);
        assert_eq!(clean.binds.len(), 1);
        let kept: Vec<&str> = clean.binds[0]
            .macro_steps
            .as_ref()
            .unwrap()
            .iter()
            .map(|s| s.key.as_str())
            .collect();
        // `esc` while Ctrl is held is stripped; standalone `esc` after KeyUp(Ctrl) is allowed.
        assert_eq!(kept, vec!["e", "KeyDown(Ctrl)", "KeyUp(Ctrl)", "esc"]);
    }
}
