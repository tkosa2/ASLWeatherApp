const test = require("node:test");
const assert = require("node:assert");
const { describeWeather, buildScript } = require("../lib/weather-text");

const base = { city: "Seattle", units: "F", temperature: 48, feelsLike: 45, high: 52, low: 41, rainChance: 80, wind: 8 };

test("maps weather codes to conditions", () => {
  assert.equal(describeWeather(0).icon, "sun");
  assert.equal(describeWeather(63).icon, "rain");
  assert.equal(describeWeather(75).icon, "snow");
  assert.equal(describeWeather(1234).label, "Mixed");
});

test("builds a short ASL-friendly script", () => {
  const s = buildScript({ ...base, condition: describeWeather(63) });
  assert.match(s, /Weather for Seattle\./);
  assert.match(s, /Temperature is 48 degrees\./);
  assert.match(s, /Chance of rain is 80 percent\./);
  assert.match(s, /Bring an umbrella\./);
});

test("skips rain chance when low and gives hot-day advice", () => {
  const s = buildScript({ ...base, temperature: 97, feelsLike: 99, rainChance: 0, condition: describeWeather(1) });
  assert.doesNotMatch(s, /rain/);
  assert.match(s, /Drink lots of water/);
});

test("uses Celsius wording", () => {
  const s = buildScript({ ...base, units: "C", temperature: 9, feelsLike: 7, condition: describeWeather(3) });
  assert.match(s, /9 degrees Celsius/);
});

test("splits a report into reusable pieces", () => {
  const { buildPieces, commonPieces } = require("../lib/weather-text");
  const pieces = buildPieces({ ...base, low: -3, condition: describeWeather(3) });
  assert.deepEqual(pieces.slice(0, 6), ["Hello!", "Weather for Seattle.", "Now it is cloudy.", "Temperature is", "48", "degrees."]);
  assert.ok(pieces.includes("minus"));
  const common = new Set(commonPieces());
  for (const p of pieces) if (p !== "Weather for Seattle.") assert.ok(common.has(p), `"${p}" should be pre-learnable`);
});
