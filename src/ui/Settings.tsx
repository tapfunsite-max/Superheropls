import { PRESETS, type Settings } from "../game/settings";

interface Props {
  settings: Settings;
  pixels: string;
  onChange: (s: Settings) => void;
  onResetPerf: () => void;
}

type Opt<T> = [T, string];
const onOff: Opt<boolean>[] = [[false, "Off"], [true, "On"]];

export function SettingsPanel({ settings, pixels, onChange, onResetPerf }: Props) {
  function row<K extends keyof Settings>(key: K, label: string, options: Opt<Settings[K]>[], note?: string) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-[#f3ead91a] py-1.5">
        <div className="min-w-0">
          <p className="text-[15px] leading-tight">{label}</p>
          {note && <p className="text-xs leading-tight text-[#f3ead98c]">{note}</p>}
        </div>
        <div className="flex shrink-0 bg-[#f3ead914]" role="group" aria-label={label}>
          {options.map(([v, text]) => (
            <button key={text} type="button" className="seg" aria-pressed={settings[key] === v} onClick={() => onChange({ ...settings, [key]: v })}>
              {text}
            </button>
          ))}
        </div>
      </div>
    );
  }
  const head = (t: string) => <h3 className="mt-4 font-display text-xl font-extrabold leading-none text-leaf first:mt-0">{t}</h3>;
  const matches = (p: Partial<Settings>) => Object.entries(p).every(([k, v]) => settings[k as keyof Settings] === v);

  return (
    <div>
      <div className="mb-3 grid grid-cols-3 gap-2">
        {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((k) => (
          <button key={k} type="button" className="preset" aria-pressed={matches(PRESETS[k])} onClick={() => onChange({ ...settings, ...PRESETS[k] })}>
            {k === "ultra" ? "Ultra" : k === "balanced" ? "Balanced" : "Battery"}
          </button>
        ))}
      </div>
      <div className="grid gap-x-10 min-[672px]:grid-cols-2">
        <section>
          {head("Display")}
          {row("resolution", "Resolution", [["low", "1×"], ["medium", "1.5×"], ["high", "2×"], ["native", "Native"]], `Rendering at ${pixels}`)}
          {row("dynamicRes", "Dynamic resolution", onOff, "Lowers resolution only if the frame rate drops")}
          {row("fpsCap", "Frame rate limit", [[30, "30"], [60, "60"], [0, "Max"]])}
          {row("showFps", "Show frame rate", onOff)}
          {head("Anti-aliasing")}
          {row("msaa", "MSAA", [[0, "Off"], [2, "2×"], [4, "4×"]])}
          {row("aa", "Edge smoothing", [["off", "Off"], ["fxaa", "FXAA"], ["smaa", "SMAA"]])}
          {row("sharpen", "Sharpening", onOff)}
          {head("Light")}
          {row("shadows", "Shadows", [[0, "Off"], [1024, "1024"], [2048, "2048"]])}
          {row("shadowEvery", "Shadow refresh", [[1, "Every frame"], [2, "2 frames"], [3, "3 frames"]], "Bodies only; the landscape shadow map is baked once")}
          {row("adaptive", "Adaptive performance", onOff, "Trims distant grass and shadow cadence before it touches resolution")}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-[#f3ead91a] py-1.5">
            <div className="min-w-0">
              <p className="text-[15px] leading-tight">Performance memory</p>
              <p className="text-xs leading-tight text-[#f3ead98c]">This device's tuned quality is saved locally, so every launch starts fast</p>
            </div>
            <button type="button" className="seg bg-[#f3ead914]" onClick={onResetPerf}>
              Forget & re-learn
            </button>
          </div>
          {row("grass", "Grass density", [[0.5, "Low"], [0.75, "Medium"], [1, "Full"]], "Distant grass thins automatically either way")}
          {row("ao", "Ambient occlusion", onOff)}
          {row("shafts", "Sun shafts", onOff)}
        </section>
        <section>
          {head("Effects")}
          {row("bloom", "Bloom", [[0, "Off"], [1, "On"], [1.6, "Strong"]])}
          {row("motionBlur", "Motion blur", [[0, "Off"], [0.5, "Low"], [1, "High"]])}
          {row("dof", "Depth of field", onOff)}
          {row("atmosphere", "Sun haze", onOff)}
          {row("chroma", "Chromatic fringe", onOff)}
          {row("grain", "Film grain", onOff)}
          {head("Feel")}
          {row("shake", "Camera shake", [[0, "Off"], [0.5, "Half"], [1, "Full"]])}
          {row("numbers", "Damage numbers", onOff)}
          {row("vibration", "Vibration", onOff)}
          {head("Sound")}
          {row("sfx", "Effects", [[0, "Off"], [0.45, "Low"], [0.9, "Full"]])}
          {row("music", "Music", [[0, "Off"], [0.3, "Low"], [0.6, "Full"]])}
        </section>
      </div>
    </div>
  );
}
