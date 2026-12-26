import * as THREE from "three";
import { NOISE_GLSL } from "../engine/hero";
import { FIRE_GLSL } from "./fire";

/**
 * Live effects. Particles and rings are ring buffers on the GPU; empty pools
 * disable their own draw call completely so idle effects cost zero GPU work.
 */

const R = Math.random;
const S = () => R() * 2 - 1;

function quad() {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

class Pool {
  readonly geo = quad();
  mesh!: THREE.Mesh;
  aliveUntil = -1;
  private attrs: THREE.InstancedBufferAttribute[] = [];
  private cursor = 0;
  private from = 0;
  private written = 0;
  private cap: number;
  constructor(cap: number, layout: [string, number][]) {
    this.cap = cap;
    for (const [name, size] of layout) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      if (name === "aA") for (let i = 0; i < cap; i++) a.array[i * size] = -1e5;
      this.geo.setAttribute(name, a);
      this.attrs.push(a);
    }
    this.geo.instanceCount = cap;
  }
  write(values: number[][], endTime: number) {
    const i = this.cursor;
    this.attrs.forEach((a, k) => (a.array as Float32Array).set(values[k], i * a.itemSize));
    this.cursor = (i + 1) % this.cap;
    this.written++;
    if (endTime > this.aliveUntil) this.aliveUntil = endTime;
  }
  flush(now: number) {
    if (this.mesh) this.mesh.visible = now <= this.aliveUntil;
    if (!this.written) return;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      if (this.written >= this.cap) a.addUpdateRange(0, this.cap * a.itemSize);
      else if (this.from + this.written <= this.cap) a.addUpdateRange(this.from * a.itemSize, this.written * a.itemSize);
      else {
        a.addUpdateRange(this.from * a.itemSize, (this.cap - this.from) * a.itemSize);
        a.addUpdateRange(0, (this.from + this.written - this.cap) * a.itemSize);
      }
      a.needsUpdate = true;
    }
    this.from = this.cursor;
    this.written = 0;
  }
}

const vert = (body: string) => /* glsl */ `
attribute vec3 aO, aV; attribute vec4 aA; attribute float aR; uniform float uT;
varying vec2 vQ; varying float vL; varying float vK; varying float vR;
void main(){
  float t = uT-aA.x, L = t/aA.y; vQ = position.xy; vL = L; vK = aA.w; vR = aR;
  if(t<0.||L>1.){ gl_Position = vec4(2.,2.,2.,1.); return; }
  ${body}
}`;

const PARTICLE: [string, number][] = [["aO", 3], ["aV", 3], ["aA", 4], ["aR", 1]];

const MAX_TRAIL = 34;
const SUB = 3;

class Ribbon {
  private pts: { p: THREE.Vector3; t: number }[] = [];
  readonly geo = new THREE.BufferGeometry();
  mesh!: THREE.Mesh;
  private pos = new Float32Array(MAX_TRAIL * SUB * 2 * 3);
  private tan = new Float32Array(MAX_TRAIL * SUB * 2 * 3);
  private s = new Float32Array(MAX_TRAIL * SUB * 2 * 4);
  width = 0.1;
  private len = 0;
  constructor() {
    const idx: number[] = [];
    for (let i = 0; i < MAX_TRAIL * SUB - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    this.geo.setIndex(idx);
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aTan", new THREE.BufferAttribute(this.tan, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aS", new THREE.BufferAttribute(this.s, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
  }
  push(p: THREE.Vector3, t: number) {
    const last = this.pts[this.pts.length - 1];
    if (last && t - last.t < 0.008) return;
    if (last && t - last.t > 0.1) this.pts.length = 0;
    if (last) this.len += last.p.distanceTo(p);
    this.pts.push({ p: p.clone(), t });
    if (this.pts.length > MAX_TRAIL) this.pts.shift();
  }
  update(now: number) {
    const pts = this.pts;
    while (pts.length && now - pts[0].t > 0.24) pts.shift();
    if (pts.length < 2) {
      this.geo.setDrawRange(0, 0);
      if (this.mesh) this.mesh.visible = false;
      return;
    }
    if (this.mesh) this.mesh.visible = true;
    const a = new THREE.Vector3();
    const tg = new THREE.Vector3();
    const n = pts.length;
    let k = 0;
    let len = this.len;
    for (let i = n - 2; i >= 0; i--) len -= pts[i].p.distanceTo(pts[i + 1].p);
    const cr = (p0: number, p1: number, p2: number, p3: number, u: number) =>
      0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u * u * u);
    let prevX = pts[0].p.x;
    let prevY = pts[0].p.y;
    let prevZ = pts[0].p.z;
    for (let i = 0; i < n - 1; i++) {
      const p0 = pts[Math.max(i - 1, 0)].p;
      const p1 = pts[i].p;
      const p2 = pts[i + 1].p;
      const p3 = pts[Math.min(i + 2, n - 1)].p;
      for (let j = 0; j < SUB; j++) {
        if (i === n - 2 && j === SUB - 1) break;
        const u = (j + 1) / SUB;
        const v = j / SUB;
        a.set(cr(p0.x, p1.x, p2.x, p3.x, v), cr(p0.y, p1.y, p2.y, p3.y, v), cr(p0.z, p1.z, p2.z, p3.z, v));
        tg.set(cr(p0.x, p1.x, p2.x, p3.x, u) - a.x, cr(p0.y, p1.y, p2.y, p3.y, u) - a.y, cr(p0.z, p1.z, p2.z, p3.z, u) - a.z);
        if (tg.lengthSq() < 1e-10) tg.set(0, 1, 0);
        tg.normalize();
        len += Math.hypot(a.x - prevX, a.y - prevY, a.z - prevZ);
        prevX = a.x;
        prevY = a.y;
        prevZ = a.z;
        const t = pts[i].t + (pts[i + 1].t - pts[i].t) * v;
        const q = (i + v) / (n - 1);
        const w = this.width * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + q * 0.82)), 0.6);
        for (const side of [-1, 1]) {
          this.pos.set([a.x, a.y, a.z], k * 3);
          this.tan.set([tg.x, tg.y, tg.z], k * 3);
          this.s.set([t, side, w, len], k * 4);
          k++;
        }
      }
    }
    for (const at of Object.values(this.geo.attributes)) (at as THREE.BufferAttribute).needsUpdate = true;
    this.geo.setDrawRange(0, Math.max(0, k / 2 - 1) * 6);
  }
}

export const MAX_MARKS = 16;

/** A fixed irregular 11-spike star, built once and shared by every impact flash. */
function starGeometry(spikes = 11, inner = 0.34) {
  const pos: number[] = [];
  let s = 77;
  const rnd = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < spikes; i++) {
    const a0 = (i / spikes) * Math.PI * 2;
    const a1 = ((i + 1) / spikes) * Math.PI * 2;
    const am = a0 + (Math.PI / spikes) * (0.7 + rnd() * 0.6);
    const r = 0.8 + rnd() * 0.35;
    pos.push(0, 0, 0, Math.cos(a0) * r, Math.sin(a0) * r, 0, Math.cos(am) * inner * (0.7 + rnd() * 0.6), Math.sin(am) * inner * (0.7 + rnd() * 0.6), 0);
    pos.push(0, 0, 0, Math.cos(am) * inner * (0.7 + rnd() * 0.6), Math.sin(am) * inner * (0.7 + rnd() * 0.6), 0, Math.cos(a1) * (0.8 + rnd() * 0.35), Math.sin(a1) * (0.8 + rnd() * 0.35), 0);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

export class Vfx {
  readonly group = new THREE.Group();
  readonly uT = { value: 0 };
  readonly uNow = { value: 0 };
  readonly uRage = { value: 0 };
  private sparks = new Pool(1500, PARTICLE);
  private dusts = new Pool(560, PARTICLE);
  private rings = new Pool(32, [["aO", 3], ["aA", 4], ["aN", 3]]);
  private arcs = new Pool(8, [["aO", 3], ["aA", 4], ["aN", 3]]);
  private stars = new Pool(12, [["aP", 4], ["aS", 4]]);
  private ribbons = [new Ribbon(), new Ribbon(), new Ribbon(), new Ribbon()];
  private marks = new Float32Array(MAX_MARKS * 4);
  private markC = new Float32Array(MAX_MARKS * 4);
  private bars = new Float32Array(MAX_MARKS * 4);
  private barW = new Float32Array(MAX_MARKS * 2);
  private markGeo = quad();
  private barGeo = quad();
  private markMesh!: THREE.Mesh;
  private barMesh!: THREE.Mesh;
  private nMarks = 0;
  private nBars = 0;
  private time = 0;
  /* pooled fire lights: real flicker so flame grounds the scene; budget set via setQuality() */
  private lights: THREE.PointLight[] = [];
  private lightPow: number[] = [];
  private lightUntil: number[] = [];
  private lightNext = 0;
  private lightBudget = 0;

  constructor() {
    const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, order: number) => {
      const m = new THREE.Mesh(geo, mat);
      m.frustumCulled = false;
      m.renderOrder = order;
      this.group.add(m);
      return m;
    };
    // give the impact-star pool its jagged silhouette instead of a quad
    {
      const sg = starGeometry();
      this.stars.geo.index = sg.index;
      this.stars.geo.setAttribute("position", sg.attributes.position);
    }
    this.sparks.mesh = add(
      this.sparks.geo,
      new THREE.ShaderMaterial({
        uniforms: { uT: this.uT }, ...additive,
        vertexShader: vert(/* glsl */ `
  float k = aA.w<.5 ? 3.2 : 2.4; vec3 p, vel;
  if(aA.w>4.5){ // flame puff: rises, curls, swells
      float kk = 1.-exp(-3.4*t); p = aO+aV*(1.-exp(-2.2*t))/2.2 + vec3(sin(t*7.+aR*40.), 1.6+aR*.9, cos(t*6.4+aR*30.))*t*t*1.1;
      vec4 cf = viewMatrix*vec4(p,1.); cf.xy += position.xy*aA.z*(.62+1.95*kk); gl_Position = projectionMatrix*cf; return; }
  if(aA.w>1.5 && aA.w<3.5){ p = aO+aV*t; vel = aV; }
  else { float e = exp(-k*t); p = aO+aV*(1.-e)/k; float g = aA.w<.5 ? 5.2 : .55; p.y -= .5*g*t*t; vel = aV*e-vec3(0.,g*t,0.);
    if(aA.w>.5) p += .12*vec3(sin(t*3.+aR*40.),sin(t*2.3+aR*20.),cos(t*2.7+aR*30.))*t;
    p.y = p.y<.015 ? .015+abs(p.y-.015)*.35 : p.y; }
  vec4 c = viewMatrix*vec4(p,1.); vec3 vv = (viewMatrix*vec4(vel,0.)).xyz;
  vec2 dir = length(vv.xy)>1e-4 ? normalize(vv.xy) : vec2(0.,1.);
  float st = aA.w>.5&&aA.w<1.5 ? 0. : min(length(vv.xy)*.018,.2);
  float s = aA.z*(1.-L*.7)*(aA.w>.5&&aA.w<1.5 ? .55+.45*sin(t*14.+aR*30.) : 1.);
  c.xy += dir*position.y*(s+st) + vec2(-dir.y,dir.x)*position.x*s;
  gl_Position = projectionMatrix*c;`),
        fragmentShader: /* glsl */ `varying vec2 vQ; varying float vL, vK, vR; uniform float uT; ${FIRE_GLSL}
void main(){ float d = max(abs(vQ.x),abs(vQ.y)*.96); float a = smoothstep(1.,.15,length(vec2(vQ.x,vQ.y*vQ.y*vQ.y)));
  if(vK>4.5){
    // tongue of flame: blackbody core boiling through turbulence, crimson crust, soft dark edge
    float n = fireN(vec3(vQ*3.5+vR*13., vR*31.-vL*4.), uT, 5.2, 1.35);
    float q = clamp(vL*1.25+(n-.5)*.8+vR*.16,0.,1.);
    float crust = smoothstep(.62,.84,q)*(1.-smoothstep(.9,1.05,q));
    float temp = clamp(.88-q*.95+(n-.5)*.28,.02,1.);
    vec3 c = fireT(temp)*(1.-crust*.55);
    float body = smoothstep(1.,.28,length(vec2(vQ.x,vQ.y*vQ.y*vQ.y))+(n-.5)*.28);
    gl_FragColor = vec4(c*body*2.2*pow(max(1.-vL,0.),.8)*step(d,1.),1.); return; }
  if(vK>3.5){ // cyan-gold vanish flash
    vec3 c = mix(vec3(.7,.96,1.), vec3(1.,.86,.45), vL);
    gl_FragColor = vec4(c*a*4.8*(1.-vL*vL)*step(d,1.),1.); return; }
  vec3 c = mix(vec3(1.,.82,.45),vec3(1.,.36,.06),smoothstep(0.,.9,vL+vR*.25));
  gl_FragColor = vec4(c*a*(vK<.5?6.5:2.8)*(1.-vL*vL)*step(d,1.),1.); }`,
      }),
      4,
    );
    this.dusts.mesh = add(
      this.dusts.geo,
      new THREE.ShaderMaterial({
        uniforms: { uT: this.uT }, transparent: true, depthWrite: false,
        vertexShader: vert(/* glsl */ `
  float k = aA.w<.5 ? 3.4 : .8; float e = exp(-k*t); vec3 p = aO+aV*(1.-e)/k;
  if(aA.w>4.5){ // smoke puff: swells, drifts up, tumbles slowly
    float kk = 1.-exp(-1.5*t); p = aO+aV*(1.-exp(-1.3*t))/1.3; p.y += .75*t + aR*.2*t;
    vec4 c = viewMatrix*vec4(p,1.);
    float s = aA.z*(.5+2.4*kk); float r = aR*6.28+t*.7*(aR-.5);
    c.xy += mat2(cos(r),sin(r),-sin(r),cos(r))*(position.xy*s); gl_Position = projectionMatrix*c; return; }
  if(aA.w<.5) p.y += .16*t; else { p.y -= 4.9*t*t; p.y = max(p.y,.01); }
  vec4 c = viewMatrix*vec4(p,1.);
  float s = aA.w<.5 ? aA.z*(.55+1.9*(1.-exp(-3.*t))) : aA.z; float r = aR*6.28+t*(aA.w<.5?.7:14.)*(aR-.5);
  c.xy += mat2(cos(r),sin(r),-sin(r),cos(r))*(position.xy*s); gl_Position = projectionMatrix*c;`),
        fragmentShader: /* glsl */ `varying vec2 vQ; varying float vL, vK, vR; ${NOISE_GLSL}
void main(){
  if(vK>4.5){ // smoke: soft, dark, billowing
    float r = length(vQ); if(r>1.) discard;
    float n = vnoise(vec3(vQ*2.2+vR*9., vR*20.+vL*2.))*.6 + vnoise(vec3(vQ*5.-vL*3., vR*11.))*.4;
    float blob = smoothstep(1.,.15,r+(n-.5)*.75);
    float fade = smoothstep(0.,.12,vL)*pow(max(1.-vL,0.),1.25);
    vec3 c = mix(vec3(.10,.085,.075), vec3(.24,.21,.19), n)*(.6+.6*vR);
    gl_FragColor = vec4(c, blob*fade*.32); return; }
  if(vK>.5){ float d = abs(vQ.x)*.9+abs(vQ.y)*(.7+vR*.6); if(d>.8) discard;
    vec3 c = vK<1.5 ? (vR<.45?mix(vec3(.02,.016,.016),vec3(.09,.07,.06),vR*2.):mix(vec3(.23,.085,.045),vec3(.42,.19,.1),vR))
           : vK<2.5 ? mix(vec3(.07,.045,.025),vec3(.17,.12,.07),vR)
           : vK<3.5 ? mix(vec3(.06,.11,.02),vec3(.2,.3,.06),vR) : mix(vec3(.18,.17,.15),vec3(.36,.34,.3),vR);
    gl_FragColor = vec4(c*1.6,1.); return; }
  float r = length(vQ); float n = vnoise(vec3(vQ*1.7+vR*9.,vR*30.+vL))*.65+vnoise(vec3(vQ*4.+vR*5.,vR*11.))*.35;
  float a = smoothstep(1.,.1,r+(n-.5)*.7)*pow(max(1.-vL,0.),1.6)*smoothstep(0.,.06,vL)*.17;
  gl_FragColor = vec4(mix(vec3(.34,.28,.2),vec3(.62,.54,.42),n),a); }`,
      }),
      2,
    );
    this.rings.mesh = add(
      this.rings.geo,
      new THREE.ShaderMaterial({
        uniforms: { uT: this.uT }, ...additive, side: THREE.DoubleSide,
        vertexShader: /* glsl */ `attribute vec3 aO, aN; attribute vec4 aA; uniform float uT; varying vec2 vQ; varying float vL; varying vec2 vG;
void main(){ float life = aA.z>.5 ? .6 : .26; float L = (uT-aA.x)/life; vQ = position.xy; vL = L; vG = aA.zw;
  if(L<0.||L>1.){ gl_Position = vec4(2.,2.,2.,1.); return; }
  vec3 n = normalize(aN), a = normalize(cross(n, abs(n.y)>.9?vec3(1.,0.,0.):vec3(0.,1.,0.))), b = cross(n,a);
  float e = 1.-L; float s = aA.y*(.16+.84*(1.-e*e*e));
  gl_Position = projectionMatrix*viewMatrix*vec4(aO+(a*position.x+b*position.y)*s,1.); }`,
        fragmentShader: /* glsl */ `varying vec2 vQ; varying float vL; varying vec2 vG; ${NOISE_GLSL}
void main(){ float r = length(vQ), a = atan(vQ.y,vQ.x); float n = vnoise(vec3(cos(a)*3.,sin(a)*3.,vL*3.+vG.y*9.));
  float w = mix(.16,.02,vL); float ring = smoothstep(w,0.,abs(r-.9+w*.5+(n-.5)*.09)); float streak = .35+.65*smoothstep(.35,.7,vnoise(vec3(cos(a)*9.,sin(a)*9.,vG.y*7.)));
  float core = vG.x<.5 ? exp(-r*r*18.)*pow(max(1.-vL,0.),6.)*3.5 : 0.;
  vec3 col = vG.y < 0. ? vec3(.5,.92,1.) : vec3(1.,.62,.22);
  gl_FragColor = vec4(col*(ring*streak*(1.-vL)*(1.-vL)*(vG.x>.5?1.1:1.3)+core*.55),1.); }`,
      }),
      3,
    );
    this.arcs.mesh = add(
      this.arcs.geo,
      new THREE.ShaderMaterial({
        uniforms: { uT: this.uT }, ...additive, side: THREE.DoubleSide,
        vertexShader: /* glsl */ `attribute vec3 aO, aN; attribute vec4 aA; uniform float uT; varying vec2 vQ; varying float vL; varying float vP;
void main(){ float t = uT-aA.x; float L = t/aA.y; vQ = position.xy; vL = L; vP = aA.w;
  if(L<0.||L>1.){ gl_Position = vec4(2.,2.,2.,1.); return; }
  vec3 d = normalize(aN), r = normalize(cross(vec3(0.,1.,0.), d));
  vec3 c = aO + d*15.*t + vec3(0., .85, 0.);
  float s = aA.z*(.7+.3*min(L*4.,1.));
  gl_Position = projectionMatrix*viewMatrix*vec4(c + r*position.x*s + vec3(0.,1.,0.)*position.y*s*.7 - d*abs(position.x)*abs(position.x)*s*.45, 1.); }`,
        fragmentShader: /* glsl */ `varying vec2 vQ; varying float vL, vP; ${NOISE_GLSL}
void main(){ float r = length(vQ*vec2(1.,1.25)); float band = smoothstep(.2,.0,abs(r-.78)) * smoothstep(1.,.55,abs(vQ.x)) * step(-.35,vQ.y);
  float n = vnoise(vec3(vQ*6.,vL*8.)); float hot = smoothstep(.06,.0,abs(r-.8));
  gl_FragColor = vec4(vec3(1.,.6,.18)*(band*(1.4+n)+hot*2.5)*(1.-vL*vL)*(.8+vP*.5), 1.); }`,
      }),
      4,
    );
    /* the anime "DON!" — a jagged white-gold impact star, camera facing, spinning as it dies */
    this.stars.mesh = add(
      this.stars.geo,
      new THREE.ShaderMaterial({
        uniforms: { uT: this.uT }, ...additive, side: THREE.DoubleSide, depthTest: true,
        vertexShader: /* glsl */ `attribute vec4 aP, aS; uniform float uT; varying vec2 vQ; varying float vL; varying float vSeed; varying float vPow;
void main(){ float t = uT-aP.w; float L = t/aS.w; vQ = position.xy; vL = L; vSeed = aS.z; vPow = aS.y;
  if(t<0.||L>1.){ gl_Position = vec4(2.,2.,2.,1.); return; }
  float pop = aS.x*(.5+.5*(1.-exp(-t*26.)))*(1.-L*.25);
  float spin = vSeed + t*(vPow>1.4? 2.4 : 4.5);
  vec2 q = mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*position.xy*pop;
  vec4 mv = viewMatrix*vec4(aP.xyz,1.);
  mv.xy += q;
  gl_Position = projectionMatrix*mv; }`,
        fragmentShader: /* glsl */ `varying vec2 vQ; varying float vL, vSeed, vPow;
void main(){
  float r = length(vQ); float a = atan(vQ.y,vQ.x);
  // two interlocking spike sets so the star crackles instead of pulsing
  float s1 = pow(abs(cos(a*5.5+vSeed)), 2.6);
  float s2 = pow(abs(cos(a*9.-vSeed*2.)), 5.)*.6;
  float spikes = max(s1, s2)*smoothstep(1.,.2,r);
  float core = exp(-r*r*22.);
  float fade = pow(max(1.-vL,0.), 1.2);
  vec3 col = mix(vec3(1.,.55,.12), vec3(1.,.97,.86), core);
  col = mix(col, vec3(1.,.85,.5), s1*.4);
  float v = (spikes*(.75+.45*vPow) + core*2.6) * fade;
  gl_FragColor = vec4(col*v, 1.);
}`,
      }),
      4,
    );
    const brush = new THREE.ShaderMaterial({
      uniforms: { uT: this.uT, uRage: this.uRage }, ...additive, side: THREE.DoubleSide,
      vertexShader: /* glsl */ `attribute vec3 aTan; attribute vec4 aS; uniform float uT; varying float vA, vS, vLen;
void main(){ float age = uT-aS.x; vA = age/.22; vS = aS.y; vLen = aS.w;
  vec3 v = normalize(cameraPosition-position); vec3 sd = normalize(cross(v,aTan)+1e-5);
  float w = aS.z*(1.-.45*clamp(vA,0.,1.));
  gl_Position = projectionMatrix*viewMatrix*vec4(position+sd*aS.y*w,1.); }`,
      fragmentShader: /* glsl */ `uniform float uRage; varying float vA, vS, vLen; ${NOISE_GLSL}
void main(){ float A = clamp(vA,0.,1.);
  float br = vnoise(vec3(vLen*2.6,vS*7.,1.))*.55+vnoise(vec3(vLen*7.,vS*19.,4.))*.45;
  float dry = smoothstep(.18+A*.62,.5+A*.5,br); float edge = smoothstep(1.,.62,abs(vS)); float hot = exp(-vS*vS*7.)*pow(max(1.-A,0.),3.);
  vec3 base = mix(vec3(1.,.50,.12), vec3(1.,.24,.03), uRage);
  vec3 core = mix(vec3(1.,.86,.55), vec3(1.,.96,.78), uRage);
  vec3 c = mix(base, core, hot);
  gl_FragColor = vec4(c*(dry*edge*(.95+.6*uRage)+hot*(1.2+.7*uRage))*pow(max(1.-A,0.),1.35),1.); }`,
    });
    this.ribbons.forEach((r) => {
      r.mesh = add(r.geo, brush, 3);
      r.mesh.visible = false;
    });

    // floor marks & enemy health bars
    this.markGeo.setAttribute("aP", new THREE.InstancedBufferAttribute(this.marks, 4).setUsage(THREE.DynamicDrawUsage));
    this.markGeo.setAttribute("aC", new THREE.InstancedBufferAttribute(this.markC, 4).setUsage(THREE.DynamicDrawUsage));
    this.markGeo.instanceCount = 0;
    this.markMesh = add(
      this.markGeo,
      new THREE.ShaderMaterial({
        uniforms: { uNow: this.uNow }, ...additive, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2,
        vertexShader: /* glsl */ `attribute vec4 aP, aC; varying vec2 q; varying vec4 c; varying float pr;
void main(){ q = position.xy; c = aC; pr = aP.w; gl_Position = projectionMatrix*viewMatrix*vec4(aP.x+position.x*aP.z, .025, aP.y+position.y*aP.z, 1.); }`,
        fragmentShader: /* glsl */ `uniform float uNow; varying vec2 q; varying vec4 c; varying float pr;
void main(){ float r = length(q); if(r>1.) discard; float a = atan(q.y,q.x); float v;
  if(c.a>.5){ float tick = smoothstep(.35,.5,abs(fract(a*.63662+uNow*.45)-.5)); v = smoothstep(.07,.0,abs(r-.86))*(1.-tick)*1.4; }
  else { float edge = smoothstep(.05,.0,abs(r-.95)); float fill = step(r,pr)*(.09+.3*smoothstep(pr-.18,pr,r)); v = (edge*(.6+pr)+fill)*1.7; }
  gl_FragColor = vec4(c.rgb*v,1.); }`,
      }),
      1,
    );
    this.barGeo.setAttribute("aH", new THREE.InstancedBufferAttribute(this.bars, 4).setUsage(THREE.DynamicDrawUsage));
    this.barGeo.setAttribute("aW", new THREE.InstancedBufferAttribute(this.barW, 2).setUsage(THREE.DynamicDrawUsage));
    this.barGeo.instanceCount = 0;
    this.barMesh = add(
      this.barGeo,
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest: false,
        vertexShader: /* glsl */ `attribute vec4 aH; attribute vec2 aW; varying vec2 q; varying float f; varying float w;
void main(){ q = position.xy; f = aH.w; w = aW.x; vec4 v = viewMatrix*vec4(aH.xyz,1.); v.xy += position.xy*vec2(aW.x, .028); gl_Position = projectionMatrix*v; }`,
        fragmentShader: /* glsl */ `varying vec2 q; varying float f, w;
void main(){ float u = q.x*.5+.5; float border = step(.62,abs(q.y)) + step(1.-.022/w,abs(q.x));
  vec3 c = u<f ? vec3(.95,.26,.11) : vec3(.04,.02,.03); if(border>0.) c = vec3(.012,.008,.012);
  gl_FragColor = vec4(c, .86); }`,
      }),
      6,
    );

    /* drifting pollen / fire embers during rage */
    const en = 180;
    const eo = new Float32Array(en * 3);
    const es = new Float32Array(en);
    for (let i = 0; i < en; i++) {
      const a = R() * Math.PI * 2;
      const r = 2 + Math.sqrt(R()) * 16;
      eo.set([Math.cos(a) * r - 0.5, R() * 7, Math.sin(a) * r], i * 3);
      es[i] = R();
    }
    const eg = new THREE.BufferGeometry();
    eg.setAttribute("position", new THREE.BufferAttribute(eo, 3));
    eg.setAttribute("aR", new THREE.BufferAttribute(es, 1));
    const embers = new THREE.Points(
      eg,
      new THREE.ShaderMaterial({
        uniforms: { uNow: this.uNow, uRage: this.uRage }, ...additive,
        vertexShader: /* glsl */ `attribute float aR; uniform float uNow, uRage; varying float vF;
void main(){ float t = uNow*(.16+aR*.22)*(1.+uRage*1.8); vec3 p = position; float y = mod(p.y+t*1.6,7.); p.y = y; p.x += sin(t*2.+aR*50.)*.5; p.z += cos(t*1.7+aR*80.)*.5;
  p.xz += vec2(.944,.33)*mod(uNow*.6+aR*30., 30.) - vec2(14.,5.);
  vF = smoothstep(0.,1.,y)*smoothstep(7.,4.,y)*(.55+.45*sin(uNow*(1.+aR*2.)+aR*90.)); vec4 c = viewMatrix*vec4(p,1.); gl_Position = projectionMatrix*c; gl_PointSize = min((3.+aR*5.+uRage*3.)*(projectionMatrix[1][1]/-c.z)*1.6, 14.); }`,
        fragmentShader: `uniform float uRage; varying float vF; void main(){ float d = length(gl_PointCoord-.5)*2.; vec3 col = mix(vec3(1.,.93,.75), vec3(1.,.42,.08), uRage); gl_FragColor = vec4(col*smoothstep(1.,0.,d)*max(vF,0.)*(1.1+uRage*1.3),1.); }`,
      }),
    );
    embers.frustumCulled = false;
    this.group.add(embers);
  }

  /* ---------- pooled fire lighting ---------- */

  /** Flickering point lights that let fire illuminate the ground, stones and bodies. budget 0 = off. */
  setQuality(budget: number) {
    budget = Math.max(0, Math.min(Math.round(budget), 3));
    if (budget === this.lightBudget && this.lights.length) return;
    this.lightBudget = budget;
    while (this.lights.length > budget) {
      const l = this.lights.pop()!;
      this.lightPow.pop();
      this.lightUntil.pop();
      this.group.remove(l);
      l.dispose();
    }
    while (this.lights.length < budget) {
      const l = new THREE.PointLight(0xff7a26, 0, 11, 1.8);
      l.visible = false;
      this.lights.push(l);
      this.lightPow.push(0);
      this.lightUntil.push(-1);
      this.group.add(l);
    }
  }

  /** Claim a pooled fire light for ~0.1s; burning spawners call this every frame they stay lit. */
  flameLight(at: THREE.Vector3, power: number) {
    if (this.lightBudget <= 0) return;
    const i = this.lightNext;
    this.lightNext = (this.lightNext + 1) % this.lightBudget;
    const l = this.lights[i];
    l.position.set(at.x, at.y + 0.18, at.z);
    if (power > this.lightPow[i] || this.time > this.lightUntil[i]) this.lightPow[i] = power;
    this.lightUntil[i] = this.time + 0.11;
  }

  /* ---------- spawners ---------- */

  spark(o: THREE.Vector3, vx: number, vy: number, vz: number, life: number, size: number, kind: number, delay = 0) {
    this.sparks.write([[o.x, o.y, o.z], [vx, vy, vz], [this.time + delay, life, size, kind], [R()]], this.time + delay + life);
  }
  private mote(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, kind: number) {
    this.dusts.write([[x, y, z], [vx, vy, vz], [this.time, life, size, kind], [R()]], this.time + life);
  }

  ring(at: THREE.Vector3, normal: THREE.Vector3, radius: number, ground: boolean, power: number) {
    this.rings.write([[at.x, ground ? 0.06 : at.y, at.z], [this.time, radius, ground ? 1 : 0, power], [normal.x, normal.y, normal.z]], this.time + (ground ? 0.65 : 0.3));
  }

  /** the anime "DON!": a jagged impact star that pops, spins and dies in a fifth of a second */
  impactStar(at: THREE.Vector3, power: number) {
    const size = 0.75 + power * 0.55;
    const dur = 0.16 + Math.min(0.12, power * 0.04);
    this.stars.write([[at.x, at.y, at.z, this.time], [size, power, R() * 6.28, dur]], this.time + dur);
  }

  /** dark smoke that makes flame read as flame, not glow */
  smoke(at: THREE.Vector3, n: number, spread = 0.3, size = 0.4, up = 0.8) {
    for (let i = 0; i < n; i++) {
      const life = 0.9 + R() * 1.1;
      this.mote(at.x + S() * spread, at.y + S() * spread * 0.6, at.z + S() * spread, S() * up, 0.5 + R() * up, S() * up, life, size * (0.6 + R() * 0.9), 5);
    }
  }

  /** the muzzle flash of a fireball leaving the hand */
  muzzle(at: THREE.Vector3, dir: THREE.Vector3, power = 1) {
    this.impactStar(at, 0.8 + power * 0.4);
    this.flame(at, 6, 0.18, 0.11, 1.2);
    for (let i = 0; i < 5; i++)
      this.spark(at, dir.x * (3 + R() * 5) + S() * 2, dir.y * 3 + R() * 2.5, dir.z * (3 + R() * 5) + S() * 2, 0.2 + R() * 0.2, 0.012 + R() * 0.012, 0);
  }

  /** Instant Transmission vanish burst: shock rings & cyan-gold speed sparks at departure and arrival. */
  vanish(from: THREE.Vector3, to: THREE.Vector3) {
    const dir = to.clone().sub(from).normalize();
    const fMid = from.clone().setY(from.y + 1.1);
    const tMid = to.clone().setY(to.y + 1.1);
    this.ring(fMid, dir, 1.5, false, -1);
    this.ring(tMid, dir, 1.7, false, -1);
    for (let i = 0; i < 24; i++) {
      this.spark(fMid, S() * 4 + dir.x * 5, S() * 3 + 0.8, S() * 4 + dir.z * 5, 0.22 + R() * 0.25, 0.014 + R() * 0.012, 4);
      this.spark(tMid, S() * 5 - dir.x * 3, S() * 3 + 1.0, S() * 5 - dir.z * 3, 0.24 + R() * 0.28, 0.014 + R() * 0.014, 4);
    }
  }

  impact(at: THREE.Vector3, dir: THREE.Vector3, power: number) {
    const n = Math.round(12 + 26 * power);
    for (let k = 0; k < n; k++) {
      let x = S(), y = S(), z = S();
      const l = Math.hypot(x, y, z) || 1;
      const s = 1.4 + R() * 2.6;
      const d = 1.5 + R() * 6.5 * power;
      const m = 0.6 + 0.5 * power;
      x = ((x / l) * s + dir.x * d) * m;
      y = ((y / l) * s + dir.y * d) * m;
      z = ((z / l) * s + dir.z * d) * m;
      this.spark(at, x, y, z, 0.18 + R() * 0.42, 0.004 + R() * 0.006, 0);
    }
    for (let k = 0; k < 6 * power; k++) this.spark(at, S() * 1.4, R() * 2.2, S() * 1.4, 0.65 + R() * 1.0, 0.006 + R() * 0.008, 1);
    for (let k = 0; k < 4 + 10 * power; k++) {
      this.mote(at.x, at.y, at.z, S() * 2.4 + dir.x * R() * 4 * power, S() * 2 + 1, S() * 2.4 + dir.z * R() * 4 * power, 0.5 + R() * 0.55, 0.008 + R() * 0.016, 1);
    }
    for (let k = 0; k < 2 + 2 * power; k++) this.mote(at.x, at.y, at.z, S() + dir.x * R() * 2, S() * 0.5, S() + dir.z * R() * 2, 0.45 + R() * 0.45, 0.1 + R() * 0.16 * power, 0);
    this.ring(at, dir, 0.4 + 0.55 * power, false, power);
  }

  dust(at: THREE.Vector3, n: number, speed: number, size = 0.18) {
    for (let k = 0; k < n; k++) {
      const a = R() * Math.PI * 2;
      const s = (0.6 + R() * 1.6) * speed;
      this.mote(at.x + Math.cos(a) * 0.2, 0.06, at.z + Math.sin(a) * 0.2, Math.cos(a) * s, 0.15 + R() * 0.5, Math.sin(a) * s, 0.5 + R() * 0.65, size * (0.6 + R() * 0.8), 0);
    }
  }

  slam(at: THREE.Vector3, power: number) {
    const o = new THREE.Vector3(at.x, 0.05, at.z);
    for (let k = 0; k < 70 * Math.min(power, 2.2); k++) {
      const a = R() * Math.PI * 2;
      const s = 2 + R() * 4.2 * power;
      this.spark(o, Math.cos(a) * s, 1.2 + R() * 4 * (0.5 + power * 0.4), Math.sin(a) * s, 0.25 + R() * 0.9, 0.004 + R() * 0.007, 0);
    }
    for (let k = 0; k < 28 * power; k++) this.spark(o, S() * 2.4 * power, 0.5 + R() * 3.5, S() * 2.4 * power, 0.85 + R() * 1.3, 0.006 + R() * 0.009, 1);
    this.dust(o, Math.round(14 * power), 1.6 + power, 0.34);
    this.ring(o, new THREE.Vector3(0, 1, 0), 1.6 * power + 0.6, true, power);
  }

  dirt(at: THREE.Vector3, dir: THREE.Vector3, k: number, feet: boolean) {
    const n = Math.round((feet ? 3 : 5) + 5 * k);
    for (let i = 0; i < n; i++) {
      const s = (0.8 + R() * 2.2) * (0.5 + k);
      this.mote(at.x + S() * 0.25, 0.08, at.z + S() * 0.25, dir.x * s * 0.8 + S() * 1.2, 1.2 + R() * 2.6 * k, dir.z * s * 0.8 + S() * 1.2, 0.5 + R() * 0.45, 0.012 + R() * 0.02, R() < 0.55 ? 2 : 3);
    }
    for (let i = 0; i < (feet ? 1 : 2); i++) this.mote(at.x, 0.1, at.z, S() * 0.6 - dir.x * 0.4, 0.3 + R() * 0.4, S() * 0.6 - dir.z * 0.4, 0.8 + R() * 0.7, 0.22 + R() * 0.24 * (0.5 + k), 0);
  }

  rubble(at: THREE.Vector3, n: number) {
    for (let i = 0; i < n; i++) this.mote(at.x, at.y, at.z, S() * 3, R() * 3.5, S() * 3, 0.6 + R() * 0.65, 0.012 + R() * 0.024, 4);
    for (let i = 0; i < 5; i++) this.mote(at.x, at.y * 0.6, at.z, S(), R() * 0.6, S(), 1.0 + R(), 0.34 + R() * 0.28, 0);
  }

  crescent(at: THREE.Vector3, dir: THREE.Vector3, power: number) {
    this.arcs.write([[at.x, 0, at.z], [this.time, 0.95, 1.4 + power * 0.9, power], [dir.x, 0, dir.z]], this.time + 1.0);
  }

  blast(at: THREE.Vector3, _dir: THREE.Vector3, power: number) {
    this.flame(at, Math.round(14 + 14 * power), 0.32, 0.16 + 0.06 * power, 1.6);
    for (let k = 0; k < 18; k++) {
      const a = R() * Math.PI * 2;
      const s = (2.5 + R() * 5.5) * (0.6 + power);
      this.spark(at, Math.cos(a) * s, 1 + R() * 4, Math.sin(a) * s, 0.3 + R() * 0.45, 0.01 + R() * 0.014, 0);
    }
    for (let k = 0; k < 8 * power; k++) this.mote(at.x, 0.1, at.z, S() * 2.2, 0.4 + R() * 1.4, S() * 2.2, 0.8 + R() * 0.8, 0.28 + R() * 0.28, 0);
    this.ring(at, new THREE.Vector3(0, 1, 0), 1.4 + power * 1.1, true, 1.3);
  }

  flame(at: THREE.Vector3, n = 4, spread = 0.2, size = 0.09, rise = 1) {
    if (n > 0) this.flameLight(at, Math.min(1.6, 0.4 + n * size * 2.4 + rise * 0.2));
    for (let i = 0; i < n; i++)
      this.spark(
        new THREE.Vector3(at.x + S() * spread, at.y + S() * spread * 0.7, at.z + S() * spread),
        S() * 0.65,
        (1 + R() * 2) * rise,
        S() * 0.65,
        0.18 + R() * 0.28,
        size * (0.6 + R() * 0.85),
        5,
      );
  }

  reclaim(from: THREE.Vector3, to: THREE.Vector3, n: number) {
    for (let k = 0; k < n; k++) {
      const o = new THREE.Vector3(from.x + S() * 0.4, from.y + S() * 0.5, from.z + S() * 0.4);
      const life = 0.38 + R() * 0.3;
      this.spark(o, (to.x - o.x) / life, (to.y - o.y) / life, (to.z - o.z) / life, life, 0.005 + R() * 0.007, 2, 0.12 + R() * 0.35);
    }
  }

  gather(c: THREE.Vector3, flame = false) {
    const count = flame ? 240 : 280;
    for (let k = 0; k < count; k++) {
      const x = S(), y = S() * 0.6 + 0.1, z = S();
      const l = Math.hypot(x, y, z) || 1;
      const r = 1.6 + R() * 2.8;
      const life = 0.42 + R() * 0.48;
      const o = new THREE.Vector3(c.x + (x / l) * r, c.y + (y / l) * r, c.z + (z / l) * r);
      this.spark(o, (-x / l) * (r / life), (-y / l) * (r / life), (-z / l) * (r / life), life, flame ? 0.01 + R() * 0.012 : 0.004 + R() * 0.006, 2, R() * 0.65);
    }
  }

  leaf(at: THREE.Vector3, n: number, spread = 0.3) {
    for (let k = 0; k < n; k++) {
      const o = new THREE.Vector3(at.x + S() * spread, at.y + S() * spread * 2, at.z + S() * spread);
      this.spark(o, S() * 0.4, 0.5 + R(), S() * 0.4, 0.6 + R() * 0.8, 0.005 + R() * 0.006, 1);
    }
  }

  trail(i: number, p: THREE.Vector3, width: number) {
    this.ribbons[i].width = width;
    this.ribbons[i].push(p, this.time);
  }

  /* ---------- per-frame ---------- */

  begin(time: number, now: number, rage = 0) {
    this.time = time;
    this.uT.value = time;
    this.uNow.value = now;
    this.uRage.value = rage;
    this.nMarks = this.nBars = 0;
    for (let i = 0; i < this.lights.length; i++) {
      const on = this.time <= this.lightUntil[i];
      const l = this.lights[i];
      l.visible = on;
      if (on) {
        const fl = 0.74 + 0.16 * Math.sin(now * 31 + i * 17) + 0.1 * Math.sin(now * 57 + i * 31);
        l.intensity = this.lightPow[i] * 2.8 * fl;
      } else l.intensity = 0;
    }
  }
  mark(x: number, z: number, radius: number, progress: number, color: THREE.Color, target: boolean) {
    if (this.nMarks >= MAX_MARKS) return;
    this.marks.set([x, z, radius, progress], this.nMarks * 4);
    this.markC.set([color.r, color.g, color.b, target ? 1 : 0], this.nMarks * 4);
    this.nMarks++;
  }
  bar(x: number, y: number, z: number, frac: number, width: number) {
    if (this.nBars >= MAX_MARKS) return;
    this.bars.set([x, y, z, frac], this.nBars * 4);
    this.barW.set([width, 0], this.nBars * 2);
    this.nBars++;
  }
  end() {
    this.sparks.flush(this.time);
    this.dusts.flush(this.time);
    this.rings.flush(this.time);
    this.arcs.flush(this.time);
    this.stars.flush(this.time);
    this.ribbons.forEach((r) => r.update(this.time));
    this.markMesh.visible = this.nMarks > 0;
    this.barMesh.visible = this.nBars > 0;
    this.markGeo.instanceCount = this.nMarks;
    this.barGeo.instanceCount = this.nBars;
    if (this.nMarks > 0) for (const k in this.markGeo.attributes) if (k !== "position") (this.markGeo.attributes[k] as THREE.BufferAttribute).needsUpdate = true;
    if (this.nBars > 0) for (const k in this.barGeo.attributes) if (k !== "position") (this.barGeo.attributes[k] as THREE.BufferAttribute).needsUpdate = true;
  }
}
