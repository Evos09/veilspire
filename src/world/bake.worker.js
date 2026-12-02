// Bakes the whole continent into textures once at startup (off the main thread):
//   height  Float32 N*N     metres
//   ground  RGBA8   N*N     soil colour (rock and snow are laid over it per pixel: Land.js), a = hollows / crests
//   grass   RGBA8   N*N     grass tip colour (rgb) + density (a)
//   region  Uint8   N*N     dominant region index
//   path    Uint8   N*N     how much a texel lies on a road / trail (trails.js), plus the trails' centre lines
//   strata  Uint8   N*N     the rock's structure: how far its beds are lifted there (structure(): 128 + 1 per m)
//   rock    RGBA8   WORLD.rock squared: the regions' cliff colour
// The first pass (noise: heights, base colours) is independent per row, so Land.js runs it in several workers at once
// (bakeRows); one worker then finishes the whole map (finishBake: trails, the rock's beds and gullies, beaches, treads).
import { makeNoise, hash } from './noise.js';
import { WORLD, REGIONS, PADS, PASSES } from '../data/world.js';
import { buildTrails } from './trails.js';
import { makeLandform } from './landform.js';
import { OUTER, OUTER_ROADS, PONDS, RIVERS } from '../data/lands.js';
import { carveRoads } from './roads.js';
import { riverLine, riverLevels, channel } from './riverCourse.js';

const hex = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

const n = makeNoise(WORLD.seed);
const landform = makeLandform(n);
const R = REGIONS.map(r => ({ ...r, low: hex(r.ground.low), high: hex(r.ground.high), cliff: hex(r.ground.cliff), tip: hex(r.grass.tip), gold: r.grass.gold ? hex(r.grass.gold) : null }));
/** Where grass has ripened (a region's grass.gold), 0..0.85: broad patches a couple of hundred metres across, about a fifth of the land, a little green left in them. */
const ripe = (x, z) => 0.85 * smooth(0.12, 0.45, n.fbm(x * 0.0045 + 23, z * 0.0045 - 41, 3));

// Ridged multifractal (Musgrave): each octave is weighted by the one before, so fine detail gathers on the crests while
// valleys stay smooth. Reads like eroded rock: knife-edge ridges, gullies, broad valley floors. Roughly 0..1.
function ridgedMF(x, z, oct = 7) {
  let sum = 0, amp = 0.5, f = 1, w = 1, norm = 0;
  for (let o = 0; o < oct; o++) {
    let s = 1 - Math.abs(n.n2(x * f, z * f)); s *= s; s *= w;
    w = Math.min(1, Math.max(0, s * 2));
    sum += s * amp; norm += amp; amp *= 0.5; f *= 2.03;
  }
  return Math.min(1, (sum / norm) * 1.45);
}

function regionHeight(r, x, z) {
  const t = r.terrain, f = t.freq;
  let v = n.fbm(x * f, z * f, 5) * 0.5 + 0.5;
  if (t.ridged) { // mountains: ridges that wander (domain warp), sharpened peaks over wide valleys
    const wx = x * f * 0.8 + 31 + n.fbm(x * f * 0.4, z * f * 0.4, 3) * 0.9, wz = z * f * 0.8 - 17 + n.fbm(x * f * 0.4 + 7, z * f * 0.4 - 3, 3) * 0.9;
    v = lerp(v, ridgedMF(wx, wz), t.ridged);
    v = lerp(v, Math.pow(v, 1.6) * 1.25, t.ridged);
  }
  let h = t.base + v * t.amp;
  if (t.mode === 'dunes') h = t.base + (0.5 + 0.5 * Math.sin(x * 0.022 + n.fbm(x * 0.002, z * 0.002, 2) * 7)) * t.amp * (0.5 + v);
  else if (t.mode === 'marsh') h -= smooth(0.15, 0.4, n.fbm(x * 0.006 + 9, z * 0.006, 3)) * 6;
  else if (t.mode === 'volcano') { const d = Math.hypot(x - t.peak[0], z - t.peak[1]); h += 380 * Math.exp(-((d / 360) ** 2)) - 140 * Math.exp(-((d / 85) ** 2)); }
  else if (t.mode === 'terrace') { const q = Math.round(h / 9) * 9; h = q + (h - q) * 0.25; }
  return { h, v };
}

// Weighted blend of all nearby regions. Returns height + blended attributes.
const W = new Float32Array(REGIONS.length);
function sample(x, z, out) {
  const wx = x + n.fbm(x * 0.0007, z * 0.0007, 3) * 240, wz = z + n.fbm(x * 0.0007 + 50, z * 0.0007 + 50, 3) * 240;
  let dmin = 1e9;
  for (let i = 0; i < R.length; i++) {
    let d = Math.hypot(wx - R[i].c[0], wz - R[i].c[1]) / R[i].w;
    if (R[i].extra) for (let k = 0; k < R[i].extra.length; k++) {
      const e = R[i].extra[k], de = Math.hypot(wx - e[0], wz - e[1]) / (e[2] ?? R[i].w);
      if (de < d) d = de;
    }
    W[i] = d; dmin = Math.min(dmin, d);
  }
  let sum = 0, best = 0, bestW = 0;
  for (let i = 0; i < R.length; i++) { const e = Math.exp(-(W[i] - dmin) / 160); W[i] = e > 0.01 ? e : 0; sum += W[i]; if (W[i] > bestW) { bestW = W[i]; best = i; } }
  let h = 0, gr = 0, gg = 0, gb = 0, cr = 0, cg = 0, cb = 0, tr = 0, tg = 0, tb = 0, dens = 0, rp = -1;
  for (let i = 0; i < R.length; i++) {
    if (!W[i]) continue;
    const w = W[i] / sum, r = R[i], s = regionHeight(r, x, z);
    h += s.h * w;
    // in the ripe patches the tips turn gold and the soil under them dries to straw (a green floor read as mint between golden stems)
    const t = r.gold ?? r.tip, k = r.gold ? (rp < 0 ? (rp = ripe(x, z)) : rp) : 0;
    gr += lerp(lerp(r.low[0], r.high[0], s.v), t[0] * 0.62, k) * w; gg += lerp(lerp(r.low[1], r.high[1], s.v), t[1] * 0.62, k) * w; gb += lerp(lerp(r.low[2], r.high[2], s.v), t[2] * 0.62, k) * w;
    cr += r.cliff[0] * w; cg += r.cliff[1] * w; cb += r.cliff[2] * w;
    tr += lerp(r.tip[0], t[0], k) * w; tg += lerp(r.tip[1], t[1], k) * w; tb += lerp(r.tip[2], t[2], k) * w;
    dens += r.grass.density * w;
  }
  h += n.n2(x * 0.02, z * 0.02) * 1.0 + n.n2(x * 0.07, z * 0.07) * 0.3;
  // continent mask -> ocean; then the Outer Lands beyond the strait (world/landform.js; the old coast is left as it was)
  const rr = Math.hypot(x, z) + n.fbm(x * 0.0011, z * 0.0011, 4) * 280;
  const lf = landform(x, z, h, lerp(-40, h, smooth(WORLD.coast + 60, WORLD.coast - 180, rr)));
  h = lf.h; out.beach = lf.beach;
  out.h = h; out.ground = [gr, gg, gb]; out.cliff = [cr, cg, cb]; out.tip = [tr, tg, tb]; out.dens = dens; out.region = best;
  return out;
}

// the gaps cut through the ridges (world.js PASSES): each line's pieces, and the box beyond which they change nothing
const GAPS = PASSES.map(g => {
  const segs = g.pts.slice(1).map((b, i) => [g.pts[i], b]), r = g.floor + Math.sqrt(g.wall * 400); // (400 m above the floor: no ridge is higher)
  return { ...g, segs, x0: Math.min(...g.pts.map(p => p[0])) - r, x1: Math.max(...g.pts.map(p => p[0])) + r, z0: Math.min(...g.pts.map(p => p[1])) - r, z1: Math.max(...g.pts.map(p => p[1])) + r };
});
/** Ground height `h` at (x, z) with the gaps cut: held under each gap's floor and walls (a smooth minimum: the walls meet the ridge in a curve, not a crease). */
function gapped(x, z, h) {
  for (const g of GAPS) {
    if (x < g.x0 || x > g.x1 || z < g.z0 || z > g.z1) continue;
    let d = Infinity, y = 0;
    for (const [a, b] of g.segs) {
      const ux = b[0] - a[0], uz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ux + (z - a[1]) * uz) / (ux * ux + uz * uz))), q = Math.hypot(x - a[0] - ux * t, z - a[1] - uz * t);
      if (q < d) { d = q; y = a[2] + (b[2] - a[2]) * t; }
    }
    const e = Math.max(0, d - g.floor), cap = y + (e * e) / g.wall + n.n2(x * 0.06, z * 0.06) * 1.5, k = 10; // (the floor not quite smooth)
    if (h > cap - k) { const m = Math.max(0, k - Math.abs(h - cap)) / k; h = Math.min(h, cap) - (m * m * k) / 4; }
  }
  return h;
}

const BLOCK = 280; // m: about how far apart the faults run
/**
 * How far (m) the rock's beds at (x, z) lie above where flat beds would: they bend in folds a kilometre long, and the
 * land is broken into fault blocks a few hundred metres across (a jittered grid's nearest point), each dropped or
 * lifted and tilted its own way. A bed is a band of height + structure (geology, and the terrain shader's rock), so
 * the beds dip, bend and break off at a fault instead of ringing every peak like contour lines. Within -127..127.
 */
function structure(x, z) {
  const s = n.fbm(x * 0.0011 + 17, z * 0.0011 - 9, 2) * 34 + n.fbm(x * 0.0035, z * 0.0035, 2) * 12 + n.n2(x * 0.016 + 5, z * 0.016) * 3;
  const ci = Math.floor(x / BLOCK), cj = Math.floor(z / BLOCK); let best = Infinity, I0 = 0, J0 = 0, cx = 0, cz = 0;
  for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
    const I = ci + a, J = cj + b, px = (I + 0.1 + 0.8 * hash(I, J, 71)) * BLOCK, pz = (J + 0.1 + 0.8 * hash(I, J, 72)) * BLOCK, d = (x - px) ** 2 + (z - pz) ** 2;
    if (d < best) { best = d; I0 = I; J0 = J; cx = px; cz = pz; }
  }
  const a = hash(I0, J0, 74) * 6.283, dip = 0.03 + 0.3 * hash(I0, J0, 75) ** 1.5; // (dipping 2 to 18 degrees, most of them gently, about the block's middle)
  return s + (hash(I0, J0, 73) - 0.5) * 50 + dip * ((x - cx) * Math.cos(a) + (z - cz) * Math.sin(a));
}

/**
 * Every river's course and water level (riverCourse.js), from the ground before any channel is cut. The same in every
 * worker and on the main thread (world/Rivers.ts lays the water by it).
 * @returns {{ id: string, line: number[][], L: Float32Array }[]}
 */
let courses = null;
export function riverCourses() {
  if (courses) return courses;
  const tmp = {}, groundAt = (x, z) => gapped(x, z, sample(x, z, tmp).h);
  return (courses = RIVERS.map(rv => { const line = riverLine(rv.pts); return { id: rv.id, line, L: riverLevels(line, groundAt) }; }));
}
/** The river nearest a point, within reach of its banks: { d (m from the middle line), hw (half the water's width), L (level) } or null. */
function riverIndex() {
  const C = 48, cells = new Map(), key = (i, j) => (i + 512) * 2048 + (j + 512), segs = [];
  for (const c of riverCourses()) for (let i = 0; i < c.line.length - 1; i++) {
    const a = c.line[i], b = c.line[i + 1], hw = Math.max(a[2], b[2]) / 2, reach = hw + channel(hw).bank + 1;
    const sg = { ax: a[0], az: a[1], bx: b[0], bz: b[1], aw: a[2] / 2, bw: b[2] / 2, aL: c.L[i], bL: c.L[i + 1] }; segs.push(sg);
    for (let gj = Math.floor((Math.min(a[1], b[1]) - reach) / C); gj <= Math.floor((Math.max(a[1], b[1]) + reach) / C); gj++)
      for (let gi = Math.floor((Math.min(a[0], b[0]) - reach) / C); gi <= Math.floor((Math.max(a[0], b[0]) + reach) / C); gi++) {
        const k = key(gi, gj); let l = cells.get(k); if (!l) cells.set(k, l = []); l.push(sg);
      }
  }
  const out = { d: 0, hw: 0, L: 0 };
  return { at(x, z) {
    const l = cells.get(key(Math.floor(x / C), Math.floor(z / C))); if (!l) return null;
    let best = Infinity, rel = Infinity;
    for (const sg of l) {
      const ux = sg.bx - sg.ax, uz = sg.bz - sg.az, l2 = ux * ux + uz * uz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - sg.ax) * ux + (z - sg.az) * uz) / l2)) : 0;
      const d = Math.hypot(x - sg.ax - ux * t, z - sg.az - uz * t), hw = sg.aw + (sg.bw - sg.aw) * t;
      const r = d / (hw + channel(hw).bank); // (where two reaches meet, the one whose banks it is deeper inside wins)
      if (r < 1 && r < rel) { rel = r; best = d; out.d = d; out.hw = hw; out.L = sg.aL + (sg.bL - sg.aL) * t; }
    }
    return best < Infinity ? out : null;
  } };
}

/**
 * First pass over the rows j0 <= j < j1: heights, base ground and cliff colours, grass, region, the rock's structure.
 * Rows do not depend on each other, so Land.js gives each of several workers a band of them.
 * @param {number} j0
 * @param {number} j1
 * @param {(k: number) => void} [onProgress] called with 0..1
 * @param {number} [N] texels per side of the whole map
 * @returns {{ j0: number, height: Float32Array, ground: Uint8Array, grass: Uint8Array, region: Uint8Array, cliff: Uint8Array, strata: Uint8Array }} the band's rows only
 */
export function bakeRows(j0, j1, onProgress, N = WORLD.bake, ext = WORLD) {
  const S = ext.size, H = ext.half, cell = S / N, rows = j1 - j0, outer = ext !== WORLD;
  // the far bake skips what the old one covers (less its seam, where the two are blended): it is never read there
  const skip = outer && !ext.full ? WORLD.half - OUTER.seam - 2 * cell : -1;
  const height = new Float32Array(N * rows), ground = new Uint8Array(N * rows * 4), grass = new Uint8Array(N * rows * 4), region = new Uint8Array(N * rows);
  const cliff = new Uint8Array(N * rows * 3), strata = new Uint8Array(N * rows), tmp = {};
  const pads = PADS.map(p => ({ ...p, y: Math.max(3, sample(p.p[0], p.p[1], tmp).h) }));
  const ponds = PONDS.map(([x, z, r]) => ({ x, z, r, y: sample(x, z, tmp).h })); // (still ponds: a level shore round a bowl)
  const rivers = riverIndex();
  for (let j = j0; j < j1; j++) {
    for (let i = 0; i < N; i++) {
      const x = (i + 0.5) * cell - H, z = (j + 0.5) * cell - H, k = (j - j0) * N + i;
      if (Math.abs(x) < skip && Math.abs(z) < skip) { height[k] = 10; continue; }
      const s = sample(x, z, tmp);
      let h = gapped(x, z, s.h), padK = 1, padG = 1; // padG: the packed earth's own edge (ground colour, grass), ragged
      for (const p of pads) {
        const dx = x - p.p[0], dz = z - p.p[1], r = p.r * 1.8; if (dx > r || dx < -r || dz > r || dz < -r) continue;
        const d = Math.hypot(dx, dz);
        if (d < r) {
          h = lerp(p.y, h, smooth(p.r, r, d)); padK = Math.min(padK, smooth(p.r * 0.97, p.r * 1.15, d));
          // (a wandering edge, not a ring: the open villages showed a hard dark disc where the walls had hidden it)
          padG = Math.min(padG, smooth(p.r * 0.78, p.r * 1.12, d + n.n2(x * 0.045, z * 0.045) * p.r * 0.16));
        }
      }
      let mud = 0;
      for (const q of ponds) {
        const dx = x - q.x, dz = z - q.z, R = q.r * 1.9; if (dx > R || dx < -R || dz > R || dz < -R) continue;
        const d = Math.hypot(dx, dz); if (d >= R) continue;
        h = lerp(q.y, h, smooth(q.r * 1.25, R, d));
        if (d < q.r * 1.08) { const t = Math.min(1, d / q.r); h = Math.min(h, q.y - 0.32 - 1.7 * (1 - t * t)); mud = smooth(q.r * 1.08, q.r * 0.8, d); }
      }
      // a river's channel (riverCourse.js): the bed under its level, the banks eased down (or up) to just over it
      let wet = 0;
      if (h > 0.3) { const r = rivers.at(x, z); if (r) {
        const { depth, bank } = channel(r.hw), q = r.d / r.hw;
        const hn = r.d < r.hw ? r.L - 0.3 - depth * (1 - q * q) : lerp(r.L + 0.45, h, smooth(r.hw, r.hw + bank, r.d));
        h = lerp(h, hn, padK);
        wet = smooth(r.hw + bank * 0.7, r.hw * 0.85, r.d) * padK;
      } }
      height[k] = h; region[k] = s.region; strata[k] = Math.max(0, Math.min(255, Math.round(structure(x, z)) + 128));
      const dirt = 0.85 + 0.3 * n.n2(x * 0.15, z * 0.15); // packed earth inside towns and arenas
      const earth = [lerp(98 * dirt, s.ground[0], 0.35), lerp(88 * dirt, s.ground[1], 0.35), lerp(74 * dirt, s.ground[2], 0.35)]; // (packed earth, taking the land's own soil colour)
      ground.set([lerp(earth[0], s.ground[0], padG), lerp(earth[1], s.ground[1], padG), lerp(earth[2], s.ground[2], padG), 255], k * 4);
      if (s.beach > 0) for (let q = 0; q < 3; q++) ground[k * 4 + q] = lerp(ground[k * 4 + q], [222, 204, 156][q], s.beach); // (new-made beaches: sand above the waterline too)
      if (mud > 0) for (let q = 0; q < 3; q++) ground[k * 4 + q] = lerp(ground[k * 4 + q], [70, 62, 44][q], mud); // (a pond's muddy bed)
      if (wet > 0) for (let q = 0; q < 3; q++) ground[k * 4 + q] = lerp(ground[k * 4 + q], [118, 108, 88][q], wet); // (a river's gravel bed and pebbled banks)
      cliff.set(s.cliff, k * 3);
      const patch = 0.55 + 0.45 * smooth(-0.4, 0.3, n.fbm(x * 0.008 + 3, z * 0.008, 3));
      grass.set([s.tip[0], s.tip[1], s.tip[2], Math.min(1, s.dens * patch * padG) * (1 - s.beach) * (1 - mud) * (1 - wet) * 255], k * 4);
    }
    if (((j - j0) & 31) === 0) onProgress?.((j - j0) / rows);
  }
  return { j0, height, ground, grass, region, cliff, strata };
}

/** Box blur of an N * N field in place, `r` texels each way (running sums: the cost does not grow with r). */
function boxBlur(a, N, r) {
  const t = new Float32Array(N), w = 2 * r + 1;
  for (let pass = 0; pass < 2; pass++) for (let q = 0; q < N; q++) { // rows, then columns
    const o = pass ? q : q * N, st = pass ? N : 1; let s = 0;
    for (let i = -r; i <= r; i++) s += a[o + Math.max(0, Math.min(N - 1, i)) * st];
    for (let i = 0; i < N; i++) { t[i] = s / w; s += a[o + Math.min(N - 1, i + r + 1) * st] - a[o + Math.max(0, i - r) * st]; }
    for (let i = 0; i < N; i++) a[o + i * st] = t[i];
  }
  return a;
}

/**
 * Beds of rock up the whole height range: `lo` + `more` * (0..1) m thick, each with its own hardness.
 * @returns {(u: number) => number} how far (m) a bed lifts the ground at height u: up through a bed the hard rock's
 *   face comes first, then the ledge on top of it (0 at both of its ends)
 */
function beds(lo, more, salt) {
  const at = [], pw = [], bedOf = new Uint16Array(1100);
  for (let u = -80, q = 0; u < 1040; q++) { at.push(u); pw.push(1.5 + 2.4 * hash(q, salt)); u += lo + more * hash(q, salt + 1) ** 1.6; }
  at.push(1e9);
  for (let m = 0, q = 0; m < 1100; m++) { while (at[q + 1] <= m - 80) q++; bedOf[m] = q; }
  return u => { const q = bedOf[Math.max(0, Math.min(1099, Math.floor(u + 80)))], T = at[q + 1] - at[q], t = Math.max(0, Math.min(1, (u - at[q]) / T)); return T * (1 - (1 - t) ** pw[q] - t); };
}
// a ledge needs a few texels of ground: thin beds on the slopes, only the thick ones on the walls
const BED_THIN = beds(11, 23, 5), BED_THIN2 = beds(8, 30, 13), BED_THICK = beds(38, 60, 9);

/**
 * Rock structure the noise does not give, worked into the steep ground once the trails are cut (a tread and its
 * shoulders are left exactly as built): beds of harder and softer rock, so a mountain side climbs as a cliff, then a
 * ledge, bed after bed; broken, rough crests; and gullies worn down the fall lines where the run-off gathers.
 * Gentle ground is not touched, and nothing moves more than a few metres: the regions keep their shape.
 * @param {Float32Array} height N * N, changed in place
 * @param {number} N
 * @param {Float32Array} key distance to the nearest tread (trails.js): < 1 on a bench or its shoulder
 * @param {Uint8Array} strata the rock's structure (bakeRows)
 */
function geology(height, N, key, strata) {
  const cell = WORLD.size / N, H = WORLD.half, n2 = N * N, base = height.slice();
  // keep: 0 on a bench and its shoulders, 1 from a few metres beyond
  const keep = new Float32Array(n2); for (let k = 0; k < n2; k++) keep[k] = key[k] < 1 ? 0 : 1;
  boxBlur(keep, N, 3); for (let k = 0; k < n2; k++) keep[k] = key[k] < 1 ? 0 : smooth(0.5, 1, keep[k]);
  for (const p of PADS) { // ... and 0 on a pad and its rim (a town, an arena, a hamlet stands on it: the floor stays level to the edge)
    const r = p.r + 14, i0 = Math.max(0, Math.floor((p.p[0] - r + H) / cell)), i1 = Math.min(N - 1, Math.ceil((p.p[0] + r + H) / cell));
    for (let j = Math.max(0, Math.floor((p.p[1] - r + H) / cell)); j <= Math.min(N - 1, Math.ceil((p.p[1] + r + H) / cell)); j++)
      for (let i = i0; i <= i1; i++) keep[j * N + i] *= smooth(p.r + 4, r, Math.hypot((i + 0.5) * cell - H - p.p[0], (j + 0.5) * cell - H - p.p[1]));
  }
  // ... and none near the bake's edge, where the far bake (8 m, no geology) takes over: the two must meet (Land.heightAt)
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const e = Math.min(i, j, N - 1 - i, N - 1 - j) * cell; if (e < 160) keep[j * N + i] *= smooth(OUTER.seam, 160, e); }
  // how steep the hillside is as a whole (over 12 m, not from texel to texel): bedding shows where it is a rock slope
  const steep = new Float32Array(n2), out = new Float32Array(n2);
  for (let j = 3; j < N - 3; j++) for (let i = 3; i < N - 3; i++) {
    const k = j * N + i; if (!keep[k] || base[k] < 2) continue;
    const s = Math.hypot(base[k + 3] - base[k - 3], base[k + 3 * N] - base[k - 3 * N]) / (6 * cell); if (s < 0.3) continue;
    steep[k] = s; out[k] = Math.min(4.5, Math.sqrt(1 + s * s)); // out: m of height per m out of the face
    const m = smooth(0.34, 0.74, s) * keep[k]; if (m <= 0) continue;
    const x = (i + 0.5) * cell - H, z = (j + 0.5) * cell - H;
    // the beds fold, dip and break at the faults (structure()); some faces are massive, others strongly bedded
    const u = base[k] + strata[k] - 128;
    // ... and along a face one set of thin beds pinches out as another comes in, and a ledge runs out after a while
    const bedded = (0.45 + 0.55 * smooth(-0.35, 0.35, n.n2(x * 0.005 + 40, z * 0.005 - 11))) * (0.5 + 0.5 * smooth(-0.45, 0.15, n.n2(x * 0.021 + 3, z * 0.021 - 7)));
    const thin = lerp(BED_THIN(u), BED_THIN2(u), smooth(-0.3, 0.3, n.n2(x * 0.007 - 3, z * 0.007 + 8)));
    const lift = lerp(thin - 3.5, BED_THICK(u) - 9, smooth(1.6, 3, s)) * bedded;
    // buttresses and chimneys: ribs out of the face (on a wall, ground noise is drawn out down the whole height of it), and broken rock
    const ribs = n.ridged(x * 0.006, z * 0.006, 2) * 3.4 + n.ridged(x * 0.019 + 9, z * 0.019, 2) * 1.7 + n.n2(x * 0.11, z * 0.11) * 0.45;
    height[k] = base[k] + m * (lift + ribs * out[k]);
  }
  // run-off: every texel passes its water to its steepest lower neighbour, from the highest down (the heights sorted
  // into 5 cm bins); where enough gathers on a slope, it has cut a gully
  let lo = Infinity, hi = -Infinity; for (let k = 0; k < n2; k++) { const h = height[k]; if (h < lo) lo = h; if (h > hi) hi = h; }
  const Q = Math.ceil((hi - lo) / 0.05) + 2, start = new Uint32Array(Q + 1), order = new Uint32Array(n2), flow = new Float32Array(n2).fill(1);
  for (let k = 0; k < n2; k++) start[Q - 1 - Math.floor((height[k] - lo) / 0.05)]++;
  for (let q = 0, s = 0; q <= Q; q++) { const c = start[q]; start[q] = s; s += c; }
  for (let k = 0; k < n2; k++) order[start[Q - 1 - Math.floor((height[k] - lo) / 0.05)]++] = k;
  const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 0.7071], [-1, 1, 0.7071], [1, -1, 0.7071], [-1, -1, 0.7071]].map(([a, b, w]) => [b * N + a, w]);
  for (let q = 0; q < n2; q++) {
    const k = order[q], h = height[k], i = k % N, j = (k / N) | 0; if (h < 1 || i < 1 || j < 1 || i > N - 2 || j > N - 2) continue;
    let best = -1, bs = 0;
    for (let d = 0; d < 8; d++) { // (jittered: on an even slope the eight directions would otherwise rule it with parallel lines)
      const s = (h - height[k + NB[d][0]]) * NB[d][1] * (0.8 + 0.4 * hash(k, d)); if (s > bs) { bs = s; best = d; }
    }
    if (best >= 0) flow[k + NB[best][0]] += flow[k];
  }
  const cut = new Float32Array(n2);
  for (let k = 0; k < n2; k++) if (steep[k] > 0.3 && flow[k] > 40) cut[k] = smooth(0.3, 0.6, steep[k]) * keep[k] * Math.min(3.2, (Math.log2(flow[k]) - 5.3) * 0.8) * out[k];
  boxBlur(cut, N, 1); boxBlur(cut, N, 1);
  for (let k = 0; k < n2; k++) if (cut[k] > 0) height[k] -= cut[k] * keep[k]; // (never on a tread)
  // crests: where the ribs of two faces meet they leave a row of teeth a texel wide, a comb along the skyline. Frost
  // has long since broken those off: a texel that stands proud of its four neighbours is drawn toward the ground
  // round it (twice: some teeth are two wide). An even slope and a gully are not touched.
  for (let pass = 0; pass < 2; pass++) {
    cut.set(height); // (the gullies are cut: the array holds the heights as they were)
    for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
      const k = j * N + i; if (!keep[k]) continue;
      const side = cut[k - 1] + cut[k + 1] + cut[k - N] + cut[k + N], proud = cut[k] - side / 4; if (proud < 1.2) continue;
      const round = (cut[k] * 4 + side * 2 + cut[k - N - 1] + cut[k - N + 1] + cut[k + N - 1] + cut[k + N + 1]) / 16;
      height[k] += (round - cut[k]) * smooth(1.2, 3.5, proud) * keep[k];
    }
  }
  for (let k = 0; k < n2; k++) if (base[k] > 1.5 && height[k] < 1.5) height[k] = 1.5; // (nothing sinks into the sea)
}

/** Where snow lies, 0..1: above the snow line (lower on north faces; +z is south), on ledges and gentle ground, not on walls. `slope` is rise over run, `hz` dh/dz. */
function snowAt(h, slope, hz, x, z) {
  return smooth(330, 420, h + Math.max(0, Math.min(1, hz)) * 30 + n.n2(x * 0.0125, z * 0.0125) * 25) * (1 - smooth(0.6, 1.05, slope));
}

/**
 * Second pass over the whole map (needs every row): roads and trails are routed and cut into the heights, the rock's
 * structure is worked into the steep ground (geology), then beaches and the trails' packed earth are painted; grass
 * thins on rock, snow and tread. The ground colour is the SOIL's: rock and snow are laid over it per pixel by the
 * terrain shader (Land.js), and by Land.groundAt for the map.
 * @param {{ height: Float32Array, ground: Uint8Array, grass: Uint8Array, region: Uint8Array, cliff: Uint8Array, strata: Uint8Array }} d whole-map arrays from bakeRows (changed in place)
 * @param {number} [N]
 * @returns {{ height: Float32Array, ground: Uint8Array, grass: Uint8Array, region: Uint8Array, path: Uint8Array, rock: Uint8Array, strata: Uint8Array, paths: object[], routes: object[], trail: object }}
 *   ground: rgb = soil, a = how open the spot is (128 level ground, less in a hollow or a gully, more on a crest);
 *   rock: the regions' cliff colour, WORLD.rock squared, rgba;
 *   trail: figures from the trail builder (deepest cut, highest fill, steepest grade, the lookout's place)
 */
export function finishBake(d, N = WORLD.bake) {
  const { height, ground, grass, region, cliff, strata } = d;
  const { path, paths, routes, summit, stats, key } = buildTrails(height, N);
  geology(height, N, key, strata);
  carveRoads(height, path, N, WORLD, OUTER_ROADS); // (the Outer Lands' roads' first stretch, out to this bake's edge; the far bake keeps their lines)
  recutRivers(height, N, WORLD);
  paintGround(height, ground, grass, cliff, path, N, WORLD);
  return { height, ground, grass, region, path, rock: rockMap(cliff, N, WORLD.rock), strata, paths, routes, trail: { ...stats, summit } };
}

/**
 * The roads were cut after the rivers and fill a river's channel where they cross it: open the water again under them
 * (to the water's edge and a little past it), so the river runs on under the bridge (world/Rivers.ts) that carries the
 * road over at its old height.
 */
function recutRivers(height, N, ext) {
  const cell = ext.size / N, H = ext.half, rivers = riverIndex();
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i + 0.5) * cell - H, z = (j + 0.5) * cell - H, k = j * N + i;
    if (height[k] < 0.3) continue; const r = rivers.at(x, z); if (!r || r.d > r.hw + 1.5) continue;
    const q = Math.min(1, r.d / r.hw), bed = r.L - 0.3 - channel(r.hw).depth * (1 - q * q) + Math.max(0, r.d - r.hw) * 0.5;
    if (height[k] > bed) height[k] = bed;
  }
}

/**
 * The far bake's second pass (data/lands.js OUTER, 8 m cells over the whole 10 km): its roads, then the ground painted
 * as the old bake's (no geology: at 8 m its beds and gullies would be blocks).
 * @param {{ height: Float32Array, ground: Uint8Array, grass: Uint8Array, region: Uint8Array, cliff: Uint8Array }} d whole-map arrays from bakeRows
 */
export function finishOuter(d, N = OUTER.bake) {
  const { height, ground, grass, region, cliff } = d, path = new Uint8Array(N * N);
  const paths = carveRoads(height, path, N, OUTER, OUTER_ROADS);
  recutRivers(height, N, OUTER);
  paintGround(height, ground, grass, cliff, path, N, OUTER);
  return { height, ground, grass, region, path, rock: rockMap(cliff, N, OUTER_ROCK), paths };
}
/** Texels a side of the far bake's cliff-colour map (40 m cells). */
export const OUTER_ROCK = 256;

/** The regions' cliff colour (rgb per texel) as a small rgba map, RN a side. */
function rockMap(cliff, N, RN) {
  const rock = new Uint8Array(RN * RN * 4), f = N / RN;
  for (let j = 0; j < RN; j++) for (let i = 0; i < RN; i++) { const k = (Math.floor((j + 0.5) * f) * N + Math.floor((i + 0.5) * f)) * 3; rock.set([cliff[k], cliff[k + 1], cliff[k + 2], 255], (j * RN + i) * 4); }
  return rock;
}

/**
 * Beaches and the treads' packed earth painted into the soil colour, how open each spot is (ground's alpha), and the
 * grass thinned on rock, snow, sand and tread. ext: the bake's extent (cells of ext.size / N m).
 */
function paintGround(height, ground, grass, cliff, path, N, ext) {
  const cell = ext.size / N, H = ext.half;
  // hollows: how far each texel lies below the ground round it (8 m and 32 m about)
  const near = boxBlur(height.slice(), N, Math.max(1, Math.round(8 / cell))), wide = boxBlur(height.slice(), N, Math.max(1, Math.round(32 / cell)));
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, h = height[k], x = (i + 0.5) * cell - H, z = (j + 0.5) * cell - H;
    const hx = height[j * N + Math.min(N - 1, i + 1)] - height[j * N + Math.max(0, i - 1)];
    const hz = height[Math.min(N - 1, j + 1) * N + i] - height[Math.max(0, j - 1) * N + i];
    const slope = Math.hypot(hx, hz) / (2 * cell); // rise over run
    const c = [ground[k * 4], ground[k * 4 + 1], ground[k * 4 + 2]], soil = c.slice();
    const rock = smooth(0.45, 0.9, slope), snow = snowAt(h, slope, hz / (2 * cell), x, z);
    const beach = h < 3.5 ? smooth(3.5, 1.5, h) : 0, sand = [216, 200, 150];
    for (let q = 0; q < 3; q++) c[q] = lerp(c[q], h < -1 ? sand[q] * 0.55 : sand[q], beach);
    // the tide line: a wavering band of dried weed and wrack a little above the water, on the sand
    if (beach > 0.5 && h > 0.3 && h < 1.3) { const t = (1 - Math.abs(h - 0.75 - n.n2(x * 0.05, z * 0.05) * 0.2) / 0.28) * smooth(0.5, 0.9, beach); if (t > 0) for (let q = 0; q < 3; q++) c[q] = lerp(c[q], [104, 96, 72][q], Math.min(0.75, t)); }
    // roads and trails: the region's soil greyed toward gravel, worn pale along the middle, darker at the edges
    const pm = path[k] / 255;
    if (pm > 0) {
      const amt = smooth(0.12, 0.5, pm), wear = (0.7 + 0.34 * smooth(0.45, 1, pm)) * (0.95 + 0.1 * n.n2(x * 0.03, z * 0.03)); // (broad patches only: finer than a texel is the shader's)
      const gravel = [150, 131, 104], t = [0, 0, 0], over = [0, 0, 0]; // over: what it crosses, as it will look (rock, snow)
      for (let q = 0; q < 3; q++) { t[q] = lerp(lerp(soil[q], gravel[q], 0.6) * wear, 168 - q * 6, snow * 0.4); over[q] = lerp(lerp(c[q], cliff[k * 3 + q], rock), 240, snow); } // (trodden slush above the snow line)
      // it must stand out from what it crosses: on ground about as light as itself it is the darker of the two
      const lum = v => v[0] * 0.3 + v[1] * 0.59 + v[2] * 0.11, dk = Math.abs(lum(t) - lum(over)) < 22 ? 0.78 : 1;
      for (let q = 0; q < 3; q++) c[q] = lerp(c[q], Math.min(255, t[q] * dk), amt);
    }
    ground.set([c[0], c[1], c[2], Math.max(0, Math.min(255, 128 - (near[k] - h) * 14 - (wide[k] - h) * 5))], k * 4);
    grass[k * 4 + 3] = grass[k * 4 + 3] * (1 - smooth(0.35, 0.7, slope)) * (1 - snow) * (h < 1.2 ? 0 : 1) * (1 - beach * 0.8) * (1 - smooth(0.05, 0.4, pm));
  }
}

/**
 * Bake the whole continent on this thread (see the top of this file): Land.js's fallback when workers can't start.
 * @param {(k: number) => void} [onProgress] called with 0..1 during the first pass
 * @param {number} [N]
 */
export function bakeWorld(onProgress, N = WORLD.bake) { return finishBake(bakeRows(0, N, onProgress, N), N); }

// worker entry (skipped when Land.js imports this module on the main thread as its fallback)
if (typeof window === 'undefined' && typeof self !== 'undefined') self.onmessage = e => {
  const m = e.data ?? {}, ext = m.outer ? OUTER : WORLD, N = ext.bake;
  if (m.rows) { // one band of the first pass
    const r = bakeRows(m.rows[0], m.rows[1], progress => self.postMessage({ progress }), N, ext);
    self.postMessage({ done: true, ...r }, [r.height.buffer, r.ground.buffer, r.grass.buffer, r.region.buffer, r.cliff.buffer, r.strata.buffer]);
  } else { // the second pass over the merged bands (or, with nothing given, the whole bake)
    const r = m.outer ? finishOuter(m.finish) : m.finish ? finishBake(m.finish) : bakeWorld(progress => self.postMessage({ progress }));
    self.postMessage({ done: true, ...r }, [r.height.buffer, r.ground.buffer, r.grass.buffer, r.region.buffer, r.path.buffer, r.rock.buffer, ...(r.strata ? [r.strata.buffer] : []), ...r.paths.flatMap(p => [p.pts.buffer, p.y.buffer])]);
  }
};
