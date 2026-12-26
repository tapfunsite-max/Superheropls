/** Synthesised foley and score: every sound is built from oscillators and noise. */
export class Foley {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private verb!: ConvolverNode;
  private noise!: AudioBuffer;
  private bed!: GainNode;
  private riser!: { g: GainNode; f: BiquadFilterNode };
  private music!: GainNode;
  private timer = 0;
  private birdT = 0;
  private step = 0;
  private nextT = 0;
  private lastHit = 0;
  private sfxVol = 0.9;
  private musicVol = 0.6;
  /** 0 title, 1 fight, 2 boss or overdrive */
  intensity = 0;
  enabled = false;

  volumes(sfx: number, music: number) {
    this.sfxVol = sfx;
    this.musicVol = music;
    if (!this.ctx) return;
    this.out.gain.setTargetAtTime(this.enabled ? 0.9 * sfx : 0, this.ctx.currentTime, 0.05);
    this.music.gain.setTargetAtTime(this.enabled ? music * 0.8 : 0, this.ctx.currentTime, 0.05);
  }

  async enable(on: boolean) {
    if (on && !this.ctx) this.build();
    this.enabled = on;
    if (!this.ctx) return;
    if (on) await this.ctx.resume();
    this.volumes(this.sfxVol, this.musicVol);
  }

  /** Go silent while the tab is in the background. */
  private onHide = () => {
    if (!this.ctx) return;
    if (document.hidden) void this.ctx.suspend();
    else if (this.enabled) void this.ctx.resume();
  };

  private build() {
    const c = (this.ctx = new AudioContext());
    document.addEventListener("visibilitychange", this.onHide);
    this.out = c.createGain();
    this.out.gain.value = 0;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    this.out.connect(comp).connect(c.destination);
    this.music = c.createGain();
    this.music.gain.value = 0;
    this.music.connect(comp);
    this.timer = window.setInterval(() => this.schedule(), 60);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const ir = c.createBuffer(2, c.sampleRate * 1.9, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const a = ir.getChannelData(ch);
      for (let i = 0; i < a.length; i++) a[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / a.length, 3.2);
    }
    this.verb = c.createConvolver();
    this.verb.buffer = ir;
    const wet = c.createGain();
    wet.gain.value = 0.32;
    this.verb.connect(wet).connect(this.out);

    // kiln draught and a low open fifth
    this.bed = c.createGain();
    this.bed.gain.value = 0.5;
    this.bed.connect(this.out);
    const wind = this.src(true);
    const wf = c.createBiquadFilter();
    wf.type = "lowpass";
    wf.frequency.value = 520;
    const wg = c.createGain();
    wg.gain.value = 0.16;
    wind.connect(wf).connect(wg).connect(this.bed);
    wind.start();
    // wind over the grass: slow swells of filtered noise
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.09;
    const lg = c.createGain();
    lg.gain.value = 0.07;
    lfo.connect(lg).connect(wg.gain);
    lfo.start();
    this.birdT = window.setInterval(() => this.bird(), 1700);
    const rf = c.createBiquadFilter();
    rf.type = "bandpass";
    rf.Q.value = 1.4;
    rf.frequency.value = 200;
    const rg = c.createGain();
    rg.gain.value = 0;
    const rn = this.src(true);
    rn.connect(rf).connect(rg).connect(this.out);
    rn.start();
    const ro = c.createOscillator();
    ro.type = "sawtooth";
    ro.frequency.value = 55;
    const rog = c.createGain();
    rog.gain.value = 0.25;
    ro.connect(rog).connect(rf);
    ro.start();
    this.riser = { g: rg, f: rf };
  }

  private src(loop = false) {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise;
    s.loop = loop;
    return s;
  }

  private env(g: GainNode, peak: number, dec: number, t: number, att = 0.002) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + att);
    g.gain.exponentialRampToValueAtTime(0.0001, t + att + dec);
  }

  private tone(f0: number, f1: number, peak: number, dec: number, wet = 0, type: OscillatorType = "sine", delay = 0) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(f1, 20), t + dec * 0.6);
    const g = c.createGain();
    this.env(g, peak, dec, t);
    o.connect(g);
    g.connect(this.out);
    if (wet) g.connect(this.verb);
    o.start(t);
    o.stop(t + dec + 0.05);
  }

  private burst(type: BiquadFilterType, f0: number, f1: number, q: number, peak: number, dec: number, att = 0.002, wet = false, delay = 0) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const s = this.src();
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + att + dec);
    const g = c.createGain();
    this.env(g, peak, dec, t, att);
    s.connect(f).connect(g).connect(this.out);
    if (wet) g.connect(this.verb);
    s.start(t, Math.random() * 1.2);
    s.stop(t + att + dec + 0.05);
  }

  whoosh(p = 1) {
    if (!this.enabled) return;
    this.burst("bandpass", 500, 1900 + 600 * p, 0.9, 0.2 * p, 0.13, 0.05);
  }

  hit(p: number) {
    if (!this.enabled) return;
    const now = this.ctx!.currentTime;
    if (now - this.lastHit < 0.035 && p < 1.2) return; // one crack per instant
    this.lastHit = now;
    this.tone(150 + 40 * p, 42, 0.75 * Math.min(1, p), 0.16 + 0.14 * p, 1);
    this.burst("bandpass", 1500, 420, 0.8, 0.5 * Math.min(p, 1.2), 0.08);
    this.burst("highpass", 3800, 6200, 0.7, 0.16 * p, 0.05);
    for (let i = 0; i < 3; i++) this.tone(1700 + Math.random() * 3600, 1500 + Math.random() * 900, 0.055 * p, 0.05 + Math.random() * 0.09, 1);
  }

  shatter(p: number) {
    if (!this.enabled) return;
    this.burst("bandpass", 2600, 700, 0.6, 0.55 * Math.min(p, 1.5), 0.32, 0.002, true);
    const n = Math.round(16 + 16 * p);
    for (let i = 0; i < n; i++) {
      const f = 1500 + Math.pow(Math.random(), 1.6) * 6200;
      this.tone(f, f * 0.94, 0.085 * (0.4 + Math.random()), 0.03 + Math.random() * 0.14, 1, Math.random() < 0.4 ? "triangle" : "sine", Math.pow(Math.random(), 1.7) * 0.9);
    }
  }

  boom(p: number) {
    if (!this.enabled) return;
    this.tone(96, 27, 1.1, 1.5, 1);
    this.tone(210, 40, 0.6, 0.35, 1, "triangle");
    this.burst("lowpass", 1500, 90, 0.5, 0.95, 1.3 * Math.min(p, 1.6), 0.004, true);
    // the seams ring: stacked bowl partials
    [261.6, 392, 523.3, 784, 1046.5, 1568].forEach((f, i) => this.tone(f * (1 + i * 0.0021), f, 0.085 / (1 + i * 0.4), 3.2 - i * 0.3, 1, "sine", 0.03 * i));
  }

  /** Porcelain plates lifting off, or slamming home. */
  latch(open: boolean) {
    if (!this.enabled) return;
    for (let i = 0; i < 14; i++) {
      const t = open ? i * 0.013 : i * 0.004;
      const f = open ? 900 + i * 170 : 2300 - i * 90;
      this.tone(f, f * (open ? 1.12 : 0.8), open ? 0.045 : 0.075, 0.07 + Math.random() * 0.07, 1, "triangle", t);
    }
    this.burst("highpass", 2600, 5200, 0.8, open ? 0.12 : 0.3, 0.09, 0.002, true);
  }

  /* ---------- the score: D minor pentatonic over taiko, 140 bpm ---------- */
  private note(f: number, t: number, peak: number, dec: number, type: OscillatorType, cut = 0) {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    const g = c.createGain();
    this.env(g, peak, dec, t, 0.006);
    if (cut) {
      const fl = c.createBiquadFilter();
      fl.type = "lowpass";
      fl.frequency.value = cut;
      o.connect(fl).connect(g);
    } else o.connect(g);
    g.connect(this.music);
    o.start(t);
    o.stop(t + dec + 0.1);
  }
  private drum(t: number, f0: number, peak: number, dec: number) {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.42, t + dec * 0.6);
    const g = c.createGain();
    this.env(g, peak, dec, t);
    o.connect(g).connect(this.music);
    o.start(t);
    o.stop(t + dec + 0.05);
  }
  private tick(t: number, freq: number, peak: number, dec: number) {
    const c = this.ctx!;
    const s = this.src();
    const f = c.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = freq;
    const g = c.createGain();
    this.env(g, peak, dec, t);
    s.connect(f).connect(g).connect(this.music);
    s.start(t, Math.random());
    s.stop(t + dec + 0.05);
  }

  private schedule() {
    const c = this.ctx;
    if (!c || !this.enabled || c.state !== "running" || this.musicVol <= 0) return;
    const sp = 60 / 140 / 4;
    if (this.nextT < c.currentTime) this.nextT = c.currentTime + 0.05;
    const BASS = [73.42, 73.42, 87.31, 65.41];
    const LEAD = [293.66, 349.23, 392, 440, 523.25, 587.33, 698.46];
    const RIFF = [0, -1, 3, -1, 2, -1, 3, 4, -1, 3, -1, 2, 0, -1, 1, -1, 4, -1, 5, -1, 4, 3, -1, 2, 3, -1, 2, -1, 1, -1, 0, -1];
    while (this.nextT < c.currentTime + 0.2) {
      const t = this.nextT;
      const i = this.step % 16;
      const bar = Math.floor(this.step / 16) % 4;
      const hot = this.intensity;
      if (hot === 0) {
        if (i === 0) this.note(BASS[bar] * 2, t, 0.09, 1.6, "triangle");
        if (i % 4 === 0 && (this.step >> 2) % 3 !== 2) this.note(LEAD[[0, 2, 3, 4, 3, 2, 1, 2][(this.step >> 2) % 8]], t, 0.06, 0.9, "triangle");
      } else {
        if (i === 0 || i === 8 || (i === 11 && bar % 2) || (hot > 1 && i % 4 === 0)) this.drum(t, 118, 0.62, 0.3);
        if (i === 4 || i === 12) this.drum(t, 210, 0.3, 0.13), this.tick(t, 1800, 0.13, 0.08);
        if (bar === 3 && i > 11) this.drum(t, 150 + i * 6, 0.24, 0.12);
        if (i % 2 === 0 || hot > 1) this.tick(t, 7000, i % 4 === 2 ? 0.07 : 0.032, 0.035);
        if (i % 2 === 0) this.note(BASS[bar] * (i === 6 || i === 14 ? 2 : 1), t, 0.13, sp * 1.7, "sawtooth", hot > 1 ? 900 : 520);
        const r = RIFF[(this.step % 32) | 0];
        if (r >= 0 && (hot > 1 || Math.floor(this.step / 64) % 2 === 1)) this.note(LEAD[r] * (hot > 1 ? 1 : 0.5), t, 0.075, 0.22, "square", 2600);
      }
      this.step++;
      this.nextT += sp;
    }
  }

  /** a skylark somewhere over the plain */
  private bird() {
    const c = this.ctx;
    if (!c || !this.enabled || c.state !== "running" || Math.random() < 0.35) return;
    const t0 = c.currentTime + Math.random() * 0.5;
    const base = 2600 + Math.random() * 1800;
    const notes = 2 + Math.floor(Math.random() * 5);
    const pan = c.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(this.bed);
    for (let i = 0; i < notes; i++) {
      const t = t0 + i * (0.07 + Math.random() * 0.06);
      const o = c.createOscillator();
      o.frequency.setValueAtTime(base * (0.9 + Math.random() * 0.25), t);
      o.frequency.exponentialRampToValueAtTime(base * (1.15 + Math.random() * 0.3), t + 0.05);
      const g = c.createGain();
      this.env(g, 0.035, 0.07, t, 0.008);
      o.connect(g).connect(pan);
      o.start(t);
      o.stop(t + 0.12);
    }
  }

  /** the rage takes hold: a rising roar of layered noise and a sub drop */
  roar() {
    if (!this.enabled) return;
    const c = this.ctx!;
    const t = c.currentTime;
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(220, t + 0.5);
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(3600, t + 0.45);
    const g = c.createGain();
    this.env(g, 0.55, 1.1, t, 0.12);
    o.connect(f).connect(g).connect(this.out);
    g.connect(this.verb);
    o.start(t);
    o.stop(t + 1.3);
    this.burst("bandpass", 400, 2600, 0.8, 0.4, 0.9, 0.2, true);
    this.tone(1200, 2400, 0.12, 0.9, 1, "triangle", 0.1);
  }
  /** the Kintsugi beam: a tearing roar with a long tail */
  beam() {
    if (!this.enabled) return;
    this.burst("bandpass", 900, 2600, 0.7, 0.6, 0.75, 0.02, true);
    this.tone(420, 90, 0.5, 1.1, 1, "sawtooth");
    [880, 1320, 1760].forEach((f, i) => this.tone(f, f * 0.7, 0.1, 0.8, 1, "triangle", i * 0.04));
  }

  parry() {
    if (!this.enabled) return;
    [1244, 1865, 2793, 3322].forEach((f, i) => this.tone(f, f * 0.995, 0.16 / (i + 1), 0.55, 1, "sine"));
    this.burst("highpass", 3000, 7000, 0.7, 0.35, 0.06);
  }
  dodge() {
    if (!this.enabled) return;
    this.burst("bandpass", 2600, 500, 1.6, 0.3, 0.2, 0.03);
  }
  /** Dragon Ball Instant Transmission / Z-vanish zip behind the enemy */
  vanish() {
    if (!this.enabled) return;
    this.tone(1800, 5200, 0.26, 0.09, 1, "sine", 0);
    this.tone(3600, 1100, 0.2, 0.14, 1, "triangle", 0.03);
    this.burst("highpass", 4200, 8800, 1.2, 0.32, 0.08, 0.002, true);
    this.tone(140, 52, 0.45, 0.14, 1, "sine", 0.04);
  }
  /** Susanoo colossal flame-katana cleave */
  cleave() {
    if (!this.enabled) return;
    this.burst("bandpass", 650, 2900, 0.6, 0.72, 0.48, 0.01, true);
    this.tone(180, 34, 0.95, 0.9, 1, "sawtooth");
    [330, 660, 990, 1480].forEach((f, i) => this.tone(f, f * 0.82, 0.1 / (1 + i * 0.3), 0.75, 1, "triangle", i * 0.02));
  }
  hurt(heavy: boolean) {
    if (!this.enabled) return;
    this.tone(190, 50, heavy ? 0.9 : 0.6, heavy ? 0.4 : 0.2, 1, "triangle");
    this.burst("lowpass", 900, 200, 0.6, 0.6, 0.18);
  }
  warn(heavy: boolean) {
    if (!this.enabled) return;
    this.tone(heavy ? 220 : 660, heavy ? 330 : 990, heavy ? 0.16 : 0.07, heavy ? 0.45 : 0.18, 1, "square");
  }
  ui() {
    if (!this.enabled) return;
    this.tone(880, 1320, 0.09, 0.09, 0, "triangle");
  }

  chime(p = 1) {
    if (!this.enabled) return;
    [523.3, 784, 1175].forEach((f, i) => this.tone(f, f * 1.001, 0.07 * p, 1.4, 1, "sine", i * 0.05));
  }

  /** 0…1 while energy is being gathered. */
  gather(x: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.riser.g.gain.setTargetAtTime(this.enabled ? x * x * 0.5 : 0, t, 0.05);
    this.riser.f.frequency.setTargetAtTime(180 + x * 1700, t, 0.05);
  }

  dispose() {
    window.clearInterval(this.timer);
    window.clearInterval(this.birdT);
    document.removeEventListener("visibilitychange", this.onHide);
    void this.ctx?.close();
    this.ctx = null;
  }
}
