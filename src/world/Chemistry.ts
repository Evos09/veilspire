import * as THREE from 'three';
import { addRim } from '../render/Rim.js';
import { createInvertedHullOutline } from './Assets.js';
import { mixer } from '../audio/Mixer.js';
import { classOf } from '../player/Weapons.js';

// ============================================================================
// SECTION 2.1: THE "CHEMISTRY ENGINE" (PHYSICS & ELEMENTAL STATE EQUATIONS)
// ============================================================================

export type ElementalMaterial = 'wood' | 'metal' | 'flesh' | 'stone' | 'water' | 'ice';

export interface ElementalEntity {
  id: string;
  material: ElementalMaterial;
  temperature: number; // °C (ambient ~20°C, wood ignites > 100°C, freezes < -20°C)
  wetness: number;     // 0.0 .. 1.0
  charge: number;      // 0.0 .. 1.0+
  burning: boolean;
  burnTimer: number;   // consumes flammable HP over t_burn = 12s
  fireRadius: number;  // radius r_fire (r >= 1.5m spawns thermal updraft)
  frozen: boolean;
  frozenTimer: number;
  frictionMu: number;  // sliding friction coefficient (0.02 when frozen)
  crackleTimer: number;// 2.0s spark crackle before lightning strike at Q >= 1.0
  hp: number;
  maxHp: number;
  mass: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  mesh?: THREE.Object3D;
  isProp?: boolean;
  isStaticFire?: boolean;
  mobRef?: any;
  brittle?: boolean;
  /** It draws its own flames (world/Campfires.ts): no cone from here. */
  ownFlame?: boolean;
}

export interface ThermalUpdraft {
  pos: THREE.Vector3;
  fireRadius: number;
  horizontalRadius: number; // r_fire * 1.8
  velocity: THREE.Vector3;  // (0, min(14.0, 4.0 + r_fire * 2.5), 0)
}

const K_BURN = 95.0;   // °C/s heat transfer coefficient from nearby burning sources
const R_BURN = 5.5;    // m heat propagation radius
const K_COOL = 0.45;   // 1/s Newtonian cooling rate toward T_amb
const T_BURN_DURATION = 12.0; // s fire consumes flammable HP over 12s
const K_STORM = 0.033; // base storm charge accumulation rate on a drawn metal weapon (about 30 s on low ground)
const STRIKE_HURT = 0.35; // share of his full health a strike takes (120 flat left a level-1 player on 1 health every 20 s)
const AWAKE_R = 120;   // m: entities (and their temperature, wetness, physics) farther than this from the player sleep unless burning
const R_SHOCK = 16.0;  // m water body electrical conduction radius

const _tmpVec = new THREE.Vector3();

export class ChemistryEngine {
  scene: THREE.Scene;
  land: any;
  entities: ElementalEntity[] = [];
  updrafts: ThermalUpdraft[] = [];
  ambientTemp = 20.0;

  // Player elemental state (metal weapon/shield conductivity in storms)
  playerState = {
    material: 'flesh' as ElementalMaterial,
    temperature: 20.0,
    wetness: 0.0,
    charge: 0.0,
    burning: false,
    frozen: false,
    crackleTimer: 0.0,
  };

  // Visuals for flames, updraft wind streams, lightning bolt, and shock dome
  private visualGroup: THREE.Group;
  private flameMeshes = new Map<string, THREE.Mesh>();
  private updraftMeshes: THREE.Mesh[] = [];
  private lightningLine: THREE.Line;
  private lightningTimer = 0;
  /** Shows the player a line of warning (main.ts: a toast). */
  warn: ((text: string) => void) | null = null;
  private shockRing: THREE.Mesh;
  private shockTimer = 0;
  private clock = 0;

  constructor(scene: THREE.Scene, land: any) {
    this.scene = scene;
    this.land = land;
    this.visualGroup = new THREE.Group();
    this.visualGroup.name = 'chemistryVisuals';
    scene.add(this.visualGroup);

    // Lightning strike bolt visual
    const boltGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.4, 8, -0.3),
      new THREE.Vector3(-0.5, 18, 0.4),
      new THREE.Vector3(0.3, 32, -0.2),
      new THREE.Vector3(0, 60, 0),
    ]);
    const boltMat = new THREE.LineBasicMaterial({ color: '#b8f0ff', transparent: true, opacity: 0.95 });
    this.lightningLine = new THREE.Line(boltGeo, boltMat);
    this.lightningLine.visible = false;
    this.visualGroup.add(this.lightningLine);

    // Water electrocution ring (R_shock = 16m)
    const shockGeo = new THREE.RingGeometry(0.5, R_SHOCK, 32);
    shockGeo.rotateX(-Math.PI / 2);
    const shockMat = new THREE.MeshBasicMaterial({
      color: '#78e8ff',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.55,
    });
    this.shockRing = new THREE.Mesh(shockGeo, shockMat);
    this.shockRing.visible = false;
    this.visualGroup.add(this.shockRing);

    this.spawnWorldChemistryProps();
    // one of each effect in the scene from the start, hidden: compiled at load (main.ts warmShaders), not at the first fire
    this.flameGeo = new THREE.ConeGeometry(0.55, 1.45, 7).translate(0, 0.7, 0);
    this.flameMat = new THREE.MeshBasicMaterial({ color: '#ff6a18', transparent: true, opacity: 0.82, blending: THREE.AdditiveBlending, depthWrite: false });
    this.updraftGeo = new THREE.CylinderGeometry(1.0, 1.0, 14, 12, 1, true).translate(0, 7, 0);
    this.updraftMat = new THREE.MeshBasicMaterial({ color: '#ffeedd', transparent: true, opacity: 0.11, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    for (const m of [new THREE.Mesh(this.flameGeo, this.flameMat), new THREE.Mesh(this.updraftGeo, this.updraftMat)]) { m.visible = false; this.visualGroup.add(m); }
  }
  private flameGeo: THREE.BufferGeometry; private flameMat: THREE.Material; private updraftGeo: THREE.BufferGeometry; private updraftMat: THREE.Material;
  private burningNow: ElementalEntity[] = [];
  private updraftPool: { pos: THREE.Vector3; fireRadius: number; horizontalRadius: number; velocity: THREE.Vector3 }[] = [];

  /**
   * Spawn interactive elemental props around the starting valley and roads
   * (wooden crates/barrels, metal crates/iron boulders, and campfires) so Magnesis,
   * Stasis, Spirit Bombs, and Combustion work immediately in the world.
   */
  private spawnWorldChemistryProps() {
    const woodMat = new THREE.MeshStandardMaterial({ color: '#7a5230', roughness: 0.82 });
    const metalMat = new THREE.MeshStandardMaterial({ color: '#6e7885', roughness: 0.28, metalness: 0.88 });
    const stoneMat = new THREE.MeshStandardMaterial({ color: '#6a6662', roughness: 0.88 });
    addRim(woodMat);
    addRim(metalMat);
    addRim(stoneMat);

    // Spawn sites near the starting shrine/road and villages
    const propSpecs: { x: number; z: number; mat: ElementalMaterial; kind: 'crate' | 'boulder' | 'campfire'; rFire?: number }[] = [
      { x: 14, z: 12, mat: 'wood', kind: 'crate' },
      { x: 16, z: 13.5, mat: 'wood', kind: 'crate' },
      { x: 20, z: 10, mat: 'metal', kind: 'crate' },
      { x: 23, z: 14, mat: 'metal', kind: 'boulder' },
      { x: 11, z: 16, mat: 'wood', kind: 'campfire', rFire: 1.8 },
      { x: -18, z: 24, mat: 'metal', kind: 'crate' },
      { x: -22, z: 26, mat: 'wood', kind: 'crate' },
      { x: 35, z: -18, mat: 'stone', kind: 'boulder' },
    ];

    propSpecs.forEach((sp, idx) => {
      const y = this.land?.heightAt ? this.land.heightAt(sp.x, sp.z) : 0;
      if (sp.kind === 'campfire') {
        const g = new THREE.Group();
        const logs = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.8, 0.35, 8), woodMat);
        logs.position.y = 0.18;
        g.add(logs);
        g.position.set(sp.x, y, sp.z);
        this.visualGroup.add(g);
        this.registerEntity({
          id: `campfire_${idx}`,
          material: 'wood',
          temperature: 450,
          wetness: 0,
          charge: 0,
          burning: true,
          burnTimer: 0,
          fireRadius: sp.rFire ?? 1.8,
          frozen: false,
          frozenTimer: 0,
          frictionMu: 0.6,
          crackleTimer: 0,
          hp: 9999,
          maxHp: 9999,
          mass: 100,
          pos: g.position,
          vel: new THREE.Vector3(),
          mesh: g,
          isProp: true,
          isStaticFire: true,
        });
        return;
      }

      const geo = sp.kind === 'crate'
        ? new THREE.BoxGeometry(1.1, 1.1, 1.1)
        : new THREE.DodecahedronGeometry(0.85, 1);
      const mat = sp.mat === 'metal' ? metalMat : sp.mat === 'stone' ? stoneMat : woodMat;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.set(sp.x, y + 0.6, sp.z);
      mesh.add(createInvertedHullOutline(mesh, { color: '#141226', kWidth: 0.8 }));
      this.visualGroup.add(mesh);

      this.registerEntity({
        id: `prop_${sp.mat}_${idx}`,
        material: sp.mat,
        temperature: 20,
        wetness: 0,
        charge: 0,
        burning: false,
        burnTimer: 0,
        fireRadius: 1.6,
        frozen: false,
        frozenTimer: 0,
        frictionMu: 0.55,
        crackleTimer: 0,
        hp: sp.mat === 'wood' ? 60 : 250,
        maxHp: sp.mat === 'wood' ? 60 : 250,
        mass: sp.mat === 'metal' ? 45 : sp.mat === 'stone' ? 60 : 18,
        pos: mesh.position,
        vel: new THREE.Vector3(),
        mesh,
        isProp: true,
        brittle: sp.mat === 'stone',
      });
    });
  }

  registerEntity(ent: ElementalEntity): ElementalEntity {
    if (ent.mesh) {
      ent.mesh.userData.elemental = ent;
    }
    this.entities.push(ent);
    return ent;
  }

  /** Take something out of the chemistry (a campfire that has gone out). */
  removeEntity(ent: ElementalEntity) {
    const i = this.entities.indexOf(ent); if (i >= 0) this.entities.splice(i, 1);
    ent.burning = false;
    const fm = this.flameMeshes.get(ent.id); if (fm) { fm.removeFromParent(); this.flameMeshes.delete(ent.id); }
  }

  /**
   * Ensure a mob from Mobs.js has an associated ElementalEntity so fire, ice, lightning, and stasis affect it.
   */
  ensureMobEntity(mob: any): ElementalEntity {
    if (mob._elemental) return mob._elemental;
    const ent: ElementalEntity = {
      id: `mob_${mob.id ?? Math.random()}`,
      material: 'flesh',
      temperature: 37,
      wetness: 0,
      charge: 0,
      burning: false,
      burnTimer: 0,
      fireRadius: 1.2,
      frozen: false,
      frozenTimer: 0,
      frictionMu: 0.5,
      crackleTimer: 0,
      hp: mob.hp ?? 100,
      maxHp: mob.maxHp ?? 100,
      mass: mob.boss ? 180 : 35,
      pos: mob.pos,
      vel: mob.vel ?? new THREE.Vector3(),
      mesh: mob.mesh,
      mobRef: mob,
    };
    mob._elemental = ent;
    this.entities.push(ent);
    return ent;
  }

  /**
   * Apply heat/fire impulse at world position `center` within `radius` (e.g., Spirit Bomb detonation, fire blade, torch).
   */
  igniteArea(center: THREE.Vector3, radius: number, tempBoost = 180) {
    for (const e of this.entities) {
      if (e.hp <= 0) continue;
      const d = e.pos.distanceTo(center);
      if (d <= radius) {
        e.temperature += tempBoost * (1 - d / (radius + 0.1));
        if (e.material === 'wood' && e.temperature > 100 && e.wetness < 0.7) {
          e.burning = true;
          e.burnTimer = 0;
        } else if (e.material === 'ice') {
          e.hp = 0; // Melt ice immediately
        }
        if (e.frozen) {
          e.frozen = false;
          e.frozenTimer = 0;
          e.frictionMu = 0.5;
        }
      }
    }
  }

  /**
   * Section 2.1.4 Freezing & Cryo Mechanics:
   * Cold attacks reduce temperature below -20°C -> target enters `frozen` state
   * (rigid ragdoll, sliding friction coefficient mu = 0.02, 3x damage multiplier on next physical blunt strike).
   */
  applyColdAttack(target: ElementalEntity | any, tempDrop = 65) {
    const ent: ElementalEntity = target.material ? target : this.ensureMobEntity(target);
    ent.temperature -= tempDrop;
    ent.burning = false;
    if (ent.temperature < -20) {
      ent.frozen = true;
      ent.frozenTimer = 6.0;
      ent.frictionMu = 0.02;
      if (ent.mobRef) {
        ent.mobRef.frozen = true;
        ent.mobRef.staggerT = Math.max(ent.mobRef.staggerT || 0, 6.0);
      }
    }
  }

  /**
   * Consume frozen state on physical strike and return 3x damage multiplier (Section 2.1.4).
   */
  consumeFrozenMultiplier(mob: any): number {
    const ent: ElementalEntity | undefined = mob?._elemental;
    if (ent?.frozen || mob?.frozen) {
      if (ent) {
        ent.frozen = false;
        ent.frozenTimer = 0;
        ent.temperature = 0;
        ent.frictionMu = 0.5;
      }
      mob.frozen = false;
      return 3.0;
    }
    return 1.0;
  }

  /**
   * Section 2.1.3 Water body electrical conduction:
   * Conducts electricity instantly across connected surface nodes (R_shock = 16m), electrocuting all entities inside.
   */
  triggerWaterShock(origin: THREE.Vector3, baseDamage = 45, mobsList: any[] = []) {
    this.shockRing.position.set(origin.x, origin.y + 0.15, origin.z);
    this.shockRing.visible = true;
    this.shockTimer = 0.55;

    for (const m of mobsList) {
      if (!m || m.dead || m.hp <= 0) continue;
      const d = Math.hypot(m.pos.x - origin.x, m.pos.z - origin.z);
      const inWater = m.pos.y < 0.15 || (this.land?.riverDepthAt && this.land.riverDepthAt(m.pos.x, m.pos.z) > 0.1);
      if (d <= R_SHOCK && (inWater || (m._elemental?.wetness ?? 0) > 0.4)) {
        m.hp = Math.max(0, m.hp - baseDamage);
        m.hurtT = 0.45;
        m.staggerT = 1.5;
      }
    }
  }

  /** Vertical speed of the hot air over a fire at a world position (the cylinder of V_updraft), 0 outside every one. */
  queryUpdraftAt(pos: THREE.Vector3): number {
    for (const u of this.updrafts) {
      const horizDist = Math.hypot(pos.x - u.pos.x, pos.z - u.pos.z);
      const dy = pos.y - u.pos.y;
      if (horizDist < u.horizontalRadius && dy >= -1.0 && dy <= 42.0) return u.velocity.y;
    }
    return 0;
  }

  private playSparkCrackle() {
    const M = mixer();
    if (!M) return;
    try {
      const ctx = M.ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(920 + Math.random() * 680, now);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.connect(gain).connect(M.bus.sfx);
      osc.start(now);
      osc.stop(now + 0.085);
    } catch { /* ignore audio errors */ }
  }

  private playLightningStrikeSound() {
    const M = mixer();
    if (!M) return;
    try {
      const ctx = M.ctx;
      const len = Math.floor(ctx.sampleRate * 0.9);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.22));
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = 0.65;
      src.connect(gain).connect(M.bus.sfx);
      src.start();
    } catch { /* ignore audio errors */ }
  }

  /**
   * Main per-frame update of the Chemistry Engine (Section 2.1).
   */
  update(
    dt: number,
    player: any,
    weather: { type?: string; sky?: string; wetness?: number; wet?: boolean } | null,
    mobsList: any[] = [],
    onDisarmPlayerMetal?: () => void,
  ) {
    this.clock += dt;
    const weatherType = weather?.type || (weather?.sky === 'storm' ? 'thunderstorm' : weather?.sky) || 'clear';
    const wetness = weather?.wetness ?? (weather?.wet ? 0.75 : 0);
    const isThunderstorm = weatherType === 'thunderstorm' || weatherType === 'storm';

    // Sync active mobs into elemental entities
    for (const m of mobsList) {
      if (m && m.hp > 0) this.ensureMobEntity(m);
    }

    // ------------------------------------------------------------------------
    // 1. Combustion Dynamics & 2. Thermal Updrafts (Section 2.1.1 & 2.1.2)
    // dT_i/dt = sum_j k_burn * max(0, R_burn - ||X_i - X_j||) / R_burn - k_cool * (T_i - T_amb)
    // ------------------------------------------------------------------------
    this.updrafts.length = 0;
    const burningSources = this.burningNow; burningSources.length = 0;
    for (const e of this.entities) if (e.burning && e.hp > 0) burningSources.push(e);
    const px = player?.pos.x ?? 0, pz = player?.pos.z ?? 0;

    for (const e of this.entities) {
      if (!e.burning && (Math.abs(e.pos.x - px) > AWAKE_R || Math.abs(e.pos.z - pz) > AWAKE_R)) continue; // (asleep: nothing here changes until you come back)
      if (e.hp <= 0) {
        const fm = this.flameMeshes.get(e.id);
        if (fm) fm.visible = false;
        continue;
      }

      e.wetness = Math.max(e.wetness * (1 - 0.15 * dt), wetness);

      // Heat transfer from nearby burning objects
      let heatIn = 0;
      for (const src of burningSources) {
        if (src === e) continue;
        const dist = e.pos.distanceTo(src.pos);
        if (dist < R_BURN) {
          heatIn += K_BURN * Math.max(0, R_BURN - dist) / R_BURN;
        }
      }
      const dT = heatIn - (e.isStaticFire ? 0 : K_COOL * (e.temperature - this.ambientTemp));
      e.temperature += dT * dt;

      // Ignition check: material === 'wood' and temperature > 100°C
      if (e.material === 'wood' && e.temperature > 100 && !e.burning && e.wetness < 0.75) {
        e.burning = true;
        e.burnTimer = 0;
      }

      // Rain extinguishes non-static fires if wetness > 0.85
      if (e.burning && !e.isStaticFire && wetness > 0.85) {
        e.burning = false;
        e.temperature = 45;
      }

      if (e.burning) {
        e.temperature = Math.max(e.temperature, 260);
        if (!e.isStaticFire) {
          e.burnTimer += dt;
          // Fire consumes flammable HP over duration t_burn = 12s
          const hpDrain = (e.maxHp / T_BURN_DURATION) * dt;
          e.hp = Math.max(0, e.hp - hpDrain);
          if (e.mobRef) {
            e.mobRef.hp = Math.max(0, e.mobRef.hp - hpDrain);
          }
          if (e.burnTimer >= T_BURN_DURATION || e.hp <= 0) {
            e.burning = false;
            if (e.isProp && e.mesh && e.hp <= 0) {
              e.mesh.visible = false;
            }
          }
        }

        // Section 2.1.2 Thermal Updrafts:
        // Sustained fires exceeding radius r >= 1.5m spawn a cylindrical vector field:
        // V_updraft = (0, min(14.0, 4.0 + r_fire * 2.5), 0) for ||X_horizontal|| < r_fire * 1.8
        const rFire = e.fireRadius || 1.6;
        if (rFire >= 1.5) {
          const vy = Math.min(14.0, 4.0 + rFire * 2.5);
          const u = this.updraftPool[this.updrafts.length] ??= { pos: e.pos, fireRadius: 0, horizontalRadius: 0, velocity: new THREE.Vector3() };
          u.pos = e.pos; u.fireRadius = rFire; u.horizontalRadius = rFire * 1.8; u.velocity.set(0, vy, 0);
          this.updrafts.push(u);
        }
      }

      // Section 2.1.4 Freezing & Cryo state update
      if (e.frozen) {
        e.frozenTimer -= dt;
        e.frictionMu = 0.02;
        if (e.frozenTimer <= 0 || e.temperature > -5) {
          e.frozen = false;
          e.frictionMu = 0.5;
          if (e.mobRef) e.mobRef.frozen = false;
        }
      }

      // Physics integration for movable props (with frozen low-friction sliding mu = 0.02)
      if (e.isProp && !e.isStaticFire && e.mesh && !(e.mesh.userData as any)?.stasisActive && !(e.mesh.userData as any)?.magnesisActive) {
        if (e.vel.lengthSq() > 1e-4) {
          e.pos.addScaledVector(e.vel, dt);
          const gY = (this.land?.heightAt ? this.land.heightAt(e.pos.x, e.pos.z) : 0) + 0.55;
          if (e.pos.y <= gY) {
            e.pos.y = gY;
            e.vel.y = 0;
            const mu = e.frozen ? 0.02 : e.frictionMu;
            const decel = Math.max(0, 1 - mu * 9.81 * dt);
            e.vel.x *= decel;
            e.vel.z *= decel;
          } else {
            e.vel.y -= 18.0 * dt;
          }
        }
      }

      this.updateEntityFlameVisual(e);
    }

    // ------------------------------------------------------------------------
    // 3. Conductivity & Lightning (Section 2.1.3)
    // In storm weather (Weather.type === 'thunderstorm'), a metal weapon held out accumulates charge:
    // dQ/dt = k_storm * (1.0 + heightRatio * 2.0)
    // It hums first (warn), at Q >= 1.0 it crackles for 2.0s, then a strike lands on the bearer: a third of his health, an
    // AOE shockwave, the weapon knocked back into its sheath. Sheathe it, or get under a roof, and the charge drains away.
    // ------------------------------------------------------------------------
    if (player) {
      player.wetness = wetness;

      const weaponId = player.gear?.weapon || 'bokken';
      const hasMetalGear = !!player.gear?.drawn && classOf(weaponId).material !== 'wood';

      if (isThunderstorm && hasMetalGear && !player.dead && !player.underRoof) {
        const heightRatio = THREE.MathUtils.clamp(player.pos.y / 300.0, 0.0, 1.5);
        const dQdt = K_STORM * (1.0 + heightRatio * 2.0);
        const q0 = this.playerState.charge;
        this.playerState.charge = Math.min(1.5, q0 + dQdt * dt);
        if (q0 < 0.6 && this.playerState.charge >= 0.6) this.warn?.('Your blade hums in the storm. Sheathe it!');

        if (this.playerState.charge >= 1.0) {
          const prevCrackle = this.playerState.crackleTimer;
          this.playerState.crackleTimer += dt;
          if (Math.floor(prevCrackle * 5) !== Math.floor(this.playerState.crackleTimer * 5)) {
            this.playSparkCrackle();
          }
          // After 2.0s of spark crackle, strike bearer with lightning!
          if (this.playerState.crackleTimer >= 2.0) {
            this.triggerLightningStrike(player.pos, player, mobsList, onDisarmPlayerMetal);
            this.playerState.charge = 0;
            this.playerState.crackleTimer = 0;
          }
        }
      } else {
        this.playerState.charge = Math.max(0, this.playerState.charge - 0.25 * dt);
        this.playerState.crackleTimer = 0;
      }
    }

    // Update lightning & water shock visuals
    if (this.lightningTimer > 0) {
      this.lightningTimer -= dt;
      this.lightningLine.visible = this.lightningTimer > 0;
    }
    if (this.shockTimer > 0) {
      this.shockTimer -= dt;
      this.shockRing.visible = this.shockTimer > 0;
    }
    this.updateUpdraftVisuals();
  }

  /**
   * Trigger a raycasted lightning strike at `strikePos` (Section 2.1.3):
   * a third of the bearer's health, AOE radial shockwave, knocks the weapon into its sheath, and conducts across water (R_shock = 16m).
   */
  triggerLightningStrike(
    strikePos: THREE.Vector3,
    player: any,
    mobsList: any[] = [],
    onDisarmPlayerMetal?: () => void,
  ) {
    this.playLightningStrikeSound();
    this.lightningLine.position.copy(strikePos);
    this.lightningLine.visible = true;
    this.lightningTimer = 0.28;

    // 120 damage to bearer & disarm metal gear
    if (player && player.pos.distanceTo(strikePos) < 4.5) {
      player.hp = Math.max(1, player.hp - Math.round(STRIKE_HURT * (player.maxHp || 100)));
      player.shake = 1.4;
      this.warn?.('Lightning finds your blade!');
      if (onDisarmPlayerMetal) onDisarmPlayerMetal();
      else if (player.setGear) player.setGear({ drawn: false }); // (it used to change the weapon in his hand to the bokken behind the bag's back)
    }

    // Radial shockwave & ignition
    this.igniteArea(strikePos, 5.0, 220);
    for (const m of mobsList) {
      if (!m || m.dead || m.hp <= 0) continue;
      const d = m.pos.distanceTo(strikePos);
      if (d < 6.5) {
        m.hp = Math.max(0, m.hp - 120 * (1 - d / 7.0));
        m.hurtT = 0.5;
        m.staggerT = 2.0;
        _tmpVec.subVectors(m.pos, strikePos).setY(0).normalize().multiplyScalar(8.0);
        m.pos.addScaledVector(_tmpVec, 0.25);
      }
    }

    // Water bodies conduct electricity instantly across connected surface nodes (R_shock = 16m)
    const inWater = strikePos.y < 0.2 || (this.land?.riverDepthAt && this.land.riverDepthAt(strikePos.x, strikePos.z) > 0.1);
    if (inWater) {
      this.triggerWaterShock(strikePos, 65, mobsList);
    }
  }

  private updateEntityFlameVisual(e: ElementalEntity) {
    if (e.ownFlame) return;
    let fm = this.flameMeshes.get(e.id);
    if (!e.burning) {
      if (fm) fm.visible = false;
      return;
    }
    if (!fm) {
      fm = new THREE.Mesh(this.flameGeo, this.flameMat);
      this.visualGroup.add(fm);
      this.flameMeshes.set(e.id, fm);
    }
    fm.visible = true;
    fm.position.copy(e.pos);
    const flicker = 0.88 + 0.24 * Math.sin(this.clock * 14 + e.pos.x);
    const rScale = (e.fireRadius || 1.2) * 0.65;
    fm.scale.set(rScale * flicker, flicker, rScale * flicker);
  }

  private updateUpdraftVisuals() {
    while (this.updraftMeshes.length < this.updrafts.length) {
      const m = new THREE.Mesh(this.updraftGeo, this.updraftMat);
      this.visualGroup.add(m);
      this.updraftMeshes.push(m);
    }
    for (let i = 0; i < this.updraftMeshes.length; i++) {
      const m = this.updraftMeshes[i];
      const u = this.updrafts[i];
      if (!u) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      m.position.copy(u.pos);
      m.scale.set(u.horizontalRadius, 1, u.horizontalRadius);
      m.rotation.y = this.clock * 2.2;
    }
  }
}
