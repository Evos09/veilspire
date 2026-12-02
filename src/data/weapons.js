/**
 * Every weapon in the game: the families and classes (how they fight, how they are held and carried) and the list of
 * named weapons (what makes each one itself). Pure data, no imports, so tools/export_weapons.mjs can read it in Node and
 * write assets_src/weapons.json for the Blender build (tools/blender/build_weapons.py): the shape a weapon has here is the
 * one its model is built at, in metres, so nothing is fitted by eye anywhere.
 * Author: Claude.
 *
 * Coordinates of a weapon: the right hand holds it at the origin, the working end runs down -Y (tip at y = -0.12 - len),
 * the pommel or butt is up +Y (y = grip - 0.08).
 *
 * A class is the base; a named weapon overrides any of it (`stats`, and the shape in `look`). classOf() in
 * player/Weapons.js gives the merged result (WEAPON_STATS below), and Combat.js uses those numbers:
 *   speed      swing speed: a move lasts MOVES[move].dur / speed seconds
 *   reach      metres to the target's edge (a move can multiply it)
 *   stamina    how heavy it is to rush with: a charged dash attack costs dashCost() of it (the only attack that costs stamina;
 *              swings, combos, finishers and bow shots are free). Out of stamina a dash cannot be charged, a swing always can
 *   poise      stagger damage per hit (Combat.checkHits; a foe's poise is 100, a Warden's 200), heavy attacks 1.6x
 *   crit       chance of a critical, critMul how hard it hits
 *   durability hits before it shatters (a hard target costs 2). `unbreakable` never does: Warden blades, Hinoko
 *   hitstop    seconds the weapon hangs on impact: light blades barely, a club a little (70 ms at most: never a stall)
 *   trait      an effect on hit (TRAITS below; Combat.applyTrait is what makes it real)
 */

/** What a trait does, for the item panel. Its numbers are on the item (`trait: { id, ... }`). */
export const TRAITS = {
  ignite: t => `Sets what it strikes alight (${t.r} m).`,
  chill: () => 'Leaves frost in the wound: a frozen foe takes triple damage from the next blow.',
  mend: t => `Each hit closes your own wounds (${Math.round(t.pct * 100)}% of the damage).`,
  breath: t => `Each hit gives back ${t.n} stamina.`,
  arc: t => `A critical jumps to the nearest other foe within ${t.r} m for ${Math.round(t.mul * 100)}% damage.`,
  windup: t => `Winds up as you fight: ${Math.round(t.step * 100)}% faster per hit in a chain, up to ${Math.round(t.max * 100)}%.`,
  ambush: t => `First blow on a foe that has not seen you: ${t.mul}x damage.`,
  bloom: t => `Every ${t.every}th hit in a chain is a critical.`,
};

// Shape defaults per class, in metres (`look` on a named weapon overrides them):
//   len, width, curve (sori), grip (rear length), taper (tip width / base width), tip, section ('single' | 'double' | 'wood'),
//   hamon, guard, guardR, pommel, wrap, wear (0..1). Polearms and axes: headLen, shaftR. The Blender build has the meanings.
const S = {
  bokken: { len: 0.93, width: 0.042, curve: 0.04, grip: 0.3, taper: 0.8, tip: 'round', section: 'wood', guard: 'washer', guardR: 0.036, pommel: 'none', wrap: 'bare' },
  katana: { len: 0.98, width: 0.032, curve: 0.05, grip: 0.28, taper: 0.72, tip: 'kissaki', section: 'single', hamon: 'wave', guard: 'round', guardR: 0.052, pommel: 'kashira', wrap: 'diamond' },
  tachi: { len: 1.08, width: 0.03, curve: 0.085, grip: 0.3, taper: 0.62, tip: 'kissaki', section: 'single', hamon: 'straight', guard: 'oval', guardR: 0.05, pommel: 'cap', wrap: 'diamond' },
  wakizashi: { len: 0.56, width: 0.03, curve: 0.035, grip: 0.18, taper: 0.76, tip: 'kissaki', section: 'single', hamon: 'wave', guard: 'mokko', guardR: 0.04, pommel: 'kashira', wrap: 'diamond' },
  longsword: { len: 0.9, width: 0.05, curve: 0, grip: 0.17, taper: 0.5, tip: 'spear', section: 'double', fuller: true, guard: 'cross', guardR: 0.13, pommel: 'wheel', wrap: 'leather' },
  scimitar: { len: 0.86, width: 0.05, curve: 0.17, grip: 0.15, taper: 1, flare: 0.7, tip: 'clip', section: 'single', hamon: 'none', guard: 'drop', guardR: 0.09, pommel: 'hook', wrap: 'leather' },
  nodachi: { len: 1.5, width: 0.038, curve: 0.07, grip: 0.48, taper: 0.7, tip: 'kissaki', section: 'single', hamon: 'straight', guard: 'oval', guardR: 0.06, pommel: 'kashira', wrap: 'diamond' },
  greatsword: { len: 1.38, width: 0.075, curve: 0, grip: 0.42, taper: 0.55, tip: 'spear', section: 'double', fuller: true, guard: 'cross', guardR: 0.21, pommel: 'ball', wrap: 'leather', ricasso: 0.14 },
  yari: { len: 1.3, grip: 0.95, width: 0.04, headLen: 0.3, curve: 0, shaftR: 0.016, head: 'leaf', shaft: '#4a3424', wrap: 'bands' },
  naginata: { len: 1.28, grip: 0.85, width: 0.052, headLen: 0.62, curve: 0.11, shaftR: 0.018, head: 'naginata', shaft: '#2a1a14', wrap: 'bands' },
  ono: { len: 0.62, grip: 0.14, width: 0.17, headLen: 0.18, shaftR: 0.018, head: 'axe', shaft: '#6a4a2a', wrap: 'leather' },
  kanabo: { len: 0.92, grip: 0.42, width: 0.06, shaftR: 0.02, head: 'club', shaft: '#3a2a1e', wrap: 'bands' },
  tanto: { len: 0.27, width: 0.026, curve: 0.012, grip: 0.12, taper: 0.8, tip: 'kissaki', section: 'single', hamon: 'straight', guard: 'small', guardR: 0.024, pommel: 'cap', wrap: 'plain' },
  yumi: { len: 0.53, grip: 1.13, width: 0.026, shaft: '#3a2418', wrap: 'rattan', head: 'bow' },
};

// cls: the swing style. family picks the sounds and the labels; carry is where it rides on the body while sheathed
// (Player.js CARRY: hip, back, pole, belt, small, bow); hold.second is where the left hand holds it, in the weapon's own
// coordinates (the right hand is at 0, + toward the pommel or butt, - toward the head; hands: 1 leaves it free to use or not).
// combo: the light-attack chain (click in rhythm; the last hit is the ender); heavy: right click on its own; finishers:
// right click mid-combo, by how far in you are (Weapons.js FINISHERS when a class has none of its own); dash: the charged
// lunge (hold attack).
export const WEAPON_CLASSES = {
  bokken: { family: 'sword', name: 'Wooden sword', hands: 1, speed: 1.05, reach: 2.6, stamina: 3, poise: 16, crit: 0.08, critMul: 1.6, durability: 30, hitstop: 0.04, material: 'wood', carry: 'hip', hold: { second: 0.2 }, combo: ['slashR', 'slashL', 'overhead', 'thrust'], heavy: 'thrust' },
  katana: { family: 'sword', name: 'Katana', hands: 1, speed: 1.0, reach: 2.8, stamina: 4, poise: 20, crit: 0.14, critMul: 1.8, durability: 60, hitstop: 0.05, material: 'metal', carry: 'hip', hold: { second: 0.17 }, combo: ['slashR', 'slashL', 'crossCut', 'overhead', 'iai'], heavy: 'iai' },
  tachi: { family: 'sword', name: 'Tachi', hands: 1, speed: 0.92, reach: 3.0, stamina: 5, poise: 24, crit: 0.12, critMul: 1.8, durability: 70, hitstop: 0.05, material: 'metal', carry: 'hip', hold: { second: 0.19 }, combo: ['slashL', 'slashR', 'thrust', 'rising', 'overhead'], heavy: 'iai' },
  wakizashi: { family: 'sword', name: 'Wakizashi', hands: 1, speed: 1.35, reach: 2.2, stamina: 2.5, poise: 11, crit: 0.2, critMul: 1.8, durability: 45, hitstop: 0.035, material: 'metal', carry: 'hip', hold: { second: 0 }, combo: ['slashR', 'slashL', 'slashR', 'slashL', 'thrust', 'spin'], heavy: 'thrust' },
  longsword: { family: 'sword', name: 'Longsword', hands: 1, speed: 0.95, reach: 2.7, stamina: 5, poise: 26, crit: 0.1, critMul: 1.7, durability: 90, hitstop: 0.05, material: 'metal', carry: 'hip', hold: { second: 0 }, combo: ['slashR', 'overhead', 'slashL', 'thrust', 'crossCut'], heavy: 'thrust' },
  scimitar: { family: 'sword', name: 'Scimitar', hands: 1, speed: 1.12, reach: 2.5, stamina: 4, poise: 16, crit: 0.18, critMul: 1.8, durability: 55, hitstop: 0.045, material: 'metal', carry: 'hip', hold: { second: 0 }, combo: ['slashR', 'slashL', 'spin', 'slashR', 'spin'], heavy: 'spin' },
  nodachi: { family: 'sword', name: 'Nodachi', hands: 2, speed: 0.74, reach: 3.8, stamina: 9, poise: 42, crit: 0.12, critMul: 1.9, durability: 80, hitstop: 0.06, material: 'metal', carry: 'back', hold: { second: 0.3 }, combo: ['sweepR', 'sweepL', 'overhead', 'spin'], heavy: 'spin' },
  greatsword: { family: 'sword', name: 'Greatsword', hands: 2, speed: 0.62, reach: 3.5, stamina: 11, poise: 58, crit: 0.08, critMul: 2, durability: 110, hitstop: 0.065, material: 'metal', carry: 'back', hold: { second: 0.27 }, combo: ['overhead', 'sweepR', 'spin', 'slam'], heavy: 'slam' },
  // ---- polearms: the second hand far up the shaft. A thrust hits everything down a narrow line (MOVES `line`)
  yari: { family: 'spear', name: 'Yari (spear)', hands: 2, speed: 0.98, reach: 4.3, stamina: 5, poise: 20, crit: 0.12, critMul: 1.8, durability: 60, hitstop: 0.04, material: 'metal', carry: 'pole', hold: { second: -0.55 }, combo: ['yariThrust', 'yariThrust2', 'yariSweep', 'yariLunge'], heavy: 'yariLunge', finishers: ['yariSweep', 'yariLunge', 'naginataSpin'], dash: 'dashThrust' },
  naginata: { family: 'polearm', name: 'Naginata', hands: 2, speed: 0.8, reach: 3.9, stamina: 8, poise: 30, crit: 0.1, critMul: 1.8, durability: 70, hitstop: 0.05, material: 'metal', carry: 'pole', hold: { second: -0.5 }, combo: ['naginataR', 'naginataL', 'naginataRise', 'naginataSpin'], heavy: 'naginataSpin', finishers: ['naginataRise', 'naginataSpin', 'naginataSpin'] },
  // ---- heavy, short: an axe also fells trees (chop)
  ono: { family: 'axe', name: 'Ono (axe)', hands: 1, speed: 0.82, reach: 2.4, stamina: 7, poise: 38, crit: 0.16, critMul: 2, durability: 55, hitstop: 0.06, material: 'metal', carry: 'belt', chop: true, hold: { second: 0 }, combo: ['axeR', 'axeL', 'axeDown'], heavy: 'axeDown', finishers: ['axeL', 'axeDown', 'axeDown'] },
  kanabo: { family: 'club', name: 'Kanabo (club)', hands: 2, speed: 0.6, reach: 3.0, stamina: 12, poise: 80, crit: 0.06, critMul: 2, durability: 140, hitstop: 0.07, material: 'wood', carry: 'pole', hold: { second: 0.26 }, combo: ['clubR', 'clubDown', 'clubL', 'clubSlam'], heavy: 'clubSlam', finishers: ['clubDown', 'clubSlam', 'clubSlam'] },
  // ---- very fast and very short: crits, not stagger
  tanto: { family: 'dagger', name: 'Tanto (dagger)', hands: 1, speed: 1.6, reach: 1.8, stamina: 2, poise: 7, crit: 0.3, critMul: 2.2, durability: 35, hitstop: 0.03, material: 'metal', carry: 'small', hold: { second: 0 }, combo: ['tantoStab', 'tantoFlick', 'tantoStab', 'tantoFlick', 'tantoRush'], heavy: 'tantoRush', finishers: ['tantoFlick', 'tantoRush', 'tantoRush'] },
  // ---- held in the left hand. Hold attack to draw, release to shoot (Combat.js). A click with no arrows is a bash
  yumi: { family: 'bow', name: 'Yumi (bow)', hands: 2, speed: 1, reach: 2.0, stamina: 4, poise: 10, crit: 0.15, critMul: 2, durability: 70, hitstop: 0.03, material: 'wood', carry: 'bow', hold: { bow: true }, bow: { speed: 46, draw: 0.75, gravity: 7 }, combo: ['bowBash'], heavy: 'bowBash', finishers: ['bowBash', 'bowBash', 'bowBash'] },
};
for (const [k, c] of Object.entries(WEAPON_CLASSES)) c.shape = S[k];

const W = (id, name, cls, dmg, rarity, desc, look = {}, stats = {}) => ({ id, name, type: 'weapon', cls, dmg, rarity, desc, look, stats });

export const WEAPON_LIST = [
  // ---- swords
  W('bokken', 'Oak Bokken', 'bokken', 12, 'common', 'A training sword of red oak, heavy in the tip and thick as a wrist. Every student of the Ember Dojo starts here.', { blade: '#8a5a32', wood: true, wrap: '#3a2414', tsuba: '#2a1a14', grain: true }),
  W('hinoko', 'Hinoko, the Ember Katana', 'katana', 30, 'fine', 'Master Hayame\'s gift. The hamon ripples like a banked fire.', { blade: '#d9dee4', edge: '#ffe0c0', wrap: '#6a1610', tsuba: '#a88a3a', fitting: '#c8a040', guard: 'flower', hamon: 'flame', curve: 0.06, width: 0.034, tassel: '#8a1a14' }, { speed: 1.02, reach: 2.9, poise: 22, crit: 0.16, unbreakable: true, trait: { id: 'ignite', r: 2.2, power: 120 } }),
  W('temple_nodachi', 'Temple Nodachi', 'nodachi', 55, 'fine', 'A field sword taller than a child, once hung above the dojo shrine. Slow, wide, merciless.', { blade: '#d8dde4', wrap: '#3a1a1a', tsuba: '#6a6a70', guard: 'square', guardR: 0.058, width: 0.042, tassel: '#e8e0d0' }, { poise: 46 }),
  W('river_wakizashi', 'Riverstone Wakizashi', 'wakizashi', 26, 'fine', 'A companion blade. Short, fast, easy to hide.', { blade: '#e4e8ec', wrap: '#23304a', tsuba: '#8a8a90', hamon: 'straight' }, { speed: 1.4 }),
  W('ronin_tachi', 'Wanderer\'s Tachi', 'tachi', 40, 'fine', 'A long cavalry blade, worn slung edge-down. Its owner never came back for it.', { blade: '#d0d6de', wrap: '#2a2018', tsuba: '#4a4a4a', curve: 0.105, len: 1.12, wear: 0.35 }, { reach: 3.1, crit: 0.14, durability: 62 }),
  W('arming_sword', 'Harbour Longsword', 'longsword', 38, 'fine', 'A straight double-edged blade traded in from over the sea at Tidewatch. Dull to look at and very hard to break.', { blade: '#d0d6de', grip: '#4a3020', guard: 'cross', fitting: '#8a8a90' }, { durability: 120, crit: 0.08, poise: 28 }),
  W('dune_scimitar', 'Sahl Scimitar', 'scimitar', 48, 'rare', 'Curved like a crescent moon. Made to cut from horseback in the dunes.', { blade: '#e8e0d0', grip: '#6a2a2a', fitting: '#c8a040', curve: 0.2 }, { crit: 0.2 }),
  W('iron_greatsword', 'Iron Greatsword', 'greatsword', 70, 'rare', 'Two hands, one purpose. A foreign blade that splits armour like kindling.', { blade: '#b8bec6', grip: '#2a2a2a', fitting: '#5a5a5a' }, { durability: 130, poise: 60 }),
  // ---- two-handed swords a beginner can actually lay hands on
  W('long_bokuto', 'Long Oak Bokuto', 'nodachi', 20, 'common', 'A two-handed practice sword as long as a door, for teaching big students patience. It hits like one too.', { blade: '#7a4e2a', wood: true, section: 'wood', tip: 'round', hamon: 'none', len: 1.32, width: 0.05, curve: 0.05, grip: 0.46, guard: 'washer', guardR: 0.045, pommel: 'none', wrap: 'bare', tsuba: '#2a1a14', grain: true }, { durability: 45, crit: 0.06, critMul: 1.6, material: 'wood', poise: 40 }),
  W('ashigaru_nodachi', 'Foot-Soldier\'s Nodachi', 'nodachi', 34, 'fine', 'A plain issue blade for holding a road against horses. Nobody polishes it and it does not seem to mind.', { blade: '#b8bcc2', wrap: '#2a2a22', tsuba: '#3a3a3a', guard: 'square', guardR: 0.05, wear: 0.4, len: 1.42, hamon: 'none', pommel: 'cap', wrap2: 'cord' }, { durability: 90 }),
  W('harrow_greatblade', 'Harrow Greatblade', 'greatsword', 44, 'fine', 'A plough-smith\'s idea of a sword: straight, thick and square at the end, with a guard forged from a harrow tine.', { blade: '#a8aeb4', grip: '#5a4028', fitting: '#4a4640', tip: 'square', taper: 0.92, width: 0.07, len: 1.22, guardR: 0.16, wear: 0.3, ricasso: 0 }, { speed: 0.66, poise: 62, durability: 140, crit: 0.05 }),
  W('boarsplitter', 'Boarsplitter', 'greatsword', 96, 'fine', 'A butcher\'s cleaver that kept growing. Boar hide on the grip, and a hook at the spine for dragging what it fells.', { blade: '#b0a89c', grip: '#6a4a2a', fitting: '#3a342c', section: 'single', tip: 'clip', width: 0.1, taper: 0.95, len: 1.14, curve: 0.02, hamon: 'none', guard: 'small', guardR: 0.05, pommel: 'wheel', wear: 0.45, spur: true, fuller: false }, { speed: 0.68, poise: 70, crit: 0.1, reach: 3.2 }),
  W('moonreaver_odachi', 'Moonreaver', 'nodachi', 150, 'rare', 'An odachi so long it has to be drawn by a second person, or by stepping out from under it. The curve is one long crescent.', { blade: '#e0e6ee', edge: '#f8f8ff', wrap: '#14141e', tsuba: '#c8ccd8', fitting: '#d8dce8', len: 1.74, curve: 0.11, width: 0.036, taper: 0.6, guard: 'oval', guardR: 0.066, tassel: '#3a3a6a' }, { speed: 0.68, reach: 4.3, crit: 0.14 }),
  W('gravestone_blade', 'Gravestone', 'greatsword', 245, 'rare', 'Cut from a single slab of the dead forge\'s anvil-stone and iron. The names along the flat are not the smith\'s.', { blade: '#6a6c70', edge: '#b8bcc0', grip: '#1a1a1e', fitting: '#2a2a2e', tip: 'square', taper: 1, width: 0.13, len: 1.28, guardR: 0.12, runes: '#8ad0ff', ricasso: 0 }, { speed: 0.54, poise: 92, durability: 180, stamina: 13, critMul: 2.3 }),
  // ---- the ten legendary blades (freed from each Warden; they never break)
  W('midori_no_tsuno', 'Midori-no-Tsuno', 'katana', 85, 'legendary', 'General Sōen\'s blade. Moss still grows along the spine and never dies.', { blade: '#c8f0b0', glow: '#6aff4a', wrap: '#2a3a1a', tsuba: '#6a8a3a', guard: 'leaf', moss: true }, { trait: { id: 'mend', pct: 0.04 } }),
  W('minazoko', 'Minazoko', 'tachi', 130, 'legendary', 'Admiral Nagisa\'s riverbed tachi. Always cold, always wet.', { blade: '#b0e0f0', glow: '#40c0ff', wrap: '#1a2a3a', tsuba: '#4a7a8a', hamon: 'wave', curve: 0.1 }, { stamina: 4, trait: { id: 'breath', n: 3 } }),
  W('ibara_giri', 'Ibara-giri', 'nodachi', 210, 'legendary', 'The Thorn Cutter of General Ibuki. Its sheath had to be forged from oak roots.', { blade: '#f0d8a0', glow: '#ff9a3a', wrap: '#3a1a0a', tsuba: '#8a4a1a', spines: true, guard: 'square' }, { poise: 58, reach: 4.0 }),
  W('raiun', 'Raiun', 'tachi', 250, 'legendary', 'Thundercloud. General Hisame\'s blade hums before a storm.', { blade: '#e0f0ff', glow: '#8ad8ff', wrap: '#1a1a3a', tsuba: '#8a9aba', hamon: 'bolt', len: 1.14 }, { speed: 1.0, trait: { id: 'arc', r: 6, mul: 0.5 } }),
  W('enjin', 'Enjin', 'greatsword', 380, 'legendary', 'The smith-general Kagari forged this blade inside the caldera. It never cools.', { blade: '#ffb070', glow: '#ff5010', grip: '#1a0a0a', fitting: '#3a2a2a', width: 0.09, cracks: true }, { trait: { id: 'ignite', r: 2.8, power: 160 } }),
  W('shimobashira', 'Shimobashira', 'katana', 380, 'legendary', 'Frost Pillars. General Fuyuhiko\'s blade leaves ice in the wound.', { blade: '#e8f8ff', glow: '#a0e8ff', wrap: '#d8e0e8', tsuba: '#8aa0b0', curve: 0.02, taper: 0.6, frost: true, guard: 'square' }, { trait: { id: 'chill', power: 75 } }),
  W('suna_tsuki', 'Suna-tsuki', 'scimitar', 460, 'legendary', 'The Sand Moon of Governor Rashan, gold-inlaid and razor-light.', { blade: '#fff0c0', glow: '#ffd060', grip: '#3a1a4a', fitting: '#e8c040', curve: 0.24, width: 0.058 }, { speed: 1.22, crit: 0.3 }),
  W('uminari', 'Uminari', 'nodachi', 600, 'legendary', 'Sea Roar. Admiral Kaname cut a wave in half with it, or so the sailors say.', { blade: '#a0f0e0', glow: '#20ffd0', wrap: '#0a2a2a', tsuba: '#2a8a8a', len: 1.68, hamon: 'wave', width: 0.044 }, { reach: 4.5, speed: 0.72, poise: 50 }),
  W('zenmai', 'Zenmai', 'greatsword', 720, 'legendary', 'The Mainspring. Engineer Tokiwa built a clock into the guard; it ticks faster in battle.', { blade: '#e8c880', glow: '#ffd070', grip: '#3a2a1a', fitting: '#c89040', gearGuard: true }, { trait: { id: 'windup', step: 0.05, max: 0.5 } }),
  W('mumei', 'Mumei', 'katana', 900, 'legendary', 'Nameless. The Shogun\'s own sword. It remembers the hand that should hold it.', { blade: '#f4f0ff', glow: '#c890ff', wrap: '#1a1020', tsuba: '#e8d8ff', hamon: 'straight', curve: 0.045, guard: 'small', guardR: 0.038, pommel: 'cap' }, { speed: 1.12, crit: 0.25, critMul: 2 }),
  // forged by Blacksmith Taku from the Soul Embers (story/Chapters.ts, docs/STORY.md chapter 10): the strongest blade
  W('oathbreaker', 'Oathbreaker', 'katana', 1000, 'legendary', 'The blade of all ten. Taku forged it from nine Soul Embers and the tenth, your own oath. The only sword that can cut the Shogun free.', { blade: '#fff4e8', glow: '#ffb050', wrap: '#2a0a0a', tsuba: '#e8c060', fitting: '#e8c060', guard: 'flower', hamon: 'flame', len: 1.02, width: 0.036 }, { speed: 1.08, reach: 3.0, poise: 32, crit: 0.22, trait: { id: 'bloom', every: 4 } }),
  // ---- blades in the style of the beast-folk (MOBS[*].weapon: what they hold in the right hand). They are not dropped:
  // you forge one from that people's materials and a Warden trophy (data/recipes.ts), so a new player can't farm the
  // Thornbloom Katana off level-scaled field monsters. Anyone may wield any weapon. Damage is about 70% of that region's
  // Warden blade
  W('bandit_wakizashi', 'Bandit\'s Wakizashi', 'wakizashi', 24, 'common', 'A short blade with a notched, rust-freckled edge. Taken from a tanuki who took it from someone else. Sharp where it is not broken.', { blade: '#b8b0a4', wrap: '#5a3a2a', tsuba: '#4a4038', hamon: 'none', wear: 0.8, guard: 'small' }, { crit: 0.26, durability: 26 }),
  W('kappa_wakizashi', 'Kappa Riverblade', 'wakizashi', 90, 'fine', 'Always cold and a little damp, however long it has been out of the river.', { blade: '#c8dcd4', wrap: '#2a4a3a', tsuba: '#6a7a6a', width: 0.036, len: 0.6 }, { speed: 1.3, trait: { id: 'breath', n: 1 } }),
  W('akaguma_nodachi', 'Akaguma Nodachi', 'nodachi', 145, 'fine', 'A field sword made for a bear\'s grip. In human hands it is a two-handed monster.', { blade: '#d0d4d8', wrap: '#6a1a1a', tsuba: '#3a2a1a', width: 0.052, grip: 0.52, guard: 'square', guardR: 0.066, wear: 0.25 }, { speed: 0.68, poise: 58 }),
  W('tengu_tachi', 'Tengu Tachi', 'tachi', 175, 'rare', 'Taken from a crow-winged swordsman of the steppes. The wind seems to follow the cut.', { blade: '#dde6f0', wrap: '#1a1a2a', tsuba: '#b0302a', glow: '#8fd0ff', width: 0.026, taper: 0.55, curve: 0.1 }, { speed: 1.04, stamina: 3.5, reach: 3.1 }),
  W('oni_cleaver', 'Oni Cleaver', 'greatsword', 265, 'rare', 'A slab of iron with an edge on one side. The oni used it to split boulders for fun.', { blade: '#8a8680', grip: '#2a1a1a', fitting: '#5a3a2a', glow: '#ff7a2a', slab: true, section: 'single', tip: 'clip', width: 0.16, taper: 0.94, hamon: 'none', ricasso: 0, fuller: false }, { speed: 0.55, poise: 82, stamina: 13, trait: { id: 'ignite', r: 2.2, power: 120 } }),
  W('jackal_scimitar', 'Raider\'s Scimitar', 'scimitar', 320, 'rare', 'A crescent blade with a gold guard. Jackal raiders carve a notch in the grip for every caravan.', { blade: '#e8dcc0', grip: '#3a1a4a', fitting: '#d8b040', curve: 0.14, flare: 1.0, width: 0.044 }, { crit: 0.22, speed: 1.16 }),
  W('reefblade', 'Reefblade', 'longsword', 420, 'rare', 'A straight blade crusted with living coral at the guard. It smells of the sea.', { blade: '#d8e8f0', grip: '#2a4a5a', fitting: '#e07a8a', glow: '#6affe0', taper: 0.7, width: 0.056 }, { durability: 160, trait: { id: 'breath', n: 2 } }),
  W('ruin_katana', 'Ruin-Warden Katana', 'katana', 500, 'rare', 'An old guard\'s katana the baboons pried from the ruins. The brass fittings still tick.', { blade: '#e0e4e8', wrap: '#6a4a1a', tsuba: '#b08a40', fitting: '#c89a48', hamon: 'straight' }, { durability: 110, speed: 0.98, poise: 26 }),
  W('thorn_katana', 'Thornbloom Katana', 'katana', 630, 'rare', 'Rose thorns grow along the back of the blade, and bloom when it tastes blood.', { blade: '#e8e0e8', wrap: '#2a3a2a', tsuba: '#e04a7a', glow: '#ff7ad8', hamon: 'wave' }, { crit: 0.18, trait: { id: 'bloom', every: 5 } }),

  // ---- spears
  W('bamboo_yari', 'Sharpened Bamboo', 'yari', 16, 'common', 'A length of green bamboo with the end cut on the slant and hardened in a fire. Every village has a rack of them.', { head: 'bamboo', shaft: '#a8a860', len: 1.22, grip: 0.82, headLen: 0.2, shaftR: 0.018 }, { durability: 28, material: 'wood', poise: 14, stamina: 4 }),
  W('su_yari', 'Su-yari', 'yari', 36, 'fine', 'The foot-soldier\'s straight spear: a three-edged head on a long oak shaft. It keeps horses honest.', { blade: '#c8ccd2', head: 'leaf', shaft: '#3a2818', len: 1.36, grip: 0.98, headLen: 0.26 }, { durability: 66 }),
  W('jumonji_yari', 'Crossed-Moon Yari', 'yari', 82, 'rare', 'Two crescent blades cross the shaft below the point: it pulls a rider down as readily as it runs him through.', { blade: '#d8dce2', edge: '#ffffff', head: 'cross', shaft: '#1a1a1e', len: 1.42, grip: 0.96, headLen: 0.34, fitting: '#a88a3a', tassel: '#b0302a' }, { poise: 28, reach: 4.4 }),
  W('stillwater_yari', 'Stillwater', 'yari', 170, 'rare', 'A long narrow head like a held breath, on a shaft lacquered river-blue. The thrust is over before the water moves.', { blade: '#d8e8f0', edge: '#f0ffff', head: 'long', shaft: '#1a3448', len: 1.56, grip: 1.04, headLen: 0.56, width: 0.03, fitting: '#8aa0b0' }, { speed: 1.1, reach: 4.7, crit: 0.18, trait: { id: 'breath', n: 1 } }),
  W('skypiercer', 'Skypiercer', 'yari', 345, 'rare', 'Taller than a door and very nearly as heavy, with a head that rings when the wind crosses it. Made to reach the things that fly.', { blade: '#e0e6f0', glow: '#9ad0ff', head: 'cross', shaft: '#2a2a36', len: 1.72, grip: 1.1, headLen: 0.42, width: 0.046, fitting: '#c8ccd8', tassel: '#3a5a9a' }, { reach: 5.0, speed: 0.92, poise: 30 }),
  // ---- naginata
  W('field_naginata', 'Field Naginata', 'naginata', 28, 'fine', 'A long curved blade on a farmer\'s pole. A wide arc, and room to breathe behind it.', { blade: '#c8ccd2', shaft: '#3a2a1c', wear: 0.25 }, { durability: 60 }),
  W('heron_naginata', 'Heron-Wing Naginata', 'naginata', 62, 'fine', 'Light, long-shafted and very pale, swung the way a heron stabs. Temple sisters trained with it for centuries.', { blade: '#e4e8ee', edge: '#ffffff', shaft: '#d8d0c0', len: 1.36, grip: 0.92, headLen: 0.58, width: 0.046, fitting: '#8a8a90', tassel: '#e8e0d0' }, { speed: 0.9, stamina: 6, poise: 24 }),
  W('ember_crescent', 'Ember Crescent', 'naginata', 155, 'rare', 'The blade was left in the forge a little too long, on purpose. It has not quite stopped glowing at the edge.', { blade: '#c8a890', edge: '#ffb070', glow: '#ff7a2a', shaft: '#1a0e0a', fitting: '#6a4a2a', width: 0.06, curve: 0.14 }, { trait: { id: 'ignite', r: 2.4, power: 120 } }),
  W('warden_glaive', 'Gate-Warden\'s Glaive', 'naginata', 295, 'rare', 'A broad blade for barring a castle stair. Iron bands the length of the shaft, and it does not bend for anyone.', { blade: '#b8bec6', shaft: '#14141a', len: 1.44, grip: 0.96, headLen: 0.76, width: 0.076, curve: 0.07, fitting: '#5a5a62', tip: 'clip' }, { speed: 0.72, poise: 44, durability: 110 }),
  // ---- axes (they also fell trees: chop)
  W('woodcutter_ono', 'Woodcutter\'s Ono', 'ono', 15, 'common', 'A hand axe with a hickory haft worn dark by one family\'s palms. Good for firewood, and for arguments.', { blade: '#a8a8a8', shaft: '#6a4a2a', axe: 'plain', wear: 0.3 }, { durability: 40, poise: 32 }),
  W('bearded_ono', 'Bearded Ono', 'ono', 34, 'fine', 'A long lower lip on the blade hooks a shield or a shin and pulls. Sold to shipwrights; bought by raiders.', { blade: '#b8bcc2', shaft: '#4a3020', axe: 'bearded', len: 0.68, width: 0.18 }, { crit: 0.18 }),
  W('masakari', 'Great Masakari', 'ono', 78, 'rare', 'A broad two-handed felling axe with a spike behind the head. It drops pines and the men who hide behind them.', { blade: '#a8acb2', shaft: '#2a1a12', axe: 'broad', len: 1.02, grip: 0.42, headLen: 0.26, width: 0.26, shaftR: 0.021, carry2: true }, { hands: 2, speed: 0.66, reach: 3.0, stamina: 10, poise: 62, durability: 90, carry: 'pole', hold: { second: 0.34 }, combo: ['axeR', 'axeDown', 'axeL', 'axeDown'], heavy: 'axeDown' }),
  W('ash_ono', 'Ash-Forged Ono', 'ono', 172, 'rare', 'Ash-iron from the caldera, quenched in a Wyrm\'s sap. The head is half the weight it looks and twice as mean.', { blade: '#5a5650', edge: '#ff9a50', glow: '#ff7a2a', shaft: '#1a120e', axe: 'bearded', width: 0.2, len: 0.72 }, { speed: 0.92, crit: 0.2, trait: { id: 'ignite', r: 2, power: 100 } }),
  W('widowmaker_ono', 'Twinmoon Ono', 'ono', 350, 'rare', 'A blade on each side of the haft, ground like two halves of one moon. It does not care which way you swing it.', { blade: '#d8dce2', edge: '#ffffff', shaft: '#14141a', axe: 'double', len: 0.82, grip: 0.2, width: 0.22, fitting: '#a88a3a' }, { speed: 0.88, stamina: 6, poise: 44 }),
  // ---- clubs
  W('oak_kanabo', 'Oak Kanabo', 'kanabo', 18, 'common', 'A root-end of oak, bound with rope and left to season for a year. It does not cut anything. It does not have to.', { head: 'club', blade: '#6a4a2a', shaft: '#4a3020', studs: 0, len: 0.84, width: 0.052, rope: true }, { durability: 60, poise: 66 }),
  W('studded_kanabo', 'Iron-Studded Kanabo', 'kanabo', 52, 'fine', 'Six-sided and hard as a gatepost, with iron studs in rows. Monsters that shrug off a blade stop shrugging.', { head: 'club', blade: '#3a2a1e', fitting: '#6a6a70', studs: 5, width: 0.062 }, { poise: 80 }),
  W('oni_tetsubo', 'Oni\'s Tetsubo', 'kanabo', 135, 'rare', 'Solid iron, spiked, and made for a much larger hand. Lifting it is a matter of pride; stopping it is someone else\'s problem.', { head: 'club', blade: '#3a3836', fitting: '#8a8680', studs: 8, len: 1.06, width: 0.08, metal: true, spikes: true }, { speed: 0.52, poise: 110, stamina: 14, durability: 200, material: 'metal', hitstop: 0.07 }),
  W('thunderhead', 'Thunderhead', 'kanabo', 305, 'rare', 'Storm-glass set in the head of a black club. Struck hard, it answers from the sky, and the blow arrives twice.', { head: 'club', blade: '#1a1a24', fitting: '#8ad8ff', glow: '#8ad8ff', studs: 6, width: 0.07, metal: true }, { speed: 0.62, poise: 92, material: 'metal', trait: { id: 'arc', r: 5, mul: 0.6 } }),
  // ---- daggers
  W('worn_tanto', 'Worn Tanto', 'tanto', 8, 'common', 'A kitchen knife that has had a career. Short, thin and frighteningly quick in a close place.', { blade: '#b8b4ac', wrap: '#4a3a2a', tsuba: '#3a3028', hamon: 'none', guard: 'none', wear: 0.5, wrapStyle: 'cord' }, { durability: 24, crit: 0.26 }),
  W('aikuchi', 'Aikuchi', 'tanto', 22, 'fine', 'No guard at all: the hilt meets the scabbard like a closed mouth. A courtier\'s blade, and a very polite one.', { blade: '#e0e4e8', wrap: '#141414', tsuba: '#c8a040', fitting: '#c8a040', guard: 'none', pommel: 'cap', hamon: 'wave' }, { speed: 1.7, crit: 0.32 }),
  W('moon_kaiken', 'Moon Kaiken', 'tanto', 58, 'fine', 'A pale short blade carried in the sleeve. It comes out quietly and only once.', { blade: '#eef0f8', edge: '#ffffff', wrap: '#d8d8e0', tsuba: '#8a8a9a', fitting: '#8a8a9a', guard: 'small', len: 0.3, hamon: 'straight' }, { trait: { id: 'ambush', mul: 2.5 } }),
  W('whisper_tanto', 'Whisper', 'tanto', 142, 'rare', 'So thin the light goes round it. Those who carry it stop using it on anything that is looking.', { blade: '#c8ccd8', glow: '#a890ff', wrap: '#14101e', tsuba: '#3a3048', fitting: '#6a5a8a', width: 0.02, len: 0.32, curve: 0, guard: 'small' }, { speed: 1.85, crit: 0.36, critMul: 2.4, trait: { id: 'ambush', mul: 3 } }),
  W('yoroi_doshi', 'Armour-Piercer', 'tanto', 300, 'rare', 'A thick three-edged spike with no curve at all, made to find the gap in a breastplate and keep going.', { blade: '#9a9ea4', wrap: '#2a1a14', tsuba: '#4a4a4a', fitting: '#4a4a4a', section: 'double', tip: 'spear', width: 0.03, taper: 0.5, len: 0.34, curve: 0, hamon: 'none', fuller: false, guard: 'small', thick: 0.5 }, { poise: 26, speed: 1.4, durability: 90 }),
  // ---- bows (they shoot `arrows`)
  W('hunter_yumi', 'Hunter\'s Yumi', 'yumi', 14, 'common', 'A plain short bow of laminated bamboo, for deer and for whatever eats deer. Hold attack to draw, let go to shoot.', { shaft: '#7a5a34', wrap: '#3a2414', grip: 0.92, len: 0.42 }, { durability: 60 }),
  W('han_yumi', 'Han-kyu', 'yumi', 40, 'fine', 'The half-bow of a mounted archer: quick to draw, lacquered black, a red cord at each tip.', { shaft: '#1a1412', wrap: '#6a1a14', grip: 1.0, len: 0.46 }, { bow: { speed: 50, draw: 0.55, gravity: 7 } }),
  W('war_yumi', 'Great Yumi', 'yumi', 92, 'rare', 'Taller than you are and strung by two people. Slow to draw, and it does not much care what you are wearing.', { shaft: '#3a2418', wrap: '#e8e0d0', grip: 1.26, len: 0.6, width: 0.03 }, { bow: { speed: 62, draw: 1.1, gravity: 5 }, poise: 24, crit: 0.2 }),
  W('storm_yumi', 'Stormstring', 'yumi', 215, 'rare', 'Strung with one thread of the Roc\'s tail. The arrow reaches the target about when you hear the string.', { shaft: '#14182a', wrap: '#8ad8ff', glow: '#8ad8ff', grip: 1.18, len: 0.56 }, { bow: { speed: 78, draw: 0.8, gravity: 3 }, trait: { id: 'arc', r: 6, mul: 0.5 } }),
];

/** Arrows for the yumi: the one stackable piece of a weapon (Inventory.add). */
export const ARROWS = { id: 'arrows', name: 'Arrows', type: 'ammo', rarity: 'common', desc: 'A bundle of fletched arrows, a little bent. A bow shoots them.' };

/** Merged stats per weapon id: class + the weapon's own. One object each, made once: read every swing, never allocated. */
export const WEAPON_STATS = {};
for (const it of WEAPON_LIST) {
  const c = WEAPON_CLASSES[it.cls], s = { ...c, ...it.stats, shape: { ...c.shape, ...it.look } }, S = s.shape, L = it.look;
  // (`wrap` and `grip` in a look may be a colour or, as in the class's shape, a style and a length: the colour goes apart)
  S.gripColor = [L.wrap, L.grip].find(v => typeof v === 'string' && v[0] === '#') ?? null;
  if (typeof L.wrap === 'string' && L.wrap[0] === '#') S.wrap = L.wrapStyle ?? c.shape.wrap;
  if (typeof L.grip === 'string') S.grip = c.shape.grip;
  s.unbreakable = !!(it.stats.unbreakable || it.rarity === 'legendary');
  if (it.look.wood && it.stats.material == null) s.material = 'wood';
  WEAPON_STATS[it.id] = s;
}
/** The fallback when an id is unknown. */
export const BARE = WEAPON_STATS.bokken;

const FAMILY_WORD = { spear: 'Spear', polearm: 'Polearm', axe: 'Axe', club: 'Club', dagger: 'Dagger', bow: 'Bow' };
const named = id => WEAPON_LIST.find(w => w.id === id);
// A charged dash's stamina: DASH_BASE + DASH_PER x the weapon's `stamina` at full charge, DASH_TAP of that for the shortest
// charge. A katana (4): 14 to 41; a tanto (2): 11 to 33; a greatsword (11): 23 to 69; an iron tetsubo (14): 27 to 81.
const DASH_BASE = 25, DASH_PER = 4, DASH_TAP = 1 / 3;
/**
 * Stamina a charged dash attack takes (player/Combat.js spends exactly this; the bag, shops and the forge show it).
 * @param {object} s a weapon's stats (WEAPON_STATS, player/Weapons.js classOf)
 * @param {number} lvl how far it is charged, 0 (just started) .. 1 (full)
 * @returns {number}
 */
export function dashCost(s, lvl) { return Math.round((DASH_BASE + DASH_PER * (s.stamina ?? 4)) * (DASH_TAP + (1 - DASH_TAP) * Math.min(1, Math.max(0, lvl)))); }

/** One line for shops and the forge: what kind of weapon, how many hands, and its numbers. */
export function weaponLine(id) {
  const s = WEAPON_STATS[id] ?? BARE, it = named(id);
  return `${s.hands === 2 ? 'Two-handed' : 'One-handed'} ${(FAMILY_WORD[s.family] ?? s.name).toLowerCase()} · damage ${it?.dmg ?? 0} · speed ${Math.round(s.speed * 100)}% · reach ${s.reach.toFixed(1)} m · stagger ${s.poise}${s.bow ? '' : ` · dash ${dashCost(s, 0)}-${dashCost(s, 1)} stamina`}`;
}
