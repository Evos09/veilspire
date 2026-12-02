/**
 * Climate: what each land feels like, under the shared weather (world/Weather.ts). The Mirage Dunes (by day) and the
 * Emberdeep Caldera are hot, the Frostveil Peaks and everything above the snow line cold, the marshes and woods misty at
 * dawn; the rest temperate. No rain anywhere (the player had it taken out, twice).
 * Author: Claude.
 *
 * Twice a second the land round the camera is read: the region under it and eight points RING m out (so a border is
 * felt as it comes near), the height (the snow line) and the hour. The values main.ts reads (heat, cold, sand, ash,
 * mist, temp) then follow over FADE_S s, so walking, riding or travelling into another land fades it in, never a pop.
 *
 * What it draws, in one instanced draw animated in the vertex shader (no allocation per frame):
 *  - sand blowing low over the dunes in gusts: fine streaks and drifting sheets of dust; now and then a dust devil
 *    wandering over the sand some way off
 *  - ash sifting down and embers rising in the caldera
 *  - the wayfarer's breath in the cold: a puff of mist each time he breathes out, quicker when he runs
 * What it sounds like (noise through filters on the ambience bus, audio/Mixer.ts): a hiss of sand and a hot gusting
 * wind in the dunes, a low dry wind and crackling embers in the caldera, a wind howling in the peaks.
 * main.ts turns the rest into light: haze, a brighter sun and a warm grade in the heat, a cold blue-white in the peaks,
 * the heat shimmer and the frost or sweat at the screen's edge (render/Post.ts), the temperature on the HUD.
 * The graphics preset's world detail scales the sand and ash (Low: 40% of them).
 */
import * as THREE from 'three';
import { mixer } from '../audio/Mixer.js';
import { WIND } from '../render/Cloth.js';
import { POST_DEPTH } from '../render/Post.js';

/** What a land is like: °C at midday and how much colder at night; heat, cold, sand, ash, mist (dawn) 0..1. */
interface Place { t: number; swing: number; heat?: number; cold?: number; sand?: number; ash?: number; mist?: number }
const PLACES: Record<string, Place> = {
  plains: { t: 22, swing: 7, mist: 0.3 },
  marches: { t: 19, swing: 5, mist: 1 },
  amberwood: { t: 15, swing: 6, mist: 0.7 },
  glasswind: { t: 12, swing: 7 },
  caldera: { t: 44, swing: 4, heat: 0.85, ash: 1 },
  frost: { t: -8, swing: 6, cold: 1 },
  dunes: { t: 42, swing: 30, heat: 1, sand: 1 }, // (the desert night is cool: 12 °C)
  coast: { t: 23, swing: 5, mist: 0.15 },
  ruins: { t: 16, swing: 6, mist: 0.3 },
  duskbloom: { t: 17, swing: 5, mist: 0.6 },
  emerald: { t: 16, swing: 6, mist: 0.45 },
};
const SEA: Place = { t: 18, swing: 3 };
const SNOW_ALT = 330; // m: the snow line (world/Weather.ts, player/Buffs.ts, the terrain's snow in world/Land.js)
const RING = 90, READ_S = 0.5, FADE_S = 4; // m out to the ring's points; s between reads; s (1/e) the climate takes to follow
const BOX = 40, WRAP = 20; // m of air round the camera holding sand, ash and embers; the drift wraps every WRAP boxes
/** Instances of each kind, in draw order: sand streaks, dust sheets, ash, embers, a dust devil's puffs, breath. */
const KINDS: [number, number][] = [[0, 1600], [1, 160], [2, 900], [3, 260], [4, 380], [5, 14]];
/** The small, solid kinds (streaks, ash, embers) write depth, so the fog pass fogs each for its own distance and not for
 *  the hill or the sky behind it (against the sky they were halved and fogged away); the soft puffs do not (halos). */
const GRIT = new Set([0, 2, 3]);
const DEVIL_H = 16; // m tall at full strength

/** How hard the wind gusts now, 0 (a lull) .. 1 (a hard gust): a few slow waves, so gusts build and fall over seconds. */
export function gustAt(t: number) {
  const v = 0.5 + 0.32 * Math.sin(t * 0.37) + 0.18 * Math.sin(t * 1.13 + 1.7) + 0.22 * Math.sin(t * 0.071 + 4);
  return Math.min(1, Math.max(0, v)) ** 1.6;
}

const vert = /* glsl */`
  attribute vec4 aSeed; attribute vec2 aInfo; // random 0..1 x4; kind, rank among its kind (0..1)
  uniform float uTime, uBox, uSand, uAsh, uGust, uDetail;
  uniform vec2 uDrift, uWind, uSlope; uniform vec3 uLight, uGround; // uGround: the player's x, ground height, z
  uniform vec4 uDevil, uBreath, uBreathDir; // devil: base xyz, strength; breath: mouth xyz, s since it left; dir xyz, strength
  varying vec2 vUv; varying vec4 vCol; varying float vShape, vSeed, vViewZ; varying vec3 vWorld;
  vec2 wrapXZ(vec2 p) { return mod(p - cameraPosition.xz + uBox * 0.5, uBox) + cameraPosition.xz - uBox * 0.5; }
  void hide() { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vCol = vec4(0.0); }
  void main() {
    float kind = aInfo.x, rank = aInfo.y;
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 c, ax = right, ay = up; vec2 size; vShape = 0.0; vSeed = aSeed.w * 17.0;
    vec3 sand = vec3(0.84, 0.66, 0.44) * uLight;
    // the drift each speed has gone, quantised so it wraps whole boxes (no jump when uDrift wraps)
    float k = (14.0 + floor(aSeed.w * 12.0)) / float(${WRAP});
    if (kind < 1.5) { // sand: 0 streaks low over the ground, 1 sheets of dust
      if (rank >= uSand * (0.25 + 0.75 * uGust) * uDetail) { hide(); return; }
      c.xz = wrapXZ(aSeed.xz * uBox + uDrift * k);
      float lift = kind < 0.5 ? aSeed.y * aSeed.y * aSeed.y * aSeed.y * 0.9 : 0.15 + aSeed.y * 0.45; // (most grains skip along within a hand of the sand)
      c.y = uGround.y + dot(uSlope, c.xz - uGround.xz) + 0.04 + lift + sin(uTime * 2.7 + aSeed.x * 50.0) * 0.1 * aSeed.y;
      if (kind < 0.5) { // a grain's streak, along the wind
        ax = normalize(vec3(uWind.x, 0.0, uWind.y) + 1e-5); ay = normalize(cross(ax, normalize(c - cameraPosition)));
        size = vec2(0.08 + 0.25 * aSeed.w * (0.4 + uGust), 0.007 + 0.006 * aSeed.y); vShape = 1.0;
        vCol = vec4(sand * 1.05, 0.4);
      } else { size = vec2(3.0 + 4.0 * aSeed.y, 0.4 + 0.7 * aSeed.z); vCol = vec4(sand * vec3(0.95, 0.85, 0.7), 0.075 * (0.25 + 0.75 * uGust)); } // (low, wide sheets streaming over the sand; drawn after the grade, so deeper in colour)
    } else if (kind < 3.5) { // the caldera: ash sifting down, embers rising and dying away
      if (rank >= uAsh * uDetail) { hide(); return; }
      bool ember = kind > 2.5;
      float h = 14.0, sp = ember ? 0.5 + 0.7 * aSeed.w : -(0.25 + 0.3 * aSeed.w), y = fract(aSeed.y + uTime * sp / h);
      c.xz = wrapXZ(aSeed.xz * uBox + uDrift * (6.0 + floor(aSeed.w * 8.0)) / float(${WRAP}));
      c.xz += vec2(sin(uTime * 0.9 + aSeed.z * 30.0), cos(uTime * 0.7 + aSeed.x * 30.0)) * (ember ? 0.5 : 0.8);
      c.y = cameraPosition.y - 5.0 + y * h;
      float edge = sin(y * 3.14159); // (fades in and out at the box's top and bottom, no pop where it wraps)
      if (ember) {
        float glow = edge * (0.55 + 0.45 * sin(uTime * (5.0 + 6.0 * aSeed.z) + aSeed.x * 40.0));
        size = vec2(0.025 + 0.03 * aSeed.z); vShape = 2.0; vCol = vec4(vec3(7.0, 2.1, 0.45) * glow, edge);
      } else { size = vec2(0.025 + 0.035 * aSeed.z); vCol = vec4(vec3(0.5, 0.48, 0.46) * uLight + 0.03, 0.9 * edge); } // (pale ash over the dark rock)
    } else if (kind < 4.5) { // a dust devil: puffs whirling up a leaning, snaking column
      if (uDevil.w < 0.01) { hide(); return; }
      float h = aSeed.y, spin = uTime * (3.4 - 1.8 * h) * (0.8 + 0.4 * aSeed.z) + aSeed.x * 6.2832;
      float r = 0.35 + 3.8 * h * h + 0.5 * aSeed.z + 0.25 * sin(uTime * 2.3 + aSeed.w * 9.0);
      c = uDevil.xyz + vec3(cos(spin) * r, h * ${DEVIL_H}.0 * (0.55 + 0.45 * uDevil.w), sin(spin) * r);
      c.xz += vec2(sin(uTime * 0.7 + h * 3.0), cos(uTime * 0.53 + h * 2.0)) * h * h * 2.5;
      bool grit = rank < 0.3;
      size = vec2(grit ? 0.12 + 0.1 * aSeed.w : 0.9 + 2.6 * h + 0.8 * aSeed.w);
      vCol = vec4(sand * (0.85 + 0.25 * aSeed.w), (grit ? 0.6 : 0.3 * (1.0 - 0.55 * h)) * uDevil.w);
    } else { // breath: a puff of mist leaving the mouth, spreading, rising a little and fading
      float age = uBreath.w - aSeed.x * 0.35;
      if (age < 0.0 || age > 1.6 || uBreathDir.w < 0.01) { hide(); return; }
      c = uBreath.xyz + uBreathDir.xyz * (0.9 * age - 0.25 * age * age) + (aSeed.yzw - 0.5) * 0.3 * age + vec3(0.0, 0.08 * age, 0.0);
      size = vec2(0.05 + 0.24 * age);
      vCol = vec4(vec3(0.82, 0.86, 0.92) * uLight, 0.5 * uBreathDir.w * (1.0 - age / 1.6) * smoothstep(0.0, 0.12, age)); // (a little greyer than snow: it shows against it too)
    }
    vec3 wp = c + ax * position.x * size.x + ay * position.y * size.y;
    float d = distance(wp, cameraPosition);
    if (kind < 3.5) vCol.a *= smoothstep(uBox * 0.5, uBox * 0.3, d) * smoothstep(kind > 0.5 && kind < 1.5 ? 4.0 : 0.4, kind > 0.5 && kind < 1.5 ? 9.0 : 1.4, d);
    else vCol.a *= smoothstep(0.3, 1.0, d);
    vUv = position.xy; vWorld = wp;
    vec4 mv = viewMatrix * vec4(wp, 1.0); vViewZ = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const frag = /* glsl */`
  #ifdef OVERLAY
  ${POST_DEPTH}
  #endif
  uniform float uCut; varying vec2 vUv; varying vec4 vCol; varying float vShape, vSeed, vViewZ; varying vec3 vWorld;
  float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5), b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5);
    float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5), d = fract(sin(dot(i + 1.0, vec2(127.1, 311.7))) * 43758.5);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
  void main() {
    float r = length(vUv), a;
    if (vShape > 1.5) { a = smoothstep(1.0, 0.0, r) * vCol.a; if (a < uCut) discard; gl_FragColor = vec4(vCol.rgb * (0.35 + 0.65 * smoothstep(0.7, 0.0, r)), a); return; } // an ember's hot core
    if (vShape > 0.5) a = (1.0 - abs(vUv.x)) * smoothstep(1.0, 0.3, abs(vUv.y)); // a streak, tapered at both ends
    else { a = smoothstep(1.0, 0.1, r); a *= a * (0.55 + 0.45 * vn(vUv * 2.2 + vSeed)); } // a soft, uneven puff
    a *= vCol.a;
    #ifdef OVERLAY
    a *= clamp((sceneViewZ() - vViewZ) / 1.2, 0.0, 1.0); // (behind the scene: hidden; where it meets the ground: fading out)
    if (a < uCut) discard;
    gl_FragColor = vec4(postFog(vCol.rgb, vWorld), a);
    #else
    if (a < uCut) discard;
    gl_FragColor = vec4(vCol.rgb, a);
    #endif
  }`;

/** Where the player is and what the world around him is doing (main.ts, every frame). */
export interface ClimateInput {
  x: number; z: number; alt: number; hour: number; day: number;
  /** the shared weather's sky (world/Weather.ts) */ sky: string;
  /** under a roof (a walk-in room): no sand, ash or breath, the wind muffled */ room: boolean;
  /** the player's model (breath leaves its head), the way he faces (atan2(x, z)) and how fast he moves (m/s) */ model: THREE.Object3D | null; facing: number; speed: number;
  /** the light on the particles: sky and sun together, linear */ light: THREE.Color;
}

export class Climate {
  /** 0..1 now: heat (sun-baked or volcanic), cold (the peaks, above the snow line), sand blowing, ash, dawn mist. */
  heat = 0; cold = 0; sand = 0; ash = 0; mist = 0;
  /** °C here now (the HUD). */
  temp = 20;
  /** Gust strength now, 0..1 (gustAt): sand, snow and the cloth's wind follow it. */
  gust = 0;
  /** Play-tests: take this region's climate wherever the camera is (null: the land's own). */
  force: string | null = null;
  /** The small solid kinds (depth written) and the soft puffs (see GRIT). */
  grit: THREE.Mesh; soft: THREE.Mesh;
  private u: Record<string, THREE.IUniform>;
  private land: { regionAt(x: number, z: number): { id: string } | null; heightAt(x: number, z: number): number };
  private tgt = { heat: 0, cold: 0, sand: 0, ash: 0, mist: 0, temp: 20 };
  private readT = 0; private first = true;
  private devil = { life: 0, age: 0, x: 0, z: 0, vx: 0, vz: 0, next: 25 };
  private breath = { age: 9, period: 3 };
  private detail = 1; private warming = false;
  private audio: { ctx: AudioContext; hiss: GainNode; hissF: BiquadFilterNode; hot: GainNode; hotF: BiquadFilterNode; howl: GainNode; howlF: BiquadFilterNode; howl2: GainNode; howl2F: BiquadFilterNode } | null = null;
  private audioT = 0; private crackleT = 0;

  /**
   * @param scene the world (the small solid kinds are drawn in it)
   * @param overlay where the soft puffs go: drawn after the fog (render/Post.ts overlay, depthUniforms); without it, the scene
   */
  constructor(scene: THREE.Scene, land: Climate['land'], overlay?: { scene: THREE.Scene; uniforms: Record<string, THREE.IUniform> }) {
    this.land = land;
    this.u = { uTime: { value: 0 }, uBox: { value: BOX }, uSand: { value: 0 }, uAsh: { value: 0 }, uGust: { value: 0 }, uDetail: { value: 0.8 },
      uDrift: { value: new THREE.Vector2() }, uWind: { value: new THREE.Vector2(WIND.x, WIND.z) }, uSlope: { value: new THREE.Vector2() }, uLight: { value: new THREE.Color(1, 1, 1) },
      uGround: { value: new THREE.Vector3() }, uDevil: { value: new THREE.Vector4() }, uBreath: { value: new THREE.Vector4(0, 0, 0, 9) }, uBreathDir: { value: new THREE.Vector4() } };
    // two draws of one program: the uniforms are the same objects, only the cut-off differs
    const make = (kinds: [number, number][], cut: number, depthWrite: boolean, name: string, into: THREE.Scene, extra: Record<string, THREE.IUniform> | null) => {
      const quad = new THREE.PlaneGeometry(2, 2), g = new THREE.InstancedBufferGeometry();
      g.index = quad.index; g.setAttribute('position', quad.getAttribute('position'));
      const n = kinds.reduce((s, [, c]) => s + c, 0), seed = new Float32Array(n * 4), info = new Float32Array(n * 2);
      for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
      let o = 0; for (const [kind, count] of kinds) for (let j = 0; j < count; j++, o++) { info[o * 2] = kind; info[o * 2 + 1] = (j + Math.random()) / count; } // (rank: the first share of a kind shows when there is only that much)
      g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4)); g.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 2)); g.instanceCount = n;
      const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: { ...this.u, ...extra, uCut: { value: cut } }, defines: extra ? { OVERLAY: 1 } : {},
        transparent: true, depthWrite, depthTest: !extra }));
      m.frustumCulled = false; m.name = name; m.renderOrder = depthWrite ? 9 : 5; m.visible = false; // (the depth writers after the other see-through things)
      into.add(m); return m;
    };
    this.grit = make(KINDS.filter(([k]) => GRIT.has(k)), 0.22, true, 'climate grit', scene, null);
    this.soft = make(KINDS.filter(([k]) => !GRIT.has(k)), 0.004, false, 'climate puffs', overlay?.scene ?? scene, overlay?.uniforms ?? null);
  }

  /** Graphics detail (GraphicsOptions.detail): how much sand and ash (Low 40%). */
  setDetail(d: number) { this.detail = d; this.u.uDetail.value = d > 1 ? 1 : d > 0 ? 0.8 : 0.4; }
  /** Shader warm-up (main.ts warmShaders): drawn while loading, so its first sand storm does not stall a frame. */
  showFx() { this.warming = true; this.grit.visible = this.soft.visible = true; return () => { this.warming = false; }; }

  /** The climate the land round (x, z) at this height and hour asks for: into tgt. */
  private read(x: number, z: number, alt: number, hour: number, day: number, sky: string) {
    const T = this.tgt; T.heat = T.cold = T.sand = T.ash = T.mist = T.temp = 0;
    const dawn = Math.max(0, 1 - Math.abs(hour - 6.5) / 2.6); // mist from about 4 to 9, thickest at half past six
    const chill = 0.5 + 0.5 * Math.cos((hour - 3) / 24 * Math.PI * 2); // 1 coldest before dawn (3:00) .. 0 warmest mid-afternoon (15:00)
    const sun = THREE.MathUtils.smoothstep(day, 0.35, 0.9);
    let wsum = 0;
    for (let i = 0; i < 9; i++) {
      const a = i * Math.PI / 4, px = i ? x + Math.cos(a) * RING : x, pz = i ? z + Math.sin(a) * RING : z, w = i ? 1 : 3;
      const P = PLACES[this.force ?? this.land.regionAt(px, pz)?.id ?? ''] ?? SEA;
      T.heat += w * (P.heat ?? 0) * (P.sand ? sun : 0.8 + 0.2 * day); // (sand: the desert's heat is the sun's; the caldera's its own)
      T.cold += w * (P.cold ?? 0); T.sand += w * (P.sand ?? 0) * (0.55 + 0.45 * day); T.ash += w * (P.ash ?? 0); T.mist += w * (P.mist ?? 0) * dawn;
      T.temp += w * (P.t - P.swing * (P.sand ? 1 - sun : chill)); // (the desert's warmth goes with the sun)
      wsum += w;
    }
    T.heat /= wsum; T.cold /= wsum; T.sand /= wsum; T.ash /= wsum; T.mist /= wsum; T.temp /= wsum;
    // above the snow line it is cold everywhere but on the volcano; thinner air is colder anyway
    const high = THREE.MathUtils.smoothstep(alt, SNOW_ALT - 40, SNOW_ALT + 40) * (1 - T.ash);
    T.cold = Math.max(T.cold, high); T.heat *= 1 - high;
    T.temp -= Math.max(0, alt - 150) * 0.015 + 6 * high;
    T.temp += sky === 'blizzard' ? -9 : sky === 'snow' ? -4 : sky === 'cloudy' ? -2 : 0;
    if (sky === 'snow' || sky === 'blizzard') T.mist = 0; // (the snow's own fog)
  }

  /** Per frame: follow the land's climate, move the sand, ash, the dust devil and the breath, set the wind's sound. */
  update(dt: number, t: number, o: ClimateInput) {
    if ((this.readT -= dt) <= 0) { this.readT = READ_S; this.read(o.x, o.z, o.alt, o.hour, o.day, o.sky); }
    const T = this.tgt, k = this.first ? 1 : 1 - Math.exp(-dt / FADE_S); this.first = false;
    this.heat += (T.heat - this.heat) * k; this.cold += (T.cold - this.cold) * k; this.sand += (T.sand - this.sand) * k;
    this.ash += (T.ash - this.ash) * k; this.mist += (T.mist - this.mist) * k; this.temp += (T.temp - this.temp) * k;
    this.gust = gustAt(t);
    const u = this.u, out = o.room ? 0 : 1, L = this.land;
    // the air: the wind's way is the grass's and the trees' (render/Cloth.ts WIND), harder in a gust
    const ws = 4 + 9 * this.gust, drift = u.uDrift.value as THREE.Vector2, lim = BOX * WRAP;
    drift.x = (drift.x + WIND.x * ws * dt) % lim; drift.y = (drift.y + WIND.z * ws * dt) % lim;
    (u.uWind.value as THREE.Vector2).set(WIND.x, WIND.z);
    u.uTime.value = t; u.uSand.value = this.sand * out; u.uAsh.value = this.ash * out; u.uGust.value = this.gust;
    (u.uLight.value as THREE.Color).copy(o.light);
    // the ground under the player and its slope, so the sand runs over the dune and not into or above it
    const h = L.heightAt(o.x, o.z);
    (u.uGround.value as THREE.Vector3).set(o.x, h, o.z);
    (u.uSlope.value as THREE.Vector2).set((L.heightAt(o.x + 4, o.z) - L.heightAt(o.x - 4, o.z)) / 8, (L.heightAt(o.x, o.z + 4) - L.heightAt(o.x, o.z - 4)) / 8);
    this.updateDevil(dt, o);
    this.updateBreath(dt, o);
    this.grit.visible = this.warming || (out > 0 && (this.sand > 0.01 || this.ash > 0.01));
    this.soft.visible = this.warming || (out > 0 && (this.sand > 0.01 || (u.uDevil.value as THREE.Vector4).w > 0.01 || (u.uBreathDir.value as THREE.Vector4).w > 0.01));
    if ((this.audioT -= dt) <= 0) { this.audioT = 0.1; this.sound(o.room, o.sky); }
  }

  /** Now and then on the open sand, by day: a dust devil out at 60-160 m, wandering downwind for 15-30 s. */
  private updateDevil(dt: number, o: ClimateInput) {
    const D = this.devil, v = this.u.uDevil.value as THREE.Vector4;
    if (D.life > 0) {
      D.age += dt; D.x += D.vx * dt; D.z += D.vz * dt;
      const fade = Math.min(1, D.age / 3, (D.life - D.age) / 4);
      if (D.age >= D.life || this.sand < 0.3) { D.life = 0; v.w = 0; return; }
      v.set(D.x, this.land.heightAt(D.x, D.z), D.z, Math.max(0, fade) * this.sand);
      return;
    }
    v.w = 0;
    if (this.sand < 0.6 || o.day < 0.5 || (D.next -= dt) > 0) return;
    D.next = 35 + Math.random() * 50;
    const a = Math.random() * Math.PI * 2, r = 60 + Math.random() * 100, x = o.x + Math.cos(a) * r, z = o.z + Math.sin(a) * r;
    if (this.force == null && this.land.regionAt(x, z)?.id !== 'dunes') return; // (only out on the sand)
    const sp = 1.5 + Math.random() * 2;
    Object.assign(D, { life: 15 + Math.random() * 15, age: 0, x, z, vx: WIND.x * sp + (Math.random() - 0.5), vz: WIND.z * sp + (Math.random() - 0.5) });
  }

  /** In the cold: he breathes out a puff of mist every few seconds (quicker when he runs), from his mouth, the way he faces. */
  private updateBreath(dt: number, o: ClimateInput) {
    const B = this.breath, at = this.u.uBreath.value as THREE.Vector4, dir = this.u.uBreathDir.value as THREE.Vector4;
    B.age += dt; at.w = B.age;
    const on = this.cold > 0.35 && !o.room && o.alt > -0.5 && o.model ? Math.min(1, (this.cold - 0.35) / 0.3) : 0;
    if (B.age < B.period) { if (!on && B.age > 1.6) dir.w = 0; return; }
    B.age = 0; at.w = 0; B.period = 3.3 - 1.7 * Math.min(1, o.speed / 8) + Math.random() * 0.4;
    if (!on) { dir.w = 0; return; }
    const m = o.model!, head = (m.userData.rig?.bones?.head as THREE.Object3D | undefined) ?? m;
    head.getWorldPosition(_v); _f.set(Math.sin(o.facing), 0, Math.cos(o.facing));
    _v.y += head === m ? 1.6 : 0.12; // (the head bone sits at the top of the neck: the mouth is a hand above it and in front)
    at.set(_v.x + _f.x * 0.14, _v.y, _v.z + _f.z * 0.14, 0);
    const puff = 0.35 + 0.35 * Math.min(1, o.speed / 8);
    dir.set(_f.x * puff + WIND.x * 0.15, -0.08, _f.z * puff + WIND.z * 0.15, on);
  }

  // ---------------------------------------------------------------- sound (started on the first update with audio)
  private sound(room: boolean, sky: string) {
    if (!this.audio) {
      const M = mixer(); if (!M) return;
      const loop = (type: BiquadFilterType, f: number, q: number) => { const l = M.loop('ambience', type, f, q); return [l.gain, l.filter] as const; };
      const [hiss, hissF] = loop('bandpass', 3200, 0.6), [hot, hotF] = loop('lowpass', 500, 0.8), [howl, howlF] = loop('bandpass', 620, 9), [howl2, howl2F] = loop('bandpass', 930, 12);
      this.audio = { ctx: M.ctx, hiss, hissF, hot, hotF, howl, howlF, howl2, howl2F };
    }
    const A = this.audio, c = A.ctx; if (c.state !== 'running') return;
    const now = c.currentTime, g = this.gust, inside = room ? 0.25 : 1, gale = sky === 'blizzard' ? 1 : sky === 'snow' ? 0.4 : 0;
    // the dunes: sand hissing over sand as the gust rises; a hot wind, its roar opening up in the gusts
    A.hiss.gain.setTargetAtTime(this.sand * (0.006 + 0.05 * g) * inside, now, 0.4);
    A.hissF.frequency.setTargetAtTime(2400 + 2200 * g, now, 0.5);
    A.hot.gain.setTargetAtTime((this.heat * 0.6 + this.ash * 0.4) * (0.02 + 0.06 * g) * inside, now, 0.6);
    A.hotF.frequency.setTargetAtTime(room ? 380 : 280 + 700 * g, now, 0.6);
    // the peaks: two whistling bands that rise and fall with the gusts, louder in falling snow, a scream in a blizzard
    const howl = this.cold * (0.004 + 0.03 * g + 0.04 * gale) * inside;
    A.howl.gain.setTargetAtTime(howl, now, 0.8); A.howl2.gain.setTargetAtTime(howl * 0.6, now, 1.1);
    A.howlF.frequency.setTargetAtTime(460 + 520 * g + 180 * Math.sin(now * 0.29), now, 0.9);
    A.howl2F.frequency.setTargetAtTime(760 + 640 * g + 220 * Math.sin(now * 0.41 + 1), now, 1.2);
    // the caldera: embers crackling and spitting somewhere near
    if (this.ash > 0.2 && !room && (this.crackleT -= 0.1) <= 0) {
      this.crackleT = 0.3 + Math.random() * 1.6;
      const M = mixer()!, p = Math.random() * 1.6 - 0.8;
      for (let i = 0, n = 1 + Math.floor(Math.random() * 3); i < n; i++) M.burst('ambience', now + i * 0.05 + Math.random() * 0.03, 0.01 + Math.random() * 0.02, 2600 + Math.random() * 2600, 1400, 0.025 * this.ash, 3, 'bandpass', p);
    }
  }
}
const _v = new THREE.Vector3(), _f = new THREE.Vector3();
