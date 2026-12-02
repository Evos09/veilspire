/**
 * The water round a swimmer (player/Player.js swimming): rings spreading on the surface where a hand goes in, where his
 * shoulders push through the water and round him as he treads, a V of them trailing behind as he swims (each ring is
 * left where he was and grows as he moves on, so the older ones stand farther back and wider), and a few drops thrown up
 * when a hand comes down on the water or he lands in it from a height.
 * Author: Claude.
 *
 *  - Rings: one batch of RINGS flat quads made at load; a ring is written once when it starts (where, when, how big, how
 *    long) and the shader grows and fades it, lying on the sea's surface as it is drawn (world/Land.js waterAt: the
 *    plane of the waves under the swimmer, set each frame). Drops: a pooled point cloud, moved on the CPU while any fly.
 *  - Lit by the light on the land (main.ts climateIn.light): white foam by day, dim blue under the moon.
 *  - Nothing is drawn with nothing alive; nothing is made after loading (the materials are compiled in main.ts warmShaders
 *    through showFx). The Low preset has the rings and no drops.
 */
import * as THREE from 'three';
import { riverAt, waterFlowAt } from './Rivers.js';

const RINGS = 64, DROPS = 112;
const GRAVITY = -9.8;

const RING_VS = /* glsl */`
  attribute vec2 corner; attribute vec4 aRing; attribute vec4 aSize; // aRing: x, z, birth (s), strength; aSize: radius at the end (m), life (s), the way he went (rad, atan2(x, z)), 1 a wake's arc (open ahead)
  uniform float uTime; uniform vec4 uWater; // uWater: x, z it is taken at, the surface's height there, -
  uniform vec2 uSlope; // its rise per m along x, z
  uniform vec2 uFlow; // local river current drift (m/s)
  varying vec2 vCorner, vDir; varying float vFade, vK, vArc, vSeed;
  void main() {
    float age = uTime - aRing.z, k = age / aSize.y;
    if (k < 0.0 || k >= 1.0 || aRing.w <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; } // (not alive: off the screen)
    float r = aSize.x * (0.16 + 0.84 * pow(k, 0.56));
    vec2 center = aRing.xy + uFlow * (age * 0.55);
    vec2 xz = center + corner * r;
    vec3 p = vec3(xz.x, uWater.z + dot(uSlope, xz - uWater.xy) + 0.032, xz.y);
    vCorner = corner; vK = k; vFade = aRing.w * (1.0 - k) * (1.0 - k) * smoothstep(0.0, 0.07, k);
    vDir = vec2(sin(aSize.z), cos(aSize.z)); vArc = aSize.w; vSeed = fract(aRing.z * 7.31);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;
const RING_FS = /* glsl */`
  uniform vec3 uLight; varying vec2 vCorner, vDir; varying float vFade, vK, vArc, vSeed;
  void main() {
    float d = length(vCorner);
    if (d > 1.0) discard;
    float a = atan(vCorner.y, vCorner.x);
    // Subtle organic radial wobble so expanding ripples look liquid rather than compass-drawn
    float wobble = 0.028 * sin(a * 7.0 + vSeed * 29.0) + 0.018 * cos(a * 13.0 - vSeed * 19.0);
    float dr = clamp(d + wobble * (0.4 + 0.6 * vK), 0.0, 1.0);
    float w = mix(0.16, 0.052, vK); // (a ring starts frothy and thins as it spreads)
    // Primary crisp expanding foam crest
    float ring1 = smoothstep(1.0, 1.0 - w * 0.45, dr) * smoothstep(1.0 - w * 1.75, 1.0 - w * 0.65, dr);
    // Secondary trailing echo ripple inside the primary crest
    float ring2 = 0.62 * smoothstep(0.70, 0.70 - w * 0.40, dr) * smoothstep(0.70 - w * 1.55, 0.70 - w * 0.60, dr) * (1.0 - vK * 0.75);
    // Third faint inner capillary ripple
    float ring3 = 0.34 * smoothstep(0.44, 0.44 - w * 0.35, dr) * smoothstep(0.44 - w * 1.4, 0.44 - w * 0.55, dr) * (1.0 - vK);
    // Aerated whitewater core burst when a hand/foot/plunge first breaks the surface
    float coreBurst = smoothstep(0.58, 0.05, dr) * pow(1.0 - vK, 2.4) * 0.55 * (1.0 - vArc * 0.65);
    float breakup = 0.58 + 0.42 * sin(a * 9.0 + vSeed * 41.0) * sin(a * 5.0 - vSeed * 17.0);
    float foam = (ring1 + ring2 + ring3) * breakup + coreBurst * (0.7 + 0.3 * breakup);
    if (vArc > 0.5) {
      // V-wake chevron: open ahead of swimmer, brightest along trailing shoulder arcs
      float ahead = dot(vCorner / max(d, 1e-3), vDir);
      foam *= smoothstep(0.32, -0.22, ahead) * (0.72 + 0.42 * smoothstep(-0.85, -0.15, ahead));
    }
    vec3 tint = mix(vec3(0.76, 0.92, 0.98), vec3(0.98, 0.99, 1.0), clamp(foam, 0.0, 1.0));
    gl_FragColor = vec4(uLight * tint, clamp(foam * vFade * 0.54, 0.0, 0.88));
  }`;

function softDot() {
  const c = document.createElement('canvas'); c.width = c.height = 24;
  const g = c.getContext('2d')!, gr = g.createRadialGradient(12, 12, 0, 12, 12, 12);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.42, 'rgba(240,250,255,0.82)');
  gr.addColorStop(0.75, 'rgba(215,240,255,0.28)');
  gr.addColorStop(1, 'rgba(210,238,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 24, 24);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** What SwimFx.update needs of the swimmer each frame. */
export interface Swimmer {
  /** afloat in the sea or a deep river (not wading, climbing or on land) */ floating: boolean;
  x: number; z: number; /** his heading (atan2(x, z)) */ yaw: number; /** m/s over the water */ speed: number;
  /** optional: true when wading through shallow water */ wading?: boolean;
  /** optional: swimmer world Y for automatic shallow-water wading detection */ y?: number;
}

export class SwimFx {
  private ringMesh: THREE.Mesh; private ringA: Float32Array; private sizeA: Float32Array; private nextRing = 0;
  private U = {
    uTime: { value: 0 },
    uWater: { value: new THREE.Vector4() },
    uSlope: { value: new THREE.Vector2() },
    uFlow: { value: new THREE.Vector2() },
    uLight: { value: new THREE.Color(1, 1, 1) },
  };
  private drops: THREE.Points; private dp: Float32Array; private dv: Float32Array; private dl: Float32Array; private dm: Float32Array; private dc: Float32Array; private drag: Float32Array; private dFloor: Float32Array;
  private nextDrop = 0; private liveDrops = 0;
  private clock = 0; private lastRing = -9; private wakeT = 0; private sprayT = 0; private wadeT = 0; private side = 1; private detail = 1;
  private water = new THREE.Vector3(); // (the surface where the swimmer is: height, slope x, slope z)
  private flow = { x: 0, z: 0 };

  /**
   * @param scene where the rings and drops are drawn
   * @param waterAt the sea's surface where it is drawn (world/Land.js waterAt)
   */
  constructor(scene: THREE.Scene, private waterAt: (x: number, z: number, out: THREE.Vector3) => THREE.Vector3) {
    // rings: RINGS quads, corners -1..1, written when one starts
    const g = new THREE.BufferGeometry(), corner = new Float32Array(RINGS * 4 * 2), idx: number[] = [];
    for (let i = 0; i < RINGS; i++) {
      corner.set([-1, -1, 1, -1, 1, 1, -1, 1], i * 8);
      const o = i * 4; idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
    }
    this.ringA = new Float32Array(RINGS * 4 * 4); this.sizeA = new Float32Array(RINGS * 4 * 4).fill(1);
    g.setAttribute('corner', new THREE.BufferAttribute(corner, 2));
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RINGS * 4 * 3), 3)); // (unused by the shader; three wants one)
    g.setAttribute('aRing', new THREE.BufferAttribute(this.ringA, 4)); g.setAttribute('aSize', new THREE.BufferAttribute(this.sizeA, 4));
    g.setIndex(idx);
    const m = new THREE.ShaderMaterial({ uniforms: this.U, vertexShader: RING_VS, fragmentShader: RING_FS, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.ringMesh = new THREE.Mesh(g, m); this.ringMesh.frustumCulled = false; this.ringMesh.visible = false; this.ringMesh.renderOrder = 3; this.ringMesh.name = 'swimRings';
    // drops
    const dg = new THREE.BufferGeometry();
    this.dp = new Float32Array(DROPS * 3).fill(-1e5); this.dv = new Float32Array(DROPS * 3);
    this.dl = new Float32Array(DROPS); this.dm = new Float32Array(DROPS).fill(1);
    this.dc = new Float32Array(DROPS * 4); this.drag = new Float32Array(DROPS); this.dFloor = new Float32Array(DROPS);
    dg.setAttribute('position', new THREE.BufferAttribute(this.dp, 3)); dg.setAttribute('color', new THREE.BufferAttribute(this.dc, 4));
    this.drops = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.095, map: softDot(), vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true }));
    this.drops.frustumCulled = false; this.drops.visible = false; this.drops.renderOrder = 4; this.drops.name = 'swimDrops';
    scene.add(this.ringMesh, this.drops);
  }

  /** Sample water surface height & slope at (x, z), seamlessly supporting both elevated rivers and the ocean. */
  private surfaceAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    this.waterAt(x, z, out);
    const rv = riverAt(x, z);
    if (rv && rv.d <= rv.hw + 1.6 && rv.L > out.x) {
      out.set(rv.L, 0, 0);
    }
    return out;
  }

  /** Graphics detail: 0 (Low) rings only, 1 and up with drops. */
  setDetail(d: number) { this.detail = d; }

  /**
   * A ring on the water at (x, z).
   * @param size its radius when it is gone (m) @param life s @param strength 0..1
   * @param wake the way he swims (rad, atan2(x, z)): a wake's arc, open ahead of him; null a whole ring
   */
  ring(x: number, z: number, size = 0.9, life = 1.4, strength = 1, wake: number | null = null) {
    const i = this.nextRing; this.nextRing = (i + 1) % RINGS;
    for (let v = 0; v < 4; v++) { const o = (i * 4 + v) * 4; this.ringA[o] = x; this.ringA[o + 1] = z; this.ringA[o + 2] = this.clock; this.ringA[o + 3] = strength; this.sizeA[o] = size; this.sizeA[o + 1] = life; this.sizeA[o + 2] = wake ?? 0; this.sizeA[o + 3] = wake == null ? 0 : 1; }
    const g = this.ringMesh.geometry; g.attributes.aRing.needsUpdate = g.attributes.aSize.needsUpdate = true; // (a few hundred bytes, only when a ring starts)
    this.lastRing = Math.max(this.lastRing, this.clock + life); this.ringMesh.visible = true;
  }

  /**
   * Drops thrown up off the water at (x, z): n of them, up to `power` m/s; `dir` (rad, atan2(x, z)) leans them that way.
   */
  splash(x: number, z: number, n = 5, power = 2.2, dir: number | null = null) {
    const W = this.surfaceAt(x, z, this.water);
    // Keep ring plane synced when plunging from a height into an elevated river or ocean
    this.U.uWater.value.set(x, z, W.x, 0);
    this.U.uSlope.value.set(W.y, W.z);
    if (power >= 2.4) {
      // Lively aerated plunge collar on forceful water entry
      this.ring(x, z, 1.3 + power * 0.35, 1.35, Math.min(1, 0.55 + power * 0.12));
    }
    if (this.detail < 1) return;
    const y = W.x + 0.04;
    const fl = waterFlowAt(x, z, this.flow);
    const count = Math.min(n + (power >= 2.6 ? 4 : 0), DROPS);
    for (let k = 0; k < count; k++) {
      const i = this.nextDrop; this.nextDrop = (i + 1) % DROPS;
      if (this.dl[i] <= 0) this.liveDrops++;
      const fineMist = (k & 3) === 0; // 25% fine rising spray droplets with air drag, 75% heavier ballistic droplets
      const a = Math.random() * Math.PI * 2;
      const out = (fineMist ? (0.18 + Math.random() * 0.45) : (0.28 + Math.random() * 0.72)) * power * 0.52;
      const up = power * (fineMist ? (0.68 + Math.random() * 0.58) : (0.48 + Math.random() * 0.48));
      const o = i * 3;
      const lx = dir == null ? 0 : Math.sin(dir) * power * 0.38, lz = dir == null ? 0 : Math.cos(dir) * power * 0.38;
      this.dp[o] = x + Math.sin(a) * (0.08 + Math.random() * 0.12);
      this.dp[o + 1] = y;
      this.dp[o + 2] = z + Math.cos(a) * (0.08 + Math.random() * 0.12);
      this.dv[o] = Math.sin(a) * out + lx + fl.x * 0.45;
      this.dv[o + 1] = up;
      this.dv[o + 2] = Math.cos(a) * out + lz + fl.z * 0.45;
      this.drag[i] = fineMist ? 2.4 : 0.65;
      this.dFloor[i] = W.x - 0.02;
      this.dl[i] = this.dm[i] = (2 * up / -GRAVITY) * (fineMist ? 1.25 : 1.05) + 0.08;
    }
    this.drops.visible = true;
  }

  /**
   * Each frame: the rings follow the waves/river surface, the wake is laid behind a swimmer or wader, drops fly.
   * @param s the swimmer (or null: no one in the water) @param light the light on the land (linear)
   */
  update(dt: number, s: Swimmer | null, light: THREE.Color) {
    this.clock += dt; this.U.uTime.value = this.clock;
    let activeWater = false;
    if (s) {
      if (s.floating) {
        activeWater = true;
        const W = this.surfaceAt(s.x, s.z, this.water);
        this.U.uWater.value.set(s.x, s.z, W.x, 0);
        this.U.uSlope.value.set(W.y, W.z);
        const fl = waterFlowAt(s.x, s.z, this.flow);
        this.U.uFlow.value.set(fl.x, fl.z);
        // the wake: expanding V-rings off each shoulder in turn as he moves through the water
        if (s.speed > 0.6 && (this.wakeT -= dt) <= 0) {
          this.wakeT = 0.24 * 3 / Math.max(2.8, s.speed); this.side = -this.side;
          const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), o = 0.34 * this.side;
          this.ring(s.x + fx * 0.28 + fz * o, s.z + fz * 0.28 - fx * o, 0.92 + 0.14 * s.speed, 1.75, 0.88, s.yaw);
        } else if (s.speed <= 0.6 && (this.wakeT -= dt) <= 0) {
          this.wakeT = 0.95;
          this.ring(s.x, s.z, 1.25, 2.0, 0.52);
        }
        // Energetic fast-swim shoulder spray droplets
        if (s.speed > 2.2 && (this.sprayT -= dt) <= 0) {
          this.sprayT = 0.22;
          const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), o = 0.38 * this.side;
          this.splash(s.x + fx * 0.25 + fz * o, s.z + fz * 0.25 - fx * o, 3, 1.35 + Math.min(1.0, s.speed * 0.16), s.yaw);
        }
      } else if (s.wading || s.y !== undefined) {
        const W = this.surfaceAt(s.x, s.z, this.water);
        const inShallow = s.wading || (s.y !== undefined && s.y < W.x + 0.15 && s.y > W.x - 1.15);
        if (inShallow) {
          activeWater = true;
          this.U.uWater.value.set(s.x, s.z, W.x, 0);
          this.U.uSlope.value.set(W.y, W.z);
          const fl = waterFlowAt(s.x, s.z, this.flow);
          this.U.uFlow.value.set(fl.x, fl.z);
          if (s.speed > 0.35 && (this.wadeT -= dt) <= 0) {
            this.wadeT = Math.max(0.18, 0.52 / Math.max(1.2, s.speed));
            this.side = -this.side;
            const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), o = 0.22 * this.side;
            const wx = s.x + fz * o, wz = s.z - fx * o;
            this.ring(wx, wz, 0.68 + 0.10 * s.speed, 1.15, 0.62);
            if (s.speed > 1.8) this.splash(wx, wz, 3, 1.15 + Math.min(0.8, s.speed * 0.12), s.yaw);
          }
        }
      }
    }
    this.U.uLight.value.copy(light);
    if (this.ringMesh.visible && this.clock > this.lastRing && !activeWater) this.ringMesh.visible = false; // (all gone)
    if (!this.liveDrops) return;
    const P = this.dp, V = this.dv, C = this.dc, DR = this.drag, FL = this.dFloor;
    for (let i = 0; i < DROPS; i++) {
      if (this.dl[i] <= 0) continue;
      const l = (this.dl[i] -= dt), o = i * 3, q = i * 4;
      if (l <= 0) { this.liveDrops--; P[o + 1] = -1e5; C[q + 3] = 0; continue; }
      const damp = Math.max(0, 1 - DR[i] * dt);
      V[o] *= damp; V[o + 2] *= damp;
      V[o + 1] += GRAVITY * dt;
      P[o] += V[o] * dt; P[o + 1] += V[o + 1] * dt; P[o + 2] += V[o + 2] * dt;
      if (P[o + 1] < FL[i] && V[o + 1] < 0) {
        this.dl[i] = 0; this.liveDrops--; P[o + 1] = -1e5; C[q + 3] = 0; continue;
      }
      const lifeK = Math.min(1, l / this.dm[i] * 2.8);
      C[q] = light.r * 0.90; C[q + 1] = light.g * 0.96; C[q + 2] = light.b; C[q + 3] = 0.90 * lifeK;
    }
    const g = this.drops.geometry; g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true;
    if (!this.liveDrops) this.drops.visible = false;
  }

  /** Show both (in front of the camera) so their shaders are built while loading (main.ts warmShaders); returns the undo. */
  showFx() {
    const r = this.ringMesh.visible, d = this.drops.visible; this.ringMesh.visible = this.drops.visible = true;
    return () => { this.ringMesh.visible = r; this.drops.visible = d; };
  }
}
