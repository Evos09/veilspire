// Author: Claude. A river's course and water level, shared by the bake (bake.worker.js carves the channel) and the water
// (world/Rivers.ts lays the surface and the bridges), so the two always agree.
//
// The course is a centripetal Catmull-Rom curve through the waypoints of data/lands.js RIVERS ([x, z, width]), sampled
// every STEP metres. The level is worked out from the ground before any channel is cut: a little under the lowest of the
// ground at the middle and at both banks, and never rising downstream (a running minimum from the source), so the water
// only ever runs downhill; where the land rises in its way the channel cuts a gorge through it. It ends at the sea.

/** Metres between samples along a course. */
export const STEP = 4;
/** Metres the water lies under the ground it was laid over (the lowest of the middle and the banks). */
const SINK = 0.9;
/** The lowest a river's surface goes: just over the sea (the ocean is at 0). */
const MOUTH = 0.12;

/** Centripetal Catmull-Rom (Barry-Goldman) between p1 and p2 at t in 0..1; points are [x, z, w]. */
function crPoint(p0, p1, p2, p3, t) {
  const d = (p, q) => Math.sqrt(Math.hypot(q[0] - p[0], q[1] - p[1])) || 1e-4;
  const t1 = d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3), u = t1 + (t2 - t1) * t;
  const mix = (A, B, ta, tb) => { const a = (tb - u) / (tb - ta), b = (u - ta) / (tb - ta); return [A[0] * a + B[0] * b, A[1] * a + B[1] * b, A[2] * a + B[2] * b]; };
  const A1 = mix(p0, p1, 0, t1), A2 = mix(p1, p2, t1, t2), A3 = mix(p2, p3, t2, t3);
  return mix(mix(A1, A2, 0, t2), mix(A2, A3, t1, t3), t1, t2);
}

/**
 * The course through the waypoints, every STEP m: [x, z, w] each (w: the water's width there, m).
 * Adds natural organic meander jitter and pool/riffle width variation so rivers never look like straight canals.
 * @param {number[][]} pts waypoints [x, z, width], source first
 */
export function riverLine(pts) {
  const n = pts.length, out = [], ext = (a, b) => [2 * a[0] - b[0], 2 * a[1] - b[1], a[2]];
  let dist = 0;
  for (let i = 0; i < n - 1; i++) {
    const p0 = i ? pts[i - 1] : ext(pts[0], pts[1]), p3 = i + 2 < n ? pts[i + 2] : ext(pts[n - 1], pts[n - 2]);
    const m = Math.max(2, Math.ceil(Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) / STEP));
    for (let k = 0; k < m; k++) {
      const pt = crPoint(p0, pts[i], pts[i + 1], p3, k / m);
      // Organic secondary bend & natural pool/narrow-passage width modulation
      const next = crPoint(p0, pts[i], pts[i + 1], p3, Math.min(1, (k + 0.5) / m));
      let tx = next[0] - pt[0], tz = next[1] - pt[1];
      const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const nx = -tz, nz = tx;
      const bend = Math.sin(dist * 0.017) * 5.2 + Math.sin(dist * 0.043 + 1.3) * 2.1;
      const wMod = 1 + 0.24 * Math.sin(dist * 0.029 + 0.7) + 0.10 * Math.cos(dist * 0.071);
      out.push([pt[0] + nx * bend, pt[1] + nz * bend, Math.max(4.5, pt[2] * wMod)]);
      dist += STEP;
    }
  }
  out.push(pts[n - 1].slice());
  return out;
}

/**
 * The water's level at each sample of a course, from the ground as it was before the channel (groundAt(x, z)).
 * @param {number[][]} line from riverLine
 * @param {(x: number, z: number) => number} groundAt
 * @returns {Float32Array}
 */
export function riverLevels(line, groundAt) {
  const L = new Float32Array(line.length);
  let lv = Infinity;
  for (let i = 0; i < line.length; i++) {
    const [x, z, w] = line[i], a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    const o = w * 0.3; // (half way to each bank)
    const g = Math.min(groundAt(x, z), groundAt(x - tz * o, z + tx * o), groundAt(x + tz * o, z - tx * o));
    lv = Math.min(lv, g - SINK);
    L[i] = Math.max(MOUTH, lv);
  }
  return L;
}

/**
 * The channel's shape about the water (m), for a half width hw:
 * Narrow rocky rapids stay shallow enough to wade (~0.45-0.75 m), while wide pools and basins carve deeper (~1.4-2.1 m)
 * so deep river sections genuinely require swimming!
 */
export const channel = hw => ({
  depth: hw < 6.0 ? 0.42 + hw * 0.06 : 0.78 + (hw - 6.0) * 0.14,
  bank: 4.5 + hw * 0.65,
});

/**
 * Build a fast spatial lookup over river courses for tree exclusion, riverbank stones, and deep-river swimming.
 * Returns { at(x, z): { d, hw, L, depth } | null }.
 */
export function buildRiverQuery(courses) {
  const C = 48, cells = new Map(), key = (i, j) => (i + 512) * 2048 + (j + 512);
  for (const c of courses) {
    for (let i = 0; i < c.line.length - 1; i++) {
      const a = c.line[i], b = c.line[i + 1], hw = Math.max(a[2], b[2]) / 2, reach = hw + channel(hw).bank + 3;
      const sg = { ax: a[0], az: a[1], bx: b[0], bz: b[1], aw: a[2] / 2, bw: b[2] / 2, aL: c.L ? c.L[i] : 0, bL: c.L ? c.L[i + 1] : 0 };
      for (let gj = Math.floor((Math.min(a[1], b[1]) - reach) / C); gj <= Math.floor((Math.max(a[1], b[1]) + reach) / C); gj++) {
        for (let gi = Math.floor((Math.min(a[0], b[0]) - reach) / C); gi <= Math.floor((Math.max(a[0], b[0]) + reach) / C); gi++) {
          const k = key(gi, gj); let l = cells.get(k); if (!l) cells.set(k, l = []); l.push(sg);
        }
      }
    }
  }
  const out = { d: 0, hw: 0, L: 0, depth: 0 };
  return {
    at(x, z) {
      const l = cells.get(key(Math.floor(x / C), Math.floor(z / C))); if (!l) return null;
      let best = Infinity, bestHw = 0, bestL = 0;
      for (const sg of l) {
        const vx = sg.bx - sg.ax, vz = sg.bz - sg.az, len2 = vx * vx + vz * vz || 1;
        const u = Math.max(0, Math.min(1, ((x - sg.ax) * vx + (z - sg.az) * vz) / len2));
        const d = Math.hypot(x - (sg.ax + vx * u), z - (sg.az + vz * u));
        const hw = sg.aw + (sg.bw - sg.aw) * u;
        if (d < best && d <= hw + channel(hw).bank + 2) {
          best = d; bestHw = hw; bestL = sg.aL + (sg.bL - sg.aL) * u;
        }
      }
      if (best === Infinity) return null;
      out.d = best; out.hw = bestHw; out.L = bestL; out.depth = channel(bestHw).depth;
      return out;
    },
  };
}
