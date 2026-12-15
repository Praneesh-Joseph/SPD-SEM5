"""Voice assistant, last step: reading the answer aloud.

TTS_PROVIDER=piper   -> local neural TTS on CPU via piper-tts (POST /voice/speak returns WAV audio).
TTS_PROVIDER=browser -> the browser's speechSynthesis speaks (nothing to do on the server).
"""
from __future__ import annotations

import io
import re
import threading
import wave
from pathlib import Path

from ..config import settings
from ..fallback import PREFIX

PROVIDERS = ("browser", "piper")

_voice = None
_voice_name: str | None = None
_load_lock = threading.Lock()
_synth_lock = threading.Lock()


def provider() -> str:
    return settings.tts_provider if settings.tts_provider in PROVIDERS else "browser"


def speech_text(answer: str) -> str:
    """Make an answer pleasant to hear: drop [1] citation markers and the 'not covered' prefix."""
    text = answer or ""
    text = text.replace(PREFIX, "")
    text = re.sub(r"\[\s*\d+(?:\s*[,;-]\s*\d+)*\s*\]", "", text)  # [1], [1, 2]
    text = re.sub(r"[*_`#]+", "", text)  # markdown marks
    text = re.sub(r"\s+([.,;:!?])", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


def _import_piper():
    try:
        from piper_tts import PiperVoice
        from piper_tts.download_voices import download_voice
    except ImportError:
        from piper import PiperVoice
        from piper.download_voices import download_voice
    return PiperVoice, download_voice


def ensure_voice_model(voice_name: str, voices_dir: Path) -> Path:
    """Return path to `<voice>.onnx`, downloading it into `voices_dir` on first use if needed."""
    voices_dir.mkdir(parents=True, exist_ok=True)
    onnx_path = voices_dir / f"{voice_name}.onnx"
    cfg_path = voices_dir / f"{voice_name}.onnx.json"
    if onnx_path.exists() and cfg_path.exists():
        return onnx_path

    _, download_voice = _import_piper()
    resolved = download_voice(voice_name, voices_dir)
    if resolved:
        candidate = voices_dir / f"{resolved}.onnx"
        if candidate.exists():
            return candidate
    if onnx_path.exists():
        return onnx_path
    raise RuntimeError(f"Piper voice '{voice_name}' could not be found or downloaded into {voices_dir}.")


def get_piper_voice():
    """Load and warm up the configured Piper ONNX voice model once and cache it in memory."""
    global _voice, _voice_name
    with _load_lock:
        if _voice is None or _voice_name != settings.piper_voice:
            PiperVoice, _ = _import_piper()
            model_path = ensure_voice_model(settings.piper_voice, settings.voices_dir)
            loaded = PiperVoice.load(model_path)
            # Run a tiny 1-word warmup so espeak-ng phonemizer + ONNX JIT initialize once at load time.
            warm_buf = io.BytesIO()
            with wave.open(warm_buf, "wb") as wf:
                loaded.synthesize_wav("Hi.", wf)
            _voice = loaded
            _voice_name = settings.piper_voice
        return _voice


def warmup_if_cached() -> None:
    """Warm up Piper in a background thread at startup if the ONNX file is already on disk."""
    if provider() != "piper":
        return
    onnx_path = settings.voices_dir / f"{settings.piper_voice}.onnx"
    if not onnx_path.exists():
        return

    def _bg():
        try:
            get_piper_voice()
        except Exception as exc:
            print(f"[tutor] Piper TTS warmup skipped: {exc}")

    threading.Thread(target=_bg, daemon=True).start()


def synthesize_wav(text: str) -> bytes:
    """Clean `text` for speech and synthesize 16-bit mono WAV bytes with Piper."""
    cleaned = speech_text(text)
    if not cleaned:
        raise ValueError("Nothing to speak.")
    if len(cleaned) > 5000:
        cleaned = cleaned[:5000]
    voice = get_piper_voice()
    buf = io.BytesIO()
    with _synth_lock:
        with wave.open(buf, "wb") as wf:
            voice.synthesize_wav(cleaned, wf)
    data = buf.getvalue()
    if not data:
        raise RuntimeError("Piper produced empty audio.")
    return data


_STOP_EXACT_RE = re.compile(
    r"^(?:(?:ok|okay|hey|yo|please|tutor|uh|um|oh|no|wait)\s+)?"
    r"stop"
    r"(?:\s+(?:stop|it|now|please|speaking|talking|reading|there|wait))?$"
)
_STOP_PREFIX_RE = re.compile(r"^(?:(?:ok|okay|hey|please|uh|um)\s+)?stop\b")


def _norm_words(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", (text or "").lower())).strip()


def is_stop_command(transcript: str, current_answer: str = "") -> bool:
    """Return True if a short clip during hands-free mode is a 'stop' interruption command.

    When `current_answer` is supplied (while TTS is speaking), also accepts multi-word interruptions
    starting with 'stop ...' unless the phrase is just speaker echo from `current_answer`.
    """
    norm = _norm_words(transcript)
    if not norm:
        return False
    if _STOP_EXACT_RE.match(norm):
        return True
    if current_answer and _STOP_PREFIX_RE.match(norm):
        norm_answer = _norm_words(speech_text(current_answer))
        if norm not in norm_answer:
            return True
    return False
