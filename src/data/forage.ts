/**
 * Foraging: what grows wild where, and where exactly each plant stands.
 * Author: Claude.
 *
 * Every region has its own produce (REGION_FORAGE: patches per hectare and a weighted list of plants, and what its
 * shores grow). The plants are placed once from the terrain, the same for every player: the continent is cut into
 * CELL m squares, each with its own seeded dice (so reshaping one mountain only moves the plants on it), which roll
 * for patches of two to five plants of one kind (trees stand alone or in pairs). A plant only takes root on ground
 * that suits it: dry and not steep for most, shallow marsh water for lotus, cress and rice, sand by the sea for kelp
 * and clams (that ground is a narrow strip, so shore plants get their own roll and a search of the whole square for
 * it); never inside a town, a stable hamlet, a Warden's arena, a camp or shrine, a tree trunk or a rock.
 * world/Forage.ts draws them near the player and handles the gathering.
 */
import { rng } from '../world/noise.js';
import { WORLD, PADS } from './world.js';
import { sites } from './discovery.js';

interface Land {
  heightAt(x: number, z: number): number; slopeAt(x: number, z: number): number;
  regionAt(x: number, z: number): { id: string } | null;
  /** 0..1: how much (x, z) lies on a road or trail (world/Land.js). */
  pathAt?(x: number, z: number): number;
}

/** The 3D form a plant takes (world/Forage.ts SHAPES builds each: what stays, and the crop that is picked). */
export type Shape = 'herb' | 'allium' | 'rosette' | 'lotus' | 'vine' | 'ginger' | 'shoots' | 'squash' | 'mushrooms' | 'bush' | 'pepper' | 'tea'
  | 'tree' | 'burrs' | 'palm' | 'cactus' | 'nest' | 'hive' | 'grain' | 'salt' | 'kelp' | 'clams' | 'conifer' | 'branches';

export interface Plant {
  /** The item it gives (data/items.js / data/foods.ts). */
  item: string;
  shape: Shape;
  /** Colours, in the order the shape reads them (leaf / flower, trunk / canopy / fruit, ...). */
  c: string[];
  /** How many one plant gives [min, max]. */
  n: [number, number];
  /** Plants per patch [min, max] and the patch's radius (m). */
  patch: [number, number]; spread: number;
  /** Ground it needs: 'wet' = marsh shallows, 'beach' = sand by the sea; default dry, gentle ground. */
  habitat?: 'wet' | 'beach';
  /** Scale of the model. */
  size: number;
  /** Height (m) of the glint that marks a plant ready to pick. */
  top: number;
  /** Its crop glows (night plants). */
  glow?: boolean;
  /** Trunk radius (m): trees are solid. Tall plants are also drawn from further away. */
  trunk?: number;
}

const P = (item: string, shape: Shape, c: string[], n: [number, number], patch: [number, number], spread: number, size: number, top: number, o: Partial<Plant> = {}): Plant =>
  ({ item, shape, c, n, patch, spread, size, top, ...o });

/** Every plant you can gather, by the item it gives. */
export const PLANTS: Record<string, Plant> = Object.fromEntries([
  // herbs
  P('healing_herb', 'herb', ['#4a9a3a', '#f4f0c0'], [1, 2], [2, 4], 2.2, 1, 0.7),
  P('shiso', 'herb', ['#7a3a8a', '#d8a0e0'], [1, 3], [2, 4], 2.2, 1, 0.7),
  P('frost_mint', 'herb', ['#8fd0e0', '#f0ffff'], [1, 2], [2, 4], 2.4, 0.9, 0.65),
  P('watercress', 'herb', ['#4aaa4a', '#f8f8f0'], [1, 3], [3, 5], 2.6, 0.8, 0.55, { habitat: 'wet' }),
  P('wasabi', 'rosette', ['#5aa84a', '#8ab85a'], [1, 2], [2, 3], 2, 0.9, 0.6),
  P('tea_leaf', 'tea', ['#33582c', '#9ad84a'], [1, 3], [2, 4], 3, 1, 1.1),
  // roots and vegetables
  P('wild_onion', 'allium', ['#5a9a4a', '#d8a8e8', '#f0ece0'], [1, 3], [3, 5], 2.4, 1, 1.15),
  P('swift_radish', 'rosette', ['#4a9a3a', '#f8f8f4'], [1, 2], [2, 4], 2.2, 1, 0.65),
  P('lotus_root', 'lotus', ['#4a8a4a', '#f0a0c0'], [1, 2], [2, 4], 3, 1, 0.95, { habitat: 'wet' }),
  P('mountain_yam', 'vine', ['#6a4a2a', '#5a9a3a', '#a8845a'], [1, 2], [1, 3], 2.6, 1, 1.5),
  P('ginger', 'ginger', ['#5a9a4a', '#e04a3a', '#d8b070'], [1, 2], [2, 4], 2.2, 1, 0.95),
  P('mighty_bamboo', 'shoots', ['#7a5a3a', '#5a8a3a'], [1, 2], [1, 3], 2.6, 1, 0.75),
  P('kabocha', 'squash', ['#3a7a3a', '#2a5a2a', '#e89a3a'], [1, 2], [1, 3], 3, 1, 0.6),
  // mushrooms
  P('wild_mushroom', 'mushrooms', ['#a8643a', '#f0e4d0', '#5a4a3a'], [1, 3], [1, 3], 3, 1, 0.5),
  P('matsutake', 'mushrooms', ['#c89a6a', '#f4ead8', '#4a3a2a'], [1, 2], [1, 2], 3, 1.25, 0.6),
  P('glowcap', 'mushrooms', ['#6ae8d8', '#d8fff8', '#3a3a5a'], [1, 2], [1, 3], 3, 1.1, 0.55, { glow: true }),
  // bushes
  P('winter_berry', 'bush', ['#2a5a3a', '#e02a3a'], [1, 3], [1, 3], 3.5, 1, 1.0),
  P('dusk_berry', 'bush', ['#3a2a5a', '#a868ff'], [1, 3], [1, 3], 3.5, 1, 1.0, { glow: true }),
  P('spicy_pepper', 'pepper', ['#3a7a3a', '#e8301a'], [1, 3], [2, 4], 2.8, 1, 0.95),
  // fruit and nut trees
  P('apple', 'tree', ['#5a4030', '#466a2c', '#e0402a'], [2, 3], [1, 2], 9, 1, 2.9, { trunk: 0.16 }),
  P('persimmon', 'tree', ['#4a3424', '#b8642a', '#ff9a2a'], [2, 3], [1, 2], 9, 1, 2.9, { trunk: 0.16 }),
  P('yuzu', 'tree', ['#4a3a28', '#3a6230', '#ffe030'], [2, 3], [1, 2], 9, 0.9, 2.6, { trunk: 0.15 }),
  P('ume', 'tree', ['#3a2e28', '#5c7a3c', '#c8d86a'], [2, 3], [1, 2], 9, 0.9, 2.6, { trunk: 0.15 }),
  P('chestnut', 'burrs', ['#4a3424', '#8a8a2a', '#b8b040'], [2, 3], [1, 2], 10, 1.1, 3.1, { trunk: 0.18 }),
  P('pine_nut', 'conifer', ['#4a3a2a', '#2f5a36', '#9a6a3a'], [1, 3], [1, 2], 7, 1, 2.0, { trunk: 0.14 }),
  P('date', 'palm', ['#8a6a4a', '#5a9a3a', '#c07a2a'], [2, 3], [1, 2], 8, 1, 3.0, { trunk: 0.2 }),
  P('coconut', 'palm', ['#8a7050', '#3a8a3a', '#5a3e22'], [1, 2], [1, 2], 8, 1.15, 3.4, { trunk: 0.22 }),
  P('cactus_fruit', 'cactus', ['#4a8a4a', '#e03a80'], [1, 3], [1, 3], 4, 1, 1.2),
  // nests, hives, grain, salt, the tide line
  P('bird_egg', 'nest', ['#7a5a3a', '#f4e8d4'], [1, 3], [1, 1], 1, 1, 0.45),
  P('mountain_honey', 'hive', ['#5a4030', '#f0b030'], [1, 1], [1, 1], 1, 1, 1.0),
  P('rice', 'grain', ['#8a9a3a', '#e8c860'], [1, 3], [3, 5], 2.4, 1, 1.05, { habitat: 'wet' }),
  P('buckwheat', 'grain', ['#b04a3a', '#fbf8f4'], [1, 3], [3, 5], 2.4, 0.9, 0.95),
  P('rock_salt', 'salt', ['#8a8078', '#f8f4f0', '#f0c0b8'], [1, 3], [1, 3], 3, 1, 0.6),
  P('seaweed', 'kelp', ['#2a5a3a', '#4a7a4a', '#8a7a5a'], [1, 3], [2, 4], 3, 1, 0.45, { habitat: 'beach' }),
  P('clam', 'clams', ['#a08a62', '#f8f0e4'], [1, 3], [2, 4], 2.6, 1, 0.4, { habitat: 'beach' }),
  // what the trees let fall: wood for a fire without an axe (world/Campfires.ts)
  P('firewood', 'branches', ['#5e4630', '#6a5a38'], [1, 2], [1, 3], 3.5, 1.35, 0.4),
].map(p => [p.item, p]));

/** What each region grows: patches per hectare of [item, weight]; `shore`: the chance (twice per square with such ground) of a patch of its water-edge plants. */
export const REGION_FORAGE: Record<string, { density: number; plants: [string, number][]; shore?: { chance: number; plants: [string, number][] } }> = {
  plains: { density: 2.4, plants: [['wild_onion', 5], ['healing_herb', 4], ['apple', 3], ['bird_egg', 2.5], ['swift_radish', 2], ['shiso', 2], ['kabocha', 1.5], ['mountain_honey', 1], ['wild_mushroom', 1]] },
  marches: { density: 2.6, plants: [['wild_mushroom', 3], ['healing_herb', 3], ['ume', 3], ['mighty_bamboo', 1.5], ['bird_egg', 1]],
    shore: { chance: 0.8, plants: [['lotus_root', 6], ['watercress', 4], ['rice', 4], ['clam', 1]] } },
  amberwood: { density: 2.8, plants: [['chestnut', 4], ['wild_mushroom', 4], ['persimmon', 3], ['mighty_bamboo', 2.5], ['mountain_yam', 2.5], ['matsutake', 2], ['tea_leaf', 2], ['mountain_honey', 1.5], ['healing_herb', 1.5]] },
  glasswind: { density: 2.6, plants: [['buckwheat', 5], ['swift_radish', 3], ['bird_egg', 2.5], ['wasabi', 2], ['pine_nut', 2], ['healing_herb', 2], ['mountain_honey', 1.5], ['wild_onion', 1.5]] },
  caldera: { density: 3.4, plants: [['spicy_pepper', 6], ['rock_salt', 3], ['ginger', 3], ['mountain_yam', 2]] },
  frost: { density: 3.6, plants: [['frost_mint', 6], ['winter_berry', 4], ['pine_nut', 3], ['wasabi', 2], ['matsutake', 1]] },
  dunes: { density: 2.0, plants: [['cactus_fruit', 5], ['date', 4], ['rock_salt', 3], ['spicy_pepper', 2], ['bird_egg', 1]], shore: { chance: 0.3, plants: [['clam', 1], ['seaweed', 1]] } },
  coast: { density: 3.0, plants: [['coconut', 4], ['yuzu', 3], ['bird_egg', 2], ['healing_herb', 2], ['shiso', 1.5]], shore: { chance: 0.7, plants: [['seaweed', 4], ['clam', 3]] } },
  ruins: { density: 2.8, plants: [['kabocha', 4], ['ginger', 3], ['pine_nut', 2.5], ['wild_mushroom', 2.5], ['wild_onion', 2], ['tea_leaf', 2], ['mountain_yam', 2], ['healing_herb', 1.5]] },
  duskbloom: { density: 4.2, plants: [['glowcap', 5], ['dusk_berry', 5], ['shiso', 2.5], ['ume', 2], ['mighty_bamboo', 2], ['tea_leaf', 2]] },
};

/**
 * Patches of fallen branches per hectare by region: rolled apart from REGION_FORAGE, on their own dice, so what grows where
 * stays exactly where it stood. The forests have most; even the open plains have the odd bough under a lone tree.
 */
const BRANCHES: Record<string, number> = { plains: 1.1, marches: 1, amberwood: 2.4, glasswind: 0.7, caldera: 0.3, frost: 0.9, dunes: 0.25, coast: 0.8, ruins: 1.1, duskbloom: 1.2 };

/** One plant in the world. */
export interface Spot {
  /** Stable while the plant stands where it does: the item and its position on a half-metre grid. */
  id: string;
  item: string; x: number; z: number;
  /** Region id it grows in. */
  region: string;
  /** Turn about the vertical, and size (around 1). */
  ry: number; s: number;
}

const CELL = 64, TRIES = 4, SEEK = 20, GAP = 1.2; // m per cell; patch rolls per cell; points tried for suitable ground; m between plants
const SHORE_TRIES = 2, SCAN = 8; // shore rolls per cell; the cell is searched on a SCAN x SCAN grid for water-edge ground
const STEP = 2.5, STEEP = 0.5; // m; the rise per metre over STEP beyond which nothing takes root (about 27 degrees)
let cache: Spot[] | null = null;

/**
 * Every plant on the continent (computed once).
 * @param land the baked terrain
 * @param solid true where something solid stands (a trunk, a rock, a wall) within `pad` m
 */
export function forageSpots(land: Land, solid: (x: number, z: number, pad: number) => boolean = () => false): Spot[] {
  if (cache) return cache;
  const S = sites(land);
  const keep: [number, number, number][] = [...S.camps.map(c => [c.x, c.z, 18] as [number, number, number]), ...S.shrines.map(s => [s.x, s.z, 15] as [number, number, number]),
    ...S.chests.map(c => [c.x, c.z, 3] as [number, number, number]), ...S.kodama.map(k => [k.x, k.z, 2] as [number, number, number])];
  const sea = (x: number, z: number) => { // the sea (or a lake) within a short walk
    for (let a = 0; a < 8; a++) for (const d of [10, 26]) if (land.heightAt(x + Math.cos(a * 0.785) * d, z + Math.sin(a * 0.785) * d) < -0.3) return true;
    return false;
  };
  // the steepest rise or drop (m per m) to the ground STEP m away on four sides: catches the crests, gullies and
  // rock steps that the terrain's smoothed normal (slopeAt, an 8 m baseline) reads as level
  const rise = (x: number, z: number, h: number) => Math.max(Math.abs(land.heightAt(x + STEP, z) - h), Math.abs(land.heightAt(x - STEP, z) - h),
    Math.abs(land.heightAt(x, z + STEP) - h), Math.abs(land.heightAt(x, z - STEP) - h)) / STEP;
  const suits = (p: Plant, x: number, z: number) => {
    const h = land.heightAt(x, z);
    // (lotus stands in the water or at its very edge; cress and rice also on the wet ground a little above it)
    if (p.habitat === 'wet' ? h < -0.3 || h > (p.shape === 'lotus' ? 0.35 : 1.4) : p.habitat === 'beach' ? h < 0.3 || h > 4.5 : h < 1.5) return false;
    if (land.slopeAt(x, z) > (p.habitat === 'wet' ? 0.12 : 0.2) || Math.hypot(x, z) > WORLD.coast + 60) return false;
    if (p.habitat !== 'wet' && rise(x, z, h) > STEEP) return false;
    if ((land.pathAt?.(x, z) ?? 0) > 0.05) return false; // nothing takes root on a road or trail (a trunk there stops a horse)
    if (PADS.some(pd => Math.hypot(x - pd.p[0], z - pd.p[1]) < pd.r + 10) || keep.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr)) return false;
    if (p.habitat === 'beach' && !sea(x, z)) return false;
    return !solid(x, z, 0.5 + (p.trunk ?? 0));
  };
  const out: Spot[] = [], ids = new Set<string>(), N = WORLD.size / CELL, ha = (CELL * CELL) / 10000;
  const pick = (list: [string, number][], k: number) => {
    let w = k * list.reduce((t, [, n]) => t + n, 0);
    for (const [id, n] of list) if ((w -= n) <= 0) return PLANTS[id];
    return PLANTS[list[0][0]];
  };
  /** A patch of `plant` round (cx, cz): the first stands at the centre, the others within its spread. */
  const patch = (plant: Plant, cx: number, cz: number, region: string, r: () => number) => {
    const count = plant.patch[0] + Math.floor(r() * (plant.patch[1] - plant.patch[0] + 1)), placed: [number, number][] = [];
    for (let i = 0, tries = 0; i < count && tries < count * 6; tries++) {
      const a = r() * Math.PI * 2, d = placed.length ? (0.35 + r() * 0.65) * plant.spread : 0, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d, ry = r() * Math.PI * 2, s = 0.85 + r() * 0.35;
      const id = `${plant.item}@${Math.round(x * 2)},${Math.round(z * 2)}`;
      if (placed.some(([qx, qz]) => Math.hypot(x - qx, z - qz) < GAP + (plant.trunk ? 2.5 : 0)) || ids.has(id) || (placed.length && !suits(plant, x, z))) continue;
      placed.push([x, z]); ids.add(id); i++;
      out.push({ id, item: plant.item, x, z, region, ry, s: s * plant.size });
    }
  };
  for (let cj = 0; cj < N; cj++) for (let ci = 0; ci < N; ci++) {
    const x0 = ci * CELL - WORLD.half, z0 = cj * CELL - WORLD.half;
    const r = rng((WORLD.seed * 7919 + ci * 73856093 + cj * 19349663) >>> 0); // this cell's own dice
    for (let t = 0; t < TRIES; t++) { // dry ground
      const px = x0 + r() * CELL, pz = z0 + r() * CELL, roll = r(), which = r();
      const reg = land.regionAt(px, pz), T = reg && REGION_FORAGE[reg.id];
      if (!T || roll > (T.density * ha) / TRIES) continue;
      const plant = pick(T.plants, which);
      // the patch's centre: the rolled point if the ground suits the plant, else the first of a few more in the cell
      let cx = px, cz = pz, found = suits(plant, cx, cz);
      for (let k = 0; k < SEEK && !found; k++) { cx = x0 + r() * CELL; cz = z0 + r() * CELL; found = land.regionAt(cx, cz)?.id === reg!.id && suits(plant, cx, cz); }
      if (found) patch(plant, cx, cz, reg!.id, r);
    }
    const reg = land.regionAt(x0 + CELL / 2, z0 + CELL / 2), shore = reg && REGION_FORAGE[reg.id]?.shore;
    if (reg && BRANCHES[reg.id]) { // fallen branches: this cell's second set of dice, leaving the first's rolls as they were
      const b = rng((WORLD.seed * 104729 + ci * 83492791 + cj * 49979687) >>> 0), wood = PLANTS.firewood;
      if (b() < BRANCHES[reg.id] * ha) for (let k = 0; k < SEEK; k++) {
        const x = x0 + b() * CELL, z = z0 + b() * CELL;
        if (land.regionAt(x, z)?.id === reg.id && suits(wood, x, z)) { patch(wood, x, z, reg.id, b); break; }
      }
    }
    if (shore) for (let t = 0; t < SHORE_TRIES; t++) { // the water's edge: search the whole cell for it
      const roll = r(), which = r(), start = Math.floor(r() * SCAN * SCAN), jx = r(), jz = r();
      if (roll > shore.chance) continue;
      const plant = pick(shore.plants, which);
      for (let k = 0; k < SCAN * SCAN; k++) {
        const g = (start + k * 37) % (SCAN * SCAN), x = x0 + ((g % SCAN) + jx) * (CELL / SCAN), z = z0 + (Math.floor(g / SCAN) + jz) * (CELL / SCAN); // (37 and 64 share no factor: every point once)
        if (suits(plant, x, z)) { patch(plant, x, z, land.regionAt(x, z)?.id ?? reg!.id, r); break; }
      }
    }
  }
  return (cache = out);
}
