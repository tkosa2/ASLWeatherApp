import test from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchReport } from "../public/js/weather.mjs";

process.env.SIGN_CACHE_DIR = mkdtempSync(join(tmpdir(), "signs-"));
const require = createRequire(import.meta.url);
const { server } = require("../server.js");
const { resume } = require("../lib/open-meteo");

const PLACE = { name: "São Paulo", admin1: "São Paulo", country: "Brazil", country_code: "BR", population: 10021295, latitude: -23.5, longitude: -46.6 };
const WEATHER = {
  current: { temperature_2m: 70, apparent_temperature: 71, weather_code: 3, wind_speed_10m: 5, is_day: 1 },
  daily: { temperature_2m_max: [75], temperature_2m_min: [60], precipitation_probability_max: [10], weather_code: [3] },
};
const json = (body) => new Response(JSON.stringify(body));
const openMeteo = (url) => json(String(url).includes("/forecast") ? WEATHER : { results: [PLACE] });
const realFetch = globalThis.fetch;
let base;

// Runs fetchReport as the browser would. blocked: hosts the server can't connect to.
async function ask(query, { blocked = "", browser = openMeteo } = {}) {
  resume();
  const calls = { server: 0, browser: 0 };
  globalThis.fetch = async (url) => {
    calls.server++;
    if (blocked && new URL(url).host.includes(blocked)) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } });
    return openMeteo(url);
  };
  const get = (url, options) => {
    if (url.startsWith("/")) return realFetch(base + url, options);
    calls.browser++;
    return browser(url);
  };
  try { return { report: await fetchReport(new URLSearchParams(query), get), calls }; } finally { globalThis.fetch = realFetch; }
}

test.before(() => new Promise((done) => server.listen(0, () => { base = `http://localhost:${server.address().port}`; done(); })));
test.after(() => server.close());

test("the server looks things up itself when it can", async () => {
  const { report, calls } = await ask({ city: "São Paulo", units: "F" });
  assert.equal(report.city, "São Paulo");
  assert.equal(calls.browser, 0);
});

test("the browser looks things up when the server can't connect", async () => {
  const { report, calls } = await ask({ city: "São Paulo", units: "F" }, { blocked: "open-meteo.com" });
  assert.equal(report.city, "São Paulo");
  assert.equal(report.temperature, 70);
  assert.ok(calls.browser > 0);
});

test("only the city lookup is blocked", async () => {
  const { report } = await ask({ city: "São Paulo", units: "F" }, { blocked: "geocoding-api" });
  assert.equal(report.high, 75);
});

test("the viewer's own city works when the server can't connect", async () => {
  const { report } = await ask({ city: "Denver", latitude: 39.7, longitude: -105, units: "F" }, { blocked: "open-meteo.com" });
  assert.equal(report.city, "Denver");
});

test("a clear message when nobody can connect, or there is no such city", async () => {
  const fail = () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(ask({ city: "Denver", units: "F" }, { blocked: "open-meteo.com", browser: fail }), /Could not reach the weather service/);
  await assert.rejects(ask({ city: "Qqqq", units: "F" }, { blocked: "open-meteo.com", browser: () => json({}) }), /Could not find a city/);
});
