import * as THREE from 'three';
import { ITEMS } from '../data/items.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildWeapon, buildSheath, movePose, MOVES, GUARD, moveCode, classOf, BODY_GAP } from './Weapons.js';
import { toToon, createInvertedHullOutline, loadGLTF } from '../world/Assets.js';
import { prepareLOD, attachLOD } from '../render/CharacterLOD.js';
import { addRim } from '../render/Rim.js';
import { clothAttributes, makeCloth, clothShadow, updateCloth, setFace } from '../render/Cloth.js';
import { prepareOutfits, wearOutfit, pieceMeshes } from './Outfits.js';
import { waterAt } from '../world/Land.js';
import { riverAt, waterFlowAt } from '../world/Rivers.js';
import { SEA_EDGE } from '../data/lands.js';

const _flow = { x: 0, z: 0 };
/** Highest swimmable water surface at (x, z): sea level (0) or an inland river/plunge-pool surface. */
function waterSurfaceAt(x, z) {
  const rv = riverAt(x, z);
  return rv && rv.d <= rv.hw + 0.6 && rv.L > 0.05 ? rv.L : 0;
}
import {
  COS_50_DEG,
  probeWallAndLedge,
  computeClimbStaminaDrain,
  evaluateRainSlip,
  ClimbBody,
  CLIMB_COL_H,
  CLIMB_COL_X,
  CLIMB_STAND,
  surfaceRay,
} from './Climbing.ts';

// The Wanderer: a samurai-style figure (hat, robe/armour, sword). makeWanderer() is also used for
// other players and NPCs. The model faces +X. setGear() swaps weapon, helmet and armour.
const std = (color, o = {}) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...o }); addRim(m); return m; };
const add = (parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; parent.add(m); return m;
};
const lacquer = (c) => std(c, { roughness: 0.35, metalness: 0.2 });

export const DEFAULT_GEAR = { weapon: 'bokken', head: 'straw_kasa', body: 'travel_robe', arms: null, legs: null, drawn: false };

// ---------------------------------------------------------------- rigged character (Blender -> glTF)
// public/assets/characters/wanderer.glb (tools/blender/build_characters.py): skinned body, gear meshes
// toggled per equipment, and animation clips blended by animateWanderer(). Loaded once at startup;
// until then (or if missing) the procedural figure below is used.
// Every human model (tools/blender/build_humans.py) shares one skeleton and clip set.
export const HUMANS = ['samurai', 'wayfarer', 'hero', 'ronin', 'wanderer', 'hayame', 'farmer', 'merchant', 'monk', 'fisher'];
// high-detail models that keep their original PBR textures, no toon / outline
const SCANNED = new Set(['samurai', 'wayfarer', 'hero', 'ronin', 'hayame', 'farmer', 'merchant', 'monk', 'fisher']);
// the player's (and other players') model: the Samurai built from assets_src/samurai_warrior.glb (tools/blender/build_samurai_player.py)
export const PLAYER_MODEL = 'samurai';
// in the gallery only: nobody in the game wears them
const GALLERY_ONLY = new Set(['ronin', 'hero', 'wayfarer']);
const RIGS = {};
/**
 * Load the human rigs (and their decimated bodies). The game leaves out the models only the gallery shows (GALLERY_ONLY).
 * @param {string[]} [names] which of HUMANS
 */
export async function loadRig(names = HUMANS.filter(n => !GALLERY_ONLY.has(n))) {
  await Promise.allSettled(names.map(async n => { // loadGLTF never rejects: a missing model is logged and skipped
    const g = await loadGLTF(`assets/characters/${n}.glb`, `character "${n}"`, n === 'wanderer' ? 'using the procedural figure' : 'using the wanderer rig or the procedural figure');
    if (g && n === 'wayfarer') foldBakedHilt(g.scene);
    if (g) RIGS[n] = { scene: g.scene, clips: Object.fromEntries(g.animations.map(c => [c.name, c])) };
    if (g) clothAttributes(g.scene); // (the wayfarer's cloth weights: render/Cloth.ts)
    if (g && SCANNED.has(n)) g.scene.traverse(o => { if (o.isMesh) for (const m of [o.material].flat()) addRim(m); }); // (shared by every copy; toon models get theirs in makeRigged)
    if (g && SCANNED.has(n)) { // decimated body for shadows and distance (render/CharacterLOD.ts, tools/blender/make_lod.py)
      const lod = await loadGLTF(`assets/characters/${n}_lod1.glb`, `character LOD "${n}"`, 'using the full mesh at every distance');
      if (lod && n === 'wayfarer') foldBakedHilt(lod.scene);
      if (lod) { clothAttributes(lod.scene); RIGS[n].lod = prepareLOD(g.scene, lod.scene); }
    }
  }));
  await loadSwings();
  if (PLAYER_MODEL === 'wayfarer' && RIGS[PLAYER_MODEL]) { // wayfarer-specific outfit pieces (player/Outfits.ts)
    const g = await loadGLTF('assets/characters/outfits.glb', "the wayfarer's other clothes", 'armour changes only his numbers');
    if (g) { clothAttributes(g.scene); prepareOutfits(g.scene, RIGS[PLAYER_MODEL].scene); }
  }
  return RIGS;
}
// ---------------------------------------------------------------- stances and swings (tools/blender/build_swings.py)
// swings.glb holds the skeleton and every weapon family's clips, once, for everyone. They are not mixer actions: a hundred clips
// on each of thirty people would be walked every frame. Each is read into flat arrays (a uniform grid over its length, addressed
// by progress k), and played on top of the mixer's pose by the few people who need it this frame (animateRig: layers).
const GRIP_TILT = 18 * Math.PI / 180; // the handle crosses the closed fist this far off square: the same numbers as tools/blender/build_swings.py
const PALM_R = new THREE.Vector3(0.03, 0.098, 0), PALM_L = new THREE.Vector3(-0.03, 0.098, 0); // the fist's middle, in the hand bone's frame (measured on the wayfarer's mesh)
const GRIP_Q = (() => { // a weapon's rotation in the hand's frame (weapon: +Y its butt end, -X its edge; hand: +Y to the fingers, +X his left, +Z behind)
  const d = new THREE.Vector3(0, -Math.sin(GRIP_TILT), -Math.cos(GRIP_TILT)), e = new THREE.Vector3(0, 1, 0).addScaledVector(d, -d.y).normalize();
  const x = e.clone().negate(), y = d.clone().negate();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
})();
const GRIP_QI = GRIP_Q.clone().invert();
const LAY_BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'shoulder_L', 'upper_arm_L', 'forearm_L', 'hand_L', 'shoulder_R', 'upper_arm_R', 'forearm_R', 'hand_R', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];
const ARM_R = new Set(['shoulder_R', 'upper_arm_R', 'forearm_R', 'hand_R']), ARM_L = new Set(['shoulder_L', 'upper_arm_L', 'forearm_L', 'hand_L']);
let SWINGS = null; // { scene, clips }
async function loadSwings() {
  const g = await loadGLTF('assets/characters/swings.glb', 'the stance and swing clips', 'using the old sword clips in each character');
  if (!g) return;
  SWINGS = { scene: g.scene, clips: g.animations };
  for (const [n, RIG] of Object.entries(RIGS)) if (n === PLAYER_MODEL || n === 'wanderer') RIG.swings = swingsFor(RIG); // (who ever fights: the player, other players and the duelists)
}
/** The clips on one model's skeleton: the same bone rotations if it has the clips' own skeleton, retargeted if its rest pose differs. */
function swingsFor(RIG) {
  const src = {}, dst = {}; SWINGS.scene.traverse(o => { if (o.isBone) src[o.name] = o; }); RIG.scene.traverse(o => { if (o.isBone) dst[o.name] = o; });
  const worldRest = B => { const W = {}; for (const n of LAY_BONES) { const q = new THREE.Quaternion(); for (let b = B[n]; b?.isBone; b = b.parent) q.premultiply(b.quaternion); W[n] = q; } return W; };
  const Ws = worldRest(src), Wt = worldRest(dst);
  // laid on the clip's skeleton: a limb's direction at rest in each, so the target's rest shape does not matter (mocap.py _align)
  const child = { hips: 'spine', spine: 'chest', chest: 'neck', neck: 'head' }; for (const s of ['L', 'R']) Object.assign(child, { [`shoulder_${s}`]: `upper_arm_${s}`, [`upper_arm_${s}`]: `forearm_${s}`, [`forearm_${s}`]: `hand_${s}`, [`thigh_${s}`]: `shin_${s}`, [`shin_${s}`]: `foot_${s}` });
  const A = {}, same = LAY_BONES.every(n => dst[n] && src[n] && Math.abs(dst[n].quaternion.dot(src[n].quaternion)) > 0.9999 && dst[n].position.distanceTo(src[n].position) < 1e-3);
  if (!same) for (const n of LAY_BONES) {
    const c = child[n], q = new THREE.Quaternion();
    if (c && src[c] && dst[c]) q.setFromUnitVectors(dst[c].position.clone().applyQuaternion(Wt[n]).normalize(), src[c].position.clone().applyQuaternion(Ws[n]).normalize());
    A[n] = Ws[n].clone().invert().multiply(q).multiply(Wt[n]);
  }
  const hipScale = dst.hips.position.length() / (src.hips.position.length() || 1), out = {};
  const q = new THREE.Quaternion(), P = {}, Q = {}; for (const n of LAY_BONES) { P[n] = new THREE.Quaternion(); Q[n] = new THREE.Quaternion(); }
  for (const c of SWINGS.clips) {
    const n = Math.max(2, Math.round(c.duration * 60)), read = {}; let hp = null;
    for (const t of c.tracks) { const [b, prop] = t.name.split('.'); if (prop === 'quaternion' && dst[b] && Q[b]) read[b] = t.createInterpolant(); else if (prop === 'position' && b === 'hips') hp = t.createInterpolant(); }
    const bones = LAY_BONES.filter(b => read[b]), tr = bones.map(b => ({ b, q: new Float32Array((n + 1) * 4) })), hips = hp ? new Float32Array((n + 1) * 3) : null;
    for (let f = 0; f <= n; f++) {
      const time = f / n * c.duration;
      for (const b of bones) { const v = read[b].evaluate(time); Q[b].set(v[0], v[1], v[2], v[3]); }
      if (!same) for (const b of bones) { // from the source's rotation in the rig's frame to the target's
        const w = Q[b].clone(); for (let o = src[b].parent; o?.isBone; o = o.parent) w.premultiply(read[o.name] ? Q[o.name] : o.quaternion);
        P[b].copy(w).multiply(A[b]);
      }
      tr.forEach((T, i) => {
        const b = bones[i]; if (same) q.copy(Q[b]); else { q.copy(P[b]); const pa = dst[b].parent; if (pa?.isBone && P[pa.name]) q.premultiply(P[pa.name].clone().invert()); }
        T.q[f * 4] = q.x; T.q[f * 4 + 1] = q.y; T.q[f * 4 + 2] = q.z; T.q[f * 4 + 3] = q.w;
      });
      if (hips) { const v = hp.evaluate(time), r = src.hips.position, t = dst.hips.position; for (let i = 0; i < 3; i++) hips[f * 3 + i] = same ? v[i] : t.getComponent(i) + (v[i] - r.getComponent(i)) * hipScale; }
    }
    out[c.name] = { name: c.name, n, tr, hips, armR: tr.filter(T => ARM_R.has(T.b)), armL: tr.filter(T => ARM_L.has(T.b)), arms: tr.filter(T => ARM_R.has(T.b) || ARM_L.has(T.b)) };
  }
  return out;
}
const _lq = new THREE.Quaternion();
/** One track's rotation at progress k (0..1) into `out` (a straight blend between the two nearest keys: they are 1/60 s apart). */
function readTrack(T, n, k, out) {
  const f = Math.min(n - 1e-4, Math.max(0, k) * n), i = f | 0, u = f - i, a = T.q, j = i * 4, l = j + 4;
  const s = a[j] * a[l] + a[j + 1] * a[l + 1] + a[j + 2] * a[l + 2] + a[j + 3] * a[l + 3] < 0 ? -u : u, m = 1 - u;
  out.set(a[j] * m + a[l] * s, a[j + 1] * m + a[l + 1] * s, a[j + 2] * m + a[l + 2] * s, a[j + 3] * m + a[l + 3] * s).normalize();
  return out;
}
/** Play tracks of a clip at k: on top of what the bones have by weight w. */
function playTracks(R, C, tracks, k, w = 1) {
  for (let i = 0; i < tracks.length; i++) {
    const T = tracks[i], b = R.bones[T.b]; if (!b) continue;
    if (w >= 1) readTrack(T, C.n, k, b.quaternion);
    else if (w > 0) { readTrack(T, C.n, k, _lq); const q = b.quaternion; if (q.dot(_lq) < 0) _lq.set(-_lq.x, -_lq.y, -_lq.z, -_lq.w); q.set(q.x + (_lq.x - q.x) * w, q.y + (_lq.y - q.y) * w, q.z + (_lq.z - q.z) * w, q.w + (_lq.w - q.w) * w).normalize(); }
  }
}
function playHips(R, C, k, w = 1) {
  const a = C.hips, hp = R.bones.hips?.position; if (!a || !hp) return;
  const f = Math.min(C.n - 1e-4, Math.max(0, k) * C.n), i = f | 0, u = f - i, j = i * 3;
  const x = a[j] + (a[j + 3] - a[j]) * u, y = a[j + 1] + (a[j + 4] - a[j + 1]) * u, z = a[j + 2] + (a[j + 5] - a[j + 2]) * u;
  hp.set(hp.x + (x - hp.x) * w, hp.y + (y - hp.y) * w, hp.z + (z - hp.z) * w);
}
/** The stance a weapon's class stands in (build_swings.py S). */
function stanceName(st) {
  if (st.family === 'sword') return st.hands === 2 ? 'sword2' : 'sword1';
  if (st.family === 'spear') return 'spear';
  if (st.family === 'polearm') return 'naginata';
  if (st.family === 'club' || (st.family === 'axe' && st.hands === 2)) return 'heavy';
  if (st.family === 'axe') return 'axe';
  if (st.family === 'dagger') return 'dagger';
  return null; // (a bow: Guard, and its own pose)
}
/** The clip of a move for this many hands, or of the other number if it only has that one (or of the move it stands in for, SWING_ALIAS). */
function swingClip(SW, move, hands) {
  const C = (hands === 2 ? SW[move + '_2H'] ?? SW[move] : SW[move] ?? SW[move + '_2H']) ?? null;
  return C ?? (SWING_ALIAS[move] ? swingClip(SW, SWING_ALIAS[move], hands) : null);
}
/** Keyed clips a move borrows while swings.glb has none of its own (a file built before the move). */
const SWING_ALIAS = { flipStrike: 'overhead', flipThrust: 'yariLunge' };
const BLEND_TO_SWING = 0.042, BLEND_FROM_CARRY = 0.085, BLEND_STANCE = 0.13, TRUNK_TURN = { spear: 30, naginata: 30 }; // crisp, fluid combat transitions
const DRAW_GRASP = 0.4, DRAW_T = 0.5, SHEATHE_T = 0.62; // (DRAW_GRASP: build_swings.py GRASP, how far through its draw clip the hand closes on the weapon)
const _wm = new THREE.Matrix4(), _wm2 = new THREE.Matrix4(), _ws = new THREE.Vector3();
/** Hand a weapon to a new holder without a jump: it stays where it is in the world, then settles into its place in the holder (R.wEase). */
function passWeapon(R, o, parent, y = 0) {
  if (!o.parent) { o.position.set(0, y, 0); o.quaternion.identity(); parent.add(o); return; }
  o.updateWorldMatrix(true, false); parent.updateWorldMatrix(true, false);
  _wm.copy(o.matrixWorld).premultiply(_wm2.copy(parent.matrixWorld).invert());
  parent.add(o); _wm.decompose(o.position, o.quaternion, _ws);
  R.wEase = { o, y, left: 0.12 };
}
function settleWeapon(R, dt) {
  const E = R.wEase; E.left -= dt; const o = E.o;
  if (E.left <= 0) { o.position.set(0, E.y, 0); o.quaternion.identity(); R.wEase = null; return; }
  const a = Math.min(1, dt / (E.left + dt));
  o.position.lerp(_ws.set(0, E.y, 0), a); o.quaternion.slerp(_lq.identity(), a);
}
/** Where a weapon goes for its current state: in the hand, or on the body. */
function seatWeapon(R, P, gear) {
  const st = classOf(gear.weapon), o = P.weapon; if (!o) return;
  if (gear.drawn) passWeapon(R, o, st.bow && P.handL ? P.handL : P.gripR ?? P.handR);
  else { const spot = P.carry[st.carry] ?? P.carry.hip, S = st.shape; passWeapon(R, o, spot, spot.userData.mid ? -(S.grip - 0.08 - 0.12 - S.len) / 2 : 0); }
}
const _dr = {
  p: new THREE.Vector3(), q: new THREE.Quaternion(), ax: new THREE.Vector3(),
  g: new THREE.Vector3(), p0: new THREE.Vector3(), p1: new THREE.Vector3(), p2: new THREE.Vector3(),
  hp: new THREE.Vector3(), hq: new THREE.Quaternion(), cp: new THREE.Vector3(), cq: new THREE.Quaternion(),
  d: new THREE.Vector3(), e: new THREE.Vector3(), m: new THREE.Matrix4(), qh: new THREE.Quaternion(),
};
/**
 * Procedural 2-bone IK draw / sheathe motion on the right arm and upper torso (setGear starts it).
 * Replaces the baked Draw_* clip tracks whose wrists folded up to 178 degrees: the torso gently turns
 * to let the right arm reach the real carry spot smoothly, grasps the hilt at DRAW_GRASP, pulls cleanly
 * along the scabbard/sheath axis, and arcs into the ready guard while wristPose enforces natural limits.
 */
function drawMotion(model, R, dt, act) {
  const D = R.draw, U = model.userData, P = U.parts, B = R.bones;
  if (act?.kind === 'swing' || act?.kind === 'roll' || U.charge != null || U.deadT != null || U.riding || U.climbing || U.swim || U.fish || U.bow != null || !P.weapon) {
    if (!D.moved) seatWeapon(R, P, U.gear);
    R.draw = null;
    return;
  }
  D.t += dt;
  const k = Math.min(1, D.t / (D.dir > 0 ? DRAW_T : SHEATHE_T));
  const q = D.dir > 0 ? k : 1 - k; // 0 = rest, DRAW_GRASP = hilt grasp, 1 = drawn ready
  const SS = THREE.MathUtils.smoothstep;
  if (!D.moved && (D.dir > 0 ? q >= DRAW_GRASP : q <= DRAW_GRASP)) { seatWeapon(R, P, U.gear); D.moved = true; }
  const env = SS(k, 0, 0.16) * (1 - SS(k, 0.80, 1));
  if (env > 0.001 && B.hips && B.chest && B.upper_arm_R && B.forearm_R && B.hand_R) {
    const st = U.gear.weapon ? classOf(U.gear.weapon) : null;
    const carry = st?.carry ?? 'hip';
    const spot = P.carry?.[carry] ?? P.carry?.hip;
    const dr = _dr;
    rigXf(B.hips, dr.hp, dr.hq);
    rigXf(B.chest, dr.cp, dr.cq);
    // Locate the real hilt/carry point in rig space (+X left, +Y up, +Z forward)
    if (spot) {
      const parentBone = B[CARRY[carry]?.bone ?? 'hips'] ?? B.hips;
      rigXf(parentBone, dr.p, dr.q);
      dr.p.add(_ikT.copy(spot.position).applyQuaternion(dr.q));
      dr.q.multiply(spot.quaternion);
      dr.ax.set(0, 1, 0).applyQuaternion(dr.q).normalize(); // +Y along weapon butt/hilt
    } else {
      dr.p.copy(dr.hp).add(_ikT.set(0.18, 0.04, 0.12));
      dr.ax.set(-0.5, 0.5, 0.7).normalize();
    }
    const isBow = !!st?.bow;
    const isBack = carry === 'back' || carry === 'pole' || isBow;
    const isBelt = carry === 'belt' || carry === 'small';
    // Gentle torso & shoulder counter-turn so the drawing arm reaches naturally without twisting backward
    const reachPhase = SS(q, 0.08, DRAW_GRASP) * (1 - SS(q, 0.52, 0.94)) * env;
    if (isBow && B.upper_arm_L && B.forearm_L && B.hand_L) {
      turnInRig(B.chest, _ikY, 0.12 * reachPhase);
      if (B.shoulder_L) turnInRig(B.shoulder_L, _ikX, -0.16 * reachPhase);
      rigXf(B.hips, dr.hp, dr.hq);
      rigXf(B.chest, dr.cp, dr.cq);
      // Left-arm over-shoulder bow draw/sheathe arc
      dr.p0.set(dr.hp.x + 0.28, dr.hp.y + 0.08, dr.hp.z + 0.16);
      dr.p1.set(dr.cp.x + 0.22, dr.cp.y + 0.36, dr.cp.z - 0.10); // grasp bow limb over left shoulder
      dr.p2.set(dr.cp.x + 0.28, dr.cp.y + 0.38, dr.cp.z + 0.26); // clear shoulder forward
      _ikG.set(dr.hp.x + 0.26, dr.hp.y + 0.24, dr.hp.z + 0.34);  // ready left-hand bow carry
      _ikPole.set(0.85, 0.20, -0.45).normalize();
      if (q < DRAW_GRASP) {
        dr.g.lerpVectors(dr.p0, dr.p1, SS(q / DRAW_GRASP, 0, 1));
      } else if (q < 0.74) {
        dr.g.lerpVectors(dr.p1, dr.p2, SS((q - DRAW_GRASP) / (0.74 - DRAW_GRASP), 0, 1));
      } else {
        dr.g.lerpVectors(dr.p2, _ikG, SS((q - 0.74) / 0.26, 0, 1));
      }
      rigXf(B.upper_arm_L, _ikRoot, _ikQa);
      const maxReachL = (B.forearm_L.position.length() + B.hand_L.position.length()) * 0.94;
      if (_ikRoot.distanceTo(dr.g) > maxReachL) dr.g.sub(_ikRoot).setLength(maxReachL).add(_ikRoot);
      reach(R, 'upper_arm_L', 'forearm_L', 'hand_L', dr.g, _ikPole, env);
    } else {
      if (!isBack && !isBelt) {
        turnInRig(B.spine, _ikY, 0.14 * reachPhase);
        turnInRig(B.chest, _ikY, 0.16 * reachPhase);
        if (B.neck) turnInRig(B.neck, _ikY, -0.22 * reachPhase); // eyes stay forward
        if (B.shoulder_R) turnInRig(B.shoulder_R, _ikY, 0.18 * reachPhase);
      } else if (isBack) {
        turnInRig(B.chest, _ikY, -0.10 * reachPhase);
        if (B.shoulder_R) turnInRig(B.shoulder_R, _ikX, -0.18 * reachPhase);
      }
      // Re-read chest/hips after torso turn
      rigXf(B.hips, dr.hp, dr.hq);
      rigXf(B.chest, dr.cp, dr.cq);
      if (spot) {
        const parentBone = B[CARRY[carry]?.bone ?? 'hips'] ?? B.hips;
        rigXf(parentBone, dr.p, dr.q);
        dr.p.add(_ikT.copy(spot.position).applyQuaternion(dr.q));
        dr.q.multiply(spot.quaternion);
        dr.ax.set(0, 1, 0).applyQuaternion(dr.q).normalize();
      }
      // Keyframe waypoints for the right wrist in rig space
      if (isBack) {
        dr.p0.set(dr.hp.x - 0.30, dr.hp.y + 0.08, dr.hp.z + 0.18);
        // Align back-carry grasp smoothly toward the real back/pole carry spot over the right shoulder
        dr.p1.set(dr.cp.x - 0.24, dr.cp.y + 0.38, dr.cp.z - 0.08);
        if (spot) {
          _ikT.copy(dr.p).addScaledVector(dr.ax, carry === 'pole' ? -0.15 : 0.22);
          dr.p1.lerp(_ikT, 0.45);
          dr.p1.y = Math.max(dr.cp.y + 0.28, dr.p1.y);
        }
        dr.p2.set(dr.cp.x - 0.28, dr.cp.y + 0.42, dr.cp.z + 0.26); // pulled clear above shoulder
        _ikG.set(dr.hp.x - 0.28, dr.hp.y + 0.26, dr.hp.z + 0.36);  // ready guard
        _ikPole.set(-0.85, 0.25, -0.45).normalize();
      } else if (isBelt) {
        dr.p0.set(dr.hp.x - 0.30, dr.hp.y - 0.04, dr.hp.z + 0.14);
        dr.p1.copy(dr.p).add(_ikT.set(-0.04, 0.06, 0.08));
        dr.p2.set(dr.hp.x - 0.26, dr.hp.y + 0.14, dr.hp.z + 0.36);
        _ikG.set(dr.hp.x - 0.28, dr.hp.y + 0.24, dr.hp.z + 0.34);
        _ikPole.set(-0.85, -0.40, -0.40).normalize();
      } else {
        // Classic hip katana draw (iaijutsu arc): reach across front of sash -> grasp -> draw forward-right -> guard
        dr.p0.set(dr.hp.x - 0.28, dr.hp.y - 0.02, dr.hp.z + 0.20);
        dr.p1.copy(dr.p).addScaledVector(dr.ax, 0.06).add(_ikT.set(-0.02, 0.04, 0.10));
        dr.p2.set(dr.hp.x - 0.14, dr.hp.y + 0.16, dr.hp.z + 0.44); // clearing the scabbard forward-right
        _ikG.set(dr.hp.x - 0.36, dr.hp.y + 0.04, dr.hp.z + 0.28);  // BotW ready guard
        _ikPole.set(-0.55, -0.68, -0.48).normalize();
      }
      if (q < DRAW_GRASP) {
        const u = SS(q / DRAW_GRASP, 0, 1);
        dr.g.lerpVectors(dr.p0, dr.p1, u);
        if (!isBack && !isBelt) dr.g.z += Math.sin(u * Math.PI) * 0.12; // clear belly arc
      } else if (q < 0.74) {
        const u = SS((q - DRAW_GRASP) / (0.74 - DRAW_GRASP), 0, 1);
        dr.g.lerpVectors(dr.p1, dr.p2, u);
        if (!isBack && !isBelt) dr.g.y += Math.sin(u * Math.PI) * 0.05;
      } else {
        const u = SS((q - 0.74) / 0.26, 0, 1);
        dr.g.lerpVectors(dr.p2, _ikG, u);
      }
      // Clamp reach within arm length so the elbow never hyper-extends
      rigXf(B.upper_arm_R, _ikRoot, _ikQa);
      const maxReach = (B.forearm_R.position.length() + B.hand_R.position.length()) * 0.94;
      if (_ikRoot.distanceTo(dr.g) > maxReach) dr.g.sub(_ikRoot).setLength(maxReach).add(_ikRoot);
      reach(R, 'upper_arm_R', 'forearm_R', 'hand_R', dr.g, _ikPole, env);
      // Natural hand orientation along the pull / guard vector
      if (isBack) dr.d.set(-0.2, 0.55, 0.80).normalize();
      else if (q < 0.74) dr.d.set(-0.45, 0.35, 0.82).normalize();
      else dr.d.set(-0.30, 0.34, 0.89).normalize();
      dr.e.set(-1, 0, 0).addScaledVector(dr.d, -dr.d.dot(_ikT.set(-1, 0, 0))).normalize();
      _ikU.copy(dr.e).negate(); _ikV.copy(dr.d).negate(); _ikN.crossVectors(_ikU, _ikV);
      dr.qh.setFromRotationMatrix(dr.m.makeBasis(_ikU, _ikV, _ikN)).multiply(GRIP_QI);
      rigXf(B.forearm_R, _ikU, _ikQb);
      _ikQa.copy(_ikQb).invert().multiply(dr.qh);
      B.hand_R.quaternion.slerp(_ikQa, env * 0.85);
    }
  }
  if (k >= 1) R.draw = null;
}
// A drawn blade on the move (layers, mode 3): held low at his right side, the blade trailing down, back and out from his
// hip, edge out, clear of his legs and body; a two-handed one with both hands there (the left on the grip: gripPose). The
// arm clips for a walk and a run (build_swings.py MOVING) were posed on a trunk standing up straight: over the motion
// capture's lean and twist their blade went back into his hip and the back of his thigh at every stride (7 cm deep).
// Per gait, in the rig's frame (+X his left, +Y up, +Z forward): the fist off the hips (x, below them, ahead of them), the
// arm's swing with the stride (m), the blade's way (out, down, back): the fist out past the cloak's hem, the blade mostly
// back so the end of the grip past the fist points ahead, not in at his belly. A polearm keeps its own carry; a bow, its pose.
/** (exported for the tests that measure the blade's clearance) */
export const LOW_CARRY = {
  walk: { x: -0.45, drop: 0.12, z: 0.06, swing: 0.07, dir: [-0.4, -0.72, -0.56] },
  run: { x: -0.47, drop: 0.1, z: 0.02, swing: 0.1, dir: [-0.38, -0.5, -0.78] },
  sprint: { x: -0.48, drop: 0.08, z: -0.03, swing: 0.12, dir: [-0.36, -0.42, -0.83] },
};

// ---------------------------------------------------------------- BotW-inspired procedural IK sword stance & swings
// Rig frame: +X = character's left, -X = character's right, +Y = up, +Z = forward.
// Each pose specifies right-hand fist target (relative to hips), blade tip direction (dir),
// cutting-edge normal hint (edge), torso yaw/pitch, hip drop, left-hand counterbalance target, and optional spin.
const BOTW_GUARD = {
  h: [-0.36, 0.04, 0.28], d: [-0.30, 0.34, 0.89], e: [-0.25, 0.85, -0.40],
  ty: -0.26, tx: 0.06, drop: 0.04, lh: [0.32, 0.14, 0.28], spin: 0,
};
// Arc keyframes: from (coiled wind-up) -> mid (peak sweeping extension in front) -> to (weighty follow-through).
// Using a 3-point quadratic Bezier path during the strike window (a..b) makes the blade carve a wide, natural
// Breath-of-the-Wild circular arc OUTSIDE the body instead of cutting straight through the chest!
const BOTW_SWINGS = {
  slashR: {
    from: { h: [-0.56, 0.34, -0.06], d: [-0.72, 0.48, -0.48], e: [0.55, -0.25, 0.78], ty: -0.72, tx: -0.04, drop: 0.05, lh: [0.34, 0.20, 0.38] },
    mid:  { h: [-0.04, 0.14, 0.62],  d: [0.18, 0.04, 0.98],   e: [0.95, -0.15, -0.18], ty: 0.12,  tx: 0.16,  drop: 0.11, lh: [0.42, 0.10, 0.02] },
    to:   { h: [0.44, 0.02, 0.24],   d: [0.86, -0.18, 0.46],  e: [0.45, -0.20, -0.85], ty: 0.78,  tx: 0.14,  drop: 0.08, lh: [0.38, 0.02, -0.22] },
  },
  slashL: {
    from: { h: [0.42, 0.08, 0.24],   d: [0.82, -0.12, 0.54],  e: [-0.52, 0.22, 0.82], ty: 0.72,  tx: 0.06,  drop: 0.06, lh: [0.36, 0.06, -0.18] },
    mid:  { h: [0.02, 0.18, 0.62],   d: [-0.14, 0.16, 0.97],  e: [-0.95, 0.22, -0.14], ty: -0.08, tx: 0.15,  drop: 0.11, lh: [0.40, 0.14, 0.14] },
    to:   { h: [-0.56, 0.28, 0.04],  d: [-0.88, 0.30, 0.36],  e: [-0.36, 0.25, -0.88], ty: -0.78, tx: 0.08,  drop: 0.07, lh: [0.32, 0.18, 0.36] },
  },
  overhead: {
    from: { h: [-0.10, 0.76, 0.04],  d: [-0.08, 0.72, -0.68], e: [0.0, 0.65, 0.75],    ty: -0.18, tx: -0.16, drop: 0.02, lh: [0.22, 0.44, 0.26] },
    mid:  { h: [-0.08, 0.42, 0.56],  d: [-0.04, 0.35, 0.93],  e: [0.0, -0.92, 0.36],   ty: 0.04,  tx: 0.14,  drop: 0.09, lh: [0.36, 0.16, 0.10] },
    to:   { h: [-0.06, -0.12, 0.48], d: [-0.04, -0.58, 0.80], e: [0.0, -0.80, -0.58],  ty: 0.16,  tx: 0.30,  drop: 0.14, lh: [0.40, 0.02, -0.14] },
  },
  crossCut: {
    from: { h: [-0.48, 0.58, 0.02],  d: [-0.62, 0.74, -0.26], e: [0.65, -0.58, 0.48],  ty: -0.68, tx: -0.10, drop: 0.04, lh: [0.34, 0.22, 0.34] },
    mid:  { h: [-0.02, 0.24, 0.62],  d: [0.16, 0.06, 0.98],   e: [0.72, -0.68, -0.08], ty: 0.10,  tx: 0.16,  drop: 0.11, lh: [0.42, 0.10, 0.02] },
    to:   { h: [0.44, -0.12, 0.30],  d: [0.78, -0.44, 0.44],  e: [0.55, -0.55, -0.62], ty: 0.82,  tx: 0.24,  drop: 0.12, lh: [0.38, 0.00, -0.22] },
  },
  rising: {
    from: { h: [-0.44, -0.14, 0.22], d: [-0.58, -0.68, 0.44], e: [0.60, 0.72, 0.34],   ty: -0.58, tx: 0.24,  drop: 0.14, lh: [0.36, 0.04, 0.24] },
    mid:  { h: [-0.02, 0.22, 0.60],  d: [0.12, 0.38, 0.92],   e: [0.55, 0.80, -0.20],  ty: 0.12,  tx: 0.06,  drop: 0.08, lh: [0.42, 0.14, 0.04] },
    to:   { h: [0.34, 0.64, 0.32],   d: [0.52, 0.78, 0.34],   e: [0.42, 0.52, -0.74],  ty: 0.62,  tx: -0.12, drop: 0.01, lh: [0.38, 0.10, -0.18] },
  },
  thrust: {
    from: { h: [-0.36, 0.04, -0.10], d: [-0.10, 0.06, 0.99],  e: [-0.95, 0.25, -0.10], ty: -0.62, tx: 0.06,  drop: 0.08, lh: [0.34, 0.16, 0.36] },
    mid:  { h: [-0.18, 0.12, 0.54],  d: [-0.04, 0.05, 1.00],  e: [-0.96, 0.22, -0.05], ty: 0.18,  tx: 0.20,  drop: 0.12, lh: [0.42, 0.08, -0.10] },
    to:   { h: [-0.14, 0.12, 0.66],  d: [-0.02, 0.04, 1.00],  e: [-0.96, 0.22, -0.04], ty: 0.34,  tx: 0.22,  drop: 0.13, lh: [0.42, 0.04, -0.22] },
  },
  spin: {
    from: { h: [-0.46, 0.08, -0.12], d: [-0.82, 0.05, -0.56], e: [0.55, 0.0, -0.82],   ty: -0.65, tx: 0.14,  drop: 0.14, lh: [0.34, 0.12, 0.34], spin: 0 },
    mid:  { h: [-0.56, 0.10, 0.22],  d: [-0.96, 0.02, 0.26],  e: [-0.26, 0.0, -0.96],  ty: 0.25,  tx: 0.18,  drop: 0.16, lh: [0.44, 0.10, -0.12], spin: Math.PI },
    to:   { h: [0.38, 0.08, 0.30],   d: [0.85, 0.02, 0.52],   e: [0.52, 0.0, -0.85],   ty: 0.65,  tx: 0.14,  drop: 0.10, lh: [0.36, 0.08, -0.20], spin: Math.PI * 2 },
  },
  iai: {
    from: { h: [0.22, -0.04, 0.24],  d: [0.76, -0.18, -0.62], e: [-0.62, 0.10, 0.76],  ty: 0.72,  tx: 0.24,  drop: 0.18, lh: [0.28, -0.02, 0.28] },
    mid:  { h: [-0.08, 0.12, 0.62],  d: [-0.18, 0.06, 0.98],  e: [-0.98, 0.10, -0.18], ty: -0.12, tx: 0.22,  drop: 0.14, lh: [0.40, 0.10, 0.06] },
    to:   { h: [-0.58, 0.18, -0.04], d: [-0.92, 0.14, -0.34], e: [0.34, 0.12, -0.92],  ty: -0.84, tx: 0.14,  drop: 0.10, lh: [0.36, 0.14, 0.30] },
  },
  parry: {
    from: { h: [-0.18, 0.28, 0.42],  d: [0.46, 0.76, 0.44],   e: [-0.44, -0.24, 0.86], ty: -0.24, tx: 0.08,  drop: 0.08, lh: [0.26, 0.22, 0.34] },
    mid:  { h: [-0.18, 0.28, 0.42],  d: [0.46, 0.76, 0.44],   e: [-0.44, -0.24, 0.86], ty: -0.24, tx: 0.08,  drop: 0.08, lh: [0.26, 0.22, 0.34] },
    to:   { h: [-0.18, 0.28, 0.42],  d: [0.46, 0.76, 0.44],   e: [-0.44, -0.24, 0.86], ty: -0.24, tx: 0.08,  drop: 0.08, lh: [0.26, 0.22, 0.34] },
  },
  plunge: {
    from: { h: [-0.08, 0.82, 0.14],  d: [-0.04, 0.26, 0.96],  e: [0.0, -0.96, 0.26],   ty: -0.10, tx: -0.10, drop: 0.02, lh: [0.24, 0.46, 0.22] },
    mid:  { h: [-0.06, 0.24, 0.56],  d: [0.0, -0.74, 0.67],   e: [0.0, -0.67, -0.74],  ty: 0.06,  tx: 0.28,  drop: 0.16, lh: [0.36, 0.14, 0.06] },
    to:   { h: [-0.04, -0.22, 0.46], d: [0.0, -0.92, 0.39],   e: [0.0, -0.39, -0.92],  ty: 0.14,  tx: 0.38,  drop: 0.24, lh: [0.40, -0.04, -0.12] },
  },
  runSlash: {
    from: { h: [-0.54, 0.06, -0.14], d: [-0.64, -0.20, -0.74], e: [0.58, 0.42, -0.69], ty: -0.74, tx: 0.22,  drop: 0.12, lh: [0.34, 0.14, 0.36] },
    mid:  { h: [-0.02, 0.18, 0.64],  d: [0.16, 0.18, 0.97],    e: [0.84, 0.48, -0.22], ty: 0.12,  tx: 0.24,  drop: 0.14, lh: [0.42, 0.12, 0.00] },
    to:   { h: [0.46, 0.44, 0.22],   d: [0.78, 0.46, 0.42],    e: [0.46, 0.36, -0.81], ty: 0.82,  tx: 0.14,  drop: 0.08, lh: [0.38, 0.08, -0.20] },
  },
};
const BOTW_MOVE_MAP = {
  slashR: 'slashR', slashL: 'slashL', sweepR: 'slashR', sweepL: 'slashL',
  overhead: 'overhead', slam: 'overhead', plunge: 'plunge', flipStrike: 'overhead',
  crossCut: 'crossCut', rising: 'rising', thrust: 'thrust', counter: 'thrust',
  spin: 'spin', iai: 'iai', dash: 'iai', runSlash: 'runSlash', flurry: 'slashR',
  tantoStab: 'thrust', tantoFlick: 'slashL', tantoRush: 'iai',
};
const _botw = { h: new THREE.Vector3(), d: new THREE.Vector3(), e: new THREE.Vector3(), lh: new THREE.Vector3(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), qh: new THREE.Quaternion() };
const lerp3 = (out, a, b, k) => out.set(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
const quad3 = (out, a, m, b, k) => {
  const u = 1 - k, u2 = u * u, km = 2 * u * k, k2 = k * k;
  return out.set(a[0] * u2 + m[0] * km + b[0] * k2, a[1] * u2 + m[1] * km + b[1] * k2, a[2] * u2 + m[2] * km + b[2] * k2);
};
/**
 * Breath-of-the-Wild-style procedural IK sword stance, parry/guard, coil, and sweeping swing animations.
 * Keeps the blade pointed cleanly away from the body along natural cutting arcs with a relaxed, non-chicken-wing elbow.
 * When `upperOnly` is true (e.g. defensive guard-walk), poses torso & arms while preserving mocap lower-body strides!
 */
function botwSwordPose(R, t, kind, act, charge, hands2, upperOnly = false) {
  const B = R.bones, hips = B.hips; if (!hips || !B.hand_R || !B.upper_arm_R) return false;
  const c = _botw;
  let ty = BOTW_GUARD.ty, tx = BOTW_GUARD.tx, drop = BOTW_GUARD.drop, spin = 0;
  const breath = Math.sin(t * 2.4);

  if (kind === 'stance') {
    c.h.fromArray(BOTW_GUARD.h); c.h.y += breath * 0.015;
    c.d.fromArray(BOTW_GUARD.d); c.d.y += breath * 0.02;
    c.e.fromArray(BOTW_GUARD.e);
    c.lh.fromArray(BOTW_GUARD.lh); c.lh.y += breath * 0.012;
  } else if (kind === 'parry') {
    const P = BOTW_SWINGS.parry.mid;
    c.h.fromArray(P.h); c.h.y += breath * 0.01; c.d.fromArray(P.d); c.e.fromArray(P.e); c.lh.fromArray(P.lh);
    ty = P.ty; tx = P.tx; drop = P.drop;
  } else if (kind === 'coil') {
    const F = BOTW_SWINGS.iai.from, ch = Math.min(1, charge ?? 0);
    const tremor = ch > 0.78 ? Math.sin(t * 55) * 0.012 : 0;
    lerp3(c.h, BOTW_GUARD.h, F.h, 0.4 + 0.6 * ch); c.h.x += tremor;
    lerp3(c.d, BOTW_GUARD.d, F.d, 0.4 + 0.6 * ch);
    lerp3(c.e, BOTW_GUARD.e, F.e, 0.4 + 0.6 * ch);
    lerp3(c.lh, BOTW_GUARD.lh, F.lh, 0.4 + 0.6 * ch);
    ty = BOTW_GUARD.ty + (F.ty - BOTW_GUARD.ty) * (0.4 + 0.6 * ch);
    tx = BOTW_GUARD.tx + (F.tx - BOTW_GUARD.tx) * (0.4 + 0.6 * ch);
    drop = BOTW_GUARD.drop + (F.drop - BOTW_GUARD.drop) * (0.4 + 0.6 * ch);
  } else if (kind === 'swing' && act) {
    let mvKey = BOTW_MOVE_MAP[act.move];
    let raw = act.k ?? 0;
    if (act.move === 'flurry') {
      const f = raw * 6;
      mvKey = Math.floor(f) % 2 ? 'slashL' : 'slashR';
      raw = f % 1;
    }
    const mv = BOTW_SWINGS[mvKey];
    if (!mv) return false;
    const a = act.M?.a ?? 0.28, b = act.M?.b ?? 0.60;
    if (raw < a) {
      // Snappy coiled anticipation
      const u = 1 - Math.pow(1 - raw / Math.max(0.01, a), 2.2);
      lerp3(c.h, BOTW_GUARD.h, mv.from.h, u);
      lerp3(c.d, BOTW_GUARD.d, mv.from.d, u);
      lerp3(c.e, BOTW_GUARD.e, mv.from.e, u);
      lerp3(c.lh, BOTW_GUARD.lh, mv.from.lh, u);
      ty = BOTW_GUARD.ty + (mv.from.ty - BOTW_GUARD.ty) * u;
      tx = BOTW_GUARD.tx + (mv.from.tx - BOTW_GUARD.tx) * u;
      drop = BOTW_GUARD.drop + (mv.from.drop - BOTW_GUARD.drop) * u;
    } else if (raw < b) {
      // Explosive BotW sweeping arc through `mid` (outside the body!)
      const u = Math.pow((raw - a) / Math.max(0.01, b - a), 0.72);
      const sm = u * u * (3 - 2 * u);
      quad3(c.h, mv.from.h, mv.mid.h, mv.to.h, sm);
      quad3(c.d, mv.from.d, mv.mid.d, mv.to.d, sm);
      quad3(c.e, mv.from.e, mv.mid.e, mv.to.e, sm);
      quad3(c.lh, mv.from.lh, mv.mid.lh, mv.to.lh, sm);
      const mty = mv.mid.ty, mtx = mv.mid.tx, md = mv.mid.drop;
      const v = 1 - sm;
      ty = mv.from.ty * v * v + mty * 2 * v * sm + mv.to.ty * sm * sm;
      tx = mv.from.tx * v * v + mtx * 2 * v * sm + mv.to.tx * sm * sm;
      drop = mv.from.drop * v * v + md * 2 * v * sm + mv.to.drop * sm * sm;
      if (mv.to.spin) spin = mv.to.spin * sm;
    } else {
      // Weighty follow-through easing cleanly back to ready stance
      const u = 1 - Math.pow(1 - (raw - b) / Math.max(0.01, 1 - b), 1.8);
      lerp3(c.h, mv.to.h, BOTW_GUARD.h, u);
      lerp3(c.d, mv.to.d, BOTW_GUARD.d, u);
      lerp3(c.e, mv.to.e, BOTW_GUARD.e, u);
      lerp3(c.lh, mv.to.lh, BOTW_GUARD.lh, u);
      ty = mv.to.ty + (BOTW_GUARD.ty - mv.to.ty) * u;
      tx = mv.to.tx + (BOTW_GUARD.tx - mv.to.tx) * u;
      drop = mv.to.drop + (BOTW_GUARD.drop - mv.to.drop) * u;
    }
  } else return false;

  // 1. Athletic body stance: hip drop, torso twist & lean, head stays locked on target
  if (!upperOnly) {
    hips.position.y -= drop;
    if (spin) turnInRig(hips, _ikY, spin);
  }
  const tMul = upperOnly ? 0.65 : 1;
  if (B.spine) { turnInRig(B.spine, _ikY, ty * 0.45 * tMul); turnInRig(B.spine, _ikX, tx * 0.45 * tMul); }
  if (B.chest) { turnInRig(B.chest, _ikY, ty * 0.55 * tMul); turnInRig(B.chest, _ikX, tx * 0.55 * tMul); }
  if (B.neck)  { turnInRig(B.neck, _ikY, -ty * 0.55 * tMul); turnInRig(B.neck, _ikX, -tx * 0.45 * tMul); }
  if (B.head)  { turnInRig(B.head, _ikY, -ty * 0.40 * tMul); turnInRig(B.head, _ikX, -tx * 0.35 * tMul); }
  // Slight athletic knee bend in full-body stance/swing (skipped during guard-walk so legs stride cleanly!)
  if (!upperOnly && B.thigh_L && B.shin_L && B.thigh_R && B.shin_R) {
    const knee = Math.min(0.32, drop * 2.0);
    turnInRig(B.thigh_L, _ikX, -knee); turnInRig(B.shin_L, _ikX, knee * 1.6);
    turnInRig(B.thigh_R, _ikX, -knee * 0.8); turnInRig(B.shin_R, _ikX, knee * 1.4);
  }

  // 2. Right sword hand 2-bone IK + clean blade orientation (NO chicken-wing elbow!)
  c.d.normalize();
  c.e.addScaledVector(c.d, -c.e.dot(c.d));
  if (c.e.lengthSq() < 1e-6) c.e.set(0, 1, 0).addScaledVector(c.d, -c.d.y);
  c.e.normalize();
  _ikU.copy(c.e).negate(); _ikV.copy(c.d).negate(); _ikN.crossVectors(_ikU, _ikV);
  c.q.setFromRotationMatrix(c.m.makeBasis(_ikU, _ikV, _ikN));
  c.qh.copy(c.q).multiply(GRIP_QI);
  c.h.add(hips.position).sub(_ikT.copy(PALM_R).applyQuaternion(c.qh));
  // Clamp target within natural arm reach so shoulder never pops
  rigXf(B.upper_arm_R, _ikRoot, _ikQa);
  const maxR = (B.forearm_R.position.length() + B.hand_R.position.length()) * 0.96;
  if (_ikRoot.distanceTo(c.h) > maxR) c.h.sub(_ikRoot).setLength(maxR).add(_ikRoot);
  // Natural downward-back elbow pole (prevents any chicken-wing sticking out to the side!)
  const poleR = _ikPole.set(-0.52, -0.68, -0.52).normalize();
  reach(R, 'upper_arm_R', 'forearm_R', 'hand_R', c.h, poleR, 1);
  rigXf(B.forearm_R, _ikU, _ikQb);
  _ikQa.copy(_ikQb).invert().multiply(c.qh);
  const twist = Math.atan2(_ikQa.y, _ikQa.w) * 2 * 0.55;
  B.forearm_R.quaternion.multiply(_ikQc.setFromAxisAngle(_ikY, twist));
  _ikQb.multiply(_ikQc);
  B.hand_R.quaternion.copy(_ikQb).invert().multiply(c.qh);

  // 3. Left off-hand martial balance (skipped for 2H weapons where gripPose places left hand on the hilt)
  if (!hands2 && B.upper_arm_L && B.forearm_L && B.hand_L) {
    c.lh.add(hips.position);
    reach(R, 'upper_arm_L', 'forearm_L', 'hand_L', c.lh, _ikPole.set(0.62, -0.62, -0.48).normalize(), 1);
  }
  return true;
}
// Per stance: the fist this much farther out, and the share of the arm's swing it keeps (two hands on a long grip swing
// little, and the butt past the left hand keeps off his chest)
const LOW_STANCES = { sword1: [0, 1], sword2: [-0.05, 0.3], axe: [0, 1], dagger: [0, 1], heavy: [-0.08, 0.3] }, TIP_FLOOR = 0.22; // (m off the ground the tip keeps, a nodachi's too)
const _lc = { g: new THREE.Vector3(), d: new THREE.Vector3(), e: new THREE.Vector3(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), qh: new THREE.Quaternion() };
/** The low carry at blend weights run, sprint and stride phase ph, by weight w, the fist `out` m farther out and swinging by swingK (see LOW_CARRY). */
function lowCarry(R, U, run, sprint, ph, w, out = 0, swingK = 1) {
  const B = R.bones, hips = B.hips, Wk = LOW_CARRY.walk, Rn = LOW_CARRY.run, Sp = LOW_CARRY.sprint, c = _lc;
  if (!hips || !B.hand_R || w <= 0) return;
  const mix = k => (Wk[k] + (Rn[k] - Wk[k]) * run) * (1 - sprint) + Sp[k] * sprint;
  const sw = Math.cos(ph * Math.PI * 2); // (right heel down at 0: the right arm back then, forward half a stride on)
  c.g.set(hips.position.x + mix('x') + out, hips.position.y - mix('drop'), hips.position.z + mix('z') - mix('swing') * swingK * sw);
  for (let i = 0; i < 3; i++) c.d.setComponent(i, (Wk.dir[i] + (Rn.dir[i] - Wk.dir[i]) * run) * (1 - sprint) + Sp.dir[i] * sprint);
  c.d.normalize(); c.d.applyAxisAngle(_ikX, -0.25 * swingK * sw); // (the blade swings back and forth with the arm)
  const tipY = U.parts.weapon?.userData.tip?.y, len = tipY ? Math.abs(tipY) : 1; // (from the grip to the tip)
  const minDy = (TIP_FLOOR - c.g.y) / len;
  if (c.d.y < minDy) { const h = Math.sqrt(Math.max(0, 1 - minDy * minDy)) / (Math.hypot(c.d.x, c.d.z) || 1); c.d.set(c.d.x * h, minDy, c.d.z * h); }
  // the weapon's frame (+Y its butt end, -X its edge), its edge turned out and a little down, and the hand round its grip
  c.e.set(-1, -0.3, 0).addScaledVector(c.d, -c.d.dot(_ikT.set(-1, -0.3, 0))).normalize();
  _ikU.copy(c.e).negate(); _ikV.copy(c.d).negate(); _ikN.crossVectors(_ikU, _ikV);
  c.q.setFromRotationMatrix(c.m.makeBasis(_ikU, _ikV, _ikN)); c.qh.copy(c.q).multiply(GRIP_QI);
  c.g.sub(_ikT.copy(PALM_R).applyQuaternion(c.qh)); // (the wrist, for the fist's middle to be there)
  rigXf(B.upper_arm_R, _ikRoot, _ikQa); const L = (B.forearm_R.position.length() + B.hand_R.position.length()) * 0.97;
  const dx = c.g.x - _ikRoot.x, dz = c.g.z - _ikRoot.z, h2 = L * L - dx * dx - dz * dz;
  if (h2 > 0 && _ikRoot.distanceTo(c.g) > L) c.g.y = _ikRoot.y - Math.sqrt(h2); // (below his reach: as low as the arm goes there, still as far out)
  reach(R, 'upper_arm_R', 'forearm_R', 'hand_R', c.g, _ikPole.set(-0.35, -0.1, -1).normalize(), w);
  rigXf(B.forearm_R, _ikU, _ikQb); _ikQa.copy(_ikQb).invert().multiply(c.qh); // the hand under the forearm; part of its twist taken by the forearm
  const twist = Math.atan2(_ikQa.y, _ikQa.w) * 2 * 0.5;
  B.forearm_R.quaternion.multiply(_ikQc.setFromAxisAngle(_ikY, twist * w)); _ikQb.multiply(_ikQc.setFromAxisAngle(_ikY, twist * w));
  _ikQa.copy(_ikQb).invert().multiply(c.qh);
  if (w >= 1) B.hand_R.quaternion.copy(_ikQa); else B.hand_R.quaternion.slerp(_ikQa, w);
}
/**
 * The drawn-weapon layer, right after the mixer: a swing or the charge's coil (the whole body), the stance standing still (the
 * whole body), or the arms' pose for the weapon at a walk and a run over the motion capture's legs. A change of what is playing
 * cross-fades from the pose of the frame before, whatever that was, so chained swings flow and nothing pops. Sets R.layOn.
 */
function layers(model, R, t, dt, act, speed, airborne) {
  const SW = R.sw, U = model.userData, gear = U.gear, st = gear.weapon ? classOf(gear.weapon) : null, B = R.bones;
  const stance = st && gear.drawn ? stanceName(st) : null, busy = U.deadT != null || act?.kind === 'roll' || U.climbing || U.swim || U.fish || R.climbW > 0 || U.bow != null || (U.bowAimW ?? 0) > 0.05;
  let C = null, k = 0, mode = 0, key = ''; // mode 1: whole body; 2: upper body / arms over mixer legs; 3: moving carry
  if (act?.kind === 'swing' && U.deadT == null) {
    C = swingClip(SW, act.move, act.hands);
    if (C) {
      // Physical blade momentum curve: coiled windup -> explosive whip strike -> weighty decelerating follow-through
      const a = act.M?.a ?? 0.28, b = act.M?.b ?? 0.62, raw = act.k;
      if (raw < a) k = a * (1 - Math.pow(1 - raw / Math.max(0.01, a), 1.8));
      else if (raw < b) k = a + (b - a) * Math.pow((raw - a) / Math.max(0.01, b - a), 0.72);
      else k = b + (1 - b) * (1 - Math.pow(1 - (raw - b) / Math.max(0.01, 1 - b), 1.5));
      mode = 1; key = C.name + ':' + (act.move ?? '');
    }
  }
  else if (U.charge != null && st && U.deadT == null) { C = swingClip(SW, st.dash ?? 'dash', st.hands); if (C) { k = 0.12 + 0.13 * U.charge + (U.charge > 0.8 ? 0.006 * Math.sin(t * 60) : 0); mode = 1; key = C.name + ':coil'; } }
  else if ((act?.kind === 'parry' || U.blocking) && stance && !U.riding && !busy) {
    C = SW['Parry_' + stance] ?? SW['Stance_' + stance]; k = 0.5;
    // Allow slow defensive guard-walk (upper-body guard IK over moving legs) just like BotW!
    mode = speed > 0.35 && !airborne ? 2 : 1;
    key = mode === 2 ? 'parryMove' : 'parry';
  }
  else if (stance && !busy && !U.talking) {
    if (U.riding || R.ride?.out) { C = SW['Stance_' + stance]; k = (t / 2.4) % 1; mode = 2; key = 'saddle'; }
    else if (speed < 0.3 && !airborne) { C = SW['Stance_' + stance]; k = (t / 2.4) % 1; mode = 1; key = 'stance'; }
    else { mode = 3; key = 'move'; }
  }
  const was = R.layKey ?? '', live = R.layOn && R.layOut;
  if (key !== was) { // from whatever the last frame showed
    const S = R.laySnap ??= { q: LAY_BONES.map(() => new THREE.Quaternion()), hips: new THREE.Vector3() }, O = R.layOut;
    for (let i = 0; i < LAY_BONES.length; i++) { const b = B[LAY_BONES[i]]; if (b) S.q[i].copy(live ? O.q[i] : b.quaternion); }
    S.hips.copy(live ? O.hips : B.hips.position);
    R.layDur = R.layBlend = act?.kind === 'swing' || act?.kind === 'parry' || U.blocking ? (was === 'move' ? BLEND_FROM_CARRY : BLEND_TO_SWING) : BLEND_STANCE; R.layKey = key;
  }
  const blending = (R.layBlend ?? 0) > 0;
  if (!mode && !blending && !R.draw) { R.layOn = false; return; }
  const base = R.layBase ??= { q: LAY_BONES.map(() => new THREE.Quaternion()), hips: new THREE.Vector3() };
  for (let i = 0; i < LAY_BONES.length; i++) { const b = B[LAY_BONES[i]]; if (b) base.q[i].copy(b.quaternion); }
  base.hips.copy(B.hips.position); R.layOn = true;
  const hurt = act?.kind === 'hurt' ? 1 - 0.75 * Math.sin(Math.min(1, act.k) * Math.PI) : 1; // (a hit shows through the stance)
  R.botwOn = false;
  const isSwordFam = st && (st.family === 'sword' || st.family === 'dagger');
  if (mode === 1) {
    // Use our clean BotW-inspired procedural IK for sword/dagger stances, parries, coils, and swings!
    const botwKind = act?.kind === 'swing' ? 'swing' : U.charge != null ? 'coil' : (act?.kind === 'parry' || U.blocking) ? 'parry' : key === 'stance' ? 'stance' : null;
    if (isSwordFam && botwKind && botwSwordPose(R, t, botwKind, act, U.charge, st.hands === 2, false)) {
      R.botwOn = true;
    } else if (C) {
      playTracks(R, C, C.tr, k, hurt); playHips(R, C, k, hurt);
    }
  }
  else if (mode === 2) {
    if (isSwordFam && (act?.kind === 'parry' || U.blocking) && botwSwordPose(R, t, 'parry', act, null, st.hands === 2, true)) {
      R.botwOn = true;
    } else if (C) {
      playTracks(R, C, st.hands === 2 ? C.arms : C.armR, k);
    }
  }
  else if (mode === 3) { // the arms at this speed, in step with the legs (R.phase: animateRig's stride)
    const G = R.loco, SS = THREE.MathUtils.smoothstep, run = airborne ? 1 : SS(speed, G.walk * 1.3, G.run * 0.85), sprint = airborne ? 0 : SS(speed, G.run * 1.15, G.sprint * 1.05), ph = R.phase ?? 0;
    const pick = T => (st.hands === 2 ? T.arms : T.armR), Wk = SW['Walk_' + stance], Rn = SW['Run_' + stance], Sp = SW['Sprint_' + stance];
    if (Wk) { playTracks(R, Wk, pick(Wk), ph); if (run > 0) playTracks(R, Rn, pick(Rn), ph, run); if (sprint > 0) playTracks(R, Sp, pick(Sp), ph, sprint); }
    if (TRUNK_TURN[stance]) { // a polearm is carried left shoulder forward (or the left hand could not reach the shaft); the eyes stay ahead
      const a = TRUNK_TURN[stance] * Math.PI / 180;
      turnInRig(B.spine, _ikY, -a / 2); turnInRig(B.chest, _ikY, -a / 2); turnInRig(B.neck, _ikY, a * 0.8);
    }
    const LS = LOW_STANCES[stance]; if (LS) lowCarry(R, U, run, sprint, ph, 1, LS[0], LS[1]); // a blade at his side, clear of him
  }
  // the cross-fade
  if (blending) {
    R.layBlend = Math.max(0, R.layBlend - dt);
    const u = 1 - R.layBlend / R.layDur, e = u * u * (3 - 2 * u), S = R.laySnap, m = 1 - e;
    for (let i = 0; i < LAY_BONES.length; i++) {
      const b = B[LAY_BONES[i]]; if (!b) continue;
      const q = b.quaternion, s = S.q[i], d = q.dot(s) < 0 ? -m : m;
      q.set(q.x * e + s.x * d, q.y * e + s.y * d, q.z * e + s.z * d, q.w * e + s.w * d).normalize();
    }
    B.hips.position.lerpVectors(S.hips, B.hips.position, e);
  }
  if (R.draw) { drawMotion(model, R, dt, act); R.botwOn = true; } // (over the fade: it has its own clean IK)
  const O = R.layOut ??= { q: LAY_BONES.map(() => new THREE.Quaternion()), hips: new THREE.Vector3() };
  for (let i = 0; i < LAY_BONES.length; i++) { const b = B[LAY_BONES[i]]; if (b) O.q[i].copy(b.quaternion); }
  O.hips.copy(B.hips.position);
}
/**
 * The wayfarer's scan carries a katana through its sash, fused into the one mesh: its hilt stuck out over whatever was
 * really in his hand. The hilt's vertices are folded flat onto the sash where it comes out (a box in the model's bind pose,
 * the same one build_wayfarer.py pins as "katana"; the rest of the scabbard lies under the poncho), so he wears what is
 * equipped (CARRY below).
 */
function foldBakedHilt(scene) {
  const rx = 0.03, ry = 1.13, rz = 0.26, ax = 0.3, ay = 0.6, az = 0.74; // where it leaves the sash, and which way it points
  scene.traverse(o => {
    if (!o.isMesh || o.geometry.userData.hiltFolded) return;
    const P = o.geometry.attributes.position; o.geometry.userData.hiltFolded = true;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      if (!(x > -0.12 && x < 0.24 && z > 0.26 && y > 1.1 && y < 1.45)) continue;
      const d = (x - rx) * ax + (y - ry) * ay + (z - rz) * az;
      P.setXYZ(i, x - ax * d, y - ay * d, z - az * d);
    }
    P.needsUpdate = true;
  });
}
// the meshes each look shows (a model without one of them shows the rest: the toon figures have a kasa but no mask). The
// wayfarer's kasa and cloth mask are meshes of their own (tools/blender/build_wayfarer.py), his face bare under neither
const HEAD_MESH = { kasa: ['Hat_kasa'], kasa_mask: ['Hat_kasa', 'Mask'], jingasa: ['Hat_jingasa'], kabuto: ['Hat_kabuto'], hachimaki: ['Hachimaki'], hood: ['Hood'], topknot: ['Topknot'] };
const BODY_MESH = { do: ['Armor_do'], oyoroi: ['Armor_oyoroi'] };
const GEAR_MESHES = [...new Set([...Object.values(HEAD_MESH), ...Object.values(BODY_MESH)].flat())];
/** The meshes of a figure that are this piece of gear (none: it is part of the figure's own clothes). The wayfarer's other
 *  clothes are pieces of their own (player/Outfits.ts), the rest gear meshes in his or the toon figure's model. */
const gearMeshes = (model, it) => {
  const own = pieceMeshes(model, it.type, it.look); if (own.length) return own;
  return ((it.type === 'head' ? HEAD_MESH : it.type === 'body' ? BODY_MESH : {})[it.look] ?? []).flatMap(n => model.userData.rig?.objects[n] ?? []);
};
/** Does this armour change how this figure looks? His poncho is part of his scan: on him the travelling robe does not. */
export const gearShows = (model, it) => gearMeshes(model, it).length > 0;
/**
 * For an item's picture: hide all of a figure but the piece of gear the item is. False (and nothing hidden) if it has no
 * piece of its own: the plain robe is the figure's own clothes.
 */
export function gearOnly(model, it) {
  const own = gearMeshes(model, it);
  if (!own.length) return false;
  model.traverse(o => { if (o.isMesh) o.visible = false; });
  for (const o of own) o.traverse(c => { c.visible = true; });
  return true;
}
// ground speed (m/s) each character's Walk / Run / Sprint loop is animated for: how fast a planted foot sweeps back,
// printed as "MOCAP <clip> ... ground speed" by tools/blender/mocap.py (the Ronin's legs are longer than the others') and as
// "LOCO <id>" by tools/blender/rig_triverse_npc.py for the NPCs
const LOCO = { samurai: { walk: 1.25, run: 4.55, sprint: 7.32 }, ronin: { walk: 1.3, run: 4.73, sprint: 7.65 }, wayfarer: { walk: 1.3, run: 4.73, sprint: 7.65 }, default: { walk: 1.22, run: 4.38, sprint: 7.05 },
  hayame: { walk: 1.07, run: 3.85, sprint: 6.2 }, farmer: { walk: 1.15, run: 4.29, sprint: 6.75 }, merchant: { walk: 1.12, run: 4.11, sprint: 6.61 },
  monk: { walk: 1.16, run: 4.2, sprint: 6.72 }, fisher: { walk: 1.14, run: 4.22, sprint: 6.71 }, hero: { walk: 1.15, run: 4.16, sprint: 6.7 } };
const LOOPS = ['Walk', 'Run', 'Sprint'];
const JUMP_V = 7.5, LAND_T = 0.4; // take-off speed (m/s, Player.update); length of the landing clip (s)
const SWING_CLIP = { slashR: 'SlashR', slashL: 'SlashL', overhead: 'Overhead', thrust: 'Thrust', sweepR: 'SlashR', sweepL: 'SlashL', spin: 'Spin', iai: 'SlashL', slam: 'Overhead', dash: 'Dash',
  rising: 'Overhead', crossCut: 'SlashL', runSlash: 'Dash', counter: 'Thrust', plunge: 'Overhead', flurry: 'SlashR',
  yariThrust: 'Thrust', yariThrust2: 'Thrust', yariSweep: 'SlashR', yariLunge: 'Thrust', dashThrust: 'Thrust', naginataR: 'SlashR', naginataL: 'SlashL', naginataRise: 'Overhead', naginataSpin: 'Spin',
  axeR: 'SlashR', axeL: 'SlashL', axeDown: 'Overhead', clubR: 'SlashR', clubL: 'SlashL', clubDown: 'Overhead', clubSlam: 'Overhead',
  tantoStab: 'Thrust', tantoFlick: 'SlashL', tantoRush: 'Dash', bowBash: 'SlashR', bowShot: 'Guard', flipStrike: 'Overhead', flipThrust: 'Thrust' };
const REVERSED = new Set(['rising', 'naginataRise']); // (the overhead clip played backwards is an upward cut)
// When each clip's blade passes the target (a share of the clip): a move's hit window is laid over it, so a heavy axe spends
// its time winding up and the blow lands as its hits count
const CLIP_STRIKE = { SlashR: [0.28, 0.55], SlashL: [0.28, 0.55], Overhead: [0.36, 0.6], Thrust: [0.3, 0.5], Spin: [0.25, 0.7], Dash: [0.3, 0.62] };
function retime(move, clip, k) {
  const M = MOVES[move], W = CLIP_STRIKE[clip]; if (!M || !W || !(M.b > M.a)) return k;
  if (k < M.a) return k / M.a * W[0];
  if (k < M.b) return W[0] + (k - M.a) / (M.b - M.a) * (W[1] - W[0]);
  return W[1] + (k - M.b) / (1 - M.b) * (1 - W[1]);
}

// Toon rigs: a glTF mesh split into one primitive per material (the body: skin, eyes, hair, cloak... fourteen of them)
// is drawn as one skinned mesh with its parts' colours per vertex: one draw call and one outline instead of fourteen
// each (a Choir camp's five ronin were 46 draw calls apiece). The merged shape is built once per source mesh and shared
// (MERGED); each character only has its own colours (rig.paint: where each material's colour lies, for setCloak).
const MERGED = new WeakMap();
function mergeToon(g, paint) {
  const parts = g.children.filter(o => o.isSkinnedMesh && o.name.startsWith(`${g.name}_`) && o.material.isMeshToonMaterial && !o.material.transparent); // (the primitives of one mesh: shown and hidden together)
  if (parts.length < 2) return null;
  let M = MERGED.get(parts[0].geometry);
  if (!M) {
    const keys = ['position', 'normal', 'uv', 'skinIndex', 'skinWeight'];
    if (parts.some(o => !o.geometry.index || keys.some(k => !o.geometry.attributes[k]) || Object.keys(o.geometry.morphAttributes).length)) return null;
    const geometry = mergeGeometries(parts.map(o => { const q = new THREE.BufferGeometry(); for (const k of keys) q.setAttribute(k, o.geometry.attributes[k]); q.setIndex(o.geometry.index); return q; }));
    if (!geometry) return null;
    M = { geometry, counts: parts.map(o => o.geometry.attributes.position.count) }; MERGED.set(parts[0].geometry, M);
  }
  const geo = new THREE.BufferGeometry(); geo.setIndex(M.geometry.index); // (the shape's buffers are shared by every copy)
  for (const [k, a] of Object.entries(M.geometry.attributes)) geo.setAttribute(k, a);
  const col = new Float32Array(M.geometry.attributes.position.count * 3), attr = new THREE.BufferAttribute(col, 3); let v0 = 0;
  parts.forEach((o, i) => {
    const c = o.material.color, n = M.counts[i]; for (let v = v0; v < v0 + n; v++) { col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b; }
    (paint[o.material.name] ??= []).push([v0, n, attr]); v0 += n;
  });
  geo.setAttribute('color', attr);
  const mat = parts[0].material.clone(); mat.vertexColors = true; mat.color.set(0xffffff); mat.name = `${g.name}:toon`; addRim(mat);
  const sk = new THREE.SkinnedMesh(geo, mat); sk.name = `${g.name}_merged`; sk.castShadow = true; sk.frustumCulled = false;
  sk.bind(parts[0].skeleton, parts[0].bindMatrix); g.add(sk);
  for (const o of parts) o.removeFromParent();
  return { sk, parts };
}

function makeRigged(RIG, cloak, gear, opts) {
  const root = new THREE.Group(), inner = SkeletonUtils.clone(RIG.scene), scanned = SCANNED.has(opts.model);
  inner.rotation.y = Math.PI / 2; // glTF faces +Z, our models face +X
  root.add(inner);
  const tint = opts.model && opts.model !== 'wanderer' ? {} : { Cloak: cloak, Skin: opts.skin, Hair: opts.hair, Hakama: opts.hakama }, mats = {}, objects = {}, skinned = []; // designed NPCs keep their colours
  inner.traverse(o => {
    if (GEAR_MESHES.includes(o.name) || o.name === 'Body') (objects[o.name] ??= []).push(o); // multi-material meshes split into several same-named nodes
    if (!o.isMesh) return;
    o.castShadow = true; o.frustumCulled = false;
    if (scanned) { mats[o.material.name] = o.material; return; }
    o.material = mats[o.material.name] ??= (() => { let m = toToon(o.material); if (m === o.material) m = m.clone(); const c = tint[m.name]; if (c) m.color.set(c); addRim(m); return m; })();
    if (o.isSkinnedMesh) skinned.push(o);
  });
  if (scanned) inner.traverse(o => { if (o.isSkinnedMesh) skinned.push(o); });
  const cloth = scanned ? makeCloth(inner) : null; // (its own copy of the body material: before the LOD takes it)
  if (cloth) mats[cloth.material.name] = cloth.material;
  if (scanned && RIG.lod) attachLOD(root, RIG.lod);
  if (cloth) clothShadow(root, cloth);
  const paint = {};
  if (!scanned) for (const g of new Set(skinned.map(o => o.parent))) { // (one mesh per glTF node: the body, each piece of gear)
    const m = g && mergeToon(g, paint); if (!m) continue;
    for (const o of m.parts) skinned.splice(skinned.indexOf(o), 1);
    skinned.push(m.sk);
  }
  const outlines = [];
  for (const o of skinned) { // Inverted-Hull Silhouette Outline (Section 1.1.3)
    const ol = createInvertedHullOutline(o, { color: '#141226', kWidth: scanned ? 0.65 : 1.0 });
    o.add(ol);
    outlines.push(ol);
  }
  root.userData.outlines = outlines; // (NPCs hide them beyond a few metres: each one is a second draw per body part)
  const bone = n => inner.getObjectByName(n);
  const hand = new THREE.Group(); hand.rotation.z = Math.PI; bone('weapon_R').add(hand); // sword blade (-Y) along the bone (+Y)
  const back = new THREE.Group(); back.rotation.z = Math.PI; bone('back').add(back);
  const mixer = new THREE.AnimationMixer(inner), actions = {};
  for (const [n, c] of Object.entries(RIG.clips)) { const a = mixer.clipAction(c); a.setEffectiveWeight(0); a.play(); actions[n] = a; }
  const bones = {}, rest = {}; // bind-pose bone rotations, for poses applied on top of the clips (ridePose)
  inner.traverse(o => { if (o.isBone) { bones[o.name] = o; rest[o.name] = o.quaternion.clone(); } });
  // (feet: the model's heel and toes, read once per loaded model; chain: from the model down to the hips' parent, the rig's frame)
  const chain = []; for (let o = bones.hips?.parent; o && o !== root; o = o.parent) chain.unshift(o);
  if (RIG.feet === undefined) try { RIG.feet = measureFeet(RIG.scene); } catch (e) { RIG.feet = null; console.error('feet of a character model could not be measured: no foot placement for it', e); }
  if (RIG.climb === undefined) try { RIG.climb = opts.model === PLAYER_MODEL ? measureClimb(RIG.scene) : null; } catch (e) { RIG.climb = null; console.error('the climber\'s body could not be measured: no climbing pose for it', e); } // (only the player climbs)
  root.userData.rig = { mixer, actions, objects, mats, paint, weights: {}, lastT: null, loco: LOCO[opts.model] || LOCO.default, bones, rest, feet: RIG.feet, climb: RIG.climb, chain, cloth };
  // a weapon in the right hand sits in the fist, on the hand bone (handR, on the old weapon bone, is still where brooms go)
  let gripR = hand;
  if (RIG.swings && bone('hand_R')) { gripR = new THREE.Group(); gripR.position.copy(PALM_R); gripR.quaternion.copy(GRIP_Q); bone('hand_R').add(gripR); root.userData.rig.sw = RIG.swings; }
  const handL = new THREE.Group(); handL.position.copy(PALM_L); handL.quaternion.setFromAxisAngle(new THREE.Vector3(1, -1, 0).normalize(), Math.PI); bone('hand_L')?.add(handL); // (a bow: seated squarely in the closed left palm, long limb up, string toward him)
  root.userData.parts = { handR: hand, gripR, back, handL };
  if (opts.model === PLAYER_MODEL) root.userData.parts.carry = carrySpots(root, bone);
  root.userData.scanned = scanned;
  root.userData.outfits = opts.model === PLAYER_MODEL; // (his other clothes are made for his body: player/Outfits.ts)
  root.userData.gear = {};
  setGear(root, gear);
  return root;
}
// Where the player's weapon rides while it is not in the hand. Each spot is a holder on a bone: `at` in the model's frame at
// bind pose (metres: +X forward, +Y up, +Z his right), `to` the way the working end points, `edge` the way the edge faces.
// mid: the holder is where the weapon's middle goes (a long thing on the back), not its hand point.
const CARRY = {
  hip: { bone: 'hips', at: [0.1, 1.05, -0.2], to: [-0.86, -0.48, -0.14], edge: [0.35, 1, 0] }, // through the sash on the left, edge up
  back: { bone: 'back', at: [-0.27, 1.33, 0.0], to: [-0.03, -0.84, -0.54], edge: [-1, 0, 0], mid: true }, // across the back, the hilt over the right shoulder
  belt: { bone: 'hips', at: [0.0, 0.5, 0.27], to: [0.02, 1, 0.07], edge: [1, 0, 0] }, // an axe through a loop at the right hip, the head up against the belt
  small: { bone: 'hips', at: [0.21, 1.12, -0.13], to: [-0.3, -0.2, 0.93], edge: [0, 1, 0] }, // a dagger slanted across the front of the sash
  pole: { bone: 'back', at: [-0.27, 1.25, 0.02], to: [-0.25, 0.85, 0.47], edge: [-1, 0, 0], mid: true }, // a spear or a club on the back, head up past the right of the hat
  bow: { bone: 'back', at: [-0.25, 1.28, 0.0], to: [-0.05, -0.8, -0.6], edge: [-1, 0, 0], mid: true }, // slung across the back, the long limb up over the right shoulder
  load: { bone: 'back', at: [-0.31, 1.04, 0.0], to: [0, 0, 1], edge: [0, 1, 0], mid: true }, // a bundle of wood up the middle of the back, over the poncho (world/Campfires.ts)
};
const _cm = new THREE.Matrix4(), _cx = new THREE.Vector3(), _cy = new THREE.Vector3(), _cz = new THREE.Vector3();
/** Build the holders once, while the rig is still in its bind pose. */
function carrySpots(root, bone) {
  root.updateMatrixWorld(true);
  const spots = {}, inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  for (const [k, C] of Object.entries(CARRY)) {
    const b = bone(C.bone); if (!b) continue;
    _cy.fromArray(C.to).normalize().negate(); // a weapon's +Y is its back end: opposite to where the working end points
    _cx.fromArray(C.edge).normalize().negate(); _cx.addScaledVector(_cy, -_cx.dot(_cy)).normalize(); // its edge is on -X
    _cz.crossVectors(_cx, _cy);
    const place = new THREE.Matrix4().makeBasis(_cx, _cy, _cz).setPosition(...C.at);
    const g = new THREE.Group();
    _cm.copy(inv).multiply(b.matrixWorld).invert().multiply(place).decompose(g.position, g.quaternion, g.scale); // from the model's frame to the bone's
    g.userData.mid = !!C.mid;
    b.add(g); spots[k] = g;
  }
  return spots;
}
// recolour a character's cloak (works for both the rigged and the procedural figure)
export function setCloak(model, color) {
  const R = model.userData.rig;
  if (R) {
    R.mats.Cloak?.color.set(color);
    if (R.paint?.Cloak) { const c = R.mats.Cloak?.color ?? new THREE.Color(color); for (const [v0, n, attr] of R.paint.Cloak) { for (let v = v0; v < v0 + n; v++) attr.setXYZ(v, c.r, c.g, c.b); attr.needsUpdate = true; } } // (merged toon body: mergeToon)
    return;
  }
  model.traverse(o => { if (o.material?.color?.getHexString() === '1c1a22') o.material.color.set(color); });
}
/** Swing timing: part linear, part smoothstep, so the blade eases out of the wind-up and into the follow-through. */
const swingEase = k => 0.5 * k + 0.5 * k * k * (3 - 2 * k);
function animateRig(model, R, t, speed, airborne, act) {
  const dt = R.lastT == null ? 0 : THREE.MathUtils.clamp(t - R.lastT, 0, 0.1); R.lastT = t; R.speed = speed; // (speed: for its footsteps, STEP)
  // (kept on the rig: two objects and a list of thirty pairs per person per frame were much of what the game allocated)
  const A = R.actions, L = R.clipList ??= Object.entries(A), target = R.target ??= {}, timed = R.timed ??= {};
  for (let i = 0; i < L.length; i++) { const n = L[i][0]; target[n] = 0; timed[n] = -1; }
  if (model.userData.deadT != null && A.Death) { target.Death = 1; timed.Death = Math.min(1, model.userData.deadT / 1.1); } // fall and lie still
  else if (act?.kind === 'swing' && R.sw && swingClip(R.sw, act.move, act.hands)) target.Idle = 1; // (played on top: layers)
  else if (act?.kind === 'swing') {
    let clip = SWING_CLIP[act.move], k = swingEase(REVERSED.has(act.move) ? act.k : retime(act.move, clip, act.k));
    if (act.move === 'flurry') { const f = act.k * 8; clip = Math.floor(f) % 2 ? 'SlashL' : 'SlashR'; k = f % 1; } // eight cuts, alternating
    if (REVERSED.has(act.move)) k = 1 - k;
    let name = clip + (act.hands === 2 ? '2H' : '');
    if (!A[name]) name = act.move === 'dash' || act.move === 'runSlash' || act.move === 'dashThrust' ? 'Thrust' + (act.hands === 2 ? '2H' : '') : clip;
    if (!A[name]) name = clip;
    target[name] = 1; timed[name] = k;
  } else if (act?.kind === 'roll') { // dodges: shoulder roll, sidestep (a hop to the side, one clip per side), backflip
    const n = act.style === 'side' ? (act.side < 0 ? 'SidestepL' : 'SidestepR') : act.style === 'back' ? 'Backflip' : 'Roll';
    if (A[n]) { target[n] = 1; timed[n] = act.flipK ?? act.k; } // (a backflip by its flight: Player.update)
    else if (act.style === 'side') target.Jump = 1; // (a model built before the dodge clips: a low hop, the roll backwards)
    else { target.Roll = 1; timed.Roll = act.style === 'back' ? 1 - act.k : act.k; }
  }
  else if (act?.kind === 'parry' && speed < 0.35) target[A.Guard ? 'Guard' : 'Idle'] = 1; // blade raised (moving guard walks underneath!)
  else if (model.userData.charge != null && R.sw) target.Idle = 1; // (played on top: layers)
  else if (model.userData.charge != null) { // coil deeper into the dash wind-up as the charge builds; tremble near full
    const c = model.userData.charge, n = classOf(model.userData.gear.weapon).hands === 2 && A.Dash2H ? 'Dash2H' : A.Dash ? 'Dash' : 'Thrust';
    target[n] = 1; timed[n] = 0.12 + 0.13 * c + (c > 0.8 ? 0.006 * Math.sin(t * 60) : 0);
  }
  else if (airborne && A.JumpUp) { // played by vertical speed, so the poses fit any jump height (tools/blender/build_humans.py jumps)
    const J = model.userData.air ?? { vy: 0, run: 0 }, up = J.vy > 0;
    const k = THREE.MathUtils.clamp(up ? 1 - J.vy / JUMP_V : -J.vy / JUMP_V, 0, 1), run = A.JumpRunUp ? J.run : 0;
    const [still, moving] = up ? ['JumpUp', 'JumpRunUp'] : ['JumpFall', 'JumpRunFall']; // (both meet in the top-of-the-jump pose)
    target[still] = 1 - run; timed[still] = k;
    if (run > 0) { target[moving] = run; timed[moving] = k; }
  }
  else if (airborne) target.Jump = 1;
  else if (model.userData.landT != null && A.JumpLand && speed < 3) { // touchdown: knees and hips soak it up, then stand
    target.JumpLand = 1; timed.JumpLand = Math.min(1, model.userData.landT / LAND_T);
  }
  else if (speed < 0.3) target[model.userData.talking ? 'Talk' : model.userData.gear.drawn && !(R.sw && !model.userData.riding && model.userData.gear.weapon && stanceName(classOf(model.userData.gear.weapon))) ? 'Guard' : 'Idle'] = 1;
  else {
    // Walk, Run and Sprint (motion capture, tools/blender/mocap.py) are one stride each, all starting on the right heel
    // strike, so they share one phase and blend in step. The phase advances by speed over the blended stride length
    // (each clip's ground speed x its duration), so a planted foot stays put on the ground at any speed.
    const G = R.loco, SS = THREE.MathUtils.smoothstep;
    const run = SS(speed, G.walk * 1.3, G.run * 0.85), sprint = A.Sprint ? SS(speed, G.run * 1.15, G.sprint * 1.05) : 0;
    const w = { Walk: 1 - run, Run: run * (1 - sprint), Sprint: run * sprint };
    let stride = 0;
    for (const n of LOOPS) if (A[n]) { target[n] = w[n]; stride += w[n] * G[n.toLowerCase()] * A[n].getClip().duration; }
    R.phase = ((R.phase ?? 0) + dt * speed / stride) % 1;
    for (const n of LOOPS) if (A[n]) timed[n] = R.phase;
  }
  if (act?.kind === 'hurt') { target.Hurt = 1; timed.Hurt = act.k; }
  // rolls and death snap in; swings cross-fade over ~0.1 s (from the guard or the previous swing of a combo), so
  // chained attacks flow into each other instead of popping to the new pose
  const snap = act?.kind === 'roll' || model.userData.deadT != null, fast = snap || act?.kind === 'swing' || act?.kind === 'parry' || act?.kind === 'hurt';
  for (let i = 0; i < L.length; i++) {
    const n = L[i][0], a = L[i][1], w = R.weights[n] ?? 0, tw = target[n];
    const nw = snap && tw ? 1 : w + (tw - w) * Math.min(1, dt * (fast ? 24 : 12));
    R.weights[n] = nw < 0.002 ? 0 : nw;
    a.setEffectiveWeight(R.weights[n]);
    if (timed[n] >= 0) { a.timeScale = 0; a.time = timed[n] * a.getClip().duration * 0.999; }
    else if (!LOOPS.includes(n)) a.timeScale = 1; // (a locomotion loop fading out holds its pose instead of stepping on)
  }
  if (R.armBase) { for (const n in R.armBase) R.bones[n].quaternion.copy(R.armBase[n]); R.armBase = null; } // (the mixer only rewrites what changes: give it back the clip's arms)
  if (R.lookOn) { R.bones.neck.quaternion.copy(R.lookBase[0]); R.bones.head.quaternion.copy(R.lookBase[1]); R.lookOn = false; } // (and its head: lookPose)
  feetRestore(R); // (the feet moved these bones last, and cache what they had; before the layers go back under them)
  if (R.layOn) { const q = R.layBase.q; for (let i = 0; i < LAY_BONES.length; i++) { const b = R.bones[LAY_BONES[i]]; if (b) b.quaternion.copy(q[i]); } R.bones.hips.position.copy(R.layBase.hips); } // (the mixer only rewrites what changes)
  R.mixer.update(dt);
  if (R.sw) layers(model, R, t, dt, act, speed, airborne);
  if (model.userData.riding || R.ride?.out) ridePose(R, dt); // (out: just left the saddle, easing back to the clips)
  else if (model.userData.climbing || R.climbW > 0) climbPose(model, R, t, dt, model.userData.climbing); // (eases out after letting go)
  else if (model.userData.swim) swimPose(R, model.userData.swim);
  if (model.userData.glide > 0.01) gliderPose(R, t, model.userData.glide);
  if (model.userData.crouch > 0.01 && !model.userData.riding && !model.userData.climbing && !model.userData.swim && !(model.userData.glide > 0.01)) crouchPose(R, model.userData.crouch);
  if (model.userData.fish) fishPose(R, t, model.userData.fish === 2); // holding a fishing rod out (world/Fishing.ts)
  if (model.userData.kneel != null || R.kneelOn) kneelPose(R, t, model.userData.kneel ?? 0, !!model.userData.kneelStrike); // lighting a fire (world/Campfires.ts)
  if (model.userData.feetIK) { // feet on the ground (not in the saddle, on a wall or in the water at all; eased off in the air, rolling, dead)
    const off = model.userData.riding || R.ride?.out || model.userData.climbing || (R.climbW > 0 && airborne) || model.userData.swim || R.kneelOn || (model.userData.glide > 0.05); // (over the top and onto the ground: on the ground again as the climbing pose eases out)
    if (off && R.ride?.w < 1 && R.ik?.w > 0) feetIK(model, R, dt, false); // (starting to get on: let go of the ground over a few frames, not at once)
    else if (off) { if (R.ik) R.ik.w = R.ik.drop = 0; }
    else feetIK(model, R, dt, !airborne && (act?.kind !== 'roll' || act.landed != null) && model.userData.deadT == null); // (a backflip's landing stands on the ground)
  }
  const bowWant = model.userData.bow != null || (model.userData.bowAimW ?? 0) > 0.01;
  R.bowW = THREE.MathUtils.clamp((R.bowW ?? 0) + (bowWant ? dt * 9.5 : -dt * 8.5), 0, 1);
  if (R.bowW > 0.005) {
    bowPose(R, model.userData.bow ?? 0, model.userData.bowPitch ?? 0, R.bowW, t);
  }
  else if (!R.kneelOn && !(model.userData.glide > 0.25)) {
    const U = model.userData, busyArm = U.climbing || U.swim || U.fish || U.deadT != null || R.climbW > 0;
    const held = R.sw && R.layOn && (U.gear.drawn || !!R.draw) && !busyArm;
    if (held && !R.botwOn) wristPose(R, 'R', true); // BotW procedural IK already aligns forearm & wrist cleanly without chicken-winging!
    gripPose(model, R, dt, act); // (both after the feet: they move the hips the arms hang from)
    if (R.gripW > 0 && !busyArm) wristPose(R, 'L', false);
    if (!busyArm) leftArmPoise(model, R, t, dt, act, speed);
  }
  if (model.userData.look?.w > 0.01) lookPose(R, model.userData.look);
  if (R.wEase) settleWeapon(R, dt);
  // clothes in the wind (render/Cloth.ts): only near the camera (a figure in the world: the inventory's always)
  if (R.cloth && !(model.userData.feetIK && FOOT.view && Math.hypot(model.position.x - FOOT.view.x, model.position.z - FOOT.view.z) > CLOTH_NEAR)) { updateCloth(R.cloth, dt, t); faceExpression(model, R, t, dt, act); }
}
const CLOTH_NEAR = 45; // m
/**
 * His head turned to look by L.w: L.yaw toward his left, L.up up (rad), the neck taking a third (Player.finishUpdate: at the
 * camera while he stands and it is in front of him). Tipped up first, then turned, so a look up and aside does not roll it.
 * The kasa goes with the head: looking up at a camera above him, its brim lifts off his eyes.
 */
function lookPose(R, L) {
  const B = R.bones; if (!B.neck || !B.head) return;
  const base = R.lookBase ??= [new THREE.Quaternion(), new THREE.Quaternion()];
  base[0].copy(B.neck.quaternion); base[1].copy(B.head.quaternion); R.lookOn = true;
  const y = L.yaw * L.w, u = -L.up * L.w; // (about the rig's X a positive turn tips the face down)
  turnInRig(B.neck, _ikX, u * 0.35); turnInRig(B.head, _ikX, u * 0.65);
  turnInRig(B.neck, _ikY, y * 0.35); turnInRig(B.head, _ikY, y * 0.65);
}
/**
 * His eyes (the wayfarer's lids, render/Cloth.ts setFace): a blink every 2 to 6 s, narrowed in a swing or the charge's
 * coil, screwed shut for a moment when he is hit, closed in death.
 */
function faceExpression(model, R, t, dt, act) {
  const F = R.face ??= { next: t + 1 + Math.random() * 3, at: -9, v: 0 }, U = model.userData;
  const want = U.deadT != null ? (U.deadT > 0.4 ? 1 : 0) : act?.kind === 'hurt' ? 0.9 * Math.sin(Math.min(1, act.k * 1.6) * Math.PI)
    : act?.kind === 'swing' || U.charge != null ? 0.38 : 0;
  F.v += (want - F.v) * Math.min(1, dt * 18);
  if (t >= F.next || F.next - t > 8) { F.at = t; F.next = t + 2 + Math.random() * 4; } // (a clock that jumped back: the bag's)
  const ago = t - F.at, blink = ago < 0.06 ? ago / 0.06 : ago < 0.16 ? 1 - (ago - 0.06) / 0.1 : 0; // (0.06 s down, 0.1 s up)
  setFace(R.cloth, Math.max(F.v, blink));
}
/** Rod held out in the right hand over the water; reeling winds the left hand round. */
function fishPose(R, t, reeling) {
  const D = Math.PI / 180, set = (n, x, y, z) => { const b = R.bones[n]; if (b) b.quaternion.copy(R.rest[n]).multiply(_rq.setFromEuler(_re.set(x * D, y * D, z * D))); };
  set('upper_arm_R', 60, 0, -120); set('forearm_R', -20, 0, 0);
  set('upper_arm_L', -55, 0, 25 + (reeling ? Math.sin(t * 14) * 8 : 0)); set('forearm_L', -70 + (reeling ? Math.cos(t * 14) * 15 : 0), 0, 0);
}
/** Overhead two-hand grip on the Bamboo-and-Silk Wind Glider (BotW paraglider feel): arms raised to crossbar, legs trailing in the slipstream. */
function gliderPose(R, t, w) {
  const B = R.bones; if (!B.upper_arm_L || !B.upper_arm_R) return;
  const k = w * w * (3 - 2 * w);
  // Raise both hands cleanly to the overhead bamboo grip bar (rig frame: +X left, +Y up, +Z forward)
  for (const side of [1, -1]) {
    const L = side > 0;
    const ua = L ? 'upper_arm_L' : 'upper_arm_R', fa = L ? 'forearm_L' : 'forearm_R', ha = L ? 'hand_L' : 'hand_R';
    if (!B[ua] || !B[fa] || !B[ha]) continue;
    _ikG.set(side * 0.34, 1.88, 0.14);
    _ikPole.set(side * 0.65, 0.25, 0.55).normalize();
    reach(R, ua, fa, ha, _ikG, _ikPole, k);
  }
  // Subtle trailing knees & breeze sway in mid-air
  const sway = Math.sin(t * 2.8) * 0.08 * k;
  if (B.thigh_L) turnInRig(B.thigh_L, _ikX, -0.26 * k + sway);
  if (B.shin_L) turnInRig(B.shin_L, _ikX, 0.42 * k);
  if (B.thigh_R) turnInRig(B.thigh_R, _ikX, -0.18 * k - sway);
  if (B.shin_R) turnInRig(B.shin_R, _ikX, 0.32 * k);
  if (B.spine) turnInRig(B.spine, _ikX, 0.12 * k);
}
/** Low shinobi stealth crouch posture (Ctrl): dropped hips, bent knees, forward-leaning torso for sneaking into bandit camps. */
function crouchPose(R, w) {
  const B = R.bones; if (!B.hips || !B.spine) return;
  const k = w * w * (3 - 2 * w);
  B.hips.position.y -= 0.24 * k;
  turnInRig(B.spine, _ikX, 0.22 * k);
  if (B.chest) turnInRig(B.chest, _ikX, 0.16 * k);
  if (B.neck) turnInRig(B.neck, _ikX, -0.24 * k);
  if (B.thigh_L) turnInRig(B.thigh_L, _ikX, -0.44 * k);
  if (B.shin_L) turnInRig(B.shin_L, _ikX, 0.68 * k);
  if (B.thigh_R) turnInRig(B.thigh_R, _ikX, -0.44 * k);
  if (B.shin_R) turnInRig(B.shin_R, _ikX, 0.68 * k);
}
/** Crafted Japanese bamboo-and-silk Wind Glider (Kaze-gasa): arched spars, crossbar grip, curved sail canopy & fluttering tail ribbons. */
function makeWindGlider() {
  const g = new THREE.Group(); g.name = 'windGlider';
  const bamboo = std('#5c4024', { roughness: 0.72 });
  const darkLac = lacquer('#2a1816');
  const sailMat = std('#efe5cc', { roughness: 0.78, side: THREE.DoubleSide });
  const trimMat = std('#b83428', { roughness: 0.65, side: THREE.DoubleSide });
  // Crossbar grip held by both hands (local model faces +X, so wingspan runs along Z)
  add(g, new THREE.CylinderGeometry(0.022, 0.022, 0.92, 8), bamboo, 0.14, -0.18, 0, Math.PI / 2, 0, 0);
  // Central spine spar & V-struts up to the wing canopy
  add(g, new THREE.CylinderGeometry(0.02, 0.024, 1.35, 8), darkLac, -0.1, 0.24, 0, 0, 0, Math.PI / 2);
  for (const s of [-1, 1]) {
    add(g, new THREE.CylinderGeometry(0.016, 0.018, 0.52, 6), bamboo, 0.08, 0.04, s * 0.28, s * 0.34, 0, 0.12);
    // Swept bamboo leading-edge wing spar
    add(g, new THREE.CylinderGeometry(0.018, 0.014, 1.65, 7), darkLac, 0.06, 0.28, s * 0.80, Math.PI / 2 + s * 0.12, s * -0.24, 0);
    // Mid wing ribs
    add(g, new THREE.CylinderGeometry(0.011, 0.011, 0.95, 6), bamboo, -0.14, 0.25, s * 0.65, 0, 0, Math.PI / 2 + 0.08);
    add(g, new THREE.CylinderGeometry(0.010, 0.010, 0.75, 6), bamboo, -0.24, 0.22, s * 1.18, 0, 0, Math.PI / 2 + 0.1);
  }
  // Curved arched silk canopy (custom gentle dihedral camber)
  const wingGeo = new THREE.PlaneGeometry(1.18, 3.15, 6, 12);
  const p = wingGeo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i); // x = fore/aft, y = wingspan
    const span = Math.abs(y) / 1.575;
    const sweep = -span * span * 0.42; // swept back wingtips
    const arch = 0.14 * (1 - span * span * 0.75) - (x * x) * 0.18; // aerodynamic camber + dihedral
    const chord = 1 - span * 0.38;
    p.setXYZ(i, x * chord + sweep, y, arch);
  }
  wingGeo.computeVertexNormals();
  const canopy = new THREE.Mesh(wingGeo, sailMat);
  canopy.rotation.x = -Math.PI / 2;
  canopy.position.set(-0.04, 0.28, 0);
  canopy.castShadow = true;
  g.add(canopy);
  // Crimson heraldic sun-band across canopy & two fluttering wind ribbons
  const band = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 2.75), trimMat);
  band.rotation.x = -Math.PI / 2; band.position.set(0.18, 0.355, 0); g.add(band);
  const ribbons = [];
  for (const s of [-1, 1]) {
    const rGeo = new THREE.PlaneGeometry(0.75, 0.075, 5, 1);
    rGeo.translate(-0.375, 0, 0);
    const rm = new THREE.Mesh(rGeo, trimMat);
    rm.position.set(-0.58, 0.24, s * 1.15);
    g.add(rm);
    ribbons.push(rm);
  }
  g.userData.ribbons = ribbons;
  g.position.set(0, 2.04, 0);
  g.visible = false;
  return g;
}
// Swimming (Player.finishUpdate floats and tilts the body on the sea's surface, swimPose moves the limbs; world/SwimFx.ts
// the water round him). No clips: posed on top of the Idle clip. Each wrist follows a path given in the swimmer's own
// upright frame (out from his middle, forward along his heading, up from the shoulder joint), turned into the rig's frame by
// how far the body lies forward and reached by two-bone IK, so a hand goes into the water where the path says whatever
// the tilt; the trunk, head and legs are turned bone by bone. Three strokes, cross-faded by the weights in S (Player.swim):
//  - still: treading water upright, head and the top of the shoulders out, hands sculling under the surface, the legs
//    beating round in turn (an eggbeater kick);
//  - swimming: a breaststroke with the head up and the face forward: pull out and round, hands together under the chin,
//    shoot forward and glide, the frog kick driving between (it had been a front crawl lying flat on top of the water,
//    the arms wheeling up behind the back and the kasa all that showed from the front);
//  - sprinting (Shift, faster, stamina): a head-up front crawl, each arm over the water in turn, the body rolling to the
//    pull, a flutter kick.
const SWIM_SPEED = 3, SWIM_SPRINT = 4.6; // m/s
const SWIM_IN = 0.35, SWIM_OUT = 0.3; // s to float up into the stroke, and to stand back up out of it
const SW = {
  beta: [0.14, 0.95, 1.12], // tread, breast, crawl: how far the body lies forward (rad from upright)
  sub: [0.07, 0.03, 0.0],   // the shoulder joints this far under the surface (m): the chin, mouth and eyes out
  rate: [0.9, 0.8, 1.2],    // strokes a second
  arch: [0.0, 0.12, 0.08],  // the back arched (rad, spine and chest each) to lift the chest and head
  shoulder: 1.39, hips: 0.93, // over the soles (the shared human rig)
};
// wrist paths: [phase 0..1, out from the middle, forward, up] (m; the shoulder joint stands 0.17 out); periodic
const BREAST = [[0, 0.12, 0.5, -0.06], [0.14, 0.48, 0.4, -0.12], [0.3, 0.48, 0.14, -0.3], [0.42, 0.18, 0.06, -0.3], [0.52, 0.06, 0.2, -0.14], [0.66, 0.1, 0.48, -0.06]];
const CRAWL = [[0, 0.14, 0.5, -0.04], [0.1, 0.16, 0.46, -0.2], [0.28, 0.1, 0.16, -0.42], [0.44, 0.2, -0.2, -0.36], [0.52, 0.26, -0.34, -0.1], [0.68, 0.4, -0.06, 0.2], [0.86, 0.28, 0.36, 0.12]];
const SWIM_BONES = ['spine', 'chest', 'neck', 'head', 'upper_arm_L', 'forearm_L', 'hand_L', 'upper_arm_R', 'forearm_R', 'hand_R', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];
// (per side, +1 his left: names and offsets looked up, not built each frame)
const SWIM_SIDES = [1, -1], SWIM_TRUNK = ['spine', 'chest'];
const SWIM_ARM = { 1: ['upper_arm_L', 'forearm_L', 'hand_L'], '-1': ['upper_arm_R', 'forearm_R', 'hand_R'] }, SWIM_LEG = { 1: ['thigh_L', 'shin_L', 'foot_L'], '-1': ['thigh_R', 'shin_R', 'foot_R'] };
/** Did the stroke's phase pass mark m going from p0 to u (wrapping at 1)? */
/** Player.waterFx: which hand splashes for each mark swimPose makes */
const SPLASH_HANDS = [[1, 'hand_L'], [2, 'hand_R'], [4, 'hand_L'], [4, 'hand_R']];
const swimCross = (p0, u, m) => (p0 <= u ? p0 < m && u >= m : p0 < m || u >= m);
const _water = new THREE.Vector3(), _sw = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], _swT = new THREE.Vector3(), _swP = new THREE.Vector3(), _swS = new THREE.Vector3(), _swQ = new THREE.Quaternion();
/** A periodic Catmull-Rom path (keys [u, a, b, c]) at phase u, into out (a, b, c). */
function swimPath(keys, u, out) {
  const n = keys.length; u = ((u % 1) + 1) % 1;
  let i = n - 1; while (i > 0 && keys[i][0] > u) i--;
  const k0 = keys[(i - 1 + n) % n], k1 = keys[i], k2 = keys[(i + 1) % n], k3 = keys[(i + 2) % n];
  const u1 = k1[0], u2 = k2[0] + (i + 1 >= n ? 1 : 0), f = (u - u1) / ((u2 - u1) || 1), f2 = f * f, f3 = f2 * f;
  for (let c = 1; c <= 3; c++) out.setComponent(c - 1, 0.5 * (2 * k1[c] + (-k0[c] + k2[c]) * f + (2 * k0[c] - 5 * k1[c] + 4 * k2[c] - k3[c]) * f2 + (-k0[c] + 3 * k1[c] - 3 * k2[c] + k3[c]) * f3));
  return out;
}
/** (out, forward, up) in the swimmer's upright frame -> the rig's frame, the body lying `beta` forward; side +1 his left */
const swimToRig = (v, beta, side, out) => out.set(side * v.x, v.y * Math.sin(beta) + v.z * Math.cos(beta), v.y * Math.cos(beta) - v.z * Math.sin(beta));
/** A bone turned from its rest pose by Euler degrees (x, y, z), blended in by w over what it has. */
function swimTurn(R, n, x, y, z, w) {
  const b = R.bones[n]; if (!b) return;
  _swQ.copy(R.rest[n]).multiply(_rq.setFromEuler(_re.set(x * Math.PI / 180, y * Math.PI / 180, z * Math.PI / 180)));
  b.quaternion.slerp(_swQ, w);
}
/**
 * Swimming (S: Player.swim): k how far into the stroke (0 standing .. 1 afloat), ph the stroke's phase, w the weights of
 * tread / breast / crawl, beta the body's tilt now. Marks where a hand meets the water in R.swimEv (Player.finishUpdate
 * makes the splashes): 1 the left hand goes in, 2 the right, 4 both shoot forward at the surface, 8 the shoulders surge.
 */
function swimPose(R, S) {
  const B = R.bones; if (!B.hips || !B.upper_arm_L) return;
  // start from the clip's own pose (the mixer only rewrites a bone whose blended value changed: see ridePose)
  const base = R.swimBase ??= {}, out = R.swimOut ??= {};
  for (const n of SWIM_BONES) {
    const b = B[n]; if (!b) continue;
    const q = base[n] ??= b.quaternion.clone();
    if (out[n]?.equals(b.quaternion)) b.quaternion.copy(q); else q.copy(b.quaternion);
  }
  const k = S.k * S.k * (3 - 2 * S.k), [wT, wB, wC] = S.w, u = S.ph, beta = S.beta;
  // the trunk: the back arched, rolling to each pull in the crawl; the head up to look ahead over the water
  const arch = (SW.arch[1] * wB + SW.arch[2] * wC) * k, roll = 0.24 * wC * Math.sin(u * Math.PI * 2) * k;
  for (const n of SWIM_TRUNK) { turnInRig(B[n], _ikX, -arch); turnInRig(B[n], _ikY, roll * 0.5); }
  const lift = Math.max(0, beta - 2 * arch - 0.12) + 0.06 * wT * k; // (the face level, a little down)
  turnInRig(B.neck, _ikX, -lift * 0.4); turnInRig(B.head, _ikX, -lift * 0.6); turnInRig(B.head, _ikY, -roll * 0.5);
  // the arms: each wrist on its path, mixed over the three strokes; elbows out, high on the crawl's recovery
  for (const side of SWIM_SIDES) {
    const L = side > 0, A = SWIM_ARM[side], uc = (u + (L ? 0 : 0.5)) % 1;
    const scull = u * Math.PI * 4 + (L ? 0 : Math.PI);
    swimPath(BREAST, u, _sw[1]); swimPath(CRAWL, uc, _sw[2]);
    _sw[0].set(0.42 + 0.1 * Math.sin(scull), 0.18 + 0.06 * Math.cos(scull), -0.34);
    _swT.set(0, 0, 0).addScaledVector(_sw[0], wT).addScaledVector(_sw[1], wB).addScaledVector(_sw[2], wC);
    rigXf(B[A[0]], _swS, _swQ); // (the shoulder joint, after the trunk's turn)
    const goal = swimToRig(_swT, beta, side, _ikG); goal.y += _swS.y; goal.z += _swS.z;
    const rec = THREE.MathUtils.smoothstep(uc, 0.5, 0.58) * (1 - THREE.MathUtils.smoothstep(uc, 0.9, 0.98));
    _swP.set(1, -0.3 * wT - 0.3 * wB - 0.2 * wC * (1 - rec), 0.3 * wB + wC * (0.2 + 0.9 * rec)).normalize();
    reach(R, A[0], A[1], A[2], goal, swimToRig(_swP, beta, side, _ikPole), k);
    swimTurn(R, A[2], 0, 0, 0, k); // (a straight wrist: the clip's had the hand hanging)
  }
  // the legs (degrees from the bind pose; -X swings a thigh forward, +X bends a knee)
  for (const side of SWIM_SIDES) {
    const G = SWIM_LEG[side], o = side > 0 ? 0 : Math.PI;
    const egg = u * Math.PI * 2 + o; // treading: each leg circles in turn
    const rec = THREE.MathUtils.smoothstep(u, 0.36, 0.56) * (1 - THREE.MathUtils.smoothstep(u, 0.6, 0.74)); // breast: drawn up, then the kick
    const kick = Math.sin(u * Math.PI * 6 + o) * side; // crawl: a flutter, three beats a stroke
    const tx = wT * (-42 + 12 * Math.sin(egg)) + wB * (-48 * rec) + wC * (4 + 14 * kick);
    const tz = side * (wT * (24 + 6 * Math.cos(egg)) + wB * (26 * rec + 4));
    const sx = wT * (78 + 22 * Math.cos(egg)) + wB * (105 * rec + 4) + wC * (16 + 12 * Math.max(0, -kick));
    swimTurn(R, G[0], tx, 0, tz, k); swimTurn(R, G[1], sx, 0, 0, k);
    swimTurn(R, G[2], wB * (1 - rec) * 35 + wC * 40 + wT * 10, side * wB * rec * 25, 0, k); // (toes pointed in the glide and the flutter)
  }
  for (const n of SWIM_BONES) { const b = B[n]; if (b) (out[n] ??= new THREE.Quaternion()).copy(b.quaternion); }
  // where the hands meet the water (for the splashes): the phase crossing a mark since the last frame
  const p0 = R.swimU ?? u;
  R.swimU = u;
  if (k < 0.5) return;
  if (wC > 0.5) { if (swimCross(p0, u, 0.995)) R.swimEv |= 1; if (swimCross(p0, u, 0.495)) R.swimEv |= 2; }
  else if (wB > 0.5) { if (swimCross(p0, u, 0.62)) R.swimEv |= 4; if (swimCross(p0, u, 0.18)) R.swimEv |= 8; }
}
// Seated on a horse (world/Horse.ts). The hips stay put in the saddle (the swing clips crouch and lunge; on horseback
// they must not), each leg reaches its stirrup by two-bone IK - thigh over the saddle skirt, knee out round the barrel,
// shin down the flank, heel down, toes turned out a little - the upper body leans into the pace and turns toward a cut,
// and the hands hold the reins over the pommel whenever the clip leaves them free (Idle: not in a swing or the drawn
// guard). Horse.ts hands over the live values in R.ride = { lean 0..1, twist rad, feet: [L, R] ankle offsets from the
// hips }; other players' riders (net/Net.js) have no R.ride and use these defaults. The IK works on directions in the
// rig's own frame, not on per-bone angles, so it fits any of the human rigs (their rest poses and leg lengths differ).
// Getting on and off (world/Horse.ts SADDLE) is this same pose with keyed targets. R.ride may also carry: w (0: the clip's
// pose, 1: this one, bone by bone), pitch and roll (rad: the trunk), hand / handK / handW (keyed hand targets, how far they
// replace the reins, how much the arms obey), knee (per leg 0: knee forward, 1: out round the barrel), point (per foot,
// degrees toes down), and out (the saddle was left: w runs down to 0 by itself and the clips have him back).
// Offsets: metres from the hips bone in the rig's frame (+Z forward, +X the rider's left); x mirrored on the right.
const RIDE = {
  foot: [0.45, -0.68, -0.13],    // ankle: the stirrup of world/Horse.ts's horse (its ANKLE_AT - HIPS_AT)
  knee: [2, 0, 1],               // which way the knees point: well out and forward, round the barrel and blanket
  toeOut: 18, heelDown: 12,      // degrees
  lean: 32,                      // degrees forward at a full gallop, shared by the spine and chest (the head stays level)
  hand: [0.11, 0.16, 0.33],      // on the reins over the pommel...
  handGallop: [0.1, 0.07, 0.43], // ...lower and farther forward at a gallop, along the neck
  elbow: [0.5, -0.5, -1],        // which way the elbows point: back and a little out
};
const ARM_BONES = new Set(['upper_arm_L', 'forearm_L', 'upper_arm_R', 'forearm_R']), _rgC = [new THREE.Vector3(), new THREE.Vector3()];
const RIDE_ARM_TURN = 8, RIDE_ARM_HOLD = 0.35; // rad/s an arm joint may turn while getting on or off, and s it stays so after: with a blade out the hands left the saddle for the stance in three frames, and an arm crossed 0.9 m in one
const RIDE_OUT = 0.2; // s the pose takes to let go after leaving the saddle in mid-air (a vault, a hop, being thrown)
const _re = new THREE.Euler(), _rq = new THREE.Quaternion(), _rgT = new THREE.Vector3();
const _ikRoot = new THREE.Vector3(), _ikMid = new THREE.Vector3(), _ikEnd = new THREE.Vector3(), _ikU = new THREE.Vector3(), _ikV = new THREE.Vector3();
const _ikP = new THREE.Vector3(), _ikT = new THREE.Vector3(), _ikN = new THREE.Vector3(), _ikG = new THREE.Vector3(), _ikPole = new THREE.Vector3();
const _ikQp = new THREE.Quaternion(), _ikQa = new THREE.Quaternion(), _ikQb = new THREE.Quaternion(), _ikQc = new THREE.Quaternion(), _ikQd = new THREE.Quaternion();
const _ikX = new THREE.Vector3(1, 0, 0), _ikY = new THREE.Vector3(0, 1, 0), _ikZ = new THREE.Vector3(0, 0, 1);
/**
 * A bone's position and rotation in its rig's own frame (the parent of its top bone: the hips' for the humans), from its
 * parents' current pose. (Also world/Horse.ts's hooves.)
 * @param {THREE.Object3D} b @param {THREE.Vector3} pos @param {THREE.Quaternion} quat
 */
export function rigXf(b, pos, quat) {
  pos.copy(b.position); quat.copy(b.quaternion);
  for (let p = b.parent; p?.isBone; p = p.parent) { pos.applyQuaternion(p.quaternion).add(p.position); quat.premultiply(p.quaternion); }
}
/** A bone's rotation in its rig's frame in the bind pose. */
function restRig(R, n) {
  const q = new THREE.Quaternion();
  for (let b = R.bones[n]; b?.isBone; b = b.parent) q.premultiply(R.rest[b.name]);
  return q;
}
/**
 * Two-bone IK in the rig's frame: turn bone `a` (thigh / upper arm) and its child `b` (shin / forearm) so that b's child
 * `c` (foot / hand) lands on `goal`, the middle joint bending toward `pole`. Starts from the rest pose (so the result
 * doesn't depend on the clip), rolls the upper bone so the lower one's hinge (its X axis) stands square to the bend,
 * and blends the result in by `w`. Returns b's rotation in the rig's frame (for placing c), or null.
 */
function reach(R, a, b, c, goal, pole, w = 1) {
  const A = R.bones[a], B = R.bones[b], C = R.bones[c]; if (!A || !B || !C || !A.parent) return null;
  const L1 = B.position.length(), L2 = C.position.length();
  rigXf(A.parent, _ikRoot, _ikQp); _ikRoot.add(_ikT.copy(A.position).applyQuaternion(_ikQp)); // the joint
  _ikU.subVectors(goal, _ikRoot); const len = _ikU.length(); _ikU.divideScalar(len || 1);
  const d = THREE.MathUtils.clamp(len, Math.abs(L1 - L2) + 1e-4, L1 + L2 - 1e-4); // out of reach: as far as it goes
  const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L1 * L1 - x * x));
  _ikP.copy(pole).addScaledVector(_ikU, -pole.dot(_ikU)).normalize();
  _ikMid.copy(_ikRoot).addScaledVector(_ikU, x).addScaledVector(_ikP, h); // knee / elbow
  _ikEnd.copy(_ikRoot).addScaledVector(_ikU, d);                          // ankle / wrist
  // upper bone: swing its rest direction onto joint -> knee, then roll it square to the bend
  const qA = _ikQa.copy(_ikQp).multiply(R.rest[a]);
  _ikV.subVectors(_ikMid, _ikRoot).normalize();
  qA.premultiply(_ikQb.setFromUnitVectors(_ikT.copy(B.position).normalize().applyQuaternion(qA), _ikV));
  _ikN.subVectors(_ikEnd, _ikMid).normalize().cross(_ikV).negate(); // bend normal: upper x lower
  if (_ikN.lengthSq() > 1e-6) {
    _ikN.normalize();
    _ikT.copy(_ikX).applyQuaternion(_ikQc.copy(qA).multiply(R.rest[b])); // the lower bone's hinge as it stands
    _ikT.addScaledVector(_ikV, -_ikT.dot(_ikV)).normalize();
    // (whichever way round is the smaller roll, but not changing its mind for a slight difference: the flip turned the upper bone half a turn in one frame, and with the pose part blended the hand jumped)
    const rolls = R.ikRoll ??= {}, roll = _ikT.dot(_ikN); let way = rolls[a] ?? (roll < 0 ? -1 : 1);
    if (roll * way < -0.4) way = -way;
    rolls[a] = way; if (way < 0) _ikN.negate();
    qA.premultiply(_ikQb.setFromUnitVectors(_ikT, _ikN));
  }
  // lower bone: from its rest pose under the new upper one, a pure hinge onto knee -> ankle
  const qB = _ikQd.copy(qA).multiply(R.rest[b]);
  _ikV.subVectors(_ikEnd, _ikMid).normalize();
  qB.premultiply(_ikQb.setFromUnitVectors(_ikT.copy(C.position).normalize().applyQuaternion(qB), _ikV));
  limbTo(R, A, _ikQb.copy(_ikQp).invert().multiply(qA), w);
  limbTo(R, B, _ikQc.copy(qA).invert().multiply(qB), w);
  return w >= 1 ? qB : null;
}
/**
 * Part of the way from a bone's pose to an IK result. The result keeps its sign from frame to frame and is not put on the
 * nearer side of the pose: a slerp's shortest way flips, and whips the limb round in one frame, as the two pass half a turn apart.
 */
function limbTo(R, b, q, w) {
  const L = (R.ikLast ??= {})[b.name] ??= q.clone();
  const c = b.quaternion;
  if (q.dot(L) < 0 || (w < 0.12 && q.dot(c) < 0)) q.set(-q.x, -q.y, -q.z, -q.w); // (as a blend starts, the near way round)
  L.copy(q);
  if (w >= 1) { c.copy(q); return; }
  const u = 1 - w;
  c.set(c.x * u + q.x * w, c.y * u + q.y * w, c.z * u + q.z * w, c.w * u + q.w * w).normalize();
}
// Drawing & aiming a bow (BotW-inspired full 3D archery rig):
// - Sideways archer stance (torso twisted ~26 deg right so bow shoulder faces target; head counter-rotated down the shaft)
// - Full vertical pitch tracking (spine, chest, neck, head, bow arm & string arm pitch smoothly from -50 deg down to +55 deg up!)
// - Two-phase nock (0..0.22: right hand brings arrow from quiver/hip to nock) -> full draw (0.22..1.0: pulls straight back to cheek)
const BOW = {
  pivotY: 0.46,
  left: [0.18, 0.50, 0.64],
  rightReady: [-0.04, 0.34, 0.36],
  rightNock: [0.06, 0.44, 0.34],
  rightDraw: [-0.09, 0.52, 0.03],
  elbowL: [0.85, -0.45, -0.25],
  elbowR: [-0.95, 0.22, -0.75],
};
const BOW_BONES = ['spine', 'chest', 'neck', 'head', 'upper_arm_L', 'forearm_L', 'hand_L', 'upper_arm_R', 'forearm_R', 'hand_R'];
const GRIP_BONES = ['shoulder_L', 'upper_arm_L', 'forearm_L', 'hand_L'];
const _bowPivot = new THREE.Vector3(), _bowTmp = new THREE.Vector3(), _bowQ = new THREE.Quaternion();
/** Keep the clip's values of these bones, to be given back before the mixer next runs (see animateRig). */
function holdArms(R, names) {
  const base = R.armBase = (R.armSaved ??= {}), Q = R.armQ ??= {};
  for (const k in base) delete base[k];
  for (const n of names) { if (!R.bones[n]) continue; base[n] = Q[n] ??= new THREE.Quaternion(); base[n].copy(R.bones[n].quaternion); }
}
function bowPose(R, k, pitch = 0, w = 1, t = 0) {
  const B = R.bones, hips = B.hips; if (!hips || !B.upper_arm_L || !B.upper_arm_R) return;
  holdArms(R, BOW_BONES);
  const env = w * w * (3 - 2 * w);
  const elev = THREE.MathUtils.clamp(pitch, -0.92, 0.92); // + = aiming up, - = aiming down
  const rotX = -elev; // rig +X is left: negative rotation around +X tilts +Z forward UP toward +Y!

  // 1. Sideways archery stance + full vertical aim pitch across spine, chest, neck & head
  const stanceYaw = -0.42 * env;
  if (B.spine) { turnInRig(B.spine, _ikY, stanceYaw * 0.42); turnInRig(B.spine, _ikX, rotX * 0.30 * env); }
  if (B.chest) { turnInRig(B.chest, _ikY, stanceYaw * 0.58); turnInRig(B.chest, _ikX, rotX * 0.42 * env); }
  if (B.neck)  { turnInRig(B.neck,  _ikY, -stanceYaw * 0.55); turnInRig(B.neck,  _ikX, rotX * 0.14 * env); }
  if (B.head)  { turnInRig(B.head,  _ikY, -stanceYaw * 0.45); turnInRig(B.head,  _ikX, rotX * 0.14 * env); }

  // 2. Rotate left bow hand & right draw hand around shoulder pivot by vertical aim elevation
  _bowPivot.set(hips.position.x, hips.position.y + BOW.pivotY, hips.position.z);
  _bowQ.setFromAxisAngle(_ikX, rotX * env);

  // Left bow arm extended straight along target line
  _ikG.fromArray(BOW.left).sub(_bowTmp.set(0, BOW.pivotY, 0)).applyQuaternion(_bowQ).add(_bowPivot);
  _ikPole.fromArray(BOW.elbowL).applyQuaternion(_bowQ).normalize();
  reach(R, 'upper_arm_L', 'forearm_L', 'hand_L', _ikG, _ikPole, env);

  // Align bow grip wrist with aim pitch so bow vertical plane tracks aiming up/down cleanly
  if (B.hand_L && B.forearm_L) {
    rigXf(B.forearm_L, _ikU, _ikQb);
    _ikQa.copy(_bowQ).premultiply(_ikQc.setFromAxisAngle(_ikY, 0.08 * env));
    _ikQd.copy(_ikQb).invert().multiply(_ikQa).multiply(R.rest.hand_L);
    B.hand_L.quaternion.slerp(_ikQd, env * 0.65);
  }

  // Right string hand: phase 1 (0..0.22) reaches & nocks arrow, phase 2 (0.22..1.0) draws straight back to cheek
  if (k <= 0.001) {
    _ikG.fromArray(BOW.rightReady);
  } else if (k < 0.22) {
    const u = k / 0.22;
    const sm = u * u * (3 - 2 * u);
    _ikG.fromArray(BOW.rightReady).lerp(_ikEnd.fromArray(BOW.rightNock), sm);
  } else {
    const u = Math.min(1, (k - 0.22) / 0.78);
    const pull = 1 - Math.pow(1 - u, 1.45); // crisp tension curve
    _ikG.fromArray(BOW.rightNock).lerp(_ikEnd.fromArray(BOW.rightDraw), pull);
    if (k >= 0.96) _ikG.x += Math.sin(t * 36) * 0.004; // subtle full-draw bowstring tension tremor
  }
  _ikG.sub(_bowTmp.set(0, BOW.pivotY, 0)).applyQuaternion(_bowQ).add(_bowPivot);
  _ikPole.fromArray(BOW.elbowR).applyQuaternion(_bowQ).normalize();
  reach(R, 'upper_arm_R', 'forearm_R', 'hand_R', _ikG, _ikPole, env);
}
// A wrist bends about 55 degrees toward the palm or the back of the hand and 30 to either side, and barely twists: the
// forearm turns the hand over. The swing clips (build_swings.py) and the low carry aim the weapon and put the hand round it
// with the arm placed for where the fist is, not for how it is turned: on guard, at a run and through every cut the wrist of
// the sword hand bent 100 to 170 degrees and turned up to half a turn, the hand folded back on the arm round the grip. So
// last of all the arm is placed for the hand: the hand keeps the way the weapon points, the forearm comes round in line
// with it (within those limits) and takes the twist, and the elbow goes where that puts it. The sword hand may move a
// little for it (10 to 20 cm, the weapon with it); the left hand stays on the grip (rollOnGrip).
const WRIST_FLEX = 55 * Math.PI / 180, WRIST_SIDE = 30 * Math.PI / 180, WRIST_TWIST = 20 * Math.PI / 180, FORE_TWIST = 120 * Math.PI / 180;
const _wr = { s: new THREE.Vector3(), e: new THREE.Vector3(), w: new THREE.Vector3(), f: new THREE.Vector3(), g: new THREE.Vector3(), c: new THREE.Vector3(), n: new THREE.Vector3(), qh: new THREE.Quaternion(), qf: new THREE.Quaternion(), qi: new THREE.Quaternion(), qp: new THREE.Quaternion() };
/**
 * Bring one arm in line with the hand that holds the weapon (see WRIST_FLEX): keeps the hand's turn in the rig's frame.
 * @param s 'R' or 'L'
 * @param move whether the hand may move (the sword hand) or must stay where it is (the left hand on the grip)
 */
function wristPose(R, s, move) {
  const B = R.bones, A = B['upper_arm_' + s], F = B['forearm_' + s], H = B['hand_' + s], c = _wr; if (!A || !F || !H) return;
  const L1 = F.position.length(), L2 = H.position.length();
  rigXf(H, c.w, c.qh); rigXf(F, c.e, c.qf); rigXf(A, c.s, c.qp);
  // the forearm's way in the hand's frame (+Y to the fingers, X across the palm, Z the thumb's side): how far the wrist is bent
  c.f.subVectors(c.w, c.e).normalize().applyQuaternion(c.qi.copy(R.rest[H.name]).invert().premultiply(c.qh).invert());
  const fl = Math.atan2(c.f.x, c.f.y), sd = Math.atan2(c.f.z, c.f.y);
  const flc = THREE.MathUtils.clamp(fl, -WRIST_FLEX, WRIST_FLEX), sdc = THREE.MathUtils.clamp(sd, -WRIST_SIDE, WRIST_SIDE);
  if (!move) { if (Math.abs(fl - flc) + Math.abs(sd - sdc) > 0.02) rollOnGrip(R, A, F, H, L1, L2); }
  else if (Math.abs(fl - flc) + Math.abs(sd - sdc) > 0.02) {
    c.f.set(Math.tan(flc), 1, Math.tan(sdc)).normalize().applyQuaternion(c.qi.invert()); // the forearm's way at the limit, in the rig's frame
    c.g.copy(c.w).addScaledVector(c.f, -L2); // where the elbow wants to be: as near as the upper arm reaches; the hand moves by what is left
    c.e.subVectors(c.g, c.s).setLength(L1).add(c.s); c.w.copy(c.e).addScaledVector(c.f, L2);
    reach(R, A.name, F.name, H.name, c.w, c.g.subVectors(c.e, c.s), 1);
  }
  // the hand turned as before under the forearm where it now is; past WRIST_TWIST the forearm takes the turn
  rigXf(F, c.e, c.qf);
  H.quaternion.copy(c.qf).invert().multiply(c.qh);
  c.qi.copy(R.rest[H.name]).invert().multiply(H.quaternion); if (c.qi.w < 0) c.qi.set(-c.qi.x, -c.qi.y, -c.qi.z, -c.qi.w);
  const tw = 2 * Math.atan2(c.qi.y, c.qi.w), give = THREE.MathUtils.clamp(tw - THREE.MathUtils.clamp(tw, -WRIST_TWIST, WRIST_TWIST), -FORE_TWIST, FORE_TWIST);
  if (give) { F.quaternion.multiply(c.qp.setFromAxisAngle(_ikY, give)); H.quaternion.premultiply(c.qp.setFromAxisAngle(_ikY, -give)); }
}
// The left hand can't leave the grip, but a fist goes round a handle any way up: turned round the shaft (ROLLS, the
// smaller the better) and the elbow swung round to suit, whichever leaves the wrist least bent.
const ROLLS = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6, 2.1, -2.1], SHAFT_H = new THREE.Vector3(0, 1, 0).applyQuaternion(GRIP_Q);
const _rg = { p: new THREE.Vector3(), a: new THREE.Vector3(), w: new THREE.Vector3(), e: new THREE.Vector3(), n: new THREE.Vector3(), f: new THREE.Vector3(), t: new THREE.Vector3(), q: new THREE.Quaternion(), r: new THREE.Quaternion(), bq: new THREE.Quaternion(), bw: new THREE.Vector3(), be: new THREE.Vector3() };
/** wristPose for the hand on the grip: _wr.w, qh (its wrist and turn) and s (the shoulder) in; the arm posed and _wr.qh the new turn out. */
function rollOnGrip(R, A, F, H, L1, L2) {
  const c = _wr, g = _rg, restI = _ikQd.copy(R.rest[H.name]).invert();
  g.p.copy(PALM_L).applyQuaternion(c.qh).add(c.w); // the fist's middle, on the shaft
  g.a.copy(SHAFT_H).applyQuaternion(c.qh);        // the shaft
  let best = Infinity;
  for (const roll of ROLLS) {
    g.q.setFromAxisAngle(g.a, roll).multiply(c.qh);
    g.w.copy(PALM_L).applyQuaternion(g.q).negate().add(g.p);
    // the elbows that reach this wrist lie on a circle round the line from the shoulder: the one nearest the forearm in line with the hand
    g.n.subVectors(g.w, c.s); const d = THREE.MathUtils.clamp(g.n.length(), Math.abs(L1 - L2) + 1e-3, L1 + L2 - 1e-3); g.n.normalize();
    const along = (L1 * L1 - L2 * L2 + d * d) / (2 * d), r = Math.sqrt(Math.max(0, L1 * L1 - along * along));
    g.f.set(0, 1, 0).applyQuaternion(g.r.copy(g.q).multiply(restI)); // the hand's straight-on way
    g.t.copy(g.w).addScaledVector(g.f, -L2).sub(c.s); g.t.addScaledVector(g.n, -g.t.dot(g.n));
    if (g.t.lengthSq() < 1e-8) continue;
    g.e.copy(c.s).addScaledVector(g.n, along).addScaledVector(g.t.normalize(), r);
    g.t.subVectors(g.w, g.e).normalize().applyQuaternion(g.r.invert()); // the forearm in the hand's frame
    const fl = Math.atan2(g.t.x, g.t.y) / WRIST_FLEX, sd = Math.atan2(g.t.z, g.t.y) / WRIST_SIDE, score = fl * fl + sd * sd + 0.15 * roll * roll;
    if (score < best) { best = score; g.bq.copy(g.q); g.bw.copy(g.w); g.be.copy(g.e); }
  }
  if (best === Infinity) return;
  c.qh.copy(g.bq); c.w.copy(g.bw);
  reach(R, A.name, F.name, H.name, c.w, g.be.sub(c.s), 1);
}
/**
 * A two-handed weapon really is held in two hands: whatever the clip does with the right, the left goes to its place on the
 * grip or shaft (data/weapons.js hold.second), in every stance and swing. Plain two-bone IK, on top of the clip.
 */
function gripPose(model, R, dt, act) {
  const U = model.userData, B = R.bones, gear = U.gear, st = gear.weapon ? classOf(gear.weapon) : null;
  const free = !U.climbing && !U.swim && !U.fish && U.deadT == null && act?.kind !== 'roll' && !R.ride?.out && !(R.draw && (st?.bow || !R.draw.moved));
  const on = !!gear.drawn && st?.hands === 2 && st.hold?.second != null && !st.bow && !!B.hand_R && (!U.riding || act?.kind === 'swing') && free;
  // sheathed at the hip: the left hand rests on the scabbard's mouth, a thumb on the guard
  const spot = st?.carry === 'hip' ? U.parts.carry?.hip : null;
  const rest = !!spot && !gear.drawn && !!R.sw && free && !U.riding && !U.talking && !U.air && act?.kind !== 'hurt';
  R.gripW = THREE.MathUtils.clamp((R.gripW ?? 0) + (on || rest ? dt * 9 : -dt * 9), 0, 1);
  if (on) R.gripUse = 1; else if (rest) R.gripUse = 2;
  const sheathed = R.gripUse === 2; // (a fading grip keeps to what it was doing)
  if (R.gripW <= 0 || !R.gripUse || (sheathed ? !spot : st?.hold?.second == null)) { R.gripW = 0; return; }
  holdArms(R, GRIP_BONES);
  const W = R.gripW * R.gripW * (3 - 2 * R.gripW), g = _ikGrip;
  // the weapon's axis, from where the right hand has it (the old sword clips hold it on the weapon bone), or where it rides
  if (sheathed) { rigXf(B.hips, g.o, g.q); g.o.add(_ikT.copy(spot.position).applyQuaternion(g.q)); g.q.multiply(spot.quaternion); }
  else if (R.sw) { rigXf(B.hand_R, g.o, g.q); g.o.add(_ikT.copy(PALM_R).applyQuaternion(g.q)); g.q.multiply(GRIP_Q); }
  else { rigXf(B.weapon_R, g.o, g.q); g.q.multiply(_ikQc.setFromAxisAngle(_ikZ, Math.PI)); }
  g.y.set(0, 1, 0).applyQuaternion(g.q); // toward its butt end
  // the left hand's fist round it, the same way round as the right. It lets the shaft slide through when a thrust goes farther than the arm can follow
  g.ql.copy(g.q).multiply(GRIP_QI);
  g.w.copy(PALM_L).applyQuaternion(g.ql);
  rigXf(B.upper_arm_L, g.sh, _ikQb);
  const far = (B.forearm_L.position.length() + B.hand_L.position.length()) * 0.985;
  let s = sheathed ? -0.13 : st.hold.second; // (sheathed: just below the guard)
  if (!sheathed && g.sh.distanceTo(_ikG.copy(g.o).addScaledVector(g.y, s).sub(g.w)) > far) { // halving along the shaft toward the right hand
    let a = 0, c = s;
    for (let i = 0; i < 6; i++) { const m = (a + c) / 2; if (g.sh.distanceTo(_ikG.copy(g.o).addScaledVector(g.y, m).sub(g.w)) > far) c = m; else a = m; }
    s = a;
  }
  g.goal.copy(g.o).addScaledVector(g.y, s).sub(g.w);
  if (sheathed) { // keep the left hand and forearm visibly outside the draped poncho hem on the forward guard
    g.goal.x += 0.10;
    g.goal.z += 0.11;
    g.goal.y -= 0.02;
  }
  // still too far (a wind-up on the far side of him): the shoulder reaches for it
  const short = g.sh.distanceTo(g.goal) - far;
  if (short > 0 && B.shoulder_L) {
    rigXf(B.shoulder_L, _ikRoot, _ikQb); _ikU.subVectors(g.sh, _ikRoot); _ikV.subVectors(g.goal, _ikRoot);
    const len = _ikU.length() || 1; _ikN.crossVectors(_ikU, _ikV);
    if (_ikN.lengthSq() > 1e-8) turnInRig(B.shoulder_L, _ikN.normalize(), Math.min(0.6, short / len) * W);
  }
  const pole = sheathed ? _ikPole.set(1.0, -0.42, 0.18).normalize() : _ikPole.set(0.8, -0.8, -0.3).normalize();
  reach(R, 'upper_arm_L', 'forearm_L', 'hand_L', g.goal, pole, W);
  // the hand itself closes round the handle, part of the twist taken by the forearm
  rigXf(B.forearm_L, _ikU, _ikQb);
  _ikQa.copy(_ikQb).invert().multiply(g.ql); // the hand under the forearm as it stands
  const twist = Math.atan2(_ikQa.y, _ikQa.w) * 2 * 0.55; // (its turn about the forearm's length)
  B.forearm_L.quaternion.multiply(_ikQc.setFromAxisAngle(_ikY, twist * W));
  _ikQb.multiply(_ikQc); _ikQa.copy(_ikQb).invert().multiply(g.ql);
  if (W >= 1) B.hand_L.quaternion.copy(_ikQa); else B.hand_L.quaternion.slerp(_ikQa, W);
  R.gripS = s; // (where it holds right now)
}
const _la = { hp: new THREE.Vector3(), hq: new THREE.Quaternion(), wp: new THREE.Vector3(), wq: new THREE.Quaternion(), g: new THREE.Vector3() };
/**
 * Ensures the left arm stays naturally clear of the draped poncho hem in 1H combat stance and idle/movement
 * so it never appears missing or tucked inside the cloak from behind, side, or front camera angles.
 */
function leftArmPoise(model, R, t, dt, act, speed) {
  const U = model.userData, B = R.bones;
  if (!B.hips || !B.upper_arm_L || !B.forearm_L || !B.hand_L) return;
  const active = !U.riding && !R.ride?.out && act?.kind !== 'roll' && act?.kind !== 'swing' && (R.gripW ?? 0) < 0.85 && !(R.draw && classOf(U.gear.weapon)?.bow);
  R.leftPoiseW = THREE.MathUtils.clamp((R.leftPoiseW ?? 0) + (active ? dt * 6 : -dt * 8), 0, 1);
  const W = R.leftPoiseW * (1 - (R.gripW ?? 0));
  if (W <= 0.01) return;
  if (!R.armBase) holdArms(R, GRIP_BONES);
  const la = _la;
  rigXf(B.hips, la.hp, la.hq);
  rigXf(B.hand_L, la.wp, la.wq);
  const drawn1H = !!U.gear.drawn && classOf(U.gear.weapon)?.hands !== 2;
  const minX = la.hp.x + (drawn1H ? 0.34 : 0.31);
  const breath = Math.sin(t * 2.2) * 0.015;
  const stride = speed > 0.3 ? Math.sin((R.phase ?? 0) * Math.PI * 2) * Math.min(0.14, speed * 0.025) : 0;
  if (drawn1H) {
    // Natural martial off-hand poise: left forearm forward-outward, clearly visible past the cloak
    la.g.set(
      Math.max(la.wp.x, minX),
      THREE.MathUtils.clamp(la.wp.y, la.hp.y - 0.02, la.hp.y + 0.16) + breath,
      Math.max(la.wp.z, la.hp.z + 0.20) + stride
    );
  } else {
    // Relaxed stance/locomotion: only nudge outward if the hand is tucked under the poncho
    if (la.wp.x >= minX && la.wp.z >= la.hp.z - 0.06) return;
    la.g.set(Math.max(la.wp.x, minX), la.wp.y + breath * 0.5, Math.max(la.wp.z, la.hp.z + 0.04) + stride);
  }
  reach(R, 'upper_arm_L', 'forearm_L', 'hand_L', la.g, _ikPole.set(1.0, -0.45, -0.15).normalize(), W * (drawn1H ? 0.72 : 0.55));
}
const _ikGrip = { o: new THREE.Vector3(), q: new THREE.Quaternion(), y: new THREE.Vector3(), ql: new THREE.Quaternion(), w: new THREE.Vector3(), sh: new THREE.Vector3(), goal: new THREE.Vector3() };
/** Rotate bone b about an axis of the rig's frame, on top of its current pose. */
function turnInRig(b, axis, angle) {
  if (!b?.parent || !angle) return;
  rigXf(b.parent, _ikT, _ikQp);
  b.quaternion.premultiply(_ikQb.copy(_ikQp).invert().multiply(_ikQa.setFromAxisAngle(axis, angle)).multiply(_ikQp));
}
// Kneeling to strike a light: the left foot planted ahead, the right knee on the ground, leaning in, both hands down at the
// kindling. On top of the Idle clip (w: 0 standing .. 1 down, eased by world/Campfires.ts); lengths in the rig's frame (+X his
// left, +Y up, +Z forward), feet from where the clip has them.
const KNEEL = { drop: 0.47, footL: [0.03, 0.0, 0.3], footR: [-0.02, 0.1, -0.3], lean: 42, hand: [0.09, -0.2, 0.56], elbow: [0.6, -0.3, -1] };
function kneelPose(R, t, w, striking) {
  const B = R.bones, hips = B.hips, D = Math.PI / 180; if (!hips) return;
  const base = R.kneelBase ??= {}, out = R.kneelOut ??= {}; // (as in ridePose: on a still clip our edit from the last frame is still on the bones)
  for (const n of RIDE_BONES) {
    const b = B[n]; if (!b) continue;
    const q = base[n] ??= b.quaternion.clone();
    if (out[n]?.equals(b.quaternion)) b.quaternion.copy(q); else q.copy(b.quaternion);
  }
  if (!out.hipsPos?.equals(hips.position)) (base.hipsPos ??= new THREE.Vector3()).copy(hips.position);
  hips.position.copy(base.hipsPos);
  if (w <= 0) { R.kneelOn = false; R.kneelOut = {}; return; }
  R.kneelOn = true;
  const e = w * w * (3 - 2 * w);
  R.rideFeet ??= ['foot_L', 'foot_R'].map(n => B[n] ? restRig(R, n) : null);
  rigXf(B.foot_L, _rgC[0], _ikQa); rigXf(B.foot_R, _rgC[1], _ikQa); // (where the clip has the feet, before the hips sink)
  hips.position.y -= KNEEL.drop * e; hips.position.z += 0.03 * e;
  for (let i = 0; i < 2; i++) {
    const side = i ? '_R' : '_L', F = i ? KNEEL.footR : KNEEL.footL;
    _ikG.copy(_rgC[i]); _ikG.x += F[0] * e; _ikG.y += F[1] * e; _ikG.z += F[2] * e;
    const qShin = reach(R, 'thigh' + side, 'shin' + side, 'foot' + side, _ikG, _ikPole.set(i ? -0.1 : 0.25, i ? -0.5 : 0.35, 1).normalize()), foot = B['foot' + side], rest = R.rideFeet[i];
    if (qShin && foot && rest) { // the front foot flat, the back one on its toes
      _ikQa.setFromAxisAngle(_ikX, (i ? 62 : 0) * e * D).multiply(rest);
      foot.quaternion.copy(_ikQd.copy(qShin).invert().multiply(_ikQa));
    }
  }
  const lean = KNEEL.lean * e * D;
  for (const n of ['spine', 'chest']) turnInRig(B[n], _ikX, lean / 2);
  turnInRig(B.head, _ikX, -lean * 0.45);
  for (let i = 0; i < 2; i++) { // the hands in at the kindling; flint on steel, the right striking down past the left
    const sx = i ? -1 : 1, side = i ? '_R' : '_L', hit = striking && i ? Math.abs(Math.sin(t * 13)) * 0.09 : 0;
    _ikG.set(KNEEL.hand[0] * sx, KNEEL.hand[1] + (i ? 0.06 : 0) + hit, KNEEL.hand[2]).add(hips.position);
    reach(R, 'upper_arm' + side, 'forearm' + side, 'hand' + side, _ikG, _ikPole.fromArray(KNEEL.elbow).setX(KNEEL.elbow[0] * sx).normalize(), e);
  }
  for (const n of RIDE_BONES) if (B[n]) (out[n] ??= new THREE.Quaternion()).copy(B[n].quaternion);
  (out.hipsPos ??= new THREE.Vector3()).copy(hips.position);
}
const RIDE_BONES = ['hips', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R', 'spine', 'chest', 'head', 'upper_arm_L', 'forearm_L', 'upper_arm_R', 'forearm_R'];
function ridePose(R, dt = 0) {
  const S = R.ride, B = R.bones, D = Math.PI / 180, hips = B.hips; if (!hips) return;
  // start from the clip's own pose: the mixer only rewrites a bone when its blended value changes, so on a still clip
  // our edit from the last frame is still on it (and the lean would pile up). R.rideBase keeps the clip's values.
  const base = R.rideBase ??= {}, out = R.rideOut ??= {};
  for (const n of RIDE_BONES) {
    const b = B[n]; if (!b) continue;
    const q = base[n] ??= b.quaternion.clone();
    if (out[n]?.equals(b.quaternion)) b.quaternion.copy(q); else q.copy(b.quaternion);
  }
  if (!out.hipsPos?.equals(hips.position)) (base.hipsPos ??= new THREE.Vector3()).copy(hips.position);
  if (S?.out && (S.w = (S.w ?? 1) - dt / RIDE_OUT) <= 0) { // let go: the clip's pose is back
    for (const n of RIDE_BONES) if (B[n] && base[n]) B[n].quaternion.copy(base[n]);
    hips.position.copy(base.hipsPos); R.rideOut = {}; R.ride = null; R.rideArmQ = null; return;
  }
  if (S?.out) S.armW ??= THREE.MathUtils.lerp(R.weights?.Idle ?? 0, S.handW ?? 0, S.handK ?? 0);
  if (S?.out && S.armW) { // letting go with the hands on the reins: where the clip has them now (the hands go there before the arms are handed back)
    hips.position.copy(base.hipsPos);
    for (let i = 0; i < 2; i++) { const h = B[i ? 'hand_R' : 'hand_L']; if (h) { rigXf(h, _rgC[i], _ikQa); _rgC[i].sub(base.hipsPos); } }
  }
  // the seat: where the hips are in the Idle clip, upright (read once per rig)
  R.rideHips ??= new THREE.Vector3().fromArray(R.actions.Idle?.getClip().tracks.find(t => t.name === 'hips.position')?.values ?? hips.position.toArray());
  hips.position.copy(R.rideHips); hips.quaternion.copy(R.rest.hips);
  const pitch = S?.pitch ?? 0, roll = S?.roll ?? 0;
  if (pitch || roll) { turnInRig(hips, _ikX, pitch * 0.35); turnInRig(hips, _ikZ, roll * 0.3); } // (before the legs: the hip joints move with the pelvis)
  R.rideFeet ??= ['foot_L', 'foot_R'].map(n => B[n] ? restRig(R, n) : null); // the feet flat, as in the bind pose
  for (let i = 0; i < 2; i++) { // legs: into the stirrups
    const sx = i ? -1 : 1, side = i ? '_R' : '_L';
    if (S?.feet?.[i]) _ikG.copy(S.feet[i]); else _ikG.fromArray(RIDE.foot).setX(RIDE.foot[0] * sx);
    _ikG.add(hips.position);
    const out_ = S?.knee?.[i] ?? 1; // (knee forward over a planted foot, out round the barrel in the saddle)
    const qShin = reach(R, 'thigh' + side, 'shin' + side, 'foot' + side, _ikG, _ikPole.set(THREE.MathUtils.lerp(0.15, RIDE.knee[0], out_) * sx, RIDE.knee[1], RIDE.knee[2]).normalize());
    const foot = B['foot' + side], rest = R.rideFeet[i];
    if (qShin && foot && rest) { // heel down, toes out, whatever the shin does
      _ikQa.setFromAxisAngle(_ikY, sx * RIDE.toeOut * (0.4 + 0.6 * out_) * D).multiply(_ikQc.setFromAxisAngle(_ikX, (-RIDE.heelDown * out_ + (S?.point?.[i] ?? 0)) * D)).multiply(rest);
      foot.quaternion.copy(_ikQd.copy(qShin).invert().multiply(_ikQa));
    }
  }
  // upper body: lean into the pace (the head stays level, eyes ahead) and turn toward a cut (twist, + = left)
  const lean = (S?.lean ?? 0) * RIDE.lean * D, twist = S?.twist ?? 0;
  for (const n of ['spine', 'chest']) { turnInRig(B[n], _ikX, lean / 2 + pitch * 0.33); turnInRig(B[n], _ikY, twist * 0.42); turnInRig(B[n], _ikZ, roll * 0.35); }
  turnInRig(B.head, _ikX, -lean * 0.8 - pitch * 0.6); turnInRig(B.head, _ikY, twist * 0.15); turnInRig(B.head, _ikZ, -roll * 0.6);
  // hands on the reins when the clip isn't using them
  const handK = S?.handK ?? 0; let w = THREE.MathUtils.lerp(R.weights?.Idle ?? 0, S?.handW ?? 0, handK);
  if (S?.out) w = S.armW; // (letting go: as they were at the start of it)
  if (w > 0.01) {
    const k = S?.lean ?? 0;
    for (let i = 0; i < 2; i++) {
      const sx = i ? -1 : 1, side = i ? '_R' : '_L';
      _ikG.fromArray(RIDE.hand).lerp(_ikEnd.fromArray(RIDE.handGallop), k).setX(THREE.MathUtils.lerp(RIDE.hand[0], RIDE.handGallop[0], k) * sx).add(hips.position);
      if (handK > 0 && S.hand) _ikG.lerp(_rgT.copy(S.hand[i]).add(hips.position), handK); // (on the saddle, reaching for it)
      if (S?.out) _ikG.lerp(_rgT.copy(_rgC[i]).add(hips.position), THREE.MathUtils.smoothstep(1 - S.w, 0, 1));
      reach(R, 'upper_arm' + side, 'forearm' + side, 'hand' + side, _ikG, _ikPole.fromArray(RIDE.elbow).setX(RIDE.elbow[0] * sx).normalize(), w);
    }
  }
  const bw = S?.w ?? 1;
  if (bw < 1) { // part of the way between the clip's pose and this one (eased, so the blend starts and ends gently)
    const e = bw * bw * (3 - 2 * bw);
    // (each end keeps its sign from frame to frame, and the one barely showing goes the near way: a slerp's own shortest way flips, and whips a limb round, as a moving clip passes half a turn from this pose)
    const Lc = R.rideC ??= {}, Lq = R.rideQ ??= {};
    for (const n of RIDE_BONES) {
      const c = B[n]?.quaternion, q = base[n]; if (!c || !q) continue;
      const eb = S.out && S.armW && ARM_BONES.has(n) ? THREE.MathUtils.smoothstep(bw, 0, 0.35) : e; // (the arms last, the hands already where the clip has them)
      const lc = Lc[n] ??= c.clone(), lq = Lq[n] ??= q.clone();
      let sc = c.dot(lc) < 0 ? -1 : 1, sq = q.dot(lq) < 0 ? -1 : 1;
      if (q.dot(c) * sc * sq < 0) { if (eb < 0.12) sc = -sc; else if (eb > 0.88) sq = -sq; }
      lc.set(c.x * sc, c.y * sc, c.z * sc, c.w * sc); lq.set(q.x * sq, q.y * sq, q.z * sq, q.w * sq);
      c.set(lq.x * (1 - eb) + lc.x * eb, lq.y * (1 - eb) + lc.y * eb, lq.z * (1 - eb) + lc.z * eb, lq.w * (1 - eb) + lc.w * eb).normalize();
    }
    hips.position.lerpVectors(base.hipsPos, hips.position, e);
  }
  // getting on or off, however the blends above run, the arms cannot whip: every arm joint turns at most so far in a frame (not in the saddle's own cuts)
  if (S) {
    R.rideHold = bw < 1 || handK > 0 || S.out ? RIDE_ARM_HOLD : Math.max(0, (R.rideHold ?? 0) - dt);
    const A = R.rideArmQ ??= {}, lim = dt * RIDE_ARM_TURN;
    for (const n of ARM_BONES) { const c = B[n]?.quaternion; if (!c) continue; if (A[n] && R.rideHold > 0) c.copy(A[n].rotateTowards(c, lim)); (A[n] ??= c.clone()).copy(c); }
  }
  for (const n of RIDE_BONES) if (B[n]) (out[n] ??= new THREE.Quaternion()).copy(B[n].quaternion);
  (out.hipsPos ??= new THREE.Vector3()).copy(hips.position);
}
// Climbing (walls, rocks and steep ground) has no clip. player/Climbing.ts (ClimbBody) finds the face in front of the body
// and where each hand and foot holds on it, in the world: a planted hand or foot stays where it is while the body moves
// past it, then lets go, swings to its next hold and plants again, opposite hand and foot together, the cycle advancing
// with the distance climbed (so nothing slides, climbing down or sideways included). Here the limbs are put on those
// holds by two-bone IK (reach): a hand palm to the face with its fingers up it (on a ledge's top, flat on it), a foot
// toes in to the face; each so that the point of it nearest the face just touches it (the hand's and foot's own
// vertices: measureClimb). The torso is kept off the face: its points that reach furthest forward (belly, chest, hat
// brim, measured once per model) are checked against the face at their height, and the hips are moved out as far as
// the worst of them needs. Blended in and out over the Idle clip (R.climbW); after letting go the last holds are kept in
// the rig's frame while it eases out. C: the ClimbBody, or null once off the wall.
const CLIMB_BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'shoulder_L', 'shoulder_R', 'upper_arm_L', 'forearm_L', 'hand_L', 'upper_arm_R', 'forearm_R', 'hand_R', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];
const CLIMB_LIMBS = [['upper_arm_L', 'forearm_L', 'hand_L'], ['upper_arm_R', 'forearm_R', 'hand_R'], ['thigh_L', 'shin_L', 'foot_L'], ['thigh_R', 'shin_R', 'foot_R']];
const FRONT_BONES = ['hips', 'spine', 'chest', 'neck', 'head'];
// the elbows point down, out and away from the face; the knees out to the sides and a little away from it (in toward it they went into the rock)
const CLIMB_POLE = { elbow: [0.7, -0.9, -0.55], elbow2: [0.3, -0.7, -1], knee: [0.9, -0.15, -0.4], knee2: [0.55, -0.35, -0.75] };
const CLIMB_GAP = 0.04;   // m the torso (and the hat's brim) is kept off the face
const HAND_GAP = 0.004, FOOT_GAP = 0.006; // m the nearest point of a hand or foot is off what it holds
const HAND_SWEEP = 48;    // points of the whole hand checked a frame (measureClimb pools)
const KNEE_GAP = 0.07;    // m a knee joint keeps off the face (its kneecap is in front of it)
const ELBOW_GAP = 0.06;   // m an elbow joint keeps off the face (the face where it is: rough rock bulges out beside the body)
/**
 * What climbPose needs to know of a model, read once from its bind pose: the torso's points that reach furthest forward
 * and to the sides (belly, chest, the poncho's front, the hat's brim), and each hand's outermost points. Each is a vertex
 * as the GPU skins it: its bones, weights and place in each bone's frame (the scan's hands are skinned in part to the
 * forearm and to the thigh they hang beside: taken as moving with the hand alone, its points were off by 5-9 cm). The
 * torso's are vertices skinned to the torso alone (climbPose checks them before the arms are posed).
 * @param {THREE.Object3D} scene the loaded model
 * @returns {{ front: { inf: [string, number, THREE.Vector3][], low: boolean }[], hands: { inf: [string, number, THREE.Vector3][], ph: THREE.Vector3 | null }[][], pools: { inf: [string, number, THREE.Vector3][] }[][], handBones: string[][] } | null}
 */
function measureClimb(scene) {
  const rig = scene.getObjectByName('hips')?.parent; if (!rig) return null;
  scene.updateMatrixWorld(true);
  const toRig = new THREE.Matrix4().copy(rig.matrixWorld).invert(), TORSO = new Set([...FRONT_BONES, 'back', 'shoulder_L', 'shoulder_R']);
  const groups = [{ ok: TORSO, main: FRONT_BONES }, { ok: null, main: ['hand_L', 'forearm_L'] }, { ok: null, main: ['hand_R', 'forearm_R'] }];
  const cand = groups.map(() => []), v = new THREE.Vector3(), vb = new THREE.Vector3();
  scene.traverse(o => {
    if (!o.isSkinnedMesh || !o.geometry.attributes.skinIndex || /outline|lod/i.test(o.name)) return; // (the outline shell and the far body: the same skin again)
    o.skeleton.update();
    const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight, bones = o.skeleton.bones, pa = o.geometry.attributes.position;
    for (let i = 0; i < si.count; i++) {
      const inf = []; let top = null, tw = 0;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w < 0.005) continue; const j = si.getComponent(i, k), b = bones[j]; inf.push([b, w, j]); if (w > tw) { tw = w; top = b.name; } }
      const g = groups.findIndex(G => G.main.includes(top) && (!G.ok || inf.every(([b]) => G.ok.has(b.name))));
      if (g < 0) continue;
      o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld);
      const sum = inf.reduce((s, x) => s + x[1], 0);
      // each bone's own place for the vertex, as the GPU skins it (bind pose: bindMatrix, then the bone's inverse: right
      // whatever pose the model loads in)
      vb.fromBufferAttribute(pa, i).applyMatrix4(o.bindMatrix);
      cand[g].push({ wp: v.clone(), rp: v.clone().applyMatrix4(toRig), inf: inf.map(([b, w, j]) => [b.name, w / sum, vb.clone().applyMatrix4(o.skeleton.boneInverses[j])]) });
    }
  });
  const front = []; // the front half (rig +Z forward) and sides of the torso
  for (let a = -2; a <= 2; a++) for (let e = -1; e <= 1; e++) {
    const d = new THREE.Vector3(Math.sin(a * 0.55) * Math.cos(e * 0.7), Math.sin(e * 0.7), Math.cos(a * 0.55) * Math.cos(e * 0.7));
    for (const n of FRONT_BONES) { let best = null, bd = -Infinity; for (const c of cand[0]) if (c.inf.some(x => x[0] === n && x[1] >= 0.5)) { const s = c.rp.dot(d); if (s > bd) { bd = s; best = c; } } if (best && !front.includes(best)) front.push(best); }
  }
  const hands = [1, 2].map(g => { // the hand's and the wrist's vertices that reach furthest out of the palm, straight out and leaning every way (a hundred at most)
    const name = groups[g].main[0], hb = scene.getObjectByName(name), toHand = new THREE.Matrix4().copy(hb.matrixWorld).invert(), s = g === 1 ? -1 : 1; // (the palm faces -X of the left hand's bone, +X of the right's)
    const list = cand[g].map(c => [c, c.wp.clone().applyMatrix4(toHand)]), out = new Set(), d = new THREE.Vector3();
    // (the last three: straight into a wall as climbPose turns the hand on it, fingers curled 0.4 over the hold)
    for (const [dx, dy, dz, n] of [[s, 0, 0, 14], [s, 0.7, 0, 14], [s, -0.7, 0, 14], [s, 0, 0.7, 14], [s, 0, -0.7, 14], [0, 1, 0, 14], [s * 0.5, 1, 0, 14], [s * 0.928, 0.371, 0, 24], [s * 0.85, 0.37, 0.37, 10], [s * 0.85, 0.37, -0.37, 10]]) {
      d.set(dx, dy, dz).normalize(); list.sort((a, b) => b[1].dot(d) - a[1].dot(d));
      for (let k = 0; k < n && k < list.length; k++) out.add(list[k][0]);
    }
    // the whole hand and the wrist, for climbPose to sweep a few at a time: which point of a hand reaches furthest into a
    // wall depends on the pose (the scan's palm is skinned in part to the forearm, the hips and the thigh, so a bent wrist
    // or a raised knee moves it), and the right hand's palm went 6-12 cm in where none of the points above were. Only
    // points the hand and forearm carry (70% and more): no placing of the hand moves the rest out of the face.
    const sc = new THREE.Vector3().setFromMatrixScale(hb.matrixWorld).x, [hn, fn] = groups[g].main;
    const pool = list.filter(([c, hp]) => { let a = 0, top = null, tw = 0; for (const [n, w] of c.inf) { if (n === hn || n === fn) a += w; if (w > tw) { tw = w; top = n; } } return a >= 0.7 && (top === hn || hp.length() * sc < 0.1); }).map(([c]) => ({ inf: c.inf }));
    return { pts: [...out].map(c => ({ inf: c.inf, ph: c.wp.clone().applyMatrix4(toHand) })), pool }; // (ph: where it is in the hand's frame at rest, for a first guess)
  });
  if (!front.length || hands.some(h => !h.pts.length)) return null;
  const pts = hands.map(h => h.pts);
  return { front: front.map(c => ({ inf: c.inf, low: c.inf.some(x => x[0] === 'hips' && x[1] >= 0.5) })), hands: pts, pools: hands.map(h => h.pool), handBones: hands.map(h => [...new Set([...h.pts, ...h.pool].flatMap(V => V.inf.map(x => x[0])))]) };
}
/** A measured vertex where it is now, in the rig's frame: its bones' weighted places (P / Q: each bone's place and turn in the rig's frame, by name). */
function climbVert(inf, P, Q, out) {
  let x = 0, y = 0, z = 0;
  for (let k = 0; k < inf.length; k++) { // (each bone's turn applied to the point, written out: this runs a few hundred times a frame)
    const e = inf[k], q = Q[e[0]], c = P[e[0]], w = e[1], p = e[2], qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    const tx = 2 * (qy * p.z - qz * p.y), ty = 2 * (qz * p.x - qx * p.z), tz = 2 * (qx * p.y - qy * p.x);
    x += (p.x + qw * tx + qy * tz - qz * ty + c.x) * w; y += (p.y + qw * ty + qz * tx - qx * tz + c.y) * w; z += (p.z + qw * tz + qx * ty - qy * tx + c.z) * w;
  }
  return out.set(x, y, z);
}
const CLIMB_TORSO = [...FRONT_BONES, 'back', 'shoulder_L', 'shoulder_R'];
/** Where each torso bone is now, in the rig's frame (for climbVert). */
function climbTorso(B) { for (const n of CLIMB_TORSO) { const b = B[n]; if (b) rigXf(b, _cbp[n] ??= new THREE.Vector3(), _cbq[n] ??= new THREE.Quaternion()); } }
const _cq = new THREE.Quaternion(), _cq2 = new THREE.Quaternion(), _cm3 = new THREE.Matrix4(), _cw = new THREE.Vector3(), _cp = new THREE.Vector3(); // (and _cx, _cy, _cz: carrySpots')
const _cbp = {}, _cbq = {};
/** How far a point of the rig (rig frame, climbPose's _gM) is off the real surface in front of it, in m (ClimbBody.gap). */
function climbGap(C, p) { return C.gap(_cgw.copy(p).applyMatrix4(_gM)); }
const _cgw = new THREE.Vector3();
/** The face's distance in front of the rig at height y (rig frame: +Z toward the face), from the samples; Infinity where none. x: which side, for the samples beside the middle. */
function climbFaceZ(S, x, y) {
  let lo = -1, hi = -1;
  for (let k = 0; k < CLIMB_COL_H.length; k++) {
    if (!S.colOk[k] || CLIMB_COL_X[k] !== 0) continue;
    const ky = S.col[k].y;
    if (ky <= y && (lo < 0 || ky > S.col[lo].y)) lo = k;
    if (ky > y && (hi < 0 || ky < S.col[hi].y)) hi = k;
  }
  let z = lo < 0 && hi < 0 ? Infinity : lo < 0 ? S.col[hi].z : hi < 0 ? S.col[lo].z : S.col[lo].z + (S.col[hi].z - S.col[lo].z) * (y - S.col[lo].y) / (S.col[hi].y - S.col[lo].y);
  for (let k = 0; k < CLIMB_COL_H.length; k++) if (S.colOk[k] && CLIMB_COL_X[k] && CLIMB_COL_X[k] * x > 0 && Math.abs(S.col[k].y - y) < 0.3) z = Math.min(z, S.col[k].z);
  return z;
}
function climbPose(model, R, t, dt, C) {
  const B = R.bones, hips = B.hips; if (!hips || !R.climb) return;
  const S = R.climbS ??= { base: {}, out: {}, goal: [0, 1, 2, 3].map(() => new THREE.Vector3()), gn: [0, 1, 2, 3].map(() => new THREE.Vector3()), kind: [0, 0, 0, 0],
    col: CLIMB_COL_H.map(() => new THREE.Vector3()), colOk: CLIMB_COL_H.map(() => false), push: 0, ok: false, ph: 0, dx: 0, dy: 1, mode: 'climb', k: 0,
    deep: [0, 1].map(() => new Array(16).fill(null)), deepAt: [0, 0], sweep: [0, 0] };
  R.climbW = THREE.MathUtils.clamp((R.climbW ?? 0) + (C ? dt * 10 : -dt * 4), 0, 1); // (on quickly: each limb starts from where it was, ClimbBody.begin; off after the body has cleared the face, Player CLIMB_OUT)
  // start from the clip's own pose (the mixer only rewrites a bone whose blended value changed: see ridePose)
  const base = S.base, out = S.out;
  for (const n of CLIMB_BONES) {
    const b = B[n]; if (!b) continue;
    const q = base[n] ??= b.quaternion.clone();
    if (out[n]?.equals(b.quaternion)) b.quaternion.copy(q); else q.copy(b.quaternion);
  }
  if (out.hipsPos?.equals(hips.position)) hips.position.copy(base.hipsPos); else (base.hipsPos ??= new THREE.Vector3()).copy(hips.position);
  if (R.climbW <= 0) { S.out = {}; S.ok = false; S.push = 0; return; } // off the wall: the clip's pose is back
  // the rig's frame in the world, and back (as feetIK)
  model.updateMatrix(); _gM.copy(model.matrix); if (model.parent) _gM.premultiply(model.parent.matrixWorld);
  for (const o of R.chain) { o.updateMatrix(); _gM.multiply(o.matrix); }
  _gMi.copy(_gM).invert(); _g3.setFromMatrix4(_gMi);
  const unit = _gv.setFromMatrixColumn(_gM, 1).length() || 1, iu = 1 / unit;
  if (C) { // the holds and the face, into the rig's frame (and kept there for easing out after letting go)
    for (let i = 0; i < 4; i++) { const L = C.limbs[i]; S.goal[i].copy(L.cur).applyMatrix4(_gMi); S.gn[i].copy(L.n).applyMatrix3(_g3).normalize(); S.kind[i] = L.kind; }
    for (let k = 0; k < CLIMB_COL_H.length; k++) { S.colOk[k] = C.hit[k]; if (C.hit[k]) S.col[k].copy(C.col[k]).applyMatrix4(_gMi); }
    S.ph = C.ph; S.dx = C.dx; S.dy = C.dy; S.mode = C.mode; S.k = C.k; S.ok = true;
  }
  if (!S.ok) return;
  const w = R.climbW * R.climbW * (3 - 2 * R.climbW), TAU = Math.PI * 2, M = R.climb;
  // the body: knees bent a little, swaying toward the hand that holds as the other reaches, rising with each pull; the
  // chest kept back from the face, the eyes on where you are going (the hat's brim lifts with them)
  const sway = Math.sin(S.ph * TAU) * 0.05, bob = -0.03 * Math.cos(S.ph * TAU * 2), mantle = S.mode === 'mantle' ? THREE.MathUtils.smoothstep(S.k, 0.35, 0.6) * (1 - THREE.MathUtils.smoothstep(S.k, 0.8, 1)) : 0;
  hips.position.x += sway * w * iu; hips.position.y += (bob - 0.1) * w * iu; turnInRig(hips, _ikY, -sway * 2.5 * w); // (the hips toward the hand that holds, turned a little toward the one that reaches)
  turnInRig(B.spine, _ikX, (-0.05 + 0.35 * mantle) * w); turnInRig(B.chest, _ikX, (-0.05 + 0.25 * mantle) * w); turnInRig(B.chest, _ikZ, -sway * 2 * w);
  turnInRig(B.head, _ikX, (-0.32 * Math.max(0, S.dy) + 0.3 * Math.max(0, -S.dy) - 0.1 - 0.2 * mantle) * w); turnInRig(B.head, _ikY, 0.45 * S.dx * w);
  // the torso off the face: the hips in close, the chest and head leaned back from them as far as the chest and the
  // hat's brim need, and the whole body out as far as anything still needs (out at once, back in slowly)
  let low = 0, high = 0;
  climbTorso(B);
  for (const F of M.front) {
    climbVert(F.inf, _cbp, _cbq, _cp);
    const z = climbFaceZ(S, _cp.x, _cp.y); if (z === Infinity) continue;
    const nd = CLIMB_GAP * iu - (z - _cp.z); if (F.low) low = Math.max(low, nd); else high = Math.max(high, nd);
  }
  const lean = THREE.MathUtils.clamp((high - low) / (0.8 * iu), 0, 0.3);
  S.lean = lean > (S.lean ?? 0) ? lean : S.lean + (lean - S.lean) * Math.min(1, dt * 4);
  if (S.lean > 1e-3) { turnInRig(B.spine, _ikX, -S.lean * w); climbTorso(B); }
  let need = 0;
  for (const F of M.front) { climbVert(F.inf, _cbp, _cbq, _cp); const z = climbFaceZ(S, _cp.x, _cp.y); if (z !== Infinity) need = Math.max(need, CLIMB_GAP * iu - (z - _cp.z)); }
  S.push = need > S.push ? need : S.push + (need - S.push) * Math.min(1, dt * 5);
  hips.position.z -= S.push * w;
  // the limbs on their holds
  _gUp.set(0, 1, 0).applyMatrix3(_g3).normalize(); // (world up in the rig's frame)
  for (let j = 0; j < 4; j++) { // (the legs first: some of the hand's vertices are skinned to the thigh)
    const i = (j + 2) % 4, [up, low, end] = CLIMB_LIMBS[i], hand = i < 2, sx = i % 2 ? -1 : 1, g = S.goal[i], gn = S.gn[i];
    if (hand) {
      // the hand: palm to what it holds; fingers up the face (on a ledge's top: away from him, over it)
      const top = gn.y > 0.7;
      _cy.set(0, top ? 0 : 1, top ? 1 : 0).addScaledVector(gn, top ? -gn.z : -gn.y).normalize().addScaledVector(gn, top ? 0 : -0.4).normalize(); // (on the face the fingers curl over the hold: the wrist and forearm stand off it)
      _cx.copy(gn).multiplyScalar(sx); // (the palm faces +X of the right hand's bone, -X of the left's: either way, into what it holds)
      _cz.crossVectors(_cx, _cy); _cx.crossVectors(_cy, _cz).normalize(); _cz.normalize();
      _cq.setFromRotationMatrix(_cm3.makeBasis(_cx, _cy, _cz));
      const palm = sx > 0 ? PALM_L : PALM_R, H = M.hands[i]; let lo = Infinity;
      _cw.copy(palm).applyQuaternion(_cq); const pd = _cw.dot(gn);
      for (const V of H) lo = Math.min(lo, _cp.copy(V.ph).applyQuaternion(_cq).dot(gn) - pd); // (a first guess: as if it all moved with the hand)
      const hoff = S.hoff ??= [0, 0]; // (what the skinned hand was off by last frame: the first guess starts from it, and one pass is mostly enough)
      _ikG.copy(g).sub(_cw).addScaledVector(gn, HAND_GAP * iu - lo + hoff[i]); // (the wrist: the palm's middle over the hold, its nearest point just off it)
      const sh = B[sx > 0 ? 'shoulder_L' : 'shoulder_R'], hb = B[end];
      let pole = CLIMB_POLE.elbow;
      if (C) { // the elbow as it would be: in the rock (a bulge beside him), it points further away from the face
        reach(R, up, low, end, _ikG, _ikPole.set(pole[0] * sx, pole[1], pole[2]).normalize(), w); rigXf(B[low], _cp, _cq2);
        if (climbGap(C, _cp) < ELBOW_GAP) pole = CLIMB_POLE.elbow2;
      }
      for (let it = 0; it < 3; it++) {
        rigXf(B[up], _cp, _cq2);
        const short = _cp.distanceTo(_ikG) - (B[low].position.length() + hb.position.length()) * 0.98;
        if (short > 0 && sh) { // out of reach: the shoulder goes up and out after it (as gripPose)
          rigXf(sh, _ikRoot, _ikQb); _ikU.subVectors(_cp, _ikRoot); _ikV.subVectors(_ikG, _ikRoot); _ikN.crossVectors(_ikU, _ikV);
          if (_ikN.lengthSq() > 1e-8) turnInRig(sh, _ikN.normalize(), Math.min(0.5, short / (_ikU.length() || 1)) * w);
        }
        reach(R, up, low, end, _ikG, _ikPole.set(pole[0] * sx, pole[1], pole[2]).normalize(), w);
        rigXf(B[low], _cbp[low] ??= new THREE.Vector3(), _cbq[low] ??= new THREE.Quaternion());
        _cq2.copy(_cbq[low]).invert().multiply(_cq); if (w >= 1) hb.quaternion.copy(_cq2); else hb.quaternion.slerp(_cq2, w);
        if (it === 2 || !C) break;
        // the hand as it is skinned (part of it follows the forearm and the thigh): once more, out or in by what it is off
        for (const n of M.handBones[i]) if (B[n]) rigXf(B[n], _cbp[n] ??= new THREE.Vector3(), _cbq[n] ??= new THREE.Quaternion());
        let m = Infinity; for (const V of H) m = Math.min(m, climbVert(V.inf, _cbp, _cbq, _cp).sub(g).dot(gn));
        // and the rest of the hand, HAND_SWEEP points a frame (all of it in about ten): any as near the face as the
        // nearest so far is kept in a short list checked every pass from then on
        const E = S.deep[i], Pl = M.pools[i]; for (const V of E) if (V) m = Math.min(m, climbVert(V.inf, _cbp, _cbq, _cp).sub(g).dot(gn));
        if (it === 0 && Pl.length) for (let k = 0; k < HAND_SWEEP; k++) {
          const V = Pl[S.sweep[i] = (S.sweep[i] + 1) % Pl.length], e = climbVert(V.inf, _cbp, _cbq, _cp).sub(g).dot(gn);
          if (e < m + 0.01 * iu && !E.includes(V)) E[S.deepAt[i] = (S.deepAt[i] + 1) % E.length] = V;
          m = Math.min(m, e);
        }
        const err = HAND_GAP * iu - m; if (!Number.isFinite(err)) break;
        rigXf(hb, _cp, _cq2); if (_cp.distanceTo(_ikG) < 0.01 * iu) hoff[i] = THREE.MathUtils.clamp(hoff[i] + err, -0.15 * iu, 0.15 * iu); // (only from a hand that got where it was sent: one out of reach would wind it up)
        if (Math.abs(err) < 0.003 * iu) break;
        _ikG.addScaledVector(gn, err);
      }
    } else {
      // the foot: toes in to the face and a little down (on a top, flat on it); its nearest point just off the face
      const rest = (R.rideFeet ??= ['foot_L', 'foot_R'].map(n => B[n] ? restRig(R, n) : null))[i - 2]; if (!rest || !R.feet) continue;
      const onTop = S.kind[i] === 2 || (S.mode === 'mantle' && S.k > 0.4 && S.kind[i] === 0); // (stepping over the top, ClimbBody.mantleLimb: the sole along it already, or the toes went into a slope's top as it landed)
      if (onTop) _cw.copy(gn); else _cw.copy(gn).multiplyScalar(0.4).add(_gUp).normalize(); // (on a top: the sole along the ground)
      _cq.setFromUnitVectors(_ikY, _cw).multiply(rest);
      let hi = -Infinity, best = null;
      for (const p of R.feet[i - 2]) { const d = -_cp.copy(p).applyQuaternion(_cq).dot(gn); if (d > hi) { hi = d; best = p; } }
      _ikG.copy(g).sub(_cp.copy(best).applyQuaternion(_cq)).addScaledVector(gn, FOOT_GAP * iu);
      const wl = C ? 1 : w; // (on at once: each foot starts from where it stands, ClimbBody.begin; the clip's feet went into a slope)
      let pole = CLIMB_POLE.knee;
      reach(R, up, low, end, _ikG, _ikPole.set(pole[0] * sx, pole[1], pole[2]).normalize(), wl);
      rigXf(B[low], _cp, _cq2);
      const kg = (climbFaceZ(S, _cp.x, _cp.y) - _cp.z) / iu, k1 = C ? Math.min(kg, climbGap(C, _cp)) : kg;
      if (k1 < KNEE_GAP) { // the knee would be in the face: further out and away from it (unless that is worse: back again)
        pole = CLIMB_POLE.knee2; reach(R, up, low, end, _ikG, _ikPole.set(pole[0] * sx, pole[1], pole[2]).normalize(), wl);
        rigXf(B[low], _cp, _cq2);
        const k2 = C ? Math.min((climbFaceZ(S, _cp.x, _cp.y) - _cp.z) / iu, climbGap(C, _cp)) : k1;
        if (k2 < k1) { pole = CLIMB_POLE.knee; reach(R, up, low, end, _ikG, _ikPole.set(pole[0] * sx, pole[1], pole[2]).normalize(), wl); rigXf(B[low], _cp, _cq2); }
      }
      const fb = B[end]; _cq2.invert().multiply(_cq);
      if (wl >= 1) fb.quaternion.copy(_cq2); else fb.quaternion.slerp(_cq2, wl);
      // standing on a top: no point of the sole under the ground where it is (a mountain's rounded top rises under the
      // toes; a leg a little short of its hold left the foot 12 cm in the slope), up out of it if one is
      if (C && onTop) for (let it = 0; it < 2; it++) {
        rigXf(fb, _cp, _cq2); let lo = Infinity;
        for (const p of R.feet[i - 2]) lo = Math.min(lo, C.below(_cgw.copy(p).applyQuaternion(_cq2).add(_cp).applyMatrix4(_gM)));
        if (!(lo < FOOT_GAP - 0.004)) break;
        _ikG.addScaledVector(_gUp, (FOOT_GAP - lo) * iu); reach(R, up, low, end, _ikG, _ikPole.set(pole[0] * sx, pole[1], pole[2]).normalize(), 1);
        rigXf(B[low], _cp, _cq2); fb.quaternion.copy(_cq2.invert().multiply(_cq));
      }
    }
  }
  for (const n of CLIMB_BONES) if (B[n]) (out[n] ??= new THREE.Quaternion()).copy(B[n].quaternion);
  (out.hipsPos ??= new THREE.Vector3()).copy(hips.position);
}
// Feet on the ground: foot placement for every human rig (they share one skeleton: hips, thigh / shin / foot _L / _R),
// run after the clips and every other pose. Each foot's lowest point (heel, ball or the sole's rim: measureFeet, read once per model
// from its skinned mesh in the bind pose) is put on the ground under it, as far off it as the clip has it off the floor:
// a planted foot on the ground, never in it (the sprint's planted foot dipped 10 cm below the floor, a run's lean and
// forward tip pushed the leading foot in), a swinging one as high over a slope as over flat ground. A planted foot tilts
// to the slope, and the hips sink as far as the lower foot's ground drops away so its leg can reach. Two-bone IK from the
// clip's own pose: the knee bends in its own plane, the foot keeps its angle to the world. Blended out in the air,
// rolling, swimming, climbing, riding and dead, and for a body not standing on the ground (seated, on a boat); only
// within FOOT.near m of the camera. main.ts fills in FOOT; a model takes part when its userData.feetIK is set.
/**
 * What the feet stand on. land: the terrain (heightAt, normalAt); floor(x, z, y): the highest floor or top a body with
 * its feet at y can step onto there (world/Places.js colliders.floorAt), -Infinity if none; view: the camera's position.
 * @type {{ land: { heightAt(x: number, z: number): number, normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3 } | null, floor: ((x: number, z: number, y: number) => number) | null, view: THREE.Vector3 | null, near: number }}
 */
export const FOOT = { land: null, floor: null, view: null, near: 28 };
/**
 * Heel strikes (audio/Foley.ts footsteps): `on(model, foot, speed)` as a foot of a model with feet on the ground (feetIK)
 * comes down in its clip, after being up (lowest point over STEP_LIFT[1] m, then under STEP_LIFT[0]): the clip's own
 * steps, so a footstep sounds where a foot lands at any pace. main.ts sets it.
 * @type {{ on: ((model: THREE.Object3D, foot: number, speed: number) => void) | null }}
 */
export const STEP = { on: null };
const STEP_LIFT = [0.025, 0.06];
const FOOT_LIFT = [0.02, 0.12];   // m: a foot this high off the floor in the clip starts / stops counting as planted (tilted to the slope)
const FOOT_TILT = Math.tan(0.61); // steepest slope a foot tilts to (35 degrees)
const FOOT_DROP = 0.36;           // m the hips may sink for the lower foot
const FOOT_OFF = 0.3;             // m: a body whose feet origin is farther than this from the ground under it is not standing on it
const LEG_BONES = ['thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];
const _gM = new THREE.Matrix4(), _gMi = new THREE.Matrix4(), _g3 = new THREE.Matrix3(), _gRoot = new THREE.Vector3(), _gUp = new THREE.Vector3(), _gOff = new THREE.Vector3();
const _gH = [new THREE.Vector3(), new THREE.Vector3()], _gK = [new THREE.Vector3(), new THREE.Vector3()], _gA = [new THREE.Vector3(), new THREE.Vector3()];
const _gQh = [new THREE.Quaternion(), new THREE.Quaternion()], _gQk = [new THREE.Quaternion(), new THREE.Quaternion()], _gQf = [new THREE.Quaternion(), new THREE.Quaternion()];
const _gD = [0, 0], _gv = new THREE.Vector3(), _gw = new THREE.Vector3(), _gu = new THREE.Vector3(), _gn = new THREE.Vector3(), _gq = new THREE.Quaternion(), _gq2 = new THREE.Quaternion(), _gI = new THREE.Quaternion();
/**
 * The feet of a model standing in its bind pose (the human rigs: soles on the ground) or in `pose` (the horse: its
 * Idle), from the vertices skinned a third or more to each foot bone: the lowest point behind the ankle (heel) and ahead of it (ball) and eight round the rim of the sole
 * (a foot tilted or rolled to a slope comes down on its edge), in the foot bone's own frame. Read once per loaded model (a scanned body has some 1.5k such vertices; world/Horse.ts reads its
 * hooves the same way).
 * @param {THREE.Object3D} scene the loaded model (not a clone that has been animated)
 * @param {string[]} [names] the foot bones
 * @param {string} [top] the top bone of the skeleton (its parent is the rig's frame, whose +Z is forward)
 * @param {THREE.AnimationClip | null} [pose] a clip whose first frame it stands in (measured on a copy)
 * @returns {THREE.Vector3[][] | null} ten points per foot
 */
export function measureFeet(scene, names = ['foot_L', 'foot_R'], top = 'hips', pose = null) {
  if (pose) { scene = SkeletonUtils.clone(scene); new THREE.AnimationMixer(scene).clipAction(pose).play().getMixer().update(0); }
  const rig = scene.getObjectByName(top)?.parent, feet = names.map(n => scene.getObjectByName(n));
  if (!rig || feet.some(f => !f)) return null;
  scene.updateMatrixWorld(true);
  const toRig = new THREE.Matrix4().copy(rig.matrixWorld).invert(), pts = feet.map(() => []), v = new THREE.Vector3();
  scene.traverse(o => {
    if (!o.isSkinnedMesh || !o.geometry.attributes.skinIndex) return;
    o.skeleton.update(); // (the bone matrices applyBoneTransform reads)
    const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight, idx = feet.map(f => o.skeleton.bones.indexOf(f));
    for (let i = 0; i < si.count; i++) { // (a third of its weight or more: the horse's hind soles are skinned half to the shins)
      let s = -1; for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) >= 0.3) s = Math.max(s, idx.indexOf(si.getComponent(i, k)));
      if (s < 0) continue;
      o.getVertexPosition(i, v); pts[s].push(v.applyMatrix4(o.matrixWorld).clone());
    }
  });
  if (pts.some(p => !p.length)) return null;
  return feet.map((f, s) => {
    const ankle = new THREE.Vector3().setFromMatrixPosition(f.matrixWorld).applyMatrix4(toRig), toFoot = new THREE.Matrix4().copy(f.matrixWorld).invert();
    const r = pts[s].map(p => [p, p.clone().applyMatrix4(toRig)]), low = Math.min(...r.map(([, q]) => q.y)); // (rig +Z is forward)
    const most = (list, key) => list.reduce((a, b) => (key(b[1]) > key(a[1]) ? b : a)), sole = r.filter(([, q]) => q.y < low + 0.04); // (the sole: within 4 cm of its lowest point)
    const at = [r.filter(([, q]) => q.z <= ankle.z), r.filter(([, q]) => q.z > ankle.z)].filter(part => part.length).map(part => most(part, q => -q.y)); // (heel and ball)
    for (let k = 0; k < 8; k++) { const c = Math.cos(k * Math.PI / 4), sn = Math.sin(k * Math.PI / 4); at.push(most(sole, q => q.x * c + q.z * sn)); } // (its rim all round: a tilted or rolled foot comes down on it)
    return at.map(([p]) => p.clone().applyMatrix4(toFoot));
  });
}
/** Put back the clip's pose on the bones feetIK moved last frame, where the mixer has not rewritten them (see ridePose). */
function feetRestore(R) {
  const I = R.ik; if (!I?.applied) return;
  for (const n of LEG_BONES) { const b = R.bones[n]; if (b && I.out[n].equals(b.quaternion)) b.quaternion.copy(I.base[n]); }
  const hp = R.bones.hips.position; if (I.outHips.equals(hp)) hp.copy(I.baseHips);
  I.applied = false;
}
/**
 * Feet on the ground (see FOOT). After every other pose of the frame.
 * @param {THREE.Object3D} model @param {any} R its rig @param {number} dt @param {boolean} want standing or moving on its feet
 */
function feetIK(model, R, dt, want) {
  const B = R.bones, hips = B.hips, F = R.feet, L = FOOT.land; if (!F || !hips || !L || !FOOT.view) return;
  const I = R.ik ??= { w: 0, drop: 0, applied: false, base: {}, out: {}, baseHips: new THREE.Vector3(), outHips: new THREE.Vector3() };
  _gRoot.copy(model.position); if (model.parent) _gRoot.applyMatrix4(model.parent.matrixWorld); // the feet origin
  const far = Math.hypot(_gRoot.x - FOOT.view.x, _gRoot.z - FOOT.view.z) > FOOT.near;
  const g0 = far ? 0 : Math.max(L.heightAt(_gRoot.x, _gRoot.z), FOOT.floor ? FOOT.floor(_gRoot.x, _gRoot.z, _gRoot.y + 0.05) : -Infinity);
  if (far || Math.abs(_gRoot.y - g0) > FOOT_OFF) want = false;
  I.w = THREE.MathUtils.clamp(I.w + (want ? dt * 7 : -dt * 12), 0, 1);
  if (I.w <= 0 || far) { I.w = 0; I.drop = 0; return; }
  const w = I.w * I.w * (3 - 2 * I.w), D = THREE.MathUtils.smoothstep;
  R.flex ??= ['_L', '_R'].map(sd => (_gv.copy(_ikX).applyQuaternion(restRig(R, 'shin' + sd)).cross(_gw.copy(_ikY).applyQuaternion(restRig(R, 'thigh' + sd))).z < 0 ? 1 : -1));
  // the rig's frame (the hips' parent) in the world, and back
  model.updateMatrix(); _gM.copy(model.matrix); if (model.parent) _gM.premultiply(model.parent.matrixWorld);
  for (const o of R.chain) { o.updateMatrix(); _gM.multiply(o.matrix); }
  _gMi.copy(_gM).invert(); _g3.setFromMatrix4(_gMi);
  _gUp.set(0, 1, 0).applyMatrix3(_g3).normalize(); const unit = _gv.setFromMatrixColumn(_gM, 1).length(); // (world up in the rig's frame; m per rig unit)
  for (let i = 0; i < 2; i++) {
    const sd = i ? '_R' : '_L', foot = B['foot' + sd], c = F[i];
    rigXf(B['thigh' + sd], _gH[i], _gQh[i]); rigXf(B['shin' + sd], _gK[i], _gQk[i]); rigXf(foot, _gA[i], _gQf[i]);
    // how far the clip has the foot's lowest point off its floor (in the rig's frame: the body's lean into a turn and
    // tip forward at a run are no lift)
    let low = Infinity; for (const p of c) low = Math.min(low, _gv.copy(p).applyQuaternion(_gQf[i]).add(_gA[i]).y);
    const lift = Math.max(0, low * unit), plant = 1 - D(lift, FOOT_LIFT[0], FOOT_LIFT[1]);
    if (STEP.on) { // (a heel strike: down after being up)
      const dn = I.dn ??= [true, true];
      if (!dn[i] && lift < STEP_LIFT[0]) { dn[i] = true; if (I.w > 0.5) STEP.on(model, i, R.speed ?? 0); } else if (dn[i] && lift > STEP_LIFT[1]) dn[i] = false;
    }
    // a planted foot lies along the ground: the terrain's slope (a floor or a step under the ankle is level), at most FOOT_TILT
    _gu.copy(_gA[i]).applyMatrix4(_gM);
    const fl = FOOT.floor ? FOOT.floor(_gu.x, _gu.z, _gRoot.y + 0.05) : -Infinity;
    if (fl > L.heightAt(_gu.x, _gu.z) + 0.01) _gn.set(0, 1, 0); else {
      L.normalAt(_gu.x, _gu.z, _gn); const h = Math.hypot(_gn.x, _gn.z), k = h > _gn.y * FOOT_TILT ? (_gn.y * FOOT_TILT) / h : 1;
      _gn.x *= k; _gn.z *= k; _gn.normalize();
    }
    _gn.applyMatrix3(_g3).normalize();
    _gQf[i].premultiply(_gq.setFromUnitVectors(_gUp, _gn).slerp(_gI, 1 - plant * w));
    // the tilted foot, and how far it must move for the lowest of its points to be `lift` over the ground under it (as
    // far over it as the body is over its own: leaving the ground in a jump, the legs are not pulled down after it)
    let gap = Infinity; for (const p of c) { _gv.copy(p).applyQuaternion(_gQf[i]).add(_gA[i]).applyMatrix4(_gM); gap = Math.min(gap, _gv.y - Math.max(fl, L.heightAt(_gv.x, _gv.z))); }
    _gD[i] = lift - gap + _gRoot.y - g0;
  }
  // the hips sink as far as the lower foot must go down (eased: the feet take turns)
  I.drop += (Math.max(-FOOT_DROP, Math.min(0, _gD[0], _gD[1])) - I.drop) * Math.min(1, dt * 10);
  I.baseHips.copy(hips.position);
  for (const n of LEG_BONES) (I.base[n] ??= new THREE.Quaternion()).copy(B[n].quaternion);
  _gOff.copy(_gUp).multiplyScalar(I.drop * w / unit);
  hips.position.add(_gOff);
  for (let i = 0; i < 2; i++) {
    const sd = i ? '_R' : '_L', thigh = B['thigh' + sd], shin = B['shin' + sd], foot = B['foot' + sd];
    const H = _gH[i].add(_gOff), K = _gK[i].add(_gOff), A = _gA[i].add(_gOff);
    const T = _gv.copy(_gUp).multiplyScalar((_gD[i] - I.drop) * w / unit).add(A); // where the ankle goes
    bendLimb(thigh, shin, H, K, A, _gQh[i], _gQk[i], hips.quaternion, T, R.flex[i]);
    foot.quaternion.copy(_gq2.copy(_gQk[i]).invert().multiply(_gQf[i])); // (the foot keeps its tilted angle to the world)
  }
  for (const n of LEG_BONES) (I.out[n] ??= new THREE.Quaternion()).copy(B[n].quaternion);
  I.outHips.copy(hips.position); I.applied = true;
}

const _bu = new THREE.Vector3(), _bw = new THREE.Vector3(), _bn = new THREE.Vector3(), _bq = new THREE.Quaternion(), _bq2 = new THREE.Quaternion();
/**
 * Two-bone IK in a rig's frame from the limb's pose as it stands (feetIK; world/Horse.ts's legs): the middle joint bends
 * about the lower bone's hinge, its X axis (a nearly straight limb in the clip has no bend of its own to read a plane
 * from: one read from it turned a knee out sideways), until root to end is as long as root to T, then the limb swings
 * about its root joint onto T. Sets the two bones' local rotations.
 * @param {THREE.Object3D} upper @param {THREE.Object3D} lower the bones
 * @param {THREE.Vector3} H @param {THREE.Vector3} K @param {THREE.Vector3} A the root, middle and end joints (T is used up)
 * @param {THREE.Quaternion} qU @param {THREE.Quaternion} qL the bones' rotations in the rig's frame: left as their new ones
 * @param {THREE.Quaternion} qP the upper bone's parent's rotation in the rig's frame
 * @param {THREE.Vector3} T where the end goes
 * @param {number} [flex] +1 or -1: which way round the lower bone swings as the joint bends (the human and horse clips: +1, toward X x the upper bone)
 */
export function bendLimb(upper, lower, H, K, A, qU, qL, qP, T, flex = 1) {
  const a = K.distanceTo(H), b = A.distanceTo(K), c = THREE.MathUtils.clamp(T.distanceTo(H), Math.abs(a - b) + 1e-4, (a + b) * 0.9995);
  const u = _bu.subVectors(K, H).divideScalar(a), sc = _bw.subVectors(A, K).divideScalar(b), cos = THREE.MathUtils.clamp((a * a + b * b - c * c) / (2 * a * b), -1, 1);
  const side = _bn.copy(_ikX).applyQuaternion(qL); side.addScaledVector(u, -side.dot(u)).normalize().cross(u).multiplyScalar(flex);
  const sn = side.multiplyScalar(Math.sqrt(1 - cos * cos)).addScaledVector(u, -cos); // the lower bone's new direction
  qL.premultiply(_bq.setFromUnitVectors(sc, sn));
  _bq.setFromUnitVectors(_bw.copy(sn).multiplyScalar(b).add(K).sub(H).normalize(), T.sub(H).normalize()); // (the whole limb onto T)
  qU.premultiply(_bq); qL.premultiply(_bq);
  upper.quaternion.copy(_bq2.copy(qP).invert().multiply(qU));
  lower.quaternion.copy(_bq2.copy(qU).invert().multiply(qL));
}

/** Getting off (world/Horse.ts dismount): put back the clip's pose of every bone ridePose moved (see rideBase). */
export function leaveSaddle(model) {
  const R = model.userData.rig; if (!R) return;
  for (const [n, v] of Object.entries(R.rideBase ?? {})) (n === 'hipsPos' ? R.bones.hips?.position : R.bones[n]?.quaternion)?.copy(v);
  R.rideOut = {}; R.ride = null; R.rideArmQ = null;
}
/** Left the saddle in mid-air (world/Horse.ts): the riding pose lets go by itself over RIDE_OUT s, the body already in the air. */
export function saddleOut(model) {
  const R = model.userData.rig; if (R) { const S = R.ride ??= {}; S.out = true; S.w ??= 1; } // (another player's rider has no state of its own: the defaults let go the same)
}

export function makeWanderer(cloak = '#1c1a22', gear = DEFAULT_GEAR, opts = {}) {
  const own = RIGS[opts.model || 'wanderer'], rig = own || RIGS.wanderer;
  if (rig) { // a model that failed to load falls back to the wanderer rig (tinted, toon-shaded, its own gait), then to the procedural figure
    try { return makeRigged(rig, cloak, gear, own ? opts : { ...opts, model: 'wanderer' }); }
    catch (e) { console.error(`character "${opts.model || 'wanderer'}": rigged model unusable, using the procedural figure`, e); }
  }
  const root = new THREE.Group(), parts = {};
  const robe = std(cloak, { side: THREE.DoubleSide }), skin = std(opts.skin || '#c89a78'), dark = std(opts.hakama || '#141216'), belt = std('#6a4a2a');
  const under = std('#e8e0d0');
  const hips = new THREE.Group(); hips.position.y = 0.95; root.add(hips); parts.hips = hips;
  parts.legs = [-1, 1].map(s => { // wide hakama trousers + sandals
    const p = new THREE.Group(); p.position.set(0, 0, s * 0.13); hips.add(p);
    add(p, new THREE.CylinderGeometry(0.1, 0.19, 0.9, 10), dark, 0, -0.45, 0);
    add(p, new THREE.BoxGeometry(0.26, 0.05, 0.12), std('#8a6a40'), 0.04, -0.93, 0);
    add(p, new THREE.CylinderGeometry(0.05, 0.05, 0.08, 8), under, 0.02, -0.87, 0);
    return p;
  });
  const torso = new THREE.Group(); hips.add(torso); parts.torso = torso;
  add(torso, new THREE.CylinderGeometry(0.2, 0.25, 0.62, 12), robe, 0, 0.32, 0);
  add(torso, new THREE.BoxGeometry(0.04, 0.34, 0.2), under, 0.2, 0.5, 0, 0, 0, 0.12); // collar
  add(torso, new THREE.CylinderGeometry(0.265, 0.29, 0.12, 12), belt, 0, 0.04, 0); // obi
  add(torso, new THREE.BoxGeometry(0.08, 0.1, 0.16), belt, -0.28, 0.05, 0);
  add(torso, new THREE.CylinderGeometry(0.27, 0.37, 0.52, 12, 1, true), robe, 0, -0.18, 0);
  const head = new THREE.Group(); head.position.y = 0.78; torso.add(head); parts.head = head;
  add(head, new THREE.SphereGeometry(0.13, 16, 12), skin, 0, 0.02, 0);
  add(head, new THREE.SphereGeometry(0.135, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), std(opts.hair || '#141214'), -0.015, 0.035, 0); // hair
  for (const s of [-1, 1]) { add(head, new THREE.SphereGeometry(0.014, 6, 4), std('#140c0c'), 0.122, 0.035, s * 0.045); add(head, new THREE.BoxGeometry(0.01, 0.008, 0.04), std(opts.hair || '#141214'), 0.124, 0.06, s * 0.045); } // eyes + brows
  add(head, new THREE.ConeGeometry(0.018, 0.04, 6), skin, 0.135, 0.0, 0, 0, 0, -Math.PI / 2); // nose
  parts.headgear = new THREE.Group(); head.add(parts.headgear);
  parts.arms = [-1, 1].map(s => { // wide sleeves; hand pivot carries the sword
    const p = new THREE.Group(); p.position.set(0, 0.56, s * 0.28); torso.add(p);
    add(p, new THREE.CylinderGeometry(0.1, 0.17, 0.45, 10), robe, 0, -0.2, 0);
    const hand = new THREE.Group(); hand.position.y = -0.48; p.add(hand);
    add(hand, new THREE.SphereGeometry(0.055, 10, 8), skin);
    p.userData.hand = hand;
    return p;
  });
  parts.handR = parts.arms[1].userData.hand;
  parts.armour = new THREE.Group(); torso.add(parts.armour);
  parts.back = new THREE.Group(); parts.back.position.set(-0.2, 0.66, 0.2); parts.back.rotation.set(0.62, 0, -0.08); torso.add(parts.back);
  root.userData.parts = parts;
  root.userData.gear = {};
  const procOutlines = [];
  root.traverse(o => {
    if (o.isMesh && !o.userData.isOutline) {
      const ol = createInvertedHullOutline(o, { color: '#141226', kWidth: 0.75 });
      o.add(ol);
      procOutlines.push(ol);
    }
  });
  root.userData.outlines = procOutlines;
  setGear(root, gear);
  return root;
}

function buildHeadgear(look) {
  const g = new THREE.Group();
  if (look === 'kasa' || look === 'kasa_mask') { // (the procedural figure has no mask)
    const straw = std('#d8b878', { roughness: 0.95, side: THREE.DoubleSide });
    add(g, new THREE.ConeGeometry(0.47, 0.21, 28, 1, true), straw, 0, 0.18, 0);
    add(g, new THREE.TorusGeometry(0.465, 0.012, 4, 28), std('#b89858'), 0, 0.075, 0, Math.PI / 2);
    for (let i = 0; i < 12; i++) add(g, new THREE.BoxGeometry(0.46, 0.004, 0.006), std('#b89858'), 0, 0.185, 0, 0, (i / 12) * Math.PI, -0.42); // weave ribs
  } else if (look === 'hachimaki') {
    add(g, new THREE.TorusGeometry(0.135, 0.022, 6, 20), std('#f0ece4'), 0, 0.06, 0, Math.PI / 2);
    add(g, new THREE.BoxGeometry(0.02, 0.2, 0.05), std('#f0ece4'), -0.15, -0.03, 0.03, 0, 0, 0.3);
  } else if (look === 'jingasa') {
    const l = lacquer('#1a1614');
    add(g, new THREE.ConeGeometry(0.34, 0.12, 24), l, 0, 0.15, 0);
    add(g, new THREE.CylinderGeometry(0.03, 0.03, 0.02, 10), std('#c8a040', { metalness: 0.8, roughness: 0.3 }), 0, 0.22, 0);
  } else if (look === 'kabuto') {
    const l = lacquer('#20181c'), gold = std('#e0b040', { metalness: 0.9, roughness: 0.25 });
    add(g, new THREE.SphereGeometry(0.16, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), l, 0, 0.04, 0);
    for (let i = 0; i < 3; i++) add(g, new THREE.CylinderGeometry(0.2 + i * 0.03, 0.22 + i * 0.03, 0.05, 18, 1, true), l, -0.02, -0.02 - i * 0.05, 0); // neck guard (shikoro)
    const crest = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.014, 6, 24, Math.PI), gold);
    crest.position.set(0.1, 0.22, 0); crest.rotation.y = Math.PI / 2; g.add(crest);
    add(g, new THREE.BoxGeometry(0.03, 0.06, 0.18), gold, 0.15, 0.08, 0);
  } else if (look === 'hood') {
    const cloth = std('#2c2a30', { roughness: 0.95 });
    add(g, new THREE.SphereGeometry(0.15, 16, 10, Math.PI * 0.35, Math.PI * 1.3, 0, Math.PI * 0.62), cloth, -0.01, 0.02, 0); // (open over the face, +X)
  } else if (look === 'topknot') {
    add(g, new THREE.CylinderGeometry(0.03, 0.035, 0.1, 8), std('#d8d8d8'), -0.04, 0.17, 0, 0, 0, 0.5);
  }
  return g;
}
function buildArmour(look, parts) {
  const g = new THREE.Group(), sode = [];
  if (look === 'do' || look === 'oyoroi' || look === 'kozane') {
    const l = lacquer(look === 'oyoroi' ? '#6a1a1a' : '#2a2224'), cord = std(look === 'oyoroi' ? '#e8c040' : look === 'kozane' ? '#23366e' : '#6a5a8a');
    add(g, new THREE.CylinderGeometry(0.235, 0.27, 0.46, 12), l, 0, 0.34, 0);
    for (let i = 0; i < 4; i++) add(g, new THREE.CylinderGeometry(0.24 + i * 0.004, 0.275, 0.012, 12), cord, 0, 0.16 + i * 0.12, 0); // lacing rows
    for (let i = 0; i < 6; i++) { // kusazuri: hanging tassets
      const a = (i / 6) * Math.PI * 2;
      add(g, new THREE.BoxGeometry(0.2, 0.26, 0.03), l, Math.cos(a) * 0.3, -0.12, Math.sin(a) * 0.3, 0, -a, Math.cos(a) * 0.15);
    }
    if (look === 'oyoroi') for (const arm of parts.arms) { // great shoulder plates
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.035), l); s.position.set(0, -0.1, (arm.position.z > 0 ? 1 : -1) * 0.1); s.castShadow = true;
      arm.add(s); sode.push(s);
      for (let i = 0; i < 3; i++) { const c = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.012, 0.04), cord); c.position.set(0, -0.02 - i * 0.09, s.position.z); arm.add(c); sode.push(c); }
    }
  }
  return { g, sode };
}

const outlineOf = m => createInvertedHullOutline(m, { color: '#141226', kWidth: 0.65 }); // (as a scanned body's: makeRigged)
export function setGear(model, gear) {
  const P = model.userData.parts, cur = model.userData.gear;
  const head = ITEMS[gear.head]?.look || (gear.head === 'topknot' ? 'topknot' : null);
  const R = model.userData.rig;
  if (R) { // rigged: toggle the gear meshes baked into the glTF; the wayfarer's other clothes are pieces of their own
    const on = [...(HEAD_MESH[head] ?? []), ...(BODY_MESH[ITEMS[gear.body]?.look] ?? [])];
    for (const n of GEAR_MESHES) for (const o of R.objects[n] || []) o.visible = on.includes(n);
    if (R.cloth && model.userData.outfits) wearOutfit(model, { head, body: ITEMS[gear.body]?.look, arms: ITEMS[gear.arms]?.look, legs: ITEMS[gear.legs]?.look }, outlineOf);
  } else if (cur.head !== gear.head) {
    P.headgear.clear(); P.headgear.add(buildHeadgear(head));
  }
  if (!R && cur.body !== gear.body) {
    P.armour.clear(); (P.sode || []).forEach(s => s.removeFromParent());
    const { g, sode } = buildArmour(ITEMS[gear.body]?.look, P); P.armour.add(g); P.sode = sode;
  }
  if (cur.weapon !== gear.weapon) {
    if (R) { R.wEase = null; R.draw = null; }
    P.weapon?.removeFromParent(); P.sheath?.removeFromParent();
    P.weapon = gear.weapon ? buildWeapon(gear.weapon) : null;
    P.sheath = gear.weapon ? buildSheath(gear.weapon) : null;
    if (P.sheath && !model.userData.scanned) P.back.add(P.sheath);
    if (P.sheath && P.carry) carryAt(P, gear.weapon, P.sheath);
  }
  if (P.weapon) {
    const st = classOf(gear.weapon);
    // drawing or sheathing what he already has: procedural 2-bone IK drawMotion for hip, belt, back, polearm, and bow!
    const same = cur.weapon === gear.weapon, turned = !!cur.drawn !== !!gear.drawn;
    if (R?.sw && P.carry && same && turned && !R.draw) R.draw = { dir: gear.drawn ? 1 : -1, t: 0, clip: 'Draw_' + st.carry, moved: false };
    else if (R?.draw && same && !turned) { /* (the gear was only sent round again: the draw carries on) */ }
    else if (R?.draw) { R.draw = null; seatWeapon(R, P, gear); }
    else if (gear.drawn) {
      if (R) R.wEase = null;
      P.weapon.position.set(0, 0, 0); P.weapon.quaternion.identity();
      (st.bow && P.handL ? P.handL : P.gripR ?? P.handR).add(P.weapon);
    } // (a bow is held in the left hand)
    else if (P.carry) { if (R) R.wEase = null; carryAt(P, gear.weapon, P.weapon); }
    // the scanned Ronin wears its own katana at the hip, so an equipped sword only appears once drawn
    else if (model.userData.scanned) P.weapon.removeFromParent(); else { P.weapon.position.set(0, 0, 0); P.weapon.quaternion.identity(); P.back.add(P.weapon); }
  }
  model.userData.gear = { ...gear };
}

/** Put a weapon (or its scabbard) in the holder its class names, with its middle on the spot if that is how the holder works. */
function carryAt(P, id, o) {
  const st = classOf(id), S = st.shape, spot = P.carry[st.carry] ?? P.carry.hip;
  o.position.set(0, spot.userData.mid ? -(S.grip - 0.08 - 0.12 - S.len) / 2 : 0, 0);
  o.quaternion.identity();
  spot.add(o);
}
// act: null | { kind: 'swing', move, k, hands } | { kind: 'roll', k } | { kind: 'hurt', k }
const _pose = {};
export function animateWanderer(model, t, speed, airborne, act = null) {
  if (model.userData.rig) return animateRig(model, model.userData.rig, t, speed, airborne, act);
  const P = model.userData.parts, k = Math.min(1, speed / 8), ph = t * (6 + speed * 0.9), drawn = model.userData.gear.drawn;
  const [armL, armR] = P.arms;
  P.legs.forEach((l, i) => { l.rotation.z = airborne ? (i ? -0.6 : 0.4) : Math.sin(ph + i * Math.PI) * 0.75 * k; });
  P.arms.forEach((a, i) => { a.rotation.set((i ? 1 : -1) * 0.08, 0, airborne ? -0.5 : Math.sin(ph + (i ? 0 : Math.PI)) * 0.6 * k); a.userData.hand.rotation.set(0, 0, 0); });
  P.torso.rotation.set(0, 0, -0.12 * k);
  P.hips.rotation.set(0, 0, 0);
  P.hips.position.y = 0.95 + (airborne ? 0 : Math.abs(Math.sin(ph)) * 0.06 * k + Math.sin(t * 2) * 0.008 * (1 - k));
  P.head.rotation.z = 0.06 * k;

  if (act?.kind === 'swing') {
    const p = movePose(act.move, act.k, _pose);
    armR.rotation.set(0, p.armY, p.armZ); P.handR.rotation.z = p.wrist;
    P.torso.rotation.y = p.torsoY; P.torso.rotation.z = p.torsoZ;
    P.hips.rotation.y = p.spin;
    if (act.hands === 2) { armL.rotation.set(0, p.armY - 0.55, p.armZ * 0.95); }
    else { armL.rotation.set(-0.35, 0, -0.25); }
    P.legs[0].rotation.z = 0.35; P.legs[1].rotation.z = -0.25; // fighting stance
  } else if (act?.kind === 'roll') {
    P.hips.rotation.z = -act.k * Math.PI * 2; P.hips.position.y = 0.95 - Math.sin(act.k * Math.PI) * 0.45;
    P.legs.forEach(l => { l.rotation.z = 1.2 * Math.sin(act.k * Math.PI); });
    P.arms.forEach(a => { a.rotation.z = 1.4 * Math.sin(act.k * Math.PI); });
  } else if (drawn) { // ready stance with the blade drawn
    const run = Math.min(1, speed / 5);
    armR.rotation.set(0, GUARD.armY * (1 - run), GUARD.armZ * (1 - run) - 0.5 * run + Math.sin(ph) * 0.2 * k);
    P.handR.rotation.z = GUARD.wrist + run * 0.6;
    if (!run) P.torso.rotation.y = GUARD.torsoY;
  }
  if (act?.kind === 'hurt') { P.torso.rotation.z += Math.sin(act.k * Math.PI) * 0.35; P.head.rotation.z += Math.sin(act.k * Math.PI) * 0.3; }
}

// ---------------------------------------------------------------- local player controller
// climbing (m/s, stamina per second): scrambling up steep ground, and walls / rocks / buildings
// (CLIMB_UP was 2.2: at that speed the hands had to change holds three times a second; 1.5 with a lower cost per second
// uses about the same stamina per metre)
const SCRAMBLE = 2.6, SCRAMBLE_COST = 7, VAULT = 1.3, CLIMB_UP = 1.5, CLIMB_SIDE = 1.2;
const STEP_UP = 0.36; // m: a step, a sill or a threshold this high is walked up (land_ puts the feet on it); higher blocks
const WALK_SLOPE = 1.2; // a roof (anything drawn) rising no more steeply (rise per metre: 50 degrees) is walked up, steeper is climbed
const EAVE_ROOM = [0.6, 1.15, 1.7]; // m over the eave's top his body (0.3 round) must find clear before he pulls up onto it
const BODY_TOP = 1.7; // m: the top of his head over his feet (world/Places.js BODY_H)
const DUCK_H = 1.25; // m of him a lintel stops at a doorway (world/Interiors.ts sets duck): the low doors are 1.35 m and up
// ground steeper than CLIMB_SLOPE (normal.y; 0.6 = 53 degrees) is climbed; SLOPE_CLIMB: m/s over its surface (the same
// on any steepness: it used to be a speed over the map, so a near-vertical face went up several times faster); SLIDE: downhill push
const CLIMB_SLOPE = 0.6, SLOPE_CLIMB = 1.5, SLIDE = 7;
const RUN_OUT = 3.4; // /s: how quickly a landing at speed runs itself out (1/e in 0.3 s; on foot it is 12)
// the backflip's flight back (m/s at take-off, a little less as it comes down: about 2.5 m in all), and how far into its clip
// (build_humans.py Backflip) the touchdown pose is, played as the feet meet the ground whenever that is
const FLIP_SPEED = 6.6, FLIP_LAND_K = 0.86;
// On a face the body goes where player/Climbing.ts ClimbBody puts it (the feet origin, P.pos, stays on the steep ground
// itself, or a collision radius off a wall): eased onto it over CLIMB_IN s and off it over CLIMB_OUT s (quicker than the
// limbs let go, climbPose: as slow, the falling and jumping clips' knees and hands swung into the wall, 10-20 cm). After
// a jump off a wall he turns away from it only once WALL_OFF s have taken him clear of it (turned at once, the arms
// still on their holds swept through the rock).
const CLIMB_IN = 0.22, CLIMB_OUT = 0.12, WALL_OFF = 0.2;
// the climbing jump (Space): s it takes (a crouch, the spring up the face, the catch), m it goes up the face
const LEAP_T = 0.6, LEAP_UP = 2.2, LEAP_COST = 0.07; // (LEAP_COST: share of the most stamina)
// onto a wall from a run: a step or two up it before the hands take over (m, m/s); over the top: s for a wall, a mountainside
const RUN_UP = 0.7, RUN_UP_V = 2.6, MANTLE_T = 1.0, MANTLE_SLOPE_T = 0.75;
// up a wall into a roof's eave (or anything jutting out over him): reached round if its edge is at most EAVE_OUT m out
// from where he hangs and its top within EAVE_UP m over his feet; he swings out and pulls himself up onto it, EAVE_T s
const EAVE_OUT = 1.9, EAVE_UP = [0.9, 2.9], EAVE_T = 1.35;
const _fw = new THREE.Vector3(), _rt = new THREE.Vector3(), _want = new THREE.Vector3(), _n = new THREE.Vector3(), _tgt = new THREE.Vector3(), _dir = new THREE.Vector3();
const _cT = new THREE.Vector3(), _cW = new THREE.Vector3(); // (the slow-motion camera's look and place: updateCamera)
const _lookCam = new THREE.Vector3(); // (where the camera is, for his head to turn to: finishUpdate; in a headset the camera's parent is the rig)
const CAM_NEAR = 1.4; // m: the mouse wheel's closest (2.2 kept his face a thumbnail from in front of him)

export class Player {
  constructor(land, camera, dom) {
    this.land = land; this.camera = camera;
    this.gear = { ...DEFAULT_GEAR };
    this.model = makeWanderer('#1c1a22', this.gear, { model: PLAYER_MODEL });
    this.model.userData.feetIK = true; // (feet on the ground: feetIK)
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.yaw = 0; this.facing = 0; this.camYaw = 0; this.camPitch = 0.12; this.camDist = 5.5; this.camDistTarget = 5.5;
    this.keys = new Set(); this.onGround = true; this.speed = 0; this.hp = 100; this.maxHp = 100; this.stamina = 100; this.maxStamina = 100;
    this.locked = false; this.typing = false; this.uiOpen = false; this.act = null; this.dead = false; this.shake = 0;
    this.wetness = 0;
    this.visceralCamOrbit = null; this.slowCam = null; this.timeK = 1; // (slowCam, timeK: Ghost Cuts' slow motion, player/Combat.js slowMo)
    this.cb = new ClimbBody(); // the body on a wall or a mountainside (player/Climbing.ts)
    /** @type {import('../world/SwimFx.js').SwimFx | null} the water round him in the sea (main.ts) */ this.swimFx = null;
    /** @type {import('../world/SwimFx.js').Swimmer | null} where he swims, for SwimFx.update (waterFx) */ this.swimmer = null;
    this._spaceWasDown = false;
    // BotW traversal feel: coyote time, jump input buffering, Bamboo Wind Glider, crouch stealth, fall impact, ZL target lock-on
    this.coyoteT = 0; this.jumpBufT = 0; this.peakFallVy = 0; this.landSquash = 0;
    this.gliding = false; this.gliderOpen = 0; this.updraft = 0;
    this.crouching = false; this.crouchW = 0;
    this.blocking = false; // sustained hold-to-block guard stance (Combat.js)
    this.aimingBow = false; this.bowZoom = 0; this.bowZoomTarget = 0; // dedicated bow over-the-shoulder aim + zoom (0..1)
    this.aimCamW = 0; this.combatCamW = 0; this.glideCamW = 0; // smooth camera mode blend weights
    this.stopBrace = 0; // natural forward-weight sprint-stop deceleration brace
    this.hurtKbX = 0; this.hurtKbZ = 0; this.hurtLean = 0; // crisp damped hit-reaction impulse (never locks controls)
    // Analog gamepad input bridge (written per frame by Gamepad.ts; 0 when idle so keyboard & mouse stay unaffected)
    this.analogMove = { f: 0, s: 0 }; this.gpSprint = false; this.gpJumpPressed = false;
    this.lockTarget = null; // set by Combat.js (Tab / Middle-Click ZL Focus)
    this.glider = makeWindGlider();
    this.model.add(this.glider);
    dom.addEventListener('click', () => { if (!this.typing && !this.uiOpen) dom.requestPointerLock?.()?.catch?.(() => {}); });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === dom; });
    addEventListener('mousemove', e => {
      if (!this.locked) return;
      const aiming = !!(this.aimingBow || this.bowDraw != null);
      // Scale aim sensitivity proportionally to FOV when zoomed in with the bow for rock-steady precision
      const sensK = aiming && this.camera?.isPerspectiveCamera ? THREE.MathUtils.clamp(this.camera.fov / 60, 0.35, 1) : 1;
      const minPitch = aiming ? -0.88 : -0.58;
      this.camYaw -= e.movementX * 0.0025 * sensK; this.lookT = performance.now();
      this.camPitch = THREE.MathUtils.clamp(this.camPitch + e.movementY * 0.002 * sensK, minPitch, 1.18);
    });
    addEventListener('wheel', e => {
      if (this.uiOpen) return;
      if (this.aimingBow || this.bowDraw != null) {
        // Dedicated smooth Bow Sniper Zoom (scroll up = zoom in, scroll down = zoom out) without disturbing exploration camDist!
        this.bowZoomTarget = THREE.MathUtils.clamp((this.bowZoomTarget ?? 0) + (e.deltaY < 0 ? 0.22 : -0.22), 0, 1);
      } else {
        this.camDistTarget = THREE.MathUtils.clamp((this.camDistTarget ?? this.camDist) * (e.deltaY > 0 ? 1.1 : 0.9), CAM_NEAR, 20);
      }
    }, { passive: true });
    addEventListener('keydown', e => {
      if (this.typing || this.uiOpen) return;
      this.keys.add(e.code);
      if ((e.code === 'ControlLeft' || e.code === 'ControlRight') && !e.repeat && !this.mount && !this.climb && !this.gliding) {
        this.crouching = !this.crouching;
      }
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }
  setGear(g) { Object.assign(this.gear, g); setGear(this.model, this.gear); }
  /** Brief, weighty directional hit-reaction impulse away from an attacker without locking player controls. */
  applyHurtImpulse(dx, dz, power = 4.2, lean = 0.22) {
    if (this.dead || this.climb || this.mount) return;
    const d = Math.hypot(dx, dz);
    if (d > 1e-4) {
      this.hurtKbX = THREE.MathUtils.clamp(this.hurtKbX + (dx / d) * power, -8.5, 8.5);
      this.hurtKbZ = THREE.MathUtils.clamp(this.hurtKbZ + (dz / d) * power, -8.5, 8.5);
    }
    this.hurtLean = Math.min(0.32, Math.max(this.hurtLean, lean));
  }
  spawn(x, z) { this.pos.set(x, this.land.heightAt(x, z), z); this.vel.set(0, 0, 0); }
  // animation code sent to other players: 0 idle, 1 run, 2 air, 10+ swing move, 30 roll, 31 backflip (net/Net.js)
  get anim() {
    const a = this.act;
    if (a?.kind === 'swing') return moveCode(a.move);
    if (a?.kind === 'roll') return a.style === 'back' ? 31 : 30;
    return this.onGround ? (this.speed > 0.3 ? 1 : 0) : 2;
  }
  get camForwardYaw() { return this.camYaw + Math.PI; } // facing angle (atan2(x, z)) of the camera's forward direction
  // animation only (the horse moves the rider): used while riding
  animateSelf(t, speed = 0) {
    this.model.userData.deadT = null; this.model.userData.charge = null;
    const a = this.act?.kind === 'hurt' || this.act?.kind === 'swing' ? this.act : null; // (swings from the saddle)
    animateWanderer(this.model, t, speed, false, a);
  }
  /**
   * After the frame's movement: a non-finite position (a bad number anywhere in a pose or a physics step) would go on to
   * the camera, the sound and every system that follows him. He goes back to the last good place and plays on.
   */
  sane() {
    const p = this.pos, v = this.vel, m = this.model.position, G = this.goodPos ??= p.clone();
    if (Number.isFinite(p.x + p.y + p.z + v.x + v.y + v.z + m.x + m.y + m.z)) { G.copy(p); return; }
    console.error('Player position went bad; back to the last good one', p.toArray(), v.toArray(), this.mount?.fx?.kind, this.act?.kind);
    if (this.mount) this.mount.dismount(true);
    p.copy(G); v.set(0, 0, 0); m.copy(G); this.onGround = false;
  }
  /** @param {number} rdt real seconds since the last frame: he moves on timeK of it (Ghost Cuts' slow motion, player/Combat.js slowMo), the camera on all of it */
  update(rdt, t) {
    const dt = rdt * (this.timeK ?? 1); this.camDt = rdt; this.timeLag = (this.timeLag ?? 0) + rdt - dt; // (timeLag: how far his clips' clock is behind)
    if (this.mount) { this.mount.ride(this, dt, t); return; } // on horseback: world/Horse.ts drives everything
    const k = this.dead ? new Set() : this.keys, L = this.land, act = this.act;
    const kf = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0), ks = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    const af = this.dead ? 0 : (this.analogMove?.f ?? 0), as_ = this.dead ? 0 : (this.analogMove?.s ?? 0);
    const f = kf || af, s = ks || as_;
    const moveMag = Math.min(1, Math.hypot(f, s));
    const hasMove = moveMag > 0.05;
    const busy = act && act.kind !== 'hurt' && act.kind !== 'parry';
    const aimingBow = !!(this.aimingBow || this.bowDraw != null);
    const charging = this.charge != null || aimingBow; // charging dash or aiming/drawing bow: steady strafe facing camera
    const guarding = !busy && !charging && !this.gliding && (act?.kind === 'parry' || !!this.blocking);
    const sprint = !busy && !charging && !guarding && !this.gliding && (k.has('ShiftLeft') || k.has('ShiftRight') || !!this.gpSprint) && this.stamina > 1 && hasMove;
    if (sprint || busy || this.climb || this.gliding || this.dead || aimingBow) this.crouching = false;
    const surfY = waterSurfaceAt(this.pos.x, this.pos.z);
    const swimming = this.pos.y < surfY - 0.9, afloat = swimming && !this.onGround; // (afloat: not wading on the bottom)
    if (swimming) { this.crouching = false; this.gliding = false; }
    this.swimSprint = swimming && sprint; // (a head-up crawl, faster, on the stamina: swimPose)
    const baseMaxSp = (this.gliding ? 10.4 : swimming ? (sprint ? SWIM_SPRINT : SWIM_SPEED) : aimingBow ? (this.bowDraw != null ? 1.85 : 2.5) : charging ? 1.4 : guarding ? 2.55 : this.crouching ? 2.65 : sprint ? 10 : this.gear.drawn ? 4.4 : 5.2) * (this.buffs?.speedMul ?? 1); // (Swift dishes)
    // Analog stick scaling: gentle stick tilt walks smoothly (~1.25 m/s), mid tilt jogs, full tilt runs!
    const maxSp = hasMove ? baseMaxSp * (0.25 + 0.75 * moveMag) : baseMaxSp;
    _want.set(0, 0, 0);
    if (act?.kind === 'swing') { // attacks lunge along the facing direction during the strike (or their `glide`), not while the blade hangs on a hit
      const M = act.M, k0 = M.glide ? M.glide[0] : M.a * 0.6, k1 = M.glide ? M.glide[1] : M.b, inStrike = act.k > k0 && act.k < k1 && !act.held;
      const v = inStrike ? M.lunge / (act.dur * (k1 - k0)) : 0;
      _want.set(Math.sin(this.facing), 0, Math.cos(this.facing)).multiplyScalar(v);
      if (v && !act.through && this.bodies) for (const m of this.bodies) { // (it stops at a creature's edge, Combat.js BODY_GAP: it went on into a boar and he stood inside it)
        if (m.dead || m.solid || m.airborne) continue;
        const dx = m.pos.x - this.pos.x, dz = m.pos.z - this.pos.z, d = Math.hypot(dx, dz);
        if (d < 1e-3 || d > m.radius + BODY_GAP + 0.25 || Math.abs(m.pos.y - this.pos.y) > 1.6) continue;
        const into = (_want.x * dx + _want.z * dz) / d; if (into > 0) { _want.x -= dx / d * into; _want.z -= dz / d * into; }
      }
    } else if (act?.kind === 'roll' && act.style === 'back') { // the backflip (player/Combat.js roll): carried back while in the air
      if (act.landed == null && this.onGround && act.t > 0.1) { act.landed = act.t; act.landK = act.flipK ?? 0.86; }
      if (act.landed == null) { // the clip by the flight, its touchdown pose as the feet meet the ground: the share of the flight
        // flown, by the time it still takes to come down from here (a rise behind him lands it sooner, a drop later)
        const h = Math.max(0, this.pos.y - Math.max(L.heightAt(this.pos.x, this.pos.z), this.colliders?.floorAt(this.pos.x, this.pos.z, this.pos.y, 0.55) ?? -Infinity) - (this.vel.y <= 0 ? 0.2 : 0));
        const vy = this.vel.y, left = (vy + Math.sqrt(vy * vy + 44 * h)) / 22, u = act.t / Math.max(1e-3, act.t + left); // (0.2: land_ sticks him down from 0.25 m)
        act.flipK = Math.max(act.flipK ?? 0, FLIP_LAND_K * u);
        _want.set(Math.sin(act.dir), 0, Math.cos(act.dir)).multiplyScalar(FLIP_SPEED * (1 - 0.45 * u));
      } else { // landed: the feet stay where they came down (it slid on 4 m/s for a frame or two and ran out 0.3 m after)
        this.vel.x = this.vel.z = 0;
        act.flipK = act.landK + (1 - act.landK) * Math.min(1, (act.t - act.landed) / Math.max(0.05, act.dur - act.landed));
      }
    } else if (act?.kind === 'roll') {
      _want.set(Math.sin(act.dir), 0, Math.cos(act.dir)).multiplyScalar((act.style === 'side' ? 11 : 9.5) * (1 - act.k * 0.6));
      if (!act.style || act.style === 'roll') this.facing = act.dir; // (sidesteps and backflips keep facing the enemy)
    } else if (hasMove) {
      _fw.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)); _rt.set(-_fw.z, 0, _fw.x);
      _want.addScaledVector(_fw, f).addScaledVector(_rt, s).normalize().multiplyScalar(maxSp);
      if (this.lockTarget && !this.lockTarget.dead && !sprint && !this.gliding && this.onGround) {
        // BotW ZL Lock-On: stay squared up toward the locked enemy while strafing & circling
        this.facing = Math.atan2(this.lockTarget.pos.x - this.pos.x, this.lockTarget.pos.z - this.pos.z);
      } else if (guarding) {
        this.facing = this.camForwardYaw;
      } else {
        this.facing = Math.atan2(_want.x, _want.z);
      }
    } else if (this.gliding) {
      // Gentle automatic forward glide momentum even when WASD isn't held
      _want.set(Math.sin(this.facing), 0, Math.cos(this.facing)).multiplyScalar(maxSp * 0.68);
    } else if (this.lockTarget && !this.lockTarget.dead && !busy && !this.climb && this.onGround) {
      this.facing = Math.atan2(this.lockTarget.pos.x - this.pos.x, this.lockTarget.pos.z - this.pos.z);
    }
    if (charging || guarding) this.facing = this.lockTarget && !this.lockTarget.dead && guarding ? Math.atan2(this.lockTarget.pos.x - this.pos.x, this.lockTarget.pos.z - this.pos.z) : this.camForwardYaw;
    const moving = hasMove && !busy;
    const C = this.colliders;
    const spaceNow = k.has('Space');
    const spacePressed = (spaceNow && !this._spaceWasDown) || !!this.gpJumpPressed;
    this.gpJumpPressed = false;
    this._spaceWasDown = spaceNow;
    this.climbCD = Math.max(0, (this.climbCD || 0) - dt);
    if (this.climb) { this.gliding = false; this.updateClimb(dt, k, moving, spacePressed); this.finishUpdate(dt, t, act, busy, false); return; }
    // Dual horizontal probe rays (chest & knee) along player forward vector F (Section 3.1.1)
    // (afloat he takes hold of a face that stands out of the water: a rock, a sea wall, a ship's side; not the sea bed
    // rising under him, which only the knee's ray reaches)
    if (moving && (!swimming || afloat) && this.stamina > 5 && this.climbCD <= 0 && !this.duck && !this.walkableAhead()) { // (duck: at a door, in a room)
      const probe = probeWallAndLedge(this.pos, this.facing, L, C);
      if (probe.isWallContact && (!swimming || probe.chest.hit)) {
        const hitProbe = probe.chest.hit ? probe.chest : probe.knee;
        const hn = hitProbe.normal, nh2 = Math.hypot(hn.x, hn.z) || 1;
        this.climb = {
          nx: hn.x / nh2,
          nz: hn.z / nh2,
          ny: hn.y,
          terrain: hitProbe.terrain,
          handholdDist: 0,
          handholdCount: 0,
          leapTimer: 0,
          slipTimer: 0,
          ledgeHoist: null,
        };
        this.startClimb(hn);
        this.vel.set(0, 0, 0);
        this.updateClimb(dt, k, moving, spacePressed);
        this.finishUpdate(dt, t, act, busy, false);
        return;
      }
    }
    // steep ground: past COS_50_DEG you climb it like a wall (Zelda style); a bit less steep you scramble up it
    // (slower, costs stamina); standing on it without climbing you slide down
    const n = L.normalAt(this.pos.x, this.pos.z, _n), nh = Math.hypot(n.x, n.z);
    const intoSlope = moving && nh > 1e-4 ? -(_want.x * n.x + _want.z * n.z) / ((Math.hypot(_want.x, _want.z) || 1) * nh) : 0;
    if (n.y < COS_50_DEG && intoSlope > 0.5 && this.onGround && !swimming && this.stamina > 5 && this.climbCD <= 0) {
      this.climb = {
        nx: n.x / nh,
        nz: n.z / nh,
        ny: n.y,
        terrain: true,
        handholdDist: 0,
        handholdCount: 0,
        leapTimer: 0,
        slipTimer: 0,
        ledgeHoist: null,
      };
      this.startClimb(n);
      this.vel.set(0, 0, 0);
      this.updateClimb(dt, k, moving, spacePressed); this.finishUpdate(dt, t, act, busy, false); return;
    }
    if (n.y < CLIMB_SLOPE && this.onGround && !swimming) { _want.x += n.x * SLIDE; _want.z += n.z * SLIDE; } // too steep to stand: slide
    let scramble = false;
    if (n.y >= CLIMB_SLOPE && n.y < 0.72 && _want.x * n.x + _want.z * n.z < 0) {
      if (moving && this.stamina > 1) { scramble = true; if (_want.length() > SCRAMBLE) _want.setLength(SCRAMBLE); }
      else _want.multiplyScalar(0.25);
    }

    // BotW Coyote Time (0.12 s), Jump Input Buffering (0.14 s), Bamboo Wind Glider & Thermal Updrafts
    if (this.onGround && !swimming) this.coyoteT = 0.12;
    else this.coyoteT = Math.max(0, (this.coyoteT ?? 0) - dt);
    if (spacePressed) this.jumpBufT = 0.14;
    else this.jumpBufT = Math.max(0, (this.jumpBufT ?? 0) - dt);

    const floorY = Math.max(L.heightAt(this.pos.x, this.pos.z), C?.floorAt(this.pos.x, this.pos.z, this.pos.y, 0.55) ?? -Infinity);
    const heightAbove = this.pos.y - floorY;

    // Toggle Bamboo Wind Glider on mid-air Space press (or auto-fold on ground, water, attack, bow draw, or 0 stamina)
    if (this.gliding) {
      if (this.onGround || swimming || busy || charging || this.dead || this.stamina <= 0.5 || spacePressed) {
        this.gliding = false;
      }
    } else if (spacePressed && !this.onGround && this.coyoteT <= 0 && !swimming && !busy && !charging && !this.dead && heightAbove > 1.25 && this.stamina > 4) {
      this.gliding = true;
      this.jumpBufT = 0;
      this.vel.y = Math.max(this.vel.y, -1.6);
      this.peakFallVy = 0; // deploying glider arrests fall impact
      if (this.gear.drawn) this.setGear({ drawn: false });
    }

    this.runOut = Math.max(0, (this.runOut ?? 0) - dt); // hopped off a moving horse: the run takes the speed off (world/Horse.ts)
    // Natural BotW momentum, sprint-stop deceleration & sharp 180-degree turnaround inertia
    const curSp = Math.hypot(this.vel.x, this.vel.z);
    let sharpTurn = false;
    if (moving && this.onGround && !swimming && !busy && curSp > 4.2) {
      const dot = (this.vel.x * _want.x + this.vel.z * _want.z) / (curSp * (Math.hypot(_want.x, _want.z) || 1));
      if (dot < -0.35) sharpTurn = true; // 180-deg pivot from a sprint: brief weighty plant
    }
    if (!moving && this.onGround && !swimming && !busy && curSp > 5.5) {
      this.stopBrace = Math.min(1, (this.stopBrace ?? 0) + dt * 6.5);
    } else {
      this.stopBrace = Math.max(0, (this.stopBrace ?? 0) - dt * 4.2);
    }
    const accel = busy ? 20
      : this.gliding ? 5.2
      : !this.onGround && !swimming ? 3.4
      : this.runOut > 0 && !swimming ? RUN_OUT
      : sharpTurn ? 9.5
      : moving ? (sprint ? 10.5 : 13.5)
      : curSp > 5.5 ? 11.2 : 16.5;
    // Flowing river current drift when wading or swimming in mountain rivers (world/Rivers.ts waterFlowAt)
    if (!busy && !this.gliding && this.pos.y < surfY - 0.12) {
      waterFlowAt(this.pos.x, this.pos.z, _flow);
      if (_flow.x || _flow.z) {
        const flowK = afloat ? 0.52 : 0.22;
        _want.x += _flow.x * flowK;
        _want.z += _flow.z * flowK;
      }
    }
    this.vel.x += (_want.x - this.vel.x) * Math.min(1, accel * dt);
    this.vel.z += (_want.z - this.vel.z) * Math.min(1, accel * dt);
    // Damped hit-reaction stagger impulse (brief & weighty, never locks player movement)
    if (Math.abs(this.hurtKbX) > 0.04 || Math.abs(this.hurtKbZ) > 0.04) {
      const kbDamp = Math.exp(-12 * dt);
      this.hurtKbX *= kbDamp; this.hurtKbZ *= kbDamp;
    } else {
      this.hurtKbX = this.hurtKbZ = 0;
    }
    const updraft = this.gliding ? (this.updraftAt?.(this.pos.x, this.pos.y, this.pos.z) ?? 0) : 0;
    this.updraft = updraft;
    const regen = this.gliding ? (updraft > 0.2 ? -1.8 : -5.5) : sprint ? -18 : scramble ? -SCRAMBLE_COST : busy || charging ? 0 : guarding ? 5 : 12 + (this.stamRegen || 0) + (this.buffs?.stamBonus ?? 0);
    this.stamina = THREE.MathUtils.clamp(this.stamina + regen * dt, 0, this.maxStamina);
    if (this.jumpBufT > 0 && this.coyoteT > 0 && !swimming && !busy && !this.gliding) {
      this.vel.y = JUMP_V; this.onGround = false; this.coyoteT = 0; this.jumpBufT = 0; this.crouching = false;
    }
    if (this.gliding) {
      // Aerodynamic Bamboo Wind Glider sink rate & BotW thermal updraft lift!
      const targetVy = updraft > 0.05 ? 6.5 * updraft : -2.25;
      this.vel.y += (targetVy - this.vel.y) * Math.min(1, dt * 6.5);
      this.peakFallVy = 0;
    } else {
      this.vel.y -= 22 * dt;
      if (!this.onGround && !swimming && this.vel.y < (this.peakFallVy ?? 0)) this.peakFallVy = this.vel.y;
    }
    // walls, rocks, buildings: pushed out (anything under STEP_UP is stepped onto: land_); walking into one vaults a low
    // ledge or starts climbing a tall one. Moved a quarter metre at a time: a sprint, a roll or a dash at a low frame rate
    // went a third of a metre and more a frame, into a thin wall and out the far side of it.
    const steps = Math.max(1, Math.ceil(Math.hypot(this.vel.x + this.hurtKbX, this.vel.z + this.hurtKbZ) * dt / 0.25));
    let hit = null, pnx = 0, pnz = 0;
    for (let i = 0; i < steps; i++) {
      this.pos.addScaledVector(this.vel, dt / steps);
      if (this.hurtKbX || this.hurtKbZ) { this.pos.x += this.hurtKbX * (dt / steps); this.pos.z += this.hurtKbZ * (dt / steps); }
      const bx = this.pos.x, bz = this.pos.z, h = C?.resolve(this.pos, 0.4, STEP_UP, WALK_SLOPE, this.duck ? DUCK_H : undefined);
      if (h && !hit) { hit = h; pnx = this.pos.x - bx; pnz = this.pos.z - bz; }
    }
    if (hit && moving && !hit.noClimb && (!swimming || afloat) && this.climbCD <= 0) { // (out of the water too: onto a jetty, a rock)
      let nx = pnx, nz = pnz; const nl = Math.hypot(nx, nz);
      if (nl > 1e-5) {
        nx /= nl; nz /= nl;
        const into = -(_want.x * nx + _want.z * nz) / (Math.hypot(_want.x, _want.z) || 1), dh = hit.top - this.pos.y;
        if (into > 0.5 && dh <= VAULT && (this.onGround || afloat)) { this.vel.y = Math.sqrt(2 * 22 * (dh + 0.3)); this.onGround = false; this.pos.y += this.vel.y * dt; } // step / vault up (lifted now, or land_ below would cancel it)
        else if (into > 0.5 && dh > VAULT && this.stamina > 5 && !this.duck) {
          this.climb = { nx, nz, ny: 0, terrain: false, handholdDist: 0, handholdCount: 0, leapTimer: 0, slipTimer: 0, ledgeHoist: null };
          this.startClimb(_n.set(nx, 0, nz));
          this.vel.set(0, 0, 0);
          this.onGround = false;
        }
      }
    }
    this.land_();
    this.finishUpdate(dt, t, act, busy, swimming);
  }
  /** Feet vs the terrain and anything to stand on (rock tops, roofs, walls, room floors). */
  land_() {
    const wasAir = !this.onGround;
    const L = this.land, ground = Math.max(L.heightAt(this.pos.x, this.pos.z), this.colliders?.floorAt(this.pos.x, this.pos.z, this.pos.y, 0.55) ?? -Infinity);
    const surfY = waterSurfaceAt(this.pos.x, this.pos.z);
    if (ground < surfY - 1.05 && this.pos.y < surfY - 1.05) {
      this.pos.y = surfY - 1.05; this.vel.y = Math.max(0, this.vel.y); this.onGround = false; this.gliding = false; this.peakFallVy = 0; // swimming cushions all falls
    } else if (this.pos.y <= ground) {
      this.pos.y = ground; this.vel.y = 0; this.onGround = true;
    } else if (this.pos.y - ground < 0.25 && this.vel.y <= 0 && !this.gliding) {
      this.pos.y = ground; this.vel.y = 0; this.onGround = true;
    } else {
      this.onGround = false;
    }
    if (wasAir && this.onGround) {
      const impact = -(this.peakFallVy ?? 0);
      this.gliding = false;
      this.peakFallVy = 0;
      if (impact > 7.5 && this.act?.kind !== 'swing') {
        this.landSquash = Math.min(1, (impact - 6) / 14);
        if (impact > 15.5) { // > ~11 m freefall drop deals scaled fall damage (glider or water prevents it!)
          const dmg = Math.round((impact - 14.5) * 4.2);
          this.shake = Math.max(this.shake, Math.min(0.85, (impact - 13) * 0.08));
          this.onFallDamage?.(dmg, impact);
        }
      }
    }
  }
  /**
   * Onto a wall or a mountainside (this.climb just set): n its outward normal (a slope's own, a wall's level). The holds
   * are found anew; coming at a wall at a run, he runs a step or two up it first.
   */
  startClimb(n) {
    const W = this.climb, run = Math.hypot(this.vel.x, this.vel.z), R = this.model.userData.rig, F = this.climbFrom ??= [0, 1, 2, 3].map(() => new THREE.Vector3());
    if (R?.feet && R.bones.hand_L && R.bones.hand_R) { // where each hand's palm and each foot's toes are now: they go from there to their holds
      this.model.updateMatrixWorld(true);
      F[0].copy(PALM_L).applyMatrix4(R.bones.hand_L.matrixWorld); F[1].copy(PALM_R).applyMatrix4(R.bones.hand_R.matrixWorld);
      for (let i = 0; i < 2; i++) { const f = R.bones[i ? 'foot_R' : 'foot_L']; let best = -Infinity; for (const p of R.feet[i]) { _dir.copy(p).applyMatrix4(f.matrixWorld); const d = -_dir.dot(n); if (d > best) { best = d; F[2 + i].copy(_dir); } } }
      this.cb.begin(n, F);
    } else this.cb.begin(n);
    W.runUp = !W.terrain && this.onGround && run > 4.5 ? RUN_UP : 0;
  }
  /**
   * On a wall (this.climb = its outward normal): W / the keys pushing into the wall climb up, pulling away (or S) climbs
   * down, A / D shuffle sideways. Hanging and climbing cost stamina; Space jumps up the face (or off it, pulling away);
   * X lets go; out of stamina you drop. Over the top edge you pull yourself up onto it (a mantle). The climbing speed
   * follows the limbs' cycle (ClimbBody.surge): a pull after each reach, the same speed on average.
   */
  updateClimb(dt, k, moving, spacePressed = false) {
    const W = this.climb, tx = -W.nz, tz = W.nx, cb = this.cb; // wall tangent
    W.handholdDist ??= 0; W.handholdCount ??= 0; W.leapTimer ??= 0; W.slipTimer ??= 0;
    if (dt <= 0) return; // (a frame of no time: nothing pressed him to the wall, and he was taken to have climbed off its top)
    if (W.mantle) { this.mantleStep(dt); return; }
    const into = moving ? -(_want.x * W.nx + _want.z * W.nz) / (Math.hypot(_want.x, _want.z) || 1) : 0;
    const side = moving ? (_want.x * tx + _want.z * tz) / (Math.hypot(_want.x, _want.z) || 1) : 0;
    const ny = W.ny ?? 0;
    if (W.leap) { this.leapStep(dt); return; }

    // the climbing jump (Space): LEAP_COST of the stamina, 2.2 m up the face (it was 22% and the hold's drain on top
    // through the flight, 26 of 100 a leap: four leaps emptied the bar, and a wall was climbed hand over hand instead)
    if (spacePressed && into >= -0.1 && this.stamina > 0) {
      this.stamina = Math.max(0, this.stamina - LEAP_COST * this.maxStamina);
      W.leap = { t: 0, s: 0 }; cb.mode = 'leap'; cb.k = 0;
      W.vs = W.vu = 0; this.climbMoving = false; this.vel.set(0, 0, 0);
      return;
    } else if ((spacePressed && into < -0.1) || k.has('KeyX') || this.stamina <= 0 || this.dead) {
      // Hop off wall when pulling away + Space, pressing X, or out of stamina
      const jump = spacePressed && this.stamina > 0;
      this.vel.set(W.nx * (jump ? 4 : 1.5), jump ? 5 : 0, W.nz * (jump ? 4 : 1.5));
      if (jump) { this.facing = Math.atan2(W.nx, W.nz); this.wallOff = WALL_OFF; } // (he turns to where he jumps, once clear of the wall)
      this.offFace();
      this.climb = null;
      this.climbCD = 0.6;
      this.land_();
      return;
    }

    W.vs = side * CLIMB_SIDE; // speed over the surface to your left and upward (the hand-over-hand cycle runs on these)
    const upDir = into > 0.3 ? 1 : into < -0.3 ? -1 : 0;
    W.vu = upDir * (W.terrain ? SLOPE_CLIMB : CLIMB_UP);
    const climbSpeed = moving ? Math.hypot(W.vs, W.vu) : 0;

    // Section 3.1.2 Stamina Depletion Curve:
    // dS/dt = -(S_base + S_angle * (1.0 - N_y) + S_move * ||V_climb||)
    const drainRate = computeClimbStaminaDrain(ny, climbSpeed);
    this.stamina = Math.max(0, this.stamina - drainRate * dt);

    // Section 3.1.3 Rain Slip Probability:
    // In rain (Weather.wetness > 0.4), every 4th climbing handhold has an enforced slip check:
    // P(slip) = 0.85 * slopeSteepness -> drops player 1.8m down the wall, costing 15% extra stamina
    const wetness = this.wetness ?? (this.wet ? 0.75 : 0);
    if (moving && upDir > 0) {
      const slipRes = evaluateRainSlip(W, climbSpeed * dt, wetness);
      if (slipRes.slipped) {
        W.slipTimer = 0.45;
        this.stamina = Math.max(0, this.stamina - slipRes.extraStaminaRatio * this.maxStamina);
        if (W.terrain) {
          this.pos.x += W.nx * (slipRes.dropMeters * 0.7);
          this.pos.z += W.nz * (slipRes.dropMeters * 0.7);
          this.pos.y = this.land.heightAt(this.pos.x, this.pos.z);
        } else {
          const ground = this.land.heightAt(this.pos.x, this.pos.z);
          this.pos.y = Math.max(ground, this.pos.y - slipRes.dropMeters);
        }
      }
    }
    const m = moving ? cb.surge() : 0, x0 = this.pos.x, y0 = this.pos.y, z0 = this.pos.z; // (the pace within the cycle)

    if (W.terrain) { // a steep mountainside: move over its surface, feet on the ground
      const L = this.land, h = SLOPE_CLIMB * (W.ny ?? CLIMB_SLOPE) * m; // (its speed over the map)
      this.pos.x += (-W.nx * upDir * h + tx * side * CLIMB_SIDE * m) * dt; this.pos.z += (-W.nz * upDir * h + tz * side * CLIMB_SIDE * m) * dt;
      this.colliders?.resolve(this.pos, 0.4);
      this.pos.y = L.heightAt(this.pos.x, this.pos.z); this.vel.set(0, (this.pos.y - y0) / Math.max(dt, 1e-3), 0); // (a frame of no time: 0 / 0 went on to the camera and the sound)
      cb.advance(Math.hypot(this.pos.x - x0, this.pos.y - y0, this.pos.z - z0));
      const n = L.normalAt(this.pos.x, this.pos.z, _n), nh = Math.hypot(n.x, n.z);
      // the top: the ground a step up the slope is gentle enough to stand on (or it is here already): pull up onto it
      const top = nh < 1e-4 || n.y >= COS_50_DEG + 0.04;
      if (upDir > 0 && nh > 1e-4 && (top || this.gentleAhead(-n.x / nh, -n.z / nh))) { this.beginMantle(-n.x / (nh || 1), -n.z / (nh || 1)); return; }
      if (top) { this.climb = null; this.onGround = true; this.climbCD = 0.3; this.feetDown(); } // gentle again: walk
      else { W.nx = n.x / nh; W.nz = n.z / nh; W.ny = n.y; W.tilt = Math.PI / 2 - Math.acos(n.y); W.vu = upDir * SLOPE_CLIMB; }
      this.climbMoving = moving; this.onGround = !this.climb ? true : this.onGround;
      this.facing = Math.atan2(-W.nx, -W.nz);
      return;
    }
    this.climbMoving = moving; W.tilt = 0;
    this.vel.y = W.vu * m;
    this.vel.x = tx * side * CLIMB_SIDE * m - W.nx * 1.2; this.vel.z = tz * side * CLIMB_SIDE * m - W.nz * 1.2; // keep pressed to the wall
    if (W.runUp > 0) { const d = Math.min(W.runUp, RUN_UP_V * dt); this.vel.y += d / Math.max(dt, 1e-3); W.runUp -= d; this.climbMoving = true; W.vu = Math.max(W.vu, RUN_UP_V); } // (from a run: up a step or two first)
    this.pos.addScaledVector(this.vel, dt);
    // a beam or a rafter over his head stops him going up (it had shoved him sideways, under it or into the wall)
    if (this.pos.y > y0 && this.colliders?.inside(this.pos.x, this.pos.y + BODY_TOP, this.pos.z, 0) && !this.colliders.inside(x0, y0 + BODY_TOP, z0, 0)) { this.pos.y = y0; this.vel.y = 0; }
    const bx = this.pos.x, bz = this.pos.z, hit = this.colliders?.resolve(this.pos, 0.4);
    { const ddx = this.pos.x - x0, ddz = this.pos.z - z0, dn = ddx * W.nx + ddz * W.nz; cb.advance(Math.hypot(ddx - W.nx * dn, this.pos.y - y0, ddz - W.nz * dn)); } // (over the face: not the push into it)
    const ground = this.land.heightAt(this.pos.x, this.pos.z);
    if (this.pos.y <= ground) { this.pos.y = ground; this.climb = null; this.onGround = true; this.vel.set(0, 0, 0); this.feetDown(); this.wallOff = WALL_OFF; return; } // climbed back down (and a step back before turning from the wall: turned at once, the arms and chest swept through it)

    // something jutting out over his head (a roof's eave): reach round its edge and up onto it
    if (upDir > 0) { const e = this.eaveAbove(); if (e) { this.beginMantle(-W.nx, -W.nz, e.top, e.out); return; } }
    // Section 3.1.4 Ledge Grab & Hoist probe check
    const wallYaw = Math.atan2(-W.nx, -W.nz);
    const probe = probeWallAndLedge(this.pos, wallYaw, this.land, this.colliders);
    if (upDir > 0 && probe.isLedgeTop) { this.beginMantle(-W.nx, -W.nz, probe.knee.topY); return; }

    if (hit) { // follow the wall round corners and curves
      const nx = this.pos.x - bx, nz = this.pos.z - bz, nl = Math.hypot(nx, nz);
      if (nl > 1e-5) { W.nx = nx / nl; W.nz = nz / nl; }
    } else if (probe.chest.hit || probe.knee.hit) { // not against it yet (the probe saw it a step away): on to it (it used to hop off at once, a jump into the rock)
      const pn = (probe.chest.hit ? probe.chest : probe.knee).normal, nh = Math.hypot(pn.x, pn.z);
      if (nh > 1e-4) { W.nx = pn.x / nh; W.nz = pn.z / nh; }
      this.pos.x -= W.nx * 3 * dt; this.pos.z -= W.nz * 3 * dt; this.colliders?.resolve(this.pos, 0.4);
    } else { // past the top edge (or off the side): pull up and over
      this.vel.set(-W.nx * 2.5, this.vel.y > 0 ? 4 : 0, -W.nz * 2.5); this.climb = null; this.climbCD = 0.3; this.onGround = false;
    }
    this.facing = Math.atan2(-W.nx, -W.nz);
  }
  /**
   * Climbing a wall up under something that juts out over his head (a roof's eave, a balcony, a rock's brow): how far out
   * from where he hangs its edge is and the top of it there, if he can reach round it ({ out, top }); null if nothing is
   * over his head, or its edge is out of reach.
   */
  eaveAbove() {
    const W = this.climb, C = this.colliders, p = this.pos; if (!C) return null;
    if (!C.inside(p.x - W.nx * 0.3, p.y + 1.85, p.z - W.nz * 0.3, 0.12)) return null; // (nothing over his head, between him and the wall)
    let last = -Infinity, lastT = 0;
    for (let t = 0; t <= EAVE_OUT + 1e-6; t += 0.1) { // out along the wall's normal: the tops of what is over him, until it ends
      const x = p.x + W.nx * t, z = p.z + W.nz * t, top = C.floorAt(x, z, p.y + EAVE_UP[1], 0, 0);
      if (top < p.y + EAVE_UP[0]) { if (last === -Infinity) return null; break; } // (past its edge: nothing over him, or only the ground and a veranda below)
      last = top; lastT = t;
      if (t >= EAVE_OUT) return null; // (it goes on out of reach)
    }
    if (lastT < 0.2) return null;
    // room for his body on it (on the roof, where the mantle puts him: 0.45 in from its edge), or it was a rafter under
    // the eave, against the wall, the roof over it still out of reach: climb on (pulled up onto the rafters, he was
    // pushed out of the wall on its far side, into the house)
    for (const t of [lastT, lastT - 0.45]) {
      const x = p.x + W.nx * t, z = p.z + W.nz * t, y = t === lastT ? last : Math.max(last, C.floorAt(x, z, last + 0.6, 1.2, 0));
      for (const h of EAVE_ROOM) if (C.inside(x, y + h, z, 0.3)) return null;
    }
    return { out: lastT, top: last };
  }
  /** Is there something to walk on a step ahead (a roof, a ramp: not too steep, clear above), so the wall probes are not a wall? */
  walkableAhead() {
    const C = this.colliders, p = this.pos; if (!C) return false;
    const ax = p.x + Math.sin(this.facing) * 0.6, az = p.z + Math.cos(this.facing) * 0.6, top = C.floorAt(ax, az, p.y + 0.6 * WALK_SLOPE + STEP_UP, 0, 0);
    return top > p.y - 0.4 && !C.inside(ax, top + 0.9, az, 0) && !C.inside(ax, top + 1.6, az, 0);
  }
  /** Is the ground a step up the slope (ux, uz: uphill) gentle enough to stand on? */
  gentleAhead(ux, uz) {
    const x = this.pos.x + ux * 0.9, z = this.pos.z + uz * 0.9;
    return this.land.normalAt(x, z, _dir).y >= COS_50_DEG + 0.04 && this.land.heightAt(x, z) > this.pos.y;
  }
  /**
   * The climbing jump in flight (this.climb.leap): a crouch, a spring LEAP_UP m up the face, the catch. The spring paid its
   * stamina as it began (updateClimb); reaching the top on the way up pulls him over it.
   */
  leapStep(dt) {
    const W = this.climb, J = W.leap, cb = this.cb, L = this.land;
    J.t += dt; const kk = Math.min(1, J.t / LEAP_T); cb.k = kk;
    const s = kk < 0.18 ? -0.08 * THREE.MathUtils.smoothstep(kk, 0, 0.18) : -0.08 + (LEAP_UP + 0.08) * (1 - Math.pow(1 - Math.min(1, (kk - 0.18) / 0.6), 3));
    const ds = s - J.s; J.s = s; // (in the air between holds nothing drains: the spring paid for it)
    W.vs = 0; W.vu = ds / Math.max(dt, 1e-3); this.climbMoving = false;
    if (W.terrain) { // up the slope, on it
      const y0 = this.pos.y, h = ds * (W.ny ?? CLIMB_SLOPE);
      this.pos.x -= W.nx * h; this.pos.z -= W.nz * h; this.colliders?.resolve(this.pos, 0.4);
      this.pos.y = L.heightAt(this.pos.x, this.pos.z); this.vel.set(0, (this.pos.y - y0) / Math.max(dt, 1e-3), 0);
      const n = L.normalAt(this.pos.x, this.pos.z, _n), nh = Math.hypot(n.x, n.z);
      if (ds > 0 && nh > 1e-4 && (n.y >= COS_50_DEG + 0.04 || this.gentleAhead(-n.x / nh, -n.z / nh))) { W.leap = null; this.beginMantle(-n.x / nh, -n.z / nh); return; }
      if (nh > 1e-4 && n.y < COS_50_DEG + 0.04) { W.nx = n.x / nh; W.nz = n.z / nh; W.ny = n.y; }
    } else {
      this.pos.y += ds; this.vel.set(0, ds / Math.max(dt, 1e-3), 0);
      this.colliders?.resolve(this.pos, 0.4);
      if (ds > 0) { // the top on the way up: over it
        const probe = probeWallAndLedge(this.pos, Math.atan2(-W.nx, -W.nz), L, this.colliders);
        if (probe.isLedgeTop || (!probe.chest.hit && !probe.knee.hit)) { W.leap = null; this.beginMantle(-W.nx, -W.nz, probe.knee.hit ? probe.knee.topY : this.pos.y + 0.35); return; }
      }
    }
    this.facing = Math.atan2(-W.nx, -W.nz);
    if (kk >= 1) { // caught: new holds
      W.leap = null; cb.mode = 'climb'; cb.regrip(); this.vel.set(0, 0, 0);
      if (this.stamina <= 0) { this.vel.set(W.nx * 1.5, 0, W.nz * 1.5); this.offFace(); this.climb = null; this.climbCD = 0.6; this.land_(); }
    }
  }
  /**
   * Over the top (this.climb.mantle): the hands on the edge, the body pulled up until the hips are level with it, a foot
   * up onto the top and the other after it, and stand. ux, uz: level, into the wall (up the slope); top: the wall's top
   * (a mountainside: none, he climbs out up the ground); out: m out from him to the edge of an eave over him (eaveAbove:
   * he swings out under it, the hands on its edge, and comes up onto it there, outside the wall).
   */
  beginMantle(ux, uz, top = null, out = 0) {
    const W = this.climb, cb = this.cb, p = this.pos, terrain = top == null, L = this.land;
    const M = W.mantle = { t: 0, dur: terrain ? MANTLE_SLOPE_T : out ? EAVE_T : MANTLE_T, terrain, ux, uz, top: top ?? p.y, x0: p.x, y0: p.y, z0: p.z, off: cb.off.clone(), out, inw: out ? -(out - 0.45) : 0.95 };
    if (terrain) { // the hands on the ground a step up, where he will stand a little further on
      cb.lip.set(p.x + ux * 0.75, 0, p.z + uz * 0.75); cb.lip.y = L.heightAt(cb.lip.x, cb.lip.z); L.normalAt(cb.lip.x, cb.lip.z, cb.lipN);
      cb.stand.set(p.x + ux * 0.95, 0, p.z + uz * 0.95); cb.stand.y = L.heightAt(cb.stand.x, cb.stand.z); L.normalAt(cb.stand.x, cb.stand.z, cb.standN);
    } else { // (p is a collision radius off the wall: the edge is 0.4 m in)
      const ry = Math.max(p.y, top - 0.95); M.ry = ry;
      const lip = out ? -(out - 0.12) : 0.5; // (the hands 10 cm in from the edge: of the wall's top, or the eave's out there)
      cb.lip.set(p.x + ux * lip, top, p.z + uz * lip); cb.stand.set(p.x + ux * M.inw, top, p.z + uz * M.inw); cb.lipN.set(0, 1, 0); cb.standN.set(0, 1, 0);
      if (out) { const st = this.colliders?.floorAt(cb.stand.x, cb.stand.z, top + 0.6, 1.2, 0) ?? -Infinity; if (st > -Infinity) cb.stand.y = M.top = st; } // (a roof slopes: where the feet come to stand)
      const d = surfaceRay(this.climbWorld ??= { land: L, colliders: this.colliders }, cb.lip.x, top + 0.6, cb.lip.z, 0, -1, 0, 1.2); // (the top as it really is there)
      if (!Number.isNaN(d)) cb.lip.y = top + 0.6 - d;
    }
    cb.mode = 'mantle'; cb.k = 0; cb.slopeTop = terrain; this.vel.set(0, 0, 0); W.vs = 0; W.vu = 0; this.climbMoving = false;
    this.facing = Math.atan2(ux, uz);
  }
  mantleStep(dt) {
    const W = this.climb, M = W.mantle, cb = this.cb, p = this.pos, SS = THREE.MathUtils.smoothstep;
    M.t += dt; const u = Math.min(1, M.t / M.dur); cb.k = u;
    const y0 = p.y, px = p.x, pz = p.z;
    if (M.terrain) { // up the ground onto the top
      const d = 0.95 * SS(u, 0.15, 0.95);
      p.x = M.x0 + M.ux * d; p.z = M.z0 + M.uz * d; p.y = this.land.heightAt(p.x, p.z);
    } else { // hips up level with the edge, then the feet over it, then in to stand
      const rise = SS(u, 0, 0.42), over = SS(u, 0.42, 0.68), inward = M.inw * SS(u, 0.64, 0.97); // (in only once the feet are about level with the top)
      const swing = M.out ? (M.out + 0.3) * SS(u, 0.03, 0.4) * (1 - SS(u, 0.64, 0.97)) : 0; // (under an eave: out round its edge, hanging from it, then in over it)
      p.y = M.y0 + (M.ry - M.y0) * rise + (M.top - M.ry) * over;
      p.x = M.x0 + M.ux * (inward - swing); p.z = M.z0 + M.uz * (inward - swing);
      if (u >= 0.64) this.colliders?.resolve(p, 0.4, STEP_UP, WALK_SLOPE); // never wedge inside adjacent building walls/eaves
    }
    if (u < 0.45) cb.advance(Math.abs(p.y - y0) + Math.hypot(p.x - px, p.z - pz)); // (the feet keep climbing while the hands hold the edge)
    this.vel.set(0, (p.y - y0) / Math.max(dt, 1e-3), 0); W.vu = this.vel.y; W.vs = 0;
    this.facing = Math.atan2(M.ux, M.uz);
    if (u >= 1) {
      this.colliders?.resolve(p, 0.4, STEP_UP, WALK_SLOPE);
      this.climb = null; this.climbCD = 0.25; this.onGround = true; this.vel.set(0, 0, 0); cb.mode = 'climb'; this.feetDown();
    }
  }
  /**
   * Off a wall onto his feet: the feet stand on the ground at once (feetIK at full weight) while the climbing pose eases
   * out over them. Easing the feet in too, the climb's lowered hips put them 4-10 cm into the floor for a frame or two.
   */
  feetDown() { const I = this.model.userData.rig?.ik; if (I) I.w = 1; }
  /**
   * Letting go of a mountainside: the feet origin is on the ground itself there, so it goes out to where the body is
   * (the model stays where it was, cb.off taking up the difference). Left on the slope, the falling clip's legs hung
   * 15-25 cm into it as he dropped. (On a wall it is a collision radius off it already.)
   */
  offFace() {
    if (!this.climb?.terrain) return;
    _dir.copy(this.cb.n).multiplyScalar(CLIMB_STAND + 0.1); this.pos.add(_dir); this.cb.off.sub(_dir);
  }
  finishUpdate(dt, t, act, busy, swimming) {
    // the world's edge: out at sea past SEA_EDGE the currents turn him back (main.ts says so)
    this.atEdge = Math.abs(this.pos.x) > SEA_EDGE || Math.abs(this.pos.z) > SEA_EDGE;
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, -SEA_EDGE, SEA_EDGE); this.pos.z = THREE.MathUtils.clamp(this.pos.z, -SEA_EDGE, SEA_EDGE);
    const climbing = !!this.climb, cb = this.cb, C = this.climb;
    if (climbing) { // the face in front of him, where the body and each hand and foot go on it (player/Climbing.ts)
      cb.update(dt, this.pos, this.climbWorld ??= { land: this.land, colliders: this.colliders }, !!this.climbMoving, C.vs ?? 0, C.vu ?? 0);
      if (!C.mantle) this.facing = cb.yaw;
    }
    this.speed = climbing ? (Math.abs(this.vel.y) > 0.1 || Math.hypot(this.vel.x, this.vel.z) > 1.3 ? LOCO.default.walk : 0) : Math.hypot(this.vel.x, this.vel.z);
    // turning: quick like Link (a sharp reversal pivots faster), leaning into the turn with speed; running tips the body
    // forward a little; on a wall or mountainside the body lies along the surface
    let d = this.facing - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    if (this.wallOff > 0) { this.wallOff -= dt; d = 0; } // (pushing off a wall: facing it until clear of it)
    const turn = d * Math.min(1, dt * (busy || climbing ? 25 : Math.abs(d) > 2 ? 18 : 12)); this.yaw += turn;
    const run = climbing || busy || swimming || !this.onGround ? 0 : this.speed;
    const leanTo = act?.kind === 'roll' && act.style === 'side' ? act.side * 0.45 // (leaning into a sidestep)
      : this.gliding ? THREE.MathUtils.clamp(-(turn / Math.max(dt, 1e-3)) * 0.14, -0.36, 0.36)
      : THREE.MathUtils.clamp(-(turn / Math.max(dt, 1e-3)) * run * 0.012, -0.32, 0.32);
    this.lean = (this.lean ?? 0) + (leanTo - (this.lean ?? 0)) * Math.min(1, dt * 8);
    // Bamboo-and-Silk Wind Glider unfurl spring & fluttering ribbons
    this.gliderOpen = THREE.MathUtils.clamp((this.gliderOpen ?? 0) + (this.gliding ? dt * 7.5 : -dt * 9.0), 0, 1);
    if (this.glider) {
      const go = this.gliderOpen;
      this.glider.visible = go > 0.01;
      if (go > 0.01) {
        const s = go * go * (3 - 2 * go);
        this.glider.scale.set(0.35 + 0.65 * s, 0.35 + 0.65 * s, s);
        const ribs = this.glider.userData.ribbons;
        if (ribs) for (let i = 0; i < ribs.length; i++) {
          ribs[i].rotation.y = Math.sin(t * 14 + i * 2.1) * 0.22;
          ribs[i].rotation.z = -0.15 + Math.cos(t * 11 + i) * 0.14 + (this.updraft > 0.1 ? 0.35 : 0);
        }
      }
    }
    this.crouchW = THREE.MathUtils.clamp((this.crouchW ?? 0) + (this.crouching ? dt * 7.5 : -dt * 8.5), 0, 1);
    this.landSquash = Math.max(0, (this.landSquash ?? 0) - dt * 4.5);
    // afloat: the stroke (swimPose) chosen by how he moves, the body tilted forward to it and floated on the waves with the
    // shoulders just under the surface (the body pivots at the feet: lifted, and drawn back to keep the hips over him)
    const S = this.swim ??= { k: 0, ph: 0, w: [1, 0, 0], beta: 0 }, afloat = swimming && !climbing && !this.onGround;
    S.k = THREE.MathUtils.clamp(S.k + (afloat ? dt / SWIM_IN : -dt / SWIM_OUT), 0, 1);
    let bob = 0, sub = 0;
    if (S.k > 0) {
      const go = this.speed > 0.6, fast = go && this.swimSprint, W = S.w, e = Math.min(1, dt * 4);
      W[0] += ((go ? 0 : 1) - W[0]) * e; W[1] += ((go && !fast ? 1 : 0) - W[1]) * e; W[2] += ((fast ? 1 : 0) - W[2]) * e;
      const sum = W[0] + W[1] + W[2]; W[0] /= sum; W[1] /= sum; W[2] /= sum;
      S.ph = (S.ph + dt * (SW.rate[0] * W[0] + SW.rate[1] * W[1] + SW.rate[2] * W[2])) % 1;
      const u = S.ph * Math.PI * 2;
      bob = W[0] * 0.025 * Math.sin(u * 2) + W[1] * 0.05 * Math.sin(u - 0.9) + W[2] * 0.02 * Math.sin(u * 2); // (the breaststroke rises on the pull, sinks in the glide)
      sub = SW.sub[0] * W[0] + SW.sub[1] * W[1] + SW.sub[2] * W[2];
    }
    const lie = SW.beta[0] * S.w[0] + SW.beta[1] * S.w[1] + SW.beta[2] * S.w[2];
    this.hurtLean = (this.hurtLean ?? 0) * Math.exp(-11 * dt);
    if (this.hurtLean < 0.002) this.hurtLean = 0;
    const braceTilt = (this.stopBrace ?? 0) * 0.14 + this.hurtLean; // brief athletic weight-plant & hit-recoil pitch
    const pitchTo = S.k > 0 ? -lie * S.k : -Math.min(0.14, run * 0.012) + braceTilt;
    this.pitch = (this.pitch ?? 0) + (pitchTo - (this.pitch ?? 0)) * Math.min(1, dt * 10);
    this.model.position.copy(this.pos);
    if (S.k > 0) {
      const b = S.beta = Math.max(0, -this.pitch), W = waterAt(this.pos.x, this.pos.z, _water), k = S.k * S.k * (3 - 2 * S.k);
      const surf = waterSurfaceAt(this.pos.x, this.pos.z);
      const surfaceY = surf > 0.05 ? surf + Math.sin(t * 2.6) * 0.025 : W.x;
      this.model.position.y += (surfaceY - SW.shoulder * Math.cos(b) - sub + bob - this.pos.y) * k;
      const back = SW.hips * Math.sin(b) * k; this.model.position.x -= Math.sin(this.yaw) * back; this.model.position.z -= Math.cos(this.yaw) * back;
    }
    // on a face the body lies along it, where ClimbBody puts it: eased on and off (after letting go, from where it last was);
    // going over the top, from there to standing on it, leaning forward over the edge on the way
    cb.w = THREE.MathUtils.clamp(cb.w + (climbing ? dt / CLIMB_IN : -dt / CLIMB_OUT), 0, 1);
    if (climbing) {
      cb.bodyPitch = cb.pitch;
      if (C.mantle) {
        const M = C.mantle, u = M.t / M.dur, k = THREE.MathUtils.smoothstep(u, 0.4, 0.9);
        cb.off.copy(M.off).multiplyScalar(1 - k);
        cb.bodyPitch = cb.pitch * (1 - k) - (M.terrain ? 0.25 : 0.5) * Math.sin(Math.PI * THREE.MathUtils.clamp((u - 0.3) / 0.65, 0, 1));
      }
    }
    const cw = cb.w * cb.w * (3 - 2 * cb.w);
    if (cw > 0) this.model.position.addScaledVector(cb.off, cw);
    this.model.userData.swim = S.k > 0 && !climbing ? S : null;
    this.model.rotation.order = 'YXZ'; // heading, then roll (lean) about the facing axis, then pitch
    this.model.rotation.set(this.lean, this.yaw - Math.PI / 2, this.pitch + ((cb.bodyPitch ?? 0) - this.pitch) * cw);
    this.model.userData.climbing = climbing ? cb : null; // (climbPose: the holds)
    this.model.userData.glide = this.gliderOpen ?? 0;
    this.model.userData.crouch = this.crouchW ?? 0;
    this.model.userData.blocking = !!this.blocking;
    this.model.userData.bowAimW = this.aimingBow || this.bowDraw != null ? 1 : 0;
    this.model.userData.bowPitch = -this.camPitch; // + = aiming up toward sky, - = aiming down off cliffs
    this.model.userData.deadT = this.dead ? (this.model.userData.deadT ?? 0) + dt : null;
    this.model.userData.charge = this.charge;
    if (this.landSquash > 0.01) this.model.position.y -= Math.sin(this.landSquash * Math.PI) * 0.16;
    if ((this.stopBrace ?? 0) > 0.05) this.model.position.y -= this.stopBrace * 0.05;
    // climbing: the idle clip underneath, arms and legs posed by climbPose
    const air = !climbing && !this.onGround && !swimming && !busy;
    // the jump clips' phase: vertical speed in the air and how fast you were running; the landing clip after touchdown
    // from a real fall (a step down a slope is not a landing)
    const ud = this.model.userData;
    if (air) { ud.air = { vy: this.vel.y, run: THREE.MathUtils.smoothstep(this.speed, 2.5, 6) }; this.airVy = this.vel.y; }
    else if (ud.air) { if (this.airVy < -3 && !swimming) ud.landT = 0; ud.air = null; } // (not into the sea: he swims)
    if (ud.landT != null && (ud.landT += dt) > LAND_T) ud.landT = null;
    // standing with the camera swung round in front of him, he looks at it (lookPose): his face, not the top of his kasa
    const LK = ud.look ??= { yaw: 0, up: 0, w: 0 }, cam = this.camera.getWorldPosition(_lookCam), cx = cam.x - this.pos.x, cz = cam.z - this.pos.z, ch = Math.hypot(cx, cz);
    let da = Math.atan2(cx, cz) - this.yaw; da = Math.atan2(Math.sin(da), Math.cos(da));
    const still = !climbing && !swimming && !busy && !act && !this.blocking && !this.aimingBow && this.onGround && this.speed < 0.3 && !this.dead && !ud.talking && !ud.fish && ud.kneel == null && this.bowDraw == null && this.charge == null && ch < 14;
    const lookW = still ? THREE.MathUtils.smoothstep(Math.cos(da), -0.2, 0.35) : 0, ek = Math.min(1, dt * 5);
    LK.w += (lookW - LK.w) * Math.min(1, dt * (lookW > LK.w ? 2.5 : 8)); // (turns to it unhurried, away at once when he moves)
    LK.yaw += (THREE.MathUtils.clamp(da, -1.1, 1.1) - LK.yaw) * ek;
    LK.up += (THREE.MathUtils.clamp(Math.atan2(cam.y - this.pos.y - 1.6, ch) * 0.85, -0.2, 0.5) - LK.up) * ek;
    const stroke = S.k > 0.5; // (wading, chest-deep on the bottom: he walks)
    animateWanderer(this.model, t - this.timeLag, act?.kind === 'swing' || climbing || stroke ? 0 : this.speed, air, climbing || swimming ? null : act);
    this.waterFx(afloat, air);
    this.updateCamera(this.camDt ?? dt);
  }
  /**
   * The water round him (world/SwimFx.ts, this.swimFx when the game has one): where swimPose says a hand met the water, a
   * splash and a ring at that hand; landing in the sea from a height, a burst. Read by SwimFx.update in this.swimmer.
   */
  waterFx(afloat, air) {
    const F = this.swimFx, R = this.model.userData.rig, M = this.swimmer ??= { floating: false, wading: false, x: 0, z: 0, y: 0, yaw: 0, speed: 0 };
    const surfY = waterSurfaceAt(this.pos.x, this.pos.z);
    M.floating = afloat; M.wading = !afloat && !air && this.pos.y < surfY - 0.12 && this.onGround;
    M.x = this.pos.x; M.z = this.pos.z; M.y = surfY; M.yaw = this.yaw; M.speed = this.speed;
    if (afloat && !this.wasAfloat && this.wasAir && (this.airVy ?? 0) < -4 && F) { // (in from a height)
      const v = Math.min(1, -this.airVy / 14); F.splash(this.pos.x, this.pos.z, 8 + Math.round(10 * v), 2.5 + 3 * v); F.ring(this.pos.x, this.pos.z, 2.2 + 1.5 * v, 1.8, 1); F.ring(this.pos.x, this.pos.z, 1.2, 1.1, 0.8);
    }
    this.wasAfloat = afloat; this.wasAir = air;
    const ev = R?.swimEv; if (!ev) return;
    R.swimEv = 0;
    if (!F || !afloat) return;
    this.model.updateMatrixWorld(true); // (only on the frames a hand meets the water)
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    for (const [bit, n] of SPLASH_HANDS) {
      if (!(ev & bit) || !R.bones[n]) continue;
      R.bones[n].getWorldPosition(_water);
      if (bit < 4) { F.splash(_water.x, _water.z, 5, 2.2, this.yaw); F.ring(_water.x, _water.z, 0.8, 1.2, 0.9); } // (a hand coming down onto the water in the crawl)
      else { F.splash(_water.x, _water.z, 2, 1.2, this.yaw); F.ring(_water.x, _water.z, 0.6, 1.0, 0.6); } // (hands shot forward at the surface)
    }
    if (ev & 8) F.ring(this.pos.x + fx * 0.5, this.pos.z + fz * 0.5, 1.3, 1.4, 0.7); // (the shoulders surging up on the pull)
  }
  /** Should the camera still end up inside the big body close by, that body is not drawn: seeing out beats a black screen. */
  hideBody() {
    const big = this.bigBody, p = this.camera.position, hide = big && big.inBody(p.x, p.y, p.z) < 0.85 ? big : null;
    if (this.camHidden && this.camHidden !== hide) { this.camHidden.model.visible = true; this.camHidden = null; }
    if (hide) { hide.model.visible = false; this.camHidden = hide; }
  }
  updateCamera(dt) {
    const c = this.camera;
    const aiming = !!(this.aimingBow || this.bowDraw != null);
    const inCombat = !aiming && !this.climb && !this.gliding && (!!this.lockTarget || !!this.gear.drawn);

    // 1. Smooth spring-damped zoom & camera mode blend weights (Exploration <-> Combat <-> Bow Over-the-Shoulder <-> Glide)
    this.camDistTarget ??= this.camDist;
    this.camDist += (this.camDistTarget - this.camDist) * (1 - Math.exp(-dt * 11));
    if (!aiming) this.bowZoomTarget = Math.max(0, (this.bowZoomTarget ?? 0) - dt * 2.5);
    this.bowZoom = (this.bowZoom ?? 0) + ((this.bowZoomTarget ?? 0) - (this.bowZoom ?? 0)) * (1 - Math.exp(-dt * 12));
    this.aimCamW = THREE.MathUtils.clamp((this.aimCamW ?? 0) + (aiming ? dt * 9.5 : -dt * 7.5), 0, 1);
    this.combatCamW = THREE.MathUtils.clamp((this.combatCamW ?? 0) + (inCombat ? dt * 4.5 : -dt * 3.5), 0, 1);
    this.glideCamW = THREE.MathUtils.clamp((this.glideCamW ?? 0) + (this.gliding ? dt * 4.2 : -dt * 4.2), 0, 1);
    const aimE = this.aimCamW * this.aimCamW * (3 - 2 * this.aimCamW);
    const combE = this.combatCamW * this.combatCamW * (3 - 2 * this.combatCamW);
    const glideE = this.glideCamW * this.glideCamW * (3 - 2 * this.glideCamW);

    if (c.isPerspectiveCamera) {
      if (this.fovTo != null) { // (a spur kicks it out, world/Horse.ts: eased there and back, whoever is in control by then)
        c.fov += (this.fovTo - c.fov) * Math.min(1, dt * 7);
        if (Math.abs(c.fov - this.fovTo) < 0.03) { c.fov = this.fovTo; this.fovTo = null; }
        c.updateProjectionMatrix();
      } else {
        // Dynamic BotW FOV: smooth Bow Sniper Zoom (50 -> 26 deg), crisp sprint/glider speed expansion (60 -> 66 deg)
        const exploreFov = 60 + 6 * glideE + (this.speed > 7.5 && this.onGround ? 4.5 : 0) * (1 - glideE);
        const bowFov = 50 - 24 * this.bowZoom - 3 * (this.bowDraw ?? 0);
        const wantFov = exploreFov + (bowFov - exploreFov) * aimE;
        if (Math.abs(c.fov - wantFov) > 0.03) {
          c.fov += (wantFov - c.fov) * (1 - Math.exp(-dt * (aiming ? 12 : 6.5)));
          c.updateProjectionMatrix();
        }
      }
    }

    const idleLookMs = performance.now() - (this.lookT ?? 0);
    // 2. BotW ZL Lock-On gentle camera tracking: smoothly keeps the locked enemy framed ahead without fighting manual aim
    if (this.lockTarget && !this.lockTarget.dead && !this.climb && !aiming && idleLookMs > 220) {
      const lx = this.lockTarget.pos.x - this.pos.x, lz = this.lockTarget.pos.z - this.pos.z;
      const wantYaw = Math.atan2(-lx, -lz);
      let dy = wantYaw - this.camYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.camYaw += dy * Math.min(1, dt * 5.5);
      const wantPitch = THREE.MathUtils.clamp(0.14 - (this.lockTarget.pos.y - this.pos.y) * 0.04, -0.15, 0.45);
      this.camPitch += (wantPitch - this.camPitch) * Math.min(1, dt * 4.0);
    } else if (!aiming && !this.climb && !this.lockTarget && this.onGround && this.speed > 2.2 && idleLookMs > 1200) {
      // Gentle exploration terrain-slope pitch assist when running uphill/downhill (yields instantly to manual mouse/stick)
      const h0 = this.land.heightAt(this.pos.x, this.pos.z);
      const hAhead = this.land.heightAt(this.pos.x + Math.sin(this.yaw) * 4.5, this.pos.z + Math.cos(this.yaw) * 4.5);
      const slope = THREE.MathUtils.clamp((hAhead - h0) / 4.5, -0.6, 0.6);
      const wantPitch = THREE.MathUtils.clamp(0.16 - slope * 0.24, -0.06, 0.36);
      this.camPitch += (wantPitch - this.camPitch) * Math.min(1, dt * 1.4);
    }

    // 3. Cinematic camera orbit during Guard Break visceral strikes (Section 4.1.4)
    if (this.visceralCamOrbit && this.visceralCamOrbit.t < this.visceralCamOrbit.dur) {
      this.visceralCamOrbit.t += dt;
      const u = Math.min(1, this.visceralCamOrbit.t / this.visceralCamOrbit.dur);
      const angle = this.facing + Math.PI * 0.65 + u * Math.PI * 0.55;
      const r = 2.65;
      _tgt.copy(this.pos).y += 1.35;
      _want.set(this.pos.x + Math.sin(angle) * r, this.pos.y + 1.55, this.pos.z + Math.cos(angle) * r);
      if (this.bigBody && this.bigBody.inBody(_want.x, _want.y, _want.z) < 1.1) this.visceralCamOrbit = null; // (it would swing into the Warden's body)
      else { c.position.lerp(_want, 1 - Math.exp(-dt * 18)); c.lookAt(_tgt); this.hideBody(); return; }
    } else if (this.visceralCamOrbit) {
      this.visceralCamOrbit = null;
    }

    // a Warden's body behind him (a dash went through it): the camera comes round to its open side, with the Warden in view.
    if (this.camBlocked && this.bigBody && !this.climb && !aiming && idleLookMs > 350) {
      const b = this.bigBody.pos; let da = Math.atan2(this.pos.x - b.x, this.pos.z - b.z) - this.camYaw; da = Math.atan2(Math.sin(da), Math.cos(da));
      this.camYaw += THREE.MathUtils.clamp(da * dt * 6, -dt * 5, dt * 5);
    }

    // 4. Blended target framing: Exploration / Combat / Over-the-Shoulder Bow Aim / Wind Glider
    const targetY = 1.62 + 0.06 * combE - 0.14 * glideE - 0.04 * aimE - (this.crouchW ?? 0) * 0.22;
    _tgt.copy(this.pos).y += targetY;
    _dir.set(Math.sin(this.camYaw) * Math.cos(this.camPitch), Math.sin(this.camPitch), Math.cos(this.camYaw) * Math.cos(this.camPitch));
    _rt.set(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));
    // over the shoulder; centred on a wall; crisp right-shoulder framing when aiming bow
    const front = THREE.MathUtils.smoothstep(Math.cos(this.camYaw - this.yaw), 0.2, 0.8);
    const exploreShoulder = (this.climb && !this.climb.terrain) ? 0 : (0.52 - 0.10 * combE) * (1 - 0.82 * front);
    let targetShoulder = exploreShoulder + (0.76 - exploreShoulder) * aimE;
    // Narrow doorways & tight interiors: slide shoulder offset back to center if it would poke into a wall
    if (this.colliders && Math.abs(targetShoulder) > 0.04) {
      _n.copy(_tgt).addScaledVector(_rt, targetShoulder);
      if (this.colliders.inside(_n.x, _n.y, _n.z, 0.28)) targetShoulder = 0;
    }
    this.shoulder = (this.shoulder ?? 0.52) + (targetShoulder - (this.shoulder ?? 0.52)) * (1 - Math.exp(-dt * 11));
    _tgt.addScaledVector(_rt, this.shoulder);

    // Distance blending: wider in combat & gliding, tight over-the-shoulder when aiming bow, indoors capped smoothly
    const exploreDist = Math.min(20, this.camDist + 0.72 * combE + 1.15 * glideE);
    const bowDist = 2.15 - 0.38 * this.bowZoom;
    const baseDist = exploreDist + (bowDist - exploreDist) * aimE;
    const capTo = Math.min(baseDist, this.camCap ?? Infinity);
    this.camSlow = Math.max(0, (this.camSlow ?? 0) - dt); // (just off the horse: the camera comes back in without a lurch)
    const distRate = aiming ? 12 : (capTo < (this.camNow ?? baseDist) && this.camSlow <= 0 ? 7.5 : 3.5);
    this.camNow = (this.camNow ?? baseDist) + (capTo - (this.camNow ?? baseDist)) * (1 - Math.exp(-dt * distRate));
    let dist = this.camNow;
    _want.copy(_tgt).addScaledVector(_dir, dist);

    const S = this.slowCam, e = S?.e ?? 0;
    if (e > 1e-3) { // Ghost Cuts (player/Combat.js slowMo): out wide to the side, him and the foe both in the frame
      const m = S.mob, ax = m.pos.x - this.pos.x, az = m.pos.z - this.pos.z, sep = Math.hypot(ax, az), size = m.radius ?? 1;
      if (S.ux == null) { S.ux = ax / (sep || 1); S.uz = az / (sep || 1); }
      else if (sep > size) {
        const cur = Math.atan2(S.ux, S.uz); let d = Math.atan2(ax, az) - cur; d = Math.atan2(Math.sin(d), Math.cos(d));
        const a = cur + THREE.MathUtils.clamp(d, -dt * 1.5, dt * 1.5); S.ux = Math.sin(a); S.uz = Math.cos(a);
      }
      const ux = S.ux, uz = S.uz, along = THREE.MathUtils.clamp(Math.min(sep * 0.45, sep - size - 1), 0, sep), D = THREE.MathUtils.clamp(sep * 0.9 + size * 2.2 + 3.4, 6.5, 22);
      _cT.set(this.pos.x + ux * along, this.pos.y + 1.15 + Math.min(size, 4) * 0.3, this.pos.z + uz * along);
      _cW.set(_cT.x + uz * S.side * D - ux * D * 0.3, _cT.y + 1.3 + D * 0.16, _cT.z - ux * S.side * D - uz * D * 0.3);
      _tgt.lerp(_cT, e); _want.lerp(_cW, e); dist = _tgt.distanceTo(_want);
    }

    // 5. Multi-probe terrain + wall/ceiling/rock/tree collision prevention along the entire boom (zero clipping!)
    const minClear = aiming ? 0.56 : 0.72; // minimum clearance radius from character's head/hat
    const minOcc = Math.min(1, minClear / Math.max(0.5, dist));
    let occ = 1; // share of the distance the camera can stay out (1: nothing in the way)
    const steps = Math.max(5, Math.ceil(dist / 0.22));
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      _n.lerpVectors(_tgt, _want, u);
      if (this.colliders && this.colliders.inside(_n.x, _n.y, _n.z, 0.34)) {
        occ = Math.max(minOcc, (i - 1.5) / steps);
        break;
      }
      const gh = this.land.heightAt(_n.x, _n.z) + 0.48;
      if (_n.y < gh && u > 0.22) {
        // Lift endpoint above terrain ridge without snapping boom into head unless completely buried
        if (i === steps) _want.y = Math.max(_want.y, gh + 0.12);
        else _want.y = Math.max(_want.y, gh + (gh - _n.y) * 0.65);
      }
    }
    const gEnd = this.land.heightAt(_want.x, _want.z) + 0.58;
    if (_want.y < gEnd) _want.y = gEnd;

    const big = this.bigBody; // (Combat.update) the same for a Warden's body behind him
    this.camBlocked = false;
    if (big) {
      const bSteps = Math.ceil(dist * occ / 0.35), wide = e > 0.5, lim = wide ? 1 : 1.5;
      for (let i = wide ? Math.min(bSteps, 5) : 1; i <= bSteps; i++) {
        _n.lerpVectors(_tgt, _want, occ * i / bSteps);
        if (big.inBody(_n.x, _n.y, _n.z) < lim) { occ *= Math.max(minOcc, (i - 1) / bSteps); this.camBlocked = occ < 0.8; break; }
      }
    }
    // Pull in crisply when obstructed, ease back out smoothly (no camera jitter on doorways/pillars)
    const occRate = occ < (this.camOcc ?? 1) ? 16 : 3.2;
    this.camOcc = (this.camOcc ?? 1) + (occ - (this.camOcc ?? 1)) * (1 - Math.exp(-dt * occRate));
    _want.lerpVectors(_tgt, _want, Math.max(minOcc, this.camOcc));
    // Re-verify terrain & ceiling clearance at the final occluded position (handles steep cliffs & low interior roofs!)
    const gFinal = this.land.heightAt(_want.x, _want.z) + 0.46;
    if (_want.y < gFinal) _want.y = gFinal;
    if (this.colliders && this.colliders.inside(_want.x, _want.y + 0.26, _want.z, 0.24)) {
      _want.y = Math.max(gFinal, _want.y - 0.28);
    }
    const followRate = aiming ? 24 : (14 - 9 * e);
    c.position.lerp(_want, 1 - Math.exp(-dt * followRate));
    // Hard safety floor so fast pitch snaps or steep cliffs can never dip camera below ground even for 1 frame
    const gCam = this.land.heightAt(c.position.x, c.position.z) + 0.36;
    if (c.position.y < gCam) c.position.y = gCam;
    if (big && big.inBody(c.position.x, c.position.y, c.position.z) < 1) {
      for (let i = 1; i <= 8; i++) { _n.lerpVectors(c.position, _tgt, i / 8); if (big.inBody(_n.x, _n.y, _n.z) >= 1) { c.position.copy(_n); break; } }
    }
    c.lookAt(_tgt);
    this.hideBody();
    if (this.shake > 0) { // hit shake
      this.shake = Math.max(0, this.shake - dt * 3);
      c.position.x += (Math.random() - 0.5) * this.shake * 0.25; c.position.y += (Math.random() - 0.5) * this.shake * 0.25;
    }
  }
}
