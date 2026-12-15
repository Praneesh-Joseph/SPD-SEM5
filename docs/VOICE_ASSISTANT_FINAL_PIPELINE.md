# Voice Assistant: FINAL APPROVED PIPELINE (phase 1)

Status: **Phase 1 implemented on branch `voice-assistant` and merged with subject & document materials support (2026-12-15).**
Phase 2 extensions or other new features will be started by the user in a new chat when they ask. Do not start before that.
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

## Phase 2: extensions (ONLY after phase 1 works end to end)
These are postponed on purpose. Do not build them as part of phase 1.
1. **Another TTS engine** besides the browser's (e.g. Piper, local and natural sounding), selected through `TTS_PROVIDER`; would add `POST /voice/speak` (text in, WAV out) and an extra voice model download.
2. **Hands-free mode**: after the answer is read aloud, automatically listen again.
3. **Decision 2 revisited (what happens after speaking)**: phase 1 auto-sends the transcript. The user has other ideas (for example review or edit before sending) and will explain them later.
