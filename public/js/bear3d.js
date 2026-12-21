// Bruno, a 3D cartoon bear puppet driven by body, hand and face tracking.
//
// The rig is "landmark driven": every joint of the arms and every finger joint is placed
// directly at a tracked 3D point, and limb segments are stretched between them. That keeps
// handshapes faithful to the signer without any retargeting math.
//
// Frame format (all positions in meters, three.js axes: x right, y up, z toward camera):
//   { pose: Vector3-like[33], left: [21] | null, right: [21] | null,
//     headQuat: [x,y,z,w] | null, face: { jaw, smile, browUp, browDown, blinkL, blinkR, puff } }
// "left"/"right" are the signer's own hands.

import * as THREE from "three";

const FUR = 0xb07a4f;
const FUR_DARK = 0x8a5a35;
const FUR_LIGHT = 0xe8c9a5;
const PAD = 0xf2b8a8;
const INK = 0x2e2018;
const CHEEK = 0xf4a3a3;

// MediaPipe pose indices we use
export const P = { NOSE: 0, L_EAR: 7, R_EAR: 8, L_SH: 11, R_SH: 12, L_EL: 13, R_EL: 14, L_WR: 15, R_WR: 16, L_HIP: 23, R_HIP: 24 };
// Finger chains of the 21-point hand model
const FINGERS = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];
const TIPS = [4, 8, 12, 16, 20];

function toonGradient() {
  const data = new Uint8Array([90, 170, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RedFormat);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

export class BearStage {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.autoClear = false;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
    this.camera.position.set(0, 0.42, 2.35);
    this.camera.lookAt(0, 0.4, 0);
    this.camera.layers.enableAll();

    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a6a50, 1.6);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(1.2, 2, 2.5);
    for (const l of [hemi, key]) { l.layers.enableAll(); this.scene.add(l); }

    this.grad = toonGradient();
    this.mats = {};
    this.unitSphere = new THREE.SphereGeometry(1, 28, 20);
    this.unitCyl = new THREE.CylinderGeometry(1, 1, 1, 18, 1, true);

    this.weather = new WeatherFx(this.scene);
    this._buildBear();
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  mat(color) {
    if (!this.mats[color]) this.mats[color] = new THREE.MeshToonMaterial({ color, gradientMap: this.grad });
    return this.mats[color];
  }

  sphere(color, r, layer = 0, parent = this.bear) {
    const m = new THREE.Mesh(this.unitSphere, this.mat(color));
    m.scale.setScalar(r);
    m.layers.set(layer);
    parent.add(m);
    return m;
  }

  // A tube between two joints. Layer 1 is drawn on top of the body so hands are never hidden.
  segment(color, r, layer) {
    const m = new THREE.Mesh(this.unitCyl, this.mat(color));
    m.userData.r = r;
    m.layers.set(layer);
    this.bear.add(m);
    return m;
  }

  _buildBear() {
    this.bear = new THREE.Group();
    this.scene.add(this.bear);

    // Body (layer 0)
    this.torso = this.sphere(FUR, 1);
    this.belly = this.sphere(FUR_LIGHT, 1);
    this.neck = this.segment(FUR, 0.085, 0);

    // Head group, rotated by head tracking
    this.head = new THREE.Group();
    this.bear.add(this.head);
    const h = this.head;
    const add = (color, r, x, y, z, sx = 1, sy = 1, sz = 1) => {
      const m = this.sphere(color, 1, 0, h);
      m.position.set(x, y, z);
      m.scale.set(r * sx, r * sy, r * sz);
      return m;
    };
    add(FUR, 0.145, 0, 0, 0, 1.05, 0.95, 0.95);
    this.cheeks = [];
    for (const s of [-1, 1]) {
      add(FUR, 0.05, s * 0.095, 0.1, -0.01, 1, 1, 0.6);
      add(CHEEK, 0.03, s * 0.095, 0.1, 0.012, 1, 1, 0.4);
      this.cheeks.push(add(CHEEK, 0.024, s * 0.07, -0.035, 0.1, 1, 0.65, 0.4));
    }
    this.muzzle = add(FUR_LIGHT, 0.06, 0, -0.045, 0.095, 1.15, 0.85, 0.8);
    add(INK, 0.022, 0, -0.018, 0.14, 1.3, 0.9, 0.9); // nose
    // Mouth: dark opening with upper teeth and a tongue, plus a lip line that curves for smiles and frowns.
    this.mouth = new THREE.Group();
    this.mouth.position.set(0, -0.074, 0.134);
    h.add(this.mouth);
    this.mouthHole = this.sphere(0x5a1a1a, 1, 0, this.mouth);
    this.teeth = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.mat(0xffffff));
    this.mouth.add(this.teeth);
    this.tongue = this.sphere(0xe06b7a, 1, 0, this.mouth);
    this.lip = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.0035, 8, 24, Math.PI), this.mat(INK));
    this.lip.rotation.z = Math.PI; // arc opening upward = smile
    this.mouth.add(this.lip);
    this.eyes = [];
    this.brows = [];
    for (const s of [-1, 1]) {
      const eye = add(INK, 0.017, s * 0.048, 0.03, 0.115, 1, 1.2, 0.6);
      const shine = add(0xffffff, 0.005, s * 0.044, 0.037, 0.126);
      this.eyes.push({ eye, shine, baseY: 0.03 });
      // Bold dark brows: eyebrow raises and furrows carry ASL grammar (questions, topics, negation).
      const brow = add(INK, 0.02, s * 0.05, 0.07, 0.113, 1.7, 0.42, 0.5);
      brow.userData.side = s;
      this.brows.push(brow);
    }

    this._buildOutfit(h);

    // Arms and paws (layer 1, drawn over the body)
    this.arms = {};
    for (const side of ["left", "right"]) {
      const a = {
        upper: this.segment(FUR_DARK, 0.056, 1),
        fore: this.segment(FUR_DARK, 0.05, 1),
        shoulder: this.sphere(FUR_DARK, 0.058, 1),
        elbow: this.sphere(FUR_DARK, 0.052, 1),
        palm: this.sphere(FUR, 1, 1),
        joints: [],
        bones: [],
        tips: [],
      };
      for (let i = 0; i < 21; i++) a.joints.push(this.sphere(FUR, i === 0 ? 0.036 : 0.0145, 1));
      for (const chain of FINGERS) for (let i = 0; i < chain.length - 1; i++) {
        const b = this.segment(FUR, chain[0] === 0 && chain[i + 1] !== 1 ? 0.016 : 0.0138, 1);
        b.userData.ends = [chain[i], chain[i + 1]];
        a.bones.push(b);
      }
      for (const t of TIPS) {
        const pad = this.sphere(PAD, 0.0125, 1);
        pad.userData.tip = t;
        a.tips.push(pad);
      }
      this.arms[side] = a;
    }
  }

  resize() {
    const w = this.canvas.clientWidth || 400;
    const h = this.canvas.clientHeight || 500;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setWeather(kind) { this.weather.set(kind); }

  // Weather outfit: scarf when it's cold, sunglasses and a water bottle when it's hot.
  setOutfit({ scarf = false, sunglasses = false, bottle = false, umbrella = false } = {}) {
    this.outfit = { scarf, umbrella };
    this.umbrella.visible = umbrella;
    this.scarf.visible = scarf;
    this.sunglasses.visible = sunglasses;
    this.bottle.visible = bottle;
  }

  // Slide the sunglasses up onto his head (or back down) so his eyes show during eye contact.
  liftSunglasses(up, dt) {
    const step = Math.min(1, dt * 8);
    this.shadesUp = (this.shadesUp || 0) + ((up ? 1 : 0) - (this.shadesUp || 0)) * step;
    this.sunglasses.position.set(0, 0.075 * this.shadesUp, -0.02 * this.shadesUp);
    this.sunglasses.rotation.x = -0.35 * this.shadesUp;
  }

  outfitFlags() {
    return { ...this.outfit, sunglasses: this.sunglasses.visible, bottle: this.bottle.visible };
  }

  _buildOutfit(head) {
    const mesh = (geo, color, parent) => {
      const m = new THREE.Mesh(geo, this.mat(color));
      m.layers.set(0);
      parent.add(m);
      return m;
    };

    // Scarf: a striped wrap around the neck with a tail hanging down the front.
    this.scarf = new THREE.Group();
    this.bear.add(this.scarf);
    const wrap = mesh(new THREE.TorusGeometry(0.1, 0.038, 14, 36), 0xd64545, this.scarf);
    wrap.rotation.x = Math.PI / 2;
    wrap.scale.set(1.15, 1, 1);
    const stripe = mesh(new THREE.TorusGeometry(0.1, 0.04, 10, 36, Math.PI * 2), 0xffffff, this.scarf);
    stripe.rotation.x = Math.PI / 2;
    stripe.scale.set(1.15, 1, 0.25);
    this.scarfTail = new THREE.Group();
    this.scarf.add(this.scarfTail);
    const tail = mesh(new THREE.BoxGeometry(0.07, 0.2, 0.025), 0xd64545, this.scarfTail);
    tail.position.set(0.07, -0.1, 0.11);
    tail.rotation.z = 0.12;
    for (const y of [-0.06, -0.14]) {
      const band = mesh(new THREE.BoxGeometry(0.072, 0.025, 0.027), 0xffffff, this.scarfTail);
      band.position.set(0.07 + 0.12 * y * -0.1, -0.1 + (y + 0.1), 0.111);
      band.rotation.z = 0.12;
    }
    const fringe = mesh(new THREE.BoxGeometry(0.07, 0.02, 0.026), 0xb03030, this.scarfTail);
    fringe.position.set(0.058, -0.205, 0.11);
    fringe.rotation.z = 0.12;
    this.scarf.visible = false;

    // Sunglasses on the head, so they turn with it. Brows stay visible above them for ASL expressions.
    this.sunglasses = new THREE.Group();
    head.add(this.sunglasses);
    const lensGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.008, 28);
    for (const s of [-1, 1]) {
      const lens = mesh(lensGeo, 0x1d1d2b, this.sunglasses);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(s * 0.05, 0.03, 0.128);
      const glint = mesh(new THREE.CircleGeometry(0.008, 12), 0xffffff, this.sunglasses);
      glint.position.set(s * 0.05 - 0.012, 0.043, 0.1325);
      const arm = mesh(new THREE.BoxGeometry(0.006, 0.006, 0.11), 0x1d1d2b, this.sunglasses);
      arm.position.set(s * 0.083, 0.035, 0.078);
      arm.rotation.y = s * 0.35;
    }
    const bridge = mesh(new THREE.BoxGeometry(0.04, 0.007, 0.006), 0x1d1d2b, this.sunglasses);
    bridge.position.set(0, 0.04, 0.132);
    this.sunglasses.visible = false;

    // Water bottle clipped to Bruno's side, out of the way of his signing paws.
    this.bottle = new THREE.Group();
    this.bear.add(this.bottle);
    const body = mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.15, 20), 0x4fb3ff, this.bottle);
    body.material = new THREE.MeshToonMaterial({ color: 0x4fb3ff, gradientMap: this.grad, transparent: true, opacity: 0.85 });
    const water = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.1, 20), 0x2a7fd4, this.bottle);
    water.position.y = -0.02;
    const cap = mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.035, 16), 0x2f855a, this.bottle);
    cap.position.y = 0.092;
    const label = mesh(new THREE.CylinderGeometry(0.0355, 0.0355, 0.04, 20, 1, true), 0xffffff, this.bottle);
    label.position.y = 0.01;
    this.bottle.visible = false;

    // Umbrella on a pole behind Bruno's back, so both paws stay free to sign.
    this.umbrella = new THREE.Group();
    this.bear.add(this.umbrella);
    this.canopy = new THREE.Group();
    this.umbrella.add(this.canopy);
    const colors = [0xf6c343, 0x4fb3ff, 0xf6c343, 0x4fb3ff, 0xf6c343, 0x4fb3ff, 0xf6c343, 0x4fb3ff];
    colors.forEach((c, i) => {
      const panel = mesh(new THREE.ConeGeometry(0.34, 0.13, 8, 1, true, (i * Math.PI) / 4, Math.PI / 4), c, this.canopy);
      panel.material = new THREE.MeshToonMaterial({ color: c, gradientMap: this.grad, side: THREE.DoubleSide });
      panel.position.y = 0.065;
    });
    const tip = mesh(new THREE.SphereGeometry(0.014, 10, 8), 0x2f2f2f, this.canopy);
    tip.position.y = 0.135;
    const pole = mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.62, 10), 0x5a4636, this.umbrella);
    pole.position.y = -0.31;
    const handle = mesh(new THREE.TorusGeometry(0.03, 0.009, 8, 16, Math.PI), 0x5a4636, this.umbrella);
    handle.position.set(-0.03, -0.62, 0);
    handle.rotation.z = Math.PI;
    this.umbrella.visible = false;

    // A glass of water for the drinking action, held in the right paw (drawn with the paws).
    this.cup = new THREE.Group();
    this.bear.add(this.cup);
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.044, 0.16, 24, 1, true),
      new THREE.MeshToonMaterial({ color: 0xdff4ff, gradientMap: this.grad, transparent: true, opacity: 0.45, side: THREE.DoubleSide }));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.004, 6, 24), this.mat(0xffffff));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.08;
    const bottom = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.008, 24), glass.material);
    bottom.position.y = -0.076;
    this.water = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.043, 1, 24),
      new THREE.MeshToonMaterial({ color: 0x4fb3ff, gradientMap: this.grad, transparent: true, opacity: 0.8 }));
    for (const m of [glass, rim, bottom, this.water]) { m.layers.set(1); this.cup.add(m); }
    this.cup.visible = false;
  }

  placeSegment(mesh, a, b) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    mesh.position.copy(a).addScaledVector(dir, 0.5);
    mesh.scale.set(mesh.userData.r, Math.max(len, 1e-4), mesh.userData.r);
    if (len > 1e-6) mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.divideScalar(len));
  }

  // Apply one frame of tracking (or idle animation) to the puppet.
  apply(frame) {
    const v = (p) => new THREE.Vector3(p[0], p[1], p[2]);
    const pose = frame.pose.map(v);
    const lsh = pose[P.L_SH], rsh = pose[P.R_SH];
    const shMid = lsh.clone().add(rsh).multiplyScalar(0.5);
    const hipMid = pose[P.L_HIP].clone().add(pose[P.R_HIP]).multiplyScalar(0.5);
    const shW = lsh.distanceTo(rsh);

    // Chubby torso hanging from the shoulders
    const torsoC = shMid.clone().lerp(hipMid, 0.55);
    torsoC.z -= 0.06;
    const torsoH = Math.max(shMid.distanceTo(hipMid), 0.3);
    this.torso.position.copy(torsoC);
    this.torso.scale.set(shW * 0.72, torsoH * 0.62, 0.17);
    const up = shMid.clone().sub(hipMid).normalize();
    this.torso.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    this.belly.position.copy(torsoC).add(new THREE.Vector3(0, -0.03, 0.1));
    this.belly.scale.set(shW * 0.5, torsoH * 0.45, 0.09);
    this.belly.quaternion.copy(this.torso.quaternion);

    // Head sits above the ears, a little back so the paws can sign in front of the face
    const earMid = pose[P.L_EAR].clone().add(pose[P.R_EAR]).multiplyScalar(0.5);
    const headC = earMid.lerp(shMid, 0.22).add(new THREE.Vector3(0, 0.02, -0.05));
    this.head.position.copy(headC);
    if (frame.headQuat) this.head.quaternion.fromArray(frame.headQuat);
    this.placeSegment(this.neck, shMid, headC);

    // Outfit follows the body. Weather actions (frame.props) can take over the scarf and umbrella.
    const props = frame.props || {};
    const outfit = this.outfit || {};
    this.scarf.visible = props.scarf ? props.scarf.pop > 0.01 : !!outfit.scarf;
    this.umbrella.visible = props.umbrella ? props.umbrella.pop > 0.01 : !!outfit.umbrella;
    this.cup.visible = !!props.cup && props.cup.pop > 0.01;
    const scarfSize = Math.max(0.85, shW / 0.34);
    const neckSpot = shMid.clone().lerp(headC, 0.18);
    if (this.scarf.visible && !props.scarf) {
      this.scarf.position.copy(neckSpot);
      this.scarf.quaternion.copy(this.torso.quaternion);
      this.scarf.scale.setScalar(scarfSize);
      this.scarfTail.visible = true;
    }
    if (this.umbrella.visible) {
      // Canopy above the head, pole running down behind the back.
      this.umbrella.position.copy(headC).add(new THREE.Vector3(0, 0.23, -0.14));
      this.umbrella.rotation.set(-0.12, 0, 0.08);
      this.umbrella.scale.setScalar(1);
      this.canopy.scale.setScalar(1);
      this.canopy.rotation.y = 0;
    }
    if (this.bottle.visible) {
      const side = new THREE.Vector3(-shW * 0.7, -torsoH * 0.18, 0.06).applyQuaternion(this.torso.quaternion);
      this.bottle.position.copy(torsoC).add(side);
      this.bottle.quaternion.copy(this.torso.quaternion);
    }

    // Face expression, exaggerated a little like a cartoon so it reads clearly at a distance.
    const f = frame.face || {};
    const jaw = clamp01((f.jaw || 0) * 1.3);
    const smile = clamp01((f.smile || 0) * 1.4);
    const frown = clamp01((f.frown || 0) * 2);
    const pucker = clamp01((f.pucker || 0) * 1.5);
    const puff = clamp01(f.puff || 0);
    const browUp = clamp01((f.browUp || 0) * 1.6);
    const browDown = clamp01((f.browDown || 0) * 1.8);
    const squint = clamp01((f.squint || 0) * 1.5);

    const mouthW = 0.03 * (1 + 0.35 * smile - 0.45 * pucker + 0.2 * puff);
    const mouthH = 0.004 + 0.05 * jaw;
    const open = jaw > 0.08;
    this.mouth.position.y = -0.074 - 0.01 * jaw;
    this.mouthHole.visible = open;
    this.mouthHole.scale.set(mouthW, mouthH, 0.012);
    this.teeth.visible = open || smile > 0.5;
    this.teeth.scale.set(mouthW * 1.3, open ? Math.min(0.011, mouthH * 0.45) : 0.006, 0.006);
    this.teeth.position.set(0, open ? mouthH * 0.62 : 0.001, 0.007);
    this.tongue.visible = jaw > 0.25;
    this.tongue.scale.set(mouthW * 0.7, mouthH * 0.35, 0.01);
    this.tongue.position.set(0, -mouthH * 0.55, 0.004);
    this.lip.visible = !open;
    const curve = smile - frown; // > 0 smile, < 0 frown
    this.lip.rotation.z = curve >= 0 ? Math.PI : 0; // smile curves up, frown curves down
    this.lip.scale.set((mouthW / 0.02) * 0.75, Math.max(0.25, Math.abs(curve)), 1);
    this.lip.position.set(0, curve >= 0 ? 0.004 : -0.008, curve >= 0 ? 0 : 0.006);
    this.muzzle.scale.set(0.069 * (1 + 0.15 * puff), 0.051 + 0.012 * jaw, 0.048);
    for (const c of this.cheeks) c.scale.set(0.024 * (1 + 0.5 * puff + 0.25 * smile), 0.0156 * (1 + 0.5 * puff + 0.3 * smile), 0.0096);

    const blink = [f.blinkR || 0, f.blinkL || 0];
    this.eyes.forEach((e, k) => {
      const lid = 1 - clamp01((blink[k] - 0.35) / 0.4);
      const wide = 1 + 0.35 * browUp - 0.4 * squint - 0.2 * smile;
      e.eye.scale.y = 0.0204 * Math.max(lid * wide, 0.12);
      e.shine.visible = lid > 0.4;
    });
    const browLift = 0.036 * browUp - 0.02 * browDown;
    for (const b of this.brows) {
      b.position.y = 0.07 + browLift;
      // Furrow: inner ends down. Raise: inner ends up a little.
      b.rotation.z = b.userData.side * (0.55 * browDown - 0.3 * browUp);
    }

    // Arms and paws
    this._arm(this.arms.left, pose[P.L_SH], pose[P.L_EL], pose[P.L_WR], frame.left, -1);
    this._arm(this.arms.right, pose[P.R_SH], pose[P.R_EL], pose[P.R_WR], frame.right, 1);

    // Props held in the paws during weather actions
    if (props.umbrella && this.umbrella.visible) {
      const u = props.umbrella;
      const held = new THREE.Object3D();
      held.rotation.set(-0.05, 0, -0.2);
      held.position.copy(this.arms.right.grip).add(new THREE.Vector3(0, 0.36, 0).applyEuler(held.rotation));
      this.umbrella.position.lerp(held.position, u.hold);
      this.umbrella.quaternion.slerp(held.quaternion, u.hold);
      this.umbrella.scale.setScalar(u.hold > 0.99 ? u.pop : 1);
      const open = 0.18 + 0.82 * u.open;
      this.canopy.scale.set(open, 1 + 1.6 * (1 - u.open), open);
      this.canopy.rotation.y = u.spin || 0;
    }
    if (props.scarf && this.scarf.visible) {
      // Held stretched between both paws, then lifted and wrapped around the neck.
      const s = props.scarf;
      const lp = this.arms.left.grip, rp = this.arms.right.grip;
      const span = lp.distanceTo(rp) / 2;
      const held = lp.clone().add(rp).multiplyScalar(0.5);
      const w = smooth((s.wrap - 0.55) / 0.45);
      this.scarf.position.copy(held).lerp(neckSpot, w);
      this.scarf.quaternion.copy(this.torso.quaternion);
      const stretch = THREE.MathUtils.lerp(Math.max(span / (0.115 * scarfSize), 0.6), 1, w);
      this.scarf.scale.set(scarfSize * stretch * s.pop, scarfSize * s.pop, scarfSize * THREE.MathUtils.lerp(0.22, 1, w) * s.pop);
      this.scarfTail.visible = s.wrap > 0.9;
    }
    if (this.cup.visible) {
      const c = props.cup;
      this.cup.position.copy(this.arms.right.grip).addScaledVector(this.arms.right.palmNormal, 0.03).add(new THREE.Vector3(0, 0.03, 0));
      this.cup.rotation.set(-0.45 * c.tilt, 0, -1.15 * c.tilt);
      this.cup.scale.setScalar(c.pop);
      const level = Math.max(0.02, 0.13 * c.level);
      this.water.scale.y = level;
      this.water.position.y = -0.072 + level / 2;
    }
  }

  _arm(a, sh, el, wr, hand, side) {
    // Hands are drawn a little bigger than life: chunky, readable paws.
    const PAW = 1.22;
    const pts = [];
    const hpts = hand || relaxedHand(el, wr, side);
    const origin = new THREE.Vector3(...hpts[0]);
    for (let i = 0; i < 21; i++) {
      const p = new THREE.Vector3(...hpts[i]).sub(origin).multiplyScalar(PAW).add(wr);
      pts.push(p);
      a.joints[i].position.copy(p);
    }
    a.shoulder.position.copy(sh);
    a.elbow.position.copy(el);
    this.placeSegment(a.upper, sh, el);
    this.placeSegment(a.fore, el, wr);
    for (const b of a.bones) this.placeSegment(b, pts[b.userData.ends[0]], pts[b.userData.ends[1]]);
    for (const t of a.tips) {
      const tip = pts[t.userData.tip];
      const prev = pts[t.userData.tip - 1];
      t.position.copy(tip).addScaledVector(tip.clone().sub(prev).normalize(), 0.004);
    }
    // Palm: a flattened blob spanning wrist, index and pinky knuckles
    const w = pts[0], i5 = pts[5], m9 = pts[9], p17 = pts[17];
    const across = p17.clone().sub(i5);
    const along = m9.clone().sub(w);
    const normal = new THREE.Vector3().crossVectors(across, along).normalize();
    const x = across.clone().normalize();
    const y = new THREE.Vector3().crossVectors(normal, x).normalize();
    a.palm.position.copy(w).add(i5).add(p17).add(m9).multiplyScalar(0.25).lerp(w, 0.15);
    a.palm.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, normal));
    a.palm.scale.set(Math.max(across.length() * 0.62, 0.02), Math.max(along.length() * 0.58, 0.03), 0.017);
    // Where a held object sits: inside the curled fingers, on the palm side.
    a.palmNormal = normal.clone().multiplyScalar(-side);
    a.grip = i5.clone().add(m9).add(pts[13]).add(p17).multiplyScalar(0.25).addScaledVector(a.palmNormal, 0.03);
  }

  render(dt) {
    this.weather.update(dt);
    const r = this.renderer;
    r.clear();
    this.camera.layers.set(0);
    r.render(this.scene, this.camera);
    r.clearDepth();
    this.camera.layers.set(1);
    r.render(this.scene, this.camera);
    this.camera.layers.enableAll();
  }
}

function clamp01(x) { return Math.min(1, Math.max(0, x)); }
function smooth(x) { const u = clamp01(x); return u * u * (3 - 2 * u); }

// A relaxed open paw template (signer's left hand, palm toward camera, fingers up), meters.
const HAND_TEMPLATE = [
  [0, 0, 0],
  [-0.028, 0.022, 0.01], [-0.048, 0.042, 0.018], [-0.06, 0.062, 0.022], [-0.068, 0.08, 0.024],
  [-0.024, 0.086, 0], [-0.026, 0.124, 0.008], [-0.027, 0.148, 0.014], [-0.027, 0.167, 0.018],
  [0, 0.09, 0], [0, 0.132, 0.01], [0, 0.158, 0.017], [0, 0.18, 0.022],
  [0.02, 0.085, 0], [0.022, 0.123, 0.01], [0.023, 0.148, 0.017], [0.024, 0.167, 0.021],
  [0.038, 0.075, 0], [0.042, 0.1, 0.008], [0.045, 0.118, 0.013], [0.047, 0.133, 0.016],
];

function curledTemplate(curl) {
  if (!curl) return HAND_TEMPLATE;
  const out = HAND_TEMPLATE.map((p) => p.slice());
  const theta = curl * 1.45; // bend per finger joint, toward the palm (+z)
  for (const base of [5, 9, 13, 17]) {
    let prev = out[base];
    for (let k = 1; k <= 3; k++) {
      const a = HAND_TEMPLATE[base + k - 1], b = HAND_TEMPLATE[base + k];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const ang = k * theta;
      const p = [prev[0] + (b[0] - a[0]), prev[1] + len * Math.cos(ang), prev[2] + len * Math.sin(ang)];
      out[base + k] = p;
      prev = p;
    }
  }
  // Thumb folds across the front of the curled fingers.
  const target = [-0.012, 0.075, 0.045];
  for (const [i, w] of [[2, 0.3], [3, 0.5], [4, 0.65]]) {
    for (let c = 0; c < 3; c++) out[i][c] += (target[c] - out[i][c]) * w * curl;
  }
  return out;
}

// Used when the tracker loses a hand and for idle animation: an open paw continuing the forearm.
// curl 0 is an open paw, 1 a fist (used to grip the umbrella, a glass or the scarf).
export function relaxedHand(el, wr, side, palmFacing = new THREE.Vector3(0, 0, 1), curl = 0) {
  const dir = new THREE.Vector3().subVectors(wr, el).normalize();
  const n = palmFacing.clone().addScaledVector(dir, -palmFacing.dot(dir)).normalize();
  const xAxis = new THREE.Vector3().crossVectors(dir, n).normalize();
  const m = new THREE.Matrix4().makeBasis(xAxis, dir, n);
  return curledTemplate(curl).map(([x, y, z]) => {
    const p = new THREE.Vector3(side === 1 ? -x : x, y, z).applyMatrix4(m);
    return [p.x + wr.x, p.y + wr.y, p.z + wr.z];
  });
}

// Idle: breathing, blinking and a friendly wave with the right paw.
export function idleFrame(t, wave = true) {
  const breathe = Math.sin(t * 2) * 0.006;
  const pose = Array.from({ length: 33 }, () => [0, 0, 0]);
  const set = (i, x, y, z) => { pose[i] = [x, y, z]; };
  set(P.L_SH, 0.17, 0.5 + breathe, 0);
  set(P.R_SH, -0.17, 0.5 + breathe, 0);
  set(P.L_HIP, 0.11, 0, 0);
  set(P.R_HIP, -0.11, 0, 0);
  set(P.L_EAR, 0.07, 0.66 + breathe, -0.02);
  set(P.R_EAR, -0.07, 0.66 + breathe, -0.02);
  set(P.L_EL, 0.24, 0.27, 0.04);
  set(P.L_WR, 0.16, 0.1, 0.16);
  const swing = wave ? Math.sin(t * 6) * 0.07 : 0;
  if (wave) {
    set(P.R_EL, -0.3, 0.48, 0.06);
    set(P.R_WR, -0.33 + swing, 0.72, 0.1);
  } else {
    set(P.R_EL, -0.24, 0.27, 0.04);
    set(P.R_WR, -0.16, 0.1, 0.16);
  }
  const blinkPhase = t % 4.2;
  const blink = blinkPhase < 0.12 ? 1 : 0;
  const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05, 0, Math.sin(t * 0.8) * 0.06));
  const v = (i) => new THREE.Vector3(...pose[i]);
  return {
    pose,
    left: relaxedHand(v(P.L_EL), v(P.L_WR), -1, new THREE.Vector3(-0.3, 0.2, 1)),
    right: relaxedHand(v(P.R_EL), v(P.R_WR), 1),
    headQuat: tilt.toArray(),
    face: { jaw: wave ? 0.25 : 0.05, smile: 1, browUp: wave ? 0.4 : 0, blinkL: blink, blinkR: blink },
  };
}

// Eye contact: paws at rest, facing the viewer with slightly raised brows and a small smile.
export function attentiveFrame(t) {
  const frame = idleFrame(t, false);
  // The camera sits a little below his face, so he tips his head down to meet the viewer's eyes.
  frame.headQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, 0, 0)).toArray();
  frame.face = { ...frame.face, jaw: 0, smile: 0.5, browUp: 0.4 };
  return frame;
}

// Game-style weather around Bruno: falling rain or snow, or a soft sun glow.
class WeatherFx {
  constructor(scene) {
    this.scene = scene;
    this.kind = null;
    const n = 600;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 2.4;
      pos[i * 3 + 1] = Math.random() * 1.6 - 0.3;
      pos[i * 3 + 2] = -0.6 - Math.random() * 0.8;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.particles = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.018, color: 0xffffff, transparent: true, opacity: 0.85 }));
    this.particles.visible = false;
    scene.add(this.particles);
    this.sun = new THREE.Mesh(new THREE.CircleGeometry(0.22, 40), new THREE.MeshBasicMaterial({ color: 0xffd25a, transparent: true, opacity: 0.9 }));
    this.sun.position.set(0.62, 0.95, -1.2);
    this.sun.visible = false;
    scene.add(this.sun);
    this.cloud = new THREE.Group();
    const cm = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
    for (const [x, y, r] of [[0, 0, 0.12], [0.13, 0.02, 0.1], [-0.13, 0.01, 0.09], [0.06, 0.08, 0.1]]) {
      const c = new THREE.Mesh(new THREE.CircleGeometry(r, 30), cm);
      c.position.set(x, y, 0);
      this.cloud.add(c);
    }
    this.cloud.position.set(-0.45, 0.98, -1.1);
    this.cloud.visible = false;
    scene.add(this.cloud);
    for (const o of [this.particles, this.sun, this.cloud]) o.layers.set(0);
  }

  set(kind) {
    this.kind = kind;
    const rain = kind === "rain" || kind === "storm";
    const snow = kind === "snow";
    this.particles.visible = rain || snow;
    this.particles.material.color.set(rain ? 0x7fb3ff : 0xffffff);
    this.particles.material.size = rain ? 0.012 : 0.03;
    this.sun.visible = kind === "sun" || kind === "partly";
    this.cloud.visible = ["partly", "cloud", "rain", "storm", "snow", "fog"].includes(kind);
  }

  update(dt) {
    if (!this.particles.visible) return;
    const speed = this.kind === "snow" ? 0.25 : 1.6;
    const a = this.particles.geometry.attributes.position;
    for (let i = 0; i < a.count; i++) {
      let y = a.getY(i) - speed * dt;
      if (y < -0.3) y += 1.6;
      a.setY(i, y);
      if (this.kind === "snow") a.setX(i, a.getX(i) + Math.sin(y * 6 + i) * 0.002);
    }
    a.needsUpdate = true;
  }
}
