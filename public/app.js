import { BearStage, idleFrame } from "./js/bear3d.js";
import { trackVideo, frameAt, loadTracker } from "./js/tracker.js";

const $ = (id) => document.getElementById(id);
const ICONS = { sun: "☀️", partly: "⛅", cloud: "☁️", fog: "🌫️", rain: "🌧️", snow: "❄️", storm: "⛈️" };

const stage = new BearStage($("bearCanvas"));
const video = $("signVideo");
let track = null;
let currentUrl = null;
const trackCache = new Map(); // script -> { url, track }

// ---------- Animation loop ----------
let last = performance.now();
let idleT = 0;
let signing = false;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  idleT += dt;
  if (signing && track) {
    stage.apply(frameAt(track, video.currentTime));
  } else {
    stage.apply(idleFrame(idleT, !track));
  }
  stage.render(dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
window.__bear = { stage, get track() { return track; } }; // handy for debugging

// The (hidden) Sign-Speak video is the clock, so speed changes and the picture-in-picture stay in sync.
video.addEventListener("play", () => { signing = true; });
video.addEventListener("ended", () => { signing = false; idleT = 0; });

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
  $("card").hidden = false;
  $("stage").dataset.weather = r.condition.icon;
  stage.setWeather(r.condition.icon);
}

async function fetchSignVideo(text) {
  const res = await fetch("/api/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Signing failed (${res.status})`);
  }
  return res.blob();
}

function play() {
  video.currentTime = 0;
  signing = true;
  $("screenMsg").hidden = true;
  video.play().catch(() => {});
}

// ---------- Main flow ----------
$("search").addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("");
  const city = $("city").value.trim();
  const units = new FormData(e.target).get("units");
  if (!city) return;

  video.pause();
  signing = false;
  setLoading(true, "Checking the sky…");
  loadTracker().catch(() => {}); // start downloading the tracking model in parallel
  try {
    const wres = await fetch(`/api/weather?city=${encodeURIComponent(city)}&units=${units}`);
    const report = await wres.json();
    if (!wres.ok) throw new Error(report.error || "Could not get the weather.");
    renderCard(report);

    let cached = trackCache.get(report.script);
    if (!cached) {
      setLoading(true, "Getting the ASL from Sign-Speak…");
      const blob = await fetchSignVideo(report.script);
      const url = URL.createObjectURL(blob);
      setLoading(true, "Bruno is learning the signs…", 0);
      const t = await trackVideo(url, (p) => setLoading(true, "Bruno is learning the signs…", p));
      cached = { url, track: t };
      trackCache.set(report.script, cached);
    }
    if (currentUrl !== cached.url) {
      currentUrl = cached.url;
      video.src = cached.url;
      await new Promise((r) => video.addEventListener("loadeddata", r, { once: true }));
    }
    track = cached.track;
    $("controls").hidden = false;
    setLoading(false);
    play();
  } catch (err) {
    console.error(err);
    showError(err.message);
    setLoading(false);
  }
});

$("replay").addEventListener("click", () => { if (track) play(); });

function setSpeed(rate, btn) {
  video.playbackRate = rate;
  for (const b of [$("slower"), $("normal")]) b.setAttribute("aria-pressed", String(b === btn));
}
$("slower").addEventListener("click", (e) => setSpeed(0.6, e.currentTarget));
$("normal").addEventListener("click", (e) => setSpeed(1, e.currentTarget));
$("showVideo").addEventListener("click", (e) => {
  video.hidden = !video.hidden;
  e.currentTarget.setAttribute("aria-pressed", String(!video.hidden));
});

// Share links like /?city=Denver
const params = new URLSearchParams(location.search);
if (params.get("city")) {
  $("city").value = params.get("city");
  $("search").requestSubmit();
}
