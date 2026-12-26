/** Shared layout of the plain: the simulation needs it for collisions, the renderer to draw it. */

/** The yard is twice the original size; the stone circle is its boundary. */
export const ARENA_R = 28;
export const STONE_R = 24.2;

export interface Stone {
  x: number;
  z: number;
  /** collision radius */
  r: number;
  h: number;
  w: number;
  d: number;
  yaw: number;
  lean: number;
}

let seed = 91;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** A broken ring of standing stones, with one trilithon gate. */
export const STONES: Stone[] = [];
{
  const n = 24;
  const skip = new Set([8, 9, 17]);
  for (let i = 0; i < n; i++) {
    if (skip.has(i)) continue; // gaps where stones have fallen
    const gate = i === 0;
    const base = (i / n) * Math.PI * 2 + 0.12;
    const pair = gate ? [-0.052, 0.052] : [(rnd() - 0.5) * 0.04];
    for (const off of pair) {
      const a = base + off;
      const w = (gate ? 1.4 : 1.0 + rnd() * 0.6) * 1.5;
      STONES.push({
        x: Math.cos(a) * STONE_R,
        z: Math.sin(a) * STONE_R,
        r: w * 0.55,
        h: (gate ? 4.1 : 2.5 + rnd() * 1.8) * 1.25,
        w,
        d: (0.6 + rnd() * 0.28) * 1.4,
        yaw: -a + Math.PI / 2 + (rnd() - 0.5) * 0.22,
        lean: gate ? 0 : (rnd() - 0.5) * 0.1,
      });
    }
  }
}
export const GATE = { a: STONES[0], b: STONES[1] };
/** the fallen stones, lying in the grass outside the ring */
export const FALLEN = [
  { x: Math.cos((8.5 / 24) * Math.PI * 2) * (STONE_R + 2.6), z: Math.sin((8.5 / 24) * Math.PI * 2) * (STONE_R + 2.6), yaw: 0.7 },
  { x: Math.cos((17 / 24) * Math.PI * 2) * (STONE_R - 1.8), z: Math.sin((17 / 24) * Math.PI * 2) * (STONE_R - 1.8), yaw: 2.4 },
];

const hash = (x: number, y: number) => {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
export const vnoise2 = (x: number, y: number) => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy);
  const b = hash(ix + 1, iy);
  const c = hash(ix, iy + 1);
  const d = hash(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
};
export const fbm2 = (x: number, y: number) => vnoise2(x, y) * 0.55 + vnoise2(x * 2.03 + 5.2, y * 2.03 + 1.3) * 0.3 + vnoise2(x * 4.1 + 9.1, y * 4.1 + 3.7) * 0.15;
const ss = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Flat where the fight happens, rolling into hills beyond the trees. */
export function heightAt(x: number, z: number) {
  const r = Math.hypot(x, z);
  const t = ss(22, 78, r);
  if (t <= 0) return 0;
  const n = fbm2(x * 0.018 + 3.1, z * 0.018 - 1.7);
  return t * t * (4 + 26 * n) + t * (Math.sin(x * 0.05 + 1.2) * Math.cos(z * 0.043) * 2.2);
}

/** 0..1: how much tall grass grows here */
export function grassDensity(x: number, z: number) {
  const r = Math.hypot(x, z);
  const n = fbm2(x * 0.085 + 11.3, z * 0.085 - 4.1);
  let d = ss(0.42, 0.64, n);
  d = Math.max(d, ss(STONE_R - 1.5, STONE_R + 3, r) * (0.6 + 0.4 * n));
  d *= 1 - ss(6.5, 1.6, r) * 0.8;
  for (const s of STONES) {
    const q = Math.hypot(x - s.x, z - s.z);
    d = Math.max(d, ss(2.6, 1.0, q) * 0.9); // grass grows tall around the stones
  }
  return d;
}

/** the beaten earth path that leads through the gate */
export function pathMask(x: number, z: number) {
  const gx = (GATE.a.x + GATE.b.x) / 2;
  const gz = (GATE.a.z + GATE.b.z) / 2;
  const len = Math.hypot(gx, gz);
  const ux = gx / len;
  const uz = gz / len;
  const along = x * ux + z * uz;
  if (along < 4) return 0;
  const across = -x * uz + z * ux + Math.sin(along * 0.12) * 1.9;
  return ss(1.6, 0.5, Math.abs(across)) * ss(4, 8, along);
}
