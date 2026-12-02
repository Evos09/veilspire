/**
 * Solid shapes as they are drawn: span fields made from the real meshes.
 * Author: Claude.
 *
 * A span field lies over a thing's ground plan as a grid of small square cells (6-10 cm). Each cell holds the heights
 * between which the thing is solid there, bottom and top in pairs: a wall is one tall span in the cells under it, a room
 * two (its floor, its roof), an eave one thin span far out from the wall it hangs over. Rasterised once from the drawn
 * triangles (a vertical line through each cell's centre, where it enters and leaves each piece), so whatever is drawn is
 * what blocks, what can be stood on and what a climber's hands and feet meet: walls, posts, raised floors, steps, the
 * slopes of a roof and its eaves, the bulges of a rock. The boxes and circles laid by hand round the buildings had stood a
 * metre out from the walls and flat over the roofs, and the rocks were circles.
 *
 * world/Places.js makeColliders holds the shapes (a field and where it stands) in its 16 m grid and answers inside /
 * floorAt / resolve with the functions here. Buildings and props share one field per kind (a building only turns about
 * the vertical and scales evenly, so its cells stay upright); a tilted rock gets a field of its own, made only while the
 * player is near it ({@link LazyFields}).
 */

/** Solid spans over a grid: cell (i, j) covers x0 + i h .. +h, z0 + j h .. +h; its spans are sp[2k], sp[2k + 1] for k in start[c] .. start[c + 1]. */
export interface SpanField {
  x0: number; z0: number; h: number; nx: number; nz: number;
  start: Uint32Array; sp: Float32Array;
  /** Lowest bottom and highest top of any span; how far the field reaches from its origin (0, 0) on the ground plan. */
  bot: number; top: number; rad: number;
}

const DEDUPE = 1e-3; // (field units) two hits of one piece this close, facing the same way: one surface met on the edge of two of its triangles

/**
 * Rasterise triangles (9 numbers each, non-indexed, already in the field's frame: y up) into a span field of cell `h`.
 * A closed piece is solid between where the vertical line enters it (a face looking down) and leaves it (one looking up),
 * counted per piece, so pieces that touch or pass through one another are solid as one. A piece left open where the line
 * meets it (a lone sheet: a leaf, a blind, an open roof skin) is a slab `slab` thick at each surface it is met at.
 */
export function spanField(tris: Float32Array, h: number, slab: number): SpanField {
  const nt = tris.length / 9;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < tris.length; i += 3) { const x = tris[i], z = tris[i + 2]; if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  if (!(maxX >= minX)) { minX = maxX = minZ = maxZ = 0; }
  const x0 = Math.floor(minX / h) * h - h, z0 = Math.floor(minZ / h) * h - h, nx = Math.ceil((maxX - x0) / h) + 2, nz = Math.ceil((maxZ - z0) / h) + 2;
  const comp = pieces(tris);
  // the hits, gathered per cell (count, then fill)
  const count = new Uint32Array(nx * nz + 1);
  const each = (fn: (cell: number, y: number, up: boolean, t: number) => void) => {
    for (let t = 0; t < nt; t++) {
      const o = t * 9, ax = tris[o], ay = tris[o + 1], az = tris[o + 2], bx = tris[o + 3], by = tris[o + 4], bz = tris[o + 5], cx = tris[o + 6], cy = tris[o + 7], cz = tris[o + 8];
      const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az); // (twice the ground-plan area, signed: its sign is which way the face looks, up or down)
      if (Math.abs(area) < 1e-12) continue; // (a vertical face: the line never crosses it)
      const up = area < 0; // (x right, z toward the viewer: a counter-clockwise face seen from above looks up)
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / h - 0.5)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - x0) / h - 0.5));
      const j0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - z0) / h - 0.5)), j1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - z0) / h - 0.5));
      const ia = 1 / area, e = -1e-9;
      for (let j = j0; j <= j1; j++) {
        const pz = z0 + (j + 0.5) * h;
        for (let i = i0; i <= i1; i++) {
          const px = x0 + (i + 0.5) * h;
          const w0 = ((bx - px) * (cz - pz) - (cx - px) * (bz - pz)) * ia, w1 = ((cx - px) * (az - pz) - (ax - px) * (cz - pz)) * ia, w2 = 1 - w0 - w1;
          if (w0 < e || w1 < e || w2 < e) continue;
          fn(j * nx + i, w0 * ay + w1 * by + w2 * cy, up, t);
        }
      }
    }
  };
  each(c => { count[c + 1]++; });
  for (let c = 1; c <= nx * nz; c++) count[c] += count[c - 1];
  const n = count[nx * nz], hy = new Float32Array(n), hs = new Int8Array(n), hc = new Uint32Array(n), fill = count.slice(0, nx * nz);
  each((c, y, up, t) => { const k = fill[c]++; hy[k] = y; hs[k] = up ? -1 : 1; hc[k] = comp[t]; });
  // per cell: per piece, entering and leaving (or slabs where it is open); then all pieces' spans joined
  const start = new Uint32Array(nx * nz + 1), out: number[] = [], ord: number[] = [], spans: number[] = [];
  let bot = Infinity, top = -Infinity, rad = 0;
  for (let c = 0; c < nx * nz; c++) {
    start[c] = out.length / 2;
    const a = count[c], b = count[c + 1]; if (a === b) continue;
    ord.length = 0; for (let k = a; k < b; k++) ord.push(k);
    ord.sort((p, q) => hc[p] - hc[q] || hy[p] - hy[q] || hs[p] - hs[q]); // (leaving before entering at one height: two stacked boxes are one)
    spans.length = 0;
    for (let s = 0; s < ord.length;) {
      let e2 = s; while (e2 < ord.length && hc[ord[e2]] === hc[ord[s]]) e2++;
      let sum = 0; // this piece's hits, one per surface
      for (let k = s; k < e2; k++) { const p = ord[k]; if (k > s && hs[p] === hs[ord[k - 1]] && hy[p] - hy[ord[k - 1]] < DEDUPE) { ord[k] = -1; continue; } sum += hs[p]; }
      if (sum === 0) { // closed here: solid while inside it
        let w = 0, from = 0;
        for (let k = s; k < e2; k++) { const p = ord[k]; if (p < 0) continue; const was = w; w += hs[p]; if (was === 0 && w !== 0) from = hy[p]; else if (was !== 0 && w === 0) spans.push(from, hy[p]); }
      } else for (let k = s; k < e2; k++) { const p = ord[k]; if (p >= 0) spans.push(hy[p] - slab, hy[p] + slab); } // (open: a sheet)
      s = e2;
    }
    if (!spans.length) continue;
    // join: sorted by bottom, overlapping or touching spans as one
    const idx = spans.length / 2, order = Array.from({ length: idx }, (_, k) => k).sort((p, q) => spans[p * 2] - spans[q * 2]);
    let cb = spans[order[0] * 2], ct = spans[order[0] * 2 + 1];
    for (let k = 1; k <= idx; k++) {
      const nb = k < idx ? spans[order[k] * 2] : Infinity, nt2 = k < idx ? spans[order[k] * 2 + 1] : 0;
      if (nb <= ct + slab * 0.5) { if (nt2 > ct) ct = nt2; continue; }
      if (ct - cb > 1e-6) { out.push(cb, ct); if (cb < bot) bot = cb; if (ct > top) top = ct; }
      cb = nb; ct = nt2;
    }
    const i = c % nx, j = (c - i) / nx, fx = Math.max(Math.abs(x0 + i * h), Math.abs(x0 + (i + 1) * h)), fz = Math.max(Math.abs(z0 + j * h), Math.abs(z0 + (j + 1) * h));
    rad = Math.max(rad, Math.hypot(fx, fz));
  }
  start[nx * nz] = out.length / 2;
  return { x0, z0, h, nx, nz, start, sp: Float32Array.from(out), bot: bot === Infinity ? 0 : bot, top: top === -Infinity ? 0 : top, rad };
}

/**
 * Cut a box (field units, cell centres inside it) out of a field: a way through that the model draws shut (the
 * storehouse's lacquered door, set into an unbroken wall: its room is walked into through it). Returns a new field.
 */
export function carve(F: SpanField, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): SpanField {
  const start = new Uint32Array(F.start.length), out: number[] = [];
  for (let c = 0; c < F.nx * F.nz; c++) {
    start[c] = out.length / 2;
    const x = F.x0 + (c % F.nx + 0.5) * F.h, z = F.z0 + (Math.floor(c / F.nx) + 0.5) * F.h, cut = x > x0 && x < x1 && z > z0 && z < z1;
    for (let s = F.start[c]; s < F.start[c + 1]; s++) {
      const b = F.sp[s * 2], t = F.sp[s * 2 + 1];
      if (!cut || t <= y0 || b >= y1) { out.push(b, t); continue; }
      if (b < y0) out.push(b, y0);
      if (t > y1) out.push(y1, t);
    }
  }
  start[F.nx * F.nz] = out.length / 2;
  return { ...F, start, sp: Float32Array.from(out) };
}

/** Which piece (connected set of triangles, vertices welded where they meet) each triangle belongs to. */
function pieces(tris: Float32Array): Uint32Array {
  const nt = tris.length / 9, id = new Map<string, number>(), vert = new Uint32Array(nt * 3), q = 1e4;
  for (let v = 0; v < nt * 3; v++) {
    const k = `${Math.round(tris[v * 3] * q)},${Math.round(tris[v * 3 + 1] * q)},${Math.round(tris[v * 3 + 2] * q)}`;
    let i = id.get(k); if (i === undefined) { i = id.size; id.set(k, i); } vert[v] = i;
  }
  const par = new Uint32Array(id.size); for (let i = 0; i < par.length; i++) par[i] = i;
  const find = (a: number) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (let t = 0; t < nt; t++) { const a = find(vert[t * 3]), b = find(vert[t * 3 + 1]), c = find(vert[t * 3 + 2]); par[b] = a; par[find(c)] = a; }
  const out = new Uint32Array(nt); for (let t = 0; t < nt; t++) out[t] = find(vert[t * 3]);
  return out;
}

/**
 * The triangles of some geometries (positions, any index) in one frame, each moved by `m` (a column-major 4x4, as
 * THREE.Matrix4.elements) if given.
 */
export function trianglesOf(geos: { getAttribute(n: string): any; index: any }[], m?: ArrayLike<number>): Float32Array {
  let n = 0; for (const g of geos) n += g.index ? g.index.count : g.getAttribute('position').count;
  const out = new Float32Array(n * 3); let o = 0;
  for (const g of geos) {
    const p = g.getAttribute('position'), ix = g.index, cnt = ix ? ix.count : p.count;
    for (let k = 0; k < cnt; k++) {
      const v = ix ? ix.getX(k) : k, x = p.getX(v), y = p.getY(v), z = p.getZ(v);
      if (m) { out[o++] = m[0] * x + m[4] * y + m[8] * z + m[12]; out[o++] = m[1] * x + m[5] * y + m[9] * z + m[13]; out[o++] = m[2] * x + m[6] * y + m[10] * z + m[14]; }
      else { out[o++] = x; out[o++] = y; out[o++] = z; }
    }
  }
  return out;
}

/**
 * The field of a model as it stands in the world (turned, tilted and scaled by `m`, a column-major 4x4 as
 * THREE.Matrix4.elements; its translation left out, so the field lies round the model's own origin), for a lazy shape.
 */
export function standingField(geos: { getAttribute(n: string): any; index: any }[], m: ArrayLike<number>, h: number, slab: number): SpanField {
  const r = Array.from(m); r[12] = r[13] = r[14] = 0;
  return spanField(trianglesOf(geos, r), h, slab);
}

// ---------------------------------------------------------------- queries (field units: the caller turns world into them)
/** The cell under (x, z), or -1 off the field. */
export function cellAt(F: SpanField, x: number, z: number): number {
  const i = Math.floor((x - F.x0) / F.h), j = Math.floor((z - F.z0) / F.h);
  return i < 0 || j < 0 || i >= F.nx || j >= F.nz ? -1 : j * F.nx + i;
}
/** Is (x, y, z) inside the solid? */
export function spanSolid(F: SpanField, x: number, y: number, z: number): boolean {
  if (y < F.bot || y > F.top) return false;
  const c = cellAt(F, x, z); if (c < 0) return false;
  const sp = F.sp; for (let k = F.start[c], e = F.start[c + 1]; k < e; k++) if (y >= sp[k * 2] && y <= sp[k * 2 + 1]) return true;
  return false;
}
/** The highest top under (x, z) at most `reach` over y (a floor feet at y can stand on), -Infinity if none. */
export function spanTop(F: SpanField, x: number, z: number, y: number, reach: number): number {
  const c = cellAt(F, x, z); if (c < 0) return -Infinity;
  let best = -Infinity; const sp = F.sp;
  for (let k = F.start[c], e = F.start[c + 1]; k < e; k++) { const t = sp[k * 2 + 1]; if (t <= y + reach && t > best) best = t; }
  return best;
}
/** Does any span of cell c overlap lo .. hi? Its top if so (the highest such), else -Infinity. */
function blockTop(F: SpanField, c: number, lo: number, hi: number): number {
  let t = -Infinity; const sp = F.sp;
  for (let k = F.start[c], e = F.start[c + 1]; k < e; k++) { const b = sp[k * 2], tp = sp[k * 2 + 1]; if (tp > lo && b < hi && tp > t) t = tp; }
  return t;
}

/** A point on the ground plan, moved by {@link spanPush}. */
export interface Planar { x: number; z: number }
const PUSHES = 4, ESCAPE = 40; // (pushes a call; cells searched out from inside the solid: 2.4-4 m)
/**
 * Push a circle of radius r (a body from lo to hi) out of every cell solid anywhere between those heights: the deepest
 * overlap first, again until clear (at most PUSHES times). A body flat against a wall slides along it; one whose centre
 * is in the solid goes out to the nearest open cell first. `slope`: a cell d out from the centre blocks only above
 * lo + slope d, so a slope that rises no faster (a roof) is walked up, not bumped into. Returns the top of what it was
 * pushed out of (the highest), -Infinity if nothing touched it.
 */
export function spanPush(F: SpanField, p: Planar, r: number, lo: number, hi: number, slope = 0): number {
  if (hi < F.bot || lo > F.top) return -Infinity;
  const h = F.h; let top = -Infinity;
  for (let it = 0; it < PUSHES; it++) {
    const i0 = Math.max(0, Math.floor((p.x - r - F.x0) / h)), i1 = Math.min(F.nx - 1, Math.floor((p.x + r - F.x0) / h));
    const j0 = Math.max(0, Math.floor((p.z - r - F.z0) / h)), j1 = Math.min(F.nz - 1, Math.floor((p.z + r - F.z0) / h));
    if (i0 > i1 || j0 > j1) return top;
    let best = 0, bx = 0, bz = 0, bt = -Infinity, deep = false;
    for (let j = j0; j <= j1; j++) {
      const cz0 = F.z0 + j * h, qz = p.z < cz0 ? cz0 : p.z > cz0 + h ? cz0 + h : p.z, dz = p.z - qz;
      if (dz * dz >= r * r) continue;
      for (let i = i0; i <= i1; i++) {
        const c = j * F.nx + i; if (F.start[c] === F.start[c + 1]) continue;
        const cx0 = F.x0 + i * h, qx = p.x < cx0 ? cx0 : p.x > cx0 + h ? cx0 + h : p.x, dx = p.x - qx, d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        const t = blockTop(F, c, slope ? lo + Math.sqrt(d2) * slope : lo, hi); if (t === -Infinity) continue;
        if (t > bt) bt = t;
        if (d2 < 1e-12) { deep = true; continue; }
        const d = Math.sqrt(d2), pen = r - d;
        if (pen > best) { best = pen; bx = dx / d; bz = dz / d; }
      }
    }
    if (bt > top) top = bt;
    if (deep) { if (!escape(F, p, lo, hi)) return top; continue; } // (in it: out to the nearest open cell, then pushed clear of it)
    if (best <= 1e-6) return top;
    // never into a wall: pushed off a beam at his head, short of anything solid at his legs (pushed on into the wall
    // beside it, the next push had him out of its far side)
    const mid = (lo + hi) / 2; let go = best + 1e-4;
    for (let s = h * 0.5; s < go; s += h * 0.5) { const c = cellAt(F, p.x + bx * s, p.z + bz * s); if (c >= 0 && blockTop(F, c, lo, mid) !== -Infinity) { go = Math.max(0, s - h * 0.5); break; } }
    if (go <= 1e-6) return top;
    p.x += bx * go; p.z += bz * go;
  }
  return top;
}
/**
 * From inside the solid to the middle of the nearest cell clear between lo and hi: first the nearest one reached through
 * cells clear at his legs (lo .. the middle: out from under an eave or a beam his head is in), only then the nearest at
 * all, and that only if his legs are in it too (feet in a rock: straight out). Searched out to ESCAPE cells; false if
 * none. (The nearest at all had taken him from under an eave through the wall beside it, into the house.)
 */
function escape(F: SpanField, p: Planar, lo: number, hi: number): boolean {
  const h = F.h, ci = Math.floor((p.x - F.x0) / h), cj = Math.floor((p.z - F.z0) / h), R = ESCAPE, mid = (lo + hi) / 2;
  const free = (i: number, j: number, top: number) => i < 0 || j < 0 || i >= F.nx || j >= F.nz || blockTop(F, j * F.nx + i, lo, top) === -Infinity;
  // breadth first over the cells his legs pass (4 ways), in a window of side 2R + 1 round him
  const W = 2 * R + 1; if (++_stamp > 0xfffe) { _seen.fill(0); _stamp = 1; }
  let head = 0, tail = 0; _queue[tail++] = R * W + R; _seen[R * W + R] = _stamp;
  while (head < tail) {
    const q = _queue[head++], di = q % W - R, dj = Math.floor(q / W) - R;
    for (let k = 0; k < 4; k++) {
      const ni = di + (k === 0 ? 1 : k === 1 ? -1 : 0), nj = dj + (k === 2 ? 1 : k === 3 ? -1 : 0);
      if (ni < -R || ni > R || nj < -R || nj > R) continue;
      const nq = (nj + R) * W + ni + R; if (_seen[nq] === _stamp) continue; _seen[nq] = _stamp;
      if (!free(ci + ni, cj + nj, mid)) continue;
      if (free(ci + ni, cj + nj, hi)) { p.x = F.x0 + (ci + ni + 0.5) * h; p.z = F.z0 + (cj + nj + 0.5) * h; return true; }
      _queue[tail++] = nq;
    }
  }
  if (free(ci, cj, mid)) return false; // (only his head is in it, and the way out from under it is shut: stay, not out through a wall)
  for (let ring = 1; ring <= R; ring++) {
    let bd = Infinity, bi = 0, bj = 0;
    for (let j = cj - ring; j <= cj + ring; j++) for (let i = ci - ring; i <= ci + ring; i++) {
      if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== ring || !free(i, j, hi)) continue;
      const x = F.x0 + (i + 0.5) * h, z = F.z0 + (j + 0.5) * h, d = (x - p.x) ** 2 + (z - p.z) ** 2;
      if (d < bd) { bd = d; bi = i; bj = j; }
    }
    if (bd < Infinity) { p.x = F.x0 + (bi + 0.5) * h; p.z = F.z0 + (bj + 0.5) * h; return true; }
  }
  return false;
}
const _queue = new Int32Array((2 * ESCAPE + 1) ** 2), _seen = new Uint16Array((2 * ESCAPE + 1) ** 2); let _stamp = 0;

// ---------------------------------------------------------------- fields made near the player only
/** A shape whose field is made when the player comes near it and dropped again when there are too many. */
export interface LazyShape { m: SpanField | null; make: () => SpanField; used: number; x: number; z: number }
/**
 * The span fields of tilted things (rocks: each its own, made from its mesh as it stands), made only within NEAR m of
 * the player, a few per call, at most MAX at a time: the least recently used are dropped (they answer by their old
 * circle until made again). Nothing far away holds memory, and no area is cached without a limit.
 */
export class LazyFields {
  static NEAR = 40; static MAX = 64; static PER_CALL = 3;
  private all: LazyShape[] = []; private made: LazyShape[] = []; private grid = new Map<number, LazyShape[]>(); private t = 0;
  add(s: LazyShape) { this.all.push(s); const k = cellKey(s.x, s.z); let l = this.grid.get(k); if (!l) this.grid.set(k, l = []); l.push(s); }
  /** Note a shape was asked about now (it stays made longer). */
  touch(s: LazyShape) { s.used = this.t; }
  /** Make the fields of the shapes near (x, z) that have none yet (a few at a time), dropping the stalest past MAX. */
  update(x: number, z: number) {
    this.t++; let budget = LazyFields.PER_CALL;
    const ci = Math.floor(x / 32), cj = Math.floor(z / 32), N2 = LazyFields.NEAR * LazyFields.NEAR;
    for (let j = cj - 2; j <= cj + 2 && budget > 0; j++) for (let i = ci - 2; i <= ci + 2 && budget > 0; i++) {
      for (const s of this.grid.get(i * 100003 + j) ?? NONE) {
        if ((s.x - x) ** 2 + (s.z - z) ** 2 > N2) continue;
        s.used = this.t; if (s.m) continue;
        s.m = s.make(); this.made.push(s); if (--budget <= 0) break;
      }
    }
    while (this.made.length > LazyFields.MAX) { // (the stalest goes)
      let o = 0; for (let k = 1; k < this.made.length; k++) if (this.made[k].used < this.made[o].used) o = k;
      this.made[o].m = null; this.made.splice(o, 1);
    }
  }
  /** How many fields are made now (for tests). */
  get count() { return this.made.length; }
}
const NONE: LazyShape[] = [];
const cellKey = (x: number, z: number) => Math.floor(x / 32) * 100003 + Math.floor(z / 32);
