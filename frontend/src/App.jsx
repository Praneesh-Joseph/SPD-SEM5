import React, { useCallback, useEffect, useState } from "react";
import { api } from "./api.js";
import Sidebar, { NAV } from "./components/Sidebar.jsx";
import LabPage from "./pages/LabPage.jsx";
import LecturesPage from "./pages/LecturesPage.jsx";
import PracticePage from "./pages/PracticePage.jsx";
import ProgressPage from "./pages/ProgressPage.jsx";
import StudyPage from "./pages/StudyPage.jsx";

const PAGES = NAV.map((n) => n.id);
// pages that are scoped to one subject keep it in the address: #/practice/Machine%20Learning
const SUBJECT_PAGES = ["study", "practice", "progress"];

function parseHash() {
  const [p, ...rest] = window.location.hash.replace(/^#\/?/, "").split("/");
  const page = PAGES.includes(p) ? p : "study";
  let subject = null;
  if (rest.length) {
    try {
      subject = decodeURIComponent(rest.join("/"));
    } catch {}
  }
  return { page, subject };
}

function loadPref(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function savePref(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

const isBusy = (l) => !["ready", "error", "missing"].includes(l.status);

export default function App() {
  const [page, setPage] = useState(() => parseHash().page);
  // "" means all subjects
  const [subject, setSubjectState] = useState(() => parseHash().subject ?? loadPref("tutor.subject", ""));
  const [studentId, setStudentId] = useState(() => loadPref("tutor.student", "student-1"));
  const [health, setHealth] = useState(null);
  const [lectures, setLectures] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [lectureId, setLectureId] = useState(() => loadPref("tutor.lecture", ""));
  const [concepts, setConcepts] = useState([]);
  const [next, setNext] = useState(null);
  const [seek, setSeek] = useState(null);
  const [practiceTopic, setPracticeTopic] = useState(null);
  const [practiceCount, setPracticeCount] = useState(3);
  const [messages, setMessages] = useState([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState("");
  const [showWelcome, setShowWelcome] = useState(() => loadPref("tutor.welcome", "show") === "show");

  const writeHash = (p, s) => {
    const want = `#/${p}${s && SUBJECT_PAGES.includes(p) ? `/${encodeURIComponent(s)}` : ""}`;
    if (window.location.hash !== want) window.location.hash = want;
  };

  useEffect(() => {
    const onHash = () => {
      const h = parseHash();
      setPage(h.page);
      if (h.subject !== null) setSubjectState(h.subject);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // go("practice") keeps the subject; go("practice", "Physics") switches to it; go("practice", "") shows all
  const go = (p, s) => {
    const nextSubject = s === undefined ? subject : s;
    if (s !== undefined) setSubjectState(s);
    if (p !== page) setPracticeTopic(null);
    writeHash(p, nextSubject);
    setPage(p);
    window.scrollTo(0, 0);
  };

  const setSubject = (s) => {
    setSubjectState(s);
    setPracticeTopic(null);
    writeHash(page, s);
  };

  useEffect(() => {
    savePref("tutor.subject", subject || "");
  }, [subject]);

  const refresh = useCallback(async () => {
    try {
      const [h, lecs, subs, cons, nx] = await Promise.all([
        api.health(), api.lectures(), api.subjects(), api.concepts(studentId), api.next(studentId, subject),
      ]);
      setHealth(h);
      setLectures(lecs);
      setSubjects(subs);
      setConcepts(cons);
      setNext(nx);
      setRefreshKey((k) => k + 1);
      setError("");
    } catch (e) {
      // Tell "backend not running" apart from "backend running but one request failed".
      let alive = false;
      try {
        await api.health();
        alive = true;
      } catch {}
      setError(
        alive
          ? `The backend is running, but a request failed: ${e.message}`
          : `Cannot reach the backend on port 8000 (${e.message}). Start it with: python -m uvicorn app.main:app --reload --port 8000`
      );
    }
  }, [studentId, subject]);

  useEffect(() => {
    refresh();
    savePref("tutor.student", studentId);
  }, [refresh]);

  // keep the selected material inside the selected subject
  useEffect(() => {
    setLectureId((cur) => {
      const ready = lectures.filter((l) => l.status === "ready" && (!subject || l.subject === subject));
      if (ready.some((l) => l.id === cur)) return cur;
      return (ready.find((l) => l.id !== "demo") || ready[0])?.id || "";
    });
  }, [lectures, subject]);

  useEffect(() => {
    if (lectureId) savePref("tutor.lecture", lectureId);
  }, [lectureId]);

  // keep lecture status fresh on every page while something is processing
  const processing = lectures.some(isBusy);
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [processing, refresh]);

  const subjectOf = (lecId) => lectures.find((l) => l.id === lecId)?.subject;

  const seekTo = (lecId, start, end) => {
    const s = subjectOf(lecId);
    if (subject && s && s !== subject) setSubjectState(s);
    setLectureId(lecId);
    setSeek({ lectureId: lecId, start, end, nonce: Math.random() });
    go("study", subject && s && s !== subject ? s : undefined);
  };

  const practice = (concept, count = 3) => {
    const c = concepts.find((x) => x.name === concept);
    const inSubject = !subject || (c?.subjects || []).includes(subject);
    setPracticeTopic(concept);
    setPracticeCount(count);
    writeHash("practice", inSubject ? subject : c?.subjects?.[0] || "");
    if (!inSubject) setSubjectState(c?.subjects?.[0] || "");
    setPage("practice");
    window.scrollTo(0, 0);
  };

  const openLecture = (id) => {
    setLectureId(id);
    go("study", subjectOf(id) ?? subject);
  };

  const hideWelcome = () => {
    setShowWelcome(false);
    savePref("tutor.welcome", "hide");
  };

  const realLectures = lectures.filter((l) => l.id !== "demo" && l.status === "ready").length;
  const badges = { lectures: processing ? "…" : null };
  const shared = { lectures, subjects, subject, setSubject, studentId, go };

  return (
    <div className="app">
      <Sidebar page={page} go={(p) => go(p)} studentId={studentId} setStudentId={setStudentId} health={health} badges={badges} />
      <main className="main">
        {error && <div className="banner error">{error}</div>}
        {page === "study" && (
          <StudyPage {...shared} lectureId={lectureId} setLectureId={setLectureId} concepts={concepts} next={next}
            seek={seek} seekTo={seekTo} practice={practice} messages={messages}
            setMessages={setMessages} showWelcome={showWelcome && realLectures === 0} hideWelcome={hideWelcome} />
        )}
        {page === "practice" && (
          <PracticePage {...shared} concepts={concepts} next={next} topic={practiceTopic} setTopic={setPracticeTopic}
            count={practiceCount} refresh={refresh} seekTo={seekTo} practice={practice} />
        )}
        {page === "progress" && (
          <ProgressPage {...shared} concepts={concepts} refreshKey={refreshKey} seekTo={seekTo} practice={practice} />
        )}
        {page === "lectures" && (
          <LecturesPage {...shared} refresh={refresh} openLecture={openLecture} />
        )}
        {page === "lab" && <LabPage refresh={refresh} />}
      </main>
    </div>
  );
}
