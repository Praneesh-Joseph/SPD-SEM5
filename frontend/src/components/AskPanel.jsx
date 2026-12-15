import React, { useEffect, useRef, useState } from "react";
import { api, fmtLoc } from "../api.js";
import { IconPlay } from "./Icons.jsx";
import { canSpeak, speak, stopSpeaking } from "../speech.js";

const GENERAL_PREFIX = "[It was not covered in this lecture, but this is the answer to your question]";

// Chat with the lecture. Every answer links to the exact timestamps it came from.
// "Check claims" runs the trust layer and marks each sentence supported or not.
// Messages live in App so the chat survives switching pages.
export default function AskPanel({ studentId, onSeek, messages, setMessages, suggestions = [], subject = "" }) {
  const [question, setQuestion] = useState("");
  const [verify, setVerify] = useState(false);
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);
  // voice: idle -> listening -> transcribing -> idle
  const [voice, setVoice] = useState("idle");
  const [voiceError, setVoiceError] = useState("");
  const recorderRef = useRef(null);
  const [readAloud, setReadAloud] = useState(() => localStorage.getItem("readAloud") !== "off");
  const [speakingIdx, setSpeakingIdx] = useState(null); // message being read, or -1 for the newest
  const readAloudRef = useRef(readAloud);
  readAloudRef.current = readAloud;

  const say = (answer, key) => speak(answer, { onStart: () => setSpeakingIdx(key), onEnd: () => setSpeakingIdx(null) });
  const toggleReadAloud = (on) => {
    setReadAloud(on);
    localStorage.setItem("readAloud", on ? "on" : "off");
    if (!on) { stopSpeaking(); setSpeakingIdx(null); }
  };
  const sendRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages, busy]);

  const send = async (text) => {
    const q = (text ?? question).trim();
    if (!q || busy) return;
    setQuestion("");
    setMessages((m) => [...m, { role: "user", text: q }]);
    setBusy(true);
    try {
      const history = messages.slice(-6).map((m) =>
        m.role === "user" ? { role: "user", content: m.text } : { role: "assistant", content: m.answer || "" }
      );
      const res = await api.ask(q, studentId, verify, history, subject);
      setMessages((m) => [...m, { role: "tutor", ...res }]);
      if (readAloudRef.current && res.answer) say(res.answer, messages.length + 1);
    } catch (err) {
      setMessages((m) => [...m, { role: "tutor", answer: `Something went wrong: ${err.message}`, citations: [], error: true }]);
    } finally {
      setBusy(false);
    }
  };

  sendRef.current = send;

  const stopMic = (recorder) => recorder.stream.getTracks().forEach((t) => t.stop());

  const toggleMic = async () => {
    setVoiceError("");
    stopSpeaking();
    if (voice === "listening") {
      recorderRef.current?.stop();
      return;
    }
    if (voice !== "idle" || busy) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceError("This browser cannot record audio. Try Chrome, Edge or Firefox.");
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setVoiceError(
        err.name === "NotAllowedError" || err.name === "SecurityError"
          ? "Microphone access was blocked. Allow it in the browser's address bar and try again."
          : err.name === "NotFoundError" || err.name === "OverconstrainedError"
          ? "No microphone found. Plug one in and try again."
          : `Could not start the microphone: ${err.message}`
      );
      return;
    }
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    recorder.onstop = async () => {
      stopMic(recorder);
      recorderRef.current = null;
      setVoice("transcribing");
      try {
        const { text } = await api.transcribe(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
        setVoice("idle");
        sendRef.current(text);
      } catch (err) {
        setVoice("idle");
        setVoiceError(err.message);
      }
    };
    recorderRef.current = recorder;
    recorder.start();
    setVoice("listening");
  };

  useEffect(() => () => {
    stopSpeaking();
    const r = recorderRef.current;
    if (r && r.state !== "inactive") {
      r.onstop = null;
      r.stop();
      stopMic(r);
    }
  }, []);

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
                  <button className="link speak-btn" onClick={() => { stopSpeaking(); setSpeakingIdx(null); }}>■ Stop</button>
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
          className={`mic ${voice}`}
          onClick={toggleMic}
          disabled={busy || voice === "transcribing"}
          title={voice === "listening" ? "Click to stop and send" : "Click to ask by voice"}
          aria-label="Ask by voice"
        >
          {voice === "listening" ? "■" : "🎤"}
        </button>
        <button type="submit" className="primary" disabled={busy}>Ask</button>
      </form>
      {voice === "listening" && <p className="voice-status small"><span className="rec-dot" />Listening… click the mic again to send</p>}
      {voice === "transcribing" && <p className="voice-status small"><span className="spinner" />Transcribing…</p>}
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
