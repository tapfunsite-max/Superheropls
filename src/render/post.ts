import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";

/**
 * Mobile-tuned HDR post pipeline:
 *   scene (MSAA + conditional depth) → SSAO ½ → light shafts ¼ → 4-level ¼-res bloom → DOF ¼
 *   → composite (motion blur, haze, tone map, grade, anime impact frame) → FXAA/SMAA + sharpen
 *   (or straight to screen when AA and sharpen are off).
 */

export interface PostSettings {
  msaa: number;
  aa: "off" | "fxaa" | "smaa";
  bloom: number;
  motionBlur: number;
  ao: boolean;
  shafts: boolean;
  dof: boolean;
  chroma: boolean;
  grain: boolean;
  sharpen: boolean;
  atmosphere: boolean;
}

export interface PostState {
  time: number;
  shock: number;
  center: THREE.Vector2;
  ink: number;
  flash: number;
  fade: number;
  /** radial speed streaks 0..1 */
  speed: number;
  hurt: number;
  /** slow-motion desaturation 0..1 */
  slow: number;
  overdrive: number;
  /** 0..1 fiery rage grading and crimson-gold impact frames */
  rage: number;
  /** heat shimmer strength 0..1 */
  heat: number;
  hero: THREE.Vector3;
  focus: number;
  /** extra depth of field for title and cinematics */
  cine: number;
}

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.,1.); }`;

const pass = (frag: string, uniforms: Record<string, THREE.IUniform>, extra: THREE.ShaderMaterialParameters = {}) =>
  new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: "varying vec2 vUv;\n" + frag, uniforms, depthTest: false, depthWrite: false, ...extra });

const COMMON = /* glsl */ `
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
float luma(vec3 c){ return dot(c,vec3(.2126,.7152,.0722)); }
`;

const u = <T>(value: T) => ({ value });

export class PostFX {
  private r: THREE.WebGLRenderer;
  private quad = new FullScreenQuad();
  private scene!: THREE.WebGLRenderTarget;
  private hasDepth = true;
  private aoA = this.target();
  private aoB = this.target();
  private shaft = this.target();
  // 4-level quarter-res pyramid: w/4 -> w/8 -> w/16 -> w/32 (4x fewer pixels than half-res)
  private mips = Array.from({ length: 4 }, () => this.target());
  private dofA = this.target();
  private dofB = this.target();
  private ldr = this.target(THREE.UnsignedByteType);
  private ldr2 = this.target(THREE.UnsignedByteType);
  private smaa = new SMAAPass();
  private w = 8;
  private h = 8;
  private s: PostSettings = { msaa: 4, aa: "fxaa", bloom: 1, motionBlur: 0.5, ao: true, shafts: true, dof: false, chroma: true, grain: true, sharpen: true, atmosphere: true };
  private prevVP = new THREE.Matrix4();
  private vp = new THREE.Matrix4();
  private invVP = new THREE.Matrix4();
  private tmpFwd = new THREE.Vector3();
  private tmpSun = new THREE.Vector3();
  private first = true;
  private sunDir: THREE.Vector3;

  private ao = pass(
    COMMON +
      /* glsl */ `
uniform sampler2D tDepth; uniform mat4 uProj, uProjInv; uniform vec2 uTexel;
vec3 vp(vec2 uv){ float d = textureLod(tDepth, uv, 0.).r; vec4 p = uProjInv*vec4(uv*2.-1., d*2.-1., 1.); return p.xyz/p.w; }
void main(){
  float d = textureLod(tDepth, vUv, 0.).r;
  if(d>=.99999){ gl_FragColor = vec4(1., 1000., 0., 1.); return; }
  vec3 c = vp(vUv);
  vec3 r = vp(vUv+vec2(uTexel.x,0.))-c, l = c-vp(vUv-vec2(uTexel.x,0.)), t = vp(vUv+vec2(0.,uTexel.y))-c, b = c-vp(vUv-vec2(0.,uTexel.y));
  vec3 n = normalize(cross(abs(r.z)<abs(l.z)?r:l, abs(t.z)<abs(b.z)?t:b));
  float R = .58; float rad = min(R*uProj[1][1]*.5/max(-c.z,.1), .12);
  float rot = ign(gl_FragCoord.xy)*6.2831; float occ = 0.;
  vec2 asp = vec2(uProj[0][0]/uProj[1][1], 1.);
  for(int i=0;i<6;i++){
    float fi = float(i); float a = fi*2.39996+rot; float k = sqrt((fi+.5)/6.)*rad;
    vec3 v = vp(vUv+vec2(cos(a),sin(a))*k*asp)-c; float d2 = dot(v,v);
    occ += max(dot(v,n)-.008-.002*-c.z, 0.)/(d2+.012) * max(1.-d2/(R*R*1.6), 0.);
  }
  float ao = clamp(1.-occ*.175, 0., 1.);
  gl_FragColor = vec4(mix(ao, 1., smoothstep(18.,30.,-c.z)), -c.z, 0., 1.);
}`,
    { tDepth: u(null), uProj: u(new THREE.Matrix4()), uProjInv: u(new THREE.Matrix4()), uTexel: u(new THREE.Vector2()) },
  );

  // 3x3 depth-aware blur: 9 taps instead of 16
  private aoBlur = pass(
    /* glsl */ `
uniform sampler2D tAO; uniform vec2 uTexel;
void main(){
  float z = texture2D(tAO, vUv).g; float s = 0., w = 0.;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 q = texture2D(tAO, vUv+vec2(x,y)*uTexel*1.35).rg; float k = exp(-abs(q.g-z)*7.)+1e-4; s += q.r*k; w += k; }
  gl_FragColor = vec4(s/w, z, 0., 1.);
}`,
    { tAO: u(null), uTexel: u(new THREE.Vector2()) },
  );

  private shafts = pass(
    COMMON +
      /* glsl */ `
uniform sampler2D tScene, tDepth; uniform vec2 uSun; uniform float uVis, uAspect;
void main(){
  vec2 delta = (uSun-vUv)/16.; vec2 uv = vUv + delta*ign(gl_FragCoord.xy);
  vec3 acc = vec3(0.); float w = 1.;
  for(int i=0;i<16;i++){
    if(uv.x>0.&&uv.x<1.&&uv.y>0.&&uv.y<1.){
      if(textureLod(tDepth, uv, 0.).r>=.99999){
        vec3 s = min(textureLod(tScene, uv, 0.).rgb, vec3(2.));
        vec2 q = (uv-uSun)*vec2(uAspect,1.);
        acc += s*smoothstep(.16,.8,luma(s))*exp(-dot(q,q)*5.)*w;
      }
    }
    uv += delta; w *= .95;
  }
  gl_FragColor = vec4(acc/16.*uVis*vec3(1.35,.92,.62), 1.);
}`,
    { tScene: u(null), tDepth: u(null), uSun: u(new THREE.Vector2()), uVis: u(0), uAspect: u(1) },
  );

  // First bloom pass: 9-tap Karis-weighted soft threshold; subsequent levels: 4-tap bilinear box
  private down = pass(
    COMMON +
      /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThresh;
vec3 f(float x, float y){ return texture2D(tSrc, vUv+vec2(x,y)*uTexel).rgb; }
void main(){
  vec3 c;
  if(uThresh>0.){
    vec3 c0 = f(0.,0.), c1 = f(-1.5,-1.5), c2 = f(1.5,-1.5), c3 = f(-1.5,1.5), c4 = f(1.5,1.5);
    vec3 c5 = f(-1.5,0.), c6 = f(1.5,0.), c7 = f(0.,-1.5), c8 = f(0.,1.5);
    c = (c0*2. + c1 + c2 + c3 + c4 + c5 + c6 + c7 + c8) / 10.;
    c = min(c, vec3(12.)); float b = max(c.r,max(c.g,c.b)); float k = .55; float s = clamp(b-uThresh+k, 0., 2.*k); s = s*s/(4.*k+1e-4); c *= max(s, b-uThresh)/max(b,1e-4);
  } else {
    c = (f(-.75,-.75) + f(.75,-.75) + f(-.75,.75) + f(.75,.75)) * .25;
  }
  gl_FragColor = vec4(max(c,0.), 1.);
}`,
    { tSrc: u(null), uTexel: u(new THREE.Vector2()), uThresh: u(0) },
  );

  // 4-tap tent upsample (faster than 9-tap, silky smooth on quarter-res pyramid)
  private up = pass(
    /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel;
vec3 f(float x, float y){ return texture2D(tSrc, vUv+vec2(x,y)*uTexel).rgb; }
void main(){
  vec3 c = (f(-1.,-1.) + f(1.,-1.) + f(-1.,1.) + f(1.,1.) + f(0.,0.)*2.) / 6. * .94;
  gl_FragColor = vec4(c, 1.);
}`,
    { tSrc: u(null), uTexel: u(new THREE.Vector2()) },
    { blending: THREE.AdditiveBlending, transparent: true },
  );

  private blur = pass(
    /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uStep;
void main(){
  vec3 c = texture2D(tSrc, vUv).rgb*.227;
  for(int i=1;i<5;i++){ float w = i==1?.1945:(i==2?.1216:(i==3?.054:.016)); vec2 o = uStep*float(i);
    c += (texture2D(tSrc, vUv+o).rgb + texture2D(tSrc, vUv-o).rgb)*w; }
  gl_FragColor = vec4(c, 1.);
}`,
    { tSrc: u(null), uStep: u(new THREE.Vector2()) },
  );

  private composite = pass(
    COMMON +
      /* glsl */ `
uniform sampler2D tScene, tDepth, tAO, tBloom, tShafts, tDof;
uniform mat4 uInvVP, uPrevVP; uniform vec3 uHero, uCam, uSunDir; uniform vec2 uCenter, uRes;
uniform float uTime, uShock, uInk, uFlash, uFade, uSpeed, uHurt, uSlow, uOver, uRage, uFocus, uAspect;
uniform float uMotion, uAOk, uBloom, uShaftk, uDofk, uCA, uMist, uDepthOn, uGrainDirect, uNear, uFar, uHeat;
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
vec3 aces(vec3 c){
  const mat3 A = mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777);
  const mat3 O = mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
  c = A*c; vec3 a = c*(c+.0245786)-.000090537, b = c*(.983729*c+.4329510)+.238081; return clamp(O*(a/b),0.,1.);
}
void main(){
  float depth = uDepthOn>.5 ? textureLod(tDepth, vUv, 0.).r : .99999;
  vec4 wp = vec4(0.,0.,0.,1.);
  float viewZ = 100.;
  if(uDepthOn>.5 && (uMotion>0. || uDofk>0. || uMist>0.)){
    wp = uInvVP*vec4(vUv*2.-1., depth*2.-1., 1.); wp.xyz /= wp.w;
    viewZ = uNear*uFar/(uFar - depth*(uFar-uNear));
  }
  vec2 d = vUv-uCenter;
  // Fiery Rage bends the air: a subtle heat shimmer over the frame
  vec2 hw = vec2(sin(vUv.y*120.+uTime*36.), sin(vUv.x*95.-uTime*29.))*.0012*uHeat;

  vec2 vel = vec2(0.);
  if(uMotion>0. && uDepthOn>.5){
    vec4 pv = uPrevVP*vec4(wp.xyz,1.);
    if(pv.w>0.){ vel = (vUv - (pv.xy/pv.w*.5+.5))*uMotion*.55; }
    vec3 hd = wp.xyz-uHero; hd.y *= .55; vel *= smoothstep(1.2, 3.4, length(hd));
    float l = length(vel); if(l>.028) vel *= .028/l;
  }
  vel += d*uShock*.05*smoothstep(.08,.45,length(d)) + (vUv-.5)*uSpeed*.05*smoothstep(.12,.6,length(vUv-.5));
  float ca = (uCA*.0007 + .0055*uShock + .002*uHurt)*(.35+dot(vUv-.5,vUv-.5)*3.2);
  vec2 cad = normalize(vUv-.5+1e-5)*ca;
  vec3 c;
  if(length(vel*uRes)>1.2){
    c = vec3(0.); float j = ign(gl_FragCoord.xy+fract(uTime*7.)*64.);
    for(int i=0;i<6;i++){ vec2 q = vUv - vel*((float(i)+j)/6.-.35);
      c += vec3(textureLod(tScene,q+cad,0.).r, textureLod(tScene,q,0.).g, textureLod(tScene,q-cad,0.).b); }
    c /= 6.;
  } else if(ca>.0001) c = vec3(textureLod(tScene,vUv+hw+cad,0.).r, textureLod(tScene,vUv+hw,0.).g, textureLod(tScene,vUv+hw-cad,0.).b);
  else c = textureLod(tScene,vUv+hw,0.).rgb;
  c = max(c,0.);

  if(uAOk>0.){ float ao = textureLod(tAO, vUv, 0.).r; c *= mix(1., ao, uAOk*(1.-smoothstep(.9,2.6,luma(c)))); }

  if(uDofk>0. && uDepthOn>.5 && depth<.99999){
    float coc = max(smoothstep(uFocus+3.5, uFocus+17., viewZ), smoothstep(uFocus-1.6, uFocus-3.2, viewZ))*uDofk;
    c = mix(c, textureLod(tDof, vUv, 0.).rgb, coc);
  }

  if(uMist>0. && uDepthOn>.5){
    float dist = depth<.99999 ? distance(wp.xyz, uCam) : 420.;
    vec3 vd = normalize(wp.xyz - uCam);
    float mie = pow(max(dot(vd, uSunDir), 0.), 7.);
    float k = (1.-exp(-dist*.0065))*uMist;
    c += mix(vec3(1.,.84,.6), vec3(1.,.5,.18), uRage*.65)*mie*k*.75 + vec3(.5,.58,.72)*k*.05;
  }

  if(uBloom>0.) c += textureLod(tBloom, vUv, 0.).rgb*uBloom;
  if(uShaftk>0.) c += textureLod(tShafts, vUv, 0.).rgb*uShaftk;
  float raw = dot(c,vec3(.3,.6,.1)), warm = c.r-c.b*1.5;
  c += mix(vec3(1.,.68,.32), vec3(1.,.42,.12), uRage*.6)*uFlash*exp(-dot(d*vec2(uAspect,1.),d*vec2(uAspect,1.))*2.2);
  c = aces(c*1.46);

  // grade: cool violet shadows, warm ivory highlights, subtle rage ember lift
  float l = luma(c);
  c = mix(vec3(l),c,1.14 - .58*uSlow + .1*uRage);
  c = mix(c*vec3(.965,.975,1.055)+vec3(.0018,.001,.004), c*vec3(1.055,1.005,.925), smoothstep(.0,.5,l));
  c = mix(c, c*c*(3.-2.*c), .12);
  c *= mix(vec3(1.), vec3(.82,.92,1.18), uSlow*.8);
  vec2 v = (vUv-.5)*vec2(min(uAspect,1.9)/1.6,1.);
  float edge = smoothstep(.3,1.02,length(v)*1.2);
  c += vec3(.05,.022,.0)*uOver*edge + vec3(.14,.025,.003)*uRage*edge*(.5+.5*sin(uTime*8.));
  c *= 1.-.55*edge;
  c = mix(c, vec3(.42,.015,.005), uHurt*edge*.85);

  if(uSpeed>.01){
    vec2 q = (vUv-.5)*vec2(uAspect,1.); float a = atan(q.y,q.x), rr = length(q);
    float n = vn(vec2(a*42., floor(uTime*26.)*7.));
    c += mix(vec3(1.,.86,.62), vec3(1.,.55,.18), uRage*.7)*smoothstep(.72,.94,n)*smoothstep(.3,.92,rr)*uSpeed*.38;
  }
  if(uInk>.0){
    // High-contrast anime impact frame: stark ink black + blazing gold/crimson/white flash lines
    vec2 q = (vUv-.5)*vec2(uAspect,1.); float a = atan(q.y,q.x), rr = length(q);
    float rays = smoothstep(.62,.92,vn(vec2(a*48., floor(uTime*30.)*5.)))*smoothstep(.15,.85,rr);
    float g = smoothstep(.28,.56,raw)*smoothstep(.08,.28,warm);
    float e = smoothstep(.05,.08,raw)*.06;
    vec3 ink = vec3(.01,.006,.012) + vec3(1.,.55,.22)*e*.2;
    vec3 mid = mix(vec3(1.,.52,.10), vec3(1.,.24,.04), uRage*.75);
    ink = mix(ink, mid, clamp(g + rays*.55, 0., 1.));
    ink = mix(ink, vec3(1.,.95,.82), smoothstep(1.5,3.0,raw)*g + rays*.35*step(.8,rr));
    c = mix(c, ink, uInk);
  }
  c *= 1.-uFade;
  c = mix(c*12.92, 1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055, step(vec3(.0031308),c));
  if(uGrainDirect>-.5) c += (ign(gl_FragCoord.xy+fract(uTime*13.)*97.)-.5)*(uGrainDirect*.028+.0039);
  gl_FragColor = vec4(c, luma(c));
}`,
    {
      tScene: u(null), tDepth: u(null), tAO: u(null), tBloom: u(null), tShafts: u(null), tDof: u(null),
      uInvVP: u(new THREE.Matrix4()), uPrevVP: u(new THREE.Matrix4()), uHero: u(new THREE.Vector3()), uCam: u(new THREE.Vector3()), uSunDir: u(new THREE.Vector3()), uCenter: u(new THREE.Vector2(0.5, 0.5)), uRes: u(new THREE.Vector2()),
      uTime: u(0), uShock: u(0), uInk: u(0), uFlash: u(0), uFade: u(0), uSpeed: u(0), uHurt: u(0), uSlow: u(0), uOver: u(0), uRage: u(0), uFocus: u(5), uAspect: u(1),
      uMotion: u(0), uAOk: u(0), uBloom: u(0), uShaftk: u(0), uDofk: u(0), uCA: u(1), uMist: u(1), uDepthOn: u(1), uGrainDirect: u(-1), uNear: u(0.1), uFar: u(200), uHeat: u(0),
    },
  );

  private final = pass(
    COMMON +
      /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFxaa, uSharp, uGrain, uTime;
vec3 t(vec2 o){ return texture2D(tSrc, vUv+o*uTexel).rgb; }
void main(){
  vec4 m = texture2D(tSrc, vUv); vec3 c = m.rgb;
  vec3 nw = t(vec2(-1.,1.)), ne = t(vec2(1.,1.)), sw = t(vec2(-1.,-1.)), se = t(vec2(1.,-1.));
  float lnw = luma(nw), lne = luma(ne), lsw = luma(sw), lse = luma(se), lm = luma(c);
  float lo = min(lm, min(min(lnw,lne),min(lsw,lse))), hi = max(lm, max(max(lnw,lne),max(lsw,lse)));
  float edge = hi-lo;
  if(uFxaa>.5 && edge>max(.04, hi*.11)){
    vec2 dir = vec2(-((lnw+lne)-(lsw+lse)), (lnw+lsw)-(lne+lse));
    float red = max((lnw+lne+lsw+lse)*.03125, .0078125);
    dir = clamp(dir/(min(abs(dir.x),abs(dir.y))+red), -6., 6.);
    vec3 a = .5*(t(dir*(1./3.-.5))+t(dir*(2./3.-.5)));
    vec3 b = a*.5+.25*(t(dir*-.5)+t(dir*.5));
    float lb = luma(b);
    c = (lb<lo||lb>hi) ? a : b;
  } else if(uSharp>0.){
    vec3 n = t(vec2(0.,1.)), s = t(vec2(0.,-1.)), e = t(vec2(1.,0.)), w = t(vec2(-1.,0.));
    vec3 mn = min(c, min(min(n,s),min(e,w))), mx = max(c, max(max(n,s),max(e,w)));
    c = clamp(c + (c*4.-n-s-e-w)*uSharp, mn, mx);
  }
  c += (ign(gl_FragCoord.xy+fract(uTime*13.)*97.)-.5)*(uGrain*.028+.0039);
  gl_FragColor = vec4(c, 1.);
}`,
    { tSrc: u(null), uTexel: u(new THREE.Vector2()), uFxaa: u(1), uSharp: u(0.25), uGrain: u(1), uTime: u(0) },
  );

  constructor(renderer: THREE.WebGLRenderer, sunDir: THREE.Vector3) {
    this.r = renderer;
    this.sunDir = sunDir;
    this.makeScene();
  }

  private target(type: THREE.TextureDataType = THREE.HalfFloatType) {
    return new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false });
  }

  private needsDepth(s: PostSettings) {
    return s.ao || s.shafts || s.dof || s.motionBlur > 0 || s.atmosphere;
  }

  private makeScene() {
    this.scene?.depthTexture?.dispose();
    this.scene?.dispose();
    this.hasDepth = this.needsDepth(this.s);
    this.scene = new THREE.WebGLRenderTarget(this.w, this.h, {
      type: THREE.HalfFloatType,
      samples: this.s.msaa,
      ...(this.hasDepth ? { depthTexture: new THREE.DepthTexture(this.w, this.h, THREE.UnsignedIntType) } : {}),
    });
  }

  get input() {
    return this.scene;
  }

  configure(s: PostSettings) {
    const rebuild = s.msaa !== this.s.msaa || this.needsDepth(s) !== this.hasDepth;
    this.s = { ...s };
    if (rebuild) this.makeScene();
  }

  setSize(w: number, h: number) {
    this.w = w;
    this.h = h;
    const div = (n: number, d: number) => Math.max(2, Math.round(n / d));
    this.scene.setSize(w, h);
    this.ldr.setSize(w, h);
    this.ldr2.setSize(w, h);
    this.aoA.setSize(div(w, 2), div(h, 2));
    this.aoB.setSize(div(w, 2), div(h, 2));
    this.shaft.setSize(div(w, 4), div(h, 4));
    this.dofA.setSize(div(w, 4), div(h, 4));
    this.dofB.setSize(div(w, 4), div(h, 4));
    // Quarter-res bloom chain: w/4, w/8, w/16, w/32
    this.mips.forEach((m, i) => m.setSize(div(w, 4 << i), div(h, 4 << i)));
    this.smaa.setSize(w, h);
    this.first = true;
  }

  private draw(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null, clear = true) {
    this.quad.material = mat;
    this.r.setRenderTarget(target);
    if (clear) this.r.clear();
    this.quad.render(this.r);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, st: PostState) {
    const r = this.r;
    const s = this.s;
    r.setRenderTarget(this.scene);
    r.clear();
    r.render(scene, camera);
    const color = this.scene.texture;
    const depth = this.scene.depthTexture;
    this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.invVP.copy(this.vp).invert();
    if (this.first) this.prevVP.copy(this.vp);
    r.autoClear = false;

    if (s.ao && depth) {
      const a = this.ao.uniforms;
      a.tDepth.value = depth;
      a.uProj.value.copy(camera.projectionMatrix);
      a.uProjInv.value.copy(camera.projectionMatrixInverse);
      a.uTexel.value.set(1 / this.w, 1 / this.h);
      this.draw(this.ao, this.aoA);
      this.aoBlur.uniforms.tAO.value = this.aoA.texture;
      this.aoBlur.uniforms.uTexel.value.set(1 / this.aoA.width, 1 / this.aoA.height);
      this.draw(this.aoBlur, this.aoB);
    }

    let shaftVis = 0;
    if (s.shafts && depth) {
      camera.getWorldDirection(this.tmpFwd);
      const facing = this.tmpFwd.dot(this.sunDir);
      this.tmpSun.copy(camera.position).addScaledVector(this.sunDir, 100).project(camera);
      if (facing > 0.1 && Math.abs(this.tmpSun.x) < 2.2 && Math.abs(this.tmpSun.y) < 2.6) {
        shaftVis = THREE.MathUtils.smoothstep(facing, 0.1, 0.7);
        const h = this.shafts.uniforms;
        h.tScene.value = color;
        h.tDepth.value = depth;
        h.uSun.value.set(this.tmpSun.x * 0.5 + 0.5, this.tmpSun.y * 0.5 + 0.5);
        h.uVis.value = shaftVis;
        h.uAspect.value = camera.aspect;
        this.draw(this.shafts, this.shaft);
      }
    }

    if (s.bloom > 0) {
      let src = color;
      let sw = this.w;
      let sh = this.h;
      this.mips.forEach((m, i) => {
        this.down.uniforms.tSrc.value = src;
        this.down.uniforms.uTexel.value.set(1 / sw, 1 / sh);
        this.down.uniforms.uThresh.value = i === 0 ? 1.18 : 0;
        this.draw(this.down, m);
        src = m.texture;
        sw = m.width;
        sh = m.height;
      });
      for (let i = this.mips.length - 2; i >= 0; i--) {
        const small = this.mips[i + 1];
        this.up.uniforms.tSrc.value = small.texture;
        this.up.uniforms.uTexel.value.set(1 / small.width, 1 / small.height);
        this.draw(this.up, this.mips[i], false);
      }
    }

    const dofk = s.dof && depth ? st.cine : 0;
    if (dofk > 0) {
      const tx = 1 / this.dofA.width;
      const ty = 1 / this.dofA.height;
      this.down.uniforms.tSrc.value = color;
      this.down.uniforms.uTexel.value.set(1 / this.w, 1 / this.h);
      this.down.uniforms.uThresh.value = 0;
      this.draw(this.down, this.dofA);
      this.blur.uniforms.tSrc.value = this.dofA.texture;
      this.blur.uniforms.uStep.value.set(tx * 0.85, 0);
      this.draw(this.blur, this.dofB);
      this.blur.uniforms.tSrc.value = this.dofB.texture;
      this.blur.uniforms.uStep.value.set(0, ty * 0.85);
      this.draw(this.blur, this.dofA);
    }

    // Single-pass directly to screen when neither post-AA nor sharpening is enabled.
    const direct = s.aa === "off" && !s.sharpen;
    const c = this.composite.uniforms;
    c.tScene.value = color;
    c.tDepth.value = depth ?? color;
    c.tAO.value = this.aoB.texture;
    c.tBloom.value = this.mips[0].texture;
    c.tShafts.value = this.shaft.texture;
    c.tDof.value = this.dofA.texture;
    c.uInvVP.value.copy(this.invVP);
    c.uPrevVP.value.copy(this.prevVP);
    c.uHero.value.copy(st.hero);
    c.uCam.value.copy(camera.position);
    c.uSunDir.value.copy(this.sunDir);
    c.uCenter.value.copy(st.center);
    c.uRes.value.set(this.w, this.h);
    c.uTime.value = st.time % 100;
    c.uShock.value = st.shock;
    c.uInk.value = st.ink;
    c.uFlash.value = st.flash;
    c.uFade.value = st.fade;
    c.uSpeed.value = st.speed;
    c.uHurt.value = st.hurt;
    c.uSlow.value = st.slow;
    c.uOver.value = st.overdrive;
    c.uRage.value = st.rage;
    c.uFocus.value = st.focus;
    c.uAspect.value = camera.aspect;
    c.uMotion.value = s.motionBlur;
    c.uAOk.value = s.ao && depth ? 0.9 : 0;
    c.uBloom.value = s.bloom * 0.24;
    c.uShaftk.value = shaftVis > 0 ? 0.85 : 0;
    c.uDofk.value = dofk;
    c.uHeat.value = st.heat * 0.9;
    c.uCA.value = s.chroma ? 1 : 0;
    c.uMist.value = s.atmosphere && depth ? 1 : 0;
    c.uDepthOn.value = depth ? 1 : 0;
    c.uGrainDirect.value = direct ? (s.grain ? 1 : 0) : -1;
    c.uNear.value = camera.near;
    c.uFar.value = camera.far;
    this.draw(this.composite, direct ? null : this.ldr);

    if (!direct) {
      let src = this.ldr;
      if (s.aa === "smaa") {
        this.smaa.renderToScreen = false;
        this.smaa.render(r, this.ldr2, this.ldr, 0, false);
        src = this.ldr2;
      }
      const f = this.final.uniforms;
      f.tSrc.value = src.texture;
      f.uTexel.value.set(1 / this.w, 1 / this.h);
      f.uFxaa.value = s.aa === "fxaa" ? 1 : 0;
      f.uSharp.value = s.sharpen ? 0.16 : 0;
      f.uGrain.value = s.grain ? 1 : 0;
      f.uTime.value = st.time % 100;
      this.draw(this.final, null);
    }

    r.autoClear = true;
    this.prevVP.copy(this.vp);
    this.first = false;
  }

  dispose() {
    for (const t of [this.scene, this.aoA, this.aoB, this.shaft, this.dofA, this.dofB, this.ldr, this.ldr2, ...this.mips]) t.dispose();
    this.smaa.dispose();
    this.quad.dispose();
  }
}
