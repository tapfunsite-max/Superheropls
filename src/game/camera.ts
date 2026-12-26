import * as THREE from "three";
import { B } from "../engine/rig";
import type { Body } from "./pose";
import type { World } from "./world";

export type CamMode = "title" | "fight";
export type CamView = "chase" | "shoulder" | "first";
export const CAM_VIEWS: { id: CamView; label: string }[] = [
  { id: "chase", label: "Chase" },
  { id: "shoulder", label: "Shoulder" },
  { id: "first", label: "First person" },
];

const Y = new THREE.Vector3(0, 1, 0);
const smooth = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const ss = THREE.MathUtils.smoothstep;

/**
 * The fight camera. Three rigs: an over-the-shoulder-aware chase camera that frames
 * the hero together with whoever he is fighting, a shoulder rig, and a first-person rig.
 */
export class CombatCamera {
  readonly cam = new THREE.PerspectiveCamera(46, 1.7, 0.1, 600);
  yaw = 0;
  view: CamView = "chase";
  /** extra field of view, decays on its own */
  kick = 0;
  private pitch = 0.42;
  private dist = 4.6;
  private focus = new THREE.Vector3(0, 1.1, 0);
  private look = new THREE.Vector3(0, 1.1, 0);
  private manual = 0;
  private fov = 46;
  private trauma = 0;
  private blend = 1;
  private fromPos = new THREE.Vector3();
  private fromLook = new THREE.Vector3();
  private aimX = 0;
  private aimY = 0;

  shake(amount: number) {
    this.trauma = Math.min(1.3, this.trauma + amount);
  }

  /** small look offset for the close rigs */
  aim(dx: number, dy: number, dt: number) {
    const k = 1 - Math.exp(-dt * 9);
    this.aimX = THREE.MathUtils.clamp(this.aimX + dx * 0.0032, -0.9, 0.9) * (1 - k * 0.25);
    this.aimY = THREE.MathUtils.clamp(this.aimY + dy * 0.0026, -0.55, 0.7) * (1 - k * 0.25);
  }

  reset() {
    this.yaw = 0.5;
    this.pitch = 0.42;
    this.manual = 0;
    this.trauma = 0;
    this.aimX = this.aimY = 0;
  }

  cut() {
    this.blend = 0;
    this.fromPos.copy(this.cam.position);
    this.fromLook.copy(this.look);
  }

  /** world-space direction for a screen-space stick */
  toWorld(x: number, y: number) {
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    return { mx: c * x - s * y, mz: -s * x - c * y };
  }

  update(mode: CamMode, w: World, dt: number, now: number, dragX: number, dragY: number, shakeScale: number, body?: Body) {
    const h = w.hero;
    const c = this.cam;
    const aspect = c.aspect;
    const narrow = THREE.MathUtils.clamp(1.6 / aspect, 1, 1.75);
    const pos = new THREE.Vector3();
    const look = new THREE.Vector3();
    let fov = 46;
    let roll = 0;
    void 0;    const first = this.view === "first";
    const shoulder = this.view === "shoulder";
    const close = (first || shoulder) && !!body;

    if (mode === "title") {
      const a = Math.sin(now * 0.13) * 0.55 + 0.12;
      const d = 3.5 * narrow;
      pos.set(h.pos.x + Math.sin(a) * d, 1.3 + Math.sin(now * 0.21) * 0.12, h.pos.z + Math.cos(a) * d);
      const side = aspect > 1.2 ? -0.95 * THREE.MathUtils.clamp(2.15 / aspect, 1, 1.35) : 0;
      look.set(h.pos.x + Math.cos(a) * side, aspect > 1.2 ? 1.22 : 1.05, h.pos.z - Math.sin(a) * side);
      fov = 40;
    } else if (h.state === "transform") {
      // Fiery Rage transformation mini-cutscene: low-angle orbit dolly-in -> snap -> explosive sky-pillar pull-back
      const t = h.t;
      const front = h.yaw;
      const at = (ang: number, d: number, y: number) => pos.set(h.pos.x + Math.sin(front + ang) * d * narrow, y, h.pos.z + Math.cos(front + ang) * d * narrow);
      if (t < 1.2) {
        const u = ss(t, 0, 1.2);
        at(-0.55 + u * 1.25, 3.4 - u * 1.35, 0.62 + u * 0.42);
        look.set(h.pos.x, 0.95 + u * 0.35, h.pos.z);
        fov = 40 - u * 8;
        roll = -3.5 + u * 7;
      } else {
        const u = ss(t, 1.22, 2.05);
        at(0.7 - u * 0.45, 2.1 + u * 4.8, 0.72 + u * 1.4);
        look.set(h.pos.x, 1.25 + u * 1.15, h.pos.z);
        fov = 36 + u * 18;
        roll = 4 * (1 - u);
      }
    } else if (h.state === "super") {
      const t = h.t;
      const front = h.yaw;
      const at = (ang: number, d: number, y: number) => pos.set(h.pos.x + Math.sin(front + ang) * d * narrow, y, h.pos.z + Math.cos(front + ang) * d * narrow);
      if (t < 1.15) {
        const u = t / 1.15;
        at(0.7 - u * 0.9, 4.4 - u * 1.6, 0.9 + u * 0.25);
        look.set(h.pos.x, 1.15, h.pos.z);
        fov = 40;
      } else if (t < 1.95) {
        const u = (t - 1.15) / 0.8;
        at(-0.9 + u * 0.5, 4.2, 0.45);
        look.set(h.pos.x, 1.2 + ss(u, 0, 0.7) * 2.3, h.pos.z);
        fov = 52;
      } else {
        const u = ss(t, 2.0, 3.3);
        at(-0.4 + u * 0.3, 6 + u * 5, 1.5 + u * 4.2);
        look.set(h.pos.x, 0.9 - u * 0.5, h.pos.z);
        fov = 50;
      }
    } else if (h.cine > 0 && !first) {
      // Anime slow-mo heavy impact: dramatic low side-angle zoom on the blow landing
      const p = h.cineAt;
      const a = h.cineAngle + Math.sin(now * 1.4) * 0.14;
      const d = 3.2 * narrow;
      pos.set(p.x + Math.cos(a) * d, 0.82 + Math.sin(now * 2.2) * 0.08, p.z + Math.sin(a) * d);
      look.set(p.x, p.y + 0.65, p.z);
      fov = 34;
      roll = 4.5 * Math.sin(now * 2.5);
    } else if (h.state === "move" && h.move?.id === "rSusanoo" && !first) {
      // Frame the towering 5.2m Crimson Susanoo and its 6.5m flame katana cleave!
      const front = h.yaw;
      const u = ss(h.player.t, 0, 1.15);
      const ang = 0.85 - u * 0.55;
      const d = (6.6 + u * 2.2) * narrow;
      pos.set(h.pos.x + Math.sin(front + ang) * d, 1.45 + u * 1.2, h.pos.z + Math.cos(front + ang) * d);
      look.set(h.pos.x + Math.sin(front) * 1.6, 2.5 - u * 0.4, h.pos.z + Math.cos(front) * 1.6);
      fov = 52;
      roll = -3 * (1 - u);
    } else if (h.state === "move" && (h.move?.id === "rBeamCharge" || h.move?.id === "rBeam" || h.move?.id === "rBeamInstant") && !first) {
      // 3/4 side-hero framing so you see BOTH the hip-cupped charge orb AND the full 28m Solar Kamehameha beam!
      const front = h.yaw;
      const charging = h.move.id === "rBeamCharge" || (h.move.id === "rBeamInstant" && h.player.t < 0.62);
      const ang = charging ? Math.PI + 0.95 : Math.PI + 0.85;
      const d = (charging ? 3.2 : 5.6) * narrow;
      pos.set(h.pos.x + Math.sin(front + ang) * d, charging ? 1.2 : 1.9, h.pos.z + Math.cos(front + ang) * d);
      look.set(h.pos.x + Math.sin(front) * (charging ? 0.6 : 6.5), 1.12, h.pos.z + Math.cos(front) * (charging ? 0.6 : 6.5));
      fov = charging ? 42 : 54;
      roll = charging ? -2 : 2.5;
    } else if (close) {
      const hb = body!.pos[B.head];
      const yaw = h.yaw;
      const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const side = new THREE.Vector3(fwd.z, 0, -fwd.x);
      const lean = new THREE.Vector3().subVectors(fwd, Y.clone().multiplyScalar(fwd.y)).normalize();
      if (first) {
        pos.copy(hb).addScaledVector(fwd, 0.12).addScaledVector(side, -0.06);
        // a head hit from behind nudges the view
        look.copy(pos).addScaledVector(fwd, 6).addScaledVector(side, this.aimX * 2.4).addScaledVector(Y, this.aimY * 2.4 + h.nod);
        fov = 64;
        roll = -h.roll * 0.5;
      } else {
        pos.copy(hb).addScaledVector(fwd, -1.1).addScaledVector(side, -0.6).addScaledVector(Y, 0.14);
        look.copy(hb).addScaledVector(fwd, 7).addScaledVector(side, 0.42 + this.aimX).addScaledVector(Y, -0.34 + this.aimY);
        fov = 52;
        // keep the target on screen
        const t = h.target;
        if (t && t.alive) {
          const d = new THREE.Vector3(t.pos.x - pos.x, 0, t.pos.z - pos.z);
          const rel = wrap(Math.atan2(d.x, d.z) - Math.atan2(fwd.x, fwd.z));
          if (Math.abs(rel) > 0.5) this.yaw += THREE.MathUtils.clamp(rel, -1, 1) * dt * 1.6;
        }
      }
      this.pitch = 0;
      void lean;
    } else {
      this.manual -= dt;
      if (dragX || dragY) {
        this.yaw -= dragX * 0.0068;
        this.pitch = THREE.MathUtils.clamp(this.pitch + dragY * 0.004, 0.1, 0.85);
        this.manual = 2.5;
      }
      let cx = 0;
      let cz = 0;
      let n = 0;
      let far = 0;
      for (const f of w.foes) {
        if (!f.alive) continue;
        const d = Math.hypot(f.pos.x - h.pos.x, f.pos.z - h.pos.z);
        const k = 1 / (1 + d * d * 0.1) + (f === h.target ? 1.1 : 0) + (f.kind === "boss" ? 1.4 : 0);
        cx += (f.pos.x - h.pos.x) * k;
        cz += (f.pos.z - h.pos.z) * k;
        n += k;
        if (d < 9) far = Math.max(far, d);
      }
      if (n > 0) {
        cx /= n;
        cz /= n;
      }
      // frame around whoever is being fought, falling back to the crowd
      const t = h.target;
      const locked = !!t && t.alive && Math.hypot(t.pos.x - h.pos.x, t.pos.z - h.pos.z) < 5.5 && (h.state === "move" || h.chainT > 0);
      const ax = locked ? t!.pos.x - h.pos.x : cx;
      const az = locked ? t!.pos.z - h.pos.z : cz;
      if (this.manual <= 0 && Math.hypot(ax, az) > 0.5) {
        // Sit between 35° and 95° off the line of attack so neither body hides the other
        const behind = Math.atan2(-ax, -az);
        const off = wrap(this.yaw - behind);
        const side = off >= 0 ? 1 : -1;
        const want = THREE.MathUtils.clamp(Math.abs(off), 0.7, 1.55);
        const err = wrap(behind + side * want - this.yaw);
        if (Math.abs(err) > 0.08) this.yaw += THREE.MathUtils.clamp(err, -1, 1) * dt * (locked ? 1.7 : 0.9);
      }
      const lim = Math.min(1, 3.2 / Math.max(Math.hypot(ax, az), 0.001)) * 0.4;
      const k = smooth(7, dt);
      this.focus.x += (h.pos.x + ax * lim - this.focus.x) * k;
      this.focus.z += (h.pos.z + az * lim - this.focus.z) * k;
      this.focus.y += (1.05 + h.pos.y * 0.6 - this.focus.y) * smooth(6, dt);
      const boss = w.foes.some((f) => f.alive && f.kind === "boss");
      const want = (4.9 + Math.min(far, 8) * 0.2 + (boss ? 1.4 : 0)) * (1 + (narrow - 1) * 0.75);
      this.dist += (want - this.dist) * smooth(2.5, dt);
      const cp = Math.cos(this.pitch);
      pos.set(this.focus.x + Math.sin(this.yaw) * cp * this.dist, this.focus.y + Math.sin(this.pitch) * this.dist, this.focus.z + Math.cos(this.yaw) * cp * this.dist);
      look.copy(this.focus);
      look.y += 0.12;
      fov = 45 + (h.overdrive > 0 ? 3 : 0);
      if (h.state === "dead") {
        pos.lerp(new THREE.Vector3(h.pos.x + Math.sin(this.yaw) * 3.4, 2.6, h.pos.z + Math.cos(this.yaw) * 3.4), ss(h.t, 0, 2));
        look.set(h.pos.x, 0.6, h.pos.z);
      }
    }

    const r = Math.hypot(pos.x, pos.z);
    const lim = 33;
    if (r > lim) {
      pos.x *= lim / r;
      pos.z *= lim / r;
    }
    if (!close) pos.y = Math.max(0.3, pos.y);

    this.blend = Math.min(1, this.blend + dt / 0.4);
    if (this.blend < 1) {
      const u = ss(this.blend, 0, 1);
      pos.lerpVectors(this.fromPos, pos, u);
      look.lerpVectors(this.fromLook, look, u);
    }
    this.look.copy(look);
    c.position.copy(pos);
    c.up.set(0, 1, 0);
    c.lookAt(look);
    this.kick *= Math.exp(-dt * 6);
    this.fov += (fov - this.fov) * smooth(6, dt);
    c.fov = this.fov + this.kick;
    this.trauma = Math.max(0, this.trauma - dt * 2.2);
    const s = this.trauma * this.trauma * shakeScale;
    if (s > 0 || roll) {
      c.position.x += Math.sin(now * 71) * s * 0.13;
      c.position.y += Math.sin(now * 89 + 2) * s * 0.11;
      c.rotateZ(Math.sin(now * 63) * s * 0.035 + (roll * Math.PI) / 180);
    }
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    // the chase rig keeps its own heading; the close rigs follow the hero's
    if (!close && mode === "fight" && this.manual <= 0) c.up.set(0, 1, 0);
    if (this.view !== "chase") this.manual = Math.max(this.manual, 0);
    void Y;
  }
}
