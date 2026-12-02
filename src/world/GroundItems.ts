/**
 * Loot on the ground. What a slain monster leaves (its materials, food, the sword a beast-folk fought with, a purse
 * of mon) bursts out of the body, lands around it and stays there until you pick it up: walk within PICK_R and press
 * Interact (V, or F; world/Interact.ts chooses between it and anything else in reach) for the nearest one, or hold it
 * to gather everything around you. Items dropped from the bag
 * (ui/InventoryUI.js "Drop") land a step in front of you the same way and can be picked up again.
 *  - Each item shows its own 3D model (ui/InventoryUI.js itemModel; armour, which is a whole figure there, and
 *    anything without a model is a small glowing pouch), hovering and turning over the ground above a soft ring and
 *    a short light pillar in its rarity colour, with a name tag up close.
 *  - Performance: one model prototype per item id (every copy is a clone sharing its geometry and materials); the
 *    rings and pillars of all items are two instanced meshes (two draw calls in all); only the MAX_MODELS nearest
 *    items within MODEL_R have a model in the scene, and only those are animated. Distances are refreshed every SCAN s.
 *  - Saved per browser in localStorage (KEY, next to the bag's veil.save.v1, player/Inventory.js): at most CAP items,
 *    the oldest vanish first. A monster's drops vanish MOB_TTL after the kill (real time, like the respawn timers in
 *    player/Combat.js); what you drop yourself stays for good.
 *  - Local to this player: online, only the killer is given the drops (Combat.onKill) and nothing is synced.
 * Author: Claude.
 */
import * as THREE from 'three';
import { itemModel } from '../ui/InventoryUI.js';
import { ITEMS, RARITY } from '../data/items.js';
import type { Target } from './Interact.js';

type ItemDef = { id: string; name: string; type: string; rarity: string };
const DEFS = ITEMS as Record<string, ItemDef>;
const RAR = RARITY as Record<string, { name: string; color: string }>;

/** Pseudo item id of a purse of mon: it goes into your purse (Inventory.mon), not into a bag slot. */
export const MON = 'mon';
const MON_COLOR = '#e8c26a';

export interface GroundHost {
  scene: THREE.Scene;
  camera: THREE.Camera;
  land: { heightAt(x: number, z: number): number };
  /** world/Places.js makeColliders: rock tops and building floors to land on, trunks and walls to keep out of. */
  colliders?: { floorAt(x: number, z: number, y: number, reach?: number): number; resolve(p: { x: number; y: number; z: number }, rad?: number): unknown; inside(x: number, y: number, z: number, pad?: number): boolean };
  player: { pos: THREE.Vector3; facing: number; uiOpen: boolean; dead: boolean };
  inv: { add(id: string, n?: number): boolean; mon: number; save(): void };
  loot(text: string, color: string): void;
  toast(text: string, color?: string): void;
  /** The pick-up sound. */
  chime?(): void;
  /** Things spilling onto the ground. */
  thud?(): void;
  /** False while nothing may be picked up (a conversation, a menu, the prologue, typing in chat). */
  canAct?(): boolean;
  /** Label of the Interact key for the prompt's "hold" hint (it follows the key bindings, ui/Settings.ts). */
  keyName?(): string;
}

/** Still in the air: tumbling out of a body or tossed from your hand. cy is the model's centre height. */
type Flight = { vx: number; vy: number; vz: number; cy: number; bounces: number; delay: number; sx: number; sz: number };
/** One thing lying on the ground (y is the ground under it; the model hovers HOVER above). */
interface Ground {
  id: string; n: number; x: number; y: number; z: number;
  until: number; // epoch ms when it vanishes; 0 = never (you dropped it)
  seq: number; // order of arrival (the CAP removes the lowest first)
  fly: Flight | null;
  o: THREE.Object3D | null; // its model (kept while it is anywhere near, in the scene only while drawn)
  d: number; // horizontal distance to the player at the last scan
  phase: number; settle: number; // bob phase; 0..1 easing from landing into the hover
  tilt: THREE.Quaternion; // the ring lies along the slope
}

const PICK_R = 1.6, GATHER_R = 3, HOLD_GATHER = 0.4, GATHER_EVERY = 0.08, REACH_Y = 2.6; // m; s held before gathering; s between gathered items; m up / down
const MODEL_R = 55, MAX_MODELS = 40, RING_R = 120, CLOSE_R = 12, TAG_R = 7, TAGS = 6; // m; models drawn at most; m; tags shown at most
const CAP = 200, MOB_TTL = 30 * 60 * 1000, KEY = 'veil.ground.v1';
const HOVER = 0.38, BOB = 0.06, SPIN = 1.2, GRAVITY = 16, WATER_Y = 0.05, SCAN = 0.2; // m; m; rad/s; m/s²; the sea's surface (world/Land.js makeOcean); s
const PILLAR: Record<string, number> = { common: 0.8, fine: 1.4, rare: 2.4, legendary: 4 }; // light pillar height (m) by rarity: rarer is seen from further
const SIZE = { small: 0.42, long: 0.85, purse: 0.34 }; // model size (m across)

const stackable = (id: string) => id === MON || DEFS[id]?.type === 'material' || DEFS[id]?.type === 'food' || DEFS[id]?.type === 'ammo'; // (Inventory.add stacks the same types)
const colorOf = (id: string) => (id === MON ? MON_COLOR : RAR[DEFS[id]?.rarity]?.color ?? '#d8d4cc');
const nameOf = (g: { id: string; n: number }) => (g.id === MON ? `${g.n} mon` : DEFS[g.id]?.name ?? g.id);
/** The loot line shown when an item is picked up (the same lines the kill used to give). */
function lootLine(id: string, n: number): [string, string] {
  if (id === MON) return [`+${n} mon`, MON_COLOR];
  const it = DEFS[id], rc = colorOf(id);
  if (it.type === 'weapon') return it.rarity === 'legendary' ? [`Legendary: ${it.name}`, '#ffb840'] : [`Weapon: ${it.name}`, rc];
  if (['head', 'body', 'arms', 'legs', 'charm', 'tool'].includes(it.type)) return [`Found: ${it.name}`, rc];
  return [`+${n} ${it.name}`, it.rarity === 'common' ? '#d8d4cc' : rc];
}

// ---------------------------------------------------------------- shared models
const protos = new Map<string, THREE.Object3D>();
const clothMats = new Map<string, THREE.MeshStandardMaterial>();
const pouchGeo = { body: new THREE.SphereGeometry(0.5, 16, 12).scale(1, 0.85, 1), neck: new THREE.CylinderGeometry(0.15, 0.22, 0.25, 12), tie: new THREE.TorusGeometry(0.18, 0.04, 6, 16).rotateX(Math.PI / 2), frill: new THREE.ConeGeometry(0.3, 0.26, 12, 1, true).rotateX(Math.PI) };
const coinGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.12, 20), coinMat = new THREE.MeshStandardMaterial({ color: '#d8a83a', metalness: 0.85, roughness: 0.3, emissive: '#5a3a08', emissiveIntensity: 0.4 });

/** A small cloth pouch, faintly glowing in the item's rarity colour: the stand-in for items without a model of their own. */
function pouch(color: string) {
  let m = clothMats.get(color);
  if (!m) { m = new THREE.MeshStandardMaterial({ color: '#8a6040', roughness: 0.85, emissive: color, emissiveIntensity: 0.3 }); clothMats.set(color, m); }
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, y: number) => { const o = new THREE.Mesh(geo, m); o.position.y = y; g.add(o); };
  add(pouchGeo.body, 0); add(pouchGeo.neck, 0.48); add(pouchGeo.tie, 0.46); add(pouchGeo.frill, 0.68);
  return g;
}
/** A purse of mon: a short stack of gold coins with two more spilled beside it. */
function coins() {
  const g = new THREE.Group();
  for (const [x, y, z, rx] of [[0, 0, 0, 0], [0.04, 0.13, 0.02, 0], [-0.03, 0.26, -0.01, 0], [0.75, -0.02, 0.3, 0.25], [-0.6, 0, 0.55, -0.3]]) {
    const c = new THREE.Mesh(coinGeo, coinMat); c.position.set(x, y, z); c.rotation.x = rx; g.add(c);
  }
  return g;
}
/** What is worn (a whole figure in itemModel) lies on the ground as a pouch. */
const WORN = new Set(['head', 'body', 'arms', 'legs']);
/** Build an item's prototype once: its model (or a pouch), centred on the origin and scaled to SIZE across. */
function buildProto(id: string, pouchOnly = false) {
  const it = DEFS[id];
  let obj: THREE.Object3D | null = null;
  if (id === MON) obj = coins();
  else if (it && !pouchOnly && !WORN.has(it.type)) { // (armour is a whole wanderer figure in itemModel: a pouch instead)
    try { obj = (itemModel(id) as { obj: THREE.Object3D }).obj; } catch (e) { console.error(`GroundItems: no model for "${id}", using a pouch`, e); }
  }
  obj ??= pouch(colorOf(id));
  const inner = new THREE.Group(); inner.add(obj); inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner), s = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const k = (id === MON ? SIZE.purse : it?.type === 'weapon' || it?.type === 'tool' ? SIZE.long : SIZE.small) / Math.max(s.x, s.y, s.z, 1e-3);
  inner.scale.setScalar(k); inner.position.copy(c).multiplyScalar(-k);
  const p = new THREE.Group(); p.add(inner);
  p.traverse(o => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    m.castShadow = !mats.some(x => x.blending === THREE.AdditiveBlending); m.receiveShadow = false; // (glow halos cast no shadow)
  });
  return p;
}
/** A copy of an item's ground model (centred, sized for the ground), sharing the prototype's geometry and materials. */
export function groundModel(id: string): THREE.Object3D {
  let p = protos.get(id);
  if (!p) { p = buildProto(id); protos.set(id, p); }
  try { return p.clone(true); }
  catch (e) { // (a model that cannot be copied: a pouch, not a frame lost five times a second while it lies near)
    console.error(`GroundItems: the model of "${id}" cannot be copied, using a pouch`, e);
    protos.set(id, p = buildProto(id, true)); return p.clone(true);
  }
}

/** Soft additive textures: the ring under an item, and the pillar's fade upward (v = 0 at its foot). */
function glowTexture(kind: 'ring' | 'pillar') {
  const c = document.createElement('canvas'), g = c.getContext('2d')!;
  if (kind === 'ring') {
    c.width = c.height = 128;
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.25)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.12)'); gr.addColorStop(0.76, 'rgba(255,255,255,0.95)');
    gr.addColorStop(0.86, 'rgba(255,255,255,0.3)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  } else {
    c.width = 4; c.height = 64;
    const gr = g.createLinearGradient(0, 64, 0, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0.6)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 4, 64);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const glowMat = (map: THREE.Texture, o: THREE.MeshBasicMaterialParameters = {}) => new THREE.MeshBasicMaterial({ map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, ...o });

const _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _s = new THREE.Vector3(), _c = new THREE.Color(), _n = new THREE.Vector3(), _q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

export class GroundItems {
  /** Everything on the ground (or still in the air). */
  items: Ground[] = [];
  private host: GroundHost;
  private root = new THREE.Group();
  private rings: THREE.InstancedMesh;
  private pillars: THREE.InstancedMesh;
  private drawn = new Set<Ground>();
  private close: Ground[] = []; // within CLOSE_R at the last scan, nearest first (the prompt and tags only look at these)
  private going: { o: THREE.Object3D; t: number }[] = []; // picked up: flying into you
  private seq = 0; private clock = 0; private scanT = 0; private dirty = true; private saveT = -1;
  private holding = false; private holdT = 0; private gatherT = 0; private refused = new Set<Ground>(); private toldFull = false;
  private tags: HTMLElement[] = []; private nearest: Ground | null = null; private scans = 0; private labelAt = -1;
  private tgt: Target = { d: 0, x: 0, z: 0, label: '', act: () => this.press(), release: () => this.release() };

  constructor(host: GroundHost) {
    this.host = host;
    this.root.name = 'groundItems'; host.scene.add(this.root);
    this.rings = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), glowMat(glowTexture('ring'), { polygonOffset: true, polygonOffsetFactor: -2 }), CAP);
    this.pillars = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.12, 1, 10, 1, true).translate(0, 0.5, 0), glowMat(glowTexture('pillar')), CAP);
    for (const m of [this.rings, this.pillars]) { m.count = 0; m.visible = false; m.frustumCulled = false; m.renderOrder = 2; m.setColorAt(0, _c.set('#fff')); this.root.add(m); } // (setColorAt creates the colour buffer)
    const box = document.getElementById('groundTags') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'groundTags' }));
    for (let i = 0; i < TAGS; i++) this.tags.push(box.appendChild(document.createElement('div')));
    addEventListener('blur', () => this.release()); // (the key-up never comes once the window has lost focus)
    addEventListener('pagehide', () => { if (this.saveT >= 0) this.save(); }); // (items still in the air, or a save not yet flushed)
    this.load();
  }

  // ---------------------------------------------------------------- putting things on the ground
  /**
   * A monster's drops burst out of its body and land around it.
   * @param at where the body lies
   * @param drops [item id (or MON), count]; stackable items of one kind become one pile, others one item each
   * @param radius the monster's body radius (bigger bodies throw their loot further)
   */
  burst(at: THREE.Vector3, drops: [string, number][], radius = 0.6) {
    const list: [string, number][] = [];
    for (const [id, n] of drops) {
      if (!(n >= 1) || !(id === MON || DEFS[id])) continue;
      const same = stackable(id) && list.find(l => l[0] === id);
      if (same) same[1] += n; else if (stackable(id)) list.push([id, n]); else for (let i = 0; i < n; i++) list.push([id, 1]);
    }
    if (!list.length) return;
    const until = Date.now() + MOB_TTL, cy = at.y + 0.6 + radius * 0.6, T = 0.75; // T: about the time in the air (s)
    list.forEach(([id, n], i) => {
      const a = (i / list.length) * Math.PI * 2 + Math.random() * 0.7, dist = 1.1 + radius * 0.7 + Math.random() * 1.2;
      const g = this.make(id, n, at.x, at.z, until);
      g.fly = { vx: Math.cos(a) * dist / T, vy: 5 + Math.random() * 1.5, vz: Math.sin(a) * dist / T, cy, bounces: 0, delay: i * 0.05, sx: Math.random() * 8 - 4, sz: Math.random() * 8 - 4 };
    });
    this.cap(); this.host.thud?.();
  }
  /** Put n of an item from the bag on the ground a step in front of the player (they never vanish). False if unknown. */
  drop(id: string, n = 1): boolean {
    if (!DEFS[id] || !(n >= 1)) return false;
    const P = this.host.player, C = this.host.colliders, fx = Math.sin(P.facing), fz = Math.cos(P.facing);
    let reach = 0; // a step ahead, but never through a wall or into a rock: stop short of anything solid
    for (const r of [0.4, 0.8, 1.1]) { if (C?.inside(P.pos.x + fx * r, P.pos.y + 0.5, P.pos.z + fz * r, 0.2)) break; reach = r; }
    const copies = stackable(id) ? 1 : n;
    for (let i = 0; i < copies; i++) {
      const side = (Math.random() - 0.5) * 0.6 + (copies > 1 ? (i - (copies - 1) / 2) * 0.35 : 0), x = P.pos.x + fx * 0.3 + fz * side, z = P.pos.z + fz * 0.3 - fx * side;
      const g = this.make(id, stackable(id) ? n : 1, x, z, 0), out = Math.max(0, reach - 0.3) / 0.45; // (a short toss: about 0.45 s in the air)
      g.fly = { vx: fx * out, vy: 2, vz: fz * out, cy: P.pos.y + 1.1, bounces: 1, delay: i * 0.06, sx: Math.random() * 4 - 2, sz: Math.random() * 4 - 2 };
    }
    this.cap(); this.host.thud?.();
    return true;
  }
  /** True while something with this id lies on the ground (a Warden's blade is not given twice). */
  has(id: string) { return this.items.some(g => g.id === id); }
  /**
   * For the frame drawn at load (main.ts warmShaders): a ring, a pillar and a purse of mon in the scene, so the first
   * loot of the game compiles no shaders (they stalled the first kill's frame ~0.15 s). Returns the undo.
   */
  showFx(): () => void {
    const purse = groundModel(MON), glow = [this.rings, this.pillars], was = glow.map(m => [m.count, m.visible] as const);
    purse.traverse(o => { o.frustumCulled = false; }); this.root.add(purse);
    for (const m of glow) { m.count = 1; m.visible = true; } // (instance 0: at the origin)
    return () => { purse.removeFromParent(); glow.forEach((m, i) => { [m.count, m.visible] = was[i]; }); };
  }
  /**
   * Every item in the game in the scene while the shaders are compiled at load, so no loot compiles one in a fight (the straw
   * a swing cuts from the grass: the first hit's ~0.2 s). Never drawn; the undo lets the models go again.
   */
  showItems(): () => void {
    const shown = Object.keys(DEFS).map(groundModel);
    for (const o of shown) this.root.add(o);
    return () => { for (const o of shown) o.removeFromParent(); protos.clear(); };
  }

  // ---------------------------------------------------------------- picking up (Interact: world/Interact.ts)
  /**
   * The nearest item in reach as something for Interact to choose (world/Interact.ts), with its prompt; null if none.
   * Filled in, not made.
   */
  offer(): Target | null {
    const g = this.inReach(PICK_R); if (!g) return null;
    const T = this.tgt, P = this.host.player.pos;
    if (g !== this.nearest || this.labelAt !== this.scans) { // (the count of the rest only changes with a scan)
      this.labelAt = this.scans;
      const key = this.host.keyName?.() ?? 'V', more = this.close.filter(o => o !== g && !o.fly && Math.hypot(o.x - P.x, o.z - P.z) < GATHER_R).length;
      T.label = `Pick up <b style="color:${colorOf(g.id)}">${nameOf(g)}</b>${g.n > 1 && g.id !== MON ? ` (x${g.n})` : ''}${more ? ` <small>· hold ${key}: all ${more + 1}</small>` : ''}`;
    }
    this.nearest = g; T.x = g.x; T.z = g.z; T.d = Math.hypot(g.x - P.x, g.z - P.z);
    return T;
  }
  /** Interact pressed with an item chosen: pick up the nearest in reach and gather on while it is held. False if there is none. */
  press(): boolean {
    const g = this.inReach(PICK_R); if (!g) return false;
    this.holding = true; this.holdT = 0; this.gatherT = 0; this.refused.clear(); this.toldFull = false;
    this.pick(g);
    return true;
  }
  /** The key let go (or the window lost focus): stop gathering. */
  release() { this.holding = false; }
  /** The nearest landed item within r of the player that may be picked up now, or null. */
  private inReach(r: number): Ground | null {
    const H = this.host, P = H.player.pos;
    if (H.player.dead || H.player.uiOpen || !(H.canAct?.() ?? true)) return null;
    let best: Ground | null = null, bd = r;
    for (const g of this.close) {
      if (g.fly || this.refused.has(g) || Math.abs(g.y - P.y) > REACH_Y) continue;
      const d = Math.hypot(g.x - P.x, g.z - P.z); if (d < bd) { bd = d; best = g; }
    }
    return best;
  }
  /** Into the bag (or the purse). A full bag leaves it where it lies. */
  private pick(g: Ground): boolean {
    const H = this.host;
    if (g.id === MON) { H.inv.mon += g.n; H.inv.save(); }
    else if (!H.inv.add(g.id, g.n)) {
      this.refused.add(g);
      if (!this.toldFull) { this.toldFull = true; H.toast(`Your bag is full: the ${nameOf(g)} stays on the ground`, '#e0a060'); }
      return false;
    }
    const [text, color] = lootLine(g.id, g.n); H.loot(text, color); H.chime?.();
    this.forget(g, true);
    return true;
  }

  // ---------------------------------------------------------------- per frame
  update(dt: number) {
    this.clock += dt;
    if ((this.scanT -= dt) <= 0 || this.dirty) { this.scanT = SCAN; this.dirty = false; this.scan(); }
    for (const g of this.items) if (g.fly) this.flyStep(g, dt);
    const t = this.clock, ease = 1 - Math.min(1, dt * 5);
    for (const g of this.drawn) {
      const o = g.o!; if (g.fly) continue;
      g.settle = Math.min(1, g.settle + dt * 3);
      o.position.set(g.x, g.y + HOVER + Math.sin(t * 2.2 + g.phase * 6.28) * BOB * g.settle, g.z);
      o.rotation.y += SPIN * dt; o.rotation.x *= ease; o.rotation.z *= ease; // (the tumble of the fall eases out)
    }
    const P = this.host.player.pos;
    for (let i = this.going.length - 1; i >= 0; i--) { // picked up: a quick hop into your chest
      const f = this.going[i]; f.t += dt;
      f.o.position.lerp(_v.set(P.x, P.y + 1.1, P.z), Math.min(1, dt * 14)); f.o.scale.setScalar(Math.max(0.15, 1 - f.t * 3));
      if (f.t > 0.28) { f.o.removeFromParent(); this.going.splice(i, 1); }
    }
    (this.rings.material as THREE.MeshBasicMaterial).opacity = 0.75 + 0.25 * Math.sin(t * 3); // a slow shared pulse
    if (this.holding && (this.holdT += dt) > HOLD_GATHER && (this.gatherT -= dt) <= 0) { // the key held: gather everything around you
      this.gatherT = GATHER_EVERY;
      const g = this.inReach(GATHER_R); if (g) this.pick(g);
    }
    this.hud();
    if (this.saveT >= 0 && (this.saveT -= dt) < 0) { if (this.items.some(g => g.fly)) this.saveT = 0.5; else this.save(); } // (items in the air: wait until they land)
  }
  /** Distances, despawns, which items get a model, and the ring / pillar instances. */
  private scan() {
    const P = this.host.player.pos, now = Date.now(); this.scans++;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const g = this.items[i];
      if (g.until && now > g.until && !g.fly) { this.forget(g); continue; } // a monster's leftovers, unclaimed: gone
      g.d = Math.hypot(g.x - P.x, g.z - P.z);
    }
    const sorted = this.items.slice().sort((a, b) => a.d - b.d); // (at most CAP items, five times a second)
    let k = 0, models = 0; this.close.length = 0;
    for (const g of sorted) {
      if (g.d < CLOSE_R) this.close.push(g);
      if (g.fly || (g.d < MODEL_R && models < MAX_MODELS)) { models++; this.show(g); } else this.hide(g);
      if (g.fly || g.d > RING_R) continue;
      const big = DEFS[g.id]?.rarity === 'legendary' ? 1.25 : 1;
      _m.compose(_v.set(g.x, g.y + 0.04, g.z), g.tilt, _s.set(big, 1, big)); this.rings.setMatrixAt(k, _m);
      _m.compose(_v.set(g.x, g.y, g.z), _q.identity(), _s.set(1, PILLAR[DEFS[g.id]?.rarity] ?? PILLAR.common, 1)); this.pillars.setMatrixAt(k, _m);
      _c.set(colorOf(g.id)); this.rings.setColorAt(k, _c); this.pillars.setColorAt(k, _c);
      k++;
    }
    for (const m of [this.rings, this.pillars]) { m.count = k; m.visible = k > 0; m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true; } // (none: no draw call at all)
  }
  private show(g: Ground) {
    if (!g.o) { g.o = groundModel(g.id); g.o.position.set(g.x, g.fly ? g.fly.cy : g.y + HOVER, g.z); g.o.rotation.y = g.phase * 6.28; }
    if (!g.o.parent) this.root.add(g.o);
    this.drawn.add(g);
  }
  private hide(g: Ground) {
    if (g.o?.parent) g.o.removeFromParent();
    this.drawn.delete(g);
    if (g.d > MODEL_R * 2) g.o = null; // far away: let the clone go (it is cheap to make again)
  }
  /** One step of an item in the air: gravity, a couple of soft bounces, then it settles into its hover. */
  private flyStep(g: Ground, dt: number) {
    const f = g.fly!;
    if (f.delay > 0) { f.delay -= dt; if (g.o) g.o.visible = false; return; } // (a burst comes out one item after another)
    f.vy -= GRAVITY * dt; g.x += f.vx * dt; g.z += f.vz * dt; f.cy += f.vy * dt;
    const floor = this.groundY(g.x, g.z, f.cy) + HOVER;
    if (f.cy <= floor && f.vy < 0) {
      f.cy = floor;
      if (f.vy < -3 && f.bounces < 2) { f.vy *= -0.3; f.vx *= 0.45; f.vz *= 0.45; f.sx *= 0.5; f.sz *= 0.5; f.bounces++; }
      else this.land(g);
    }
    if (g.o) { g.o.visible = true; g.o.position.set(g.x, f.cy, g.z); g.o.rotation.x += f.sx * dt; g.o.rotation.z += f.sz * dt; g.o.rotation.y += SPIN * dt; }
  }
  private land(g: Ground) {
    const C = this.host.colliders, cy = g.fly!.cy;
    if (C) { const p = { x: g.x, y: cy - HOVER, z: g.z }; C.resolve(p, 0.25); g.x = p.x; g.z = p.z; } // not inside a trunk or a rock
    g.y = this.groundY(g.x, g.z, cy); g.fly = null; g.settle = 0;
    this.tiltOf(g); this.dirty = true; this.saveSoon();
  }
  /** Height to rest on at (x, z): the terrain, a rock top or floor reachable from y, or the sea's surface (loot floats). */
  private groundY(x: number, z: number, y: number) {
    return Math.max(this.host.land.heightAt(x, z), this.host.colliders?.floorAt(x, z, y, 0.6) ?? -Infinity, WATER_Y);
  }
  /** Lay the ring along the slope under an item (flat on floors, rocks and water). */
  private tiltOf(g: Ground) {
    const L = this.host.land, h = L.heightAt(g.x, g.z), e = 0.4;
    if (g.y > h + 0.05) { g.tilt.identity(); return; }
    _n.set(L.heightAt(g.x - e, g.z) - L.heightAt(g.x + e, g.z), 2 * e, L.heightAt(g.x, g.z - e) - L.heightAt(g.x, g.z + e)).normalize();
    g.tilt.setFromUnitVectors(UP, _n);
  }

  // ---------------------------------------------------------------- the name tags (the prompt is world/Interact.ts's)
  private hud() {
    const H = this.host, g = this.inReach(PICK_R);
    if (!g) this.nearest = null;
    const cam = H.camera, P = H.player.pos, show = !H.player.uiOpen;
    let k = 0;
    for (const o of this.close) {
      if (k >= TAGS || !show) break;
      if (o.fly || !o.o?.parent) continue;
      const d = Math.hypot(o.x - P.x, o.z - P.z); if (d > TAG_R) continue;
      _v.set(o.x, o.y + HOVER + 0.42, o.z).project(cam); if (_v.z > 1) continue;
      const el = this.tags[k++], text = `${nameOf(o)}${o.n > 1 && o.id !== MON ? ` ×${o.n}` : ''}`;
      if (el.textContent !== text) el.textContent = text;
      el.style.color = colorOf(o.id); el.classList.toggle('near', o === g);
      el.style.opacity = String(Math.min(1, (TAG_R - d) / 3));
      el.style.transform = `translate(${(_v.x * 0.5 + 0.5) * innerWidth}px, ${(-_v.y * 0.5 + 0.5) * innerHeight}px) translate(-50%, -100%)`;
      el.style.display = 'block';
    }
    for (; k < TAGS; k++) this.tags[k].style.display = 'none';
  }

  // ---------------------------------------------------------------- bookkeeping and the save
  private make(id: string, n: number, x: number, z: number, until: number): Ground {
    const g: Ground = { id, n, x, y: this.host.land.heightAt(x, z), z, until, seq: this.seq++, fly: null, o: null, d: 0, phase: Math.random(), settle: 1, tilt: new THREE.Quaternion() };
    this.items.push(g); this.dirty = true; this.saveSoon();
    return g;
  }
  /** Take an item off the ground: gone, or (picked) hopping into the player. */
  private forget(g: Ground, picked = false) {
    const i = this.items.indexOf(g); if (i >= 0) this.items.splice(i, 1);
    this.drawn.delete(g); this.refused.delete(g);
    const c = this.close.indexOf(g); if (c >= 0) this.close.splice(c, 1);
    if (g.o?.parent && picked) this.going.push({ o: g.o, t: 0 }); else g.o?.removeFromParent();
    this.dirty = true; this.saveSoon();
  }
  /** Over CAP: the oldest items vanish. */
  private cap() {
    if (this.items.length <= CAP) return;
    for (const g of this.items.slice().sort((a, b) => a.seq - b.seq).slice(0, this.items.length - CAP)) this.forget(g);
  }
  /** Save within half a second (changes come in bursts: one write for a whole kill's loot). */
  private saveSoon() { if (this.saveT < 0) this.saveT = 0.5; }
  /** Write every item to localStorage (items still in the air are saved where they are; they land on load). */
  save() {
    this.saveT = -1;
    const r = (v: number) => Math.round(v * 100) / 100;
    const items = this.items.map(g => [g.id, g.n, r(g.x), g.fly ? null : r(g.y), r(g.z), g.until, g.seq]);
    try { localStorage.setItem(KEY, JSON.stringify({ v: 1, items })); } catch { /* storage blocked: the ground forgets on reload */ }
  }
  private load() {
    let d: any; try { d = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return; }
    if (!Array.isArray(d?.items)) return;
    const now = Date.now();
    for (const row of d.items) {
      if (!Array.isArray(row)) continue;
      const [id, n, x, y, z, until, seq] = row;
      if (!(id === MON || DEFS[id]) || !(n >= 1) || !Number.isFinite(x) || !Number.isFinite(z) || (until && until < now)) continue;
      const g = this.make(id, stackable(id) ? Math.floor(n) : 1, x, z, Number.isFinite(until) ? until : 0);
      g.y = Number.isFinite(y) ? y : this.groundY(x, z, this.host.land.heightAt(x, z) + 1);
      if (Number.isFinite(seq)) g.seq = seq;
      this.tiltOf(g);
    }
    this.seq = this.items.reduce((s, g) => Math.max(s, g.seq + 1), 0);
    this.saveT = -1;
  }
}
