import test from "node:test";
import assert from "node:assert";
import { SigningDetector, Tape } from "../public/js/signing.mjs";

// A hand with its wrist at (x, y), 0.1 tall.
const hand = (x, y) => Array.from({ length: 21 }, (_, i) => ({ x: x + (i % 4) * 0.01, y: y - (i === 0 ? 0 : i === 9 ? 0.1 : 0.05) }));
const wave = (t) => hand(0.4 + 0.06 * Math.sin(t * 8), 0.6);

// Runs the detector ten times a second and returns the events.
function run(d, from, to, hands, looking = () => true) {
  const events = [];
  for (let i = Math.round(from * 10); i < Math.round(to * 10); i++) {
    const t = i / 10;
    const e = d.update(t, hands(t), looking(t));
    if (e) events.push({ ...e, t });
  }
  return events;
}

test("raising a hand and moving it starts, lowering it stops", () => {
  const d = new SigningDetector();
  const events = run(d, 0, 6, (t) => (t >= 1 && t < 4 ? [wave(t)] : []));
  assert.deepEqual(events.map((e) => e.type), ["start", "stop"]);
  assert.equal(events[0].at, 1); // from when the hand came up, not when it was noticed
  assert.ok(events[0].t <= 1.4, `noticed at ${events[0].t}`);
  assert.equal(events[1].at, 3.9);
  assert.ok(events[1].t <= 5.3);
});

test("a hand at rest, on the chin or in the lap, is not signing", () => {
  assert.deepEqual(run(new SigningDetector(), 0, 5, () => [hand(0.5, 0.6)]), []);
  assert.deepEqual(run(new SigningDetector(), 0, 5, (t) => [wave(t).map((p) => ({ x: p.x, y: p.y + 0.42 }))]), []);
});

test("signing to someone else is ignored, but looking away mid-sign is fine", () => {
  assert.deepEqual(run(new SigningDetector(), 0, 5, (t) => [wave(t)], () => false), []);
  const events = run(new SigningDetector(), 0, 5, (t) => [wave(t)], (t) => t < 1);
  assert.deepEqual(events.map((e) => e.type), ["start"]);
});

test("a blurred moment or a held sign doesn't end it, holding still for long does", () => {
  const d = new SigningDetector();
  assert.deepEqual(run(d, 0, 4, (t) => (t >= 2 && t < 2.6 ? [] : [wave(t)])).map((e) => e.type), ["start"]);
  assert.deepEqual(run(d, 4, 6, () => [hand(0.4, 0.6)]), []);
  assert.deepEqual(run(d, 6, 8, () => [hand(0.4, 0.6)]).map((e) => e.type), ["stop"]);
});

test("looking down at the caption doesn't stop it, or keep the next sign from starting", () => {
  const looking = (t) => t < 1.5 || t >= 6;
  const d = new SigningDetector();
  assert.deepEqual(run(d, 0, 6, (t) => (t >= 1 ? [wave(t)] : []), looking).map((e) => e.type), ["start"]);
  // Hands down, then up again two seconds after last facing the screen
  const next = run(d, 6, 14, (t) => (t < 6.5 || t >= 9 ? [wave(t)] : []), (t) => t < 7);
  assert.deepEqual(next.map((e) => e.type), ["stop", "start"]);
});

test("small finger movements keep it going", () => {
  const d = new SigningDetector();
  run(d, 0, 2, (t) => [wave(t)]);
  const spelling = (t) => [hand(0.4, 0.6).map((p, i) => ({ x: p.x, y: p.y + (i > 4 && Math.floor(t * 2) % 2 ? 0.05 : 0) }))];
  assert.deepEqual(run(d, 2, 12, spelling), []);
});

test("the tape plays from before signing was noticed, at normal speed, and forgets the rest", () => {
  const tape = new Tape(1, 6);
  const at = (t) => Math.round(t * 30);
  for (let i = 0; i <= 90; i++) tape.record(i / 30, () => i);
  assert.ok(tape.frames.length <= 32);
  tape.hold(2.5);
  for (let i = 91; i <= 150; i++) tape.record(i / 30, () => i); // two more seconds until the connection is up
  assert.equal(tape.play(5), 2.5);
  assert.equal(tape.at(5).image, at(2.5));
  tape.record(5 + 1 / 30, () => 151);
  assert.equal(tape.at(5 + 1 / 30).image, 76);
  tape.stop();
  assert.equal(tape.at(6), null);
});
