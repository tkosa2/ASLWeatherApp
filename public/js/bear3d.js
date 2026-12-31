// Bruno and friends: 3D cartoon puppets driven by body, hand and face tracking.
// They share one rig. characters.js says how each one looks.
//
// The rig is "landmark driven": every joint of the arms and every finger joint is placed
// directly at a tracked 3D point, and one smooth furry skin is stretched over them (paws.js). That keeps
// handshapes faithful to the signer without any retargeting math.
//
// Frame format (all positions in meters, three.js axes: x right, y up, z toward camera):
//   { pose: Vector3-like[33], left: [21] | null, right: [21] | null,
//     headQuat: [x,y,z,w] | null, face: { jaw, smile, browUp, browDown, blinkL, blinkR, puff } }
// "left"/"right" are the signer's own hands.

import * as THREE from "three";
import { CASTER, furMaterial, furMesh, groom, smoothMaterial } from "./fur.js";
import { FurryArm } from "./paws.js";
import { characterById } from "./characters.js";

const INK = 0x2a1710;

// MediaPipe pose indices we use
export const P = { NOSE: 0, L_EAR: 7, R_EAR: 8, L_SH: 11, R_SH: 12, L_EL: 13, R_EL: 14, L_WR: 15, R_WR: 16, L_HIP: 23, R_HIP: 24 };

const GROUND = -0.2; // height of the grass Bruno sits on

export class BearStage {
  constructor(canvas, character = "bear") {
    this.canvas = canvas;
    this.look = characterById(character);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
    this.camera.position.set(0, 0.42, 2.35);
    this.camera.lookAt(0, 0.4, 0);

    // Film lighting: a warm key light with soft shadows, sky fill, and a rim light from behind.
    this.sky = new THREE.HemisphereLight(0xdcecff, 0xc79a6a, 1.35);
    this.key = new THREE.DirectionalLight(0xfff0d8, 2.3);
    this.key.position.set(-1.1, 1.9, 2.2);
    this.key.target.position.set(0, 0.35, 0);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.radius = 5;
    this.key.shadow.bias = -0.004;
    this.key.shadow.normalBias = 0.022;
    Object.assign(this.key.shadow.camera, { left: -0.75, right: 0.75, top: 0.85, bottom: -0.75, near: 0.5, far: 5 });
    this.back = new THREE.DirectionalLight(0xffe0b0, 1.6);
    this.back.position.set(1.4, 1.5, -1.6);
    this.scene.add(this.sky, this.key, this.key.target, this.back);
    this.scene.environment = studioReflections(this.renderer);
    this.scene.environmentIntensity = 0.45;

    this.furs = [];
    this.weather = new WeatherFx(this.scene);
    this._buildBear();
    this.setWeather(null);
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  // Fur that belongs to the bear, kept in a list so slower computers can draw fewer shells.
  fur(geo, parent, options) {
    const m = furMesh(geo, furMaterial(options));
    this.furs.push(m);
    parent.add(m);
    return m;
  }

  smooth(geo, options, parent, look) {
    const m = new THREE.Mesh(geo, smoothMaterial(options, look));
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  // Swap who is signing. Outfit, weather and pose carry over.
  setCharacter(id) {
    const look = characterById(id);
    if (look === this.look) return;
    this.look = look;
    const old = this.bear, outfit = this.outfitFlags();
    this.scene.remove(old);
    this.furs = [];
    this.follow = null;
    this._buildBear();
    this.setOutfit(outfit);
    if (this.shells) this._setShells(this.shells);
    if (this.lastFrame) this.apply(this.lastFrame);
    old.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.isInstancedMesh) o.dispose();
      if (o.material && o.material !== CASTER) o.material.dispose();
    });
  }

  _buildBear() {
    this.bear = new THREE.Group();
    this.scene.add(this.bear);
    this._buildBody();
    this._buildTail();

    // Head group, rotated by head tracking
    this.head = new THREE.Group();
    this.head.scale.setScalar(1.16);
    this.bear.add(this.head);
    this._buildHead(this.head);
    this._buildOutfit(this.head);

    const C = this.look.colors;
    this.arms = {};
    for (const [name, side] of [["left", -1], ["right", 1]]) {
      const arm = new FurryArm(side, { fur: C.fur, furDark: C.dark, palm: C.palm, pad: C.pad, furLength: this.look.furLength });
      this.furs.push(arm.mesh);
      this.bear.add(arm.mesh);
      this.arms[name] = arm;
    }
  }

  _buildBody() {
    const look = this.look, C = look.colors, L = look.furLength;
    // A pear-shaped body, made around the hips for shoulders 0.5 m above them.
    const profile = [[0.001, -0.2], [0.1, -0.197], [0.185, -0.165], [0.238, -0.1], [0.258, -0.01], [0.25, 0.09], [0.224, 0.19],
      [0.192, 0.29], [0.163, 0.38], [0.135, 0.45], [0.1, 0.51], [0.05, 0.55], [0.001, 0.56]];
    const curve = new THREE.SplineCurve(profile.map(([r, y]) => new THREE.Vector2(r, y)));
    const geo = new THREE.LatheGeometry(curve.getPoints(44).map((p) => new THREE.Vector2(Math.max(p.x, 0.001), p.y)), 56, Math.PI);
    geo.scale(look.body, 1, 0.82 * look.body);
    geo.computeVertexNormals();
    const c = new THREE.Color();
    this.torso = this.fur(groom(geo, (x, y, z) => {
      const d = Math.hypot(x / (0.165 * look.body), (y - 0.1) / 0.23);
      const belly = z > 0 ? 1 - smooth((d - 0.8) / 0.3) : 0;
      c.copy(C.fur).lerp(C.dark, 0.35 * smooth((0.1 - y) * 4));
      look.paintBody?.(c, { x, y, z });
      return { color: c.lerp(C.cream, belly), len: (0.017 - 0.004 * belly) * L };
    }), this.bear);

    // Sitting, with the soles of both feet toward the viewer.
    this.legs = new THREE.Group();
    this.bear.add(this.legs);
    for (const s of [-1, 1]) {
      const leg = new THREE.SphereGeometry(1, 30, 22);
      leg.scale(0.085, 0.078, 0.14);
      groom(leg, () => ({ color: c.copy(C.fur).lerp(C.dark, 0.3), len: 0.015 * L }));
      const thigh = this.fur(leg, this.legs);
      thigh.position.set(s * 0.195, -0.125, 0.09);
      thigh.rotation.y = s * 0.45;
      const sole = new THREE.SphereGeometry(1, 40, 30);
      sole.scale(0.078, 0.092, 0.05);
      groom(sole, (x, y, z) => {
        const front = smooth(z / 0.02);
        const pad = 1 - smooth((Math.hypot(x / 0.042, (y + 0.022) / 0.036) - 0.85) / 0.25);
        let toes = 0;
        for (const [tx, ty] of [[-0.042, 0.03], [-0.015, 0.05], [0.015, 0.05], [0.042, 0.03]]) {
          toes = Math.max(toes, 1 - smooth((Math.hypot(x - tx, y - ty) - 0.0105) / 0.005));
        }
        const pink = front * Math.max(pad, toes);
        return { color: c.copy(C.fur).lerp(C.dark, 0.3).lerp(C.pad, pink), len: (0.012 - 0.0095 * pink) * L };
      });
      const foot = this.fur(sole, this.legs);
      foot.position.set(s * 0.26, -0.115, 0.21);
      foot.scale.setScalar(look.foot);
      foot.rotation.set(-0.18, s * 0.3, -s * 0.22);
    }
  }

  _buildHead(h) {
    const look = this.look, C = look.colors, L = look.furLength, EYE = look.eye, MUZZLE = look.muzzle;
    const c = new THREE.Color();
    // Skull: a soft egg with full cheeks. The fur gets short around the eyes and mouth so they stay clear.
    const skull = new THREE.SphereGeometry(1, 72, 54);
    const K = look.skull, pos = skull.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const full = 1 + K.cheeks * smooth((0.35 - y) / 0.7) - 0.05 * smooth((y - 0.3) / 0.7);
      pos.setXYZ(i, pos.getX(i) * K.w * full, y * K.h, pos.getZ(i) * K.d);
    }
    skull.computeVertexNormals();
    this.skull = this.fur(groom(skull, (x, y, z) => {
      const ax = Math.abs(x), front = smooth(z / 0.05);
      const eye = Math.hypot(ax - EYE.x, y - EYE.y);
      const mask = front * (1 - smooth((Math.hypot(x / look.mask.w, (y - MUZZLE.y - 0.002) / look.mask.h) - 0.8) / 0.35));
      const cheek = front * (1 - smooth((Math.hypot(ax - 0.118, y + 0.035) - 0.012) / 0.034));
      c.copy(C.fur).lerp(C.dark, 0.3 * smooth((y - 0.06) * 12));
      look.paintHead?.(c, { x, y, z, ax });
      c.lerp(C.cream, mask).lerp(C.blush, 0.42 * cheek);
      const clear = front * Math.max(1 - smooth((eye - EYE.r) / 0.026), 0.6 * mask);
      return { color: c, len: 0.018 * L * (1 - 0.88 * clear), cheek: 0.03 * cheek };
    }), h, { cheek: true });

    // Ears: furry cups that lag a little behind the head.
    const E = look.ear;
    this.ears = [];
    for (const s of [-1, 1]) {
      const g = new THREE.SphereGeometry(1, 34, 26);
      const ep = g.attributes.position;
      for (let i = 0; i < ep.count; i++) {
        const x = ep.getX(i), y = ep.getY(i), z = ep.getZ(i);
        const cup = z > 0 ? 1 - 0.95 * (1 - smooth((Math.hypot(x, y) - 0.35) / 0.55)) : 1;
        ep.setXYZ(i, x * E.w * (1 - E.point * smooth((y + 0.2) / 1.3)), y * E.h, z * 0.03 * cup);
      }
      g.translate(0, E.h * 0.64, 0);
      g.computeVertexNormals();
      groom(g, (x, y, z) => {
        const inner = z > 0 ? 1 - smooth((Math.hypot(x / (E.w * (1 - E.point * smooth((y / E.h - 0.44) / 1.3))), y / E.h - 0.64) - 0.54) / 0.21) : 0;
        return { color: c.copy(C.fur).lerp(C.dark, 0.3).lerp(C.pad, inner), len: (0.013 - 0.007 * inner) * L };
      });
      const ear = new THREE.Group();
      ear.position.set(s * E.x, E.y, -0.012);
      ear.rotation.set(0, s * 0.25, -s * E.tilt);
      ear.userData.z = ear.rotation.z;
      this.fur(g, ear);
      h.add(ear);
      this.ears.push(ear);
    }

    // Muzzle and nose
    const mz = new THREE.SphereGeometry(1, 48, 36);
    mz.scale(MUZZLE.rx, MUZZLE.ry, MUZZLE.rz);
    groom(mz, (x, y, z) => ({ color: c.copy(C.cream), len: 0.0055 * (1 - 0.6 * smooth(z / 0.05)) }));
    this.muzzle = this.fur(mz, h);
    this.muzzle.position.set(0, MUZZLE.y, MUZZLE.z);

    const ng = new THREE.SphereGeometry(1, 36, 26);
    const np = ng.attributes.position;
    for (let i = 0; i < np.count; i++) { // a rounded triangle, wide on top
      const y = np.getY(i);
      np.setXYZ(i, np.getX(i) * 0.031 * (0.82 + 0.24 * y) * look.nose, y * 0.0205 * look.nose, np.getZ(i) * 0.02);
    }
    ng.computeVertexNormals();
    this.nose = this.smooth(ng, { color: C.nose, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.12 }, h);
    this.nose.position.set(0, MUZZLE.y + MUZZLE.ry * 0.59, MUZZLE.z + MUZZLE.rz * 0.88);

    // Mouth: patches wrapped onto the muzzle, reshaped every frame.
    this.mouth = {
      hole: this._patch(h, 0x5b1418, 0.005),
      tongue: this._patch(h, 0xee7480, 0.0063),
      teeth: this._patch(h, 0xfffaf0, 0.0071),
      line: this._patch(h, INK, 0.008),
      lower: this._patch(h, INK, 0.008),
      split: this._patch(h, INK, 0.008),
    };

    // Eyes: eyeballs that turn, highlights that don't, and lids that close over them.
    this.eyes = [];
    this.brows = [];
    const cap = (r, deg) => new THREE.SphereGeometry(r, 40, 20, 0, Math.PI * 2, 0, THREE.MathUtils.degToRad(deg)).rotateX(Math.PI / 2);
    for (const s of [-1, 1]) {
      const socket = new THREE.Group();
      socket.position.set(s * EYE.x, EYE.y, EYE.z);
      socket.rotation.y = s * 0.12;
      h.add(socket);
      const ball = new THREE.Group();
      socket.add(ball);
      const wet = { roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 };
      const r = EYE.r;
      this.smooth(new THREE.SphereGeometry(r, 40, 30), { color: 0xfffdf8, ...wet }, ball, { rim: 0 });
      this.smooth(cap(r * 1.006, 45), { color: C.irisEdge, ...wet }, ball, { rim: 0 });
      const iris = cap(r * 1.012, 40);
      const ip = iris.attributes.position, ic = new Float32Array(ip.count * 3);
      for (let i = 0; i < ip.count; i++) { // lighter toward the bottom, as if light passes through
        c.copy(C.irisTop).lerp(C.irisBottom, smooth(0.45 - ip.getY(i) / (r * 1.1))).toArray(ic, i * 3);
      }
      iris.setAttribute("color", new THREE.BufferAttribute(ic, 3));
      this.smooth(iris, { vertexColors: true, ...wet }, ball, { rim: 0 });
      this.smooth(cap(r * 1.018, 25), { color: 0x0d0604, ...wet }, ball, { rim: 0 });
      const shines = [];
      for (const [x, y, size] of [[-0.3, 0.38, 0.0085], [0.26, -0.28, 0.0042]]) {
        const shine = new THREE.Mesh(new THREE.SphereGeometry(size, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
        shine.position.set(x, y, Math.sqrt(1 - x * x - y * y)).multiplyScalar(r * 0.98);
        shine.scale.z = 0.35;
        socket.add(shine);
        shines.push(shine);
      }
      const lid = (upper) => {
        const g = new THREE.Group();
        const shell = new THREE.SphereGeometry(r * (upper ? 1.09 : 1.07), 40, 16, 0, Math.PI * 2, 0, Math.PI / 2);
        if (!upper) shell.rotateX(Math.PI);
        this.smooth(shell, { color: upper ? C.lidUpper : C.lidLower, roughness: 0.9, side: THREE.DoubleSide }, g, { rim: 0.2 }).receiveShadow = false;
        if (upper) { // lash line
          const lash = this.smooth(new THREE.TorusGeometry(r * 1.09, 0.0028, 8, 48), { color: INK }, g, { rim: 0 });
          lash.rotation.x = Math.PI / 2;
        }
        socket.add(g);
        return g;
      };
      this.eyes.push({ side: s, socket, ball, shines, upper: lid(true), lower: lid(false) });

      // Bold dark brows: eyebrow raises and furrows carry ASL grammar (questions, topics, negation).
      const bg = new THREE.SphereGeometry(1, 30, 18);
      const bp = bg.attributes.position;
      for (let i = 0; i < bp.count; i++) {
        const x = bp.getX(i);
        bp.setXYZ(i, x * 0.036, bp.getY(i) * 0.008 * (1 - 0.35 * x * s) - 0.008 * x * x, bp.getZ(i) * 0.008);
      }
      bg.computeVertexNormals();
      groom(bg, () => ({ color: C.brow, len: 0.004 }));
      const brow = this.fur(bg, h, { comb: [s * 0.8, 0.2, 0] });
      brow.userData.side = s;
      this.brows.push(brow);
    }
    this._buildTeeth(h);
    this._buildTuft(h);
  }

  // Teeth that always show: a beaver's or chipmunk's front teeth, or a gremlin's little fangs.
  _buildTeeth(h) {
    this.bite = null;
    if (!this.look.teeth) return;
    const buck = this.look.teeth === "buck", big = this.look.muzzle.rx / 0.082;
    this.bite = new THREE.Group();
    h.add(this.bite);
    for (const s of [-1, 1]) {
      const g = buck ? new THREE.BoxGeometry(0.0125 * big, 0.019 * big, 0.006, 6, 8, 3) : new THREE.ConeGeometry(0.0058, 0.017, 16);
      if (buck) { // round the corners
        const p = g.attributes.position, hw = 0.00625 * big, hh = 0.0095 * big;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i) / hw, y = p.getY(i) / hh;
          p.setXYZ(i, x * hw * (1 - 0.16 * y ** 4), y * hh * (1 - 0.12 * x ** 4), p.getZ(i) * (1 - 0.35 * x * x));
        }
        g.computeVertexNormals();
      } else g.rotateX(Math.PI);
      const tooth = this.smooth(g, { color: 0xfffaf0, roughness: 0.25, clearcoat: 0.6 }, this.bite, { rim: 0 });
      tooth.userData.side = s;
    }
  }

  // A tuft of long hair on top of the head.
  _buildTuft(h) {
    const T = this.look.tuft;
    if (!T) return;
    const g = new THREE.SphereGeometry(1, 28, 20);
    g.scale(T.width, 0.02, 0.062);
    groom(g, (x, y) => ({ color: T.color, len: T.length * smooth((y + 0.012) / 0.03) }));
    const tuft = this.fur(g, h, { comb: [0, 0.35, -0.5], density: 0.8 });
    tuft.position.set(0, this.look.skull.h - 0.01, 0.0);
    tuft.rotation.x = -0.05;
  }

  // Tails sit behind the body, to the side, so they never get in the way of the paws.
  _buildTail() {
    this.tail = null;
    const { tail: kind, colors: C, furLength: L } = this.look;
    if (!kind) return;
    const c = new THREE.Color();
    this.tail = new THREE.Group();
    this.tail.position.set(0.12, -0.12, -0.24);
    this.bear.add(this.tail);
    if (kind === "paddle") {
      const g = new THREE.SphereGeometry(1, 90, 70);
      g.scale(0.098, 0.18, 0.02);
      g.translate(0, 0.17, 0);
      const leather = new THREE.Color(0x4a332c), groove = new THREE.Color(0x2c1c18);
      groom(g, (x, y) => { // crossed grooves, like a real beaver's tail
        const line = Math.max(Math.abs(Math.sin((x + y) * 105)), Math.abs(Math.sin((x - y) * 105)));
        return { color: c.copy(leather).lerp(groove, smooth((line - 0.88) / 0.1)), len: 0.0012 };
      });
      const paddle = this.fur(g, this.tail);
      paddle.position.set(0.1, 0.02, 0);
      paddle.rotation.set(0, -0.15, -0.62);
      return;
    }
    const plume = kind === "plume";
    const points = plume ? [[0, 0, 0], [0.17, 0.02, 0], [0.27, 0.15, 0], [0.27, 0.32, 0], [0.33, 0.43, 0]]
      : [[0, 0, 0], [0.16, -0.02, 0], [0.25, 0.06, 0], [0.24, 0.17, 0], [0.3, 0.25, 0]];
    const path = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    const rings = 44, sides = 24;
    const g = new THREE.TubeGeometry(path, rings, 1, sides);
    const pos = g.attributes.position, center = new THREE.Vector3(), v = new THREE.Vector3();
    const across = [];
    for (let i = 0; i <= rings; i++) {
      const u = i / rings, end = Math.sqrt(Math.max(0.0004, 1 - Math.max(0, (u - 0.86) / 0.14) ** 2));
      const radius = (plume ? 0.026 + 0.042 * smooth(u * 1.8) : 0.017 - 0.006 * u) * end;
      path.getPointAt(u, center);
      const T = path.getTangentAt(u), N = new THREE.Vector3(-T.y, T.x, 0);
      for (let j = 0; j <= sides; j++) {
        const k = i * (sides + 1) + j;
        v.fromBufferAttribute(pos, k).sub(center);
        across[k] = v.dot(N);
        pos.setXYZ(k, center.x + v.x * radius, center.y + v.y * radius, v.z * radius);
      }
    }
    g.computeVertexNormals();
    groom(g, (x, y, z, k) => {
      const u = Math.floor(k / (sides + 1)) / rings;
      c.copy(C.fur).lerp(C.dark, plume ? 0 : 0.4);
      if (plume) {
        const a = Math.abs(across[k]);
        c.lerp(TAIL_DARK, 0.8 * smooth((a - 0.4) / 0.12) * (1 - smooth((a - 0.68) / 0.1))).lerp(C.cream, smooth((a - 0.74) / 0.12));
      }
      return { color: c, len: plume ? 0.012 + 0.018 * smooth(u * 2) : 0.006 };
    });
    this.fur(g, this.tail, { density: plume ? 0.85 : 1 });
    if (!plume) { // a tuft at the tip that matches the hair
      const tip = new THREE.SphereGeometry(1, 26, 20);
      tip.scale(0.026, 0.036, 0.026);
      groom(tip, () => ({ color: this.look.tuft.color, len: 0.026 }));
      const ball = this.fur(tip, this.tail, { comb: [0.2, 0.5, 0], density: 0.8 });
      ball.position.set(0.31, 0.27, 0);
      ball.rotation.z = -0.6;
    }
  }

  // A thin surface lying on the muzzle, filled between a top and a bottom curve by _shape.
  _patch(parent, color, height) {
    const geo = new THREE.PlaneGeometry(1, 1, 28, 6);
    const m = new THREE.Mesh(geo, smoothMaterial({ color, roughness: 0.55, side: THREE.DoubleSide }, { rim: 0 }));
    m.frustumCulled = false;
    m.userData.height = height;
    parent.add(m);
    return m;
  }

  // point(u, v) returns [x, y] on the front of the face for u in -1..1 (side to side) and v in 0..1 (top to bottom).
  _shape(mesh, point) {
    const MUZZLE = this.look.muzzle;
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const u = ((i % 29) / 28) * 2 - 1, v = Math.floor(i / 29) / 6;
      const [x, y] = point(u, v);
      const s = this.muzzle.scale;
      const d = (x / (MUZZLE.rx * s.x)) ** 2 + ((y - this.muzzle.position.y) / (MUZZLE.ry * s.y)) ** 2;
      pos.setXYZ(i, x, y, MUZZLE.z + MUZZLE.rz * Math.sqrt(Math.max(0.12, 1 - d)) + mesh.userData.height);
    }
    pos.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
  }

  resize() {
    const w = this.canvas.clientWidth || 400;
    const h = this.canvas.clientHeight || 500;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setWeather(kind) {
    this.weather.set(kind);
    // The light follows the weather: warm sun, or a softer and cooler overcast sky.
    const dull = { rain: 1, storm: 1, cloud: 0.6, fog: 0.7, snow: 0.45 }[kind] || 0;
    this.key.color.set(0xfff0d8).lerp(new THREE.Color(0xe3ecff), dull);
    this.key.intensity = 2.3 - 0.5 * dull;
    this.sky.intensity = 1.35 + 0.3 * dull;
    this.back.intensity = 1.6 - 0.7 * dull;
  }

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
    const mesh = (geo, color, parent, options = {}, look) => this.smooth(geo, { color, ...options }, parent, look);
    const c = new THREE.Color();
    const RED = new THREE.Color(0xd8392f), WHITE = new THREE.Color(0xfff4e2);

    // Scarf: a striped wool wrap around the neck with a tail hanging down the front.
    this.scarf = new THREE.Group();
    this.bear.add(this.scarf);
    const wrap = new THREE.TorusGeometry(SCARF_R, 0.043, 20, 72);
    wrap.rotateX(Math.PI / 2);
    groom(wrap, (x, y, z) => ({ color: c.copy(RED).lerp(WHITE, 1 - smooth((Math.abs(y - 0.006) - 0.007) / 0.004)), len: 0.007 }));
    this.fur(wrap, this.scarf, { density: 1.2 });
    this.scarfTail = new THREE.Group();
    this.scarf.add(this.scarfTail);
    const tail = new THREE.CapsuleGeometry(0.042, 0.15, 10, 24, 14);
    tail.scale(1, 1, 0.42);
    groom(tail, (x, y) => {
      const band = Math.max(...[-0.075, -0.04].map((b) => 1 - smooth((Math.abs(y - b) - 0.007) / 0.004)));
      return { color: c.copy(RED).lerp(WHITE, band), len: y < -0.1 ? 0.016 : 0.007 };
    });
    const tailFur = this.fur(tail, this.scarfTail, { density: 1.2 });
    tailFur.position.set(0.075, -0.1, 0.15);
    tailFur.rotation.set(-0.1, 0.25, 0.12);
    this.scarf.visible = false;

    // Sunglasses on the head, so they turn with it. Brows stay visible above them for ASL expressions.
    // The outer group sizes them for his face, the inner one is free to slide.
    const shades = new THREE.Group();
    shades.scale.setScalar(1.33);
    head.add(shades);
    this.sunglasses = new THREE.Group();
    shades.add(this.sunglasses);
    const shiny = { roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 };
    for (const s of [-1, 1]) {
      const lens = mesh(new THREE.SphereGeometry(0.036, 36, 24), 0x17141f, this.sunglasses, shiny, { rim: 0 });
      lens.scale.set(1, 0.86, 0.22);
      lens.position.set(s * 0.045, 0.018, 0.116);
      lens.rotation.y = s * 0.18;
      const frame = mesh(new THREE.TorusGeometry(0.036, 0.0036, 12, 44), 0xe8542f, this.sunglasses, shiny);
      frame.scale.set(1, 0.86, 1);
      frame.position.copy(lens.position);
      frame.rotation.copy(lens.rotation);
      const arm = mesh(new THREE.CapsuleGeometry(0.003, 0.085, 6, 10), 0xe8542f, this.sunglasses, shiny);
      arm.position.set(s * 0.1, 0.022, 0.068);
      arm.rotation.set(Math.PI / 2, 0, s * 0.42);
    }
    const bridge = mesh(new THREE.CapsuleGeometry(0.0034, 0.014, 6, 10), 0xe8542f, this.sunglasses, shiny);
    bridge.rotation.z = Math.PI / 2;
    bridge.position.set(0, 0.024, 0.121);
    this.sunglasses.visible = false;

    // Water bottle standing on the grass, out of the way of his signing paws.
    this.bottle = new THREE.Group();
    this.bear.add(this.bottle);
    const outline = [[0, -0.075], [0.03, -0.075], [0.036, -0.068], [0.036, 0.035], [0.031, 0.055], [0.018, 0.07], [0.018, 0.08], [0, 0.08]];
    mesh(new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 36), 0x3f9fe8, this.bottle, { ...shiny, side: THREE.DoubleSide });
    const cap = mesh(new THREE.CylinderGeometry(0.021, 0.022, 0.028, 28), 0xffffff, this.bottle, shiny);
    cap.position.y = 0.09;
    const label = mesh(new THREE.CylinderGeometry(0.0368, 0.0368, 0.045, 36, 1, true), 0xfff4e2, this.bottle);
    label.position.y = -0.015;
    this.bottle.visible = false;

    // Umbrella on a pole behind Bruno's back, so both paws stay free to sign.
    this.umbrella = new THREE.Group();
    this.bear.add(this.umbrella);
    this.canopy = new THREE.Group();
    this.umbrella.add(this.canopy);
    const panels = canopyGeometry(0.39, 0.15);
    mesh(panels, 0xffffff, this.canopy, { vertexColors: true, side: THREE.DoubleSide, roughness: 0.5 });
    const tip = mesh(new THREE.CapsuleGeometry(0.007, 0.03, 6, 12), 0x5a3420, this.canopy);
    tip.position.y = 0.16;
    const pole = mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.76, 14), 0x7a4a2c, this.umbrella, { roughness: 0.4 });
    pole.position.y = -0.235;
    const handle = mesh(new THREE.TorusGeometry(0.03, 0.011, 12, 24, Math.PI), 0xe8542f, this.umbrella, shiny);
    handle.position.set(-0.03, -0.62, 0);
    handle.rotation.z = Math.PI;
    this.umbrella.visible = false;

    // A glass of water for the drinking action, held in the right paw (drawn with the paws).
    this.cup = new THREE.Group();
    this.bear.add(this.cup);
    const clear = { transparent: true, roughness: 0.08, clearcoat: 1, depthWrite: false };
    const lift = { lift: true };
    mesh(new THREE.CylinderGeometry(0.055, 0.044, 0.16, 36, 1, true), 0xe6f6ff, this.cup, { ...clear, opacity: 0.35, side: THREE.DoubleSide }, lift);
    const rim = mesh(new THREE.TorusGeometry(0.055, 0.003, 8, 40), 0xffffff, this.cup, { roughness: 0.1 }, lift);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.08;
    const bottom = mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.008, 36), 0xe6f6ff, this.cup, { ...clear, opacity: 0.5 }, lift);
    bottom.position.y = -0.076;
    this.water = mesh(new THREE.CylinderGeometry(0.05, 0.043, 1, 36), 0x49aef5, this.cup, { ...clear, opacity: 0.7 }, lift);
    this.cup.visible = false;
  }

  // Apply one frame of tracking (or idle animation) to the puppet.
  apply(frame) {
    frame = this._ease(frame);
    const v = (p) => new THREE.Vector3(p[0], p[1], p[2]);
    const pose = frame.pose.map(v);
    const lsh = pose[P.L_SH], rsh = pose[P.R_SH];
    const shMid = lsh.clone().add(rsh).multiplyScalar(0.5);
    const hipMid = pose[P.L_HIP].clone().add(pose[P.R_HIP]).multiplyScalar(0.5);
    const shW = lsh.distanceTo(rsh);

    // Chubby body between the hips and the shoulders
    const torsoH = Math.max(shMid.distanceTo(hipMid), 0.3);
    const up = shMid.clone().sub(hipMid).normalize();
    const back = new THREE.Vector3(0, 0, -0.075);
    this.torso.position.copy(hipMid).add(back);
    this.torso.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    const wide = THREE.MathUtils.clamp(shW / 0.34, 0.85, 1.2);
    this.torso.scale.set(wide, torsoH / 0.5, wide);
    this.legs.position.copy(hipMid);

    // Head sits above the ears, a little back so the paws can sign in front of the face
    const earMid = pose[P.L_EAR].clone().add(pose[P.R_EAR]).multiplyScalar(0.5);
    const headC = earMid.lerp(shMid, 0.12).add(new THREE.Vector3(0, 0.028, -0.06));
    this.head.position.copy(headC);
    if (frame.headQuat) this.head.quaternion.fromArray(frame.headQuat);

    // Outfit follows the body. Weather actions (frame.props) can take over the scarf and umbrella.
    const props = frame.props || {};
    const outfit = this.outfit || {};
    this.scarf.visible = props.scarf ? props.scarf.pop > 0.01 : !!outfit.scarf;
    this.umbrella.visible = props.umbrella ? props.umbrella.pop > 0.01 : !!outfit.umbrella;
    this.cup.visible = !!props.cup && props.cup.pop > 0.01;
    const scarfSize = wide;
    const neckSpot = shMid.clone().add(back).add(new THREE.Vector3(0, -0.015, 0.012));
    if (this.scarf.visible && !props.scarf) {
      this.scarf.position.copy(neckSpot);
      this.scarf.quaternion.copy(this.torso.quaternion);
      this.scarf.scale.setScalar(scarfSize);
      this.scarfTail.visible = true;
    }
    if (this.umbrella.visible) {
      // Canopy above the head, pole running down behind the back.
      this.umbrella.position.copy(headC).add(new THREE.Vector3(0, 0.2, -0.17));
      this.umbrella.rotation.set(-0.12, 0, 0.08);
      this.umbrella.scale.setScalar(1);
      this.canopy.scale.setScalar(1);
      this.canopy.rotation.y = 0;
    }
    this.bottle.position.set(hipMid.x - 0.4, GROUND + 0.075, 0.02);

    this._face(frame.face || {});

    // Arms and paws. The arms start a little inside the body so the shoulders melt into it.
    for (const [name, S, E, W, side] of [["left", P.L_SH, P.L_EL, P.L_WR, -1], ["right", P.R_SH, P.R_EL, P.R_WR, 1]]) {
      const sh = pose[S].clone().lerp(shMid, 0.16).add(new THREE.Vector3(0, -0.045, -0.03));
      this.arms[name].update(sh, pose[E], pose[W], frame[name] || relaxedHand(pose[E], pose[W], side, untrackedPalm(pose[E], pose[W], side)));
    }

    // Props held in the paws during weather actions
    if (props.umbrella && this.umbrella.visible) {
      const u = props.umbrella;
      const held = new THREE.Object3D();
      held.rotation.set(-0.05, 0, -0.2);
      held.position.copy(this.arms.right.grip).add(new THREE.Vector3(0, 0.37, 0).applyEuler(held.rotation));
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
      const stretch = THREE.MathUtils.lerp(Math.max(span / (SCARF_R * scarfSize), 0.6), 1, w);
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

  _face(f) {
    const MUZZLE = this.look.muzzle, EYE = this.look.eye;
    // Face expression, exaggerated a little like a cartoon so it reads clearly at a distance.
    const jaw = clamp01((f.jaw || 0) * 1.3);
    const smile = clamp01((f.smile || 0) * 1.4);
    const frown = clamp01((f.frown || 0) * 2);
    const pucker = clamp01((f.pucker || 0) * 1.5);
    const puff = clamp01(f.puff || 0);
    const browUp = clamp01((f.browUp || 0) * 1.6);
    const browDown = clamp01((f.browDown || 0) * 1.8);
    const squint = clamp01((f.squint || 0) * 1.5);

    this.muzzle.scale.set(1 + 0.05 * smile + 0.08 * puff - 0.06 * pucker, 1 + 0.2 * jaw, 1 + 0.06 * pucker);
    this.muzzle.position.y = MUZZLE.y - 0.011 * jaw;
    this.skull.material.userData.uniforms.uPuff.value = puff + 0.22 * smile;

    // Mouth. The corners lift for a smile and drop for a frown.
    const w = 0.488 * MUZZLE.rx * (1 + 0.32 * smile - 0.55 * pucker + 0.1 * puff);
    const open = smooth((jaw - 0.06) / 0.12) * (0.006 + 0.046 * jaw) * (1 - 0.25 * pucker);
    const top = MUZZLE.y - 0.012 - 0.003 * jaw;
    const bend = 0.019 * smile - 0.02 * frown;
    const upper = (u) => top + bend * u * u - 0.004 * smile * (1 - u * u);
    const round = (u) => Math.pow(Math.max(0, 1 - u * u), 0.5 + 0.12 * smile);
    const lower = (u) => upper(u) - open * round(u);
    const m = this.mouth;
    const isOpen = open > 0.002;
    m.hole.visible = m.tongue.visible = m.teeth.visible = m.lower.visible = isOpen;
    if (isOpen) {
      this._shape(m.hole, (u, k) => [u * w, THREE.MathUtils.lerp(upper(u), lower(u), k)]);
      this._shape(m.tongue, (u, k) => {
        const x = u * 0.72, high = lower(x) + open * 0.46 * Math.sqrt(1 - u * u);
        return [x * w, THREE.MathUtils.lerp(high, lower(x), k)];
      });
      this._shape(m.teeth, (u, k) => {
        const x = u * 0.8;
        return [x * w, upper(x) - k * Math.min(0.0095, open * 0.34 * round(x)) * (1 - 0.3 * u ** 6)];
      });
      this._shape(m.lower, (u, k) => [u * w, lower(u) + (0.5 - k) * 0.003]);
    }
    if (this.bite) {
      const buck = this.look.teeth === "buck";
      m.teeth.visible = isOpen && !buck;
      for (const t of this.bite.children) {
        const u = buck ? (0.0066 * MUZZLE.rx) / 0.082 / w : 0.62, x = u * w * t.userData.side;
        const size = buck ? 0.0085 * (MUZZLE.rx / 0.082) : 0.0075;
        const y = upper(u) - size, sx = this.muzzle.scale;
        const d = (x / (MUZZLE.rx * sx.x)) ** 2 + ((y - this.muzzle.position.y) / (MUZZLE.ry * sx.y)) ** 2;
        t.position.set(x, y, MUZZLE.z + MUZZLE.rz * Math.sqrt(Math.max(0.12, 1 - d)) + 0.0075);
        t.rotation.x = 0.25;
      }
    }
    const thick = (u) => 0.0042 * (1 - 0.5 * u * u);
    this._shape(m.line, (u, k) => [u * w * 1.04, upper(u) + (0.5 - k) * thick(u)]);
    const noseY = MUZZLE.y + 0.31 * MUZZLE.ry;
    this._shape(m.split, (u, k) => [u * 0.0017, THREE.MathUtils.lerp(noseY, upper(0), k)]);

    // Eyes. Smiling lifts the lower lids, raised brows open the eyes wide.
    const blink = [f.blinkR || 0, f.blinkL || 0];
    this.eyes.forEach((e, k) => {
      const shut = clamp01((blink[k] - 0.35) / 0.4);
      const upperOpen = 1.0 + 0.4 * browUp - 0.75 * squint - 0.35 * browDown;
      const lowerOpen = 0.85 + 0.15 * browUp - 0.6 * squint - 0.28 * smile;
      e.upper.rotation.x = THREE.MathUtils.lerp(-upperOpen, 0.32, shut);
      e.lower.rotation.x = THREE.MathUtils.lerp(lowerOpen, -0.3, shut);
      for (const s of e.shines) s.visible = shut < 0.35;
      e.socket.scale.setScalar(1 + 0.07 * browUp);
    });
    const lift = 0.03 * browUp - 0.019 * browDown;
    for (const b of this.brows) {
      const s = b.userData.side;
      b.position.set(s * (EYE.x + 0.002 - 0.008 * browDown), EYE.y + EYE.r + 0.025 + lift, EYE.z + 0.007 - 0.45 * lift);
      // Furrow: inner ends down. Raise: inner ends up a little.
      b.rotation.set(-0.45, s * 0.35, s * (0.5 * browDown - 0.24 * browUp - 0.06));
    }
  }

  // When Bruno moves on to something else (waiting, acting, signing), glide there instead of jumping.
  _ease(frame) {
    const source = frame.source || "sign";
    if (this.lastFrame && source !== this.lastSource) this.glide = { from: this.lastFrame, t: 0 };
    this.lastSource = source;
    if (this.glide) {
      const u = this.glide.t / GLIDE;
      if (u >= 1) this.glide = null;
      else frame = blendFrames(this.glide.from, frame, smooth(u));
    }
    this.lastFrame = frame;
    return frame;
  }

  // Follow-through: ears trail the head, and his eyes stay on the viewer while his head turns.
  _follow(dt) {
    const e = new THREE.Euler().setFromQuaternion(this.head.quaternion, "YXZ");
    const f = this.follow || (this.follow = { z: e.z, x: e.x, vz: 0, vx: 0 });
    const h = Math.min(dt, 0.034);
    for (const [k, target] of [["z", e.z], ["x", e.x]]) {
      f[`v${k}`] += ((target - f[k]) * 260 - f[`v${k}`] * 15) * h;
      f[k] += f[`v${k}`] * h;
    }
    const swing = THREE.MathUtils.clamp(f.z - e.z, -0.3, 0.3), nod = THREE.MathUtils.clamp(f.x - e.x, -0.3, 0.3);
    for (const ear of this.ears) {
      ear.rotation.z = ear.userData.z + swing;
      ear.rotation.x = nod;
    }
    if (this.tail) {
      this.sway = (this.sway || 0) + h;
      this.tail.rotation.z = 0.05 * Math.sin(this.sway * 1.7) + swing * 0.3;
    }
    const look = this.camera.position.clone().sub(this.head.position).applyQuaternion(this.head.quaternion.clone().invert());
    const yaw = THREE.MathUtils.clamp(Math.atan2(look.x, look.z), -0.42, 0.42);
    const pitch = THREE.MathUtils.clamp(-Math.atan2(look.y, Math.hypot(look.x, look.z)), -0.3, 0.3);
    for (const eye of this.eyes) eye.ball.rotation.set(pitch, yaw - eye.side * 0.1, 0);
  }

  // Slower computers get fewer fur shells, then fewer pixels, so signing stays smooth.
  _keepPace(dt) {
    if (dt <= 0) return;
    this.pace = (this.pace || 1 / 60) * 0.95 + dt * 0.05;
    this.settle = (this.settle || 0) + 1;
    if (this.pace < 1 / 28 || this.settle < 60 || (this.level || 0) >= 3) return;
    this.level = (this.level || 0) + 1;
    this.settle = 0;
    this.pace = 1 / 60;
    if (this.level === 2) {
      this.renderer.setPixelRatio(Math.min(this.pixelRatio, 1));
      this.resize();
      return;
    }
    this._setShells(this.level === 1 ? 10 : 6);
  }

  _setShells(shells) {
    this.shells = shells;
    for (const m of this.furs) {
      m.count = shells;
      m.material.userData.uniforms.uShells.value = shells;
    }
  }

  render(dt) {
    if (this.glide) this.glide.t += dt;
    this._keepPace(dt);
    this._follow(dt);
    this.weather.update(dt);
    this.renderer.render(this.scene, this.camera);
  }
}

const TAIL_DARK = new THREE.Color(0x3d2013);
const GLIDE = 0.3; // seconds
const SCARF_R = 0.135;

function blendFrames(a, b, t) {
  const pts = (p, q) => (p && q ? q.map((r, i) => r.map((x, k) => p[i][k] + (x - p[i][k]) * t)) : q);
  const face = {};
  for (const k of new Set([...Object.keys(a.face || {}), ...Object.keys(b.face || {})])) {
    const from = (a.face || {})[k] || 0;
    face[k] = from + (((b.face || {})[k] || 0) - from) * t;
  }
  const quat = (q) => new THREE.Quaternion().fromArray(q);
  return {
    ...b,
    pose: pts(a.pose, b.pose),
    left: pts(a.left, b.left),
    right: pts(a.right, b.right),
    headQuat: a.headQuat && b.headQuat ? quat(a.headQuat).slerp(quat(b.headQuat), t).toArray() : b.headQuat,
    face,
  };
}

// Soft boxes for the eyes, nose and props to reflect.
function studioReflections(renderer) {
  const room = new THREE.Scene();
  room.background = new THREE.Color(0x8fb4d8);
  const panel = (color, power, x, y, z, w, h) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    room.add(m);
  };
  panel(0xfff3df, 7, -3, 4, 4, 3, 3);
  panel(0xffd9a8, 3, 5, 2, -2, 3, 4);
  panel(0x8a9a5a, 1, 0, -4, 0, 12, 12);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(room, 0.03).texture;
  pmrem.dispose();
  return tex;
}

// Eight curved panels in two colors with a scalloped edge.
function canopyGeometry(radius, height) {
  const panels = 8, across = 10, down = 12, pos = [], col = [], index = [];
  const colors = [new THREE.Color(0xffc533), new THREE.Color(0x2f97e6)];
  for (let p = 0; p < panels; p++) {
    const start = pos.length / 3;
    for (let i = 0; i <= down; i++) for (let j = 0; j <= across; j++) {
      const r = i / down, k = j / across, a = ((p + k) / panels) * Math.PI * 2;
      const sag = Math.sin(k * Math.PI);
      const rad = radius * Math.sin(r * 1.45) / Math.sin(1.45) * (1 - 0.05 * sag * r);
      pos.push(Math.cos(a) * rad, height * Math.cos(r * 1.5) + 0.012 * sag * r * r, Math.sin(a) * rad);
      col.push(...colors[p % 2].toArray());
      if (i < down && j < across) {
        const q = start + i * (across + 1) + j;
        index.push(q, q + 1, q + across + 1, q + 1, q + across + 2, q + across + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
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

// Palms face down, turned slightly toward the body, while an arm rests. side is 1 for the right arm, -1 for the left.
export function restingPalm(side) {
  return new THREE.Vector3(0.3 * side, -1, 0);
}

// Palm direction for a hand the tracker could not see: toward the viewer while the forearm is up, and
// down once the arm drops to rest. In between it turns through facing inward, the way a real wrist does.
function untrackedPalm(el, wr, side) {
  const drop = smooth((-2 * (wr.y - el.y)) / (wr.distanceTo(el) || 1));
  return new THREE.Vector3(2 * side * drop * (1 - drop), 0, 1 - drop).addScaledVector(restingPalm(side), drop);
}

// Idle: breathing, blinking and a friendly wave with the right paw.
export function idleFrame(t, wave = true) {
  const breathe = Math.sin(t * 2) * 0.006;
  const sway = Math.sin(t * 0.8) * 0.008; // weight shifting from side to side
  const pose = Array.from({ length: 33 }, () => [0, 0, 0]);
  const set = (i, x, y, z) => { pose[i] = [x, y, z]; };
  set(P.L_SH, 0.17 + sway, 0.5 + breathe, 0);
  set(P.R_SH, -0.17 + sway, 0.5 + breathe, 0);
  set(P.L_HIP, 0.11, 0, 0);
  set(P.R_HIP, -0.11, 0, 0);
  set(P.L_EAR, 0.07 + sway * 1.6, 0.66 + breathe, -0.02);
  set(P.R_EAR, -0.07 + sway * 1.6, 0.66 + breathe, -0.02);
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
  const blink = blinkPhase < 0.18 ? Math.sin((blinkPhase / 0.18) * Math.PI) : 0;
  const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05, 0, Math.sin(t * 0.8) * 0.06));
  const v = (i) => new THREE.Vector3(...pose[i]);
  return {
    source: wave ? "wave" : "idle",
    pose,
    left: relaxedHand(v(P.L_EL), v(P.L_WR), -1, restingPalm(-1)),
    right: relaxedHand(v(P.R_EL), v(P.R_WR), 1, wave ? undefined : restingPalm(1)),
    headQuat: tilt.toArray(),
    face: { jaw: wave ? 0.25 : 0.05, smile: 1, browUp: wave ? 0.4 : 0, blinkL: blink, blinkR: blink },
  };
}

// Eye contact: paws at rest, facing the viewer with slightly raised brows and a small smile.
// Arms folded across his chest, waiting for an answer. The right forearm lies over the left one.
export function foldedFrame(t) {
  const frame = idleFrame(t, false);
  const rise = Math.sin(t * 2) * 0.006; // the arms ride on his breathing
  const v = (x, y, z) => new THREE.Vector3(x, y + rise, z);
  const re = v(-0.25, 0.23, 0.1), rw = v(0.07, 0.285, 0.235);
  const le = v(0.25, 0.23, 0.1), lw = v(-0.07, 0.235, 0.17);
  frame.pose[P.R_EL] = re.toArray();
  frame.pose[P.R_WR] = rw.toArray();
  frame.pose[P.L_EL] = le.toArray();
  frame.pose[P.L_WR] = lw.toArray();
  const inward = new THREE.Vector3(0, 0, -1);
  frame.right = relaxedHand(re, rw, 1, inward, 0.25);
  frame.left = relaxedHand(le, lw, -1, inward, 0.25);
  // Eyes on the viewer, with a slow curious tilt of the head.
  frame.headQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, 0, Math.sin(t * 0.7) * 0.08)).toArray();
  frame.face = { ...frame.face, jaw: 0, smile: 0.7, browUp: 0.3 };
  frame.source = "folded";
  return frame;
}

// The face and head of an ASL yes/no question: eyebrows up, head forward. amount goes from 0 to 1.
export function asQuestion(frame, amount = 1) {
  const lean = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.14 * amount, 0, 0));
  const head = new THREE.Quaternion().fromArray(frame.headQuat || [0, 0, 0, 1]);
  const face = frame.face || {};
  return {
    ...frame,
    headQuat: lean.multiply(head).toArray(),
    face: { ...face, browUp: Math.max(face.browUp || 0, 0.8 * amount), browDown: (face.browDown || 0) * (1 - amount) },
  };
}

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
    this.time = 0;
    this.skies = {};

    // Rolling hills. They turn white when it snows.
    this.hills = [];
    for (const [x, y, z, r, flat, color] of [
      [0, GROUND - 0.5, -0.1, 1.5, 0.335, 0x7cc04f], [-1.0, -0.62, -1.7, 1.5, 0.5, 0x8fcf6a], [1.15, -0.7, -2.0, 1.6, 0.52, 0x9ad67c],
    ]) {
      const hill = new THREE.Mesh(new THREE.SphereGeometry(r, 72, 36), new THREE.MeshStandardMaterial({ color, roughness: 1, envMapIntensity: 0.3 }));
      hill.scale.y = flat;
      hill.position.set(x, y, z);
      hill.receiveShadow = !this.hills.length; // only the one Bruno sits on
      hill.userData.color = color;
      scene.add(hill);
      this.hills.push(hill);
    }

    this.sun = new THREE.Group();
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDot([[0, "#fff6cfff"], [0.22, "#ffe58acc"], [0.5, "#ffe08a30"], [1, "#ffd86a00"]]), depthWrite: false, toneMapped: false }));
    glow.scale.setScalar(1.15);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.13, 48), new THREE.MeshBasicMaterial({ color: 0xfff3b8, toneMapped: false }));
    disc.position.z = -0.01;
    this.sun.add(disc, glow);
    this.sun.position.set(0.52, 1.14, -1.6);
    scene.add(this.sun);

    // Puffy clouds made of soft balls
    this.clouds = [];
    this.cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, emissive: 0xffffff, emissiveIntensity: 0.22, envMapIntensity: 0.4 });
    for (const [x, y, z, size] of [[-0.5, 1.12, -1.5, 1], [0.55, 1.2, -1.9, 0.85], [0.1, 1.32, -2.3, 1.1]]) {
      const cloud = new THREE.Group();
      for (const [px, py, r] of [[0, 0.02, 0.13], [0.15, 0, 0.1], [-0.15, -0.005, 0.105], [0.07, 0.08, 0.1], [-0.07, 0.07, 0.085], [0.25, -0.02, 0.065], [-0.25, -0.025, 0.06]]) {
        const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 20), this.cloudMat);
        ball.position.set(px, py, 0);
        ball.scale.set(1.1, 0.85, 0.8);
        cloud.add(ball);
      }
      cloud.position.set(x, y, z);
      cloud.scale.setScalar(size);
      cloud.userData.x = x;
      scene.add(cloud);
      this.clouds.push(cloud);
    }

    // Rain streaks and snowflakes fall behind Bruno, so they never cross his paws.
    const n = 420;
    this.drops = Array.from({ length: n }, () => ({ x: (Math.random() - 0.5) * 2.4, y: Math.random() * 1.9 - 0.35, z: -0.55 - Math.random() * 0.9, s: 0.6 + Math.random() * 0.8 }));
    this.rain = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.0035, 0.07), new THREE.MeshBasicMaterial({ color: 0xe4f1ff, transparent: true, opacity: 0.6, depthWrite: false }), n);
    this.snow = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.036, 0.036), new THREE.MeshBasicMaterial({ map: softDot([[0, "#ffffffff"], [0.45, "#ffffffe6"], [1, "#ffffff00"]]), transparent: true, depthWrite: false }), n);
    for (const m of [this.rain, this.snow]) { m.frustumCulled = false; scene.add(m); }
    this.set(null);
  }

  set(kind) {
    this.kind = kind;
    const wet = kind === "rain" || kind === "storm";
    this.rain.visible = wet;
    this.snow.visible = kind === "snow";
    this.sun.visible = !kind || kind === "sun" || kind === "partly";
    const clouds = { sun: 0, partly: 1 }[kind] ?? (kind ? 3 : 1);
    this.clouds.forEach((c, i) => { c.visible = i < clouds; });
    this.cloudMat.color.set(wet ? 0x9fabbd : 0xffffff);
    this.cloudMat.emissiveIntensity = wet ? 0.05 : 0.22;
    const tint = kind === "snow" ? [0xf4f9ff, 0.94] : wet ? [0x54708a, 0.35] : [0xffffff, 0];
    for (const h of this.hills) h.material.color.set(h.userData.color).lerp(new THREE.Color(tint[0]), tint[1]);
    const sky = kind === "snow" ? ["#9fc0e2", "#eaf3fb"] : wet ? ["#5f7590", "#b9c7d6"]
      : kind === "cloud" || kind === "fog" ? ["#93b0cd", "#e6edf3"] : ["#4fa8ee", "#d9f1ff"];
    this.scene.background = this.skies[sky[0]] || (this.skies[sky[0]] = gradientTexture(sky));
    this.update(0);
  }

  update(dt) {
    this.time += dt;
    for (const c of this.clouds) c.position.x = c.userData.x + Math.sin(this.time * 0.12 + c.userData.x * 4) * 0.07;
    const falling = this.rain.visible ? this.rain : this.snow.visible ? this.snow : null;
    if (!falling) return;
    const snow = falling === this.snow;
    const m = new THREE.Matrix4();
    this.drops.forEach((d, i) => {
      d.y -= (snow ? 0.2 : 2.1) * d.s * dt;
      if (d.y < -0.35) d.y += 1.9;
      const x = d.x + (snow ? Math.sin(d.y * 5 + i) * 0.04 : d.y * 0.08);
      m.makeRotationZ(snow ? 0 : -0.08).scale(new THREE.Vector3(d.s, d.s, 1)).setPosition(x, d.y, d.z);
      falling.setMatrixAt(i, m);
    });
    falling.instanceMatrix.needsUpdate = true;
  }
}

function canvasTexture(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function softDot(stops) {
  return canvasTexture(128, 128, (g) => {
    const fill = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [at, color] of stops) fill.addColorStop(at, color);
    g.fillStyle = fill;
    g.fillRect(0, 0, 128, 128);
  });
}

function gradientTexture([top, bottom]) {
  return canvasTexture(4, 256, (g) => {
    const fill = g.createLinearGradient(0, 0, 0, 220);
    fill.addColorStop(0, top);
    fill.addColorStop(1, bottom);
    g.fillStyle = fill;
    g.fillRect(0, 0, 4, 256);
  });
}
