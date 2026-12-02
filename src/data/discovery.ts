/**
 * Things to find off the roads: enemy camps, shrines (stepping-stone puzzles), hidden chests and Kodama spirits,
 * plus cooking pots. Sites are generated once from the terrain (deterministic, so everyone online gets the same world)
 * and shared by world/Mobs.js (camp guards) and world/Discovery.ts (everything you see and use).
 * Author: Claude.
 */
import { RUINS, ISLETS } from './lands.js';
import { rng } from '../world/noise.js';
import { WORLD, REGIONS, PADS, WILD_HERDS, TOWNS, HAMLETS } from './world.js';
import { MOBS } from './mobs.js';

interface Land {
  heightAt(x: number, z: number): number; slopeAt(x: number, z: number): number;
  regionAt(x: number, z: number): { id: string } | null;
  /** How much (x, z) lies on a road or trail tread, 0..1 (world/Land.js). */
  pathAt?(x: number, z: number): number;
}
export type Site = { id: string; x: number; z: number; region: string };

/** Enemy camps: `n` guards of kind `mob` (the region's toughest), a campfire with a cooking pot, and a chest that opens once they are all down. */
export interface Camp extends Site { mob: string; n: number }
/** Shrines: step on the four stones in the order the plaque's riddle gives; the altar then holds a Spirit Orb. */
export interface Shrine extends Site { order: number[] }

export const STONES = [ // the four stepping stones (index = element), clockwise from the north
  { name: 'the rising sun', color: '#ffc848' }, { name: 'the river', color: '#4aa8ff' },
  { name: 'the young leaf', color: '#6ad86a' }, { name: 'the ember', color: '#ff5a3a' },
];
/** The plaque's riddle for an order of stones. */
export const riddle = (order: number[]) =>
  `"Wake the stones as the day wakes: first ${STONES[order[0]].name}, then ${STONES[order[1]].name}, then ${STONES[order[2]].name}, and last ${STONES[order[3]].name}."`;

let cache: { camps: Camp[]; shrines: Shrine[]; chests: Site[]; kodama: Site[] } | null = null;
// m round a camp's fire to its banners, round a shrine's altar past its floor and plaque, plus a road's bench beside the tread
const CAMP_FOOT = 14, SHRINE_FOOT = 12;

/** All sites (computed once from the terrain). */
export function sites(land: Land) {
  if (cache) return cache;
  const r = rng(WORLD.seed + 9001), taken: [number, number, number][] = [];
  const clear = (x: number, z: number, rad: number) =>
    !PADS.some(p => Math.hypot(x - p.p[0], z - p.p[1]) < p.r + rad) && !WILD_HERDS.some(([hx, hz]) => Math.hypot(x - hx, z - hz) < 60)
    && !taken.some(([tx, tz, tr]) => Math.hypot(x - tx, z - tz) < tr + rad) && Math.hypot(x, z) < WORLD.coast - 120;
  const find = (cx: number, cz: number, spread: number, rad: number, ok: (x: number, z: number) => boolean) => {
    for (let k = 0; k < 120; k++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * spread, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      if (land.heightAt(x, z) > 2 && clear(x, z, rad) && ok(x, z)) { taken.push([x, z, rad]); return [x, z] as const; }
    }
    return null;
  };
  const region = (x: number, z: number) => land.regionAt(x, z)?.id ?? 'plains';
  // A camp or a shrine on a road stands in the way of everyone on it (and a tread is the flattest ground about, so the
  // search likes them): one that `find` put within `foot` m of a tread moves to the nearest spot clear of it. That
  // search draws nothing from r(), so the sites after it stay where they were.
  const onTread = (x: number, z: number, foot: number) => {
    if (!land.pathAt) return false;
    for (let k = 0; k < 49; k++) { const a = k * 2.39996, d = Math.sqrt(k / 48) * foot; if (land.pathAt(x + Math.cos(a) * d, z + Math.sin(a) * d) > 0.02) return true; }
    return false;
  };
  const offTread = (p: readonly [number, number] | null, foot: number, rad: number, ok: (x: number, z: number) => boolean) => {
    if (!p || !onTread(p[0], p[1], foot)) return p;
    taken.pop();
    for (let k = 1; k < 700; k++) { // (a spiral out from it, 4 m between turns: within ~100 m)
      const a = k * 2.39996, d = 4 * Math.sqrt(k), x = p[0] + Math.cos(a) * d, z = p[1] + Math.sin(a) * d;
      if (land.heightAt(x, z) > 2 && clear(x, z, rad) && ok(x, z) && !onTread(x, z, foot)) { taken.push([x, z, rad]); return [x, z] as const; }
    }
    taken.push([p[0], p[1], rad]); return p; // (nowhere clear near it: it stays)
  };
  // camps: one or two per region, on flat ground inside the region
  const camps: Camp[] = [];
  for (const reg of REGIONS) for (let i = 0; i < (reg.id === 'duskbloom' ? 1 : 2); i++) {
    const flat = (x: number, z: number) => land.slopeAt(x, z) < 0.12 && region(x, z) === reg.id;
    const p = offTread(find(reg.c[0], reg.c[1], 520, 80, flat), CAMP_FOOT, 80, flat); if (!p) continue;
    // guards: the region's armed beast-folk first (they sit round a campfire, and each drops its sword; the marches' kappa
    // roam, so this goes by the sword, not the behaviour), then territorial beasts (a wolf pack), then roamers, then
    // grazers (boars), never flyers or floaters (they would circle off the camp)
    const kinds = (reg.mobs as [string, number][]).map(([id]) => id), M = (id: string) => (MOBS as Record<string, { behavior: string; weapon?: string }>)[id];
    const B = (id: string) => M(id)?.behavior, air = (id: string) => B(id) === 'flyer' || B(id) === 'floater';
    const tough = kinds.find(id => M(id)?.weapon && !air(id)) ?? kinds.find(id => B(id) === 'territorial') ?? kinds.find(id => B(id) === 'roamer')
      ?? kinds.find(id => B(id) === 'grazer') ?? kinds[0]; // (camp guards always attack)
    camps.push({ id: `camp_${reg.id}_${i}`, x: p[0], z: p[1], region: reg.id, mob: tough, n: 4 });
  }
  // shrines: one per region, on gentle ground
  const shrines: Shrine[] = [];
  for (const reg of REGIONS) {
    const gentle = (x: number, z: number) => land.slopeAt(x, z) < 0.15;
    const p = offTread(find(reg.c[0], reg.c[1], 600, 30, gentle), SHRINE_FOOT, 30, gentle); if (!p) continue;
    const order = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    shrines.push({ id: `shrine_${reg.id}`, x: p[0], z: p[1], region: reg.id, order });
  }
  // hidden chests: four per region, each the highest of a few tries (hilltops, ridges, ledges)
  const chests: Site[] = [];
  for (const reg of REGIONS) for (let i = 0; i < 4; i++) {
    let best: readonly [number, number] | null = null, bh = -1;
    for (let k = 0; k < 8; k++) {
      const p = find(reg.c[0], reg.c[1], 700, 4, () => true); if (!p) continue;
      taken.pop(); const h = land.heightAt(p[0], p[1]); if (h > bh) { bh = h; best = p; }
    }
    if (best) { taken.push([best[0], best[1], 4]); chests.push({ id: `chest_${reg.id}_${i}`, x: best[0], z: best[1], region: region(best[0], best[1]) }); }
  }
  // the Outer Lands' ruins and named islets (data/lands.js; world/Coastal.js builds them): a chest in each, in the open
  // ground the ruin leaves (offsets in the ruin's own frame). Appended: nothing above moves
  const OPEN: Record<string, [number, number]> = { shrine: [6, 10], fort: [0, 0], field: [-3, 0], pillars: [0, 0], sunken: [0, 0] };
  for (const [id, , x, z, kind, ry] of RUINS as [string, string, number, number, string, number][]) {
    const [u, v] = OPEN[kind] ?? [0, 0], cx = x + u * Math.cos(ry) + v * Math.sin(ry), cz = z - u * Math.sin(ry) + v * Math.cos(ry);
    chests.push({ id: `chest_${id}`, x: cx, z: cz, region: region(cx, cz) });
  }
  for (const [ix, iz, , , name] of ISLETS as [number, number, number, number, string | null][]) if (name) chests.push({ id: `chest_islet_${name.toLowerCase().replace(/[^a-z]+/g, '_')}`, x: ix + 4, z: iz + 4, region: region(ix, iz) });
  // Kodama: little forest spirits hiding everywhere; five per region
  const kodama: Site[] = [];
  for (const reg of REGIONS) for (let i = 0; i < 5; i++) {
    const p = find(reg.c[0], reg.c[1], 750, 3, () => true); if (p) kodama.push({ id: `kodama_${reg.id}_${i}`, x: p[0], z: p[1], region: reg.id });
  }
  return (cache = { camps, shrines, chests, kodama });
}

/** Where the cooking pots stand: every town plaza, every stable hamlet, every enemy camp's fire. */
export function potSpots(land: Land): { id: string; x: number; z: number }[] {
  const out = TOWNS.map(t => ({ id: `pot_${t.id}`, x: t.p[0] + Math.cos(Math.PI * 0.6) * 12, z: t.p[1] + Math.sin(Math.PI * 0.6) * 12 }));
  for (const h of HAMLETS) out.push({ id: `pot_${h.id}`, x: h.p[0] + 6, z: h.p[1] + 16 });
  for (const c of sites(land).camps) out.push({ id: `pot_${c.id}`, x: c.x + 1.8, z: c.z });
  return out;
}

/** In a town or a stable hamlet: out of the cold and the heat. */
export function sheltered(x: number, z: number) {
  return TOWNS.some(t => Math.hypot(x - t.p[0], z - t.p[1]) < t.r + 10) || HAMLETS.some(h => Math.hypot(x - h.p[0], z - h.p[1]) < 30);
}
