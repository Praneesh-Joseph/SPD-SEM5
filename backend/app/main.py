"""FastAPI backend. Run from the backend folder:
    python -m uvicorn app.main:app --reload --port 8000
Interactive API docs: http://localhost:8000/docs
"""
from __future__ import annotations

import shutil
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response

from .config import settings
from .rag.answer import answer_question
from .rag.index import Retriever
from .schemas import (
    AnswerRequest, AnswerResponse, AskRequest, AskResponse, CheckinQuestion, CheckinQuizRequest, CheckinQuizResponse,
    ConceptInfo, NextRequest, NextResponse, QuizQuestionPublic, QuizRequest, QuizResponse, RenameRequest, Segment,
    SpeakRequest, YouTubeRequest, BKTFitRequest, FinetuneRequest, MoveRequest, SubjectRequest, UseModelRequest,
)
from .store import (
    DOCUMENT_TYPES, UNCATEGORIZED, VIDEO_TYPES, add_subject, clean_subject, concept_map, lecture_dir,
    lectures_in_subject, list_lectures, list_subjects, load_chunks, merge_segments, read_json, remove_subject,
    rename_concept, set_lecture_subject, slugify, write_json,
)
from . import jobs
from .rag.embed import active_embedding_model, set_active_embedding_model
from .trust import verify_answer
from .tutor import bkt_fit
from .tutor.bkt import DEFAULT, active_params, load_student, mastery_of, record_answer, replay_all_students, reset_params
from .tutor.quiz import find_question, get_checkin_quiz, get_quiz
from .tutor.recommend import next_topic

_index_lock = threading.Lock()


def rebuild_index(app: FastAPI, fresh: bool = False) -> int:
    """fresh=True makes a new Retriever, needed after switching the search model."""
    with _index_lock:
        retriever = None if fresh else getattr(app.state, "retriever", None)
        retriever = retriever or Retriever()
        retriever.build(load_chunks())
        app.state.retriever = retriever
        return len(retriever.chunks)


@asynccontextmanager
async def lifespan(app: FastAPI):
    from .voice import tts

    for d in (settings.lectures_dir, settings.students_dir, settings.quizzes_dir):
        d.mkdir(parents=True, exist_ok=True)
    n = rebuild_index(app)
    tts.warmup_if_cached()
    print(f"[tutor] LLM={settings.llm_provider}:{settings.llm_model} "
          f"embeddings={settings.embedding_backend} store={settings.vector_store} "
          f"tts={tts.provider()} chunks={n}")
    yield


app = FastAPI(title="Lecture-Grounded Adaptive Tutor", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?",
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RuntimeError)
async def runtime_error_handler(request, exc: RuntimeError):
    """Model problems (Ollama off, model not pulled, bad JSON) reach the UI as a readable message."""
    return JSONResponse(status_code=503, content={"detail": str(exc)})


def _retriever() -> Retriever:
    return app.state.retriever


# ---------------- general ----------------
def _ollama_status() -> str:
    """'ready', 'no-model' (Ollama runs but the model is not pulled) or 'offline'."""
    import httpx

    try:
        tags = httpx.get(f"{settings.ollama_host}/api/tags", timeout=2).json()
    except Exception:
        return "offline"
    names = {m.get("name", "") for m in tags.get("models", [])}
    wanted = settings.llm_model
    if wanted in names or f"{wanted}:latest" in names:
        return "ready"
    return "no-model"


@app.get("/health")
def health():
    from .voice import tts

    active_tts = tts.provider()
    return {
        "ok": True,
        "llm_provider": settings.llm_provider,
        "llm_model": settings.llm_model if settings.llm_provider != "mock" else "mock",
        "llm_status": _ollama_status() if settings.llm_provider == "ollama" else "ready",
        "chunks": len(_retriever().chunks),
        "fallback": _fallback_status(),
        "voice": {
            "stt_model": settings.voice_stt_model,
            "language": settings.voice_language,
            "tts_provider": active_tts,
            "piper_voice": settings.piper_voice if active_tts == "piper" else None,
        },
    }


def _fallback_status() -> dict:
    from . import fallback

    cfg = fallback.config()
    return {"provider": cfg.provider, "model": cfg.model, "label": cfg.label, "ready": cfg.ready, "problem": cfg.problem,
            "chain": fallback.status()}


# ---------------- voice ----------------
MAX_AUDIO_BYTES = 25 * 1024 * 1024


@app.post("/voice/transcribe")
async def voice_transcribe(audio: UploadFile = File(...)):
    """Speech to text for a spoken question. The UI then sends the text through the normal /ask flow."""
    from fastapi.concurrency import run_in_threadpool
    from .voice import stt

    data = await audio.read()
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(413, "The recording is too large.")
    try:
        return await run_in_threadpool(stt.transcribe_clip, data)
    except stt.NothingHeard as exc:
        raise HTTPException(400, str(exc))
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.post("/voice/speak")
async def voice_speak(req: SpeakRequest):
    """Text to speech using local Piper neural TTS. Returns 16-bit WAV audio."""
    from fastapi.concurrency import run_in_threadpool
    from .voice import tts

    try:
        wav_bytes = await run_in_threadpool(tts.synthesize_wav, req.text)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        raise HTTPException(503, f"Local TTS failed: {exc}")
    return Response(content=wav_bytes, media_type="audio/wav")


@app.post("/reindex")
def reindex():
    return {"chunks": rebuild_index(app)}


# ---------------- lectures ----------------
@app.get("/lectures")
def lectures():
    by_lecture: dict[str, list] = {}
    for c in _retriever().chunks:
        by_lecture.setdefault(c.lecture_id, []).append(c)
    out = []
    for lec in list_lectures():
        cs = by_lecture.get(lec["id"], [])
        meta = read_json(lecture_dir(lec["id"]) / "meta.json", {}) or {}
        lec.update(chunks=len(cs), topics=len({c.concept for c in cs if c.concept}),
                   source_url=meta.get("source_url"), error=meta.get("error"))
        out.append(lec)
    return out


# ---------------- subjects ----------------
@app.get("/subjects")
def subjects():
    return list_subjects()


@app.post("/subjects")
def create_subject(req: SubjectRequest):
    if not req.name.strip():
        raise HTTPException(400, "Subject name is empty")
    return {"name": add_subject(req.name)}


@app.delete("/subjects/{name}")
def delete_subject(name: str):
    if lectures_in_subject(name):
        raise HTTPException(409, "Move or delete this subject's materials first.")
    remove_subject(name)
    return {"deleted": name}


@app.post("/lectures/{lecture_id}/subject")
def move_lecture(lecture_id: str, req: MoveRequest):
    if not (lecture_dir(lecture_id) / "meta.json").exists():
        raise HTTPException(404, "Unknown lecture")
    return {"id": lecture_id, "subject": set_lecture_subject(lecture_id, req.subject)}


@app.get("/lectures/{lecture_id}/chunks")
def lecture_chunks(lecture_id: str):
    """The text of one material in reading order (used to show documents)."""
    chunks = sorted((c for c in _retriever().chunks if c.lecture_id == lecture_id), key=lambda c: c.start)
    return [c.model_dump() for c in chunks]


def _subject_filter(subject: str | None) -> set[str] | None:
    return lectures_in_subject(subject) if subject else None


def _run_relabel(lecture_id: str):
    from .tutor.concepts import relabel_lecture

    try:
        relabel_lecture(lecture_id)
    except Exception as exc:
        print(f"[tutor] relabel failed for {lecture_id}: {exc}")
    finally:
        rebuild_index(app)


@app.post("/lectures/{lecture_id}/relabel")
def relabel(lecture_id: str, background: BackgroundTasks):
    meta = read_json(lecture_dir(lecture_id) / "meta.json", None)
    if meta is None or meta.get("status") != "ready":
        raise HTTPException(400, "Only a lecture that is ready can be relabeled.")
    meta.update(status="labeling", error=None)
    write_json(lecture_dir(lecture_id) / "meta.json", meta)
    background.add_task(_run_relabel, lecture_id)
    return {"id": lecture_id, "status": "labeling"}


@app.delete("/lectures/{lecture_id}")
def delete_lecture(lecture_id: str):
    d = lecture_dir(lecture_id)
    if not d.exists() or d.resolve().parent != settings.lectures_dir.resolve():
        raise HTTPException(404, "Unknown lecture")
    try:
        _remove_tree(d)
    except OSError as exc:
        raise HTTPException(409, f"Could not delete every file of this lecture ({exc}). A file may be open in "
                                 "another program (video player, Explorer preview). Close it and try again.")
    return {"deleted": lecture_id, "chunks": rebuild_index(app)}


def _remove_tree(d: Path, attempts: int = 5):
    """shutil.rmtree that copes with Windows: clears read-only flags and retries briefly while
    ffmpeg/antivirus/the video stream let go of a file."""
    import os
    import stat
    import time

    def clear_readonly(func, path, _exc):
        os.chmod(path, stat.S_IWRITE)
        func(path)

    for i in range(attempts):
        try:
            shutil.rmtree(d, onerror=clear_readonly)
            return
        except FileNotFoundError:
            return
        except OSError:
            if i == attempts - 1:
                raise
            time.sleep(0.5 * (i + 1))


@app.get("/lectures/{lecture_id}/status")
def lecture_status(lecture_id: str):
    meta = read_json(lecture_dir(lecture_id) / "meta.json", None)
    if meta is None:
        raise HTTPException(404, "Unknown lecture")
    return {"id": lecture_id, "status": meta.get("status"), "error": meta.get("error")}


@app.get("/media/{lecture_id}")
def media(lecture_id: str):
    meta = read_json(lecture_dir(lecture_id) / "meta.json", {}) or {}
    name = meta.get("video") or meta.get("file")
    path = lecture_dir(lecture_id) / name if name else None
    if not path or not path.exists():
        raise HTTPException(404, "This material has no file")
    if not meta.get("file"):
        return FileResponse(path)
    # documents open in the browser (PDF) or download with a readable name
    return FileResponse(path, filename=f"{slugify(meta.get('title') or lecture_id)}{path.suffix}",
                        content_disposition_type="inline")


def _run_ingest(path: Path, lecture_id: str, title: str):
    from .rag.documents import ingest_document
    from .rag.ingest import ingest_video

    try:
        if path.suffix.lower() in DOCUMENT_TYPES:
            ingest_document(path, lecture_id, title)
        else:
            ingest_video(path, lecture_id, title)
        rebuild_index(app)
    except Exception as exc:
        print(f"[tutor] ingest failed for {lecture_id}: {exc}")
    finally:
        path.unlink(missing_ok=True)


def _new_lecture(lecture_id: str, subject: str | None, title: str) -> str:
    """Create the material's folder with its subject set, so it shows up in the right place at once."""
    d = lecture_dir(lecture_id)
    d.mkdir(parents=True, exist_ok=True)
    meta = read_json(d / "meta.json", {}) or {}
    meta.update(status="queued", error=None, subject=add_subject(subject) if subject else clean_subject(None))
    meta.setdefault("title", title or lecture_id)
    write_json(d / "meta.json", meta)
    return lecture_id


def _free_id(base: str) -> str:
    """base, or base-2, base-3 ... if that id is already used."""
    base = slugify(base)[:40].strip("-") or "material"
    lecture_id, n = base, 2
    while lecture_dir(lecture_id).exists():
        lecture_id, n = f"{base}-{n}", n + 1
    return lecture_id


@app.post("/lectures/upload")
async def upload_lecture(background: BackgroundTasks, file: UploadFile = File(...),
                         lecture_id: str = Form(""), title: str = Form(""), subject: str = Form("")):
    filename = file.filename or "video.mp4"
    suffix = Path(filename).suffix.lower() or ".mp4"
    if suffix not in DOCUMENT_TYPES and suffix not in VIDEO_TYPES:
        allowed = ", ".join(sorted(DOCUMENT_TYPES) + sorted(VIDEO_TYPES))
        raise HTTPException(400, f"Cannot read {suffix} files. Supported: {allowed}")
    lecture_id = slugify(lecture_id) if lecture_id.strip() else _free_id(Path(filename).stem)
    title = title.strip() or Path(filename).stem
    tmp = settings.data_dir / f"upload_{lecture_id}{suffix}"
    tmp.parent.mkdir(parents=True, exist_ok=True)
    with open(tmp, "wb") as f:
        shutil.copyfileobj(file.file, f)
    _new_lecture(lecture_id, subject, title)
    background.add_task(_run_ingest, tmp, lecture_id, title)
    return {"id": lecture_id, "status": "queued", "subject": clean_subject(subject)}


def _run_youtube(url: str, lecture_id: str, title: str | None, use_captions: bool):
    from .rag.youtube import ingest_youtube

    try:
        ingest_youtube(url, lecture_id, title, use_captions=use_captions)
        rebuild_index(app)
    except Exception as exc:
        print(f"[tutor] YouTube ingest failed for {lecture_id}: {exc}")


@app.post("/lectures/youtube")
def youtube_lecture(req: YouTubeRequest, background: BackgroundTasks):
    from .rag.youtube import video_id

    vid = video_id(req.url)
    if not vid:
        raise HTTPException(400, "That does not look like a YouTube video link")
    lecture_id = slugify(req.lecture_id) if req.lecture_id else f"yt-{vid.lower()}"
    _new_lecture(lecture_id, req.subject, req.title or lecture_id)
    background.add_task(_run_youtube, req.url, lecture_id, req.title or None, req.use_captions)
    return {"id": lecture_id, "status": "queued", "subject": clean_subject(req.subject)}


# ---------------- topics ----------------
@app.get("/concepts", response_model=list[ConceptInfo])
def concepts(student_id: str | None = None, lecture_id: str | None = None, subject: str | None = None):
    allowed = _subject_filter(subject)
    chunks = [c for c in _retriever().chunks if (not lecture_id or c.lecture_id == lecture_id)
              and (allowed is None or c.lecture_id in allowed)]
    subject_of = {lec["id"]: lec["subject"] for lec in list_lectures()}
    state = load_student(student_id) if student_id else None
    out = []
    for order, (name, cs) in enumerate(concept_map(chunks).items()):
        lectures = list(dict.fromkeys(c.lecture_id for c in cs))
        info = ConceptInfo(name=name, order=order, segments=merge_segments(cs), lectures=lectures,
                           subjects=list(dict.fromkeys(subject_of.get(l, UNCATEGORIZED) for l in lectures)))
        if state:
            info.mastery = round(mastery_of(state, name), 4)
            info.attempts, info.correct = state["attempts"].get(name, [0, 0])
        out.append(info)
    return out


@app.post("/concepts/rename")
def concepts_rename(req: RenameRequest):
    if not req.new.strip():
        raise HTTPException(400, "New name is empty")
    changed = rename_concept(req.old, req.new)
    rebuild_index(app)
    return {"changed_chunks": changed}


# ---------------- the three agreed endpoints ----------------
@app.post("/ask", response_model=AskResponse)
def ask(req: AskRequest):
    if not req.question.strip():
        raise HTTPException(400, "Question is empty")
    history = [t.model_dump() for t in req.history]
    scope = req.lecture_id or _subject_filter(req.subject)
    resp, retrieved = answer_question(req.question, _retriever(), lecture_id=scope, history=history)
    if req.verify and resp.source == "lecture" and resp.citations:
        cited = {c.chunk_id for c in resp.citations}
        evidence = [c for c in retrieved if c.id in cited] or retrieved
        resp.claims = verify_answer(resp.answer, evidence)
    return resp


@app.post("/quiz", response_model=QuizResponse)
def quiz(req: QuizRequest):
    cmap = concept_map(_retriever().chunks)
    if req.concept not in cmap:
        raise HTTPException(404, f"Unknown topic: {req.concept}")
    seen = set()
    if req.student_id:
        seen = {h["question_id"] for h in load_student(req.student_id)["history"]}
    questions = get_quiz(req.concept, cmap[req.concept], req.n, seen, fresh=req.fresh)
    return QuizResponse(
        concept=req.concept,
        questions=[QuizQuestionPublic(id=q["id"], question=q["question"], options=q["options"]) for q in questions],
    )


@app.post("/quiz/checkin", response_model=CheckinQuizResponse)
def quiz_checkin(req: CheckinQuizRequest):
    """1-2 check-in questions for a video chapter segment up to `req.end` (does not alter student BKT mastery)."""
    if req.end <= req.start:
        raise HTTPException(400, "Segment end time must be greater than start time.")
    try:
        concept, items = get_checkin_quiz(req.lecture_id, _retriever().chunks, req.start, req.end, req.n)
    except ValueError as exc:
        raise HTTPException(404, str(exc))
    return CheckinQuizResponse(
        lecture_id=req.lecture_id,
        concept=concept,
        start=req.start,
        end=req.end,
        questions=[CheckinQuestion(**q) for q in items],
    )


@app.post("/answer", response_model=AnswerResponse)
def answer(req: AnswerRequest):
    q = find_question(req.question_id)
    if not q:
        raise HTTPException(404, "Unknown question id")
    correct = req.choice == q["answer_index"]
    mastery = record_answer(req.student_id, q["concept"], q["id"], correct)
    chunk = _retriever().by_id.get(q.get("source_chunk_id", ""))
    source = (Segment(lecture_id=chunk.lecture_id, start=chunk.start, end=chunk.end, unit=chunk.unit)
              if chunk else None)
    return AnswerResponse(correct=correct, correct_index=q["answer_index"], explanation=q.get("explanation", ""),
                          concept=q["concept"], mastery=round(mastery, 4), source=source)


@app.post("/next", response_model=NextResponse)
def next_(req: NextRequest):
    allowed = _subject_filter(req.subject)
    chunks = [c for c in _retriever().chunks if allowed is None or c.lecture_id in allowed]
    scope = f'"{clean_subject(req.subject)}"' if req.subject else "the course"
    return next_topic(req.student_id, concept_map(chunks), scope=scope)


@app.get("/progress/{student_id}")
def progress(student_id: str):
    state = load_student(student_id)
    return {"student_id": student_id, "mastery": state["mastery"], "attempts": state["attempts"],
            "history": state["history"][-50:]}


# ---------------- Lab: model training ----------------
@app.get("/lab/bkt")
def lab_bkt():
    seqs = bkt_fit.sequences_from_app()
    return {
        "active": active_params(),
        "default": DEFAULT.to_dict(),
        "last_fit": bkt_fit.last_fit(),
        "app_data": {"students": len({s.student for s in seqs}), "sequences": len(seqs),
                     "answers": sum(len(s.answers) for s in seqs)},
    }


@app.post("/lab/bkt/fit")
def lab_bkt_fit(req: BKTFitRequest):
    concepts = list(concept_map(_retriever().chunks)) or None
    return bkt_fit.run_fit(req.source, n_students=req.students, seed=req.seed, concepts=concepts)


@app.post("/lab/bkt/apply")
def lab_bkt_apply():
    return bkt_fit.apply_last_fit()


@app.post("/lab/bkt/reset")
def lab_bkt_reset():
    reset_params()
    return {"reset": True, "students_updated": replay_all_students()}


def _can_finetune() -> tuple[bool, str]:
    if settings.embedding_backend != "sentence-transformers":
        return False, "Fine-tuning needs EMBEDDING_BACKEND=sentence-transformers in backend/.env."
    try:
        import sentence_transformers  # noqa: F401
        import torch  # noqa: F401
    except Exception as exc:
        return False, f"PyTorch or sentence-transformers is not working ({str(exc)[:120]}). Run: pip install -r requirements.txt"
    return True, ""


@app.get("/lab/embeddings")
def lab_embeddings():
    from .rag import finetune

    ok, why = _can_finetune()
    tuned = finetune.output_dir(finetune.base_model_name())
    active = active_embedding_model()
    return {
        "base_model": settings.embedding_model,
        "active_model": active,
        "using_finetuned": Path(active).resolve() == tuned.resolve() if tuned.exists() else False,
        "finetuned_available": tuned.exists() and any(tuned.iterdir()),
        "finetuned_path": str(tuned),
        "last_run": finetune.last_run(),
        "job": jobs.status("finetune"),
        "can_train": ok,
        "reason": why,
        "chunks": len(_retriever().chunks),
    }


@app.post("/lab/embeddings/train")
def lab_embeddings_train(req: FinetuneRequest):
    from .rag import finetune

    ok, why = _can_finetune()
    if not ok:
        raise HTTPException(400, why)
    return jobs.start("finetune", lambda progress: finetune.run(epochs=req.epochs, progress=progress))


@app.post("/lab/embeddings/use")
def lab_embeddings_use(req: UseModelRequest):
    from .rag import finetune

    if req.model == "finetuned":
        tuned = finetune.output_dir(finetune.base_model_name())
        if not tuned.exists():
            raise HTTPException(400, "Train the fine-tuned model first.")
        set_active_embedding_model(str(tuned))
    else:
        set_active_embedding_model(None)
    n = rebuild_index(app, fresh=True)
    return {"active_model": active_embedding_model(), "chunks": n}
