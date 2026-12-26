/** Full screen and landscape, as far as each browser will allow. */

type Doc = Document & { webkitFullscreenElement?: Element; webkitFullscreenEnabled?: boolean };
type El = HTMLElement & { webkitRequestFullscreen?: () => void };

export const isFullscreen = () => !!(document.fullscreenElement || (document as Doc).webkitFullscreenElement);
export const canFullscreen = () => {
  const el = document.documentElement as El;
  return !!(el.requestFullscreen || el.webkitRequestFullscreen) && (document.fullscreenEnabled ?? (document as Doc).webkitFullscreenEnabled ?? false);
};
export const isStandalone = () =>
  window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
/**
 * Whether to show the on-screen pads.
 *
 * `(pointer: coarse)` alone is not reliable: some iOS builds answer `fine`
 * while a finger is what is actually touching the glass, which left phones
 * with no controls at all. Any of these signals is enough, and a touch
 * pointerdown flips the game to touch mode at runtime regardless.
 */
export const isTouch = () => {
  if (typeof window === "undefined") return false;
  const mq = (q: string) => window.matchMedia?.(q).matches ?? false;
  if (mq("(pointer: coarse)") || mq("(hover: none)") || mq("(any-pointer: coarse)")) return true;
  if ((navigator.maxTouchPoints ?? 0) > 0) return true;
  if ("ontouchstart" in window) return true;
  // last resort: the UA string. iPadOS 13+ claims to be a Mac, but it still
  // reports touch points above, so this only catches odd embedded webviews.
  return /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent);
};

/** Keep the screen from dimming mid-fight (a gamepad does not count as touching it). */
export async function stayAwake() {
  try {
    await (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<unknown> } }).wakeLock?.request("screen");
  } catch {
    /* not allowed here */
  }
}

export async function goFullscreen(): Promise<boolean> {
  const el = document.documentElement as El;
  try {
    if (!isFullscreen()) {
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: "hide" });
      else el.webkitRequestFullscreen?.();
    }
  } catch {
    return false;
  }
  try {
    if (isTouch()) await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.("landscape");
  } catch {
    /* rotation is handled in CSS instead */
  }
  return isFullscreen();
}
