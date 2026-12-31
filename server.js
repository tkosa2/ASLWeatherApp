// ASL Weather: a tiny zero-dependency Node server.
// - Looks up weather for a city (Open-Meteo, no key needed)
// - Writes a short, ASL-friendly English script
// - Asks Sign-Speak to produce the ASL signing video (server side, so the key never reaches the browser)

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { describeWeather, buildScript, buildEnglish, buildPieces, glossText, commonPieces, QUESTION, QUESTION_ENGLISH } = require("./lib/weather-text");
const { findCity } = require("./lib/find-city");
const { openMeteo } = require("./lib/open-meteo");

const envOverrides = [];
loadEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT) || 3000;
const SIGN_SPEAK_KEY = (process.env.SIGN_SPEAK_API_KEY || "").trim();
const SIGN_SPEAK_BASE = (process.env.SIGN_SPEAK_API_BASE || "https://api.sign-speak.com/v1").replace(/\/+$/, "");
// Older .env files used SIGN_SPEAK_MODEL=FEMALE|MALE for the signer; map that to the v1 avatar names.
const LEGACY_SIGNER = /^(FE)?MALE$/i.test(process.env.SIGN_SPEAK_MODEL || "") ? process.env.SIGN_SPEAK_MODEL.toLowerCase() : null;
const SIGN_MODEL = LEGACY_SIGNER || !process.env.SIGN_SPEAK_MODEL ? "slg.3.md" : process.env.SIGN_SPEAK_MODEL;
const SIGN_AVATAR = process.env.SIGN_SPEAK_AVATAR || `default-${LEGACY_SIGNER || "female"}`;
// Live sign recognition (IRIS 5) for signing to Bruno
const SLR_MODEL = process.env.SIGN_SPEAK_SLR_MODEL || "iris.5.glance";
const PUBLIC_DIR = path.join(__dirname, "public");
// Browser libraries served straight from node_modules
const VENDOR = {
  "/vendor/three/": path.join(__dirname, "node_modules/three/build"),
  "/vendor/mediapipe/": path.join(__dirname, "node_modules/@mediapipe/tasks-vision"),
};

// The sign library: every piece Sign-Speak has signed is saved here (video + Bruno's motion track)
// and reused, so each phrase, number or city is only generated once.
const SIGN_DIR = path.resolve(process.env.SIGN_CACHE_DIR || path.join(__dirname, "cache", "signs"));
fs.mkdirSync(SIGN_DIR, { recursive: true });
const inflight = new Map(); // key -> Promise, so two viewers never pay for the same piece twice
const MAX_TRACK_BYTES = 4 * 1024 * 1024;
const MAX_FOUND_BYTES = 2 * 1024 * 1024;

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

async function geocode(meteo, name, country) {
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.searchParams.set("name", name);
  url.searchParams.set("count", country ? "20" : "50");
  url.searchParams.set("language", "en");
  if (country) url.searchParams.set("countryCode", country);
  return (await meteo.get(url)).results || [];
}

async function findPlace(text, meteo = openMeteo()) {
  const place = await findCity(text, (name, country) => geocode(meteo, name, country));
  if (!place) throw httpError(404, `Could not find a city in "${text}". Try just the city name.`);
  return place;
}

async function forecast(meteo, place, units) {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", place.latitude);
  url.searchParams.set("longitude", place.longitude);
  url.searchParams.set("current", "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day");
  url.searchParams.set("daily", "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code");
  url.searchParams.set("forecast_days", "1");
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("temperature_unit", units === "C" ? "celsius" : "fahrenheit");
  url.searchParams.set("wind_speed_unit", units === "C" ? "kmh" : "mph");
  return meteo.get(url);
}

// where: a city to look up, or a place whose name and location are already known
// found: answers from Open-Meteo that the browser already got, by address
async function getReport(where, units, found) {
  const meteo = openMeteo(found);
  const { place, wx } = await meteo.run(async () => {
    const place = typeof where === "string" ? await findPlace(where, meteo) : where;
    return { place, wx: await forecast(meteo, place, units) };
  });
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
  const { pieces, sentenceStarts, sentences } = buildPieces(report);
  report.pieces = pieces; // ASL signs in ASL order, one reusable piece each
  report.sentenceStarts = sentenceStarts;
  report.captions = [...buildEnglish(report), QUESTION_ENGLISH]; // English for each signed sentence, then the question
  report.question = QUESTION; // asked after the report: "do you want a different city?"
  report.gloss = glossText(sentences, report.city);
  return report;
}

// Sign-Speak v1: POST /sign/generations starts a background job (202), then we poll
// GET /sign/generations/{id} until it completes and download the MP4 from output.url.
async function produceSign(english) {
  if (!SIGN_SPEAK_KEY) throw httpError(500, "SIGN_SPEAK_API_KEY is not set on the server. Add it to .env.");

  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${SIGN_SPEAK_KEY}` };
  const res = await fetch(`${SIGN_SPEAK_BASE}/sign/generations`, {
    method: "POST",
    headers: { ...headers, "Idempotency-Key": crypto.createHash("sha256").update(`${SIGN_MODEL}|${SIGN_AVATAR}|${english}`).digest("hex").slice(0, 40) },
    body: JSON.stringify({ model: SIGN_MODEL, avatar: SIGN_AVATAR, input: { text: english } }),
  });
  if (!res.ok) throw await signSpeakError(res);
  let job = await res.json();

  const deadline = Date.now() + 5 * 60 * 1000;
  while (!["completed", "failed", "canceled"].includes(job.status)) {
    if (Date.now() > deadline) throw httpError(504, "Sign-Speak took too long to make the video. Try again.");
    await new Promise((r) => setTimeout(r, 2000));
    const poll = await fetch(`${SIGN_SPEAK_BASE}/sign/generations/${encodeURIComponent(job.id)}`, { headers });
    if (!poll.ok) throw await signSpeakError(poll);
    job = await poll.json();
  }
  if (job.status !== "completed" || !job.output || !job.output.url) {
    const why = job.error ? `${job.error.code}: ${job.error.message}` : job.status;
    throw httpError(502, `Sign-Speak could not make the video (${why}).`);
  }

  const file = await fetch(job.output.url); // short-lived presigned URL, no auth header
  if (!file.ok) throw httpError(502, `Could not download the signing video (${file.status}).`);
  return Buffer.from(await file.arrayBuffer());
}

// Mints a short-lived client secret for one real-time (WebRTC) recognition session.
// The browser uses it to stream the webcam straight to Sign-Speak; the secret key never leaves the server.
async function createRealtimeSession() {
  if (!SIGN_SPEAK_KEY) throw httpError(500, "SIGN_SPEAK_API_KEY is not set on the server. Add it to .env.");
  const res = await fetch(`${SIGN_SPEAK_BASE}/realtime/client_secrets`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SIGN_SPEAK_KEY}`,
      "Content-Type": "application/json",
      "Sign-Speak-Beta": "slr-continuous",
    },
    body: JSON.stringify({
      session: {
        modalities: ["slr"],
        slr: {
          model: SLR_MODEL,
          interim: { model: "iris.5.glimpse", rate_hz: 4 },
          continuous: true, // words lock in while the person is still signing
          eagerness: "eager",
          // The browser notices when someone signs and sends slr.start and slr.stop, so Sign-Speak's own
          // sign activity detection (billed for every connected minute) stays off.
        },
      },
    }),
  });
  if (!res.ok) throw await signSpeakError(res);
  const body = await res.json();
  return {
    clientSecret: body.client_secret.value,
    expiresAt: body.client_secret.expires_at,
    iceServers: body.ice_servers || [],
    apiBase: SIGN_SPEAK_BASE,
  };
}

function normalizePiece(text) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, 300);
}

function pieceKey(text) {
  return crypto.createHash("sha256").update(`${SIGN_MODEL}|${SIGN_AVATAR}|${text.toLowerCase()}`).digest("hex").slice(0, 32);
}

const signFile = (key, ext) => path.join(SIGN_DIR, `${key}.${ext}`);

function pieceInfo(key, text) {
  const tracked = fs.existsSync(signFile(key, "json"));
  return { key, text, video: `/api/signs/${key}.mp4`, track: tracked ? `/api/signs/${key}.json` : null, learned: tracked };
}

// Returns the saved piece, generating it with Sign-Speak the first time.
async function getPiece(rawText) {
  const text = normalizePiece(rawText);
  if (!text) throw httpError(400, "Nothing to sign.");
  const key = pieceKey(text);
  if (fs.existsSync(signFile(key, "mp4"))) return { ...pieceInfo(key, text), generated: false };
  if (!inflight.has(key)) {
    inflight.set(key, (async () => {
      const video = await produceSign(text);
      fs.writeFileSync(signFile(key, "txt"), text);
      fs.writeFileSync(signFile(key, "mp4"), video);
      console.log(`Learned a new sign from Sign-Speak: "${text}"`);
    })().finally(() => inflight.delete(key)));
  }
  await inflight.get(key);
  return { ...pieceInfo(key, text), generated: true };
}

function saveTrack(key, body) {
  if (!/^[a-f0-9]{32}$/.test(key) || !fs.existsSync(signFile(key, "mp4"))) throw httpError(404, "Unknown sign.");
  const track = JSON.parse(body);
  if (!track || !Array.isArray(track.frames) || !track.frames.length || typeof track.fps !== "number") throw httpError(400, "Bad track.");
  fs.writeFileSync(signFile(key, "json"), JSON.stringify(track));
}

function librarySummary() {
  const files = fs.readdirSync(SIGN_DIR);
  const keys = files.filter((f) => f.endsWith(".mp4")).map((f) => f.slice(0, -4));
  return keys.map((k) => {
    const txt = fs.existsSync(signFile(k, "txt")) ? fs.readFileSync(signFile(k, "txt"), "utf8") : "";
    return pieceInfo(k, txt);
  });
}

async function signSpeakError(res) {
  let body = {};
  try { body = await res.json(); } catch {}
  const e = body.error || {};
  const detail = [e.code, e.message].filter(Boolean).join(": ") || res.statusText;
  if (res.status === 401 || res.status === 403) {
    console.error(`Sign-Speak rejected the key ${maskKey(SIGN_SPEAK_KEY)}: ${detail}`);
    return httpError(502, "Sign-Speak says the API key is not valid. Check SIGN_SPEAK_API_KEY in .env (see the server window for details).");
  }
  if (res.status === 402) return httpError(502, "Your Sign-Speak account is out of credits. Add credits in the Sign-Speak portal, then try again.");
  if (res.status === 429) return httpError(503, "Sign-Speak is busy or your rate limit was reached. Wait a moment and try again.");
  console.error(`Sign-Speak error ${res.status}: ${detail}`);
  return httpError(502, `Sign-Speak request failed (${res.status}) ${detail}`.trim());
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

function readBody(req, limit = 10_000) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.setEncoding("utf8"); // keeps letters like "ã" whole when they fall between two chunks
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > limit) { reject(httpError(413, "Request too large")); req.destroy(); }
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
  ".json": "application/json",
  ".mp4": "video/mp4",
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

    // POST is the same request again, with the Open-Meteo answers the server could not get itself.
    if (["GET", "POST"].includes(req.method) && url.pathname === "/api/weather") {
      const again = req.method === "POST" ? JSON.parse((await readBody(req, MAX_FOUND_BYTES)) || "{}") : {};
      const params = req.method === "POST" ? new URLSearchParams(String(again.query || "")) : url.searchParams;
      const found = again.found && typeof again.found === "object" ? again.found : {};
      const city = (params.get("city") || "").trim().slice(0, 100);
      const units = params.get("units") === "C" ? "C" : "F";
      if (!city) throw httpError(400, "Please type a city.");
      // The viewer's own city comes with its location, so there is nothing to look up.
      if (params.has("latitude")) {
        const text = (key) => (params.get(key) || "").trim().slice(0, 100);
        const latitude = parseFloat(text("latitude")), longitude = parseFloat(text("longitude"));
        if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) throw httpError(400, "Bad location.");
        return sendJson(res, 200, await getReport({ name: city, admin1: text("region"), country: text("country"), latitude, longitude }, units, found));
      }
      return sendJson(res, 200, await getReport(city, units, found));
    }

    // Get one piece of signing: reused from the library, or generated once by Sign-Speak.
    if (req.method === "POST" && url.pathname === "/api/piece") {
      const { text } = JSON.parse((await readBody(req)) || "{}");
      return sendJson(res, 200, await getPiece(text));
    }

    // Save Bruno's motion for a piece, tracked in the browser, so nobody has to track it again.
    const trackMatch = url.pathname.match(/^\/api\/signs\/([a-f0-9]{32})\.json$/);
    if (req.method === "PUT" && trackMatch) {
      saveTrack(trackMatch[1], await readBody(req, MAX_TRACK_BYTES));
      return sendJson(res, 200, { ok: true });
    }

    const fileMatch = url.pathname.match(/^\/api\/signs\/([a-f0-9]{32})\.(mp4|json)$/);
    if (req.method === "GET" && fileMatch) {
      const file = signFile(fileMatch[1], fileMatch[2]);
      if (!fs.existsSync(file)) throw httpError(404, "Not learned yet.");
      const size = fs.statSync(file).size;
      const headers = { "Content-Type": MIME["." + fileMatch[2]], "Cache-Control": "no-cache", "Accept-Ranges": "bytes" };
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
      if (range && (range[1] || range[2])) { // video seeking asks for byte ranges
        const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        if (start >= size || start > end) { res.writeHead(416, { "Content-Range": `bytes */${size}` }); return res.end(); }
        res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, { ...headers, "Content-Length": size });
      return fs.createReadStream(file).pipe(res);
    }

    // Hang up a live call with the secret key. The browser's one-session client secret can stop
    // working once the session is over, so hanging up from the browser can fail with 401.
    if (req.method === "POST" && url.pathname === "/api/realtime/hangup") {
      const { callId } = JSON.parse((await readBody(req)) || "{}");
      if (!/^call_[A-Za-z0-9]+$/.test(String(callId || ""))) throw httpError(400, "Bad call id.");
      const r = await fetch(`${SIGN_SPEAK_BASE}/realtime/calls/${callId}`, { method: "DELETE", headers: { Authorization: `Bearer ${SIGN_SPEAK_KEY}` } });
      if (!r.ok && r.status !== 404 && r.status !== 409) console.warn(`Sign-Speak hang up returned ${r.status}`);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/realtime/session") {
      return sendJson(res, 200, await createRealtimeSession());
    }

    if (req.method === "GET" && url.pathname === "/api/library") {
      const numbers = url.searchParams.get("numbers") !== "0";
      const common = commonPieces({ numbers }).map((t) => pieceInfo(pieceKey(normalizePiece(t)), normalizePiece(t)));
      for (const c of common) c.saved = fs.existsSync(signFile(c.key, "mp4"));
      return sendJson(res, 200, { common, saved: librarySummary().length });
    }

    if (req.method === "GET" && url.pathname === "/api/status") {
      return sendJson(res, 200, { signSpeakConfigured: Boolean(SIGN_SPEAK_KEY) });
    }

    if (req.method === "GET") return serveStatic(req, res);
    sendJson(res, 405, { error: "Method not allowed" });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500 && !err.lookUp) console.error(err);
    sendJson(res, status, { error: err.message || "Something went wrong", lookUp: err.lookUp });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`ASL Weather running at http://localhost:${PORT}`);
    if (!SIGN_SPEAK_KEY) console.warn("Warning: SIGN_SPEAK_API_KEY is not set. Copy .env.example to .env and add your key.");
    else console.log(`Sign-Speak key: ${maskKey(SIGN_SPEAK_KEY)} | model ${SIGN_MODEL} | avatar ${SIGN_AVATAR}`);
    for (const name of envOverrides) console.log(`Note: ${name} from .env replaced a different value set in your system environment.`);
  });
}

module.exports = { server, getReport, produceSign, getPiece, findPlace };
