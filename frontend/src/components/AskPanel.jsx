import React, { useEffect, useRef, useState } from "react";
import { api, fmtLoc } from "../api.js";
import { IconPlay } from "./Icons.jsx";
import { canSpeak, speak, speechText, stopSpeaking } from "../speech.js";
import { createHandsFreeSession } from "../handsfree.js";

const GENERAL_PREFIX = "[It was not covered in this lecture, but this is the answer to your question]";

const VOICE_STATUS = {
  starting: { icon: "spinner", text: "Starting microphone… (click ■ to cancel)" },
  listening: { icon: "dot", text: "Hands-free: listening… speak your question (click ■ to exit)" },
  hearing: { icon: "hearing", text: "Hands-free: hearing you… pause when done (click ■ to exit)" },
  transcribing: { icon: "spinner", text: "Hands-free: transcribing… (click ■ to exit)" },
  thinking: { icon: "spinner", text: "Hands-free: thinking… (click ■ to exit)" },
  speaking: { icon: "speaking", text: 'Hands-free: speaking… say "stop" to interrupt, or click ■ to exit' },
};

// Chat with the lecture. Every answer links to the exact timestamps it came from.
// "Check claims" runs the trust layer and marks each sentence supported or not.
// Messages live in App so the chat survives switching pages.
export default function AskPanel({ studentId, onSeek, messages, setMessages, suggestions = [], subject = "" }) {
  const [question, setQuestion] = useState("");
  const [verify, setVerify] = useState(false);
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);

  // Hands-free voice state: clicking 🎤 enters continuous hands-free mode; clicking ■ exits & closes the mic.
  const [handsFree, setHandsFree] = useState(false);
  const [voice, setVoice] = useState("idle");
  const [voiceError, setVoiceError] = useState("");
  const sessionRef = useRef(null);

  const [readAloud, setReadAloud] = useState(() => localStorage.getItem("readAloud") !== "off");
  const [speakingIdx, setSpeakingIdx] = useState(null);
  const readAloudRef = useRef(readAloud);
  readAloudRef.current = readAloud;

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const say = (answer, key) => {
    const currentSession = sessionRef.current;
    if (currentSession?.isActive()) {
      if (!canSpeak() || !speechText(answer)) {
        currentSession.listenForQuestion();
        return;
      }
      currentSession.watchForStop(answer, () => {
        if (sessionRef.current !== currentSession) return;
        stopSpeaking();
        setSpeakingIdx(null);
        currentSession.listenForQuestion();
      });
      speak(answer, {
        onStart: () => setSpeakingIdx(key),
        onEnd: ({ cancelled } = {}) => {
          setSpeakingIdx(null);
          if (!cancelled && sessionRef.current === currentSession) {
            currentSession.listenForQuestion();
          }
        },
      });
      return;
    }
    speak(answer, {
      onStart: () => setSpeakingIdx(key),
      onEnd: () => setSpeakingIdx(null),
    });
  };

  const interruptSpeaking = () => {
    stopSpeaking();
    setSpeakingIdx(null);
    if (sessionRef.current?.isActive()) {
      sessionRef.current.listenForQuestion();
    }
  };

  const toggleReadAloud = (on) => {
    setReadAloud(on);
    localStorage.setItem("readAloud", on ? "on" : "off");
    if (!on) interruptSpeaking();
  };

  const sendRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages, busy]);

  const send = async (text, originSession = null) => {
    const q = (text ?? question).trim();
    if (!q || busyRef.current) {
      if (originSession && sessionRef.current === originSession && !busyRef.current) {
        originSession.listenForQuestion();
      }
      return;
    }
    const activeSession = originSession || sessionRef.current;
    if (activeSession?.isActive()) {
      stopSpeaking();
      setSpeakingIdx(null);
      activeSession.pauseListening();
    }

    setQuestion("");
    const currentMsgs = messagesRef.current;
    const tutorMsgIdx = currentMsgs.length + 1;
    setMessages((m) => [...m, { role: "user", text: q }]);
    busyRef.current = true;
    setBusy(true);
    try {
      const history = currentMsgs.slice(-6).map((m) =>
        m.role === "user" ? { role: "user", content: m.text } : { role: "assistant", content: m.answer || "" }
      );
      const res = await api.ask(q, studentId, verify, history, subject);
      setMessages((m) => [...m, { role: "tutor", ...res }]);

      const liveSession = sessionRef.current;
      if (liveSession?.isActive()) {
        if (res.answer) {
          say(res.answer, tutorMsgIdx);
        } else {
          liveSession.listenForQuestion();
        }
      } else if (!originSession && readAloudRef.current && res.answer) {
        say(res.answer, tutorMsgIdx);
      }
    } catch (err) {
      setMessages((m) => [...m, { role: "tutor", answer: `Something went wrong: ${err.message}`, citations: [], error: true }]);
      if (sessionRef.current?.isActive()) {
        sessionRef.current.listenForQuestion();
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  sendRef.current = send;

  const exitHandsFree = () => {
    const s = sessionRef.current;
    sessionRef.current = null;
    s?.stop();
    stopSpeaking();
    setSpeakingIdx(null);
    setHandsFree(false);
    setVoice("idle");
  };

  const toggleMic = async () => {
    setVoiceError("");
    if (handsFree || sessionRef.current) {
      exitHandsFree();
      return;
    }
    if (busyRef.current) return;

    stopSpeaking();
    setSpeakingIdx(null);
    setHandsFree(true);
    setVoice("starting");

    const session = createHandsFreeSession({
      onStateChange: (next) => {
        if (sessionRef.current === session) setVoice(next);
      },
      onTranscript: (transcript) => {
        if (sessionRef.current === session) sendRef.current(transcript, session);
      },
      onError: (msg) => {
        if (sessionRef.current === session) setVoiceError(msg);
      },
    });
    sessionRef.current = session;

    try {
      const ok = await session.start();
      if (!ok || sessionRef.current !== session) return;
      session.listenForQuestion();
    } catch (err) {
      session.stop();
      if (sessionRef.current === session) {
        sessionRef.current = null;
        setHandsFree(false);
        setVoice("idle");
      }
      setVoiceError(err.message);
    }
  };

  useEffect(() => () => {
    const s = sessionRef.current;
    sessionRef.current = null;
    s?.stop();
    stopSpeaking();
  }, []);

  const statusInfo = handsFree ? VOICE_STATUS[voice] || VOICE_STATUS.listening : null;

  return (
    <div className="card ask">
      <div className="card-head">
        <h3>{subject ? `Ask about ${subject}` : "Ask your materials"}</h3>
        {messages.length > 0 && <button className="link" onClick={() => setMessages([])}>Clear</button>}
      </div>
      <div className="messages">
        {messages.length === 0 && (
          <div className="empty">
            <p>
              Answers come only from {subject ? `the ${subject} materials` : "your materials"}, with a timestamp or
              page you can click.
            </p>
            {suggestions.length > 0 && (
              <div className="suggestions">
                {suggestions.slice(0, 4).map((s) => (
                  <button key={s} className="chip ghost" onClick={() => send(`Explain ${s} in simple words`)}>
                    Explain {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="msg user">{m.text}</div>
          ) : (
            <div key={i} className={`msg tutor ${m.error ? "error" : ""}`}>
              {m.claims ? (
                <ul className="claims">
                  {m.claims.map((c, j) => (
                    <li key={j} className={c.supported ? "ok" : "bad"} title={c.reason}>
                      <span className="mark">{c.supported ? "✓" : "?"}</span> {c.text}
                    </li>
                  ))}
                </ul>
              ) : m.source === "general" ? (
                <>
                  <p className="general-note">{GENERAL_PREFIX}</p>
                  <p className="general-body">{m.answer.replace(GENERAL_PREFIX, "").trim()}</p>
                  {m.answered_by && <p className="muted small">Answered by {m.answered_by}</p>}
                </>
              ) : (
                <p>{m.answer.replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, "")}</p>
              )}
              {m.note && <p className="muted small note">{m.note}</p>}
              {canSpeak() && !m.error && m.answer && (
                speakingIdx === i ? (
                  <button className="link speak-btn" onClick={interruptSpeaking}>■ Stop</button>
                ) : (
                  <button className="link speak-btn" onClick={() => say(m.answer, i)}>🔊 Read aloud</button>
                )
              )}
              {m.citations?.length > 0 && (
                <div className="citations">
                  {m.citations.map((c) => (
                    <button key={c.chunk_id} className="chip" onClick={() => onSeek(c.lecture_id, c.start, c.end)}>
                      <IconPlay /> {fmtLoc(c)} · {c.concept}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        )}
        {busy && <div className="msg tutor muted"><span className="spinner" />Thinking…</div>}
        <div ref={endRef} />
      </div>
      <form className="ask-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={subject ? `Ask about ${subject}…` : "Ask about your materials…"} />
        <button
          type="button"
          className={`mic ${handsFree ? `active ${voice}` : ""}`}
          onClick={toggleMic}
          disabled={!handsFree && busy}
          title={handsFree ? "Exit hands-free mode and turn off microphone" : "Start hands-free voice conversation"}
          aria-label={handsFree ? "Exit hands-free voice mode" : "Start hands-free voice mode"}
        >
          {handsFree ? "■" : "🎤"}
        </button>
        <button type="submit" className="primary" disabled={busy}>Ask</button>
      </form>
      {statusInfo && (
        <p className="voice-status small">
          {statusInfo.icon === "spinner" ? (
            <span className="spinner" />
          ) : (
            <span className={`rec-dot ${statusInfo.icon === "dot" ? "" : statusInfo.icon}`} />
          )}
          {statusInfo.text}
        </p>
      )}
      {voiceError && <p className="voice-error small">{voiceError}</p>}
      <label className="check small">
        <input type="checkbox" checked={verify} onChange={(e) => setVerify(e.target.checked)} />
        Check each sentence against the material (slower)
      </label>
      {canSpeak() && (
        <label className="check small">
          <input type="checkbox" checked={readAloud} onChange={(e) => toggleReadAloud(e.target.checked)} />
          Read answers aloud
        </label>
      )}
    </div>
  );
}
