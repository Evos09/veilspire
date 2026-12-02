/**
 * The game's recorded foley and creature voices, on top of audio/Sounds.ts:
 *  - footsteps on the ground underfoot (grass, dirt, stone, wood, snow, sand, shallow water) as each foot is set down
 *    (player/Player.js feetIK's heel strikes: the clip's own planted feet), louder and heavier from a walk to a sprint;
 *    landings and rolls
 *  - hooves (world/Horse.ts BEATS: in time with the clip's stride, each gait in its own rhythm), soft ground or hard,
 *    walking or running
 *  - creatures (world/Mobs.js): a voice for each kind (VOICE), hurt, dying, calling out, the body falling, the whoosh of
 *    its blow, all placed in the world and pitched by the creature (a frost ape's cry is a baboon's, an octave down)
 * Everything returns false when its recordings are not loaded, so the caller can play its old synthesised sound.
 * Author: Claude.
 */
import { sounds } from './Sounds.js';

export type Surface = 'grass' | 'stone' | 'wood' | 'snow' | 'sand' | 'water' | 'dirt';
type P3 = { x: number; y: number; z: number };

/** The ground at a place, for sounds that are not the player's own (main.ts sets it; the player's comes from audio/Ambience.ts). */
export const GROUND: { at: ((x: number, z: number, y: number) => Surface) | null } = { at: null };

const LAND: Record<Surface, string> = { grass: 'land_grass', dirt: 'land_dirt', stone: 'land_stone', wood: 'land_wood', snow: 'land_snow', sand: 'land_snow', water: 'splash' };

/**
 * One footstep on `s` at ground speed `speed` (m/s): a walk is soft, a sprint hard and a little deeper. `at` places it in
 * the world (another player, someone in town); `weight` scales it (a big beast-folk).
 */
export function footstep(s: Surface, speed: number, at: P3 | null = null, weight = 1) {
  const k = Math.min(1, Math.max(0, (speed - 1) / 7)); // 0 a walk .. 1 a sprint (kept well under a swing: a jog's steps had peaked 7 dB over a katana's whoosh)
  return sounds().play(`foot_${s}`, { gain: (0.13 + 0.27 * k) * weight * (s === 'water' ? 1.1 : 1), rate: 1.04 - 0.1 * k, vary: 0.07, at, ref: 3 });
}
/** Feet down after a fall: heavier the longer it was (airT s). */
export function landing(s: Surface, airT: number, at: P3 | null = null) {
  const k = Math.min(1, airT / 1.2), S = sounds();
  const ok = S.play(LAND[s], { gain: 0.5 + 0.45 * k, rate: s === 'sand' ? 1.15 : 1, at });
  if (ok && k > 0.6) S.play('thump', { gain: 0.25 * k, rate: 1.2, at });
  return ok;
}

/** A hoof landing: `gait` 1 walk .. 4 gallop; `own`: the horse you ride (not placed: it is under you). */
export function hoof(s: Surface, gait: number, at: P3 | null) {
  const hard = s === 'stone' || s === 'wood', run = gait >= 2, S = sounds();
  if (s === 'water') return S.play('splash', { gain: 0.35 + 0.1 * gait, rate: 1.3, at, ref: 5 });
  const bank = `hoof_${hard ? 'hard' : 'soft'}_${run ? 'run' : 'walk'}`;
  // (snow and sand: the soft ground, muffled and a little higher; wood: a bridge or a floor, hollow and deeper)
  const rate = s === 'snow' || s === 'sand' ? 1.12 : s === 'wood' ? 0.86 : 1;
  return S.play(bank, { gain: [0, 0.42, 0.55, 0.66, 0.78][Math.min(4, Math.max(1, gait))] * (s === 'snow' || s === 'sand' ? 0.7 : 1), rate, vary: 0.06, at, ref: 5 });
}
/** The horse's voice: 'snort' | 'whinny' | 'nicker', and the saddle's creak ('saddle'). */
export function horse(what: 'snort' | 'whinny' | 'nicker' | 'saddle', at: P3 | null = null, gain = 1) {
  return sounds().play(what === 'saddle' ? 'saddle' : `horse_${what}`, { gain: gain * (what === 'saddle' ? 0.55 : what === 'whinny' ? 0.75 : 0.6), at, ref: 6, bus: what === 'saddle' ? 'sfx' : 'voice', vary: 0.04 });
}

// ---------------------------------------------------------------- creatures
type Kind = 'boar' | 'critter' | 'deer' | 'bovine' | 'canine' | 'feline' | 'raptor' | 'bat' | 'reptile' | 'fighter' | 'brute' | 'ape' | 'beast' | 'golem';
/** Each creature's voice: whose recordings, and how much higher (> 1) or deeper it is than them. */
const VOICE: Record<string, [Kind, number]> = {
  thornback_boar: ['boar', 1], puffcap_hare: ['critter', 1], tanuki_bandit: ['fighter', 1.18], grovekeeper_aurox: ['bovine', 0.62],
  bog_lurker: ['reptile', 0.85], mire_bat: ['bat', 1], kappa_reaver: ['fighter', 1.08], drowned_matriarch: ['beast', 0.85],
  barkhide_stag: ['deer', 0.9], cinder_fox: ['canine', 1.25], akaguma_ronin: ['brute', 0.95], elder_thornwyrm: ['beast', 0.95],
  prism_hawk: ['raptor', 1.1], shardback_lizard: ['reptile', 1.05], gale_tengu: ['fighter', 1.12], stormglass_roc: ['raptor', 0.6],
  magma_salamander: ['reptile', 0.9], ash_oni: ['brute', 0.82], cinder_drake: ['raptor', 0.75], pyrelord_vulkara: ['golem', 0.85],
  frostfang_wolf: ['canine', 0.95], rime_ape: ['ape', 0.85], tundra_behemoth: ['bovine', 0.8], hoarfrost_colossus: ['ape', 0.55],
  jackal_raider: ['fighter', 1.02], sand_serpent: ['reptile', 0.75], glasshorn_oryx: ['deer', 1.05], sultan_scarabex: ['feline', 0.6],
  shellback_otter: ['critter', 0.9], lantern_ray: ['critter', 1.3], reef_sharkkin: ['fighter', 0.9], leviathan_moray: ['beast', 0.75],
  brassmane_baboon: ['ape', 1], rust_hound: ['canine', 0.9], spark_lemur: ['critter', 1.15], unwound_automaton: ['golem', 1.1],
  nightbloom_panther: ['feline', 1], dusk_owl: ['raptor', 0.95], thorn_knight: ['fighter', 0.92], faceless_gardener: ['beast', 1.15],
  ren_asagiri: ['fighter', 1], choir_acolyte: ['fighter', 1.04],
};
/** What a blade meets in a creature (the sound of the hit): flesh, armour or plates, stone or ice, bark. */
const BODY: Record<string, 'metal' | 'stone' | 'wood'> = {
  pyrelord_vulkara: 'stone', hoarfrost_colossus: 'stone', thorn_knight: 'metal', sultan_scarabex: 'metal', unwound_automaton: 'metal',
  elder_thornwyrm: 'wood', barkhide_stag: 'wood',
};
const CALLS = new Set(['canine', 'feline', 'beast']);
const _p = { x: 0, y: 0, z: 0 };

interface MobLike { def: { id: string; scale: number; height?: number; behavior?: string }; pos: P3; radius: number; boss?: boolean; seed: number; weapon?: unknown; _elemental?: { material?: string }; armor?: unknown; sndT?: number }
/** What the creature's body is made of, for the sound of a blow on it. */
export function bodyOf(m: MobLike | null | undefined): 'flesh' | 'metal' | 'stone' | 'wood' {
  if (!m) return 'flesh';
  const e = m._elemental?.material;
  return e === 'stone' ? 'stone' : e === 'metal' || m.armor ? 'metal' : BODY[m.def.id] ?? 'flesh';
}
/** How big a body is, roughly in metres of standing height. */
const size = (m: MobLike) => (m.def.height ?? 1.5) * m.def.scale;

/**
 * A creature's sound: 'hurt' (a blow landed), 'death', 'fall' (its body hits the ground), 'call' (it turns on you; a
 * Warden roars), 'swing' (the whoosh of its own blow, just before it lands).
 */
export function creature(m: MobLike, what: 'hurt' | 'death' | 'fall' | 'call' | 'swing') {
  const v = VOICE[m.def.id]; if (!v) return false;
  const S = sounds(), [kind, base] = v, big = size(m), boss = !!m.boss;
  const rate = base * (1 + ((m.seed * 0.618) % 1 - 0.5) * 0.08); // (each one of a kind its own voice, a little higher or lower)
  _p.x = m.pos.x; _p.y = m.pos.y + Math.min(3, m.radius); _p.z = m.pos.z;
  const ref = boss ? 14 : 3 + big * 1.5;
  if (what === 'swing') return S.play(m.weapon ? 'swing_blade' : big > 2.5 ? 'swing_heavy' : 'swing_blunt', { gain: 0.45 + Math.min(0.4, big * 0.08), rate: Math.max(0.6, 1.15 - big * 0.08), at: _p, ref });
  if (what === 'fall') {
    const air = m.def.behavior === 'flyer' || m.def.behavior === 'floater'; // (a bird falls to whatever is under it, not onto a ledge where it flew)
    const g = GROUND.at?.(m.pos.x, m.pos.z, air ? -Infinity : m.pos.y) ?? 'grass', bank = g === 'water' ? 'splash' : g === 'stone' || g === 'wood' ? 'bodyfall' : 'bodyfall_soft';
    const soft = S.play(bank, { gain: Math.min(1, 0.3 + big * 0.22), rate: Math.max(0.6, 1.3 - big * 0.12), at: _p, ref });
    if (big > 1.6) S.play('thump', { gain: Math.min(1, big * 0.18), rate: Math.max(0.5, 1.1 - big * 0.1), at: _p, ref, delay: 0.02 });
    if (boss) S.play('slam', { gain: 0.8, rate: 0.75, at: _p, ref, delay: 0.05 });
    return soft;
  }
  if (what === 'hurt') { // (not on every blow of a quick combo: one cry at a time)
    const now = performance.now(); if (now - (m.sndT ?? 0) < 380) return true; m.sndT = now;
    if (kind === 'golem') S.play(bodyOf(m) === 'metal' ? 'hit_metal' : 'hit_stone', { gain: 0.5, rate: 0.8, at: _p, ref }); // (an automaton clanks, a lava lord cracks)
  }
  if (what === 'call') {
    const bank = CALLS.has(kind) ? `${kind}_call` : boss ? 'beast_call' : null; if (!bank) return true;
    return S.play(bank, { gain: boss ? 1 : 0.6, rate: bank === 'beast_call' && kind !== 'beast' ? rate * 1.15 : rate, at: _p, ref, bus: 'voice' });
  }
  return S.play(`${kind}_${what}`, { gain: what === 'death' ? (boss ? 1 : 0.8) : 0.6, rate, vary: 0.04, at: _p, ref, bus: 'voice' });
}
