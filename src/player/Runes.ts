import * as THREE from 'three';
import { ChemistryEngine, ElementalEntity } from '../world/Chemistry.js';
import { addRim } from '../render/Rim.js';
import { createInvertedHullOutline } from '../world/Assets.js';
import { mixer } from '../audio/Mixer.js';

// ============================================================================
// SECTION 2.2: RUNE SYSTEM (MAGNESIS, KINETIC STASIS, CRYONIS, REMOTE SPIRIT BOMBS)
// ============================================================================

export type RuneKind = 'magnesis' | 'stasis' | 'cryonis' | 'bomb_sphere' | 'bomb_cube';

export interface CryonisPillar {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  currentHeight: number;
  targetHeight: number; // 4.5m
  halfWidth: number;    // 1.25m (2.5m x 2.5m x 4.5m)
  climbable: true;
  ledgeGrab: true;
}

export interface StasisEntry {
  entity: ElementalEntity;
  savedPos: THREE.Vector3;
  timeRemaining: number; // t_stasis in [4s, 10s]
  jTotal: THREE.Vector3; // J_total = sum F_i dt
  arrowHelper: THREE.ArrowHelper;
  chainsMesh: THREE.Mesh;
}

export interface SpiritBombState {
  shape: 'sphere' | 'cube';
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  mesh: THREE.Mesh;
  rollingMu: number; // 0.08 for sphere, planted for cube
}

// Magnesis spring-damper constants:
// F_mag = -k_p (P_obj - T) - k_d V_obj
const MAG_KP = 145.0;
const MAG_KD = 24.0;

// Bomb blast parameters:
// F(r) = F_0 (1 - r / R_max)^2
const BOMB_F0 = 680.0;
const BOMB_R_MAX = 7.5;
const BOMB_DAMAGE = 95.0;

const _rayDir = new THREE.Vector3();
const _targetPt = new THREE.Vector3();
const _slopeNormal = new THREE.Vector3();
const _fMag = new THREE.Vector3();

export class RuneSystem {
  scene: THREE.Scene;
  land: any;
  chemistry: ChemistryEngine;
  activeRune: RuneKind = 'magnesis';

  // 1. Magnesis state
  magnesisTarget: ElementalEntity | null = null;
  magnesisDist = 6.0;
  private magnesisBeam: THREE.Line;

  // 2. Kinetic Stasis state
  stasisTarget: StasisEntry | null = null;

  // 3. Cryonis pillars (maximum 3 concurrent active pillars, 2.5m x 2.5m x 4.5m)
  cryonisPillars: CryonisPillar[] = [];
  private cryonisMat: THREE.MeshStandardMaterial;

  // 4. Remote Spirit Bombs (Spherical & Cubic)
  spiritBomb: SpiritBombState | null = null;
  private bombExplosionMesh: THREE.Mesh;
  private bombExplosionTimer = 0;

  private group: THREE.Group;
  private chainMat = new THREE.MeshBasicMaterial({ color: '#ffdf38', transparent: true, opacity: 0.78 });
  private bombMat = new THREE.MeshStandardMaterial({ color: '#206898', emissive: '#38c0ff', emissiveIntensity: 0.75, roughness: 0.25, metalness: 0.6 });

  constructor(scene: THREE.Scene, land: any, chemistry: ChemistryEngine) {
    this.scene = scene;
    this.land = land;
    this.chemistry = chemistry;

    this.group = new THREE.Group();
    this.group.name = 'runeSystemGroup';
    scene.add(this.group);

    // Magnesis tether beam
    const beamGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -1),
    ]);
    const beamMat = new THREE.LineBasicMaterial({ color: '#ff4878', transparent: true, opacity: 0.85 });
    this.magnesisBeam = new THREE.Line(beamGeo, beamMat);
    this.magnesisBeam.visible = false;
    this.magnesisBeam.frustumCulled = false;
    this.group.add(this.magnesisBeam);

    // Cryonis translucent glacier material
    this.cryonisMat = new THREE.MeshStandardMaterial({
      color: '#88e2ff',
      emissive: '#1e6b8a',
      emissiveIntensity: 0.35,
      roughness: 0.18,
      metalness: 0.1,
      transparent: true,
      opacity: 0.88,
    });
    addRim(this.cryonisMat); addRim(this.bombMat);
    // one of each thing a rune makes in the scene from the start, hidden: compiled at load (main.ts warmShaders), not at the first use in a fight
    const sampleGeo = new THREE.BoxGeometry(1, 1, 1);
    for (const m of [this.chainMat, this.bombMat, this.cryonisMat]) {
      const o = new THREE.Mesh(sampleGeo, m); o.visible = false; o.castShadow = true; o.add(createInvertedHullOutline(o, { color: '#141226', kWidth: 0.85 })); this.group.add(o);
    }

    // Spirit Bomb detonation sphere
    const expGeo = new THREE.SphereGeometry(1.0, 20, 14);
    const expMat = new THREE.MeshBasicMaterial({
      color: '#48c8ff',
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.bombExplosionMesh = new THREE.Mesh(expGeo, expMat);
    this.bombExplosionMesh.visible = false;
    this.group.add(this.bombExplosionMesh);
  }

  selectRune(kind: RuneKind) {
    if (this.activeRune !== kind && this.magnesisTarget) {
      this.releaseMagnesis();
    }
    this.activeRune = kind;
  }

  cycleRune(): RuneKind {
    const order: RuneKind[] = ['magnesis', 'stasis', 'cryonis', 'bomb_sphere', 'bomb_cube'];
    const idx = (order.indexOf(this.activeRune) + 1) % order.length;
    this.selectRune(order[idx]);
    return this.activeRune;
  }

  /**
   * Activate or trigger the currently equipped Rune along camera aim ray.
   */
  triggerRune(player: any, camera: THREE.Camera, mobsList: any[] = []): boolean {
    const origin = new THREE.Vector3().copy(player.pos).add(new THREE.Vector3(0, 1.45, 0));
    camera.getWorldDirection(_rayDir).normalize();

    switch (this.activeRune) {
      case 'magnesis':
        return this.toggleMagnesis(origin, _rayDir);
      case 'stasis':
        return this.triggerStasis(origin, _rayDir, mobsList);
      case 'cryonis':
        return this.triggerCryonis(origin, _rayDir);
      case 'bomb_sphere':
        return this.triggerOrDetonateBomb('sphere', player, _rayDir, mobsList);
      case 'bomb_cube':
        return this.triggerOrDetonateBomb('cube', player, _rayDir, mobsList);
    }
  }

  // ==========================================================================
  // 1. MAGNESIS (MAGNETIC CAPTURE) - Section 2.2.1
  // ==========================================================================
  toggleMagnesis(origin: THREE.Vector3, rayDir: THREE.Vector3): boolean {
    if (this.magnesisTarget) {
      this.releaseMagnesis();
      return true;
    }

    let best: ElementalEntity | null = null;
    let bestScore = Infinity;

    for (const e of this.chemistry.entities) {
      if (e.material !== 'metal' || e.hp <= 0) continue;
      const toObj = _targetPt.subVectors(e.pos, origin);
      const dist = toObj.length();
      if (dist > 22.0 || dist < 0.8) continue;
      const proj = toObj.dot(rayDir);
      if (proj <= 0) continue;
      const perpSq = Math.max(0, dist * dist - proj * proj);
      if (perpSq < 4.5 && dist < bestScore) {
        best = e;
        bestScore = dist;
      }
    }

    if (!best) return false;
    this.magnesisTarget = best;
    this.magnesisDist = THREE.MathUtils.clamp(bestScore, 3.0, 14.0);
    if (best.mesh) best.mesh.userData.magnesisActive = true;
    this.playRuneTone(420, 620, 0.14);
    return true;
  }

  releaseMagnesis() {
    if (this.magnesisTarget?.mesh) {
      this.magnesisTarget.mesh.userData.magnesisActive = false;
    }
    this.magnesisTarget = null;
    this.magnesisBeam.visible = false;
  }

  // ==========================================================================
  // 2. KINETIC STASIS - Section 2.2.2
  // ==========================================================================
  triggerStasis(origin: THREE.Vector3, rayDir: THREE.Vector3, mobsList: any[] = []): boolean {
    if (this.stasisTarget) {
      this.releaseStasis();
      return true;
    }

    for (const m of mobsList) {
      if (m && m.hp > 0) this.chemistry.ensureMobEntity(m);
    }

    let best: ElementalEntity | null = null;
    let bestDist = Infinity;

    for (const e of this.chemistry.entities) {
      if (e.hp <= 0 || e.isStaticFire) continue;
      const toObj = _targetPt.subVectors(e.pos, origin);
      const dist = toObj.length();
      if (dist > 20.0 || dist < 0.8) continue;
      const proj = toObj.dot(rayDir);
      if (proj <= 0) continue;
      const perpSq = Math.max(0, dist * dist - proj * proj);
      if (perpSq < 4.8 && dist < bestDist) {
        best = e;
        bestDist = dist;
      }
    }

    if (!best) return false;

    // t_stasis in [4s, 10s]: 5s for mobs/bosses, 9s for world props
    const duration = best.mobRef ? (best.mobRef.boss ? 4.5 : 6.5) : 9.5;
    if (best.mesh) best.mesh.userData.stasisActive = true;
    if (best.mobRef) best.mobRef.staggerT = Math.max(best.mobRef.staggerT || 0, duration);

    const arrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1),
      best.pos.clone().add(new THREE.Vector3(0, 0.9, 0)),
      0.8,
      0xffdf38, // starts yellow
      0.35,
      0.22,
    );
    arrow.visible = false;
    this.group.add(arrow);

    const chainGeo = new THREE.TorusGeometry(0.95, 0.045, 8, 24);
    chainGeo.rotateX(Math.PI / 2);
    const chainsMesh = new THREE.Mesh(chainGeo, this.chainMat);
    chainsMesh.position.copy(best.pos).add(new THREE.Vector3(0, 0.8, 0));
    this.group.add(chainsMesh);

    this.stasisTarget = {
      entity: best,
      savedPos: best.pos.clone(),
      timeRemaining: duration,
      jTotal: new THREE.Vector3(),
      arrowHelper: arrow,
      chainsMesh,
    };
    this.playRuneTone(740, 370, 0.18);
    return true;
  }

  /**
   * Accumulate physical damage and force impulse during Kinetic Stasis (Section 2.2.2):
   * J_total = sum F_i * dt
   * Arrow visualizer changes color: yellow -> orange -> violent crimson.
   */
  accumulateStasisHit(target: any, impulseDir: THREE.Vector3, impulseMagnitude = 280): boolean {
    if (!this.stasisTarget) return false;
    const st = this.stasisTarget;
    if (target !== st.entity && target !== st.entity.mobRef && target !== st.entity.mesh) return false;

    const dir = impulseDir.clone().normalize();
    if (dir.y < 0.18) dir.y = 0.24;
    dir.normalize();
    st.jTotal.addScaledVector(dir, impulseMagnitude);

    const totalMag = st.jTotal.length();
    const ratio = THREE.MathUtils.clamp(totalMag / 1400.0, 0, 1);

    // Interpolate color: yellow (#ffdf38) -> orange (#ff7b18) -> violent crimson (#e61428)
    const col = new THREE.Color();
    if (ratio < 0.5) {
      col.lerpColors(new THREE.Color('#ffdf38'), new THREE.Color('#ff7b18'), ratio * 2.0);
    } else {
      col.lerpColors(new THREE.Color('#ff7b18'), new THREE.Color('#e61428'), (ratio - 0.5) * 2.0);
    }

    st.arrowHelper.visible = true;
    st.arrowHelper.position.copy(st.savedPos).add(new THREE.Vector3(0, 0.9, 0));
    st.arrowHelper.setDirection(st.jTotal.clone().normalize());
    st.arrowHelper.setLength(0.9 + ratio * 2.6, 0.4, 0.25);
    st.arrowHelper.setColor(col);
    (st.chainsMesh.material as THREE.MeshBasicMaterial).color.copy(col);
    this.playRuneTone(520 + ratio * 480, 680 + ratio * 520, 0.08);
    return true;
  }

  releaseStasis() {
    if (!this.stasisTarget) return;
    const st = this.stasisTarget;
    const ent = st.entity;
    if (ent.mesh) ent.mesh.userData.stasisActive = false;

    // On release, object launches with velocity V_0 = J_total / m (Section 2.2.2)
    const mass = Math.max(5.0, ent.mass || 25.0);
    const v0 = st.jTotal.clone().divideScalar(mass);
    ent.vel.copy(v0);
    if (ent.mobRef) {
      ent.mobRef.pos.addScaledVector(v0, 0.18);
      ent.mobRef.staggerT = 1.2;
    }

    this.group.remove(st.arrowHelper);
    this.group.remove(st.chainsMesh);
    st.chainsMesh.geometry.dispose();
    this.stasisTarget = null;
    this.playRuneTone(320, 880, 0.16);
  }

  // ==========================================================================
  // 3. CRYONIS (ICE COLUMN) - Section 2.2.3
  // ==========================================================================
  triggerCryonis(origin: THREE.Vector3, rayDir: THREE.Vector3): boolean {
    // Raycast forward up to 24m looking for a water surface (ocean y <= 0.15 or river depth > 0.12)
    let waterHit: THREE.Vector3 | null = null;
    for (let d = 2.5; d <= 24.0; d += 0.6) {
      const px = origin.x + rayDir.x * d;
      const py = origin.y + rayDir.y * d;
      const pz = origin.z + rayDir.z * d;
      const th = this.land?.heightAt ? this.land.heightAt(px, pz) : 0;
      const rDepth = this.land?.riverDepthAt ? this.land.riverDepthAt(px, pz) : 0;
      const waterY = rDepth > 0.12 ? th : th < 0.08 ? 0.05 : -9999;
      if (waterY > -1000 && Math.abs(py - waterY) < 2.2) {
        waterHit = new THREE.Vector3(px, waterY, pz);
        break;
      }
    }

    // Fallback: if player is standing near water or aiming downward, allow spawning on nearest water/wet surface
    if (!waterHit) {
      const fx = origin.x + rayDir.x * 5.0;
      const fz = origin.z + rayDir.z * 5.0;
      const th = this.land?.heightAt ? this.land.heightAt(fx, fz) : 0;
      const rDepth = this.land?.riverDepthAt ? this.land.riverDepthAt(fx, fz) : 0;
      if (th < 0.25 || rDepth > 0.08) {
        waterHit = new THREE.Vector3(fx, rDepth > 0.08 ? th : 0.05, fz);
      }
    }

    if (!waterHit) return false;

    // Maximum 3 concurrent active pillars
    if (this.cryonisPillars.length >= 3) {
      const oldest = this.cryonisPillars.shift()!;
      this.group.remove(oldest.mesh);
      oldest.mesh.geometry.dispose();
    }

    // Square ice pillar: 2.5m x 2.5m x 4.5m
    const geo = new THREE.BoxGeometry(2.5, 4.5, 2.5);
    geo.translate(0, 2.25, 0);
    const mesh = new THREE.Mesh(geo, this.cryonisMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.set(waterHit.x, waterHit.y - 4.2, waterHit.z);
    mesh.userData.climbable = true;
    mesh.userData.ledgeGrab = true;
    mesh.add(createInvertedHullOutline(mesh, { color: '#141226', kWidth: 0.85 }));
    this.group.add(mesh);

    const pillar: CryonisPillar = {
      mesh,
      pos: waterHit.clone(),
      currentHeight: 0.3,
      targetHeight: 4.5,
      halfWidth: 1.25,
      climbable: true,
      ledgeGrab: true,
    };
    this.cryonisPillars.push(pillar);

    // Lift floating objects/props resting on the water at this spot
    for (const e of this.chemistry.entities) {
      if (Math.hypot(e.pos.x - waterHit.x, e.pos.z - waterHit.z) < 2.2) {
        e.pos.y = waterHit.y + 4.6;
        e.vel.set(0, 4.5, 0);
      }
    }
    this.playRuneTone(300, 720, 0.22);
    return true;
  }

  /**
   * Resolve player collision & floor height against active Cryonis ice pillars (climbable + ledge-grab).
   */
  resolveCryonisCollider(pos: THREE.Vector3, radius = 0.4): { top: number; noClimb?: boolean } | null {
    for (const p of this.cryonisPillars) {
      const topY = p.pos.y + p.currentHeight;
      if (pos.y >= topY - 0.1) continue;
      const hw = p.halfWidth + radius;
      const dx = pos.x - p.pos.x;
      const dz = pos.z - p.pos.z;
      if (Math.abs(dx) < hw && Math.abs(dz) < hw) {
        const ox = hw - Math.abs(dx);
        const oz = hw - Math.abs(dz);
        if (ox < oz) pos.x += dx >= 0 ? ox : -ox;
        else pos.z += dz >= 0 ? oz : -oz;
        return { top: topY, noClimb: false };
      }
    }
    return null;
  }

  floorAtCryonis(x: number, z: number, y: number, radius = 0.45): number {
    let best = -Infinity;
    for (const p of this.cryonisPillars) {
      const hw = p.halfWidth + radius * 0.5;
      if (Math.abs(x - p.pos.x) <= hw && Math.abs(z - p.pos.z) <= hw) {
        const topY = p.pos.y + p.currentHeight;
        if (y >= topY - 0.55 && topY > best) best = topY;
      }
    }
    return best;
  }

  // ==========================================================================
  // 4. REMOTE SPIRIT BOMBS (SPHERICAL & CUBIC) - Section 2.2.4
  // ==========================================================================
  triggerOrDetonateBomb(
    shape: 'sphere' | 'cube',
    player: any,
    rayDir: THREE.Vector3,
    mobsList: any[] = [],
  ): boolean {
    if (this.spiritBomb?.active) {
      this.detonateSpiritBomb(player, mobsList);
      return true;
    }

    const geo = shape === 'sphere'
      ? new THREE.SphereGeometry(0.42, 16, 12)
      : new THREE.BoxGeometry(0.72, 0.72, 0.72);
    const mesh = new THREE.Mesh(geo, this.bombMat);
    mesh.castShadow = true;
    mesh.add(createInvertedHullOutline(mesh, { color: '#141226', kWidth: 0.75 }));

    const fwdX = Math.sin(player.facing);
    const fwdZ = Math.cos(player.facing);
    const spawnPos = new THREE.Vector3(player.pos.x + fwdX * 1.1, player.pos.y + 1.35, player.pos.z + fwdZ * 1.1);
    const throwVel = new THREE.Vector3(fwdX * 7.5, Math.max(2.8, rayDir.y * 6.5 + 3.2), fwdZ * 7.5);
    mesh.position.copy(spawnPos);
    this.group.add(mesh);

    this.spiritBomb = {
      shape,
      active: true,
      pos: mesh.position,
      vel: throwVel,
      mesh,
      rollingMu: shape === 'sphere' ? 0.08 : 1.0, // Spherical mu_r = 0.08; Cubic stays planted on slopes
    };
    this.playRuneTone(480, 560, 0.12);
    return true;
  }

  /**
   * Detonate active Remote Spirit Bomb (Section 2.2.4):
   * Radial impulse wave: F(r) = F_0 * (1 - r / R_max)^2
   * Ignites fires, shatters brittle rocks and enemy armor plates.
   */
  detonateSpiritBomb(player: any, mobsList: any[] = []) {
    if (!this.spiritBomb?.active) return;
    const center = this.spiritBomb.pos.clone();
    this.group.remove(this.spiritBomb.mesh);
    this.spiritBomb.mesh.geometry.dispose();
    this.spiritBomb = null;

    // Show radial blast wave
    this.bombExplosionMesh.position.copy(center);
    this.bombExplosionMesh.scale.setScalar(0.5);
    this.bombExplosionMesh.visible = true;
    this.bombExplosionTimer = 0.35;
    this.playRuneTone(180, 65, 0.32);

    // Ignite nearby flammable objects
    this.chemistry.igniteArea(center, BOMB_R_MAX * 0.75, 190);

    // Apply radial impulse F(r) = F_0 (1 - r / R_max)^2 to all chemistry props & shatter brittle rocks
    for (const e of this.chemistry.entities) {
      if (e.hp <= 0 || e.isStaticFire) continue;
      const r = e.pos.distanceTo(center);
      if (r < BOMB_R_MAX) {
        const falloff = Math.pow(1 - r / BOMB_R_MAX, 2);
        const forceMag = BOMB_F0 * falloff;
        const dir = _targetPt.subVectors(e.pos, center);
        if (dir.lengthSq() < 1e-4) dir.set(0, 1, 0);
        dir.normalize();
        dir.y = Math.max(0.35, dir.y + 0.3);
        dir.normalize();

        if (this.stasisTarget && this.stasisTarget.entity === e) {
          this.accumulateStasisHit(e, dir, forceMag);
        } else {
          const dv = forceMag / Math.max(5.0, e.mass || 20.0);
          e.vel.addScaledVector(dir, dv);
        }

        // Shatter brittle rocks
        if (e.brittle || e.material === 'stone' || e.material === 'ice') {
          e.hp = 0;
          if (e.mesh) e.mesh.visible = false;
        } else {
          e.hp = Math.max(0, e.hp - BOMB_DAMAGE * falloff);
        }
      }
    }

    // Apply blast damage, poise break & armor plate shatter to enemies
    for (const m of mobsList) {
      if (!m || m.dead || m.hp <= 0) continue;
      const r = m.pos.distanceTo(center);
      if (r < BOMB_R_MAX) {
        const falloff = Math.pow(1 - r / BOMB_R_MAX, 2);
        const dmg = Math.round(BOMB_DAMAGE * falloff);
        m.hp = Math.max(0, m.hp - dmg);
        m.hurtT = 0.45;
        m.staggerT = 1.8;
        m.armorShattered = true;
        m.poise = Math.max(0, (m.poise ?? 100) - 85 * falloff);
        const dir = _targetPt.subVectors(m.pos, center).setY(0).normalize();
        m.pos.addScaledVector(dir, 3.2 * falloff);
      }
    }

    if (player && player.pos.distanceTo(center) < BOMB_R_MAX) {
      player.shake = Math.max(player.shake || 0, 0.85);
    }
  }

  private playRuneTone(f0: number, f1: number, dur = 0.15) {
    const M = mixer();
    if (!M) return;
    try {
      const ctx = M.ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, f1), now + dur);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain).connect(M.bus.sfx);
      osc.start(now);
      osc.stop(now + dur + 0.01);
    } catch { /* ignore audio errors */ }
  }

  /**
   * Per-frame Rune System update.
   */
  update(dt: number, player: any, camera: THREE.Camera, mobsList: any[] = []) {
    // 1. Update Magnesis spring-damper physics: F_mag = -k_p (P_obj - T) - k_d V_obj
    if (this.magnesisTarget && this.magnesisTarget.hp > 0) {
      const obj = this.magnesisTarget;
      const origin = new THREE.Vector3().copy(player.pos).add(new THREE.Vector3(0, 1.5, 0));
      camera.getWorldDirection(_rayDir).normalize();
      _targetPt.copy(origin).addScaledVector(_rayDir, this.magnesisDist);
      const minGround = (this.land?.heightAt ? this.land.heightAt(_targetPt.x, _targetPt.z) : 0) + 0.7;
      if (_targetPt.y < minGround) _targetPt.y = minGround;

      // Spring-damper force: F_mag = -k_p (P_obj - T) - k_d V_obj
      _fMag
        .subVectors(obj.pos, _targetPt)
        .multiplyScalar(-MAG_KP)
        .addScaledVector(obj.vel, -MAG_KD);

      const mass = Math.max(10.0, obj.mass || 40.0);
      obj.vel.addScaledVector(_fMag, dt / mass);
      obj.pos.addScaledVector(obj.vel, dt);

      // Update tether line
      const posAttr = this.magnesisBeam.geometry.getAttribute('position') as THREE.BufferAttribute;
      posAttr.setXYZ(0, origin.x, origin.y, origin.z);
      posAttr.setXYZ(1, obj.pos.x, obj.pos.y, obj.pos.z);
      posAttr.needsUpdate = true;
      this.magnesisBeam.visible = true;

      // Colliding with mobs deals damage proportional to kinetic energy E_k = 0.5 * m * ||V||^2
      const speedSq = obj.vel.lengthSq();
      const kineticEnergy = 0.5 * mass * speedSq;
      if (kineticEnergy > 45.0) {
        for (const m of mobsList) {
          if (!m || m.dead || m.hp <= 0) continue;
          if (m.pos.distanceTo(obj.pos) < 1.9 && (m._magHitCD ?? 0) <= 0) {
            const dmg = Math.min(280, Math.round(kineticEnergy * 0.18));
            m.hp = Math.max(0, m.hp - dmg);
            m.hurtT = 0.4;
            m.staggerT = 1.1;
            m._magHitCD = 0.35;
            obj.vel.multiplyScalar(0.45);
          }
        }
      }
    } else if (this.magnesisTarget) {
      this.releaseMagnesis();
    }

    for (const m of mobsList) {
      if (m && m._magHitCD > 0) m._magHitCD = Math.max(0, m._magHitCD - dt);
    }

    // 2. Update Kinetic Stasis freeze & release
    if (this.stasisTarget) {
      const st = this.stasisTarget;
      st.timeRemaining -= dt;
      st.entity.pos.copy(st.savedPos);
      st.entity.vel.set(0, 0, 0);
      if (st.entity.mobRef) {
        st.entity.mobRef.pos.copy(st.savedPos);
        st.entity.mobRef.staggerT = Math.max(st.entity.mobRef.staggerT || 0, 0.2);
      }
      st.chainsMesh.rotation.z += dt * 3.5;
      if (st.timeRemaining <= 0 || st.entity.hp <= 0) {
        this.releaseStasis();
      }
    }

    // 3. Animate Cryonis pillars rising out of water
    for (const p of this.cryonisPillars) {
      if (p.currentHeight < p.targetHeight) {
        p.currentHeight = Math.min(p.targetHeight, p.currentHeight + dt * 9.5);
        p.mesh.position.y = p.pos.y - (p.targetHeight - p.currentHeight);
      }
    }

    // 4. Update Remote Spirit Bomb physics (Spherical rolls downhill with mu_r = 0.08; Cubic stays planted)
    if (this.spiritBomb?.active) {
      const b = this.spiritBomb;
      b.vel.y -= 18.0 * dt;
      b.pos.addScaledVector(b.vel, dt);
      const gY = (this.land?.heightAt ? this.land.heightAt(b.pos.x, b.pos.z) : 0) + 0.38;
      if (b.pos.y <= gY) {
        b.pos.y = gY;
        b.vel.y = 0;
        if (b.shape === 'cube') {
          // Cubic bomb stays planted on slopes without sliding
          b.vel.set(0, 0, 0);
        } else {
          // Spherical bomb rolls downhill with rolling friction mu_r = 0.08
          if (this.land?.normalAt) {
            this.land.normalAt(b.pos.x, b.pos.z, _slopeNormal);
            b.vel.x += _slopeNormal.x * 9.81 * dt;
            b.vel.z += _slopeNormal.z * 9.81 * dt;
          }
          const decel = Math.max(0, 1 - b.rollingMu * 9.81 * dt);
          b.vel.x *= decel;
          b.vel.z *= decel;
          b.mesh.rotation.x += b.vel.z * dt * 2.2;
          b.mesh.rotation.z -= b.vel.x * dt * 2.2;
        }
      }
    }

    if (this.bombExplosionTimer > 0) {
      this.bombExplosionTimer -= dt;
      const u = 1 - Math.max(0, this.bombExplosionTimer / 0.35);
      this.bombExplosionMesh.scale.setScalar(0.5 + u * BOMB_R_MAX);
      (this.bombExplosionMesh.material as THREE.MeshBasicMaterial).opacity = (1 - u) * 0.75;
      this.bombExplosionMesh.visible = this.bombExplosionTimer > 0;
    }
  }
}
