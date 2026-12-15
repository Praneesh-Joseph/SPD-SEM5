# Notes for the AI assistant

## Project & Git State
- **Active repo**: This folder (`AI-Tutor-main1`) is the active working repository. (Sibling folder `../AI-TUTOR-main` is a read-only reference snapshot of a teammate's updates that were merged here on 2026-12-15.)
- **Branches & tags**:
  - `main` and tag `baseline-working`: Untouched baseline install before the voice assistant.
  - `voice-assistant` (**current active branch**): Contains Voice Assistant Phase 1 + merged Subjects & Document Materials features + Phase 2 Hands-Free Conversation (Web Audio VAD silence detection + local Whisper `"stop"` barge-in while TTS speaks).
  - Tag `voice-assistant-merged` (`1f9b8f4`): Phase 1 voice assistant + merged Subjects/Documents right before Phase 2 hands-free (`git reset --hard voice-assistant-merged`).
  - Tag `voice-assistant-before-merge` (`ad34a23`): Exact working `voice-assistant` commit right before the teammate merge, kept for one-command rollback (`git reset --hard voice-assistant-before-merge`).

## Ongoing Task & Next Features
- Read `docs/VOICE_ASSISTANT_PLAN.md` (decisions, environment notes, checklist) and `docs/VOICE_ASSISTANT_FINAL_PIPELINE.md` (approved Phase 1 pipeline + postponed Phase 2 extensions) before working on or answering questions about the voice assistant, and keep their status and progress lists up to date.
- Wait for the user to tell you what feature to implement next in each new chat before making code changes.

## Working Agreements
- Explain the plan and wait for the user's approval before installing packages or executing anything significant.
- Install Python dependencies strictly inside `backend/.venv` (`backend\.venv\Scripts\python.exe -m pip install ...`), never globally.
- Windows 11 (8 GB RAM, no GPU): run Python via `python` or `backend\.venv\Scripts\python.exe` (not `py`). Run backend tests from inside `backend/`: `.\.venv\Scripts\python.exe -m pytest -q tests`.
