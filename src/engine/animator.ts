import * as THREE from "three";
import { DEG, clamp, ss, type V3 } from "./sdf";
import { AD, AU, ANKLE, B, BONES, FINGERS, HIP, KNEE, L_FORE, L_UP, THUMB } from "./rig";

/**
 * Pose authoring happens in task space: pelvis, spine, look direction, and
 * where each hand and foot should be. This file turns those sparse, per-channel
 * keys into a full skeleton using analytic IK, twist bones and foot locking.
 */

const Vec = THREE.Vector3;
const Quat = THREE.Quaternion;
type Vector3 = THREE.Vector3;
type Quaternion = THREE.Quaternion;

/** c = chest, h = hips, r = root (ground, heading), w = world. */
export type Space = "c" | "h" | "r" | "w";
export type Shape = "fist" | "open" | "blade" | "claw" | "relax" | "palm";

export interface HandKey {
  sp?: Space;
  p: V3;
  /** where the elbow points */
  pole?: V3;
  /** where the palm faces */
  palm?: V3;
  /** wrist extension, degrees */
  ext?: number;
  f?: Shape;
}
export interface FootKey {
  /** planted: x, z, yaw° in root space at key time, then locked to the world */
  g?: V3;
  stay?: boolean;
  /** heel lift in degrees while planted */
  lift?: number;
  /** airborne ankle position */
  sp?: Space;
  p?: V3;
  knee?: V3;
  /** toe point (+) or pull (−), degrees */
  flex?: number;
}
export interface Key {
  /** root x, z, yaw° */
  r?: V3;
  /** pelvis offset x,y,z then pitch, yaw, roll (degrees) */
  h?: [number, number, number, number, number, number];
  /** spine bend, twist, side (degrees) */
  s?: V3;
  /** head pitch, yaw, roll relative to heading; 4th = 1 to follow the chest instead */
  hd?: [number, number, number, number?];
  lh?: HandKey;
  rh?: HandKey;
  lf?: FootKey;
  rf?: FootKey;
  /** >1 makes the move into this key explosive */
  snap?: number;
}

interface NumKey { t: number; v: number[]; snap: number }
interface HK { t: number; k: Required<HandKey>; c: number[]; snap: number; sw: number; ro: number }
interface FK { t: number; ground: boolean; w: V3; yaw: number; lift: number; sp: Space; p: V3; knee: V3; flex: number; snap: number; sw: number }

const CURL: Record<Shape, number[]> = {
  fist: [1, 1, 1, 1, 1],
  open: [0.02, 0.1, 0.08, 0.12, 0.2],
  blade: [0.35, 0.05, 0.03, 0.04, 0.05],
  claw: [0.15, 0.42, 0.42, 0.44, 0.48],
  relax: [0.25, 0.28, 0.34, 0.4, 0.46],
  palm: [0.35, 0.34, 0.32, 0.34, 0.38],
};

function slope(d1: number, d2: number, h1: number, h2: number) {
  if (d1 * d2 <= 0) return 0;
  const w1 = 2 * h2 + h1;
  const w2 = h2 + 2 * h1;
  return (w1 + w2) / (w1 / d1 + w2 / d2);
}
/** Monotone cubic: flows through passing keys, rests on extremes, never overshoots. */
function herm(p0: number, p1: number, p2: number, p3: number, h0: number, h1: number, h2: number, u: number) {
  const d1 = (p2 - p1) / h1;
  const m1 = h0 > 0 ? slope((p1 - p0) / h0, d1, h0, h1) : 0;
  const m2 = h2 > 0 ? slope(d1, (p3 - p2) / h2, h1, h2) : 0;
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * h1 * m1 + (3 * u2 - 2 * u3) * p2 + (u3 - u2) * h1 * m2;
}

function seg<T extends { t: number; snap: number }>(ks: T[], t: number) {
  const n = ks.length;
  if (t <= ks[0].t) return { i0: 0, i1: 0, i2: 0, i3: 0, u: 0, h0: 0, h1: 1, h2: 0 };
  if (t >= ks[n - 1].t) return { i0: n - 1, i1: n - 1, i2: n - 1, i3: n - 1, u: 0, h0: 0, h1: 1, h2: 0 };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (ks[m].t <= t) lo = m;
    else hi = m;
  }
  const i0 = Math.max(0, lo - 1);
  const i3 = Math.min(n - 1, hi + 1);
  const h1 = ks[hi].t - ks[lo].t;
  let u = (t - ks[lo].t) / h1;
  const s = ks[hi].snap;
  if (s !== 1) u = 1 - Math.pow(1 - u, s);
  return { i0, i1: lo, i2: hi, i3, u, h0: ks[lo].t - ks[i0].t, h1, h2: ks[i3].t - ks[hi].t };
}

const sampleNum = (ks: NumKey[], t: number, out: number[]) => {
  const q = seg(ks, t);
  const [a, b, c, d] = [ks[q.i0].v, ks[q.i1].v, ks[q.i2].v, ks[q.i3].v];
  for (let i = 0; i < b.length; i++) out[i] = herm(a[i], b[i], c[i], d[i], q.h0, q.h1, q.h2, q.u);
  return out;
};

const X = new Vec(1, 0, 0);
const Y = new Vec(0, 1, 0);
const Z = new Vec(0, 0, 1);
const m4 = new THREE.Matrix4();
const v1 = new Vec();
const v2 = new Vec();
const v3 = new Vec();
const q1 = new Quat();
const q2 = new Quat();

/** Rotation whose +X is `dir` and whose +Z leans towards `up`. */
function frame(dir: Vector3, up: Vector3, out: Quaternion) {
  const x = v1.copy(dir).normalize();
  const z = v2.copy(up).addScaledVector(x, -up.dot(x));
  if (z.lengthSq() < 1e-8) z.set(x.y, x.z, x.x).addScaledVector(x, -(x.y * x.x + x.z * x.y + x.x * x.z));
  z.normalize();
  const y = v3.crossVectors(z, x);
  return out.setFromRotationMatrix(m4.makeBasis(x, y, z));
}
/**
 * Where an elbow or kneecap points when a limb swings from rest to `d` without twisting.
 * Swivel is measured from here and kept within human range, so it can never flip.
 */
const natural = (rest: Vector3, front: Vector3, parent: Quaternion, d: Vector3) => {
  const loc = d.clone().applyQuaternion(new Quat().copy(parent).invert());
  return front.clone().applyQuaternion(new Quat().setFromUnitVectors(rest, loc)).applyQuaternion(parent);
};
const DOWN_V = new Vec(0, -1, 0);
const BACK_V = new Vec(0, 0, -1);
const TWIST = 100 * DEG;
/** `v` with its component along `d` removed. */
const perp = (v: Vector3, d: Vector3) => v.addScaledVector(d, -v.dot(d));
const signed = (a: Vector3, b: Vector3, axis: Vector3) => Math.atan2(new Vec().crossVectors(a, b).dot(axis), a.dot(b));
const euler = (p: number, y: number, r: number, out: Quaternion) =>
  out.setFromEuler(new THREE.Euler(p * DEG, y * DEG, r * DEG, "YXZ"));

const bindV = BONES.map((b) => new Vec(...b.bind));
const SIDES = [
  { S: "L" as const, m: 1 },
  { S: "R" as const, m: -1 },
].map(({ S, m }) => {
  const ad = new Vec(AD[0] * m, AD[1], AD[2]);
  const palm0 = new Vec(-AU[0] * m, -AU[1], 0);
  const th = new Vec((KNEE[0] - HIP[0]) * m, KNEE[1] - HIP[1], KNEE[2] - HIP[2]);
  const sh = new Vec((ANKLE[0] - KNEE[0]) * m, ANKLE[1] - KNEE[1], ANKLE[2] - KNEE[2]);
  // Limb frames are built from the hinge axis, which stays perpendicular to both segments at any bend.
  const inv = (d: Vector3, pole: Vector3) => frame(d, new Vec().crossVectors(d, pole), new Quat()).invert();
  const back = new Vec(0, 0, -1);
  const tl = Math.hypot(...THUMB.dir);
  const td = new Vec(...(THUMB.dir.map((v) => v / tl) as V3));
  const thumbW = new Vec(
    (AD[0] * td.x + AU[0] * td.y) * m, AD[1] * td.x + AU[1] * td.y, td.z,
  );
  const tgt = new Vec((AD[0] * 0.55 - AU[0] * 0.75) * m, AD[1] * 0.55 - AU[1] * 0.75, -0.42).normalize();
  return {
    S, m, ad, palm0,
    armInv: inv(ad, back),
    handInv: frame(ad, palm0, new Quat()).invert(),
    thighInv: inv(th, Z),
    shinInv: inv(sh, Z),
    L1: th.length(),
    L2: sh.length(),
    thumbAxis: thumbW.clone().cross(tgt).normalize(),
    id: {
      clav: B["clav" + S], arm: B["arm" + S], armTw: B["armTw" + S], fore: B["fore" + S], foreTw: B["foreTw" + S],
      hand: B["hand" + S], thigh: B["thigh" + S], thighTw: B["thighTw" + S], shin: B["shin" + S], foot: B["foot" + S], toe: B["toe" + S],
      thumb: [1, 2, 3].map((i) => B[`thumb${i}${S}`]),
      fingers: FINGERS.map((f) => [1, 2, 3].map((i) => B[`${f.n}${i}${S}`])),
    },
  };
});

export class Animator {
  private r: NumKey[] = [];
  private h: NumKey[] = [];
  private s: NumKey[] = [];
  private hd: NumKey[] = [];
  private hands: HK[][] = [[], []];
  private feet: FK[][] = [[], []];
  /** Additive layer: [bend, twist, side] on the spine plus pelvis dip, set by the caller. */
  jolt = { p: 0, y: 0, r: 0, dip: 0 };
  breath = 1;

  readonly pos = BONES.map(() => new Vec());
  readonly rot = BONES.map(() => new Quat());
  readonly rootPos = new Vec();
  readonly rootRot = new Quat();
  private n = { r: [0, 0, 0], h: [0, 0, 0, 0, 0, 0], s: [0, 0, 0], hd: [0, 0, 0, 0] };

  constructor(keys: [number, Key][]) {
    const ks = keys.slice().sort((a, b) => a[0] - b[0]);
    for (const [t, k] of ks) {
      const snap = k.snap ?? 1;
      if (k.r) this.r.push({ t, v: k.r, snap });
      if (k.h) this.h.push({ t, v: k.h, snap });
      if (k.s) this.s.push({ t, v: k.s, snap });
      if (k.hd) this.hd.push({ t, v: [k.hd[0], k.hd[1], k.hd[2], k.hd[3] ?? 0], snap });
    }
    for (const [t, k] of ks) {
      const snap = k.snap ?? 1;
      [k.lh, k.rh].forEach((q, i) => {
        if (!q) return;
        const m = i ? -1 : 1;
        this.hands[i].push({
          t, snap, c: CURL[q.f ?? "fist"],
          k: {
            sp: q.sp ?? "c", p: q.p, pole: q.pole ?? [m * 0.45, -0.85, -0.35],
            palm: q.palm ?? [-m, -0.15, 0], ext: q.ext ?? 0, f: q.f ?? "fist",
          },
          sw: 0, ro: 0,
        });
      });
      [k.lf, k.rf].forEach((q, i) => {
        if (!q) return;
        const list = this.feet[i];
        if (q.stay) {
          const last = list[list.length - 1];
          list.push({ ...last, t, snap, lift: q.lift ?? last.lift });
          return;
        }
        if (q.g) {
          const root = sampleNum(this.r, t, [0, 0, 0]);
          const a = root[2] * DEG;
          list.push({
            t, snap, ground: true, sp: "w",
            w: [root[0] + q.g[0] * Math.cos(a) + q.g[1] * Math.sin(a), ANKLE[1], root[1] - q.g[0] * Math.sin(a) + q.g[1] * Math.cos(a)],
            yaw: root[2] + q.g[2], lift: q.lift ?? 0, p: [0, 0, 0], knee: [0, 0, 1], flex: 0, sw: 0,
          });
        } else {
          list.push({
            t, snap, ground: false, sp: q.sp ?? "h", p: q.p ?? [0, -0.8, 0], w: [0, 0, 0], yaw: 0, lift: 0,
            knee: q.knee ?? [0, 0.2, 1], flex: q.flex ?? 20, sw: 0,
          });
        }
      });
    }
    this.anglesPerKey();
  }

  /** Swivel (elbow/knee) and wrist roll are measured once, at each key's own pose. */
  private anglesPerKey() {
    const breath = this.breath;
    this.breath = 0;
    SIDES.forEach((sd, i) => {
      for (const k of this.feet[i]) {
        this.solve(k.t);
        const hips = this.rot[0];
        const T = k.ground ? new Vec(...k.w) : this.toWorld(k.sp, k.p, false, new Vec());
        const d = T.sub(this.pos[sd.id.thigh]).normalize();
        const nat = natural(DOWN_V, Z, hips, d);
        const want = k.ground ? new Vec(Math.sin(k.yaw * DEG), 0.12, Math.cos(k.yaw * DEG)) : this.toWorld(k.sp, k.knee, true, new Vec());
        perp(want.normalize(), d);
        // A pole that is nearly parallel to the leg says nothing; fall back to the natural kneecap direction.
        const w = ss(0.06, 0.3, want.length());
        want.normalize().multiplyScalar(w).addScaledVector(nat, 1 - w);
        if (want.lengthSq() < 0.02) want.copy(nat);
        k.sw = clamp(signed(nat, want, d), -TWIST, TWIST);
      }
      let roll = 0;
      for (const k of this.hands[i]) {
        this.solve(k.t);
        const T = this.toWorld(k.k.sp, k.k.p, false, new Vec());
        const { d } = this.reach(i, T);
        const want = perp(this.toWorld(k.k.sp, k.k.pole, true, new Vec()).normalize(), d);
        if (want.length() < 0.2) perp(want.set(sd.m * 0.45, -0.85, -0.35).applyQuaternion(this.rot[B.chest]), d);
        k.sw = clamp(signed(natural(sd.ad, BACK_V, this.rot[B.chest], d), want, d), -TWIST, TWIST);
        const { fd, fq } = this.elbow(i, T, k.sw);
        const palm = perp(this.toWorld(k.k.sp, k.k.palm, true, new Vec()).normalize(), fd);
        if (palm.length() > 0.12) roll = clamp(signed(sd.palm0.clone().applyQuaternion(fq), palm, fd), -2.5, 2.5);
        k.ro = roll;
      }
    });
    this.breath = breath;
  }

  /** Shoulder girdle follows the hand; returns the shoulder and the reach direction. */
  private reach(i: number, T: Vector3) {
    const sd = SIDES[i];
    const id = sd.id;
    const chest = this.rot[B.chest];
    this.child(id.clav, B.chest);
    const sh0 = new Vec().copy(bindV[id.arm]).sub(bindV[id.clav]).applyQuaternion(chest).add(this.pos[id.clav]);
    const r = new Vec().subVectors(T, sh0).applyQuaternion(q1.copy(chest).invert());
    const ext01 = clamp(r.length() / (L_UP + L_FORE), 0, 1);
    r.normalize();
    const raise = 0.34 * Math.max(0, r.y + 0.1) * ext01 - 0.05 * Math.max(0, -r.y);
    const prot = 0.34 * Math.max(0, r.z) * ext01 - 0.22 * Math.max(0, -r.z);
    this.rot[id.clav].copy(chest).multiply(q1.setFromAxisAngle(Y, -prot * sd.m)).multiply(q2.setFromAxisAngle(Z, raise * sd.m));
    const S = this.child(id.arm, id.clav);
    const d = new Vec().subVectors(T, S);
    const L = clamp(d.length(), 0.13, (L_UP + L_FORE) * 0.997);
    d.normalize();
    return { S, d, L };
  }

  /** Two-bone arm with an explicit elbow swivel. */
  private elbow(i: number, T: Vector3, sw: number) {
    const sd = SIDES[i];
    const id = sd.id;
    const { S, d, L } = this.reach(i, T);
    const pole = perp(natural(sd.ad, BACK_V, this.rot[B.chest], d), d).normalize().applyAxisAngle(d, sw);
    const hinge = new Vec().crossVectors(d, pole).normalize();
    const W = S.clone().addScaledVector(d, L);
    const ca = clamp((L_UP * L_UP + L * L - L_FORE * L_FORE) / (2 * L_UP * L), -1, 1);
    const E = S.clone().addScaledVector(d, L_UP * ca).addScaledVector(pole, L_UP * Math.sqrt(1 - ca * ca));
    const ud = new Vec().subVectors(E, S).normalize();
    const fd = new Vec().subVectors(W, E).normalize();
    frame(ud, hinge, this.rot[id.armTw]).multiply(sd.armInv);
    const fq = frame(fd, hinge, this.rot[id.fore]).multiply(sd.armInv);
    return { S, E, W, ud, fd, fq };
  }

  /** Unwrapped root heading in radians after the last solve. */
  get rootYaw() {
    return this.n.r[2] * DEG;
  }

  private toWorld(sp: Space, p: V3, dir: boolean, out: Vector3) {
    out.set(p[0], p[1], p[2]);
    if (sp === "w") return out;
    const [o, q] = sp === "c" ? [this.pos[B.chest], this.rot[B.chest]] : sp === "h" ? [this.pos[0], this.rot[0]] : [this.rootPos, this.rootRot];
    out.applyQuaternion(q);
    return dir ? out : out.add(o);
  }

  private child(i: number, parent: number) {
    return this.pos[i].copy(bindV[i]).sub(bindV[parent]).applyQuaternion(this.rot[parent]).add(this.pos[parent]);
  }

  private trunk(drop: number) {
    const { r, h, s, hd } = this.n;
    const j = this.jolt;
    this.rootPos.set(r[0], 0, r[1]);
    this.rootRot.setFromAxisAngle(Y, r[2] * DEG);
    this.pos[0].set(h[0], bindV[0].y + h[1] - drop, h[2]).applyQuaternion(this.rootRot).add(this.rootPos);
    euler(h[3], h[4], h[5], this.rot[0]).premultiply(this.rootRot);
    const chain = [B.spine1, B.spine2, B.chest];
    const w = [0.28, 0.32, 0.4];
    let p = 0;
    chain.forEach((c, i) => {
      this.child(c, p);
      euler((s[0] + j.p) * w[i], (s[1] + j.y) * w[i], (s[2] + j.r) * w[i], this.rot[c]).premultiply(this.rot[p]);
      p = c;
    });
    const chest = this.rot[B.chest];
    // The head looks relative to the heading, so a twisting torso keeps its eyes on the target.
    const want = euler(hd[0], hd[1], hd[2], q1).premultiply(this.rootRot);
    const loc = euler(hd[0], hd[1], hd[2], q2).premultiply(chest);
    want.slerp(loc, clamp(hd[3], 0, 1));
    const ang = chest.angleTo(want);
    const lim = 78 * DEG;
    const head = this.rot[B.head].copy(chest).slerp(want, ang > lim ? lim / ang : 1);
    this.rot[B.neck].copy(chest).slerp(head, 0.42);
    this.child(B.neck, B.chest);
    this.child(B.head, B.neck);
  }

  solve(t: number) {
    // Hips lead, spine follows, extremities finish: cheap overlapping action.
    sampleNum(this.r, t, this.n.r);
    sampleNum(this.h, t + 0.018, this.n.h);
    sampleNum(this.s, t + 0.008, this.n.s);
    sampleNum(this.hd, t - 0.02, this.n.hd);
    const br = this.breath * Math.sin(t * 2.6);
    this.n.s[0] -= br * 0.9;
    this.n.h[1] += br * 0.0025 - this.jolt.dip;

    this.trunk(0);

    // Feet targets first: the pelvis may have to sink to keep planted feet reachable.
    const feet = SIDES.map((sd, i) => {
      const ks = this.feet[i];
      const q = seg(ks, t);
      const a = ks[q.i1];
      const b = ks[q.i2];
      const u = ss(0, 1, q.u);
      const pt = new Vec();
      const at = (k: FK, o: Vector3) => (k.ground ? o.set(k.w[0], k.w[1], k.w[2]) : this.toWorld(k.sp, k.p, false, o));
      const [p0, p1, p2, p3] = [ks[q.i0], a, b, ks[q.i3]].map((k) => at(k, new Vec()));
      pt.set(
        herm(p0.x, p1.x, p2.x, p3.x, q.h0, q.h1, q.h2, q.u),
        herm(p0.y, p1.y, p2.y, p3.y, q.h0, q.h1, q.h2, q.u),
        herm(p0.z, p1.z, p2.z, p3.z, q.h0, q.h1, q.h2, q.u),
      );
      const yaw = a.yaw + (b.yaw - a.yaw) * u;
      let lift = a.lift + (b.lift - a.lift) * u;
      const dist = Math.hypot(b.w[0] - a.w[0], b.w[2] - a.w[2]);
      if (a.ground && b.ground && dist > 0.02) {
        const arc = Math.sin(Math.PI * clamp(q.u, 0, 1));
        pt.y += arc * clamp(dist * 0.22, 0.015, 0.1);
        lift += arc * 22;
      }
      const plantQ = (k: FK, y: number, l: number, o: Quaternion) =>
        o.setFromAxisAngle(Y, (k.ground ? y : k.yaw) * DEG).multiply(new Quat().setFromAxisAngle(X, l * DEG));
      const planted = (a.ground ? 1 - u : 0) + (b.ground ? u : 0);
      const gq = new Quat();
      if (a.ground && b.ground) plantQ(a, yaw, lift, gq);
      else if (a.ground) plantQ(a, a.yaw, a.lift, gq);
      else if (b.ground) plantQ(b, b.yaw, b.lift, gq);
      // Heel lift pivots on the ball of the foot.
      if (planted > 0) {
        const l = a.ground && b.ground ? lift : a.ground ? a.lift : b.lift;
        const y0 = (a.ground && b.ground ? yaw : a.ground ? a.yaw : b.yaw) * DEG;
        const c = Math.cos(l * DEG);
        const s = Math.sin(l * DEG);
        const bz = 0.138;
        const by = -ANKLE[1] + 0.02;
        const dy = by - (by * c - bz * s);
        const dz = bz - (by * s + bz * c);
        pt.x += Math.sin(y0) * dz * planted;
        pt.z += Math.cos(y0) * dz * planted;
        pt.y += dy * planted;
      }
      const sw = herm(ks[q.i0].sw, a.sw, b.sw, ks[q.i3].sw, q.h0, q.h1, q.h2, q.u);
      const flex = (a.ground ? 0 : a.flex * (1 - u)) + (b.ground ? 0 : b.flex * u);
      return { sd, pt, sw, planted, locked: a.ground && b.ground, gq, flex, lift: lift * planted };
    });

    let drop = 0;
    const hipOff = new Vec();
    for (let it = 0; it < 3; it++) {
      let need = 0;
      feet.forEach((f) => {
        if (!f.locked) return;
        hipOff.set(HIP[0] * f.sd.m, HIP[1] - bindV[0].y, 0).applyQuaternion(this.rot[0]).add(this.pos[0]);
        const d = hipOff.distanceTo(f.pt);
        const max = (f.sd.L1 + f.sd.L2) * 0.996;
        if (d > max) need = Math.max(need, ((d - max) * d) / Math.max(hipOff.y - f.pt.y, 0.2));
      });
      if (need < 0.0005) break;
      drop += need;
      this.trunk(drop);
    }

    // Legs
    for (const f of feet) {
      const { sd } = f;
      const id = sd.id;
      const H = this.child(id.thigh, 0);
      const d = new Vec().subVectors(f.pt, H);
      const max = (sd.L1 + sd.L2) * 0.9985;
      const L = clamp(d.length(), 0.2, max);
      d.normalize();
      const A = H.clone().addScaledVector(d, L);
      const pole = perp(natural(DOWN_V, Z, this.rot[0], d), d).normalize().applyAxisAngle(d, f.sw);
      const hinge = new Vec().crossVectors(d, pole).normalize();
      const ca = clamp((sd.L1 * sd.L1 + L * L - sd.L2 * sd.L2) / (2 * sd.L1 * L), -1, 1);
      const K = H.clone().addScaledVector(d, sd.L1 * ca).addScaledVector(pole, sd.L1 * Math.sqrt(1 - ca * ca));
      const td = new Vec().subVectors(K, H).normalize();
      const sh = new Vec().subVectors(A, K).normalize();
      const full = frame(td, hinge, this.rot[id.thighTw]).multiply(sd.thighInv);
      this.rot[id.thigh].setFromAxisAngle(td, -0.62 * f.sw).multiply(full);
      this.child(id.thighTw, id.thigh);
      this.pos[id.thighTw].copy(H).addScaledVector(td, 0.205);
      this.pos[id.shin].copy(K);
      frame(sh, hinge, this.rot[id.shin]).multiply(sd.shinInv);
      this.pos[id.foot].copy(A);
      const fq = q2.setFromAxisAngle(X, f.flex * DEG).premultiply(this.rot[id.shin]);
      this.rot[id.foot].copy(fq).slerp(f.gq, clamp(f.planted, 0, 1));
      this.child(id.toe, id.foot);
      this.rot[id.toe].copy(this.rot[id.foot]);
      if (f.lift > 0) this.rot[id.toe].multiply(q1.setFromAxisAngle(X, -f.lift * DEG * 0.92));
    }

    // Arms
    SIDES.forEach((sd, i) => {
      const id = sd.id;
      const ks = this.hands[i];
      const q = seg(ks, t);
      const [p0, p1, p2, p3] = [q.i0, q.i1, q.i2, q.i3].map((n) => this.toWorld(ks[n].k.sp, ks[n].k.p, false, new Vec()));
      const T = new Vec(
        herm(p0.x, p1.x, p2.x, p3.x, q.h0, q.h1, q.h2, q.u),
        herm(p0.y, p1.y, p2.y, p3.y, q.h0, q.h1, q.h2, q.u),
        herm(p0.z, p1.z, p2.z, p3.z, q.h0, q.h1, q.h2, q.u),
      );
      const u = ss(0, 1, q.u);
      const a = ks[q.i1];
      const b = ks[q.i2];
      const [n0, n3] = [ks[q.i0], ks[q.i3]];
      const sw = herm(n0.sw, a.sw, b.sw, n3.sw, q.h0, q.h1, q.h2, q.u);
      const roll = a.ro + (b.ro - a.ro) * u;
      const ext = (a.k.ext + (b.k.ext - a.k.ext) * u) * DEG;

      const { S, E, W, ud, fd, fq } = this.elbow(i, T, sw);
      this.rot[id.arm].setFromAxisAngle(ud, -0.7 * sw).multiply(this.rot[id.armTw]);
      this.pos[id.armTw].copy(S).addScaledVector(ud, 0.14);
      this.pos[id.fore].copy(E);
      // Forearm twist carries most of the wrist roll.
      const po = sd.palm0.clone().applyQuaternion(fq).applyAxisAngle(fd, roll);
      this.rot[id.foreTw].copy(q1.setFromAxisAngle(fd, roll * 0.72)).multiply(fq);
      this.pos[id.foreTw].copy(E).addScaledVector(fd, 0.12);
      this.pos[id.hand].copy(W);
      const f2 = fd.clone().multiplyScalar(Math.cos(ext)).addScaledVector(po, -Math.sin(ext));
      const n2 = po.clone().multiplyScalar(Math.cos(ext)).addScaledVector(fd, Math.sin(ext));
      const hq = frame(f2, n2, this.rot[id.hand]).multiply(sd.handInv);

      const c = a.c.map((x, n) => x + (b.c[n] - x) * u);
      const amp = [82, 98, 62];
      id.fingers.forEach((bones, fi) => {
        let p = id.hand;
        bones.forEach((bn, j) => {
          this.child(bn, p);
          this.rot[bn].copy(this.rot[p]).multiply(q1.setFromAxisAngle(Z, -c[fi + 1] * amp[j] * DEG * sd.m));
          p = bn;
        });
      });
      let p = id.hand;
      [46, 34, 42].forEach((am, j) => {
        const bn = id.thumb[j];
        this.child(bn, p);
        this.rot[bn].copy(p === id.hand ? hq : this.rot[p]).multiply(q1.setFromAxisAngle(sd.thumbAxis, c[0] * am * DEG));
        p = bn;
      });
    });
  }

  /** Push the solved world transforms into a bone hierarchy. */
  apply(bones: THREE.Bone[], scale = 1) {
    const inv = new Quat();
    for (let i = 0; i < BONES.length; i++) {
      const p = BONES[i].parent;
      const b = bones[i];
      if (p < 0) {
        b.position.copy(this.pos[i]).multiplyScalar(scale);
        b.quaternion.copy(this.rot[i]);
        b.scale.setScalar(scale);
      } else {
        inv.copy(this.rot[p]).invert();
        b.position.copy(this.pos[i]).sub(this.pos[p]).applyQuaternion(inv);
        b.quaternion.copy(inv).multiply(this.rot[i]);
      }
    }
  }
}
