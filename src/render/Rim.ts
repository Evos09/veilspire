/**
 * Multi-Band Stylized Cel-Shading (NPR) & Rim Lighting Engine (BotW Aesthetics).
 *
 * Implements:
 * 1. Half-Lambert diffuse: D = (dot(N, L) + 1.0) / 2.0
 * 2. 3-tier smoothstep cel banding with t1 = 0.38, t2 = 0.65, epsilon = 0.015:
 *    B(D) = mix(mix(c_shadow, c_mid, smoothstep(t1 - eps, t1 + eps, D)),
 *               c_light, smoothstep(t2 - eps, t2 + eps, D))
 * 3. Stylized Specular (Sheen):
 *    S = step(1.0 - roughness * 0.25, dot(N, H)) * c_specular
 * 4. Backlit silhouette rim glow (nonPerturbedNormal so normal-mapped cloth folds don't false-rim).
 */
import * as THREE from 'three';

const U = {
  uRimCol: { value: new THREE.Color(0.35, 0.38, 0.48) },
  uRimDir: { value: new THREE.Vector3(0, 1, 0) },
  uCelShadowTint: { value: new THREE.Color(0.42, 0.40, 0.52) }, // cool indigo-tinted shadow band
  uCelMidTint: { value: new THREE.Color(0.78, 0.77, 0.82) },    // balanced midtone band
  uCelLightTint: { value: new THREE.Color(1.08, 1.05, 1.00) },  // sunlit warm highlight band
  uCelSpecCol: { value: new THREE.Color(0.32, 0.31, 0.28) },    // stylized specular sheen
  uFill: { value: new THREE.Color(0, 0, 0) },                   // by night: soft moonlight on the side facing the camera (updateRim)
};

const mats = new Set<THREE.Material>();
let on = 1;

const GLSL = /* glsl */`
  #if RIM_LIGHT > 0
  {
    vec3 v = normalize(vViewPosition);
    vec3 n = normalize(normal);
    vec3 nGeom = normalize(nonPerturbedNormal);
    vec3 L = normalize(uRimDir);

    // 1. Half-Lambert Diffuse Banding: D = (N . L + 1.0) / 2.0
    #ifdef USE_NORMALMAP_TANGENTSPACE
    // A scanned figure's folds are in its normal map. Hard bands and a hard sheen on those turned a cloak into black and white
    // zebra stripes of vinyl, and into a black shape from the shaded side: it gets the broad light only, softly, from the true surface.
    float D = (dot(nGeom, L) + 1.0) * 0.5;
    float w1 = smoothstep(0.2, 0.55, D);
    float w2 = smoothstep(0.5, 0.9, D);
    #else
    float D = (dot(n, L) + 1.0) * 0.5;
    const float t1 = 0.38;
    const float t2 = 0.65;
    const float eps = 0.015;
    float w1 = smoothstep(t1 - eps, t1 + eps, D);
    float w2 = smoothstep(t2 - eps, t2 + eps, D);
    #endif

    vec3 cShadow = diffuseColor.rgb * uCelShadowTint;
    vec3 cMid    = diffuseColor.rgb * uCelMidTint;
    vec3 cLight  = diffuseColor.rgb * uCelLightTint;

    vec3 celBand = mix(mix(cShadow, cMid, w1), cLight, w2);

    // Blend stylized multi-band cel shading with scene light energy so shadows/indoors still dim naturally
    float lightEnergy = clamp(length(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) / max(length(diffuseColor.rgb), 0.05), 0.18, 1.6);
    vec3 stylizedDiffuse = celBand * lightEnergy;
    reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, stylizedDiffuse * 0.65, 0.72);
    reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, stylizedDiffuse * 0.35, 0.55);
    #ifdef USE_NORMALMAP_TANGENTSPACE
    // (dark cloth out of the sun, indoors or with his back to it, was one black shape: its folds and the sash stay readable)
    reflectedLight.indirectDiffuse += diffuseColor.rgb * 0.3 * min(lightEnergy, 1.0);
    #endif

    // 2. Stylized Specular (Sheen): S = step(1.0 - roughness * 0.25, (N . H)) * c_specular
    #ifndef USE_NORMALMAP_TANGENTSPACE
    vec3 H = normalize(L + v);
    #ifdef TOON
    float rFactor = 0.8; // (the toon shader has no roughness: all of the people and monsters failed to compile without this and were not drawn)
    #else
    float rFactor = clamp(roughnessFactor, 0.05, 1.0);
    #endif
    float specStep = step(1.0 - rFactor * 0.25, max(dot(n, H), 0.0));
    vec3 S = specStep * uCelSpecCol * (1.0 - rFactor * 0.65) * lightEnergy;
    reflectedLight.directSpecular += S;
    #endif

    // 3. Silhouette Rim Light (using geometry normal so cloth folds stay matte inside the silhouette)
    float f = 1.0 - clamp(dot(nGeom, v), 0.0, 1.0);
    float side = 0.5 + 0.5 * dot(nGeom, L);
    float back = clamp(-dot(v, L), 0.0, 1.0);
    #ifdef USE_NORMALMAP_TANGENTSPACE
    f *= 0.6; // (woven cloth: a full rim round the hood made it look like wet vinyl)
    #endif
    totalEmissiveRadiance += uRimCol * (f * f * f) * (0.25 + 0.75 * side * side) * (1.0 + 2.0 * back);
    // 4. By night, a soft fill from the camera's side in the surface's own colour: a dark-clad figure on a dark land kept
    // its folds, cloth and skin instead of going to one black shape (nothing by day: uFill is black then)
    totalEmissiveRadiance += diffuseColor.rgb * uFill * (0.35 + 0.65 * max(dot(nGeom, v), 0.0));
  }
  #endif`;

/**
 * Give a lit material (standard, physical or toon) the BotW multi-band cel shading and rim light;
 * its own onBeforeCompile still runs first.
 * @param mat a character or weapon material (each one only once: it is kept for {@link setRimDetail})
 */
export function addRim(mat: THREE.Material) {
  if (mats.has(mat)) return;
  mats.add(mat);
  const own = mat.onBeforeCompile, key = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    own.call(mat, sh, r);
    Object.assign(sh.uniforms, U);
    sh.defines = { ...sh.defines, RIM_LIGHT: on };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimCol, uRimDir, uCelShadowTint, uCelMidTint, uCelLightTint, uCelSpecCol, uFill;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${GLSL}`);
  };
  mat.customProgramCacheKey = () => `rim-cel${on}|${key.call(mat)}`;
  mat.needsUpdate = true;
}

/** Forget a material that is being thrown away (render/Cloth.ts: a departed player's copy of its body material). */
export function dropRim(mat: THREE.Material) { mats.delete(mat); }

/** Whether a material has the rim/cel shader. */
export const hasRim = (mat: THREE.Material) => mats.has(mat);

/** Graphics detail (GraphicsOptions.detail): 0 no rim/cel light (Low), 1 and up enabled. */
export function setRimDetail(d: number) {
  const v = d > 0 ? 1 : 0; if (v === on) return;
  on = v; for (const m of mats) m.needsUpdate = true;
}

/**
 * Per frame: the light direction and colour for cel-banding and silhouette rim.
 * @param dir the key light's direction (toward the sun or moon), world space
 * @param col the rim's colour and strength (linear)
 * @param view the camera's view matrix (matrixWorldInverse)
 * @param fill the night's fill light on the side facing the camera (linear; black by day), left as it is if not given
 */
export function updateRim(dir: THREE.Vector3, col: THREE.Color, view: THREE.Matrix4, fill?: THREE.Color) {
  U.uRimDir.value.copy(dir).transformDirection(view).normalize();
  U.uRimCol.value.copy(col);
  if (fill) U.uFill.value.copy(fill);
}

const _keepDir = new THREE.Vector3(), _keepCol = new THREE.Color(), _keepFill = new THREE.Color(), BLACK = new THREE.Color(0, 0, 0);
/**
 * Draw something under a light of its own (the bag's figure and icons, ui/InventoryUI.js), then give the world's back: the
 * uniforms are shared, and an icon drawn in the middle of a game frame would light every person in it from the bag.
 * @param dir the key light's direction, world space
 * @param col the rim's colour
 * @param view the drawing camera's view matrix
 * @param draw draws with that light
 */
export function withRim(dir: THREE.Vector3, col: THREE.Color, view: THREE.Matrix4, draw: () => void) {
  _keepDir.copy(U.uRimDir.value); _keepCol.copy(U.uRimCol.value); _keepFill.copy(U.uFill.value);
  updateRim(dir, col, view, BLACK); // (no night fill in the bag's daylight)
  try { draw(); } finally { U.uRimDir.value.copy(_keepDir); U.uRimCol.value.copy(_keepCol); U.uFill.value.copy(_keepFill); }
}
