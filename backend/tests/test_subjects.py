"""Subjects and document materials (PDF, Word, notebook, Markdown)."""
import json
import time

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.rag.documents import Block, build_document_chunks, read_docx, read_notebook, read_pdf, read_text


def make_pdf(pages: list[str]) -> bytes:
    """A tiny valid PDF with one line of text per page (no PDF library needed)."""
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", None, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for text in pages:
        stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
        objs.append(f"<< /Length {len(stream)} >>\nstream\n{stream.decode()}\nendstream")
        content = len(objs)
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> "
                    f"/Contents {content} 0 R >>")
        kids.append(f"{len(objs)} 0 R")
    objs[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>"
    out, offsets = b"%PDF-1.4\n", []
    for i, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{body}\nendobj\n".encode()
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return out


def make_docx(path):
    import docx

    d = docx.Document()
    d.add_heading("Backpropagation", level=1)
    d.add_paragraph("Backpropagation computes gradients layer by layer using the chain rule.")
    d.add_heading("Activation functions", level=1)
    d.add_paragraph("ReLU passes positive values and zeroes negative ones.")
    t = d.add_table(rows=1, cols=2)
    t.rows[0].cells[0].text, t.rows[0].cells[1].text = "sigmoid", "squashes to 0..1"
    d.save(path)


NOTEBOOK = {"cells": [
    {"cell_type": "markdown", "source": ["# K-means clustering\n", "Groups points around centroids."]},
    {"cell_type": "code", "source": "from sklearn.cluster import KMeans\nKMeans(3).fit(X)",
     "outputs": [{"output_type": "stream", "text": ["inertia 12.5\n"]}]},
    {"cell_type": "markdown", "source": "## Choosing k\nUse the elbow method."},
], "metadata": {}, "nbformat": 4, "nbformat_minor": 5}


def test_readers(tmp_path):
    pdf = tmp_path / "a.pdf"
    pdf.write_bytes(make_pdf(["Gradient descent minimizes loss", "Learning rate controls step size"]))
    blocks = read_pdf(pdf)
    assert [b.pos for b in blocks] == [1, 2] and "Learning rate" in blocks[1].text

    doc = tmp_path / "a.docx"
    make_docx(doc)
    blocks = read_docx(doc)
    assert [b.heading for b in blocks] == ["Backpropagation", "Activation functions"]
    assert "sigmoid | squashes" in blocks[1].text

    nb = tmp_path / "a.ipynb"
    nb.write_text(json.dumps(NOTEBOOK))
    blocks = read_notebook(nb)
    assert [b.pos for b in blocks] == [1, 2, 3]
    assert blocks[0].heading == "K-means clustering" and "inertia 12.5" in blocks[1].text

    md = tmp_path / "a.md"
    md.write_text("intro line\n# Part one\nalpha\n# Part two\nbeta\n")
    assert [b.heading for b in read_text(md)] == ["", "Part one", "Part two"]


def test_chunks_start_at_headings_and_keep_unit():
    blocks = [Block(1, "a" * 100, "One"), Block(2, "b" * 100), Block(3, "c" * 100, "Two")]
    chunks = build_document_chunks("doc", blocks, "page")
    assert [(c.start, c.end, c.slide_text) for c in chunks] == [(1, 2, "One"), (3, 3, "Two")]
    assert all(c.unit == "page" for c in chunks)
    big = build_document_chunks("doc", [Block(4, "word. " * 1000)], "page")
    assert len(big) > 1 and all(c.start == 4 for c in big)


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def _wait_ready(client, lecture_id):
    for _ in range(100):
        s = client.get(f"/lectures/{lecture_id}/status").json()
        if s["status"] in ("ready", "error"):
            return s
        time.sleep(0.1)
    raise AssertionError("ingest did not finish")


def test_subject_workflow(client, tmp_path):
    assert client.post("/subjects", json={"name": "  Deep   Learning "}).json()["name"] == "Deep Learning"
    assert client.post("/subjects", json={"name": "deep learning"}).json()["name"] == "Deep Learning"

    pdf = make_pdf(["Backpropagation uses the chain rule to compute gradients", "Dropout prevents overfitting"])
    r = client.post("/lectures/upload", files={"file": ("Week 1 Notes.pdf", pdf, "application/pdf")},
                    data={"subject": "Deep Learning"})
    assert r.status_code == 200, r.text
    lid = r.json()["id"]
    assert lid == "week-1-notes"
    assert _wait_ready(client, lid)["status"] == "ready"

    lec = next(l for l in client.get("/lectures").json() if l["id"] == lid)
    assert (lec["subject"], lec["kind"], lec["type"], lec["unit"], lec["title"]) == \
           ("Deep Learning", "document", "pdf", "page", "Week 1 Notes")
    subjects = {s["name"]: s["materials"] for s in client.get("/subjects").json()}
    assert subjects["Deep Learning"] == 1 and subjects["Uncategorized"] >= 1  # the demo has no subject

    # topics, recommendations and answers can be limited to one subject
    dl = client.get("/concepts", params={"subject": "Deep Learning", "student_id": "s1"}).json()
    assert dl and all(c["subjects"] == ["Deep Learning"] and c["segments"][0]["unit"] == "page" for c in dl)
    everything = client.get("/concepts").json()
    assert len(everything) > len(dl)
    nxt = client.post("/next", json={"student_id": "s1", "subject": "Deep Learning"}).json()
    assert nxt["concept"] in {c["name"] for c in dl} and '"Deep Learning"' in nxt["reason"]
    ans = client.post("/ask", json={"question": "How are gradients computed?", "subject": "Deep Learning"}).json()
    assert all(c["lecture_id"] == lid and c["unit"] == "page" for c in ans["citations"])

    chunks = client.get(f"/lectures/{lid}/chunks").json()
    assert chunks[0]["start"] == 1 and "chain rule" in chunks[0]["text"]
    assert client.get(f"/media/{lid}").content.startswith(b"%PDF")

    # a subject with materials cannot be deleted; move the material out first
    assert client.delete("/subjects/Deep Learning").status_code == 409
    assert client.post(f"/lectures/{lid}/subject", json={"subject": "Neural Nets"}).json()["subject"] == "Neural Nets"
    assert client.delete("/subjects/Deep Learning").status_code == 200
    assert "Deep Learning" not in {s["name"] for s in client.get("/subjects").json()}

    # a second upload of the same file name gets a new id instead of overwriting
    r2 = client.post("/lectures/upload", files={"file": ("Week 1 Notes.pdf", pdf, "application/pdf")})
    assert r2.json()["id"] == "week-1-notes-2"
    _wait_ready(client, "week-1-notes-2")


def test_upload_rejects_unknown_types(client):
    r = client.post("/lectures/upload", files={"file": ("x.exe", b"MZ", "application/octet-stream")})
    assert r.status_code == 400 and ".pdf" in r.json()["detail"]
