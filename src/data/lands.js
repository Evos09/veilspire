// The wider world: the continent of Somnia (data/world.js, ~4 km) stays exactly where it is, and the world grows to
// 10 km square round it. A strait half a kilometre wide rings the old coast; beyond it lie the Outer Lands, each
// carrying on the character of the region it faces (the Frostveil Peaks run on north, the dunes east, Amberwood west,
// the marshes south), joined to the old coast by four land bridges, with islets in the strait and off the far shores.
// Pure data (no three.js) so the terrain bake worker can import it. Coordinates as data/world.js: x east, z south, m.
// Author: Claude.

/**
 * The Outer Lands' bake: one coarse grid over the whole 10 km square (8 m cells). Its texel centres fall on the old
 * bake's 2 m grid (-5119 + 8 i): `half` is 5123, not 5120, so a far tile's vertices meet the old chunks' exactly.
 * seam: m inside the old bake's edge over which the two are blended (Land.heightAt and the shaders).
 */
export const OUTER = { size: 10240, half: 5123, bake: 1280, seam: 64 };
/** What the map shows (m from the centre to its edge), and where the sea turns a swimmer or a boat back. */
export const EXTENT = 5120, SEA_EDGE = 4950;

/**
 * The ring of new land: from `inner` m out from the centre (a circle, the strait's far shore) to `outer` (a rounded
 * square, so the far corners are land too), both wavering by their noise amplitudes. beach: of the new coasts, the
 * share (roughly) that is sand rather than rock.
 */
export const RING = { inner: 2380, innerVar: 230, outer: 4620, outerVar: 330, beach: 0.55 };

/** Land bridges [from, to] across the strait (x, z), `w` m wide: the old roads run on over them (OUTER_ROADS). */
export const BRIDGES = [
  { id: 'north', a: [40, -1700], b: [120, -2560], w: 240 }, // the Frostveil spine, on north
  { id: 'east', a: [1700, 300], b: [2560, 380], w: 260 }, // a sandbar out of the dunes
  { id: 'west', a: [-1700, -40], b: [-2560, -160], w: 250 }, // Amberwood's ridge
  { id: 'south', a: [-260, 1660], b: [-420, 2560], w: 260 }, // a causeway through the marsh
];

/**
 * Islets [x, z, radius, peak height, name]: sand round a low hill. A few in the strait (swim or row to them), more off
 * the far shores. Named ones carry a shrine or a ruin (world/Ruins.ts).
 */
export const ISLETS = [
  [1500, -1640, 85, 14, 'Gull Rock'], [2080, -900, 70, 9, null], [2150, 1050, 110, 16, 'Lantern Key'], [1280, 1980, 60, 8, null],
  [-1500, 1760, 95, 12, 'Heron Isle'], [-2130, 820, 60, 8, null], [-1980, -1180, 75, 11, 'Bellbuoy Rock'], [-760, -2080, 65, 10, null],
  [880, -2090, 70, 12, null], [2230, -150, 55, 7, null],
  [4500, 4300, 150, 22, 'Saltmoon Isle'], [-4600, 4250, 130, 18, null], [4750, -4300, 120, 26, 'Ember Islet'], [-4650, -4450, 140, 20, 'Isle of Broken Bells'],
  [5000, 600, 90, 12, null], [-4950, -700, 100, 14, null], [800, 4950, 90, 10, null], [-1400, -4950, 110, 18, null],
];

/**
 * Valleys left for rivers (a later job lays the water in them): each a line of [x, z, floor height] from the high
 * ground down to the sea, `w` m across its floor. The bake cuts the ground down to the floor along it, the sides rising
 * as a broad U.
 */
export const VALLEYS = [
  { id: 'north', w: 50, pts: [[-1400, -3900, 120], [-1150, -3500, 70], [-1000, -3100, 30], [-900, -2650, 2]] },
  { id: 'west', w: 60, pts: [[-4200, 950, 60], [-3700, 880, 34], [-3150, 800, 14], [-2480, 660, 1.5]] },
  { id: 'southeast', w: 70, pts: [[2700, 3900, 40], [2500, 3400, 22], [2200, 3000, 8], [1900, 2600, 1]] },
];

/**
 * The Outer Lands' roads, drawn by hand (world/roads.js lays them): each a line of [x, z] points, `kind` as
 * data/world.js ROUTES ('road' | 'trail'). Each starts at a stable hamlet on the old coast (data/world.js HAMLETS,
 * reached by the old network) and crosses a land bridge.
 */
export const OUTER_ROADS = [
  { id: 'south', kind: 'road', pts: [[-420, 1235], [-370, 1450], [-300, 1690], [-330, 2000], [-420, 2400], [-380, 2620], [-100, 2740], [400, 2690], [760, 2380], [870, 2290]] }, // Reedwick, the marsh causeway, Shiomachi harbour
  { id: 'east', kind: 'road', pts: [[1330, 470], [1430, 510], [1600, 420], [1720, 330], [2100, 340], [2560, 380], [3000, 430], [3600, 450], [4200, 470], [4440, 480]] }, // Sahl, the sandbar, Asahi harbour
  { id: 'west', kind: 'road', pts: [[-1330, -180], [-1500, -120], [-1720, -60], [-2150, -100], [-2560, -160], [-2900, -300], [-3200, -430], [-3310, -470]] }, // Momijidani, the ridge, the fallen shrine
  { id: 'west_north', kind: 'road', pts: [[-2900, -300], [-3200, -750], [-3520, -1180], [-3400, -2200], [-3250, -3150]] }, // Midorimine -> Yukigakure
  { id: 'west_south', kind: 'road', pts: [[-2900, -300], [-3150, 420], [-3350, 1180], [-3200, 2200], [-3080, 3120]] }, // Kazeoka -> Qadim Oasis
  { id: 'east_north', kind: 'road', pts: [[3000, 430], [3150, -350], [3050, -1350], [2880, -2350], [2400, -2950], [1880, -3380]] }, // Haruno Vale -> Sunahara
  { id: 'east_south', kind: 'road', pts: [[3000, 430], [3260, 900], [3420, 1320], [3380, 2100], [3320, 2850]] }, // Wakaba Ridge -> Shimokita
  { id: 'east_pillars', kind: 'trail', pts: [[3000, 430], [3150, 100], [3250, -300], [3262, -520]] },
  { id: 'south_marsh', kind: 'trail', pts: [[-380, 2620], [-800, 2900], [-1150, 3250], [-1280, 3405]] },
];

/**
 * Harbours (world/Coastal.js builds them): the quay at `p` on the shoreline, the sea toward `face` (radians, 0 = +x);
 * piers run out over the water, a breakwater shelters them, warehouses, cranes and drying nets stand on a level yard
 * (`pad`, r m: a flattened pad in the bake, as a town's) behind the quay; boats lie at the piers.
 */
export const HARBOURS = [
  { id: 'shiomachi', name: 'Shiomachi Harbour', p: [900, 2205], face: -Math.PI / 2, pad: [900, 2262], r: 42, big: true }, // on the strait, looking across to Tidewatch
  { id: 'asahi', name: 'Asahi Harbour', p: [4578, 480], face: 0, pad: [4520, 480], r: 40, big: false }, // the dunes' sea coast, facing the sunrise
];

/**
 * Ruins (world/Coastal.js): [id, name, x, z, kind, turn]. kind: shrine (a fallen hall, its torii toppled), fort
 * (broken walls and a gate), field (overgrown foundations), pillars (a toppled colonnade), sunken (walls and pillars
 * running out into the shallows). Each has a little loot (data/discovery.ts chests) and solid, climbable stone.
 */
export const RUINS = [
  ['ruin_fallen_shrine', 'The Fallen Shrine', -3344, -472, 'shrine', 0.4],
  ['ruin_snow_fort', 'Hoarwatch Fort', -1239, -3058, 'fort', 1.1],
  ['ruin_reed_field', 'Reedgrave Foundations', -1298, 3429, 'field', 2.2],
  ['ruin_sand_pillars', 'The Sand Colonnade', 3269, -542, 'pillars', 0.2],
  ['ruin_drowned_steps', 'The Drowned Steps', 1500, 4640, 'sunken', Math.PI / 2],
  ['ruin_plains_hall', 'Old Toll Hall', 599, -147, 'field', 0.7],
  ['ruin_steppe_watch', 'Windworn Watch', -1302, 1095, 'fort', 2.6],
  ['ruin_marsh_shrine', 'Mirebell Shrine', -659, 1620, 'shrine', 1.6],
  ['ruin_coast_pillars', 'Gullwing Pillars', 646, 1152, 'pillars', 0.9],
];

/** Still ponds [x, z, radius]: a bowl cut into level ground (the bake), still water, reeds round it and lily pads. */
export const PONDS = [
  [707, 168, 10], [926, 749, 15], [313, -109, 11], [-1329, -760, 15], [1809, 1631, 15], [-26, 887, 10], [-385, -114, 18], [-472, 1468, 11], [321, 427, 15],
  [506, 3048, 13], [-627, 3838, 20], [2751, 2359, 22], [-1004, 2639, 21], [2161, 2928, 12], [-10, 4364, 18], [-1781, 4058, 15], [2427, 1709, 13],
  [-2431, 2943, 12], [-2713, -1163, 18], [2791, -1704, 14], [-3335, 1436, 12], [3957, 3729, 10], [-702, -3809, 12], [-2700, 2132, 10], [1360, 3867, 11],
];

/**
 * Flowing rivers across both the inner continent and Outer Lands: each has waypoints `[x, z, width]`
 * from headwaters down to the sea, plus optional `bridges` (indices along the spline where arched bridges cross).
 * Carves a smooth U-shaped channel in bake.worker.js and renders flowing water + bridges in world/Rivers.ts.
 */
export const RIVERS = [
  { id: 'golden_river', glacial: false, bridges: [4, 7, 10], pts: [
    [-210, -840, 7], [-95, -690, 10], [-195, -520, 8], [-40, -350, 15], [165, -240, 11],
    [290, -70, 9], [220, 130, 17], [345, 340, 13], [260, 580, 20], [110, 760, 15],
    [-25, 960, 22], [55, 1190, 18], [-115, 1410, 24], [-155, 1790, 28],
  ] },
  { id: 'amber_stream', glacial: false, bridges: [3, 6], pts: [
    [-710, -340, 6], [-845, -210, 9], [-790, -55, 7], [-990, 75, 13],
    [-1130, 210, 10], [-1080, 385, 16], [-1310, 510, 14], [-1510, 600, 18], [-1790, 710, 22],
  ] },
  { id: 'lantern_brook', glacial: false, bridges: [3, 6], pts: [
    [790, -310, 6], [895, -135, 9], [810, 65, 7], [975, 255, 13],
    [1045, 470, 10], [925, 675, 16], [965, 895, 14], [835, 1160, 19], [715, 1580, 22],
  ] },
  { id: 'north_valley_river', glacial: true, bridges: [3], pts: [
    [-1480, -4020, 10], [-1310, -3840, 14], [-1390, -3630, 11], [-1180, -3420, 19],
    [-1230, -3190, 15], [-1020, -2960, 22], [-960, -2740, 19], [-890, -2500, 26],
  ] },
  { id: 'west_valley_river', glacial: false, bridges: [3], pts: [
    [-4260, 1040, 11], [-3980, 920, 15], [-3740, 1020, 12], [-3480, 860, 20],
    [-3220, 910, 16], [-2940, 750, 24], [-2660, 780, 22], [-2360, 630, 28],
  ] },
  { id: 'southeast_valley_river', glacial: false, bridges: [3], pts: [
    [2760, 3980, 11], [2590, 3750, 16], [2640, 3510, 12], [2390, 3290, 21],
    [2420, 3040, 17], [2160, 2840, 24], [2020, 2630, 22], [1840, 2420, 28],
  ] },
  { id: 'haruno_river', glacial: false, bridges: [3], pts: [
    [3390, -3040, 9], [3220, -2820, 13], [3290, -2580, 10], [3060, -2340, 17],
    [3090, -2100, 14], [2820, -1960, 20], [2540, -1840, 18], [2160, -1710, 24],
  ] },
];

/**
 * Large frozen waterfalls in the snowy mountain regions: [x, z, faceAngleRad, width, height].
 * Sculpted with fluted translucent ice cascades, hanging icicles, frozen plunge pools, and snowdrifts.
 */
export const FROZEN_FALLS = [
  [-180, -1380, 0.3, 18, 42],
  [260, -1420, -0.4, 22, 48],
  [-520, -1320, 0.6, 16, 36],
  [-3120, -3360, 0.8, 24, 52],
  [-3560, -3080, 1.4, 20, 44],
  [3460, 3040, -2.3, 22, 46],
  [3180, 2940, -1.7, 18, 38],
  [3680, -1620, -2.6, 20, 44],
];
