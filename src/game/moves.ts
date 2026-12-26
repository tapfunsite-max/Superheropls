import type { HeroClips } from "./clips";

export type Limb = "lh" | "rh" | "lf" | "rf";
export type Button = "light" | "heavy" | "jump" | "dash" | "skill" | "super" | "guard";
/** how a struck Hollow moves */
export type React = "slide" | "spin" | "spike" | "skid" | "pop" | "grab";

export interface HitDef {
  t: number;
  range: number;
  /** half angle of the frontal cone, degrees */
  arc: number;
  dmg: number;
  /** horizontal knockback speed */
  kb: number;
  /** vertical launch speed */
  lift: number;
  /** 0..2.5, drives hit-stop, shake, sparks and sound */
  power: number;
  limb: Limb;
  down?: boolean;
  react?: React;
  /** sets the target alight */
  burn?: number;
}

export interface MoveDef {
  id: string;
  name: string;
  clip: keyof HeroClips;
  speed?: number;
  /** clip time after which the next input takes over */
  cancel: number;
  hits: HitDef[];
  light?: string;
  heavy?: string;
  /** branches taken when the next press comes after a deliberate pause */
  lightP?: string;
  heavyP?: string;
  reach?: number;
  air?: boolean;
  armor?: boolean;
  trails?: [Limb, number, number][];
  ghost?: boolean;
  /** extra forward speed during the first 0.3 s (negative: backwards) */
  glide?: number;
  /** may pass through bodies */
  through?: boolean;
  /** fires a projectile at this clip time: the golden crescent, or a bolt of fire */
  fire?: number;
  /** what the fire looks like when this move is in rage form */
  flame?: "bolt" | "wave" | "pillar" | "ring" | "rain" | "beam" | "avatar";
  /** a grabbed body is thrown at this clip time */
  release?: number;
  /** only hits bodies on the ground */
  otg?: boolean;
}

const hit = (t: number, limb: Limb, o: Partial<HitDef> = {}): HitDef => ({ t, limb, range: 1.75, arc: 65, dmg: 9, kb: 2.2, lift: 0, power: 0.55, ...o });

const list: MoveDef[] = [
  /* ---------- the original kit ---------- */
  { id: "jab", name: "Lead Jab", clip: "jab", speed: 1.12, cancel: 0.15, reach: 1.0, hits: [hit(0.095, "lh", { dmg: 8 })], light: "cross", heavy: "upper", trails: [["lh", 0.04, 0.13]] },
  { id: "cross", name: "Cross", clip: "cross", speed: 1.12, cancel: 0.18, reach: 1.05, hits: [hit(0.11, "rh", { dmg: 10, power: 0.65, react: "skid" })], light: "hook", heavy: "back", lightP: "frontKick", trails: [["rh", 0.04, 0.15]] },
  { id: "hook", name: "Hook", clip: "hook", speed: 1.1, cancel: 0.2, reach: 0.95, hits: [hit(0.125, "lh", { dmg: 11, arc: 90, power: 0.75, react: "spin" })], light: "rip", heavy: "palms", lightP: "switchJab", trails: [["lh", 0.05, 0.21]] },
  { id: "rip", name: "Body Rip", clip: "rip", speed: 1.1, cancel: 0.22, reach: 0.95, hits: [hit(0.14, "rh", { dmg: 12, power: 0.8 })], light: "backfist", heavy: "flip", trails: [["rh", 0.07, 0.18]] },
  { id: "backfist", name: "Spinning Backfist", clip: "backfist", speed: 1.1, cancel: 0.44, reach: 1.1, hits: [hit(0.23, "rh", { dmg: 22, kb: 11, range: 2.2, arc: 120, power: 1.3, down: true, react: "slide" })], heavy: "dragonFinale", trails: [["rh", 0.09, 0.32]] },
  { id: "axe", name: "Axe Heel", clip: "axe", speed: 1.1, cancel: 0.46, reach: 1.15, hits: [hit(0.335, "rf", { dmg: 24, kb: 2, range: 2.1, power: 1.25, down: true, react: "spike" })], light: "jab", heavy: "elbow", trails: [["rf", 0.2, 0.38]] },
  { id: "elbow", name: "Elbow", clip: "elbow", speed: 1.1, cancel: 0.26, reach: 0.85, hits: [hit(0.14, "rh", { dmg: 14, power: 0.9, react: "skid", kb: 4 })], light: "cross", heavy: "knee", heavyP: "elbowL", trails: [["rh", 0.06, 0.2]] },
  { id: "knee", name: "Clinch Knee", clip: "knee", speed: 1.1, cancel: 0.3, reach: 0.8, hits: [hit(0.17, "rf", { dmg: 17, kb: 3, lift: 4.5, power: 1.05 })], light: "hook", heavy: "tornado", trails: [["rf", 0.08, 0.2]] },
  { id: "tornado", name: "Tornado Kick", clip: "tornado", speed: 1.12, cancel: 0.72, reach: 1.3, armor: true, ghost: true, hits: [hit(0.38, "rf", { dmg: 34, kb: 13, lift: 4, range: 2.6, arc: 180, power: 1.7, down: true, react: "slide" })], trails: [["rf", 0.2, 0.56]] },
  { id: "upper", name: "Rising Uppercut", clip: "upper", speed: 1.1, cancel: 0.3, reach: 0.95, hits: [hit(0.17, "lh", { dmg: 17, kb: 0.6, lift: 9, power: 1.2 })], light: "air1", heavy: "dragonRise", trails: [["lh", 0.08, 0.3]] },
  { id: "back", name: "Back Kick", clip: "back", speed: 1.1, cancel: 0.48, reach: 1.25, hits: [hit(0.25, "lf", { dmg: 27, kb: 14, range: 2.3, power: 1.45, down: true, react: "slide" })], trails: [["lf", 0.14, 0.3]] },
  { id: "palms", name: "Twin Palms", clip: "palms", speed: 1.05, cancel: 0.44, reach: 1.4, armor: true, hits: [hit(0.2, "rh", { dmg: 28, kb: 13, range: 3.4, arc: 55, power: 1.6, down: true, react: "slide" })], trails: [["lh", 0.1, 0.23], ["rh", 0.1, 0.23]] },
  { id: "flip", name: "Somersault Kick", clip: "flip", speed: 1.1, cancel: 0.62, reach: 1.1, ghost: true, hits: [hit(0.24, "rf", { dmg: 25, kb: 1.5, lift: 10, range: 2.2, arc: 90, power: 1.35, react: "spin" })], light: "air1", trails: [["rf", 0.15, 0.44], ["lf", 0.16, 0.4]] },
  { id: "sweep", name: "Iron Sweep", clip: "sweep", speed: 1.15, cancel: 0.68, reach: 1.2, armor: true, ghost: true, hits: [hit(0.24, "rf", { dmg: 14, kb: 3, lift: 5, range: 2.6, arc: 180, power: 1.0, react: "spin" }), hit(0.44, "rf", { dmg: 14, kb: 5, lift: 4, range: 2.6, arc: 180, power: 1.1, react: "spin" })], light: "jab", heavy: "upper", trails: [["rf", 0.16, 0.58]] },
  { id: "air1", name: "Air Jab", clip: "air1", speed: 1.1, cancel: 0.15, air: true, reach: 0.95, hits: [hit(0.085, "lh", { dmg: 9, kb: 1, lift: 3.4 })], light: "air2", heavy: "airSpin", trails: [["lh", 0.03, 0.12]] },
  { id: "air2", name: "Air Cross", clip: "air2", speed: 1.1, cancel: 0.17, air: true, reach: 0.95, hits: [hit(0.095, "rh", { dmg: 11, kb: 1, lift: 3.4, power: 0.7 })], light: "split", lightP: "airAxe", heavy: "dive", trails: [["rh", 0.03, 0.13]] },
  { id: "split", name: "Split Kick", clip: "split", cancel: 0.46, air: true, ghost: true, reach: 1.0, hits: [hit(0.17, "lf", { dmg: 13, kb: 7, lift: 4, range: 2.3, arc: 180, power: 1.1, react: "spin" }), hit(0.34, "rf", { dmg: 13, kb: 8, lift: 3, range: 2.3, arc: 180, power: 1.1, react: "spin" })], heavy: "dive", trails: [["lf", 0.1, 0.44], ["rf", 0.1, 0.44]] },
  { id: "dive", name: "Meteor Fall", clip: "dive", cancel: 9, air: true, ghost: true, armor: true, hits: [], trails: [["rh", 0.08, 0.9]] },
  { id: "slam", name: "Meteor Fall", clip: "slamLand", cancel: 0.3, armor: true, hits: [hit(0.01, "rh", { dmg: 30, kb: 9, lift: 6.5, range: 3.1, arc: 180, power: 1.8, down: true, react: "slide" })] },
  { id: "dashKnee", name: "Flash Knee", clip: "knee", speed: 1.2, cancel: 0.3, reach: 0.85, ghost: true, hits: [hit(0.17, "rf", { dmg: 19, kb: 4, lift: 6, power: 1.15 })], light: "dashElbow", heavy: "upper", trails: [["rf", 0.06, 0.22]] },
  { id: "flyKick", name: "Comet Kick", clip: "flyKick", speed: 1.08, cancel: 0.5, reach: 1.4, armor: true, ghost: true, hits: [hit(0.2, "rf", { dmg: 20, kb: 10, range: 2, power: 1.25, down: true, react: "slide" }), hit(0.33, "rf", { dmg: 14, kb: 12, range: 2, power: 1.2, down: true, react: "slide" })], trails: [["rf", 0.1, 0.4]] },
  {
    id: "barrage", name: "Eightfold Fist", clip: "barrage", cancel: 1.18, reach: 1.05, armor: true, ghost: true,
    hits: [
      ...Array.from({ length: 8 }, (_, i) => hit(0.19 + i * 0.075, i % 2 === 0 ? "rh" : "lh", { dmg: 7, kb: 0.9, range: 2.3, arc: 75, power: 0.5 })),
      hit(0.94, "rh", { dmg: 34, kb: 14, lift: 5, range: 3.6, arc: 65, power: 1.9, down: true, react: "slide" }),
    ],
    trails: [["lh", 0.14, 0.76], ["rh", 0.14, 0.76], ["lh", 0.84, 0.96], ["rh", 0.84, 0.96]],
  },

  /* ---------- Lotus: kicks after a pause in the jab string ---------- */
  { id: "frontKick", name: "Lotus Front Kick", clip: "frontKick", speed: 1.1, cancel: 0.2, reach: 1.15, hits: [hit(0.15, "lf", { dmg: 12, kb: 5, power: 0.85, react: "skid" })], light: "roundhouse", heavy: "lowSweep", trails: [["lf", 0.07, 0.17]] },
  { id: "roundhouse", name: "Roundhouse", clip: "roundhouse", speed: 1.1, cancel: 0.26, reach: 1.15, hits: [hit(0.17, "rf", { dmg: 15, kb: 4, range: 2.1, arc: 110, power: 1.0, react: "spin" })], light: "spinHook", heavy: "crescentDrop", trails: [["rf", 0.07, 0.24]] },
  { id: "spinHook", name: "Spinning Hook Kick", clip: "spinHook", speed: 1.1, cancel: 0.44, reach: 1.15, ghost: true, hits: [hit(0.24, "lf", { dmg: 24, kb: 12, range: 2.3, arc: 120, power: 1.4, down: true, react: "slide" })], heavy: "hurricane", trails: [["lf", 0.12, 0.32]] },
  { id: "crescentDrop", name: "Crescent Drop", clip: "crescentDrop", cancel: 0.5, air: true, reach: 1.1, ghost: true, hits: [hit(0.3, "rf", { dmg: 26, kb: 2, range: 2.2, power: 1.4, down: true, react: "spike" })], trails: [["rf", 0.08, 0.34]] },
  { id: "hurricane", name: "Hurricane Lotus", clip: "hurricane", cancel: 0.58, air: true, reach: 1.2, ghost: true, armor: true, hits: [hit(0.2, "rf", { dmg: 16, kb: 5, lift: 5, range: 2.4, arc: 180, power: 1.2, react: "spin" }), hit(0.4, "lf", { dmg: 20, kb: 13, lift: 3, range: 2.4, arc: 180, power: 1.6, down: true, react: "slide" })], trails: [["rf", 0.1, 0.26], ["lf", 0.3, 0.46]] },

  /* ---------- Switch Storm: the hand string again, off the other side ---------- */
  { id: "switchJab", name: "Switch Jab", clip: "switchJab", speed: 1.15, cancel: 0.15, reach: 1.0, hits: [hit(0.095, "rh", { dmg: 9 })], light: "switchCross", trails: [["rh", 0.04, 0.13]] },
  { id: "switchCross", name: "Switch Cross", clip: "switchCross", speed: 1.15, cancel: 0.18, reach: 1.05, hits: [hit(0.11, "lh", { dmg: 11, power: 0.7, react: "skid" })], light: "switchHook", trails: [["lh", 0.04, 0.15]] },
  { id: "switchHook", name: "Switch Hook", clip: "switchHook", speed: 1.12, cancel: 0.2, reach: 0.95, hits: [hit(0.125, "rh", { dmg: 12, arc: 90, power: 0.8, react: "spin" })], light: "switchBackfist", heavy: "switchUpper", trails: [["rh", 0.05, 0.21]] },
  { id: "switchBackfist", name: "Switch Backfist", clip: "switchBackfist", speed: 1.12, cancel: 0.44, reach: 1.1, hits: [hit(0.23, "lh", { dmg: 26, kb: 12, range: 2.2, arc: 120, power: 1.4, down: true, react: "slide" })], trails: [["lh", 0.09, 0.32]] },
  { id: "switchUpper", name: "Switch Uppercut", clip: "switchUpper", speed: 1.1, cancel: 0.3, reach: 0.95, hits: [hit(0.17, "rh", { dmg: 19, kb: 0.6, lift: 10, power: 1.25 })], light: "air1", trails: [["rh", 0.08, 0.3]] },
  { id: "dragonRise", name: "Twin Dragon", clip: "switchUpper", speed: 1.05, cancel: 0.36, air: true, reach: 0.95, ghost: true, hits: [hit(0.17, "rh", { dmg: 22, kb: 0.8, lift: 11, power: 1.4, react: "spin" })], light: "air1", trails: [["rh", 0.06, 0.32]] },
  { id: "dragonFinale", name: "Dragon Finale", clip: "dragonFinale", cancel: 0.58, air: true, reach: 1.0, ghost: true, armor: true, hits: [hit(0.22, "lh", { dmg: 30, kb: 2, lift: 12, range: 2.2, arc: 120, power: 1.7, react: "spin" })], light: "air1", trails: [["lh", 0.08, 0.38]] },

  /* ---------- forward and back starters ---------- */
  { id: "lungePunch", name: "Lunging Fist", clip: "lungePunch", speed: 1.05, cancel: 0.18, reach: 1.1, hits: [hit(0.13, "lh", { dmg: 12, kb: 4, power: 0.85, react: "skid" })], light: "lungeKnee", trails: [["lh", 0.05, 0.16]] },
  { id: "lungeKnee", name: "Lunging Knee", clip: "knee", speed: 1.18, cancel: 0.3, reach: 0.8, glide: 2.5, hits: [hit(0.17, "rf", { dmg: 15, kb: 2, lift: 3.2, power: 1.0 })], light: "doubleHammer", trails: [["rf", 0.08, 0.2]] },
  { id: "doubleHammer", name: "Hammer of Heaven", clip: "doubleHammer", speed: 1.05, cancel: 0.42, reach: 0.95, hits: [hit(0.22, "rh", { dmg: 24, kb: 1, range: 1.9, arc: 80, power: 1.45, down: true, react: "spike" })], trails: [["lh", 0.1, 0.24], ["rh", 0.1, 0.24]] },
  { id: "shoulderCharge", name: "Bull Shoulder", clip: "shoulderCharge", speed: 1.05, cancel: 0.32, reach: 0.9, armor: true, hits: [hit(0.2, "lh", { dmg: 16, kb: 7, range: 1.6, arc: 90, power: 1.1, react: "skid" })], heavy: "tigerPalm" },
  { id: "tigerPalm", name: "Tiger Palm", clip: "tigerPalm", speed: 1.05, cancel: 0.42, reach: 1.15, armor: true, hits: [hit(0.2, "rh", { dmg: 28, kb: 15, range: 2.2, arc: 70, power: 1.6, down: true, react: "slide" })], trails: [["rh", 0.1, 0.24]] },
  { id: "retreatKick", name: "Retreating Side Kick", clip: "retreatKick", speed: 1.08, cancel: 0.3, reach: 1.25, hits: [hit(0.22, "lf", { dmg: 13, kb: 6, range: 2.0, power: 0.9, react: "skid" })], light: "roundhouseR", heavy: "lowSweep", trails: [["lf", 0.12, 0.26]] },
  { id: "roundhouseR", name: "Switch Roundhouse", clip: "roundhouseR", speed: 1.1, cancel: 0.26, reach: 1.15, hits: [hit(0.17, "lf", { dmg: 15, kb: 4, range: 2.1, arc: 110, power: 1.0, react: "spin" })], light: "backKickR", trails: [["lf", 0.07, 0.24]] },
  { id: "backKickR", name: "Switch Back Kick", clip: "backKickR", speed: 1.1, cancel: 0.48, reach: 1.25, hits: [hit(0.25, "rf", { dmg: 28, kb: 15, range: 2.3, power: 1.5, down: true, react: "slide" })], trails: [["rf", 0.14, 0.3]] },
  { id: "lowSweep", name: "Reaping Sweep", clip: "lowSweep", speed: 1.1, cancel: 0.4, reach: 1.0, hits: [hit(0.24, "rf", { dmg: 14, kb: 2, lift: 5.5, range: 2.3, arc: 150, power: 1.05, react: "spin" })], light: "upper", trails: [["rf", 0.1, 0.38]] },
  { id: "risingMoon", name: "Rising Moon", clip: "risingMoon", speed: 1.08, cancel: 0.6, reach: 1.0, ghost: true, glide: -2.4, hits: [hit(0.24, "lf", { dmg: 22, kb: 1, lift: 11, range: 2.1, arc: 100, power: 1.3, react: "spin" })], light: "air1", trails: [["lf", 0.15, 0.44]] },

  /* ---------- Mirror Breaker ---------- */
  { id: "elbowL", name: "Switch Elbow", clip: "elbowL", speed: 1.12, cancel: 0.26, reach: 0.85, hits: [hit(0.14, "lh", { dmg: 15, power: 0.95, react: "skid", kb: 4 })], heavy: "kneeL", trails: [["lh", 0.06, 0.2]] },
  { id: "kneeL", name: "Switch Knee", clip: "kneeL", speed: 1.12, cancel: 0.3, reach: 0.8, hits: [hit(0.17, "lf", { dmg: 18, kb: 3, lift: 4.5, power: 1.1 })], heavy: "tornadoR", trails: [["lf", 0.08, 0.2]] },
  { id: "tornadoR", name: "Reverse Tornado", clip: "tornadoR", speed: 1.12, cancel: 0.72, reach: 1.3, armor: true, ghost: true, hits: [hit(0.38, "lf", { dmg: 38, kb: 14, lift: 4, range: 2.6, arc: 180, power: 1.8, down: true, react: "slide" })], trails: [["lf", 0.2, 0.56]] },

  /* ---------- air ---------- */
  { id: "airAxe", name: "Sky Hammer", clip: "airAxe", cancel: 0.42, air: true, reach: 1.0, ghost: true, hits: [hit(0.27, "rf", { dmg: 20, kb: 1, range: 2.1, power: 1.35, down: true, react: "spike" })], trails: [["rf", 0.1, 0.32]] },
  { id: "airSpin", name: "Whirlwind Kick", clip: "airSpin", cancel: 0.36, air: true, reach: 1.0, ghost: true, hits: [hit(0.2, "rf", { dmg: 17, kb: 9, lift: 3, range: 2.3, arc: 180, power: 1.2, react: "spin" })], heavy: "dive", trails: [["rf", 0.1, 0.26]] },
  { id: "diveKick", name: "Falcon Dive", clip: "diveKick", cancel: 9, air: true, ghost: true, armor: true, hits: [hit(0.12, "rf", { dmg: 14, kb: 6, range: 1.8, arc: 80, power: 1.0, react: "skid" })], trails: [["rf", 0.05, 0.9]] },
  { id: "diveLand", name: "Falcon Dive", clip: "land", cancel: 0.16, hits: [hit(0.01, "rf", { dmg: 16, kb: 8, range: 2.2, arc: 180, power: 1.2, react: "skid" })] },

  /* ---------- dash ---------- */
  { id: "dashElbow", name: "Flash Elbow", clip: "dashElbow", speed: 1.12, cancel: 0.3, reach: 0.95, ghost: true, hits: [hit(0.18, "rh", { dmg: 16, kb: 5, range: 1.9, arc: 120, power: 1.0, react: "spin" })], light: "risingPalm", heavy: "flyKick", trails: [["rh", 0.08, 0.26]] },
  { id: "risingPalm", name: "Rising Palm", clip: "risingPalm", speed: 1.08, cancel: 0.34, reach: 0.95, hits: [hit(0.17, "rh", { dmg: 20, kb: 0.5, lift: 10.5, power: 1.3 })], light: "air1", trails: [["rh", 0.08, 0.32]] },

  /* ---------- guard, parry, grounded ---------- */
  { id: "toss", name: "Kiln Toss", clip: "toss", cancel: 0.58, reach: 0.75, armor: true, release: 0.42, hits: [hit(0.12, "rh", { dmg: 8, range: 1.5, arc: 70, power: 0.7, react: "grab" })] },
  { id: "palmBurst", name: "Palm Burst", clip: "palmBurst", speed: 1.2, cancel: 0.4, reach: 1.2, hits: [hit(0.2, "lh", { dmg: 14, kb: 9, range: 2.6, arc: 60, power: 1.1, react: "skid" })], trails: [["lh", 0.1, 0.23], ["rh", 0.1, 0.23]] },
  { id: "reversalKick", name: "Reversal Kick", clip: "reversalKick", speed: 1.15, cancel: 0.44, reach: 1.15, armor: true, ghost: true, hits: [hit(0.24, "rf", { dmg: 32, kb: 15, range: 2.4, arc: 140, power: 1.7, down: true, react: "slide" })], trails: [["rf", 0.12, 0.32]] },
  { id: "stomp", name: "Grounded Stomp", clip: "stomp", speed: 1.1, cancel: 0.26, reach: 0.65, otg: true, hits: [hit(0.2, "rf", { dmg: 12, kb: 1, range: 1.6, arc: 70, power: 0.9, react: "pop" })], light: "stompR", heavy: "dropHammer" },
  { id: "stompR", name: "Second Stomp", clip: "stompR", speed: 1.1, cancel: 0.26, reach: 0.65, otg: true, hits: [hit(0.2, "lf", { dmg: 13, kb: 1, range: 1.6, arc: 70, power: 0.95, react: "pop" })], light: "stomp", heavy: "dropHammer" },
  { id: "dropHammer", name: "Drop Hammer", clip: "dropHammer", speed: 1.05, cancel: 0.5, reach: 0.75, otg: true, armor: true, hits: [hit(0.3, "rh", { dmg: 26, kb: 6, lift: 7, range: 2.1, arc: 120, power: 1.55, react: "pop" })] },

  /* ---------- skill variants and the charged crescent ---------- */
  {
    id: "cometRush", name: "Comet Rush", clip: "cometRush", cancel: 0.66, reach: 1.0, armor: true, ghost: true, through: true,
    hits: [0.12, 0.2, 0.28, 0.36, 0.44].map((t) => hit(t, "lh", { dmg: 8, kb: 3, range: 1.6, arc: 180, power: 0.7, react: "spin" })).concat([hit(0.58, "rh", { dmg: 26, kb: 14, range: 2.2, arc: 90, power: 1.7, down: true, react: "slide" })]),
    trails: [["lh", 0.06, 0.48], ["rh", 0.52, 0.62]],
  },
  { id: "mendingRing", name: "Mending Ring", clip: "mendingRing", cancel: 0.82, armor: true, ghost: true, hits: [hit(0.25, "rh", { dmg: 10, kb: 2, range: 2.8, arc: 180, power: 0.8, react: "spin" }), hit(0.5, "lh", { dmg: 10, kb: 2, range: 2.8, arc: 180, power: 0.8, react: "spin" }), hit(0.76, "rh", { dmg: 24, kb: 14, range: 3.1, arc: 180, power: 1.7, down: true, react: "slide" })], trails: [["lh", 0.12, 0.8], ["rh", 0.12, 0.8]] },
  { id: "starfall", name: "Starfall", clip: "starfall", cancel: 0.82, air: true, armor: true, ghost: true, hits: [0.12, 0.24, 0.36, 0.48].map((t, i) => hit(t, i % 2 ? "lf" : "rf", { dmg: 9, kb: 1, lift: 2.4, range: 1.9, arc: 90, power: 0.7 })).concat([hit(0.64, "rf", { dmg: 26, kb: 2, range: 2.2, arc: 120, power: 1.6, down: true, react: "spike" })]), trails: [["rf", 0.08, 0.68], ["lf", 0.18, 0.52]] },
  { id: "charge", name: "Gathering Gold", clip: "charge", cancel: 9, hits: [] },
  { id: "crescent", name: "Kintsugi Crescent", clip: "crescentWave", cancel: 0.36, fire: 0.1, hits: [], trails: [["lh", 0.04, 0.14], ["rh", 0.04, 0.14]] },
];

export const MOVES: Record<string, MoveDef> = Object.fromEntries(list.map((m) => [m.id, m]));

/* ------------------------------------------------------------------ */
/*  Fiery Rage: the same inputs, an entirely different arsenal          */
/* ------------------------------------------------------------------ */

const rh = (t: number, limb: Limb, o: Partial<HitDef> = {}): HitDef => ({ t, limb, range: 1.9, arc: 70, dmg: 12, kb: 3, lift: 0, power: 0.8, react: "skid", ...o });

const rageList: MoveDef[] = [
  { id: "rJab", name: "Blazing Fist", clip: "jab", speed: 1.24, cancel: 0.14, reach: 1.05, hits: [rh(0.095, "lh", { dmg: 13, power: 0.75 })], light: "rCross", heavy: "rUpper", trails: [["lh", 0.03, 0.15]] },
  { id: "rCross", name: "Magma Cross", clip: "cross", speed: 1.24, cancel: 0.17, reach: 1.1, hits: [rh(0.11, "rh", { dmg: 16, power: 0.9, kb: 4 })], light: "rVolley", heavy: "rBack", trails: [["rh", 0.03, 0.16]] },
  { id: "rVolley", name: "Fireball Volley", clip: "flameVolley", speed: 1.1, cancel: 0.48, reach: 1.2, fire: 0.12, flame: "bolt", hits: [rh(0.11, "lh", { dmg: 14, power: 0.9 }), rh(0.26, "rh", { dmg: 15, power: 1.0 }), rh(0.44, "rh", { dmg: 24, kb: 12, range: 2.8, power: 1.6, down: true, react: "slide" })], light: "rBackfist", heavy: "rBeamInstant", trails: [["lh", 0.05, 0.48], ["rh", 0.16, 0.48]] },
  { id: "rHook", name: "Flame Hook", clip: "hook", speed: 1.2, cancel: 0.19, reach: 1.05, fire: 0.13, flame: "bolt", hits: [rh(0.125, "lh", { dmg: 18, arc: 95, power: 1.05, react: "spin" })], light: "rBackfist", heavy: "rPalms", trails: [["lh", 0.04, 0.22]] },
  { id: "rBackfist", name: "Molten Backfist", clip: "backfist", speed: 1.18, cancel: 0.42, reach: 1.2, fire: 0.2, flame: "bolt", hits: [rh(0.23, "rh", { dmg: 34, kb: 16, range: 2.6, arc: 130, power: 2.15, down: true, react: "slide" })], heavy: "rDragon", trails: [["rh", 0.08, 0.34]] },
  { id: "rPalms", name: "Sunburst Palms", clip: "palms", speed: 1.1, cancel: 0.42, reach: 1.5, fire: 0.19, flame: "bolt", hits: [rh(0.2, "rh", { dmg: 40, kb: 18, range: 4.2, arc: 65, power: 2.2, down: true, react: "slide" })], trails: [["lh", 0.08, 0.24], ["rh", 0.08, 0.24]] },
  { id: "rUpper", name: "Inferno Uppercut", clip: "upper", speed: 1.18, cancel: 0.28, reach: 1.05, fire: 0.17, flame: "pillar", hits: [rh(0.17, "lh", { dmg: 26, kb: 1, lift: 12.5, power: 1.6 })], light: "rAirVolley", heavy: "rPillar", trails: [["lh", 0.07, 0.32]] },
  { id: "rAirVolley", name: "Sky Fireball", clip: "air1", speed: 1.15, cancel: 0.2, air: true, reach: 1.05, fire: 0.09, flame: "bolt", hits: [rh(0.09, "rh", { dmg: 14, kb: 2, lift: 3.2, power: 0.85 })], light: "rAirVolley2", heavy: "rRain", trails: [["rh", 0.03, 0.14]] },
  { id: "rAirVolley2", name: "Twin Fireball", clip: "air2", speed: 1.15, cancel: 0.22, air: true, reach: 1.05, fire: 0.1, flame: "bolt", hits: [rh(0.1, "lh", { dmg: 15, kb: 2, lift: 3.2, power: 0.9 })], light: "rStar", heavy: "rRain", trails: [["lh", 0.03, 0.14]] },
  { id: "rStar", name: "Meteor Cataclysm", clip: "starfall", cancel: 0.8, air: true, ghost: true, armor: true, fire: 0.2, flame: "rain", hits: [0.12, 0.24, 0.36, 0.48].map((t) => rh(t, t < 0.3 ? "rf" : "lf", { dmg: 13, kb: 2, lift: 2, range: 2.2, arc: 100, power: 0.9 })).concat([rh(0.64, "rf", { dmg: 38, kb: 4, range: 2.8, arc: 140, power: 2.2, down: true, react: "spike" })]), trails: [["rf", 0.08, 0.7], ["lf", 0.18, 0.54]] },
  { id: "rRain", name: "Meteor Rain", clip: "dive", cancel: 9, air: true, ghost: true, armor: true, hits: [], fire: 0.05, flame: "rain" },
  { id: "rRainLand", name: "Volcanic Crater", clip: "slamLand", cancel: 0.26, armor: true, fire: 0.02, flame: "ring", hits: [rh(0.01, "rh", { dmg: 44, kb: 14, lift: 9.5, range: 4.2, arc: 180, power: 2.35, down: true, react: "slide" })] },
  { id: "rPillar", name: "Volcanic Pillars", clip: "flameSlam", speed: 1.08, cancel: 0.52, reach: 1.3, armor: true, fire: 0.3, flame: "pillar", hits: [rh(0.3, "rh", { dmg: 32, kb: 3, lift: 13, range: 4.6, arc: 75, power: 1.9, react: "spin" })], light: "rAirSpin", heavy: "rSusanoo", trails: [["rh", 0.14, 0.34]] },
  { id: "rAirSpin", name: "Cinder Wheel", clip: "airSpin", cancel: 0.34, air: true, ghost: true, fire: 0.14, flame: "bolt", hits: [rh(0.2, "rf", { dmg: 24, kb: 12, lift: 4, range: 2.6, arc: 180, power: 1.5, react: "spin" })], trails: [["rf", 0.1, 0.28]] },
  { id: "rBack", name: "Solar Back Kick", clip: "back", speed: 1.15, cancel: 0.46, reach: 1.3, hits: [rh(0.25, "lf", { dmg: 36, kb: 19, range: 2.6, power: 2.15, down: true, react: "slide" })], trails: [["lf", 0.14, 0.32]] },
  { id: "rDragon", name: "Blazing Dragon", clip: "dragonFinale", cancel: 0.6, air: true, ghost: true, armor: true, fire: 0.2, flame: "pillar", hits: [rh(0.22, "lh", { dmg: 42, kb: 4, lift: 14.5, range: 2.6, arc: 130, power: 2.25, react: "spin" })], light: "rAirSpin", trails: [["lh", 0.08, 0.4]] },
  { id: "rSweep", name: "Ring of Fire", clip: "flameNova", speed: 1.05, cancel: 0.62, armor: true, ghost: true, fire: 0.32, flame: "ring", hits: [rh(0.32, "rh", { dmg: 36, kb: 14, lift: 7, range: 4.8, arc: 180, power: 2.15, down: true, react: "slide" })], trails: [["lh", 0.18, 0.42], ["rh", 0.18, 0.42]] },
  { id: "rElbow", name: "Branding Elbow", clip: "elbow", speed: 1.15, cancel: 0.24, reach: 0.9, hits: [rh(0.14, "rh", { dmg: 20, kb: 5, power: 1.1 })], light: "rKnee", heavy: "rEruption", trails: [["rh", 0.05, 0.2]] },
  { id: "rKnee", name: "Cauterising Knee", clip: "knee", speed: 1.15, cancel: 0.28, reach: 0.85, hits: [rh(0.17, "rf", { dmg: 24, kb: 4, lift: 6.5, power: 1.3 })], heavy: "rTornado", trails: [["rf", 0.07, 0.22]] },
  { id: "rTornado", name: "Solar Tornado", clip: "tornado", speed: 1.15, cancel: 0.7, reach: 1.4, armor: true, ghost: true, fire: 0.36, flame: "ring", hits: [rh(0.38, "rf", { dmg: 48, kb: 18, lift: 6, range: 3.4, arc: 180, power: 2.3, down: true, react: "slide" })], trails: [["rf", 0.2, 0.58]] },
  { id: "rBeamCharge", name: "Solar Kamehameha", clip: "kameCharge", cancel: 9, armor: true, hits: [] },
  { id: "rBeam", name: "Solar Kamehameha", clip: "kameFire", cancel: 0.9, armor: true, fire: 0.12, flame: "beam", hits: [] },
  { id: "rBeamInstant", name: "Solar Kamehameha", clip: "kamehameha", cancel: 1.12, armor: true, fire: 0.64, flame: "beam", hits: [] },
  { id: "rSusanoo", name: "Crimson Susanoo", clip: "susanoo", cancel: 1.56, armor: true, ghost: true, fire: 1.06, flame: "avatar", hits: [rh(1.06, "rh", { dmg: 85, kb: 24, lift: 10, range: 8.2, arc: 165, power: 2.6, down: true, react: "slide" })], trails: [["lh", 0.82, 1.24], ["rh", 0.82, 1.24]] },
  { id: "rEruption", name: "Flame Eruption", clip: "flameSlam", cancel: 0.5, armor: true, fire: 0.3, flame: "pillar", hits: [rh(0.3, "rh", { dmg: 32, kb: 1, lift: 15, range: 3.6, arc: 140, power: 1.9, react: "spin" })] },
  { id: "rBurst", name: "Ring of Fire", clip: "flameNova", cancel: 0.6, armor: true, fire: 0.32, flame: "ring", hits: [rh(0.32, "rh", { dmg: 34, kb: 15, lift: 6, range: 4.8, arc: 180, power: 2.1, down: true, react: "slide" })] },
  { id: "rRush", name: "Inferno Dash", clip: "cometRush", cancel: 0.64, armor: true, ghost: true, through: true, fire: 0.36, flame: "pillar", hits: [0.12, 0.2, 0.28, 0.36, 0.44].map((t) => rh(t, "lh", { dmg: 13, kb: 4, range: 2.1, arc: 180, power: 0.9, react: "spin" })).concat([rh(0.58, "rh", { dmg: 44, kb: 18, range: 2.8, arc: 100, power: 2.25, down: true, react: "slide" })]), trails: [["lh", 0.06, 0.5], ["rh", 0.5, 0.62]] },
  { id: "rDashKick", name: "Blazing Knee", clip: "knee", speed: 1.3, cancel: 0.28, reach: 0.9, ghost: true, hits: [rh(0.17, "rf", { dmg: 26, kb: 6, lift: 7, power: 1.4 })], light: "rVolley", heavy: "rRush", trails: [["rf", 0.06, 0.24]] },
  { id: "rHammer", name: "Solar Hammer", clip: "dropHammer", speed: 1.1, cancel: 0.5, reach: 0.85, otg: true, armor: true, fire: 0.3, flame: "pillar", hits: [rh(0.3, "rh", { dmg: 38, kb: 9, lift: 10, range: 2.8, arc: 140, power: 2.1, react: "pop" })] },
  { id: "rStomp", name: "Ember Stomp", clip: "stomp", speed: 1.2, cancel: 0.24, reach: 0.7, otg: true, fire: 0.18, flame: "pillar", hits: [rh(0.2, "rf", { dmg: 18, kb: 2, range: 1.9, arc: 80, power: 1.05, react: "pop" })], light: "rStomp2", heavy: "rHammer" },
  { id: "rStomp2", name: "Ember Stomp", clip: "stompR", speed: 1.2, cancel: 0.24, reach: 0.7, otg: true, fire: 0.18, flame: "pillar", hits: [rh(0.2, "lf", { dmg: 19, kb: 2, range: 1.9, arc: 80, power: 1.1, react: "pop" })], heavy: "rHammer" },
];
const rageAlias: [string, string][] = [
  ["jab", "rJab"], ["cross", "rCross"], ["hook", "rVolley"], ["rip", "rBackfist"], ["backfist", "rPalms"],
  ["axe", "rPillar"], ["elbow", "rElbow"], ["knee", "rKnee"], ["tornado", "rTornado"], ["back", "rBack"],
  ["palms", "rSunburst"], ["flip", "rStar"], ["sweep", "rSweep"], ["air1", "rAirVolley"], ["air2", "rAirVolley2"],
  ["split", "rStar"], ["dive", "rRain"], ["slam", "rRainLand"], ["dashKnee", "rDashKick"], ["dashElbow", "rRush"],
  ["flyKick", "rRush"], ["risingPalm", "rUpper"], ["barrage", "rSusanoo"], ["cometRush", "rRush"],
  ["mendingRing", "rBeamInstant"], ["starfall", "rStar"], ["charge", "rBeamCharge"], ["crescent", "rBeam"],
  ["stomp", "rStomp"], ["stompR", "rStomp2"], ["dropHammer", "rHammer"], ["shoulderCharge", "rRush"],
  ["tigerPalm", "rSunburst"], ["lungePunch", "rVolley"], ["lungeKnee", "rKnee"], ["doubleHammer", "rHammer"],
  ["retreatKick", "rBeamInstant"], ["roundhouseR", "rBack"], ["backKickR", "rBack"], ["lowSweep", "rSweep"],
  ["frontKick", "rKnee"], ["roundhouse", "rTornado"], ["spinHook", "rTornado"], ["crescentDrop", "rHammer"],
  ["hurricane", "rTornado"], ["toss", "rEruption"], ["palmBurst", "rBurst"], ["reversalKick", "rTornado"],
  ["risingMoon", "rUpper"], ["dragonRise", "rDragon"], ["dragonFinale", "rDragon"], ["switchJab", "rJab"],
  ["switchUpper", "rUpper"], ["tornadoR", "rTornado"], ["airAxe", "rHammer"], ["airSpin", "rAirSpin"],
  ["diveKick", "rRain"], ["switchBackfist", "rPalms"], ["switchHook", "rHook"], ["switchCross", "rCross"],
  ["elbowL", "rElbow"], ["kneeL", "rKnee"], ["hammerRain", "rHammer"],
];
export const MOVES_RAGE: Record<string, MoveDef> = (() => {
  const out: Record<string, MoveDef> = Object.fromEntries(rageList.map((m) => [m.id, m]));
  out.rSunburst = { ...out.rPalms, id: "rSunburst" };
  for (const [calm, rageId] of rageAlias) if (out[rageId]) out[calm] = out[rageId];
  return out;
})();

/** What a rage run looks like on the same inputs. */
export const RAGE_LIST: { input: string; name: string; note: string }[] = [
  { input: "L L L L", name: "Blazing Volley", note: "Fiery fists into a triple fireball barrage and molten backfist" },
  { input: "L L L H / Hold L", name: "Solar Kamehameha", note: "Hip-charged plasma beam that erases everything in a 28m line" },
  { input: "Skill / H H", name: "Crimson Susanoo", note: "Summon the 5m flaming samurai titan for an anime slow-mo cleave" },
  { input: "← Skill", name: "Solar Kamehameha", note: "Instant Kamehameha on demand" },
  { input: "→ Skill", name: "Inferno Dash", note: "Blaze through enemies leaving erupting fire pillars" },
  { input: "H", name: "Volcanic Pillars", note: "Ground punch erupting 3 towering pillars of flame" },
  { input: "Hold H / Guard+L", name: "Ring of Fire", note: "Explosive 360° dome of fire clearing the stone circle" },
  { input: "L H", name: "Inferno Uppercut", note: "Blazing launch with a rising flame geyser" },
  { input: "Jump + Skill / H", name: "Meteor Cataclysm", note: "Call down a shower of flaming meteors and crater the plain" },
];



/** Named strings: landing the last move of one announces it and pays a bonus. */
export const COMBOS: { name: string; seq: string[] }[] = [
  { name: "Fivefold String", seq: ["jab", "cross", "hook", "rip", "backfist"] },
  { name: "Dragon Finale", seq: ["hook", "rip", "backfist", "dragonFinale"] },
  { name: "Lotus Kicks", seq: ["cross", "frontKick", "roundhouse", "spinHook"] },
  { name: "Crescent Drop", seq: ["frontKick", "roundhouse", "crescentDrop"] },
  { name: "Hurricane Lotus", seq: ["roundhouse", "spinHook", "hurricane"] },
  { name: "Reaping Lotus", seq: ["frontKick", "lowSweep"] },
  { name: "Switch Storm", seq: ["hook", "switchJab", "switchCross", "switchHook", "switchBackfist"] },
  { name: "Switch Rise", seq: ["switchJab", "switchCross", "switchHook", "switchUpper"] },
  { name: "Twin Dragon", seq: ["jab", "upper", "dragonRise"] },
  { name: "Breaker String", seq: ["axe", "elbow", "knee", "tornado"] },
  { name: "Mirror Breaker", seq: ["elbow", "elbowL", "kneeL", "tornadoR"] },
  { name: "Lunge Breaker", seq: ["lungePunch", "lungeKnee", "doubleHammer"] },
  { name: "Tiger Charge", seq: ["shoulderCharge", "tigerPalm"] },
  { name: "Retreat Counter", seq: ["retreatKick", "roundhouseR", "backKickR"] },
  { name: "Reaping Retreat", seq: ["retreatKick", "lowSweep"] },
  { name: "Moon to Sky", seq: ["risingMoon", "air1", "air2", "split"] },
  { name: "Sky Chain", seq: ["air1", "air2", "split"] },
  { name: "Sky Hammer", seq: ["air1", "air2", "airAxe"] },
  { name: "Whirlwind", seq: ["air1", "airSpin"] },
  { name: "Flash Chain", seq: ["dashKnee", "dashElbow", "risingPalm"] },
  { name: "Comet Flash", seq: ["dashKnee", "dashElbow", "flyKick"] },
  { name: "Hammer Rain", seq: ["stomp", "stompR", "dropHammer"] },
  { name: "Rising Juggle", seq: ["lowSweep", "upper", "air1"] },
];

/** What the pause menu teaches. L = Strike, H = Heavy, · = pause briefly, → = push toward the enemy, ← = pull away. */
export const MOVE_LIST: { group: string; items: { input: string; name: string; note: string }[] }[] = [
  {
    group: "Hand strings",
    items: [
      { input: "L L L L L", name: "Fivefold String", note: "Ends in a backfist that sends them sliding" },
      { input: "L L L L L H", name: "Dragon Finale", note: "Spiralling launch off the backfist" },
      { input: "L H", name: "Rising Uppercut", note: "Launches. L to chase into the air" },
      { input: "L H H", name: "Twin Dragon", note: "A second, leaping uppercut" },
      { input: "L L H", name: "Back Kick", note: "Sends them skidding on their back" },
      { input: "L L L H", name: "Twin Palms", note: "Long cone blast" },
      { input: "L L L L H", name: "Somersault Kick", note: "Spinning launch" },
      { input: "L L L · L L L L", name: "Switch Storm", note: "The string again off the other side" },
      { input: "L L L · L L L H", name: "Switch Rise", note: "Ends in a switch uppercut" },
    ],
  },
  {
    group: "Kick strings",
    items: [
      { input: "L L · L L L", name: "Lotus Kicks", note: "Front kick, roundhouse, spinning hook" },
      { input: "L L · L L H", name: "Crescent Drop", note: "Leaping heel that bounces them off the ground" },
      { input: "L L · L L L H", name: "Hurricane Lotus", note: "Two airborne spinning kicks" },
      { input: "L L · L H", name: "Reaping Lotus", note: "Front kick into a low sweep" },
      { input: "H H H H", name: "Breaker String", note: "Axe heel, elbow, knee, tornado kick" },
      { input: "H H · H H H", name: "Mirror Breaker", note: "Switch elbow, knee, reverse tornado" },
      { input: "Hold H", name: "Iron Sweep", note: "Trips everything around you" },
    ],
  },
  {
    group: "Direction starters",
    items: [
      { input: "→L L L", name: "Lunge Breaker", note: "Lunging fist, knee, hammer that bounces them" },
      { input: "→H H", name: "Tiger Charge", note: "Shoulder charge into a sliding palm" },
      { input: "←L L L", name: "Retreat Counter", note: "Hop back, then a switch roundhouse and back kick" },
      { input: "←L H", name: "Reaping Retreat", note: "Hop back into a sweep" },
      { input: "←H, then L L L", name: "Moon to Sky", note: "Backflip launch, then the sky chain" },
      { input: "Hold L", name: "Kintsugi Crescent", note: "Release a gold wave that tears a path through the grass" },
    ],
  },
  {
    group: "Air and dash",
    items: [
      { input: "Jump, L L L", name: "Sky Chain", note: "Ends in a split kick" },
      { input: "Jump, L L · L", name: "Sky Hammer", note: "Axe kick that bounces them off the ground" },
      { input: "Jump, L H", name: "Whirlwind", note: "Spinning air kick" },
      { input: "Jump, H", name: "Meteor Fall", note: "Dive slam with shockwave" },
      { input: "Jump, →H", name: "Falcon Dive", note: "Diagonal dive kick" },
      { input: "Dash L L L", name: "Flash Chain", note: "Knee, spinning elbow, rising palm" },
      { input: "Dash L L H", name: "Comet Flash", note: "Ends in a flying side kick" },
      { input: "Dash H", name: "Comet Kick", note: "Flying side kick" },
    ],
  },
  {
    group: "Defence and finishing",
    items: [
      { input: "Guard", name: "Parry", note: "Guard just before a blow lands" },
      { input: "Parry, L / H", name: "Counter / Reversal Kick", note: "Twin palms, or a spinning kick that floors them" },
      { input: "Guard + H", name: "Kiln Toss", note: "Lift them overhead and throw them behind you" },
      { input: "Guard + L", name: "Palm Burst", note: "Shove them back" },
      { input: "L L H near a floored enemy", name: "Hammer Rain", note: "Stomp, stomp, drop hammer" },
      { input: "Dash", name: "Perfect Dodge", note: "Dash at the last instant to slow time" },
    ],
  },
  {
    group: "Skill and super",
    items: [
      { input: "Skill", name: "Eightfold Fist", note: "Rushing barrage" },
      { input: "→Skill", name: "Comet Rush", note: "Burst through a whole line" },
      { input: "←Skill", name: "Mending Ring", note: "Spinning ring that clears space" },
      { input: "Jump, Skill", name: "Starfall", note: "Rain of kicks ending in a spike" },
      { input: "Super", name: "Golden Joinery", note: "Fill the meter. Shatters the field, then Overdrive" },
    ],
  },
];
