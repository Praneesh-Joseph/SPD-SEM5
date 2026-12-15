import React, { useState } from "react";
import { conceptsForLecture, fmtStart, MATERIAL_TYPES, masteryLevel, pct } from "../api.js";
import AskPanel from "../components/AskPanel.jsx";
import DocumentViewer from "../components/DocumentViewer.jsx";
import NextBanner from "../components/NextBanner.jsx";
import VideoPlayer from "../components/VideoPlayer.jsx";

function Welcome({ go, onClose }) {
  return (
    <div className="card welcome">
      <div className="card-head">
        <h3>How to use Lecture Tutor</h3>
        <button className="link" onClick={onClose}>Hide</button>
      </div>
      <ol className="steps">
        <li><strong>Add material to a subject.</strong> On the <a href="#/lectures" onClick={(e) => { e.preventDefault(); go("lectures"); }}>Materials</a> page, add a YouTube link, a video, a PDF, a Word file or a notebook. It is split into topics automatically.</li>
        <li><strong>Study and ask.</strong> Pick the subject here, then ask questions. Every answer links to the exact timestamp or page.</li>
        <li><strong>Practice.</strong> Each subject has its own quizzes. The tutor tracks what you know and suggests what to study next.</li>
      </ol>
    </div>
  );
}

export default function StudyPage({ lectures, subjects, subject, setSubject, lectureId, setLectureId, concepts, next,
                                    seek, seekTo, practice, studentId, messages, setMessages, go, showWelcome,
                                    hideWelcome }) {
  const [time, setTime] = useState(0);
  const lecture = lectures.find((l) => l.id === lectureId);
  const chapters = conceptsForLecture(concepts, lectureId);
  const ready = lectures.filter((l) => l.status === "ready" && (!subject || l.subject === subject));
  const withMaterials = subjects.filter((s) => lectures.some((l) => l.subject === s.name && l.status === "ready"));
  const isDoc = lecture?.kind === "document";

  const currentIdx = chapters.findIndex((c) => c.segments.some((s) => time >= s.start && (isDoc ? time <= s.end : time < s.end)));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          {subject && <span className="eyebrow">Studying</span>}
          <h1>{subject || "Study"}</h1>
          <p className="muted">
            {isDoc ? "Read the material, jump to any topic, and ask questions." : "Watch the lecture, jump to any topic, and ask questions."}
          </p>
        </div>
        <div className="head-selects">
          <label className="select">
            <span>Subject</span>
            <select value={subject} onChange={(e) => setSubject(e.target.value)}>
              <option value="">All subjects</option>
              {withMaterials.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
            </select>
          </label>
          <label className="select">
            <span>Material</span>
            <select value={lectureId || ""} onChange={(e) => setLectureId(e.target.value)}>
              {ready.length === 0 && <option value="">No materials yet</option>}
              {ready.map((l) => (
                <option key={l.id} value={l.id}>{l.title} ({MATERIAL_TYPES[l.type] || l.type})</option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {showWelcome && <Welcome go={go} onClose={hideWelcome} />}
      <NextBanner next={next} seekTo={seekTo} practice={practice} />

      <div className="study-grid">
        <div className="study-main">
          {isDoc ? (
            <DocumentViewer lecture={lecture} seek={seek} onTime={setTime} />
          ) : (
            <VideoPlayer lecture={lecture} seek={seek} chapters={chapters} onTime={setTime} />
          )}
          <div className="card">
            <div className="card-head">
              <h3>{isDoc ? "Topics in this document" : "Chapters"}</h3>
              <span className="muted small">
                {chapters.length} topics
                {subject && <> · <a href={`#/practice/${encodeURIComponent(subject)}`} onClick={(e) => { e.preventDefault(); go("practice", subject); }}>practice {subject}</a></>}
              </span>
            </div>
            {chapters.length === 0 && <p className="muted">This material has no topics yet.</p>}
            <ul className="chapters">
              {chapters.map((c, i) => {
                const level = masteryLevel(c);
                const s = c.segments[0];
                return (
                  <li key={c.name} className={i === currentIdx ? "current" : ""}>
                    <button className="chapter-time" onClick={() => seekTo(s.lecture_id, s.start, s.end)}>
                      {fmtStart(s)}
                    </button>
                    <button className="chapter-name" onClick={() => seekTo(s.lecture_id, s.start, s.end)}>
                      {c.name}
                      {c.segments.length > 1 && <span className="muted small"> · {c.segments.length} parts</span>}
                    </button>
                    <span className={`pill ${level.key}`} title={level.label}>{c.attempts ? pct(c.mastery) : "new"}</span>
                    <button className="chip ghost" onClick={() => practice(c.name)}>Practice</button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
        <AskPanel studentId={studentId} onSeek={seekTo} messages={messages} setMessages={setMessages}
          suggestions={chapters.map((c) => c.name)} subject={subject} />
      </div>
    </div>
  );
}
