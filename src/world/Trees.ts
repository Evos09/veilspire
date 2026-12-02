/**
 * The leafy trees, modelled in code: full, rounded crowns soft as cloud, every one solid to its heart.
 *  - A crown is a few clumps. Each clump is an opaque lumpy core (the dark inside of the crown: no sky shows through a
 *    full tree, and nothing in it is hollow) under a fringe of leaf cards, each a small textured cluster of leaves cut
 *    out of one shared atlas (leafAtlas, painted here at load: broad leaves, needles, hanging willow strands, and a
 *    solid tile for the cores). The cards turn to face whoever looks at them (the camera, or the sun when the shadow is
 *    drawn: Flora.js LEAF_GLSL), so a crown reads full from any side and from under it; that is what makes it fluffy.
 *  - The normals of cards and cores point out from the crown's middle (blended with their clump's own), so a crown is
 *    lit like one soft ball, not like a heap of facets; its colour runs from dark inside and underneath to bright at the
 *    sunlit top, and the sun shines through the leaves you see against it (Flora.js).
 *  - Trunks flare into roots that run under the ground, so a tree on a slope stands in the soil, not on it.
 * Types: autumn (Amberwood's maples), pine, snowpine, willow, umbrella (the plains' lone trees), glowtree (Duskbloom),
 * and the small fruit trees of the forage (fruitCrown). Sizes in metres, standing on the origin, y up.
 * Author: Claude.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type V3 = [number, number, number];
/** A deterministic random stream (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------- the leaf atlas (512 px, four 256 px tiles)
/** Atlas tiles: 0 broad leaves, 1 needles, 2 hanging strands, 3 solid leaves (the cores: never cut out, Flora.js). */
export const TILE = { leaf: 0, needle: 1, strand: 2, solid: 3 } as const;
const AT = 1024, TS = 256;
let atlas: THREE.DataTexture | null = null;
/** The shared leaf texture: crisp high-res grey leaves (the vertex colour tints them), cut out by alpha. Painted once. */
export function leafAtlas(): THREE.Texture {
  if (atlas) return atlas;
  const cv = document.createElement('canvas'); cv.width = cv.height = AT;
  const g = cv.getContext('2d')!, r = rng(9);
  g.scale(2, 2); // paint in the same 512x512 logical coordinate space at 2x resolution for razor-sharp foliage edges!
  /** One leaf: a pointed oval `l` long and `w` wide at (x, y), pointing `a` (radians), grey `v`, with a darker midrib. */
  const leaf = (x: number, y: number, a: number, l: number, w: number, v: number) => {
    g.save(); g.translate(x, y); g.rotate(a);
    g.beginPath(); g.moveTo(-l / 2, 0); g.quadraticCurveTo(-l * 0.1, -w, l / 2, 0); g.quadraticCurveTo(-l * 0.1, w, -l / 2, 0); g.closePath();
    g.fillStyle = `rgb(${v},${v},${v})`; g.fill();
    g.strokeStyle = `rgb(${v * 0.72 | 0},${v * 0.72 | 0},${v * 0.72 | 0})`; g.lineWidth = 1.2; g.beginPath(); g.moveTo(-l / 2, 0); g.lineTo(l * 0.38, 0); g.stroke();
    g.restore();
  };
  // 0: a rounded spray of broad leaves, denser at the middle (so it keeps its fill far off: mip levels thin cut-outs)
  for (let i = 0; i < 150; i++) {
    const d = 104 * Math.sqrt(r()) * (i < 40 ? 0.55 : 1), a = r() * Math.PI * 2;
    leaf(128 + Math.cos(a) * d, 128 + Math.sin(a) * d * 0.92, a + (r() - 0.5) * 1.2, 26 + r() * 14, 10 + r() * 5, 150 + r() * 105 | 0);
  }
  // 1: a tuft of needles: short pairs close along many twigs, thick at the middle
  g.lineCap = 'round';
  for (let t = 0; t < 11; t++) {
    const a = t / 11 * Math.PI * 2 + r() * 0.4, L = 62 + r() * 38;
    for (let s = 6; s < L; s += 5) {
      const x = TS + 128 + Math.cos(a) * s, y = 128 + Math.sin(a) * s, k = 1 - s / L * 0.5;
      for (const side of [-1, 1]) {
        const b = a + side * (0.55 + r() * 0.35), n = (13 + r() * 9) * k, v = 150 + r() * 100 | 0;
        g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = 3.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(b) * n, y + Math.sin(b) * n); g.stroke();
      }
    }
    g.strokeStyle = 'rgb(105,105,105)'; g.lineWidth = 3; g.beginPath(); g.moveTo(TS + 128, 128); g.lineTo(TS + 128 + Math.cos(a) * L, 128 + Math.sin(a) * L); g.stroke();
  }
  for (let i = 0; i < 40; i++) { const a = r() * Math.PI * 2, d = 34 * Math.sqrt(r()); leaf(TS + 128 + Math.cos(a) * d, 128 + Math.sin(a) * d, a, 26, 6, 140 + r() * 80 | 0); } // (a dense middle)
  // 2: willow strands hanging from the top edge
  for (let s = 0; s < 11; s++) {
    let x = 18 + s * 21 + r() * 8;
    for (let y = 8; y < 246; y += 9) { x += (r() - 0.5) * 3; leaf(x, TS + y, Math.PI / 2 + (r() - 0.5) * 0.5, 22 + r() * 6, 5 + r() * 2, 160 + r() * 90 | 0); }
  }
  // 3: solid: a full sheet of leaves over mid grey
  g.fillStyle = 'rgb(128,128,128)'; g.fillRect(TS, TS, TS, TS);
  g.save(); g.beginPath(); g.rect(TS, TS, TS, TS); g.clip();
  for (let i = 0; i < 260; i++) leaf(TS + r() * TS, TS + r() * TS, r() * Math.PI * 2, 24 + r() * 14, 9 + r() * 5, 120 + r() * 120 | 0);
  g.restore();
  const img = g.getImageData(0, 0, AT, AT), px = img.data;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] < 10) { px[i] = px[i + 1] = px[i + 2] = 165; px[i + 3] = 0; } // (bare texels take a leaf grey: no dark rims when mip levels blend them in)
  atlas = new THREE.DataTexture(new Uint8Array(px.buffer), AT, AT, THREE.RGBAFormat);
  atlas.colorSpace = THREE.SRGBColorSpace; atlas.generateMipmaps = true; atlas.minFilter = THREE.LinearMipmapLinearFilter; atlas.magFilter = THREE.LinearFilter;
  atlas.anisotropy = 4; atlas.needsUpdate = true; atlas.name = 'leafAtlas';
  return atlas;
}
/** A tile's corner: (cx, cy) in -1..1 of a card, to atlas uv. Canvas rows run down and texture rows up: the top of a tile is its low v. */
const tileUV = (tile: number, cx: number, cy: number): [number, number] => [(tile % 2) * 0.5 + (cx * 0.47 + 0.5) * 0.5, (tile >> 1) * 0.5 + (0.5 - cy * 0.47) * 0.5];

// ---------------------------------------------------------------- crowns
/** One clump of a crown: centre, radii, colour. */
export interface Clump { c: V3; r: V3; col: string }
interface CrownOpts {
  /** card size (m) at a clump of radius 1.6 (cards scale with their clump, gently) */ card: number;
  tile?: number; /** card height / width */ aspect?: number;
  /** cards per m² of clump surface */ density?: number;
  /** colour of the snow that lies on the upward cards (snowpine) */ snow?: string;
  seed: number;
}
/** Leaf geometry under construction: cores first in the index (drawn first, they hide the cards behind them). */
class Leaves {
  pos: number[] = []; nor: number[] = []; col: number[] = []; uv: number[] = []; off: number[] = [];
  core: number[] = []; cards: number[] = []; n = 0; pad = 0;
  vert(p: V3, n: V3, c: THREE.Color, u: [number, number], o: [number, number]) {
    this.pos.push(...p); this.nor.push(...n); this.col.push(c.r, c.g, c.b); this.uv.push(...u); this.off.push(...o); return this.n++;
  }
  /** A card centred at p, `w` wide and `h` tall, turned `a` in its plane. */
  card(p: V3, n: V3, c: THREE.Color, w: number, h: number, a: number, tile: number) {
    const ca = Math.cos(a), sa = Math.sin(a), i0 = this.n;
    for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const ox = cx * w / 2, oy = cy * h / 2;
      this.vert(p, n, c, tileUV(tile, cx, cy), [ox * ca - oy * sa, ox * sa + oy * ca]);
    }
    this.cards.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    this.pad = Math.max(this.pad, Math.hypot(w, h) / 2);
  }
  /** A closed solid (any geometry) as part of the crown's core, normals out from the crown's middle `mid`. */
  solid(geo: THREE.BufferGeometry, mid: V3, R: number, base: THREE.Color, shade: (y: number, inner: number) => number, snow: THREE.Color | null = null) {
    const g = geo, p = g.getAttribute('position'), gn = g.getAttribute('normal'), i0 = this.n, c = new THREE.Color(), fr = (v: number) => v - Math.floor(v);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), d = Math.hypot(x - mid[0], y - mid[1], z - mid[2]) || 1;
      const n = norm([(x - mid[0]) / d * 0.55 + gn.getX(i) * 0.45, (y - mid[1]) / d * 0.55 + gn.getY(i) * 0.45, (z - mid[2]) / d * 0.55 + gn.getZ(i) * 0.45]);
      c.copy(base).multiplyScalar(shade(n[1], Math.min(1, d / R)) * 0.78);
      if (snow && gn.getY(i) > 0.45) c.lerp(snow, 0.7);
      this.vert([x, y, z], n, c, tileUV(TILE.solid, fr(x * 0.6 + z * 0.35) * 1.6 - 0.8, fr(y * 0.5 + x * 0.2) * 1.6 - 0.8), [0, 0]); // (inside the solid tile, clear of its edges)
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.core.push(i0 + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) this.core.push(i0 + i);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aOff', new THREE.Float32BufferAttribute(this.off, 2));
    g.setIndex([...this.core, ...this.cards]);
    g.computeBoundingBox(); g.boundingBox!.expandByScalar(this.pad); // (a card reaches past its centre: the box and sphere hold all of it)
    g.boundingSphere = g.boundingBox!.getBoundingSphere(new THREE.Sphere());
    g.userData.cards = this.cards.length / 6;
    return g;
  }
}
const norm = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
/** Light by place in the crown: dark inside and underneath, bright on the outside and the top. */
const SHADE = (ny: number, inner: number) => 0.5 + 0.38 * (0.5 + 0.5 * ny) + 0.3 * inner;
/** n points spread evenly over a sphere (Fibonacci), i of n. */
const fib = (i: number, n: number): V3 => { const y = 1 - (2 * i + 1) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963; return [Math.cos(a) * r, y, Math.sin(a) * r]; };
/** A lumpy closed ball, radii r, at c (a clump's core). */
function lump(c: V3, r: V3, seed: number) {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + 0.16 * Math.sin(x * 4.1 + seed) * Math.cos(y * 3.7 + z * 2.9 + seed * 1.7);
    p.setXYZ(i, c[0] + x * r[0] * k, c[1] + y * r[1] * k, c[2] + z * r[2] * k);
  }
  g.computeVertexNormals();
  return g;
}
/** The leaves of a crown of clumps: their cores and their cards. */
function crown(L: Leaves, clumps: Clump[], o: CrownOpts) {
  const r = rng(o.seed), mid: V3 = [0, 0, 0];
  for (const k of clumps) for (let a = 0; a < 3; a++) mid[a] += k.c[a] / clumps.length;
  let R = 0; for (const k of clumps) R = Math.max(R, Math.hypot(k.c[0] - mid[0], k.c[1] - mid[1], k.c[2] - mid[2]) + Math.max(...k.r));
  const c = new THREE.Color(), base = new THREE.Color(), snow = o.snow ? new THREE.Color(o.snow) : null;
  clumps.forEach((k, ki) => {
    base.set(k.col);
    L.solid(lump(k.c, [k.r[0] * 0.8, k.r[1] * 0.8, k.r[2] * 0.8], o.seed + ki * 3.1), mid, R, base, SHADE, snow);
    const area = (4 * Math.PI * (k.r[0] * k.r[1] + k.r[1] * k.r[2] + k.r[0] * k.r[2])) / 3, n = Math.max(10, Math.round(area * (o.density ?? 0.9))); // (an ellipsoid's surface, near enough)
    const kr = Math.max(...k.r);
    for (let i = 0; i < n; i++) {
      const d = fib(i, n); if (d[1] < -0.55 && r() < 0.25) continue; // (a few fewer underneath: seen only from below)
      const s = 0.8 + r() * 0.22, p: V3 = [k.c[0] + d[0] * k.r[0] * s, k.c[1] + d[1] * k.r[1] * s, k.c[2] + d[2] * k.r[2] * s];
      const dm = Math.hypot(p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]) || 1;
      const n3 = norm([(p[0] - mid[0]) / dm * 0.6 + d[0] * 0.4, (p[1] - mid[1]) / dm * 0.6 + d[1] * 0.4, (p[2] - mid[2]) / dm * 0.6 + d[2] * 0.4]);
      c.copy(base).offsetHSL((r() - 0.5) * 0.03, (r() - 0.5) * 0.08, (r() - 0.5) * 0.06).multiplyScalar(SHADE(n3[1], Math.min(1, dm / R)));
      if (snow && d[1] > 0.2 && r() < 0.8) c.lerp(snow, 0.6); // (needles dusted white on the upper side of its tier)
      const w = o.card * (0.8 + r() * 0.4) * Math.pow(kr / 1.6, 0.35);
      L.card(p, n3, c, w, w * (o.aspect ?? 1), o.tile === TILE.strand ? (r() - 0.5) * 0.25 : r() * Math.PI * 2, o.tile ?? TILE.leaf);
    }
  });
}

// ---------------------------------------------------------------- trunks and branches
/** Bark under construction (vertex coloured, normals from the shape). */
class Bark {
  parts: THREE.BufferGeometry[] = [];
  /** A tapering tube along points, radius per point, `sides` round; roots: the first ring is lumpy (buttresses). */
  tube(pts: V3[], radii: number[], col: string, sides = 7, roots = 0) {
    const pos: number[] = [], colr: number[] = [], uv: number[] = [], idx: number[] = [], c = new THREE.Color(col), t = new THREE.Color(), up = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
    let vDist = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)];
      if (i > 0) vDist += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1], p[2] - pts[i - 1][2]);
      d.set(q[0] - o[0], q[1] - o[1], q[2] - o[2]).normalize();
      up.set(0, 0, 1); if (Math.abs(d.z) > 0.9) up.set(1, 0, 0);
      a.crossVectors(d, up).normalize(); b.crossVectors(d, a).normalize();
      for (let s = 0; s <= sides; s++) {
        const th = (s / sides) * Math.PI * 2, k = roots && i < 2 ? 1 + roots * Math.max(0, Math.cos(th * 5 + 0.4)) * (i ? 0.45 : 1) : 1, rr = radii[i] * k;
        pos.push(p[0] + (a.x * Math.cos(th) + b.x * Math.sin(th)) * rr, p[1] + (a.y * Math.cos(th) + b.y * Math.sin(th)) * rr, p[2] + (a.z * Math.cos(th) + b.z * Math.sin(th)) * rr);
        uv.push((s / sides) * 2.0, vDist * 0.42);
        t.copy(c).multiplyScalar(0.82 + 0.18 * Math.sin(th * 3 + i * 1.7) * Math.sin(i * 2.3 + s)); colr.push(t.r, t.g, t.b);
      }
    }
    const W = sides + 1;
    for (let i = 0; i < pts.length - 1; i++) for (let s = 0; s < sides; s++) { const v = i * W + s; idx.push(v, v + W, v + 1, v + 1, v + W, v + W + 1); }
    const top = pos.length / 3, p = pts[pts.length - 1]; pos.push(...p); uv.push(0.5, vDist * 0.42); t.copy(c).multiplyScalar(0.7); colr.push(t.r, t.g, t.b); // (closed at the top)
    for (let s = 0; s < sides; s++) idx.push((pts.length - 1) * W + s, top, (pts.length - 1) * W + s + 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    g.computeVertexNormals();
    this.parts.push(g);
  }
  /** A limb from a to b, bowed up by `bow` m in its middle. */
  limb(a: V3, b: V3, r0: number, r1: number, col: string, bow = 0.3) {
    const m: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + bow, (a[2] + b[2]) / 2];
    this.tube([a, m, b], [r0, (r0 + r1) / 2, r1], col, 5);
  }
  geometry() { return mergeGeometries(this.parts.map(g => g.index ? g.toNonIndexed() : g)); }
}
/** A trunk from under the ground (its roots: dark, flared buttresses) up to `h`, leaning `lean` m at the top toward +x. */
function trunk(B: Bark, h: number, r0: number, r1: number, col: string, lean = 0, sides = 8) {
  const n = 6, pts: V3[] = [[0, -0.95, 0]], radii = [r0 * 1.52];
  for (let i = 0; i <= n; i++) { const t = i / n, y = t * h; pts.push([lean * t * t, y, Math.sin(t * Math.PI) * lean * 0.25]); radii.push((i === 0 ? r0 * 1.58 : r0 + (r1 - r0) * Math.pow(t, 0.78)) * (i === 1 ? 1.12 : 1)); }
  B.tube(pts, radii, col, sides, 0.48);
}

// ---------------------------------------------------------------- the trees
export interface TreeShape {
  bark: THREE.BufferGeometry; leaves: THREE.BufferGeometry;
  /** trunk radius at a man's height (m: the collider, Flora.js SOLID) */ trunkR: number;
  /** crown radius (m: the shade under it, main.ts CROWN) */ crownR: number;
}
const ring = (n: number, f: (a: number, i: number) => Clump, a0 = 0) => Array.from({ length: n }, (_, i) => f(a0 + (i / n) * Math.PI * 2, i));

/** Every leafy tree of world/Flora.js, by type (built when asked: each is a few thousand vertices). */
export const TREES: Record<string, () => TreeShape> = {
  // Amberwood's maples: a full round crown in reds, oranges and gold
  autumn: () => {
    const B = new Bark(), L = new Leaves(), bark = '#5e4632';
    trunk(B, 5.6, 0.42, 0.22, bark, 0.25);
    const cols = ['#c23c1c', '#d65a24', '#e0862c', '#b8341e', '#e8a636', '#cc4a20'];
    const clumps: Clump[] = [{ c: [0.2, 7.9, 0], r: [2.1, 1.9, 2.1], col: cols[0] }, { c: [0.1, 5.6, 0.1], r: [1.5, 1.2, 1.5], col: cols[3] },
      ...ring(5, (a, i) => ({ c: [0.2 + Math.cos(a) * 2.1, 6.4 + (i % 2) * 0.6, Math.sin(a) * 2.1], r: [1.75, 1.55, 1.75], col: cols[(i + 1) % cols.length] })),
      ...ring(3, (a, i) => ({ c: [0.2 + Math.cos(a) * 1.1, 9.1, Math.sin(a) * 1.1], r: [1.35, 1.2, 1.35], col: cols[(i + 2) % cols.length] }), 0.6)];
    for (const k of clumps.slice(2, 7)) {
      const mx = k.c[0] * 0.55, my = (4.2 + k.c[1]) * 0.5, mz = k.c[2] * 0.55;
      B.limb([0.05, 4.2, 0], [k.c[0] * 0.78, k.c[1] - 0.35, k.c[2] * 0.78], 0.17, 0.06, bark, 0.32);
      B.limb([mx, my, mz], [k.c[0] * 0.92, k.c[1] + 0.55, k.c[2] * 0.65], 0.09, 0.04, bark, 0.18);
    }
    crown(L, clumps, { card: 1.38, density: 1.05, seed: 11 });
    return { bark: B.geometry(), leaves: L.geometry(), trunkR: 0.42, crownR: 3.6 };
  },
  // the plains' lone trees: a wide, flat-topped crown on a trunk that forks into gnarly boughs
  umbrella: () => {
    const B = new Bark(), L = new Leaves(), bark = '#54443a';
    trunk(B, 4.6, 0.44, 0.3, bark, 0.18);
    const tips: V3[] = [[2.6, 7.4, 0.4], [-2.2, 7.2, 1.4], [-0.6, 7.6, -2.4], [1.4, 7.3, -2.1]];
    for (const t of tips) {
      B.limb([0.1, 4.4, 0], t, 0.22, 0.09, bark, 0.45);
      B.limb([t[0] * 0.55, 5.9, t[2] * 0.55], [t[0] * 1.15, t[1] + 0.4, t[2] * 0.85], 0.11, 0.05, bark, 0.2);
    }
    const cols = ['#56702e', '#4c6628', '#62783a', '#4a6226'];
    const clumps: Clump[] = [{ c: [0.1, 8.4, 0], r: [2.4, 0.92, 2.4], col: cols[0] },
      ...ring(6, (a, i) => ({ c: [Math.cos(a) * 2.95, 7.9 + (i % 2) * 0.38, Math.sin(a) * 2.95], r: [1.95, 0.86, 1.95], col: cols[(i + 1) % cols.length] }), 0.3)];
    crown(L, clumps, { card: 1.32, density: 1.08, seed: 21 });
    return { bark: B.geometry(), leaves: L.geometry(), trunkR: 0.44, crownR: 4.4 };
  },
  // pines: tiers of needles round a straight trunk
  pine: () => conifer(31, '#346a3c', null),
  snowpine: () => conifer(41, '#325a48', '#eef3fa'),
  // the marsh willows: a rounded crown and long strands hanging round it nearly to the water
  willow: () => {
    const B = new Bark(), L = new Leaves(), bark = '#5a5040';
    trunk(B, 4.8, 0.62, 0.36, bark, 0.6, 9);
    const cols = ['#7a9a44', '#6c8c3a', '#86a64c'];
    const clumps: Clump[] = [{ c: [0.6, 6.6, 0], r: [2.3, 1.5, 2.3], col: cols[0] }, ...ring(5, (a, i) => ({ c: [0.6 + Math.cos(a) * 1.9, 6.0, Math.sin(a) * 1.9], r: [1.6, 1.2, 1.6], col: cols[(i + 1) % 3] }))];
    for (const k of clumps.slice(1)) B.limb([0.4, 4.4, 0], [k.c[0] * 0.8, k.c[1] - 0.3, k.c[2] * 0.8], 0.2, 0.08, bark, 0.3);
    crown(L, clumps, { card: 1.25, seed: 51 });
    const r = rng(52), c = new THREE.Color(), mid: V3 = [0.6, 6.2, 0];
    for (let ringN = 0; ringN < 3; ringN++) for (let i = 0; i < 18; i++) { // the strands: long cards hanging down round the crown
      const a = (i + ringN * 0.33) / 18 * Math.PI * 2, R = 2.4 + ringN * 0.7 + r() * 0.3, len = 2.6 + r() * 1.2, p: V3 = [mid[0] + Math.cos(a) * R, 6.3 - ringN * 0.35 - len / 2, Math.sin(a) * R];
      c.set(cols[(i + ringN) % 3]).multiplyScalar(0.85 + 0.25 * r());
      L.card(p, norm([Math.cos(a), 0.15, Math.sin(a)]), c, 0.9 + r() * 0.3, len, (r() - 0.5) * 0.12, TILE.strand);
    }
    return { bark: B.geometry(), leaves: L.geometry(), trunkR: 0.6, crownR: 3.6 };
  },
  // Duskbloom's trees: violet and rose, glowing faintly (Flora.js GLOW)
  glowtree: () => {
    const B = new Bark(), L = new Leaves(), bark = '#3a3248';
    trunk(B, 4.6, 0.36, 0.2, bark, 0.4);
    const cols = ['#a060e0', '#d070c0', '#8a5ad8', '#c080f0'];
    const clumps: Clump[] = [{ c: [0.4, 6.8, 0], r: [1.8, 1.6, 1.8], col: cols[0] }, ...ring(5, (a, i) => ({ c: [0.4 + Math.cos(a) * 1.7, 5.9 + (i % 2) * 0.5, Math.sin(a) * 1.7], r: [1.4, 1.25, 1.4], col: cols[(i + 1) % 4] }), 0.5)];
    for (const k of clumps.slice(1)) B.limb([0.3, 4.0, 0], [k.c[0] * 0.75, k.c[1] - 0.3, k.c[2] * 0.75], 0.13, 0.06, bark, 0.25);
    crown(L, clumps, { card: 1.15, seed: 61 });
    return { bark: B.geometry(), leaves: L.geometry(), trunkR: 0.36, crownR: 3.0 };
  },
};
/**
 * A conifer: tiers of needles, each a broad flattened clump, narrowing up the trunk to a slim leader (snow on the upper
 * side of each, if `snow`). Round under as well as over: from beneath, the camera sees needles, not a flat underside.
 */
function conifer(seed: number, green: string, snow: string | null): TreeShape {
  const B = new Bark(), L = new Leaves(), tiers = 6, clumps: Clump[] = [], bark = '#5a4634';
  trunk(B, 11.4, 0.40, 0.06, bark, 0.10, 7);
  for (let k = 0; k < tiers; k++) {
    const rad = 2.75 - k * 0.39, y = 2.85 + k * 1.44, a0 = k * 2.15;
    const col = k % 2 ? green : shadeHex(green, 0.90);
    // Natural radiating Japanese cedar / mountain fir boughs with irregular asymmetric foliage clusters
    const branches = k < 3 ? 3 : 2;
    for (let j = 0; j < branches; j++) {
      const a = a0 + (j / branches) * Math.PI * 2;
      const reach = rad * (0.48 + (j % 2) * 0.14);
      const bx = Math.cos(a) * reach, bz = Math.sin(a) * reach;
      B.limb([0, y + 0.25, 0], [bx * 1.25, y - 0.18, bz * 1.25], 0.11 - k * 0.012, 0.035, bark, -0.14);
      clumps.push({ c: [bx, y + (j % 2) * 0.18, bz], r: [rad * 0.68, 0.72 - k * 0.04, rad * 0.68], col });
    }
  }
  clumps.push({ c: [0.06, 11.2, 0], r: [0.55, 1.15, 0.55], col: green });
  crown(L, clumps, { card: 0.96, tile: TILE.needle, density: 1.18, seed, snow: snow ?? undefined });
  return { bark: B.geometry(), leaves: L.geometry(), trunkR: 0.40, crownR: 2.8 };
}
/** A hex colour made lighter or darker by k. */
const shadeHex = (hex: string, k: number) => `#${new THREE.Color(hex).multiplyScalar(k).getHexString()}`;

/**
 * The crown of one of the forage's small fruit trees (world/Forage.ts SHAPES.tree): four clumps the colour `col`,
 * centred where its old faceted clumps were.
 */
export function fruitCrown(col: string, seed = 71): THREE.BufferGeometry {
  const L = new Leaves();
  crown(L, [{ c: [0.1, 2.25, 0], r: [0.82, 0.6, 0.82], col }, { c: [0.72, 1.95, 0.25], r: [0.48, 0.44, 0.48], col }, { c: [-0.62, 1.95, -0.3], r: [0.46, 0.42, 0.46], col }, { c: [0, 2.0, 0.66], r: [0.42, 0.38, 0.42], col }],
    { card: 0.62, density: 3.2, seed });
  return L.geometry();
}

/** A stump (what is left of a felled tree, world/Woodcutting.ts): bark round, the pale cut on top. 0.65 m from the tree's foot (a tree stands 0.3 m sunk), radius 1. */
export function stumpGeometry(): THREE.BufferGeometry {
  const B = new Bark();
  B.tube([[0, -0.6, 0], [0, 0.1, 0], [0, 0.4, 0], [0, 0.65, 0]], [1.3, 1.25, 1.0, 0.96], '#4a3828', 9, 0.3);
  const cut = new THREE.CircleGeometry(0.94, 12).rotateX(-Math.PI / 2).translate(0, 0.652, 0).toNonIndexed(), n = cut.getAttribute('position').count, cc: number[] = [], c = new THREE.Color();
  for (let i = 0; i < n; i++) { const p = cut.getAttribute('position'), d = Math.hypot(p.getX(i), p.getZ(i)); c.set(d > 0.8 ? '#8a6038' : '#c8a06a').multiplyScalar(0.92 + 0.08 * Math.cos(d * 22)); cc.push(c.r, c.g, c.b); }
  cut.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3));
  const bark = B.geometry();
  return mergeGeometries([bark, cut])!;
}
