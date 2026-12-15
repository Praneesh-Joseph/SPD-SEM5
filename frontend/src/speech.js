// Reads answers aloud using either local Piper neural TTS (TTS_PROVIDER=piper -> POST /voice/speak)
// or the browser's built-in speechSynthesis (TTS_PROVIDER=browser), selected via backend /health.
import { api } from "./api.js";

const GENERAL_PREFIX = "[It was not covered in this lecture, but this is the answer to your question]";
const ABBREV_END_RE = /\b(?:e\.g|i\.e|vs|dr|mr|mrs|ms|prof|fig|eq|no|sec|ch|p|pp)\.$/i;

let cachedProvider = null; // "piper" | "browser" | null
let providerPromise = null;

// Active playback state (kept at module scope so utterances/audio elements are never GC'd mid-speech).
let sessionId = 0;
let activeUtterance = null;
let activeAudio = null;
let activeBlobUrl = null;
let activeAbort = null;
let finishActive = null;
let watchdogTimer = null;

const canBrowserSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;
const canAudioPlay = () => typeof window !== "undefined" && typeof Audio !== "undefined";

export const canSpeak = () => canBrowserSpeak() || canAudioPlay();

// Same cleaning as backend/app/voice/tts.py speech_text
export function speechText(answer) {
  return (answer || "")
    .replace(GENERAL_PREFIX, "")
    .replace(/\[\s*\d+(?:\s*[,;-]\s*\d+)*\s*\]/g, "")
    .replace(/[*_`#]+/g, "")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

// Split cleaned answer into natural sentence chunks so Sentence 1 plays in ~0.25s while Sentence 2 prefetches.
export function splitSentences(answer) {
  const clean = speechText(answer);
  if (!clean) return [];

  const raw = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const merged = [];
  for (const part of raw) {
    const prev = merged[merged.length - 1];
    if (prev && (prev.length < 28 || ABBREV_END_RE.test(prev))) {
      merged[merged.length - 1] = `${prev} ${part}`;
    } else {
      merged.push(part);
    }
  }

  const out = [];
  for (const sentence of merged) {
    if (sentence.length <= 260) {
      out.push(sentence);
      continue;
    }
    let rest = sentence;
    while (rest.length > 260) {
      const slice = rest.slice(0, 240);
      let cut = Math.max(slice.lastIndexOf("; "), slice.lastIndexOf(", "), slice.lastIndexOf(" - "));
      if (cut < 80) cut = slice.lastIndexOf(" ");
      if (cut <= 0) break;
      const sepLen = rest[cut] === " " ? 1 : 2;
      out.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + sepLen).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

async function resolveProvider() {
  if (cachedProvider) return cachedProvider;
  if (!providerPromise) {
    providerPromise = api
      .health()
      .then((h) => {
        cachedProvider = h?.voice?.tts_provider || "browser";
        return cachedProvider;
      })
      .catch(() => {
        providerPromise = null;
        return "browser";
      });
  }
  return providerPromise;
}

// Eagerly resolve /health in the browser so the provider is already cached before the first answer arrives.
if (typeof window !== "undefined" && typeof fetch !== "undefined") {
  setTimeout(() => {
    resolveProvider();
  }, 0);
}

function clearWatchdog() {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

function cleanupAudio() {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  if (activeAudio) {
    activeAudio.onended = null;
    activeAudio.onerror = null;
    try {
      activeAudio.pause();
      activeAudio.removeAttribute("src");
      activeAudio.load();
    } catch {}
    activeAudio = null;
  }
  if (activeBlobUrl) {
    URL.revokeObjectURL(activeBlobUrl);
    activeBlobUrl = null;
  }
}

export function stopSpeaking() {
  sessionId += 1;
  clearWatchdog();
  cleanupAudio();
  activeUtterance = null;
  if (canBrowserSpeak()) window.speechSynthesis.cancel();
  const finish = finishActive;
  finishActive = null;
  finish?.({ cancelled: true });
}

function playWavBlob(blob, myId, onFirstPlay) {
  return new Promise((resolve, reject) => {
    if (myId !== sessionId) {
      resolve();
      return;
    }
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    activeBlobUrl = url;
    activeAudio = audio;

    const release = () => {
      audio.onended = null;
      audio.onerror = null;
      if (activeAudio === audio) activeAudio = null;
      if (activeBlobUrl === url) activeBlobUrl = null;
      URL.revokeObjectURL(url);
    };

    audio.onended = () => {
      release();
      resolve();
    };
    audio.onerror = () => {
      release();
      reject(new Error("Audio playback error"));
    };

    const playPromise = audio.play();
    onFirstPlay?.();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch((err) => {
        release();
        reject(err);
      });
    }
  });
}

function speakWithBrowser(text, myId, { onStart, finish }) {
  if (!canBrowserSpeak()) {
    finish({ cancelled: false });
    return;
  }
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  activeUtterance = u;

  let started = false;
  const createdAt = Date.now();

  u.onstart = () => {
    if (myId !== sessionId) return;
    started = true;
    onStart?.();
  };
  u.onend = () => finish({ cancelled: false });
  u.onerror = () => finish({ cancelled: false });

  window.speechSynthesis.speak(u);

  watchdogTimer = setInterval(() => {
    if (myId !== sessionId) {
      clearWatchdog();
      return;
    }
    const synth = window.speechSynthesis;
    if (started && !synth.speaking && !synth.pending) {
      finish({ cancelled: false });
    } else if (!started && !synth.speaking && !synth.pending && Date.now() - createdAt > 3000) {
      finish({ cancelled: false });
    }
  }, 250);
}

async function speakWithPiper(text, myId, { onStart, finish }) {
  const sentences = splitSentences(text);
  if (!sentences.length) {
    finish({ cancelled: false });
    return;
  }

  const ctrl = new AbortController();
  activeAbort = ctrl;
  const fetchSentence = (s) => api.speak(s, { signal: ctrl.signal });

  let nextPromise = fetchSentence(sentences[0]);
  let started = false;

  for (let i = 0; i < sentences.length; i += 1) {
    if (myId !== sessionId || ctrl.signal.aborted) return;

    let wavBlob;
    try {
      wavBlob = await nextPromise;
    } catch (err) {
      if (myId !== sessionId || ctrl.signal.aborted || err?.name === "AbortError") return;
      cleanupAudio();
      // If the first chunk failed (for example server unreachable), fall back to browser TTS seamlessly.
      if (i === 0 && canBrowserSpeak()) {
        speakWithBrowser(text, myId, { onStart, finish });
        return;
      }
      break;
    }

    if (myId !== sessionId || ctrl.signal.aborted) return;

    // Immediately prefetch the next sentence while the current sentence plays so there is zero gap.
    if (i + 1 < sentences.length) {
      nextPromise = fetchSentence(sentences[i + 1]);
      nextPromise.catch(() => {});
    }

    try {
      await playWavBlob(wavBlob, myId, () => {
        if (!started && myId === sessionId) {
          started = true;
          onStart?.();
        }
      });
    } catch {
      if (myId !== sessionId || ctrl.signal.aborted) return;
      if (i === 0 && canBrowserSpeak() && !started) {
        cleanupAudio();
        speakWithBrowser(text, myId, { onStart, finish });
        return;
      }
      break;
    }
  }

  if (myId === sessionId) {
    cleanupAudio();
    finish({ cancelled: false });
  }
}

export function speak(answer, { onStart, onEnd } = {}) {
  if (!canSpeak()) {
    onEnd?.({ cancelled: false });
    return;
  }
  const text = speechText(answer);
  if (!text) {
    onEnd?.({ cancelled: false });
    return;
  }

  // Cancel any previous playback first (marking it cancelled so its onEnd does not re-trigger listening).
  stopSpeaking();

  const myId = ++sessionId;
  let settled = false;

  const finish = (info = { cancelled: false }) => {
    if (settled) return;
    settled = true;
    clearWatchdog();
    if (activeUtterance) activeUtterance = null;
    if (finishActive === finish) finishActive = null;
    onEnd?.(info);
  };
  finishActive = finish;

  resolveProvider().then((prov) => {
    if (settled || myId !== sessionId) return;
    if (prov === "piper" && canAudioPlay()) {
      speakWithPiper(text, myId, { onStart, finish });
    } else {
      speakWithBrowser(text, myId, { onStart, finish });
    }
  });
}
