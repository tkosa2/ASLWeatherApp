// Materials for Bruno's animated-film look: soft shell fur, and smooth or glossy surfaces with a rim light.
//
// Fur is drawn as a stack of thin shells. Every shell is the same surface pushed a little further out, and
// each one keeps only the pixels that fall on a strand, so the strands seem to stand up from the surface.
//
// Fur geometry needs these vertex attributes:
//   rest    vec3   where the vertex sits on the resting surface, in meters (keeps strands glued to moving skin)
//   furLen  float  strand length in meters
//   color   vec3   fur color
// and may have:
//   lift    float  0..1, how much this vertex is drawn in front of the rest of the scene
//   cheek   float  0..1, how much this vertex swells when Bruno puffs his cheeks

import * as THREE from "three";

export const SHELLS = 16;
const LIFT = 0.45; // meters toward the camera, in depth only, so the paws are never hidden by the body

const RIM = new THREE.Color(0xffe2bd);

// A tiling 3D field of strands. R: 1 at a strand's core, 0 between strands. G: a random number per strand.
let strands = null;
function strandTexture() {
  if (strands) return strands;
  const cells = 16, size = 64, per = size / cells;
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const pts = new Float32Array(cells ** 3 * 4).map(rnd);
  const data = new Uint8Array(size ** 3 * 2);
  let o = 0;
  for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const px = (x + 0.5) / per, py = (y + 0.5) / per, pz = (z + 0.5) / per;
    const cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz);
    let best = 9, id = 0;
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const gx = cx + i, gy = cy + j, gz = cz + k;
      const n = (((gz + cells) % cells) * cells + ((gy + cells) % cells)) * cells + ((gx + cells) % cells);
      const d = (gx + pts[n * 4] - px) ** 2 + (gy + pts[n * 4 + 1] - py) ** 2 + (gz + pts[n * 4 + 2] - pz) ** 2;
      if (d < best) { best = d; id = pts[n * 4 + 3]; }
    }
    data[o++] = 255 * Math.max(0, 1 - Math.sqrt(best) / 0.95);
    data[o++] = 255 * id;
  }
  strands = new THREE.Data3DTexture(data, size, size, size);
  strands.format = THREE.RGFormat;
  strands.minFilter = strands.magFilter = THREE.LinearFilter;
  strands.wrapS = strands.wrapT = strands.wrapR = THREE.RepeatWrapping;
  strands.unpackAlignment = 1;
  strands.needsUpdate = true;
  return strands;
}

const RIM_GLSL = `
  float rimFacing = 1.0 - saturate(dot(normalize(normal), normalize(vViewPosition)));
  outgoingLight += uRim * uRimPower * pow(rimFacing, 3.0) * (0.45 + 0.55 * saturate(normal.y + 0.4)) * (0.25 + diffuseColor.rgb);
  #include <opaque_fragment>`;

const LIFT_GLSL = (weight) => `
  #include <project_vertex>
  vec4 lifted = projectionMatrix * vec4(mvPosition.xy, mvPosition.z + ${LIFT.toFixed(2)} * ${weight}, 1.0);
  gl_Position.z = lifted.z / lifted.w * gl_Position.w;`;

// Where the lift changes along the arm, outer shells get a little extra so they stay in front of inner ones.
const FUR_LIFT = "(lift + 4.0 * lift * (1.0 - lift) * shell * furLen * 14.0)";

export function furMaterial({ lift = false, cheek = false, density = 1, comb = [0, -0.7, 0], rim = 1 } = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, envMapIntensity: 0.5, alphaToCoverage: true });
  const uniforms = {
    uShells: { value: SHELLS },
    uStrands: { value: strandTexture() },
    uComb: { value: new THREE.Vector3(...comb) },
    uPuff: { value: 0 },
    uRim: { value: RIM },
    uRimPower: { value: rim },
    uDensity: { value: 12 * density },
  };
  m.userData.uniforms = uniforms;
  m.customProgramCacheKey = () => `fur${lift}${cheek}`;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = `
      attribute vec3 rest; attribute float furLen;
      ${lift ? "attribute float lift;" : ""} ${cheek ? "attribute float cheek;" : ""}
      uniform float uShells, uPuff; uniform vec3 uComb;
      varying vec3 vRest; varying float vShell;
      ${s.vertexShader}`
      .replace("#include <begin_vertex>", `
        #include <begin_vertex>
        float shell = float(gl_InstanceID) / (uShells - 1.0);
        vShell = shell; vRest = rest;
        ${cheek ? "transformed += objectNormal * cheek * uPuff;" : ""}
        transformed += (objectNormal * shell + uComb * shell * shell) * furLen;`)
      .replace("#include <project_vertex>", lift ? LIFT_GLSL(FUR_LIFT) : "#include <project_vertex>");
    s.fragmentShader = `
      precision highp sampler3D;
      uniform sampler3D uStrands; uniform vec3 uRim; uniform float uRimPower, uDensity;
      varying vec3 vRest; varying float vShell;
      ${s.fragmentShader}`
      .replace("#include <clipping_planes_fragment>", `
        #include <clipping_planes_fragment>
        vec3 at = vRest * vec3(1.0, 0.45, 1.0) * uDensity; // stretched, so it looks combed down
        vec2 strand = texture(uStrands, at).rg;
        vec2 under = texture(uStrands, at * vec3(-1.0, 1.0, 1.0) + vec3(0.37, 0.61, 0.13)).rg; // a second coat fills the gaps
        if (under.r > strand.r) strand = under;
        float tall = strand.r * (0.85 + 0.6 * strand.g) + 0.1;
        float cover = vShell == 0.0 ? 1.0 : smoothstep(vShell - 0.1, vShell + 0.06, tall);
        if (cover < 0.05) discard;`)
      .replace("#include <color_fragment>", `
        #include <color_fragment>
        float clump = texture(uStrands, vRest * uDensity * 0.17).r;
        diffuseColor.rgb *= mix(0.86, 1.03, vShell) * (0.96 + 0.08 * strand.g) * (0.92 + 0.18 * clump);
        diffuseColor.a = cover;`)
      .replace("#include <opaque_fragment>", RIM_GLSL);
  };
  return m;
}

// Smooth surfaces: nose, eyes, props. lift draws the surface together with the paws.
export function smoothMaterial(options = {}, { lift = false, rim = 0.35 } = {}) {
  const m = new THREE.MeshPhysicalMaterial({ roughness: 0.6, ...options });
  m.customProgramCacheKey = () => `smooth${lift}`;
  m.onBeforeCompile = (s) => {
    s.uniforms.uRim = { value: RIM };
    s.uniforms.uRimPower = { value: rim };
    if (lift) s.vertexShader = s.vertexShader.replace("#include <project_vertex>", LIFT_GLSL("1.0"));
    s.fragmentShader = `uniform vec3 uRim; uniform float uRimPower;\n${s.fragmentShader}`
      .replace("#include <opaque_fragment>", RIM_GLSL);
  };
  return m;
}

// Adds the fur attributes to a still surface. paint(x, y, z, i) returns { color, len, cheek }.
export function groom(geo, paint) {
  const pos = geo.attributes.position, n = pos.count;
  const color = new Float32Array(n * 3), len = new Float32Array(n), cheek = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = paint(pos.getX(i), pos.getY(i), pos.getZ(i), i);
    p.color.toArray(color, i * 3);
    len[i] = p.len;
    cheek[i] = p.cheek || 0;
  }
  geo.setAttribute("rest", pos.clone());
  geo.setAttribute("color", new THREE.BufferAttribute(color, 3));
  geo.setAttribute("furLen", new THREE.BufferAttribute(len, 1));
  geo.setAttribute("cheek", new THREE.BufferAttribute(cheek, 1));
  return geo;
}

const casterMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

// A furry mesh, plus a plain copy that only casts the shadow (so shadows don't pay for every shell).
export function furMesh(geo, material) {
  const mesh = new THREE.InstancedMesh(geo, material, SHELLS);
  const one = new THREE.Matrix4();
  for (let i = 0; i < SHELLS; i++) mesh.setMatrixAt(i, one);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  const caster = new THREE.Mesh(geo, casterMaterial);
  caster.castShadow = true;
  caster.frustumCulled = false;
  mesh.add(caster);
  return mesh;
}
