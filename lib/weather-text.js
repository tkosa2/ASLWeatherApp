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

function buildScript(r) {
  const deg = r.units === "C" ? "degrees Celsius" : "degrees";
  const lines = [
    `Hello! Weather for ${r.city}.`,
    `Now it is ${r.condition.phrase}.`,
    `Temperature is ${r.temperature} ${deg}.`,
    `Today high ${r.high}, low ${r.low}.`,
  ];
  if (r.rainChance >= 30) lines.push(`Chance of rain is ${r.rainChance} percent.`);
  if (r.wind >= (r.units === "C" ? 30 : 20)) lines.push("It is windy today.");
  lines.push(adviceFor(r));
  return lines.join(" ");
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

module.exports = { describeWeather, buildScript, CONDITIONS };
