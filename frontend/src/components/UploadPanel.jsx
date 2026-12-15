import React, { useEffect, useState } from "react";
import { api, UNCATEGORIZED } from "../api.js";

const LABELS = {
  queued: "Queued",
  downloading: "Downloading from YouTube",
  transcribing: "Transcribing speech (slowest step)",
  reading_slides: "Reading slides",
  extracting: "Reading the document",
  chunking: "Splitting into chunks",
  labeling: "Finding topics with the local model",
  ready: "Ready",
  error: "Failed",
};

const MODES = [
  { id: "youtube", label: "YouTube" },
  { id: "video", label: "Video file" },
  { id: "document", label: "Document" },
];

const DOC_ACCEPT = ".pdf,.docx,.ipynb,.md,.txt";
const NEW = "__new__";

// Add a learning material to a subject: a YouTube link, a video file, or a document
// (PDF, Word, Jupyter notebook, Markdown, text). The backend processes it in the background.
export default function UploadPanel({ subjects, defaultSubject, onReady, go }) {
  const named = subjects.filter((s) => s.name !== UNCATEGORIZED);
  const [mode, setMode] = useState("youtube");
  const [url, setUrl] = useState("");
  const [useCaptions, setUseCaptions] = useState(false);
  const [file, setFile] = useState(null);
  const [fileKey, setFileKey] = useState(0);
  const [lectureId, setLectureId] = useState("");
  const [title, setTitle] = useState("");
  const [subjectChoice, setSubjectChoice] = useState("");
  const [newSubject, setNewSubject] = useState("");
  const [job, setJob] = useState(null);
  const [error, setError] = useState("");

  // start on the subject being viewed, or on "new subject" when there are none yet.
  // Subjects load after the first render, so keep following them until the user picks one.
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    if (picked && subjectChoice !== NEW && named.some((s) => s.name === subjectChoice)) return;
    if (picked && subjectChoice === NEW) return;
    if (defaultSubject && named.some((s) => s.name === defaultSubject)) setSubjectChoice(defaultSubject);
    else if (named.length) setSubjectChoice(named[0].name);
    else setSubjectChoice(NEW);
  }, [subjects, defaultSubject]);

  const reset = () => {
    setUrl("");
    setFile(null);
    setFileKey((k) => k + 1);
    setLectureId("");
    setTitle("");
  };

  useEffect(() => {
    if (!job || job.status === "ready" || job.status === "error") return;
    const t = setInterval(async () => {
      try {
        const s = await api.lectureStatus(job.id);
        setJob((j) => ({ ...j, ...s }));
        if (s.status === "ready") {
          reset();
          onReady(s.id);
        }
        if (s.status === "error") onReady(null);
      } catch {}
    }, 3000);
    return () => clearInterval(t);
  }, [job]);

  const subject = subjectChoice === NEW ? newSubject.trim() : subjectChoice;

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (!subject) return setError("Choose a subject or type a name for a new one.");
    try {
      let res;
      if (mode === "youtube") {
        if (!url.trim()) return setError("Paste a YouTube link.");
        res = await api.youtube(url.trim(), lectureId.trim(), title.trim(), useCaptions, subject);
      } else {
        if (!file) return setError(mode === "video" ? "Choose a video file." : "Choose a PDF, Word, notebook or text file.");
        res = await api.upload(file, lectureId.trim(), title.trim(), subject);
      }
      setJob({ ...res, subject: res.subject || subject });
      if (subjectChoice === NEW) {
        setSubjectChoice(res.subject || subject);
        setNewSubject("");
      }
      onReady(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const busy = job && !["ready", "error"].includes(job.status);
  const autoId = mode === "youtube" ? "from the video" : "from the file name";

  return (
    <form className="card upload" onSubmit={submit}>
      <div className="card-head"><h3>Add learning material</h3></div>

      <label>
        Subject
        <select value={subjectChoice} onChange={(e) => { setSubjectChoice(e.target.value); setPicked(true); }}>
          {named.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
          <option value={NEW}>+ New subject…</option>
        </select>
      </label>
      {subjectChoice === NEW && (
        <label>
          New subject name
          <input value={newSubject} onChange={(e) => setNewSubject(e.target.value)} placeholder="Machine Learning"
            autoFocus={named.length > 0} />
        </label>
      )}

      <div className="segmented">
        {MODES.map((m) => (
          <button key={m.id} type="button" className={mode === m.id ? "active" : ""}
            onClick={() => { setMode(m.id); setFile(null); setFileKey((k) => k + 1); }}>
            {m.label}
          </button>
        ))}
      </div>

      {mode === "youtube" && (
        <>
          <label>
            YouTube link
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=..." />
          </label>
          <label className="check">
            <input type="checkbox" checked={useCaptions} onChange={(e) => setUseCaptions(e.target.checked)} />
            Use YouTube captions instead of Whisper (much faster, usually less accurate)
          </label>
        </>
      )}
      {mode === "video" && (
        <label>
          Video file
          <input key={fileKey} type="file" accept="video/*" onChange={(e) => setFile(e.target.files[0])} />
        </label>
      )}
      {mode === "document" && (
        <label>
          Document <span className="muted small">PDF, Word (.docx), Jupyter notebook (.ipynb), Markdown or text</span>
          <input key={fileKey} type="file" accept={DOC_ACCEPT} onChange={(e) => setFile(e.target.files[0])} />
        </label>
      )}

      <label>
        <span>Title <span className="muted">(optional, {mode === "youtube" ? "uses the video title" : "uses the file name"})</span></span>
        <input value={title} onChange={(e) => setTitle(e.target.value)}
          placeholder={mode === "document" ? "Week 3 notes: Backpropagation" : "Lecture 1: Gradient Descent"} />
      </label>
      <details className="more">
        <summary className="muted small">More options</summary>
        <label>
          <span>Short id <span className="muted">(optional, made {autoId})</span></span>
          <input value={lectureId} onChange={(e) => setLectureId(e.target.value)} placeholder="lec1" />
        </label>
      </details>

      <button className="primary" type="submit" disabled={busy}>
        {mode === "youtube" ? "Download and process" : "Upload and process"}
      </button>
      <p className="muted small">
        Everything runs on this computer. Documents take a minute or two. A one-hour video takes several minutes with Whisper.
      </p>
      {error && <p className="error">{error}</p>}
      {job && (
        <div className={job.status === "error" ? "error" : "status"}>
          {busy && <span className="spinner" />}
          {LABELS[job.status] || job.status}
          {job.error ? `: ${job.error}` : ""}
          {job.status === "ready" && (
            <div className="upload-done">
              <span className="muted">Added to {job.subject}.</span>
              <button type="button" className="secondary" onClick={() => go("practice", job.subject)}>
                Practice {job.subject}
              </button>
              <button type="button" className="link" onClick={() => go("study", job.subject)}>Study it</button>
            </div>
          )}
        </div>
      )}
    </form>
  );
}
