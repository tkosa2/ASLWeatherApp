// Reads a Sign-Speak signing video frame by frame with MediaPipe Holistic and turns it into
// a motion track the bear can replay: body, both hands (21 points each) and face expression.

import { FilesetResolver, HolisticLandmarker } from "@mediapipe/tasks-vision";
import * as THREE from "three";
import { P } from "./bear3d.js";

const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/latest/holistic_landmarker.task";
const WASM_URL = "/vendor/mediapipe/wasm";
const FPS = 24;
const SETUP_MS = 90_000; // the first visit downloads about 30 MB for tracking
const SEEK_MS = 8_000;

let landmarkerPromise = null;

async function createLandmarker(delegate) {
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
  return HolisticLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: "VIDEO",
    outputFaceBlendshapes: true,
    minHandLandmarksConfidence: 0.4,
  });
}

export function loadTracker() {
  if (!landmarkerPromise) {
    landmarkerPromise = createLandmarker("GPU").catch((err) => {
      console.warn("GPU tracking unavailable, using CPU", err);
      return createLandmarker("CPU");
    });
    landmarkerPromise.catch(() => { landmarkerPromise = null; }); // so the next report tries again
  }
  return within(SETUP_MS, landmarkerPromise, "Hand tracking is taking too long to download. Check the connection, then try again.");
}

// Gives up on a promise after a while. Browsers stop loading and moving videos while the page is in a
// background tab, so only time with the page in view counts, and practicing carries on when it is back.
function within(ms, promise, message) {
  const STEP = 500;
  let timer, waited = 0;
  const late = new Promise((_, reject) => {
    timer = setInterval(() => {
      if (!document.hidden && (waited += STEP) >= ms) reject(new Error(message));
    }, STEP);
  });
  return Promise.race([promise, late]).finally(() => clearInterval(timer));
}

// Lets the page update without waiting on a timer. Browsers slow timers down to one a second, and later
// one a minute, while the page is in a background tab, which made practicing look stuck.
function breathe() {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(0);
  });
}

// Moves the video to a time. If the browser never says it got there, tries once more before giving up.
async function seek(video, t) {
  const go = (time) => {
    const there = once(video, "seeked");
    video.currentTime = time;
    return within(SEEK_MS, there, "Practicing a sign stopped partway. Try again.");
  };
  try {
    await go(t);
  } catch (err) {
    if (video.error) throw err;
    console.warn(`Trying ${t.toFixed(2)}s of the signing video again`, err);
    await go(t + 0.001);
  }
}

let lastTimestamp = 0;
export let practicing = false; // true while getting ready to track or tracking a video, which needs most of the graphics card

// Track a whole video. onProgress(0..1) is called as frames are processed.
export async function trackVideo(videoUrl, onProgress = () => {}) {
  practicing = true;
  try {
    const landmarker = await loadTracker();
    return await trackFrames(landmarker, videoUrl, onProgress);
  } finally {
    practicing = false;
  }
}

async function trackFrames(landmarker, videoUrl, onProgress) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const loaded = once(video, "loadeddata");
  video.src = videoUrl;
  await within(SEEK_MS * 2, loaded, "Could not read the signing video.");
  const W = video.videoWidth || 512;
  const H = video.videoHeight || 512;
  const duration = video.duration;
  const count = Math.max(1, Math.floor(duration * FPS));
  const frames = [];

  for (let i = 0; i < count; i++) {
    const t = Math.min(i / FPS, duration - 0.001);
    await seek(video, t);
    lastTimestamp = Math.max(lastTimestamp + 1, Math.round(performance.now()));
    const res = landmarker.detectForVideo(video, lastTimestamp);
    frames.push(toFrame(res, W, H));
    if (i % 4 === 0) onProgress(i / count);
    if (i % 8 === 0) await breathe(); // keep the page responsive
  }
  onProgress(1);
  return finishTrack({ fps: FPS, duration, frames, aspect: W / H });
}

function once(el, ev) {
  return new Promise((resolve, reject) => {
    const ok = () => { cleanup(); resolve(); };
    const bad = () => { cleanup(); reject(new Error("Could not read the signing video.")); };
    const cleanup = () => { el.removeEventListener(ev, ok); el.removeEventListener("error", bad); };
    el.addEventListener(ev, ok);
    el.addEventListener("error", bad);
  });
}

// MediaPipe uses x right, y down, z away from camera. three.js: y up, z toward camera.
const world = (l) => [l.x, -l.y, -l.z];

export function toFrame(res, W, H) {
  const poseW = res.poseWorldLandmarks && res.poseWorldLandmarks[0];
  const poseImg = res.poseLandmarks && res.poseLandmarks[0];
  if (!poseW || !poseImg) return null;
  const frame = { pose: poseW.map(world), left: null, right: null, headQuat: null, face: null };

  // Match each detected hand to the nearest pose wrist so left/right never swap.
  const hands = [];
  for (const [img, wl] of [[res.leftHandLandmarks, res.leftHandWorldLandmarks], [res.rightHandLandmarks, res.rightHandWorldLandmarks]]) {
    if (img && img[0] && img[0].length === 21 && wl && wl[0] && wl[0].length === 21) hands.push({ img: img[0], world: wl[0] });
  }
  for (const h of hands) {
    const d = (i) => Math.hypot(h.img[0].x - poseImg[i].x, h.img[0].y - poseImg[i].y);
    const side = d(P.L_WR) < d(P.R_WR) ? "left" : "right";
    if (!frame[side]) frame[side] = h.world.map(world);
  }

  const face = res.faceLandmarks && res.faceLandmarks[0];
  if (face && face.length >= 468) {
    const v = (i) => new THREE.Vector3(face[i].x * W, -face[i].y * H, -face[i].z * W);
    const x = v(263).sub(v(33)).normalize(); // signer's right eye corner to left eye corner
    const upHint = v(10).sub(v(152));
    const z = new THREE.Vector3().crossVectors(x, upHint).normalize();
    const y = new THREE.Vector3().crossVectors(z, x).normalize();
    frame.headQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)).toArray();
  }

  const shapes = res.faceBlendshapes && res.faceBlendshapes[0] && res.faceBlendshapes[0].categories;
  if (shapes && shapes.length) {
    const s = Object.fromEntries(shapes.map((c) => [c.categoryName, c.score]));
    frame.face = {
      jaw: (s.jawOpen || 0) * 1.4,
      smile: ((s.mouthSmileLeft || 0) + (s.mouthSmileRight || 0)) / 2,
      browUp: Math.max(s.browInnerUp || 0, ((s.browOuterUpLeft || 0) + (s.browOuterUpRight || 0)) / 2) * 1.3,
      browDown: ((s.browDownLeft || 0) + (s.browDownRight || 0)) / 2 * 1.5,
      blinkL: s.eyeBlinkLeft || 0,
      blinkR: s.eyeBlinkRight || 0,
      puff: s.cheekPuff || 0,
      frown: ((s.mouthFrownLeft || 0) + (s.mouthFrownRight || 0)) / 2,
      pucker: Math.max(s.mouthPucker || 0, s.mouthFunnel || 0),
      squint: ((s.eyeSquintLeft || 0) + (s.eyeSquintRight || 0)) / 2,
    };
  } else if (face && face.length >= 468) {
    const d = (a, b) => Math.hypot((face[a].x - face[b].x) * W, (face[a].y - face[b].y) * H);
    const faceH = d(10, 152) || 1;
    frame.face = { jaw: Math.max(0, d(13, 14) / faceH - 0.01) * 9 };
  }
  return frame;
}

// Fill short gaps, then smooth with a small centered filter so the bear moves cleanly.
function finishTrack(track) {
  const f = track.frames;
  const firstPose = f.findIndex(Boolean);
  if (firstPose < 0) throw new Error("Could not see the signer in the video.");
  for (let i = 0; i < f.length; i++) if (!f[i]) f[i] = cloneFrame(f[i - 1] || f[firstPose]);

  for (const key of ["left", "right", "headQuat", "face"]) {
    let last = -1;
    for (let i = 0; i < f.length; i++) {
      if (f[i][key]) { last = i; continue; }
      if (last >= 0 && i - last <= 6) f[i][key] = f[last][key];
    }
  }

  const smoothed = f.map((fr, i) => {
    const a = f[Math.max(0, i - 1)], b = f[Math.min(f.length - 1, i + 1)];
    return {
      pose: blendPts([a.pose, fr.pose, b.pose]),
      left: fr.left && a.left && b.left ? blendPts([a.left, fr.left, b.left]) : fr.left,
      right: fr.right && a.right && b.right ? blendPts([a.right, fr.right, b.right]) : fr.right,
      headQuat: fr.headQuat,
      face: fr.face,
    };
  });
  track.frames = smoothed;
  return track;
}

function blendPts([a, b, c]) {
  return b.map((p, i) => p.map((v, k) => (a[i][k] + 2 * v + c[i][k]) / 4));
}

function cloneFrame(fr) {
  return JSON.parse(JSON.stringify(fr));
}

// Linear blend between two tracked frames (t in 0..1).
export function lerpFrame(a, b, t) {
  const pts = (pa, pb) => (pa && pb ? pa.map((p, i) => p.map((v, k) => v + (pb[i][k] - v) * t)) : pa || pb);
  let headQuat = a.headQuat || b.headQuat;
  if (a.headQuat && b.headQuat) {
    headQuat = new THREE.Quaternion().fromArray(a.headQuat).slerp(new THREE.Quaternion().fromArray(b.headQuat), t).toArray();
  }
  const face = {};
  for (const k of new Set([...Object.keys(a.face || {}), ...Object.keys(b.face || {})])) {
    const va = (a.face || {})[k] || 0, vb = (b.face || {})[k] || 0;
    face[k] = va + (vb - va) * t;
  }
  return { pose: pts(a.pose, b.pose), left: pts(a.left, b.left), right: pts(a.right, b.right), headQuat, face };
}

export function frameAt(track, seconds) {
  const x = Math.max(0, seconds * track.fps);
  const i = Math.min(Math.floor(x), track.frames.length - 1);
  const j = Math.min(i + 1, track.frames.length - 1);
  return lerpFrame(track.frames[i], track.frames[j], x - i);
}

// ---------- Sign library helpers ----------

// Round to millimeters so saved tracks stay small.
export function compactTrack(track) {
  const r = (v) => Math.round(v * 1000) / 1000;
  const pts = (a) => (a ? a.map((p) => p.map(r)) : null);
  return {
    fps: track.fps,
    duration: track.duration,
    aspect: track.aspect,
    frames: track.frames.map((f) => ({
      pose: pts(f.pose),
      left: pts(f.left),
      right: pts(f.right),
      headQuat: f.headQuat ? f.headQuat.map((v) => Math.round(v * 1e4) / 1e4) : null,
      face: f.face ? Object.fromEntries(Object.entries(f.face).map(([k, v]) => [k, Math.round(v * 100) / 100])) : null,
    })),
  };
}

// Each Sign-Speak clip starts and ends with the hands resting. Find the part where a hand is up and signing.
export function activeRange(track) {
  const f = track.frames;
  const isActive = (fr) => {
    const p = fr.pose;
    const hipY = (p[P.L_HIP][1] + p[P.R_HIP][1]) / 2;
    const shY = (p[P.L_SH][1] + p[P.R_SH][1]) / 2;
    const line = hipY + 0.3 * (shY - hipY);
    return p[P.L_WR][1] > line || p[P.R_WR][1] > line;
  };
  let start = f.findIndex(isActive);
  if (start < 0) return [0, f.length - 1];
  let end = f.length - 1;
  while (end > start && !isActive(f[end])) end--;
  return [Math.max(0, start - 2), Math.min(f.length - 1, end + 2)];
}

// Joins saved pieces into one performance: trims the resting parts and blends from one sign into the next.
export function stitch(pieces, { blendFrames = 4, sentenceStarts = [], sentenceBlend = 9 } = {}) {
  const breaks = new Set(sentenceStarts);
  const fps = pieces[0].track.fps;
  const frames = [];
  const timeline = [];
  pieces.forEach((piece, n) => {
    const [a, b] = activeRange(piece.track);
    const clip = piece.track.frames.slice(a, b + 1);
    if (frames.length && clip.length) {
      const from = frames[frames.length - 1];
      const k = breaks.has(n) ? sentenceBlend : blendFrames; // a slightly longer pause between sentences
      for (let i = 1; i <= k; i++) frames.push(lerpFrame(from, clip[0], easeInOut(i / (k + 1))));
    }
    timeline.push({ index: n, text: piece.text, start: frames.length / fps, sourceStart: a / piece.track.fps });
    frames.push(...clip);
  });
  const duration = frames.length / fps;
  timeline.forEach((t, i) => { t.end = i + 1 < timeline.length ? timeline[i + 1].start : duration; });
  return { fps, frames, duration, timeline };
}

function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
