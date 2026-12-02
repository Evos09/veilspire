/**
 * Foraging: plants all over the continent that you gather with Interact (V, or F).
 * Herb clumps, wild onions, mushroom logs, berry bushes, small fruit trees, date palms, cactus pears, nests, wild
 * hives, kelp on the beach... (data/forage.ts decides what grows where). Walk up to one: "V  Gather Wild Onion";
 * the key puts one to three in the bag. The plant then stands picked (its crop gone) and grows back after REGROW of real
 * time: one in-game day.
 *  - Drawing: every kind of plant is two instanced meshes, what stays (`base`) and what is picked (`crop`), filled
 *    with the plants within SHOW_R (tall ones SHOW_TALL) of the player; refilled only after the player has moved
 *    REFILL m or something was picked. Kinds with nothing near are not drawn at all. A faint glint (one Points
 *    object for all of them) twinkles over plants ready to pick, so they read in tall grass and at dusk.
 *  - Tall grass parts round the low plants near you (clears(): main.ts hands the discs to world/Grass.ts), so a nest
 *    or a clump of herbs is not lost in a meadow.
 *  - Trees are solid (a thin trunk, no climbing).
 *  - Saved per browser in localStorage (KEY): which plants are picked and when each returns, so reloading the page
 *    does not refill the world. Local to this player, like loot on the ground (world/GroundItems.ts).
 *  - The key: the plant in reach is one of the things world/Interact.ts chooses between (offer()); chosen, it is gathered.
 * Author: Claude.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { paint } from './Flora.js';
import { fruitCrown } from './Trees.js';
import { ITEMS, RARITY } from '../data/items.js';
import { forageSpots, PLANTS, type Plant, type Shape, type Spot } from '../data/forage.js';
import type { Target } from './Interact.js';

export interface ForageHost {
  scene: THREE.Scene;
  land: { heightAt(x: number, z: number): number; slopeAt(x: number, z: number): number; regionAt(x: number, z: number): { id: string } | null };
  /** world/Places.js makeColliders: where trunks, rocks and walls stand; forage trees add their own trunks. */
  colliders?: { inside(x: number, y: number, z: number, pad?: number): boolean; circle(x: number, z: number, r: number, top: number, o?: object): unknown };
  player: any; // player/Player.js: pos, uiOpen, typing, dead, mount, climb, fishing
  inv: { add(id: string, n?: number): boolean; save(): void };
  loot(text: string, color: string): void;
  toast(text: string, color?: string): void;
  sfx?: { tone(dur: number, f0: number, f1: number, gain: number, type?: OscillatorType): void; noise(dur: number, f0: number, f1: number, gain: number, q?: number): void };
  /** Show the gathered item hopping out of the plant into the player (player/LootFx.ts). */
  drops?(at: THREE.Vector3, ids: string[]): void;
  /** False while nothing may be gathered (the prologue, a conversation). */
  canAct?(): boolean;
  /** The leafy trees' leaf material and its shadow (world/Flora.js leafMaterial): the fruit trees' crowns are made like theirs. */
  leaves?: { material: THREE.Material; depth: THREE.Material };
}

/** A plant with what the world adds: the ground under it and when it is back (epoch ms; 0 = ready to pick). */
type Grown = Spot & { y: number; back: number; plant: Plant; /** scratch: metres from the player at the last look */ d: number };
type Kind = { plant: Plant; base: THREE.InstancedMesh; crop: THREE.InstancedMesh; /** a fruit tree's crown (world/Trees.ts fruitCrown) */ leaf: THREE.InstancedMesh | null };

const KEY = 'veil.forage.v1';
const REGROW = 24 * 60 * 1000; // ms: one in-game day (main.ts DAY_MINUTES)
const SHOW_R = 85, SHOW_TALL = 170, GLINT_R = 40, REFILL = 8, CAP = 64, GLINTS = 160; // m; m; m; m moved; instances per kind; points
const REACH = 1.9, REACH_TALL = 2.6, REACH_Y = 2.5, GRID = 64; // m (trees: you reach up into the branches); m up / down; m per lookup cell
const FOOT = 0.3; // m: half the width of a low plant where it meets the ground
// Tall grass parts round the low plants near the player (clears(): discs for world/Grass.ts), or a nest, a squash or
// a clump of herbs would be lost in it. Radius (m) per shape, CLEAR_LOW for the rest; within CLEAR_R, LOW_MAX at most.
const CLEAR: Partial<Record<Shape, number>> = { branches: 1.1, squash: 1.05, bush: 0.85, tea: 0.9, mushrooms: 0.8, nest: 0.8, hive: 0.6, cactus: 0.65, salt: 0.7, rosette: 0.7, herb: 0.6 };
const CLEAR_LOW = 0.5, CLEAR_R = 28, LOW_MAX = 12, DISCS = 16, FIRST_MAX = 6;

// ---------------------------------------------------------------- plant models (metres, standing at the origin)
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
/** Scale, lean `tilt` away from upright (toward +z), turn `yaw` about the vertical, then move. */
const T = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0, yaw = 0, tilt = 0, sx = 1, sy = sx, sz = sx) =>
  g.applyMatrix4(_m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(tilt, yaw, 0, 'YXZ')), _s.set(sx, sy, sz)));
type Geo = THREE.BufferGeometry;
const col = (g: Geo, c: string, jitter = 0.08): Geo => paint(g, c, jitter);
/** A leaf growing from (x, y, z): `len` long, `wid` wide, leaning `tilt` toward `yaw`. */
const leaf = (c: string, len: number, wid: number, yaw: number, tilt: number, x = 0, y = 0, z = 0) =>
  col(T(T(new THREE.SphereGeometry(1, 5, 3), 0, len / 2, 0, 0, 0, wid / 2, len / 2, wid * 0.12), x, y, z, yaw, tilt), c, 0.12);
const ball = (c: string, r: number, x: number, y: number, z: number, sy = 1, sxz = 1) => // (big ones rounder and evenly coloured: bushes, canopies)
  col(T(new THREE.SphereGeometry(r, r > 0.18 ? 9 : 6, r > 0.18 ? 6 : 4), x, y, z, 0, 0, sxz, sy, sxz), c, r > 0.18 ? 0.03 : 0.06);
/** A lumpy, faceted clump of leaves, like the crowns of world/Flora.js's trees: bushes and canopies. */
const clump = (c: string, r: number, x: number, y: number, z: number, sy = 1, sxz = 1) => {
  const g = new THREE.IcosahedronGeometry(r, 1), p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) { // (not indexed: a corner gets the same push in every facet that shares it)
    const px = p.getX(i) / r, py = p.getY(i) / r, pz = p.getZ(i) / r, k = 1 + 0.17 * Math.sin(px * 6.1 + x * 5 + pz * 2.3) * Math.cos(py * 5.3 + pz * 4.7 + z * 5);
    p.setXYZ(i, px * k * r, py * k * r, pz * k * r);
  }
  g.computeVertexNormals(); // (flat facets)
  return col(T(g, x, y, z, x * 9 + z * 5, 0, sxz, sy, sxz), c, 0.1);
};
/** A stem from (x, y, z): radius r0 at the foot, r1 at the tip, h long. */
const stick = (c: string, r0: number, r1: number, h: number, x = 0, y = 0, z = 0, yaw = 0, tilt = 0) =>
  col(T(T(new THREE.CylinderGeometry(r1, r0, h, 5), 0, h / 2, 0), x, y, z, yaw, tilt), c);
const cone = (c: string, r: number, h: number, x = 0, y = 0, z = 0, yaw = 0, tilt = 0, n = 6) => col(T(T(new THREE.ConeGeometry(r, h, n), 0, h / 2, 0), x, y, z, yaw, tilt), c);
const disc = (c: string, r: number, h: number, x: number, y: number, z: number, yaw = 0, tilt = 0) => col(T(new THREE.CylinderGeometry(r, r, h, 9), x, y, z, yaw, tilt), c);
/** n things round a circle: f(angle, index). */
const ring = (n: number, f: (a: number, i: number) => Geo | Geo[], a0 = 0): Geo[] => Array.from({ length: n }, (_, i) => f(a0 + (i / n) * Math.PI * 2, i)).flat();
/** A point d out from the stem toward angle a, y up. */
const at = (a: number, d: number, y = 0): [number, number, number] => [Math.sin(a) * d, y, Math.cos(a) * d];

/** What stays when a plant is picked, and the crop that goes. c = the plant's colours (data/forage.ts). */
const SHAPES: Record<Shape, (c: string[]) => { base: Geo[]; crop: Geo[]; leaves?: Geo }> = {
  // a clump of leaves with a few small flowers
  herb: c => ({
    base: ring(4, a => leaf(c[0], 0.14, 0.07, a, 0.8)),
    crop: [...ring(9, (a, i) => leaf(c[0], 0.3 + (i % 3) * 0.07, 0.11, a, 0.25 + (i % 4) * 0.2), 0.3),
      ...ring(3, a => [stick(c[0], 0.012, 0.008, 0.5, 0, 0, 0, a, 0.22), ball(c[1], 0.045, ...at(a, 0.11, 0.5))], 0.9)],
  }),
  // wild onion: hollow green shoots, round flower heads on tall stalks, a white bulb showing at the ground
  allium: c => ({
    base: ring(3, a => stick(c[0], 0.02, 0.015, 0.1, ...at(a, 0.04))),
    crop: [...ring(6, (a, i) => stick(c[0], 0.022, 0.008, 0.55 + (i % 3) * 0.12, 0, 0.02, 0, a, 0.16 + (i % 2) * 0.14)),
      ...ring(2, (a, i) => [stick(c[0], 0.016, 0.012, 0.95 + i * 0.15, 0, 0, 0, a, 0.07), ball(c[1], 0.085, ...at(a, 0.07 + i * 0.01, 0.97 + i * 0.15))], 0.5),
      ball(c[2], 0.07, 0, 0.03, 0, 0.9)],
  }),
  // radish / wasabi: a rosette of broad leaves round the top of a root
  rosette: c => ({
    base: ring(3, a => leaf(c[0], 0.12, 0.08, a, 1.1)),
    crop: [...ring(8, (a, i) => leaf(c[0], 0.36 + (i % 2) * 0.1, 0.17, a, 0.75 + (i % 3) * 0.15)), col(T(new THREE.CylinderGeometry(0.075, 0.085, 0.16, 7), 0, 0.07, 0), c[1])],
  }),
  // lotus: round pads on stalks over the water, a pink flower
  lotus: c => ({
    base: [stick(c[0], 0.02, 0.015, 0.3, 0.25, -0.1, 0.1), disc(c[0], 0.36, 0.025, 0.25, 0.2, 0.1, 0.4, 0.12)],
    crop: [stick(c[0], 0.02, 0.015, 0.55, -0.2, -0.1, -0.1), disc(c[0], 0.46, 0.025, -0.2, 0.45, -0.1, 1.3, -0.15),
      stick(c[0], 0.018, 0.014, 0.8, 0.05, -0.1, -0.3), ball(c[1], 0.1, 0.05, 0.78, -0.3, 1.5), ...ring(5, a => leaf(c[1], 0.16, 0.09, a, 0.75, 0.05, 0.68, -0.3))],
  }),
  // mountain yam: a vine of heart leaves up a stake, the tuber's shoulder at its foot
  vine: c => ({
    base: [stick(c[0], 0.03, 0.022, 1.35)],
    crop: [...ring(9, (a, i) => leaf(c[1], 0.2, 0.17, a * 2.4, 1.25, ...at(a * 2.4, 0.03, 0.2 + i * 0.12))),
      col(T(new THREE.CylinderGeometry(0.06, 0.075, 0.3, 6), 0.12, 0.08, 0.05, 0.6, 0.9), c[2])],
  }),
  // ginger: tall blades, a red flower cone low among them, the root's knuckle at the ground
  ginger: c => ({
    base: ring(3, a => leaf(c[0], 0.14, 0.06, a, 0.5)),
    crop: [...ring(6, (a, i) => leaf(c[0], 0.6 + (i % 3) * 0.12, 0.13, a, 0.28 + (i % 2) * 0.16)), cone(c[1], 0.07, 0.22, 0.1, 0.04, 0.06), ball(c[1], 0.04, 0.1, 0.27, 0.06),
      ball(c[2], 0.085, -0.06, 0.02, -0.05, 0.6)],
  }),
  // bamboo: two thin canes, and the brown shoots breaking the ground beside them
  shoots: c => ({
    base: [stick(c[1], 0.035, 0.028, 2.3, -0.28, 0, 0.05, 0.4, 0.04), stick(c[1], 0.03, 0.022, 1.8, -0.2, 0, -0.2, 2.2, 0.07),
      ...ring(6, (a, i) => leaf(c[1], 0.3, 0.07, a, 1.2, -0.28 + Math.sin(a) * 0.03, 1.5 + (i % 3) * 0.3, 0.05))],
    crop: [cone(c[0], 0.11, 0.42, 0.1, 0, 0.05, 0, 0.06, 7), cone(c[0], 0.085, 0.3, 0.3, 0, -0.12, 1, 0.1, 7), cone(c[0], 0.07, 0.22, 0.02, 0, 0.3, 2, 0.12, 7),
      cone('#4a3a22', 0.05, 0.16, 0.1, 0.3, 0.07, 0, 0.06, 7)],
  }),
  // kabocha: big leaves sprawling on the ground, a dark green squash and a ripe orange one
  squash: c => ({
    base: [...ring(5, (a, i) => leaf(c[0], 0.22, 0.2, a, 1.35 + (i % 2) * 0.08, ...at(a, 0.06, 0.05 + (i % 3) * 0.03))), stick(c[0], 0.02, 0.015, 0.7, 0, 0.03, 0, 1, 1.5), stick(c[0], 0.02, 0.015, 0.6, 0, 0.03, 0, 3.6, 1.5)],
    crop: [ball(c[2], 0.2, 0.42, 0.13, 0.28, 0.7), stick('#6a5a3a', 0.03, 0.022, 0.08, 0.42, 0.25, 0.28), ball(c[1], 0.19, -0.38, 0.12, -0.24, 0.72), stick('#6a5a3a', 0.028, 0.02, 0.08, -0.38, 0.23, -0.24)],
  }),
  // mushrooms round a rotting log
  mushrooms: c => ({
    base: [col(T(new THREE.CylinderGeometry(0.11, 0.13, 0.7, 7), 0, 0.1, 0, 0.4, Math.PI / 2), c[2], 0.15)],
    crop: [[0.18, 0.2, 0.2, 0.13], [-0.16, 0.24, 0.26, 0.1], [0.02, -0.24, 0.16, 0.11], [-0.26, -0.14, 0.12, 0.08], [0.3, -0.1, 0.13, 0.085]].flatMap(([x, z, h, r]) =>
      [stick(c[1], r * 0.4, r * 0.3, h, x, 0, z), ball(c[0], r, x, h, z, 0.62)]),
  }),
  // a berry bush
  bush: c => ({
    base: [clump(c[0], 0.38, 0, 0.32, 0, 0.85), clump(c[0], 0.3, 0.3, 0.26, 0.12, 0.85), clump(c[0], 0.28, -0.26, 0.24, -0.16, 0.85), clump(c[0], 0.24, 0.02, 0.5, 0.18, 0.85)],
    crop: ring(16, (a, i) => ball(c[1], 0.05, ...at(a * 2.3, 0.42 - (i % 4) * 0.055 + (i % 3) * 0.05, 0.18 + (i % 4) * 0.13))),
  }),
  // a pepper plant: red pods hanging under the leaves
  pepper: c => ({
    base: [stick('#5a6a2a', 0.02, 0.015, 0.5), ...ring(10, (a, i) => leaf(c[0], 0.24, 0.12, a * 1.7, 1.0 + (i % 3) * 0.15, 0, 0.25 + (i % 4) * 0.1, 0))],
    crop: ring(7, (a, i) => cone(c[1], 0.035, 0.17, ...at(a, 0.16 + (i % 2) * 0.06, 0.5 + (i % 3) * 0.06), a, Math.PI - 0.25, 5)),
  }),
  // a tea bush: clipped dark green, bright new tips on top
  tea: c => ({
    base: [clump(c[0], 0.45, 0, 0.36, 0, 0.9), clump(c[0], 0.34, 0.3, 0.3, 0.1, 0.9), clump(c[0], 0.32, -0.28, 0.3, -0.12, 0.9)],
    crop: ring(13, (a, i) => leaf(c[1], 0.2, 0.1, a, 0.45, ...at(a * 1.9, 0.1 + (i % 3) * 0.13, 0.7 - (i % 3) * 0.09))),
  }),
  // a small fruit tree: its crown is a soft round one of leaf clusters, like the forest's (leaves: world/Trees.ts)
  tree: c => ({
    base: [stick(c[0], 0.11, 0.07, 1.5, 0, 0, 0, 0.5, 0.06), stick(c[0], 0.06, 0.03, 0.9, 0.05, 1.3, 0.04, 0.8, 0.7), stick(c[0], 0.06, 0.03, 0.9, 0.05, 1.25, 0.04, 3.6, 0.75)],
    leaves: fruitCrown(c[1]),
    crop: ring(11, (a, i) => { const d = 0.55 + (i % 3) * 0.3; return ball(c[2], 0.115, ...at(a * 1.37, d + 0.08, 1.56 + (i % 4) * 0.13 - (d > 1 ? 0.08 : 0))); }),
  }),
  // a chestnut: the same small tree with spiny burrs in it and under it
  burrs: c => ({
    base: SHAPES.tree(c).base, leaves: fruitCrown(c[1], 73),
    crop: [...ring(8, (a, i) => col(T(new THREE.IcosahedronGeometry(0.1, 0), ...at(a * 1.37, 0.5 + (i % 3) * 0.3, 1.6 + (i % 4) * 0.12)), c[2], 0.2)),
      ...ring(4, a => col(T(new THREE.IcosahedronGeometry(0.11, 0), ...at(a, 0.75, 0.09), a), c[2], 0.2), 0.4)],
  }),
  // a short palm: dates in bunches, or coconuts, under the crown and one fallen at its foot
  palm: c => ({
    base: [...Array.from({ length: 5 }, (_, i) => col(T(new THREE.CylinderGeometry(0.11, 0.14, 0.62, 6), i * i * 0.022, 0.3 + i * 0.56, 0), c[0], 0.15)),
      ...ring(8, a => col(T(T(new THREE.ConeGeometry(0.22, 1.7, 3), 0, 0.85, 0, 0, 0, 1, 1, 0.3), 0.36, 2.95, 0, a, 1.15), c[1], 0.15))],
    crop: [...ring(4, (a, i) => ball(c[2], 0.13, 0.36 + Math.sin(a) * 0.2, 2.72 - (i % 2) * 0.06, Math.cos(a) * 0.2, 1.25)), ball(c[2], 0.13, 0.7, 0.1, 0.4, 1.1)],
  }),
  // a paddle cactus with magenta pears along the rims
  cactus: c => ({
    base: [ball(c[0], 0.32, 0, 0.3, 0, 1.15), ball(c[0], 0.26, 0.24, 0.72, 0, 1.2), ball(c[0], 0.24, -0.26, 0.66, 0.05, 1.2), ball(c[0], 0.2, 0.3, 1.1, 0, 1.2)].map(g => T(g, 0, 0, 0, 0, 0, 1, 1, 0.35)),
    crop: [[0.1, 0.68, 0], [0.4, 0.98, 0], [-0.36, 0.95, 0.02], [0.24, 1.36, 0], [-0.18, 0.9, 0.02], [0.44, 1.26, 0]].map(([x, y, z]) => ball(c[1], 0.075, x, y, z, 1.35)),
  }),
  // a ground nest with eggs
  nest: c => ({
    base: [col(T(new THREE.TorusGeometry(0.2, 0.075, 5, 10), 0, 0.07, 0, 0, Math.PI / 2), c[0], 0.25), disc('#5a4028', 0.18, 0.03, 0, 0.03, 0)],
    crop: [ball(c[1], 0.06, 0.06, 0.1, 0.03, 1.3), ball(c[1], 0.06, -0.06, 0.1, 0.02, 1.3), ball(c[1], 0.06, 0, 0.1, -0.07, 1.3)],
  }),
  // a wild hive on an old stump
  hive: c => ({
    base: [stick(c[0], 0.24, 0.19, 0.5), disc('#8a6a48', 0.19, 0.02, 0, 0.5, 0), stick(c[0], 0.07, 0.04, 0.3, 0.2, 0, 0.1, 1, 1.2)],
    crop: [ball(c[1], 0.2, 0, 0.72, 0, 1.2), ball(c[1], 0.15, 0, 0.94, 0), ball('#c8861a', 0.21, 0, 0.6, 0, 0.35), ball('#c8861a', 0.19, 0, 0.8, 0, 0.3), ball('#3a2a1a', 0.035, 0.17, 0.7, 0.08)],
  }),
  // grain: stalks with heavy heads (rice), or red stems under white flowers (buckwheat)
  grain: c => ({
    base: ring(6, (a, i) => stick(c[0], 0.014, 0.012, 0.14, ...at(a, 0.06 + (i % 2) * 0.05))),
    crop: ring(10, (a, i) => { const h = 0.72 + (i % 3) * 0.12, t = 0.1 + (i % 4) * 0.07, d = 0.05 + (i % 2) * 0.05;
      return [stick(c[0], 0.013, 0.008, h, ...at(a, d), a, t), ball(c[1], 0.04, ...at(a, d + Math.sin(t) * h, Math.cos(t) * h - 0.02), 2.3)]; }),
  }),
  // rock salt: a low stone crusted with white and pink crystals
  salt: c => ({
    base: [ball(c[0], 0.34, 0, 0.1, 0, 0.5), ball(c[0], 0.22, 0.26, 0.06, 0.1, 0.5)],
    crop: [[0, 0.26, 0, 0.13, 1], [0.14, 0.22, 0.1, 0.09, 2], [-0.15, 0.22, -0.04, 0.1, 1], [0.3, 0.16, 0.12, 0.08, 1], [-0.02, 0.2, -0.18, 0.08, 2], [0.1, 0.18, -0.12, 0.07, 1]].map(([x, y, z, r, k]) =>
      col(T(new THREE.OctahedronGeometry(r, 0), x, y, z, x * 9, 0.3, 1, 1.5, 1), c[k], 0.05)),
  }),
  // kelp thrown up on the sand beside a piece of driftwood
  kelp: c => ({
    base: [col(T(new THREE.CylinderGeometry(0.05, 0.07, 0.8, 5), 0.3, 0.06, -0.2, 0.7, Math.PI / 2), c[2], 0.15)],
    crop: [...ring(7, (a, i) => leaf(c[i % 2], 0.55 + (i % 3) * 0.14, 0.15, a, 1.42, 0, 0.03 + (i % 3) * 0.02, 0)), ball(c[1], 0.06, 0.2, 0.08, 0.25), ball(c[1], 0.05, -0.3, 0.07, 0.1)],
  }),
  // clams half buried in a mound of wet sand
  clams: c => ({
    base: [ball(c[0], 0.42, 0, 0, 0, 0.26)],
    crop: [[0.14, 0.1, 0.3], [-0.18, -0.06, 1.4], [0.02, -0.24, 2.6], [-0.06, 0.24, 4]].flatMap(([x, z, a]) =>
      [col(T(new THREE.SphereGeometry(0.12, 8, 5), x, 0.11, z, a, 0.55, 1, 0.42, 0.85), c[1], 0.04), col(T(new THREE.SphereGeometry(0.03, 5, 3), x - Math.sin(a) * 0.08, 0.07, z - Math.cos(a) * 0.08), '#8a6a5a')]),
  }),
  // what the trees let fall: a few lengths of dead branch lying on a patch of old leaves
  branches: c => ({
    base: [disc(c[1], 0.46, 0.012, 0, 0.012, 0), ...ring(6, (a, i) => leaf(c[1], 0.17, 0.13, a, 1.5, ...at(a, 0.16 + (i % 2) * 0.12, 0.03)), 0.4)],
    crop: [stick(c[0], 0.038, 0.02, 1.05, -0.42, 0.05, -0.12, 1.25, 1.5), stick(c[0], 0.032, 0.016, 0.9, 0.36, 0.06, 0.2, -1.85, 1.48), stick(c[0], 0.03, 0.014, 0.72, -0.12, 0.1, 0.32, 2.55, 1.46),
      stick(c[0], 0.018, 0.008, 0.36, 0.1, 0.1, 0, 0.8, 1.1), stick(c[0], 0.016, 0.008, 0.28, -0.25, 0.08, 0.1, 2.9, 1.2)],
  }),
  // a young stone pine with fat cones
  conifer: c => ({
    base: [stick(c[0], 0.09, 0.06, 0.7), cone(c[1], 0.62, 0.8, 0, 0.5, 0, 0, 0, 8), cone(c[1], 0.48, 0.7, 0, 1.0, 0, 0.4, 0, 8), cone(c[1], 0.32, 0.6, 0, 1.45, 0, 0.8, 0, 8)],
    crop: [...ring(6, (a, i) => ball(c[2], 0.065, ...at(a, 0.4 - (i % 3) * 0.1, 0.72 + (i % 3) * 0.42), 1.5)), ball(c[2], 0.07, 0.5, 0.06, 0.3, 1.5), ball(c[2], 0.07, -0.4, 0.06, -0.45, 1.5)],
  }),
};

const byD = (a: Grown, b: Grown) => a.d - b.d;
const LABEL = new Map<string, string>(); // item id -> its prompt (made once)

/** One shared material for every plant (their colours are painted per vertex); glowing crops get their own. */
function materials() {
  const plain = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  const glow = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, emissive: '#ffffff', emissiveIntensity: 0.3 });
  glow.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= diffuseColor.rgb;'); }; // glows in its own colour
  return { plain, glow };
}

export class Forage {
  /** Every plant on the continent. */
  spots: Grown[];
  /** Real time (ms) a picked plant takes to grow back; play-tests shorten it. */
  regrowMs = REGROW;
  private host: ForageHost;
  private root = new THREE.Group();
  private kinds = new Map<string, Kind>();
  private grid = new Map<string, Grown[]>();
  private near: Grown[] = []; // within SHOW_TALL at the last refill
  private at: Grown | null = null;
  private tgt: Target = { d: 0, x: 0, z: 0, label: '', act: () => this.press() };
  private glints: THREE.Points;
  private glintT = { value: 0 };
  private filledAt = new THREE.Vector3(1e9, 0, 1e9);
  private dirty = true; private scanT = 0; private saveT = -1; private toldFull = 0;
  private low: Grown[] = []; private lowLim = CLEAR_R; private lowT = 0; // the low plants nearest the player, nearest first; where the list ends (m)
  private discs: [number, number, number][] = Array.from({ length: DISCS }, () => [0, 0, 0]);
  private clearOut: [number, number, number][] = [];

  constructor(host: ForageHost) {
    this.host = host;
    this.root.name = 'forage'; host.scene.add(this.root);
    const L = host.land, C = host.colliders;
    const spots = forageSpots(L, (x, z, pad) => !!C?.inside(x, L.heightAt(x, z) + 0.3, z, pad));
    // a plant sits on the lowest ground under its foot, so nothing hangs in the air on a slope (marsh plants stand in the water)
    const seat = (s: Spot, p: Plant) => { const r = (p.trunk ?? FOOT) * s.s;
      return Math.max(Math.min(L.heightAt(s.x, s.z), L.heightAt(s.x + r, s.z), L.heightAt(s.x - r, s.z), L.heightAt(s.x, s.z + r), L.heightAt(s.x, s.z - r)), p.habitat === 'wet' ? 0.08 : -1e9); };
    this.spots = spots.map(s => ({ ...s, y: seat(s, PLANTS[s.item]), back: 0, d: 0, plant: PLANTS[s.item] }));
    const mats = materials();
    for (const g of this.spots) {
      const k = `${Math.floor(g.x / GRID)},${Math.floor(g.z / GRID)}`;
      (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(g);
      if (g.plant.trunk) C?.circle(g.x, g.z, g.plant.trunk * g.s, g.y + 2.2 * g.s, { noClimb: true });
      if (!this.kinds.has(g.item)) this.kinds.set(g.item, this.build(g.plant, mats));
    }
    // the glint over a plant ready to pick: one small additive point each, twinkling out of step
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(GLINTS * 3), 3)); gg.setAttribute('phase', new THREE.BufferAttribute(new Float32Array(GLINTS), 1));
    gg.setDrawRange(0, 0);
    this.glints = new THREE.Points(gg, new THREE.ShaderMaterial({
      uniforms: { uTime: this.glintT }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float phase; uniform float uTime; varying float vA;
        void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          float tw = pow(max(0.0, sin(uTime * 2.2 + phase * 6.283)), 6.0);
          vA = tw * smoothstep(${GLINT_R.toFixed(1)}, ${(GLINT_R * 0.6).toFixed(1)}, -mv.z); gl_PointSize = min(22.0, (4.0 + 8.0 * tw) * 14.0 / max(1.0, -mv.z) + 1.0); }`,
      fragmentShader: `varying float vA; void main() { vec2 p = gl_PointCoord - 0.5; float d = length(p);
          float a = (smoothstep(0.5, 0.0, d) * 0.5 + smoothstep(0.08, 0.0, min(abs(p.x), abs(p.y))) * smoothstep(0.5, 0.1, d)) * vA;
          gl_FragColor = vec4(1.0, 0.95, 0.72, 1.0) * a; }`,
    }));
    this.glints.frustumCulled = false; this.glints.renderOrder = 2; this.root.add(this.glints);
    addEventListener('pagehide', () => { if (this.saveT >= 0) this.save(); });
    this.load();
  }

  /** The two instanced meshes of one kind of plant. */
  private build(plant: Plant, mats: { plain: THREE.Material; glow: THREE.Material }): Kind {
    const parts = SHAPES[plant.shape](plant.c);
    const mesh = (geos: Geo[], mat: THREE.Material, name: string) => {
      const m = new THREE.InstancedMesh(mergeGeometries(geos), mat, CAP);
      m.count = 0; m.visible = false; m.name = name; m.receiveShadow = true; m.castShadow = !!plant.trunk; // (small plants: no shadow pass)
      this.root.add(m); return m;
    };
    const L = this.host.leaves; let leaf: THREE.InstancedMesh | null = null;
    if (parts.leaves && L) { // (white instance colours: the program the forest's leaves already use)
      leaf = new THREE.InstancedMesh(parts.leaves, L.material, CAP); leaf.count = 0; leaf.visible = false; leaf.name = `forage_${plant.item}_leaves`;
      leaf.setColorAt(0, new THREE.Color(1, 1, 1)); for (let i = 1; i < CAP; i++) leaf.setColorAt(i, new THREE.Color(1, 1, 1));
      leaf.customDepthMaterial = L.depth; leaf.castShadow = true; leaf.receiveShadow = true; this.root.add(leaf);
    } else if (parts.leaves) { const g = parts.leaves.toNonIndexed(); g.deleteAttribute('uv'); g.deleteAttribute('aOff'); parts.base.push(g); } // (no leaf material: the crown's cores alone, solid; its cards fold to nothing)
    return { plant, base: mesh(parts.base, mats.plain, `forage_${plant.item}`), crop: mesh(parts.crop, plant.glow ? mats.glow : mats.plain, `forage_${plant.item}_crop`), leaf };
  }

  /**
   * For the frame drawn at load (main.ts warmShaders): every kind in the scene, so a fruit tree's first shadow compiles
   * nothing when you first ride near one (a linked shader there was 100 ms in a frame). Returns the undo.
   */
  showFx(): () => void {
    const all = [...this.kinds.values()].flatMap(k => k.leaf ? [k.base, k.crop, k.leaf] : [k.base, k.crop]), was = all.map(m => [m.count, m.visible, m.frustumCulled] as const);
    for (const m of all) { m.count = 1; m.visible = true; m.frustumCulled = false; }
    return () => { all.forEach((m, i) => { [m.count, m.visible, m.frustumCulled] = was[i]; }); };
  }

  // ---------------------------------------------------------------- gathering (Interact: world/Interact.ts)
  /** The plant in reach as something for Interact to choose, with its prompt; null if none. Filled in, not made. */
  offer(): Target | null {
    const g = this.at; if (!g || !this.allowed()) return null;
    const o = this.tgt, p = this.host.player.pos;
    o.d = Math.hypot(g.x - p.x, g.z - p.z); o.x = g.x; o.z = g.z;
    o.label = LABEL.get(g.item) ?? LABEL.set(g.item, `Gather ${(ITEMS as Record<string, { name: string }>)[g.item].name}`).get(g.item)!;
    return o;
  }
  /** Gather the plant in reach. False when there is none. */
  press(): boolean {
    const g = this.at; if (!g || !this.allowed()) return false;
    this.gather(g);
    return true;
  }
  private allowed() {
    const P = this.host.player;
    return !P.dead && !P.uiOpen && !P.typing && !P.mount && !P.climb && !P.fishing && (this.host.canAct?.() ?? true);
  }
  private gather(g: Grown) {
    const H = this.host, it = (ITEMS as Record<string, { name: string; rarity: string }>)[g.item], [lo, hi] = g.plant.n;
    const n = lo + Math.floor(Math.random() * (hi - lo + 1));
    if (!H.inv.add(g.item, n)) {
      if (performance.now() - this.toldFull > 1500) { this.toldFull = performance.now(); H.toast(`Your bag is full: the ${it.name} stays where it grows`, '#e0a060'); }
      return;
    }
    g.back = Date.now() + this.regrowMs; this.at = null; this.dirty = true; this.saveSoon();
    H.inv.save();
    H.loot(`+${n} ${it.name}`, it.rarity === 'common' ? '#b8e08a' : (RARITY as Record<string, { color: string }>)[it.rarity].color);
    H.sfx?.noise(0.16, 2600, 900, 0.1, 1.2); H.sfx?.tone(0.1, 620, 930, 0.07, 'triangle'); // a rustle and a pluck
    H.drops?.(_v.set(g.x, g.y + Math.min(g.plant.top, 1.2) * 0.6, g.z).clone(), [g.item]);
  }

  // ---------------------------------------------------------------- per frame
  update(dt: number, t: number) {
    const H = this.host, P = H.player, p = P.pos as THREE.Vector3;
    this.glintT.value = t;
    if ((this.scanT -= dt) <= 0) { // plants growing back
      this.scanT = 1;
      const now = Date.now();
      for (const g of this.near) if (g.back && now >= g.back) { g.back = 0; this.dirty = true; this.saveSoon(); }
    }
    if (this.dirty || Math.hypot(p.x - this.filledAt.x, p.z - this.filledAt.z) > REFILL) { this.fill(p); this.lowT = 0; }
    if ((this.lowT -= dt) <= 0) { // the low plants within CLEAR_R, nearest first (clears())
      this.lowT = 0.25;
      const low = this.low; low.length = 0;
      for (const g of this.near) if (!g.plant.trunk && (g.d = Math.hypot(g.x - p.x, g.z - p.z)) < CLEAR_R) low.push(g);
      low.sort(byD);
      this.lowLim = low.length > LOW_MAX ? low[LOW_MAX].d : CLEAR_R; if (low.length > LOW_MAX) low.length = LOW_MAX;
    }
    // the plant in reach: the nearest one ready to pick
    let at: Grown | null = null, best = Infinity;
    if (this.allowed()) for (const g of this.near) {
      if (g.back) continue;
      const d = Math.hypot(g.x - p.x, g.z - p.z);
      if (d < (g.plant.trunk ? REACH_TALL : REACH) && d < best && Math.abs(g.y - p.y) < REACH_Y) { best = d; at = g; }
    }
    this.at = at;
    if (this.saveT >= 0 && (this.saveT -= dt) < 0) this.save();
  }

  /**
   * The discs of grass to part this frame ([x, z, radius], sixteen at most: world/Grass.ts setClear): `first` (the
   * shrines, camps and chests of world/Discovery.ts that are near) and then the low plants round the player. A disc
   * opens as you come nearer, so the grass does not pop.
   * @param first Discovery's discs, nearest first
   */
  clears(first: readonly [number, number, number][]): [number, number, number][] {
    const out = this.clearOut, p = this.host.player.pos as THREE.Vector3; out.length = 0;
    for (const c of first) if (out.length < FIRST_MAX && Math.hypot(c[0] - p.x, c[1] - p.z) - c[2] < 90) out.push(c);
    for (let i = 0; i < this.low.length && out.length < DISCS; i++) {
      const g = this.low[i], k = Math.min(1, (this.lowLim - Math.hypot(g.x - p.x, g.z - p.z)) / (this.lowLim * 0.3));
      if (k <= 0) continue;
      const d = this.discs[out.length]; d[0] = g.x; d[1] = g.z; d[2] = (CLEAR[g.plant.shape] ?? CLEAR_LOW) * g.s * k; out.push(d);
    }
    return out;
  }

  /** Refill the instanced meshes and the glints with the plants round p. */
  private fill(p: THREE.Vector3) {
    this.filledAt.copy(p); this.dirty = false;
    const r = Math.ceil(SHOW_TALL / GRID), ci = Math.floor(p.x / GRID), cj = Math.floor(p.z / GRID), now = Date.now();
    this.near.length = 0;
    for (const k of this.kinds.values()) { k.base.count = k.crop.count = 0; if (k.leaf) k.leaf.count = 0; }
    const gp = this.glints.geometry.getAttribute('position') as THREE.BufferAttribute, gph = this.glints.geometry.getAttribute('phase') as THREE.BufferAttribute;
    let glints = 0;
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) for (const g of this.grid.get(`${i},${j}`) ?? []) {
      const d = Math.hypot(g.x - p.x, g.z - p.z), k = this.kinds.get(g.item)!;
      if (d > (g.plant.trunk ? SHOW_TALL : SHOW_R) + REFILL || k.base.count >= CAP) continue;
      if (g.back && now >= g.back) g.back = 0;
      this.near.push(g);
      _m.compose(_v.set(g.x, g.y - 0.03, g.z), _q.setFromAxisAngle(_s.set(0, 1, 0), g.ry), _s.set(g.s, g.s, g.s));
      if (k.leaf) { k.leaf.setMatrixAt(k.base.count, _m); k.leaf.count = k.base.count + 1; }
      k.base.setMatrixAt(k.base.count++, _m);
      if (!g.back) {
        k.crop.setMatrixAt(k.crop.count++, _m);
        if (d < GLINT_R + REFILL && glints < GLINTS) { gp.setXYZ(glints, g.x, g.y + g.plant.top * g.s + 0.15, g.z); gph.setX(glints++, (g.x * 0.37 + g.z * 0.71) % 1); }
      }
    }
    for (const k of this.kinds.values()) for (const m of k.leaf ? [k.base, k.crop, k.leaf] : [k.base, k.crop]) {
      m.visible = m.count > 0; if (!m.count) continue;
      m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); // (so the frustum can cull a whole kind)
    }
    gp.needsUpdate = true; gph.needsUpdate = true; this.glints.geometry.setDrawRange(0, glints);
  }

  // ---------------------------------------------------------------- play-tests and the save
  /** Plants per region and per item, and how many are picked now. */
  counts() {
    const regions: Record<string, number> = {}, items: Record<string, number> = {};
    for (const g of this.spots) { regions[g.region] = (regions[g.region] ?? 0) + 1; items[g.item] = (items[g.item] ?? 0) + 1; }
    return { total: this.spots.length, picked: this.spots.filter(g => g.back).length, regions, items };
  }
  /** The plant Interact would gather now, if any. */
  get target(): Spot | null { return this.at; }
  /** Grow every picked plant back at once. */
  regrowAll() { for (const g of this.spots) g.back = 0; this.dirty = true; this.save(); }

  private saveSoon() { if (this.saveT < 0) this.saveT = 0.5; }
  /** Write the picked plants and when each returns. */
  save() {
    this.saveT = -1;
    const now = Date.now(), picked: Record<string, number> = {};
    for (const g of this.spots) if (g.back > now) picked[g.id] = g.back;
    try { localStorage.setItem(KEY, JSON.stringify({ v: 1, picked })); } catch { /* storage blocked: the plants forget on reload */ }
  }
  private load() {
    let d: any; try { d = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return; }
    if (!d?.picked || typeof d.picked !== 'object') return;
    const now = Date.now();
    for (const g of this.spots) { const back = d.picked[g.id]; if (Number.isFinite(back) && back > now) g.back = Math.min(back, now + REGROW); }
  }
}
