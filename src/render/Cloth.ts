/**
 * Clothes in the wind: the player's poncho, sleeves, scarf ends, rope tails, hakama hem and the kasa's tassel sway with
 * the game's wind (the trees' and the grass's: one direction, gusts that roll across the land as in world/Flora.js) and
 * trail behind the body when it walks, runs, rides, dodges, jumps and turns, with a little spring and lag.
 *
 * Done in the vertex shader after skinning (onBeforeCompile), so it costs no CPU per vertex and the shadow moves with
 * the cloth. Each vertex carries a cloth weight baked in Blender (tools/blender/build_wayfarer.py: 0 where cloth lies on
 * the body or is stiff, rising to 1 at the free, ragged edges) and the way out from the body there. Per character a
 * handful of uniforms are set each frame (updateCloth): the drag on the cloth in the body mesh's own frame (the relative
 * wind through a damped spring), world up in that frame, the flutter's phase and size, and how fast the body turns.
 * Cloth lying against the body is never pushed into it, only along it and off it.
 *
 * Every character wearing such a model gets its own copy of the body material (and of its shadow-pass depth material)
 * so its uniforms are its own; the shader program is shared. The copy reflects less of the sky than a standard material
 * (SHEEN: matte cloth, at every graphics detail), the rim light (render/Rim.ts) is added to it, and the
 * far / shadow body (render/CharacterLOD.ts) carries the same weights. Graphics detail 0 (the Low preset) compiles it
 * out; 2 adds a finer second ripple. No allocation per frame. The meshes that share the body's material (the wayfarer's
 * kasa and mask) share the copy, so the kasa's tassel swings with the rest.
 *
 * The same material shuts his eyes: the face's vertices carry their offset to the closed lid (aFace, baked by
 * build_wayfarer.py) and one number per character (uFace: 0 open, 1 shut) blends it in before the skinning, like a
 * morph target without the morph texture: a blink every few seconds, a squint in a swing, a wince when he is hit, shut
 * in death (setFace, from Player.js). At every graphics detail.
 * Author: Claude.
 */
import * as THREE from 'three';
import { addRim, dropRim } from './Rim.js';

/** The wind the cloth feels: its direction on the ground (x, z: the grass's and the trees') and speed in m/s (main.ts
 *  sets it from the weather). */
export const WIND = { x: 0.87, z: 0.49, speed: 3 };

const DRAG = 0.03;    // m the free edge is pushed per m/s of wind across it...
const MAX = 0.36;     // ...at most
const K = 60, DAMP = 5.5; // the spring the drag follows: ~1.2 swings a second, a little overshoot on a stop or a turn

interface ClothUniforms { uClothDrag: { value: THREE.Vector3 }; uClothUp: { value: THREE.Vector3 }; uClothWave: { value: THREE.Vector4 }; uFace: { value: number } }
/** One character's cloth: its materials' uniforms and the spring's state. */
export interface Cloth {
  body: THREE.SkinnedMesh; material: THREE.Material; depth: THREE.MeshDepthMaterial; u: ClothUniforms;
  prev: THREE.Vector3; vel: THREE.Vector3; off: THREE.Vector3; offV: THREE.Vector3; yaw: number; spin: number; phase: number; init: boolean;
  /** the copies made for the clothes it changes into (clothMaterial) */
  extra?: THREE.Material[];
}

let on = 0;
const mats = new Set<THREE.Material>();

const HEAD = `
#if CLOTH > 0 && defined(USE_SKINNING)
attribute float aCloth; attribute vec3 aClothDir;
uniform vec3 uClothDrag, uClothUp; uniform vec4 uClothWave;
#endif
#ifdef CLOTH_FACE
attribute vec3 aFace; uniform float uFace;
#endif`;
// (in the bind pose, before skinning: the lids close as the head is turned)
const FACE = `
#ifdef CLOTH_FACE
transformed += aFace * uFace;
#endif`;
// (after skinning_vertex: `transformed` is the skinned position in the body mesh's frame; boneMat* from skinbase_vertex;
// the lit material's skinMatrix from skinnormal_vertex: the depth material has none and blends its own)
const BODY = `
#if CLOTH > 0 && defined(USE_SKINNING)
if (aCloth > 0.002) {
  #ifdef CLOTH_SKIN
  mat3 cS = mat3(skinMatrix);                                             // (the lit pass has it from skinnormal_vertex)
  #else
  mat3 cS = mat3(bindMatrixInverse * (boneMatX * skinWeight.x + boneMatY * skinWeight.y + boneMatZ * skinWeight.z + boneMatW * skinWeight.w) * bindMatrix);
  #endif
  vec3 cO = normalize(cS * aClothDir + 1e-5);                             // off the body, as it is posed now
  vec3 cD = uClothDrag - cO * min(dot(uClothDrag, cO), 0.0) * 0.85;      // pressed against the body: no further in
  float cH = length(cD - uClothUp * dot(cD, uClothUp));
  float cP = uClothWave.x - dot(position, vec3(9.0, 5.0, 7.0));           // a ripple running over the cloth
  float cF = sin(cP) * uClothWave.y;
  #if CLOTH > 1
  cF += sin(cP * 2.3 + 1.7) * uClothWave.y * 0.45;
  #endif
  vec3 cT = cross(uClothUp, transformed) * (-uClothWave.w * 0.06) + cO * (uClothWave.w * uClothWave.w * 0.0025); // a turn: trail it, flare out
  transformed += (cD + cT) * aCloth + (cO + normalize(cD + 1e-4) * 0.5) * (cF * aCloth * aCloth) + uClothUp * (cH * cH * 1.6 * aCloth); // (blown out, the hem rises)
}
#endif`;

// Woven cloth gives back little of the sky as a reflection: a standard material does (F0 0.04 rising at grazing angles,
// even at roughness 0.9), and on the wayfarer's dark charcoal that sky was most of what showed by day, a blue-grey vinyl
// sheen over the poncho where the reference is matte charcoal (at noon on the plains 123 -> 92 of 255 on the lit folds).
const SHEEN = 0.4;

function addCloth(mat: THREE.Material, u: ClothUniforms, lit: boolean, face = false) {
  mats.add(mat);
  const own = mat.onBeforeCompile, key = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    own.call(mat, sh, r);
    Object.assign(sh.uniforms, u);
    sh.defines = { ...sh.defines, CLOTH: on, ...(lit ? { CLOTH_SKIN: 1 } : {}), ...(face ? { CLOTH_FACE: 1 } : {}) };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>${HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>${FACE}`).replace('#include <skinning_vertex>', `#include <skinning_vertex>${BODY}`);
    if (lit) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\nreflectedLight.indirectSpecular *= ${SHEEN.toFixed(2)};`);
  };
  mat.customProgramCacheKey = () => `cloth${on}${face ? 'f' : ''}|${key.call(mat)}`;
  mat.needsUpdate = true;
}

/**
 * The model's cloth attributes under the names the shader reads (the GLB's _CLOTH / _CLOTHDIR / _FACE load as _cloth /
 * _clothdir / _face). Once per loaded model and per LOD file, before they are copied.
 * @param scene a loaded GLTF scene
 */
export function clothAttributes(scene: THREE.Object3D) {
  scene.traverse(o => {
    const g = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).geometry : null; if (!g) return;
    for (const [from, to] of [['_cloth', 'aCloth'], ['_clothdir', 'aClothDir'], ['_face', 'aFace']]) {
      const a = g.getAttribute(from); if (a) { g.setAttribute(to, a); g.deleteAttribute(from); }
    }
  });
}

/**
 * Give one character (a fresh clone of a model whose body has cloth weights) its cloth: its own copy of the body
 * material with the wind and the rim light, and a depth material for its shadow. Call before render/CharacterLOD.ts
 * attachLOD (the far body takes the body's material), then {@link clothShadow}.
 * @param inner the character's model (its skinned body somewhere under it)
 * @returns the cloth, or null for a model without cloth weights
 */
export function makeCloth(inner: THREE.Object3D): Cloth | null {
  let body: THREE.SkinnedMesh | null = null;
  const clothed = (o: THREE.Object3D) => (o as THREE.SkinnedMesh).isSkinnedMesh && !!(o as THREE.Mesh).geometry.getAttribute('aCloth');
  inner.traverse(o => { if (clothed(o) && (!body || (o.name === 'Body' && body.name !== 'Body'))) body = o as THREE.SkinnedMesh; }); // (the body, not its kasa)
  if (!body) return null;
  const b = body as THREE.SkinnedMesh, own = b.material as THREE.Material;
  const u: ClothUniforms = { uClothDrag: { value: new THREE.Vector3() }, uClothUp: { value: new THREE.Vector3(0, 1, 0) }, uClothWave: { value: new THREE.Vector4() }, uFace: { value: 0 } };
  const material = own.clone(); addCloth(material, u, true, !!b.geometry.getAttribute('aFace')); addRim(material);
  const depth = new THREE.MeshDepthMaterial(); addCloth(depth, u, false);
  inner.traverse(o => { if (clothed(o) && (o as THREE.Mesh).material === own) { (o as THREE.Mesh).material = material; o.customDepthMaterial = depth; } });
  return { body: b, material, depth, u, prev: new THREE.Vector3(), vel: new THREE.Vector3(), off: new THREE.Vector3(), offV: new THREE.Vector3(), yaw: 0, spin: 0, phase: 0, init: false };
}

/**
 * How far the character's eyes are shut this frame (0 open, 1 shut): a model without a face to close ignores it.
 * @param C its cloth (makeCloth)
 * @param shut 0..1
 */
export function setFace(C: Cloth, shut: number) { C.u.uFace.value = shut; }

/**
 * A piece of clothing's material for one character (player/Outfits.ts): a copy of the piece's own (its colour and normal
 * maps, roughness) given that character's wind and the rim light as its body's is. Made with the same features as the
 * body's material (a colour map, a normal map, the face's attribute), it is drawn by the same shader program: nothing
 * compiles when he changes clothes.
 * @param C the character's cloth (makeCloth)
 * @param src the piece's material as loaded
 */
export function clothMaterial(C: Cloth, src: THREE.Material): THREE.Material {
  const m = src.clone(); addCloth(m, C.u, true, true); addRim(m);
  (C.extra ??= []).push(m);
  return m;
}

/** The shadow-casting far body (render/CharacterLOD.ts) moves with the cloth too. @param root the character root */
export function clothShadow(root: THREE.Object3D, cloth: Cloth) {
  const lod = root.userData.charLOD?.lod as THREE.SkinnedMesh | undefined;
  if (lod?.geometry.getAttribute('aCloth')) lod.customDepthMaterial = cloth.depth;
}

/** A character leaving for good (net/Net.js drop): its material copies go. */
export function releaseCloth(cloth: Cloth | null | undefined) {
  if (!cloth) return;
  for (const m of [cloth.material, cloth.depth, ...(cloth.extra ?? [])]) { mats.delete(m); dropRim(m); m.dispose(); }
}

const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _f = new THREE.Vector3(), _q = new THREE.Quaternion();
/**
 * Per frame, per character near the camera: how the wind and the body's own motion pull at its cloth.
 * @param C its cloth (makeCloth)
 * @param dt s since its last frame
 * @param t s, the clock
 */
export function updateCloth(C: Cloth, dt: number, t: number) {
  if (!on || dt <= 0) return;
  C.body.matrixWorld.decompose(_p, _q, _s); // (last frame's: the renderer updates it)
  // (one bad number in the body's matrix must not get into the spring: it stays NaN for good, every cloth vertex with it, and the poncho and legs are gone)
  if (!Number.isFinite(_p.x + _p.y + _p.z + _q.w)) return;
  if (!Number.isFinite(C.off.x + C.off.y + C.off.z + C.offV.x + C.offV.y + C.offV.z + C.vel.x + C.vel.y + C.vel.z + C.spin + C.phase)) { C.off.set(0, 0, 0); C.offV.set(0, 0, 0); C.vel.set(0, 0, 0); C.spin = C.phase = 0; C.init = false; }
  const yaw = Math.atan2(_f.set(0, 0, 1).applyQuaternion(_q).x, _f.z);
  if (!C.init || dt > 0.25) { C.prev.copy(_p); C.yaw = yaw; C.init = true; return; }
  _v.subVectors(_p, C.prev).divideScalar(dt); C.prev.copy(_p);
  if (_v.lengthSq() > 1600) _v.set(0, 0, 0); // a teleport (fast travel, a respawn) is not a gale
  C.vel.lerp(_v, Math.min(1, dt * 10));
  // the wind as the cloth feels it: the world's, in the trees' slow gusts (world/Flora.js: the same wave over the land,
  // though never down to a tenth as on a tree: cloth stirs in the lulls), less the body's own motion (falling, the air
  // comes from below)
  const ws = WIND.speed * (0.7 + 0.3 * Math.sin(t * 0.31 + _p.x * 0.009 + _p.z * 0.006)) * (0.8 + 0.2 * Math.sin(t * 1.3 + _p.x * 0.05 + _p.z * 0.03));
  _w.set(WIND.x * ws - C.vel.x, -C.vel.y * 0.6, WIND.z * ws - C.vel.z);
  const rel = _w.length();
  _w.multiplyScalar(DRAG); if (_w.lengthSq() > MAX * MAX) _w.setLength(MAX);
  // the cloth follows on a spring: it lags a start, swings past on a stop, trails a turn
  C.offV.addScaledVector(_v.subVectors(_w, C.off), K * dt).addScaledVector(C.offV, -Math.min(1, DAMP * dt));
  C.off.addScaledVector(C.offV, dt);
  let dy = yaw - C.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); C.yaw = yaw;
  C.spin += (THREE.MathUtils.clamp(dy / dt, -8, 8) - C.spin) * Math.min(1, dt * 7);
  C.phase = (C.phase + dt * (5 + Math.min(rel, 14) * 0.9)) % (Math.PI * 200);
  // into the body mesh's own frame, where the shader works
  _q.invert(); const k = 1 / (_s.x || 1);
  C.u.uClothDrag.value.copy(C.off).applyQuaternion(_q).multiplyScalar(k);
  C.u.uClothUp.value.set(0, 1, 0).applyQuaternion(_q);
  C.u.uClothWave.value.set(C.phase, Math.min(0.025, 0.003 + rel * 0.0022) * k, 0, C.spin);
}

/** Graphics detail (GraphicsOptions.detail): 0 still cloth (Low), 1 the wind, 2 with a finer ripple. */
export function setClothDetail(d: number) {
  const v = Math.max(0, Math.min(2, d | 0)); if (v === on) return;
  on = v; for (const m of mats) m.needsUpdate = true;
}
