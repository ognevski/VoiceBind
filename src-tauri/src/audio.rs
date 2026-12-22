use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{
    BufferSize, DeviceId, ErrorKind, FromSample, Sample, SampleFormat, Stream, StreamConfig,
    SupportedBufferSize,
};
use crossbeam_channel::{bounded, Receiver, Sender};
use serde::Serialize;
use sherpa_onnx::LinearResampler;
use std::cell::UnsafeCell;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

pub const TARGET_SAMPLE_RATE: u32 = 16_000;
/// 160 samples at 16 kHz = 10 ms hop for ultra-low-latency causal Online DTW & STT.
pub const FRAME_HOP_SAMPLES: usize = 160;
/// Power-of-two capacity (~0.68 s at 48 kHz mono, ~2.0 s at 16 kHz mono).
const SPSC_RING_CAPACITY: usize = 32_768;
/// If a fixed hardware buffer emits this many xruns on a live stream, rebuild with `BufferSize::Default`.
const XRUN_FALLBACK_THRESHOLD: usize = 8;

#[inline]
fn is_fatal_stream_error(kind: ErrorKind) -> bool {
    !matches!(
        kind,
        ErrorKind::Xrun | ErrorKind::RealtimeDenied | ErrorKind::DeviceChanged
    )
}

#[inline]
fn select_fixed_buffer_frames(sample_rate: u32, min: u32, max: u32) -> u32 {
    let min_10ms = sample_rate.div_ceil(100);
    if max < min_10ms {
        return 0;
    }
    min_10ms.max(min).min(max)
}

/// Lock-free, wait-free, allocation-free Single-Producer Single-Consumer ring buffer
/// for passing mono `f32` samples out of the real-time CPAL audio callback with zero mutexes.
pub struct SpscRing {
    buf: Box<[UnsafeCell<f32>]>,
    mask: usize,
    head: CachePaddedUsize,
    tail: CachePaddedUsize,
}

#[repr(align(64))]
struct CachePaddedUsize(AtomicUsize);

// SAFETY: `SpscRing` enforces single-producer (`push_slice` writes slots strictly owned by producer
// and publishes via `Release` on `head`) and single-consumer (`pop_into` reads slots strictly
// published by producer via `Acquire` on `head` and frees them via `Release` on `tail`).
unsafe impl Send for SpscRing {}
unsafe impl Sync for SpscRing {}

impl SpscRing {
    pub fn with_capacity_pow2(capacity: usize) -> Self {
        let cap = capacity.next_power_of_two().max(256);
        let mut vec = Vec::with_capacity(cap);
        for _ in 0..cap {
            vec.push(UnsafeCell::new(0.0));
        }
        Self {
            buf: vec.into_boxed_slice(),
            mask: cap - 1,
            head: CachePaddedUsize(AtomicUsize::new(0)),
            tail: CachePaddedUsize(AtomicUsize::new(0)),
        }
    }

    #[inline]
    pub fn capacity(&self) -> usize {
        self.mask + 1
    }

    #[inline]
    pub fn len_samples(&self) -> usize {
        let head = self.head.0.load(Ordering::Acquire);
        let tail = self.tail.0.load(Ordering::Acquire);
        head.wrapping_sub(tail)
    }

    /// Producer-only wait-free push. Drops the incoming sample when full so
    /// the audio callback never allocates, blocks, or locks.
    #[inline]
    pub fn push_mono(&self, sample: f32) {
        let head = self.head.0.load(Ordering::Relaxed);
        let tail = self.tail.0.load(Ordering::Acquire);
        if head.wrapping_sub(tail) >= self.capacity() {
            // Buffer full: drop this sample without blocking the RT callback.
            return;
        }
        // SAFETY: slot `head & mask` is exclusively owned by producer until `head` is stored.
        unsafe {
            *self.buf[head & self.mask].get() = sample;
        }
        self.head.0.store(head.wrapping_add(1), Ordering::Release);
    }

    /// Producer-only batch helper: downmixes interleaved samples directly into the ring buffer
    /// with zero heap allocations.
    #[inline]
    pub fn push_interleaved<T: Sample>(&self, interleaved: &[T], channels: usize) -> usize
    where
        f32: FromSample<T>,
    {
        if interleaved.is_empty() {
            return 0;
        }
        let ch = channels.max(1);
        let mut head = self.head.0.load(Ordering::Relaxed);
        let tail = self.tail.0.load(Ordering::Acquire);
        let mut free = self.capacity().saturating_sub(head.wrapping_sub(tail));
        let mut written = 0usize;

        if ch == 1 {
            for &s in interleaved {
                if free == 0 {
                    break;
                }
                // SAFETY: exclusive producer slot before `Release` store on `head`.
                unsafe {
                    *self.buf[head & self.mask].get() = f32::from_sample(s);
                }
                head = head.wrapping_add(1);
                free -= 1;
                written += 1;
            }
        } else {
            let inv = 1.0 / (ch as f32);
            for frame in interleaved.chunks_exact(ch) {
                if free == 0 {
                    break;
                }
                let mut sum = 0.0f32;
                for &s in frame {
                    sum += f32::from_sample(s);
                }
                // SAFETY: exclusive producer slot before `Release` store on `head`.
                unsafe {
                    *self.buf[head & self.mask].get() = sum * inv;
                }
                head = head.wrapping_add(1);
                free -= 1;
                written += 1;
            }
        }

        if written > 0 {
            self.head.0.store(head, Ordering::Release);
        }
        written
    }

    /// Consumer-only non-blocking drain into `dst` (up to `max_samples`).
    #[inline]
    pub fn pop_into(&self, dst: &mut Vec<f32>, max_samples: usize) -> usize {
        if max_samples == 0 {
            return 0;
        }
        let tail = self.tail.0.load(Ordering::Relaxed);
        let head = self.head.0.load(Ordering::Acquire);
        let avail = head.wrapping_sub(tail);
        let take = avail.min(max_samples);
        if take == 0 {
            return 0;
        }
        dst.reserve(take);
        let mut idx = tail;
        for _ in 0..take {
            // SAFETY: slot `idx & mask` was published by producer before `Release` on `head`.
            let val = unsafe { *self.buf[idx & self.mask].get() };
            dst.push(val);
            idx = idx.wrapping_add(1);
        }
        self.tail.0.store(idx, Ordering::Release);
        take
    }
}

/// Consumer side paired with a live `AudioCapture`. Drains lock-free mono samples
/// from the SPSC ring buffer and performs streaming resampling to 16 kHz outside the
/// real-time audio callback.
pub struct AudioRingConsumer {
    ring: Arc<SpscRing>,
    wake_rx: Receiver<()>,
    input_sample_rate: u32,
    resampler: Option<LinearResampler>,
    raw_scratch: Vec<f32>,
    pcm_16k: Vec<f32>,
}

impl AudioRingConsumer {
    fn new(
        ring: Arc<SpscRing>,
        wake_rx: Receiver<()>,
        input_sample_rate: u32,
        ui_en: bool,
    ) -> Result<Self, String> {
        let resampler = if input_sample_rate != TARGET_SAMPLE_RATE {
            Some(
                LinearResampler::create(input_sample_rate as i32, TARGET_SAMPLE_RATE as i32)
                    .ok_or_else(|| {
                        if ui_en {
                            format!(
                                "Failed to create resampler {input_sample_rate} Hz -> {TARGET_SAMPLE_RATE} Hz"
                            )
                        } else {
                            format!(
                                "Не удалось создать ресемплер {input_sample_rate} Hz -> {TARGET_SAMPLE_RATE} Hz"
                            )
                        }
                    })?,
            )
        } else {
            None
        };

        Ok(Self {
            ring,
            wake_rx,
            input_sample_rate: input_sample_rate.max(1),
            resampler,
            raw_scratch: Vec::with_capacity(2048),
            pcm_16k: Vec::with_capacity(2048),
        })
    }

    /// Non-blocking wakeup signal fired by the CPAL callback whenever new audio enters the ring.
    #[inline]
    pub fn wake_rx(&self) -> &Receiver<()> {
        &self.wake_rx
    }

    /// Returns total buffered audio currently waiting in the ring + resample carryover, in ms.
    #[inline]
    pub fn buffered_ms(&self) -> f32 {
        let ring_ms = (self.ring.len_samples() as f32) * 1000.0 / (self.input_sample_rate as f32);
        let pcm_ms = (self.pcm_16k.len() as f32) * 1000.0 / (TARGET_SAMPLE_RATE as f32);
        ring_ms + pcm_ms
    }

    /// Drains all currently available raw samples from the lock-free ring buffer,
    /// resamples to 16 kHz mono, and emits fixed `hop_samples` slices.
    pub fn drain_frames(&mut self, hop_samples: usize, mut on_frame: impl FnMut(&[f32], f32, Instant)) -> usize {
        self.raw_scratch.clear();
        let popped = self.ring.pop_into(&mut self.raw_scratch, 8192);
        if popped > 0 {
            if let Some(resampler) = &self.resampler {
                let resampled = resampler.resample(&self.raw_scratch, false);
                self.pcm_16k.extend_from_slice(&resampled);
            } else {
                self.pcm_16k.extend_from_slice(&self.raw_scratch);
            }
        }

        let mut emitted = 0usize;
        let step = hop_samples.max(1);
        let captured_at = Instant::now();
        let mut consumed = 0usize;
        while consumed + step <= self.pcm_16k.len() {
            let slice = &self.pcm_16k[consumed..consumed + step];
            let rms = compute_rms(slice);
            on_frame(slice, rms, captured_at);
            consumed += step;
            emitted += 1;
        }
        if consumed > 0 {
            self.pcm_16k.drain(..consumed);
        }
        emitted
    }
}

/// Optional causal zero-latency denoiser (2-pole 80 Hz high-pass filter + soft noise-floor gate).
/// Disabled by default so crisp clicks, whistles, and bottle pops pass completely untouched.
pub struct CausalDenoiser {
    prev_x1: f32,
    prev_y1: f32,
    prev_x2: f32,
    prev_y2: f32,
    hp_alpha: f32,
    noise_floor_rms: f32,
}

impl CausalDenoiser {
    pub fn new(sample_rate: u32) -> Self {
        let rc = 1.0 / (2.0 * std::f32::consts::PI * 80.0);
        let dt = 1.0 / (sample_rate.max(1) as f32);
        let hp_alpha = rc / (rc + dt);
        Self {
            prev_x1: 0.0,
            prev_y1: 0.0,
            prev_x2: 0.0,
            prev_y2: 0.0,
            hp_alpha,
            noise_floor_rms: 0.004,
        }
    }

    pub fn reset(&mut self) {
        self.prev_x1 = 0.0;
        self.prev_y1 = 0.0;
        self.prev_x2 = 0.0;
        self.prev_y2 = 0.0;
        self.noise_floor_rms = 0.004;
    }

    /// Processes a 16 kHz frame strictly causally in place.
    pub fn process_frame(&mut self, samples: &[f32], out: &mut Vec<f32>) {
        out.clear();
        out.reserve(samples.len());
        let mut sum_sq = 0.0f32;
        for &x in samples {
            let y1 = self.hp_alpha * (self.prev_y1 + x - self.prev_x1);
            self.prev_x1 = x;
            self.prev_y1 = y1;
            let y2 = self.hp_alpha * (self.prev_y2 + y1 - self.prev_x2);
            self.prev_x2 = y1;
            self.prev_y2 = y2;
            sum_sq += y2 * y2;
            out.push(y2);
        }
        if out.is_empty() {
            return;
        }
        let rms = (sum_sq / (out.len() as f32)).sqrt();
        // Slowly track stationary low-level background noise floor without swallowing transients
        if rms < self.noise_floor_rms * 2.2 {
            self.noise_floor_rms = self.noise_floor_rms * 0.96 + rms * 0.04;
        } else {
            self.noise_floor_rms = self.noise_floor_rms * 0.998 + rms * 0.002;
        }
        let soft_knee = (self.noise_floor_rms * 2.5).clamp(0.005, 0.04);
        if rms < soft_knee {
            let gain = (rms / soft_knee).powi(2).clamp(0.08, 1.0);
            for s in out.iter_mut() {
                *s *= gain;
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone)]
pub struct AudioChunk {
    pub samples: Vec<f32>,
    pub rms: f32,
    pub captured_at: Instant,
}

pub fn list_input_devices() -> Result<Vec<AudioDeviceInfo>, String> {
    let host = cpal::default_host();
    let default_id = host
        .default_input_device()
        .and_then(|d| d.id().ok())
        .map(|id| id.to_string());

    let devices = host
        .input_devices()
        .map_err(|e| format!("Failed to enumerate input devices: {e}"))?;

    let mut out = Vec::new();
    for dev in devices {
        let Ok(id) = dev.id() else {
            continue;
        };
        let id_str = id.to_string();
        let name = dev
            .description()
            .map(|d| d.name().to_string())
            .unwrap_or_else(|_| dev.to_string());
        let is_default = default_id.as_deref() == Some(id_str.as_str());
        out.push(AudioDeviceInfo {
            id: id_str,
            name,
            is_default,
        });
    }
    Ok(out)
}

/// Raises the calling thread priority slightly (`THREAD_PRIORITY_ABOVE_NORMAL = 1`)
/// on Windows so real-time audio wakeup and DSP are not starved by background load.
#[cfg(windows)]
pub fn elevate_current_thread_priority() {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThread() -> isize;
        fn SetThreadPriority(h_thread: isize, n_priority: i32) -> i32;
    }
    const THREAD_PRIORITY_ABOVE_NORMAL: i32 = 1;
    unsafe {
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);
    }
}

#[cfg(not(windows))]
pub fn elevate_current_thread_priority() {}

pub struct AudioCapture {
    _stream: Stream,
    wake_tx: Sender<()>,
    pump_stop: Option<Arc<AtomicBool>>,
    pump_thread: Option<JoinHandle<()>>,
    stream_error: Arc<AtomicBool>,
    stream_error_msg: Arc<Mutex<Option<String>>>,
    dropped_frames: Arc<AtomicUsize>,
    pub device_name: String,
    pub input_sample_rate: u32,
    pub buffer_frames: u32,
}

impl AudioCapture {
    /// Non-blocking poll for fatal stream errors recorded by the CPAL error callback.
    pub fn take_stream_error(&self) -> Option<String> {
        if !self.stream_error.swap(false, Ordering::AcqRel) {
            return None;
        }
        let msg = self
            .stream_error_msg
            .try_lock()
            .ok()
            .and_then(|mut g| g.take());
        Some(msg.unwrap_or_else(|| "Audio stream disconnected".to_string()))
    }

    #[inline]
    pub fn dropped_xruns(&self) -> usize {
        self.dropped_frames.load(Ordering::Relaxed)
    }

    #[inline]
    pub fn should_fallback_to_default_buffer(&self) -> bool {
        self.buffer_frames > 0 && self.dropped_xruns() >= XRUN_FALLBACK_THRESHOLD
    }
}

impl Drop for AudioCapture {
    fn drop(&mut self) {
        if let Some(stop) = self.pump_stop.take() {
            stop.store(true, Ordering::Relaxed);
        }
        let _ = self.wake_tx.try_send(());
        if let Some(handle) = self.pump_thread.take() {
            let _ = handle.join();
        }
    }
}

impl AudioCapture {
    /// Starts ultra-low-latency capture directly into a lock-free SPSC ring buffer
    /// (5–10 ms target hardware buffer with automatic `Default` fallback if rejected by driver).
    /// Zero allocations, zero mutexes, and zero OS syscalls happen inside the CPAL callback.
    pub fn start_ring(
        device_id: Option<&str>,
        ui_en: bool,
    ) -> Result<(Self, AudioRingConsumer), String> {
        Self::start_ring_with_buffer_mode(device_id, ui_en, false)
    }

    pub fn start_ring_with_buffer_mode(
        device_id: Option<&str>,
        ui_en: bool,
        force_default_buffer: bool,
    ) -> Result<(Self, AudioRingConsumer), String> {
        let host = cpal::default_host();
        let device = match device_id.filter(|s| !s.trim().is_empty()) {
            Some(id_str) => {
                let parsed = DeviceId::from_str(id_str).ok();
                parsed
                    .and_then(|id| host.device_by_id(&id))
                    .or_else(|| {
                        host.input_devices().ok().and_then(|mut list| {
                            list.find(|d| {
                                d.description()
                                    .map(|desc| desc.name() == id_str)
                                    .unwrap_or(false)
                            })
                        })
                    })
                    .or_else(|| host.default_input_device())
            }
            None => host.default_input_device(),
        }
        .ok_or_else(|| {
            if ui_en {
                "No input microphone found on the system".to_string()
            } else {
                "Микрофон не найден в системе".to_string()
            }
        })?;

        let device_name = device
            .description()
            .map(|d| d.name().to_string())
            .unwrap_or_else(|_| device.to_string());

        let supported = device.default_input_config().map_err(|e| {
            if ui_en {
                format!("Failed to read config for microphone '{device_name}': {e}")
            } else {
                format!("Не удалось получить конфигурацию микрофона '{device_name}': {e}")
            }
        })?;

        let sample_format = supported.sample_format();
        let input_sample_rate = supported.sample_rate();
        let channels = supported.channels() as usize;

        let mut preferred_config: StreamConfig = supported.config();
        let mut target_frames = 0u32;
        if !force_default_buffer {
            if let SupportedBufferSize::Range { min, max } = supported.buffer_size() {
                // Guarantee at least 10 ms (e.g. 480 @ 48 kHz, 441 @ 44.1 kHz, 160 @ 16 kHz);
                // otherwise leave `BufferSize::Default` so tight drivers don't spam underruns.
                target_frames = select_fixed_buffer_frames(input_sample_rate, *min, *max);
                preferred_config.buffer_size = if target_frames > 0 {
                    BufferSize::Fixed(target_frames)
                } else {
                    BufferSize::Default
                };
            }
        } else {
            preferred_config.buffer_size = BufferSize::Default;
        }

        let ring = Arc::new(SpscRing::with_capacity_pow2(SPSC_RING_CAPACITY));
        let (wake_tx, wake_rx) = bounded::<()>(1);
        let consumer =
            AudioRingConsumer::new(Arc::clone(&ring), wake_rx, input_sample_rate, ui_en)?;
        let stream_error = Arc::new(AtomicBool::new(false));
        let stream_error_msg = Arc::new(Mutex::new(None::<String>));
        let dropped_frames = Arc::new(AtomicUsize::new(0));

        let build_with_cfg = |cfg: StreamConfig| {
            let ring_cb = Arc::clone(&ring);
            let wake_cb = wake_tx.clone();
            let wake_err_cb = wake_tx.clone();
            let err_flag = Arc::clone(&stream_error);
            let err_msg = Arc::clone(&stream_error_msg);
            let dropped_cb = Arc::clone(&dropped_frames);
            let err_fn = move |err: cpal::Error| {
                let kind = err.kind();
                if !is_fatal_stream_error(kind) {
                    if kind == ErrorKind::Xrun {
                        dropped_cb.fetch_add(1, Ordering::Relaxed);
                    }
                    return;
                }
                if let Ok(mut slot) = err_msg.try_lock() {
                    if slot.is_none() {
                        *slot = Some(format!("{err}"));
                    }
                }
                err_flag.store(true, Ordering::Release);
                let _ = wake_err_cb.try_send(());
            };
            match sample_format {
                SampleFormat::F32 => device
                    .build_input_stream(
                        cfg,
                        move |data: &[f32], _| {
                            if ring_cb.push_interleaved(data, channels) > 0 {
                                let _ = wake_cb.try_send(());
                            }
                        },
                        err_fn,
                        None,
                    )
                    .map_err(|e| e.to_string()),
                SampleFormat::I16 => device
                    .build_input_stream(
                        cfg,
                        move |data: &[i16], _| {
                            if ring_cb.push_interleaved(data, channels) > 0 {
                                let _ = wake_cb.try_send(());
                            }
                        },
                        err_fn,
                        None,
                    )
                    .map_err(|e| e.to_string()),
                SampleFormat::U16 => device
                    .build_input_stream(
                        cfg,
                        move |data: &[u16], _| {
                            if ring_cb.push_interleaved(data, channels) > 0 {
                                let _ = wake_cb.try_send(());
                            }
                        },
                        err_fn,
                        None,
                    )
                    .map_err(|e| e.to_string()),
                SampleFormat::I32 => device
                    .build_input_stream(
                        cfg,
                        move |data: &[i32], _| {
                            if ring_cb.push_interleaved(data, channels) > 0 {
                                let _ = wake_cb.try_send(());
                            }
                        },
                        err_fn,
                        None,
                    )
                    .map_err(|e| e.to_string()),
                SampleFormat::I8 => device
                    .build_input_stream(
                        cfg,
                        move |data: &[i8], _| {
                            if ring_cb.push_interleaved(data, channels) > 0 {
                                let _ = wake_cb.try_send(());
                            }
                        },
                        err_fn,
                        None,
                    )
                    .map_err(|e| e.to_string()),
                SampleFormat::U8 => device
                    .build_input_stream(
                        cfg,
                        move |data: &[u8], _| {
                            if ring_cb.push_interleaved(data, channels) > 0 {
                                let _ = wake_cb.try_send(());
                            }
                        },
                        err_fn,
                        None,
                    )
                    .map_err(|e| e.to_string()),
                other => Err(if ui_en {
                    format!("Unsupported audio format: {other:?}")
                } else {
                    format!("Неподдерживаемый формат аудио: {other:?}")
                }),
            }
        };

        let fallback_config = supported.config();
        let stream = match build_with_cfg(preferred_config) {
            Ok(s) => s,
            Err(first_err) if target_frames > 0 => {
                eprintln!(
                    "[VoiceBind][audio] Fixed buffer {target_frames} rejected ({first_err}), falling back to default"
                );
                target_frames = 0;
                build_with_cfg(fallback_config).map_err(|e| {
                    if ui_en {
                        format!("Failed to start audio stream '{device_name}': {e}")
                    } else {
                        format!("Ошибка запуска аудиопотока '{device_name}': {e}")
                    }
                })?
            }
            Err(e) => {
                return Err(if ui_en {
                    format!("Failed to start audio stream '{device_name}': {e}")
                } else {
                    format!("Ошибка запуска аудиопотока '{device_name}': {e}")
                });
            }
        };

        stream.play().map_err(|e| {
            if ui_en {
                format!("Failed to play capture stream '{device_name}': {e}")
            } else {
                format!("Ошибка старта записи '{device_name}': {e}")
            }
        })?;

        eprintln!(
            "[VoiceBind][audio] Started lock-free capture on '{device_name}' ({input_sample_rate} Hz, {channels} ch, buffer_frames={target_frames})"
        );

        Ok((
            Self {
                _stream: stream,
                wake_tx,
                pump_stop: None,
                pump_thread: None,
                stream_error,
                stream_error_msg,
                dropped_frames,
                device_name,
                input_sample_rate,
                buffer_frames: target_frames,
            },
            consumer,
        ))
    }

    /// Channel wrapper over `start_ring` used by the manual sound-sample recorder.
    pub fn start(
        device_id: Option<&str>,
        chunk_tx: Sender<AudioChunk>,
        ui_en: bool,
    ) -> Result<Self, String> {
        let (mut cap, mut consumer) = Self::start_ring(device_id, ui_en)?;
        let stop = Arc::new(AtomicBool::new(false));
        let stop_bg = Arc::clone(&stop);
        let pump = thread::Builder::new()
            .name("voicebind-recorder-pump".to_string())
            .spawn(move || {
                elevate_current_thread_priority();
                while !stop_bg.load(Ordering::Relaxed) {
                    let count = consumer.drain_frames(FRAME_HOP_SAMPLES, |slice, rms, captured_at| {
                        let _ = chunk_tx.try_send(AudioChunk {
                            samples: slice.to_vec(),
                            rms,
                            captured_at,
                        });
                    });
                    if count == 0 {
                        let _ = consumer.wake_rx().recv_timeout(Duration::from_millis(25));
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn audio pump thread: {e}"))?;

        cap.pump_stop = Some(stop);
        cap.pump_thread = Some(pump);
        Ok(cap)
    }
}

#[inline]
pub fn compute_rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum_sq: f32 = samples.iter().map(|&s| s * s).sum();
    (sum_sq / (samples.len() as f32)).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spsc_ring_preserves_fifo_order_and_downmixes_stereo() {
        let ring = SpscRing::with_capacity_pow2(256);
        let stereo = [0.2f32, 0.6, -0.4, 0.0, 1.0, 0.5];
        let pushed = ring.push_interleaved(&stereo, 2);
        assert_eq!(pushed, 3);

        let mut out = Vec::new();
        let popped = ring.pop_into(&mut out, 16);
        assert_eq!(popped, 3);
        assert!((out[0] - 0.4).abs() < 1e-6);
        assert!((out[1] + 0.2).abs() < 1e-6);
        assert!((out[2] - 0.75).abs() < 1e-6);
    }

    #[test]
    fn causal_denoiser_attenuates_50hz_hum_without_mutating_length() {
        let mut denoiser = CausalDenoiser::new(TARGET_SAMPLE_RATE);
        let hum: Vec<f32> = (0..1600)
            .map(|i| 0.3 * (2.0 * std::f32::consts::PI * 50.0 * (i as f32) / 16000.0).sin())
            .collect();
        let mut out = Vec::new();
        for frame in hum.chunks(FRAME_HOP_SAMPLES) {
            denoiser.process_frame(frame, &mut out);
            assert_eq!(out.len(), frame.len());
        }
        assert!(compute_rms(&out) < compute_rms(&hum[hum.len() - FRAME_HOP_SAMPLES..]) * 0.5);
    }

    #[test]
    fn stream_error_classification_ignores_xruns_and_keeps_fatal() {
        assert!(!is_fatal_stream_error(ErrorKind::Xrun));
        assert!(!is_fatal_stream_error(ErrorKind::RealtimeDenied));
        assert!(!is_fatal_stream_error(ErrorKind::DeviceChanged));
        assert!(is_fatal_stream_error(ErrorKind::DeviceNotAvailable));
        assert!(is_fatal_stream_error(ErrorKind::BackendError));
        assert!(is_fatal_stream_error(ErrorKind::StreamInvalidated));
        assert!(is_fatal_stream_error(ErrorKind::HostUnavailable));
        assert!(is_fatal_stream_error(ErrorKind::PermissionDenied));
    }

    #[test]
    fn select_fixed_buffer_frames_enforces_10ms_minimum_or_default() {
        assert_eq!(select_fixed_buffer_frames(48_000, 128, 2048), 480);
        assert_eq!(select_fixed_buffer_frames(48_000, 64, 256), 0);
        assert_eq!(select_fixed_buffer_frames(48_000, 512, 2048), 512);
        assert_eq!(select_fixed_buffer_frames(44_100, 64, 2048), 441);
        assert_eq!(select_fixed_buffer_frames(16_000, 64, 1024), 160);
    }
}
