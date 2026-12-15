"""Voice assistant, step 1: speech to text for a short spoken question.

The browser records webm/opus; faster-whisper decodes it itself (PyAV), so ffmpeg is not needed.
The model is loaded once and cached, because loading it takes seconds.
"""
from __future__ import annotations

import io
import threading

from ..config import settings

_model = None
_model_name = None
_lock = threading.Lock()
_transcribe_lock = threading.Lock()


class NothingHeard(Exception):
    """The clip was valid but contained no speech."""


def get_model():
    """Load the Whisper model once (CPU, int8) and reuse it."""
    global _model, _model_name
    with _lock:
        if _model is None or _model_name != settings.voice_stt_model:
            from faster_whisper import WhisperModel

            _model = WhisperModel(settings.voice_stt_model, device="cpu", compute_type="int8")
            _model_name = settings.voice_stt_model
        return _model


def transcribe_clip(audio: bytes) -> dict:
    """Return {"text", "language", "duration"}. Raises ValueError (empty/undecodable) or NothingHeard."""
    if not audio:
        raise ValueError("The recording is empty.")
    model = get_model()
    try:
        with _transcribe_lock:
            segments, info = model.transcribe(
                io.BytesIO(audio),
                language=settings.voice_language or None,
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 400, "min_speech_duration_ms": 150},
                beam_size=1,
            )
            text = " ".join(s.text.strip() for s in segments).strip()
    except Exception as exc:  # undecodable audio surfaces as various av/ctranslate2 errors
        raise ValueError(f"Could not read the recording: {exc}") from exc
    if not text:
        raise NothingHeard("I could not hear anything. Please try again.")
    return {
        "text": text,
        "language": getattr(info, "language", settings.voice_language),
        "duration": round(float(getattr(info, "duration", 0.0)), 2),
    }
