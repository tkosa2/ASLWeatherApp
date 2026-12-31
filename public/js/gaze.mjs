// Notices when the viewer looks at Bruno, so he can start signing on eye contact and wait when they look away.
// The camera picture is checked in the browser with MediaPipe Face Landmarker and is never saved or uploaded.
// This is an estimate of where the face and eyes point, not an exact eye tracker.

const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task";
const HANDS_URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task";
const WASM_URL = "/vendor/mediapipe/wasm";
const CHECK_MS = 100;
const DEG = 180 / Math.PI;

// How far the eyes turn (degrees) when a MediaPipe eye-look score is 1.
const EYE_YAW = 35;
const EYE_PITCH = 28;

// Limits in degrees from the camera. The screen usually sits below the camera, so looking down is allowed
// further than looking up. Once the viewer is looking, wider limits avoid flicker at the edge.
const ENTER = { yaw: 22, up: 20, down: 32 };
const STAY = { yaw: 30, up: 28, down: 40 };

// Direction of the viewer's gaze relative to the camera: yaw + is the viewer's left, pitch + is up.
// matrix: MediaPipe's 4x4 facial transformation (column-major). shapes: { eyeLookInLeft: 0..1, ... }
export function readGaze(matrix, shapes = {}) {
  const [fx, fy, fz] = [matrix[8], matrix[9], matrix[10]]; // where the face points
  const [tx, ty, tz] = [matrix[12], matrix[13], matrix[14]]; // where the head is, camera at the origin
  const yaw = (Math.atan2(fx, fz) - Math.atan2(-tx, -tz)) * DEG;
  const pitch = (Math.atan2(fy, Math.hypot(fx, fz)) - Math.atan2(-ty, Math.hypot(tx, tz))) * DEG;
  const s = (k) => shapes[k] || 0;
  // Closed eyes say nothing about direction, so a blink falls back to the head alone.
  if ((s("eyeBlinkLeft") + s("eyeBlinkRight")) / 2 > 0.6) return { yaw, pitch };
  const eyeYaw = (s("eyeLookOutLeft") - s("eyeLookInLeft") + s("eyeLookInRight") - s("eyeLookOutRight")) / 2;
  const eyePitch = (s("eyeLookUpLeft") + s("eyeLookUpRight") - s("eyeLookDownLeft") - s("eyeLookDownRight")) / 2;
  return { yaw: yaw + eyeYaw * EYE_YAW, pitch: pitch + eyePitch * EYE_PITCH };
}

export function isFacing(gaze, wasFacing = false) {
  if (!gaze) return false;
  const lim = wasFacing ? STAY : ENTER;
  return Math.abs(gaze.yaw) <= lim.yaw && gaze.pitch <= lim.up && gaze.pitch >= -lim.down;
}

// Adds up how long the viewer has been looking or looking away, ignoring dropouts shorter than 0.3 s.
export class LookTimer {
  constructor() { this.reset(); }
  reset() { this.lookFor = 0; this.awayFor = 0; }
  update(facing, dt) {
    if (facing) {
      this.lookFor += dt;
      this.awayFor = 0;
    } else {
      this.awayFor += dt;
      if (this.awayFor > 0.3) this.lookFor = 0;
    }
  }
}

// Where to pick up after a pause: the start of the sentence the viewer was watching when they looked away.
export function resumePoint(timeline, sentenceStarts, seconds) {
  let at = 0;
  for (const i of sentenceStarts) {
    if (timeline[i] && timeline[i].start <= seconds) at = timeline[i].start;
  }
  return at;
}

const loading = {};
// Loads a MediaPipe model once. The next press tries again if it failed.
function loadModel(kind, url, options) {
  if (!loading[kind]) {
    loading[kind] = (async () => {
      const vision = await import("@mediapipe/tasks-vision");
      const fileset = await vision.FilesetResolver.forVisionTasks(WASM_URL);
      const create = (delegate) => vision[kind].createFromOptions(fileset, {
        baseOptions: { modelAssetPath: url, delegate },
        runningMode: "VIDEO",
        ...options,
      });
      return create("GPU").catch((err) => {
        console.warn(`GPU unavailable for ${kind}, using CPU`, err);
        return create("CPU");
      });
    })();
    loading[kind].catch(() => { delete loading[kind]; });
  }
  return loading[kind];
}
const loadFace = () => loadModel("FaceLandmarker", MODEL_URL, { numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true });
const loadHands = () => loadModel("HandLandmarker", HANDS_URL, { numHands: 2 });

export class GazeWatcher {
  // onChange() runs when the watcher turns on or off, or a face appears or disappears.
  // With hands: true it also finds the viewer's hands. onTick(now, hands) runs after every check.
  constructor({ hands = false, onChange = () => {}, onError = () => {}, onTick = () => {} } = {}) {
    Object.assign(this, { hands, onChange, onError, onTick });
    this.state = "off"; // off, starting, on
    this.faceSeen = false;
    this.facing = false;
    this.gaze = null;
    this.timer = new LookTimer();
    this.run = 0; // goes up on every start and stop, so a slow start can tell it was cancelled
  }

  get on() { return this.state === "on"; }
  get lookFor() { return this.timer.lookFor; }
  get awayFor() { return this.timer.awayFor; }

  // Pass a stream to watch a camera that is already on. The watcher stops the stream when it turns off.
  async start(stream = null) {
    this.stop();
    const run = ++this.run;
    this.state = "starting";
    this.stream = stream;
    this.onChange();
    try {
      if (!stream) {
        if (!navigator.mediaDevices) throw new Error("This browser can't use a camera on this page.");
        stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
        if (run !== this.run) return stopTracks(stream);
        this.stream = stream;
      }
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      const [face, hands] = await Promise.all([loadFace(), this.hands ? loadHands() : null, video.play()]);
      if (run !== this.run) return;
      stream.getVideoTracks()[0].addEventListener("ended", () => {
        if (run !== this.run) return;
        this.stop();
        this.onError(new Error("The camera turned off."));
      });
      this.state = "on";
      this.timer.reset();
      this.onChange();
      this._watch(run, face, hands, video);
    } catch (err) {
      if (run !== this.run) return;
      this.stop();
      this.onError(err);
    }
  }

  stop() {
    this.run++;
    stopTracks(this.stream);
    this.stream = null;
    this.faceSeen = this.facing = false;
    this.gaze = null;
    this.timer.reset();
    if (this.state === "off") return;
    this.state = "off";
    this.onChange();
  }

  _watch(run, face, handFinder, video) {
    let last = performance.now();
    const check = () => {
      if (run !== this.run) return;
      const now = performance.now();
      // Cap the step so a tab that was in the background doesn't count that time.
      const dt = Math.min(0.3, (now - last) / 1000);
      last = now;
      let hands = [];
      try {
        const res = face.detectForVideo(video, now);
        const matrix = res.facialTransformationMatrixes[0];
        const shapes = res.faceBlendshapes[0];
        this.gaze = matrix
          ? readGaze(matrix.data, Object.fromEntries((shapes ? shapes.categories : []).map((c) => [c.categoryName, c.score])))
          : null;
        if (handFinder) hands = handFinder.detectForVideo(video, now).landmarks;
      } catch (err) {
        this.stop();
        this.onError(err);
        return;
      }
      this.facing = isFacing(this.gaze, this.facing);
      this.timer.update(this.facing, dt);
      const seen = Boolean(this.gaze);
      if (seen !== this.faceSeen) { this.faceSeen = seen; this.onChange(); }
      this.onTick(now, hands);
      setTimeout(check, CHECK_MS);
    };
    check();
  }
}

function stopTracks(stream) {
  if (stream) stream.getTracks().forEach((t) => t.stop());
}
