import {
  Field, box, cone, derive, ell, smax, smin, ss, clamp,
  type FieldLike, type Prim, type Sdf, type V3,
} from "./sdf";
import {
  AD, ANKLE, AP, AU, FINGERS, KNEE, SHOULDER, THUMB,
  bodyWeights, rigid, B, type WeightFn,
} from "./rig";

export const MAT = { suit: 0, glaze: 1, cloth: 2, gold: 3, eye: 4, core: 5 } as const;

export interface Piece {
  name: string;
  mat: number;
  field: FieldLike;
  lo: V3;
  hi: V3;
  h: number;
  /** `both` pieces are built once for the left side and mirrored. */
  side: "L" | "R" | "C" | "both";
  weights: (S: "L" | "R") => WeightFn;
  /** Signed distance to the plate outline, used to paint rims. */
  region?: Sdf;
  seed: number;
  center: V3;
  rad: number;
  hide?: boolean;
}

const ARM: V3 = [0, 0, -42];

/* ------------------------------------------------------------------ */
/*  Muscles                                                            */
/* ------------------------------------------------------------------ */

const torso: Prim[] = [
  ell([0, 1.385, -0.01], [0.146, 0.185, 0.11], 0.05),
  ell([0, 1.475, -0.02], [0.165, 0.085, 0.09], 0.05),
  ell([0, 1.17, -0.004], [0.113, 0.17, 0.085], 0.05),
  ell([0, 1.03, -0.008], [0.138, 0.1, 0.098], 0.05),
  // pectorals, lats, traps, shoulder blades, spinal erectors
  ell([0.078, 1.432, 0.066], [0.09, 0.064, 0.044], 0.018, [0, 20, 12]),
  ell([0.13, 1.335, -0.042], [0.044, 0.15, 0.064], 0.03, [0, 0, -11]),
  cone([0.02, 1.655, -0.034], [0.15, 1.56, -0.02], 0.042, 0.03, 0.04),
  ell([0.085, 1.445, -0.082], [0.07, 0.085, 0.032], 0.025, [0, -15, -15]),
  cone([0.034, 1.05, -0.08], [0.036, 1.34, -0.09], 0.03, 0.028, 0.02),
  // abdominals
  ell([0.034, 1.29, 0.08], [0.036, 0.031, 0.021], 0.009),
  ell([0.034, 1.224, 0.08], [0.036, 0.031, 0.021], 0.009),
  ell([0.033, 1.158, 0.078], [0.035, 0.031, 0.021], 0.009),
  ell([0.03, 1.08, 0.074], [0.036, 0.052, 0.022], 0.012),
  ell([0.1, 1.15, 0.026], [0.036, 0.095, 0.056], 0.018, [0, 0, 8]),
  // glutes and hips
  ell([0.074, 0.955, -0.066], [0.078, 0.084, 0.068], 0.022),
  ell([0.122, 0.965, -0.005], [0.045, 0.1, 0.068], 0.03),
  // neck
  cone([0, 1.55, -0.018], [0, 1.7, 0], 0.06, 0.053, 0.03),
  cone([0.018, 1.57, 0.036], [0.05, 1.69, -0.008], 0.014, 0.014, 0.012),
  // cowl
  ell([0, 1.8, -0.012], [0.078, 0.1, 0.098], 0.03),
  ell([0, 1.735, 0.028], [0.054, 0.056, 0.058], 0.03),
];

const arm: Prim[] = [
  ell(AP(0.02, 0, 0), [0.075, 0.056, 0.06], 0.035, ARM),
  ell(AP(0.055, 0.022, 0), [0.084, 0.036, 0.036], 0.013, ARM),
  ell(AP(0.045, 0.002, 0.034), [0.08, 0.032, 0.03], 0.013, ARM),
  ell(AP(0.045, 0.004, -0.034), [0.08, 0.032, 0.03], 0.013, ARM),
  cone(AP(0.02, 0, 0), AP(0.295, 0, 0), 0.044, 0.035, 0.02),
  ell(AP(0.168, -0.004, 0.022), [0.082, 0.037, 0.035], 0.013, ARM),
  ell(AP(0.145, 0.014, -0.022), [0.09, 0.032, 0.034], 0.013, ARM),
  ell(AP(0.155, -0.016, -0.022), [0.09, 0.03, 0.032], 0.012, ARM),
  ell(AP(0.297, 0, -0.01), [0.03, 0.031, 0.033], 0.02, ARM),
  cone(AP(0.295, 0, 0), AP(0.55, 0, 0), 0.035, 0.026, 0.02),
  ell(AP(0.36, 0.014, 0.012), [0.085, 0.032, 0.033], 0.015, ARM),
  ell(AP(0.365, -0.016, -0.004), [0.085, 0.032, 0.035], 0.015, ARM),
  cone(AP(0.53, 0, 0), AP(0.575, 0, 0), 0.027, 0.026, 0.01),
];

const leg: Prim[] = [
  cone([0.096, 0.945, 0], KNEE, 0.084, 0.049, 0.03),
  ell([0.102, 0.765, 0.04], [0.047, 0.165, 0.042], 0.015),
  ell([0.141, 0.735, 0.008], [0.037, 0.165, 0.052], 0.015, [0, 0, -2]),
  ell([0.074, 0.612, 0.03], [0.032, 0.07, 0.034], 0.013, [0, 0, 12]),
  ell([0.118, 0.755, -0.046], [0.036, 0.16, 0.037], 0.014),
  ell([0.082, 0.755, -0.046], [0.034, 0.16, 0.035], 0.014),
  ell([0.06, 0.86, -0.005], [0.045, 0.12, 0.055], 0.03),
  ell([0.11, 0.53, 0.038], [0.033, 0.038, 0.024], 0.018),
  cone(KNEE, ANKLE, 0.046, 0.032, 0.025),
  cone([0.106, 0.48, 0.03], [0.112, 0.14, 0.01], 0.018, 0.014, 0.02),
  ell([0.094, 0.385, -0.034], [0.033, 0.1, 0.04], 0.013),
  ell([0.134, 0.4, -0.028], [0.032, 0.092, 0.038], 0.013),
  ell([0.115, 0.27, -0.028], [0.035, 0.1, 0.03], 0.02),
  // boot
  ell([0.116, 0.044, -0.05], [0.04, 0.05, 0.047], 0.03),
  cone([0.116, 0.085, -0.012], [0.122, 0.044, 0.1], 0.046, 0.034, 0.03),
  ell([0.126, 0.03, 0.146], [0.043, 0.032, 0.066], 0.03),
];

const flat = (f: FieldLike) => derive(f, (d, _x, y) => smax(d, -y, 0.01));
export const skin: FieldLike = flat(new Field([...torso, ...arm, ...leg]));

/* ------------------------------------------------------------------ */
/*  Plate helpers                                                      */
/* ------------------------------------------------------------------ */

const shell = (base: FieldLike, off: number, region: Sdf, k = 0.01): FieldLike =>
  derive(base, (d, x, y, z) => smax(d - off, region(x, y, z), k));

const armS = (x: number, y: number) => (Math.abs(x) - SHOULDER[0]) * AD[0] + (y - SHOULDER[1]) * AD[1];
const armV = (x: number, y: number) => (Math.abs(x) - SHOULDER[0]) * AU[0] + (y - SHOULDER[1]) * AU[1];

const cuirass = new Field([
  ell([0, 1.4, -0.01], [0.156, 0.17, 0.12], 0.05),
  ell([0.077, 1.434, 0.068], [0.097, 0.073, 0.05], 0.02, [0, 20, 12]),
  ell([0, 1.47, -0.018], [0.17, 0.085, 0.098], 0.04),
]);
const chestRegion: Sdf = (x, y, z) => {
  const ax = Math.abs(x);
  const low = 1.334 - 0.026 * Math.exp(-((ax / 0.03) ** 2)) + 0.14 * Math.max(0, ax - 0.07) - y;
  const neck = 0.082 - Math.hypot(x, (y - 1.6) * 0.86);
  const pit = 0.09 - Math.hypot(ax - 0.222, y - 1.497, z * 0.9);
  return smax(smax(low, neck, 0.012), smax(pit, -0.014 - z, 0.012), 0.012);
};

const dorsal = new Field([
  ell([0, 1.41, -0.014], [0.156, 0.165, 0.116], 0.05),
  ell([0.082, 1.45, -0.084], [0.078, 0.092, 0.038], 0.03, [0, -15, -15]),
]);
const backRegion: Sdf = (x, y, z) => {
  const ax = Math.abs(x);
  const low = 1.3 + 0.35 * Math.max(0, ax - 0.03) - y;
  const neck = 0.08 - Math.hypot(x, (y - 1.6) * 0.95);
  const pit = 0.09 - Math.hypot(ax - 0.222, y - 1.497, z * 0.9);
  const spine = 0.007 - ax;
  return smax(smax(smax(low, neck, 0.012), smax(pit, z + 0.026, 0.012), 0.012), spine, 0.008);
};

const abPlate = (yc: number, w: number): Sdf => (x, y, z) => {
  const ax = Math.abs(x);
  const dx = Math.abs(ax - 0.004 - w / 2) - w / 2 + 0.0015;
  const dy = Math.abs(y - yc - 0.12 * ax) - 0.0255;
  return smax(smax(dx, dy, 0.016), 0.02 - z, 0.01);
};
const ab1 = abPlate(1.272, 0.07);
const ab2 = abPlate(1.207, 0.062);

const tasset: Sdf = (x, y, z) => {
  const ax = Math.abs(x);
  const t = clamp((1.03 - y) / 0.1, 0, 1);
  return smax(smax(ax - (0.062 - 0.045 * t), y - 1.032, 0.01), smax(0.925 - y, -z, 0.01), 0.012);
};

const hipRegion: Sdf = (x, y, z) => {
  const ax = Math.abs(x);
  const e = (Math.hypot((y - 0.962) / 0.092, (z - 0.004) / 0.078) - 1) * 0.08;
  return smax(e, 0.1 - ax, 0.012);
};

const thighAngle = (x: number, z: number) => Math.atan2(Math.abs(x) - 0.105, z + 0.002);
const thighRegion: Sdf = (x, y, z) => {
  const th = thighAngle(x, z);
  const side = (Math.abs(th - 0.55) - 1.12) * 0.075;
  const top = y - (0.852 + 0.028 * th);
  const bot = 0.618 + 0.05 * Math.abs(th - 0.35) - y;
  return smax(side, smax(top, bot, 0.012), 0.022);
};

const kneeField = new Field([
  ell([0.11, 0.538, 0.034], [0.05, 0.062, 0.042], 0.02),
  cone([0.11, 0.59, 0.052], [0.11, 0.5, 0.064], 0.01, 0.015, 0.024),
]);
const kneeRegion: Sdf = (_x, y, z) => smax(0.012 - z, y - 0.594, 0.01);

const greaveField = new Field([
  cone([0.11, 0.47, 0.002], [0.115, 0.17, -0.012], 0.0565, 0.0415, 0.02),
  cone([0.115, 0.17, -0.01], [0.117, 0.095, 0.004], 0.0415, 0.052, 0.02),
  cone([0.109, 0.468, 0.048], [0.114, 0.13, 0.024], 0.013, 0.01, 0.026),
]);
const greaveRegion: Sdf = (x, y, z) => {
  const top = y - (0.462 + 0.7 * Math.max(0, Math.abs(Math.abs(x) - 0.11) - 0.012));
  return smax(smax(-0.022 - z, top, 0.014), 0.108 - 0.35 * Math.max(0, z - 0.02) - y, 0.01);
};

const heelRegion: Sdf = (_x, y, z) => smax(smax(z + 0.028, y - 0.088, 0.012), 0.01 - y, 0.006);
const toeRegion: Sdf = (_x, y, z) => smax(0.128 - z + (y - 0.03) * 0.4, 0.01 - y, 0.006);

const gauntletField = new Field([
  cone(AP(0.34, 0, 0), AP(0.54, 0, 0), 0.055, 0.0375, 0.02),
  ell(AP(0.345, 0.004, -0.008), [0.05, 0.06, 0.06], 0.03, ARM),
]);
const gauntletRegion: Sdf = (x, y, z) => {
  const s = armS(x, y);
  const v = armV(x, y);
  const top = 0.332 - 0.25 * Math.max(0, z + 0.02) - s;
  return smax(smax(top + Math.max(0, -v) * 0.25, s - 0.552, 0.008), -1, 0.01);
};
const finField = new Field([
  ell(AP(0.352, 0.056, -0.012), [0.088, 0.017, 0.0085], 0.012, [0, 0, -52]),
  ell(AP(0.42, 0.04, -0.01), [0.06, 0.014, 0.011], 0.012, [0, 0, -45]),
]);

const bicepRegion: Sdf = (x, y, z) => {
  const s = armS(x, y);
  const v = armV(x, y);
  const e = (Math.hypot((s - 0.185) / 0.058, (z + 0.002) / 0.036) - 1) * 0.045;
  return smax(e, 0.004 - v, 0.01);
};

/** A thrown-bowl dome: shell of an ellipsoid, open along `axis`. */
function bowl(c: V3, r: V3, axis: V3, cut: number, thick: number, foot: number): { field: FieldLike; region: Sdf } {
  const l = Math.hypot(...axis);
  const a: V3 = [axis[0] / l, axis[1] / l, axis[2] / l];
  const o = ell(c, r, 0.01, ARM).f;
  const along = (x: number, y: number, z: number) => (x - c[0]) * a[0] + (y - c[1]) * a[1] + (z - c[2]) * a[2];
  const region: Sdf = (x, y, z) => cut - along(x, y, z);
  const top = Math.min(...r) * 0.97;
  const f: Sdf = (x, y, z) => {
    const d = o(x, y, z);
    let q = smax(smax(d, -(d + thick), 0.004), region(x, y, z), 0.007);
    if (foot > 0) {
      const t = along(x, y, z);
      const px = x - c[0] - a[0] * t;
      const py = y - c[1] - a[1] * t;
      const pz = z - c[2] - a[2] * t;
      const rad = Math.hypot(px, py, pz);
      q = smin(q, smax(Math.abs(rad - foot) - 0.0055, Math.abs(t - top - 0.004) - 0.013, 0.005), 0.007);
    }
    return q;
  };
  return { field: { full: f, cull: () => f }, region };
}

const teaBowl = bowl(AP(0.035, 0.006, 0), [0.106, 0.094, 0.104], [0.52, 0.85, 0], -0.012, 0.012, 0.036);
const capA = bowl(AP(0.02, 0.006, 0), [0.092, 0.08, 0.09], [0.45, 0.89, 0], 0.008, 0.011, 0);
const capB = bowl(AP(0.062, 0.004, 0), [0.082, 0.073, 0.081], [0.68, 0.73, 0], 0.012, 0.01, 0);

const maskBase = new Field([
  ell([0, 1.797, 0.001], [0.083, 0.107, 0.102], 0.03),
  ell([0, 1.735, 0.034], [0.061, 0.056, 0.062], 0.035),
  ell([0, 1.692, 0.062], [0.033, 0.021, 0.026], 0.024),
  cone([0.006, 1.823, 0.1025], [0.06, 1.841, 0.07], 0.0115, 0.0055, 0.016),
  cone([0, 1.822, 0.1], [0, 1.774, 0.107], 0.006, 0.0085, 0.016),
  ell([0.05, 1.768, 0.068], [0.026, 0.013, 0.022], 0.016, [0, 25, -26]),
]);
const jawLine: Sdf = (x, y) => {
  const ax = Math.abs(x);
  return Math.abs(y - (1.742 + 0.62 * Math.max(0, ax - 0.012))) - 0.0019;
};
const eyeCut = ell([0.0385, 1.8, 0.108], [0.0262, 0.0066, 0.036], 0.01, [0, 18, 17]).f;
const maskRegion: Sdf = (x, y, z) => {
  const ax = Math.abs(x);
  const back = -0.018 + 0.5 * Math.max(0, 1.76 - y) + 0.25 * Math.max(0, y - 1.86) - z;
  return smax(smax(back, 1.668 - y, 0.012), ax - 0.12, 0.01);
};
const maskField: FieldLike = derive(maskBase, (d, x, y, z) =>
  smax(
    smax(smax(d, maskRegion(x, y, z), 0.008), -eyeCut(Math.abs(x), y, z), 0.004),
    -smax(jawLine(x, y, z), -(d + 0.0045), 0.002),
    0.003,
  ),
);

const capField = new Field([ell([0, 1.8, -0.014], [0.0865, 0.109, 0.107], 0.02)]);
const capRegion: Sdf = (x, y, z) =>
  smax(smax(z + 0.034 - 0.25 * Math.max(0, y - 1.84), 1.742 - y, 0.012), 0.006 - Math.abs(x) - 1, 0.01);

const templeFin = new Field([
  ell([0.0838, 1.812, -0.07], [0.0052, 0.0165, 0.096], 0.012, [17, -3.5, 0]),
  ell([0.0785, 1.798, 0.004], [0.0072, 0.018, 0.036], 0.02, [12, -1, 0]),
]);
const crestSkull = ell([0, 1.8, -0.006], [0.085, 0.109, 0.106], 0.02).f;
const crestField: Sdf = (x, y, z) => {
  const t = ss(0.1, -0.1, z);
  const h = 0.007 + 0.02 * t;
  const d = smax(crestSkull(0, y, z) - h, Math.abs(x) - (0.0062 - 0.002 * t), 0.004);
  return smax(smax(d, 1.822 + 0.02 * t - y, 0.006), -0.125 - z, 0.006);
};
const crest: FieldLike = { full: crestField, cull: () => crestField };

const wrapField: FieldLike = (() => {
  const rings = [
    { y: 1.566, r: 0.104, t: 0.027, tilt: 0.12, ph: 0.3 },
    { y: 1.603, r: 0.09, t: 0.025, tilt: 0.2, ph: 1.9 },
    { y: 1.637, r: 0.077, t: 0.02, tilt: 0.1, ph: 3.4 },
  ];
  const f: Sdf = (x, y, z) => {
    const th = Math.atan2(x, z);
    let d = 1;
    for (const q of rings) {
      const wob = 0.006 * Math.sin(th * 2 + q.ph) + 0.0035 * Math.sin(th * 5 + q.ph * 2);
      const rr = Math.hypot(x / 1.1, (z + 0.012) / 0.98) - q.r;
      const yy = y - q.y + q.tilt * z + wob;
      const fold = 0.0022 * Math.sin(th * 9 + yy * 190 + q.ph);
      d = smin(d, Math.hypot(rr, yy * 1.05) - q.t + fold, 0.009);
    }
    return d * 0.9;
  };
  return { full: f, cull: () => f };
})();

const beltRegion: Sdf = (_x, y) => Math.abs(y - 1.056) - 0.019;
const buckle = new Field([ell([0, 1.056, 0.098], [0.036, 0.034, 0.015], 0.01), cone([0, 1.056, 0.1], [0, 1.056, 0.108], 0.02, 0.018, 0.008)]);

/* ------------------------------------------------------------------ */
/*  Hands                                                              */
/* ------------------------------------------------------------------ */

const palm = new Field([
  box(AP(0.616, 0, 0), [0.052, 0.0185, 0.044], 0.0165, 0.01, ARM),
  ell(AP(0.6, -0.01, 0.028), [0.036, 0.019, 0.021], 0.016, [0, -18, -42]),
  cone(AP(0.555, 0, 0), AP(0.59, 0, 0), 0.027, 0.027, 0.02),
], false);
const handPlate = new Field([
  box(AP(0.62, 0.0185, 0), [0.04, 0.009, 0.039], 0.0085, 0.008, ARM),
  box(AP(0.664, 0.014, 0), [0.0125, 0.0125, 0.0435], 0.009, 0.008, ARM),
], false);

const fingerPieces: Piece[] = [];
FINGERS.forEach((f, i) => {
  const s = [f.s, f.s + f.l[0], f.s + f.l[0] + f.l[1], f.s + f.l[0] + f.l[1] + f.l[2] - 0.008];
  const prims = [0, 1, 2].map((j) =>
    cone(AP(s[j], 0, f.w), AP(s[j + 1], 0, f.w), f.r - j * 0.0007, f.r - (j + 1) * 0.0007, 0.004),
  );
  const c = AP(f.s + 0.05, 0, f.w);
  const w: (S: "L" | "R") => WeightFn = (S) => (x, y) => {
    const t = armS(x, y);
    const a = ss(s[1] - 0.007, s[1] + 0.007, t);
    const b = ss(s[2] - 0.006, s[2] + 0.006, t);
    return [
      [B[`${f.n}1${S}`], 1 - a],
      [B[`${f.n}2${S}`], a * (1 - b)],
      [B[`${f.n}3${S}`], a * b],
    ];
  };
  fingerPieces.push({
    name: f.n, mat: MAT.suit, field: new Field(prims, false), side: "both", weights: w, seed: 0,
    lo: [c[0] - 0.075, c[1] - 0.075, c[2] - 0.018], hi: [c[0] + 0.075, c[1] + 0.075, c[2] + 0.018], h: 0.0042,
    center: c, rad: 0.05,
  });
  for (let j = 0; j < 2; j++) {
    const m = AP((s[j] + s[j + 1]) / 2 + 0.002, 0.0062, f.w);
    fingerPieces.push({
      name: `${f.n}-plate${j}`, mat: MAT.glaze, side: "both", seed: 40 + i + j * 4,
      field: new Field([ell(m, [f.l[j] * 0.44, 0.0082, f.r * 0.98], 0.004, ARM)], false),
      weights: rigid([`${f.n}${j + 1}`, 1]),
      lo: [m[0] - 0.03, m[1] - 0.03, m[2] - 0.016], hi: [m[0] + 0.03, m[1] + 0.03, m[2] + 0.016], h: 0.0042,
      center: m, rad: 0.03,
    });
  }
});
{
  const l = Math.hypot(...THUMB.dir);
  const d = THUMB.dir.map((v) => v / l);
  const at = (t: number) => AP(THUMB.base[0] + d[0] * t, THUMB.base[1] + d[1] * t, THUMB.base[2] + d[2] * t);
  const e = [0, THUMB.l[0], THUMB.l[0] + THUMB.l[1], THUMB.l[0] + THUMB.l[1] + THUMB.l[2] - 0.009];
  const c = at(0.05);
  const b0 = at(0);
  const dirW = [0, 1, 2].map((i) => at(1)[i] - b0[i]);
  fingerPieces.push({
    name: "thumb", mat: MAT.suit, side: "both", seed: 0,
    field: new Field([
      cone(at(-0.005), at(e[1]), 0.0155, 0.0135, 0.006),
      cone(at(e[1]), at(e[2]), 0.0135, 0.0125, 0.004),
      cone(at(e[2]), at(e[3]), 0.0125, 0.011, 0.004),
    ], false),
    weights: (S) => (x, y, z) => {
      const t = (Math.abs(x) - b0[0]) * dirW[0] + (y - b0[1]) * dirW[1] + (z - b0[2]) * dirW[2];
      const a = ss(e[1] - 0.008, e[1] + 0.008, t);
      const q = ss(e[2] - 0.007, e[2] + 0.007, t);
      return [[B["thumb1" + S], 1 - a], [B["thumb2" + S], a * (1 - q)], [B["thumb3" + S], a * q]];
    },
    lo: [c[0] - 0.075, c[1] - 0.075, c[2] - 0.065], hi: [c[0] + 0.075, c[1] + 0.075, c[2] + 0.065], h: 0.0045,
    center: c, rad: 0.05,
  });
}

/* ------------------------------------------------------------------ */
/*  Everything the hero wears                                          */
/* ------------------------------------------------------------------ */

const around = (c: V3, r: number): { lo: V3; hi: V3 } => ({
  lo: [c[0] - r, c[1] - r, c[2] - r],
  hi: [c[0] + r, c[1] + r, c[2] + r],
});

export const PIECES: Piece[] = [
  {
    name: "body", mat: MAT.suit, field: skin, lo: [-0.68, -0.012, -0.175], hi: [0.68, 1.93, 0.25], h: 0.0091,
    side: "C", weights: () => bodyWeights, seed: 0, center: [0, 1.2, 0], rad: 1,
  },
  {
    name: "chest", mat: MAT.glaze, field: shell(cuirass, 0.004, chestRegion), region: chestRegion,
    lo: [-0.2, 1.29, -0.04], hi: [0.2, 1.6, 0.16], h: 0.0062, side: "C",
    weights: rigid(["chest", 1]), seed: 3, center: [0.01, 1.43, 0.1], rad: 0.15, hide: true,
  },
  {
    name: "back", mat: MAT.glaze, field: shell(dorsal, 0.006, backRegion), region: backRegion,
    lo: [-0.2, 1.28, -0.17], hi: [0.2, 1.6, 0.0], h: 0.0066, side: "C",
    weights: rigid(["chest", 1]), seed: 8, center: [0, 1.44, -0.11], rad: 0.15, hide: true,
  },
  {
    name: "ab1", mat: MAT.glaze, field: shell(skin, 0.0095, ab1, 0.008), region: ab1,
    lo: [0, 1.22, 0.02], hi: [0.1, 1.33, 0.14], h: 0.0052, side: "both",
    weights: rigid(["spine2", 0.7], ["chest", 0.3]), seed: 44, center: [0.036, 1.27, 0.1], rad: 0.05, hide: true,
  },
  {
    name: "ab2", mat: MAT.glaze, field: shell(skin, 0.0095, ab2, 0.008), region: ab2,
    lo: [0, 1.16, 0.02], hi: [0.1, 1.26, 0.14], h: 0.0052, side: "both",
    weights: rigid(["spine1", 0.45], ["spine2", 0.55]), seed: 47, center: [0.034, 1.205, 0.1], rad: 0.05, hide: true,
  },
  {
    name: "belt", mat: MAT.cloth, field: shell(skin, 0.013, beltRegion, 0.012), region: beltRegion,
    lo: [-0.19, 1.02, -0.15], hi: [0.19, 1.09, 0.15], h: 0.006, side: "C",
    weights: rigid(["hips", 1]), seed: 0, center: [0, 1.056, 0], rad: 0.15, hide: true,
  },
  {
    name: "buckle", mat: MAT.gold, field: buckle, ...around([0, 1.056, 0.1], 0.045), h: 0.0048, side: "C",
    weights: rigid(["hips", 1]), seed: 0, center: [0, 1.056, 0.1], rad: 0.04,
  },
  {
    name: "tasset", mat: MAT.glaze, field: shell(skin, 0.013, tasset), region: tasset,
    lo: [-0.08, 0.9, 0], hi: [0.08, 1.05, 0.15], h: 0.006, side: "C",
    weights: rigid(["hips", 1]), seed: 21, center: [0, 0.98, 0.1], rad: 0.07, hide: true,
  },
  {
    name: "hip", mat: MAT.glaze, field: shell(skin, 0.014, hipRegion), region: hipRegion,
    lo: [0.07, 0.85, -0.1], hi: [0.22, 1.07, 0.1], h: 0.0062, side: "both",
    weights: rigid(["hips", 0.5], ["thigh", 0.5]), seed: 5, center: [0.15, 0.96, 0], rad: 0.09, hide: true,
  },
  {
    name: "thigh", mat: MAT.glaze, field: shell(skin, 0.011, thighRegion, 0.012), region: thighRegion,
    lo: [0.02, 0.59, -0.09], hi: [0.22, 0.92, 0.13], h: 0.0064, side: "both",
    weights: rigid(["thighTw", 1]), seed: 11, center: [0.13, 0.74, 0.06], rad: 0.13, hide: true,
  },
  {
    name: "knee", mat: MAT.glaze, field: shell(kneeField, 0, kneeRegion), region: kneeRegion,
    ...around([0.11, 0.535, 0.045], 0.075), h: 0.0055, side: "both",
    weights: rigid(["thighTw", 0.45], ["shin", 0.55]), seed: 14, center: [0.11, 0.535, 0.06], rad: 0.06, hide: true,
  },
  {
    name: "greave", mat: MAT.glaze, field: shell(greaveField, 0, greaveRegion), region: greaveRegion,
    lo: [0.03, 0.11, -0.05], hi: [0.19, 0.5, 0.1], h: 0.0062, side: "both",
    weights: rigid(["shin", 1]), seed: 17, center: [0.112, 0.31, 0.04], rad: 0.16, hide: true,
  },
  {
    name: "heel", mat: MAT.glaze, field: shell(skin, 0.008, heelRegion, 0.008), region: heelRegion,
    lo: [0.05, 0, -0.12], hi: [0.18, 0.11, 0], h: 0.006, side: "both",
    weights: rigid(["foot", 1]), seed: 19, center: [0.116, 0.05, -0.07], rad: 0.05, hide: true,
  },
  {
    name: "toe", mat: MAT.glaze, field: shell(skin, 0.008, toeRegion, 0.008), region: toeRegion,
    lo: [0.05, 0, 0.08], hi: [0.2, 0.1, 0.25], h: 0.006, side: "both",
    weights: rigid(["toe", 1]), seed: 23, center: [0.125, 0.04, 0.17], rad: 0.06, hide: true,
  },
  {
    name: "gauntlet", mat: MAT.glaze, field: shell(gauntletField, 0, gauntletRegion, 0.009), region: gauntletRegion,
    ...around(AP(0.44, 0, 0), 0.13), h: 0.0066, side: "both",
    weights: rigid(["foreTw", 1]), seed: 27, center: AP(0.44, 0, 0), rad: 0.12, hide: true,
  },
  {
    name: "fin", mat: MAT.glaze, field: finField, ...around(AP(0.37, 0.055, -0.01), 0.1), h: 0.0048, side: "both",
    weights: rigid(["foreTw", 1]), seed: 31, center: AP(0.36, 0.055, -0.01), rad: 0.08,
  },
  {
    name: "bicep", mat: MAT.glaze, field: shell(skin, 0.009, bicepRegion, 0.008), region: bicepRegion,
    ...around(AP(0.185, 0.03, 0), 0.075), h: 0.0056, side: "both",
    weights: rigid(["armTw", 1]), seed: 33, center: AP(0.185, 0.04, 0), rad: 0.06, hide: true,
  },
  {
    name: "teabowl", mat: MAT.glaze, field: teaBowl.field, region: teaBowl.region,
    ...around(AP(0.04, 0.03, 0), 0.14), h: 0.0064, side: "L",
    weights: rigid(["clav", 0.4], ["arm", 0.6]), seed: 6, center: AP(0.04, 0.06, 0.02), rad: 0.12,
  },
  {
    name: "capA", mat: MAT.glaze, field: capA.field, region: capA.region,
    ...around(AP(0.02, 0.02, 0), 0.12), h: 0.0056, side: "R",
    weights: rigid(["clav", 0.5], ["arm", 0.5]), seed: 9, center: AP(0.02, 0.05, 0), rad: 0.1,
  },
  {
    name: "capB", mat: MAT.glaze, field: capB.field, region: capB.region,
    ...around(AP(0.06, 0.02, 0), 0.12), h: 0.0056, side: "R",
    weights: rigid(["clav", 0.15], ["arm", 0.85]), seed: 12, center: AP(0.06, 0.05, 0), rad: 0.1,
  },
  {
    name: "mask", mat: MAT.glaze, field: maskField, region: maskRegion,
    lo: [-0.115, 1.655, -0.05], hi: [0.115, 1.925, 0.145], h: 0.0046, side: "C",
    weights: rigid(["head", 1]), seed: 2, center: [0.012, 1.79, 0.09], rad: 0.1, hide: true,
  },
  {
    name: "skullcap", mat: MAT.glaze, field: shell(capField, 0, capRegion, 0.008), region: capRegion,
    lo: [-0.11, 1.72, -0.135], hi: [0.11, 1.925, 0.02], h: 0.0062, side: "C",
    weights: rigid(["head", 1]), seed: 15, center: [0, 1.82, -0.09], rad: 0.1, hide: true,
  },
  {
    name: "templeFin", mat: MAT.glaze, field: templeFin, lo: [0.06, 1.75, -0.18], hi: [0.13, 1.87, 0.06], h: 0.0046,
    side: "both", weights: rigid(["head", 1]), seed: 36, center: [0.09, 1.85, -0.03], rad: 0.08,
  },
  {
    name: "crest", mat: MAT.gold, field: crest, lo: [-0.02, 1.8, -0.15], hi: [0.02, 1.955, 0.13], h: 0.0046,
    side: "C", weights: rigid(["head", 1]), seed: 0, center: [0, 1.9, 0], rad: 0.08,
  },
  {
    name: "eye", mat: MAT.eye, field: new Field([ell([0.037, 1.8, 0.083], [0.031, 0.013, 0.011], 0.01, [0, 18, 15])], false),
    ...around([0.037, 1.8, 0.083], 0.036), h: 0.0045, side: "both",
    weights: rigid(["head", 1]), seed: 0, center: [0.037, 1.8, 0.08], rad: 0.03,
  },
  {
    name: "wrap", mat: MAT.cloth, field: wrapField, lo: [-0.16, 1.52, -0.16], hi: [0.16, 1.68, 0.14], h: 0.0076,
    side: "C", seed: 0, center: [0, 1.6, 0], rad: 0.12,
    weights: () => (_x, y) => {
      const n = ss(1.57, 1.66, y) * 0.75;
      return [[B.chest, 1 - n], [B.neck, n]];
    },
  },
  {
    name: "palm", mat: MAT.suit, field: palm, ...around(AP(0.612, 0, 0), 0.085), h: 0.0062, side: "both",
    weights: rigid(["hand", 1]), seed: 0, center: AP(0.61, 0, 0), rad: 0.06,
  },
  {
    name: "handPlate", mat: MAT.glaze, field: handPlate, ...around(AP(0.635, 0.015, 0), 0.07), h: 0.0046, side: "both",
    weights: rigid(["hand", 1]), seed: 38, center: AP(0.63, 0.02, 0), rad: 0.05,
  },
  ...fingerPieces,
];

