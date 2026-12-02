import * as THREE from 'three';
import { WORLD, REGIONS, PADS, ROUTES, PASSES } from '../data/world.js';
import { OUTER, RING, BRIDGES, ISLETS, VALLEYS, OUTER_ROADS, PONDS, RIVERS } from '../data/lands.js';
import { loadTexture, loadTextureAsync } from './Assets.js';

// ------------------------------------------------------------------ baked heightmap
// The bake takes a while (4 million texels: ~15 s over several workers), so the result is cached in IndexedDB keyed by a
// hash of the world data; editing src/data/world.js (or the bake version) invalidates it automatically.
// Bump BAKE_VERSION whenever bake.worker.js or trails.js would give a different result.
const BAKE_VERSION = 34;
const OUTER_ROCK = 256; // (bake.worker.js OUTER_ROCK: texels a side of the far bake's cliff colour)
function bakeKey() {
  const s = JSON.stringify([BAKE_VERSION, WORLD, REGIONS.map(r => [r.c, r.w, r.extra, r.terrain, r.ground, r.grass]), PADS, ROUTES, PASSES, OUTER, RING, BRIDGES, ISLETS, VALLEYS, OUTER_ROADS, PONDS, RIVERS]);
  let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `bake-${(h >>> 0).toString(16)}`;
}
function idb() {
  return new Promise((res, rej) => { const r = indexedDB.open('veilspire', 1); r.onupgradeneeded = () => r.result.createObjectStore('bake'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function cacheGet(key) {
  try { const db = await idb(); return await new Promise(res => { const q = db.transaction('bake').objectStore('bake').get(key); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); } catch { return null; }
}
async function cachePut(key, val) {
  try { const db = await idb(); const tx = db.transaction('bake', 'readwrite'); tx.objectStore('bake').clear(); tx.objectStore('bake').put(val, key); } catch { /* private mode etc. */ }
}
/**
 * True if `d` holds complete bake arrays for the current WORLD.bake size (guards against a stale / damaged cache entry).
 * @param {any} d
 * @returns {boolean}
 */
function validBake(d) {
  const N = WORLD.bake, F = OUTER.bake, o = d?.outer;
  return !!d && d.height?.length === N * N && d.ground?.length === N * N * 4 && d.grass?.length === N * N * 4 && d.region?.length === N * N
    && d.path?.length === N * N && d.rock?.length === WORLD.rock * WORLD.rock * 4 && d.strata?.length === N * N && Array.isArray(d.paths)
    && !!o && o.height?.length === F * F && o.ground?.length === F * F * 4 && o.grass?.length === F * F * 4 && o.region?.length === F * F
    && o.path?.length === F * F && o.rock?.length === OUTER_ROCK * OUTER_ROCK * 4 && Array.isArray(o.paths);
}
/**
 * One bake worker doing one job (see bake.worker.js); rejects if the worker can't start or fails.
 * @param {object} msg `{ rows: [j0, j1] }` (a band of the first pass) or `{ finish: arrays }` (the second pass)
 * @param {Transferable[]} transfer
 * @param {(k: number) => void} [onProgress]
 * @returns {Promise<any>}
 */
async function bakeJob(msg, transfer, onProgress) {
  const worker = new Worker(new URL('./bake.worker.js', import.meta.url), { type: 'module' });
  try {
    return await new Promise((res, rej) => {
      worker.onmessage = e => (e.data.done ? res(e.data) : onProgress?.(e.data.progress));
      worker.onerror = e => { e.preventDefault?.(); rej(e.error || new Error(e.message || 'bake worker failed to start')); };
      worker.onmessageerror = () => rej(new Error('bake worker result could not be received'));
      worker.postMessage(msg, transfer);
    });
  } finally { worker.terminate(); }
}
/**
 * The whole bake off the main thread: the first pass split into bands of rows over several workers at once (it is
 * most of the work, and every row is independent), then one worker for the second pass over the joined map.
 * @param {(k: number) => void} [onProgress]
 * @returns {Promise<{ height: Float32Array, ground: Uint8Array, grass: Uint8Array, region: Uint8Array, path: Uint8Array, rock: Uint8Array, strata: Uint8Array, paths: object[], routes: object[] }>}
 */
async function bakeInWorkers(onProgress) {
  const K = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 2)), prog = new Float32Array(2 * K);
  const tell = () => onProgress?.((prog.reduce((a, b) => a + b, 0) / (2 * K)) * 0.8);
  // both bakes at once: the old continent's 2 m map and the Outer Lands' 8 m one (data/lands.js OUTER), each in bands
  const one = async (outer, N) => {
    const bands = await Promise.all(Array.from({ length: K }, (_, w) => bakeJob({ rows: [Math.round((w * N) / K), Math.round(((w + 1) * N) / K)], outer }, [],
      p => { prog[w + (outer ? K : 0)] = p; tell(); })));
    const full = { height: new Float32Array(N * N), ground: new Uint8Array(N * N * 4), grass: new Uint8Array(N * N * 4), region: new Uint8Array(N * N), cliff: new Uint8Array(N * N * 3), strata: new Uint8Array(N * N) };
    for (const b of bands) for (const [k, per] of [['height', 1], ['ground', 4], ['grass', 4], ['region', 1], ['cliff', 3], ['strata', 1]]) full[k].set(b[k], b.j0 * N * per);
    if (outer) delete full.strata;
    return bakeJob({ finish: full, outer }, Object.values(full).map(a => a.buffer));
  };
  const [core, outer] = await Promise.all([one(false, WORLD.bake), one(true, OUTER.bake)]);
  onProgress?.(0.95);
  return { ...core, outer };
}
export async function loadLand(onProgress) {
  const key = bakeKey(), cached = await cacheGet(key);
  if (validBake(cached)) return new Land(cached);
  if (cached) console.warn('world bake cache entry is incomplete: baking again');
  let data; const t0 = performance.now();
  try { data = await bakeInWorkers(onProgress); }
  catch (e) { // e.g. module workers unsupported / worker script failed to load: same bake on the main thread (blocks for a while)
    console.error('World bake worker failed (src/world/bake.worker.js): baking on the main thread instead', e);
    const { bakeWorld, bakeRows, finishOuter } = await import('./bake.worker.js');
    data = { ...bakeWorld(onProgress), outer: finishOuter(bakeRows(0, OUTER.bake, null, OUTER.bake, OUTER)) };
  }
  const { height, ground, grass, region, path, rock, strata, paths, routes, trail, outer } = data;
  console.info(`world baked in ${((performance.now() - t0) / 1000).toFixed(1)} s (kept in IndexedDB: later loads skip it)`);
  cachePut(key, { height, ground, grass, region, path, rock, strata, paths, routes, trail, outer: { height: outer.height, ground: outer.ground, grass: outer.grass, region: outer.region, path: outer.path, rock: outer.rock, paths: outer.paths } });
  return new Land(data);
}

/** A DataTexture over a bake's texels: linear, clamped, mipmapped if asked. */
function bakeTex(arr, n, format, type, mips) {
  const t = new THREE.DataTexture(arr, n, n, format, type);
  t.magFilter = THREE.LinearFilter; t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.generateMipmaps = !!mips; t.anisotropy = mips ? 8 : 1;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; return t;
}
/**
 * Slope and path mask for the terrain shader: far chunks have few vertices, but are lit and coloured per pixel from the
 * bake's textures. r, g = dh/dx, dh/dz as 0.5 + 0.5 * sign(s) * sqrt(|s| / 8) (fine steps near flat), b = the path
 * mask, a = the rock's structure (bake.worker.js structure(): 128 + 1 per m its beds are lifted; 128 if none).
 */
function auxTexture(height, path, strata, N, cell) {
  const aux = new Uint8Array(N * N * 4), enc = s => 127.5 + 127.5 * Math.sign(s) * Math.sqrt(Math.min(1, Math.abs(s) / 8)), k2 = 1 / (2 * cell);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, o = k * 4;
    aux[o] = enc((height[j * N + Math.min(N - 1, i + 1)] - height[j * N + Math.max(0, i - 1)]) * k2);
    aux[o + 1] = enc((height[Math.min(N - 1, j + 1) * N + i] - height[Math.max(0, j - 1) * N + i]) * k2);
    aux[o + 2] = path[k]; aux[o + 3] = strata ? strata[k] : 128;
  }
  return bakeTex(aux, N, THREE.RGBAFormat, THREE.UnsignedByteType, true);
}

/**
 * One bake's grid: its arrays, its extent (`half`: texel i's centre is at -half + (i + 0.5) * cell) and its textures.
 * Land holds two: the old continent's (2 m) and the Outer Lands' (8 m, data/lands.js OUTER).
 */
class Grid {
  constructor({ height, ground, grass, region, path, rock, strata }, ext, RN) {
    this.N = ext.bake; this.half = ext.half; this.size = ext.size; this.cell = ext.size / ext.bake; this.RN = RN;
    this.height = height; this.ground = ground; this.grass = grass; this.region = region; this.path = path ?? new Uint8Array(this.N * this.N);
    this.rock = rock ?? new Uint8Array(RN * RN * 4).fill(96);
    this.heightTex = bakeTex(height, this.N, THREE.RedFormat, THREE.FloatType);
    this.groundTex = bakeTex(ground, this.N, THREE.RGBAFormat, THREE.UnsignedByteType, true); this.groundTex.colorSpace = THREE.SRGBColorSpace;
    this.rockTex = bakeTex(this.rock, RN, THREE.RGBAFormat, THREE.UnsignedByteType, false); this.rockTex.colorSpace = THREE.SRGBColorSpace;
    this.grassTex = bakeTex(grass, this.N, THREE.RGBAFormat, THREE.UnsignedByteType); // rgb = sRGB tip colour, a = density (decoded in shader)
    this.auxTex = auxTexture(height, this.path, strata, this.N, this.cell);
  }
  // bilinear sample of a baked channel
  bil(arr, x, z, stride = 1, off = 0) {
    const N = this.N, fx = (x + this.half) / this.cell - 0.5, fz = (z + this.half) / this.cell - 0.5;
    const i = Math.max(0, Math.min(N - 2, Math.floor(fx))), j = Math.max(0, Math.min(N - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - i)), tz = Math.max(0, Math.min(1, fz - j));
    const a = arr[(j * N + i) * stride + off], b = arr[(j * N + i + 1) * stride + off];
    const c = arr[((j + 1) * N + i) * stride + off], d = arr[((j + 1) * N + i + 1) * stride + off];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  }
  /** The height as the terrain draws it: its mesh's two triangles per square of texel centres (see Land.heightAt). */
  heightAt(x, z) {
    const N = this.N, a = this.height, fx = (x + this.half) / this.cell - 0.5, fz = (z + this.half) / this.cell - 0.5;
    const i = Math.max(0, Math.min(N - 2, Math.floor(fx))), j = Math.max(0, Math.min(N - 2, Math.floor(fz)));
    const u = Math.max(0, Math.min(1, fx - i)), w = Math.max(0, Math.min(1, fz - j)), k = j * N + i;
    const b = a[k + 1], d = a[k + N];
    return u + w <= 1 ? a[k] + (b - a[k]) * u + (d - a[k]) * w : a[k + N + 1] + (d - a[k + N + 1]) * (1 - u) + (b - a[k + N + 1]) * (1 - w);
  }
  /** Offset into `rock` (rgba) of the cliff colour at (x, z). */
  rockAt(x, z) {
    const RN = this.RN, f = v => Math.max(0, Math.min(RN - 1, Math.floor(((v + this.half) / this.size) * RN)));
    return (f(z) * RN + f(x)) * 4;
  }
}

// The old bake's texels run from -2047 to 2047 (centres); within SEAM m of that edge it is blended into the far bake
const CORE_EDGE = WORLD.half - WORLD.size / WORLD.bake / 2, SEAM = OUTER.seam;
/** 1 well inside the old bake, 0 at and beyond its edge, easing between over the seam. */
function coreWeight(x, z) {
  const e = CORE_EDGE - Math.max(Math.abs(x), Math.abs(z));
  if (e >= SEAM) return 1; if (e <= 0) return 0;
  const t = e / SEAM; return t * t * (3 - 2 * t);
}

export class Land {
  constructor({ height, ground, grass, region, path, rock, strata, paths, routes, trail, outer }) {
    const core = (this.core = new Grid({ height, ground, grass, region, path, rock, strata }, WORLD, WORLD.rock));
    /** The Outer Lands' bake (8 m over the whole 10 km square: data/lands.js OUTER). */
    this.far = new Grid(outer, OUTER, OUTER_ROCK);
    // the old continent's arrays and textures, by their old names (the grass's density map, the flora's cliff colours...)
    const N = (this.N = WORLD.bake);
    this.height = height; this.grass = grass; this.region = region;
    /** rgba per texel: the SOIL's colour (beaches, pads and treads painted in), a = how open the spot is (128 level, less in a hollow). Rock and snow lie over it: groundAt. */
    this.ground = ground;
    /** The regions' cliff colour, WORLD.rock texels a side, rgba. */
    this.rock = core.rock;
    /** 0..255 per texel: how much it lies on a road / trail tread (see pathAt). */
    this.path = core.path;
    /** Centre lines of the roads and trails, the old continent's and the Outer Lands': { route, kind: 'road' | 'trail', width, length, pts: Float32Array of x, z every 2 m, y: tread heights }. */
    this.paths = [...(paths ?? []), ...(outer.paths ?? [])];
    /** One entry per route of data/world.js ROUTES: { name, kind, length (m, end to end), built (m of it that is its own) }. */
    this.routes = routes ?? [];
    /** Figures from the trail builder: { cut, fill (m, deepest / highest), grade (steepest along a tread), steep (m steeper than the usual limit), summit: [x, z] of the Frostveil lookout }. */
    this.trail = trail ?? {};
    this.cell = WORLD.size / N;
    Object.assign(this, { heightTex: core.heightTex, groundTex: core.groundTex, rockTex: core.rockTex, grassTex: core.grassTex, auxTex: core.auxTex });
  }
  /** The grid that answers at (x, z): the old bake inside its edge (less half the seam), the far one beyond. */
  gridAt(x, z) { return Math.max(Math.abs(x), Math.abs(z)) < CORE_EDGE - SEAM / 2 ? this.core : this.far; }
  _bil(arr, x, z, stride = 1, off = 0) { return this.core.bil(arr, x, z, stride, off); }
  /**
   * Height of the ground at (x, z) exactly as the terrain draws it up close: the texels are the 2 m mesh's vertices
   * (Terrain.build puts them at the texel centres) and in between it is that mesh's two triangles per square, split
   * along the same diagonal (chunkIndex). A bilinear blend of the four texels sat up to 2 m off the drawn hillside
   * (rms 17-21 cm on the slopes): feet and hooves stood in the ground or above it. Beyond the old bake it is the far
   * bake's 8 m grid, the two blended over the seam (both chunk sets are built from this, so they meet).
   */
  heightAt(x, z) {
    const w = coreWeight(x, z);
    if (w === 1) return this.core.heightAt(x, z);
    if (w === 0) return this.far.heightAt(x, z);
    const f = this.far.heightAt(x, z);
    return f + (this.core.heightAt(x, z) - f) * w;
  }
  normalAt(x, z, out = new THREE.Vector3()) {
    const e = this.cell;
    return out.set(this.heightAt(x - e, z) - this.heightAt(x + e, z), 2 * e, this.heightAt(x, z - e) - this.heightAt(x, z + e)).normalize();
  }
  /**
   * The colour of the ground as it looks from afar (for the map): the soil, rock where it is steep, snow above the
   * snow line (as the terrain shader lays them on, without its detail; the rock a little paler than its base colour,
   * as its relief's lit faces make it from afar).
   */
  groundAt(x, z, out = new THREE.Color()) {
    const e = this.gridAt(x, z).cell, hz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return this.groundColor(x, z, this.heightAt(x, z), Math.hypot((this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e), hz), hz, out);
  }
  /** groundAt with the height `h`, the slope (rise over run) and its southward part `hz` already known (the map: main.ts buildMaps). */
  groundColor(x, z, h, slope, hz, out = new THREE.Color()) {
    const G = this.gridAt(x, z), rk = G.rockAt(x, z);
    const sm = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
    const rock = sm(0.45, 0.9, slope) * (1 - this.pathAt(x, z)), snow = sm(330, 420, h + Math.max(0, Math.min(1, hz)) * 30) * (1 - sm(0.6, 1.05, slope));
    const c = q => { const v = G.bil(G.ground, x, z, 4, q); return (v + (Math.min(255, G.rock[rk + q] * 1.15) - v) * rock) * (1 - snow) + 240 * snow; };
    return out.setRGB(c(0) / 255, c(1) / 255, c(2) / 255, THREE.SRGBColorSpace);
  }
  grassAt(x, z) { const G = this.gridAt(x, z); return G.bil(G.grass, x, z, 4, 3) / 255; }
  /** The grass tips' colour at (x, z) as baked: the regions' blended over their borders, gold in the ripe patches (bake.worker.js). */
  grassTipAt(x, z, out = new THREE.Color()) {
    const G = this.gridAt(x, z);
    return out.setRGB(G.bil(G.grass, x, z, 4, 0) / 255, G.bil(G.grass, x, z, 4, 1) / 255, G.bil(G.grass, x, z, 4, 2) / 255, THREE.SRGBColorSpace);
  }
  /** How much (x, z) lies on a road or trail: 1 along the worn middle, about 0.5 at the tread's edge, 0 a couple of metres off it. */
  pathAt(x, z) { const G = this.gridAt(x, z); return G.bil(G.path, x, z) / 255; }
  /** The region at (x, z) (data/world.js REGIONS; the Outer Lands carry on their neighbours'), null off the map. */
  regionAt(x, z) {
    const G = this.gridAt(x, z), N = G.N, i = Math.floor((x + G.half) / G.cell), j = Math.floor((z + G.half) / G.cell);
    if (i < 0 || j < 0 || i >= N || j >= N) return null;
    return REGIONS[G.region[j * N + i]];
  }
  /** Is (x, z) in the Outer Lands (beyond the old continent's bake)? */
  isOuter(x, z) { return this.gridAt(x, z) === this.far; }
  slopeAt(x, z) { return 1 - this.normalAt(x, z, _n).y; }
}
const _n = new THREE.Vector3();

// ------------------------------------------------------------------ detail textures
// Used as grayscale detail. AI-generated textures (tools/generate_assets.py --stage textures)
// replace these procedural ones when listed in the manifest.
function noiseTexture(seed, rough) {
  const s = 512, c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d'), img = g.createImageData(s, s);
  let r = seed; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  const grid = Array.from({ length: 6 }, (_, o) => { const n = 4 << o; return Array.from({ length: n * n }, rnd); });
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    let v = 0, a = 0.5;
    grid.forEach((gr, o) => { const n = 4 << o, fx = (x / s) * n, fy = (y / s) * n, i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
      const q = (ii, jj) => gr[((jj + n) % n) * n + ((ii + n) % n)];
      v += a * ((q(i, j) * (1 - tx) + q(i + 1, j) * tx) * (1 - ty) + (q(i, j + 1) * (1 - tx) + q(i + 1, j + 1) * tx) * ty); a *= rough; });
    const k = Math.max(0, Math.min(255, 128 + (v - 0.5) * 300)), idx = (y * s + x) * 4;
    img.data[idx] = img.data[idx + 1] = img.data[idx + 2] = k; img.data[idx + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
/**
 * Rock relief for the terrain shader, tileable: r, g = tangent-space normal (0.5 + 0.5 * n), b = brightness (mean 0.5),
 * a = height. Bedded rock: layers of uneven thickness lying across the texture (v is up when it is laid on a cliff
 * face), each broken by joints into blocks that stand at their own level and tilt, weathered lumpy, with stains running
 * down it. Made once at startup; the shader lays it on from three sides (triplanar) at three scales.
 * @returns {THREE.DataTexture}
 */
export function rockRelief() { return (_relief ??= rockTexture()); } // (one for the terrain and the crags that stand on it: world/Flora.js)
let _relief = null;
function rockTexture() {
  const S = 512, H = new Float32Array(S * S), A = new Float32Array(S * S), data = new Uint8Array(S * S * 4);
  let seed = 4242; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // tileable value noise, 0..1, on lattices of 4 to 128 cells: each drawn out over the whole texture once, then only
  // looked up (it runs on the main thread while the game loads)
  const F = [4, 8, 16, 32, 64, 128].map(n => {
    const v = Float32Array.from({ length: n * n }, rnd), out = new Float32Array(S * S), i0 = new Int32Array(S), i1 = new Int32Array(S), t = new Float32Array(S);
    for (let i = 0; i < S; i++) { const f = ((i + 0.5) / S) * n, c = Math.floor(f), e = f - c; i0[i] = c % n; i1[i] = (c + 1) % n; t[i] = e * e * (3 - 2 * e); }
    for (let j = 0; j < S; j++) {
      const a = i0[j] * n, b = i1[j] * n, ty = t[j];
      for (let i = 0; i < S; i++) { const tx = t[i]; out[j * S + i] = (v[a + i0[i]] * (1 - tx) + v[a + i1[i]] * tx) * (1 - ty) + (v[b + i0[i]] * (1 - tx) + v[b + i1[i]] * tx) * ty; }
    }
    return out;
  }), drip = Float32Array.from({ length: 96 }, rnd);
  /** A noise field read (ox, oy) of the texture away: another, unrelated part of it. */
  const at = (f, i, j, ox, oy) => f[((j + ((oy * S) | 0)) & (S - 1)) * S + ((i + ((ox * S) | 0)) & (S - 1))];
  const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, wrap = v => v - Math.floor(v);
  const beds = []; // { v0, v1, lv: how far the bed stands out, u: joints along it (ascending), b: per block [level, tilt u, tilt v, how open its joint is] }
  for (let v = 0; v < 1;) {
    let t = 0.035 + rnd() * rnd() * 0.19; if (1 - v - t < 0.035) t = 1 - v;
    const bed = { v0: v, v1: v + t, lv: rnd(), u: [], b: [] };
    for (let u = rnd() * 0.15; u < 0.97; u += t * (1.1 + rnd() * 3.6)) { bed.u.push(u); bed.b.push([rnd(), rnd() - 0.5, rnd() - 0.5, rnd() < 0.4 ? 1 : 0.3 + 0.6 * rnd()]); }
    beds.push(bed); v += t;
  }
  let mean = 0;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const x = (i + 0.5) / S, y = (j + 0.5) / S, k = j * S + i;
    let f = 0, amp = 0.5, norm = 0; for (let o = 0; o < 6; o++) { f += amp * F[o][k]; norm += amp; amp *= 0.62; } f /= norm;
    // (bent, so neither the beds nor the joints run straight)
    const yw = wrap(y + (F[0][k] - 0.5) * 0.09 + (F[2][k] - 0.5) * 0.022), xw = wrap(x + (at(F[1], i, j, 0.31, 0.57) - 0.5) * 0.06);
    let bi = 0; while (bi < beds.length - 1 && yw >= beds[bi].v1) bi++;
    const bed = beds[bi], m = bed.u.length, dv = Math.min(yw - bed.v0, bed.v1 - yw), th = bed.v1 - bed.v0;
    let q = m - 1, u0 = bed.u[m - 1] - 1, u1 = bed.u[0];
    for (let c = 0; c < m; c++) if (bed.u[c] <= xw) { q = c; u0 = bed.u[c]; u1 = c + 1 < m ? bed.u[c + 1] : bed.u[0] + 1; }
    const blk = bed.b[q], du = Math.min(xw - u0, u1 - xw);
    // 0 in a bedding crack / an open joint / one of the few faults that cut across the beds (two families, bent)
    const cb = sm(0, 0.011, dv), cj = 1 - (1 - sm(0, 0.011, du)) * blk[3], bend = (at(F[1], i, j, 0.7, 0.2) - 0.5) * 0.5;
    const cf = Math.min(sm(0, 0.012, Math.abs(wrap(x * 2 + y + bend) - 0.5)), sm(0, 0.011, Math.abs(wrap(y * 3 - x + bend * 1.4 + 0.3) - 0.5)));
    const lvl = 0.34 * bed.lv + 0.4 * blk[0] + 0.24 * (blk[1] * ((xw - u0) / (u1 - u0) - 0.5) + blk[2] * ((yw - bed.v0) / th - 0.5));
    const grain = 1 - Math.abs(2 * F[5][k] - 1);
    H[k] = (0.15 + lvl + 0.5 * f + 0.05 * grain) * (0.35 + 0.65 * cb) * (0.45 + 0.55 * cj) * (0.62 + 0.38 * cf);
    const di = x * 96, d0 = Math.floor(di) % 96, stain = (drip[d0] + (drip[(d0 + 1) % 96] - drip[d0]) * (di - Math.floor(di)) - 0.5) * at(F[0], i, j, 0.5, 0); // dark streaks down the face
    const lichen = sm(0.55, 0.75, at(F[3], i, j, 0.2, 0) * 0.6 + at(F[5], i, j, 0, 0.4) * 0.4) * 0.16;
    A[k] = (0.5 + (f - 0.5) * 0.8 + (blk[0] - 0.5) * 0.2 + (bed.lv - 0.5) * 0.12 + stain * 0.3 + lichen) * (0.42 + 0.58 * cb) * (0.5 + 0.5 * cj) * (0.68 + 0.32 * cf); mean += A[k];
  }
  mean /= S * S;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const k = j * S + i, il = j * S + ((i + S - 1) % S), ir = j * S + ((i + 1) % S), ju = ((j + S - 1) % S) * S + i, jd = ((j + 1) % S) * S + i;
    const q = k * 4, c = v => Math.max(0, Math.min(255, Math.round(v)));
    data[q] = c(127.5 + 127.5 * Math.max(-1, Math.min(1, (H[il] - H[ir]) * 14))); data[q + 1] = c(127.5 + 127.5 * Math.max(-1, Math.min(1, (H[ju] - H[jd]) * 14)));
    data[q + 2] = c((A[k] / mean) * 127.5); data[q + 3] = c(H[k] * 320);
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
/**
 * Soil relief for the terrain shader (graphics detail 1 and up), tileable: r, g = the slope of a lumpy height field
 * (0.5 + 0.5 * slope, scaled to about 0.35 typical), so one read gives a pixel its tilt. Its value noise is
 * smoothstep-interpolated: a bilinear one (the soil noise's) has creases along its rows, which a low sun picks out as
 * furrows.
 * @returns {THREE.DataTexture}
 */
function soilTexture() {
  const S = 256, H = new Float32Array(S * S), data = new Uint8Array(S * S * 4);
  let seed = 99; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const [n, amp] of [[4, 1], [8, 0.58], [16, 0.34], [32, 0.20], [64, 0.11]]) {
    const v = Float32Array.from({ length: n * n }, rnd);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const fx = ((i + 0.5) / S) * n, fy = ((j + 0.5) / S) * n, x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
      let tx = fx - x0, ty = fy - y0; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      H[j * S + i] += amp * ((v[y0 * n + x0] * (1 - tx) + v[y0 * n + x1] * tx) * (1 - ty) + (v[y1 * n + x0] * (1 - tx) + v[y1 * n + x1] * tx) * ty);
    }
  }
  const gx = new Float32Array(S * S), gy = new Float32Array(S * S); let ms = 0;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const k = j * S + i; gx[k] = H[j * S + (i + 1) % S] - H[j * S + (i + S - 1) % S]; gy[k] = H[((j + 1) % S) * S + i] - H[((j + S - 1) % S) * S + i];
    ms += gx[k] * gx[k] + gy[k] * gy[k];
  }
  const k = 0.35 / Math.sqrt(ms / (S * S));
  for (let i = 0; i < S * S; i++) { data[i * 4] = 127.5 + 127.5 * Math.max(-1, Math.min(1, gx[i] * k)); data[i * 4 + 1] = 127.5 + 127.5 * Math.max(-1, Math.min(1, gy[i] * k)); data[i * 4 + 3] = 255; }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
/**
 * The terrain's detail textures: `ground` (grayscale soil noise; an AI texture listed as manifest.textures.ground
 * replaces it), `rock` (the relief pack of rockTexture; a manifest.textures.rock image, if listed, replaces its
 * brightness channel) and `soil` (soilTexture: the soil's relief up close).
 * @param {{ textures?: Record<string, string> }} manifest
 */
export function detailTextures(manifest) {
  const tex = manifest.textures || {}, rock = rockRelief();
  // Inject real Poly Haven cliff albedo luminance + photogrammetry micro-normals into rockRelief()
  if (tex.rock || tex.rock_n) {
    Promise.all([
      tex.rock ? loadTextureAsync(tex.rock, { srgb: false }) : Promise.resolve(null),
      tex.rock_n ? loadTextureAsync(tex.rock_n, { srgb: false }) : Promise.resolve(null),
    ]).then(([tCol, tNor]) => {
      const S = rock.image.width, d = rock.image.data;
      const readPx = t => {
        const img = t?.image; if (!img?.width) return null;
        const c = document.createElement('canvas'); c.width = c.height = S;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, S, S);
        return g.getImageData(0, 0, S, S).data;
      };
      const cPx = readPx(tCol), nPx = readPx(tNor);
      if (cPx) for (let i = 0; i < S * S; i++) d[i * 4 + 2] = cPx[i * 4] * 0.299 + cPx[i * 4 + 1] * 0.587 + cPx[i * 4 + 2] * 0.114;
      if (nPx) for (let i = 0; i < S * S; i++) {
        // Blend 62% real photogrammetry cliff normals with 38% procedural macro strata joints
        d[i * 4] = Math.round(d[i * 4] * 0.38 + nPx[i * 4] * 0.62);
        d[i * 4 + 1] = Math.round(d[i * 4 + 1] * 0.38 + nPx[i * 4 + 1] * 0.62);
      }
      if (cPx || nPx) rock.needsUpdate = true;
    });
  }
  const soilFallback = soilTexture();
  const groundFallback = noiseTexture(7, 0.62);
  const ground = tex.ground ? loadTexture(tex.ground, { srgb: true, fallback: groundFallback }) : groundFallback;
  const soil = tex.ground_n ? loadTexture(tex.ground_n, { srgb: false, fallback: soilFallback }) : soilFallback;
  const trail = tex.trail ? loadTexture(tex.trail, { srgb: true, fallback: groundFallback }) : ground;
  const trailN = tex.trail_n ? loadTexture(tex.trail_n, { srgb: false, fallback: soilFallback }) : soil;
  return { ground, rock, soil, trail, trailN };
}

// ------------------------------------------------------------------ terrain (streamed chunks + LOD)
const CHUNK = 256, NC = WORLD.size / CHUNK;
// [within m of the chunk, segments per side]: 2 m quads up close, where a 4 m trail tread and its banks must show
const LODS = [[130, 128], [450, 64], [1000, 32], [2000, 16], [Infinity, 8]];
// The Outer Lands: tiles 1024 m a side (a 10 x 10 grid less the 4 x 4 the old chunks cover), their vertices on the far
// bake's 8 m texel centres (-5119 + 8 i, which the old chunks' edges fall on too). 128 segments is the bake itself.
const TILE = 1024, TILE_X0 = -OUTER.half + OUTER.size / OUTER.bake / 2, TILES = OUTER.size / TILE;
const TILE_LODS = [[700, 128], [2200, 64], [4500, 32], [Infinity, 16]];
// GLSL: the grid a pixel reads (the old bake, the far one, both blended over the seam: Land.js coreWeight) and its
// samples, with explicit gradients (a read inside a branch has none of its own)
const DUAL = `
  uniform sampler2D tGroundF, tAuxF, tGrassF, tCliffF; uniform float uHalfF, uSizeF, uCoreEdge, uSeam;
  float coreW(vec2 p){ return smoothstep(0.0, uSeam, uCoreEdge - max(abs(p.x), abs(p.y))); }
`;

export class Terrain {
  constructor(land, details) {
    this.land = land; const far = land.far;
    this.group = new THREE.Group(); this.group.name = 'terrain';
    this.chunks = []; this.due = []; // due: chunks waiting for a level to be built (update)
    // Colour and normal come per pixel from the bake's textures (land.groundTex / auxTex), not from the vertices: a far
    // chunk of 32 m quads is still coloured and lit at the bake's 2 m, and a trail stays a line, not a row of blots.
    this.material = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    /** m: where the snow lies from (330, as the map has it); fresh snow brings it down round the camera while it snows (main.ts) */
    this.snowLine = { value: 330 };
    this.material.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, { tDetail: { value: details.ground }, tRock: { value: details.rock }, tSoil: { value: details.soil },
        tTrail: { value: details.trail || details.ground }, tTrailN: { value: details.trailN || details.soil }, tGrass: { value: land.grassTex },
        tGround: { value: land.groundTex }, tCliff: { value: land.rockTex }, tAux: { value: land.auxTex }, uHalf: { value: WORLD.half }, uSize: { value: WORLD.size }, uSnowLine: this.snowLine,
        tGroundF: { value: far.groundTex }, tAuxF: { value: far.auxTex }, tGrassF: { value: far.grassTex }, tCliffF: { value: far.rockTex },
        uHalfF: { value: OUTER.half }, uSizeF: { value: OUTER.size }, uCoreEdge: { value: WORLD.half - land.cell / 2 }, uSeam: { value: OUTER.seam } });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vWPos; uniform sampler2D tDetail, tRock, tSoil, tTrail, tTrailN, tGrass, tGround, tCliff, tAux; uniform float uHalf, uSize, uSnowLine;${DUAL}
          vec3 tNrm; // world normal of this pixel: the bake's slope, roughened by the rock relief
          vec3 soilDn = vec3(0.0); float tWet = 0.0; float tRough = 0.94; // (per-surface PBR roughness, soil relief, wet shore)
          float lum(vec3 c){ return dot(c, vec3(.299,.587,.114)); }
          // the rock relief (rockTexture) laid on from three sides: xyz = how it tilts the world normal, w = its brightness.
          // A side with no weight (rockWeights) is not read: on gentle ground two reads of the three are saved, ~1 ms of an
          // Iris Xe's frame where hills fill the view (explicit gradients: the same mip inside the branch as outside)
          vec4 rockTri(vec3 p, vec3 w, vec3 px, vec3 py){ // (px, py: p's screen derivatives, taken outside any branch)
            vec4 x = vec4(0.5, 0.5, 0.0, 0.0), y = x, z = x;
            if (w.x > 0.0) x = textureGrad(tRock, p.zy, px.zy, py.zy);
            if (w.y > 0.0) y = textureGrad(tRock, p.xz, px.xz, py.xz);
            if (w.z > 0.0) z = textureGrad(tRock, p.xy, px.xy, py.xy);
            vec2 a = x.rg * 2.0 - 1.0, b = y.rg * 2.0 - 1.0, c = z.rg * 2.0 - 1.0;
            return vec4(vec3(0.0, a.y, a.x) * w.x + vec3(b.x, 0.0, b.y) * w.y + vec3(c.x, c.y, 0.0) * w.z, x.b * w.x + y.b * w.y + z.b * w.z);
          }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          {
            // the bakes' samples here: the old continent's, the Outer Lands', or the two blended over the seam
            vec2 wuv = (vWPos.xz + uHalf) / uSize, fuv = (vWPos.xz + uHalfF) / uSizeF;
            vec2 wdx = dFdx(wuv), wdy = dFdy(wuv), fdx = dFdx(fuv), fdy = dFdy(fuv);
            float cw = coreW(vWPos.xz);
            vec4 aux, gnd, gr, auxB; vec3 cliff;
            if (cw >= 1.0) { aux = textureGrad(tAux, wuv, wdx, wdy); auxB = textureGrad(tAux, wuv, wdx * 8.0, wdy * 8.0); gnd = textureGrad(tGround, wuv, wdx, wdy); gr = texture2D(tGrass, wuv); cliff = texture2D(tCliff, wuv).rgb; }
            else if (cw <= 0.0) { aux = textureGrad(tAuxF, fuv, fdx, fdy); auxB = textureGrad(tAuxF, fuv, fdx * 2.0, fdy * 2.0); gnd = textureGrad(tGroundF, fuv, fdx, fdy); gr = texture2D(tGrassF, fuv); cliff = texture2D(tCliffF, fuv).rgb; }
            else {
              aux = mix(textureGrad(tAuxF, fuv, fdx, fdy), textureGrad(tAux, wuv, wdx, wdy), cw); auxB = mix(textureGrad(tAuxF, fuv, fdx * 2.0, fdy * 2.0), textureGrad(tAux, wuv, wdx * 8.0, wdy * 8.0), cw);
              gnd = mix(textureGrad(tGroundF, fuv, fdx, fdy), textureGrad(tGround, wuv, wdx, wdy), cw); gr = mix(texture2D(tGrassF, fuv), texture2D(tGrass, wuv), cw); cliff = mix(texture2D(tCliffF, fuv).rgb, texture2D(tCliff, wuv).rgb, cw);
            }
            vec2 e = aux.rg * 2.0 - 1.0, sl = sign(e) * e * e * 8.0; // (Land.js: slope, sqrt-encoded)
            vec3 n = normalize(vec3(-sl.x, 1.0, -sl.y));
            float path = aux.b, dist = distance(vWPos, cameraPosition);
            float near = 1.0 - smoothstep(18.0, 60.0, dist), mid = 1.0 - smoothstep(220.0, 700.0, dist);
            float macro = lum(texture2D(tDetail, vWPos.xz / 353.0).rgb);
            float macro2 = lum(texture2D(tDetail, mat2(0.76, -0.65, 0.65, 0.76) * vWPos.xz / 147.0 + 0.23).rgb);
            float macroMix = macro * 0.58 + macro2 * 0.42;
            float g = lum(texture2D(tDetail, vWPos.xz / 7.0).rgb) * 0.6 + lum(texture2D(tDetail, vWPos.xz / 41.0).rgb) * 0.4;
            // Anti-tiling multi-scale Poly Haven PBR meadow/earth & pebble detail (rotated prime scales eliminate grid repetition)
            vec2 gUv1 = vWPos.xz / 3.2, gUv2 = mat2(0.8, -0.6, 0.6, 0.8) * vWPos.xz / 8.7 + 0.37;
            vec3 gndTexA = texture2D(tDetail, gUv1).rgb;
            vec3 gndTexB = texture2D(tDetail, gUv2).rgb;
            vec3 gndTex = mix(gndTexA, gndTexB, 0.44);
            float grit = lum(gndTex);
            float mossN = lum(texture2D(tDetail, mat2(0.6, 0.8, -0.8, 0.6) * vWPos.xz / 29.0).rgb);
            // Multi-frequency height-blend perturbation for crisp, organic biome & slope transitions
            float edgeNoise = (g - 0.5) * 0.52 + (grit - 0.5) * 0.32 + (mossN - 0.5) * 0.16;
            // rock relief at three scales (61 m cliff bands, 14 m blocks, 3 m cracks up close), laid on from three sides so
            // it does not stretch down a face. The beds lie as the bake's structure has them (aux.a: folded, tilted, broken
            // off at the faults, as its ledges), waving a little more with the big noise: not ringing a peak like contours.
            // Up a face they thin and thicken (the height stretched and squeezed), so the 61 m tile does not repeat
            vec3 w = pow(abs(n), vec3(4.0)); w /= (w.x + w.y + w.z);
            w *= step(0.02, w); w /= (w.x + w.y + w.z); // (rockWeights: a side under 2% is left out, the rest share its part)
            float sy = vWPos.y + aux.a * 255.0 - 128.0 + (macro - 0.5) * 10.0;
            vec3 rp = vec3(vWPos.x, sy + 7.0 * sin(sy / 19.0) + 4.0 * sin(sy / 53.0 + 2.0), vWPos.z);
            vec3 rx = dFdx(rp), ry = dFdy(rp);
            vec4 r1 = rockTri(rp / 14.0, w, rx / 14.0, ry / 14.0), r2 = rockTri(rp / 61.0 + 0.37, w, rx / 61.0, ry / 61.0);
            vec4 r3 = near > 0.0 || path > 0.19 ? rockTri(rp / 3.1 + 0.11, w, rx / 3.1, ry / 3.1) : vec4(0.0, 0.0, 0.0, 0.5); // (the 3 m cracks: up close and on the roads' tread only)
            float relief = mix(r2.w, r1.w, mid) - 0.5;
            // Crisp height-modulated rock boundary: rock breaks out where relief stands proud, never a soft muddy gradient
            float rockAmt = smoothstep(0.11, 0.23, 1.0 - n.y + relief * 0.17 + edgeNoise * 0.22) * (1.0 - path);
            // (gnd, read above: rgb the soil, a how open the spot is: hollows < 0.5 < crests)
            // the hillside as a whole (the slope map read some 16 m wide): a ledge is level, but it lies on a mountain side
            vec2 eb = auxB.rg * 2.0 - 1.0; // (the slope map a few mips down: some 16 m wide)
            float hill = smoothstep(0.02, 0.1, dot(eb, eb));
            // rock: the region's cliff colour in paler and darker beds of uneven thickness (a line through the noise
            // texture: thick beds, thin beds, and the texture's own mip levels keep them from shimmering far away; some
            // faces massive, others banded strongly); darker and stained with the soil low down, where it stays wet
            float beds = (texture2D(tDetail, vec2(rp.y / 83.0, rp.y / 1531.0 + 0.31)).r - 0.5) * (0.15 + 0.7 * smoothstep(0.38, 0.62, macro));
            float rockD = mix(r2.w, r1.w * 0.55 + r2.w * 0.45, mid); rockD = mix(rockD, rockD * 0.62 + r3.w * 0.38, near);
            vec3 rockC = cliff;
            float low = 1.0 - smoothstep(30.0, 150.0, vWPos.y);
            rockC = mix(rockC, rockC * 0.6 + gnd.rgb * 0.3, low * 0.7) * rockD * 2.0 * (0.92 + beds) * (0.8 + 0.4 * macroMix);
            // Height-modulated road gravel & verge transition (sharp compacted tread with organic scattered verge)
            float pathH = path + (grit - 0.5) * 0.26 + (r3.w - 0.5) * 0.14;
            float tread = smoothstep(0.36, 0.48, pathH), verge = smoothstep(0.10, 0.36, pathH) * (1.0 - tread);
            g = mix(g, g * 0.5 + grit * 0.28 + r3.w * 0.22, tread);
            // Crisp noise-modulated wet shoreline & riverbank band (active on all detail levels)
            float shoreH = vWPos.y + (grit - 0.5) * 0.65 + (mossN - 0.5) * 0.35;
            float wetCore = 1.0 - smoothstep(0.05, 1.35, shoreH);
            float wetDamp = 1.0 - smoothstep(1.1, 2.5, shoreH);
            tWet = clamp(wetCore * 0.85 + wetDamp * 0.28, 0.0, 1.0) * (1.0 - rockAmt * 0.65);
            // Distance-adaptive BotW macro tonal patches across rolling hills & ridges (sunlit meadow warmth vs cool hollows)
            float farPatch = smoothstep(42.0, 290.0, dist);
            vec3 hillPatch = mix(vec3(1.0), mix(vec3(0.90, 0.96, 0.95), vec3(1.10, 1.04, 0.88), smoothstep(0.26, 0.74, macroMix)), 0.32 + 0.52 * farPatch);
            vec3 ridgeTone = mix(vec3(0.95, 0.98, 1.03), vec3(1.05, 1.02, 0.95), smoothstep(0.30, 0.72, gnd.a));
            // Organic soil hue breakup + rich Poly Haven meadow/earth albedo texture up close (preserves each biome's palette!)
            vec3 soilTint = mix(vec3(0.92, 0.96, 0.88), vec3(1.08, 1.02, 0.90), smoothstep(0.28, 0.72, mossN)) * hillPatch * ridgeTone;
            vec3 col = gnd.rgb * soilTint * g * 2.0 * (0.78 + 0.44 * macroMix) * (1.0 + tread * (0.14 + 0.09 * smoothstep(0.4, 0.9, grit)) - verge * 0.34);
            float pbrR = 0.92;
            #if TERRAIN_DETAIL > 0
            // graphics detail 1+: real Poly Haven PBR albedo, dual-scale normal maps, pebble trails/shores, and wet gloss
            float close = 1.0 - smoothstep(TERRAIN_DETAIL > 1 ? 34.0 : 18.0, TERRAIN_DETAIL > 1 ? 92.0 : 56.0, dist);
            // Blend real Poly Haven leafy_grass / earth texture detail onto open ground & meadows
            vec3 meadowMicro = gnd.rgb * mix(vec3(1.0), gndTex / max(0.22, lum(gndTex)) * (0.68 + 0.72 * grit), 0.72);
            col = mix(col, meadowMicro * soilTint * (0.84 + 0.34 * macroMix), close * 0.66 * (1.0 - tread) * (1.0 - rockAmt));
            // Real Poly Haven river-pebble & gravel albedo + packed normal/roughness on roads, trails, riverbanks & shores!
            float pebbleMask = clamp(tread + verge * 0.52 + tWet * 0.88, 0.0, 1.0);
            vec2 pUv1 = vWPos.xz / 2.35, pUv2 = mat2(0.8, -0.6, 0.6, 0.8) * vWPos.xz / 5.9 + 0.19;
            vec3 trailCol = mix(texture2D(tTrail, pUv1).rgb, texture2D(tTrail, pUv2).rgb, 0.42);
            vec3 trailNR1 = texture2D(tTrailN, pUv1).rgb, trailNR2 = texture2D(tTrailN, pUv2).rgb;
            vec3 soilNR1 = texture2D(tSoil, gUv1).rgb, soilNR2 = texture2D(tSoil, gUv2).rgb;
            vec2 sd1 = (soilNR1.rg * 2.0 - 1.0), sd2 = (soilNR2.rg * 2.0 - 1.0) * mat2(0.8, -0.6, 0.6, 0.8);
            vec2 td1 = (trailNR1.rg * 2.0 - 1.0), td2 = (trailNR2.rg * 2.0 - 1.0) * mat2(0.8, -0.6, 0.6, 0.8);
            vec2 groundSlope = mix(sd1 * 0.65 + sd2 * 0.35, td1 * 0.72 + td2 * 0.38, pebbleMask);
            soilDn = vec3(-groundSlope.x, 0.0, -groundSlope.y) * mix(0.68, 0.96, pebbleMask) * close;
            pbrR = mix(mix(soilNR1.b, soilNR2.b, 0.4), mix(trailNR1.b, trailNR2.b, 0.4), pebbleMask);
            // Height-modulated pebble & sand-gravel blend onto worn paths, roads & shorelines while keeping biome tint cohesive
            float pebHeight = smoothstep(0.18, 0.68, pebbleMask + (lum(trailCol) - 0.5) * 0.25);
            vec3 pebbleShaded = mix(gnd.rgb, trailCol, 0.76) * (0.94 + 0.24 * lum(trailCol));
            col = mix(col, pebbleShaded, pebHeight * close * 0.80);
            #endif
            // Crisp wet-shoreline darkening & subtle rich saturation near water level
            col *= mix(vec3(1.0), vec3(0.46, 0.50, 0.54), tWet);
            // Subtle lichen/moss on gentler rock ledges for believable cliff-to-grass elevation transitions
            float ledgeMoss = smoothstep(0.45, 0.76, n.y + edgeNoise * 0.14) * rockAmt * (1.0 - path) * smoothstep(0.36, 0.66, mossN);
            rockC = mix(rockC, gnd.rgb * 1.15, ledgeMoss * 0.55);
            // scree: broken rock lying on the ledges and at the foot of the faces (height-modulated organic boundary)
            float scree = smoothstep(0.22, 0.78, hill + edgeNoise * 0.32) * (1.0 - rockAmt) * (1.0 - path);
            col = mix(col, mix(gnd.rgb, cliff * 1.7, 0.72) * (0.55 + 0.9 * mix(grit, r3.w, near * 0.6)), scree * 0.85);
            // blend toward the grass colour with height-modulated edge breakup so distant meadows stay organic & cohesive
            vec3 tip = pow(gr.rgb, vec3(2.2)) * hillPatch;
            float far = smoothstep(70.0, 260.0, dist);
            float grassMask = smoothstep(0.08, 0.62, gr.a + (mossN - 0.5) * 0.22 + (grit - 0.5) * 0.12);
            col = mix(col, tip * 0.62, grassMask * (0.35 + 0.5 * far) * (1.0 - rockAmt) * (1.0 - tWet * 0.75));
            col = mix(col, rockC, rockAmt) * clamp(0.4 + 1.2 * gnd.a, 0.45, 1.12); // (dark in the gullies and under the walls)
            // snow above the snow line (lower on north faces): on ledges, gentle ground and in hollows, not on the
            // walls; multi-frequency noise & rock relief carve a crisp wind-scoured edge
            float sline = mix(uSnowLine, 330.0, smoothstep(500.0, 1100.0, dist)); // (fresh snow only round the camera, where it falls)
            float line = smoothstep(sline, sline + 85.0, vWPos.y + clamp(sl.y, 0.0, 1.0) * 30.0 + (macroMix - 0.5) * 70.0 + edgeNoise * 18.0);
            float snow = smoothstep(0.35, 0.60, line * (1.0 - smoothstep(0.14, 0.28, 1.0 - n.y + relief * 0.14 + edgeNoise * 0.16 + (gnd.a - 0.5) * 0.24))) * (1.0 - path);
            // Subtle micro-crystalline snow sparkle up close & BotW azure hollow tint
            float spk = snow * near * smoothstep(0.86, 0.98, fract(sin(dot(floor(vWPos.xz * 7.5), vec2(127.1, 311.7))) * 43758.5453));
            vec3 snowCol = mix(vec3(0.78, 0.86, 0.97), vec3(0.90, 0.93, 0.98), clamp(0.55 + 0.7 * gnd.a, 0.0, 1.0));
            col = mix(col, snowCol * (0.9 + 0.18 * g) + vec3(0.35, 0.40, 0.48) * spk, snow);
            diffuseColor.rgb = col;
            // Per-surface PBR roughness driven by real Poly Haven roughness maps: cliffs catch rim light, pebbles glisten, wet shores reflect
            float baseR = mix(clamp(pbrR, 0.62, 0.96), 0.76 - 0.14 * rockD, rockAmt);
            baseR = mix(baseR, clamp(pbrR * 0.92, 0.58, 0.88), tread);
            baseR = mix(baseR, 0.46, snow);
            tRough = mix(baseR, 0.15, tWet);
            // relief: the rock's own normals on rock (a trace in the scree; soil and snow lie smooth), the finer scales only nearer
            vec3 dn = r2.xyz * 0.8 + r1.xyz * mid + r3.xyz * near * 0.7;
            dn -= n * dot(dn, n);
            tNrm = normalize(n + dn * (rockAmt * 0.85 + scree * 0.25) * (1.0 - snow * 0.8) + soilDn * (1.0 - rockAmt) * (1.0 - snow * 0.6));
          }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = tRough;')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mat3(viewMatrix) * tNrm);');
    };
    this.material.defines = { TERRAIN_DETAIL: 1 };
    const add = (cx, cz, x0, z0, size, lods) => {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
      mesh.receiveShadow = true; mesh.visible = false;
      this.chunks.push({ cx, cz, x0, z0, size, lods, lod: -1, mesh, geos: {} }); this.group.add(mesh);
    };
    // (the grid sits half a texel in from the chunk's corner: every vertex on a texel centre)
    for (let j = 0; j < NC; j++) for (let i = 0; i < NC; i++) {
      const x0 = i * CHUNK - WORLD.half + land.cell / 2, z0 = j * CHUNK - WORLD.half + land.cell / 2;
      add(x0 - land.cell / 2 + CHUNK / 2, z0 - land.cell / 2 + CHUNK / 2, x0, z0, CHUNK, LODS);
    }
    // the Outer Lands' tiles, round the old chunks
    const inner = (k, n) => k * TILE + TILE_X0 >= -WORLD.half && (k + 1) * TILE + TILE_X0 <= WORLD.half + n;
    for (let j = 0; j < TILES; j++) for (let i = 0; i < TILES; i++) {
      if (inner(i, 2) && inner(j, 2)) continue;
      const x0 = TILE_X0 + i * TILE, z0 = TILE_X0 + j * TILE;
      add(x0 + TILE / 2, z0 + TILE / 2, x0, z0, TILE, TILE_LODS);
    }
    // past the Outer Lands' bake a plain sea floor out to the ocean's reach (it follows the camera, 7 km each way): without
    // it the sky showed through the open sea as a pale square round the world. The material samples the bake's edge there
    const e0 = TILE_X0, e1 = TILE_X0 + TILES * TILE, F = 13000, Y = -42, q = []; // (below the edge's deepest, -40: the tiles' skirts close the step)
    for (const [ax, az, bx, bz] of [[-F, -F, F, e0], [-F, e1, F, F], [-F, e0, e0, e1], [e1, e0, F, e1]])
      q.push(ax, Y, az, ax, Y, bz, bx, Y, bz, ax, Y, az, bx, Y, bz, bx, Y, az);
    const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.Float32BufferAttribute(q, 3));
    fg.setAttribute('normal', new THREE.Float32BufferAttribute(q.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); fg.computeBoundingSphere();
    const floor = new THREE.Mesh(fg, this.material); floor.receiveShadow = true; floor.name = 'seaFloor'; this.group.add(floor);
  }
  /** Graphics detail (GraphicsOptions.detail): 0 the plain soil (Low), 1 relief and patches up close, 2 the same further out. */
  setDetail(d) { if (this.material.defines.TERRAIN_DETAIL === d) return; this.material.defines.TERRAIN_DETAIL = d; this.material.needsUpdate = true; }
  /** Chunk geometry at `seg` segments per side (built once per chunk and level, then kept: moving back is free). */
  build(ch, seg) {
    const cached = ch.geos[seg];
    if (cached) { ch.mesh.geometry = cached; ch.mesh.visible = true; return false; }
    // (the grid sits half a texel in from the chunk's corner: every vertex on a texel centre, so the 2 m level is the
    // bake itself and Land.heightAt, its triangles, is the ground drawn; chunks still meet edge to edge)
    const L = this.land, step = ch.size / seg, x0 = ch.x0, z0 = ch.z0, V = seg + 1;
    const count = V * V + 4 * V;
    const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3);
    // heights on the grid plus a one-step border, so normals come from neighbours already sampled (4x fewer lookups)
    const W = V + 2, h = new Float32Array(W * W);
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) h[j * W + i] = L.heightAt(x0 + (i - 1) * step, z0 + (j - 1) * step);
    const put = (k, i, j, dy = 0) => {
      const o = k * 3, x = x0 + i * step, z = z0 + j * step, c = (j + 1) * W + i + 1;
      pos[o] = x; pos[o + 1] = h[c] - dy; pos[o + 2] = z;
      let nx = h[c - 1] - h[c + 1], ny = 2 * step, nz = h[c - W] - h[c + W]; const n = 1 / Math.hypot(nx, ny, nz);
      nrm[o] = nx * n; nrm[o + 1] = ny * n; nrm[o + 2] = nz * n;
    };
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) put(j * V + i, i, j);
    let k = V * V; // skirt vertices, hanging below each edge (the indices are shared per level: chunkIndex)
    for (const [alongZ, fixed] of [[true, 0], [true, seg], [false, 0], [false, seg]])
      for (let t = 0; t < V; t++) { // as deep as the ground steps along the edge: the neighbour, at another level, cuts the corners of a cliff differently
        const i = alongZ ? fixed : t, j = alongZ ? t : fixed, c = (j + 1) * W + i + 1, o = alongZ ? W : 1;
        put(k++, i, j, 3 + step + Math.max(Math.abs(h[c] - h[c - o]), Math.abs(h[c] - h[c + o])));
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setIndex(chunkIndex(seg));
    g.computeBoundingSphere();
    ch.geos[seg] = g; ch.mesh.geometry = g; ch.mesh.visible = true;
    return true;
  }
  /**
   * Pick each chunk's level; at most `budget` new geometries are built per frame, the nearest chunk's first (after a
   * fast travel dozens are due, and the ground underfoot must not be the last of them). Switching to a built one is free.
   */
  update(cam, budget = 1) {
    const due = this.due; due.length = 0;
    for (const ch of this.chunks) {
      const L = ch.lods, far = Math.hypot(ch.cx - cam.x, ch.cz - cam.z), d = Math.max(0, far - ch.size * 0.7);
      let lod = 0; while (d >= L[lod][0]) lod++;
      if (ch.lod >= 0 && lod > ch.lod && d < L[ch.lod][0] + 60) lod = ch.lod; // hysteresis
      if (lod === ch.lod) continue;
      if (ch.geos[L[lod][1]] || ch.lod < 0) this.show(ch, lod); else { ch.d = far; ch.want = lod; due.push(ch); } // (far, not d: d is 0 for every chunk round the camera)
    }
    if (due.length > budget) due.sort(nearest);
    for (let i = 0; i < budget && i < due.length; i++) this.show(due[i], due[i].want);
  }
  /** Draw a chunk at level `lod` (built now if it never was). Once it is far off, its 2 m mesh (0.4 MB, the finest level's) is given back: a long journey would otherwise keep one for every chunk passed. */
  show(ch, lod) {
    const L = ch.lods; this.build(ch, L[lod][1]); ch.lod = lod;
    const fine = ch.geos[L[0][1]];
    if (lod > 1 && fine) { fine.setIndex(null); fine.dispose(); ch.geos[L[0][1]] = undefined; } // (the index is shared by every chunk: it stays)
  }
}

const nearest = (a, b) => a.d - b.d;
const _indexCache = new Map();
/** Triangle indices of a chunk with `seg` segments (grid + both-sided skirts), the same for every chunk. */
function chunkIndex(seg) {
  if (_indexCache.has(seg)) return _indexCache.get(seg);
  const V = seg + 1, idx = [];
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) { const a = j * V + i, b = a + 1, d = a + V, e = d + 1; idx.push(a, d, b, b, d, e); }
  let k = V * V;
  for (const [alongZ, fixed] of [[true, 0], [true, seg], [false, 0], [false, seg]]) {
    const start = k; k += V;
    for (let t = 0; t < seg; t++) {
      const a = alongZ ? t * V + fixed : fixed * V + t, b = alongZ ? (t + 1) * V + fixed : fixed * V + t + 1, s0 = start + t, s1 = s0 + 1;
      idx.push(a, s0, b, b, s0, s1, a, b, s0, b, s1, s0); // both windings
    }
  }
  const attr = new THREE.BufferAttribute(new Uint16Array(idx), 1); // (at most 129 x 129 + 4 x 129 vertices)
  _indexCache.set(seg, attr);
  return attr;
}

// ------------------------------------------------------------------ ocean
// The ripples: a dozen trains of waves of different lengths, mostly running one way (with the wind), each a whole
// number of waves across the tile so it repeats seamlessly. (Three sines in rows read as stripes over the whole sea.)
function waterNormals() {
  const s = 256, c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d'), img = g.createImageData(s, s);
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const waves = []; // [waves across the tile in x, in y, phase, slope amplitude]
  for (let i = 0; i < 14; i++) {
    const a = 0.5 + (rnd() - 0.5) * 2.4, f = 2 + rnd() * rnd() * 16, kx = Math.round(Math.cos(a) * f), ky = Math.round(Math.sin(a) * f), k = Math.hypot(kx, ky);
    if (k > 0) waves.push([kx, ky, rnd() * Math.PI * 2, 1 / Math.pow(k, 1.5)]); // (a short wave is low: its slope falls off slowly)
  }
  const sx = new Float32Array(s * s), sy = new Float32Array(s * s); let ms = 0;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const u = (x / s) * Math.PI * 2, v = (y / s) * Math.PI * 2, i = y * s + x;
    for (const [kx, ky, ph, a] of waves) { const d = Math.cos(kx * u + ky * v + ph) * a; sx[i] += kx * d; sy[i] += ky * d; }
    ms += sx[i] * sx[i] + sy[i] * sy[i];
  }
  const k = 0.3 / Math.sqrt(ms / (s * s)); // (the old map's typical tilt)
  for (let i = 0; i < s * s; i++) { const o = i * 4; img.data[o] = 127.5 - 127.5 * Math.max(-1, Math.min(1, sx[i] * k)); img.data[o + 1] = 127.5 - 127.5 * Math.max(-1, Math.min(1, sy[i] * k)); img.data[o + 2] = 255; img.data[o + 3] = 255; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
export function makeOcean() {
  const nm = waterNormals(); nm.repeat.set(1400, 1400);
  const mat = new THREE.MeshPhysicalMaterial({ color: '#15505e', roughness: 0.06, metalness: 0, transparent: true, opacity: 0.9,
    normalMap: nm, normalScale: new THREE.Vector2(0.3, 0.3), clearcoat: 0.6 });
  waterShader(mat);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(14000, 14000, 160, 160), mat);
  m.rotation.x = -Math.PI / 2; m.position.y = 0.05; m.receiveShadow = true; m.name = 'ocean';
  m.userData.update = t => { nm.offset.set(t * 0.004, t * 0.0025); waterU.uTime.value = t; };
  oceanMesh = m;
  return m;
}
// The waves' rise (waterShader's calcGerstnerWave: the same directions, heights, lengths and speeds) and the ocean mesh's
// grid, for waterAt
const WAVES = [[0.82, 0.57, 0.14, 0.28, 1.35], [0.35, -0.93, 0.08, 0.52, 1.85], [-0.74, 0.67, 0.045, 0.95, 2.4]].map(([x, z, A, w, ph]) => { const l = Math.hypot(x, z); return [x / l, z / l, A, w, ph]; });
const OCEAN_SEG = 14000 / 160, OCEAN_HALF = 7000;
let oceanMesh = null;
function waveAt(x, z, t) { let y = 0; for (const [dx, dz, A, w, ph] of WAVES) y += A * Math.sin((dx * x + dz * z) * w + ph * t); return y; }
/**
 * The sea's surface at (x, z) as it is drawn: the waves ride the ocean mesh's vertices, 87.5 m apart, so between them the
 * surface is the flat triangle they span, rising and falling as they do (flat on the Low preset). A swimmer floats on it.
 * @param {number} x @param {number} z
 * @param {THREE.Vector3} out (height, its rise per m along x, along z)
 * @returns {THREE.Vector3} out
 */
export function waterAt(x, z, out) {
  const m = oceanMesh, base = m ? m.position.y : 0.05;
  if (!m || !waterDetail || !waterU.tHeight.value) return out.set(base, 0, 0);
  const t = waterU.uTime.value, ox = m.position.x - OCEAN_HALF, oz = m.position.z - OCEAN_HALF;
  const gx = (x - ox) / OCEAN_SEG, gz = (z - oz) / OCEAN_SEG, ix = Math.floor(gx), iz = Math.floor(gz), u = gx - ix, v = gz - iz;
  const x0 = ox + ix * OCEAN_SEG, z0 = oz + iz * OCEAN_SEG, x1 = x0 + OCEAN_SEG, z1 = z0 + OCEAN_SEG;
  // (PlaneGeometry's two triangles a cell: a (x0, z0), b (x0, z1), d (x1, z0) on this side of the diagonal; b, c (x1, z1), d beyond it)
  const hb = waveAt(x0, z1, t), hd = waveAt(x1, z0, t);
  if (u + v <= 1) { const ha = waveAt(x0, z0, t); return out.set(base + ha + (hd - ha) * u + (hb - ha) * v, (hd - ha) / OCEAN_SEG, (hb - ha) / OCEAN_SEG); }
  const hc = waveAt(x1, z1, t);
  return out.set(base + hc - (hc - hb) * (1 - u) - (hc - hd) * (1 - v), (hc - hb) / OCEAN_SEG, (hc - hd) / OCEAN_SEG);
}
// ============================================================================
// SECTION 1.4: STYLIZED WATER SHADER (3-OCTAVE GERSTNER WAVES, VORONOI FOAM & CHROMATIC CAUSTICS)
// ============================================================================
const waterU = { uTime: { value: 0 }, tHeight: { value: null }, tHeightF: { value: null }, tFoam: { value: null }, uHalf: { value: WORLD.half }, uSize: { value: WORLD.size },
  uHalfF: { value: OUTER.half }, uSizeF: { value: OUTER.size }, uCoreEdge: { value: WORLD.half - WORLD.size / WORLD.bake / 2 }, uSeam: { value: OUTER.seam } };
const waterMats = new Set();
let waterDetail = 0;
/**
 * Give an ocean material the 3-octave Gerstner wave vertex displacement, Voronoi coastal foam, and chromatic caustics.
 * @param {THREE.MeshStandardMaterial} mat
 */
export function waterShader(mat) {
  waterMats.add(mat);
  mat.customProgramCacheKey = () => `water_gerstner_v2_${waterU.tHeight.value ? waterDetail : 0}`;
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, waterU);
    if (!waterDetail || !waterU.tHeight.value) return;
    sh.defines = { ...sh.defines, WATER_DETAIL: waterDetail };
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWPos;
uniform float uTime;
// 3-Octave Gerstner wave displacement (Section 1.4.1):
// P_displaced = P + sum_{i=1}^3 ( Q_i A_i D_{i,x} cos(D_i . P * omega_i + phi_i t), A_i sin(...), Q_i A_i D_{i,z} cos(...) )
vec3 calcGerstnerWave(vec2 xz, float t) { // (the numbers are WAVES's: waterAt follows the surface for a swimmer)
  vec2 D1 = normalize(vec2(0.82, 0.57)); float Q1 = 0.45, A1 = 0.14, w1 = 0.28, phi1 = 1.35;
  vec2 D2 = normalize(vec2(0.35, -0.93)); float Q2 = 0.38, A2 = 0.08, w2 = 0.52, phi2 = 1.85;
  vec2 D3 = normalize(vec2(-0.74, 0.67)); float Q3 = 0.32, A3 = 0.045, w3 = 0.95, phi3 = 2.40;
  float ph1 = dot(D1, xz) * w1 + phi1 * t;
  float ph2 = dot(D2, xz) * w2 + phi2 * t;
  float ph3 = dot(D3, xz) * w3 + phi3 * t;
  vec3 disp = vec3(0.0);
  disp.x += Q1 * A1 * D1.x * cos(ph1) + Q2 * A2 * D2.x * cos(ph2) + Q3 * A3 * D3.x * cos(ph3);
  disp.y += A1 * sin(ph1) + A2 * sin(ph2) + A3 * sin(ph3);
  disp.z += Q1 * A1 * D1.y * cos(ph1) + Q2 * A2 * D2.y * cos(ph2) + Q3 * A3 * D3.y * cos(ph3);
  return disp;
}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec4 wPosPre = modelMatrix * vec4(transformed, 1.0);
vec3 gerstner = calcGerstnerWave(wPosPre.xz, uTime);
// Note: PlaneGeometry is rotated -PI/2 around X, so local +Z is world +Y
transformed.x += gerstner.x;
transformed.y -= gerstner.z;
transformed.z += gerstner.y;`
      )
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');

    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWPos;
uniform sampler2D tHeight, tHeightF, tFoam;
uniform float uTime, uHalf, uSize, uHalfF, uSizeF, uCoreEdge, uSeam;
float wFoam;
// the ground under the water: the old bake's height map, the Outer Lands' beyond it (blended over the seam: Land.js)
float bedAt(vec2 p) {
  float cw = smoothstep(0.0, uSeam, uCoreEdge - max(abs(p.x), abs(p.y)));
  float f = cw < 1.0 ? texture2D(tHeightF, (p + uHalfF) / uSizeF).r : 0.0;
  return cw > 0.0 ? mix(f, texture2D(tHeight, (p + uHalf) / uSize).r, cw) : f;
}

// Voronoi cellular noise for coastal foam & caustics (Section 1.4.2 & 1.4.3)
vec2 voronoiHash(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}
float voronoiCellular(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = voronoiHash(n + g);
      o = 0.5 + 0.5 * sin(uTime * 1.4 + 6.2831 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      md = min(md, d);
    }
  }
  return sqrt(md);
}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float h0 = bedAt(vWPos.xz);
          float zScene = -h0;
          float zWater = -0.05;
          float depth = max(0.0, zScene - zWater);
          vec2 gr = vec2(bedAt(vWPos.xz + vec2(3.0, 0.0)), bedAt(vWPos.xz + vec2(0.0, 3.0))) - h0;
          float off = depth / max(length(gr) / 3.0, 0.03);
          float n = texture2D(tFoam, vWPos.xz / 9.0 + vec2(uTime * 0.012, uTime * 0.005)).r * 0.5 + texture2D(tFoam, vWPos.xz / 2.6 - vec2(uTime * 0.02, 0.0)).r * 0.5;

          // Section 1.4.2 Coastal Foam:
          // FoamFactor = clamp(1.0 - (Z_scene - Z_water) / depthThreshold, 0.0, 1.0) modulated with Voronoi cellular noise
          float depthThreshold = 1.65;
          float rawFoamFactor = clamp(1.0 - depth / depthThreshold, 0.0, 1.0);
          float voronoiCrest = 0.0; // (four Voronoi noises of nine hashes a pixel: only where they can show, in the shallows)
          if (rawFoamFactor > 0.0) voronoiCrest = smoothstep(0.28, 0.78, voronoiCellular(vWPos.xz * 0.55 + vec2(uTime * 0.15, -uTime * 0.1)));

          // Section 1.4.3 Refraction & Chromatic Dispersion Caustics
          vec2 causticUv = vWPos.xz * 0.42 + vec2(uTime * 0.08, -uTime * 0.06);
          float causticK = exp(-depth * 0.45) * 0.38;
          vec3 caustics = vec3(0.0);
          if (causticK > 0.01) caustics = vec3(smoothstep(0.45, 0.88, voronoiCellular(causticUv + vec2(0.035, 0.015))), smoothstep(0.45, 0.88, voronoiCellular(causticUv)), smoothstep(0.45, 0.88, voronoiCellular(causticUv - vec2(0.035, 0.015)))) * causticK;

          float deep = 1.0 - exp(-depth * 0.3);
          diffuseColor.rgb = mix(vec3(0.04, 0.24, 0.23) + caustics, diffuseColor.rgb * 0.82, deep);
          diffuseColor.a = mix(0.52, diffuseColor.a, 1.0 - exp(-depth * 0.9));

          float lap = smoothstep(0.84, 1.0, sin(off * 0.8 - uTime * 1.2 + n * 5.0)) * (1.0 - smoothstep(1.5, 8.0, off));
          float edge = 1.0 - smoothstep(0.15, 1.5, off + (n - 0.5) * 1.6);
          wFoam = clamp(max(max(edge, rawFoamFactor * voronoiCrest), lap * 0.65) * smoothstep(0.32, 0.6, n + edge * 0.28), 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.96, 0.98), wFoam);
          diffuseColor.a = max(diffuseColor.a, wFoam * 0.96);
        }`
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.85, wFoam);')
      .replace('#include <normal_fragment_maps>', `
        vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        mapN.xy += (texture2D(normalMap, mat2(0.8, -0.6, 0.6, 0.8) * vWPos.xz / 23.0 - uTime * vec2(0.003, -0.006)).xy * 2.0 - 1.0) * 0.8;
        #if WATER_DETAIL > 1
          mapN.xy += (texture2D(normalMap, mat2(-0.28, 0.96, -0.96, -0.28) * vWPos.xz / 71.0 + uTime * 0.0021).xy * 2.0 - 1.0) * 0.6;
        #endif
        mapN.xy *= normalScale * 0.62 * (1.0 - wFoam * 0.7);
        normal = normalize( tbn * mapN );`);
  };
}
/**
 * The world the water lies over (once loaded): its height map for the depth, a grey noise texture for the foam.
 * @param {Land} land
 * @param {THREE.Texture} noise
 */
export function setWaterLand(land, noise) { waterU.tHeight.value = land.heightTex; waterU.tHeightF.value = land.far.heightTex; waterU.tFoam.value = noise; for (const m of waterMats) m.needsUpdate = true; }
/** Graphics detail for the water: 0 the plain sheet (Low), 1 shore, depth and two normal layers, 2 a third, broad layer. */
export function setWaterDetail(d) { if (d === waterDetail) return; waterDetail = d; for (const m of waterMats) m.needsUpdate = true; }

// ============================================================================
// SECTION 1.2.2: VOLUMETRIC CLOUD SYSTEM (3D RAY-MARCHED WORLEY-PERLIN SLAB 400m-700m)
// ============================================================================
const CLOUD_TILE = 4, CLOUD_Y0 = 0.6, CLOUD_DY = 0.8; // what the bake covers, in the density's own units: 4 tile across, y from the slab's foot to the light's reach above its top
/**
 * The cloud density read from a small 3D texture, 64 x 64 x 16, made once at load. It was computed per sky pixel: up to
 * fourteen samples a pixel, two value noises and two Worley noises of 81 hashes each, ~7 ms of an Iris Xe's frame on the
 * plains. The texture holds the same mix, tiling every 7 km.
 */
function bakeCloudNoise() {
  const N = 64, M = 16, out = new Uint8Array(N * N * M);
  let seed = 7411; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const table = n => Float32Array.from({ length: n * n * n }, rnd);
  const smooth = f => f * f * (3 - 2 * f), wrap = (i, n) => ((i % n) + n) % n;
  const value = (t, n, x, y, z) => { // (x, y, z in cells; n cells to a period)
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = smooth(x - i), v = smooth(y - j), w = smooth(z - k);
    const at = (a, b, c) => t[wrap(a, n) + wrap(b, n) * n + wrap(c, n) * n * n];
    const l = (a, b, f) => a + (b - a) * f;
    return l(l(l(at(i, j, k), at(i + 1, j, k), u), l(at(i, j + 1, k), at(i + 1, j + 1, k), u), v), l(l(at(i, j, k + 1), at(i + 1, j, k + 1), u), l(at(i, j + 1, k + 1), at(i + 1, j + 1, k + 1), u), v), w);
  };
  const cells = n => [table(n), table(n), table(n)];
  const worley = (t, n, x, y, z) => {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z); let best = 1;
    for (let c = k - 1; c <= k + 1; c++) for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) {
      const o = wrap(a, n) + wrap(b, n) * n + wrap(c, n) * n * n, dx = a + t[0][o] - x, dy = b + t[1][o] - y, dz = c + t[2][o] - z, d = dx * dx + dy * dy + dz * dz;
      if (d < best) best = d;
    }
    return 1 - Math.sqrt(best);
  };
  const n1 = table(4), n2 = table(8), w1 = cells(6), w2 = cells(12);
  for (let m = 0, o = 0; m < M; m++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++, o++) { // (x, z tile; y runs up the third axis)
    const x = i / N * CLOUD_TILE, y = CLOUD_Y0 + (m + 0.5) / M * CLOUD_DY, z = j / N * CLOUD_TILE;
    const perlin = value(n1, 4, x, y, z) * 0.65 + value(n2, 8, x * 2, y * 2, z * 2) * 0.35;
    const cell = worley(w1, 6, x * 1.5, y * 1.5, z * 1.5) * 0.7 + worley(w2, 12, x * 3, y * 3, z * 3) * 0.3;
    out[o] = Math.round((perlin + (cell - perlin) * 0.42) * 255);
  }
  const t = new THREE.Data3DTexture(out, N, N, M); t.format = THREE.RedFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}
/** The march's detail by the graphics preset's world detail (main.ts applyGraphics): 0 = 3 steps and no sample toward the sun. */
export function setCloudDetail(clouds, d) {
  const m = clouds.material, steps = d > 1 ? 7 : d > 0 ? 5 : 3, sun = d > 0 ? 1 : 0;
  if (m.defines.STEPS !== steps || m.defines.SUN_SAMPLE !== sun) { m.defines.STEPS = steps; m.defines.SUN_SAMPLE = sun; m.needsUpdate = true; }
}
export function makeClouds() {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.BackSide, defines: { STEPS: 5, SUN_SAMPLE: 1 },
    uniforms: {
      tCloud: { value: bakeCloudNoise() },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunCol: { value: new THREE.Color(1, 0.9, 0.7) },
      uAmb: { value: new THREE.Color(0.7, 0.75, 0.85) },
      uCover: { value: 0 },
      uWind: { value: new THREE.Vector3(14.0, 0.0, 5.5) },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.99999; }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uCover;
      uniform vec3 uSunDir, uSunCol, uAmb, uWind;
      uniform highp sampler3D tCloud;
      varying vec3 vDir;

      // the Worley-Perlin density, baked (bakeCloudNoise): x, z tile, the third axis is the slab's height
      float sampleCloudDensity(vec3 worldPos) {
        float hFrac = clamp((worldPos.y - 400.0) / 300.0, 0.0, 1.0);
        // Rounded cumulus vertical profile
        float heightProfile = smoothstep(0.0, 0.22, hFrac) * (1.0 - smoothstep(0.68, 1.0, hFrac));
        vec3 p = (worldPos + uWind * uTime) * vec3(0.00055, 0.0018, 0.00055);
        float combined = texture(tCloud, vec3(p.xz / ${CLOUD_TILE.toFixed(1)}, (p.y - ${CLOUD_Y0.toFixed(2)}) / ${CLOUD_DY.toFixed(2)})).r;
        float thresh = 0.48 - uCover * 0.26;
        return smoothstep(thresh, thresh + 0.32, combined) * heightProfile;
      }

      // Henyey-Greenstein phase function (Section 1.2.2):
      // P_HG(theta, g) = (1 - g^2) / (4 * pi * (1 + g^2 - 2g cos(theta))^(3/2)), g = 0.72
      float phaseHG(float cosTheta, float g) {
        float g2 = g * g;
        return (1.0 - g2) / (12.5663706 * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5));
      }

      void main() {
        vec3 rd = normalize(vDir);
        if (rd.y < 0.01) discard;

        // Ray-march 3D cloud slab from altitude 400m to 700m
        float ry = max(rd.y, 0.08);
        float tStart = 400.0 / ry;
        float tEnd = 700.0 / ry;
        float dt = (tEnd - tStart) / float(STEPS);

        float cosTheta = dot(rd, normalize(uSunDir));
        float hg = phaseHG(cosTheta, 0.72);

        float transmittance = 1.0;
        vec3 scatteredLight = vec3(0.0);
        float tau = 0.012; // Beer-Lambert absorption coefficient

        for (int i = 0; i < STEPS; i++) {
          float t = tStart + (float(i) + 0.5) * dt;
          vec3 samplePos = rd * t;
          samplePos.y = mix(400.0, 700.0, (float(i) + 0.5) / float(STEPS));
          float dens = sampleCloudDensity(samplePos);
          if (dens > 0.001) {
            // Light optical depth toward sun for silver-lining rim glow
            #if SUN_SAMPLE
            float sunDens = sampleCloudDensity(samplePos + uSunDir * 65.0);
            #else
            float sunDens = dens * 0.7;
            #endif
            // Beer-Lambert absorption: I = I_0 * exp(-tau * density)
            float lightTrans = exp(-tau * sunDens * 85.0);
            float powder = 1.0 - exp(-dens * 3.5);
            vec3 sunLight = uSunCol * (1.25 + hg * 2.4) * lightTrans * (0.65 + 0.35 * powder);
            vec3 ambientLight = uAmb * mix(0.75, 1.15, (samplePos.y - 400.0) / 300.0);
            vec3 stepCol = (ambientLight + sunLight) * (1.0 - uCover * 0.38);

            float stepTrans = exp(-tau * dens * dt);
            scatteredLight += transmittance * (1.0 - stepTrans) * stepCol;
            transmittance *= stepTrans;
            if (transmittance < 0.03) break;
          }
        }

        float alpha = (1.0 - transmittance) * smoothstep(0.01, 0.16, rd.y) * 0.94;
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(scatteredLight / max(1.0 - transmittance, 1e-4), alpha);
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(9000, 48, 24), mat);
  m.frustumCulled = false; m.renderOrder = -1; m.name = 'clouds';
  return m;
}
