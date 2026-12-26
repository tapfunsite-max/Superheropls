import { useEffect, useRef, type PointerEvent as PE, type RefObject } from "react";
import type { Game } from "../game/game";
import type { Button } from "../game/moves";
import { cn } from "../utils/cn";

/** Maps a pointer position into the (possibly rotated) stage. */
export type ToStage = (x: number, y: number) => [number, number];

const STICK_R = 54;

/** Left side: floating thumbstick. Right side: drag to look, click to strike. */
export function Surface({ game, toStage }: { game: Game; toStage: ToStage }) {
  const base = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const stick = useRef<{ id: number; x: number; y: number } | null>(null);
  const look = useRef<{ id: number; x: number; y: number; moved: number; button: number; mouse: boolean } | null>(null);

  const drop = (id: number) => {
    if (stick.current?.id === id) {
      stick.current = null;
      game.input.setStick(0, 0);
      if (base.current) base.current.style.opacity = "";
      if (knob.current) knob.current.style.transform = "";
      if (base.current) base.current.style.left = base.current.style.top = "";
    }
    if (look.current?.id === id) look.current = null;
  };
  useEffect(() => () => game.input.setStick(0, 0), [game]);

  const down = (e: PE<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = toStage(e.clientX, e.clientY);
    const width = e.currentTarget.clientWidth;
    const mouse = e.pointerType === "mouse";
    if (!mouse && x < width * 0.45 && !stick.current) {
      stick.current = { id: e.pointerId, x, y };
      if (base.current) {
        base.current.style.left = `${x}px`;
        base.current.style.top = `${y}px`;
        base.current.style.opacity = "1";
      }
    } else look.current = { id: e.pointerId, x, y, moved: 0, button: e.button, mouse };
  };
  const move = (e: PE<HTMLDivElement>) => {
    const [x, y] = toStage(e.clientX, e.clientY);
    const s = stick.current;
    if (s?.id === e.pointerId) {
      let dx = x - s.x;
      let dy = y - s.y;
      const l = Math.hypot(dx, dy);
      if (l > STICK_R) {
        dx *= STICK_R / l;
        dy *= STICK_R / l;
      }
      game.input.setStick(dx / STICK_R, -dy / STICK_R);
      if (knob.current) knob.current.style.transform = `translate(${dx}px, ${dy}px)`;
    }
    const k = look.current;
    if (k?.id === e.pointerId) {
      game.input.camX += x - k.x;
      game.input.camY += y - k.y;
      k.moved += Math.abs(x - k.x) + Math.abs(y - k.y);
      k.x = x;
      k.y = y;
    }
  };
  const up = (e: PE<HTMLDivElement>) => {
    const k = look.current;
    if (k?.id === e.pointerId && k.mouse && k.moved < 6) {
      const b: Button = k.button === 2 ? "heavy" : "light";
      game.input.press(b);
      game.input.release(b);
    }
    drop(e.pointerId);
  };

  return (
    <div
      className="absolute inset-0 touch-none"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={(e) => drop(e.pointerId)}
      onLostPointerCapture={(e) => drop(e.pointerId)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div ref={base} className="stick-base pointer-events-none">
        <div ref={knob} className="stick-knob" />
      </div>
    </div>
  );
}

function Pad({ game, b, label, className, meter }: { game: Game; b: Button; label: string; className: string; meter?: RefObject<HTMLSpanElement | null> }) {
  const release = (e: PE<HTMLButtonElement>) => {
    game.input.release(b);
    e.currentTarget.removeAttribute("data-on");
  };
  return (
    <button
      type="button"
      data-b={b}
      className={cn("pad", className)}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.setAttribute("data-on", "");
        game.input.press(b);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
    >
      {meter && <span ref={meter} className="pad-fill" />}
      <span className="relative">{label}</span>
    </button>
  );
}

export function Pads({ game, skillRef, superRef, scale }: { game: Game; skillRef: RefObject<HTMLSpanElement | null>; superRef: RefObject<HTMLSpanElement | null>; scale: number }) {
  return (
    <div className="pads" style={{ transform: `scale(${scale})` }}>
      <Pad game={game} b="light" label="Strike" className="pad-strike" />
      <Pad game={game} b="heavy" label="Heavy" className="pad-heavy" />
      <Pad game={game} b="jump" label="Jump" className="pad-jump" />
      <Pad game={game} b="dash" label="Dash" className="pad-dash" />
      <Pad game={game} b="guard" label="Guard" className="pad-guard" />
      <Pad game={game} b="skill" label="Skill" className="pad-skill" meter={skillRef} />
      <Pad game={game} b="super" label="Super" className="pad-super" meter={superRef} />
    </div>
  );
}
