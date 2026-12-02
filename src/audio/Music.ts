/**
 * The score: generated live from synthesised instruments (no audio files), in the spirit of open-world games that let
 * short phrases drift over long silences instead of looping a track.
 *  - Exploring: every region has its own scale, root, lead instrument and pace (koto on the plains, shakuhachi in the
 *    peaks, an oud in the dunes of Sahl, bells in the Clockwork Ruins...). A phrase of 5-12 notes plays, then a rest of
 *    8-25 s. Nights are slower and softer; towns play more often, with a drone underneath.
 *  - Combat: when monsters chase you the phrases give way to a taiko loop and a koto ostinato; a Warden fight is
 *    louder and faster. It fades back out a few seconds after the fight.
 * Everything is scheduled a fraction of a second ahead on the Web Audio clock (update() runs every frame).
 * Author: Claude.
 */
import { mixer, type Mixer } from './Mixer.js';

type Inst = 'koto' | 'shaku' | 'oud' | 'bell' | 'biwa';
interface Mood { scale: number[]; root: number; lead: Inst; second?: Inst; tempo: number; rest: [number, number]; drone?: boolean }
const YO = [0, 2, 5, 7, 9], IN = [0, 1, 5, 7, 8], KUMOI = [0, 2, 3, 7, 9], RYUKYU = [0, 4, 5, 7, 11], HIJAZ = [0, 1, 4, 5, 7, 8, 10], IWATO = [0, 1, 5, 6, 10];
const MOODS: Record<string, Mood> = {
  plains: { scale: YO, root: 62, lead: 'koto', second: 'shaku', tempo: 84, rest: [10, 22] },
  marches: { scale: KUMOI, root: 57, lead: 'shaku', tempo: 60, rest: [12, 26], drone: true },
  amberwood: { scale: YO, root: 60, lead: 'koto', second: 'biwa', tempo: 76, rest: [10, 22] },
  glasswind: { scale: KUMOI, root: 64, lead: 'shaku', second: 'bell', tempo: 70, rest: [10, 24] },
  caldera: { scale: IWATO, root: 50, lead: 'biwa', second: 'koto', tempo: 72, rest: [9, 20], drone: true },
  frost: { scale: IN, root: 64, lead: 'shaku', second: 'bell', tempo: 56, rest: [14, 28] },
  dunes: { scale: HIJAZ, root: 57, lead: 'oud', tempo: 92, rest: [9, 20], drone: true },
  coast: { scale: RYUKYU, root: 60, lead: 'koto', second: 'bell', tempo: 88, rest: [10, 22] },
  ruins: { scale: IN, root: 59, lead: 'bell', second: 'koto', tempo: 66, rest: [12, 24], drone: true },
  duskbloom: { scale: IWATO, root: 61, lead: 'bell', second: 'shaku', tempo: 58, rest: [12, 26], drone: true },
};
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
const rand = (a: number, b: number) => a + Math.random() * (b - a);

export interface MusicState { region: string; town: boolean; night: boolean; combat: 0 | 1 | 2 } // combat: 0 none, 1 fight, 2 Warden

export class Music {
  private m: Mixer | null = null;
  private out!: GainNode; // exploring phrases
  private fight!: GainNode; // combat loop
  private droneG!: GainNode;
  private droneOsc: OscillatorNode[] = [];
  private nextPhrase = 4; // ctx time of the next phrase
  private beat = 0; // next combat beat time
  private step = 0;
  private combatK = 0; // 0..1 how much of the combat mix is up
  private lastCombat = -99;

  private init() {
    const m = mixer(); if (!m) return false;
    this.m = m; const c = m.ctx;
    this.out = c.createGain(); this.out.connect(m.bus.music);
    this.fight = c.createGain(); this.fight.gain.value = 0; this.fight.connect(m.bus.music);
    this.droneG = c.createGain(); this.droneG.gain.value = 0;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    this.droneG.connect(lp).connect(m.bus.music);
    for (const det of [-6, 5]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.detune.value = det; o.frequency.value = hz(38); o.connect(this.droneG); o.start(); this.droneOsc.push(o); }
    this.nextPhrase = c.currentTime + 3;
    return true;
  }

  update(dt: number, s: MusicState) {
    if (!this.m && !this.init()) return;
    const m = this.m!, c = m.ctx; if (c.state !== 'running') return;
    const now = c.currentTime, mood = MOODS[s.region] ?? MOODS.plains;
    // combat mix: up fast, down slowly once it has been quiet for 4 s
    if (s.combat) this.lastCombat = now;
    const want = now - this.lastCombat < 4 ? 1 : 0;
    this.combatK += (want - this.combatK) * Math.min(1, dt * (want ? 2 : 0.35));
    this.out.gain.setTargetAtTime(0.9 * (1 - this.combatK) * (s.night ? 0.75 : 1), now, 0.3);
    this.fight.gain.setTargetAtTime(this.combatK * (s.combat === 2 ? 1.15 : 0.85), now, 0.2);
    // drone: towns, and the moodier regions
    const dr = (mood.drone || s.town) && this.combatK < 0.5 ? (s.town ? 0.035 : 0.05) : 0;
    this.droneG.gain.setTargetAtTime(dr, now, 2.5);
    for (const o of this.droneOsc) o.frequency.setTargetAtTime(hz(mood.root - 24), now, 3);
    // exploring phrases
    if (this.combatK < 0.3 && now >= this.nextPhrase) {
      const len = this.phrase(mood, now + 0.05, s);
      const [r0, r1] = mood.rest, k = s.town ? 0.5 : s.night ? 1.3 : 1;
      this.nextPhrase = now + len + rand(r0, r1) * k;
    } else if (this.combatK >= 0.3) this.nextPhrase = Math.max(this.nextPhrase, now + 6);
    // combat loop, scheduled 0.25 s ahead
    if (this.combatK > 0.02) this.combatLoop(mood, now, s.combat === 2);
    else this.beat = 0;
  }

  /** Schedule one phrase; returns its length in seconds. */
  private phrase(mood: Mood, t0: number, s: MusicState) {
    const beat = 60 / (mood.tempo * (s.night ? 0.8 : 1)), sc = mood.scale;
    let deg = Math.floor(rand(0, sc.length)) + sc.length, t = t0;
    const n = Math.floor(rand(5, 12)), inst = Math.random() < 0.7 || !mood.second ? mood.lead : mood.second;
    const vel = s.night ? 0.6 : 0.85;
    for (let i = 0; i < n; i++) {
      deg += Math.random() < 0.15 ? (Math.random() < 0.5 ? -3 : 3) : Math.floor(rand(-2, 3)); // mostly steps, some leaps
      deg = Math.max(0, Math.min(sc.length * 3 - 1, deg));
      const midi = mood.root - 12 + Math.floor(deg / sc.length) * 12 + sc[deg % sc.length];
      const last = i === n - 1, dur = beat * (last ? 3 : [1, 1, 0.5, 0.5, 1.5, 2][Math.floor(Math.random() * 6)]);
      this.note(inst, hz(midi), t, last ? dur * 1.5 : dur, vel * rand(0.8, 1));
      if (inst === 'koto' && Math.random() < 0.2) this.note('koto', hz(midi - 12), t, dur, vel * 0.5); // octave below
      t += dur;
    }
    return t - t0;
  }

  private combatLoop(mood: Mood, now: number, boss: boolean) {
    const bpm = boss ? 150 : 132, e = 60 / bpm / 2; // eighth notes
    if (!this.beat || this.beat < now) this.beat = now + 0.05;
    const m = this.m!;
    while (this.beat < now + 0.25) {
      const i = this.step++ % 16, t = this.beat;
      if ([0, 3, 6, 8, 11].includes(i) || (boss && i === 14)) this.taiko(t, i === 0 ? 1 : 0.7);
      if (i % 4 === 2) m.burst('music', t, 0.05, 3500, 2500, 0.08, 4, 'bandpass'); // kane (rim)
      if (i % 2 === 0) { // koto ostinato on the in scale, low
        const pat = [0, 2, 1, 3, 0, 2, 4, 3], d = pat[(i / 2) % 8], midi = mood.root - 12 + IN[d % 5];
        this.note('koto', hz(midi), t, e * 1.8, 0.5, this.fight);
      }
      if (boss && i === 0 && this.step % 64 === 1) this.note('shaku', hz(mood.root + 12), t, e * 14, 0.6, this.fight);
      this.beat += e;
    }
  }

  private taiko(t: number, v: number) {
    const m = this.m!, c = m.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.35);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9 * v, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(g).connect(this.fight); o.start(t); o.stop(t + 0.75);
    const s = c.createBufferSource(); s.buffer = m.noise; const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500;
    const ng = c.createGain(); ng.gain.setValueAtTime(0.35 * v, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    s.connect(f).connect(ng).connect(this.fight); s.start(t, Math.random(), 0.15);
  }

  /** One note on a synthesised instrument. */
  private note(inst: Inst, f: number, t: number, dur: number, vel: number, dest: AudioNode = this.out) {
    const m = this.m!, c = m.ctx, g = c.createGain(), send = c.createGain();
    send.gain.value = inst === 'shaku' || inst === 'bell' ? 0.6 : 0.35;
    send.connect(m.reverb);
    const osc = (type: OscillatorType, freq: number, gain: number) => {
      const o = c.createOscillator(), og = c.createGain(); o.type = type; o.frequency.value = freq; og.gain.value = gain;
      o.connect(og).connect(g); o.start(t); o.stop(t + dur + 3); return o;
    };
    if (inst === 'koto' || inst === 'biwa' || inst === 'oud') { // plucked: bright attack, long decay, a little bend
      const lp = c.createBiquadFilter(); lp.type = 'lowpass';
      lp.frequency.setValueAtTime(inst === 'koto' ? 5000 : 2600, t); lp.frequency.exponentialRampToValueAtTime(inst === 'koto' ? 900 : 500, t + 0.5);
      g.connect(lp); lp.connect(dest); lp.connect(send);
      const main = osc(inst === 'koto' ? 'triangle' : 'sawtooth', f, inst === 'koto' ? 0.8 : 0.35);
      osc('sine', f * 2, 0.25);
      if (Math.random() < 0.25) { main.frequency.setValueAtTime(f * 1.06, t); main.frequency.exponentialRampToValueAtTime(f, t + 0.12); } // oshide bend
      const decay = inst === 'koto' ? 2.2 : inst === 'biwa' ? 1.4 : 0.9;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22 * vel, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, decay));
      m.burst('music', t, 0.03, 4000, 2500, 0.05 * vel, 2); // pick
      return;
    }
    g.connect(dest); g.connect(send);
    if (inst === 'shaku') { // breathy flute: sine with delayed vibrato and breath noise, meri dip at the start
      const o = osc('sine', f, 0.9); osc('sine', f * 2, 0.08);
      o.frequency.setValueAtTime(f * 0.97, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.18);
      const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 5.2; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(f * 0.008, t + dur * 0.6);
      lfo.connect(lg).connect(o.frequency); lfo.start(t); lfo.stop(t + dur + 1);
      const s = c.createBufferSource(); s.buffer = m.noise; const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f * 2; bp.Q.value = 2;
      const bg = c.createGain(); bg.gain.value = 0.12; s.connect(bp).connect(bg).connect(g); s.start(t, Math.random(), dur + 1);
      const end = t + dur;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16 * vel, t + 0.15); g.gain.setValueAtTime(0.16 * vel, end); g.gain.exponentialRampToValueAtTime(0.0001, end + 0.5);
    } else { // bell: inharmonic partials, long ring
      osc('sine', f, 0.6); osc('sine', f * 2.76, 0.25); osc('sine', f * 5.4, 0.12);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.14 * vel, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 3);
    }
  }
}
