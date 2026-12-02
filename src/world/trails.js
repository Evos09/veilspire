// Roads and mountain trails. Each route in data/world.js ROUTES is searched over the baked heights (a grade-penalising
// A* on a 16 m grid, so it contours and switches back instead of going straight up). The routes together form one
// graph (a routing cell holds one node, shared by every route through it, so junctions are real junctions); the graph's
// corners are rounded, every node gets a tread height with the grade along every edge limited, and the result is carved
// into the height field as a bench: a flat tread, cut on the uphill side, fill on the downhill side.
// Pure data in, data out (no three.js / DOM): it runs inside the bake (bake.worker.js).
// Author: Claude.
import { WORLD, TOWNS, BOSS_SITES, HAMLETS, HAMLET_R, PADS, REGIONS, ROUTES, PASSES } from '../data/world.js';
import { makeNoise } from './noise.js';

const G = 16; // m per routing cell
// 40 headings: moves of up to 5 cells, so a slope can be traversed within ~6 degrees of any wanted line. With only the
// 8 neighbours a steep hillside has no heading gentle enough, and the search goes straight up it instead.
const DIRS = (() => {
  const out = [];
  for (let [a, b] of [[1, 0], [5, 1], [3, 1], [2, 1], [3, 2], [1, 1], [2, 3], [1, 2], [1, 3], [1, 5]]) for (let q = 0; q < 4; q++) { out.push([a, b]); [a, b] = [-b, a]; }
  return out.sort((p, q) => Math.atan2(p[1], p[0]) - Math.atan2(q[1], q[0])).map(([dx, dz]) => {
    const n = Math.max(Math.abs(dx), Math.abs(dz)), mid = []; // the cells a long move passes over
    for (let t = 1; t < n; t++) mid.push([Math.round((dx * t) / n), Math.round((dz * t) / n), t / n]);
    return { dx, dz, len: Math.hypot(dx, dz) * G, ang: Math.atan2(dz, dx), mid };
  });
})();
const NH = DIRS.length;
// extra cost (m) of changing heading from one move to the next: long legs, few hairpins. A reversal is allowed (a
// switchback's tight turn on its own little platform) at a fixed price.
const TURN = DIRS.map(p => DIRS.map(q => { let d = Math.abs(p.ang - q.ang); if (d > Math.PI) d = 2 * Math.PI - d; d *= 180 / Math.PI; return Math.min(0.012 * d * d, 110); }));
/** Grade (rise over run) no tread exceeds where the ground lets a trail be benched along it. */
export const MAX_GRADE = 0.15;
/** Where only a wall leads on, a tread may climb this steeply instead of cutting a canyon (ground normal.y 0.97: still an easy walk and ride). */
export const STEEP_GRADE = 0.25;
const BEND_GRADE = 0.2; // the steepest a tread may climb round a bend: that, times the cosine of half the bend
/** Per kind, m: hw half width of the level bench, tw half width of the worn tread painted on it, sw width of the shoulder that blends into the hillside. */
export const TRAIL_KIND = { road: { hw: 3.7, tw: 2.8, sw: 6 }, trail: { hw: 2.7, tw: 1.8, sw: 5 } };

/** Road and trail control-point splines across the continent (used for equine Catmull-Rom auto-navigation). */
export const TRAILS = (() => {
  const byId = new Map();
  for (const t of TOWNS) byId.set(t.id, t.p);
  for (const b of BOSS_SITES) byId.set(b.warden, b.p);
  for (const h of HAMLETS) byId.set(h.id, h.p);
  byId.set('@summit', [0, -1400]);
  const list = [];
  for (const [from, to, , ...via] of ROUTES) {
    const pts = [from, ...via, to].map(id => byId.get(id)).filter(Boolean);
    if (pts.length >= 2) list.push(pts);
  }
  return list;
})();
const WET = 1.8; // m: treads never go lower (causeways through the marsh)
const REUSE = 0.4; // cost of following a trail that is already there, against breaking a new one: routes merge into a network
const BESIDE = 3; // ... and of running alongside one within 30 m without joining it: no braids of parallel treads
const BOX = 40; // routing cells (640 m) a route may stray outside the box round its two ends
const JOG = 8, JOG_DEV = 3; // nodes: the longest doubling back that is straightened; m: how far the ground may stray from the straight line's even slope

const smooth01 = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

class Heap { // binary min-heap of (key, value) in typed arrays
  constructor() { this.k = new Float32Array(1 << 16); this.v = new Int32Array(1 << 16); this.n = 0; }
  push(key, val) {
    if (this.n === this.k.length) { const k = new Float32Array(this.n * 2), v = new Int32Array(this.n * 2); k.set(this.k); v.set(this.v); this.k = k; this.v = v; }
    const k = this.k, v = this.v; let i = this.n++;
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = v[0], n = --this.n;
    if (n > 0) {
      const key = k[n], val = v[n]; let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= key) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = key; v[i] = val;
    }
    return top;
  }
}

/** Evenly spaced points, about `step` m apart, along a polyline of [x, z, y] (y interpolated; both ends are kept). */
function resample(pts, step) {
  let total = 0; for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  step = total / Math.max(1, Math.round(total / step));
  const out = [pts[0]]; let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, az, ay] = pts[i - 1], [bx, bz, by] = pts[i], len = Math.hypot(bx - ax, bz - az); if (len < 1e-6) continue;
    let d = step - carry;
    while (d <= len) { const t = d / len; out.push([ax + (bx - ax) * t, az + (bz - az) * t, ay + (by - ay) * t]); d += step; }
    carry = len - (d - step);
  }
  const l = out[out.length - 1], e = pts[pts.length - 1];
  if (out.length < 2 || Math.hypot(l[0] - e[0], l[1] - e[1]) > step * 0.4) out.push(e); else out[out.length - 1] = e;
  return out;
}

/**
 * Route, carve and return the trail network.
 * @param {Float32Array} height the baked heights, N * N (changed in place: the treads are cut into it)
 * @param {number} N texels per side
 * @returns {{ path: Uint8Array, paths: { route: string, kind: string, width: number, length: number, pts: Float32Array, y: Float32Array }[],
 *   routes: { name: string, kind: string, length: number, built: number }[], summit: number[] | null, stats: object, key: Float32Array }}
 *   path: 0..255 per texel, how much it lies on a tread (255 the worn centre, ~128 the tread's edge, 0 off it);
 *   paths: the network's stretches from junction to junction, each once (x, z pairs every 2 m, and the tread height at
 *   each); routes: one line per ROUTES entry (length walked from end to end, and how much of it had to be built new).
 *   key: per texel, how far it is from the nearest bench in shoulder widths (< 1: on a tread or its shoulder, 9: none near).
 */
export function buildTrails(height, N) {
  const cell = WORLD.size / N, H = WORLD.half, M = WORLD.size / G, f = Math.max(1, Math.round(G / cell));
  const hAt = (x, z) => { // bilinear, as Land.heightAt
    const fx = (x + H) / cell - 0.5, fz = (z + H) / cell - 0.5, i = Math.max(0, Math.min(N - 2, Math.floor(fx))), j = Math.max(0, Math.min(N - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - i)), tz = Math.max(0, Math.min(1, fz - j)), k = j * N + i;
    return (height[k] * (1 - tx) + height[k + 1] * tx) * (1 - tz) + (height[k + N] * (1 - tx) + height[k + N + 1] * tx) * tz;
  };
  // ---- routing grid: mean height, steepness, and where no trail may go (water, the pads' interiors)
  const hC = new Float32Array(M * M), sC = new Float32Array(M * M), block = new Uint8Array(M * M), wet = new Uint8Array(M * M);
  for (let J = 0; J < M; J++) for (let I = 0; I < M; I++) {
    let s = 0, lo = 1e9; for (let b = 0; b < f; b++) for (let a = 0; a < f; a++) { const h = height[(J * f + b) * N + I * f + a]; s += h; if (h < lo) lo = h; }
    hC[J * M + I] = s / (f * f); if (lo < 0.3) wet[J * M + I] = 1; // (open water somewhere in the cell: only if there is no way round)
  }
  for (let J = 0; J < M; J++) for (let I = 0; I < M; I++) {
    const c = J * M + I, dx = hC[J * M + Math.min(M - 1, I + 1)] - hC[J * M + Math.max(0, I - 1)], dz = hC[Math.min(M - 1, J + 1) * M + I] - hC[Math.max(0, J - 1) * M + I];
    sC[c] = Math.hypot(dx, dz) / (2 * G);
    if (hC[c] < 0.9 || I < 6 || J < 6 || I > M - 7 || J > M - 7) block[c] = 1;
  }
  const cx = I => (I + 0.5) * G - H, cellOf = (x, z) => Math.floor((z + H) / G) * M + Math.floor((x + H) / G);
  for (const p of PADS) { // 10 m clear of every pad: trails meet a pad only at its gate
    const r = p.r + 10, i0 = Math.max(0, Math.floor((p.p[0] - r + H) / G)), i1 = Math.min(M - 1, Math.floor((p.p[0] + r + H) / G));
    for (let J = Math.max(0, Math.floor((p.p[1] - r + H) / G)); J <= Math.min(M - 1, Math.floor((p.p[1] + r + H) / G)); J++)
      for (let I = i0; I <= i1; I++) if (Math.hypot(cx(I) - p.p[0], cx(J) - p.p[1]) < r) block[J * M + I] = 1;
  }
  const dirOf = (dx, dz) => { let best = 0, bd = -2; DIRS.forEach((q, k) => { const d = (q.dx * dx + q.dz * dz) / q.len; if (d > bd) { bd = d; best = k; } }); return best; };

  // ---- what each move costs (m of flat walking it is worth), once for all searches: Infinity = not possible.
  // Three tables, tried in turn: `easy` has only moves a trail can simply be benched along at MAX_GRADE; `hard` adds
  // steeper climbs and any hillside (a ledge cut into a rock face) at a price; `any` lets a route through everything,
  // for places walled in by cliffs. comp*: which cells each table connects (so a search that must fail is not run).
  const any = new Float32Array(M * M * NH).fill(Infinity), easy = new Float32Array(M * M * NH).fill(Infinity), hard = new Float32Array(M * M * NH).fill(Infinity);
  const uf = () => { const p = new Int32Array(M * M).map((_, i) => i), find = i => { while (p[i] !== i) { p[i] = p[p[i]]; i = p[i]; } return i; }; return { find, join: (a, b) => { a = find(a); b = find(b); if (a !== b) p[a] = b; } }; };
  // compS: as compH, but not through the gaps cut for a pass (world.js PASSES): the lookout is the top of Rimeholt's own side
  const compE = uf(), compH = uf(), compS = uf(), gapC = new Uint8Array(M * M);
  for (const g of PASSES) for (let J = 6; J < M - 6; J++) for (let I = 6; I < M - 6; I++) for (let i = 1; i < g.pts.length; i++) {
    const [a, b] = [g.pts[i - 1], g.pts[i]], ux = b[0] - a[0], uz = b[1] - a[1], t = Math.max(0, Math.min(1, ((cx(I) - a[0]) * ux + (cx(J) - a[1]) * uz) / (ux * ux + uz * uz)));
    if (Math.hypot(cx(I) - a[0] - ux * t, cx(J) - a[1] - uz * t) < g.floor + G) gapC[J * M + I] = 1;
  }
  for (let J = 6; J < M - 6; J++) for (let I = 6; I < M - 6; I++) {
    const c = J * M + I; if (block[c]) continue;
    const h0 = hC[c];
    move: for (let k = 0; k < NH; k++) {
      const q = DIRS[k], c2 = c + q.dz * M + q.dx; if (block[c2]) continue;
      const dh = hC[c2] - h0, grade = Math.abs(dh) / q.len;
      let side = Math.max(sC[c], sC[c2]), dev = 0;
      for (const [mx, mz, t] of q.mid) { // a long move: nothing in the way, and the ground between not far off the line
        const cm = c + mz * M + mx; if (block[cm]) continue move;
        dev = Math.max(dev, Math.abs(hC[cm] - (h0 + dh * t))); side = Math.max(side, sC[cm]);
      }
      let m = 1 + 1.2 * Math.max(0, Math.min(3, side) - 0.35) + (wet[c2] ? 7 : hC[c2] < 2.4 ? 2 : 0); // steep hillsides need deep cuts; wet ground a causeway
      if (dev > 1.5) m += ((dev - 1.5) / 2) ** 2;
      if (grade > 0.07) { const e = (grade - 0.07) / 0.04; m += e * e * 1.5; } // climbing: steeply dearer, so it traverses
      if (grade <= 0.13 && side <= 1.5 && dev <= 4) { easy[c * NH + k] = q.len * m; compE.join(c, c2); }
      if (grade <= 0.22 && dev <= 9) { hard[c * NH + k] = q.len * Math.min(m, 40); compH.join(c, c2); if (!gapC[c] && !gapC[c2]) compS.join(c, c2); }
      any[c * NH + k] = q.len * Math.min(m, 40) + (grade > 0.22 ? q.len * 25 * (grade / 0.22) : 0);
    }
  }

  // ---- the network: nodes (one per routing cell a route passes, plus two through each gate used) and edges
  const nodeOf = new Int32Array(M * M).fill(-1), near = new Uint8Array(M * M), NX = [], NZ = [], NFIX = [], NPIN = [], adj = [];
  const E = [], eKey = new Map(), ek = (a, b) => (a < b ? a * 1e6 + b : b * 1e6 + a); // E: [a, b, road, route]
  const addNode = (x, z, fix, pin) => { NX.push(x); NZ.push(z); NFIX.push(fix); NPIN.push(pin); adj.push([]); return NX.length - 1; };
  const addEdge = (a, b, road, route) => { // true if it is new
    if (a === b) return false;
    const e = eKey.get(ek(a, b)); if (e != null) { if (road) E[e][2] = 1; return false; }
    eKey.set(ek(a, b), E.length); E.push([a, b, road, route]); adj[a].push(b); adj[b].push(a); return true;
  };
  const gates = new Map();
  /** The two nodes through a gate (inside the pad, pinned to its floor; just outside), made when first used. */
  const gate = d => { let g = gates.get(d.key); if (!g) { g = d.gate.map(([x, z], i) => addNode(x, z, 1, i ? null : hAt(x, z))); gates.set(d.key, g); } return g; };

  let summit = null; // (found below, once the tables exist)
  // ---- where a route may start / end at each place
  const names = {};
  /** @returns {{ x: number, z: number, c: number, k: number, key?: string, gate?: number[][] }[]} doors: a point outside the pad, the heading out of it, the two points through the gate */
  function doors(id) {
    const out = [], push = (p, r, dx, dz) => out.push({ x: p[0] + dx * (r + 26), z: p[1] + dz * (r + 26), k: dirOf(dx, dz), key: `${p}|${dx.toFixed(2)},${dz.toFixed(2)}`, gate: [[p[0] + dx * (r - 6), p[1] + dz * (r - 6)], [p[0] + dx * (r + 10), p[1] + dz * (r + 10)]] });
    const t = TOWNS.find(q => q.id === id), b = BOSS_SITES.find(q => q.warden === id), h = HAMLETS.find(q => q.id === id);
    if (t) { names[id] = t.name; for (let k = 0; k < 4; k++) push(t.p, t.r, Math.round(Math.cos((k * Math.PI) / 2)), Math.round(Math.sin((k * Math.PI) / 2))); } // the four gates
    else if (b) { names[id] = `${b.warden.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ')}'s arena`; const d = Math.hypot(b.p[0], b.p[1]) || 1; push(b.p, b.r, -b.p[0] / d, -b.p[1] / d); } // through its torii
    else if (h) { names[id] = h.name; for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; out.push({ x: h.p[0] + Math.cos(a) * (HAMLET_R + 26), z: h.p[1] + Math.sin(a) * (HAMLET_R + 26), k: -1 }); } } // past it, any side
    else if (id === '@summit' && summit) { names[id] = 'Frostveil lookout'; out.push({ x: summit[0], z: summit[1], k: -1 }); }
    return out.filter(d => Math.abs(d.x) < H - 100 && Math.abs(d.z) < H - 100 && !block[(d.c = cellOf(d.x, d.z))]);
  }

  // ---- A* over (cell, heading)
  const gS = new Float32Array(M * M * NH), from = new Int32Array(M * M * NH), done = new Uint8Array(M * M * NH), isDst = new Uint8Array(M * M), heap = new Heap(), hCache = new Float64Array(M * M);
  /** Cheapest way from any of `srcs` to any of `dsts` over the move costs `mc`: the cells passed, each with the point of the route in it. */
  function search(srcs, dsts, mc) {
    gS.fill(Infinity); done.fill(0); isDst.fill(0); heap.n = 0;
    for (const d of dsts) isDst[d.c] = 1;
    const dI = dsts.map(d => d.c % M), dJ = dsts.map(d => (d.c / M) | 0), nDst = dsts.length; hCache.fill(-1);
    const heur = (I, J) => { // straight-line distance to the nearest goal (kept per cell: it is asked for at every move)
      const c = J * M + I; let v = hCache[c];
      if (v < 0) { let m = 1e18; for (let q = 0; q < nDst; q++) { const a = I - dI[q], b = J - dJ[q], d2 = a * a + b * b; if (d2 < m) m = d2; } v = hCache[c] = Math.sqrt(m) * G; }
      return v;
    };
    for (const s of srcs) for (let k = 0; k < NH; k++) if (s.k < 0 || s.k === k) { gS[s.c * NH + k] = 0; from[s.c * NH + k] = -1; heap.push(heur(s.c % M, (s.c / M) | 0), s.c * NH + k); }
    // only within BOX cells of the ends' bounding box: a hard mountain route costs so much that the search would
    // otherwise flood the whole continent's cheap plains before it gets through
    let i0 = M, i1 = 0, j0 = M, j1 = 0;
    for (const d of [...srcs, ...dsts]) { const I = d.c % M, J = (d.c / M) | 0; i0 = Math.min(i0, I - BOX); i1 = Math.max(i1, I + BOX); j0 = Math.min(j0, J - BOX); j1 = Math.max(j1, J + BOX); }
    let goal = -1;
    while (heap.n) {
      const s = heap.pop(); if (done[s]) continue; done[s] = 1;
      const c = (s / NH) | 0, k = s - c * NH; if (isDst[c]) { goal = s; break; }
      const ci = c % M, cj = (c / M) | 0, g0 = gS[s], turn = TURN[k], base = c * NH;
      for (let k2 = 0; k2 < NH; k2++) {
        const cost = mc[base + k2]; if (cost === Infinity) continue;
        const q = DIRS[k2], ni = ci + q.dx, nj = cj + q.dz; if (ni < i0 || ni > i1 || nj < j0 || nj > j1) continue;
        const c2 = nj * M + ni, s2 = c2 * NH + k2;
        let f = nodeOf[c2] >= 0 ? REUSE : near[c2] ? BESIDE : 1;
        if (f === REUSE) for (const [mx, mz] of q.mid) if (nodeOf[c + mz * M + mx] < 0) { f = BESIDE; break; } // (a long move along a trail must keep to its cells)
        const ng = g0 + cost * f + turn[k2];
        if (ng < gS[s2]) { gS[s2] = ng; from[s2] = s; heap.push(ng + heur(ni, nj), s2); }
      }
    }
    if (goal < 0) return null;
    const cells = []; let s = goal, first = goal; // every cell passed; a long move's middle cells keep their point on its line
    while (s >= 0) {
      const c = (s / NH) | 0, q = DIRS[s - c * NH], p = from[s]; cells.push([c, cx(c % M), cx((c / M) | 0)]);
      if (p >= 0) { const pc = (p / NH) | 0, px = cx(pc % M), pz = cx((pc / M) | 0); for (let t = q.mid.length - 1; t >= 0; t--) { const [mx, mz, tt] = q.mid[t]; cells.push([pc + mz * M + mx, px + q.dx * G * tt, pz + q.dz * G * tt]); } }
      first = s; s = p;
    }
    cells.reverse();
    return { cells, src: srcs.find(q => q.c === ((first / NH) | 0)), dst: dsts.find(q => q.c === ((goal / NH) | 0)) };
  }
  /** search() over the gentlest table that connects them. */
  function route(srcs, dsts) {
    const linked = uf => srcs.some(s => dsts.some(d => uf.find(s.c) === uf.find(d.c)));
    return (linked(compE) && search(srcs, dsts, easy)) || (linked(compH) && search(srcs, dsts, hard)) || search(srcs, dsts, any);
  }

  // ---- the Frostveil lookout: the highest gentle shoulder of the peaks that a trail from Rimeholt can climb to
  // (most of the summits stand on sheer walls a hundred metres high)
  { const fr = REGIONS.find(r => r.id === 'frost'), home = doors('rimeholt').map(d => compS.find(d.c)); let best = -1;
    if (fr && home.length) for (let J = 6; J < M - 6; J++) for (let I = 6; I < M - 6; I++) {
      const c = J * M + I; if (hC[c] < best || block[c] || sC[c] > 0.4 || Math.hypot(cx(I) - fr.c[0], cx(J) - fr.c[1]) > 900 || !home.includes(compS.find(c))) continue;
      best = hC[c]; summit = [cx(I), cx(J)];
    } }

  // ---- route everything
  const routes = [], legs = [];
  for (const [a, b, kind, ...via] of ROUTES) {
    const stops = [a, ...via, b], road = kind === 'road' ? 1 : 0, ids = []; let srcs = doors(a), ok = srcs.length > 0, built = 0;
    for (let li = 1; li < stops.length && ok; li++) {
      const dsts = doors(stops[li]), r = dsts.length ? route(srcs, dsts) : null;
      if (!r) { ok = false; break; }
      const leg = [];
      if (r.src.gate) leg.push(...gate(r.src));
      for (const [c, x, z] of r.cells) {
        if (nodeOf[c] < 0) { nodeOf[c] = addNode(x, z, 0, null); for (let b = -2; b <= 2; b++) for (let a2 = -2; a2 <= 2; a2++) near[c + b * M + a2] = 1; }
        leg.push(nodeOf[c]);
      }
      if (r.dst.gate) leg.push(...[...gate(r.dst)].reverse());
      for (let i = 1; i < leg.length; i++) if (addEdge(leg[i - 1], leg[i], road, `${a}>${b}`)) built += Math.hypot(NX[leg[i]] - NX[leg[i - 1]], NZ[leg[i]] - NZ[leg[i - 1]]);
      ids.push(...leg);
      srcs = [{ ...r.dst, gate: undefined, k: -1 }]; // the next leg goes on from where this one arrived
    }
    routes.push({ name: `${names[a] ?? a} to ${names[b] ?? b}`, kind, length: 0, built: Math.round(built) });
    legs.push(ok ? ids : []);
  }
  // a route that doubles back over its own cells (a hairpin searched as out-and-back) leaves a dead-end spur: drop those
  const ends = new Set(legs.flatMap(l => (l.length ? [l[0], l[l.length - 1]] : [])));
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < adj.length; i++) if (adj[i].length === 1 && !ends.has(i)) { const b = adj[i][0]; adj[i] = []; adj[b] = adj[b].filter(q => q !== i); E[eKey.get(ek(i, b))] = null; eKey.delete(ek(i, b)); again = true; }
  }
  { const keep = E.filter(Boolean); E.length = 0; eKey.clear(); for (const e of keep) { eKey.set(ek(e[0], e[1]), E.length); E.push(e); } }

  // ---- jogs: where a stretch doubles back within a few nodes (two hairpins in a row, a dodge round one awkward cell)
  // and the ground along a straight line between the two ends takes a bench at the usual grade, the line instead. The
  // search goes cell by cell, so a ledge that steps aside by a cell costs it a pair of hairpins; a horse at a canter
  // can't make those, nor see why they are there.
  { const inner = i => adj[i].length === 2 && !NFIX[i], dead = [], short = new Map(); // dead: 1 a node dropped, 2 one of the nodes being looked past
    const lineOk = (a, b) => { // the ground along a -> b: gentle, about straight, dry, crossing no other stretch
      const ax = NX[a], az = NZ[a], d = Math.hypot(NX[b] - ax, NZ[b] - az), ga = hAt(ax, az), gb = hAt(NX[b], NZ[b]), m = Math.ceil(d / 2);
      if (Math.abs(gb - ga) > MAX_GRADE * d) return false;
      for (let s = 1; s < m; s++) {
        const t = s / m, x = ax + (NX[b] - ax) * t, z = az + (NZ[b] - az) * t, g = hAt(x, z), c = cellOf(x, z), o = nodeOf[c];
        if (Math.abs(g - (ga + (gb - ga) * t)) > JOG_DEV || g < WET || block[c] || (o >= 0 && !dead[o] && o !== a && o !== b)) return false;
      }
      return true;
    };
    for (let s0 = 0; s0 < NX.length; s0++) if (adj[s0].length && !inner(s0)) for (const nb0 of [...adj[s0]]) {
      if (!adj[s0].includes(nb0)) continue;
      const ch = [s0, nb0]; while (inner(ch[ch.length - 1]) && ch.length < 5000) { const c = ch[ch.length - 1], p = ch[ch.length - 2]; ch.push(adj[c][0] === p ? adj[c][1] : adj[c][0]); }
      for (let a = 0; a + 2 < ch.length; a++) {
        let along = 0; const run = [0]; for (let q = a + 1; q < Math.min(ch.length, a + JOG + 1); q++) { along += Math.hypot(NX[ch[q]] - NX[ch[q - 1]], NZ[ch[q]] - NZ[ch[q - 1]]); run.push(along); }
        for (let b = Math.min(ch.length - 1, a + JOG); b >= a + 2; b--) {
          const A = ch[a], B = ch[b], d = Math.hypot(NX[B] - NX[A], NZ[B] - NZ[A]); if (run[b - a] < 1.5 * d || d < 6 || adj[A].includes(B)) continue;
          const e0 = E[eKey.get(ek(ch[a], ch[a + 1]))]; let same = true; for (let q = a + 1; q < b && same; q++) same = E[eKey.get(ek(ch[q], ch[q + 1]))][2] === e0[2];
          for (let q = a + 1; q < b; q++) dead[ch[q]] = 2; // (their own cells do not count as another stretch)
          const ok = same && lineOk(A, B);
          for (let q = a + 1; q < b; q++) dead[ch[q]] = 0;
          if (!ok) continue;
          for (let q = a; q < b; q++) { E[eKey.get(ek(ch[q], ch[q + 1]))] = null; eKey.delete(ek(ch[q], ch[q + 1])); }
          for (let q = a + 1; q < b; q++) { dead[ch[q]] = 1; adj[ch[q]] = []; }
          adj[A] = adj[A].filter(q => q !== ch[a + 1]); adj[B] = adj[B].filter(q => q !== ch[b - 1]);
          const k = Math.max(0, Math.round(d / G) - 1), mid = [];
          for (let q = 1; q <= k; q++) mid.push(addNode(NX[A] + ((NX[B] - NX[A]) * q) / (k + 1), NZ[A] + ((NZ[B] - NZ[A]) * q) / (k + 1), 0, null));
          const seq = [A, ...mid, B]; for (let q = 1; q < seq.length; q++) { eKey.set(ek(seq[q - 1], seq[q]), E.length); E.push([seq[q - 1], seq[q], e0[2], e0[3]]); adj[seq[q - 1]].push(seq[q]); adj[seq[q]].push(seq[q - 1]); }
          short.set(`${A},${B}`, mid); ch.splice(a + 1, b - a - 1, ...mid); break;
        }
      }
    }
    { const keep = E.filter(Boolean); E.length = 0; eKey.clear(); for (const e of keep) { eKey.set(ek(e[0], e[1]), E.length); E.push(e); } }
    if (short.size) legs.forEach((ids, q) => { // (the routes' own node lists, for their lengths)
      const live = ids.filter(i => !dead[i]), out = [];
      for (let i = 0; i < live.length; i++) { out.push(live[i]); const f = short.get(`${live[i]},${live[i + 1]}`), r = short.get(`${live[i + 1]},${live[i]}`); if (f) out.push(...f); else if (r) out.push(...[...r].reverse()); }
      legs[q] = out;
    });
  }
  const nN = NX.length, nE = E.length;

  // ---- round the corners: nodes along a stretch move toward their neighbours (junctions, ends and gates stay put)
  for (let it = 0; it < 1; it++) { // (once: more rounds the hairpins off shorter, and so steeper)
    const qx = NX.slice(), qz = NZ.slice();
    for (let i = 0; i < nN; i++) if (!NFIX[i] && adj[i].length === 2) { const [a, b] = adj[i]; qx[i] = (NX[a] + 2 * NX[i] + NX[b]) / 4; qz[i] = (NZ[a] + 2 * NZ[i] + NZ[b]) / 4; }
    for (let i = 0; i < nN; i++) { NX[i] = qx[i]; NZ[i] = qz[i]; }
  }
  routes.forEach((r, q) => { let s = 0; const ids = legs[q]; for (let i = 1; i < ids.length; i++) s += Math.hypot(NX[ids[i]] - NX[ids[i - 1]], NZ[ids[i]] - NZ[ids[i - 1]]); r.length = Math.round(s); });

  // ---- stretches from junction to junction, each node once
  const used = new Uint8Array(nE), chains = [];
  const breaks = i => adj[i].length !== 2 || E[eKey.get(ek(i, adj[i][0]))][2] !== E[eKey.get(ek(i, adj[i][1]))][2]; // an end, a junction, or road meets trail
  const walk = (i, nb) => {
    const ch = [i, nb]; used[eKey.get(ek(i, nb))] = 1; let prev = i, cur = nb;
    while (!breaks(cur) && cur !== i) { const nx = adj[cur][0] === prev ? adj[cur][1] : adj[cur][0]; used[eKey.get(ek(cur, nx))] = 1; ch.push(nx); prev = cur; cur = nx; }
    chains.push(ch);
  };
  for (let i = 0; i < nN; i++) if (adj[i].length && breaks(i)) for (const nb of adj[i]) if (!used[eKey.get(ek(i, nb))]) walk(i, nb);
  for (let e = 0; e < nE; e++) if (!used[e]) walk(E[e][0], E[e][1]); // (rings with no junction)

  // ---- tread heights: as near the ground as the grade limit along every edge allows. lo / up: the highest profile
  // that only cuts and the lowest that only fills; halfway between them cuts and fills in balance. Where that still
  // leaves a deep cut or a high bank (a wall in the way), the edges there may climb more steeply, up to STEEP_GRADE.
  const T0 = new Float64Array(nN), T = new Float64Array(nN), lo = new Float64Array(nN), up = new Float64Array(nN), len = new Float64Array(nE), lim = new Float64Array(nE).fill(MAX_GRADE), level = new Uint8Array(nE);
  for (let i = 0; i < nN; i++) T0[i] = NPIN[i] ?? Math.max(WET, (hAt(NX[i], NZ[i]) * 2 + hAt(NX[i] + 3, NZ[i]) + hAt(NX[i] - 3, NZ[i]) + hAt(NX[i], NZ[i] + 3) + hAt(NX[i], NZ[i] - 3)) / 6);
  // (on a steep hillside the ground under the nodes jumps metres from one to the next as the line wanders across the
  // slope: the tread follows the run of it, not every jump, or it would climb and dip for nothing)
  for (let it = 0; it < 5; it++) {
    for (let i = 0; i < nN; i++) { lo[i] = T0[i]; if (NPIN[i] != null || adj[i].length < 2) continue; let s = 0; for (const b of adj[i]) s += T0[b]; lo[i] = (T0[i] + s / adj[i].length) / 2; }
    T0.set(lo);
  }
  for (let e = 0; e < nE; e++) len[e] = Math.max(1, Math.hypot(NX[E[e][0]] - NX[E[e][1]], NZ[E[e][0]] - NZ[E[e][1]]));
  // a hairpin turns on a level platform: its two legs lie side by side there, and must not stand at different heights
  for (const ch of chains) for (let i = 2; i + 2 < ch.length; i++) {
    let along = 0; for (let q = i - 2; q < i + 2; q++) along += len[eKey.get(ek(ch[q], ch[q + 1]))];
    if (Math.hypot(NX[ch[i + 2]] - NX[ch[i - 2]], NZ[ch[i + 2]] - NZ[ch[i - 2]]) < 0.55 * along) for (const q of [i - 1, i]) { const e = eKey.get(ek(ch[q], ch[q + 1])); level[e] = 1; lim[e] = 0.04; }
  }
  // ... and a sharp bend climbs gently: the climbs of both its legs meet on it, and the ground on its inside would be
  // steeper than either (a bend of 105 degrees at the steep limit leaves a 0.37 slope there)
  for (const ch of chains) for (let i = 1; i + 1 < ch.length; i++) {
    const a = ch[i - 1], b = ch[i], c = ch[i + 1], ux = NX[b] - NX[a], uz = NZ[b] - NZ[a], vx = NX[c] - NX[b], vz = NZ[c] - NZ[b];
    const cos = (ux * vx + uz * vz) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1); if (cos > 0.7) continue; // (from 45 degrees)
    const g = BEND_GRADE * Math.sqrt((1 + cos) / 2); // (the cosine of half the bend: how much the two climbs add up)
    for (const [p, q] of [[a, b], [b, c]]) { const e = eKey.get(ek(p, q)); if (g < lim[e]) { lim[e] = g; level[e] = 1; } }
  }
  // ... and so do the arms of a junction: where two treads part they overlap for a while
  for (let i = 0; i < nN; i++) if (adj[i].length > 2) for (const b of adj[i]) { const e = eKey.get(ek(i, b)); level[e] = 1; lim[e] = 0.04; }
  if (summit) { // ... and the last steps up to the lookout's platform
    const c = nodeOf[cellOf(summit[0], summit[1])];
    if (c >= 0) for (const b of adj[c]) for (const [p, q] of [[c, b], ...adj[b].map(d => [b, d])]) { const e = eKey.get(ek(p, q)); level[e] = 1; lim[e] = 0.04; }
  }
  /** Make `v` as large (sign 1) / as small (sign -1) as it can be without any edge steeper than its limit and without passing its start values. */
  const relax = (v, sign) => {
    for (let it = 0, ch = true; ch && it < 3000; it++) {
      ch = false;
      for (let q = 0; q < 2 * nE; q++) { // (forwards then backwards: a long stretch settles in one sweep)
        const e = q < nE ? q : 2 * nE - 1 - q, a = E[e][0], b = E[e][1], c = lim[e] * len[e];
        if (sign * (v[a] - v[b]) > c + 1e-7) { v[a] = v[b] + sign * c; ch = true; } else if (sign * (v[b] - v[a]) > c + 1e-7) { v[b] = v[a] + sign * c; ch = true; }
      }
    }
  };
  for (let pass = 0; pass < 6; pass++) {
    lo.set(T0); up.set(T0); relax(lo, 1); relax(up, -1);
    for (let i = 0; i < nN; i++) T[i] = (lo[i] + up[i]) / 2;
    for (let i = 0; i < nN; i++) { lo[i] = NPIN[i] ?? -1e9; up[i] = NPIN[i] ?? 1e9; } // the gates' floors are fixed: what they allow elsewhere
    relax(up, 1); relax(lo, -1);
    for (let i = 0; i < nN; i++) T[i] = lo[i] > up[i] ? (lo[i] + up[i]) / 2 : Math.max(lo[i], Math.min(up[i], T[i]));
    let more = false; const nxt = lim.slice();
    for (let e = 0; e < nE; e++) {
      const [a, b] = E[e]; if (Math.max(Math.abs(T[a] - T0[a]), Math.abs(T[b] - T0[b])) < 5) continue;
      for (const n of [a, b]) for (const m of adj[n]) { const e2 = eKey.get(ek(n, m)); if (level[e2] || lim[e2] >= STEEP_GRADE) continue; nxt[e2] = Math.min(STEEP_GRADE, Math.max(nxt[e2], lim[e2] * 1.25)); more = true; }
    }
    if (!more) break;
    lim.set(nxt);
  }


  // ---- carving: each stretch is a smooth curve through its nodes sampled every 2 m; every texel near a tread takes the height of the nearest centre-line sample, blended out over the shoulder
  // key / tread: the nearest piece of tread to each texel (in shoulder widths) and its height there; who: that piece's
  // place along the network. key2 / tread2 / q2: the nearest piece of ANOTHER leg (far from `who` along the trail): where
  // two legs of a switchback lie stacked a few metres apart, the bank between them is a blend of both, not a wall
  // where one leg's cut meets the other's. dir / dir2: which way those two pieces lie from the texel (x, z, 127 long);
  // off / off2: how far off their treads' edges it is (1/8 m).
  const key = new Float32Array(N * N).fill(9), tread = new Float32Array(N * N), path = new Uint8Array(N * N), who = new Int32Array(N * N);
  const key2 = new Float32Array(N * N).fill(9), tread2 = new Float32Array(N * N), q2 = new Float32Array(N * N), segs = [];
  const dir = new Int8Array(N * N * 2), dir2 = new Int8Array(N * N * 2), off = new Uint8Array(N * N), off2 = new Uint8Array(N * N);
  /** One piece of tread [ax, az, ay, bx, bz, by, hw, sw, tw, g]: the texels beside it take the height of the nearest point on it. */
  function stamp([ax, az, ay, bx, bz, by, hw, sw, tw, g], second) {
    const R = hw + sw, ux = bx - ax, uz = bz - az, uu = ux * ux + uz * uz || 1;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - R + H) / cell)), i1 = Math.min(N - 1, Math.floor((Math.max(ax, bx) + R + H) / cell));
    for (let j = Math.max(0, Math.floor((Math.min(az, bz) - R + H) / cell)); j <= Math.min(N - 1, Math.floor((Math.max(az, bz) + R + H) / cell)); j++) for (let i = i0; i <= i1; i++) {
      const px = (i + 0.5) * cell - H - ax, pz = (j + 0.5) * cell - H - az, t = Math.max(0, Math.min(1, (px * ux + pz * uz) / uu)), d = Math.hypot(px - ux * t, pz - uz * t); if (d > R) continue;
      const k = j * N + i, q = (d - hw) / sw;
      if (second) { // (pieces within 16 m along the trail are the same leg; from there to 32 m they count less and less as another)
        const du = Math.abs(g - who[k]); if (du <= 8) continue;
        const qe = q + 1 - Math.min(1, (du - 8) / 8); if (qe < key2[k]) { key2[k] = qe; q2[k] = q; tread2[k] = ay + (by - ay) * t; toward(dir2, k, ux * t - px, uz * t - pz); off2[k] = Math.min(255, Math.max(0, d - hw) * 8); }
        continue;
      }
      if (q < key[k]) { key[k] = q; tread[k] = ay + (by - ay) * t; who[k] = g; toward(dir, k, ux * t - px, uz * t - pz); off[k] = Math.min(255, Math.max(0, d - hw) * 8); }
      if (tw > 0) { const m = 255 * Math.min(1, 1 - (0.5 * (d - 0.4 * tw)) / (0.6 * tw)); if (m > path[k]) path[k] = m; }
    }
  }
  const toward = (a, k, vx, vz) => { const s = 127 / (Math.hypot(vx, vz) || 1); a[2 * k] = vx * s; a[2 * k + 1] = vz * s; };
  const paths = [], stats = { nodes: nN, cut: 0, fill: 0, grade: 0, steep: 0 };
  let gIdx = 0; // counts the pieces along the network (a gap between stretches)
  for (const ch of chains) {
    const e0 = E[eKey.get(ek(ch[0], ch[1]))], kind = e0[2] ? 'road' : 'trail', { hw, tw, sw } = TRAIL_KIND[kind], n = ch.length, dense = [];
    const P = i => { const q = ch[Math.max(0, Math.min(n - 1, i))]; return [NX[q], NZ[q]]; };
    for (let i = 0; i + 1 < n; i++) { // Catmull-Rom through the nodes; the height runs evenly from node to node
      const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2), m = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 2)), seg = [];
      let L = 0;
      for (let s = 0; s <= m; s++) {
        const t = s / m, t2 = t * t, t3 = t2 * t, w0 = -0.5 * t3 + t2 - 0.5 * t, w1 = 1.5 * t3 - 2.5 * t2 + 1, w2 = -1.5 * t3 + 2 * t2 + 0.5 * t, w3 = 0.5 * t3 - 0.5 * t2;
        const x = p0[0] * w0 + p1[0] * w1 + p2[0] * w2 + p3[0] * w3, z = p0[1] * w0 + p1[1] * w1 + p2[1] * w2 + p3[1] * w3;
        if (s) L += Math.hypot(x - seg[s - 1][0], z - seg[s - 1][1]);
        seg.push([x, z, L]);
      }
      for (let s = 0; s < m; s++) dense.push([seg[s][0], seg[s][1], T[ch[i]] + (T[ch[i + 1]] - T[ch[i]]) * (L > 0 ? seg[s][2] / L : 0)]); // (by distance along the curve: an even grade)
    }
    dense.push([NX[ch[n - 1]], NZ[ch[n - 1]], T[ch[n - 1]]]);
    const p = resample(dense, 2), np = p.length, y = new Float32Array(np), wide = new Float32Array(np), pts = new Float32Array(np * 2);
    for (let i = 0; i < np; i++) { // ease the kinks of the profile at the nodes (never steeper than before; the ends stay)
      const w = Math.min(3, i, np - 1 - i); let s = 0, ws = 0;
      for (let q = -w; q <= w; q++) { const ww = w + 1 - Math.abs(q); s += p[i + q][2] * ww; ws += ww; }
      y[i] = s / ws; pts[i * 2] = p[i][0]; pts[i * 2 + 1] = p[i][1];
    }
    // deep cuts and high banks get wider shoulders: a gully or a ramp, not a slot
    for (let i = 0; i < np; i++) { const d = y[i] - hAt(p[i][0], p[i][1]); wide[i] = sw + Math.min(22, Math.max(0, Math.abs(d) - 1.5) * 1.3); stats.cut = Math.min(stats.cut, d); stats.fill = Math.max(stats.fill, d); }
    // a hairpin gets a turning platform: the bench and its worn tread widen round the apex (a horse needs the room)
    const turn = new Float32Array(np);
    for (let i = 3; i + 3 < np; i++) {
      const ax = p[i][0] - p[i - 3][0], az = p[i][1] - p[i - 3][1], bx = p[i + 3][0] - p[i][0], bz = p[i + 3][1] - p[i][1];
      turn[i] = smooth01((0.3 - (ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) || 1)) / 0.8); // (from ~70 degrees within 12 m)
    }
    for (let i = 0; i < np; i++) {
      let sw2 = 0, tn = 0;
      for (let q = Math.max(0, i - 4); q <= Math.min(np - 1, i + 4); q++) { sw2 = Math.max(sw2, wide[q] - Math.abs(q - i) * 0.8); tn = Math.max(tn, turn[q] - Math.abs(q - i) * 0.2); }
      if (i + 1 === np) break;
      segs.push([p[i][0], p[i][1], y[i], p[i + 1][0], p[i + 1][1], y[i + 1], hw + 2.4 * tn, sw2, tw + 2 * tn, gIdx++]);
      const g = Math.abs(y[i + 1] - y[i]) / Math.max(0.5, Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1])); stats.grade = Math.max(stats.grade, g); if (g > MAX_GRADE + 0.01) stats.steep += 2;
    }
    gIdx += 1000;
    paths.push({ route: e0[3], kind, width: tw * 2, length: (np - 1) * 2, pts, y });
  }
  if (summit) { // a levelled lookout where the summit trail ends
    const c = nodeOf[cellOf(summit[0], summit[1])];
    if (c >= 0) for (let a = 0; a < 6.28; a += 0.4) segs.push([NX[c], NZ[c], T[c], NX[c] + Math.cos(a) * 5, NZ[c] + Math.sin(a) * 5, T[c], 3, 6, 2.5, gIdx]);
  }
  for (const s of segs) stamp(s, false);
  for (const s of segs) stamp(s, true);
  for (let k = 0; k < N * N; k++) if (key[k] < 1) {
    const q = key[k], h0 = height[k]; let h = tread[k] + (h0 - tread[k]) * smooth01(q);
    // off the tread, another leg close by pulls the ground toward its own cut: half and half where both are as near
    if (q > 0 && key2[k] < 1) { const s = 0.5 * (q / key2[k]) ** 2; h += (tread2[k] + (h0 - tread2[k]) * smooth01(q2[k]) - h) * s; }
    height[k] = h;
  }
  // banks between two legs stacked one above the other (a switchback's): each leg's shoulder rejoins the hillside within
  // a few metres, and the two left a wall between them, steep and flat. Between two treads (they lie on opposite sides
  // of the texel) and from a metre off each (the tread and its edge held as they are: a walker's ground stays level),
  // the ground is relaxed to the smoothest slope from one to the other, the drop spread over the whole gap; then
  // roughened a little
  const bank = [], nz = makeNoise(WORLD.seed + 77), EDGE = 8; // (EDGE: 1 m, in off's eighths)
  for (let k = 0; k < N * N; k++) if (key[k] < 1 && key2[k] < 1 && off[k] >= EDGE && off2[k] >= EDGE && dir[2 * k] * dir2[2 * k] + dir[2 * k + 1] * dir2[2 * k + 1] < -6000) bank.push(k); // (> 112 degrees apart)
  for (let it = 0; it < 120; it++) for (const k of bank) height[k] += 1.8 * ((height[k - 1] + height[k + 1] + height[k - N] + height[k + N]) * 0.25 - height[k]); // (over-relaxed Gauss-Seidel)
  for (const k of bank) {
    const x = ((k % N) + 0.5) * cell - H, z = (((k / N) | 0) + 0.5) * cell - H;
    height[k] += smooth01((Math.min(off[k], off2[k]) - EDGE) / 16) * (nz.n2(x * 0.12, z * 0.12) * 0.45 + nz.n2(x * 0.25 + 5, z * 0.25) * 0.15);
  }
  return { path, paths, routes, summit, stats, key };
}
