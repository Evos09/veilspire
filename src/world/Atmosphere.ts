/**
 * Living World Atmosphere:
 *  - Glowing dusk/night fireflies drifting over meadows, marshes, and rivers (HDR additive -> catches selective bloom)
 *  - Wind-blown autumn leaves & sakura petals tumbling gracefully through the air
 *  - Distant rising hearth/campfire smoke plumes over towns and enemy camps (organic horizon landmarks!)
 *  - Soaring mountain birds gliding in thermal circles high above the world
 *  - BotW-style sunlit wind-gust ribbons curving gracefully through the air
 *  - Biome-adaptive drifting atmospheric motes (meadow pollen, desert dust, peak frost crystals, caldera embers)
 *
 * All layers are GPU-driven (1 draw call each, zero per-frame allocations) for smooth 50+ FPS.
 */
import * as THREE from 'three';
import { TOWNS } from '../data/world.js';
import { sites } from '../data/discovery.js';

export interface AtmosphereHandle {
  group: THREE.Group;
  update(t: number, cam: THREE.Vector3, dayK: number, windX: number, windZ: number, regionId: string): void;
}

const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// ---------------------------------------------------------------- 1. Dusk/Night Glowing Fireflies
function makeFireflies(): { mesh: THREE.Points; uniforms: Record<string, THREE.IUniform> } {
  const N = 220, BOX = 52;
  const pos = new Float32Array(N * 3), seed = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    seed[i * 4] = hash(i * 3 + 1);
    seed[i * 4 + 1] = hash(i * 3 + 2);
    seed[i * 4 + 2] = hash(i * 3 + 3);
    seed[i * 4 + 3] = hash(i * 7 + 19);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uNight: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      attribute vec4 aSeed;
      uniform float uTime, uNight;
      uniform vec3 uCam;
      varying float vPulse;
      void main() {
        vec3 base = aSeed.xyz * ${BOX}.0;
        float ph = aSeed.w * 6.2831;
        base.x += sin(uTime * (0.45 + aSeed.w * 0.4) + ph) * 2.8;
        base.z += cos(uTime * (0.38 + aSeed.x * 0.4) + ph * 1.3) * 2.8;
        base.y = mod(base.y, 10.0) + sin(uTime * 0.9 + ph * 2.1) * 0.9;
        vec3 p = mod(base - uCam + ${(BOX * 0.5).toFixed(2)}, ${BOX.toFixed(1)}) + uCam - ${(BOX * 0.5).toFixed(2)};
        p.y = uCam.y - 3.5 + mod(base.y, 9.5);
        float d = distance(p, uCam);
        float edge = smoothstep(${(BOX * 0.48).toFixed(2)}, ${(BOX * 0.25).toFixed(2)}, d) * smoothstep(1.2, 4.0, d);
        vPulse = (0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * (1.8 + aSeed.w * 2.4) + ph * 3.0), 2.0)) * edge * uNight;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((130.0 + aSeed.w * 80.0) / max(-mv.z, 1.0), 2.0, 14.0) * step(0.01, vPulse);
      }`,
    fragmentShader: /* glsl */`
      varying float vPulse;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        if (r > 1.0) discard;
        float core = exp(-r * r * 5.2);
        vec3 col = mix(vec3(0.65, 0.95, 0.25), vec3(1.85, 1.55, 0.55), core);
        gl_FragColor = vec4(col * core * vPulse * 1.9, core * vPulse);
      }`,
  });
  const mesh = new THREE.Points(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return { mesh, uniforms };
}

// ---------------------------------------------------------------- 2. Wind-Blown Leaves & Blossom Petals
function makeDriftingLeaves(): { mesh: THREE.InstancedMesh; uniforms: Record<string, THREE.IUniform> } {
  const N = 260, BOX = 46;
  const geo = new THREE.PlaneGeometry(0.16, 0.10);
  const seed = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    seed[i * 4] = hash(i * 5 + 11);
    seed[i * 4 + 1] = hash(i * 5 + 13);
    seed[i * 4 + 2] = hash(i * 5 + 17);
    seed[i * 4 + 3] = hash(i * 5 + 23);
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uWind: { value: new THREE.Vector2(1.4, 0.6) },
    uDay: { value: 1 },
    uTintA: { value: new THREE.Color('#d95826') },
    uTintB: { value: new THREE.Color('#f4a6b8') },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */`
      attribute vec4 aSeed;
      uniform float uTime, uDay;
      uniform vec3 uCam;
      uniform vec2 uWind;
      varying float vMix, vAlpha;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vMix = aSeed.w;
        float sp = 0.6 + aSeed.w * 0.9;
        vec3 base = aSeed.xyz * ${BOX}.0;
        base.x += uTime * (uWind.x * 2.2 + 0.6) * sp + sin(uTime * 1.1 + aSeed.y * 25.0) * 1.8;
        base.z += uTime * (uWind.y * 2.2 + 0.3) * sp + cos(uTime * 0.9 + aSeed.x * 25.0) * 1.8;
        base.y -= uTime * (0.45 + aSeed.z * 0.45);
        vec3 p = mod(base - uCam + ${(BOX * 0.5).toFixed(2)}, ${BOX.toFixed(1)}) + uCam - ${(BOX * 0.5).toFixed(2)};
        float d = distance(p, uCam);
        vAlpha = smoothstep(${(BOX * 0.48).toFixed(2)}, ${(BOX * 0.25).toFixed(2)}, d) * smoothstep(1.5, 4.0, d) * (0.35 + 0.65 * uDay);
        // Tumbling flutter rotation
        float a = uTime * (2.5 + aSeed.w * 3.0) + aSeed.x * 20.0;
        float b = uTime * (1.8 + aSeed.z * 2.2) + aSeed.y * 20.0;
        vec3 loc = position * (0.75 + aSeed.w * 0.65);
        loc = vec3(loc.x * cos(a) - loc.z * sin(a), loc.y, loc.x * sin(a) + loc.z * cos(a));
        loc = vec3(loc.x, loc.y * cos(b) - loc.z * sin(b), loc.y * sin(b) + loc.z * cos(b));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p + loc, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uTintA, uTintB;
      uniform float uDay;
      varying float vMix, vAlpha;
      varying vec2 vUv;
      void main() {
        vec2 c = (vUv - 0.5) * 2.0;
        if (c.x * c.x + c.y * c.y * 1.8 > 1.0) discard;
        vec3 col = mix(uTintA, uTintB, vMix) * (0.38 + 0.62 * uDay);
        gl_FragColor = vec4(col, vAlpha * 0.88);
      }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

// ---------------------------------------------------------------- 3. Distant Rising Smoke Plumes (Towns & Mob Camps)
function makeSmokePlumes(land: { heightAt(x: number, z: number): number }): { mesh: THREE.Points; uniforms: Record<string, THREE.IUniform> } {
  const sources: [number, number, number, number][] = []; // [x, y, z, scale]
  for (const t of TOWNS) sources.push([t.p[0], land.heightAt(t.p[0], t.p[1]) + 7.5, t.p[1], 1.25]);
  for (const c of sites(land as any).camps) sources.push([c.x, land.heightAt(c.x, c.z) + 1.8, c.z, 0.95]);

  const PER = 14;
  const N = sources.length * PER;
  const pos = new Float32Array(N * 3), seed = new Float32Array(N * 4);
  for (let si = 0; si < sources.length; si++) {
    const [sx, sy, sz, sc] = sources[si];
    for (let k = 0; k < PER; k++) {
      const i = si * PER + k;
      pos[i * 3] = sx; pos[i * 3 + 1] = sy; pos[i * 3 + 2] = sz;
      seed[i * 4] = k / PER;
      seed[i * 4 + 1] = hash(i * 3 + 5);
      seed[i * 4 + 2] = sc;
      seed[i * 4 + 3] = hash(i * 7 + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uDay: { value: 1 },
    uWind: { value: new THREE.Vector2(1.2, 0.5) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */`
      attribute vec4 aSeed;
      uniform float uTime, uDay;
      uniform vec2 uWind;
      varying float vAlpha;
      void main() {
        float life = fract(aSeed.x + uTime * 0.055);
        float sc = aSeed.z;
        vec3 p = position;
        p.y += life * 38.0 * sc;
        p.x += (uWind.x * 9.0 * life + sin(uTime * 0.6 + aSeed.y * 12.0 + life * 4.0) * 2.2) * sc;
        p.z += (uWind.y * 9.0 * life + cos(uTime * 0.5 + aSeed.w * 12.0 + life * 4.0) * 2.2) * sc;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float d = -mv.z;
        float distFade = smoothstep(26.0, 75.0, d) * (1.0 - smoothstep(420.0, 950.0, d));
        vAlpha = sin(life * 3.14159) * 0.24 * distFade;
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((1600.0 + life * 2400.0) * sc / max(d, 10.0), 4.0, 46.0) * step(0.005, vAlpha);
      }`,
    fragmentShader: /* glsl */`
      uniform float uDay;
      varying float vAlpha;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        if (r > 1.0) discard;
        float soft = pow(1.0 - r * r, 1.8);
        vec3 col = mix(vec3(0.28, 0.32, 0.44), vec3(0.82, 0.80, 0.78), uDay);
        gl_FragColor = vec4(col, soft * vAlpha);
      }`,
  });
  const mesh = new THREE.Points(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return { mesh, uniforms };
}

// ---------------------------------------------------------------- 4. Soaring Mountain Birds
function makeSoaringBirds(): { mesh: THREE.InstancedMesh; update(t: number, cam: THREE.Vector3, dayK: number): void } {
  const N = 16;
  // Simple sleek V-wing glider geometry
  const geo = new THREE.BufferGeometry();
  const verts = new Float32Array([
    0, 0, 0.45, -1.1, 0.14, -0.15, 0, 0, -0.35,
    0, 0, 0.45, 0, 0, -0.35, 1.1, 0.14, -0.15,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({ color: '#1b1d24', side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  const birds = Array.from({ length: N }, (_, i) => ({
    r: 55 + hash(i * 3 + 1) * 110,
    y: 42 + hash(i * 3 + 2) * 55,
    sp: (0.09 + hash(i * 3 + 3) * 0.08) * (i % 2 ? 1 : -1),
    ph: hash(i * 5 + 7) * Math.PI * 2,
    sc: 0.75 + hash(i * 5 + 9) * 0.65,
  }));

  return {
    mesh,
    update(t: number, cam: THREE.Vector3, dayK: number) {
      mesh.visible = dayK > 0.15;
      if (!mesh.visible) return;
      for (let i = 0; i < N; i++) {
        const b = birds[i];
        const a = b.ph + t * b.sp;
        const x = cam.x + Math.cos(a) * b.r;
        const z = cam.z + Math.sin(a) * b.r;
        const y = Math.max(28, cam.y + b.y) + Math.sin(t * 0.6 + b.ph) * 4.0;
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, -a + (b.sp > 0 ? 0 : Math.PI), b.sp > 0 ? -0.22 : 0.22);
        const flap = 1 + Math.sin(t * 5.2 + b.ph * 3.0) * 0.18;
        dummy.scale.set(b.sc, b.sc * flap, b.sc);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

// ---------------------------------------------------------------- 5. BotW-Style Sunlit Wind Ribbons
function makeWindRibbons(): { mesh: THREE.InstancedMesh; uniforms: Record<string, THREE.IUniform> } {
  const N = 32, BOX = 54;
  // 8-segment slender ribbon that curves organically along the wind direction
  const geo = new THREE.PlaneGeometry(4.2, 0.055, 8, 1);
  const seed = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    seed[i * 4] = hash(i * 11 + 3);
    seed[i * 4 + 1] = hash(i * 11 + 7);
    seed[i * 4 + 2] = hash(i * 11 + 13);
    seed[i * 4 + 3] = hash(i * 11 + 19);
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uWind: { value: new THREE.Vector2(1.4, 0.6) },
    uDay: { value: 1 },
    uTint: { value: new THREE.Color('#fff9e8') },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      attribute vec4 aSeed;
      uniform float uTime, uDay;
      uniform vec3 uCam;
      uniform vec2 uWind;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        vUv = uv;
        float speed = 4.2 + aSeed.w * 3.8;
        vec2 wDir = normalize(uWind + vec2(0.001, 0.0004));
        vec2 wPerp = vec2(-wDir.y, wDir.x);
        vec3 base = aSeed.xyz * ${BOX}.0;
        base.xz += wDir * (uTime * speed);
        base.y = mod(base.y, 14.0) + sin(uTime * 0.8 + aSeed.w * 18.0) * 1.1;
        vec3 p = mod(base - uCam + ${(BOX * 0.5).toFixed(2)}, ${BOX.toFixed(1)}) + uCam - ${(BOX * 0.5).toFixed(2)};
        p.y = uCam.y - 2.0 + mod(base.y, 13.5);
        float d = distance(p, uCam);
        float distFade = smoothstep(${(BOX * 0.48).toFixed(2)}, ${(BOX * 0.24).toFixed(2)}, d) * smoothstep(2.5, 7.5, d);
        // Periodic fade-in / fade-out so each streak appears as a brief graceful gust
        float cycle = sin(uTime * (0.55 + aSeed.w * 0.45) + aSeed.x * 24.0);
        float gustVis = smoothstep(0.15, 0.85, cycle);
        vAlpha = distFade * gustVis * (0.28 + 0.72 * uDay);
        // Align ribbon along wind direction with a gentle curling wave along its length
        float lenScale = 0.75 + aSeed.z * 0.7;
        float along = position.x * lenScale;
        float curl = sin(uv.x * 6.2831 - uTime * 3.4 + aSeed.w * 12.0) * 0.26 * sin(uv.x * 3.14159);
        float lift = cos(uv.x * 4.7123 - uTime * 2.6 + aSeed.y * 12.0) * 0.14 * sin(uv.x * 3.14159);
        vec3 wPos = p;
        wPos.xz += wDir * along + wPerp * curl;
        wPos.y += position.y + lift;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(wPos, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uTint;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        float alongFade = sin(vUv.x * 3.14159265);
        float edgeFade = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float a = pow(max(alongFade, 0.0), 1.6) * edgeFade * edgeFade * vAlpha * 0.26;
        if (a < 0.004) discard;
        gl_FragColor = vec4(uTint, a);
      }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return { mesh, uniforms };
}

// ---------------------------------------------------------------- 6. Biome-Adaptive Drifting Motes
// (Meadow pollen in plains, warm dust motes in desert, frost crystals in peaks, glowing embers in caldera)
function makeBiomeMotes(): { mesh: THREE.Points; uniforms: Record<string, THREE.IUniform> } {
  const N = 180, BOX = 42;
  const pos = new Float32Array(N * 3), seed = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    seed[i * 4] = hash(i * 13 + 2);
    seed[i * 4 + 1] = hash(i * 13 + 5);
    seed[i * 4 + 2] = hash(i * 13 + 9);
    seed[i * 4 + 3] = hash(i * 13 + 17);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uWind: { value: new THREE.Vector2(1.0, 0.5) },
    uDay: { value: 1 },
    uColA: { value: new THREE.Color('#fff5c8') },
    uColB: { value: new THREE.Color('#d8f0a0') },
    uRise: { value: 0.08 },   // vertical drift m/s (< 0 snow falling, > 0 embers rising)
    uHDrift: { value: 1.0 },  // horizontal wind multiplier
    uSize: { value: 85.0 },
    uGlow: { value: 1.0 },    // > 1 for HDR embers / glints
    uNightKeep: { value: 0.25 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      attribute vec4 aSeed;
      uniform float uTime, uDay, uRise, uHDrift, uSize, uNightKeep;
      uniform vec3 uCam;
      uniform vec2 uWind;
      varying float vMix, vAlpha;
      void main() {
        vMix = aSeed.w;
        float ph = aSeed.w * 6.28318;
        float sp = 0.65 + aSeed.z * 0.7;
        vec3 base = aSeed.xyz * ${BOX}.0;
        base.x += uTime * uWind.x * uHDrift * sp + sin(uTime * (0.7 + aSeed.w * 0.5) + ph) * 1.4;
        base.z += uTime * uWind.y * uHDrift * sp + cos(uTime * (0.6 + aSeed.x * 0.5) + ph * 1.2) * 1.4;
        base.y += uTime * uRise * sp + sin(uTime * 1.1 + ph * 1.7) * 0.45;
        vec3 p = mod(base - uCam + ${(BOX * 0.5).toFixed(2)}, ${BOX.toFixed(1)}) + uCam - ${(BOX * 0.5).toFixed(2)};
        float d = distance(p, uCam);
        float edge = smoothstep(${(BOX * 0.48).toFixed(2)}, ${(BOX * 0.22).toFixed(2)}, d) * smoothstep(1.2, 3.8, d);
        float twinkle = 0.62 + 0.38 * sin(uTime * (2.2 + aSeed.w * 2.8) + ph * 2.5);
        vAlpha = edge * twinkle * mix(uNightKeep, 1.0, uDay);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((uSize + aSeed.w * 48.0) / max(-mv.z, 1.2), 1.5, 11.0) * step(0.01, vAlpha);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColA, uColB;
      uniform float uGlow;
      varying float vMix, vAlpha;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        if (r > 1.0) discard;
        float core = exp(-r * r * 4.4);
        vec3 col = mix(uColA, uColB, vMix) * uGlow;
        gl_FragColor = vec4(col * core * vAlpha, core * vAlpha * 0.85);
      }`,
  });
  const mesh = new THREE.Points(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return { mesh, uniforms };
}

export function buildAtmosphere(scene: THREE.Scene, land: { heightAt(x: number, z: number): number }): AtmosphereHandle {
  const group = new THREE.Group();
  group.name = 'livingAtmosphere';

  const fireflies = makeFireflies();
  const leaves = makeDriftingLeaves();
  const smoke = makeSmokePlumes(land);
  const birds = makeSoaringBirds();
  const ribbons = makeWindRibbons();
  const motes = makeBiomeMotes();

  group.add(fireflies.mesh, leaves.mesh, smoke.mesh, birds.mesh, ribbons.mesh, motes.mesh);
  scene.add(group);

  const tintA = leaves.uniforms.uTintA.value as THREE.Color;
  const tintB = leaves.uniforms.uTintB.value as THREE.Color;
  const ribTint = ribbons.uniforms.uTint.value as THREE.Color;
  const moteA = motes.uniforms.uColA.value as THREE.Color;
  const moteB = motes.uniforms.uColB.value as THREE.Color;

  return {
    group,
    update(t: number, cam: THREE.Vector3, dayK: number, windX: number, windZ: number, regionId: string) {
      const nightVis = THREE.MathUtils.smoothstep(1 - dayK, 0.22, 0.72);
      fireflies.mesh.visible = nightVis > 0.01 && regionId !== 'frost' && regionId !== 'dunes';
      if (fireflies.mesh.visible) {
        fireflies.uniforms.uTime.value = t;
        (fireflies.uniforms.uCam.value as THREE.Vector3).copy(cam);
        fireflies.uniforms.uNight.value = nightVis;
      }

      // Adapt leaf/petal palette to the current biome (sakura pink/gold in plains, crimson in amberwood, lavender in duskbloom)
      const isBare = regionId === 'frost' || regionId === 'dunes' || regionId === 'caldera';
      leaves.mesh.visible = !isBare;
      if (!isBare) {
        if (regionId === 'amberwood') { tintA.set('#d4441c'); tintB.set('#f09c2c'); }
        else if (regionId === 'duskbloom') { tintA.set('#c470e8'); tintB.set('#f092d0'); }
        else if (regionId === 'emerald') { tintA.set('#5ea844'); tintB.set('#b8d658'); }
        else { tintA.set('#f4b4c4'); tintB.set('#d87834'); }
        leaves.uniforms.uTime.value = t;
        (leaves.uniforms.uCam.value as THREE.Vector3).copy(cam);
        (leaves.uniforms.uWind.value as THREE.Vector2).set(windX, windZ);
        leaves.uniforms.uDay.value = dayK;
      }

      // Sunlit BotW wind ribbons (biome-tinted)
      if (regionId === 'dunes') ribTint.set('#f4d29a');
      else if (regionId === 'frost' || regionId === 'glasswind') ribTint.set('#dceeff');
      else if (regionId === 'caldera') ribTint.set('#ff9e58');
      else if (regionId === 'duskbloom') ribTint.set('#dec8ff');
      else ribTint.set('#fff9e8');
      ribbons.uniforms.uTime.value = t;
      (ribbons.uniforms.uCam.value as THREE.Vector3).copy(cam);
      (ribbons.uniforms.uWind.value as THREE.Vector2).set(windX, windZ);
      ribbons.uniforms.uDay.value = dayK;

      // Biome-adaptive drifting particles: pollen (plains), dust (desert), frost crystals (peaks), embers (caldera)
      const mu = motes.uniforms;
      if (regionId === 'caldera') {
        moteA.set('#ff6a18'); moteB.set('#ffd258');
        mu.uRise.value = 1.45; mu.uHDrift.value = 0.85; mu.uSize.value = 95.0; mu.uGlow.value = 2.15; mu.uNightKeep.value = 1.0;
      } else if (regionId === 'frost') {
        moteA.set('#e4f2ff'); moteB.set('#b8d8ff');
        mu.uRise.value = -1.15; mu.uHDrift.value = 1.25; mu.uSize.value = 92.0; mu.uGlow.value = 1.05; mu.uNightKeep.value = 0.45;
      } else if (regionId === 'dunes') {
        moteA.set('#f0c882'); moteB.set('#d9a458');
        mu.uRise.value = 0.05; mu.uHDrift.value = 2.15; mu.uSize.value = 78.0; mu.uGlow.value = 0.92; mu.uNightKeep.value = 0.20;
      } else if (regionId === 'duskbloom' || regionId === 'glasswind' || regionId === 'ruins') {
        moteA.set('#d8b0ff'); moteB.set('#8ce8ff');
        mu.uRise.value = 0.22; mu.uHDrift.value = 0.65; mu.uSize.value = 88.0; mu.uGlow.value = 1.55; mu.uNightKeep.value = 0.85;
      } else {
        // Plains, Emerald, Amberwood, Coast, Marches: sunlit floating meadow pollen
        moteA.set('#fff6cc'); moteB.set('#d8f09c');
        mu.uRise.value = 0.10; mu.uHDrift.value = 0.95; mu.uSize.value = 76.0; mu.uGlow.value = 1.05; mu.uNightKeep.value = 0.18;
      }
      mu.uTime.value = t;
      (mu.uCam.value as THREE.Vector3).copy(cam);
      (mu.uWind.value as THREE.Vector2).set(windX, windZ);
      mu.uDay.value = dayK;

      smoke.uniforms.uTime.value = t;
      smoke.uniforms.uDay.value = dayK;
      (smoke.uniforms.uWind.value as THREE.Vector2).set(windX, windZ);

      birds.update(t, cam, dayK);
    },
  };
}
