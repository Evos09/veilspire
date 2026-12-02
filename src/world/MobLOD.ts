/**
 * Mob level of detail and frustum culling.
 * Author: Claude (roadmap step 6).
 *
 * Replaces the per-mob distance check that main.ts ran every frame. Each mob within its draw range gets one of three
 * levels, chosen with a little hysteresis:
 *  - LOD 0 (near): the full model with shadows, animated every frame.
 *  - LOD 1 (mid): the full model without shadows, animated every third frame.
 *  - LOD 2 (far): a low-poly proxy in the mob's own colours, built once and cached. Its position still follows the
 *    shared, deterministic path, but it is not animated.
 * Mobs outside the camera frustum are hidden and update only every CULLED_STRIDE frames (to keep their position
 * current for the frustum test), unless they are fighting or a body still falling, which always update. Their movement
 * is a pure function of world time (world/Mobs.js), so they are in the right place again when they come into view.
 */
import * as THREE from 'three';

/** Distance bands (m): [LOD0 -> LOD1, LOD1 -> LOD2]; mobs are drawn out to RANGE (bosses to BOSS_RANGE). */
export const LOD_BANDS = [75, 175] as const;
export const RANGE = 420, BOSS_RANGE = 900;
/** Hysteresis: a mob must move this much past a band edge before switching back. */
const HYST = 8;
/** Frames between animation updates at LOD 1. */
const MID_STRIDE = 2;
/** Frames between updates of an off-screen mob: often enough that its position (used by the frustum test) stays current. */
const CULLED_STRIDE = 10;
/** Extra culling radius (m) for how far a mob can move between those updates. */
const MOVE_MARGIN = 4;

/** The parts of world/Mobs.js's Mob that LOD needs. */
export interface MobLike {
  group: THREE.Group; model: THREE.Object3D; label: THREE.Object3D;
  boss: boolean; dead: boolean; gone: boolean; aggro: unknown; bodyH: number;
  /** Dead and done falling: nothing moves until it starts to go (Mob.updateDead). */
  still?: boolean;
  /** Going (the crumble, world/MobDeath.ts): no shadow, the shadow pass would draw it whole. */
  noShadow?: boolean;
  /** The sword a beast-folk mob carries (left out of the proxy's colour). */
  weapon?: THREE.Object3D | null;
  update(t: number, dt: number): unknown;
}

interface LODInfo { level: number; proxy: THREE.Mesh | null; proxyFor: THREE.Object3D | null; meshes: THREE.Mesh[]; meshesFor: THREE.Object3D | null; acc: number; frame: number; phase: number; dead: boolean; dark: boolean }

const proxyGeo = new THREE.IcosahedronGeometry(1, 1);

/** Take a hidden object out of its parent (remembered) and put it back when shown: cheaper than `visible` for rigs. */
export function attach(o: THREE.Object3D, on: boolean) {
  if (on) { if (!o.parent && o.userData.home) o.userData.home.add(o); }
  else if (o.parent) { o.userData.home = o.parent; o.removeFromParent(); }
}

export class MobLOD {
  private frustum = new THREE.Frustum();
  private m4 = new THREE.Matrix4();
  private sphere = new THREE.Sphere();
  private info = new WeakMap<MobLike, LODInfo>();
  private count = 0;
  /** Mobs drawn whatever their distance, while the shaders are warmed at load (main.ts warmShaders). */
  pin: Set<MobLike> | null = null;
  /** Counts from the last update, for play-tests: mobs per level, hidden by the frustum, and updated. */
  stats = { lod0: 0, lod1: 0, lod2: 0, culled: 0, updated: 0 };

  /**
   * Choose each mob's level, show / hide it and run its update when needed. Call once per frame.
   * @param mobs all mobs (spawnMobs().mobs)
   * @param camera the view camera (its matrices must be current)
   * @param t shared world time
   * @param dt frame time (s)
   */
  update(mobs: MobLike[], camera: THREE.Camera, t: number, dt: number) {
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const cam = camera.position, s = this.stats;
    s.lod0 = s.lod1 = s.lod2 = s.culled = s.updated = 0;
    for (const m of mobs) {
      const I = this.infoOf(m), d = m.group.position.distanceTo(cam);
      const near = d < (m.boss ? BOSS_RANGE : RANGE);
      const k = m.group.scale.x;
      this.sphere.center.copy(m.group.position); this.sphere.center.y += m.bodyH * k * 0.5; this.sphere.radius = Math.max(1.5, m.bodyH * k * 1.2) + MOVE_MARGIN;
      const inView = this.pin?.has(m) || (near && this.frustum.intersectsSphere(this.sphere));
      m.group.visible = inView && !m.gone;
      attach(m.group, m.group.visible); // hidden mobs leave the scene graph: the per-frame matrix pass skips their bones
      m.label.visible = !m.dead && d < (m.boss ? 160 : 55) && d > 4.5; // (not right beside the camera: a nameplate 4 m wide filled the screen when a hare ran past)
      if (!near) continue;
      I.acc += dt; // time since this mob's last update, so a skipped mob catches up in one step
      if (!inView && !m.aggro && (!m.dead || m.still || m.gone)) { // off screen and not fighting (nor falling): only keep its position (a body: its timer) current, staggered per mob
        s.culled++;
        if (I.frame++ === 0 || (I.frame + I.phase) % CULLED_STRIDE === 0) { m.update(t, I.acc); I.acc = 0; s.updated++; } // first sight too
        continue;
      } // (a body still falling always updates)
      // level with hysteresis; fighting mobs are never proxies (their attack poses matter)
      let level = this.pin?.has(m) ? 0 : d < LOD_BANDS[0] ? 0 : d < LOD_BANDS[1] ? 1 : 2; // (pinned at load: the real model and its shadow, or the shadow's shader waits for the first mob to come near)
      if (level > I.level && d < LOD_BANDS[I.level] + HYST) level = I.level;
      if (m.aggro && level === 2) level = 1;
      if (level !== I.level || I.meshesFor !== m.model || I.dead !== m.dead || I.dark !== !!m.noShadow) this.setLevel(m, I, level);
      s[level === 0 ? 'lod0' : level === 1 ? 'lod1' : 'lod2']++;
      if (level === 1 && !m.aggro && !(m.dead && !m.still) && ++I.frame % MID_STRIDE) continue; // animate mid-range mobs every third frame (not a falling body)
      m.update(t, I.acc); I.acc = 0; s.updated++;
    }
  }

  /** Current level of one mob (0-2), for play-tests. */
  levelOf(m: MobLike) { return this.info.get(m)?.level ?? 0; }

  private infoOf(m: MobLike): LODInfo {
    let I = this.info.get(m);
    if (!I) { I = { level: 0, proxy: null, proxyFor: null, meshes: [], meshesFor: null, acc: 0, frame: 0, phase: this.count++ % CULLED_STRIDE, dead: false, dark: false }; this.info.set(m, I); }
    return I;
  }

  /** Apply a level: shadows on the model at LOD 0 only (none while it crumbles), the proxy instead of the model at LOD 2 (a body that far: nothing). */
  private setLevel(m: MobLike, I: LODInfo, level: number) {
    I.level = level; I.dead = m.dead; I.dark = !!m.noShadow;
    if (I.meshesFor !== m.model) { // the procedural body can be swapped for a GLB model after loading
      I.meshes = []; m.model.traverse(o => { if ((o as THREE.Mesh).isMesh && o.castShadow) I.meshes.push(o as THREE.Mesh); });
      I.meshesFor = m.model;
    }
    for (const o of I.meshes) o.castShadow = level === 0 && !I.dark;
    if (level === 2 && !m.dead && I.proxyFor !== m.model) this.buildProxy(m, I);
    m.model.visible = level < 2;
    if (I.proxy) I.proxy.visible = level === 2 && !m.dead; // (a blob standing where a body lies read as a monster still on its feet)
  }

  /** A squashed icosphere filling the model's bounds, in the body's average colour. */
  private buildProxy(m: MobLike, I: LODInfo) {
    if (I.proxy) { I.proxy.removeFromParent(); (I.proxy.material as THREE.Material).dispose(); }
    const vis = m.model.visible; m.model.visible = true;
    m.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(m.model);
    m.model.visible = vis;
    box.applyMatrix4(this.m4.copy(m.group.matrixWorld).invert()); // into the group's own frame
    // The vertex-weighted average of the body's colours: the beasts paint theirs into vertex colours on white materials,
    // and a carried sword has more parts than the body, so "the most common material colour" drew white or steel blobs
    const skip = new Set<THREE.Object3D>(); m.weapon?.traverse(o => { skip.add(o); });
    const sum = new THREE.Color(0, 0, 0), c = new THREE.Color(), avg = new THREE.Color(); let w = 0;
    m.model.traverse(o => {
      const mesh = o as THREE.Mesh, mat = mesh.material as THREE.MeshStandardMaterial | undefined;
      if (!mesh.isMesh || !mat?.color || skip.has(o)) return;
      const pos = mesh.geometry.getAttribute('position'), col = mat.vertexColors ? mesh.geometry.getAttribute('color') : null;
      if (!pos) return;
      if (col) { // average of up to ~256 sampled vertices, tinted by the material colour
        const step = Math.max(1, Math.floor(col.count / 256)); let k = 0; avg.setRGB(0, 0, 0);
        for (let i = 0; i < col.count; i += step, k++) { avg.r += col.getX(i); avg.g += col.getY(i); avg.b += col.getZ(i); }
        c.copy(avg.multiplyScalar(1 / Math.max(1, k))).multiply(mat.color);
      } else c.copy(mat.color);
      sum.add(c.multiplyScalar(pos.count)); w += pos.count;
    });
    const best = w ? sum.multiplyScalar(1 / w) : new THREE.Color('#808080');
    const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
    const p = new THREE.Mesh(proxyGeo, new THREE.MeshLambertMaterial({ color: best }));
    p.scale.set(Math.max(size.x, 0.1) / 2, Math.max(size.y, 0.1) / 2, Math.max(size.z, 0.1) / 2); p.position.copy(ctr);
    p.name = 'mobProxy'; p.userData.mob = m;
    m.group.add(p); I.proxy = p; I.proxyFor = m.model;
  }
}
