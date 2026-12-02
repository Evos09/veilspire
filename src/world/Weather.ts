/**
 * Weather: clear skies, overcast, and snow and blizzards (no rain or thunder: the player had them taken out, twice).
 * Author: Claude.
 *
 * The weather is chosen from the shared world clock (every WEATHER_PERIOD s) and the climate of the region the camera
 * is in, so everyone online sees the same sky. Snow falls only in the Frostveil Peaks and above SNOW_ALT m; a snow spell
 * below that line is simply a clear sky. Changes fade in over ~15 s. What a land itself is like (heat, sand, ash, the
 * cold of the heights, dawn mist) is world/Climate.ts's; in the cold, under a clear sky, the wind still lifts flurries
 * of snow off the slopes in its gusts.
 *
 * What it does:
 *  - snowflakes in a box round the camera (one instanced draw, animated in the vertex shader): flakes of many sizes, the
 *    big clumps falling slower, each swaying on its own; they drift with the wind and its gusts, and in a blizzard
 *    streak sideways past the eye. Only as many flakes as the snow needs are drawn (instanceCount), fewer on Low.
 *  - overcast: sunlight dims, fog thickens and turns grey, clouds cover the sky (main.ts reads `overcast`, `fog`,
 *    `precip`; a blizzard closes the view to a white-out there)
 *  - wind sound (Web Audio noise, no files)
 * Under a roof (a walk-in room) no snow falls.
 */
import * as THREE from 'three';
import { mixer } from '../audio/Mixer.js';
import { WIND } from '../render/Cloth.js';

export type Sky = 'clear' | 'cloudy' | 'snow' | 'blizzard';

const WEATHER_PERIOD = 300; // s of world time per weather spell
const SNOW_ALT = 330; // m: snow falls above this anywhere; below it only in the Frostveil Peaks
const N = 8000, BOX = 40, NEAR = 20, WRAP = 20; // flakes at most; boxes (m) round the camera: half the flakes fill a near one, thick and big, half a far one; the drift wraps every WRAP far boxes

/** Region climate: the chance of each weather (the rest is clear). */
const CLIMATE: Record<string, Partial<Record<Sky, number>>> = {
  plains: { cloudy: 0.2, snow: 0.14, blizzard: 0.06 },
  marches: { cloudy: 0.22, snow: 0.25, blizzard: 0.12 },
  amberwood: { cloudy: 0.2, snow: 0.16, blizzard: 0.06 },
  glasswind: { cloudy: 0.2, snow: 0.14, blizzard: 0.16 },
  caldera: { cloudy: 0.35 },
  frost: { cloudy: 0.25, snow: 0.35, blizzard: 0.15 },
  dunes: { cloudy: 0.15 },
  coast: { cloudy: 0.2, snow: 0.22, blizzard: 0.12 },
  ruins: { cloudy: 0.22, snow: 0.16, blizzard: 0.08 },
  duskbloom: { cloudy: 0.22, snow: 0.18, blizzard: 0.08 },
};
/** How each weather looks: overcast (0..1), precipitation amount (0..1), fog multiplier. */
const LOOK: Record<Sky, { over: number; precip: number; fog: number }> = {
  clear: { over: 0, precip: 0, fog: 1 },
  cloudy: { over: 0.55, precip: 0, fog: 1.4 },
  snow: { over: 0.7, precip: 0.55, fog: 2.4 },
  blizzard: { over: 0.95, precip: 1, fog: 4 },
};
const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const vert = /* glsl */`
  attribute vec4 aSeed; // x, y, z in the box (0..1); w: the flake (its size, speed, sway, which box)
  uniform float uTime, uFallT, uGale;
  uniform vec2 uDrift, uWind;
  varying float vA, vSeed; varying vec2 vUv;
  void main() {
    bool near = fract(aSeed.w * 11.3) < 0.55; float box = near ? ${NEAR}.0 : ${BOX}.0;
    float s = fract(aSeed.w * 7.13 + aSeed.x * 3.7), big = s * s * s; // most flakes small, a few big soft clumps
    float sp = (0.75 + 0.5 * fract(aSeed.w * 3.31)) * (1.0 - 0.4 * big);  // (and those fall slower)
    vec3 p = aSeed.xyz * box;
    p.y -= uFallT * sp;
    p.xz += uDrift * (14.0 + floor(fract(aSeed.w * 5.17) * 12.0)) / float(${WRAP}); // (quantised: whole boxes of both sizes when uDrift wraps)
    float sw = (0.25 + 0.9 * fract(aSeed.z * 5.3)) * (1.0 - 0.6 * uGale), f = 0.6 + fract(aSeed.y * 4.1);
    p.x += sin(uTime * f * 1.3 + aSeed.y * 40.0) * sw; p.z += cos(uTime * f + aSeed.x * 40.0) * sw; // each flake sways its own way
    p = mod(p - cameraPosition + box * 0.5, box) + cameraPosition - box * 0.5; // wrap round the camera
    // a camera-facing flake; in a gale stretched along its flight, so it streaks past
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 vel = vec3(uWind.x, -1.6 * sp, uWind.y);
    vec3 ax = normalize(mix(right, normalize(vel), uGale)), ay = normalize(cross(ax, normalize(p - cameraPosition)));
    ay = normalize(mix(up, ay, uGale));
    float d = distance(p, cameraPosition);
    float size = ((near ? 0.022 : 0.04) + 0.045 * big + 0.01 * aSeed.w) * (1.0 + 0.7 * uGale) * smoothstep(box * 0.5, box * 0.3, d) * smoothstep(0.8, 2.5, d); // (shrinks away at the box's edge and near the eye)
    vec3 wp = p + ax * position.x * size * (1.0 + uGale * length(vel) * 0.25) + ay * position.y * size;
    vUv = position.xy; vA = 0.9 + 0.2 * fract(aSeed.w * 2.9); vSeed = aSeed.z * 30.0;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }`;
// (the flakes are solid and write depth, so the fog pass fogs each one for its own distance, not for the hill or the
// sky behind it: a soft flake against the sky was halved and fogged away as part of it, and a soft edge let the unfogged
// ground through as a ring)
const frag = /* glsl */`
  uniform vec3 uLight; varying float vA, vSeed; varying vec2 vUv;
  void main() {
    float r2 = dot(vUv, vUv);
    if (r2 > 0.5 * (0.82 + 0.18 * cos(atan(vUv.y, vUv.x) * 6.0 + vSeed))) discard; // (a ragged edge, not a disc)
    gl_FragColor = vec4(vec3(0.92, 0.95, 1.0) * uLight * vA * (1.25 - 0.4 * r2), 1.0);
  }`;

export class Weather {
  /** The weather now. */
  sky: Sky = 'clear';
  /** The same, for Chemistry & Climbing. */
  type: Sky = 'clear';
  /** 0..1 grey cloud cover; fog multiplier; how hard it snows (0..1, the flurries the wind lifts included). */
  overcast = 0; fog = 1; precip = 0;
  /** 0..1: the sky's own snowfall (no flurries), and how much of a blizzard it is (main.ts: snow in the air, a white-out). */
  snowfall = 0; gale = 0;
  /**
   * Lightning flash, wet rocks, 0..1 wetness: with no rain these stay at nothing, so the fire, climbing, townsfolk and
   * Chemistry code that reads them (slipping, sheltering, a storm's lightning) never runs.
   */
  flash = 0; wet = false; wetness = 0;
  mesh: THREE.Mesh;
  private u: Record<string, THREE.IUniform>;
  private cur = { over: 0, precip: 0, fog: 1, gale: 0 };
  private audio: { ctx: AudioContext; wind: GainNode } | null = null;
  private detail = 1; private warming = false;
  /** Force a weather (debug / play-tests); null follows the clock. */
  force: Sky | null = null;
  /** The light on the flakes, linear (main.ts sets it with the climate's: about what the snow on the ground gets). */
  light = new THREE.Color(0.9, 0.9, 0.9);

  constructor(scene: THREE.Scene) {
    const quad = new THREE.PlaneGeometry(2, 2), g = new THREE.InstancedBufferGeometry();
    g.index = quad.index; g.setAttribute('position', quad.getAttribute('position'));
    const seed = new Float32Array(N * 4); for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4)); g.instanceCount = N;
    this.u = { uTime: { value: 0 }, uFallT: { value: 0 }, uGale: { value: 0 },
      uDrift: { value: new THREE.Vector2() }, uWind: { value: new THREE.Vector2(1.5, 0.6) }, uLight: { value: this.light } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: this.u }));
    this.mesh.frustumCulled = false; this.mesh.name = 'weather';
    scene.add(this.mesh);
  }

  /** Graphics detail (GraphicsOptions.detail): Low draws half the flakes. */
  setDetail(d: number) { this.detail = d; }
  /** Shader warm-up (main.ts warmShaders): drawn while loading, so the first snow does not stall a frame. */
  showFx() { this.warming = true; return () => { this.warming = false; }; }

  /** The weather the clock and climate give for a region at a world time. */
  static pick(region: string, worldT: number): Sky {
    const r = hash(Math.floor(worldT / WEATHER_PERIOD) * 13.7 + region.length * 3.1), c = CLIMATE[region] ?? {};
    let acc = 0;
    for (const k of ['blizzard', 'snow', 'cloudy'] as Sky[]) { acc += c[k] ?? 0; if (r < acc) return k; }
    return 'clear';
  }

  /**
   * Per frame.
   * @param region id of the region the camera is in
   * @param cam camera position; @param alt the player's height (snow line)
   * @param sheltered under a roof: no snow drawn
   * @param day 0 night .. 1 day
   * @param cold how cold the land is (world/Climate.ts): its wind lifts flurries of snow under a clear sky
   * @param gust how hard the wind gusts now (Climate.gust)
   */
  update(dt: number, t: number, worldT: number, region: string, cam: THREE.Vector3, alt: number, sheltered: boolean, _day: number, cold = 0, gust = 0) {
    let sky = this.force ?? Weather.pick(region, worldT);
    if ((sky === 'snow' || sky === 'blizzard') && region !== 'frost' && alt <= SNOW_ALT) sky = 'clear';
    this.sky = sky; this.type = sky;
    const L = LOOK[sky], k = Math.min(1, dt / 15), C = this.cur; // fade over ~15 s
    C.over += (L.over - C.over) * k; C.precip += (L.precip - C.precip) * k; C.fog += (L.fog - C.fog) * k; C.gale += ((sky === 'blizzard' ? 1 : 0) - C.gale) * k;
    this.overcast = C.over; this.fog = C.fog; this.snowfall = C.precip; this.gale = C.gale;
    // flurries: in the cold the gusts lift snow off the slopes even under a clear sky
    const snow = Math.min(1, C.precip + cold * (0.04 + 0.2 * gust) * (1 - C.precip));
    this.precip = snow;
    const u = this.u, ws = (1.2 + 2.5 * gust) * (1 + 2.5 * C.gale) + 2 * cold * gust, drift = u.uDrift.value as THREE.Vector2, lim = BOX * WRAP;
    drift.x = (drift.x + WIND.x * ws * dt) % lim; drift.y = (drift.y + WIND.z * ws * dt) % lim;
    (u.uWind.value as THREE.Vector2).set(WIND.x * ws, WIND.z * ws);
    u.uFallT.value = (u.uFallT.value + (1.4 + 2.2 * C.gale) * dt) % (BOX * 1000);
    u.uTime.value = t; u.uGale.value = C.gale;
    // as many flakes as the snow calls for (the rest are not drawn at all); Low draws half
    const g = this.mesh.geometry as THREE.InstancedBufferGeometry;
    g.instanceCount = this.warming ? 64 : Math.ceil(N * snow * (this.detail > 0 ? 1 : 0.5));
    this.mesh.visible = this.warming || (snow > 0.01 && !sheltered);
    this.sound(sheltered ? snow * 0.3 : snow, C.gale);
  }

  // ---------------------------------------------------------------- sound (Web Audio noise, started on first update)
  private sound(amount: number, gale: number) {
    if (!this.audio) {
      try {
        const M = mixer(); if (!M) return; // (the ambience bus of the shared mixer, audio/Mixer.ts)
        this.audio = { ctx: M.ctx, wind: M.loop('ambience', 'lowpass', 380).gain };
      } catch { return; } // no audio
    }
    const A = this.audio;
    A.wind.gain.setTargetAtTime((0.03 + 0.15 * gale) * Math.max(amount, this.cur.over * 0.5), A.ctx.currentTime, 1.2);
  }
}
