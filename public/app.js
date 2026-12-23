import { BearStage, idleFrame, attentiveFrame, foldedFrame, asQuestion } from "./js/bear3d.js";
import { frameAt, lerpFrame, stitch } from "./js/tracker.js";
import { learnPieces } from "./js/library.js";
import { SignIn } from "./js/signin.js";
import { readAnswer } from "./js/city-from-signs.mjs";
import { actionsForWeather, actionFrame, actionDuration } from "./js/actions.js";
import { CHARACTERS, characterById } from "./js/characters.js";
import { GazeWatcher, resumePoint } from "./js/gaze.mjs";

const $ = (id) => document.getElementById(id);
const ICONS = { sun: "☀️", partly: "⛅", cloud: "☁️", fog: "🌫️", rain: "🌧️", snow: "❄️", storm: "⛈️" };

// Who is signing: a link like /?character=beaver wins, then the last choice made on this computer.
const params = new URLSearchParams(location.search);
let signer = characterById(params.get("character") || recall());
const stage = new BearStage($("bearCanvas"), signer.id);
const pip = $("signVideo");
const gaze = new GazeWatcher({ onChange: () => updatePrompt(), onError: (err) => cameraError(err) });
let show = null; // stitched performance: { frames, fps, duration, timeline, pieces, questionAt }
let clock = 0;
let speed = 1;
// What Bruno is doing:
//   idle      no report yet             waiting   report ready, acting out the weather until the viewer is ready
//   greeting  eye contact before signing          signing   signing the report
//   paused    the viewer looked away    asking    eyebrows up after signing "different city, you want?"
//   asked     arms folded, waiting for a new city or "again"
let phase = "idle";
let phaseT = 0; // seconds in this phase
let greetFor = 0; // how long this greeting lasts
let ignoreGaze = false; // Start was pressed, so don't wait for eye contact during this report
let blend = null; // smooth move from the last pose: { from, t, dur }
let lastFrame = null;
let currentPiece = -1;
let outfit = {}; // what Bruno wears for this report
let answer = ""; // "yes" or "no" once the viewer has answered the question without naming a city
let acting = null; // weather actions before signing: { queue: [kind], t, done }
let weatherActions = []; // the actions that fit this report's weather
const LOOK_TO_START = 1; // seconds of looking at Bruno before he starts
const LOOK_TO_RESUME = 0.6;
const AWAY_TO_PAUSE = 1; // seconds of looking away before he stops and waits
const EYE_CONTACT = 1; // Bruno's own eye contact before HELLO and after the question
const IDLE_GAP = 4; // seconds of rest between repeats of the weather actions while waiting

// ---------- Animation loop ----------
let last = performance.now();
let idleT = 0;
function loop(now) {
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
  stage.liftSunglasses(["greeting", "signing", "paused", "asking", "asked"].includes(phase), dt);
  stage.render(dt);
  requestAnimationFrame(loop);
}

// Moves Bruno along by dt seconds and returns his pose.
function nextFrame(dt) {
  idleT += dt;
  phaseT += dt;
  const following = gaze.on && !ignoreGaze;
  switch (phase) {
    case "waiting":
      // The first round of weather actions always finishes. Repeats stop as soon as the viewer looks.
      if (following && gaze.lookFor >= LOOK_TO_START && (!acting || acting.repeat)) {
        greet(0, EYE_CONTACT);
        return attentiveFrame(idleT);
      }
      return restFrame(dt);
    case "greeting":
      if (following && gaze.awayFor >= AWAY_TO_PAUSE) pause();
      else if (phaseT >= greetFor) sign();
      return attentiveFrame(idleT);
    case "paused":
      if (following && gaze.lookFor >= LOOK_TO_RESUME) greet(clock, EYE_CONTACT / 2);
      return attentiveFrame(idleT);
    case "asking":
      if (phaseT >= EYE_CONTACT) setPhase("asked", 0.6);
      return asQuestion(attentiveFrame(idleT));
    case "asked":
      return foldedFrame(idleT);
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
  updatePrompt();
}

// Bruno looks at the viewer for a moment, then signs from the given time.
function greet(from, seconds) {
  stopActing();
  answer = "";
  clock = from;
  greetFor = seconds;
  $("screenMsg").hidden = true;
  setPhase("greeting", 0.4);
}

function sign() {
  currentPiece = -1;
  setPhase("signing", 0.35);
}

// The viewer looked away: paws down, eyes on them, ready to repeat the sentence they missed.
function pause() {
  if (phase === "signing") clock = resumePoint(show.timeline, show.sentenceStarts, clock - gaze.awayFor * speed);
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

// Play the weather actions (umbrella, glass of water, scarf).
function act(kinds, repeat = false) {
  if (!kinds.length) return;
  $("screenMsg").hidden = true;
  acting = { queue: kinds.slice(), t: 0, repeat };
}

// Cut an action short (new city or "Sign again"), leaving Bruno fully dressed for the weather.
function stopActing() {
  if (!acting) return;
  acting = null;
  stage.setOutfit(outfit);
}

// ---------- Character picker ----------
// Browsers can block storage (private windows), so remembering the choice is optional.
function recall() {
  try { return localStorage.getItem("character"); } catch { return null; }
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
  try { localStorage.setItem("character", signer.id); } catch { /* fine, just not remembered */ }
  showSigner();
}

function showSigner() {
  $("characters").querySelector(`[value=${signer.id}]`).checked = true;
  for (const el of document.querySelectorAll("[data-signer]")) el.textContent = signer.name;
  $("bearCanvas").setAttribute("aria-label", `${signer.name} the ${signer.kind}, signing the weather in ASL`);
  updatePrompt();
}
$("characters").addEventListener("change", (e) => chooseCharacter(e.target.value));

// The message and buttons over Bruno while he waits for the viewer.
function updatePrompt() {
  const asked = phase === "asking" || phase === "asked";
  const paused = phase === "paused";
  const waiting = phase === "waiting" || paused;
  $("prompt").hidden = !waiting && !asked;
  $("startBtn").hidden = asked;
  $("againBtn").hidden = !asked;
  $("answerBtn").hidden = !asked || connecting || signIn.active;
  $("startBtn").textContent = paused ? "▶ Keep going" : "▶ Start";
  $("lookBtn").hidden = asked || gaze.state !== "off";
  $("gazeBtn").setAttribute("aria-pressed", String(gaze.on));
  $("gazeBtn").textContent = { off: "👀 Eye contact: off", starting: "👀 Turning on…", on: "👀 Eye contact: on" }[gaze.state];
  if (asked) return setPrompt(questionText());
  if (!waiting) return;
  let text = paused ? "Press Keep going when you are ready." : "Press Start when you are ready.";
  if (gaze.state === "starting") text = "Turning on the camera…";
  else if (gaze.on && !gaze.faceSeen) text = "I can't see your face. Face the camera, or use the button.";
  else if (gaze.on) text = paused ? `${signer.name} is waiting. Look here to keep going.` : `Look at ${signer.name} to start the signing.`;
  setPrompt(text);
}

function setPrompt(text) {
  if ($("promptText").textContent !== text) $("promptText").textContent = text;
}

function questionText() {
  const how = signIn.active ? "Sign it" : "Type it above";
  if (answer === "yes") return `Which city? ${how}.`;
  if (answer === "no") return signIn.active ? "OK! Sign AGAIN or a city any time." : "OK! Pick a city any time.";
  return signIn.active ? "Do you want a different city? Sign it, or sign AGAIN." : "Do you want a different city?";
}

// ---------- Main flow ----------
$("search").addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("");
  const city = $("city").value.trim();
  const units = new FormData(e.target).get("units");
  if (!city) return;

  acting = null;
  weatherActions = [];
  setCaption("");
  pip.pause();
  setPhase("idle", 0.4);
  setLoading(true, "Checking the sky…");
  try {
    const wres = await fetch(`/api/weather?city=${encodeURIComponent(city)}&units=${units}`);
    const report = await wres.json();
    if (!wres.ok) throw new Error(report.error || "Could not get the weather.");
    renderCard(report);

    const pieces = await learnPieces(report.pieces, (msg, p) => setLoading(true, msg, p), signer.name);
    show = perform(pieces, await learnQuestion(report.question), report.sentenceStarts);
    $("controls").hidden = false;
    setLoading(false);
    weatherActions = actionsForWeather({ rainy: outfit.umbrella, cold: outfit.scarf, hot: outfit.bottle });
    ignoreGaze = false;
    idleT = 0;
    act(weatherActions);
    setPhase("waiting", 0.4);
  } catch (err) {
    console.error(err);
    showError(err.message);
    setLoading(false);
    if (show) setPhase("asked", 0.4);
  }
});

// The report still works without the question, so a problem here only leaves the written question.
async function learnQuestion(texts) {
  try {
    return await learnPieces(texts, (msg, p) => setLoading(true, msg, p), signer.name);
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
  if (!show || $("go").disabled) return;
  ignoreGaze = false;
  setCaption("");
  pip.pause();
  greet(0, EYE_CONTACT);
}
$("replay").addEventListener("click", signAgain);
$("againBtn").addEventListener("click", signAgain);

$("startBtn").addEventListener("click", () => {
  ignoreGaze = true;
  if (phase === "paused") greet(clock, EYE_CONTACT / 2);
  else if (phase === "waiting") greet(0, EYE_CONTACT);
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

// ---------- Eye contact (viewer's camera, checked on this computer only) ----------
function cameraError(err) {
  console.error(err);
  const why = {
    NotAllowedError: "The camera is blocked. Allow it in your browser's address bar",
    NotFoundError: "No camera was found. Plug one in",
    NotReadableError: "Another app is using the camera. Close it",
  }[err.name];
  showError(why ? `${why}, or press Start to watch without it.` : `Eye contact stopped: ${err.message} You can press Start to watch without it.`);
}

let gazeFromSignIn = false; // eye contact is sharing the "Sign a city" camera and turns off with it
function toggleGaze() {
  gazeFromSignIn = false;
  if (gaze.state !== "off") return gaze.stop();
  showError("");
  ignoreGaze = false;
  gaze.start();
}
$("gazeBtn").addEventListener("click", toggleGaze);
$("lookBtn").addEventListener("click", toggleGaze);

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
    if ($("go").disabled) return; // Bruno is still getting the last report
    const { kind, city } = readAnswer(text);
    if (kind === "repeat" && show) {
      $("liveStatus").textContent = "Signing it again…";
      return signAgain();
    }
    if ((kind === "yes" || kind === "no") && (phase === "asking" || phase === "asked")) {
      answer = kind;
      return updatePrompt();
    }
    if (kind !== "city") { $("liveStatus").textContent = `I saw "${text}". Try signing a city name.`; return; }
    $("liveStatus").textContent = `Getting the weather for ${city}…`;
    $("city").value = city;
    $("search").requestSubmit();
  },
  onEnded: (reason) => {
    if (gazeFromSignIn) { gazeFromSignIn = false; gaze.stop(); }
    if (reason && reason !== "stopped") showError(`Live signing stopped: ${reason}`);
    $("live").hidden = true;
    $("signBtn").setAttribute("aria-pressed", "false");
    $("signBtn").textContent = "🤟 Sign a city";
    updatePrompt();
  },
});

let connecting = false; // the live connection is starting
async function toggleSignIn() {
  if (signIn.active) return signIn.stop();
  if (connecting) return;
  connecting = true;
  updatePrompt();
  showError("");
  $("live").hidden = false;
  $("liveCaption").textContent = "";
  $("signBtn").setAttribute("aria-pressed", "true");
  $("signBtn").textContent = "■ Stop signing";
  try {
    await signIn.start($("cam"));
    // The camera is already on, so Bruno can use it to notice eye contact too.
    if (signIn.stream && gaze.state === "off") {
      gazeFromSignIn = true;
      gaze.start(signIn.stream.clone());
    }
  } catch (err) {
    console.error(err);
    showError(err.message);
    signIn.stop();
    $("live").hidden = true;
    $("signBtn").setAttribute("aria-pressed", "false");
    $("signBtn").textContent = "🤟 Sign a city";
  } finally {
    connecting = false;
    updatePrompt();
  }
}
$("signBtn").addEventListener("click", toggleSignIn);
$("answerBtn").addEventListener("click", toggleSignIn);

updatePrompt();
requestAnimationFrame(loop);
// Handy for debugging
window.__bear = { stage, gaze, signIn, act: (kinds) => act(kinds), get show() { return show; }, get phase() { return phase; }, get clock() { return clock; } };

// Share links like /?city=Denver
showSigner();
if (params.get("city")) {
  $("city").value = params.get("city");
  $("search").requestSubmit();
}
