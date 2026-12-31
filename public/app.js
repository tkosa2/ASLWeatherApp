import { BearStage, idleFrame, attentiveFrame, foldedFrame, asQuestion } from "./js/bear3d.js";
import { frameAt, lerpFrame, stitch, practicing } from "./js/tracker.js";
import { learnPieces } from "./js/library.js";
import { Listener } from "./js/listener.js";
import { readAnswer } from "./js/city-from-signs.mjs";
import { actionsForWeather, actionFrame, actionDuration } from "./js/actions.js";
import { CHARACTERS, characterById } from "./js/characters.js";
import { startCity } from "./js/my-city.mjs";
import { resumePoint } from "./js/gaze.mjs";
import { fetchReport } from "./js/weather.mjs";

const $ = (id) => document.getElementById(id);
const ICONS = { sun: "☀️", partly: "⛅", cloud: "☁️", fog: "🌫️", rain: "🌧️", snow: "❄️", storm: "⛈️" };

// Who is signing: a link like /?character=beaver wins, then the last choice made on this computer.
const params = new URLSearchParams(location.search);
let signer = characterById(params.get("character") || recall("character"));
const stage = new BearStage($("bearCanvas"), signer.id);
const pip = $("signVideo");
let show = null; // stitched performance: { frames, fps, duration, timeline, pieces, questionAt }
let clock = 0;
let speed = 1;
// What Bruno is doing:
//   idle      no report yet             waiting   report ready, acting out the weather until the viewer is ready
//   greeting  eye contact before signing          signing   signing the report
//   paused    the viewer looked away    asking    eyebrows up after signing "different city, you want?"
//   asked     arms folded, waiting for a new city or "again"
//   listening watching the viewer sign
let phase = "idle";
let phaseT = 0; // seconds in this phase
let greetFor = 0; // how long this greeting lasts
let ignoreGaze = false; // the viewer pressed Start or tapped Bruno, so don't wait for eye contact during this report
let blend = null; // smooth move from the last pose: { from, t, dur }
let lastFrame = null;
let currentPiece = -1;
let outfit = {}; // what Bruno wears for this report
let answer = ""; // "yes" or "no" once the viewer has answered the question without naming a city
let acting = null; // weather actions before signing: { queue: [kind], t, done }
let weatherActions = []; // the actions that fit this report's weather
let loading = null; // the report being fetched, so a newer request can replace it
let problem = ""; // shown under the caption until the next thing happens
let requested = false; // a report has been asked for since the page opened
let interrupted = null; // what Bruno was doing when the viewer started signing: { phase, clock }
const LOOK_TO_START = 1; // seconds of looking at Bruno before he starts
const LOOK_TO_RESUME = 0.6;
const AWAY_TO_PAUSE = 2; // seconds of being turned away before he stops and waits
const EYE_CONTACT = 1; // Bruno's own eye contact before HELLO and after the question
const PRACTICE_FRAME_MS = 200;
const IDLE_GAP = 4; // seconds of rest between repeats of the weather actions while waiting

// ---------- Animation loop ----------
let last = performance.now();
let idleT = 0;
function loop(now) {
  requestAnimationFrame(loop);
  if (practicing && now - last < PRACTICE_FRAME_MS) return; // leave the graphics card to the practicing
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  let frame = nextFrame(dt);
  if (blend) {
    blend.t += dt;
    const u = Math.min(1, blend.t / blend.dur);
    frame = lerpFrame(blend.from, frame, u * u * (3 - 2 * u));
    if (u >= 1) blend = null;
  }
  lastFrame = frame;
  stage.apply(frame);
  // Sunglasses would hide his eyes, so they go up on his head while he is talking to the viewer.
  stage.liftSunglasses(["greeting", "signing", "paused", "asking", "asked", "listening"].includes(phase), dt);
  stage.render(dt);
}

// Moves Bruno along by dt seconds and returns his pose.
function nextFrame(dt) {
  idleT += dt;
  phaseT += dt;
  const gaze = listener.gaze;
  const following = listener.on && !ignoreGaze && $("pauseAway").checked;
  switch (phase) {
    case "waiting":
      // The first round of weather actions always finishes. Repeats stop as soon as the viewer looks.
      // Without a camera there is no eye contact to wait for.
      if ((!acting || acting.repeat) && (listener.state === "off" || (listener.on && gaze.lookFor >= LOOK_TO_START))) {
        greet(0, EYE_CONTACT);
        return attentiveFrame(idleT);
      }
      return restFrame(dt);
    case "greeting":
      if (following && gaze.awayFor >= AWAY_TO_PAUSE) pause();
      else if (phaseT >= greetFor) sign();
      return attentiveFrame(idleT);
    case "paused":
      if (!following || gaze.lookFor >= LOOK_TO_RESUME) greet(clock, EYE_CONTACT / 2);
      return attentiveFrame(idleT);
    case "asking":
      if (phaseT >= EYE_CONTACT) setPhase("asked", 0.6);
      return asQuestion(attentiveFrame(idleT));
    case "asked":
      return foldedFrame(idleT);
    case "listening":
      return attentiveFrame(idleT);
    case "signing":
      if (following && gaze.awayFor >= AWAY_TO_PAUSE) {
        pause();
        return attentiveFrame(idleT);
      }
      if (!blend) clock += dt * speed; // his paws reach the first sign before the clock starts
      if (clock >= show.duration) {
        setCaption("");
        pip.pause();
        setPhase("asking", 0.5);
        return asQuestion(attentiveFrame(idleT));
      }
      syncPiece();
      return asQuestion(frameAt(show, clock), Math.min(1, Math.max(0, (clock - show.questionAt) / 0.3)));
    default:
      return restFrame(dt);
  }
}

// Weather actions with a short rest between repeats, or just breathing when there are none.
function restFrame(dt) {
  if (acting) {
    acting.t += dt;
    if (acting.t >= actionDuration(acting.queue[0])) {
      const kind = acting.queue.shift();
      // The scarf and umbrella stay on once Bruno has put them on.
      if (kind === "scarf") stage.setOutfit({ ...stage.outfitFlags(), scarf: true });
      if (kind === "umbrella") stage.setOutfit({ ...stage.outfitFlags(), umbrella: true });
      acting.t = 0;
      if (!acting.queue.length) { acting = null; idleT = 0; }
    }
  } else if (phase === "waiting" && weatherActions.length && idleT >= IDLE_GAP) {
    act(weatherActions, true);
  }
  return acting ? actionFrame(acting.queue[0], acting.t) : idleFrame(idleT, !show);
}

function setPhase(next, blendTime = 0) {
  phase = next;
  phaseT = 0;
  if (blendTime && lastFrame) blend = { from: lastFrame, t: 0, dur: blendTime };
  updateYou();
}

// Bruno looks at the viewer for a moment, then signs from the given time.
function greet(from, seconds) {
  stopActing();
  answer = "";
  clock = from;
  greetFor = seconds;
  setPhase("greeting", 0.4);
}

function sign() {
  currentPiece = -1;
  setPhase("signing", 0.35);
}

// The viewer looked away: paws down, eyes on them, ready to repeat the sentence they missed.
function pause() {
  if (phase === "signing") clock = resumePoint(show.timeline, show.sentenceStarts, clock - listener.gaze.awayFor * speed);
  setCaption("");
  pip.pause();
  setPhase("paused", 0.5);
}

// Caption and the optional picture-in-picture follow whichever piece is being signed.
function syncPiece() {
  const i = show.timeline.findIndex((t) => clock >= t.start && clock < t.end);
  if (i < 0 || i === currentPiece) return;
  currentPiece = i;
  const t = show.timeline[i];
  const sentence = show.sentenceStarts.filter((start) => start <= i).length - 1;
  setCaption(show.captions[sentence] || "", t.text.toUpperCase());
  if (!pip.hidden) {
    pip.src = show.pieces[i].videoUrl;
    pip.currentTime = t.sourceStart;
    pip.playbackRate = speed;
    pip.play().catch(() => {});
  }
}

// What Bruno is signing: the sentence in English, and the sign itself when gloss is turned on.
function setCaption(english, sign = "") {
  if ($("captionEnglish").textContent !== english) $("captionEnglish").textContent = english;
  $("captionSign").textContent = sign;
  showCaption();
}

function showCaption() {
  $("captionEnglish").hidden = !$("showCaptions").checked;
  $("captionSign").hidden = !$("showGloss").checked;
  $("caption").hidden = !$("captionEnglish").textContent || ($("captionEnglish").hidden && $("captionSign").hidden);
}

// ---------- UI helpers ----------
function showProblem(msg) {
  problem = msg;
  updateYou();
}

function setLoading(on, text, progress = 0) {
  $("spinner").hidden = !on;
  if (text) $("spinnerText").textContent = text;
  $("barFill").style.width = `${Math.round(progress * 100)}%`;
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

// Play the weather actions (umbrella, glass of water, scarf).
function act(kinds, repeat = false) {
  if (!kinds.length) return;
  acting = { queue: kinds.slice(), t: 0, repeat };
}

// Cut an action short (new city or "Sign again"), leaving Bruno fully dressed for the weather.
function stopActing() {
  if (!acting) return;
  acting = null;
  stage.setOutfit(outfit);
}

// ---------- Character picker ----------
// Browsers can block storage (private windows), so remembering a choice is optional.
function recall(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function remember(key, value) {
  try { localStorage.setItem(key, value); } catch { /* fine, just not remembered */ }
}

for (const c of CHARACTERS) {
  const label = document.createElement("label");
  const input = Object.assign(document.createElement("input"), { type: "radio", name: "character", value: c.id });
  const face = Object.assign(document.createElement("img"), { src: `/img/${c.id}.png`, alt: "", width: 56, height: 56 });
  const name = Object.assign(document.createElement("span"), { textContent: c.name });
  const kind = Object.assign(document.createElement("small"), { textContent: c.kind });
  label.append(input, face, name, kind);
  $("characters").append(label);
}

function chooseCharacter(id) {
  signer = characterById(id);
  stage.setCharacter(signer.id);
  remember("character", signer.id);
  showSigner();
}

function showSigner() {
  $("characters").querySelector(`[value=${signer.id}]`).checked = true;
  for (const el of document.querySelectorAll("[data-signer]")) el.textContent = signer.name;
  $("bearCanvas").setAttribute("aria-label", `${signer.name} the ${signer.kind}, signing the weather in ASL`);
  updateYou();
}
$("characters").addEventListener("change", (e) => chooseCharacter(e.target.value));

// The camera panel: the viewer's own caption, and one line that says what to do next.
function updateYou() {
  $("you").dataset.camera = listener.state;
  $("you").dataset.signing = String(listener.signing);
  $("camOff").hidden = listener.state !== "off";
  $("camToggle").checked = listener.state !== "off";
  $("reportButtons").hidden = !show || Boolean(loading);
  $("startBtn").hidden = phase !== "waiting" && phase !== "paused";
  $("saidLabel").textContent = listener.signing ? "You are signing…" : listener.busy ? "Reading your signs…" : $("saidText").textContent ? "You signed" : "";
  $("said").dataset.state = listener.busy ? "progress" : $("saidText").textContent ? "done" : "empty";
  const text = listener.busy ? "" : problem || hintText();
  if ($("hint").textContent !== text) $("hint").textContent = text;
  $("hint").classList.toggle("problem", Boolean(problem) && text === problem);
}

function hintText() {
  if (loading) return "";
  const asked = phase === "asking" || phase === "asked";
  if (listener.state === "off") return asked ? "Do you want a different city? Type it in settings." : show ? "" : "No camera? Type a city in settings.";
  if (listener.state === "starting") return "Turning on the camera…";
  if (!listener.faceSeen && !["waiting", "paused"].includes(phase)) return phase === "signing" ? "" : "I can't see your face. Face the camera.";
  if (!listener.faceSeen) return `I can't see your face. Face the camera, or tap ${signer.name} to ${phase === "paused" ? "keep going" : "start"}.`;
  if (asked) {
    if (answer === "yes") return "Which city? Sign it.";
    if (answer === "no") return "OK! Sign a city or AGAIN any time.";
    return "Do you want a different city? Sign it, or sign AGAIN.";
  }
  if (phase === "idle") return `Look at ${signer.name} and sign a city.`;
  if (phase === "waiting") return `Look at ${signer.name} to see the report.`;
  if (phase === "paused") return `${signer.name} is waiting. Look here to keep going.`;
  return "";
}

// ---------- Main flow ----------
$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  const city = $("city").value.trim();
  if (!city) return;
  $("settings").close();
  $("saidText").textContent = "";
  getReport(city);
});

// city: a name to look up, or the viewer's own city from startCity()
async function getReport(city) {
  requested = true;
  const own = typeof city === "object";
  const mine = (loading = {}); // a newer request replaces this one
  const progress = (msg, p) => { if (loading === mine) setLoading(true, msg, p); };
  const units = document.querySelector("[name=units]:checked").value;
  const query = new URLSearchParams(own ? { ...city, city: city.name, units } : { city, units });
  problem = "";
  interrupted = null;
  stopActing();
  weatherActions = [];
  setCaption("");
  pip.pause();
  setPhase("idle", 0.4);
  progress("Checking the sky…", 0);
  try {
    const report = await fetchReport(query);
    if (loading !== mine) return;
    renderCard(report);
    show = null; // from here on, the old signing no longer matches the report on screen

    const pieces = await learnPieces(report.pieces, progress, signer.name);
    if (loading !== mine) return;
    const question = await learnQuestion(report.question, progress);
    if (loading !== mine) return;
    show = { ...perform(pieces, question, report.sentenceStarts), captions: report.captions };
    loading = null;
    setLoading(false);
    weatherActions = actionsForWeather({ rainy: outfit.umbrella, cold: outfit.scarf, hot: outfit.bottle });
    ignoreGaze = false;
    idleT = 0;
    act(weatherActions);
    // If the viewer is signing right now, Bruno keeps watching and starts the report afterwards.
    if (phase === "listening") interrupted = { phase: "waiting", clock: 0 };
    else setPhase("waiting", 0.4);
  } catch (err) {
    console.error(err);
    if (loading !== mine) return;
    loading = null;
    setLoading(false);
    problem = own ? "" : err.message; // the viewer didn't ask for their own city, so just start without it
    const next = show ? "asked" : "idle";
    if (phase === "listening") interrupted = { phase: next, clock: 0 };
    else setPhase(next, 0.4);
  }
}

// The report still works without the question, so a problem here only leaves the written question.
async function learnQuestion(texts, progress) {
  try {
    return await learnPieces(texts, progress, signer.name);
  } catch (err) {
    console.warn("Could not get the signs for the question", err);
    return [];
  }
}

// Joins the report and the question that follows it into one performance.
function perform(report, question, reportStarts) {
  const pieces = [...report, ...question];
  const sentenceStarts = question.length ? [...reportStarts, report.length] : reportStarts;
  const joined = stitch(pieces, { sentenceStarts });
  return { ...joined, pieces, sentenceStarts, questionAt: question.length ? joined.timeline[report.length].start : Infinity };
}

function signAgain() {
  if (!show || loading) return;
  ignoreGaze = false;
  setCaption("");
  pip.pause();
  greet(0, EYE_CONTACT);
}

// Starts or continues without waiting for eye contact.
function startNow() {
  if (phase !== "waiting" && phase !== "paused") return;
  ignoreGaze = true;
  greet(phase === "paused" ? clock : 0, phase === "paused" ? EYE_CONTACT / 2 : EYE_CONTACT);
}
$("bearCanvas").addEventListener("click", startNow);

// ---------- Settings ----------
$("gear").addEventListener("click", () => $("settings").showModal());
$("settingsClose").addEventListener("click", () => $("settings").close());
$("settings").addEventListener("click", (e) => { if (e.target === $("settings")) $("settings").close(); }); // outside the panel
$("replay").addEventListener("click", () => { $("settings").close(); signAgain(); });
$("startBtn").addEventListener("click", () => { $("settings").close(); startNow(); });
for (const el of document.querySelectorAll("[name=speed]")) {
  el.addEventListener("change", () => { speed = Number(el.value); pip.playbackRate = speed; });
}
for (const el of document.querySelectorAll("[name=units]")) {
  el.checked = el.value === (recall("units") || "F");
  el.addEventListener("change", () => remember("units", el.value));
}
$("showGloss").checked = recall("gloss") === "1";
$("glossBox").hidden = !$("showGloss").checked;
$("showGloss").addEventListener("change", (e) => {
  remember("gloss", e.target.checked ? "1" : "0");
  $("glossBox").hidden = !e.target.checked;
  showCaption();
});
$("showCaptions").checked = recall("captions") !== "0";
$("showCaptions").addEventListener("change", (e) => {
  remember("captions", e.target.checked ? "1" : "0");
  showCaption();
});
$("startHere").checked = recall("startHere") !== "0";
$("startHere").addEventListener("change", (e) => remember("startHere", e.target.checked ? "1" : "0"));
$("showVideo").addEventListener("change", (e) => {
  pip.hidden = !e.target.checked;
  if (pip.hidden) pip.pause();
  currentPiece = -1; // resync on the next frame
});

// ---------- The viewer's camera and signing ----------
function cameraError(err) {
  console.error(err);
  const why = {
    NotAllowedError: "The camera is blocked. Allow it in your browser's address bar",
    NotFoundError: "No camera was found. Plug one in",
    NotReadableError: "Another app is using the camera. Close it",
  }[err.name];
  showProblem(why ? `${why}, or type a city in settings.` : `The camera stopped: ${err.message}`);
}

const listener = new Listener($("cam"), {
  onChange: () => updateYou(),
  onCameraError: cameraError,
  onProblem: (message) => showProblem(message),
  onStart: () => {
    if (phase === "listening") return;
    problem = "";
    $("saidText").replaceChildren();
    // Bruno puts his paws down and watches. He goes back to the start of his sentence if it wasn't for him.
    const at = phase === "signing" ? resumePoint(show.timeline, show.sentenceStarts, clock) : clock;
    interrupted = { phase, clock: at };
    stopActing();
    setCaption("");
    pip.pause();
    setPhase("listening", 0.4);
  },
  onCaption: (segments) => {
    $("saidText").replaceChildren(...segments.map((seg) => {
      const span = document.createElement("span");
      span.className = seg.status || "final";
      span.textContent = `${seg.text} `;
      return span;
    }));
    updateYou();
  },
  onAnswer: (text) => reply(text),
});

// Bruno answers what the viewer signed, or goes back to what he was doing.
function reply(text) {
  const before = interrupted || { phase: "idle", clock: 0 };
  const asked = before.phase === "asking" || before.phase === "asked";
  interrupted = null;
  const { kind, city } = readAnswer(text);
  if (kind === "city") return getReport(city);
  if (kind === "repeat" && show && !loading) return signAgain();
  if ((kind === "yes" || kind === "no") && asked) answer = kind;
  else if (text) problem = "Sign a city name to get its weather.";
  clock = before.clock;
  // In the middle of a report he waits for eye contact, then repeats the sentence he was on.
  const next = { greeting: "paused", signing: "paused", asking: "asked" }[before.phase] || before.phase;
  if (next === "waiting") idleT = 0;
  setPhase(next, 0.5);
}

async function turnOnCamera() {
  problem = "";
  ignoreGaze = false;
  await listener.start();
  if (listener.on) remember("camera", "on");
}
function turnOffCamera() {
  remember("camera", "off");
  listener.stop();
  if (phase === "listening") reply("");
}
$("camStart").addEventListener("click", turnOnCamera);
$("camToggle").addEventListener("change", (e) => (e.target.checked ? turnOnCamera() : turnOffCamera()));

requestAnimationFrame(loop);
// Handy for debugging
window.__bear = { stage, listener, act: (kinds) => act(kinds), get show() { return show; }, get phase() { return phase; }, get clock() { return clock; } };

showSigner();
// Once the viewer has turned the camera on, it comes on by itself on later visits.
if (recall("camera") === "on") turnOnCamera();
// Share links like /?city=Denver
if (params.get("city")) {
  getReport(params.get("city"));
} else if ($("startHere").checked) {
  // Greet the viewer with their own city's weather (or Los Angeles), unless they have already asked for one or are signing.
  startCity().then((city) => { if (!requested && phase === "idle") getReport(city); });
}
