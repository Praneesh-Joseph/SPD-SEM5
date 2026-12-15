// Reads answers aloud with the browser's speechSynthesis (TTS_PROVIDER=browser).
const GENERAL_PREFIX = "[It was not covered in this lecture, but this is the answer to your question]";

// Keep a module reference to the active utterance so Chromium does not garbage-collect it
// mid-sentence (which would otherwise drop the onend event and stall hands-free mode).
let activeUtterance = null;
let finishActive = null;
let watchdogTimer = null;

export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;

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

function clearWatchdog() {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

export function stopSpeaking() {
  clearWatchdog();
  const finish = finishActive;
  finishActive = null;
  activeUtterance = null;
  if (canSpeak()) window.speechSynthesis.cancel();
  finish?.({ cancelled: true });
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

  // Cancel any previous utterance first (marking it cancelled so its onEnd does not re-trigger listening).
  stopSpeaking();

  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  activeUtterance = u;

  let started = false;
  let settled = false;
  const createdAt = Date.now();

  const finish = (info = { cancelled: false }) => {
    if (settled) return;
    settled = true;
    clearWatchdog();
    if (activeUtterance === u) activeUtterance = null;
    if (finishActive === finish) finishActive = null;
    onEnd?.(info);
  };
  finishActive = finish;

  u.onstart = () => {
    if (settled) return;
    started = true;
    onStart?.();
  };
  u.onend = () => finish({ cancelled: false });
  u.onerror = () => finish({ cancelled: false });

  window.speechSynthesis.speak(u);

  // Watchdog for Windows Chromium speechSynthesis edge cases where onend or onstart occasionally fails to fire.
  watchdogTimer = setInterval(() => {
    if (settled) {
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
