import { BearStage, idleFrame } from "./js/bear3d.js";
import { trackVideo, frameAt, loadTracker, compactTrack, stitch } from "./js/tracker.js";
import { learnPieces } from "./js/library.js";
import { SignIn } from "./js/signin.js";
import { cityFromSigns } from "./js/city-from-signs.mjs";
import { actionsForWeather, actionFrame, actionDuration } from "./js/actions.js";

const $ = (id) => document.getElementById(id);
const ICONS = { sun: "☀️", partly: "⛅", cloud: "☁️", fog: "🌫️", rain: "🌧️", snow: "❄️", storm: "⛈️" };

const stage = new BearStage($("bearCanvas"));
const pip = $("signVideo");
let show = null; // stitched performance: { frames, fps, duration, timeline, pieces }
let clock = 0;
let speed = 1;
let playing = false;
let currentPiece = -1;
let outfit = {}; // what Bruno wears for this report
let acting = null; // weather actions before signing: { queue: [kind], t, done }
let weatherActions = []; // the actions that fit this report's weather
const IDLE_GAP = 4; // seconds of rest between repeats of the weather actions while waiting

// ---------- Animation loop ----------
let last = performance.now();
let idleT = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  idleT += dt;
  if (acting) {
    acting.t += dt;
    if (acting.t >= actionDuration(acting.queue[0])) {
      const kind = acting.queue.shift();
      // The scarf and umbrella stay on once Bruno has put them on.
      if (kind === "scarf") stage.setOutfit({ ...stage.outfitFlags(), scarf: true });
      if (kind === "umbrella") stage.setOutfit({ ...stage.outfitFlags(), umbrella: true });
      acting.t = 0;
      if (!acting.queue.length) {
        const done = acting.done;
        acting = null;
        done();
      }
    }
    if (acting) stage.apply(actionFrame(acting.queue[0], acting.t));
  } else if (playing && show) {
    clock += dt * speed;
    if (clock >= show.duration) {
      playing = false;
      idleT = 0;
      setCaption("");
      pip.pause();
    } else {
      stage.apply(frameAt(show, clock));
      syncPiece();
    }
  }
  // While waiting for the next city, Bruno keeps repeating his weather actions with a short rest between.
  if (!playing && !acting && show && weatherActions.length && idleT >= IDLE_GAP) {
    act(weatherActions, () => { idleT = 0; });
  }
  if (!playing && !acting) stage.apply(idleFrame(idleT, !show));
  stage.render(dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
window.__bear = { stage, get show() { return show; }, act: (kinds, done = () => {}) => act(kinds, done) }; // handy for debugging

// Caption and the optional picture-in-picture follow whichever piece is being signed.
function syncPiece() {
  const i = show.timeline.findIndex((t) => clock >= t.start && clock < t.end);
  if (i < 0 || i === currentPiece) return;
  currentPiece = i;
  const t = show.timeline[i];
  setCaption(t.text.toUpperCase());
  if (!pip.hidden) {
    pip.src = show.pieces[i].videoUrl;
    pip.currentTime = t.sourceStart;
    pip.playbackRate = speed;
    pip.play().catch(() => {});
  }
}

function setCaption(text) {
  $("caption").textContent = text;
  $("caption").hidden = !text;
}

// ---------- UI helpers ----------
function showError(msg) {
  $("error").textContent = msg;
  $("error").hidden = !msg;
}

function setLoading(on, text, progress) {
  $("spinner").hidden = !on;
  if (text) $("spinnerText").textContent = text;
  $("bar").hidden = progress === undefined;
  if (progress !== undefined) $("barFill").style.width = `${Math.round(progress * 100)}%`;
  $("go").disabled = on;
}

function renderCard(r) {
  $("icon").textContent = ICONS[r.condition.icon] || "🌤️";
  $("place").textContent = r.city;
  $("region").textContent = r.region;
  $("temp").textContent = r.temperature;
  $("unit").textContent = `°${r.units}`;
  $("cond").textContent = `${r.condition.label}, feels like ${r.feelsLike}°`;
  $("high").textContent = `${r.high}°`;
  $("low").textContent = `${r.low}°`;
  $("rain").textContent = `${r.rainChance}%`;
  $("wind").textContent = `${r.wind} ${r.windUnit}`;
  $("script").textContent = r.script;
  $("gloss").textContent = r.gloss;
  $("card").hidden = false;
  $("stage").dataset.weather = r.condition.icon;
  stage.setWeather(r.condition.icon);
  const feelsF = r.units === "C" ? (r.feelsLike * 9) / 5 + 32 : r.feelsLike;
  const hot = feelsF >= 85;
  const rainy = ["rain", "storm"].includes(r.condition.icon) || r.rainChance >= 50;
  outfit = { scarf: feelsF <= 45, sunglasses: hot, bottle: hot, umbrella: rainy };
  // The scarf and umbrella go on during the weather actions, right before Bruno signs.
  stage.setOutfit({ ...outfit, scarf: false, umbrella: false });
}

// Play the weather actions (umbrella, glass of water, scarf), then call done.
function act(kinds, done) {
  if (!kinds.length) return done();
  $("screenMsg").hidden = true;
  acting = { queue: kinds.slice(), t: 0, done };
}

// Cut an action short (new city or "Sign again"), leaving Bruno fully dressed for the weather.
function stopActing() {
  if (!acting) return;
  acting = null;
  stage.setOutfit(outfit);
}

function play() {
  clock = 0;
  currentPiece = -1;
  playing = true;
  $("screenMsg").hidden = true;
}

// ---------- Main flow ----------
$("search").addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("");
  const city = $("city").value.trim();
  const units = new FormData(e.target).get("units");
  if (!city) return;

  playing = false;
  acting = null;
  weatherActions = [];
  setLoading(true, "Checking the sky…");
  try {
    const wres = await fetch(`/api/weather?city=${encodeURIComponent(city)}&units=${units}`);
    const report = await wres.json();
    if (!wres.ok) throw new Error(report.error || "Could not get the weather.");
    renderCard(report);

    const pieces = await learnPieces(report.pieces, (msg, p) => setLoading(true, msg, p));
    show = { ...stitch(pieces, { sentenceStarts: report.sentenceStarts }), pieces };
    $("controls").hidden = false;
    setLoading(false);
    weatherActions = actionsForWeather({ rainy: outfit.umbrella, cold: outfit.scarf, hot: outfit.bottle });
    act(weatherActions, play);
  } catch (err) {
    console.error(err);
    showError(err.message);
    setLoading(false);
  }
});

$("replay").addEventListener("click", () => {
  if (!show) return;
  stopActing();
  play();
});

function setSpeed(rate, btn) {
  speed = rate;
  pip.playbackRate = rate;
  for (const b of [$("slower"), $("normal")]) b.setAttribute("aria-pressed", String(b === btn));
}
$("slower").addEventListener("click", (e) => setSpeed(0.6, e.currentTarget));
$("normal").addEventListener("click", (e) => setSpeed(1, e.currentTarget));
$("showVideo").addEventListener("click", (e) => {
  pip.hidden = !pip.hidden;
  if (pip.hidden) pip.pause();
  currentPiece = -1; // resync on the next frame
  e.currentTarget.setAttribute("aria-pressed", String(!pip.hidden));
});

// ---------- Sign a city to Bruno (IRIS 5 live recognition) ----------
const signIn = new SignIn({
  onStatus: (msg) => { $("liveStatus").textContent = msg; },
  onActivity: (state) => { $("live").dataset.activity = state; },
  onCaption: (segments) => {
    $("liveCaption").replaceChildren(...segments.map((seg) => {
      const span = document.createElement("span");
      span.className = seg.status || "final";
      span.textContent = `${seg.text} `;
      return span;
    }));
  },
  onFinal: (text) => {
    const city = cityFromSigns(text);
    if (!city) { $("liveStatus").textContent = `I saw "${text}". Try signing a city name.`; return; }
    if ($("go").disabled) return; // Bruno is still getting the last report
    $("liveStatus").textContent = `Getting the weather for ${city}…`;
    $("city").value = city;
    $("search").requestSubmit();
  },
  onEnded: (reason) => {
    if (reason && reason !== "stopped") showError(`Live signing stopped: ${reason}`);
    $("live").hidden = true;
    $("signBtn").setAttribute("aria-pressed", "false");
    $("signBtn").textContent = "🤟 Sign a city";
  },
});

$("signBtn").addEventListener("click", async () => {
  if (signIn.active) return signIn.stop();
  showError("");
  $("live").hidden = false;
  $("liveCaption").textContent = "";
  $("signBtn").setAttribute("aria-pressed", "true");
  $("signBtn").textContent = "■ Stop signing";
  try {
    await signIn.start($("cam"));
  } catch (err) {
    console.error(err);
    showError(err.message);
    signIn.stop();
    $("live").hidden = true;
    $("signBtn").setAttribute("aria-pressed", "false");
    $("signBtn").textContent = "🤟 Sign a city";
  }
});

// Share links like /?city=Denver
const params = new URLSearchParams(location.search);
if (params.get("city")) {
  $("city").value = params.get("city");
  $("search").requestSubmit();
}
