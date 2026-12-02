/**
 * BotW-style destructible environment props: wooden crates, oak barrels, and clay ceramic pots
 * across enemy camps, harbours, and ancient ruins.
 *
 * Swinging a weapon or loosing an arrow into a breakable shatters it into tumbling 3D physics
 * splinters/shards (one shared pooled InstancedMesh, zero per-frame allocations) and bursts
 * real loot (mon, arrows, healing herbs, onigiri, wild mushrooms) via GroundItems.
 */
import * as THREE from 'three';

export type BreakableKind = 'crate' | 'barrel' | 'pot';

interface BreakableEntry {
  kind: BreakableKind;
  mesh: THREE.Object3D;
  x: number;
  y: number;
  z: number;
  r: number;
  broken: boolean;
}

interface Shard {
  on: boolean;
  life: number;
  maxLife: number;
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; rz: number;
  wx: number; wy: number; wz: number;
  sx: number; sy: number; sz: number;
}

const MAX_SHARDS = 160;
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const _hide = new THREE.Matrix4().makeScale(0, 0, 0);

const LOOT_TABLE: Record<BreakableKind, [string, number, number][]> = {
  // [itemId, minCount, maxCount]
  crate: [
    ['arrows', 3, 6],
    ['mon', 8, 22],
    ['onigiri', 1, 1],
    ['healing_herb', 1, 2],
  ],
  barrel: [
    ['mon', 10, 28],
    ['arrows', 2, 5],
    ['wild_mushroom', 1, 2],
    ['onigiri', 1, 1],
  ],
  pot: [
    ['mon', 12, 35],
    ['healing_herb', 1, 2],
    ['arrows', 2, 4],
    ['herbal_salve', 1, 1],
  ],
};

export interface BreakablesHost {
  scene: THREE.Scene;
  land: { heightAt(x: number, z: number): number };
  burst(at: THREE.Vector3, drops: [string, number][], spread?: number): void;
}

export class Breakables {
  private host: BreakablesHost;
  private items: BreakableEntry[] = [];
  private shards: Shard[];
  private mesh: THREE.InstancedMesh;
  private cursor = 0;
  private activeCount = 0;

  constructor(host: BreakablesHost) {
    this.host = host;
    const geo = new THREE.BoxGeometry(0.28, 0.06, 0.14);
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_SHARDS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    this.mesh.name = 'breakableShards';
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.mesh.setMatrixAt(i, _hide);
      this.mesh.setColorAt(i, _c.set('#8c6642'));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    host.scene.add(this.mesh);

    this.shards = Array.from({ length: MAX_SHARDS }, () => ({
      on: false, life: 0, maxLife: 1.4,
      px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
      rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0,
      sx: 1, sy: 1, sz: 1,
    }));
  }

  /** Register a placed 3D crate, barrel, or clay pot as destructible. */
  register(kind: BreakableKind, mesh: THREE.Object3D, x: number, y: number, z: number, r = 0.72) {
    this.items.push({ kind, mesh, x, y, z, r, broken: false });
  }

  /** Test a weapon swing or arrow impact area against intact breakables. Returns the broken kind or null. */
  hitArea(x: number, y: number, z: number, r: number, dirX = 0, dirZ = 0): BreakableKind | null {
    let hitKind: BreakableKind | null = null;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it.broken || !it.mesh.visible) continue;
      const dx = it.x - x, dz = it.z - z;
      const rad = r + it.r;
      if (dx * dx + dz * dz > rad * rad) continue;
      if (Math.abs(it.y + 0.5 - y) > 2.4) continue;
      this.shatter(it, dirX, dirZ);
      hitKind ??= it.kind;
    }
    return hitKind;
  }

  private shatter(it: BreakableEntry, dirX: number, dirZ: number) {
    it.broken = true;
    it.mesh.visible = false;
    const isPot = it.kind === 'pot';
    const baseHex = isPot ? '#a85a3a' : it.kind === 'barrel' ? '#6d4a2b' : '#967048';
    const n = isPot ? 12 : 14;
    for (let k = 0; k < n; k++) {
      const idx = this.cursor = (this.cursor + 1) % MAX_SHARDS;
      const sh = this.shards[idx];
      if (!sh.on) this.activeCount++;
      sh.on = true;
      sh.life = 0;
      sh.maxLife = 1.25 + Math.random() * 0.55;
      const a = (k / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      const spd = 2.4 + Math.random() * 3.8;
      sh.px = it.x + Math.cos(a) * 0.25;
      sh.py = it.y + 0.35 + Math.random() * 0.45;
      sh.pz = it.z + Math.sin(a) * 0.25;
      sh.vx = Math.cos(a) * spd + dirX * 2.2;
      sh.vy = 3.2 + Math.random() * 3.6;
      sh.vz = Math.sin(a) * spd + dirZ * 2.2;
      sh.rx = Math.random() * 6; sh.ry = Math.random() * 6; sh.rz = Math.random() * 6;
      sh.wx = (Math.random() - 0.5) * 14; sh.wy = (Math.random() - 0.5) * 14; sh.wz = (Math.random() - 0.5) * 14;
      sh.sx = isPot ? 0.65 + Math.random() * 0.6 : 0.85 + Math.random() * 1.1;
      sh.sy = isPot ? 0.7 + Math.random() * 0.5 : 0.55 + Math.random() * 0.45;
      sh.sz = isPot ? 0.7 + Math.random() * 0.6 : 0.6 + Math.random() * 0.7;
      _c.set(baseHex).offsetHSL(0, 0, (Math.random() - 0.5) * 0.14);
      this.mesh.setColorAt(idx, _c);
    }
    this.mesh.visible = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    // Burst BotW-style loot from the smashed container
    const table = LOOT_TABLE[it.kind];
    const pick = table[Math.floor(Math.random() * table.length)];
    const count = pick[1] + Math.floor(Math.random() * (pick[2] - pick[1] + 1));
    const drops: [string, number][] = [[pick[0], count]];
    if (Math.random() < 0.38) {
      const bonus = table[Math.floor(Math.random() * table.length)];
      if (bonus[0] !== pick[0]) drops.push([bonus[0], bonus[1]]);
    }
    this.host.burst(_p.set(it.x, it.y + 0.45, it.z), drops, 0.7);
  }

  update(dt: number) {
    if (this.activeCount <= 0) return;
    let dirty = false;
    for (let i = 0; i < MAX_SHARDS; i++) {
      const sh = this.shards[i];
      if (!sh.on) continue;
      dirty = true;
      sh.life += dt;
      if (sh.life >= sh.maxLife) {
        sh.on = false;
        this.activeCount--;
        this.mesh.setMatrixAt(i, _hide);
        continue;
      }
      sh.vy -= 18 * dt;
      sh.px += sh.vx * dt;
      sh.py += sh.vy * dt;
      sh.pz += sh.vz * dt;
      const g = this.host.land.heightAt(sh.px, sh.pz) + 0.04;
      if (sh.py < g) {
        sh.py = g;
        sh.vy = Math.abs(sh.vy) > 1.4 ? -sh.vy * 0.34 : 0;
        sh.vx *= 0.62; sh.vz *= 0.62;
        sh.wx *= 0.5; sh.wy *= 0.5; sh.wz *= 0.5;
      }
      sh.rx += sh.wx * dt; sh.ry += sh.wy * dt; sh.rz += sh.wz * dt;
      const fade = sh.life > sh.maxLife * 0.65 ? Math.max(0.01, 1 - (sh.life - sh.maxLife * 0.65) / (sh.maxLife * 0.35)) : 1;
      _p.set(sh.px, sh.py, sh.pz);
      _q.setFromEuler(_e.set(sh.rx, sh.ry, sh.rz));
      _s.set(sh.sx * fade, sh.sy * fade, sh.sz * fade);
      this.mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
    if (this.activeCount <= 0) this.mesh.visible = false;
  }
}
