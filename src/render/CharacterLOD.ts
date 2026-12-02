/**
 * Level of detail for the scanned (photogrammetry) characters.
 * Author: Claude (roadmap step 6).
 *
 * The Ronin's body is one 1.5M-triangle skinned mesh. Skinning it twice a frame (camera + sun shadow) cost ~20 ms
 * on an Iris Xe. Each character gets a decimated copy of the body (tools/blender/make_lod.py, ~60k triangles) bound
 * to its own skeleton, which is used in two ways:
 *  - It always casts the shadow instead of the full mesh. Up close it wears an invisible material (no colour or depth
 *    writes), so the camera still sees only the full scan. The shadow pass draws with its own depth material, so the
 *    LOD's silhouette still reaches the shadow map.
 *  - Beyond LOD_DIST it replaces the full mesh on screen too (it gets the real material, the full mesh is hidden).
 *    With character detail 'reduced' (the Low graphics preset) it is used at every distance.
 */
import * as THREE from 'three';

/** Material for the near (shadow-only) LOD: draws nothing on screen. */
const SHADOW_ONLY = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
/** Distance (m) beyond which the decimated mesh is drawn instead of the full scan (with a 10% hysteresis band). */
export const LOD_DIST = 30;

let detail: 'full' | 'reduced' = 'full';
/** 'full' = the full scan up close (default), 'reduced' = the decimated body at every distance. Applied next update. */
export function setCharacterDetail(d: 'full' | 'reduced') { detail = d; }

/** A LOD body ready to be attached: geometry with joint indices already remapped to the full skeleton's bone order. */
export interface PreparedLOD { geometry: THREE.BufferGeometry; }

interface LODState { full: THREE.SkinnedMesh; lod: THREE.SkinnedMesh; far: boolean; material: THREE.Material | THREE.Material[] }

const cache = new WeakMap<THREE.Object3D, PreparedLOD | null>();

/**
 * Match a LOD GLB's body to the full model's skeleton (by bone name), once per model.
 * @param full the full model's GLTF scene (its first multi-bone SkinnedMesh is the body)
 * @param lodScene the LOD GLB's scene
 * @returns the prepared LOD, or null (and logs why) when the two can't be matched
 */
export function prepareLOD(full: THREE.Object3D, lodScene: THREE.Object3D): PreparedLOD | null {
  if (cache.has(lodScene)) return cache.get(lodScene)!;
  let res: PreparedLOD | null = null;
  const body = findBody(full), lod = findBody(lodScene);
  if (!body || !lod) console.error('CharacterLOD: no skinned body in the model or its LOD file (using the full mesh only)');
  else {
    const names = body.skeleton.bones.map(b => b.name);
    const remap = lod.skeleton.bones.map(b => names.indexOf(b.name));
    if (remap.some(i => i < 0)) console.error('CharacterLOD: LOD bones do not match the model (using the full mesh only)', lod.skeleton.bones.filter((_, i) => remap[i] < 0).map(b => b.name));
    else {
      const geometry = lod.geometry.clone(), si = geometry.getAttribute('skinIndex') as THREE.BufferAttribute;
      const arr = new Uint16Array(si.count * 4);
      for (let i = 0; i < arr.length; i++) arr[i] = remap[si.array[i]];
      geometry.setAttribute('skinIndex', new THREE.BufferAttribute(arr, 4));
      if (!body.geometry.boundingSphere) body.geometry.computeBoundingSphere();
      geometry.boundingSphere = body.geometry.boundingSphere;
      res = { geometry };
    }
  }
  cache.set(lodScene, res);
  return res;
}

/** The SkinnedMesh named Body under `root`, else the first whose skeleton has more than one bone (the body, not a rigid
 *  prop, nor the wayfarer's kasa or mask: meshes of their own on the same skeleton, drawn in full at every distance). */
function findBody(root: THREE.Object3D): THREE.SkinnedMesh | null {
  let found: THREE.SkinnedMesh | null = null;
  root.traverse(o => { if ((!found || (o.name === 'Body' && found.name !== 'Body')) && (o as THREE.SkinnedMesh).isSkinnedMesh && (o as THREE.SkinnedMesh).skeleton.bones.length > 1) found = o as THREE.SkinnedMesh; });
  return found;
}

/**
 * Give one character instance its LOD: a SkinnedMesh sharing the full body's skeleton, bind matrix and material.
 * @param root the character root (its userData.charLOD is set)
 * @param prepared result of {@link prepareLOD}
 */
export function attachLOD(root: THREE.Object3D, prepared: PreparedLOD) {
  const full = findBody(root); if (!full?.parent) return;
  const lod = new THREE.SkinnedMesh(prepared.geometry, SHADOW_ONLY);
  lod.name = 'BodyLOD';
  lod.position.copy(full.position); lod.quaternion.copy(full.quaternion); lod.scale.copy(full.scale);
  lod.bind(full.skeleton, full.bindMatrix);
  lod.frustumCulled = false; lod.castShadow = true; lod.receiveShadow = full.receiveShadow;
  full.castShadow = false;
  full.parent.add(lod);
  const st: LODState = { full, lod, far: false, material: full.material };
  // up close its draw in the camera's pass draws nothing, so it is skipped (an empty draw range: three returns before the
  // draw call), not just masked: it was the whole skinned body again in the vertex shader for every person near the
  // camera (~0.1 ms of an Iris Xe for the player's 10k triangles). The shadow pass has its own hooks and still draws it.
  lod.onBeforeRender = (_r, _s, _c, geometry) => { if (!st.far) geometry.drawRange.count = -1; };
  lod.onAfterRender = (_r, _s, _c, geometry) => { geometry.drawRange.count = Infinity; };
  root.userData.charLOD = st;
}

/**
 * Pick the mesh to draw for a character this frame from its distance to the camera.
 * @param root a character root (anything without userData.charLOD is ignored)
 * @param cam camera world position
 */
export function updateCharacterLOD(root: THREE.Object3D | undefined, cam: THREE.Vector3) {
  const s = root?.userData.charLOD as LODState | undefined; if (!s || !root) return;
  const d = root.position.distanceTo(cam), far = detail === 'reduced' || (s.far ? d > LOD_DIST * 0.9 : d > LOD_DIST * 1.1);
  if (far === s.far) return;
  s.far = far; s.full.visible = !far;
  s.lod.material = far ? s.material : SHADOW_ONLY;
}
