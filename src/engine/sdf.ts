/**
 * A tiny sculpting kernel.
 *
 * Everything organic or armoured on the hero is described as a signed distance
 * field built from smooth-blended primitives, then polygonised with a
 * narrow-band surface-nets mesher. Vertices are re-projected onto the true
 * surface and take their normals from the field gradient, so shading stays
 * smooth no matter how coarse the grid is.
 */

export type V3 = [number, number, number];
export type Sdf = (x: number, y: number, z: number) => number;

export interface Prim {
  f: Sdf;
  cx: number;
  cy: number;
  cz: number;
  r: number;
  k: number;
}

export const DEG = Math.PI / 180;

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const ss = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Smooth maximum (rounded intersection). */
export const smax = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
};
export const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Tapered capsule with exact distance. */
export function cone(a: V3, b: V3, r1: number, r2: number, k = 0.02): Prim {
  const bx = b[0] - a[0];
  const by = b[1] - a[1];
  const bz = b[2] - a[2];
  const l2 = bx * bx + by * by + bz * bz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const srr = Math.sign(rr) * rr * rr;
  const f: Sdf = (x, y, z) => {
    const px = x - a[0];
    const py = y - a[1];
    const pz = z - a[2];
    const yy = px * bx + py * by + pz * bz;
    const zz = yy - l2;
    const vx = px * l2 - bx * yy;
    const vy = py * l2 - by * yy;
    const vz = pz * l2 - bz * yy;
    const x2 = vx * vx + vy * vy + vz * vz;
    const y2 = yy * yy * l2;
    const z2 = zz * zz * l2;
    const kk = srr * x2;
    if (Math.sign(zz) * a2 * z2 > kk) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(yy) * a2 * y2 < kk) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1;
  };
  return {
    f,
    cx: a[0] + bx / 2,
    cy: a[1] + by / 2,
    cz: a[2] + bz / 2,
    r: Math.sqrt(l2) / 2 + Math.max(r1, r2),
    k,
  };
}

/** Row-major rotation from XYZ euler degrees. */
export function rotMat(e: V3): number[] {
  const [a, b, c] = [e[0] * DEG, e[1] * DEG, e[2] * DEG];
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  // Rz * Ry * Rx
  return [
    cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa,
    sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa,
    -sb, cb * sa, cb * ca,
  ];
}

export function ell(c: V3, r: V3, k = 0.02, rot?: V3): Prim {
  const m = rot ? rotMat(rot) : null;
  const [ix, iy, iz] = [1 / r[0], 1 / r[1], 1 / r[2]];
  const minR = Math.min(...r);
  const f: Sdf = (x, y, z) => {
    let px = x - c[0];
    let py = y - c[1];
    let pz = z - c[2];
    if (m) {
      const qx = m[0] * px + m[3] * py + m[6] * pz;
      const qy = m[1] * px + m[4] * py + m[7] * pz;
      const qz = m[2] * px + m[5] * py + m[8] * pz;
      px = qx;
      py = qy;
      pz = qz;
    }
    const ax = px * ix;
    const ay = py * iy;
    const az = pz * iz;
    const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
    const bx = ax * ix;
    const by = ay * iy;
    const bz = az * iz;
    const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
    return k1 < 1e-7 ? -minR : (k0 * (k0 - 1)) / k1;
  };
  return { f, cx: c[0], cy: c[1], cz: c[2], r: Math.max(...r), k };
}

export function box(c: V3, h: V3, round: number, k = 0.01, rot?: V3): Prim {
  const m = rot ? rotMat(rot) : null;
  const f: Sdf = (x, y, z) => {
    let px = x - c[0];
    let py = y - c[1];
    let pz = z - c[2];
    if (m) {
      const qx = m[0] * px + m[3] * py + m[6] * pz;
      const qy = m[1] * px + m[4] * py + m[7] * pz;
      const qz = m[2] * px + m[5] * py + m[8] * pz;
      px = qx;
      py = qy;
      pz = qz;
    }
    const dx = Math.abs(px) - h[0] + round;
    const dy = Math.abs(py) - h[1] + round;
    const dz = Math.abs(pz) - h[2] + round;
    const ax = Math.max(dx, 0);
    const ay = Math.max(dy, 0);
    const az = Math.max(dz, 0);
    return Math.sqrt(ax * ax + ay * ay + az * az) + Math.min(Math.max(dx, dy, dz), 0) - round;
  };
  return { f, cx: c[0], cy: c[1], cz: c[2], r: Math.hypot(h[0], h[1], h[2]), k };
}

export interface FieldLike {
  full: Sdf;
  /** A cheaper field that is only valid within `R` of the given point. */
  cull: (x: number, y: number, z: number, R: number) => Sdf;
}

function union(list: Prim[], mirror: boolean): Sdf {
  const n = list.length;
  return (x, y, z) => {
    if (mirror && x < 0) x = -x;
    let d = 1e3;
    for (let i = 0; i < n; i++) {
      const p = list[i];
      const e = p.f(x, y, z);
      const k = p.k;
      const h = Math.max(k - Math.abs(d - e), 0) / k;
      d = (d < e ? d : e) - h * h * k * 0.25;
    }
    return d;
  };
}

export class Field implements FieldLike {
  full: Sdf;
  prims: Prim[];
  mirror: boolean;
  constructor(prims: Prim[], mirror = true) {
    this.prims = prims;
    this.mirror = mirror;
    this.full = union(prims, mirror);
  }
  cull = (x: number, y: number, z: number, R: number): Sdf => {
    if (this.mirror && x < 0) x = -x;
    const near = this.prims.filter((p) => Math.hypot(p.cx - x, p.cy - y, p.cz - z) - p.r < R + 0.05);
    return near.length ? union(near, this.mirror) : () => 1;
  };
}

/** Compose a new field out of another one while keeping spatial culling. */
export function derive(base: FieldLike, op: (d: number, x: number, y: number, z: number) => number): FieldLike {
  const wrap = (f: Sdf): Sdf => (x, y, z) => op(f(x, y, z), x, y, z);
  return { full: wrap(base.full), cull: (x, y, z, R) => wrap(base.cull(x, y, z, R)) };
}

export interface RawMesh {
  pos: number[];
  nor: number[];
  idx: number[];
}

export function polygonize(field: FieldLike, lo: V3, hi: V3, h: number): RawMesh {
  const B = 4;
  const bx = Math.max(1, Math.ceil((hi[0] - lo[0]) / (h * B)));
  const by = Math.max(1, Math.ceil((hi[1] - lo[1]) / (h * B)));
  const bz = Math.max(1, Math.ceil((hi[2] - lo[2]) / (h * B)));
  const nx = bx * B + 1;
  const ny = by * B + 1;
  const nz = bz * B + 1;
  const sy = nx;
  const sz = nx * ny;
  const val = new Float32Array(sz * nz);
  const done = new Uint8Array(sz * nz);
  const R = (h * B * Math.sqrt(3)) / 2;
  const active: { i: number; j: number; k: number; f: Sdf }[] = [];

  for (let k = 0; k < bz; k++)
    for (let j = 0; j < by; j++)
      for (let i = 0; i < bx; i++) {
        const cx = lo[0] + (i + 0.5) * B * h;
        const cy = lo[1] + (j + 0.5) * B * h;
        const cz = lo[2] + (k + 0.5) * B * h;
        const d = field.full(cx, cy, cz);
        const live = Math.abs(d) < R * 1.45 + h;
        const f = live ? field.cull(cx, cy, cz, R * 1.2) : null;
        if (f) active.push({ i, j, k, f });
        for (let c = 0; c <= B; c++)
          for (let b = 0; b <= B; b++) {
            let id = (k * B + c) * sz + (j * B + b) * sy + i * B;
            for (let a = 0; a <= B; a++, id++) {
              if (done[id]) continue;
              if (f) {
                val[id] = f(lo[0] + (i * B + a) * h, lo[1] + (j * B + b) * h, lo[2] + (k * B + c) * h);
                done[id] = 1;
              } else val[id] = d;
            }
          }
      }

  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const vid = new Int32Array(sz * nz).fill(-1);
  const corner = [0, 1, sy, sy + 1, sz, sz + 1, sz + sy, sz + sy + 1];
  const edges = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
  const e = h * 0.45;

  for (const bl of active) {
    const f = bl.f;
    for (let c = 0; c < B; c++)
      for (let b = 0; b < B; b++)
        for (let a = 0; a < B; a++) {
          const gi = bl.i * B + a;
          const gj = bl.j * B + b;
          const gk = bl.k * B + c;
          const id = gk * sz + gj * sy + gi;
          let mask = 0;
          for (let q = 0; q < 8; q++) if (val[id + corner[q]] < 0) mask |= 1 << q;
          if (mask === 0 || mask === 255) continue;
          let px = 0;
          let py = 0;
          let pz = 0;
          let n = 0;
          for (let q = 0; q < 24; q += 2) {
            const e0 = edges[q];
            const e1 = edges[q + 1];
            if (((mask >> e0) & 1) === ((mask >> e1) & 1)) continue;
            const v0 = val[id + corner[e0]];
            const v1 = val[id + corner[e1]];
            const t = v0 / (v0 - v1);
            px += (e0 & 1) + ((e1 & 1) - (e0 & 1)) * t;
            py += ((e0 >> 1) & 1) + (((e1 >> 1) & 1) - ((e0 >> 1) & 1)) * t;
            pz += ((e0 >> 2) & 1) + (((e1 >> 2) & 1) - ((e0 >> 2) & 1)) * t;
            n++;
          }
          let x = lo[0] + (gi + px / n) * h;
          let y = lo[1] + (gj + py / n) * h;
          let z = lo[2] + (gk + pz / n) * h;
          let gx = 0;
          let gy = 1;
          let gz = 0;
          for (let it = 0; it < 2; it++) {
            gx = f(x + e, y, z) - f(x - e, y, z);
            gy = f(x, y + e, z) - f(x, y - e, z);
            gz = f(x, y, z + e) - f(x, y, z - e);
            const l = Math.hypot(gx, gy, gz) || 1;
            gx /= l;
            gy /= l;
            gz /= l;
            if (it === 0) {
              const step = clamp(f(x, y, z), -h, h);
              x -= gx * step;
              y -= gy * step;
              z -= gz * step;
            }
          }
          vid[id] = pos.length / 3;
          pos.push(x, y, z);
          nor.push(gx, gy, gz);
        }
  }

  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    const da = Math.hypot(pos[a * 3] - pos[c * 3], pos[a * 3 + 1] - pos[c * 3 + 1], pos[a * 3 + 2] - pos[c * 3 + 2]);
    const db = Math.hypot(pos[b * 3] - pos[d * 3], pos[b * 3 + 1] - pos[d * 3 + 1], pos[b * 3 + 2] - pos[d * 3 + 2]);
    if (flip) {
      const t = b;
      b = d;
      d = t;
    }
    if (da <= db) idx.push(a, b, c, a, c, d);
    else idx.push(a, b, d, b, c, d);
  };

  for (const bl of active)
    for (let c = 0; c < B; c++)
      for (let b = 0; b < B; b++)
        for (let a = 0; a < B; a++) {
          const gi = bl.i * B + a;
          const gj = bl.j * B + b;
          const gk = bl.k * B + c;
          const id = gk * sz + gj * sy + gi;
          if (vid[id] < 0) continue;
          const s0 = val[id] < 0;
          if (gj > 0 && gk > 0 && s0 !== val[id + 1] < 0)
            quad(vid[id], vid[id - sy], vid[id - sy - sz], vid[id - sz], !s0);
          if (gi > 0 && gk > 0 && s0 !== val[id + sy] < 0)
            quad(vid[id], vid[id - 1], vid[id - 1 - sz], vid[id - sz], s0);
          if (gi > 0 && gj > 0 && s0 !== val[id + sz] < 0)
            quad(vid[id], vid[id - 1], vid[id - 1 - sy], vid[id - sy], !s0);
        }

  return { pos, nor, idx };
}

/** Mirror a mesh across x = 0 (flips winding). */
export function mirrorMesh(m: RawMesh): RawMesh {
  const pos = m.pos.slice();
  const nor = m.nor.slice();
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = -pos[i];
    nor[i] = -nor[i];
  }
  const idx = m.idx.slice();
  for (let i = 0; i < idx.length; i += 3) {
    const t = idx[i + 1];
    idx[i + 1] = idx[i + 2];
    idx[i + 2] = t;
  }
  return { pos, nor, idx };
}

/** Drop triangles for which every vertex satisfies `hidden`, then compact. */
export function cullTriangles(m: RawMesh, hidden: Sdf, keepHidden = false): RawMesh {
  const n = m.pos.length / 3;
  const h = new Uint8Array(n);
  for (let i = 0; i < n; i++) h[i] = hidden(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]) < 0 ? 1 : 0;
  const remap = new Int32Array(n).fill(-1);
  const out: RawMesh = { pos: [], nor: [], idx: [] };
  for (let i = 0; i < m.idx.length; i += 3) {
    const t = [m.idx[i], m.idx[i + 1], m.idx[i + 2]];
    if ((h[t[0]] === 1 && h[t[1]] === 1 && h[t[2]] === 1) !== keepHidden) continue;
    for (const v of t) {
      if (remap[v] < 0) {
        remap[v] = out.pos.length / 3;
        out.pos.push(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]);
        out.nor.push(m.nor[v * 3], m.nor[v * 3 + 1], m.nor[v * 3 + 2]);
      }
      out.idx.push(remap[v]);
    }
  }
  return out;
}
