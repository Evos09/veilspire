/**
 * Loot you can see, for things that go straight into the bag (a chest opening, a fish caught: world/Discovery.ts,
 * world/Fishing.ts): each item bursts out as its 3D model, tumbles, bounces on the ground, then flies into the player
 * and is gone with a small chime. The items are already in the bag; this is the show. (A monster's drops are different:
 * they stay on the ground until picked up, world/GroundItems.ts.)
 * The models are GroundItems' shared ones (one prototype per item, clones share its geometry and materials).
 * Author: Claude.
 */
import * as THREE from 'three';
import { groundModel } from '../world/GroundItems.js';
import { ITEMS } from '../data/items.js';

interface Land { heightAt(x: number, z: number): number }
type Drop = { o: THREE.Object3D; v: THREE.Vector3; spin: THREE.Vector3; t: number; flying: boolean };

const SIZE = 1.3, FLY_AFTER = 1.1, GRAVITY = 16, REST = 0.25; // scale of the ground model (about 0.55 m across); s on the ground before flying to you; m/s²; m: its centre above the ground

export class LootFx {
  private drops: Drop[] = [];
  private scene: THREE.Scene;
  private land: Land;
  private player: { pos: THREE.Vector3 };
  private chime?: () => void;

  constructor(scene: THREE.Scene, land: Land, player: { pos: THREE.Vector3 }, chime?: () => void) {
    this.scene = scene; this.land = land; this.player = player; this.chime = chime;
  }

  /** Burst these items (ids) out of a point. */
  spawn(at: THREE.Vector3, ids: string[]) {
    const shown = ids.filter(id => id in ITEMS).slice(0, 8);
    shown.forEach((id, i) => {
      const holder = groundModel(id);
      holder.scale.setScalar(SIZE); holder.position.copy(at); holder.position.y += 1;
      const a = (i / shown.length) * Math.PI * 2 + Math.random() * 0.6, s = 2 + Math.random() * 1.5;
      this.scene.add(holder);
      this.drops.push({ o: holder, v: new THREE.Vector3(Math.cos(a) * s, 5 + Math.random() * 2, Math.sin(a) * s),
        spin: new THREE.Vector3(Math.random() * 6, Math.random() * 8, Math.random() * 6), t: -i * 0.06, flying: false });
    });
  }

  update(dt: number) {
    const P = this.player.pos;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i], o = d.o; d.t += dt;
      if (d.t < 0) continue;
      if (!d.flying && d.t > FLY_AFTER) d.flying = true;
      if (d.flying) { // home in on the player's chest, speeding up
        _to.set(P.x, P.y + 1.1, P.z).sub(o.position); const dist = _to.length();
        if (dist < 0.5) { o.removeFromParent(); this.drops.splice(i, 1); this.chime?.(); continue; }
        o.position.addScaledVector(_to.normalize(), Math.min(dist, (8 + (d.t - FLY_AFTER) * 30) * dt));
        o.scale.setScalar(SIZE * Math.max(0.35, Math.min(1, dist / 3)));
      } else { // tumble out and bounce
        d.v.y -= GRAVITY * dt; o.position.addScaledVector(d.v, dt);
        const g = this.land.heightAt(o.position.x, o.position.z) + REST;
        if (o.position.y < g) { o.position.y = g; d.v.y = Math.abs(d.v.y) * 0.35; d.v.x *= 0.6; d.v.z *= 0.6; d.spin.multiplyScalar(0.6); }
      }
      o.rotation.x += d.spin.x * dt; o.rotation.y += d.spin.y * dt; o.rotation.z += d.spin.z * dt;
    }
  }
}
const _to = new THREE.Vector3();
