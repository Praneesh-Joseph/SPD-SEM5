import React, { useEffect, useRef, useState } from "react";
import { api, fmtTime } from "../api.js";

const PREFETCH_AHEAD_SEC = 45;
const LETTERS = ["A", "B", "C", "D"];

function questionCountForSegment(seg) {
  return seg.end - seg.start >= 150 ? 2 : 1;
}

// Plays a lecture and jumps to timestamps. If a segment has an end time,
// playback pauses there automatically ("watch 12:40 to 14:05").
// Optional "Chapter check-in quiz" toggle pauses at the end of each watched chapter
// and asks 1-2 quick multiple-choice questions strictly from that segment.
export default function VideoPlayer({ lecture, seek, chapters, onTime }) {
  const videoRef = useRef(null);
  const checkinCardRef = useRef(null);
  const stopAt = useRef(null);
  const [time, setTime] = useState(0);

  // Off by default so students are never ambushed unless they opt in.
  const [checkinOn, setCheckinOn] = useState(() => localStorage.getItem("chapterCheckin") === "on");
  // activeCheckin: { seg, loading, error, questions, qIdx, choice } | null
  const [activeCheckin, setActiveCheckin] = useState(null);

  const checkinOnRef = useRef(checkinOn);
  checkinOnRef.current = checkinOn;
  const activeCheckinRef = useRef(activeCheckin);
  activeCheckinRef.current = activeCheckin;

  const prevTimeRef = useRef(0);
  const watchedSecRef = useRef(new Map()); // seg.key -> seconds genuinely watched
  const completedSegsRef = useRef(new Set()); // seg.key -> already completed or skipped
  const quizCacheRef = useRef(new Map()); // seg.key -> Promise<CheckinQuizResponse>

  const duration = lecture?.duration || Math.max(1, ...chapters.flatMap((c) => c.segments.map((s) => s.end)));

  const strip = chapters
    .flatMap((c) =>
      c.segments.map((s) => ({
        ...s,
        concept: c,
        key: `${lecture?.id || "x"}:${Math.round(s.start * 10)}-${Math.round(s.end * 10)}`,
      }))
    )
    .sort((a, b) => a.start - b.start);

  const current = strip.find((s) => time >= s.start && time < s.end);

  const report = (t) => {
    setTime(t);
    onTime?.(t);
  };

  // Reset tracking state when switching to a different lecture.
  useEffect(() => {
    setActiveCheckin(null);
    prevTimeRef.current = 0;
    watchedSecRef.current.clear();
    completedSegsRef.current.clear();
  }, [lecture?.id]);

  useEffect(() => {
    if (activeCheckin) {
      checkinCardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [activeCheckin?.seg?.key, activeCheckin?.loading, activeCheckin?.qIdx]);

  useEffect(() => {
    if (!seek || !lecture || seek.lectureId !== lecture.id) return;
    setActiveCheckin(null);
    stopAt.current = seek.end ?? null;
    prevTimeRef.current = seek.start;
    report(seek.start);
    const v = videoRef.current;
    if (!v) return;
    const go = () => {
      v.currentTime = seek.start;
      v.play().catch(() => {});
    };
    if (v.readyState >= 1) go();
    else v.addEventListener("loadedmetadata", go, { once: true });
  }, [seek, lecture]);

  const toggleCheckin = () => {
    const next = !checkinOn;
    setCheckinOn(next);
    localStorage.setItem("chapterCheckin", next ? "on" : "off");
    if (!next) {
      setActiveCheckin(null);
    } else {
      completedSegsRef.current.clear();
    }
  };

  const fetchOrGetCheckin = (seg) => {
    if (!lecture) return Promise.reject(new Error("No lecture loaded"));
    const existing = quizCacheRef.current.get(seg.key);
    if (existing) return existing;
    const n = questionCountForSegment(seg);
    const promise = api.checkinQuiz(lecture.id, seg.start, seg.end, n).catch((err) => {
      // Allow retrying later if generation failed (for example Ollama was temporarily offline).
      quizCacheRef.current.delete(seg.key);
      throw err;
    });
    quizCacheRef.current.set(seg.key, promise);
    return promise;
  };

  const triggerCheckinForSegment = (seg) => {
    const v = videoRef.current;
    if (v && !v.paused) v.pause();

    const initialState = { seg, loading: true, error: "", questions: [], qIdx: 0, choice: null };
    setActiveCheckin(initialState);
    activeCheckinRef.current = initialState;

    fetchOrGetCheckin(seg)
      .then((res) => {
        setActiveCheckin((cur) => {
          if (!cur || cur.seg.key !== seg.key) return cur;
          return {
            ...cur,
            loading: false,
            error: "",
            questions: res.questions || [],
            qIdx: 0,
            choice: null,
          };
        });
      })
      .catch((err) => {
        setActiveCheckin((cur) => {
          if (!cur || cur.seg.key !== seg.key) return cur;
          return { ...cur, loading: false, error: err.message || "Could not generate check-in quiz." };
        });
      });
  };

  const resumeAfterCheckin = (seg) => {
    completedSegsRef.current.add(seg.key);
    setActiveCheckin(null);
    activeCheckinRef.current = null;
    const v = videoRef.current;
    if (!v) return;
    const totalDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration;
    if (seg.end < totalDur - 0.35) {
      const resumeTime = Math.max(v.currentTime, seg.end + 0.05);
      v.currentTime = resumeTime;
      prevTimeRef.current = resumeTime;
      v.play().catch(() => {});
    }
  };

  const rewatchSource = (seg, q) => {
    const targetStart = q?.source?.start != null ? q.source.start : seg.start;
    // Keep segment eligible so when the student reaches the chapter end again, they get another shot.
    completedSegsRef.current.delete(seg.key);
    watchedSecRef.current.set(seg.key, 4);
    setActiveCheckin(null);
    activeCheckinRef.current = null;
    stopAt.current = null;
    const v = videoRef.current;
    if (v) {
      v.currentTime = targetStart;
      prevTimeRef.current = targetStart;
      v.play().catch(() => {});
    }
    report(targetStart);
  };

  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    const nowTime = v.currentTime;
    const prevTime = prevTimeRef.current;
    prevTimeRef.current = nowTime;
    report(nowTime);

    if (stopAt.current != null && nowTime >= stopAt.current) {
      v.pause();
      stopAt.current = null;
      return;
    }

    const dt = nowTime - prevTime;
    // Only count genuine playback ticks (ignore manual slider scrubs or large jumps).
    if (dt <= 0 || dt > 2.5) return;

    const seg = strip.find((s) => prevTime >= s.start && prevTime < s.end);
    if (!seg) return;

    const watched = (watchedSecRef.current.get(seg.key) || 0) + dt;
    watchedSecRef.current.set(seg.key, watched);

    if (!checkinOnRef.current || activeCheckinRef.current || completedSegsRef.current.has(seg.key)) {
      return;
    }

    const segLen = Math.max(1, seg.end - seg.start);
    const minWatchRequired = Math.min(4, Math.max(1.5, segLen * 0.25));

    // Prefetch in the background ~45s before the chapter finishes so the quiz opens with zero wait.
    if (watched >= 2 && (seg.end - nowTime <= PREFETCH_AHEAD_SEC || segLen <= PREFETCH_AHEAD_SEC + 5)) {
      fetchOrGetCheckin(seg).catch(() => {});
    }

    if (watched >= minWatchRequired && nowTime >= seg.end - 0.25) {
      triggerCheckinForSegment(seg);
    }
  };

  const onVideoEnded = () => {
    const v = videoRef.current;
    if (!v || !checkinOnRef.current || activeCheckinRef.current || !strip.length) return;
    const lastSeg = strip[strip.length - 1];
    if (completedSegsRef.current.has(lastSeg.key)) return;
    const watched = watchedSecRef.current.get(lastSeg.key) || 0;
    const minWatch = Math.min(4, Math.max(1.5, (lastSeg.end - lastSeg.start) * 0.25));
    if (watched >= minWatch && Math.abs((v.duration || lastSeg.end) - lastSeg.end) <= 3) {
      triggerCheckinForSegment(lastSeg);
    }
  };

  const jump = (s) => {
    stopAt.current = null;
    setActiveCheckin(null);
    activeCheckinRef.current = null;
    prevTimeRef.current = s.start;
    if (videoRef.current) {
      videoRef.current.currentTime = s.start;
      videoRef.current.play().catch(() => {});
    }
    report(s.start);
  };

  if (!lecture) {
    return (
      <div className="player">
        <div className="fake-video"><div className="fake-video-inner"><span className="muted">No lecture selected</span></div></div>
      </div>
    );
  }

  const activeQuestion =
    activeCheckin && !activeCheckin.loading && !activeCheckin.error
      ? activeCheckin.questions[activeCheckin.qIdx] || null
      : null;
  const answered = activeCheckin?.choice !== null && activeCheckin?.choice !== undefined;
  const isCorrect = answered && activeQuestion && activeCheckin.choice === activeQuestion.answer_index;
  const hasNextQuestion =
    activeCheckin && activeCheckin.qIdx + 1 < (activeCheckin.questions?.length || 0);
  const rewatchStart =
    activeQuestion?.source?.start != null ? activeQuestion.source.start : activeCheckin?.seg?.start ?? 0;

  return (
    <div className="player">
      {lecture.has_video && strip.length > 0 && (
        <div className="player-bar">
          <span className="muted small">
            {current ? <>Watching: <strong>{current.concept.name}</strong></> : "Select or play a chapter"}
          </span>
          <button
            type="button"
            className={`checkin-toggle ${checkinOn ? "on" : ""}`}
            onClick={toggleCheckin}
            aria-pressed={checkinOn}
            title={
              checkinOn
                ? "Pauses at the end of each chapter for a 1–2 question check-in. Click to turn off."
                : "Turn on to pause at the end of each chapter for a quick 1–2 question check-in."
            }
          >
            <span className="toggle-dot" />
            Chapter check-in quiz: <strong>{checkinOn ? "On" : "Off"}</strong>
          </button>
        </div>
      )}

      {lecture.has_video ? (
        <video
          ref={videoRef}
          key={lecture.id}
          src={api.mediaUrl(lecture.id)}
          controls
          onTimeUpdate={onTimeUpdate}
          onEnded={onVideoEnded}
        />
      ) : (
        <div className="fake-video">
          <div className="fake-video-inner">
            <span className="eyebrow">Demo lecture (no video file)</span>
            <span className="fake-time">{fmtTime(time)}</span>
            <span className="muted">{current ? `Now: ${current.concept.name}` : "Click a chapter to jump"}</span>
          </div>
        </div>
      )}

      {activeCheckin && (
        <div ref={checkinCardRef} className="checkin-card" role="region" aria-label="Chapter check-in quiz">
          <div className="checkin-head">
            <div>
              <span className="eyebrow">
                Chapter check-in · {fmtTime(activeCheckin.seg.start)} to {fmtTime(activeCheckin.seg.end)}
                {activeCheckin.questions.length > 1 &&
                  ` · Question ${activeCheckin.qIdx + 1} of ${activeCheckin.questions.length}`}
              </span>
              <h4>{activeCheckin.seg.concept.name}</h4>
            </div>
            <button
              type="button"
              className="secondary checkin-skip"
              onClick={() => resumeAfterCheckin(activeCheckin.seg)}
            >
              Skip &amp; Continue ▶
            </button>
          </div>

          {activeCheckin.loading && (
            <p className="muted small checkin-loading">
              <span className="spinner" />
              Preparing a quick question on <strong>{activeCheckin.seg.concept.name}</strong>…
            </p>
          )}

          {!activeCheckin.loading && activeCheckin.error && (
            <div className="checkin-error-box">
              <p className="voice-error small">Could not load check-in question: {activeCheckin.error}</p>
              <button
                type="button"
                className="primary"
                onClick={() => resumeAfterCheckin(activeCheckin.seg)}
              >
                Continue watching ▶
              </button>
            </div>
          )}

          {activeQuestion && (
            <>
              <p className="q-text checkin-q">{activeQuestion.question}</p>
              <div className="options">
                {activeQuestion.options.map((opt, idx) => {
                  let cls = "option";
                  if (answered) {
                    if (idx === activeQuestion.answer_index) cls += " correct";
                    else if (idx === activeCheckin.choice) cls += " wrong";
                  }
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={cls}
                      disabled={answered}
                      onClick={() => setActiveCheckin((cur) => (cur ? { ...cur, choice: idx } : cur))}
                    >
                      <span className="opt-letter">{LETTERS[idx]}</span>
                      <span>{opt}</span>
                    </button>
                  );
                })}
              </div>

              {answered && (
                <div className={`feedback ${isCorrect ? "good" : "bad"}`}>
                  <div className="feedback-row">
                    <strong>
                      {isCorrect
                        ? "✓ Correct!"
                        : `✕ Not quite — the correct answer is ${LETTERS[activeQuestion.answer_index]}.`}
                    </strong>
                  </div>
                  {activeQuestion.explanation && <p>{activeQuestion.explanation}</p>}
                  <div className="checkin-actions">
                    {!isCorrect && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => rewatchSource(activeCheckin.seg, activeQuestion)}
                      >
                        ↺ Rewatch that part ({fmtTime(rewatchStart)})
                      </button>
                    )}
                    {hasNextQuestion ? (
                      <button
                        type="button"
                        className="primary"
                        onClick={() =>
                          setActiveCheckin((cur) =>
                            cur ? { ...cur, qIdx: cur.qIdx + 1, choice: null } : cur
                          )
                        }
                      >
                        Next question →
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="primary"
                        onClick={() => resumeAfterCheckin(activeCheckin.seg)}
                      >
                        Continue watching ▶
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="chapter-strip" title="Topics along the lecture timeline">
        {strip.map((s, i) => (
          <button
            key={i}
            className={`chapter ${current?.key === s.key ? "active" : ""}`}
            style={{ flexGrow: Math.max(1, s.end - s.start) }}
            onClick={() => jump(s)}
            title={`${s.concept.name} (${fmtTime(s.start)} to ${fmtTime(s.end)})`}
          >
            <span>{s.concept.name}</span>
          </button>
        ))}
      </div>
      <div className="playhead-row">
        <div className="playhead" style={{ left: `${Math.min(100, (time / duration) * 100)}%` }} />
      </div>
    </div>
  );
}
