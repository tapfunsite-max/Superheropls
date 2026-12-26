import * as THREE from "three";
import { DEG, ss, type V3 } from "./sdf";

/** Bind pose: legs straight, arms in an A-pose. +Z is forward, +X is the character's left. */
export const ARM_ANGLE = 42 * DEG;
export const AD: V3 = [Math.cos(ARM_ANGLE), -Math.sin(ARM_ANGLE), 0];
export const AU: V3 = [Math.sin(ARM_ANGLE), Math.cos(ARM_ANGLE), 0];
export const SHOULDER: V3 = [0.197, 1.53, -0.01];
export const L_UP = 0.295;
export const L_FORE = 0.268;
export const HIP: V3 = [0.098, 0.985, 0];
export const KNEE: V3 = [0.11, 0.525, 0.01];
export const ANKLE: V3 = [0.116, 0.088, -0.018];

/** Arm space → bind space (s along the arm, v towards the top, w forward). */
export const AP = (s: number, v: number, w: number): V3 => [
  SHOULDER[0] + s * AD[0] + v * AU[0],
  SHOULDER[1] + s * AD[1] + v * AU[1],
  SHOULDER[2] + w,
];

export const FINGERS = [
  { n: "index", w: 0.03, l: [0.044, 0.028, 0.023], r: 0.0115, s: 0.664 },
  { n: "middle", w: 0.01, l: [0.048, 0.031, 0.024], r: 0.012, s: 0.668 },
  { n: "ring", w: -0.0105, l: [0.045, 0.029, 0.023], r: 0.0115, s: 0.665 },
  { n: "pinky", w: -0.03, l: [0.037, 0.023, 0.02], r: 0.0105, s: 0.658 },
];
export const WRIST_S = L_UP + L_FORE;
export const THUMB = {
  base: [0.592, -0.012, 0.034] as V3,
  dir: [0.66, -0.3, 0.69] as V3,
  l: [0.042, 0.032, 0.026],
  r: 0.013,
};

export interface BoneDef {
  name: string;
  parent: number;
  bind: V3;
}

export const BONES: BoneDef[] = [];
const add = (name: string, parent: string | null, bind: V3) => {
  BONES.push({ name, parent: parent ? BONES.findIndex((b) => b.name === parent) : -1, bind });
};

add("hips", null, [0, 1.02, 0]);
add("spine1", "hips", [0, 1.11, -0.008]);
add("spine2", "spine1", [0, 1.25, -0.012]);
add("chest", "spine2", [0, 1.4, -0.014]);
add("neck", "chest", [0, 1.585, -0.018]);
add("head", "neck", [0, 1.69, 0]);

for (const S of ["L", "R"] as const) {
  const m = S === "L" ? 1 : -1;
  const X = (p: V3): V3 => [p[0] * m, p[1], p[2]];
  add("clav" + S, "chest", X([0.03, 1.535, 0.01]));
  add("arm" + S, "clav" + S, X(SHOULDER));
  add("armTw" + S, "arm" + S, X(AP(0.14, 0, 0)));
  add("fore" + S, "arm" + S, X(AP(L_UP, 0, 0)));
  add("foreTw" + S, "fore" + S, X(AP(L_UP + 0.12, 0, 0)));
  add("hand" + S, "fore" + S, X(AP(WRIST_S, 0, 0)));
  const t = THUMB;
  const tl = Math.hypot(...t.dir);
  const td = t.dir.map((v) => v / tl);
  let acc = 0;
  for (let i = 0; i < 3; i++) {
    const b = AP(t.base[0] + td[0] * acc, t.base[1] + td[1] * acc, t.base[2] + td[2] * acc);
    add(`thumb${i + 1}${S}`, i ? `thumb${i}${S}` : "hand" + S, X(b));
    acc += t.l[i];
  }
  for (const f of FINGERS) {
    let s = f.s;
    for (let i = 0; i < 3; i++) {
      add(`${f.n}${i + 1}${S}`, i ? `${f.n}${i}${S}` : "hand" + S, X(AP(s, 0, f.w)));
      s += f.l[i];
    }
  }
}
for (const S of ["L", "R"] as const) {
  const m = S === "L" ? 1 : -1;
  const X = (p: V3): V3 => [p[0] * m, p[1], p[2]];
  add("thigh" + S, "hips", X(HIP));
  add("thighTw" + S, "thigh" + S, X([0.103, 0.78, 0.004]));
  add("shin" + S, "thigh" + S, X(KNEE));
  add("foot" + S, "shin" + S, X(ANKLE));
  add("toe" + S, "foot" + S, X([0.124, 0.03, 0.12]));
}

export const B: Record<string, number> = {};
BONES.forEach((b, i) => (B[b.name] = i));

export type Weights = [number, number][];
export type WeightFn = (x: number, y: number, z: number) => Weights;

export const rigid = (...w: [string, number][]): ((S: "L" | "R") => WeightFn) => (S) => {
  const list: Weights = w.map(([n, v]) => [B[n] ?? B[n + S], v]);
  return () => list;
};

/** Analytic weights for the skin-tight suit. */
export const bodyWeights: WeightFn = (x, y, z) => {
  const S = x >= 0 ? "L" : "R";
  const ax = Math.abs(x);
  const rx = ax - SHOULDER[0];
  const ry = y - SHOULDER[1];
  const s = rx * AD[0] + ry * AD[1];
  const v = rx * AU[0] + ry * AU[1];
  const out: Weights = [];
  const put = (n: string, w: number) => {
    if (w > 0.002) out.push([B[n], w]);
  };

  const arm = ss(-0.05, 0.06, s) * ss(-0.135, -0.06, v) * (s > 0.2 ? 1 : ss(0.1, 0.17, ax));
  if (arm > 0) {
    const e = ss(L_UP - 0.045, L_UP + 0.045, s);
    const tw = ss(0.06, 0.21, s);
    const ft = ss(L_UP + 0.05, L_UP + 0.2, s);
    const h = ss(WRIST_S - 0.02, WRIST_S + 0.02, s);
    put("arm" + S, arm * (1 - e) * (1 - tw));
    put("armTw" + S, arm * (1 - e) * tw);
    put("fore" + S, arm * e * (1 - ft));
    put("foreTw" + S, arm * e * ft * (1 - h));
    put("hand" + S, arm * h);
  }

  const rest = 1 - arm;
  if (rest > 0) {
    const edge = y - 0.95 - 0.5 * (ax - 0.098);
    const leg = 1 - ss(-0.08, 0.055, edge);
    if (leg > 0) {
      const lr = ss(-0.022, 0.022, x);
      for (const [T, q] of [["L", lr], ["R", 1 - lr]] as [string, number][]) {
        if (q < 0.002) continue;
        const w = rest * leg * q;
        const knee = 1 - ss(0.478, 0.572, y);
        const tw = ss(0.04, 0.24, 0.985 - y);
        const foot = 1 - ss(0.07, 0.125, y);
        const toe = foot * ss(0.105, 0.14, z);
        put("thigh" + T, w * (1 - knee) * (1 - tw));
        put("thighTw" + T, w * (1 - knee) * tw);
        put("shin" + T, w * knee * (1 - foot));
        put("foot" + T, w * (foot - toe));
        put("toe" + T, w * toe);
      }
    }
    const t = rest * (1 - leg);
    if (t > 0) {
      const a = ss(1.05, 1.15, y);
      const b = ss(1.17, 1.29, y);
      const c = ss(1.3, 1.42, y);
      const core = 1 - ss(0.075, 0.125, ax);
      const n = ss(1.565, 1.64, y) * core;
      const h = ss(1.665, 1.715, y);
      const cl = c * ss(0.05, 0.16, ax) * ss(1.4, 1.52, y) * (1 - n);
      put("hips", t * (1 - a));
      put("spine1", t * a * (1 - b));
      put("spine2", t * b * (1 - c));
      put("chest", t * (c - n) * (1 - cl));
      put("clav" + S, t * (c - n) * cl);
      put("neck", t * n * (1 - h));
      put("head", t * n * h);
    }
  }
  return out;
};

/** Build a real THREE bone hierarchy from the definitions. */
export function buildSkeleton() {
  const bones = BONES.map((d) => {
    const b = new THREE.Bone();
    b.name = d.name;
    return b;
  });
  BONES.forEach((d, i) => {
    const p = d.parent >= 0 ? BONES[d.parent].bind : ([0, 0, 0] as V3);
    bones[i].position.set(d.bind[0] - p[0], d.bind[1] - p[1], d.bind[2] - p[2]);
    if (d.parent >= 0) bones[d.parent].add(bones[i]);
  });
  bones[0].updateMatrixWorld(true);
  const inverses = BONES.map((d) => new THREE.Matrix4().makeTranslation(-d.bind[0], -d.bind[1], -d.bind[2]));
  return { bones, skeleton: new THREE.Skeleton(bones, inverses) };
}
