"""Voice assistant, last step: reading the answer aloud.

TTS_PROVIDER=browser -> the browser's speechSynthesis speaks (nothing to do on the server).
Other providers (for example piper) can be added later behind the same setting.
"""
from __future__ import annotations

import re

from ..config import settings
from ..fallback import PREFIX

PROVIDERS = ("browser",)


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
