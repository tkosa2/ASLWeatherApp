// Turns weather numbers into two things:
//  - an English script, shown on the card for people who read English
//  - an ASL gloss: the signs in ASL order and grammar, which is what Bruno signs
//
// ASL is not English word-for-word. The gloss follows common ASL patterns:
//  - time and topic come first ("NOW CLOUDY", "TODAY HIGH 49 LOW 42")
//  - no "is", "the" or "a"
//  - adjectives can follow the noun ("COAT WARM")
//  - topic before comment ("UMBRELLA BRING", "RAIN CHANCE 85 PERCENT")
// Each gloss word is one reusable piece: Sign-Speak signs it once and Bruno saves it, and because
// the pieces are already in ASL order, the order Bruno signs them in is the ASL sentence.

const CONDITIONS = [
  { codes: [0], label: "Clear", phrase: "clear and sunny", gloss: ["sunny"], icon: "sun" },
  { codes: [1, 2], label: "Partly cloudy", phrase: "partly cloudy", gloss: ["some", "cloud"], icon: "partly" },
  { codes: [3], label: "Cloudy", phrase: "cloudy", gloss: ["cloudy"], icon: "cloud" },
  { codes: [45, 48], label: "Fog", phrase: "foggy", gloss: ["fog"], icon: "fog" },
  { codes: [51, 53, 55, 56, 57], label: "Drizzle", phrase: "drizzling", gloss: ["rain", "light"], icon: "rain" },
  { codes: [61, 63, 65, 66, 67, 80, 81, 82], label: "Rain", phrase: "raining", gloss: ["rain"], icon: "rain" },
  { codes: [71, 73, 75, 77, 85, 86], label: "Snow", phrase: "snowing", gloss: ["snow"], icon: "snow" },
  { codes: [95, 96, 99], label: "Thunderstorms", phrase: "stormy with thunder", gloss: ["thunder", "storm"], icon: "storm" },
];
const MIXED = { label: "Mixed", phrase: "mixed", gloss: ["weather", "mixed"], icon: "cloud" };

// One English sentence for each gloss sentence, so the caption can follow the signing.
const ADVICE = {
  storm: { english: ["Stay inside.", "Be safe."], gloss: [["stay", "inside"], ["safe"]] },
  snow: { english: ["Wear a warm coat and boots."], gloss: [["coat", "warm", "boots", "wear"]] },
  rain: { english: ["Bring an umbrella."], gloss: [["umbrella", "bring"]] },
  cold: { english: ["It is cold.", "Wear a warm coat."], gloss: [["cold"], ["coat", "warm", "wear"]] },
  hot: { english: ["It is hot.", "Drink lots of water."], gloss: [["hot"], ["water", "drink", "lots"]] },
  sun: { english: ["Enjoy the sunshine!"], gloss: [["sun", "enjoy"]] },
  nice: { english: ["Have a nice day!"], gloss: [["have", "nice", "day"]] },
};

// Signed after every report. A yes/no question keeps the topic first and is marked by raised eyebrows,
// which the browser adds to these signs.
const QUESTION = ["different", "city", "you", "want"];
const QUESTION_ENGLISH = "Do you want a different city?";

function describeWeather(code) {
  return CONDITIONS.find((c) => c.codes.includes(code)) || MIXED;
}

function adviceFor(r) {
  const tempF = r.units === "C" ? (r.feelsLike * 9) / 5 + 32 : r.feelsLike;
  if (r.condition.icon === "storm") return ADVICE.storm;
  if (r.condition.icon === "snow") return ADVICE.snow;
  if (r.rainChance >= 50 || r.condition.icon === "rain") return ADVICE.rain;
  if (tempF <= 40) return ADVICE.cold;
  if (tempF >= 90) return ADVICE.hot;
  if (r.condition.icon === "sun") return ADVICE.sun;
  return ADVICE.nice;
}

const showRain = (r) => r.rainChance >= 30;
const windy = (r) => r.wind >= (r.units === "C" ? 30 : 20);

// English for the captions, sentence by sentence in the same order as buildGloss.
function buildEnglish(r) {
  const deg = r.units === "C" ? "degrees Celsius" : "degrees";
  const lines = [
    "Hello!",
    `Weather for ${r.city}.`,
    `Now it is ${r.condition.phrase}.`,
    `Temperature is ${r.temperature} ${deg}.`,
    `Today high ${r.high}, low ${r.low}.`,
  ];
  if (showRain(r)) lines.push(`Chance of rain is ${r.rainChance} percent.`);
  if (windy(r)) lines.push("It is windy today.");
  lines.push(...adviceFor(r).english);
  return lines;
}

// The same English as one text, for the card.
const buildScript = (r) => buildEnglish(r).join(" ");

function numberSigns(n) {
  const v = Math.round(n);
  return v < 0 ? ["minus", String(-v)] : [String(v)];
}

// ASL gloss as sentences of sign pieces, in ASL order.
function buildGloss(r) {
  const degrees = r.units === "C" ? ["degrees", "Celsius"] : ["degrees"];
  const sentences = [
    ["hello"],
    [r.city, "weather"],
    ["now", ...r.condition.gloss],
    ["temperature", ...numberSigns(r.temperature), ...degrees],
    ["today", "high", ...numberSigns(r.high), "low", ...numberSigns(r.low)],
  ];
  if (showRain(r)) sentences.push(["rain", "chance", ...numberSigns(r.rainChance), "percent"]);
  if (windy(r)) sentences.push(["today", "wind", "strong"]);
  sentences.push(...adviceFor(r).gloss);
  return sentences;
}

// Written gloss, the usual way: signs in capitals, fingerspelled names marked fs-.
function glossText(sentences, city) {
  return sentences
    .map((s) => s.map((w) => (w === city ? `fs-${w.toUpperCase().replace(/\s+/g, "")}` : w.toUpperCase())).join(" "))
    .join(". ") + ".";
}

// Flat list of pieces for the sign library, plus where each sentence starts (for a longer pause).
function buildPieces(r) {
  const sentences = buildGloss(r);
  const pieces = [];
  const sentenceStarts = [];
  for (const s of sentences) {
    sentenceStarts.push(pieces.length);
    pieces.push(...s);
  }
  return { pieces, sentenceStarts, sentences };
}

// Every sign a report can use except city names, for pre-learning.
function commonPieces({ numbers = true } = {}) {
  const words = new Set(["hello", "weather", "now", "temperature", "degrees", "Celsius", "today", "high", "low",
    "rain", "chance", "percent", "wind", "strong", "minus"]);
  for (const c of [...CONDITIONS, MIXED]) c.gloss.forEach((w) => words.add(w));
  for (const a of Object.values(ADVICE)) a.gloss.flat().forEach((w) => words.add(w));
  QUESTION.forEach((w) => words.add(w));
  const list = [...words];
  if (numbers) for (let i = 0; i <= 110; i++) list.push(String(i));
  return list;
}

module.exports = { describeWeather, buildScript, buildEnglish, buildGloss, glossText, buildPieces, commonPieces, CONDITIONS, QUESTION, QUESTION_ENGLISH };
