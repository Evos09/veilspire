/**
 * One Web Audio context for the whole game, with a bus per kind of sound so the settings panel can set each volume:
 *   music     the generated score (audio/Music.ts)
 *   ambience  wind, birds, insects, water, towns, weather (audio/Ambience.ts, world/Weather.ts)
 *   sfx       combat, footsteps, hooves, pickups (recordings: audio/Sounds.ts; the synth: player/Combat.js Sfx, audio/Ambience.ts)
 *   voice     creatures' cries and the wayfarer's own grunts (audio/Sounds.ts)
 * Every bus feeds the master gain (music and ambience through a duck, dipped for a moment under a heavy blow so it reads
 * over them); voices can also send to a shared hall reverb (a generated impulse, no files).
 * The context starts suspended until the first click or key (browser autoplay rules); resume() is called then.
 * Volumes (0..1) are saved in localStorage under `veil.volume`.
 * Author: Claude.
 */
export type Bus = 'music' | 'ambience' | 'sfx' | 'voice';
export interface Volumes { master: number; music: number; ambience: number; sfx: number; voice: number }
const KEY = 'veil.volume';
const DEFAULTS: Volumes = { master: 0.8, music: 0.55, ambience: 0.7, sfx: 0.8, voice: 0.8 };
const BUSES: Bus[] = ['music', 'ambience', 'sfx', 'voice'];

export class Mixer {
  ctx: AudioContext;
  master: GainNode;
  bus: Record<Bus, GainNode>;
  /** What goes to the speakers (after the master compressor). */
  out: AudioNode;
  /** Music and ambience pass through this: duck() dips it for a moment. */
  private ducker: GainNode;
  /** Send into the hall reverb (connect a voice here as well as to its bus for a wetter sound). */
  reverb: GainNode;
  /** Two seconds of white noise, shared by every noise voice. */
  noise: AudioBuffer;
  vol: Volumes;

  constructor() {
    this.ctx = new AudioContext();
    const c = this.ctx;
    this.vol = { ...DEFAULTS };
    try { Object.assign(this.vol, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* defaults */ }
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; // stacked sounds don't clip
    // ...and past -2 dBFS a soft round-off that never reaches full scale: the compressor lets a blow's first milliseconds
    // through with its make-up gain on top (a Warden's death on a parry on a club's critical peaked at +3 dBFS at the
    // default volumes without it)
    const lim = c.createWaveShaper(), curve = new Float32Array(1025);
    for (let i = 0; i < curve.length; i++) { const x = i / 512 - 1, a = Math.abs(x); curve[i] = Math.sign(x) * (a <= 0.8 ? a : 0.8 + 0.19 * Math.tanh((a - 0.8) / 0.19)); }
    lim.curve = curve;
    this.master = c.createGain(); this.master.connect(comp).connect(lim).connect(c.destination); this.out = lim;
    this.bus = { music: c.createGain(), ambience: c.createGain(), sfx: c.createGain(), voice: c.createGain() };
    this.ducker = c.createGain(); this.ducker.connect(this.master);
    this.bus.music.connect(this.ducker); this.bus.ambience.connect(this.ducker); this.bus.sfx.connect(this.master); this.bus.voice.connect(this.master);
    // hall reverb: 2.8 s of decaying stereo noise (fed back into the music bus, so it follows the music volume)
    const len = Math.floor(c.sampleRate * 2.8), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
    const conv = c.createConvolver(); conv.buffer = ir;
    this.reverb = c.createGain(); this.reverb.gain.value = 0.5;
    this.reverb.connect(conv).connect(this.master);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.apply();
  }

  /** Browsers start audio suspended: call from a click / key handler. */
  resume() { if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {}); }

  /** Set a volume (0..1) and save it. */
  set(k: keyof Volumes, v: number) { this.vol[k] = Math.max(0, Math.min(1, v)); this.apply(); try { localStorage.setItem(KEY, JSON.stringify(this.vol)); } catch { /* blocked */ } }
  private apply() {
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.vol.master, now, 0.05);
    for (const k of BUSES) this.bus[k].gain.setTargetAtTime(this.vol[k], now, 0.05);
  }

  /** Dip the music and ambience by `depth` (0..1) for about `hold` s, then let them back over a quarter second. */
  duck(depth: number, hold = 0.2) {
    const g = this.ducker.gain, now = this.ctx.currentTime, to = 1 - Math.min(0.6, depth);
    if (g.value < to) return; // (already dipped deeper)
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now);
    g.setTargetAtTime(to, now, 0.012); g.setTargetAtTime(1, now + hold, 0.25);
  }

  /** A looping noise source through a filter into a gain (starts silent); for wind, waves, rain, murmur. */
  loop(bus: Bus, type: BiquadFilterType, freq: number, q = 1) {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.value = 0;
    s.connect(f).connect(g).connect(this.bus[bus]);
    s.start(0, Math.random() * 1.5);
    return { gain: g, filter: f };
  }

  /** A short burst of filtered noise (footsteps, splashes), with a pan (-1..1) and an optional reverb send. */
  burst(bus: Bus, at: number, dur: number, f0: number, f1: number, gain: number, q = 1, type: BiquadFilterType = 'bandpass', pan = 0, rev = 0) {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, at); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), at + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(gain, at + Math.min(0.01, dur * 0.2)); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    const p = c.createStereoPanner(); p.pan.value = pan;
    s.connect(f).connect(g).connect(p).connect(this.bus[bus]);
    if (rev) { const r = c.createGain(); r.gain.value = rev; p.connect(r).connect(this.reverb); }
    s.start(at, Math.random() * 1.5, dur + 0.05);
  }

  /** A pitched blip: oscillator from f0 to f1 with an exponential decay. */
  tone(bus: Bus, at: number, dur: number, f0: number, f1: number, gain: number, type: OscillatorType = 'sine', pan = 0, rev = 0, attack = 0.005) {
    const c = this.ctx, o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, at); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), at + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(gain, at + attack); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    const p = c.createStereoPanner(); p.pan.value = pan;
    o.connect(g).connect(p).connect(this.bus[bus]);
    if (rev) { const r = c.createGain(); r.gain.value = rev; p.connect(r).connect(this.reverb); }
    o.start(at); o.stop(at + dur + 0.05);
  }
}

let shared: Mixer | null = null;
/** The game's mixer, created on first use; null where Web Audio is unavailable. */
export function mixer(): Mixer | null {
  if (!shared) try { shared = new Mixer(); } catch { return null; }
  return shared;
}
