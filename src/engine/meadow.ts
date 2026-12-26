import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import meadowDiff from "../assets/meadow_diff.webp";
import meadowNor from "../assets/meadow_nor.webp";
import meadowArm from "../assets/meadow_arm.webp";
import soilDiff from "../assets/soil_diff.webp";
import soilNor from "../assets/soil_nor.webp";
import rockDiff from "../assets/rock_diff.webp";
import rockNor from "../assets/rock_nor.webp";
import rockArm from "../assets/rock_arm.webp";
import skyUrl from "../assets/sky.webp";
import { NAN_GUARD, NOISE_GLSL } from "./hero";
import { FALLEN, GATE, STONES, fbm2, grassDensity, heightAt, pathMask, vnoise2 } from "../game/layout";

/**
 * The plain. Everything that never moves is merged, instanced or baked; everything
 * that does (grass, trees, birds, leaves, butterflies) moves on the GPU using a
 * single baked noise texture instead of heavy procedural 3D noise.
 */

export const SUN = new THREE.Vector3(0.55, 0.682, -0.48).normalize();
export const MAX_CRACKS = 6;
export const MAX_CONTACT = 20;
export const TR_HALF = 34;
const CANOPY_HALF = 88;
const SKY_OFFSET = 0.2137;
export const FOG_COLOR = new THREE.Color(0.58, 0.68, 0.82);
export const FOG_DENSITY = 0.0072;
const SKY_AMB = new THREE.Color(0.46, 0.56, 0.72);
const GROUND_AMB = new THREE.Color(0.2, 0.22, 0.1);

/** Uniforms every outdoor shader shares, so wind and clouds agree everywhere. */
export const WORLD = {
  uTime: { value: 0 },
  uSun: { value: SUN.clone() },
  uSunCol: { value: new THREE.Color(1, 0.93, 0.8).multiplyScalar(4.2) },
  uSky: { value: SKY_AMB.clone() },
  uGround: { value: GROUND_AMB.clone() },
  uFogC: { value: FOG_COLOR.clone() },
  uFogD: { value: FOG_DENSITY },
  uGlow: { value: 0 },
  uScatter: { value: -100 },
  uRage: { value: 0 },
  tNoise: { value: null as THREE.DataTexture | null },
};

/** 128×128 tileable smooth noise in RGBA: replaces 8-hash procedural 3D noise with 1 bilinear fetch. */
function makeNoiseTex() {
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  const hash2 = (x: number, y: number, s: number) => {
    const ix = ((x % N) + N) % N;
    const iy = ((y % N) + N) % N;
    let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(s, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const smoothTile = (x: number, y: number, period: number, s: number) => {
    const gx = (x / N) * period;
    const gy = (y / N) * period;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    let fx = gx - ix;
    let fy = gy - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const p = (a: number) => ((a % period) + period) % period;
    const a = hash2(p(ix), p(iy), s);
    const b = hash2(p(ix + 1), p(iy), s);
    const c = hash2(p(ix), p(iy + 1), s);
    const d = hash2(p(ix + 1), p(iy + 1), s);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const r = smoothTile(x, y, 8, 1) * 0.65 + smoothTile(x, y, 16, 2) * 0.35;
      const g = smoothTile(x, y, 16, 3) * 0.6 + smoothTile(x, y, 32, 4) * 0.4;
      const b = smoothTile(x, y, 32, 5);
      const a = smoothTile(x, y, 6, 7);
      data[i] = Math.round(r * 255);
      data[i + 1] = Math.round(g * 255);
      data[i + 2] = Math.round(b * 255);
      data[i + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const WIND_GLSL = /* glsl */ `
uniform float uTime; uniform sampler2D tNoise;
const vec2 WIND = vec2(.944,.33);
float gust(vec2 p){
  float g = textureLod(tNoise, p*.007 - WIND*uTime*.058, 0.).r;
  float band = .55+.45*sin(dot(p,WIND)*.16 - uTime*1.25);
  return smoothstep(.28,.82,g)*band;
}
float cloudShade(vec2 p){
  vec2 q = p*.0015 + vec2(uTime*.00085, uTime*.00029);
  float n = textureLod(tNoise, q, 0.).r;
  return smoothstep(.48,.70,n);
}
vec3 fogIt(vec3 c, vec3 w, vec3 cam, vec3 fc, float fd){ float d = distance(w,cam); return mix(c, fc, 1.-exp(-d*d*fd*fd)); }
`;

/** Voronoi plate-border distance for the molten crack floor: 0 at a border, ~.5 in a cell core. */
const VOR_GLSL = /* glsl */ `
float hash12(vec2 p){
  vec3 q = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float vorEdge(vec2 p){
  vec2 i = floor(p), f = fract(p);
  float sd1 = 8.0, sd2 = 8.0;
  for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++){
    vec2 g = vec2(float(x), float(y));
    vec2 o = vec2(hash12(i+g+vec2(11.3, 17.1)), hash12(i+g+vec2(57.7, 61.9))) * 0.74 + 0.13;
    vec2 rr = g + o - f;
    float dd = length(rr);
    if (dd < sd1) { sd2 = sd1; sd1 = dd; } else if (dd < sd2) sd2 = dd;
  }
  return sd2 - sd1;
}
`;

export function cloudShadeAt(x: number, z: number, t: number) {
  const qx = x * 0.011 + t * 0.0062;
  const qz = z * 0.011 + t * 0.0021;
  const n = vnoise2(qx, qz) * 0.7 + vnoise2(qx * 2.1 + 3.1, qz * 2.1 + 1.7) * 0.3;
  const s = Math.min(1, Math.max(0, (n - 0.5) / 0.22));
  return s * s * (3 - 2 * s);
}

let seed = 4242;
const R = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

/* ------------------------------------------------------------------ */
/*  Trample: where bodies press, drag and gouge the field               */
/* ------------------------------------------------------------------ */

export class Trample {
  // RGBA8 is 2x smaller and dramatically faster on mobile tile GPUs than HalfFloatType.
  readonly rt = new THREE.WebGLRenderTarget(256, 256, {
    type: THREE.UnsignedByteType,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private decayU = { uK: { value: new THREE.Vector4(1, 1, 1, 1) } };
  private geo = new THREE.InstancedBufferGeometry();
  private a: Float32Array;
  private b: Float32Array;
  private n = 0;
  private cap = 160;
  private fresh = true;
  private accumDt = 0;

  constructor() {
    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: this.decayU,
        vertexShader: `void main(){ gl_Position = vec4(position.xy,0.,1.); }`,
        fragmentShader: `uniform vec4 uK; void main(){ gl_FragColor = uK; }`,
        depthTest: false, depthWrite: false, blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
        blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.SrcAlphaFactor,
      }),
    );
    quad.frustumCulled = false;
    this.a = new Float32Array(this.cap * 4);
    this.b = new Float32Array(this.cap * 4);
    this.geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.geo.setAttribute("aA", new THREE.InstancedBufferAttribute(this.a, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aB", new THREE.InstancedBufferAttribute(this.b, 4).setUsage(THREE.DynamicDrawUsage));
    const splats = new THREE.Mesh(
      this.geo,
      new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `attribute vec4 aA, aB; varying vec2 q; varying vec2 v;
void main(){ q = position.xy; v = aB.zw; vec2 d = aB.xy; vec2 n = vec2(-d.y, d.x);
  vec2 w = aA.xy + d*position.x*aA.z + n*position.y*aA.w; gl_Position = vec4(w/${TR_HALF.toFixed(1)}, 0., 1.); }`,
        fragmentShader: /* glsl */ `varying vec2 q; varying vec2 v;
void main(){ float r = length(q); float k;
  if(v.x < 0.){ k = smoothstep(.16,.0,abs(r-.84)); gl_FragColor = vec4(-v.x*k, 0., 0., 1.); return; }
  k = smoothstep(1., .25, r); gl_FragColor = vec4(v.x*k, v.y*smoothstep(1.,.45,r), 0., 1.); }`,
        depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendEquationAlpha: THREE.MaxEquation,
      }),
    );
    splats.frustumCulled = false;
    this.scene.add(quad, splats);
  }

  /** an oriented soft capsule: flatten pushes grass down, scar gouges soil */
  splat(x: number, z: number, dx: number, dz: number, halfLen: number, halfWidth: number, flatten: number, scar = 0) {
    if (this.n >= this.cap || Math.abs(x) > TR_HALF || Math.abs(z) > TR_HALF) return;
    const l = Math.hypot(dx, dz) || 1;
    this.a.set([x, z, Math.max(halfLen, halfWidth), halfWidth], this.n * 4);
    this.b.set([dx / l, dz / l, flatten, scar], this.n * 4);
    this.n++;
  }
  ring(x: number, z: number, radius: number, strength: number) {
    this.splat(x, z, 1, 0, radius, radius, -strength, 0);
  }

  update(r: THREE.WebGLRenderer, dt: number) {
    this.accumDt += dt;
    // Update at ~30 Hz unless new splats arrived, saving an FBO switch on half of frames.
    if (!this.fresh && this.n === 0 && this.accumDt < 0.032) return;
    const step = this.accumDt;
    this.accumDt = 0;
    this.decayU.uK.value.set(Math.exp(-step * 1.3), Math.exp(-step * 0.035), 1, 1);
    this.geo.instanceCount = this.n;
    if (this.n > 0) {
      const aA = this.geo.attributes.aA as THREE.InstancedBufferAttribute;
      const aB = this.geo.attributes.aB as THREE.InstancedBufferAttribute;
      aA.clearUpdateRanges();
      aA.addUpdateRange(0, this.n * 4);
      aA.needsUpdate = true;
      aB.clearUpdateRanges();
      aB.addUpdateRange(0, this.n * 4);
      aB.needsUpdate = true;
    }
    const prev = r.getRenderTarget();
    const auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(this.rt);
    if (this.fresh) {
      r.setClearColor(0x000000, 0);
      r.clear(true, false, false);
      this.fresh = false;
    }
    r.render(this.scene, this.cam);
    r.setRenderTarget(prev);
    r.autoClear = auto;
    this.n = 0;
  }
  reset() {
    this.fresh = true;
  }
}

/* ------------------------------------------------------------------ */
/*  Sky                                                                 */
/* ------------------------------------------------------------------ */

function skyMaterial(tex: THREE.Texture, boost: number) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { map: { value: tex }, boost: { value: boost }, uFogC: WORLD.uFogC, uRage: WORLD.uRage },
    vertexShader: `varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: /* glsl */ `varying vec3 d; uniform sampler2D map; uniform float boost, uRage; uniform vec3 uFogC;
void main(){
  vec3 n = normalize(d); float lat = degrees(asin(clamp(n.y,-1.,1.)));
  float u = fract(atan(n.z,n.x)*.1591549+.5+${SKY_OFFSET.toFixed(4)});
  vec3 c = textureLod(map, vec2(u, 1.-clamp((90.-max(lat,-8.))/98.9,0.,1.)), 0.).rgb;
  float l = dot(c, vec3(.3,.6,.1));
  c = mix(vec3(l), c, 1.12);
  c *= .8 + boost*smoothstep(.62,1.,l);
  // sky shifts to dramatic fiery sunset haze during Fiery Rage
  vec3 rageSky = mix(c*vec3(1.15,.68,.42), vec3(.65,.18,.04), smoothstep(25.,-2.,lat)*.55);
  c = mix(c, rageSky, uRage*.7);
  vec3 fog = mix(uFogC*1.08, vec3(.62,.26,.12), uRage*.55);
  c = mix(c, fog, smoothstep(9.,-1.,lat)*.85);
  gl_FragColor = vec4(c, 1.);
}`,
  });
}

/* ------------------------------------------------------------------ */
/*  Trees                                                               */
/* ------------------------------------------------------------------ */

type Kind = "oak" | "birch" | "bush" | "pine";

function tube(path: THREE.Vector3[], radii: number[], sides: number, col: THREE.Color, sway: (p: THREE.Vector3) => number) {
  const pos: number[] = [];
  const nor: number[] = [];
  const colr: number[] = [];
  const sw: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < path.length; i++) {
    const t = path[Math.min(i + 1, path.length - 1)].clone().sub(path[Math.max(i - 1, 0)]).normalize();
    const a = Math.abs(t.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(t, a).normalize();
    const v = new THREE.Vector3().crossVectors(t, u);
    for (let s = 0; s <= sides; s++) {
      const ang = (s / sides) * Math.PI * 2;
      const n = u.clone().multiplyScalar(Math.cos(ang)).addScaledVector(v, Math.sin(ang));
      const p = path[i].clone().addScaledVector(n, radii[i]);
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
      const k = 0.7 + 0.3 * Math.min(1, path[i].y / 2);
      colr.push(col.r * k, col.g * k, col.b * k);
      sw.push(sway(p), 0);
    }
  }
  for (let i = 0; i < path.length - 1; i++)
    for (let s = 0; s < sides; s++) {
      const a = i * (sides + 1) + s;
      const b = a + sides + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("aCol", new THREE.Float32BufferAttribute(colr, 3));
  g.setAttribute("aS", new THREE.Float32BufferAttribute(sw, 2));
  g.setIndex(idx);
  return g.toNonIndexed();
}

function puff(c: THREE.Vector3, radius: number, detail: number, canopy: THREE.Vector3, canopyR: number, col: THREE.Color, top: number, squash = 0.82) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = new Float32Array(p.count * 3);
  const colr = new Float32Array(p.count * 3);
  const sw = new Float32Array(p.count * 2);
  const v = new THREE.Vector3();
  const dir = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    dir.copy(v).normalize();
    const bump = vnoise2(v.x * 2.3 + c.x * 3.1 + v.y * 1.7, v.z * 2.3 + c.z * 2.7 - v.y * 1.3);
    v.multiplyScalar(1 + (bump - 0.5) * 0.36);
    v.y *= squash;
    v.add(c);
    p.setXYZ(i, v.x, v.y, v.z);
    const big = v.clone().sub(canopy).normalize();
    const m = dir.multiplyScalar(0.42).addScaledVector(big, 0.58).normalize();
    n.set([m.x, m.y, m.z], i * 3);
    const h = THREE.MathUtils.clamp((v.y - canopy.y) / canopyR, -1, 1);
    const inner = THREE.MathUtils.clamp(v.distanceTo(canopy) / canopyR, 0, 1.2);
    const ao = (0.42 + 0.58 * THREE.MathUtils.smoothstep(h, -0.85, 0.75)) * (0.55 + 0.45 * inner);
    const tint = 0.92 + bump * 0.16;
    colr.set([col.r * ao * tint, col.g * ao * tint, col.b * ao * (0.9 + bump * 0.2)], i * 3);
    sw.set([THREE.MathUtils.clamp(v.y / top, 0.2, 1), 1], i * 2);
  }
  g.setAttribute("normal", new THREE.BufferAttribute(n, 3));
  g.setAttribute("aCol", new THREE.BufferAttribute(colr, 3));
  g.setAttribute("aS", new THREE.BufferAttribute(sw, 2));
  g.deleteAttribute("uv");
  return g;
}

function cone(y0: number, h: number, r: number, col: THREE.Color, top: number) {
  const g = new THREE.ConeGeometry(r, h, 8, 1, true).toNonIndexed();
  g.translate(0, y0 + h / 2, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  const colr = new Float32Array(p.count * 3);
  const sw = new Float32Array(p.count * 2);
  const nn = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const k = 0.5 + 0.5 * THREE.MathUtils.clamp((y - y0) / h, 0, 1);
    const jag = vnoise2(p.getX(i) * 4 + y * 3, p.getZ(i) * 4);
    p.setXYZ(i, p.getX(i) * (0.85 + jag * 0.3), y, p.getZ(i) * (0.85 + jag * 0.3));
    nn.setY(i, nn.getY(i) + 0.4);
    colr.set([col.r * k, col.g * k, col.b * k], i * 3);
    sw.set([y / top, 1], i * 2);
  }
  g.deleteAttribute("uv");
  g.setAttribute("aCol", new THREE.BufferAttribute(colr, 3));
  g.setAttribute("aS", new THREE.BufferAttribute(sw, 2));
  return g;
}

function makeTree(kind: Kind, detail: number) {
  const parts: THREE.BufferGeometry[] = [];
  const bark = kind === "birch" ? new THREE.Color(0.62, 0.6, 0.55) : new THREE.Color(0.16, 0.11, 0.075);
  seed = kind === "oak" ? 11 : kind === "birch" ? 23 : kind === "bush" ? 37 : 53;
  const sides = detail > 1 ? 7 : 5;
  if (kind === "pine") {
    const top = 9;
    parts.push(tube([new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0, 4, 0), new THREE.Vector3(0, 8.5, 0)], [0.28, 0.18, 0.05], 5, bark, (p) => (p.y / top) * 0.5));
    const green = new THREE.Color(0.06, 0.13, 0.07);
    for (let i = 0; i < 4; i++) parts.push(cone(1.6 + i * 1.65, 3.2 - i * 0.35, 2.3 - i * 0.48, green, top));
    return mergeGeometries(parts)!;
  }
  if (kind === "bush") {
    const c = new THREE.Vector3(0, 0.7, 0);
    const green = new THREE.Color(0.13, 0.2, 0.06);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + R();
      const pc = new THREE.Vector3(Math.cos(a) * 0.6, 0.55 + R() * 0.5, Math.sin(a) * 0.6);
      parts.push(puff(pc, 0.62 + R() * 0.3, detail, c, 1.3, green, 1.6));
    }
    return mergeGeometries(parts)!;
  }
  const tall = kind === "birch";
  const top = tall ? 9.5 : 8.5;
  const trunkTop = new THREE.Vector3(0.15, tall ? 4.2 : 2.6, -0.1);
  parts.push(
    tube(
      [new THREE.Vector3(0, -0.4, 0), new THREE.Vector3(0.05, 1.2, 0.02), trunkTop],
      tall ? [0.24, 0.19, 0.13] : [0.55, 0.42, 0.34],
      sides,
      bark,
      (p) => (p.y / top) * 0.6,
    ),
  );
  const canopy = new THREE.Vector3(0.2, tall ? 6.6 : 5.6, 0);
  const canopyR = tall ? 2.1 : 3.4;
  const green = tall ? new THREE.Color(0.2, 0.3, 0.07) : new THREE.Color(0.12, 0.21, 0.055);
  const branches = tall ? 3 : 5;
  for (let i = 0; i < branches; i++) {
    const a = (i / branches) * Math.PI * 2 + R() * 0.8;
    const out = tall ? 1.1 : 2.3;
    const tip = new THREE.Vector3(Math.cos(a) * out, canopy.y + (R() - 0.3) * 1.2, Math.sin(a) * out);
    const mid = trunkTop.clone().lerp(tip, 0.5);
    mid.y += 0.5;
    parts.push(tube([trunkTop.clone(), mid, tip], tall ? [0.12, 0.08, 0.04] : [0.3, 0.2, 0.1], Math.max(4, sides - 2), bark, (p) => (p.y / top) * 0.85));
  }
  const puffs = tall ? 7 : 10;
  for (let i = 0; i < puffs; i++) {
    const a = R() * Math.PI * 2;
    const rr = Math.sqrt(R()) * canopyR * 0.72;
    const pc = new THREE.Vector3(canopy.x + Math.cos(a) * rr, canopy.y + (R() - 0.35) * canopyR * (tall ? 1.4 : 0.75), canopy.z + Math.sin(a) * rr);
    parts.push(puff(pc, (tall ? 0.9 : 1.35) + R() * (tall ? 0.45 : 0.6), detail, canopy, canopyR, green, top));
  }
  return mergeGeometries(parts)!;
}

const treeVert = /* glsl */ `
attribute vec3 aCol; attribute vec2 aS;
uniform vec3 uSun; uniform float uFogD;
varying vec3 vC; varying vec3 vN; varying vec3 vW; varying float vLeaf; varying float vSh; varying float vFog;
${WIND_GLSL}
void main(){
  vec4 wp = modelMatrix * instanceMatrix * vec4(position,1.);
  vec3 base = (modelMatrix * instanceMatrix * vec4(0.,0.,0.,1.)).xyz;
  vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
  float g = gust(base.xz);
  float ph = base.x*.37 + base.z*.21;
  float s = aS.x*aS.x;
  wp.xz += WIND * s * (sin(uTime*1.05+ph)*.14 + g*.55 + .1);
  wp.x += s * sin(uTime*1.7+ph*2.)*.05;
  wp.xyz += vN * aS.y * sin(uTime*6.5 + dot(wp.xyz, vec3(3.1,2.7,1.9)))*.035*(.3+g);
  vC = aCol; vW = wp.xyz; vLeaf = aS.y;
  vSh = 1. - cloudShade(base.xz)*.5;
  float d = distance(wp.xyz, cameraPosition); vFog = 1.-exp(-d*d*uFogD*uFogD);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const treeFrag = /* glsl */ `
uniform vec3 uSun, uSunCol, uSky, uGround, uFogC; uniform sampler2D tNoise;
varying vec3 vC; varying vec3 vN; varying vec3 vW; varying float vLeaf; varying float vSh; varying float vFog;
void main(){
  vec3 N = normalize(vN); vec3 V = normalize(cameraPosition - vW);
  float wrap = clamp((dot(N,uSun)+.4)/1.4, 0., 1.);
  // 1 bilinear texture lookup instead of 5 procedural 3D noise calls per pixel
  vec2 n2 = texture2D(tNoise, vW.xz*.14 + vW.y*.09).rg;
  float mott = n2.r*.55 + n2.g*.45;
  vec3 base = vC * mix(mix(.86,1.14,n2.g), mix(.74,1.22,mott), vLeaf);
  vec3 amb = mix(uGround, uSky, N.y*.5+.5) * (.75 + .25*mott*vLeaf);
  float trans = pow(max(dot(-V,uSun),0.),4.)*vLeaf;
  float rim = pow(1.-max(dot(N,V),0.),3.)*vLeaf*.25;
  vec3 col = base*(amb + uSunCol*wrap*vSh*.9) + base*uSunCol*(trans*.55+rim)*vSh*vec3(1.,1.25,.45);
  gl_FragColor = vec4(mix(col, uFogC, vFog), 1.);
  ${NAN_GUARD}
}`;

/* ------------------------------------------------------------------ */
/*  Fracture field for Golden Joinery (baked once)                       */
/* ------------------------------------------------------------------ */

function bakeFractures(renderer: THREE.WebGLRenderer, half: number, res: number) {
  const rt = new THREE.WebGLRenderTarget(res, res, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const mat = new THREE.ShaderMaterial({
    uniforms: { uHalf: { value: half } },
    vertexShader: `varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy,0.,1.); }`,
    fragmentShader: /* glsl */ `varying vec2 v; uniform float uHalf;
${NOISE_GLSL}
vec2 h22(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float fracture(vec2 q, float r, float seed){
  float a = atan(q.y,q.x); const float N = 15.;
  a += (vnoise(vec3(q*2.1,seed))-.5)*.42/(1.+r*.25);
  float lr = log(r*2.4+.4)*2.7 + (vnoise(vec3(q*2.7,seed+4.))-.5)*.55;
  vec2 g = vec2(a/6.2831853*N, lr), i = floor(g), f = fract(g), mr = vec2(0.); float md = 8.;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 o=vec2(x,y), c=i+o; c.x=mod(c.x,N); vec2 w=o+h22(c+seed*3.7)*.9-f; float d=dot(w,w); if(d<md){md=d;mr=w;} }
  md = 8.;
  for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){ vec2 o=vec2(x,y), c=i+o; c.x=mod(c.x,N); vec2 w=o+h22(c+seed*3.7)*.9-f; vec2 e=w-mr; if(dot(e,e)>1e-4) md=min(md,dot(.5*(mr+w),normalize(e))); }
  return md*min(r*6.2831853/N,(r+.17)/2.7);
}
void main(){ vec2 q = (v-.5)*2.*uHalf; float r = length(q)+1e-4; gl_FragColor = vec4(min(fracture(q, r, .6), 2.), 0., 0., 1.); }`,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
  renderer.setRenderTarget(rt);
  renderer.render(scene, new THREE.Camera());
  renderer.setRenderTarget(null);
  mat.dispose();
  return rt.texture;
}

/* ------------------------------------------------------------------ */

export interface GroundUniforms {
  uCracks: { value: THREE.Vector4[] };
  uCrackR: { value: number[] };
  uCrackE: { value: number[] };
  uCrackCount: { value: number };
  uContact: { value: THREE.Vector4[] };
  uContactCount: { value: number };
  tNear: { value: THREE.Texture };
  tFar: { value: THREE.Texture };
  tTrample: { value: THREE.Texture };
  tCanopy: { value: THREE.Texture };
}

export async function buildMeadow(renderer: THREE.WebGLRenderer, onStep: (f: number) => Promise<void>) {
  WORLD.tNoise.value = makeNoiseTex();
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const load = async (url: string, srgb: boolean, repeat = true) => {
    const t = await loader.loadAsync(url);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    return t;
  };
  const [md, mn, ma, sd, sn, rd, rn, ra, sky] = await Promise.all([
    load(meadowDiff, true), load(meadowNor, false), load(meadowArm, false), load(soilDiff, true), load(soilNor, false),
    load(rockDiff, true), load(rockNor, false), load(rockArm, false), load(skyUrl, true, false),
  ]);
  sky.generateMipmaps = false;
  sky.minFilter = THREE.LinearFilter;
  sky.wrapS = THREE.RepeatWrapping;

  const group = new THREE.Group();
  const trample = new Trample();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(450, 40, 20), skyMaterial(sky, 1.3));
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  group.add(dome);

  /* ---------- terrain: a polar grid, dense where the fight is ---------- */
  const RINGS = 56;
  const SEG = 112;
  const tPos: number[] = [0, 0, 0];
  const tIdx: number[] = [];
  for (let i = 1; i <= RINGS; i++) {
    const r = 150 * Math.pow(i / RINGS, 1.85);
    for (let s = 0; s < SEG; s++) {
      const a = (s / SEG) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      tPos.push(x, heightAt(x, z), z);
    }
  }
  for (let s = 0; s < SEG; s++) tIdx.push(0, 1 + ((s + 1) % SEG), 1 + s);
  for (let i = 1; i < RINGS; i++)
    for (let s = 0; s < SEG; s++) {
      const a = 1 + (i - 1) * SEG + s;
      const b = 1 + (i - 1) * SEG + ((s + 1) % SEG);
      tIdx.push(a, b, a + SEG, b, b + SEG, a + SEG);
    }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute("position", new THREE.Float32BufferAttribute(tPos, 3));
  tg.setIndex(tIdx);
  tg.computeVertexNormals();

  const groundU: GroundUniforms = {
    uCracks: { value: Array.from({ length: MAX_CRACKS }, () => new THREE.Vector4()) },
    uCrackR: { value: new Array(MAX_CRACKS).fill(0) },
    uCrackE: { value: new Array(MAX_CRACKS).fill(0) },
    uCrackCount: { value: 0 },
    uContact: { value: Array.from({ length: MAX_CONTACT }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uContactCount: { value: 0 },
    tNear: { value: bakeFractures(renderer, 3, 512) },
    tFar: { value: bakeFractures(renderer, 18, 1024) },
    tTrample: { value: trample.rt.texture },
    tCanopy: { value: trample.rt.texture },
  };
  await onStep(0.15);

  const groundMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  groundMat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, groundU, { tMd: { value: md }, tMn: { value: mn }, tMa: { value: ma }, tSd: { value: sd }, tSn: { value: sn } }, WORLD);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix*vec4(position,1.)).xyz;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", /* glsl */ `#include <common>
varying vec3 vW; uniform vec4 uCracks[${MAX_CRACKS}]; uniform float uCrackR[${MAX_CRACKS}]; uniform float uCrackE[${MAX_CRACKS}];
uniform int uCrackCount, uContactCount; uniform float uRage;
uniform vec4 uContact[${MAX_CONTACT}]; uniform sampler2D tNear, tFar, tTrample, tCanopy, tMd, tMn, tMa, tSd, tSn;
${WIND_GLSL}
${VOR_GLSL}
float fCrust, fMolten, fDirt, fRough, fAo; vec3 fEmit;`)
      .replace("#include <map_fragment>", /* glsl */ `#include <map_fragment>
{
  vec2 p = vW.xz; vec2 uv = vec2(p.x,-p.y);
  fCrust = 0.; fMolten = 0.; fEmit = vec3(0.);
  float r0 = length(p);
  vec3 gA = texture2D(tMd, uv/2.6).rgb;
  vec3 nTex = texture2D(tNoise, p*.014).rgb;
  float macro = nTex.r*.65 + nTex.g*.35;
  vec3 grass = r0 < 36. ? mix(gA, texture2D(tMd, uv/7.3+.41).rgb, .35) : gA;
  grass = mix(grass, vec3(dot(grass, vec3(.3,.6,.1)))*vec3(.62,1.,.3), .55) * mix(vec3(.85,1.05,.7), vec3(1.25,1.15,.75), macro) * 1.15;
  vec4 tr = r0 < ${(TR_HALF - 0.5).toFixed(1)} ? texture2D(tTrample, p/${(2 * TR_HALF).toFixed(1)}+.5) : vec4(0.);
  float wear = smoothstep(.60,.86, nTex.g*.55 + smoothstep(5.,1.,r0)*.45 + nTex.b*.2);
  float pathD = 0.;
  ${pathGlsl()}
  fDirt = clamp(max(max(wear*.85, pathD), tr.g*1.25), 0., 1.) * (1.-smoothstep(24.,32.,r0));
  grass = mix(grass, vec3(.15,.24,.05)*(.8+.5*macro), smoothstep(20.,42.,r0)*.6);
  vec3 col = grass;
  if(fDirt > .01){
    vec3 soil = texture2D(tSd, uv/3.2+.17).rgb * vec3(1.05,.95,.85);
    col = mix(grass, soil*mix(1.,.5,tr.g), fDirt);
    col = mix(col, vec3(.06,.04,.025), smoothstep(.35,.9,tr.g)*.55);
  }
  col = mix(col, col*vec3(1.12,1.08,.86), clamp(tr.r,0.,1.)*(1.-fDirt)*.6);
  if(r0 < 32.){
    for(int i=0;i<${MAX_CONTACT};i++){ if(i>=uContactCount) break; vec2 cd = p-uContact[i].xy; col *= 1.-uContact[i].w*exp(-dot(cd,cd)*uContact[i].z); }
  }
  if(uCrackCount > 0 && r0 < 32.){
    float aa = min(length(fwidth(p))*.55,.05)+.0006;
    for(int i=0;i<${MAX_CRACKS};i++){
      if(i>=uCrackCount) break;
      float e = uCrackE[i]; if(e<=.001) continue;
      vec2 q = p-uCracks[i].xy; float r = length(q)+1e-4, F = uCrackR[i]; if(r>F) continue;
      float full = uCracks[i].z; float ca = cos(uCracks[i].w), sa = sin(uCracks[i].w); vec2 rq = mat2(ca,sa,-sa,ca)*q;
      float d = r<2.9 ? textureLod(tNear, rq/6.+.5, 0.).r : textureLod(tFar, rq/36.+.5, 0.).r;
      float a = clamp(e, 0., 1.45);
      float cov = 1. - smoothstep(F*.58, F, r);                     // crust coverage: solid inside, fading at the rim
      float edge = vorEdge(rq * 0.85);                              // distance to the nearest plate border (~1.2u plates)
      float seam = 1. - smoothstep(0.035, 0.185, edge);             // molten seams along plate borders
      float wcw = mix(.095,.048,clamp(r/full,0.,1.));
      float line = 1. - smoothstep(wcw*.5-aa, wcw*.5+aa, d);        // the hot fissure line
      seam = max(seam, line*.94);
      vec3 meltC = mix(vec3(1.,.40,.07), vec3(1.,.67,.22), clamp(nTex.b*.85+.35,0.,1.));
      meltC = mix(meltC, vec3(1.,.23,.03), uRage*.55);              // rage shifts the melt deeper red
      float plateJit = hash12(floor(rq*0.85) + vec2(i*17.37, 91.7));
      vec3 crustCol = vec3(.097,.071,.054) * (.72 + .44*nTex.g + .40*plateJit);
      crustCol *= 1. - .45*line;                                    // dark sunken groove at the fissure
      col = mix(col, crustCol, cov*clamp(a*1.5,0.,1.));
      float apron = 1. - smoothstep(F*.52,F*1.32,r);                  // scorched char apron a little wider than the melt
      col *= 1. - .32*apron*clamp(a,0.,1.);
      float glow = exp(-(r/max(F*.72,1e-3))*1.7);                    // breathing lava glow inside the crust
      fEmit += meltC * (seam*(1.30 + 2.65*glow) + glow*.13) * a;
      fEmit += mix(meltC, vec3(1.,.93,.58),.5) * line * a * 1.45;    // white-hot fissure core
      fEmit += meltC * (1.-cov) * (1.-smoothstep(F*.80,F,r)) * a * .12;
      fCrust = max(fCrust, cov*clamp(a,0.,1.));
      fMolten = max(fMolten, seam*clamp(a,0.,1.1)*cov);
    }
  }
  vec3 arm = r0 < 36. ? texture2D(tMa, uv/2.6).rgb : vec3(.88,.92,0.);
  fAo = mix(arm.r, 1., fDirt*.5);
  fRough = mix(mix(arm.g, .92, fDirt), .88, fCrust);
  diffuseColor.rgb = col*fAo;
}`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(fRough, .34, clamp(fMolten,0.,1.));")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = clamp(fMolten*.17, 0., .24);")
      .replace("#include <normal_fragment_maps>", /* glsl */ `{
  vec2 uv = vec2(vW.x,-vW.z);
  vec3 m = texture2D(tMn, uv/2.6).xyz*2.-1.;
  if(fDirt > .02) m = mix(m, texture2D(tSn, uv/3.2+.17).xyz*2.-1., fDirt);
  m.xy *= 1.15;
  vec3 Ng = normalize((vec4(normal,0.)*viewMatrix).xyz);
  vec3 nw = normalize(Ng*m.z + vec3(1.,0.,0.)*m.x + vec3(0.,0.,-1.)*m.y);
  normal = normalize((viewMatrix*vec4(nw,0.)).xyz);
}`)
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance = fEmit;")
      .replace("#include <lights_fragment_end>", /* glsl */ `#include <lights_fragment_end>
{ float sh = (1.-texture2D(tCanopy, vW.xz/${(2 * CANOPY_HALF).toFixed(1)}+.5).r*.72) * (1.-cloudShade(vW.xz)*.5);
  reflectedLight.directDiffuse *= sh; reflectedLight.directSpecular *= sh;
  reflectedLight.indirectSpecular *= .18; }`)
      .replace("#include <opaque_fragment>", `#include <opaque_fragment>\n${NAN_GUARD}`);
  };
  const ground = new THREE.Mesh(tg, groundMat);
  ground.receiveShadow = true;
  group.add(ground);

  /* ---------- far mountains ---------- */
  {
    const seg = 120;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let s = 0; s <= seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      const n = fbm2(Math.cos(a) * 3 + 7, Math.sin(a) * 3 + 2);
      const h = 18 + Math.pow(n, 1.6) * 95;
      const r = 300 + (fbm2(a * 2, 9) - 0.5) * 60;
      pos.push(Math.cos(a) * r, -10, Math.sin(a) * r, Math.cos(a) * r, h, Math.sin(a) * r);
      if (s < seg) idx.push(s * 2, s * 2 + 2, s * 2 + 1, s * 2 + 1, s * 2 + 2, s * 2 + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uFogC: WORLD.uFogC, uSun: WORLD.uSun, tNoise: WORLD.tNoise },
        vertexShader: `varying vec3 w; void main(){ w = position; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.); }`,
        fragmentShader: /* glsl */ `varying vec3 w; uniform vec3 uFogC, uSun; uniform sampler2D tNoise;
void main(){ float n = texture2D(tNoise, w.xz*.004 + w.y*.006).r; vec2 d = normalize(w.xz);
  float lit = .5+.5*dot(d, normalize(uSun.xz));
  vec3 c = mix(vec3(.25,.33,.38), vec3(.42,.47,.5), n*lit);
  c = mix(c, vec3(.92,.94,1.), smoothstep(70.,95.,w.y+n*14.)*.8);
  c = mix(c, uFogC*1.04, .58 - smoothstep(-10.,80.,w.y)*.18);
  gl_FragColor = vec4(c,1.); }`,
        side: THREE.DoubleSide,
      }),
    );
    m.frustumCulled = false;
    m.renderOrder = -9;
    group.add(m);
  }

  /* ---------- standing stones ---------- */
  const stoneParts: THREE.BufferGeometry[] = [];
  const mkStone = (w: number, h: number, d: number, s: number) => {
    const g = new THREE.BoxGeometry(w, h, d, 2, 5, 2);
    const p = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const taper = 1 - 0.22 * ((y + h / 2) / h);
      const bump = (vnoise2(x * 2.1 + s, y * 1.7 + z * 2.3) - 0.5) * 0.16;
      const top = y > h / 2 - 0.01 ? -Math.abs(x) * 0.25 - 0.08 * vnoise2(x * 5, z * 5 + s) : 0;
      p.setXYZ(i, x * taper * (1 + bump), y + top + h / 2 - 0.25, z * taper * (1 + bump));
      uv.setXY(i, uv.getX(i) * Math.max(w, d) * 0.9, uv.getY(i) * h * 0.9);
    }
    g.computeVertexNormals();
    return g;
  };
  STONES.forEach((st, i) => {
    const g = mkStone(st.w, st.h, st.d, i * 3.7);
    g.rotateZ(st.lean);
    g.rotateY(st.yaw);
    g.translate(st.x, 0, st.z);
    stoneParts.push(g);
  });
  {
    const a = GATE.a;
    const b = GATE.b;
    const len = Math.hypot(a.x - b.x, a.z - b.z) + 1.4;
    const lintel = mkStone(len, 0.62, 0.7, 77);
    lintel.translate(0, a.h - 0.25 + 0.06, 0);
    lintel.rotateY(-Math.atan2(b.z - a.z, b.x - a.x));
    lintel.translate((a.x + b.x) / 2, 0, (a.z + b.z) / 2);
    stoneParts.push(lintel);
    for (const [i, fd] of FALLEN.entries()) {
      const fallen = mkStone(1.5, 3.8 + i * 0.5, 0.95, 13 + i * 7);
      fallen.rotateX(Math.PI / 2 - 0.06);
      fallen.translate(0, 0.08, 0);
      fallen.rotateY(fd.yaw);
      fallen.translate(fd.x, heightAt(fd.x, fd.z), fd.z);
      stoneParts.push(fallen);
    }
  }
  const stoneMat = new THREE.MeshStandardMaterial({ map: rd, normalMap: rn, roughnessMap: ra, roughness: 1, color: 0xfff6e6 });
  stoneMat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uGlow: WORLD.uGlow, uTime: WORLD.uTime, uRage: WORLD.uRage, tNoise: WORLD.tNoise });
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vWN;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix*vec4(position,1.)).xyz; vWN = normalize(mat3(modelMatrix)*normal);");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vW; varying vec3 vWN; uniform float uGlow, uTime, uRage; uniform sampler2D tNoise; float sGold;`)
      .replace("#include <map_fragment>", /* glsl */ `#include <map_fragment>
{ vec3 n = texture2D(tNoise, vW.xz*.16 + vW.y*.09).rgb;
  float moss = smoothstep(.35,.85, vWN.y + n.r*.5 - .15) + smoothstep(.45,.0,vW.y)*n.g*.8;
  diffuseColor.rgb = diffuseColor.rgb*1.35 + .03;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.16,.24,.06)*(.7+.6*n.b), clamp(moss,0.,1.)*.7);
  float v = abs(texture2D(tNoise, vec2(vW.x*.09+vW.z*.09, vW.y*.045)+.3).r-.5);
  sGold = 1.-smoothstep(.010,.020,v);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.,.7,.3), sGold); }`)
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = sGold;")
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance = mix(vec3(1.,.55,.15), vec3(1.,.28,.04), uRage*.8)*sGold*(.25+(uGlow+uRage*.9)*(1.6+.6*sin(uTime*6.+vW.y*3.)));");
  };
  const stones = new THREE.Mesh(mergeGeometries(stoneParts)!, stoneMat);
  stones.castShadow = false;
  stones.receiveShadow = true;
  group.add(stones);
  await onStep(0.3);

  /* ---------- trees ---------- */
  const treeMat = new THREE.ShaderMaterial({ uniforms: { ...WORLD }, vertexShader: treeVert, fragmentShader: treeFrag });
  const placed: { kind: Kind; x: number; z: number; s: number; yaw: number }[] = [];
  const free = (x: number, z: number, min: number) => placed.every((t) => Math.hypot(t.x - x, t.z - z) > min);
  const put = (kind: Kind, x: number, z: number, s: number, minGap: number) => {
    if (!free(x, z, minGap) || pathMask(x, z) > 0.2) return false;
    placed.push({ kind, x, z, s, yaw: R() * Math.PI * 2 });
    return true;
  };
  put("oak", -24, 11, 1.9, 0);
  const groves = [[-31, -22], [27, -25], [34, 12], [6, 34], [-11, -36], [-35, 25], [12, -14], [-14, 17], [38, -8]];
  for (const [gx, gz] of groves)
    for (let i = 0; i < 7; i++) {
      const a = R() * Math.PI * 2;
      const r = 1.5 + R() * 6.5;
      const x = gx + Math.cos(a) * r;
      const z = gz + Math.sin(a) * r;
      if (Math.hypot(x, z) < 27) continue;
      const k = R();
      put(k < 0.45 ? "oak" : k < 0.8 ? "birch" : "bush", x, z, 0.75 + R() * 0.5, 3.2);
    }
  for (let i = 0; i < 70; i++) {
    const a = R() * Math.PI * 2;
    const r = 29 + R() * 15;
    put("bush", Math.cos(a) * r, Math.sin(a) * r, 0.6 + R() * 0.6, 2.4);
  }
  for (let i = 0; i < 900 && placed.length < 300; i++) {
    const a = R() * Math.PI * 2;
    const r = 42 + Math.pow(R(), 0.7) * 95;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (fbm2(x * 0.02, z * 0.02) < 0.42) continue;
    const k = R();
    put(k < 0.45 ? "pine" : k < 0.8 ? "oak" : "birch", x, z, 0.8 + R() * 0.6, 4.8);
  }
  const treeMeshes: THREE.InstancedMesh[] = [];
  const geoCache = new Map<string, THREE.BufferGeometry>();
  const geoOf = (k: Kind, d: number) => {
    const key = `${k}${d}`;
    if (!geoCache.has(key)) geoCache.set(key, makeTree(k, d));
    return geoCache.get(key)!;
  };
  const band = (r: number) => (r < 26 ? 0 : r < 58 ? 1 : 2);
  for (const kind of ["oak", "birch", "bush", "pine"] as Kind[])
    for (const lod of [0, 1, 2]) {
      const list = placed.filter((t) => t.kind === kind && band(Math.hypot(t.x, t.z)) === lod);
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(geoOf(kind, lod === 0 && kind !== "bush" ? 2 : lod === 2 ? 0 : 1), treeMat, list.length);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      list.forEach((t, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.yaw);
        m.compose(new THREE.Vector3(t.x, heightAt(t.x, t.z), t.z), q, new THREE.Vector3(t.s, t.s * (0.9 + R() * 0.25), t.s));
        mesh.setMatrixAt(i, m);
      });
      mesh.computeBoundingSphere();
      group.add(mesh);
      treeMeshes.push(mesh);
    }
  await onStep(0.55);

  /* ---------- canopy shadows, baked once by projecting the trees along the sun ---------- */
  {
    const rt = new THREE.WebGLRenderTarget(512, 512, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const bake = new THREE.ShaderMaterial({
      uniforms: { uSun: WORLD.uSun },
      vertexShader: /* glsl */ `uniform vec3 uSun;
void main(){
#ifdef USE_INSTANCING
  vec4 wp = modelMatrix*instanceMatrix*vec4(position,1.); float base = (modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).y;
#else
  vec4 wp = modelMatrix*vec4(position,1.); float base = 0.;
#endif
  vec2 g = wp.xz - uSun.xz/uSun.y*(wp.y-base);
  gl_Position = vec4(g/${CANOPY_HALF.toFixed(1)}, 0., 1.);
}`,
      fragmentShader: `void main(){ gl_FragColor = vec4(1.); }`,
      depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });
    const scene = new THREE.Scene();
    for (const t of treeMeshes) {
      const c = new THREE.InstancedMesh(t.geometry, bake, t.count);
      c.instanceMatrix = t.instanceMatrix;
      c.frustumCulled = false;
      scene.add(c);
    }
    const sc = new THREE.Mesh(stones.geometry, bake);
    sc.frustumCulled = false;
    scene.add(sc);
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(scene, new THREE.Camera());
    renderer.setRenderTarget(null);
    groundU.tCanopy.value = rt.texture;
  }

  /* ---------- grass: 3-tri near blades, 2-tri outer blades, conditional trample ---------- */
  const bladeNear = new THREE.BufferGeometry();
  bladeNear.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -0.78, 0.48, 0, 0.78, 0.48, 0, 0, 1, 0], 3));
  bladeNear.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  const bladeFar = new THREE.BufferGeometry();
  bladeFar.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  bladeFar.setIndex([0, 1, 2]);

  const grassU = { ...WORLD, ...groundU, uCam: { value: new THREE.Vector3() }, uHeroXZ: { value: new THREE.Vector2() }, uWidthK: { value: 0.06 }, uFar: { value: 52 } };
  const grassMat = new THREE.ShaderMaterial({
    uniforms: grassU,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
attribute vec4 aI; attribute vec4 aJ;
uniform sampler2D tTrample, tCanopy; uniform vec3 uCam, uSun; uniform vec2 uHeroXZ; uniform float uWidthK, uFogD, uFar;
uniform int uContactCount; uniform vec4 uContact[${MAX_CONTACT}];
varying vec3 vCol; varying vec3 vW; varying float vV; varying vec3 vN; varying float vSh; varying float vFog;
${WIND_GLSL}
void main(){
  float v = position.y, side = position.x;
  vec2 base = aI.xy;
  vec2 toCam = base - uCam.xz;
  float dist2 = dot(toCam, toCam);
  if(dist2 > uFar*uFar) { gl_Position = vec4(2.,2.,2.,1.); return; }
  float dist = sqrt(dist2);
  vec2 tuv = base/${(2 * TR_HALF).toFixed(1)}+.5;
  vec4 tr = abs(base.x) < ${(TR_HALF - 0.5).toFixed(1)} && abs(base.y) < ${(TR_HALF - 0.5).toFixed(1)} ? textureLod(tTrample, tuv, 0.) : vec4(0.);
  vec2 push = vec2(0.);
  float fl = clamp(tr.r, 0., 1.);
  // Only sample the 4 gradient neighbors where grass is actually trampled (skips 4 fetches for ~95% of blades!)
  if(fl > .02){
    float e = 1./256.;
    vec2 grad = vec2(textureLod(tTrample, tuv+vec2(e,0.), 0.).r - textureLod(tTrample, tuv-vec2(e,0.), 0.).r,
                     textureLod(tTrample, tuv+vec2(0.,e), 0.).r - textureLod(tTrample, tuv-vec2(0.,e), 0.).r);
    float gl = length(grad); if(gl > 1e-4) push = -grad/gl;
  }
  float H = aI.z * (1. - clamp(tr.g*1.8, 0., .94));
  float w = aJ.z * (1. + max(dist-10.,0.)*uWidthK);
  vec2 across = vec2(cos(aI.w), sin(aI.w));
  float g = gust(base);
  float sway = sin(uTime*1.9 + aJ.x*6.2831 + dot(base,WIND)*.35)*.1 + g*.8 + .1;
  vec2 bend = WIND*sway + vec2(cos(aJ.y), sin(aJ.y))*.22 + push*fl*1.7;
  float bl = length(bend); if(bl > 1.45) bend *= 1.45/bl;
  float k = v*v;
  vec3 p;
  p.xz = base + across*side*w*(1.-v*.85) + bend*H*k*.9;
  p.y = H*v*(1. - .38*min(bl,1.45)*k)*(1.-fl*.62);
  vW = p; vV = v;
  vec3 t = vec3(across.x, 0., across.y);
  vec3 up = normalize(vec3(bend.x*H*1.8*v, H+1e-3, bend.y*H*1.8*v));
  vN = normalize(cross(t, up));
  float dry = smoothstep(.62,.95,aJ.w);
  vec3 root = vec3(.03,.055,.01), tip = mix(vec3(.2,.34,.05), vec3(.34,.42,.08), aJ.w);
  tip = mix(tip, vec3(.55,.47,.2), dry);
  vCol = mix(root, tip, smoothstep(0.,.9,v));
  float sh = (1. - textureLod(tCanopy, p.xz/${(2 * CANOPY_HALF).toFixed(1)}+.5, 0.).r*.72) * (1. - cloudShade(p.xz)*.5);
  vec2 dh = p.xz - uHeroXZ;
  if(uContactCount > 0 && dot(dh, dh) < 324.){
    vec2 sp = p.xz - uSun.xz/uSun.y*p.y;
    for(int i=0;i<${MAX_CONTACT};i++){ if(i>=uContactCount) break; vec2 q = sp-uContact[i].xy; sh *= 1.-uContact[i].w*exp(-dot(q,q)*uContact[i].z*.45); }
  }
  vSh = sh;
  vFog = 1.-exp(-dist2*uFogD*uFogD);
  gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uSun, uSunCol, uSky, uGround, uFogC, uCam;
varying vec3 vCol; varying vec3 vW; varying float vV; varying vec3 vN; varying float vSh; varying float vFog;
void main(){
  vec3 V = normalize(uCam - vW);
  vec3 N = normalize(vN); if(dot(N,V) < 0.) N = -N;
  N = normalize(mix(N, vec3(0.,1.,0.), .4));
  float ao = mix(.32, 1., smoothstep(0.,.65,vV));
  float dif = max(dot(N,uSun),0.)*.75 + .25;
  float trans = pow(max(dot(-V,uSun),0.),3.)*vV;
  vec3 amb = mix(uGround, uSky, .55+.45*vV);
  vec3 c = vCol*(amb*ao + uSunCol*dif*vSh*ao) + vCol*uSunCol*trans*vSh*vec3(1.05,1.3,.45)*.55;
  gl_FragColor = vec4(mix(c, uFogC, vFog), 1.);
  ${NAN_GUARD}
}`,
  });

  const TILE = 15;
  const SPAN = 45;
  const tiles: { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; total: number; cx: number; cz: number }[] = [];
  let totalBlades = 0;
  for (let tx = -SPAN; tx < SPAN; tx += TILE)
    for (let tz = -SPAN; tz < SPAN; tz += TILE) {
      const I: number[] = [];
      const J: number[] = [];
      const cxm = tx + TILE / 2;
      const czm = tz + TILE / 2;
      const rc = Math.hypot(cxm, czm);
      if (rc > SPAN + 4) continue;
      // Slightly wider blades + cleaner spacing keeps the field visually just as dense with ~45% fewer vertices
      const step = rc < 16 ? 0.135 : rc < 31 ? 0.185 : 0.24;
      const wK = rc < 16 ? 1.15 : rc < 31 ? 1.48 : 1.95;
      for (let x = tx; x < tx + TILE; x += step)
        for (let z = tz; z < tz + TILE; z += step) {
          const px = x + R() * step;
          const pz = z + R() * step;
          const r = Math.hypot(px, pz);
          if (r > SPAN + 4) continue;
          const d = grassDensity(px, pz);
          const pm = pathMask(px, pz);
          const keep = (0.42 + 0.58 * d) * (1 - pm * 0.95) * (r > 30 ? 0.68 : 1);
          if (R() > keep) continue;
          const h = (0.14 + 0.2 * R()) * (1 - d) + (0.45 + 0.5 * R()) * d;
          I.push(px, pz, h * (r > 26 ? 1.15 : 1), R() * Math.PI * 2);
          J.push(R(), R() * Math.PI * 2, (0.028 + R() * 0.023 + d * 0.013) * wK, R());
        }
      const n = I.length / 4;
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(R() * (i + 1));
        for (let k = 0; k < 4; k++) {
          [I[i * 4 + k], I[j * 4 + k]] = [I[j * 4 + k], I[i * 4 + k]];
          [J[i * 4 + k], J[j * 4 + k]] = [J[j * 4 + k], J[i * 4 + k]];
        }
      }
      const src = rc < 22 ? bladeNear : bladeFar;
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = src.index;
      geo.setAttribute("position", src.attributes.position);
      geo.setAttribute("aI", new THREE.InstancedBufferAttribute(new Float32Array(I), 4));
      geo.setAttribute("aJ", new THREE.InstancedBufferAttribute(new Float32Array(J), 4));
      geo.instanceCount = n;
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(cxm, 0.5, czm), TILE * 0.8);
      const mesh = new THREE.Mesh(geo, grassMat);
      group.add(mesh);
      tiles.push({ mesh, geo, total: n, cx: cxm, cz: czm });
      totalBlades += n;
    }
  await onStep(0.75);

  /* ---------- wildflowers ---------- */
  {
    const head: number[] = [0, 0, 0];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const r = i % 2 ? 0.048 : 0.078;
      head.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    }
    const pos = [-0.004, 0, 0, 0.004, 0, 0, 0.004, 1, 0, -0.004, 1, 0, ...head.map((v, i) => (i % 3 === 1 ? 1.0 : v))];
    const flag = [0, 0, 0, 0, ...head.filter((_, i) => i % 3 === 0).map((_, i) => (i === 0 ? 2 : 1))];
    const idx = [0, 1, 2, 0, 2, 3];
    for (let i = 0; i < 8; i++) idx.push(4, 4 + 1 + i, 4 + 1 + ((i + 1) % 9 === 0 ? 1 : i + 1));
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aF", new THREE.Float32BufferAttribute(flag, 1));
    g.setIndex(idx);
    const I: number[] = [];
    const C: number[] = [];
    const palette = [[0.95, 0.92, 0.82], [1, 0.78, 0.12], [0.62, 0.36, 0.9], [0.95, 0.32, 0.25], [0.95, 0.6, 0.75]];
    for (let i = 0; i < 8000 && I.length < 2400 * 4; i++) {
      const x = (R() - 0.5) * 2 * 40;
      const z = (R() - 0.5) * 2 * 40;
      const r = Math.hypot(x, z);
      if (r > 40 || r < 4) continue;
      const d = grassDensity(x, z);
      const cluster = vnoise2(x * 0.22 + 40, z * 0.22);
      if (R() > d * 0.6 * cluster * 2) continue;
      const pc = Math.floor(vnoise2(x * 0.08 - 9, z * 0.08 + 3) * palette.length * 0.999);
      I.push(x, z, 0.28 + R() * 0.38 * (0.5 + d), R() * 6.28);
      C.push(...palette[pc], R());
    }
    g.setAttribute("aI", new THREE.InstancedBufferAttribute(new Float32Array(I), 4));
    g.setAttribute("aC", new THREE.InstancedBufferAttribute(new Float32Array(C), 4));
    g.instanceCount = I.length / 4;
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...WORLD, ...groundU },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `attribute vec4 aI, aC; attribute float aF; uniform sampler2D tTrample, tCanopy; uniform float uFogD;
varying vec3 vCol; varying float vF, vSh, vFog;
${WIND_GLSL}
void main(){
  vec4 tr = abs(aI.x) < ${(TR_HALF - 0.5).toFixed(1)} && abs(aI.y) < ${(TR_HALF - 0.5).toFixed(1)} ? textureLod(tTrample, aI.xy/${(2 * TR_HALF).toFixed(1)}+.5, 0.) : vec4(0.);
  float H = aI.z*(1.-clamp(tr.g*1.6,0.,.9))*(1.-clamp(tr.r,0.,1.)*.6);
  float g = gust(aI.xy);
  float y = position.y;
  vec2 bend = WIND*(sin(uTime*2.1+aC.w*6.)*.12 + g*.7 + .1);
  vec3 p = vec3(aI.x, 0., aI.y);
  float ca = cos(aI.w), sa = sin(aI.w);
  vec2 lx = vec2(position.x*ca - position.z*sa, position.x*sa + position.z*ca);
  p.xz += lx + bend*H*y*y;
  p.y = H*y*(1.-.3*length(bend)*y);
  vCol = aF > .5 ? (aF > 1.5 ? vec3(1.,.75,.1) : aC.rgb) : vec3(.05,.12,.02);
  vF = aF;
  vSh = (1.-textureLod(tCanopy, p.xz/${(2 * CANOPY_HALF).toFixed(1)}+.5, 0.).r*.72)*(1.-cloudShade(p.xz)*.5);
  float d = distance(p, cameraPosition); vFog = 1.-exp(-d*d*uFogD*uFogD);
  gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
}`,
      fragmentShader: /* glsl */ `uniform vec3 uSunCol, uSky, uFogC;
varying vec3 vCol; varying float vF, vSh, vFog;
void main(){
  vec3 c = vCol*(uSky*.8 + uSunCol*(.55+.3*vF)*vSh);
  gl_FragColor = vec4(mix(c, uFogC, vFog), 1.);
}`,
    });
    const flowers = new THREE.Mesh(g, mat);
    flowers.frustumCulled = false;
    group.add(flowers);
  }

  /* ---------- life: birds, butterflies, drifting leaves ---------- */
  {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0.35, -0.1, 0, -0.25, 0.1, 0, -0.25, 0, 0, 0.12, -0.75, 0.05, -0.1, 0, 0, -0.14, 0, 0, 0.12, 0.75, 0.05, -0.1, 0, 0, -0.14], 3));
    g.setAttribute("aW", new THREE.Float32BufferAttribute([0, 0, 0, 0, -1, 0, 0, 1, 0], 1));
    const B: number[] = [];
    for (let i = 0; i < 22; i++) B.push(R() * 6.28, 26 + R() * 26, 24 + R() * 16, (0.6 + R() * 0.5) * (i < 14 ? 1 : -1));
    g.setAttribute("aB", new THREE.InstancedBufferAttribute(new Float32Array(B), 4));
    g.instanceCount = 22;
    const birds = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uTime: WORLD.uTime, uScatter: WORLD.uScatter, uFogC: WORLD.uFogC },
        side: THREE.DoubleSide,
        vertexShader: /* glsl */ `attribute vec4 aB; attribute float aW; uniform float uTime, uScatter; varying float vD;
void main(){
  float t = uTime*aB.w*.12 + aB.x;
  vec3 c = vec3(cos(t)*aB.y, aB.z + sin(uTime*.3+aB.x*3.)*2.5, sin(t)*aB.y*.7 - 10.);
  float since = uTime - uScatter;
  if(since > 0. && since < 14.){ float k = since*(1.-since/28.); c += normalize(vec3(c.x, 0., c.z+10.))*k*7. + vec3(0., k*2.2, 0.); }
  vec3 fwd = normalize(vec3(-sin(t)*aB.y, 0., cos(t)*aB.y*.7)*sign(aB.w));
  vec3 rt = normalize(cross(vec3(0.,1.,0.), fwd));
  float flap = sin(uTime*(9.+aB.x)+aB.x*7.)*(.5+.5*smoothstep(-.2,.6,sin(uTime*.7+aB.x*5.)));
  float s = 1.4;
  vec3 p = c + rt*position.x*s + fwd*position.z*s + vec3(0., position.y*s + abs(aW)*flap*.55*s, 0.);
  vD = length(p - cameraPosition);
  gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
}`,
        fragmentShader: `uniform vec3 uFogC; varying float vD; void main(){ gl_FragColor = vec4(mix(vec3(.05,.05,.07), uFogC, clamp(vD/260.,0.,.6)), 1.); }`,
      }),
    );
    birds.frustumCulled = false;
    group.add(birds);

    const bg = new THREE.InstancedBufferGeometry();
    bg.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0.05, 1, 0, 0.09, 1, 0, -0.07, 0, 0, -0.05, -1, 0, 0.09, -1, 0, -0.07], 3));
    bg.setIndex([0, 1, 2, 0, 2, 3, 0, 5, 4, 0, 3, 5]);
    const H: number[] = [];
    const C: number[] = [];
    const cols = [[1, 0.55, 0.08], [0.96, 0.94, 0.86], [0.25, 0.5, 1], [1, 0.85, 0.2]];
    for (let i = 0; i < 36; i++) {
      let x = 0;
      let z = 0;
      for (let k = 0; k < 20; k++) {
        const a = R() * 6.28;
        const r = 5 + R() * 26;
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
        if (grassDensity(x, z) > 0.5) break;
      }
      H.push(x, z, R() * 6.28, 0.6 + R() * 0.8);
      C.push(...cols[i % cols.length], 0);
    }
    bg.setAttribute("aH", new THREE.InstancedBufferAttribute(new Float32Array(H), 4));
    bg.setAttribute("aC", new THREE.InstancedBufferAttribute(new Float32Array(C), 4));
    bg.instanceCount = 36;
    const flies = new THREE.Mesh(
      bg,
      new THREE.ShaderMaterial({
        uniforms: { ...WORLD },
        side: THREE.DoubleSide,
        vertexShader: /* glsl */ `attribute vec4 aH, aC; uniform float uTime; varying vec3 vCol;
void main(){
  float t = uTime*aH.w + aH.z;
  vec3 c = vec3(aH.x + sin(t*.7)*1.6 + sin(t*1.9)*.5, .45 + .35*sin(t*1.3) + .15*sin(t*4.1), aH.y + cos(t*.53)*1.6 + sin(t*2.3)*.4);
  vec3 vel = vec3(cos(t*.7)*1.12, 0., -sin(t*.53)*.85);
  vec3 fwd = normalize(vel + vec3(1e-4)); vec3 rt = normalize(cross(vec3(0.,1.,0.), fwd));
  float flap = sin(uTime*24. + aH.z*9.)*1.15;
  float side = position.x; float ca = cos(flap), sa = sin(flap);
  vec3 p = c + rt*side*ca*.07 + vec3(0., abs(side)*sa*.07, 0.) + fwd*position.z;
  vCol = aC.rgb;
  gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
}`,
        fragmentShader: `uniform vec3 uSunCol, uSky; varying vec3 vCol; void main(){ gl_FragColor = vec4(vCol*(uSky*.7+uSunCol*.55), 1.); }`,
      }),
    );
    flies.frustumCulled = false;
    group.add(flies);

    const lg = new THREE.InstancedBufferGeometry();
    lg.setAttribute("position", new THREE.Float32BufferAttribute([0, -0.05, 0, 0.035, 0, 0, 0, 0.05, 0, -0.035, 0, 0], 3));
    lg.setIndex([0, 1, 2, 0, 2, 3]);
    const LI: number[] = [];
    for (let i = 0; i < 240; i++) LI.push(-38 + R() * 26, (R() - 0.5) * 74, R(), 5 + R() * 6);
    lg.setAttribute("aL", new THREE.InstancedBufferAttribute(new Float32Array(LI), 4));
    lg.instanceCount = 240;
    const leaves = new THREE.Mesh(
      lg,
      new THREE.ShaderMaterial({
        uniforms: { ...WORLD },
        side: THREE.DoubleSide,
        vertexShader: /* glsl */ `attribute vec4 aL; uniform float uTime; varying vec3 vCol; varying float vA;
const vec2 WIND = vec2(.944,.33);
void main(){
  float P = 14.; float t = mod(uTime + aL.z*P, P);
  vec3 c = vec3(aL.x, aL.w, aL.y);
  c.xz += WIND*t*4.2 + vec2(sin(t*1.3+aL.z*20.), cos(t*1.1+aL.z*13.))*.8;
  c.y = max(aL.w - t*.55 + sin(t*2.+aL.z*9.)*.35, .02);
  float a = t*(3.+aL.z*4.) + aL.z*40.;
  vec3 ax = normalize(vec3(sin(aL.z*91.), .6, cos(aL.z*57.)));
  vec3 q = position*1.6; float ca = cos(a), sa = sin(a);
  q = q*ca + cross(ax,q)*sa + ax*dot(ax,q)*(1.-ca);
  vCol = mix(vec3(.25,.36,.05), vec3(.7,.48,.1), fract(aL.z*7.));
  vA = smoothstep(0.,.8,t)*smoothstep(P,P-1.5,t);
  gl_Position = projectionMatrix*viewMatrix*vec4(c + q*vA, 1.);
}`,
        fragmentShader: `uniform vec3 uSunCol, uSky; varying vec3 vCol; varying float vA; void main(){ if(vA<.02) discard; gl_FragColor = vec4(vCol*(uSky*.8+uSunCol*.5), 1.); }`,
      }),
    );
    leaves.frustumCulled = false;
    group.add(leaves);
  }

  /* ---------- image-based light from the place itself ---------- */
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMaterial(sky, 2.6)));
  const gnd = new THREE.Mesh(new THREE.CircleGeometry(80, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.1, 0.12, 0.05) }));
  gnd.position.y = -1.5;
  envScene.add(gnd);
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(envScene, 0.015, 0.1, 300).texture;
  pm.dispose();

  group.updateMatrixWorld(true);
  group.traverse((o) => (o.matrixAutoUpdate = false));
  await onStep(1);

  /** per-frame: grass LOD & visibility by distance, plus the shared clock */
  const update = (time: number, cam: THREE.Camera, density = 1, heroX = 0, heroZ = 0) => {
    WORLD.uTime.value = time;
    grassU.uCam.value.copy(cam.position);
    grassU.uHeroXZ.value.set(heroX, heroZ);
    grassU.uWidthK.value = 0.06 / Math.max(0.4, density);
    const far = 34 + 22 * density;
    grassU.uFar.value = far;
    const hideD = far + 12;
    for (const t of tiles) {
      const d = Math.hypot(t.cx - cam.position.x, t.cz - cam.position.z);
      t.mesh.visible = d < hideD;
      if (!t.mesh.visible) continue;
      const k = d < 12 ? 1 : Math.max(0.12, Math.pow(12 / d, 1.65));
      t.geo.instanceCount = Math.ceil(t.total * k * density);
    }
  };

  return { group, ground, groundU, trample, env, update, stones, totalBlades, treeCount: placed.length };
}

function pathGlsl() {
  const gx = (GATE.a.x + GATE.b.x) / 2;
  const gz = (GATE.a.z + GATE.b.z) / 2;
  const l = Math.hypot(gx, gz);
  return /* glsl */ `{ vec2 u = vec2(${(gx / l).toFixed(4)}, ${(gz / l).toFixed(4)}); float along = dot(p,u);
    float across = -p.x*u.y + p.y*u.x + sin(along*.12)*1.9;
    pathD = along > 4. ? smoothstep(1.6,.45,abs(across) + (nTex.g-.5)*.7)*smoothstep(4.,8.,along) : 0.; }`;
}

export const AMBIENT = { sky: SKY_AMB, ground: GROUND_AMB };
export { R as meadowRandom };
