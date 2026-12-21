use std::path::Path;
use std::thread;

pub const MIN_LAUNCH_COOLDOWN_MS: u64 = 5_000;

/// Normalizes a user-provided launch target:
/// - trims whitespace and surrounding double quotes (from Explorer "Copy as path")
/// - converts bare numeric Steam AppIDs (e.g. `730`) to `steam://rungameid/730`
pub fn normalize_launch_target(raw: &str) -> String {
    let mut trimmed = raw.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        trimmed = trimmed[1..trimmed.len() - 1].trim();
    }
    if !trimmed.is_empty() && trimmed.chars().all(|c| c.is_ascii_digit()) {
        return format!("steam://rungameid/{trimmed}");
    }
    trimmed.to_string()
}

pub fn validate_launch_target(raw: &str, ui_en: bool) -> Result<String, String> {
    let normalized = normalize_launch_target(raw);
    if normalized.is_empty() {
        return Err(if ui_en {
            "Enter an app path (.exe/.lnk), URL, or Steam AppID".to_string()
        } else {
            "Укажите путь к программе (.exe/.lnk), ссылку или Steam AppID".to_string()
        });
    }
    Ok(normalized)
}

/// Returns a compact user-friendly badge label for UI cards and Live Log.
pub fn format_launch_label(raw: &str) -> String {
    let normalized = normalize_launch_target(raw);
    let lower = normalized.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix("steam://rungameid/") {
        let id = rest.split('/').next().unwrap_or(rest).trim();
        if !id.is_empty() {
            return format!("Steam #{id}");
        }
    }
    if lower.starts_with("http://") || lower.starts_with("https://") {
        let without_scheme = normalized
            .split_once("://")
            .map(|(_, r)| r)
            .unwrap_or(&normalized);
        let host = without_scheme
            .split(['/', '?', '#'])
            .next()
            .unwrap_or(without_scheme);
        let clean = host.strip_prefix("www.").unwrap_or(host);
        if !clean.is_empty() {
            return clean.to_string();
        }
    }
    if let Some(file_name) = Path::new(&normalized)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
    {
        return file_name.to_string();
    }
    let truncated: String = normalized.chars().take(28).collect();
    if normalized.chars().count() > 28 {
        format!("{truncated}…")
    } else {
        truncated
    }
}

/// Spawns target execution on a dedicated background thread so STT/audio never stalls.
pub fn launch_target_async(raw_target: String) {
    let target = normalize_launch_target(&raw_target);
    if target.is_empty() {
        return;
    }

    let _ = thread::Builder::new()
        .name("voicebind-launch".to_string())
        .spawn(move || {
            if let Err(err) = launch_target_blocking(&target) {
                eprintln!("[VoiceBind][launch] Failed to launch \"{target}\": {err}");
            } else {
                eprintln!("[VoiceBind][launch] Launched \"{target}\"");
            }
        });
}

#[cfg(windows)]
fn launch_target_blocking(target: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
    }

    const SW_SHOWNORMAL: i32 = 1;

    let is_uri = target.contains("://");
    let path_obj = Path::new(target);
    if !is_uri && !path_obj.exists() {
        return Err("File or path does not exist".to_string());
    }

    let to_wide = |s: &str| -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    };

    let op_w = to_wide("open");
    let file_w = to_wide(target);

    // For local executables/shortcuts, set CWD to parent directory so games find their assets.
    let dir_w = if !is_uri {
        path_obj
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .and_then(|p| p.to_str())
            .map(to_wide)
    } else {
        None
    };

    let dir_ptr = dir_w.as_ref().map_or(ptr::null(), |v| v.as_ptr());

    let result = unsafe {
        ShellExecuteW(
            0,
            op_w.as_ptr(),
            file_w.as_ptr(),
            ptr::null(),
            dir_ptr,
            SW_SHOWNORMAL,
        )
    };

    // ShellExecuteW returns > 32 on success.
    if result <= 32 {
        return Err(format!("ShellExecuteW error code {result}"));
    }
    Ok(())
}

#[cfg(not(windows))]
fn launch_target_blocking(target: &str) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(target)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Failed to spawn launcher: {e}"))
}

/// Opens a native file picker filtered for `.exe` and `.lnk` shortcuts.
/// Preserves the exact `.lnk` shortcut path (`OFN_NODEREFERENCELINKS`).
#[cfg(windows)]
pub fn pick_launch_file_dialog(owner_hwnd: isize, ui_en: bool) -> Result<Option<String>, String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    #[repr(C)]
    struct OpenFileNameW {
        l_struct_size: u32,
        hwnd_owner: isize,
        h_instance: isize,
        lpstr_filter: *const u16,
        lpstr_custom_filter: *mut u16,
        n_max_cust_filter: u32,
        n_filter_index: u32,
        lpstr_file: *mut u16,
        n_max_file: u32,
        lpstr_file_title: *mut u16,
        n_max_file_title: u32,
        lpstr_initial_dir: *const u16,
        lpstr_title: *const u16,
        flags: u32,
        n_file_offset: u16,
        n_file_extension: u16,
        lpstr_def_ext: *const u16,
        l_cust_data: isize,
        lpfn_hook: isize,
        lp_template_name: *const u16,
        pv_reserved: isize,
        dw_reserved: u32,
        flags_ex: u32,
    }

    #[link(name = "comdlg32")]
    extern "system" {
        fn GetOpenFileNameW(ofn: *mut OpenFileNameW) -> i32;
    }

    const OFN_EXPLORER: u32 = 0x0008_0000;
    const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    const OFN_NODEREFERENCELINKS: u32 = 0x0010_0000;

    let filter_str = if ui_en {
        "Programs & Shortcuts (*.exe;*.lnk)\0*.exe;*.lnk\0All Files (*.*)\0*.*\0\0"
    } else {
        "Программы и ярлыки (*.exe;*.lnk)\0*.exe;*.lnk\0Все файлы (*.*)\0*.*\0\0"
    };
    let title_str = if ui_en {
        "Select application or shortcut"
    } else {
        "Выберите программу или ярлык"
    };

    let filter_w: Vec<u16> = OsStr::new(filter_str).encode_wide().collect();
    let title_w: Vec<u16> = OsStr::new(title_str).encode_wide().chain(Some(0)).collect();
    let mut file_buf = vec![0u16; 32_768];

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner: owner_hwnd,
        h_instance: 0,
        lpstr_filter: filter_w.as_ptr(),
        lpstr_custom_filter: ptr::null_mut(),
        n_max_cust_filter: 0,
        n_filter_index: 1,
        lpstr_file: file_buf.as_mut_ptr(),
        n_max_file: file_buf.len() as u32,
        lpstr_file_title: ptr::null_mut(),
        n_max_file_title: 0,
        lpstr_initial_dir: ptr::null(),
        lpstr_title: title_w.as_ptr(),
        flags: OFN_EXPLORER
            | OFN_FILEMUSTEXIST
            | OFN_PATHMUSTEXIST
            | OFN_NOCHANGEDIR
            | OFN_NODEREFERENCELINKS,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: ptr::null(),
        l_cust_data: 0,
        lpfn_hook: 0,
        lp_template_name: ptr::null(),
        pv_reserved: 0,
        dw_reserved: 0,
        flags_ex: 0,
    };

    let ok = unsafe { GetOpenFileNameW(&mut ofn) };
    if ok == 0 {
        return Ok(None);
    }

    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    let path = String::from_utf16_lossy(&file_buf[..len]);
    let trimmed = path.trim().to_string();
    if trimmed.is_empty() {
        Ok(None)
    } else {
        Ok(Some(trimmed))
    }
}

#[cfg(not(windows))]
pub fn pick_launch_file_dialog(_owner_hwnd: isize, _ui_en: bool) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(windows)]
fn run_json_file_dialog(
    owner_hwnd: isize,
    title: &str,
    default_name: Option<&str>,
    is_save: bool,
) -> Result<Option<String>, String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    #[repr(C)]
    struct OpenFileNameW {
        l_struct_size: u32,
        hwnd_owner: isize,
        h_instance: isize,
        lpstr_filter: *const u16,
        lpstr_custom_filter: *mut u16,
        n_max_cust_filter: u32,
        n_filter_index: u32,
        lpstr_file: *mut u16,
        n_max_file: u32,
        lpstr_file_title: *mut u16,
        n_max_file_title: u32,
        lpstr_initial_dir: *const u16,
        lpstr_title: *const u16,
        flags: u32,
        n_file_offset: u16,
        n_file_extension: u16,
        lpstr_def_ext: *const u16,
        l_cust_data: isize,
        lpfn_hook: isize,
        lp_template_name: *const u16,
        pv_reserved: isize,
        dw_reserved: u32,
        flags_ex: u32,
    }

    #[link(name = "comdlg32")]
    extern "system" {
        fn GetOpenFileNameW(ofn: *mut OpenFileNameW) -> i32;
        fn GetSaveFileNameW(ofn: *mut OpenFileNameW) -> i32;
    }

    const OFN_EXPLORER: u32 = 0x0008_0000;
    const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_OVERWRITEPROMPT: u32 = 0x0000_0002;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;

    let filter_w: Vec<u16> = OsStr::new("VoiceBind Folder (*.json)\0*.json\0All Files (*.*)\0*.*\0\0")
        .encode_wide()
        .collect();
    let title_w: Vec<u16> = OsStr::new(title).encode_wide().chain(Some(0)).collect();
    let def_ext_w: Vec<u16> = OsStr::new("json").encode_wide().chain(Some(0)).collect();
    let mut file_buf = vec![0u16; 1024];
    if let Some(name) = default_name {
        let encoded: Vec<u16> = OsStr::new(name).encode_wide().collect();
        let copy_len = encoded.len().min(file_buf.len().saturating_sub(1));
        file_buf[..copy_len].copy_from_slice(&encoded[..copy_len]);
    }

    let flags = if is_save {
        OFN_EXPLORER | OFN_PATHMUSTEXIST | OFN_OVERWRITEPROMPT | OFN_NOCHANGEDIR
    } else {
        OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR
    };

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner: owner_hwnd,
        h_instance: 0,
        lpstr_filter: filter_w.as_ptr(),
        lpstr_custom_filter: ptr::null_mut(),
        n_max_cust_filter: 0,
        n_filter_index: 1,
        lpstr_file: file_buf.as_mut_ptr(),
        n_max_file: file_buf.len() as u32,
        lpstr_file_title: ptr::null_mut(),
        n_max_file_title: 0,
        lpstr_initial_dir: ptr::null(),
        lpstr_title: title_w.as_ptr(),
        flags,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: def_ext_w.as_ptr(),
        l_cust_data: 0,
        lpfn_hook: 0,
        lp_template_name: ptr::null(),
        pv_reserved: 0,
        dw_reserved: 0,
        flags_ex: 0,
    };

    let ok = unsafe {
        if is_save {
            GetSaveFileNameW(&mut ofn)
        } else {
            GetOpenFileNameW(&mut ofn)
        }
    };
    if ok == 0 {
        return Ok(None);
    }

    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    let path = String::from_utf16_lossy(&file_buf[..len]).trim().to_string();
    if path.is_empty() {
        Ok(None)
    } else {
        Ok(Some(path))
    }
}

#[cfg(windows)]
pub fn pick_save_json_dialog(
    owner_hwnd: isize,
    default_name: &str,
    ui_en: bool,
) -> Result<Option<String>, String> {
    let title = if ui_en {
        "Export folder profile (.json)"
    } else {
        "Экспорт папки биндов (.json)"
    };
    run_json_file_dialog(owner_hwnd, title, Some(default_name), true)
}

#[cfg(windows)]
pub fn pick_open_json_dialog(owner_hwnd: isize, ui_en: bool) -> Result<Option<String>, String> {
    let title = if ui_en {
        "Import folder profile (.json)"
    } else {
        "Импорт папки биндов (.json)"
    };
    run_json_file_dialog(owner_hwnd, title, None, false)
}

#[cfg(windows)]
pub fn pick_open_wav_dialog(owner_hwnd: isize, ui_en: bool) -> Result<Option<String>, String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    #[repr(C)]
    struct OpenFileNameW {
        l_struct_size: u32,
        hwnd_owner: isize,
        h_instance: isize,
        lpstr_filter: *const u16,
        lpstr_custom_filter: *mut u16,
        n_max_cust_filter: u32,
        n_filter_index: u32,
        lpstr_file: *mut u16,
        n_max_file: u32,
        lpstr_file_title: *mut u16,
        n_max_file_title: u32,
        lpstr_initial_dir: *const u16,
        lpstr_title: *const u16,
        flags: u32,
        n_file_offset: u16,
        n_file_extension: u16,
        lpstr_def_ext: *const u16,
        l_cust_data: isize,
        lpfn_hook: isize,
        lp_template_name: *const u16,
        pv_reserved: isize,
        dw_reserved: u32,
        flags_ex: u32,
    }

    #[link(name = "comdlg32")]
    extern "system" {
        fn GetOpenFileNameW(ofn: *mut OpenFileNameW) -> i32;
    }

    const OFN_EXPLORER: u32 = 0x0008_0000;
    const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;

    let filter_w: Vec<u16> = OsStr::new("WAV Audio (*.wav)\0*.wav\0All Files (*.*)\0*.*\0\0")
        .encode_wide()
        .collect();
    let title = if ui_en {
        "Select WAV file for dry-run test"
    } else {
        "Выберите WAV-файл для тестового прогона"
    };
    let title_w: Vec<u16> = OsStr::new(title).encode_wide().chain(Some(0)).collect();
    let def_ext_w: Vec<u16> = OsStr::new("wav").encode_wide().chain(Some(0)).collect();
    let mut file_buf = vec![0u16; 1024];

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner: owner_hwnd,
        h_instance: 0,
        lpstr_filter: filter_w.as_ptr(),
        lpstr_custom_filter: ptr::null_mut(),
        n_max_cust_filter: 0,
        n_filter_index: 1,
        lpstr_file: file_buf.as_mut_ptr(),
        n_max_file: file_buf.len() as u32,
        lpstr_file_title: ptr::null_mut(),
        n_max_file_title: 0,
        lpstr_initial_dir: ptr::null(),
        lpstr_title: title_w.as_ptr(),
        flags: OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: def_ext_w.as_ptr(),
        l_cust_data: 0,
        lpfn_hook: 0,
        lp_template_name: ptr::null(),
        pv_reserved: 0,
        dw_reserved: 0,
        flags_ex: 0,
    };

    if unsafe { GetOpenFileNameW(&mut ofn) } == 0 {
        return Ok(None);
    }
    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    let path = String::from_utf16_lossy(&file_buf[..len]).trim().to_string();
    Ok((!path.is_empty()).then_some(path))
}

#[cfg(not(windows))]
pub fn pick_open_wav_dialog(_owner_hwnd: isize, _ui_en: bool) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(not(windows))]
pub fn pick_save_json_dialog(
    _owner_hwnd: isize,
    _default_name: &str,
    _ui_en: bool,
) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(not(windows))]
pub fn pick_open_json_dialog(_owner_hwnd: isize, _ui_en: bool) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_steam_appid_and_quotes() {
        assert_eq!(normalize_launch_target("730"), "steam://rungameid/730");
        assert_eq!(normalize_launch_target("  570  "), "steam://rungameid/570");
        assert_eq!(
            normalize_launch_target("\"C:\\Games\\CS2\\cs2.exe\""),
            "C:\\Games\\CS2\\cs2.exe"
        );
        assert_eq!(
            normalize_launch_target("https://store.steampowered.com/app/730"),
            "https://store.steampowered.com/app/730"
        );
    }

    #[test]
    fn formats_compact_launch_labels() {
        assert_eq!(format_launch_label("730"), "Steam #730");
        assert_eq!(format_launch_label("steam://rungameid/1091500"), "Steam #1091500");
        assert_eq!(format_launch_label("C:\\Games\\app.exe"), "app.exe");
        assert_eq!(format_launch_label("C:\\Users\\Me\\Desktop\\Discord.lnk"), "Discord.lnk");
        assert_eq!(
            format_launch_label("https://www.youtube.com/watch?v=123"),
            "youtube.com"
        );
    }

    #[test]
    fn validates_non_empty_launch_target() {
        assert!(validate_launch_target("   ", true).is_err());
        assert_eq!(
            validate_launch_target("730", false).unwrap(),
            "steam://rungameid/730"
        );
    }

    #[cfg(all(windows, target_pointer_width = "64"))]
    #[test]
    fn openfilenamew_size_matches_win64_abi() {
        #[repr(C)]
        struct Check {
            l_struct_size: u32,
            hwnd_owner: isize,
            h_instance: isize,
            lpstr_filter: *const u16,
            lpstr_custom_filter: *mut u16,
            n_max_cust_filter: u32,
            n_filter_index: u32,
            lpstr_file: *mut u16,
            n_max_file: u32,
            lpstr_file_title: *mut u16,
            n_max_file_title: u32,
            lpstr_initial_dir: *const u16,
            lpstr_title: *const u16,
            flags: u32,
            n_file_offset: u16,
            n_file_extension: u16,
            lpstr_def_ext: *const u16,
            l_cust_data: isize,
            lpfn_hook: isize,
            lp_template_name: *const u16,
            pv_reserved: isize,
            dw_reserved: u32,
            flags_ex: u32,
        }
        assert_eq!(std::mem::size_of::<Check>(), 152);
    }
}
