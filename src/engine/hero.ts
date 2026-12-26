import * as THREE from "three";
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { cullTriangles, mirrorMesh, polygonize, clamp, type RawMesh, type Sdf } from "./sdf";
import { MAT, PIECES, skin, type Piece } from "./anatomy";
import { AD, ANKLE, AP, HIP, SHOULDER, bodyWeights, buildSkeleton } from "./rig";

/* ------------------------------------------------------------------ */
/*  Geometry                                                           */
/* ------------------------------------------------------------------ */

const LIMB = { core: 0, armL: 1, armR: 2, legL: 3, legR: 4 };

/** Which limb a point belongs to, and how far along it (0 core → 1 tip). */
function flow(x: number, y: number): [number, number] {
  const ax = Math.abs(x);
  const s = (ax - SHOULDER[0]) * AD[0] + (y - SHOULDER[1]) * AD[1];
  if (ax > 0.17 && s > -0.02 && y > 0.98 && ax - 0.17 > (1.36 - y) * 0.9 - 0.2 * (1.55 - y))
    return [x > 0 ? LIMB.armL : LIMB.armR, clamp(s / 0.72, 0, 1)];
  if (y < 1.03) return [x > 0 ? LIMB.legL : LIMB.legR, clamp((1.03 - y) / 1.0, 0, 1)];
  return [LIMB.core, 0];
}

/** Outward direction from the limb axis: the way a plate lifts when the armour opens. */
function outward(p: Piece, x: number, y: number, z: number): [number, number, number] {
  if (p.mat === MAT.suit || p.mat === MAT.cloth || p.mat === MAT.core || p.name === "buckle") return [0, 0, 0];
  const ax = Math.abs(x);
  const m = x < 0 ? -1 : 1;
  let d: [number, number, number];
  let g = 1;
  if (y > 1.66 && ax < 0.14) {
    d = [x, y - 1.79, z];
    g = 0.34;
  } else if (flow(x, y)[0] === LIMB.armL || flow(x, y)[0] === LIMB.armR) {
    const s = (ax - SHOULDER[0]) * AD[0] + (y - SHOULDER[1]) * AD[1];
    d = [(ax - SHOULDER[0] - s * AD[0]) * m, y - SHOULDER[1] - s * AD[1], z - SHOULDER[2]];
    if (s > 0.57) g = 0.4;
  } else if (y < 0.93) {
    const t = clamp((HIP[1] - y) / (HIP[1] - ANKLE[1]), 0, 1);
    d = [(ax - HIP[0] - (ANKLE[0] - HIP[0]) * t) * m, y < 0.1 ? 0.02 : 0, z];
    if (y < 0.12) g = 0.5;
  } else d = [x * 0.7, 0, z];
  const l = Math.hypot(...d) || 1;
  return [(d[0] / l) * g, (d[1] / l) * g, (d[2] / l) * g];
}

export async function buildHeroGeometry(onStep: (f: number) => Promise<void>) {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const info: number[] = [];
  const plate: number[] = [];
  const flowA: number[] = [];
  const outA: number[] = [];
  const si: number[] = [];
  const sw: number[] = [];

  // Cached, locally culled suit field for occlusion queries.
  const cache = new Map<number, Sdf>();
  const skinAt = (x: number, y: number, z: number) => {
    const c = 0.05;
    const i = Math.floor(x / c);
    const j = Math.floor(y / c);
    const k = Math.floor(z / c);
    const key = (i + 64) * 16384 + (j + 8) * 128 + (k + 32);
    let f = cache.get(key);
    if (!f) {
      f = skin.cull((i + 0.5) * c, (j + 0.5) * c, (k + 0.5) * c, c * 1.9);
      cache.set(key, f);
    }
    return f(x, y, z);
  };
  const solids = PIECES.filter((p) => p.mat !== MAT.suit && p.mat !== MAT.eye);
  const occluder = (x: number, y: number, z: number, self: Piece, reach: number) => {
    let d = skinAt(x, y, z);
    for (const p of solids) {
      if (p === self && p.mat !== MAT.cloth) continue;
      const px = p.side === "both" ? Math.abs(x) : x;
      if (px < p.lo[0] - reach || px > p.hi[0] + reach || y < p.lo[1] - reach || y > p.hi[1] + reach || z < p.lo[2] - reach || z > p.hi[2] + reach) continue;
      const mx = p.side === "R" ? -x : px;
      d = Math.min(d, p.field.full(mx, y, z));
    }
    return d;
  };
  const ringFor = (p: Piece, x: number, y: number, z: number) => {
    if (p.name === "gauntlet") return (Math.abs(x) - SHOULDER[0]) * AD[0] + (y - SHOULDER[1]) * AD[1];
    if (p.name === "teabowl" || p.name === "capA" || p.name === "capB") {
      const c = AP(0.035, 0.006, 0);
      const t = (Math.abs(x) - c[0]) * 0.52 + (y - c[1]) * 0.85;
      return Math.hypot(Math.abs(x) - c[0] - 0.52 * t, y - c[1] - 0.85 * t, z - c[2]) + 0.0001;
    }
    return 0;
  };

  // Skin under a plate is only removed where the plate rides rigidly with it, never around a joint.
  const covers = PIECES.filter((p) => p.hide && p.mat === MAT.glaze && p.name !== "knee" && p.name !== "hip" && !p.name.startsWith("ab"));
  const nearJoint = (x: number, y: number) => {
    const s = (Math.abs(x) - SHOULDER[0]) * AD[0] + (y - SHOULDER[1]) * AD[1];
    return Math.abs(x) > 0.24 ? s < 0.37 && s > 0.23 : y > 0.42 && y < 0.64;
  };

  const append = (p: Piece, m: RawMesh, S: "L" | "R", ao: Float32Array, edge: Float32Array, ring: Float32Array) => {
    const w = p.weights(S);
    const base = pos.length / 3;
    const n = m.pos.length / 3;
    const cx = S === "R" ? -p.center[0] : p.center[0];
    const seed = p.side === "both" && S === "R" ? p.seed + 50 : p.seed;
    for (let i = 0; i < n; i++) {
      const x = m.pos[i * 3];
      const y = m.pos[i * 3 + 1];
      const z = m.pos[i * 3 + 2];
      pos.push(x, y, z);
      nor.push(m.nor[i * 3], m.nor[i * 3 + 1], m.nor[i * 3 + 2]);
      info.push(p.mat, seed, ao[i], edge[i]);
      plate.push(cx, p.center[1], p.center[2], p.rad);
      const [limb, dist] = flow(x, y);
      flowA.push(ring[i], limb, dist);
      outA.push(...outward(p, x, y, z));
      const list = w(x, y, z).slice().sort((a, b) => b[1] - a[1]).slice(0, 4);
      const tot = list.reduce((s, q) => s + q[1], 0) || 1;
      for (let q = 0; q < 4; q++) {
        si.push(list[q] ? list[q][0] : 0);
        sw.push(list[q] ? list[q][1] / tot : 0);
      }
    }
    for (const v of m.idx) idx.push(v + base);
  };

  for (let pi = 0; pi < PIECES.length; pi++) {
    const p = PIECES[pi];
    let m = polygonize(p.field, p.lo, p.hi, p.h);
    if (p.hide) m = cullTriangles(m, (x, y, z) => skinAt(x, y, z) + 0.0035);
    if (p.name === "body") {
      const under: Sdf = (x, y, z) => {
        let d = 1;
        for (const c of covers) {
          const px = c.side === "both" ? Math.abs(x) : x;
          if (px < c.lo[0] || px > c.hi[0] || y < c.lo[1] || y > c.hi[1] || z < c.lo[2] || z > c.hi[2]) continue;
          d = Math.min(d, c.field.full(px, y, z));
        }
        return nearJoint(x, y) ? 1 : d + 0.0065;
      };
      // Skin that never shows becomes the molten core seen when the plates lift.
      const core = cullTriangles(m, under, true);
      for (let i = 0; i < core.pos.length; i++) core.pos[i] -= core.nor[i] * 0.004;
      const cn = core.pos.length / 3;
      append({ ...p, mat: MAT.core, name: "core" }, core, "L", new Float32Array(cn).fill(1), new Float32Array(cn).fill(1), new Float32Array(cn));
      m = cullTriangles(m, under);
    }
    const n = m.pos.length / 3;
    const ao = new Float32Array(n);
    const edge = new Float32Array(n);
    const ring = new Float32Array(n);
    const hs = [0.01, 0.026, 0.055, 0.1];
    const ws = [0.3, 0.3, 0.25, 0.2];
    for (let i = 0; i < n; i++) {
      const x = m.pos[i * 3];
      const y = m.pos[i * 3 + 1];
      const z = m.pos[i * 3 + 2];
      let o = 0;
      for (let q = 0; q < 4; q++) {
        const h = hs[q];
        const d = occluder(x + m.nor[i * 3] * h, y + m.nor[i * 3 + 1] * h, z + m.nor[i * 3 + 2] * h, p, 0.02);
        o += ws[q] * clamp((h - Math.max(d, 0)) / h, 0, 1);
      }
      ao[i] = clamp(1.06 - o, 0.05, 1);
      edge[i] = p.region ? clamp(-p.region(x, y, z) / 0.03, 0, 1) : 1;
      ring[i] = ringFor(p, x, y, z);
    }
    if (p.side !== "R") append(p, m, "L", ao, edge, ring);
    if (p.side === "both" || p.side === "R") append(p, mirrorMesh(m), "R", ao, edge, ring);
    if (pi % 3 === 0) await onStep((pi + 1) / PIECES.length);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("aInfo", new THREE.Float32BufferAttribute(info, 4));
  g.setAttribute("aPlate", new THREE.Float32BufferAttribute(plate, 4));
  g.setAttribute("aFlow", new THREE.Float32BufferAttribute(flowA, 3));
  g.setAttribute("aOut", new THREE.Float32BufferAttribute(outA, 3));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
  // Surface nets emit far more triangles than the shape needs. Collapse them within
  // 0.7 mm for the view, and much further for the copy only shadows and reflections see.
  await MeshoptSimplifier.ready;
  const n = pos.length / 3;
  const P = new Float32Array(pos);
  const attr = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) attr.set([nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2], info[i * 4 + 2], info[i * 4 + 3], sw[i * 4]], i * 6);
  const src = new Uint32Array(idx);
  const [full] = MeshoptSimplifier.simplifyWithAttributes(src, P, 3, attr, 6, [0.35, 0.35, 0.35, 0.12, 0.12, 0.3], null, 0, 0.0005);
  const [proxy] = MeshoptSimplifier.simplify(full, P, 3, 0, 0.006);
  const all = new Uint32Array(full.length + proxy.length);
  all.set(full);
  all.set(proxy, full.length);
  g.setIndex(new THREE.BufferAttribute(all, 1));
  g.userData = { view: [0, full.length], proxy: [full.length, proxy.length], source: src.length };
  g.setDrawRange(0, full.length);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.4);
  return g;
}

/* ------------------------------------------------------------------ */
/*  Material                                                           */
/* ------------------------------------------------------------------ */

/** One bad pixel would be smeared across the frame by bloom, so none may leave a material. */
/** Sun visibility on the fighters (cloud shade), shared by every character material. */
export const SUN_VIS = { value: 1 };

export const NAN_GUARD = "if(any(isnan(gl_FragColor))||any(isinf(gl_FragColor))) gl_FragColor = vec4(0.,0.,0.,1.);";

export const NOISE_GLSL = /* glsl */ `
float h31(vec3 p){ p = fract(p*.3183099+.1); p *= 17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float h11(float n){ n = fract(n*.1031); n *= n+33.33; n *= n+n; return fract(n); }
float vnoise(vec3 x){
  vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);
}
`;

export interface HeroUniforms {
  uTime: { value: number };
  uCharge: { value: number };
  uLimb: { value: number[] };
  uWave: { value: number[] };
  uView: { value: number };
  uEye: { value: number };
  uOpen: { value: number };
  uFlash: { value: number };
  uRim: { value: THREE.Color };
  /** 0..1 while Fiery Rage burns */
  uRage: { value: number };
  /** 1 while the camera sits inside the mask */
  uFP: { value: number };
}

export function createHeroMaterial() {
  const uniforms: HeroUniforms = {
    uTime: { value: 0 },
    uCharge: { value: 0.25 },
    uLimb: { value: [0, 0, 0, 0, 0] },
    uWave: { value: [2, 2, 2, 2, 2] },
    uView: { value: 0 },
    uEye: { value: 1 },
    uOpen: { value: 0 },
    uFlash: { value: 0 },
    uRim: { value: new THREE.Color(0.34, 0.6, 0.95) },
    uRage: { value: 0 },
    uFP: { value: 0 },
  };
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.4,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.07,
    ior: 1.52,
  });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, { uSunVis: SUN_VIS });
    s.vertexShader = s.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
attribute vec4 aInfo; attribute vec4 aPlate; attribute vec3 aFlow; attribute vec3 aOut; uniform float uOpen, uTime;
varying vec3 vBind; varying vec3 vBindN; varying vec4 vInfo; varying vec4 vPlate; varying vec3 vFlow; varying vec3 vRigC;
vec3 boneHue(float i){ return .5+.5*cos(6.2831*(i*.381966+vec3(0.,.33,.67))); }`,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
float lift = uOpen*(.62+.55*fract(aInfo.y*.618));
transformed += aOut*lift*(.036+.0045*sin(uTime*8.+aInfo.y*2.1));
vBind = position; vBindN = normal; vInfo = aInfo; vPlate = aPlate; vFlow = aFlow;
vRigC = boneHue(skinIndex.x)*skinWeight.x + boneHue(skinIndex.y)*skinWeight.y + boneHue(skinIndex.z)*skinWeight.z + boneHue(skinIndex.w)*skinWeight.w;`,
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
varying vec3 vBind; varying vec3 vBindN; varying vec4 vInfo; varying vec4 vPlate; varying vec3 vFlow; varying vec3 vRigC;
uniform float uTime, uCharge, uView, uEye, uOpen, uFlash, uSunVis, uRage, uFP; uniform vec3 uRim; uniform float uLimb[5]; uniform float uWave[5];
${NOISE_GLSL}
vec3 rdir(float s){ float z = h11(s)*1.5-.75; float a = h11(s+7.7)*6.2832; float r = sqrt(1.-z*z); return vec3(r*cos(a), r*sin(a), z*.7); }
float cut(vec3 q, vec3 bn, float s, float R, out float side){
  vec3 n = normalize(rdir(s)); float g = max(length(n - bn*dot(n,bn)), .28);
  side = dot(q,n) + (h11(s+3.1)-.5)*R*.75;
  return abs(side)/g;
}
// Broken-pottery seams: each fracture stops where it meets an older one.
float seam(vec3 p, vec3 bn, vec4 plate, float seed){
  vec3 q = p - plate.xyz; float R = plate.w;
  float n1 = vnoise(p*46.+seed), n2 = vnoise(p*46.+seed+13.), n3 = vnoise(p*140.+seed+5.);
  q += (vec3(n1, n2, n1*.5+n2*.5) - .5)*.013 + (n3 - .5)*.0035;
  float a,b,c,e; float d = cut(q,bn,seed*3.17+1.,R,a);
  float d2 = cut(q,bn,seed*3.17+14.,R,b); if(a>0.) d = min(d,d2);
  float d3 = cut(q,bn,seed*3.17+29.,R,c); if(a<0.) d = min(d,d3);
  float d4 = cut(q,bn,seed*3.17+41.,R,e); if(a>0. && b<0.) d = min(d,d4);
  return d;
}
float crackle(vec3 x){
  vec3 i=floor(x), f=fract(x); float a=9., b=9.;
  for(int z=-1;z<=1;z++) for(int y=-1;y<=1;y++) for(int k=-1;k<=1;k++){
    vec3 o=vec3(float(k),float(y),float(z)); vec3 c=i+o;
    vec3 r=o+vec3(h31(c),h31(c+17.3),h31(c+41.7))-f; float d=dot(r,r);
    if(d<a){ b=a; a=d; } else if(d<b) b=d;
  }
  return sqrt(b)-sqrt(a);
}
vec3 bumpN(vec3 sp, vec3 N, float h, float ff){
  vec3 sx=dFdx(sp), sy=dFdy(sp); vec3 r1=cross(sy,N), r2=cross(N,sx);
  float det=dot(sx,r1)*ff; vec3 g=sign(det)*(dFdx(h)*r1+dFdy(h)*r2);
  vec3 r=abs(det)*N-g; return dot(r,r)>0. ? normalize(r) : N;
}
float hGlaze, hGold, hAo, hBump, hCoat; vec3 hEmit; float hCrack;`,
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
{
  if(uFP>.5 && vBind.y>1.575 && vBind.z>-0.12) discard;
  int m = int(vInfo.x+.5); vec3 p = vBind; vec3 bn = normalize(vBindN);
  float heat = uRage; float flick = .7+.3*vnoise(vec3(p.x*7.,p.y*7.-uTime*5.4,p.z*7.));
  hAo = vInfo.z; hGlaze = 0.; hGold = 0.; hBump = 0.; hCoat = 0.; hEmit = vec3(0.); hCrack = 0.;
  int li = int(vFlow.y+.5); float energy = uCharge, wave = 2.;
  for(int i=0;i<5;i++) if(i==li){ energy += uLimb[i]; wave = uWave[i]; }
  float fq = (vFlow.z-wave)*7.; float front = exp(-fq*fq);
  vec3 goldE = vec3(1.,.55,.14);
  float px = length(fwidth(p));
  vec3 col = vec3(.02);
  if(m==1){
    hGlaze = 1.; hCoat = 1.;
    float n = vnoise(p*22.), n2 = vnoise(p*7.+3.);
    float pool = clamp((1.-hAo)*1.1 + (n-.5)*.35 + (n2-.5)*.4, 0., 1.);
    col = mix(vec3(.30,.56,.435), vec3(.06,.235,.175), pool);
    col = mix(col, mix(vec3(.11,.05,.035), vec3(.36,.12,.04), pool*flick), heat);
    float rim = 1.-smoothstep(.02,.26,vInfo.w+(n-.5)*.12);
    col = mix(col, vec3(.70,.71,.57), rim*.75);
    // iron speckle under the glaze
    float sp = vnoise(p*420.); col = mix(col, vec3(.16,.13,.07), smoothstep(.93,.99,sp)*.35*smoothstep(.004,.0008,px));
    if(vFlow.x>0.){ float r = vFlow.x; float w=sin(r*560.+2.*vnoise(p*30.))*smoothstep(.0042,.0014,px); hBump += w*.00022; col *= 1.+w*.045; }
    float lodc = smoothstep(.0022,.0007,px);
    if(lodc>.02){ float c = crackle(p*58.); col = mix(col, col*vec3(.45,.40,.32), smoothstep(.06,.0,c)*.55*lodc); }
    float sd = seam(p, bn, vPlate, vInfo.y);
    float wd = .0026 + .0018*vnoise(p*60.+2.);
    if(int(vInfo.y+.5)==3 && p.z>.05){
      vec2 e = vec2(p.x, p.y-1.428); float r=length(e), a=atan(e.y,e.x);
      float ringd = abs(r-.043-.0016*sin(a*2.+.6))-.0062*(.62+.38*sin(a*.5+1.9));
      float gap = smoothstep(.13,.19,abs(a-.95)); ringd = mix(.02, ringd, gap);
      float slash = abs(dot(e,vec2(.82,-.572))+.0035*sin(r*150.))+smoothstep(.062,.075,r)*.02;
      sd = mix(min(slash,.02), sd, smoothstep(.056,.066,r));
      sd = min(sd, max(ringd+wd,0.)); col *= mix(.55,1.,smoothstep(.052,.064,r));
    }
    if(vInfo.w<.98 && (int(vInfo.y+.5)==6 || int(vInfo.y+.5)==2)) sd = min(sd, vInfo.w*.03-.0002);
    float aa = max(px*.8,.0002);
    float g = 1.-smoothstep(wd-aa, wd+aa, sd);
    hGold = g; hCrack = g;
    hBump += .0011*smoothstep(wd*1.25,0.,sd);
    col = mix(col, col*.42, (1.-g)*smoothstep(wd*3.2,wd,sd)*.8);
    float shimmer = .65+.35*vnoise(p*60.+vec3(0.,-uTime*2.2,uTime*.7));
    hEmit += goldE*g*(energy*shimmer*2.1 + front*energy*4.5);
    col = mix(col, vec3(.30,.10,.04)*(.55+.7*flick), heat*.85);
    hEmit += mix(vec3(1.,.42,.09), vec3(1.,.86,.45), flick)*g*heat*(.5+.9*flick);
    hEmit += goldE*exp(-sd*120.)*max(energy-.45,0.)*.14;
    hEmit += goldE*uOpen*(1.-smoothstep(.0,.42,vInfo.w))*(.75+.5*shimmer);
  } else if(m==0){
    float fur = vnoise(vec3(p.x*190.,p.y*13.,p.z*190.));
    col = mix(vec3(.012,.0095,.0095), vec3(.052,.026,.016), smoothstep(.45,.95,fur)*.75);
    col = mix(col, vec3(.055,.022,.018)*(.55+1.1*flick), heat);
    float ax = abs(p.x), y = p.y;
    float edge = -1.; float line = 1.;
    if(y>.98 && y<1.5 && ax<.24 && (y>1.33 || ax<.2)){
      float b = ax - (.076 + .036*smoothstep(1.15,1.36,y) + .05*smoothstep(1.12,1.0,y) - .012*sin((y-1.05)*13.)) - .2*max(0.,-p.z-.02);
      edge = b; line = abs(b);
    }
    float aa = max(px*.8,.0003);
    float ox = smoothstep(-aa,aa,edge);
    col = mix(col, vec3(.115,.0085,.013)*(.7+.6*fur), ox);
    float pipe = 1.-smoothstep(.0012-aa*.5,.0012+aa,line);
    hGold = pipe*(1.-heat); hEmit += mix(goldE, vec3(1.,.5,.12), heat)*pipe*(energy*.8+heat*1.05);
    hEmit += vec3(1.,.34,.06)*heat*flick*.07;
    float kn = smoothstep(.0011,.0003,px);
    vec3 k = p*vec3(1650.,1420.,1650.);
    hBump += .00009*kn*(sin(k.x+k.z)*sin(k.y))*(1.-pipe);
    col *= 1. + .35*kn*sin(k.x+k.z)*sin(k.y);
  } else if(m==2){
    float w = vnoise(vec3(p.x*300.,p.y*300.,p.z*300.));
    col = vec3(.155,.0095,.016)*(.65+.6*w);
    col = mix(col, vec3(.34,.075,.014)*(.6+.8*w), heat);
    hEmit += vec3(1.,.3,.05)*heat*(.08+.2*w);
    hBump += w*.00016;
  } else if(m==3){ hGold = 1.-heat; hEmit += mix(goldE, vec3(1.,.52,.14), heat)*(energy*.3+heat*1.5); }
  else if(m==5){ float fl = vnoise(p*17.+vec3(0.,-uTime*3.1,uTime)); float f2 = vnoise(p*44.+vec3(uTime,-uTime*5.,0.));
    col = vec3(.02,.008,.004); hEmit = mix(vec3(1.,.30,.04), vec3(1.,.72,.30), smoothstep(.3,.85,fl*.65+f2*.35))*min(uOpen,1.2)*(2.6+4.2*fl); }
  else { hEmit = mix(vec3(1.,.62,.2),vec3(1.,.86,.6),.55)*(.07+2.55*uEye)+vec3(1.,.9,.7)*uRage*.8; col=vec3(0.); }
  col = mix(col, vec3(1.,.70,.29), hGold);
  if(uView>.5){
    if(uView<1.5){ col = vec3(.46,.40,.35)*mix(.55,1.,hAo); hGold=0.; hEmit*=0.; hCoat=0.; hBump = 0.; }
    else { col = pow(vRigC,vec3(2.2))*.75; hGold=0.; hEmit*=0.; hCoat=.0; hBump = 0.; }
  }
  diffuseColor.rgb = col;
}`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        /* glsl */ `float roughnessFactor = mix(mix(.62, .34, hGlaze), .24+.12*vnoise(vBind*160.), hGold); if(uView>.5) roughnessFactor=.72;`,
      )
      .replace("#include <metalnessmap_fragment>", `float metalnessFactor = hGold;`)
      .replace(
        "#include <normal_fragment_maps>",
        /* glsl */ `normal = bumpN(-vViewPosition, normal, hBump, faceDirection);`,
      )
      .replace("#include <emissivemap_fragment>", /* glsl */ `float rimF = 1.-clamp(dot(normal, normalize(vViewPosition)),0.,1.);
totalEmissiveRadiance = hEmit + (uRim*rimF*rimF*rimF*hAo + vec3(1.,.42,.22)*uFlash*(.12+rimF*rimF*1.6) + vec3(1.,.42,.12)*uRage*(.03+rimF*rimF*.62))*(1.-min(uView,1.));`)
      .replace(
        "#include <lights_physical_fragment>",
        /* glsl */ `#include <lights_physical_fragment>
material.clearcoat = hCoat*(1.-hGold);`,
      )
      .replace("#include <opaque_fragment>", `#include <opaque_fragment>\n${NAN_GUARD}`)
      .replace(
        "#include <aomap_fragment>",
        /* glsl */ `reflectedLight.directDiffuse *= uSunVis; reflectedLight.directSpecular *= uSunVis;
float aoD = mix(hAo, 1., .06);
reflectedLight.indirectDiffuse *= aoD;
reflectedLight.directDiffuse *= mix(1., aoD, .45);
float aoS = clamp(pow(clamp(dot(geometryNormal,geometryViewDir),0.,1.)+aoD, 1.6)-1.+aoD, 0., 1.);
reflectedLight.indirectSpecular *= aoS;
#ifdef USE_CLEARCOAT
clearcoatSpecularIndirect *= aoS;
#endif`,
      );
  };
  return { mat, uniforms };
}

/** Draw the proxy range in the shadow pass, then restore whatever the view was using. */
export function lodShadows(mesh: THREE.Mesh) {
  let keep = { start: 0, count: Infinity };
  mesh.onBeforeShadow = () => {
    const g = mesh.geometry;
    keep = { ...g.drawRange };
    const p = g.userData.proxy as [number, number] | undefined;
    if (p && !g.userData.full) g.setDrawRange(p[0], p[1]);
  };
  mesh.onAfterShadow = () => mesh.geometry.setDrawRange(keep.start, keep.count);
}

export async function buildHero(onStep: (f: number) => Promise<void>) {
  const geometry = await buildHeroGeometry(onStep);
  const { mat, uniforms } = createHeroMaterial();
  const { bones, skeleton } = buildSkeleton();
  const mesh = new THREE.SkinnedMesh(geometry, mat);
  mesh.add(bones[0]);
  mesh.bind(skeleton, new THREE.Matrix4());
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  lodShadows(mesh);
  return { mesh, bones, skeleton, uniforms, mat };
}

/** Low-poly skinned echoes of the body, drawn as gold rims a few frames in the past. */
export function buildGhosts(n: number) {
  const m = polygonize(skin, [-0.68, -0.012, -0.175], [0.68, 1.93, 0.25], 0.0168);
  const count = m.pos.length / 3;
  const si = new Uint16Array(count * 4);
  const sw = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const list = bodyWeights(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]).slice().sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tot = list.reduce((t, q) => t + q[1], 0) || 1;
    list.forEach(([b, w], q) => {
      si[i * 4 + q] = b;
      sw[i * 4 + q] = w / tot;
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(m.pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(m.nor, 3));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  g.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  g.setIndex(m.idx);
  return Array.from({ length: n }, () => {
    const u = { uA: { value: 0 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `#include <common>
#include <skinning_pars_vertex>
varying vec3 vN; varying vec3 vV; varying float vY;
void main(){ vec3 objectNormal = normal; vec3 transformed = position;
#include <skinbase_vertex>
#include <skinnormal_vertex>
#include <skinning_vertex>
  vec4 mv = viewMatrix*vec4(transformed,1.); vY = position.y; vN = normalize((viewMatrix*vec4(objectNormal,0.)).xyz); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: /* glsl */ `varying vec3 vN; varying vec3 vV; varying float vY; uniform float uA;
void main(){ float f = pow(max(1.-abs(dot(normalize(vN),normalize(vV))),0.),2.4); gl_FragColor = vec4(vec3(1.,.52,.14)*(f*1.15+.03)*uA,1.); }`,
    });
    const { bones, skeleton } = buildSkeleton();
    const mesh = new THREE.SkinnedMesh(g, mat);
    mesh.add(bones[0]);
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 2;
    return { mesh, bones, u };
  });
}
