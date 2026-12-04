// Reads answers aloud with the browser's speechSynthesis (TTS_PROVIDER=browser).
const GENERAL_PREFIX = "[It was not covered in this lecture, but this is the answer to your question]";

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

export function stopSpeaking() {
  if (canSpeak()) window.speechSynthesis.cancel();
}

export function speak(answer, { onStart, onEnd } = {}) {
  if (!canSpeak()) return;
  const text = speechText(answer);
  if (!text) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  u.onstart = () => onStart?.();
  u.onend = () => onEnd?.();
  u.onerror = () => onEnd?.();
  window.speechSynthesis.speak(u);
}
