/**
 * Flowing rivers, arched timber-and-stone bridges, and towering frozen waterfalls across the 10 km world.
 *
 * Rivers follow the carved channels in data/lands.js (RIVERS) with a custom animated GLSL water surface
 * (directional current flow, layered normal ripples, frothy whitewater on steeper grades, soft bank foam,
 * Fresnel sky glints, and glacial vs emerald-teal water colour).
 * Bridges span key river crossings with solid walkable arched decks, stone piers, railings, and lanterns.
 * Frozen waterfalls tower down snowy mountain cliffs (FROZEN_FALLS) with fluted translucent ice cascades,
 * hanging icicle clusters, cracked frozen plunge pools, and snowdrifts.
 */
import * as THREE from 'three';
import { RIVERS, FROZEN_FALLS } from '../data/lands.js';
import { riverCourses } from './bake.worker.js';
import { buildRiverQuery, channel } from './riverCourse.js';
import { asset, loadTexture } from './Assets.js';

function pbrTex(url: string | null, srgb: boolean, rep = 2): THREE.Texture | undefined {
  if (!url) return undefined;
  const t = loadTexture(url, { srgb });
  t.repeat.set(rep, rep);
  return t;
}

let _riverQuery: { at(x: number, z: number): { d: number; hw: number; L: number; depth: number } | null } | null = null;
/** Fast O(1) grid lookup of the nearest river channel at (x, z): { d, hw, L, depth } or null. */
export function riverAt(x: number, z: number) {
  _riverQuery ??= buildRiverQuery(riverCourses());
  return _riverQuery.at(x, z);
}

interface FlowSeg {
  ax: number; az: number; bx: number; bz: number;
  aw: number; bw: number; tx: number; tz: number;
  speed: number;
}

const FLOW_CELL = 48;
let _flowCells: Map<number, FlowSeg[]> | null = null;

function flowCellKey(gi: number, gj: number): number {
  return (gi + 512) * 2048 + (gj + 512);
}

function getFlowCells(): Map<number, FlowSeg[]> {
  if (_flowCells) return _flowCells;
  const cells = new Map<number, FlowSeg[]>();
  const courses = riverCourses();
  for (const c of courses) {
    const line = c.line;
    const L = c.L;
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i], b = line[i + 1];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const len = Math.hypot(dx, dz) || 1;
      const tx = dx / len, tz = dz / len;
      const aw = a[2] * 0.5, bw = b[2] * 0.5;
      const hw = Math.max(aw, bw);
      const aL = L ? L[i] : 0, bL = L ? L[i + 1] : 0;
      const slope = Math.max(0, (aL - bL) / len);
      // Calm pools ~0.95-1.3 m/s, swift rapids ~2.5-4.5 m/s, cascade chutes capped at 6.2 m/s
      const speed = Math.min(6.2, 0.95 + Math.sqrt(slope) * 8.5 + (hw < 6.0 ? 0.32 : 0));
      const sg: FlowSeg = { ax: a[0], az: a[1], bx: b[0], bz: b[1], aw, bw, tx, tz, speed };
      const reach = hw + 2.0;
      const minGi = Math.floor((Math.min(a[0], b[0]) - reach) / FLOW_CELL);
      const maxGi = Math.floor((Math.max(a[0], b[0]) + reach) / FLOW_CELL);
      const minGj = Math.floor((Math.min(a[1], b[1]) - reach) / FLOW_CELL);
      const maxGj = Math.floor((Math.max(a[1], b[1]) + reach) / FLOW_CELL);
      for (let gj = minGj; gj <= maxGj; gj++) {
        for (let gi = minGi; gi <= maxGi; gi++) {
          const k = flowCellKey(gi, gj);
          let list = cells.get(k);
          if (!list) { list = []; cells.set(k, list); }
          list.push(sg);
        }
      }
    }
  }
  _flowCells = cells;
  return cells;
}

/**
 * Fast, zero-allocation lookup of the local river current velocity (vx, vz) in m/s at (x, z).
 * Returns (0, 0) outside rivers. Velocity is strongest along the center thalweg and tapers near banks.
 */
export function waterFlowAt(x: number, z: number, out = { x: 0, z: 0 }): { x: number; z: number } {
  const list = getFlowCells().get(flowCellKey(Math.floor(x / FLOW_CELL), Math.floor(z / FLOW_CELL)));
  if (!list) { out.x = 0; out.z = 0; return out; }
  let bestD = Infinity;
  let bestHw = 0;
  let bestTx = 0, bestTz = 0, bestSpd = 0;
  for (let i = 0; i < list.length; i++) {
    const sg = list[i];
    const vx = sg.bx - sg.ax, vz = sg.bz - sg.az;
    const len2 = vx * vx + vz * vz || 1;
    let u = ((x - sg.ax) * vx + (z - sg.az) * vz) / len2;
    if (u < 0) u = 0; else if (u > 1) u = 1;
    const dx = x - (sg.ax + vx * u), dz = z - (sg.az + vz * u);
    const d = Math.hypot(dx, dz);
    const hw = sg.aw + (sg.bw - sg.aw) * u;
    if (d < bestD && d <= hw + 0.6) {
      bestD = d; bestHw = hw;
      bestTx = sg.tx; bestTz = sg.tz; bestSpd = sg.speed;
    }
  }
  if (bestD === Infinity || bestHw <= 0) { out.x = 0; out.z = 0; return out; }
  // Parabolic cross-channel current profile: fastest in center, gentle eddy taper at banks
  const r = bestD / bestHw;
  const profile = r <= 1.0 ? (1.0 - r * r * 0.52) : Math.max(0, 0.48 * (1.0 - (bestD - bestHw) / 0.6));
  const spd = bestSpd * profile;
  out.x = bestTx * spd;
  out.z = bestTz * spd;
  return out;
}

export interface RiversHandle {
  group: THREE.Group;
  update(t: number, sunDir: THREE.Vector3, dayK: number): void;
}

const riverVert = /* glsl */`
  varying vec2 vUv;
  varying float vSlope;
  varying float vDepth;
  varying vec2 vTangent;
  varying vec3 vWorldPos;
  attribute float aSlope;
  attribute float aDepth;
  attribute vec2 aTangent;
  void main() {
    vUv = uv;
    vSlope = aSlope;
    vDepth = aDepth;
    vTangent = aTangent;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const riverFrag = /* glsl */`
  uniform float uTime;
  uniform float uDay;
  uniform vec3 uSunDir;
  uniform vec3 uShallow;
  uniform vec3 uDeep;
  uniform vec3 uAbsorb;
  uniform vec3 uBedTint;
  varying vec2 vUv;
  varying float vSlope;
  varying float vDepth;
  varying vec2 vTangent;
  varying vec3 vWorldPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  // Multi-octave dual-scroll wave height along river UVs (faster in steeper rapids, calmer in deep pools)
  float waveField(vec2 uv, float flow, float rapidK) {
    vec2 p1 = vec2(uv.x * 3.8, uv.y * 0.14 - flow * 0.42);
    vec2 p2 = vec2(uv.x * 7.6 + 1.7 + sin(uv.y * 0.08 - flow * 0.25) * 0.35, uv.y * 0.28 - flow * 0.86);
    vec2 p3 = vec2(uv.x * 15.5 - 2.3, uv.y * 0.56 - flow * 1.45);
    float w1 = vnoise(p1 * 2.2);
    float w2 = vnoise(p2 * 2.9);
    float w3 = vnoise(p3 * 3.6);
    return w1 * 0.50 + w2 * (0.34 + 0.08 * rapidK) + w3 * (0.16 + 0.10 * rapidK);
  }

  void main() {
    float rapidK = smoothstep(0.03, 0.20, vSlope);
    float poolK = smoothstep(0.95, 1.95, vDepth) * (1.0 - rapidK);
    float flow = uTime * (1.15 + vSlope * 4.6 - poolK * 0.32);

    // Analytical finite-difference normal from multi-octave dual-scroll ripples
    vec2 epsX = vec2(0.032, 0.0);
    vec2 epsY = vec2(0.0, 0.24);
    float hC = waveField(vUv, flow, rapidK);
    float hX = waveField(vUv + epsX, flow, rapidK);
    float hY = waveField(vUv + epsY, flow, rapidK);
    float bumpAmp = 0.52 + rapidK * 0.55 - poolK * 0.14;
    float dAcross = (hX - hC) * 4.2 * bumpAmp;
    float dAlong = (hY - hC) * 4.2 * bumpAmp;

    // Transform tangent-space ripple normal into world space using river flow tangent
    vec2 tang = normalize(vTangent + vec2(1e-5, 0.0));
    vec2 across = vec2(-tang.y, tang.x);
    vec3 N = normalize(vec3(
      across.x * dAcross + tang.x * dAlong,
      1.0,
      across.y * dAcross + tang.y * dAlong
    ));

    // Edge distance 0 at banks, 1 in center; perturbed organically so shoreline never looks ruler-straight
    float edgeRaw = 1.0 - abs(vUv.x * 2.0 - 1.0);
    float shoreWobble = (hC - 0.5) * 0.14;
    float edge = clamp(edgeRaw + shoreWobble * (1.0 - edgeRaw), 0.0, 1.0);

    // Local Beer-Lambert water depth (shallow pebble edges -> deep turquoise/indigo basins)
    float localDepth = max(0.04, vDepth * pow(edge, 0.72));
    vec3 transmittance = exp(-uAbsorb * localDepth);

    // Subtle animated refraction / caustic shimmer on shallow riverbeds
    float c1 = vnoise(vec2(vUv.x * 8.5 + dAcross * 0.6, vUv.y * 0.38 - flow * 0.36) * 2.5);
    float c2 = vnoise(vec2(vUv.x * 11.2 - dAlong * 0.5 + 3.4, vUv.y * 0.44 - flow * 0.52) * 2.8);
    float caustic = pow(clamp(1.0 - abs(c1 - c2) * 2.6, 0.0, 1.0), 3.0);
    float shallowMask = exp(-localDepth * 1.45);
    vec3 bedCol = uBedTint * (0.76 + 0.58 * caustic * shallowMask * (0.25 + 0.75 * uDay));

    // Blend refracted shallow bed through Beer-Lambert transmittance into rich deep basin color
    vec3 bodyCol = mix(uDeep, uShallow, smoothstep(1.85, 0.18, localDepth));
    vec3 waterCol = mix(bodyCol, bedCol, transmittance * 0.74) * (0.38 + 0.62 * uDay);

    // Schlick Fresnel sky reflection (zenith-to-horizon atmospheric gradient)
    vec3 V = normalize(cameraPosition - vWorldPos);
    float NdotV = max(dot(N, V), 0.0);
    float fresnel = 0.03 + 0.97 * pow(1.0 - NdotV, 4.0);
    vec3 skyHorizon = mix(vec3(0.14, 0.22, 0.36), vec3(0.76, 0.88, 0.98), uDay);
    vec3 skyZenith = mix(vec3(0.06, 0.11, 0.22), vec3(0.36, 0.64, 0.92), uDay);
    vec3 R = reflect(-V, N);
    vec3 skyCol = mix(skyHorizon, skyZenith, clamp(R.y * 1.3, 0.0, 1.0));
    waterCol = mix(waterCol, skyCol, clamp(fresnel * 0.68, 0.0, 0.78));

    // Dual-lobe sun specular: warm broad sheen + crisp animated wavelet sparkle glints
    vec3 H = normalize(uSunDir + V);
    float NdotH = max(dot(N, H), 0.0);
    float specBroad = pow(NdotH, 42.0) * 0.42;
    float specGlint = pow(NdotH, 240.0) * (1.25 + 0.65 * hC);
    vec3 sunTint = mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.96, 0.86), uDay);
    waterCol += sunTint * (specBroad + specGlint) * (0.28 + 0.72 * uDay);

    // Animated shoreline lapping foam + whitewater rapids + subtle riffle streaks
    float lapWave = sin(edgeRaw * 28.0 - uTime * 2.6 + hC * 6.0) * 0.5 + 0.5;
    float bankFoam = smoothstep(0.22, 0.015, edgeRaw) * smoothstep(0.30, 0.72, hC * 0.7 + lapWave * 0.3);
    float rapidFoam = rapidK * smoothstep(0.38, 0.74, hC) * 0.92;
    float riffleStreak = smoothstep(0.018, 0.07, vSlope) * smoothstep(0.64, 0.84, hC) * 0.32;
    float foam = clamp(bankFoam * 0.82 + rapidFoam + riffleStreak, 0.0, 0.95);
    vec3 foamCol = mix(vec3(0.84, 0.94, 0.98), vec3(0.97, 0.99, 1.0), foam) * (0.44 + 0.56 * uDay);
    vec3 finalCol = mix(waterCol, foamCol, foam);

    // Smooth Beer-Lambert shoreline transparency: crystal-clear pebble edges, rich opaque deep pools
    float depthAlpha = 1.0 - exp(-localDepth * 2.15);
    float alpha = smoothstep(0.0, 0.11, edgeRaw) * clamp(0.46 + depthAlpha * 0.48 + fresnel * 0.24 + foam * 0.34, 0.0, 0.96);
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

/**
 * The water's surface along a course (world/riverCourse.js, levels from bake.worker.js riverCourses): a ribbon at the
 * level the channel was cut for, a little wider than the water so its edges tuck under the banks.
 */
function buildRiverRibbon(
  course: { line: number[][]; L: ArrayLike<number> },
  mat: THREE.ShaderMaterial,
): { mesh: THREE.Mesh; samples: { x: number; y: number; z: number; tx: number; tz: number; w: number }[] } {
  const { line, L } = course;
  const samples: { x: number; y: number; z: number; tx: number; tz: number; w: number }[] = [];
  for (let i = 0; i < line.length; i++) {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    samples.push({ x: line[i][0], y: L[i], z: line[i][1], tx: (b[0] - a[0]) / l, tz: (b[1] - a[1]) / l, w: line[i][2] });
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const slopes: number[] = [];
  const depths: number[] = [];
  const tangents: number[] = [];
  const indices: number[] = [];
  let dist = 0;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (i > 0) dist += Math.hypot(s.x - samples[i - 1].x, s.z - samples[i - 1].z);
    const prev = samples[Math.max(0, i - 1)], next = samples[Math.min(samples.length - 1, i + 1)];
    const segD = Math.max(1, Math.hypot(next.x - prev.x, next.z - prev.z));
    const slope = Math.max(0, (prev.y - next.y) / segD);
    const chDepth = channel(s.w * 0.5).depth;

    const nx = -s.tz, nz = s.tx;
    const hw = s.w * 0.5 + 0.9; // (past the water's edge, under the bank: riverCourse.js channel)
    positions.push(s.x - nx * hw, s.y, s.z - nz * hw);
    positions.push(s.x + nx * hw, s.y, s.z + nz * hw);
    uvs.push(0, dist, 1, dist);
    slopes.push(slope, slope);
    depths.push(chDepth, chDepth);
    tangents.push(s.tx, s.tz, s.tx, s.tz);

    if (i < samples.length - 1) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      indices.push(a, b, c, b, d, c); // (counter-clockwise seen from above: the other way round the surface faced down and was culled from every view)
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aSlope', new THREE.Float32BufferAttribute(slopes, 1));
  geo.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
  geo.setAttribute('aTangent', new THREE.Float32BufferAttribute(tangents, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 1;
  return { mesh, samples };
}

/**
 * Animated falling-water cascade shader: multi-layer velocity streaks accelerating down the cliff face,
 * frothy crest lip, sunlit rim translucency, and churning whitewater veil.
 */
function makeWaterfallMat(glacial: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uDay: { value: 1 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
      uColor: { value: new THREE.Color(glacial ? '#8cd8f2' : '#52b8c8') },
      uDeepColor: { value: new THREE.Color(glacial ? '#2e7ba2' : '#1f6f84') },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uDay;
      uniform vec3 uSunDir, uColor, uDeepColor;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        // Gravity acceleration: falling streaks stretch and speed up from crest (v=0) to plunge (v=1)
        float accel = 1.0 + vUv.y * 0.65;
        float s1 = vn(vec2(vUv.x * 12.0, vUv.y * 3.8 * accel - uTime * 3.6));
        float s2 = vn(vec2(vUv.x * 24.0 + 3.1, vUv.y * 8.2 * accel - uTime * 6.2));
        float s3 = vn(vec2(vUv.x * 42.0 - 1.7, vUv.y * 14.0 * accel - uTime * 9.5));
        float streaks = s1 * 0.46 + s2 * 0.34 + s3 * 0.20;
        float edge = 1.0 - abs(vUv.x * 2.0 - 1.0);
        float crest = smoothstep(0.18, 0.0, vUv.y) * (0.72 + 0.28 * s2);
        float plunge = smoothstep(0.70, 1.0, vUv.y) * (0.82 + 0.18 * s1);
        float ribbons = smoothstep(0.32, 0.72, streaks) * 0.86;
        float foam = clamp(ribbons + crest * 0.9 + plunge * 0.95, 0.0, 1.0);

        // Sunlit rim glow & translucent turquoise core
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vNormalW);
        float rim = pow(1.0 - abs(dot(N, V)), 2.2);
        vec3 core = mix(uDeepColor, uColor, clamp(0.45 + s1 * 0.55, 0.0, 1.0));
        vec3 water = mix(core, vec3(0.95, 0.985, 1.0), foam);
        float sunWrap = max(dot(N, uSunDir) * 0.5 + 0.5, 0.0);
        water += vec3(0.24, 0.34, 0.38) * rim * (0.35 + 0.65 * sunWrap);
        water *= (0.44 + 0.56 * uDay);

        // Feather vertical edges cleanly with streak breakup
        float edgeFade = smoothstep(0.0, 0.18, edge + (s2 - 0.5) * 0.08);
        float alpha = edgeFade * clamp(0.68 + foam * 0.30, 0.0, 0.97);
        gl_FragColor = vec4(water, alpha);
      }`,
  });
}

/** Shared animated foam-collar shader for wet boulders protruding through river rapids and plunge pools. */
function makeRockFoamMat(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uDay: { value: 1 } },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uDay;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0 || r < 0.32) discard;
        float ang = atan(p.y, p.x);
        float wave = sin(r * 18.0 - uTime * 4.4 + sin(ang * 5.0) * 1.4) * 0.5 + 0.5;
        float ring = smoothstep(1.0, 0.56, r) * smoothstep(0.32, 0.50, r);
        // Stronger wake froth on the downstream side (p.y > 0 in rotated local plane)
        float wake = 0.72 + 0.28 * smoothstep(-0.3, 0.6, p.y);
        float a = ring * (0.42 + 0.58 * wave) * wake * 0.78;
        gl_FragColor = vec4(vec3(0.93, 0.97, 1.0) * (0.46 + 0.54 * uDay), a);
      }`,
  });
}

/** Build a multi-layered living waterfall with curved falling curtain, inner translucent core, churning plunge pool, mist, and wet boulders. */
function buildRiverCascade(
  samples: { x: number; y: number; z: number; tx: number; tz: number; w: number }[],
  i0: number,
  i1: number,
  wfMat: THREE.ShaderMaterial,
  rockMat: THREE.Material,
  rockFoamMat: THREE.ShaderMaterial,
  animUniforms: { uTime: THREE.IUniform; uDay: THREE.IUniform }[],
): THREE.Group {
  const g = new THREE.Group();
  const top = samples[i0], bot = samples[i1];
  const dropH = Math.max(2.5, top.y - bot.y);

  // 1. Curved falling-water curtain bridging the upper river crest seamlessly into the lower plunge pool
  const makeCurtainGeo = (archScale: number, widthScale: number, yOffset: number) => {
    const pos: number[] = [], uvs: number[] = [], idx: number[] = [];
    const count = i1 - i0 + 1;
    for (let k = 0; k < count; k++) {
      const s = samples[i0 + k];
      const v = k / Math.max(1, count - 1);
      const nx = -s.tz, nz = s.tx;
      const hw = s.w * (0.50 + 0.14 * v) * widthScale;
      const arch = Math.sin(v * Math.PI) * Math.min(2.1, dropH * 0.17) * archScale;
      // Seamless connection: tuck crest back slightly into upper river lip and plunge foot below lower pool surface
      const lead = k === 0 ? -0.55 : k === count - 1 ? 0.35 : 0;
      const yTuck = k === 0 ? 0.06 : k === count - 1 ? -0.65 : 0.32 + arch * 0.26;
      const px = s.x + s.tx * (arch + lead);
      const py = s.y + yTuck + yOffset;
      const pz = s.z + s.tz * (arch + lead);
      pos.push(px - nx * hw, py, pz - nz * hw);
      pos.push(px + nx * hw, py, pz + nz * hw);
      uvs.push(0, v, 1, v);
      if (k < count - 1) {
        const a = k * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };

  // Outer frothy aerated cascade veil + inner core sheet for volumetric parallax depth
  const curtainOuter = new THREE.Mesh(makeCurtainGeo(1.0, 1.0, 0.0), wfMat);
  curtainOuter.renderOrder = 2;
  g.add(curtainOuter);
  const curtainInner = new THREE.Mesh(makeCurtainGeo(0.52, 0.90, -0.14), wfMat);
  curtainInner.renderOrder = 2;
  g.add(curtainInner);

  // 2. Churning plunge-pool foam turbulence at the waterfall base (multi-ring organic whitewater)
  const poolR = Math.max(5.2, bot.w * 0.78);
  const foamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uDay: { value: 1 } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uDay;
      varying vec2 vUv;
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float ang = atan(p.y, p.x);
        float n = vn(vec2(ang * 2.4 + uTime * 0.4, r * 6.5 - uTime * 2.6));
        float ring1 = sin(r * 18.0 - uTime * 5.6 + n * 2.4) * 0.5 + 0.5;
        float ring2 = sin(r * 10.0 - uTime * 3.4 - n * 1.8) * 0.5 + 0.5;
        float coreBoil = smoothstep(0.55, 0.05, r) * (0.65 + 0.35 * n);
        float fade = (1.0 - r * r) * smoothstep(1.0, 0.14, r);
        float froth = clamp(coreBoil + (ring1 * 0.55 + ring2 * 0.45) * 0.72, 0.0, 1.0);
        vec3 col = mix(vec3(0.84, 0.94, 0.98), vec3(0.97, 0.99, 1.0), froth) * (0.46 + 0.54 * uDay);
        gl_FragColor = vec4(col, fade * froth * 0.90);
      }`,
  });
  animUniforms.push(foamMat.uniforms as { uTime: THREE.IUniform; uDay: THREE.IUniform });
  const foam = new THREE.Mesh(new THREE.CircleGeometry(poolR, 24), foamMat);
  foam.rotation.x = -Math.PI / 2;
  foam.position.set(bot.x + bot.tx * 0.4, bot.y + 0.12, bot.z + bot.tz * 0.4);
  foam.renderOrder = 2;
  g.add(foam);

  // 3. Rising spray & billowing waterfall mist sprites
  const M = 28;
  const mPos = new Float32Array(M * 3), mSeed = new Float32Array(M * 3);
  for (let i = 0; i < M; i++) {
    const a = (i / M) * Math.PI * 2;
    const mr = poolR * (0.16 + ((i * 37) % 10) * 0.082);
    mPos[i * 3] = bot.x + Math.cos(a) * mr;
    mPos[i * 3 + 1] = bot.y + 0.35;
    mPos[i * 3 + 2] = bot.z + Math.sin(a) * mr;
    mSeed[i * 3] = i / M;
    mSeed[i * 3 + 1] = Math.cos(a) * 0.75 + bot.tx * 0.45;
    mSeed[i * 3 + 2] = Math.sin(a) * 0.75 + bot.tz * 0.45;
  }
  const mGeo = new THREE.BufferGeometry();
  mGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
  mGeo.setAttribute('aSeed', new THREE.BufferAttribute(mSeed, 3));
  const mistMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uDay: { value: 1 } },
    vertexShader: /* glsl */`
      attribute vec3 aSeed;
      uniform float uTime;
      varying float vA;
      void main() {
        float life = fract(aSeed.x + uTime * 0.26);
        float rise = pow(life, 0.78) * 7.6;
        vec3 p = position + vec3(aSeed.y * life * 4.2, rise, aSeed.z * life * 4.2);
        vA = sin(life * 3.14159) * 0.40;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((640.0 + life * 1050.0) / max(-mv.z, 2.0), 8.0, 64.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uDay;
      varying float vA;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        if (r > 1.0) discard;
        float soft = pow(1.0 - r * r, 2.0);
        gl_FragColor = vec4(vec3(0.93, 0.97, 1.0) * (0.45 + 0.55 * uDay), soft * vA);
      }`,
  });
  animUniforms.push(mistMat.uniforms as { uTime: THREE.IUniform; uDay: THREE.IUniform });
  const mist = new THREE.Points(mGeo, mistMat);
  mist.renderOrder = 3;
  g.add(mist);

  // 4. Wet dark boulders flanking the waterfall crest & plunge pool (with foam collars at the plunge base)
  for (const s of [top, bot]) {
    const nx = -s.tz, nz = s.tx;
    for (const side of [-1, 1]) {
      const r = 1.2 + Math.abs(Math.sin(s.x * 0.13 + side)) * 1.25;
      const bx = s.x + nx * side * (s.w * 0.56 + r * 0.32);
      const bz = s.z + nz * side * (s.w * 0.56 + r * 0.32);
      const b = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), rockMat);
      b.position.set(bx, s.y - 0.25, bz);
      b.scale.set(1.28, 0.78, 1.15);
      b.rotation.set(side * 0.3, s.x * 0.05, 0.2);
      b.castShadow = true; b.receiveShadow = true;
      g.add(b);
      if (s === bot) {
        const collar = new THREE.Mesh(new THREE.PlaneGeometry(r * 3.4, r * 3.4), rockFoamMat);
        collar.rotation.x = -Math.PI / 2;
        collar.rotation.z = Math.atan2(s.tx, s.tz);
        collar.position.set(bx, s.y + 0.08, bz);
        collar.renderOrder = 2;
        g.add(collar);
      }
    }
  }
  return g;
}

type BridgeStyle = 'shrine_arch' | 'suspension' | 'stone_arch' | 'timber_log';

interface BridgeMats {
  stone: THREE.Material;
  stoneDark: THREE.Material;
  wood: THREE.Material;
  woodDark: THREE.Material;
  rail: THREE.Material;
  brass: THREE.Material;
  rope: THREE.Material;
  glow: THREE.Material;
}

/** Build a river bridge anchored flush into BOTH riverbanks with deep foundation skirts, zero Z-fighting, & terrain-matched approach ramps. */
function buildRiverBridge(
  col: any,
  cx: number,
  waterY: number,
  cz: number,
  tx: number,
  tz: number,
  spanWidth: number,
  hNeg: number,
  hPos: number,
  hNegOuter: number,
  hPosOuter: number,
  mats: BridgeMats,
  style: BridgeStyle,
): THREE.Group {
  const g = new THREE.Group();
  // Bridge crosses perpendicular to river flow (tx, tz)
  const bx = -tz, bz = tx;
  const yaw = Math.atan2(bx, bz);
  const span = Math.max(18, spanWidth * 1.56);
  const rampLen = 4.2;
  const deckW = style === 'timber_log' ? 4.4 : style === 'suspension' ? 4.6 : 5.4;
  // Base Y sits cleanly at the bank average so local end heights (relNeg, relPos) match real terrain!
  const yStart = Math.max(waterY + 0.55, hNeg);
  const yEnd = Math.max(waterY + 0.55, hPos);
  const baseY = (yStart + yEnd) * 0.5;
  const relNeg = yStart - baseY;
  const relPos = yEnd - baseY;
  const minClear = Math.max(0, (waterY + 1.6) - baseY);
  const archH = style === 'suspension'
    ? Math.max(minClear - 0.2, -Math.min(0.85, 0.25 + span * 0.018))
    : style === 'timber_log'
      ? Math.max(minClear, Math.min(1.1, 0.45 + span * 0.025))
      : Math.max(minClear, Math.min(3.2, 1.45 + span * 0.06));
  const segs = style === 'suspension' ? 12 : 9;
  const deckAt = (u: number) => relNeg + (relPos - relNeg) * ((u + 1) * 0.5) + Math.cos(u * Math.PI * 0.5) * archH;

  g.position.set(cx, baseY, cz);
  g.rotation.y = yaw;

  // 1. Deeply grounded bank abutments & foundation skirts (sinking > 4.5m below bank level, zero floating ends, zero Z-fighting)
  const abutDepth = 8.0;
  for (const s of [-1, 1]) {
    const ey = s < 0 ? relNeg : relPos;
    const abutMat = style === 'stone_arch' || style === 'timber_log' ? mats.stoneDark : mats.stone;
    // Recessed main masonry abutment cleanly below deck underside (top at ey - 0.28)
    const abut = new THREE.Mesh(new THREE.BoxGeometry(deckW + 1.5, abutDepth, 4.2), abutMat);
    abut.position.set(0, ey - 0.28 - abutDepth * 0.5, s * (span * 0.5 + 1.0));
    abut.castShadow = true; abut.receiveShadow = true;
    g.add(abut);
    // Wider lower masonry plinth / wing-wall footing (distinct width prevents coplanar Z-fighting)
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(deckW + 2.3, abutDepth - 0.6, 3.2), mats.stoneDark);
    plinth.position.set(0, ey - 0.85 - (abutDepth - 0.6) * 0.5, s * (span * 0.5 + 0.5));
    plinth.castShadow = true; plinth.receiveShadow = true;
    g.add(plinth);
  }

  if (style === 'timber_log') {
    for (const s of [-1, 1]) {
      const ey = s < 0 ? relNeg : relPos;
      for (const side of [-1, 1]) {
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.65, 0), mats.stoneDark);
        rock.position.set(side * (deckW * 0.48), ey - 0.95, s * (span * 0.5 + 0.7));
        rock.scale.set(1.2, 1.3, 1.15);
        rock.castShadow = true; rock.receiveShadow = true;
        g.add(rock);
      }
    }
    for (const side of [-1, 1]) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.34, span + 2.4, 8), mats.woodDark);
      log.rotation.x = Math.PI / 2 + Math.atan2(relNeg - relPos, span);
      log.position.set(side * (deckW * 0.35), -0.32, 0);
      log.castShadow = true;
      g.add(log);
    }
  } else if (style === 'suspension') {
    const towerH = 4.6;
    for (const end of [-1, 1]) {
      const tzEnd = end * (span * 0.5 + 0.15), ey = end < 0 ? relNeg : relPos;
      for (const side of [-1, 1]) {
        const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, towerH + 5.0, 8), mats.woodDark);
        pylon.position.set(side * (deckW * 0.52), ey + (towerH - 5.0) * 0.5, tzEnd);
        pylon.castShadow = true;
        g.add(pylon);
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(deckW + 1.2, 0.28, 0.28), mats.woodDark);
      beam.position.set(0, ey + towerH - 0.35, tzEnd);
      beam.castShadow = true;
      g.add(beam);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 0.28), mats.glow);
      lamp.position.set(0, ey + towerH - 0.72, tzEnd);
      g.add(lamp);
    }
    for (const side of [-1, 1]) {
      const sx = side * (deckW * 0.50);
      const cPts: THREE.Vector3[] = [];
      for (let k = 0; k <= 14; k++) {
        const u = (k / 14) * 2 - 1;
        const czLoc = u * (span * 0.5);
        const cyLoc = deckAt(u) + 1.25 + (towerH - 1.55) * u * u;
        cPts.push(new THREE.Vector3(sx, cyLoc, czLoc));
      }
      const cable = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cPts), 22, 0.065, 6, false), mats.rope);
      cable.castShadow = true;
      g.add(cable);
    }
  } else if (style === 'stone_arch') {
    for (const side of [-1, 1]) {
      const archPts: THREE.Vector3[] = [];
      for (let k = 0; k <= 14; k++) {
        const u = (k / 14) * 2 - 1;
        archPts.push(new THREE.Vector3(side * (deckW * 0.44), deckAt(u) - 0.56, u * (span * 0.5)));
      }
      const archRib = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(archPts), 18, 0.34, 6, false), mats.stoneDark);
      archRib.castShadow = true;
      g.add(archRib);
    }
    if (span > 20) {
      const pierTop = deckAt(0) - 0.35;
      const pierH = Math.max(8.0, (baseY + pierTop) - (waterY - 5.5));
      for (const s of [-1, 1]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(1.35, pierH, 2.1), mats.stoneDark);
        pier.position.set(s * (deckW * 0.38), pierTop - pierH * 0.5, 0);
        pier.castShadow = true;
        g.add(pier);
        // Cutwater stone footing anchored into riverbed
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.45, 3.8, 6), mats.stone);
        foot.position.set(s * (deckW * 0.38), (waterY - baseY) - 1.5, 0);
        g.add(foot);
      }
    }
  } else if (style === 'shrine_arch' && span > 22) {
    const pierTop = deckAt(0) - 0.30;
    const pierH = Math.max(8.0, (baseY + pierTop) - (waterY - 5.5));
    for (const s of [-1, 1]) {
      const pier = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 1.15, pierH, 8), mats.stone);
      pier.position.set(s * (deckW * 0.38), pierTop - pierH * 0.5, 0);
      pier.castShadow = true;
      g.add(pier);
    }
  }

  // 2. Deck segments, regional-trim railings, and solid walkable colliders
  const segLen = span / segs;
  const deckMat = style === 'stone_arch' ? mats.stone : style === 'timber_log' ? mats.woodDark : mats.wood;
  for (let i = 0; i < segs; i++) {
    const u0 = (i / segs) * 2 - 1, u1 = ((i + 1) / segs) * 2 - 1, um = (u0 + u1) * 0.5;
    const y0 = deckAt(u0), y1 = deckAt(u1), ym = (y0 + y1) * 0.5;
    const pitch = Math.atan2(y0 - y1, segLen);
    const zLocal = um * (span * 0.5);
    const zFightBias = (i & 1) * 0.005;

    const plank = new THREE.Mesh(new THREE.BoxGeometry(deckW, style === 'stone_arch' ? 0.50 : 0.32, segLen + 0.08), deckMat);
    plank.position.set(0, ym + zFightBias, zLocal);
    plank.rotation.x = pitch;
    plank.castShadow = true; plank.receiveShadow = true;
    g.add(plank);

    for (const side of [-1, 1]) {
      const sx = side * (deckW * 0.48);
      if (style === 'stone_arch') {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.94, segLen + 0.06), mats.stoneDark);
        wall.position.set(sx, ym + 0.62 + zFightBias, zLocal);
        wall.rotation.x = pitch;
        wall.castShadow = true; wall.receiveShadow = true;
        g.add(wall);
        // Carved stone coping cap along the parapet
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.14, segLen + 0.04), mats.stone);
        cap.position.set(sx, ym + 1.12 + zFightBias, zLocal);
        cap.rotation.x = pitch;
        g.add(cap);
      } else if (style === 'suspension') {
        const ropeRail = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, segLen + 0.10, 5), mats.rope);
        ropeRail.position.set(sx, ym + 1.02, zLocal);
        ropeRail.rotation.x = Math.PI / 2 + pitch;
        g.add(ropeRail);
        const cableY = ym + 1.25 + (4.6 - 1.55) * um * um;
        const hLen = Math.max(0.4, cableY - ym);
        const hanger = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, hLen, 5), mats.rope);
        hanger.position.set(sx, ym + hLen * 0.5, zLocal);
        g.add(hanger);
      } else if (style === 'timber_log') {
        // Timber truss railing: top beam, vertical post, and diagonal X-brace
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, segLen + 0.10, 6), mats.wood);
        rail.position.set(sx, ym + 1.00, zLocal);
        rail.rotation.x = Math.PI / 2 + pitch;
        rail.castShadow = true;
        g.add(rail);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 1.18, 6), mats.woodDark);
        post.position.set(sx, ym + 0.56, zLocal);
        post.castShadow = true;
        g.add(post);
        const brace = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.10, Math.hypot(segLen, 0.85)), mats.woodDark);
        brace.position.set(sx, ym + 0.52, zLocal);
        brace.rotation.x = (i % 2 === 0 ? 1 : -1) * Math.atan2(0.82, segLen) + pitch;
        g.add(brace);
      } else {
        // Red-lacquer shrine_arch railings with mid-rail and gilded brass giboshi finials
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, segLen + 0.08), mats.rail);
        rail.position.set(sx, ym + 1.04 + zFightBias, zLocal);
        rail.rotation.x = pitch;
        rail.castShadow = true;
        g.add(rail);
        const midRail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.10, segLen + 0.06), mats.rail);
        midRail.position.set(sx, ym + 0.56 + zFightBias, zLocal);
        midRail.rotation.x = pitch;
        g.add(midRail);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.20, 1.20, 0.20), mats.rail);
        post.position.set(sx, ym + 0.56, zLocal);
        post.castShadow = true;
        g.add(post);
        if (i % 2 === 0 || i === segs - 1) {
          const finial = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), mats.brass);
          finial.position.set(sx, ym + 1.24, zLocal);
          g.add(finial);
        }
      }
    }

    const wx = cx + bx * zLocal, wz = cz + bz * zLocal;
    col?.box(wx, wz, yaw, deckW * 0.52, segLen * 0.58, baseY + ym + 0.18, { floor: true });
  }

  // 3. Terrain-matched approach ramps with deep foundation skirts (y - 3.5m+) & flanking stone curbing at BOTH ends
  for (const end of [-1, 1]) {
    const ey = end < 0 ? relNeg : relPos;
    const hOut = (end < 0 ? hNegOuter : hPosOuter) - baseY;
    const drop = Math.max(-1.25, Math.min(1.25, ey - hOut));
    const rampPitch = end * Math.atan2(drop, rampLen);
    const rz = end * (span * 0.5 + rampLen * 0.5 - 0.12);
    const rampMidY = ey - drop * 0.5 - 0.18;

    const ramp = new THREE.Mesh(new THREE.BoxGeometry(deckW + 0.26, 0.38, rampLen + 0.12), mats.stone);
    ramp.position.set(0, rampMidY, rz);
    ramp.rotation.x = rampPitch;
    ramp.castShadow = true; ramp.receiveShadow = true;
    g.add(ramp);

    // Deep foundation skirt directly under the approach ramp so outer ends NEVER float on sloped banks
    const skirtH = 4.6;
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(deckW - 0.10, skirtH, rampLen - 0.10), mats.stoneDark);
    skirt.position.set(0, Math.min(ey, hOut) - 0.30 - skirtH * 0.5, rz);
    skirt.receiveShadow = true;
    g.add(skirt);

    const wx = cx + bx * rz, wz = cz + bz * rz;
    col?.box(wx, wz, yaw, deckW * 0.54, rampLen * 0.54, baseY + rampMidY + 0.16, { floor: true });

    // Natural flanking approach boulders & entrance lanterns/bollards
    for (const side of [-1, 1]) {
      const lx = side * (deckW * 0.56), lz = end * (span * 0.5 + 0.5);
      const curb = new THREE.Mesh(new THREE.DodecahedronGeometry(0.68, 0), mats.stoneDark);
      curb.position.set(side * (deckW * 0.62), ey - 0.25, end * (span * 0.5 + 2.6));
      curb.scale.set(1.3, 0.72, 1.2);
      g.add(curb);
      if (style === 'stone_arch') {
        const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 1.45, 8), mats.stoneDark);
        bollard.position.set(lx, ey + 0.72, lz);
        bollard.castShadow = true;
        g.add(bollard);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), mats.stone);
        cap.position.set(lx, ey + 1.50, lz);
        g.add(cap);
      } else if (style !== 'suspension') {
        const ped = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.48, 0.42), style === 'timber_log' ? mats.woodDark : mats.stone);
        ped.position.set(lx, ey + 0.74, lz);
        g.add(ped);
        const fire = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.30, 0.26), mats.glow);
        fire.position.set(lx, ey + 1.64, lz);
        g.add(fire);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.28, 4), style === 'timber_log' ? mats.wood : mats.stone);
        cap.rotation.y = Math.PI / 4;
        cap.position.set(lx, ey + 1.92, lz);
        g.add(cap);
      }
    }
  }

  return g;
}

/** Build a towering, multi-layered frozen waterfall with fluted ice sheets, icicles, frozen pool, and snowdrifts. */
function buildFrozenWaterfall(
  land: { heightAt(x: number, z: number): number },
  col: any,
  x: number,
  z: number,
  face: number,
  width: number,
  height: number,
  mats: { ice: THREE.Material; iceDeep: THREE.Material; snow: THREE.Material; pool: THREE.Material },
): THREE.Group {
  const g = new THREE.Group();
  const baseY = Math.max(12, land.heightAt(x, z) - 2.0);
  g.position.set(x, baseY, z);
  g.rotation.y = face;

  // Deterministic pseudo-random per waterfall
  let s = Math.abs(Math.round(x * 7 + z * 13)) % 2147483647 || 137;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };

  // 1. Main fluted frozen cascade columns (layered vertical ice tubes with organic bulges)
  const cols = Math.max(7, Math.round(width / 2.2));
  for (let i = 0; i < cols; i++) {
    const u = (i / (cols - 1)) * 2 - 1; // -1..+1 across width
    const cx = u * (width * 0.46) + (rnd() - 0.5) * 0.9;
    const ch = height * (0.76 + (1 - u * u) * 0.28 + (rnd() - 0.5) * 0.14);
    const rTop = 1.0 + rnd() * 1.1;
    const rBot = rTop * (1.25 + rnd() * 0.55);
    const cz = (1 - u * u) * 2.2 + (rnd() - 0.5) * 1.4;

    const colMesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, ch, 7, 5), i % 3 === 0 ? mats.iceDeep : mats.ice);
    // Displace vertices for frozen-cascade ripples
    const pos = colMesh.geometry.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const py = pos.getY(v);
      const bulge = 1 + 0.18 * Math.sin(py * 0.65 + i * 1.7) + 0.10 * Math.cos(py * 1.4 - i);
      pos.setX(v, pos.getX(v) * bulge);
      pos.setZ(v, pos.getZ(v) * bulge);
    }
    colMesh.geometry.computeVertexNormals();
    colMesh.position.set(cx, ch * 0.5 - 1.0, cz);
    colMesh.castShadow = true; colMesh.receiveShadow = true;
    g.add(colMesh);
  }

  // 2. Stepped ice shelves & hanging crystalline icicle clusters at 3 tiers
  for (let tier = 0; tier < 3; tier++) {
    const ty = height * (0.32 + tier * 0.28);
    const tw = width * (0.9 - tier * 0.14);
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(tw, 1.4, 3.8), mats.snow);
    shelf.position.set(0, ty, 2.2);
    shelf.receiveShadow = true;
    g.add(shelf);

    const icicleCount = Math.max(8, Math.round(tw * 1.1));
    for (let k = 0; k < icicleCount; k++) {
      const ix = ((k / (icicleCount - 1)) - 0.5) * tw + (rnd() - 0.5) * 0.5;
      const ilen = 2.4 + rnd() * 4.6;
      const irad = 0.18 + rnd() * 0.28;
      const icicle = new THREE.Mesh(new THREE.ConeGeometry(irad, ilen, 5), mats.ice);
      icicle.rotation.x = Math.PI; // point straight down
      icicle.position.set(ix, ty - ilen * 0.5 - 0.5, 3.4 + (rnd() - 0.5) * 0.9);
      icicle.castShadow = true;
      g.add(icicle);
    }
  }

  // 3. Glossy frozen plunge pool at the base + piled snowdrifts & ice boulders
  const poolR = width * 0.78;
  const pool = new THREE.Mesh(new THREE.CircleGeometry(poolR, 24), mats.pool);
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(0, 0.35, poolR * 0.45 + 2.0);
  pool.receiveShadow = true;
  g.add(pool);

  for (let d = 0; d < 9; d++) {
    const ang = (d / 9) * Math.PI * 1.3 - Math.PI * 0.65;
    const dist = width * 0.42 + rnd() * 4.5;
    const r = 2.0 + rnd() * 3.0;
    const drift = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), d % 3 === 0 ? mats.ice : mats.snow);
    drift.scale.set(1.3, 0.55 + rnd() * 0.45, 1.2);
    drift.position.set(Math.sin(ang) * dist, r * 0.3, Math.cos(ang) * dist * 0.6 + 2.5);
    drift.castShadow = true; drift.receiveShadow = true;
    g.add(drift);
  }

  // Solid climbable ice wall collider + walkable frozen pool surface
  col?.box(x, z, face, width * 0.48, 3.2, baseY + height * 0.88);
  const px = x + Math.sin(face) * (poolR * 0.45 + 2.0);
  const pz = z + Math.cos(face) * (poolR * 0.45 + 2.0);
  col?.circle(px, pz, poolR * 0.92, baseY + 0.36, { floor: true });

  return g;
}

/** Build all rivers, bridges, and frozen waterfalls across the world. */
export function buildRivers(
  scene: THREE.Object3D,
  land: { heightAt(x: number, z: number): number; pathAt?(x: number, z: number): number },
  col: any,
): RiversHandle {
  const group = new THREE.Group();
  group.name = 'riversAndFalls';

  const makeRiverMat = (glacial: boolean) => new THREE.ShaderMaterial({
    vertexShader: riverVert,
    fragmentShader: riverFrag,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uDay: { value: 1 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
      uShallow: { value: new THREE.Color(glacial ? '#5cb4d4' : '#32a094') },
      uDeep: { value: new THREE.Color(glacial ? '#143c62' : '#0e3c4c') },
      uAbsorb: { value: glacial ? new THREE.Vector3(1.15, 0.52, 0.28) : new THREE.Vector3(1.35, 0.46, 0.38) },
      uBedTint: { value: new THREE.Color(glacial ? '#6d8290' : '#8a7c58') },
    },
  });

  const warmMat = makeRiverMat(false);
  const glacialMat = makeRiverMat(true);
  const wfWarmMat = makeWaterfallMat(false);
  const wfGlacialMat = makeWaterfallMat(true);
  const rockFoamMat = makeRockFoamMat();
  const rockMap = pbrTex(asset('textures', 'rock'), true, 2);
  const rockNrm = pbrTex(asset('textures', 'rock_n'), false, 2);
  const stoneMap = pbrTex('assets/textures/buildings/stone.jpg', true, 2);
  const stoneNrm = pbrTex('assets/textures/buildings/stone_n.jpg', false, 2);
  const stoneRgh = pbrTex('assets/textures/buildings/stone_r.jpg', false, 2);
  const woodMap = pbrTex('assets/textures/buildings/wood.jpg', true, 2);
  const woodNrm = pbrTex('assets/textures/buildings/wood_n.jpg', false, 2);
  const woodRgh = pbrTex('assets/textures/buildings/wood_r.jpg', false, 2);
  const darkWoodMap = pbrTex('assets/textures/buildings/wooddark.jpg', true, 2);
  const darkWoodNrm = pbrTex('assets/textures/buildings/wooddark_n.jpg', false, 2);
  const darkWoodRgh = pbrTex('assets/textures/buildings/wooddark_r.jpg', false, 2);

  const wetRockMat = new THREE.MeshStandardMaterial({
    color: '#5a5f66', roughness: 0.28, metalness: 0.10,
    map: rockMap, normalMap: rockNrm, normalScale: new THREE.Vector2(1.1, 1.1),
  });
  const animUniforms: { uTime: THREE.IUniform; uDay: THREE.IUniform }[] = [
    rockFoamMat.uniforms as { uTime: THREE.IUniform; uDay: THREE.IUniform },
  ];

  const bridgeMats: BridgeMats = {
    stone: new THREE.MeshStandardMaterial({
      color: '#bab4a8', roughness: 0.90, map: stoneMap, normalMap: stoneNrm, normalScale: new THREE.Vector2(0.95, 0.95), roughnessMap: stoneRgh,
    }),
    stoneDark: new THREE.MeshStandardMaterial({
      color: '#888278', roughness: 0.92, map: stoneMap, normalMap: stoneNrm, normalScale: new THREE.Vector2(1.0, 1.0), roughnessMap: stoneRgh,
    }),
    wood: new THREE.MeshStandardMaterial({
      color: '#c8a47c', roughness: 0.84, map: woodMap, normalMap: woodNrm, normalScale: new THREE.Vector2(0.85, 0.85), roughnessMap: woodRgh,
    }),
    woodDark: new THREE.MeshStandardMaterial({
      color: '#a88464', roughness: 0.88, map: darkWoodMap, normalMap: darkWoodNrm, normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: darkWoodRgh,
    }),
    rail: new THREE.MeshStandardMaterial({
      color: '#b03e2c', roughness: 0.56, map: woodMap, normalMap: woodNrm, normalScale: new THREE.Vector2(0.45, 0.45),
    }),
    brass: new THREE.MeshStandardMaterial({ color: '#d4a84f', roughness: 0.34, metalness: 0.78 }),
    rope: new THREE.MeshStandardMaterial({ color: '#b59d70', roughness: 0.96 }),
    glow: new THREE.MeshStandardMaterial({ color: '#fff2cc', emissive: '#ffaa44', emissiveIntensity: 2.2 }),
  };

  const bridgeStyles: BridgeStyle[] = ['shrine_arch', 'suspension', 'stone_arch', 'timber_log'];
  let bridgeIdx = 0;

  const courses = riverCourses();
  for (const rv of RIVERS) {
    const course = courses.find((c: { id: string }) => c.id === rv.id)!;
    const { mesh, samples } = buildRiverRibbon(course, rv.glacial ? glacialMat : warmMat);
    mesh.name = `river_${rv.id}`;
    group.add(mesh);

    // 1. Detect steep mountain cliff drops along the river and build living animated waterfalls + plunge pools + mist!
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i], b = samples[i + 1];
      const segD = Math.max(1, Math.hypot(b.x - a.x, b.z - a.z));
      const slope = (a.y - b.y) / segD;
      if (slope > 0.24) {
        let j = i + 1;
        while (j < samples.length - 1) {
          const c0 = samples[j], c1 = samples[j + 1];
          const cd = Math.max(1, Math.hypot(c1.x - c0.x, c1.z - c0.z));
          if ((c0.y - c1.y) / cd > 0.16) j++; else break;
        }
        if (samples[i].y - samples[j].y >= 2.6) {
          const cascade = buildRiverCascade(samples, Math.max(0, i - 1), Math.min(samples.length - 1, j + 1), rv.glacial ? wfGlacialMat : wfWarmMat, wetRockMat, rockFoamMat, animUniforms);
          cascade.name = `waterfall_${rv.id}_${i}`;
          group.add(cascade);
        }
        i = j;
      } else if (slope > 0.055 && i % 5 === 0) {
        // Shallow rocky rapids: wet boulders protruding naturally through whitewater riffles with animated foam collars
        const nx = -a.tz, nz = a.tx;
        const off = (Math.sin(a.x * 0.17 + a.z * 0.13) * 0.42) * a.w;
        const r = 0.55 + Math.abs(Math.cos(a.x * 0.23)) * 0.65;
        const rx = a.x + nx * off, rz = a.z + nz * off;
        const rk = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), wetRockMat);
        rk.position.set(rx, a.y - r * 0.28, rz);
        rk.scale.set(1.3, 0.68, 1.1);
        rk.rotation.y = a.x * 0.1;
        rk.castShadow = true; rk.receiveShadow = true;
        group.add(rk);

        const collar = new THREE.Mesh(new THREE.PlaneGeometry(r * 3.6, r * 3.6), rockFoamMat);
        collar.rotation.x = -Math.PI / 2;
        collar.rotation.z = Math.atan2(a.tx, a.tz);
        collar.position.set(rx, a.y + 0.05, rz);
        collar.renderOrder = 2;
        group.add(collar);
      }
    }

    // 2. Terrain-integrated bridges anchored flush into BOTH riverbanks with sloped approach ramps
    const spots: { i: number; road: boolean }[] = [];
    for (let i = 0, run = -1; i <= samples.length; i++) {
      const on = i < samples.length && (land.pathAt?.(samples[i].x, samples[i].z) ?? 0) > 0.35;
      if (on && run < 0) run = i;
      if (!on && run >= 0) { spots.push({ i: (run + i - 1) >> 1, road: true }); run = -1; }
    }
    for (const bi of rv.bridges ?? []) {
      const i = Math.round(Math.min(0.92, Math.max(0.08, bi / (rv.pts.length - 1))) * (samples.length - 1));
      if (!spots.some(o => Math.abs(o.i - i) * 4 < 150)) spots.push({ i, road: false });
    }
    for (const sp of spots) {
      const s = samples[sp.i]; if (!s || s.y < 0.8) continue;
      // Avoid placing a bridge right on top of a steep waterfall cliff!
      const prev = samples[Math.max(0, sp.i - 2)], next = samples[Math.min(samples.length - 1, sp.i + 2)];
      if (Math.abs(prev.y - next.y) > 2.2) continue;
      const style: BridgeStyle = sp.road
        ? (s.w > 20 ? 'stone_arch' : 'shrine_arch')
        : rv.glacial
          ? (bridgeIdx++ % 2 === 0 ? 'stone_arch' : 'suspension')
          : bridgeStyles[bridgeIdx++ % bridgeStyles.length];
      const span = Math.max(18, s.w * 1.56), bx = -s.tz, bz = s.tx;
      const halfSpan = span * 0.5;
      const outerSpan = halfSpan + 4.2;
      const hNeg = land.heightAt(s.x - bx * halfSpan, s.z - bz * halfSpan);
      const hPos = land.heightAt(s.x + bx * halfSpan, s.z + bz * halfSpan);
      const hNegOuter = land.heightAt(s.x - bx * outerSpan, s.z - bz * outerSpan);
      const hPosOuter = land.heightAt(s.x + bx * outerSpan, s.z + bz * outerSpan);
      const bridge = buildRiverBridge(col, s.x, s.y, s.z, s.tx, s.tz, s.w, hNeg, hPos, hNegOuter, hPosOuter, bridgeMats, style);
      bridge.name = `bridge_${rv.id}_${sp.i}_${style}${sp.road ? '_road' : ''}`;
      group.add(bridge);
    }
  }

  // Towering frozen waterfalls in snowy mountain regions
  const iceMats = {
    ice: new THREE.MeshPhysicalMaterial({
      color: '#ccecff', emissive: '#224864', emissiveIntensity: 0.22,
      roughness: 0.14, metalness: 0.05, transparent: true, opacity: 0.88, // (no transmission: any transmissive surface in view makes three.js draw the whole scene a second time, every frame: 29 ms at 1080p)
    }),
    iceDeep: new THREE.MeshPhysicalMaterial({
      color: '#7ec4e8', emissive: '#183a58', emissiveIntensity: 0.25,
      roughness: 0.18, metalness: 0.08, transparent: true, opacity: 0.94,
    }),
    snow: new THREE.MeshStandardMaterial({ color: '#eef5fb', roughness: 0.85, metalness: 0.02 }),
    pool: new THREE.MeshPhysicalMaterial({
      color: '#a8dcf4', roughness: 0.08, metalness: 0.12, transparent: true, opacity: 0.88,
    }),
  };

  for (let i = 0; i < FROZEN_FALLS.length; i++) {
    const [fx, fz, face, fw, fh] = FROZEN_FALLS[i];
    const fall = buildFrozenWaterfall(land, col, fx, fz, face, fw, fh, iceMats);
    fall.name = `frozen_waterfall_${i}`;
    group.add(fall);
  }

  scene.add(group);

  return {
    group,
    update(t: number, sunDir: THREE.Vector3, dayK: number) {
      warmMat.uniforms.uTime.value = t;
      warmMat.uniforms.uDay.value = dayK;
      warmMat.uniforms.uSunDir.value.copy(sunDir);
      glacialMat.uniforms.uTime.value = t;
      glacialMat.uniforms.uDay.value = dayK;
      glacialMat.uniforms.uSunDir.value.copy(sunDir);
      wfWarmMat.uniforms.uTime.value = t;
      wfWarmMat.uniforms.uDay.value = dayK;
      wfWarmMat.uniforms.uSunDir.value.copy(sunDir);
      wfGlacialMat.uniforms.uTime.value = t;
      wfGlacialMat.uniforms.uDay.value = dayK;
      wfGlacialMat.uniforms.uSunDir.value.copy(sunDir);
      for (const u of animUniforms) { u.uTime.value = t; u.uDay.value = dayK; }
    },
  };
}
