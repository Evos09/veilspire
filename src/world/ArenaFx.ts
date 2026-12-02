/**
 * The air of each Warden's arena (world/Arenas.js ARENA_THEME `fx`): pollen over the oak circle, marsh-lights over the
 * drowned deck, amber leaves falling round the eldest tree, stormglass glinting on the wind, embers off the forge,
 * frost glitter, sand streaming over the courtyard, sea-light rising off the reef, brass sparks, night-bloom petals.
 * Author: Claude.
 *  - One cloud of points for all ten, drawn only while you are within REACH m of an arena's heart, round the camera
 *    (each point wraps through a box about it) and only over that arena's ground. Every point's path is worked out in
 *    its vertex shader from the time: per frame nothing is written but a few uniforms.
 *  - Two materials share the cloud's geometry and its one program: kinds that glow are added as light, the rest
 *    (leaves, sand, petals) drawn over the scene in the sky's light.
 *  - The graphics preset's world detail sets how many are drawn (Low: a third of Medium's).
 */
import * as THREE from 'three';
import { ARENA_THEME } from './Arenas.js';

interface Kind {
  /** added as light (true) or drawn over the scene in its light */ add: boolean;
  /** two colours (linear), each point somewhere between */ a: [number, number, number]; b: [number, number, number];
  /** size (m), drift (m/s), sway (m), height of the layer (m), twinkle 0..1, shape 0 a soft dot / 1 a turning leaf, brightness by day / night */
  size: number; vel: [number, number, number]; sway: number; h: number; tw: number; shape: number; day: number; night: number;
}
const KINDS: Record<string, Kind> = {
  pollen: { add: true, a: [1, 0.86, 0.42], b: [0.66, 1, 0.4], size: 0.08, vel: [0.25, 0.06, 0.15], sway: 0.7, h: 7, tw: 0.3, shape: 0, day: 0.55, night: 0.8 },
  marsh: { add: true, a: [0.6, 1, 0.45], b: [0.3, 1, 0.8], size: 0.1, vel: [0.12, 0.05, -0.08], sway: 1.3, h: 5, tw: 1, shape: 0, day: 0.12, night: 1.5 },
  leaves: { add: false, a: [0.8, 0.3, 0.07], b: [0.95, 0.58, 0.14], size: 0.24, vel: [0.6, -0.9, 0.3], sway: 1.1, h: 14, tw: 0, shape: 1, day: 1, night: 1 },
  glass: { add: true, a: [0.7, 0.9, 1], b: [1, 1, 1], size: 0.07, vel: [2.4, 0.25, 0.9], sway: 0.6, h: 10, tw: 1, shape: 0, day: 1.3, night: 0.9 },
  embers: { add: true, a: [1, 0.32, 0.04], b: [1, 0.66, 0.18], size: 0.1, vel: [0.3, 1.4, 0.2], sway: 0.6, h: 16, tw: 0.6, shape: 0, day: 1.5, night: 2.4 },
  frost: { add: true, a: [0.78, 0.9, 1], b: [1, 1, 1], size: 0.06, vel: [0.6, -0.35, 0.3], sway: 0.8, h: 10, tw: 1, shape: 0, day: 1.1, night: 0.9 },
  sand: { add: false, a: [0.84, 0.68, 0.46], b: [0.95, 0.82, 0.6], size: 0.09, vel: [3.6, 0.12, 1.3], sway: 0.35, h: 3, tw: 0, shape: 0, day: 1, night: 1 },
  sea: { add: true, a: [0.15, 1, 0.82], b: [0.35, 0.78, 1], size: 0.1, vel: [0.1, 0.45, 0.05], sway: 0.8, h: 8, tw: 0.7, shape: 0, day: 0.35, night: 1.6 },
  sparks: { add: true, a: [1, 0.72, 0.28], b: [1, 0.94, 0.6], size: 0.055, vel: [0.2, -1.7, 0.1], sway: 0.3, h: 9, tw: 1, shape: 0, day: 1.3, night: 1.9 },
  petals: { add: false, a: [1, 0.6, 0.86], b: [0.84, 0.58, 1], size: 0.17, vel: [0.45, -0.5, 0.2], sway: 1.2, h: 10, tw: 0, shape: 1, day: 1, night: 1 },
};
const N = 1200, COUNT = [400, 900, 1200]; // points made, and drawn by world detail (Low, Medium, High)
const REACH = 75, BOX = 26; // m: within this of an arena's heart its air shows; half the box the points wrap through round the camera
const AREA = 49; // m from the heart: the air thins out past the arena's rim

const VERT = /* glsl */`
attribute vec4 aSeed;
uniform float uTime, uSize, uSway, uH, uBox, uArea, uTw, uScale, uFade;
uniform vec3 uCam, uCenter, uVel, uColA, uColB;
varying vec3 vCol; varying float vA, vRot;
void main() {
  vec3 box = vec3(uBox * 2.0, uH, uBox * 2.0), o = vec3(uCam.x - uBox, uCenter.y, uCam.z - uBox);
  float ph = aSeed.w * 6.2831853;
  vec3 p = aSeed.xyz * box + uVel * uTime * (0.65 + 0.7 * aSeed.w);
  p.x += sin(uTime * 0.9 + ph * 3.0) * uSway; p.z += cos(uTime * 0.7 + ph * 2.0) * uSway; p.y += sin(uTime * 1.3 + ph) * uSway * 0.3;
  vec3 rel = mod(p - o, box), w = o + rel;
  float e = min(min(rel.x, box.x - rel.x), min(rel.z, box.z - rel.z)); // (fades in and out at the box's sides, where it wraps)
  float a = smoothstep(0.0, 4.0, e) * smoothstep(0.0, 0.12, rel.y / uH) * (1.0 - smoothstep(0.82, 1.0, rel.y / uH));
  a *= 1.0 - smoothstep(uArea - 6.0, uArea + 4.0, length(w.xz - uCenter.xz));
  a *= mix(1.0, 0.25 + 0.75 * pow(0.5 + 0.5 * sin(uTime * (2.0 + aSeed.w * 6.0) + ph * 7.0), 2.0), uTw);
  vA = a * uFade; vCol = mix(uColA, uColB, fract(aSeed.w * 13.7)); vRot = uTime * (0.6 + aSeed.w * 1.4) + ph;
  vec4 mv = modelViewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = vA > 0.003 ? clamp(uSize * (0.6 + 0.8 * fract(aSeed.w * 7.31)) * uScale / -mv.z, 0.0, 48.0) : 0.0;
}`;
const FRAG = /* glsl */`
uniform float uShape; uniform vec3 uLight;
varying vec3 vCol; varying float vA, vRot;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float m;
  if (uShape > 0.5) { float c = cos(vRot), s = sin(vRot); q = mat2(c, -s, s, c) * q; q.x *= 2.4; m = smoothstep(0.5, 0.38, length(q)); } // a leaf or a petal, turning
  else m = exp(-dot(q, q) * 16.0);
  float a = m * vA; if (a < 0.01) discard;
  gl_FragColor = vec4(vCol * uLight, a);
}`;

/** The arenas the air belongs to: centre, floor height and its kind. */
export interface ArenaSite { warden: string; p: number[] }

export class ArenaFx {
  private geo = new THREE.BufferGeometry();
  private glow: THREE.Points; private flat: THREE.Points;
  private U = {
    uTime: { value: 0 }, uSize: { value: 0.1 }, uSway: { value: 0 }, uH: { value: 8 }, uBox: { value: BOX }, uArea: { value: AREA }, uTw: { value: 0 },
    uScale: { value: 600 }, uFade: { value: 0 }, uShape: { value: 0 }, uCam: { value: new THREE.Vector3() }, uCenter: { value: new THREE.Vector3() },
    uVel: { value: new THREE.Vector3() }, uColA: { value: new THREE.Color() }, uColB: { value: new THREE.Color() }, uLight: { value: new THREE.Color(1, 1, 1) },
  };
  private sites: { x: number; z: number; y: number; kind: Kind }[];
  private cur: { x: number; z: number; y: number; kind: Kind } | null = null;
  private fade = 0; private want = 0; private scanT = 0; private detail = 1;
  /**
   * @param sites the Warden arenas (data/world.js BOSS_SITES)
   * @param heightAt the ground (world/Land.js)
   */
  constructor(scene: THREE.Scene, sites: ArenaSite[], heightAt: (x: number, z: number) => number) {
    const seed = new Float32Array(N * 4); let h = 1;
    const rnd = () => { h = (h * 16807) % 2147483647; return h / 2147483647; };
    for (let i = 0; i < seed.length; i++) seed[i] = rnd();
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3)); // (unused: the shader places every point)
    this.geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
    const mat = (add: boolean) => new THREE.ShaderMaterial({ uniforms: this.U, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending });
    this.glow = new THREE.Points(this.geo, mat(true)); this.flat = new THREE.Points(this.geo, mat(false));
    for (const p of [this.glow, this.flat]) { p.frustumCulled = false; p.visible = false; p.renderOrder = 4; p.name = 'arenaAir'; scene.add(p); }
    this.sites = sites.map(s => ({ x: s.p[0], z: s.p[1], y: heightAt(s.p[0], s.p[1]), kind: KINDS[(ARENA_THEME as Record<string, { fx: string }>)[s.warden]?.fx] ?? KINDS.pollen }));
    this.setDetail(1);
  }
  /** World detail of the graphics preset (0 Low .. 2 High): how many points are drawn. */
  setDetail(d: number) { this.detail = d; this.geo.setDrawRange(0, COUNT[Math.max(0, Math.min(2, d))]); }
  /** Shader warm-up (main.ts warmShaders): both kinds shown at once; returns the undo. */
  showFx() { this.glow.visible = this.flat.visible = true; this.U.uFade.value = 1; return () => { this.glow.visible = this.flat.visible = false; this.U.uFade.value = 0; this.fade = 0; }; }
  /**
   * Per frame.
   * @param cam the camera @param day 0 night .. 1 day @param light the light on particles (main.ts climateIn.light, linear)
   * @param viewH the drawing buffer's height (px), for the points' size
   */
  update(dt: number, t: number, cam: THREE.PerspectiveCamera, day: number, light: THREE.Color, viewH: number) {
    if ((this.scanT -= dt) <= 0) { // which arena you are in (if any): every half second
      this.scanT = 0.5; let best = null, bd = REACH;
      for (const s of this.sites) { const d = Math.hypot(cam.position.x - s.x, cam.position.z - s.z); if (d < bd) { bd = d; best = s; } }
      if (best !== this.cur && this.fade <= 0.01) this.cur = best; // (switches only once the last one has faded)
      this.want = best === this.cur && best ? 1 : 0;
    }
    this.fade += (this.want - this.fade) * Math.min(1, dt * 0.8);
    const s = this.cur, on = !!s && this.fade > 0.01;
    this.glow.visible = on && s!.kind.add; this.flat.visible = on && !s!.kind.add;
    if (!on) return;
    const k = s!.kind, U = this.U;
    U.uTime.value = t % 3600; U.uFade.value = this.fade * (k.night + (k.day - k.night) * day);
    U.uSize.value = k.size; U.uSway.value = k.sway; U.uH.value = k.h; U.uTw.value = k.tw; U.uShape.value = k.shape;
    U.uVel.value.set(...k.vel); U.uColA.value.setRGB(...k.a); U.uColB.value.setRGB(...k.b);
    U.uCam.value.copy(cam.position); U.uCenter.value.set(s!.x, s!.y + (k.vel[1] < -0.2 ? 0 : 0.1), s!.z);
    if (k.add) U.uLight.value.setRGB(1, 1, 1); else U.uLight.value.copy(light);
    U.uScale.value = viewH / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
  }
}
