import { useCallback, useEffect, useRef, useState } from "react";
import type { Game, Phase } from "./game/game";
import type { Settings } from "./game/settings";
import { canFullscreen, goFullscreen, isFullscreen, isStandalone, isTouch, stayAwake } from "./ui/fullscreen";
import { Hud } from "./ui/Hud";
import { Loader } from "./ui/Loader";
import { MoveList } from "./ui/Moves";
import { SettingsPanel } from "./ui/Settings";

const readBest = () => {
  try {
    return Number(localStorage.getItem("celadon.best") ?? 0);
  } catch {
    return 0;
  }
};

const recordBest = (score: number) => {
  if (score <= readBest()) return;
  try {
    localStorage.setItem("celadon.best", String(score));
  } catch {
    /* storage unavailable */
  }
};

function useViewport() {
  const read = () => ({ w: window.innerWidth, h: window.innerHeight });
  const [v, set] = useState(read);
  useEffect(() => {
    const on = () => set(read());
    window.addEventListener("resize", on);
    window.addEventListener("orientationchange", on);
    return () => {
      window.removeEventListener("resize", on);
      window.removeEventListener("orientationchange", on);
    };
  }, []);
  return v;
}

/**
 * On-device readout for the pads. `?debug=1`. Reports the pad's real geometry,
 * its computed visibility and — crucially — which element actually sits on top
 * of its centre, which tells us whether it is hidden or merely covered.
 */
function DebugBar({ game, touch, view, rotated }: { game: Game; touch: boolean; view: { w: number; h: number }; rotated: boolean }) {
  const [txt, setTxt] = useState("");
  useEffect(() => {
    const id = window.setInterval(() => {
      const el = document.querySelector<HTMLElement>(".pad-strike");
      const cs = el ? getComputedStyle(el) : null;
      const r = el ? el.getBoundingClientRect() : null;
      const top = r && r.width > 0 ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
      const name = (n: Element | null) => (n ? `${n.tagName.toLowerCase()}${n.className ? "." + String(n.className).split(" ")[0] : ""}` : "none");
      setTxt(
        [
          `touch=${touch} phase=${game.phase} wheel=${game.wheel ? 1 : 0} ${view.w}x${view.h}${rotated ? " rot" : ""}`,
          el && r && cs
            ? `pad ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} op=${cs.opacity} vis=${cs.visibility} z=${cs.zIndex}`
            : "pad: MISSING from DOM",
          `onTop=${name(top)} layer=${name(document.querySelector(".touch-layer"))}`,
        ].join("\n"),
      );
    }, 400);
    return () => window.clearInterval(id);
  }, [game, touch, view, rotated]);
  return (
    <pre className="pointer-events-none fixed bottom-1 left-1 z-[2147483001] m-0 whitespace-pre rounded bg-black/85 px-2 py-1 font-mono text-[10px] leading-tight text-white">
      {txt}
    </pre>
  );
}

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const numbers = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const engineRef = useRef<Game | null>(null);
  const [load, setLoad] = useState({ f: 0, stage: 0 });
  const [phase, setPhase] = useState<Phase>("loading");
  const [failed, setFailed] = useState(false);
  const [panel, setPanel] = useState<"moves" | "settings" | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [pixels, setPixels] = useState("");
  // ?touch=1 forces the on-screen pads on, ?touch=0 hides them: a way to check
  // the pads independently of pointer detection on a device we cannot inspect.
  const forced = new URLSearchParams(window.location.search).get("touch");
  const debug = new URLSearchParams(window.location.search).get("debug") === "1";
  const [touch, setTouch] = useState(() => (forced === null ? isTouch() : forced === "1"));
  const [best, setBest] = useState(readBest);
  const [gate, setGate] = useState(false);
  const wantsFull = useRef(false);
  const [wheel, setWheel] = useState(false);
  const [padHost, setPadHost] = useState<HTMLDivElement | null>(null);
  const [camView, setCamView] = useState("Chase");
  const view = useViewport();

  // Phones are always shown in landscape, rotating the stage when the device will not.
  const rotated = touch && view.h > view.w;
  const sw = rotated ? view.h : view.w;
  const sh = rotated ? view.w : view.h;
  const scale = Math.max(0.78, Math.min(1.25, sh / 400));
  const stageW = rotated ? view.h : view.w;
  const toStage = useCallback((x: number, y: number): [number, number] => (rotated ? [y, window.innerWidth - x] : [x, y]), [rotated]);

  const toggleWheel = useCallback(() => {
    const e = engineRef.current;
    if (!e || e.phase !== "fight") return;
    e.setWheel(!e.wheel);
    e.foley.ui();
  }, []);

  useEffect(() => {
    let dead = false;
    let made: Game | null = null;
    const canvas = document.createElement("canvas");
    canvas.className = "absolute inset-0 h-full w-full touch-none";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Arena combat: a porcelain hero mended in gold fights clay sentinels in a stone circle on a windswept plain");
    host.current?.appendChild(canvas);
    let watch: ResizeObserver | null = null;
    (async () => {
      try {
        const { Game } = await import("./game/game");
        if (dead) return;
        const g = (made = new Game(canvas, numbers.current!));
        g.onPhase = (p) => {
          setPhase(p);
          if (p !== "fight") setWheel(false);
          if (p === "over") {
            const s = g.result.score;
            recordBest(s);
            setBest((b) => Math.max(b, s));
          }
        };
        await g.init((f, s) => !dead && setLoad({ f, stage: s }));
        if (dead) return;
        watch = new ResizeObserver(() => window.dispatchEvent(new Event("celadon:resize")));
        watch.observe(canvas);
        window.addEventListener("celadon:resize", g.resize);
        engineRef.current = g;
        setGame(g);
        setSettings(g.settings);
        (window as unknown as { celadon: Game }).celadon = g;
        g.start();
      } catch (err) {
        console.error(err);
        if (!dead) setFailed(true);
      }
    })();
    return () => {
      dead = true;
      watch?.disconnect();
      if (made) window.removeEventListener("celadon:resize", made.resize);
      made?.dispose();
      canvas.remove();
    };
  }, []);

  useEffect(() => {
    if (!game) return;
    game.onWheel = (on) => setWheel(on);
    game.input.onPower = () => toggleWheel();
    game.input.onCam = () => setCamView(game.cycleCam());
    game.input.onPause = () => {
      if (game.wheel) {
        game.setWheel(false);
        setWheel(false);
        return;
      }
      if (game.phase === "fight") game.pause();
      // the return-to-full-screen prompt has to be answered with its button
      else if (game.phase === "paused" && !(wantsFull.current && !isFullscreen())) {
        setPanel(null);
        game.resume();
      }
    };
    const fsChange = () => {
      if (!isFullscreen() && wantsFull.current) {
        game.pause();
        setGate(true);
      } else setGate(false);
    };
    const firstTouch = (e: PointerEvent) => {
      if (e.pointerType === "touch") setTouch(true);
    };
    document.addEventListener("fullscreenchange", fsChange);
    document.addEventListener("webkitfullscreenchange", fsChange);
    window.addEventListener("pointerdown", firstTouch);
    return () => {
      document.removeEventListener("fullscreenchange", fsChange);
      document.removeEventListener("webkitfullscreenchange", fsChange);
      window.removeEventListener("pointerdown", firstTouch);
    };
  }, [game, toggleWheel]);

  /** A run abandoned from the pause menu still counts. */
  const keepScore = () => {
    if (!game) return;
    const s = game.result.score;
    recordBest(s);
    setBest((b) => Math.max(b, s));
  };

  /** Every way into the fight goes through here: full screen first, then play. */
  const enter = async (how: "start" | "resume") => {
    if (!game) return;
    void game.foley.enable(true);
    game.foley.ui();
    if (canFullscreen()) wantsFull.current = (await goFullscreen()) || wantsFull.current;
    void stayAwake();
    if (how === "start") keepScore();
    setGate(false);
    setPanel(null);
    if (how === "start") game.startFight();
    else game.resume();
  };
  const click = (fn: () => void) => () => {
    game?.foley.ui();
    fn();
  };
  const open = (p: "moves" | "settings") =>
    click(() => {
      if (game) {
        const s = game.settings;
        setSettings(s);
        setTimeout(() => setPixels(game.pixels), 50);
      }
      setPanel(p);
    });
  const change = (s: Settings) => {
    game?.apply(s);
    setSettings(s);
    if (game) setPixels(game.pixels);
  };

  const hint = !canFullscreen()
    ? isStandalone()
      ? ""
      : /iPhone|iPod/.test(navigator.userAgent)
        ? "For full screen on iPhone, tap Share, then Add to Home Screen."
        : "Full screen is blocked in this frame. Open the page directly to use it."
    : "Starts in full screen.";
  const result = game?.result;
  /** the pads belong to the fight only: never over a menu or a panel */
  const padsVisible = phase === "fight" && !panel;

  return (
    <main className="fixed inset-0 select-none overflow-hidden bg-soot font-sans" onContextMenu={(e) => e.preventDefault()}>
      <div
        className="absolute left-0 top-0 overflow-hidden"
        style={rotated ? { width: sw, height: sh, transformOrigin: "top left", transform: `translateX(${view.w}px) rotate(90deg)` } : { width: "100%", height: "100%" }}
      >
        <div ref={host} className="absolute inset-0" />
      </div>

      {/*
        Every visible piece of UI lives in this layer, never inside the stage.
        The renderer is created with an opaque canvas (alpha defaults to false),
        and iOS promotes an opaque WebGL canvas above sibling DOM in the same
        stacking context: anything placed inside the stage paints behind the
        canvas and never appears. A fixed layer with its own compositor layer
        and a high z-index does paint, so all of the interface goes here.
      */}
      <div className="ui-layer">
        {/* Damage numbers are positioned in stage space, so this mirrors the
            stage transform while living in the layer that actually paints. */}
        <div
          ref={numbers}
          className="pointer-events-none absolute left-0 top-0 overflow-hidden"
          style={rotated ? { width: sw, height: sh, transformOrigin: "top left", transform: `translateX(${view.w}px) rotate(90deg)` } : { width: "100%", height: "100%" }}
        />

        {phase === "loading" && <Loader progress={load.f} stage={load.stage} failed={failed} />}

        {game && (phase === "fight" || phase === "paused") && (
          <Hud
            game={game}
            toStage={toStage}
            touch={touch}
            padHost={padHost}
            stageW={stageW}
            scale={scale}
            wheel={wheel}
            camView={camView}
            onPower={() => toggleWheel()}
            setCam={(v) => setCamView(v)}
            onPause={() => {
              if (wheel) {
                game.setWheel(false);
                setWheel(false);
              }
              game.pause();
            }}
          />
        )}

        {game && phase === "title" && !panel && (
          <div className="screen-safe absolute inset-0 flex flex-col justify-end bg-gradient-to-r from-[#0d090cd9] via-[#0d090c40] to-transparent min-[576px]:justify-center">
            <h1 className="font-display text-[clamp(3.2rem,10.5vh,8rem)] font-black leading-[0.82] tracking-tight">Celadon</h1>
            <p className="mt-2 max-w-sm text-base leading-snug text-[#f3ead9d9]">Shattered once. Mended in gold. Hold the stone circle against the Hollows.</p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button type="button" className="btn-main" onClick={() => void enter("start")}>
                Fight
              </button>
              <button type="button" className="btn" onClick={open("moves")}>
                Moves
              </button>
              <button type="button" className="btn" onClick={open("settings")}>
                Graphics
              </button>
            </div>
            <p className="mt-3 text-sm text-[#f3ead9a6]">
              {best > 0 && <span className="mr-3 text-leaf">Best {best.toLocaleString()}</span>}
              {hint}
            </p>
          </div>
        )}

        {game && phase === "paused" && !panel && (
          <div className="screen-safe absolute inset-0 flex flex-col items-center justify-center bg-[#0d090cb3]">
            <h2 className="font-display text-6xl font-black leading-none">Paused</h2>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button type="button" className="btn-main" onClick={() => void enter("resume")}>
                {gate ? "Return to full screen" : "Resume"}
              </button>
              <button type="button" className="btn" onClick={open("moves")}>
                Moves
              </button>
              <button type="button" className="btn" onClick={open("settings")}>
                Graphics
              </button>
              <button type="button" className="btn" onClick={() => void enter("start")}>
                Restart
              </button>
              <button
                type="button"
                className="btn"
                onClick={click(() => {
                  wantsFull.current = false;
                  setGate(false);
                  keepScore();
                  game.quit();
                })}
              >
                Main menu
              </button>
            </div>
          </div>
        )}

        {game && phase === "over" && result && !panel && (
          <div className="screen-safe fade-in absolute inset-0 flex flex-col items-center justify-center bg-[#0d090ca6]">
            <h2 className="font-display text-6xl font-black leading-none">Shattered</h2>
            <p className="mt-2 text-[#f3ead9cc]">Every break can be mended. Go again.</p>
            <dl className="mt-5 flex gap-8 text-center">
              {[
                ["Wave", result.wave],
                ["Score", result.score.toLocaleString()],
                ["Best combo", result.maxCombo],
                ["Broken", result.kills],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="text-sm text-[#f3ead999]">{k}</dt>
                  <dd className="font-display text-3xl font-extrabold leading-tight text-leaf">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-6 flex gap-3">
              <button type="button" className="btn-main" onClick={() => void enter("start")}>
                Fight again
              </button>
              <button
                type="button"
                className="btn"
                onClick={click(() => {
                  wantsFull.current = false;
                  game.quit();
                })}
              >
                Main menu
              </button>
            </div>
          </div>
        )}

        {game && panel && settings && (
          <div className="sheet absolute inset-0 flex justify-center" onClick={() => setPanel(null)}>
            <div
              className="sheet-card fade-in relative flex min-h-0 w-full flex-col overflow-hidden border border-[#f3ead929] bg-[#15100ff2] shadow-[0_24px_70px_rgba(0,0,0,.65)] min-[900px]:max-w-[52rem]"
              role="dialog"
              aria-modal="true"
              aria-label={panel === "moves" ? "Moves" : "Graphics and sound"}
              onClick={(e) => e.stopPropagation()}
            >
              <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#f3ead91f] px-4 py-3">
                <h2 className="font-display text-2xl font-black leading-none">{panel === "moves" ? "Moves" : "Graphics and sound"}</h2>
                <button type="button" className="btn !min-h-10 !py-1" onClick={click(() => setPanel(null))}>
                  Done
                </button>
              </header>
              <div className="min-h-0 flex-1 touch-auto overflow-y-auto overscroll-contain px-4 py-3">
                {panel === "moves" ? (
                  <MoveList />
                ) : (
                  <SettingsPanel
                    settings={settings}
                    pixels={pixels || game.pixels}
                    onChange={change}
                    onResetPerf={() => {
                      game.resetPerfMemory();
                      game.foley.ui();
                    }}
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* The touch pads sit above the UI layer so they stay tappable. */}
      <div
        ref={setPadHost}
        className={`touch-layer${debug ? " touch-layer-debug" : ""}`}
        data-hidden={padsVisible ? undefined : "1"}
      />

      {debug && game && <DebugBar game={game} touch={touch} view={view} rotated={rotated} />}
    </main>
  );
}
