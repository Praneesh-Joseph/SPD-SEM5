"""Tests for video chapter check-in quizzes (POST /quiz/checkin)."""
import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.tutor import quiz as quiz_mod


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_checkin_quiz_is_scoped_to_current_segment_and_never_updates_mastery(client, monkeypatch):
    chunks = [c for c in app.state.retriever.chunks if c.lecture_id == "demo"]
    assert len(chunks) >= 3
    first = chunks[0]
    later = chunks[-1]
    assert later.start >= first.end

    seen_materials = []
    real_ask = quiz_mod.ask_llm_json

    def spy_ask(prompt, system=None, validate=None):
        seen_materials.append(prompt)
        return real_ask(prompt, system=system, validate=validate)

    monkeypatch.setattr(quiz_mod, "ask_llm_json", spy_ask)

    r = client.post(
        "/quiz/checkin",
        json={"lecture_id": "demo", "start": first.start, "end": first.end, "n": 1},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["lecture_id"] == "demo"
    assert len(body["questions"]) == 1

    q = body["questions"][0]
    assert len(q["options"]) == 4
    assert 0 <= q["answer_index"] <= 3
    assert q["source"]["lecture_id"] == "demo"
    assert q["source"]["start"] >= first.start and q["source"]["end"] <= first.end + 1.5

    # Prompt sent to the LLM must contain the first chunk and NEVER contain later chunks beyond `end`.
    assert len(seen_materials) == 1
    assert f"(chunk {first.id})" in seen_materials[0]
    assert f"(chunk {later.id})" not in seen_materials[0]

    # Repeat call for the same chapter segment hits the segment cache without calling the LLM again.
    r2 = client.post(
        "/quiz/checkin",
        json={"lecture_id": "demo", "start": first.start, "end": first.end, "n": 1},
    )
    assert r2.status_code == 200
    assert len(seen_materials) == 1

    # Student mastery files are untouched by check-in quizzes.
    assert not (settings.students_dir / "checkin-student.json").exists()


def test_checkin_quiz_validation_errors(client):
    bad_range = client.post("/quiz/checkin", json={"lecture_id": "demo", "start": 50, "end": 20, "n": 1})
    assert bad_range.status_code == 400

    unknown = client.post("/quiz/checkin", json={"lecture_id": "does-not-exist", "start": 0, "end": 60, "n": 1})
    assert unknown.status_code == 404
