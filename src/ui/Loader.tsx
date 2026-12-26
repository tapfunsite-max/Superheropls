const STAGES = ["Sculpting the hero", "Growing the meadow", "Warming up the shaders"];

/** A single crack that fills with gold as the game is made. */
export function Loader({ progress, stage, failed }: { progress: number; stage: number; failed: boolean }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center bg-soot px-6">
      <div className="w-full max-w-xl">
        <h1 className="font-display text-6xl font-black leading-none tracking-wide sm:text-8xl">Celadon</h1>
        <svg viewBox="0 0 600 70" className="mt-5 w-full" aria-hidden="true">
          {[
            { d: "M0 38 L58 30 L96 44 L152 26 L201 39 L246 20 L298 34 L342 27 L391 45 L447 31 L498 40 L552 24 L600 33", w: 3 },
            { d: "M152 26 L176 8 L214 3", w: 2 },
            { d: "M298 34 L322 56 L366 66", w: 2 },
            { d: "M447 31 L470 10 L508 5", w: 2 },
          ].map((p, i) => {
            const f = Math.max(0, Math.min(1, i === 0 ? progress : (progress - [0, 0.26, 0.5, 0.75][i]) * 5));
            return (
              <g key={p.d} fill="none" strokeLinejoin="round" strokeLinecap="round">
                <path d={p.d} stroke="#f3ead9" strokeOpacity={0.16} strokeWidth={p.w} />
                <path d={p.d} stroke="#ffc463" strokeWidth={p.w} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - f} style={{ transition: "stroke-dashoffset 220ms linear" }} />
              </g>
            );
          })}
        </svg>
        <p className="mt-4 text-base text-[#f3ead9cc]" role="status">
          {failed ? "This game needs WebGL 2. Try a current version of Chrome, Edge, Firefox or Safari with graphics acceleration on." : STAGES[stage]}
        </p>
      </div>
    </div>
  );
}
