// Turns weather numbers into short, plain sentences that translate well into ASL.
// Short sentences with one idea each give Sign-Speak the clearest signing.

const CONDITIONS = [
  { codes: [0], label: "Clear", phrase: "clear and sunny", icon: "sun" },
  { codes: [1, 2], label: "Partly cloudy", phrase: "partly cloudy", icon: "partly" },
  { codes: [3], label: "Cloudy", phrase: "cloudy", icon: "cloud" },
  { codes: [45, 48], label: "Fog", phrase: "foggy", icon: "fog" },
  { codes: [51, 53, 55, 56, 57], label: "Drizzle", phrase: "drizzling", icon: "rain" },
  { codes: [61, 63, 65, 66, 67, 80, 81, 82], label: "Rain", phrase: "raining", icon: "rain" },
  { codes: [71, 73, 75, 77, 85, 86], label: "Snow", phrase: "snowing", icon: "snow" },
  { codes: [95, 96, 99], label: "Thunderstorms", phrase: "stormy with thunder", icon: "storm" },
];

function describeWeather(code) {
  return CONDITIONS.find((c) => c.codes.includes(code)) || { label: "Mixed", phrase: "mixed", icon: "cloud" };
}

// The report is built from small reusable pieces. Each piece is signed once by Sign-Speak, saved,
// and reused in every later report, so only new pieces (a new city, a new number) need generating.
function buildPieces(r) {
  const pieces = ["Hello!", `Weather for ${r.city}.`, `Now it is ${r.condition.phrase}.`];
  pieces.push("Temperature is", ...numberPieces(r.temperature), r.units === "C" ? "degrees Celsius." : "degrees.");
  pieces.push("Today high", ...numberPieces(r.high), "low", ...numberPieces(r.low));
  if (r.rainChance >= 30) pieces.push("Chance of rain is", ...numberPieces(r.rainChance), "percent.");
  if (r.wind >= (r.units === "C" ? 30 : 20)) pieces.push("It is windy today.");
  pieces.push(adviceFor(r));
  return pieces;
}

function numberPieces(n) {
  const v = Math.round(n);
  return v < 0 ? ["minus", String(-v)] : [String(v)];
}

function buildScript(r) {
  return buildPieces(r).join(" ");
}

const ADVICE = [
  "Stay inside and be safe.", "Wear a warm coat and boots.", "Bring an umbrella.",
  "It is cold. Wear a warm coat.", "It is hot. Drink lots of water.", "Enjoy the sunshine!", "Have a nice day!",
];

// Everything a report can say except city names, for pre-learning.
function commonPieces({ numbers = true } = {}) {
  const list = ["Hello!", ...new Set(CONDITIONS.map((c) => `Now it is ${c.phrase}.`)), "Now it is mixed.",
    "Temperature is", "degrees.", "degrees Celsius.", "Today high", "low", "Chance of rain is", "percent.",
    "It is windy today.", ...ADVICE, "minus"];
  if (numbers) for (let i = 0; i <= 110; i++) list.push(String(i));
  return list;
}

function adviceFor(r) {
  const tempF = r.units === "C" ? (r.feelsLike * 9) / 5 + 32 : r.feelsLike;
  if (r.condition.icon === "storm") return "Stay inside and be safe.";
  if (r.condition.icon === "snow") return "Wear a warm coat and boots.";
  if (r.rainChance >= 50 || r.condition.icon === "rain") return "Bring an umbrella.";
  if (tempF <= 40) return "It is cold. Wear a warm coat.";
  if (tempF >= 90) return "It is hot. Drink lots of water.";
  if (r.condition.icon === "sun") return "Enjoy the sunshine!";
  return "Have a nice day!";
}

module.exports = { describeWeather, buildScript, buildPieces, commonPieces, CONDITIONS };
