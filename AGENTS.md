# Notes for the AI assistant

## Project & Git State
- **Active repo**: This folder (`AI-Tutor-main1`) is the active working repository. (Sibling folder `../AI-TUTOR-main` is a read-only reference snapshot of a teammate's updates that were merged here on 2026-12-15.)
- **Branches & tags**:
  - `main` and tag `baseline-working`: Untouched baseline install before the voice assistant.
  - `voice-assistant` (**current active branch**): Contains Voice Assistant Phase 1 + merged Subjects & Document Materials features + Phase 2 Hands-Free Conversation + Piper Local Neural TTS + Video Chapter Check-In Quizzes.
  - Tag `video-chapter-checkin`: All of the above + Video Chapter Check-In Quizzes (`git reset --hard video-chapter-checkin`).
  - Tag `voice-assistant-piper` (`6db2c98`): Phase 1 + merged Subjects/Documents + Phase 2 Hands-Free + Piper Local Neural TTS (`git reset --hard voice-assistant-piper`).
  - Tag `voice-assistant-handsfree` (`39b5a61`): Verified working Phase 1 + merged Subjects/Documents + Phase 2 Hands-Free & `"stop"` barge-in (`git reset --hard voice-assistant-handsfree`).
  - Tag `voice-assistant-merged` (`1f9b8f4`): Phase 1 voice assistant + merged Subjects/Documents right before Phase 2 hands-free (`git reset --hard voice-assistant-merged`).
  - Tag `voice-assistant-before-merge` (`ad34a23`): Exact working `voice-assistant` commit right before the teammate merge, kept for one-command rollback (`git reset --hard voice-assistant-before-merge`).

## Recorded User Decisions (Summary)
- **Phase 1 Voice Assistant**: Use existing backend `faster-whisper` (CPU, int8) for STT; browser native `speechSynthesis` first for TTS (with `TTS_PROVIDER=browser` config switch for future engines like Piper); auto-send transcribed question; Study page chat panel only (`AskPanel.jsx`); hands-free postponed to Phase 2.
- **Phase 2 Hands-Free Conversation & `"stop"` Barge-In (Verified Working)**:
  1. **`"stop"` detection during TTS**: Given Option A (Chrome/Edge `webkitSpeechRecognition`), Option B (100% local `faster-whisper` short-clip check), and Option C (Hybrid), user chose **Option B** so it works across all browsers offline.
  2. **UI button behavior**: Given a separate Hands-Free toggle vs. reusing the single `🎤` button, user chose **reusing the single `🎤` / `■` button** — `🎤` starts continuous hands-free mode with auto silence detection, and `■` exits hands-free mode completely and turns off the microphone hardware (`track.stop()`).
  3. **Exiting hands-free vs. interrupting speech**: Saying `"stop"` while TTS is speaking interrupts the current answer and keeps listening for the next prompt; clicking the `■` UI button exits hands-free mode completely.
  4. **Silence threshold**: User delegated pause timing to agent (~1.4s silence after speech via adaptive Web Audio `AnalyserNode` VAD; user verified it works as intended).
- **Phase 2 Local Neural TTS — Piper**:
  1. **Engine**: Approved installing `piper-tts` in `backend/.venv` with ~63 MB ONNX voice cached in `backend/data/voices/`.
  2. **Voice**: Delegated to agent (`PIPER_VOICE=en_US-lessac-medium`).
  3. **Configuration**: Keep provider switch in `.env` (`TTS_PROVIDER=piper`, switchable to `browser`), no extra UI toggle.
  4. **Playback**: Sentence-by-sentence lookahead prefetching (`POST /voice/speak` -> `audio/wav`, ~0.16s/sentence warm on CPU) with automatic browser TTS fallback.
- **Video Chapter Check-In Quizzes**:
  1. **When to pause**: Offered chapter-end vs. fixed time interval vs. hybrid; user chose **at the end of each chapter**.
  2. **Material scope**: Offered current segment vs. cumulative from 0:00; user chose **focused on the current segment** (strictly `<= segment.end`, zero future spoilers).
  3. **Question count**: **1 or 2** multiple-choice questions (1 for `< 2.5m` segments, 2 for `>= 2.5m` segments), simple click-to-answer (no voice auto-read).
  4. **UX & Mastery**: **Toggle button** on player (**Off** by default so users aren't ambushed; persisted in `localStorage`), **Skip & Continue ▶**, instant explanation + **↺ Rewatch that part** + **Continue watching ▶** on wrong answers, and **leave BKT mastery untouched for now** (can be wired in later if requested).

## Ongoing Task & Next Features
- Read `docs/VOICE_ASSISTANT_PLAN.md` (decisions, environment notes, checklist) and `docs/VOICE_ASSISTANT_FINAL_PIPELINE.md` (approved Phase 1 pipeline + postponed Phase 2 extensions) before working on or answering questions about the voice assistant, and keep their status and progress lists up to date.
- Wait for the user to tell you what feature to implement next in each new chat before making code changes.

## Working Agreements
- Explain the plan and wait for the user's approval before installing packages or executing anything significant.
- Install Python dependencies strictly inside `backend/.venv` (`backend\.venv\Scripts\python.exe -m pip install ...`), never globally.
- Windows 11 (8 GB RAM, no GPU): run Python via `python` or `backend\.venv\Scripts\python.exe` (not `py`). Run backend tests from inside `backend/`: `.\.venv\Scripts\python.exe -m pytest -q tests`.
