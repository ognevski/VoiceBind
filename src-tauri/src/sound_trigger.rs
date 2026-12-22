use crate::actions::MIN_LAUNCH_COOLDOWN_MS;
use crate::audio::TARGET_SAMPLE_RATE;
use crate::config::{
    ActionType, BindEntry, MacroStep, PhaseScope, TriggerType, DEFAULT_FOLDER_ID,
};
use hound::{SampleFormat, WavReader, WavSpec, WavWriter};
use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};
use std::f32::consts::PI;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const SAMPLE_RATE: f32 = TARGET_SAMPLE_RATE as f32;
const FFT_SIZE: usize = 512;
const FFT_BINS: usize = FFT_SIZE / 2 + 1;
const MFCC_WIN_SIZE: usize = 400; // 25 ms window at 16 kHz
const HOP_SIZE: usize = 160; // 10 ms hop at 16 kHz
const DENOISE_HOP_SIZE: usize = 128; // 75% overlap for clean Hann overlap-add
const NUM_MELS: usize = 32;
const NUM_MFCC: usize = 16; // 13–20 DCT-II coefficients C1..=C16 (drops C0 for gain invariance)
const FEAT_DIM: usize = NUM_MFCC * 2; // [L2-norm MFCC (16) | L2-norm causal Delta-MFCC (16)]
const TAIL_ENERGY_FRAMES: usize = 12; // ~120 ms recent energy check
const STREAM_ENERGY_FLOOR_RMS: f32 = 0.004;
const HPF_ALPHA: f32 = 0.969; // causal 1-pole ~80 Hz high-pass filter at 16 kHz
const PRE_EMPHASIS_COEFF: f32 = 0.97;
const DELTA_WEIGHT: f32 = 0.60;
const HYSTERESIS_GAP: f32 = 0.12; // `low = high - 0.12`
const UNLOCK_LOW_FRAMES: u8 = 2; // unlock after 2 consecutive frames below `low`
pub const MAX_SAMPLE_SECONDS: usize = 10;
pub const MAX_SAMPLE_SAMPLES: usize = TARGET_SAMPLE_RATE as usize * MAX_SAMPLE_SECONDS;
const MIN_BURST_SAMPLES: usize = 640; // 40 ms
const WAVEFORM_BARS: usize = 96;
pub const MIN_SOUND_THRESHOLD: f32 = 0.20;
pub const DEFAULT_SOUND_THRESHOLD: f32 = 0.68;
pub const MAX_SAMPLES_PER_BIND: usize = 5;
/// Short impulse triggers (claps, pops, clicks <= 250 ms) may fire in `speech_first`
/// even while Silero VAD is accumulating speech.
pub const IMPULSE_MAX_DURATION_MS: u64 = 250;
/// OnlineDTW path slope / duration constraints to prevent single-frame stretching.
const DTW_INF: f32 = 1.0e9;
const MAX_FRAME_REPEATS: u16 = 3;
const MAX_TEMPLATE_SKIPS: u16 = 2;
const DTW_MIN_DURATION_RATIO: f32 = 0.50;
const DTW_MAX_DURATION_RATIO: f32 = 2.00;
const DTW_IMPULSE_MIN_DURATION_RATIO: f32 = 0.40;
const DTW_IMPULSE_MAX_DURATION_RATIO: f32 = 2.50;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SampleEditInfo {
    pub file_name: String,
    pub duration_ms: u64,
    pub peak_rms: f32,
    pub waveform: Vec<f32>,
    pub has_backup: bool,
}

#[derive(Debug, Clone)]
pub struct SoundMatch {
    pub bind_id: String,
    pub folder_id: String,
    pub triggers_phase2: bool,
    pub name: String,
    pub matched_label: String,
    pub engine_label: &'static str,
    pub action_type: ActionType,
    pub launch_target: Option<String>,
    pub macro_steps: Option<Vec<MacroStep>>,
    pub key: String,
    pub hold_duration_ms: Option<u64>,
    pub score: f64,
    pub latency_ms: u64,
    pub utterance_ms: u64,
    pub status: &'static str,
}

struct SoundFrontend {
    window: Vec<f32>,
    mfcc_window: Vec<f32>,
    dct_matrix: [[f32; NUM_MELS]; NUM_MFCC],
    mel_filters: Vec<Vec<(usize, f32)>>, // sparse triangular weights per mel band
    bit_rev: Vec<usize>,
    twiddles: Vec<Vec<(f32, f32)>>, // per stage half-size twiddles
}

static FRONTEND: OnceLock<SoundFrontend> = OnceLock::new();

fn frontend() -> &'static SoundFrontend {
    FRONTEND.get_or_init(|| {
        let window: Vec<f32> = (0..FFT_SIZE)
            .map(|n| 0.5 * (1.0 - (2.0 * PI * n as f32 / (FFT_SIZE - 1) as f32).cos()))
            .collect();

        let mfcc_window: Vec<f32> = (0..MFCC_WIN_SIZE)
            .map(|n| 0.5 * (1.0 - (2.0 * PI * n as f32 / (MFCC_WIN_SIZE - 1) as f32).cos()))
            .collect();

        let dct_scale = (2.0f32 / (NUM_MELS as f32)).sqrt();
        let mut dct_matrix = [[0.0f32; NUM_MELS]; NUM_MFCC];
        for c in 0..NUM_MFCC {
            let k = (c + 1) as f32; // skip C0 so frame energy doesn't dominate
            for m in 0..NUM_MELS {
                dct_matrix[c][m] =
                    dct_scale * (PI * k * (m as f32 + 0.5) / (NUM_MELS as f32)).cos();
            }
        }

        let mel_filters = build_mel_filterbank(NUM_MELS, FFT_SIZE, SAMPLE_RATE, 80.0, 7800.0);

        let bits = FFT_SIZE.trailing_zeros();
        let bit_rev: Vec<usize> = (0..FFT_SIZE)
            .map(|i| i.reverse_bits() >> (usize::BITS - bits))
            .collect();

        let mut twiddles = Vec::new();
        let mut len = 2;
        while len <= FFT_SIZE {
            let half = len / 2;
            let stage: Vec<(f32, f32)> = (0..half)
                .map(|k| {
                    let angle = -2.0 * PI * (k as f32) / (len as f32);
                    (angle.cos(), angle.sin())
                })
                .collect();
            twiddles.push(stage);
            len <<= 1;
        }

        SoundFrontend {
            window,
            mfcc_window,
            dct_matrix,
            mel_filters,
            bit_rev,
            twiddles,
        }
    })
}

#[inline]
fn hz_to_mel(hz: f32) -> f32 {
    2595.0 * (1.0 + hz / 700.0).log10()
}

#[inline]
fn mel_to_hz(mel: f32) -> f32 {
    700.0 * (10.0f32.powf(mel / 2595.0) - 1.0)
}

fn build_mel_filterbank(
    num_mels: usize,
    fft_size: usize,
    sample_rate: f32,
    f_min: f32,
    f_max: f32,
) -> Vec<Vec<(usize, f32)>> {
    let mel_min = hz_to_mel(f_min);
    let mel_max = hz_to_mel(f_max);
    let points: Vec<f32> = (0..=num_mels + 1)
        .map(|i| mel_to_hz(mel_min + (mel_max - mel_min) * (i as f32) / ((num_mels + 1) as f32)))
        .collect();

    let bin_freqs: Vec<f32> = (0..=fft_size / 2)
        .map(|k| (k as f32) * sample_rate / (fft_size as f32))
        .collect();

    let mut bank = Vec::with_capacity(num_mels);
    for m in 0..num_mels {
        let f_left = points[m];
        let f_center = points[m + 1];
        let f_right = points[m + 2];
        let mut weights = Vec::new();
        let mut sum_w = 0.0f32;
        for (k, &freq) in bin_freqs.iter().enumerate() {
            let w = if freq >= f_left && freq <= f_center && f_center > f_left {
                (freq - f_left) / (f_center - f_left)
            } else if freq > f_center && freq <= f_right && f_right > f_center {
                (f_right - freq) / (f_right - f_center)
            } else {
                0.0
            };
            if w > 0.0 {
                weights.push((k, w));
                sum_w += w;
            }
        }
        if sum_w > 0.0 {
            for (_, w) in &mut weights {
                *w /= sum_w;
            }
        }
        bank.push(weights);
    }
    bank
}

fn fft_in_place(re: &mut [f32], im: &mut [f32], fe: &SoundFrontend, inverse: bool) {
    let mut i = 0;
    while i < FFT_SIZE {
        let j = fe.bit_rev[i];
        if j > i {
            re.swap(i, j);
            im.swap(i, j);
        }
        i += 1;
    }

    let mut len = 2;
    for stage in &fe.twiddles {
        let half = len / 2;
        let mut start = 0;
        while start < FFT_SIZE {
            for (k, &(wr, wi_raw)) in stage.iter().enumerate() {
                let wi = if inverse { -wi_raw } else { wi_raw };
                let u_idx = start + k;
                let v_idx = u_idx + half;
                let tr = wr * re[v_idx] - wi * im[v_idx];
                let ti = wr * im[v_idx] + wi * re[v_idx];
                let ur = re[u_idx];
                let ui = im[u_idx];
                re[u_idx] = ur + tr;
                im[u_idx] = ui + ti;
                re[v_idx] = ur - tr;
                im[v_idx] = ui - ti;
            }
            start += len;
        }
        len <<= 1;
    }

    if inverse {
        let inv_n = 1.0 / (FFT_SIZE as f32);
        for k in 0..FFT_SIZE {
            re[k] *= inv_n;
            im[k] *= inv_n;
        }
    }
}

/// Extracts one 16-dim gain-invariant MFCC frame (C1..=C16) plus its RMS energy
/// using a 25 ms (400-sample) Hann window zero-padded into a 512-pt FFT.
fn extract_mfcc_frame(
    frame_400: &[f32],
    fe: &SoundFrontend,
    re: &mut [f32; FFT_SIZE],
    im: &mut [f32; FFT_SIZE],
    power: &mut [f32; FFT_BINS],
) -> ([f32; NUM_MFCC], f32) {
    let mut sum_sq = 0.0f32;
    let len = frame_400.len().min(MFCC_WIN_SIZE);
    for i in 0..len {
        let s = frame_400[i];
        sum_sq += s * s;
    }
    let rms = if len > 0 {
        (sum_sq / (len as f32)).sqrt()
    } else {
        0.0
    };

    for dst in 0..FFT_SIZE {
        let src = fe.bit_rev[dst];
        re[dst] = if src < len {
            frame_400[src] * fe.mfcc_window[src]
        } else {
            0.0
        };
        im[dst] = 0.0;
    }

    let mut stage_len = 2;
    for stage in &fe.twiddles {
        let half = stage_len / 2;
        let mut i = 0;
        while i < FFT_SIZE {
            for (k, &(wr, wi)) in stage.iter().enumerate() {
                let u_idx = i + k;
                let v_idx = u_idx + half;
                let tr = wr * re[v_idx] - wi * im[v_idx];
                let ti = wr * im[v_idx] + wi * re[v_idx];
                let ur = re[u_idx];
                let ui = im[u_idx];
                re[u_idx] = ur + tr;
                im[u_idx] = ui + ti;
                re[v_idx] = ur - tr;
                im[v_idx] = ui - ti;
            }
            i += stage_len;
        }
        stage_len <<= 1;
    }

    for k in 0..FFT_BINS {
        power[k] = re[k] * re[k] + im[k] * im[k];
    }

    let mut log_mel = [0.0f32; NUM_MELS];
    for (b, weights) in fe.mel_filters.iter().enumerate() {
        let mut energy = 0.0f32;
        for &(k, w) in weights {
            energy += power[k] * w;
        }
        // Floor at 1e-7 keeps near-silence bounded while staying log-linear (gain-invariant)
        // across normal microphone levels.
        log_mel[b] = energy.max(1e-7).ln();
    }

    let mut mfcc = [0.0f32; NUM_MFCC];
    for (c, row) in fe.dct_matrix.iter().enumerate() {
        let mut acc = 0.0f32;
        for (m, &w) in row.iter().enumerate() {
            acc += w * log_mel[m];
        }
        mfcc[c] = acc;
    }

    (mfcc, rms)
}

#[derive(Debug, Clone)]
pub struct StreamFeatureTemplate {
    frames: Vec<[f32; FEAT_DIM]>,
    pub duration_ms: u64,
}

impl StreamFeatureTemplate {
    /// Extracts template frames using the EXACT same `CausalFrameExtractor`
    /// (80 Hz HPF + 0.97 pre-emphasis + per-frame L2 MFCC + causal L2 Delta-MFCC)
    /// that runs on the live microphone stream, eliminating train/inference mismatch.
    pub fn from_samples(samples: &[f32]) -> Option<Self> {
        if samples.len() < MIN_BURST_SAMPLES {
            return None;
        }
        let mut ext = CausalFrameExtractor::new();
        let mut extracted: Vec<([f32; FEAT_DIM], f32)> = Vec::new();
        let mut peak_rms = 0.0f32;

        for chunk in samples.chunks(HOP_SIZE) {
            ext.push_pcm(chunk, |feat, _active, rms| {
                if rms > peak_rms {
                    peak_rms = rms;
                }
                extracted.push((*feat, rms));
            });
        }
        // Flush any final partial frame with a short zero tail so crisp endings are preserved.
        let tail_pad = [0.0f32; HOP_SIZE];
        let flush_iters = if ext.pcm_carry.len() >= HOP_SIZE { 1 } else { 0 };
        for _ in 0..flush_iters {
            ext.push_pcm(&tail_pad, |feat, _active, rms| {
                if rms > peak_rms {
                    peak_rms = rms;
                }
                extracted.push((*feat, rms));
            });
        }

        if peak_rms < STREAM_ENERGY_FLOOR_RMS || extracted.len() < 4 {
            return None;
        }

        let frame_gate = (peak_rms * 0.08).max(STREAM_ENERGY_FLOOR_RMS);
        let first_active = extracted.iter().position(|(_, r)| *r >= frame_gate)?;
        let last_active = extracted.iter().rposition(|(_, r)| *r >= frame_gate)?;
        let slice = &extracted[first_active..=last_active];
        if slice.len() < 4 {
            return None;
        }

        let frames: Vec<[f32; FEAT_DIM]> = slice.iter().map(|(f, _)| *f).collect();
        let duration_ms =
            ((frames.len() as u64) * (HOP_SIZE as u64) * 1000) / (TARGET_SAMPLE_RATE as u64);

        Some(Self {
            frames,
            duration_ms: duration_ms.max(40),
        })
    }
}

/// True online single-row Subsequence DTW (`curr[0] = 0.0`) with run-length slope caps
/// (`MAX_FRAME_REPEATS`, `MAX_TEMPLATE_SKIPS`) and duration-ratio gating so one frame can
/// never stretch across an entire template.
/// Updates one DP row per incoming 10 ms frame in `O(M)` time and zero allocations.
#[derive(Debug, Clone)]
pub struct OnlineDtw {
    prev: Vec<f32>,
    curr: Vec<f32>,
    prev_span: Vec<u16>,
    curr_span: Vec<u16>,
    prev_horiz: Vec<u16>,
    curr_horiz: Vec<u16>,
    prev_vert: Vec<u16>,
    curr_vert: Vec<u16>,
    template_len: usize,
    frames_seen: usize,
}

impl OnlineDtw {
    pub fn new(template_len: usize) -> Self {
        let len = template_len + 1;
        let mut prev = vec![DTW_INF; len];
        prev[0] = 0.0;
        Self {
            prev,
            curr: vec![DTW_INF; len],
            prev_span: vec![0; len],
            curr_span: vec![0; len],
            prev_horiz: vec![0; len],
            curr_horiz: vec![0; len],
            prev_vert: vec![0; len],
            curr_vert: vec![0; len],
            template_len,
            frames_seen: 0,
        }
    }

    pub fn reset(&mut self) {
        self.prev.fill(DTW_INF);
        self.prev[0] = 0.0;
        self.curr.fill(DTW_INF);
        self.prev_span.fill(0);
        self.curr_span.fill(0);
        self.prev_horiz.fill(0);
        self.curr_horiz.fill(0);
        self.prev_vert.fill(0);
        self.curr_vert.fill(0);
        self.frames_seen = 0;
    }

    /// Advances the DP matrix by one causal frame `feat` and returns similarity in `[0.0, 1.0]`.
    pub fn step(&mut self, feat: &[f32; FEAT_DIM], template: &[[f32; FEAT_DIM]]) -> f32 {
        let m = self.template_len;
        if m < 4 || template.len() != m {
            return 0.0;
        }
        self.frames_seen = self.frames_seen.saturating_add(1);
        self.curr[0] = 0.0;
        self.curr_span[0] = 0;
        self.curr_horiz[0] = 0;
        self.curr_vert[0] = 0;

        for i in 1..=m {
            let d = (1.0 - dot_slice(feat, &template[i - 1])).clamp(0.0, 2.0);
            // 1. Diagonal step (t-1, i-1) -> (t, i)
            let mut best_cost = self.prev[i - 1];
            let mut best_span = self.prev_span[i - 1].saturating_add(1);
            let mut best_horiz = 0u16;
            let mut best_vert = 0u16;

            // 2. Horizontal step (t-1, i) -> (t, i): repeat template frame i on next live frame.
            if self.prev_horiz[i] < MAX_FRAME_REPEATS {
                let h_cost = self.prev[i];
                if h_cost < best_cost {
                    best_cost = h_cost;
                    best_span = self.prev_span[i].saturating_add(1);
                    best_horiz = self.prev_horiz[i].saturating_add(1);
                    best_vert = 0;
                }
            }

            // 3. Vertical step (t, i-1) -> (t, i): reuse current live frame across next template step.
            if self.curr_vert[i - 1] < MAX_TEMPLATE_SKIPS {
                let v_cost = self.curr[i - 1];
                if v_cost < best_cost {
                    best_cost = v_cost;
                    best_span = self.curr_span[i - 1];
                    best_horiz = 0;
                    best_vert = self.curr_vert[i - 1].saturating_add(1);
                }
            }

            if best_cost >= DTW_INF * 0.5 {
                self.curr[i] = DTW_INF;
                self.curr_span[i] = 0;
                self.curr_horiz[i] = 0;
                self.curr_vert[i] = 0;
            } else {
                self.curr[i] = d + best_cost;
                self.curr_span[i] = best_span;
                self.curr_horiz[i] = best_horiz;
                self.curr_vert[i] = best_vert;
            }
        }
        std::mem::swap(&mut self.prev, &mut self.curr);
        std::mem::swap(&mut self.prev_span, &mut self.curr_span);
        std::mem::swap(&mut self.prev_horiz, &mut self.curr_horiz);
        std::mem::swap(&mut self.prev_vert, &mut self.curr_vert);

        // Require at least ~1/3 of template length before emitting a confident match
        // so the very first transient frame cannot prematurely trigger a multi-syllable word.
        if self.frames_seen < (m / 3).max(3) {
            return 0.0;
        }
        let cost = self.prev[m];
        let span = self.prev_span[m] as f32;
        if cost >= DTW_INF * 0.5 || span <= 0.0 {
            return 0.0;
        }
        let (min_ratio, max_ratio) = if m < 10 {
            (
                DTW_IMPULSE_MIN_DURATION_RATIO,
                DTW_IMPULSE_MAX_DURATION_RATIO,
            )
        } else {
            (DTW_MIN_DURATION_RATIO, DTW_MAX_DURATION_RATIO)
        };
        let ratio = span / (m as f32);
        if ratio < min_ratio || ratio > max_ratio {
            return 0.0;
        }
        let norm_dist = cost / (m as f32);
        (1.0 - norm_dist).clamp(0.0, 1.0)
    }
}

/// Per-bind hysteresis gate (`high` triggers & locks; `low` for 2 consecutive frames unlocks).
/// Eliminates double-triggers on the same word while allowing other binds to fire immediately.
#[derive(Debug, Clone)]
pub struct KeywordGate {
    high: f32,
    low: f32,
    armed: bool,
    below_low_streak: u8,
}

impl KeywordGate {
    pub fn new(high_threshold: f32) -> Self {
        let high = high_threshold.clamp(MIN_SOUND_THRESHOLD, 0.98);
        let low = (high - HYSTERESIS_GAP).max(0.08);
        Self {
            high,
            low,
            armed: true,
            below_low_streak: 0,
        }
    }

    pub fn reset(&mut self) {
        self.armed = true;
        self.below_low_streak = 0;
    }

    pub fn is_armed(&self) -> bool {
        self.armed
    }

    pub fn high(&self) -> f32 {
        self.high
    }

    pub fn set_high(&mut self, high_threshold: f32) {
        let high = high_threshold.clamp(MIN_SOUND_THRESHOLD, 0.98);
        self.high = high;
        self.low = (high - HYSTERESIS_GAP).max(0.08);
    }

    /// Feeds this frame's similarity score and returns `true` strictly on the rising edge.
    pub fn update(&mut self, score: f32) -> bool {
        if self.armed {
            if score >= self.high {
                self.armed = false;
                self.below_low_streak = 0;
                true
            } else {
                false
            }
        } else if score < self.low {
            self.below_low_streak = self.below_low_streak.saturating_add(1);
            if self.below_low_streak >= UNLOCK_LOW_FRAMES {
                self.armed = true;
                self.below_low_streak = 0;
            }
            false
        } else {
            self.below_low_streak = 0;
            false
        }
    }
}

/// Unified causal 10 ms frame extractor (25 ms window, zero lookahead) used identically
/// for both recorded WAV templates and the live microphone stream:
/// 80 Hz 1-pole HPF -> 0.97 pre-emphasis -> 16 MFCC (C1..=C16) -> L2 norm + causal Delta-MFCC -> L2 norm.
/// Zero rolling CMVN drift across silence!
struct CausalFrameExtractor {
    pcm_carry: Vec<f32>,
    hp_carry: Vec<f32>,
    recent_rms: VecDeque<f32>,
    hp_x: f32,
    hp_y: f32,
    pe_prev: f32,
    prev_mfcc: [f32; NUM_MFCC],
    has_prev: bool,
    re: [f32; FFT_SIZE],
    im: [f32; FFT_SIZE],
    power: [f32; FFT_BINS],
    win_buf: [f32; MFCC_WIN_SIZE],
}

impl CausalFrameExtractor {
    fn new() -> Self {
        Self {
            pcm_carry: Vec::with_capacity(MFCC_WIN_SIZE + 1024),
            hp_carry: Vec::with_capacity(MFCC_WIN_SIZE + 1024),
            recent_rms: VecDeque::with_capacity(TAIL_ENERGY_FRAMES),
            hp_x: 0.0,
            hp_y: 0.0,
            pe_prev: 0.0,
            prev_mfcc: [0.0; NUM_MFCC],
            has_prev: false,
            re: [0.0; FFT_SIZE],
            im: [0.0; FFT_SIZE],
            power: [0.0; FFT_BINS],
            win_buf: [0.0; MFCC_WIN_SIZE],
        }
    }

    fn reset(&mut self) {
        self.pcm_carry.clear();
        self.hp_carry.clear();
        self.recent_rms.clear();
        self.hp_x = 0.0;
        self.hp_y = 0.0;
        self.pe_prev = 0.0;
        self.reset_delta();
    }

    fn reset_delta(&mut self) {
        self.prev_mfcc = [0.0; NUM_MFCC];
        self.has_prev = false;
    }

    fn push_pcm(
        &mut self,
        raw_samples: &[f32],
        mut on_frame: impl FnMut(&[f32; FEAT_DIM], bool, f32),
    ) {
        if raw_samples.is_empty() {
            return;
        }
        for &x in raw_samples {
            let hp = HPF_ALPHA * (self.hp_y + x - self.hp_x);
            self.hp_x = x;
            self.hp_y = hp;
            let pe = hp - PRE_EMPHASIS_COEFF * self.pe_prev;
            self.pe_prev = hp;
            self.hp_carry.push(hp);
            self.pcm_carry.push(pe);
        }

        let fe = frontend();
        let mut consumed = 0usize;
        while consumed + MFCC_WIN_SIZE <= self.pcm_carry.len() {
            self.win_buf
                .copy_from_slice(&self.pcm_carry[consumed..consumed + MFCC_WIN_SIZE]);
            let (mut static_mfcc, _) =
                extract_mfcc_frame(&self.win_buf, fe, &mut self.re, &mut self.im, &mut self.power);
            l2_normalize(&mut static_mfcc);

            // Compute energy gate strictly on HPF signal (rumble-free, unskewed by pre-emphasis).
            let hp_slice = &self.hp_carry[consumed..consumed + MFCC_WIN_SIZE];
            let sum_sq: f32 = hp_slice.iter().map(|&s| s * s).sum();
            let rms = (sum_sq / (MFCC_WIN_SIZE as f32)).sqrt();

            if self.recent_rms.len() >= TAIL_ENERGY_FRAMES {
                self.recent_rms.pop_front();
            }
            self.recent_rms.push_back(rms);
            let active = self
                .recent_rms
                .iter()
                .copied()
                .fold(0.0f32, f32::max)
                >= STREAM_ENERGY_FLOOR_RMS;

            let mut delta = [0.0f32; NUM_MFCC];
            if self.has_prev {
                for i in 0..NUM_MFCC {
                    delta[i] = static_mfcc[i] - self.prev_mfcc[i];
                }
                l2_normalize(&mut delta);
            }
            self.prev_mfcc = static_mfcc;
            self.has_prev = true;

            let mut feat = [0.0f32; FEAT_DIM];
            feat[..NUM_MFCC].copy_from_slice(&static_mfcc);
            for i in 0..NUM_MFCC {
                feat[NUM_MFCC + i] = delta[i] * DELTA_WEIGHT;
            }
            l2_normalize(&mut feat);

            on_frame(&feat, active, rms);
            consumed += HOP_SIZE;
        }
        if consumed > 0 {
            self.pcm_carry.drain(..consumed);
            self.hp_carry.drain(..consumed);
        }
    }
}

#[inline]
fn dot_slice(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b.iter()).map(|(x, y)| x * y).sum()
}

#[inline]
fn l2_normalize(vec: &mut [f32]) {
    let norm_sq: f32 = vec.iter().map(|&v| v * v).sum();
    let norm = norm_sq.sqrt();
    if norm > 1e-6 {
        let inv = 1.0 / norm;
        for v in vec {
            *v *= inv;
        }
    } else {
        vec.fill(0.0);
    }
}

// ============================================================================
// Sample Trimming & Safe WAV Storage (`app_data_dir/sound_samples/`)
// ============================================================================

pub fn sound_samples_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("sound_samples")
}

pub fn sanitize_bind_id(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if cleaned.is_empty() {
        "sound".to_string()
    } else {
        cleaned.chars().take(64).collect()
    }
}

pub fn validate_sample_file_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || !trimmed.to_ascii_lowercase().ends_with(".wav")
    {
        return Err("Invalid sound sample filename".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn trim_silence(samples: &[f32], sample_rate: u32) -> (Vec<f32>, f32) {
    if samples.is_empty() {
        return (Vec::new(), 0.0);
    }
    let win = ((sample_rate as usize) / 100).max(64); // 10 ms windows
    let mut peak_rms = 0.0f32;
    let mut rms_windows = Vec::with_capacity(samples.len() / win + 1);

    for chunk in samples.chunks(win) {
        let sum_sq: f32 = chunk.iter().map(|&s| s * s).sum();
        let rms = (sum_sq / (chunk.len() as f32)).sqrt();
        if rms > peak_rms {
            peak_rms = rms;
        }
        rms_windows.push(rms);
    }

    if peak_rms < 0.006 {
        return (Vec::new(), peak_rms);
    }

    let gate = (peak_rms * 0.12).max(0.004);
    let Some(first_win) = rms_windows.iter().position(|&r| r >= gate) else {
        return (Vec::new(), peak_rms);
    };
    let last_win = rms_windows.iter().rposition(|&r| r >= gate).unwrap_or(first_win);

    let pad_samples = ((sample_rate as usize) * 4) / 100; // 40 ms pad each side (preserves internal pauses)
    let start = (first_win * win).saturating_sub(pad_samples);
    let end = ((last_win + 1) * win + pad_samples).min(samples.len());
    let mut out = samples[start..end].to_vec();

    if out.len() > MAX_SAMPLE_SAMPLES {
        let peak_pos = out
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.abs().partial_cmp(&b.1.abs()).unwrap_or(std::cmp::Ordering::Equal))
            .map(|(idx, _)| idx)
            .unwrap_or(0);
        let half = MAX_SAMPLE_SAMPLES / 2;
        let win_start = peak_pos.saturating_sub(half).min(out.len() - MAX_SAMPLE_SAMPLES);
        out = out[win_start..win_start + MAX_SAMPLE_SAMPLES].to_vec();
    }

    (out, peak_rms)
}

pub fn compute_peak_rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let win = (TARGET_SAMPLE_RATE as usize / 100).max(64);
    samples
        .chunks(win)
        .map(|chunk| {
            let sum_sq: f32 = chunk.iter().map(|&s| s * s).sum();
            (sum_sq / (chunk.len() as f32)).sqrt()
        })
        .fold(0.0f32, f32::max)
}

pub fn compute_waveform_peaks(samples: &[f32], num_bars: usize) -> Vec<f32> {
    let bars = num_bars.max(16);
    if samples.is_empty() {
        return vec![0.0; bars];
    }
    let mut out = Vec::with_capacity(bars);
    let mut max_peak = 0.0f32;
    for i in 0..bars {
        let start = (i * samples.len()) / bars;
        let end = (((i + 1) * samples.len()) / bars)
            .max(start + 1)
            .min(samples.len());
        let mut peak = 0.0f32;
        for &s in &samples[start..end] {
            let a = s.abs();
            if a > peak {
                peak = a;
            }
        }
        if peak > max_peak {
            max_peak = peak;
        }
        out.push(peak);
    }
    if max_peak > 1e-4 {
        let inv = 1.0 / max_peak;
        for v in &mut out {
            *v = (*v * inv).clamp(0.0, 1.0);
        }
    }
    out
}

/// 2nd-order Butterworth high-pass filter cutting rumble below `cutoff_hz` (e.g. 80 Hz).
fn apply_highpass_filter(samples: &[f32], cutoff_hz: f32, sample_rate: f32) -> Vec<f32> {
    if samples.len() < 3 {
        return samples.to_vec();
    }
    let omega = 2.0 * PI * cutoff_hz / sample_rate;
    let sn = omega.sin();
    let cs = omega.cos();
    let alpha = sn / std::f32::consts::SQRT_2; // Q = 1 / sqrt(2) (Butterworth)

    let a0 = 1.0 + alpha;
    let b0 = ((1.0 + cs) * 0.5) / a0;
    let b1 = -(1.0 + cs) / a0;
    let b2 = ((1.0 + cs) * 0.5) / a0;
    let a1 = (-2.0 * cs) / a0;
    let a2 = (1.0 - alpha) / a0;

    let mut out = Vec::with_capacity(samples.len());
    let (mut x1, mut x2, mut y1, mut y2) = (0.0f32, 0.0f32, 0.0f32, 0.0f32);
    for &x0 in samples {
        let y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        out.push(y0);
        x2 = x1;
        x1 = x0;
        y2 = y1;
        y1 = y0;
    }
    out
}

/// Fast pure-Rust denoiser: 80 Hz high-pass filter + spectral subtraction
/// using the quietest frames to estimate background noise.
pub fn denoise_samples(samples: &[f32], sample_rate: u32) -> Vec<f32> {
    if samples.len() < FFT_SIZE {
        return apply_highpass_filter(samples, 80.0, sample_rate as f32);
    }

    let hpf = apply_highpass_filter(samples, 80.0, sample_rate as f32);
    let fe = frontend();
    let n = hpf.len();
    let num_frames = if n <= FFT_SIZE {
        1
    } else {
        (n - FFT_SIZE) / DENOISE_HOP_SIZE + 2
    };

    let mut frame_spectra: Vec<(Vec<f32>, Vec<f32>, f32)> = Vec::with_capacity(num_frames);
    let mut max_rms = 0.0f32;
    for f_idx in 0..num_frames {
        let offset = f_idx * DENOISE_HOP_SIZE;
        if offset >= n {
            break;
        }
        let end = (offset + FFT_SIZE).min(n);
        let len = end - offset;
        let mut re = vec![0.0f32; FFT_SIZE];
        let mut im = vec![0.0f32; FFT_SIZE];
        let mut sum_sq = 0.0f32;
        for i in 0..len {
            let v = hpf[offset + i];
            sum_sq += v * v;
            re[i] = v * fe.window[i];
        }
        let rms = (sum_sq / (len.max(1) as f32)).sqrt();
        if rms > max_rms {
            max_rms = rms;
        }
        fft_in_place(&mut re, &mut im, fe, false);
        frame_spectra.push((re, im, rms));
    }

    if frame_spectra.is_empty() || max_rms < 1e-4 {
        return hpf;
    }

    // Estimate noise magnitude profile from quietest 20% of frames
    let mut sorted_rms: Vec<(usize, f32)> = frame_spectra
        .iter()
        .enumerate()
        .map(|(i, (_, _, r))| (i, *r))
        .collect();
    sorted_rms.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
    let noise_count = (sorted_rms.len() / 5).clamp(1, 24);
    let noise_rms = sorted_rms[..noise_count]
        .iter()
        .map(|(_, r)| *r)
        .sum::<f32>()
        / (noise_count as f32);

    let mut noise_mag = [0.0f32; FFT_BINS];
    for &(idx, _) in &sorted_rms[..noise_count] {
        let (ref re, ref im, _) = frame_spectra[idx];
        for k in 0..FFT_BINS {
            noise_mag[k] += (re[k] * re[k] + im[k] * im[k]).sqrt();
        }
    }
    let inv_nc = 1.0 / (noise_count as f32);
    for v in &mut noise_mag {
        *v *= inv_nc;
    }

    // Use gentler subtraction if the clip has almost no quiet baseline
    let subtract_alpha = if noise_rms < max_rms * 0.35 { 1.35 } else { 0.45 };
    let spectral_floor = 0.10f32;

    let mut out = vec![0.0f32; n];
    let mut norm = vec![0.0f32; n];

    for (f_idx, (mut re, mut im, _)) in frame_spectra.into_iter().enumerate() {
        for k in 0..FFT_BINS {
            let mag = (re[k] * re[k] + im[k] * im[k]).sqrt();
            let gain = if mag > 1e-6 {
                ((mag - subtract_alpha * noise_mag[k]) / mag).clamp(spectral_floor, 1.0)
            } else {
                spectral_floor
            };
            re[k] *= gain;
            im[k] *= gain;
            if k > 0 && k < FFT_SIZE / 2 {
                let mirror = FFT_SIZE - k;
                re[mirror] *= gain;
                im[mirror] *= gain;
            }
        }

        fft_in_place(&mut re, &mut im, fe, true);

        let offset = f_idx * DENOISE_HOP_SIZE;
        let end = (offset + FFT_SIZE).min(n);
        for i in 0..(end - offset) {
            let w = fe.window[i];
            out[offset + i] += re[i] * w;
            norm[offset + i] += w * w;
        }
    }

    for i in 0..n {
        if norm[i] > 1e-4 {
            out[i] = (out[i] / norm[i]).clamp(-1.0, 1.0);
        } else {
            out[i] = hpf[i].clamp(-1.0, 1.0);
        }
    }
    out
}

fn backup_sample_path(dir: &Path, file_name: &str) -> PathBuf {
    let stem = file_name.strip_suffix(".wav").unwrap_or(file_name);
    dir.join(format!("{stem}.orig.wav"))
}

fn write_wav_16k_atomic(dest: &Path, samples: &[f32]) -> Result<(), String> {
    let parent = dest
        .parent()
        .ok_or_else(|| "Invalid sample destination".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("Failed to create sound_samples dir: {e}"))?;
    let tmp = parent.join(format!(
        "{}.tmp",
        dest.file_name().and_then(|s| s.to_str()).unwrap_or("sample")
    ));
    let spec = WavSpec {
        channels: 1,
        sample_rate: TARGET_SAMPLE_RATE,
        bits_per_sample: 16,
        sample_format: SampleFormat::Int,
    };
    {
        let mut writer = WavWriter::create(&tmp, spec)
            .map_err(|e| format!("Failed to create WAV sample: {e}"))?;
        for &s in samples {
            let clamped = (s.clamp(-1.0, 1.0) * 32_767.0) as i16;
            writer
                .write_sample(clamped)
                .map_err(|e| format!("Failed to write WAV sample: {e}"))?;
        }
        writer
            .finalize()
            .map_err(|e| format!("Failed to finalize WAV sample: {e}"))?;
    }
    fs::rename(&tmp, dest)
        .or_else(|_| {
            let _ = fs::remove_file(dest);
            fs::rename(&tmp, dest)
        })
        .map_err(|e| format!("Failed to finalize WAV sample: {e}"))?;
    Ok(())
}

fn build_sample_edit_info(app_data_dir: &Path, file_name: &str, samples: &[f32]) -> SampleEditInfo {
    let dir = sound_samples_dir(app_data_dir);
    let has_backup = backup_sample_path(&dir, file_name).is_file();
    let duration_ms = ((samples.len() as u64) * 1000) / (TARGET_SAMPLE_RATE as u64);
    let peak_rms = compute_peak_rms(samples);
    let waveform = compute_waveform_peaks(samples, WAVEFORM_BARS);
    SampleEditInfo {
        file_name: file_name.to_string(),
        duration_ms,
        peak_rms,
        waveform,
        has_backup,
    }
}

fn ensure_sample_backup(dir: &Path, file_name: &str) -> Result<(), String> {
    let orig = backup_sample_path(dir, file_name);
    if !orig.is_file() {
        let current = dir.join(file_name);
        if current.is_file() {
            fs::copy(&current, &orig)
                .map_err(|e| format!("Failed to create original sample backup: {e}"))?;
        }
    }
    Ok(())
}

/// Saves manually recorded samples (up to 10 s) with automatic edge silence trimming
/// for crisp multi-template OnlineDTW matching, while preserving an untouched raw `.orig.wav`
/// backup so edits can always be reset.
pub fn save_raw_sound_sample_wav(
    app_data_dir: &Path,
    bind_id: &str,
    slot: usize,
    raw_samples: &[f32],
    ui_en: bool,
) -> Result<SampleEditInfo, String> {
    if raw_samples.len() < MIN_BURST_SAMPLES {
        return Err(if ui_en {
            "Recording is too short. Hold Record slightly longer and try again.".to_string()
        } else {
            "Запись слишком короткая. Подождите немного перед остановкой.".to_string()
        });
    }
    let capped = if raw_samples.len() > MAX_SAMPLE_SAMPLES {
        &raw_samples[..MAX_SAMPLE_SAMPLES]
    } else {
        raw_samples
    };

    let (auto_trimmed, _) = trim_silence(capped, TARGET_SAMPLE_RATE);
    let to_save: &[f32] = if auto_trimmed.len() >= MIN_BURST_SAMPLES {
        &auto_trimmed
    } else {
        capped
    };

    let dir = sound_samples_dir(app_data_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create sound_samples dir: {e}"))?;

    let safe_id = sanitize_bind_id(bind_id);
    let bounded_slot = slot.clamp(1, MAX_SAMPLES_PER_BIND);
    let file_name = format!("{safe_id}_{bounded_slot}.wav");
    let dest = dir.join(&file_name);
    let orig = backup_sample_path(&dir, &file_name);

    // Keep the untrimmed raw take as backup and store the auto-trimmed take as active template.
    write_wav_16k_atomic(&orig, capped)?;
    write_wav_16k_atomic(&dest, to_save)?;

    Ok(build_sample_edit_info(app_data_dir, &file_name, to_save))
}

pub fn get_sound_sample_edit_info(
    app_data_dir: &Path,
    file_name: &str,
) -> Result<SampleEditInfo, String> {
    let valid = validate_sample_file_name(file_name)?;
    let path = sound_samples_dir(app_data_dir).join(&valid);
    let samples = load_wav_samples_16k(&path)?;
    Ok(build_sample_edit_info(app_data_dir, &valid, &samples))
}

pub fn trim_sound_sample_file(
    app_data_dir: &Path,
    file_name: &str,
    start_ms: u64,
    end_ms: u64,
    ui_en: bool,
) -> Result<SampleEditInfo, String> {
    let valid = validate_sample_file_name(file_name)?;
    let dir = sound_samples_dir(app_data_dir);
    let path = dir.join(&valid);
    let samples = load_wav_samples_16k(&path)?;
    if samples.is_empty() {
        return Err("Sound sample is empty".to_string());
    }
    let start_idx = ((start_ms * TARGET_SAMPLE_RATE as u64) / 1000) as usize;
    let end_idx = ((end_ms * TARGET_SAMPLE_RATE as u64) / 1000) as usize;
    let s = start_idx.min(samples.len());
    let e = end_idx.min(samples.len());
    if e <= s || (e - s) < MIN_BURST_SAMPLES {
        return Err(if ui_en {
            "Selected range is too short (minimum 40 ms)".to_string()
        } else {
            "Выбранный отрезок слишком короткий (минимум 40 мс)".to_string()
        });
    }
    ensure_sample_backup(&dir, &valid)?;
    let sliced = samples[s..e].to_vec();
    write_wav_16k_atomic(&path, &sliced)?;
    Ok(build_sample_edit_info(app_data_dir, &valid, &sliced))
}

pub fn auto_trim_sound_sample_file(
    app_data_dir: &Path,
    file_name: &str,
    ui_en: bool,
) -> Result<SampleEditInfo, String> {
    let valid = validate_sample_file_name(file_name)?;
    let dir = sound_samples_dir(app_data_dir);
    let path = dir.join(&valid);
    let samples = load_wav_samples_16k(&path)?;
    let (trimmed, _) = trim_silence(&samples, TARGET_SAMPLE_RATE);
    if trimmed.len() < MIN_BURST_SAMPLES {
        return Err(if ui_en {
            "Could not detect clear sound above silence threshold".to_string()
        } else {
            "Не удалось найти звук громче порога тишины".to_string()
        });
    }
    ensure_sample_backup(&dir, &valid)?;
    write_wav_16k_atomic(&path, &trimmed)?;
    Ok(build_sample_edit_info(app_data_dir, &valid, &trimmed))
}

pub fn denoise_sound_sample_file(
    app_data_dir: &Path,
    file_name: &str,
) -> Result<SampleEditInfo, String> {
    let valid = validate_sample_file_name(file_name)?;
    let dir = sound_samples_dir(app_data_dir);
    let path = dir.join(&valid);
    let samples = load_wav_samples_16k(&path)?;
    ensure_sample_backup(&dir, &valid)?;
    let cleaned = denoise_samples(&samples, TARGET_SAMPLE_RATE);
    write_wav_16k_atomic(&path, &cleaned)?;
    Ok(build_sample_edit_info(app_data_dir, &valid, &cleaned))
}

pub fn reset_sound_sample_file(
    app_data_dir: &Path,
    file_name: &str,
    ui_en: bool,
) -> Result<SampleEditInfo, String> {
    let valid = validate_sample_file_name(file_name)?;
    let dir = sound_samples_dir(app_data_dir);
    let orig = backup_sample_path(&dir, &valid);
    let path = dir.join(&valid);
    if !orig.is_file() {
        return Err(if ui_en {
            "No original recording backup found".to_string()
        } else {
            "Исходная копия записи не найдена".to_string()
        });
    }
    fs::copy(&orig, &path).map_err(|e| format!("Failed to restore original sample: {e}"))?;
    let restored = load_wav_samples_16k(&path)?;
    Ok(build_sample_edit_info(app_data_dir, &valid, &restored))
}

pub fn load_wav_samples_16k(path: &Path) -> Result<Vec<f32>, String> {
    let mut reader = WavReader::open(path)
        .map_err(|e| format!("Failed to open WAV {}: {e}", path.display()))?;
    let spec = reader.spec();
    let samples: Vec<f32> = match spec.sample_format {
        SampleFormat::Int => {
            let max_val = (1i64 << (spec.bits_per_sample.saturating_sub(1))) as f32;
            reader
                .samples::<i32>()
                .filter_map(|s| s.ok().map(|v| (v as f32) / max_val))
                .collect()
        }
        SampleFormat::Float => reader.samples::<f32>().filter_map(|s| s.ok()).collect(),
    };
    if spec.channels > 1 {
        let ch = spec.channels as usize;
        Ok(samples
            .chunks_exact(ch)
            .map(|frame| frame.iter().sum::<f32>() / (ch as f32))
            .collect())
    } else {
        Ok(samples)
    }
}

/// Loads any PCM/float WAV file (mono/stereo, any sample rate such as 16/44.1/48 kHz)
/// and resamples it to 16 kHz mono `f32` for dry-run engine testing.
pub fn load_wav_file_resampled_16k(path: &Path) -> Result<Vec<f32>, String> {
    let reader = WavReader::open(path)
        .map_err(|e| format!("Failed to open WAV {}: {e}", path.display()))?;
    let sr = reader.spec().sample_rate;
    drop(reader);

    let mono = load_wav_samples_16k(path)?;
    if sr == TARGET_SAMPLE_RATE || mono.is_empty() {
        return Ok(mono);
    }
    let resampler = sherpa_onnx::LinearResampler::create(sr as i32, TARGET_SAMPLE_RATE as i32)
        .ok_or_else(|| format!("Failed to resample WAV from {sr} Hz to {TARGET_SAMPLE_RATE} Hz"))?;
    Ok(resampler.resample(&mono, true))
}

pub fn delete_sound_sample_file(app_data_dir: &Path, file_name: &str) -> Result<(), String> {
    let valid = validate_sample_file_name(file_name)?;
    let dir = sound_samples_dir(app_data_dir);
    let path = dir.join(&valid);
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("Failed to delete sample: {e}"))?;
    }
    let backup = backup_sample_path(&dir, &valid);
    if backup.exists() {
        let _ = fs::remove_file(&backup);
    }
    Ok(())
}

pub fn delete_all_samples_for_bind(app_data_dir: &Path, bind_id: &str) {
    let dir = sound_samples_dir(app_data_dir);
    let Ok(rd) = fs::read_dir(&dir) else {
        return;
    };
    let prefix = format!("{}_", sanitize_bind_id(bind_id));
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(&prefix) && name.to_ascii_lowercase().ends_with(".wav") {
            let _ = fs::remove_file(entry.path());
        }
    }
}

pub fn read_sound_sample_bytes(app_data_dir: &Path, file_name: &str) -> Result<Vec<u8>, String> {
    let valid = validate_sample_file_name(file_name)?;
    let path = sound_samples_dir(app_data_dir).join(valid);
    fs::read(&path).map_err(|e| format!("Failed to read WAV sample: {e}"))
}

// ============================================================================
// DSP Custom Sample Matcher
// ============================================================================

struct CompiledSoundTrigger {
    bind_id: String,
    folder_id: String,
    triggers_phase2: bool,
    phase_scope: PhaseScope,
    name: String,
    action_type: ActionType,
    launch_target: Option<String>,
    macro_steps: Option<Vec<MacroStep>>,
    key: String,
    cooldown_ms: Option<u64>,
    hold_duration_ms: Option<u64>,
    threshold: f32,
    all_templates_impulse: bool,
    stream_templates: Vec<StreamFeatureTemplate>,
    online_dtw: Vec<OnlineDtw>,
    gate: KeywordGate,
    last_dup_emit: Option<Instant>,
}

const SILENCE_RESET_FRAMES: u32 = 20; // 20 * 10 ms = 200 ms continuous silence resets DTW state

pub struct SoundTriggerEngine {
    triggers: Vec<CompiledSoundTrigger>,
    cooldowns: HashMap<String, Instant>,
    extractor: CausalFrameExtractor,
    silence_frames: u32,
    window_best_idx: Option<usize>,
    window_best_score: f32,
}

impl SoundTriggerEngine {
    pub fn new(app_data_dir: &Path, model_roots: &[PathBuf], binds: &[BindEntry]) -> Self {
        let mut eng = Self {
            triggers: Vec::new(),
            cooldowns: HashMap::new(),
            extractor: CausalFrameExtractor::new(),
            silence_frames: 0,
            window_best_idx: None,
            window_best_score: 0.0,
        };
        eng.reload(app_data_dir, model_roots, binds);
        eng
    }

    pub fn reload(&mut self, app_data_dir: &Path, _model_roots: &[PathBuf], binds: &[BindEntry]) {
        let dir = sound_samples_dir(app_data_dir);
        let mut compiled_dsp = Vec::new();
        let mut total_templates = 0usize;

        for bind in binds {
            if !bind.enabled || bind.trigger_type != TriggerType::Sound {
                continue;
            }
            let name = bind
                .phrases
                .first()
                .cloned()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "Sound".to_string());

            let mut stream_templates = Vec::new();
            let mut online_dtw = Vec::new();
            for fname in &bind.sound_samples {
                if let Ok(valid) = validate_sample_file_name(fname) {
                    let path = dir.join(valid);
                    if let Ok(samples) = load_wav_file_resampled_16k(&path) {
                        if let Some(tpl) = StreamFeatureTemplate::from_samples(&samples) {
                            online_dtw.push(OnlineDtw::new(tpl.frames.len()));
                            stream_templates.push(tpl);
                            total_templates += 1;
                        }
                    }
                }
            }
            if stream_templates.is_empty() {
                continue;
            }
            let threshold = bind
                .threshold
                .or(bind.sound_threshold)
                .unwrap_or(DEFAULT_SOUND_THRESHOLD)
                .clamp(MIN_SOUND_THRESHOLD, 0.98);
            let all_templates_impulse = stream_templates
                .iter()
                .all(|t| t.duration_ms <= IMPULSE_MAX_DURATION_MS);
            compiled_dsp.push(CompiledSoundTrigger {
                bind_id: bind.id.clone(),
                folder_id: bind
                    .folder_id
                    .clone()
                    .unwrap_or_else(|| DEFAULT_FOLDER_ID.to_string()),
                triggers_phase2: bind.triggers_phase2,
                phase_scope: bind.phase_scope,
                name,
                action_type: bind.action_type,
                launch_target: bind.launch_target.clone(),
                macro_steps: bind.macro_steps.clone(),
                key: bind.key.clone(),
                cooldown_ms: bind.cooldown_ms,
                hold_duration_ms: bind.hold_duration_ms,
                threshold,
                all_templates_impulse,
                stream_templates,
                online_dtw,
                gate: KeywordGate::new(threshold),
                last_dup_emit: None,
            });
        }

        self.window_best_idx = None;
        self.window_best_score = 0.0;
        self.triggers = compiled_dsp;
        eprintln!(
            "[VoiceBind][sound] Loaded {total_templates} DTW template(s) across {} active sound bind(s)",
            self.triggers.len()
        );
    }

    pub fn has_triggers(&self) -> bool {
        !self.triggers.is_empty()
    }

    pub fn trigger_count(&self) -> usize {
        self.triggers.iter().map(|t| t.stream_templates.len()).sum()
    }

    pub fn take_window_best(&mut self) -> (Option<String>, f32) {
        let idx = self.window_best_idx.take();
        let score = self.window_best_score;
        self.window_best_score = 0.0;
        let name = idx.and_then(|i| self.triggers.get(i).map(|t| t.name.clone()));
        (name, score)
    }

    pub fn reset_stream(&mut self) {
        self.extractor.reset();
        self.silence_frames = 0;
        self.window_best_idx = None;
        self.window_best_score = 0.0;
        for trig in &mut self.triggers {
            for dtw in &mut trig.online_dtw {
                dtw.reset();
            }
            trig.gate.reset();
        }
    }

    /// Processes raw (or optionally denoised) 16 kHz samples strictly causally in 10 ms hops:
    /// - Updates each bind's single-row `OnlineDtw` tracker (`O(M)` per frame, zero allocations).
    /// - Deduplicates each bind independently via its hysteresis `KeywordGate` (`high` / `low` x2).
    /// - NEVER clears the shared audio buffer or other binds' DTW states on match, so back-to-back
    ///   combos in one breath (e.g. «торнадо метеор бласт») trigger cleanly without silence pauses.
    pub fn process_streaming(
        &mut self,
        samples_16k: &[f32],
        all_binds_disabled: bool,
        enabled_folders: &HashSet<String>,
        phase2_active: &HashSet<String>,
        keep_base_folders: &HashSet<String>,
        threshold_overrides: &HashMap<String, f32>,
        allow_emit: bool,
        allow_long_emit: bool,
    ) -> Vec<SoundMatch> {
        let mut matches = Vec::new();
        if !self.has_triggers() || samples_16k.is_empty() {
            return matches;
        }
        let triggers = &mut self.triggers;
        let cooldowns = &mut self.cooldowns;
        let silence_frames = &mut self.silence_frames;
        let window_best_idx = &mut self.window_best_idx;
        let window_best_score = &mut self.window_best_score;

        let mut should_reset_extractor_delta = false;
        self.extractor.push_pcm(samples_16k, |feat, active, _rms| {
            let t0 = Instant::now();
            let now = t0;
            if !active {
                *silence_frames = silence_frames.saturating_add(1);
                let should_reset_dtw = *silence_frames == SILENCE_RESET_FRAMES;
                if should_reset_dtw {
                    should_reset_extractor_delta = true;
                }
                for trig in triggers.iter_mut() {
                    if should_reset_dtw {
                        for dtw in &mut trig.online_dtw {
                            dtw.reset();
                        }
                    }
                    // Feed 0.0 into KeywordGate during silence so locked gates re-arm cleanly
                    // after 2 silent frames while skipping all DTW computation.
                    trig.gate.update(0.0);
                }
                return;
            }
            *silence_frames = 0;

            for (idx, trig) in triggers.iter_mut().enumerate() {
                if trig.stream_templates.is_empty() {
                    continue;
                }
                if let Some(&t) = threshold_overrides.get(&trig.bind_id) {
                    if (t - trig.threshold).abs() > 1e-4 {
                        trig.threshold = t.clamp(MIN_SOUND_THRESHOLD, 0.98);
                        trig.gate.set_high(trig.threshold);
                    }
                }
                // Always advance OnlineDtw continuously (even if another bind just fired!)
                let mut max_sim = 0.0f32;
                let mut matched_dur = 0u64;
                for (tpl, dtw) in trig.stream_templates.iter().zip(trig.online_dtw.iter_mut()) {
                    let sim = dtw.step(feat, &tpl.frames);
                    if sim > max_sim {
                        max_sim = sim;
                        matched_dur = tpl.duration_ms;
                    }
                }
                if max_sim > *window_best_score {
                    *window_best_score = max_sim;
                    *window_best_idx = Some(idx);
                }

                // Short impulse triggers (<= 250 ms) may still fire while Silero VAD tracks speech
                // (`allow_long_emit == false`). Long word-like templates (> 250 ms) remain suppressed
                // so spoken commands never double-fire.
                let is_impulse_match = matched_dur > 0 && matched_dur <= IMPULSE_MAX_DURATION_MS;
                let mode_allows_gate =
                    allow_emit && (allow_long_emit || trig.all_templates_impulse || is_impulse_match);
                let in_scope = !all_binds_disabled
                    && mode_allows_gate
                    && enabled_folders.contains(&trig.folder_id)
                    && crate::stt::is_bind_in_phase_scope(
                        trig.phase_scope,
                        &trig.folder_id,
                        phase2_active,
                        keep_base_folders,
                    );

                // Do NOT feed 0.0 into gate while audio is active and temporarily suppressed
                // (e.g. SpeechFirst flicker) so locked gates cannot falsely re-arm mid-word.
                if !in_scope {
                    continue;
                }

                let was_armed = trig.gate.is_armed();
                let fired = trig.gate.update(max_sim);
                if !fired {
                    if !was_armed && max_sim >= trig.gate.high() {
                        let can_log_dup = trig
                            .last_dup_emit
                            .map_or(true, |prev| now.duration_since(prev) >= Duration::from_millis(250));
                        if can_log_dup {
                            trig.last_dup_emit = Some(now);
                            matches.push(SoundMatch {
                                bind_id: trig.bind_id.clone(),
                                folder_id: trig.folder_id.clone(),
                                triggers_phase2: false,
                                name: trig.name.clone(),
                                matched_label: "Online DTW".to_string(),
                                engine_label: "Sound Trigger (Online DTW)",
                                action_type: trig.action_type,
                                launch_target: trig.launch_target.clone(),
                                macro_steps: trig.macro_steps.clone(),
                                key: trig.key.clone(),
                                hold_duration_ms: trig.hold_duration_ms,
                                score: max_sim as f64,
                                latency_ms: t0.elapsed().as_millis() as u64,
                                utterance_ms: matched_dur,
                                status: "DUPLICATE",
                            });
                        }
                    }
                    continue;
                }

                // Preserve 5000 ms safety guard specifically for app/game launchers.
                if trig.action_type == ActionType::Launch {
                    if let Some(&until) = cooldowns.get(&trig.bind_id) {
                        if now < until {
                            matches.push(SoundMatch {
                                bind_id: trig.bind_id.clone(),
                                folder_id: trig.folder_id.clone(),
                                triggers_phase2: false,
                                name: trig.name.clone(),
                                matched_label: "Online DTW".to_string(),
                                engine_label: "Sound Trigger (Online DTW)",
                                action_type: trig.action_type,
                                launch_target: trig.launch_target.clone(),
                                macro_steps: trig.macro_steps.clone(),
                                key: trig.key.clone(),
                                hold_duration_ms: trig.hold_duration_ms,
                                score: max_sim as f64,
                                latency_ms: t0.elapsed().as_millis() as u64,
                                utterance_ms: matched_dur,
                                status: "DUPLICATE",
                            });
                            continue;
                        }
                    }
                    let cd_ms = trig.cooldown_ms.unwrap_or(0).max(MIN_LAUNCH_COOLDOWN_MS);
                    cooldowns.insert(trig.bind_id.clone(), now + Duration::from_millis(cd_ms));
                }

                let latency_ms = t0.elapsed().as_millis() as u64;
                matches.push(SoundMatch {
                    bind_id: trig.bind_id.clone(),
                    folder_id: trig.folder_id.clone(),
                    triggers_phase2: trig.triggers_phase2,
                    name: trig.name.clone(),
                    matched_label: "Online DTW".to_string(),
                    engine_label: "Sound Trigger (Online DTW)",
                    action_type: trig.action_type,
                    launch_target: trig.launch_target.clone(),
                    macro_steps: trig.macro_steps.clone(),
                    key: trig.key.clone(),
                    hold_duration_ms: trig.hold_duration_ms,
                    score: max_sim as f64,
                    latency_ms,
                    utterance_ms: matched_dur,
                    status: "ACCEPTED",
                });
            }
        });
        if should_reset_extractor_delta {
            self.extractor.reset_delta();
        }

        matches
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synth_pop(freq_hz: f32, decay: f32, len: usize, gain: f32) -> Vec<f32> {
        (0..len)
            .map(|i| {
                let t = i as f32 / SAMPLE_RATE;
                let env = (-decay * t).exp() * (1.0 - (-220.0 * t).exp());
                let pitch = freq_hz * (1.0 + 0.6 * (-40.0 * t).exp());
                gain * env * (2.0 * PI * pitch * t).sin()
            })
            .collect()
    }

    fn synth_clap(len: usize, seed_offset: u32, gain: f32) -> Vec<f32> {
        let mut x = 0x1234_5678u32.wrapping_add(seed_offset);
        (0..len)
            .map(|i| {
                let t = i as f32 / SAMPLE_RATE;
                // Deterministic LCG white noise shaped with sharp impulse burst
                x = x.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let n = ((x >> 8) as f32 / (1u32 << 24) as f32) * 2.0 - 1.0;
                let env = (-28.0 * t).exp();
                gain * env * n
            })
            .collect()
    }

    #[test]
    fn trim_silence_strips_edges_and_rejects_near_silence() {
        let mut audio = vec![0.0f32; 4000];
        audio.extend(synth_pop(600.0, 12.0, 3200, 0.5));
        audio.extend(vec![0.0f32; 4000]);

        let (trimmed, peak) = trim_silence(&audio, TARGET_SAMPLE_RATE);
        assert!(peak > 0.1);
        assert!(trimmed.len() < audio.len());
        assert!(trimmed.len() >= 2500);

        let (empty, _) = trim_silence(&vec![0.0005f32; 8000], TARGET_SAMPLE_RATE);
        assert!(empty.is_empty());
    }

    #[test]
    fn validate_sample_filename_blocks_path_traversal() {
        assert!(validate_sample_file_name("../secret.wav").is_err());
        assert!(validate_sample_file_name("sub/a.wav").is_err());
        assert!(validate_sample_file_name("a.mp3").is_err());
        assert!(validate_sample_file_name("bind-1_1.wav").is_ok());
    }

    #[test]
    fn denoise_and_waveform_work_cleanly_on_hum_and_signal() {
        // 50 Hz rumble hum + 600 Hz useful tone
        let len = 4800usize;
        let samples: Vec<f32> = (0..len)
            .map(|i| {
                let t = i as f32 / SAMPLE_RATE;
                let hum = 0.25 * (2.0 * PI * 50.0 * t).sin();
                let tone = if i > 1600 && i < 3200 {
                    0.4 * (2.0 * PI * 600.0 * t).sin()
                } else {
                    0.0
                };
                hum + tone
            })
            .collect();

        let denoised = denoise_samples(&samples, TARGET_SAMPLE_RATE);
        assert_eq!(denoised.len(), samples.len());
        let edge_rms_before = compute_peak_rms(&samples[..1000]);
        let edge_rms_after = compute_peak_rms(&denoised[..1000]);
        assert!(
            edge_rms_after < edge_rms_before * 0.4,
            "50 Hz hum should be strongly attenuated ({edge_rms_before:.3} -> {edge_rms_after:.3})"
        );

        let wf = compute_waveform_peaks(&denoised, WAVEFORM_BARS);
        assert_eq!(wf.len(), WAVEFORM_BARS);
        assert!(wf.iter().all(|&v| (0.0..=1.0).contains(&v)));
    }

    fn synth_chirp_word(f0: f32, f1: f32, f2: f32, len: usize, gain: f32) -> Vec<f32> {
        let mut phase = 0.0f32;
        (0..len)
            .map(|i| {
                let u = i as f32 / (len.max(1) as f32);
                let freq = if u < 0.5 {
                    let k = u * 2.0;
                    f0 + (f1 - f0) * k
                } else {
                    let k = (u - 0.5) * 2.0;
                    f1 + (f2 - f1) * k
                };
                phase += 2.0 * PI * freq / SAMPLE_RATE;
                let env = (PI * u).sin().powf(0.35);
                gain * env * (phase.sin() + 0.35 * (2.0 * phase).sin())
            })
            .collect()
    }

    #[test]
    fn keyword_gate_uses_two_threshold_hysteresis() {
        let mut gate = KeywordGate::new(0.80); // low = 0.66
        assert!(!gate.update(0.75));
        assert!(gate.update(0.82), "rising edge above high must fire");
        assert!(!gate.update(0.90), "stays locked while above high");
        assert!(!gate.update(0.70), "stays locked between low and high");
        assert!(!gate.update(0.60), "single frame below low does not unlock yet");
        assert!(!gate.update(0.70), "rising above low resets streak");
        assert!(!gate.update(0.55), "first frame below low");
        assert!(!gate.update(0.50), "second frame below low unlocks gate");
        assert!(gate.update(0.81), "fires again once unlocked and crossing high");
    }

    #[test]
    fn online_dtw_matches_three_word_combo_in_one_breath_without_silence() {
        // Synthetic 3-word combo ("торнадо метеор бласт") glued with ZERO silence gaps
        let w1_ref = synth_chirp_word(320.0, 960.0, 480.0, 5600, 0.75); // 350 ms
        let w2_ref = synth_chirp_word(1500.0, 620.0, 1300.0, 5600, 0.75); // 350 ms
        let w3_ref = synth_chirp_word(450.0, 1850.0, 720.0, 5600, 0.75); // 350 ms

        let t1 = StreamFeatureTemplate::from_samples(&w1_ref).unwrap();
        let t2 = StreamFeatureTemplate::from_samples(&w2_ref).unwrap();
        let t3 = StreamFeatureTemplate::from_samples(&w3_ref).unwrap();

        let make_trig = |id: &str, name: &str, key: &str, tpl: StreamFeatureTemplate| {
            let dtw = OnlineDtw::new(tpl.frames.len());
            CompiledSoundTrigger {
                bind_id: id.to_string(),
                folder_id: DEFAULT_FOLDER_ID.to_string(),
                triggers_phase2: false,
                phase_scope: PhaseScope::Both,
                name: name.to_string(),
                action_type: ActionType::Key,
                launch_target: None,
                macro_steps: None,
                key: key.to_string(),
                cooldown_ms: None,
                hold_duration_ms: None,
                threshold: 0.78,
                all_templates_impulse: tpl.duration_ms <= IMPULSE_MAX_DURATION_MS,
                stream_templates: vec![tpl],
                online_dtw: vec![dtw],
                gate: KeywordGate::new(0.78),
                last_dup_emit: None,
            }
        };

        let mut engine = SoundTriggerEngine {
            triggers: vec![
                make_trig("tornado", "Tornado", "q", t1),
                make_trig("meteor", "Meteor", "w", t2),
                make_trig("blast", "Blast", "r", t3),
            ],
            cooldowns: HashMap::new(),
            extractor: CausalFrameExtractor::new(),
            silence_frames: 0,
            window_best_idx: None,
            window_best_score: 0.0,
        };

        let enabled_folders: HashSet<String> = [DEFAULT_FOLDER_ID.to_string()].into_iter().collect();
        let no_phase2: HashSet<String> = HashSet::new();
        let no_keep_base: HashSet<String> = HashSet::new();

        // Feed leading noise + word1 (quieter, faster) + ZERO pause + word2 (louder, slower) + ZERO pause + word3
        let mut combo = vec![0.002f32; 1600];
        combo.extend(synth_chirp_word(325.0, 970.0, 485.0, 4960, 0.35));
        combo.extend(synth_chirp_word(1480.0, 610.0, 1280.0, 6240, 0.85));
        combo.extend(synth_chirp_word(455.0, 1820.0, 710.0, 5600, 0.50));
        combo.extend(vec![0.001f32; 1600]);

        let empty_overrides = HashMap::new();
        let mut fired: Vec<String> = Vec::new();
        for chunk in combo.chunks(160) {
            for hit in engine.process_streaming(
                chunk,
                false,
                &enabled_folders,
                &no_phase2,
                &no_keep_base,
                &empty_overrides,
                true,
                true,
            ) {
                if hit.status == "ACCEPTED" {
                    fired.push(hit.bind_id);
                }
            }
        }

        assert_eq!(
            fired,
            vec!["tornado", "meteor", "blast"],
            "Expected all 3 combo binds in order with zero pauses and no duplicates, got {fired:?}"
        );
    }

    #[test]
    fn online_dtw_handles_tempo_variation_and_pop_vs_clap() {
        let word_ref = synth_chirp_word(320.0, 950.0, 480.0, 6400, 0.7);
        let tpl = StreamFeatureTemplate::from_samples(&word_ref).unwrap();

        let eval_peak = |tpl: &StreamFeatureTemplate, pcm: &[f32]| -> f32 {
            let mut ext = CausalFrameExtractor::new();
            let mut dtw = OnlineDtw::new(tpl.frames.len());
            let mut peak = 0.0f32;
            ext.push_pcm(pcm, |feat, _, _| {
                let s = dtw.step(feat, &tpl.frames);
                if s > peak {
                    peak = s;
                }
            });
            peak
        };

        let fast = synth_chirp_word(320.0, 950.0, 480.0, 4480, 0.45);
        let slow = synth_chirp_word(320.0, 950.0, 480.0, 8960, 0.55);
        let diff = synth_clap(6400, 42, 0.65);

        let sim_fast = eval_peak(&tpl, &fast);
        let sim_slow = eval_peak(&tpl, &slow);
        let sim_diff = eval_peak(&tpl, &diff);

        let pop_ref = synth_pop(520.0, 14.0, 4800, 0.7);
        let pop_same = synth_pop(535.0, 15.0, 4500, 0.35);
        let pop_tpl = StreamFeatureTemplate::from_samples(&pop_ref).unwrap();
        let pop_sim = eval_peak(&pop_tpl, &pop_same);
        let pop_clap = eval_peak(&pop_tpl, &synth_clap(4800, 7, 0.6));

        println!(
            "OnlineDTW -> fast(1.43x): {sim_fast:.3}, slow(0.71x): {sim_slow:.3}, clap: {sim_diff:.3}, pop_same: {pop_sim:.3}, pop_vs_clap: {pop_clap:.3}"
        );
        assert!(sim_fast >= 0.78, "fast tempo should match >= 0.78, got {sim_fast:.3}");
        assert!(sim_slow >= 0.78, "slow tempo should match >= 0.78, got {sim_slow:.3}");
        assert!(sim_diff < 0.60, "distinct clap should stay < 0.60, got {sim_diff:.3}");
        assert!(pop_sim >= 0.78, "quiet similar pop should match >= 0.78, got {pop_sim:.3}");
        assert!(pop_clap < 0.60, "pop vs clap should stay < 0.60, got {pop_clap:.3}");
    }

    #[test]
    fn online_dtw_self_test_scores_above_090() {
        for (label, pcm) in [
            ("pop", synth_pop(520.0, 14.0, 4800, 0.5)),
            ("chirp_word", synth_chirp_word(320.0, 950.0, 480.0, 6400, 0.5)),
        ] {
            let tpl = StreamFeatureTemplate::from_samples(&pcm).expect("template must extract");
            let dtw = OnlineDtw::new(tpl.frames.len());
            let mut engine = SoundTriggerEngine {
                triggers: vec![CompiledSoundTrigger {
                    bind_id: "self".to_string(),
                    folder_id: DEFAULT_FOLDER_ID.to_string(),
                    triggers_phase2: false,
                    phase_scope: PhaseScope::Both,
                    name: label.to_string(),
                    action_type: ActionType::Key,
                    launch_target: None,
                    macro_steps: None,
                    key: "q".to_string(),
                    cooldown_ms: None,
                    hold_duration_ms: None,
                    threshold: 0.90,
                    all_templates_impulse: tpl.duration_ms <= IMPULSE_MAX_DURATION_MS,
                    stream_templates: vec![tpl],
                    online_dtw: vec![dtw],
                    gate: KeywordGate::new(0.90),
                    last_dup_emit: None,
                }],
                cooldowns: HashMap::new(),
                extractor: CausalFrameExtractor::new(),
                silence_frames: 0,
                window_best_idx: None,
                window_best_score: 0.0,
            };

            let enabled_folders: HashSet<String> =
                [DEFAULT_FOLDER_ID.to_string()].into_iter().collect();
            let no_phase2: HashSet<String> = HashSet::new();
            let no_keep_base: HashSet<String> = HashSet::new();
            let overrides = HashMap::new();

            let mut stream = vec![0.0f32; 4800]; // 300 ms leading silence
            stream.extend_from_slice(&pcm);
            stream.extend(vec![0.0f32; 4800]); // 300 ms trailing silence

            let mut best = 0.0f32;
            let mut accepted = false;
            for chunk in stream.chunks(160) {
                for hit in engine.process_streaming(
                    chunk,
                    false,
                    &enabled_folders,
                    &no_phase2,
                    &no_keep_base,
                    &overrides,
                    true,
                    true,
                ) {
                    if (hit.score as f32) > best {
                        best = hit.score as f32;
                    }
                    if hit.status == "ACCEPTED" {
                        accepted = true;
                    }
                }
            }
            let (_, diag_best) = engine.take_window_best();
            let peak = best.max(diag_best);
            assert!(
                peak > 0.90 && accepted,
                "Self-test for {label} must score > 0.90 and fire ACCEPTED, got peak={peak:.3}, accepted={accepted}"
            );
        }
    }

    #[test]
    fn online_dtw_rejects_single_frame_repeat_and_bad_duration() {
        let word_ref = synth_chirp_word(320.0, 950.0, 480.0, 6400, 0.7);
        let tpl = StreamFeatureTemplate::from_samples(&word_ref).expect("template must extract");
        assert!(tpl.frames.len() >= 20, "expected multi-frame chirp template");

        // 1. Feeding 100 identical copies of one frame must NOT stretch across the whole template.
        let mut dtw = OnlineDtw::new(tpl.frames.len());
        let repeated_frame = tpl.frames[0];
        let mut max_repeat_score = 0.0f32;
        for _ in 0..100 {
            let s = dtw.step(&repeated_frame, &tpl.frames);
            if s > max_repeat_score {
                max_repeat_score = s;
            }
        }
        assert!(
            max_repeat_score < 0.50,
            "100x single-frame repeat must stay < 0.50, got {max_repeat_score:.3}"
        );

        // 2. Extremely compressed input (< 0.50 * m frames) must be rejected by duration ratio.
        dtw.reset();
        let stride = 4usize; // ~0.25x duration
        let mut compressed_max = 0.0f32;
        for f in tpl.frames.iter().step_by(stride) {
            let s = dtw.step(f, &tpl.frames);
            if s > compressed_max {
                compressed_max = s;
            }
        }
        assert_eq!(
            compressed_max, 0.0,
            "0.25x compressed template must be rejected by duration-ratio guard, got {compressed_max:.3}"
        );
    }

    #[test]
    fn speech_first_allows_impulse_during_speech_but_blocks_long_word() {
        let clap_pcm = synth_pop(600.0, 26.0, 1800, 0.6); // short impulse <= 250 ms
        let word_pcm = synth_chirp_word(320.0, 950.0, 480.0, 6400, 0.6); // > 250 ms
        let clap_tpl = StreamFeatureTemplate::from_samples(&clap_pcm).unwrap();
        let word_tpl = StreamFeatureTemplate::from_samples(&word_pcm).unwrap();
        assert!(clap_tpl.duration_ms <= IMPULSE_MAX_DURATION_MS);
        assert!(word_tpl.duration_ms > IMPULSE_MAX_DURATION_MS);

        let make_eng = |id: &str, pcm_tpl: StreamFeatureTemplate| SoundTriggerEngine {
            triggers: vec![CompiledSoundTrigger {
                bind_id: id.to_string(),
                folder_id: DEFAULT_FOLDER_ID.to_string(),
                triggers_phase2: false,
                phase_scope: PhaseScope::Both,
                name: id.to_string(),
                action_type: ActionType::Key,
                launch_target: None,
                macro_steps: None,
                key: "f".to_string(),
                cooldown_ms: None,
                hold_duration_ms: None,
                threshold: 0.78,
                all_templates_impulse: pcm_tpl.duration_ms <= IMPULSE_MAX_DURATION_MS,
                online_dtw: vec![OnlineDtw::new(pcm_tpl.frames.len())],
                stream_templates: vec![pcm_tpl],
                gate: KeywordGate::new(0.78),
                last_dup_emit: None,
            }],
            cooldowns: HashMap::new(),
            extractor: CausalFrameExtractor::new(),
            silence_frames: 0,
            window_best_idx: None,
            window_best_score: 0.0,
        };

        let enabled: HashSet<String> = [DEFAULT_FOLDER_ID.to_string()].into_iter().collect();
        let p2 = HashSet::new();
        let kb = HashSet::new();
        let ov = HashMap::new();

        // While speech_busy (`allow_emit = true`, `allow_long_emit = false`):
        // - Short impulse MUST fire.
        let mut clap_eng = make_eng("clap", clap_tpl);
        let mut clap_hits = 0usize;
        let mut stream = clap_pcm.clone();
        stream.extend(vec![0.0f32; 3200]);
        for chunk in stream.chunks(160) {
            clap_hits += clap_eng
                .process_streaming(chunk, false, &enabled, &p2, &kb, &ov, true, false)
                .into_iter()
                .filter(|h| h.status == "ACCEPTED")
                .count();
        }
        assert_eq!(clap_hits, 1, "Short impulse must fire during speech_busy");

        // - Long word template MUST stay suppressed while speech_busy.
        let mut word_eng = make_eng("word", word_tpl);
        let mut word_hits = 0usize;
        let mut wstream = word_pcm.clone();
        wstream.extend(vec![0.0f32; 3200]);
        for chunk in wstream.chunks(160) {
            word_hits += word_eng
                .process_streaming(chunk, false, &enabled, &p2, &kb, &ov, true, false)
                .into_iter()
                .filter(|h| h.status == "ACCEPTED")
                .count();
        }
        assert_eq!(word_hits, 0, "Long word template must be suppressed during speech_busy");
    }
}
