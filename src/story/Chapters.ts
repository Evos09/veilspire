/**
 * Runs the chapters of "The Last Oath" (data/chapters.ts; docs/STORY.md is the spec).
 * Author: Claude.
 *
 * While the main story is at step 3 (story/Story.js: between the Ember Trial and Hayame's confession) the nine Warden
 * chapters run in order: the first one not closed is the current chapter, and the objective tracker, the journal (J) and
 * the map markers follow its steps. Each chapter has a person in a town (an NPC with a gold diamond over their head when
 * they have something to say), steps (talk, use spots, clear a Choir camp, a duel with Ren, a scene, the Warden, go back),
 * and on closing a reward and, after a while, one of Hayame's letters.
 * Freeing a chapter's Warden early skips the steps before it (flag "skip:<id>"); that chapter then runs its later steps
 * even before its turn, so its person can hear the news. With no chapter written for the next Warden, Story falls back
 * to "Defeat <Warden>". Step 4 (the confession) comes once nine Wardens are free and every chapter 1-9 is closed.
 * Chapters 10-12 follow the main story instead (Chapter.when / until, Step.until): the confession and Oathbreaker (4-5),
 * the Spire gate at dusk and the Gardener (5), the epilogue (6-7). Story.js moves the main story on (Hayame's tree, the
 * Gardener's soul); these chapters move with it.
 *
 * Dusk: a step kept to certain hours (the Tidewatch shore, the Spire gate) says how long until they come (objective, a
 * toast on arrival), and offline you can wait there for them (F: host.waitUntil moves the clock on; online the clock is
 * the server's, shared by everyone). A duel once begun keeps its place open (flag "duel:<id>") until it is won.
 * Saved in inv.story (player/Inventory.js): chap { <id>: { s: step index, done } }, spots { <spot id>: true }, camps
 * { <camp id>: true }, placed { <prop id>: [x, z, facing] } (where Ren's mask fell), letters [ids], letterDue [{ id, at }],
 * chapKnown [ids]. A chapter not in chapKnown is new to this
 * save: if its Warden is already free (or the save is past step 3) it counts as finished, reward and all (migration);
 * chapters 10-12 count as finished once the save is past their `until` step.
 * Dialogue: the chapter people talk through their trees (src/data/dialogues); entry rules test {"at": step id | "early" |
 * "done"}, and the trees fire the effects handled in effect().
 */
import * as THREE from 'three';
import { CHAPTERS, CHAPTER_BY_ID, type Chapter, type Step, type Where, type Spot, type Duel, type Person, type Prop } from '../data/chapters.js';
import { TOWNS, BOSS_SITES, PADS, ROUTES } from '../data/world.js';
import { MOBS } from '../data/mobs.js';
import { ITEMS } from '../data/items.js';
import { WARDEN_ORDER } from '../data/story.js';
import { sites } from '../data/discovery.js';
import { makeWanderer, animateWanderer } from '../player/Player.js';
import { Duelist, maskedFigure } from '../world/Duelist.js';
import { StorySpots, broom, type SpotView, type CampView, type ThornRing } from '../world/StorySpots.js';

/** What the chapters need from the rest of the game (main.ts build()). */
export interface ChapterHost {
  story: any; // story/Story.js: st, npcs, addNpc, runTree, say, set, dialog, objective(), hud
  scene: THREE.Scene;
  land: any; // world/Land.js: heightAt, slopeAt, paths, trail.summit
  player: any; // player/Player.js: pos, dead, uiOpen
  inv: any; // player/Inventory.js
  hud: { toast(t: string, c?: string): void; loot(t: string, c: string): void; banner(h: string, s: string): void; quest(q: any): void };
  mobs: { mobs: any[]; group: THREE.Group; wardens: any[] }; // world/Mobs.js spawnMobs()
  combat: any; // player/Combat.js: target, sfx, nearby
  colliders: any;
  /** Register a use for the Interact key (world/Discovery.ts addUse; world/Interact.ts shows its prompt). */
  addUse(u: { x: number; y: number; z: number; r: number; label: () => string | null; act: () => void }, clear?: number): void;
  /** Trees and rocks (world/Flora.js solids: [x, z, r, top, noClimb]), so story places stand clear of them. */
  solids?(): number[][];
  /** Part the grass round a place (world/Discovery.ts addClear). */
  clear(x: number, z: number, r: number): void;
  hour(): number;
  /** Offline: wait for game hour `h` (the screen goes dark, the clock moves on, then `said`); false online (a shared clock). */
  waitUntil?(h: number, said: string): boolean;
  /** Whether waiting is possible (offline). */
  canWait?(): boolean;
  /** Entrances of the town buildings (world/Places.js doors: the door marker, its height, the building's turn `ry`), for Where.wall. */
  doors?(): { x: number; y: number; z: number; ry: number }[];
  getName(): string;
  levelUp(levels: number): void;
  /** Put items on the ground at a point (world/GroundItems.ts burst) when the bag is full. */
  burst(at: THREE.Vector3, drops: [string, number][]): void;
  /** A floating marker sprite ("◆") for people with something to say. */
  mark(text: string, color: string): THREE.Object3D;
  /** The Interact key as bound now ("V"), for lines that name it. */
  keyName?(): string;
}

interface ChState { s: number; done?: boolean }
type XZ = [number, number];
const anchor = (id: string): XZ => (TOWNS.find(t => t.id === id)?.p ?? BOSS_SITES.find(b => b.warden === id)?.p ?? [0, 0]) as XZ;
const townOf = (id: string) => TOWNS.find(t => t.id === id)!;
const PERSON_TAG = '#ffd88a', MARK = '#ffb840';
const DUELS = new Map(CHAPTERS.flatMap(c => c.duels ?? []).map(d => [d.id, d]));
const SCENES = new Map(CHAPTERS.flatMap(c => c.scenes ?? []).map(sc => [sc.id, sc]));
const CAMPS = new Map(CHAPTERS.flatMap(c => c.camps ?? []).map(k => [k.id, k]));
/** Everyone the chapters talk through, by person id (the first chapter that names them; Hayame and Taku come back). */
const PEOPLE = new Map<string, Person>();
for (const c of CHAPTERS) if (!PEOPLE.has(c.person.id)) PEOPLE.set(c.person.id, c.person);
/** Every place a chapter names, by the id of what stands there (spots, camps, duels, scenes, props; for Where.near). */
const WHERE = new Map<string, Where>();
for (const c of CHAPTERS) for (const x of [...c.spots ?? [], ...c.camps ?? [], ...c.duels ?? [], ...c.props ?? [], ...c.scenes ?? []]) if (x.at) WHERE.set(x.id, x.at);
const FLOATS = new Set(CHAPTERS.flatMap(c => c.spots ?? []).filter(s => s.kind === 'float_lantern').map(s => s.id));
/** Ren's mask where he lets it fall at the Spire gate (a prop; it appears with its flag, placed where he stood). */
const MASK_DOWN = CHAPTERS.flatMap(c => c.props ?? []).find(p => p.kind === 'mask_down') ?? null;
const HOUR_REAL_S = 60; // one game hour in real seconds (main.ts DAY_MINUTES: a day is 24 real minutes)
/** A game hour as a clock reads it, 16:00. */
const clock = (h: number) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
/** Where waiting for a window of hours ends: 17:00 when the window spans it (the low sun the dusk scenes are written for), else its start. */
const waitTo = ([a, b]: [number, number]) => (a < 17 && b > 18 ? 17 : a + 0.02);
/** The game-hour windows anything in the chapters keeps (checked once a second; crossing an edge re-syncs the world). */
const HOURS: [number, number][] = [];
for (const c of CHAPTERS) for (const h of [...(c.duels ?? []).map(d => d.hours), ...(c.scenes ?? []).map(s => s.hours), ...(c.props ?? []).map(p => p.open?.hours), ...(c.spots ?? []).map(s => s.hours)]) {
  if (h && !HOURS.some(o => o[0] === h[0] && o[1] === h[1])) HOURS.push(h);
}
/** Whom step `st` of chapter `c` is with: its own person, or another chapter's (Step.who). */
const talker = (c: Chapter, st: Step | null) => (st?.who && PEOPLE.get(st.who)) || c.person;
/** Whether dialogue tree `tree` speaks in chapter `c` (its person, or someone a step is with). */
const involves = (c: Chapter, tree: string) => c.person.tree === tree || c.steps.some(s => !!s.who && PEOPLE.get(s.who)?.tree === tree);

export class Chapters {
  private h: ChapterHost;
  readonly spots: StorySpots;
  private views = new Map<string, SpotView>();
  private props = new Map<string, SpotView>();
  private campViews = new Map<string, CampView>();
  private thorns: ThornRing | null = null;
  private where = new Map<string, XZ>(); // resolved places by spot / camp / duel / scene / prop id
  private water = new Map<string, XZ>();
  private people = new Map<string, any>(); // person id -> Story npc
  private marks = new Map<string, THREE.Object3D>();
  private want = new Set<string>(); // (people who should wear a diamond: rebuilt by sync)
  private guards = new Map<string, any[]>(); // camp id -> its living Choir
  private ren: any = null; private renFor = ''; // the duelist (duel step) and which duel
  private fallen: any = null; // Ren after the last duel, if it was ended: out of the world once his fade is done
  private figure: THREE.Object3D | null = null; private figureFor = ''; // Ren in a scene where he only talks
  private yardRen: any = null; private broomG: THREE.Object3D | null = null; // Ren spared, sweeping the dojo yard (Story npc)
  private leaving: { o: THREE.Object3D; t: number; mob: any; dir: number } | null = null;
  private duelNear = false; private duelIdle = 0; private tries = new Map<string, number>(); // (a second meeting gets other words)
  private sceneDone = new Set<string>();
  private dirty = true; private seenStep = -1; // (the main story moving on, e.g. after the trial, wakes the first chapter)
  private hourT = 0; private hourKey = -1; private shutTold = false; private countKey = -1; // (dusk: the Spire gate, the Tidewatch shore)
  private lift = new Map<string, number>(); private facing = new Map<string, number>(); // props up on a wall, or turned another way than toward `from`
  private fresh = new Set<string>(); // props that appear this moment: their change plays (the mask falling)
  private waits = new Set<string>(); // duels / scenes with an F "wait here until dusk"


  constructor(host: ChapterHost) {
    this.h = host;
    const S = this.st;
    S.chap ??= {}; S.spots ??= {}; S.camps ??= {}; S.letters ??= []; S.letterDue ??= []; S.placed ??= {};
    for (const [id, p] of Object.entries(S.placed as Record<string, [number, number, number]>)) { this.where.set(id, [p[0], p[1]]); this.facing.set(id, p[2]); }
    if (MASK_DOWN?.flag && S.flags.ren_spared) S.flags[MASK_DOWN.flag] = true; // (spared before the mask fell to the ground: it lies by the gate)
    for (const id of Object.keys(S.camps)) S.flags[`camp:${id}`] = true; // (camps broken before the flag existed: Mao's tree asks)
    this.spots = new StorySpots(host.scene, host.land, host.colliders);
    this.migrate();
    for (const c of CHAPTERS) { // a Warden free but its chapter not moved on (reloaded before the soul had spoken): catch up quietly
      const s = this.state(c), w = c.steps.findIndex(x => x.kind === 'warden');
      if (c.until != null || !c.warden || !S.freed.includes(c.warden) || s.done || w < 0 || s.s > w) continue; // (10-12 follow the main story)
      if (s.s < w) S.flags[`skip:${c.id}`] = true;
      s.s = w + 1; if (s.s >= c.steps.length) s.done = true;
    }
    for (const c of CHAPTERS) { // a duel decided (the answer after he yields is saved at once) but its step not done: reloaded mid-scene
      const st = this.active(c) ? this.stepOf(c) : null, d = st?.kind === 'duel' ? DUELS.get(st.duel!) : null;
      if (d?.settled?.some(f => S.flags[f])) this.advance(c);
    }
    for (const c of CHAPTERS) this.person(c.person);
    const th = CHAPTERS.find(c => c.thorns);
    if (th?.warden && !S.freed.includes(th.warden)) { // thorns round the Thornwyrm's circle while it is bound
      const [ax, az] = anchor(th.warden), gap = (id: string) => { const p = anchor(id); return Math.atan2(p[1] - az, p[0] - ax); };
      const roads = ROUTES.filter(r => r[0] === th.warden || r[1] === th.warden).map(r => gap(r[0] === th.warden ? r[1] : r[0])); // (the trails in)
      this.thorns = this.spots.thornRing(ax, az, [...roads, Math.atan2(-az, -ax), ...(th.spots ?? []).map(sp => { const p = this.place(sp.id, sp.at); return Math.atan2(p[1] - az, p[0] - ax); })]);
      if (S.spots[th.thorns!.spot]) this.thorns.pull(false);
    }
    this.sync();
  }
  private get st() { return this.h.inv.story; }
  private state(c: Chapter): ChState { return (this.st.chap[c.id] ??= { s: 0 }); }

  // ---------------------------------------------------------------- order
  /** The chapter the story is on: the first not closed of those that run at the main story's step (Chapter.when). */
  current(): Chapter | null { const st = this.st.step; return CHAPTERS.find(c => !this.state(c).done && (c.when ?? [3]).includes(st)) ?? null; }
  /** Running: the current chapter, or a later one whose Warden was freed early. */
  active(c: Chapter) { const s = this.state(c); return !s.done && (c === this.current() || (s.s > 0 && (c.when ?? [3]).includes(this.st.step))); }
  stepOf(c: Chapter): Step | null { return c.steps[this.state(c).s] ?? null; }
  /**
   * For dialogue entry rules: the step id of the running chapter tree `tree` speaks in, "done" when every such chapter is
   * past (or some are and the rest have not begun), "early" before the first. Undefined for a tree in no chapter.
   */
  at(tree: string | null): string | undefined {
    if (!tree) return undefined;
    let any = false, done = false;
    for (const c of CHAPTERS) {
      if (!involves(c, tree)) continue;
      any = true;
      if (this.state(c).done) done = true;
      else if (this.active(c)) return this.stepOf(c)?.id ?? 'done';
    }
    return !any ? undefined : done ? 'done' : 'early';
  }
  /** The chapter an effect from tree `tree` belongs to: the running one whose step is with its person, else its own. */
  private chapterFor(tree: string | null): Chapter | null {
    if (!tree) return null;
    let own: Chapter | null = null;
    for (const c of CHAPTERS) {
      if (!this.active(c) || !involves(c, tree)) continue;
      if (talker(c, this.stepOf(c)).tree === tree) return c;
      own ??= c;
    }
    return own ?? CHAPTERS.find(x => x.person.tree === tree) ?? null;
  }

  // ---------------------------------------------------------------- saves from before the chapters
  private migrate() {
    const S = this.st, known: string[] = (S.chapKnown ??= []), fresh = S.chapV == null && S.step === 0 && !S.freed.length;
    for (const c of CHAPTERS) {
      if (known.includes(c.id)) continue;
      known.push(c.id);
      if (fresh) continue;
      if (c.until != null) { if (S.step >= c.until) S.chap[c.id] = { s: c.steps.length, done: true }; continue; } // (10-12: already lived through; their open steps catch up in follow())
      const freed = c.warden ? S.freed.includes(c.warden) : false, warden = !!c.warden && WARDEN_ORDER.slice(0, 9).includes(c.warden);
      if (warden && (S.step >= 4 || (S.step === 3 && freed))) { // (only the nine Warden chapters: a save at the confession or later starts chapters 10-12) // its Warden was freed before this chapter existed: finished, people told
        S.chap[c.id] = { s: c.steps.length, done: true }; S.flags[`skip:${c.id}`] = true;
        this.reward(c, true);
      } else if (freed) { S.flags[`skip:${c.id}`] = true; S.chap[c.id] = { s: c.steps.findIndex(x => x.kind === 'warden') + 1 }; } // (freed during the trial: its person hears the news)
    }
    S.chapV = 1; this.h.inv.save();
  }
  /** Chapters that follow the main story: closed once it passes their `until`, steps done once it reaches theirs. */
  private follow() {
    const S = this.st;
    for (const c of CHAPTERS) {
      const s = this.state(c); if (s.done) continue;
      if (c.until != null && S.step >= c.until) { this.close(c, true); continue; } // (the Shogun freed before the gate: neither flag says what became of Ren)
      if (!this.active(c)) continue;
      for (let st = this.stepOf(c); st?.until != null && S.step >= st.until && !s.done; st = this.stepOf(c)) this.advance(c);
      // the Shogun struck down before his time: his soul has spoken, and Combat keeps a slain Warden dead for ten game days
      // (4 real hours), so past the gate he counts as free instead of leaving an empty arena to wait at (Story.onKill's words)
      const w = this.stepOf(c)?.kind === 'warden' && c.until != null && c.warden && S.freed.includes(c.warden) ? this.warden(c) : null;
      if (w?.dead) { this.h.story.set(c.until!); this.h.hud.banner('The Shogun is free', 'Return to Master Hayame.'); }
    }
  }

  // ---------------------------------------------------------------- places
  /** A town or Warden's place, or the Frostveil lookout ('@summit', found when the trails were built). */
  private base(id: string): XZ { return id === '@summit' ? (this.h.land.trail?.summit ?? anchor('rimeholt')) : anchor(id); }
  /** Where something a chapter names stands (resolved once). */
  private placeOf(id: string): XZ {
    const w = WHERE.get(id); if (!w) return [0, 0];
    return FLOATS.has(id) ? this.shore(id, w.from, w.d || 260) : this.place(id, w);
  }
  /** Resolve a Where once (cached by id). */
  private place(id: string, w: Where): XZ {
    const hit = this.where.get(id); if (hit) return hit;
    if (w.shore) return this.shore(id, w.from, w.d, true);
    if (w.near) { // from another place: d m along a, or toward `from`
      const [nx, nz] = this.placeOf(w.near), [fx, fz] = this.base(w.from), a = w.a ?? Math.atan2(fz - nz, fx - nx);
      const out: XZ = [nx + Math.cos(a) * w.d, nz + Math.sin(a) * w.d]; this.where.set(id, out); return out;
    }
    const L = this.h.land, [bx, bz] = this.base(w.from);
    let a = w.a ?? 0;
    if (w.toward) { const t = this.base(w.toward); a = Math.atan2(t[1] - bz, t[0] - bx); }
    let x = bx + Math.cos(a) * w.d, z = bz + Math.sin(a) * w.d;
    if (w.wall) { // on the front of the building whose door is nearest: along the wall from the doorway, up, out from it
      const D = (this.h.doors?.() ?? []).reduce<{ x: number; y: number; z: number; ry: number } | null>((b, d) => (!b || Math.hypot(d.x - x, d.z - z) < Math.hypot(b.x - x, b.z - z) ? d : b), null);
      if (D) {
        const [side, up, off] = w.wall, nx = Math.sin(D.ry), nz = Math.cos(D.ry); // (the doorway looks along (sin ry, cos ry); its right, as you face it, is (cos ry, -sin ry))
        x = D.x + nz * side + nx * off; z = D.z - nx * side + nz * off;
        this.lift.set(id, D.y + up); this.facing.set(id, Math.atan2(nz, nx));
      }
      const out: XZ = [x, z]; this.where.set(id, out); return out;
    }
    const clearOfPads = (px: number, pz: number, pad: number) => !PADS.some(p => Math.hypot(px - p.p[0], pz - p.p[1]) < p.r + pad);
    const reach = (w.high ?? w.flat ?? 0) + 20, x0 = x, z0 = z; // trees and rocks near the search (world/Flora.js solids: [x, z, r, ...])
    const trees = (this.h.solids?.() ?? []).filter(t => Math.abs(t[0] - x0) < reach && Math.abs(t[1] - z0) < reach);
    const col = this.h.colliders, open = (px: number, pz: number, pad: number) => { // nothing solid within pad m (the collider grid is 16 m cells: sample round it)
      if (trees.some(t => Math.hypot(t[0] - px, t[1] - pz) < t[2] + pad)) return false;
      for (let k = 0; k < 17; k++) { const r = k ? (k < 9 ? pad * 0.5 : pad) : 0, a = k * 0.785, qx = px + Math.cos(a) * r, qz = pz + Math.sin(a) * r; if (col?.inside?.(qx, L.heightAt(qx, qz) + 0.5, qz, 2)) return false; }
      return true;
    };
    if (w.high) { // the highest standable ground near it
      let best = -1e9;
      for (let i = -w.high; i <= w.high; i += 8) for (let j = -w.high; j <= w.high; j += 8) {
        const px = x0 + i, pz = z0 + j; if (i * i + j * j > w.high * w.high || !clearOfPads(px, pz, 20)) continue;
        const v = L.heightAt(px, pz) - 40 * L.slopeAt(px, pz); if (v > best && open(px, pz, 4)) { best = v; x = px; z = pz; }
      }
    } else if (w.flat) { // flat, dry, clear of towns, arenas, the monster camps and the roads (a tread is the flattest ground about)
      const found = sites(L), road = (px: number, pz: number) => (L.pathAt?.(px, pz) ?? 0) > 0.02;
      for (let k = 0; k < 400; k++) {
        const r = Math.sqrt(k / 400) * w.flat, ang = k * 2.39996, px = x0 + Math.cos(ang) * r, pz = z0 + Math.sin(ang) * r;
        if (L.heightAt(px, pz) < 1.2 || L.slopeAt(px, pz) > 0.08 || !clearOfPads(px, pz, 30) || !open(px, pz, 13)) continue;
        if (found.camps.some(c => Math.hypot(px - c.x, pz - c.z) < 80) || found.shrines.some(s => Math.hypot(px - s.x, pz - s.z) < 40)) continue;
        let room = !road(px, pz); // room for the tents: dry, and off the treads
        for (let q = 0; q < 8 && room; q++) { const ox = Math.cos(q * 0.785), oz = Math.sin(q * 0.785); room = L.heightAt(px + ox * 11, pz + oz * 11) > 0.6 && !road(px + ox * 6, pz + oz * 6) && !road(px + ox * 13, pz + oz * 13); }
        if (room) { x = px; z = pz; break; }
      }
    } else if (w.trail) { // the nearest point of the trail between from and toward (world/trails.js names it 'a>b'), else of any road or trail
      const own = (L.paths ?? []).filter((p: any) => w.toward && (p.route === `${w.from}>${w.toward}` || p.route === `${w.toward}>${w.from}`)); let best = own.length ? Infinity : 160;
      for (const p of own.length ? own : L.paths ?? []) for (let i = 0; i < p.pts.length; i += 2) { const d = Math.hypot(p.pts[i] - x0, p.pts[i + 1] - z0); if (d < best) { best = d; x = p.pts[i]; z = p.pts[i + 1]; } } // (measured from the point along the heading, not from the last one found)
    }
    const out: XZ = [x, z]; this.where.set(id, out);
    return out;
  }
  /**
   * The water's edge nearest a town: [edge, open water], searched along rays outward. `gentle` (a lantern on the shore):
   * the nearest edge with a beach behind it (no more than 3 m up over the first 8 m inland). Otherwise (a lantern to
   * float): the nearest edge with open water ahead of it (30 m or more along the ray, not a marsh puddle). Else the
   * nearest of all.
   */
  private shore(id: string, town: string, maxR: number, gentle = false): XZ {
    const hit = this.where.get(id); if (hit) return hit;
    const L = this.h.land, [tx, tz] = anchor(town); let best = 1e9, edge: XZ = [tx, tz], wet: XZ = [tx, tz], soft = false;
    for (let k = 0; k < 96; k++) {
      const a = k / 96 * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      let last: XZ | null = null;
      for (let d = townOf(town).r + 6; d < Math.min(maxR, soft ? best : maxR); d += gentle ? 2 : 3) {
        const x = tx + ca * d, z = tz + sa * d, h = L.heightAt(x, z);
        if (h < -0.35) {
          if (!last) break;
          let open = 0; if (!gentle) while (open < 30 && L.heightAt(x + ca * open, z + sa * open) < -0.3) open += 3;
          const beach = gentle ? L.heightAt(last[0] - ca * 8, last[1] - sa * 8) < 3 && L.heightAt(last[0] - ca * 16, last[1] - sa * 16) < 5.5 : open >= 30;
          if ((beach && !soft) || (beach === soft && d < best)) { best = d; soft = beach; edge = last; wet = [tx + ca * (d + 4), tz + sa * (d + 4)]; }
          break;
        }
        if (h > 0.15) last = [x, z];
      }
    }
    this.where.set(id, edge); this.water.set(id, wet);
    return edge;
  }

  // ---------------------------------------------------------------- the people
  private person(p: Person) {
    if (this.people.has(p.id)) return;
    if (p.npc) { const n = this.h.story.npcs.find((x: any) => x.id === p.npc); if (n) this.people.set(p.id, n); return; } // (Hayame stands in the world already)
    const t = townOf(p.town), x = t.p[0] + Math.cos(p.a) * p.d, z = t.p[1] + Math.sin(p.a) * p.d;
    const model = makeWanderer('#5a3a2a', { weapon: null, head: null, body: 'travel_robe' } as any, { model: p.model });
    model.rotation.y = Math.atan2(t.p[0] - x, t.p[1] - z) - Math.PI / 2; // facing the plaza
    this.h.story.addNpc(`ch:${p.id}`, p.name, x, z, model, PERSON_TAG, null, p.model);
    this.people.set(p.id, this.h.story.npcs.at(-1));
  }
  /** Talk to a chapter person, or to Ren in the dojo yard (Story.talk); false if it is no one of ours. */
  talk(npc: any): boolean {
    if (npc.id === 'ch:ren') return this.h.story.runTree('ren', {});
    for (const p of PEOPLE.values()) if (!p.npc && `ch:${p.id}` === npc.id) return this.h.story.runTree(p.tree, { speaker: p.name });
    return false;
  }
  /** Ren spared: without his mask, a broom in his hand, in the yard by Hayame (Story npc 'ch:ren', talked to through ren.json). */
  private makeYardRen(at: Where) {
    const [x, z] = this.place('ren_yard', at), t = townOf(at.from), m = maskedFigure('ren', false, null);
    m.rotation.y = Math.atan2(t.p[0] - x, t.p[1] - z) - Math.PI / 2;
    this.h.story.addNpc('ch:ren', 'Ren Asagiri', x, z, m, PERSON_TAG, null, null);
    // the broom from his hand down to the ground in front of him, measured in the idle pose (the hand's own axes are the rig's)
    const hand = m.userData.parts?.handR, b = broom(), pivot = new THREE.Group(); pivot.add(b); this.broomG = b;
    if (hand) {
      animateWanderer(m, 0, 0, false, null); m.updateMatrixWorld(true); hand.add(pivot);
      const toHand = hand.getWorldQuaternion(new THREE.Quaternion()).invert(), dir = new THREE.Vector3(0.7, -0.75, 0.15).normalize().applyQuaternion(m.quaternion).applyQuaternion(toHand);
      pivot.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    }
    this.yardRen = this.h.story.npcs.at(-1);
  }

  // ---------------------------------------------------------------- progress
  /** Move a chapter to its next step (or close it after the last). */
  advance(c: Chapter) {
    const s = this.state(c), step = this.stepOf(c); if (s.done || !step) return;
    this.log(c, step);
    s.s++;
    if (s.s >= c.steps.length) { this.close(c); return; }
    this.h.inv.save(); this.dirty = true;
    const next = this.stepOf(c)!;
    if (next.kind === 'return') this.h.hud.banner(c.title, this.fill(next.text, c));
  }
  /** Close a chapter: reward, Hayame's letter later, and maybe the confession. `quiet`: the main story moved past it (no banner, no letter). */
  close(c: Chapter, quiet = false) {
    const s = this.state(c); if (s.done) return;
    const last = this.stepOf(c); if (last && !quiet) this.log(c, last); // (closed by its person's tree on the way back: that step is done too)
    s.done = true; s.s = c.steps.length;
    this.reward(c, false);
    if (c.letter && !quiet) this.st.letterDue.push({ id: c.id, at: Date.now() + c.letter.delay * 1000 });
    this.h.inv.save(); this.dirty = true;
    if (!quiet) { this.h.hud.banner(`Chapter ${c.n} complete`, c.title); this.h.combat?.sfx?.tone(1.4, 392, 784, 0.16); }
    this.check();
  }
  /** A finished step goes into the journal's Completed list (story.history), once: Story.set() may just have put it there. */
  private log(c: Chapter, step: Step) {
    const H = (this.st.history ??= []), o = this.objective(c, false), title = `Chapter ${c.n}: ${c.title}`, text = o?.text ?? step.text, top = H[H.length - 1];
    if (!top || top.title !== title || top.text !== text) H.push({ step: this.st.step, ch: c.id, title, text, p: o?.p ?? null, t: Date.now() });
  }
  private reward(c: Chapter, quiet: boolean) {
    const R = c.reward, inv = this.h.inv; if (!R) return;
    for (const [id, n] of R.items ?? []) {
      if (!ITEMS[id]) continue;
      if (!inv.add(id, n)) this.h.burst(this.h.player.pos.clone(), [[id, n]]);
      this.h.hud.loot(`${quiet ? 'For an old chapter: ' : 'Received: '}${n > 1 ? `${n} ` : ''}${ITEMS[id].name}`, '#5aa8ff');
    }
    if (quiet) return;
    if (R.mon) { inv.mon += R.mon; this.h.hud.loot(`+${R.mon} mon`, '#e8c26a'); }
    if (R.xp) { const lv = inv.gainXp(R.xp); this.h.hud.loot(`+${R.xp} XP`, '#9ad86a'); if (lv) this.h.levelUp(lv); }
    inv.save();
  }
  /** Nine Wardens free and every chapter before the confession closed: Hayame owes the truth (step 4). */
  check() {
    const S = this.st;
    if (S.step !== 3 || !WARDEN_ORDER.slice(0, 9).every(w => S.freed.includes(w)) || CHAPTERS.some(c => c.n <= 9 && !this.state(c).done)) return;
    this.h.story.set(4); this.h.hud.banner('Nine souls freed', 'Return to Master Hayame. She owes you the truth.');
  }

  // ---------------------------------------------------------------- hooks
  /** A Warden's soul is free (after its memory has played): skip what is left before the Warden step. */
  onFreed(id: string) {
    if (this.thorns && CHAPTERS.find(c => c.thorns)?.warden === id) this.thorns.wither();
    for (const c of CHAPTERS) {
      if (c.warden !== id || c.until != null || this.state(c).done) continue; // (the Shogun's chapter closes when the main story moves on: follow())
      const s = this.state(c), w = c.steps.findIndex(x => x.kind === 'warden'); if (w < 0 || s.s > w) continue;
      if (s.s < w) this.st.flags[`skip:${c.id}`] = true;
      s.s = w; this.advance(c);
    }
    this.dirty = true; this.check();
  }
  /** A monster died (Story.onKill): Choir camps. */
  onKill(mob: any) {
    for (const [id, list] of this.guards) {
      if (!list.includes(mob) || list.some(m => !m.dead)) continue;
      this.st.camps[id] = true; this.st.flags[`camp:${id}`] = true; this.h.inv.save(); this.campViews.get(id)?.putOut();
      const c = CHAPTERS.find(x => x.camps?.some(k => k.id === id))!, camp = c.camps!.find(k => k.id === id)!;
      if (camp.done) this.h.hud.banner(camp.done[0], camp.done[1]);
      const st = this.stepOf(c); if (this.active(c) && st?.kind === 'camp' && st.camp === id) this.advance(c);
    }
  }

  // ---------------------------------------------------------------- dialogue effects
  /** Effects fired by a chapter tree (or Ren's); true when handled. */
  effect(name: string, tree: string | null): boolean {
    if (name === 'advance') { const c = this.chapterFor(tree); if (c && this.active(c)) this.advance(c); return true; }
    if (name === 'close') { const c = this.chapterFor(tree); if (c) this.close(c); return true; }
    if (name.startsWith('give:')) {
      const [, id, n = '1'] = name.split(':'); if (!ITEMS[id]) return false;
      if (!this.h.inv.add(id, +n)) this.h.burst(this.h.player.pos.clone(), [[id, +n]]);
      this.h.hud.loot(`Received: ${+n > 1 ? `${n} ` : ''}${ITEMS[id].name}`, '#d8d4cc'); return true;
    }
    if (name.startsWith('take:')) { // hand something back (no matter if it is not in the bag)
      const [, id, n = '1'] = name.split(':'); if (!ITEMS[id]) return false;
      for (let k = 0; k < +n && this.h.inv.has(id); k++) this.h.inv.take(id, 1);
      return true;
    }
    if (name === 'duel_begin') { this.beginDuel(); return true; }
    if (name === 'ren_leave') { this.renLeaves(); return true; }
    if (name === 'ren_fall') { this.renFalls(); return true; }
    if (name === 'ren_unmask') { this.dropMask(); return true; } // (spared: he lets the mask fall and walks away with his face bare)
    return false;
  }

  // ---------------------------------------------------------------- spots
  private useSpot(c: Chapter, sp: Spot) {
    const inv = this.h.inv, S = this.st;
    if (sp.hours && !this.inHours(sp.hours)) { this.wait(sp.hours); return; }
    if (sp.need) {
      const id = this.needed(sp.need); if (!id) { this.h.hud.toast(sp.needText ?? 'You do not have what it needs', '#e0a060'); return; }
      inv.take(id, 1);
    }
    S.spots[sp.id] = true; inv.save();
    this.views.get(sp.id)?.set(true, true);
    this.h.combat?.sfx?.tone(0.9, 440, 660, 0.14, 'triangle');
    if (sp.done) this.h.hud.banner(sp.done[0], sp.done[1]);
    if (c.thorns?.spot === sp.id) this.thorns?.pull();
    const step = this.stepOf(c)!;
    if (step.calm) { // the Warden stops and listens before it comes (a beat of stillness)
      const w = this.warden(c); if (w && !w.dead) { w.calm = false; w.hold = 3.4; w.holdAt = this.h.player.pos; }
    }
    if ((step.spots ?? []).every(id => S.spots[id])) this.advance(c);
    this.dirty = true;
  }
  private needed(need: string): string | null {
    const inv = this.h.inv;
    if (!need.endsWith('*')) return inv.slots.some((s: any) => s?.id === need) ? need : null;
    const pre = need.slice(0, -1); return inv.slots.find((s: any) => s?.id.startsWith(pre))?.id ?? null;
  }
  private inHours([a, b]: [number, number]) { const h = this.h.hour(); return a <= b ? h >= a && h < b : h >= a || h < b; }
  private spotLabel(c: Chapter, sp: Spot): string | null {
    const step = this.stepOf(c);
    if (!this.active(c) || this.st.spots[sp.id] || !step?.spots?.includes(sp.id)) return null;
    if (sp.hours && !this.inHours(sp.hours)) return this.h.canWait?.() ? `Wait here until dusk (${clock(waitTo(sp.hours))})` : `${sp.label} (at dusk, in ${this.minutes(sp.hours)})`;
    if (sp.need && !this.needed(sp.need)) return sp.needText ?? sp.label;
    return sp.label;
  }
  private warden(c: Chapter) { return c.warden ? this.h.mobs.wardens.find((m: any) => m.def.id === c.warden) : null; }
  /** A prop: shown when its conditions hold; lit / open always, or only in its hours until the story passes its step (or its flag is set). */
  private prop(p: Prop) {
    const S = this.st, show = (!p.after || !!this.state(CHAPTER_BY_ID[p.after]).done) && (!p.flag || !!S.flags[p.flag]) && (p.step == null || S.step >= p.step);
    const used = !p.open || S.step >= p.open.step || this.inHours(p.open.hours) || (!!p.open.flag && !!S.flags[p.open.flag]);
    let v = this.props.get(p.id);
    if (show && !v) { // (built as it is now; only one that appears this moment plays its change)
      const [x, z] = this.placeOf(p.id), [fx, fz] = this.base(p.at.from);
      v = this.spots.spot(p.kind, x, z, this.facing.get(p.id) ?? Math.atan2(fz - z, fx - x), null, this.lift.get(p.id)); v.set(used, this.fresh.delete(p.id)); this.props.set(p.id, v);
    }
    if (!v) return;
    v.g.userData.off = !show; if (!show) v.g.visible = false;
    if (v.used !== used) v.set(used, true);
  }
  /** Spared at the gate: he takes off the cracked mask and lets it fall at his feet, where it stays (MASK_DOWN, story.placed). */
  private dropMask() {
    const R = this.ren, m = R?.model.userData.mask; if (m) m.visible = false;
    if (!R || !MASK_DOWN?.flag) return;
    const x = R.pos.x + Math.sin(R.heading) * 0.45, z = R.pos.z + Math.cos(R.heading) * 0.45, face = Math.atan2(Math.cos(R.heading), Math.sin(R.heading)); // (in front of him, facing the way he faced)
    this.st.placed[MASK_DOWN.id] = [x, z, face]; this.where.set(MASK_DOWN.id, [x, z]); this.facing.set(MASK_DOWN.id, face);
    this.props.get(MASK_DOWN.id)?.g.removeFromParent(); this.props.delete(MASK_DOWN.id); // (a second duel, after a reload mid-scene: it falls anew)
    this.st.flags[MASK_DOWN.flag] = true; this.fresh.add(MASK_DOWN.id); this.h.inv.save(); this.dirty = true;
  }

  // ---------------------------------------------------------------- dusk
  /** Game hours from now until hour h. */
  private ahead(h: number) { return ((h - this.h.hour()) % 24 + 24) % 24; }
  /** How long until a window of hours opens, in real time: "12 minutes". */
  private minutes(hours: [number, number]) { const m = Math.max(1, Math.round(this.ahead(hours[0]) * HOUR_REAL_S / 60)); return m === 1 ? 'a minute' : `${m} minutes`; }
  /** A duel's or scene's place is open: in its hours (or it keeps none), or a duel there has begun and is not won yet. */
  private open(w: { id: string; hours?: [number, number] }) { return !w.hours || this.inHours(w.hours) || !!this.st.flags[`duel:${w.id}`]; }
  /** The hours a step keeps (its duel's, scene's or next spot's) and whose they are; null if it keeps none. */
  private hoursOf(c: Chapter, step: Step): { id: string; hours: [number, number] } | null {
    const w = step.kind === 'duel' ? DUELS.get(step.duel!) : step.kind === 'scene' ? SCENES.get(step.scene!) : step.kind === 'use' ? (c.spots ?? []).find(x => step.spots?.includes(x.id) && !this.st.spots[x.id]) : null;
    return w?.hours ? { id: w.id, hours: w.hours } : null;
  }
  /** What to tell someone who has come before the hours. */
  private dusk(hours: [number, number]) {
    return `Dusk is ${this.minutes(hours)} away (${clock(hours[0])} to ${clock(hours[1])}).${this.h.canWait?.() ? ` Wait for it here (${this.h.keyName?.() ?? 'V'}), or come back then.` : ' Online the clock is everyone\'s: come back then.'}`;
  }
  /** Offline: wait where you stand until the hours begin (main.ts moves the clock on behind a fade). */
  private wait(hours: [number, number]) {
    if (this.inHours(hours)) return;
    if (this.h.combat?.nearby?.some((m: any) => m.aggro && !m.dead)) { this.h.hud.toast('Not while you are being hunted', '#e0a060'); return; }
    if (!this.h.waitUntil?.(waitTo(hours), `You wait as the light goes. Dusk: ${clock(waitTo(hours))}.`)) this.h.hud.toast(this.dusk(hours), '#e0a060');
  }
  /** An F "wait here until dusk" where a duel or scene keeps hours (no prompt while it is not wanted, or online). */
  private waitUse(c: Chapter, id: string, hours: [number, number]) {
    const [x, z] = this.placeOf(id), w = { id, hours }, text = `Wait here until dusk (${clock(waitTo(hours))})`; this.waits.add(id);
    this.h.addUse({ x, y: this.h.land.heightAt(x, z), z, r: 9, act: () => this.wait(hours), label: () => { // (asked every frame nearby: nothing made here)
      const st = this.active(c) ? this.stepOf(c) : null;
      return st && (st.duel ?? st.scene) === id && !this.open(w) && !this.h.story.dialog && this.h.canWait?.() ? text : null;
    } });
  }

  // ---------------------------------------------------------------- Ren
  private beginDuel() {
    const R = this.ren; if (!R || !R.passive) return;
    this.st.flags[`duel:${this.renFor}`] = true; this.h.inv.save(); this.dirty = true; // (his place stays open until he yields: lose after dusk and he still waits)
    R.passive = false; if (!this.h.mobs.mobs.includes(R)) this.h.mobs.mobs.push(R);
    R.engage(this.h.combat.target);
  }
  private renLeaves() {
    const R = this.ren, F = this.figure;
    if (R && (R.yielded || R.passive)) { // the duel is over: he steps back into the smoke
      const i = this.h.mobs.mobs.indexOf(R); if (i >= 0) this.h.mobs.mobs.splice(i, 1);
      this.leaving = { o: R.group, t: 0, mob: R, dir: R.heading + Math.PI };
      const c = CHAPTERS.find(x => x.duels?.some(d => d.id === this.renFor));
      this.ren = null; this.renFor = '';
      if (c && this.stepOf(c)?.kind === 'duel') this.advance(c);
    } else if (F) {
      this.leaving = { o: F, t: 0, mob: null, dir: F.rotation.y + Math.PI / 2 + Math.PI };
      const c = CHAPTERS.find(x => x.scenes?.some(s => s.id === this.figureFor));
      this.figure = null; this.sceneDone.add(this.figureFor); this.figureFor = '';
      if (c && this.stepOf(c)?.kind === 'scene') this.advance(c);
    }
    this.dirty = true;
  }
  /** The last duel ended, not spared: he falls where he knelt and fades (Duelist.updateDead); update() takes him away. */
  private renFalls() {
    const R = this.ren; if (!R) return;
    R.yielded = false; R.passive = false; R.die(); this.fallen = R;
    if (!this.h.mobs.mobs.includes(R)) this.h.mobs.mobs.push(R); // (the mobs' own update plays the fall)
    const c = this.chapterOfDuel(this.renFor); this.ren = null; this.renFor = '';
    if (c && this.stepOf(c)?.kind === 'duel') this.advance(c);
    this.dirty = true;
  }
  private makeRen(d: Duel) {
    const [x, z] = this.place(d.id, d.at), home = new THREE.Vector3(x, this.h.land.heightAt(x, z), z);
    const def = (MOBS as Record<string, any>)[d.mob], R: any = new Duelist(d.name ? { ...def, name: d.name } : def, home, this.h.land, 95100, 'ren', this.h.player.pos); // (unnamed until he gives his name)
    R.fixedLevel = true; R.level = d.level; R.maxHp = R.hp = d.hp; R.yieldAt = d.yieldAt; R.passive = true; if (d.atk) R.atk = d.atk;
    R.label.userData.level(d.level); // (the label was drawn with the mob's own level: 48, not the 96 of the Spire gate)
    const [tx, tz] = anchor(this.chapterOfDuel(d.id)!.person.town); R.heading = Math.atan2(tx - x, tz - z); // facing the town road
    R.onYield = () => setTimeout(() => { if (this.h.player.dead) return; this.h.story.runTree('ren', {}, d.yielded); }, 700);
    R.onProvoked = () => { this.duelNear = true; };
    R.update(0, 0); this.h.mobs.group.add(R.group);
    this.ren = R; this.renFor = d.id; this.duelNear = false;
  }
  private chapterOfDuel(id: string) { return CHAPTERS.find(c => c.duels?.some(d => d.id === id)) ?? null; }
  private dropRen() {
    const R = this.ren; if (!R) return;
    const i = this.h.mobs.mobs.indexOf(R); if (i >= 0) this.h.mobs.mobs.splice(i, 1);
    R.group.removeFromParent(); R.group.userData.home = null; this.ren = null; this.renFor = '';
  }

  // ---------------------------------------------------------------- what exists in the world
  /** Build / remove spots, camps, Ren and the markers to match the story (after any change). */
  private sync() {
    this.dirty = false;
    this.follow();
    const S = this.st, cur = this.current(), want = this.want;
    let wantRen = '', wantFigure = '';
    want.clear();
    for (const c of CHAPTERS) {
      const act = this.active(c), s = this.state(c), step = this.stepOf(c);
      // spots: used ones stay as marks on the world; unused ones show while their chapter runs, from the first meeting
      for (const sp of c.spots ?? []) {
        const idx = c.steps.findIndex(x => x.spots?.includes(sp.id)), show = (!!S.spots[sp.id] && !(sp.taken && s.done)) || (act && s.s >= 1 && s.s <= idx);
        let v = this.views.get(sp.id);
        if (show && !v) {
          const [x, z] = this.placeOf(sp.id), [fx, fz] = this.base(sp.at.from);
          v = this.spots.spot(sp.kind, x, z, Math.atan2(fz - z, fx - x), this.water.get(sp.id) ?? null); v.set(!!S.spots[sp.id]);
          this.views.set(sp.id, v);
          this.h.addUse({ x, y: v.y, z, r: sp.kind === 'signal' ? 3.2 : 2.6, label: () => this.spotLabel(c, sp), act: () => this.useSpot(c, sp) }, sp.kind === 'signal' ? 3.5 : 2.6); // (the grass parts round it)
        }
        if (v) { v.g.userData.off = !show; if (!show) v.g.visible = false; v.target = act && !!step?.spots?.includes(sp.id) && !S.spots[sp.id]; }
      }
      // camps of the Choir: the camp from the first meeting, its ronin while it is the step
      for (const k of c.camps ?? []) {
        const idx = c.steps.findIndex(x => x.camp === k.id), show = !!S.camps[k.id] || (act && s.s >= 1 && s.s <= idx);
        if (show && !this.campViews.has(k.id)) { const [x, z] = this.place(k.id, k.at), v = this.spots.camp(x, z); this.h.clear(x, z, 12); if (S.camps[k.id]) v.putOut(); this.campViews.set(k.id, v); }
        const fight = act && step?.kind === 'camp' && step.camp === k.id && !S.camps[k.id];
        if (fight && !this.guards.has(k.id)) this.spawnGuards(k.id, k.mob, k.n);
      }
      for (const p of c.props ?? []) this.prop(p);
      // Ren: at his post for a duel (only in its hours, unless the fight is on), or in a scene (likewise)
      if (act && step?.kind === 'duel' && step.duel) {
        const d = DUELS.get(step.duel)!, R = this.ren;
        if (this.open(d) || (this.renFor === d.id && R && (!R.passive || R.yielded))) wantRen = d.id;
        if (d.hours && !this.waits.has(d.id)) this.waitUse(c, d.id, d.hours);
      }
      if (act && step?.kind === 'scene' && step.scene && !this.sceneDone.has(step.scene)) {
        const sc = SCENES.get(step.scene)!;
        if (this.open(sc) || (this.figureFor === sc.id && this.figure?.userData.spoke)) wantFigure = sc.id;
        if (sc.hours && sc.at && !this.waits.has(sc.id)) this.waitUse(c, sc.id, sc.hours);
      }
      // the Warden keeps still while you carry its banner into the circle (a use step), or while Ren holds the Spire gate (a duel step)
      const w = this.warden(c); if (w) w.calm = act && !!step?.calm && !(step.spots?.length && step.spots.every(id => S.spots[id]));
      // whoever has something for you
      if ((c === cur && s.s === 0) || (act && (step?.kind === 'talk' || step?.kind === 'return'))) want.add(talker(c, step ?? c.steps[0]).id);
      if (c.ren && !this.yardRen && S.step >= c.ren.step && S.flags[c.ren.flag]) this.makeYardRen(c.ren.at);
    }
    // a gold diamond over each of them
    for (const [id, npc] of this.people) {
      const has = want.has(id); let m = this.marks.get(id);
      if (has && !m) { m = this.h.mark('◆', MARK); npc.model.add(m); this.marks.set(id, m); }
      if (!has && m) { m.removeFromParent(); this.marks.delete(id); }
      npc.quest = has ? '  ◆' : '';
    }
    if (this.renFor !== wantRen) { this.dropRen(); const d = DUELS.get(wantRen); if (d) this.makeRen(d); }
    if (this.figureFor !== wantFigure) { this.figure?.removeFromParent(); this.figure = null; this.figureFor = ''; if (wantFigure) this.placeFigure(wantFigure); }
    // the living Choir of a camp no longer on the step leave the world (the fallen finish their fade: update)
    for (const [id, list] of this.guards) if (!CHAPTERS.some(c => this.active(c) && this.stepOf(c)?.camp === id && !S.camps[id])) for (const m of list) if (!m.dead) this.dropMob(m);
    const o = this.objective(); this.spots.setBeacon(o?.beacon ?? null);
    this.h.hud.quest(this.h.story.objective());
  }
  private spawnGuards(id: string, mob: string, n: number) {
    const [x, z] = this.place(id, CAMPS.get(id)!.at), list: any[] = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2 + 0.4, hx = x + Math.cos(a) * 4.2, hz = z + Math.sin(a) * 4.2;
      const m: any = new Duelist((MOBS as Record<string, any>)[mob], new THREE.Vector3(hx, this.h.land.heightAt(hx, hz), hz), this.h.land, 95200 + list.length + this.guards.size * 10, 'choir', this.h.player.pos);
      m.camp = id; m.heading = Math.atan2(hx - x, hz - z); m.setLevel(Math.max(1, this.h.inv.level));
      this.h.mobs.mobs.push(m); this.h.mobs.group.add(m.group); list.push(m);
    }
    this.guards.set(id, list);
  }
  private dropMob(m: any) { const i = this.h.mobs.mobs.indexOf(m); if (i >= 0) this.h.mobs.mobs.splice(i, 1); m.group.removeFromParent(); m.group.userData.home = null; } // (home: MobLOD would put it back)
  /** Ren waits outside the town gate nearest where you are coming from, or at the scene's place. */
  private placeFigure(id: string) {
    const sc = SCENES.get(id)!, P = this.h.player.pos;
    let x: number, z: number;
    if (sc.town) {
      const t = townOf(sc.town), from = Math.atan2(P.z - t.p[1], P.x - t.p[0]), gate = Math.round(from / (Math.PI / 2)) * (Math.PI / 2);
      x = t.p[0] + Math.cos(gate) * (t.r + 7); z = t.p[1] + Math.sin(gate) * (t.r + 7);
    } else [x, z] = this.placeOf(id);
    const f = maskedFigure('ren', false, sc.unmasked ? 'hand' : 'face'); f.position.set(x, this.h.land.heightAt(x, z), z);
    this.h.scene.add(f); this.figure = f; this.figureFor = id;
  }
  /** Near a duel or scene that only happens at certain hours, outside them: say when to come back (once per visit). */
  private shutCheck(pos: THREE.Vector3) {
    const c = this.current(), st = c && this.stepOf(c); if (!st) return;
    const w = st.kind === 'duel' ? DUELS.get(st.duel!) : st.kind === 'scene' ? SCENES.get(st.scene!) : null;
    if (!w?.hours || !w.at) return;
    const [x, z] = this.placeOf(w.id), d = Math.hypot(x - pos.x, z - pos.z);
    if (d > 90) this.shutTold = false;
    else if (d < 45 && !this.shutTold && !this.open(w) && !this.h.story.dialog) {
      this.shutTold = true;
      this.h.hud.toast(`${w.shut ? `${w.shut} ` : ''}${this.dusk(w.hours)}`, '#e0a060');
    }
  }

  // ---------------------------------------------------------------- objective
  /** Objective of the current chapter (or of `c`): title, text, map marker, and the beacon over a place to go. `live`: with how long until dusk. */
  objective(c: Chapter | null = this.current(), live = true): { title: string; text: string; p: XZ | null; beacon?: XZ | null } | null {
    if (!c) return null;
    const step = this.stepOf(c); if (!step) return null;
    const S = this.st, who = talker(c, step), npc = this.people.get(who.id), atPerson: XZ = npc ? [npc.model.position.x, npc.model.position.z] : anchor(who.town);
    let p: XZ | null = null, beacon: XZ | null = null;
    if (step.kind === 'talk' || step.kind === 'return') p = atPerson;
    else if (step.kind === 'scene') { const sc = SCENES.get(step.scene!); p = sc?.at ? (beacon = this.placeOf(sc.id)) : atPerson; }
    else if (step.kind === 'warden') p = null; // bosses are discovered through exploration, never shown as map/compass waypoints
    else if (step.kind === 'use') { const sp = (c.spots ?? []).find(x => step.spots?.includes(x.id) && !S.spots[x.id]); if (sp) p = beacon = this.placeOf(sp.id); }
    else if (step.kind === 'camp') { const k = c.camps!.find(x => x.id === step.camp)!; p = beacon = this.place(k.id, k.at); }
    else if (step.kind === 'duel') { const d = c.duels!.find(x => x.id === step.duel)!; p = beacon = this.place(d.id, d.at); }
    const prog = step.kind === 'use' && (step.spots?.length ?? 0) > 1 ? ` (${step.spots!.filter(id => S.spots[id]).length}/${step.spots!.length})` : '';
    const hw = live && this.hoursOf(c, step), soon = hw && !this.open(hw) ? `. Dusk is ${this.minutes(hw.hours)} away` : ''; // (update() refreshes it as the minutes pass)
    return { title: `Chapter ${c.n}: ${c.title}`, text: this.fill(step.text, c) + prog + soon, p, beacon };
  }
  private fill(text: string, c: Chapter) {
    const M = c.warden ? (MOBS as Record<string, { name: string; level: number }>)[c.warden] : null;
    return text.replace('{person}', c.person.name).replace('{town}', townOf(c.person.town).name)
      .replace('{warden}', M?.name.replace(/^The /, 'the ') ?? '').replace('{level}', String(M?.level ?? ''));
  }
  /** Running chapters for the journal: title, the step text, done. */
  list() {
    return CHAPTERS.filter(c => this.state(c).done || this.active(c)).map(c => ({ n: c.n, title: c.title, done: !!this.state(c).done, text: this.state(c).done ? '' : this.objective(c)?.text ?? '' }));
  }
  /** Letters from Hayame received so far (newest last), for the journal. */
  letters() { return (this.st.letters as string[]).map(id => CHAPTERS.find(c => c.id === id)).filter(c => c?.letter).map(c => ({ n: c!.n, lines: c!.letter!.lines.map(l => l.replaceAll('{name}', this.h.getName())) })); }
  /** Soul Embers carried (one per freed general, not the Shogun); shown in the journal once Taku asks for them. */
  embers() { return this.st.freed.filter((w: string) => w !== 'faceless_gardener').length; }
  get embersKnown() { return !!this.st.flags.embers || !!CHAPTERS.find(c => c.id === 'c5' && this.state(c).done); }
  /** Taku has forged the embers into Oathbreaker (taku.json sets the flag). */
  get forged() { return !!this.st.flags.forged; }

  // ---------------------------------------------------------------- per frame (while playing)
  update(dt: number, t: number) {
    if (this.st.step !== this.seenStep) { this.seenStep = this.st.step; this.dirty = true; }
    const H = this.h, P = H.player, pos = P.pos, story = H.story, busy = story.dialog || P.uiOpen || P.dead;
    if ((this.hourT -= dt) <= 0) { // once a second: dusk comes or goes (Ren at the Spire gate, the shore, the gate's lanterns)
      this.hourT = 1;
      let k = 0; for (let i = 0; i < HOURS.length; i++) if (this.inHours(HOURS[i])) k |= 1 << i;
      if (k !== this.hourKey) { this.hourKey = k; this.dirty = true; }
      const c = this.current(), st = c && this.stepOf(c), hw = st && this.hoursOf(c!, st), m = hw && !this.open(hw) ? Math.round(this.ahead(hw.hours[0]) * HOUR_REAL_S / 60) : -1;
      if (m !== this.countKey) { this.countKey = m; this.dirty = true; } // (the objective's "dusk is N minutes away")
      this.shutCheck(pos);
    }
    if (this.dirty) this.sync();
    this.spots.update(dt, t, pos);
    // a letter from Hayame
    const due = this.st.letterDue as { id: string; at: number }[];
    if (due.length && !busy && Date.now() >= due[0].at) {
      const L = due.shift()!, c = CHAPTERS.find(x => x.id === L.id);
      this.st.letters.push(L.id); H.inv.save();
      if (c?.letter) story.say('A letter from Master Hayame', c.letter.lines, null, 'assets/portraits/hayame.png');
    }
    // Ren in a scene: steps up and talks when you come near (or into the town)
    const F = this.figure;
    if (F && !busy && !F.userData.spoke) {
      const sc = SCENES.get(this.figureFor)!, t0 = sc.town ? townOf(sc.town) : null;
      const dF = Math.hypot(F.position.x - pos.x, F.position.z - pos.z), inTown = t0 ? Math.hypot(t0.p[0] - pos.x, t0.p[1] - pos.z) < t0.r : false;
      if (dF < 14 || inTown) {
        if (dF > 14) { const a = Math.atan2(t0!.p[1] - pos.z, t0!.p[0] - pos.x), x = pos.x + Math.cos(a) * 6, z = pos.z + Math.sin(a) * 6; F.position.set(x, H.land.heightAt(x, z), z); }
        F.rotation.y = Math.atan2(pos.x - F.position.x, pos.z - F.position.z) - Math.PI / 2;
        F.userData.talking = true; if (!F.userData.spoke) { F.userData.spoke = true; story.runTree(sc.tree, {}, sc.node); }
      }
    }
    if (F) { if (Math.hypot(F.position.x - pos.x, F.position.z - pos.z) < 30) { if (!busy) F.userData.talking = false; F.rotation.y = Math.atan2(pos.x - F.position.x, pos.z - F.position.z) - Math.PI / 2; } animateWanderer(F, t, 0, false, null); }
    // the duel: he speaks when you come near; any blow starts it; lose (or run) and he waits again
    const R = this.ren;
    if (R) {
      const d = DUELS.get(this.renFor) ?? null, dR = Math.hypot(R.pos.x - pos.x, R.pos.z - pos.z);
      if (R.passive) {
        R.update(t, dt);
        if (!busy && d && dR < d.trigger && !this.duelNear) { const n = this.tries.get(d.id) ?? 0; this.tries.set(d.id, n + 1); this.duelNear = true; story.runTree('ren', {}, n ? d.again : d.intro); }
        if (dR > (d?.trigger ?? 20) + 25) this.duelNear = false; // walked away: he will speak again
      } else if (!R.aggro && !R.yielded) { // the fight broke off (you fell, or ran)
        if ((this.duelIdle += dt) > 3) { this.duelIdle = 0; this.dropRen(); this.dirty = true; } // (sync puts him back, rested, at his post)
      } else this.duelIdle = 0;
    }
    if (this.fallen?.gone) { this.dropMob(this.fallen); this.fallen = null; }
    // Ren in the dojo yard: the broom goes back and forth while nobody is talking to him
    const Y = this.yardRen;
    if (Y && this.broomG && Y.model.visible) this.broomG.rotation.z = Y.model.userData.talking ? 0 : Math.sin(t * 2.3) * 0.3;
    // someone leaving: turns, walks a few steps, and is gone in a puff of smoke
    const Lv = this.leaving;
    if (Lv) {
      Lv.t += dt; const o = Lv.o;
      if (Lv.t < 1.8) {
        o.position.x += Math.sin(Lv.dir) * 1.3 * dt; o.position.z += Math.cos(Lv.dir) * 1.3 * dt; o.position.y = H.land.heightAt(o.position.x, o.position.z);
        o.rotation.y = Lv.dir - Math.PI / 2;
        const body = Lv.mob ? Lv.mob.model : o; body.userData.talking = false; animateWanderer(body, t, 1.3, false, null);
      } else {
        this.spots.puff(o.position.x, o.position.y, o.position.z); H.combat?.sfx?.noise?.(0.6, 900, 300, 0.12, 1);
        if (Lv.mob) this.dropMob(Lv.mob); else o.removeFromParent();
        this.leaving = null;
      }
    }
    if (this.guards.size) this.sweepGuards(); // (no closure per frame while no camp is being fought)
  }
  /** Fallen Choir leave the world once their fade is done; a camp with no one left in it is forgotten. */
  private sweepGuards() {
    const mobs = this.h.mobs.mobs;
    for (const [id, list] of this.guards) {
      let left = false;
      for (const m of list) { if (!mobs.includes(m)) continue; if (m.gone) this.dropMob(m); else left = true; }
      if (!left) this.guards.delete(id);
    }
  }
}
