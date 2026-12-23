// Turns what Sign-Speak recognized ("WEATHER SEATTLE?", "S-E-A-T-T-L-E", "what weather in denver")
// into a city name to look up, or an answer to "do you want a different city?".

const FILLER = new Set([
  "weather", "what", "whats", "how", "is", "the", "in", "at", "for", "today", "now", "tomorrow", "please",
  "tell", "me", "show", "you", "i", "want", "know", "city", "forecast", "temperature", "hello", "hi", "there",
  "question", "wh-q", "ix", "pro", "it", "a", "an", "of", "about", "check", "will", "hey", "like", "can",
  "do", "does", "there", "here", "going", "to", "be", "outside", "um", "uh", "so", "ok", "okay", "tonight",
]);

const REPEAT = new Set(["again", "repeat", "repeats", "repeating", "replay"]);
const YES = new Set(["yes", "yeah", "yep", "sure"]);
const NO = new Set(["no", "nope", "not", "dont", "thanks", "thank"]);
const OTHER = new Set(["different", "another"]);
// Words that can come with AGAIN or DIFFERENT without naming a city ("can you sign that one more time").
const WITH_REPEAT = new Set(["that", "this", "sign", "say", "see", "one", "once", "more", "time", "could", "would"]);
const WITH_OTHER = new Set(["one", "would"]);

const plain = (w) => w.toLowerCase().replace(/[.'-]/g, "");

// What the viewer meant: { kind: "repeat" | "yes" | "no" | "city" | "none", city }
export function readAnswer(text) {
  const words = signWords(text);
  const has = (set) => words.some((w) => set.has(plain(w)));
  const nothingBut = (...sets) => words.every((w) => [FILLER, ...sets].some((s) => s.has(plain(w))));

  const again = has(REPEAT) || /\b(one more time|once more)\b/i.test(words.join(" "));
  if (again && nothingBut(REPEAT, WITH_REPEAT, YES, NO)) {
    return { kind: words.some((w) => ["dont", "not"].includes(plain(w))) ? "no" : "repeat" };
  }
  if (nothingBut(YES, NO, OTHER, WITH_OTHER)) {
    if (has(NO)) return { kind: "no" };
    return { kind: has(YES) || has(OTHER) ? "yes" : "none" };
  }
  const city = cityFromSigns(words.filter((w) => ![REPEAT, YES, NO, OTHER].some((s) => s.has(plain(w)))).join(" "));
  return city ? { kind: "city", city } : { kind: "none" };
}

export function cityFromSigns(text) {
  const words = signWords(text).filter((w) => !FILLER.has(plain(w)));
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ").trim();
}

function signWords(text) {
  return String(text || "")
    .replace(/fs-/gi, "")
    // fingerspelled letters "S-E-A-T-T-L-E" or "S E A T T L E" -> "SEATTLE"
    .replace(/\b(?:[A-Za-z][-\s]){2,}[A-Za-z]\b/g, (m) => m.replace(/[-\s]/g, ""))
    .replace(/[^A-Za-z\s'.-]/g, " ")
    .split(/\s+/)
    .filter(plain);
}
