import test from "node:test";
import assert from "node:assert";
import { readGaze, isFacing, LookTimer, resumePoint } from "../public/js/gaze.mjs";

// A head at [x, y, z] cm turned by yaw (viewer's left +) and pitch (up +), column-major like MediaPipe.
function head(yaw, pitch, [x, y, z] = [0, 0, -50]) {
  const r = Math.PI / 180;
  const f = [Math.sin(yaw * r) * Math.cos(pitch * r), Math.sin(pitch * r), Math.cos(yaw * r) * Math.cos(pitch * r)];
  return [1, 0, 0, 0, 0, 1, 0, 0, ...f, 0, x, y, z, 1];
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.5, `${a} is not close to ${b}`);

test("facing the screen counts, turning away or looking at your lap doesn't", () => {
  assert.equal(isFacing(readGaze(head(0, 0))), true);
  assert.equal(isFacing(readGaze(head(0, -20))), true); // screen below the camera
  assert.equal(isFacing(readGaze(head(45, 0))), false);
  assert.equal(isFacing(readGaze(head(-45, 0))), false);
  assert.equal(isFacing(readGaze(head(0, -50))), false);
  assert.equal(isFacing(null), false);
});

test("sitting off to one side still counts when the face points at the camera", () => {
  const g = readGaze(head(-30, 0, [28.9, 0, -50]));
  near(g.yaw, 0);
});

test("eyes add to the head direction, except during a blink", () => {
  const left = { eyeLookOutLeft: 0.9, eyeLookInRight: 0.9 };
  assert.equal(isFacing(readGaze(head(0, 0), left)), false);
  assert.equal(isFacing(readGaze(head(-25, 0), left)), true); // head turned right, eyes back on Bruno
  near(readGaze(head(0, 0), { ...left, eyeBlinkLeft: 1, eyeBlinkRight: 1 }).yaw, 0);
});

test("limits are wider once the viewer is already looking", () => {
  const edge = readGaze(head(26, 0));
  assert.equal(isFacing(edge, false), false);
  assert.equal(isFacing(edge, true), true);
});

test("the look timer ignores a short dropout but not a real look away", () => {
  const t = new LookTimer();
  for (let i = 0; i < 8; i++) t.update(true, 0.1);
  t.update(false, 0.1);
  t.update(true, 0.2);
  assert.ok(t.lookFor > 0.95);
  for (let i = 0; i < 10; i++) t.update(false, 0.1);
  assert.equal(t.lookFor, 0);
  assert.ok(t.awayFor > 0.95);
});

test("signing picks up at the start of the missed sentence", () => {
  const timeline = [0, 1, 2, 3.5, 5].map((start) => ({ start }));
  assert.equal(resumePoint(timeline, [0, 2, 4], 4.9), 2);
  assert.equal(resumePoint(timeline, [0, 2, 4], 5.1), 5);
  assert.equal(resumePoint(timeline, [0, 2, 4], -0.5), 0);
});
