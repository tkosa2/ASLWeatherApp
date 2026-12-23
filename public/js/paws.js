// One smooth skin for a whole arm: shoulder, elbow, wrist, palm and five fingers.
//
// The skin is a set of tubes made of rings. Every frame the rings are placed along the tracked joints, so the
// handshape is exactly the tracked one. Colors, fur and draw order never change and are set once.

import * as THREE from "three";
import { furMaterial, furMesh } from "./fur.js";

const PAW = 1.22; // paws are drawn a little bigger than life: chunky and readable
const ARM_RINGS = 24, PALM_RINGS = 8, ARM_SIDES = 22;
const FINGER_RINGS = 15, CAP_RINGS = 4, FINGER_SIDES = 12;
const FINGERS = [
  { chain: [1, 2, 3, 4], base: 0.25, r: [0.019, 0.02, 0.0185, 0.0165, 0.0145] },
  { chain: [5, 6, 7, 8], base: 0.7, r: [0.014, 0.0162, 0.0152, 0.0142, 0.013] },
  { chain: [9, 10, 11, 12], base: 0.7, r: [0.014, 0.0165, 0.0155, 0.0145, 0.0132] },
  { chain: [13, 14, 15, 16], base: 0.7, r: [0.014, 0.0162, 0.0152, 0.0142, 0.013] },
  { chain: [17, 18, 19, 20], base: 0.7, r: [0.013, 0.015, 0.0138, 0.0128, 0.0118] },
];

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const u = clamp01(x); return u * u * (3 - 2 * u); };
const lerp = THREE.MathUtils.lerp;

function radiusAt(stops, u) {
  const x = clamp01(u) * (stops.length - 1), i = Math.min(Math.floor(x), stops.length - 2);
  return lerp(stops[i], stops[i + 1], x - i);
}

export class FurryArm {
  // side: -1 for the signer's left arm, 1 for the right.
  constructor(side, { fur, furDark, palm, pad, furLength = 1 }) {
    this.side = side;
    const verts = ARM_SIDES * (ARM_RINGS + PALM_RINGS) + FINGERS.length * FINGER_SIDES * (FINGER_RINGS + CAP_RINGS);
    this.pos = new Float32Array(verts * 3);
    const color = new Float32Array(verts * 3), rest = new Float32Array(verts * 3);
    const len = new Float32Array(verts), lift = new Float32Array(verts), index = [];
    const c = new THREE.Color();
    let v = 0;

    const tube = (rings, sides, y0, spacing, radius, paint) => {
      const start = v;
      for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++, v++) {
        const a = (j / sides) * Math.PI * 2;
        const p = paint(i, Math.cos(a), Math.sin(a) * -side); // second value: 1 on the palm side, -1 on the back
        p.color.toArray(color, v * 3);
        len[v] = p.len;
        lift[v] = p.lift;
        rest.set([Math.cos(a) * radius + side, y0 + i * spacing, Math.sin(a) * radius], v * 3);
        if (i < rings - 1) {
          const a0 = start + i * sides + j, a1 = start + i * sides + ((j + 1) % sides);
          index.push(a0, a0 + sides, a1, a1, a0 + sides, a1 + sides);
        }
      }
    };

    tube(ARM_RINGS + PALM_RINGS, ARM_SIDES, 0, 0.02, 0.05, (i, across, inner) => {
      const u = i / (ARM_RINGS - 1);
      const t = clamp01((i - ARM_RINGS + 1) / (PALM_RINGS - 2));
      c.copy(fur).lerp(furDark, smooth(u) * 0.75 * (1 - 0.5 * t));
      if (t > 0) {
        c.lerp(palm, smooth(inner * 1.6) * smooth(t * 3));
        c.lerp(pad, smooth((inner - 0.55) * 4) * smooth(t * 5 - 1.2) * smooth((1 - t) * 5) * 0.9);
      }
      return { color: c, len: lerp(0.014 * furLength, 0.0035, smooth((u - 0.72) / 0.3)), lift: 0.13 + 0.87 * smooth((u - 0.1) / 0.55) };
    });
    FINGERS.forEach((f, n) => tube(FINGER_RINGS + CAP_RINGS, FINGER_SIDES, 1 + n * 0.3, 0.008, 0.015, (i, across, inner) => {
      const u = i / (FINGER_RINGS - 1);
      c.copy(fur).lerp(furDark, 0.8).lerp(palm, smooth(inner * 1.6));
      c.lerp(pad, smooth((inner - 0.1) * 2.5) * smooth((u - 0.74) * 7));
      // Darker sides keep neighboring fingers apart, so handshapes read clearly.
      if (n > 0) c.multiplyScalar(1 - 0.42 * smooth((Math.abs(across) - 0.6) * 2.5) * (1 - smooth((u - 0.9) * 8)));
      return { color: c, len: 0.0028, lift: 1 };
    }));

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("rest", new THREE.BufferAttribute(rest, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(color, 3));
    geo.setAttribute("furLen", new THREE.BufferAttribute(len, 1));
    geo.setAttribute("lift", new THREE.BufferAttribute(lift, 1));
    geo.setIndex(index);
    this.geo = geo;
    this.mesh = furMesh(geo, furMaterial({ lift: true, comb: [0, -0.35, 0] }));
    this.grip = new THREE.Vector3();
    this.palmNormal = new THREE.Vector3(0, 0, 1);
  }

  // One ring of the skin: an ellipse around center, rx along X and rz along Z.
  _ring(sides, center, X, Z, rx, rz) {
    const { pos } = this;
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2, x = Math.cos(a) * rx, z = Math.sin(a) * rz;
      pos[this.o++] = center.x + X.x * x + Z.x * z;
      pos[this.o++] = center.y + X.y * x + Z.y * z;
      pos[this.o++] = center.z + X.z * x + Z.z * z;
    }
  }

  // shoulder, elbow, wrist: Vector3. hand: 21 points [x, y, z].
  update(shoulder, elbow, wrist, hand) {
    const origin = new THREE.Vector3(...hand[0]);
    const pts = hand.map((p) => new THREE.Vector3(...p).sub(origin).multiplyScalar(PAW).add(wrist));
    const w = pts[0];
    const knuckles = pts[5].clone().add(pts[9]).add(pts[13]).add(pts[17]).multiplyScalar(0.25);
    const across = pts[17].clone().sub(pts[5]);
    const along = knuckles.clone().sub(w);
    const halfW = across.length() / 2;
    const normal = new THREE.Vector3().crossVectors(across, along).normalize();
    across.normalize();
    this.o = 0;

    // Shoulder to wrist. Ring directions are carried back from the palm, so the wrist never pinches.
    const curve = new THREE.CatmullRomCurve3([
      shoulder, shoulder.clone().lerp(elbow, 0.6), elbow.clone().lerp(shoulder.clone().lerp(wrist, 0.5), 0.06),
      elbow.clone().lerp(wrist, 0.5), w.clone(),
    ], false, "centripetal");
    const rings = [];
    let X = across.clone();
    for (let i = ARM_RINGS - 1; i >= 0; i--) {
      const u = i / (ARM_RINGS - 1);
      const T = curve.getTangent(u);
      X = X.addScaledVector(T, -X.dot(T));
      if (X.lengthSq() < 1e-6) X.set(1, 0, 0).addScaledVector(T, -T.x);
      X.normalize();
      rings[i] = { c: curve.getPoint(u), X: X.clone(), Z: new THREE.Vector3().crossVectors(X, T).normalize() };
    }
    const wristX = rings[ARM_RINGS - 1].X, wristZ = rings[ARM_RINGS - 1].Z;
    rings.forEach((r, i) => {
      const u = i / (ARM_RINGS - 1);
      const cap = i < 5 ? Math.sqrt(1 - (1 - i / 5) ** 2) : 1; // rounded shoulder
      const rad = radiusAt([0.056, 0.06, 0.055, 0.051, 0.05, 0.044, 0.034], u) * Math.max(cap, 0.02);
      this._ring(ARM_SIDES, r.c, r.X, r.Z, rad * lerp(1, 1.08, smooth(u * 4 - 3)), rad * lerp(1, 0.9, smooth(u * 4 - 3)));
    });

    // Palm: widens from the wrist to the knuckles, then closes in a rounded edge under the fingers.
    const wide = Math.max(halfW + 0.013, 0.022);
    for (let k = 1; k <= PALM_RINGS; k++) {
      const t = Math.min(1, k / (PALM_RINGS - 2));
      const past = k - (PALM_RINGS - 2);
      const c = w.clone().lerp(knuckles, t);
      if (past > 0) c.addScaledVector(along, (past === 1 ? 0.007 : 0.01) / Math.max(along.length(), 0.03));
      const close = past > 0 ? (past === 1 ? 0.75 : 0.02) : 1;
      const rx = lerp(0.037, wide, smooth(t * 1.25)) * close;
      const rz = lerp(0.031, 0.0175, smooth(t)) * close;
      const RX = wristX.clone().lerp(across, smooth(t * 1.6)).normalize();
      const RZ = wristZ.clone().lerp(normal, smooth(t * 1.6)).normalize();
      this._ring(ARM_SIDES, c, RX, RZ, rx, rz);
    }

    for (const f of FINGERS) {
      const [a, b, d, e] = f.chain.map((i) => pts[i]);
      const path = new THREE.CatmullRomCurve3([w.clone().lerp(a, f.base), a, b, d, e], false, "centripetal");
      let FX = across.clone(), T, Z, end;
      for (let i = 0; i < FINGER_RINGS; i++) {
        const u = i / (FINGER_RINGS - 1);
        T = path.getTangent(u);
        FX.addScaledVector(T, -FX.dot(T));
        if (FX.lengthSq() < 1e-6) FX.copy(normal).addScaledVector(T, -normal.dot(T));
        FX.normalize();
        Z = new THREE.Vector3().crossVectors(FX, T).normalize();
        end = path.getPoint(u);
        const r = radiusAt(f.r, u);
        this._ring(FINGER_SIDES, end, FX, Z, r, r);
      }
      const r = f.r[4];
      for (let k = 1; k <= CAP_RINGS; k++) {
        const q = (k / CAP_RINGS) * Math.PI / 2;
        const s = Math.max(Math.cos(q), 0.02) * r;
        this._ring(FINGER_SIDES, end.clone().addScaledVector(T, Math.sin(q) * r), FX, Z, s, s);
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();

    // Where a held object sits: inside the curled fingers, on the palm side.
    this.palmNormal.copy(normal).multiplyScalar(-this.side);
    this.grip.copy(knuckles).addScaledVector(this.palmNormal, 0.03);
  }
}
