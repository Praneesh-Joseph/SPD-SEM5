import React, { useMemo } from "react";
import { averageMastery, conceptsForSubject, MATERIAL_TYPES, masteryLevel, pct, shownMastery } from "../api.js";
import { IconBack } from "../components/Icons.jsx";
import NextBanner from "../components/NextBanner.jsx";
import PracticePanel from "../components/PracticePanel.jsx";

function TopicCard({ c, recommended, onClick }) {
  const level = masteryLevel(c);
  const accuracy = c.attempts ? Math.round((c.correct / c.attempts) * 100) : null;
  return (
    <button className={`topic-card ${recommended ? "recommended" : ""}`} onClick={onClick}>
      <div className="topic-card-top">
        <span className={`pill ${level.key}`}>{level.label}</span>
        {recommended && <span className="pill accent">Recommended</span>}
      </div>
      <h3>{c.name}</h3>
      <div className="mastery"><div className={`mastery-fill ${level.key}`} style={{ width: pct(shownMastery(c)) }} /></div>
      <div className="topic-card-meta">
        <span>{c.attempts ? `${pct(c.mastery)} mastery` : ""}</span>
        <span className="muted">{c.attempts ? `${c.attempts} answers · ${accuracy}% right` : "not practiced yet"}</span>
      </div>
    </button>
  );
}

function SubjectCard({ name, materials, topics, onClick }) {
  const avg = averageMastery(topics);
  const mastered = topics.filter((c) => (c.mastery ?? 0) >= 0.95).length;
  const practiced = topics.filter((c) => c.attempts).length;
  const level = !practiced ? "new" : avg >= 0.95 ? "high" : avg >= 0.6 ? "mid" : "low";
  return (
    <button className="topic-card subject-card" onClick={onClick} disabled={!topics.length}>
      <div className="topic-card-top">
        <span className="pill">{materials} material{materials === 1 ? "" : "s"}</span>
        <span className="pill">{topics.length} topics</span>
      </div>
      <h3>{name}</h3>
      <div className="mastery"><div className={`mastery-fill ${level}`} style={{ width: pct(avg) }} /></div>
      <div className="topic-card-meta">
        <span>{pct(avg)} average mastery</span>
        <span className="muted">
          {topics.length ? `${mastered}/${topics.length} mastered · ${practiced} practiced` : "no topics yet"}
        </span>
      </div>
    </button>
  );
}

// Topics of one subject, grouped by the material where each topic first appears.
function SubjectTopics({ subject, concepts, lectures, next, setTopic }) {
  const mats = lectures.filter((l) => l.subject === subject && l.status === "ready");
  const groups = mats
    .map((l) => ({ lec: l, topics: concepts.filter((c) => c.lectures?.[0] === l.id) }))
    .filter((g) => g.topics.length);
  // topics whose first material is in another subject (the same topic name is used in both)
  const shown = new Set(groups.flatMap((g) => g.topics.map((c) => c.name)));
  const shared = concepts.filter((c) => !shown.has(c.name));
  if (shared.length) groups.push({ lec: { id: "_shared", title: "Also covered in other subjects" }, topics: shared });

  return groups.map(({ lec, topics }) => (
    <section key={lec.id} className="material-topics">
      <div className="material-head">
        <h3>{lec.title}</h3>
        {lec.type && <span className={`type-tag ${lec.kind}`}>{MATERIAL_TYPES[lec.type] || lec.type}</span>}
        <span className="muted small">{topics.length} topic{topics.length === 1 ? "" : "s"}</span>
      </div>
      <div className="topic-grid">
        {[...topics].sort((a, b) => a.order - b.order).map((c) => (
          <TopicCard key={c.name} c={c} recommended={next?.concept === c.name} onClick={() => setTopic(c.name)} />
        ))}
      </div>
    </section>
  ));
}

export default function PracticePage({ concepts, lectures, subjects, subject, setSubject, next, topic, setTopic, count,
                                       studentId, refresh, seekTo, practice, go }) {
  const startMastery = useMemo(
    () => {
      const c = concepts.find((x) => x.name === topic);
      return c?.attempts ? c.mastery : null;
    },
    // keep the value from when the session started
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [topic]
  );

  if (topic) {
    return (
      <div className="page narrow">
        <button className="back" onClick={() => setTopic(null)}><IconBack /> {subject || "All topics"}</button>
        <PracticePanel concept={topic} count={count} studentId={studentId} onAnswered={refresh} onSeek={seekTo}
          startMastery={startMastery} />
      </div>
    );
  }

  // ----- one subject -----
  if (subject) {
    const topics = conceptsForSubject(concepts, subject);
    const avg = averageMastery(topics);
    const mastered = topics.filter((c) => (c.mastery ?? 0) >= 0.95).length;
    const answers = topics.reduce((n, c) => n + c.attempts, 0);
    return (
      <div className="page">
        <button className="back" onClick={() => setSubject("")}><IconBack /> All subjects</button>
        <header className="page-head">
          <div>
            <span className="eyebrow">Practice</span>
            <h1>{subject}</h1>
            <p className="muted">Pick a topic for a short quiz. Questions are written from this subject's materials.</p>
          </div>
          <div className="head-actions">
            <button className="secondary" onClick={() => go("study", subject)}>Study {subject}</button>
          </div>
        </header>
        <div className="stats">
          <div className="stat"><strong>{pct(avg)}</strong><span>average mastery</span></div>
          <div className="stat"><strong>{mastered}/{topics.length}</strong><span>topics mastered</span></div>
          <div className="stat"><strong>{topics.filter((c) => c.attempts).length}</strong><span>topics practiced</span></div>
          <div className="stat"><strong>{answers}</strong><span>answers</span></div>
        </div>
        <NextBanner next={next} seekTo={seekTo} practice={practice} compact />
        {topics.length === 0 && (
          <p className="muted">
            No topics in {subject} yet. <a href="#/lectures" onClick={(e) => { e.preventDefault(); go("lectures"); }}>Add a material</a>.
          </p>
        )}
        <SubjectTopics subject={subject} concepts={topics} lectures={lectures} next={next} setTopic={setTopic} />
      </div>
    );
  }

  // ----- every subject -----
  const cards = subjects
    .map((s) => ({ ...s, topics: conceptsForSubject(concepts, s.name) }))
    .filter((s) => s.materials > 0);
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Practice</h1>
          <p className="muted">Choose a subject. Each one has its own topics, quizzes and mastery.</p>
        </div>
      </header>
      <NextBanner next={next} seekTo={seekTo} practice={practice} compact />
      {cards.length === 0 && (
        <p className="muted">
          No subjects yet. <a href="#/lectures" onClick={(e) => { e.preventDefault(); go("lectures"); }}>Add learning material</a> to a subject first.
        </p>
      )}
      <div className="topic-grid subject-grid">
        {cards.map((s) => (
          <SubjectCard key={s.name} name={s.name} materials={s.materials} topics={s.topics} onClick={() => setSubject(s.name)} />
        ))}
      </div>
    </div>
  );
}
