// Keeps the camera on and pays attention to the viewer, so nobody has to press a button to talk to the avatar.
//
//   camera -> eye contact and hands (gaze.mjs, signing.mjs), checked on this computer
//          -> when the viewer looks here and starts signing, that stretch of video goes to Sign-Speak
//
// The connection to Sign-Speak is opened as soon as the viewer looks at the screen, because connecting takes
// a second or two. Until someone signs it only carries a blank picture.

import { GazeWatcher } from "./gaze.mjs";
import { SigningDetector, Tape } from "./signing.mjs";
import { LiveCall } from "./live-call.js";

const LEAD_IN = 0.3; // seconds of video sent from before the hands came up
const LEAD_OUT = 0.3; // and after the last sign
const ANSWER_WAIT = 10; // seconds to wait for Sign-Speak's final text (or for a connection)
const HANG_UP_AFTER = 60; // seconds without anyone looking before the connection closes
const RETRY = [5, 15, 60]; // seconds between tries when connecting fails

const clock = () => performance.now() / 1000;

export class Listener {
  // onChange()                  camera, face, signing or connection changed
  // onStart()                   the viewer started signing
  // onCaption(segments, done)   words read so far
  // onAnswer(text)              the finished text ("" when nothing was read)
  // onCameraError(err), onProblem(message)
  constructor(video, handlers) {
    this.video = video;
    Object.assign(this, handlers);
    this.gaze = new GazeWatcher({
      hands: true,
      onChange: () => this._gazeChanged(),
      onError: (err) => { this.stop(); this.onCameraError(err); },
      onTick: (now, hands) => this._look(now / 1000, hands),
    });
    this.detector = new SigningDetector();
    this.tape = new Tape();
    this.out = document.createElement("canvas"); // what Sign-Speak sees
    this.out.width = 640;
    this.out.height = 480;
    this.pen = this.out.getContext("2d");
    this.state = "off"; // off, starting, on
    this.turn = null; // what is being signed now: { from, to, reading, sent, text, askedAt }
    this.call = null;
    this.failures = 0;
    this.retryAt = 0;
    this.lastLook = 0;
    document.addEventListener("visibilitychange", () => { if (document.hidden) this._goQuiet(); });
    window.addEventListener("pagehide", () => this._hangUp());
  }

  get on() { return this.state === "on"; }
  get faceSeen() { return this.gaze.faceSeen; }
  get signing() { return Boolean(this.turn) && this.turn.to === null; }
  get busy() { return Boolean(this.turn); } // signing, or waiting for the finished text

  async start() {
    if (this.state !== "off") return;
    this.state = "starting";
    this.onChange();
    const run = (this.run = {});
    let stream;
    try {
      if (!navigator.mediaDevices) throw new Error("This browser can't use a camera on this page.");
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, frameRate: 30 }, audio: false });
      if (run !== this.run) return stream.getTracks().forEach((t) => t.stop());
      this.video.srcObject = stream;
      await this.video.play().catch(() => {});
      if (run !== this.run) return;
    } catch (err) {
      if (run !== this.run) return;
      this.stop();
      return this.onCameraError(err);
    }
    this.detector.aspect = this.video.videoWidth / this.video.videoHeight || 4 / 3;
    this.track = this.out.captureStream(30).getVideoTracks()[0];
    this.track.contentHint = "motion";
    this.timer = setInterval(() => this._tick(), 33);
    this.failures = this.retryAt = 0;
    await this.gaze.start(stream); // becomes "on" once face and hand tracking are ready
  }

  stop() {
    this.run = null;
    clearInterval(this.timer);
    this._hangUp();
    this.turn = null;
    this.tape.clear();
    this.detector.reset();
    if (this.track) this.track.stop();
    this.track = null;
    const stream = this.video.srcObject;
    this.video.srcObject = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    this.state = "off";
    this.gaze.stop();
    this.onChange();
  }

  _gazeChanged() {
    if (this.state === "starting" && this.gaze.on) this.state = "on";
    this.onChange();
  }

  // About ten times a second: is the viewer looking, and are they signing?
  _look(now, hands) {
    if (!this.on || document.hidden) return;
    if (this.gaze.facing) this.lastLook = now;
    if (this.gaze.facing && !this.call && now >= this.retryAt) this._connect();
    if (this.call && !this.turn && now - this.lastLook > HANG_UP_AFTER) this._hangUp();

    const change = this.detector.update(now, hands, this.gaze.facing);
    if (change && change.type === "start") this._begin(change.at - LEAD_IN);
    if (change && change.type === "stop" && this.turn) {
      this.turn.to = change.at + LEAD_OUT;
      this.turn.askedAt = now;
      this.onChange();
    }
  }

  _begin(from) {
    if (this.turn && !this.turn.stopped) {
      this.turn.to = null; // they went on before the last of it was sent, so it is still the same turn
    } else {
      // Signing again before the last answer came back: read both parts together.
      this.turn = { from, to: null, reading: false, stopped: false, before: this.turn ? this.turn.before : "", pending: this.turn ? 1 : 0 };
      this.tape.hold(from);
    }
    if (!this.call) this._connect();
    this.onStart();
    this.onChange();
  }

  // About 30 times a second: record the camera, and pass on the part being signed.
  _tick() {
    if (document.hidden || this.video.readyState < 2) return;
    const now = clock();
    this.tape.record(now, (image) => {
      const c = image || Object.assign(document.createElement("canvas"), { width: this.out.width, height: this.out.height });
      contain(c.getContext("2d"), this.video, c.width, c.height);
      return c;
    });
    const turn = this.turn;
    if (turn && !turn.reading && !turn.stopped && this.call && this.call.ready) {
      turn.reading = true;
      this.tape.play(now);
      this.call.startReading();
    }
    if (turn && turn.reading) {
      const frame = this.tape.at(now);
      if (frame) this.pen.drawImage(frame.image, 0, 0);
      if (turn.to !== null && now - this.tape.delay >= turn.to) {
        turn.reading = false;
        turn.stopped = true;
        turn.askedAt = now;
        this.call.stopReading();
        this.tape.stop();
        this._blank(now);
      }
    } else if (now - (this.blankAt || 0) > 0.5) {
      this._blank(now); // keeps the connection's video alive without showing anything
    }
    if (turn && turn.to !== null && now - turn.askedAt > ANSWER_WAIT) this._finish(turn.before);
  }

  _blank(now) {
    this.blankAt = now;
    this.pen.fillStyle = "#808080";
    this.pen.fillRect(0, 0, this.out.width, this.out.height);
  }

  _caption(segments, done) {
    const turn = this.turn;
    if (!turn) return;
    // The end of an earlier part can arrive after the viewer has started the next part.
    if (turn.pending) {
      if (!done) return;
      turn.pending = 0;
      turn.before = join(turn.before, segments[0].text);
      return this.onCaption([{ text: turn.before, status: "final" }], false);
    }
    const all = turn.before ? [{ text: turn.before, status: "final" }, ...segments] : segments;
    if (!done) return this.onCaption(all, false);
    const text = join(turn.before, segments[0].text);
    if (turn.stopped) return this._finish(text);
    turn.before = text; // finished early: they are still signing
  }

  _finish(text) {
    this.turn = null;
    this.tape.stop();
    this.gaze.timer.reset(); // hands hide the face, so eye contact starts fresh
    this.onCaption(text ? [{ text, status: "final" }] : [], true);
    this.onAnswer(text);
    this.onChange();
  }

  async _connect() {
    if (this.call || !this.track) return;
    const mine = (fn) => (...args) => { if (this.call === call) fn(...args); };
    const call = new LiveCall({
      onReady: mine(() => { this.failures = 0; this.waiting = false; this.onChange(); }),
      onWaiting: mine(() => { this.waiting = true; this.onChange(); }),
      onCaption: mine((segments, done) => this._caption(segments, done)),
      onProblem: mine((message) => this._failed(message, false)),
      onEnded: mine((message) => this._failed(message, true)),
    });
    this.call = call;
    try {
      await call.open(this.track);
    } catch (err) {
      console.error(err);
      if (this.call === call) this._failed(err.message, true);
    }
  }

  // Tell the viewer, let the avatar carry on, and try again after a while when they look or sign.
  _failed(message, gone) {
    if (gone) {
      this._hangUp();
      this.retryAt = clock() + RETRY[Math.min(this.failures++, RETRY.length - 1)];
    }
    if (this.turn) this._finish(this.turn.before);
    this.onProblem(message);
  }

  _hangUp() {
    const call = this.call;
    this.call = null;
    this.waiting = false;
    if (call) call.close();
  }

  // The tab went to the background: stop sending and close the connection. Looking back opens a new one.
  _goQuiet() {
    this.detector.reset();
    this._hangUp();
    this.tape.clear();
    if (this.turn) this._finish("");
  }
}

const join = (a, b) => [a, b].filter(Boolean).join(" ").trim();

// Draws the camera into w x h without stretching it.
function contain(pen, video, w, h) {
  const vw = video.videoWidth, vh = video.videoHeight;
  const s = Math.min(w / vw, h / vh);
  pen.fillStyle = "#808080";
  pen.fillRect(0, 0, w, h);
  pen.drawImage(video, (w - vw * s) / 2, (h - vh * s) / 2, vw * s, vh * s);
}
