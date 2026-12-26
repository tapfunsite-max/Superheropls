import type { PostSettings } from "../render/post";

export interface Settings extends PostSettings {
  resolution: "native" | "high" | "medium" | "low";
  dynamicRes: boolean;
  shadows: 0 | 1024 | 2048;
  /** how often the shadow map is redrawn, in frames */
  shadowEvery: 1 | 2 | 3;
  /** let the game trade invisible detail for frame rate */
  adaptive: boolean;
  /** grass blade density, relative */
  grass: number;
  fpsCap: 0 | 30 | 60;
  showFps: boolean;
  shake: number;
  numbers: boolean;
  vibration: boolean;
  sfx: number;
  music: number;
}

/** High-fidelity default that keeps every visual feature while staying fast on mobile GPUs. */
export const ULTRA: Settings = {
  resolution: "high", dynamicRes: false, msaa: 2, aa: "fxaa", bloom: 1, motionBlur: 0.5, ao: true, shafts: true, dof: true,
  chroma: true, grain: true, sharpen: true, atmosphere: true, shadows: 2048, shadowEvery: 1, adaptive: true, grass: 1, fpsCap: 60, showFps: false,
  shake: 1, numbers: true, vibration: true, sfx: 0.9, music: 0.6,
};

export const PRESETS: Record<"ultra" | "balanced" | "battery", Partial<Settings>> = {
  ultra: { resolution: "high", msaa: 2, aa: "fxaa", bloom: 1, motionBlur: 0.5, ao: true, shafts: true, dof: true, sharpen: true, atmosphere: true, shadows: 2048, shadowEvery: 1, grass: 1, fpsCap: 60 },
  balanced: { resolution: "medium", msaa: 0, aa: "fxaa", bloom: 1, motionBlur: 0.5, ao: true, shafts: true, dof: false, sharpen: true, atmosphere: true, shadows: 1024, shadowEvery: 2, grass: 0.75, fpsCap: 60 },
  // Battery unlocks both the single-pass output AND depth-free scene rendering on mobile tile GPUs!
  battery: { resolution: "low", msaa: 0, aa: "off", bloom: 1, motionBlur: 0, ao: false, shafts: false, dof: false, sharpen: false, atmosphere: false, shadows: 1024, shadowEvery: 3, grass: 0.5, fpsCap: 60 },
};

const KEY = "celadon.settings.v4";

export function loadSettings(): Settings {
  const calm = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const base: Settings = { ...ULTRA, ...(calm ? { shake: 0, motionBlur: 0 } : {}) };
  try {
    return { ...base, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>) };
  } catch {
    return base;
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode or sandboxed frame: settings last for this visit */
  }
}

export const PIXEL_RATIO: Record<Settings["resolution"], number> = { native: 4, high: 2, medium: 1.5, low: 1 };

/* ------------------------------------------------------------------ */
/*  Performance memory: the game learns this device once, then starts  */
/*  every later session already dialed in instead of running hot and   */
/*  being stepped down in front of the player.                          */
/* ------------------------------------------------------------------ */

export interface PerfProfile {
  /** adaptive quality tier this device settled on */
  tier: number;
  /** dynamic resolution scale it settled on */
  dyn: number;
  /** sustained average fps measured */
  fps: number;
  px: number;
  ua: string;
  ts: number;
}

const PERF_KEY = "celadon.perf.v1";

export function loadPerf(): PerfProfile | null {
  try {
    const p = JSON.parse(localStorage.getItem(PERF_KEY) ?? "null") as PerfProfile | null;
    if (!p || p.ua !== navigator.userAgent || Date.now() - p.ts > 1000 * 60 * 60 * 24 * 30) return null;
    return p;
  } catch {
    return null;
  }
}

export function savePerf(p: PerfProfile) {
  try {
    localStorage.setItem(PERF_KEY, JSON.stringify(p));
  } catch {
    /* unavailable */
  }
}

export function clearPerf() {
  try {
    localStorage.removeItem(PERF_KEY);
  } catch {
    /* unavailable */
  }
}
