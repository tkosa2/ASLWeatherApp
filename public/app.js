import { BearStage, idleFrame } from "./js/bear3d.js";
import { trackVideo, frameAt, loadTracker, compactTrack, stitch } from "./js/tracker.js";
import { learnPieces } from "./js/library.js";

const $ = (id) => document.getElementById(id);
const ICONS = { sun: "☀️", partly: "⛅", cloud: "☁️", fog: "🌫️", rain: "🌧️", snow: "❄️", storm: "⛈️" };

const stage = new BearStage($("bearCanvas"));
const pip = $("signVideo");
let show = null; // stitched performance: { frames, fps, duration, timeline, pieces }
let clock = 0;
let speed = 1;
let playing = false;
let currentPiece = -1;

// ---------- Animation loop ----------
let last = performance.now();
let idleT = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  idleT += dt;
  if (playing && show) {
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
  if (!playing) stage.apply(idleFrame(idleT, !show));
  stage.render(dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
window.__bear = { stage, get show() { return show; } }; // handy for debugging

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
    play();
  } catch (err) {
    console.error(err);
    showError(err.message);
    setLoading(false);
  }
});

$("replay").addEventListener("click", () => { if (show) play(); });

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

// Share links like /?city=Denver
const params = new URLSearchParams(location.search);
if (params.get("city")) {
  $("city").value = params.get("city");
  $("search").requestSubmit();
}
