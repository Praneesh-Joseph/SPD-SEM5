# Notes for the AI assistant

## Ongoing task: voice assistant
The user is adding a voice assistant (speak a question -> Whisper speech-to-text -> existing `/ask` answer -> read aloud).
The full task, the agreed pipeline, the user's decisions and the progress checklist are in
`docs/VOICE_ASSISTANT_PLAN.md`. The approved phase 1 pipeline and the postponed phase 2 extensions are in
`docs/VOICE_ASSISTANT_FINAL_PIPELINE.md`. Do not start implementing until the user asks (they will do it in a new chat).
Git: `main` and tag `baseline-working` are the untouched working state; work happens on branch `voice-assistant`. Read the plan before working on or answering questions about the voice assistant,
and keep its status and progress list up to date.

## Working agreements
- Explain the plan and wait for the user's approval before installing or executing anything significant.
- Windows machine: run Python as `python` (not `py`). Run backend tests from inside `backend/`.
