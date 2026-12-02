import * as THREE from 'three';
import { ITEMS } from '../data/items.js';
import { WEAPON_STATS, BARE } from '../data/weapons.js';
import { asset, loadGLB, createInvertedHullOutline } from '../world/Assets.js';
import { addRim } from '../render/Rim.ts';

// Weapons: the model in the hand (the Blender GLB, tools/blender/build_weapons.py; the simple shape built here stands in
// until it has loaded, or if it fails), what rides on the body while sheathed, and the swing moves that drive the arms.
// A weapon is built with the hand at the origin and its working end running down -Y, so it can be parented straight onto
// the hand pivot. userData.base / userData.tip mark the edge for slash trails. Shapes and stats: data/weapons.js.

// blade outline in the XY plane: back (spine) bends toward +x with the sori, cutting edge on the -x side
function bladeShape(S) {
  const s = new THREE.Shape(), N = 16, len = S.len, width = S.width, curve = S.curve ?? 0, straight = curve === 0;
  const spine = t => curve * Math.pow(t, 1.6) * len * 0.9;
  const wAt = t => S.flare ? width * (0.8 + S.flare * Math.sin(t * Math.PI * 0.85)) : width * (1 - (1 - (S.taper ?? 0.75)) * t);
  const off = straight ? width / 2 : 0; // straight blades are double-edged and centred
  s.moveTo(off, 0);
  for (let i = 1; i <= N; i++) { const t = (i / N) * 0.92; s.lineTo(spine(t) + off, -t * len); }
  s.lineTo(spine(1) + (straight ? 0 : -width * 0.15), -len); // point (kissaki)
  for (let i = N; i >= 0; i--) { const t = (i / N) * 0.92; s.lineTo(spine(t) + off - wAt(t), -t * len); }
  s.closePath();
  return s;
}

const metal = (c, o = {}) => { const m = new THREE.MeshStandardMaterial({ color: c, metalness: 0.95, roughness: 0.16, ...o }); addRim(m); return m; };
const matte = (c, o = {}) => { const m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, ...o }); addRim(m); return m; };

/**
 * A weapon's number of hits before it shatters (data/weapons.js `durability`). Infinity for what never breaks.
 * @param {string} id
 * @returns {number}
 */
export function weaponMaxDurability(id) {
  const s = classOf(id);
  return s.unbreakable ? Infinity : s.durability;
}

function attachWeaponOutlines(group) {
  const meshes = [];
  group.traverse(o => {
    if (o.isMesh && !o.userData.isOutline && !o.material?.transparent) meshes.push(o);
  });
  for (const m of meshes) {
    for (const mat of [m.material].flat()) if (mat) addRim(mat);
    const ol = createInvertedHullOutline(m, { color: '#141226', kWidth: 0.55 });
    m.add(ol);
  }
}

/** The stand-in while a model loads: a rod for the haft or grip and a flat shape for the working end. Only proportions matter. */
function standIn(g, S, look) {
  const top = S.grip - 0.08, wood = look.wood || S.section === 'wood', tip = -0.12 - S.len;
  const long = S.head && S.head !== 'bow'; // polearms, axes, clubs: the shaft runs from the butt to the head
  const end = long ? tip + (S.headLen ?? S.len * 0.6) : -0.1;
  const shaftMat = matte(long ? S.shaft ?? '#4a3424' : S.gripColor || '#1a1414');
  const hg = new THREE.Mesh(new THREE.CylinderGeometry(long ? S.shaftR ?? 0.018 : 0.017, long ? S.shaftR ?? 0.018 : 0.019, top - end, 8), shaftMat);
  hg.position.y = (top + end) / 2; g.add(hg);
  if (S.head === 'bow') return;
  const bladeMat = wood ? matte(look.blade) : metal(look.blade || '#dde2e8', look.glow ? { emissive: look.glow, emissiveIntensity: 0.55 } : {});
  if (S.head === 'club') {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(S.width, S.width * 0.5, S.len * 0.75, 8), bladeMat); c.position.y = tip + S.len * 0.375; g.add(c); return;
  }
  const bl = long ? { ...S, len: S.headLen, width: S.head === 'axe' ? S.width : S.width, curve: S.curve ?? 0 } : S;
  const bg = new THREE.ExtrudeGeometry(bladeShape(bl), { depth: wood ? 0.026 : 0.007, bevelEnabled: true, bevelThickness: wood ? 0.006 : 0.004, bevelSize: 0.004, bevelSegments: 1, curveSegments: 4 });
  bg.translate(S.width * 0.45, long ? end : -0.12, -0.0035);
  g.add(new THREE.Mesh(bg, bladeMat));
  if (look.glow) { // soft additive glow around legendary blades
    const halo = new THREE.Mesh(bg.clone().scale(2.2, 1.01, 4), new THREE.MeshBasicMaterial({ color: look.glow, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false }));
    g.add(halo);
  }
  if (!long && S.guardR && S.guard !== 'none') {
    const r = S.guardR > 0.1 ? 0.03 : S.guardR, tsuba = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.012, 16), metal(look.tsuba || look.fitting || '#6a5a3a', { roughness: 0.4 }));
    if (S.guardR > 0.1) tsuba.scale.x = S.guardR / r;
    tsuba.position.y = -0.1; g.add(tsuba);
  }
}

// The bow's string is drawn here, not modelled: two thin rods that meet at the nock, so a draw only moves the nock
const STRING_GEO = new THREE.CylinderGeometry(0.0022, 0.0022, 1, 4).translate(0, 0.5, 0), STRING_MAT = new THREE.MeshStandardMaterial({ color: '#e8e0c8', roughness: 0.8 });
const _sa = new THREE.Vector3(), _sq = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);
function aimRod(rod, from, to) {
  _sa.subVectors(to, from); const l = _sa.length();
  rod.position.copy(from); rod.scale.set(1, l, 1); rod.quaternion.copy(_sq.setFromUnitVectors(_up, _sa.divideScalar(l || 1)));
}
/**
 * Draw a bow's string (0 slack .. 1 full): the nock comes straight back. Call it only while it changes.
 * @param {THREE.Group} bow a bow from buildWeapon
 * @param {number} k
 * @returns {THREE.Vector3 | null} the nock, in the bow's own coordinates (where the arrow's tail goes)
 */
export function drawBow(bow, k) {
  const B = bow.userData.bow; if (!B) return null;
  B.nock.set(B.tipT.x + (0.012 + 0.5 * k) * 1, 0, 0); // (the string lies behind the grip on +x, the archer's side)
  aimRod(B.rodT, B.nock, B.tipT); aimRod(B.rodB, B.nock, B.tipB);
  return B.nock;
}

/**
 * @param {string} id item id
 * @param {boolean} [outlined] the cel outline, one more draw per part of the weapon: left off what monsters carry (seen small, four guards to a camp)
 */
export function buildWeapon(id, outlined = true) {
  const it = ITEMS[id] || ITEMS.bokken, look = it.look || {}, st = classOf(id), S = st.shape;
  const g = new THREE.Group(); g.name = `weapon:${id}`;
  standIn(g, S, look);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  if (outlined) attachWeaponOutlines(g);
  const glb = asset('weapons', id);
  if (glb) loadGLB(glb, `weapon model "${id}"`).then(scene => { // built at game size with the hand at the origin: nothing to fit
    if (!scene) return; // failed to load: keep the stand-in
    const m = scene.clone(true);
    if (outlined) attachWeaponOutlines(m);
    for (const c of [...g.children]) if (!c.userData.keep) c.visible = false;
    g.add(m);
  }).catch(e => console.error(`weapon "${id}": model unusable, keeping the procedural shape`, e));
  const tipY = -0.12 - S.len, long = S.head && S.head !== 'bow';
  g.userData.base = new THREE.Vector3(0, long ? tipY + (S.headLen ?? 0.3) : -0.16, 0);
  g.userData.tip = new THREE.Vector3((S.curve ?? 0) * S.len * 0.9, tipY, 0);
  if (S.head === 'bow') { // the string, in both the stand-in and the model
    const tipT = new THREE.Vector3(0.08, S.grip - 0.08, 0), tipB = new THREE.Vector3(0.08, tipY, 0), nock = new THREE.Vector3();
    const rodT = new THREE.Mesh(STRING_GEO, STRING_MAT), rodB = new THREE.Mesh(STRING_GEO, STRING_MAT); rodT.userData.keep = rodB.userData.keep = true;
    g.add(rodT, rodB); g.userData.bow = { tipT, tipB, nock, rodT, rodB }; drawBow(g, 0);
  }
  g.userData.len = S.len;
  g.userData.maxDurability = weaponMaxDurability(id);
  g.userData.material = st.material;
  return g;
}

/**
 * What a sheathed weapon rides in: a scabbard for what has an edge to protect; spears, axes, clubs, bows and the heavy
 * blades on the back are carried bare (null).
 * @param {string} id
 * @returns {THREE.Group | null}
 */
export function buildSheath(id) {
  const st = classOf(id), S = st.shape, look = (ITEMS[id] || ITEMS.bokken).look || {};
  if (st.family !== 'sword' && st.family !== 'dagger') return null;
  if (S.section === 'wood' || S.width >= 0.07) return null; // (a wooden sword goes through the sash; a slab of a blade has no scabbard that would hold it)
  // the blade's own outline a little wider, so a curved sword has a curved scabbard. Made when it is equipped, never in a fight
  const straight = (S.curve ?? 0) === 0, g = new THREE.Group(), W = S.width * 1.24 + 0.006;
  const geo = new THREE.ExtrudeGeometry(bladeShape({ ...S, width: W, len: S.len + 0.015, flare: S.flare ? S.flare * 0.8 : 0 }), { depth: 0.016, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.003, bevelSegments: 1, curveSegments: 2 });
  geo.translate(straight ? 0 : W * 0.45, -0.12, -0.008);
  const m = new THREE.Mesh(geo, matte(look.saya || (straight ? '#4a3020' : '#141014'), { roughness: 0.3 })); m.castShadow = true; g.add(m);
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(W + 0.006, 0.03, 0.026), metal(S.fitting || S.tsuba || '#6a5a3a', { roughness: 0.4 }));
  mouth.position.set(straight ? 0 : W * 0.45 - W / 2, -0.125, 0); g.add(mouth);
  attachWeaponOutlines(g);
  return g;
}

// ---------------------------------------------------------------- swing moves
// A pose drives the right arm (armZ = raise forward, armY = sweep across, wrist = blade angle),
// the torso (twist + lean) and an optional full-body spin. Each move blends guard -> from (wind-up),
// from -> to (strike; this is the hit window a..b) and to -> guard (recovery).
export const GUARD = { armZ: 0.55, armY: -0.25, wrist: 1.05, torsoY: 0.05, torsoZ: -0.05, spin: 0 };
/** m he keeps between himself and a smaller creature's edge (a boar, a bandit, a wolf): a lunge stops there (Player.update)
 *  and he is eased out to it (Combat.update). A flip strike or a combo's lunge left him standing inside a boar. */
export const BODY_GAP = 0.32;
export const MOVES = {
  slashR: { dur: 0.52, a: 0.28, b: 0.55, arc: 150, dmg: 1, lunge: 1.4, from: { armZ: 1.4, armY: -1.7, wrist: 0.2, torsoY: -0.75 }, to: { armZ: 1.35, armY: 1.45, wrist: 0.15, torsoY: 0.8 } },
  slashL: { dur: 0.52, a: 0.28, b: 0.55, arc: 150, dmg: 1, lunge: 1.4, from: { armZ: 1.45, armY: 1.35, wrist: 0.2, torsoY: 0.7 }, to: { armZ: 1.35, armY: -1.7, wrist: 0.15, torsoY: -0.85 } },
  overhead: { dur: 0.62, a: 0.36, b: 0.6, arc: 70, dmg: 1.35, lunge: 1.8, from: { armZ: 3.05, armY: 0.1, wrist: 0.55, torsoY: 0.1, torsoZ: 0.2 }, to: { armZ: 0.75, armY: 0.05, wrist: 0.05, torsoY: 0, torsoZ: -0.4 } },
  thrust: { dur: 0.5, a: 0.3, b: 0.5, arc: 40, dmg: 1.2, lunge: 3.2, reach: 1.3, from: { armZ: 0.9, armY: -0.5, wrist: 1.5, torsoY: -0.6 }, to: { armZ: 1.6, armY: 0.02, wrist: 0.02, torsoY: 0.25, torsoZ: -0.2 } },
  sweepR: { dur: 0.72, a: 0.34, b: 0.62, arc: 190, dmg: 1, lunge: 1.2, from: { armZ: 1.25, armY: -1.9, wrist: 0.3, torsoY: -1.0 }, to: { armZ: 1.2, armY: 1.6, wrist: 0.25, torsoY: 1.0 } },
  sweepL: { dur: 0.72, a: 0.34, b: 0.62, arc: 190, dmg: 1, lunge: 1.2, from: { armZ: 1.25, armY: 1.5, wrist: 0.3, torsoY: 0.95 }, to: { armZ: 1.2, armY: -1.9, wrist: 0.25, torsoY: -1.0 } },
  spin: { dur: 0.8, a: 0.25, b: 0.7, arc: 360, dmg: 1.6, lunge: 0.6, from: { armZ: 1.4, armY: -1.3, wrist: 0.2, torsoY: -0.6, spin: 0 }, to: { armZ: 1.4, armY: 1.1, wrist: 0.2, torsoY: 0.4, spin: Math.PI * 2 } },
  iai: { dur: 0.7, a: 0.42, b: 0.6, arc: 120, dmg: 2.4, lunge: 7.5, from: { armZ: 0.4, armY: 1.2, wrist: 1.9, torsoY: 0.9, torsoZ: -0.25 }, to: { armZ: 1.5, armY: -1.8, wrist: 0.1, torsoY: -0.9, torsoZ: -0.1 } },
  // hold-attack: a sprinting lunge through the target (costs stamina, see Combat.js)
  dash: { dur: 0.62, a: 0.3, b: 0.62, arc: 110, dmg: 1.9, lunge: 9, reach: 1.1, from: { armZ: 0.5, armY: 1.1, wrist: 1.6, torsoY: 0.8, torsoZ: -0.3 }, to: { armZ: 1.5, armY: -1.7, wrist: 0.1, torsoY: -0.8, torsoZ: -0.15 } },
  slam: { dur: 1.0, a: 0.5, b: 0.66, arc: 360, dmg: 2.6, lunge: 1.5, aoe: 1.5, from: { armZ: 3.1, armY: 0, wrist: 0.7, torsoY: 0, torsoZ: 0.3 }, to: { armZ: 0.5, armY: 0, wrist: 0.0, torsoY: 0, torsoZ: -0.55 } },
  // combo finishers (right click mid-combo), movement attacks and the Flurry Rush (Combat.js)
  rising: { dur: 0.6, a: 0.3, b: 0.55, arc: 120, dmg: 1.5, lunge: 1.6, from: { armZ: 0.3, armY: -0.4, wrist: 1.9, torsoY: -0.3, torsoZ: -0.4 }, to: { armZ: 3.0, armY: 0.2, wrist: 0.3, torsoY: 0.2, torsoZ: 0.3 } },
  crossCut: { dur: 0.62, a: 0.3, b: 0.58, arc: 170, dmg: 1.7, lunge: 2.2, from: { armZ: 2.6, armY: -1.4, wrist: 0.3, torsoY: -0.8, torsoZ: 0.2 }, to: { armZ: 0.8, armY: 1.5, wrist: 0.2, torsoY: 0.9, torsoZ: -0.3 } },
  runSlash: { dur: 0.55, a: 0.18, b: 0.5, arc: 140, dmg: 1.45, lunge: 6.5, reach: 1.1, from: { armZ: 0.6, armY: 1.3, wrist: 1.4, torsoY: 0.8, torsoZ: -0.35 }, to: { armZ: 1.4, armY: -1.8, wrist: 0.15, torsoY: -0.9, torsoZ: -0.2 } },
  counter: { dur: 0.45, a: 0.16, b: 0.45, arc: 70, dmg: 2.1, lunge: 5, reach: 1.35, from: { armZ: 0.9, armY: -0.5, wrist: 1.5, torsoY: -0.7 }, to: { armZ: 1.6, armY: 0.02, wrist: 0.02, torsoY: 0.3, torsoZ: -0.25 } },
  plunge: { dur: 0.75, a: 0.42, b: 0.6, arc: 360, dmg: 2.2, lunge: 0, aoe: 2.2, from: { armZ: 3.1, armY: 0, wrist: 0.8, torsoY: 0, torsoZ: 0.35 }, to: { armZ: 0.4, armY: 0, wrist: -0.1, torsoY: 0, torsoZ: -0.6 } },
  flurry: { dur: 1.1, a: 0.02, b: 0.98, arc: 360, dmg: 0.55, lunge: 0, from: { armZ: 1.4, armY: -1.6, wrist: 0.2, torsoY: -0.7 }, to: { armZ: 1.35, armY: 1.45, wrist: 0.15, torsoY: 0.8 } },
  // ---- the other families. APPEND ONLY: a move's index goes over the network (moveCode).
  // `line`: hits everything down a narrow line in front of you instead of an arc (a thrust goes through a crowd)
  yariThrust: { dur: 0.44, a: 0.3, b: 0.56, arc: 24, line: true, dmg: 1, lunge: 1.6, from: { armZ: 0.9, armY: -0.4, wrist: 1.5, torsoY: -0.5 }, to: { armZ: 1.6, armY: 0, wrist: 0, torsoY: 0.3, torsoZ: -0.2 } },
  yariThrust2: { dur: 0.48, a: 0.3, b: 0.56, arc: 24, line: true, dmg: 1.15, lunge: 2.4, reach: 1.05, from: { armZ: 0.8, armY: -0.5, wrist: 1.6, torsoY: -0.7 }, to: { armZ: 1.65, armY: 0.05, wrist: 0, torsoY: 0.45, torsoZ: -0.25 } },
  yariSweep: { dur: 0.64, a: 0.3, b: 0.62, arc: 150, dmg: 0.85, lunge: 0.8, reach: 0.82, from: { armZ: 1.3, armY: -1.7, wrist: 0.4, torsoY: -0.9 }, to: { armZ: 1.2, armY: 1.4, wrist: 0.3, torsoY: 0.9 } },
  yariLunge: { dur: 0.74, a: 0.42, b: 0.64, arc: 24, line: true, dmg: 1.95, lunge: 6.5, reach: 1.15, from: { armZ: 0.7, armY: -0.6, wrist: 1.7, torsoY: -0.9, torsoZ: 0.1 }, to: { armZ: 1.7, armY: 0.05, wrist: 0, torsoY: 0.5, torsoZ: -0.35 } },
  dashThrust: { dur: 0.62, a: 0.3, b: 0.62, arc: 28, line: true, dmg: 1.9, lunge: 9, reach: 1.1, from: { armZ: 0.6, armY: -0.6, wrist: 1.7, torsoY: -0.8, torsoZ: -0.2 }, to: { armZ: 1.65, armY: 0, wrist: 0, torsoY: 0.4, torsoZ: -0.3 } },
  naginataR: { dur: 0.68, a: 0.32, b: 0.62, arc: 210, dmg: 1, lunge: 1.2, from: { armZ: 1.25, armY: -1.9, wrist: 0.3, torsoY: -1.0 }, to: { armZ: 1.2, armY: 1.6, wrist: 0.25, torsoY: 1.0 } },
  naginataL: { dur: 0.68, a: 0.32, b: 0.62, arc: 210, dmg: 1.1, lunge: 1.2, from: { armZ: 1.25, armY: 1.5, wrist: 0.3, torsoY: 0.95 }, to: { armZ: 1.2, armY: -1.9, wrist: 0.25, torsoY: -1.0 } },
  naginataRise: { dur: 0.72, a: 0.32, b: 0.58, arc: 110, dmg: 1.4, lunge: 2, from: { armZ: 0.3, armY: -0.4, wrist: 1.9, torsoY: -0.3, torsoZ: -0.4 }, to: { armZ: 3, armY: 0.2, wrist: 0.3, torsoY: 0.2, torsoZ: 0.3 } },
  naginataSpin: { dur: 0.94, a: 0.26, b: 0.72, arc: 360, dmg: 1.75, lunge: 0.6, from: { armZ: 1.3, armY: -1.3, wrist: 0.2, torsoY: -0.6, spin: 0 }, to: { armZ: 1.3, armY: 1.1, wrist: 0.2, torsoY: 0.4, spin: Math.PI * 2 } },
  axeR: { dur: 0.6, a: 0.4, b: 0.6, arc: 100, dmg: 1.1, lunge: 1.3, from: { armZ: 2.1, armY: -1.3, wrist: 0.5, torsoY: -0.8, torsoZ: 0.1 }, to: { armZ: 1, armY: 0.9, wrist: 0.1, torsoY: 0.6, torsoZ: -0.2 } },
  axeL: { dur: 0.6, a: 0.4, b: 0.6, arc: 100, dmg: 1.15, lunge: 1.3, from: { armZ: 2.1, armY: 1.1, wrist: 0.5, torsoY: 0.7, torsoZ: 0.1 }, to: { armZ: 1, armY: -1.1, wrist: 0.1, torsoY: -0.6, torsoZ: -0.2 } },
  axeDown: { dur: 0.84, a: 0.54, b: 0.68, arc: 60, dmg: 1.95, lunge: 2, from: { armZ: 3.05, armY: 0.05, wrist: 0.7, torsoZ: 0.3 }, to: { armZ: 0.65, armY: 0, wrist: 0, torsoZ: -0.5 } },
  clubR: { dur: 0.84, a: 0.46, b: 0.68, arc: 125, dmg: 1, lunge: 1, from: { armZ: 1.9, armY: -1.8, wrist: 0.4, torsoY: -1 }, to: { armZ: 1, armY: 1.2, wrist: 0.2, torsoY: 0.9 } },
  clubL: { dur: 0.84, a: 0.46, b: 0.68, arc: 125, dmg: 1.1, lunge: 1, from: { armZ: 1.9, armY: 1.5, wrist: 0.4, torsoY: 0.95 }, to: { armZ: 1, armY: -1.5, wrist: 0.2, torsoY: -0.9 } },
  clubDown: { dur: 0.98, a: 0.56, b: 0.72, arc: 70, dmg: 1.5, lunge: 1.6, from: { armZ: 3.1, armY: 0, wrist: 0.7, torsoZ: 0.35 }, to: { armZ: 0.55, armY: 0, wrist: 0, torsoZ: -0.55 } },
  clubSlam: { dur: 1.2, a: 0.6, b: 0.74, arc: 360, dmg: 2.7, lunge: 1.2, aoe: 1.2, from: { armZ: 3.1, armY: 0, wrist: 0.8, torsoZ: 0.4 }, to: { armZ: 0.4, armY: 0, wrist: 0, torsoZ: -0.6 } },
  tantoStab: { dur: 0.32, a: 0.3, b: 0.62, arc: 50, dmg: 1, lunge: 0.8, from: { armZ: 0.9, armY: -0.4, wrist: 1.4, torsoY: -0.4 }, to: { armZ: 1.5, armY: 0.05, wrist: 0, torsoY: 0.3 } },
  tantoFlick: { dur: 0.32, a: 0.26, b: 0.6, arc: 120, dmg: 0.9, lunge: 0.6, from: { armZ: 1.3, armY: 1, wrist: 0.2, torsoY: 0.5 }, to: { armZ: 1.25, armY: -1.2, wrist: 0.15, torsoY: -0.6 } },
  tantoRush: { dur: 0.5, a: 0.3, b: 0.56, arc: 44, dmg: 2.2, lunge: 4.5, reach: 1.4, from: { armZ: 0.7, armY: -0.5, wrist: 1.6, torsoY: -0.8, torsoZ: -0.2 }, to: { armZ: 1.55, armY: 0, wrist: 0, torsoY: 0.45, torsoZ: -0.3 } },
  bowBash: { dur: 0.5, a: 0.3, b: 0.6, arc: 80, dmg: 0.5, lunge: 1, from: { armZ: 1.3, armY: -1, wrist: 0.3, torsoY: -0.5 }, to: { armZ: 1.25, armY: 0.9, wrist: 0.2, torsoY: 0.5 } },
  bowShot: { dur: 0.32, a: 0, b: 0, arc: 0, dmg: 0, lunge: 0, noHit: true, from: { armZ: 1.5, armY: 0, wrist: 0, torsoY: 0.5 }, to: { armZ: 1.5, armY: 0, wrist: 0, torsoY: 0.5 } },
  // attack as a backflip lands (Combat.js flip): a leap back in, the blade high, coming down through the foe as he lands. Its
  // lunge is set each time to reach the foe in front (Combat.startSwing). `glide`: the share of the move he is carried over
  // (else a * 0.6 to b, Player.update); `leap`: in the air over that share (Combat.update)
  flipStrike: { dur: 0.7, a: 0.44, b: 0.7, arc: 140, dmg: 2.3, lunge: 6, reach: 1.25, leap: true, glide: [0.12, 0.7], from: { armZ: 3.05, armY: 0.5, wrist: 0.6, torsoY: 0.4, torsoZ: 0.3 }, to: { armZ: 0.7, armY: -0.5, wrist: 0.05, torsoY: -0.35, torsoZ: -0.5 } },
  flipThrust: { dur: 0.7, a: 0.44, b: 0.7, arc: 28, line: true, dmg: 2.3, lunge: 6, reach: 1.2, leap: true, glide: [0.12, 0.7], from: { armZ: 0.7, armY: -0.6, wrist: 1.7, torsoY: -0.9, torsoZ: 0.1 }, to: { armZ: 1.7, armY: 0.05, wrist: 0, torsoY: 0.5, torsoZ: -0.35 } },
};
/** Right click in the middle of a light combo: a finisher, by how far into the combo you are (1st, 2nd, 3rd+ hit). */
export const FINISHERS = { 1: ['rising', 'crossCut', 'spin'], 2: ['rising', 'spin', 'slam'] };
export const MOVE_IDS = Object.keys(MOVES); // index is sent over the network
const MOVE_CODE = new Map(MOVE_IDS.map((m, i) => [m, i < 20 ? 10 + i : 100 + i - 20]));
/**
 * The animation code of a swing, sent to other players. The first twenty moves are 10-29 (30 is the roll, as it always
 * was), the rest 100 up, so a player on an older build still reads the old ones.
 * @param {string} move
 * @returns {number}
 */
export const moveCode = move => MOVE_CODE.get(move) ?? 10;
/**
 * @param {number} a an animation code
 * @returns {string | null} the swing it means, or null
 */
export const moveOfCode = a => (a >= 10 && a < 30 ? MOVE_IDS[a - 10] : a >= 100 ? MOVE_IDS[a - 100 + 20] : null) ?? null;
const ease = k => 1 - Math.pow(1 - k, 3);
const lerpPose = (a, b, k, out) => { for (const key in GUARD) { const x = a[key] ?? GUARD[key]; out[key] = x + ((b[key] ?? GUARD[key]) - x) * k; } return out; };
export function movePose(move, k, out = {}) {
  const M = MOVES[move];
  if (k < M.a) return lerpPose(GUARD, M.from, ease(k / M.a), out);
  if (k < M.b) return lerpPose(M.from, M.to, ease((k - M.a) / (M.b - M.a)), out);
  lerpPose(M.to, GUARD, ease((k - M.b) / (1 - M.b)), out);
  out.spin = 0; // a full turn is the same as none, so recovery never spins backwards
  return out;
}
/**
 * A weapon's merged class and own stats (data/weapons.js WEAPON_STATS): hands, speed, reach, stamina, poise, crit, shape ...
 * @param {string} id item id
 */
export const classOf = id => WEAPON_STATS[id] || BARE;

// ---------------------------------------------------------------- Section 4.1 & 4.2: 60fps Frame Data & 16-Shard Shatter Physics
// Every move exposes 60fps frame-accurate windup, active hitbox, recovery, and cancel windows.
export const MOVE_FRAMES_60 = Object.fromEntries(
  Object.entries(MOVES).map(([k, m]) => {
    const totalFrames = Math.round(m.dur * 60);
    const windupEnd = Math.max(1, Math.round(m.a * totalFrames));
    const activeEnd = Math.max(windupEnd + 1, Math.round(m.b * totalFrames));
    const cancelFrame = Math.min(totalFrames, activeEnd + Math.max(2, Math.round((totalFrames - activeEnd) * 0.45)));
    return [k, {
      totalFrames,
      windupFrames: [1, windupEnd],
      activeFrames: [windupEnd + 1, activeEnd],
      recoveryFrames: [activeEnd + 1, totalFrames],
      cancelFrame,
    }];
  })
);

