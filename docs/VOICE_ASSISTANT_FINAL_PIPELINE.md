# Voice Assistant: FINAL APPROVED PIPELINE (Phase 1 + Phase 2 Hands-Free)

Status: **Phase 1 + Phase 2 Hands-Free Mode (`"stop"` barge-in) + Piper Local Neural TTS implemented on branch `voice-assistant` (2026-12-15).**
Rollback tags on `voice-assistant`:
- `voice-assistant-piper`: Phase 1 + merged Subjects/Documents + Phase 2 Hands-Free + Piper Local Neural TTS (`TTS_PROVIDER=piper`).
- `voice-assistant-handsfree` (`39b5a61`): Verified working Phase 1 + merged Subjects/Documents + Phase 2 Hands-Free & `"stop"` barge-in (browser TTS).
- `voice-assistant-merged` (`1f9b8f4`): Phase 1 voice + merged Subjects/Documents (before Phase 2 hands-free).
- `voice-assistant-before-merge` (`ad34a23`): Phase 1 voice before the teammate merge.
- `baseline-working` (`main`): Original untouched baseline.
Background, decisions and progress checklist: `docs/VOICE_ASSISTANT_PLAN.md`.

## Phase 1 pipeline (build this first, finish it completely)

```
Click mic (start)  -> browser MediaRecorder records audio (webm/opus)
Click mic (stop)   -> POST /voice/transcribe (multipart audio)
                   -> faster-whisper on backend (model loaded once, CPU, int8)
                   -> transcript text returned
                   -> text shown in chat as the user's message
                   -> sent AUTOMATICALLY to the existing POST /ask flow
                   -> answer + timestamp chips shown as usual
                   -> browser speechSynthesis reads the answer aloud
```

### Backend
- New `backend/app/voice/stt.py`: cached Whisper model, transcribe a clip (PyAV decodes webm, ffmpeg not needed here).
- New `backend/app/voice/tts.py`: `TTS_PROVIDER` switch (`browser` now) and `speech_text()` that strips `[1]` citation markers and the "not covered in this lecture" prefix.
- `backend/app/main.py`: `POST /voice/transcribe`; clear errors for empty audio / nothing heard; `voice` section in `/health`.
- Settings (`config.py`, `.env`, `.env.example`): `VOICE_STT_MODEL=base`, `VOICE_LANGUAGE=en`, `TTS_PROVIDER=browser`.
- `backend/tests/test_voice.py` with a fake Whisper model.

### Frontend (only the "Ask the lecture" chat on the Study page)
- `api.js`: `transcribe(blob)`.
- `AskPanel.jsx`: mic button (click to start, click to stop; "Listening..." / "Transcribing..."), auto-send, "Read answers aloud" toggle, replay button per answer, stop button, clear errors (permission denied, no mic, nothing heard).
- `styles.css`: styles for the above.

### Docs
- "Voice assistant" section in `README.md`.

### Order of work
1. Backend STT + tests  2. Frontend mic + auto-send  3. Read-aloud  4. README  5. Real test in the app (speak and listen)

## Phase 2: extensions
1. **Hands-free mode + `"stop"` barge-in (IMPLEMENTED)**:
   - Clicking `🎤` starts continuous hands-free mode (`frontend/src/handsfree.js` + `AskPanel.jsx`); Web Audio `AnalyserNode` adaptive VAD detects speech start (`hearing`) and ~1.4s end-of-speech silence, automatically transcribing via `POST /voice/transcribe` and submitting to `POST /ask`.
   - While `speechSynthesis` reads the answer aloud (`frontend/src/speech.js` with GC/watchdog protection), `watchForStop` monitors short speech bursts via local `faster-whisper` (browser-agnostic Option B). If `isStopCommand` matches `"stop"` (while ignoring speaker echo from the tutor's own answer), TTS stops immediately and hands-free listens for the next prompt.
   - Clicking `■` at any stage exits hands-free mode, cancels TTS/in-flight requests, closes `AudioContext`, and stops all `MediaStream` tracks so the microphone is completely off.
2. **Local Neural TTS Engine — Piper (IMPLEMENTED)**:
   - Installed `piper-tts` inside `backend/.venv`, configured via `TTS_PROVIDER=piper` and `PIPER_VOICE=en_US-lessac-medium` in `backend/.env` (switchable back to `TTS_PROVIDER=browser` anytime).
   - Voice `.onnx` + `.onnx.json` cached in `backend/data/voices/`, pre-warmed in a background thread on startup (`~0.16s` warm synthesis per sentence on CPU), exposed via `POST /voice/speak` (`audio/wav`) and reported in `/health`.
   - `frontend/src/speech.js` splits answers into sentences and prefetches the next sentence while the current WAV plays (with instant cancellation on `"stop"` barge-in / `■` exit, and automatic fallback to browser `speechSynthesis`).
3. **Decision 2 revisited (POSTPONED — what happens after speaking)**: currently auto-sends the transcript. The user has other ideas (for example review or edit before sending) and will explain them later.
