const $ = (id) => document.getElementById(id);

const ICONS = { sun: "☀️", partly: "⛅", cloud: "☁️", fog: "🌫️", rain: "🌧️", snow: "❄️", storm: "⛈️" };
const HATS = { sun: "🕶️", partly: "🧢", cloud: "🧢", fog: "🧣", rain: "☂️", snow: "🎿", storm: "⛑️" };

const bear = $("bear");
const video = $("signVideo");
let currentUrl = null;
let lastScript = "";

function setMood(mood) {
  bear.dataset.mood = mood;
}

function showError(msg) {
  const el = $("error");
  el.textContent = msg;
  el.hidden = !msg;
}

function setLoading(on, text) {
  $("spinner").hidden = !on;
  if (text) $("spinnerText").textContent = text;
  $("go").disabled = on;
}

function renderCard(r) {
  $("icon").textContent = ICONS[r.condition.icon] || "🌤️";
  $("hat").textContent = HATS[r.condition.icon] || "";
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

function playVideo(blob) {
  if (currentUrl) URL.revokeObjectURL(currentUrl);
  currentUrl = URL.createObjectURL(blob);
  video.src = currentUrl;
  bear.classList.add("has-video");
  $("controls").hidden = false;
  video.currentTime = 0;
  video.play().catch(() => {});
}

video.addEventListener("play", () => setMood("signing"));
video.addEventListener("ended", () => setMood("idle"));
video.addEventListener("pause", () => setMood("idle"));

$("search").addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("");
  const city = $("city").value.trim();
  const units = new FormData(e.target).get("units");
  if (!city) return;

  setLoading(true, "Checking the sky…");
  try {
    const wres = await fetch(`/api/weather?city=${encodeURIComponent(city)}&units=${units}`);
    const report = await wres.json();
    if (!wres.ok) throw new Error(report.error || "Could not get the weather.");
    renderCard(report);
    lastScript = report.script;

    setLoading(true, "Bruno is practicing the signs…");
    const blob = await fetchSignVideo(report.script);
    playVideo(blob);
  } catch (err) {
    showError(err.message);
    setMood("idle");
  } finally {
    setLoading(false);
  }
});

$("replay").addEventListener("click", () => {
  if (!video.src) return;
  video.currentTime = 0;
  video.play().catch(() => {});
});

function setSpeed(rate, btn) {
  video.playbackRate = rate;
  for (const b of [$("slower"), $("normal")]) b.setAttribute("aria-pressed", String(b === btn));
}
$("slower").addEventListener("click", (e) => setSpeed(0.7, e.currentTarget));
$("normal").addEventListener("click", (e) => setSpeed(1, e.currentTarget));

// Let people share a link like /?city=Denver
const params = new URLSearchParams(location.search);
if (params.get("city")) {
  $("city").value = params.get("city");
  $("search").requestSubmit();
}
