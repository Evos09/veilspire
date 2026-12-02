import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng, makeNoise, hash } from './noise.js';
import { WORLD, PADS } from '../data/world.js';
import { EXTENT, PONDS } from '../data/lands.js';
import { sites } from '../data/discovery.js';
import { prefabParts, asset, loadTexture } from './Assets.js';
import { rockRelief } from './Land.js';
import { riverAt } from './Rivers.js';
import { TREES, leafAtlas, stumpGeometry } from './Trees.ts';

// Trees / rocks / scatter across the whole continent. Instances are bucketed into 512 m cells
// (one InstancedMesh per type per cell) so frustum + distance culling stay cheap.
// Types with a decimated model (manifest "flora_lod", tools/blender/make_lod.py) get a second instanced set per cell:
// cells within LOD_NEAR of the camera draw the full model, the rest draw impostors (makeImpostors).
const LOD_NEAR = 130; // m from the camera to the cell's edge (types without an impostor)
// Plants with an impostor are drawn as full models only within NEAR_R m of the camera, chosen per plant (the list is
// rebuilt every REBUILD m the camera moves); every other one is its impostor. GRID: m per cell of that lookup.
const NEAR_R = 85, REBUILD = 5, GRID = 64, NEAR_CAP = 2500;
const nearCentre = { value: new THREE.Vector3(1e6, 0, 1e6) }, nearR = { value: NEAR_R }; // shared with the impostor shader
const shakeU = { value: new THREE.Vector4() }, SHAKE_T = 0.55; // the tree being chopped (world/Woodcutting.ts): x, z, unused, strength; s it shakes for
// Plants are scattered per CELL (512 m), each cell from its own seed, so the Outer Lands' cells can be made as the camera
// nears them (OUT_LOAD m from the cell's middle) and dropped again past OUT_DROP: the same plants each time.
const CELL = 512, STEP = 20, OUT_LOAD = 2150, OUT_DROP = 2500, OUT_N = (EXTENT * 2) / CELL, CORE_C0 = (EXTENT - WORLD.half) / CELL, CORE_C1 = CORE_C0 + WORLD.size / CELL;

export const X = (geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
export function paint(geo, color, jitter = 0) {
  geo = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color), n = geo.attributes.position.count, a = new Float32Array(n * 3), t = new THREE.Color();
  for (let i = 0; i < n; i++) { t.copy(c).offsetHSL(0, 0, Math.sin(i * 12.9898) * 0.5 * jitter); a.set([t.r, t.g, t.b], i * 3); }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (geo.attributes.uv) geo.deleteAttribute('uv'); // keep attribute sets identical for merging
  return geo;
}
const merge = (...g) => mergeGeometries(g);
const _m = new THREE.Matrix4(), _c = new THREE.Color();
const noise = makeNoise(42);

// lumpy foliage blob
function blob(r, detail = 1, seed = 0) {
  const g = new THREE.IcosahedronGeometry(r, detail), p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 1 + noise.n2(v.x * 0.9 + seed, v.z * 0.9 + v.y * 0.7) * 0.22;
    p.setXYZ(i, v.x * k, v.y * k * 0.85, v.z * k);
  }
  g.computeVertexNormals();
  return g;
}
// a broken, faceted piece of rock
function shard(r, seed, detail = 1) {
  const g = new THREE.IcosahedronGeometry(r, detail), p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 1 + noise.n2((v.x * 1.1) / r + seed, (v.z * 1.1 + v.y) / r) * 0.34;
    p.setXYZ(i, v.x * k, v.y * k, v.z * k);
  }
  g.computeVertexNormals(); // (not indexed: every facet keeps its own normal)
  return g;
}
const trunk = (h, r0, r1, col, bend = 0) => paint(X(new THREE.CylinderGeometry(r1, r0, h, 7, 3), 0, h / 2, 0, 0, 0, bend), col, 0.1);

export const BUILD = {
  umbrella: () => merge( // lone flat-topped tree on the plains
    trunk(7, 0.45, 0.28, '#3a2e24', 0.08),
    paint(X(new THREE.CylinderGeometry(0.12, 0.2, 4, 5), 1.2, 6.5, 0, 0, 0, -0.9), '#3a2e24'),
    paint(X(new THREE.CylinderGeometry(0.12, 0.2, 4, 5), -1.3, 6.2, 0.3, 0.2, 0, 0.9), '#3a2e24'),
    paint(X(blob(4, 1, 1), 0.4, 8.8, 0, 0, 0, 0, 1.5, 0.45, 1.3), '#4a5a2a', 0.15),
    paint(X(blob(3, 1, 2), 2.6, 8.2, 0.8, 0, 0, 0, 1.2, 0.4, 1.1), '#56642e', 0.15),
    paint(X(blob(3, 1, 3), -2.4, 8.0, -0.6, 0, 0, 0, 1.2, 0.4, 1.1), '#445424', 0.15)),
  autumn: () => merge(trunk(6, 0.5, 0.3, '#4a3424'),
    paint(X(blob(3.2, 1, 4), 0, 7.5, 0), '#d8702a', 0.2), paint(X(blob(2.5, 1, 5), 1.8, 6.3, 0.8), '#c8502a', 0.2),
    paint(X(blob(2.4, 1, 6), -1.7, 6.6, -0.7), '#e8a03a', 0.2), paint(X(blob(2, 1, 7), 0.2, 9.4, 0.4), '#e08a30', 0.2)),
  pine: () => merge(trunk(4, 0.4, 0.25, '#4a3a2a'),
    ...[0, 1, 2, 3].map(i => paint(X(new THREE.ConeGeometry(3.4 - i * 0.7, 3.8, 9), 0, 3.8 + i * 2.4), i % 2 ? '#2f5a36' : '#2a5030', 0.12))),
  snowpine: () => merge(trunk(4, 0.4, 0.25, '#3a3028'),
    ...[0, 1, 2, 3].flatMap(i => [paint(X(new THREE.ConeGeometry(3.4 - i * 0.7, 3.6, 9), 0, 3.8 + i * 2.4), '#27463a', 0.1),
      paint(X(new THREE.ConeGeometry(3.0 - i * 0.65, 1.2, 9), 0, 4.9 + i * 2.4), '#f0f4fa', 0.05)])),
  willow: () => merge(trunk(6, 0.7, 0.45, '#4a4030', 0.1), paint(X(blob(4, 1, 8), 0, 7.2, 0, 0, 0, 0, 1.2, 0.7, 1.2), '#5a7a3a', 0.15),
    paint(X(new THREE.CylinderGeometry(3.6, 4.6, 5, 12, 2, true), 0, 4.2), '#4f6f34', 0.2)),
  deadtree: () => merge(trunk(7, 0.5, 0.15, '#4a4038', 0.1),
    paint(X(new THREE.CylinderGeometry(0.08, 0.2, 3.5, 4), 1, 5.2, 0, 0, 0, -0.8), '#4a4038'),
    paint(X(new THREE.CylinderGeometry(0.08, 0.2, 3, 4), -0.9, 4.4, 0.3, 0.3, 0, 0.9), '#4a4038')),
  glowtree: () => merge(trunk(5, 0.4, 0.25, '#2a2438', 0.12),
    paint(X(blob(2.6, 1, 9), 0, 6.4, 0), '#b070e0', 0.25), paint(X(blob(1.8, 1, 10), 1.4, 5.4, 0.5), '#e080c8', 0.25)),
  palm: () => { const p = [];
    for (let i = 0; i < 7; i++) p.push(paint(X(new THREE.CylinderGeometry(0.3, 0.38, 1.5, 7), i * i * 0.045, 0.75 + i * 1.4, 0, 0, 0, -i * 0.05), '#8a6a4a', 0.15));
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; p.push(paint(X(new THREE.ConeGeometry(0.5, 5, 3), 2.2 + Math.cos(a) * 2.2, 9.3, Math.sin(a) * 2.2, Math.sin(a) * 1.2, 0, -Math.cos(a) * 1.2 - 0.1, 1, 1, 0.25), '#3a8a3a', 0.15)); }
    return merge(...p); },
  boulder: () => paint(X(blob(1.6, 1, 11), 0, 0.6, 0, 0, 0, 0, 1.3, 0.8, 1), '#8a857c', 0.15),
  // an outcrop standing out of a mountain side: blocks leaning together (pale: each one is tinted with its region's cliff colour)
  crag: () => merge(paint(X(shard(1.25, 21), 0, 0.75, 0, 0.12, 0, -0.1, 1, 1.45, 0.9), '#e2e0dc', 0.14),
    paint(X(shard(0.85, 22, 0), 1.0, 0.35, 0.35, 0, 0.6, 0.3, 1.1, 1.2, 0.9), '#d6d4d0', 0.14),
    paint(X(shard(0.6, 23, 0), -0.9, 0.2, -0.5, 0.2, 1.9, -0.25, 1.2, 0.9, 1), '#dcdad6', 0.14)),
  // the rubble under a rock face: a handful of stones
  rubble: () => merge(...[0, 1, 2, 3, 4, 5].map(i => paint(X(shard(0.3 + ((i * 37) % 5) * 0.08, 30 + i, 0), Math.cos(i * 2.4) * (0.4 + i * 0.3), 0.1, Math.sin(i * 2.4) * (0.4 + i * 0.3), i * 0.7, i * 1.3, 0, 1.2, 0.75, 1), '#dedcd8', 0.16))),
  reeds: () => merge(...[0, 1, 2, 3, 4, 5].map(i => paint(X(new THREE.CylinderGeometry(0.04, 0.07, 2.4 + (i % 3), 3), Math.cos(i * 1.3) * 0.5, 1.4, Math.sin(i * 1.3) * 0.5, Math.cos(i) * 0.12, 0, Math.sin(i) * 0.12), i === 2 ? '#6a4a2a' : '#7a8a4a'))),
  crystal: () => merge(...[0, 1, 2, 3].map(i => paint(X(new THREE.OctahedronGeometry(1, 0), Math.cos(i * 2) * 1.3 * (i > 0), 3 - i * 0.4, Math.sin(i * 2) * 1.3 * (i > 0), Math.cos(i) * 0.45 * (i > 0), 0, Math.sin(i) * 0.45 * (i > 0), 0.9, i ? 3.2 : 5.5, 0.9), '#bfe8ff'))),
  obsidian: () => merge(...[0, 1, 2].map(i => paint(X(new THREE.OctahedronGeometry(1, 0), i * 1.1 - 1.1, 1.8, (i % 2) * 0.6, i * 0.3 - 0.3, 0, 0.2 - i * 0.2, 1, 3.4, 1), '#1a1418'))),
  cactus: () => merge(paint(X(new THREE.CylinderGeometry(0.6, 0.7, 6, 10), 0, 3), '#4a7a3a'),
    paint(X(new THREE.CylinderGeometry(0.4, 0.4, 2, 8), 1.1, 3, 0, 0, 0, Math.PI / 2), '#4a7a3a'), paint(X(new THREE.CylinderGeometry(0.4, 0.4, 2.4, 8), 1.9, 4.1), '#4a7a3a'),
    paint(X(new THREE.CylinderGeometry(0.35, 0.35, 1.6, 8), -0.9, 2.3, 0, 0, 0, Math.PI / 2), '#4a7a3a'), paint(X(new THREE.CylinderGeometry(0.35, 0.35, 2, 8), -1.6, 3.1), '#4a7a3a')),
  coral: () => merge(...[0, 1, 2, 3, 4].map(i => paint(X(new THREE.CylinderGeometry(0.2, 0.35, 2 + i * 0.4, 5), Math.cos(i * 1.9) * 0.6, 1.1, Math.sin(i * 1.9) * 0.6, Math.cos(i * 2) * 0.5, 0, Math.sin(i * 2) * 0.5), '#ff8a7a'))),
  // the beaches' wrack: a sea-bleached log with a broken branch, and a scatter of shells and pale pebbles
  driftwood: () => merge(paint(X(new THREE.CylinderGeometry(0.22, 0.3, 4.2, 7), 0, 0.22, 0, 0, 0, Math.PI / 2), '#b8ac98', 0.12),
    paint(X(new THREE.CylinderGeometry(0.06, 0.12, 1.4, 5), 0.9, 0.5, 0.35, 0.9, 0, 0.5), '#a89c88', 0.1), paint(X(new THREE.SphereGeometry(0.34, 6, 4), -2.1, 0.24, 0, 0, 0, 0, 1, 0.7, 1.2), '#9a8a74', 0.1)),
  shells: () => merge(...[0, 1, 2, 3, 4, 5, 6].map(i => paint(X(new THREE.SphereGeometry(0.07 + (i % 3) * 0.03, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2), Math.cos(i * 2.3) * (0.2 + i * 0.12), 0.02, Math.sin(i * 2.3) * (0.2 + i * 0.12), 0, i, 0, 1.3, 0.5, 1),
    ['#f2e4d8', '#e8c8b8', '#f8f0e4', '#d8c0a8'][i % 4], 0.05))),
  // lily pads on a still pond (a notch cut in each), now and then a flower
  lily: () => merge(...[0, 1, 2].map(i => paint(X(new THREE.CircleGeometry(0.32 + i * 0.08, 9, 0.35, Math.PI * 1.8), Math.cos(i * 2.1) * 0.5, 0.01 * i, Math.sin(i * 2.1) * 0.5, -Math.PI / 2, i * 1.7), i % 2 ? '#4a7a34' : '#3e6c2e', 0.08)),
    paint(X(new THREE.ConeGeometry(0.1, 0.12, 6), 0.5, 0.06, 0), '#f4c8d8')),
  gear: () => { const p = [paint(X(new THREE.TorusGeometry(5, 1.2, 6, 24), 0, 3, 0, 0.35), '#8a6a3a')];
    for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2; p.push(paint(X(new THREE.BoxGeometry(1.8, 1.8, 1.8), Math.cos(a) * 6.2, 3 + Math.sin(a) * 6.2 * Math.cos(0.35), Math.sin(a) * 6.2 * Math.sin(0.35), 0.35, 0, a), '#7a5a2a')); }
    return merge(...p); },
  pillar: () => merge(paint(X(new THREE.BoxGeometry(3, 1, 3), 0, 0.5), '#a8a090'), paint(X(new THREE.CylinderGeometry(1, 1.1, 8, 12), 0, 5), '#b8b0a0', 0.05),
    paint(X(new THREE.CylinderGeometry(1, 1, 2.2, 12), 0.6, 0.9, 2.6, Math.PI / 2, 0, 0.3), '#b0a898')),
  // Trail & road pebbles / gravel cluster (varied flat and rounded stones)
  pebble: () => merge(...[0, 1, 2, 3, 4].map(i => {
    const a = i * 1.45, d = 0.14 + (i % 3) * 0.14, rad = 0.07 + ((i * 29) % 5) * 0.028;
    return paint(X(shard(rad, 50 + i, 0), Math.cos(a) * d, rad * 0.35, Math.sin(a) * d, i * 0.6, i * 1.1, 0, 1.35, 0.55, 1.1), i % 2 ? '#8f887c' : '#746c60', 0.18);
  })),
  // Larger weathered roadside edge stones
  edgestone: () => merge(
    paint(X(shard(0.32, 61, 1), 0, 0.18, 0, 0.15, 0.5, -0.1, 1.4, 0.68, 1.15), '#857f74', 0.16),
    paint(X(shard(0.18, 62, 0), 0.34, 0.1, 0.16, 0.2, 1.4, 0.1, 1.2, 0.6, 1.0), '#736d62', 0.16)),
  // Fallen autumn / forest leaves resting flat on trails and woodland floors
  leafpile: () => merge(...[0, 1, 2, 3, 4, 5].map(i => {
    const a = i * 1.15, d = 0.15 + (i % 3) * 0.18;
    const cols = ['#b85c28', '#c88432', '#8f4422', '#a87030', '#7c5c2e', '#c46a2c'];
    return paint(X(new THREE.CircleGeometry(0.11 + (i % 2) * 0.05, 5), Math.cos(a) * d, 0.025 + i * 0.003, Math.sin(a) * d, -Math.PI / 2 + (i % 2 ? 0.08 : -0.06), a, 0, 1.3, 0.85, 1), cols[i], 0.12);
  })),
  // Lush woodland shrub / forest bush (multi-clump understory)
  bush: () => merge(
    paint(X(blob(0.75, 1, 71), 0, 0.55, 0, 0, 0, 0, 1.25, 0.82, 1.18), '#3b642c', 0.18),
    paint(X(blob(0.55, 1, 72), 0.52, 0.44, 0.28, 0, 0.8, 0, 1.1, 0.78, 1.05), '#487434', 0.18),
    paint(X(blob(0.50, 1, 73), -0.46, 0.40, -0.24, 0, 1.9, 0, 1.05, 0.76, 1.1), '#2f5424', 0.18)),
  // Mossy fallen timber log with broken branch stub
  fallenlog: () => merge(
    paint(X(new THREE.CylinderGeometry(0.24, 0.30, 3.6, 8, 2), 0, 0.22, 0, 0, 0, Math.PI / 2), '#4e3a2a', 0.16),
    paint(X(new THREE.CylinderGeometry(0.08, 0.14, 1.1, 6), 0.6, 0.42, 0.32, 0.65, 0.4, 0.4), '#463426', 0.14),
    paint(X(blob(0.26, 0, 81), -0.5, 0.42, 0.04, 0, 0, 0, 1.8, 0.45, 0.9), '#42682c', 0.14)),
  // Wildflower & fern meadow cluster
  wildflower: () => merge(
    ...[0, 1, 2].map(i => paint(X(new THREE.ConeGeometry(0.18, 0.36, 4), Math.cos(i * 2.1) * 0.18, 0.16, Math.sin(i * 2.1) * 0.18, 0.25, i * 2.1, 0), '#487834', 0.14)),
    ...[0, 1, 2, 3].map(i => paint(X(new THREE.OctahedronGeometry(0.065, 0), Math.cos(i * 1.6) * 0.22, 0.32 + (i % 2) * 0.08, Math.sin(i * 1.6) * 0.22), i % 2 ? '#f4e070' : '#f2ede4', 0.08))),
};

const SWAY = { umbrella: 0.03, autumn: 0.05, pine: 0.03, snowpine: 0.03, willow: 0.05, glowtree: 0.05, palm: 0.06, reeds: 0.2, deadtree: 0.015, bush: 0.08, wildflower: 0.14 };
// Wind in the Blender models and their far impostors (graphics detail 1+; detail 0 compiles it out): each plant leans
// with the grass's wind (Grass.js uWind) and sways from the root, more toward the top, in slow gusts that roll across
// the forest; the crown flutters. The shadow map keeps the still tree (a few centimetres at the top).
const wind = { on: 0, mats: new Set() };
const WIND_GLSL = `
  #if defined(USE_INSTANCING) && FLORA_WIND > 0
  { vec3 wp = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]); float ph = wp.x * 0.05 + wp.z * 0.03;
    vec2 wd = normalize((vec4(0.87, 0.0, 0.49, 0.0) * instanceMatrix).xz + 1e-5); // the wind's way in the plant's own frame
    float gust = 0.55 + 0.45 * sin(uTime * 0.31 + wp.x * 0.009 + wp.z * 0.006), y2 = transformed.y * transformed.y;
    float k = uSway * y2 * 0.07 * gust;
    transformed.xz += wd * k * (0.45 + 0.55 * sin(uTime * 1.3 + ph)) + vec2(-wd.y, wd.x) * k * 0.3 * cos(uTime * 1.1 + ph);
    transformed += sin(uTime * 5.3 + dot(position, vec3(2.7, 1.9, 2.3)) + ph * 7.0) * uSway * 0.006 * y2 * gust; }
  #endif
  #ifdef USE_INSTANCING
  if (uShake.w > 0.0 && abs(instanceMatrix[3][0] - uShake.x) + abs(instanceMatrix[3][2] - uShake.y) < 0.4) { // the one tree an axe has just bitten
    float sk = uShake.w * transformed.y * transformed.y * 0.0035;
    transformed.x += sin(uTime * 37.0) * sk; transformed.z += cos(uTime * 29.0) * sk * 0.7;
    transformed += sin(uTime * 41.0 + dot(position, vec3(3.1, 2.3, 2.7))) * uShake.w * 0.012 * transformed.y;
  }
  #endif`;
/**
 * Wind for a plant material (a Blender model's, or an impostor's): `sway` is the type's SWAY.
 * @param {THREE.Material} mat
 * @param {number} sway
 * @param {{ value: number }} timeU
 * @param {(sh: any) => void} [also] the material's own onBeforeCompile, run first
 * @param {string} [tag] what `also` makes of it, for the program's cache key
 */
function addWind(mat, sway, timeU, also, tag = also ? '-imp' : '') {
  wind.mats.add(mat);
  mat.customProgramCacheKey = () => `flora-wind${wind.on}${tag}`;
  mat.onBeforeCompile = sh => {
    also?.(sh);
    Object.assign(sh.uniforms, { uTime: timeU, uSway: { value: sway }, uShake: shakeU });
    sh.defines = { ...sh.defines, FLORA_WIND: wind.on };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uSway; uniform vec4 uShake;').replace('#include <begin_vertex>', `#include <begin_vertex>${WIND_GLSL}`);
  };
}
/** Graphics detail for the trees: 0 still (Low), 1 and up the wind. */
export function setFloraWind(d) { const on = d > 0 ? 1 : 0; if (on === wind.on) return; wind.on = on; for (const m of wind.mats) m.needsUpdate = true; }

// The leaf cards of world/Trees.ts: each turns to face the eye (offset aOff, m, along the view's right and up, after the
// wind has moved its centre), in the shadow pass the sun's, so a crown is full from any side. The offset is made in the
// world and taken back into the plant's frame, so the shadow is looked up where the leaf is drawn. (The plant groups
// stand unturned in the world: only the instance's own turn and scale are undone.)
const LEAF_VERT = `
  { vec3 wo = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * aOff.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * aOff.y;
    #ifdef USE_INSTANCING
      mat3 im = mat3(instanceMatrix); wo = transpose(im) * wo / length(im[0]);
    #endif
    transformed += wo; }`;
/**
 * The leaves' material on top of the standard one: cards near the eye fade out (the camera in a crown sees through
 * it, not a wall of leaves), a card's cut-out keeps its fill far off (alpha scaled up by mip level: thin leaves vanished
 * into the lower mip levels), the cores are never cut, the sun shines through the leaves seen against it, and a glowing
 * tree's own colour is its glow.
 */
function leafShader(sh) {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aOff; varying float vFade;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>${LEAF_VERT}`)
    .replace('#include <project_vertex>', '#include <project_vertex>\nvFade = smoothstep(0.9, 2.4, -mvPosition.z);');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFade;')
    .replace('#include <map_fragment>', `#include <map_fragment>
      { vec2 tc = vMapUv * 512.0, dx = dFdx(tc), dy = dFdy(tc);
        diffuseColor.a *= 1.0 + max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy)))) * 0.3;
        if (vMapUv.x > 0.5 && vMapUv.y > 0.5) diffuseColor.a = 1.0;
        diffuseColor.a *= vFade; }`)
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= diffuseColor.rgb;')
    .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
      { float bk = max(0.0, dot(-normalize(vViewPosition), directionalLights[0].direction));
        reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * (pow(bk, 4.0) * 0.45 + 0.07); }
      #endif`);
}
let leafDepth = null; // (one for every leafy tree: the shadow pass copies each material's map and cut-out onto it)
function leafDepthMaterial() {
  if (leafDepth) return leafDepth;
  leafDepth = new THREE.MeshDepthMaterial();
  leafDepth.customProgramCacheKey = () => 'flora-leaf-depth';
  leafDepth.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aOff;').replace('#include <begin_vertex>', `#include <begin_vertex>${LEAF_VERT}`); };
  return leafDepth;
}
let _barkPbr = null;
function barkPbr() {
  if (_barkPbr) return _barkPbr;
  const mapUrl = asset('textures', 'bark'), nUrl = asset('textures', 'bark_n'), rUrl = asset('textures', 'bark_r');
  _barkPbr = {
    map: mapUrl ? loadTexture(mapUrl, { srgb: true }) : null,
    normalMap: nUrl ? loadTexture(nUrl, { srgb: false }) : null,
    roughnessMap: rUrl ? loadTexture(rUrl, { srgb: false }) : null,
  };
  return _barkPbr;
}
/** The two parts of a leafy tree of world/Trees.ts (bark, leaves) with their materials; `depth` is the leaves' shadow. */
function treeParts(type, timeU) {
  const t = TREES[type](), sway = SWAY[type] || 0, glow = GLOW[type] || 0, bp = barkPbr();
  const bark = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.92,
    ...(bp.map ? { map: bp.map } : {}),
    ...(bp.normalMap ? { normalMap: bp.normalMap, normalScale: new THREE.Vector2(1.0, 1.0) } : {}),
    ...(bp.roughnessMap ? { roughnessMap: bp.roughnessMap } : {}),
  });
  bark.name = `${type}_bark`;
  const leaves = new THREE.MeshStandardMaterial({ vertexColors: true, map: leafAtlas(), alphaTest: 0.5, roughness: 0.8, emissive: glow ? '#ffffff' : '#000000', emissiveIntensity: glow });
  leaves.name = `${type}_leaves`; leaves.shadowSide = THREE.DoubleSide; // (the cards face the sun in its pass: the default back faces would be none)
  addWind(bark, sway, timeU); addWind(leaves, sway, timeU, leafShader, '-leaf');
  return [{ geometry: t.bark, material: bark }, { geometry: t.leaves, material: leaves, depth: leafDepthMaterial() }];
}
/** Key of the tree standing at (x, z): its place to half a metre (world/Woodcutting.ts keys its trees the same way). */
export const treeKey = (x, z) => `${Math.round(x * 2)},${Math.round(z * 2)}`;
const GLOW = { crystal: 0.5, glowtree: 0.6, coral: 0.2 };
/** Small things drawn only near (no impostor, within 700 m): the beaches' wrack and the ponds' lilies, as the reeds. */
const SMALL = new Set(['reeds', 'boulder', 'rubble', 'driftwood', 'shells', 'lily', 'pebble', 'edgestone', 'leafpile', 'bush', 'fallenlog', 'wildflower']);
const SIZE = {
  boulder: [0.6, 3.2], reeds: [0.8, 1.3], crystal: [0.6, 2.2], gear: [0.6, 1.4], umbrella: [0.9, 1.4],
  crag: [1.3, 4.4], rubble: [0.7, 1.9], driftwood: [0.6, 1.4], shells: [0.8, 1.5], lily: [0.7, 1.4],
  pebble: [0.7, 1.6], edgestone: [0.65, 1.5], leafpile: [0.8, 1.8], bush: [0.75, 1.55], fallenlog: [0.75, 1.35], wildflower: [0.35, 0.65],
};
const WATERSIDE = new Set(['reeds', 'coral']);
// Solid flora (collision, world/Places.js makeColliders): [radius, height] per unit scale, in the procedural model's
// proportions (the AI models are fitted to the same height). The third entry: it blocks but can't be climbed (trees,
// and the crystal spires and coral fans: glassy needles with nothing to hold); rocks and ruined pillars can.
const SOLID = {
  umbrella: [0.44, 4.6, true], autumn: [0.42, 5.6, true], pine: [0.4, 9, true], snowpine: [0.4, 9, true], willow: [0.6, 4.8, true], // (world/Trees.ts trunkR)
  deadtree: [0.5, 7, true], glowtree: [0.36, 4.6, true], palm: [0.4, 9, true], cactus: [0.7, 6, true],
  boulder: [1.45, 1.75], crystal: [1.1, 8, true], obsidian: [1.5, 5], coral: [0.6, 2.4, true], pillar: [1.15, 9], crag: [1.15, 2.3],
  gear: [0, 10], // (a ring standing on edge: no circle stands for it, only its drawn solid, made near the player: main.ts)
};
/** Rocks and ruins that are solid as they are drawn near the player (main.ts: colliders.lazy), their circles only far off. */
export const DRAWN_SOLID = new Set(['boulder', 'obsidian', 'pillar', 'crag', 'gear']);
// Rock that goes with the terrain, not with a region: crags on the steeper slopes, rubble at the foot of the faces
// and on their ledges. Cheap meshes drawn as they are at any distance (no impostor: they make the skyline).
const ROCKS = new Set(['crag', 'rubble']), AROUND = [[14, 0], [-14, 0], [0, 14], [0, -14]];
const FOREST = new Set(['autumn', 'pine', 'snowpine', 'willow', 'palm', 'glowtree']);
/** The trees (world/Woodcutting.ts fells them): each has a falling copy, a stump when felled, and its far impostor found by its key. */
export const TREE_TYPES = new Set(['umbrella', 'autumn', 'pine', 'snowpine', 'willow', 'deadtree', 'glowtree', 'palm']);
const STUMPS = 96, CUT_Y = 0.65, ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0); // stumps drawn at most; m: where the axe cuts (world/Trees.ts stumpGeometry's height)
/** The same geometry without the triangles wholly below y (a felled trunk: the roots stay in the stump). Shares the buffers. */
function cutBelow(geo, y) {
  const p = geo.getAttribute('position'), idx = geo.index, keep = [], n = idx ? idx.count : p.count;
  for (let i = 0; i < n; i += 3) {
    const a = idx ? idx.getX(i) : i, b = idx ? idx.getX(i + 1) : i + 1, c = idx ? idx.getX(i + 2) : i + 2;
    if (p.getY(a) >= y || p.getY(b) >= y || p.getY(c) >= y) keep.push(a, b, c);
  }
  const g = new THREE.BufferGeometry();
  for (const [k, v] of Object.entries(geo.attributes)) g.setAttribute(k, v);
  g.setIndex(keep); g.boundingBox = geo.boundingBox; g.boundingSphere = geo.boundingSphere;
  return g;
}

export function material(type, timeU) {
  const glow = GLOW[type] || 0, sway = SWAY[type] || 0;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: type === 'crystal' ? 0.15 : 0.85, metalness: type === 'gear' ? 0.55 : 0,
    emissive: glow ? '#ffffff' : '#000000', emissiveIntensity: glow });
  m.onBeforeCompile = sh => {
    if (sway) {
      sh.uniforms.uTime = timeU;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          { vec3 ip = instanceMatrix[3].xyz; float ph = ip.x * 0.05 + ip.z * 0.03;
            float k = ${sway.toFixed(3)} * transformed.y * transformed.y * 0.1;
            transformed.x += sin(uTime * 1.3 + ph) * k; transformed.z += cos(uTime * 1.1 + ph) * k * 0.6; }`);
    }
    if (glow) sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= diffuseColor.rgb;');
    if (ROCKS.has(type)) { // the terrain's own rock (Land.js: its relief laid on from three sides, snow on the tops above the snow line)
      sh.uniforms.tRock = { value: rockRelief() };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vSnow; varying vec3 vRockP, vRockN;')
        .replace('#include <project_vertex>', `#include <project_vertex>
          { mat4 wm = modelMatrix;
            #ifdef USE_INSTANCING
              wm = modelMatrix * instanceMatrix;
            #endif
            vRockP = (wm * vec4(transformed, 1.0)).xyz; vRockN = normalize(mat3(wm) * objectNormal);
            vSnow = smoothstep(0.3, 0.7, vRockN.y) * smoothstep(330.0, 420.0, vRockP.y); }`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSnow; varying vec3 vRockP, vRockN; uniform sampler2D tRock; vec3 rockDn;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          { vec3 w = pow(abs(vRockN), vec3(4.0)); w /= (w.x + w.y + w.z);
            vec3 p = vRockP / 9.0, f = vRockP / 2.3 + 0.37;
            vec4 ax = texture2D(tRock, p.zy), ay = texture2D(tRock, p.xz), az = texture2D(tRock, p.xy), bx = texture2D(tRock, f.zy), by = texture2D(tRock, f.xz), bz = texture2D(tRock, f.xy);
            vec4 a = ax * w.x + ay * w.y + az * w.z, b = bx * w.x + by * w.y + bz * w.z;
            diffuseColor.rgb = mix(diffuseColor.rgb * (a.b * 0.55 + b.b * 0.45) * 2.0, vec3(0.83, 0.87, 0.93), vSnow);
            vec2 ex = (ax.rg + bx.rg * 0.7) * 2.0 - 1.7, ey = (ay.rg + by.rg * 0.7) * 2.0 - 1.7, ez = (az.rg + bz.rg * 0.7) * 2.0 - 1.7;
            rockDn = (vec3(0.0, ex.y, ex.x) * w.x + vec3(ey.x, 0.0, ey.y) * w.y + vec3(ez.x, ez.y, 0.0) * w.z) * (1.0 - vSnow); }`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + mat3(viewMatrix) * rockDn * 0.8);');
    }
  };
  return m;
}

/**
 * The plants and rocks of one CELL square from (x0, z0), from that cell's own seed: each region's flora (data/world.js
 * REGIONS flora) at its density, forests in clumps, nothing on a pad, a road or near a camp; then crags and rubble where a
 * rock face stands within reach. emit(type, matrix, colour, solid | null) for each; solid: [x, z, radius, top, noClimb,
 * type, matrix] (main.ts makes its collider).
 * @param {{ land: any, keepOut: number[][] }} ctx
 */
function scatter(ctx, x0, z0, emit) {
  const land = ctx.land, r = rng(Math.floor(hash(Math.round(x0 / CELL), Math.round(z0 / CELL), 7) * 2147483647) + WORLD.seed);
  const cellArea = (STEP * STEP) / 10000, keepOut = ctx.keepOut;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), tilt = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
  const blocked = (x, z) => PADS.some(pd => Math.hypot(x - pd.p[0], z - pd.p[1]) < pd.r + 8) || keepOut.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr) || ctx.blocked?.(x, z);
  // Strict water exclusion so trees NEVER spawn inside rivers, plunge pools, or ponds!
  const inWater = (x, z, pad = 2.6) => {
    const rv = riverAt(x, z);
    if (rv && rv.d < rv.hw + pad) return true;
    for (let i = 0; i < PONDS.length; i++) {
      const po = PONDS[i];
      if (Math.hypot(x - po[0], z - po[1]) < po[2] + pad) return true;
    }
    return false;
  };
  // Intentional landscape design: distinct dense forests (with sunlit glades), sweeping open plains, and smooth transitions
  const sm = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const forestDensity = (x, z) => {
    const wx = x + noise.fbm(x * 0.0014 + 11, z * 0.0014 - 7, 2) * 145;
    const wz = z + noise.fbm(x * 0.0014 - 19, z * 0.0014 + 23, 2) * 145;
    const macro = noise.fbm(wx * 0.0021, wz * 0.0021, 3) * 0.5 + 0.5; // 0..1 broad 400-600 m forest vs plain regions
    const glade = noise.fbm(x * 0.011 + 41, z * 0.011 - 31, 2); // sunlit clearings inside dense woods
    const edge = sm(0.42, 0.58, macro); // smooth feathered transition belt between open plains & dense forests
    if (edge < 0.02) return 0.04; // spacious open plains (only rare isolated landmark trees)
    const dense = 0.04 + edge * 2.45;
    return glade > 0.34 ? dense * 0.14 : dense;
  };
  // nothing grows on a road or trail, and nothing stands close enough to lean over it (r: the plant's own reach, m)
  const onPath = (x, z, r) => land.pathAt(x, z) > 0.02 || (r > 0 && (land.pathAt(x + r, z) > 0.3 || land.pathAt(x - r, z) > 0.3 || land.pathAt(x, z + r) > 0.3 || land.pathAt(x, z - r) > 0.3));
  for (let z = z0; z < z0 + CELL; z += STEP) for (let x = x0; x < x0 + CELL; x += STEP) {
    const reg = land.regionAt(x + STEP / 2, z + STEP / 2); if (!reg) continue;
    const clump = forestDensity(x + STEP / 2, z + STEP / 2);
    for (const [type, perHa] of reg.flora) {
      let expect = perHa * cellArea * (FOREST.has(type) ? clump : 1);
      while (expect > 0) {
        if (r() > expect) break; expect -= 1;
        const px = x + r() * STEP, pz = z + r() * STEP, h = land.heightAt(px, pz);
        if (WATERSIDE.has(type) ? (h < -2.5 || h > 2) : h < 1.5) continue;
        if (!WATERSIDE.has(type) && inWater(px, pz, SOLID[type] ? 2.8 : 1.6)) continue;
        if (land.slopeAt(px, pz) > (type === 'boulder' || type === 'crystal' ? 0.5 : 0.22) || blocked(px, pz) || onPath(px, pz, SOLID[type] ? 3 : 0)) continue;
        const [s0, s1] = SIZE[type] || [0.8, 1.3], sc = s0 + r() * (s1 - s0);
        p.set(px, h - 0.3, pz); q.setFromAxisAngle(up, r() * Math.PI * 2);
        if (type === 'gear' || type === 'pillar' || type === 'boulder') q.multiply(tilt.setFromEuler(new THREE.Euler((r() - 0.5) * 0.7, 0, (r() - 0.5) * 0.7)));
        s.set(sc, sc * (0.85 + r() * 0.3), sc);
        const mm = m4.compose(p, q, s).clone(), sol = SOLID[type];
        emit(type, mm, c.setHSL(0, 0, 0.85 + r() * 0.3).clone(), sol ? [px, pz, sol[0] * sc, h - 0.3 + sol[1] * s.y, !!sol[2], type, mm] : null);
        // Woodland understory around forest trees: shrubs, fallen logs, and leaf litter (never in water!)
        if (FOREST.has(type) && r() < (clump > 1.2 ? 0.52 : 0.32)) {
          const ba = r() * Math.PI * 2, bd = 1.8 + r() * 3.8, bx = px + Math.cos(ba) * bd, bz = pz + Math.sin(ba) * bd, bh = land.heightAt(bx, bz);
          if (bh > 1.5 && land.pathAt(bx, bz) < 0.05 && !blocked(bx, bz) && !inWater(bx, bz, 1.8)) {
            const uType = r() < 0.62 ? 'bush' : r() < 0.84 ? 'leafpile' : 'fallenlog';
            const [u0, u1] = SIZE[uType], usc = u0 + r() * (u1 - u0);
            p.set(bx, bh - (uType === 'leafpile' ? -0.01 : 0.08), bz);
            q.setFromAxisAngle(up, r() * Math.PI * 2);
            emit(uType, m4.compose(p, q, s.set(usc, usc, usc)).clone(), c.setHSL(0, 0, 0.86 + r() * 0.24).clone(), null);
          }
        }
      }
    }
  }
  // Road, trail, riverbank & open-plain detail: pebbles, edge stones, riverbank reeds/boulders, fallen leaves & wildflowers
  for (let z = z0; z < z0 + CELL; z += STEP) for (let x = x0; x < x0 + CELL; x += STEP) {
    const cx = x + STEP / 2, cz = z + STEP / 2, ch = land.heightAt(cx, cz);
    if (ch < 1.0 || blocked(cx, cz)) continue;
    const reg = land.regionAt(cx, cz);
    const rvCell = riverAt(cx, cz);
    // Ecological riverbank dressing: gravel pebbles, smooth river stones, reeds & occasional bank boulders
    if (rvCell && rvCell.d <= rvCell.hw + 12) {
      for (let k = 0; k < 4; k++) {
        const px = x + r() * STEP, pz = z + r() * STEP, rv = riverAt(px, pz);
        if (!rv || rv.d < rv.hw + 0.35 || rv.d > rv.hw + 5.2 || land.pathAt(px, pz) > 0.15) continue;
        const ph = land.heightAt(px, pz);
        if (ph < 0.5) continue;
        const roll = r();
        const bType = roll < 0.44 ? 'pebble' : roll < 0.72 ? 'edgestone' : roll < 0.90 ? 'reeds' : 'bush';
        const [s0, s1] = SIZE[bType], sc = s0 + r() * (s1 - s0);
        p.set(px, ph - (bType === 'reeds' ? 0.15 : 0.03), pz); q.setFromAxisAngle(up, r() * Math.PI * 2);
        emit(bType, m4.compose(p, q, s.set(sc, sc, sc)).clone(), c.setHSL(0, 0, 0.84 + r() * 0.28).clone(), null);
      }
    }
    // Sample 4 sub-spots per 20 m cell along roads/trails for organic pebbles, edge stones, and fallen leaves
    for (let k = 0; k < 4; k++) {
      const px = x + r() * STEP, pz = z + r() * STEP, pv = land.pathAt(px, pz);
      if (pv > 0.05 && !inWater(px, pz, 0.5)) {
        const ph = land.heightAt(px, pz);
        if (ph < 1.0) continue;
        if (pv > 0.16 && r() < 0.72) {
          const [s0, s1] = SIZE.pebble, sc = s0 + r() * (s1 - s0);
          p.set(px, ph - 0.01, pz); q.setFromAxisAngle(up, r() * Math.PI * 2);
          emit('pebble', m4.compose(p, q, s.set(sc, sc * (0.7 + r() * 0.5), sc)).clone(), c.setHSL(0, 0, 0.82 + r() * 0.34).clone(), null);
        } else if (pv <= 0.34 && r() < 0.55) {
          const [s0, s1] = SIZE.edgestone, sc = s0 + r() * (s1 - s0);
          p.set(px, ph - 0.05, pz); q.setFromAxisAngle(up, r() * Math.PI * 2);
          emit('edgestone', m4.compose(p, q, s.set(sc, sc * (0.7 + r() * 0.5), sc)).clone(), c.setHSL(0, 0, 0.84 + r() * 0.28).clone(), null);
        }
        if (r() < 0.38 && reg && reg.id !== 'dunes' && reg.id !== 'frost') {
          const [s0, s1] = SIZE.leafpile, sc = s0 + r() * (s1 - s0);
          p.set(px, ph + 0.01, pz); q.setFromAxisAngle(up, r() * Math.PI * 2);
          emit('leafpile', m4.compose(p, q, s.set(sc, sc, sc)).clone(), c.setHSL(0, 0, 0.88 + r() * 0.24).clone(), null);
        }
      } else if (k === 0 && reg && (reg.id === 'plains' || reg.id === 'emerald' || reg.id === 'amberwood') && land.slopeAt(px, pz) < 0.22 && !inWater(px, pz, 1.5) && r() < 0.44) {
        const ph = land.heightAt(px, pz);
        if (ph > 1.5 && ph < 260) {
          const [s0, s1] = SIZE.wildflower, sc = s0 + r() * (s1 - s0);
          p.set(px, ph - 0.02, pz); q.setFromAxisAngle(up, r() * Math.PI * 2);
          emit('wildflower', m4.compose(p, q, s.set(sc, sc, sc)).clone(), c.setHSL(0, 0, 0.9 + r() * 0.2).clone(), null);
        }
      }
    }
  }
  // crags and rubble: where a rock face stands within reach (land.slopeAt is 1 - normal.y: from 0.4 a face is too steep to walk)
  for (let z = z0; z < z0 + CELL; z += STEP) for (let x = x0; x < x0 + CELL; x += STEP) {
    const cx = x + STEP / 2, cz = z + STEP / 2; if (land.heightAt(cx, cz) < 3) continue;
    const here = land.slopeAt(cx, cz); let wall = here;
    for (const [dx, dz] of AROUND) wall = Math.max(wall, land.slopeAt(cx + dx, cz + dz));
    if (wall < 0.3) continue;
    for (const type of ROCKS) {
      const crag = type === 'crag'; let expect = crag ? (here > 0.12 && here < 0.4 ? 0.4 : 0.14) : wall > 0.4 ? 1.3 : 0.5;
      while (expect > 0) {
        if (r() > expect) break; expect -= 1;
        const px = x + r() * STEP, pz = z + r() * STEP, h = land.heightAt(px, pz), sl = land.slopeAt(px, pz), [s0, s1] = SIZE[type], sc = s0 + r() * r() * (s1 - s0);
        // a crag stands out of a slope a man can still walk up (on a wall, 0.36 and steeper, it hangs like a wart); rubble comes to rest on gentler ground
        if (h < 2 || (crag ? sl < 0.08 || sl > 0.36 : sl > 0.3) || blocked(px, pz) || onPath(px, pz, crag ? sc * 1.5 + 2.5 : 2.5)) continue;
        p.set(px, h - (crag ? 0.45 : 0.1) * sc, pz); // (sunk in: its foot stays buried on the downhill side)
        q.setFromAxisAngle(up, r() * Math.PI * 2).multiply(tilt.setFromEuler(new THREE.Euler((r() - 0.5) * 0.6, 0, (r() - 0.5) * 0.6)));
        s.set(sc * (0.8 + r() * 0.5), sc * (0.7 + r() * 0.8), sc * (0.8 + r() * 0.5));
        const mm = m4.compose(p, q, s).clone(), sol = SOLID[type], G = land.gridAt(px, pz), rk = G.rockAt(px, pz);
        // (a crag is the face's own rock; broken stone is paler than the face it fell from)
        const col = c.setRGB(G.rock[rk] / 255, G.rock[rk + 1] / 255, G.rock[rk + 2] / 255, THREE.SRGBColorSpace).multiplyScalar((crag ? 0.95 : 1.5) * (0.9 + r() * 0.3)).clone();
        emit(type, mm, col, sol ? [px, pz, sol[0] * Math.min(s.x, s.z), p.y + sol[1] * s.y, !!sol[2], type, mm] : null);
      }
    }
  }
  // the beaches: driftwood and shells on the sand, where the sea is near (not a pond's shore or the desert)
  const lay = (type, px, pz, y, tiltK = 0.1) => {
    const [s0, s1] = SIZE[type], sc = s0 + r() * (s1 - s0);
    p.set(px, y, pz); q.setFromAxisAngle(up, r() * Math.PI * 2).multiply(tilt.setFromEuler(new THREE.Euler((r() - 0.5) * tiltK, 0, (r() - 0.5) * tiltK)));
    emit(type, m4.compose(p, q, s.set(sc, sc, sc)).clone(), c.setHSL(0, 0, 0.9 + r() * 0.2).clone(), null);
  };
  for (let z = z0; z < z0 + CELL; z += STEP) for (let x = x0; x < x0 + CELL; x += STEP) {
    const cx = x + STEP / 2, cz = z + STEP / 2, h = land.heightAt(cx, cz); if (h < 0.3 || h > 3) continue;
    const G = land.gridAt(cx, cz); if (G.bil(G.ground, cx, cz, 4, 0) < 175 || G.bil(G.ground, cx, cz, 4, 1) < 158) continue; // (sand)
    if (!AROUND.some(([dx, dz]) => land.heightAt(cx + dx * 2.5, cz + dz * 2.5) < -0.5)) continue; // (the sea within 35 m)
    for (const [type, rate] of [['driftwood', 0.14], ['shells', 0.35]]) if (r() < rate) {
      const px = x + r() * STEP, pz = z + r() * STEP, ph = land.heightAt(px, pz);
      if (ph > 0.4 && ph < 3.2 && !blocked(px, pz) && land.pathAt(px, pz) < 0.02) lay(type, px, pz, ph - (type === 'driftwood' ? 0.08 : 0), 0.2);
    }
  }
  // the ponds in this cell (data/lands.js PONDS; the bake cut their bowls): reeds round the shore, lily pads on the water
  for (const [ox, oz, or] of PONDS) {
    if (ox < x0 || ox >= x0 + CELL || oz < z0 || oz >= z0 + CELL) continue;
    const lvl = pondLevel(land, ox, oz, or);
    for (let k = 0; k < Math.round(or * 1.6); k++) {
      const a = r() * Math.PI * 2, d = or * (0.86 + r() * 0.3), px = ox + Math.cos(a) * d, pz = oz + Math.sin(a) * d;
      lay('reeds', px, pz, Math.max(lvl - 0.25, land.heightAt(px, pz) - 0.2), 0.25);
    }
    if (lvl < 250) for (let k = 0; k < Math.round(or * 0.7); k++) { // (none on a frozen one, up in the peaks)
      const a = r() * Math.PI * 2, d = or * Math.sqrt(r()) * 0.78; lay('lily', ox + Math.cos(a) * d, oz + Math.sin(a) * d, lvl + 0.02, 0);
    }
  }
}
/** The still water's height in the pond at (x, z), `r` m across its bowl: a hand under its level shore (the bake: bakeRows). */
export function pondLevel(land, x, z, r) {
  let s = 0; for (let k = 0; k < 6; k++) s += land.heightAt(x + Math.cos(k * 1.047) * r * 1.4, z + Math.sin(k * 1.047) * r * 1.4);
  return s / 6 - 0.22;
}

export class Flora {
  constructor(land, timeU, prefabs = {}, lodPrefabs = {}) {
    this.group = new THREE.Group(); this.group.name = 'flora';
    this.timeU = timeU; // (the wind: addWind)
    this.cells = [];
    this.solids = []; // [x, z, radius, top, noClimb, type, matrix] for the colliders (main.ts adds them to places.userData.colliders) and the woodcutter (world/Woodcutting.ts)
    this.prefabs = prefabs; this.lodPrefabs = lodPrefabs; this.geos = {}; this.lodGeos = {};
    /** The Outer Lands' cells made now (updateOuter): `${i},${j}` -> { x, z, cells, entries, solids } */
    this.outer = new Map();
    const buckets = new Map(); // `${type}|${ci},${cj}` -> { m: Matrix4[], c: Color[] }
    const S = sites(land);
    this.ctx = { land, keepOut: [...S.camps.map(c => [c.x, c.z, 18]), ...S.shrines.map(s => [s.x, s.z, 15]), ...S.chests.map(c => [c.x, c.z, 3])] }; // clear round camps, shrines, chests
    for (let cj = 0; cj < WORLD.size / CELL; cj++) for (let ci = 0; ci < WORLD.size / CELL; ci++)
      scatter(this.ctx, ci * CELL - WORLD.half, cj * CELL - WORLD.half, (type, mm, col, sol) => {
        const key = `${type}|${ci},${cj}`; if (!buckets.has(key)) buckets.set(key, { m: [], c: [] });
        const b = buckets.get(key); b.m.push(mm); b.c.push(col); if (sol) this.solids.push(sol);
      });
    const geos = this.geos, lodGeos = this.lodGeos;
    this.count = 0;
    for (const [key, b] of buckets) {
      const [type, cell] = key.split('|'), [ci, cj] = cell.split(',').map(Number);
      this.geoFor(type);
      const sets = lodGeos[type] ? [['near', geos[type]], ['far', lodGeos[type]]] : [['all', geos[type]]];
      for (const [lod, parts] of sets) for (const part of parts) {
        const inst = new THREE.InstancedMesh(part.geometry, part.material, b.m.length);
        if (part.depth) inst.customDepthMaterial = part.depth;
        b.m.forEach((mm, i) => { inst.setMatrixAt(i, mm); inst.setColorAt(i, b.c[i]); });
        inst.castShadow = type !== 'reeds' && lod !== 'far'; inst.receiveShadow = true; // far cells lie outside the sun's shadow box
        inst.computeBoundingSphere();
        inst.name = lod === 'far' ? `${type}_lod` : type;
        this.group.add(inst);
        this.cells.push({ inst, lod, type, cell, part: parts.indexOf(part), x: (ci + 0.5) * CELL - WORLD.half, z: (cj + 0.5) * CELL - WORLD.half, small: SMALL.has(type) });
      }
      this.count += b.m.length;
    }
  }
  /** The models of a plant type (made once): its parts (geometry, material), and its decimated far parts or null. */
  geoFor(type) {
    const geos = this.geos, lodGeos = this.lodGeos, prefabs = this.prefabs, timeU = this.timeU;
    if (!geos[type] && TREES[type]) { geos[type] = treeParts(type, timeU); lodGeos[type] = null; } // the leafy trees: modelled in code (world/Trees.ts), far off their impostors
    if (!geos[type]) { // Blender model (one part per material) if built, else the procedural mesh
      const proc = BUILD[type](); proc.computeBoundingBox();
      const pm = prefabs[type] && prefabParts(prefabs[type], proc.boundingBox.max.y - Math.max(0, proc.boundingBox.min.y));
      geos[type] = pm ? pm.parts : [{ geometry: proc, material: material(type, timeU) }];
      if (pm && SWAY[type]) for (const part of pm.parts) addWind(part.material, SWAY[type], timeU);
    }
    if (lodGeos[type] === undefined) { // decimated model at the full model's height, or null
      const full = geos[type][0].geometry; full.computeBoundingBox();
      const lp = prefabs[type] && this.lodPrefabs[type] && prefabParts(this.lodPrefabs[type], full.boundingBox.max.y - Math.max(0, full.boundingBox.min.y));
      lodGeos[type] = lp ? lp.parts : null;
    }
    return geos[type];
  }
  /**
   * Far trees as impostors (the Breath of the Wild / Horizon trick): each plant type is photographed once from the side
   * into a small texture, and cells beyond LOD_NEAR draw two crossed textured quads per plant (4 triangles) instead of
   * a mesh of hundreds. Up close nothing changes. The picture holds the plant's own colours (lit flat), and the quads
   * are lit by the sky and sun like everything else, so day and night still apply.
   * @param renderer used once per type to render the picture
   */
  makeImpostors(renderer) {
    const types = new Map();
    for (const c of this.cells) (types.get(c.type) ?? types.set(c.type, []).get(c.type)).push(c);
    const prevTarget = renderer.getRenderTarget(), prevClear = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
    let made = 0;
    for (const [type, cells] of types) {
      if (SMALL.has(type) && type !== 'boulder' || ROCKS.has(type)) continue; // tiny and near the water: not worth it; the rocks are cheap meshes already
      const imp = this.impostor(renderer, type); if (!imp) continue;
      (this.imps ??= {})[type] = imp; // (the Outer Lands' cells use them too: makeOuter)
      // one impostor set per cell: reuse the first part's far mesh (or add one for types that had no far model)
      const byCell = new Map();
      for (const c of cells) (byCell.get(c.cell) ?? byCell.set(c.cell, []).get(c.cell)).push(c);
      for (const list of byCell.values()) {
        const src = list.find(c => c.part === 0 && c.lod !== 'far') ?? list[0];
        let far = list.find(c => c.lod === 'far' && c.part === 0);
        for (const c of list) if (c.lod === 'far' && c !== far) { c.inst.removeFromParent(); c.gone = true; } // extra far parts
        if (!far) { // 'all' cells: the full model near, a new impostor set far
          const inst = new THREE.InstancedMesh(imp.geometry, imp.material, src.inst.count);
          for (let i = 0; i < src.inst.count; i++) { src.inst.getMatrixAt(i, _m); inst.setMatrixAt(i, _m); if (src.inst.instanceColor) { src.inst.getColorAt(i, _c); inst.setColorAt(i, _c); } }
          inst.name = `${type}_imp`; this.group.add(inst);
          far = { ...src, inst, lod: 'far' }; this.cells.push(far); cells.push(far); // (and in its type's list: the near sets below are made for types with impostors)
          for (const c of list) if (c.lod === 'all') c.lod = 'near';
        } else { far.inst.geometry = imp.geometry; far.inst.material = imp.material; far.inst.name = `${type}_imp`; }
        far.inst.castShadow = false; far.inst.receiveShadow = false; far.inst.computeBoundingSphere();
      }
      made++;
    }
    this.cells = this.cells.filter(c => !c.gone);
    renderer.setRenderTarget(prevTarget); renderer.setClearColor(prevClear, prevAlpha);
    // up close: the full models of these types come from one dynamic instanced set per part, filled per plant with
    // those within NEAR_R (updateNear); the per-cell full-model sets are dropped
    this.near = []; this.byKey = new Map(); this.fall = {}; this.felledN = 0;
    for (const [type, cells] of types) {
      if (!cells.some(c => c.lod === 'far')) continue; // (no impostor: keeps its cells)
      const grid = new Map(), mine = cells.filter(c => c.lod === 'near');
      for (const c of mine.filter(c => c.part === 0)) for (let i = 0; i < c.inst.count; i++) {
        const m = new THREE.Matrix4(); c.inst.getMatrixAt(i, m); const col = new THREE.Color(); if (c.inst.instanceColor) c.inst.getColorAt(i, col); else col.set(1, 1, 1);
        const k = `${Math.floor(m.elements[12] / GRID)},${Math.floor(m.elements[14] / GRID)}`, e = { m, col, type, felled: false, far: null };
        (grid.get(k) ?? grid.set(k, []).get(k)).push(e);
        if (TREE_TYPES.has(type)) this.byKey.set(treeKey(m.elements[12], m.elements[14]), e);
      }
      const parts = this.geos[type].map(part => {
        const inst = new THREE.InstancedMesh(part.geometry, part.material, NEAR_CAP); inst.count = 0;
        inst.setColorAt(0, _c.set(1, 1, 1)); inst.frustumCulled = false; inst.castShadow = type !== 'reeds'; inst.receiveShadow = true;
        inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage); inst.name = `${type}_near`; this.group.add(inst);
        if (part.depth) inst.customDepthMaterial = part.depth;
        return inst;
      });
      if (TREE_TYPES.has(type)) this.fall[type] = this.geos[type].map((part, i) => { // the one tree of this kind falling now (world/Woodcutting.ts): the near set's materials, its trunk cut at the stump
        const inst = new THREE.InstancedMesh(part.depth ? part.geometry : cutBelow(part.geometry, CUT_Y), part.material, 1);
        inst.count = 0; inst.visible = false; inst.setColorAt(0, _c.set(1, 1, 1)); inst.frustumCulled = false; inst.castShadow = inst.receiveShadow = true;
        if (part.depth) inst.customDepthMaterial = part.depth;
        inst.name = `${type}_falling${i}`; this.group.add(inst);
        return inst;
      });
      for (const c of mine) { c.inst.removeFromParent(); c.gone = true; }
      this.near.push({ type, grid, parts });
    }
    this.cells = this.cells.filter(c => !c.gone);
    // each tree's far impostor, to hide while it lies felled
    for (const c of this.cells) if (c.lod === 'far' && TREE_TYPES.has(c.type)) for (let i = 0; i < c.inst.count; i++) {
      c.inst.getMatrixAt(i, _m); const e = this.byKey.get(treeKey(_m.elements[12], _m.elements[14])); if (e) e.far = { inst: c.inst, i };
    }
    // the stumps of felled trees (Japanese cedar bark PBR, unmoved by the wind)
    const bp = barkPbr();
    const sm = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.92,
      ...(bp.map ? { map: bp.map } : {}),
      ...(bp.normalMap ? { normalMap: bp.normalMap, normalScale: new THREE.Vector2(0.95, 0.95) } : {}),
      ...(bp.roughnessMap ? { roughnessMap: bp.roughnessMap } : {}),
    }); sm.name = 'stump'; addWind(sm, 0, this.timeU);
    this.stumps = new THREE.InstancedMesh(stumpGeometry(), sm, STUMPS); this.stumps.count = 0; this.stumps.visible = false; this.stumps.setColorAt(0, _c.set(1, 1, 1));
    this.stumps.frustumCulled = false; this.stumps.castShadow = this.stumps.receiveShadow = true; this.stumps.name = 'stumps'; this.group.add(this.stumps);
    this.nearAt = null;
    return made;
  }

  /** The picture and crossed quads for one plant type (null if it has no model). */
  impostor(renderer, type) {
    const parts = this.geos?.[type]; if (!parts) return null;
    const scene = new THREE.Scene(), g = new THREE.Group();
    for (const p of parts) g.add(new THREE.Mesh(p.geometry, p.material));
    scene.add(g, new THREE.AmbientLight('#ffffff', Math.PI)); // flat light: the texture keeps the plain albedo
    const box = new THREE.Box3().setFromObject(g), w = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 1.02, h = (box.max.y - box.min.y) * 1.02;
    if (!(w > 0 && h > 0)) return null;
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    const cam = new THREE.OrthographicCamera(-w / 2, w / 2, h, 0, 0.1, 400);
    cam.position.set(cx, box.min.y, cz + 200); cam.lookAt(cx, box.min.y, cz); cam.updateMatrixWorld(true);
    const H = 256, W = Math.max(64, Math.min(256, Math.round((H * w) / h / 32) * 32));
    const rt = new THREE.WebGLRenderTarget(W, H, { samples: 4 });
    renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, cam);
    rt.texture.generateMipmaps = true; rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    // two crossed quads, base at the model's foot, normals up (lit like a canopy, not like a wall)
    const quad = a => new THREE.PlaneGeometry(w, h).translate(0, box.min.y + h / 2, 0).rotateY(a); // (models stand at their origin)
    const geometry = mergeGeometries([quad(0), quad(Math.PI / 2)]);
    const n = geometry.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
    const glow = GLOW[type] || 0;
    const material = new THREE.MeshLambertMaterial({ map: rt.texture, alphaTest: 0.45, side: THREE.DoubleSide,
      emissive: glow ? '#ffffff' : '#000000', emissiveMap: glow ? rt.texture : null, emissiveIntensity: glow });
    const near = sh => { // within NEAR_R of the near-model centre the full model stands here instead
      Object.assign(sh.uniforms, { uNearC: nearCentre, uNearR: nearR });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform vec3 uNearC; uniform float uNearR;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
            if (distance(ip.xz, uNearC.xz) < uNearR) transformed = vec3(0.0);
          #endif`);
    };
    if (SWAY[type] && this.timeU) addWind(material, SWAY[type], this.timeU, near); else material.onBeforeCompile = near; // (the far trees sway with the near ones)
    return { geometry, material };
  }

  /**
   * The tree standing at (x, z) shakes (one at a time: the last one hit, world/Woodcutting.ts). A uniform and a test in the
   * vertex shader: the instanced lists stay as they are.
   * @param {number} x @param {number} z @param {number} k strength, about 1
   */
  shake(x, z, k = 1) { shakeU.value.set(x, z, 0, k); this.shakeAt = this.timeU?.value ?? 0; this.shakeK = k; }
  /**
   * Fell the tree standing at (x, z): it leaves the near models and its far impostor (world/Woodcutting.ts draws its fall
   * with fallPose and its stump with setStumps). Returns its entry ({ m, col, type }), or null if no tree stands there.
   */
  fell(x, z) {
    const e = this.byKey?.get(treeKey(x, z)); if (!e || e.felled) return null;
    e.felled = true; this.felledN++; this.farSet(e, ZERO_M); this.nearAt = null;
    return e;
  }
  /** The tree at (x, z) stands again (grown back). */
  unfell(x, z) {
    const e = this.byKey?.get(treeKey(x, z)); if (!e?.felled) return;
    e.felled = false; this.felledN--; this.farSet(e, e.m); this.nearAt = null;
  }
  farSet(e, m) { const f = e.far; if (!f) return; f.inst.setMatrixAt(f.i, m); f.inst.instanceMatrix.addUpdateRange(f.i * 16, 16); f.inst.instanceMatrix.needsUpdate = true; }
  /** Draw a tree of `type` falling, posed by world matrix m (null: none falling). */
  fallPose(type, m, col) {
    for (const inst of this.fall?.[type] ?? []) {
      inst.visible = !!m; inst.count = m ? 1 : 0; if (!m) continue;
      inst.setMatrixAt(0, m); inst.setColorAt(0, col ?? _c.set(1, 1, 1)); inst.instanceMatrix.needsUpdate = true; inst.instanceColor.needsUpdate = true;
    }
  }
  /** The stumps to draw (world matrices of a 1 m stump: world/Trees.ts stumpGeometry), the nearest STUMPS. */
  setStumps(ms) {
    const S = this.stumps; if (!S) return;
    S.count = Math.min(STUMPS, ms.length); S.visible = S.count > 0;
    for (let i = 0; i < S.count; i++) S.setMatrixAt(i, ms[i]);
    S.instanceMatrix.needsUpdate = true;
  }
  /**
   * For the frame drawn at load (main.ts warmShaders): every near set, falling tree and the stumps drawn once (at their
   * first matrix), so neither their shaders nor their shadows' compile in play. Returns the undo.
   */
  showFx() {
    const all = [...(this.near ?? []).flatMap(N => N.parts), ...Object.values(this.fall ?? {}).flat(), ...(this.stumps ? [this.stumps] : [])];
    const was = all.map(m => [m.count, m.visible]);
    for (const m of all) { m.count = Math.max(1, m.count); m.visible = true; }
    return () => { all.forEach((m, i) => { [m.count, m.visible] = was[i]; }); };
  }
  /** The leaf material of a small tree elsewhere (world/Forage.ts: the fruit trees), swaying like the forest's, and its shadow. Made once. */
  leafMaterial() {
    if (this.smallLeaves) return this.smallLeaves;
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, map: leafAtlas(), alphaTest: 0.5, roughness: 0.8, emissive: '#000000', emissiveIntensity: 0 });
    material.name = 'fruit_leaves'; material.shadowSide = THREE.DoubleSide; addWind(material, 0.05, this.timeU, leafShader, '-leaf');
    return (this.smallLeaves = { material, depth: leafDepthMaterial() });
  }
  /** Graphics detail (GraphicsOptions.detail): 0 the trees stand still (Low), 1 and up they move in the wind. */
  setDetail(d) { setFloraWind(d); }

  /** Refill the near full-model sets with every plant within NEAR_R of the camera (only after it moved REBUILD m). */
  updateNear(cam) {
    if (!this.near?.length || (this.nearAt && Math.hypot(cam.x - this.nearAt.x, cam.z - this.nearAt.z) < REBUILD)) return;
    this.nearAt = { x: cam.x, z: cam.z }; nearCentre.value.set(cam.x, 0, cam.z);
    const r = Math.ceil(NEAR_R / GRID), ci = Math.floor(cam.x / GRID), cj = Math.floor(cam.z / GRID);
    for (const N of this.near) {
      let n = 0;
      for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) for (const p of N.grid.get(`${i},${j}`) ?? []) {
        if (n >= NEAR_CAP || p.felled || Math.hypot(p.m.elements[12] - cam.x, p.m.elements[14] - cam.z) >= NEAR_R) continue;
        for (const inst of N.parts) { inst.setMatrixAt(n, p.m); inst.setColorAt(n, p.col); }
        n++;
      }
      for (const inst of N.parts) { inst.count = n; inst.visible = n > 0; inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true; } // (none near: no draw calls, in the view or the shadow map)
    }
  }
  /**
   * The Outer Lands' plants: the nearest cell within OUT_LOAD of the camera that is not made yet is made (one a frame),
   * and cells past OUT_DROP are dropped (their instances, near entries and colliders), so a journey keeps only the
   * plants round it. The old continent's are made once at load and kept.
   */
  updateOuter(cam) {
    if (!this.near) return; // (after makeImpostors)
    for (const [k, c] of this.outer) if (Math.hypot(c.x - cam.x, c.z - cam.z) > OUT_DROP) this.dropOuter(k, c);
    const ci = Math.floor((cam.x + EXTENT) / CELL), cj = Math.floor((cam.z + EXTENT) / CELL), R = Math.ceil(OUT_LOAD / CELL);
    let best = null, bd = OUT_LOAD;
    for (let j = Math.max(0, cj - R); j <= Math.min(OUT_N - 1, cj + R); j++) for (let i = Math.max(0, ci - R); i <= Math.min(OUT_N - 1, ci + R); i++) {
      if (i >= CORE_C0 && i < CORE_C1 && j >= CORE_C0 && j < CORE_C1) continue; // (the old continent's cells: made at load)
      const d = Math.hypot((i + 0.5) * CELL - EXTENT - cam.x, (j + 0.5) * CELL - EXTENT - cam.z);
      if (d < bd && !this.outer.has(`${i},${j}`)) { bd = d; best = [i, j]; }
    }
    if (best) this.makeOuter(best[0], best[1]);
  }
  /** Make the Outer Lands' cell (i, j): its plants as the old continent's are (impostors far, full models near), solid. */
  makeOuter(i, j) {
    const x0 = i * CELL - EXTENT, z0 = j * CELL - EXTENT, items = new Map(), solids = [];
    scatter(this.ctx, x0, z0, (type, mm, col, sol) => {
      let b = items.get(type); if (!b) items.set(type, b = { m: [], c: [] });
      b.m.push(mm); b.c.push(col); if (sol) solids.push(sol);
    });
    const cell = { x: x0 + CELL / 2, z: z0 + CELL / 2, cells: [], entries: [], solids };
    for (const [type, b] of items) {
      const parts = this.geoFor(type), imp = this.imps?.[type], N = imp && this.near.find(n => n.type === type), n = b.m.length;
      const sets = N ? [{ geometry: imp.geometry, material: imp.material, far: true }] : parts;
      for (const part of sets) {
        const inst = new THREE.InstancedMesh(part.geometry, part.material, n);
        for (let k = 0; k < n; k++) { inst.setMatrixAt(k, b.m[k]); inst.setColorAt(k, b.c[k]); }
        if (part.depth) inst.customDepthMaterial = part.depth;
        inst.castShadow = !N && type !== 'reeds'; inst.receiveShadow = !N; inst.computeBoundingSphere();
        inst.name = N ? `${type}_imp_out` : `${type}_out`; inst.matrixAutoUpdate = false; this.group.add(inst);
        const c = { inst, lod: N ? 'far' : 'all', type, cell: `o${i},${j}`, part: 0, x: cell.x, z: cell.z, small: SMALL.has(type) };
        this.cells.push(c); cell.cells.push(c);
        if (N) for (let k = 0; k < n; k++) { // its full models within NEAR_R (updateNear), the impostor hidden there; a tree can be felled
          const m = b.m[k], g = `${Math.floor(m.elements[12] / GRID)},${Math.floor(m.elements[14] / GRID)}`, e = { m, col: b.c[k], type, felled: false, far: { inst, i: k } };
          (N.grid.get(g) ?? N.grid.set(g, []).get(g)).push(e); cell.entries.push([N, g, e]);
          if (TREE_TYPES.has(type)) this.byKey.set(treeKey(m.elements[12], m.elements[14]), e);
        }
      }
      this.count += n;
    }
    for (const sol of solids) { this.solids.push(sol); this.onSolid?.(sol); }
    this.onCell?.(solids, true);
    this.outer.set(`${i},${j}`, cell); this.nearAt = null;
  }
  /** Drop an Outer Lands cell made by makeOuter (the shared geometries and materials stay). */
  dropOuter(k, cell) {
    for (const c of cell.cells) { c.inst.removeFromParent(); c.inst.dispose(); this.count -= c.inst.count; }
    const gone = new Set(cell.cells); this.cells = this.cells.filter(c => !gone.has(c));
    for (const [N, g, e] of cell.entries) {
      const l = N.grid.get(g); if (l) { const q = l.indexOf(e); if (q >= 0) l.splice(q, 1); if (!l.length) N.grid.delete(g); }
      if (TREE_TYPES.has(e.type)) { const tk = treeKey(e.m.elements[12], e.m.elements[14]); if (this.byKey.get(tk) === e) this.byKey.delete(tk); }
    }
    const sol = new Set(cell.solids); this.solids = this.solids.filter(s => !sol.has(s));
    for (const s of cell.solids) this.offSolid?.(s);
    this.onCell?.(cell.solids, false);
    this.outer.delete(k); this.nearAt = null;
  }
  update(cam) {
    this.updateOuter(cam);
    this.updateNear(cam);
    if (shakeU.value.w > 0) { const k = 1 - (this.timeU.value - this.shakeAt) / SHAKE_T; shakeU.value.w = k > 0 ? k * k * this.shakeK : 0; }
    for (const c of this.cells) {
      const inRange = Math.hypot(c.x - cam.x, c.z - cam.z) < (c.small ? 700 : 1900);
      if (c.lod === 'all' || c.lod === 'far' && this.near?.some(N => N.type === c.type) || !inRange) { c.inst.visible = inRange; continue; } // (impostors hide themselves up close)
      const edge = Math.hypot(Math.max(0, Math.abs(c.x - cam.x) - 256), Math.max(0, Math.abs(c.z - cam.z) - 256)); // to the 512 m cell
      c.inst.visible = (edge < LOD_NEAR) === (c.lod === 'near');
    }
  }
}
