import * as THREE from 'three';
import { WORLD } from '../data/world.js';
import { OUTER } from '../data/lands.js';

// ============================================================================
// SECTION 1.3: INTERACTIVE GRASS & WIND SYSTEM (QUADTREE LOD, SIMPLEX GRADIENT WIND,
//              uPushColliders[8] DEFLECTION & WEAPON HITBOX CUTTING -> rice_straw)
// ============================================================================

const vert = /* glsl */`
  attribute vec2 aOffset;   // position inside the patch
  attribute vec4 aRand;     // rot, height, lean, density threshold
  uniform float uTime, uPatch, uHalf, uSize, uBladeH, uBladeW, uFadeStart, uMinDist, uMaxDist, uThin;
  uniform vec3 uCam, uPlayer;
  uniform vec2 uWind;
  uniform sampler2D uHeight, uGrass, uMeadow, uHeightF, uGrassF; // (F: the Outer Lands' bake, beyond the old one: Land.js)
  uniform float uHalfF, uSizeF, uCoreEdge, uSeam;
  uniform int uClearN, uPushN, uCutN; // how many of the three lists below are in use (the rest are not looped over)
  uniform vec3 uClear[16];         // (x, z, radius): no grass here (shrines, camps, chests; Grass.setClear)
  uniform vec4 uPushColliders[8];  // Section 1.3.3: (x, y, z, r_collider) player, horse hooves, boss hitboxes
  uniform vec4 uCutSeg[16];        // Section 1.3.3: cut swaths, (x1, z1, x2, z2): a swing's disc (both ends the same) or the path of a dash
  uniform vec4 uCutC[16];          // their bounds: middle (x, z), the square of the radius round it, the half-width (m)
  varying float vT; varying vec3 vCol; varying vec3 vWPos; varying float vAO; varying vec3 vN; varying float vGust;

  void main() {
    vec2 wp = uCam.xz + mod(aOffset - uCam.xz + uPatch * 0.5, uPatch) - uPatch * 0.5;
    float dist = length(wp - uCam.xz);
    // Section 1.3.1 LOD rings: < 30m full 5-segment blade; 30m-85m quad billboard; > 85m culled
    if (dist < uMinDist || dist > uMaxDist) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    vec2 uv = (wp + uHalf) / uSize, fuv = (wp + uHalfF) / uSizeF;
    float cw = smoothstep(0.0, uSeam, uCoreEdge - max(abs(wp.x), abs(wp.y))); // 1 in the old bake, 0 beyond its edge
    vec4 g = cw > 0.5 ? texture2D(uGrass, uv) : texture2D(uGrassF, fuv);
    float fade = (1.0 - smoothstep(uFadeStart, uMaxDist, dist)) * smoothstep(0.7, 2.2, dist); // (and none right at the camera: a blade a hand from the lens is a huge flat triangle across the view)
    if (g.a < aRand.w || fade <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    // Past a dozen metres the near layer thins out (shrinking, not popping) and the blades left grow wider: three quarters of
    // its area lies out there, where a blade is a few pixels, and it was three quarters of the grass's cost.
    float thin = uThin * smoothstep(12.0, 27.0, dist), spare = fract(aRand.x * 5.7) - thin;
    if (spare <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }

    // off screen: stop here. This comes before everything costly below: two thirds of the blades in reach are behind you
    float ground = cw >= 1.0 ? texture2D(uHeight, uv).r : mix(texture2D(uHeightF, fuv).r, texture2D(uHeight, uv).r, cw);
    vec4 c0 = projectionMatrix * (viewMatrix * vec4(wp.x, ground + 0.8, wp.y, 1.0));
    float rx = 2.6 * length(vec2(projectionMatrix[0][0], 1.0)), ry = 2.6 * length(vec2(projectionMatrix[1][1], 1.0));
    if (c0.w < -2.6 || c0.x + c0.w < -rx || c0.w - c0.x < -rx || c0.y + c0.w < -ry || c0.w - c0.y < -ry) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }

    // (a noise tile instead of eight hashes a vertex, as the wind below: most of the grass's cost was the vertices')
    float meadow = texture2D(uMeadow, wp * 0.022 / 64.0).r * 0.65 + texture2D(uMeadow, (wp * 0.061 + 17.3) / 64.0).r * 0.35;
    g.a *= smoothstep(0.46, 0.62, meadow);
    float keep = step(aRand.w, g.a);
    for (int i = 0; i < uClearN; i++) if (distance(wp, uClear[i].xy) < uClear[i].z) keep = 0.0;

    // Section 1.3.3 Cutting math: a blade inside a swath (within its half-width of the segment) is cut to 0.08 of its height
    float cutScaleY = 1.0;
    for (int i = 0; i < uCutN; i++) {
      vec4 bc = uCutC[i]; vec2 dc = wp - bc.xy; if (dot(dc, dc) > bc.z) continue; // (most blades are far from every swath: three operations, not a dozen)
      vec4 sg = uCutSeg[i]; vec2 pa = wp - sg.xy, ba = sg.zw - sg.xy;
      if (length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0)) < bc.w) { cutScaleY = 0.08; break; }
    }

    float clump = 0.72 + 0.56 * smoothstep(0.2, 0.85, meadow);
    float h = uBladeH * (0.48 + aRand.y * 1.12) * clump * (0.45 + 0.55 * g.a) * keep * fade * cutScaleY * min(1.0, spare * 8.0);
    if (h < 0.03) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }

    float t = position.y; // 0 root .. 1 tip
    float c = cos(aRand.x), s = sin(aRand.x);
    vec3 p = vec3(position.x * uBladeW * (1.0 + thin * 1.15) * (1.0 - t * 0.82), t * h, 0.0);
    p = vec3(p.x * c, p.y, p.x * s);

    // BotW-style travelling diagonal wind-gust wave bands + fine cross-breeze flutter
    vec2 windSampleUv = wp / 30.0 + uWind * (uTime * 0.38);
    vec2 gradNoise = texture2D(uMeadow, windSampleUv * 0.05).gb * 5.2 - 2.6;
    float hBlade = t * h;
    float hBladeSq = hBlade * hBlade;
    vec2 wdir = normalize(uWind + vec2(1e-4));
    vec2 gustDir = normalize(wdir + vec2(0.32, 0.24));
    vec2 gustPerp = vec2(-gustDir.y, gustDir.x);
    float gustCoord = dot(wp, gustDir) * 0.052 + sin(dot(wp, gustPerp) * 0.036 + uTime * 0.35) * 1.55 - uTime * 1.45;
    float gustBand = pow(sin(gustCoord) * 0.5 + 0.5, 2.2);
    float gustSwell = sin(dot(wp, normalize(gustDir + gustPerp * 0.45)) * 0.024 - uTime * 0.72) * 0.5 + 0.5;
    float gust = gustBand * (0.45 + 0.55 * gustSwell);
    float wave = sin(dot(wp, uWind) * 0.085 - uTime * 1.85) * 0.5 + 0.5;
    float flutter = sin(wp.x * 0.27 + wp.y * 0.19 - uTime * 3.4 + aRand.x * 6.28) * 0.12;
    float bend = (0.14 + 0.48 * wave + 0.64 * gust + flutter) + aRand.z * 0.24;
    vec2 dWind = (wdir * bend * 0.56 + gradNoise * 0.24) * hBladeSq * cutScaleY;
    // Never past 48 degrees, and the blade keeps its length. The sideways push grows with the height squared, so tall blades lay
    // out longer than they were, flat across the view: dashed white lines over everything, him included
    float dLen = length(dWind), dMax = hBlade * 0.75;
    if (dLen > dMax) { dWind *= dMax / dLen; dLen = dMax; }
    p.xz += dWind;
    p.y -= hBlade - sqrt(max(hBlade * hBlade - dLen * dLen, 0.0));

    // Section 1.3.3 Interactive Collision Deflection:
    // uPushColliders[8] (player position, horse hooves, boss hitboxes)
    // D_push = ((P_grass - P_collider) / ||P_grass - P_collider||) * max(0, 1 - dist / r_collider) * 1.4
    vec3 pGrass = vec3(wp.x, ground, wp.y);
    float tt = t * t * cutScaleY;
    for (int i = 0; i < uPushN; i++) {
      vec4 col = uPushColliders[i];
      if (col.w > 0.01) {
        vec3 diff = pGrass - col.xyz;
        float dCol = length(diff.xz);
        if (dCol < col.w && abs(diff.y) < 3.2) {
          vec2 pushDir = diff.xz / max(dCol, 1e-4);
          float pushMag = max(0.0, 1.0 - dCol / col.w) * 1.4;
          vec2 dPush = pushDir * pushMag * tt;
          p.xz += dPush;
          p.y -= length(dPush) * 0.38;
        }
      }
    }

    vec3 world = pGrass + p;
    vWPos = world; vT = t; vGust = gust; vAO = mix(0.28, 1.0, smoothstep(0.0, 0.85, t));
    vec3 tip = pow(g.rgb, vec3(2.2));
    // Rich natural per-blade and patch hue diversity + sunlit golden tips on tall wild blades
    vec3 var = vec3(0.84 + 0.32 * fract(aRand.x * 3.1), 0.86 + 0.26 * fract(aRand.y * 7.7), 0.88 + 0.16 * meadow);
    vCol = mix(tip * vec3(0.34, 0.32, 0.24), tip * var, smoothstep(0.0, 0.88, t));
    vCol = mix(vCol, mix(tip, vec3(1.0, 0.92, 0.72), 0.52), smoothstep(0.76, 1.0, t) * step(0.50, aRand.y));
    // BotW travelling wind-gust sunlit tip lift as waves sweep diagonally across the meadow
    float gustTip = gust * smoothstep(0.32, 1.0, t);
    vCol = mix(vCol, vCol * vec3(1.12, 1.15, 0.96) + vec3(0.04, 0.05, 0.015), gustTip * 0.58);
    vCol *= 0.95 + 0.10 * wave * t;
    vN = normalize(vec3(-s * 0.7, 0.72, c * 0.7) + vec3(wdir.x, 0.0, wdir.y) * bend * 0.55);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`;

const frag = /* glsl */`
  uniform vec3 uSunDir, uSunCol, uAmb, uCam;
  varying float vT; varying vec3 vCol; varying vec3 vWPos; varying float vAO; varying vec3 vN; varying float vGust;
  void main() {
    vec3 V = normalize(uCam - vWPos);
    vec3 N = normalize(vN); if (dot(N, V) < 0.0) N = -N;
    // Soft organic stylized grass shading with rich backlit subsurface translucency & gust wave highlights
    float ndl = dot(N, uSunDir) * 0.5 + 0.5;
    float band1 = smoothstep(0.32, 0.44, ndl);
    float band2 = smoothstep(0.60, 0.74, ndl);
    float diff = mix(0.36, mix(0.76, 1.15, band2), band1);
    float backLit = pow(max(0.0, dot(V, -uSunDir)), 3.0) * smoothstep(0.10, 1.0, vT) * (1.0 + 0.45 * vGust);
    vec3 transCol = vec3(1.12, 1.18, 0.68) * backLit * 1.45;
    float gustSheen = vGust * smoothstep(0.42, 1.0, vT) * clamp(uSunDir.y * 1.4 + 0.25, 0.0, 1.0) * 0.22;
    float spec = pow(max(dot(normalize(uSunDir + V), N), 0.0), 22.0) * (0.11 + 0.08 * vGust) * vT;
    vec3 col = vCol * (uAmb * vAO + uSunCol * (diff * vAO + transCol + gustSheen)) + uSunCol * spec;
    gl_FragColor = vec4(col, 1.0);
  }`;

/**
 * A 64 x 64 tile of soft noise for the vertex shader: r = value noise (the meadows' patches), gb = the slope of a smooth
 * noise, 0.5 = flat (the gusts' direction). Tiles every 64 cells.
 */
function meadowTile() {
  const N = 64, out = new Uint8Array(N * N * 4), v = new Float32Array(N * N);
  let s = 90123; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < N * N; i++) v[i] = r();
  const at = (x, y) => v[((y + N) % N) * N + (x + N) % N];
  const soft = (x, y) => (at(x, y) * 4 + at(x + 1, y) * 2 + at(x - 1, y) * 2 + at(x, y + 1) * 2 + at(x, y - 1) * 2 + at(x + 1, y + 1) + at(x - 1, y + 1) + at(x + 1, y - 1) + at(x - 1, y - 1)) / 16;
  for (let y = 0, o = 0; y < N; y++) for (let x = 0; x < N; x++, o += 4) {
    out[o] = at(x, y) * 255;
    out[o + 1] = THREE.MathUtils.clamp(0.5 + (soft(x + 1, y) - soft(x - 1, y)) * 3, 0, 1) * 255;
    out[o + 2] = THREE.MathUtils.clamp(0.5 + (soft(x, y + 1) - soft(x, y - 1)) * 3, 0, 1) * 255;
    out[o + 3] = 255;
  }
  const t = new THREE.DataTexture(out, N, N, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

const GRASS_CELLS = 128; // Grass.cellMax: squares per side of the world (32 m)

/**
 * Quadtree node organizing grass clusters spatially around camera radius R = 85m (Section 1.3.1).
 */
class GrassQuadtreeNode {
  constructor(minX, minZ, maxX, maxZ, depth, maxDepth, cellMax) {
    this.minX = minX; this.minZ = minZ; this.maxX = maxX; this.maxZ = maxZ;
    this.children = null;
    this.maxDensity = 0;
    const C = WORLD.size / GRASS_CELLS, H = WORLD.half;
    const i0 = Math.max(0, Math.floor((minX + H) / C)), i1 = Math.min(GRASS_CELLS - 1, Math.floor((maxX + H) / C));
    const j0 = Math.max(0, Math.floor((minZ + H) / C)), j1 = Math.min(GRASS_CELLS - 1, Math.floor((maxZ + H) / C));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = cellMax[j * GRASS_CELLS + i];
        if (d > this.maxDensity) this.maxDensity = d;
      }
    }
    if (depth < maxDepth && this.maxDensity > 0) {
      const mx = (minX + maxX) * 0.5, mz = (minZ + maxZ) * 0.5;
      this.children = [
        new GrassQuadtreeNode(minX, minZ, mx, mz, depth + 1, maxDepth, cellMax),
        new GrassQuadtreeNode(mx, minZ, maxX, mz, depth + 1, maxDepth, cellMax),
        new GrassQuadtreeNode(minX, mz, mx, maxZ, depth + 1, maxDepth, cellMax),
        new GrassQuadtreeNode(mx, mz, maxX, maxZ, depth + 1, maxDepth, cellMax),
      ];
    }
  }
  hasGrassInRadius(x, z, r) {
    if (this.maxDensity === 0) return false;
    const dx = Math.max(0, this.minX - x, x - this.maxX);
    const dz = Math.max(0, this.minZ - z, z - this.maxZ);
    if (dx * dx + dz * dz > r * r) return false;
    if (!this.children) return true;
    for (let i = 0; i < 4; i++) {
      if (this.children[i].hasGrassInRadius(x, z, r)) return true;
    }
    return false;
  }
}

function bladeGeometry(segments, isQuadBillboard = false) {
  const pos = [], idx = [];
  if (isQuadBillboard) {
    // Quad billboard geometry for 30m - 85m LOD ring (Section 1.3.1)
    pos.push(-0.5, 0, 0, 0.5, 0, 0, -0.42, 1, 0, 0.42, 1, 0);
    idx.push(0, 1, 2, 1, 3, 2);
  } else {
    // Full 5-segment blade geometry for < 30m LOD ring (Section 1.3.1)
    for (let i = 0; i < segments; i++) { const t = i / segments; pos.push(-0.5, t, 0, 0.5, t, 0); }
    pos.push(0, 1, 0); // tip
    for (let i = 0; i < segments - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const last = (segments - 1) * 2; idx.push(last, last + 1, last + 2);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

function layer({ count, patch, bladeH, bladeW, segments, isQuadBillboard, fadeStart, minDist, maxDist, seed, thin = 0 }, shared) {
  const g = bladeGeometry(segments, isQuadBillboard);
  const off = new Float32Array(count * 2), rnd = new Float32Array(count * 4);
  let s = seed; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    off[i * 2] = r() * patch; off[i * 2 + 1] = r() * patch;
    rnd.set([r() * Math.PI * 2, r(), r() - 0.5, r() * 0.98], i * 4);
  }
  g.setAttribute('aOffset', new THREE.InstancedBufferAttribute(off, 2));
  g.setAttribute('aRand', new THREE.InstancedBufferAttribute(rnd, 4));
  g.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    vertexShader: vert, fragmentShader: frag, side: THREE.DoubleSide,
    uniforms: {
      ...shared,
      uPatch: { value: patch },
      uBladeH: { value: bladeH },
      uBladeW: { value: bladeW },
      uThin: { value: thin },
      uFadeStart: { value: fadeStart },
      uMinDist: { value: minDist },
      uMaxDist: { value: maxDist },
    },
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false; m.name = 'grass';
  return m;
}

const MAX_CUT_PARTICLES = 96, CUT_N = 16; // CUT_N: swaths remembered (the 17th grows the oldest back)
const GRASS_MIN = 0.15; // drawn density (Grass.bladesAt) under which the ground counts as bare: nothing to cut, throw or drop
const RAISED = 0.35; // m: feet this far over the terrain stand on a floor, a bridge or a rock, over the blades
const _cutPts = new Float32Array(2 * 64); // grassy points of one cut (x, z pairs)
/** The r channel of the 64 x 64 noise tile at texel coordinates (fx, fy), as a linear-filtered, repeating texture reads it: 0..1. */
function tileAt(d, fx, fy) {
  const u = fx - 0.5, v = fy - 0.5, i = Math.floor(u), j = Math.floor(v), tx = u - i, ty = v - j;
  const i0 = i & 63, i1 = (i + 1) & 63, j0 = j & 63, j1 = (j + 1) & 63;
  return ((d[(j0 * 64 + i0) * 4] * (1 - tx) + d[(j0 * 64 + i1) * 4] * tx) * (1 - ty) + (d[(j1 * 64 + i0) * 4] * (1 - tx) + d[(j1 * 64 + i1) * 4] * tx) * ty) / 255;
}
const _cutMat = new THREE.Matrix4();
const _cutPos = new THREE.Vector3();
const _cutQuat = new THREE.Quaternion();
const _cutScale = new THREE.Vector3();
const _cutEuler = new THREE.Euler();

export class Grass {
  /**
   * @param land the bake (world/Land.js)
   * @param quality the title screen's grass choice: blades built, the most the preset can ask for
   * @param detail the preset's world detail at load: below 2 a near blade has three segments, not five
   */
  constructor(land, quality = 1, detail = 2) {
    this.land = land;
    this.uniforms = {
      uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uPlayer: { value: new THREE.Vector3(1e6, 0, 0) },
      uWind: { value: new THREE.Vector2(0.8, 0.45) },
      uHalf: { value: WORLD.half }, uSize: { value: WORLD.size },
      uHeight: { value: land.heightTex }, uGrass: { value: land.grassTex }, uMeadow: { value: this.meadow = meadowTile() },
      uHeightF: { value: land.far.heightTex }, uGrassF: { value: land.far.grassTex }, uHalfF: { value: OUTER.half }, uSizeF: { value: OUTER.size },
      uCoreEdge: { value: WORLD.half - land.cell / 2 }, uSeam: { value: OUTER.seam },
      uClearN: { value: 0 }, uPushN: { value: 1 }, uCutN: { value: 0 },
      uClear: { value: Array.from({ length: 16 }, () => new THREE.Vector3(1e6, 1e6, 0)) },
      uPushColliders: { value: Array.from({ length: 8 }, () => new THREE.Vector4(1e6, 0, 1e6, 0)) },
      uCutSeg: { value: Array.from({ length: CUT_N }, () => new THREE.Vector4(1e6, 1e6, 1e6, 1e6)) }, uCutC: { value: Array.from({ length: CUT_N }, () => new THREE.Vector4(1e6, 1e6, 0, 0)) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.4, 0.4, 0.45) },
    };
    this.group = new THREE.Group(); this.group.name = 'grassLayers';
    // Section 1.3.1:
    // - Near LOD (< 30m): 5-segment full blade geometry (60,000+ instanced grass clusters)
    // - Far LOD (30m - 85m): quad billboards, culled beyond R = 85m
    this.group.add(
      layer({
        count: Math.round(60000 * 3 * quality),
        patch: 62,
        bladeH: 1.05,
        bladeW: 0.048,
        segments: detail > 1 ? 5 : 3,
        thin: detail > 1 ? 0.3 : 0.55,
        isQuadBillboard: false,
        fadeStart: 22,
        minDist: 0.0,
        maxDist: 30.0,
        seed: 11,
      }, this.uniforms),
      layer({
        count: Math.round(60000 * 2 * quality),
        patch: 170,
        bladeH: 1.05,
        bladeW: 0.14,
        segments: 1,
        isQuadBillboard: true,
        fadeStart: 58,
        minDist: 28.0,
        maxDist: 85.0,
        seed: 23,
      }, this.uniforms),
    );
    this.quality = quality;
    this.full = this.group.children.map(m => m.geometry.instanceCount);

    // Build cellMax and Quadtree spatial index (Section 1.3.1)
    const N = land.N, k = N / GRASS_CELLS, a = land.grass, cm = (this.cellMax = new Uint8Array(GRASS_CELLS * GRASS_CELLS));
    for (let j = 0; j < N; j++) for (let c = 0, o = j * N * 4 + 3, row = Math.floor(j / k) * GRASS_CELLS; c < GRASS_CELLS; c++) {
      let m = cm[row + c]; for (let e = o + k * 4; o < e; o += 4) if (a[o] > m) m = a[o];
      cm[row + c] = m;
    }
    this.quadtree = new GrassQuadtreeNode(-WORLD.half, -WORLD.half, WORLD.half, WORLD.half, 0, 5, this.cellMax);
    this.checkedAt = new THREE.Vector2(1e9, 1e9);

    // Cut grass patch ring buffer & 6-blade physics particle system (Section 1.3.3)
    this.cutIndex = 0;
    this.cutParticles = [];
    // a tapered blade, not a strip: seen close by the camera a flat strip read as a green plank
    const cutGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-0.014, -0.16, 0, 0.014, -0.16, 0, -0.01, 0.04, 0, 0.01, 0.04, 0, 0, 0.2, 0], 3));
    cutGeo.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
    const cutMat = new THREE.MeshBasicMaterial({ color: '#6b8e3d', side: THREE.DoubleSide });
    this.cutParticleMesh = new THREE.InstancedMesh(cutGeo, cutMat, MAX_CUT_PARTICLES);
    this.cutParticleMesh.frustumCulled = false;
    this.cutParticleMesh.count = 0;
    this.cutParticleMesh.name = 'grassCutParticles';
    this.group.add(this.cutParticleMesh);
    this.lastUpdateT = 0;
  }

  /** Is there grass anywhere within r m of (x, z)? Queries the spatial quadtree. */
  grassNear(x, z, r) {
    if (Math.max(Math.abs(x), Math.abs(z)) + r > WORLD.half - OUTER.seam) return true; // (the Outer Lands: no tree of their own; the blades test the bake)
    return this.quadtree.hasGrassInRadius(x, z, r + 4);
  }

  /**
   * How thick the grass drawn at (x, z) is, 0 (bare) .. 1: the same test the blades' vertex shader makes, on the CPU. The
   * bake's density (0 on towns, arenas, roads, rock, snow, sand and under water), times the meadow patches (the shader's
   * noise tile, read the same way), and none in a clearing (setClear). The bake's density alone said grass in the bare
   * patches between meadows, where the ground shows soil and stone: a swing there threw clippings and straw.
   * A blade is drawn where its random threshold (0..0.98) is under this, so it is about the share of blades standing.
   */
  bladesAt(x, z) {
    const u = this.uniforms, C = u.uClear.value;
    for (let i = 0; i < u.uClearN.value; i++) { const c = C[i]; if ((x - c.x) ** 2 + (z - c.y) ** 2 < c.z * c.z) return 0; }
    const a = this.land.grassAt(x, z); if (a <= 0) return 0;
    const d = this.meadow.image.data, m = tileAt(d, x * 0.022, z * 0.022) * 0.65 + tileAt(d, x * 0.061 + 17.3, z * 0.061 + 17.3) * 0.35;
    return a * THREE.MathUtils.smoothstep(m, 0.46, 0.62);
  }

  /** Clear grass from up to 16 discs [x, z, radius] (the nearest sites; world/Discovery.ts clearings). */
  setClear(discs) {
    const v = this.uniforms.uClear.value, n = Math.min(16, discs.length);
    for (let i = 0; i < n; i++) v[i].set(discs[i][0], discs[i][1], discs[i][2]);
    this.uniforms.uClearN.value = n;
  }

  /**
   * Section 1.3.3: what parts the grass besides the player (slot 0, Grass.update): the horse, nearby mobs and bosses.
   * Call beginPush(), then push() for each (at most 7), called every frame: nothing is allocated.
   */
  beginPush() { this.uniforms.uPushN.value = 1; }
  push(x, y, z, r) { const u = this.uniforms.uPushN; if (u.value < 8) this.uniforms.uPushColliders.value[u.value++].set(x, y, z, r); }

  /**
   * Section 1.3.3 Grass Cutting:
   * Weapon hitboxes intersecting grass clusters set blade scale Y -> 0.08,
   * spawn 6 cut blade physics particles, and yield `rice_straw` forage drop.
   */
  cutGrassAt(x, z, radius = 2.1, onForageDrop = null, feetY = null) { return this.cutGrassAlong(x, z, x, z, radius, onForageDrop, feetY); }
  /**
   * Cut a swath: everything within `radius` of the segment from (x1, z1) to (x2, z2), a disc when the two ends are the same
   * (a swing) or a capsule along a dash's whole path (one record, not a disc at its end). Asked of the grass as it is drawn
   * (bladesAt), at points over the swath, not of the bake at one point: on bare ground, a road, flagstones, a floor or a
   * bridge nothing is cut, thrown or dropped. Nothing is allocated but the straw's place.
   * @param {((id: string, n: number, at: THREE.Vector3) => void) | null} onForageDrop straw, 45% a swing, up to 3 along a dash
   * @param {number | null} feetY the cutter's feet: up on a floor, a bridge or a rock, the blades are under him
   * @returns {boolean} whether grass was cut
   */
  cutGrassAlong(x1, z1, x2, z2, radius = 2.1, onForageDrop = null, feetY = null) {
    const dx = x2 - x1, dz = z2 - z1, L = Math.hypot(dx, dz), disc = L < 0.5;
    if (!this.grassNear((x1 + x2) / 2, (z1 + z2) / 2, radius + L / 2)) return false;
    // already cut: the swing's middle (both ends of a dash) inside a swath made before
    if (this.inSwath(x1, z1, radius * 0.65) && (disc || this.inSwath(x2, z2, radius * 0.65))) return false;
    const P = _cutPts; let n = 0, len = 0;
    if (disc) for (let i = 0; i < 7; i++) { const a = i * Math.PI / 3, k = i ? 0.6 * radius : 0, px = x1 + Math.cos(a) * k, pz = z1 + Math.sin(a) * k; if (this.growsAt(px, pz, feetY)) { P[n * 2] = px; P[n * 2 + 1] = pz; n++; } }
    else { // every 1.2 m down the path, on its line and 0.6 of the half-width each side
      const along = Math.min(20, Math.ceil(L / 1.2)), sx = -dz / L * 0.6 * radius, sz = dx / L * 0.6 * radius;
      for (let i = 0; i <= along; i++) {
        const u = i / along, cx = x1 + dx * u, cz = z1 + dz * u; let here = 0;
        for (let k = -1; k <= 1; k++) { const px = cx + sx * k, pz = cz + sz * k; if (this.growsAt(px, pz, feetY)) { P[n * 2] = px; P[n * 2 + 1] = pz; n++; here = 1; } }
        len += here * L / along;
      }
    }
    if (n < 2) return false; // (a tuft at the edge of a road is not a swath)
    const seg = this.uniforms.uCutSeg.value[this.cutIndex];
    seg.set(x1, z1, x2, z2); this.uniforms.uCutC.value[this.cutIndex].set((x1 + x2) / 2, (z1 + z2) / 2, (L / 2 + radius) ** 2, radius);
    this.cutIndex = (this.cutIndex + 1) % CUT_N;
    this.uniforms.uCutN.value = Math.min(CUT_N, this.uniforms.uCutN.value + 1);
    this.clippings(P, n, disc ? 6 : Math.min(18, Math.max(6, Math.round(len * 1.3))));
    // straw (45% of the swings that cut grass, not a sheaf on every frame; a chance every 4 m of grass along a dash)
    for (let k = disc ? 1 : Math.min(3, Math.max(1, Math.round(len / 4))); k > 0 && onForageDrop; k--) {
      if (Math.random() >= 0.45) continue;
      const j = Math.floor(Math.random() * n) * 2;
      onForageDrop('rice_straw', 1, new THREE.Vector3(P[j], this.land.heightAt(P[j], P[j + 1]) + 0.3, P[j + 1]));
    }
    return true;
  }
  /** Is (x, z) within `pad` of the middle line of a swath already cut? */
  inSwath(x, z, pad) {
    const S = this.uniforms.uCutSeg.value, n = this.uniforms.uCutN.value;
    for (let i = 0; i < n; i++) {
      const s = S[i], bx = s.z - s.x, bz = s.w - s.y, px = x - s.x, pz = z - s.y, bb = bx * bx + bz * bz;
      const h = bb > 1e-6 ? Math.max(0, Math.min(1, (px * bx + pz * bz) / bb)) : 0;
      if (Math.hypot(px - bx * h, pz - bz * h) < pad) return true;
    }
    return false;
  }
  /** Blades stand at (x, z) to be cut: drawn there (bladesAt), on dry land, and not under the feet of someone up on a floor, a bridge or a rock. */
  growsAt(x, z, feetY = null) {
    const g = this.land.heightAt(x, z);
    return g >= 0.2 && (feetY == null || feetY - g < RAISED) && this.bladesAt(x, z) >= GRASS_MIN;
  }
  /** Cut blades flying from the grassy points P[0..n) (x, z pairs), `most` of them in all, in the grass's colour there. */
  clippings(P, n, most) {
    this.land.grassTipAt(P[0], P[1], this.cutParticleMesh.material.color).multiplyScalar(0.75);
    for (let i = 0; i < most; i++) {
      const j = (i % n) * 2, x = P[j], z = P[j + 1], groundY = this.land.heightAt(x, z);
      const ang = (i / most) * Math.PI * 2 + Math.random() * 0.5;
      const spd = 0.8 + Math.random() * 1.4;
      this.cutParticles.push({
        x: x + Math.cos(ang) * 0.35,
        y: groundY + 0.45 + Math.random() * 0.3,
        z: z + Math.sin(ang) * 0.35,
        vx: Math.cos(ang) * spd,
        vy: 1.6 + Math.random() * 1.6,
        vz: Math.sin(ang) * spd,
        rx: Math.random() * Math.PI,
        ry: Math.random() * Math.PI,
        rz: Math.random() * Math.PI,
        age: 0,
        maxAge: 0.85 + Math.random() * 0.35,
      });
    }
    if (this.cutParticles.length > MAX_CUT_PARTICLES) {
      this.cutParticles.splice(0, this.cutParticles.length - MAX_CUT_PARTICLES);
    }
  }

  setAmount(amount) {
    const k = Math.min(1, amount / this.quality);
    for (let i = 0; i < 2; i++) {
      const m = this.group.children[i];
      if (m && m.geometry?.instanceCount !== undefined) {
        m.geometry.instanceCount = Math.max(1, Math.round(this.full[i] * k));
      }
    }
  }

  update(t, cam, player, sunDir, sunCol, amb) {
    const dt = this.lastUpdateT > 0 ? Math.min(0.1, Math.max(0, t - this.lastUpdateT)) : 0.016;
    this.lastUpdateT = t;
    const u = this.uniforms;
    if (Math.abs(cam.x - this.checkedAt.x) + Math.abs(cam.z - this.checkedAt.y) > 4) {
      this.checkedAt.set(cam.x, cam.z);
      for (let i = 0; i < 2; i++) {
        const m = this.group.children[i];
        m.visible = this.grassNear(cam.x, cam.z, m.material.uniforms.uMaxDist.value);
      }
    }
    u.uTime.value = t; u.uCam.value.copy(cam);
    if (player) {
      u.uPlayer.value.copy(player);
      u.uPushColliders.value[0].set(player.x, player.y, player.z, 1.5);
    }
    u.uSunDir.value.copy(sunDir); u.uSunCol.value.copy(sunCol); u.uAmb.value.copy(amb);

    // Update cut blade physics particles
    if (this.cutParticles.length > 0) {
      let alive = 0;
      for (let i = 0; i < this.cutParticles.length; i++) {
        const p = this.cutParticles[i];
        p.age += dt;
        if (p.age >= p.maxAge) continue;
        p.vy -= 9.8 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.rx += 7.5 * dt;
        p.rz += 5.2 * dt;
        const s = Math.max(0, 1 - p.age / p.maxAge);
        _cutPos.set(p.x, p.y, p.z);
        _cutEuler.set(p.rx, p.ry, p.rz);
        _cutQuat.setFromEuler(_cutEuler);
        _cutScale.setScalar(s);
        _cutMat.compose(_cutPos, _cutQuat, _cutScale);
        this.cutParticleMesh.setMatrixAt(alive, _cutMat);
        this.cutParticles[alive] = p;
        alive++;
      }
      this.cutParticles.length = alive;
      this.cutParticleMesh.count = alive;
      this.cutParticleMesh.instanceMatrix.needsUpdate = true;
    } else if (this.cutParticleMesh.count !== 0) {
      this.cutParticleMesh.count = 0;
    }
  }
}
