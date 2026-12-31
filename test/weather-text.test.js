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

test("signs in ASL order, not English order", () => {
  const { buildPieces, buildGloss, glossText, commonPieces, QUESTION } = require("../lib/weather-text");
  const r = { ...base, low: -3, condition: describeWeather(3) };
  const sentences = buildGloss(r);
  assert.deepEqual(sentences.slice(0, 5), [
    ["hello"], ["Seattle", "weather"], ["now", "cloudy"], ["temperature", "48", "degrees"],
    ["today", "high", "52", "low", "minus", "3"],
  ]);
  assert.deepEqual(sentences.slice(-1)[0], ["umbrella", "bring"]);
  const flat = sentences.flat();
  for (const w of ["is", "the", "a", "an", "it", "of", "for"]) assert.ok(!flat.includes(w), `no English filler "${w}"`);
  assert.equal(glossText(sentences, "Seattle").split(". ")[1], "fs-SEATTLE WEATHER");
  const { pieces, sentenceStarts } = buildPieces(r);
  assert.deepEqual(sentenceStarts.slice(0, 3), [0, 1, 3]);
  const common = new Set(commonPieces());
  for (const p of [...pieces, ...QUESTION]) if (p !== "Seattle") assert.ok(common.has(p), `"${p}" should be pre-learnable`);
});

test("every signed sentence has its own English caption", () => {
  const { buildEnglish, buildGloss, CONDITIONS } = require("../lib/weather-text");
  for (const { codes } of [...CONDITIONS, { codes: [1234] }]) {
    for (const feelsLike of [20, 60, 99]) for (const rainChance of [0, 40, 80]) for (const wind of [5, 40]) {
      const r = { ...base, city: "St. Louis", feelsLike, rainChance, wind, condition: describeWeather(codes[0]) };
      const english = buildEnglish(r), gloss = buildGloss(r);
      assert.equal(english.length, gloss.length, JSON.stringify([english, gloss]));
      const at = gloss.findIndex((s) => s[0] === "rain" && s[1] === "chance");
      if (at >= 0) assert.match(english[at], /Chance of rain/);
    }
  }
});
