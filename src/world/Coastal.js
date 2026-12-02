// The Outer Lands' made places (data/lands.js): harbours with piers, a breakwater, warehouses, cranes, drying nets and
// moored boats; ruins of old stone (fallen halls, broken forts, overgrown foundations, toppled colonnades, a ruin going
// down into the shallows); small shrines and a lantern tower on the named islets. Built once at load into world/
// Places.js's merged buckets (its materials: no new shaders), each site drawn only within its own distance. Stone that
// stands up is a stamped prototype with a drawn solid (climbed and stood on as drawn); boxes and posts block as boxes.
// Author: Claude.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HARBOURS, RUINS, ISLETS, PONDS } from '../data/lands.js';
import { pondLevel } from './Flora.js';
import { asset, loadGLB } from './Assets.js';

/** Attach a cached curated 3D GLB prop into a distance-culled coastal/ruin group. */
function placeCoastalProp(parent, id, x, y, z, ry = 0, scale = 1) {
  const url = asset('props', id);
  if (!url) return;
  loadGLB(url, `prop "${id}"`).then(scene => {
    if (!scene) return;
    const m = scene.clone(true);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.scale.setScalar(scale);
    parent.add(m);
  });
}

const HARBOUR_CULL = 1800, RUIN_CULL = 1100, ISLET_CULL = 1200;
const DECK = 1.7; // m: a pier's deck over the sea (the waves rise ~0.3)
const STONE = ['#bcb6ac', '#9a948a', '#b0aaa0'], MOSS = '#6f7a5a', OLD_WOOD = '#6e5e4a', HULL = '#c09a70';

/**
 * A boat's hull, L long, W wide, H deep, at the origin (keel at y 0, bow toward +x): a box bent into shape, narrowing
 * to a point at the bow and a narrower stern, its bottom curving up toward both ends (also world/Boat.ts's rowing boat).
 */
export function hull(L, W, H) {
  const g = new THREE.BoxGeometry(L, H, W, 14, 3, 4).toNonIndexed(), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = (2 * x) / L, bow = t > 0 ? Math.sqrt(Math.max(0, 1 - t ** 2.4)) : 0.35 + 0.65 * Math.sqrt(Math.max(0, 1 - (-t) ** 3)), low = (y + H / 2) / H; // (0 keel .. 1 rim)
    z *= bow * (0.45 + 0.55 * low);
    y += H / 2 + (1 - low) * (t * t) * H * 0.7; // the bottom sweeps up fore and aft
    if (low > 0.99) y += t * t * H * 0.25; // the rim's sheer
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Build the Outer Lands' places into the town builder's buckets.
 * @param {object} K world/Places.js's helpers: land, col, Buckets, flush, box, cyl, place, local, stamp, stampSolid,
 *   torii, lanternAt, house, pre, solid, rng, fireAt
 * @returns {{ sites: { id: string, name: string, x: number, z: number, kind: string }[], ponds: THREE.Mesh }} the sites (for the
 *   map), and the ponds' still water (one mesh; its reeds and lilies are world/Flora.js's)
 */
export function buildCoastal(K) {
  const { land, col, box, cyl, local, stamp, stampSolid } = K, sites = [];
  const far = (g, x, z, d) => { g.userData.far = { x, z, d }; };

  // ---------------------------------------------------------------- boats
  /** A small fishing boat: open hull, thwarts, a mat awning on hoops at the stern, oars. Local: bow +x. */
  const fishingBoat = B => {
    const P = local(0, 0, 0, 0);
    B.add('wood', P(hull(6.2, 1.7, 0.85), 0, 0, 0), HULL, 1.2);
    B.add('wood', P(box(5.2, 0.06, 1.2), -0.2, 0.62, 0), '#c09a70'); // floorboards
    for (const x of [-1.2, 0.4, 1.6]) B.add('wood', P(box(0.25, 0.08, 1.35), x, 0.78, 0), '#d0b08a'); // thwarts
    for (const x of [-2.6, -1.9]) B.add('wood', P(new THREE.TorusGeometry(0.62, 0.04, 4, 10, Math.PI), x, 0.85, 0, Math.PI / 2), '#4a3a28'); // hoops
    B.add('plaster', P(box(1.0, 0.04, 1.3), -2.25, 1.47, 0), '#d8c090'); // the mat on them
    for (const s of [-1, 1]) B.add('wood', P(box(3.2, 0.06, 0.08), 0.2, 0.9, s * 0.9, s * 0.15), '#d0b08a'); // oars, shipped
  };
  /** A coastal trader: deep hull, deckhouse, one tall mast with a square sail of matting, a stern oar. Local: bow +x. */
  const trader = B => {
    const P = local(0, 0, 0, 0), L = 17, W = 4.6, H = 2.4;
    B.add('wood', P(hull(L, W, H), 0, 0, 0), '#b08a60', 1.5);
    B.add('wood', P(box(L * 0.82, 0.12, W * 0.78), -0.4, H - 0.05, 0), '#d0b08a'); // deck
    B.add('wood', P(box(4.2, 1.9, 3.2), -4.6, H + 0.95, 0), '#6a4a30'); // deckhouse
    B.add('roof', P(box(4.8, 0.18, 3.8), -4.6, H + 1.98, 0), '#3a3a40', 1);
    B.add('wood', P(cyl(0.18, 0.24, 13, 8), 1.2, H + 6.5, 0), '#b08a64'); // mast
    B.add('wood', P(box(0.22, 0.22, 7.2), 1.2, H + 11.6, 0), '#b08a64'); // yard
    B.add('plaster', P(box(0.06, 8.4, 6.8), 1.05, H + 7.2, 0), '#d8c8a0', 1.2); // the sail, furled half down
    for (let i = 0; i < 6; i++) B.add('wood', P(box(0.08, 0.08, 6.9), 1.0, H + 3.4 + i * 1.45, 0), '#6a5440'); // its battens
    B.add('wood', P(box(4.6, 0.2, 0.3), -9.4, H - 0.4, 0, 0, -0.5), '#b08a64'); // stern oar
    for (const s of [-1, 1]) B.add('wood', P(box(L * 0.7, 0.25, 0.12), -0.4, H + 0.2, s * W * 0.38), '#b08a64'); // gunwales
  };
  const boat = (B, kind, x, z, ry) => {
    const y = 0.05;
    stamp(B, `boat:${kind}`, kind === 'trader' ? trader : fishingBoat, x, y - (kind === 'trader' ? 1.1 : 0.35), z, ry);
    const L = kind === 'trader' ? 17 : 6.2, W = kind === 'trader' ? 4.6 : 1.7, top = kind === 'trader' ? y + 1.25 : y + 0.3;
    col.box(x, z, ry, L / 2 * 0.85, W / 2 * 0.8, top); // (stood on: the deck)
    if (kind === 'trader') col.box(x - Math.cos(ry) * 4.6, z + Math.sin(ry) * 4.6, ry, 2.1, 1.6, top + 1.9); // the deckhouse
  };

  // ---------------------------------------------------------------- harbours
  for (const H of HARBOURS) {
    const B = new K.Buckets(), [hx, hz] = H.p, a = H.face, c = Math.cos(a), s = Math.sin(a), r = K.rng(hx * 7 + hz);
    // local frame: +u out to sea (the facing), +v along the shore; world = p + u * (c, s) + v * (-s, c)
    const W = (u, v) => [hx + u * c - v * s, hz + u * s + v * c], ry = -a; // (a box's long side along +u: turned by -a about y)
    const yard = land.heightAt(H.pad[0], H.pad[1]), span = H.big ? 34 : 24;
    // the quay: a stone wall along the shore, from the sea floor up to the yard
    { const [qx, qz] = W(1.5, 0), floor = Math.min(...[-span, 0, span].map(v => land.heightAt(...W(4, v)))); const h = yard - floor + 0.4;
      B.add('stone', K.place(box(4, h, span * 2 + 4), qx, floor + h / 2 - 0.2, qz, ry), '#b8b2a6', 2); col.box(qx, qz, ry, 2, span + 2, yard + 0.2);
      B.add('stone', K.place(box(4.4, 0.3, span * 2 + 4.4), qx, yard + 0.05, qz, ry), '#a09a8e', 2); }
    // piers: plank decks on posts, out over the water
    const piers = H.big ? [[-span * 0.55, 46], [0, 58], [span * 0.55, 40]] : [[-10, 38], [10, 30]];
    for (const [v, len] of piers) {
      const [mx, mz] = W(3.5 + len / 2, v);
      B.add('wood', K.place(box(len, 0.25, 3.6), mx, DECK, mz, ry), '#d0b08a', 1.5);
      col.box(mx, mz, ry, len / 2, 1.8, DECK + 0.12, { floor: true }); // (a floor: walked on, never in the way)
      for (let u = 4; u <= 3.5 + len; u += 4) for (const sv of [-1.6, 1.6]) {
        const [px, pz] = W(u, v + sv), f = land.heightAt(px, pz), ph = DECK - f + 0.3;
        B.add('wood', K.place(cyl(0.16, 0.18, ph, 6), px, f + ph / 2 - 0.15, pz), '#b08a64'); col.circle(px, pz, 0.2, DECK - 0.2, { noClimb: true });
      }
      for (const sv of [-1.9, 1.9]) { const [bx, bz] = W(3.5 + len, v + sv); B.add('wood', K.place(cyl(0.12, 0.14, 1.1, 6), bx, DECK + 0.5, bz), '#9a7a58'); } // bollards at its head
      const [lx, lz] = W(3.5 + len - 1.2, v + 1.3); K.lanternAt(B, lx, DECK + 0.12, lz, ry);
      // boats moored along it
      const [b1x, b1z] = W(10 + len * 0.3, v + 3.6); boat(B, 'fishing', b1x, b1z, -a + (r() - 0.5) * 0.1);
      if (len > 35) { const [b2x, b2z] = W(14 + len * 0.55, v - 3.6); boat(B, 'fishing', b2x, b2z, -a + Math.PI + (r() - 0.5) * 0.1); }
    }
    if (H.big) { const [tx, tz] = W(36, span * 0.55 + 9); boat(B, 'trader', tx, tz, -a); } // the trader at the outer pier
    else { const [tx, tz] = W(28, -20); boat(B, 'trader', tx, tz, -a + 0.1); }
    // the breakwater: a long arm of piled blocks out round the piers' heads
    const arm = [[4, -span - 8], [40, -span - 14], [74, -span - 6], [92, -span * 0.2]];
    for (let i = 1; i < arm.length; i++) {
      const [u0, v0] = arm[i - 1], [u1, v1] = arm[i], n = Math.ceil(Math.hypot(u1 - u0, v1 - v0) / 3.4);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, u = u0 + (u1 - u0) * t, v = v0 + (v1 - v0) * t, [bx, bz] = W(u, v), f = land.heightAt(bx, bz), top = 2.4 + r() * 0.8, sz = 3 + r() * 1.2;
        B.add('stone', K.place(box(sz, top - f, sz * 0.9), bx, (top + f) / 2, bz, ry + (r() - 0.5) * 0.5, (r() - 0.5) * 0.08, (r() - 0.5) * 0.08), STONE[k % 3], 2);
        col.box(bx, bz, ry, sz * 0.45, sz * 0.4, top);
      }
    }
    { const [lx, lz] = W(92, -span * 0.2); K.lanternAt(B, lx, 3.2, lz, ry); } // a light at its end
    // the yard: warehouses along the back, cranes on the quay, nets drying, crates and barrels
    const back = -(H.r - 12);
    for (const [i, v] of (H.big ? [-22, -4, 14] : [-12, 8]).entries()) {
      const [wx, wz] = W(back, v), wy = land.heightAt(wx, wz), w = 9 + (i % 2) * 2, d = 7;
      const kind = K.pre.kura ? 'kura' : K.pre.house ? 'house' : null;
      if (kind) { const hc = K.solid(kind, wx, wy, wz, ry + Math.PI / 2, w); B.place(kind, wx, wy, wz, ry + Math.PI / 2, w, hc); }
      else stamp(B, `ware:${i % 2}`, P => K.house(P, 0, 0, 0, 0, w, d, 4, r, 'kura'), wx, wy, wz, ry + Math.PI / 2), stampSolid(`ware:${i % 2}`, wx, wy, wz, ry + Math.PI / 2);
    }
    for (const v of H.big ? [-12, 20] : [0]) { // a crane: mast, a boom out over the water, the rope and a bale on it
      const [cx, cz] = W(1, v), P = local(cx, yard, cz, ry + Math.PI / 2); // (its +z: out to sea)
      B.add('wood', P(box(0.5, 10, 0.5), 0, 5, 0), '#b08a64'); B.add('stone', P(box(1.6, 0.6, 1.6), 0, 0.3, 0), '#b8b2a6');
      B.add('wood', P(box(0.3, 0.3, 9), 0, 8.6, 3.2, 0, -0.45), '#b08a64'); B.add('wood', P(box(0.03, 5.5, 0.03), 0, 7.0, 7.1), '#c8b890');
      B.add('wood', P(box(1.2, 1.0, 1.2), 0, 3.9, 7.1), '#d0b080'); col.circle(cx, cz, 0.8, yard + 10, { noClimb: true });
    }
    for (let k = 0; k < (H.big ? 4 : 2); k++) { // drying nets on their frames
      const [nx, nz] = W(-8 - (k % 2) * 4, -span + 4 + k * 7), ny = land.heightAt(nx, nz), P = local(nx, ny, nz, ry);
      for (const sv of [-2.6, 2.6]) B.add('wood', P(box(0.14, 2.6, 0.14), 0, 1.3, sv), '#b08a60');
      B.add('wood', P(box(0.12, 0.12, 5.4), 0, 2.55, 0), '#b08a60'); B.add('wood', P(box(0.02, 2.0, 5.0), 0, 1.5, 0), '#3e4a44', 1);
      col.box(nx, nz, ry, 0.15, 2.7, ny + 2.6, { noClimb: true });
    }
    const cargoProps = [];
    for (let k = 0; k < (H.big ? 14 : 8); k++) { // crates and barrels by the quay (upgraded to Poly Haven GLB props when available)
      const [ox, oz] = W(-3 - r() * 10, (r() - 0.5) * span * 1.6), oy = land.heightAt(ox, oz);
      if (r() < 0.5) {
        const sz = 0.8 + r() * 0.5, rot = r() * Math.PI * 2;
        if (asset('props', 'crate')) cargoProps.push(['crate', ox, oy, oz, rot, sz / 0.85]);
        else B.add('wood', K.place(box(sz, sz, sz), ox, oy + sz / 2, oz, rot), '#c8a070');
        col.box(ox, oz, rot, sz / 2, sz / 2, oy + sz);
      } else {
        const sc = 0.9 + r() * 0.25, rot = r() * Math.PI * 2;
        if (asset('props', 'barrel')) cargoProps.push(['barrel', ox, oy, oz, rot, sc]);
        else B.add('wood', K.place(cyl(0.4, 0.4, 1.0, 10), ox, oy + 0.5, oz), '#6a4a2a');
        col.circle(ox, oz, 0.42 * sc, oy + 1.0 * sc);
      }
    }
    { const [lx, lz] = W(-2, span + 2); K.lanternAt(B, lx, yard, lz, ry); const [l2x, l2z] = W(-2, -span - 2); K.lanternAt(B, l2x, yard, l2z, ry); }
    const hGrp = K.flush(B, `harbour:${H.id}`);
    for (const [pid, px, py, pz, prot, psc] of cargoProps) placeCoastalProp(hGrp, pid, px, py, pz, prot, psc);
    // Quay-side bucket & wooden lantern storytelling accents
    { const [bx, bz] = W(-1.8, 3.2); placeCoastalProp(hGrp, 'bucket', bx, land.heightAt(bx, bz), bz, ry + 0.5, 1.15); }
    { const [lx, lz] = W(-2.4, -3.5); placeCoastalProp(hGrp, 'ceramic_pot', lx, land.heightAt(lx, lz), lz, ry - 0.4, 1.1); }
    far(hGrp, hx, hz, HARBOUR_CULL);
    sites.push({ id: H.id, name: H.name, x: hx, z: hz, kind: 'harbour' });
  }

  // ---------------------------------------------------------------- ruins
  // stone pieces, each a prototype built once (a few variants) and stamped with its drawn solid
  const wall = (len, hgt, seed) => B => { // a broken wall: courses of blocks, the top ragged, a block or two fallen out
    const rr = K.rng(seed);
    for (let x = -len / 2; x < len / 2 - 0.1; x += 1.2) {
      const top = hgt * (0.35 + 0.65 * Math.abs(Math.sin(x * 0.7 + seed))) * (0.8 + rr() * 0.4);
      for (let y = 0; y < top; y += 0.6) if (!(y > 0.6 && rr() < 0.08)) B.add('stone', K.place(box(1.18, 0.58, 0.9 + rr() * 0.12), x + 0.6, y + 0.29, (rr() - 0.5) * 0.06), STONE[Math.floor(rr() * 3)], 1.6, 0.25);
    }
    B.add('stone', K.place(box(len + 0.6, 0.3, 1.3), 0, 0.15, 0), MOSS, 2); // its footing, mossed over
  };
  const pillar = (hgt, seed) => B => { // a column on its plinth, broken off
    const rr = K.rng(seed);
    B.add('stone', K.place(box(1.5, 0.6, 1.5), 0, 0.3, 0), STONE[1], 1.6);
    for (let y = 0.6; y < hgt; y += 1.1) B.add('stone', K.place(cyl(0.5, 0.52, 1.08, 10), 0, y + 0.54, 0, rr() * 3, (rr() - 0.5) * 0.04, (rr() - 0.5) * 0.04), STONE[Math.floor(rr() * 3)], 1.6, 0.2);
  };
  const toppled = seed => B => { // a column fallen and broken into drums, its plinth left standing
    const rr = K.rng(seed);
    B.add('stone', K.place(box(1.5, 0.6, 1.5), 0, 0.3, 0), STONE[2], 1.6);
    for (let k = 0; k < 4; k++) B.add('stone', K.place(cyl(0.5, 0.52, 1.05, 10), 1.6 + k * 1.2 + rr() * 0.2, 0.48, (rr() - 0.5) * 0.5, 0, Math.PI / 2 + (rr() - 0.5) * 0.3, Math.PI / 2), STONE[k % 3], 1.6, 0.2);
  };
  const fallenTorii = B => { // a stone torii fallen on its back: the posts, the lintel across them, a broken tie beam
    B.add('stone', K.place(cyl(0.34, 0.4, 6.2, 10), -2.4, 0.38, 0.6, 0, Math.PI / 2, 0.05), '#aaa69e', 1.8);
    B.add('stone', K.place(cyl(0.34, 0.4, 4.1, 10), 2.4, 0.38, 1.6, 0, Math.PI / 2, -0.12), '#aaa69e', 1.8);
    B.add('stone', K.place(box(8.4, 0.55, 0.7), 0, 0.3, 3.4, 0.06), '#a8a49c', 1.8);
    B.add('stone', K.place(box(3.2, 0.4, 0.4), -1.2, 0.2, 2.2, 0.3), '#a8a49c', 1.8);
    for (const sx of [-2.6, 2.6]) B.add('stone', K.place(cyl(0.5, 0.55, 0.6, 10), sx, 0.3, -2.8), '#5a5a56', 1.6); // the bases where it stood
  };
  const hall = B => { // a fallen hall: its stone platform and steps, a few posts still up, the roof slid down in a heap
    B.add('stone', K.place(box(12, 1.0, 9), 0, 0.5, 0), STONE[0], 2); for (let k = 0; k < 3; k++) B.add('stone', K.place(box(3, 0.33, 0.8), 0, 0.17 + k * 0.33, 4.9 + (2 - k) * 0.8 - 0.8), STONE[1], 2);
    for (const [x, z, h] of [[-5.4, -3.9, 4.2], [-1.8, -3.9, 2.6], [5.4, -3.9, 3.6], [-5.4, 3.9, 1.8], [5.4, 3.9, 4.4]]) B.add('wood', K.place(box(0.36, h, 0.36), x, 1 + h / 2, z), OLD_WOOD, 1.5);
    B.add('wood', K.place(box(12.4, 0.3, 0.35), 0, 5.0, -3.9, 0, 0, 0.12), OLD_WOOD, 1.5);
    B.add('roof', K.place(box(9, 0.25, 6), 1.4, 1.9, 0.6, 0.15, 0.32, -0.12), '#4a4a50', 1); // the roof, slid off
    B.add('roof', K.place(box(5, 0.25, 4.2), -3.2, 1.6, -1.2, -0.4, -0.25, 0.2), '#4a4a50', 1);
  };
  const footings = B => { // the outline of a building's stone footings, a doorstep, a hearth
    for (const [x, z, w, d] of [[0, -4, 12, 0.9], [0, 4, 12, 0.9], [-6, 0, 0.9, 8.9], [6, 0, 0.9, 8.9], [0, 0, 0.9, 8]]) B.add('stone', K.place(box(w, 0.7, d), x, 0.35, z), MOSS, 2);
    B.add('stone', K.place(box(2.2, 0.35, 1.0), -2.5, 0.17, 5.0), STONE[1], 2); B.add('stone', K.place(box(1.4, 0.5, 1.4), 3, 0.25, -1.5), '#5a5048', 1.5);
  };
  const piece = (B, key, build, x, z, ry, sink = 0.15) => { const y = land.heightAt(x, z) - sink; stamp(B, key, build, x, y, z, ry); stampSolid(key, x, y, z, ry); };
  for (const [id, name, rx, rz, kind, ry0] of RUINS) {
    const B = new K.Buckets(), r = K.rng(Math.round(rx * 3 + rz * 5)), P = (u, v) => [rx + u * Math.cos(ry0) + v * Math.sin(ry0), rz - u * Math.sin(ry0) + v * Math.cos(ry0)];
    if (kind === 'shrine') {
      { const [x, z] = P(0, 0); piece(B, 'ruin:hall', hall, x, z, ry0, 0.4); }
      { const [x, z] = P(0, 16); piece(B, 'ruin:torii', fallenTorii, x, z, ry0 + 0.1, 0.25); }
      for (const [u, v] of [[-8, 9], [8, 10]]) { const [x, z] = P(u, v); piece(B, `ruin:pillar${Math.abs(u) % 2}`, pillar(1.6 + (u > 0 ? 0.4 : 0), u), x, z, r() * 3); }
      { const [x, z] = P(-3, 9); K.lanternAt(B, x, land.heightAt(x, z), z, ry0); }
    } else if (kind === 'fort') {
      for (const [u, v, a, len] of [[0, -10, 0, 18], [-10, 0, Math.PI / 2, 16], [10, 2, Math.PI / 2, 12], [-6, 10, 0, 8], [7, 10, 0, 6]]) { const [x, z] = P(u, v); piece(B, `ruin:wall${len}`, wall(len, 3.4, len), x, z, ry0 + a); }
      for (const [u, v] of [[-1.6, 10.2], [1.6, 10.2]]) { const [x, z] = P(u, v); piece(B, 'ruin:gatepost', pillar(4.4, 9), x, z, 0); } // the gate's posts
      { const [x, z] = P(4, -2); piece(B, 'ruin:toppled', toppled(4), x, z, r() * 3); }
    } else if (kind === 'field') {
      { const [x, z] = P(0, 0); piece(B, 'ruin:footings', footings, x, z, ry0, 0.25); }
      { const [x, z] = P(14, 6); piece(B, 'ruin:footings', footings, x, z, ry0 + 0.3, 0.3); }
      { const [x, z] = P(-4, 14); piece(B, 'ruin:torii', fallenTorii, x, z, ry0 - 0.4, 0.25); }
      { const [x, z] = P(9, -8); piece(B, 'ruin:wall6', wall(6, 2.2, 6), x, z, ry0 + 1.2); }
    } else if (kind === 'pillars') { // two rows, most fallen
      for (let k = 0; k < 6; k++) for (const v of [-4, 4]) {
        const [x, z] = P(-12 + k * 4.8, v), up = r() < 0.4;
        piece(B, up ? `ruin:pillar${k % 2}` : 'ruin:toppled', up ? pillar(3 + (k % 2) * 2.5, k) : toppled(k), x, z, up ? r() * 3 : ry0 + (v > 0 ? 0.2 : Math.PI - 0.2) + (r() - 0.5) * 0.6, 0.3);
      }
    } else if (kind === 'sunken') { // walls and pillars from the beach out into the shallows, the sea over their feet
      for (let k = 0; k < 4; k++) { const [x, z] = P(k * 9, -6); piece(B, `ruin:wall8`, wall(8, 3.4, 8), x, z, ry0 + Math.PI / 2 + (r() - 0.5) * 0.15, 0.4); }
      for (let k = 0; k < 5; k++) { const [x, z] = P(4 + k * 8, 5); piece(B, k % 2 ? 'ruin:toppled' : `ruin:pillar${k % 2}`, k % 2 ? toppled(k) : pillar(3.5 + k * 0.5, k), x, z, r() * 3, 0.3); }
      { const [x, z] = P(-6, 0); piece(B, 'ruin:footings', footings, x, z, ry0, 0.2); }
    }
    const rGrp = K.flush(B, id);
    // Environmental storytelling props for ancient ruins: museum-scanned Japanese Nio guardian statues & clay vessels
    if (kind === 'shrine') {
      const [gx, gz] = P(0, 11.5);
      const gKey = Math.abs(Math.round(rx + rz)) % 2 === 0 ? 'guardian_nio' : 'guardian_zuishin';
      placeCoastalProp(rGrp, gKey, gx, land.heightAt(gx, gz) - 0.08, gz, ry0, 1.15);
      const [px, pz] = P(3.4, 6.2);
      placeCoastalProp(rGrp, 'ceramic_pot', px, land.heightAt(px, pz) - 0.04, pz, ry0 + 0.6, 1.15);
      const [lx, lz] = P(-3.6, 5.5);
      placeCoastalProp(rGrp, 'lantern', lx, land.heightAt(lx, lz) - 0.02, lz, ry0 - 0.3, 1.25);
    } else if (kind === 'pillars') {
      const [gx, gz] = P(-14.5, 0);
      placeCoastalProp(rGrp, 'guardian_zenki', gx, land.heightAt(gx, gz) - 0.08, gz, ry0 + Math.PI / 2, 1.2);
    } else if (kind === 'field' || kind === 'fort') {
      const [px, pz] = P(2.5, 2.5);
      placeCoastalProp(rGrp, 'ceramic_pot', px, land.heightAt(px, pz) - 0.04, pz, r() * 6, 1.1);
      const [bx, bz] = P(-3.2, -1.8);
      placeCoastalProp(rGrp, 'barrel', bx, land.heightAt(bx, bz) - 0.06, bz, r() * 6, 0.95);
    }
    far(rGrp, rx, rz, RUIN_CULL);
    sites.push({ id, name, x: rx, z: rz, kind: 'ruin' });
  }

  // ---------------------------------------------------------------- the named islets: a shrine, a lantern tower, broken bells
  const hokora = B => { // a little stone shrine on a step, a roof of stone
    B.add('stone', K.place(box(2.2, 0.4, 2.2), 0, 0.2, 0), STONE[0], 1.6); B.add('stone', K.place(box(1.2, 1.1, 1.0), 0, 0.95, 0), STONE[1], 1.6);
    B.add('stone', K.place(new THREE.ConeGeometry(1.15, 0.7, 4), 0, 1.85, 0, Math.PI / 4), '#9e9a92', 1.6); B.add('lacquer', K.place(box(0.5, 0.6, 0.06), 0, 0.95, 0.52));
  };
  const tower = B => { // a lantern tower: a tall stone tōrō on a stepped base, its light seen across the strait
    B.add('stone', K.place(box(4, 1, 4), 0, 0.5, 0), STONE[0], 2); B.add('stone', K.place(box(3, 0.8, 3), 0, 1.4, 0), STONE[1], 2);
    B.add('stone', K.place(cyl(0.6, 0.8, 5, 10), 0, 4.3, 0), STONE[0], 1.6); B.add('stone', K.place(box(2.6, 0.4, 2.6), 0, 7, 0), STONE[2], 1.6);
    B.add('shoji', K.place(box(1.6, 1.6, 1.6), 0, 8, 0), '#ffe0a0', 0); B.add('stone', K.place(new THREE.ConeGeometry(2, 1.4, 4), 0, 9.5, 0, Math.PI / 4), '#9e9a92', 1.6);
  };
  const bells = B => { // fallen temple bells, green with age, half in the sand by their broken frame
    for (const [x, z, a] of [[0, 0, 0.3], [3.2, 1.5, 1.4]]) { B.add('lacquer', K.place(cyl(0.9, 1.1, 2.2, 14), x, 0.9, z, a, 1.2, 0), '#3e6a5a'); }
    B.add('wood', K.place(box(0.4, 4, 0.4), -2.6, 2, -1.6), OLD_WOOD); B.add('wood', K.place(box(0.4, 2.2, 0.4), 2.2, 1.1, -1.8, 0, 0, 0.2), OLD_WOOD); B.add('wood', K.place(box(5.6, 0.4, 0.4), -0.4, 0.4, -2.6, 0.2), OLD_WOOD);
  };
  for (const [ix, iz, , , name] of ISLETS) {
    if (!name) continue;
    const B = new K.Buckets(), id = `islet_${name.toLowerCase().replace(/[^a-z]+/g, '_')}`, y = land.heightAt(ix, iz);
    if (/Lantern/.test(name)) { piece(B, 'islet:tower', tower, ix, iz, 0.3, 0.3); K.fireAt(ix, y + 7.7, iz); }
    else if (/Bells/.test(name)) { piece(B, 'islet:bells', bells, ix, iz, 0.6, 0.3); const [x, z] = [ix + 8, iz + 6]; piece(B, 'ruin:wall8', wall(8, 3.4, 8), x, z, 1.1); piece(B, 'ruin:toppled', toppled(3), ix - 9, iz + 4, 2.2); }
    else if (/Ember/.test(name)) { piece(B, 'ruin:wall6', wall(6, 2.2, 6), ix, iz + 4, 0.4); piece(B, 'ruin:pillar1', pillar(3, 1), ix - 5, iz - 3, 0); piece(B, 'islet:hokora', hokora, ix + 4, iz - 4, 2.4); }
    else { piece(B, 'islet:hokora', hokora, ix, iz, Math.atan2(-ix, -iz)); K.torii(B, ix - Math.sin(Math.atan2(-ix, -iz)) * -6, land.heightAt(ix, iz) - 0.2, iz - Math.cos(Math.atan2(-ix, -iz)) * -6, Math.atan2(-ix, -iz), 0.5, col); }
    const iGrp = K.flush(B, id);
    if (!/Lantern|Bells/.test(name)) {
      placeCoastalProp(iGrp, 'ceramic_pot', ix + 1.6, land.heightAt(ix + 1.6, iz + 1.2) - 0.03, iz + 1.2, 0.8, 1.0);
      placeCoastalProp(iGrp, 'lantern', ix - 1.5, land.heightAt(ix - 1.5, iz + 1.1) - 0.02, iz + 1.1, 2.2, 1.15);
    }
    far(iGrp, ix, iz, ISLET_CULL);
    sites.push({ id, name, x: ix, z: iz, kind: 'islet' });
  }

  // ---------------------------------------------------------------- the ponds' still water: a disc at each one's level
  const discs = PONDS.map(([x, z, r]) => new THREE.CircleGeometry(r * 1.1, 28).rotateX(-Math.PI / 2).translate(x, pondLevel(land, x, z, r), z));
  const ponds = new THREE.Mesh(mergeGeometries(discs), new THREE.MeshStandardMaterial({ color: '#2a4e4a', roughness: 0.05, metalness: 0.15, transparent: true, opacity: 0.85, depthWrite: false }));
  ponds.name = 'ponds'; ponds.receiveShadow = true; ponds.renderOrder = 1;
  return { sites, ponds };
}
