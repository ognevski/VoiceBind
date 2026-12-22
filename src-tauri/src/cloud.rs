use crate::config::{AppSettings, BindEntry, Language, SttMode};
use crate::stt::{normalize_text, SttEngine, SttTranscript};
use crossbeam_channel::{bounded, Receiver, Sender};
use futures_util::{SinkExt, StreamExt};
use hound::{SampleFormat, WavSpec, WavWriter};
use reqwest::multipart::{Form, Part};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::io::Cursor;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tokio::runtime::Runtime;
use tokio::sync::{mpsc, Notify};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::{Bytes, Message, Utf8Bytes};

static TOKIO_RT: OnceLock<Runtime> = OnceLock::new();

fn runtime() -> &'static Runtime {
    TOKIO_RT.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .thread_name("voicebind-cloud")
            .build()
            .expect("Failed to create Tokio runtime for cloud STT")
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub message: String,
}

// ============================================================================
// Deepgram Live WebSocket Engine (0% CPU)
// ============================================================================

enum DeepgramCmd {
    Audio(Vec<u8>),
    Shutdown,
}

enum DeepgramEvt {
    Transcript { text: String, is_final: bool },
    Error(String),
}

#[derive(Deserialize)]
struct DeepgramResponse {
    channel: Option<DeepgramChannel>,
    is_final: Option<bool>,
}

#[derive(Deserialize)]
struct DeepgramChannel {
    alternatives: Vec<DeepgramAlternative>,
}

#[derive(Deserialize)]
struct DeepgramAlternative {
    transcript: String,
}

pub const CLOUD_RESPONSE_TTL_MS: u64 = 1_500;

#[inline]
pub fn is_cloud_response_expired(elapsed_ms: u64, ttl_ms: u64) -> bool {
    elapsed_ms > ttl_ms
}

const CLOUD_PRE_ROLL_SAMPLES: usize = 16_000 * 160 / 1000; // 160 ms
const DEEPGRAM_HANGOVER_SAMPLES: usize = 16_000 * 260 / 1000; // 260 ms
const GROQ_MIN_SPEECH_SAMPLES: usize = 16_000 * 128 / 1000; // 128 ms

pub struct DeepgramEngine {
    cmd_tx: mpsc::Sender<DeepgramCmd>,
    evt_rx: Receiver<DeepgramEvt>,
    shutdown: Arc<AtomicBool>,
    shutdown_notify: Arc<Notify>,
    ptt_generation: Arc<AtomicU64>,
    active_gen: u64,
    pre_roll: VecDeque<f32>,
    hangover_samples: usize,
    last_audio_sent: Option<Instant>,
    last_raw_text: String,
    last_emitted_text: String,
    consumed_prefix_words: usize,
}

impl DeepgramEngine {
    pub fn new(settings: &AppSettings, ptt_generation: Arc<AtomicU64>) -> Result<Self, String> {
        let ui_en = settings.ui_language.as_deref() == Some("en");
        let api_key = settings.deepgram_api_key.trim().to_string();
        if api_key.is_empty() {
            return Err(if ui_en {
                "Enter Deepgram API Key in Settings".to_string()
            } else {
                "Укажите Deepgram API Key в настройках".to_string()
            });
        }

        let url = build_deepgram_url(settings.language, &settings.deepgram_model);
        let (cmd_tx, mut cmd_rx) = mpsc::channel::<DeepgramCmd>(64);
        let (evt_tx, evt_rx) = bounded::<DeepgramEvt>(64);
        let shutdown = Arc::new(AtomicBool::new(false));
        let shutdown_notify = Arc::new(Notify::new());
        let shutdown_task = Arc::clone(&shutdown);
        let notify_task = Arc::clone(&shutdown_notify);

        runtime().spawn(async move {
            'reconnect: loop {
                if shutdown_task.load(Ordering::Acquire) {
                    return;
                }
                let mut req = match url.clone().into_client_request() {
                    Ok(r) => r,
                    Err(e) => {
                        let _ = evt_tx.try_send(DeepgramEvt::Error(if ui_en {
                            format!("Invalid Deepgram URL: {e}")
                        } else {
                            format!("Некорректный URL Deepgram: {e}")
                        }));
                        return;
                    }
                };
                let auth_val = match HeaderValue::from_str(&format!("Token {api_key}")) {
                    Ok(v) => v,
                    Err(e) => {
                        let _ = evt_tx.try_send(DeepgramEvt::Error(if ui_en {
                            format!("Invalid Deepgram API Key: {e}")
                        } else {
                            format!("Некорректный Deepgram API Key: {e}")
                        }));
                        return;
                    }
                };
                req.headers_mut().insert("Authorization", auth_val);

                let ws_stream = match connect_async(req).await {
                    Ok((ws, _)) => ws,
                    Err(e) => {
                        if let tokio_tungstenite::tungstenite::Error::Http(resp) = &e {
                            let code = resp.status().as_u16();
                            if code == 401 || code == 403 {
                                let _ = evt_tx.try_send(DeepgramEvt::Error(if ui_en {
                                    format!("Invalid Deepgram API Key (HTTP {code})")
                                } else {
                                    format!("Неверный Deepgram API Key (HTTP {code})")
                                }));
                                return;
                            }
                        }
                        let _ = evt_tx.try_send(DeepgramEvt::Error(if ui_en {
                            format!("Deepgram WebSocket connection failed: {e}")
                        } else {
                            format!("Ошибка подключения к Deepgram WebSocket: {e}")
                        }));
                        tokio::select! {
                            _ = notify_task.notified() => return,
                            _ = tokio::time::sleep(Duration::from_secs(2)) => {}
                        }
                        if shutdown_task.load(Ordering::Acquire) {
                            return;
                        }
                        loop {
                            match cmd_rx.try_recv() {
                                Ok(DeepgramCmd::Shutdown)
                                | Err(mpsc::error::TryRecvError::Disconnected) => return,
                                Ok(DeepgramCmd::Audio(_)) => {}
                                Err(mpsc::error::TryRecvError::Empty) => break,
                            }
                        }
                        continue 'reconnect;
                    }
                };

                let (mut sink, mut stream) = ws_stream.split();
                let mut keepalive = tokio::time::interval(Duration::from_secs(6));
                keepalive.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

                loop {
                    tokio::select! {
                        cmd = cmd_rx.recv() => {
                            match cmd {
                                Some(DeepgramCmd::Audio(bytes)) => {
                                    if sink.send(Message::Binary(Bytes::from(bytes))).await.is_err() {
                                        break;
                                    }
                                }
                                Some(DeepgramCmd::Shutdown) | None => {
                                    let _ = sink
                                        .send(Message::Text(Utf8Bytes::from("{\"type\":\"CloseStream\"}")))
                                        .await;
                                    let _ = sink.close().await;
                                    return;
                                }
                            }
                        }
                        _ = keepalive.tick() => {
                            if sink
                                .send(Message::Text(Utf8Bytes::from("{\"type\":\"KeepAlive\"}")))
                                .await
                                .is_err()
                            {
                                break;
                            }
                        }
                        msg = stream.next() => {
                            match msg {
                                Some(Ok(Message::Text(txt))) => {
                                    if let Ok(parsed) = serde_json::from_str::<DeepgramResponse>(&txt) {
                                        if let Some(ch) = parsed.channel {
                                            if let Some(alt) = ch.alternatives.first() {
                                                let text = alt.transcript.trim().to_string();
                                                let is_final = parsed.is_final.unwrap_or(false);
                                                if !text.is_empty() || is_final {
                                                    let _ = evt_tx.try_send(DeepgramEvt::Transcript {
                                                        text,
                                                        is_final,
                                                    });
                                                }
                                            }
                                        }
                                    }
                                }
                                Some(Ok(Message::Close(_))) | None => {
                                    break;
                                }
                                Some(Err(e)) => {
                                    let _ = evt_tx.try_send(DeepgramEvt::Error(format!(
                                        "Ошибка Deepgram потока: {e}"
                                    )));
                                    break;
                                }
                                _ => {}
                            }
                        }
                    }
                }

                if shutdown_task.load(Ordering::Acquire) {
                    return;
                }
                tokio::select! {
                    _ = notify_task.notified() => return,
                    _ = tokio::time::sleep(Duration::from_millis(500)) => {}
                }
                if shutdown_task.load(Ordering::Acquire) {
                    return;
                }
            }
        });

        let active_gen = ptt_generation.load(Ordering::Acquire);
        Ok(Self {
            cmd_tx,
            evt_rx,
            shutdown,
            shutdown_notify,
            ptt_generation,
            active_gen,
            pre_roll: VecDeque::with_capacity(CLOUD_PRE_ROLL_SAMPLES),
            hangover_samples: 0,
            last_audio_sent: None,
            last_raw_text: String::new(),
            last_emitted_text: String::new(),
            consumed_prefix_words: 0,
        })
    }
}

impl Drop for DeepgramEngine {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Release);
        self.shutdown_notify.notify_waiters();
        let _ = self.cmd_tx.try_send(DeepgramCmd::Shutdown);
    }
}

impl SttEngine for DeepgramEngine {
    fn name(&self) -> &'static str {
        "Deepgram Live"
    }

    fn process_chunk(
        &mut self,
        samples_16k: &[f32],
        above_gate: bool,
        captured_at: Instant,
    ) -> Result<Vec<SttTranscript>, String> {
        if !samples_16k.is_empty() {
            if above_gate {
                if !self.pre_roll.is_empty() {
                    let pre = self.pre_roll.make_contiguous();
                    let _ = self.cmd_tx.try_send(DeepgramCmd::Audio(f32_to_pcm16_le(pre)));
                    self.pre_roll.clear();
                }
                self.hangover_samples = DEEPGRAM_HANGOVER_SAMPLES;
                self.last_audio_sent = Some(captured_at);
                let _ = self
                    .cmd_tx
                    .try_send(DeepgramCmd::Audio(f32_to_pcm16_le(samples_16k)));
            } else if self.hangover_samples > 0 {
                self.hangover_samples = self.hangover_samples.saturating_sub(samples_16k.len());
                self.last_audio_sent = Some(captured_at);
                let _ = self
                    .cmd_tx
                    .try_send(DeepgramCmd::Audio(f32_to_pcm16_le(samples_16k)));
            } else {
                let overflow = (self.pre_roll.len() + samples_16k.len())
                    .saturating_sub(CLOUD_PRE_ROLL_SAMPLES);
                for _ in 0..overflow {
                    self.pre_roll.pop_front();
                }
                self.pre_roll.extend(samples_16k.iter().copied());
            }
        }

        let cur_gen = self.ptt_generation.load(Ordering::Acquire);
        if cur_gen != self.active_gen {
            self.active_gen = cur_gen;
            self.pre_roll.clear();
            self.hangover_samples = 0;
            self.last_audio_sent = None;
            self.consumed_prefix_words = 0;
            self.last_raw_text.clear();
            self.last_emitted_text.clear();
            while self.evt_rx.try_recv().is_ok() {}
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        while let Ok(evt) = self.evt_rx.try_recv() {
            match evt {
                DeepgramEvt::Error(err) => return Err(err),
                DeepgramEvt::Transcript { text, is_final } => {
                    let latency_ms = self
                        .last_audio_sent
                        .map(|t| t.elapsed().as_millis() as u64)
                        .unwrap_or(0);
                    if self.hangover_samples == 0
                        && is_cloud_response_expired(latency_ms, CLOUD_RESPONSE_TTL_MS)
                    {
                        eprintln!(
                            "[VoiceBind][cloud] Dropped expired Deepgram transcript ({latency_ms} ms > {CLOUD_RESPONSE_TTL_MS} ms TTL)"
                        );
                        if is_final {
                            self.consumed_prefix_words = 0;
                            self.last_raw_text.clear();
                            self.last_emitted_text.clear();
                        }
                        continue;
                    }

                    let norm_words: Vec<String> = normalize_text(&text)
                        .split_whitespace()
                        .map(str::to_string)
                        .collect();

                    let consumed_before = self.consumed_prefix_words;
                    let emitted_text = if consumed_before > 0 {
                        if norm_words.len() > consumed_before {
                            norm_words[consumed_before..].join(" ")
                        } else {
                            String::new()
                        }
                    } else {
                        text.clone()
                    };

                    let should_emit = !emitted_text.is_empty()
                        && (emitted_text != self.last_emitted_text || is_final);

                    if should_emit {
                        self.last_emitted_text = emitted_text.clone();
                        out.push(SttTranscript {
                            text: emitted_text,
                            is_final,
                            latency_ms,
                            utterance_ms: None,
                            should_reset_on_match: true,
                            span: None,
                            ptt_gen: Some(self.active_gen),
                            sent_at: self.last_audio_sent,
                            wait_ms: None,
                            infer_ms: None,
                            disable_global_guard: false,
                        });
                    }

                    if is_final {
                        self.consumed_prefix_words = 0;
                        self.last_raw_text.clear();
                        self.last_emitted_text.clear();
                    } else {
                        self.last_raw_text = text;
                    }
                }
            }
        }

        Ok(out)
    }

    fn reset_stream(&mut self) {
        let wc = normalize_text(&self.last_raw_text).split_whitespace().count();
        if wc > self.consumed_prefix_words {
            self.consumed_prefix_words = wc;
        }
        self.last_emitted_text.clear();
        self.pre_roll.clear();
        self.hangover_samples = 0;
        let next_gen = self.ptt_generation.load(Ordering::Acquire);
        if next_gen != self.active_gen {
            self.active_gen = next_gen;
            self.last_audio_sent = None;
            self.consumed_prefix_words = 0;
            self.last_raw_text.clear();
            while self.evt_rx.try_recv().is_ok() {}
        }
    }

    fn flush_utterance(&mut self, session_gen: u64) -> Result<Vec<SttTranscript>, String> {
        let had_speech = self.hangover_samples > 0 || !self.last_raw_text.is_empty();
        self.pre_roll.clear();
        self.hangover_samples = 0;
        if !had_speech {
            self.consumed_prefix_words = 0;
            self.last_raw_text.clear();
            self.last_emitted_text.clear();
            self.last_audio_sent = None;
            return Ok(Vec::new());
        }
        // Keep `active_gen = session_gen` and drain any queued transcript without clearing `evt_rx`
        // so late replies for this released PTT session can still execute within TTL.
        self.active_gen = session_gen;
        self.process_chunk(&[], false, Instant::now())
    }

    fn update_config(&mut self, _settings: &AppSettings, _binds: &[BindEntry]) -> Result<(), String> {
        Ok(())
    }
}

fn build_deepgram_url(lang: Language, model: &str) -> String {
    let mut url = format!(
        "wss://api.deepgram.com/v1/listen?encoding=linear16&sample_rate=16000&interim_results=true&language={}",
        lang.as_str()
    );
    let m = model.trim();
    if !m.is_empty() {
        url.push_str("&model=");
        url.push_str(m);
    }
    url
}

// ============================================================================
// Groq / OpenAI Whisper HTTP API Engine (0% CPU)
// ============================================================================

#[derive(Deserialize)]
struct OpenAiTranscriptionResp {
    text: String,
}

enum GroqEvt {
    Transcript {
        transcript: SttTranscript,
        sent_at: Instant,
        generation: u64,
    },
    Error(String),
}

pub struct GroqOpenAiEngine {
    client: reqwest::Client,
    api_key: String,
    base_url: String,
    model: String,
    language: Language,
    ui_en: bool,
    vad_silence_ms: u64,
    ptt_generation: Arc<AtomicU64>,
    local_reset_gen: u64,
    pre_roll: VecDeque<f32>,
    speech_buf: Vec<f32>,
    in_speech: bool,
    silence_samples: usize,
    evt_tx: Sender<GroqEvt>,
    evt_rx: Receiver<GroqEvt>,
}

impl GroqOpenAiEngine {
    pub fn new(settings: &AppSettings, ptt_generation: Arc<AtomicU64>) -> Result<Self, String> {
        let ui_en = settings.ui_language.as_deref() == Some("en");
        let api_key = settings.groq_api_key.trim().to_string();
        if api_key.is_empty() {
            return Err(if ui_en {
                "Enter Groq / OpenAI API Key in Settings".to_string()
            } else {
                "Укажите Groq / OpenAI API Key в настройках".to_string()
            });
        }
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(12))
            .build()
            .map_err(|e| {
                if ui_en {
                    format!("Failed to create HTTP client: {e}")
                } else {
                    format!("Ошибка создания HTTP клиента: {e}")
                }
            })?;

        let (evt_tx, evt_rx) = bounded::<GroqEvt>(32);

        let local_reset_gen = ptt_generation.load(Ordering::Acquire);
        Ok(Self {
            client,
            api_key,
            base_url: settings.groq_base_url.trim().to_string(),
            model: settings.groq_model.trim().to_string(),
            language: settings.language,
            ui_en,
            vad_silence_ms: settings.groq_vad_silence_ms,
            ptt_generation,
            local_reset_gen,
            pre_roll: VecDeque::with_capacity(CLOUD_PRE_ROLL_SAMPLES),
            speech_buf: Vec::with_capacity(16_000 * 3),
            in_speech: false,
            silence_samples: 0,
            evt_tx,
            evt_rx,
        })
    }

    fn flush_utterance(&mut self) {
        // Require at least ~128 ms of speech to avoid tiny mic-click uploads
        if self.speech_buf.len() < GROQ_MIN_SPEECH_SAMPLES {
            self.speech_buf.clear();
            self.in_speech = false;
            self.silence_samples = 0;
            return;
        }

        let samples = std::mem::take(&mut self.speech_buf);
        self.in_speech = false;
        self.silence_samples = 0;

        let utterance_ms = (samples.len() as u64 * 1000) / 16_000;
        let wav_bytes = match encode_wav_in_memory(&samples, 16_000) {
            Ok(w) => w,
            Err(e) => {
                let _ = self.evt_tx.try_send(GroqEvt::Error(e));
                return;
            }
        };

        let client = self.client.clone();
        let url = self.base_url.clone();
        let api_key = self.api_key.clone();
        let model = self.model.clone();
        let lang = self.language.as_str().to_string();
        let ui_en = self.ui_en;
        let evt_tx = self.evt_tx.clone();
        let ptt_generation = Arc::clone(&self.ptt_generation);
        let req_gen = self.local_reset_gen;
        let started = Instant::now();

        runtime().spawn(async move {
            let file_part = match Part::bytes(wav_bytes)
                .file_name("command.wav")
                .mime_str("audio/wav")
            {
                Ok(p) => p,
                Err(e) => {
                    let _ = evt_tx.try_send(GroqEvt::Error(format!("Multipart error: {e}")));
                    return;
                }
            };

            let form = Form::new()
                .part("file", file_part)
                .text("model", model)
                .text("language", lang)
                .text("response_format", "json");

            let resp = client
                .post(&url)
                .bearer_auth(&api_key)
                .multipart(form)
                .send()
                .await;

            match resp {
                Ok(r) => {
                    let status = r.status();
                    if !status.is_success() {
                        let body = r.text().await.unwrap_or_default();
                        let _ = evt_tx.try_send(GroqEvt::Error(format!(
                            "HTTP {}: {}",
                            status.as_u16(),
                            truncate_str(&body, 180)
                        )));
                        return;
                    }
                    match r.json::<OpenAiTranscriptionResp>().await {
                        Ok(parsed) => {
                            let elapsed_ms = started.elapsed().as_millis() as u64;
                            let cur_gen = ptt_generation.load(Ordering::Acquire);
                            if cur_gen != req_gen {
                                eprintln!(
                                    "[VoiceBind][cloud] Dropped stale Groq response (generation {req_gen} != {cur_gen}, {elapsed_ms} ms)"
                                );
                                return;
                            }
                            if is_cloud_response_expired(elapsed_ms, CLOUD_RESPONSE_TTL_MS) {
                                eprintln!(
                                    "[VoiceBind][cloud] Dropped expired Groq response ({elapsed_ms} ms > {CLOUD_RESPONSE_TTL_MS} ms TTL)"
                                );
                                return;
                            }
                            let trimmed = parsed.text.trim().to_string();
                            let _ = evt_tx.try_send(GroqEvt::Transcript {
                                transcript: SttTranscript {
                                    text: trimmed,
                                    is_final: true,
                                    latency_ms: elapsed_ms,
                                    utterance_ms: Some(utterance_ms),
                                    should_reset_on_match: false,
                                    span: None,
                                    ptt_gen: Some(req_gen),
                                    sent_at: Some(started),
                                    wait_ms: None,
                                    infer_ms: Some(elapsed_ms),
                                    disable_global_guard: false,
                                },
                                sent_at: started,
                                generation: req_gen,
                            });
                        }
                        Err(e) => {
                            let _ = evt_tx.try_send(GroqEvt::Error(if ui_en {
                                format!("Failed to parse STT API response: {e}")
                            } else {
                                format!("Ошибка разбора ответа STT API: {e}")
                            }));
                        }
                    }
                }
                Err(e) => {
                    let _ = evt_tx.try_send(GroqEvt::Error(if ui_en {
                        format!("STT API request failed: {e}")
                    } else {
                        format!("Ошибка запроса STT API: {e}")
                    }));
                }
            }
        });
    }
}

impl SttEngine for GroqOpenAiEngine {
    fn name(&self) -> &'static str {
        "Groq API"
    }

    fn process_chunk(
        &mut self,
        samples_16k: &[f32],
        above_gate: bool,
        _captured_at: Instant,
    ) -> Result<Vec<SttTranscript>, String> {
        if !samples_16k.is_empty() {
            let needed_silence_samples = ((self.vad_silence_ms * 16_000) / 1000).max(160) as usize;

            if above_gate {
                if !self.in_speech {
                    if !self.pre_roll.is_empty() {
                        self.speech_buf.extend_from_slice(self.pre_roll.make_contiguous());
                        self.pre_roll.clear();
                    }
                    self.in_speech = true;
                }
                self.silence_samples = 0;
                self.speech_buf.extend_from_slice(samples_16k);
                if self.speech_buf.len() >= 16_000 * 5 {
                    self.flush_utterance();
                }
            } else if self.in_speech {
                self.silence_samples = self.silence_samples.saturating_add(samples_16k.len());
                self.speech_buf.extend_from_slice(samples_16k);
                if self.silence_samples >= needed_silence_samples {
                    self.flush_utterance();
                }
            } else {
                let overflow = (self.pre_roll.len() + samples_16k.len())
                    .saturating_sub(CLOUD_PRE_ROLL_SAMPLES);
                for _ in 0..overflow {
                    self.pre_roll.pop_front();
                }
                self.pre_roll.extend(samples_16k.iter().copied());
            }
        }

        let cur_gen = self.ptt_generation.load(Ordering::Acquire);
        if cur_gen != self.local_reset_gen {
            self.local_reset_gen = cur_gen;
            self.speech_buf.clear();
            self.pre_roll.clear();
            self.in_speech = false;
            self.silence_samples = 0;
        }
        let mut out = Vec::new();
        while let Ok(evt) = self.evt_rx.try_recv() {
            match evt {
                GroqEvt::Transcript {
                    transcript,
                    sent_at,
                    generation,
                } => {
                    let elapsed_ms = sent_at.elapsed().as_millis() as u64;
                    if generation != cur_gen {
                        eprintln!(
                            "[VoiceBind][cloud] Dropped stale Groq transcript at drain (gen {generation} != {cur_gen}, {elapsed_ms} ms)"
                        );
                        continue;
                    }
                    if is_cloud_response_expired(elapsed_ms, CLOUD_RESPONSE_TTL_MS) {
                        eprintln!(
                            "[VoiceBind][cloud] Dropped expired Groq transcript at drain ({elapsed_ms} ms > {CLOUD_RESPONSE_TTL_MS} ms TTL)"
                        );
                        continue;
                    }
                    out.push(transcript);
                }
                GroqEvt::Error(err) => return Err(err),
            }
        }
        Ok(out)
    }

    fn reset_stream(&mut self) {
        self.speech_buf.clear();
        self.pre_roll.clear();
        self.in_speech = false;
        self.silence_samples = 0;
        self.local_reset_gen = self.ptt_generation.load(Ordering::Acquire);
        while self.evt_rx.try_recv().is_ok() {}
    }

    fn flush_utterance(&mut self, session_gen: u64) -> Result<Vec<SttTranscript>, String> {
        let has_speech = self.in_speech && self.speech_buf.len() >= GROQ_MIN_SPEECH_SAMPLES;
        self.pre_roll.clear();
        if !has_speech {
            self.speech_buf.clear();
            self.in_speech = false;
            self.silence_samples = 0;
            return Ok(Vec::new());
        }
        // Tag the outgoing request with the released session's generation, then clear capture
        // buffers immediately so nothing leaks into the next PTT press.
        self.local_reset_gen = session_gen;
        self.flush_utterance();
        Ok(Vec::new())
    }

    fn update_config(&mut self, settings: &AppSettings, _binds: &[BindEntry]) -> Result<(), String> {
        self.vad_silence_ms = settings.groq_vad_silence_ms;
        self.language = settings.language;
        self.ui_en = settings.ui_language.as_deref() == Some("en");
        Ok(())
    }
}

// ============================================================================
// Connection Check Command
// ============================================================================

pub async fn test_cloud_connection_impl(
    mode: SttMode,
    api_key: String,
    base_url: String,
    model: String,
    language: Language,
    ui_en: bool,
) -> Result<CloudTestResult, String> {
    let key = api_key.trim().to_string();
    if key.is_empty() {
        return Ok(CloudTestResult {
            ok: false,
            latency_ms: 0,
            message: if ui_en {
                "API Key is empty".to_string()
            } else {
                "API Key не заполнен".to_string()
            },
        });
    }

    match mode {
        SttMode::Local => Ok(CloudTestResult {
            ok: true,
            latency_ms: 0,
            message: if ui_en {
                "Local mode selected".to_string()
            } else {
                "Выбран локальный режим".to_string()
            },
        }),
        SttMode::Deepgram => {
            let url = build_deepgram_url(language, &model);
            let started = Instant::now();
            let mut req = url.into_client_request().map_err(|e| {
                if ui_en {
                    format!("Invalid Deepgram URL: {e}")
                } else {
                    format!("Некорректный URL Deepgram: {e}")
                }
            })?;
            let auth = HeaderValue::from_str(&format!("Token {key}")).map_err(|e| {
                if ui_en {
                    format!("Invalid key format: {e}")
                } else {
                    format!("Некорректный формат ключа: {e}")
                }
            })?;
            req.headers_mut().insert("Authorization", auth);

            let res = tokio::time::timeout(Duration::from_secs(8), connect_async(req)).await;
            let latency_ms = started.elapsed().as_millis() as u64;
            match res {
                Ok(Ok((mut ws, _))) => {
                    let _ = ws
                        .send(Message::Text(Utf8Bytes::from("{\"type\":\"CloseStream\"}")))
                        .await;
                    let _ = ws.close(None).await;
                    Ok(CloudTestResult {
                        ok: true,
                        latency_ms,
                        message: if ui_en {
                            format!("Connected to Deepgram Live ({latency_ms} ms)")
                        } else {
                            format!("Подключение к Deepgram Live успешно ({latency_ms} мс)")
                        },
                    })
                }
                Ok(Err(e)) => Ok(CloudTestResult {
                    ok: false,
                    latency_ms,
                    message: if ui_en {
                        format!("Deepgram error: {e}")
                    } else {
                        format!("Ошибка Deepgram: {e}")
                    },
                }),
                Err(_) => Ok(CloudTestResult {
                    ok: false,
                    latency_ms,
                    message: if ui_en {
                        "Deepgram connection timed out (8s)".to_string()
                    } else {
                        "Таймаут подключения к Deepgram (8 сек)".to_string()
                    },
                }),
            }
        }
        SttMode::Groq => {
            let started = Instant::now();
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(10))
                .build()
                .map_err(|e| format!("HTTP client error: {e}"))?;

            let trimmed_url = base_url.trim().trim_end_matches('/').to_string();
            let models_url = if let Some(prefix) = trimmed_url.strip_suffix("/audio/transcriptions") {
                format!("{prefix}/models")
            } else {
                trimmed_url.clone()
            };

            let resp = client.get(&models_url).bearer_auth(&key).send().await;
            let latency_ms = started.elapsed().as_millis() as u64;
            match resp {
                Ok(r) if r.status().is_success() => Ok(CloudTestResult {
                    ok: true,
                    latency_ms,
                    message: if ui_en {
                        format!("Connection successful ({latency_ms} ms)")
                    } else {
                        format!("Подключение успешно ({latency_ms} мс)")
                    },
                }),
                Ok(r) if r.status().as_u16() == 401 || r.status().as_u16() == 403 => {
                    Ok(CloudTestResult {
                        ok: false,
                        latency_ms,
                        message: if ui_en {
                            format!("Invalid API Key (HTTP {})", r.status().as_u16())
                        } else {
                            format!("Неверный API Key (HTTP {})", r.status().as_u16())
                        },
                    })
                }
                Ok(_) => {
                    let silent = vec![0.0f32; 3200];
                    let wav = encode_wav_in_memory(&silent, 16_000)?;
                    let part = Part::bytes(wav)
                        .file_name("ping.wav")
                        .mime_str("audio/wav")
                        .map_err(|e| e.to_string())?;
                    let form = Form::new()
                        .part("file", part)
                        .text("model", model.trim().to_string())
                        .text("language", language.as_str().to_string());
                    let post_res = client
                        .post(&trimmed_url)
                        .bearer_auth(&key)
                        .multipart(form)
                        .send()
                        .await;
                    let total_ms = started.elapsed().as_millis() as u64;
                    match post_res {
                        Ok(pr) if pr.status().is_success() => Ok(CloudTestResult {
                            ok: true,
                            latency_ms: total_ms,
                            message: if ui_en {
                                format!("STT API is responding ({total_ms} ms)")
                            } else {
                                format!("STT API отвечает ({total_ms} мс)")
                            },
                        }),
                        Ok(pr) => {
                            let code = pr.status().as_u16();
                            let txt = pr.text().await.unwrap_or_default();
                            Ok(CloudTestResult {
                                ok: false,
                                latency_ms: total_ms,
                                message: format!("HTTP {code}: {}", truncate_str(&txt, 140)),
                            })
                        }
                        Err(e) => Ok(CloudTestResult {
                            ok: false,
                            latency_ms: total_ms,
                            message: if ui_en {
                                format!("Network error: {e}")
                            } else {
                                format!("Ошибка сети: {e}")
                            },
                        }),
                    }
                }
                Err(e) => Ok(CloudTestResult {
                    ok: false,
                    latency_ms,
                    message: if ui_en {
                        format!("Connection failed: {e}")
                    } else {
                        format!("Ошибка подключения: {e}")
                    },
                }),
            }
        }
    }
}

pub fn f32_to_pcm16_le(samples: &[f32]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(samples.len() * 2);
    for &s in samples {
        let clamped = s.clamp(-1.0, 1.0);
        let sample_i16 = (clamped * 32767.0) as i16;
        bytes.extend_from_slice(&sample_i16.to_le_bytes());
    }
    bytes
}

pub fn encode_wav_in_memory(samples: &[f32], sample_rate: u32) -> Result<Vec<u8>, String> {
    let spec = WavSpec {
        channels: 1,
        sample_rate,
        bits_per_sample: 16,
        sample_format: SampleFormat::Int,
    };
    let mut buf = Vec::with_capacity(samples.len() * 2 + 44);
    {
        let cursor = Cursor::new(&mut buf);
        let mut writer = WavWriter::new(cursor, spec)
            .map_err(|e| format!("Failed to create WAV encoder: {e}"))?;
        for &s in samples {
            let sample_i16 = (s.clamp(-1.0, 1.0) * 32767.0) as i16;
            writer
                .write_sample(sample_i16)
                .map_err(|e| format!("Failed to write WAV sample: {e}"))?;
        }
        writer
            .finalize()
            .map_err(|e| format!("Failed to finalize WAV buffer: {e}"))?;
    }
    Ok(buf)
}

fn truncate_str(s: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i >= max_chars {
            out.push_str("...");
            break;
        }
        out.push(ch);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_encoding_and_reqwest_client_work() {
        let samples = vec![0.0f32, 0.5, -0.5, 1.0, -1.0];
        let wav = encode_wav_in_memory(&samples, 16_000).expect("wav encode");
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(wav.len(), 44 + samples.len() * 2);

        let pcm = f32_to_pcm16_le(&samples);
        assert_eq!(pcm.len(), samples.len() * 2);

        let client = reqwest::Client::builder().build();
        assert!(client.is_ok());
    }

    #[test]
    fn cloud_response_ttl_expires_strictly_after_threshold() {
        assert!(!is_cloud_response_expired(0, CLOUD_RESPONSE_TTL_MS));
        assert!(!is_cloud_response_expired(CLOUD_RESPONSE_TTL_MS, CLOUD_RESPONSE_TTL_MS));
        assert!(is_cloud_response_expired(CLOUD_RESPONSE_TTL_MS + 1, CLOUD_RESPONSE_TTL_MS));
        assert!(is_cloud_response_expired(4_200, 1_500));
    }
}
