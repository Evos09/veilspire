// The shape of the Outer Lands (data/lands.js) for the bake: how high the ground stands at (x, z) once the ring of new
// land, the bridges, the islets and the river valleys are laid over the regions' own heights. Pure (no three.js): it
// runs inside the bake workers (bake.worker.js sample()). Author: Claude.
import { RING, BRIDGES, ISLETS, VALLEYS } from '../data/lands.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const SEA_FLOOR = -40;

/** Distance from (x, z) to the segment a-b, and how far along it (0..1). */
function seg(x, z, a, b, out) {
  const ux = b[0] - a[0], uz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ux + (z - a[1]) * uz) / (ux * ux + uz * uz)));
  out.d = Math.hypot(x - a[0] - ux * t, z - a[1] - uz * t); out.t = t; return out;
}
const _s = { d: 0, t: 0 };

/**
 * A new coast's profile at `d` m inland of its shoreline (negative out to sea): a sand beach rising gently out of
 * shallows, then the land behind it (`hl`, the regions' own height) from 70 m in; or, where `beach` is 0, a rocky shore
 * standing straight up out of deeper water.
 */
function coast(d, hl, beach) {
  const sand = d >= 0 ? -1.4 + Math.min(d, 70) * 0.075 : Math.max(SEA_FLOOR, -1.4 + d * 0.05);
  const sandH = d < 70 ? sand : lerp(sand, Math.max(hl, sand), smooth(70, 420, d)); // (never below the beach's top)
  const rockH = lerp(SEA_FLOOR * 0.6, Math.max(hl, 5 + Math.min(d, 60) * 0.2), smooth(-45, 25, d));
  return lerp(rockH, sandH, beach);
}

/**
 * @param {{ n2: Function, fbm: Function }} n the bake's noise
 * @returns {(x: number, z: number, h: number, hOld: number) => { h: number, beach: number }} given the regions' height
 *   `h` and the old continent's (its coast already applied: `hOld`), the final ground height, and how much the spot is
 *   new-made beach (0..1, for the sand colour)
 */
export function makeLandform(n) {
  const out = { h: 0, beach: 0 };
  return (x, z, h, hOld) => {
    const r = Math.hypot(x, z), ax = Math.abs(x), az = Math.abs(z), rs = Math.sqrt(Math.sqrt(ax ** 4 + az ** 4));
    let best = SEA_FLOOR, beach = 0;
    // the ring
    if (r > RING.inner - RING.innerVar * 2 - 700) {
      const dIn = r - (RING.inner + n.fbm(x * 0.0009 + 13, z * 0.0009 - 7, 4) * RING.innerVar);
      const dOut = RING.outer + n.fbm(x * 0.0008 - 41, z * 0.0008 + 29, 4) * RING.outerVar - rs;
      // bays: here and there the sea reaches in a few hundred metres
      const bay = Math.max(0, n.fbm(x * 0.0021 + 5, z * 0.0021 + 3, 3) - 0.28) * 900;
      const d = Math.min(dIn, dOut) - bay;
      if (d > -700) {
        const b = smooth(-0.12, 0.16, n.fbm(x * 0.0013 + 71, z * 0.0013 - 33, 3) + (RING.beach - 0.5) * 0.5);
        const hc = coast(d, h, b);
        if (hc > best) { best = hc; beach = d < 70 ? b * smooth(-30, 0, d) : 0; }
      }
    }
    // the bridges: the land as it is, kept low (a ridge, a sandbar, a causeway), falling to the sea at its sides
    for (const B of BRIDGES) {
      seg(x, z, B.a, B.b, _s); if (_s.d > B.w) continue;
      const d = B.w / 2 + n.fbm(x * 0.004, z * 0.004, 3) * 35 - _s.d;
      const hb = Math.min(h, 16 + 0.3 * Math.max(0, h - 16)), hc = lerp(SEA_FLOOR * 0.5, Math.max(hb, 2.5), smooth(-55, 45, d));
      if (hc > best) { best = hc; beach = 0; }
    }
    // islets: sand round a low hill
    for (const [ix, iz, ir, peak] of ISLETS) {
      const dx = x - ix, dz = z - iz; if (Math.abs(dx) > ir * 1.4 + 300 || Math.abs(dz) > ir * 1.4 + 300) continue; // (out to where its slope meets the sea floor)
      const d = ir * (1 + n.fbm(x * 0.012 + ix, z * 0.012, 3) * 0.3) - Math.hypot(dx, dz);
      const hi = d >= 0 ? Math.min(-1.2 + d * 0.08, 2.4) + peak * smooth(ir * 0.1, ir * 0.85, d) * (0.85 + 0.3 * n.n2(x * 0.03, z * 0.03)) : Math.max(SEA_FLOOR, -1.2 + d * 0.14);
      if (hi > best) { best = hi; beach = smooth(ir * 0.35, 0, d) * smooth(-20, 0, d); }
    }
    let hN = best;
    // river valleys (new land only): cut down to the floor, the sides rising as a broad U
    if (hN > 0) for (const V of VALLEYS) {
      let dm = Infinity, fy = 0;
      for (let i = 1; i < V.pts.length; i++) { seg(x, z, V.pts[i - 1], V.pts[i], _s); if (_s.d < dm) { dm = _s.d; fy = lerp(V.pts[i - 1][2], V.pts[i][2], _s.t); } }
      if (dm > V.w * 6) continue;
      const e = Math.max(0, dm - V.w / 2 + n.n2(x * 0.02, z * 0.02) * 6), wall = fy + (e * e) / (V.w * 1.2);
      if (wall < hN) hN = lerp(wall, hN, smooth(V.w * 3, V.w * 6, dm));
    }
    if (hOld >= hN) { out.h = hOld; out.beach = 0; } else { out.h = hN; out.beach = beach; }
    return out;
  };
}
