// Hands-free conversation engine (Web Audio VAD + MediaRecorder + local Whisper "stop" barge-in).
import { api } from "./api.js";
import { speechText } from "./speech.js";

const TICK_MS = 50;

// Question turn parameters
const SILENCE_AFTER_SPEECH_MS = 1400;
const MIN_QUESTION_SPEECH_MS = 320;
const MAX_QUESTION_SPEECH_MS = 45000;
const IDLE_RECYCLE_MS = 12000;
const SPEECH_START_TICKS = 3; // 150ms above threshold avoids single-tap clicks

// Barge-in ("stop" detection while TTS is speaking) parameters
const BARGE_SETTLE_MS = 280;
const BARGE_START_TICKS = 2; // 100ms
const BARGE_QUIET_END_MS = 420;
const BARGE_MIN_BURST_MS = 180;
const BARGE_MAX_BURST_MS = 1300;
const BARGE_IDLE_RECYCLE_MS = 3500;
const MIN_BLOB_BYTES = 512;

const STOP_EXACT_RE =
  /^(?:(?:ok|okay|hey|yo|please|tutor|uh|um|oh|no|wait)\s+)?stop(?:\s+(?:stop|it|now|please|speaking|talking|reading|there|wait))?$/;
const STOP_PREFIX_RE = /^(?:(?:ok|okay|hey|please|uh|um)\s+)?stop\b/;

function normWords(text) {
  return (text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Same logic as backend/app/voice/tts.py is_stop_command.
// Checks whether a transcribed phrase is a "stop" interruption command while ignoring speaker echo.
export function isStopCommand(transcript, currentAnswer = "") {
  const norm = normWords(transcript);
  if (!norm) return false;
  if (STOP_EXACT_RE.test(norm)) return true;
  if (currentAnswer && STOP_PREFIX_RE.test(norm)) {
    const normAnswer = normWords(speechText(currentAnswer));
    if (!normAnswer.includes(norm)) return true;
  }
  return false;
}

function preferredMimeType() {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return "";
}

function computeRms(analyser, buffer) {
  analyser.getFloatTimeDomainData(buffer);
  let sum = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    const v = buffer[i];
    sum += v * v;
  }
  return Math.sqrt(sum / buffer.length);
}

function isNothingHeardError(err) {
  const msg = (err?.message || "").toLowerCase();
  return msg.includes("could not hear") || msg.includes("empty") || msg.includes("could not read");
}

export function createHandsFreeSession({ onStateChange, onTranscript, onError }) {
  let stopped = false;
  let stream = null;
  let audioCtx = null;
  let analyser = null;
  let pcmBuf = null;
  let intervalId = null;

  let mode = "idle"; // "idle" | "question" | "thinking" | "barge"
  let modeToken = 0;
  let recorder = null;
  let recorderChunks = [];
  let recorderStartedAt = 0;
  let mimeType = "";

  let activeAbort = null;
  let noiseFloor = 0.004;

  const emitState = (next) => {
    if (!stopped) onStateChange?.(next);
  };

  const clearTimer = () => {
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
  };

  const abortFetch = () => {
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
  };

  const discardRecorder = () => {
    const r = recorder;
    recorder = null;
    recorderChunks = [];
    if (r && r.state !== "inactive") {
      r.ondataavailable = null;
      r.onstop = null;
      try {
        r.stop();
      } catch {}
    }
  };

  const startFreshRecorder = () => {
    discardRecorder();
    if (stopped || !stream) return null;
    const opts = mimeType ? { mimeType } : undefined;
    const r = new MediaRecorder(stream, opts);
    const chunks = [];
    r.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    recorder = r;
    recorderChunks = chunks;
    recorderStartedAt = Date.now();
    r.start();
    return r;
  };

  const stopRecorderAndCollect = () =>
    new Promise((resolve) => {
      const r = recorder;
      const chunks = recorderChunks;
      recorder = null;
      recorderChunks = [];
      if (!r || r.state === "inactive") {
        resolve(null);
        return;
      }
      const type = r.mimeType || mimeType || "audio/webm";
      r.onstop = () => resolve(new Blob(chunks, { type }));
      try {
        r.stop();
      } catch {
        resolve(null);
      }
    });

  const resetMode = (nextMode) => {
    modeToken += 1;
    mode = nextMode;
    clearTimer();
    abortFetch();
    discardRecorder();
    return modeToken;
  };

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      throw new Error("This browser cannot record audio. Try Chrome, Edge or Firefox.");
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      throw new Error("Web Audio is not available in this browser.");
    }

    let acquired;
    try {
      acquired = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      throw new Error(
        err.name === "NotAllowedError" || err.name === "SecurityError"
          ? "Microphone access was blocked. Allow it in the browser's address bar and try again."
          : err.name === "NotFoundError" || err.name === "OverconstrainedError"
          ? "No microphone found. Plug one in and try again."
          : `Could not start the microphone: ${err.message}`
      );
    }

    if (stopped) {
      acquired.getTracks().forEach((t) => t.stop());
      return false;
    }

    stream = acquired;
    mimeType = preferredMimeType();
    audioCtx = new AudioContextClass();
    if (audioCtx.state === "suspended") {
      await audioCtx.resume().catch(() => {});
    }
    const source = audioCtx.createMediaStreamSource(stream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    pcmBuf = new Float32Array(analyser.fftSize);
    return true;
  }

  function listenForQuestion() {
    if (stopped || !stream || !analyser) return;
    const token = resetMode("question");
    emitState("listening");
    startFreshRecorder();

    let aboveTicks = 0;
    let heardSpeech = false;
    let speechStartedAt = 0;
    let silenceSince = null;

    intervalId = setInterval(() => {
      if (stopped || token !== modeToken || !analyser) return;
      const now = Date.now();
      const rms = computeRms(analyser, pcmBuf);

      const startThreshold = Math.max(0.015, Math.min(0.06, noiseFloor * 2.8 + 0.006));
      const keepThreshold = Math.max(0.011, startThreshold * 0.72);

      if (!heardSpeech) {
        if (rms >= startThreshold) {
          aboveTicks += 1;
          if (aboveTicks >= SPEECH_START_TICKS) {
            heardSpeech = true;
            speechStartedAt = now - SPEECH_START_TICKS * TICK_MS;
            silenceSince = null;
            emitState("hearing");
          }
        } else {
          aboveTicks = 0;
          if (rms < noiseFloor) {
            noiseFloor = noiseFloor * 0.85 + rms * 0.15;
          } else {
            noiseFloor = Math.min(0.035, noiseFloor * 0.98 + rms * 0.02);
          }
          // Recycle idle buffer during quiet periods so leaving hands-free open stays lightweight.
          if (now - recorderStartedAt >= IDLE_RECYCLE_MS && rms < keepThreshold) {
            startFreshRecorder();
          }
        }
        return;
      }

      // Currently capturing the user's spoken question.
      if (rms >= keepThreshold) {
        silenceSince = null;
      } else if (silenceSince === null) {
        silenceSince = now;
      }

      const speechDuration = now - speechStartedAt;
      const silentFor = silenceSince ? now - silenceSince : 0;
      const finishedBySilence = silentFor >= SILENCE_AFTER_SPEECH_MS && speechDuration >= MIN_QUESTION_SPEECH_MS;
      const finishedByCap = speechDuration >= MAX_QUESTION_SPEECH_MS;

      if (finishedBySilence || finishedByCap) {
        clearTimer();
        finalizeQuestion(token);
      }
    }, TICK_MS);
  }

  async function finalizeQuestion(token) {
    const blob = await stopRecorderAndCollect();
    if (stopped || token !== modeToken) return;
    if (!blob || blob.size < MIN_BLOB_BYTES) {
      listenForQuestion();
      return;
    }

    emitState("transcribing");
    const ctrl = new AbortController();
    activeAbort = ctrl;
    try {
      const { text } = await api.transcribe(blob, { signal: ctrl.signal });
      if (stopped || token !== modeToken) return;
      activeAbort = null;
      const clean = (text || "").trim();
      // Ignore empty transcripts or a stray "stop" right after TTS ended; keep listening for a real prompt.
      if (!clean || isStopCommand(clean)) {
        listenForQuestion();
        return;
      }
      pauseListening();
      onTranscript?.(clean);
    } catch (err) {
      if (stopped || token !== modeToken || err?.name === "AbortError") return;
      activeAbort = null;
      if (isNothingHeardError(err)) {
        listenForQuestion();
        return;
      }
      onError?.(err.message || "Transcription failed.");
      setTimeout(() => {
        if (!stopped && token === modeToken) listenForQuestion();
      }, 800);
    }
  }

  function pauseListening() {
    if (stopped) return;
    resetMode("thinking");
    emitState("thinking");
  }

  function watchForStop(currentAnswer, onStopDetected) {
    if (stopped || !stream || !analyser) return;
    const token = resetMode("barge");
    emitState("speaking");

    const armedAt = Date.now() + BARGE_SETTLE_MS;
    let bleedFloor = Math.max(noiseFloor, 0.008);
    let aboveTicks = 0;
    let inBurst = false;
    let burstStartedAt = 0;
    let quietSince = null;
    let transcribingBurst = false;
    let pendingBurstBlob = null;

    startFreshRecorder();

    const checkBurstBlob = async (blob) => {
      if (!blob || blob.size < MIN_BLOB_BYTES || stopped || token !== modeToken) return;
      if (transcribingBurst) {
        pendingBurstBlob = blob;
        return;
      }
      transcribingBurst = true;
      const ctrl = new AbortController();
      activeAbort = ctrl;
      try {
        const { text } = await api.transcribe(blob, { signal: ctrl.signal });
        if (stopped || token !== modeToken) return;
        activeAbort = null;
        if (isStopCommand(text, currentAnswer)) {
          pendingBurstBlob = null;
          resetMode("idle");
          onStopDetected?.();
          return;
        }
      } catch {
        // Ignore non-speech bursts or aborted requests while TTS continues.
      } finally {
        if (activeAbort === ctrl) activeAbort = null;
        transcribingBurst = false;
        if (pendingBurstBlob && !stopped && token === modeToken) {
          const next = pendingBurstBlob;
          pendingBurstBlob = null;
          checkBurstBlob(next);
        }
      }
    };

    intervalId = setInterval(() => {
      if (stopped || token !== modeToken || !analyser) return;
      const now = Date.now();
      const rms = computeRms(analyser, pcmBuf);
      if (now < armedAt) return;

      const bargeThreshold = Math.max(0.024, Math.min(0.11, bleedFloor * 2.2 + 0.01));
      const keepThreshold = bargeThreshold * 0.75;

      if (!inBurst) {
        if (rms >= bargeThreshold) {
          aboveTicks += 1;
          if (aboveTicks >= BARGE_START_TICKS) {
            inBurst = true;
            burstStartedAt = now - BARGE_START_TICKS * TICK_MS;
            quietSince = null;
          }
        } else {
          aboveTicks = 0;
          if (rms < bleedFloor) {
            bleedFloor = bleedFloor * 0.9 + rms * 0.1;
          } else if (rms < bargeThreshold) {
            bleedFloor = Math.min(0.055, bleedFloor * 0.97 + rms * 0.03);
          }
          if (now - recorderStartedAt >= BARGE_IDLE_RECYCLE_MS && rms < keepThreshold) {
            startFreshRecorder();
          }
        }
        return;
      }

      if (rms >= keepThreshold) {
        quietSince = null;
      } else if (quietSince === null) {
        quietSince = now;
      }

      const burstDuration = now - burstStartedAt;
      const quietFor = quietSince ? now - quietSince : 0;
      const endedByQuiet = quietFor >= BARGE_QUIET_END_MS && burstDuration >= BARGE_MIN_BURST_MS;
      const endedByCap = burstDuration >= BARGE_MAX_BURST_MS;

      if (endedByQuiet || endedByCap) {
        inBurst = false;
        aboveTicks = 0;
        quietSince = null;
        stopRecorderAndCollect().then((blob) => {
          if (!stopped && token === modeToken) {
            startFreshRecorder();
            checkBurstBlob(blob);
          }
        });
      }
    }, TICK_MS);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    resetMode("idle");
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    analyser = null;
    pcmBuf = null;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  }

  return {
    start,
    listenForQuestion,
    pauseListening,
    watchForStop,
    stop,
    isActive: () => !stopped,
  };
}
