export const API = import.meta.env?.VITE_API_URL || "/api";
async function request(path, options = {}) {
  const res = await fetch(`${API}${path}`, options);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = (await res.json()).detail || detail;
    } catch {}
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return res.json();
}

const post = (path, body = {}) =>
  request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const q = encodeURIComponent;

export const api = {
  health: () => request("/health"),
  lectures: () => request("/lectures"),
  lectureStatus: (id) => request(`/lectures/${id}/status`),
  deleteLecture: (id) => request(`/lectures/${id}`, { method: "DELETE" }),
  lectureChunks: (id) => request(`/lectures/${id}/chunks`),
  moveLecture: (id, subject) => post(`/lectures/${id}/subject`, { subject }),
  relabel: (id) => post(`/lectures/${id}/relabel`),
  subjects: () => request("/subjects"),
  createSubject: (name) => post("/subjects", { name }),
  deleteSubject: (name) => request(`/subjects/${q(name)}`, { method: "DELETE" }),
  concepts: (studentId, lectureId) =>
    request(`/concepts?student_id=${q(studentId)}${lectureId ? `&lecture_id=${q(lectureId)}` : ""}`),
  rename: (oldName, newName) => post("/concepts/rename", { old: oldName, new: newName }),
  ask: (question, studentId, verify, history = [], subject = null) =>
    post("/ask", { question, student_id: studentId, verify, history, subject: subject || null }),
  quiz: (concept, n, studentId) => post("/quiz", { concept, n, student_id: studentId }),
  checkinQuiz: (lectureId, start, end, n = 1, options = {}) =>
    request("/quiz/checkin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lecture_id: lectureId, start, end, n }),
      ...options,
    }),
  answer: (studentId, questionId, choice) => post("/answer", { student_id: studentId, question_id: questionId, choice }),
  next: (studentId, subject = null) => post("/next", { student_id: studentId, subject: subject || null }),
  transcribe: (blob, options = {}) => {
    const form = new FormData();
    form.append("audio", blob, "question.webm");
    return request("/voice/transcribe", { method: "POST", body: form, ...options });
  },
  speak: async (text, options = {}) => {
    const res = await fetch(`${API}/voice/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      ...options,
    });
    if (!res.ok) {
      let detail = res.statusText;
      try {
        detail = (await res.json()).detail || detail;
      } catch {}
      throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
    }
    return res.blob();
  },
  upload: (file, lectureId, title, subject) => {
    const form = new FormData();
    form.append("file", file);
    form.append("lecture_id", lectureId || "");
    form.append("title", title || "");
    form.append("subject", subject || "");
    return request("/lectures/upload", { method: "POST", body: form });
  },
  youtube: (url, lectureId, title, useCaptions, subject) =>
    post("/lectures/youtube", { url, lecture_id: lectureId || null, title: title || null, use_captions: useCaptions,
                                subject: subject || null }),
  progress: (studentId) => request(`/progress/${q(studentId)}`),
  mediaUrl: (lectureId) => `${API}/media/${lectureId}`,

  labBkt: () => request("/lab/bkt"),
  labBktFit: (source, students) => post("/lab/bkt/fit", { source, students }),
  labBktApply: () => post("/lab/bkt/apply"),
  labBktReset: () => post("/lab/bkt/reset"),
  labEmbeddings: () => request("/lab/embeddings"),
  labEmbeddingsTrain: (epochs) => post("/lab/embeddings/train", { epochs }),
  labEmbeddingsUse: (model) => post("/lab/embeddings/use", { model }),
};

export function fmtTime(seconds) {
  const s = Math.round(seconds || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// Where a segment is. Videos: "3:10 to 4:25". Documents count pages, sections or notebook cells.
export function fmtLoc(seg) {
  if (!seg) return "";
  if (!seg.unit) return `${fmtTime(seg.start)} to ${fmtTime(seg.end)}`;
  const a = Math.round(seg.start);
  const b = Math.round(seg.end ?? seg.start);
  return a === b ? `${seg.unit} ${a}` : `${seg.unit}s ${a} to ${b}`;
}

// Short start position for lists: "3:10" or "p. 4" / "§ 2" / "cell 7".
export function fmtStart(seg) {
  if (!seg) return "";
  if (!seg.unit) return fmtTime(seg.start);
  const n = Math.round(seg.start);
  return { page: `p. ${n}`, section: `§ ${n}`, cell: `cell ${n}` }[seg.unit] || `${seg.unit} ${n}`;
}

export const verbFor = (seg) => (seg?.unit ? "Read" : "Watch");

export const MATERIAL_TYPES = {
  youtube: "YouTube",
  video: "Video",
  pdf: "PDF",
  docx: "Word",
  notebook: "Notebook",
  text: "Text",
};

export const UNCATEGORIZED = "Uncategorized";

export const pct = (v) => `${Math.round((v ?? 0) * 100)}%`;

export function masteryLevel(c) {
  if (!c.attempts) return { key: "new", label: "Not started" };
  if ((c.mastery ?? 0) >= 0.95) return { key: "high", label: "Mastered" };
  if ((c.mastery ?? 0) >= 0.6) return { key: "mid", label: "Almost there" };
  return { key: "low", label: "Needs practice" };
}

// Topics that belong to a subject (a topic can appear in more than one).
export const conceptsForSubject = (concepts, subject) =>
  subject ? concepts.filter((c) => (c.subjects || []).includes(subject)) : concepts;

// Mastery to show. Before any practice, BKT's value is only its starting guess (p_init, 20% by default),
// not something measured, so an unpracticed topic counts as 0.
export const shownMastery = (c) => (c.attempts ? c.mastery ?? 0 : 0);

// Masteries of every topic averaged, unpracticed topics counting as 0.
export function averageMastery(concepts) {
  if (!concepts.length) return 0;
  return concepts.reduce((sum, c) => sum + shownMastery(c), 0) / concepts.length;
}

// Topics with only the segments that belong to one lecture, in lecture order.
export function conceptsForLecture(concepts, lectureId) {
  return concepts
    .map((c) => ({ ...c, segments: c.segments.filter((s) => s.lecture_id === lectureId) }))
    .filter((c) => c.segments.length)
    .sort((a, b) => a.segments[0].start - b.segments[0].start);
}
