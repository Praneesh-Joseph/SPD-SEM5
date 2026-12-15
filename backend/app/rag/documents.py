"""Ingest a document (PDF, Word, Jupyter notebook, Markdown or text) into labeled chunks.

Documents have no timeline, so a chunk's start/end count something else, named by `unit`:
  PDF       -> page numbers            (unit "page")
  Word, .md -> section numbers         (unit "section", a section starts at every heading)
  notebook  -> cell numbers            (unit "cell")
Everything after extraction (topic labeling, search, quizzes) is the same as for videos.

Command line (run from the backend folder):
    python -m app.rag.documents notes.pdf --id ml-notes --subject "Machine Learning"
"""
from __future__ import annotations

import json
import re
import shutil
import time
from pathlib import Path

from ..schemas import Chunk
from ..store import DOCUMENT_TYPES, lecture_dir, save_chunks
from ..tutor.concepts import label_concepts

TARGET_CHARS = 1400   # a chunk is about this long, like 60-90 seconds of speech
MAX_CHARS = 2400      # longer blocks are split


class Block:
    """One piece of extracted text at a position (page, section or cell number)."""

    def __init__(self, pos: int, text: str, heading: str = ""):
        self.pos, self.text, self.heading = pos, text.strip(), heading.strip()


def _clean(text: str) -> str:
    text = text.replace("\x00", "").replace("\r", "\n")
    text = re.sub(r"[ \t\f\v]+", " ", text)
    return re.sub(r"\n\s*\n\s*\n+", "\n\n", text).strip()


def _first_line(text: str, limit: int = 90) -> str:
    for line in text.splitlines():
        line = line.strip(" #*-\t")
        if 3 <= len(line) <= limit:
            return line
    return ""


# ---------------- extraction ----------------
def read_pdf(path: Path) -> list[Block]:
    from pypdf import PdfReader

    reader = PdfReader(str(path))
    blocks = []
    for i, page in enumerate(reader.pages, start=1):
        try:
            text = _clean(page.extract_text() or "")
        except Exception:
            text = ""
        if text:
            blocks.append(Block(i, text, _first_line(text)))
    if not blocks and len(reader.pages):
        raise RuntimeError("This PDF has no selectable text (it is probably scanned images). "
                           "Export it with text, or run OCR on it first.")
    return blocks


def read_docx(path: Path) -> list[Block]:
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    doc = docx.Document(str(path))
    blocks: list[Block] = []
    heading, lines = "", []
    pos = 0

    def flush():
        nonlocal lines
        text = _clean("\n".join(lines))
        if text:
            blocks.append(Block(pos, text, heading))
        lines = []

    # paragraphs and tables in document order
    body = doc.element.body
    for el in body.iterchildren():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "p":
            para = Paragraph(el, doc)
            text = para.text.strip()
            style = (para.style.name if para.style is not None else "") or ""
            if text and (style.startswith("Heading") or style == "Title"):
                flush()
                pos += 1
                heading = text
                lines.append(text)
            elif text:
                if pos == 0:
                    pos = 1
                lines.append(text)
        elif tag == "tbl":
            table = Table(el, doc)
            for row in table.rows:
                cells = [c.text.strip() for c in row.cells]
                if any(cells):
                    if pos == 0:
                        pos = 1
                    lines.append(" | ".join(cells))
    flush()
    return blocks


def read_notebook(path: Path) -> list[Block]:
    nb = json.loads(path.read_text(encoding="utf-8", errors="ignore"))
    blocks = []
    for i, cell in enumerate(nb.get("cells", []), start=1):
        src = cell.get("source", "")
        src = "".join(src) if isinstance(src, list) else str(src)
        src = src.strip()
        if not src:
            continue
        if cell.get("cell_type") == "code":
            out = []
            for o in cell.get("outputs", []) or []:
                t = o.get("text") or (o.get("data") or {}).get("text/plain") or ""
                out.append("".join(t) if isinstance(t, list) else str(t))
            text = "Code:\n" + src
            output = _clean("\n".join(out))[:400]
            if output:
                text += "\nOutput:\n" + output
            blocks.append(Block(i, text))
        else:
            blocks.append(Block(i, _clean(src), _first_line(src) if src.lstrip().startswith("#") else ""))
    return blocks


def read_text(path: Path) -> list[Block]:
    """Markdown or plain text: a new section starts at every '#' heading (or every blank-line paragraph group)."""
    raw = path.read_text(encoding="utf-8", errors="ignore")
    blocks: list[Block] = []
    heading, lines, pos = "", [], 0
    for line in raw.splitlines():
        if re.match(r"^#{1,6}\s+\S", line):
            text = _clean("\n".join(lines))
            if text:
                blocks.append(Block(max(pos, 1), text, heading))
            pos += 1
            heading = line.lstrip("#").strip()
            lines = [line]
        else:
            lines.append(line)
    text = _clean("\n".join(lines))
    if text:
        blocks.append(Block(max(pos, 1), text, heading))
    return blocks


READERS = {"pdf": (read_pdf, "page"), "docx": (read_docx, "section"), "notebook": (read_notebook, "cell"),
           "text": (read_text, "section")}


# ---------------- chunking ----------------
def _split_long(text: str, limit: int = MAX_CHARS) -> list[str]:
    if len(text) <= limit:
        return [text]
    parts, cur = [], ""
    for piece in re.split(r"(?<=[.!?])\s+|\n\n", text):
        if cur and len(cur) + len(piece) + 1 > TARGET_CHARS:
            parts.append(cur)
            cur = ""
        while len(piece) > limit:  # one giant sentence / code block
            parts.append(piece[:limit])
            piece = piece[limit:]
        cur = f"{cur} {piece}".strip() if cur else piece
    if cur:
        parts.append(cur)
    return parts


def build_document_chunks(lecture_id: str, blocks: list[Block], unit: str) -> list[Chunk]:
    """Join small neighboring blocks, split big ones. A heading always starts a new chunk."""
    groups: list[dict] = []
    for b in blocks:
        for text in _split_long(b.text):
            cur = groups[-1] if groups else None
            starts_new = (cur is None or bool(b.heading and b.pos != cur["end"])
                          or len(cur["text"]) + len(text) > TARGET_CHARS)
            if starts_new:
                groups.append({"start": b.pos, "end": b.pos, "text": text, "heading": b.heading})
            else:
                cur["text"] += "\n" + text
                cur["end"] = b.pos
                cur["heading"] = cur["heading"] or b.heading
    return [
        Chunk(id=f"{lecture_id}_{i:03d}", lecture_id=lecture_id, text=g["text"], slide_text=g["heading"],
              start=float(g["start"]), end=float(g["end"]), unit=unit)
        for i, g in enumerate(groups, start=1)
    ]


# ---------------- pipeline ----------------
def ingest_document(path: Path, lecture_id: str, title: str | None = None, log=print) -> int:
    from .ingest import _set_status

    kind = DOCUMENT_TYPES.get(path.suffix.lower())
    if not kind:
        raise ValueError(f"Unsupported document type: {path.suffix}")
    reader, unit = READERS[kind]
    d = lecture_dir(lecture_id)
    d.mkdir(parents=True, exist_ok=True)
    target = d / f"document{path.suffix.lower()}"
    if path.resolve() != target.resolve():
        shutil.copy2(path, target)
    title = title or path.stem
    _set_status(lecture_id, title=title, kind="document", type=kind, unit=unit, file=target.name,
                status="extracting", error=None)
    try:
        t0 = time.time()
        log("1/3 Reading the document...")
        blocks = reader(target)
        if not blocks:
            raise RuntimeError("No text found in this file.")
        _set_status(lecture_id, status="chunking", length=max(b.pos for b in blocks))
        log("2/3 Building chunks...")
        chunks = build_document_chunks(lecture_id, blocks, unit)
        log(f"    {len(chunks)} chunks")
        _set_status(lecture_id, status="labeling")
        log("3/3 Labeling topics with the LLM...")
        label_concepts(chunks, title)
        save_chunks(lecture_id, chunks)
        _set_status(lecture_id, status="ready")
        log(f"Done in {time.time() - t0:.0f}s.")
        return len(chunks)
    except Exception as exc:
        _set_status(lecture_id, status="error", error=str(exc)[:500])
        raise


def main() -> None:
    import argparse

    from ..store import set_lecture_subject, slugify

    p = argparse.ArgumentParser(description="Ingest a PDF, Word, notebook or text file")
    p.add_argument("file", type=Path)
    p.add_argument("--id", default=None)
    p.add_argument("--title", default=None)
    p.add_argument("--subject", default=None)
    a = p.parse_args()
    lecture_id = a.id or slugify(a.file.stem)
    if a.subject:
        lecture_dir(lecture_id).mkdir(parents=True, exist_ok=True)
        set_lecture_subject(lecture_id, a.subject)
    ingest_document(a.file, lecture_id, a.title)


if __name__ == "__main__":
    main()
