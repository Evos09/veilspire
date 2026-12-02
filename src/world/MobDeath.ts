/**
 * How a slain creature leaves the world (world/Mobs.js Mob.die / updateDead play the fall itself).
 * Author: Claude.
 *
 *  - The crumble (addDissolve): every lit material of a mob gets, once at load, a pass that cuts the body away piece by
 *    piece along a noise, with a glowing rim on the cut and a tint the body takes first (grey ash, the Pale's bleached
 *    white, a Warden's light). Its uniforms are the mob's own and sit at zero while it lives, so its shader is the one
 *    compiled at load: nothing is compiled or built when something dies.
 *  - Bodies (Deaths.add): a body lies LINGER s (less when many lie near you, and on the Low preset); over the cap the
 *    oldest goes at once.
 *  - What a body goes with (lookOf): a Warden into light of its element; a creature of a land still under the Pale into
 *    pale motes; elsewhere what its land is made of (meadow fluff, fireflies, autumn leaves, glass glints, ash and
 *    embers, snow, sand, sea-light, rust and sparks, dusk petals).
 *  - Particles: two pooled point clouds (flakes drawn over the scene, motes added as light), made at load, written only
 *    while something is in the air; with nothing in the air they are not drawn at all.
 */
import * as THREE from 'three';
import { BOSS_SITES } from '../data/world.js';

// ---------------------------------------------------------------- the crumble
/** Per-mob uniforms of the crumble. uDis: x the cut (0 whole .. 1 gone), y the rim's width, z the tint, w noise cells per model unit. */
export interface DissolveUniforms { uDis: { value: THREE.Vector4 }; uDisTint: { value: THREE.Color }; uDisEdge: { value: THREE.Color } }
export const dissolveUniforms = (): DissolveUniforms => ({ uDis: { value: new THREE.Vector4(0, 0.08, 0, 4) }, uDisTint: { value: new THREE.Color() }, uDisEdge: { value: new THREE.Color() } });

const PARS = /* glsl */`
uniform vec4 uDis; uniform vec3 uDisTint, uDisEdge; varying vec3 vDisP;
float veilDisH(vec3 p) { p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float veilDisV(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(veilDisH(i), veilDisH(i + vec3(1, 0, 0)), f.x), mix(veilDisH(i + vec3(0, 1, 0)), veilDisH(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(veilDisH(i + vec3(0, 0, 1)), veilDisH(i + vec3(1, 0, 1)), f.x), mix(veilDisH(i + vec3(0, 1, 1)), veilDisH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`;
// (the noise is only worked out while the body is going: a living one pays one uniform test per pixel)
const CUT = /* glsl */`
float veilDisN = 2.0;
if (uDis.x > 0.0) { vec3 q = vDisP * uDis.w; veilDisN = 0.62 * veilDisV(q) + 0.38 * veilDisV(q * 2.9 + 7.1); if (veilDisN < uDis.x) discard; }`;
const TINT = /* glsl */`
if (uDis.z > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, uDisTint * (0.45 + 0.75 * dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114))), uDis.z);`;
const EDGE = /* glsl */`
if (uDis.x > 0.0) totalEmissiveRadiance += uDisEdge * (1.0 - smoothstep(0.0, uDis.y, veilDisN - uDis.x));`;

const patched = new WeakSet<THREE.Material>();
/**
 * Give a mob's lit material the crumble, driven by that mob's uniforms; its own onBeforeCompile (the rim light) still
 * runs first. Unlit materials are left alone (false): they are hidden with the body.
 */
export function addDissolve(mat: THREE.Material, U: DissolveUniforms): boolean {
  const m = mat as THREE.Material & { isMeshStandardMaterial?: boolean; isMeshToonMaterial?: boolean; isMeshLambertMaterial?: boolean; isMeshPhongMaterial?: boolean };
  if (patched.has(mat) || !(m.isMeshStandardMaterial || m.isMeshToonMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) return false;
  patched.add(mat);
  const own = mat.onBeforeCompile, key = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    own.call(mat, sh, r);
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vDisP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDisP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>${PARS}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>${CUT}`)
      .replace('#include <color_fragment>', `#include <color_fragment>${TINT}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>${EDGE}`);
  };
  mat.customProgramCacheKey = () => `dissolve1|${key.call(mat)}`;
  mat.needsUpdate = true;
  return true;
}

// ---------------------------------------------------------------- what a body goes with
/** flake: drawn over the scene (ash, leaves, petals, snow, sand); mote: added as light (fireflies, glints, the Pale). */
export interface Look { tint: THREE.Color; edge: THREE.Color; flake: THREE.Color | null; mote: THREE.Color | null; fall: number }
const look = (tint: string, edge: string, edgeK: number, flake: string | null, mote: string | null, fall = 1): Look =>
  ({ tint: new THREE.Color(tint), edge: new THREE.Color(edge).multiplyScalar(edgeK), flake: flake ? new THREE.Color(flake) : null, mote: mote ? new THREE.Color(mote) : null, fall });
const LAND: Record<string, Look> = {
  plains: look('#b8a878', '#ffe6a0', 1.2, '#f0e6c8', null, 0.35), // seed fluff, drifting
  marches: look('#4a5a38', '#c8ff70', 1.6, '#6a7a48', '#d0ff70', 0.6), // fireflies out of the mire
  amberwood: look('#7a4a24', '#ffa040', 1.6, '#d8822c', null, 0.9), // autumn leaves
  glasswind: look('#9aa8b8', '#b8f0ff', 1.8, null, '#c8f4ff'), // glints of glass
  caldera: look('#2a2624', '#ff6a1a', 2.2, '#4a4440', '#ff8030', 1.2), // ash and embers
  frost: look('#d0dcea', '#a0d8ff', 1.3, '#f0f6ff', null, 0.7), // snow
  dunes: look('#c09870', '#ffd890', 1.2, '#d8b080', null, 1.4), // sand, running down
  coast: look('#2e5a62', '#60ffe0', 1.8, null, '#7affe8'), // sea-light
  ruins: look('#5a4030', '#ffb040', 1.8, '#7a5236', '#ffc060', 1.3), // rust flakes and sparks
  duskbloom: look('#5a3a6a', '#ff90e0', 1.6, '#ff9ad8', null, 0.5), // dusk petals
};
const PALE = look('#d4d8e2', '#c8d8ff', 1.5, null, '#e4eaf6'); // the Pale takes back its own: bleached, then pale motes
const LIGHT = new Map<string, Look>(); // a Warden: its element's light (data/mobs.js colours[1])
const REGION_OF = new Map(BOSS_SITES.map(b => [b.region, b.warden]));
/**
 * The look a body goes with.
 * @param def its MOBS entry @param boss a Warden @param region the land it lies in (Land.regionAt) @param freed the freed Wardens
 */
export function lookOf(def: { id: string; colors: string[] }, boss: boolean, region: string | undefined, freed: readonly string[]): Look {
  if (boss) {
    let L = LIGHT.get(def.id);
    if (!L) { const c = new THREE.Color(def.colors[1]); L = { tint: c.clone().lerp(new THREE.Color('#fff'), 0.45), edge: c.clone().multiplyScalar(4), flake: null, mote: c.clone().lerp(new THREE.Color('#fff'), 0.3), fall: 0 }; LIGHT.set(def.id, L); }
    return L;
  }
  const w = region ? REGION_OF.get(region) : undefined;
  if (w && !freed.includes(w)) return PALE;
  return LAND[region ?? ''] ?? LAND.plains;
}

// ---------------------------------------------------------------- particles
const _c = new THREE.Color();
function softDot() {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d')!, gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/** A pool of points. kind 0 flutters and settles (its fall: Look.fall), 1 rises as light, 2 is a puff of dust. */
class Cloud {
  readonly pts: THREE.Points;
  private pos: Float32Array; private col: Float32Array; private vel: Float32Array; private life: Float32Array; private max: Float32Array;
  private base: Float32Array; private kind: Uint8Array; private fall: Float32Array; private next = 0; live = 0;
  constructor(scene: THREE.Scene, readonly N: number, readonly add: boolean, size: number, map: THREE.Texture) {
    const g = new THREE.BufferGeometry(), k = add ? 3 : 4;
    this.pos = new Float32Array(N * 3).fill(-1e5); this.col = new Float32Array(N * k);
    this.vel = new Float32Array(N * 3); this.life = new Float32Array(N); this.max = new Float32Array(N).fill(1); this.base = new Float32Array(N * 3); this.kind = new Uint8Array(N); this.fall = new Float32Array(N);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.col, k)); // (flakes: rgba, the alpha fades them)
    this.pts = new THREE.Points(g, new THREE.PointsMaterial({ size, map, vertexColors: true, transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, sizeAttenuation: true }));
    this.pts.frustumCulled = false; this.pts.visible = false; this.pts.renderOrder = 4; this.pts.name = add ? 'deathMotes' : 'deathFlakes'; scene.add(this.pts);
  }
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, c: THREE.Color, life: number, kind: number, fall = 1) {
    const i = this.next; this.next = (this.next + 1) % this.N;
    if (this.life[i] <= 0) this.live++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z; this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.base[i * 3] = c.r; this.base[i * 3 + 1] = c.g; this.base[i * 3 + 2] = c.b; this.life[i] = this.max[i] = life; this.kind[i] = kind; this.fall[i] = fall;
    this.pts.visible = true;
  }
  update(dt: number, t: number) {
    if (!this.live) return;
    const P = this.pos, V = this.vel, C = this.col, k = this.add ? 3 : 4;
    for (let i = 0; i < this.N; i++) {
      if (this.life[i] <= 0) continue;
      const l = (this.life[i] -= dt), o = i * 3;
      if (l <= 0) { this.live--; P[o + 1] = -1e5; C.fill(0, i * k, i * k + k); continue; }
      const kind = this.kind[i], drag = kind === 2 ? 2.4 : kind === 1 ? 0.5 : 1.1;
      V[o + 1] += (kind === 1 ? 0.35 : kind === 2 ? -1.5 : -1.8 * this.fall[i]) * dt; // (motes rise, flakes settle at their own pace)
      const d = Math.max(0, 1 - drag * dt); V[o] *= d; V[o + 1] *= kind === 1 ? 1 : d; V[o + 2] *= d;
      const sway = kind === 0 ? Math.sin(t * 2.7 + i * 1.7) * 0.5 * dt : 0; // (a leaf or a petal rocks as it falls)
      P[o] += V[o] * dt + sway; P[o + 1] += V[o + 1] * dt; P[o + 2] += V[o + 2] * dt - sway * 0.6;
      const f = l / this.max[i], a = Math.min(1, (1 - f) * 8) * Math.min(1, f * 2.5); // in fast, out slowly
      if (this.add) { C[o] = this.base[o] * a; C[o + 1] = this.base[o + 1] * a; C[o + 2] = this.base[o + 2] * a; }
      else { const q = i * 4; C[q] = this.base[o]; C[q + 1] = this.base[o + 1]; C[q + 2] = this.base[o + 2]; C[q + 3] = a * 0.9; }
    }
    const g = this.pts.geometry; g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = true;
    if (!this.live) this.pts.visible = false;
  }
}

// ---------------------------------------------------------------- bodies
/** The parts of world/Mobs.js's Mob that Deaths needs. */
export interface Body { dead: boolean; gone: boolean; still: boolean; deathT: number; decayAt: number; boss: boolean; pos: THREE.Vector3 }
export interface DeathsHost {
  scene: THREE.Scene;
  player: { pos: THREE.Vector3; shake: number };
  /** The land at a place (world/Land.js regionAt). */
  regionAt(x: number, z: number): { id: string } | null;
  /** The freed Wardens (inv.story.freed), read live. */
  freed(): readonly string[];
  /** A shock ring on the ground (player/Combat.js ring). */
  ring?(p: THREE.Vector3, r: number): void;
}
/** Bodies kept at once, by world detail (Low, Medium, High). */
const CAP = [6, 12, 16];
/** How long a body lies (s): [least, most], by world detail. */
const LINGER: [number, number][] = [[12, 18], [22, 38], [24, 40]];
const NEAR_R = 45; // m: bodies this close to you count toward "many"

export class Deaths {
  private flakes: Cloud; private motes: Cloud;
  private bodies: Body[] = [];
  private detail = 1; private t = 0;
  constructor(private host: DeathsHost) {
    const dot = softDot();
    this.flakes = new Cloud(host.scene, 420, false, 0.13, dot);
    this.motes = new Cloud(host.scene, 420, true, 0.17, dot);
  }
  /** World detail of the graphics preset: Low keeps fewer bodies, for less time, and throws half the particles. */
  setDetail(d: number) { this.detail = Math.max(0, Math.min(2, d | 0)); }
  /** Particles scaled by the preset. */
  count(n: number) { return Math.max(1, Math.round(n * (this.detail ? 1 : 0.5))); }
  /**
   * A body to keep: sets when it starts to go (its decayAt, in its own deathT seconds) and sends the oldest over the cap
   * on its way. Wardens are not kept: they go into light right after their fall (Mob.updateDead).
   */
  add(b: Body) {
    if (b.boss) return;
    const [lo, hi] = LINGER[this.detail], P = this.host.player.pos;
    let near = 0; for (const o of this.bodies) if (Math.abs(o.pos.x - P.x) < NEAR_R && Math.abs(o.pos.z - P.z) < NEAR_R) near++;
    b.decayAt = (lo + Math.random() * (hi - lo)) * THREE.MathUtils.clamp(1 - (near - 4) * 0.12, 0.45, 1); // (a field of bodies after a big fight clears sooner)
    this.bodies.push(b);
    while (this.bodies.length > CAP[this.detail]) { const o = this.bodies.shift()!; o.decayAt = Math.min(o.decayAt, o.deathT + (o.still ? 0 : 1.5)); }
  }
  /** It has gone, or lives again. */
  remove(b: Body) { const i = this.bodies.indexOf(b); if (i >= 0) this.bodies.splice(i, 1); }
  /** The look of a body of this kind lying at (x, z) (lookOf). */
  lookAt(def: { id: string; colors: string[] }, boss: boolean, x: number, z: number) { return lookOf(def, boss, this.host.regionAt(x, z)?.id, this.host.freed()); }
  /** Bodies lying now, for play-tests. */
  get lying() { return this.bodies.length; }
  /** One flake or mote of a look somewhere in a body's box (world centre c, half sizes h). */
  emit(L: Look, c: THREE.Vector3, h: THREE.Vector3, up = 1) {
    const x = c.x + (Math.random() * 2 - 1) * h.x, y = c.y + (Math.random() * 2 - 1) * h.y, z = c.z + (Math.random() * 2 - 1) * h.z;
    const useMote = L.mote && (!L.flake || Math.random() < 0.45);
    if (useMote) this.motes.spawn(x, y, z, (Math.random() - 0.5) * 0.6, (0.5 + Math.random() * 0.9) * up, (Math.random() - 0.5) * 0.6, L.mote!, 1.6 + Math.random() * 1.6, 1);
    else if (L.flake) this.flakes.spawn(x, y, z, (Math.random() - 0.5) * 1.1, 0.4 + Math.random() * 0.9, (Math.random() - 0.5) * 1.1, _c.copy(L.flake).multiplyScalar(0.8 + Math.random() * 0.4), 1.8 + Math.random() * 1.6, 0, L.fall);
  }
  /** Dust thrown up where a body hits the ground (r: about how far it reaches), in the colour of the ground there. */
  dust(p: THREE.Vector3, r: number, n: number, color: THREE.Color) {
    for (let i = 0, N = this.count(n); i < N; i++) {
      const a = Math.random() * Math.PI * 2, s = r * (0.6 + Math.random() * 0.8);
      this.flakes.spawn(p.x + Math.cos(a) * r * 0.4, p.y + 0.1, p.z + Math.sin(a) * r * 0.4, Math.cos(a) * s, 0.6 + Math.random() * 1.2, Math.sin(a) * s, color, 0.7 + Math.random() * 0.6, 2);
    }
  }
  /**
   * A Warden's body strikes the ground: the earth shakes under you (less with distance), a ring runs out and its element
   * bursts from it.
   */
  slam(p: THREE.Vector3, r: number, L: Look) {
    const P = this.host.player, d = Math.hypot(P.pos.x - p.x, P.pos.z - p.z);
    P.shake = Math.max(P.shake, 0.9 * THREE.MathUtils.clamp(1 - (d - r) / 70, 0.15, 1));
    this.host.ring?.(p, r * 1.6);
    for (let i = 0, N = this.count(90); i < N; i++) {
      const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 7;
      this.motes.spawn(p.x + Math.cos(a) * r * 0.5, p.y + 0.4 + Math.random() * r * 0.4, p.z + Math.sin(a) * r * 0.5, Math.cos(a) * s, 1 + Math.random() * 4, Math.sin(a) * s, L.mote ?? L.edge, 1.2 + Math.random() * 1.4, 1);
    }
  }
  /** A heavy body hitting the ground near you: a small shake (k: 0..1 how heavy). */
  thud(p: THREE.Vector3, k: number) {
    const P = this.host.player, d = Math.hypot(P.pos.x - p.x, P.pos.z - p.z);
    P.shake = Math.max(P.shake, 0.45 * k * THREE.MathUtils.clamp(1 - d / 35, 0, 1));
  }
  /** Per frame: the particles. */
  update(dt: number) { this.t += dt; this.flakes.update(dt, this.t); this.motes.update(dt, this.t); }
  /** For the frame drawn at load (main.ts warmShaders): both clouds drawn once, so neither compiles a shader at the first kill. Returns the undo. */
  showFx() {
    const c = [this.flakes.pts, this.motes.pts], was = c.map(p => p.visible);
    for (const p of c) p.visible = true;
    return () => c.forEach((p, i) => { p.visible = was[i]; });
  }
}

/** The one in the game (main.ts makes it); null in tools that build mobs without a world (the gallery). */
export let deaths: Deaths | null = null;
export function useDeaths(d: Deaths | null) { deaths = d; }
