/**
 * Fast travel between waypoints at every town, the Waking Spire and every shrine (host.extra).
 * Author: Claude (roadmap step 13, optional).
 *
 * A waypoint is discovered by walking into it (a town's walls, or within 45 m of the Spire). Discovered waypoints are
 * saved in localStorage under `veil.travel` and drawn on the maps. Clicking one on the M map travels there after a
 * short fade. Travel is refused while fighting (a mob is chasing you, or you fought in the last few seconds),
 * while inside a building, or while dead. The starting town is always known.
 */
import { TOWNS, SPAWN } from '../data/world.js';

export interface Waypoint { id: string; name: string; p: [number, number]; r: number }

export interface TravelHost {
  player: any; // pos, dead, spawn(x, z)
  combat: any; // clock, lastFight, mobs
  interiors: any; // room (null outside)
  toast(text: string, color?: string): void;
  /** More waypoints (shrines: discovered by walking into them, like the towns). */
  extra?: Waypoint[];
}

export const STORAGE_KEY = 'veil.travel';

export class FastTravel {
  readonly nodes: Waypoint[];
  private found = new Set<string>();
  private host: TravelHost;
  private t = 0;
  private fade: HTMLElement;

  constructor(host: TravelHost) {
    this.host = host;
    const towns = TOWNS as unknown as { id?: string; name: string; p: [number, number]; r: number }[];
    this.nodes = [...towns.map((t, i) => ({ id: t.id ?? `town${i}`, name: t.name, p: t.p, r: t.r })),
      ...(host.extra ?? [])];
    try { for (const id of JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')) this.found.add(String(id)); } catch { /* none saved */ }
    const start = this.nodes.find(n => n.p[0] === SPAWN!.p[0] && n.p[1] === SPAWN!.p[1]); if (start) this.found.add(start.id);
    this.fade = document.createElement('div'); this.fade.id = 'travelFade'; document.body.append(this.fade);
  }

  /** Whether a waypoint has been discovered. */
  known(id: string) { return this.found.has(id); }

  /** Discover waypoints the player reaches. Call every frame (checks twice a second). */
  update(dt: number) {
    if ((this.t -= dt) > 0) return; this.t = 0.5;
    const P = this.host.player.pos;
    for (const n of this.nodes) {
      if (this.found.has(n.id) || Math.hypot(P.x - n.p[0], P.z - n.p[1]) > n.r) continue;
      this.found.add(n.id); this.save();
      this.host.toast(`Waypoint discovered: ${n.name}`, '#e8c26a');
    }
  }

  /** Why travel is not possible right now, or null when it is. */
  blocked(): string | null {
    const H = this.host;
    if (H.player.dead) return 'You cannot travel while down';
    if (H.interiors?.room) return 'Step outside first';
    if (H.combat.mobs.some((m: any) => m.aggro && !m.dead) || H.combat.clock - H.combat.lastFight < 4) return 'You cannot travel during a fight';
    return null;
  }

  /**
   * Travel to a discovered waypoint (fade out, move, fade in).
   * @returns true if travel started
   */
  travel(id: string): boolean {
    const n = this.nodes.find(x => x.id === id);
    if (!n || !this.found.has(id)) return false;
    const why = this.blocked(); if (why) { this.host.toast(why, '#e0a060'); return false; }
    this.fade.classList.add('show');
    this.host.player.mount?.dismount(true); // the horse stays behind (whistle for it)
    setTimeout(() => {
      const P = this.host.player, off = n.id.startsWith('shrine') ? 0 : 6; // just inside the town plaza / by the shrine's torii
      if (n.id.startsWith('shrine')) P.spawn(n.p[0], n.p[1] + 11); else P.spawn(n.p[0] + off, n.p[1] + off * 1.6);
      this.host.toast(`Travelled to ${n.name}`, '#e8c26a');
      setTimeout(() => this.fade.classList.remove('show'), 250);
    }, 450);
    return true;
  }

  /** Nearest discovered waypoint to a world point within `radius` metres, for map clicks. */
  pick(x: number, z: number, radius: number): Waypoint | null {
    let best: Waypoint | null = null, bd = radius;
    for (const n of this.nodes) { const d = Math.hypot(x - n.p[0], z - n.p[1]); if (d < bd && this.found.has(n.id)) { bd = d; best = n; } }
    return best;
  }

  private save() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...this.found])); } catch { /* storage blocked */ } }
}
