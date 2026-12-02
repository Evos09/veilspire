import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { addRim } from '../render/Rim.ts';

// AI-generated assets (tools/generate_assets.py: Qwen-Image 2.1 -> TRELLIS.2) are listed in
// public/assets/manifest.json by category: mobs, weapons, buildings, flora (GLB models),
// icons, art, textures (images). Anything missing falls back to the procedural version.
// Every loader below is failure-safe: it resolves instead of rejecting (a failed manifest -> {}, a failed
// GLB -> null so callers keep their procedural version, a failed texture -> the placeholder or the caller's
// own fallback), logs the failure with console.error and records it in `assetFailures`.

// ---------------------------------------------------------------- failure log
/** @type {{ kind: string, path: string, error: string }[]} every asset that failed to load this session */
export const assetFailures = [];
const failListeners = new Set();
/**
 * Record a failed asset load: console.error with the asset kind, its path and what happens instead, then tell
 * the onAssetFailure() listeners (the loading screen shows a notice).
 * @param {string} kind what failed, e.g. 'flora model', 'texture', 'manifest'
 * @param {string} path the URL that failed
 * @param {unknown} err the error / event from the loader
 * @param {string} [instead] what the game does instead
 */
export function assetFailed(kind, path, err, instead = 'using the fallback') {
  console.error(`Asset failed to load: ${kind} "${path}" (${instead})`, err);
  const f = { kind, path, error: String(err?.message ?? err?.type ?? err) };
  assetFailures.push(f);
  for (const fn of failListeners) { try { fn(f, assetFailures); } catch (e) { console.error('asset failure listener threw', e); } }
}
/**
 * Call `fn(failure, allFailures)` for every asset failure from now on (failures so far are in `assetFailures`).
 * @param {(f: { kind: string, path: string, error: string }, all: { kind: string, path: string, error: string }[]) => void} fn
 * @returns {() => void} unsubscribe
 */
export function onAssetFailure(fn) { failListeners.add(fn); return () => failListeners.delete(fn); }

// dev builds only: ?failAssets=<regex> makes every asset whose path matches fail, to test the fallbacks
// (e.g. ?failAssets=characters|flora/ or ?failAssets=. for everything, the manifest included)
const FAIL_RE = (() => { try { const q = import.meta.env.DEV && new URLSearchParams(location.search).get('failAssets'); return q ? new RegExp(q) : null; } catch { return null; } })();
/**
 * The simulated error for `path` when it matches ?failAssets (dev builds), else null.
 * @param {string} path
 * @returns {Error | null}
 */
export const simulatedFailure = path => (FAIL_RE?.test(path) ? new Error(`simulated failure (?failAssets=${FAIL_RE.source})`) : null);

// ---------------------------------------------------------------- manifest
const MANIFEST = 'assets/manifest.json';
export let manifest = {};
export async function loadManifest() {
  try {
    const sim = simulatedFailure(MANIFEST); if (sim) throw sim;
    const res = await fetch(MANIFEST, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const m = await res.json(); // a missing file on the Vite dev server comes back as index.html -> JSON error
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('manifest is not a JSON object');
    manifest = m;
  } catch (e) { assetFailed('manifest', MANIFEST, e, 'continuing with an empty manifest: every asset uses its procedural version'); manifest = {}; }
  return manifest;
}
export const asset = (cat, id) => manifest[cat]?.[id] || null;

// ---------------------------------------------------------------- models
const gltfCache = new Map(), loader = new GLTFLoader();
/**
 * Load a glTF / GLB file without ever rejecting: the parsed glTF (scene, animations, ...) or null if it failed
 * (logged via assetFailed). Not cached; loadGLB() is the cached, scene-only variant.
 * @param {string} path URL relative to the page, e.g. 'assets/characters/ronin.glb'
 * @param {string} [kind] what it is, for the error message
 * @param {string} [instead] what the caller does if it fails, for the error message
 * @returns {Promise<import('three/addons/loaders/GLTFLoader.js').GLTF | null>}
 */
export async function loadGLTF(path, kind = 'model', instead = 'using the procedural version') {
  try {
    const sim = simulatedFailure(path); if (sim) throw sim;
    return await loader.loadAsync(path);
  } catch (e) { assetFailed(kind, path, e, instead); return null; }
}
export function loadGLB(path, kind = 'model') {
  if (!gltfCache.has(path)) gltfCache.set(path, loadGLTF(path, kind).then(g => {
    if (!g) return null; // failed: the caller keeps its procedural version
    g.scene.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
    g.scene.userData.clips = g.animations; // rigged models (Blender) carry their animation clips
    return g.scene;
  }).catch(e => { assetFailed(kind, path, e); return null; }));
  return gltfCache.get(path);
}
// load every GLB in a manifest category up front (used for instanced buildings / flora)
export async function preload(cat) {
  const out = {}, entries = Object.entries(manifest[cat] || {});
  const res = await Promise.allSettled(entries.map(([id, p]) => loadGLB(p, `${cat} model "${id}"`))); // one failure never blocks the rest
  res.forEach((r, i) => {
    if (r.status === 'fulfilled') { if (r.value) out[entries[i][0]] = r.value; } // null = failed (already logged)
    else assetFailed(`${cat} model "${entries[i][0]}"`, String(entries[i][1]), r.reason);
  });
  return out;
}

// ---------------------------------------------------------------- textures
export const PLACEHOLDER = 'assets/placeholder.png'; // tools/make_textures.py
let placeholderImg = null;
/**
 * The 'missing texture' image, loaded on first use only (so nothing extra is fetched while every asset loads):
 * public/assets/placeholder.png, or the same kind of grey checker drawn on a canvas if even that fails.
 * @returns {Promise<HTMLImageElement | HTMLCanvasElement>}
 */
export function placeholderImage() {
  return (placeholderImg ??= (async () => {
    try {
      const sim = simulatedFailure(PLACEHOLDER); if (sim) throw sim;
      return await new THREE.ImageLoader().loadAsync(PLACEHOLDER);
    } catch (e) {
      console.error(`Asset failed to load: placeholder texture "${PLACEHOLDER}" (drawing a checker instead)`, e);
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d');
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = (x + y) % 2 ? '#84807a' : '#96928c'; g.fillRect(x * 32, y * 32, 32, 32); }
      return c;
    }
  })());
}
const texLoader = new THREE.TextureLoader();
/**
 * Shared body of loadTexture() / loadTextureAsync(): starts the load and calls `done(texture)` once the real
 * image or its stand-in (the `fallback` texture's image, else the placeholder) is in place.
 * @param {string} path
 * @param {{ srgb?: boolean, repeat?: boolean, fallback?: THREE.Texture | null }} opts
 * @param {(t: THREE.Texture) => void} [done]
 * @returns {THREE.Texture}
 */
function textureWithFallback(path, { srgb = true, repeat = true, fallback = null }, done) {
  const fail = (t, e) => {
    assetFailed('texture', path, e, fallback ? 'using its procedural version' : `using ${PLACEHOLDER}`);
    t.userData.placeholder = true; t.userData.failed = path;
    const use = img => { t.image = img; t.needsUpdate = true; done?.(t); };
    if (fallback?.image) use(fallback.image); else placeholderImage().then(use);
  };
  const sim = simulatedFailure(path);
  const t = sim ? new THREE.Texture() : texLoader.load(path, tt => done?.(tt), undefined, e => fail(t, e));
  if (sim) queueMicrotask(() => fail(t, sim));
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
// returned at once and filled in when loaded; if the file fails, the texture shows `fallback`'s image
// (a procedural version the caller already has) or else the placeholder, and has userData.placeholder = true
/**
 * @param {string} path
 * @param {{ srgb?: boolean, repeat?: boolean, fallback?: THREE.Texture | null }} [opts]
 * @returns {THREE.Texture}
 */
export function loadTexture(path, { srgb = true, repeat = true, fallback = null } = {}) {
  return textureWithFallback(path, { srgb, repeat, fallback });
}
/**
 * Promise version of loadTexture(): resolves (never rejects) once the texture - or its fallback / the
 * placeholder, if the file failed - is ready to use.
 * @param {string} path
 * @param {{ srgb?: boolean, repeat?: boolean, fallback?: THREE.Texture | null }} [opts]
 * @returns {Promise<THREE.Texture>}
 */
export function loadTextureAsync(path, opts = {}) {
  return new Promise(res => { textureWithFallback(path, opts, res); });
}
// All meshes of a GLB scene (one per material) as geometries baked into a shared frame: scaled so the
// whole model is `height` tall, base at y=0, centred on x/z. Used for instanced buildings and flora.
// `markers` holds the same-frame position of every named non-mesh node (e.g. the "Door" entrance marker that
// tools/generate_buildings.py adds, roadmap step 7), and `frame` the normalisation applied (translate by -centre /
// -base, then scale by k), so other models authored in the same space (interiors, step 8) can be fitted the same way.
export function prefabParts(scene, height) {
  const meshes = [], nodes = []; scene.updateMatrixWorld(true);
  scene.traverse(o => { if (o.isMesh) meshes.push(o); else if (o.name && !o.children.length && o !== scene) nodes.push(o); });
  if (!meshes.length) return null;
  const geos = meshes.map(m => m.geometry.clone().applyMatrix4(m.matrixWorld));
  const box = new THREE.Box3(); geos.forEach(g => { g.computeBoundingBox(); box.union(g.boundingBox); });
  const k = height / Math.max(1e-3, box.max.y - box.min.y), cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
  const parts = geos.map((g, i) => { g.translate(-cx, -box.min.y, -cz).scale(k, k, k); g.computeBoundingSphere(); return { geometry: g, material: meshes[i].material }; });
  const markers = Object.fromEntries(nodes.map(o => [o.name, new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).sub(new THREE.Vector3(cx, box.min.y, cz)).multiplyScalar(k)]));
  const frame = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-cx, -box.min.y, -cz));
  return { parts, width: Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * k, height, markers, frame };
}
// Collapse a GLB scene into one geometry + material (TRELLIS outputs one textured mesh), scaled so
// its bounding box has the given height, base at y=0, centred on x/z.
export function prefabMesh(scene, height) {
  const meshes = []; scene.updateMatrixWorld(true);
  scene.traverse(o => { if (o.isMesh) meshes.push(o); });
  if (!meshes.length) return null;
  const geo = meshes[0].geometry.clone().applyMatrix4(meshes[0].matrixWorld);
  geo.computeBoundingBox();
  const b = geo.boundingBox, k = height / Math.max(1e-3, b.max.y - b.min.y);
  geo.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2).scale(k, k, k);
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  return { geometry: geo, material: meshes[0].material };
}

// ---------------------------------------------------------------- cel shading (Breath-of-the-Wild-style look)
// 4-step light ramp shared by every toon material: shadow, mid, lit, highlight.
let _grad = null;
export function toonGradient() {
  if (_grad) return _grad;
  _grad = new THREE.DataTexture(new Uint8Array([70, 70, 70, 255, 150, 150, 150, 255, 215, 215, 215, 255, 255, 255, 255, 255]), 4, 1, THREE.RGBAFormat);
  _grad.minFilter = _grad.magFilter = THREE.NearestFilter; _grad.needsUpdate = true;
  return _grad;
}
export function toon(opts = {}) {
  const mat = new THREE.MeshToonMaterial({ gradientMap: toonGradient(), ...opts });
  addRim(mat);
  return mat;
}
// convert a glTF / standard material to toon, keeping colour, texture, emissive and transparency
export function toToon(m) {
  if (!m || m.isMeshBasicMaterial || m.isShaderMaterial) return m;
  if (m.isMeshToonMaterial) { addRim(m); return m; }
  if (m.metalness > 0.6) { addRim(m); return m; } // polished metal keeps its reflections + stylized cel sheen
  const t = toon({ color: m.color?.clone(), map: m.map || null, emissive: m.emissive?.clone(), emissiveIntensity: m.emissiveIntensity ?? 1, emissiveMap: m.emissiveMap || null,
    transparent: m.transparent, opacity: m.opacity, side: m.side, vertexColors: m.vertexColors });
  t.name = m.name;
  return t;
}

const _invertedGeoCache = new WeakMap();
/**
 * Duplicate geometry with inverted triangle winding so FrontSide culling renders the inverted hull.
 * Shares vertex attributes with the source geometry to avoid duplicating vertex memory.
 * @param {THREE.BufferGeometry} geo
 * @returns {THREE.BufferGeometry}
 */
export function invertWindingGeometry(geo) {
  if (!geo || !geo.attributes?.position) return geo;
  let inv = _invertedGeoCache.get(geo);
  if (inv) return inv;
  inv = new THREE.BufferGeometry();
  for (const [k, attr] of Object.entries(geo.attributes)) inv.setAttribute(k, attr);
  if (geo.morphAttributes) {
    for (const [k, attrs] of Object.entries(geo.morphAttributes)) inv.morphAttributes[k] = attrs;
  }
  const srcIdx = geo.index;
  if (srcIdx) {
    const arr = srcIdx.array.slice();
    for (let i = 0; i + 2 < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    inv.setIndex(new THREE.BufferAttribute(arr, 1));
  } else {
    const count = geo.attributes.position.count;
    const ArrType = count > 65535 ? Uint32Array : Uint16Array;
    const arr = new ArrType(count);
    for (let i = 0; i + 2 < count; i += 3) {
      arr[i] = i;
      arr[i + 1] = i + 2;
      arr[i + 2] = i + 1;
    }
    inv.setIndex(new THREE.BufferAttribute(arr, 1));
  }
  if (geo.boundingSphere) inv.boundingSphere = geo.boundingSphere.clone();
  if (geo.boundingBox) inv.boundingBox = geo.boundingBox.clone();
  _invertedGeoCache.set(geo, inv);
  return inv;
}

// Inverted-Hull Silhouette Outline Material:
// P_out = P + N * k_width * min(dist(camera, P) * 0.0015, 0.035)
// Deep ink indigo #141226 default or dynamic material shadow color.
const _outlineMatCache = new Map();
export function outlineMaterial(color = '#141226', kWidth = 1.0, useFrontSide = false) {
  const key = `${color}:${kWidth}:${useFrontSide ? 'F' : 'B'}`;
  if (_outlineMatCache.has(key)) return _outlineMatCache.get(key);
  const mat = new THREE.MeshBasicMaterial({
    color,
    side: useFrontSide ? THREE.FrontSide : THREE.BackSide,
    depthWrite: true,
  });
  mat.userData.outlineUniforms = {
    uOutlineWidth: { value: kWidth },
  };
  mat.customProgramCacheKey = () => `veil_outline_v2_${useFrontSide ? 'F' : 'B'}`;
  mat.onBeforeCompile = sh => {
    sh.uniforms.uOutlineWidth = mat.userData.outlineUniforms.uOutlineWidth;
    sh.vertexShader = `uniform float uOutlineWidth;\n` + sh.vertexShader
      .replace(
        '#include <begin_vertex>',
        `#if !defined( USE_ENVMAP ) && !defined( USE_SKINNING ) // (three's basic shader has these already then: skinned outlines failed to compile)
#include <beginnormal_vertex>
#include <defaultnormal_vertex>
#endif
#include <begin_vertex>`
      )
      .replace(
        '#include <project_vertex>',
        `vec4 veilWorldPos = modelMatrix * vec4(transformed, 1.0);
float veilCamDist = distance(cameraPosition, veilWorldPos.xyz);
float veilOutlineShift = uOutlineWidth * min(veilCamDist * 0.0015, 0.035);
transformed += normalize(objectNormal) * veilOutlineShift;
#include <project_vertex>`
      );
  };
  _outlineMatCache.set(key, mat);
  return mat;
}

/**
 * Create an inverted-hull outline mesh for a Mesh or SkinnedMesh using inverted winding + FrontSide culling.
 * @param {THREE.Mesh} mesh
 * @param {{ color?: string, kWidth?: number }} [opts]
 * @returns {THREE.Mesh}
 */
export function createInvertedHullOutline(mesh, opts = {}) {
  const baseColor = mesh.material?.color;
  let shadeHex = opts.color || '#141226';
  if (!opts.color && baseColor && baseColor.isColor) {
    const shaded = baseColor.clone().multiplyScalar(0.28).lerp(new THREE.Color('#141226'), 0.65);
    shadeHex = '#' + shaded.getHexString();
  }
  const invGeo = invertWindingGeometry(mesh.geometry);
  const mat = outlineMaterial(shadeHex, opts.kWidth ?? 1.0, true);
  let ol;
  if (mesh.isSkinnedMesh) {
    ol = new THREE.SkinnedMesh(invGeo, mat);
    ol.bind(mesh.skeleton, mesh.bindMatrix);
  } else {
    ol = new THREE.Mesh(invGeo, mat);
  }
  ol.name = `${mesh.name || 'mesh'}_outline`;
  ol.frustumCulled = false;
  ol.castShadow = false;
  ol.receiveShadow = false;
  ol.userData.isOutline = true;
  return ol;
}
