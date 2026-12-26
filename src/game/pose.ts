import * as THREE from "three";
import { Animator, type Key } from "../engine/animator";
import { BONES } from "../engine/rig";

/**
 * Animation at runtime. The IK authoring rig is solved once, at load, into
 * compact clips of parent-relative bone transforms. Playing, blending and
 * cancelling moves is then just interpolation: no allocation, no IK.
 */
export const NB = BONES.length;
const S = 7; // quat xyzw + position xyz
export const POSE = NB * S;
const FPS = 60;

export interface Clip {
  n: number;
  dur: number;
  loop: boolean;
  data: Float32Array;
  /** root x, z, yaw (radians) per frame, in the character's own frame */
  root: Float32Array;
}

export function bake(keys: [number, Key][], dur: number, opts: { loop?: boolean; from?: number; breath?: number } = {}): Clip {
  const anim = new Animator(keys);
  anim.breath = opts.breath ?? 0;
  const n = Math.max(2, Math.round(dur * FPS) + 1);
  const data = new Float32Array(n * POSE);
  const root = new Float32Array(n * 3);
  const inv = new THREE.Quaternion();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  for (let f = 0; f < n; f++) {
    anim.solve((opts.from ?? 0) + (f / (n - 1)) * dur);
    root[f * 3] = anim.rootPos.x;
    root[f * 3 + 1] = anim.rootPos.z;
    root[f * 3 + 2] = anim.rootYaw;
    for (let b = 0; b < NB; b++) {
      const par = BONES[b].parent;
      if (par < 0) {
        inv.copy(anim.rootRot).invert();
        p.copy(anim.pos[b]).sub(anim.rootPos).applyQuaternion(inv);
      } else {
        inv.copy(anim.rot[par]).invert();
        p.copy(anim.pos[b]).sub(anim.pos[par]).applyQuaternion(inv);
      }
      q.copy(inv).multiply(anim.rot[b]);
      const o = f * POSE + b * S;
      if (f > 0) {
        const j = o - POSE;
        if (q.x * data[j] + q.y * data[j + 1] + q.z * data[j + 2] + q.w * data[j + 3] < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      }
      data[o] = q.x;
      data[o + 1] = q.y;
      data[o + 2] = q.z;
      data[o + 3] = q.w;
      data[o + 4] = p.x;
      data[o + 5] = p.y;
      data[o + 6] = p.z;
    }
  }
  return { n, dur, loop: !!opts.loop, data, root };
}

/** out = a + (b − a)·w, shortest-arc normalised lerp on rotations. */
function mix(a: Float32Array, ao: number, b: Float32Array, bo: number, w: number, out: Float32Array) {
  for (let i = 0; i < POSE; i += S) {
    const i0 = ao + i;
    const i1 = bo + i;
    const s = a[i0] * b[i1] + a[i0 + 1] * b[i1 + 1] + a[i0 + 2] * b[i1 + 2] + a[i0 + 3] * b[i1 + 3] < 0 ? -w : w;
    const u = 1 - w;
    const x = a[i0] * u + b[i1] * s;
    const y = a[i0 + 1] * u + b[i1 + 1] * s;
    const z = a[i0 + 2] * u + b[i1 + 2] * s;
    const qw = a[i0 + 3] * u + b[i1 + 3] * s;
    const l = 1 / Math.sqrt(x * x + y * y + z * z + qw * qw);
    out[i] = x * l;
    out[i + 1] = y * l;
    out[i + 2] = z * l;
    out[i + 3] = qw * l;
    out[i + 4] = a[i0 + 4] * u + b[i1 + 4] * w;
    out[i + 5] = a[i0 + 5] * u + b[i1 + 5] * w;
    out[i + 6] = a[i0 + 6] * u + b[i1 + 6] * w;
  }
}

const frameOf = (c: Clip, t: number) => {
  const tt = c.loop ? ((t % c.dur) + c.dur) % c.dur : Math.min(Math.max(t, 0), c.dur);
  const f = (tt / c.dur) * (c.n - 1);
  const i = Math.min(Math.floor(f), c.n - 2);
  return [i, f - i] as const;
};

export class PosePlayer {
  readonly out = new Float32Array(POSE);
  private snap = new Float32Array(POSE);
  clip: Clip;
  t = 0;
  speed = 1;
  private blendT = 1;
  private blendDur = 0.001;
  /** extra heading contributed by the clip (spins, turning kicks) */
  yaw = 0;
  /** root motion of the last step, character frame */
  dx = 0;
  dz = 0;
  private first = true;

  constructor(clip: Clip) {
    this.clip = clip;
    this.evaluate();
  }

  play(clip: Clip, blend = 0.08, speed = 1, t = 0) {
    this.snap.set(this.out);
    // Fold the old clip's spin into the snapshot so the body does not jump.
    const a = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));
    if (Math.abs(a) > 0.001) {
      const s = Math.sin(a / 2);
      const c = Math.cos(a / 2);
      const o = this.snap;
      const [x, y, z, w] = [o[0], o[1], o[2], o[3]];
      o[0] = c * x + s * z;
      o[1] = c * y + s * w;
      o[2] = c * z - s * x;
      o[3] = c * w - s * y;
      const px = o[4];
      o[4] = px * Math.cos(a) + o[6] * Math.sin(a);
      o[6] = -px * Math.sin(a) + o[6] * Math.cos(a);
    }
    this.clip = clip;
    this.t = t;
    this.speed = speed;
    this.blendT = this.first || blend <= 0 ? 1 : 0;
    this.blendDur = Math.max(blend, 0.001);
    this.first = false;
    this.yaw = 0;
  }

  step(dt: number) {
    const c = this.clip;
    const t0 = this.t;
    this.t += dt * this.speed;
    this.blendT = Math.min(1, this.blendT + dt / this.blendDur);
    const [i0, u0] = frameOf(c, t0);
    const [i1, u1] = frameOf(c, this.t);
    const r = c.root;
    const x0 = r[i0 * 3] + (r[i0 * 3 + 3] - r[i0 * 3]) * u0;
    const z0 = r[i0 * 3 + 1] + (r[i0 * 3 + 4] - r[i0 * 3 + 1]) * u0;
    const x1 = r[i1 * 3] + (r[i1 * 3 + 3] - r[i1 * 3]) * u1;
    const z1 = r[i1 * 3 + 1] + (r[i1 * 3 + 4] - r[i1 * 3 + 1]) * u1;
    this.dx = c.loop ? 0 : x1 - x0;
    this.dz = c.loop ? 0 : z1 - z0;
    this.yaw = r[i1 * 3 + 2] + (r[i1 * 3 + 5] - r[i1 * 3 + 2]) * u1;
  }

  evaluate() {
    const [i, u] = frameOf(this.clip, this.t);
    mix(this.clip.data, i * POSE, this.clip.data, (i + 1) * POSE, u, this.out);
    if (this.blendT < 1) {
      const w = this.blendT * this.blendT * (3 - 2 * this.blendT);
      mix(this.snap, 0, this.out, 0, w, this.out);
    }
  }
}

const Y = new THREE.Vector3(0, 1, 0);
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();

/** World-space skeleton of one character, plus the writer for its THREE bones. */
export class Body {
  readonly pos = BONES.map(() => new THREE.Vector3());
  readonly rot = BONES.map(() => new THREE.Quaternion());
  readonly rootRot = new THREE.Quaternion();

  apply(pose: Float32Array, at: THREE.Vector3, yaw: number, scale: number, bones?: THREE.Bone[], tilt?: THREE.Quaternion) {
    this.rootRot.setFromAxisAngle(Y, yaw);
    for (let b = 0; b < NB; b++) {
      const o = b * S;
      const par = BONES[b].parent;
      const q = this.rot[b].set(pose[o], pose[o + 1], pose[o + 2], pose[o + 3]);
      const p = this.pos[b].set(pose[o + 4], pose[o + 5], pose[o + 6]);
      if (par < 0) {
        p.multiplyScalar(scale).applyQuaternion(this.rootRot);
        q.premultiply(this.rootRot);
        if (tilt) {
          q.premultiply(tilt);
          tmpV.copy(p).setY(0.9 * scale);
          p.sub(tmpV).applyQuaternion(tilt).add(tmpV);
        }
        p.add(at);
        if (bones) {
          bones[b].position.copy(p);
          bones[b].quaternion.copy(q);
          bones[b].scale.setScalar(scale);
        }
      } else {
        if (bones) {
          bones[b].position.copy(p);
          bones[b].quaternion.copy(q);
        }
        p.multiplyScalar(scale).applyQuaternion(this.rot[par]).add(this.pos[par]);
        q.premultiply(tmpQ.copy(this.rot[par]));
      }
    }
  }
}
