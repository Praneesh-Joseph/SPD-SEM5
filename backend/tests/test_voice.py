"""Voice tests use a fake Whisper model, so nothing is downloaded."""
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.fallback import PREFIX
from app.main import app
from app.voice import stt, tts


class FakeModel:
    def __init__(self, texts):
        self.texts = texts
        self.language = None

    def transcribe(self, audio, language=None, **kw):
        self.language = language
        segs = [SimpleNamespace(text=t) for t in self.texts]
        return iter(segs), SimpleNamespace(language="en", duration=1.234)


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def use_fake(monkeypatch, texts):
    fake = FakeModel(texts)
    monkeypatch.setattr(stt, "get_model", lambda: fake)
    return fake


def test_transcribe_returns_text(client, monkeypatch):
    fake = use_fake(monkeypatch, [" What is gradient", " descent? "])
    r = client.post("/voice/transcribe", files={"audio": ("q.webm", b"data", "audio/webm")})
    assert r.status_code == 200
    assert r.json() == {"text": "What is gradient descent?", "language": "en", "duration": 1.23}
    assert fake.language == "en"


def test_empty_audio_is_400(client, monkeypatch):
    use_fake(monkeypatch, ["x"])
    r = client.post("/voice/transcribe", files={"audio": ("q.webm", b"", "audio/webm")})
    assert r.status_code == 400
    assert "empty" in r.json()["detail"].lower()


def test_nothing_heard_is_400(client, monkeypatch):
    use_fake(monkeypatch, ["  ", ""])
    r = client.post("/voice/transcribe", files={"audio": ("q.webm", b"data", "audio/webm")})
    assert r.status_code == 400
    assert "hear" in r.json()["detail"].lower()


def test_undecodable_audio_is_400(client, monkeypatch):
    class Broken:
        def transcribe(self, *a, **k):
            raise RuntimeError("bad container")

    monkeypatch.setattr(stt, "get_model", lambda: Broken())
    r = client.post("/voice/transcribe", files={"audio": ("q.webm", b"junk", "audio/webm")})
    assert r.status_code == 400


def test_health_has_voice_section(client):
    v = client.get("/health").json()["voice"]
    assert v["tts_provider"] == "browser" and v["stt_model"]


def test_speech_text_cleans_answer():
    raw = f"{PREFIX} Gradient descent **lowers** the loss [1] step by step [2, 3] ."
    assert tts.speech_text(raw) == "Gradient descent lowers the loss step by step."
    assert tts.speech_text("") == ""
