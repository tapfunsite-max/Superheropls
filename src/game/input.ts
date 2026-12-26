import type { Button } from "./moves";

/** Keyboard, gamepad and touch, merged into one stick and a handful of buttons. */

const KEYS: Record<string, Button> = {
  KeyJ: "light", KeyK: "heavy", Space: "jump", ShiftLeft: "dash", ShiftRight: "dash", KeyL: "dash",
  KeyU: "guard", KeyE: "skill", KeyI: "skill", KeyQ: "super", KeyO: "super",
};
// standard mapping: A jump, B dash, X light, Y heavy, LB guard, RB skill, RT super
const PAD: [number, Button][] = [[0, "jump"], [1, "dash"], [2, "light"], [3, "heavy"], [4, "guard"], [5, "skill"], [7, "super"]];

export class Input {
  /** screen space: x right, y up */
  readonly stick = { x: 0, y: 0 };
  private touchStick = { x: 0, y: 0 };
  private keys = new Set<string>();
  private held = new Set<Button>();
  private taps: Button[] = [];
  private padPrev: boolean[] = [];
  private padHeld = new Set<Button>();
  camX = 0;
  camY = 0;
  onPause: () => void = () => {};
  onPower: () => void = () => {};
  onCam: () => void = () => {};
  enabled = false;

  attach() {
    window.addEventListener("keydown", this.down);
    window.addEventListener("keyup", this.up);
    window.addEventListener("blur", this.clear);
  }
  detach() {
    window.removeEventListener("keydown", this.down);
    window.removeEventListener("keyup", this.up);
    window.removeEventListener("blur", this.clear);
  }

  private down = (e: KeyboardEvent) => {
    if (e.code === "Escape" || e.code === "KeyP") {
      this.onPause();
      return;
    }
    if (e.code === "Tab") {
      e.preventDefault();
      this.onPower();
      return;
    }
    if (e.code === "KeyC") {
      this.onCam();
      return;
    }
    if (!this.enabled || e.metaKey || e.ctrlKey) return;
    const b = KEYS[e.code];
    if (b || e.code.startsWith("Arrow") || e.code.startsWith("Key")) e.preventDefault();
    if (e.repeat) return;
    this.keys.add(e.code);
    if (b) this.press(b);
  };
  private up = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    const b = KEYS[e.code];
    if (b) this.release(b);
  };
  clear = () => {
    this.keys.clear();
    this.held.clear();
    this.taps.length = 0;
    this.touchStick.x = this.touchStick.y = 0;
    this.camX = this.camY = 0;
  };

  press(b: Button) {
    this.taps.push(b);
    this.held.add(b);
  }
  release(b: Button) {
    this.held.delete(b);
  }
  setStick(x: number, y: number) {
    this.touchStick.x = x;
    this.touchStick.y = y;
  }
  isHeld(b: Button) {
    return this.held.has(b) || this.padHeld.has(b);
  }

  /** Call once per frame; returns the buttons newly pressed. */
  poll(dt: number): Button[] {
    let x = this.touchStick.x;
    let y = this.touchStick.y;
    const k = (c: string) => (this.keys.has(c) ? 1 : 0);
    x += k("KeyD") + k("ArrowRight") - k("KeyA") - k("ArrowLeft");
    y += k("KeyW") + k("ArrowUp") - k("KeyS") - k("ArrowDown");
    const pad = navigator.getGamepads?.().find((p) => p && p.mapping === "standard");
    this.padHeld.clear();
    if (pad) {
      const dz = (v: number) => (Math.abs(v) < 0.18 ? 0 : v);
      x += dz(pad.axes[0]);
      y -= dz(pad.axes[1]);
      this.camX -= dz(pad.axes[2]) * dt * 420;
      for (const [i, b] of PAD) {
        const on = !!pad.buttons[i]?.pressed;
        if (on) this.padHeld.add(b);
        if (on && !this.padPrev[i] && this.enabled) this.taps.push(b);
        this.padPrev[i] = on;
      }
      for (const [i, fn] of [[9, () => this.onPause()], [6, () => this.onPower()], [8, () => this.onCam()]] as [number, () => void][]) {
        const on = !!pad.buttons[i]?.pressed;
        if (on && !this.padPrev[i]) fn();
        this.padPrev[i] = on;
      }
    }
    const l = Math.hypot(x, y);
    this.stick.x = l > 1 ? x / l : x;
    this.stick.y = l > 1 ? y / l : y;
    const t = this.taps;
    this.taps = [];
    return t;
  }
}
