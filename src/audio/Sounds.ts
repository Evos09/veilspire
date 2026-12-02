/**
 * Recorded sound effects: swings, hits, footsteps, hooves, creatures' cries (public/assets/audio, made by
 * tools/build_audio.mjs from the recordings listed in assets_src/LICENSES_AUDIO.md). A bank holds a few takes of one
 * sound; play() picks one at random (never the one it played last), a little higher or lower and louder or softer each
 * time, so a run of footsteps or a combo never repeats itself. The takes of a group are one file (a sprite) decoded once
 * at load into one buffer; a take plays as a slice of it, so the first swing costs no more than the hundredth.
 * Sounds with a place in the world (a mob, another rider, a horse) go through a panner (equal-power, inverse distance)
 * and are not started at all beyond FAR m; the listener follows the camera (listen(), every frame, no allocation).
 * play() returns false while a bank is not loaded (or failed to): the caller falls back to its synthesised sound.
 * Author: Claude.
 */
import { mixer, type Bus } from './Mixer.js';

/** Options of one play(). */
export interface PlayOpts {
  /** loudness (1 = the bank's own) */ gain?: number;
  /** playback rate: pitch and speed (1 = as recorded) */ rate?: number;
  /** random pitch spread, a fraction (default 0.05) */ vary?: number;
  /** a place in the world: the sound is panned and fades with distance from the camera */ at?: { x: number; y: number; z: number } | null;
  /** distance (m) at which a placed sound is at full loudness (default 4) */ ref?: number;
  /** s from now */ delay?: number;
  /** the bus (default sfx) */ bus?: Bus;
  /** dip the music and ambience under it (0..1) */ duck?: number;
}
interface Bank { buf: string; c: [number, number][]; last: number }
const FAR = 70; // m: placed sounds farther than this are not played
const MAX_VOICES = 40;

class Sounds {
  /** The groups' buffers, by group name, once decoded. */
  private bufs: Record<string, AudioBuffer> = {};
  private banks: Record<string, Bank> = {};
  private voices = 0;
  private lx = 0; private ly = 0; private lz = 0;
  /** Debug (window.__veil.sounds): set to [] to record every sound played; [time, bank, take, gain, rate, distance]. */
  log: [number, string, number, number, number, number][] | null = null;
  /** Slow motion (player/Combat.js slowMo): a sound with a place in the world plays at worldRate of its pitch and speed, his own at selfRate. */
  worldRate = 1; selfRate = 1;
  /** Debug: plays refused (no bank yet, too far, too many voices). */
  missed: Record<string, number> = {};
  private loading: Promise<void> | null = null;
  private readonly ended = () => { this.voices--; };

  /** Fetch and decode every group (main.ts, during loading). Resolves when all are in, or failed (logged). */
  load(base = 'assets/audio/') {
    return this.loading ??= (async () => {
      const M = mixer(); if (!M) return;
      try {
        const man = await (await fetch(base + 'sounds.json')).json() as { groups: Record<string, string>; banks: Record<string, { g: string; c: [number, number][] }> };
        await Promise.all(Object.entries(man.groups).map(async ([g, file]) => {
          try { this.bufs[g] = await M.ctx.decodeAudioData(await (await fetch(base + file)).arrayBuffer()); }
          catch (e) { console.error(`sound group "${g}" (${file}) could not be loaded: its sounds stay synthesised`, e); }
        }));
        for (const [name, b] of Object.entries(man.banks)) if (this.bufs[b.g]) this.banks[name] = { buf: b.g, c: b.c, last: -1 };
      } catch (e) { console.error('recorded sounds could not be loaded (assets/audio/sounds.json): every sound stays synthesised', e); }
    })();
  }

  /** True when this bank's takes are decoded and ready. */
  has(bank: string) { return !!this.banks[bank]; }
  /** How many takes a bank has (0 when not loaded). */
  takes(bank: string) { return this.banks[bank]?.c.length ?? 0; }

  /**
   * Play a take of `bank`. False if it is not loaded (then the caller plays its synthesised stand-in), and also when it
   * is placed too far away or too many voices are sounding already (then nothing should play).
   */
  play(bank: string, o: PlayOpts = {}) {
    const B = this.banks[bank], M = mixer();
    if (!B || !M || M.ctx.state !== 'running') { this.missed[bank] = (this.missed[bank] ?? 0) + 1; return false; }
    let dist = 0;
    if (o.at) { dist = Math.hypot(o.at.x - this.lx, o.at.y - this.ly, o.at.z - this.lz); if (dist > FAR) return true; }
    if (this.voices >= MAX_VOICES) { this.missed[bank] = (this.missed[bank] ?? 0) + 1; return true; }
    const c = M.ctx, n = B.c.length;
    let i = Math.floor(Math.random() * (n > 1 ? n - 1 : 1)); if (n > 1 && i >= B.last) i++; B.last = i; // (never the same take twice running)
    const [off, dur] = B.c[i], vary = o.vary ?? 0.05;
    const rate = (o.rate ?? 1) * (o.at ? this.worldRate : this.selfRate) * (1 + (Math.random() * 2 - 1) * vary), gain = (o.gain ?? 1) * (0.88 + Math.random() * 0.24);
    const src = c.createBufferSource(); src.buffer = this.bufs[B.buf]; src.playbackRate.value = rate;
    const g = c.createGain(); g.gain.value = gain;
    src.connect(g);
    if (o.at) {
      const p = c.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = o.ref ?? 4; p.rolloffFactor = 1.1; p.maxDistance = FAR;
      if (p.positionX) { p.positionX.value = o.at.x; p.positionY.value = o.at.y; p.positionZ.value = o.at.z; } else p.setPosition(o.at.x, o.at.y, o.at.z);
      g.connect(p).connect(M.bus[o.bus ?? 'sfx']);
    } else g.connect(M.bus[o.bus ?? 'sfx']);
    src.onended = this.ended; this.voices++;
    src.start(c.currentTime + (o.delay ?? 0), off, dur);
    if (o.duck) M.duck(o.duck);
    if (this.log && this.log.length < 4000) this.log.push([+c.currentTime.toFixed(3), bank, i, +gain.toFixed(3), +rate.toFixed(3), +dist.toFixed(1)]);
    return true;
  }

  /** Every frame: the listener at the camera, facing where it looks. */
  listen(camera: { matrixWorld: { elements: ArrayLike<number> } }) {
    const M = mixer(); if (!M) return;
    const e = camera.matrixWorld.elements, L = M.ctx.listener;
    this.lx = e[12]; this.ly = e[13]; this.lz = e[14];
    if (L.positionX) {
      L.positionX.value = e[12]; L.positionY.value = e[13]; L.positionZ.value = e[14];
      L.forwardX.value = -e[8]; L.forwardY.value = -e[9]; L.forwardZ.value = -e[10]; L.upX.value = e[4]; L.upY.value = e[5]; L.upZ.value = e[6];
    } else { L.setPosition(e[12], e[13], e[14]); L.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]); }
  }

  /** Debug: the loudest sample at the speakers (after the master compressor) over `ms`, in dBFS. */
  async peak(ms = 1000) {
    const M = mixer(); if (!M) return -Infinity;
    const a = M.ctx.createAnalyser(); a.fftSize = 2048; M.out.connect(a);
    const d = new Float32Array(a.fftSize); let pk = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < ms) { a.getFloatTimeDomainData(d); for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i])); await new Promise(r => setTimeout(r, 20)); }
    M.out.disconnect(a);
    return 20 * Math.log10(Math.max(1e-9, pk));
  }
}

let shared: Sounds | null = null;
/** The game's recorded sounds (one set, created on first use). */
export function sounds() { return shared ??= new Sounds(); }
