import { useEffect, useRef, type RefObject } from "react";
import type { Game } from "../game/game";

interface Props {
  game: Game;
  ember: RefObject<HTMLSpanElement | null>;
  slot: RefObject<HTMLButtonElement | null>;
  label: RefObject<HTMLSpanElement | null>;
  onClose: () => void;
}

/**
 * GTA-V style power wheel. Opening it slows the world to 0.25x.
 * Can be closed via the center hub, top-right button, tapping outside,
 * pressing Tab/Esc, or selecting Fiery Rage.
 */
export function PowerWheel({ game, ember, slot, label, onClose }: Props) {
  const ring = useRef<HTMLDivElement>(null);
  const fired = useRef(false);

  useEffect(() => {
    let r = 0;
    const id = window.setInterval(() => {
      r = (r + 0.65) % 360;
      if (ring.current) ring.current.style.transform = `rotate(${r}deg)`;
    }, 32);
    return () => window.clearInterval(id);
  }, []);

  const close = () => {
    if (fired.current) return;
    fired.current = true;
    onClose();
  };

  const activateRage = () => {
    if (fired.current) return;
    if (!game.canRage) {
      game.foley.ui();
      return;
    }
    fired.current = true;
    game.fireRage();
  };

  const slots = [
    { id: "rage", text: game.canRage ? "Fiery Rage" : `${Math.round(game.emberPct)}% Ember`, fire: true },
    { id: "s1", text: "Locked", fire: false },
    { id: "s2", text: "Locked", fire: false },
    { id: "s3", text: "Locked", fire: false },
    { id: "s4", text: "Locked", fire: false },
  ];

  return (
    <div
      role="dialog"
      aria-label="Power wheel"
      className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#0d090ca6]"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          close();
        }
      }}
    >
      <p className="pointer-events-none absolute top-[max(14px,env(safe-area-inset-top))] font-display text-2xl font-black tracking-widest text-leaf">
        POWER WHEEL
      </p>

      <button
        type="button"
        aria-label="Close power wheel"
        className="btn absolute right-[max(16px,env(safe-area-inset-right))] top-[max(12px,env(safe-area-inset-top))] !min-h-10 !px-4 !py-1 !text-lg"
        onPointerUp={(e) => {
          e.stopPropagation();
          close();
        }}
        onClick={(e) => e.detail === 0 && close()}
      >
        Close ✕
      </button>

      <div className="relative h-[min(74vmin,380px)] w-[min(74vmin,380px)]">
        <div ref={ring} className="pointer-events-none absolute inset-0 rounded-full border-2 border-dashed border-[#ffc46359]" />
        <div className="pointer-events-none absolute inset-[14%] rounded-full border border-[#f3ead933] bg-[#0d090c80]" />

        {/* Central cancel/close hub */}
        <button
          type="button"
          aria-label="Cancel power selection"
          className="absolute left-1/2 top-1/2 flex h-[28%] w-[28%] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border border-[#f3ead959] bg-[#0d090cd9] font-display text-sm font-extrabold tracking-wider text-[#f3ead9e6] hover:border-leaf hover:text-leaf"
          onPointerUp={(e) => {
            e.stopPropagation();
            close();
          }}
          onClick={(e) => e.detail === 0 && close()}
        >
          <span className="text-lg leading-none">✕</span>
          <span className="mt-0.5 text-xs">CLOSE</span>
        </button>

        {slots.map((s, i) => {
          const a = (i / slots.length) * Math.PI * 2 - Math.PI / 2;
          const x = 50 + Math.cos(a) * 37;
          const y = 50 + Math.sin(a) * 37;
          const ready = s.fire && game.canRage;
          return (
            <button
              key={s.id}
              ref={s.fire ? slot : undefined}
              type="button"
              disabled={!s.fire}
              data-ready={ready ? "1" : ""}
              className={`wheel-slot${ready ? " lit" : ""}`}
              style={{
                left: `${x}%`,
                top: `${y}%`,
                ...(s.fire ? { background: "radial-gradient(circle at 45% 32%, #ffe0a3, #ff5a14 58%, #5e1302)" } : {}),
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                if (s.fire) activateRage();
              }}
              onClick={(e) => {
                if (e.detail === 0 && s.fire) activateRage();
              }}
            >
              {s.fire && (
                <svg viewBox="0 0 24 24" className="h-7 w-7 shrink-0" fill="currentColor" aria-hidden="true">
                  <path d="M12 2c1 3.2-.6 4.6-1.8 6C8.7 9.7 8 11 8 12.4A4 4 0 0 0 12 17a4 4 0 0 0 4-4.6c-.2-1.6-1.2-2.6-1.2-4 1.6 1 3.2 3.2 3.2 5.8A6 6 0 0 1 12 21a6 6 0 0 1-6-6.8C6.4 9.4 9.6 7.4 12 2Z" />
                </svg>
              )}
              <span ref={s.fire ? label : undefined} className="leading-tight">
                {s.text}
              </span>
              {s.fire && <span ref={ember} className="wheel-ember" style={{ ["--fill" as string]: `${Math.round(game.emberPct)}%` }} />}
            </button>
          );
        })}

        <p className="pointer-events-none absolute inset-x-0 -bottom-8 text-center text-xs text-[#f3ead9bf] sm:text-sm">
          Tap Fiery Rage when Ember is full · Tap outside or ✕ to close
        </p>
      </div>
    </div>
  );
}
