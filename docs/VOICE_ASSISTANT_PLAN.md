# Voice Assistant: task, agreed plan and decisions

Status: **Phase 1 + Phase 2 Hands-Free Mode (`"stop"` barge-in) + Piper Local Neural TTS implemented on branch `voice-assistant`** (last updated 2026-12-15).
Update the status and the "Progress" list below as work happens.

## The task (as given by the user)

Add a voice assistant to the tutor so a student can **ask a question by speaking instead of typing**:

1. Speech to text (STT): convert the spoken question to text. Whisper is already in the project, so use it.
2. Pass that text to the model, which works out the answer (the normal lecture-grounded answer).
3. Text to speech (TTS): read the answer aloud.

Note agreed during planning: **Whisper only does speech to text, it cannot speak.** TTS needs a separate engine.

## Decisions (user's answers)

| # | Question | Decision |
|---|---|---|
| 1 | TTS engine | **Phase 1:** Browser `speechSynthesis` first (`TTS_PROVIDER=browser`). **Phase 2 (active):** Local neural **Piper TTS** (`TTS_PROVIDER=piper`, `PIPER_VOICE=en_US-lessac-medium`) via `POST /voice/speak` with sentence-by-sentence prefetching and automatic fallback to browser TTS. |
| 2 | After speaking | **Send the transcribed question automatically.** The user has further ideas about this for later. |
| 3 | Recording style | **Phase 1:** Click to start, click to stop. **Phase 2 (active):** Single 🎤 button starts hands-free mode with automatic silence detection (~1.4s pause); clicking ■ exits hands-free mode and releases the mic. |
| 4 | Where | **Only the chat ("Ask your materials") panel on the Study page.** |
| 5 | Hands-free mode (auto listen + `"stop"` barge-in) | **Phase 1:** Postponed ("Not now"). **Phase 2:** Implemented and verified (see Phase 2 decision table below). |
| 6 | Constraints | None for now. The user will add any later. |

## Phase 2 Decisions: Hands-Free Conversation & `"stop"` Barge-In (2026-12-15)

| # | Aspect | Options Presented | User's Selection |
|---|---|---|---|
| 1 | **`"stop"` keyword detection while TTS is speaking** | **Option A:** Browser `webkitSpeechRecognition` for `"stop"` + Whisper for questions (fast ~0.3s, Chrome/Edge online only)<br>**Option B:** 100% local `faster-whisper` short-clip check (~1.5s, offline & works in all browsers)<br>**Option C:** Hybrid (Option A in Chrome/Edge with Option B fallback) | **Option B for now** — 100% local `faster-whisper` short-clip check because it works consistently regardless of which browser is used (with speaker-echo filtering against the tutor's own spoken answer). |
| 2 | **UI control to start/stop Hands-Free** | Separate "Hands-free" toggle button alongside the manual 🎤 button **vs.** using the single existing 🎤 / ■ button itself | **Use the single existing `🎤` / `■` button.** Clicking `🎤` starts hands-free mode (app auto-detects end of speech via silence and continues the conversation loop); clicking `■` at any stage exits hands-free mode completely and stops listening to the microphone (`track.stop()`). |
| 3 | **How to exit Hands-Free Mode** | Voice exit phrase (e.g. `"exit hands free"` / `"stop listening"`) + UI button **vs.** UI `■` Stop button only (while voice `"stop"` only interrupts current TTS and keeps listening for the next prompt) | **UI `■` Stop button exits hands-free mode** (covered by Decision #2). Saying `"stop"` by voice interrupts TTS playback and stays in hands-free mode listening for the next prompt. |
| 4 | **Silence pause threshold (auto end-of-speech)** | Tunable pause length (~1.3–1.5s) vs. custom duration | **Agent's recommended default (~1.4 seconds of silence** via adaptive Web Audio `AnalyserNode` VAD, verified working smoothly in the live app). |

## Phase 2 Decisions: Local Neural TTS Engine — Piper (2026-12-15)

| # | Aspect | Options Presented | User's Selection |
|---|---|---|---|
| 1 | **Engine & venv install** | Install `piper-tts` in `backend/.venv` + cache ~63 MB ONNX voice model in `backend/data/voices/` (<100 MB RAM, ~0.24s/sentence on CPU) vs. heavier models (Kokoro/Coqui) | **Approved `piper-tts`** inside `backend/.venv` with local cached voice model in `backend/data/voices/`. |
| 2 | **Default voice** | `en_US-lessac-medium` (clear neutral narrator/tutor), `en_US-amy-medium`, or `en_US-ryan-medium` | **Delegated to agent (`en_US-lessac-medium` selected)**, configurable via `PIPER_VOICE` in `.env`. |
| 3 | **Where to switch TTS provider** | Keep purely in `.env` (`TTS_PROVIDER=piper` / `browser`) vs. adding a UI selector | **Keep in `.env` only (no UI selector)** for simplicity (`TTS_PROVIDER=piper` default, switchable to `browser`). |
| 4 | **Playback latency strategy** | Full-answer synthesis vs. sentence-by-sentence lookahead prefetching | **Sentence-by-sentence prefetching** so Sentence 1 begins speaking in ~0.25s while Sentence 2 synthesizes in the background with zero gap. |

## Agreed pipeline

```
Mic button (browser MediaRecorder records audio, webm/opus)
  -> POST /voice/transcribe  (multipart audio)
  -> faster-whisper on the backend (model loaded once and cached)
  -> transcript text returned, shown in chat as the user's message
  -> existing POST /ask flow (retrieval + Qwen, history, citations, fallback, verify all unchanged)
  -> answer + timestamp chips shown as usual
  -> browser speechSynthesis reads the answer aloud (cleaned for speech)
```

Key idea: after transcription the text goes through the **existing `/ask` flow**, so nothing about answering changes.

## What to build

### Backend
- New package `backend/app/voice/`
  - `stt.py`: load `faster_whisper.WhisperModel` once (CPU, int8) and cache it; transcribe an uploaded clip. faster-whisper decodes webm/opus itself through PyAV, so ffmpeg is not needed for this step. Return text (plus language and duration).
  - `tts.py`: TTS provider switch (`browser` now; `piper` later) and `speech_text(answer)` that removes `[1]`-style citation markers and the "not covered in this lecture" prefix.
- `backend/app/main.py`
  - `POST /voice/transcribe` -> `{ "text": ..., "language": ..., "duration": ... }`; clear 400 errors for empty audio or nothing heard.
  - (`POST /voice/speak` only when a backend TTS such as Piper is added later.)
  - Add a `voice` section to `/health` (STT model, TTS provider) so the UI knows what is available.
- `backend/app/config.py` and `.env` / `.env.example`, new settings:
  - `VOICE_STT_MODEL` (default `base`; `tiny` is faster)
  - `VOICE_LANGUAGE=en`
  - `TTS_PROVIDER=browser`
- Tests in `backend/tests/test_voice.py` with a fake Whisper model (like the other offline tests).

### Frontend
- `frontend/src/api.js`: `transcribe(blob)`.
- `frontend/src/components/AskPanel.jsx`:
  - Mic button next to **Ask**: click to record, click to stop; states "Listening..." and "Transcribing...".
  - Transcript is sent automatically through the existing `send()`.
  - "Read answers aloud" toggle, replay button per answer, stop speaking button (browser `speechSynthesis`).
  - Clear messages for mic permission denied, no microphone, nothing heard.
- Styles in `frontend/src/styles.css`.

### Docs
- Short "Voice assistant" section in `README.md`.

## Later (explicitly postponed)
- User's own ideas about what happens after speaking (instead of auto-send).

## Environment notes (this dev machine)
- Windows 11, 8 GB RAM, no GPU. Python 3.11 is run as `python` (not `py`).
- `backend/.env` uses the low-end settings: `qwen3.5:2b`, `LLM_NUM_CTX=4096`, `WHISPER_MODEL=base`, `FALLBACK_PROVIDER=gemini,groq`.
- Run tests from inside `backend/`: `.venv\Scripts\python.exe -m pytest -q tests`.
  Two tests fail only because of the low-end `.env` (`test_health_reports_fallback`, `test_ollama_payload_and_thinking_removed`); all other tests pass.
- Start the app with `python start.py` from the project root.

## Progress
- [x] Backend STT module + endpoint
- [x] Settings + health
- [x] Backend tests
- [x] Frontend mic button + auto-send (Phase 1)
- [x] Frontend read-aloud (browser TTS)
- [x] README section
- [x] Phase 2: Hands-free conversation (Web Audio VAD silence detection + continuous loop + full mic shutdown on ■)
- [x] Phase 2: `"stop"` keyword barge-in during TTS playback (browser-agnostic local `faster-whisper` short-clip check + echo guard)
- [x] End-to-end check on the real app (verified working by user on 2026-12-15: auto-send on silence, `"stop"` barge-in during TTS, continuous listening, and clean mic stop on `■`)
- [x] Phase 2: Local neural TTS with `piper-tts` (`TTS_PROVIDER=piper`, `PIPER_VOICE=en_US-lessac-medium`, `POST /voice/speak`, startup warmup, sentence-by-sentence frontend prefetch + fallback)
