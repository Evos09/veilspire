/**
 * Felling trees. A swing that lands on a trunk (player/Combat.js checkHits, once a swing) makes the tree shake and
 * throws chips and leaves. Each blow cuts into it by the weapon's bite (BITE: an axe most, a long blade less, a spear or
 * a club little, a dagger and the bow not at all) until the tree's toughness (TOUGH, times its size) is spent; then it
 * creaks, topples away from him, crashes down (recorded sounds), lies a moment and breaks up: its leaves fly, and logs
 * and firewood lie along where it fell (world/GroundItems.ts loot). A stump stays.
 *  - Drawing: the tree leaves Flora's near models and its far impostor (Flora.fell), a copy of it is posed falling
 *    (Flora.fallPose), and the stumps are one instanced set (Flora.setStumps). Its trunk's circle in the colliders
 *    becomes the stump's, low enough to step onto. (Trees block no grass: there is nothing there to give back.)
 *  - It falls away from him and never hurts him (run round under it and the trunk pushes him aside: shove); a small creature in its way is struck (Combat.strike), a big one not.
 *  - It grows back REGROW after (three in-game days), while he is not standing by it. Which trees lie felled, and until
 *    when, is saved per browser in KEY. Local to this player online: the others still see the tree standing.
 *  - The forage's small fruit trees are not felled: a blow knocks a branch of firewood loose, a few a day (the old way).
 *  - Nothing here runs between swings but the one tree falling, and a look at the felled list every few seconds.
 * Author: Claude.
 */
import * as THREE from 'three';
import { classOf } from '../player/Weapons.js';
import { sounds } from '../audio/Sounds.js';

/** A collider circle (world/Places.js makeColliders). */
type Circle = { r: number; top: number };
/** [x, z, radius, top, noClimb, type, matrix, collider] per solid plant (world/Flora.js solids; main.ts adds the collider). */
type Solid = [number, number, number, number, boolean, string?, THREE.Matrix4?, Circle?];
/** What Flora knows of a tree it has felled. */
type Felled = { m: THREE.Matrix4; col: THREE.Color; type: string };

export interface WoodHost {
  land: { heightAt(x: number, z: number): number };
  solids: Solid[];
  /** The small fruit trees of the forage (world/Forage.ts): they give firewood, and are not felled. */
  fruit: { x: number; z: number; y: number; s: number; plant: { trunk?: number } }[];
  player: any; // player/Player.js: pos, facing, gear, shake
  combat: any; // player/Combat.js: sparks, sfx, hitstop, nearby, strike, consumeWeaponDurability
  ground: { burst(at: THREE.Vector3, drops: [string, number][], radius?: number): void };
  /** world/Flora.js: the trees drawn. */
  flora: {
    shake(x: number, z: number, k: number): void;
    fell(x: number, z: number): Felled | null;
    unfell(x: number, z: number): void;
    fallPose(type: string, m: THREE.Matrix4 | null, col?: THREE.Color): void;
    setStumps(ms: THREE.Matrix4[]): void;
  };
  toast(text: string, color?: string): void;
}

type Tree = { key: string; x: number; z: number; r: number; type: string; s: Solid | null };
type Fall = { t: Tree; e: Felled; dx: number; dz: number; ang: number; vel: number; max: number; hits: number; lie: number; pivot: THREE.Vector3; H: number; hit: boolean };

const KEY = 'veil.trees.v1'; // (v2 inside: the felled trees too)
const COOLDOWN = 24 * 60 * 1000; // ms: one in-game day (main.ts DAY_MINUTES): a fruit tree has more firewood
const REGROW = 3 * 24 * 60 * 1000; // ms: three in-game days
const CELL = 16; // m per cell of the trunk lookup
const FRUIT_YIELD = 2, BLOWS_AXE = 2, BLOWS_OTHER = 4; // a fruit tree's firewood a day; blows per branch
const CUT = 0.65, LIE = 1.3, AWAY = 30; // m: the stump's height over the tree's sunk foot (world/Trees.ts stumpGeometry: 0.35 over the ground, stepped onto); s it lies before breaking; m he must be from a stump for it to grow back
/** What grows on each kind of tree, for what flies off it. */
const LEAF: Record<string, string> = { umbrella: '#6a8a3a', autumn: '#e8802a', pine: '#2a5a3a', snowpine: '#f0f4fa', willow: '#6a8a3a', deadtree: '#8a7a68', glowtree: '#b080e8', palm: '#4a8a3a', fruit: '#5a8a3a' };
/** How much cutting each kind takes (an axe's blows at its usual size), its height (m) and what it gives. */
const TOUGH: Record<string, number> = { umbrella: 5, autumn: 4, pine: 4, snowpine: 4, willow: 5, deadtree: 2.5, glowtree: 4, palm: 3.5 };
const HEIGHT: Record<string, number> = { umbrella: 8.5, autumn: 9.5, pine: 11.5, snowpine: 11.5, willow: 7.5, deadtree: 7, glowtree: 8, palm: 9 };
const YIELD: Record<string, [number, number]> = { umbrella: [2, 3], autumn: [2, 3], pine: [3, 2], snowpine: [3, 2], willow: [2, 3], deadtree: [1, 4], glowtree: [2, 3], palm: [2, 2] }; // [logs, firewood]
/** The crown under the trunk when it lies (m): it comes to rest on its branches, not flat. */
const REST: Record<string, number> = { deadtree: 0.6, palm: 0.7 };
/** The share of a tree's height that is hard trunk (the rest, the crown, gives way). */
const TRUNK = 0.75;
/** How deep a blow of each family bites into a trunk (an axe's blow is 1). */
const BITE: Record<string, number> = { axe: 1, sword: 0.4, polearm: 0.45, spear: 0.22, club: 0.35, dagger: 0 };
const _p = new THREE.Vector3(), _m = new THREE.Matrix4(), _r = new THREE.Matrix4(), _t = new THREE.Matrix4(), _ax = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();

export class Woodcutting {
  private host: WoodHost;
  private grid = new Map<string, Tree[]>();
  /** Per fruit tree that has been cut: blows so far, branches given, when it has more (epoch ms; 0: it still has some). */
  private cut = new Map<string, { blows: number; gave: number; back: number }>();
  /** How far each tree has been cut into this session (in an axe's blows). */
  private bitten = new Map<string, number>();
  /** The felled trees: when each grows back (epoch ms), its stump. */
  private felled = new Map<string, { back: number; t: Tree; stump: THREE.Matrix4; was: Circle | null }>();
  private falls: Fall[] = [];
  private saveT = 0; private toldBlade = false; private toldBare = 0; private lookT = 0;
  private stumpList: THREE.Matrix4[] = [];

  constructor(host: WoodHost) {
    this.host = host;
    for (const s of host.solids) { const [x, z, r, , , type] = s; if (type && TOUGH[type]) this.add({ key: key(x, z), x, z, r, type, s }); }
    for (const g of host.fruit) if (g.plant.trunk) this.add({ key: key(g.x, g.z), x: g.x, z: g.z, r: g.plant.trunk * g.s, type: 'fruit', s: null });
    this.load();
    addEventListener('pagehide', () => { if (this.saveT) this.save(); });
  }
  /**
   * The Outer Lands' trees, as their cells are made and dropped (world/Flora.js makeOuter / dropOuter; main.ts). A tree
   * felled before its cell was dropped is felled again when it comes back, its trunk's collider down to the stump.
   */
  track(solids: Solid[], on: boolean) {
    for (const s of solids) {
      const [x, z, r, , , type] = s; if (!type || !TOUGH[type]) continue;
      const k = key(x, z), ck = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
      if (on) {
        this.add({ key: k, x, z, r, type, s });
        if (this.felled.has(k) && this.host.flora.fell(x, z)) { const c = (s as unknown[])[7] as { top: number } | undefined; if (c) c.top = this.host.land.heightAt(x, z) + 0.35; }
      } else {
        const l = this.grid.get(ck); if (!l) continue;
        const q = l.findIndex(t => t.key === k); if (q >= 0) l.splice(q, 1); if (!l.length) this.grid.delete(ck);
      }
    }
  }
  private add(t: Tree) { const k = `${Math.floor(t.x / CELL)},${Math.floor(t.z / CELL)}`; (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(t); }
  private find(k: string, x: number, z: number) { for (const t of this.grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) if (t.key === k) return t; return null; }

  /** The trunk this swing reaches, or null: in front of him within the weapon's reach (a felled tree's stump is none). */
  treeAt(reach: number): Tree | null {
    const P = this.host.player, x = P.pos.x, z = P.pos.z, ci = Math.floor(x / CELL), cj = Math.floor(z / CELL), f = P.facing as number;
    let best: Tree | null = null, bd = Infinity;
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const t of this.grid.get(`${i},${j}`) ?? []) {
      const dx = t.x - x, dz = t.z - z, d = Math.hypot(dx, dz);
      if (d - t.r > reach || d >= bd || this.felled.has(t.key)) continue;
      let da = Math.atan2(dx, dz) - f; da = Math.atan2(Math.sin(da), Math.cos(da));
      if (Math.abs(da) < 1.1 || d - t.r < 0.5) { best = t; bd = d; }
    }
    return best;
  }

  /**
   * A swing's blade reaches its strike (Combat.checkHits). Was a trunk hit?
   * @param reach the weapon's reach (m)
   */
  swing(reach: number): boolean {
    const H = this.host, P = H.player, C = H.combat, cls = classOf(P.gear.weapon);
    if (cls.bow) return false;
    const t = this.treeAt(reach); if (!t) return false;
    if (Math.abs(H.land.heightAt(t.x, t.z) - P.pos.y) > 3) return false;
    const chop = !!cls.chop, bite = BITE[cls.family as string] ?? 0.3;
    // what you see and hear: the tree shakes, chips off the trunk at his height, leaves from above
    const ax = (P.pos.x - t.x) / (Math.hypot(P.pos.x - t.x, P.pos.z - t.z) || 1), az = (P.pos.z - t.z) / (Math.hypot(P.pos.x - t.x, P.pos.z - t.z) || 1);
    _p.set(t.x + ax * t.r, P.pos.y + 1.1, t.z + az * t.r);
    C.sparks.burst(_p, '#d0a870', chop ? 12 : 6, chop ? 5 : 3.5);
    if (t.type !== 'fruit') { H.flora.shake(t.x, t.z, chop ? 1 : 0.6); C.sparks.burst(_p.setY(P.pos.y + 2.6), LEAF[t.type], chop ? 12 : 6, 2.5); }
    C.sfx.chop(chop); // (a recorded knock on wood: player/Combat.js Sfx.chop)
    // (in a fight a trunk is only in the way: the blow does not catch on it or cut it, no word about wood, and nothing wears)
    const fight = (C.nearby as { aggro: boolean; dead: boolean }[]).some(m => m.aggro && !m.dead);
    if (fight) return true;
    C.hitstop = Math.max(C.hitstop ?? 0, cls.hitstop ?? 0.05); P.shake = Math.max(P.shake, chop ? 0.28 : 0.14);
    if (t.type === 'fruit') return this.branch(t, chop, cls.family === 'dagger'), true;
    if (!bite) { this.bare('Too small a blade to fell a tree'); return true; }
    const n = (this.bitten.get(t.key) ?? 0) + bite, need = TOUGH[t.type] * this.size(t);
    if (n % (chop ? 3 : 2) < bite) C.consumeWeaponDurability(false, null); // (wood blunts an edge: an axe every third blow; a sword, taking three times the blows, more in all)
    if (!chop && !this.toldBlade) { this.toldBlade = true; H.toast('A blade bites slowly into wood: an axe fells a tree in a few blows', '#e0d0a8'); }
    if (n < need - 1e-6) { this.bitten.set(t.key, n); if (need - n <= bite * 1.01) sounds().play('hit_wood', { gain: 0.5, rate: 0.42, at: _p.set(t.x, P.pos.y + 3, t.z), ref: 6, delay: 0.15 }); return true; } // (the last blow before it goes: a creak)
    this.bitten.delete(t.key);
    this.fell(t, t.x - P.pos.x, t.z - P.pos.z);
    return true;
  }
  /** A tree's size: its scale in the world (1 = as modelled). */
  private size(t: Tree) { const e = t.s?.[6]?.elements; return e ? Math.hypot(e[0], e[1], e[2]) : 1; }
  private bare(text: string) { const now = Date.now(); if (now - this.toldBare > 4000) { this.toldBare = now; this.host.toast(text, '#e0d0a8'); } }
  /** A fruit tree: a branch of firewood knocked loose every few blows, a few a day. */
  private branch(t: Tree, chop: boolean, dagger: boolean) {
    const H = this.host, P = H.player, now = Date.now(), have = dagger ? 0 : chop ? FRUIT_YIELD : 1;
    let st = this.cut.get(t.key);
    if (st?.back && now >= st.back) { this.cut.delete(t.key); st = undefined; }
    st ??= { blows: 0, gave: 0, back: 0 };
    st.blows++;
    if (st.gave >= have || st.back) this.bare(have ? 'This tree has given all it can for now' : 'Too small a blade to cut wood');
    else if (st.blows % (chop ? BLOWS_AXE : BLOWS_OTHER) === 0) {
      st.gave++;
      const ax = (P.pos.x - t.x) / (Math.hypot(P.pos.x - t.x, P.pos.z - t.z) || 1), az = (P.pos.z - t.z) / (Math.hypot(P.pos.x - t.x, P.pos.z - t.z) || 1);
      H.ground.burst(new THREE.Vector3(t.x + ax * (t.r + 0.5), P.pos.y + 0.4, t.z + az * (t.r + 0.5)), [['firewood', 1]], 0.4);
      if (st.gave >= have) st.back = now + COOLDOWN;
      this.saveSoon();
    }
    this.cut.set(t.key, st);
  }

  /** Fell tree t toward (dx, dz) (away from him). */
  private fell(t: Tree, dx: number, dz: number) {
    const H = this.host, e = H.flora.fell(t.x, t.z); if (!e) return;
    for (const f of this.falls) if (f.e.type === e.type) this.breakUp(f); // (one of each kind falls at a time: Flora has one falling copy of each)
    this.falls = this.falls.filter(f => f.e.type !== e.type);
    const l = Math.hypot(dx, dz); if (l < 1e-3) { dx = Math.sin(H.player.facing); dz = Math.cos(H.player.facing); } else { dx /= l; dz /= l; }
    const me = e.m.elements, sy = Math.hypot(me[4], me[5], me[6]), Hh = HEIGHT[t.type] * sy, pivot = new THREE.Vector3(t.x, me[13] + CUT * sy, t.z);
    // where it comes to rest: the crown on the ground ahead, a slope ahead stopping it sooner, one falling away down it later
    const Lh = Hh * 0.7, hT = H.land.heightAt(t.x + dx * Lh, t.z + dz * Lh), c = (hT + (REST[t.type] ?? 1.6) - pivot.y) / Lh;
    const max = THREE.MathUtils.clamp(Math.acos(THREE.MathUtils.clamp(c, -0.35, 0.95)), 1.0, 1.9);
    this.falls.push({ t, e, dx, dz, ang: 0.02, vel: 0.12, max, hits: 0, lie: 0, pivot, H: Hh, hit: false });
    this.stump(t, e);
    sounds().play('hit_wood', { gain: 0.7, rate: 0.36, at: pivot, ref: 8 }); sounds().play('hit_wood', { gain: 0.45, rate: 0.3, at: pivot, ref: 8, delay: 0.35 }); // (the creak as it goes)
    this.saveSoon();
  }
  /** Leave a stump where t stood, and make its collider the stump's (low: stepped onto). */
  private stump(t: Tree, e: Felled, back = Date.now() + REGROW) {
    const me = e.m.elements, yaw = Math.atan2(-me[2], me[0]), rr = t.r * 1.12;
    const m = new THREE.Matrix4().compose(_s.set(t.x, me[13], t.z), _q.setFromAxisAngle(_ax.set(0, 1, 0), yaw), new THREE.Vector3(rr, 1, rr));
    const c = t.s?.[7] ?? null, was = c ? { r: c.r, top: c.top } : null;
    if (c) { c.r = rr; c.top = me[13] + CUT; }
    this.felled.set(t.key, { back, t, stump: m, was });
    this.stumps();
  }
  private stumps() {
    const P = this.host.player.pos, L = this.stumpList; L.length = 0;
    const all = [...this.felled.values()].sort((a, b) => Math.hypot(a.t.x - P.x, a.t.z - P.z) - Math.hypot(b.t.x - P.x, b.t.z - P.z));
    for (const f of all) L.push(f.stump);
    this.host.flora.setStumps(L);
  }

  /** Every frame: the falling tree, and now and then the felled ones that have grown back. */
  update(dt: number) {
    if (this.falls.length) for (const f of this.falls) this.step(f, Math.min(dt, 0.05));
    if (this.falls.some(f => f.lie > LIE)) { for (const f of this.falls) if (f.lie > LIE) this.breakUp(f); this.falls = this.falls.filter(f => f.lie <= LIE); }
    if ((this.lookT -= dt) > 0 || !this.felled.size) return;
    this.lookT = 3;
    const now = Date.now(), P = this.host.player.pos; let grew = false;
    for (const [k, f] of this.felled) {
      if (f.back > now || Math.hypot(f.t.x - P.x, f.t.z - P.z) < AWAY || this.falls.some(x => x.t === f.t)) continue;
      this.felled.delete(k); this.host.flora.unfell(f.t.x, f.t.z); grew = true;
      const c = f.t.s?.[7]; if (c && f.was) { c.r = f.was.r; c.top = f.was.top; }
    }
    if (grew) { this.save(); }
    this.stumps(); // (and the nearest first, as he moves)
  }
  /** One frame of a fall: it tips over slowly, then faster, crashes down, bounces a little and lies still. */
  private step(f: Fall, dt: number) {
    const H = this.host;
    if (f.hits < 3) {
      f.vel += (2.4 * Math.sin(f.ang) + 0.3) * dt; f.ang += f.vel * dt;
      if (f.ang >= f.max) {
        f.ang = f.max; f.vel = -Math.abs(f.vel) * (f.hits ? 0.12 : 0.22); f.hits++;
        if (f.hits === 1) this.crash(f);
        if (Math.abs(f.vel) < 0.08) f.hits = 3;
      }
    } else f.lie += dt;
    // pose: turned about the cut, toward its way
    _ax.set(f.dz, 0, -f.dx);
    _m.makeTranslation(f.pivot.x, f.pivot.y, f.pivot.z).multiply(_r.makeRotationAxis(_ax, f.ang)).multiply(_t.makeTranslation(-f.pivot.x, -f.pivot.y, -f.pivot.z)).multiply(f.e.m);
    H.flora.fallPose(f.e.type, _m, f.e.col);
    this.shove(f);
  }
  /**
   * The trunk, coming down or lying, pushes him out to the side instead of passing through him (it falls away from him,
   * but he can run round under it); the leafy top past TRUNK of its height is soft and lets him through.
   */
  private shove(f: Fall) {
    const P = this.host.player; if (P.mount || P.climb) return;
    const p = P.pos, s = Math.sin(f.ang), c = Math.cos(f.ang), len = f.H * TRUNK; if (s < 0.05) return; // (still standing: its own collider)
    const vx = p.x - f.pivot.x, vz = p.z - f.pivot.z, k = (vx * f.dx + vz * f.dz) / (s * len);
    if (k < 0.08 || k > 1) return;
    const y = f.pivot.y + c * len * k; // the trunk's height over that spot
    if (y < p.y - 0.3 || y > p.y + 1.9) return; // (under it with room to spare, or stepped up onto it)
    const side = vx * f.dz - vz * f.dx, R = f.t.r * (1 - 0.5 * k) + 0.4;
    if (Math.abs(side) >= R) return;
    const out = (side < 0 ? -R : R) - side; p.x += f.dz * out; p.z -= f.dx * out;
  }
  /** It hits the ground: the crash, dust and leaves along it, the ground shaking under him if he is near, a small creature struck. */
  private crash(f: Fall) {
    const H = this.host, C = H.combat, P = H.player, s = Math.sin(f.max), c = Math.cos(f.max);
    const at = (k: number) => _p.set(f.pivot.x + f.dx * s * f.H * k, f.pivot.y + c * f.H * k, f.pivot.z + f.dz * s * f.H * k);
    sounds().play('slam', { gain: 1, rate: 0.55, at: at(0.6), ref: 12, duck: 0.25 });
    sounds().play('bodyfall', { gain: 1, rate: 0.5, at: at(0.4), ref: 12, delay: 0.04 });
    sounds().play('hit_wood', { gain: 0.8, rate: 0.48, at: at(0.3), ref: 10, delay: 0.1 });
    C.sparks.burst(at(0.75), LEAF[f.t.type], 30, 6); C.sparks.burst(at(0.5), '#a89880', 16, 4); // (leaves, and dust)
    const d = Math.hypot(P.pos.x - f.pivot.x, P.pos.z - f.pivot.z); if (d < 25) P.shake = Math.max(P.shake, 0.5 * (1 - d / 25));
    // a small creature in its way is struck (what it would take from a heavy blow); a big one shrugs it off
    for (const m of C.nearby as any[]) {
      if (m.dead || m.boss || !(m.radius < 1.1)) continue;
      const vx = m.pos.x - f.pivot.x, vz = m.pos.z - f.pivot.z, along = vx * f.dx + vz * f.dz, side = Math.abs(vx * f.dz - vz * f.dx);
      if (along < 0.5 || along > f.H * s || side > 1.4 + m.radius) continue;
      C.strike(m, Math.max(1, Math.round(m.maxHp * 0.35)), false);
    }
  }
  /** It has lain a moment: it breaks up into logs and firewood, its leaves flying. */
  private breakUp(f: Fall) {
    const H = this.host, C = H.combat, s = Math.sin(f.max), c = Math.cos(f.max), [logs, wood] = YIELD[f.t.type] ?? [2, 2];
    const at = (k: number) => new THREE.Vector3(f.pivot.x + f.dx * s * f.H * k, 0, f.pivot.z + f.dz * s * f.H * k);
    H.flora.fallPose(f.e.type, null);
    for (const k of [0.45, 0.65, 0.85]) { const p = at(k); p.y = f.pivot.y + c * f.H * k + 0.6; C.sparks.burst(p, LEAF[f.t.type], 22, 4.5); }
    const trunk = at(0.25); trunk.y = H.land.heightAt(trunk.x, trunk.z) + 0.5; C.sparks.burst(trunk, '#d0a870', 18, 4);
    sounds().play('hit_wood', { gain: 0.7, rate: 0.7, at: trunk, ref: 8 }); sounds().play('hit_wood', { gain: 0.6, rate: 0.62, at: trunk, ref: 8, delay: 0.12 }); sounds().play('bodyfall_soft', { gain: 0.8, rate: 0.8, at: trunk, ref: 8, delay: 0.2 });
    H.ground.burst(trunk, [['log', logs]], 1.2);
    const crown = at(0.6); crown.y = H.land.heightAt(crown.x, crown.z) + 0.5;
    H.ground.burst(crown, [['firewood', wood]], 1.4);
  }

  /** Forget every cut and felling: every tree stands again (play-tests). */
  regrowAll() {
    for (const f of this.falls) this.host.flora.fallPose(f.e.type, null);
    this.falls = [];
    for (const f of this.felled.values()) { this.host.flora.unfell(f.t.x, f.t.z); const c = f.t.s?.[7]; if (c && f.was) { c.r = f.was.r; c.top = f.was.top; } }
    this.felled.clear(); this.cut.clear(); this.bitten.clear(); this.stumps(); this.save();
  }
  /** How many trees lie felled (play-tests: window.__veil.wood). */
  get felledCount() { return this.felled.size; }
  private saveSoon() { if (!this.saveT) this.saveT = window.setTimeout(() => this.save(), 800); }
  private save() {
    clearTimeout(this.saveT); this.saveT = 0;
    const now = Date.now(), cut: Record<string, [number, number]> = {}, fell: Record<string, number> = {};
    for (const [k, s] of this.cut) if (s.back > now || !s.back) cut[k] = [s.gave, s.back]; // (the blows between drops are not worth keeping)
    for (const [k, f] of this.felled) fell[k] = f.back;
    try { localStorage.setItem(KEY, JSON.stringify({ v: 2, cut, fell })); } catch { /* storage blocked: the trees forget on reload */ }
  }
  private load() {
    let d: any; try { d = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return; }
    if (!d || typeof d !== 'object') return;
    const now = Date.now();
    for (const [k, v] of Object.entries(d.cut ?? {}) as [string, [number, number]][]) { // (a fruit tree's branches; v1 kept the big trees' here too: those are gone)
      if (!Array.isArray(v) || !Number.isFinite(v[0]) || (v[1] && !(v[1] > now))) continue;
      const [x, z] = k.split(',').map(n => +n / 2), t = this.find(k, x, z); if (t?.type !== 'fruit') continue;
      this.cut.set(k, { blows: 0, gave: v[0], back: Math.min(v[1], now + COOLDOWN) });
    }
    for (const [k, back] of Object.entries(d.fell ?? {}) as [string, number][]) {
      if (!(back > now)) continue;
      const [x, z] = k.split(',').map(n => +n / 2), t = this.find(k, x, z); if (!t || t.type === 'fruit') continue;
      const e = this.host.flora.fell(t.x, t.z); if (e) this.stump(t, e, Math.min(back, now + REGROW));
    }
  }
}
/** A tree's key: its place to half a metre (world/Flora.js treeKey). */
const key = (x: number, z: number) => `${Math.round(x * 2)},${Math.round(z * 2)}`;
