/**
 * Human sword opponents of the story: Ren Asagiri, the Cantor, and the masked ronin of the Hollow Choir.
 * Author: Claude.
 *
 * A Duelist is a Mob (world/Mobs.js: the same fight logic, hit flashes, labels, LOD and culling) wearing a human body:
 * the shared character rig (player/Player.js makeWanderer, the light toon-shaded one, tinted) with a white lacquered
 * mask on the head bone and a drawn sword. It is animated with the player's own clips (animateWanderer): guard stance,
 * walk / run while closing in, a real sword cut timed to the mob's wind-up and strike, a stagger after a parry.
 * Extras for the story (story/Chapters.ts):
 *  - yieldAt: a fraction of health at which it lowers its blade instead of dying (onYield is called once)
 *  - passive: stands and watches (Chapters drives it outside the mob list; any blow starts the fight)
 *  - local / noRespawn: never sent to the server (its id is not shared), never revived once killed
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Mob } from './Mobs.js';
import { makeWanderer, animateWanderer, setGear } from '../player/Player.js';
import { addRim, hasRim } from '../render/Rim.js';

/** Tints and gear: Ren in near-black robes and a bare head; the Choir in ash-grey robes under straw hats. */
export const LOOKS = {
  ren: { cloak: '#17151d', hakama: '#0d0c11', hair: '#0b0a0d', skin: '#c49c7c', head: null, weapon: 'ronin_tachi', mark: '#a8242a' },
  choir: { cloak: '#8e8c94', hakama: '#3a3940', hair: '#161418', skin: '#c49c7c', head: 'straw_kasa', weapon: 'river_wakizashi', mark: '#1a1a1e' },
};
const MASK = new THREE.MeshStandardMaterial({ color: '#f1ede4', roughness: 0.22, metalness: 0.05 }); // white lacquer
const MARKS = new THREE.MeshBasicMaterial({ vertexColors: true }); // the eye slits, the brow mark and the crack: one mesh (one draw call, not up to nine)
const _mm = new THREE.Matrix4(), _mq = new THREE.Quaternion(), _me = new THREE.Euler(), _mv = new THREE.Vector3(), _ms = new THREE.Vector3(1, 1, 1), _mc = new THREE.Color();
/** A piece of the mask's markings, placed and painted (its colour per vertex). */
function markPiece(geo, color, x, y, z, rx = 0, ry = 0) {
  geo.applyMatrix4(_mm.compose(_mv.set(x, y, z), _mq.setFromEuler(_me.set(rx, ry, 0)), _ms));
  const n = geo.attributes.position.count, c = new Float32Array(n * 3); _mc.set(color);
  for (let i = 0; i < n; i++) { c[i * 3] = _mc.r; c[i * 3 + 1] = _mc.g; c[i * 3 + 2] = _mc.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3)); return geo;
}
// where the mask sits, in the character's own frame (it faces +X): metres in front of and above the head bone
const MASK_FWD = 0.12, MASK_UP = 0.12; // (measured on the rig: the face is 0.15-0.17 m in front of the head bone, 0-0.25 m above it)

// the crack the last duel leaves down the mask, brow to chin: a jagged line through these points [y, z] (m)
const CRACK = [[0.104, 0.003], [0.07, -0.006], [0.034, 0.007], [0, -0.004], [-0.04, 0.008], [-0.078, -0.003], [-0.104, 0.005]];
/**
 * The mask itself, built facing +X with its centre at the origin: a shallow white lacquer shell, two eye slits and a
 * painted mark on the brow (Ren's red, the Choir's black ring). Also hung at the Ember shrine and lying at the Spire
 * gate (world/StorySpots.ts), cracked from brow to chin by the last duel.
 * @param {string} mark colour of the brow mark
 * @param {boolean} [cracked]
 */
export function maskShell(mark, cracked = false) {
  const g = new THREE.Group();
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.1, 18, 14, Math.PI * 0.58, Math.PI * 0.84, Math.PI * 0.16, Math.PI * 0.7), MASK);
  face.scale.set(0.62, 1.3, 1.08); g.add(face); // a shallow shell round +X (phi = pi), taller than wide
  const bits = [-1, 1].map(s => markPiece(new THREE.BoxGeometry(0.012, 0.011, 0.034), '#0a0a0c', 0.063, 0.004, s * 0.04, s * 0.22)); // eye slits
  bits.push(markPiece(new THREE.TorusGeometry(0.014, 0.0035, 5, 14), mark, 0.057, 0.066, 0, 0, Math.PI / 2)); // the brow mark
  if (cracked) for (let i = 1; i < CRACK.length; i++) { // one thin dark piece per leg of the line, laid on the shell's curve
    const [y0, z0] = CRACK[i - 1], [y1, z1] = CRACK[i], y = (y0 + y1) / 2;
    bits.push(markPiece(new THREE.BoxGeometry(0.004, Math.hypot(y1 - y0, z1 - z0) + 0.003, 0.0035), '#0a0a0c', 0.062 * Math.sqrt(Math.max(0, 1 - (y / 0.13) ** 2)) + 0.002, y, (z0 + z1) / 2, Math.atan2(z1 - z0, y1 - y0)));
  }
  g.add(new THREE.Mesh(mergeGeometries(bits), MARKS));
  g.traverse(o => { if (o.isMesh) o.castShadow = false; });
  return g;
}
// held in the left hand (Ren at the Tidewatch shore): metres from the hand bone in the model's frame, and the turn (rad)
// that shows its face to whoever he talks to, out to his side
const HAND_FWD = 0.07, HAND_UP = -0.1, HAND_OUT = 0.02, HAND_TURN = -0.9;

/**
 * Put the mask on a character: on its face (attached to the head bone, so it follows every nod and turn) or held in its
 * left hand (attached to the hand bone).
 * @param {THREE.Object3D} model a character from makeWanderer
 * @param {string} mark colour of the brow mark
 * @param {'face' | 'hand'} [at]
 */
export function wearMask(model, mark, at = 'face') {
  const g = maskShell(mark);
  const B = model.userData.rig?.bones, bone = at === 'hand' ? B?.hand_L ?? B?.['hand.L'] : B?.head;
  if (!bone) { const p = model.userData.parts?.head; if (p && at === 'face') { g.position.set(0.12, 0.02, 0); p.add(g); } return g; } // procedural figure
  // place it in the model's frame at bind pose, then express that in the bone's frame (whatever its scale and axes)
  model.updateMatrixWorld(true);
  const toModel = new THREE.Matrix4().copy(model.matrixWorld).invert().multiply(bone.matrixWorld);
  const p = new THREE.Vector3().setFromMatrixPosition(toModel).add(at === 'hand' ? new THREE.Vector3(HAND_FWD, HAND_UP, HAND_OUT) : new THREE.Vector3(MASK_FWD, MASK_UP, 0));
  const place = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z);
  if (at === 'hand') place.multiply(new THREE.Matrix4().makeRotationY(HAND_TURN));
  const local = toModel.clone().invert().multiply(place);
  local.decompose(g.position, g.quaternion, g.scale); bone.add(g);
  model.userData.mask = g; // (Chapters: Ren takes it off at the Spire gate)
  return g;
}

/**
 * A human figure in Ren's or the Choir's clothes (not a mob): the body Ren wears in scenes where he only talks.
 * @param {'ren' | 'choir'} look
 * @param {boolean} drawn sword in hand
 * @param {'face' | 'hand' | null} [mask] where the mask is: on, in his hand, or nowhere (Ren after the Spire)
 */
export function maskedFigure(look, drawn = false, mask = 'face') {
  const L = LOOKS[look];
  const m = makeWanderer(L.cloak, { weapon: mask ? L.weapon : null, head: L.head, body: 'travel_robe', drawn }, { skin: L.skin, hair: L.hair, hakama: L.hakama });
  if (mask) wearMask(m, L.mark, mask);
  m.userData.feetIK = true; // (feet on the ground: player/Player.js feetIK, near the camera)
  return m;
}

const _v = new THREE.Vector3();
export class Duelist extends Mob {
  /**
   * @param {object} def its MOBS entry (archetype humanoid, behavior 'duelist')
   * @param {THREE.Vector3} home where it stands
   * @param {object} land world/Land.js
   * @param {number} seed unique mob id (story mobs use 95000+)
   * @param {'ren' | 'choir'} look
   * @param {THREE.Vector3 | null} watch a point it turns to face while idle (the player's position)
   */
  constructor(def, home, land, seed, look, watch = null) {
    super(def, home, 0.5, land, seed);
    this.look = look; this.watch = watch; this.local = true; this.noRespawn = true; this.duel = look === 'ren';
    // swap the procedural box body for a human one (as useGLB does for a loaded model)
    const body = maskedFigure(look, true);
    this.group.remove(this.model); this.model = body; this.group.add(body); this.parts = {}; this.weapon = null;
    body.traverse(o => { // own materials: hit flashes and the fade touch only this one (with the rim light the people wear: render/Rim.ts)
      o.userData.mob = this;
      if (o.isMesh && o.material?.isMaterial && !o.material.userData.own) { const m = o.material; o.material = m.clone(); o.material.userData.own = true; if (hasRim(m)) addRim(o.material); }
    });
    this.group.scale.setScalar(1); this.bodyH = 1.75; this.radius = 0.45; this.reach = 2.4;
    this.group.position.copy(home); // (MobLOD finds a mob by where its group stands: one made after load must start in place)
    this.label.position.y = this.bodyH + 0.55; this.label.scale.set(3.2, 0.8, 1);
    this.collectMats(); this.prepDissolve(); // (its own copies crumble when it is slain: world/MobDeath.ts)
    this.lastPos = home.clone(); this.speed = 0; this.yielded = false; this.yieldAt = 0; this.passive = false; this.fixedLevel = false;
    /** @type {((m: Duelist) => void) | null} */ this.onYield = null; /** @type {((m: Duelist) => void) | null} */ this.onProvoked = null;
  }
  /** Wardens keep their level; a duelist with fixedLevel too (Ren), the Choir follow the player like field mobs. */
  setLevel(level) { if (!this.fixedLevel) super.setLevel(level); }
  /** Passive: any blow (Combat.strike engages) starts the fight; after yielding it never fights again. */
  engage(target) {
    if (this.yielded || this.dead) return;
    if (this.passive) { this.passive = false; this.onProvoked?.(this); }
    super.engage(target);
  }
  /** Below yieldAt of its health it lowers the blade instead (onYield), once. */
  damage(dmg) {
    if (this.dead || this.yielded) return false;
    if (this.yieldAt > 0 && this.hp - dmg <= this.maxHp * this.yieldAt) {
      this.hp = Math.ceil(this.maxHp * this.yieldAt); this.flash = 0.14; this.label.userData.bar(this.hp / this.maxHp);
      this.yielded = true; this.aggro = null; this.atkT = 0; this.setFlash(null, 0);
      this.onYield?.(this);
      return false;
    }
    return super.damage(dmg);
  }
  update(t, dt) {
    if (this.yielded && !this.dead) { // blade lowered: stands still, faces whoever beat it
      this.face(dt); this.group.position.copy(this.pos); this.group.rotation.y = this.heading - Math.PI / 2;
      this.animate(t, false); return;
    }
    super.update(t, dt);
    if (!this.aggro && !this.dead) this.face(dt);
  }
  /** Turn toward the watched point while it is near. */
  face(dt) {
    const w = this.watch; if (!w || Math.hypot(w.x - this.pos.x, w.z - this.pos.z) > 24) return;
    let df = Math.atan2(w.x - this.pos.x, w.z - this.pos.z) - this.heading; df = Math.atan2(Math.sin(df), Math.cos(df));
    this.heading += df * Math.min(1, dt * 3); this.group.rotation.y = this.heading - Math.PI / 2;
  }
  updateAggro(t, dt) {
    const r = super.updateAggro(t, dt);
    this.model.rotation.z = 0; this.model.position.x = 0; // (Mob leans its procedural bodies into a strike; the clips do it here)
    return r;
  }
  /** The player's own clips: guard, walk / run, a sword cut timed to the attack, a stagger after a parry. */
  animate(t, moving) {
    const dt = Math.max(1e-3, Math.min(0.1, t - (this._at ?? t - 1 / 30))); this._at = t;
    const sp = this.pos.distanceTo(_v.copy(this.lastPos).setY(this.pos.y)) / dt; this.lastPos.copy(this.pos);
    this.speed += ((moving ? Math.min(sp, 7) : 0) - this.speed) * Math.min(1, dt * 8);
    const windup = 0.6, U = this.model.userData;
    let act = null; const A = (this._act ??= { kind: '', move: '', k: 0, hands: 1 }); // (one reused pose request: no allocation per frame)
    if (this.atkT > 0) {
      A.kind = 'swing'; A.move = this.hits % 3 === 2 ? 'overhead' : this.hits % 2 ? 'slashL' : 'slashR';
      A.k = this.atkT < windup ? 0.28 * (this.atkT / windup) : 0.28 + 0.72 * Math.min(1, (this.atkT - windup) / 0.45); act = A;
    } else if (this.flash > 0.16) { A.kind = 'hurt'; A.k = 1 - (this.flash - 0.16) / 0.14; act = A; } // (a parry's stagger flash is 0.3 s)
    const drawn = !this.passive || !!this.aggro; if (U.gear.drawn !== drawn) setGear(this.model, { ...U.gear, drawn }); // sheathed while it only talks
    animateWanderer(this.model, t, this.speed, false, act);
  }
  /** It falls with the player's own Death clip (player/Player.js animateWanderer): forward, on its face, away from the blow (Mob.planDeath). */
  deathClip() { return 1.1; }
  fallOff() { return 0; }
  poseKey() { return `duel:${this.look}`; }
  deathMeshes() { const M = []; this.model.traverse(o => { if (o.isSkinnedMesh && !o.userData.isOutline) M.push(o); }); return M; } // (the body: a straw hat's brim would hold it up off the ground)
  poseAt(k) {
    this.model.userData.deadT = k < 0 ? (this.dead ? this.deathK * 1.1 : null) : k * 1.1;
    if (k >= 0) animateWanderer(this.model, this._at ?? 0, 0, false, null);
  }
  deathPose() {
    this.model.userData.deadT = this.deathK * 1.1;
    animateWanderer(this.model, (this._at ?? 0) + this.deathT, 0, false, null);
  }
  decay(P, dt, k) {
    if (k > 0.18) for (const o of this.model.userData.outlines ?? []) o.visible = false; // (the cel outline has no crumble: it goes as the cut begins)
    super.decay(P, dt, k);
  }
  revive() { super.revive(); this.model.userData.deadT = null; this.yielded = false; for (const o of this.model.userData.outlines ?? []) o.visible = true; }
}
