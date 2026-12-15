import React, { useEffect, useState } from "react";
import { api, averageMastery, conceptsForSubject, masteryLevel, pct, shownMastery, verbFor } from "../api.js";
import MasteryChart from "../components/MasteryChart.jsx";

export default function ProgressPage({ studentId, concepts, subjects, subject, setSubject, refreshKey, seekTo, practice, go }) {
  const [data, setData] = useState(null);
  const [bkt, setBkt] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.progress(studentId).then(setData).catch((e) => setError(e.message));
    api.labBkt().then(setBkt).catch(() => {});
  }, [studentId, refreshKey]);

  const topics = conceptsForSubject(concepts, subject);
  const names = new Set(topics.map((c) => c.name));
  const history = (data?.history || []).filter((h) => !subject || names.has(h.concept));
  const total = history.length;
  const right = history.filter((h) => h.correct).length;
  const mastered = topics.filter((c) => (c.mastery ?? 0) >= 0.95).length;
  const practicedNames = [...new Set(history.map((h) => h.concept))];
  const withTopics = subjects
    .map((s) => ({ ...s, topics: conceptsForSubject(concepts, s.name) }))
    .filter((s) => s.topics.length);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          {subject && <span className="eyebrow">Progress</span>}
          <h1>{subject || "Progress"}</h1>
          <p className="muted">How well you know each topic, estimated from your practice answers.</p>
        </div>
        <label className="select">
          <span>Subject</span>
          <select value={subject} onChange={(e) => setSubject(e.target.value)}>
            <option value="">All subjects</option>
            {withTopics.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
          </select>
        </label>
      </header>
      {error && <p className="error">{error}</p>}

      <div className="stats">
        <div className="stat"><strong>{total}</strong><span>answers</span></div>
        <div className="stat"><strong>{total ? Math.round((right / total) * 100) : 0}%</strong><span>correct</span></div>
        <div className="stat"><strong>{mastered}/{topics.length}</strong><span>topics mastered</span></div>
        <div className="stat"><strong>{practicedNames.length}</strong><span>topics practiced</span></div>
      </div>

      {!subject && withTopics.length > 0 && (
        <div className="card">
          <div className="card-head"><h3>By subject</h3></div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Subject</th><th>Average mastery</th><th>Mastered</th><th>Practiced</th><th /></tr>
              </thead>
              <tbody>
                {withTopics.map((s) => {
                  const avg = averageMastery(s.topics);
                  const level = avg >= 0.95 ? "high" : avg >= 0.6 ? "mid" : s.topics.some((c) => c.attempts) ? "low" : "new";
                  return (
                    <tr key={s.name}>
                      <td><button className="link" onClick={() => setSubject(s.name)}>{s.name}</button></td>
                      <td>
                        <div className="bar-cell">
                          <div className="mastery"><div className={`mastery-fill ${level}`} style={{ width: pct(avg) }} /></div>
                          <span className="small">{pct(avg)}</span>
                        </div>
                      </td>
                      <td>{s.topics.filter((c) => (c.mastery ?? 0) >= 0.95).length}/{s.topics.length}</td>
                      <td>{s.topics.filter((c) => c.attempts).length}</td>
                      <td className="row-actions">
                        <button className="chip ghost" onClick={() => go("practice", s.name)}>Practice</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="progress-grid">
        <div className="card">
          <div className="card-head"><h3>Mastery after each answer</h3></div>
          {total === 0 ? (
            <p className="muted">No practice yet. Answer a few questions and this chart fills in.</p>
          ) : (
            <MasteryChart history={history.slice(-60)} topics={practicedNames} />
          )}
          <p className="muted small">
            Estimated with Bayesian Knowledge Tracing (BKT) using{" "}
            {bkt?.active?.source === "fitted" ? "parameters learned from student answers" : "default parameters"}.
            A topic counts as mastered at 95%. <a href="#/lab" onClick={(e) => { e.preventDefault(); go("lab"); }}>Details in Lab</a>
          </p>
        </div>

        <div className="card">
          <div className="card-head"><h3>Recent answers</h3></div>
          {total === 0 && <p className="muted">Nothing yet.</p>}
          <ul className="recent">
            {history.slice(-10).reverse().map((h, i) => (
              <li key={i}>
                <span className={h.correct ? "ok" : "bad"}>{h.correct ? "✓" : "✗"}</span>
                <span className="recent-topic">{h.concept}</span>
                <span className="muted">{pct(h.mastery)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>{subject ? `Topics in ${subject}` : "All topics"}</h3></div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Topic</th>{!subject && <th>Subject</th>}<th>Mastery</th><th>Answers</th><th>Right</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {[...topics].sort((a, b) => a.order - b.order).map((c) => {
                const level = masteryLevel(c);
                const s = c.segments[0];
                return (
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    {!subject && <td className="muted">{(c.subjects || []).join(", ")}</td>}
                    <td>
                      <div className="bar-cell">
                        <div className="mastery"><div className={`mastery-fill ${level.key}`} style={{ width: pct(shownMastery(c)) }} /></div>
                        <span className="small">{c.attempts ? pct(c.mastery) : "–"}</span>
                      </div>
                    </td>
                    <td>{c.attempts}</td>
                    <td>{c.attempts ? `${Math.round((c.correct / c.attempts) * 100)}%` : "–"}</td>
                    <td><span className={`pill ${level.key}`}>{level.label}</span></td>
                    <td className="row-actions">
                      {s && <button className="chip ghost" onClick={() => seekTo(s.lecture_id, s.start, s.end)}>{verbFor(s)}</button>}
                      <button className="chip ghost" onClick={() => practice(c.name)}>Practice</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
