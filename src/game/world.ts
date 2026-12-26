import * as THREE from "three";
import type { FoeClips, HeroClips } from "./clips";
import { COMBOS, MOVES, MOVES_RAGE, type Button, type HitDef, type Limb, type MoveDef, type React } from "./moves";
import { ARENA_R, STONES } from "./layout";
import { PosePlayer, type Clip } from "./pose";

/** The fight itself: movement, combos, hit detection, enemy AI and waves. No rendering here. */

export { ARENA_R };
export const MAX_FOES = 12;
const MAX_ALIVE = 7;

export interface Intent {
  /** desired movement in world space, length 0..1 */
  mx: number;
  mz: number;
  taps: Button[];
  heavyHeld: boolean;
  guardHeld: boolean;
  lightHeld?: boolean;
}

export type Kind = "grunt" | "brute" | "boss";
export type FoeState = "off" | "spawn" | "move" | "dash" | "guard" | "attack" | "flinch" | "stagger" | "air" | "down" | "getup" | "dead" | "slide" | "skid" | "held";

interface FoeAttack {
  /** one of the hero’s own clips, so a Hollow attacks exactly like he does */
  clip: string;
  dur: number;
  cancel: number;
  hits: number[];
  range: number;
  arc: number;
  dmg: number;
  kb: number;
  lift: number;
  power: number;
  heavy: boolean;
  down?: boolean;
  react?: React;
  limb: Limb;
  /** the distance at which it is chosen */
  from: number;
  /** forward burst while it plays */
  rush?: number;
  /** the rest of the string */
  next?: string[];
}
const am = (
  clip: string,
  dur: number,
  cancel: number,
  hits: number[],
  o: Partial<FoeAttack> = {},
): FoeAttack => ({ clip, dur, cancel, hits, range: 2, arc: 70, dmg: 9, kb: 4, lift: 0, power: 0.8, heavy: false, limb: "rh", from: 2.1, ...o });

const AM: Record<string, FoeAttack> = {
  jab: am("jab", 0.36, 0.15, [0.095], { dmg: 6, range: 1.8, next: ["cross", "elbow"] }),
  cross: am("cross", 0.4, 0.18, [0.11], { dmg: 7, limb: "lh", power: 0.9, react: "skid", next: ["hook", "frontKick"], from: 2.2 }),
  hook: am("hook", 0.44, 0.2, [0.125], { dmg: 8, arc: 95, power: 1, kb: 5, react: "spin", next: ["back"] }),
  frontKick: am("frontKick", 0.5, 0.2, [0.15], { dmg: 7, limb: "lf", kb: 6, power: 0.9, react: "skid", next: ["roundhouse"], from: 2.4 }),
  roundhouse: am("roundhouse", 0.56, 0.26, [0.17], { limb: "rf", dmg: 9, range: 2.3, arc: 110, power: 1.1, kb: 6, react: "spin", next: ["spinHook"], from: 2.5 }),
  spinHook: am("spinHook", 0.66, 0.44, [0.24], { limb: "lf", dmg: 12, range: 2.5, arc: 130, power: 1.4, kb: 11, down: true, react: "slide", from: 2.6 }),
  elbow: am("elbow", 0.5, 0.26, [0.14], { dmg: 8, range: 1.7, kb: 5, power: 1, react: "skid", next: ["knee"], from: 1.8 }),
  knee: am("knee", 0.58, 0.3, [0.17], { limb: "rf", dmg: 9, range: 1.7, lift: 5, power: 1.1, from: 1.8 }),
  axe: am("axe", 0.74, 0.46, [0.335], { limb: "rf", dmg: 13, range: 2.3, power: 1.4, kb: 3, down: true, react: "spike", next: ["elbow"], from: 2.4 }),
  upper: am("upper", 0.66, 0.3, [0.17], { dmg: 11, range: 1.9, lift: 9, power: 1.3, from: 1.9 }),
  back: am("back", 0.72, 0.48, [0.25], { limb: "lf", dmg: 14, range: 2.6, power: 1.5, kb: 15, down: true, react: "slide", from: 2.7 }),
  lowSweep: am("lowSweep", 0.62, 0.4, [0.24], { limb: "rf", dmg: 8, range: 2.5, arc: 150, power: 1, lift: 5, react: "spin", from: 2.5 }),
  sweep: am("sweep", 0.96, 0.68, [0.24, 0.44], { limb: "rf", dmg: 8, range: 3, arc: 180, power: 1.1, kb: 4, lift: 4, react: "spin", heavy: true, from: 3 }),
  palms: am("palms", 0.68, 0.44, [0.2], { limb: "rh", dmg: 15, range: 3.2, arc: 60, power: 1.7, kb: 15, down: true, heavy: true, react: "slide", from: 3.2 }),
  flyKick: am("flyKick", 0.7, 0.5, [0.2], { limb: "rf", dmg: 12, range: 2.4, power: 1.4, kb: 12, down: true, rush: 9, react: "slide", from: 3.6, heavy: true }),
  lunge: am("lungePunch", 0.48, 0.18, [0.13], { dmg: 9, range: 2.4, power: 1, kb: 6, rush: 7, react: "skid", from: 3.4, next: ["knee"] }),
  charge: am("shoulderCharge", 0.62, 0.32, [0.2], { limb: "lh", dmg: 10, range: 2, arc: 95, power: 1.2, kb: 9, rush: 10, heavy: true, react: "skid", from: 3.4, next: ["tigerPalm"] }),
  tigerPalm: am("tigerPalm", 0.62, 0.42, [0.2], { dmg: 16, range: 2.8, power: 1.7, kb: 17, down: true, heavy: true, react: "slide", from: 2.9 }),
  hammer: am("doubleHammer", 0.62, 0.42, [0.22], { limb: "rh", dmg: 15, range: 2.2, arc: 80, power: 1.6, kb: 2, down: true, heavy: true, react: "spike", from: 2.2 }),
  toss: am("toss", 0.75, 0.58, [0.12], { limb: "rh", dmg: 6, range: 1.8, power: 0.9, kb: 3, heavy: true, from: 1.9 }),
};
const ATTACKS: Record<Kind, string[]> = {
  grunt: ["jab", "cross", "hook", "frontKick", "roundhouse", "elbow", "knee", "lunge", "lowSweep"],
  brute: ["axe", "hammer", "charge", "tigerPalm", "back", "palms", "spinHook", "sweep", "upper"],
  boss: ["spinHook", "sweep", "palms", "back", "flyKick", "hammer", "tigerPalm", "roundhouse", "lunge", "axe", "charge", "toss"],
};
const SPEC: Record<Kind, { scale: number; hp: number; poise: number; speed: number; radius: number }> = {
  grunt: { scale: 1, hp: 46, poise: 0, speed: 3.5, radius: 0.34 },
  brute: { scale: 1.36, hp: 165, poise: 60, speed: 2.9, radius: 0.5 },
  boss: { scale: 1.75, hp: 560, poise: 130, speed: 3.1, radius: 0.66 },
};

export class Foe {
  kind: Kind = "grunt";
  state: FoeState = "off";
  t = 0;
  scale = 1;
  radius = 0.34;
  hp = 1;
  maxHp = 1;
  poise = 0;
  speed = 2;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  yaw = 0;
  attack: FoeAttack | null = null;
  attackHit = 0;
  /** the remainder of the string it is committed to */
  chain: string[] = [];
  /** seconds of guard still held */
  guard = 0;
  guardCd = 1;
  dodgeCd = 2;
  dashCd = 2;
  startedAt = 0;
  wobble = 0;
  burn = 0;
  readonly desired = new THREE.Vector3();
  cooldown = 1;
  token = false;
  strafe = 1;
  flinchSide = 1;
  /** recent damage, drives the glow of the seams */
  pulse = 0;
  rattle = 0;
  damage = 0;
  /** direction and strength of the killing blow */
  readonly deathDir = new THREE.Vector3();
  readonly hitAt = new THREE.Vector3();
  deathPow = 1;
  serial = 0;
  /** yaw speed while tumbling, rad/s */
  spin = 0;
  /** bounce off the ground once on landing */
  bounce = false;
  trailAcc = 0;
  readonly player: PosePlayer;
  readonly id: number;
  constructor(id: number, clip: Clip) {
    this.id = id;
    this.player = new PosePlayer(clip);
  }
  get alive() {
    return this.state !== "off" && this.state !== "dead";
  }
  get targetable() {
    return this.alive && !(this.state === "spawn" && this.t < 0.6);
  }
}

export type HeroState = "intro" | "free" | "move" | "dash" | "guard" | "air" | "hurt" | "down" | "getup" | "super" | "transform" | "dead";

export type Ev =
  | { k: "hit"; foe: Foe; at: THREE.Vector3; dir: THREE.Vector3; power: number; dmg: number; heavy: boolean }
  | { k: "kill"; foe: Foe; at: THREE.Vector3; dir: THREE.Vector3; power: number }
  | { k: "swing"; power: number }
  | { k: "hurt"; at: THREE.Vector3; dmg: number; heavy: boolean }
  | { k: "block" | "parry"; at: THREE.Vector3 }
  | { k: "perfect"; at: THREE.Vector3; from: THREE.Vector3; foe: Foe }
  | { k: "jump" | "dash" | "land"; at: THREE.Vector3; power: number }
  | { k: "slam"; at: THREE.Vector3; power: number }
  | { k: "crack"; at: THREE.Vector3; radius: number }
  | { k: "move"; name: string }
  | { k: "warn"; foe: Foe; time: number; radius: number }
  | { k: "wave"; n: number; boss: boolean }
  | { k: "finisher"; at: THREE.Vector3 }
  | { k: "clear"; n: number }
  | { k: "spawn"; foe: Foe }
  | { k: "trail"; foe: Foe; at: THREE.Vector3; dir: THREE.Vector3; feet: boolean; speed: number }
  | { k: "splat"; foe: Foe; at: THREE.Vector3; power: number }
  | { k: "bounce"; foe: Foe; at: THREE.Vector3; power: number }
  | { k: "combo"; name: string; bonus: number }
  | { k: "fire"; at: THREE.Vector3; dir: THREE.Vector3; power: number }
  | { k: "rageStart"; at: THREE.Vector3 }
  | { k: "rageGather"; at: THREE.Vector3 }
  | { k: "rageBurst"; at: THREE.Vector3 }
  | { k: "rageEnd" }
  | { k: "bolt"; at: THREE.Vector3; dir: THREE.Vector3; power: number }
  | { k: "beam"; from: THREE.Vector3; dir: THREE.Vector3; length: number; power: number }
  | { k: "pillar"; at: THREE.Vector3; radius: number; height: number }
  | { k: "nova"; at: THREE.Vector3; radius: number }
  | { k: "susanoo"; at: THREE.Vector3; yaw: number }
  | { k: "susanooSlash"; at: THREE.Vector3; yaw: number }
  | { k: "cine"; at: THREE.Vector3; angle: number; power: number }
  | { k: "blocked"; at: THREE.Vector3; dir: THREE.Vector3 }
  | { k: "enemyAttack"; foe: Foe }
  | { k: "super" | "gather" | "superSlam" | "overdrive" | "death" | "over" | "ready" };

export interface Projectile {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  dir: THREE.Vector3;
  life: number;
  power: number;
  hit: Set<Foe>;
  kind: "crescent" | "bolt" | "meteor";
}

const angleTo = (dx: number, dz: number) => Math.atan2(dx, dz);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const turn = (from: number, to: number, max: number) => from + Math.max(-max, Math.min(max, wrap(to - from)));

export class Hero {
  readonly pos = new THREE.Vector3(0, 0, 1.2);
  yaw = 0;
  vy = 0;
  hp = 100;
  maxHp = 100;
  meter = 0;
  skillCd = 0;
  readonly skillMax = 7;
  overdrive = 0;
  state: HeroState = "free";
  t = 0;
  move: MoveDef | null = null;
  hitIdx = 0;
  target: Foe | null = null;
  invuln = 0;
  /** spendable power resource */
  ember = 0;
  dashCd = 0;
  sinceDash = 9;
  readonly dashDir = new THREE.Vector3();
  guardAge = 9;
  counter = 0;
  chain: MoveDef | null = null;
  chainT = 0;
  airUsed = 0;
  /** cinematic impact frame: seconds left, its focus point and orbit angle */
  cine = 0;
  cineCd = 0;
  cineAt = new THREE.Vector3();
  cineAngle = 0;
  /** first-person head kick and lean */
  nod = 0;
  roll = 0;
  rage = 0;
  ragePending = 0;
  /** world time when the current move became cancellable */
  cancelAt = 0;
  /** recent moves, for named combos */
  recent: string[] = [];
  charge = 0;
  buffer: Button | null = null;
  bufferT = 0;
  readonly player: PosePlayer;
  constructor(clip: Clip) {
    this.player = new PosePlayer(clip);
  }
}

export class World {
  readonly hero: Hero;
  readonly foes: Foe[];
  events: Ev[] = [];
  time = 0;
  hitstop = 0;
  slow = 0;
  /** the last kill of a wave plays out in slow motion for everyone */
  finisher = 0;
  wave = 0;
  score = 0;
  /** fills with violence; spent on powers */
  ember = 0;
  readonly emberMax = 100;
  combo = 0;
  maxCombo = 0;
  comboT = 0;
  kills = 0;
  readonly projectiles: Projectile[] = [];
  private queue: Kind[] = [];
  private spawnT = 0;
  private waveT = 0;
  private attackGap = 0;
  private overT = -1;
  private seed = 7;
  private readonly hc: HeroClips;
  private readonly fc: FoeClips;
  /** training sandbox: no waves */
  peaceful = false;

  constructor(hc: HeroClips, fc: FoeClips) {
    this.hc = hc;
    this.fc = fc;
    this.hero = new Hero(hc.idle);
    this.foes = Array.from({ length: MAX_FOES }, (_, i) => new Foe(i, fc.idle));
  }

  private rand() {
    this.seed = (this.seed * 48271) % 2147483647;
    return this.seed / 2147483647;
  }
  private emit(e: Ev) {
    this.events.push(e);
  }

  reset() {
    const h = this.hero;
    h.pos.set(0, 0, 1.2);
    h.yaw = 0;
    h.hp = h.maxHp;
    h.meter = 0;
    h.ember = 35;
    h.rage = 0;
    h.ragePending = 0;
    h.cine = 0;
    h.cineCd = 0;
    h.skillCd = 0;
    h.overdrive = 0;
    h.vy = 0;
    h.move = h.chain = null;
    h.buffer = null;
    h.invuln = 0;
    h.counter = 0;
    this.foes.forEach((f) => {
      f.state = "off";
      f.token = false;
    });
    this.projectiles.length = 0;
    h.recent = [];
    this.peaceful = false;
    this.wave = this.score = this.combo = this.maxCombo = this.kills = 0;
    this.queue = [];
    this.hitstop = this.slow = this.finisher = 0;
    this.overT = -1;
    this.waveT = 1.1;
    this.events.length = 0;
    h.state = "intro";
    h.t = 0;
    h.player.play(this.hc.intro, 0.2);
  }

  /** Stand idle behind the title screen. */
  rest() {
    this.reset();
    this.waveT = 1e9;
    this.hero.state = "free";
    this.hero.player.play(this.hc.idle, 0.3);
  }

  get aliveCount() {
    return this.foes.reduce((n, f) => n + (f.alive ? 1 : 0), 0) + this.queue.length;
  }

  /* ------------------------------------------------------------------ */

  update(realDt: number, input: Intent) {
    let dt = realDt;
    if (this.hitstop > 0) {
      this.hitstop -= realDt;
      dt = realDt * 0.05;
    }
    if (this.finisher > 0) {
      this.finisher -= realDt;
      dt *= 0.3;
    }
    this.time += dt;
    const h = this.hero;
    // Button presses are remembered briefly so mashing never drops an input.
    for (const b of input.taps) {
      // guard is held, not queued, unless it is interrupting a combo
      if (b === "guard" && h.state !== "move" && h.state !== "dash") continue;
      h.buffer = b;
      h.bufferT = 0.28;
    }
    h.bufferT -= realDt;
    if (h.bufferT <= 0) h.buffer = null;
    this.slow = Math.max(0, this.slow - realDt);
    const slowScale = h.cine > 0 ? 0.22 : this.slow > 0 ? 0.28 : 1;
    const cutSlow = (h.state === "super" && h.t < 2.25) || (h.state === "transform" && h.t < 1.3) ? 0.1 : 1;
    const foeDt = dt * slowScale * cutSlow;
    this.comboT -= dt;
    if (this.comboT <= 0) this.combo = 0;
    this.updateHero(h.cine > 0 ? dt * 0.24 : dt, input);
    this.updateProjectiles(dt);
    this.updateFoes(foeDt);
    this.separate(dt);
    if (!this.peaceful) this.updateWaves(dt);
  }

  private updateWaves(dt: number) {
    if (this.hero.state === "dead") {
      if (this.overT >= 0) {
        this.overT -= dt;
        if (this.overT < 0) this.emit({ k: "over" });
      }
      return;
    }
    if (this.queue.length) {
      this.spawnT -= dt;
      const standing = this.foes.filter((f) => f.alive).length;
      if (this.spawnT <= 0 && standing < MAX_ALIVE && this.spawn(this.queue[0])) {
        this.queue.shift();
        this.spawnT = 0.28;
      }
      return;
    }
    if (this.foes.some((f) => f.alive)) return;
    if (this.waveT <= 0) {
      this.waveT = 2.4;
      if (this.wave > 0) {
        this.emit({ k: "clear", n: this.wave });
        this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + 24);
        this.score += 250 * this.wave;
        this.slow = 0.9;
      }
    }
    this.waveT -= dt;
    if (this.waveT <= 0) this.startWave(this.wave + 1);
  }

  startWave(n: number) {
    this.wave = n;
    this.waveT = 0;
    const boss = n % 5 === 0;
    const q: Kind[] = [];
    if (boss) {
      q.push("boss");
      for (let i = 0; i < Math.min(2 + (n / 5) * 2, 8); i++) q.push("grunt");
    } else {
      const brutes = n < 3 ? 0 : Math.min(1 + Math.floor((n - 3) / 3), 3);
      for (let i = 0; i < Math.min(2 + n, 9); i++) q.push("grunt");
      for (let i = 0; i < brutes; i++) q.splice(2 + i * 3, 0, "brute");
    }
    this.queue = q;
    this.spawnT = 0.35;
    this.emit({ k: "wave", n, boss });
  }

  spawn(kind: Kind, x?: number, z?: number): Foe | null {
    const f = this.foes.find((q) => q.state === "off");
    if (!f) return null;
    const s = SPEC[kind];
    const tough = 1 + Math.max(0, this.wave - 1) * 0.07;
    f.kind = kind;
    f.scale = s.scale * (kind === "grunt" ? 0.95 + this.rand() * 0.12 : 1);
    f.radius = s.radius;
    f.hp = f.maxHp = Math.round(s.hp * tough);
    f.poise = s.poise;
    f.speed = s.speed * (0.9 + this.rand() * 0.25);
    const h = this.hero.pos;
    if (x === undefined || z === undefined) {
      for (let i = 0; i < 12; i++) {
        const a = this.rand() * Math.PI * 2;
        const r = 8 + this.rand() * 12;
        x = Math.sin(a) * r;
        z = Math.cos(a) * r;
        if (Math.hypot(x - h.x, z - h.z) > 7.5 && this.foes.every((o) => !o.alive || Math.hypot(x! - o.pos.x, z! - o.pos.z) > 2)) break;
      }
    }
    f.pos.set(x!, 0, z!);
    f.vel.set(0, 0, 0);
    f.yaw = angleTo(h.x - f.pos.x, h.z - f.pos.z);
    f.state = "spawn";
    f.t = 0;
    f.cooldown = 0.6 + this.rand() * 1.6;
    f.token = false;
    f.attack = null;
    f.chain.length = 0;
    f.guard = f.burn = 0;
    f.guardCd = 1.2;
    f.dodgeCd = 2;
    f.dashCd = 1 + this.rand() * 2;
    f.wobble = this.rand() * 6.28;
    f.desired.set(0, 0, 0);
    f.pulse = f.damage = f.rattle = 0;
    f.strafe = this.rand() < 0.5 ? -1 : 1;
    f.serial++;
    f.player.play(this.fc.idle, 0);
    this.emit({ k: "spawn", foe: f });
    return f;
  }

  /* ---------------------------- hero -------------------------------- */

  private pickTarget(mx: number, mz: number, range: number): Foe | null {
    const h = this.hero;
    const aim = Math.hypot(mx, mz) > 0.25 ? angleTo(mx, mz) : null;
    let best: Foe | null = null;
    let bs = 1e9;
    for (const f of this.foes) {
      if (!f.targetable) continue;
      const dx = f.pos.x - h.pos.x;
      const dz = f.pos.z - h.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > range) continue;
      const ang = Math.abs(wrap(angleTo(dx, dz) - (aim ?? h.yaw)));
      if (aim !== null && ang > 1.9 && d > 1.5) continue;
      const s = d + ang * (aim !== null ? 2.6 : 1.1) + (f.state === "down" ? 1.5 : 0) - (f === h.target ? 0.5 : 0);
      if (s < bs) {
        bs = s;
        best = f;
      }
    }
    return best;
  }

  /** the move table currently in force: rage replaces the whole arsenal */
  private get table(): Record<string, MoveDef> {
    return this.hero.rage > 0 ? MOVES_RAGE : MOVES;
  }
  private def(id: string): MoveDef | undefined {
    return this.table[id] ?? MOVES[id];
  }

  /** Enter the Fiery Rage transformation mini-cutscene! */
  startRage(seconds = 24) {
    const h = this.hero;
    if (h.ember < this.emberMax || h.state === "dead" || h.state === "super" || h.state === "transform") return false;
    h.ember = 0;
    h.ragePending = seconds;
    h.move = null;
    h.buffer = null;
    h.pos.y = 0;
    h.vy = 0;
    h.invuln = 2.8;
    h.hp = Math.min(h.maxHp, h.hp + 20);
    this.setState("transform");
    this.play(this.hc.rageTransform, 0.08, 1);
    this.emit({ k: "rageStart", at: h.pos.clone() });
    return true;
  }

  private play(clip: Clip, blend = 0.07, speed = 1) {
    this.hero.player.play(clip, blend, speed);
  }
  private setState(s: HeroState) {
    this.hero.state = s;
    this.hero.t = 0;
  }

  private startMove(id: string, input: Intent) {
    const h = this.hero;
    const m = this.def(id)!;
    const wasAir = h.pos.y > 0.05;
    h.move = m;
    h.hitIdx = 0;
    h.cancelAt = Infinity;
    if (!h.recent.length || MOVES[h.recent[h.recent.length - 1]]?.id !== id) h.recent.push(id);
    if (h.recent.length > 8) h.recent.shift();
    this.setState("move");
    h.target = m.otg ? this.downedNear() ?? this.pickTarget(input.mx, input.mz, 4) : this.pickTarget(input.mx, input.mz, ["barrage", "flyKick", "dashKnee", "cometRush", "lungePunch", "shoulderCharge"].includes(m.id) ? 8 : 5.5);
    if (h.target) h.yaw = angleTo(h.target.pos.x - h.pos.x, h.target.pos.z - h.pos.z);
    else if (Math.hypot(input.mx, input.mz) > 0.25) h.yaw = angleTo(input.mx, input.mz);
    this.play(this.hc[m.clip], 0.06, (m.speed ?? 1) * (h.overdrive > 0 ? 1.2 : 1));
    if (m.air && !wasAir) {
      h.pos.y = 0.1;
      // Chasing a launched body: rise to meet it.
      const ty = h.target && h.target.pos.y > 0.4 ? h.target.pos.y : 1.2;
      h.vy = Math.min(9.5, 3 + ty * 3.6);
    } else if (m.air) h.vy = Math.max(h.vy, 1.6);
    if (id === "dive" || id === "diveKick") h.vy = 3.5;
    this.emit({ k: "move", name: m.name });
    this.emit({ k: "swing", power: m.hits[0]?.power ?? 1.2 });
  }

  /** a floored or sliding body close in front, for grounded attacks */
  private downedNear(): Foe | null {
    const h = this.hero;
    let best: Foe | null = null;
    let bd = 2.4;
    for (const f of this.foes) {
      if (!f.targetable || (f.state !== "down" && f.state !== "slide")) continue;
      const d = Math.hypot(f.pos.x - h.pos.x, f.pos.z - h.pos.z);
      if (d < bd) {
        bd = d;
        best = f;
      }
    }
    return best;
  }

  /** +1 pushing toward the nearest enemy (or facing), −1 pulling away, 0 neutral */
  private lean(input: Intent) {
    const l = Math.hypot(input.mx, input.mz);
    if (l < 0.55) return 0;
    const h = this.hero;
    const t = this.pickTarget(0, 0, 7);
    const ax = t ? t.pos.x - h.pos.x : Math.sin(h.yaw);
    const az = t ? t.pos.z - h.pos.z : Math.cos(h.yaw);
    const c = (input.mx * ax + input.mz * az) / (l * (Math.hypot(ax, az) || 1));
    return c > 0.55 ? 1 : c < -0.55 ? -1 : 0;
  }

  /** Route a buffered button into an action, if the current state allows it. */
  private consume(input: Intent): boolean {
    const h = this.hero;
    const b = h.buffer;
    if (!b) return false;
    const inMove = h.state === "move" && h.move;
    const past = inMove ? h.player.t >= h.move!.cancel : true;
    const airborne = h.pos.y > 0.05;
    const done = () => {
      h.buffer = null;
      return true;
    };

    if (b === "super") {
      if (h.meter < 100) return false;
      h.meter = 0;
      h.move = null;
      h.pos.y = 0;
      h.vy = 0;
      this.setState("super");
      h.target = null;
      this.play(this.hc.super, 0.12);
      this.emit({ k: "super" });
      this.emit({ k: "move", name: "Golden Joinery" });
      return done();
    }
    if (b === "dash") {
      // Dashing cancels nearly anything, after a few frames.
      if (h.dashCd > 0 || (inMove && h.player.t < 0.05) || h.move?.id === "dive" || h.move?.id === "rRain") return false;
      h.move = null;
      const l = Math.hypot(input.mx, input.mz);
      const back = l < 0.25;
      if (back) h.dashDir.set(-Math.sin(h.yaw), 0, -Math.cos(h.yaw));
      else {
        h.dashDir.set(input.mx / l, 0, input.mz / l);
        h.yaw = angleTo(input.mx, input.mz);
      }
      this.setState("dash");
      h.sinceDash = 0;
      h.dashCd = 0.34;
      h.invuln = Math.max(h.invuln, 0.24);
      this.play(back ? this.hc.evade : this.hc.dash, 0.04);
      this.emit({ k: "dash", at: h.pos.clone(), power: 1 });
      return done();
    }
    if (b === "jump") {
      if (airborne || (inMove && !past && h.move!.hits.length && h.hitIdx === 0)) return false;
      h.move = null;
      h.pos.y = 0.08;
      h.vy = 8.6;
      h.airUsed = 0;
      this.setState("air");
      this.play(this.hc.jumpUp, 0.05);
      this.emit({ k: "jump", at: h.pos.clone(), power: 1 });
      return done();
    }
    if (b === "skill") {
      if (h.skillCd > 0 || (inMove && !past && h.move!.armor)) return false;
      h.skillCd = h.skillMax;
      const d = this.lean(input);
      this.startMove(airborne ? "starfall" : d > 0 ? "cometRush" : d < 0 ? "mendingRing" : "barrage", input);
      return done();
    }
    if (b === "guard") {
      // Guard breaks off a combo once it has landed, so a parry is always within reach.
      if (airborne || (inMove && !past && h.hitIdx === 0)) return false;
      h.move = null;
      this.setState("guard");
      h.guardAge = 0;
      this.play(this.hc.guard, 0.05);
      return done();
    }
    if (b === "light" || b === "heavy") {
      const paused = this.time - h.cancelAt > 0.24;
      if (inMove) {
        if (!past) return false;
        const mv = h.move!;
        const next = b === "light" ? (paused && mv.lightP) || mv.light : (paused && mv.heavyP) || mv.heavy;
        if (next) {
          if (this.def(next)!.air && !airborne && !h.move!.air) h.airUsed = 0;
          this.startMove(next, input);
          return done();
        }
        // end of a string: allow a fresh one once the move has mostly played out
        if (h.player.t < h.move!.cancel + 0.14) return false;
      }
      const ac = h.chain && h.chainT > 0 && h.chain.air ? h.chain : null;
      const airNext = ac ? (b === "light" ? (paused && ac.lightP) || ac.light : (paused && ac.heavyP) || ac.heavy) : undefined;
      if (airborne && airNext && MOVES[airNext].air) {
        this.startMove(airNext, input);
        return done();
      }
      if (airborne) {
        if (b === "heavy") this.startMove(this.lean(input) > 0 ? "diveKick" : "dive", input);
        else {
          if (h.airUsed >= 2 && !inMove) return false;
          if (!inMove) h.airUsed++;
          this.startMove("air1", input);
        }
        return done();
      }
      if (h.counter > 0) {
        h.counter = 0;
        this.startMove(b === "light" ? "palms" : "reversalKick", input);
        return done();
      }
      if (h.state === "guard") {
        this.startMove(b === "light" ? "palmBurst" : "toss", input);
        return done();
      }
      if (h.state === "dash" || h.sinceDash < 0.34) {
        h.sinceDash = 9;
        this.startMove(b === "light" ? "dashKnee" : "flyKick", input);
        return done();
      }
      const c = h.chain && h.chainT > 0 ? h.chain : null;
      const chained = c ? (b === "light" ? (paused && c.lightP) || c.light : (paused && c.heavyP) || c.heavy) : undefined;
      if (chained && !this.def(chained)!.air) {
        this.startMove(chained, input);
        return done();
      }
      if (this.downedNear() && this.lean(input) >= 0) {
        this.startMove(b === "light" ? "stomp" : "dropHammer", input);
        return done();
      }
      const d = this.lean(input);
      this.startMove(b === "light" ? (d > 0 ? "lungePunch" : d < 0 ? "retreatKick" : "jab") : d > 0 ? "shoulderCharge" : d < 0 ? "risingMoon" : "axe", input);
      return done();
    }
    return false;
  }

  private locomotion(dt: number, input: Intent, slowFactor = 1) {
    const h = this.hero;
    const l = Math.min(1, Math.hypot(input.mx, input.mz));
    if (l < 0.12) return 0;
    const speed = 6.1 * l * slowFactor * (h.overdrive > 0 ? 1.18 : 1);
    h.yaw = turn(h.yaw, angleTo(input.mx, input.mz), 17 * dt);
    h.pos.x += (input.mx / Math.max(l, 1e-4)) * speed * dt;
    h.pos.z += (input.mz / Math.max(l, 1e-4)) * speed * dt;
    return speed;
  }

  private updateHero(dt: number, input: Intent) {
    const h = this.hero;
    h.t += dt;
    h.invuln = Math.max(0, h.invuln - dt);
    h.dashCd -= dt;
    h.sinceDash += dt;
    h.chainT -= dt;
    h.counter -= dt;
    h.guardAge += dt;
    if (h.skillCd > 0) h.skillCd = Math.max(0, h.skillCd - dt);
    if (h.overdrive > 0) h.overdrive = Math.max(0, h.overdrive - dt);
    if (h.rage > 0) {
      h.rage = Math.max(0, h.rage - dt);
      if (h.rage === 0) this.emit({ k: "rageEnd" });
    }
    h.nod *= Math.exp(-dt * 7);
    if (h.cineCd > 0) h.cineCd = Math.max(0, h.cineCd - dt);
    if (h.cine > 0) h.cine = Math.max(0, h.cine - dt * 4.1);
    const airborne = h.pos.y > 0.001;

    switch (h.state) {
      case "intro":
        if (h.t > 1.65 || h.buffer || Math.hypot(input.mx, input.mz) > 0.4) this.setState("free");
        break;
      case "free": {
        if (this.consume(input)) break;
        if (input.guardHeld) {
          this.setState("guard");
          h.guardAge = 0;
          this.play(this.hc.guard, 0.05);
          break;
        }
        const speed = this.locomotion(dt, input);
        const want = speed > 0.6 ? this.hc.run : this.hc.idle;
        if (h.player.clip !== want) this.play(want, 0.12);
        if (want === this.hc.run) h.player.speed = Math.max(0.6, speed / 6.1);
        break;
      }
      case "guard": {
        if (h.buffer && h.buffer !== "guard" && this.consume(input)) break;
        h.buffer = h.buffer === "guard" ? null : h.buffer;
        if (!input.guardHeld && h.t > 0.18) {
          this.setState("free");
          this.play(this.hc.idle, 0.12);
          break;
        }
        const t = this.pickTarget(input.mx, input.mz, 5);
        if (t) h.yaw = turn(h.yaw, angleTo(t.pos.x - h.pos.x, t.pos.z - h.pos.z), 12 * dt);
        this.locomotion(dt, input, 0.22);
        break;
      }
      case "dash": {
        const k = 1 - h.t / 0.24;
        if (h.t < 0.24) {
          const v = (6 + 12 * k) * (h.overdrive > 0 ? 1.15 : 1);
          h.pos.addScaledVector(h.dashDir, v * dt);
        }
        if (h.buffer && h.t > 0.07 && h.buffer !== "dash" && this.consume(input)) break;
        if (h.t > 0.25) {
          if (this.consume(input)) break;
          this.setState(airborne ? "air" : "free");
          this.play(this.hc.idle, 0.14);
        }
        break;
      }
      case "air": {
        if (this.consume(input)) break;
        this.locomotion(dt, input, 0.75);
        if (h.vy < -1 && h.player.clip !== this.hc.fall) this.play(this.hc.fall, 0.16);
        break;
      }
      case "move":
        this.updateMove(dt, input);
        break;
      case "hurt":
        if (h.t > 0.3) {
          if (h.buffer === "dash" && this.consume(input)) break;
          this.setState(airborne ? "air" : "free");
          this.play(this.hc.idle, 0.14);
        }
        break;
      case "down":
        if (h.t > 0.75 || (h.t > 0.45 && h.buffer)) {
          this.setState("getup");
          h.invuln = 0.9;
          this.play(this.hc.getup, 0.08, 1.2);
        }
        break;
      case "getup":
        if (h.t > 0.42) {
          this.setState("free");
          this.play(this.hc.idle, 0.14);
        }
        break;
      case "super":
        this.updateSuper(dt);
        break;
      case "transform":
        this.updateTransform(dt);
        break;
      case "dead":
        break;
    }

    // vertical motion
    if (h.pos.y > 0 || h.vy > 0) {
      const diving = h.move?.id === "dive" || h.move?.id === "diveKick" || h.move?.id === "rRain";
      const inAirMove = h.state === "move" && h.move?.air && !diving;
      const g = inAirMove && h.vy < 2 ? 7 : h.move?.id === "dive" || h.move?.id === "rRain" ? 56 : h.move?.id === "diveKick" ? 30 : 24;
      h.vy -= g * dt;
      if (inAirMove) h.vy = Math.max(h.vy, -2.2);
      h.pos.y += h.vy * dt;
      if (h.pos.y <= 0) {
        h.pos.y = 0;
        h.vy = 0;
        h.airUsed = 0;
        if (h.state === "move" && h.move?.id === "diveKick") {
          this.startMove("diveLand", input);
          this.emit({ k: "slam", at: h.pos.clone(), power: 0.9 });
        } else if (h.state === "move" && (h.move?.id === "dive" || h.move?.id === "rRain")) {
          const isFire = h.move.id === "rRain";
          this.startMove(isFire ? "rRainLand" : "slam", input);
          this.hitstop = 0;
          this.emit({ k: "slam", at: h.pos.clone(), power: isFire ? 2.1 : 1.6 });
          this.emit({ k: "crack", at: h.pos.clone(), radius: isFire ? 5.0 : 3.2 });
          if (isFire) this.emit({ k: "nova", at: h.pos.clone(), radius: 5.5 });
        } else if (h.state === "air" || (h.state === "move" && h.move?.air)) {
          h.move = null;
          this.setState("free");
          this.play(this.hc.land, 0.05);
          this.emit({ k: "land", at: h.pos.clone(), power: 0.7 });
        }
      }
    }

    // root motion authored into the clip
    const p = h.player;
    p.step(dt);
    if (p.dx || p.dz) {
      const s = Math.sin(h.yaw);
      const c = Math.cos(h.yaw);
      let dz = p.dz;
      const t = h.target;
      // never let a lunge carry the hero through the target
      if (t && t.alive && dz > 0 && !h.move?.through && Math.hypot(t.pos.x - h.pos.x, t.pos.z - h.pos.z) < 0.55 + t.radius) dz = 0;
      h.pos.x += p.dx * c + dz * s;
      h.pos.z += -p.dx * s + dz * c;
    }
    const r = Math.hypot(h.pos.x, h.pos.z);
    if (r > ARENA_R) {
      h.pos.x *= ARENA_R / r;
      h.pos.z *= ARENA_R / r;
    }
    if (h.pos.y < 2)
      for (const s of STONES) {
        const dx = h.pos.x - s.x;
        const dz = h.pos.z - s.z;
        const d = Math.hypot(dx, dz) || 0.001;
        const min = s.r + 0.32;
        if (d < min) {
          h.pos.x = s.x + (dx / d) * min;
          h.pos.z = s.z + (dz / d) * min;
        }
      }
  }

  private updateMove(dt: number, input: Intent) {
    const h = this.hero;
    const m = h.move!;
    const t = h.player.t;
    if (h.cancelAt === Infinity && t >= m.cancel) h.cancelAt = this.time;
    const ntFire = t + dt * h.player.speed;
    // Holding the first heavy turns it into Sweep (calm) or Ring of Fire (rage).
    if ((m.id === "axe" || m.id === "rPillar") && h.hitIdx === 0 && input.heavyHeld && t > 0.14 && t < 0.26) {
      this.startMove(h.rage > 0 ? "rSweep" : "sweep", input);
      return;
    }
    // Holding the first strike charges the Crescent (calm) or Solar Kamehameha (rage).
    if (m.id === "jab" && input.lightHeld && t > 0.18 && t < 0.3) {
      this.startMove("charge", input);
      return;
    }
    if (m.id === "rJab" && input.lightHeld && t > 0.16 && t < 0.3) {
      this.startMove("rBeamCharge", input);
      return;
    }
    if (m.id === "charge" || m.id === "rBeamCharge") {
      h.charge = Math.min(1, t / 0.95);
      const tg = this.pickTarget(input.mx, input.mz, 18);
      if (tg) h.yaw = turn(h.yaw, angleTo(tg.pos.x - h.pos.x, tg.pos.z - h.pos.z), 7 * dt);
      else if (Math.hypot(input.mx, input.mz) > 0.3) h.yaw = turn(h.yaw, angleTo(input.mx, input.mz), 7 * dt);
      if ((!input.lightHeld && t > 0.28) || t > 1.3) this.startMove(m.id === "charge" ? "crescent" : "rBeam", input);
      return;
    }
    if (m.glide && t < 0.3) {
      h.pos.x += Math.sin(h.yaw) * m.glide * dt;
      h.pos.z += Math.cos(h.yaw) * m.glide * dt;
    }
    // Multi-shot fireball volley timings
    if (m.id === "rVolley") {
      for (const ft of [0.11, 0.26, 0.44]) if (t < ft && ntFire >= ft) this.fireAt(m, ft > 0.35 ? 2 : 1);
    } else if (m.fire !== undefined && t < m.fire && ntFire >= m.fire) {
      if (h.rage > 0) this.fireAt(m);
      else {
        const dir = new THREE.Vector3(Math.sin(h.yaw), 0, Math.cos(h.yaw));
        const pos = h.pos.clone().addScaledVector(dir, 0.9);
        pos.y = 0;
        const power = 0.6 + h.charge * 0.8;
        this.projectiles.push({ pos, vel: dir.clone().multiplyScalar(15), dir, life: 0.95, power, hit: new Set(), kind: "crescent" });
        this.emit({ k: "fire", at: pos.clone(), dir: dir.clone(), power });
      }
    }
    // Susanoo summon right at startup, and colossal slash flare right at cleave!
    if (m.id === "rSusanoo") {
      if (t < 0.04 && ntFire >= 0.04) this.emit({ k: "susanoo", at: h.pos.clone(), yaw: h.yaw });
      if (t < 1.04 && ntFire >= 1.04) {
        this.emit({ k: "susanooSlash", at: h.pos.clone(), yaw: h.yaw });
        this.cinematic(m.hits[0], true);
      }
    }
    if (m.release !== undefined && t < m.release && t + dt * h.player.speed >= m.release)
      for (const f of this.foes)
        if (f.state === "held") {
          const back = h.yaw + Math.PI;
          this.foeState(f, "air", this.fc.launched, 0.05);
          f.vel.set(Math.sin(back) * 7.5, 6.5, Math.cos(back) * 7.5);
          f.spin = 11;
          f.deathDir.set(Math.sin(back), 0.4, Math.cos(back));
        }
    if (m.id === "diveKick") {
      if (h.pos.y > 0.2) {
        const tg2 = h.target && h.target.targetable ? h.target : null;
        if (tg2) h.yaw = turn(h.yaw, angleTo(tg2.pos.x - h.pos.x, tg2.pos.z - h.pos.z), 10 * dt);
        h.pos.x += Math.sin(h.yaw) * 10 * dt;
        h.pos.z += Math.cos(h.yaw) * 10 * dt;
        h.vy = Math.min(h.vy, -7);
      }
      const nt0 = t + dt * h.player.speed;
      while (h.hitIdx < m.hits.length && m.hits[h.hitIdx].t <= nt0) this.strike(m, m.hits[h.hitIdx++]);
      return;
    }
    // Home in on the target until first contact. A barrage keeps tracking, and
    // moves on to the next body when the one in front of it breaks.
    const chase = m.id === "barrage";
    if (chase && h.hitIdx < m.hits.length && !h.target?.targetable) h.target = this.pickTarget(input.mx, input.mz, 6);
    const tg = h.target;
    if (tg && tg.targetable && m.hits.length && !m.through && (h.hitIdx === 0 || (chase && h.hitIdx < m.hits.length))) {
      const dx = tg.pos.x - h.pos.x;
      const dz = tg.pos.z - h.pos.z;
      const d = Math.hypot(dx, dz);
      const want = (m.reach ?? 1) + tg.radius - 0.34;
      h.yaw = turn(h.yaw, angleTo(dx, dz), 22 * dt);
      if (d > want) {
        const left = Math.max((m.hits[h.hitIdx].t - t) / h.player.speed, chase ? 0.09 : 0.05);
        const v = Math.min((d - want) / left, 24);
        h.pos.x += (dx / d) * v * dt;
        h.pos.z += (dz / d) * v * dt;
      }
    }
    if (m.id === "dive" || m.id === "rRain") {
      if (tg && tg.targetable && h.pos.y > 0.4) {
        const dx = tg.pos.x - h.pos.x;
        const dz = tg.pos.z - h.pos.z;
        const d = Math.hypot(dx, dz);
        h.yaw = turn(h.yaw, angleTo(dx, dz), 14 * dt);
        if (d > 0.5) {
          h.pos.x += (dx / d) * 9 * dt;
          h.pos.z += (dz / d) * 9 * dt;
        }
      }
      return;
    }
    const nt = t + dt * h.player.speed;
    while (h.hitIdx < m.hits.length && m.hits[h.hitIdx].t <= nt) this.strike(m, m.hits[h.hitIdx++]);
    if (this.consume(input)) return;
    const dur = h.player.clip.dur;
    // walking out of a finished move is allowed a little early
    const moving = Math.hypot(input.mx, input.mz) > 0.3 && t > m.cancel + 0.08 && !m.air;
    if (t >= dur - 0.01 || moving) {
      h.chain = m;
      h.chainT = 0.45;
      h.move = null;
      if (h.pos.y > 0.05) {
        this.setState("air");
        this.play(this.hc.fall, 0.18);
      } else {
        this.setState("free");
        this.play(this.hc.idle, 0.14);
      }
    }
  }

  private updateSuper(dt: number) {
    const h = this.hero;
    const prev = h.t - dt;
    const at = (x: number) => prev < x && h.t >= x;
    h.invuln = 0.2;
    if (at(0.45)) this.emit({ k: "gather" });
    // The kiln draws everything into a ring: close enough to shatter, clear of the camera.
    if (h.t > 0.1 && h.t < 1.7) {
      for (const f of this.foes) {
        if (!f.alive) continue;
        const dx = h.pos.x - f.pos.x;
        const dz = h.pos.z - f.pos.z;
        const d = Math.hypot(dx, dz);
        const pull = THREE.MathUtils.clamp((d - 4.6) * 5, -7, 4);
        f.pos.x += (dx / (d || 1)) * pull * dt;
        f.pos.z += (dz / (d || 1)) * pull * dt;
      }
    }
    if (at(2.27)) {
      this.hitstop = 0.28;
      this.emit({ k: "superSlam" });
      this.emit({ k: "crack", at: h.pos.clone(), radius: 16 });
      this.emit({ k: "slam", at: h.pos.clone(), power: 2.6 });
      for (const f of this.foes) {
        if (!f.alive) continue;
        const dir = new THREE.Vector3(f.pos.x - h.pos.x, 0, f.pos.z - h.pos.z).normalize();
        const dmg = f.kind === "boss" ? 240 : f.kind === "brute" ? 200 : 999;
        this.damageFoe(f, { t: 0, range: 0, arc: 0, dmg, kb: 9, lift: 8, power: 1.8, limb: "rh", down: true }, dir, true);
      }
      this.hitstop = 0.28;
    }
    if (h.t >= 3.3) {
      h.overdrive = 10;
      this.emit({ k: "overdrive" });
      this.setState("free");
      this.play(this.hc.idle, 0.2);
    }
  }

  /** Fiery Rage transformation mini-cutscene: coil -> spiral fire -> sky-piercing eruption. */
  private updateTransform(dt: number) {
    const h = this.hero;
    const prev = h.t - dt;
    const at = (x: number) => prev < x && h.t >= x;
    h.invuln = 0.4;
    // Keep nearby enemies clear of the camera ring during the dramatic close-up
    if (h.t < 1.24) {
      for (const f of this.foes) {
        if (!f.alive) continue;
        const dx = f.pos.x - h.pos.x;
        const dz = f.pos.z - h.pos.z;
        const d = Math.hypot(dx, dz) || 0.01;
        if (d < 4.5) {
          f.pos.x += (dx / d) * 4.5 * dt;
          f.pos.z += (dz / d) * 4.5 * dt;
        }
      }
    }
    if (at(0.4)) this.emit({ k: "rageGather", at: h.pos.clone() });
    if (at(1.24)) {
      h.rage = h.ragePending || 24;
      h.ragePending = 0;
      this.hitstop = 0.15;
      this.emit({ k: "rageBurst", at: h.pos.clone() });
      this.emit({ k: "pillar", at: h.pos.clone(), radius: 2.8, height: 14 });
      this.emit({ k: "nova", at: h.pos.clone(), radius: 8.5 });
      this.emit({ k: "crack", at: h.pos.clone(), radius: 10 });
      for (const f of this.foes) {
        if (!f.alive) continue;
        const dx = f.pos.x - h.pos.x;
        const dz = f.pos.z - h.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 10.5) continue;
        const dir = new THREE.Vector3(d > 0.01 ? dx / d : 0, 0, d > 0.01 ? dz / d : 1);
        this.damageFoe(f, { t: 0, range: 0, arc: 0, dmg: 28, kb: 16, lift: 6.5, power: 1.8, limb: "rh", down: true, burn: 5, react: "slide" }, dir, true);
      }
    }
    if (h.t >= 2.15) {
      this.setState("free");
      this.play(this.hc.idle, 0.14);
    }
  }

  /** Freeze one overwhelming heavy blow into an anime slow-mo impact frame. */
  private cinematic(def: HitDef, force = false) {
    const h = this.hero;
    if (!force && h.cineCd > 0) return;
    h.cineCd = 3.5;
    const fwd = new THREE.Vector3(Math.sin(h.yaw), 0, Math.cos(h.yaw));
    h.cine = 0.65;
    h.cineAngle = h.yaw + Math.PI / 2;
    h.cineAt.copy(h.pos).addScaledVector(fwd, 1.45);
    h.cineAt.y = Math.max(0.35, Math.min(h.pos.y + 1, 1.25));
    this.hitstop = Math.max(this.hitstop, 0.14);
    this.emit({ k: "cine", at: h.cineAt.clone(), angle: h.cineAngle, power: def.power });
  }

  private strike(m: MoveDef, def: HitDef) {
    const h = this.hero;
    let landed = false;
    const fx = Math.sin(h.yaw);
    const fz = Math.cos(h.yaw);
    for (const f of this.foes) {
      if (!f.targetable || f.state === "held") continue;
      if (m.otg && f.state !== "down" && f.state !== "slide") continue;
      const dx = f.pos.x - h.pos.x;
      const dz = f.pos.z - h.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > def.range + f.radius - 0.2) continue;
      if (def.arc < 180 && d > 0.6 && Math.acos(Math.min(1, Math.max(-1, (dx * fx + dz * fz) / d))) > (def.arc * Math.PI) / 180) continue;
      // height: ground blows reach low juggles, air blows reach down a little
      const rel = f.pos.y - h.pos.y;
      if (rel > (def.lift > 0 ? 2.1 : 1.6) || rel < (m.air ? -1.9 : -0.6)) continue;
      const dir = new THREE.Vector3(d > 0.01 ? dx / d : fx, 0, d > 0.01 ? dz / d : fz);
      if (def.arc < 100) dir.lerp(new THREE.Vector3(fx, 0, fz), 0.5).normalize();
      // a Hollow that raised its guard in time eats the blow instead of the hit (unless Susanoo/super breaks it!)
      if (f.state === "guard" && def.power < 2.1 && Math.abs(wrap(angleTo(dx, dz) - f.yaw)) < 1.7) {
        f.guard = Math.max(f.guard, 0.16);
        f.vel.copy(dir).multiplyScalar(def.kb * 0.3);
        const bp = f.pos.clone();
        bp.y += 1.1 * f.scale;
        this.emit({ k: "blocked", at: bp, dir: dir.clone() });
        continue;
      }
      this.damageFoe(f, def, dir);
      landed = true;
    }
    if (landed) {
      this.hitstop = Math.max(this.hitstop, 0.022 + def.power * 0.045);
      if (def.power >= 2.1 && h.rage > 0) this.cinematic(def);
      if (m.air) h.vy = Math.max(h.vy, def.lift > 0 ? 2.6 : 1.4);
      if (def === m.hits[m.hits.length - 1]) this.checkCombo();
    }
  }

  /** A string that ends on the move that just landed earns its name. */
  private checkCombo() {
    const r = this.hero.recent;
    let best: (typeof COMBOS)[number] | null = null;
    for (const c of COMBOS) {
      if (c.seq.length > r.length) continue;
      if (c.seq.every((id, i) => r[r.length - c.seq.length + i] === id) && (!best || c.seq.length > best.seq.length)) best = c;
    }
    if (!best) return;
    const bonus = 150 * best.seq.length * (1 + Math.floor(this.combo / 10));
    this.score += bonus;
    this.hero.meter = Math.min(100, this.hero.meter + 4 + best.seq.length);
    this.emit({ k: "combo", name: best.name, bonus });
  }

  /** Rage fire: volumetric Kamehameha, erupting Fire Pillars, Ring of Fire, Meteors, and 3D Fireballs. */
  private fireAt(m: MoveDef, boltCount = 1) {
    const h = this.hero;
    const dir = new THREE.Vector3(Math.sin(h.yaw), 0, Math.cos(h.yaw));
    const origin = h.pos.clone();
    origin.y = Math.max(0.45, h.pos.y + 1.12);
    const power = 0.8 + h.charge * 0.8;

    // 1. Solar Kamehameha Beam
    if (m.flame === "beam" || m.id === "rBeam" || m.id === "rBeamInstant") {
      const length = 28;
      const from = origin.clone().addScaledVector(dir, 0.72);
      const lined: Foe[] = [];
      for (const f of this.foes) {
        if (!f.targetable) continue;
        const rel = new THREE.Vector3(f.pos.x - from.x, 0, f.pos.z - from.z);
        const along = rel.dot(dir);
        if (along < -0.5 || along > length) continue;
        if (rel.addScaledVector(dir, -along).length() > 2.2 + f.radius) continue;
        lined.push(f);
      }
      this.emit({ k: "beam", from, dir: dir.clone(), length, power });
      this.hitstop = 0.16;
      this.slow = 0.85;
      for (const f of lined)
        this.damageFoe(f, { t: 0, range: 0, arc: 0, dmg: Math.round(44 + 28 * power), kb: 19, lift: 7.5, power: 2.3, limb: "rh", down: true, burn: 5, react: "slide" }, dir.clone());
      return;
    }

    // 2. Volcanic Fire Pillars erupting in a line ahead
    if (m.flame === "pillar") {
      const count = m.id === "rPillar" ? 3 : 1;
      for (let i = 0; i < count; i++) {
        const at = h.pos.clone().addScaledVector(dir, 1.8 + i * 2.5);
        at.y = 0;
        this.emit({ k: "pillar", at, radius: 1.45 + i * 0.25, height: 7.5 + i * 1.4 });
        this.emit({ k: "crack", at, radius: 2.6 });
        if (i > 0) this.explode(at, 2.3, 1.1);
      }
      return;
    }

    // 3. 360° Ring of Fire blast dome
    if (m.flame === "ring") {
      this.emit({ k: "nova", at: h.pos.clone(), radius: 5.2 });
      this.emit({ k: "crack", at: h.pos.clone(), radius: 5.4 });
      return;
    }

    // 4. Meteor Cataclysm shower
    if (m.flame === "rain") {
      for (let i = 0; i < 7; i++) {
        const a = h.yaw + (i - 3) * 0.22;
        const d = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
        const pos = origin.clone().addScaledVector(d, 3 + i * 1.9);
        pos.y = 9.5 + (i % 3) * 1.8;
        this.projectiles.push({ pos, vel: d.clone().multiplyScalar(5.5).setY(-14.5), dir: d, life: 2.2, power: 1.0, hit: new Set(), kind: "meteor" });
      }
      return;
    }

    // 5. Susanoo sends a scorching shockwave of 3 fireballs along its colossal cleave
    if (m.flame === "avatar") {
      for (let i = -1; i <= 1; i++) {
        const d = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), i * 0.34);
        const pos = origin.clone().addScaledVector(d, 1.8);
        this.projectiles.push({ pos, vel: d.clone().multiplyScalar(20), dir: d, life: 1.3, power: 1.4, hit: new Set(), kind: "bolt" });
      }
      return;
    }

    // 6. Blazing Fireballs (1 or twin)
    for (let i = 0; i < boltCount; i++) {
      const spread = boltCount > 1 ? (i - (boltCount - 1) / 2) * 0.22 : 0;
      const d = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), spread);
      const pos = origin.clone().addScaledVector(d, 0.95);
      this.projectiles.push({ pos, vel: d.clone().multiplyScalar(20), dir: d, life: 1.25, power, hit: new Set(), kind: "bolt" });
    }
  }

  /** a fire bolt landing: blast, burn, and a scorched patch of grass */
  private explode(at: THREE.Vector3, radius: number, power: number) {
    const dir = new THREE.Vector3(at.x, 0, at.z).normalize();
    this.emit({ k: "bolt", at: at.clone(), dir, power });
    for (const f of this.foes) {
      if (!f.targetable) continue;
      if (Math.hypot(f.pos.x - at.x, f.pos.z - at.z) > radius + f.radius || f.pos.y > 3.2) continue;
      const away = new THREE.Vector3(f.pos.x - at.x, 0, f.pos.z - at.z);
      if (away.lengthSq() < 1e-4) away.copy(dir);
      away.normalize();
      this.damageFoe(f, { t: 0, range: 0, arc: 0, dmg: Math.round(15 + 15 * power), kb: 7 + 4 * power, lift: 4, power: 1.2 + power * 0.4, limb: "rh", burn: 3.5, react: "spin" }, away);
    }
    this.hitstop = Math.max(this.hitstop, 0.045);
  }

  private updateProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (p.kind === "crescent") p.pos.addScaledVector(p.dir, 15 * dt);
      else {
        p.pos.addScaledVector(p.vel, dt);
        if (p.kind === "meteor") {
          p.vel.y -= 24 * dt;
          if (p.pos.y <= 0.1) {
            p.pos.y = 0;
            this.explode(p.pos, 3.2, p.power);
            this.projectiles.splice(i, 1);
            continue;
          }
        }
      }
      p.life -= dt;
      const rad = p.kind === "bolt" ? 1 : 0.85;
      let spent = false;
      for (const f of this.foes) {
        if (!f.targetable || p.hit.has(f) || f.state === "held") continue;
        if (Math.hypot(f.pos.x - p.pos.x, f.pos.z - p.pos.z) > rad + f.radius || Math.abs(f.pos.y + 0.9 * f.scale - p.pos.y) > 1.8) continue;
        p.hit.add(f);
        if (p.kind === "bolt") {
          this.explode(p.pos, 2.4, p.power);
          spent = true;
          break;
        }
        this.damageFoe(f, { t: 0, range: 0, arc: 0, dmg: Math.round(18 + 22 * p.power), kb: 9 + 6 * p.power, lift: 2.5, power: 1 + p.power * 0.6, limb: "rh", down: true, burn: 2.5, react: "slide" }, p.dir.clone());
        this.hitstop = Math.max(this.hitstop, 0.05);
      }
      if (spent || p.life <= 0 || Math.hypot(p.pos.x, p.pos.z) > ARENA_R + 8) this.projectiles.splice(i, 1);
    }
  }

  private damageFoe(f: Foe, def: HitDef, dir: THREE.Vector3, fromSuper = false) {
    const h = this.hero;
    const heavy = def.power >= 1;
    let dmg = def.dmg * (h.overdrive > 0 ? 1.6 : 1) * (0.9 + this.rand() * 0.2);
    if (f.state === "stagger") dmg *= 1.4;
    dmg = Math.round(dmg);
    const shown = Math.min(dmg, Math.ceil(Math.max(f.hp, 0)));
    f.hp -= dmg;
    f.pulse = 1;
    f.rattle = def.power;
    f.damage = 1 - Math.max(0, f.hp) / f.maxHp;
    const at = f.pos.clone();
    at.y += (def.limb === "lf" || def.limb === "rf" ? 1.05 : 1.35) * f.scale * (f.state === "down" ? 0.25 : 1);
    at.addScaledVector(dir, -0.25 * f.scale);
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.comboT = 2.8;
    this.score += Math.round(dmg * (1 + this.combo * 0.04));
    if (!fromSuper && h.overdrive <= 0) {
      const before = h.meter;
      h.meter = Math.min(100, h.meter + (heavy ? 2.5 : 1.3));
      if (before < 100 && h.meter >= 100) this.emit({ k: "ready" });
    }
    if (h.rage > 0 || def.burn) f.burn = Math.max(f.burn, (def.burn ?? 0) + 1.6 + def.power * (h.rage > 0 ? 2.4 : 1.2));
    if (h.rage <= 0 && h.state !== "transform") h.ember = Math.min(100, h.ember + (heavy ? 6.5 : 3.5));
    this.emit({ k: "hit", foe: f, at, dir: dir.clone(), power: def.power, dmg: shown, heavy });

    if (f.hp <= 0) {
      f.state = "dead";
      f.t = 0;
      f.token = false;
      f.deathDir.copy(dir).multiplyScalar(0.8 + def.kb * 0.09);
      f.deathDir.y = 0.25 + def.lift * 0.09;
      f.hitAt.copy(at);
      f.deathPow = 0.75 + def.power * 0.5;
      this.kills++;
      this.score += f.kind === "boss" ? 3000 : f.kind === "brute" ? 500 : 100;
      if (h.overdrive <= 0 && !fromSuper) h.meter = Math.min(100, h.meter + (f.kind === "grunt" ? 3 : 12));
      if (h.rage <= 0 && h.state !== "transform") h.ember = Math.min(100, h.ember + (f.kind === "grunt" ? 9 : 22));
      this.emit({ k: "kill", foe: f, at, dir: dir.clone(), power: def.power });
      if (f.kind === "boss") this.slow = 1.6;
      if (!fromSuper && !this.peaceful && !this.queue.length && this.foes.every((o) => !o.alive)) {
        this.finisher = 0.7;
        this.emit({ k: "finisher", at });
      }
      return;
    }

    const heavyBody = f.kind !== "grunt";
    if (f.state === "spawn" || f.state === "held") return;
    const react = def.react ?? (def.lift < 0 ? "spike" : def.down && def.kb >= 9 ? "slide" : undefined);
    const big = f.kind === "boss" ? 0.45 : f.kind === "brute" ? 0.65 : 1;
    if (heavyBody && f.state !== "stagger" && f.state !== "air" && f.state !== "down" && f.state !== "slide") {
      f.poise -= dmg * (heavy ? 1.5 : 1);
      if (f.poise > 0 && !fromSuper) {
        // armoured: rattles, but a heavy blow still shoves it back on its heels
        if (heavy) this.skid(f, dir, def.kb * 0.5 * big);
        return;
      }
      f.poise = SPEC[f.kind].poise;
      if (def.power >= 1.45 || react === "slide") {
        this.launch(f, dir, def.kb * big, 2.4, react === "spin" ? 6 : 0);
        return;
      }
      this.foeState(f, "stagger", this.fc.stagger, 0.08);
      f.vel.copy(dir).multiplyScalar(def.kb * 0.25);
      return;
    }
    if (react === "grab" && !heavyBody) {
      this.foeState(f, "held", this.fc.launched, 0.06);
      f.vel.set(0, 0, 0);
      return;
    }
    if (react === "spike") {
      this.foeState(f, "air", this.fc.launched, 0.04);
      f.pos.y = Math.max(f.pos.y, 0.6 * f.scale);
      f.vel.set(dir.x * 1.5, -13, dir.z * 1.5);
      f.bounce = true;
      f.spin = 0;
      return;
    }
    if (react === "pop" && (f.state === "down" || f.state === "slide")) {
      this.launch(f, dir, Math.max(def.kb, 1.5) * big, Math.max(def.lift, 4.6), 3);
      return;
    }
    const spin = react === "spin" ? (this.rand() < 0.5 ? -1 : 1) * (9 + def.power * 6) : 0;
    if (f.state === "air") {
      f.vel.set(dir.x * def.kb * 0.45 * big, Math.max(def.lift * 0.75, 3.4), dir.z * def.kb * 0.45 * big);
      if (spin) f.spin = spin;
      f.player.play(this.fc.launched, 0.08, 1, 0.05);
      return;
    }
    if (heavyBody) {
      this.skid(f, dir, def.kb * 0.3 * big);
      return;
    }
    if (react === "slide" || def.lift > 0 || def.kb > 6 || (def.down && f.state !== "down")) {
      // anime knockdown: a low flight that becomes a long slide on the back
      const lift = def.lift > 0 ? def.lift : react === "slide" ? 2.2 + def.power * 0.6 : 3.6;
      this.launch(f, dir, (react === "slide" ? 3.5 + def.kb * 0.42 : def.kb * 0.55) * big, lift, spin);
      return;
    }
    if (f.state === "down" || f.state === "slide") return;
    if (react === "skid" || react === "spin" || def.power >= 0.8) {
      this.skid(f, dir, def.kb * 1.1 + 2.2);
      if (spin) f.spin = spin * 0.8;
      return;
    }
    f.flinchSide = -f.flinchSide;
    this.foeState(f, "flinch", f.flinchSide > 0 ? this.fc.flinchL : this.fc.flinchR, 0.04);
    f.vel.copy(dir).multiplyScalar(def.kb);
    f.yaw = angleTo(-dir.x, -dir.z);
  }

  private launch(f: Foe, dir: THREE.Vector3, speed: number, lift: number, spin: number) {
    this.foeState(f, "air", this.fc.launched, 0.05);
    f.vel.set(dir.x * speed, lift, dir.z * speed);
    f.pos.y = Math.max(f.pos.y, 0.05);
    f.yaw = angleTo(-dir.x, -dir.z);
    f.spin = spin;
    f.bounce = false;
  }

  /** knocked back on its feet, heels carving the turf */
  private skid(f: Foe, dir: THREE.Vector3, speed: number) {
    f.flinchSide = -f.flinchSide;
    this.foeState(f, "skid", f.flinchSide > 0 ? this.fc.flinchL : this.fc.flinchR, 0.04);
    f.vel.set(dir.x * speed, 0, dir.z * speed);
    f.yaw = angleTo(-dir.x, -dir.z);
  }

  /** An enemy blow arriving at the hero. */
  private struckHero(f: Foe, a: FoeAttack) {
    const h = this.hero;
    if (h.state === "dead" || h.state === "super" || h.state === "transform" || h.state === "down" || h.state === "getup") return;
    const at = h.pos.clone();
    at.y += 1.2;
    if (h.state === "dash" && h.t < 0.28) {
      // Dragon Ball Instant Transmission: vanish and appear directly behind the attacker's back!
      const from = h.pos.clone();
      const backDist = f.radius + 0.95;
      let tx = f.pos.x - Math.sin(f.yaw) * backDist;
      let tz = f.pos.z - Math.cos(f.yaw) * backDist;
      const r = Math.hypot(tx, tz);
      if (r > ARENA_R - 0.8) {
        tx *= (ARENA_R - 0.8) / r;
        tz *= (ARENA_R - 0.8) / r;
      }
      for (const s of STONES) {
        const dx = tx - s.x;
        const dz = tz - s.z;
        const d = Math.hypot(dx, dz) || 0.01;
        const min = s.r + 0.45;
        if (d < min) {
          tx = s.x + (dx / d) * min;
          tz = s.z + (dz / d) * min;
        }
      }
      h.pos.set(tx, Math.max(0, f.pos.y), tz);
      h.yaw = angleTo(f.pos.x - tx, f.pos.z - tz);
      h.target = f;
      h.counter = 1.25;
      h.invuln = 0.5;
      h.state = "free";
      h.t = 0;
      this.play(this.hc.idle, 0.04);
      this.slow = 1.35;
      this.hitstop = 0.075;
      h.meter = Math.min(100, h.meter + 12);
      if (h.rage <= 0) h.ember = Math.min(100, h.ember + 16);
      h.skillCd = Math.max(0, h.skillCd - 2.5);
      this.score += 200;
      this.emit({ k: "perfect", at: h.pos.clone(), from, foe: f });
      return;
    }
    if (h.invuln > 0) return;
    const toFoe = angleTo(f.pos.x - h.pos.x, f.pos.z - h.pos.z);
    if (h.state === "guard" && Math.abs(wrap(toFoe - h.yaw)) < 1.9) {
      h.yaw = toFoe;
      if (h.guardAge < 0.22) {
        h.counter = 0.8;
        h.invuln = 0.35;
        h.meter = Math.min(100, h.meter + 12);
        if (h.rage <= 0) h.ember = Math.min(100, h.ember + 16);
        this.score += 200;
        this.hitstop = 0.12;
        this.play(this.hc.parry, 0.03);
        this.setState("free");
        h.state = "hurt"; // brief commitment, then free to counter
        h.t = 0.2;
        this.foeState(f, "stagger", this.fc.stagger, 0.06);
        f.token = false;
        this.emit({ k: "parry", at });
        return;
      }
      h.hp = Math.max(1, h.hp - Math.ceil(a.dmg * 0.12));
      h.pos.x -= Math.sin(toFoe) * (a.heavy ? 0.6 : 0.28);
      h.pos.z -= Math.cos(toFoe) * (a.heavy ? 0.6 : 0.28);
      this.emit({ k: "block", at });
      return;
    }
    h.ember = Math.min(100, h.ember + Math.min(10, a.dmg * 0.7));
    const dmg = Math.round(a.dmg * (1 + Math.max(0, this.wave - 1) * 0.03) * (h.overdrive > 0 ? 0.45 : h.rage > 0 ? 0.55 : 1));
    h.hp -= dmg;
    this.combo = 0;
    h.meter = Math.min(100, h.meter + 4);
    h.nod = Math.max(h.nod, a.heavy ? 0.26 : 0.1);
    this.emit({ k: "hurt", at, dmg, heavy: a.heavy });
    this.hitstop = a.heavy ? 0.13 : 0.07;
    if (h.hp <= 0) {
      h.hp = 0;
      h.move = null;
      this.setState("dead");
      this.play(this.hc.death, 0.08);
      this.overT = 2.2;
      this.slow = 2;
      this.emit({ k: "death" });
      return;
    }
    if (!a.heavy && h.state === "move" && h.move?.armor) {
      h.invuln = 0.3;
      return;
    }
    h.move = null;
    h.yaw = toFoe;
    if (a.heavy) {
      this.setState("down");
      this.play(this.hc.down, 0.05);
      h.invuln = 1;
      h.pos.x -= Math.sin(toFoe) * 0.7;
      h.pos.z -= Math.cos(toFoe) * 0.7;
      h.pos.y = 0;
      h.vy = 0;
    } else {
      this.setState("hurt");
      this.play(this.hc.hurt, 0.04);
      h.invuln = 0.55;
    }
  }

  /* ---------------------------- hollows ------------------------------ */

  /** start an attack, remembering the rest of its string */
  private beginFoeAttack(f: Foe, a: FoeAttack, chained = false) {
    this.foeState(f, "attack", this.hc[a.clip as keyof HeroClips], chained ? 0.05 : 0.11);
    f.attack = a;
    f.attackHit = 0;
    f.token = true;
    f.startedAt = this.time;
    f.chain = chained ? f.chain : [...(a.next ?? [])];
    f.yaw = Math.atan2(this.hero.pos.x - f.pos.x, this.hero.pos.z - f.pos.z);
    f.desired.set(0, 0, 0);
    const p = f.player;
    p.speed = Math.min(1.45, 1.02 + this.wave * 0.03);
    this.emit({ k: "warn", foe: f, time: a.hits[0] / p.speed, radius: a.arc >= 80 ? a.range : 0 });
    this.emit({ k: "enemyAttack", foe: f });
  }

  private foeState(f: Foe, s: FoeState, clip: Clip, blend = 0.14) {
    f.state = s;
    f.t = 0;
    f.attack = null;
    if (s !== "move") f.token = false;
    f.player.play(clip, blend);
  }

  private updateFoes(dt: number) {
    const h = this.hero;
    this.attackGap -= dt;
    const limit = Math.min(1 + Math.floor(this.wave / 2), 5);
    let tokens = this.foes.reduce((n, f) => n + (f.alive && (f.token || f.state === "attack") ? 1 : 0), 0);
    if (tokens < limit && h.state !== "dead") {
      let best: Foe | null = null;
      let bd = 1e9;
      for (const f of this.foes) {
        if (f.state !== "move" || f.token || f.cooldown > 0) continue;
        const d = f.pos.distanceToSquared(h.pos) * (f.kind === "grunt" ? 1 : 0.5);
        if (d < bd) {
          bd = d;
          best = f;
        }
      }
      if (best) {
        best.token = true;
        tokens++;
      }
    }

    for (const f of this.foes) {
      if (f.state === "off") continue;
      f.t += dt;
      f.pulse *= Math.exp(-dt * 7);
      f.rattle = Math.max(0, f.rattle - dt * 9);
      f.guardCd -= dt;
      f.dodgeCd -= dt;
      f.dashCd -= dt;
      if (f.burn > 0 && f.state !== "dead") {
        f.burn -= dt;
        f.hp -= dt * 8;
        f.damage = 1 - Math.max(0, f.hp) / f.maxHp;
        if (this.rand() < dt * 14) this.emit({ k: "bolt", at: f.pos.clone().setY(0.9 * f.scale), dir: new THREE.Vector3(0, 1, 0), power: -1 });
        if (f.hp <= 0) {
          f.hp = 0;
          const dir = new THREE.Vector3(Math.sin(f.yaw), 0, Math.cos(f.yaw));
          f.deathDir.copy(dir).multiplyScalar(2.5);
          f.deathDir.y = 1.2;
          f.hitAt.copy(f.pos).setY(1);
          f.deathPow = 1.1;
          f.state = "dead";
          f.t = 0;
          f.token = false;
          this.kills++;
          this.score += 80;
          this.emit({ k: "kill", foe: f, at: f.pos.clone().setY(0.9), dir, power: 1 });
          continue;
        }
      }
      if (f.state === "dead") {
        if (f.t > 3.4) f.state = "off";
        continue;
      }
      f.cooldown -= dt;
      const dx = h.pos.x - f.pos.x;
      const dz = h.pos.z - f.pos.z;
      const d = Math.hypot(dx, dz);
      const face = angleTo(dx, dz);
      const p = f.player;

      switch (f.state) {
        case "spawn":
          f.yaw = face;
          if (f.t > 0.9) this.foeState(f, "move", this.fc.idle, 0.1);
          break;
        case "move": {
          f.yaw = turn(f.yaw, face + Math.sin(f.wobble) * 0.5, 9 * dt);
          f.wobble += dt * (1.1 + (f.id % 5) * 0.13);
          const want = f.kind === "grunt" ? 1.5 : 2.1;
          // approach, circle, or give ground - all driven by the hero's own locomotion clips
          const closing = d > want + 0.5;
          const retreating = !f.token && d < want - 0.9;
          let speed = 0;
          let heading = face;
          if (closing) {
            speed = f.speed * (f.token ? 1.25 : 1) * (d > 9 ? 1.35 : 1);
          } else if (retreating) {
            speed = f.speed * 0.7;
            heading = face + Math.PI;
          } else {
            speed = f.speed * 0.42;
            heading = face + f.strafe * 1.35 + Math.sin(f.wobble * 0.7) * 0.35;
            if (this.rand() < dt * 0.5) f.strafe = -f.strafe;
          }
          f.desired.copy(new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading))).multiplyScalar(speed);
          const clip = speed > f.speed * 0.85 ? this.hc.run : speed > f.speed * 0.4 ? this.fc.walk : this.hc.idle;
          if (p.clip !== clip) p.play(clip, 0.18);
          p.speed = clip === this.hc.run ? Math.min(2.1, speed / 5.4) : clip === this.fc.walk ? 1 : 1;
          // raise a guard when a swing is telegraphed close by
          if (f.guardCd <= 0 && h.state === "move" && h.move && h.hitIdx === 0 && d < 3.4 && this.rand() < dt * (f.kind === "grunt" ? 1.1 : 2.2)) {
            this.foeState(f, "guard", this.hc.guard, 0.1);
            f.guard = 0.55;
            f.guardCd = 2.4;
            break;
          }
          // or slip back out of range instead of eating it
          if (f.dodgeCd <= 0 && h.state === "move" && h.move && h.hitIdx === 0 && d < 2.3 && this.rand() < dt * 0.9) {
            f.dodgeCd = 3.4;
            f.guardCd = Math.max(f.guardCd, 1);
            this.foeState(f, "dash", this.hc.evade, 0.06);
            f.vel.copy(new THREE.Vector3(-dx, 0, -dz).normalize()).multiplyScalar(9);
            f.token = false;
            break;
          }
          // sprint in: a burst that closes half the ring in a heartbeat
          if (closing && d > 6 && f.dashCd <= 0 && this.rand() < dt * 1.7) {
            f.dashCd = 3.4;
            f.yaw = face;
            this.foeState(f, "dash", this.hc.dash, 0.08);
            f.desired.set(0, 0, 0);
            break;
          }
          if (f.token && this.attackGap <= 0 && h.state !== "dead" && h.state !== "down") {
            const pick = ATTACKS[f.kind].map((id) => AM[id]).filter((a) => d <= a.from + f.radius);
            if (pick.length) {
              const a = pick[Math.floor(this.rand() * pick.length)];
              this.beginFoeAttack(f, a);
              this.attackGap = Math.max(0.22, 0.62 - this.wave * 0.03);
            }
          }
          break;
        }
        case "attack": {
          const a = f.attack!;
          // lock on until the last moment of wind-up, then commit
          if (p.t < a.hits[0] - (a.heavy ? 0.3 : 0.16)) f.yaw = turn(f.yaw, face, (a.rush ? 7 : 4.2) * dt);
          if (a.rush && p.t < a.hits[a.hits.length - 1]) {
            const k = 1 - Math.abs(p.t - a.hits[0]) * 2.2;
            if (k > 0) {
              f.pos.x += Math.sin(f.yaw) * a.rush * k * dt;
              f.pos.z += Math.cos(f.yaw) * a.rush * k * dt;
            }
          }
          while (f.attack && f.attackHit < a.hits.length && p.t + dt * p.speed >= a.hits[f.attackHit]) {
            const hit = a.hits[f.attackHit++];
            void hit;
            const rel = Math.abs(wrap(face - f.yaw));
            const reach = a.range + (f.radius - 0.34);
            if (d <= reach && (a.arc >= 180 || rel <= (a.arc * Math.PI) / 180) && h.pos.y < 1.5 * f.scale) this.struckHero(f, a);
            if (a.arc >= 150 && a.heavy) {
              const at = f.pos.clone();
              at.x += Math.sin(f.yaw) * 1.1 * f.scale;
              at.z += Math.cos(f.yaw) * 1.1 * f.scale;
              this.emit({ k: "slam", at, power: f.kind === "boss" ? 1.5 : 1 });
            }
          }
          if (f.state === "attack" && p.t >= a.cancel) {
            // strings: a Hollow that lands follows up, exactly like the player can
            const link = f.chain.shift();
            const next = link ? AM[link] : null;
            if (next && f.token && h.state !== "dead" && d <= next.from + 1.2 && this.rand() < 0.78) {
              this.beginFoeAttack(f, next, true);
            } else if (p.t >= p.clip.dur - 0.01) {
              f.cooldown = (f.kind === "boss" ? 0.4 : f.kind === "brute" ? 0.7 : 0.95) + this.rand() * (1.9 - Math.min(1.3, this.wave * 0.1));
              f.token = false;
              this.foeState(f, "move", this.hc.idle, 0.18);
            }
          }
          break;
        }
        case "guard":
          f.guard -= dt;
          f.yaw = turn(f.yaw, face, 6 * dt);
          if (f.guard <= 0) {
            f.token = false;
            f.cooldown = Math.max(f.cooldown, 0.3);
            this.foeState(f, "move", this.hc.idle, 0.16);
          }
          break;
        case "dash":
          if (p.t >= p.clip.dur - 0.01) {
            if (f.attack === null && this.time - f.startedAt < 1.5) f.token = true;
            else f.token = false;
            f.cooldown = Math.max(f.cooldown, 0.12);
            this.foeState(f, "move", this.hc.idle, 0.14);
          }
          break;
        case "flinch":
          if (f.t > 0.42) {
            this.foeState(f, "move", this.fc.idle, 0.14);
            f.cooldown = Math.max(f.cooldown, 0.35);
          }
          break;
        case "stagger":
          if (f.t > 1.55) {
            this.foeState(f, "move", this.fc.idle, 0.2);
            f.cooldown = 0.8;
          }
          break;
        case "air": {
          f.vel.y -= 19 * dt;
          f.pos.addScaledVector(f.vel, dt);
          f.yaw += f.spin * dt;
          if (f.pos.y <= 0) {
            f.pos.y = 0;
            const hs = Math.hypot(f.vel.x, f.vel.z);
            if (f.bounce) {
              // spiked into the earth: it bounces back up, open to a juggle
              f.bounce = false;
              f.vel.set(f.vel.x * 0.4, 6.2, f.vel.z * 0.4);
              f.pos.y = 0.02;
              f.spin = (this.rand() - 0.5) * 8;
              f.hp = Math.max(1, f.hp - 4);
              this.emit({ k: "bounce", foe: f, at: f.pos.clone(), power: 1.2 * f.scale });
              break;
            }
            f.vel.y = 0;
            if (hs > 2.6) {
              f.vel.x *= 0.8;
              f.vel.z *= 0.8;
              this.foeState(f, "slide", this.fc.down, 0.07);
              f.player.t = 0.26;
              f.trailAcc = 0;
              this.emit({ k: "land", at: f.pos.clone(), power: 1.1 * f.scale });
            } else {
              this.foeState(f, "down", this.fc.down, 0.06);
              f.player.t = 0.1;
              this.emit({ k: "land", at: f.pos.clone(), power: 0.9 * f.scale });
            }
          }
          break;
        }
        case "slide":
        case "skid": {
          const sp = Math.hypot(f.vel.x, f.vel.z);
          const dec = f.state === "slide" ? 9 : 12;
          const ns = Math.max(0, sp - dec * dt);
          if (sp > 0) {
            f.vel.x *= ns / sp;
            f.vel.z *= ns / sp;
          }
          f.pos.x += f.vel.x * dt;
          f.pos.z += f.vel.z * dt;
          f.spin *= Math.exp(-dt * 3);
          f.yaw += f.spin * dt;
          f.trailAcc += sp * dt;
          if (f.trailAcc > 0.14 && sp > 0.6) {
            f.trailAcc = 0;
            this.emit({ k: "trail", foe: f, at: f.pos.clone(), dir: new THREE.Vector3(f.vel.x, 0, f.vel.z).normalize(), feet: f.state === "skid", speed: sp });
          }
          if (ns < 0.35) {
            if (f.state === "slide") {
              this.foeState(f, "down", this.fc.down, 0.1);
              f.player.t = 0.3;
              f.t = 0.2;
            } else {
              this.foeState(f, "move", this.fc.idle, 0.16);
              f.cooldown = Math.max(f.cooldown, 0.4);
            }
          }
          break;
        }
        case "held": {
          const hp = this.hero.player;
          const a = h.yaw + hp.yaw;
          const lift = THREE.MathUtils.clamp((hp.t - 0.12) / 0.25, 0, 1);
          f.pos.set(h.pos.x + Math.sin(a) * (0.75 - lift * 0.5), lift * 1.5, h.pos.z + Math.cos(a) * (0.75 - lift * 0.5));
          f.yaw = a + Math.PI;
          if (h.state !== "move" || h.move?.id !== "toss") this.launch(f, new THREE.Vector3(-Math.sin(h.yaw), 0, -Math.cos(h.yaw)), 5, 4, 6);
          break;
        }
        case "down":
          if (f.t > 0.85) this.foeState(f, "getup", this.fc.getup, 0.1);
          break;
        case "getup":
          if (f.t > 0.75) {
            this.foeState(f, "move", this.fc.idle, 0.16);
            f.cooldown = 0.5 + this.rand();
          }
          break;
      }

      if (f.state !== "air" && f.state !== "slide" && f.state !== "skid" && f.state !== "held") {
        const k = Math.exp(-dt * 7);
        f.pos.x += (f.vel.x + (f.state === "move" || f.state === "guard" ? f.desired.x : 0)) * dt;
        f.pos.z += (f.vel.z + (f.state === "move" || f.state === "guard" ? f.desired.z : 0)) * dt;
        f.vel.x *= k;
        f.vel.z *= k;
        f.desired.multiplyScalar(Math.exp(-dt * 4));
      }
      this.stoneCollide(f);
      const r = Math.hypot(f.pos.x, f.pos.z);
      const lim = ARENA_R + 1.5;
      if (r > lim) {
        f.pos.x *= lim / r;
        f.pos.z *= lim / r;
        if (f.state === "slide" || f.state === "skid") f.vel.multiplyScalar(0.5);
      }
      p.step(dt);
      if (p.dx || p.dz) {
        const s = Math.sin(f.yaw);
        const c = Math.cos(f.yaw);
        const dz2 = d < 0.9 + f.radius && p.dz > 0 ? 0 : p.dz * f.scale;
        f.pos.x += p.dx * f.scale * c + dz2 * s;
        f.pos.z += -p.dx * f.scale * s + dz2 * c;
      }
    }
  }

  /** Standing stones are solid: a body flung into one splats against it and rebounds. */
  private stoneCollide(f: Foe) {
    for (const s of STONES) {
      const dx = f.pos.x - s.x;
      const dz = f.pos.z - s.z;
      const d = Math.hypot(dx, dz) || 0.001;
      const min = s.r + f.radius * 0.8;
      if (d >= min || f.pos.y > s.h) continue;
      const nx = dx / d;
      const nz = dz / d;
      f.pos.x = s.x + nx * min;
      f.pos.z = s.z + nz * min;
      const vn = f.vel.x * nx + f.vel.z * nz;
      const fast = (f.state === "air" || f.state === "slide" || f.state === "skid") && vn < -3;
      if (!fast) continue;
      f.vel.x = (f.vel.x - 2 * vn * nx) * 0.32;
      f.vel.z = (f.vel.z - 2 * vn * nz) * 0.32;
      const at = new THREE.Vector3(s.x + nx * s.r, Math.max(0.6, f.pos.y + 0.8 * f.scale), s.z + nz * s.r);
      this.emit({ k: "splat", foe: f, at, power: Math.min(2, -vn / 6) });
      this.hitstop = Math.max(this.hitstop, 0.07);
      f.hp = Math.max(1, f.hp - 8);
      this.combo++;
      this.comboT = 2.8;
      this.foeState(f, "air", this.fc.launched, 0.04);
      f.vel.y = 3.2;
      f.pos.y = Math.max(f.pos.y, 0.3);
      f.spin = (this.rand() - 0.5) * 12;
    }
  }

  /** Bodies do not overlap. */
  private separate(dt: number) {
    const h = this.hero;
    const fs = this.foes;
    for (let i = 0; i < fs.length; i++) {
      const a = fs[i];
      if (!a.alive || a.pos.y > 0.6 || a.state === "held") continue;
      for (let j = i + 1; j < fs.length; j++) {
        const b = fs[j];
        if (!b.alive || b.pos.y > 0.6 || b.state === "held") continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d = Math.hypot(dx, dz) || 0.001;
        const min = a.radius + b.radius + 0.12;
        if (d >= min) continue;
        const push = ((min - d) / d) * Math.min(1, dt * 12) * 0.5;
        a.pos.x -= dx * push;
        a.pos.z -= dz * push;
        b.pos.x += dx * push;
        b.pos.z += dz * push;
      }
      if (h.state === "dash" || h.pos.y > 0.6 || h.state === "super" || a.state === "down" || a.state === "slide" || h.move?.through) continue;
      const dx = a.pos.x - h.pos.x;
      const dz = a.pos.z - h.pos.z;
      const d = Math.hypot(dx, dz) || 0.001;
      const min = a.radius + 0.3;
      if (d < min) {
        const push = ((min - d) / d) * Math.min(1, dt * 14);
        const heavy = a.kind === "grunt" ? 0.7 : 0.2;
        a.pos.x += dx * push * heavy;
        a.pos.z += dz * push * heavy;
        h.pos.x -= dx * push * (1 - heavy);
        h.pos.z -= dz * push * (1 - heavy);
      }
    }
  }
}

export const rankOf = (combo: number) =>
  combo >= 80 ? "SSS" : combo >= 55 ? "SS" : combo >= 35 ? "S" : combo >= 22 ? "A" : combo >= 12 ? "B" : combo >= 5 ? "C" : "";
