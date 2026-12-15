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
    assert v["tts_provider"] in ("browser", "piper") and v["stt_model"]
    if v["tts_provider"] == "piper":
        assert v["piper_voice"]


def test_speak_returns_wav_with_cleaned_text(client, monkeypatch):
    seen = []

    class FakePiper:
        def synthesize_wav(self, text, wav_file):
            seen.append(text)
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(22050)
            wav_file.writeframes(b"\x00\x00" * 220)

    monkeypatch.setattr(tts, "get_piper_voice", lambda: FakePiper())
    r = client.post("/voice/speak", json={"text": f"{PREFIX} Gradient **descent** [1, 2] works."})
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("audio/wav")
    assert r.content[:4] == b"RIFF" and b"WAVE" in r.content[:16]
    assert seen == ["Gradient descent works."]


def test_speak_empty_text_is_400(client, monkeypatch):
    monkeypatch.setattr(tts, "get_piper_voice", lambda: None)
    r = client.post("/voice/speak", json={"text": "   [1, 2]  ** **  "})
    assert r.status_code == 400
    assert "nothing" in r.json()["detail"].lower()


def test_speech_text_cleans_answer():
    raw = f"{PREFIX} Gradient descent **lowers** the loss [1] step by step [2, 3] ."
    assert tts.speech_text(raw) == "Gradient descent lowers the loss step by step."
    assert tts.speech_text("") == ""


def test_is_stop_command_detects_barge_in_and_ignores_questions_and_echo():
    # Direct stop commands
    for phrase in ("stop", "Stop!", "okay, stop.", "please stop", "hey stop", "stop speaking", "uh stop"):
        assert tts.is_stop_command(phrase) is True

    # Real study questions must not match
    for question in (
        "What is early stopping?",
        "Explain stop and wait protocol",
        "Why do we remove stop words in NLP?",
    ):
        assert tts.is_stop_command(question) is False

    # During TTS playback: multi-word interruption starting with "stop" matches,
    # unless it is speaker echo from the tutor's own answer.
    answer = "Stop words are removed before indexing [1] so retrieval stays fast."
    assert tts.is_stop_command("Stop, I already understand this part", current_answer=answer) is True
    assert tts.is_stop_command("Stop words are removed", current_answer=answer) is False
    assert tts.is_stop_command("Stop!", current_answer=answer) is True
