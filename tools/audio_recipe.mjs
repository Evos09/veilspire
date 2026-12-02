// What tools/build_audio.mjs makes: group (one .webm sprite each) -> bank -> its takes, cut from the downloads named in
// assets_src/LICENSES_AUDIO.md. A take: { src, at / len (s) or hit (the Nth hit found in the recording), rate (pitch
// and speed, 0.8 = deeper and slower), hp / lp (Hz), rev, max (s), mix: [layers with a delay d] }. `level`: the
// loudness every take of the bank is brought to (dB RMS of its loud part); the game sets each bank's final gain.
// Author: Claude.

/** The Nth hits of a recording of several (footsteps, hooves, punches...). */
const hits = (src, idx, o = {}) => idx.map(hit => ({ src, hit, len: 0.4, ...o }));
/** Whole files (each a single sound). */
const each = (srcs, o = {}) => srcs.map(src => ({ src, ...o }));
const n5 = (base, from = 0, to = 4) => Array.from({ length: to - from + 1 }, (_, i) => `${base}_${String(from + i).padStart(3, '0')}`);

export const RECIPE = {
  // ---------------------------------------------------------------- the blade: swings, hits, parries, draws, the bow
  combat: {
    swing_blade: { level: -20, takes: [ // a sword through the air (light cuts, by weapon weight in the game)
      ...hits('bsb:0572', [0, 1, 2, 3, 6, 7, 8], { len: 0.62 }), { src: 'bsb:0128' }, { src: 'mx:2792', max: 0.7 }, { src: 'mx:1506', at: 0.3, max: 0.8 }] },
    swing_heavy: { level: -19, takes: [ // a long blade, a heavy cut: deeper, longer
      ...hits('bsb:0573', [2, 4, 7, 8], { len: 0.9, rate: 0.86 }), ...each(['bsb:1795', 'bsb:1796', 'bsb:1800', 'bsb:1801'], { max: 0.9 })] },
    swing_blunt: { level: -19, takes: [ // a club or an axe: a broad shove of air
      ...each(['bsb:1797', 'bsb:1798', 'bsb:1799', 'bsb:1802'], { rate: 0.82, max: 0.75 }), { src: 'mx:2057', rate: 0.8, max: 0.7 }, { src: 'mx:2048', rate: 0.85, max: 0.6 }] },
    swing_thrust: { level: -20, takes: [ // a spear or a polearm: a short rush of air
      { src: 'mx:2161', max: 0.5 }, { src: 'mx:1461', max: 0.5 }, { src: 'mx:1487', rate: 0.8 }, { src: 'bsb:0128', rate: 0.9, max: 0.38 }, { src: 'mx:1478', rate: 0.9 }] },
    swing_dagger: { level: -21, takes: [{ src: 'mx:1487' }, { src: 'mx:1485', rate: 1.08, max: 0.35 }, { src: 'bsb:0572', hit: 5, len: 0.4, rate: 1.3 }, { src: 'bsb:0128', rate: 1.25 }] },
    bow_draw: { level: -24, takes: [{ src: 'bsb:0554', at: 0.84, len: 0.5 }, { src: 'bsb:0554', at: 5.5, len: 0.55 }, { src: 'bsb:0554', at: 8.42, len: 0.5 }, { src: 'kr:creak1' }, { src: 'kr:creak3' }] },
    bow_release: { level: -18, takes: [{ src: 'bsb:0549', at: 0.1, len: 0.5 }, { src: 'bsb:0549', at: 0.64, len: 0.34 }, { src: 'mx:2771', max: 0.6 }] },
    arrow_fly: { level: -24, takes: [{ src: 'mx:2767', max: 0.6 }, { src: 'mx:1491', at: 0.12, max: 0.6 }] },
    arrow_flesh: { level: -18, takes: [{ src: 'mx:2769', max: 0.45 }, { src: 'mx:2770', max: 0.45 }, { src: 'kr:knifeSlice', max: 0.4 }] },
    arrow_stick: { level: -19, takes: hits('bsb:0548', [0, 1, 2, 3, 4, 5], { len: 0.5 }) }, // into a straw target: a tree, the ground, a wall
    draw_blade: { level: -21, takes: [{ src: 'kr:drawKnife3' }, { src: 'kr:drawKnife1' }, { src: 'bsb:0129', max: 0.8 }, { src: 'mx:2766', max: 0.9 }, { src: 'mx:2799', max: 0.7 }] },
    sheathe_blade: { level: -21, takes: [ // a draw played backwards into a click of the guard on the scabbard mouth
      { src: 'kr:drawKnife3', rev: true, mix: [{ src: 'kr:metalClick', d: 0.3, gain: 0.5 }] },
      { src: 'bsb:0129', rev: true, max: 0.7, mix: [{ src: 'kr:metalLatch', d: 0.6, gain: 0.35 }] },
      { src: 'kr:drawKnife1', rev: true, mix: [{ src: 'kr:metalClick', d: 0.3, gain: 0.5 }] }] },
    draw_soft: { level: -24, takes: each(['kr:cloth1', 'kr:clothBelt', 'kr:beltHandle1']) }, // a wooden sword or a club out of the belt
    guard: { level: -24, takes: [{ src: 'kr:cloth3', mix: [{ src: 'kr:metalClick', d: 0.02, gain: 0.3 }] }, { src: 'kr:cloth4', mix: [{ src: 'kr:metalClick', d: 0.02, gain: 0.3 }] }] },
    hit_flesh: { level: -16, takes: [ // a blade into a body
      { src: 'mx:2788', max: 0.55 }, { src: 'mx:2796', len: 0.38 }, { src: 'mx:2168', len: 0.6 }, { src: 'mx:2791', len: 0.32 }, { src: 'bsb:0127' }, { src: 'kr:knifeSlice' }, { src: 'kr:knifeSlice2' }, ...hits('mx:2199', [0, 3], { len: 0.32 })] },
    hit_crit: { level: -15, takes: [ // laid under a critical hit: bone and a heavy blow
      { src: 'bsb:0444', hit: 1, len: 0.45, rate: 0.75, mix: [{ src: 'bsb:1408', gain: 0.5 }] },
      { src: 'bsb:0444', hit: 3, len: 0.45, rate: 0.75, mix: [{ src: 'bsb:2593', hit: 1, len: 0.3, gain: 0.6 }] },
      { src: 'mx:2144', rate: 0.8, max: 0.5, mix: [{ src: 'bsb:1409', gain: 0.5 }] }] },
    hit_metal: { level: -16, takes: each(['mx:2765', 'mx:2761', 'mx:2775', 'mx:2776', 'mx:2790', 'mx:2794'], { max: 0.8 }).concat([{ src: 'mx:2797', max: 0.5 }]) },
    parry: { level: -14, takes: each(['mx:2789', 'mx:2160', 'mx:2764', 'mx:2762', 'mx:2763'], { max: 1.0, tail: -50 }) }, // steel on steel, ringing
    block: { level: -16, takes: [{ src: 'mx:2795', rate: 0.9, max: 0.6 }, ...each(n5('ki:impactPlate_heavy', 0, 2))] },
    hit_wood: { level: -16, takes: [...each(n5('ki:impactWood_heavy', 0, 3)), { src: 'kr:chop' }, ...hits('mx:2169', [1, 2], { len: 0.4 })] },
    hit_blunt: { level: -15, takes: [...hits('bsb:0444', [0, 1, 2, 5, 6], { len: 0.4 }), ...each(['bsb:2459', 'bsb:2463', 'mx:2143'], { max: 0.45 })] },
    thump: { level: -15, takes: each(n5('ki:impactSoft_heavy')) }, // a heavy body: a slam, a big fall, a club's weight
    hit_stone: { level: -16, takes: each(n5('ki:impactMining')) },
    slam: { level: -14, takes: [ // a monster's slam on the ground, a plunge landing
      { src: 'mx:1272', at: 0.55, max: 0.9, mix: [{ src: 'ki:impactSoft_heavy_000', rate: 0.6, gain: 1.2 }] },
      { src: 'bsb:1022', at: 1.65, len: 0.9, mix: [{ src: 'ki:impactSoft_heavy_002', rate: 0.6, gain: 1.2 }] },
      { src: 'mx:1273', max: 1.0, mix: [{ src: 'ki:impactSoft_heavy_004', rate: 0.55, gain: 1.4 }] }] },
    shatter: { level: -15, takes: [{ src: 'ki:impactGlass_heavy_000', mix: [{ src: 'ki:impactMetal_heavy_000', gain: 0.8 }] }, { src: 'ki:impactGlass_heavy_002', mix: [{ src: 'ki:impactMetal_heavy_003', gain: 0.8 }] }] },
    ping: { level: -20, takes: [{ src: 'ki:impactMetal_light_004', rate: 1.4 }, { src: 'ki:impactMetal_light_001', rate: 1.4 }] }, // a crack in the blade
    roll: { level: -20, takes: [ // a dodge roll: clothes and a shoulder on the ground
      { src: 'kr:cloth1', mix: [{ src: 'ki:impactSoft_medium_000', d: 0.14, gain: 0.5 }] },
      { src: 'kr:cloth2', mix: [{ src: 'ki:impactSoft_medium_002', d: 0.12, gain: 0.5 }] },
      { src: 'kr:cloth4', mix: [{ src: 'ki:impactSoft_medium_004', d: 0.14, gain: 0.5 }] }] },
    leap: { level: -21, takes: [{ src: 'mx:1461', rate: 0.85, max: 0.6, mix: [{ src: 'kr:cloth2', gain: 0.6 }] }, { src: 'bsb:1796', rate: 1.15, max: 0.6, mix: [{ src: 'kr:cloth3', gain: 0.8 }] }] }, // a sidestep or backflip
  },

  // ---------------------------------------------------------------- feet: a single step on each ground, landings, water, falls
  foley: {
    foot_grass: { level: -22, takes: [...each(n5('ki:footstep_grass'), { max: 0.4 }), ...hits('bsb:0854', [3, 6], { len: 0.38 }), { src: 'mx:1921', hit: 6, len: 0.34 }] },
    foot_dirt: { level: -22, takes: [...each(['kr:footstep00', 'kr:footstep02', 'kr:footstep04', 'kr:footstep06', 'kr:footstep08']), ...hits('bsb:0085', [0, 6], { len: 0.3 }), { src: 'mx:1274', hit: 9, len: 0.32 }] },
    foot_stone: { level: -22, takes: [...each(n5('ki:footstep_concrete')), ...hits('bsb:0606', [8, 12], { len: 0.3 })] },
    foot_wood: { level: -22, takes: [...each(n5('ki:footstep_wood')), ...hits('bsb:0165', [1, 5], { len: 0.4 }), { src: 'bsb:1845', hit: 7, len: 0.4 }] },
    foot_snow: { level: -22, takes: [...each(n5('ki:footstep_snow')), ...hits('mx:539', [2, 5, 10], { len: 0.3 })] },
    foot_sand: { level: -23, takes: [ // (no sand among the downloads: dusty wasteland steps, and snow steps made finer and softer)
      ...hits('mx:540', [10, 11, 25], { len: 0.32 }), ...each(['ki:footstep_snow_001', 'ki:footstep_snow_003', 'ki:footstep_snow_004'], { rate: 1.25, hp: 400, lp: 5200 })] },
    foot_water: { level: -21, takes: [...hits('bsb:0690', [1, 2, 4, 7, 12], { len: 0.45 }), ...hits('mx:536', [0, 3], { len: 0.4 })] },
    land_grass: { level: -19, takes: [{ src: 'bsb:1839', hit: 0, len: 0.45 }, { src: 'bsb:1840', hit: 0, len: 0.45 }] },
    land_dirt: { level: -19, takes: [{ src: 'bsb:1837', hit: 0, len: 0.45 }, { src: 'bsb:1838', hit: 0, len: 0.45 }, { src: 'mx:756', max: 0.4 }] },
    land_stone: { level: -19, takes: [{ src: 'bsb:1835', hit: 0, len: 0.4 }, { src: 'bsb:1836', hit: 0, len: 0.4 }] },
    land_wood: { level: -19, takes: [{ src: 'bsb:1841', hit: 0, len: 0.45 }, { src: 'bsb:1842', hit: 0, len: 0.45 }] },
    land_snow: { level: -20, takes: [{ src: 'ki:footstep_snow_001', mix: [{ src: 'ki:footstep_snow_003', d: 0.03, gain: 0.8 }, { src: 'ki:impactSoft_medium_001', gain: 0.4 }] }, { src: 'ki:footstep_snow_002', mix: [{ src: 'ki:footstep_snow_004', d: 0.025, gain: 0.8 }, { src: 'ki:impactSoft_medium_003', gain: 0.4 }] }] },
    splash: { level: -19, takes: [...each(['bsb:1529', 'bsb:1530', 'bsb:1531', 'bsb:1534'], { max: 0.6 }), { src: 'mx:1311', at: 0.3, max: 0.6 }] },
    splash_big: { level: -17, takes: [{ src: 'mx:1180', max: 1.4 }] },
    bodyfall: { level: -17, takes: [{ src: 'bsb:2452', len: 0.75 }, { src: 'bsb:2453', len: 0.8 }, { src: 'bsb:2454', len: 0.8 }, { src: 'bsb:2455', len: 0.8 }] }, // on a floor
    bodyfall_soft: { level: -17, takes: [{ src: 'mx:753' }, { src: 'mx:390' }, { src: 'mx:751', max: 0.7 }, { src: 'mx:756', max: 0.7 }, { src: 'mx:385', max: 0.7 }] }, // on the ground outdoors
  },

  // ---------------------------------------------------------------- the horse
  horse: {
    hoof_soft_walk: { level: -21, takes: [...hits('mx:78', [3, 7, 9, 15, 16, 28], { len: 0.26 }), ...hits('bsb:1854', [3, 18], { len: 0.3 })] },
    hoof_soft_run: { level: -19, takes: [...hits('mx:77', [2, 6, 10, 20, 28], { len: 0.17 }), ...hits('bsb:0610', [2, 4, 8], { len: 0.3 }), ...hits('bsb:1850', [4, 15], { len: 0.22 })] },
    hoof_hard_walk: { level: -21, takes: [...hits('mx:84', [3, 6, 10, 15, 23], { len: 0.26 }), ...hits('bsb:0496', [2, 5, 9], { len: 0.33 })] },
    hoof_hard_run: { level: -19, takes: [...hits('mx:82', [1, 2, 4, 7, 9], { len: 0.33 }), ...hits('mx:81', [3, 9], { len: 0.33 }), ...hits('mx:83', [2, 11, 13], { len: 0.12 })] },
    horse_snort: { level: -19, takes: each(['bsb:0286', 'bsb:0285', 'bsb:0287', 'bsb:1543', 'mx:80', 'mx:75'], { max: 1.0 }) },
    horse_whinny: { level: -17, takes: [...each(['bsb:0284', 'bsb:1541', 'bsb:1542'], { max: 1.5 }), { src: 'mx:76', at: 1.2, max: 1.2 }, { src: 'mx:1762', max: 1.6 }] },
    horse_nicker: { level: -20, takes: each(['bsb:1212', 'bsb:1214', 'bsb:1216'], { max: 1.0 }) },
    saddle: { level: -22, takes: [{ src: 'kr:creak1' }, { src: 'kr:creak2' }, { src: 'kr:handleSmallLeather', mix: [{ src: 'kr:creak3', d: 0.1, gain: 0.7 }] }, { src: 'kr:beltHandle2', mix: [{ src: 'kr:creak3', d: 0.05, gain: 0.7 }] }] },
  },

  // ---------------------------------------------------------------- creatures: a voice for each kind (world/Mobs.js VOICE), hurt and dying
  creatures: {
    boar_hurt: { level: -17, takes: [{ src: 'mx:320', len: 0.45 }, { src: 'mx:315' }, { src: 'bsb:1658', hit: 0, len: 0.35 }, { src: 'bsb:1659', hit: 5, len: 0.4 }] },
    boar_death: { level: -17, takes: [{ src: 'mx:3', at: 1.68, len: 1.1 }, { src: 'bsb:1658', at: 2.58, len: 0.85 }] },
    critter_hurt: { level: -18, takes: hits('bsb:0459', [0, 3, 9], { len: 0.35, rate: 0.72 }) },
    critter_death: { level: -18, takes: hits('bsb:0459', [10, 4], { len: 0.75, rate: 0.66 }) },
    deer_hurt: { level: -18, takes: [{ src: 'mx:1760', rate: 0.86, max: 0.6 }, { src: 'mx:1763', rate: 0.86, at: 0.25, max: 0.6 }, { src: 'bsb:0280', rate: 0.8, max: 0.6 }] },
    deer_death: { level: -18, takes: [{ src: 'bsb:3617', at: 1.0, len: 1.1 }, { src: 'bsb:3618', at: 2.0, len: 1.1 }, { src: 'bsb:1381', rate: 0.8, max: 1.2 }] },
    bovine_hurt: { level: -17, takes: [{ src: 'mx:1748', at: 0.7, rate: 0.75, max: 0.7 }, { src: 'mx:1747', at: 0.45, rate: 0.75, max: 0.8 }, { src: 'mx:1752', rate: 0.8, max: 0.8 }] },
    bovine_death: { level: -17, takes: [{ src: 'mx:1744', at: 0.9, rate: 0.7, max: 1.7 }, { src: 'mx:1747', at: 1.35, rate: 0.68, max: 1.2 }] },
    canine_hurt: { level: -17, takes: [{ src: 'mx:468', hit: 0, len: 0.5 }, { src: 'mx:3015', len: 0.35, rate: 1.1 }, { src: 'bsb:0682', hit: 0, len: 0.4, rate: 0.8 }, { src: 'mx:54', hit: 0, len: 0.4, rate: 0.9 }] },
    canine_death: { level: -18, takes: [{ src: 'mx:466', at: 1.95, len: 1.1 }, { src: 'mx:468', len: 1.4 }] },
    canine_call: { level: -18, takes: [{ src: 'mx:53', at: 1.1, len: 1.0 }, { src: 'mx:59', at: 0.9, len: 1.0 }, { src: 'mx:3014', at: 0.3, len: 1.0 }] }, // a growl as it closes in
    feline_hurt: { level: -17, takes: each(['bsb:1881', 'bsb:1882', 'bsb:1883'], { rate: 0.7, max: 0.6 }) },
    feline_death: { level: -17, takes: [{ src: 'mx:5', at: 0.75, len: 1.4 }, { src: 'mx:90', at: 1.2, len: 1.4 }] },
    feline_call: { level: -17, takes: [{ src: 'mx:95', at: 1.1, len: 1.2 }, { src: 'mx:6', max: 1.2 }] },
    raptor_hurt: { level: -18, takes: [{ src: 'bsb:3461' }, { src: 'bsb:3463', hit: 1, len: 0.55 }, { src: 'mx:62', len: 0.6 }, { src: 'mx:1277', max: 0.6 }] },
    raptor_death: { level: -18, takes: [{ src: 'mx:70', max: 1.2 }, { src: 'mx:1277', rate: 0.9, max: 1.3 }] },
    bat_hurt: { level: -19, takes: hits('bsb:0458', [0, 1, 4], { len: 0.4, rate: 0.75 }) },
    bat_death: { level: -19, takes: [{ src: 'bsb:0458', at: 5.4, len: 0.9, rate: 0.7 }, { src: 'bsb:0458', at: 6.55, len: 0.9, rate: 0.66 }] },
    reptile_hurt: { level: -18, takes: [{ src: 'mx:1964', max: 0.5 }, { src: 'mx:2208', rate: 1.15, max: 0.5 }, { src: 'mx:1957', at: 0.25, len: 0.5 }] },
    reptile_death: { level: -18, takes: [{ src: 'mx:2207', rate: 1.05, max: 1.0 }, { src: 'mx:1960', at: 4.4, len: 1.6 }] },
    fighter_hurt: { level: -18, takes: each(['mx:2197', 'mx:2173', 'mx:2172', 'mx:2171'], { max: 0.55 }) },
    fighter_death: { level: -18, takes: [{ src: 'mx:2768', max: 1.0 }, { src: 'mx:2175', max: 1.1 }, { src: 'mx:3168' }] },
    brute_hurt: { level: -17, takes: [{ src: 'mx:1977', at: 0.3, len: 0.6 }, ...hits('bsb:0486', [1, 4], { len: 0.5, rate: 0.9 })] },
    brute_death: { level: -17, takes: [{ src: 'mx:1977', at: 0.3, len: 1.6, rate: 0.9 }, { src: 'mx:2781', rate: 0.85, max: 1.3 }] },
    ape_hurt: { level: -18, takes: [{ src: 'mx:105', rate: 0.75, max: 0.5 }, { src: 'mx:104', at: 0.38, rate: 0.7, max: 0.5 }, { src: 'mx:99', at: 1.65, rate: 0.8, max: 0.5 }] },
    ape_death: { level: -18, takes: [{ src: 'mx:99', at: 1.6, rate: 0.6, max: 1.2 }, { src: 'mx:105', rate: 0.55, max: 1.1 }] },
    beast_hurt: { level: -16, takes: [{ src: 'mx:2781', max: 0.7 }, { src: 'mx:1966', at: 0.3, max: 0.8 }, { src: 'mx:2208', rate: 0.75, max: 0.7 }, { src: 'mx:13', rate: 0.9, max: 0.8 }] },
    beast_death: { level: -15, takes: [{ src: 'mx:14', max: 2.0 }, { src: 'mx:1976', at: 1.0, len: 1.8 }, { src: 'mx:1972', max: 2.0 }] },
    beast_call: { level: -16, takes: [{ src: 'mx:12', max: 1.6 }, { src: 'mx:309', at: 0.2, max: 1.6 }, { src: 'mx:1963', max: 1.4 }] }, // a Warden's roar
    golem_hurt: { level: -16, takes: [{ src: 'mx:1966', rate: 0.6, at: 0.3, max: 0.9, mix: [{ src: 'ki:impactMining_001', gain: 0.8 }] }, { src: 'mx:2208', rate: 0.55, max: 0.9, mix: [{ src: 'ki:impactMining_003', gain: 0.8 }] }] },
    golem_death: { level: -15, takes: [{ src: 'bsb:1022', at: 1.65, len: 1.8, max: 2.0, mix: [{ src: 'mx:1272', gain: 0.8 }, { src: 'mx:12', rate: 0.6, gain: 0.4 }] }] },
  },

  // ---------------------------------------------------------------- the wayfarer's own voice, kept sparing
  voice: {
    player_effort: { level: -21, takes: [{ src: 'mx:2170', max: 0.5 }, { src: 'mx:2174' }, { src: 'mx:2054', max: 0.55 }] },
    player_hurt: { level: -19, takes: [{ src: 'bsb:2361' }, { src: 'mx:2055', at: 0.12, max: 0.55 }, { src: 'mx:2200', rate: 0.94, max: 0.6 }] },
    player_death: { level: -18, takes: [{ src: 'mx:2200', rate: 0.88, max: 1.0 }] },
  },
};
