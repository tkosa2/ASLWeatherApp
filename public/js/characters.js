// The characters who can sign the weather. They all share Bruno's rig, so every sign works for all of them.
// A character is a set of colors and shapes. Sizes are in meters on the unscaled head or body.

import * as THREE from "three";

const smooth = (x) => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };
const band = (x, from, to, edge) => smooth((x - from) / edge) * smooth((to - x) / edge);
const hex = (colors) => Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, new THREE.Color(v)]));

const BRUNO = {
  id: "bear", name: "Bruno", kind: "bear",
  colors: hex({
    fur: 0xb0713f, dark: 0x87502b, cream: 0xf0d6b0, palm: 0xe3b98c, pad: 0xe88f84, blush: 0xf0705a, brow: 0x3a1d0f,
    irisTop: 0x5a2a10, irisBottom: 0xd98a3a, irisEdge: 0x35180b, nose: 0x2a1710, lidUpper: 0xa9672f, lidLower: 0xc98a50,
  }),
  furLength: 1,
  body: 1, // how wide the body is
  foot: 1,
  skull: { w: 0.168, h: 0.152, d: 0.148, cheeks: 0.1 },
  mask: { w: 0.1, h: 0.072 }, // light patch around the mouth
  eye: { x: 0.06, y: 0.03, z: 0.112, r: 0.037 },
  muzzle: { y: -0.052, z: 0.118, rx: 0.082, ry: 0.058, rz: 0.075 },
  nose: 1,
  ear: { w: 0.056, h: 0.056, x: 0.108, y: 0.102, tilt: 0.62, point: 0 },
  // Optional: teeth ("buck" or "fangs"), tuft, tail, paintHead(color, p), paintBody(color, p)
};

const make = (over) => ({ ...BRUNO, ...over, colors: { ...BRUNO.colors, ...hex(over.colors) } });

const DUSK = new THREE.Color(0x3d2013), MILK = new THREE.Color(0xfff0d8);

export const CHARACTERS = [
  BRUNO,
  make({
    id: "gremlin", name: "Ziggy", kind: "gremlin",
    colors: {
      fur: 0x3f9c92, dark: 0x236a70, cream: 0xd3ecc4, palm: 0xc6e3b8, pad: 0xb57fd0, blush: 0xb070d0, brow: 0x163f48,
      irisTop: 0xc05a10, irisBottom: 0xffd23c, irisEdge: 0x6b2c08, nose: 0x1f4650, lidUpper: 0x2f8580, lidLower: 0x58ada0,
    },
    furLength: 0.55,
    body: 0.86,
    skull: { w: 0.176, h: 0.14, d: 0.142, cheeks: -0.02 },
    mask: { w: 0.092, h: 0.062 },
    eye: { x: 0.068, y: 0.026, z: 0.1, r: 0.045 },
    muzzle: { y: -0.056, z: 0.11, rx: 0.086, ry: 0.046, rz: 0.062 },
    nose: 0.62,
    ear: { w: 0.058, h: 0.115, x: 0.142, y: 0.042, tilt: 1.12, point: 0.8 },
    teeth: "fangs",
    tuft: { length: 0.036, width: 0.022, color: new THREE.Color(0x7c4fb0) },
    tail: "imp",
    // Freckle-like spots on the forehead
    paintHead(c, { x, y, z }) {
      for (const [sx, sy, r] of [[0, 0.098, 0.012], [-0.034, 0.108, 0.009], [0.034, 0.108, 0.009]]) {
        if (z > 0) c.lerp(this.colors.dark, 0.7 * (1 - smooth((Math.hypot(x - sx, y - sy) - r) / 0.006)));
      }
    },
  }),
  make({
    id: "beaver", name: "Timber", kind: "beaver",
    colors: {
      fur: 0x7a4a30, dark: 0x522d1c, cream: 0xd9b084, palm: 0xcfa27a, pad: 0x9a6a58, blush: 0xd9654c, brow: 0x25120a,
      irisTop: 0x3a1c0c, irisBottom: 0xa8672c, irisEdge: 0x241008, nose: 0x1d1210, lidUpper: 0x6e4129, lidLower: 0x95623f,
    },
    furLength: 1.05,
    body: 1.07,
    foot: 1.12,
    skull: { w: 0.166, h: 0.148, d: 0.148, cheeks: 0.17 },
    mask: { w: 0.108, h: 0.07 },
    eye: { x: 0.062, y: 0.038, z: 0.112, r: 0.034 },
    muzzle: { y: -0.044, z: 0.118, rx: 0.094, ry: 0.056, rz: 0.077 },
    nose: 1.22,
    ear: { w: 0.036, h: 0.036, x: 0.13, y: 0.098, tilt: 0.85, point: 0 },
    teeth: "buck",
    tail: "paddle",
  }),
  make({
    id: "chipmunk", name: "Pip", kind: "chipmunk",
    colors: {
      fur: 0xc9773a, dark: 0x9c5226, cream: 0xfbe6c6, palm: 0xf0cda2, pad: 0xee9a94, blush: 0xf57f66, brow: 0x3a1d0f,
      irisTop: 0x2c1409, irisBottom: 0x8f5222, irisEdge: 0x1e0d06, nose: 0xb5505a, lidUpper: 0x9c5a2c, lidLower: 0xdca878,
    },
    furLength: 0.85,
    body: 0.9,
    skull: { w: 0.158, h: 0.15, d: 0.145, cheeks: 0.24 },
    mask: { w: 0.118, h: 0.066 },
    eye: { x: 0.061, y: 0.034, z: 0.108, r: 0.04 },
    muzzle: { y: -0.05, z: 0.116, rx: 0.068, ry: 0.048, rz: 0.068 },
    nose: 0.68,
    ear: { w: 0.04, h: 0.054, x: 0.088, y: 0.122, tilt: 0.36, point: 0.3 },
    teeth: "buck",
    tail: "plume",
    // Stripes: dark through the eye with white above and below, and one down the middle of the forehead
    paintHead(c, { ax, y, z }) {
      if (z < -0.08) return;
      const out = smooth((ax - 0.028) / 0.02);
      const d = y - 0.034 + 0.35 * Math.max(0, ax - 0.09);
      c.lerp(MILK, out * band(d, 0.034, 0.062, 0.008));
      c.lerp(DUSK, 0.85 * out * band(d, 0.062, 0.082, 0.007));
      c.lerp(DUSK, 0.85 * smooth((ax - 0.085) / 0.015) * band(d, -0.016, 0.018, 0.008));
      c.lerp(MILK, smooth((ax - 0.08) / 0.02) * band(d, -0.044, -0.018, 0.008));
      c.lerp(DUSK, 0.85 * (1 - smooth((ax - 0.008) / 0.006)) * smooth((y - 0.07) / 0.02));
    },
    // Racing stripes down both sides
    paintBody(c, { x, y, z }) {
      const a = Math.atan2(Math.abs(x), z), tall = smooth((y + 0.12) / 0.08) * smooth((0.46 - y) / 0.06);
      c.lerp(DUSK, 0.85 * tall * band(a, 0.98, 1.14, 0.05));
      c.lerp(MILK, tall * band(a, 1.13, 1.3, 0.05));
      c.lerp(DUSK, 0.85 * tall * band(a, 1.29, 1.46, 0.05));
    },
  }),
];

export const characterById = (id) => CHARACTERS.find((c) => c.id === id) || BRUNO;
