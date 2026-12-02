/**
 * Daily routines for the townsfolk and merchants (story/Story.js calls update() every frame).
 * Author: Claude.
 *
 * Each person in a town has a home (the door of a house in their town, world/Places.js doors), a work spot (where
 * they stand by day: townsfolk their corner of town, merchants their market stall) and a personal offset of up to
 * an hour, so the town doesn't move in lockstep. By the in-game clock (one day = 24 real minutes):
 *    before ~6:00        asleep at home (inside: not drawn, can't be talked to)
 *    ~6:00 - 12:00       walk to work, then work; now and then a stroll to the plaza or the market and back
 *    ~12:00 - 13:00      lunch on the plaza
 *    ~13:00 - 18:30      work and strolls again
 *    ~18:30 - 21:30      evening on the plaza, under the lanterns
 *    after ~21:30        walk home and go in
 * Merchants keep their stall from about 6:00 to 21:00; outside those hours it is closed (Story shows a sign).
 * Walking follows the town's layout: out to the nearest of the four streets, along it to the plaza, round the
 * plaza's edge and out along the other street, so people keep to the streets instead of cutting through houses.
 * Buildings still push them aside (colliders), and anyone stuck for 3 s skips to their next waypoint.
 */
export interface RoutineNpc {
  id: string; model: { position: { x: number; y: number; z: number; set(x: number, y: number, z: number): unknown }; rotation: { y: number }; userData?: Record<string, any> };
  town?: string; home?: [number, number] | null; homeDoor?: Door | null; shelter?: [number, number] | null;
  work?: [number, number]; offset?: number; merchant?: boolean;
  route?: [number, number][]; goal?: string; speed?: number; inside?: boolean; stuckT?: number; lastD?: number;
  strollT?: number; stroll?: boolean; lingerT?: number;
  activity?: 'sleep' | 'wake' | 'work' | 'tavern' | 'shelter';
}
interface Town { id?: string; p: [number, number]; r: number }
interface Door { town: string; x: number; z: number; leaf?: { want: number; open: number } | null }

const WALK = 1.3, SPRINT_RAIN = WALK * 2.35, PLAZA_R = 26, STREET_W = 1.6; // m/s; rain sprint speed; plaza edge radius; street offset
const rnd = (s: number) => { const x = Math.sin(s * 127.1) * 43758.5453; return x - Math.floor(x); };

export class Routines {
  readonly npcs: RoutineNpc[] = [];
  private towns = new Map<string, Town>();
  private land: { heightAt(x: number, z: number): number };
  private colliders: { resolve(p: { x: number; y: number; z: number }, r: number): unknown } | null;

  constructor(npcs: RoutineNpc[], towns: Town[], doors: Door[], land: { heightAt(x: number, z: number): number },
    colliders: { resolve(p: { x: number; y: number; z: number }, r: number): unknown } | null) {
    this.land = land; this.colliders = colliders;
    for (const t of towns) if (t.id) this.towns.set(t.id, t);
    const used = new Set<Door>();
    for (const n of npcs) {
      if (!(n.id.startsWith('folk') || n.id.startsWith('shop:'))) continue; // (Hayame and the stablehands keep their posts)
      const town = [...this.towns.values()].find(t => Math.hypot(n.model.position.x - t.p[0], n.model.position.z - t.p[1]) < t.r);
      if (!town?.id) continue;
      n.town = town.id; n.merchant = n.id.startsWith('shop:');
      n.work = [n.model.position.x, n.model.position.z];
      const mine = doors.filter(d => d.town === town.id && !used.has(d));
      const door = mine.length ? mine[Math.floor(rnd(n.work[0] + n.work[1]) * mine.length)] : null;
      if (door) used.add(door);
      n.homeDoor = door;
      n.home = door ? [door.x, door.z] : null;
      // Nearest building eave / veranda for rain shelter
      const townDoors = doors.filter(d => d.town === town.id);
      let nearestEave: Door | null = door;
      let bestDist = Infinity;
      for (const td of townDoors) {
        const d2 = Math.hypot(td.x - n.work[0], td.z - n.work[1]);
        if (d2 < bestDist) { bestDist = d2; nearestEave = td; }
      }
      n.shelter = nearestEave ? [nearestEave.x, nearestEave.z] : n.home;
      n.offset = (rnd(n.work[0] * 3.1 + n.work[1]) - 0.5) * (n.merchant ? 0.5 : 1.2); // hours
      n.speed = 0; n.strollT = 20 + rnd(n.work[1]) * 60;
      n.activity = 'work';
      this.npcs.push(n);
    }
  }

  /**
   * Section 6.2 24-Hour Chronobiological Schedule:
   * - 06:00 - 08:00: Wake, slide open Shoji doors, walk to fields/forges/stalls
   * - 08:00 - 17:00: Work animations (smithing, sweeping, tending stalls, patrolling roads)
   * - 18:00 - 22:00: Gather at local tavern / plaza lanterns for evening meals & rumors
   * - 22:00 - 06:00: Return home, extinguish lanterns, sleep in beds
   * - Rain: Interrupt outdoor routines and sprint under the nearest eave or veranda
   */
  private want(n: RoutineNpc, h: number, rain = 0) {
    const x = (h - (n.offset ?? 0) + 24) % 24;
    if (x < 6 || x >= 22) {
      n.activity = 'sleep';
      return n.home ? 'home' : 'work';
    }
    if (rain > 0.4 && !n.merchant && n.shelter) {
      n.activity = 'shelter';
      return 'shelter';
    }
    if (n.merchant) {
      n.activity = x < 8 ? 'wake' : 'work';
      return x >= 6 && x < 21.5 ? 'work' : (n.home ? 'home' : 'work');
    }
    if (x >= 18 && x < 22) {
      n.activity = 'tavern';
      return 'plaza';
    }
    if (x >= 12 && x < 13) {
      n.activity = 'tavern';
      return 'plaza';
    }
    n.activity = x < 8 ? 'wake' : 'work';
    return 'work';
  }

  /** A merchant is at the stall (open for business). */
  open(n: RoutineNpc) { return !n.merchant || (!n.inside && n.goal === 'work' && !n.route?.length); }

  update(dt: number, h: number, rain = 0) {
    for (const n of this.npcs) {
      const T = this.towns.get(n.town!)!, p = n.model.position, sched = this.want(n, h, rain);
      if (sched === 'shelter') n.stroll = false;
      if (n.stroll) { // out for a stroll: linger a while once there, then back to the schedule
        if (!n.route?.length && (n.lingerT = (n.lingerT ?? 0) - dt) < 0) n.stroll = false;
      } else if (sched === 'work' && !n.merchant && n.goal === 'work' && !n.route?.length && (n.strollT = (n.strollT ?? 60) - dt) < 0) {
        n.strollT = 40 + Math.random() * 80; n.stroll = true; n.lingerT = 12 + Math.random() * 20;
        this.go(n, T, Math.random() < 0.5 ? 'plaza' : 'market');
      }
      if (!n.stroll && sched !== n.goal) {
        // 06:00 Wake: slide open Shoji door when leaving home
        if (n.inside && sched !== 'home' && n.homeDoor?.leaf) n.homeDoor.leaf.want = 1;
        this.go(n, T, sched);
      }
      if (n.model.userData?.talking) { n.speed = 0; continue; } // stopped to talk (story/Story.js): the route waits
      // walking (or sprinting for cover in rain)
      const r = n.route;
      if (!r?.length) { n.speed = 0; continue; }
      n.inside = false; // (out of the door)
      const moveSpeed = n.goal === 'shelter' ? SPRINT_RAIN : WALK;
      const [tx, tz] = r[0], dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
      if (d < 0.4) {
        r.shift(); n.stuckT = 0; n.lastD = undefined;
        if (!r.length && n.goal === 'home') {
          n.inside = true;
          // 22:00 Sleep: slide shut Shoji door when entering home for the night
          if (n.homeDoor?.leaf) n.homeDoor.leaf.want = 0;
        }
        continue;
      }
      const s = Math.min(d, moveSpeed * dt), q = { x: p.x + dx / d * s, y: p.y, z: p.z + dz / d * s }; // (feet where they stand: a building's drawn walls block from the ground up)
      this.colliders?.resolve(q, 0.35);
      p.set(q.x, this.land.heightAt(q.x, q.z), q.z);
      n.speed = moveSpeed;
      let a = Math.atan2(dx, dz) - Math.PI / 2 - n.model.rotation.y; a = Math.atan2(Math.sin(a), Math.cos(a)); n.model.rotation.y += a * Math.min(1, dt * 6);
      if (n.lastD != null && n.lastD - d < moveSpeed * dt * 0.3) { // stuck against something: skip ahead after 3 s
        if ((n.stuckT = (n.stuckT ?? 0) + dt) > 3) { p.set(tx, this.land.heightAt(tx, tz), tz); n.stuckT = 0; n.lastD = undefined; continue; }
      } else n.stuckT = 0;
      n.lastD = d;
    }
  }

  /** Plan a route to a goal along the streets. */
  private go(n: RoutineNpc, T: Town, goal: string) {
    n.goal = goal; n.lastD = undefined;
    const p = n.model.position, [cx, cz] = T.p;
    let to: [number, number];
    if (goal === 'home') to = n.home!;
    else if (goal === 'shelter') to = n.shelter ?? n.home ?? n.work!;
    else if (goal === 'work') to = n.work!;
    else if (goal === 'market') { const a = Math.PI / 4 + (Math.random() - 0.5) * 0.6, d = 17 + Math.random() * 3; to = [cx + Math.cos(a) * d, cz + Math.sin(a) * d]; }
    else { const a = Math.random() * Math.PI * 2, d = 10 + Math.random() * 10; to = [cx + Math.cos(a) * d, cz + Math.sin(a) * d]; } // plaza (clear of the pagoda)
    n.route = this.path([p.x, p.z], to, T);
  }

  /** Street route from a to b inside town T. */
  path(a: [number, number], b: [number, number], T: Town): [number, number][] {
    const [cx, cz] = T.p, out: [number, number][] = [];
    const axis = (x: number, z: number) => { // nearest of the four streets (angles 0, 90, 180, 270): index and distance along it
      const dx = x - cx, dz = z - cz; let best = 0, bd = Infinity, along = 0;
      for (let k = 0; k < 4; k++) {
        const ux = Math.cos(k * Math.PI / 2), uz = Math.sin(k * Math.PI / 2), al = dx * ux + dz * uz, perp = Math.abs(-dx * uz + dz * ux);
        if (al > -2 && perp < bd) { bd = perp; best = k; along = al; }
      }
      return { k: best, along };
    };
    const onStreet = (k: number, along: number, side: number): [number, number] => { const ux = Math.cos(k * Math.PI / 2), uz = Math.sin(k * Math.PI / 2); return [cx + ux * along - uz * side, cz + uz * along + ux * side]; };
    const inPlaza = (q: [number, number]) => Math.hypot(q[0] - cx, q[1] - cz) < PLAZA_R;
    const A = axis(a[0], a[1]), B = axis(b[0], b[1]), side = (rnd(a[0] + b[1]) - 0.5) * 2 * STREET_W;
    if (!inPlaza(a)) { out.push(onStreet(A.k, Math.max(A.along, PLAZA_R), side)); out.push(onStreet(A.k, PLAZA_R, side)); }
    if (!inPlaza(a) || !inPlaza(b)) { // round the plaza's edge to the other street
      const a0 = inPlaza(a) ? Math.atan2(a[1] - cz, a[0] - cx) : A.k * Math.PI / 2, a1 = inPlaza(b) ? Math.atan2(b[1] - cz, b[0] - cx) : B.k * Math.PI / 2;
      let d = a1 - a0; d = Math.atan2(Math.sin(d), Math.cos(d));
      const steps = Math.ceil(Math.abs(d) / 0.5);
      for (let i = 1; i < steps; i++) { const ang = a0 + d * i / steps; out.push([cx + Math.cos(ang) * PLAZA_R, cz + Math.sin(ang) * PLAZA_R]); }
      if (!inPlaza(b)) { out.push(onStreet(B.k, PLAZA_R, side)); out.push(onStreet(B.k, Math.max(B.along, PLAZA_R), side)); }
    }
    out.push(b);
    return out;
  }
}
