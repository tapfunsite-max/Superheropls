import * as THREE from "three";
import { Foley } from "../engine/audio";
import { Scarf } from "../engine/cloth";
import { buildHollows, type Hollow } from "../engine/enemies";
import { buildMeadow, cloudShadeAt, FOG_COLOR, FOG_DENSITY, MAX_CONTACT, MAX_CRACKS, SUN, WORLD } from "../engine/meadow";
import { buildGhosts, buildHero, SUN_VIS } from "../engine/hero";
import { B } from "../engine/rig";
import { FireFX } from "../render/fire";
import { PostFX, type PostState } from "../render/post";
import { Vfx } from "../render/vfx";
import { CAM_VIEWS, CombatCamera } from "./camera";
import { buildFoeClips, buildHeroClips, type FoeClips, type HeroClips } from "./clips";
import { Input } from "./input";
import type { Limb } from "./moves";
import { Body, POSE } from "./pose";
import { clearPerf, loadPerf, loadSettings, PIXEL_RATIO, savePerf, saveSettings, type Settings } from "./settings";
import { rankOf, World, MAX_FOES, type Ev, type Foe, type Intent } from "./world";

export type Phase = "loading" | "title" | "fight" | "paused" | "over";

export interface Hud {
  phase: Phase;
  hp: number;
  meter: number;
  ember: number;
  rage: number;
  skill: number;
  overdrive: number;
  wave: number;
  left: number;
  score: number;
  combo: number;
  comboT: number;
  rank: string;
  boss: number;
  fps: number;
  pixels: string;
  cine: boolean;
  tier: number;
}
export interface Callout {
  kind: "move" | "wave" | "flash" | "clear" | "tiny";
  text: string;
  sub?: string;
}

const curve = (pts: [number, number][]) => (t: number) => {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++)
    if (t < pts[i][0]) {
      const [a, x] = pts[i - 1];
      const [b, y] = pts[i];
      return x + (y - x) * THREE.MathUtils.smoothstep(t, a, b);
    }
  return pts[pts.length - 1][1];
};
const SUPER_OPEN = curve([[0.3, 0], [0.68, 0.16], [0.8, 1.25], [1.05, 0.85], [1.6, 0.95], [2.2, 1.05], [2.27, 0], [2.95, 0], [3.3, 0.3]]);
const SUPER_CHARGE = curve([[0, 0.2], [0.6, 0.7], [0.8, 1.0], [1.1, 0.55], [1.7, 0.75], [2.26, 1.2], [2.7, 0.7], [3.3, 0.4]]);
const LIFT = curve([[0, 0], [0.55, 0.72], [0.78, 1.15], [1.12, 0.45], [1.3, 0]]);

const RED = new THREE.Color(1, 0.12, 0.04);
const GOLD = new THREE.Color(1, 0.62, 0.18);
const LIMB_ID: Record<Limb, number> = { lh: 1, rh: 2, lf: 3, rf: 4 };
const S = () => Math.random() * 2 - 1;
const HIST = 24;

interface Crack { at: THREE.Vector3; r: number; t: number; angle: number }
interface Slot { view: Hollow; body: Body; serial: number; live: boolean }

export class Game {
  settings: Settings = loadSettings();
  phase: Phase = "loading";
  readonly input = new Input();
  readonly foley = new Foley();
  onHud: (h: Hud) => void = () => {};
  onCallout: (c: Callout) => void = () => {};
  onPhase: (p: Phase) => void = () => {};

  private canvas: HTMLCanvasElement;
  private numbersEl: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private view = new CombatCamera();
  private post!: PostFX;
  private env!: Awaited<ReturnType<typeof buildMeadow>>;
  private dirty = true;
  private shock2: { x: number; z: number; t: number; r: number; s: number }[] = [];
  private trails = new Map<number, THREE.Vector3>();
  private vfx = new Vfx();
  private fire = new FireFX();
  private hero!: Awaited<ReturnType<typeof buildHero>>;
  private heroBody = new Body();
  private scarf = new Scarf();
  private ghosts: ReturnType<typeof buildGhosts> = [];
  private vanishGhost!: ReturnType<typeof buildGhosts>[number];
  private vanishT = 0;
  private ghostBody = new Body();
  private history = Array.from({ length: HIST }, () => ({ pose: new Float32Array(POSE), pos: new THREE.Vector3(), yaw: 0, t: -1 }));
  private histI = 0;
  private slots: Slot[] = [];
  private world!: World;
  private heroClips!: HeroClips;
  private foeClips!: FoeClips;
  private sun = new THREE.DirectionalLight(0xfff0dc, 3.9);
  private flashLight = new THREE.PointLight(0xffb04a, 0, 11, 1.7);
  private fill = new THREE.DirectionalLight(0xdfe9ff, 1.25);
  private cracks: Crack[] = [];
  /** the power wheel is open: the world crawls at a quarter speed */
  wheel = false;
  private rageGlow = 0;
  private beamLight = new THREE.PointLight(0xff6b22, 0, 22, 1.5);
  private cineT = 0;
  private beamFx: { from: THREE.Vector3; dir: THREE.Vector3; length: number; t: number } | null = null;
  private susanooT = -100;
  private pillarTops: { x: number; z: number; h: number; t: number }[] = [];
  private sizeV = new THREE.Vector2();
  private tmp2 = new THREE.Vector3();
  private tmp3 = new THREE.Vector3();
  private tmp4 = new THREE.Vector3();
  private tmp5 = new THREE.Vector3();
  get camView() {
    return this.view.view;
  }
  cycleCam() {
    const i = CAM_VIEWS.findIndex((v) => v.id === this.view.view);
    const next = CAM_VIEWS[(i + 1) % CAM_VIEWS.length];
    this.view.view = next.id;
    this.view.cut();
    this.foley.ui();
    this.dirty = true;
    return next.label;
  }
  /** the interface owns the wheel's visibility; this keeps both in step */
  onWheel: (on: boolean) => void = () => {};
  setWheel(on: boolean) {
    if (this.phase !== "fight") on = false;
    if (this.wheel !== on) this.onWheel(on);
    this.wheel = on;
    this.dirty = true;
  }
  get canRage() {
    return this.world !== undefined && this.world.hero.ember >= this.world.emberMax;
  }
  get emberPct() {
    return this.world !== undefined ? (this.world.hero.ember / this.world.emberMax) * 100 : 0;
  }
  get rageOn() {
    return this.world !== undefined && this.world.hero.rage > 0;
  }
  fireRage() {
    const ok = this.world.startRage(24);
    this.setWheel(false);
    return ok;
  }
  private crackI = 0;
  private now = 0;
  private fxTime = 0;
  private fade = 1;
  private shock = 0;
  private flash = 0;
  private ink = 0;
  private speed = 0;
  private hurt = 0;
  private slowMix = 0;
  private flashE = 0;
  private ghostAmt = 0;
  private center = new THREE.Vector2(0.5, 0.5);
  private raf = 0;
  private last = 0;
  private acc = 0;
  private frames = 0;
  private fps = 60;
  private dynScale = 1;
  private autoTier = 0;
  private framesSinceShadow = 0;
  private perfT = 0;
  private lowBattery = false;
  private disposed = false;
  private hudT = 0;
  private taps: Intent["taps"] = [];
  private tmp = new THREE.Vector3();
  private threats: HTMLElement[] = [];

  constructor(canvas: HTMLCanvasElement, numbers: HTMLElement) {
    this.canvas = canvas;
    this.numbersEl = numbers;
    // edge arrows for wind-ups the camera cannot see
    for (let i = 0; i < 3; i++) {
      const el = document.createElement("i");
      el.className = "threat";
      numbers.parentElement!.appendChild(el);
      this.threats.push(el);
    }
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false, depth: false });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => location.reload());
  }

  async init(progress: (f: number, stage: number) => void) {
    const breathe = () => new Promise<void>((r) => setTimeout(r, 0));
    progress(0.02, 0);
    await breathe();
    this.hero = await buildHero(async (f) => {
      progress(0.02 + f * 0.55, 0);
      await breathe();
    });
    if (this.disposed) return;
    progress(0.6, 1);
    await breathe();
    this.heroClips = buildHeroClips();
    this.foeClips = buildFoeClips();
    this.world = new World(this.heroClips, this.foeClips);
    progress(0.7, 1);
    await breathe();
    this.env = await buildMeadow(this.renderer, async (f) => {
      progress(0.7 + f * 0.12, 1);
      await breathe();
    });
    if (this.disposed) return;
    progress(0.82, 1);
    await breathe();
    const hollows = await buildHollows(MAX_FOES);
    this.slots = hollows.map((view) => ({ view, body: new Body(), serial: -1, live: false }));
    const allGhosts = buildGhosts(4);
    this.ghosts = allGhosts.slice(0, 3);
    this.vanishGhost = allGhosts[3];
    this.scene.add(this.beamLight);
    progress(0.9, 2);
    await breathe();

    const s = this.scene;
    s.environment = this.env.env;
    s.environmentIntensity = 0.9;
    s.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);
    s.add(this.env.group, this.hero.mesh, this.scarf.group, this.vfx.group, this.fire.group);
    this.slots.forEach((q) => s.add(q.view.mesh));
    this.ghosts.forEach((g) => s.add(g.mesh));
    s.add(this.vanishGhost.mesh);

    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -8;
    sc.right = sc.top = 8;
    sc.near = 1;
    sc.far = 44;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 2.4;
    s.add(this.sun, this.sun.target);
    // a cool rim from behind the sun side lifts silhouettes off the brick
    const rim = new THREE.DirectionalLight(0xbfd2ff, 0.7);
    rim.position.set(-5, 3.5, -6);
    s.add(this.fill, rim);
    s.add(this.flashLight);

    this.post = new PostFX(this.renderer, SUN);
    this.apply(this.settings);
    document.addEventListener("visibilitychange", this.onHidden);
    this.input.attach();

    // Compile every program against the real HDR target before the first frame.
    this.world.rest();
    this.sync(1 / 60);
    this.view.update("title", this.world, 1, 0, 0, 0, 0);
    this.slots.forEach((q) => (q.view.mesh.visible = true));
    this.ghosts.forEach((g) => (g.mesh.visible = true));
    this.renderer.setRenderTarget(this.post.input);
    const compiled = this.renderer.compileAsync(s, this.view.cam).catch(() => undefined);
    this.renderer.setRenderTarget(null);
    await compiled;
    if (this.disposed) return;
    // Warm the lit fire-light program variants too, so the first flame burst never hitches on a shader compile.
    const vfxLights = this.vfx.group.children.filter((c) => (c as THREE.PointLight).isPointLight) as THREE.PointLight[];
    for (const l of vfxLights) l.visible = true;
    await this.renderer.compileAsync(s, this.view.cam).catch(() => undefined);
    for (const l of vfxLights) l.visible = false;
    const gl = this.renderer.getContext();
    gl.getError();
    this.draw();
    // Some mobile GPUs refuse a multisampled HDR target with depth: fall back rather than show black.
    if (this.settings.msaa > 0 && gl.getError() !== gl.NO_ERROR) this.apply({ ...this.settings, msaa: 0 });
    this.slots.forEach((q) => (q.view.mesh.visible = false));
    this.ghosts.forEach((g) => (g.mesh.visible = false));
    // Performance memory: arrive already dialed in for this exact device.
    const prof = loadPerf();
    if (prof) {
      this.autoTier = prof.tier;
      this.dynScale = prof.dyn;
      this.resize();
    }
    this.watchBattery();
    progress(1, 2);
    this.setPhase("title");
  }

  /** On a nearly-empty battery, spend less before the phone throttles us anyway. */
  private async watchBattery() {
    try {
      const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean; addEventListener: (t: string, f: () => void) => void }> };
      const b = await nav.getBattery?.();
      if (!b) return;
      const check = () => {
        const low = b.level < 0.2 && !b.charging;
        if (low && !this.lowBattery) {
          this.lowBattery = true;
          this.autoTier = Math.max(this.autoTier, 2);
          this.dynScale = Math.min(this.dynScale, 0.8);
          this.resize();
          this.onCallout({ kind: "flash", text: "Low battery", sub: "Performance mode eased to save power" });
        } else if (!low) this.lowBattery = false;
      };
      b.addEventListener("levelchange", check);
      b.addEventListener("chargingchange", check);
      check();
    } catch {
      /* Battery API is a bonus, not a dependency */
    }
  }



  /* ---------------- settings and size ---------------- */

  apply(next: Settings) {
    const shadows = next.shadows !== this.settings.shadows || !this.sun.shadow.map;
    this.settings = next;
    saveSettings(next);
    this.foley.volumes(next.sfx, next.music);
    if (!next.dynamicRes) this.dynScale = 1;
    if (next.adaptive) this.autoTier = 0;
    this.framesSinceShadow = 0;
    this.fireLights();
    if (shadows) {
      this.sun.castShadow = next.shadows > 0;
      if (next.shadows > 0) {
        this.sun.shadow.mapSize.set(next.shadows, next.shadows);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
      }
    }
    this.dirty = true;
    if (!this.env) return;
    this.post.configure(next);
    this.resize();
  }

  /** drawing-buffer size the settings would produce */
  resize = () => {
    if (!this.post) return;
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    let pr = Math.min(dpr, PIXEL_RATIO[this.settings.resolution]) * this.eff.resMul;
    // very large desktop displays are held near 4K-class unless "Native" is chosen
    if (this.settings.resolution !== "native") pr = Math.min(pr, Math.sqrt(4.2e6 / (w * h)));
    pr = Math.max(pr, Math.sqrt(2.4e5 / (w * h)));
    pr *= this.dynScale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.post.setSize(size.x, size.y);
    this.dirty = true;
    this.view.cam.aspect = w / h;
    this.view.cam.updateProjectionMatrix();
  };

  private onHidden = () => {
    if (document.hidden) this.pause();
  };

  /* ---------------- phases ---------------- */

  private setPhase(p: Phase) {
    this.phase = p;
    this.dirty = true;
    this.input.enabled = p === "fight";
    this.input.clear();
    this.foley.gather(0);
    this.foley.intensity = p === "fight" ? (this.world.hero.rage > 0 ? 2 : 1) : 0;
    if (p !== "fight" && this.wheel) {
      this.wheel = false;
      this.onWheel(false);
    }
    this.onPhase(p);
  }
  startFight() {
    this.world.reset();
    this.cracks.length = 0;
    this.shock2.length = 0;
    this.env.trample.reset();
    this.history.forEach((h) => (h.t = -1));
    this.numbersEl.textContent = "";
    this.view.cut();
    this.view.reset();
    this.shock = this.flash = this.ink = this.speed = this.hurt = 0;
    this.setPhase("fight");
  }
  pause() {
    if (this.phase === "fight") this.setPhase("paused");
  }
  resume() {
    if (this.phase === "paused") this.setPhase("fight");
  }
  quit() {
    this.world.rest();
    this.view.cut();
    this.numbersEl.textContent = "";
    this.cracks.length = 0;
    this.setPhase("title");
  }
  get pixels() {
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return `${s.x}×${s.y}`;
  }
  get result() {
    const w = this.world;
    return { wave: w.wave, score: w.score, maxCombo: w.maxCombo, kills: w.kills };
  }

  /* ---------------- loop ---------------- */

  start() {
    let due = 0;
    const loop = (ms: number) => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      const cap = this.settings.fpsCap;
      if (cap) {
        // Pace against a running deadline so 90 Hz screens still average 60, not 45.
        const step = 1000 / cap;
        if (ms < due - 2) return;
        due = Math.max(due + step, ms - step * 0.5);
      }
      // A frame's timestamp can predate the clock read taken before it: never step backwards.
      const raw = Math.max(0, (ms - this.last) / 1000);
      this.last = ms;
      this.tick(Math.min(raw, 1 / 20));
      this.measure(raw);
    };
    this.last = performance.now();
    this.raf = requestAnimationFrame(loop);
  }

  /**
   * Adaptive quality. Each tier trades something that is hard to see for fill
   * rate; resolution is the last resort and is given straight back when there is headroom.
   */
  private measure(raw: number) {
    if (raw > 1) return;
    this.acc += raw;
    this.frames++;
    if (this.acc < 0.6) return;
    this.fps = this.frames / this.acc;
    this.acc = this.frames = 0;
    const goal = this.settings.fpsCap || 60;
    if (this.settings.adaptive) {
      const prev = this.autoTier;
      if (this.fps < goal * 0.72) this.autoTier = Math.min(3, this.autoTier + 1);
      else if (this.fps > goal * 0.94 && this.autoTier > 0) this.autoTier--;
      if (prev !== this.autoTier) {
        this.resize();
        this.fireLights();
      }
    }
    if (!this.settings.dynamicRes) return;
    const prev = this.dynScale;
    if (this.fps < goal * 0.86) this.dynScale = Math.max(0.55, this.dynScale - 0.1);
    else if (this.fps > goal * 0.97) this.dynScale = Math.min(1, this.dynScale + 0.05);
    if (prev !== this.dynScale) this.resize();

    // Remember what this device can sustain, throttled so localStorage is barely touched.
    this.perfT += 0.6;
    if (this.perfT >= 10 && this.fps > 1 && this.fps < 240) {
      this.perfT = 0;
      const size = this.renderer.getDrawingBufferSize(this.sizeV);
      savePerf({ tier: this.autoTier, dyn: this.dynScale, fps: Math.round(this.fps), px: Math.round(size.x * size.y), ua: navigator.userAgent, ts: Date.now() });
    }
  }

  /** Forget the learned profile (settings panel). */
  resetPerfMemory() {
    clearPerf();
    this.autoTier = 0;
    this.dynScale = 1;
    this.resize();
  }

  /** Advance and draw one frame. */
  tick(step: number, draw = true) {
    // the wheel crawls the world, never the interface
    const dt = Math.max(0, step) * (this.wheel ? 0.25 : 1);
    this.now += dt;
    const paused = this.phase === "paused";
    this.taps = this.input.poll(dt);
    let fxDt = 0;
    if (!paused) {
      const held = this.phase === "fight";
      const dir = this.view.toWorld(this.input.stick.x, this.input.stick.y);
      const intent: Intent = {
        mx: held && !this.wheel ? dir.mx : 0,
        mz: held && !this.wheel ? dir.mz : 0,
        taps: held && !this.wheel ? this.taps : [],
        lightHeld: held && !this.wheel && this.input.isHeld("light"),
        heavyHeld: held && !this.wheel && this.input.isHeld("heavy"),
        guardHeld: held && !this.wheel && this.input.isHeld("guard"),
      };
      const t0 = this.world.time;
      this.world.update(dt, intent);
      // effects keep drifting a little even while a hit is frozen
      fxDt = Math.max(this.world.time - t0, dt * 0.18);
      this.fxTime += fxDt;
    }
    this.vfx.begin(this.fxTime, this.now, this.rageGlow);
    this.events();
    this.sync(paused ? 0 : fxDt);
    this.vfx.end();
    this.view.update(this.phase === "title" || this.phase === "loading" ? "title" : "fight", this.world, dt, this.now, this.input.camX, this.input.camY, this.settings.shake, this.heroBody);
    if (this.view.view !== "chase") this.view.aim(this.input.camX, this.input.camY, dt);
    this.input.camX = this.input.camY = 0;
    // the soft key travels with the camera, so the side we look at is always modelled
    const yaw = this.view.yaw - 0.55;
    this.fill.position.set(Math.sin(yaw) * 6, 5.5, Math.cos(yaw) * 6);
    this.decay(dt);
    // a paused frame never changes: draw it once and let the GPU rest
    if (draw && (!paused || this.dirty)) {
      this.draw();
      this.dirty = false;
    }
    this.hud(dt);
  }

  private decay(dt: number) {
    const k = (r: number) => Math.exp(-r * dt);
    this.shock *= k(9);
    this.flash *= k(8);
    this.ink = Math.max(0, this.ink - dt * 12);
    this.speed *= k(5);
    this.hurt *= k(3.5);
    this.flashE *= k(10);
    this.beamLight.intensity *= k(7);
    this.cineT = Math.max(0, this.cineT - dt);
    this.ghostAmt *= k(4);
    this.slowMix += ((this.world.slow > 0 ? 1 : 0) - this.slowMix) * (1 - k(8));
    this.fade = Math.max(0, this.fade - dt * 1.6);
    this.flashLight.intensity = this.flashE;
  }

  /* ---------------- events: sound, sparks, camera ---------------- */

  private buzz(ms: number | number[]) {
    if (this.settings.vibration) navigator.vibrate?.(ms);
  }
  private screenPoint(p: THREE.Vector3) {
    const v = this.tmp.copy(p).project(this.view.cam);
    this.center.set(THREE.MathUtils.clamp(v.x * 0.5 + 0.5, 0, 1), THREE.MathUtils.clamp(v.y * 0.5 + 0.5, 0, 1));
  }
  private number(at: THREE.Vector3, text: string, cls: string) {
    if (!this.settings.numbers) return;
    const v = this.tmp.copy(at);
    v.y += 0.25;
    v.project(this.view.cam);
    if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return;
    const el = document.createElement("span");
    el.className = `dmg ${cls}`;
    el.textContent = text;
    el.style.left = `${(v.x * 0.5 + 0.5) * 100 + (Math.random() - 0.5) * 4}%`;
    el.style.top = `${(-v.y * 0.5 + 0.5) * 100}%`;
    el.addEventListener("animationend", () => el.remove());
    this.numbersEl.appendChild(el);
    while (this.numbersEl.childElementCount > 14) this.numbersEl.firstElementChild!.remove();
  }
  private addCrack(at: THREE.Vector3, r: number) {
    this.cracks[this.crackI] = { at: at.clone(), r, t: this.fxTime, angle: Math.random() * 6.28 };
    this.crackI = (this.crackI + 1) % MAX_CRACKS;
  }

  private events() {
    const w = this.world;
    for (const e of w.events) this.event(e);
    w.events.length = 0;
  }
  private event(e: Ev) {
    const fx = this.vfx;
    const a = this.foley;
    switch (e.k) {
      case "hit": {
        fx.impact(e.at, e.dir, e.power);
        if (e.power >= 1.4) {
          fx.impactStar(e.at, e.power);
          if (this.rageGlow > 0.2 || e.power >= 1.9) fx.smoke(e.at, e.power >= 1.9 ? 3 : 1, 0.3, 0.45, 1);
        }
        a.hit(e.power);
        this.view.shake(0.09 + e.power * 0.2);
        this.flashE = Math.max(this.flashE, 3 + e.power * 7);
        this.flashLight.position.copy(e.at).addScaledVector(e.dir, -0.7);
        this.flashLight.position.y += 0.35;
        if (e.power > 0.95) {
          this.shock = Math.max(this.shock, (e.power - 0.75) * 0.75);
          this.screenPoint(e.at);
          this.view.kick = Math.min(this.view.kick, -3 * (e.power - 0.9));
        }
        // Normal punches: the impact lands a realistic ground ripple — grass ring, flat glow ring, dust kick
        if (!e.heavy && e.power <= 1.05 && this.world.hero.rage <= 0) {
          const p = e.at;
          this.shock2.push({ x: p.x, z: p.z, t: this.fxTime, r: 1.05 + e.power * 1.5, s: 0.38 + e.power * 0.28 });
          fx.ring(this.tmp4.set(p.x, 0, p.z), this.tmp3.set(0, 1, 0), 0.46 + e.power * 0.78, true, 0.34 + e.power * 0.42);
          fx.dust(p, 3 + Math.round(e.power * 6), 0.65 + e.power * 0.75, 0.11 + e.power * 0.1);
          this.shock = Math.max(this.shock, e.power * 0.22);
        }
        this.number(e.at, String(e.dmg), e.heavy ? "heavy" : "");
        this.buzz(e.heavy ? 28 : 9);
        break;
      }
      case "kill":
        fx.impact(e.at, e.dir, Math.max(1.2, e.power));
        fx.impactStar(e.at, Math.max(1.3, e.power));
        if (this.rageGlow > 0.2) fx.smoke(e.at, 4, 0.4, 0.55, 1.2);
        if (this.world.hero.state !== "super") fx.reclaim(e.at, this.heroBody.pos[B.chest], 26);
        a.shatter(e.power);
        this.view.shake(0.18);
        if (e.foe.kind === "boss") {
          this.ink = 1;
          this.flash = 1.1;
          this.screenPoint(e.at);
          this.onCallout({ kind: "flash", text: "Colossus shattered" });
        }
        break;
      case "trail": {
        const s = e.foe.scale;
        const prev = this.trails.get(e.foe.id);
        const from = prev && prev.distanceTo(e.at) < 0.6 ? prev : e.at.clone().addScaledVector(e.dir, -0.14);
        const mx = (from.x + e.at.x) / 2;
        const mz = (from.z + e.at.z) / 2;
        const half = from.distanceTo(e.at) / 2 + 0.12;
        const k = Math.min(1, e.speed / 9);
        if (e.feet) {
          const nx = -e.dir.z * 0.16 * s;
          const nz = e.dir.x * 0.16 * s;
          this.env.trample.splat(mx + nx, mz + nz, e.dir.x, e.dir.z, half, 0.09 * s, 1, 0.55 * k + 0.25);
          this.env.trample.splat(mx - nx, mz - nz, e.dir.x, e.dir.z, half, 0.09 * s, 1, 0.55 * k + 0.25);
        } else this.env.trample.splat(mx, mz, e.dir.x, e.dir.z, half + 0.25 * s, 0.42 * s, 1, 0.85 + 0.15 * k);
        this.trails.set(e.foe.id, e.at.clone());
        fx.dirt(e.at, e.dir, k, e.feet);
        break;
      }
      case "splat":
        fx.impact(e.at, new THREE.Vector3(0, 0.3, 0), 1.1 + e.power * 0.4);
        fx.rubble(e.at, 18 + Math.round(e.power * 12));
        a.boom(0.7);
        this.view.shake(0.35 + e.power * 0.15);
        this.shock = Math.max(this.shock, 0.45);
        this.screenPoint(e.at);
        this.onCallout({ kind: "move", text: "Stone splat!" });
        WORLD.uGlow.value = Math.max(WORLD.uGlow.value, 0.6);
        break;
      case "bounce":
        fx.slam(e.at, 0.7 * e.power);
        fx.dirt(e.at, new THREE.Vector3(0, 1, 0), 1, false);
        this.env.trample.splat(e.at.x, e.at.z, 1, 0, 0.55, 0.55, 1, 0.8);
        this.shock2.push({ x: e.at.x, z: e.at.z, t: this.fxTime, r: 2.4, s: 1 });
        a.hit(1.2);
        this.view.shake(0.3);
        break;
      case "combo":
        this.onCallout({ kind: "flash", text: e.name, sub: `+${e.bonus.toLocaleString()}` });
        a.chime(0.8);
        break;
      case "fire":
        a.whoosh(1.6);
        a.chime(0.6);
        fx.crescent(e.at, e.dir, e.power);
        this.view.kick = 6;
        this.speed = Math.max(this.speed, 0.5);
        break;
      case "finisher":
        this.view.kick = -9;
        this.flash = 0.4;
        this.screenPoint(e.at);
        this.shock = 0.9;
        a.boom(1);
        fx.leaf(e.at, 60, 0.6);
        break;
      case "rageStart":
        a.latch(true);
        a.gather(1);
        this.view.cut();
        this.view.shake(0.35);
        this.onCallout({ kind: "flash", text: "AWAKENING", sub: "Fiery Rage" });
        this.buzz(35);
        break;
      case "rageGather":
        fx.gather(this.heroBody.pos[B.chest], true);
        fx.flame(e.at, 24, 1.0, 0.16, 1.6);
        this.shock2.push({ x: e.at.x, z: e.at.z, t: this.fxTime, r: 6, s: 0.9 });
        this.view.shake(0.5);
        break;
      case "rageBurst":
        a.gather(0);
        a.roar();
        a.boom(2.1);
        WORLD.uScatter.value = this.now;
        this.flash = 0.42;
        this.ink = 1.05;
        this.shock = 0.9;
        this.speed = 1.1;
        this.center.set(0.5, 0.5);
        this.view.shake(0.9);
        this.view.kick = -7;
        this.rageGlow = 1;
        this.beamLight.position.set(e.at.x, 3.2, e.at.z);
        this.beamLight.intensity = 70;
        fx.flame(this.heroBody.pos[B.chest], 32, 0.9, 0.16, 2.0);
        fx.slam(e.at, 1.8);
        this.shock2.push({ x: e.at.x, z: e.at.z, t: this.fxTime, r: 16, s: 1 });
        this.onCallout({ kind: "flash", text: "FIERY RAGE", sub: "Blazing fists · Kamehameha · Susanoo" });
        this.buzz([50, 40, 120]);
        break;
      case "rageEnd":
        a.latch(false);
        fx.flame(this.heroBody.pos[B.chest], 24, 0.5, 0.14, 1.2);
        this.onCallout({ kind: "flash", text: "Rage fades" });
        break;
      case "bolt":
        if (e.power < 0) fx.flame(e.at, 2, 0.3, 0.09, 1.3);
        else {
          this.fire.spawnDome(e.at, 2.0 + e.power * 0.9, 0.44);
          this.vfx.flameLight(e.at, 2.4);
          fx.blast(e.at, e.dir, e.power);
          this.env.trample.splat(e.at.x, e.at.z, 1, 0, 1.2, 1.2, 1, 0.95);
          this.flashE = Math.max(this.flashE, 11);
          this.flashLight.position.set(e.at.x, e.at.y + 0.7, e.at.z);
          if (e.power > 0.5) a.boom(0.65);
        }
        break;
      case "beam":
        this.fire.triggerBeam(e.from, e.dir, e.length, 0.95);
        this.beamFx = { from: e.from.clone(), dir: e.dir.clone(), length: e.length, t: this.now };
        fx.muzzle(e.from, e.dir, 1.6);
        a.beam();
        this.view.shake(0.8);
        this.flash = 0.34;
        this.speed = 0.9;
        this.shock = 0.65;
        this.screenPoint(e.from);
        this.beamLight.position.copy(e.from).addScaledVector(e.dir, 7);
        this.beamLight.intensity = 95;
        for (let i = 0; i < 14; i++) {
          const o = e.from.clone().addScaledVector(e.dir, 1.5 + (i / 14) * e.length);
          this.env.trample.splat(o.x, o.z, e.dir.x, e.dir.z, 0.9, 1.2, 1, 1);
          if (i % 2 === 0) fx.flame(new THREE.Vector3(o.x, 0.25, o.z), 2, 0.5, 0.12, 1.6);
        }
        this.buzz([40, 20, 90]);
        break;
      case "pillar":
        this.fire.spawnPillar(e.at, e.radius, e.height, 1.05);
        this.fire.spawnDome(e.at, e.radius * 1.4, 0.45);
        this.vfx.flameLight(new THREE.Vector3(e.at.x, 1.3, e.at.z), 2.8);
        fx.slam(e.at, 1.1);
        fx.smoke(new THREE.Vector3(e.at.x, e.height * 0.7, e.at.z), 4, 0.6, 0.7, 1.4);
        this.pillarTops.push({ x: e.at.x, z: e.at.z, h: e.height, t: this.now });
        this.env.trample.splat(e.at.x, e.at.z, 1, 0, e.radius * 0.9, e.radius * 0.9, 1, 1);
        this.shock2.push({ x: e.at.x, z: e.at.z, t: this.fxTime, r: e.radius * 3, s: 1 });
        a.boom(0.85);
        this.view.shake(0.45);
        break;
      case "nova":
        this.fire.spawnDome(e.at, e.radius, 0.58);
        fx.slam(e.at, 1.5);
        this.shock2.push({ x: e.at.x, z: e.at.z, t: this.fxTime, r: e.radius * 2.2, s: 1 });
        a.boom(1.3);
        this.view.shake(0.65);
        this.flash = 0.55;
        break;
      case "susanoo":
        this.fire.triggerSusanoo(e.at, e.yaw);
        this.fire.spawnPillar(e.at, 2.2, 8.5, 0.75);
        this.susanooT = this.now;
        this.shock2.push({ x: e.at.x, z: e.at.z, t: this.fxTime, r: 10, s: 1 });
        a.roar();
        this.view.shake(0.55);
        this.onCallout({ kind: "flash", text: "CRIMSON SUSANOO" });
        break;
      case "susanooSlash":
        this.fire.spawnSlash(e.at, e.yaw, 0.14, 1.25, 0.65);
        a.cleave();
        this.view.shake(1.0);
        this.shock2.push({ x: e.at.x, z: e.at.z, t: this.fxTime, r: 14, s: 1 });
        break;
      case "cine":
        if (e.power > 0) {
          this.ink = 1.15;
          this.flash = 0.32;
          this.speed = 1.15;
          this.shock = 0.85;
          this.cineT = 0.65;
          this.screenPoint(e.at);
          a.boom(1.5);
          this.buzz([70, 40, 110]);
        } else this.speed = Math.max(this.speed, 0.5);
        break;
      case "blocked":
        fx.impact(e.at, e.dir, 0.5);
        a.hit(0.55);
        this.view.shake(0.16);
        this.number(e.at, "GUARDED", "guard");
        break;
      case "enemyAttack":
        a.warn(e.foe.kind !== "grunt");
        break;
      case "swing":
        a.whoosh(e.power * 0.9);
        if (e.power >= 1.5) this.speed = Math.max(this.speed, 0.4);
        break;
      case "hurt":
        fx.impact(e.at, new THREE.Vector3(0, 0.4, 0), e.heavy ? 0.9 : 0.5);
        a.hurt(e.heavy);
        this.hurt = e.heavy ? 1 : 0.65;
        this.view.shake(e.heavy ? 0.6 : 0.34);
        this.number(e.at, String(e.dmg), "hurt");
        this.buzz(e.heavy ? [50, 40, 70] : 40);
        break;
      case "block":
        fx.impact(e.at, new THREE.Vector3(0, 0.3, 0), 0.35);
        a.hit(0.5);
        this.view.shake(0.18);
        break;
      case "parry":
        fx.impact(e.at, new THREE.Vector3(0, 0.6, 0), 1.5);
        a.parry();
        this.ink = 0.85;
        this.flash = 0.28;
        this.screenPoint(e.at);
        this.view.shake(0.4);
        this.onCallout({ kind: "flash", text: "Parry", sub: "Press Strike to counter" });
        this.buzz(45);
        break;
      case "perfect": {
        // Dragon Ball Instant Transmission: leave frozen afterimage at departure, warp behind opponent!
        a.vanish();
        this.fire.spawnWarp(e.from, e.at);
        fx.vanish(e.from, e.at);
        this.ghostBody.apply(this.world.hero.player.out, e.from, this.world.hero.yaw + Math.PI, 1, this.vanishGhost.bones);
        this.vanishGhost.mesh.visible = true;
        this.vanishT = 0.65;
        this.speed = 1.2;
        this.flash = 0.32;
        this.screenPoint(e.at);
        this.view.cut();
        this.onCallout({ kind: "tiny", text: "INSTANT TRANSMISSION" });
        this.buzz([20, 18, 35]);
        break;
      }
      case "dash":
        a.dodge();
        fx.dust(e.at, 10, 1.3);
        this.speed = Math.max(this.speed, 0.75);
        this.ghostAmt = 1;
        this.view.kick = 5;
        break;
      case "jump":
        fx.dust(e.at, 8, 1.1);
        a.whoosh(0.6);
        break;
      case "land":
        fx.dust(e.at, Math.round(8 * e.power) + 4, 1.4 * e.power, 0.22);
        if (e.power > 0.8) a.hit(0.45);
        break;
      case "slam":
        fx.slam(e.at, e.power);
        this.shock2.push({ x: e.at.x, z: e.at.z, t: this.fxTime, r: 2 + e.power * 3.5, s: 1 });
        this.env.trample.splat(e.at.x, e.at.z, 1, 0, 0.5 + e.power * 0.4, 0.5 + e.power * 0.4, 1, Math.min(1, 0.35 + e.power * 0.3));
        if (e.power >= 1) a.boom(Math.min(e.power, 1.4));
        else a.hit(0.9);
        this.view.shake(0.25 + e.power * 0.22);
        this.shock = Math.max(this.shock, e.power * 0.3);
        this.screenPoint(e.at);
        this.flashE = Math.max(this.flashE, 9 * e.power);
        this.flashLight.position.set(e.at.x, 0.9, e.at.z);
        break;
      case "crack":
        this.addCrack(e.at, e.radius);
        break;
      case "move":
        this.onCallout({ kind: "move", text: e.name });
        break;
      case "warn":
        a.warn(e.foe.kind !== "grunt");
        break;
      case "wave":
        this.onCallout({ kind: "wave", text: e.boss ? "The Colossus" : `Wave ${e.n}`, sub: e.boss ? `Wave ${e.n}` : e.n === 1 ? "Chain Strikes, then finish with Heavy" : e.n === 2 ? "Guard just before a blow to parry it" : e.n === 3 ? "Dash at the last instant to slow time" : undefined });
        a.intensity = e.boss ? 2 : 1;
        a.chime(1);
        break;
      case "clear":
        this.onCallout({ kind: "clear", text: "Yard cleared", sub: "Health restored" });
        a.chime(1.2);
        break;
      case "spawn":
        fx.dust(e.foe.pos, 8, 0.8);
        break;
      case "super":
        a.latch(true);
        this.flash = 0.5;
        this.center.set(0.5, 0.5);
        break;
      case "gather":
        fx.gather(this.heroBody.pos[B.chest]);
        a.gather(1);
        break;
      case "superSlam":
        WORLD.uScatter.value = this.now;
        this.shock2.push({ x: this.world.hero.pos.x, z: this.world.hero.pos.z, t: this.fxTime, r: 20, s: 1 });
        a.gather(0);
        a.latch(false);
        a.boom(2.6);
        this.flash = 1.5;
        this.ink = 1.6;
        this.shock = 1.5;
        this.screenPoint(this.world.hero.pos);
        this.view.shake(1);
        this.buzz([90, 50, 120]);
        break;
      case "overdrive":
        this.onCallout({ kind: "flash", text: "Overdrive", sub: "Faster and stronger" });
        a.chime(1.4);
        break;
      case "ready":
        this.onCallout({ kind: "flash", text: "Golden Joinery ready" });
        a.chime(1);
        break;
      case "death":
        a.shatter(1.4);
        this.ink = 1;
        this.hurt = 1;
        break;
      case "over":
        this.setPhase("over");
        break;
    }
  }

  /* ---------------- world → visuals ---------------- */

  private limbTip(limb: Limb, out: THREE.Vector3) {
    const p = this.heroBody.pos;
    if (limb === "lh") return out.copy(p[B.middle1L]);
    if (limb === "rh") return out.copy(p[B.middle1R]);
    if (limb === "lf") return out.copy(p[B.footL]).lerp(p[B.toeL], 0.45);
    return out.copy(p[B.footR]).lerp(p[B.toeR], 0.45);
  }

  /** fire light budget: flame illumination is real lighting, so it is the first thing spent down */
  private fireLights() {
    this.vfx.setQuality(this.settings.adaptive && this.autoTier >= 2 ? 1 : 2);
  }

  /** the settings, after the adaptive tier has had its say */
  private get eff() {
    const s = this.settings;
    const t = s.adaptive ? this.autoTier : 0;
    return {
      grass: s.grass * (t >= 2 ? 0.62 : 1),
      shadowEvery: Math.max(s.shadowEvery, t >= 1 ? 2 : 1) as 1 | 2 | 3,
      resMul: t >= 3 ? 0.78 : 1,
    };
  }

  private sync(dt: number) {
    const w = this.world;
    const h = w.hero;
    const clock = this.fxTime;

    // hero skeleton
    const hp = h.player;
    hp.evaluate();
    const yaw = h.yaw + hp.yaw;
    this.heroBody.apply(hp.out, h.pos, yaw, 1, this.hero.bones);

    // scarf
    this.scarf.lift = h.state === "super" ? LIFT(h.t) : h.overdrive > 0 ? 0.18 : 0;
    this.scarf.gust.set(0, h.state === "super" && h.t > 2.26 && h.t < 2.6 ? 24 : 0, 0);
    this.scarf.step(this.heroBody, Math.min(dt, 0.05));

    // seams: ambient glow plus a pulse down whichever limb is about to land
    const u = this.hero.uniforms;
    u.uTime.value = this.now;
    const od = h.overdrive > 0 ? Math.min(1, h.overdrive / 0.6) : 0;
    const L = [0, 0, 0, 0, 0];
    const W = [3, 3, 3, 3, 3];
    const m = h.state === "move" ? h.move : null;
    if (m)
      for (const d of m.hits) {
        const q = hp.t - d.t;
        if (q < -0.2 || q > 0.4) continue;
        const e = (q < 0 ? ((q + 0.2) / 0.2) ** 2 : Math.exp(-q * 8)) * Math.min(d.power, 1.6);
        const i = LIMB_ID[d.limb];
        L[i] = Math.max(L[i], e);
        if (q < 0.08) W[i] = THREE.MathUtils.clamp((q + 0.18) / 0.18, 0, 1.2);
      }
    u.uLimb.value = L;
    u.uWave.value = W;
    const meterGlow = h.meter >= 100 ? 0.14 + 0.1 * Math.sin(this.now * 6) : 0;
    u.uCharge.value = h.state === "super" ? SUPER_CHARGE(h.t) : 0.2 + meterGlow + od * 0.3;
    u.uOpen.value = h.state === "super" ? SUPER_OPEN(h.t) : od * 0.3;
    const transforming = h.state === "transform";
    const rageTarget = h.rage > 0 ? 1 : transforming ? THREE.MathUtils.smoothstep(h.t, 0.2, 1.24) : 0;
    this.rageGlow += (rageTarget - this.rageGlow) * Math.min(1, dt * (rageTarget > this.rageGlow ? 10 : 5));
    WORLD.uRage.value = this.rageGlow;
    u.uRage.value = this.rageGlow * (0.85 + 0.15 * Math.sin(this.now * 9));
    u.uFP.value = this.view.view === "first" && !transforming && h.state !== "super" ? 1 : 0;
    if (transforming) {
      u.uOpen.value = Math.max(u.uOpen.value, THREE.MathUtils.smoothstep(h.t, 0.35, 1.18) * 0.85 * (1 - THREE.MathUtils.smoothstep(h.t, 1.35, 2.0)));
      u.uCharge.value = Math.max(u.uCharge.value, 0.4 + THREE.MathUtils.smoothstep(h.t, 0.2, 1.25) * 1.1);
    }
    u.uEye.value = h.state === "dead" ? Math.max(0, 0.8 - h.t) : 0.8 + od * 0.7 + (h.state === "super" || transforming ? 0.9 : 0);
    u.uFlash.value = this.hurt * 0.8 + (h.invuln > 0 && h.state !== "dash" && h.state !== "super" && !transforming && this.phase === "fight" ? 0.12 + 0.12 * Math.sin(this.now * 30) : 0);

    // brush-stroke trails
    if (m?.trails && dt > 0)
      for (const [limb, t0, t1] of m.trails)
        if (hp.t >= t0 && hp.t <= t1) this.vfx.trail(LIMB_ID[limb] - 1, this.limbTip(limb, this.tmp), (limb === "lf" || limb === "rf" ? 0.17 : 0.11) * (1 + this.rageGlow * 0.45));
    if (od > 0 && dt > 0 && Math.random() < dt * 30) this.vfx.leaf(this.heroBody.pos[B.chest], 1, 0.3);

    // Update 3D volumetric fire effects (always-active fiery fists, Kamehameha charge orb & beam, Crimson Susanoo, fireballs, pillars, domes)
    const hb = this.heroBody.pos;
    const fL = this.limbTip("lh", this.tmp2);
    const fR = this.limbTip("rh", this.tmp3);
    const dirL = this.tmp4.copy(fL).sub(hb[B.foreL]).normalize();
    const dirR = this.tmp5.copy(fR).sub(hb[B.foreR]).normalize();

    // The punch is visible before it lands: heavy blows drag fire into the striking limb while winding up
    let ant = 0;
    if (m && m.hits.length && h.state === "move") {
      const nh = m.hits[h.hitIdx];
      if (nh && nh.power >= 1.15) {
        const q = (nh.t - hp.t) / 0.2;
        if (q > 0 && q < 1) {
          ant = (1 - q) * Math.min(1, nh.power - 0.35);
          const limb = nh.limb === "lh" || nh.limb === "lf" ? fL : fR;
          if (Math.random() < dt * 60) this.vfx.reclaim(this.tmp.copy(limb).add(this.tmp4.set(S(), S() * 0.6, S()).multiplyScalar(0.55)), limb, 1);
        }
      }
    }
    this.fire.setAnticipation(ant);
    const beamCharging =
      h.state === "move" && m?.id === "rBeamCharge"
        ? Math.min(1, 0.25 + h.charge * 0.75)
        : h.state === "move" && m?.id === "rBeamInstant" && hp.t < 0.62
          ? THREE.MathUtils.smoothstep(hp.t, 0.08, 0.6)
          : 0;
    const chargePos = this.tmp.copy(fL).lerp(fR, 0.5);
    this.fire.update(dt, this.now, this.rageGlow, fL, fR, dirL, dirR, beamCharging, chargePos, w.projectiles, this.view.view === "first", this.view.cam);

    // Subtle rising flame wisps from the blazing fists & footsteps (skipped on fists in first-person so no sprite blocks the lens)
    if (this.rageGlow > 0.15 && dt > 0 && Math.random() < dt * 36) {
      if (this.view.view !== "first") {
        this.vfx.flame(fL, 1, 0.1, 0.065, 1.3);
        this.vfx.flame(fR, 1, 0.1, 0.065, 1.3);
      }
      if (hb[B.footL].y < 0.25) this.vfx.flame(hb[B.footL], 1, 0.16, 0.055, 0.8);
    }

    // The Kamehameha's far end: a fountain of sparks and smoke where the beam is grinding the air
    if (this.beamFx && this.now - this.beamFx.t < 0.9 && dt > 0) {
      const b = this.beamFx;
      const tip = this.tmp.copy(b.from).addScaledVector(b.dir, b.length);
      this.vfx.flame(tip, 3, 0.5, 0.15, 1.7);
      if (Math.random() < 0.5) this.vfx.spark(tip, S() * 5, 2 + Math.random() * 5, S() * 5, 0.35, 0.015, 0);
      if (Math.random() < dt * 9) this.vfx.smoke(tip, 1, 0.5, 0.6, 1.2);
      if (Math.random() < dt * 6) {
        const mid = this.tmp2.copy(b.from).addScaledVector(b.dir, b.length * Math.random());
        this.vfx.flame(new THREE.Vector3(mid.x, 0.3, mid.z), 2, 0.4, 0.12, 1.4);
      }
    }
    // Embers spiral up around the Susanoo while it stands
    if (this.now - this.susanooT < 1.7 && dt > 0 && Math.random() < dt * 55) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.8 + Math.random() * 1.4;
      this.vfx.flame(new THREE.Vector3(h.pos.x + Math.cos(a) * r, Math.random() * 4.5, h.pos.z + Math.sin(a) * r), 1, 0.2, 0.13, 2.1);
    }
    // Pillar tops keep boiling for a moment after they erupt
    this.pillarTops = this.pillarTops.filter((p) => {
      if (this.now - p.t > 1.1) return false;
      if (dt > 0 && Math.random() < dt * 26) this.vfx.flame(new THREE.Vector3(p.x + S() * 0.5, p.h * (0.8 + Math.random() * 0.2), p.z + S() * 0.5), 1, 0.3, 0.14, 1.6);
      return true;
    });

    // afterimages + Instant Transmission frozen vanish ghost
    const slot = this.history[this.histI];
    if (dt > 0) {
      slot.pose.set(hp.out);
      slot.pos.copy(h.pos);
      slot.yaw = yaw;
      slot.t = clock;
      this.histI = (this.histI + 1) % HIST;
    }
    if (this.vanishT > 0) {
      this.vanishT = Math.max(0, this.vanishT - dt);
      this.vanishGhost.u.uA.value = (this.vanishT / 0.65) * 1.1;
      this.vanishGhost.mesh.visible = this.vanishT > 0;
    }
    const ghosting = Math.max(this.ghostAmt, m?.ghost ? 0.65 : 0, od * 0.4, this.rageGlow * 0.25);
    this.ghosts.forEach((g, i) => {
      const want = clock - (i + 1) * 0.045;
      let past: (typeof this.history)[number] | null = null;
      for (const s of this.history) if (s.t >= 0 && s.t <= want && (!past || s.t > past.t)) past = s;
      g.mesh.visible = ghosting > 0.05 && !!past && past.pos.distanceToSquared(h.pos) + Math.abs(past.t - clock) > 0.02;
      if (!g.mesh.visible || !past) return;
      this.ghostBody.apply(past.pose, past.pos, past.yaw, 1, g.bones);
      g.u.uA.value = ghosting * (1 - i / 3.5) * 0.8;
    });

    this.syncFoes();
    this.syncFloor();

    // sun follows the fight, snapped to shadow texels so edges do not crawl
    const texel = 16 / (this.settings.shadows || 2048);
    const fx = Math.round(h.pos.x / texel / 4) * texel * 4;
    const fz = Math.round(h.pos.z / texel / 4) * texel * 4;
    this.sun.target.position.set(fx, 0.8, fz);
    this.sun.position.copy(this.sun.target.position).addScaledVector(SUN, 22);

    SUN_VIS.value = 1 - cloudShadeAt(h.pos.x, h.pos.z, this.now) * 0.5;
    this.env.update(this.now, this.view.cam, this.eff.grass, h.pos.x, h.pos.z);
    this.trampleFrame(dt);
  }

  /** Point at something outside the frame; returns 1 if an arrow was used. */
  private threat(i: number, at: THREE.Vector3) {
    const cam = this.view.cam;
    const v = this.tmp.copy(at).applyMatrix4(cam.matrixWorldInverse);
    const behind = v.z > 0;
    v.applyMatrix4(cam.projectionMatrix);
    let x = behind ? -v.x : v.x;
    let y = behind ? -v.y : v.y;
    if (!behind && Math.abs(x) < 0.94 && Math.abs(y) < 0.94) return 0;
    if (behind && Math.abs(y) < 0.3) y = -1;
    const k = 0.9 / Math.max(Math.abs(x), Math.abs(y), 0.001);
    x *= k;
    y *= k;
    const el = this.threats[i];
    el.style.display = "block";
    el.style.left = `${(x * 0.5 + 0.5) * 100}%`;
    el.style.top = `${(-y * 0.5 + 0.5) * 100}%`;
    el.style.transform = `translate(-50%,-50%) rotate(${Math.atan2(-y, x / cam.aspect)}rad)`;
    return 1;
  }



  private syncFoes() {
    const w = this.world;
    const h = w.hero;
    let used = 0;
    w.foes.forEach((f: Foe, i) => {
      const slot = this.slots[i];
      const v = slot.view;
      const on = f.state !== "off";
      v.mesh.visible = on;
      if (!on) {
        slot.live = false;
        return;
      }
      const u = v.u;
      const fresh = slot.serial !== f.serial || !slot.live;
      if (fresh) {
        slot.serial = f.serial;
        slot.live = true;
        u.uSeed.value = f.serial * 7.3 + i;
      }
      const dead = f.state === "dead";
      // the body freezes at the moment it breaks; the shards take over
      if (!dead || fresh) {
        f.player.evaluate();
        slot.body.apply(f.player.out, f.pos, f.yaw + f.player.yaw, f.scale, v.bones);
      }
      const pos = slot.body.pos;
      const boss = f.kind === "boss";
      u.uDamage.value = Math.max(f.damage, boss ? 0.3 : f.kind === "brute" ? 0.2 : 0.11);
      u.uPulse.value = f.pulse;
      u.uBurn.value = f.burn > 0 ? Math.min(1, f.burn / 2.5) : 0;
      if (f.burn > 0 && this.rageGlow > 0) this.vfx.flame(this.tmp.set(f.pos.x, 0.9 * f.scale + f.pos.y, f.pos.z), 2, 0.4 * f.scale, 0.11, 1.2);
      let warn = 0;
      if (f.state === "attack" && f.attack) {
        const next = f.attack.hits[f.attackHit];
        if (next !== undefined) {
          const left = next - f.player.t;
          if (left < 0.5) {
            const q = 1 - left / 0.5;
            warn = q * (0.7 + 0.3 * Math.sin(this.now * 34));
            if (f.attack.arc >= 80) {
              const ahead = f.attack.arc >= 180 ? 0 : f.attack.range * 0.45;
              this.vfx.mark(f.pos.x + Math.sin(f.yaw) * ahead, f.pos.z + Math.cos(f.yaw) * ahead, f.attack.range * (f.attack.arc >= 180 ? 1 : 0.65), q, RED, false);
            } else this.vfx.mark(f.pos.x, f.pos.z, 0.75 * f.scale, q, RED, false);
          }
        }
      }
      u.uWarn.value = warn;

      if (dead) {
        v.setShattered(true);
        u.uShatter.value = f.t + 0.0005;
        u.uPow.value = f.deathPow;
        u.uDir.value.copy(f.deathDir);
        u.uHit.value.copy(f.hitAt);
        u.uSink.value = 0.16 * THREE.MathUtils.smoothstep(f.t, 2.4, 3.3);
        u.uEye.value = Math.exp(-f.t * 5);
      } else if (f.state === "spawn" && f.t < 0.85) {
        const x = THREE.MathUtils.smoothstep(f.t / 0.85, 0, 1);
        v.setShattered(true);
        u.uShatter.value = (1 - x) * 0.95 + 0.0005;
        u.uPow.value = 0.62;
        u.uDir.value.set(0, 0, 0);
        u.uHit.value.copy(pos[B.chest]);
        u.uSink.value = 0.1 * (1 - THREE.MathUtils.smoothstep(f.t / 0.85, 0, 0.25));
        u.uEye.value = x * x;
      } else {
        v.setShattered(false);
        u.uShatter.value = 0;
        u.uSink.value = 0;
        u.uEye.value = 1 + 0.25 * Math.sin(this.now * 9 + i * 5);
      }
      const rattle = f.rattle * 0.028 * this.settings.shake;
      v.mesh.position.set(Math.sin(this.now * 118 + i) * rattle, 0, Math.cos(this.now * 109 + i) * rattle);
      const sphere = v.mesh.boundingSphere!;
      sphere.center.copy(f.pos);
      sphere.center.y += 1 * f.scale;
      sphere.radius = dead || f.state === "spawn" ? 9 : 1.5 * f.scale;

      if (warn > 0 && this.phase === "fight" && used < this.threats.length) used += this.threat(used, pos[B.chest]);

      if (f.alive) {
        if (f.hp < f.maxHp && !boss && f.state !== "spawn") this.vfx.bar(pos[B.head].x, pos[B.head].y + 0.42 * f.scale, pos[B.head].z, f.hp / f.maxHp, 0.3 * f.scale);
        if (f === h.target && this.phase === "fight") this.vfx.mark(f.pos.x, f.pos.z, f.radius + 0.28, 1, GOLD, true);
      }
    });
    for (let i = used; i < this.threats.length; i++) this.threats[i].style.display = "none";
  }

  private syncFloor() {
    const f = this.env.groundU;
    let activeCracks = 0;
    for (let i = 0; i < MAX_CRACKS; i++) {
      const c = this.cracks[i];
      if (!c) continue;
      const d = this.fxTime - c.t;
      const big = c.r > 10;
      const close = big ? 1 - THREE.MathUtils.smoothstep(d, 4.5, 8) : 1 - THREE.MathUtils.smoothstep(d, 1.6, 3.2);
      if (close <= 0) continue;
      f.uCracks.value[activeCracks].set(c.at.x, c.at.z, c.r, c.angle);
      f.uCrackR.value[activeCracks] = c.r * (1 - Math.exp(-d * (big ? 2.6 : 9))) * close;
      f.uCrackE.value[activeCracks] = big ? 0.3 + 1.6 * Math.exp(-d * 1.4) : 0.2 + 1.0 * Math.exp(-d * 2.4);
      activeCracks++;
    }
    f.uCrackCount.value = activeCracks;
    // contact shadows: packed tightly so the shader breaks immediately after active bodies
    let n = 0;
    const put = (p: THREE.Vector3, tight: number, strength: number, height: number) => {
      if (n < MAX_CONTACT) f.uContact.value[n++].set(p.x, p.z, tight, strength * Math.exp(-Math.max(0, height) * 3));
    };
    const hb = this.heroBody.pos;
    put(hb[B.footL], 34, 0.6, hb[B.footL].y - 0.09);
    put(hb[B.footR], 34, 0.6, hb[B.footR].y - 0.09);
    put(hb[0], 6, 0.42, (hb[0].y - 0.95) * 0.5);
    for (const foe of this.world.foes) if (foe.alive) put(foe.pos, 5 / (foe.scale * foe.scale), 0.55, foe.pos.y);
    f.uContactCount.value = n;
  }

  /** Bodies press the grass flat; shockwaves roll it outward in rings. */
  private trampleFrame(dt: number) {
    const t = this.env.trample;
    const hb = this.heroBody.pos;
    const h = this.world.hero;
    for (const b of [B.footL, B.footR]) if (hb[b].y < 0.3) t.splat(hb[b].x, hb[b].z, 1, 0, 0.3, 0.3, 0.95);
    if (h.state === "dash" || (h.state === "move" && h.move?.through)) t.splat(h.pos.x, h.pos.z, Math.sin(h.yaw), Math.cos(h.yaw), 0.9, 0.55, 1);
    if (h.state === "super" && h.t > 0.5 && h.t < 1.3) t.ring(h.pos.x, h.pos.z, 1.2 + (h.t - 0.5) * 2.5, 1);
    for (const f of this.world.foes) {
      if (!f.alive) continue;
      if (f.state === "down" || f.state === "slide") t.splat(f.pos.x, f.pos.z, Math.sin(f.yaw), Math.cos(f.yaw), 0.85 * f.scale, 0.42 * f.scale, 1);
      else if (f.pos.y < 0.3) t.splat(f.pos.x, f.pos.z, 1, 0, 0.42 * f.scale, 0.42 * f.scale, 0.85);
      if (f.state !== "slide" && f.state !== "skid") this.trails.delete(f.id);
    }
    for (const p of this.world.projectiles) {
      if (p.pos.y < 2.2) t.splat(p.pos.x, p.pos.z, p.dir.x, p.dir.z, 0.7, 0.8, 1, p.kind === "crescent" ? 0.35 : 0.7);
      if (p.kind === "crescent") this.vfx.leaf(this.tmp.set(p.pos.x, 0.6, p.pos.z), 1, 0.4);
      else this.vfx.flame(p.pos, 1, 0.22, p.kind === "meteor" ? 0.16 : 0.1, 0.8);
    }
    this.shock2 = this.shock2.filter((s) => {
      const age = this.fxTime - s.t;
      const life = 0.45 + s.r * 0.03;
      if (age > life) return false;
      t.ring(s.x, s.z, 0.4 + s.r * (1 - Math.pow(1 - age / life, 2)), s.s * (1 - age / life));
      return true;
    });
    t.update(this.renderer, Math.max(dt, 1 / 240));
    WORLD.uGlow.value = Math.max(this.world.hero.overdrive > 0 ? 0.7 : 0, WORLD.uGlow.value - dt * 0.8, this.world.hero.state === "super" ? 1.4 : 0);
  }

  /* ---------------- draw ---------------- */

  private draw() {
    const cam = this.view.cam;
    if (this.settings.shadows > 0) {
      const every = this.eff.shadowEvery;
      this.renderer.shadowMap.autoUpdate = every === 1;
      if (every > 1 && this.framesSinceShadow++ >= every) {
        this.renderer.shadowMap.needsUpdate = true;
        this.framesSinceShadow = 0;
      }
    } else this.renderer.shadowMap.autoUpdate = false;
    const h = this.world.hero;
    const fighting = this.phase === "fight" || this.phase === "paused" || this.phase === "over";
    const calm = this.settings.shake === 0;
    const st: PostState = {
      time: this.now,
      shock: calm ? this.shock * 0.3 : Math.min(this.shock + (this.cineT > 0 ? 0.5 : 0), 1.8),
      center: this.center,
      ink: Math.min(1, this.ink),
      flash: this.flash,
      fade: this.fade,
      speed: calm ? 0 : Math.max(this.speed * (this.cineT > 0 ? 1.7 : 1), h.state === "move" && h.move?.id === "flyKick" ? 0.6 : 0),
      hurt: Math.max(this.hurt, fighting && h.hp > 0 && h.hp < 28 ? 0.28 + 0.14 * Math.sin(this.now * 5) : 0),
      slow: this.slowMix,
      overdrive: h.overdrive > 0 ? 1 : 0,
      rage: this.rageGlow,
      heat: this.rageGlow,
      hero: this.tmp.set(h.pos.x, h.pos.y + 1.05, h.pos.z),
      focus: cam.position.distanceTo(this.tmp),
      cine: this.phase === "title" ? 0.6 : h.state === "super" || h.state === "transform" ? 0.75 : 0.3,
    };
    this.post.render(this.scene, cam, st);
  }

  /* ---------------- hud ---------------- */

  private hud(dt: number) {
    this.hudT -= dt;
    if (this.hudT > 0) return;
    this.hudT = 1 / 30;
    const w = this.world;
    const h = w.hero;
    const boss = w.foes.find((f) => f.alive && f.kind === "boss");
    this.foley.intensity = this.phase !== "fight" ? 0 : boss || h.overdrive > 0 || h.rage > 0 || h.state === "transform" ? 2 : 1;
    const size = this.renderer.getDrawingBufferSize(this.sizeV);
    this.onHud({
      phase: this.phase,
      hp: h.hp / h.maxHp,
      meter: h.meter / 100,
      ember: h.ember / this.world.emberMax,
      rage: h.rage / 24,
      skill: h.skillCd / h.skillMax,
      overdrive: h.overdrive / 10,
      wave: w.wave,
      left: w.aliveCount,
      score: w.score,
      combo: w.combo,
      comboT: w.comboT / 2.8,
      rank: rankOf(w.combo),
      boss: boss ? boss.hp / boss.maxHp : -1,
      fps: this.fps,
      pixels: `${size.x}×${size.y}`,
      tier: this.settings.adaptive ? this.autoTier : -1,
      cine: h.state === "super" || h.state === "transform" || h.cine > 0,
    });
  }

  dispose() {
    this.disposed = true;
    this.threats.forEach((t) => t.remove());
    cancelAnimationFrame(this.raf);
    document.removeEventListener("visibilitychange", this.onHidden);
    this.input.detach();
    this.foley.dispose();
    this.post?.dispose();
    this.renderer.dispose();
  }
}
