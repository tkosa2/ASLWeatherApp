// Turns what Sign-Speak recognized ("WEATHER SEATTLE?", "S-E-A-T-T-L-E", "what weather in denver")
// into a city name to look up.

const FILLER = new Set([
  "weather", "what", "whats", "how", "is", "the", "in", "at", "for", "today", "now", "tomorrow", "please",
  "tell", "me", "show", "you", "i", "want", "know", "city", "forecast", "temperature", "hello", "hi", "there",
  "question", "wh-q", "ix", "pro", "it", "a", "an", "of", "about", "check", "will", "hey", "like", "can",
  "do", "does", "there", "here", "going", "to", "be", "outside", "um", "uh", "so", "ok", "okay", "tonight",
]);

export function cityFromSigns(text) {
  if (!text) return "";
  let t = String(text)
    .replace(/fs-/gi, "")
    // fingerspelled letters "S-E-A-T-T-L-E" or "S E A T T L E" -> "SEATTLE"
    .replace(/\b(?:[A-Za-z][-\s]){2,}[A-Za-z]\b/g, (m) => m.replace(/[-\s]/g, ""))
    .replace(/[^A-Za-z\s'.-]/g, " ");
  const words = t.split(/\s+/).filter(Boolean).filter((w) => !FILLER.has(w.toLowerCase().replace(/[.'-]/g, "")));
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ").trim();
}
