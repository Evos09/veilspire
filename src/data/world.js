// The continent of Somnia — one seamless open world (~4 km square; the Outer Lands round it: data/lands.js).
import { HARBOURS } from './lands.js';
// Pure data (no three.js) so the terrain bake worker can import it.
// Coordinates: x = east, z = south, metres. Sea level y = 0.

// bake: texels per side of the baked height / colour maps (2 m cells: a 4 m trail tread needs them);
// rock: of the baked cliff-colour map (16 m cells: that colour only changes from region to region)
export const WORLD = { size: 4096, half: 2048, bake: 2048, rock: 256, coast: 1820, seed: 1337 };

// Each region blends into its neighbours (softmax on distance to `c` and any `extra` lobes across the 10 km map).
// terrain: base height, amp, freq, ridged 0..1, mode = special shaping.
// ground: soil colour in the hollows (low) and on the rises (high), rock (cliff).
// grass: colour at root/tip, density 0..1, blade height (m); gold (optional): the tip in patches of ripe grass (bake.worker.js).
// flora: [propType, instances per hectare]
export const REGIONS = [
  { id: 'plains', name: 'Goldenreach Plains', c: [0, 250], w: 1.25,
    extra: [[-3350, 1180, 1.35], [2900, -2350, 1.3], [1150, 3450, 1.2]],
    terrain: { base: 22, amp: 22, freq: 0.0014, ridged: 0 },
    ground: { low: '#4a6830', high: '#647440', cliff: '#6e6250' },
    grass: { root: '#2e4818', tip: '#7aa846', gold: '#d2b04a', density: 1.0, height: 1.25 },
    flora: [['umbrella', 0.28], ['pine', 5.5], ['autumn', 2.8], ['boulder', 0.45]],
    mobs: [['thornback_boar', 30], ['puffcap_hare', 30], ['tanuki_bandit', 16]], particles: 'pollen' },
  { id: 'marches', name: 'Sunken Marches', c: [-250, 1350], w: 1,
    extra: [[-950, 3300, 1.05]],
    terrain: { base: 2.5, amp: 7, freq: 0.004, ridged: 0, mode: 'marsh' },
    ground: { low: '#3f4a2a', high: '#56603a', cliff: '#4a4436' },
    grass: { root: '#2e3a1a', tip: '#8a9a4a', density: 0.8, height: 1.5 },
    flora: [['willow', 5], ['deadtree', 1.5], ['reeds', 25]],
    mobs: [['bog_lurker', 18], ['mire_bat', 14], ['kappa_reaver', 8]], particles: 'fireflies' },
  { id: 'amberwood', name: 'Amberwood', c: [-1350, -50], w: 1,
    extra: [[-3150, -350, 1.0], [2700, -900, 0.95]],
    terrain: { base: 40, amp: 45, freq: 0.0022, ridged: 0.15 },
    ground: { low: '#6a4a24', high: '#7a5a34', cliff: '#5a4a3c' },
    grass: { root: '#5a3a14', tip: '#d88a3a', density: 0.55, height: 0.7 },
    flora: [['autumn', 30], ['pine', 8], ['boulder', 1]],
    mobs: [['barkhide_stag', 14], ['cinder_fox', 14], ['akaguma_ronin', 10]], particles: 'leaves' },
  { id: 'glasswind', name: 'Glasswind Steppes', c: [-950, 850], w: 0.9,
    extra: [[-3650, 320, 1.0]],
    terrain: { base: 45, amp: 55, freq: 0.0018, ridged: 0.5 },
    ground: { low: '#7a8a6a', high: '#90a090', cliff: '#7a8a9a' },
    grass: { root: '#4a6040', tip: '#b8d0a0', density: 0.8, height: 0.8 },
    flora: [['crystal', 3], ['boulder', 1.5], ['pine', 2]],
    mobs: [['prism_hawk', 10], ['shardback_lizard', 16], ['gale_tengu', 10]], particles: 'glints' },
  { id: 'caldera', name: 'Emberdeep Caldera', c: [1150, -950], w: 1,
    extra: [[3350, -3250, 1.05]],
    terrain: { base: 70, amp: 90, freq: 0.0019, ridged: 0.7, mode: 'volcano', peak: [1300, -1100] },
    ground: { low: '#2e2624', high: '#3a302c', cliff: '#1e1816' },
    grass: { root: '#2a2018', tip: '#5a4a30', density: 0.12, height: 0.5 },
    flora: [['deadtree', 2], ['obsidian', 4], ['boulder', 2.5]],
    mobs: [['magma_salamander', 16], ['ash_oni', 10], ['cinder_drake', 10]], particles: 'embers' },
  { id: 'frost', name: 'Frostveil Peaks', c: [0, -1350], w: 1.1,
    extra: [[-3300, -3250, 1.35], [3350, 2900, 1.3], [3650, -1550, 1.0]],
    terrain: { base: 140, amp: 360, freq: 0.0011, ridged: 0.85 },
    ground: { low: '#6f6a62', high: '#8e8a84', cliff: '#4f4a45' }, // granite; snow is added above the snow line (bake)
    grass: { root: '#4a5a4a', tip: '#a8b8a0', density: 0.3, height: 0.5 },
    flora: [['snowpine', 30], ['boulder', 1]],
    mobs: [['frostfang_wolf', 16], ['rime_ape', 10], ['tundra_behemoth', 6]], particles: 'snow' },
  { id: 'dunes', name: 'Mirage Dunes', c: [1400, 250], w: 1,
    extra: [[-3150, 3200, 1.35], [1850, -3400, 1.25], [3800, 350, 1.1]],
    terrain: { base: 18, amp: 14, freq: 0.002, ridged: 0, mode: 'dunes' },
    ground: { low: '#d8a868', high: '#e8c088', cliff: '#b07a4a' },
    grass: { root: '#8a7040', tip: '#c8b070', density: 0.05, height: 0.5 },
    flora: [['cactus', 1.5], ['palm', 0.3], ['boulder', 0.6]],
    mobs: [['jackal_raider', 14], ['sand_serpent', 8], ['glasshorn_oryx', 14]], particles: 'dust' },
  { id: 'coast', name: 'Lantern Coast', c: [1050, 1150], w: 0.9,
    extra: [[2450, 2400, 1.0], [1000, 2350, 0.95]],
    terrain: { base: 6, amp: 26, freq: 0.0035, ridged: 0.1 },
    ground: { low: '#d8c890', high: '#5a8a3a', cliff: '#6a6050' },
    grass: { root: '#2a5a20', tip: '#8ac860', density: 0.7, height: 0.8 },
    flora: [['palm', 10], ['coral', 4], ['boulder', 1]],
    mobs: [['shellback_otter', 18], ['lantern_ray', 14], ['reef_sharkkin', 6]], particles: 'glowmotes' },
  { id: 'ruins', name: 'Clockwork Ruins', c: [-1050, -1050], w: 0.9,
    extra: [[-1250, -3250, 0.95]],
    terrain: { base: 55, amp: 40, freq: 0.002, ridged: 0.3, mode: 'terrace' },
    ground: { low: '#6a6a50', high: '#8a8470', cliff: '#5a5048' },
    grass: { root: '#3a4a24', tip: '#9aa060', density: 0.6, height: 0.7 },
    flora: [['gear', 1.5], ['pillar', 3], ['pine', 10], ['boulder', 1]],
    mobs: [['brassmane_baboon', 10], ['rust_hound', 14], ['spark_lemur', 10]], particles: 'sparks' },
  { id: 'duskbloom', name: 'Duskbloom Vale', c: [-300, -520], w: 0.6,
    terrain: { base: 28, amp: 18, freq: 0.0025, ridged: 0 },
    ground: { low: '#3a3a5a', high: '#4a4a6a', cliff: '#3a3048' },
    grass: { root: '#2a2a4a', tip: '#c890e8', density: 0.9, height: 0.9 },
    flora: [['glowtree', 12], ['pillar', 1]],
    mobs: [['nightbloom_panther', 10], ['dusk_owl', 10], ['thorn_knight', 8]], particles: 'glowmotes' },
  { id: 'emerald', name: 'Verdant Highlands', c: [-880, -340], w: 0.85,
    extra: [[-3550, -1250, 1.35], [3450, 1380, 1.3], [-1550, 3550, 1.25], [220, -3550, 1.15]],
    terrain: { base: 85, amp: 185, freq: 0.0015, ridged: 0.72 }, // lush green mountains staying below the 330 m snow line
    ground: { low: '#2f5e28', high: '#4a7d36', cliff: '#525c4b' },
    grass: { root: '#1f4418', tip: '#64ae3e', density: 0.94, height: 1.05 },
    flora: [['pine', 30], ['autumn', 12], ['willow', 4], ['boulder', 1.4]],
    mobs: [['barkhide_stag', 16], ['prism_hawk', 10], ['akaguma_ronin', 10]], particles: 'pollen' },
];

// Towns & Villages: safe zones (no mobs), varied sizes, walled capitals vs open villages, biome architecture.
export const TOWNS = [
  { id: 'emberhearth', name: 'Emberhearth', p: [80, 420], r: 95, region: 'plains', roof: '#b0482c', walled: true, arch: 'plains', start: true },
  { id: 'reedwick', name: 'Reedwick', p: [-420, 1150], r: 62, region: 'marches', roof: '#5a4a2a', walled: false, arch: 'marsh' },
  { id: 'tidewatch', name: 'Tidewatch', p: [1150, 1000], r: 82, region: 'coast', roof: '#2a8a9a', walled: true, arch: 'coastal' },
  { id: 'rimeholt', name: 'Rimeholt', p: [120, -820], r: 78, region: 'frost', roof: '#4a5a7a', walled: true, arch: 'snow' },
  { id: 'sahl', name: 'Oasis of Sahl', p: [1250, 420], r: 66, region: 'dunes', roof: '#d8b888', walled: false, arch: 'desert' },
  { id: 'momijidani', name: 'Momijidani', p: [-1250, -180], r: 58, region: 'amberwood', roof: '#8a3a1e', walled: false, arch: 'forest' },
  { id: 'kazehara', name: 'Kazehara', p: [-850, 760], r: 54, region: 'glasswind', roof: '#6a7a8a', walled: false, arch: 'mountain' },
  { id: 'hinomura', name: 'Hinomura', p: [1250, -820], r: 58, region: 'caldera', roof: '#3a2a2a', walled: false, arch: 'volcanic' },
  { id: 'furuhashi', name: 'Furuhashi', p: [-900, -950], r: 60, region: 'ruins', roof: '#5a4a3a', walled: false, arch: 'mountain' },
  { id: 'yugure', name: 'Yūgure', p: [-150, -420], r: 52, region: 'duskbloom', roof: '#6a3a5a', walled: false, arch: 'forest' },
  // Outer Lands settlements scattered across the full 10 km world (open villages with biome architecture)
  { id: 'midorimine', name: 'Midorimine', p: [-3520, -1180], r: 64, region: 'emerald', roof: '#3f6e3a', walled: false, arch: 'mountain' },
  { id: 'yukigakure', name: 'Yukigakure', p: [-3250, -3150], r: 68, region: 'frost', roof: '#465872', walled: false, arch: 'snow' },
  { id: 'qadim', name: 'Qadim Oasis', p: [-3080, 3120], r: 62, region: 'dunes', roof: '#d8b47c', walled: false, arch: 'desert' },
  { id: 'kazeoka', name: 'Kazeoka', p: [-3350, 1180], r: 72, region: 'plains', roof: '#8e5a34', walled: false, arch: 'plains' },
  { id: 'shimokita', name: 'Shimokita', p: [3320, 2850], r: 56, region: 'frost', roof: '#4a5a7a', walled: false, arch: 'snow' },
  { id: 'wakaba', name: 'Wakaba Ridge', p: [3420, 1320], r: 60, region: 'emerald', roof: '#3c6838', walled: false, arch: 'mountain' },
  { id: 'sunahara', name: 'Sunahara', p: [1880, -3380], r: 54, region: 'dunes', roof: '#d6b07a', walled: false, arch: 'desert' },
  { id: 'haruno', name: 'Haruno Vale', p: [2880, -2350], r: 66, region: 'plains', roof: '#9e4c30', walled: false, arch: 'plains' },
];

// Boss sites ("Warden Anchors"): never shown on maps. The Roc, the Pyrelord, the Colossus and the Scarabex stand where
// their chapters send you (data/chapters.ts: Kazehara's signal fire, the forge road out of Hinomura, the Frostveil
// summit, the camp on Sahl's road); in the Outer Lands their stories pointed across the strait.
export const BOSS_SITES = [
  { warden: 'grovekeeper_aurox', p: [-540, 120], region: 'plains' },
  { warden: 'drowned_matriarch', p: [60, 1560], region: 'marches' },
  { warden: 'elder_thornwyrm', p: [-1550, 250], region: 'amberwood' },
  { warden: 'stormglass_roc', p: [-1150, 1050], region: 'glasswind' },
  { warden: 'pyrelord_vulkara', p: [1050, -1250], region: 'caldera' },
  { warden: 'hoarfrost_colossus', p: [-250, -1500], region: 'frost' },
  { warden: 'sultan_scarabex', p: [1650, 0], region: 'dunes' },
  { warden: 'leviathan_moray', p: [1450, 1350], region: 'coast' },
  { warden: 'unwound_automaton', p: [-1250, -1250], region: 'ruins' },
  { warden: 'faceless_gardener', p: [-420, -640], region: 'duskbloom' },
].map(s => ({ ...s, r: 55 }));

export const SPAWN = TOWNS.find(t => t.start);

// Stable hamlets: a few houses round a stable and a paddock of horses, no walls (world/Places.js hamlet()).
// Scattered outside major towns, along inner roads, and across the Outer Lands.
export const HAMLET_R = 22;
export const HAMLETS = [
  ...TOWNS.slice(0, 10).map(t => ({ id: `stable_${t.id}`, name: `${t.name} stables`, p: [t.p[0] + Math.cos(0.2) * (t.r + 48), t.p[1] + Math.sin(0.2) * (t.r + 48)] })),
  ...[
    [-160, 820], [650, 700], [700, -250], [-700, 300], [-560, -1100], [900, 1500], [300, -1150], [-1500, 650],
    // Outer Lands horse stables
    [-3150, 1050], [-3380, -1350], [-2900, 2950], [2720, -2200], [3260, 1180], [1740, -3220], [3180, 2700], [-3100, -3000],
  ].map((p, i) => ({ id: `stable_road${i}`, name: i >= 8 ? 'Frontier stables' : 'Roadside stables', p })),
];

// Wild horse herds [x, z, horses]: open grassland and verdant valleys across the whole map
export const WILD_HERDS = [
  [260, 120, 4], [-160, 560, 3], [480, 520, 3], [-700, 950, 4], [-520, 700, 3], [1480, 560, 3], [-1100, 160, 3], [700, 1250, 3],
  [-3200, 1450, 4], [2650, -2550, 4], [1250, 3250, 3], [-3350, -900, 3], [3250, 1650, 3], [-1400, 3400, 3],
];

// Roads and trails [from, to, kind, ...via]: connect towns, hamlets, and scenic passes (bosses stay off main roads so players discover them).
export const ROUTES = [
  // roads between neighbouring towns
  ['emberhearth', 'yugure', 'road'], ['yugure', 'rimeholt', 'road'],
  ['emberhearth', 'reedwick', 'road', 'stable_road0'], ['emberhearth', 'tidewatch', 'road', 'stable_road1'],
  ['emberhearth', 'sahl', 'road'], ['emberhearth', 'hinomura', 'road', 'stable_road2'],
  ['emberhearth', 'momijidani', 'road', 'stable_road3'], ['stable_road3', 'kazehara', 'road'],
  ['kazehara', 'reedwick', 'road'], ['sahl', 'tidewatch', 'road'],
  ['rimeholt', 'furuhashi', 'road', 'stable_road4'], ['furuhashi', 'momijidani', 'road'],
  // mountain & wilderness trails (scenic routes, not boss waypoints)
  ['rimeholt', '@summit', 'trail', 'stable_road6'],
  ['rimeholt', 'hinomura', 'trail'],
  ['momijidani', 'stable_road7', 'trail'],
  // the two trails the story walks: the forge road out of Hinomura (chapter 5, Ren holds it) and the path from Yugure up
  // to the gate in the Duskbloom Vale (chapter 11)
  ['hinomura', 'pyrelord_vulkara', 'trail'], ['yugure', 'faceless_gardener', 'trail'],
];

// Gaps cut through a ridge where a trail must cross it and the ridge has no col low enough of its own: the bake holds the
// ground under a floor running along `pts` ([x, z, floor height]) and walls rising either side of it, `floor` m out from
// the line, then (d - floor)^2 / `wall` m higher. The Frostveil spine is a blade some 200 m high and 60 m thick from
// Rimeholt's valley north to the sea; the Colossus' trail crosses it here (the routes find the gap by themselves).
export const PASSES = [
  { id: 'frostveil_gap', pts: [[-40, -1188, 266], [-110, -1270, 280], [-165, -1335, 292]], floor: 18, wall: 14 },
];

// Flattened pads for the bake: towns + arenas + hamlets.
export const PADS = [...TOWNS.map(t => ({ p: t.p, r: t.r })), ...BOSS_SITES.map(b => ({ p: b.p, r: b.r })),
  ...HAMLETS.map(h => ({ p: h.p, r: HAMLET_R })), ...HARBOURS.map(h => ({ p: h.pad, r: h.r }))]; // (the Outer Lands' harbours' yards: data/lands.js)
