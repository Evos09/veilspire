import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ITEMS, WARDEN_BLADE, RANDOM_GEAR, slug } from '../data/items.js';
import { TOWNS } from '../data/world.js';
import { PRICES } from '../data/shops.js';
import { MOVES, MOVE_FRAMES_60, weaponMaxDurability, classOf, FINISHERS, drawBow, BODY_GAP } from './Weapons.js';
import { dashCost } from '../data/weapons.js';
import { HitDirections, ParryFlash } from './CombatFx.js';
import { mixer } from '../audio/Mixer.js';
import { sounds } from '../audio/Sounds.js';
import { bodyOf } from '../audio/Foley.js';

// Combat: light combo (LMB), heavy/special (RMB), dodge (Q), parry (C), draw/sheathe (X), eat (R).
// Hits are checked against mobs inside the weapon's reach + swing arc (a thrust: a narrow line) during each move's strike
// window. A weapon's own numbers (data/weapons.js: speed, reach, stamina, stagger, crit, durability, its trait) are read here.
//  - light combo: 3-6 hits per weapon class (data/weapons.js combo), later hits harder, the last an ender
//  - a bow: hold attack to draw, let go to shoot (BowShots below); a pooled arrow, no allocation per shot
//  - right click mid-combo: a finisher that depends on the hit you are on (Weapons.js FINISHERS)
//  - hold left click: charged dash attack; attack while sprinting: running slash; attack in the air: plunge
//    (you drop and slam the ground around you)
//  - Q dodges: a roll forward (or with W), a sidestep with A / D, a backflip with S; all dodge attacks
//  - attack just after a dodge: a lunging counter thrust
//  - dodge an attack at the last moment (a perfect dodge): Flurry Rush. The world slows for a moment; attack to
//    rush the enemy with eight quick cuts
//  - a hit counter counts your chain of hits
// Mob HP goes through the server when online (so every player sees the same wounds and kills).

const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _jit = new THREE.Vector3();
export const inTown = p => TOWNS.some(t => Math.hypot(p.x - t.p[0], p.z - t.p[1]) < t.r);
/** What a raw ingredient is worth (mon): its market price, or a guess from its rarity for meat and fish (eatBest). */
const worth = id => PRICES[id] ?? { common: 15, fine: 40, rare: 100 }[ITEMS[id].rarity] ?? 15;

// A swing's whoosh per family: seconds, band-pass start and end (Hz), loudness (the synthesised stand-in)
const WHOOSH = { sword: [0.22, 1600, 500, 0.25], spear: [0.15, 2400, 1000, 0.2], polearm: [0.32, 1200, 420, 0.3], axe: [0.26, 780, 260, 0.32], club: [0.42, 420, 120, 0.44], dagger: [0.09, 3000, 1500, 0.15], bow: [0.2, 1200, 500, 0.18] };
// The recorded whoosh of each family (audio/Sounds.ts banks, tools/audio_recipe.mjs): [light, heavy] (a yari is two-handed,
// so every blow of it counts as heavy: it still thrusts)
const SWING = { sword: ['swing_blade', 'swing_heavy'], spear: ['swing_thrust', 'swing_thrust'], polearm: ['swing_heavy', 'swing_heavy'], axe: ['swing_blunt', 'swing_blunt'], club: ['swing_blunt', 'swing_blunt'], dagger: ['swing_dagger', 'swing_blade'], bow: ['swing_blunt', 'swing_blunt'] };
/** Pitch of a weapon's sounds by its weight (its poise): a tanto's flick is high and quick, a kanabo's swing low and slow. */
const heft = cls => THREE.MathUtils.clamp(1.12 - (cls?.poise ?? 20) / 220, 0.74, 1.12);
// ---------------------------------------------------------------- the blade's sounds
// Recorded first (audio/Sounds.ts: swings, hits, parries, draws, the bow); the tiny WebAudio synth below stands in where
// a recording did not load, and still makes the small cues (pickups, level up). All through the shared mixer's buses
// (audio/Mixer.ts), so the effects and voices volumes apply.
class Sfx {
  get c() { return mixer()?.ctx ?? null; }
  get out() { return mixer().bus.sfx; }
  noise(dur, f0, f1, gain, q = 1) {
    const c = this.c; if (!c) return;
    const n = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate), d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = n; f.type = 'bandpass'; f.Q.value = q; f.frequency.setValueAtTime(f0, c.currentTime); f.frequency.exponentialRampToValueAtTime(f1, c.currentTime + dur);
    g.gain.setValueAtTime(gain, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    s.connect(f).connect(g).connect(this.out); s.start();
  }
  tone(dur, f0, f1, gain, type = 'sine') {
    const c = this.c; if (!c) return;
    const o = c.createOscillator(), g = c.createGain(); o.type = type;
    o.frequency.setValueAtTime(f0, c.currentTime); o.frequency.exponentialRampToValueAtTime(f1, c.currentTime + dur);
    g.gain.setValueAtTime(gain, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    o.connect(g).connect(this.out); o.start(); o.stop(c.currentTime + dur);
  }
  /** The whoosh of a swing: by weapon family and weight (the air a thin blade and an iron club push aside is not the same). */
  swing(heavy, family = 'sword', cls = null) {
    const k = heft(cls);
    if (sounds().play((SWING[family] ?? SWING.sword)[heavy ? 1 : 0], { gain: 0.5 + (cls?.poise ?? 20) / 220 + (heavy ? 0.12 : 0), rate: k * (heavy ? 0.95 : 1), vary: 0.06 })) return;
    const W = WHOOSH[family] ?? WHOOSH.sword, m = heavy ? 1.3 : 1;
    this.noise(W[0] * m, W[1] / (heavy ? 1.6 : 1), W[2] / (heavy ? 2 : 1), W[3] * (heavy ? 1.3 : 1), 0.8);
  }
  /**
   * The blow landing, by what it is and what it meets (Foley.bodyOf): a blade cuts flesh, rings on armour, cracks on stone,
   * chops into bark; wood and clubs thud. A critical is heavier (bone and a deeper blow under it); a heavy weapon adds weight.
   */
  hit(crit, family = 'sword', material = 'metal', cls = null, body = 'flesh') {
    const S = sounds(), blunt = family === 'club' || material === 'wood', k = heft(cls) * (crit ? 0.94 : 1), heavyW = (cls?.poise ?? 20) >= 38;
    const bank = body === 'metal' ? (blunt ? 'block' : 'hit_metal') : body === 'stone' ? 'hit_stone' : body === 'wood' ? 'hit_wood' : blunt ? 'hit_blunt' : 'hit_flesh'; // (a bokken on a body thuds like a club, it does not knock like wood on wood)
    if (S.play(bank, { gain: crit ? 1 : 0.82, rate: family === 'axe' && bank === 'hit_flesh' ? k * 0.88 : k, duck: crit ? 0.35 : 0.18 })) {
      if (crit && body === 'flesh') S.play('hit_crit', { gain: 0.75, rate: k });
      if (heavyW || family === 'club') S.play('thump', { gain: 0.35 + (crit ? 0.2 : 0), rate: 1.05 * k });
      if (body === 'stone' && !blunt) S.play('hit_metal', { gain: 0.35, rate: 1.1 });
      return;
    }
    if (family === 'club') { this.tone(0.24, crit ? 130 : 95, 40, 0.75, 'triangle'); this.noise(0.14, 700, 180, 0.42, 1.2); return; }
    if (material === 'wood') { this.tone(0.1, crit ? 340 : 260, 110, 0.4, 'square'); this.noise(0.06, 1600, 700, 0.22, 2); return; }
    if (family === 'axe') { this.tone(0.18, crit ? 180 : 130, 50, 0.6, 'triangle'); this.noise(0.1, 2100, 600, 0.36, 1.6); return; }
    if (family === 'dagger' || family === 'spear') { this.tone(0.08, crit ? 340 : 260, 90, 0.34, 'triangle'); this.noise(0.05, 4400, 2200, 0.26, 3); return; }
    this.tone(0.15, crit ? 220 : 160, 50, 0.5, 'triangle'); this.noise(0.08, 3000, 1200, 0.3, 2);
  }
  /** The bow drawn. */
  draw() { if (!sounds().play('bow_draw', { gain: 0.55, vary: 0.04 })) this.noise(0.25, 500, 900, 0.07, 2); }
  /** The string let go (k: how far it was drawn) and the arrow away. */
  twang(k) {
    const S = sounds();
    if (S.play('bow_release', { gain: 0.45 + 0.4 * k, rate: 0.94 + 0.1 * k })) { S.play('arrow_fly', { gain: 0.3 * k, delay: 0.03 }); return; }
    this.tone(0.2, 240 + 160 * k, 110, 0.18 + 0.1 * k, 'triangle'); this.noise(0.1, 2400, 800, 0.14, 2);
  }
  /** An arrow into a body (`body`: what it is made of, Foley.bodyOf), or 'stuck' in the ground or a wall; placed at `at`. */
  arrow(at, body = 'flesh') {
    const S = sounds();
    if (body === 'stuck') return S.play('arrow_stick', { gain: 0.5, at, ref: 3 });
    if (S.play(body === 'metal' || body === 'stone' ? 'hit_metal' : 'arrow_flesh', { gain: body === 'flesh' || body === 'wood' ? 0.8 : 0.45, rate: body === 'metal' || body === 'stone' ? 1.25 : 1, at, ref: 6 })) return true;
    this.hit(false, 'dagger', 'metal'); return false;
  }
  /** Out comes the blade (steel from the scabbard), or back in it; a wooden sword, a club, a spear or a bow off the belt or back. */
  sheath(out, cls) {
    const steel = cls && cls.material === 'metal' && (cls.family === 'sword' || cls.family === 'dagger');
    sounds().play(steel ? (out ? 'draw_blade' : 'sheathe_blade') : 'draw_soft', { gain: steel ? 0.55 : 0.45, rate: steel ? heft(cls) * 1.04 : 1, delay: out ? 0.16 : 0.06 }); // (as the hand closes on the grip: Player.js DRAW_GRASP)
  }
  /** The blade raised to parry. */
  guard() { if (!sounds().play('guard', { gain: 0.5 })) this.tone(0.08, 600, 900, 0.08, 'triangle'); }
  /** A perfect parry: steel rings on steel. Blocked (the guard up, but late): a duller clash. */
  parried(perfect) {
    if (sounds().play(perfect ? 'parry' : 'block', { gain: perfect ? 1 : 0.8, rate: perfect ? 1 + Math.random() * 0.05 : 0.95, duck: perfect ? 0.4 : 0.2 })) return;
    if (perfect) { this.tone(0.45, 2200, 1400, 0.22, 'triangle'); this.noise(0.12, 5000, 2500, 0.25, 4); }
  }
  /** A dodge: a roll along the ground, or a sidestep / backflip through the air. */
  dodge(style) { if (!sounds().play(style === 'roll' ? 'roll' : 'leap', { gain: 0.55 })) this.noise(0.18, 1200, 500, 0.12, 1); }
  /**
   * A blow taken: the impact on him (claws and fists thud, a blade cuts; a big body hits harder) and, now and then, his
   * own cry (not on every hit: one at most every 0.9 s).
   */
  hurt(mob = null) {
    const S = sounds(), big = mob ? (mob.def.height ?? 1.5) * mob.def.scale : 1.5;
    if (!S.play(mob?.weapon ? 'hit_flesh' : 'hit_blunt', { gain: 0.8, rate: THREE.MathUtils.clamp(1.15 - big * 0.08, 0.7, 1.1), duck: 0.25 })) { this.tone(0.25, 140, 60, 0.4, 'sawtooth'); return; }
    if (big > 2.2) S.play('thump', { gain: Math.min(0.8, big * 0.12), rate: 0.9 });
    const now = performance.now();
    if (now - (this.cryT ?? -1e9) > 900 && Math.random() < 0.8) { this.cryT = now; S.play('player_hurt', { gain: 0.6, bus: 'voice', vary: 0.03 }); }
  }
  /** His effort on a heavy blow, sometimes (never two within 2.5 s: a grunt on every swing wears thin fast). */
  effort(chance = 0.4) {
    const now = performance.now(); if (now - (this.effortT ?? -1e9) < 2500 || Math.random() > chance) return;
    this.effortT = now; sounds().play('player_effort', { gain: 0.5, bus: 'voice', vary: 0.03, delay: 0.05 });
  }
  /** His last cry. */
  death() { sounds().play('player_death', { gain: 0.75, bus: 'voice' }); }
  /** A ground slam: a monster's (at `at`), or his own plunge landing (`at` null). */
  slam(at = null) {
    if (sounds().play('slam', { gain: 0.95, rate: 0.9, at, ref: 10, duck: 0.4 })) { sounds().play('thump', { gain: 0.6, rate: 0.7, at, ref: 10 }); return; }
    this.tone(0.6, 80, 30, 0.7, 'sine'); this.noise(0.5, 400, 80, 0.4);
  }
  /** A blow on a tree (world/Woodcutting.ts): an axe bites in, anything else knocks. */
  chop(hard) { if (!sounds().play('hit_wood', { gain: hard ? 0.8 : 0.5, rate: hard ? 0.95 : 1.1 })) { this.noise(0.07, hard ? 1500 : 1000, 500, hard ? 0.2 : 0.11, 1.3); this.tone(0.12, hard ? 210 : 170, 90, hard ? 0.2 : 0.09, 'triangle'); } }
  pickup() { this.tone(0.12, 880, 1320, 0.12); }
  level() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(0.3, f, f, 0.15), i * 110)); }
  fracturePing() { if (sounds().play('ping', { gain: 0.6 })) return; this.tone(0.28, 2400, 1850, 0.32, 'sine'); this.tone(0.18, 3600, 2900, 0.22, 'triangle'); }
  shatter() { if (sounds().play('shatter', { gain: 0.9, duck: 0.3 })) return; this.noise(0.38, 4200, 900, 0.45, 1.8); this.tone(0.32, 1900, 320, 0.38, 'sawtooth'); }
}

// ---------------------------------------------------------------- slash trail ribbon
class Trail {
  constructor(scene) {
    this.N = 40; this.samples = []; this.pool = [];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.N * 2 * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.N * 2 * 3), 3));
    const idx = []; for (let i = 0; i < this.N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; scene.add(this.mesh);
    this.color = new THREE.Color('#ffffff');
  }
  push(base, tip) {
    const S = this.samples, a = S[0], z = S[1];
    if (a) { // (a sample between frames, on the curve so far: at 30 fps a fast cut was a fan of flat panels)
      const m = this.pool.pop() ?? { b: new THREE.Vector3(), t: new THREE.Vector3(), age: 0 };
      m.b.addVectors(a.b, base).multiplyScalar(0.5); m.t.addVectors(a.t, tip).multiplyScalar(0.5); m.age = a.age * 0.5;
      if (z) { m.b.x += (a.b.x - z.b.x) * 0.12; m.b.y += (a.b.y - z.b.y) * 0.12; m.b.z += (a.b.z - z.b.z) * 0.12; m.t.x += (a.t.x - z.t.x) * 0.12; m.t.y += (a.t.y - z.t.y) * 0.12; m.t.z += (a.t.z - z.t.z) * 0.12; }
      S.unshift(m);
    }
    const s = this.pool.pop() ?? { b: new THREE.Vector3(), t: new THREE.Vector3(), age: 0 }; // (kept and reused: two vectors a frame in every swing)
    s.b.copy(base); s.t.copy(tip); s.age = 0; S.unshift(s);
    while (S.length > this.N) this.pool.push(S.pop());
  }
  update(dt) {
    const S = this.samples; for (let i = 0; i < S.length; i++) S[i].age += dt;
    while (S.length && S[S.length - 1].age > 0.22) this.pool.push(S.pop());
    if (!S.length && !this.mesh.visible) return; // (nothing to draw and nothing was: no upload)
    const P = this.mesh.geometry.attributes.position.array, C = this.mesh.geometry.attributes.color.array, c = this.color;
    for (let i = 0; i < this.N; i++) {
      const s = S[Math.min(i, S.length - 1)];
      if (!s) { P.fill(0); C.fill(0); break; }
      // Luminous HDR edge ribbon (catches selective bloom for crisp BotW-style blade arcs)
      const age = Math.max(0, 1 - s.age / 0.24), f = age * age * Math.pow(1 - i / this.N, 1.35) * 1.85, o = i * 6;
      P[o] = s.b.x + (s.t.x - s.b.x) * 0.38; P[o + 1] = s.b.y + (s.t.y - s.b.y) * 0.38; P[o + 2] = s.b.z + (s.t.z - s.b.z) * 0.38; P[o + 3] = s.t.x; P[o + 4] = s.t.y; P[o + 5] = s.t.z;
      C[o] = c.r * f * 0.08; C[o + 1] = c.g * f * 0.08; C[o + 2] = c.b * f * 0.12; C[o + 3] = c.r * f; C[o + 4] = c.g * f; C[o + 5] = c.b * f;
    }
    this.mesh.geometry.attributes.position.needsUpdate = this.mesh.geometry.attributes.color.needsUpdate = true;
    this.mesh.visible = S.length > 1;
  }
}

// ---------------------------------------------------------------- hit sparks
class Sparks {
  constructor(scene) {
    this.N = 240; this.i = 0; this.life = new Float32Array(this.N); this.vel = new Float32Array(this.N * 3); this.col = [];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.N * 3).fill(-9999), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.N * 3), 3));
    this.pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.16, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.pts.frustumCulled = false; scene.add(this.pts);
  }
  burst(p, color, n = 14, speed = 7) {
    const c = new THREE.Color(color), P = this.pts.geometry.attributes.position.array;
    for (let k = 0; k < n; k++) {
      const i = this.i = (this.i + 1) % this.N;
      P.set([p.x, p.y, p.z], i * 3);
      _v.randomDirection().multiplyScalar(speed * (0.3 + Math.random())); _v.y = Math.abs(_v.y) + 1;
      this.vel.set([_v.x, _v.y, _v.z], i * 3); this.life[i] = 0.5 + Math.random() * 0.3; this.col[i] = c;
    }
  }
  update(dt) {
    const P = this.pts.geometry.attributes.position.array, C = this.pts.geometry.attributes.color.array;
    for (let i = 0; i < this.N; i++) {
      if (this.life[i] <= 0) { C[i * 3] = C[i * 3 + 1] = C[i * 3 + 2] = 0; continue; }
      this.life[i] -= dt; this.vel[i * 3 + 1] -= 14 * dt;
      for (let j = 0; j < 3; j++) P[i * 3 + j] += this.vel[i * 3 + j] * dt;
      const f = Math.max(0, this.life[i]) * 3.8, c = this.col[i];
      C[i * 3] = c.r * f; C[i * 3 + 1] = c.g * f; C[i * 3 + 2] = c.b * f;
    }
    this.pts.geometry.attributes.position.needsUpdate = this.pts.geometry.attributes.color.needsUpdate = true;
  }
}

// Hold attack to charge a dash attack, release to lunge. Charging starts after HOLD_DASH seconds and fills in
// CHARGE_TIME; the dash costs the weapon's dashCost (data/weapons.js: a third at the shortest charge, all of it at full,
// heavier weapons more; never more than you have), and a full charge hits twice as hard and lunges 50% further. It is the
// one attack that costs stamina: swings, combos, finishers and bow shots are free (dodges, sprinting, climbing and swimming
// keep their costs), so out of stamina you can always swing, at full speed, but not charge a dash.
const HOLD_DASH = 0.25, CHARGE_TIME = 1.2;
const SWEEP_LUNGE = 4; // m: a move that carries him this far or more cuts the grass along its whole path (cutSwath)
// A slain Warden stays dead for 10 in-game days. One day is 24 real minutes (main.ts DAY_MINUTES), so that is 4 hours
// of real time. The deadline is saved with the story (story.slain), so a reload or a server restart does not revive it.
const BOSS_DEAD_DAYS = 10, DAY_REAL_S = 24 * 60, BOSS_RESPAWN_S = BOSS_DEAD_DAYS * DAY_REAL_S, MOB_RESPAWN_S = 60;
// Section 4.1.2 & 4.1.3 Frame-Accurate Parry & Perfect Dodge Constants (60fps):
// Parry active window on frames 3-9 (100ms), staggers attacker for 2.5s and drains 40% Poise.
// Perfect Dodge within 5 frames (83ms) triggers Flurry Rush (Ghost Cuts): FLURRY_WINDOW s to attack, 8 slashes at 1.25x damage.
const PARRY_DUR = 0.5, PARRY_START_FRAME = 3, PARRY_END_FRAME = 9, PARRY_WINDOW = 0.16, PARRY_ARC = 1.3;
const PERFECT_DODGE_FRAMES = 5, PERFECT_DODGE = 0.14, FLURRY_WINDOW = 1.1, COUNTER_WINDOW = 0.42; // crisp timing for earned parries & dodges
const NEAR_MISS = 1.8; // m past a blow's reach that a dodge out of its way still counts (mobFx)
// Its slow motion (slowMo): the world, and he, at a share of real time. While the dodge itself plays he slows with the
// world, so the moment reads as one, and the camera swings out to the side to frame him and the foe (Player.updateCamera);
// in the rush and the blows he chains after it he moves at SLOW_HERO against a world at SLOW_WORLD. Eased in over SLOW_IN
// and out over SLOW_OUT real seconds; SLOW_MAX s at most. (It was 0.12x for 3.2 s once: the boss stood all but still for
// three seconds, which from the player's seat is a hang; then the world alone at 0.25x, snapped on and off, unseen.)
const SLOW_DODGE_WORLD = 0.2, SLOW_DODGE_HERO = 0.45, SLOW_WORLD = 0.25, SLOW_HERO = 0.7, SLOW_IN = 0.15, SLOW_OUT = 0.45, SLOW_MAX = 7;
const HIT_STOP = 0.05, PARRY_STOP = 0.07; // s the blade hangs on impact: long enough to feel, never a stall; a new one replaces the last, they never add up
const GUARD_BREAK_DUR = 3.2;
const DODGE = { roll: { dur: 0.5, cost: 18 }, side: { dur: 0.34, cost: 12 }, back: { dur: 0.55, cost: 14 } };
// The backflip (S + Q, or S + Space with a weapon out): straight away from the foe he faces, FLIP_VY m/s up (0.66 m high,
// about half a second in the air: Player.update carries him back and plants his feet as he lands). Attack while it flies or
// up to FLIP_WINDOW s after it lands: a leaping strike at the foe in front (MOVES.flipStrike / flipThrust, its lunge set to
// reach them, FLIP_REACH at most); with a bow, a full-drawn shot at them instead. A blow dodged at its very start slows the
// world as any dodge does (Ghost Cuts).
const FLIP_VY = 5.4, FLIP_WINDOW = 0.5, FLIP_REACH = 9;

// ---------------------------------------------------------------- Section 4.2.2: 16-Shard Weapon Shatter Physics
class WeaponShards {
  constructor(scene) {
    this.maxShards = 16;
    this.shards = [];
    const geo = new THREE.TetrahedronGeometry(0.085, 0);
    geo.scale(0.6, 2.2, 0.35);
    this.mat = new THREE.MeshStandardMaterial({ color: '#dde4ec', metalness: 0.92, roughness: 0.18 });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, this.maxShards);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.name = 'weaponShatterShards';
    scene.add(this.mesh);
    this._m = new THREE.Matrix4();
    this._p = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._e = new THREE.Euler();
  }
  spawn16(origin, colorHex = '#dde4ec') {
    this.mat.color.set(colorHex);
    this.shards.length = 0;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const spd = 2.8 + Math.random() * 4.5;
      this.shards.push({
        x: origin.x + (Math.random() - 0.5) * 0.25,
        y: origin.y + (Math.random() - 0.5) * 0.25,
        z: origin.z + (Math.random() - 0.5) * 0.25,
        vx: Math.cos(a) * spd,
        vy: 3.2 + Math.random() * 4.2,
        vz: Math.sin(a) * spd,
        rx: Math.random() * 6,
        ry: Math.random() * 6,
        rz: Math.random() * 6,
        age: 0,
        maxAge: 1.15,
      });
    }
  }
  update(dt) {
    if (!this.shards.length) {
      if (this.mesh.count !== 0) this.mesh.count = 0;
      return;
    }
    let alive = 0;
    for (let i = 0; i < this.shards.length; i++) {
      const s = this.shards[i];
      s.age += dt;
      if (s.age >= s.maxAge) continue;
      s.vy -= 14.5 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.rx += 11 * dt;
      s.ry += 8 * dt;
      const sc = Math.max(0, 1 - s.age / s.maxAge);
      this._p.set(s.x, s.y, s.z);
      this._e.set(s.rx, s.ry, s.rz);
      this._q.setFromEuler(this._e);
      this._s.setScalar(sc);
      this._m.compose(this._p, this._q, this._s);
      this.mesh.setMatrixAt(alive, this._m);
      this.shards[alive] = s;
      alive++;
    }
    this.shards.length = alive;
    this.mesh.count = alive;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// glowing aura on the blade + a charge bar while a dash is being charged
class ChargeFx {
  /**
   * @param {HTMLElement} fxLayer the HUD's fx layer (the charge bar)
   * @param {THREE.Object3D} scene where the blade's light lives (setDetail)
   * @param {THREE.Object3D} [hand] the player's sword hand: the aura waits there hidden, so it is in the scene when the
   *   shaders are compiled at load (main.ts warmShaders)
   */
  constructor(fxLayer, scene, hand) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    // The blade's light stays in the scene, dark between charges (setDetail). It used to come and go with the aura: the
    // number of lights is part of every lit material's shader, so every charge relinked all of them, and the first one
    // (or the first after something new came into view) compiled them all again: the game froze as the dash began.
    this.light = new THREE.PointLight('#9fd0ff', 0, 4); this.scene = scene;
    this.group = new THREE.Group(); this.group.add(this.sprite); this.group.position.set(0, -0.45, 0); // along the blade
    this.group.visible = false; hand?.add(this.group);
    this.bar = document.createElement('div');
    this.bar.style.cssText = 'position:fixed;left:50%;bottom:22%;transform:translateX(-50%);width:12.5rem;height:0.5rem;border:0.0625rem solid rgba(255,255,255,.5);border-radius:0.25rem;background:rgba(0,0,0,.45);display:none;pointer-events:none;z-index:5';
    this.fill = document.createElement('div'); this.fill.style.cssText = 'height:100%;width:0;border-radius:0.1875rem';
    this.label = document.createElement('div'); this.label.style.cssText = 'position:absolute;top:-1.125rem;left:-2.5rem;right:-2.5rem;text-align:center;font:600 0.6875rem sans-serif;color:#dfe8ff;text-shadow:0 0.0625rem 0.125rem #000';
    this.bar.append(this.fill, this.label); (fxLayer || document.body).append(this.bar);
  }
  /** @param {number} cost the stamina this charge will take (data/weapons.js dashCost) */
  show(parent, lvl, capped, color, t, cost) {
    if (this.group.parent !== parent) parent?.add(this.group);
    this.group.visible = true;
    const pulse = 1 + 0.12 * Math.sin(t * (10 + 16 * lvl));
    this.sprite.scale.setScalar((0.25 + 0.9 * lvl) * pulse);
    this.sprite.material.color.set(color); this.light.color.set(color); this.light.intensity = 1 + 7 * lvl;
    this.group.updateWorldMatrix(true, false); this.light.position.setFromMatrixPosition(this.group.matrixWorld); // (the light follows the aura)
    this.bar.style.display = 'block'; this.fill.style.width = `${Math.round(lvl * 100)}%`;
    this.fill.style.background = capped ? 'linear-gradient(90deg,#e0a060,#ffd080)' : 'linear-gradient(90deg,#9fd0ff,#fff)';
    this.label.textContent = `Dash ${Math.round(lvl * 100)}%  -  ${cost} stamina${capped ? ' (all you can afford)' : ''}`;
  }
  hide() { this.group.visible = false; this.light.intensity = 0; this.bar.style.display = 'none'; }
  /** World detail (graphics preset): 0 (Low) keeps the aura without its light, one point light less on every pixel. */
  setDetail(d) { if (d > 0) this.scene.add(this.light); else this.light.removeFromParent(); }
}

// ---------------------------------------------------------------- arrows
// One instanced mesh for all of them (one draw, no material or object per shot), and one more shaft for the arrow on the
// string while you draw. Stuck in the ground or a wall, an arrow stays ARROW_STUCK_S and goes (Interact picks it up
// again before then: main.ts); a mob takes it with it.
const ARROW_N = 24, ARROW_STUCK_S = 25, ARROW_LIFE_S = 4;
const _ap = new THREE.Vector3(), _aq = new THREE.Quaternion(), _as = new THREE.Vector3(1, 1, 1), _am = new THREE.Matrix4(), _az = new THREE.Vector3(0, 0, 1), _ad = new THREE.Vector3(), _hide = new THREE.Matrix4().makeScale(0, 0, 0);
function arrowGeometry() {
  // along +Z, tip forward; a tail at the origin so a nocked one sits on the string. Its colours are per vertex: one material
  const tint = (g, c) => { const n = g.attributes.position.count, col = new Float32Array(n * 3), C = new THREE.Color(c); for (let i = 0; i < n; i++) { col[i * 3] = C.r; col[i * 3 + 1] = C.g; col[i * 3 + 2] = C.b; } g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv'); return g; };
  const shaft = new THREE.CylinderGeometry(0.005, 0.005, 0.8, 5).rotateX(Math.PI / 2).translate(0, 0, 0.4);
  const head = new THREE.ConeGeometry(0.012, 0.06, 4).rotateX(Math.PI / 2).translate(0, 0, 0.83);
  const f1 = new THREE.BoxGeometry(0.03, 0.002, 0.11).translate(0, 0, 0.07), f2 = new THREE.BoxGeometry(0.002, 0.03, 0.11).translate(0, 0, 0.07);
  return mergeGeometries([tint(shaft, '#b89868'), tint(head, '#8a8e94'), tint(f1, '#d8d4cc'), tint(f2, '#a83a2a')].map(g => g.toNonIndexed()));
}
class BowShots {
  constructor(scene) {
    const geo = arrowGeometry(), mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
    this.mesh = new THREE.InstancedMesh(geo, mat, ARROW_N); this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.name = 'arrows'; this.mesh.visible = false;
    for (let i = 0; i < ARROW_N; i++) this.mesh.setMatrixAt(i, _hide);
    scene.add(this.mesh);
    this.nocked = new THREE.Mesh(geo, mat); this.nocked.visible = false; this.nocked.name = 'nockedArrow'; this.nocked.frustumCulled = false; this.nocked.rotation.y = -Math.PI / 2; // (+Z tip onto the bow's -X: toward the target)
    this.a = Array.from({ length: ARROW_N }, () => ({ on: false, stuck: 0, t: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), g: 0, dmg: 0, crit: false, poise: 0, id: '' }));
    this.next = 0; this.live = 0;
  }
  fire(from, vel, gravity, dmg, poise, crit, id) {
    const A = this.a[this.next]; this.next = (this.next + 1) % ARROW_N;
    if (!A.on) this.live++;
    A.on = true; A.stuck = 0; A.t = 0; A.p.copy(from); A.v.copy(vel); A.g = gravity; A.dmg = dmg; A.poise = poise; A.crit = crit; A.id = id;
    this.mesh.visible = true;
  }
  /**
   * The stuck arrow nearest p within r m (level) and reach m up or down, or -1.
   * @param {{ x: number, y: number, z: number }} p
   */
  stuckNear(p, r, reach = 2.2) {
    let best = -1, bd = r;
    if (this.live) for (let i = 0; i < ARROW_N; i++) {
      const A = this.a[i]; if (!A.on || !A.stuck || Math.abs(A.p.y - p.y) > reach) continue;
      const d = Math.hypot(A.p.x - p.x, A.p.z - p.z); if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  /** Pull stuck arrow i out of the world (picked up); its item id. */
  take(i) {
    const A = this.a[i]; if (!A?.on) return null;
    A.on = false; this.live--; this.mesh.setMatrixAt(i, _hide); this.mesh.instanceMatrix.needsUpdate = true;
    if (!this.live) this.mesh.visible = false;
    return A.id;
  }
  /** Flies, sticks and hits. `hit(mob, arrow)` is called for a blow; `solid(x, y, z)` says a wall is there; `stick(p)` as one goes in. */
  update(dt, land, mobs, hit, solid, stick) {
    if (!this.live) return;
    for (let i = 0; i < ARROW_N; i++) {
      const A = this.a[i]; if (!A.on) continue;
      A.t += dt;
      if (A.stuck) {
        if (A.t > ARROW_STUCK_S) { A.on = false; this.live--; this.mesh.setMatrixAt(i, _hide); }
        continue;
      }
      if (A.t > ARROW_LIFE_S) { A.on = false; this.live--; this.mesh.setMatrixAt(i, _hide); continue; }
      A.v.y -= A.g * dt;
      _ad.copy(A.v).multiplyScalar(dt);
      // the flight this frame is a segment (fast arrows would step over a small mob): nearest point to each mob's middle
      let struck = null;
      const L2 = _ad.lengthSq();
      for (const m of mobs) {
        if (m.dead) continue;
        const mx = m.pos.x, my = m.pos.y + m.radius, mz = m.pos.z, r = m.radius + 0.25 + (m.bodyH ? m.bodyH * 0.25 : 0);
        const ox = mx - A.p.x, oy = my - A.p.y, oz = mz - A.p.z;
        if (ox * ox + oy * oy + oz * oz > (r + 8) * (r + 8)) continue;
        const u = Math.max(0, Math.min(1, (ox * _ad.x + oy * _ad.y + oz * _ad.z) / (L2 || 1)));
        const dx = ox - _ad.x * u, dy = oy - _ad.y * u, dz = oz - _ad.z * u;
        if (dx * dx + dy * dy + dz * dz < r * r) { struck = m; break; }
      }
      if (struck) { A.on = false; this.live--; this.mesh.setMatrixAt(i, _hide); hit(struck, A); continue; }
      A.p.add(_ad);
      const stuckIn = A.p.y <= land.heightAt(A.p.x, A.p.z) || solid(A.p.x, A.p.y, A.p.z);
      if (stuckIn) { A.stuck = 1; A.t = 0; stick?.(A.p); }
      _aq.setFromUnitVectors(_az, _ap.copy(A.v).normalize());
      _ap.copy(A.p); if (stuckIn) _ap.addScaledVector(A.v, -0.8 * 0.5 / (A.v.length() || 1)); // (head buried, the tail standing out)
      this.mesh.setMatrixAt(i, _am.compose(_ap, _aq, _as));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (!this.live) this.mesh.visible = false;
  }
}

export class Combat {
  /**
   * @param {Record<string, any>} opts scene, camera, player, inv, mobs, net, hud, story, and post (render/Post.ts, optional:
   *   without it the parry flash is skipped)
   */
  constructor({ scene, camera, player, inv, mobs, net, hud, story, post = null, grass = null, chemistry = null, runes = null }) {
    Object.assign(this, { scene, camera, player, inv, mobs, net, hud, story, post, grass, chemistry, runes });
    this.byId = new Map(mobs.map(m => [m.id, m]));
    this.sfx = new Sfx(); this.trail = new Trail(scene); this.sparks = new Sparks(scene);
    this.weaponShards = new WeaponShards(scene);
    this.aimingBow = false;
    this.guardHeld = false;
    this.arrows = new BowShots(scene); this.bow = null; // drawing the bow: { t, k, button }
    this.aimEl = document.createElement('div'); this.aimEl.id = 'bowAim'; this.aimEl.innerHTML = '<i></i><span></span><b></b>'; (hud.fxLayer || document.body).append(this.aimEl);
    // shock rings (ring()): a few made now and reused, so none is built (and no shader compiled) in the middle of a fight
    const ringGeo = new THREE.RingGeometry(0.8, 1, 48).rotateX(-Math.PI / 2);
    this.rings = Array.from({ length: 4 }, () => {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#ffb070', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      m.visible = false; scene.add(m); return { m, t: 1, r: 1 };
    });
    this.spoils = []; // a kill's drops, waiting for its body to come down (onKill, update)
    this.numbers = []; this.nearby = []; this.combo = 0; this.comboT = 0; this.queued = null; this.seq = 0;
    this.lastFight = -99; this.clock = 0; this.scanT = 0; this.regenAcc = 0; this.deadT = 0; this.hitstop = 0;
    // feedback (roadmap step 11): where hits come from, and a bloom flash on a perfect parry
    this.hitDirs = new HitDirections(hud.fxLayer); this.parryFx = post ? new ParryFlash(post, hud.fxLayer) : null; this.parryAt = -99;
    this.timeScale = 1; this.heroScale = 1; this.slow = null; this.flurry = null; this.counterUntil = -99; this.flipUntil = -99; this.chain = 0; this.chainT = -99; // (Flurry Rush slows the world: main.ts)
    this.chainEl = document.createElement('div'); this.chainEl.id = 'hitChain'; (hud.fxLayer || document.body).append(this.chainEl);
    this.slowEl = document.createElement('div'); this.slowEl.id = 'flurryVeil'; document.body.append(this.slowEl);
    // BotW ZL Target Lock-On 3D golden diamond chevron hovering over locked enemy
    const lockGeo = new THREE.OctahedronGeometry(0.24, 0);
    lockGeo.scale(0.85, 1.35, 0.85);
    this.lockMarker = new THREE.Mesh(lockGeo, new THREE.MeshBasicMaterial({ color: '#ffd95a', transparent: true, opacity: 0.92, depthTest: false }));
    this.lockMarker.visible = false; this.lockMarker.renderOrder = 12;
    scene.add(this.lockMarker);
    const P = player;
    P.onFallDamage = (dmg) => {
      if (P.dead || dmg <= 0) return;
      P.hp = Math.max(0, P.hp - dmg);
      this.sfx.hurt(null);
      this.number(_v.copy(P.pos).setY(P.pos.y + 2.1), `-${dmg}`, '#ff785a', dmg >= 25);
      this.hud.hurt();
      if (P.hp <= 0) this.die(null);
    };
    this.target = { // what angry mobs chase and hit
      pos: P.pos,
      get alive() { return !P.dead; },
      get safe() { return inTown(P.pos); },
      get colliders() { return P.colliders; },
      hurt: (dmg, mob) => this.hurt(dmg, mob),
      fx: (kind, mob, r) => this.mobFx(kind, mob, r),
    };
    // click = light attack (on release), hold = dash attack (fires once held long enough), right click = heavy, middle click / Tab = ZL Lock-On.
    // Only the dash attack (and sprinting / rolling) costs stamina.
    this.holdAt = null; this.charge = null; this.chargeFx = new ChargeFx(hud.fxLayer, scene, P.model.userData.parts?.handR);
    const canAttack = e => !P.uiOpen && !P.typing && !P.dead && !P.placing && (P.locked || e.target?.id === 'view');
    addEventListener('mousedown', e => {
      if (!canAttack(e)) return; // (placing: the click sets a campfire down, world/Campfires.ts)
      if (e.button === 1) { e.preventDefault(); this.toggleLockOn(); return; }
      const isBow = !!classOf(P.gear.weapon).bow;
      if (e.button === 2 && isBow) {
        // Dedicated BotW Over-the-Shoulder Bow Aim Mode (hold RMB to aim & scroll-zoom; press LMB to draw & fire!)
        this.setBowAim(true);
        return;
      }
      if (e.button === 0 && isBow && this.startDraw(0)) return;
      if (e.button === 0) {
        this.triggerPrimaryDown();
      }
      else if (e.button === 2) {
        this.aimingBow = true;
        P.aimingBow = true;
        if (!P.vaultAirborne) this.request('heavy');
      }
    });
    addEventListener('mouseup', e => {
      if (this.bow?.button === e.button) this.release();
      if (e.button === 2) {
        this.setBowAim(false);
        return;
      }
      if (e.button !== 0) return;
      this.triggerPrimaryUp(canAttack(e));
    });
    addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('keydown', e => {
      if (P.uiOpen || P.typing || P.dead || e.repeat) return;
      if (e.code === 'Tab') { e.preventDefault(); this.toggleLockOn(); return; }
      if (e.code === 'KeyQ') this.roll();
      else if (e.code === 'Space' && P.gear.drawn && (P.keys.has('KeyA') || P.keys.has('KeyD') || P.keys.has('KeyS'))) this.roll();
      else if (e.code === 'KeyX' && !P.climb) this.setDrawn(!P.gear.drawn); // (on a wall X lets go: player/Player.js updateClimb)
      else if (e.code === 'KeyR') this.eatBest();
      else if (e.code === 'KeyC') this.setGuardHeld(true);
    });
    addEventListener('keyup', e => {
      if (e.code === 'KeyC') this.setGuardHeld(false);
    });
    addEventListener('blur', () => { this.setGuardHeld(false); this.setBowAim(false); });
    net.onWelcome = () => this.syncSlain(); // tell a (possibly restarted) server which Wardens are still dead
    this.restoreSlain();
    net.onMob = (id, hp, by, max, dir) => {
      const m = this.byId.get(id); if (!m) return;
      if (hp > 0 && m.boss && this.slainUntil(m) > Date.now()) { this.syncSlain(); return; } // still dead for us: re-assert it
      if (max > 0) hp = hp <= 0 ? 0 : Math.max(1, Math.round((hp / max) * m.maxHp)); // the server counts in the first hitter's hp scale
      if (hp <= 0 && !m.dead) { // someone else's kill falls the way their blow drove it (world/Mobs.js planDeath)
        if (by == null) m.dieQuiet(); // (dead before you came: nothing to watch fall)
        else if (by !== net.id) { const p = net.remotes.get(by)?.model.position; if (Number.isFinite(dir)) m.blowFrom(m.pos.x - Math.sin(dir), m.pos.z - Math.cos(dir)); else if (p) m.blowFrom(p.x, p.z); }
      }
      m.setHp(hp);
      if (hp <= 0 && by === net.id && !m.looted) { m.looted = true; this.onKill(m); }
      if (hp > 0) m.looted = false;
    };
    this.applyStats();
    this.scaleMobs();
  }
  /** World detail of the graphics preset (main.ts detailSys): the dash charge's light (ChargeFx.setDetail). */
  setDetail(d) { this.chargeFx.setDetail(d); }
  /**
   * For the frame drawn at load (main.ts warmShaders): the blade's effects (slash trail, sparks, shock rings, the charge
   * aura) shown and the sword in hand, so none of their shaders compiles mid-fight. Returns the undo.
   */
  showFx() {
    const parts = this.player.model.userData.parts, sword = parts.weapon, held = !!sword?.parent;
    const fx = [this.trail.mesh, this.sparks.pts, ...this.rings.map(r => r.m), this.chargeFx.group, this.chargeFx.sprite, this.arrows.mesh, this.arrows.nocked], was = fx.map(o => [o.visible, o.frustumCulled]);
    for (const o of fx) { o.visible = true; o.frustumCulled = false; }
    this.scene.add(this.arrows.nocked); // (both arrow shaders: instanced and not)
    if (sword && !held) parts.handR.add(sword); // (the scanned hero's sword is only in the scene while drawn)
    return () => { fx.forEach((o, i) => { [o.visible, o.frustumCulled] = was[i]; }); this.arrows.nocked.removeFromParent(); if (sword && !held) sword.removeFromParent(); };
  }
  /** Field mobs follow the player's level (Mob.setLevel; bosses keep theirs). */
  scaleMobs() { for (const m of this.mobs) m.setLevel(Math.max(1, this.inv.level + m.levelOffset)); }
  applyStats() {
    const s = this.inv.stats, P = this.player;
    const frac = P.hp / P.maxHp;
    P.maxHp = s.maxHp; P.hp = Math.min(s.maxHp, Math.max(1, Math.round(frac * s.maxHp)));
    P.maxStamina = s.maxStamina; P.stamina = Math.min(P.stamina, P.maxStamina);
    P.stamRegen = s.stamRegen;
    const e = this.inv.equip;
    if (this.bow && !classOf(e.weapon).bow) this.cancelDraw();
    P.setGear({ weapon: e.weapon || 'bokken', head: e.head, body: e.body, arms: e.arms ?? null, legs: e.legs ?? null });
    this.net.sendGear(P.gear);
    if (classOf(P.gear.weapon).bow && this.inv.equip.weapon) this.hud.tip?.('bow'); // (the first bow taken up: how to shoot, once per save)
  }
  /** BotW ZL-style Target Lock-On (Tab / Middle-Click): locks nearest visible threat within 28 m or unlocks if active. */
  toggleLockOn() {
    const P = this.player;
    if (P.lockTarget) { P.lockTarget = null; this.lockMarker.visible = false; return; }
    let best = null, bestScore = Infinity;
    for (const m of this.nearby) {
      if (m.dead || m.gone || m.passive) continue;
      const dx = m.pos.x - P.pos.x, dz = m.pos.z - P.pos.z, d = Math.hypot(dx, dz);
      if (d > 28) continue;
      let da = Math.atan2(dx, dz) - P.camForwardYaw; da = Math.atan2(Math.sin(da), Math.cos(da));
      if (Math.abs(da) > 1.35) continue;
      const score = d + Math.abs(da) * 9;
      if (score < bestScore) { bestScore = score; best = m; }
    }
    if (best) {
      P.lockTarget = best;
      if (!P.gear.drawn) this.setDrawn(true);
      this.sfx.tone(0.08, 920, 1280, 0.08, 'sine');
    }
  }
  setDrawn(v) {
    if (this.player.act?.kind === 'swing') return;
    if (!v) this.cancelDraw(); else this.drawnAt = this.clock; // (drawn by hand: it stays out a while, not sheathed again next frame)
    if (v !== !!this.player.gear.drawn && !this.player.dead) this.sfx.sheath(v, classOf(this.player.gear.weapon));
    this.player.setGear({ drawn: v }); this.net.sendGear(this.player.gear);
    if (v && !classOf(this.player.gear.weapon).bow) this.hud.tip?.('fight'); // (the first blade drawn: how to dodge and parry, once per save)
  }

  /** Primary attack input press (LMB or Gamepad X/RT): draws bow if bow equipped, or triggers melee light/charge/flurry. */
  triggerPrimaryDown(btn = 0) {
    const P = this.player;
    if (P.uiOpen || P.typing || P.dead || P.placing) return;
    if (classOf(P.gear.weapon).bow) { this.startDraw(btn); return; }
    if (P.mount) this.request('light');
    else if (this.flurry && !this.flurry.started && this.clock < this.flurry.until) this.startFlurry();
    else if (P.act?.kind === 'swing' || P.act?.kind === 'roll') { this.queued = 'light'; this.holdAt = null; }
    else this.holdAt = this.clock;
  }
  /** Primary attack input release (LMB or Gamepad X/RT). */
  triggerPrimaryUp(allowTap = true, btn = 0) {
    if (this.bow?.button === btn) { this.release(); return; }
    if (this.charge) { this.releaseCharge(); return; }
    if (this.holdAt == null) return;
    this.holdAt = null;
    if (allowTap && !this.player.dead && !this.player.uiOpen) this.request('light');
  }
  /** Toggle Over-the-Shoulder Bow Aim Mode (RMB hold with bow or Gamepad LT with bow). */
  setBowAim(on) {
    const P = this.player;
    const isBow = !!classOf(P.gear.weapon).bow;
    const active = !!(on && isBow && !P.dead && !P.uiOpen && !P.climb);
    this.aimingBow = active;
    P.aimingBow = active;
    if (active) {
      if (!P.gear.drawn) this.setDrawn(true);
      this.aimEl.classList.add('show');
      this.aimEl.lastChild.textContent = this.inv.count('arrows');
    } else if (!this.bow) {
      this.aimEl.classList.remove('show', 'full');
    }
  }
  /** Hold-to-Block (C held or Gamepad LT with melee): triggers frames 3-9 Perfect Parry on press, holds defensive guard while held! */
  setGuardHeld(on) {
    const P = this.player;
    if (on) {
      if (this.guardHeld) return;
      this.guardHeld = true;
      if (!P.dead && !P.mount && !P.climb && !classOf(P.gear.weapon).bow) {
        this.parry();
        P.blocking = true;
      }
    } else {
      this.guardHeld = false;
      P.blocking = false;
    }
  }

  // ---------------------------------------------------------------- the bow
  /** Press with a bow in hand: begin the draw. False when this is not a shot (no bow, no arrows, busy): the press does what it always does. */
  startDraw(button) {
    const P = this.player, cls = classOf(P.gear.weapon);
    if (!cls.bow || P.climb || this.bow || this.flurry) return false;
    if (P.act?.kind === 'roll' && P.act.style === 'back') { this.queued = 'light'; return true; } // (a backflip: the shot as it lands, flipShot)
    if (P.act && P.act.kind !== 'hurt') return true; // (mid-dodge: swallow it, no bash)
    if (P.mount && !P.mount.seated) return true;
    if (!this.inv.count('arrows')) { this.hud.toast('No arrows', '#e0a060'); return false; }
    if (!P.gear.drawn) this.setDrawn(true);
    this.bow = { t: 0, k: 0, button }; this.lastFight = this.clock;
    const held = P.model.userData.parts.weapon;
    if (held?.userData.bow) held.add(this.arrows.nocked);
    this.arrows.nocked.visible = true; this.aimEl.classList.add('show'); this.aimEl.lastChild.textContent = this.inv.count('arrows');
    this.sfx.draw();
    return true;
  }
  /** A menu opened: let go of whatever the mouse was holding (update() would notice, but a paused world runs no update). */
  letGo() {
    const P = this.player; this.holdAt = null; this.charge = null; P.charge = null; this.chargeFx.hide();
    this.setGuardHeld(false); this.setBowAim(false); this.cancelDraw();
  }
  /** Stop drawing with nothing shot. */
  cancelDraw() {
    if (!this.bow) return;
    const P = this.player, held = P.model.userData.parts.weapon;
    this.bow = null; P.bowDraw = null; P.model.userData.bow = null;
    if (held?.userData.bow) drawBow(held, 0);
    this.arrows.nocked.visible = false; this.arrows.nocked.removeFromParent();
    if (!this.aimingBow) this.aimEl.classList.remove('show', 'full');
    else { this.aimEl.classList.remove('full'); this.aimEl.firstChild.style.transform = 'scale(1.85)'; }
  }
  /** Let go: the arrow flies precisely toward the crosshair hit point (mobs, walls, or terrain) with subtle gravity loft & recoil! */
  release() {
    const b = this.bow, P = this.player; if (!b) return;
    const it = ITEMS[P.gear.weapon], cls = classOf(P.gear.weapon), k = b.k;
    const held = P.model.userData.parts.weapon;
    const from = held ? held.getWorldPosition(_a) : _a.copy(P.pos).setY(P.pos.y + 1.5);
    this.cancelDraw();
    if (k < 0.14) return; // (a tap: nothing to shoot with)
    if (!this.inv.take('arrows', 1)) return;
    // Raycast camera center line against living mobs, world colliders & terrain for dead-on BotW aiming accuracy!
    const C = this.camera; C.getWorldDirection(_b);
    let far = 95;
    for (const m of this.nearby) {
      if (m.dead) continue;
      _v.set(m.pos.x, m.pos.y + m.radius, m.pos.z).sub(C.position);
      const al = _v.dot(_b); if (al < 2 || al > far) continue;
      if (_v.lengthSq() - al * al < (m.radius + 0.6) ** 2) far = al;
    }
    // March camera ray against terrain & solid props up to `far` so close-range ground/wall shots hit exact reticle point
    const marchMax = Math.min(far, 72);
    for (let d = 3; d < marchMax; d += 1.5) {
      const rx = C.position.x + _b.x * d, ry = C.position.y + _b.y * d, rz = C.position.z + _b.z * d;
      if (ry <= P.land.heightAt(rx, rz) || P.colliders?.inside(rx, ry, rz, 0.08)) { far = d; break; }
    }
    const speed = cls.bow.speed * (0.48 + 0.52 * k);
    // Target point + subtle partial gravity compensation so close/mid shots hit center-reticle while long shots still reward loft
    _v.copy(C.position).addScaledVector(_b, far);
    const flightT = Math.min(1.4, _v.distanceTo(from) / Math.max(8, speed));
    _v.y += 0.5 * cls.bow.gravity * flightT * flightT * 0.36;
    _v.sub(from).normalize().multiplyScalar(speed);

    const atk = this.inv.stats.atk, crit = k >= 0.98 && Math.random() < cls.crit;
    const dmg = Math.round(atk * (0.48 + 0.78 * k) * (crit ? cls.critMul : 1) * (0.92 + Math.random() * 0.16) * (P.buffs?.atkMul ?? 1));
    this.arrows.fire(from, _v, cls.bow.gravity, dmg, cls.poise * (0.5 + 0.85 * k), crit, it.id);
    this.sfx.twang(k); this.lastFight = this.clock;
    // Crisp upward release kick & HUD arrow count refresh
    P.camPitch = THREE.MathUtils.clamp(P.camPitch - 0.015 * (0.4 + 0.6 * k), -0.88, 1.18);
    if (this.aimingBow) this.aimEl.lastChild.textContent = this.inv.count('arrows');
    if (!P.act && !P.mount) P.act = { kind: 'swing', move: 'bowShot', M: MOVES.bowShot, k: 0, t: 0, dur: MOVES.bowShot.dur, hands: 2, hit: new Set(), seq: ++this.seq };
  }
  /** Per frame while aiming or drawing a bow. */
  updateDraw(dt) {
    const P = this.player, cls = classOf(P.gear.weapon);
    if (this.aimingBow && (P.dead || P.uiOpen || P.climb || !cls.bow)) this.setBowAim(false);
    // Update zoom indicator badge when aiming or drawing bow
    if (this.aimingBow || this.bow) {
      const zoomSpan = this.aimEl.children[1];
      if (zoomSpan) {
        const z = P.bowZoom ?? 0;
        zoomSpan.textContent = z > 0.05 ? `${(1 + z * 1.35).toFixed(1)}×` : '';
      }
      if (!this.bow) this.aimEl.firstChild.style.transform = `scale(${(1.85 - 0.25 * (P.bowZoom ?? 0)).toFixed(3)})`;
    }
    const b = this.bow; if (!b) return;
    if (P.dead || P.uiOpen || P.climb || (P.act && P.act.kind !== 'hurt') || !cls.bow) { this.cancelDraw(); return; }
    b.t += dt / (this.timeScale || 1); b.k = Math.min(1, b.t / cls.bow.draw); // (bullet time slows the world, not your arm)
    P.bowDraw = b.k; P.model.userData.bow = b.k; this.lastFight = this.clock;
    const held = P.model.userData.parts.weapon;
    if (held?.userData.bow) { const n = drawBow(held, b.k); this.arrows.nocked.position.copy(n); }
    this.aimEl.firstChild.style.transform = `scale(${(1.85 - 0.85 * b.k).toFixed(3)})`; this.aimEl.classList.toggle('full', b.k >= 0.98);
  }
  /** An arrow reached a mob. */
  arrowHit(m, A) {
    const vis = this.poiseHit(m, A.poise), shatter = this.consumeWeaponDurability(!!(m.boss || m.armor), m, A.id);
    this.sfx.arrow(_ap.copy(m.pos).setY(m.pos.y + m.radius), bodyOf(m));
    m.blowFrom?.(m.pos.x - A.v.x, m.pos.z - A.v.z); // (it falls along the arrow's flight)
    this.shot = true; this.strike(m, Math.round(A.dmg * vis * shatter), A.crit || vis > 1); this.shot = false; // (an arrow's own thud, not a blade's)
  }

  // ---------------------------------------------------------------- attacks
  releaseCharge() {
    const lvl = this.charge.lvl; this.charge = null; this.player.charge = null; this.chargeFx.hide();
    if (!this.player.dead) this.startSwing('dash', lvl);
  }
  request(kind) {
    const P = this.player;
    if (P.climb) return; // no fighting while climbing
    if (P.mount) { // from the saddle (a click during a cut chains the next one; none while getting on or off)
      if (!P.mount.seated) return;
      if (!P.act) this.mountedSwing(kind === 'heavy'); else if (P.act.kind === 'swing') this.queued = kind;
      return;
    }
    if (this.flurry && this.clock < this.flurry.until && !this.flurry.started) { this.startFlurry(); return; } // after a perfect dodge
    const act = P.act;
    if (act?.kind === 'swing' && act.k < 0.92) { this.queued = kind; return; } // any click during a swing chains the next one
    if (act?.kind === 'roll') { this.queued = kind; return; }
    if (!P.onGround && P.pos.y > -0.9 && !act) { this.startSwing('plunge'); return; } // in the air: plunge
    if (kind === 'light' && !act && P.onGround && P.speed > 7) { this.startSwing('runSlash'); return; } // sprinting: running slash
    this.startSwing(kind);
  }
  /**
   * A cut from horseback: a wide sweep down whichever side the nearest enemy is (or where the camera looks), with a
   * longer reach. It is made for riding by: the blade is out for most of the swing and cuts everything it passes on
   * that side of the horse (checkHits), so you ride past and swing instead of stopping to aim. The horse's speed adds
   * to the blow (a charge at a gallop hits hardest). Heavy = both sides at once.
   */
  mountedSwing(heavy) {
    const P = this.player, H = P.mount, cls = classOf(P.gear.weapon);
    if (!P.gear.drawn) this.setDrawn(true);
    // the enemy you will be beside when the blade comes round: nearest to where the horse is about a third of a second on
    const lead = Math.abs(H.speed) * 0.3, ax = P.pos.x + Math.sin(H.yaw) * lead, az = P.pos.z + Math.cos(H.yaw) * lead;
    let face = P.camForwardYaw, best = 9;
    for (const m of this.nearby) {
      if (m.dead) continue;
      const d = Math.hypot(m.pos.x - ax, m.pos.z - az) - m.radius;
      if (d < best) { best = d; face = Math.atan2(m.pos.x - P.pos.x, m.pos.z - P.pos.z); }
    }
    let side = face - H.yaw; side = Math.atan2(Math.sin(side), Math.cos(side));
    const move = side >= 0 ? 'sweepL' : 'sweepR', B = MOVES[move];
    // Section 3.3.3: High-ground melee swing multiplier (1.8x slash damage while galloping)
    const mountedMul = H.mountedDamageMultiplier ?? (1 + Math.min(1, Math.abs(H.speed) / 14.5) * 0.8);
    const M = { ...B, dur: B.dur * 0.8, a: 0.22, b: 0.74, dmg: B.dmg * mountedMul * (heavy ? 1.3 : 1), reach: (B.reach || 1) * 1.4, lunge: 0 };
    P.facing = H.yaw + THREE.MathUtils.clamp(side, -1.3, 1.3);
    P.act = { kind: 'swing', move, M, k: 0, t: 0, dur: M.dur / cls.speed, hands: cls.hands, hit: new Set(), seq: ++this.seq, mounted: true, side: heavy ? 0 : Math.sign(side) || 1 };
    this.trail.color.set(ITEMS[P.gear.weapon]?.look?.glow || '#dfe8ff');
    this.sfx.swing(true, cls.family, cls); this.lastFight = this.clock;
  }
  startSwing(kind, power = 0) {
    const P = this.player, cls = classOf(P.gear.weapon);
    if ((kind === 'light' || kind === 'heavy') && this.clock < this.flipUntil) { // a backflip has landed: leap back in
      this.flipUntil = -99;
      if (cls.bow) { this.flipShot(); return; }
      kind = 'flip';
    }
    if (kind === 'dash') { // (the charge never went past what you could afford: update)
      if (P.stamina < dashCost(cls, 0)) { this.tooTired(cls); return; }
      P.stamina = Math.max(0, P.stamina - dashCost(cls, power));
    } // (every other attack is free)
    if (!P.gear.drawn) this.setDrawn(true);
    if (this.clock - this.comboT > 0.90) this.combo = 0; // generous deliberate-pacing combo window
    if (kind === 'light' && this.clock < this.counterUntil) kind = 'counter'; // just after a dodge: counter thrust
    this.counterUntil = -99;
    const special = ['dash', 'runSlash', 'plunge', 'counter', 'flip'].includes(kind);
    let move = kind === 'dash' ? cls.dash ?? 'dash' : kind === 'flip' ? (cls.family === 'spear' ? 'flipThrust' : 'flipStrike') : special ? kind : kind === 'heavy' ? cls.heavy : cls.combo[this.combo % cls.combo.length];
    if (kind === 'heavy' && this.combo > 0) { move = (cls.finishers ?? FINISHERS[cls.hands === 2 ? 2 : 1])[Math.min(2, this.combo - 1)]; this.combo = 0; } // mid-combo: a finisher
    const chain = kind === 'light' ? this.combo % cls.combo.length : 0; // 0, 1, 2 ... within the combo
    if (kind === 'light') this.combo++;
    if (kind === 'plunge') P.vel.y = Math.min(P.vel.y, -6); // (drop at once; Player's gravity does the rest)
    const foe = kind === 'flip' ? this.foeAhead(P.facing, FLIP_REACH) : null; // (the one he flipped away from, or whoever is in front now)
    const B = MOVES[move], M = kind === 'dash' ? { ...B, dmg: B.dmg * (1 + power), lunge: B.lunge * (1 + 0.5 * power) }
      : kind === 'flip' ? { ...B, lunge: foe ? THREE.MathUtils.clamp(foe.d - 0.7, 1.5, 7.5) : 4.5 } // (lands a blade's length short of them, not through them)
      : special || kind === 'heavy' ? B
      : chain ? { ...B, dmg: B.dmg * (1 + 0.15 * chain) + (chain === cls.combo.length - 1 ? 0.25 : 0) } : B; // later hits of a combo hit harder, the finisher most
    // Hard lock-on (Tab / Middle-Click) takes top priority; else directional input (WASD / stick) nudges combo facing & soft-lock!
    const k = P.keys;
    const mf = ((k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0)) || (P.analogMove?.f ?? 0);
    const ms = ((k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0)) || (P.analogMove?.s ?? 0);
    let intentYaw = P.camForwardYaw;
    if (Math.hypot(mf, ms) > 0.15) {
      const fx = -Math.sin(P.camYaw), fz = -Math.cos(P.camYaw);
      intentYaw = Math.atan2(fx * mf - fz * ms, fz * mf + fx * ms);
    }
    let face = intentYaw, best = 9;
    if (P.lockTarget && !P.lockTarget.dead && Math.hypot(P.lockTarget.pos.x - P.pos.x, P.lockTarget.pos.z - P.pos.z) < 32) {
      face = Math.atan2(P.lockTarget.pos.x - P.pos.x, P.lockTarget.pos.z - P.pos.z);
    } else {
      for (const m of this.nearby) {
        if (m.dead) continue;
        const dx = m.pos.x - P.pos.x, dz = m.pos.z - P.pos.z, d = Math.hypot(dx, dz) - m.radius;
        let da = Math.atan2(dx, dz) - intentYaw; da = Math.atan2(Math.sin(da), Math.cos(da));
        if (d < best && Math.abs(da) < 1.18) { best = d; face = Math.atan2(dx, dz); }
      }
    }
    if (foe) face = foe.yaw;
    P.facing = face; // (P.yaw eases round in a few frames, Player.update: it used to snap a whole half-turn in one frame)
    const frames60 = MOVE_FRAMES_60[move] || { totalFrames: 32, windupFrames: [1, 10], activeFrames: [11, 20], recoveryFrames: [21, 32], cancelFrame: 24 };
    // (Zenmai's trait: faster the longer the chain runs)
    const wind = cls.trait?.id === 'windup' && this.clock - this.chainT < 2.5 ? Math.min(cls.trait.max, this.chain * cls.trait.step) : 0;
    P.act = { kind: 'swing', move, M, frames60, frame: 1, k: 0, t: 0, dur: M.dur / (cls.speed * (1 + wind)), hands: cls.hands, hit: new Set(), seq: ++this.seq, heavy: kind === 'heavy' || special,
      sweep: M.lunge >= SWEEP_LUNGE, sx: P.pos.x, sz: P.pos.z, // (where a rush starts: its swath runs from here)
      through: kind === 'dash' }; // (a charged dash goes on through the foes it cuts: every other lunge stops at a body, Player.update)
    const isFinisher = kind === 'heavy' || special || chain === cls.combo.length - 1;
    this.trail.color.set(ITEMS[P.gear.weapon]?.look?.glow || (isFinisher ? '#ffe4b0' : '#d6eaff'));
    this.sfx.swing(cls.hands === 2 || kind !== 'light' || isFinisher, cls.family, cls);
    if (kind === 'dash' || kind === 'flip' || (kind === 'heavy' && cls.hands === 2)) this.sfx.effort(kind === 'heavy' ? 0.35 : 0.6); // (his breath on the big ones, now and then)
    this.lastFight = this.clock;
  }
  /**
   * Section 4.1.2 Flurry Rush:
   * The world slowed (slowMo), the camera out to the side (Player.updateCamera slowCam);
   * player executes up to 8 rapid stamina-free slashes with 1.25x damage multiplier and guaranteed guard bypass.
   */
  startFlurry() {
    const P = this.player, m = this.flurry.mob, cls = classOf(P.gear.weapon);
    if (P.climb || P.mount || P.pos.y < -0.9) return;
    this.flurry.started = true;
    if (m && !m.dead) { // step in front of it
      const dx = P.pos.x - m.pos.x, dz = P.pos.z - m.pos.z, d = Math.hypot(dx, dz) || 1, r = m.radius + 1.3;
      P.pos.x = m.pos.x + dx / d * r; P.pos.z = m.pos.z + dz / d * r; P.facing = P.yaw = Math.atan2(-dx, -dz);
    }
    if (!P.gear.drawn) this.setDrawn(true);
    P.act = { kind: 'swing', move: 'flurry', M: MOVES.flurry, k: 0, t: 0, dur: MOVES.flurry.dur, hands: cls.hands, hit: new Set(), seq: ++this.seq, cuts: 0, guardBypass: true };
    this.trail.color.set('#bfe6ff'); this.sfx.swing(true, cls.family, cls);
  }
  // Parry (C): raise the blade for PARRY_DUR s. Can cancel out of swing windup or recovery for crisp defense!
  parry() {
    const P = this.player;
    const canCancel = P.act?.kind === 'swing' && (P.act.k < 0.24 || P.act.k > 0.56);
    if (P.dead || P.mount || P.climb || (P.act && P.act.kind !== 'hurt' && !canCancel)) return;
    if (!P.gear.drawn) this.setDrawn(true);
    P.facing = P.camForwardYaw; P.yaw = P.facing;
    P.act = { kind: 'parry', frame: 1, k: 0, t: 0, dur: PARRY_DUR, seq: ++this.seq }; this.parryAt = this.clock;
    this.sfx.guard();
  }
  /** Q: roll forward (no direction or W), sidestep (A / D), backflip (S). Can cancel swing windup or recovery! */
  roll() {
    const P = this.player;
    const canCancel = P.act?.kind === 'swing' && (P.act.k < 0.24 || P.act.k > 0.56);
    if (P.mount || P.act?.kind === 'roll' || !P.onGround || P.climb || (P.act && P.act.kind !== 'hurt' && !canCancel)) return;
    if (P.act?.kind === 'swing') {
      const f60 = P.act.frames60;
      const canCancel = f60 ? (P.act.frame ?? 99) >= f60.cancelFrame : P.act.k >= 0.5;
      if (!canCancel) return;
    }
    const k = P.keys;
    const kf = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0), ks = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    const f = kf || (P.analogMove?.f ?? 0), s = ks || (P.analogMove?.s ?? 0);
    const sideDom = Math.abs(s) > 0.35 && Math.abs(s) > Math.abs(f) * 1.35;
    const backDom = f < -0.35 && Math.abs(f) > Math.abs(s) * 1.35;
    const style = sideDom ? 'side' : backDom ? 'back' : 'roll', D = DODGE[style];
    if (P.stamina < D.cost) { this.hud.toast('Too tired to dodge', '#e0a060'); return; }
    let dir = P.facing;
    if (Math.hypot(f, s) > 0.1) { const fx = -Math.sin(P.camYaw), fz = -Math.cos(P.camYaw); dir = Math.atan2(fx * f - fz * s, fz * f + fx * s); }
    if (style !== 'roll') { P.facing = P.yaw = this.nearestFoeYaw() ?? P.camForwardYaw; P.vel.y = style === 'back' ? FLIP_VY : 3; P.onGround = false; P.pos.y += 0.05; } // a hop, still facing the fight
    if (style === 'back') dir = P.facing + Math.PI; // (straight away from the foe he faces, whichever way the camera looks)
    P.stamina -= D.cost; P.act = { kind: 'roll', style, side: Math.sign(s), k: 0, t: 0, dur: D.dur, dir, seq: ++this.seq, air: style === 'back' ? 2 * FLIP_VY / 22 : 0 }; this.queued = null; this.flipUntil = -99;
    this.sfx.dodge(style);
  }
  /** Out of stamina for a dash: say why (at most every 1.5 s: a held button would say it every press). */
  tooTired(cls) {
    if (this.clock - (this.tiredSaid ?? -9) < 1.5) return;
    this.tiredSaid = this.clock;
    this.hud.toast(`Too tired to charge a dash: it takes ${dashCost(cls, 0)} stamina (swings are free)`, '#e0a060');
  }
  /**
   * The nearest living foe within `range` m whose middle is within 75 degrees of `yaw`: its distance to its edge and the yaw
   * toward it (one object, reused), or null.
   */
  foeAhead(yaw, range) {
    const P = this.player, o = this._ahead ??= { m: null, d: 0, yaw: 0 }; let best = range, hit = null;
    for (const m of this.nearby) {
      if (m.dead) continue;
      const dx = m.pos.x - P.pos.x, dz = m.pos.z - P.pos.z, d = Math.hypot(dx, dz) - m.radius;
      let da = Math.atan2(dx, dz) - yaw; da = Math.atan2(Math.sin(da), Math.cos(da));
      if (d < best && Math.abs(da) < 1.3) { best = d; hit = m; o.yaw = Math.atan2(dx, dz); }
    }
    if (!hit) return null;
    o.m = hit; o.d = Math.max(0, best); return o;
  }
  /** A bow's answer to the flip strike: as the backflip lands, an arrow at full draw for the foe in front (or where the camera looks). */
  flipShot() {
    const P = this.player, cls = classOf(P.gear.weapon), it = ITEMS[P.gear.weapon];
    if (!this.inv.take('arrows', 1)) { this.hud.toast('No arrows', '#e0a060'); return; }
    if (!P.gear.drawn) this.setDrawn(true);
    const held = P.model.userData.parts.weapon, from = held ? held.getWorldPosition(_a) : _a.copy(P.pos).setY(P.pos.y + 1.5);
    const foe = this.foeAhead(P.facing, 40), speed = cls.bow.speed;
    if (foe) { // at their middle, aimed over the drop of its flight
      const m = foe.m; _v.set(m.pos.x, m.pos.y + m.radius, m.pos.z); const t = _v.distanceTo(from) / speed; _v.y += 0.5 * cls.bow.gravity * t * t;
      _v.sub(from).normalize(); P.facing = foe.yaw;
    } else this.camera.getWorldDirection(_v);
    const atk = this.inv.stats.atk, crit = Math.random() < cls.crit;
    const dmg = Math.round(atk * 1.2 * (crit ? cls.critMul : 1) * (0.92 + Math.random() * 0.16) * (P.buffs?.atkMul ?? 1));
    this.arrows.fire(from, _v.multiplyScalar(speed), cls.bow.gravity, dmg, cls.poise * 1.3, crit, it.id);
    this.sfx.twang(1); this.lastFight = this.clock;
    P.act = { kind: 'swing', move: 'bowShot', M: MOVES.bowShot, k: 0, t: 0, dur: MOVES.bowShot.dur, hands: 2, hit: new Set(), seq: ++this.seq };
  }
  /** Facing angle toward the nearest living enemy within 10 m, or null. */
  nearestFoeYaw() {
    const P = this.player; let best = 10, yaw = null;
    for (const m of this.nearby) { if (m.dead) continue; const d = Math.hypot(m.pos.x - P.pos.x, m.pos.z - P.pos.z); if (d < best) { best = d; yaw = Math.atan2(m.pos.x - P.pos.x, m.pos.z - P.pos.z); } }
    return yaw;
  }
  /**
   * Section 4.2.1 & 4.2.2 Weapon Durability & Shatter Physics:
   * Each weapon tracks its hits left, out of its own `durability` (data/weapons.js; kept with the save: story.wear).
   * Striking hard surfaces (stone/metal armor) consumes 2; soft flesh consumes 1.
   * Low and at D = 1: a warning, crimson at the last, and a metallic fracture ping.
   * At D -> 0: inflicts 2.0x critical damage, disintegrates into 16 physics shards, and staggers the target.
   * Warden blades and Hinoko never break: the story gives them once, and 20 boss hits used to destroy them for good.
   */
  getWeaponDurability(wepId) {
    const id = wepId || this.player.gear.weapon || 'bokken', max = weaponMaxDurability(id);
    return Number.isFinite(max) ? Math.min(max, this.inv.story.wear?.[id] ?? max) : max;
  }
  consumeWeaponDurability(hardSurface = false, hitTarget = null, wepId = null) {
    const P = this.player, id = wepId || P.gear.weapon || 'bokken', max = weaponMaxDurability(id);
    if (!Number.isFinite(max)) return 1.0;
    let d = this.getWeaponDurability(id);
    const was = d, cost = hardSurface ? 2 : 1, low = Math.ceil(max * 0.15);
    d = Math.max(0, d - cost);
    (this.inv.story.wear ??= {})[id] = d;

    if (d === 1) {
      this.sfx.fracturePing();
      this.hud.toast(`WARNING: ${ITEMS[id]?.name || 'Weapon'} is badly damaged!`, '#ff3848');
    } else if (was > low && d <= low && d > 0) {
      this.sfx.fracturePing();
      this.hud.toast(`${ITEMS[id]?.name || 'Weapon'} is wearing out`, '#e0a060');
    } else if (d <= 0) {
      this.sfx.shatter();
      const wMesh = P.model.userData.parts?.weapon;
      const wPos = _jit.copy(P.pos).setY(P.pos.y + 1.3);
      if (wMesh) {
        wMesh.updateWorldMatrix(true, false);
        wPos.setFromMatrixPosition(wMesh.matrixWorld);
      }
      this.weaponShards.spawn16(wPos, ITEMS[id]?.look?.blade || '#dde4ec');
      if (hitTarget) {
        hitTarget.cool = Math.max(hitTarget.cool || 0, 2.5);
        hitTarget.staggerT = 2.5;
      }
      this.hud.toast(`${ITEMS[id]?.name || 'Weapon'} shattered! (2.0x Critical Shatter Hit!)`, '#ff4848');
      // What broke is gone (the training sword is always whittled again); the next hit is with the bokken
      delete this.inv.story.wear[id];
      if (id !== 'bokken' && this.inv.equip.weapon === id) {
        this.inv.equip.weapon = 'bokken'; this.inv.take('bokken', 1); // (the one in the bag, if there is one: not a second one for nothing)
        this.applyStats();
      }
      return 2.0; // 2.0x critical shatter damage multiplier
    }
    return 1.0;
  }

  /**
   * Section 4.1.3 Energy Projectile Reflection:
   * D_reflect = D_in - 2 * (D_in . N_shield) * N_shield
   * Reflects Guardian/Boss energy beams back at the caster for 100% true damage.
   */
  reflectEnergyProjectile(casterMob, dIn, shieldNormal) {
    const dReflect = dIn.clone().addScaledVector(shieldNormal, -2 * dIn.dot(shieldNormal)).normalize();
    const P = this.player;
    _v.copy(P.pos).setY(P.pos.y + 1.4).addScaledVector(shieldNormal, 0.9);
    this.sparks.burst(_v, '#58e8ff', 36, 12);
    this.number(_v.setY(P.pos.y + 2.5), 'BEAM REFLECTED!', '#58e8ff', true);
    if (casterMob && !casterMob.dead) {
      const trueDmg = Math.max(120, Math.round(casterMob.maxHp * 0.25));
      this.strike(casterMob, trueDmg, true, true);
      casterMob.cool = 2.5;
    }
    return dReflect;
  }

  checkHits(act) {
    const P = this.player, cls = classOf(P.gear.weapon), M = act.M, reach = cls.reach * (M.reach || 1);
    const atk = this.inv.stats.atk;

    // Section 1.3.3: Cut tall grass clusters within weapon arc -> scale.y = 0.08, 6 particles, yields `rice_straw`
    // (a rush cuts its whole path once its strike is over: cutSwath, from update)
    if (this.grass && !act.grassCut && !act.sweep) {
      act.grassCut = true;
      const gx = P.pos.x + Math.sin(P.facing) * (reach * 0.65);
      const gz = P.pos.z + Math.cos(P.facing) * (reach * 0.65);
      this.grass.cutGrassAt(gx, gz, Math.max(1.8, reach * 0.65), this._straw ??= (itemId, count, pos) => {
        if (this.ground) this.ground.burst(pos, [[itemId, count]], 0.5);
        else this.inv.add(itemId, count);
      }, P.mount ? null : P.pos.y); // (his feet: up on a floor, a bridge or a rock, the blades are under him)
    }

    // a trunk in the blade's way: the tree shakes, an axe gets firewood (world/Woodcutting.ts)
    if (this.wood && !act.chopped && !act.mounted) { act.chopped = true; this.wood.swing(reach); }

    // BotW destructible wooden crates, oak barrels & clay pots: test throughout active swing frames as the lunge sweeps forward!
    if (this.breakables) {
      const sx = P.pos.x + Math.sin(P.facing) * (reach * 0.62), sz = P.pos.z + Math.cos(P.facing) * (reach * 0.62);
      const hitKind = this.breakables.hitArea(sx, P.pos.y + 0.8, sz, Math.max(1.85, reach * 0.82), Math.sin(P.facing), Math.cos(P.facing));
      if (hitKind) {
        this.sfx.hit(false, cls.family, cls.material, cls, hitKind === 'pot' ? 'stone' : 'wood');
        this.hitstop = Math.max(this.hitstop, 0.032);
        P.shake = Math.max(P.shake, 0.22);
      }
    }

    // Check hits against Chemistry/Stasis props in front of player
    if (this.runes?.stasisTarget && !act.stasisPropHit) {
      const stEnt = this.runes.stasisTarget.entity;
      if (!stEnt.mobRef && stEnt.pos.distanceTo(P.pos) <= reach + 1.4) {
        act.stasisPropHit = true;
        const dir = new THREE.Vector3(Math.sin(P.facing), 0.25, Math.cos(P.facing)).normalize();
        this.runes.accumulateStasisHit(stEnt, dir, 310 * (M.dmg || 1));
        this.sparks.burst(stEnt.pos, '#ff7b18', 18, 7);
        this.sfx.hit(false, cls.family, cls.material, cls, 'stone');
      }
    }

    for (const m of this.nearby) {
      if (m.dead || act.hit.has(m)) continue;
      const dx = m.pos.x - P.pos.x, dz = m.pos.z - P.pos.z, d = Math.hypot(dx, dz);
      if (d > reach + m.radius + (M.aoe ? 2 : 0)) continue;
      if (Math.abs(m.pos.y + m.radius - (P.pos.y + 1)) > 2.5 + m.radius * 1.5) continue; // too high / low
      if (act.mounted) { // riding by: anything the blade passes on its side of the horse (side 0: both), not behind the croup
        let db = Math.atan2(dx, dz) - (P.mount?.yaw ?? P.facing); db = Math.atan2(Math.sin(db), Math.cos(db));
        if (d > m.radius + 1 && (Math.abs(db) > 2.5 || (act.side && Math.sin(db) * act.side < -0.2))) continue;
      } else if (M.line) { // a thrust: down a narrow line in front, through everything on it
        const fx = Math.sin(P.facing), fz = Math.cos(P.facing), along = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
        if (along < -m.radius || side > m.radius + 0.45) continue;
      } else {
        let da = Math.atan2(dx, dz) - P.facing; da = Math.atan2(Math.sin(da), Math.cos(da));
        if (Math.abs(da) * 180 / Math.PI > M.arc / 2 + 12 && d > m.radius + 0.8) continue;
      }
      act.hit.add(m);

      // Accumulate impulse if mob is frozen in Kinetic Stasis (Section 2.2.2)
      if (this.runes?.stasisTarget && this.runes.stasisTarget.entity.mobRef === m) {
        const dir = new THREE.Vector3(dx, 0.3, dz).normalize();
        this.runes.accumulateStasisHit(m, dir, 320 * (M.dmg || 1));
      }

      // Section 2.1.4: 3x damage multiplier on frozen targets
      const cryoMul = this.chemistry ? this.chemistry.consumeFrozenMultiplier(m) : 1.0;

      // Section 4.1.4 Poise & Posture System + Visceral Strike on GuardBreak: the weapon's own stagger, more from a heavy attack
      const visceralMul = this.poiseHit(m, cls.poise * (act.heavy ? 1.6 : 1) * (M.dmg || 1));

      // Section 4.2: Weapon Durability drain (hard surface = 2, soft flesh = 1; D -> 0 gives 2.0x critical shatter)
      const isHardSurface = !!(m.boss || m.armor || m._elemental?.material === 'stone' || m._elemental?.material === 'metal');
      const shatterMul = this.consumeWeaponDurability(isHardSurface, m);

      // (the weapon's own chance and multiplier; a Thornbloom's Nth hit in a chain is always one)
      const bloom = cls.trait?.id === 'bloom' && (this.chain + 1) % cls.trait.every === 0;
      // BotW Sneakstrike: striking an unaware enemy while crouched or from behind deals 2.5x critical damage & heavy poise break!
      const behindDot = Math.sin(m.heading ?? 0) * Math.sin(P.facing) + Math.cos(m.heading ?? 0) * Math.cos(P.facing);
      const isSneakstrike = !m.aggro && !m.boss && (P.crouching || behindDot > 0.35);
      const sneakMul = isSneakstrike ? 2.5 : 1;
      if (isSneakstrike) {
        this.poiseHit(m, cls.poise * 1.4);
        this.number(_v.copy(m.pos).setY(m.pos.y + m.radius + 1.4), 'SNEAKSTRIKE!', '#ffe268', true);
      }
      const crit = isSneakstrike || shatterMul > 1 || visceralMul > 1 || cryoMul > 1 || bloom || Math.random() < cls.crit;
      // (an ambusher: its first blow on a foe that has not noticed you)
      const ambush = cls.trait?.id === 'ambush' && !m.aggro ? cls.trait.mul : 1;
      const dmg = Math.round(
        atk * M.dmg * ambush * sneakMul * (0.9 + Math.random() * 0.2) *
        (crit && !isSneakstrike && shatterMul === 1 && visceralMul === 1 && cryoMul === 1 ? cls.critMul : 1) *
        shatterMul * visceralMul * cryoMul *
        (P.buffs?.atkMul ?? 1)
      );
      // Real BotW directional knockback impulse on living mobs (heavier on finishers, plunges, heavy weapons)
      const kbPow = (act.heavy ? 6.2 : 3.2) * (0.7 + (cls.poise ?? 20) / 65) * (isSneakstrike ? 1.35 : 1);
      m.applyKnockback?.(dx / (d || 1), dz / (d || 1), kbPow);
      this.strike(m, dmg, crit);
    }
  }
  /**
   * The grass along a rush (a charged dash, a running slash, a counter or a lunge): one swath, as wide as a swing's, from
   * where it started to a swing's reach past where it ended, cut once its strike is over (world/Grass.js cutGrassAlong).
   * A single disc at the end left a dash's path standing.
   */
  cutSwath(act) {
    act.grassCut = true; if (!this.grass) return;
    const P = this.player, reach = classOf(P.gear.weapon).reach * (act.M.reach || 1), fx = Math.sin(P.facing), fz = Math.cos(P.facing);
    this.grass.cutGrassAlong(act.sx, act.sz, P.pos.x + fx * reach * 0.65, P.pos.z + fz * reach * 0.65, Math.max(1.8, reach * 0.65), this._straw ??= (itemId, count, pos) => {
      if (this.ground) this.ground.burst(pos, [[itemId, count]], 0.5);
      else this.inv.add(itemId, count);
    }, P.pos.y);
  }
  /**
   * Stagger damage on a mob. A guard-broken one takes a Visceral Strike instead.
   * @param {object} m the mob @param {number} amount poise damage
   * @returns {number} the damage multiplier that earned (1, or 2.4 for a Visceral Strike)
   */
  poiseHit(m, amount) {
    const P = this.player;
    m.maxPoise ??= m.boss ? 200 : 100;
    m.poise ??= m.maxPoise;
    if ((m.guardBreakT ?? 0) > 0) {
      m.guardBreakT = 0;
      m.poise = m.maxPoise;
      m.label?.userData?.poise?.(1);
      if (m.boss) P.visceralCamOrbit = { t: 0, dur: 0.85 }; // (a Warden only: on every field monster the camera flew round him every other hit)
      this.number(_v.copy(m.pos).setY(m.pos.y + m.radius + 1.3), 'VISCERAL STRIKE!', '#ff3858', true);
      // Critical bonus loot drop on Visceral Strike
      const dropName = m.def?.drops?.[0];
      if (dropName) {
        const dropId = slug(dropName);
        if (this.ground) this.ground.burst(m.pos, [[dropId, 1]], m.radius);
        else this.inv.add(dropId, 1);
      }
      return 2.4;
    }
    m.poise = Math.max(0, m.poise - amount);
    m.label?.userData?.poise?.(m.poise / m.maxPoise);
    if (m.poise <= 0) {
      m.guardBreakT = GUARD_BREAK_DUR;
      m.cool = GUARD_BREAK_DUR;
      m.setFlash?.('#ffd040', 0.85);
      this.number(_v.copy(m.pos).setY(m.pos.y + m.radius + 1.1), 'GUARD BREAK!', '#ffd040', true);
    }
    return 1;
  }
  /** What a weapon's trait does when it lands a blow (data/weapons.js TRAITS). */
  applyTrait(cls, m, dmg, crit) {
    const T = cls.trait, P = this.player; if (!T) return;
    if (T.id === 'ignite') this.chemistry?.igniteArea(m.pos, T.r, T.power);
    else if (T.id === 'chill') this.chemistry?.applyColdAttack(m, T.power);
    else if (T.id === 'mend') P.hp = Math.min(P.maxHp, P.hp + Math.max(1, Math.round(Math.min(dmg * T.pct, P.maxHp * 0.05))));
    else if (T.id === 'breath') P.stamina = Math.min(P.maxStamina, P.stamina + T.n);
    else if (T.id === 'arc' && crit && !this.arcing) { // jumps to the nearest other foe, once (its strike must not jump again)
      let best = T.r, to = null;
      for (const o of this.nearby) { if (o === m || o.dead) continue; const d = Math.hypot(o.pos.x - m.pos.x, o.pos.z - m.pos.z); if (d < best) { best = d; to = o; } }
      if (to) { this.arcing = true; this.sparks.burst(_a.copy(to.pos).setY(to.pos.y + to.radius), '#8ad8ff', 12, 9); this.strike(to, Math.round(dmg * T.mul), false); this.arcing = false; }
    }
  }
  strike(m, dmg, crit) {
    const P = this.player, cls = classOf(P.gear.weapon);
    m.engage(this.target);
    this.chain = this.clock - this.chainT < 2.5 ? this.chain + 1 : 1; this.chainT = this.clock; // the hit counter
    if (this.chain >= 3) { this.chainEl.textContent = `${this.chain} hits`; this.chainEl.classList.remove('pop'); void this.chainEl.offsetWidth; this.chainEl.classList.add('pop', 'show'); }
    _v.copy(m.pos); _v.y += m.radius + 0.6;
    this.number(_v, dmg, crit ? '#ffd040' : '#ffffff', crit);
    this.sparks.burst(_v, crit ? '#ffd060' : '#ffe0b0', crit ? 26 : 14);
    // heavier weapons land heavier: more shake, a longer hang on impact (never more than PARRY_STOP: a replaced stop, not an added one)
    if (!this.shot) this.sfx.hit(crit, cls.family, cls.material, cls, bodyOf(m)); P.shake = Math.max(P.shake, (crit ? 0.6 : 0.3) * (0.7 + cls.poise / 70));
    this.hitstop = Math.min(PARRY_STOP, cls.hitstop ?? HIT_STOP); // tiny freeze sells the impact
    this.lastFight = this.clock;
    this.applyTrait(cls, m, dmg, crit);
    const respawn = m.boss ? BOSS_RESPAWN_S : MOB_RESPAWN_S;
    if (!this.shot) m.blowFrom?.(P.pos.x, P.pos.z); // (a body falls away from the blow that killed it: world/Mobs.js planDeath)
    if (this.net.online && !m.local) { m.damage(dmg); this.net.hitMob(m.id, dmg, m.maxHp, respawn, Math.atan2(m.pos.x - m.blowX, m.pos.z - m.blowZ)); } // (story duelists are ours alone: world/Duelist.js; the blow's way, for the others' fall)
    else if (m.damage(dmg)) { m.respawnAt = Date.now() + respawn * 1000; this.onKill(m); }
  }
  // ---------------------------------------------------------------- slain Wardens (10 in-game days)
  /** Epoch ms until which this boss stays dead (0 when it is not recorded as slain). */
  slainUntil(m) { return this.inv.story.slain?.[m.def.id] ?? 0; }
  /** On load: Wardens slain less than 10 game days ago are already dead and gone (no death animation, no loot). */
  restoreSlain() {
    for (const m of this.mobs) {
      const until = m.boss && this.slainUntil(m);
      if (!until || until <= Date.now()) continue;
      m.hp = 0; m.dieQuiet(); m.looted = true; m.respawnAt = until;
    }
  }
  /** Online: make the server keep our slain Wardens dead for their remaining time (without awarding them again). */
  syncSlain() {
    for (const m of this.mobs) {
      const left = m.boss ? (this.slainUntil(m) - Date.now()) / 1000 : 0;
      if (left > 1) { m.looted = true; this.net.hitMob(m.id, m.maxHp * 10, m.maxHp, Math.ceil(left)); }
    }
  }
  onKill(m) {
    const d = m.def, inv = this.inv, mlv = m.level ?? d.level;
    if (m.boss) { (inv.story.slain ??= {})[d.id] = Date.now() + BOSS_RESPAWN_S * 1000; } // saved below (inv.save)
    const xp = mlv * 12 * (m.boss ? 25 : 1);
    const lv = inv.gainXp(xp);
    this.hud.loot(`+${xp} XP`, '#9ad86a');
    if (lv) {
      const P = this.player; this.sfx.level(); this.applyStats(); this.scaleMobs(); P.hp = P.maxHp; P.stamina = P.maxStamina;
      this.hud.banner(`Level ${inv.level}`, `Your blade grows sharper. Max stamina ${P.maxStamina}.`);
    }
    // The spoils burst out of the body and lie on the ground until picked up with F (world/GroundItems.ts, which gives
    // the "+1 Tusk" / "Weapon: ..." lines then); the XP above is yours at once. [item id, count]; 'mon' = a purse of mon.
    // Ordinary monsters drop only what they are made of: their materials and their meat (MOBS[*].food: [item id, chance]).
    // Swords, armour and charms come from Wardens alone (two pieces of the gear band at their level, and their blade);
    // the beast-folk's swords are forged (data/recipes.ts), not dropped.
    const drops = [['mon', Math.round(mlv * (m.boss ? 60 : 3) * (0.6 + Math.random() * 0.8))]];
    for (const name of d.drops || []) if (m.boss || Math.random() < 0.6) drops.push([slug(name), 1]);
    for (const [id, chance = 1, n = 1] of d.food || []) if (ITEMS[id] && Math.random() < chance) drops.push([id, n]);
    if (m.boss) {
      const band = [...RANDOM_GEAR].reverse().find(([lv]) => mlv >= lv) ?? RANDOM_GEAR[0], pool = band[1].filter(id => ITEMS[id]?.type !== 'food');
      for (let k = 0; k < 2 && pool.length; k++) drops.push([pool.splice(Math.floor(Math.random() * pool.length), 1)[0], 1]);
    }
    const blade = m.boss && WARDEN_BLADE[d.id];
    if (blade && !inv.has(blade) && !this.ground?.has(blade)) drops.push([blade, 1]); // (one each: not again while it still lies there)
    if (this.ground) this.spoils.push({ m, drops, t: 0 }); // (they burst out of the body where it comes to lie: update)
    else for (const [id, n] of drops) { if (id === 'mon') inv.mon += n; else inv.add(id, n); } // (no ground loot: straight into the bag)
    inv.save();
    this.story?.onKill(m);
  }

  // ---------------------------------------------------------------- taking damage
  hurt(dmg, mob, isEnergyProjectile = false) {
    const P = this.player;
    if (P.dead) return;
    if (P.act?.kind === 'roll' && P.act.k < (P.act.style === 'side' ? 0.85 : 0.7)) {
      const dodgeFrames = Math.floor(P.act.t * 60) + 1;
      // Section 4.1.2: Perfect Dodge within 5 frames (83ms) or PERFECT_DODGE triggers Flurry Rush
      if ((dodgeFrames <= PERFECT_DODGE_FRAMES || P.act.t < PERFECT_DODGE) && mob && !this.flurry) this.perfectDodge(mob);
      else this.number(_v.copy(P.pos).setY(P.pos.y + 2.2), 'Dodged', '#9ad8ff');
      return;
    }
    let front = true;
    if (mob) {
      let da = Math.atan2(mob.pos.x - P.pos.x, mob.pos.z - P.pos.z) - P.facing; da = Math.atan2(Math.sin(da), Math.cos(da));
      front = Math.abs(da) < PARRY_ARC;
    }
    if ((P.act?.kind === 'parry' || P.blocking) && front) {
      const parryElapsed = this.clock - this.parryAt;
      const parryFrame = Math.floor(parryElapsed * 60) + 1;
      // Section 4.1.3: Active parry window on frames 3-9 (100ms) (plus grace window)
      if (P.act?.kind === 'parry' && ((parryFrame >= PARRY_START_FRAME && parryFrame <= PARRY_END_FRAME) || parryElapsed <= PARRY_WINDOW)) {
        const shieldN = _a.set(Math.sin(P.facing), 0, Math.cos(P.facing)).normalize();
        _v.copy(P.pos).setY(P.pos.y + 1.4).addScaledVector(shieldN, 0.8);
        this.sparks.burst(_v, '#ffffff', 30, 9); this.number(_v.setY(P.pos.y + 2.4), 'Perfect Parry!', '#bfe6ff', true);
        this.sfx.parried(true);
        this.hitstop = PARRY_STOP; P.shake = Math.max(P.shake, 0.35); P.stamina = Math.min(P.maxStamina, P.stamina + 10);
        this.parryFx?.trigger(); this.lastFight = this.clock;
        if (mob) {
          // Staggers attacker for 2.5s and drains 40% of their Poise bar (Section 4.1.3)
          mob.atkT = 0; mob.cool = 2.5; mob.flash = 0.3; mob.setFlash('#ffffff', 0.45);
          mob.maxPoise ??= mob.boss ? 200 : 100;
          mob.poise = Math.max(0, (mob.poise ?? mob.maxPoise) - 0.4 * mob.maxPoise);
          mob.label?.userData?.poise?.(mob.poise / mob.maxPoise);
          if (mob.poise <= 0) {
            mob.guardBreakT = GUARD_BREAK_DUR;
            mob.cool = GUARD_BREAK_DUR;
            this.number(_v.copy(mob.pos).setY(mob.pos.y + mob.radius + 1.1), 'GUARD BREAK!', '#ffd040', true);
          }
          // Reflect energy beam back at caster if applicable: D_reflect = D_in - 2(D_in . N_shield)N_shield
          if (isEnergyProjectile || mob.def?.id === 'unwound_automaton' || mob.def?.id === 'stormglass_roc') {
            const dIn = _b.subVectors(P.pos, mob.pos).normalize();
            this.reflectEnergyProjectile(mob, dIn, shieldN);
          }
        }
        return;
      }
      // Sustained Hold-to-Block Guard: absorbs 75% damage for stamina + sparks!
      const stamCost = Math.min(P.stamina, 12);
      P.stamina = Math.max(0, P.stamina - stamCost);
      _v.copy(P.pos).setY(P.pos.y + 1.35).addScaledVector(_a.set(Math.sin(P.facing), 0, Math.cos(P.facing)), 0.7);
      this.sparks.burst(_v, '#ffe4b0', 14, 6);
      this.sfx.parried(false); P.shake = Math.max(P.shake, 0.28);
      if (P.stamina <= 0.5) {
        this.setGuardHeld(false);
        this.number(_v.setY(P.pos.y + 2.5), 'Guard Broken!', '#ff9858', true);
        if (mob) P.applyHurtImpulse?.(P.pos.x - mob.pos.x, P.pos.z - mob.pos.z, 5.2, 0.24);
        dmg = Math.round(dmg * 0.65);
      } else {
        dmg = Math.round(dmg * 0.25);
        if (mob) P.applyHurtImpulse?.(P.pos.x - mob.pos.x, P.pos.z - mob.pos.z, 2.6, 0.08);
        this.number(_v.setY(P.pos.y + 2.5), 'Blocked', '#c8d0d8');
      }
    }
    if (mob) {
      this.hitDirs.add(mob.pos, P.pos, P.camYaw, mob.boss);
      if (!(P.act?.kind === 'parry' || P.blocking)) {
        P.applyHurtImpulse?.(P.pos.x - mob.pos.x, P.pos.z - mob.pos.z, mob.boss ? 6.0 : 4.2, mob.boss ? 0.28 : 0.20);
        this.sparks.burst(_v.copy(P.pos).setY(P.pos.y + 1.3), '#ff7868', 10, 5.5);
      }
    }
    const def = this.inv.stats.def, real = Math.max(1, Math.round(dmg * 100 / (100 + def * 6)));
    P.hp -= real; P.shake = 0.8; this.sfx.hurt(mob); this.lastFight = this.clock;
    this.number(_v.copy(P.pos).setY(P.pos.y + 2.2), real, '#ff5a5a');
    this.hud.hurt();
    if (!P.act && !this.charge) P.act = { kind: 'hurt', k: 0, t: 0, dur: 0.28 }; // (a blow does not knock a charging dash out of your hands: you held the button down and the release would do nothing)
    if (P.hp <= 0) this.die(mob);
  }
  die(mob) {
    const P = this.player; P.hp = 0; P.dead = true; P.act = null; this.deadT = 0; this.sfx.death();
    for (const m of this.mobs) if (m.aggro) m.disengage();
    this.hud.death(mob?.def.name);
  }
  respawn() {
    const P = this.player;
    const town = TOWNS.reduce((a, t) => Math.hypot(t.p[0] - P.pos.x, t.p[1] - P.pos.z) < Math.hypot(a.p[0] - P.pos.x, a.p[1] - P.pos.z) ? t : a);
    P.spawn(town.p[0] + 6, town.p[1] + 10); P.dead = false; P.hp = P.maxHp; P.stamina = P.maxStamina;
    this.hud.respawned(town.name);
  }
  mobFx(kind, mob, r) {
    if (kind === 'slam') { this.ring(mob.pos, r); this.sfx.slam(mob.pos); this.player.shake = Math.max(this.player.shake, 0.5); }
    // a blow his dodge took him out of, at its very start, is a last-moment dodge too (hurt counts only blows that still
    // reach him: a roll or a backflip away from one was never one, and Ghost Cuts came only from a sidestep or a roll in)
    const P = this.player, a = P.act;
    if (this.flurry || a?.kind !== 'roll' || a.t >= PERFECT_DODGE) return;
    const dx = P.pos.x - mob.pos.x, dz = P.pos.z - mob.pos.z;
    let df = Math.atan2(dx, dz) - (mob.heading ?? 0); df = Math.atan2(Math.sin(df), Math.cos(df));
    if (Math.hypot(dx, dz) < r + NEAR_MISS && (kind === 'slam' || Math.abs(df) < 1.6)) this.perfectDodge(mob);
  }
  /** A dodge at the very last moment (hurt, mobFx): Ghost Cuts. The window to attack opens and the slow motion begins (slowMo). */
  perfectDodge(mob) {
    const P = this.player;
    if (this.flurry || P.dead || P.mount || P.climb || P.pos.y < -0.9) return; // (not in the saddle, on a wall or swimming)
    this.flurry = { until: this.clock + FLURRY_WINDOW, mob, started: false };
    // the camera goes out to the side of the line between them that it is on already (Player.updateCamera slowCam): no swing across it
    const ax = mob.pos.x - P.pos.x, az = mob.pos.z - P.pos.z, cx = this.camera.position.x - P.pos.x, cz = this.camera.position.z - P.pos.z;
    this.slow = { mob, t: 0, k: this.slow?.k ?? 0, out: false, world: this.slow?.world ?? 1, hero: this.slow?.hero ?? 1, side: cx * az - cz * ax >= 0 ? 1 : -1, cam: { mob, side: 0, e: 0, ux: null, uz: 0 } };
    this.number(_v.copy(P.pos).setY(P.pos.y + 2.4), 'Perfect dodge!', '#bfe6ff', true);
    this.hud.toast('Ghost Cuts! Attack: eight quick slashes while the world crawls', '#bfe6ff');
    this.sfx.tone(0.6, 1800, 900, 0.18, 'triangle'); this.sfx.noise(0.5, 3000, 600, 0.2, 1);
  }
  /**
   * Ghost Cuts' slow motion, eased in real time: timeScale (the world: main.ts) and heroScale (him: update, Player.update)
   * slide down over SLOW_IN s and back over SLOW_OUT s. It holds while the window to attack is open, through the rush and
   * through each blow he chains on after it, and lets go once a blow has landed with nothing more queued, the window passes,
   * or SLOW_MAX s have gone by: never cut off in a swing, never stuck. Sounds follow it (audio/Sounds.ts rates).
   * @param {number} rdt real seconds
   * @param {boolean} vault the bow drawn in the air off a vaulting horse: a plain bullet time, the world at 0.15
   */
  slowMo(rdt, vault) {
    const S = this.slow, P = this.player, post = this.post?.u?.uFlurryRush;
    if (!S) {
      this.timeScale = vault ? 0.15 : 1; this.heroScale = 1; P.slowCam = null;
      if (post) post.value = vault ? 0.65 : 0;
      sounds().worldRate = this.timeScale; sounds().selfRate = 1;
      return;
    }
    const act = P.act, dodge = act?.kind === 'roll' && !this.flurry?.started;
    S.t += rdt;
    if (P.dead || P.mount || P.climb || P.pos.y < -0.9 || S.t > SLOW_MAX) this.flurry = null; // (in the saddle, on a wall or in the water there is no rush)
    if (!(this.flurry || (act?.kind === 'swing' && (act.k <= act.M.b || this.queued)))) S.out = true;
    S.k = S.out ? Math.max(0, S.k - rdt / SLOW_OUT) : Math.min(1, S.k + rdt / SLOW_IN);
    const f = Math.min(1, rdt * 10); // (from the dodge's pace to the rush's without a step)
    S.world += ((dodge ? SLOW_DODGE_WORLD : SLOW_WORLD) - S.world) * f; S.hero += ((dodge ? SLOW_DODGE_HERO : SLOW_HERO) - S.hero) * f;
    const e = S.k * S.k * (3 - 2 * S.k);
    this.timeScale = 1 + (S.world - 1) * e; this.heroScale = 1 + (S.hero - 1) * e;
    sounds().worldRate = this.timeScale; sounds().selfRate = this.heroScale;
    if (post) post.value = e * 0.8; // (the streaks and the fringe: the fight still reads through them)
    this.slowEl.classList.toggle('show', !S.out);
    S.cam.mob = S.mob; S.cam.side = S.side; S.cam.e = e; P.slowCam = S.cam;
    if (S.out && S.k <= 0) { this.slow = null; P.slowCam = null; this.timeScale = this.heroScale = 1; sounds().worldRate = sounds().selfRate = 1; }
  }
  /** A shock ring on the ground (plunge, a monster's slam): the oldest of a few made with the combat module, reused. */
  ring(p, r) {
    const R = this.rings.reduce((a, b) => (b.t > a.t ? b : a));
    R.m.position.copy(p); R.m.position.y = this.player.land.heightAt(p.x, p.z) + 0.3;
    R.t = 0; R.r = r; R.m.visible = true;
  }
  /**
   * R: eat something. A cooked dish first: the smallest that covers the wound, else the biggest. Raw ingredients only
   * when no dish is left, the cheapest first (a Marbled Haunch is worth a pot). Dishes with a buff are kept for when it
   * is wanted (eaten from the bag); so are rice, salt and the rest that heal nothing.
   */
  eatBest() {
    const P = this.player; if (P.hp >= P.maxHp) return;
    const foods = this.inv.slots.map((s, i) => [s, i]).filter(([s]) => s && ITEMS[s.id].type === 'food' && !ITEMS[s.id].buff && ITEMS[s.id].heal > 0);
    const dishes = foods.filter(([s]) => !ITEMS[s.id].ingredient).sort((a, b) => ITEMS[a[0].id].heal - ITEMS[b[0].id].heal), need = P.maxHp - P.hp;
    const pick = dishes.length ? dishes.find(([s]) => ITEMS[s.id].heal >= need) || dishes.at(-1)
      : foods.sort((a, b) => worth(a[0].id) - worth(b[0].id) || ITEMS[b[0].id].heal - ITEMS[a[0].id].heal)[0];
    if (!pick) { this.hud.toast('No food in your bag', '#e0a060'); return; }
    this.use(pick[1]);
  }
  use(i) {
    const s = this.inv.slots[i], it = s && ITEMS[s.id], P = this.player;
    if (it?.type !== 'food') return false;
    const healed = Math.min(it.heal, P.maxHp - P.hp);
    P.hp += healed; this.inv.removeAt(i);
    this.number(_v.copy(P.pos).setY(P.pos.y + 2.2), `+${healed}`, '#9ad86a');
    if (it.buff && P.buffs) { // cooked dishes (data/cooking.ts): a timed buff (player/Buffs.ts)
      P.buffs.add(it.buff.kind, it.buff.secs); if (it.buff.kind === 'stamina') P.stamina = P.maxStamina;
      this.hud.toast(`${it.name}: ${it.desc.split('. ').slice(1).join('. ')}`, '#e8c26a');
    }
    return true;
  }

  // ---------------------------------------------------------------- floating damage numbers
  number(p, text, color, big) {
    const el = document.createElement('div'); el.className = 'dmg' + (big ? ' big' : ''); el.textContent = text; el.style.color = color;
    this.hud.fxLayer.append(el);
    this.numbers.push({ el, p: p.clone().add(_jit.set((Math.random() - 0.5) * 0.6, 0, (Math.random() - 0.5) * 0.6)), t: 0 });
  }

  // ---------------------------------------------------------------- per frame
  /** @param {number} rdt real seconds since the last frame (his own time runs at heroScale of it: slowMo) */
  update(rdt) {
    const dt = rdt * this.heroScale;
    this.clock += dt;
    const P = this.player;
    if ((this.scanT -= dt) <= 0) { // refresh the list of mobs close enough to matter
      this.scanT = 0.25;
      this.nearby = this.mobs.filter(m => m.group.visible && Math.abs(m.pos.x - P.pos.x) < 70 && Math.abs(m.pos.z - P.pos.z) < 70);
      if (!P.dead && !inTown(P.pos)) for (const m of this.nearby) {
        if (m.dead || m.aggro || m.calm || m.hold > 0 || m.passive) continue; // (story beats: story/Chapters.ts)
        if (m.boss) {
          if (Math.hypot(P.pos.x - m.site.p[0], P.pos.z - m.site.p[1]) < m.site.r - 4) m.engage(this.target);
        } else if (m.def.behavior === 'territorial' || m.camp) {
          // BotW stealth-aware detection: crouch & flanking behind enemies slows awareness (? -> !); sprinting alerts fast!
          m.sense?.(0.25, P, this.target, this.nearby);
        }
      }
    }
    // Validate & animate BotW ZL Target Lock-On overhead marker
    if (P.lockTarget) {
      const lt = P.lockTarget;
      if (lt.dead || lt.gone || P.dead || Math.hypot(lt.pos.x - P.pos.x, lt.pos.z - P.pos.z) > 36) {
        P.lockTarget = null; this.lockMarker.visible = false;
      } else {
        this.lockMarker.visible = true;
        this.lockMarker.position.set(lt.pos.x, lt.pos.y + (lt.bodyH ?? 1.8) * (lt.group?.scale?.y ?? 1) + 0.55 + Math.sin(this.clock * 6) * 0.12, lt.pos.z);
        this.lockMarker.rotation.y = this.clock * 2.8;
      }
    } else if (this.lockMarker.visible) {
      this.lockMarker.visible = false;
    }
    for (const m of this.mobs) if (m.dead && m.gone && !m.noRespawn && (!this.net.online || m.local) && Date.now() > (m.respawnAt ?? 0)) m.revive(); // online, the server revives (all but our own story mobs)
    for (let i = this.spoils.length - 1; i >= 0; i--) { // a kill's drops burst out of the body once it is down, where it lies
      const S = this.spoils[i], m = S.m;
      if (!m.landed && m.dead && !m.gone && (S.t += dt) < 5) continue;
      this.ground?.burst(m.bodyAt?.(_a) ?? m.pos, S.drops, m.radius); this.spoils.splice(i, 1);
    }

    if (this.holdAt != null && (P.mount || P.climb)) this.holdAt = null; // (a held button on a wall used to charge a dash, and let go, swing it there)
    if (P.climb && P.gear.drawn && !P.act) this.setDrawn(false); // (on a wall both hands climb: a drawn blade went into the rock with the hand)
    const cls = classOf(P.gear.weapon);
    if (this.holdAt != null && this.clock - this.holdAt >= HOLD_DASH && !P.act && !cls.bow) { // held: start charging a dash
      this.holdAt = null;
      if (P.stamina < dashCost(cls, 0)) { this.tooTired(cls); this.request('light'); } // (the hold still swings: out of stamina a swing always works)
      else { this.charge = { t: 0, lvl: 0 }; if (!P.gear.drawn) this.setDrawn(true); }
    }
    this.updateDraw(dt);
    if (this.charge) {
      if (P.dead || P.uiOpen || P.act || P.climb) { this.charge = null; P.charge = null; this.chargeFx.hide(); }
      else {
        const lo = dashCost(cls, 0), hi = dashCost(cls, 1), afford = Math.max(0, Math.min(1, (P.stamina - lo) / Math.max(1, hi - lo)));
        this.charge.t += dt; const want = Math.min(1, this.charge.t / CHARGE_TIME);
        this.charge.lvl = Math.min(want, afford); P.charge = this.charge.lvl;
        this.chargeFx.show(P.model.userData.parts.handR, this.charge.lvl, want > afford + 1e-3, ITEMS[P.gear.weapon]?.look?.glow || '#9fd0ff', this.clock, dashCost(cls, this.charge.lvl));
      }
    }

    const act = P.act;
    // BotW Airborne & Vault Bow Bullet-Time: drawing a bow while airborne (from jump, cliff, glider, or horse vault) slows world time to 0.2x while draining stamina!
    if (P.onGround && P.vaultAirborne) P.vaultAirborne = false;
    const airBowBullet = !!(this.bow && !P.onGround && !P.climb && !P.mount && P.pos.y - P.land.heightAt(P.pos.x, P.pos.z) > 1.0 && P.stamina > 1.5);
    if (airBowBullet) P.stamina = Math.max(0, P.stamina - 14 * rdt);
    const vaultBulletTime = airBowBullet || !!(P.vaultAirborne && !P.onGround && this.aimingBow);

    // Ghost Cuts: the window to attack closes, or the rush is over (the slow motion eases out after it: slowMo)
    if (this.flurry && (this.clock > this.flurry.until + (this.flurry.started ? MOVES.flurry.dur : 0) || P.dead)) this.flurry = null;
    this.slowMo(rdt, vaultBulletTime);

    // The big body close by: the camera stays out of it (Player.updateCamera), and he is walked out of it unless he is
    // dashing or rolling through. A Warden walked over him and the whole screen went black from inside its mesh, for seconds.
    let big = null, bigF = 16;
    for (const m of this.nearby) { if (!m.solid || m.dead) continue; const f = m.inBody(P.pos.x, P.pos.y + 1, P.pos.z); if (f < bigF) { bigF = f; big = m; } }
    P.bigBody = big; P.bodies = this.nearby;
    const free = !P.mount && !P.climb && !P.dead && act?.kind !== 'roll' && !act?.through;
    if (big && bigF < 1 && free) {
      const dx = P.pos.x - big.pos.x, dz = P.pos.z - big.pos.z, d = Math.hypot(dx, dz) || 1, k = Math.min(1, 1.1 - bigF) * 11 * dt;
      P.pos.x += dx / d * k; P.pos.z += dz / d * k;
    }
    // ... and a smaller one's lunge (or one that stood its ground under his) eases him BODY_GAP clear of its edge
    if (free) for (const m of this.nearby) {
      if (m.dead || m.solid || m.airborne || Math.abs(m.pos.y - P.pos.y) > 1.6) continue;
      const dx = P.pos.x - m.pos.x, dz = P.pos.z - m.pos.z, r = m.radius + BODY_GAP, d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      const d = Math.sqrt(d2), k = Math.min(r - d, 7 * dt);
      if (d > 1e-3) { P.pos.x += dx / d * k; P.pos.z += dz / d * k; } else { P.pos.x -= Math.sin(P.facing) * k; P.pos.z -= Math.cos(P.facing) * k; }
    }
    // Tick GuardBreak timers on nearby mobs
    for (const m of this.nearby) {
      if (m.guardBreakT > 0) {
        m.guardBreakT = Math.max(0, m.guardBreakT - dt);
        if (m.guardBreakT === 0 && m.maxPoise) {
          m.poise = m.maxPoise;
          m.label?.userData?.poise?.(1);
        }
      }
    }

    if (this.clock - this.chainT > 2.5) this.chainEl.classList.remove('show');
    if (act) act.held = this.hitstop > 0; // (the body hangs on the impact with the blade: a lunge went on through the foe for the stop's length)
    if (this.hitstop > 0) this.hitstop -= dt;
    else if (act) {
      act.t += dt;
      act.frame = Math.floor(act.t * 60) + 1;
      if (act.move === 'plunge' && !P.onGround && act.t > act.dur * act.M.a * 0.9 && act.t < 3) act.t = act.dur * act.M.a * 0.9; // hang at the top of the strike until you land
      if (act.move === 'plunge' && P.onGround && !act.landed) { act.landed = true; act.t = Math.max(act.t, act.dur * act.M.a); this.ring(P.pos, 2.2); this.sfx.slam(); P.shake = Math.max(P.shake, 0.7); }
      act.k = Math.min(1, act.t / act.dur);
      if (act.move === 'flurry') { // Section 4.1.2: 8 rapid stamina-free slashes with 1.25x damage multiplier and guaranteed guard bypass
        const m = this.flurry?.mob, cuts = Math.floor(act.k * 8);
        while (act.cuts < cuts) {
          act.cuts++; this.sfx.swing(false, cls.family, cls);
          if (m && !m.dead) {
            const crit = Math.random() < 0.25;
            const flurryDmg = Math.round(this.inv.stats.atk * 1.25 * MOVES.flurry.dmg * (crit ? 1.4 : 1) * (P.buffs?.atkMul ?? 1));
            this.strike(m, flurryDmg, crit);
            this.hitstop = 0;
          }
        }
        const w = P.model.userData.parts.weapon;
        if (w) { w.updateWorldMatrix(true, false); this.trail.push(w.localToWorld(_a.copy(w.userData.base)), w.localToWorld(_b.copy(w.userData.tip))); }
        if (act.k >= 1) { P.act = null; if (this.flurry) this.flurry.until = this.clock - MOVES.flurry.dur; this.next(); } // (a click during it chains a combo on, still slowed)
      } else if (act.kind === 'swing') {
        const G = act.M.glide;
        if (act.M.leap && !act.leapt && G && act.k > G[0]) { // the leap of a flip strike: up as the glide starts, down as it ends (with the blade)
          act.leapt = true; P.vel.y = 11 * (G[1] - G[0]) * act.dur; P.onGround = false; P.pos.y += 0.02;
        }
        if (!act.M.noHit && act.k >= act.M.a && act.k <= act.M.b) this.checkHits(act);
        if (act.sweep && !act.grassCut && act.k > act.M.b) this.cutSwath(act);
        if (!act.M.noHit && act.k >= act.M.a * 0.68 && act.k <= Math.min(1, act.M.b + 0.14)) {
          const w = P.model.userData.parts.weapon;
          if (w) { w.updateWorldMatrix(true, false); this.trail.push(w.localToWorld(_a.copy(w.userData.base)), w.localToWorld(_b.copy(w.userData.tip))); }
        }
        // Early fluid combo chaining right after active frames end (0.64) — zero sluggish pause between slashes
        if (act.k >= 1 || (this.queued && act.k > 0.64)) { P.act = null; this.comboT = this.clock; this.next(); }
      } else if (act.k >= 1) {
        if (act.kind === 'roll') { this.counterUntil = this.clock + COUNTER_WINDOW; if (act.style === 'back') this.flipUntil = this.clock + FLIP_WINDOW; }
        P.act = null; this.next();
      }
    }
    // Maintain Hold-to-Block guard stance smoothly when player keeps C or Gamepad LT held
    P.blocking = !!(this.guardHeld && !P.dead && !P.mount && !P.climb && !P.gliding && (!P.act || P.act.kind === 'parry') && !classOf(P.gear.weapon).bow && P.stamina > 0.5);
    if (P.blocking && !P.gear.drawn) this.setDrawn(true);

    // out of combat: regen + auto-sheathe
    if (!P.dead && this.clock - this.lastFight > 6 && !P.buffs?.exposure) { // (no healing while freezing / scorching)
      this.regenAcc += dt * (1.5 + this.inv.stats.regen);
      if (this.regenAcc >= 1) { P.hp = Math.min(P.maxHp, P.hp + Math.floor(this.regenAcc)); this.regenAcc %= 1; }
      if (P.gear.drawn && !P.blocking && !this.aimingBow && !this.bow && this.clock - Math.max(this.lastFight, this.drawnAt ?? -Infinity) > 10 && !P.act) this.setDrawn(false);
    }
    if (P.dead && (this.deadT += dt) > 4) this.respawn();

    this.arrows.update(dt, P.land, this.nearby, this._arrowHit ??= (m, A) => this.arrowHit(m, A), this._solid ??= (x, y, z) => !!P.colliders?.inside(x, y, z, 0.05), this._stick ??= p => {
      const bk = this.breakables?.hitArea(p.x, p.y, p.z, 0.95, 0, 0);
      this.sparks.burst(p, bk ? '#ffdca8' : '#d8cfb8', bk ? 12 : 6, bk ? 5.5 : 3.2);
      if (bk) this.sfx.hit(false, 'dagger', 'metal', null, bk === 'pot' ? 'stone' : 'wood');
      else this.sfx.arrow(p, 'stuck');
    });
    this.trail.update(dt); this.sparks.update(dt); this.weaponShards.update(dt); this.hitDirs.update(dt); this.parryFx?.update(dt);
    for (const r of this.rings) {
      if (!r.m.visible) continue;
      r.t += dt; const k = r.t / 0.5;
      r.m.scale.setScalar(1 + k * r.r); r.m.material.opacity = 1 - k;
      if (k >= 1) r.m.visible = false;
    }
    for (let i = this.numbers.length - 1; i >= 0; i--) {
      const n = this.numbers[i]; n.t += dt; n.p.y += dt * 1.4;
      _v.copy(n.p).project(this.camera);
      n.el.style.transform = `translate(${(_v.x * 0.5 + 0.5) * innerWidth}px, ${(-_v.y * 0.5 + 0.5) * innerHeight}px) translate(-50%, -50%) scale(${1 + Math.max(0, 0.25 - n.t) * 2})`;
      n.el.style.opacity = _v.z > 1 ? 0 : Math.min(1, 2.5 - n.t * 2.5);
      if (n.t > 1) { n.el.remove(); this.numbers.splice(i, 1); }
    }
    let boss = null; for (const m of this.nearby) if ((m.boss || m.duel) && m.aggro && !m.dead) { boss = m; break; } // (a duel with Ren gets the bar too)
    this.hud.boss(boss ? boss.def.name : null, boss ? boss.hp / boss.maxHp : 0);
  }
  next() {
    if (!this.queued) return;
    const q = this.queued; this.queued = null;
    if (this.player.mount) { if (this.player.mount.seated) this.mountedSwing(q === 'heavy'); } else this.startSwing(q);
  }
}
