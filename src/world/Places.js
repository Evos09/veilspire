import * as THREE from 'three';
import { buildCoastal } from './Coastal.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './noise.js';
import { TOWNS, BOSS_SITES, HAMLETS, HAMLET_R } from '../data/world.js';
import { asset, loadTexture, prefabParts } from './Assets.js';
import { buildArena, arenaMaterials, FLAT_KIND } from './Arenas.js';
import { spanField, trianglesOf, spanSolid, spanTop, spanPush, carve, LazyFields } from './Solids.ts';

// Hand-placed landmarks: towns and villages (varied biome architecture, curved or pitched roofs,
// glowing shoji, stone lanterns, torii, cherry trees), Warden arenas (each its own place: world/Arenas.js),
// and coastal harbours/ruins. Geometry is merged per place per material so whole settlements cull as a unit.
// All textures are painted procedurally at startup.

// ---------------------------------------------------------------- procedural PBR textures (albedo + normal + roughness)
function canvasTex(size, draw, { normal = 0, rough = 0, repeat = true } = {}) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); draw(g, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  let n = null, rMap = null;
  if (normal || rough) {
    const src = g.getImageData(0, 0, size, size).data;
    const L = (x, y) => {
      const idx = (((y + size) % size) * size + ((x + size) % size)) * 4;
      return (src[idx] * 0.299 + src[idx + 1] * 0.587 + src[idx + 2] * 0.114) / 255;
    };
    if (normal) { // height (luminance) -> crisp tangent-space normal map
      const nc = document.createElement('canvas'); nc.width = nc.height = size;
      const ng = nc.getContext('2d'), out = ng.createImageData(size, size);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const dx = (L(x - 1, y) - L(x + 1, y)) * normal, dy = (L(x, y - 1) - L(x, y + 1)) * normal, k = 1 / Math.hypot(dx, dy, 1), i = (y * size + x) * 4;
        out.data[i] = (dx * k * 0.5 + 0.5) * 255; out.data[i + 1] = (dy * k * 0.5 + 0.5) * 255; out.data[i + 2] = (k * 0.5 + 0.5) * 255; out.data[i + 3] = 255;
      }
      ng.putImageData(out, 0, 0);
      n = new THREE.CanvasTexture(nc); n.wrapS = n.wrapT = THREE.RepeatWrapping; n.anisotropy = 8;
    }
    if (rough) { // crevices matte (high roughness), raised ridges/tiles catch light (lower roughness)
      const rc = document.createElement('canvas'); rc.width = rc.height = size;
      const rg = rc.getContext('2d'), rout = rg.createImageData(size, size);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const lum = L(x, y), i = (y * size + x) * 4;
        const rv = Math.max(40, Math.min(250, Math.round((0.94 - lum * rough) * 255)));
        rout.data[i] = rout.data[i + 1] = rout.data[i + 2] = rv; rout.data[i + 3] = 255;
      }
      rg.putImageData(rout, 0, 0);
      rMap = new THREE.CanvasTexture(rc); rMap.wrapS = rMap.wrapT = THREE.RepeatWrapping; rMap.anisotropy = 8;
    }
  }
  return { map: t, normal: n, rough: rMap };
}
const R = Math.random;
function speckle(g, s, n, a, dark = true) { for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${dark ? '0,0,0' : '255,255,255'},${R() * a})`; g.fillRect(R() * s, R() * s, 1 + R() * 3, 1 + R() * 3); } }
function textures() {
  const plaster = canvasTex(512, (g, s) => {
    g.fillStyle = '#ece6da'; g.fillRect(0, 0, s, s); speckle(g, s, 14000, 0.06); speckle(g, s, 6000, 0.08, false);
    for (let i = 0; i < 36; i++) { g.fillStyle = `rgba(120,100,70,${R() * 0.055})`; g.beginPath(); g.ellipse(R() * s, R() * s, 28 + R() * 80, 12 + R() * 34, R() * 3, 0, 7); g.fill(); }
  }, { normal: 2.2, rough: 0.14 });
  const wood = canvasTex(512, (g, s) => {
    g.fillStyle = '#6a4a30'; g.fillRect(0, 0, s, s);
    for (let x = 0; x < s; x++) { const v = Math.sin(x * 0.24 + Math.sin(x * 0.04) * 5) * 0.5 + 0.5; g.fillStyle = `rgba(30,18,8,${v * 0.36 + R() * 0.09})`; g.fillRect(x, 0, 1, s); }
    for (let i = 0; i < 10; i++) { g.strokeStyle = 'rgba(20,10,4,.42)'; g.lineWidth = 1.6; g.beginPath(); g.ellipse(R() * s, R() * s, 4, 16, 0, 0, 7); g.stroke(); }
  }, { normal: 3.4, rough: 0.28 });
  const stone = canvasTex(512, (g, s) => {
    g.fillStyle = '#484540'; g.fillRect(0, 0, s, s);
    const rows = 8;
    for (let r = 0; r < rows; r++) {
      let x = (r % 2) * -38; const h = s / rows;
      while (x < s) {
        const w = 52 + R() * 64, l = 96 + R() * 44;
        g.fillStyle = `rgb(${l},${l - 4},${l - 9})`; g.fillRect(x + 3, r * h + 3, w - 6, h - 6);
        g.fillStyle = 'rgba(255,250,240,0.14)'; g.fillRect(x + 3, r * h + 3, w - 6, 3);
        g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x + 3, (r + 1) * h - 6, w - 6, 3);
        x += w;
      }
    }
    speckle(g, s, 16000, 0.12); speckle(g, s, 6000, 0.1, false);
  }, { normal: 5.4, rough: 0.34 });
  const roof = canvasTex(512, (g, s) => { // kawara: sculpted rows of round-backed glazed ceramic tiles
    g.fillStyle = '#24272e'; g.fillRect(0, 0, s, s);
    const cols = 10, rows = 10, cw = s / cols, rh = s / rows;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const gr = g.createLinearGradient(c * cw, 0, c * cw + cw, 0);
      gr.addColorStop(0, '#16181e'); gr.addColorStop(0.45, '#5c626e'); gr.addColorStop(0.55, '#686f7c'); gr.addColorStop(1, '#16181e');
      g.fillStyle = gr; g.fillRect(c * cw + 1, r * rh, cw - 2, rh - 2);
      g.fillStyle = 'rgba(0,0,0,.62)'; g.fillRect(c * cw, r * rh + rh - 6, cw, 6); // deep tile lip shadow
    }
    speckle(g, s, 7000, 0.1, false);
  }, { normal: 4.5, rough: 0.42 });
  const shoji = canvasTex(256, (g, s) => { // warm washi paper panel with crisp wooden kumiko lattice
    g.fillStyle = '#f4ecd8'; g.fillRect(0, 0, s, s); speckle(g, s, 2000, 0.05);
    g.fillStyle = '#3a2618';
    for (let i = 0; i <= 4; i++) g.fillRect(i * (s / 4) - 4, 0, 8, s);
    for (let i = 0; i <= 6; i++) g.fillRect(0, i * (s / 6) - 4, s, 8);
  }, { repeat: false });
  const lacquer = canvasTex(128, (g, s) => { g.fillStyle = '#c8321e'; g.fillRect(0, 0, s, s); speckle(g, s, 800, 0.08); }, { rough: 0.45 });
  return { plaster, wood, stone, roof, shoji, lacquer };
}

// Textures for the Blender-built buildings (tools/make_building_textures.py), put on their glTF materials by name.
// The models carry real-world-scale UVs (tools/blender/lib.py world_uvs), so the textures tile at a fixed size.
const BUILDING_TEX = { Plaster: 'plaster', Wood: 'wood', WoodLight: 'woodl', WoodDark: 'wooddark', Stone: 'stone', StoneDark: 'stone', RoofTile: 'roof', Namako: 'namako', Shoji: 'shoji', Hiwada: 'hiwada' }; // (Hiwada: the cypress-bark roofs of the Heian houses)
const NO_NORMAL = new Set(['shoji']);
const HAS_ROUGH = new Set(['plaster', 'wood', 'woodl', 'wooddark', 'stone', 'roof', 'hiwada']);
let _btex = null;
function buildingTexture(key) {
  _btex ??= {};
  if (!_btex[key]) {
    const dir = 'assets/textures/buildings/';
    const map = loadTexture(`${dir}${key}.jpg`);
    const normal = NO_NORMAL.has(key) ? null : loadTexture(`${dir}${key}_n.jpg`, { srgb: false });
    const rough = HAS_ROUGH.has(key) ? loadTexture(`${dir}${key}_r.jpg`, { srgb: false }) : null;
    for (const t of [map, normal, rough]) if (t) t.flipY = false; // glTF uv convention (v runs down the image)
    _btex[key] = { map, normal, rough };
  }
  return _btex[key];
}
function textureBuilding(material) {
  const key = BUILDING_TEX[material.name];
  if (!key || material.userData.buildingTex) return;
  const { map, normal, rough } = buildingTexture(key);
  material.map = map; material.color.setScalar(material.name === 'StoneDark' ? 0.7 : 1); // the colour is in the texture
  if (normal) { material.normalMap = normal; material.normalScale.set(1.15, 1.15); }
  if (rough) { material.roughnessMap = rough; material.roughness = 1.0; }
  material.userData.buildingTex = true; material.needsUpdate = true;
}

// Far towns (and hamlets): each building kind's decimated model merged into one geometry under one material, each
// part's colour (its texture's average once loaded), roughness, metalness and glow per vertex. One draw call per kind
// instead of one per material (~13): a far town was ~60 draw calls, ~3 ms of the CPU's frame for the towns in view
// from the plains. From a few hundred metres the textures and normal maps were sub-pixel anyway.
const FLAT_MATS = [THREE.FrontSide, THREE.DoubleSide].map(side => {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, side });
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aRM; attribute vec3 aGlow; varying vec2 vRM; varying vec3 vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM; vGlow = aGlow;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vRM; varying vec3 vGlow;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vGlow;');
  };
  m.customProgramCacheKey = () => 'places-flat';
  return m;
});
const FLAT = new Map(); // kind -> { geometry, material } | null (a part that can't be merged: see wholeTown)
const flatPending = []; // [colour attribute, first vertex, vertex count, base colour, map] waiting for their map to load
const _avg = new Map(), _fc = new THREE.Color();
/** A loaded texture's average colour (linear), or null while it loads. */
function avgColor(t) {
  if (_avg.has(t)) return _avg.get(t);
  const img = t.image; if (!img?.width) return null;
  const c = document.createElement('canvas'); c.width = c.height = 16;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, 16, 16);
  const d = g.getImageData(0, 0, 16, 16).data, out = new THREE.Color(0, 0, 0);
  for (let i = 0; i < d.length; i += 4) out.add(_fc.setRGB(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, THREE.SRGBColorSpace)); // (averaged as the GPU filters it: linear)
  out.multiplyScalar(1 / 256); _avg.set(t, out); return out;
}
/** Fill in the colours of flat parts whose texture has loaded since (cheap while nothing is pending). */
function flatColors() {
  for (let i = flatPending.length - 1; i >= 0; i--) {
    const [attr, v0, n, base, map] = flatPending[i], avg = avgColor(map); if (!avg) continue;
    _fc.copy(base).multiply(avg); for (let v = v0; v < v0 + n; v++) attr.setXYZ(v, _fc.r, _fc.g, _fc.b);
    attr.needsUpdate = true; flatPending.splice(i, 1);
  }
}
/** The decimated model of a kind as one flat geometry (or null if a part is see-through: those keep their own material). */
function flatKind(kind, P) {
  if (FLAT.has(kind)) return FLAT.get(kind);
  let res = null;
  if (P.parts.every(({ geometry, material: m }) => geometry.attributes.normal && !Array.isArray(m) && !m.transparent && !m.alphaTest && !m.alphaMap)) {
    const geos = [], todo = []; let v0 = 0;
    for (const { geometry, material: m } of P.parts) {
      const src = geometry.index ? geometry.toNonIndexed() : geometry, sp = src.attributes.position, sn = src.attributes.normal, n = sp.count, g = new THREE.BufferGeometry();
      const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3); // (copied out: the glTF's may be interleaved)
      for (let i = 0; i < n; i++) { pos[i * 3] = sp.getX(i); pos[i * 3 + 1] = sp.getY(i); pos[i * 3 + 2] = sp.getZ(i); nrm[i * 3] = sn.getX(i); nrm[i * 3 + 1] = sn.getY(i); nrm[i * 3 + 2] = sn.getZ(i); }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      const col = new Float32Array(n * 3), rm = new Float32Array(n * 2), glow = new Float32Array(n * 3), avg = m.map ? avgColor(m.map) : null;
      _fc.copy(m.color); if (avg) _fc.multiply(avg); else if (m.map) todo.push([v0, n, m.color.clone(), m.map]);
      const e = m.emissive ? m.emissive.clone().multiplyScalar(m.emissiveIntensity ?? 1) : new THREE.Color(0, 0, 0);
      for (let i = 0; i < n; i++) {
        col[i * 3] = _fc.r; col[i * 3 + 1] = _fc.g; col[i * 3 + 2] = _fc.b; glow[i * 3] = e.r; glow[i * 3 + 1] = e.g; glow[i * 3 + 2] = e.b;
        rm[i * 2] = m.roughness ?? 1; rm[i * 2 + 1] = m.metalness ?? 0;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('aRM', new THREE.BufferAttribute(rm, 2)); g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 3));
      geos.push(g); v0 += n;
    }
    const geometry = mergeGeometries(geos); geometry.computeBoundingSphere();
    for (const [a, n, base, map] of todo) flatPending.push([geometry.attributes.color, a, n, base, map]);
    res = { geometry, material: FLAT_MATS[P.parts.some(p => p.material.side === THREE.DoubleSide) ? 1 : 0] };
  }
  FLAT.set(kind, res); return res;
}

// ---------------------------------------------------------------- geometry helpers
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const place = (geo, x, y, z, ry = 0, rx = 0, rz = 0) => geo.applyMatrix4(_m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(1, 1, 1)));
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (a, b, h, s = 12) => new THREE.CylinderGeometry(a, b, h, s);
// Paving (plazas, streets, arena floors) lies on the ground itself, PAVE_LIFT over the terrain as drawn (Land.heightAt),
// drawn in front of it by its material's polygon offset: whoever stands on the ground stands on the stones. (The plaza
// was a disc 30 cm proud of the ground and the streets level boxes, so feet, hooves and everything placed by the
// ground's height stood 30 cm in them, and a street's far end floated or sank by a metre where a road came in.)
const PAVE_LIFT = 0.01;
/**
 * A paved surface laid on the ground: a grid of (nu + 1) x (nv + 1) points, at(i, k) -> [x, z] (with i's direction
 * turned a quarter from +x toward +z giving k's, so the faces look up), each PAVE_LIFT over land.heightAt.
 */
function drape(land, nu, nv, at) {
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3), idx = [];
  for (let i = 0, o = 0; i <= nu; i++) for (let k = 0; k <= nv; k++, o += 3) { const [x, z] = at(i, k); pos[o] = x; pos[o + 1] = land.heightAt(x, z) + PAVE_LIFT; pos[o + 2] = z; }
  for (let i = 0; i < nu; i++) for (let k = 0; k < nv; k++) { const a = i * (nv + 1) + k, c = a + nv + 1; idx.push(a, a + 1, c, a + 1, c + 1, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** Paving round (x, z) from radius r0 (0: a disc) to r1, in 2 m rings. */
const paveRing = (land, x, z, r0, r1, seg = 64) => { const n = Math.max(1, Math.ceil((r1 - r0) / 2)); return drape(land, n, seg, (i, k) => { const r = r0 + (r1 - r0) * i / n, a = k / seg * Math.PI * 2; return [x + Math.cos(a) * r, z + Math.sin(a) * r]; }); };
/** A paved strip `w` wide from (x, z) `len` m along angle a (direction cos a, sin a), every ~2 m. */
const paveStrip = (land, x, z, a, len, w) => { const n = Math.max(1, Math.round(len / 2)), m = Math.max(1, Math.round(w / 2)), c = Math.cos(a), s = Math.sin(a);
  return drape(land, n, m, (i, k) => { const t = len * i / n, q = w * (k / m - 0.5); return [x + c * t - s * q, z + s * t + c * q]; }); };

// Every bucket entry gets position/normal/uv/color so they can all be merged.
// uvScale > 0: world-space box projection (tiling textures). 0: keep the geometry's own uv.
function prep(geo, color, uvScale, tint = 0) {
  geo = geo.index ? geo.toNonIndexed() : geo;
  const pos = geo.attributes.position, nrm = geo.attributes.normal, n = pos.count;
  if (!(uvScale > 0) && !geo.attributes.uv) uvScale = 2.5; // (a draped inlay has no uv of its own: every part of a merge needs one)
  if (uvScale > 0) {
    const uv = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i)), az = Math.abs(nrm.getZ(i)), x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const [u, v] = ay > ax && ay > az ? [x, z] : ax > az ? [z, y] : [x, y];
      uv[i * 2] = u / uvScale; uv[i * 2 + 1] = v / uvScale;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  const c = new THREE.Color(color), col = new Float32Array(n * 3), k = 1 + (R() - 0.5) * tint;
  for (let i = 0; i < n; i++) col.set([c.r * k, c.g * k, c.b * k], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

// Hipped roof with concave slopes and upturned corners (irimoya-ish silhouette), plus uvs
// running along the eaves (u) and up the slope (v) so the tile texture follows the roof.
function hipRoof(w, d, rise, over = 1, lift = 0.4, NU = 10, NS = 5) {
  const swap = d > w; if (swap) [w, d] = [d, w];
  const ew = w / 2 + over, ed = d / 2 + over, rl = Math.max(0.01, ew - ed);
  const faces = [
    [[-ew, ed], [ew, ed], [-rl, 0], [rl, 0]], [[ew, -ed], [-ew, -ed], [rl, 0], [-rl, 0]],
    [[ew, ed], [ew, -ed], [rl, 0], [rl, 0]], [[-ew, -ed], [-ew, ed], [-rl, 0], [-rl, 0]],
  ];
  const pos = [], uv = [];
  for (const [b0, b1, t0, t1] of faces) {
    const P = (u, s) => {
      const bx = b0[0] + (b1[0] - b0[0]) * u, bz = b0[1] + (b1[1] - b0[1]) * u, tx = t0[0] + (t1[0] - t0[0]) * u, tz = t0[1] + (t1[1] - t0[1]) * u;
      const y = rise * Math.pow(s, 1.6) + lift * Math.pow(Math.abs(2 * u - 1), 4) * (1 - s) * (1 - s);
      return [bx + (tx - bx) * s, y, bz + (tz - bz) * s];
    };
    const blen = Math.hypot(b1[0] - b0[0], b1[1] - b0[1]), slope = Math.hypot(ed, rise);
    for (let j = 0; j < NS; j++) for (let i = 0; i < NU; i++) {
      const u0 = i / NU, u1 = (i + 1) / NU, s0 = j / NS, s1 = (j + 1) / NS;
      const a = P(u0, s0), b = P(u1, s0), c = P(u0, s1), d2 = P(u1, s1);
      pos.push(...a, ...b, ...c, ...b, ...d2, ...c);
      const U = u => (u - 0.5) * blen / 2.4, V = s => s * slope / 2.4;
      uv.push(U(u0), V(s0), U(u1), V(s0), U(u0), V(s1), U(u1), V(s0), U(u1), V(s1), U(u0), V(s1));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  if (swap) g.rotateY(Math.PI / 2);
  g.userData.ridge = rl * 2; g.userData.swap = swap;
  return g;
}

// ---------------------------------------------------------------- builders (push into buckets)
class Buckets {
  constructor() { this.b = {}; this.inst = {}; }
  place(kind, x, y, z, ry, width, hc = null) { (this.inst[kind] ??= []).push([x, y, z, ry, width, hc]); } // hc: the building's collider box (walk-in rooms switch it off)
  add(kind, geo, color = '#ffffff', uvScale = 2.5, tint = 0.1) { (this.b[kind] ??= []).push(prep(geo, color, uvScale, tint)); }
}

export const KEN = 1.8; // 1-Ken standardized Sengoku/Shinto modular grid unit (1.8m x 1.8m)
export const kenSnap = v => Math.max(KEN, Math.round(v / KEN) * KEN);

// Regional architectural identity palettes: distinct timber, plaster, masonry, roof trim, and banner colors per biome.
const REGIONAL_THEMES = {
  plains:    { wood: '#6e4a2e', woodDark: '#4a2e1a', plaster: ['#efe7d6', '#e8dcc4', '#f2ece0'], stone: '#a8a298', roof: '#b0482c', ridge: '#9aa0a8', banner: ['#b83222', '#f0e6d2'], wallPlaster: '#f2ede2' },
  marches:   { wood: '#544634', woodDark: '#362c20', plaster: ['#dfd9c8', '#d4cebc', '#e4dece'], stone: '#76786a', roof: '#5a4a2a', ridge: '#6a624a', banner: ['#46683a', '#c8a858'], wallPlaster: '#dfd9c8' },
  coast:     { wood: '#6e6052', woodDark: '#484038', plaster: ['#f0ece4', '#e6e6e0', '#dce6ea'], stone: '#8e9498', roof: '#2a8a9a', ridge: '#5898a4', banner: ['#224a7a', '#dce8ee'], wallPlaster: '#eaeef0' },
  frost:     { wood: '#483628', woodDark: '#2e221a', plaster: ['#ece8e0', '#e2e0da', '#f2f0ec'], stone: '#72767c', roof: '#465872', ridge: '#b8c4d0', banner: ['#345680', '#e0e8f0'], wallPlaster: '#e6eaee' },
  dunes:     { wood: '#8e643c', woodDark: '#624224', plaster: ['#dfc296', '#d4b282', '#e5cca2'], stone: '#c09c6a', roof: '#c46c3e', ridge: '#b87a4a', banner: ['#b84a32', '#35608a'], wallPlaster: '#e2c89c' },
  amberwood: { wood: '#784426', woodDark: '#4e2816', plaster: ['#efe2cc', '#e6d4b8', '#f4ead8'], stone: '#8c7e70', roof: '#8a3a1e', ridge: '#b86a3a', banner: ['#c46e24', '#9a2c1c'], wallPlaster: '#efe2cc' },
  glasswind: { wood: '#7a7468', woodDark: '#4e4c48', plaster: ['#eaeeec', '#dfe6e4', '#f2f4f2'], stone: '#98a2a6', roof: '#6a7a8a', ridge: '#9eb2be', banner: ['#467e96', '#eef4f6'], wallPlaster: '#eaeeec' },
  caldera:   { wood: '#362e2c', woodDark: '#201a18', plaster: ['#c8c0b8', '#bab2aa', '#d4ccc4'], stone: '#443e3c', roof: '#342828', ridge: '#524848', banner: ['#b8281c', '#2a2424'], wallPlaster: '#c6beb6' },
  ruins:     { wood: '#685438', woodDark: '#483a28', plaster: ['#e0d6be', '#d6cbb0', '#e8e0cc'], stone: '#848070', roof: '#5a4a3a', ridge: '#a88c48', banner: ['#b08836', '#4a5a3c'], wallPlaster: '#e0d6be' },
  duskbloom: { wood: '#50384a', woodDark: '#2e202c', plaster: ['#e4dce8', '#d8cee0', '#ece6f0'], stone: '#686478', roof: '#6a3a5a', ridge: '#8c6a98', banner: ['#5c347a', '#dcd0ea'], wallPlaster: '#e4dce8' },
  emerald:   { wood: '#6a4c30', woodDark: '#443220', plaster: ['#ece8dc', '#e2ded0', '#f2efe4'], stone: '#848a80', roof: '#3f6e3a', ridge: '#6c8a60', banner: ['#2e6438', '#d4b254'], wallPlaster: '#ece8dc' },
};
const themeFor = t => {
  const base = REGIONAL_THEMES[t?.region] ?? REGIONAL_THEMES.plains;
  return t?.roof ? { ...base, roof: t.roof } : base;
};

/** Sample the lowest terrain height across a rotated rectangular footprint (4 corners + 4 edge midpoints + center). */
function footprintMinY(land, x, z, ry, w, d) {
  const c = Math.cos(ry), s = Math.sin(ry), hw = w * 0.5, hd = d * 0.5;
  let minY = land.heightAt(x, z);
  const pts = [[-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd], [0, -hd], [0, hd], [-hw, 0], [hw, 0]];
  for (let i = 0; i < pts.length; i++) {
    const lx = pts[i][0], lz = pts[i][1];
    const h = land.heightAt(x + lx * c + lz * s, z - lx * s + lz * c);
    if (h < minY) minY = h;
  }
  return minY;
}

/** Add a grounded stone foundation plinth from minCornerY - 1.5 m up to y + topOffset so nothing floats on sloped hills. */
function addFoundation(B, land, x, y, z, ry, w, d, topOffset = 0.04, color = '#9a948a') {
  const minY = footprintMinY(land, x, z, ry, w, d);
  const topY = y + topOffset;
  const botY = minY - 1.5;
  const h = Math.max(0.6, topY - botY);
  B.add('stone', place(box(w, h, d), x, botY + h * 0.5, z, ry), color, 2.8);
}

/** Visible grounded stone steps from building front threshold down to sloped terrain (aligned with Interiors.ts). */
function addApproachSteps(B, land, x, y, z, ry, frontDist, width = 1.7, color = '#9a948a') {
  const sin = Math.sin(ry), cos = Math.cos(ry);
  const fx = x + sin * (frontDist + 1.1), fz = z + cos * (frontDist + 1.1);
  const groundY = land.heightAt(fx, fz);
  const drop = y - groundY;
  if (drop < 0.28) return;
  const steps = Math.min(6, Math.max(2, Math.ceil(drop / 0.28)));
  for (let i = 0; i < steps; i++) {
    const dist = frontDist + 0.35 + i * 0.38;
    const sx = x + sin * dist, sz = z + cos * dist;
    const stepTop = y - (drop * (i + 0.6)) / steps;
    const stepBot = land.heightAt(sx, sz) - 0.6;
    const sh = Math.max(0.28, stepTop - stepBot);
    B.add('stone', place(box(width, sh, 0.42), sx, stepBot + sh * 0.5, sz, ry), color, 2.0);
  }
}

/** Tall regional clan banner post with grounded stone footing (extends 1.2 m below terrain). */
function bannerPost(B, land, x, z, ry, theme, col = null) {
  const y = land.heightAt(x, z);
  const [c1, c2] = theme.banner;
  B.add('stone', place(cyl(0.32, 0.42, 1.5, 8), x, y - 0.45, z), theme.stone, 2);
  B.add('wood', place(cyl(0.08, 0.1, 4.6, 8), x, y + 2.2, z), theme.woodDark, 2);
  const P = local(x, y, z, ry);
  B.add('wood', P(box(1.15, 0.08, 0.08), 0.52, 4.25, 0), theme.woodDark, 2);
  B.add('plaster', P(box(0.95, 1.85, 0.04), 0.54, 3.28, 0), c1, 2);
  B.add('plaster', P(box(0.95, 0.36, 0.05), 0.54, 3.65, 0), c2, 2);
  if (col) col.circle(x, z, 0.24, y + 4.4, { noClimb: true });
}

/** Add biome-distinctive courtyard & plaza props (fishing racks, fire braziers, shade canopies, clan banners, obelisks). */
function addRegionalAccents(B, land, col, fireAt, t, theme, walled, r, clearOfStreets, clearOfHouses) {
  const [tx, tz] = t.p, reg = t.region, pr = walled ? 21.5 : 14.5;
  // Flanking regional clan banners at the plaza or town gates
  const bannerAngles = walled ? [0.22, -0.22, Math.PI * 0.5 + 0.22, Math.PI + 0.22, Math.PI * 1.5 + 0.22] : [Math.PI * 0.35, Math.PI * 0.65, Math.PI * 1.35];
  for (const a of bannerAngles) {
    const bx = tx + Math.cos(a) * (pr + 1.4), bz = tz + Math.sin(a) * (pr + 1.4);
    bannerPost(B, land, bx, bz, Math.atan2(tx - bx, tz - bz), theme, col);
  }
  // Coastal (Tidewatch): weathered sea-timber fishing-net drying racks & coiled rope crates
  if (reg === 'coast') {
    for (let i = 0; i < 3; i++) {
      const a = 0.85 + i * 2.1, d = pr + 3.5;
      const rx = tx + Math.cos(a) * d, rz = tz + Math.sin(a) * d;
      if (!clearOfStreets(rx, rz, 2.4) || !clearOfHouses(rx, rz, 2.4)) continue;
      const ry = land.heightAt(rx, rz), yaw = Math.atan2(tx - rx, tz - rz);
      addFoundation(B, land, rx, ry, rz, yaw, 3.6, 1.4, 0.05, theme.stone);
      const P = local(rx, ry, rz, yaw);
      for (const sx of [-1.5, 1.5]) {
        B.add('wood', P(cyl(0.08, 0.1, 2.8, 7), sx, 1.2, 0.35, 0, -0.18), theme.wood, 2);
        B.add('wood', P(cyl(0.08, 0.1, 2.8, 7), sx, 1.2, -0.35, 0, 0.18), theme.wood, 2);
      }
      B.add('wood', P(box(3.5, 0.1, 0.1), 0, 2.42, 0), theme.woodDark, 2);
      B.add('plaster', P(box(2.7, 1.75, 0.05), 0, 1.48, 0.08, 0, 0.08), '#c8bfa8', 1.5); // draped fishing net
      B.add('wood', P(cyl(0.32, 0.32, 0.65, 10), 1.9, 0.34, 0.2), theme.wood, 2); // coastal barrel
      col.box(rx, rz, yaw, 1.7, 0.6, ry + 2.5, { noClimb: true });
    }
  }
  // Frost (Rimeholt, Yukigakure, Shimokita) & Caldera (Hinomura): warm glowing iron/basalt fire braziers
  if (reg === 'frost' || reg === 'caldera') {
    const count = walled ? 4 : 3;
    const tint = reg === 'caldera' ? [1.0, 0.25, 0.04] : [1.0, 0.48, 0.12];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + 0.42, d = pr - 1.2;
      const bx = tx + Math.cos(a) * d, bz = tz + Math.sin(a) * d, by = land.heightAt(bx, bz);
      addFoundation(B, land, bx, by, bz, 0, 1.5, 1.5, 0.12, theme.stone);
      B.add('stone', place(cyl(0.55, 0.72, 0.85, 8), bx, by + 0.42, bz), reg === 'caldera' ? '#322c2a' : '#646870', 2);
      B.add('roof', place(cyl(0.68, 0.42, 0.42, 8), bx, by + 1.05, bz), '#2a2626', 1.5); // forged iron bowl
      B.add('shoji', place(cyl(0.46, 0.34, 0.14, 8), bx, by + 1.26, bz), '#ff7828', 0); // glowing embers
      fireAt(bx, by + 1.48, bz, tint);
      col.circle(bx, bz, 0.75, by + 1.35, { noClimb: true });
    }
  }
  // Desert (Oasis of Sahl, Qadim, Sunahara): woven bazaar shade awnings & terracotta water jars
  if (reg === 'dunes') {
    for (let i = 0; i < 3; i++) {
      const a = 1.05 + i * 2.05, d = pr + 1.8;
      const sx = tx + Math.cos(a) * d, sz = tz + Math.sin(a) * d;
      if (!clearOfHouses(sx, sz, 2.8)) continue;
      const sy = land.heightAt(sx, sz), yaw = Math.atan2(tx - sx, tz - sz);
      addFoundation(B, land, sx, sy, sz, yaw, 4.2, 3.2, 0.05, theme.stone);
      const P = local(sx, sy, sz, yaw);
      for (const px of [-1.8, 1.8]) for (const pz of [-1.2, 1.2]) B.add('wood', P(cyl(0.08, 0.09, 2.8, 7), px, 1.4, pz), theme.wood, 2);
      B.add('lacquer', P(box(4.2, 0.08, 3.0), 0, 2.75, 0, 0, -0.08), i % 2 ? theme.banner[0] : theme.banner[1], 2);
      for (const jx of [-1.1, -0.5, 1.2]) B.add('lacquer', P(cyl(0.24, 0.18, 0.68, 9), jx, 0.34, 0.5), '#b85c34', 1.5); // terracotta jars
      col.box(sx, sz, yaw, 2.0, 1.4, sy + 2.8, { noClimb: true });
    }
  }
  // Ruins (Furuhashi): bronze-collared ancient obelisks around plaza
  if (reg === 'ruins') {
    for (let i = 0; i < 3; i++) {
      const a = 0.9 + i * 2.1, d = pr + 1.5;
      const ox = tx + Math.cos(a) * d, oz = tz + Math.sin(a) * d, oy = land.heightAt(ox, oz);
      addFoundation(B, land, ox, oy, oz, a, 1.6, 1.6, 0.15, theme.stone);
      B.add('stone', place(box(0.85, 3.6, 0.85), ox, oy + 1.8, oz, a), theme.stone, 2);
      B.add('roof', place(box(1.02, 0.24, 1.02), ox, oy + 2.5, oz, a), '#a88c48', 1.2);
      col.circle(ox, oz, 0.65, oy + 3.6, { noClimb: true });
    }
  }
  // Amberwood / Duskbloom / Plains / Emerald / Glasswind / Marches: stacked cedar firewood / lumber racks
  if (reg === 'amberwood' || reg === 'plains' || reg === 'emerald' || reg === 'marches' || reg === 'duskbloom' || reg === 'glasswind') {
    const a = 1.6 + r() * 0.6, d = pr + 2.4;
    const lx = tx + Math.cos(a) * d, lz = tz + Math.sin(a) * d;
    if (clearOfStreets(lx, lz, 2.0) && clearOfHouses(lx, lz, 2.0)) {
      const ly = land.heightAt(lx, lz), yaw = Math.atan2(tx - lx, tz - lz);
      addFoundation(B, land, lx, ly, lz, yaw, 2.8, 1.3, 0.04, theme.stone);
      const P = local(lx, ly, lz, yaw);
      for (const sx of [-1.2, 1.2]) B.add('wood', P(box(0.14, 1.4, 0.14), sx, 0.7, 0), theme.woodDark, 2);
      for (let row = 0; row < 3; row++) B.add('wood', P(cyl(0.14, 0.14, 2.2, 7), 0, 0.22 + row * 0.26, 0, 0, 0, Math.PI / 2), theme.wood, 2);
      B.add('roof', P(box(2.8, 0.1, 1.3), 0, 1.42, 0, 0, -0.15), theme.roof, 1.5);
      col.box(lx, lz, yaw, 1.4, 0.65, ly + 1.5, { noClimb: true });
    }
  }
}

function roofWithRidge(B, x, y, z, ry, w, d, rise, over, lift, color = '#ffffff', ridgeColor = '#9aa0a8') {
  const top = hipRoof(w, d, rise, over, lift);
  const under = hipRoof(w, d, rise, over, lift); under.translate(0, -0.22, 0);
  B.add('roof', place(top, x, y, z, ry), color, 0);
  B.add('wood', place(under, x, y, z, ry), '#4a3424', 0);
  const len = top.userData.ridge + 0.6, along = top.userData.swap ? ry + Math.PI / 2 : ry;
  B.add('roof', place(box(len, 0.35, 0.45), x, y + rise + 0.1, z, along), ridgeColor, 1.2);
  // Onigawara demon-tile ridge caps at both gable ends
  for (const s of [-1, 1]) {
    B.add('roof', place(box(0.54, 0.68, 0.54), x + Math.cos(along) * s * len / 2, y + rise + 0.28, z - Math.sin(along) * s * len / 2, along), ridgeColor, 1);
  }
}

/**
 * 1-Ken (1.8m x 1.8m) Sengoku & Shinto Modular Building Kit:
 * Assembles Foundation_Ishigaki, Pillar_Hashira, Wall_Shikkui, Wall_Shoji, and Roof_Irimoya.
 */
export function buildKenModule(B, x, y, z, ry, baysX = 4, baysZ = 3, r = () => 0.5, kind = 'house') {
  return house(B, x, y, z, ry, baysX * KEN, baysZ * KEN, 2 * KEN, r, kind);
}

function house(B, x, y, z, ry, w, d, h, r, kind = 'house', theme = null) {
  const T = theme ?? REGIONAL_THEMES.plains;
  const cos = Math.cos(ry), sin = Math.sin(ry);
  const L = (lx, ly, lz) => [x + lx * cos + lz * sin, y + ly, z - lx * sin + lz * cos]; // local -> world
  const P = (geo, lx, ly, lz, rot = 0) => { const [px, py, pz] = L(lx, ly, lz); return place(geo, px, py, pz, ry + rot); };
  const base = 0.9, storehouse = kind === 'kura';
  B.add('stone', P(box(w + 0.9, 1.4, d + 0.9), 0, base - 0.7, 0), T.stone);
  B.add('wood', P(box(w + 0.3, 0.16, d + 0.3), 0, base, 0), T.wood);
  B.add('plaster', P(box(w, h, d), 0, base + h / 2, 0), storehouse ? '#f4f0e8' : T.plaster[Math.floor(r() * T.plaster.length)]);
  if (storehouse) B.add('plaster', P(box(w + 0.06, h * 0.32, d + 0.06), 0, base + h * 0.16, 0), '#3a3a40'); // dark lower band
  // timber frame: posts and horizontal beams (nuki)
  const posts = Math.max(2, Math.round(w / 2.2));
  for (let i = 0; i <= posts; i++) for (const sz of [-1, 1]) B.add('wood', P(box(0.26, h + 0.05, 0.26), -w / 2 + (i / posts) * w, base + h / 2, sz * d / 2), T.woodDark);
  for (const sx of [-1, 1]) B.add('wood', P(box(0.26, h + 0.05, 0.26), sx * w / 2, base + h / 2, 0), T.woodDark);
  if (!storehouse) for (const yy of [0.45, h * 0.58, h - 0.12]) {
    B.add('wood', P(box(w + 0.3, 0.18, 0.12), 0, base + yy, d / 2 + 0.04), T.woodDark);
    B.add('wood', P(box(w + 0.3, 0.18, 0.12), 0, base + yy, -d / 2 - 0.04), T.woodDark);
    B.add('wood', P(box(0.12, 0.18, d + 0.3), w / 2 + 0.04, base + yy, 0), T.woodDark);
    B.add('wood', P(box(0.12, 0.18, d + 0.3), -w / 2 - 0.04, base + yy, 0), T.woodDark);
  }
  // shoji windows + door on the front, some on the sides
  if (!storehouse) {
    const n = Math.max(2, Math.floor(w / 1.5));
    for (let i = 0; i < n; i++) {
      const lx = -w / 2 + (i + 0.5) * (w / n);
      if (Math.abs(lx) < 0.8) { B.add('wood', P(box(1.3, 2.1, 0.1), 0, base + 1.05, d / 2 + 0.06), T.woodDark); continue; }
      B.add('shoji', P(box(w / n - 0.35, h * 0.38, 0.06), lx, base + h * 0.36, d / 2 + 0.05), '#ffffff', 0);
    }
    for (const sx of [-1, 1]) B.add('shoji', P(box(0.06, h * 0.32, d * 0.5), sx * (w / 2 + 0.05), base + h * 0.4, 0), '#ffffff', 0);
    // engawa veranda with posts holding the eave
    B.add('wood', P(box(w + 0.3, 0.14, 1.3), 0, base - 0.05, d / 2 + 0.75), T.wood);
    for (let i = 0; i <= 3; i++) B.add('wood', P(box(0.2, h, 0.2), -w / 2 + (i / 3) * w, base + h / 2, d / 2 + 1.25), T.woodDark);
    // Optional regional noren curtain over doorway
    if (theme) B.add('plaster', P(box(1.45, 0.62, 0.05), 0, base + 2.05, d / 2 + 1.28), T.banner[0], 2);
  } else B.add('wood', P(box(1.4, 2.0, 0.14), 0, base + 1.0, d / 2 + 0.06), '#2a2a2e');
  // roof(s)
  const two = kind === 'two';
  const roofCol = theme ? T.roof : '#ffffff';
  const [rx, ry2, rz] = L(0, base + h, 0);
  if (two) {
    roofWithRidge(B, rx, ry2, rz, ry, w, d, Math.min(w, d) * 0.12, 1.3, 0.35, roofCol, T.ridge);
    const w2 = w * 0.62, d2 = d * 0.62, h2 = h * 0.7;
    B.add('plaster', P(box(w2, h2 + 0.6, d2), 0, base + h + h2 / 2 + 0.2, 0), T.plaster[0]);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add('wood', P(box(0.22, h2 + 0.6, 0.22), sx * w2 / 2, base + h + h2 / 2 + 0.2, sz * d2 / 2), T.woodDark);
    B.add('shoji', P(box(w2 * 0.7, h2 * 0.4, 0.06), 0, base + h + h2 * 0.55, d2 / 2 + 0.05), '#ffffff', 0);
    const [tx, ty, tz] = L(0, base + h + h2 + 0.5, 0);
    roofWithRidge(B, tx, ty, tz, ry, w2, d2, Math.min(w2, d2) * 0.45, 1.2, 0.45, roofCol, T.ridge);
  } else roofWithRidge(B, rx, ry2, rz, ry, w, d, Math.min(w, d) * (storehouse ? 0.35 : 0.42), storehouse ? 0.6 : 1.15, storehouse ? 0.15 : 0.45, roofCol, T.ridge);
}

/** Biome-specific & multi-layout procedural houses (desert mudbrick, snow alpine lodge, volcanic forge-house, coastal sea-house, marsh stilt-house, L-shaped wing). */
function biomeHouse(B, x, y, z, ry, w, d, h, r, kind, arch, roofColor, theme = null) {
  const T = theme ?? REGIONAL_THEMES.plains;
  const cos = Math.cos(ry), sin = Math.sin(ry);
  const L = (lx, ly, lz) => [x + lx * cos + lz * sin, y + ly, z - lx * sin + lz * cos];
  const P = (geo, lx, ly, lz, rot = 0) => { const [px, py, pz] = L(lx, ly, lz); return place(geo, px, py, pz, ry + rot); };
  const base = 0.7;

  if (arch === 'desert') {
    const sand = T.plaster[Math.floor(r() * T.plaster.length)];
    const trim = T.wood;
    const awning = [T.banner[0], T.banner[1], '#c4862e'][Math.floor(r() * 3)];
    B.add('stone', P(box(w + 0.5, 1.1, d + 0.5), 0, base - 0.55, 0), T.stone);
    B.add('plaster', P(box(w, h, d), 0, base + h / 2, 0), sand);
    // Rooftop stepped parapet walls & jutting cedar roof rafters
    const ph = 0.65;
    B.add('plaster', P(box(w + 0.16, ph, 0.32), 0, base + h + ph / 2, d / 2 - 0.1), sand);
    B.add('plaster', P(box(w + 0.16, ph, 0.32), 0, base + h + ph / 2, -d / 2 + 0.1), sand);
    B.add('plaster', P(box(0.32, ph, d), w / 2 - 0.1, base + h + ph / 2, 0), sand);
    B.add('plaster', P(box(0.32, ph, d), -w / 2 + 0.1, base + h + ph / 2, 0), sand);
    for (let i = -2; i <= 2; i++) B.add('wood', P(box(0.18, 0.18, d + 0.9), i * (w * 0.2), base + h - 0.22, 0), trim);
    // Dark recessed doorway + woven shade awning supported by poles
    B.add('wood', P(box(1.4, 2.2, 0.18), 0, base + 1.1, d / 2 + 0.04), '#482e1a');
    B.add('lacquer', P(box(w * 0.62, 0.14, 1.8), 0, base + 2.45, d / 2 + 0.95), awning);
    for (const s of [-1, 1]) B.add('wood', P(box(0.14, 2.5, 0.14), s * (w * 0.29), base + 1.25, d / 2 + 1.75), trim);
    // Optional second rooftop alcove tower on larger desert homes
    if (kind === 'two' || w > 9.5) {
      const w2 = w * 0.48, d2 = d * 0.52, h2 = h * 0.68;
      B.add('plaster', P(box(w2, h2, d2), -w * 0.18, base + h + h2 / 2, -d * 0.12), sand);
      B.add('wood', P(box(w2 + 0.3, 0.16, d2 + 0.3), -w * 0.18, base + h + h2 + 0.06, -d * 0.12), trim);
    }
    return;
  }

  if (arch === 'snow') {
    const timber = T.wood, plaster = T.plaster[0];
    B.add('stone', P(box(w + 1.0, 1.5, d + 1.0), 0, base - 0.6, 0), T.stone);
    B.add('wood', P(box(w, h, d), 0, base + h / 2, 0), timber);
    B.add('plaster', P(box(w - 0.4, h * 0.52, d + 0.06), 0, base + h * 0.56, 0), plaster);
    B.add('wood', P(box(1.4, 2.1, 0.14), 0, base + 1.05, d / 2 + 0.06), T.woodDark);
    B.add('shoji', P(box(w * 0.28, h * 0.32, 0.08), -w * 0.26, base + h * 0.52, d / 2 + 0.06), '#fff4d8', 0);
    B.add('shoji', P(box(w * 0.28, h * 0.32, 0.08), w * 0.26, base + h * 0.52, d / 2 + 0.06), '#fff4d8', 0);
    // Steeply pitched dark-slate alpine roof + thick snow cap + heavy stone chimney
    const [rx, ry2, rz] = L(0, base + h, 0);
    const rise = Math.min(w, d) * 0.68;
    roofWithRidge(B, rx, ry2, rz, ry, w, d, rise, 1.35, 0.4, roofColor || T.roof, T.ridge);
    roofWithRidge(B, rx, ry2 + 0.22, rz, ry, w * 0.94, d * 0.94, rise * 0.96, 1.15, 0.35, '#eef5fb', '#d6e2ec');
    B.add('stone', P(box(1.05, h + rise * 0.98, 1.05), w * 0.28, base + (h + rise * 0.98) * 0.5, -d * 0.2), '#5e6268');
    return;
  }

  if (arch === 'volcanic') {
    // Forged dark-iron roof trim + heavy basalt masonry lower wall + ember forge chimney
    B.add('stone', P(box(w + 0.9, 1.5, d + 0.9), 0, base - 0.6, 0), T.stone);
    B.add('stone', P(box(w + 0.12, h * 0.46, d + 0.12), 0, base + h * 0.23, 0), '#3a3432');
    B.add('plaster', P(box(w, h * 0.58, d), 0, base + h * 0.72, 0), T.plaster[0]);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add('wood', P(box(0.28, h + 0.1, 0.28), sx * w / 2, base + h / 2, sz * d / 2), T.woodDark);
    B.add('wood', P(box(1.45, 2.15, 0.16), 0, base + 1.08, d / 2 + 0.08), '#221c1a');
    B.add('shoji', P(box(w * 0.25, h * 0.28, 0.08), -w * 0.28, base + h * 0.66, d / 2 + 0.06), '#ffb868', 0);
    B.add('shoji', P(box(w * 0.25, h * 0.28, 0.08), w * 0.28, base + h * 0.66, d / 2 + 0.06), '#ffb868', 0);
    B.add('plaster', P(box(1.1, 0.85, 0.05), w * 0.34, base + 1.75, d / 2 + 0.12), T.banner[0], 2); // forge banner
    const [rx, ry2, rz] = L(0, base + h, 0);
    roofWithRidge(B, rx, ry2, rz, ry, w, d, Math.min(w, d) * 0.42, 1.1, 0.25, roofColor || T.roof, '#262224');
    B.add('stone', P(box(0.9, h + 2.4, 0.9), -w * 0.3, base + (h + 2.4) * 0.5, -d * 0.22), '#36302e');
    return;
  }

  if (arch === 'coastal') {
    // Weathered sea-timber + indigo pennant/awning + raised deck porch
    house(B, x, y, z, ry, w, d, h, r, kind === 'wing' ? 'house' : kind, T);
    B.add('plaster', P(box(w * 0.52, 0.08, 1.5), 0, base + 2.35, d / 2 + 0.9, 0), T.banner[0], 2); // indigo sea awning
    return;
  }

  if (arch === 'marsh') {
    // Raised marsh timber deck & corner stilt pilings
    house(B, x, y + 0.45, z, ry, w, d, h, r, kind === 'wing' ? 'house' : kind, T);
    for (const sx of [-1, 0, 1]) for (const sz of [-1, 1]) {
      B.add('wood', P(cyl(0.16, 0.18, 1.4, 7), sx * (w * 0.46), 0.1, sz * (d * 0.46)), T.woodDark, 2);
    }
    return;
  }

  if (kind === 'wing') {
    // L-shaped farmhouse / mountain lodge with main hall + perpendicular wing
    house(B, x, y, z, ry, w, d * 0.72, h, r, 'house', T);
    const [wx, wy, wz] = L(w * 0.24, 0, d * 0.42);
    house(B, wx, wy, wz, ry + Math.PI / 2, d * 0.78, w * 0.46, h * 0.92, r, 'house', T);
    return;
  }

  // Standard or custom-roof-tinted house with full regional palette
  house(B, x, y, z, ry, w, d, h, r, kind, T);
}


// Prototype stamping: a house / lantern / tree is built once per variant at the origin, merged per
// material, then copied into place with one matrix per material instead of ~45 small parts each.
const PROTO = new Map();
function stamp(B, key, build, x, y, z, ry) {
  if (!PROTO.has(key)) { const P = new Buckets(); build(P); PROTO.set(key, Object.fromEntries(Object.entries(P.b).map(([k, list]) => [k, mergeGeometries(list)]))); }
  const m = _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(1, 1, 1));
  for (const [k, g] of Object.entries(PROTO.get(key))) (B.b[k] ??= []).push(g.clone().applyMatrix4(m));
}
const snap = (v, step) => Math.round(v / step) * step;

function torii(B, x, y, z, ry, s = 1, col = null) {
  if (col) for (const sx of [-1, 1]) col.circle(x + sx * 2.6 * Math.cos(ry) * s, z - sx * 2.6 * Math.sin(ry) * s, 0.45 * s, y + 7.5 * s, { noClimb: true });
  const cos = Math.cos(ry), sin = Math.sin(ry), P = (geo, lx, ly) => place(geo, x + lx * cos * s, y + ly * s, z - lx * sin * s, ry);
  for (const sx of [-1, 1]) {
    B.add('lacquer', P(cyl(0.32 * s, 0.38 * s, 7 * s, 14), sx * 2.6, 3.5));
    B.add('stone', P(cyl(0.5 * s, 0.58 * s, 2.1 * s, 14), sx * 2.6, -0.45), '#3a3a3a'); // deep grounded footing
  }
  B.add('lacquer', P(box(6.4 * s, 0.4 * s, 0.4 * s), 0, 5.6));
  B.add('lacquer', P(box(8.2 * s, 0.5 * s, 0.6 * s), 0, 6.9));
  B.add('roof', P(box(8.6 * s, 0.3 * s, 0.8 * s), 0, 7.3), '#2a2a2e', 1);
  B.add('lacquer', P(box(0.3 * s, 1.3 * s, 0.3 * s), 0, 6.25));
}
function lantern(B, x, y, z, ry = 0) { // tōrō stone lantern; the firebox glows at night
  B.add('stone', place(cyl(0.45, 0.58, 0.85, 8), x, y - 0.12, z), '#8a8680'); // grounded stone footing
  B.add('stone', place(cyl(0.16, 0.2, 1.2, 8), x, y + 0.9, z), '#8a8680');
  B.add('stone', place(box(0.7, 0.14, 0.7), x, y + 1.55, z, ry), '#8a8680');
  B.add('shoji', place(box(0.46, 0.46, 0.46), x, y + 1.85, z, ry), '#ffe0a0', 0);
  B.add('stone', place(new THREE.ConeGeometry(0.62, 0.45, 4), x, y + 2.3, z, ry + Math.PI / 4), '#7a7670');
  B.add('stone', place(new THREE.SphereGeometry(0.12, 8, 6), x, y + 2.6, z), '#7a7670');
}
function sakura(B, x, y, z, r) {
  const h = 3 + r() * 2;
  const trunk = cyl(0.14, 0.3, h, 7); trunk.translate(0, h / 2, 0);
  B.add('wood', place(trunk, x, y, z, 0, (r() - 0.5) * 0.3, (r() - 0.5) * 0.3), '#4a3228');
  for (let i = 0; i < 6; i++) {
    const g = new THREE.IcosahedronGeometry(1 + r() * 0.9, 1); g.scale(1, 0.7, 1);
    B.add('blossom', place(g, x + (r() - 0.5) * 3, y + h + (r() - 0.3) * 1.4, z + (r() - 0.5) * 3), ['#f4b8cc', '#f8c8d8', '#eaa0b8'][i % 3], 0, 0.15);
  }
}
// local-space builder helper: parts given in the object's own frame (front = +z), placed at (x, y, z) turned by ry
const local = (x, y, z, ry) => { const c = Math.cos(ry), s = Math.sin(ry); return (geo, lx, ly, lz, rot = 0, rx = 0, rz = 0) => place(geo, x + lx * c + lz * s, y + ly, z - lx * s + lz * c, ry + rot, rx, rz); };

// Door leaves: Shoji / Fusuma sliding panels slide 1.2m along their rail tangent vector T_door (or swing for heavy kura doors).
const DOOR_CLOSE_DIST = 14, DOOR_SWING = 1.75, SHOJI_SLIDE_M = 1.2; // m from player before auto-shut; swing radians; 1.2m rail slide
const LEAF_GEO = new THREE.BoxGeometry(0.62, 2.08, 0.07).translate(0.31, 1.04, 0);
let _leafMat = null;
const leafMaterial = () => (_leafMat ??= new THREE.MeshStandardMaterial({ map: buildingTexture('wood').map, color: '#b8a898', roughness: 0.8 }));
const _lm = new THREE.Matrix4(), _lr = new THREE.Matrix4();
function setLeaves(d) {
  const s = d.open * d.open * (3 - 2 * d.open); // smoothstep 0..1
  if (d.kind !== 'kura') {
    // Interactive Sliding Shoji & Fusuma Doors: slide 1.2m (0.6m per panel) along rail tangent vector T_door
    const slide = s * (SHOJI_SLIDE_M * 0.5);
    d.im.setMatrixAt(d.i, _lm.copy(d.L).multiply(_lr.makeTranslation(-slide, 0, 0)));
    d.im.setMatrixAt(d.i + 1, _lm.copy(d.R).multiply(_lr.makeRotationY(Math.PI)).multiply(_lr.makeTranslation(-slide, 0, 0)));
  } else {
    const e = s * DOOR_SWING;
    d.im.setMatrixAt(d.i, _lm.copy(d.L).multiply(_lr.makeRotationY(-e)));
    d.im.setMatrixAt(d.i + 1, _lm.copy(d.R).multiply(_lr.makeRotationY(Math.PI + e)));
  }
}

// Market stall (ichi): four posts, a plank counter, a regional cloth awning, crates and rice bales. Front faces +z.
function stall(B, x, y, z, ry, theme = null) {
  const P = local(x, y, z, ry);
  const [c1, c2] = theme?.banner ?? ['#34457a', '#e8e0cc'];
  const timber = theme?.woodDark ?? '#5a3e28', plank = theme?.wood ?? '#8a6a4a';
  for (const sx of [-1.6, 1.6]) for (const sz of [-1, 1]) B.add('wood', P(box(0.16, 3.2, 0.16), sx, 1.0, sz), timber);
  B.add('wood', P(box(3.4, 0.12, 0.9), 0, 1.0, 0.8), plank); // counter
  B.add('wood', P(box(3.4, 0.9, 0.08), 0, 0.5, 1.2), plank);
  B.add('plaster', P(box(3.8, 0.06, 2.8), 0, 2.72, 0.1, 0, -0.18), c1); // cloth awning, sloping to the front
  for (let i = 0; i < 4; i++) B.add('plaster', P(box(0.8, 0.5, 0.04), -1.35 + i * 0.9, 2.35, 1.42), i % 2 ? c1 : c2); // noren flaps
  for (const [cx, cz, c] of [[-1.1, -0.5, '#7a5a3a'], [0.9, -0.6, '#6a4a2a'], [0.2, -0.7, '#8a6a4a']]) B.add('wood', P(box(0.6, 0.5, 0.5), cx, 0.25, cz), c);
  for (const k of [-0.9, 0, 0.9]) B.add('wood', P(cyl(0.2, 0.2, 0.55, 10), k, 1.28, 0.85, 0, 0, Math.PI / 2), '#c8b070'); // rice bales / goods
}

// Stable (umaya): open timber shed with a board roof, three stalls, a water trough and hay. Front faces +z.
function stable(B, x, y, z, ry) {
  const P = local(x, y, z, ry), W = 9, D = 4.6, H = 2.8;
  B.add('stone', P(box(W + 0.6, 0.9, D + 0.6), 0, -0.15, 0), '#8a8478');
  B.add('wood', P(box(W, 0.1, D), 0, 0.33, 0), '#8a6a4a');
  for (let i = 0; i <= 3; i++) for (const sz of [-1, 1]) B.add('wood', P(box(0.22, H + (sz < 0 ? 0.7 : 0), 0.22), -W / 2 + i * W / 3, (H + (sz < 0 ? 0.7 : 0)) / 2 + 0.3, sz * D / 2), '#5a3e28');
  B.add('wood', P(box(W + 0.2, 0.2, 0.2), 0, H + 0.3, D / 2), '#4a3424'); B.add('wood', P(box(W + 0.2, 0.2, 0.2), 0, H + 1.0, -D / 2), '#4a3424');
  const slope = Math.atan2(0.7, D), len = Math.hypot(D, 0.7) + 1.2;
  B.add('wood', P(box(W + 1.2, 0.12, len), 0, H + 0.75, 0, 0, -slope), '#6a5440'); // board roof (itabuki), shedding to the front
  B.add('wood', P(box(W, 1.6, 0.1), 0, 1.1, -D / 2 + 0.05), '#6a4a30'); // back wall
  for (let i = 1; i < 3; i++) B.add('wood', P(box(0.1, 1.2, D - 0.6), -W / 2 + i * W / 3, 0.9, -0.2), '#6a4a30'); // stall dividers
  B.add('wood', P(box(W - 0.4, 0.12, 0.12), 0, 1.1, D / 2 - 0.1), '#5a3e28'); // front rail
  B.add('wood', P(box(1.6, 0.65, 0.5), W / 2 + 1.4, 0.08, 1.2), '#5a3e28'); // water trough (grounded base)
  B.add('plaster', P(box(1.4, 0.05, 0.36), W / 2 + 1.4, 0.4, 1.2), '#3a6a8a');
  for (const [hx, hz] of [[-W / 2 - 1.2, 0.8], [-W / 2 - 1.3, -0.6]]) B.add('wood', P(box(1.1, 0.9, 0.8), hx, 0.25, hz), '#c8a860'); // hay (grounded)
}

// Stable hamlet (no walls): the stable at the back, a fenced paddock in front of it (gate on the far side) where the
// horses stand, three small houses and a well round it. Local frame: front = +z, turned by ry about (x, z).
// Returns the stable record for main.ts: stablehand spot and horse spots (world x, z, facing).
function hamlet(B, col, land, pre, h, x, z, ry, r, solid, stampSolid) {
  const c = Math.cos(ry), s = Math.sin(ry), W = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  const y0 = land.heightAt(x, z);
  const regId = land.regionAt?.(x, z)?.id ?? 'plains';
  const theme = REGIONAL_THEMES[regId] ?? REGIONAL_THEMES.plains;
  const [sx, sz] = W(0, -9), sy = land.heightAt(sx, sz);
  addFoundation(B, land, sx, sy, sz, ry, 10.2, 5.6, 0.18, theme.stone);
  stamp(B, 'stable', P => stable(P, 0, 0, 0, 0), sx, sy, sz, ry); stampSolid('stable', sx, sy, sz, ry); // (an open shed: its posts, walls and stalls)
  // paddock fence: posts every ~2 m grounded into terrain, two slope-following rails; a 3.4 m gate gap in the front side
  const PX = 7.5, PZ0 = -5.6, PZ1 = 6, rail = (ax, az, bx, bz) => {
    const len = Math.hypot(bx - ax, bz - az), a = Math.atan2(bx - ax, bz - az);
    const [wax, waz] = W(ax, az), [wbx, wbz] = W(bx, bz), [mx, mz] = W((ax + bx) / 2, (az + bz) / 2);
    const yA = land.heightAt(wax, waz), yB = land.heightAt(wbx, wbz), my = (yA + yB) * 0.5;
    const pitch = -Math.atan2(yB - yA, len), rLen = Math.hypot(len, yB - yA);
    for (const hy of [0.55, 1.1]) B.add('wood', place(box(0.08, 0.12, rLen), mx, my + hy, mz, ry + a, pitch), theme.wood);
    col.box(mx, mz, ry + a, 0.12, len / 2, Math.max(yA, yB, land.heightAt(mx, mz)) + 1.25);
    const segs = Math.max(1, Math.round(len / 2));
    for (let i = 0; i <= segs; i++) {
      const k = i / segs, [px, pz] = W(ax + (bx - ax) * k, az + (bz - az) * k);
      B.add('wood', place(box(0.14, 1.95, 0.14), px, land.heightAt(px, pz) + 0.32, pz), theme.woodDark);
    }
  };
  rail(-PX, PZ0, -PX, PZ1); rail(PX, PZ0, PX, PZ1); rail(-PX, PZ0, PX, PZ0);
  rail(-PX, PZ1, -1.7, PZ1); rail(1.7, PZ1, PX, PZ1);
  for (const [lx, lz, c2] of [[-5.8, -3.8, '#c8a860'], [5.6, 3.8, '#c8a860']]) { const [px, pz] = W(lx, lz); B.add('wood', place(box(1.1, 0.85, 0.8), px, land.heightAt(px, pz) + 0.25, pz, ry), c2); } // hay
  // regional banner post beside paddock gate
  { const [bx, bz] = W(2.6, PZ1 + 0.6); bannerPost(B, land, bx, bz, ry, theme, col); }
  // three small houses facing the paddock, and a well (all grounded to minCornerY - 1.5 m)
  for (const [lx, lz] of [[-15, -2], [15, 1], [-9, 14]]) {
    const [px, pz] = W(lx, lz), hr = Math.atan2(x - px, z - pz), w = 7 + r() * 1.5;
    const frontY = land.heightAt(px + Math.sin(hr) * 4.2, pz + Math.cos(hr) * 4.2);
    const py = Math.max(land.heightAt(px, pz), frontY - 0.35);
    const kind = pre.house ? 'house' : null;
    addFoundation(B, land, px, py, pz, hr, w * 0.94, w * 0.74, 0.02, theme.stone);
    addApproachSteps(B, land, px, py, pz, hr, w * 0.38, 1.6, theme.stone);
    const hc = kind ? solid(kind, px, py, pz, hr, w) : col.box(px, pz, hr, (w - 2) / 2 + 0.9, 3.4, py + 7.5);
    if (kind) B.place(kind, px, py, pz, hr, w, hc);
    else stamp(B, `hamlet:${regId}:${Math.floor(r() * 2)}`, P => house(P, 0, 0, 0, 0, 6, 6, 3.2, r, 'house', theme), px, py, pz, hr);
  }
  { const [px, pz] = W(10, 13), wy = land.heightAt(px, pz); if (pre.well) { addFoundation(B, land, px, wy, pz, ry, 2.8, 2.8, 0.04, theme.stone); B.place('well', px, wy, pz, ry, 2.6); solid('well', px, wy, pz, ry, 2.6, { noClimb: true }); } }
  const [hxw, hzw] = W(3.2, -4.6), horses = [[-3.5, -1, 0.4], [2.5, 2, -2.2], [-1, 3.6, 2.8]].map(([lx, lz, a]) => { const [px, pz] = W(lx, lz); return [px, pz, ry + a]; });
  return { id: h.id, name: h.name, x: sx, z: sz, ry, hand: [hxw, hzw], horses, y: y0 };
}

function pagoda(B, x, y, z, tiers = 3) {
  B.add('stone', place(box(9, 2.7, 9), x, y - 0.15, z), '#a8a298'); // grounded stone podium
  let yy = y + 1.2, w = 6.4;
  for (let i = 0; i < tiers; i++) {
    const h = i === 0 ? 3.6 : 2.6;
    B.add('wood', place(box(w, h, w), x, yy + h / 2, z), '#7a3a22');
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add('lacquer', place(box(0.3, h, 0.3), x + sx * w / 2, yy + h / 2, z + sz * w / 2));
    for (let k = 0; k < 4; k++) B.add('shoji', place(box(w * 0.5, h * 0.45, 0.06), x + Math.sin(k * Math.PI / 2) * (w / 2 + 0.03), yy + h * 0.5, z + Math.cos(k * Math.PI / 2) * (w / 2 + 0.03), k * Math.PI / 2), '#ffffff', 0);
    roofWithRidge(B, x, yy + h, z, 0, w, w, w * 0.22, 1.8, 0.7);
    yy += h + w * 0.22 - 0.3; w *= 0.8;
  }
  B.add('stone', place(cyl(0.18, 0.24, 5, 8), x, yy + 2.5, z), '#b89a50', 1);
  for (let k = 0; k < 6; k++) B.add('stone', place(cyl(0.45 - k * 0.04, 0.45 - k * 0.04, 0.12, 12), x, yy + 1 + k * 0.6, z), '#c8a860', 1);
  return yy + 6;
}

// ---------------------------------------------------------------- lantern fires
// Every stone lantern burns. One camera-facing quad per lantern (a single instanced draw for the whole continent) shows
// its flame and, from dusk, a warm halo; a small pool of real point lights sits on the lanterns nearest the player, so
// the street round you is lit by them without paying for hundreds of lights. Driven by group.userData.updateFires.
const FIRE_LIGHTS = 4, FIRE_REACH = 30, FIRE_POWER = 16; // lights in the pool; m from the player where a lantern's light has faded out; its strength by night
const FIRE_AT = 0.61; // the firebox's height as a share of the lantern model's (public/assets/buildings/lantern.glb)
const CAMP_POWER = 20, CAMP_DAY = 0.2, NO_CAMPS = []; // a campfire's light: its strength by night, and the share of it that still shows by day
const FIRE_TINT = [1, 0.38, 0.06], FIRE_LIGHT = '#ff9440', BARE_POWER = 3.5; // a lantern's flame (its outer colour, linear) and light; an arena's fires have their own (world/Arenas.js); a flameless arena light hangs 4 m over a wide floor, not 2 m over a street: brighter
/** @param {number[]} pts x, y, z per flame @param {number[]} tints r, g, b per flame (linear) @param {Uint8Array} own 1 where the flame has its own colour, 2 a light of its own colour with no flame drawn */
function lanternFires(pts, tints, own) {
  const n = pts.length / 3, fx = new THREE.Group(); fx.name = 'lanternFires';
  const quad = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
  g.index = quad.index; g.setAttribute('position', quad.attributes.position); g.setAttribute('uv', quad.attributes.uv); g.instanceCount = n;
  g.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(pts), 3));
  g.setAttribute('aPhase', new THREE.InstancedBufferAttribute(Float32Array.from({ length: n }, (_, i) => (i * 0.618034) % 1), 1));
  g.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(tints), 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uNight: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec3 aPos; attribute float aPhase; attribute vec3 aTint; uniform float uNight; varying vec2 vM; varying float vPh; varying vec3 vTint;
      void main(){
        vTint = aTint;
        if (aTint.r < 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; } // (a light with no flame of its own: world/Arenas.js, over an arena's floor)
        float s = mix(0.7, 2.6, uNight); // the quad's size (m): just the flame by day, room for the halo by night
        vM = position.xy * s; vPh = aPhase;
        vec4 mv = modelViewMatrix * vec4(aPos, 1.0);
        mv.xy += position.xy * s; mv.z += 0.32; // a little toward the eye: the glow falls on the lantern's own stone
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform float uTime, uNight; varying vec2 vM; varying float vPh; varying vec3 vTint;
      void main(){
        float t = uTime * 8.0 + vPh * 50.0, fl = 0.86 + 0.14 * sin(t) * sin(t * 0.37 + 1.3); // flicker
        vec2 f = vM; f.y += 0.03; f.x += sin(t * 0.55 + f.y * 16.0) * 0.014 * smoothstep(-0.04, 0.16, f.y); // the tip sways
        float d = length(vec2(f.x * (1.5 + max(f.y, -0.05) * 7.0), (f.y - 0.04) * 0.95 / fl)); // a teardrop: narrower toward the tip
        float flame = smoothstep(0.115, 0.03, d);
        vec3 col = mix(vTint, mix(vTint, vec3(1.0), 0.6), smoothstep(0.09, 0.0, d)) * flame * mix(2.2, 5.5, uNight); // (white-hot at the core)
        float halo = exp(-dot(vM, vM) * 3.2) * fl; // soft light round the firebox, by night
        col += mix(vTint, vec3(1.0), 0.15) * halo * uNight * 0.75;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = 4; fx.add(mesh);
  const lights = Array.from({ length: Math.min(FIRE_LIGHTS, n) }, () => { const l = new THREE.PointLight('#ff9440', 0, 15, 2); l.userData.at = -1; fx.add(l); return l; });
  const best = lights.map(() => -1), bestD = lights.map(() => 0);
  let scanT = 0;
  /**
   * @param {number} t seconds @param {number} dt @param {{x: number, y: number, z: number}} p the player (or camera) @param {number} night 0 day .. 1 night
   * @param {{on: boolean, x: number, y: number, z: number, k: number}[]} [camps] campfires (world/Campfires.ts): they borrow lights from this pool
   *   first (index n + i). The number of lights in the scene never changes: that would recompile every lit material.
   */
  const update = (t, dt, p, night, camps = NO_CAMPS) => {
    mat.uniforms.uTime.value = t; mat.uniforms.uNight.value = night;
    if ((scanT -= dt) <= 0) { // which lanterns are nearest: the lights move there (one already on a chosen lantern stays put)
      scanT = 0.3; best.fill(-1); bestD.fill(Infinity);
      for (let i = 0; i < n; i++) {
        const dx = pts[i * 3] - p.x, dz = pts[i * 3 + 2] - p.z, d = dx * dx + dz * dz; if (d > FIRE_REACH * FIRE_REACH) continue;
        let k = best.length - 1; if (d >= bestD[k]) continue;
        while (k > 0 && bestD[k - 1] > d) { best[k] = best[k - 1]; bestD[k] = bestD[k - 1]; k--; }
        best[k] = i; bestD[k] = d;
      }
      for (let c = 0; c < camps.length; c++) { // a campfire before any lantern: a quarter of its distance counts
        if (!camps[c].on || camps[c].k <= 0) continue;
        const dx = camps[c].x - p.x, dz = camps[c].z - p.z, d = (dx * dx + dz * dz) * 0.0625; if (d > FIRE_REACH * FIRE_REACH * 0.0625) continue;
        let k = best.length - 1; if (d >= bestD[k]) continue;
        while (k > 0 && bestD[k - 1] > d) { best[k] = best[k - 1]; bestD[k] = bestD[k - 1]; k--; }
        best[k] = n + c; bestD[k] = d;
      }
      const free = best.filter(i => i >= 0 && !lights.some(l => l.userData.at === i));
      for (const l of lights) if (l.userData.at < 0 || !best.includes(l.userData.at)) {
        const i = free.pop() ?? -1; l.userData.at = i;
        if (i >= n) { const c = camps[i - n]; l.position.set(c.x, c.y + 0.75, c.z); l.color.set(FIRE_LIGHT); }
        else if (i >= 0) { l.position.set(pts[i * 3], pts[i * 3 + 1] + 0.15, pts[i * 3 + 2]); if (own[i]) l.color.setRGB(Math.abs(tints[i * 3]), tints[i * 3 + 1], tints[i * 3 + 2]); else l.color.set(FIRE_LIGHT); } // (an arena's fires light it in their own colour: the same lights, no new ones)
      }
    }
    lights.forEach((l, k) => { // fades out with distance, so a light changing lanterns is already dark
      const d = l.userData.at < 0 ? Infinity : Math.hypot(l.position.x - p.x, l.position.z - p.z), fade = 1 - THREE.MathUtils.smoothstep(d, FIRE_REACH * 0.55, FIRE_REACH);
      if (l.userData.at >= n) { const c = camps[l.userData.at - n]; l.intensity = c?.on ? Math.max(night, CAMP_DAY) * CAMP_POWER * c.k * fade * (0.82 + 0.18 * Math.sin(t * 11 + k) * Math.sin(t * 4.3 + k * 2)) : 0; return; } // (a fire is seen by day too, and flickers more)
      l.intensity = night * FIRE_POWER * (own[l.userData.at] === 2 ? BARE_POWER : 1) * fade * (0.9 + 0.1 * Math.sin(t * 9 + k * 2.1) * Math.sin(t * 3.7 + k));
    });
  };
  return { fx, update };
}

// ---------------------------------------------------------------- materials
function materials(T) {
  const std = (o) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, ...o });
  for (const k of ['plaster', 'wood', 'stone', 'roof']) { const p = asset('textures', k); if (p) T[k].map = loadTexture(p, { fallback: T[k].map }); } // AI textures (a failed one shows the procedural texture)
  return {
    plaster: std({ map: T.plaster.map, normalMap: T.plaster.normal, normalScale: new THREE.Vector2(0.75, 0.75), roughnessMap: T.plaster.rough, roughness: 0.96 }),
    wood: std({ map: T.wood.map, normalMap: T.wood.normal, normalScale: new THREE.Vector2(0.95, 0.95), roughnessMap: T.wood.rough, roughness: 0.92, side: THREE.DoubleSide }),
    stone: std({ map: T.stone.map, normalMap: T.stone.normal, normalScale: new THREE.Vector2(1.25, 1.25), roughnessMap: T.stone.rough, roughness: 0.98 }),
    // (paving: the stone, drawn in front of the ground it lies on: a few depth steps more than the terrain's own, so it
    // never flickers through from far off)
    paving: std({ map: T.stone.map, normalMap: T.stone.normal, normalScale: new THREE.Vector2(1.25, 1.25), roughnessMap: T.stone.rough, roughness: 0.98, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }),
    roof: std({ map: T.roof.map, normalMap: T.roof.normal, normalScale: new THREE.Vector2(1.25, 1.25), roughnessMap: T.roof.rough, roughness: 0.78, metalness: 0.18, side: THREE.DoubleSide }),
    shoji: std({ map: T.shoji.map, emissive: '#ffb45a', emissiveMap: T.shoji.map, emissiveIntensity: 0.08, roughness: 0.88 }),
    lacquer: std({ map: T.lacquer.map, roughnessMap: T.lacquer.rough, roughness: 0.42, metalness: 0.08 }),
    blossom: std({ roughness: 0.9, flatShading: true }),
    rune: new THREE.MeshStandardMaterial({ color: '#400', emissive: '#ff3040', emissiveIntensity: 1.5 }),
  };
}

// Collision shapes for everything solid (houses, walls, towers, pagodas, lanterns, trees, rocks, pillars, the Spire).
// Drawn solids (`mesh`) are the things themselves: a span field rasterised from the model (world/Solids.ts), placed as
// the model is (turned about the vertical, scaled), so its walls, raised floors, steps, roofs and eaves block, hold a
// climber and are stood on where they are drawn; a tilted rock's field is its own, made while the player is near it
// (`lazy`; till then, and far from him, it answers as its old circle). Boxes are oriented footprints; circles are posts
// and trunks. A box or circle has a `top` (world y): below it the shape blocks, at or above it you stand on it (floorAt).
// Options per shape: off (switched off: the doorway of a walk-in room while its door is open), floor (only something to
// stand on, never blocks: room floors, door steps), noClimb (trees, lanterns, props), bot (world y of its underside: a
// shape that hangs in the air, a cog on a wall or a belfry on the eaves, is solid only from there up, not a pillar down
// to the ground). Bucketed on a 16 m grid.
const CELL = 16, BODY_H = 1.7; // m: a body's height (resolve: what it bumps into from its feet up)
// a drawn solid's cell (m, at the size it is first placed) and the thickness either side of an open sheet in it
const SOLID_CELL = 0.06, SOLID_SLAB = 0.03;
/** Is a model part solid? (Not glass, leaves cut out of a texture, a flame; not the storehouse's door, drawn shut with no leaves to slide: it is walked through into its room, world/Interiors.ts.) */
const solidPart = m => !m.transparent && !m.alphaTest && !m.alphaMap && !/Fire/.test(m.name);
export function makeColliders() { // (exported for world/Interiors.ts)
  const grid = new Map(), key = (i, j) => i * 100003 + j, lazy = new LazyFields();
  const put = c => {
    const r = c.R ?? c.r ?? Math.hypot(c.hx, c.hz);
    for (let i = Math.floor((c.x - r) / CELL); i <= Math.floor((c.x + r) / CELL); i++)
      for (let j = Math.floor((c.z - r) / CELL); j <= Math.floor((c.z + r) / CELL); j++) { const k = key(i, j); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(c); }
  };
  const near = (x, z) => grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) || [];
  const contains = (c, x, z, pad) => {
    const dx = x - c.x, dz = z - c.z;
    if (c.r != null) return dx * dx + dz * dz < (c.r + pad) * (c.r + pad);
    return Math.abs(dx * c.c - dz * c.s) < c.hx + pad && Math.abs(dx * c.s + dz * c.c) < c.hz + pad;
  };
  // a drawn solid's field (null: a lazy one not made yet, answering as its circle), and a world point in its frame
  const field = c => { const F = c.m; if (F && c.make) lazy.touch(c); return F; };
  const _l = { x: 0, z: 0 };
  const toLocal = (c, x, z) => { const dx = x - c.x, dz = z - c.z; _l.x = (dx * c.c - dz * c.s) * c.ik; _l.z = (dx * c.s + dz * c.c) * c.ik; return _l; };
  const PAD8 = [[1, 0], [0.7071, 0.7071], [0, 1], [-0.7071, 0.7071], [-1, 0], [-0.7071, -0.7071], [0, -1], [0.7071, -0.7071]];
  const meshInside = (c, F, x, y, z, pad) => {
    const ly = (y - c.y) * c.ik; if (ly < F.bot || ly > F.top) return false;
    let l = toLocal(c, x, z); if (spanSolid(F, l.x, ly, l.z)) return true;
    for (const rr of pad > 0 ? (pad >= 0.5 ? [pad * 0.5, pad] : [pad]) : NO_PAD) for (const [ux, uz] of PAD8) { l = toLocal(c, x + ux * rr, z + uz * rr); if (spanSolid(F, l.x, ly, l.z)) return true; }
    return false;
  };
  const meshFloor = (c, F, x, z, y, reach, pad) => {
    const ly = (y - c.y) * c.ik, lr = reach * c.ik; let best = -Infinity;
    for (const [ux, uz] of pad > 0 ? PAD5 : NO_PAD5) { const l = toLocal(c, x + ux * pad, z + uz * pad), t = spanTop(F, l.x, l.z, ly, lr); if (t > best) best = t; }
    return best === -Infinity ? best : c.y + best * c.k;
  };
  return {
    box(x, z, ry, hx, hz, top, o = {}) { const c = { x, z, c: Math.cos(ry), s: Math.sin(ry), hx, hz, top, ...o }; put(c); return c; },
    circle(x, z, r, top, o = {}) { const c = { x, z, r, top, ...o }; put(c); return c; },
    /** Take out a box or circle made here (the Outer Lands' plants as their cells are dropped: world/Flora.js). */
    remove(c) {
      const r = c.R ?? c.r ?? Math.hypot(c.hx, c.hz);
      for (let i = Math.floor((c.x - r) / CELL); i <= Math.floor((c.x + r) / CELL); i++)
        for (let j = Math.floor((c.z - r) / CELL); j <= Math.floor((c.z + r) / CELL); j++) {
          const k = key(i, j), l = grid.get(k); if (!l) continue;
          const q = l.indexOf(c); if (q >= 0) l.splice(q, 1); if (!l.length) grid.delete(k);
        }
    },
    /**
     * A drawn solid: span field F (world/Solids.ts, in its model's units) for a model placed at (x, y, z), turned ry about
     * the vertical and scaled k.
     */
    mesh(x, y, z, ry, k, F, o = {}) {
      const c = { x, y, z, c: Math.cos(ry), s: Math.sin(ry), k, ik: 1 / k, m: F, R: F.rad * k, top: y + F.top * k, ...o };
      c.hit = { top: c.top, noClimb: !!o.noClimb, shape: c }; put(c); return c;
    },
    /**
     * A tilted thing whose own field `make` builds (world units, from (x, y, z)) only while the player is near it
     * (LazyFields); `reach` m round (x, z) bounds it. Until then (and far from him) it is the circle r with this top.
     */
    lazy(x, y, z, reach, r, top, make, o = {}) {
      const c = { x, y, z, c: 1, s: 0, k: 1, ik: 1, m: null, R: Math.max(reach, r), cr: r, top, make, used: 0, ...o };
      c.hit = { top, noClimb: !!o.noClimb, shape: c };
      lazy.add(c); put(c); return c;
    },
    /** Make the fields of the tilted things near the player (a few a frame; call every frame). */
    update(x, z) { lazy.update(x, z); },
    /** How many lazy fields are made now (tests). */
    get lazyCount() { return lazy.count; },
    /**
     * Push a body (feet at p.y, h tall: BODY_H, or a thin slice for a probe) out of anything it overlaps: what stands higher than `step` over
     * its feet blocks it (lower than that it is stepped onto: Player.land_ / floorAt), and on a drawn solid what rises no
     * faster than `slope` (a roof he can walk up) does not. Returns what it was pushed out of (the tallest: its `top`,
     * `noClimb`), or null.
     */
    resolve(p, rad = 0.4, step = 0.05, slope = 0, h = BODY_H) {
      let hit = null;
      for (const c of near(p.x, p.z)) {
        if (c.off || c.floor || p.y + step >= c.top || (c.bot != null && p.y + h < c.bot)) continue; // (a body under a hanging shape passes)
        const dx = p.x - c.x, dz = p.z - c.z;
        if (c.R != null) { // drawn: its span field (a lazy one not made yet: its circle)
          if (dx * dx + dz * dz > (c.R + rad) * (c.R + rad)) continue;
          const F = field(c);
          if (!F) { const d = Math.hypot(dx, dz), m = c.cr + rad; if (d < m && d > 1e-6) { p.x = c.x + dx / d * m; p.z = c.z + dz / d * m; if (!hit || c.top > hit.top) hit = c.hit; } continue; }
          const l = toLocal(c, p.x, p.z), t = spanPush(F, l, rad * c.ik, (p.y + step - c.y) * c.ik, (p.y + h - c.y) * c.ik, slope);
          if (t === -Infinity) continue;
          p.x = c.x + (l.x * c.c + l.z * c.s) * c.k; p.z = c.z + (-l.x * c.s + l.z * c.c) * c.k;
          c.hit.top = c.y + t * c.k; if (!hit || c.hit.top > hit.top) hit = c.hit;
          continue;
        }
        if (c.r != null) {
          const d = Math.hypot(dx, dz), m = c.r + rad;
          if (d < m && d > 1e-6) { p.x = c.x + dx / d * m; p.z = c.z + dz / d * m; if (!hit || c.top > hit.top) hit = c; }
          continue;
        }
        const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c, ox = c.hx + rad - Math.abs(lx), oz = c.hz + rad - Math.abs(lz);
        if (ox <= 0 || oz <= 0) continue;
        let nx = lx, nz = lz;
        if (ox < oz) nx = Math.sign(lx || 1) * (c.hx + rad); else nz = Math.sign(lz || 1) * (c.hz + rad);
        p.x = c.x + nx * c.c + nz * c.s; p.z = c.z - nx * c.s + nz * c.c;
        if (!hit || c.top > hit.top) hit = c;
      }
      return hit;
    },
    /** Highest top under (x, z) that feet at y can stand on (at most `reach` m above them); -Infinity if none. */
    floorAt(x, z, y, reach = 0.3, pad = 0.15) {
      let best = -Infinity;
      for (const c of near(x, z)) {
        if (c.off) continue;
        if (c.R != null) {
          const dx = x - c.x, dz = z - c.z; if (dx * dx + dz * dz > (c.R + pad) * (c.R + pad)) continue;
          const F = field(c);
          if (!F) { if (c.top <= y + reach && c.top > best && dx * dx + dz * dz < (c.cr + pad) * (c.cr + pad)) best = c.top; continue; }
          const t = meshFloor(c, F, x, z, y, reach, pad); if (t > best) best = t;
          continue;
        }
        if (c.top <= y + reach && c.top > best && contains(c, x, z, c.floor ? 0 : pad)) best = c.top;
      }
      return best;
    },
    inside(x, y, z, pad = 0.25) {
      for (const c of near(x, z)) {
        if (c.off || c.floor || y > c.top || (c.bot != null && y < c.bot)) continue;
        if (c.R != null) {
          const dx = x - c.x, dz = z - c.z; if (dx * dx + dz * dz > (c.R + pad) * (c.R + pad)) continue;
          const F = field(c);
          if (F ? meshInside(c, F, x, y, z, pad) : dx * dx + dz * dz < (c.cr + pad) * (c.cr + pad)) return true;
          continue;
        }
        if (contains(c, x, z, pad)) return true;
      }
      return false;
    },
  };
}
const NO_PAD = [], PAD5 = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]], NO_PAD5 = [[0, 0]];

// Town LOD (performance pass): a town the camera is not near draws its generated buildings with their decimated
// models (manifest "buildings_lod", tools/blender/make_lod.py, ~18% of the triangles), flat (flatKind) and with no
// shadows, and hides small props (lanterns, cherry trees). places.userData.updateLOD(camera position) switches it with
// the camera.
const TOWN_NEAR = 160; // m beyond a town's wall radius
const TOWN_CULL = 1500, HAMLET_CULL = 650, ARENA_CULL = 1300; // m from the centre: towns / stable hamlets / Warden arenas farther than this are not drawn
const DETAIL_KINDS = new Set(['lantern', 'sakura', 'jizo', 'rice_bales', 'sake_barrels', 'well', 'hokora', 'gissha', 'bamboo']);
// In a near town only the buildings within FULL_R m of the camera (centre to centre) stand at full detail; the rest
// draw, and cast their shadows, with the decimated models. A whole town of full models was ~0.85 M triangles in
// the view and as many again in the shadow map (Emberhearth: ~6 ms of an Iris Xe's frame on Medium), and the
// decimated ones look the same from a few tens of metres.
const FULL_R = 32;
/** Pack the instances of a town's kind whose `close` flag is `want` into `meshes` (all of one kind's parts). */
function packTown(k, meshes, want) {
  let n = 0;
  for (let i = 0; i < k.close.length; i++) if (k.close[i] === want) { for (const im of meshes) { const a = im.instanceMatrix.array; for (let j = 0; j < 16; j++) a[n * 16 + j] = k.m[i * 16 + j]; } n++; }
  for (const im of meshes) { im.count = n; im.instanceMatrix.needsUpdate = true; im.visible = n > 0; if (n) im.computeBoundingSphere(); }
}
/** A near town: full models within FULL_R of the camera (4 m hysteresis), decimated ones (with shadows) past them. */
function splitTown(L, cam) {
  for (const k of L.kinds) {
    let changed = !k.split;
    for (let i = 0; i < k.close.length; i++) {
      const d = Math.hypot(k.at[i * 2] - cam.x, k.at[i * 2 + 1] - cam.z), c = d < (k.close[i] ? FULL_R + 4 : FULL_R) ? 1 : 0;
      if (c !== k.close[i]) { k.close[i] = c; changed = true; }
    }
    if (!changed) continue;
    k.split = true; packTown(k, k.near, 1); packTown(k, k.far, 0);
    for (const im of k.far) im.castShadow = true;
  }
}
/** A kind in a far town: every building decimated and flat (flatKind), or, without a flat version, with the decimated model's own materials; no shadows. */
function farKind(k) {
  k.split = false; k.close.fill(1);
  for (const im of k.near) im.visible = false;
  for (const im of k.flat) im.visible = true;
  for (const im of k.far) {
    im.visible = !k.flat.length; if (k.flat.length) continue;
    im.instanceMatrix.array.set(k.m); im.count = k.close.length; im.instanceMatrix.needsUpdate = true; im.castShadow = false; im.computeBoundingSphere();
  }
}

export function buildPlaces(land, glowMats, prefabs = {}, lodPrefabs = {}, arenaPrefabs = {}) {
  const col = makeColliders();
  const group = new THREE.Group(); group.name = 'places';
  const T = textures(), M = materials(T), doors = [], stables = [], allDoors = [];
  arenaMaterials(M, T, glowMats, canvasTex); // (each Warden's floor, inlays and glow: world/Arenas.js)
  const pre = {}, preLod = {}; // AI building models normalised to height 1, with their footprint width (+ far versions)
  for (const [k, obj] of Object.entries(prefabs)) { // Blender buildings: normalised to height 1; windows / lantern fires glow at night
    const pm = prefabParts(obj, 1); if (!pm) continue; pre[k] = pm;
    const lp = lodPrefabs[k] && prefabParts(lodPrefabs[k], 1); if (lp) preLod[k] = lp;
    for (const p of [...pm.parts, ...(lp?.parts ?? [])]) textureBuilding(p.material);
    for (const p of [...pm.parts, ...(lp?.parts ?? [])]) if (/Shoji|LanternFire/.test(p.material.name) && !glowMats.some(g => g.mat === p.material)) glowMats.push({ mat: p.material, day: 0.15, night: 2.2 }); // (the far versions' too: they had glowed the same dim orange day and night)
  }
  const _sz = new THREE.Vector3();
  for (const [k, obj] of Object.entries(arenaPrefabs)) { // the arenas' Blender pieces (manifest "arenas"): placed at their real size (native: metres tall)
    const pm = prefabParts(obj, 1); if (!pm) continue; pm.native = new THREE.Box3().setFromObject(obj).getSize(_sz).y; pre[`arena_${k}`] = pm;
    for (const p of pm.parts) { const m = p.material; if (m.emissiveIntensity > 0 && m.emissive?.getHex() && !glowMats.some(g => g.mat === m)) glowMats.push({ mat: m, day: m.emissiveIntensity * 0.45, night: m.emissiveIntensity * 1.15 }); } // (glowing parts: brighter by night)
  }
  const glbOr = (B, kind, x, y, z, ry, width, fallback, hc = null) => (pre[kind] ? B.place(kind, x, y, z, ry, width, hc) : fallback());
  // A model placed `width` wide stands this tall (prefabs are normalised to height 1); `fallback` when there is no model.
  const tall = (kind, width, fallback) => (pre[kind] ? width / pre[kind].width : fallback);
  // Drawn solids (makeColliders mesh): one span field per kind of model, rasterised the first time the kind is placed at
  // SOLID_CELL m a cell for that placement's size (the rest of the kind scale it with them); and one per stamp.
  const fields = new Map();
  const solidOf = (kind, k) => {
    let F = fields.get(kind);
    if (!F) {
      F = spanField(trianglesOf(pre[kind].parts.filter(p => solidPart(p.material)).map(p => p.geometry)), SOLID_CELL / k, SOLID_SLAB / k);
      // the storehouse's door is drawn shut on an unbroken wall (Interiors.ts walks you through it into its room): a way
      // through the wall behind the lacquered door, from its sill 2.1 high (units of the authored model), the plaque over
      // it left solid
      const D = pre[kind].markers?.Door, lq = kind === 'kura' && pre[kind].parts.find(p => p.material.name === 'BlackLacquer')?.geometry;
      if (D && lq) { if (!lq.boundingBox) lq.computeBoundingBox(); const b = lq.boundingBox, u = pre[kind].frame.elements[0]; F = carve(F, b.min.x, b.max.x, D.y + 0.02 * u, D.y + 2.1 * u, b.min.z - 0.45 * u, D.z); }
      fields.set(kind, F);
    }
    return F;
  };
  /** The drawn solid of a model placed as B.place puts it (`width` m across). */
  const solid = (kind, x, y, z, ry, width, o) => { const k = width / pre[kind].width; return col.mesh(x, y, z, ry, k, solidOf(kind, k), o); };
  /** The drawn solid of a stamp (a prototype built at the origin, in metres: see stamp), placed as stamp places it. */
  const stampSolid = (key, x, y, z, ry, o) => {
    let F = fields.get(`stamp:${key}`);
    if (!F) { F = spanField(trianglesOf(Object.values(PROTO.get(key))), SOLID_CELL, SOLID_SLAB); fields.set(`stamp:${key}`, F); }
    return col.mesh(x, y, z, ry, 1, F, o);
  };
  // Stone lanterns (the Triverse model, or the procedural one): solid, not for climbing, and each burns (lanternFires)
  const fires = [], fireTints = [], fireOwn = [], LANTERN_W = 1.3;
  /** A flame in the lantern pool at (x, y, z): its colour (linear rgb) or the lanterns' own; `bare`: its light alone, no flame drawn (red stored negative). */
  const fireAt = (x, y, z, tint = null, bare = false) => { const c = tint ?? FIRE_TINT; fires.push(x, y, z); fireTints.push(bare ? -Math.max(1e-3, c[0]) : c[0], c[1], c[2]); fireOwn.push(bare ? 2 : tint ? 1 : 0); };
  const lanternAt = (B, x, y, z, ry, tint = null) => {
    if (pre.lantern) {
      const minY = footprintMinY(land, x, z, ry, 1.0, 1.0);
      if (y - minY > 0.03) {
        const hPlinth = (y - minY) + 0.55;
        B.add('stone', place(cyl(0.42, 0.52, hPlinth, 8), x, y + 0.02 - hPlinth * 0.5, z), '#8a8680', 2);
      }
    }
    glbOr(B, 'lantern', x, y, z, ry, LANTERN_W, () => stamp(B, 'lantern', P => lantern(P, 0, 0, 0), x, y, z, ry));
    const h = tall('lantern', LANTERN_W, 2.7);
    if (pre.lantern) solid('lantern', x, y, z, ry, LANTERN_W, { noClimb: true }); else col.circle(x, z, 0.55, y + h, { noClimb: true });
    fireAt(x, y + (pre.lantern ? h * FIRE_AT : 1.85), z, tint);
  };
  glowMats.push({ mat: M.shoji, day: 0.04, night: 1.6 }, { mat: M.rune, day: 0.35, night: 1.4 });
  const flush = (B, name, town = null) => {
    const g = new THREE.Group(); g.name = name;
    const lodSets = []; // { inst, mode: 'near' | 'far' | 'flat' | 'detail' } for towns
    const lodKinds = []; // per kind with a decimated model: { at: [x, z, ...], m: matrices, near / far / flat: [meshes], close: 1 = full model (splitTown) }
    const byKey = {}; // `${kind}:${index}` -> door record, to hang its door leaves on
    for (const [k, list] of Object.entries(B.b)) {
      if (k === 'rune') continue;
      const mesh = new THREE.Mesh(mergeGeometries(list), M[k]);
      mesh.castShadow = k !== 'shoji' && k !== 'paving' && !FLAT_KIND.test(k); mesh.receiveShadow = true; g.add(mesh); // (paving, floors and inlays lie on the ground: nothing to cast)
    }
    if (B.b.rune) g.add(new THREE.Mesh(mergeGeometries(B.b.rune), M.rune));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const [kind, list] of Object.entries(B.inst)) { // AI-generated buildings, one instanced mesh per kind
      const pm = pre[kind]; if (!pm) continue;
      if (pm.markers?.Door) list.forEach(([x, y, z, ry, w, hc], i) => { // entrances of generated buildings (walk-in rooms, world/Interiors.ts)
        const p = pm.markers.Door.clone().applyMatrix4(m4.compose(v.set(x, y, z), q.setFromAxisAngle(up, ry), sc.setScalar(w / pm.width)));
        const model = m4.clone().multiply(pm.frame); // building's authored (Blender) space -> world; interiors share that space
        doors.push(byKey[`${kind}:${i}`] = { id: `${name}:${doors.length}`, kind, town: name, x: p.x, y: p.y, z: p.z, ry, model, hc, leaf: null });
      });
      const far = town && preLod[kind], flat = far && flatKind(kind, preLod[kind]);
      const sets = far ? [['near', pm], ['far', preLod[kind]], ...(flat ? [['flat', { parts: [flat] }]] : [])] : [[town && DETAIL_KINDS.has(kind) ? 'detail' : null, pm]];
      const rec = far ? { at: list.flatMap(([x, , z]) => [x, z]), m: null, near: [], far: [], flat: [], close: new Uint8Array(list.length).fill(1) } : null;
      for (const [mode, P] of sets) for (const part of P.parts) {
        const im = new THREE.InstancedMesh(part.geometry, part.material, list.length);
        // same placement for both versions: scale by the full model's footprint (the LOD shares its frame)
        list.forEach(([x, y, z, ry, w], i) => { const k = w / pm.width; im.setMatrixAt(i, m4.compose(v.set(x, y, z), q.setFromAxisAngle(up, ry), sc.set(k, k, k))); });
        im.castShadow = mode !== 'far' && mode !== 'flat'; im.receiveShadow = true; im.computeBoundingSphere(); g.add(im);
        if (mode) { lodSets.push({ inst: im, mode }); if (mode === 'far' || mode === 'flat') im.visible = false; }
        if (rec) { rec[mode].push(im); rec.m ??= im.instanceMatrix.array.slice(); }
      }
      if (rec) lodKinds.push(rec);
    }
    // hinged double doors (tsumado) in the doorways of generated buildings (markers DoorL / DoorR); updateDoors swings them
    const leafList = [];
    for (const [kind, list] of Object.entries(B.inst)) {
      const pm = pre[kind]; if (!pm?.markers?.DoorL || !pm.markers.DoorR) continue;
      const k0 = pm.frame.elements[0];
      for (const [i, [x, y, z, ry, w]] of list.entries()) {
        const inst = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(up, ry), new THREE.Vector3().setScalar(w / pm.width));
        const hinge = side => inst.clone().multiply(new THREE.Matrix4().makeTranslation(pm.markers[side].x, pm.markers[side].y, pm.markers[side].z)).multiply(new THREE.Matrix4().makeScale(k0, k0, k0));
        const door = pm.markers.Door ? pm.markers.Door.clone().applyMatrix4(inst) : new THREE.Vector3(x, y, z);
        const leaf = { L: hinge('DoorL'), R: hinge('DoorR'), at: door, open: 0, want: 0, kind, block: null }; leafList.push(leaf);
        // the doorway is open in the drawn walls: shut while its door is (updateDoors), a box across it from hinge to hinge
        const a = v.setFromMatrixPosition(leaf.L).clone(), b = v.setFromMatrixPosition(leaf.R);
        leaf.block = col.box((a.x + b.x) / 2, (a.z + b.z) / 2, ry, a.distanceTo(b) / 2 + 0.05, 0.16, Math.max(a.y, b.y) + 2.25, { noClimb: true });
        if (byKey[`${kind}:${i}`]) byKey[`${kind}:${i}`].leaf = leaf;
      }
    }
    if (leafList.length) {
      const im = new THREE.InstancedMesh(LEAF_GEO, leafMaterial(), leafList.length * 2);
      im.castShadow = true; im.receiveShadow = true; im.name = 'doors'; g.add(im);
      leafList.forEach((d, i) => { d.im = im; d.i = i * 2; setLeaves(d); });
      im.computeBoundingSphere(); allDoors.push(...leafList);
    }
    if (town && lodSets.length) g.userData.lod = { sets: lodSets, kinds: lodKinds, at: new THREE.Vector2(1e9, 1e9), x: town.p[0], z: town.p[1], r: town.r + TOWN_NEAR, near: true, cull: town.cull ?? TOWN_CULL };
    group.add(g);
    return g;
  };

  for (const t of TOWNS) {
    const B = new Buckets(), r = rng(t.p[0] * 31 + t.p[1]), [tx, tz] = t.p, ty = land.heightAt(tx, tz);
    const walled = t.walled !== false;
    const arch = t.arch ?? 'plains';
    const theme = themeFor(t);
    const plazaR = walled ? 24 : 15;
    const paveCol = arch === 'desert' ? '#c8ad82' : arch === 'snow' ? '#9ea6ae' : theme.stone;

    // Village / town center: walled capitals have a formal paved plaza + pagoda; open villages blend organically
    B.add('paving', paveRing(land, tx, tz, 0, plazaR, walled ? 48 : 28), paveCol, 3);
    const py = ty + PAVE_LIFT;
    if (walled) {
      addFoundation(B, land, tx, py, tz, 0, 10.6, 10.6, 0.04, theme.stone);
      const top = pre.pagoda ? (B.place('pagoda', tx, py, tz, 0, 11), py + 11 / pre.pagoda.width) : pagoda(B, tx, py, tz, 3);
      if (pre.pagoda) solid('pagoda', tx, py, tz, 0, 11); else col.box(tx, tz, 0, 4.6, 4.6, top);
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + Math.PI / 8, x = tx + Math.cos(a) * 17, z = tz + Math.sin(a) * 17; lanternAt(B, x, land.heightAt(x, z) + PAVE_LIFT, z, -a); }
      // four stone streets out to the gates, with lanterns
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2;
        B.add('paving', paveStrip(land, tx + Math.cos(a) * 23.9, tz + Math.sin(a) * 23.9, a, t.r - 23.9, 6), theme.stone, 3);
        for (let d = 30; d < t.r - 6; d += 14) for (const s of [-1, 1]) {
          const lx = tx + Math.cos(a) * d - Math.sin(a) * s * 4.4, lz = tz + Math.sin(a) * d + Math.cos(a) * s * 4.4;
          lanternAt(B, lx, land.heightAt(lx, lz), lz, -a);
        }
      }
    } else {
      // Open village centerpiece: a grounded stone well + warm lanterns (no monolithic pagoda)
      if (pre.well) { addFoundation(B, land, tx, py, tz, 0, 3.2, 3.2, 0.04, theme.stone); B.place('well', tx, py, tz, 0, 3.0); solid('well', tx, py, tz, 0, 3.0, { noClimb: true }); }
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + r() * 0.25, x = tx + Math.cos(a) * (plazaR - 2), z = tz + Math.sin(a) * (plazaR - 2);
        lanternAt(B, x, land.heightAt(x, z) + PAVE_LIFT, z, -a);
      }
    }

    // Houses of varied sizes, floor plans, and biome-matched architecture
    const STREET_CLEAR = walled ? 6.5 : 4.2, placed = [];
    const clearOfStreets = (x, z, rad) => !walled || (Math.abs(x - tx) > STREET_CLEAR + rad && Math.abs(z - tz) > STREET_CLEAR + rad);
    const clearOfHouses = (x, z, rad) => placed.every(([px, pz, pr]) => Math.hypot(x - px, z - pz) > rad + pr + 1.8);
    const want = Math.round(t.r * (walled ? 0.42 : 0.30));
    const minDist = walled ? 34 : 21;
    const biomeArchBias = arch === 'desert' || arch === 'snow' || arch === 'volcanic' || arch === 'coastal' || arch === 'marsh' ? 0.62 : 0.42;

    for (let tries = 0, n = 0; n < want && tries < want * 14; tries++) {
      const a = r() * Math.PI * 2;
      const dist = minDist + r() * Math.max(12, t.r - minDist - 8), x = tx + Math.cos(a) * dist, z = tz + Math.sin(a) * dist;
      // Wide variety of building sizes: small cottages (5.5m) up to grand halls (13.5m)
      const sizeRoll = r();
      const w = sizeRoll < 0.28 ? 5.6 + r() * 2.2 : sizeRoll < 0.72 ? 7.8 + r() * 3.2 : 10.8 + r() * 2.8;
      const d = sizeRoll < 0.28 ? 4.8 + r() * 1.8 : sizeRoll < 0.72 ? 5.8 + r() * 2.6 : 7.2 + r() * 2.4;
      const h = 2.9 + r() * 1.5;
      const ry = Math.atan2(-Math.cos(a), -Math.sin(a)) + (walled ? 0 : (r() - 0.5) * 0.65);
      const roll = r();
      const kind = roll < 0.18 ? 'two' : roll < 0.30 ? 'kura' : roll < 0.46 ? 'wing' : roll < 0.66 && pre.house_wide ? 'house_wide' : 'house';
      const rad = Math.hypot(w + 2.2, d + 2.6) / 2;
      if (!clearOfStreets(x, z, rad) || !clearOfHouses(x, z, rad) || dist + rad > t.r - (walled ? 4 : 1)) continue;
      placed.push([x, z, rad]); n++;
      const [sw, sd, sh] = [snap(w - 5, 2) + 5, snap(d - 5, 2) + 5, snap(h - 3, 1) + 3.1];
      // Align doorway threshold cleanly with front terrain so no entrance gets buried in an uphill slope
      const frontY = land.heightAt(x + Math.sin(ry) * (sd * 0.55 + 1.2), z + Math.cos(ry) * (sd * 0.55 + 1.2));
      const y = Math.max(land.heightAt(x, z), frontY - 0.35);
      // Mix walk-in GLB houses (so every village has enterable interiors) with biome-specific procedural architecture
      const useBiomeProc = kind === 'wing' || (n > 3 && r() < biomeArchBias);
      if (useBiomeProc) {
        const colH = y + sh + (arch === 'desert' ? 1.5 : arch === 'snow' ? 5.5 : kind === 'two' ? 6.5 : 4.0);
        col.box(x, z, ry, sw / 2 + 0.45, sd / 2 + 0.45, colH);
        addFoundation(B, land, x, y, z, ry, sw + 0.85, sd + 0.85, 0.25, theme.stone);
        addApproachSteps(B, land, x, y, z, ry, sd * 0.5 + 0.5, 1.6, theme.stone);
        stamp(B, `bio:${t.region}:${arch}:${kind}:${sw}:${sd}:${sh}:${theme.roof}`, P => biomeHouse(P, 0, 0, 0, 0, sw, sd, sh, r, kind, arch, theme.roof, theme), x, y, z, ry);
      } else {
        const gk = pre[kind] ? kind : 'house', hc = pre[gk] ? solid(gk, x, y, z, ry, w + 2) : col.box(x, z, ry, sw / 2 + 0.45, sd / 2 + 0.45, y + sh + (kind === 'two' ? 7 : 4));
        const fw = pre[gk] ? (w + 1.8) * 0.94 : sw + 0.85, fd = pre[gk] ? (w + 1.8) * 0.72 : sd + 0.85;
        addFoundation(B, land, x, y, z, ry, fw, fd, 0.02, theme.stone);
        addApproachSteps(B, land, x, y, z, ry, fd * 0.5, 1.7, theme.stone);
        glbOr(B, gk, x, y, z, ry, w + 2, () => stamp(B, `${t.region}:${kind}:${sw}:${sd}:${sh}:${Math.floor(r() * 2)}`, P => house(P, 0, 0, 0, 0, sw, sd, sh, r, kind, theme), x, y, z, ry), hc);
      }
    }
    group.userData.townLots ??= {}; group.userData.townLots[t.id] = placed; // (shops / stables are placed clear of these)
    // Village trees (skip sakura in desert/snow biomes)
    if (arch !== 'desert' && arch !== 'snow') {
      for (let i = 0; i < (walled ? 10 : 6); i++) { const a = r() * Math.PI * 2, d = (walled ? 26 : 18) + r() * 10; const x = tx + Math.cos(a) * d, z = tz + Math.sin(a) * d; if (!clearOfStreets(x, z, 1.5) || !clearOfHouses(x, z, 2.2)) continue; const v = Math.floor(r() * 3); glbOr(B, 'sakura', x, land.heightAt(x, z), z, r() * 6, 7, () => stamp(B, `sakura${v}`, P => sakura(P, 0, 0, 0, r), x, land.heightAt(x, z), z, v * 2.1)); col.circle(x, z, 0.4, land.heightAt(x, z) + 4, { noClimb: true }); }
    }
    // market stall on the plaza's north-east (data/shops.ts STALL: angle pi/4, r 21), facing center, with regional awning & grounded plinth
    { const sa = Math.PI / 4, sr = walled ? 21 : 13.5, sxp = tx + Math.cos(sa) * sr, szp = tz + Math.sin(sa) * sr, sy = land.heightAt(sxp, szp), sry = Math.atan2(tx - sxp, tz - szp);
      addFoundation(B, land, sxp, sy, szp, sry, 3.8, 2.6, 0.04, theme.stone);
      stamp(B, `stall:${t.region}`, P => stall(P, 0, 0, 0, 0, theme), sxp, sy, szp, sry); stampSolid(`stall:${t.region}`, sxp, sy, szp, sry, { noClimb: true }); }
    // Town / village dressing (all grounded to minCornerY - 1.5 m)
    const prop = (kind, a, d, width, face = true, rad = 0) => {
      if (!pre[kind]) return;
      const x = tx + Math.cos(a) * d, z = tz + Math.sin(a) * d, y = land.heightAt(x, z), ry = face ? Math.atan2(tx - x, tz - z) : a;
      if (kind === 'well' || kind === 'bell_pavilion' || kind === 'hokora') addFoundation(B, land, x, y, z, ry, width * 0.95, width * 0.95, 0.04, theme.stone);
      B.place(kind, x, y, z, ry, width);
      if (rad) solid(kind, x, y, z, ry, width, { noClimb: kind !== 'bell_pavilion' });
    };
    const pr = walled ? 20.5 : 13.5;
    if (walled) prop('well', Math.PI * 0.75, pr, 2.6, true, 1.3);
    if (walled || arch === 'mountain' || arch === 'forest') prop('bell_pavilion', Math.PI * 1.25, pr, 5, true, 2.6);
    prop('hokora', Math.PI * 1.75, pr + 0.5, 1.8, true, 0.9);
    if (walled) prop('gissha', Math.PI / 4 - 0.33, 19.5, 4.6, false, 1.6);
    prop('rice_bales', Math.PI / 4 + 0.16, pr + 2.5, 2.2, true, 1.1);
    prop('sake_barrels', Math.PI / 4 - 0.12, pr + 2.8, 1.6, true, 0.8);

    // Regional courtyard & plaza landmarks (banners, coastal fishing racks, frost/caldera fire braziers, desert canopies, ruin obelisks)
    addRegionalAccents(B, land, col, fireAt, t, theme, walled, r, clearOfStreets, clearOfHouses);

    // Only walled capitals have castle walls, 8 yagura gate towers, and gate Jizo statues
    if (walled) {
      for (let k = 0; k < 4; k++) for (const s of [-1, 1]) {
        const a = (k / 4) * Math.PI * 2, d = t.r - 5, x = tx + Math.cos(a) * d - Math.sin(a) * s * 4.2, z = tz + Math.sin(a) * d + Math.cos(a) * s * 4.2;
        if (pre.jizo) { const y = land.heightAt(x, z); addFoundation(B, land, x, y, z, 0, 1.1, 1.1, 0.04, theme.stone); B.place('jizo', x, y, z, Math.atan2(tx - x, tz - z), 0.8); solid('jizo', x, y, z, Math.atan2(tx - x, tz - z), 0.8, { noClimb: true }); }
      }
      if (pre.bamboo && arch !== 'snow' && arch !== 'desert') for (let i = 0, n = 0; i < 40 && n < 8; i++) {
        const a = r() * Math.PI * 2, d = t.r - 7 - r() * 4, x = tx + Math.cos(a) * d, z = tz + Math.sin(a) * d;
        if (!clearOfStreets(x, z, 2.5) || !clearOfHouses(x, z, 2)) continue;
        B.place('bamboo', x, land.heightAt(x, z), z, r() * 6, 3 + r()); col.circle(x, z, 0.8, land.heightAt(x, z) + 6, { noClimb: true }); n++;
      }
      const N = 72;
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2, gate = Math.abs(Math.sin(a * 2)) < 0.09;
        const x = tx + Math.cos(a) * t.r, z = tz + Math.sin(a) * t.r, y = land.heightAt(x, z), len = (2 * Math.PI * t.r) / N + 0.3;
        if (!gate) {
          const minWallY = footprintMinY(land, x, z, -a, 3.0, len);
          const wallBot = minWallY - 1.5, wallTop = y + 2.2, wallH = Math.max(2.6, wallTop - wallBot);
          B.add('stone', place(box(3, wallH, len), x, wallBot + wallH * 0.5, z, -a), theme.stone, 3);
          col.box(x, z, -a, 1.5, len / 2, y + 2.2); col.box(x, z, -a, 0.72, len / 2, y + 5.3);
          B.add('plaster', place(box(1.2, 2.8, len), x, y + 3.6, z, -a), theme.wallPlaster);
          B.add('wood', place(box(1.25, 0.2, len), x, y + 4.4, z, -a), theme.woodDark);
          for (const s of [-1, 1]) B.add('roof', place(box(1.2, 0.18, len + 0.1), x + Math.cos(a) * s * 0.45, y + 5.2, z + Math.sin(a) * s * 0.45, -a, 0, -s * 0.45), theme.roof, 1.2);
        }
      }
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2;
        for (const s of [-1, 1]) {
          const aa = a + s * 0.12, x = tx + Math.cos(aa) * t.r, z = tz + Math.sin(aa) * t.r, y = land.heightAt(x, z);
          addFoundation(B, land, x, y, z, -aa, 7.0, 7.0, 2.5, theme.stone);
          col.box(x, z, -aa, 3.5, 3.5, y + 2.5);
          const yKey = `yagura:${t.region}`;
          stamp(B, yKey, P => house(P, 0, 0, 0, 0, 5.5, 5.5, 3.4, r, 'house', theme), x, y + 1.6, z, -aa + Math.PI / 2); stampSolid(yKey, x, y + 1.6, z, -aa + Math.PI / 2);
        }
        if (k === 3 || t.start) {
          const gx = tx + Math.cos(a) * (t.r + 16), gz = tz + Math.sin(a) * (t.r + 16), gy = land.heightAt(gx, gz), gry = -a + Math.PI / 2;
          if (pre.torii) for (const sx of [-1, 1]) addFoundation(B, land, gx + sx * 3.1 * Math.cos(gry), gy, gz - sx * 3.1 * Math.sin(gry), gry, 1.4, 1.4, 0.08, theme.stone);
          glbOr(B, 'torii', gx, gy, gz, gry, 11, () => torii(B, gx, gy, gz, gry, 1.3, col));
          if (pre.torii) solid('torii', gx, gy, gz, gry, 11);
        }
      }
    } else {
      // Open villages: welcoming entrance torii / wooden signpost arch on the south approach (no walls!)
      const gx = tx, gz = tz + t.r * 0.78, gy = land.heightAt(gx, gz);
      if (arch !== 'desert') {
        if (pre.torii) for (const sx of [-1, 1]) addFoundation(B, land, gx + sx * 2.4, gy, gz, 0, 1.2, 1.2, 0.08, theme.stone);
        glbOr(B, 'torii', gx, gy, gz, 0, 8.5, () => torii(B, gx, gy, gz, 0, 1.0, col));
        if (pre.torii) solid('torii', gx, gy, gz, 0, 8.5);
      }
    }
    flush(B, t.id, t);
  }

  for (const b of BOSS_SITES) { // each Warden's ground, built from its lore (world/Arenas.js); the way in faces the continent's centre
    const B = new Buckets();
    buildArena({ B, col, land, pre, place, box, cyl, paveRing, paveStrip, drape, lanternAt, fireAt, solid }, b);
    flush(B, `arena_${b.warden}`);
    group.children.at(-1).userData.far = { x: b.p[0], z: b.p[1], d: ARENA_CULL };
  }

  group.userData.colliders = col;
  // the lanterns' flames and lights (main.ts adds fireFx to the scene itself: its lights move, places' children are frozen)
  const fire = lanternFires(fires, fireTints, Uint8Array.from(fireOwn));
  group.userData.fireFx = fire.fx; group.userData.updateFires = fire.update;
  group.userData.updateLOD = cam => { // near towns: full buildings near the camera, decimated past them, props; others: decimated buildings only
    if (flatPending.length) flatColors();
    for (const g of group.children) {
      const F = g.userData.far; if (F) g.visible = group.userData.showAll || Math.hypot(cam.x - F.x, cam.z - F.z) < F.d; // (an arena past the haze: not drawn; all of them while main.ts warms the shaders)
      const L = g.userData.lod; if (!L) continue;
      const d = Math.hypot(cam.x - L.x, cam.z - L.z), near = L.near ? d < L.r + 20 : d < L.r; // 20 m hysteresis
      g.visible = d < L.cull; // beyond the haze: not drawn at all
      if (near !== L.near) {
        L.near = near;
        for (const s of L.sets) if (s.mode === 'detail') s.inst.visible = near;
        for (const k of L.kinds) if (near) { k.split = false; for (const im of k.flat) im.visible = false; } else farKind(k); // (splitTown shows the near and far ones)
        if (!near) L.at.set(1e9, 1e9);
      }
      if (near && Math.abs(cam.x - L.at.x) + Math.abs(cam.z - L.at.y) > 3) { L.at.set(cam.x, cam.z); splitTown(L, cam); }
    }
  };
  // stable hamlets (data/world.js HAMLETS): a stable, a fenced paddock of horses and a few houses, no walls
  for (const h of HAMLETS) {
    const B = new Buckets(), r = rng(h.p[0] * 17 + h.p[1] * 5), [hx, hz] = h.p;
    const near = TOWNS.find(t => h.id === `stable_${t.id}`), ry = near ? Math.atan2(near.p[0] - hx, near.p[1] - hz) : Math.atan2(-hx, -hz); // faces its town / the continent's centre
    stables.push(hamlet(B, col, land, pre, h, hx, hz, ry, r, solid, stampSolid));
    flush(B, h.id, { p: h.p, r: HAMLET_R, cull: HAMLET_CULL });
  }
  // the Outer Lands' harbours, ruins and islet shrines (world/Coastal.js), into the same buckets and materials
  const coastal = buildCoastal({ land, col, Buckets, flush, box, cyl, place, local, stamp, stampSolid, torii, lanternAt, house, pre, solid, rng, fireAt });
  group.add(coastal.ponds); group.userData.coastal = coastal.sites; // [{ id, name, x, z, kind: 'harbour' | 'ruin' | 'islet' }] (main.ts: the map)
  group.userData.stables = stables; // [{ id, name, x, z, ry }] (world/Stables.ts: stablehands + map markers)
  // doors swing to their `want` (0 shut, 1 open; world/Interiors.ts sets it on F). An open door left behind closes
  // once the player is DOOR_CLOSE_DIST m away
  const touched = new Set(); // (kept: no new Set per frame)
  group.userData.updateDoors = (p, dt) => {
    touched.clear();
    for (const d of allDoors) {
      if (d.want && Math.abs(p.x - d.at.x) + Math.abs(p.z - d.at.z) > DOOR_CLOSE_DIST * 1.5 && Math.hypot(p.x - d.at.x, p.z - d.at.z) > DOOR_CLOSE_DIST) d.want = 0;
      if (d.open === d.want) continue;
      d.open = d.want ? Math.min(1, d.open + dt * 2.2) : Math.max(0, d.open - dt * 1.6);
      setLeaves(d); touched.add(d.im); d.block.off = d.open > 0.6; // (open: walk in)
    }
    for (const im of touched) im.instanceMatrix.needsUpdate = true;
  };
  group.userData.doors = doors; // [{ id, kind, town, x, y, z, ry, model }] entrance of every generated building (see flush)
  return group;
}

// A single landmark piece at the origin (used by the gallery page).
let _props = null;
export function buildProp(kind) {
  _props ??= materials(textures());
  const B = new Buckets(), r = rng(kind.length * 17);
  if (['house', 'two', 'kura'].includes(kind)) house(B, 0, 0, 0, 0, 9, 7, 3.8, r, kind);
  else if (kind === 'pagoda') pagoda(B, 0, 0, 0, 3);
  else if (kind === 'torii') torii(B, 0, 0, 0, 0, 1);
  else if (kind === 'lantern') lantern(B, 0, 0, 0);
  else if (kind === 'sakura') sakura(B, 0, 0, 0, r);
  const g = new THREE.Group();
  for (const [k, list] of Object.entries(B.b)) g.add(new THREE.Mesh(mergeGeometries(list), _props[k]));
  _props.shoji.emissiveIntensity = 0.6;
  return g;
}
