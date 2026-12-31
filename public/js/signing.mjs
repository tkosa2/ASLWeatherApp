// Notices when the viewer starts and stops signing, from the hands the camera sees.
// Runs in the browser. It only decides *when* someone is signing; Sign-Speak reads *what* they sign.

// All times are in seconds. Hand speed is in hand lengths (wrist to middle knuckle) per second.
export const LIMITS = {
  raised: 0.92, // a hand counts when its middle is above this line (0 is the top of the picture, 1 the bottom)
  moving: 0.9, // a hand has to move this fast to begin signing
  held: 0.4, // once signing, slower than this is a hand held still (fingerspelling moves little)
  start: 0.2, // how long a hand must be up and moving before it counts as signing
  looked: 3, // signing must begin within this long of facing the screen. After that, only the hands matter
  down: 1.3, // hands away this long: finished
  still: 3, // hands up but not moving this long: finished
  longest: 30,
};

// hands: [[{ x, y }, ... 21 MediaPipe landmarks], ...] with x and y from 0 to 1
export class SigningDetector {
  constructor(aspect = 4 / 3) {
    this.aspect = aspect;
    this.reset();
  }

  reset() {
    this.signing = false;
    this.prev = null; // { t, hands }
    this.upSince = null;
    this.movedFor = 0;
    this.lastUp = this.lastMove = this.lastLook = -Infinity;
    this.startedAt = 0;
  }

  // Returns { type: "start", at } when signing begins (at = when the hands came up),
  // { type: "stop", at } when it ends (at = the last moment of signing), or null.
  update(t, hands, looking) {
    const up = hands.filter((h) => middle(h).y < LIMITS.raised);
    const dt = this.prev ? t - this.prev.t : 0;
    const moving = dt > 0 && up.some((h) => this._speed(h, dt) > (this.signing ? LIMITS.held : LIMITS.moving));
    this.prev = { t, hands: up };
    if (looking) this.lastLook = t;
    if (up.length) {
      // A dropout shorter than 0.3 s is a blurred frame, not a new hand.
      if (this.upSince === null || t - this.lastUp > 0.3) { this.upSince = t; this.movedFor = 0; this.lastMove = t; }
      this.lastUp = t;
    }
    if (moving) { this.lastMove = t; this.movedFor += Math.min(dt, 0.2); }
    else if (t - this.lastMove > 0.4) this.movedFor = 0;

    if (!this.signing) {
      const looked = t - this.lastLook <= LIMITS.looked;
      if (!up.length || !looked || this.movedFor < LIMITS.start) return null;
      this.signing = true;
      this.startedAt = t;
      return { type: "start", at: Math.max(this.upSince, t - 1) };
    }
    const gone = t - this.lastUp >= LIMITS.down;
    const still = t - this.lastMove >= LIMITS.still;
    if (!gone && !still && t - this.startedAt < LIMITS.longest) return null;
    this.signing = false;
    this.movedFor = 0;
    this.upSince = null;
    return { type: "stop", at: gone ? this.lastUp : still ? this.lastMove : t };
  }

  _speed(hand, dt) {
    const before = this.prev && this.prev.hands;
    if (!before || !before.length) return 0;
    const m = middle(hand);
    const from = before.reduce((a, b) => (this._dist(middle(a), m) <= this._dist(middle(b), m) ? a : b));
    const size = Math.max(0.03, this._dist(hand[0], hand[9]));
    const moved = hand.reduce((sum, p, i) => sum + this._dist(p, from[i]), 0) / hand.length;
    return moved / size / dt;
  }

  _dist(a, b) { return Math.hypot((a.x - b.x) * this.aspect, a.y - b.y); }
}

const middle = (hand) => ({ x: (hand[0].x + hand[9].x) / 2, y: (hand[0].y + hand[9].y) / 2 });

// A short rolling recording of the camera, kept in this page's memory. The start of a sign has already
// happened by the time it is noticed (and maybe before the connection is up), so what goes to Sign-Speak
// is played from here, slightly late, instead of straight from the camera. Nothing else is ever sent.
export class Tape {
  constructor(keep = 1.2, longest = 6) {
    this.keep = keep; // seconds kept while nobody is signing
    this.longest = longest; // most it holds while waiting for a connection
    this.frames = []; // { t, image }
    this.spare = [];
    this.holdFrom = null; // keep everything from here on
    this.delay = null; // seconds behind the camera while playing
  }

  // draw(oldImage) paints the camera onto a reused image and returns it
  record(t, draw) {
    this.frames.push({ t, image: draw(this.spare.pop()) });
    const oldest = this.holdFrom === null ? t - this.keep : Math.max(Math.min(this.holdFrom, t - this.keep), t - this.longest);
    while (this.frames.length && this.frames[0].t < oldest) this.spare.push(this.frames.shift().image);
  }

  hold(from) { this.holdFrom = from; }

  // Start playing from the held moment (or the oldest frame that is left).
  play(now) {
    const from = Math.max(this.holdFrom === null ? now : this.holdFrom, this.frames.length ? this.frames[0].t : now);
    this.delay = Math.max(0, now - from);
    return from;
  }

  // The frame to show now while playing.
  at(now) {
    if (this.delay === null) return null;
    const t = now - this.delay;
    this.holdFrom = t;
    let found = null;
    for (const f of this.frames) { if (f.t > t + 0.005) break; found = f; }
    return found;
  }

  stop() { this.holdFrom = this.delay = null; }

  clear() { this.stop(); this.frames = []; this.spare = []; }
}
