import * as THREE from 'three';
import { rng } from './noise.js';
import { TOWNS } from '../data/world.js';

/**
 * The Warden arenas (data/world.js BOSS_SITES): each its own place, built from its Warden's lore, element and land,
 * instead of ten copies of one stone circle. Author: Claude.
 *
 * Every arena keeps the same bones, so it plays the same: a level floor 46 m round (the bake's pad, 55 m) with nothing
 * solid on it, a readable rim of solid pieces from 47 m out (the camera, 6 m behind a fighter, meets them only at the
 * very edge), the way in toward the continent's centre (where the trail arrives: world/trails.js), and the landmark
 * of the place behind the far rim, outside the fight. What changes is what all of that is made of:
 *  - the floor: its own painted texture (same program as the town paving: nothing new to compile), and flat inlays on
 *    it (stone, metal, water, glowing seams), drawn in front of it by their polygon offset;
 *  - the rim and the landmark: models built by tools/blender/build_arenas.py (manifest "arenas"), placed at their real
 *    size and instanced, plus procedural posts, walls and gates in the town materials;
 *  - the light: the lantern pool's lights (world/Places.js lanternFires) take each arena's own colour: no new lights;
 *  - the air: world/ArenaFx.ts.
 * Story spots are kept clear: the ways in, the banner at the Aurox's heart, the Amberwood shrine and its thorns.
 */

/** The models in public/assets/arenas (tools/blender/build_arenas.py). */
export const ARENA_PIECES = ['heart_oak', 'flagship', 'eldest_tree', 'glass_spire', 'great_anvil', 'frost_gate', 'sand_gate', 'lighthouse',
  'clock_tower', 'moon_pavilion', 'menhir', 'piling', 'bramble_arch', 'crystal_cluster', 'forge_stack', 'ice_wall', 'colonnade', 'reef_rock', 'half_gear', 'hedge'];

const TAU = Math.PI * 2, R = Math.random;
const INLAY_LIFT = 0.012; // m over the floor (and a stronger polygon offset): flat inlays never flicker with it

/**
 * Each Warden's arena: floor texture (`tex`, metres per tile, polar: laid in rings round the centre), how rough it is,
 * the colour of its glowing inlays and of its lights (linear rgb, the flame's outer colour), and what ArenaFx floats there.
 */
export const ARENA_THEME = {
  grovekeeper_aurox: { tex: 'grove', tile: 11, rough: 0.95, glow: '#7ad84a', fire: [1, 0.55, 0.16], fx: 'pollen' },
  drowned_matriarch: { tex: 'deck', tile: 6, rough: 0.5, glow: '#3ae0c0', fire: [1, 0.62, 0.22], fx: 'marsh' },
  elder_thornwyrm: { tex: 'leaves', tile: 5, rough: 0.92, glow: '#ff9a30', fire: [1, 0.42, 0.08], fx: 'leaves' },
  stormglass_roc: { tex: 'slate', tile: 6, rough: 0.55, glow: '#8ad0ff', fire: [0.35, 0.68, 1], fx: 'glass' },
  pyrelord_vulkara: { tex: 'basalt', tile: 9, rough: 0.85, glow: '#ff5a10', fire: [1, 0.3, 0.04], fx: 'embers' },
  hoarfrost_colossus: { tex: 'ice', tile: 8, rough: 0.28, glow: '#7ad8ff', fire: [0.45, 0.75, 1], fx: 'frost' },
  sultan_scarabex: { tex: 'court', tile: 3, rough: 0.85, glow: '#ffc83a', fire: [1, 0.55, 0.14], fx: 'sand' },
  leviathan_moray: { tex: 'reef', tile: 6, rough: 0.5, glow: '#3affd0', fire: [0.2, 1, 0.82], fx: 'sea' },
  unwound_automaton: { tex: 'dial', tile: 4, rough: 0.8, glow: '#ffbf50', fire: [1, 0.6, 0.2], fx: 'sparks' },
  faceless_gardener: { tex: 'gravel', tile: 3.2, polar: 40, inner: '#d4d0d4', outer: '#c4c0c6', rough: 0.9, glow: '#ff8ad8', fire: [0.8, 0.45, 1], fx: 'petals' },
};

// ---------------------------------------------------------------- floor textures (painted at load)
/** Draw `fn(x, y)` at (x, y) and wherever it would wrap round a tiling canvas of size s (shapes up to `r` px). */
function wrap(s, x, y, r, fn) { for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) if (x + ox > -r && x + ox < s + r && y + oy > -r && y + oy < s + r) fn(x + ox, y + oy); }
const rgb = (r, g, b, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;
const jit = (c, k) => { const l = (R() - 0.5) * k; return c.map(v => v + l + (R() - 0.5) * k * 0.2); }; // (lighter or darker, hardly another hue)
function blobs(g, s, n, rad, col, a) { for (let i = 0; i < n; i++) { const x = R() * s, y = R() * s, r = rad[0] + R() * (rad[1] - rad[0]), c = jit(col, 24); wrap(s, x, y, r, (px, py) => { g.fillStyle = rgb(...c, a * (0.5 + R() * 0.5)); g.beginPath(); g.ellipse(px, py, r, r * (0.5 + R() * 0.5), R() * 3, 0, TAU); g.fill(); }); } }
function specks(g, s, n, col, a, size = 2) { for (let i = 0; i < n; i++) { g.fillStyle = rgb(...jit(col, 30), a * R()); g.fillRect(R() * s, R() * s, 1 + R() * size, 1 + R() * size); } }
/** An irregular polygon round (x, y): a flagstone, a slate slab, a pebble. */
function stoneShape(g, x, y, rx, ry, rot, n = 7) { g.beginPath(); for (let k = 0; k < n; k++) { const a = k / n * TAU, j = 0.78 + R() * 0.3; const px = Math.cos(a) * rx * j, py = Math.sin(a) * ry * j; g[k ? 'lineTo' : 'moveTo'](x + px * Math.cos(rot) - py * Math.sin(rot), y + px * Math.sin(rot) + py * Math.cos(rot)); } g.closePath(); }
/** A crack: a jagged walk from (x, y). */
function crack(g, s, x, y, len, col, w) { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x, y); let a = R() * TAU; for (let i = 0; i < len; i++) { a += (R() - 0.5) * 1.2; x += Math.cos(a) * 9; y += Math.sin(a) * 9; g.lineTo(x, y); } g.stroke(); }

const PAINT = {
  grove(g, s) { // moss and turf over worn flagstones
    g.fillStyle = '#4b5a2a'; g.fillRect(0, 0, s, s);
    blobs(g, s, 260, [6, 26], [88, 110, 52], 0.35); blobs(g, s, 120, [4, 14], [52, 66, 30], 0.4);
    for (let i = 0; i < 9; i++) { const x = R() * s, y = R() * s, rx = 26 + R() * 30, ry = 20 + R() * 22, rot = R() * 3, c = jit([112, 112, 92], 20);
      wrap(s, x, y, 80, (px, py) => { stoneShape(g, px, py, rx, ry, rot); g.fillStyle = rgb(...c); g.fill(); g.strokeStyle = 'rgba(30,34,18,.7)'; g.lineWidth = 3; g.stroke(); }); }
    blobs(g, s, 140, [5, 18], [90, 116, 50], 0.55); // moss creeping over the stones' edges
    for (let i = 0; i < 900; i++) { const x = R() * s, y = R() * s; g.strokeStyle = rgb(...jit([120, 150, 60], 40), 0.5); g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (R() - 0.5) * 4, y - 3 - R() * 5); g.stroke(); }
    specks(g, s, 2500, [20, 20, 10], 0.25);
  },
  deck(g, s) { // a ship's deck: weathered planks, dark seams, treenails, wet patches
    g.fillStyle = '#3a3226'; g.fillRect(0, 0, s, s);
    const n = 12, h = s / n;
    for (let r = 0; r < n; r++) {
      let x = -((r * 97) % 140);
      while (x < s) { const w = 120 + R() * 160, c = jit([96, 82, 62], 26);
        g.fillStyle = rgb(...c); g.fillRect(x + 1, r * h + 2, w - 2, h - 4);
        for (let k = 0; k < 7; k++) { g.fillStyle = rgb(40, 32, 22, 0.18 + R() * 0.2); g.fillRect(x + 2, r * h + 4 + R() * (h - 8), w - 4, 1); }
        for (const ex of [x + 6, x + w - 8]) for (const ey of [r * h + h * 0.3, r * h + h * 0.7]) { g.fillStyle = 'rgba(30,24,16,.8)'; g.fillRect(ex, ey, 3, 3); }
        x += w; }
    }
    blobs(g, s, 40, [20, 60], [30, 40, 32], 0.22); specks(g, s, 3000, [10, 8, 4], 0.25);
  },
  leaves(g, s) { // fallen amber leaves over dark earth and roots
    g.fillStyle = '#4a3220'; g.fillRect(0, 0, s, s);
    blobs(g, s, 200, [8, 30], [80, 54, 30], 0.35);
    for (let i = 0; i < 40; i++) crack(g, s, R() * s, R() * s, 6 + R() * 8, 'rgba(40,24,12,.55)', 2 + R() * 3); // twigs and root hairs
    const cols = [[200, 80, 30], [224, 122, 40], [168, 58, 24], [216, 154, 58], [138, 90, 42], [190, 110, 50]];
    for (let i = 0; i < 520; i++) { const x = R() * s, y = R() * s, l = 7 + R() * 9, rot = R() * TAU, c = jit(cols[i % cols.length], 30);
      wrap(s, x, y, 18, (px, py) => { g.save(); g.translate(px, py); g.rotate(rot); g.fillStyle = rgb(...c, 0.95); g.beginPath(); g.ellipse(0, 0, l, l * 0.45, 0, 0, TAU); g.fill(); g.strokeStyle = 'rgba(60,30,10,.5)'; g.lineWidth = 1; g.beginPath(); g.moveTo(-l, 0); g.lineTo(l, 0); g.stroke(); g.restore(); }); }
    specks(g, s, 2000, [20, 10, 4], 0.3);
  },
  slate(g, s) { // wind-scoured slate slabs, glass glinting in the joints
    g.fillStyle = '#3a424c'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 26; i++) { const x = R() * s, y = R() * s, rx = 40 + R() * 50, ry = 22 + R() * 30, rot = (R() - 0.5) * 0.6, c = jit([92, 104, 118], 22);
      wrap(s, x, y, 100, (px, py) => { stoneShape(g, px, py, rx, ry, rot, 5); g.fillStyle = rgb(...c); g.fill(); g.strokeStyle = 'rgba(24,28,34,.8)'; g.lineWidth = 2.5; g.stroke(); }); }
    for (let i = 0; i < 260; i++) { const x = R() * s, y = R() * s; g.strokeStyle = rgb(170, 186, 200, 0.12 + R() * 0.12); g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 30 + R() * 50, y + 6 + R() * 8); g.stroke(); } // scoured streaks
    specks(g, s, 900, [210, 240, 255], 0.9, 2); specks(g, s, 2500, [10, 12, 16], 0.3);
  },
  basalt(g, s) { // tops of columnar basalt, cracked, red-brown in the joints
    g.fillStyle = '#140f0e'; g.fillRect(0, 0, s, s);
    const hx = s / 6; // (6 columns and 8 rows: an even count of each, so the tile wraps)
    for (let j = -1; j <= 8; j++) for (let i = -1; i <= 7; i++) {
      const cx = i * hx + (j % 2 ? hx / 2 : 0), cy = j * (s / 8), c = jit([46, 40, 38], 14);
      g.beginPath(); for (let k = 0; k < 6; k++) { const a = k / 6 * TAU + Math.PI / 6, rr = hx * 0.53 * (0.9 + R() * 0.1); g[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
      g.closePath(); g.fillStyle = rgb(...c); g.fill(); g.strokeStyle = 'rgba(70,26,14,.6)'; g.lineWidth = 2; g.stroke();
    }
    for (let i = 0; i < 30; i++) crack(g, s, R() * s, R() * s, 3 + R() * 5, 'rgba(8,6,6,.8)', 1.5);
    specks(g, s, 2500, [90, 70, 64], 0.25); specks(g, s, 300, [255, 120, 40], 0.5, 1.5);
  },
  ice(g, s) { // blue glacier ice, cracked, snow blown over it
    g.fillStyle = '#9cc0d6'; g.fillRect(0, 0, s, s);
    blobs(g, s, 120, [20, 70], [176, 210, 232], 0.25); blobs(g, s, 60, [10, 40], [110, 150, 182], 0.25);
    for (let i = 0; i < 28; i++) crack(g, s, R() * s, R() * s, 6 + R() * 14, 'rgba(236,248,255,.75)', 1 + R() * 1.5);
    for (let i = 0; i < 18; i++) crack(g, s, R() * s, R() * s, 4 + R() * 8, 'rgba(70,110,146,.6)', 1);
    for (let i = 0; i < 26; i++) { const x = R() * s, y = R() * s, r = 18 + R() * 50; wrap(s, x, y, r, (px, py) => { const gr = g.createRadialGradient(px, py, 0, px, py, r); gr.addColorStop(0, 'rgba(250,252,255,.85)'); gr.addColorStop(1, 'rgba(250,252,255,0)'); g.fillStyle = gr; g.beginPath(); g.ellipse(px, py, r, r * 0.6, 0, 0, TAU); g.fill(); }); }
    specks(g, s, 1500, [255, 255, 255], 0.6);
  },
  court(g, s) { // sandstone flags with lapis and gold set at their corners, sand blown into the joints
    g.fillStyle = '#8a6a48'; g.fillRect(0, 0, s, s);
    const n = 4, w = s / n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { g.fillStyle = rgb(...jit([206, 168, 118], 18)); g.fillRect(i * w + 3, j * w + 3, w - 6, w - 6); }
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const x = i * w, y = j * w; wrap(s, x, y, 20, (px, py) => { g.save(); g.translate(px, py); g.rotate(Math.PI / 4); g.fillStyle = (i + j) % 2 ? '#2c4c7a' : '#c8962e'; g.fillRect(-11, -11, 22, 22); g.strokeStyle = '#e8d0a0'; g.lineWidth = 2; g.strokeRect(-11, -11, 22, 22); g.restore(); }); }
    specks(g, s, 3500, [120, 90, 60], 0.35);
    for (let i = 0; i < 20; i++) { const x = R() * s, y = R() * s, r = 30 + R() * 70; wrap(s, x, y, r, (px, py) => { const gr = g.createRadialGradient(px, py, 0, px, py, r); gr.addColorStop(0, 'rgba(226,194,140,.75)'); gr.addColorStop(1, 'rgba(226,194,140,0)'); g.fillStyle = gr; g.beginPath(); g.ellipse(px, py, r, r * 0.45, R() * 3, 0, TAU); g.fill(); }); }
  },
  reef(g, s) { // tide-worn rock: barnacles, weed, pools
    g.fillStyle = '#34444a'; g.fillRect(0, 0, s, s);
    blobs(g, s, 220, [10, 34], [64, 82, 88], 0.4); blobs(g, s, 80, [8, 22], [40, 70, 50], 0.35);
    for (let i = 0; i < 14; i++) { const x = R() * s, y = R() * s, r = 14 + R() * 26; wrap(s, x, y, r + 4, (px, py) => { g.fillStyle = '#16323a'; g.beginPath(); g.ellipse(px, py, r, r * 0.7, R() * 3, 0, TAU); g.fill(); g.strokeStyle = 'rgba(120,200,190,.35)'; g.lineWidth = 2; g.stroke(); }); }
    for (let i = 0; i < 700; i++) { const x = R() * s, y = R() * s, r = 1.5 + R() * 2.5; g.fillStyle = rgb(...jit([200, 196, 180], 20), 0.85); g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.fillStyle = 'rgba(40,40,36,.8)'; g.beginPath(); g.arc(x, y, r * 0.35, 0, TAU); g.fill(); }
    specks(g, s, 220, [255, 130, 120], 0.8, 2.5); specks(g, s, 2000, [8, 14, 16], 0.3);
  },
  dial(g, s) { // dark dressed stone in metre slabs, brass rivets at the joints
    g.fillStyle = '#26231e'; g.fillRect(0, 0, s, s);
    const n = 4, w = s / n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { g.fillStyle = rgb(...jit([74, 70, 60], 14)); g.fillRect(i * w + 2, j * w + 2, w - 4, w - 4); }
    blobs(g, s, 80, [10, 30], [90, 86, 74], 0.2); specks(g, s, 3500, [16, 14, 10], 0.35);
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) wrap(s, i * w, j * w, 8, (px, py) => { g.fillStyle = '#b8903e'; g.beginPath(); g.arc(px, py, 5, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,230,160,.6)'; g.beginPath(); g.arc(px - 1.5, py - 1.5, 2, 0, TAU); g.fill(); });
  },
  gravel(g, s) { // raked gravel: grooves along u (laid in rings: they run round the garden)
    g.fillStyle = '#a8a4a2'; g.fillRect(0, 0, s, s);
    const n = 12, h = s / n;
    for (let y = 0; y < s; y++) { const q = (y / h) % 1, k = Math.sin(q * TAU) * 0.7 + Math.sin(q * TAU * 2) * 0.3; g.fillStyle = k > 0 ? `rgba(255,255,255,${k * 0.32})` : `rgba(34,30,40,${-k * 0.5})`; g.fillRect(0, y, s, 1); }
    for (let i = 0; i < 9000; i++) { const x = R() * s, y = R() * s, l = 120 + R() * 110; g.fillStyle = rgb(l, l - 3, l + 4, 0.55); g.fillRect(x, y, 2, 2); }
    specks(g, s, 2500, [60, 56, 62], 0.4);
  },
};

let FLOOR = null;
/**
 * The arenas' materials, added to Places' set (`M`): a floor per arena (its own painted texture, the paving's program),
 * flat inlays (stone, metal, water) a step in front of it, a glow per arena (registered in glowMats: brighter by night),
 * and ice / metal for the pieces built here.
 * @param {Record<string, THREE.Material>} M @param {{map: THREE.Texture, normal: THREE.Texture}[]} T Places' textures
 * @param {{mat: THREE.Material, day: number, night: number}[]} glowMats @param {Function} canvasTex Places' painter
 */
export function arenaMaterials(M, T, glowMats, canvasTex) {
  const std = o => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, ...o });
  const front = (k = 2) => ({ polygonOffset: true, polygonOffsetFactor: -k, polygonOffsetUnits: -4 * k });
  FLOOR ??= {};
  for (const [id, th] of Object.entries(ARENA_THEME)) {
    const t = FLOOR[th.tex] ??= canvasTex(512, PAINT[th.tex], { normal: th.tex === 'ice' ? 1.2 : th.tex === 'gravel' ? 2 : 3 });
    M[`floor_${id}`] = std({ map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughness: th.rough, ...front(1) });
    const glow = M[`glow_${id}`] = new THREE.MeshStandardMaterial({ color: '#101010', emissive: th.glow, emissiveIntensity: 1, roughness: 0.6, ...front(3) });
    glowMats.push({ mat: glow, day: 0.55, night: 0.85 }); // (thin lines: brighter and the bloom turns them white by night)
  }
  M.inlay = std({ map: T.stone.map, normalMap: T.stone.normal, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.9, ...front(2) });
  M.inlayPaint = std({ map: T.plaster.map, normalMap: T.plaster.normal, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.9, ...front(2) }); // (its colour as given: snow, lily pads, lapis, red stone)
  M.inlayMetal = std({ map: T.plaster.map, roughness: 0.5, metalness: 0.6, ...front(2) }); // (more and the bright sky turned dark iron white)
  M.inlayWater = std({ map: T.plaster.map, roughness: 0.06, metalness: 0.3, ...front(2) });
  M.metal = std({ map: T.plaster.map, roughness: 0.42, metalness: 0.78, side: THREE.DoubleSide });
  M.ice = std({ map: T.plaster.map, roughness: 0.16, metalness: 0.05, emissive: '#0c2234', emissiveIntensity: 1 });
}
/** Bucket kinds that lie flat on the floor: no shadow to cast. */
export const FLAT_KIND = /^(floor_|glow_|inlay)/;

// ---------------------------------------------------------------- building helpers
/**
 * Build one Warden's arena into the buckets.
 * @param {object} C Places' helpers: { B, col, land, pre, place, box, cyl, paveRing, paveStrip, drape, lanternAt, fireAt, PAVE_LIFT }
 * @param {{warden: string, p: number[], r: number}} b the site
 */
export function buildArena(C, b) {
  const [ax, az] = b.p, th = ARENA_THEME[b.warden] ?? ARENA_THEME.grovekeeper_aurox;
  const A = { ...C, th, id: b.warden, ax, az, ay: C.land.heightAt(ax, az), ta: Math.atan2(-az, -ax), r: rng(ax * 7 + az * 13), site: b };
  floor(A);
  (LAYOUT[b.warden] ?? LAYOUT.grovekeeper_aurox)(A);
  // the arena's own light over its floor by night: the lantern pool's lights, no flame drawn (the rim's fires are 47 m out, past
  // the pool's reach from the middle), one over the heart and four between it and the rim
  A.fireAt(ax, A.ay + 4.5, az, th.fire, true); // (low: a pool light 8 m up was a sixteenth as bright on the floor as a lantern's)
  for (let k = 0; k < 4; k++) { const [x, z, y] = at(A, A.ta + Math.PI / 4 + k * Math.PI / 2, 27); A.fireAt(x, y + 4, z, th.fire, true); }
}
/** World [x, z, ground y] at angle a, `d` m from the centre. */
const at = (A, a, d) => { const x = A.ax + Math.cos(a) * d, z = A.az + Math.sin(a) * d; return [x, z, A.land.heightAt(x, z)]; };
/** Facing the centre from angle a (a model's front, +z, toward the middle). */
const faceIn = a => -a - Math.PI / 2;
/** Along the rim at angle a: a wall's length (its x) tangential. (The same turn as faceIn: facing the middle, x runs round.) */
const along = faceIn;
/** n spots round the rim at d m, the way in (and `skip` angles) left open by `gap` rad: fn(x, z, y, a, i). */
function rim(A, n, d, fn, gap = 0.3, skip = [], phase = 0.5) {
  for (let i = 0; i < n; i++) {
    const a = A.ta + (i + phase) / n * TAU;
    if ([A.ta, ...skip].some(s => Math.abs(Math.atan2(Math.sin(a - s), Math.cos(a - s))) < gap)) continue;
    const [x, z, y] = at(A, a, d); fn(x, z, y, a, i);
  }
}
/**
 * A Blender piece at its real size times k (sunk `sink` m), turned ry, solid as it is drawn (Places.js solid: the circles
 * and boxes laid round them had stood a metre and more off the stone, or short of it); false if its model did not load.
 * Trees keep their trunk circles (a crown is not a wall); a bramble arch is not for climbing.
 */
function piece(A, kind, x, z, ry, k = 1, sink = 0, y = A.land.heightAt(x, z)) {
  const pm = A.pre[`arena_${kind}`]; if (!pm) return false;
  A.B.place(`arena_${kind}`, x, y - sink, z, ry, pm.width * pm.native * k);
  if (A.solid && !TREES.has(kind)) A.solid(`arena_${kind}`, x, y - sink, z, ry, pm.width * pm.native * k, kind === 'bramble_arch' ? { noClimb: true } : undefined);
  return true;
}
const TREES = new Set(['heart_oak', 'eldest_tree']);
/** Lift a flat (draped) inlay a hair over the floor. */
const lift = g => g.translate(0, INLAY_LIFT, 0);
/** A flat band round the centre from r0 to r1. */
const band = (A, r0, r1, seg = 128) => lift(A.paveRing(A.land, A.ax, A.az, r0, r1, seg));
/** A flat strip from (r0 at angle a) outward to r1, w wide. */
const spoke = (A, a, r0, r1, w) => lift(A.paveStrip(A.land, A.ax + Math.cos(a) * r0, A.az + Math.sin(a) * r0, a, r1 - r0, w));
/** A flat disc of radius r at (x, z). */
const disc = (A, x, z, r, seg = 20) => lift(A.paveRing(A.land, x, z, 0, r, seg));
/** A flat path along points [[x, z], ...] w wide (cracks, seams, roots). */
function path(A, pts, w, kind, color) { for (let i = 1; i < pts.length; i++) { const [x0, z0] = pts[i - 1], [x1, z1] = pts[i]; A.B.add(kind, lift(A.paveStrip(A.land, x0, z0, Math.atan2(z1 - z0, x1 - x0), Math.hypot(x1 - x0, z1 - z0) + w * 0.5, w)), color, 0); } }
/** A jagged walk out from (x, z): points every `step` m, turning up to `turn` rad, `n` steps, heading `a`. */
function walk(A, x, z, a, n, step, turn) { const pts = [[x, z]]; for (let i = 0; i < n; i++) { a += (A.r() - 0.5) * turn; x += Math.cos(a) * step; z += Math.sin(a) * step; pts.push([x, z]); } return pts; }

/** The floor: the inner disc and the outer ring in the arena's own material, its own tint each; uv by world or in rings. */
function floor(A) {
  const { th, id } = A;
  for (const [r0, r1, c] of [[0, 31, th.inner ?? '#ffffff'], [31, 46, th.outer ?? '#d8d8d8']]) {
    const g = A.paveRing(A.land, A.ax, A.az, r0, r1, 96);
    if (th.polar) { // u round the ring (a whole number of tiles, so the seam matches), v outward: the texture's rows run round the centre
      const p = g.attributes.position, uv = new Float32Array(p.count * 2);
      for (let i = 0; i < p.count; i++) { const dx = p.getX(i) - A.ax, dz = p.getZ(i) - A.az; let a = Math.atan2(dz, dx) / TAU; if (a < 0) a += 1; uv[i * 2] = a * th.polar; uv[i * 2 + 1] = Math.hypot(dx, dz) / th.tile; }
      // (the vertex on the seam belongs to both ends: the grid's last column repeats the first at a = 1)
      const segs = 97, nv = p.count / segs; for (let i = 0; i < nv; i++) uv[(i * segs + 96) * 2] = th.polar;
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); A.B.add(`floor_${id}`, g, c, 0, 0);
    } else A.B.add(`floor_${id}`, g, c, th.tile, 0);
  }
}

/** A torii in this arena's materials: posts / beams (kind, colour), cap and feet. */
function gate(A, s = 1.5, post = ['wood', '#3a2618'], cap = ['roof', '#2a2a2e'], foot = ['stone', '#3a3a3a'], d = 52) {
  const [x, z, y] = at(A, A.ta, d), ry = -A.ta + Math.PI / 2, cos = Math.cos(ry), sin = Math.sin(ry), P = (geo, lx, ly) => A.place(geo, x + lx * cos * s, y + ly * s, z - lx * sin * s, ry);
  for (const sx of [-1, 1]) { A.B.add(post[0], P(A.cyl(0.32 * s, 0.38 * s, 7 * s, 14), sx * 2.6, 3.5), post[1]); A.B.add(foot[0], P(A.cyl(0.5 * s, 0.55 * s, 0.6 * s, 14), sx * 2.6, 0.3), foot[1]); A.col.circle(x + sx * 2.6 * cos * s, z - sx * 2.6 * sin * s, 0.45 * s, y + 7.5 * s, { noClimb: true }); }
  A.B.add(post[0], P(A.box(6.4 * s, 0.4 * s, 0.4 * s), 0, 5.6), post[1]);
  A.B.add(post[0], P(A.box(8.2 * s, 0.5 * s, 0.6 * s), 0, 6.9), post[1]);
  A.B.add(cap[0], P(A.box(8.6 * s, 0.3 * s, 0.8 * s), 0, 7.3), cap[1], 1);
  A.B.add(post[0], P(A.box(0.3 * s, 1.3 * s, 0.3 * s), 0, 6.25), post[1]);
  return { x, z, y, ry, s };
}
/** A post `h` m tall with a light at its top (a lamp box of `lamp` kind/colour); its flame in the lantern pool. */
function lampPost(A, x, z, h, post, lamp, tint = A.th.fire) {
  const y = A.land.heightAt(x, z);
  A.B.add(post[0], A.place(A.cyl(0.13, 0.17, h, 8), x, y + h / 2, z), post[1]);
  A.B.add(post[0], A.place(A.box(0.6, 0.12, 0.6), x, y + h, z), post[1]);
  A.B.add(lamp[0], A.place(A.box(0.42, 0.5, 0.42), x, y + h + 0.32, z, A.r() * 3), lamp[1], 0);
  A.B.add(post[0], A.place(new THREE.ConeGeometry(0.42, 0.3, 4), x, y + h + 0.72, z, Math.PI / 4), post[1]);
  A.col.circle(x, z, 0.3, y + h + 0.8, { noClimb: true });
  A.fireAt(x, y + h + 0.32, z, tint);
}

// ---------------------------------------------------------------- the ten arenas
const LAYOUT = {
  /** The Oak Circle: General Sōen's grove. A mossed stone circle on old flagstones, the grove's eldest oak behind it. */
  grovekeeper_aurox(A) {
    const { B, r } = A;
    for (let i = 0; i < 40; i++) { // a ring of flagstones round the inner floor
      const a = i / 40 * TAU + (r() - 0.5) * 0.03, d = 31 + (r() - 0.5) * 0.6, [x, z] = at(A, a, d);
      B.add('inlay', lift(A.paveStrip(A.land, x - Math.sin(a) * 1.0, z + Math.cos(a) * 1.0, a - Math.PI / 2, 2.0 + r() * 0.3, 2.4 + r() * 0.6)), ['#b4ae9c', '#a8a490', '#bcb6a4'][i % 3], 0);
    }
    B.add('inlay', disc(A, A.ax, A.az, 4.2, 28), '#a8a492', 0); // the heart stone
    B.add(`glow_${A.id}`, band(A, 4.4, 4.7, 48), '#ffffff', 0); B.add(`glow_${A.id}`, band(A, 29.3, 29.55), '#ffffff', 0);
    for (let k = 0; k < 6; k++) { const a = A.ta + k / 6 * TAU; B.add(`glow_${A.id}`, spoke(A, a, 4.9, 8.5, 0.22), '#ffffff', 0); } // six lines out of the heart, like roots
    rim(A, 15, 48.8, (x, z, y, a) => { const k = 1.15 + r() * 0.55; piece(A, 'menhir', x, z, faceIn(a) + (r() - 0.5) * 0.4, k, 0.3); }, 0.3);
    rim(A, 15, 46.6, (x, z, y) => { A.lanternAt(B, x, y + 0.01, z, 0, A.th.fire); }, 0.4, [], 0); // lanterns between the stones
    for (const [da, d, k] of [[Math.PI, 62, 1.15], [Math.PI - 0.75, 66, 0.62], [Math.PI + 0.8, 65, 0.7]]) { const a = A.ta + da, [x, z, y] = at(A, a, d); if (piece(A, 'heart_oak', x, z, r() * 6, k, 0.4)) A.col.circle(x, z, 2.6 * k, y + 10 * k, { noClimb: true }); }
    // the way in: a trilithon of two great stones and a lintel
    const [gx, gz, gy] = at(A, A.ta, 52.5), t = -A.ta + Math.PI / 2;
    for (const s of [-1, 1]) { const x = gx + Math.cos(t) * s * 4.4, z = gz - Math.sin(t) * s * 4.4; piece(A, 'menhir', x, z, t, 1.45, 0.4); }
    B.add('stone', A.place(A.box(12.5, 1.5, 2.6), gx, gy + 8.5, gz, t), '#8a867c', 3);
    for (let i = 0; i < 10; i++) { const [x, z, y] = at(A, A.ta + Math.PI + (r() - 0.5) * 2.2, 50 + r() * 6); B.add('blossom', A.place(new THREE.IcosahedronGeometry(0.8 + r() * 0.8, 1).scale(1.4, 0.5, 1.2), x, y + 0.1, z), '#5f7a34', 0, 0.2); } // moss cushions
  },
  /** The Drowned Anchorage: Admiral Ohtori's river fleet. A flagship's deck over silt and lilies, mooring piles round it. */
  drowned_matriarch(A) {
    const { B, r } = A;
    B.add('inlayMetal', band(A, 30.4, 31.4, 96), '#3a2c1e', 0); // the deck's edge: a tarred wale
    for (let k = 0; k < 16; k++) { const a = k / 16 * TAU; B.add('inlay', spoke(A, a, 4, 30.2, 0.18), '#2a2218', 0); } // seams of the deck running out from the mast step
    B.add('inlay', disc(A, A.ax, A.az, 3.2, 24), '#4a3a28', 0); B.add('inlayMetal', band(A, 3.2, 3.6, 32), '#6a5a3a', 0); // the mast step
    B.add(`glow_${A.id}`, band(A, 28.2, 28.45), '#ffffff', 0);
    for (let i = 0; i < 26; i++) { const a = r() * TAU, d = 33.5 + r() * 11.5, [x, z] = at(A, a, d); B.add('inlayPaint', disc(A, x, z, 0.5 + r() * 0.9, 14), ['#3e6a2e', '#4a7a36', '#36602a'][i % 3], 0); if (i % 4 === 0) B.add(`glow_${A.id}`, disc(A, x + 0.3, z, 0.18, 8), '#ffffff', 0); } // lily pads on the silt, one in four in flower
    rim(A, 18, 48.5, (x, z, y, a, i) => { const ry = faceIn(a), k = 0.95 + r() * 0.2; if (!piece(A, 'piling', x, z, ry, k, 0.2)) return; if (i % 2 === 0) A.fireAt(x + Math.sin(ry) * 0.8, y + 4.5 * k - 0.2, z + Math.cos(ry) * 0.8, A.th.fire); }, 0.25); // (the lantern hangs off the pile's front)
    { const a = A.ta + Math.PI + 0.25, [x, z] = at(A, a, 60); piece(A, 'flagship', x, z, along(a) + 0.2, 1.0, 1.4); }
    // the way in: two masts and a yard, a furled sail and two lanterns
    const [gx, gz, gy] = at(A, A.ta, 52.5), t = -A.ta + Math.PI / 2;
    for (const s of [-1, 1]) { const x = gx + Math.cos(t) * s * 4, z = gz - Math.sin(t) * s * 4; B.add('wood', A.place(A.cyl(0.32, 0.4, 11, 10), x, gy + 5.5, z), '#3a3024'); A.col.circle(x, z, 0.5, gy + 11, { noClimb: true }); A.fireAt(x - Math.cos(t) * s * 0.9, gy + 7.4, z + Math.sin(t) * s * 0.9, A.th.fire); B.add('shoji', A.place(A.cyl(0.3, 0.3, 0.6, 10), x - Math.cos(t) * s * 0.9, gy + 7.4, z + Math.sin(t) * s * 0.9), '#ffffff', 0); }
    B.add('wood', A.place(A.cyl(0.18, 0.18, 10.5, 8), gx, gy + 9.6, gz, t, 0, Math.PI / 2), '#3a3024');
    B.add('plaster', A.place(A.cyl(0.42, 0.42, 9, 10), gx, gy + 9.05, gz, t, 0, Math.PI / 2), '#5c8a82');
  },
  /** The Root Hollow: General Kanemori's wood. Leaf litter and great roots, the oldest tree behind, bramble arches round. */
  elder_thornwyrm(A) {
    const { B, r } = A, mo = TOWNS.find(t => t.id === 'momijidani')?.p ?? [A.ax, A.az - 1], shrine = Math.atan2(mo[1] - A.az, mo[0] - A.ax); // (story: the offering shrine, 62 m toward Momijidani, and its way through the thorns)
    const back = A.ta + Math.PI;
    for (let k = 0; k < 9; k++) { // surface roots fanning in from the oldest tree across the outer floor, sap pooled along them
      const a = back + (k - 4) * 0.2, [x, z] = at(A, a, 46.5), pts = walk(A, x, z, a + Math.PI, 7, 1.8, 0.5);
      path(A, pts, 0.9 - k % 3 * 0.15, 'inlay', '#3a2414');
      const [sx, sz] = pts[3 + (k % 3)]; B.add(`glow_${A.id}`, disc(A, sx, sz, 0.35 + r() * 0.25, 10), '#ffffff', 0);
    }
    B.add(`glow_${A.id}`, band(A, 30.3, 30.55), '#ffffff', 0);
    B.add('inlayPaint', disc(A, A.ax, A.az, 5, 24), '#7a4a26', 0); B.add(`glow_${A.id}`, band(A, 5, 5.25, 40), '#ffffff', 0);
    rim(A, 14, 56, (x, z, y, a) => { piece(A, 'bramble_arch', x, z, along(a) + (r() - 0.5) * 0.3, 1 + r() * 0.3, 0.3); }, 0.3, [shrine]);
    { const [x, z, y] = at(A, back, 64); if (piece(A, 'eldest_tree', x, z, r() * 6, 1.0, 0.6)) A.col.circle(x, z, 3.6, y + 14, { noClimb: true }); }
    for (const da of [-0.55, 0.55]) { const [x, z, y] = at(A, back + da, 60); if (piece(A, 'eldest_tree', x, z, r() * 6, 0.5, 0.3)) A.col.circle(x, z, 1.8, y + 8, { noClimb: true }); }
    gate(A, 1.5, ['wood', '#4a2e1a'], ['roof', '#3a2618'], ['stone', '#4a4038']);
    rim(A, 8, 47.2, (x, z) => lampPost(A, x, z, 2.6, ['wood', '#3a2414'], ['shoji', '#ffffff']), 0.35, [shrine]);
  },
  /** The Glass Eyrie: General Hisame, the Hawk. Wind-scoured slate, a wind-rose of glass, crystal and kites, the nest spire. */
  stormglass_roc(A) {
    const { B, r } = A;
    for (let k = 0; k < 16; k++) { const a = A.ta + k / 16 * TAU, L = k % 4 === 0 ? 28 : k % 2 === 0 ? 20 : 13; B.add('inlayWater', spoke(A, a, 3, L, k % 4 === 0 ? 0.9 : 0.5), '#a8d8f0', 0); } // a wind-rose of stormglass
    B.add('inlayWater', disc(A, A.ax, A.az, 3, 24), '#c8e8ff', 0);
    B.add(`glow_${A.id}`, band(A, 30.2, 30.45), '#ffffff', 0); B.add(`glow_${A.id}`, band(A, 3, 3.2, 32), '#ffffff', 0);
    for (let k = 0; k < 7; k++) { const a = A.ta + (k + 0.5) / 7 * TAU, [x, z] = at(A, a, 33); path(A, walk(A, x, z, a, 6, 1.9, 1.4), 0.12, `glow_${A.id}`, '#ffffff'); } // lightning scars in the outer floor
    rim(A, 14, 50, (x, z) => { const k = 1.2 + r() * 0.7; piece(A, 'crystal_cluster', x, z, r() * 6, k, 0.2); }, 0.3);
    rim(A, 7, 53.5, (x, z, y, a, i) => { // Kazehara's kites' poles, streamers flying
      B.add('wood', A.place(A.cyl(0.12, 0.16, 9, 8), x, y + 4.5, z), '#5a5a62'); A.col.circle(x, z, 0.3, y + 9, { noClimb: true });
      for (let k = 0; k < 3; k++) B.add('plaster', A.place(A.box(0.05, 0.5, 3.6 - k * 0.6), x, y + 8.4 - k * 0.7, z + 1.8 - k * 0.3, 0.6 + i * 0.4, 0.15 * k), ['#3a6aa8', '#e8eef4', '#b83a2a'][(i + k) % 3]);
    }, 0.35, [], 0);
    { const [x, z] = at(A, A.ta + Math.PI, 63); piece(A, 'glass_spire', x, z, r() * 6, 1.0, 0.5); }
    gate(A, 1.5, ['stone', '#6a7684'], ['roof', '#3a4652'], ['stone', '#4a5260']);
    rim(A, 6, 46.8, (x, z) => lampPost(A, x, z, 2.2, ['stone', '#5a6470'], ['ice', '#bfe8ff']), 0.4); // (stormglass lamps: their light is the pool's)
  },
  /** The Forgemaster's Floor: Smith-General Enshō's forge. Basalt split by glowing seams, an iron ring, chimneys, the anvil. */
  pyrelord_vulkara(A) {
    const { B, r } = A;
    B.add('inlayMetal', band(A, 30.2, 31.6, 96), '#2e2c30', 0); B.add('inlayMetal', band(A, 3.4, 4.2, 40), '#2e2c30', 0); // iron rings set in the floor
    for (let k = 0; k < 24; k++) { const a = k / 24 * TAU, [x, z] = at(A, a, 30.9); B.add('inlayMetal', disc(A, x, z, 0.22, 8), '#8a8078', 0); } // rivets
    B.add(`glow_${A.id}`, disc(A, A.ax, A.az, 3.3, 24), '#ffffff', 0); // the heart of the forge, glowing
    for (let k = 0; k < 11; k++) { const a = A.ta + k / 11 * TAU + (r() - 0.5) * 0.3, [x, z] = at(A, a, 4.4), pts = walk(A, x, z, a, 13, 2.0, 0.9); path(A, pts, 0.32 - (k % 3) * 0.06, `glow_${A.id}`, '#ffffff');
      const m = pts[5 + k % 4]; path(A, walk(A, m[0], m[1], a + (k % 2 ? 0.9 : -0.9), 4, 1.6, 1.0), 0.16, `glow_${A.id}`, '#ffffff'); } // lava seams running out from it, branching
    rim(A, 12, 49.5, (x, z, y, a, i) => { const ry = faceIn(a); piece(A, 'forge_stack', x, z, ry, 0.9 + r() * 0.3, 0.2); if (i % 2) A.fireAt(x + Math.sin(ry) * 1.75, y + 1.4, z + Math.cos(ry) * 1.75, A.th.fire); }, 0.3);
    { const a = A.ta + Math.PI, [x, z] = at(A, a, 61); piece(A, 'great_anvil', x, z, along(a), 1.0, 0.3); }
    gate(A, 1.5, ['metal', '#2a2a2e'], ['metal', '#1a1818'], ['stone', '#2a2422']);
    { const [gx, gz, gy] = at(A, A.ta, 52), t = -A.ta + Math.PI / 2; B.add(`glow_${A.id}`, A.place(A.box(9.6, 0.12, 0.92), gx, gy + 10.6, gz, t), '#ffffff', 0); } // the gate's lintel still hot along its top
  },
  /** The Frost Wall: General Shiraga's wall. Cracked glacier ice, the old wall round it, banners frozen stiff, its gatehouse. */
  hoarfrost_colossus(A) {
    const { B, r } = A;
    for (let k = 0; k < 9; k++) { const a = A.ta + k / 9 * TAU + r() * 0.3, [x, z] = at(A, a, 6 + r() * 6); path(A, walk(A, x, z, a, 12, 2.2, 1.0), 0.1, `glow_${A.id}`, '#ffffff'); } // frost cracks
    B.add(`glow_${A.id}`, band(A, 30.3, 30.5), '#ffffff', 0);
    B.add('inlayPaint', band(A, 44.5, 46.2, 96), '#f4f8fc', 0); // blown snow along the edge
    for (let i = 0; i < 22; i++) { const a = r() * TAU, [x, z] = at(A, a, 8 + r() * 36); B.add('inlayPaint', A.place(new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2).scale(1.6 + r() * 2.6, 1, 0.7 + r() * 1.2), 0, 0, 0, r() * 3).translate(x, A.land.heightAt(x, z) + 0.02 + INLAY_LIFT, z), '#f2f6fa', 0); } // drifts on the ice
    const back = A.ta + Math.PI;
    rim(A, 18, 51, (x, z, y, a, i) => { // the Frost Wall itself, round the back two thirds; banners between its lengths
      const off = Math.abs(Math.atan2(Math.sin(a - back), Math.cos(a - back))); if (off < 0.32 || off > 2.25) return;
      piece(A, 'ice_wall', x, z, along(a), 1, 0.3);
      if (i % 2) { const b2 = a + TAU / 36, [bx, bz, by] = at(A, b2, 49.4); B.add('wood', A.place(A.cyl(0.1, 0.12, 7, 6), bx, by + 3.5, bz), '#3a3a40'); A.col.circle(bx, bz, 0.25, by + 7, { noClimb: true });
        B.add('plaster', A.place(A.box(1.6, 3.6, 0.06), bx + Math.cos(b2) * -0.1, by + 5.0, bz + Math.sin(b2) * -0.1, faceIn(b2), 0, 0.04), '#344a72'); B.add('plaster', A.place(A.box(0.3, 2.8, 0.08), bx - Math.cos(b2) * 0.12, by + 5.0, bz - Math.sin(b2) * 0.12, faceIn(b2)), '#e8ecf0'); }
    }, 0.01);
    { const [x, z] = at(A, back, 52.5); piece(A, 'frost_gate', x, z, faceIn(back), 1, 0.3); }
    gate(A, 1.5, ['ice', '#bfe0f4'], ['ice', '#e8f6ff'], ['stone', '#5a6270']);
    rim(A, 7, 46.6, (x, z, y) => A.lanternAt(B, x, y + 0.01, z, 0, A.th.fire), 0.35, [], 0); // stone lanterns burning cold
  },
  /** The Governor's Courtyard: Rashan of Sahl. Sandstone flags, a sunburst of lapis and gold round his crescent, colonnades. */
  sultan_scarabex(A) {
    const { B, r } = A;
    B.add('inlayMetal', band(A, 7.6, 8.3, 64), '#d8a840', 0);
    { const n = 40, pos = []; for (let i = 0; i <= n; i++) { const a = A.ta + Math.PI * 0.15 + (i / n) * Math.PI * 1.7; pos.push([Math.cos(a) * 6.6, Math.sin(a) * 6.6], [Math.cos(a) * 4.2 + Math.cos(A.ta) * 2.0, Math.sin(a) * 4.2 + Math.sin(A.ta) * 2.0]); }
      const g = A.drape(A.land, n, 1, (i, k) => [A.ax + pos[i * 2 + k][0], A.az + pos[i * 2 + k][1]]); B.add('inlayPaint', lift(g), '#9a3428', 0); } // Rashan's crescent, red as his seal
    for (let k = 0; k < 16; k++) { const a = A.ta + k / 16 * TAU; B.add(k % 2 ? 'inlayMetal' : 'inlayPaint', spoke(A, a, 9.5, k % 2 ? 22 : 28.5, k % 2 ? 0.5 : 1.3), k % 2 ? '#d8a840' : '#2c4c7a', 0); } // the sunburst
    B.add('inlayPaint', band(A, 29.2, 30.4, 96), '#2c4c7a', 0); B.add('inlayMetal', band(A, 30.4, 30.8, 96), '#d8a840', 0); B.add(`glow_${A.id}`, band(A, 28.8, 29.0), '#ffffff', 0);
    rim(A, 12, 49.5, (x, z, y, a) => { piece(A, 'colonnade', x, z, along(a), 1, 0.2); }, 0.33);
    for (let i = 0; i < 14; i++) { const a = A.ta + r() * TAU, [x, z, y] = at(A, a, 51 + r() * 5); B.add('plaster', A.place(new THREE.IcosahedronGeometry(1.6 + r() * 1.6, 1).scale(1.7, 0.32, 1.2), x, y - 0.1, z, r() * 3), '#d8b888', 0); } // drifted sand
    const back = A.ta + Math.PI;
    { const [x, z] = at(A, back, 59); piece(A, 'sand_gate', x, z, faceIn(back), 1, 0.3); }
    { const [x, z] = at(A, A.ta, 53); if (!piece(A, 'sand_gate', x, z, faceIn(A.ta), 1, 0.3)) gate(A, 1.5, ['plaster', '#d4b07c'], ['plaster', '#a8845a']); }
    rim(A, 8, 46.8, (x, z) => lampPost(A, x, z, 2.4, ['metal', '#b08a40'], ['shoji', '#ffffff']), 0.4, [], 0);
  },
  /** Lantern Reef: Admiral Kaname, Lantern of the Coast. Tide-worn rock and glowing pools, sea stacks, her lantern tower. */
  leviathan_moray(A) {
    const { B, r } = A;
    for (let i = 0; i < 11; i++) { const a = r() * TAU, d = i < 3 ? 12 + r() * 12 : 33 + r() * 10, [x, z] = at(A, a, d), rr = 1.2 + r() * 1.8;
      B.add('inlayWater', disc(A, x, z, rr, 20), '#12343c', 0); B.add(`glow_${A.id}`, band({ ...A, ax: x, az: z }, rr, rr + 0.12, 20), '#ffffff', 0); } // tide pools, their rims alight
    B.add(`glow_${A.id}`, band(A, 30.3, 30.55), '#ffffff', 0);
    for (let i = 0; i < 60; i++) { const a = r() * TAU, [x, z] = at(A, a, 3 + r() * 42); B.add('inlayPaint', disc(A, x, z, 0.2 + r() * 0.35, 8), ['#ff8a7a', '#c8c4b4', '#3a6a4a'][i % 3], 0); } // coral, shell and weed
    rim(A, 12, 50, (x, z) => { const k = 0.9 + r() * 0.5; piece(A, 'reef_rock', x, z, r() * 6, k, 0.4); }, 0.3);
    rim(A, 8, 47.2, (x, z) => lampPost(A, x, z, 3.0, ['wood', '#8a7a66'], [`glow_${A.id}`, '#ffffff']), 0.35, [], 0); // driftwood posts with sea-glass lamps
    { const [x, z] = at(A, A.ta + Math.PI, 61); piece(A, 'lighthouse', x, z, r() * 6, 1, 0.8); }
    gate(A, 1.5, ['wood', '#8a7a66'], ['wood', '#5a4e40'], ['stone', '#3a4448']);
  },
  /** The Great Dial: Engineer Tokiwa's clock. A clock face for a floor, its hands at four (dusk, when the Spire opens). */
  unwound_automaton(A) {
    const { B } = A, M = 'inlayMetal', bronze = '#a8803e', dark = '#3a3028';
    B.add(M, band(A, 29.6, 30.6, 96), bronze, 0); B.add(M, band(A, 44.6, 45.3, 96), bronze, 0); B.add(M, band(A, 12, 12.4, 64), bronze, 0);
    const twelve = A.ta + Math.PI; // XII on the far side: the face reads the right way up as you come in
    for (let h = 0; h < 12; h++) { const a = twelve + h / 12 * TAU, wide = h % 3 === 0;
      if (wide) for (const o of [-0.022, 0.022]) B.add(M, spoke(A, a + o, 33, 42, 0.75), bronze, 0); else B.add(M, spoke(A, a, 34, 41.5, 0.8), bronze, 0);
      const [x, z] = at(A, a, 31.9); B.add(`glow_${A.id}`, disc(A, x, z, 0.45, 12), '#ffffff', 0); }
    for (let m = 0; m < 60; m++) if (m % 5) B.add(M, spoke(A, twelve + m / 60 * TAU, 42.6, 43.9, 0.18), bronze, 0);
    B.add('inlayMetal', spoke(A, twelve + 4 / 12 * TAU, -2, 17, 1.7), dark, 0); B.add('inlayMetal', spoke(A, twelve, -3, 26, 1.0), dark, 0); // the hands: four o'clock
    B.add(M, disc(A, A.ax, A.az, 2.3, 24), bronze, 0); B.add(`glow_${A.id}`, disc(A, A.ax, A.az, 0.7, 16), '#ffffff', 0);
    rim(A, 11, 50.5, (x, z, y, a) => { piece(A, 'half_gear', x, z, along(a), 1, 4.4); }, 0.33);
    { const [x, z] = at(A, twelve, 60); piece(A, 'clock_tower', x, z, faceIn(twelve), 1, 0.4); }
    gate(A, 1.5, ['metal', '#9a6a30'], ['metal', '#3a4a40'], ['stone', '#5a5448']);
    rim(A, 8, 46.8, (x, z) => lampPost(A, x, z, 2.8, ['metal', '#8a6a3a'], ['shoji', '#ffffff']), 0.4, [], 0);
  },
  /** The Moon Garden: the Shogun's. Raked gravel in rings, stepping stones to its heart, clipped hedges, a moon pavilion. */
  faceless_gardener(A) {
    const { B, r } = A;
    for (let i = 0; i < 9; i++) { const d = 44 - i * 4.3, a = A.ta + Math.sin(i * 1.3) * 0.05, [x, z] = at(A, a, d); B.add('inlay', disc(A, x, z, 0.9 + r() * 0.25, 9), '#e4e0ea', 0); } // stepping stones to the middle
    B.add('inlay', disc(A, A.ax, A.az, 3.6, 9), '#e4e0ea', 0);
    for (let k = 0; k < 3; k++) { const a = A.ta + Math.PI + (k - 1) * 0.9, [x, z] = at(A, a, 40); B.add('inlayPaint', disc(A, x, z, 3.4 + k % 2, 14), '#3a5a32', 0); B.add('blossom', A.place(new THREE.IcosahedronGeometry(1.1, 1).scale(1.3, 0.6, 1), x + 0.4, A.land.heightAt(x, z) + 0.2, z), '#6a6870', 0, 0.2); } // moss islands with a stone (small, low: nothing to trip a fight)
    B.add(`glow_${A.id}`, band(A, 30.3, 30.5), '#ffffff', 0);
    for (let i = 0; i < 40; i++) { const a = A.ta + r() * TAU, [x, z] = at(A, a, 46.6 + r() * 1.0); B.add(`glow_${A.id}`, disc(A, x, z, 0.12 + r() * 0.1, 6), '#ffffff', 0); } // night-blooms fallen at the hedges' feet
    rim(A, 20, 48.8, (x, z, y, a) => { piece(A, 'hedge', x, z, along(a), 1, 0.15); }, 0.2);
    { const [x, z] = at(A, A.ta + Math.PI, 61); piece(A, 'moon_pavilion', x, z, Math.PI / 8, 1, 0.3); }
    // the way in: a moon gate in a short white wall
    const [gx, gz, gy] = at(A, A.ta, 52.5), t = -A.ta + Math.PI / 2, shape = new THREE.Shape();
    shape.moveTo(-6, 0); shape.lineTo(6, 0); shape.lineTo(6, 6.6); shape.lineTo(-6, 6.6); shape.lineTo(-6, 0);
    const hole = new THREE.Path(); hole.absarc(0, 2.6, 2.75, 0, TAU, true); shape.holes.push(hole);
    const wall = new THREE.ExtrudeGeometry(shape, { depth: 0.9, bevelEnabled: false, curveSegments: 28 }); wall.translate(0, -0.15, -0.45);
    B.add('plaster', A.place(wall, gx, gy, gz, t), '#efeae4', 2);
    B.add('roof', A.place(A.box(13, 0.35, 1.6), gx, gy + 6.6, gz, t), '#2a2a36', 1);
    for (const s of [-1, 1]) A.col.box(gx + Math.cos(t) * s * 4.4, gz - Math.sin(t) * s * 4.4, t, 1.6, 0.45, gy + 6.6);
    rim(A, 8, 46.6, (x, z, y) => A.lanternAt(B, x, y + 0.01, z, 0, A.th.fire), 0.4, [], 0);
  },
};
