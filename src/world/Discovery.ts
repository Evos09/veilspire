/**
 * Things to find and use in the wilds (sites from data/discovery.ts):
 *  - cooking pots (towns, stable hamlets, enemy camps): Interact opens the cooking panel (ui/Cooking.ts)
 *  - hidden chests on hilltops and ridges: Interact opens them (mon, ingredients, sometimes gear)
 *  - enemy camps: tents and a campfire guarded by four of the region's toughest monsters; the camp chest only opens
 *    once every guard is down
 *  - shrines: a ring of four glowing stepping stones round an altar; the plaque's riddle gives the order. Step on
 *    them in that order (a wrong step puts them all out); solved, the altar gives a Spirit Orb. Four orbs offered
 *    at any altar buy +20 health or +20 stamina
 *  - Kodama: little white forest spirits hiding everywhere; walk up to one to find it. Every five found, your bag
 *    grows by five slots
 * Progress is saved with the bag (Inventory.story: chests, kodama, shrines, orbs taken, upgrades).
 * The use in reach (these, and the campfires' and the chapters' added with addUse) is one of the things the Interact key
 * chooses between (nearUse(); world/Interact.ts), which shows its prompt.
 * Author: Claude.
 */
import * as THREE from 'three';
import { sites, potSpots, riddle, STONES, type Camp, type Shrine, type Site } from '../data/discovery.js';
import { ITEMS, RANDOM_GEAR } from '../data/items.js';
import { INGREDIENT_PRICES } from '../data/cooking.js';
import { attach } from './MobLOD.js';
import { asset, loadGLB, loadTexture } from './Assets.js';
import type { Target } from './Interact.js';

/** Place a curated 3D GLB prop from manifest.props (cached once), hiding procedural fallback meshes once loaded. */
function placeProp(parent: THREE.Object3D, id: string, x: number, y: number, z: number, ry = 0, scale = 1, fallbacks: THREE.Object3D[] = [], onPlaced?: (m: THREE.Object3D) => void) {
  const url = asset('props', id);
  if (!url) return;
  void loadGLB(url, `prop "${id}"`).then((scene: THREE.Object3D | null) => {
    if (!scene) return;
    const m = scene.clone(true);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.scale.setScalar(scale);
    for (const f of fallbacks) f.visible = false;
    parent.add(m);
    onPlaced?.(m);
  });
}

export interface DiscoveryHost {
  scene: THREE.Scene;
  land: { heightAt(x: number, z: number): number; slopeAt(x: number, z: number): number; regionAt(x: number, z: number): { id: string } | null };
  player: any; // player/Player.js: pos, onGround, uiOpen, typing, dead, mount, maxHp, maxStamina
  inv: any; // player/Inventory.js: story, level, mon, add(id, n), take(id, n), count(id), expand(n), save()
  mobs: any[]; // world/Mobs.js mobs (camp guards carry `camp`)
  colliders: { box(x: number, z: number, ry: number, hx: number, hz: number, top: number, o?: object): unknown; circle(x: number, z: number, r: number, top: number, o?: object): unknown };
  cook(): void; // open the cooking panel
  stats(): void; // re-apply stats after an upgrade (Combat.applyStats)
  toast(text: string, color?: string): void;
  loot(text: string, color: string): void;
  banner(title: string, sub: string): void;
  sfx?: { tone(dur: number, f0: number, f1: number, gain: number, type?: OscillatorType): void };
  /** Show items bursting out of a point (player/LootFx.ts). */
  drops?(at: THREE.Vector3, ids: string[]): void;
  /** Destructible crates, barrels & clay pots (world/Breakables.ts). */
  breakables?: { register(kind: 'crate' | 'barrel' | 'pot', mesh: THREE.Object3D, x: number, y: number, z: number, r?: number): void };
}

type Use = { x: number; y: number; z: number; r: number; label: () => string | null; act: () => void };
type Spot = { g: THREE.Object3D; x: number; z: number; tick?: (dt: number, t: number) => void };
type ShrineState = { site: Shrine; stones: THREE.Mesh[]; lit: number; orb: THREE.Mesh; y: number };
type CampState = { site: Camp; guards: any[]; cleared: boolean; lockFx: THREE.Object3D | null };

const SHOW = 170, REACH = 2.4; // m: sites are drawn within SHOW; used within REACH
const M = (color: string, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o });
let _pbrBound = false;
function bindDiscoveryPbr() {
  if (_pbrBound) return;
  _pbrBound = true;
  const rep = (url: string | null, srgb: boolean, r = 2) => {
    if (!url) return undefined;
    const t = loadTexture(url, { srgb });
    t.repeat.set(r, r);
    return t;
  };
  const linenMap = rep(asset('textures', 'linen'), true, 3);
  const linenNrm = rep(asset('textures', 'linen_n'), false, 3);
  const linenRgh = rep(asset('textures', 'linen_r'), false, 3);
  if (linenMap || linenNrm) {
    for (const m of [MAT.cloth, MAT.clothDark, MAT.clothOlive, MAT.clothSand, MAT.clothTerra, MAT.clothFrost, MAT.clothAsh, MAT.clothIndigo, MAT.clothPlum, MAT.clothAmber, MAT.clothMoss, MAT.rug]) {
      if (linenMap) m.map = linenMap;
      if (linenNrm) { m.normalMap = linenNrm; m.normalScale.set(0.85, 0.85); }
      if (linenRgh) m.roughnessMap = linenRgh;
      m.needsUpdate = true;
    }
  }
  const stoneMap = rep('assets/textures/buildings/stone.jpg', true, 2);
  const stoneNrm = rep('assets/textures/buildings/stone_n.jpg', false, 2);
  const stoneRgh = rep('assets/textures/buildings/stone_r.jpg', false, 2);
  for (const m of [MAT.stone, MAT.stoneDark]) {
    if (stoneMap) m.map = stoneMap;
    if (stoneNrm) { m.normalMap = stoneNrm; m.normalScale.set(0.9, 0.9); }
    if (stoneRgh) m.roughnessMap = stoneRgh;
    m.needsUpdate = true;
  }
  const woodMap = rep('assets/textures/buildings/wood.jpg', true, 2);
  const woodNrm = rep('assets/textures/buildings/wood_n.jpg', false, 2);
  const woodRgh = rep('assets/textures/buildings/wood_r.jpg', false, 2);
  for (const m of [MAT.wood, MAT.woodDark, MAT.woodLight]) {
    if (woodMap) m.map = woodMap;
    if (woodNrm) { m.normalMap = woodNrm; m.normalScale.set(0.8, 0.8); }
    if (woodRgh) m.roughnessMap = woodRgh;
    m.needsUpdate = true;
  }
}
const MAT = {
  wood: M('#6a4a30'), woodDark: M('#3e2a1c'), woodLight: M('#8a6846'), woodChar: M('#2c221e'),
  iron: M('#3a3a40', { metalness: 0.6, roughness: 0.5 }), gold: M('#c8a040', { metalness: 0.8, roughness: 0.3 }),
  stone: M('#8a8478'), stoneDark: M('#6a655c'), lacquer: M('#b0302a', { roughness: 0.4 }),
  cloth: M('#d8cfb8', { side: THREE.DoubleSide }), clothDark: M('#5a3a3a', { side: THREE.DoubleSide }),
  clothOlive: M('#46523c', { side: THREE.DoubleSide }), clothSand: M('#dfc9a2', { side: THREE.DoubleSide }),
  clothTerra: M('#a85a36', { side: THREE.DoubleSide }), clothFrost: M('#485666', { side: THREE.DoubleSide }),
  clothAsh: M('#4c1e1e', { side: THREE.DoubleSide }), clothIndigo: M('#2c4b72', { side: THREE.DoubleSide }),
  clothPlum: M('#5e3a6e', { side: THREE.DoubleSide }), clothAmber: M('#a84e24', { side: THREE.DoubleSide }),
  clothMoss: M('#3c5e3a', { side: THREE.DoubleSide }), rug: M('#6b2d26', { roughness: 0.95 }),
  bone: M('#dfd8c4', { roughness: 0.72 }), dirt: M('#4d4031', { roughness: 0.98 }),
  lockSeal: M('#d9382a', { emissive: '#ff3b24', emissiveIntensity: 1.5, roughness: 0.35 }),
  runeGlow: M('#7ad4ff', { emissive: '#58b8ff', emissiveIntensity: 1.4, roughness: 0.4 }),
  fire: new THREE.MeshBasicMaterial({ color: '#ffa040', transparent: true, opacity: 0.9 }),
  kodama: M('#f4f2ea', { emissive: '#dfe8d0', emissiveIntensity: 0.35, roughness: 0.6 }), eye: new THREE.MeshBasicMaterial({ color: '#1a1a1a' }),
};

/** Deterministic seeded RNG from a camp id string so every camp has a unique, stable layout. */
function campRng(id: string, x: number, z: number) {
  let h = 2166136261 ^ Math.round(x * 13) ^ Math.round(z * 29);
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  let s = (h >>> 0) || 1337;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** Count how many guards of a camp are still alive and valid (resilient against vanished/out-of-bounds mobs). */
function aliveGuards(guards: any[]): number {
  let n = 0;
  for (const m of guards) {
    if (!m || m.dead || m.gone) continue;
    if (typeof m.hp === 'number' && m.hp <= 0) continue;
    if (m.pos && (Number.isNaN(m.pos.x) || Math.abs(m.pos.y) > 900)) continue;
    n++;
  }
  return n;
}
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, ry = 0) => {
  const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.rotation.y = ry; o.castShadow = true; o.receiveShadow = true; return o;
};

export class Discovery {
  private host: DiscoveryHost;
  private uses: Use[] = [];
  private spots: Spot[] = [];
  private offer: HTMLElement;
  private tgt: Target = { d: 0, x: 0, z: 0, label: '', act: () => this.at?.act() };
  private at: Use | null = null;
  private kodama: { site: Site; g: THREE.Object3D }[] = [];
  private shrines: ShrineState[] = [];
  private camps: CampState[] = [];
  private scanT = 0;
  private clears: [number, number, number][] = [];
  /** The 16 grass clearings nearest the player (shrine floors, camps, chests), refreshed twice a second. */
  nearClears: [number, number, number][] = [];

  constructor(host: DiscoveryHost) {
    this.host = host;
    bindDiscoveryPbr();
    const S = this.story;
    S.chests ??= []; S.kodama ??= []; S.shrines ??= []; S.orbs ??= []; S.clearedCamps ??= [];
    this.offer = document.createElement('div'); this.offer.id = 'offer'; document.body.append(this.offer);
    this.offer.addEventListener('click', e => { const b = (e.target as HTMLElement).closest('button'); if (b) this.upgrade(b.name); });
    const { camps, shrines, chests, kodama } = sites(host.land);
    for (const p of potSpots(host.land)) this.pot(p.x, p.z);
    for (const c of chests) this.chest(c, null);
    for (const c of camps) this.camp(c);
    for (const s of shrines) { this.shrine(s); this.clears.push([s.x, s.z, 10]); }
    for (const c of camps) this.clears.push([c.x, c.z, 12]);
    for (const c of chests) this.clears.push([c.x, c.z, 1.4]);
    for (const k of kodama) if (!S.kodama.includes(k.id)) this.spirit(k);
  }

  /** The use in reach as something for Interact to choose (world/Interact.ts), with its prompt; null if none. Filled in, not made. */
  nearUse(): Target | null {
    const u = this.at, P = this.host.player; if (!u || P.mount) return null;
    const label = u.label(); if (!label) return null;
    const o = this.tgt; o.label = label; o.x = u.x; o.z = u.z; o.d = Math.hypot(P.pos.x - u.x, P.pos.z - u.z);
    return o;
  }

  /**
   * Something another system lets you use with Interact (story/Chapters.ts spots, world/Campfires.ts fires): nearest wins.
   * `clear` (m): part the grass round it too, like the shrines and chests.
   */
  addUse(u: Use, clear = 0) { this.uses.push(u); if (clear > 0) this.clears.push([u.x, u.z, clear]); }
  /** Part the grass round a place (story/Chapters.ts camps of the Choir). */
  addClear(x: number, z: number, r: number) { this.clears.push([x, z, r]); }
  private get story() { return this.host.inv.story; }
  private y(x: number, z: number) { return this.host.land.heightAt(x, z); }
  private minFootprintY(cx: number, cz: number, ry: number, hx: number, hz: number) {
    const c = Math.cos(ry), s = Math.sin(ry);
    let minY = this.y(cx, cz);
    const pts: [number, number][] = [[-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]];
    for (const [lx, lz] of pts) {
      const h = this.y(cx + lx * c + lz * s, cz - lx * s + lz * c);
      if (h < minY) minY = h;
    }
    return minY;
  }
  private place(g: THREE.Object3D, x: number, z: number, tick?: Spot['tick']) {
    g.position.set(x, this.y(x, z), z); this.host.scene.add(g); g.visible = false; attach(g, false);
    this.spots.push({ g, x, z, tick });
    return g;
  }

  /**
   * For the frame drawn at load (main.ts warmShaders): every site in the scene (they are out of it until you are near), so
   * the first Kodama or chest to come into view compiles nothing: one linked in a boss fight was a 117 ms frame. Returns the undo.
   */
  showFx(): () => void {
    const culled: THREE.Object3D[] = [];
    for (const s of this.spots) { attach(s.g, true); s.g.visible = true; s.g.traverse(o => { if (o.frustumCulled) { o.frustumCulled = false; culled.push(o); } }); }
    return () => { for (const s of this.spots) { s.g.visible = false; attach(s.g, false); } for (const o of culled) o.frustumCulled = true; };
  }

  // ---------------------------------------------------------------- cooking pots
  private pot(x: number, z: number) {
    const g = new THREE.Group(), y0 = this.y(x, z);
    const bowl = new THREE.LatheGeometry([0, 0.35, 0.42, 0.45, 0.43, 0.4].map((r, i) => new THREE.Vector2(r, i * 0.1)), 14);
    g.add(mesh(bowl, MAT.iron, 0, 0.55, 0));
    for (let i = 0; i < 3; i++) {
      const a = i * 2.09, leg = mesh(new THREE.CylinderGeometry(0.04, 0.045, 1.9), MAT.woodDark, Math.cos(a) * 0.55, 0.55, Math.sin(a) * 0.55);
      leg.rotation.set(Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35); g.add(leg);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2, sx = Math.cos(a) * 0.56, sz = Math.sin(a) * 0.56;
      const sy = this.y(x + sx, z + sz) - y0;
      const st = mesh(new THREE.DodecahedronGeometry(0.18, 0), i % 2 ? MAT.stone : MAT.stoneDark, sx, sy + 0.04, sz, a);
      st.scale.set(1.1, 0.9, 1.0);
      g.add(st);
    }
    const fire = this.fire(g, 0.45);
    for (let i = 0; i < 4; i++) { const l = mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.8), MAT.woodDark, 0, 0.08, 0, i * 0.8); l.rotation.z = Math.PI / 2; g.add(l); }
    this.place(g, x, z, (_dt, t) => fire(t));
    this.host.colliders.circle(x, z, 0.5, y0 + 1, { noClimb: true });
    this.uses.push({ x, y: y0, z, r: REACH, label: () => 'Cook', act: () => this.host.cook() });
  }
  /** A flickering fire in a group; returns its animator. */
  private fire(g: THREE.Group, s: number) {
    const f = mesh(new THREE.ConeGeometry(0.56 * s, 1.4 * s, 7), MAT.fire, 0, 0.6 * s, 0); f.castShadow = false; g.add(f);
    return (t: number) => { f.scale.set(1 + Math.sin(t * 13) * 0.08, 1 + Math.sin(t * 9.7) * 0.18, 1 + Math.cos(t * 11) * 0.08); };
  }

  // ---------------------------------------------------------------- chests
  private chest(site: Site, camp: CampState | null, fixedYaw?: number) {
    const g = new THREE.Group(), open = this.story.chests.includes(site.id);
    const ry = fixedYaw ?? ((site.x * 7.3 + site.z) % 6.28);
    const y = this.y(site.x, site.z);
    // Grounded stone plinth beneath chests so hilltop/ridge chests never float on steep slopes
    const minY = this.minFootprintY(site.x, site.z, ry, 0.54, 0.38);
    const plinthH = Math.max(0.35, (y - minY) + 0.45);
    g.add(mesh(box(1.12, plinthH, 0.8), MAT.stoneDark, 0, 0.02 - plinthH * 0.5, 0));

    g.add(mesh(box(0.95, 0.5, 0.62), MAT.wood, 0, 0.25, 0));
    for (const x of [-0.3, 0.3]) g.add(mesh(box(0.06, 0.52, 0.64), MAT.iron, x, 0.26, 0));
    const lid = new THREE.Group(); lid.position.set(0, 0.5, -0.31); g.add(lid);
    lid.add(mesh(box(0.97, 0.18, 0.64), MAT.wood, 0, 0.09, 0.32), mesh(box(0.14, 0.12, 0.05), MAT.gold, 0, 0.02, 0.65));
    lid.rotation.x = open ? -1.9 : 0;

    // Visible iron chains & glowing crimson seal while a camp chest is locked
    let lockFx: THREE.Group | null = null;
    if (camp) {
      lockFx = new THREE.Group();
      lockFx.add(mesh(box(0.99, 0.05, 0.06), MAT.iron, 0, 0.52, 0.31));
      lockFx.add(mesh(box(0.16, 0.22, 0.08), MAT.iron, 0, 0.45, 0.33));
      const seal = mesh(new THREE.OctahedronGeometry(0.085, 0), MAT.lockSeal, 0, 0.46, 0.39);
      seal.castShadow = false;
      lockFx.add(seal);
      lockFx.visible = !open && !camp.cleared && aliveGuards(camp.guards) > 0;
      g.add(lockFx);
      camp.lockFx = lockFx;
    }

    g.rotation.y = ry;
    this.place(g, site.x, site.z, lockFx ? (_dt, t) => {
      if (lockFx && lockFx.visible) {
        const s = 1 + Math.sin(t * 4.5) * 0.12;
        lockFx.children[2].scale.setScalar(s);
        lockFx.children[2].rotation.y = t * 1.8;
      }
    } : undefined);
    this.host.colliders.box(site.x, site.z, ry, 0.5, 0.34, y + 0.55);
    this.uses.push({
      x: site.x, y, z: site.z, r: camp ? 2.6 : REACH,
      label: () => {
        if (this.story.chests.includes(site.id)) return null;
        if (camp && !camp.cleared) {
          const left = aliveGuards(camp.guards);
          if (left > 0) return `Locked chest — defeat camp guards (${left} remaining)`;
        }
        return 'Open chest';
      },
      act: () => {
        if (this.story.chests.includes(site.id)) return;
        if (camp && !camp.cleared) {
          const left = aliveGuards(camp.guards);
          if (left > 0) {
            this.host.sfx?.tone(0.18, 160, 110, 0.12, 'square');
            this.host.toast(`The seal holds — defeat ${left} remaining camp ${left === 1 ? 'guard' : 'guards'}`, '#e88870');
            return;
          }
        }
        this.story.chests.push(site.id); lid.rotation.x = -1.9;
        if (lockFx) lockFx.visible = false;
        this.lootChest(!!camp, new THREE.Vector3(site.x, y + 0.2, site.z)); this.host.sfx?.tone(0.5, 520, 1040, 0.15, 'triangle');
      },
    });
  }
  private lootChest(big: boolean, at: THREE.Vector3) {
    const inv = this.host.inv, lvl = inv.level, ings = Object.keys(INGREDIENT_PRICES), items = ITEMS as Record<string, { name: string }>, got: string[] = [];
    const mon = Math.round((big ? 150 : 60) + Math.random() * (big ? 250 : 140) + lvl * (big ? 12 : 6));
    inv.mon += mon; this.host.loot(`+${mon} mon`, '#e8c26a');
    for (let i = 0; i < (big ? 3 : 2); i++) { const id = ings[Math.floor(Math.random() * ings.length)]; if (inv.add(id)) { got.push(id); this.host.loot(items[id].name, '#9ad86a'); } }
    if (big || Math.random() < 0.4) { const n = 4 + Math.floor(Math.random() * 8); if (inv.add('arrows', n)) { got.push('arrows'); this.host.loot(`+${n} Arrows`, '#d8d4cc'); } }
    if (big || Math.random() < 0.3) {
      const band = [...RANDOM_GEAR].reverse().find(([min]) => lvl >= (min as number)) ?? RANDOM_GEAR[0], pool = band[1] as string[];
      const id = pool[Math.floor(Math.random() * pool.length)]; if (inv.add(id)) { got.push(id); this.host.loot(`${items[id].name}!`, '#c89aff'); }
    }
    this.host.drops?.(at, got);
    inv.save();
  }

  // ---------------------------------------------------------------- enemy camps
  private camp(c: Camp) {
    const g = new THREE.Group();
    const guards = this.host.mobs.filter(m => m.camp === c.id);
    const y0 = this.y(c.x, c.z);
    const rnd = campRng(c.id, c.x, c.z);
    // 4 distinct camp archetypes: 0: Scout Watch-Camp (watchtower), 1: Palisade Clan Fort (gatehouse & skull banners),
    // 2: Supply-Wagon Outpost (raider caravan wagon & crates), 3: Stone-Ruin Bivouac (cracked pillars & glowing hearth)
    const style = Math.floor(rnd() * 4);
    const baseYaw = rnd() * Math.PI * 2;

    // Biome-adapted cloth & timber palette across all 11 regions
    const reg = (c.region || '').toLowerCase();
    const isSnow = /snow|frost|rime|glacier/.test(reg);
    const isDesert = /desert|sand|dune|sun|red/.test(reg);
    const isAsh = /ash|volcan|ember|caldera/.test(reg);
    const isCoast = /coast|glass/.test(reg);
    const isDusk = /dusk/.test(reg);
    const isAmber = /amber/.test(reg);
    const isMarsh = /march|emerald/.test(reg);
    const clothMain = isSnow ? MAT.clothFrost : isDesert ? MAT.clothTerra : isAsh ? MAT.clothAsh : isCoast ? MAT.clothIndigo
      : isDusk ? MAT.clothPlum : isAmber ? MAT.clothAmber : isMarsh ? MAT.clothMoss : (style % 2 ? MAT.clothDark : MAT.clothOlive);
    const clothTrim = isSnow ? MAT.cloth : isDesert ? MAT.clothSand : isAsh ? MAT.clothDark : isDusk ? MAT.cloth : MAT.cloth;
    const bannerAccent = isSnow ? MAT.clothFrost : isCoast ? MAT.clothIndigo : isDusk ? MAT.clothPlum : MAT.lacquer;
    const timber = isAsh ? MAT.woodChar : isDesert ? MAT.woodLight : MAT.woodDark;
    const plank = isAsh ? MAT.woodDark : isDesert ? MAT.woodLight : MAT.wood;

    // Helper: local (lx, lz) rotated by baseYaw into camp world offsets
    const cosB = Math.cos(baseYaw), sinB = Math.sin(baseYaw);
    const toWorld = (lx: number, lz: number): [number, number] => [c.x + lx * cosB + lz * sinB, c.z - lx * sinB + lz * cosB];
    const relY = (lx: number, lz: number) => { const [wx, wz] = toWorld(lx, lz); return this.y(wx, wz) - y0; };
    const minLocalY = (lx: number, lz: number, hx: number, hz: number) => {
      let m = relY(lx, lz);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const h = relY(lx + sx * hx, lz + sz * hz);
        if (h < m) m = h;
      }
      return m;
    };
    const addLocalBoxCol = (lx: number, lz: number, hx: number, hz: number, h: number, extraYaw = 0) => {
      const [wx, wz] = toWorld(lx, lz);
      this.host.colliders.box(wx, wz, baseYaw + extraYaw, hx, hz, this.y(wx, wz) + h, { noClimb: true });
    };

    // 1. Terrain-draped packed dirt/ash ground circle (zero floating on slopes!) & stone-ringed central hearth
    const padR = style >= 2 ? 8.0 : 6.8;
    const segs = 20, rings = 3;
    const padPos: number[] = [], padIdx: number[] = [];
    padPos.push(0, 0.03, 0);
    for (let rIdx = 1; rIdx <= rings; rIdx++) {
      const rr = (rIdx / rings) * padR;
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const px = Math.cos(a) * rr, pz = Math.sin(a) * rr;
        padPos.push(px, relY(px, pz) + 0.03, pz);
      }
    }
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      padIdx.push(0, 1 + next, 1 + s);
      for (let rIdx = 1; rIdx < rings; rIdx++) {
        const base0 = 1 + (rIdx - 1) * segs, base1 = 1 + rIdx * segs;
        padIdx.push(base0 + s, base0 + next, base1 + s, base0 + next, base1 + next, base1 + s);
      }
    }
    const padGeo = new THREE.BufferGeometry();
    padGeo.setAttribute('position', new THREE.Float32BufferAttribute(padPos, 3));
    padGeo.setIndex(padIdx);
    padGeo.computeVertexNormals();
    const pad = new THREE.Mesh(padGeo, MAT.dirt);
    pad.receiveShadow = true;
    g.add(pad);

    const fireStones: THREE.Object3D[] = [];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rnd() * 0.2, r = 1.05 + rnd() * 0.14;
      const sx = Math.cos(a) * r, sz = Math.sin(a) * r, sy = relY(sx, sz);
      const st = mesh(new THREE.DodecahedronGeometry(0.24 + rnd() * 0.08, 0), style === 3 && i % 3 === 0 ? MAT.runeGlow : (i % 2 ? MAT.stone : MAT.stoneDark), sx, sy + 0.08, sz, rnd() * 6);
      st.scale.set(1.2, 0.85, 1.0);
      g.add(st);
      fireStones.push(st);
    }
    placeProp(g, 'firepit', 0, 0.02, 0, rnd() * 6.28, 1.15, fireStones);
    for (let i = 0; i < 5; i++) {
      const lg = mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.15, 6), MAT.woodChar, 0, 0.10, 0, i * 0.63);
      lg.rotation.z = Math.PI / 2;
      g.add(lg);
    }
    // Campfire cooking tripod & hanging iron cauldron on styles 0, 2, 3
    if (style !== 1) {
      for (let i = 0; i < 3; i++) {
        const a = i * 2.09 + 0.3;
        const pole = mesh(new THREE.CylinderGeometry(0.035, 0.045, 2.3, 6), timber, Math.cos(a) * 0.72, 0.78, Math.sin(a) * 0.72);
        pole.rotation.set(Math.sin(a) * 0.34, 0, -Math.cos(a) * 0.34);
        g.add(pole);
      }
      g.add(mesh(new THREE.CylinderGeometry(0.32, 0.26, 0.34, 10), MAT.iron, 0, 0.78, 0));
    }
    const fire = this.fire(g, style === 2 ? 0.85 : 0.74);

    // 2. Open-front WALK-IN Main Command Tent (houses the camp's locked treasure chest!)
    // Grounded timber/stone foundation skirt extends below minCornerY so zero tent edges float on sloped hills.
    const cmdDist = style === 0 ? 6.2 : 7.0;
    const cmdW = style === 3 ? 4.4 : 4.0;
    const cmdD = style === 3 ? 4.2 : 3.8;
    const cmdH = style === 3 ? 2.85 : 2.65;
    const cmdY = relY(0, -cmdDist);
    const cmdMinY = minLocalY(0, -cmdDist, cmdW * 0.52, cmdD * 0.52);
    const cmdDrop = Math.max(0.35, cmdY - cmdMinY + 0.85);
    const cmdGroup = new THREE.Group();
    cmdGroup.position.set(0, cmdY, -cmdDist);
    // Grounded foundation base & entry threshold step
    cmdGroup.add(mesh(box(cmdW + 0.3, cmdDrop, cmdD + 0.3), style === 3 ? MAT.stoneDark : MAT.woodDark, 0, 0.02 - cmdDrop * 0.5, 0));
    // Corner & ridge timber posts (extended into foundation)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const postH = cmdH * 0.86 + cmdDrop;
        cmdGroup.add(mesh(new THREE.CylinderGeometry(0.065, 0.08, postH, 6), timber, sx * (cmdW * 0.48), cmdH * 0.86 - postH * 0.5, sz * (cmdD * 0.48)));
      }
    }
    // Ridge beam & center back pole
    cmdGroup.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, cmdD + 0.5, 6), timber, 0, cmdH + 0.32, 0));
    cmdGroup.children[cmdGroup.children.length - 1].rotation.x = Math.PI / 2;
    const backPostH = cmdH + 0.36 + cmdDrop;
    cmdGroup.add(mesh(new THREE.CylinderGeometry(0.065, 0.08, backPostH, 6), timber, 0, (cmdH + 0.36) - backPostH * 0.5, -cmdD * 0.48));
    // Pitched roof slopes (left & right canvas eaves)
    const roofW = Math.hypot(cmdW * 0.54, 0.65);
    const roofSlope = Math.atan2(0.65, cmdW * 0.54);
    for (const sx of [-1, 1]) {
      const roof = mesh(box(roofW, 0.07, cmdD + 0.45), clothMain, sx * (cmdW * 0.27), cmdH + 0.02, 0);
      roof.rotation.z = -sx * roofSlope;
      cmdGroup.add(roof);
    }
    // Side walls & back wall (FRONT +Z is completely open so the player walks straight inside!)
    for (const sx of [-1, 1]) {
      cmdGroup.add(mesh(box(0.08, cmdH * 0.78, cmdD), clothTrim, sx * (cmdW * 0.48), cmdH * 0.39, 0));
    }
    cmdGroup.add(mesh(box(cmdW, cmdH * 0.86, 0.08), clothMain, 0, cmdH * 0.43, -cmdD * 0.48));
    // Rolled-up doorway curtains & warm tent carpet
    for (const sx of [-1, 1]) {
      cmdGroup.add(mesh(box(0.45, cmdH * 0.76, 0.12), clothMain, sx * (cmdW * 0.42), cmdH * 0.38, cmdD * 0.48));
    }
    const rug = mesh(box(cmdW * 0.66, 0.04, cmdD * 0.68), MAT.rug, 0, 0.04, 0.05);
    rug.castShadow = false;
    cmdGroup.add(rug);
    // Warm hanging tent lantern at doorway top
    cmdGroup.add(mesh(box(0.20, 0.26, 0.20), MAT.fire, 0, cmdH - 0.15, cmdD * 0.46));
    g.add(cmdGroup);

    // Colliders ONLY on command tent's back & side walls (front doorway stays 100% open & walkable)
    addLocalBoxCol(-cmdW * 0.48, -cmdDist, 0.14, cmdD * 0.5, cmdH);
    addLocalBoxCol(cmdW * 0.48, -cmdDist, 0.14, cmdD * 0.5, cmdH);
    addLocalBoxCol(0, -cmdDist - cmdD * 0.48, cmdW * 0.5, 0.14, cmdH);

    // 3. Archetype signature landmark (watchtower / clan gatehouse / raider supply wagon / stone ruin pillars)
    let brazierFire: ((t: number) => void) | null = null;
    if (style === 0) {
      // Archetype 0 — Scout Watch-Camp: grounded timber watchtower with lookout platform, ladder & signal brazier
      const wx = 5.4, wz = -3.4, wy = relY(wx, wz);
      const wMinY = minLocalY(wx, wz, 1.35, 1.35);
      const legDrop = Math.max(0.6, wy - wMinY + 1.2);
      const towerH = 3.5;
      const tw = new THREE.Group();
      tw.position.set(wx, wy, wz);
      tw.rotation.y = -0.45;
      for (const sx of [-1.05, 1.05]) for (const sz of [-1.05, 1.05]) {
        const hLeg = towerH + 1.05 + legDrop;
        tw.add(mesh(new THREE.CylinderGeometry(0.08, 0.11, hLeg, 6), timber, sx, towerH + 1.05 - hLeg * 0.5, sz));
      }
      // Cross-braces & elevated lookout deck
      tw.add(mesh(box(2.5, 0.16, 2.5), plank, 0, towerH, 0));
      for (const sz of [-1.15, 1.15]) tw.add(mesh(box(2.4, 0.14, 0.1), timber, 0, towerH + 0.9, sz));
      for (const sx of [-1.15, 1.15]) tw.add(mesh(box(0.1, 0.14, 2.4), timber, sx, towerH + 0.9, 0));
      // Ladder rungs on the camp-facing side
      for (let rIdx = 0; rIdx < 7; rIdx++) tw.add(mesh(box(0.75, 0.06, 0.06), plank, 0, 0.45 + rIdx * 0.48, 1.12));
      // Signal brazier atop watchtower
      tw.add(mesh(new THREE.CylinderGeometry(0.36, 0.24, 0.34, 8), MAT.iron, 0, towerH + 0.25, 0));
      const bFlame = mesh(new THREE.ConeGeometry(0.28, 0.72, 7), MAT.fire, 0, towerH + 0.65, 0);
      bFlame.castShadow = false;
      tw.add(bFlame);
      brazierFire = (t: number) => { bFlame.scale.set(1 + Math.sin(t * 12) * 0.1, 1 + Math.sin(t * 9) * 0.2, 1 + Math.cos(t * 10) * 0.1); };
      g.add(tw);
      addLocalBoxCol(wx, wz, 1.35, 1.35, towerH + 1.0, -0.45);
    } else if (style === 1) {
      // Archetype 1 — Palisade Clan Fort: fortified timber entrance gatehouse with skull/horn clan trophy
      const gx = 0, gz = 8.4, gy = relY(gx, gz);
      const gMinY = minLocalY(gx, gz, 2.3, 0.5);
      const gDrop = Math.max(0.6, gy - gMinY + 1.1);
      const gate = new THREE.Group();
      gate.position.set(gx, gy, gz);
      for (const sx of [-2.1, 2.1]) {
        const ph = 3.8 + gDrop;
        gate.add(mesh(new THREE.CylinderGeometry(0.16, 0.2, ph, 7), timber, sx, 3.8 - ph * 0.5, 0));
        gate.add(mesh(new THREE.ConeGeometry(0.17, 0.42, 7), plank, sx, 4.0, 0));
        const [pwx, pwz] = toWorld(gx + sx, gz);
        this.host.colliders.circle(pwx, pwz, 0.32, this.y(pwx, pwz) + 3.8, { noClimb: true });
      }
      gate.add(mesh(box(4.8, 0.28, 0.28), timber, 0, 3.25, 0)); // gate lintel
      // Skull & bone horn clan trophy centered on lintel
      gate.add(mesh(new THREE.DodecahedronGeometry(0.26, 0), MAT.bone, 0, 3.35, 0.22));
      for (const sx of [-1, 1]) {
        const horn = mesh(new THREE.ConeGeometry(0.06, 0.55, 5), MAT.bone, sx * 0.34, 3.55, 0.22);
        horn.rotation.z = -sx * 0.85;
        gate.add(horn);
      }
      g.add(gate);
    } else if (style === 2) {
      // Archetype 2 — Supply-Wagon Outpost: grounded raider caravan wagon with spoked wheels & canvas hood
      const wx = 5.2, wz = 2.0, wy = relY(wx, wz);
      const wMinY = minLocalY(wx, wz, 1.3, 2.1);
      const wDrop = Math.max(0.2, wy - wMinY + 0.4);
      const wag = new THREE.Group();
      wag.position.set(wx, wy, wz);
      wag.rotation.y = 0.52;
      // Chassis & side rails
      wag.add(mesh(box(1.9, 0.16, 3.4), plank, 0, 0.82, 0));
      for (const sx of [-0.92, 0.92]) wag.add(mesh(box(0.1, 0.65, 3.4), timber, sx, 1.18, 0));
      wag.add(mesh(box(1.9, 0.65, 0.1), timber, 0, 1.18, -1.65));
      // Grounded wheel chocks / axle props & 4 wheels
      for (const sx of [-1.04, 1.04]) for (const sz of [-1.05, 1.05]) {
        const wheel = mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.12, 12), timber, sx, 0.55, sz);
        wheel.rotation.z = Math.PI / 2;
        wag.add(wheel);
        wag.add(mesh(box(0.16, wDrop, 0.22), MAT.stoneDark, sx, 0.02 - wDrop * 0.5, sz));
      }
      // Arched canvas wagon hood
      const hood = mesh(new THREE.CylinderGeometry(1.02, 1.02, 3.1, 10, 1, true, 0, Math.PI), clothTrim, 0, 1.48, -0.05);
      hood.rotation.set(Math.PI / 2, 0, Math.PI / 2);
      wag.add(hood);
      // Hitch shafts
      for (const sx of [-0.45, 0.45]) wag.add(mesh(box(0.08, 0.08, 1.6), timber, sx, 0.68, 2.4));
      g.add(wag);
      addLocalBoxCol(wx, wz, 1.25, 1.9, 2.4, 0.52);
    } else {
      // Archetype 3 — Stone-Ruin Bivouac: cracked ancient stone pillars & mossy ruin wall fragments (all grounded)
      const pillars: [number, number, number][] = [[5.4, -2.6, 3.6], [4.6, 3.2, 2.5], [-5.2, -2.2, 3.2], [-4.8, 3.6, 2.2]];
      for (let i = 0; i < pillars.length; i++) {
        const [px, pz, ph] = pillars[i], py = relY(px, pz);
        const pMinY = minLocalY(px, pz, 0.55, 0.55);
        const pDrop = Math.max(0.6, py - pMinY + 1.2);
        const colH = ph + pDrop;
        g.add(mesh(box(1.05, pDrop + 0.35, 1.05), MAT.stoneDark, px, py + 0.35 - (pDrop + 0.35) * 0.5, pz, i * 0.4));
        const shaft = mesh(new THREE.CylinderGeometry(0.36, 0.44, colH, 8), i % 2 ? MAT.stone : MAT.stoneDark, px, py + ph - colH * 0.5, pz, i * 0.7);
        if (i === 1) shaft.rotation.z = 0.08;
        g.add(shaft);
        const [pwx, pwz] = toWorld(px, pz);
        this.host.colliders.circle(pwx, pwz, 0.58, this.y(pwx, pwz) + ph, { noClimb: true });
      }
      // Low cracked stone ruin wall behind campfire
      const rwx = -5.6, rwz = 0.8, rwy = relY(rwx, rwz);
      const rwDrop = Math.max(0.6, rwy - minLocalY(rwx, rwz, 0.4, 2.1) + 1.1);
      g.add(mesh(box(0.75, 1.6 + rwDrop, 4.2), MAT.stone, rwx, rwy + 1.6 - (1.6 + rwDrop) * 0.5, rwz, 0.2));
      addLocalBoxCol(rwx, rwz, 0.42, 2.1, 1.6, 0.2);
    }

    // 4. Secondary tents (varied count, shapes & angles per camp archetype; all grounded with slope-safe base skirts)
    const secCount = style === 0 ? 1 : style === 2 ? 3 : 2;
    const secAngles = secCount === 1
      ? [Math.PI * 0.52 + (rnd() - 0.5) * 0.35]
      : secCount === 2
        ? [Math.PI * 0.38 + (rnd() - 0.5) * 0.2, -Math.PI * 0.38 + (rnd() - 0.5) * 0.2]
        : [Math.PI * 0.34, -Math.PI * 0.36, Math.PI * 0.78];
    for (let i = 0; i < secAngles.length; i++) {
      const a = secAngles[i], dist = 6.8 + rnd() * 2.2;
      const tx = Math.sin(a) * dist, tz = Math.cos(a) * dist;
      const ty = relY(tx, tz);
      const tMinY = minLocalY(tx, tz, 1.6, 1.6);
      const tDrop = Math.max(0.35, ty - tMinY + 0.65);
      const tMat = i % 2 === 0 ? clothTrim : clothMain;
      const tentStyle = (style + i) % 3;
      const tGroup = new THREE.Group();
      tGroup.position.set(tx, ty, tz);
      tGroup.rotation.y = Math.atan2(-tx, -tz);
      if (tentStyle === 0) {
        // A-frame ridge tent with grounded timber base plinth
        tGroup.add(mesh(box(2.4, tDrop, 2.8), timber, 0, 0.02 - tDrop * 0.5, 0));
        for (const sx of [-1, 1]) {
          const panel = mesh(box(1.9, 0.06, 2.8), tMat, sx * 0.78, 0.96, 0);
          panel.rotation.z = -sx * 0.88;
          tGroup.add(panel);
        }
        tGroup.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.1, 6), timber, 0, 1.72, 0));
        tGroup.children[tGroup.children.length - 1].rotation.x = Math.PI / 2;
      } else if (tentStyle === 1) {
        // Conical war yurt / teepee with grounded skirt base
        const rYurt = 1.85 + rnd() * 0.3;
        tGroup.add(mesh(new THREE.CylinderGeometry(rYurt * 0.95, rYurt * 1.02, tDrop, 8), timber, 0, 0.02 - tDrop * 0.5, 0));
        tGroup.add(mesh(new THREE.ConeGeometry(rYurt, 2.5 + rnd() * 0.4, 6, 1, true), tMat, 0, 1.25, 0));
        tGroup.add(mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.9 + tDrop, 6), timber, 0, 1.45 - tDrop * 0.5, 0));
      } else {
        // Slanted lean-to supply shelter with extended grounded corner poles
        const roof = mesh(box(3.0, 0.08, 2.2), tMat, 0, 1.75, 0);
        roof.rotation.x = -0.32;
        tGroup.add(roof);
        for (const sx of [-1.35, 1.35]) {
          tGroup.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.1 + tDrop, 6), timber, sx, 2.1 - (2.1 + tDrop) * 0.5, 0.9));
          tGroup.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.45 + tDrop, 6), timber, sx, 1.45 - (1.45 + tDrop) * 0.5, -0.9));
        }
      }
      g.add(tGroup);
      const [wx, wz] = toWorld(tx, tz);
      this.host.colliders.circle(wx, wz, 1.55, this.y(wx, wz) + 2.2, { noClimb: true });
    }

    // 5. Defensive spiked timber palisades & barricades (leaving wide camp entrance gaps; posts driven 0.75 m into terrain)
    const wallArcs = style === 0 ? [[-2.4, -1.7]] : style === 1 ? [[-2.6, -1.1], [1.1, 2.6]] : style === 2 ? [[-2.6, -1.9], [1.9, 2.6]] : [[-2.7, -1.6], [1.6, 2.7]];
    const wallR = style >= 2 ? 10.6 : 9.4;
    for (const [a0, a1] of wallArcs) {
      const steps = Math.max(4, Math.round((a1 - a0) * 6));
      for (let k = 0; k <= steps; k++) {
        const a = a0 + (a1 - a0) * (k / steps);
        const px = Math.sin(a) * wallR, pz = Math.cos(a) * wallR, py = relY(px, pz);
        const h = (style === 0 ? 1.5 : 2.25) + (k % 2) * 0.28 + rnd() * 0.2;
        const postH = h + 0.75;
        const post = mesh(new THREE.CylinderGeometry(0.11, 0.14, postH, 6), timber, px, py + h - postH * 0.5, pz);
        g.add(post);
        // Sharpened top tip
        g.add(mesh(new THREE.ConeGeometry(0.11, 0.34, 6), plank, px, py + h + 0.16, pz));
        // Outward angled defensive spikes on fortified camps
        if (style >= 1 && k % 2 === 0) {
          const sp = mesh(new THREE.ConeGeometry(0.07, 1.45, 5), plank, px + Math.sin(a) * 0.45, py + 0.65, pz + Math.cos(a) * 0.45, a);
          sp.rotation.x = 0.85;
          g.add(sp);
        }
        if (k % 2 === 0) {
          const [wx, wz] = toWorld(px, pz);
          this.host.colliders.circle(wx, wz, 0.48, this.y(wx, wz) + h, { noClimb: true });
        }
      }
    }

    // 6. Regional war banners flanking the entrance & command tent (driven 0.75 m into terrain with stone cairn base)
    const bannerPts: [number, number][] = [[-2.5, cmdDist * 0.75], [2.5, cmdDist * 0.75], [-cmdW * 0.58, -cmdDist + cmdD * 0.46], [cmdW * 0.58, -cmdDist + cmdD * 0.46]];
    const bannerCount = style === 0 ? 2 : 4;
    for (let i = 0; i < bannerCount; i++) {
      const [bx, bz] = bannerPts[i], by = relY(bx, bz);
      g.add(mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.7, 7), MAT.stoneDark, bx, by - 0.15, bz));
      g.add(mesh(new THREE.CylinderGeometry(0.055, 0.07, 4.85, 6), timber, bx, by + 1.68, bz));
      g.add(mesh(box(0.95, 0.06, 0.06), timber, bx + 0.45, by + 3.85, bz));
      const flag = mesh(new THREE.PlaneGeometry(0.88, 1.65), i % 2 ? clothMain : bannerAccent, bx + 0.46, by + 3.0, bz);
      flag.castShadow = false;
      g.add(flag);
    }

    // 7. Props: seating logs, stacked supply crates, barrels, weapon rack, bone pile (each grounded to its exact relY)
    for (let i = 0; i < (style === 0 ? 2 : 3); i++) {
      const a = 0.75 + i * 1.15, r = 2.65 + rnd() * 0.4;
      const lx = Math.sin(a) * r, lz = Math.cos(a) * r;
      const l = mesh(new THREE.CylinderGeometry(0.15, 0.16, 1.55, 7), timber, lx, relY(lx, lz) + 0.12, lz, a);
      l.rotation.z = Math.PI / 2;
      g.add(l);
    }
    // Crates, barrels, buckets & clay pots (upgraded with curated Poly Haven 3D GLB props!)
    const propClusters: [number, number][] = [[3.8, -2.5], [-4.2, -1.8], [3.2, 3.6]];
    for (let i = 0; i < (style === 2 ? 3 : 2); i++) {
      const [cx, cz] = propClusters[i];
      const cy = relY(cx, cz), barY = relY(cx - 0.85, cz + 0.28), potY = relY(cx + 0.72, cz + 0.55);
      const fbCrate1 = mesh(box(0.82, 0.86, 0.82), plank, cx, cy + 0.35, cz, rnd() * 0.8);
      const fbCrate2 = mesh(box(0.62, 0.58, 0.62), plank, cx + 0.12, cy + 1.04, cz - 0.06, rnd() * 1.2);
      const fbBar = mesh(new THREE.CylinderGeometry(0.32, 0.30, 0.94, 10), timber, cx - 0.85, barY + 0.41, cz + 0.28);
      const fbBand1 = mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.06, 10), MAT.iron, cx - 0.85, barY + 0.68, cz + 0.28);
      const fbBand2 = mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.06, 10), MAT.iron, cx - 0.85, barY + 0.22, cz + 0.28);
      g.add(fbCrate1, fbCrate2, fbBar, fbBand1, fbBand2);
      const [wc1x, wc1z] = toWorld(cx, cz), [wbx, wbz] = toWorld(cx - 0.85, cz + 0.28), [wpx, wpz] = toWorld(cx + 0.72, cz + 0.55);
      const wy1 = this.y(wc1x, wc1z), wyb = this.y(wbx, wbz), wyp = this.y(wpx, wpz);
      placeProp(g, 'crate', cx, cy - 0.04, cz, rnd() * 1.4, 1.05, [fbCrate1], m => this.host.breakables?.register('crate', m, wc1x, wy1, wc1z, 0.72));
      placeProp(g, 'crate', cx + 0.12, cy + 0.78, cz - 0.06, rnd() * 1.8, 0.78, [fbCrate2], m => this.host.breakables?.register('crate', m, wc1x, wy1 + 0.82, wc1z, 0.6));
      placeProp(g, 'barrel', cx - 0.85, barY - 0.04, cz + 0.28, rnd() * 6.28, 1.05, [fbBar, fbBand1, fbBand2], m => this.host.breakables?.register('barrel', m, wbx, wyb, wbz, 0.68));
      placeProp(g, i % 2 === 0 ? 'bucket' : 'ceramic_pot', cx + 0.72, potY - 0.03, cz + 0.55, rnd() * 6.28, 1.1, [], i % 2 === 1 ? m => this.host.breakables?.register('pot', m, wpx, wyp, wpz, 0.55) : undefined);
    }
    // Warm hanging Poly Haven wooden lantern beside the command tent doorway
    placeProp(g, 'lantern', cmdW * 0.44, relY(cmdW * 0.44, -cmdDist + cmdD * 0.56), -cmdDist + cmdD * 0.56, 0.3, 1.25);
    // Weapon rack with leaning spears (legs extended 0.55 m into terrain)
    const rx = -3.4, rz = 2.8, ry = relY(rx, rz);
    const rack = new THREE.Group();
    rack.position.set(rx, ry, rz);
    rack.rotation.y = 0.6;
    for (const sx of [-0.7, 0.7]) rack.add(mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.9, 6), timber, sx, 0.4, 0));
    rack.add(mesh(box(1.6, 0.07, 0.07), timber, 0, 1.05, 0));
    for (let k = -2; k <= 2; k++) {
      const sp = mesh(new THREE.CylinderGeometry(0.02, 0.022, 1.95, 5), plank, k * 0.24, 0.95, 0.14);
      sp.rotation.x = -0.22;
      rack.add(sp);
      const tip = mesh(new THREE.ConeGeometry(0.045, 0.24, 4), MAT.iron, k * 0.24, 1.95, -0.08);
      tip.rotation.x = -0.22;
      rack.add(tip);
    }
    g.add(rack);
    // Scattered bones / skull trophy near the outer edge
    for (let i = 0; i < 4; i++) {
      const bx = 4.6 + (rnd() - 0.5) * 1.4, bz = 1.4 + (rnd() - 0.5) * 1.4;
      const b = mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.55, 5), MAT.bone, bx, relY(bx, bz) + 0.03, bz, rnd() * 6);
      b.rotation.z = Math.PI / 2;
      g.add(b);
    }

    g.rotation.y = baseYaw;
    this.place(g, c.x, c.z, (_dt, t) => { fire(t); brazierFire?.(t); });

    // Register camp state & place the locked treasure chest INSIDE the open-front command tent!
    const alreadyCleared = this.story.clearedCamps.includes(c.id) || this.story.chests.includes(`${c.id}_chest`);
    const entry: CampState = { site: c, guards, cleared: alreadyCleared, lockFx: null };
    this.camps.push(entry);
    const [chestX, chestZ] = toWorld(0, -cmdDist - 0.45);
    this.chest({ id: `${c.id}_chest`, x: chestX, z: chestZ, region: c.region }, entry, baseYaw);
  }

  // ---------------------------------------------------------------- shrines
  private shrine(s: Shrine) {
    const g = new THREE.Group(), y = this.y(s.x, s.z), solved = () => this.story.shrines.includes(s.id);
    // Sample 16 perimeter points so the circular sanctuary plinth extends below minEdgeY - 1.5 m (zero floating on hills!)
    let minEdgeY = y;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const h = this.y(s.x + Math.cos(a) * 9.5, s.z + Math.sin(a) * 9.5);
      if (h < minEdgeY) minEdgeY = h;
    }
    const plinthH = Math.max(0.6, (y - minEdgeY) + 1.5);
    g.add(mesh(new THREE.CylinderGeometry(9, 9.5, plinthH, 32), MAT.stoneDark, 0, 0.25 - plinthH * 0.5, 0));
    g.add(mesh(box(1.2, 1.1, 1.2), MAT.stone, 0, 0.75, 0)); // altar
    this.host.colliders.box(s.x, s.z, 0, 0.6, 0.6, y + 1.3);
    const orb = mesh(new THREE.SphereGeometry(0.28, 16, 12), new THREE.MeshStandardMaterial({ color: '#dff4ff', emissive: '#9fd8ff', emissiveIntensity: 2 }), 0, 1.65, 0);
    orb.visible = solved() && !this.story.orbs.includes(s.id); g.add(orb);
    // Shrine torii grounded to terrain height at z = 9.6 with deep stone footings
    const toriiY = Math.max(this.y(s.x - 1.8, s.z + 9.6), this.y(s.x + 1.8, s.z + 9.6)) - y;
    const toriiMinY = Math.min(this.y(s.x - 1.8, s.z + 9.6), this.y(s.x + 1.8, s.z + 9.6)) - y;
    const toriiDrop = Math.max(0.5, toriiY - toriiMinY + 1.0);
    for (const sx of [-1.8, 1.8]) {
      const postH = 3.4 + toriiDrop;
      g.add(mesh(new THREE.CylinderGeometry(0.16, 0.18, postH), MAT.lacquer, sx, toriiY + 3.4 - postH * 0.5, 9.6));
      g.add(mesh(new THREE.CylinderGeometry(0.24, 0.28, toriiDrop + 0.3, 10), MAT.stoneDark, sx, toriiY + 0.15 - (toriiDrop + 0.3) * 0.5, 9.6));
      this.host.colliders.circle(s.x + sx, s.z + 9.6, 0.25, y + toriiY + 3.8, { noClimb: true });
    }
    g.add(mesh(box(4.8, 0.22, 0.3), MAT.lacquer, 0, toriiY + 3.4, 9.6), mesh(box(4.2, 0.18, 0.24), MAT.lacquer, 0, toriiY + 2.9, 9.6)); // torii
    const plqY = this.y(s.x + 3.2, s.z + 8.2) - y;
    g.add(mesh(box(1.1, 2.0, 0.24), MAT.stone, 3.2, plqY + 0.5, 8.2)); // plaque (grounded footing)
    // Curated museum-scanned Japanese sanctuary guardians (Nio, Zuishin, Zenki & Koki) & lanterns grounded to local terrain
    const guardians = ['guardian_nio', 'guardian_zuishin', 'guardian_zenki'];
    const gId = guardians[this.shrines.length % guardians.length];
    const guardY = this.y(s.x - 3.4, s.z + 9.4) - y;
    const lanRY = this.y(s.x + 3.4, s.z + 10.6) - y, lanLY = this.y(s.x - 3.4, s.z + 10.6) - y;
    g.add(mesh(new THREE.CylinderGeometry(0.65, 0.78, 1.1, 10), MAT.stoneDark, -3.4, guardY - 0.52, 9.4));
    g.add(mesh(new THREE.CylinderGeometry(0.45, 0.55, 0.9, 8), MAT.stoneDark, 3.4, lanRY - 0.42, 10.6));
    g.add(mesh(new THREE.CylinderGeometry(0.45, 0.55, 0.9, 8), MAT.stoneDark, -3.4, lanLY - 0.42, 10.6));
    placeProp(g, gId, -3.4, guardY, 9.4, 0.18, 1.0);
    placeProp(g, 'lantern', 3.4, lanRY, 10.6, -0.3, 1.35);
    placeProp(g, 'lantern', -3.4, lanLY, 10.6, 0.3, 1.35);
    const stones = STONES.map((st, i) => {
      const a = (i / 4) * Math.PI * 2, base = mesh(new THREE.CylinderGeometry(0.95, 1, 0.3, 20), MAT.stone, Math.sin(a) * 5.5, 0.35, -Math.cos(a) * 5.5);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.07, 6, 28), new THREE.MeshStandardMaterial({ color: st.color, emissive: st.color, emissiveIntensity: 0.15 }));
      ring.rotation.x = Math.PI / 2; ring.position.y = 0.17; base.add(ring); g.add(base);
      return ring;
    });
    const entry: ShrineState = { site: s, stones, lit: solved() ? 4 : 0, orb, y };
    if (solved()) for (const r of stones) (r.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.6;
    this.shrines.push(entry);
    this.place(g, s.x, s.z, (_dt, t) => { orb.position.y = 1.65 + Math.sin(t * 2) * 0.08; });
    this.uses.push({ x: s.x + 3.2, y: y + plqY, z: s.z + 8.2, r: REACH, label: () => 'Read the plaque', act: () => this.host.banner('Shrine of the Four Stones', solved() ? 'The stones are awake.' : riddle(s.order)) });
    this.uses.push({ x: s.x, y, z: s.z, r: 2.2, label: () => this.altarLabel(entry), act: () => this.altar(entry) });
  }
  private altarLabel(e: ShrineState) {
    const S = this.story, orbs = this.host.inv.count('spirit_orb');
    if (S.shrines.includes(e.site.id) && !S.orbs.includes(e.site.id)) return 'Take the Shrine Light';
    if (orbs >= 4) return 'Offer four Shrine Lights';
    return null;
  }
  private altar(e: ShrineState) {
    const S = this.story;
    if (S.shrines.includes(e.site.id) && !S.orbs.includes(e.site.id)) {
      if (!this.host.inv.add('spirit_orb')) { this.host.toast('Your bag is full', '#e0a060'); return; }
      S.orbs.push(e.site.id); e.orb.visible = false; this.host.inv.save();
      this.host.loot('Shrine Light', '#9fd8ff'); this.host.sfx?.tone(0.8, 660, 1320, 0.15);
      if (this.host.inv.count('spirit_orb') >= 4) this.host.toast('Four Shrine Lights: offer them at any shrine altar', '#9fd8ff');
    } else if (this.host.inv.count('spirit_orb') >= 4) this.showOffer();
  }
  private showOffer() {
    this.offer.classList.add('show'); const P = this.host.player; P.uiOpen = true; P.keys.clear(); document.exitPointerLock?.();
    this.offer.innerHTML = `<h3>Offer four Shrine Lights</h3><p>The shrine hums. What do you ask for?</p>
      <button name="hp">+20 Health</button> <button name="stam">+20 Stamina</button> <button name="close">Not now</button>`;
  }
  private upgrade(what: string) {
    this.offer.classList.remove('show'); const P = this.host.player; P.uiOpen = false;
    (document.getElementById('view') as any)?.requestPointerLock?.()?.catch?.(() => {});
    if (what !== 'hp' && what !== 'stam') return;
    if (!this.host.inv.take('spirit_orb', 4)) return;
    const S = this.story; if (what === 'hp') S.upHp = (S.upHp ?? 0) + 1; else S.upStam = (S.upStam ?? 0) + 1;
    this.host.inv.save(); this.host.stats();
    if (what === 'hp') P.hp = P.maxHp; else P.stamina = P.maxStamina;
    this.host.banner(what === 'hp' ? 'Health grows' : 'Stamina grows', what === 'hp' ? `Max health ${P.maxHp}` : `Max stamina ${P.maxStamina}`);
    this.host.sfx?.tone(1.2, 440, 880, 0.18);
  }
  /** Stepping stones: stand on the next stone of the order to light it; a wrong one puts them all out. */
  private stepStones() {
    const P = this.host.player, p = P.pos;
    for (const e of this.shrines) {
      if (e.lit >= 4 || Math.hypot(p.x - e.site.x, p.z - e.site.z) > 8 || !P.onGround) continue;
      const i = e.stones.findIndex((_r, k) => { const a = (k / 4) * Math.PI * 2; return Math.hypot(p.x - (e.site.x + Math.sin(a) * 5.5), p.z - (e.site.z - Math.cos(a) * 5.5)) < 0.95; });
      if (i < 0) continue;
      if (i === e.site.order[e.lit]) {
        (e.stones[i].material as THREE.MeshStandardMaterial).emissiveIntensity = 1.6; e.lit++;
        this.host.sfx?.tone(0.35, 392 * Math.pow(1.26, e.lit), 392 * Math.pow(1.26, e.lit), 0.14);
        if (e.lit === 4) {
          this.story.shrines.push(e.site.id); this.host.inv.save(); e.orb.visible = true;
          this.host.banner('The shrine wakes', 'A Shrine Light rests on the altar.'); this.host.sfx?.tone(1.2, 523, 1046, 0.18);
        }
      } else if (!(e.lit > 0 && e.site.order[e.lit - 1] === i)) { // (still standing on the last lit stone is fine)
        if (e.lit > 0) { this.host.toast('The stones go dark.', '#a0a8c0'); this.host.sfx?.tone(0.4, 220, 110, 0.14, 'sawtooth'); }
        e.lit = 0; for (const r of e.stones) (r.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.15;
      }
    }
  }

  // ---------------------------------------------------------------- Kodama
  private spirit(site: Site) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.1, 0.16, 0.34, 10), MAT.kodama, 0, 0.17, 0));
    const head = mesh(new THREE.SphereGeometry(0.17, 14, 10), MAT.kodama, 0, 0.46, 0); head.scale.set(1, 1.15, 1); g.add(head);
    for (const [ex, ey] of [[-0.06, 0.02], [0.06, 0.02], [0, -0.07]]) head.add(mesh(new THREE.SphereGeometry(0.03, 6, 4), MAT.eye, ex, ey, 0.15));
    this.kodama.push({ site, g });
    const y0 = this.y(site.x, site.z);
    this.place(g, site.x, site.z, (_dt, t) => { head.rotation.z = Math.sin(t * 7 + site.x) * 0.25; g.position.y = y0 + Math.abs(Math.sin(t * 2 + site.z)) * 0.06; });
  }
  private findKodama() {
    const p = this.host.player.pos, S = this.story;
    for (let i = this.kodama.length - 1; i >= 0; i--) {
      const k = this.kodama[i]; if (Math.hypot(p.x - k.site.x, p.z - k.site.z) > 2.2) continue;
      S.kodama.push(k.site.id); k.g.removeFromParent(); k.g.userData.home = null; this.kodama.splice(i, 1);
      this.spots = this.spots.filter(s => s.g !== k.g);
      const n = S.kodama.length;
      this.host.sfx?.tone(0.25, 880, 1760, 0.12); setTimeout(() => this.host.sfx?.tone(0.25, 1320, 1980, 0.1), 140);
      if (n % 5 === 0) { this.host.inv.expand(5); this.host.banner('The Kodama are pleased', `Your bag grows by five slots (${n} Kodama found)`); }
      else this.host.toast(`Ya-ha-ha! You found a Kodama (${n} found; ${5 - (n % 5)} more for a bigger bag)`, '#dff0d0');
      this.host.inv.save();
    }
  }

  /** Detect when all guards of an enemy camp are defeated; unlock ONLY that camp's tent chest and celebrate. */
  private checkCamps() {
    const p = this.host.player.pos;
    for (const c of this.camps) {
      if (c.cleared) continue;
      if (c.guards.length === 0) {
        c.cleared = true;
        if (c.lockFx) c.lockFx.visible = false;
        continue;
      }
      if (aliveGuards(c.guards) > 0) continue;
      // All guards of THIS camp are defeated!
      c.cleared = true;
      if (c.lockFx) c.lockFx.visible = false;
      if (!this.story.clearedCamps.includes(c.site.id)) {
        this.story.clearedCamps.push(c.site.id);
        this.host.inv.save();
      }
      // Show clear feedback if the player is anywhere near this camp
      if (Math.hypot(p.x - c.site.x, p.z - c.site.z) < 120) {
        this.host.banner('Camp Cleared', 'The command tent chest is unlocked!');
        this.host.sfx?.tone(0.35, 523.25, 659.25, 0.14, 'triangle');
        setTimeout(() => this.host.sfx?.tone(0.55, 659.25, 1046.5, 0.16, 'triangle'), 160);
      }
    }
  }

  /** Per frame: show nearby sites, animate them, the use in reach, shrine stones, Kodama, camp clears. */
  update(dt: number, t: number) {
    const P = this.host.player, p = P.pos;
    if ((this.scanT -= dt) <= 0) {
      this.scanT = 0.5;
      for (const s of this.spots) { const on = Math.hypot(p.x - s.x, p.z - s.z) < SHOW; s.g.visible = on; attach(s.g, on); }
      this.nearClears = this.clears.map(c => [c, Math.hypot(p.x - c[0], p.z - c[1])] as const).sort((a, b) => a[1] - b[1]).slice(0, 16).map(([c]) => c);
      this.checkCamps();
    }
    for (const s of this.spots) if (s.g.visible) s.tick?.(dt, t);
    this.stepStones(); this.findKodama();
    let at: Use | null = null, best = Infinity;
    for (const u of this.uses) {
      const d = Math.hypot(p.x - u.x, p.z - u.z); if (d > u.r || d >= best || Math.abs(p.y - u.y) > 2.5) continue;
      if (u.label()) { best = d; at = u; }
    }
    this.at = at;
  }

  /** Counts found / total, for the journal and play-tests. */
  get progress() {
    const s = sites(this.host.land), S = this.story;
    return { chests: `${S.chests.length}/${s.chests.length + s.camps.length}`, shrines: `${S.shrines.length}/${s.shrines.length}`, kodama: `${S.kodama.length}/${s.kodama.length}` };
  }
}
