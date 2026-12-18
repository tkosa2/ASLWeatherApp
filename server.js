// ASL Weather: a tiny zero-dependency Node server.
// - Looks up weather for a city (Open-Meteo, no key needed)
// - Writes a short, ASL-friendly English script
// - Asks Sign-Speak to produce the ASL signing video (server side, so the key never reaches the browser)

const http = require("http");
const fs = require("fs");
const path = require("path");
const { describeWeather, buildScript } = require("./lib/weather-text");

const envOverrides = [];
loadEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT) || 3000;
const SIGN_SPEAK_KEY = (process.env.SIGN_SPEAK_API_KEY || "").trim();
const SIGN_SPEAK_BASE = process.env.SIGN_SPEAK_API_BASE || "https://api.sign-speak.com";
const SIGN_MODEL = process.env.SIGN_SPEAK_MODEL || "FEMALE";
const PUBLIC_DIR = path.join(__dirname, "public");
// Browser libraries served straight from node_modules
const VENDOR = {
  "/vendor/three/": path.join(__dirname, "node_modules/three/build"),
  "/vendor/mediapipe/": path.join(__dirname, "node_modules/@mediapipe/tasks-vision"),
};

// Small in-memory cache so replaying the same report does not spend API quota.
const videoCache = new Map(); // script -> Buffer
const VIDEO_CACHE_MAX = 30;

// Reads KEY=value lines from .env. Values in .env win over variables already set in the shell,
// so an old key left in the system environment can't silently override the file.
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""); // Windows editors may add a BOM
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().startsWith("#")) continue;
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/i);
    if (!m) continue;
    let value = m[2].trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1).trim();
    else value = value.replace(/\s+#.*$/, "").trim(); // allow "KEY=value # comment"
    if (process.env[m[1]] !== undefined && process.env[m[1]] !== value) envOverrides.push(m[1]);
    process.env[m[1]] = value;
  }
}

function maskKey(key) {
  return key.length > 14 ? `${key.slice(0, 10)}…${key.slice(-4)} (${key.length} characters)` : `(${key.length} characters)`;
}

async function geocode(city) {
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.searchParams.set("name", city);
  url.searchParams.set("count", "1");
  url.searchParams.set("language", "en");
  const res = await fetch(url);
  if (!res.ok) throw httpError(502, `Geocoding failed (${res.status})`);
  const data = await res.json();
  const place = data.results && data.results[0];
  if (!place) throw httpError(404, `Could not find a city called "${city}".`);
  return place;
}

async function forecast(place, units) {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", place.latitude);
  url.searchParams.set("longitude", place.longitude);
  url.searchParams.set("current", "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day");
  url.searchParams.set("daily", "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code");
  url.searchParams.set("forecast_days", "1");
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("temperature_unit", units === "C" ? "celsius" : "fahrenheit");
  url.searchParams.set("wind_speed_unit", units === "C" ? "kmh" : "mph");
  const res = await fetch(url);
  if (!res.ok) throw httpError(502, `Weather lookup failed (${res.status})`);
  return res.json();
}

async function getReport(city, units) {
  const place = await geocode(city);
  const wx = await forecast(place, units);
  const c = wx.current;
  const d = wx.daily;
  const report = {
    city: place.name,
    region: [place.admin1, place.country].filter(Boolean).join(", "),
    units,
    temperature: Math.round(c.temperature_2m),
    feelsLike: Math.round(c.apparent_temperature),
    high: Math.round(d.temperature_2m_max[0]),
    low: Math.round(d.temperature_2m_min[0]),
    rainChance: d.precipitation_probability_max[0] ?? 0,
    wind: Math.round(c.wind_speed_10m),
    windUnit: units === "C" ? "km/h" : "mph",
    code: c.weather_code,
    isDay: c.is_day === 1,
  };
  report.condition = describeWeather(report.code);
  report.script = buildScript(report);
  return report;
}

// Calls Sign-Speak /produce-sign. A 202 means it is still rendering: poll /produce-sign/{batch_id}.
async function produceSign(english) {
  if (!SIGN_SPEAK_KEY) throw httpError(500, "SIGN_SPEAK_API_KEY is not set on the server. Add it to .env.");
  if (videoCache.has(english)) return videoCache.get(english);

  const headers = { "Content-Type": "application/json", "X-api-key": SIGN_SPEAK_KEY };
  const res = await fetch(`${SIGN_SPEAK_BASE}/produce-sign`, {
    method: "POST",
    headers,
    body: JSON.stringify({ english, request_class: "BLOCKING", resolution: 512, model: SIGN_MODEL }),
  });

  let video;
  if (res.status === 202) {
    const { batch_id } = await res.json();
    video = await pollBatch(batch_id, headers);
  } else if (res.ok) {
    video = Buffer.from(await res.arrayBuffer());
  } else {
    const detail = await res.text().catch(() => "");
    if (res.status === 401 || res.status === 403) {
      console.error(`Sign-Speak rejected the key ${maskKey(SIGN_SPEAK_KEY)}: ${detail.slice(0, 200)}`);
      throw httpError(502, "Sign-Speak says the API key is not valid. Check SIGN_SPEAK_API_KEY in .env (see the server window for details).");
    }
    throw httpError(502, `Sign-Speak request failed (${res.status}) ${detail.slice(0, 200)}`.trim());
  }

  if (videoCache.size >= VIDEO_CACHE_MAX) videoCache.delete(videoCache.keys().next().value);
  videoCache.set(english, video);
  return video;
}

async function pollBatch(batchId, headers, { interval = 1500, maxPolls = 80 } = {}) {
  for (let i = 0; i < maxPolls; i++) {
    await new Promise((r) => setTimeout(r, interval));
    const res = await fetch(`${SIGN_SPEAK_BASE}/produce-sign/${batchId}`, { headers });
    if (res.status === 202) continue;
    if (!res.ok) throw httpError(502, `Sign-Speak polling failed (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 0) return buf;
  }
  throw httpError(504, "Sign-Speak took too long to make the video. Try again.");
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 10_000) reject(httpError(413, "Request too large"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let root = PUBLIC_DIR;
  let rel = urlPath === "/" ? "index.html" : urlPath;
  for (const [prefix, dir] of Object.entries(VENDOR)) {
    if (urlPath.startsWith(prefix)) { root = dir; rel = urlPath.slice(prefix.length); }
  }
  const file = path.normalize(path.join(root, rel));
  if (!file.startsWith(root + path.sep)) return sendJson(res, 403, { error: "Forbidden" });
  fs.readFile(file, (err, buf) => {
    if (err) return sendJson(res, 404, { error: "Not found" });
    const cache = root === PUBLIC_DIR ? "no-cache" : "public, max-age=86400";
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": cache });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");

    if (req.method === "GET" && url.pathname === "/api/weather") {
      const city = (url.searchParams.get("city") || "").trim().slice(0, 100);
      const units = url.searchParams.get("units") === "C" ? "C" : "F";
      if (!city) throw httpError(400, "Please type a city.");
      return sendJson(res, 200, await getReport(city, units));
    }

    if (req.method === "POST" && url.pathname === "/api/sign") {
      const { text } = JSON.parse((await readBody(req)) || "{}");
      const english = String(text || "").trim().slice(0, 600);
      if (!english) throw httpError(400, "Nothing to sign.");
      const video = await produceSign(english);
      res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": video.length });
      return res.end(video);
    }

    if (req.method === "GET" && url.pathname === "/api/status") {
      return sendJson(res, 200, { signSpeakConfigured: Boolean(SIGN_SPEAK_KEY) });
    }

    if (req.method === "GET") return serveStatic(req, res);
    sendJson(res, 405, { error: "Method not allowed" });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    sendJson(res, status, { error: err.message || "Something went wrong" });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`ASL Weather running at http://localhost:${PORT}`);
    if (!SIGN_SPEAK_KEY) console.warn("Warning: SIGN_SPEAK_API_KEY is not set. Copy .env.example to .env and add your key.");
    else console.log(`Sign-Speak key: ${maskKey(SIGN_SPEAK_KEY)}`);
    for (const name of envOverrides) console.log(`Note: ${name} from .env replaced a different value set in your system environment.`);
  });
}

module.exports = { server, getReport, produceSign };
