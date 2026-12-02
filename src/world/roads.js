// The Outer Lands' roads (data/lands.js OUTER_ROADS): drawn by hand as lines of points, not searched for like the old
// continent's (world/trails.js), and laid into a bake the same way: a level tread following the ground's height
// smoothed along the line (no steeper than MAX), shoulders blending into the hillside, the worn earth in the path mask.
// The same lines are carved into both bakes (the old one holds a road's first few hundred metres, out to its edge).
// Pure (no three.js): it runs in the bake worker. Author: Claude.
import { TRAIL_KIND } from './trails.js';

const MAX = 0.12, WET = 1.8, SMOOTH = 36; // steepest grade; m a tread never sinks below (a causeway); m either side the heights are averaged over
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Points every `step` m along a polyline of [x, z] (both ends kept). */
function resample(pts, step) {
  const out = [pts[0].slice(0, 2)];
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  return out;
}

/**
 * Carve `roads` into a bake's heights and paint them into its path mask.
 * @param {Float32Array} height N * N, changed in place
 * @param {Uint8Array} path N * N, raised in place
 * @param {number} N texels a side
 * @param {{ size: number, half: number }} ext the bake's extent
 * @param {{ id: string, kind: string, pts: number[][] }[]} roads
 * @returns {{ route: string, kind: string, width: number, length: number, pts: Float32Array, y: Float32Array }[]} centre lines (as trails.js paths)
 */
export function carveRoads(height, path, N, ext, roads) {
  const cell = ext.size / N, H = ext.half, lines = [];
  const at = (x, z) => { // bilinear
    const fx = (x + H) / cell - 0.5, fz = (z + H) / cell - 0.5, i = Math.max(0, Math.min(N - 2, Math.floor(fx))), j = Math.max(0, Math.min(N - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - i)), tz = Math.max(0, Math.min(1, fz - j)), k = j * N + i;
    return (height[k] * (1 - tx) + height[k + 1] * tx) * (1 - tz) + (height[k + N] * (1 - tx) + height[k + N + 1] * tx) * tz;
  };
  const dist = new Float32Array(N * N).fill(Infinity), ty = new Float32Array(N * N), wid = new Uint8Array(N * N);
  for (const R of roads) {
    const K = TRAIL_KIND[R.kind] ?? TRAIL_KIND.road, step = 2, P = resample(R.pts, step), n = P.length;
    const raw = P.map(([x, z]) => at(x, z)), y = new Float32Array(n), w = Math.round(SMOOTH / step);
    for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let k = Math.max(0, i - w); k <= Math.min(n - 1, i + w); k++) { s += raw[k]; c++; } y[i] = Math.max(WET, s / c); }
    const g = MAX * step; // no steeper than MAX, both ways
    for (let i = 1; i < n; i++) y[i] = Math.min(Math.max(y[i], y[i - 1] - g), y[i - 1] + g);
    for (let i = n - 2; i >= 0; i--) y[i] = Math.min(Math.max(y[i], y[i + 1] - g), y[i + 1] + g);
    // the tread is at least a texel and a half wide in a coarse bake, or it would not show at all
    const hw = Math.max(K.hw, cell * 0.75), sw = Math.max(K.sw, cell * 1.5), reach = hw + sw;
    for (let p = 0; p < n; p++) {
      const [x, z] = P[p], i0 = Math.max(0, Math.floor((x - reach + H) / cell)), i1 = Math.min(N - 1, Math.floor((x + reach + H) / cell));
      const j0 = Math.max(0, Math.floor((z - reach + H) / cell)), j1 = Math.min(N - 1, Math.floor((z + reach + H) / cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * N + i, d = Math.hypot((i + 0.5) * cell - H - x, (j + 0.5) * cell - H - z);
        if (d < dist[k]) { dist[k] = d; ty[k] = y[p]; wid[k] = lines.length; }
      }
    }
    const pts = new Float32Array(n * 2); P.forEach(([x, z], i) => { pts[i * 2] = x; pts[i * 2 + 1] = z; });
    lines.push({ route: `outer:${R.id}`, kind: R.kind, width: hw * 2, length: (n - 1) * step, pts, y, hw, sw, tw: Math.max(K.tw, cell * 0.6) });
  }
  for (let k = 0; k < N * N; k++) {
    const d = dist[k]; if (d === Infinity) continue;
    const L = lines[wid[k]];
    height[k] = d <= L.hw ? ty[k] : ty[k] + (height[k] - ty[k]) * smooth(L.hw, L.hw + L.sw, d);
    path[k] = Math.max(path[k], Math.round(255 * (1 - smooth(L.tw * 0.5, L.tw + Math.min(2.5, cell), d))));
  }
  return lines.map(({ route, kind, width, length, pts, y }) => ({ route, kind, width, length, pts, y }));
}
