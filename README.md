# VoiceBind

Быстрое десктопное приложение для Windows (**Tauri v2 + Rust + React + TypeScript + Tailwind CSS**), которое в реальном времени с минимальной задержкой (~100–150 мс) распознаёт короткие голосовые команды на русском и английском языках и мгновенно эмулирует нажатия привязанных клавиш в играх и программах.

## Основные возможности

- **Три переключаемых без перезапуска STT-движка:**
  1. **Sherpa Local (офлайн, минимальная задержка)** — потоковые квантованные `int8` модели Zipformer-transducer для `RU` и `EN`, срабатывание по частичному результату (`Streaming Partial`) + мгновенный `reset(&stream)`, `modified_beam_search` и **Hotwords Boost** (автоматическое усиление активных забинженных фраз).
  2. **Deepgram Live (облачный WebSocket, 0% CPU)** — передача сырого PCM 16 kHz только выше порога Noise Gate, мгновенный триггер биндов по `interim_results`.
  3. **Groq / OpenAI Whisper API (облачный HTTP, 0% CPU)** — встроенный VAD/Noise Gate определяет конец команды (~250–350 мс тишины), кодирует WAV в памяти и отправляет POST на настраиваемый Base URL (`https://api.groq.com/openai/v1/audio/transcriptions`, модель `whisper-large-v3-turbo`).
- **Надёжная эмуляция клавиш для игр:**
  - Выделенный поток `KeyExecutor` (`enigo` + Windows `SendInput` с hardware scan-кодами `KEYEVENTF_SCANCODE`), независимый от текущей раскладки клавиатуры (RU/EN).
  - Настраиваемое удержание `KeyDown -> пауза (15–100 мс) -> KeyUp`, поддержка одиночных клавиш (`space`, `r`, `f1`, `1`–`9`, `a`–`z`) и комбинаций (`ctrl+c`, `alt+tab`, `shift+1`).
- **Оптимизация фона (0% нагрузки на GPU):**
  - Сворачивание в системный трей (`Открыть`, `Слушать / Пауза`, `Выход`).
  - Атомарный флаг `ui_visible` в Rust полностью останавливает отправку событий `voice_level`, `speech_partial` и `key_triggered` в WebView, когда окно скрыто или не в фокусе.
  - Автоматическая пауза CSS-анимаций при потере фокуса и режим **«Упрощённое стекло (экономия GPU)»**, отключающий `backdrop-filter`.
- **Постоянное хранение:** все бинды и настройки сохраняются в `binds.json` в каталоге данных приложения (`%APPDATA%\com.voicebind.app\binds.json`).

---

## Быстрый старт

### 1. Требования
- **Windows 10 / 11 (x64)**
- **Node.js 20+** и `npm`
- **Rust (MSVC toolchain)** + Visual Studio Build Tools (компонент «Разработка классических приложений на C++»)
- WebView2 Runtime (предустановлен в Windows 10/11)

### 2. Установка зависимостей и загрузка моделей Sherpa-ONNX
Откройте PowerShell в корне проекта `d:\voicebind`:

```powershell
# 1. Установка фронтенд-зависимостей
npm install

# 2. Скачивание и распаковка int8 моделей RU и EN в src-tauri\models\ru и src-tauri\models\en
powershell -ExecutionPolicy Bypass -File .\download_models.ps1
```

Скрипт `download_models.ps1` загрузит:
- `RU` (`src-tauri/models/ru`): `sherpa-onnx-streaming-zipformer-small-ru-vosk-int8-2025-08-16`
- `EN` (`src-tauri/models/en`): `sherpa-onnx-streaming-zipformer-en-2023-06-26` (с автоматическим удалением дублирующих fp32-файлов, если есть `.int8.onnx`).

### 3. Запуск в режиме разработки

```powershell
npm run tauri dev
```

### 4. Сборка релизного `.exe` / установщика

```powershell
npm run tauri build
```

> При запуске собранного `.exe` вне репозитория положите папку `models` (`models/ru` и `models/en`) рядом с исполняемым файлом `voicebind.exe`.

---

## Архитектура `src-tauri/src`

- `config.rs` — структуры `AppConfig`, `AppSettings`, `BindEntry`, чтение/атомарная запись `binds.json`.
- `audio.rs` — захват аудиопотока через `cpal` с минимальным буфером, даунмикс в моно, ресемплинг в `16 kHz` через `LinearResampler`, нарезка чанков ~64 мс и расчёт RMS.
- `keys.rs` — выделенный поток эмуляции клавиш на базе `enigo` с таблицей hardware scan-кодов и настраиваемым удержанием.
- `stt.rs` — трейт `SttEngine`, реализация `LocalSherpaEngine` (Zipformer `modified_beam_search`, токенизация hotwords по `tokens.txt`, partial-триггеры + `reset`), `BindMatcher` (`strsim` + индивидуальный кулдаун) и главный нативный аудио/STT-поток.
- `cloud.rs` — реализации `DeepgramEngine` (WebSocket Live) и `GroqOpenAiEngine` (VAD + WAV в памяти + HTTP POST), а также проверка подключения.
- `tray.rs` — системный трей Tauri v2 (`Открыть`, `Слушать / Пауза`, `Выход`).
- `lib.rs` — состояние приложения, Tauri-команды, управление `ui_visible` и сворачиванием в трей.
