/**
 * The sound of the world around the player (all synthesised, no files):
 *  - beds: wind (stronger up high), sea waves near the coast, a town murmur with wind chimes and a smith's hammer,
 *    the caldera's rumble
 *  - creatures: birdsong by day (forests and plains), crickets and frogs at night, owls in the woods, gulls on the coast
 *  - footsteps that follow the ground underfoot (grass, stone, wood, snow, sand, water, dirt), hooves while riding,
 *    a thump on landing: recorded (audio/Foley.ts) and set off by the feet themselves (foot(): player/Player.js STEP, a
 *    heel strike in the clip; hoof(): world/Horse.ts, a hoof landing). The distance timers below only stand in while no
 *    foot has come down for a second as he moves (a model without feet to read), with the synthesised steps if the
 *    recordings did not load.
 * main.ts calls update() every frame with where the player is and what they are doing.
 * Author: Claude.
 */
import { mixer, type Mixer } from './Mixer.js';
import { footstep, landing, hoof as hoofSound, type Surface } from './Foley.js';

export interface AmbienceState {
  region: string; day: number; alt: number; town: boolean; room: boolean; rain: number;
  x: number; z: number; speed: number; onGround: boolean; swimming: boolean; climbing: boolean;
  horse: number | null; // horse ground speed while riding, else null
  birdsongGain?: number; // Section 6.1 Pale restoration birdsong multiplier
  fire?: number; // 0..1: how near a campfire (world/Campfires.ts)
  grassy?: number; // 0..1: the grass drawn under the feet (world/Grass.js bladesAt); under GRASS_STEP the ground is bare
  raised?: boolean; // standing on a rock, a floor or a bridge, up off the ground
  heightAt(x: number, z: number): number;
}
const FOREST = new Set(['amberwood', 'plains', 'marches', 'duskbloom', 'coast', 'glasswind', 'ruins']);
const GRASS_STEP = 0.15; // grass this thick or more underfoot sounds like grass (world/Grass.js counts the same as bare)
const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class Ambience {
  private m: Mixer | null = null;
  private wind!: { gain: GainNode; filter: BiquadFilterNode };
  private waves!: { gain: GainNode; filter: BiquadFilterNode };
  private murmur!: { gain: GainNode; filter: BiquadFilterNode };
  private rumble!: { gain: GainNode; filter: BiquadFilterNode };
  private fireBed!: { gain: GainNode; filter: BiquadFilterNode };
  private next: Record<string, number> = {};
  private water = 0; private scanT = 0;
  private stepDist = 0; private hoofDist = 0; private wasGround = true; private airT = 0;
  private inRoom = false;
  private lastFoot = -9; private lastHoof = -9; private gait = 0; private moveT = 0; // (ctx time of the last step / hoof set off by a real foot; s on the move)
  private birdsongGain = 1.0;
  /** Surface under the player, for the footsteps. */
  surface: Surface = 'grass';

  private init() {
    const m = mixer(); if (!m) return false; this.m = m;
    this.wind = m.loop('ambience', 'lowpass', 400, 0.7);
    this.waves = m.loop('ambience', 'lowpass', 600, 0.5);
    this.murmur = m.loop('ambience', 'bandpass', 700, 1.4);
    this.rumble = m.loop('ambience', 'lowpass', 90, 0.8);
    this.fireBed = m.loop('ambience', 'bandpass', 420, 0.7);
    return true;
  }

  /** A foot of his came down (player/Player.js STEP): a step on the ground under him. */
  foot(speed: number) {
    const m = this.m; if (!m || m.ctx.state !== 'running' || speed < 0.4) return;
    this.lastFoot = m.ctx.currentTime;
    if (!footstep(this.surface, speed)) this.step(m.ctx.currentTime, Math.min(1, 0.35 + speed / 10));
  }
  /** A hoof of the horse he rides landed (world/Horse.ts). */
  hoof() {
    const m = this.m; if (!m || m.ctx.state !== 'running') return;
    this.lastHoof = m.ctx.currentTime;
    if (!hoofSound(this.surface, this.gait, null)) this.hoofSynth(m.ctx.currentTime, this.gait >= 4);
  }

  update(dt: number, s: AmbienceState) {
    if (!this.m && !this.init()) return;
    const m = this.m!, c = m.ctx; if (c.state !== 'running') return;
    const now = c.currentTime, night = 1 - s.day, inside = s.room ? 0.25 : 1;
    this.gait = s.horse == null ? 0 : Math.abs(s.horse) < 0.5 ? 0 : Math.abs(s.horse) < 3.8 ? 1 : Math.abs(s.horse) < 7.5 ? 2 : Math.abs(s.horse) < 12 ? 3 : 4;
    this.inRoom = s.room;
    this.birdsongGain = s.birdsongGain ?? 1.0;
    if ((this.scanT -= dt) <= 0) { // how much sea is nearby (eight samples 25 and 60 m out)
      this.scanT = 0.5; let n = 0;
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; for (const r of [25, 60]) if (s.heightAt(s.x + Math.cos(a) * r, s.z + Math.sin(a) * r) < -0.5) n += r === 25 ? 1 : 0.5; }
      this.water = Math.min(1, n / 6);
    }
    // beds (Section 5.1: 450Hz low-pass filter on exterior wind/waves when inside a room)
    const high = Math.min(1, Math.max(0, (s.alt - 60) / 300));
    const w = (0.03 + 0.12 * high + (s.region === 'glasswind' || s.region === 'dunes' ? 0.04 : 0)) * inside;
    this.wind.gain.gain.setTargetAtTime(w, now, 1.5);
    this.wind.filter.frequency.setTargetAtTime(s.room ? 450 : 300 + 500 * high + 200 * Math.sin(now * 0.23) ** 2, now, s.room ? 0.35 : 1); // gusts or 450Hz indoor cutoff
    const swell = 0.6 + 0.4 * Math.sin(now * 0.7) * Math.sin(now * 0.31);
    this.waves.gain.gain.setTargetAtTime(this.water * 0.12 * swell * inside, now, 0.4);
    this.waves.filter.frequency.setTargetAtTime(s.room ? 450 : 400 + 500 * swell, now, 0.4);
    this.murmur.gain.gain.setTargetAtTime(s.town ? (0.018 + 0.012 * Math.sin(now * 1.7) ** 2) * (0.4 + 0.6 * s.day) * inside : 0, now, 0.8);
    this.murmur.filter.frequency.setTargetAtTime(s.room ? 450 : 550 + 300 * Math.sin(now * 3.1) ** 2, now, 0.15); // voice-like formant drift
    this.rumble.gain.gain.setTargetAtTime(s.region === 'caldera' ? 0.2 * inside : 0, now, 2);
    // a campfire: a low breathing roar, and it spits and cracks
    const fire = s.fire ?? 0;
    this.fireBed.gain.gain.setTargetAtTime(fire * 0.05 * (0.8 + 0.2 * Math.sin(now * 2.3) * Math.sin(now * 0.9)) * inside, now, 0.3);
    this.every('crackle', now, 0.09, 0.7, fire > 0.02, () => this.crackle(now, fire));
    // creatures and town details, each on its own random timer
    const quiet = s.rain > 0.3 || s.room;
    this.every('bird', now, 1.5 / Math.max(0.4, this.birdsongGain), 5 / Math.max(0.4, this.birdsongGain), !quiet && this.birdsongGain > 0.2 && s.day > 0.6 && FOREST.has(s.region) && !s.town && s.alt < 330, () => this.bird(now));
    this.every('cricket', now, 0.2, 0.9, !quiet && night > 0.6 && s.region !== 'frost' && s.region !== 'caldera' && s.alt < 330, () => this.cricket(now));
    this.every('frog', now, 0.8, 3, !quiet && night > 0.5 && (s.region === 'marches' || (this.water > 0.3 && s.region !== 'coast')), () => this.frog(now));
    this.every('owl', now, 12, 30, !quiet && night > 0.7 && (s.region === 'amberwood' || s.region === 'duskbloom'), () => this.owl(now));
    this.every('gull', now, 6, 16, s.day > 0.5 && this.water > 0.4 && s.region === 'coast', () => this.gull(now));
    this.every('chime', now, 4, 12, s.town, () => this.chime(now));
    this.every('hammer', now, 8, 20, s.town && s.day > 0.6 && !s.room, () => this.hammer(now));
    // footsteps / hooves
    // (the open land is grass only where grass is drawn: bare soil, a road and stone sounded like a meadow)
    const wading = !s.raised && !s.room && s.heightAt(s.x, s.z) < -0.15 && s.alt < 0.3; // (the same rules as main.ts groundAt)
    this.surface = s.swimming || wading ? 'water' : s.room ? 'wood' : s.town ? 'stone' : s.region === 'dunes' ? 'sand' : s.region === 'frost' || s.alt > 330 ? 'snow'
      : s.raised ? 'stone' : s.region === 'caldera' || s.region === 'ruins' || (s.grassy ?? 1) < GRASS_STEP ? 'dirt' : 'grass';
    // (stand-ins: only while no real foot or hoof has come down for a second)
    if (s.horse != null) {
      this.hoofDist += Math.abs(s.horse) * dt;
      const len = Math.abs(s.horse) > 12 ? 2.6 : 0.55;
      if (this.hoofDist > len) { this.hoofDist = 0; if (now - this.lastHoof > 1) this.hoof(); }
    } else if (s.onGround && !s.climbing && s.speed > 0.4) {
      this.stepDist += s.speed * dt;
      const len = Math.min(2.2, 0.7 + s.speed * 0.2);
      // (a stand-in only once he has been on the move a second with no foot of his own coming down: none before his first real step)
      if (this.stepDist > len) { this.stepDist = 0; if (now - this.lastFoot > 1 && this.moveT > 1) { this.foot(s.speed); this.lastFoot = now - 2; } }
    } else if (s.swimming && s.speed > 0.4) { // a stroke through the water every couple of metres
      this.stepDist += s.speed * dt;
      if (this.stepDist > 2.4) { this.stepDist = 0; this.foot(4); }
    }
    this.moveT = s.onGround && !s.climbing && s.horse == null && s.speed > 0.4 ? this.moveT + dt : 0;
    if (!s.onGround && !s.swimming && !s.climbing && s.horse == null) this.airT += dt;
    else { if (!this.wasGround && this.airT > 0.45 && !landing(this.surface, this.airT)) this.step(now, 1.4); this.airT = 0; } // landing
    this.wasGround = s.onGround;
  }

  private every(k: string, now: number, a: number, b: number, on: boolean, fn: () => void) {
    if (!on) { this.next[k] = 0; return; }
    if (!this.next[k]) this.next[k] = now + rand(a, b);
    if (now >= this.next[k]) { fn(); this.next[k] = now + rand(a, b); }
  }

  /** One footstep on the current surface (v: loudness, 1 = a run). */
  step(now: number, v = 1) {
    const m = this.m; if (!m) return;
    const g = 0.12 * v, p = rand(-0.1, 0.1);
    switch (this.surface) {
      case 'stone': m.burst('sfx', now, 0.05, 2400, 1200, g, 2.5, 'bandpass', p); m.tone('sfx', now, 0.04, 180, 120, g * 0.5, 'triangle', p); break;
      case 'wood':
        m.tone('sfx', now, 0.09, 140, 90, g * 1.2, 'triangle', p);
        m.burst('sfx', now, 0.05, 900, 500, g * 0.6, 2, 'bandpass', p);
        if (this.inRoom) m.tone('sfx', now + 0.035, 0.18, 220, 135, g * 0.42, 'sine', p); // indoor acoustic reverb resonance
        break;
      case 'snow': for (let i = 0; i < 4; i++) m.burst('sfx', now + i * 0.018, 0.04, 3000, 1500, g * 0.7, 3, 'bandpass', p); break;
      case 'sand': m.burst('sfx', now, 0.13, 5000, 2500, g * 0.5, 0.8, 'highpass', p); break;
      case 'water': m.burst('sfx', now, 0.25, 1800, 500, g * 1.3, 0.8, 'bandpass', p); break;
      case 'dirt': m.burst('sfx', now, 0.07, 700, 300, g, 1.2, 'bandpass', p); break;
      default: m.burst('sfx', now, 0.09, 1600, 700, g * 0.8, 0.9, 'bandpass', p); m.burst('sfx', now + 0.02, 0.05, 4000, 3000, g * 0.3, 2, 'bandpass', p);
    }
  }
  private crackle(now: number, k: number) { // a snap of a few ms, sometimes a pop under it
    const m = this.m!, p = rand(-0.5, 0.5);
    m.burst('ambience', now, rand(0.008, 0.025), rand(2200, 5200), rand(1200, 2400), 0.06 * k, 3, 'bandpass', p);
    if (Math.random() < 0.2) m.tone('ambience', now, 0.04, rand(240, 420), rand(120, 200), 0.05 * k, 'triangle', p);
  }
  private hoofSynth(now: number, gallop: boolean) {
    const m = this.m!, hits = gallop ? [0, 0.07, 0.15] : [0];
    for (const d of hits) {
      if (this.surface === 'stone') { m.tone('sfx', now + d, 0.05, 700, 400, 0.12, 'triangle'); m.burst('sfx', now + d, 0.04, 3000, 1800, 0.08, 3); }
      else { m.burst('sfx', now + d, 0.08, 600, 250, 0.2, 1.2, 'bandpass'); m.tone('sfx', now + d, 0.07, 110, 70, 0.14, 'sine'); }
    }
  }
  private bird(now: number) { // a phrase of 2-6 quick whistled sweeps
    const m = this.m!, n = Math.floor(rand(2, 7)), base = rand(2200, 4200), p = rand(-0.8, 0.8), up = Math.random() < 0.5, gain = 0.035 * this.birdsongGain;
    for (let i = 0; i < n; i++) { const t = now + i * rand(0.08, 0.16), f = base * rand(0.9, 1.15); m.tone('ambience', t, 0.07, up ? f : f * 1.3, up ? f * 1.35 : f, gain, 'sine', p, 0.3); }
  }
  private cricket(now: number) { // three fast chirps at ~4.6 kHz
    const m = this.m!, f = rand(4300, 5000), p = rand(-0.9, 0.9);
    for (let i = 0; i < 3; i++) m.tone('ambience', now + i * 0.045, 0.03, f, f, 0.012, 'sine', p);
  }
  private frog(now: number) {
    const m = this.m!, f = rand(180, 320), p = rand(-0.9, 0.9);
    m.tone('ambience', now, 0.12, f, f * 0.7, 0.05, 'square', p); if (Math.random() < 0.5) m.tone('ambience', now + 0.18, 0.1, f, f * 0.75, 0.04, 'square', p);
  }
  private owl(now: number) { const m = this.m!, p = rand(-0.7, 0.7); m.tone('ambience', now, 0.35, 420, 380, 0.05, 'sine', p, 0.5, 0.08); m.tone('ambience', now + 0.55, 0.6, 400, 340, 0.05, 'sine', p, 0.5, 0.1); }
  private gull(now: number) { const m = this.m!, p = rand(-0.9, 0.9); for (let i = 0; i < 3; i++) m.tone('ambience', now + i * 0.22, 0.2, 1500, 900, 0.03, 'sawtooth', p, 0.3, 0.03); }
  private chime(now: number) { // furin: a glass bell
    const m = this.m!, f = [1760, 2093, 2349, 2637][Math.floor(Math.random() * 4)], p = rand(-0.6, 0.6);
    m.tone('ambience', now, 1.6, f, f, 0.02, 'sine', p, 0.4); m.tone('ambience', now, 1.2, f * 2.7, f * 2.7, 0.006, 'sine', p);
  }
  private hammer(now: number) { const m = this.m!, p = rand(-0.5, 0.5); for (let i = 0; i < 3; i++) m.tone('ambience', now + i * 0.42, 0.3, 1900, 1850, 0.015, 'triangle', p, 0.4); }
}
