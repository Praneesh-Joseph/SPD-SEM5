import React, { useEffect, useState } from "react";
import { api, fmtStart, fmtTime, MATERIAL_TYPES, UNCATEGORIZED } from "../api.js";
import UploadPanel from "../components/UploadPanel.jsx";

const STATUS = {
  queued: "Queued",
  downloading: "Downloading",
  transcribing: "Transcribing",
  reading_slides: "Reading slides",
  extracting: "Reading",
  chunking: "Chunking",
  labeling: "Finding topics",
  ready: "Ready",
  error: "Failed",
  missing: "No data",
};

// Rename a topic, or type another topic's exact name to merge the two.
function TopicEditor({ lectureId, studentId, onChanged }) {
  const [topics, setTopics] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [error, setError] = useState("");

  const load = () => api.concepts(studentId, lectureId).then(setTopics).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [lectureId]);

  const save = async (oldName) => {
    const newName = (drafts[oldName] || "").trim();
    if (!newName || newName === oldName) return;
    try {
      await api.rename(oldName, newName);
      setDrafts((d) => ({ ...d, [oldName]: undefined }));
      await load();
      onChanged();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="topic-editor">
      <p className="muted small">
        Topic names were chosen by the local model. Fix any that are wrong. To merge two topics, type the other
        topic's exact name. Changes apply to every material that uses the topic.
      </p>
      {error && <p className="error">{error}</p>}
      <ul>
        {topics.map((t) => (
          <li key={t.name}>
            <span className="muted small">{fmtStart(t.segments[0])}</span>
            <input value={drafts[t.name] ?? t.name} onChange={(e) => setDrafts({ ...drafts, [t.name]: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && save(t.name)} />
            <button className="secondary" disabled={!drafts[t.name] || drafts[t.name] === t.name} onClick={() => save(t.name)}>
              Save
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function sizeLabel(lec) {
  if (lec.kind === "video") return lec.duration ? fmtTime(lec.duration) : "";
  if (!lec.length) return "";
  const unit = lec.unit === "page" ? "page" : lec.unit === "cell" ? "cell" : "section";
  return `${lec.length} ${unit}${lec.length === 1 ? "" : "s"}`;
}

function LectureCard({ lec, studentId, subjects, onOpen, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState("");
  const busy = !["ready", "error", "missing"].includes(lec.status);

  const remove = async () => {
    setDeleting(true);
    setActionError("");
    try {
      await api.deleteLecture(lec.id);
      onChanged();
    } catch (e) {
      setActionError(`Delete failed: ${e.message}`);
      setDeleting(false);
      setConfirm(false);
    }
  };

  const move = async (subject) => {
    if (!subject || subject === lec.subject) return;
    try {
      await api.moveLecture(lec.id, subject);
      onChanged();
    } catch (e) {
      setActionError(`Move failed: ${e.message}`);
    }
  };

  const meta = [MATERIAL_TYPES[lec.type] || lec.type, sizeLabel(lec)];
  if (lec.status === "ready") meta.push(`${lec.topics} topics`);

  return (
    <div className="card lecture">
      <div className="lecture-top">
        <div>
          <h3>{lec.title}</h3>
          <p className="muted small">
            <span className={`type-tag ${lec.kind}`}>{meta[0]}</span>
            {meta.slice(1).filter(Boolean).map((m) => ` · ${m}`)}
            {lec.source_url && <> · <a href={lec.source_url} target="_blank" rel="noreferrer">source</a></>}
          </p>
        </div>
        <span className={`pill ${lec.status === "ready" ? "high" : lec.status === "error" ? "low" : "mid"}`}>
          {busy && <span className="spinner" />}
          {STATUS[lec.status] || lec.status}
        </span>
      </div>
      {lec.error && <p className="error small">{lec.error}</p>}
      {actionError && <p className="error small">{actionError}</p>}
      <div className="lecture-actions">
        {lec.status === "ready" && <button className="primary" onClick={() => onOpen(lec.id)}>Open</button>}
        {lec.status === "ready" && (
          <button className="secondary" onClick={() => setEditing(!editing)}>{editing ? "Done editing" : "Edit topics"}</button>
        )}
        {lec.status === "ready" && (
          <button className="secondary" title="Ask the local model to choose the topics again. Practice questions for these topics are written again."
            onClick={async () => { await api.relabel(lec.id); setEditing(false); onChanged(); }}>
            Find topics again
          </button>
        )}
        <span className="spacer" />
        <label className="inline move" title="Move to another subject">
          <select value="" onChange={(e) => move(e.target.value)} aria-label="Move to subject">
            <option value="">Move to…</option>
            {subjects.filter((s) => s.name !== lec.subject && s.name !== UNCATEGORIZED).map((s) => (
              <option key={s.name} value={s.name}>{s.name}</option>
            ))}
          </select>
        </label>
        {!busy && (confirm ? (
          <>
            <span className="small muted">Delete this material?</span>
            <button className="danger" onClick={remove} disabled={deleting}>
              {deleting ? "Deleting…" : "Delete"}
            </button>
            <button className="link" onClick={() => setConfirm(false)} disabled={deleting}>Cancel</button>
          </>
        ) : (
          <button className="link danger-link" onClick={() => setConfirm(true)}>Delete</button>
        ))}
      </div>
      {editing && <TopicEditor lectureId={lec.id} studentId={studentId} onChanged={onChanged} />}
    </div>
  );
}

function SubjectGroup({ name, items, studentId, subjects, openLecture, refresh, go }) {
  const [error, setError] = useState("");
  const ready = items.filter((l) => l.status === "ready").length;
  const topics = items.reduce((n, l) => n + (l.topics || 0), 0);

  const removeSubject = async () => {
    try {
      await api.deleteSubject(name);
      refresh();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <section className="subject-group">
      <div className="subject-head">
        <div>
          <h2>{name}</h2>
          <p className="muted small">
            {items.length} material{items.length === 1 ? "" : "s"}
            {items.length > 0 && ` · ${ready} ready · ${topics} topics`}
          </p>
        </div>
        <div className="subject-actions">
          {ready > 0 && <button className="secondary" onClick={() => go("study", name)}>Study</button>}
          {ready > 0 && <button className="primary" onClick={() => go("practice", name)}>Practice</button>}
          {items.length === 0 && name !== UNCATEGORIZED && (
            <button className="link danger-link" onClick={removeSubject}>Remove empty subject</button>
          )}
        </div>
      </div>
      {error && <p className="error small">{error}</p>}
      {items.length === 0 && <p className="muted small empty-subject">No materials yet. Add one with the form.</p>}
      {items.map((l) => (
        <LectureCard key={l.id} lec={l} studentId={studentId} subjects={subjects} onOpen={openLecture} onChanged={refresh} />
      ))}
    </section>
  );
}

export default function LecturesPage({ lectures, subjects, subject, refresh, openLecture, studentId, go }) {
  const groups = subjects.map((s) => ({ name: s.name, items: lectures.filter((l) => l.subject === s.name) }));
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Materials</h1>
          <p className="muted">
            Add videos, PDFs, Word documents and notebooks to a subject. Each subject gets its own practice and progress.
          </p>
        </div>
      </header>
      <div className="lectures-grid">
        <div className="lecture-list">
          {groups.length === 0 && <p className="muted">No materials yet. Create a subject and add the first one.</p>}
          {groups.map((g) => (
            <SubjectGroup key={g.name} {...g} studentId={studentId} subjects={subjects} openLecture={openLecture}
              refresh={refresh} go={go} />
          ))}
        </div>
        <UploadPanel subjects={subjects} defaultSubject={subject} onReady={() => refresh()} go={go} />
      </div>
    </div>
  );
}
