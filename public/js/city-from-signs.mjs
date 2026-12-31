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

// States whose short name is also a filler word, and names that end in "City".
const STATE_FILLER = new Set(["in", "me", "hi", "ok", "or"]);
const CITY_CITIES = new Set(["kansas", "oklahoma", "mexico", "lake", "jersey", "panama", "quebec", "carson", "rapid", "sioux",
  "iowa", "dodge", "garden", "ocean", "atlantic", "johnson", "bay", "park", "minh", "guatemala", "kuwait", "york"]);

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
  const words = signWords(text);
  const filler = (w) => FILLER.has(plain(w));
  const kept = words.filter((w, i) => {
    if (!filler(w)) return true;
    const before = words[i - 1];
    if (!before || filler(before)) return false;
    // "Portland, OR" and "Kansas City": these belong to the name when they come right after it.
    return (i === words.length - 1 && STATE_FILLER.has(plain(w))) || (plain(w) === "city" && CITY_CITIES.has(plain(before)));
  });
  return kept.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ").trim();
}

function signWords(text) {
  return String(text || "")
    .replace(/fs-/gi, "")
    // fingerspelled letters "S-E-A-T-T-L-E" or "S E A T T L E" -> "SEATTLE", and a state "C-A" or "C A" -> "CA"
    .replace(/\b(?:[A-Za-z]-)+[A-Za-z]\b/g, (m) => m.replace(/-/g, ""))
    .replace(/\b(?:[A-Za-z]\s+){2,}[A-Za-z]\b/g, (m) => m.replace(/\s/g, ""))
    .replace(/\b([A-Za-z])[\s.]+([A-Za-z])\W*$/, "$1$2")
    .replace(/[^A-Za-z\s'.-]/g, " ")
    .split(/\s+/)
    .filter(plain);
}
