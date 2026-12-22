use crate::config::MacroStep;
use crossbeam_channel::{bounded, select_biased, Sender};
use enigo::{Direction, Enigo, Key, Keyboard, Settings};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// High-resolution waitable timer wrapper for Windows (`CreateWaitableTimerExW` with
/// `CREATE_WAITABLE_TIMER_HIGH_RESOLUTION`) avoiding the default 15.6 ms system timer jitter.
/// Falls back cleanly to `std::thread::sleep` on older Windows builds or other platforms.
struct HighResTimer {
    #[cfg(windows)]
    handle: isize,
}

#[cfg(windows)]
impl HighResTimer {
    fn new() -> Self {
        #[link(name = "kernel32")]
        extern "system" {
            fn CreateWaitableTimerExW(
                lp_timer_attributes: *const std::ffi::c_void,
                lp_timer_name: *const u16,
                dw_flags: u32,
                dw_desired_access: u32,
            ) -> isize;
        }
        const CREATE_WAITABLE_TIMER_HIGH_RESOLUTION: u32 = 0x0000_0002;
        const TIMER_ALL_ACCESS: u32 = 0x001F_0003;
        let handle = unsafe {
            CreateWaitableTimerExW(
                std::ptr::null(),
                std::ptr::null(),
                CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                TIMER_ALL_ACCESS,
            )
        };
        Self { handle }
    }

    fn sleep(&self, dur: Duration) {
        if dur.is_zero() {
            return;
        }
        if self.handle == 0 {
            thread::sleep(dur);
            return;
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn SetWaitableTimer(
                h_timer: isize,
                lp_due_time: *const i64,
                l_period: i32,
                pfn_completion_routine: *const std::ffi::c_void,
                lp_arg_to_completion_routine: *const std::ffi::c_void,
                f_resume: i32,
            ) -> i32;
            fn WaitForSingleObject(h_handle: isize, dw_milliseconds: u32) -> u32;
        }
        const INFINITE: u32 = 0xFFFF_FFFF;
        // Relative wait time in negative 100-nanosecond intervals.
        let hundred_ns = (dur.as_nanos() / 100).clamp(1, i64::MAX as u128) as i64;
        let due_time = -hundred_ns;
        let ok = unsafe {
            SetWaitableTimer(self.handle, &due_time, 0, std::ptr::null(), std::ptr::null(), 0)
        };
        if ok != 0 {
            unsafe {
                WaitForSingleObject(self.handle, INFINITE);
            }
        } else {
            thread::sleep(dur);
        }
    }
}

#[cfg(windows)]
impl Drop for HighResTimer {
    fn drop(&mut self) {
        if self.handle != 0 {
            #[link(name = "kernel32")]
            extern "system" {
                fn CloseHandle(h_object: isize) -> i32;
            }
            unsafe {
                CloseHandle(self.handle);
            }
        }
    }
}

#[cfg(not(windows))]
impl HighResTimer {
    fn new() -> Self {
        Self {}
    }

    fn sleep(&self, dur: Duration) {
        thread::sleep(dur);
    }
}

/// Commands waiting longer than this in the FIFO queue are discarded as stale
/// so delayed voice combos never fire long after the moment has passed.
pub const MAX_COMMAND_AGE_MS: u64 = 1_500;
const CANCEL_SLEEP_SLICE: Duration = Duration::from_millis(10);

#[derive(Debug, Clone, PartialEq, Eq)]
enum KeyStep {
    Scan(u16),
    Enigo(Key),
}

#[derive(Debug, Clone)]
struct ParsedMacroStep {
    steps: Vec<KeyStep>,
    hold_min_ms: u64,
    hold_max_ms: Option<u64>,
    delay_min_ms: u64,
    delay_max_ms: Option<u64>,
}

#[derive(Debug, Clone)]
enum QueuedAction {
    Key {
        steps: Vec<KeyStep>,
        hold_ms: u64,
    },
    Macro(Vec<ParsedMacroStep>),
}

#[derive(Debug, Clone)]
struct CommandEvent {
    enqueued_at: Instant,
    max_age: Duration,
    epoch: u64,
    action: QueuedAction,
}

fn release_tracked_keys<FKey>(held: &mut Vec<KeyStep>, on_key: &mut FKey)
where
    FKey: FnMut(&[KeyStep], bool) -> bool,
{
    if held.is_empty() {
        return;
    }
    let to_release: Vec<KeyStep> = held.iter().rev().cloned().collect();
    let mut still_held = Vec::new();
    for step in to_release {
        let ok = on_key(std::slice::from_ref(&step), false)
            || on_key(std::slice::from_ref(&step), false);
        if !ok {
            still_held.push(step);
        }
    }
    still_held.reverse();
    *held = still_held;
}

/// Sleeps for `total` in short slices while checking `is_cancelled()`.
/// Returns `true` if cancelled early.
fn sleep_cancellable<FSleep, FCancel>(
    total: Duration,
    on_sleep: &mut FSleep,
    is_cancelled: &mut FCancel,
) -> bool
where
    FSleep: FnMut(Duration),
    FCancel: FnMut() -> bool,
{
    let mut remaining = total;
    while !remaining.is_zero() {
        if is_cancelled() {
            return true;
        }
        let slice = remaining.min(CANCEL_SLEEP_SLICE);
        on_sleep(slice);
        remaining = remaining.saturating_sub(slice);
    }
    is_cancelled()
}

/// Runs one `CommandEvent` strictly sequentially on the FIFO scheduler thread:
/// - Drops stale commands older than `max_age`.
/// - Tracks every currently pressed key in `held_keys`.
/// - Aborts immediately and releases all held keys if cancelled mid-hold/mid-macro.
fn execute_command_event<FKey, FSleep, FCancel>(
    event: CommandEvent,
    now: Instant,
    held_keys: &mut Vec<KeyStep>,
    mut on_key: FKey,
    mut on_sleep: FSleep,
    mut is_cancelled: FCancel,
) -> bool
where
    FKey: FnMut(&[KeyStep], bool) -> bool,
    FSleep: FnMut(Duration),
    FCancel: FnMut() -> bool,
{
    if now.saturating_duration_since(event.enqueued_at) > event.max_age {
        return false;
    }
    if is_cancelled() {
        release_tracked_keys(held_keys, &mut on_key);
        return false;
    }

    let press_steps = |steps: &[KeyStep], held: &mut Vec<KeyStep>, cb: &mut FKey| {
        cb(steps, true);
        for s in steps {
            if !held.contains(s) {
                held.push(s.clone());
            }
        }
    };
    let release_steps = |steps: &[KeyStep], held: &mut Vec<KeyStep>, cb: &mut FKey| {
        for step in steps.iter().rev() {
            let ok = cb(std::slice::from_ref(step), false)
                || cb(std::slice::from_ref(step), false);
            if ok {
                held.retain(|k| k != step);
            }
        }
    };

    match event.action {
        QueuedAction::Key { steps, hold_ms } => {
            press_steps(&steps, held_keys, &mut on_key);
            let cancelled = hold_ms > 0
                && sleep_cancellable(
                    Duration::from_millis(hold_ms),
                    &mut on_sleep,
                    &mut is_cancelled,
                );
            if cancelled {
                release_tracked_keys(held_keys, &mut on_key);
            } else {
                release_steps(&steps, held_keys, &mut on_key);
            }
            true
        }
        QueuedAction::Macro(parsed) => {
            let total = parsed.len();
            for (idx, step) in parsed.into_iter().enumerate() {
                if is_cancelled() {
                    release_tracked_keys(held_keys, &mut on_key);
                    break;
                }
                // Re-sample random hold & delay individually for EVERY step in the chain.
                let actual_hold = sample_range_ms(step.hold_min_ms, step.hold_max_ms);
                let actual_delay = sample_range_ms(step.delay_min_ms, step.delay_max_ms);

                press_steps(&step.steps, held_keys, &mut on_key);
                if actual_hold > 0
                    && sleep_cancellable(
                        Duration::from_millis(actual_hold),
                        &mut on_sleep,
                        &mut is_cancelled,
                    )
                {
                    release_tracked_keys(held_keys, &mut on_key);
                    break;
                }
                release_steps(&step.steps, held_keys, &mut on_key);
                if actual_delay > 0
                    && idx + 1 < total
                    && sleep_cancellable(
                        Duration::from_millis(actual_delay),
                        &mut on_sleep,
                        &mut is_cancelled,
                    )
                {
                    release_tracked_keys(held_keys, &mut on_key);
                    break;
                }
            }
            true
        }
    }
}

enum ControlMsg {
    ReleaseAll,
    Shutdown,
}

#[derive(Clone)]
pub struct KeyExecutor {
    tx: Sender<CommandEvent>,
    ctrl_tx: Sender<ControlMsg>,
    cancel_epoch: Arc<AtomicU64>,
    release_pending: Arc<AtomicBool>,
    shutdown_flag: Arc<AtomicBool>,
    worker_handle: Arc<Mutex<Option<JoinHandle<()>>>>,
}

impl KeyExecutor {
    pub fn spawn() -> Self {
        let (tx, rx) = bounded::<CommandEvent>(64);
        let (ctrl_tx, ctrl_rx) = bounded::<ControlMsg>(4);
        let cancel_epoch = Arc::new(AtomicU64::new(0));
        let release_pending = Arc::new(AtomicBool::new(false));
        let shutdown_flag = Arc::new(AtomicBool::new(false));
        let worker_epoch = Arc::clone(&cancel_epoch);
        let worker_release = Arc::clone(&release_pending);
        let worker_shutdown = Arc::clone(&shutdown_flag);

        let handle = thread::Builder::new()
            .name("voicebind-fifo".to_string())
            .spawn(move || {
                let mut enigo = match Enigo::new(&Settings::default()) {
                    Ok(e) => e,
                    Err(err) => {
                        eprintln!("[VoiceBind][keys] Failed to initialize Enigo: {err}");
                        return;
                    }
                };
                let timer = HighResTimer::new();
                let mut held_keys: Vec<KeyStep> = Vec::new();
                let send_keys = |enigo: &mut Enigo, steps: &[KeyStep], pressed: bool| -> bool {
                    let mut all_ok = true;
                    if pressed {
                        for step in steps {
                            let res = match step {
                                KeyStep::Scan(code) => enigo.raw(*code, Direction::Press),
                                KeyStep::Enigo(k) => enigo.key(*k, Direction::Press),
                            };
                            if res.is_err() {
                                all_ok = false;
                            }
                        }
                    } else {
                        for step in steps.iter().rev() {
                            let res = match step {
                                KeyStep::Scan(code) => enigo.raw(*code, Direction::Release),
                                KeyStep::Enigo(k) => enigo.key(*k, Direction::Release),
                            };
                            if res.is_err() {
                                all_ok = false;
                            }
                        }
                    }
                    all_ok
                };

                loop {
                    if worker_release.swap(false, Ordering::AcqRel) {
                        release_tracked_keys(&mut held_keys, &mut |steps, pressed| {
                            send_keys(&mut enigo, steps, pressed)
                        });
                    }
                    if worker_shutdown.load(Ordering::Acquire) {
                        break;
                    }

                    select_biased! {
                        recv(ctrl_rx) -> msg => {
                            match msg {
                                Ok(ControlMsg::ReleaseAll) => {
                                    worker_release.store(false, Ordering::Release);
                                    release_tracked_keys(&mut held_keys, &mut |steps, pressed| {
                                        send_keys(&mut enigo, steps, pressed)
                                    });
                                }
                                Ok(ControlMsg::Shutdown) | Err(_) => {
                                    break;
                                }
                            }
                        }
                        recv(rx) -> msg => {
                            let Ok(event) = msg else {
                                break;
                            };
                            let event_epoch = event.epoch;
                            if worker_epoch.load(Ordering::Acquire) != event_epoch {
                                continue;
                            }
                            execute_command_event(
                                event,
                                Instant::now(),
                                &mut held_keys,
                                |steps, pressed| send_keys(&mut enigo, steps, pressed),
                                |dur| timer.sleep(dur),
                                || worker_epoch.load(Ordering::Acquire) != event_epoch,
                            );
                        }
                    }
                }

                // Always guarantee no keys remain stuck down when the worker exits.
                release_tracked_keys(&mut held_keys, &mut |steps, pressed| {
                    send_keys(&mut enigo, steps, pressed)
                });
            })
            .expect("Failed to spawn FIFO key executor thread");

        Self {
            tx,
            ctrl_tx,
            cancel_epoch,
            release_pending,
            shutdown_flag,
            worker_handle: Arc::new(Mutex::new(Some(handle))),
        }
    }

    /// Returns the number of queued actions currently waiting on the FIFO worker thread.
    #[inline]
    pub fn queue_len(&self) -> usize {
        self.tx.len()
    }

    /// Emergency stop: invalidates every queued action by bumping `cancel_epoch`,
    /// aborts any in-flight hold/macro sleep, and wakes the worker via the dedicated
    /// control channel so `ReleaseAll` is never dropped even if the 64-slot queue is full.
    pub fn cancel_all(&self) {
        self.cancel_epoch.fetch_add(1, Ordering::AcqRel);
        self.release_pending.store(true, Ordering::Release);
        let _ = self.ctrl_tx.try_send(ControlMsg::ReleaseAll);
    }

    /// Cleanly stops the FIFO worker and waits until all held keys have been released.
    pub fn shutdown(&self) {
        self.cancel_epoch.fetch_add(1, Ordering::AcqRel);
        self.release_pending.store(true, Ordering::Release);
        self.shutdown_flag.store(true, Ordering::Release);
        let _ = self.ctrl_tx.try_send(ControlMsg::Shutdown);
        if let Ok(mut slot) = self.worker_handle.lock() {
            if let Some(handle) = slot.take() {
                let _ = handle.join();
            }
        }
    }

    pub fn trigger(&self, combo: &str, hold_ms: u64) -> Result<(), String> {
        let steps = parse_combo(combo)?;
        if steps.is_empty() {
            return Err("Empty key combination".to_string());
        }
        let clamped_hold = hold_ms.clamp(15, 60_000);
        let epoch = self.cancel_epoch.load(Ordering::Relaxed);
        // Enqueue non-blockingly onto the single FIFO worker so back-to-back combos
        // never interleave keystrokes and never block the audio/recognition thread.
        self.tx
            .try_send(CommandEvent {
                enqueued_at: Instant::now(),
                max_age: Duration::from_millis(MAX_COMMAND_AGE_MS),
                epoch,
                action: QueuedAction::Key {
                    steps,
                    hold_ms: clamped_hold,
                },
            })
            .map_err(|e| format!("Key FIFO queue error: {e}"))
    }

    pub fn trigger_macro(&self, steps: Vec<MacroStep>) -> Result<(), String> {
        if steps.is_empty() {
            return Err("Empty macro sequence".to_string());
        }
        let mut parsed = Vec::with_capacity(steps.len());
        for step in steps {
            let key_steps = parse_combo(&step.key)?;
            if key_steps.is_empty() {
                return Err("Empty key in macro step".to_string());
            }
            let hold_min_ms = step.hold_ms.clamp(15, 60_000);
            let hold_max_ms = step
                .hold_max_ms
                .map(|m| m.clamp(hold_min_ms, 60_000))
                .filter(|&m| m > hold_min_ms);
            let delay_min_ms = step.delay_after_ms.min(60_000);
            let delay_max_ms = step
                .delay_after_max_ms
                .map(|m| m.clamp(delay_min_ms, 60_000))
                .filter(|&m| m > delay_min_ms);
            parsed.push(ParsedMacroStep {
                steps: key_steps,
                hold_min_ms,
                hold_max_ms,
                delay_min_ms,
                delay_max_ms,
            });
        }

        let epoch = self.cancel_epoch.load(Ordering::Relaxed);
        self.tx
            .try_send(CommandEvent {
                enqueued_at: Instant::now(),
                max_age: Duration::from_millis(MAX_COMMAND_AGE_MS),
                epoch,
                action: QueuedAction::Macro(parsed),
            })
            .map_err(|e| format!("Macro FIFO queue error: {e}"))
    }
}

pub fn sample_range_ms(min_ms: u64, max_ms: Option<u64>) -> u64 {
    match max_ms {
        Some(max) if max > min_ms => rand::random_range(min_ms..=max),
        _ => min_ms,
    }
}

/// Maps a normalized key name (e.g. `"f8"`, `"r"`, `"space"`) to a Windows Virtual-Key code
/// for lightweight `GetAsyncKeyState` global hotkey polling.
pub fn key_to_vk_code(raw: &str) -> Option<i32> {
    let k = raw.trim().to_ascii_lowercase();
    if k.len() == 1 {
        let ch = k.as_bytes()[0];
        if ch.is_ascii_uppercase() || ch.is_ascii_lowercase() {
            return Some(ch.to_ascii_uppercase() as i32);
        }
        if ch.is_ascii_digit() {
            return Some(ch as i32);
        }
    }
    if let Some(num) = k.strip_prefix('f') {
        if let Ok(n) = num.parse::<i32>() {
            if (1..=24).contains(&n) {
                return Some(0x70 + (n - 1));
            }
        }
    }
    if let Some(num) = k.strip_prefix("num") {
        if let Ok(n) = num.parse::<i32>() {
            if (0..=9).contains(&n) {
                return Some(0x60 + n);
            }
        }
    }
    match k.as_str() {
        "ctrl" | "control" => Some(0x11),
        "lctrl" | "controlleft" => Some(0xA2),
        "rctrl" | "controlright" => Some(0xA3),
        "shift" => Some(0x10),
        "lshift" | "shiftleft" => Some(0xA0),
        "rshift" | "shiftright" => Some(0xA1),
        "alt" | "option" => Some(0x12),
        "lalt" | "altleft" => Some(0xA4),
        "ralt" | "altright" => Some(0xA5),
        "mouse3" | "middle" | "mbutton" => Some(0x04),
        "mouse4" | "xbutton1" | "mb4" => Some(0x05),
        "mouse5" | "xbutton2" | "mb5" => Some(0x06),
        "space" => Some(0x20),
        "enter" => Some(0x0D),
        "esc" | "escape" => Some(0x1B),
        "tab" => Some(0x09),
        "backspace" => Some(0x08),
        "capslock" => Some(0x14),
        "insert" | "ins" => Some(0x2D),
        "delete" | "del" => Some(0x2E),
        "home" => Some(0x24),
        "end" => Some(0x23),
        "pageup" | "pgup" => Some(0x21),
        "pagedown" | "pgdn" => Some(0x22),
        "up" => Some(0x26),
        "down" => Some(0x28),
        "left" => Some(0x25),
        "right" => Some(0x27),
        "pause" | "break" => Some(0x13),
        "scrolllock" => Some(0x91),
        "printscreen" => Some(0x2C),
        "`" | "backquote" | "tilde" => Some(0xC0),
        "-" | "minus" => Some(0xBD),
        "=" | "equal" => Some(0xBB),
        _ => None,
    }
}

fn is_win_token(part: &str) -> bool {
    matches!(
        part,
        "win"
            | "lwin"
            | "rwin"
            | "meta"
            | "super"
            | "cmd"
            | "osleft"
            | "osright"
            | "metaleft"
            | "metaright"
    )
}

fn is_ctrl_token(part: &str) -> bool {
    matches!(
        part,
        "ctrl"
            | "control"
            | "lctrl"
            | "rctrl"
            | "controlleft"
            | "controlright"
            | "leftctrl"
            | "rightctrl"
            | "ctrl_l"
            | "ctrl_r"
    )
}

fn is_esc_token(part: &str) -> bool {
    matches!(part, "esc" | "escape")
}

/// Returns `true` if the key/combo invokes a Windows Start/system shortcut:
/// any Win/Meta/Super key, OR `Ctrl+Esc` (including `LCtrl`/`RCtrl`/`Control`/`Escape`
/// and extra modifiers in any order or case).
pub fn is_windows_system_key(combo: &str) -> bool {
    let mut has_ctrl = false;
    let mut has_esc = false;
    for part in combo.split('+').map(|s| s.trim().to_ascii_lowercase()) {
        if is_win_token(&part) {
            return true;
        }
        if is_ctrl_token(&part) {
            has_ctrl = true;
        }
        if is_esc_token(&part) {
            has_esc = true;
        }
    }
    has_ctrl && has_esc
}

/// Returns `true` if any key token in a combo/step is Escape.
pub fn combo_contains_esc(combo: &str) -> bool {
    combo
        .split(['+', ':', ' ', '_'])
        .map(|s| s.trim().to_ascii_lowercase())
        .any(|p| is_esc_token(&p))
}

/// Detects explicit `Ctrl` press/release step notations inside imported macros
/// (e.g. `ctrl down`, `ctrl_down`, `keydown:lctrl`, `ctrl up`, `keyup:ctrl`).
/// Returns `Some(true)` on Ctrl down, `Some(false)` on Ctrl up, or `None` otherwise.
pub fn macro_step_ctrl_transition(raw: &str) -> Option<bool> {
    let norm = raw.trim().to_ascii_lowercase();
    let tokens: Vec<&str> = norm
        .split(|c: char| matches!(c, ' ' | '_' | ':' | '(' | ')' | '+' | '-'))
        .filter(|s| !s.is_empty())
        .collect();
    let has_ctrl = tokens.iter().any(|&t| is_ctrl_token(t));
    if !has_ctrl {
        return None;
    }
    if tokens
        .iter()
        .any(|&t| matches!(t, "down" | "keydown" | "press" | "hold"))
    {
        return Some(true);
    }
    if tokens
        .iter()
        .any(|&t| matches!(t, "up" | "keyup" | "release"))
    {
        return Some(false);
    }
    None
}

pub fn validate_combo(combo: &str) -> Result<String, String> {
    let steps = parse_combo(combo)?;
    if steps.is_empty() {
        return Err("Empty key combination".to_string());
    }
    let normalized = combo
        .split('+')
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("+");
    Ok(normalized)
}

fn parse_combo(combo: &str) -> Result<Vec<KeyStep>, String> {
    let parts: Vec<&str> = combo
        .split('+')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if parts.is_empty() {
        return Err("Empty key combination".to_string());
    }
    let mut steps = Vec::with_capacity(parts.len());
    for part in parts {
        steps.push(parse_single_key(part)?);
    }
    Ok(steps)
}

/// Maps key names to Set-1 hardware scan codes (used via Windows `SendInput` + `KEYEVENTF_SCANCODE`)
/// or `enigo::Key` for extended/media/system keys. Using scan codes guarantees reliable detection
/// in DirectInput/RawInput games regardless of the active Windows keyboard layout (RU/EN).
fn parse_single_key(raw_key: &str) -> Result<KeyStep, String> {
    let k = raw_key.trim().to_lowercase();
    let step = match k.as_str() {
        // Modifiers (hardware scan codes for Left variants + extended for Right/Win)
        "ctrl" | "control" | "lctrl" | "controlleft" => KeyStep::Scan(0x1D),
        "rctrl" | "controlright" => KeyStep::Enigo(Key::RControl),
        "shift" | "lshift" | "shiftleft" => KeyStep::Scan(0x2A),
        "rshift" | "shiftright" => KeyStep::Scan(0x36),
        "alt" | "lalt" | "altleft" | "option" => KeyStep::Scan(0x38),
        "ralt" | "altright" | "altgr" => KeyStep::Enigo(Key::RMenu),
        "win" | "lwin" | "meta" | "super" | "cmd" | "osleft" | "metaleft" => {
            KeyStep::Enigo(Key::Meta)
        }
        "rwin" | "osright" | "metaright" => KeyStep::Enigo(Key::RWin),

        // Core controls
        "space" | "spacebar" | " " => KeyStep::Scan(0x39),
        "enter" | "return" => KeyStep::Scan(0x1C),
        "esc" | "escape" => KeyStep::Scan(0x01),
        "tab" => KeyStep::Scan(0x0F),
        "backspace" | "back" => KeyStep::Scan(0x0E),
        "capslock" | "caps" => KeyStep::Scan(0x3A),

        // Digits (top row)
        "1" | "digit1" => KeyStep::Scan(0x02),
        "2" | "digit2" => KeyStep::Scan(0x03),
        "3" | "digit3" => KeyStep::Scan(0x04),
        "4" | "digit4" => KeyStep::Scan(0x05),
        "5" | "digit5" => KeyStep::Scan(0x06),
        "6" | "digit6" => KeyStep::Scan(0x07),
        "7" | "digit7" => KeyStep::Scan(0x08),
        "8" | "digit8" => KeyStep::Scan(0x09),
        "9" | "digit9" => KeyStep::Scan(0x0A),
        "0" | "digit0" => KeyStep::Scan(0x0B),

        // Letters (US QWERTY physical positions - layout independent via scan code!)
        "q" | "keyq" => KeyStep::Scan(0x10),
        "w" | "keyw" => KeyStep::Scan(0x11),
        "e" | "keye" => KeyStep::Scan(0x12),
        "r" | "keyr" => KeyStep::Scan(0x13),
        "t" | "keyt" => KeyStep::Scan(0x14),
        "y" | "keyy" => KeyStep::Scan(0x15),
        "u" | "keyu" => KeyStep::Scan(0x16),
        "i" | "keyi" => KeyStep::Scan(0x17),
        "o" | "keyo" => KeyStep::Scan(0x18),
        "p" | "keyp" => KeyStep::Scan(0x19),
        "a" | "keya" => KeyStep::Scan(0x1E),
        "s" | "keys" => KeyStep::Scan(0x1F),
        "d" | "keyd" => KeyStep::Scan(0x20),
        "f" | "keyf" => KeyStep::Scan(0x21),
        "g" | "keyg" => KeyStep::Scan(0x22),
        "h" | "keyh" => KeyStep::Scan(0x23),
        "j" | "keyj" => KeyStep::Scan(0x24),
        "k" | "keyk" => KeyStep::Scan(0x25),
        "l" | "keyl" => KeyStep::Scan(0x26),
        "z" | "keyz" => KeyStep::Scan(0x2C),
        "x" | "keyx" => KeyStep::Scan(0x2D),
        "c" | "keyc" => KeyStep::Scan(0x2E),
        "v" | "keyv" => KeyStep::Scan(0x2F),
        "b" | "keyb" => KeyStep::Scan(0x30),
        "n" | "keyn" => KeyStep::Scan(0x31),
        "m" | "keym" => KeyStep::Scan(0x32),

        // Punctuation
        "-" | "minus" => KeyStep::Scan(0x0C),
        "=" | "equal" | "plus" => KeyStep::Scan(0x0D),
        "[" | "bracketleft" => KeyStep::Scan(0x1A),
        "]" | "bracketright" => KeyStep::Scan(0x1B),
        ";" | "semicolon" => KeyStep::Scan(0x27),
        "'" | "quote" => KeyStep::Scan(0x28),
        "`" | "backquote" | "tilde" => KeyStep::Scan(0x29),
        "\\" | "backslash" => KeyStep::Scan(0x2B),
        "," | "comma" => KeyStep::Scan(0x33),
        "." | "period" => KeyStep::Scan(0x34),
        "/" | "slash" => KeyStep::Scan(0x35),

        // Function keys
        "f1" => KeyStep::Scan(0x3B),
        "f2" => KeyStep::Scan(0x3C),
        "f3" => KeyStep::Scan(0x3D),
        "f4" => KeyStep::Scan(0x3E),
        "f5" => KeyStep::Scan(0x3F),
        "f6" => KeyStep::Scan(0x40),
        "f7" => KeyStep::Scan(0x41),
        "f8" => KeyStep::Scan(0x42),
        "f9" => KeyStep::Scan(0x43),
        "f10" => KeyStep::Scan(0x44),
        "f11" => KeyStep::Scan(0x57),
        "f12" => KeyStep::Scan(0x58),
        "f13" => KeyStep::Enigo(Key::F13),
        "f14" => KeyStep::Enigo(Key::F14),
        "f15" => KeyStep::Enigo(Key::F15),
        "f16" => KeyStep::Enigo(Key::F16),
        "f17" => KeyStep::Enigo(Key::F17),
        "f18" => KeyStep::Enigo(Key::F18),
        "f19" => KeyStep::Enigo(Key::F19),
        "f20" => KeyStep::Enigo(Key::F20),
        "f21" => KeyStep::Enigo(Key::F21),
        "f22" => KeyStep::Enigo(Key::F22),
        "f23" => KeyStep::Enigo(Key::F23),
        "f24" => KeyStep::Enigo(Key::F24),

        // Navigation & extended keys
        "up" | "arrowup" => KeyStep::Enigo(Key::UpArrow),
        "down" | "arrowdown" => KeyStep::Enigo(Key::DownArrow),
        "left" | "arrowleft" => KeyStep::Enigo(Key::LeftArrow),
        "right" | "arrowright" => KeyStep::Enigo(Key::RightArrow),
        "insert" | "ins" => KeyStep::Enigo(Key::Insert),
        "delete" | "del" => KeyStep::Enigo(Key::Delete),
        "home" => KeyStep::Enigo(Key::Home),
        "end" => KeyStep::Enigo(Key::End),
        "pageup" | "pgup" => KeyStep::Enigo(Key::PageUp),
        "pagedown" | "pgdn" => KeyStep::Enigo(Key::PageDown),
        "printscreen" | "prtsc" | "print" => KeyStep::Enigo(Key::PrintScr),
        "pause" | "break" => KeyStep::Enigo(Key::Pause),
        "scrolllock" => KeyStep::Enigo(Key::Scroll),
        "numlock" => KeyStep::Enigo(Key::Numlock),

        // Numpad
        "num0" | "numpad0" => KeyStep::Enigo(Key::Numpad0),
        "num1" | "numpad1" => KeyStep::Enigo(Key::Numpad1),
        "num2" | "numpad2" => KeyStep::Enigo(Key::Numpad2),
        "num3" | "numpad3" => KeyStep::Enigo(Key::Numpad3),
        "num4" | "numpad4" => KeyStep::Enigo(Key::Numpad4),
        "num5" | "numpad5" => KeyStep::Enigo(Key::Numpad5),
        "num6" | "numpad6" => KeyStep::Enigo(Key::Numpad6),
        "num7" | "numpad7" => KeyStep::Enigo(Key::Numpad7),
        "num8" | "numpad8" => KeyStep::Enigo(Key::Numpad8),
        "num9" | "numpad9" => KeyStep::Enigo(Key::Numpad9),
        "numadd" | "numpadadd" => KeyStep::Enigo(Key::Add),
        "numsub" | "numpadsubtract" => KeyStep::Enigo(Key::Subtract),
        "nummul" | "numpadmultiply" => KeyStep::Enigo(Key::Multiply),
        "numdiv" | "numpaddivide" => KeyStep::Enigo(Key::Divide),
        "numdec" | "numpaddecimal" => KeyStep::Enigo(Key::Decimal),

        // Media keys
        "volumeup" | "volup" => KeyStep::Enigo(Key::VolumeUp),
        "volumedown" | "voldown" => KeyStep::Enigo(Key::VolumeDown),
        "volumemute" | "mute" => KeyStep::Enigo(Key::VolumeMute),
        "mediaplay" | "playpause" => KeyStep::Enigo(Key::MediaPlayPause),
        "medianext" => KeyStep::Enigo(Key::MediaNextTrack),
        "mediaprev" => KeyStep::Enigo(Key::MediaPrevTrack),

        other => return Err(format!("Unsupported key name: '{other}'")),
    };
    Ok(step)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_single_keys_and_combos() {
        assert_eq!(validate_combo("Space").unwrap(), "space");
        assert_eq!(validate_combo(" CTRL + C ").unwrap(), "ctrl+c");
        assert_eq!(validate_combo("alt+tab").unwrap(), "alt+tab");
        assert_eq!(validate_combo("shift+1").unwrap(), "shift+1");
        assert_eq!(validate_combo("F1").unwrap(), "f1");
        assert!(validate_combo("").is_err());
        assert!(validate_combo("unknownkey123").is_err());
    }

    #[test]
    fn sample_range_ms_respects_fixed_and_random_bounds() {
        assert_eq!(sample_range_ms(25, None), 25);
        assert_eq!(sample_range_ms(25, Some(25)), 25);
        assert_eq!(sample_range_ms(25, Some(10)), 25);

        let mut seen_distinct = false;
        let first = sample_range_ms(20, Some(60));
        for _ in 0..64 {
            let v = sample_range_ms(20, Some(60));
            assert!((20..=60).contains(&v), "out of range: {v}");
            if v != first {
                seen_distinct = true;
            }
        }
        assert!(seen_distinct, "expected random variation across samples");
    }

    #[test]
    fn fifo_queue_executes_key_and_macro_strictly_sequentially() {
        let now = Instant::now();
        let queue = vec![
            CommandEvent {
                enqueued_at: now,
                max_age: Duration::from_millis(MAX_COMMAND_AGE_MS),
                epoch: 0,
                action: QueuedAction::Key {
                    steps: parse_combo("q").unwrap(),
                    hold_ms: 20,
                },
            },
            CommandEvent {
                enqueued_at: now,
                max_age: Duration::from_millis(MAX_COMMAND_AGE_MS),
                epoch: 0,
                action: QueuedAction::Macro(vec![
                    ParsedMacroStep {
                        steps: parse_combo("w").unwrap(),
                        hold_min_ms: 15,
                        hold_max_ms: None,
                        delay_min_ms: 10,
                        delay_max_ms: None,
                    },
                    ParsedMacroStep {
                        steps: parse_combo("r").unwrap(),
                        hold_min_ms: 10,
                        hold_max_ms: None,
                        delay_min_ms: 50,
                        delay_max_ms: None,
                    },
                ]),
            },
        ];

        let events = std::cell::RefCell::new(Vec::<String>::new());
        let mut held = Vec::new();
        for cmd in queue {
            execute_command_event(
                cmd,
                now,
                &mut held,
                |steps, pressed| {
                    if pressed {
                        events.borrow_mut().push(format!("down:{steps:?}"));
                    } else {
                        events.borrow_mut().push(format!("up:{steps:?}"));
                    }
                    true
                },
                |_| {},
                || false,
            );
        }
        assert!(held.is_empty());

        let q = format!("{:?}", parse_combo("q").unwrap());
        let w = format!("{:?}", parse_combo("w").unwrap());
        let r = format!("{:?}", parse_combo("r").unwrap());
        assert_eq!(
            events.into_inner(),
            vec![
                format!("down:{q}"),
                format!("up:{q}"),
                format!("down:{w}"),
                format!("up:{w}"),
                format!("down:{r}"),
                format!("up:{r}"),
            ]
        );
    }

    #[test]
    fn fifo_drops_stale_commands_and_releases_held_keys_on_cancel() {
        let base = Instant::now();
        let stale = CommandEvent {
            enqueued_at: base,
            max_age: Duration::from_millis(1500),
            epoch: 0,
            action: QueuedAction::Key {
                steps: parse_combo("q").unwrap(),
                hold_ms: 50,
            },
        };
        let mut held = Vec::new();
        let mut fired = false;
        let ran = execute_command_event(
            stale,
            base + Duration::from_millis(1600),
            &mut held,
            |_, _| {
                fired = true;
                true
            },
            |_| {},
            || false,
        );
        assert!(!ran && !fired && held.is_empty());

        // Mid-hold cancellation must immediately release tracked held keys and stop macro.
        let macro_ev = CommandEvent {
            enqueued_at: base,
            max_age: Duration::from_millis(1500),
            epoch: 1,
            action: QueuedAction::Macro(vec![
                ParsedMacroStep {
                    steps: parse_combo("w").unwrap(),
                    hold_min_ms: 100,
                    hold_max_ms: None,
                    delay_min_ms: 50,
                    delay_max_ms: None,
                },
                ParsedMacroStep {
                    steps: parse_combo("r").unwrap(),
                    hold_min_ms: 50,
                    hold_max_ms: None,
                    delay_min_ms: 0,
                    delay_max_ms: None,
                },
            ]),
        };
        let log = std::cell::RefCell::new(Vec::<String>::new());
        let ticks = std::cell::Cell::new(0u32);
        execute_command_event(
            macro_ev,
            base,
            &mut held,
            |steps, pressed| {
                log.borrow_mut()
                    .push(format!("{}:{steps:?}", if pressed { "down" } else { "up" }));
                true
            },
            |_| {
                ticks.set(ticks.get() + 1);
            },
            || ticks.get() >= 2,
        );
        let w = format!("{:?}", parse_combo("w").unwrap());
        assert!(held.is_empty(), "held keys must be released on cancel");
        assert_eq!(log.into_inner(), vec![format!("down:{w}"), format!("up:{w}")]);
    }
}
