use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::menu::{MenuBuilder, MenuItem, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

pub const TRAY_ID: &str = "voicebind-tray";

pub struct TrayController {
    show_item: MenuItem<Wry>,
    toggle_item: MenuItem<Wry>,
    quit_item: MenuItem<Wry>,
    tray_icon: TrayIcon<Wry>,
    is_listening: Arc<AtomicBool>,
    is_en: Arc<AtomicBool>,
}

fn tray_labels(en: bool, listening: bool) -> (&'static str, &'static str, &'static str, &'static str) {
    if en {
        let toggle = if listening { "Pause" } else { "Listen" };
        let tooltip = if listening {
            "VoiceBind — Listening active"
        } else {
            "VoiceBind — Paused"
        };
        ("Open", toggle, "Quit", tooltip)
    } else {
        let toggle = if listening { "Пауза" } else { "Слушать" };
        let tooltip = if listening {
            "VoiceBind — Прослушка активна"
        } else {
            "VoiceBind — На паузе"
        };
        ("Открыть", toggle, "Выход", tooltip)
    }
}

impl TrayController {
    pub fn setup(
        app: &AppHandle,
        initial_ui_language: Option<&str>,
        ui_visible: Arc<AtomicBool>,
        on_toggle_listening: impl Fn() -> bool + Send + Sync + 'static,
        on_shutdown: impl Fn() + Send + Sync + 'static,
    ) -> Result<Self, String> {
        let en = initial_ui_language == Some("en");
        let is_en = Arc::new(AtomicBool::new(en));
        let is_listening = Arc::new(AtomicBool::new(false));
        let (show_lbl, toggle_lbl, quit_lbl, tooltip_lbl) = tray_labels(en, false);

        let show_item = MenuItemBuilder::with_id("show", show_lbl)
            .build(app)
            .map_err(|e| e.to_string())?;
        let toggle_item = MenuItemBuilder::with_id("toggle", toggle_lbl)
            .build(app)
            .map_err(|e| e.to_string())?;
        let quit_item = MenuItemBuilder::with_id("quit", quit_lbl)
            .build(app)
            .map_err(|e| e.to_string())?;

        let menu = MenuBuilder::new(app)
            .items(&[&show_item, &toggle_item, &quit_item])
            .build()
            .map_err(|e| e.to_string())?;

        let icon = app
            .default_window_icon()
            .cloned()
            .ok_or_else(|| "Missing default application icon".to_string())?;

        let ui_vis_click = Arc::clone(&ui_visible);
        let ui_vis_menu = Arc::clone(&ui_visible);
        let toggle_clone = toggle_item.clone();
        let is_en_menu = Arc::clone(&is_en);
        let is_listening_menu = Arc::clone(&is_listening);

        let tray_icon = TrayIconBuilder::with_id(TRAY_ID)
            .icon(icon)
            .tooltip(tooltip_lbl)
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_tray_icon_event(move |tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show_main_window(tray.app_handle(), &ui_vis_click);
                }
            })
            .on_menu_event(move |app, event| match event.id().as_ref() {
                "show" => {
                    show_main_window(app, &ui_vis_menu);
                }
                "toggle" => {
                    let listening = on_toggle_listening();
                    is_listening_menu.store(listening, Ordering::Relaxed);
                    let (_, label, _, _) =
                        tray_labels(is_en_menu.load(Ordering::Relaxed), listening);
                    let _ = toggle_clone.set_text(label);
                }
                "quit" => {
                    on_shutdown();
                    remove_tray_icon(app);
                    app.exit(0);
                }
                _ => {}
            })
            .build(app)
            .map_err(|e| format!("Failed to build system tray: {e}"))?;

        Ok(Self {
            show_item,
            toggle_item,
            quit_item,
            tray_icon,
            is_listening,
            is_en,
        })
    }

    pub fn set_listening_state(&self, listening: bool) {
        self.is_listening.store(listening, Ordering::Relaxed);
        let (_, toggle_lbl, _, tooltip) =
            tray_labels(self.is_en.load(Ordering::Relaxed), listening);
        let _ = self.toggle_item.set_text(toggle_lbl);
        let _ = self.tray_icon.set_tooltip(Some(tooltip));
    }

    pub fn set_ui_language(&self, ui_language: Option<&str>) {
        let en = ui_language == Some("en");
        self.is_en.store(en, Ordering::Relaxed);
        let listening = self.is_listening.load(Ordering::Relaxed);
        let (show_lbl, toggle_lbl, quit_lbl, tooltip) = tray_labels(en, listening);
        let _ = self.show_item.set_text(show_lbl);
        let _ = self.toggle_item.set_text(toggle_lbl);
        let _ = self.quit_item.set_text(quit_lbl);
        let _ = self.tray_icon.set_tooltip(Some(tooltip));
    }
}

pub fn show_main_window(app: &AppHandle, ui_visible: &AtomicBool) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        ui_visible.store(true, Ordering::Relaxed);
    }
}

pub fn hide_main_window(app: &AppHandle, ui_visible: &AtomicBool) {
    ui_visible.store(false, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

pub fn remove_tray_icon(app: &AppHandle) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_visible(false);
    }
    let _ = app.remove_tray_by_id(TRAY_ID);
}
