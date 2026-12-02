/**
 * The wayfarer's other clothes: pieces worn over (and instead of) parts of his own.
 * Author: Claude.
 *
 * His own clothes are one scanned surface (tools/blender/build_wayfarer.py): poncho, kimono, sash, hakama, wraps and
 * sandals with nothing under any of it. Every vertex of it carries the region it belongs to (_REGION, written by
 * tools/blender/wayfarer_regions.py): 1 the forearms' bracers, 2 the poncho and everything above the sash, 3 the hakama,
 * shins and feet, 4 the back of the hakama the cape is fused into (it goes with 2). A piece in a slot replaces regions:
 * arms 1, body 2 and 4, legs 3. They are not pushed inside the piece (they would show through at every fold): the
 * triangles that touch a hidden region are left out of the index buffer of that character's own copy of the body (its
 * vertex buffers stay shared), and of its outline and its far body (render/CharacterLOD.ts) the same. The filtered
 * index for each combination is made once per mesh and shared by everyone wearing it, on a change of clothes only.
 *
 * The pieces (public/assets/characters/outfits.glb, tools/blender/build_outfits.py) are skinned meshes named after the
 * slot and the item's look (data/items.js look): Head_<look>, Body_<look>, Arms_<look>, Legs_<look>; a piece of more
 * than one material (a helmet's iron and its gilt) is more meshes, the rest named <piece>__<part>; a mesh worn with
 * several pieces is in the file once, its glTF extras naming their looks (outfit_for: the trousers under every
 * modelled set's leg armour, tools/blender/build_outfits.py modelled_sets). A body piece is
 * worn with Neck_wrap, a dark cloth round his neck where the poncho's scarf was (his head ends under the jaw). Each is
 * bound to the wearer's own skeleton (joints matched by bone name, as the far body is) and drawn with a copy of the
 * wearer's cloth material carrying the piece's own maps (render/Cloth.ts clothMaterial): the same shader program as his
 * body, so putting a piece on compiles nothing; it sways in the same wind, casts its shadow with the cloth's depth
 * material and gets the same ink outline. A piece is made for a character the first time it puts it on, and kept.
 */
import * as THREE from 'three';
import { clothMaterial, type Cloth } from '../render/Cloth.js';

/** A slot that can hold a piece. */
export type OutfitSlot = 'head' | 'body' | 'arms' | 'legs';
const PREFIX: Record<OutfitSlot, string> = { head: 'Head_', body: 'Body_', arms: 'Arms_', legs: 'Legs_' };
/** The regions of his own clothes (bits of _REGION) a piece in each slot replaces. */
const HIDES: Record<OutfitSlot, number> = { head: 0, body: (1 << 2) | (1 << 4), arms: 1 << 1, legs: 1 << 3 };
/** Worn with every piece of a slot. */
const WITH: Partial<Record<OutfitSlot, string[]>> = { body: ['Neck_wrap'] };
/** A body piece's (or one of its parts') cut for wearing over his own hakama (build_outfits.py over_hakama, variant). */
const OVER = '_hakama';
/** The material name of the pieces drawn with his own (build_outfits.py own_material). */
const OWN = 'WayfarerOwn';

interface Piece { geometry: THREE.BufferGeometry; material: THREE.Material; }
let PIECES: Record<string, Piece> | null = null;
/** Each piece's meshes: itself, its parts (<piece>__<part>) and the meshes shared with it (outfit_for). */
let PARTS: Record<string, string[]> = {};

/**
 * Read the pieces out of a loaded outfits.glb, once: their joints remapped to the wayfarer's skeleton by bone name.
 * @param scene the outfits GLB's scene (its cloth attributes already renamed: render/Cloth.ts clothAttributes)
 * @param model the wayfarer's GLB scene (its body's skeleton gives the bone order)
 */
export function prepareOutfits(scene: THREE.Object3D, model: THREE.Object3D) {
  const body = findBody(model); if (!body) { console.error('Outfits: no body in the wayfarer model: no other clothes'); return; }
  const names = body.skeleton.bones.map(b => b.name), out: Record<string, Piece> = {}, shared: [string, string][] = [];
  scene.traverse(o => {
    const m = o as THREE.SkinnedMesh; if (!m.isSkinnedMesh) return;
    const remap = m.skeleton.bones.map(b => names.indexOf(b.name));
    if (remap.some(i => i < 0)) { console.error(`Outfits: ${m.name} is skinned to bones the wayfarer lacks: left out`); return; }
    const geometry = m.geometry.clone(), si = geometry.getAttribute('skinIndex') as THREE.BufferAttribute, arr = new Uint16Array(si.count * 4);
    for (let i = 0; i < arr.length; i++) arr[i] = remap[si.array[i]];
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(arr, 4));
    geometry.computeBoundingSphere();
    out[m.name] = { geometry, material: m.material as THREE.Material };
    const f = m.userData.outfit_for; if (typeof f === 'string') for (const look of f.split(',')) shared.push([m.name, m.name.slice(0, m.name.indexOf('_') + 1) + look]);
  });
  PIECES = out; PARTS = {};
  for (const n of Object.keys(out)) {
    if (n.endsWith(OVER) && out[n.slice(0, -OVER.length)]) continue; // (a cut worn in its piece's place over his hakama)
    const i = n.indexOf('__'); (PARTS[i < 0 ? n : n.slice(0, i)] ??= []).push(n);
  }
  for (const [n, p] of shared) (PARTS[p] ??= []).push(n);
}

/** Is there a piece for this look in this slot (on the wayfarer)? */
export function hasPiece(slot: OutfitSlot, look: string | undefined | null): boolean {
  return !!(look && PARTS[PREFIX[slot] + look]?.length);
}
/** The pieces' names an outfit shows, and the regions of his own clothes it hides. */
export function outfitOf(looks: Partial<Record<OutfitSlot, string | null | undefined>>) {
  const names: string[] = []; let hide = 0;
  for (const slot of Object.keys(PREFIX) as OutfitSlot[]) {
    const look = looks[slot]; if (!hasPiece(slot, look)) continue;
    // (a coat over his own hakama: its skirt let out round the hakama's balloon, where it has such a cut: <mesh>_hakama)
    const over = slot === 'body' && !hasPiece('legs', looks.legs);
    for (const p of PARTS[PREFIX[slot] + look!]) names.push(over && PIECES![p + OVER] ? p + OVER : p);
    names.push(...(WITH[slot] ?? []).filter(n => PIECES![n])); hide |= HIDES[slot];
  }
  return { names, hide };
}

function findBody(root: THREE.Object3D): THREE.SkinnedMesh | null {
  let b: THREE.SkinnedMesh | null = null;
  root.traverse(o => { if (!b && o.name === 'Body' && (o as THREE.SkinnedMesh).isSkinnedMesh) b = o as THREE.SkinnedMesh; });
  return b;
}

// ---------------------------------------------------------------- leaving regions out of a mesh
interface Filtered { tris: Uint8Array; base: THREE.BufferAttribute; byMask: Map<number, THREE.BufferAttribute>; }
const FILTER = new WeakMap<THREE.BufferAttribute, Filtered>();
/**
 * The index of a mesh without the triangles that touch a hidden region (one per mesh and combination, shared).
 * @param index the full index (the shared geometry's, or its outline's)
 * @param region the mesh's _region attribute
 */
function filtered(index: THREE.BufferAttribute, region: THREE.BufferAttribute, hide: number): THREE.BufferAttribute {
  let F = FILTER.get(index);
  if (!F) { // (each triangle's regions, as bits: once)
    const a = index.array, n = a.length / 3, tris = new Uint8Array(n);
    for (let t = 0; t < n; t++) tris[t] = (1 << Math.round(region.getX(a[t * 3]))) | (1 << Math.round(region.getX(a[t * 3 + 1]))) | (1 << Math.round(region.getX(a[t * 3 + 2])));
    F = { tris, base: index, byMask: new Map() }; FILTER.set(index, F);
  }
  if (!hide) return index;
  let out = F.byMask.get(hide);
  if (!out) {
    const a = index.array, keep: number[] = [];
    for (let t = 0; t < F.tris.length; t++) if (!(F.tris[t] & hide)) keep.push(a[t * 3], a[t * 3 + 1], a[t * 3 + 2]);
    out = new THREE.BufferAttribute(a instanceof Uint32Array ? new Uint32Array(keep) : new Uint16Array(keep), 1);
    F.byMask.set(hide, out);
  }
  return out;
}

/** A mesh's own light copy of its geometry (the same vertex buffers: only the index is its own), once. */
function ownGeometry(mesh: THREE.Mesh): { geo: THREE.BufferGeometry; index: THREE.BufferAttribute } | null {
  const U = mesh.userData;
  if (U.outfitGeo) return U.outfitGeo;
  const src = mesh.geometry, index = src.index; if (!index) return null;
  const geo = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(src.attributes)) geo.setAttribute(k, a);
  geo.morphAttributes = src.morphAttributes; geo.boundingSphere = src.boundingSphere; geo.boundingBox = src.boundingBox;
  geo.setIndex(index); mesh.geometry = geo;
  return (U.outfitGeo = { geo, index });
}

/** Leave the triangles of the hidden regions out of a mesh (and of its outline, if it has one). */
function hideRegions(mesh: THREE.Mesh | undefined | null, region: THREE.BufferAttribute | undefined, hide: number) {
  if (!mesh || !region) return;
  const G = ownGeometry(mesh); if (!G) return;
  G.geo.setIndex(filtered(G.index, region, hide));
  const ol = mesh.children.find(c => c.userData.isOutline) as THREE.Mesh | undefined;
  if (ol) { const O = ownGeometry(ol); if (O) O.geo.setIndex(filtered(O.index, region, hide)); }
}

// ---------------------------------------------------------------- wearing
/** Per character: the pieces it has put on so far, and what it hides now. */
interface Wardrobe { body: THREE.SkinnedMesh; worn: Map<string, THREE.SkinnedMesh>; mats: Map<THREE.Material, THREE.Material>; hide: number; shown: string; }

/**
 * Put an outfit on a character wearing the wayfarer (Player.js setGear): its pieces shown, the rest hidden, and the
 * regions of his own clothes they replace left out.
 * @param root the character root (userData.rig, .charLOD, .outlines)
 * @param looks each slot's look (data/items.js), or null for his own clothes there
 * @param outline makes the ink outline for a new piece (world/Assets.js createInvertedHullOutline, as his body's)
 * @returns whether anything of the outfit system applies to this character
 */
export function wearOutfit(root: THREE.Object3D, looks: Partial<Record<OutfitSlot, string | null | undefined>>, outline: (m: THREE.SkinnedMesh) => THREE.Object3D): boolean {
  const R = root.userData.rig, C = R?.cloth as Cloth | null; if (!PIECES || !C) return false;
  const W: Wardrobe = R.wardrobe ??= { body: C.body, worn: new Map(), mats: new Map(), hide: 0, shown: '' };
  const { names, hide } = outfitOf(looks), key = names.join(',') + '|' + hide;
  if (key === W.shown) return true;
  W.shown = key;
  for (const n of names) if (!W.worn.has(n)) W.worn.set(n, makePiece(root, W, C, n, outline));
  for (const [n, m] of W.worn) m.visible = names.includes(n);
  if (hide !== W.hide) {
    W.hide = hide;
    const region = W.body.geometry.getAttribute('_region') as THREE.BufferAttribute | undefined;
    hideRegions(W.body, region, hide);
    const lod = root.userData.charLOD?.lod as THREE.SkinnedMesh | undefined;
    hideRegions(lod, lod?.geometry.getAttribute('_region') as THREE.BufferAttribute | undefined, hide);
  }
  return true;
}

function makePiece(root: THREE.Object3D, W: Wardrobe, C: Cloth, name: string, outline: (m: THREE.SkinnedMesh) => THREE.Object3D): THREE.SkinnedMesh {
  const P = PIECES![name], full = W.body;
  let mat = W.mats.get(P.material);
  if (!mat) { mat = P.material.name === OWN ? C.material : clothMaterial(C, P.material); W.mats.set(P.material, mat); }
  const m = new THREE.SkinnedMesh(P.geometry, mat);
  m.name = name; m.position.copy(full.position); m.quaternion.copy(full.quaternion); m.scale.copy(full.scale);
  m.bind(full.skeleton, full.bindMatrix);
  m.frustumCulled = false; m.castShadow = true; m.receiveShadow = full.receiveShadow; m.customDepthMaterial = C.depth;
  m.userData.outfitPiece = true;
  full.parent!.add(m);
  const ol = outline(m); m.add(ol); (root.userData.outlines ??= []).push(ol);
  return m;
}

/** The meshes a character shows for one slot's piece (for an item's picture): none if it has no piece of its own there. */
export function pieceMeshes(root: THREE.Object3D, slot: OutfitSlot, look: string | null | undefined): THREE.Object3D[] {
  const W = root.userData.rig?.wardrobe as Wardrobe | undefined; if (!W || !hasPiece(slot, look)) return [];
  return (PARTS[PREFIX[slot] + look] ?? []).map(p => (W.worn.get(p)?.visible ? W.worn.get(p) : W.worn.get(p + OVER))).filter((m): m is THREE.SkinnedMesh => !!m);
}
