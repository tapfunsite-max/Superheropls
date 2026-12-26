import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Volumetric 3D fire effects for Fiery Rage, Solar Kamehameha, Crimson Susanoo,
 * Fire Pillars, Blazing Fireballs/Meteors, and Instant Transmission.
 *
 * Photoreal-leaning fire on a game budget, with no raymarching:
 *  - one shared blackbody temperature ramp (fireT) and one upward-advected,
 *    domain-warped turbulence field (fireN), so every flame shares the same
 *    physical palette and the same sense of motion;
 *  - fake-volume shading: emission follows the optical path through the body —
 *    bright where the view passes through more flame, thin and dark at grazing
 *    silhouettes — plus boiling dark crust patches. The opposite of a rim-lit
 *    glow balloon, which is what makes fire read as plastic;
 *  - HDR emission well above 1.0 so the post bloom turns hot cores into real glow;
 *  - nested shells (pillars, fireballs, blast domes) give parallax depth cheaply;
 *  - fireballs stretch along their velocity and swim through a world-anchored
 *    noise field, so the flame stays in the air while the ball moves through it;
 *  - everything is hidden when inactive, so calm combat pays zero GPU cost.
 */

/** Shared procedural fire library; the particle shaders in vfx.ts import this too. */
export const FIRE_GLSL = /* glsl */ `
float fh(vec3 p){ p = fract(p*.3183099+.1); p *= 17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float fn(vec3 x){
  vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(fh(i),fh(i+vec3(1,0,0)),f.x),mix(fh(i+vec3(0,1,0)),fh(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(fh(i+vec3(0,0,1)),fh(i+vec3(1,0,1)),f.x),mix(fh(i+vec3(0,1,1)),fh(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm2f(vec3 p){ return fn(p)*.62 + fn(p*2.37 + vec3(3.1,-1.7,2.3))*.38; }
float fbm3f(vec3 p){ return fn(p)*.46 + fn(p*2.13 + vec3(1.6,4.2,2.9))*.31 + fn(p*4.41 + vec3(-2.4,1.3,5.1))*.23; }
// Cheap upward-advected turbulence for large surfaces (no domain warp).
float fireN2(vec3 p, float t, float adv){ vec3 q = p; q.y -= t*adv; return fbm3f(q); }
// Upward-advected, domain-warped flame turbulence: large curls torn by fast fine detail.
float fireN(vec3 p, float t, float adv, float warp){
  vec3 q = p; q.y -= t*adv;
  float wa = fbm2f(q*1.61 + vec3(0., -t*.5, 11.31));
  float wb = fbm2f(q*1.61 + vec3(5.2, -t*.42, 1.7));
  return fbm3f(q + vec3(wa - .5, 0., wb - .5) * warp);
}
// Blackbody-ish temperature ramp: ember crimson -> orange -> amber -> yellow -> white-hot.
vec3 fireT(float t){
  t = clamp(t, 0., 1.);
  vec3 c = mix(vec3(.018,.0012,0.), vec3(.55,.028,.004), smoothstep(.02,.30,t));
  c = mix(c, vec3(1.,.13,.012), smoothstep(.30,.52,t));
  c = mix(c, vec3(1.,.4,.03), smoothstep(.52,.70,t));
  c = mix(c, vec3(1.,.66,.12), smoothstep(.70,.84,t));
  c = mix(c, vec3(1.,.87,.42), smoothstep(.84,.93,t));
  return mix(c, vec3(1.,.98,.9), smoothstep(.93,1.,t));
}
`;

const ADD = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide } as const;

interface ActivePillar { root: THREE.Group; uL: { value: number }; uH: { value: number }; t0: number; dur: number; maxR: number; maxH: number }
interface ActiveDome { root: THREE.Group; uL: { value: number }; t0: number; dur: number; maxR: number }
interface ActiveSlash { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t0: number; dur: number }
interface ActiveWarp { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t0: number; dur: number }
interface Orb { root: THREE.Group; outer: THREE.Mesh; mid: THREE.Mesh; core: THREE.Mesh; prev: THREE.Vector3; fresh: boolean }

/** Build a stylized low-poly Susanoo torso (ribcage, pauldrons, armored chest, horned samurai helm, blazing eyes). */
function buildSusanooBody() {
  const torsoParts: THREE.BufferGeometry[] = [];
  const push = (g: THREE.BufferGeometry) => torsoParts.push(g.index ? g.toNonIndexed() : g);

  // Spine column
  const spine = new THREE.CylinderGeometry(0.22, 0.32, 3.0, 7, 1);
  spine.translate(0, 1.8, -0.35);
  push(spine);

  // 4 pairs of giant glowing ribs curving forward around Celadon
  for (let i = 0; i < 4; i++) {
    const y = 0.8 + i * 0.56;
    const rx = 0.92 + i * 0.14;
    const rz = 0.82 + i * 0.08;
    const thick = 0.095 + i * 0.01;
    for (const side of [-1, 1]) {
      const pts: THREE.Vector3[] = [];
      for (let s = 0; s <= 7; s++) {
        const u = s / 7;
        const ang = -0.1 + u * 2.55;
        pts.push(new THREE.Vector3(side * Math.sin(ang) * rx, y + Math.sin(u * Math.PI) * 0.16 - u * 0.12, -Math.cos(ang) * rz - 0.1));
      }
      push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, thick, 5, false));
    }
  }

  // Chest armor plate + flaring collar
  const chest = new THREE.CylinderGeometry(1.15, 0.82, 1.15, 8, 1, true);
  chest.scale(1.15, 1, 0.72);
  chest.translate(0, 2.75, 0.05);
  push(chest);
  const collar = new THREE.TorusGeometry(0.75, 0.14, 5, 10, Math.PI * 1.45);
  collar.rotateX(Math.PI / 2 - 0.25);
  collar.rotateZ(-Math.PI * 0.225);
  collar.translate(0, 3.35, -0.05);
  push(collar);

  // Giant layered samurai pauldrons (left & right)
  for (const side of [-1, 1]) {
    for (let layer = 0; layer < 2; layer++) {
      const p = new THREE.BoxGeometry(1.05 - layer * 0.12, 0.26, 1.15 - layer * 0.1);
      p.rotateZ(side * (-0.38 - layer * 0.14));
      p.translate(side * (1.42 + layer * 0.12), 3.32 - layer * 0.36, -0.02);
      push(p);
    }
  }

  // Horned samurai/oni helmet head
  const skull = new THREE.IcosahedronGeometry(0.56, 1);
  skull.scale(0.92, 1.12, 1.05);
  skull.translate(0, 3.92, 0.02);
  push(skull);
  // Kabuto helmet crest & twin sweeping horns
  const brim = new THREE.CylinderGeometry(0.78, 0.88, 0.22, 8, 1, true);
  brim.translate(0, 4.12, -0.04);
  push(brim);
  for (const side of [-1, 1]) {
    const hornPts = [
      new THREE.Vector3(side * 0.16, 4.28, 0.42),
      new THREE.Vector3(side * 0.62, 4.55, 0.32),
      new THREE.Vector3(side * 1.15, 5.05, 0.05),
      new THREE.Vector3(side * 1.38, 5.45, -0.25),
    ];
    push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hornPts), 7, 0.085, 5, false));
  }
  const crest = new THREE.ConeGeometry(0.16, 0.85, 5);
  crest.rotateX(-0.2);
  crest.translate(0, 4.78, 0.28);
  push(crest);

  // Separate blazing eyes geometry
  const eyeParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const eye = new THREE.BoxGeometry(0.24, 0.085, 0.12);
    eye.rotateZ(side * 0.22);
    eye.rotateY(side * -0.25);
    eye.translate(side * 0.22, 3.95, 0.52);
    eyeParts.push(eye.toNonIndexed());
  }

  return { body: mergeGeometries(torsoParts)!, eyes: mergeGeometries(eyeParts)! };
}

/** Build an articulated Susanoo arm + colossal curved Flaming Odachi (giant flame katana). */
function buildSusanooArm(withSword: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  const push = (g: THREE.BufferGeometry) => parts.push(g.index ? g.toNonIndexed() : g);

  const upper = new THREE.CylinderGeometry(0.32, 0.24, 1.45, 7);
  upper.translate(0, -0.72, 0);
  push(upper);
  const elbow = new THREE.IcosahedronGeometry(0.3, 0);
  elbow.translate(0, -1.45, 0);
  push(elbow);
  const fore = new THREE.CylinderGeometry(0.28, 0.22, 1.45, 7);
  fore.translate(0, -2.18, 0.18);
  fore.rotateX(-0.18);
  push(fore);
  const fist = new THREE.IcosahedronGeometry(0.36, 1);
  fist.translate(0, -2.85, 0.36);
  push(fist);

  let bladeGeo: THREE.BufferGeometry | null = null;
  if (withSword) {
    // Hilt + tsuba guard + 6.4m sweeping curved flame katana pointing forward (+Z / down)
    const hilt = new THREE.CylinderGeometry(0.08, 0.09, 1.35, 6);
    hilt.rotateX(Math.PI / 2);
    hilt.translate(0, -2.85, 0.35);
    push(hilt);
    const guard = new THREE.CylinderGeometry(0.38, 0.38, 0.09, 8);
    guard.rotateX(Math.PI / 2);
    guard.translate(0, -2.85, 1.05);
    push(guard);

    const bladeParts: THREE.BufferGeometry[] = [];
    const segs = 12;
    const len = 6.2;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const z = 1.08 + u * len;
      const curveY = -2.85 + u * u * 0.85;
      const w = (1 - u * 0.72) * (u > 0.88 ? (1 - u) / 0.12 : 1) * 0.34;
      const spineW = 0.065 * (1 - u * 0.65);
      // 4 verts per cross section: spine, sharp edge, left flat, right flat
      pos.push(
        0, curveY + w, z,
        0, curveY - w, z,
        spineW, curveY + w * 0.1, z,
        -spineW, curveY + w * 0.1, z,
      );
      uv.push(u, 1, u, 0, u, 0.5, u, 0.5);
      if (i < segs) {
        const b = i * 4;
        const n = b + 4;
        idx.push(b, b + 2, n, n, b + 2, n + 2, b + 2, b + 1, n + 2, n + 2, b + 1, n + 1);
        idx.push(b, n, b + 3, n, n + 3, b + 3, b + 3, n + 3, b + 1, n + 3, n + 1, b + 1);
      }
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    bg.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    bg.setIndex(idx);
    bg.computeVertexNormals();
    bladeParts.push(bg);
    bladeGeo = bladeParts[0];
  }

  return { arm: mergeGeometries(parts)!, blade: bladeGeo };
}

/** Build a sleek jagged flame-sheath cone for each fiery fist. */
function buildFistFlame() {
  const g = new THREE.ConeGeometry(0.105, 0.34, 10, 4, true);
  g.translate(0, 0.14, 0);
  return g;
}

export class FireFX {
  readonly group = new THREE.Group();
  private uTime = { value: 0 };

  // 1. Always-active Fiery Fists — uAnt flares them up while the punch is winding up
  private fistL: THREE.Group;
  private fistR: THREE.Group;
  private fistU = { uTime: this.uTime, uPower: { value: 0 }, uAnt: { value: 0 } };

  // 2. Solar Kamehameha (charge orb + 3-layer volumetric beam + energy rings)
  private beamGroup = new THREE.Group();
  private chargeOrb: THREE.Mesh;
  private chargeU = { uTime: this.uTime, uAmt: { value: 0 } };
  private beamRoot = new THREE.Group();
  private beamCore: THREE.Mesh;
  private beamMantle: THREE.Mesh;
  private beamFlare: THREE.Mesh;
  private beamRings: THREE.Mesh[] = [];
  private beamU = { uTime: this.uTime, uPower: { value: 0 }, uAge: { value: 0 } };
  private beamActive = 0;
  private beamDur = 0.85;
  private beamLen = 28;

  // 3. Colossal Crimson Susanoo
  private susGroup = new THREE.Group();
  private susArmR = new THREE.Group();
  private susArmL = new THREE.Group();
  private susU = { uTime: this.uTime, uAlpha: { value: 0 } };
  private susBladeU = { uTime: this.uTime, uAlpha: { value: 0 } };
  private susEyeMat: THREE.MeshBasicMaterial;
  private susActive = false;
  private susT = 0;
  private susDur = 1.95;
  private susOrigin = new THREE.Vector3();
  private susYaw = 0;

  // 4. Sweeping blade slash wave meshes
  private slashes: ActiveSlash[] = [];

  // 5. Volumetric 3D Fire Pillars — three nested shells: wispy veil, rolling mid-fire, white-hot bore
  private pillars: ActivePillar[] = [];

  // 6. 3D Blazing Fireballs & Meteors (synced directly to live world projectiles)
  private orbs: Orb[] = [];
  private orbOuterMat: THREE.ShaderMaterial;
  private orbMidMat: THREE.ShaderMaterial;
  private orbCoreMat: THREE.ShaderMaterial;

  // 7. Expanding 3D Fire Blast Domes
  private domes: ActiveDome[] = [];

  // 8. Instant Transmission Z-vanish warp streaks
  private warps: ActiveWarp[] = [];

  private time = 0;
  private tmpQ = new THREE.Quaternion();
  private tmpQb = new THREE.Quaternion();
  private tmpV = new THREE.Vector3();
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpUp = new THREE.Vector3(0, 1, 0);

  constructor() {
    /* ---------- 1. Fiery Fists ---------- */
    const fistMat = new THREE.ShaderMaterial({
      uniforms: this.fistU,
      ...ADD,
      vertexShader: /* glsl */ `
uniform float uTime, uPower, uAnt;
varying vec2 vUv;
${FIRE_GLSL}
void main(){
  vUv = uv;
  vec3 p = position;
  float h = clamp(uv.y, 0., 1.);
  float n = fn(vec3(p.x*10., p.y*8. - uTime*12., p.z*10.));
  // the sheath stretches and claws outward as the blow is wound up
  float ant = 1. + uAnt*(.9 + .5*sin(uTime*34.));
  p.xz *= (1. + h*(.45 + .55*n) * (.7 + .5*uPower)) * (1. + uAnt*h*.5);
  p.y *= ant;
  p.x += sin(uTime*16. + p.y*14.) * .04 * h;
  p.z += cos(uTime*14. + p.y*12.) * .04 * h;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
}`,
      fragmentShader: /* glsl */ `
uniform float uTime, uPower, uAnt;
varying vec2 vUv;
${FIRE_GLSL}
void main(){
  float h = vUv.y;
  // rising turbulence, hottest and densest down at the knuckles
  float n = fireN(vec3(vUv.x*7., h*4.2, 1.7), uTime, 2.4, 1.15);
  float core = 1. - h;
  float temp = clamp(.14 + core*.62 + (n-.42)*.95 + uAnt*.28 + uPower*.12, 0., 1.);
  // ragged tongue mask torn by the turbulence
  float mask = smoothstep(.02, .2, h) * smoothstep(1.05, .22, h + (n-.5)*.9);
  vec3 col = fireT(temp);
  float flick = .8 + .25*sin(uTime*27. + n*11.);
  gl_FragColor = vec4(col * mask * (1. + uPower*.9 + uAnt*1.1) * (.5 + core*1.1) * flick, 1.);
}`,
    });
    const makeFist = () => {
      const g = new THREE.Group();
      const outer = new THREE.Mesh(buildFistFlame(), fistMat);
      const inner = new THREE.Mesh(new THREE.IcosahedronGeometry(0.075, 1), fistMat);
      inner.position.y = 0.02;
      g.add(outer, inner);
      g.visible = false;
      g.renderOrder = 5;
      this.group.add(g);
      return g;
    };
    this.fistL = makeFist();
    this.fistR = makeFist();

    /* ---------- 2. Solar Kamehameha ---------- */
    this.chargeOrb = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.24, 2),
      new THREE.ShaderMaterial({
        uniforms: this.chargeU,
        ...ADD,
        vertexShader: /* glsl */ `
uniform float uTime, uAmt;
varying vec3 vP, vN, vV;
${FIRE_GLSL}
void main(){
  vP = position;
  float n = fn(position*9. + vec3(uTime*8., -uTime*10., uTime*6.));
  vec3 p = position * (.4 + uAmt*.85) * (.85 + .32*n);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`,
        fragmentShader: /* glsl */ `
uniform float uTime, uAmt;
varying vec3 vP, vN, vV;
${FIRE_GLSL}
void main(){
  // optical path: looking through the middle of the orb passes through more plasma
  float body = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0., 1.), .6);
  float n = fireN(vP*7.5 + vec3(0., -uTime*2.2, 3.7), uTime, 2.2, 1.5);
  // boiling dark crust patches where the surface cools
  float crust = smoothstep(.46, .66, n);
  float temp = clamp(.3 + body*.52 + (n-.48)*.85, 0., 1.) * (1. - crust*.38);
  vec3 col = fireT(temp);
  float flick = .84 + .16*sin(uTime*24. + n*10.);
  gl_FragColor = vec4(col * (.7 + 2.3*uAmt) * (.4 + body*1.5) * flick, 1.);
}`,
      }),
    );
    this.chargeOrb.visible = false;
    this.chargeOrb.renderOrder = 6;
    this.group.add(this.chargeOrb);

    // Beam geometry points along +Z from z=0 to z=1 (scaled in Z to beamLen)
    const coreGeo = new THREE.CylinderGeometry(0.28, 0.24, 1, 14, 1, true);
    coreGeo.rotateX(Math.PI / 2);
    coreGeo.translate(0, 0, 0.5);
    this.beamCore = new THREE.Mesh(
      coreGeo,
      new THREE.ShaderMaterial({
        uniforms: this.beamU,
        ...ADD,
        vertexShader: /* glsl */ `
uniform float uTime, uPower; varying vec2 vUv; varying float vRim;
void main(){
  vUv = uv;
  vec3 p = position;
  float flare = 1. + .22*sin(p.z*26. - uTime*48.) + smoothstep(.06, 0., p.z)*.35;
  p.xy *= flare * uPower;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vRim = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`,
        fragmentShader: /* glsl */ `
uniform float uTime, uPower; varying vec2 vUv; varying float vRim;
${FIRE_GLSL}
void main(){
  float endFade = smoothstep(0., .03, vUv.y) * smoothstep(1., .86, vUv.y);
  // dense plasma down the bore: white-hot heart, amber skin, dark silhouette edge
  float body = pow(clamp(vRim, 0., 1.), .8);
  float n = fn(vec3(vUv.x*9., vUv.y*60. - uTime*26., 4.1));
  vec3 col = fireT(clamp(.62 + body*.38 + (n-.5)*.22, 0., 1.));
  gl_FragColor = vec4(col * (1.7 + 3.4*body) * uPower * endFade, 1.);
}`,
      }),
    );

    const mantleGeo = new THREE.CylinderGeometry(1.05, 0.65, 1, 18, 12, true);
    mantleGeo.rotateX(Math.PI / 2);
    mantleGeo.translate(0, 0, 0.5);
    this.beamMantle = new THREE.Mesh(
      mantleGeo,
      new THREE.ShaderMaterial({
        uniforms: this.beamU,
        ...ADD,
        vertexShader: /* glsl */ `
uniform float uTime, uPower; varying vec2 vUv; varying float vBody;
${FIRE_GLSL}
void main(){
  vUv = uv;
  vec3 p = position;
  float ang = atan(p.y, p.x);
  float helix = sin(ang*3. + p.z*16. - uTime*32.);
  float n = fn(vec3(cos(ang)*2., sin(ang)*2., p.z*10. - uTime*24.));
  p.xy *= (.82 + .32*n + .16*helix) * uPower;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vBody = pow(clamp(abs(dot(normalize(normalMatrix*normal), normalize(-mv.xyz))), 0., 1.), .55);
  gl_Position = projectionMatrix * mv;
}`,
        fragmentShader: /* glsl */ `
uniform float uTime, uPower; varying vec2 vUv; varying float vBody;
${FIRE_GLSL}
void main(){
  float n = fireN2(vec3(vUv.x*6. + vUv.y*5., vUv.y*16., 3.1), uTime, 7.5);
  float endFade = smoothstep(0., .04, vUv.y) * smoothstep(1., .8, vUv.y);
  // dark helical grooves carve the mantle into twisting flame ropes instead of a glow tube
  float rope = sin((vUv.x*9. + vUv.y*4. - uTime*20.)*3.14159)*.5+.5;
  float groove = .42 + .58*rope;
  float temp = clamp(.34 + vBody*.42 + (n-.5)*.8, 0., 1.);
  vec3 col = fireT(temp);
  gl_FragColor = vec4(col * vBody * groove * (.55 + n*.55) * .95 * uPower * endFade, 1.);
}`,
      }),
    );

    const flareGeo = new THREE.IcosahedronGeometry(0.45, 2);
    this.beamFlare = new THREE.Mesh(flareGeo, this.beamCore.material as THREE.ShaderMaterial);
    this.beamFlare.position.z = 0.25;

    const ringGeo = new THREE.TorusGeometry(1.18, 0.1, 6, 20);
    const ringMat = new THREE.ShaderMaterial({
      uniforms: this.beamU,
      ...ADD,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
      fragmentShader: `uniform float uPower; void main(){ gl_FragColor = vec4(vec3(1.,.42,.06) * 1.9 * uPower, 1.); }`,
    });
    for (let i = 0; i < 6; i++) {
      const rm = new THREE.Mesh(ringGeo, ringMat);
      this.beamRings.push(rm);
      this.beamRoot.add(rm);
    }
    this.beamRoot.add(this.beamCore, this.beamMantle, this.beamFlare);
    this.beamRoot.visible = false;
    this.beamRoot.renderOrder = 6;
    this.beamGroup.add(this.beamRoot);
    this.group.add(this.beamGroup);

    /* ---------- 3. Colossal Crimson Susanoo ---------- */
    const susBody = buildSusanooBody();
    const susRight = buildSusanooArm(true);
    const susLeft = buildSusanooArm(false);

    const susMat = new THREE.ShaderMaterial({
      uniforms: this.susU,
      ...ADD,
      vertexShader: /* glsl */ `
uniform float uTime, uAlpha;
varying vec3 vN, vV, vW; varying float vY;
${FIRE_GLSL}
void main(){
  vec3 p = position;
  float n = fn(p*2.6 + vec3(0., -uTime*5.2, uTime*1.8));
  p += normal * (n - .45) * .09;
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vY = p.y;
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - w.xyz);
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */ `
uniform float uTime, uAlpha;
varying vec3 vN, vV, vW; varying float vY;
${FIRE_GLSL}
void main(){
  float rim = 1. - abs(dot(normalize(vN), normalize(vV)));
  float n = fireN2(vW*vec3(1.5, 1.0, 1.5) + vec3(0., -uTime*4.2, uTime*.9), uTime, 3.2);
  // spectral crimson armor: ember ramp kept away from white so ribs and horns stay readable
  float f = (.2 + pow(rim, 1.7)*1.1) * (.42 + .8*n);
  float temp = clamp(.2 + n*.4 + rim*.22, 0., .8);
  vec3 col = mix(vec3(.66,.03,.006), fireT(temp), .72);
  float fadeY = smoothstep(-.2, .9, vY);
  gl_FragColor = vec4(col * f * uAlpha * .95 * fadeY, 1.);
}`,
    });

    const bladeMat = new THREE.ShaderMaterial({
      uniforms: this.susBladeU,
      ...ADD,
      vertexShader: /* glsl */ `
varying vec2 vUv; varying vec3 vW;
void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
uniform float uTime, uAlpha; varying vec2 vUv; varying vec3 vW;
${FIRE_GLSL}
void main(){
  // the sharp edge (vUv.y = 0) burns white-hot; the spine smokes crimson
  float edge = smoothstep(.62, .0, vUv.y);
  float n = fireN2(vec3(vUv.x*12., vUv.y*4., 7.7), uTime, 6.5);
  float temp = clamp(.4 + edge*.52 + (n-.5)*.5, 0., 1.);
  vec3 col = fireT(temp);
  gl_FragColor = vec4(col * (.65 + edge*1.7 + n*.4) * uAlpha * 1.7, 1.);
}`,
    });

    this.susEyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.0, 1.1), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const bodyMesh = new THREE.Mesh(susBody.body, susMat);
    const eyeMesh = new THREE.Mesh(susBody.eyes, this.susEyeMat);
    this.susArmR.position.set(-1.55, 3.05, 0.05);
    this.susArmR.add(new THREE.Mesh(susRight.arm, susMat));
    if (susRight.blade) this.susArmR.add(new THREE.Mesh(susRight.blade, bladeMat));
    this.susArmL.position.set(1.55, 3.05, 0.05);
    this.susArmL.add(new THREE.Mesh(susLeft.arm, susMat));
    this.susGroup.add(bodyMesh, eyeMesh, this.susArmR, this.susArmL);
    this.susGroup.traverse((o) => {
      o.frustumCulled = false;
      o.renderOrder = 5;
    });
    this.susGroup.visible = false;
    this.group.add(this.susGroup);

    /* ---------- 4. Colossal Sweeping Flame Slash Waves ---------- */
    const slashGeo = new THREE.RingGeometry(2.2, 7.6, 28, 2, -Math.PI * 0.62, Math.PI * 1.24);
    slashGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uTime: this.uTime, uL: { value: 1 } },
        ...ADD,
        vertexShader: /* glsl */ `
varying vec2 vP;
void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: /* glsl */ `
uniform float uTime, uL; varying vec2 vP;
${FIRE_GLSL}
void main(){
  float r = (length(vP) - 2.2) / 5.4;
  float a = atan(vP.x, vP.y);
  float n = fireN(vec3(a*3.4, r*5.5, uL*4.), uTime, 5.5, 1.3);
  float arc = smoothstep(0., .17, r) * smoothstep(1., .3, r - (n-.5)*.3) * smoothstep(2.0, 1.3, abs(a));
  float edge = smoothstep(.2, .0, abs(r - .74));
  float temp = clamp(.28 + edge*.6 + n*.34 - uL*.28, 0., 1.);
  vec3 col = fireT(temp);
  gl_FragColor = vec4(col * (arc*.9 + edge*2.) * pow(max(1.-uL, 0.), 1.1) * 1.8, 1.);
}`,
      });
      const mesh = new THREE.Mesh(slashGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      this.group.add(mesh);
      this.slashes.push({ mesh, mat, t0: -10, dur: 0.55 });
    }

    /* ---------- 5. Volumetric 3D Fire Pillars ---------- */
    const pillarGeo = new THREE.CylinderGeometry(1.15, 0.72, 1, 14, 10, true);
    pillarGeo.translate(0, 0.5, 0);
    const pillarShell = (uL: { value: number }, uH: { value: number }, s: { rad: number; adv: number; warp: number; bias: number; gain: number }) =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: this.uTime, uL, uH,
          uRad: { value: s.rad }, uAdv: { value: s.adv }, uWarp: { value: s.warp }, uBias: { value: s.bias }, uGain: { value: s.gain },
        },
        ...ADD,
        vertexShader: /* glsl */ `
uniform float uTime, uL, uRad, uAdv;
varying vec2 vUv; varying float vBody;
${FIRE_GLSL}
void main(){
  vUv = uv;
  vec3 p = position;
  float ang = atan(p.z, p.x);
  float twist = ang + p.y*4.2 - uTime*(4. + uAdv*.55);
  float n = fn(vec3(cos(twist)*1.8, p.y*5. - uTime*uAdv*.5, sin(twist)*1.8));
  float grow = smoothstep(0., .18, uL);
  p.y *= grow;
  p.xz *= uRad * (.58 + .55*n + .3*max(p.y, 0.)) * (1. + uL*.3);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vBody = pow(clamp(abs(dot(normalize(normalMatrix*normal), normalize(-mv.xyz))), 0., 1.), .55);
  gl_Position = projectionMatrix * mv;
}`,
        fragmentShader: /* glsl */ `
uniform float uTime, uL, uH, uAdv, uWarp, uBias, uGain;
varying vec2 vUv; varying float vBody;
${FIRE_GLSL}
void main(){
  // world-scaled column of flame: constant density and rise speed whatever the height
  float n = fireN2(vec3(vUv.x*6. + vUv.y*2.2, vUv.y*uH*.9, 2.31), uTime, uAdv);
  float mask = smoothstep(0., .1, vUv.y) * smoothstep(1.05, .22, vUv.y + (n-.5)*.55);
  float fade = smoothstep(0., .12, uL) * pow(max(1.-uL, 0.), 1.15);
  float temp = clamp(uBias + (1.-vUv.y)*.4 + (n-.45)*.85 + vBody*.18, 0., 1.);
  vec3 col = fireT(temp);
  float flick = .82 + .18*sin(uTime*21. + n*9.);
  gl_FragColor = vec4(col * mask * fade * uGain * (.45 + vBody*.95) * flick, 1.);
}`,
      });
    for (let i = 0; i < 8; i++) {
      const uL = { value: 1 };
      const uH = { value: 7 };
      const root = new THREE.Group();
      for (const s of [
        { rad: 0.95, adv: 3.2, warp: 1.7, bias: 0.1, gain: 0.5 },
        { rad: 0.62, adv: 6.0, warp: 1.3, bias: 0.28, gain: 0.95 },
        { rad: 0.32, adv: 9.5, warp: 0.9, bias: 0.46, gain: 1.75 },
      ]) {
        const mesh = new THREE.Mesh(pillarGeo, pillarShell(uL, uH, s));
        mesh.frustumCulled = false;
        mesh.renderOrder = 5;
        root.add(mesh);
      }
      root.visible = false;
      this.group.add(root);
      this.pillars.push({ root, uL, uH, t0: -10, dur: 1, maxR: 1.5, maxH: 7 });
    }

    /* ---------- 6. 3D Blazing Fireballs & Meteors ---------- */
    const orbGeo = new THREE.IcosahedronGeometry(0.45, 2);
    const orbCoreGeo = new THREE.PlaneGeometry(1, 1);
    const orbShellMat = (k: number, bias: number, gain: number) =>
      new THREE.ShaderMaterial({
        uniforms: { uTime: this.uTime, uK: { value: k }, uBias: { value: bias }, uGain: { value: gain } },
        ...ADD,
        vertexShader: /* glsl */ `
uniform float uTime;
varying vec3 vN, vV, vW;
${FIRE_GLSL}
void main(){
  vec3 p = position;
  float n = fn(position*6. + vec3(0., -uTime*10., uTime*7.));
  p *= .88 + .3*n;
  vec4 w4 = modelMatrix * vec4(p, 1.);
  vW = w4.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - vW);
  gl_Position = projectionMatrix * viewMatrix * w4;
}`,
        fragmentShader: /* glsl */ `
uniform float uTime, uK, uBias, uGain;
varying vec3 vN, vV, vW;
${FIRE_GLSL}
void main(){
  // the flame field stays put in the world: the ball swims through its own fire
  float body = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0., 1.), uK);
  float n = fireN(vW*3.4 + vec3(0., -uTime*2.6, uTime*1.2), uTime, 2.2, 1.55);
  float crust = smoothstep(.45, .68, n);
  float temp = clamp(uBias + body*.5 + (n-.48)*.85, 0., 1.) * (1. - crust*.4);
  vec3 col = fireT(temp);
  gl_FragColor = vec4(col * uGain * (.5 + body*1.25), 1.);
}`,
      });
    this.orbOuterMat = orbShellMat(0.55, 0.2, 1.15);
    this.orbMidMat = orbShellMat(0.5, 0.34, 1.5);
    this.orbCoreMat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uTime },
      ...ADD,
      vertexShader: `varying vec2 vQ; void main(){ vQ = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: /* glsl */ `
uniform float uTime; varying vec2 vQ;
${FIRE_GLSL}
void main(){
  float r = length(vQ) * 2.;
  float n = fn(vec3(vQ*6., uTime*7.));
  float hot = smoothstep(1., .1, r + (n-.5)*.24);
  gl_FragColor = vec4(fireT(.8 + .2*n) * hot * 3.4, 1.);
}`,
    });
    for (let i = 0; i < 16; i++) {
      const root = new THREE.Group();
      const outer = new THREE.Mesh(orbGeo, this.orbOuterMat);
      const mid = new THREE.Mesh(orbGeo, this.orbMidMat);
      mid.scale.setScalar(0.82);
      const core = new THREE.Mesh(orbCoreGeo, this.orbCoreMat);
      core.scale.setScalar(0.52);
      for (const m of [outer, mid, core]) {
        m.frustumCulled = false;
        m.renderOrder = 5;
      }
      root.add(outer, mid, core);
      root.visible = false;
      this.group.add(root);
      this.orbs.push({ root, outer, mid, core, prev: new THREE.Vector3(), fresh: true });
    }

    /* ---------- 7. Expanding 3D Fire Blast Domes ---------- */
    const domeGeo = new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
    const domeShellMat = (uL: { value: number }, bias: number, gain: number) =>
      new THREE.ShaderMaterial({
        uniforms: { uTime: this.uTime, uL, uBias: { value: bias }, uGain: { value: gain } },
        ...ADD,
        vertexShader: /* glsl */ `
varying vec3 vN, vV, vP;
void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: /* glsl */ `
uniform float uTime, uL, uBias, uGain; varying vec3 vN, vV, vP;
${FIRE_GLSL}
void main(){
  float rim = 1. - abs(dot(normalize(vN), normalize(vV)));
  float body = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0., 1.), .6);
  float n = fireN2(vP*4.2 + vec3(0., -uTime*8., uL*5.), uTime, 6.5);
  // the blast front tears open noise-driven gaps as it expands
  float hole = smoothstep(uL*1.02 - .22, uL*1.02 + .2, n);
  float temp = clamp(uBias + .18 + rim*.4 + n*.4 - uL*.32, 0., 1.);
  vec3 col = fireT(temp);
  gl_FragColor = vec4(col * (.25 + body*1.35) * hole * pow(max(1.-uL, 0.), 1.15) * uGain, 1.);
}`,
      });
    for (let i = 0; i < 8; i++) {
      const uL = { value: 1 };
      const root = new THREE.Group();
      const outer = new THREE.Mesh(domeGeo, domeShellMat(uL, 0, 1.55));
      const inner = new THREE.Mesh(domeGeo, domeShellMat(uL, 0.3, 2.3));
      inner.scale.setScalar(0.68);
      for (const m of [outer, inner]) {
        m.frustumCulled = false;
        m.renderOrder = 5;
      }
      root.add(outer, inner);
      root.visible = false;
      this.group.add(root);
      this.domes.push({ root, uL, t0: -10, dur: 0.55, maxR: 3 });
    }

    /* ---------- 8. Instant Transmission Warp Streaks ---------- */
    const warpGeo = new THREE.CylinderGeometry(0.18, 0.05, 1, 8, 1, true);
    warpGeo.rotateX(Math.PI / 2);
    warpGeo.translate(0, 0, 0.5);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uL: { value: 1 } },
        ...ADD,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: /* glsl */ `
uniform float uL; varying vec2 vUv;
void main(){
  float streak = smoothstep(0., .15, vUv.y) * smoothstep(1., .2, vUv.y);
  float pulse = pow(max(1. - uL, 0.), 1.8);
  vec3 col = mix(vec3(.45, .88, 1.), vec3(1., .95, .75), smoothstep(.3, .9, 1.-uL));
  gl_FragColor = vec4(col * streak * pulse * 4.2, 1.);
}`,
      });
      const mesh = new THREE.Mesh(warpGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      this.group.add(mesh);
      this.warps.push({ mesh, mat, t0: -10, dur: 0.28 });
    }
  }

  /* ---------------- triggers ---------------- */

  triggerBeam(from: THREE.Vector3, dir: THREE.Vector3, length: number, dur = 0.85) {
    this.beamActive = dur;
    this.beamDur = dur;
    this.beamLen = length;
    this.beamRoot.visible = true;
    this.beamRoot.position.copy(from);
    this.tmpV.copy(dir).normalize();
    this.tmpQ.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.tmpV);
    this.beamRoot.quaternion.copy(this.tmpQ);
    this.beamCore.scale.set(1, 1, length);
    this.beamMantle.scale.set(1, 1, length);
  }

  triggerSusanoo(origin: THREE.Vector3, yaw: number) {
    this.susActive = true;
    this.susT = 0;
    this.susOrigin.copy(origin);
    this.susYaw = yaw;
    this.susGroup.visible = true;
    this.susGroup.position.copy(origin);
    this.susGroup.rotation.set(0, yaw, 0);
  }

  spawnSlash(at: THREE.Vector3, yaw: number, tilt = 0.2, scale = 1, dur = 0.55) {
    const slot = this.slashes.reduce((a, b) => (a.t0 < b.t0 ? a : b));
    slot.t0 = this.time;
    slot.dur = dur;
    slot.mesh.visible = true;
    slot.mesh.position.set(at.x, at.y + 1.35, at.z);
    slot.mesh.rotation.set(tilt, yaw, 0);
    slot.mesh.scale.setScalar(scale);
  }

  spawnPillar(at: THREE.Vector3, radius = 1.6, height = 7.5, dur = 1.05) {
    const slot = this.pillars.reduce((a, b) => (a.t0 < b.t0 ? a : b));
    slot.t0 = this.time;
    slot.dur = dur;
    slot.maxR = radius;
    slot.maxH = height;
    slot.uH.value = height;
    slot.root.visible = true;
    slot.root.position.set(at.x, 0, at.z);
    slot.root.scale.set(radius, height, radius);
  }

  spawnDome(at: THREE.Vector3, radius = 3.0, dur = 0.52) {
    const slot = this.domes.reduce((a, b) => (a.t0 < b.t0 ? a : b));
    slot.t0 = this.time;
    slot.dur = dur;
    slot.maxR = radius;
    slot.root.visible = true;
    slot.root.position.set(at.x, Math.max(0.05, at.y), at.z);
  }

  spawnWarp(from: THREE.Vector3, to: THREE.Vector3) {
    const slot = this.warps.reduce((a, b) => (a.t0 < b.t0 ? a : b));
    slot.t0 = this.time;
    slot.dur = 0.28;
    const f = from.clone().setY(from.y + 1.1);
    const t = to.clone().setY(to.y + 1.1);
    const d = t.clone().sub(f);
    const len = Math.max(0.4, d.length());
    slot.mesh.visible = true;
    slot.mesh.position.copy(f);
    slot.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize());
    slot.mesh.scale.set(1, 1, len);
  }

  /* ---------------- per-frame update ---------------- */

  /** wind-up flare 0..1, driven by the game just before a heavy blow lands */
  setAnticipation(v: number) {
    this.fistU.uAnt.value += (v - this.fistU.uAnt.value) * 0.4;
  }

  update(
    dt: number,
    now: number,
    rage: number,
    fistLPos: THREE.Vector3,
    fistRPos: THREE.Vector3,
    foreLDir: THREE.Vector3,
    foreRDir: THREE.Vector3,
    charging: number,
    chargePos: THREE.Vector3,
    projectiles: { pos: THREE.Vector3; kind: string; power: number }[],
    firstPerson = false,
    camera?: THREE.PerspectiveCamera,
  ) {
    this.time += dt;
    this.uTime.value = now;

    // 1. Always-active Fiery Fists (sleeker in First-Person so they look awesome without blocking sight)
    const fistsOn = rage > 0.04;
    this.fistL.visible = fistsOn;
    this.fistR.visible = fistsOn;
    if (fistsOn) {
      this.fistU.uPower.value = rage;
      this.fistU.uAnt.value *= Math.exp(-dt * 9);
      const sc = firstPerson ? 0.52 : 1.0;
      this.fistL.scale.setScalar(sc);
      this.fistR.scale.setScalar(sc);
      this.fistL.position.copy(fistLPos);
      this.fistL.quaternion.setFromUnitVectors(this.tmpUp, this.tmpV.copy(foreLDir).lerp(this.tmpUp, 0.55).normalize());
      this.fistR.position.copy(fistRPos);
      this.fistR.quaternion.setFromUnitVectors(this.tmpUp, this.tmpV.copy(foreRDir).lerp(this.tmpUp, 0.55).normalize());
    }

    // 2. Kamehameha charge sphere & volumetric beam
    this.chargeOrb.visible = charging > 0.02;
    if (this.chargeOrb.visible) {
      this.chargeOrb.position.copy(chargePos);
      this.chargeU.uAmt.value = charging;
      this.chargeOrb.rotation.y = now * 6;
      this.chargeOrb.rotation.x = now * 4.5;
    }

    if (this.beamActive > 0) {
      this.beamActive = Math.max(0, this.beamActive - dt);
      const u = 1 - this.beamActive / this.beamDur;
      // Fast snap to full width, sustained roar, crisp taper out
      const env = THREE.MathUtils.smoothstep(u, 0, 0.08) * (1 - THREE.MathUtils.smoothstep(u, 0.65, 1));
      this.beamU.uPower.value = env;
      this.beamU.uAge.value = u;
      this.beamRings.forEach((rm, i) => {
        const z = ((u * 2.4 + i / 6) % 1) * this.beamLen;
        rm.position.z = z;
        const sc = (0.7 + (z / this.beamLen) * 0.9) * env;
        rm.scale.setScalar(sc);
      });
      this.beamRoot.visible = this.beamActive > 0;
    }

    // 3. Colossal Crimson Susanoo choreography
    if (this.susActive) {
      this.susT += dt;
      const t = this.susT;
      if (t >= this.susDur) {
        this.susActive = false;
        this.susGroup.visible = false;
      } else {
        const fadeIn = THREE.MathUtils.smoothstep(t, 0, 0.35);
        const fadeOut = 1 - THREE.MathUtils.smoothstep(t, 1.4, this.susDur);
        const alpha = fadeIn * fadeOut;
        this.susU.uAlpha.value = alpha;
        this.susBladeU.uAlpha.value = alpha * THREE.MathUtils.smoothstep(t, 0.2, 0.55);
        this.susEyeMat.opacity = alpha;
        // Rise out of the earth, hover menacingly behind Celadon
        const rise = THREE.MathUtils.smoothstep(t, 0, 0.45);
        this.susGroup.position.set(
          this.susOrigin.x - Math.sin(this.susYaw) * 0.9,
          -2.4 + rise * 2.6 + Math.sin(t * 4) * 0.08,
          this.susOrigin.z - Math.cos(this.susYaw) * 0.9,
        );
        // Right arm (with colossal odachi): raise high overhead (0.35..0.92), cleave hard (0.92..1.14), follow through
        if (t < 0.92) {
          const u = THREE.MathUtils.smoothstep(t, 0.25, 0.9);
          this.susArmR.rotation.set(-2.5 * u, -0.4 * u, -0.55 * u);
          this.susArmL.rotation.set(-0.6 * u, 0.4 * u, 0.65 * u);
        } else {
          const sw = THREE.MathUtils.smoothstep(t, 0.92, 1.14);
          this.susArmR.rotation.set(-2.5 + sw * 3.15, -0.4 + sw * 1.65, -0.55 + sw * 1.1);
          this.susArmL.rotation.set(-0.6 + sw * 0.4, 0.4 - sw * 0.5, 0.65 + sw * 0.3);
        }
      }
    }

    // 4. Sweeping blade slash waves
    for (const s of this.slashes) {
      if (!s.mesh.visible) continue;
      const u = (this.time - s.t0) / s.dur;
      if (u >= 1) s.mesh.visible = false;
      else {
        s.mat.uniforms.uL.value = u;
        const sc = 0.65 + u * 1.15;
        s.mesh.scale.set(sc, sc, sc);
      }
    }

    // 5. Volumetric Fire Pillars
    for (const p of this.pillars) {
      if (!p.root.visible) continue;
      const u = (this.time - p.t0) / p.dur;
      if (u >= 1) p.root.visible = false;
      else {
        p.uL.value = u;
        p.root.scale.set(p.maxR, p.maxH, p.maxR);
      }
    }

    // 6. Live 3D Fireballs & Meteors
    let oi = 0;
    for (const pr of projectiles) {
      if (pr.kind === "crescent" || oi >= this.orbs.length) continue;
      const o = this.orbs[oi++];
      o.root.visible = true;
      o.root.position.copy(pr.pos);
      const sc = (pr.kind === "meteor" ? 1.35 : 0.72) * (0.75 + pr.power * 0.35);
      o.root.scale.setScalar(sc);
      if (camera) o.root.quaternion.copy(camera.quaternion);
      // stretch along the screen-space velocity: fast fireballs tear through the air
      this.tmpA.copy(pr.pos).sub(o.prev);
      const sp = this.tmpA.length();
      if (o.fresh || sp > 6) {
        this.tmpA.set(0, 0, 0);
        o.fresh = false;
      }
      o.prev.copy(pr.pos);
      if (camera && sp > 0.0015) {
        this.tmpB.copy(this.tmpA).applyQuaternion(this.tmpQb.copy(camera.quaternion).invert());
        const ang = Math.atan2(this.tmpB.y, this.tmpB.x);
        const s = 1 + Math.min(sp * 2.6, 0.8);
        o.outer.rotation.z = ang;
        o.outer.scale.set(s, 1 / Math.sqrt(s), 1);
        const s2 = 1 + (s - 1) * 0.6;
        o.mid.rotation.z = ang;
        o.mid.scale.set(0.82 * s2, 0.82 / Math.sqrt(s2), 0.82);
      } else {
        o.outer.rotation.z = 0;
        o.outer.scale.set(1, 1, 1);
        o.mid.rotation.z = 0;
        o.mid.scale.set(0.82, 0.82, 0.82);
      }
    }
    for (; oi < this.orbs.length; oi++) this.orbs[oi].root.visible = false;

    // 7. Expanding 3D Blast Domes
    for (const d of this.domes) {
      if (!d.root.visible) continue;
      const u = (this.time - d.t0) / d.dur;
      if (u >= 1) d.root.visible = false;
      else {
        d.uL.value = u;
        const sc = d.maxR * (0.2 + 0.8 * (1 - Math.pow(1 - u, 3)));
        d.root.scale.set(sc, sc * 0.85, sc);
      }
    }

    // 8. Instant Transmission Warp Streaks
    for (const w of this.warps) {
      if (!w.mesh.visible) continue;
      const u = (this.time - w.t0) / w.dur;
      if (u >= 1) w.mesh.visible = false;
      else w.mat.uniforms.uL.value = u;
    }
  }
}
