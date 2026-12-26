import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Volumetric 3D fire effects for Fiery Rage, Solar Kamehameha, Crimson Susanoo,
 * Fire Pillars, Blazing Fireballs/Meteors, and Instant Transmission.
 *
 * Everything is low-poly procedural geometry with fast procedural plasma shaders
 * and hidden (`visible = false`) whenever inactive, so calm combat pays zero cost.
 */

const FIRE_NOISE = /* glsl */ `
float fh(vec3 p){ p = fract(p*.3183099+.1); p *= 17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float fn(vec3 x){
  vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(fh(i),fh(i+vec3(1,0,0)),f.x),mix(fh(i+vec3(0,1,0)),fh(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(fh(i+vec3(0,0,1)),fh(i+vec3(1,0,1)),f.x),mix(fh(i+vec3(0,1,1)),fh(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm2f(vec3 p){ return fn(p)*.65 + fn(p*2.15 + vec3(3.1,-1.7,2.3))*.35; }
vec3 fireRamp(float t){
  // Rich, saturated magma-crimson -> vivid flame-orange -> bright gold -> tight white-hot core
  vec3 c = mix(vec3(.42,.02,.004), vec3(.95,.18,.015), smoothstep(.05,.48,t));
  c = mix(c, vec3(1.,.55,.06), smoothstep(.48,.82,t));
  return mix(c, vec3(1.,.94,.65), smoothstep(.86,1.,t));
}
`;

const ADD = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide } as const;

interface ActivePillar { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t0: number; dur: number; maxR: number; maxH: number }
interface ActiveDome { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t0: number; dur: number; maxR: number }
interface ActiveSlash { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t0: number; dur: number }
interface ActiveWarp { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t0: number; dur: number }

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

  // 5. Volumetric 3D Fire Pillars
  private pillars: ActivePillar[] = [];

  // 6. 3D Blazing Fireballs & Meteors (synced directly to live world projectiles)
  private orbs: THREE.Mesh[] = [];
  private orbMat: THREE.ShaderMaterial;

  // 7. Expanding 3D Fire Blast Domes
  private domes: ActiveDome[] = [];

  // 8. Instant Transmission Z-vanish warp streaks
  private warps: ActiveWarp[] = [];

  private time = 0;
  private tmpQ = new THREE.Quaternion();
  private tmpV = new THREE.Vector3();
  private tmpUp = new THREE.Vector3(0, 1, 0);

  constructor() {
    /* ---------- 1. Fiery Fists ---------- */
    const fistMat = new THREE.ShaderMaterial({
      uniforms: this.fistU,
      ...ADD,
      vertexShader: /* glsl */ `
uniform float uTime, uPower, uAnt;
varying vec2 vUv; varying float vRim;
${FIRE_NOISE}
void main(){
  vUv = uv;
  vec3 p = position;
  float h = clamp(uv.y, 0., 1.);
  float n = fn(vec3(p.x*10., p.y*8. - uTime*12., p.z*10.));
  // the sheath stretches and claws outward as the blow is wound up
  float ant = 1. + uAnt*(.9 + .5*sin(uTime*34.));
  p.xz *= (1. + h*(.45 + .55*n) * (.7 + .5*uPower)) * (1. + uAnt*h*.5);
  p.y *= ant;
  p.x += sin(uTime*16. + p.y*14.) * .035 * h;
  p.z += cos(uTime*14. + p.y*12.) * .035 * h;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vec3 N = normalize(normalMatrix * normal);
  vRim = 1. - abs(dot(N, normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: /* glsl */ `
uniform float uTime, uPower, uAnt;
varying vec2 vUv; varying float vRim;
${FIRE_NOISE}
void main(){
  float h = vUv.y;
  float n = fbm2f(vec3(vUv.x*8., h*5.5 - uTime*9.5, uTime*1.8));
  float mask = smoothstep(.0, .2, h) * smoothstep(1., .18, h + (n-.5)*.7);
  float hot = clamp((1.-h)*.85 + n*.45 + vRim*.18 + uAnt*.25, 0., 1.);
  vec3 col = fireRamp(hot);
  gl_FragColor = vec4(col * mask * (.55 + uPower*.5 + uAnt*.75), 1.);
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
varying vec3 vN, vV, vP;
${FIRE_NOISE}
void main(){
  float n = fn(position*9. + vec3(uTime*8., -uTime*10., uTime*6.));
  vec3 p = position * (.4 + uAmt*.85) * (.85 + .32*n);
  vP = position;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`,
        fragmentShader: /* glsl */ `
uniform float uTime, uAmt;
varying vec3 vN, vV, vP;
${FIRE_NOISE}
void main(){
  float f = 1. - abs(dot(normalize(vN), normalize(vV)));
  float n = fbm2f(vP*7.5 + vec3(uTime*9., -uTime*11., 0.));
  // Bright white-gold core fading into deep crimson-orange corona at the rim
  vec3 col = fireRamp(clamp(.2 + (1.-f)*.72 + (n-.5)*.45, 0., 1.));
  gl_FragColor = vec4(col * (.75 + .95*uAmt) * (.45 + .55*(1.-f*.4)), 1.);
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
uniform float uPower; varying vec2 vUv; varying float vRim;
void main(){
  float endFade = smoothstep(0., .03, vUv.y) * smoothstep(1., .86, vUv.y);
  // a crisp white-gold heart with a burning orange skin — the beam's spine stays readable
  vec3 col = mix(vec3(1.,.62,.14), vec3(1.,.97,.85), smoothstep(.45, .95, vRim));
  gl_FragColor = vec4(col * (1.15 * uPower) * endFade, 1.);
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
uniform float uTime, uPower; varying vec2 vUv; varying float vRim;
${FIRE_NOISE}
void main(){
  vUv = uv;
  vec3 p = position;
  float ang = atan(p.y, p.x);
  float helix = sin(ang*3. + p.z*16. - uTime*32.);
  float n = fn(vec3(cos(ang)*2., sin(ang)*2., p.z*10. - uTime*24.));
  p.xy *= (.82 + .32*n + .16*helix) * uPower;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vRim = 1. - abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`,
        fragmentShader: /* glsl */ `
uniform float uTime, uPower; varying vec2 vUv; varying float vRim;
${FIRE_NOISE}
void main(){
  float n = fbm2f(vec3(vUv.x*6. + vUv.y*6., vUv.y*16. - uTime*26., uTime*3.));
  float endFade = smoothstep(0., .04, vUv.y) * smoothstep(1., .8, vUv.y);
  // dark helical grooves carve the mantle into twisting flame ropes instead of a glow tube
  float rope = sin((vUv.x*9. + vUv.y*4. - uTime*20.)*3.14159)*.5+.5;
  float groove = .45 + .55*rope;
  float spiral = smoothstep(.28, .82, n);
  float edge = .28 + .72*pow(vRim, 1.35);
  vec3 col = fireRamp(clamp(.1 + spiral*.7 + (1.-groove)*.15, 0., 1.));
  gl_FragColor = vec4(col * edge * groove * (.4 + spiral*.85) * .85 * uPower * endFade, 1.);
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
      fragmentShader: `uniform float uPower; void main(){ gl_FragColor = vec4(vec3(1.,.42,.06) * 1.15 * uPower, 1.); }`,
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
${FIRE_NOISE}
void main(){
  vec3 p = position;
  float n = fn(p*2.6 + vec3(0., -uTime*5.2, uTime*1.8));
  p += normal * (n - .45) * .085;
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vY = p.y;
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - w.xyz);
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */ `
uniform float uTime, uAlpha;
varying vec3 vN, vV, vW; varying float vY;
${FIRE_NOISE}
void main(){
  float rim = 1. - abs(dot(normalize(vN), normalize(vV)));
  float n = fbm2f(vW*vec3(1.5, 1.0, 1.5) + vec3(0., -uTime*4.2, uTime*.9));
  // Rich crimson-ember Susanoo armor so every rib, pauldron & horn stays crisp without whiteout
  float f = (.18 + pow(rim, 1.65) * 1.25) * (.5 + .75 * n);
  vec3 col = mix(vec3(.78, .05, .01), vec3(1., .36, .04), clamp(rim*.65 + n*.45, 0., 1.));
  col = mix(col, vec3(1., .76, .24), smoothstep(.8, 1.35, f));
  float fadeY = smoothstep(-.2, .9, vY);
  gl_FragColor = vec4(col * f * uAlpha * .72 * fadeY, 1.);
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
${FIRE_NOISE}
void main(){
  float n = fbm2f(vec3(vUv.x*10. - uTime*12., vUv.y*5., uTime*2.));
  float edge = smoothstep(.65, .0, vUv.y);
  vec3 col = fireRamp(clamp(.22 + edge*.68 + n*.25, 0., 1.));
  gl_FragColor = vec4(col * (.75 + edge*1.1) * uAlpha, 1.);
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
${FIRE_NOISE}
void main(){
  float r = (length(vP) - 2.2) / 5.4;
  float a = atan(vP.x, vP.y);
  float n = fbm2f(vec3(a*4., r*6. - uTime*10., uL*5.));
  float arc = smoothstep(0., .18, r) * smoothstep(1., .32, r - (n-.5)*.28) * smoothstep(2.0, 1.3, abs(a));
  float edge = smoothstep(.18, .0, abs(r - .72));
  vec3 col = fireRamp(clamp(.2 + edge*.7 + n*.3 - uL*.4, 0., 1.));
  gl_FragColor = vec4(col * (arc*.85 + edge*1.5) * pow(max(1.-uL, 0.), 1.15), 1.);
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
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uTime: this.uTime, uL: { value: 1 } },
        ...ADD,
        vertexShader: /* glsl */ `
uniform float uTime, uL; varying vec2 vUv; varying float vRim;
${FIRE_NOISE}
void main(){
  vUv = uv;
  vec3 p = position;
  float ang = atan(p.z, p.x);
  float twist = ang + p.y*4.5 - uTime*9.;
  float n = fn(vec3(cos(twist)*1.8, p.y*5. - uTime*10., sin(twist)*1.8));
  float grow = smoothstep(0., .18, uL);
  p.y *= grow;
  p.xz *= (.65 + .55*n + .25*p.y) * (1. + uL*.35);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vRim = 1. - abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`,
        fragmentShader: /* glsl */ `
uniform float uTime, uL; varying vec2 vUv; varying float vRim;
${FIRE_NOISE}
void main(){
  float n = fbm2f(vec3(vUv.x*6. + vUv.y*3., vUv.y*7. - uTime*12., uTime*2.));
  float mask = smoothstep(0., .1, vUv.y) * smoothstep(1., .22, vUv.y + (n-.5)*.45);
  float fade = smoothstep(0., .12, uL) * pow(max(1.-uL, 0.), 1.15);
  vec3 col = fireRamp(clamp(.16 + (1.-vUv.y)*.48 + n*.42 + vRim*.2, 0., 1.));
  gl_FragColor = vec4(col * mask * (.55 + vRim*.75) * .95 * fade, 1.);
}`,
      });
      const mesh = new THREE.Mesh(pillarGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.pillars.push({ mesh, mat, t0: -10, dur: 1, maxR: 1.5, maxH: 7 });
    }

    /* ---------- 6. 3D Blazing Fireballs & Meteors ---------- */
    const orbGeo = new THREE.IcosahedronGeometry(0.45, 2);
    this.orbMat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uTime },
      ...ADD,
      vertexShader: /* glsl */ `
uniform float uTime; varying vec3 vN, vV, vP;
${FIRE_NOISE}
void main(){
  vP = position;
  float n = fn(position*6. + vec3(0., -uTime*12., uTime*9.));
  vec3 p = position * (.82 + .42*n);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: /* glsl */ `
uniform float uTime; varying vec3 vN, vV, vP;
${FIRE_NOISE}
void main(){
  float f = 1. - abs(dot(normalize(vN), normalize(vV)));
  float n = fbm2f(vP*5. + vec3(uTime*8., -uTime*12., 0.));
  vec3 col = fireRamp(clamp(.22 + (1.-f)*.55 + n*.35, 0., 1.));
  gl_FragColor = vec4(col * (.95 + f*.65), 1.);
}`,
    });
    for (let i = 0; i < 16; i++) {
      const m = new THREE.Mesh(orbGeo, this.orbMat);
      m.visible = false;
      m.frustumCulled = false;
      m.renderOrder = 5;
      this.group.add(m);
      this.orbs.push(m);
    }

    /* ---------- 7. Expanding 3D Fire Blast Domes ---------- */
    const domeGeo = new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uTime: this.uTime, uL: { value: 1 } },
        ...ADD,
        vertexShader: /* glsl */ `
varying vec3 vN, vV, vP;
void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: /* glsl */ `
uniform float uTime, uL; varying vec3 vN, vV, vP;
${FIRE_NOISE}
void main(){
  float rim = 1. - abs(dot(normalize(vN), normalize(vV)));
  float n = fbm2f(vP*4.2 + vec3(0., -uTime*8., uL*5.));
  float hole = smoothstep(uL*.95 - .2, uL*.95 + .22, n);
  vec3 col = fireRamp(clamp(.15 + rim*.55 + n*.35 - uL*.35, 0., 1.));
  gl_FragColor = vec4(col * (.25 + pow(rim, 1.5)*1.2) * hole * pow(max(1.-uL, 0.), 1.2) * .85, 1.);
}`,
      });
      const mesh = new THREE.Mesh(domeGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.domes.push({ mesh, mat, t0: -10, dur: 0.55, maxR: 3 });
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
  gl_FragColor = vec4(col * streak * pulse * 3.8, 1.);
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
    slot.mesh.visible = true;
    slot.mesh.position.set(at.x, 0, at.z);
  }

  spawnDome(at: THREE.Vector3, radius = 3.0, dur = 0.52) {
    const slot = this.domes.reduce((a, b) => (a.t0 < b.t0 ? a : b));
    slot.t0 = this.time;
    slot.dur = dur;
    slot.maxR = radius;
    slot.mesh.visible = true;
    slot.mesh.position.set(at.x, Math.max(0.05, at.y), at.z);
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
      if (!p.mesh.visible) continue;
      const u = (this.time - p.t0) / p.dur;
      if (u >= 1) p.mesh.visible = false;
      else {
        p.mat.uniforms.uL.value = u;
        p.mesh.scale.set(p.maxR, p.maxH, p.maxR);
      }
    }

    // 6. Live 3D Fireballs & Meteors
    let oi = 0;
    for (const pr of projectiles) {
      if (pr.kind === "crescent" || oi >= this.orbs.length) continue;
      const m = this.orbs[oi++];
      m.visible = true;
      m.position.copy(pr.pos);
      const sc = (pr.kind === "meteor" ? 1.35 : 0.72) * (0.75 + pr.power * 0.35);
      m.scale.setScalar(sc);
      m.rotation.set(now * 6 + oi, now * 8, 0);
    }
    for (; oi < this.orbs.length; oi++) this.orbs[oi].visible = false;

    // 7. Expanding 3D Blast Domes
    for (const d of this.domes) {
      if (!d.mesh.visible) continue;
      const u = (this.time - d.t0) / d.dur;
      if (u >= 1) d.mesh.visible = false;
      else {
        d.mat.uniforms.uL.value = u;
        const sc = d.maxR * (0.2 + 0.8 * (1 - Math.pow(1 - u, 3)));
        d.mesh.scale.set(sc, sc * 0.85, sc);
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
