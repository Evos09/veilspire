/**
 * The Pale on the land (docs/STORY.md): where a Warden is still bound, its region is washed out, cooler and flatter;
 * where it is free, the region is in full colour. Drives render/Post.ts uPale (0 full colour .. 1 fully pale) and
 * uPaleRegions[10] (Section 6.1 Regional Saturation & Ecological Restoration).
 * Author: Claude.
 */
import * as THREE from 'three';
import { BOSS_SITES } from '../data/world.js';
import { addRim } from './Rim.js';

interface Land {
  regionAt(x: number, z: number): { id: string } | null;
  heightAt?(x: number, z: number): number;
  riverDepthAt?(x: number, z: number): number;
}

const RINGS: [number, number, number][] = [[0, 1, 2], [60, 6, 1], [130, 6, 0.5]]; // radius m, samples, weight each
const FLOOD_S = 4; // seconds for a freed region's colour to come back
const RESTORATION_RADIUS = 1200.0; // Section 6.1.1: 1,200m radius around each freed Warden's boss site

const PETAL_COUNT = 160;
const TROUT_COUNT = 24;
const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _euler = new THREE.Euler();

export class Pale {
  private colour = new Map<string, number>(); // region id -> 0 bound .. 1 free
  private target = 0;
  private t = 0;
  private clock = 0;
  /** The current Pale where you stand (0..1). */
  value = 0;
  /** Uniform array uPaleRegions[10]: xy = boss site center, z = freed factor (0..1), w = 1,200m radius. */
  regionsUniform: THREE.Vector4[] = [];
  /** Region count active in uPaleRegions[10]. */
  regionCount = 0;
  /** Birdsong audio restoration factor (0 = silent under the Pale, 1 = restored vibrant birdsong). */
  birdsongGain = 0;

  // Ecological Restoration meshes (Section 6.1.2)
  private petalMesh: THREE.InstancedMesh | null = null;
  private troutMesh: THREE.InstancedMesh | null = null;
  private deadThornMesh: THREE.InstancedMesh | null = null;
  private deadThornSites: { x: number; y: number; z: number; region: string; scale: number; yaw: number }[] = [];
  private petalSeeds: { ox: number; oy: number; oz: number; phase: number; speed: number }[] = [];
  private troutSeeds: { angle: number; radius: number; speed: number; phase: number }[] = [];

  /**
   * @param land world/Land.js
   * @param freed the freed Wardens (inv.story.freed), read live
   */
  constructor(private land: Land, private freed: () => string[]) {
    const F = freed();
    for (let i = 0; i < 10; i++) {
      const b = BOSS_SITES[i];
      if (b) {
        const isFreed = F.includes(b.warden) ? 1 : 0;
        this.colour.set(b.region, isFreed);
        this.regionsUniform.push(new THREE.Vector4(b.p[0], b.p[1], isFreed, RESTORATION_RADIUS));
      } else {
        this.regionsUniform.push(new THREE.Vector4(0, 0, 1, RESTORATION_RADIUS));
      }
    }
    this.regionCount = Math.min(10, BOSS_SITES.length);
  }

  /** Query restoration factor (0 = bound Pale, 1 = liberated watercolor) at world (x, z). */
  restorationAt(x: number, z: number): number {
    const reg = this.land.regionAt(x, z);
    if (!reg) return 1;
    return this.colour.get(reg.id) ?? 1;
  }

  /**
   * Section 6.1.2: Attach ecological restoration visuals to the scene:
   * - Dead thorn flora in bound regions (despawned as regions are liberated)
   * - Drifting cherry blossom petals in liberated regions
   * - River trout schools in shallow rivers/ponds of liberated regions
   */
  attachEcology(scene: THREE.Scene) {
    if (this.petalMesh) return;

    // 1. Drifting Cherry Blossom Petals
    const petalGeo = new THREE.CircleGeometry(0.05, 6).scale(1, 0.62, 1); // (an oval: a rectangle read as a scrap of paper once one drifted near the camera)
    const petalMat = new THREE.MeshBasicMaterial({
      color: '#ffb7c5',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    this.petalMesh = new THREE.InstancedMesh(petalGeo, petalMat, PETAL_COUNT);
    this.petalMesh.frustumCulled = false;
    this.petalMesh.name = 'pale:cherry_petals';
    scene.add(this.petalMesh);

    for (let i = 0; i < PETAL_COUNT; i++) {
      this.petalSeeds.push({
        ox: (Math.random() - 0.5) * 44,
        oy: Math.random() * 14,
        oz: (Math.random() - 0.5) * 44,
        phase: Math.random() * Math.PI * 2,
        speed: 0.7 + Math.random() * 0.8,
      });
    }

    // 2. River Trout Schools
    const troutGeo = new THREE.ConeGeometry(0.065, 0.34, 6);
    troutGeo.rotateX(Math.PI / 2);
    const troutMat = new THREE.MeshStandardMaterial({
      color: '#8ca8b8',
      roughness: 0.25,
      metalness: 0.55,
    });
    addRim(troutMat);
    this.troutMesh = new THREE.InstancedMesh(troutGeo, troutMat, TROUT_COUNT);
    this.troutMesh.frustumCulled = false;
    this.troutMesh.name = 'pale:river_trout';
    scene.add(this.troutMesh);

    for (let i = 0; i < TROUT_COUNT; i++) {
      this.troutSeeds.push({
        angle: (i / TROUT_COUNT) * Math.PI * 2,
        radius: 1.8 + (i % 5) * 1.4,
        speed: 0.9 + (i % 4) * 0.25,
        phase: i * 0.8,
      });
    }

    // 3. Dead Thorn Flora clusters around bound regions (despawned when liberated)
    const thornGeo = new THREE.ConeGeometry(0.45, 2.2, 5);
    thornGeo.translate(0, 1.0, 0);
    const thornMat = new THREE.MeshStandardMaterial({
      color: '#282226',
      roughness: 0.92,
    });
    addRim(thornMat);

    for (const b of BOSS_SITES) {
      for (let k = 0; k < 12; k++) {
        const ang = (k / 12) * Math.PI * 2 + (b.p[0] * 0.01);
        const rad = 18 + (k % 4) * 28;
        const tx = b.p[0] + Math.cos(ang) * rad;
        const tz = b.p[1] + Math.sin(ang) * rad;
        const ty = this.land.heightAt ? this.land.heightAt(tx, tz) : 0;
        if (ty > 0.5) {
          this.deadThornSites.push({
            x: tx,
            y: ty,
            z: tz,
            region: b.region,
            scale: 0.7 + (k % 3) * 0.35,
            yaw: ang * 1.7,
          });
        }
      }
    }

    if (this.deadThornSites.length > 0) {
      this.deadThornMesh = new THREE.InstancedMesh(thornGeo, thornMat, this.deadThornSites.length);
      this.deadThornMesh.castShadow = true;
      this.deadThornMesh.receiveShadow = true;
      this.deadThornMesh.frustumCulled = false;
      this.deadThornMesh.name = 'pale:dead_thorns';
      scene.add(this.deadThornMesh);
      this.updateThornInstances();
    }
  }

  private updateThornInstances() {
    if (!this.deadThornMesh) return;
    for (let i = 0; i < this.deadThornSites.length; i++) {
      const s = this.deadThornSites[i];
      const freedVal = this.colour.get(s.region) ?? 0;
      // Despawn dead thorn flora as region restoration approaches 1
      const thornScale = s.scale * Math.max(0, 1 - freedVal * 1.15);
      _pos.set(s.x, s.y, s.z);
      _euler.set(0.15, s.yaw, -0.12);
      _quat.setFromEuler(_euler);
      _scale.setScalar(thornScale);
      _mat.compose(_pos, _quat, _scale);
      this.deadThornMesh.setMatrixAt(i, _mat);
    }
    this.deadThornMesh.instanceMatrix.needsUpdate = true;
  }

  /** Per frame (while playing); returns the Pale at (x, z). */
  update(dt: number, x: number, z: number) {
    this.clock += dt;
    const F = this.freed();
    let moving = false;
    for (let i = 0; i < BOSS_SITES.length; i++) {
      const b = BOSS_SITES[i];
      const want = F.includes(b.warden) ? 1 : 0;
      const c = this.colour.get(b.region)!;
      if (c !== want) {
        const next = c + Math.sign(want - c) * Math.min(Math.abs(want - c), dt / FLOOD_S);
        this.colour.set(b.region, next);
        if (i < 10) this.regionsUniform[i].z = next;
        moving = true;
      } else if (i < 10) {
        this.regionsUniform[i].z = c;
      }
    }
    if (moving) this.updateThornInstances();

    if ((this.t -= dt) <= 0 || moving) {
      this.t = 0.15;
      let sum = 0;
      let w = 0;
      for (const [r, n, k] of RINGS) {
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + r * 0.01;
          const reg = this.land.regionAt(x + Math.cos(a) * r, z + Math.sin(a) * r);
          sum += k * (reg ? 1 - (this.colour.get(reg.id) ?? 1) : 0);
          w += k;
        }
      }
      this.target = sum / w;
    }
    this.value += (this.target - this.value) * Math.min(1, dt * (moving ? 6 : 2.5));
    const restoration = 1.0 - this.value;
    this.birdsongGain = THREE.MathUtils.smoothstep(restoration, 0.2, 0.85);

    this.updateEcologyVisuals(x, z, restoration);
    return this.value;
  }

  private updateEcologyVisuals(px: number, pz: number, restoration: number) {
    if (!this.petalMesh || !this.troutMesh) return;

    const showEco = restoration > 0.3;
    this.petalMesh.visible = showEco;
    this.troutMesh.visible = showEco;
    if (!showEco) return;

    const baseH = this.land.heightAt ? this.land.heightAt(px, pz) : 0;
    const petalScale = THREE.MathUtils.smoothstep(restoration, 0.3, 0.75);

    // Update drifting cherry blossom petals around player
    for (let i = 0; i < PETAL_COUNT; i++) {
      const p = this.petalSeeds[i];
      const t = this.clock * p.speed + p.phase;
      const wx = px + ((p.ox + Math.sin(t * 0.7) * 4.5 + this.clock * 1.8) % 44) - 22;
      const wz = pz + ((p.oz + Math.cos(t * 0.6) * 4.5 + this.clock * 0.9) % 44) - 22;
      const wy = Math.max(baseH + 0.3, baseH + 12.0 - ((p.oy + this.clock * 1.1 * p.speed) % 12.0));
      _pos.set(wx, wy, wz);
      _euler.set(t * 1.9, t * 1.3, Math.sin(t * 2.4) * 0.8);
      _quat.setFromEuler(_euler);
      _scale.setScalar(petalScale);
      _mat.compose(_pos, _quat, _scale);
      this.petalMesh.setMatrixAt(i, _mat);
    }
    this.petalMesh.instanceMatrix.needsUpdate = true;

    // Update river trout schools in nearby water
    for (let i = 0; i < TROUT_COUNT; i++) {
      const tr = this.troutSeeds[i];
      const ang = tr.angle + this.clock * tr.speed * 0.45;
      const tx = px + Math.cos(ang) * (tr.radius + 8.0);
      const tz = pz + Math.sin(ang) * (tr.radius + 8.0);
      const th = this.land.heightAt ? this.land.heightAt(tx, tz) : 0;
      const rDepth = this.land.riverDepthAt ? this.land.riverDepthAt(tx, tz) : 0;
      const inWater = th < -0.25 || rDepth > 0.18;
      if (inWater) {
        const wy = rDepth > 0.18 ? th - 0.15 : -0.35;
        _pos.set(tx, wy, tz);
        const tangentYaw = ang + Math.PI / 2 + Math.sin(this.clock * 8 + tr.phase) * 0.14;
        _euler.set(0, tangentYaw, 0);
        _quat.setFromEuler(_euler);
        _scale.setScalar(petalScale);
      } else {
        _pos.set(tx, -500, tz);
        _scale.setScalar(0);
      }
      _mat.compose(_pos, _quat, _scale);
      this.troutMesh.setMatrixAt(i, _mat);
    }
    this.troutMesh.instanceMatrix.needsUpdate = true;
  }
}
