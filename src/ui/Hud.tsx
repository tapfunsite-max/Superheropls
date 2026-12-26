import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { Game } from "../game/game";
import { Pads, Surface, type ToStage } from "./Touch";
import { PowerWheel } from "./PowerWheel";

interface Props {
  game: Game;
  wheel: boolean;
  camView: string;
  toStage: ToStage;
  touch: boolean;
  padHost: HTMLDivElement | null;
  stageW: number;
  scale: number;
  onPause: () => void;
  onPower: () => void;
  setCam: (v: string) => void;
}

const restart = (el: HTMLElement, cls: string) => {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
};

/** Everything on screen during a fight. Values are written straight to the DOM at 30 Hz. */
export function Hud({ game, toStage, touch, padHost, stageW, scale, onPause, wheel, camView, onPower, setCam }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const padLayer = useRef<HTMLDivElement>(null);
  const hp = useRef<HTMLDivElement>(null);
  const hpLag = useRef<HTMLDivElement>(null);
  const meter = useRef<HTMLDivElement>(null);
  const ember = useRef<HTMLDivElement>(null);
  const rageBar = useRef<HTMLDivElement>(null);
  const rageBox = useRef<HTMLDivElement>(null);
  const powerBtn = useRef<HTMLButtonElement>(null);
  const wheelEmber = useRef<HTMLSpanElement>(null);
  const wheelSlot = useRef<HTMLButtonElement>(null);
  const wheelLabel = useRef<HTMLSpanElement>(null);
  const wave = useRef<HTMLSpanElement>(null);
  const left = useRef<HTMLSpanElement>(null);
  const score = useRef<HTMLSpanElement>(null);
  const combo = useRef<HTMLDivElement>(null);
  const comboN = useRef<HTMLSpanElement>(null);
  const comboBar = useRef<HTMLDivElement>(null);
  const rank = useRef<HTMLSpanElement>(null);
  const bossBox = useRef<HTMLDivElement>(null);
  const boss = useRef<HTMLDivElement>(null);
  const fps = useRef<HTMLSpanElement>(null);
  const skill = useRef<HTMLSpanElement>(null);
  const sup = useRef<HTMLSpanElement>(null);
  const move = useRef<HTMLParagraphElement>(null);
  const banner = useRef<HTMLDivElement>(null);
  const bannerT = useRef<HTMLParagraphElement>(null);
  const bannerS = useRef<HTMLParagraphElement>(null);
  const tiny = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let lastCombo = -1;
    let lastRank = "";
    game.onHud = (h) => {
      const set = (el: HTMLElement | null, t: string) => {
        if (el && el.textContent !== t) el.textContent = t;
      };
      if (hp.current) hp.current.style.transform = `scaleX(${Math.max(0, h.hp)})`;
      if (hpLag.current) hpLag.current.style.transform = `scaleX(${Math.max(0, h.hp)})`;
      const emberReady = h.ember >= 1;
      if (ember.current) {
        ember.current.style.transform = `scaleX(${Math.max(0, Math.min(1, h.ember))})`;
        ember.current.dataset.full = emberReady ? "1" : "";
      }
      if (powerBtn.current) powerBtn.current.dataset.ready = emberReady ? "1" : "";
      if (rageBox.current) rageBox.current.style.display = h.rage > 0 ? "" : "none";
      if (rageBar.current) rageBar.current.style.transform = `scaleX(${Math.max(0, Math.min(1, h.rage))})`;
      if (wheelEmber.current) wheelEmber.current.style.setProperty("--fill", `${Math.round(Math.min(1, h.ember) * 100)}%`);
      if (wheelSlot.current) {
        wheelSlot.current.dataset.ready = emberReady ? "1" : "";
        wheelSlot.current.classList.toggle("lit", emberReady);
      }
      if (wheelLabel.current) set(wheelLabel.current, emberReady ? "Fiery Rage" : `${Math.round(h.ember * 100)}% Ember`);
      if (meter.current) {
        meter.current.style.transform = `scaleX(${h.overdrive > 0 ? h.overdrive : h.meter})`;
        meter.current.dataset.full = h.meter >= 1 || h.overdrive > 0 ? "1" : "";
      }
      root.current?.toggleAttribute("data-cine", h.cine);
      root.current?.toggleAttribute("data-rage", h.rage > 0);
      padLayer.current?.toggleAttribute("data-rage", h.rage > 0);
      set(wave.current, h.wave ? `Wave ${h.wave}` : "");
      set(left.current, h.wave && h.left ? `${h.left} left` : "");
      set(score.current, h.score.toLocaleString());
      if (combo.current) combo.current.style.opacity = h.combo > 1 ? "1" : "0";
      if (h.combo !== lastCombo && comboN.current) {
        lastCombo = h.combo;
        if (h.combo > 1) {
          comboN.current.textContent = String(h.combo);
          restart(comboN.current, "bump");
        }
      }
      if (h.rank !== lastRank && rank.current) {
        lastRank = h.rank;
        rank.current.textContent = h.rank;
        restart(rank.current, "bump");
      }
      if (comboBar.current) comboBar.current.style.transform = `scaleX(${Math.max(0, h.comboT)})`;
      if (bossBox.current) bossBox.current.style.display = h.boss >= 0 ? "" : "none";
      if (boss.current) boss.current.style.transform = `scaleX(${Math.max(0, h.boss)})`;
      set(fps.current, game.settings.showFps ? `${h.fps.toFixed(0)} fps · ${h.pixels}${h.tier > 0 ? " · auto−" + h.tier : ""}` : "");
      if (skill.current) {
        skill.current.style.transform = `scaleY(${h.skill > 0 ? 1 - h.skill : 0})`;
        skill.current.parentElement!.dataset.ready = h.skill <= 0 ? "1" : "";
      }
      if (sup.current) {
        sup.current.style.transform = `scaleY(${h.meter})`;
        sup.current.parentElement!.dataset.ready = h.meter >= 1 ? "1" : "";
      }
    };
    game.onCallout = (c) => {
      if (c.kind === "move") {
        if (move.current) {
          move.current.textContent = c.text;
          restart(move.current, "move-in");
        }
        return;
      }
      if (c.kind === "tiny") {
        if (tiny.current) {
          tiny.current.textContent = c.text;
          restart(tiny.current, "tiny-in");
        }
        return;
      }
      if (!banner.current || !bannerT.current || !bannerS.current) return;
      bannerT.current.textContent = c.text;
      bannerS.current.textContent = c.sub ?? "";
      banner.current.dataset.kind = c.kind;
      restart(banner.current, "banner-in");
    };
    return () => {
      game.onHud = () => {};
      game.onCallout = () => {};
    };
  }, [game]);

  return (
    <div ref={root} data-wheel={wheel ? "1" : undefined} className="hud absolute inset-0">
      <Surface game={game} toStage={toStage} stageW={stageW} />

      <div className="hud-safe pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3">
        <div className="w-[min(32%,300px)]">
          <div className="bar h-3.5">
            <div ref={hpLag} className="bar-fill bg-[#f3ead9b3] transition-transform delay-200 duration-500" />
            <div ref={hp} className="bar-fill bg-gradient-to-r from-[#d43a22] to-[#ff7a3c]" />
          </div>
          <div className="bar mt-1.5 h-2">
            <div ref={meter} className="bar-fill meter" />
          </div>
          <div className="bar mt-1 h-2">
            <div ref={ember} className="bar-fill ember" />
          </div>
          <div ref={rageBox} className="mt-1.5" style={{ display: "none" }}>
            <p className="font-display text-sm font-bold leading-none tracking-widest text-[#ff8a3c]">FIERY RAGE</p>
            <div className="bar mt-1 h-1.5">
              <div ref={rageBar} className="bar-fill bg-gradient-to-r from-[#ff5a12] to-[#ffd08a]" />
            </div>
          </div>
          <p className="mt-1.5 flex gap-3 text-[13px] leading-none text-[#f3ead9d9] [text-shadow:0_1px_4px_#000]">
            <span ref={fps} className="tabular-nums" />
          </p>
        </div>
        <div className="flex flex-col items-center [text-shadow:0_2px_10px_rgb(0_0_0/.8)]">
          <p className="flex items-baseline gap-2.5 whitespace-nowrap font-display text-xl font-extrabold leading-none">
            <span ref={wave} />
            <span ref={left} className="text-sm font-semibold text-[#f3ead9b3]" />
          </p>
          <div ref={bossBox} className="mt-2 w-[min(34vw,320px)]" style={{ display: "none" }}>
            <div className="bar h-2.5">
              <div ref={boss} className="bar-fill bg-gradient-to-r from-[#8c1d14] to-[#e0502a]" />
            </div>
          </div>
        </div>
        <div className="flex w-[min(32%,300px)] items-start justify-end gap-2">
          <span ref={score} className="pt-1 font-display text-2xl font-extrabold leading-none tabular-nums [text-shadow:0_2px_10px_rgb(0_0_0/.8)]" />
          <div className="pointer-events-auto flex flex-col gap-2">
            <button
              type="button"
              className="chip-cam"
              onPointerUp={(e) => {
                e.stopPropagation();
                setCam(game.cycleCam());
              }}
              onClick={(e) => e.detail === 0 && setCam(game.cycleCam())}
              title="Camera (C)"
            >
              {camView}
            </button>
            <button
              ref={powerBtn}
              type="button"
              className="chip-cam chip-power"
              data-ready={game.canRage ? "1" : ""}
              onPointerUp={(e) => {
                e.stopPropagation();
                onPower();
              }}
              onClick={(e) => e.detail === 0 && onPower()}
              title="Powers (Tab)"
            >
              POWER
            </button>
          </div>
          <button
            type="button"
            aria-label="Pause"
            onPointerUp={(e) => {
              e.stopPropagation();
              onPause();
            }}
            onClick={(e) => e.detail === 0 && onPause()}
            className="pointer-events-auto -mt-1 flex h-11 w-11 items-center justify-center gap-1.5 bg-[#0d090c8c] [-webkit-clip-path:polygon(18%_0,100%_0,82%_100%,0_100%)] [clip-path:polygon(18%_0,100%_0,82%_100%,0_100%)]"
          >
            <span className="h-4 w-1 bg-slip" />
            <span className="h-4 w-1 bg-slip" />
          </button>
        </div>
      </div>

      <div ref={combo} className="pointer-events-none absolute right-[max(1.2rem,env(safe-area-inset-right))] top-[18%] text-right opacity-0 transition-opacity [text-shadow:0_3px_14px_rgb(0_0_0/.85)]">
        <p className="flex items-baseline justify-end gap-2 font-display font-black leading-none">
          <span ref={rank} className="text-3xl text-leaf" />
          <span ref={comboN} className="inline-block text-6xl" />
        </p>
        <p className="font-display text-lg font-bold leading-none text-[#f3ead9cc]">hit combo</p>
        <div ref={comboBar} className="ml-auto mt-1.5 h-[3px] w-24 origin-right bg-leaf" />
      </div>

      <p ref={tiny} aria-hidden className="tiny-callout pointer-events-none absolute bottom-20 left-3 font-display text-[10px] font-extrabold tracking-[0.24em] text-[#7ff2c0] opacity-0 [text-shadow:0_2px_10px_#000]" />

      <p ref={move} className="move-label pointer-events-none absolute left-[max(1.2rem,env(safe-area-inset-left))] top-[21%] font-display text-3xl font-black leading-none opacity-0 [text-shadow:0_3px_14px_rgb(0_0_0/.85)]" />

      <p ref={tiny} className="tiny-callout pointer-events-none absolute bottom-20 left-3 font-display text-[10px] font-extrabold tracking-[0.24em] text-[#7ff2c0] opacity-0 [text-shadow:0_2px_10px_#000]" />

      <div ref={banner} className="banner pointer-events-none absolute inset-x-0 top-[19%] text-center opacity-0">
        <p ref={bannerT} className="banner-t font-display font-black leading-none" />
        <p ref={bannerS} className="mt-1 text-base text-[#f3ead9e6]" />
      </div>

      {wheel && (
        <PowerWheel
          game={game}
          ember={wheelEmber}
          slot={wheelSlot}
          label={wheelLabel}
          onClose={() => game.setWheel(false)}
        />
      )}

      {touch ? (
        // Portalled out of this rotated stage into App's .touch-layer, which
        // sits inside <main> but outside the transform/containment. Same
        // compositing root as the canvas, so an iOS re-composite keeps it.
        padHost &&
        createPortal(
          <div ref={padLayer} className="pad-mount" data-hidden={wheel ? "1" : undefined}>
            <Pads game={game} skillRef={skill} superRef={sup} scale={scale} />
          </div>,
          padHost
        )
      ) : (
        <p className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-[13px] leading-relaxed text-[#f3ead9bf] [text-shadow:0_1px_5px_#000]">
          WASD move · J or click: strike (hold to charge) · K or right-click: heavy · Space jump · Shift dash · U guard · E <span className="relative inline-block px-1"><span ref={skill} className="pad-fill" />skill</span> · Q <span className="relative inline-block px-1"><span ref={sup} className="pad-fill" />super</span> · Tab powers · C camera · Esc pause
        </p>
      )}
    </div>
  );
}
