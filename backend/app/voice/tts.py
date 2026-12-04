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
