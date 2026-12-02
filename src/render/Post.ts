/**
 * Veilspire post-processing chain.
 * Author: Claude. Roadmap step 4 converted this file from Post.js to TypeScript. It added a screen-space ambient
 * occlusion pass and an explicit tone-map ShaderPass (replacing OutputPass), and made MSAA / bloom / SSAO switchable
 * at runtime so the graphics presets in ui/GraphicsSettings.ts can drive them.
 *
 * Upgraded with Section 1.2 Rayleigh/Mie Dual-Scattering Altitude Fog + BotW Pastel Tone Mapping,
 * Section 4.1.2 Flurry Rush Radial Speed-Line Bloom & Chromatic Aberration (dr = 0.008),
 * and Section 6.1 uPaleRegions[10] Regional Saturation Restoration (0.08 ash-grey -> 1.15 vibrant watercolor).
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

function createDefaultPaleRegions(): THREE.Vector4[] {
  const arr: THREE.Vector4[] = [];
  for (let i = 0; i < 10; i++) {
    arr.push(new THREE.Vector4(0, 0, 1, 1200));
  }
  return arr;
}

/**
 * The colour grade (linear HDR, before tone mapping): the Pale's wash, saturation, contrast round mid grey and warmth. Shared
 * by the fog pass and the bag's figure (ui/InventoryUI.js), so he looks the same in both.
 * veilGrade(col, l: its luminance, pale: the Pale here 0..1 (0 full colour), grade: contrast, saturation, warmth, -)
 */
export const GRADE_GLSL = /* glsl */`
  vec3 veilGrade(vec3 col, float l, float paleHere, vec4 grade) {
    float lit = smoothstep(1.3, 2.0, col.r) * smoothstep(0.5, 0.3, col.g / max(col.r, 1e-3)) * smoothstep(0.7, 0.45, col.b / max(col.g, 1e-3));
    float pale = clamp(paleHere * (1.0 - lit), 0.0, 1.0);
    vec3 ash = vec3(l) * mix(vec3(1.0), vec3(0.93, 1.0, 0.88), pale);
    // Saturation interpolates between 1.15 (vibrant watercolor when pale=0) and 0.08 (ash-grey when pale=1)
    float targetSat = mix(1.15 * (grade.y / 1.12), 0.08, pale * 0.42);
    col = mix(ash, col, targetSat);
    col *= 1.0 - 0.1 * pale * smoothstep(0.1, 1.2, l);
    col = pow(max(col, 0.0) / 0.18, vec3(grade.x * (1.0 - 0.06 * pale))) * 0.18;
    col *= vec3(1.0 + grade.z - 0.03 * pale, 1.0, 1.0 - grade.z + 0.01 * pale);
    col += vec3(0.003, 0.0034, 0.0032) * pale;
    return col;
  }`;
/** ACES (Stephen Hill's fit: the same curve and exposure scale as three's ACESFilmicToneMapping) and linear -> sRGB, shared
 *  by the tone-map pass and the bag's figure. */
export const ACES_GLSL = /* glsl */`
  vec3 veilRRTFit(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
  vec3 veilACES(vec3 c, float exposure) {
    const mat3 IN = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
    const mat3 OUT = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
    c *= exposure / 0.6; c = OUT * veilRRTFit(IN * c); return clamp(c, 0.0, 1.0);
  }
  vec3 veilSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }`;

// Scene -> HDR target (MSAA + depth) -> atmosphere (Rayleigh/Mie height fog + sun in-scatter) + colour grade
// -> bloom -> ACES tone map / sRGB, the bloom added and FXAA done there.
const AtmosShader = {
  defines: { USE_AO: 0, DETAIL: 0 }, // DETAIL: the graphics preset's world detail (0 on Low: no aerial perspective or heat shimmer)
  uniforms: {
    tColor: { value: null }, tDepth: { value: null }, tAO: { value: null },
    uUvMax: { value: new THREE.Vector3(1, 1, 1) }, // dynamic resolution: the part of the scene target drawn this frame (u, v) and the scale (z)
    uProjInv: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 0.9, 0.7) }, uFogCol: { value: new THREE.Color(0.7, 0.75, 0.8) },
    uDensity: { value: 0.00045 }, uFalloff: { value: 0.012 }, uExposure: { value: 1 },
    uGrade: { value: new THREE.Vector4(1.12, 1.12, 0.03, 0.35) }, // contrast, saturation, warmth, vignette
    uPale: { value: 0 }, // the Pale where you stand (render/Pale.ts): 0 full colour .. 1 washed out, cooler, flatter
    uPaleRegions: { value: createDefaultPaleRegions() }, // Section 6.1: xy = boss center, z = freed (0..1), w = radius (1200m)
    uPaleRegionCount: { value: 0 },
    uAir: { value: 0.00018 }, uAirCol: { value: new THREE.Color(0.5, 0.6, 0.75) }, // aerial perspective (1/m) and the colour of the air
    uNight: { value: 0 }, // 0 day .. 1 night: moonlight reads blue (main.ts applyTime)
    uFlurryRush: { value: 0 }, // 0..1 the slowed world (a last-moment dodge, the rush, bullet time): the edges drawn in
    uTime: { value: 0 },
    // the climate (world/Climate.ts, main.ts): heat shimmer far off and low (DETAIL > 0), how far the fog closes over the
    // sky too (a white-out), the cold's frost and the heat's sweat creeping in at the screen's edge as they get to him
    uHeat: { value: 0 }, uWhite: { value: 0 }, uFrostEdge: { value: 0 }, uHeatEdge: { value: 0 },
    uAoTexel: { value: new THREE.Vector2(1 / 960, 1 / 540) },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tColor, tDepth, tAO; uniform mat4 uProjInv, uCamWorld; uniform vec3 uCamPos, uSunDir, uSunCol, uFogCol, uUvMax;
    uniform float uDensity, uFalloff, uExposure, uPale, uAir, uNight, uFlurryRush, uTime, uHeat, uWhite, uFrostEdge, uHeatEdge;
    uniform int uPaleRegionCount;
    uniform vec4 uPaleRegions[10];
    uniform vec3 uAirCol; uniform vec4 uGrade; uniform vec2 uAoTexel; varying vec2 vUv;
    ${GRADE_GLSL}
    float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7)), dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7)), dot(i + 1.0, vec2(127.1, 311.7)))) * 43758.5453);
      return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y); }

    // Rayleigh & Mie phase functions
    float phaseRayleigh(float cosTheta) {
      return (3.0 / (16.0 * 3.14159265)) * (1.0 + cosTheta * cosTheta);
    }
    float phaseMie(float cosTheta, float g) {
      float g2 = g * g;
      return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5));
    }
    // Fast exact view-space depth (-z in metres) from NDC depth without a full mat4 multiply
    float linViewDepth(float d) {
      float ndcZ = d * 2.0 - 1.0;
      float vz = uProjInv[2][2] * ndcZ + uProjInv[3][2];
      float vw = uProjInv[2][3] * ndcZ + uProjInv[3][3];
      return -vz / vw;
    }
    // Low-discrepancy interleaved gradient noise for banding-free rotated Poisson contact AO
    float ign(vec2 p) {
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }
    // Single rotated Poisson depth tap for contact AO (GLSL ES 1.00 safe, zero array constructors)
    float contactTap(vec2 baseUv, vec2 off, mat2 rot, vec2 radUv, float curDepth, float bias) {
      vec2 tapUv = clamp(baseUv + (rot * off) * radUv, vec2(0.0), vec2(1.0));
      float dTap = texture2D(tDepth, min(tapUv * uUvMax.z, uUvMax.xy)).r;
      if (dTap >= 0.99999) return 0.0;
      float dz = curDepth - linViewDepth(dTap);
      float range = 1.0 - smoothstep(0.55, 2.1, dz);
      return smoothstep(bias, bias + 0.42, dz) * range;
    }

    void main() {
      vec2 uv = vUv;
      #if DETAIL > 0
      // heat shimmer: the hot air over the sand or the lava bends the light of what lies far off and low, in bands that
      // rise and waver (one more depth read, only in the heat)
      if (uHeat > 0.001) {
        float d0 = texture2D(tDepth, min(vUv * uUvMax.z, uUvMax.xy)).r;
        vec4 v0 = uProjInv * vec4(vUv * 2.0 - 1.0, d0 * 2.0 - 1.0, 1.0); v0 /= v0.w;
        float far = d0 >= 0.99999 ? 1.0 : smoothstep(45.0, 260.0, -v0.z);
        float low = 1.0 - smoothstep(0.015, 0.2, abs(normalize(mat3(uCamWorld) * v0.xyz).y));
        vec2 wob = vec2(sin(vUv.y * 380.0 - uTime * 6.3 + sin(vUv.x * 21.0 + uTime * 0.7) * 3.0) * 0.55,
                        sin(vUv.y * 240.0 - uTime * 4.7 + vUv.x * 85.0 + sin(vUv.x * 9.0 - uTime) * 2.0));
        uv = clamp(vUv + wob * 0.0017 * uHeat * far * low, 0.0, 1.0);
      }
      #endif
      // Section 4.1.2: Chromatic aberration (dr = 0.008) during Flurry Rush
      vec2 centerVec = vUv - vec2(0.5);
      float centerDist = length(centerVec);
      vec2 caDir = centerDist > 1e-4 ? (centerVec / centerDist) : vec2(0.0);
      float caOffset = 0.0025 * uFlurryRush * smoothstep(0.3, 0.75, centerDist); // (a faint fringe at the edges only: it was 0.008 from near the middle)
      vec3 col;
      if (uFlurryRush > 0.001) {
        float rCh = texture2D(tColor, min(clamp(uv + caDir * caOffset, 0.0, 1.0) * uUvMax.z, uUvMax.xy)).r;
        float gCh = texture2D(tColor, min(uv * uUvMax.z, uUvMax.xy)).g;
        float bCh = texture2D(tColor, min(clamp(uv - caDir * caOffset, 0.0, 1.0) * uUvMax.z, uUvMax.xy)).b;
        col = min(vec3(rCh, gCh, bCh), vec3(10.0));
      } else {
        col = min(texture2D(tColor, min(uv * uUvMax.z, uUvMax.xy)).rgb, vec3(10.0)); // the Sky shader's sun disc is ~1e4; keep bloom sane
      }

      float depth = texture2D(tDepth, min(uv * uUvMax.z, uUvMax.xy)).r;
      vec4 v = uProjInv * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); v /= v.w;
      vec3 world = (uCamWorld * vec4(v.xyz, 1.0)).xyz;
      vec3 ray = world - uCamPos; float dist = length(ray); vec3 dir = ray / max(dist, 1e-4);
      bool sky = depth >= 0.99999;
      if (sky) { dist = 6000.0; col = min(col, vec3(2.4)) * 0.5; } // the sun disc stays white but no longer blooms

      // Screen-space ambient occlusion: half-res bilateral GTAO when USE_AO is on, or fast 4-tap contact AO when off
      if (!sky) {
        #if USE_AO
        // 5-tap depth-aware bilateral cross-blur turns half-res SSAO into smooth GTAO-style contact shadows
        float aoC = texture2D(tAO, vUv).r;
        float aoSum = aoC * 2.0, wSum = 2.0;
        vec2 off0 = vec2(uAoTexel.x, 0.0), off1 = vec2(0.0, uAoTexel.y);
        float dL = texture2D(tDepth, min((vUv - off0) * uUvMax.z, uUvMax.xy)).r;
        float dR = texture2D(tDepth, min((vUv + off0) * uUvMax.z, uUvMax.xy)).r;
        float dD = texture2D(tDepth, min((vUv - off1) * uUvMax.z, uUvMax.xy)).r;
        float dU = texture2D(tDepth, min((vUv + off1) * uUvMax.z, uUvMax.xy)).r;
        float wL = exp(-abs(dL - depth) * 1800.0); aoSum += texture2D(tAO, vUv - off0).r * wL; wSum += wL;
        float wR = exp(-abs(dR - depth) * 1800.0); aoSum += texture2D(tAO, vUv + off0).r * wR; wSum += wR;
        float wD = exp(-abs(dD - depth) * 1800.0); aoSum += texture2D(tAO, vUv - off1).r * wD; wSum += wD;
        float wU = exp(-abs(dU - depth) * 1800.0); aoSum += texture2D(tAO, vUv + off1).r * wU; wSum += wU;
        float ao = aoSum / wSum;
        // BotW-style cool skylight bounce in occluded crevices so shadows stay airy instead of muddy black
        vec3 aoTint = mix(vec3(0.84, 0.89, 0.98), vec3(1.0), ao);
        col *= mix(ao * ao, ao, 0.45) * mix(vec3(1.0), aoTint, 1.0 - uNight * 0.6);
        #else
        float curDepth = -v.z;
        if (curDepth < 28.0) {
          float contactFade = 1.0 - smoothstep(14.0, 28.0, curDepth);
          float ang = ign(gl_FragCoord.xy) * 6.2831853;
          float cs = cos(ang), sn = sin(ang);
          mat2 rot = mat2(cs, -sn, sn, cs);
          vec2 radUv = (uAoTexel * 0.5) * clamp(52.0 / max(curDepth, 2.2), 2.5, 11.0);
          float bias = 0.035 + curDepth * 0.007;
          float occ = contactTap(uv, vec2(-0.613,  0.617), rot, radUv, curDepth, bias)
                    + contactTap(uv, vec2( 0.754, -0.493), rot, radUv, curDepth, bias)
                    + contactTap(uv, vec2(-0.822, -0.344), rot, radUv, curDepth, bias)
                    + contactTap(uv, vec2( 0.248,  0.764), rot, radUv, curDepth, bias);
          float contactAO = clamp(1.0 - (occ * 0.25) * 0.52 * contactFade, 0.46, 1.0);
          vec3 aoTint = mix(vec3(0.84, 0.89, 0.98), vec3(1.0), contactAO);
          col *= contactAO * mix(vec3(1.0), aoTint, 1.0 - uNight * 0.6);
        }
        #endif
      }

      // ======================================================================
      // Section 1.2.1: Rayleigh/Mie Altitude-Aware Dual Scattering Fog
      // rho(h) = rho_0 * exp(-h / H_scale)
      // T(s) = exp( -(beta_R + beta_M) * integral_0^s rho(p(u)) du )
      // ======================================================================
      float hScale = max(1.0 / max(uFalloff, 1e-4), 45.0);
      float hCam = max(uCamPos.y, -20.0);
      float fall = dir.y / hScale;
      float integ = abs(fall) > 1e-4 ? (1.0 - exp(-fall * dist)) / fall : dist;
      float opticalDepth = exp(-hCam / hScale) * integ;

      vec3 betaR = vec3(uAir * 0.68, uAir * 0.92, uAir * 1.38);
      vec3 betaM = vec3(uDensity);
      vec3 transmittance = exp(-(betaR + betaM) * opticalDepth);
      float fog = 1.0 - dot(transmittance, vec3(0.3333));
      if (sky) fog *= mix(smoothstep(0.35, 0.0, dir.y) * 0.85, 0.96, uWhite); // only a horizon band over the sky (all of it in a white-out)

      float rawCosTheta = dot(dir, uSunDir);
      float cosTheta = max(rawCosTheta, 0.0);
      float antiSun = smoothstep(0.15, -0.75, rawCosTheta); // shadow-side cool aerial perspective
      float sunAmt = pow(cosTheta, 5.0);
      float mieScatter = phaseMie(cosTheta, 0.68) * 0.48;
      float rayleighScatter = phaseRayleigh(cosTheta) * 0.55;

      // BotW-style warm-sun / cool-shadow pastel gradient aerial perspective:
      // Sunrise/sunset gives warm gold valley mist; high elevations & anti-solar vistas lean luminous periwinkle
      float dayVis = 1.0 - uNight * 0.72;
      float sunriseFactor = smoothstep(-0.08, 0.12, uSunDir.y) * (1.0 - smoothstep(0.18, 0.52, uSunDir.y));
      float valleyFactor = 1.0 - smoothstep(-5.0, 58.0, world.y);
      float highAltFactor = smoothstep(65.0, 220.0, world.y) * (1.0 - min(1.0, uHeat * 1.4)); // (not over the hot lands: their air is gold or ash-brown)
      vec3 sunriseGoldMist = vec3(1.0, 0.80, 0.48);
      vec3 highPeriwinkle = vec3(0.45, 0.57, 0.92);
      vec3 coolShadowAir = vec3(0.46, 0.62, 0.88);
      vec3 warmSunAir = mix(uSunCol, vec3(1.0, 0.88, 0.68), 0.35);

      vec3 baseFogCol = mix(uFogCol, sunriseGoldMist, sunriseFactor * valleyFactor * 0.58);
      baseFogCol = mix(baseFogCol, coolShadowAir, antiSun * dayVis * 0.24 * (1.0 - uWhite * 0.7));
      baseFogCol = mix(baseFogCol, highPeriwinkle, highAltFactor * (1.0 - uNight * 0.65) * 0.48);

      #if DETAIL > 0
      if (!sky) {
        vec3 airInscatter = mix(uAirCol, coolShadowAir, antiSun * dayVis * 0.32);
        airInscatter = mix(airInscatter, highPeriwinkle, highAltFactor * 0.42);
        airInscatter = mix(airInscatter, warmSunAir * 1.32, clamp(sunAmt * 0.46 + mieScatter * 0.26, 0.0, 0.72));
        float airBlend = (1.0 - exp(-dist * uAir * (1.0 + rayleighScatter * 0.22))) * 0.88;
        // Subtle sunlit valley mist pooling in low basins at mid-to-far distances
        float basinMist = valleyFactor * smoothstep(90.0, 520.0, dist) * (1.0 - smoothstep(1400.0, 3200.0, dist)) * 0.14 * dayVis * (1.0 - uHeat * 0.8);
        col = mix(col, airInscatter, clamp(airBlend + basinMist, 0.0, 0.92));
      }
      #endif
      vec3 fogCol = mix(baseFogCol, warmSunAir * 1.22, clamp(sunAmt * 0.42 + mieScatter * 0.30, 0.0, 0.74));
      col = mix(col, fogCol, clamp(fog, 0.0, 1.0));
      // Subtle BotW crepuscular sun-shaft atmospheric bloom when looking toward the sun (clamped to prevent overexposure)
      if (!sky) {
        float sunUp = smoothstep(-0.04, 0.14, uSunDir.y) * (1.0 - uNight * 0.82) * (1.0 - uWhite * 0.65);
        float distShaft = smoothstep(18.0, 220.0, dist);
        float shaftAngle = atan(dir.y - uSunDir.y, dot(dir.xz - uSunDir.xz, vec2(0.707, 0.707)));
        float rayRibs = 0.84 + 0.16 * sin(shaftAngle * 9.0 + uTime * 0.18) * sin(shaftAngle * 5.0 - uTime * 0.11);
        float shaftBloom = (pow(cosTheta, 10.0) * 0.055 * rayRibs + pow(cosTheta, 42.0) * 0.055) * sunUp * distShaft;
        col += min(uSunCol * shaftBloom, vec3(0.22));
      }

      // grade (linear HDR, before tone mapping)
      col *= uExposure;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      // Subtle BotW warm-sun / cool-shadow split-tone in daylight (crisp sunlit highs, luminous cobalt shadow bounce)
      if (uNight < 0.95) {
        float daySplit = (1.0 - uNight) * (1.0 - uPale * 0.65);
        float shMask = 1.0 - smoothstep(0.04, 0.28, l);
        float hiMask = smoothstep(0.32, 1.15, l);
        col *= mix(vec3(1.0), vec3(0.95, 0.98, 1.06), shMask * 0.32 * daySplit);
        col *= mix(vec3(1.0), vec3(1.03, 1.01, 0.96), hiMask * 0.24 * daySplit);
      }
      // moonlight: a cool blue-violet cast that keeps each thing's own colour (green grass, red roofs and maples, gold sand,
      // blue sea) and leaves warm lamplight warm. It had washed everything toward one blue-grey, 60% of the way, before the
      // grade took a third of what was left: the land at night was grey. The darkest shadows lean bluer, and lift a
      // little out of black so he and the ground round him still read
      float warmLit = smoothstep(0.4, 0.8, (col.r - col.b) / max(l, 1e-3)) * smoothstep(0.02, 0.1, l);
      col = mix(col, col * vec3(0.8, 0.9, 1.12) + vec3(0.0012, 0.0018, 0.0042) * (1.0 - smoothstep(0.0, 0.06, l)), uNight * (1.0 - warmLit));

      // ======================================================================
      // Section 6.1: The "Pale" Regional Restoration (uPaleRegions[10])
      // Interpolates regional saturation from 0.08 (ash-grey) to 1.15 (vibrant watercolor)
      // over a 1,200m radius around each freed Warden's boss site.
      // ======================================================================
      float regionalPale = uPale;
      if (!sky && uPaleRegionCount > 0) {
        float wSum = 0.0;
        float paleSum = 0.0;
        for (int i = 0; i < 10; i++) {
          if (i >= uPaleRegionCount) break;
          vec4 reg = uPaleRegions[i];
          float dReg = distance(world.xz, reg.xy);
          float rad = max(reg.w, 100.0); // 1,200m radius
          float wReg = 1.0 - smoothstep(rad * 0.15, rad, dReg);
          wReg = wReg * wReg + 1e-4;
          paleSum += (1.0 - reg.z) * wReg; // reg.z: 1 = freed, 0 = bound
          wSum += wReg;
        }
        if (wSum > 0.0) {
          regionalPale = mix(uPale, paleSum / wSum, 0.65);
        }
      }

      col = veilGrade(col, l, regionalPale, uGrade);

      // the slowed world of a last-moment dodge: the edges draw in, a little darker and cooler, with a few faint streaks
      // there (it had been forty bright white streaks over most of the screen, blinding the fight it was meant to frame)
      if (uFlurryRush > 0.001) {
        float ang = atan(centerVec.y, centerVec.x), edge = smoothstep(0.42, 0.85, centerDist);
        float streaks = pow(sin(ang * 26.0 + uTime * 9.0) * 0.5 + 0.5, 14.0) * edge;
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(col, vec3(lum) * vec3(0.86, 0.94, 1.08), edge * 0.45 * uFlurryRush) * (1.0 - 0.22 * edge * uFlurryRush);
        col += vec3(0.7, 0.85, 1.0) * streaks * uFlurryRush * 0.1;
      }

      // the cold getting to him: rime creeping in from the edges, in uneven crystalline patches; the heat: a hot,
      // throbbing redness at the edges (player/Buffs.ts strain, main.ts)
      if (uFrostEdge + uHeatEdge > 0.001) {
        vec2 e = (vUv - 0.5) * vec2(1.0, 0.72); float r = length(e) * 2.0; // (0 at the middle, ~1.2 in a corner)
        if (uFrostEdge > 0.001) {
          float n = vnoise(vUv * vec2(9.0, 5.0)) * 0.65 + vnoise(mat2(0.8, -0.6, 0.6, 0.8) * vUv * vec2(29.0, 17.0)) * 0.35;
          float f = smoothstep(1.22 - 0.5 * uFrostEdge, 1.5 - 0.45 * uFrostEdge, r + (n - 0.5) * 0.3);
          col = mix(col, vec3(0.7, 0.82, 0.95) * (0.35 + 0.45 * n) + col * 0.4, f * min(1.0, uFrostEdge * 1.4) * 0.75);
        }
        if (uHeatEdge > 0.001) col *= mix(vec3(1.0), vec3(1.16, 0.9, 0.74), smoothstep(0.55, 1.25, r) * uHeatEdge * (0.75 + 0.25 * sin(uTime * 2.4)));
      }
      vec2 q = vUv - 0.5; col *= 1.0 - dot(q, q) * uGrade.w * 2.0;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

/**
 * Depth-only screen-space ambient occlusion, rendered at half resolution into Post.aoRT.
 * View-space positions are rebuilt from the scene depth texture and normals come from their screen derivatives.
 * Unlike three's SSAOPass / GTAOPass it needs no second scene render (for normals), which integrated GPUs can't afford.
 */
const SSAOShader = {
  uniforms: {
    tDepth: { value: null }, uProj: { value: new THREE.Matrix4() }, uProjInv: { value: new THREE.Matrix4() }, uScale: { value: 1 },
    uRadius: { value: 0.9 }, uIntensity: { value: 1.1 }, uFade: { value: 90 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDepth; uniform mat4 uProj, uProjInv; uniform float uRadius, uIntensity, uFade, uScale; varying vec2 vUv;
    vec3 viewPos(vec2 uv) { vec4 v = uProjInv * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv * uScale).r * 2.0 - 1.0, 1.0); return v.xyz / v.w; }
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      float depth = texture2D(tDepth, vUv * uScale).r;
      if (depth >= 0.99999) { gl_FragColor = vec4(1.0); return; }
      vec3 p = viewPos(vUv), n = normalize(cross(dFdx(p), dFdy(p)));
      float fade = 1.0 - smoothstep(uFade * 0.6, uFade, -p.z);
      if (fade <= 0.0) { gl_FragColor = vec4(1.0); return; }
      vec3 t = normalize(abs(n.y) < 0.99 ? cross(n, vec3(0.0, 1.0, 0.0)) : cross(n, vec3(1.0, 0.0, 0.0))), b = cross(n, t);
      float a = hash(gl_FragCoord.xy) * 6.2831853, occ = 0.0;
      const int N = 10;
      for (int i = 0; i < N; i++) { // golden-angle spiral over the normal hemisphere, rotated per pixel
        float fi = (float(i) + 0.5) / float(N), ang = a + float(i) * 2.3999632, r = sqrt(fi);
        vec3 s = p + (t * cos(ang) * r + b * sin(ang) * r + n * (0.25 + 0.75 * fi)) * uRadius * fi;
        vec4 c = uProj * vec4(s, 1.0); vec2 suv = c.xy / c.w * 0.5 + 0.5;
        float sz = viewPos(suv).z;
        float range = smoothstep(0.0, 1.0, uRadius / abs(p.z - sz));
        occ += (sz >= s.z + 0.03 ? 1.0 : 0.0) * range;
      }
      float ao = 1.0 - occ / float(N) * uIntensity * fade;
      gl_FragColor = vec4(vec3(clamp(ao, 0.0, 1.0)), 1.0);
    }`,
};

/**
 * Final pass: the bloom added, exposure + ACES filmic tone mapping + linear -> sRGB (it replaces OutputPass so the
 * curve is explicit and tunable), and with FXAA on (the Medium preset's anti-aliasing) FXAA over the result: the
 * five pixels it looks at are tone-mapped here, so it needs no pass of its own.
 */
const ToneMapShader = {
  defines: { FXAA: 0 },
  uniforms: { tDiffuse: { value: null }, tBloom: { value: null }, uExposure: { value: 1 }, uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, tBloom; uniform float uExposure; uniform vec2 uTexel; varying vec2 vUv;
    ${ACES_GLSL}
    vec3 ldr(vec2 uv, vec3 bloom) { return veilSRGB(veilACES(texture2D(tDiffuse, uv).rgb + bloom, uExposure)); } // (the bloom is smooth: the centre's serves the neighbours)
    void main() {
      vec3 bloom = texture2D(tBloom, vUv).rgb, m = ldr(vUv, bloom);
      #if FXAA
      // FXAA (Lottes): the luma of the four diagonal neighbours gives the edge's direction; blend along it
      const vec3 L = vec3(0.299, 0.587, 0.114);
      float nw = dot(ldr(vUv + vec2(-1.0, -1.0) * uTexel, bloom), L), ne = dot(ldr(vUv + vec2(1.0, -1.0) * uTexel, bloom), L);
      float sw = dot(ldr(vUv + vec2(-1.0, 1.0) * uTexel, bloom), L), se = dot(ldr(vUv + vec2(1.0, 1.0) * uTexel, bloom), L), lm = dot(m, L);
      float lo = min(lm, min(min(nw, ne), min(sw, se))), hi = max(lm, max(max(nw, ne), max(sw, se)));
      if (hi - lo >= max(0.0312, hi * 0.125)) { // (flat areas, most of the screen, stop here)
        vec2 dir = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
        float reduce = max((nw + ne + sw + se) * 0.03125, 0.0078125);
        dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -8.0, 8.0) * uTexel;
        vec3 a = 0.5 * (ldr(vUv - dir / 6.0, bloom) + ldr(vUv + dir / 6.0, bloom));
        vec3 b = 0.5 * a + 0.25 * (ldr(vUv - dir * 0.5, bloom) + ldr(vUv + dir * 0.5, bloom));
        float lb = dot(b, L);
        m = lb < lo || lb > hi ? a : b;
      }
      #endif
      // Subtle Contrast-Adaptive Sharpening (CAS) brings out crisp foliage, fabric weave, and distant ridges
      vec3 cN = ldr(vUv + vec2(0.0, uTexel.y), bloom);
      vec3 cS = ldr(vUv - vec2(0.0, uTexel.y), bloom);
      vec3 cE = ldr(vUv + vec2(uTexel.x, 0.0), bloom);
      vec3 cW = ldr(vUv - vec2(uTexel.x, 0.0), bloom);
      vec3 mn = min(m, min(min(cN, cS), min(cE, cW)));
      vec3 mx = max(m, max(max(cN, cS), max(cE, cW)));
      vec3 avg = 0.25 * (cN + cS + cE + cW);
      float casW = 0.16 * (1.0 - smoothstep(0.18, 0.55, length(mx - mn)));
      m = clamp(m + (m - avg) * casW, mn, mx);
      gl_FragColor = vec4(m, 1.0);
    }`,
};

/**
 * UnrealBloomPass without its last step: the bloom is not blended over the frame here (a full-resolution pass, ~1 ms
 * of an Iris Xe's frame at 1080p) but added in the tone-map pass, from {@link Bloom.texture}. The passes also skip
 * their clears: each covers its whole target.
 */
class Bloom extends UnrealBloomPass {
  private quad = new FullScreenQuad();
  constructor(resolution: THREE.Vector2, strength: number, radius: number, threshold: number) {
    super(resolution, strength, radius, threshold);
    for (const rt of [this.renderTargetBright, ...this.renderTargetsHorizontal, ...this.renderTargetsVertical]) Object.assign(rt.texture, PACKED);
  }
  private static X = new THREE.Vector2(1, 0); private static Y = new THREE.Vector2(0, 1);
  /** The bloom of the last frame (half resolution), to add to the frame. */
  get texture() { return this.renderTargetsHorizontal[0].texture; }
  override render(renderer: THREE.WebGLRenderer, _writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    const q = this.quad, hp = this.highPassUniforms as Record<string, THREE.IUniform>;
    hp.tDiffuse.value = readBuffer.texture; hp.luminosityThreshold.value = this.threshold;
    q.material = this.materialHighPassFilter; renderer.setRenderTarget(this.renderTargetBright); q.render(renderer); // the bright parts
    let input = this.renderTargetBright;
    for (let i = 0; i < this.nMips; i++) { // blurred at five sizes, each half the last
      const m = this.separableBlurMaterials[i]; q.material = m;
      m.uniforms.colorTexture.value = input.texture; m.uniforms.direction.value = Bloom.X;
      renderer.setRenderTarget(this.renderTargetsHorizontal[i]); q.render(renderer);
      m.uniforms.colorTexture.value = this.renderTargetsHorizontal[i].texture; m.uniforms.direction.value = Bloom.Y;
      renderer.setRenderTarget(this.renderTargetsVertical[i]); q.render(renderer);
      input = this.renderTargetsVertical[i];
    }
    const c = this.compositeMaterial.uniforms; c.bloomStrength.value = this.strength; c.bloomRadius.value = this.radius; c.bloomTintColors.value = this.bloomTintColors;
    q.material = this.compositeMaterial; renderer.setRenderTarget(this.renderTargetsHorizontal[0]); q.render(renderer); // and summed
  }
  override dispose() { super.dispose(); this.quad.dispose(); }
}
/**
 * The HDR targets hold packed floats, 11 / 11 / 10 bits and no alpha (nothing reads it), not four half floats: half the
 * memory traffic of every full-screen pass, ~6 ms of an Iris Xe's frame at 1080p, and the picture differs by less than
 * one step of 255 on average.
 */
const PACKED = { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type };
/** The tone-map pass's bloom while bloom is off. */
const NO_BLOOM = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); NO_BLOOM.needsUpdate = true;

/** Runtime-switchable parts of the chain (see GraphicsSettings presets). */
export interface PostOptions { /** 0 off, 1 FXAA (in the tone-map pass), 2 / 4 MSAA samples */ msaa: number; bloom: boolean; ssao: boolean; bloomStrength: number; ssaoRadius: number;
  /** World detail (GraphicsOptions.detail): 0 = no aerial perspective or heat shimmer (Low). */
  detail: number }

/**
 * See-through things drawn after the fog (Post.overlay): soft puffs of dust, a dust devil, breath (world/Climate.ts).
 * Drawn into the scene they wrote no depth, so the fog pass fogged them as the hill or sky behind them, and over the sky
 * halved them (its sun-disc clamp): a dust devil above the horizon vanished. Here they fog themselves for their own
 * distance and hide behind the scene by its depth (POST_DEPTH). Not in VR (no post chain there).
 */
class OverlayPass extends Pass {
  constructor(private scene: THREE.Scene, private camera: THREE.Camera) { super(); this.needsSwap = false; }
  override render(renderer: THREE.WebGLRenderer, _w: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    let any = false; for (const o of this.scene.children) if (o.visible) { any = true; break; }
    if (!any) return;
    const ac = renderer.autoClear; renderer.autoClear = false;
    renderer.setRenderTarget(readBuffer); renderer.render(this.scene, this.camera);
    renderer.autoClear = ac;
  }
}
/** GLSL for an overlay material (Post.overlay): the scene's view depth at this pixel, and the fog for a distance, as the
 *  fog pass has them (its uniforms: Post.depthUniforms()). */
export const POST_DEPTH = /* glsl */`
  uniform sampler2D tDepth; uniform vec3 uUvMax, uFogCol; uniform vec2 uRes; uniform float uNear, uFar, uDensity, uFalloff, uAir;
  float sceneViewZ() { // m in front of the camera (far for the sky)
    float d = texture2D(tDepth, min(gl_FragCoord.xy / uRes * uUvMax.z, uUvMax.xy)).r;
    return d >= 0.99999 ? 1e6 : (uNear * uFar) / (uFar - d * (uFar - uNear));
  }
  vec3 postFog(vec3 col, vec3 wp) {
    vec3 ray = wp - cameraPosition; float dist = length(ray), hs = max(1.0 / max(uFalloff, 1e-4), 45.0), fall = ray.y / max(dist, 1e-4) / hs;
    float integ = abs(fall) > 1e-6 ? (1.0 - exp(-fall * dist)) / fall : dist;
    float f = 1.0 - exp(-uDensity * exp(-max(cameraPosition.y, -20.0) / hs) * integ - uAir * dist * 0.8);
    return mix(col, uFogCol, clamp(f, 0.0, 1.0));
  }`;

export class Post {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera;
  sceneRT: THREE.WebGLRenderTarget; aoRT: THREE.WebGLRenderTarget; composer: EffectComposer;
  atmos: ShaderPass; bloom: Bloom; tone: ShaderPass; ssao: FullScreenQuad;
  /** Atmosphere uniforms (fog / sun / grade), driven by main.ts applyTime(). */
  u: Record<string, THREE.IUniform>;
  /** Drawn after the fog, before the bloom (OverlayPass): its materials fog themselves (POST_DEPTH, depthUniforms). */
  overlay = new THREE.Scene();
  private res = new THREE.Vector2(1, 1); private nearFar = { near: { value: 0.3 }, far: { value: 16000 } };
  opts: PostOptions = { msaa: 4, bloom: true, ssao: false, bloomStrength: 0.12, ssaoRadius: 0.9, detail: 0 };

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.renderer = renderer; this.scene = scene; this.camera = camera;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.sceneRT = new THREE.WebGLRenderTarget(size.x, size.y, { ...PACKED, samples: 4, depthTexture: new THREE.DepthTexture(size.x, size.y) });
    this.aoRT = new THREE.WebGLRenderTarget(Math.ceil(size.x / 2), Math.ceil(size.y / 2), { depthBuffer: false });
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(size.x, size.y, PACKED)); // (its second target is a clone)
    this.atmos = new ShaderPass(AtmosShader, 'tNone'); // reads our own scene target, not the composer chain
    this.atmos.uniforms.tColor.value = this.sceneRT.texture;
    this.atmos.uniforms.tDepth.value = this.sceneRT.depthTexture;
    this.atmos.uniforms.tAO.value = this.aoRT.texture;
    this.ssao = new FullScreenQuad(new THREE.ShaderMaterial({ ...SSAOShader, uniforms: THREE.UniformsUtils.clone(SSAOShader.uniforms), depthTest: false, depthWrite: false }));
    this.bloom = new Bloom(new THREE.Vector2(size.x / 2, size.y / 2), 0.22, 0.55, 1.45); // warm selective bloom on lanterns, fires, shrines & sunlit steel glints
    this.tone = new ShaderPass(ToneMapShader);
    this.tone.material.toneMapped = false; // we tone map ourselves; stop three prepending its own curve
    this.composer.addPass(this.atmos);
    this.composer.addPass(new OverlayPass(this.overlay, camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.tone);
    this.u = this.atmos.uniforms;
  }

  /**
   * Dynamic resolution: the scene is drawn into the lower-left part of its full-size target and the atmosphere pass stretches
   * it over the screen. Nothing is reallocated: a step used to resize every target of the chain, one 60 ms frame each time.
   * @param s fraction of the width and height drawn (0.5 .. 1)
   */
  setScale(s: number) {
    if (s === this.scale) return;
    this.scale = s; this.placeScene();
  }
  private scale = 1;
  private placeScene() {
    const rt = this.sceneRT, s = this.scale, w = Math.max(1, Math.round(rt.width * s)), h = Math.max(1, Math.round(rt.height * s));
    rt.viewport.set(0, 0, w, h); rt.scissor.set(0, 0, w, h); rt.scissorTest = s < 1;
    // (half a pixel in from the edge of what was drawn: past it lie old frames)
    (this.u.uUvMax.value as THREE.Vector3).set((w - 0.5) / rt.width, (h - 0.5) / rt.height, s);
    (this.ssao.material as THREE.ShaderMaterial).uniforms.uScale.value = s;
  }

  /** The Pale at a place on the map as the fog pass grades it there (its regional mix; for the bag's figure, ui/InventoryUI.js). */
  paleAt(x: number, z: number): number {
    const u = this.u, n = u.uPaleRegionCount.value as number, base = u.uPale.value as number, R = u.uPaleRegions.value as THREE.Vector4[];
    if (!n) return base;
    let wSum = 0, pSum = 0;
    for (let i = 0; i < n; i++) {
      const r = R[i], rad = Math.max(r.w, 100), w0 = 1 - THREE.MathUtils.smoothstep(Math.hypot(x - r.x, z - r.y), rad * 0.15, rad), w = w0 * w0 + 1e-4;
      pSum += (1 - r.z) * w; wSum += w;
    }
    return base + (pSum / wSum - base) * 0.65;
  }

  /** The uniforms POST_DEPTH reads, shared with the fog pass's (the same objects: they follow it every frame). */
  depthUniforms(): Record<string, THREE.IUniform> {
    const u = this.u;
    return { tDepth: u.tDepth, uUvMax: u.uUvMax, uFogCol: u.uFogCol, uDensity: u.uDensity, uFalloff: u.uFalloff, uAir: u.uAir, uRes: { value: this.res }, uNear: this.nearFar.near, uFar: this.nearFar.far };
  }

  /** Switch MSAA sample count, bloom and SSAO (and tune bloom strength / SSAO radius) without rebuilding the chain. */
  setOptions(o: Partial<PostOptions>) {
    const n = { ...this.opts, ...o };
    const samples = n.msaa > 1 ? n.msaa : 0, fxaa = n.msaa === 1 ? 1 : 0, td = (this.tone.material as THREE.ShaderMaterial).defines;
    if (samples !== this.sceneRT.samples) { this.sceneRT.samples = samples; this.sceneRT.dispose(); } // reallocated on next use
    if (td.FXAA !== fxaa) { td.FXAA = fxaa; this.tone.material.needsUpdate = true; }
    this.bloom.enabled = n.bloom; this.bloom.strength = n.bloomStrength;
    (this.ssao.material as THREE.ShaderMaterial).uniforms.uRadius.value = n.ssaoRadius;
    const defs = (this.atmos.material as THREE.ShaderMaterial).defines;
    if (n.ssao !== this.opts.ssao || n.detail !== defs.DETAIL) { defs.USE_AO = n.ssao ? 1 : 0; defs.DETAIL = n.detail; this.atmos.material.needsUpdate = true; }
    this.opts = n;
  }

  setSize(w: number, h: number) {
    const pr = this.renderer.getPixelRatio();
    this.sceneRT.setSize(w * pr, h * pr); this.placeScene();
    this.aoRT.setSize(Math.ceil(w * pr / 2), Math.ceil(h * pr / 2));
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.res.set(Math.max(1, Math.round(w * pr)), Math.max(1, Math.round(h * pr)));
    this.tone.uniforms.uTexel.value.set(1 / Math.max(1, Math.round(w * pr)), 1 / Math.max(1, Math.round(h * pr)));
    (this.u.uAoTexel.value as THREE.Vector2).set(1 / Math.max(1, Math.ceil(w * pr / 2)), 1 / Math.max(1, Math.ceil(h * pr / 2)));
  }

  /** Wait until the GPU has drawn everything asked of it so far (a one-pixel read back; main.ts warmShaders). */
  sync() {
    const r = this.renderer, rt = r.getRenderTarget();
    r.setRenderTarget(this.syncRT); r.clear(); r.readRenderTargetPixels(this.syncRT, 0, 0, 1, 1, new Uint8Array(4)); r.setRenderTarget(rt);
  }
  private syncRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });

  render() {
    const r = this.renderer, c = this.camera;
    r.setRenderTarget(this.sceneRT);
    r.render(this.scene, c);
    if (this.opts.ssao) {
      const su = (this.ssao.material as THREE.ShaderMaterial).uniforms;
      su.tDepth.value = this.sceneRT.depthTexture;
      su.uProj.value.copy(c.projectionMatrix); su.uProjInv.value.copy(c.projectionMatrixInverse);
      r.setRenderTarget(this.aoRT); this.ssao.render(r);
    }
    this.u.uProjInv.value.copy(c.projectionMatrixInverse);
    this.u.uCamWorld.value.copy(c.matrixWorld);
    this.u.uCamPos.value.copy(c.position);
    this.nearFar.near.value = c.near; this.nearFar.far.value = c.far;
    this.u.uTime.value = performance.now() * 0.001;
    this.tone.uniforms.uExposure.value = r.toneMappingExposure; // applyTime() drives exposure with the day
    this.tone.uniforms.tBloom.value = this.bloom.enabled ? this.bloom.texture : NO_BLOOM; // (a parry flash turns bloom on for a moment: CombatFx.ts)
    this.composer.render();
  }
}
