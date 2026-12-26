import * as THREE from "three";
import { B, BONES } from "./rig";

const COLS = 9;
const ROWS = 26;
const STEP = 1 / 110;

/** World-space skeleton state: satisfied by the game's `Body`. */
export interface Animator { pos: THREE.Vector3[]; rot: THREE.Quaternion[]; rootRot: THREE.Quaternion }

interface Capsule { a: number; b: number; r: number }
const CAPS: Capsule[] = [
  { a: B.spine2, b: B.chest, r: 0.158 }, { a: B.hips, b: B.spine1, r: 0.15 }, { a: B.head, b: B.head, r: 0.125 },
  { a: B.thighL, b: B.shinL, r: 0.092 }, { a: B.thighR, b: B.shinR, r: 0.092 }, { a: B.shinL, b: B.footL, r: 0.068 }, { a: B.shinR, b: B.footR, r: 0.068 },
  { a: B.armL, b: B.foreL, r: 0.078 }, { a: B.armR, b: B.foreR, r: 0.07 }, { a: B.foreL, b: B.handL, r: 0.066 }, { a: B.foreR, b: B.handR, r: 0.066 },
];

/** One tail of the swallowtail scarf: Verlet cloth pinned to the back of the collar. */
class Tail {
  readonly n = COLS * ROWS;
  p = new Float32Array(this.n * 3);
  q = new Float32Array(this.n * 3);
  links: [number, number, number][] = [];
  pins: THREE.Vector3[] = [];
  geo = new THREE.BufferGeometry();
  side: number;

  constructor(side: number, len: number) {
    this.side = side;
    const uv = new Float32Array(this.n * 2);
    const w = (v: number) => 0.235 * (1 - 0.34 * v) + 0.05 * Math.sin(v * 3.1);
    const rest: THREE.Vector3[] = [];
    for (let j = 0; j < ROWS; j++)
      for (let i = 0; i < COLS; i++) {
        const v = j / (ROWS - 1);
        const u = i / (COLS - 1);
        const fork = v > 0.86 ? ((v - 0.86) / 0.14) * 0.1 * (side > 0 ? u : 1 - u) : 0;
        rest.push(new THREE.Vector3((u - 0.5) * w(v), -v * len - fork * len, 0));
        uv[(j * COLS + i) * 2] = u;
        uv[(j * COLS + i) * 2 + 1] = v;
      }
    const id = (i: number, j: number) => j * COLS + i;
    const link = (a: number, b: number) => this.links.push([a, b, rest[a].distanceTo(rest[b])]);
    for (let j = 0; j < ROWS; j++)
      for (let i = 0; i < COLS; i++) {
        if (i + 1 < COLS) link(id(i, j), id(i + 1, j));
        if (j + 1 < ROWS) link(id(i, j), id(i, j + 1));
        if (i + 1 < COLS && j + 1 < ROWS) {
          link(id(i, j), id(i + 1, j + 1));
          link(id(i + 1, j), id(i, j + 1));
        }
        if (i + 2 < COLS) this.links.push([id(i, j), id(i + 2, j), rest[id(i, j)].distanceTo(rest[id(i + 2, j)]) * (0.8 + (0.16 * j) / ROWS)]);
        if (j + 2 < ROWS) link(id(i, j), id(i, j + 2));
      }
    for (let i = 0; i < COLS; i++) {
      const u = i / (COLS - 1) - 0.5;
      const a = side * 0.56 + u * 0.98;
      const r = 0.12 + (i % 2 ? 0.017 : -0.004); // alternate depth gathers the cloth into pleats
      this.pins.push(new THREE.Vector3(Math.sin(a) * r, 1.584 - Math.abs(u) * 0.012, -Math.cos(a) * r - 0.018));
    }
    const idx: number[] = [];
    for (let j = 0; j + 1 < ROWS; j++)
      for (let i = 0; i + 1 < COLS; i++) idx.push(id(i, j), id(i, j + 1), id(i + 1, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1));
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(this.n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    this.geo.setIndex(idx);
  }
}

export class Scarf {
  readonly group = new THREE.Group();
  private tails = [new Tail(1, 1.12), new Tail(-1, 1.26)];
  private acc = 0;
  private last = new THREE.Vector3(1e9, 0, 0);
  private t = 0;
  private caps: { a: THREE.Vector3; b: THREE.Vector3; r: number }[] = CAPS.map((c) => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), r: c.r }));
  /** updraft while the seams are charging */
  lift = 0;
  gust = new THREE.Vector3();
  private back = new THREE.Vector3();
  private origin = new THREE.Vector3();
  glow = { value: 0.2 };

  constructor() {
    const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.72, side: THREE.DoubleSide, sheen: 0.7, sheenRoughness: 0.5, sheenColor: new THREE.Color(0.55, 0.1, 0.09) });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uGlow = this.glow;
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vC;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvC = uv;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vC; uniform float uGlow; float cGold;")
        .replace("#include <color_fragment>", /* glsl */ `#include <color_fragment>
{ float e = min(vC.x,1.-vC.x); float px = fwidth(vC.x);
  cGold = smoothstep(.075+px,.075,abs(e-.115)+.045) + smoothstep(.0045,.003,abs(vC.y-.93+.0*vC.x)-.006);
  cGold = clamp(cGold,0.,1.);
  float wv = sin(vC.x*620.)*sin(vC.y*2600.)*.12*smoothstep(.004,.001,px);
  vec3 c = mix(vec3(.17,.0105,.018), vec3(.085,.004,.012), vC.y)*(1.+wv);
  if(!gl_FrontFacing) c = vec3(.055,.006,.014)*(1.+wv);
  diffuseColor.rgb = mix(c, vec3(1.,.69,.28), cGold); }`)
        .replace("#include <metalnessmap_fragment>", "float metalnessFactor = cGold;")
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(.74,.32,cGold);")
        .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance = vec3(1.,.55,.14)*cGold*uGlow;");
    };
    for (const t of this.tails) {
      const m = new THREE.Mesh(t.geo, mat);
      m.frustumCulled = false;
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
    }
  }

  private pin(a: Animator, p: THREE.Vector3, out: THREE.Vector3) {
    const b = BONES[B.chest].bind;
    return out.set(p.x - b[0], p.y - b[1], p.z - b[2]).applyQuaternion(a.rot[B.chest]).add(a.pos[B.chest]);
  }

  reset(a: Animator) {
    const v = new THREE.Vector3();
    const back = new THREE.Vector3(0, 0, -1).applyQuaternion(a.rootRot);
    for (const t of this.tails)
      for (let j = 0; j < ROWS; j++)
        for (let i = 0; i < COLS; i++) {
          this.pin(a, t.pins[i], v);
          v.y -= j * 0.05;
          v.addScaledVector(back, 0.05 + j * 0.012);
          const k = (j * COLS + i) * 3;
          t.p[k] = t.q[k] = v.x;
          t.p[k + 1] = t.q[k + 1] = v.y;
          t.p[k + 2] = t.q[k + 2] = v.z;
        }
    this.acc = 0;
  }

  /** `dt` is story time, so the cloth hangs in the air during slow motion. */
  step(a: Animator, dt: number) {
    // A teleport (new round) must not whip the cloth across the arena.
    if (this.last.distanceToSquared(a.pos[B.chest]) > 2.2) this.reset(a);
    this.last.copy(a.pos[B.chest]);
    this.acc = Math.min(this.acc + dt, STEP * 14);
    const n = Math.floor(this.acc / STEP);
    this.acc -= n * STEP;
    CAPS.forEach((c, i) => {
      this.caps[i].a.copy(a.pos[c.a]);
      this.caps[i].b.copy(a.pos[c.b]);
      if (c.a === B.head) {
        this.caps[i].b.set(0, 0.12, 0).applyQuaternion(a.rot[B.head]).add(a.pos[B.head]);
        this.caps[i].a.copy(this.caps[i].b);
      }
    });
    this.back.set(0, 0, -1).applyQuaternion(a.rot[B.chest]);
    const chest = a.pos[B.chest];
    this.origin = chest;
    const target = this.tails.map((t) => t.pins.map((p) => this.pin(a, p, new THREE.Vector3())));
    const start = this.tails.map((t) => t.pins.map((_, i) => new THREE.Vector3(t.p[i * 3], t.p[i * 3 + 1], t.p[i * 3 + 2])));
    for (let s = 0; s < n; s++) {
      this.t += STEP;
      this.tails.forEach((t, ti) => this.sub(t, start[ti], target[ti], (s + 1) / n));
    }
    if (n > 0 || dt === 0) for (const t of this.tails) this.finish(t);
  }

  private sub(t: Tail, s: THREE.Vector3[], e: THREE.Vector3[], u: number) {
    const { p, q } = t;
    const h2 = STEP * STEP;
    const time = this.t;
    for (let i = COLS; i < t.n; i++) {
      const k = i * 3;
      const v = Math.floor(i / COLS) / ROWS;
      const f = Math.sin(time * 5.1 + v * 7 + t.side * 1.4) * 0.8 + Math.sin(time * 8.7 - v * 12 + (i % COLS) * 0.6) * 0.45;
      const wx = 1.5 + f * 2.6 + this.gust.x;
      const wy = -8.8 + this.lift * 24 * (0.6 + 0.5 * v) + f * (1.4 + this.lift * 6) + this.gust.y;
      const wz = -1.5 + f * 2.2 + this.gust.z;
      const damp = 0.966;
      // Anything that swings round to the front is drawn back behind the shoulders.
      const front = -((p[k] - this.origin.x) * this.back.x + (p[k + 1] - this.origin.y) * this.back.y + (p[k + 2] - this.origin.z) * this.back.z);
      const pull = 3.2 + Math.max(0, Math.min(front + 0.12, 0.5)) * 46;
      let vx = (p[k] - q[k]) * damp;
      let vy = (p[k + 1] - q[k + 1]) * damp;
      let vz = (p[k + 2] - q[k + 2]) * damp;
      // Bleed off motion that would carry the cloth forward over the shoulder.
      const fwd = -(vx * this.back.x + vy * this.back.y + vz * this.back.z);
      if (fwd > 0 && front > -0.34) {
        const g = fwd * 0.55 * Math.min(1, (front + 0.34) / 0.3);
        vx += this.back.x * g;
        vy += this.back.y * g;
        vz += this.back.z * g;
      }
      const nx = p[k] + vx + (wx + this.back.x * pull) * h2;
      const ny = p[k + 1] + vy + (wy + this.back.y * pull * 0.5) * h2;
      const nz = p[k + 2] + vz + (wz + this.back.z * pull) * h2;
      q[k] = p[k];
      q[k + 1] = p[k + 1];
      q[k + 2] = p[k + 2];
      p[k] = nx;
      p[k + 1] = ny;
      p[k + 2] = nz;
    }
    for (let i = 0; i < COLS; i++) {
      const k = i * 3;
      q[k] = p[k];
      q[k + 1] = p[k + 1];
      q[k + 2] = p[k + 2];
      p[k] = s[i].x + (e[i].x - s[i].x) * u;
      p[k + 1] = s[i].y + (e[i].y - s[i].y) * u;
      p[k + 2] = s[i].z + (e[i].z - s[i].z) * u;
    }
    for (let it = 0; it < 5; it++) {
      for (const [a, b, L] of t.links) {
        const i = a * 3;
        const j = b * 3;
        const dx = p[j] - p[i];
        const dy = p[j + 1] - p[i + 1];
        const dz = p[j + 2] - p[i + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        const wa = a < COLS ? 0 : 1;
        const wb = b < COLS ? 0 : 1;
        if (wa + wb === 0) continue;
        const g = (d - L) / d / (wa + wb);
        p[i] += dx * g * wa;
        p[i + 1] += dy * g * wa;
        p[i + 2] += dz * g * wa;
        p[j] -= dx * g * wb;
        p[j + 1] -= dy * g * wb;
        p[j + 2] -= dz * g * wb;
      }
      if (it % 3 !== 2) continue;
      for (let i = COLS * 2; i < t.n; i++) {
        const k = i * 3;
        if (i < COLS * 11) {
          // The upper cloth stays behind the shoulder plane; moving p and q together adds no energy.
          const ahead = -((p[k] - this.origin.x) * this.back.x + (p[k + 1] - this.origin.y) * this.back.y + (p[k + 2] - this.origin.z) * this.back.z) + 0.03;
          if (ahead > 0) {
            const g = ahead * 0.2;
            p[k] += this.back.x * g;
            p[k + 1] += this.back.y * g;
            p[k + 2] += this.back.z * g;
            q[k] += this.back.x * g;
            q[k + 1] += this.back.y * g;
            q[k + 2] += this.back.z * g;
          }
        }
        for (const c of this.caps) {
          const ax = c.b.x - c.a.x;
          const ay = c.b.y - c.a.y;
          const az = c.b.z - c.a.z;
          const l2 = ax * ax + ay * ay + az * az;
          const m = l2 > 1e-8 ? Math.min(1, Math.max(0, ((p[k] - c.a.x) * ax + (p[k + 1] - c.a.y) * ay + (p[k + 2] - c.a.z) * az) / l2)) : 0;
          const dx = p[k] - c.a.x - ax * m;
          const dy = p[k + 1] - c.a.y - ay * m;
          const dz = p[k + 2] - c.a.z - az * m;
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d < c.r && d > 1e-6) {
            const g = (c.r - d) / d;
            p[k] += dx * g;
            p[k + 1] += dy * g;
            p[k + 2] += dz * g;
          }
        }
        if (p[k + 1] < 0.015) {
          p[k + 1] = 0.015;
          q[k] = p[k];
          q[k + 2] = p[k + 2];
        }
      }
    }
  }

  private finish(t: Tail) {
    t.geo.attributes.position.needsUpdate = true;
    t.geo.computeVertexNormals();
    t.geo.attributes.normal.needsUpdate = true;
  }
}

