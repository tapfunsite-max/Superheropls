import { MOVE_LIST, RAGE_LIST } from "../game/moves";

export function MoveList() {
  return (
    <div>
      <p className="mb-3 text-sm text-[#f3ead9b3]">
        L is Strike, H is Heavy. · means pause for a beat before the next press. → push toward the enemy, ← pull away. Finish a named string for a bonus.
      </p>
      <div className="grid gap-x-10 min-[672px]:grid-cols-2">
        {MOVE_LIST.map((g) => (
          <section key={g.group} className="mb-3">
            <h3 className="mb-1 font-display text-xl font-extrabold leading-none text-glaze">{g.group}</h3>
            <ul>
              {g.items.map((m) => (
                <li key={m.name} className="grid grid-cols-[8.5rem_1fr] gap-3 border-b border-[#f3ead91a] py-1.5">
                  <span className="font-display text-[17px] font-bold leading-tight text-leaf">{m.input}</span>
                  <span>
                    <span className="block text-[15px] leading-tight">{m.name}</span>
                    <span className="block text-xs leading-snug text-[#f3ead999]">{m.note}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <section className="mt-4">
        <h3 className="mb-1 flex items-center gap-2 font-display text-2xl font-extrabold leading-none text-[#ff8a3c]">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
            <path d="M12 2c1 3.2-.6 4.6-1.8 6C8.7 9.7 8 11 8 12.4A4 4 0 0 0 12 17a4 4 0 0 0 4-4.6c-.2-1.6-1.2-2.6-1.2-4 1.6 1 3.2 3.2 3.2 5.8A6 6 0 0 1 12 21a6 6 0 0 1-6-6.8C6.4 9.4 9.6 7.4 12 2Z" />
          </svg>
          Fiery Rage
        </h3>
        <p className="mb-1 text-xs text-[#f3ead999]">Fill the ember bar, open the power wheel, and the whole arsenal changes.</p>
        <ul className="grid gap-x-10 min-[672px]:grid-cols-2">
          {RAGE_LIST.map((m) => (
            <li key={m.name} className="grid grid-cols-[8.5rem_1fr] gap-3 border-b border-[#ff6a1e33] py-1.5">
              <span className="font-display text-[17px] font-bold leading-tight text-[#ffb06a]">{m.input}</span>
              <span>
                <span className="block text-[15px] leading-tight">{m.name}</span>
                <span className="block text-xs leading-snug text-[#f3ead999]">{m.note}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <p className="mt-2 text-sm leading-relaxed text-[#f3ead9b3]">
        Keyboard: WASD, J strike (hold to charge), K heavy, Space jump, Shift dash, U guard, E skill, Q super. Gamepad: X strike, Y heavy, A jump, B dash, LB guard, RB skill, RT super.
      </p>
    </div>
  );
}
