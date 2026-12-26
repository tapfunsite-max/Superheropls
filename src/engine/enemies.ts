import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { AP, B, HIP, KNEE, ANKLE, L_UP, WRIST_S, buildSkeleton } from "./rig";
import type { V3 } from "./sdf";
import { NAN_GUARD, NOISE_GLSL, SUN_VIS, lodShadows } from "./hero";

/**
 * The Hollows: empty terracotta sentinels thrown on a wheel, one pot per limb.
 * Every pot is pre-broken into solid shards. The vertex shader either holds
 * the shards together, or throws them ballistically as a pure function of time,
 * which means a Hollow can shatter forwards and assemble backwards.
 * While intact, only the outer faces are drawn.
 */

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Pot { a: V3; b: V3; prof: [number, number][]; bone: string; n: number; seg?: number; sq?: number; rows?: number }

const X = (p: V3, m: number): V3 => [p[0] * m, p[1], p[2]];

function pots(): Pot[] {
  const list: Pot[] = [
    // torso urn, waist bowl, head jar with lid
    { a: [0, 1.09, -0.01], b: [0, 1.6, -0.01], bone: "chest", n: 13, seg: 26, sq: 0.82, prof: [[0, 0.02], [0.01, 0.115], [0.1, 0.135], [0.3, 0.19], [0.55, 0.238], [0.74, 0.225], [0.88, 0.15], [0.95, 0.105], [0.97, 0.12], [1, 0.125], [1.0, 0.09]] },
    { a: [0, 0.89, 0], b: [0, 1.12, 0], bone: "hips", n: 7, seg: 22, sq: 0.86, prof: [[0, 0.03], [0.04, 0.1], [0.3, 0.152], [0.7, 0.176], [0.92, 0.17], [1, 0.16], [1, 0.1]] },
    { a: [0, 1.61, 0.005], b: [0, 1.985, 0.005], bone: "head", n: 9, seg: 22, sq: 1.04, prof: [[0, 0.02], [0.01, 0.07], [0.12, 0.092], [0.4, 0.122], [0.62, 0.118], [0.74, 0.096], [0.78, 0.112], [0.83, 0.112], [0.9, 0.06], [0.93, 0.026], [0.97, 0.034], [1, 0.012]] },
  ];
  for (const m of [1, -1]) {
    const S = m > 0 ? "L" : "R";
    // amphora handles
    const loop: V3[] = [[0.085, 1.9, 0.005], [0.158, 1.905, 0], [0.186, 1.85, -0.006], [0.17, 1.785, -0.006], [0.108, 1.735, 0]];
    for (let i = 0; i < 4; i++)
      list.push({ a: X(loop[i], m), b: X(loop[i + 1], m), bone: "head", n: 1, seg: 8, rows: 3, prof: [[0, 0.012], [0.12, 0.0165], [0.88, 0.0165], [1, 0.012]] });
    list.push(
      { a: X(AP(-0.055, 0.02, 0), m), b: X(AP(0.09, 0.0, 0), m), bone: "arm" + S, n: 5, seg: 18, prof: [[0, 0.02], [0.08, 0.06], [0.4, 0.1], [0.8, 0.104], [0.95, 0.092], [1, 0.05]] },
      { a: X(AP(0.07, 0, 0), m), b: X(AP(L_UP - 0.012, 0, 0), m), bone: "armTw" + S, n: 4, seg: 14, prof: [[0, 0.03], [0.05, 0.052], [0.5, 0.062], [0.92, 0.047], [1, 0.03]] },
      { a: X(AP(L_UP - 0.03, 0, 0), m), b: X(AP(WRIST_S + 0.005, 0, 0), m), bone: "foreTw" + S, n: 6, seg: 16, prof: [[0, 0.03], [0.05, 0.062], [0.12, 0.066], [0.5, 0.075], [0.86, 0.088], [0.93, 0.1], [1, 0.098], [1, 0.05]] },
      { a: X(AP(WRIST_S - 0.01, 0, 0), m), b: X(AP(WRIST_S + 0.17, 0, 0), m), bone: "hand" + S, n: 4, seg: 14, prof: [[0, 0.03], [0.14, 0.066], [0.5, 0.084], [0.82, 0.07], [1, 0.02]] },
      { a: X([HIP[0] + 0.012, HIP[1] + 0.03, 0], m), b: X([KNEE[0], KNEE[1] + 0.03, KNEE[2]], m), bone: "thighTw" + S, n: 6, seg: 16, prof: [[0, 0.03], [0.04, 0.09], [0.3, 0.106], [0.7, 0.082], [0.95, 0.066], [1, 0.03]] },
      { a: X([KNEE[0], KNEE[1] + 0.05, KNEE[2]], m), b: X([ANKLE[0], ANKLE[1] + 0.0, ANKLE[2]], m), bone: "shin" + S, n: 6, seg: 16, prof: [[0, 0.03], [0.05, 0.068], [0.12, 0.076], [0.4, 0.084], [0.78, 0.062], [0.93, 0.088], [1, 0.09], [1, 0.05]] },
      { a: X([ANKLE[0], 0.0, 0.045], m), b: X([ANKLE[0], 0.12, 0.02], m), bone: "foot" + S, n: 3, seg: 14, sq: 1.55, prof: [[0, 0.02], [0.02, 0.088], [0.4, 0.09], [0.8, 0.066], [1, 0.02]] },
    );
  }
  return list;
}

function buildGeometry() {
  const R = rng(77);
  const pos: number[] = [];
  const nor: number[] = [];
  const cen: number[] = [];
  const rnd: number[] = [];
  const meta: number[] = []; // edge, inner, band coordinate
  const si: number[] = [];
  const sw: number[] = [];
  const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

  for (const p of pots()) {
    const seg = p.seg ?? 16;
    const A = v(...p.a);
    const axis = v(...p.b).sub(A);
    const len = axis.length();
    axis.normalize();
    const fz = v(0, 0, 1).addScaledVector(axis, -axis.z).normalize();
    const fx = v().crossVectors(axis, fz);
    // Resample the profile for even rows with faint throwing rings.
    const rows = p.rows ?? Math.max(7, Math.round(len / 0.036));
    const prof: [number, number][] = [];
    for (let i = 0; i <= rows; i++) {
      const t = i / rows;
      let j = 0;
      while (j < p.prof.length - 2 && p.prof[j + 1][0] < t) j++;
      const [t0, r0] = p.prof[j];
      const [t1, r1] = p.prof[j + 1];
      const u = t1 > t0 ? THREE.MathUtils.smoothstep((t - t0) / (t1 - t0), 0, 1) : 1;
      prof.push([t, r0 + (r1 - r0) * (0.5 * u + 0.5 * ((t - t0) / Math.max(t1 - t0, 1e-4)))]);
    }
    const thick = 0.016;
    const at = (i: number, j: number, inner: boolean) => {
      const [t, r0] = prof[i];
      const a = ((j % seg) / seg) * Math.PI * 2 + (i % 2) * 0.09;
      const r = Math.max(r0 - (inner ? thick : 0), 0.004);
      return v().copy(A).addScaledVector(axis, t * len).addScaledVector(fx, Math.sin(a) * r).addScaledVector(fz, Math.cos(a) * r * (p.sq ?? 1));
    };
    const norm = (i: number, j: number) => {
      const c = at(i, j, false);
      const du = at(i, j + 1, false).sub(at(i, (j + seg - 1) % seg, false));
      const dv = at(Math.min(i + 1, rows), j, false).sub(at(Math.max(i - 1, 0), j, false));
      const n = v().crossVectors(du, dv).normalize();
      const out = c.clone().sub(A);
      out.addScaledVector(axis, -out.dot(axis));
      if (n.dot(out) < 0) n.negate();
      return n;
    };
    // Shard seeds on the surface.
    const seeds: THREE.Vector3[] = [];
    for (let i = 0; i < p.n; i++) seeds.push(at(Math.floor(R() * (rows + 0.99)), Math.floor(R() * seg), false));
    const own = (c: THREE.Vector3) => {
      let b = 0;
      let d = 1e9;
      seeds.forEach((s, i) => {
        const q = s.distanceToSquared(c) * (0.8 + 0.5 * ((i * 0.618) % 1));
        if (q < d) {
          d = q;
          b = i;
        }
      });
      return b;
    };
    type Tri = { ij: [number, number][]; own: number };
    const tris: Tri[] = [];
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < seg; j++) {
        const q: [number, number][][] = (i + j) % 2
          ? [[[i, j], [i, j + 1], [i + 1, j]], [[i, j + 1], [i + 1, j + 1], [i + 1, j]]]
          : [[[i, j], [i, j + 1], [i + 1, j + 1]], [[i, j], [i + 1, j + 1], [i + 1, j]]];
        for (const ij of q) {
          const c = v();
          ij.forEach(([a, b]) => c.add(at(a, b, false)));
          tris.push({ ij, own: own(c.divideScalar(3)) });
        }
      }
    const cents = seeds.map(() => ({ c: v(), n: 0 }));
    tris.forEach((t) => {
      t.ij.forEach(([a, b]) => cents[t.own].c.add(at(a, b, false)));
      cents[t.own].n += 3;
    });
    cents.forEach((c) => c.n && c.c.divideScalar(c.n));
    const rs = seeds.map(() => [R(), R(), R(), R()]);
    const key = (a: [number, number], b: [number, number]) => {
      const x = a[0] * 100 + (a[1] % seg);
      const y = b[0] * 100 + (b[1] % seg);
      return x < y ? `${x}_${y}` : `${y}_${x}`;
    };
    const edge = new Map<string, Tri[]>();
    const vOwn = new Map<number, Set<number>>();
    tris.forEach((t) => {
      for (let e = 0; e < 3; e++) {
        const k = key(t.ij[e], t.ij[(e + 1) % 3]);
        edge.set(k, [...(edge.get(k) ?? []), t]);
        const vk = t.ij[e][0] * 100 + (t.ij[e][1] % seg);
        if (!vOwn.has(vk)) vOwn.set(vk, new Set());
        vOwn.get(vk)!.add(t.own);
      }
    });
    const bone = B[p.bone];
    const put = (q: THREE.Vector3, n: THREE.Vector3, o: number, e: number, inner: number, band: number) => {
      pos.push(q.x, q.y, q.z);
      nor.push(n.x, n.y, n.z);
      cen.push(cents[o].c.x, cents[o].c.y, cents[o].c.z);
      rnd.push(rs[o][0], rs[o][1], rs[o][2], rs[o][3]);
      meta.push(e, inner, band);
      si.push(bone, 0, 0, 0);
      sw.push(1, 0, 0, 0);
    };
    const tri = (ps: THREE.Vector3[], ns: THREE.Vector3[], o: number, es: number[], inner: number, bs: number[]) => {
      const fn = v().crossVectors(v().subVectors(ps[1], ps[0]), v().subVectors(ps[2], ps[0]));
      const order = fn.dot(ns[0]) + fn.dot(ns[1]) + fn.dot(ns[2]) >= 0 ? [0, 1, 2] : [0, 2, 1];
      order.forEach((k) => put(ps[k], ns[k], o, es[k], inner, bs[k]));
    };
    for (const t of tris) {
      const es = t.ij.map(([a, b]) => (vOwn.get(a * 100 + (b % seg))!.size > 1 ? 0 : 1));
      const bs = t.ij.map(([a]) => prof[a][0] * len);
      const ns = t.ij.map(([a, b]) => norm(a, b));
      tri(t.ij.map(([a, b]) => at(a, b, false)), ns, t.own, es, 0, bs);
      tri(t.ij.map(([a, b]) => at(a, b, true)), ns.map((n) => n.clone().negate()), t.own, [1, 1, 1], 1, bs);
      for (let e = 0; e < 3; e++) {
        const a = t.ij[e];
        const b = t.ij[(e + 1) % 3];
        if ((edge.get(key(a, b)) ?? []).every((q) => q.own === t.own)) continue;
        const [o0, o1, i0, i1] = [at(a[0], a[1], false), at(b[0], b[1], false), at(a[0], a[1], true), at(b[0], b[1], true)];
        const n = v().crossVectors(v().subVectors(o1, o0), v().subVectors(i0, o0)).normalize();
        const mid = o0.clone().add(o1).multiplyScalar(0.5).sub(cents[t.own].c);
        if (n.dot(mid) < 0) n.negate();
        tri([o0, o1, i1], [n, n, n], t.own, [1, 1, 1], 1, [0, 0, 0]);
        tri([o0, i1, i0], [n, n, n], t.own, [1, 1, 1], 1, [0, 0, 0]);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  const f = (n: string, a: number[], s: number) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, s));
  f("position", pos, 3);
  f("normal", nor, 3);
  f("aCenter", cen, 3);
  f("aRnd", rnd, 4);
  f("aMeta", meta, 3);
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
  f("skinWeight", sw, 4);
  return g;
}

const SHATTER_DECL = /* glsl */ `
attribute vec3 aCenter; attribute vec4 aRnd; attribute vec3 aMeta;
uniform float uShatter, uPow, uSink; uniform vec3 uHit, uDir;
mat3 rotAx(vec3 a, float g){ float s=sin(g), c=cos(g), o=1.-c;
  return mat3(o*a.x*a.x+c, o*a.x*a.y+a.z*s, o*a.x*a.z-a.y*s, o*a.x*a.y-a.z*s, o*a.y*a.y+c, o*a.y*a.z+a.x*s, o*a.x*a.z+a.y*s, o*a.y*a.z-a.x*s, o*a.z*a.z+c); }
`;
const SHATTER_BODY = (normal: boolean) => /* glsl */ `
${normal ? "vec3 shN = objectNormal;" : ""}
if(uShatter > 0.){
  vec3 c = (boneMatX * bindMatrix * vec4(aCenter,1.)).xyz;
  vec3 rel = transformed - c;
  vec3 away = c - uHit; float L = length(away); away /= max(L,.05);
  float tt = max(uShatter - L*.03, 0.);
  vec3 vel = (away*(.7+2.4*aRnd.x) + uDir*(.8+3.4*aRnd.y)*exp(-L*.5) + vec3((aRnd.z-.5)*1.5, .5+2.2*aRnd.w, (aRnd.x-.5)*1.5))*uPow;
  float G = 9.8; float y0 = max(c.y-.035,0.);
  float tl = (vel.y+sqrt(max(vel.y*vel.y+2.*G*y0,0.)))/G;
  float ta = min(tt,tl), t2 = max(tt-tl,0.);
  vec3 q; q.xz = c.xz + vel.xz*(ta+(1.-exp(-4.*t2))*.1);
  float vb = .26*abs(vel.y-G*tl);
  q.y = t2>0. ? .035+max(0.,vb*t2-.5*G*t2*t2) : c.y+vel.y*tt-.5*G*tt*tt;
  float ang = (aRnd.z-.5)*24.*(ta+(1.-exp(-5.*t2))*.09);
  mat3 m = rotAx(normalize(aRnd.xyz-.5+vec3(.011)), ang);
  transformed = q + m*rel; transformed.y -= uSink;
  ${normal ? "shN = m*objectNormal;" : ""}
}
${normal ? "vNormal = normalize(normalMatrix*shN);" : ""}
`;

export interface HollowUniforms {
  uShatter: { value: number };
  uPow: { value: number };
  uSink: { value: number };
  uHit: { value: THREE.Vector3 };
  uDir: { value: THREE.Vector3 };
  uDamage: { value: number };
  uEye: { value: number };
  uSeed: { value: number };
  uPulse: { value: number };
  uWarn: { value: number };
  uBurn: { value: number };
}

export interface Hollow {
  mesh: THREE.SkinnedMesh;
  bones: THREE.Bone[];
  u: HollowUniforms;
  setShattered(on: boolean): void;
}

/** Index the shards (outer faces first) and append a light shadow copy. */
async function optimise(src: THREE.BufferGeometry) {
  const meta = src.getAttribute("aMeta");
  const count = meta.count;
  const order: number[] = [];
  for (const inner of [0, 1]) for (let i = 0; i < count; i += 3) if (meta.getY(i) === inner) order.push(i, i + 1, i + 2);
  let outer = 0;
  for (let i = 0; i < count; i++) if (meta.getY(i) === 0) outer++;
  const sorted = new THREE.BufferGeometry();
  for (const [name, at] of Object.entries(src.attributes)) {
    const a = at as THREE.BufferAttribute;
    const out = new (a.array.constructor as Float32ArrayConstructor)(a.array.length);
    order.forEach((v, i) => {
      for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.array[v * a.itemSize + k];
    });
    sorted.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
  }
  const g = mergeVertices(sorted, 1e-5);
  await MeshoptSimplifier.ready;
  const idx = new Uint32Array(g.index!.array);
  const [proxy] = MeshoptSimplifier.simplify(idx.slice(0, outer), new Float32Array(g.getAttribute("position").array), 3, 0, 0.012);
  const all = new Uint32Array(idx.length + proxy.length);
  all.set(idx);
  all.set(proxy, idx.length);
  g.setIndex(new THREE.BufferAttribute(all, 1));
  return { g, outer, whole: idx.length, proxy: [idx.length, proxy.length] as [number, number] };
}

export async function buildHollows(count: number): Promise<Hollow[]> {
  const base = await optimise(buildGeometry());
  return Array.from({ length: count }, (_, i) => {
    const u: HollowUniforms = {
      uShatter: { value: 0 }, uPow: { value: 1 }, uSink: { value: 0 }, uHit: { value: new THREE.Vector3() },
      uDir: { value: new THREE.Vector3() }, uDamage: { value: 0 }, uEye: { value: 1 }, uSeed: { value: i * 7.3 },
      uPulse: { value: 0 }, uWarn: { value: 0 }, uBurn: { value: 0 },
    };
    // Same vertex buffers for everyone; only the draw range differs.
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(base.g.index);
    for (const [name, at] of Object.entries(base.g.attributes)) geometry.setAttribute(name, at as THREE.BufferAttribute);
    geometry.userData = { view: [0, base.outer], proxy: base.proxy, full: false };
    geometry.setDrawRange(0, base.outer);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62 });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u, { uSunVis: SUN_VIS });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>\n${SHATTER_DECL}\nvarying vec3 vB; varying vec3 vMeta;`)
        .replace("#include <skinning_vertex>", `#include <skinning_vertex>\nvB = position; vMeta = aMeta;\n${SHATTER_BODY(true)}`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", /* glsl */ `#include <common>
varying vec3 vB; varying vec3 vMeta; uniform float uDamage, uEye, uSeed, uShatter, uPulse, uWarn, uSunVis, uBurn; ${NOISE_GLSL} float eGlow;`)
        .replace("#include <aomap_fragment>", "reflectedLight.directDiffuse *= uSunVis; reflectedLight.directSpecular *= uSunVis;\n#include <aomap_fragment>")
        .replace("#include <color_fragment>", /* glsl */ `#include <color_fragment>
{
  vec3 p = vB + uSeed; float n = vnoise(p*9.), n2 = vnoise(p*38.), n3 = vnoise(p*150.);
  vec3 clay = mix(vec3(.030,.024,.024), vec3(.095,.074,.066), n*.65+n3*.35);
  clay = mix(clay, vec3(.215,.165,.135), smoothstep(.56,.84,n2*.5+n*.55)*.6);
  clay *= mix(vec3(.72,.80,.98), vec3(1.75,1.28,.98), h11(uSeed+2.));
  float ring = sin(vMeta.z*430.+n*3.); clay *= 1.+ring*.07;
  float band = smoothstep(.004,.002,abs(vMeta.z-.058)-.006)+smoothstep(.004,.002,abs(vMeta.z-.082)-.0025);
  clay = mix(clay, vec3(.36,.30,.235)*(.7+.5*n3), clamp(band,0.,1.)*.72*smoothstep(.2,.5,n2+.25));
  clay = mix(clay, vec3(.36,.115,.055)*(.75+.5*n3), vMeta.y);
  float hair = 1.-smoothstep(.0,.16+.16*uDamage,vMeta.x); hair *= 1.-vMeta.y;
  clay = mix(clay, clay*.25, hair*clamp(uDamage*2.,0.,1.));
  float burnF = clamp(uBurn,0.,1.)*(.5+.5*vnoise(vec3(p.x*7.,p.y*7.+uSeed,p.z*7.)));
  clay = mix(clay, vec3(.045,.02,.014)*(.7+.7*burnF), burnF*.55);
  vec2 e = vec2(abs(vB.x)-.047, vB.y-1.782-.22*(abs(vB.x)-.047));
  float eye = smoothstep(.0045,.0,length(vec2(max(abs(e.x)-.021,0.), e.y))-.0085)*step(.03,vB.z)*step(1.6,vB.y)*(1.-vMeta.y);
  clay *= 1.-eye;
  float intact = uShatter>0.?0.:1.;
  eGlow = eye*(5.*uEye+uWarn*9.) + burnF*(.18+.36*vnoise(vec3(p.x*3.4,p.y*3.4+uSeed,p.z*3.4+4.))) + vMeta.y*step(1.6,vB.y)*.5*uEye + hair*uDamage*(1.7+1.2*n3)*(1.+1.3*uPulse)*intact + hair*uWarn*2.2*intact;
  diffuseColor.rgb = clay;
}`)
        .replace("#include <emissivemap_fragment>", /* glsl */ `float rimF = 1.-clamp(dot(normal, normalize(vViewPosition)),0.,1.); rimF *= rimF*rimF;
totalEmissiveRadiance = mix(mix(vec3(1.,.30,.055), vec3(1.,.06,.02), uWarn), vec3(1.,.46,.11), clamp(uBurn,0.,1.))*eGlow + vec3(.30,.10,.09)*rimF + vec3(1.,.46,.18)*uPulse*uPulse*(.13+rimF*.55) + vec3(.9,.06,.02)*uWarn*(.05+rimF*1.8);`)
        .replace("#include <opaque_fragment>", `#include <opaque_fragment>\n${NAN_GUARD}`);
    };
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>\n${SHATTER_DECL}`)
        .replace("#include <skinning_vertex>", `#include <skinning_vertex>\n${SHATTER_BODY(false)}`);
    };
    const { bones, skeleton } = buildSkeleton();
    const mesh = new THREE.SkinnedMesh(geometry, mat);
    mesh.add(bones[0]);
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.customDepthMaterial = depth;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    lodShadows(mesh);
    const setShattered = (on: boolean) => {
      if (geometry.userData.full === on) return;
      geometry.userData.full = on;
      geometry.userData.view = [0, on ? base.whole : base.outer];
      geometry.setDrawRange(0, on ? base.whole : base.outer);
    };
    return { mesh, bones, u, setShattered };
  });
}
