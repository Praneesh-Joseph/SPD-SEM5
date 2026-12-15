"""Shared data shapes. This file IS the week-1 contract between the three roles.

Role A produces Chunk objects, Role B reads them, Role C displays them.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class Chunk(BaseModel):
    id: str                       # "lec1_007"
    lecture_id: str               # "lec1"
    text: str                     # what the lecturer said in this time range
    slide_text: str = ""          # OCR text of the slide on screen
    start: float                  # seconds from the start of the video
    end: float
    concept: str = ""             # topic label, lowercase, e.g. "gradient descent"
    # what start/end count: "" = seconds of video, "page" (PDF), "section" (Word, text), "cell" (notebook)
    unit: str = ""


class Segment(BaseModel):
    lecture_id: str
    start: float
    end: float
    unit: str = ""


class Citation(BaseModel):
    n: int
    chunk_id: str
    lecture_id: str
    start: float
    end: float
    concept: str
    unit: str = ""


class Claim(BaseModel):
    text: str
    supported: bool
    reason: str = ""


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class AskRequest(BaseModel):
    question: str
    lecture_id: str | None = None
    subject: str | None = None    # search only the materials of this subject
    student_id: str | None = None
    verify: bool = False
    history: list[ChatTurn] = Field(default_factory=list, max_length=20)


class AskResponse(BaseModel):
    answer: str
    citations: list[Citation]
    claims: list[Claim] | None = None
    # lecture = answered from the lecture, general = answered by the fallback model,
    # none = not covered and no fallback answer
    source: Literal["lecture", "general", "none"] = "lecture"
    note: str | None = None
    answered_by: str | None = None


class QuizRequest(BaseModel):
    concept: str
    n: int = Field(default=3, ge=1, le=10)
    student_id: str | None = None
    fresh: bool = False


class QuizQuestionPublic(BaseModel):
    id: str
    question: str
    options: list[str]


class QuizResponse(BaseModel):
    concept: str
    questions: list[QuizQuestionPublic]


class CheckinQuizRequest(BaseModel):
    lecture_id: str
    start: float = Field(default=0.0, ge=0.0)
    end: float = Field(..., gt=0.0)
    n: int = Field(default=1, ge=1, le=3)


class CheckinQuestion(BaseModel):
    id: str
    question: str
    options: list[str]
    answer_index: int
    explanation: str = ""
    concept: str = ""
    source: Segment | None = None


class CheckinQuizResponse(BaseModel):
    lecture_id: str
    concept: str
    start: float
    end: float
    questions: list[CheckinQuestion]


class AnswerRequest(BaseModel):
    student_id: str
    question_id: str
    choice: int


class AnswerResponse(BaseModel):
    correct: bool
    correct_index: int
    explanation: str
    concept: str
    mastery: float
    source: Segment | None = None


class NextRequest(BaseModel):
    student_id: str
    subject: str | None = None


class NextResponse(BaseModel):
    concept: str | None
    mastery: float
    reason: str
    attempts: int = 0             # 0 = never practiced, so `mastery` is only the BKT starting guess
    segments: list[Segment]


class ConceptInfo(BaseModel):
    name: str
    order: int
    segments: list[Segment]
    mastery: float | None = None
    attempts: int = 0
    correct: int = 0
    subjects: list[str] = Field(default_factory=list)
    lectures: list[str] = Field(default_factory=list)


class RenameRequest(BaseModel):
    old: str
    new: str


class YouTubeRequest(BaseModel):
    url: str
    lecture_id: str | None = None
    title: str | None = None
    use_captions: bool = False
    subject: str | None = None


class SubjectRequest(BaseModel):
    name: str


class SpeakRequest(BaseModel):
    text: str


class MoveRequest(BaseModel):
    subject: str


class BKTFitRequest(BaseModel):
    source: Literal["app", "simulated"] = "app"
    students: int = Field(default=300, ge=10, le=5000)
    seed: int = 0


class FinetuneRequest(BaseModel):
    epochs: int = Field(default=3, ge=1, le=10)


class UseModelRequest(BaseModel):
    model: Literal["base", "finetuned"]
