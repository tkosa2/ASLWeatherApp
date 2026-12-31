// Short weather actions Bruno plays before he signs the report:
//   umbrella: pulls out an umbrella, pops it open over his head, twirls it, then slings it on his back
//   drink:    takes a glass of water, drinks it with his head tipped back, then "ahh"
//   scarf:    holds a scarf out in both paws, lifts it and wraps it around his neck
// Each action is a list of keyframes on top of the idle pose. Positions are in the same
// meters as the tracking frames (signer's right hand is at -x).

import * as THREE from "three";
import { P, idleFrame, relaxedHand, restingPalm } from "./bear3d.js";

const REST_R = { rw: [-0.16, 0.1, 0.16], re: [-0.24, 0.27, 0.04], palmR: restingPalm(1).toArray() };
const REST_L = { lw: [0.16, 0.1, 0.16], le: [0.24, 0.27, 0.04], palmL: restingPalm(-1).toArray() };
const NEUTRAL = { head: [0, 0, 0], curlR: 0, curlL: 0, face: { jaw: 0.05, smile: 1, browUp: 0, pucker: 0, puff: 0, squint: 0, blink: 0 } };

const ACTIONS = {
  umbrella: keys([
    { t: 0, ...REST_R, ...REST_L, ...NEUTRAL, curlR: 0.9, props: { umbrella: { pop: 0, hold: 1, open: 0, spin: 0 } } },
    { t: 0.5, palmR: [1, 0, 0.3], props: { umbrella: { pop: 1 } } },
    { t: 1.3, rw: [-0.15, 0.42, 0.14], re: [-0.32, 0.3, 0.06], palmR: [0, 0, 1], face: { browUp: 0.3 } },
    { t: 1.75, props: { umbrella: { open: 1 } }, face: { jaw: 0.6, browUp: 1 }, head: [-0.12, 0, 0] },
    { t: 2.3, face: { jaw: 0.25, browUp: 0.4, squint: 0.5 }, head: [-0.05, 0.12, 0.08], rw: [-0.13, 0.43, 0.15] },
    { t: 3.1, props: { umbrella: { spin: 3.4 } }, head: [-0.05, -0.12, -0.08], rw: [-0.17, 0.41, 0.13] },
    { t: 3.5, palmR: [1, 0, 0.3], head: [0, 0, 0], face: { jaw: 0.05, browUp: 0, squint: 0 } },
    { t: 4.3, ...REST_R, curlR: 0, props: { umbrella: { hold: 0 } } },
  ]),
  drink: keys([
    { t: 0, rw: [-0.18, 0.16, 0.2], re: [-0.27, 0.27, 0.04], ...REST_L, ...NEUTRAL, curlR: 0.55, palmR: [1, 0, 0.35], props: { cup: { pop: 0, tilt: 0, level: 1 } } },
    { t: 0.5, props: { cup: { pop: 1 } }, face: { browUp: 0.5 } },
    { t: 1.3, rw: [-0.14, 0.36, 0.24], re: [-0.26, 0.3, 0.12], face: { browUp: 0, pucker: 0.6 } },
    { t: 1.6, rw: [-0.14, 0.4, 0.23] },
    { t: 2.9, rw: [-0.14, 0.5, 0.2], head: [-0.4, 0, 0], face: { blink: 1, puff: 0.4 }, props: { cup: { tilt: 1, level: 0.15 } } },
    { t: 3.4, rw: [-0.16, 0.3, 0.22], head: [0, 0, 0], face: { blink: 0, puff: 0, pucker: 0, jaw: 0.6, smile: 1, squint: 0.7 }, props: { cup: { tilt: 0 } } },
    { t: 3.9, face: { jaw: 0.05, squint: 0 }, props: { cup: { pop: 1 } } },
    { t: 4.3, ...REST_R, curlR: 0, props: { cup: { pop: 0 } } },
  ]),
  scarf: keys([
    { t: 0, ...REST_R, ...REST_L, ...NEUTRAL, curlR: 0.6, curlL: 0.6, palmR: [1, 0, 0.3], palmL: [-1, 0, 0.3], props: { scarf: { pop: 0, wrap: 0 } } },
    { t: 0.6, rw: [-0.2, 0.3, 0.24], re: [-0.29, 0.24, 0.08], lw: [0.2, 0.3, 0.24], le: [0.29, 0.24, 0.08], props: { scarf: { pop: 1 } }, face: { browUp: 0.6 } },
    { t: 1.4, rw: [-0.18, 0.5, 0.2], re: [-0.32, 0.36, 0.06], lw: [0.18, 0.5, 0.2], le: [0.32, 0.36, 0.06], props: { scarf: { wrap: 0.5 } }, face: { browUp: 0.2 } },
    { t: 2.2, rw: [-0.12, 0.56, 0.02], re: [-0.32, 0.44, 0.02], lw: [0.12, 0.56, 0.02], le: [0.32, 0.44, 0.02], props: { scarf: { wrap: 0.85 } } },
    { t: 2.7, rw: [-0.06, 0.4, 0.18], re: [-0.26, 0.3, 0.08], lw: [0.12, 0.3, 0.2], le: [0.26, 0.28, 0.06], props: { scarf: { wrap: 1 } }, head: [0.08, 0, 0.1] },
    { t: 3.4, face: { squint: 0.9, smile: 1, puff: 0.3 }, head: [0.12, 0, -0.1], curlL: 0 },
    { t: 4.1, ...REST_R, ...REST_L, curlR: 0, curlL: 0, head: [0, 0, 0], face: { squint: 0, puff: 0 } },
  ]),
};

// Which actions fit a report's weather, in the order Bruno plays them.
export function actionsForWeather({ rainy, cold, hot }) {
  const list = [];
  if (cold) list.push("scarf");
  if (rainy) list.push("umbrella");
  if (hot) list.push("drink");
  return list;
}

export function actionDuration(kind) {
  const k = ACTIONS[kind];
  return k[k.length - 1].t;
}

// One animation frame of an action at time t (seconds), in BearStage.apply format.
export function actionFrame(kind, t) {
  const k = sample(ACTIONS[kind], t);
  const frame = idleFrame(t, false);
  const v = (a) => new THREE.Vector3(...a);
  frame.pose[P.R_WR] = k.rw;
  frame.pose[P.R_EL] = k.re;
  frame.pose[P.L_WR] = k.lw;
  frame.pose[P.L_EL] = k.le;
  frame.right = relaxedHand(v(k.re), v(k.rw), 1, v(k.palmR), k.curlR);
  frame.left = relaxedHand(v(k.le), v(k.lw), -1, v(k.palmL), k.curlL);
  const idleTilt = new THREE.Quaternion().fromArray(frame.headQuat);
  const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(...k.head));
  frame.headQuat = look.multiply(idleTilt).toArray();
  const blink = Math.max(k.face.blink, frame.face.blinkL);
  frame.face = { ...k.face, blinkL: blink, blinkR: blink };
  frame.source = kind;
  frame.props = k.props;
  return frame;
}

// Fill each keyframe forward from the one before, so keys only list what changes.
function keys(list) {
  const out = [];
  for (const key of list) out.push(out.length ? merge(out[out.length - 1], key) : key);
  return out;
}

function merge(base, over) {
  const out = { ...base };
  for (const [k, val] of Object.entries(over)) {
    out[k] = val && typeof val === "object" && !Array.isArray(val) && base[k] ? merge(base[k], val) : val;
  }
  return out;
}

function sample(list, t) {
  if (t <= list[0].t) return list[0];
  for (let i = 1; i < list.length; i++) {
    if (t <= list[i].t) {
      const a = list[i - 1], b = list[i];
      const u = (t - a.t) / (b.t - a.t);
      return mix(a, b, u * u * (3 - 2 * u));
    }
  }
  return list[list.length - 1];
}

function mix(a, b, u) {
  if (typeof a === "number" && typeof b === "number") return a + (b - a) * u;
  if (Array.isArray(a)) return a.map((x, i) => mix(x, b[i], u));
  if (a && typeof a === "object") {
    const out = {};
    for (const k of Object.keys(a)) out[k] = k in b ? mix(a[k], b[k], u) : a[k];
    return out;
  }
  return u < 0.5 ? a : b;
}
