import React, { useEffect, useRef, useState } from "react";
import { api, fmtLoc, MATERIAL_TYPES } from "../api.js";

// Shows a document (PDF, Word, notebook, text) as its extracted sections, with a topic tag on each.
// Jumping to a page/section/cell scrolls to it and highlights it, like seeking in a video.
export default function DocumentViewer({ lecture, seek, onTime }) {
  const [chunks, setChunks] = useState([]);
  const [error, setError] = useState("");
  const [active, setActive] = useState(null);
  const refs = useRef({});
  const boxRef = useRef(null);

  useEffect(() => {
    setChunks([]);
    setError("");
    setActive(null);
    api.lectureChunks(lecture.id).then(setChunks).catch((e) => setError(e.message));
  }, [lecture.id]);

  useEffect(() => {
    if (!seek || seek.lectureId !== lecture.id || !chunks.length) return;
    const hit = chunks.find((c) => seek.start >= c.start && seek.start <= c.end) ||
      chunks.find((c) => c.start >= seek.start) || chunks[chunks.length - 1];
    setActive(hit.id);
    onTime?.(hit.start);
    const el = refs.current[hit.id];
    const box = boxRef.current;
    if (el && box) box.scrollTo({ top: el.offsetTop - box.offsetTop - 8, behavior: "smooth" });
  }, [seek, chunks, lecture.id]);

  const pick = (c) => {
    setActive(c.id);
    onTime?.(c.start);
  };

  return (
    <div className="player doc-viewer">
      <div className="doc-bar">
        <span className={`type-tag document`}>{MATERIAL_TYPES[lecture.type] || "Document"}</span>
        <span className="muted small">{chunks.length} sections</span>
        <span className="spacer" />
        {lecture.has_file && (
          <a className="chip ghost" href={api.mediaUrl(lecture.id)} target="_blank" rel="noreferrer">Open original</a>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="doc-body" ref={boxRef}>
        {!error && chunks.length === 0 && <p className="muted">Loading…</p>}
        {chunks.map((c) => (
          <article key={c.id} ref={(el) => (refs.current[c.id] = el)}
            className={`doc-section ${active === c.id ? "active" : ""}`} onClick={() => pick(c)}>
            <div className="doc-section-head">
              <span className="eyebrow">{fmtLoc(c)}</span>
              {c.concept && <span className="pill">{c.concept}</span>}
            </div>
            <div className={`doc-text ${c.text.startsWith("Code:") ? "code" : ""}`}>{c.text}</div>
          </article>
        ))}
      </div>
    </div>
  );
}
