import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { ITEMS, RARITY } from '../data/items.js';
import { makeWanderer, setGear, animateWanderer, setCloak, gearOnly, gearShows, PLAYER_MODEL } from '../player/Player.js';
import { releaseCloth } from '../render/Cloth.js';
import { buildWeapon, classOf, weaponMaxDurability } from '../player/Weapons.js';
import { TRAITS, WEAPON_CLASSES, dashCost } from '../data/weapons.js';
import { KIND } from '../data/foods.js';
import { BUFF_INFO } from '../player/Buffs.js';
import { keyName } from './Settings.js';
import { toolModel } from '../player/Rod.js';
import { asset, assetFailed } from '../world/Assets.js';
import { foodProp } from './FoodProps.js';
import { withRim } from '../render/Rim.js';
import { GRADE_GLSL, ACES_GLSL } from '../render/Post.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// Every item icon is a 3D render of the item's model, made once and cached (the panel: class InventoryUI below).
const $ = id => document.getElementById(id);

// The figure and the icons are lit and graded as the game lights and grades him by day (main.ts applyTime with the sun
// 50 degrees up; render/Post.ts): the same sun, sky light and sky reflections and rim light, then the post chain's grade
// (the Pale where he stands, saturation, contrast round mid grey, warmth) and its ACES at the day's exposure, his outline as
// thick for his size as the game draws it. A studio room at nearly twice the exposure and no grade made him pale, flat and
// glossy here: an orange kasa over a blue-grey vinyl poncho.
// sun: from the front, up and to the right of the camera (the bag's +Z is toward it); its colour and strength, the sky's
// and the ground's (HemisphereLight), the sky reflections' strength, the rim's colour and the grade are applyTime's at full day.
const DAY = { sun: new THREE.Vector3(Math.sin(0.61) * Math.cos(0.87), Math.sin(0.87), Math.cos(0.61) * Math.cos(0.87)), sunCol: new THREE.Color(1, 0.93, 0.82), sunI: 2.6,
  sky: new THREE.Color(0.77, 0.868, 1.092), ground: new THREE.Color('#5a4a30'), hemiI: 1.1, envI: 0.24 * (Math.sin(0.87) + 0.1) / 0.38, exposure: 0.6,
  rim: new THREE.Color(0.3425, 0.3348, 0.3302), grade: new THREE.Vector4(1.12, 1.12, 0.03, 0) };
const GAME_FOV = 58; // the game camera's (main.ts): an outline's width is set for it (world/Assets.js outlineMaterial)
// the icons: the day's grade (no Pale: an item is an item) in the tone mapping of what the bag's renderer draws to the
// screen (CustomToneMapping: nothing else uses it). The figure is graded by its own pass (GRADE_FS), Pale and all
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', `${GRADE_GLSL}
${ACES_GLSL}
vec3 CustomToneMapping( vec3 color ) {
  return veilACES( veilGrade( color, dot( color, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.0, vec4( ${DAY.grade.toArray().map(v => v.toFixed(3)).join(', ')} ) ), toneMappingExposure );
}`);
// the figure, drawn into a linear target (premultiplied by its coverage), graded and tone-mapped onto the canvas
const GRADE_FS = /* glsl */`
  uniform sampler2D tFig; uniform float uPale, uExposure; uniform vec4 uGrade; varying vec2 vUv;
  ${GRADE_GLSL}
  ${ACES_GLSL}
  void main() {
    vec4 t = texture2D(tFig, vUv); if (t.a < 0.002) discard;
    vec3 c = t.rgb / t.a;
    gl_FragColor = vec4(veilSRGB(veilACES(veilGrade(c, dot(c, vec3(0.2126, 0.7152, 0.0722)), uPale, uGrade), uExposure)) * t.a, t.a);
  }`;
/** The game's sky at that hour, as its environment capture sees it (main.ts refreshEnv), for the bag's reflections. */
function dayEnvironment(renderer) {
  const sky = new Sky(); sky.scale.setScalar(12000);
  const u = sky.material.uniforms; u.sunPosition.value.copy(DAY.sun); u.turbidity.value = 4; u.rayleigh.value = 1.3; u.mieCoefficient.value = 0.0025; u.mieDirectionalG.value = 0.76;
  const s = new THREE.Scene(); s.add(sky);
  const pm = new THREE.PMREMGenerator(renderer), tex = pm.fromScene(s, 0, 1, 20000).texture;
  pm.dispose(); sky.geometry.dispose(); sky.material.dispose();
  return tex;
}
/** The day's lights, one set per scene. */
function dayLights() {
  const sun = new THREE.DirectionalLight(DAY.sunCol, DAY.sunI); sun.position.copy(DAY.sun).multiplyScalar(6).add(new THREE.Vector3(0, 1, 0)); sun.target.position.set(0, 1, 0);
  return [sun, sun.target, new THREE.HemisphereLight(DAY.sky, DAY.ground, DAY.hemiI)];
}
const _rimView = new THREE.Matrix4(), _widths = [];

// Blender models of the drops and foods (tools/blender/build_items.py, manifest "items"), set once loaded (main.ts)
let ITEM_MODELS = {};
export function setItemModels(models) { ITEM_MODELS = models || {}; }
/** A copy of an item's Blender model, centred and fitted to about 1 unit; null if there is none. */
function itemGLB(id) {
  const src = ITEM_MODELS[id]; if (!src) return null;
  const o = src.clone(true), box = new THREE.Box3().setFromObject(o), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const k = 1 / Math.max(size.x, size.y, size.z, 1e-3);
  o.position.copy(c).multiplyScalar(-k); o.scale.setScalar(k);
  const g = new THREE.Group(); g.add(o); return g;
}
export function itemProp(it) { // 3D model for non-weapon, non-armour icons
  const glb = itemGLB(it.base ?? it.id); if (glb) return glb; // (a Lavish dish shows its plain dish's model: data/foods.ts)
  const food = foodProp(it); if (food) return food; // ingredients and cooked dishes with a `pic` (ui/FoodProps.ts)
  const g = new THREE.Group(), std = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, ...o });
  const add = (geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); g.add(o); return o; };
  if (it.id === 'onigiri') {
    const r = add(new THREE.CylinderGeometry(0.5, 0.5, 0.34, 3, 1), std('#f4f0e8', { roughness: 0.9 })); r.rotation.set(Math.PI / 2, 0, Math.PI / 2);
    add(new THREE.BoxGeometry(0.42, 0.3, 0.36), std('#141a14'), 0, -0.14, 0);
  } else if (it.id === 'healing_herb') {
    for (let i = 0; i < 5; i++) { const l = add(new THREE.SphereGeometry(0.28, 10, 8), std('#4a9a3a')); l.scale.set(0.35, 1, 0.1); l.rotation.z = (i - 2) * 0.4; l.position.set((i - 2) * 0.12, 0.1, 0); }
    add(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 6), std('#6a5a2a'), 0, -0.3, 0);
  } else if (it.id === 'dojo_elixir') {
    add(new THREE.SphereGeometry(0.34, 16, 12), std('#ff6a4a', { emissive: '#ff3a1a', emissiveIntensity: 0.6, transparent: true, opacity: 0.85, roughness: 0.1 }), 0, -0.1, 0);
    add(new THREE.CylinderGeometry(0.1, 0.12, 0.3, 12), std('#e8e0d0', { transparent: true, opacity: 0.7, roughness: 0.1 }), 0, 0.3, 0);
    add(new THREE.CylinderGeometry(0.08, 0.08, 0.1, 10), std('#6a4a2a'), 0, 0.48, 0);
  } else if (it.type === 'charm') {
    // an omamori: a brocade pouch with a gold panel and a knotted cord
    const cloth = std(it.stamRegen && !it.regen ? '#24406e' : it.regen && !it.stamRegen ? '#7a1f1a' : '#3a2a52', { roughness: 0.75 });
    add(new THREE.BoxGeometry(0.5, 0.62, 0.1), cloth, 0, -0.08, 0);
    const top = add(new THREE.CylinderGeometry(0.25, 0.25, 0.1, 18, 1, false, 0, Math.PI), cloth, 0, 0.23, 0); top.rotation.set(Math.PI / 2, Math.PI / 2, 0, 'YXZ');
    add(new THREE.BoxGeometry(0.28, 0.34, 0.11), std('#c8a040', { metalness: 0.6, roughness: 0.45 }), 0, -0.08, 0);
    add(new THREE.BoxGeometry(0.2, 0.02, 0.12), std('#3a2410'), 0, 0, 0); add(new THREE.BoxGeometry(0.2, 0.02, 0.12), std('#3a2410'), 0, -0.08, 0); add(new THREE.BoxGeometry(0.2, 0.02, 0.12), std('#3a2410'), 0, -0.16, 0);
    add(new THREE.TorusGeometry(0.09, 0.02, 6, 14), std('#e8d8b8'), 0, 0.53, 0);
  } else if (it.id === 'rice_straw') { // a tied sheaf (a fallen gem shape read as a sheet of yellow paper in the air)
    const m = std('#c8ad5e', { roughness: 0.95 }), geo = new THREE.CylinderGeometry(0.03, 0.045, 1, 5);
    for (let i = 0; i < 16; i++) { const a = i * 2.4, r = 0.03 + (i % 4) * 0.04, s = add(geo, m, Math.cos(a) * r, 0, Math.sin(a) * r); s.rotation.set(Math.sin(a) * 0.14, 0, -Math.cos(a) * 0.14); }
    const tie = add(new THREE.TorusGeometry(0.15, 0.028, 6, 14), std('#7a5a2c', { roughness: 0.9 }), 0, 0.02, 0); tie.rotation.x = Math.PI / 2;
  } else { // material: pick a shape from the name
    const n = it.name.toLowerCase(), c = it.color || '#aaa', glow = /core|shard|dust|powder|spark|ember|crystal|glass|lantern|moon/.test(n);
    const m = std(c, glow ? { emissive: c, emissiveIntensity: 0.6, roughness: 0.2, metalness: 0.2 } : {});
    if (/hide|pelt|fur|leather|bark|scale|feather|silk|cloth/.test(n)) { const o = add(new THREE.BoxGeometry(0.8, 0.08, 0.6), m); o.rotation.set(0.5, 0, 0.2); }
    else if (/gel|slime|dew|ooze|gland|jelly|venom|drop/.test(n)) { const o = add(new THREE.SphereGeometry(0.4, 18, 14), std(c, { transparent: true, opacity: 0.8, roughness: 0.05 })); o.scale.y = 0.8; }
    else if (/fang|tusk|horn|antler|stinger|bristle|claw|spine|thorn|tooth/.test(n)) { const o = add(new THREE.ConeGeometry(0.14, 0.9, 10), std('#e8e0d0')); o.rotation.z = -0.7; }
    else if (/gear|cog|spring|brass|key/.test(n)) add(new THREE.TorusGeometry(0.35, 0.1, 8, 12), std(c, { metalness: 0.9, roughness: 0.3 }));
    else if (/dust|powder|ash|sand|pollen/.test(n)) add(new THREE.ConeGeometry(0.45, 0.4, 16), m, 0, -0.1, 0);
    else add(new THREE.OctahedronGeometry(0.42, 0), std(c, { emissive: c, emissiveIntensity: 0.35, metalness: 0.3, roughness: 0.25, flatShading: true }));
  }
  return g;
}
/** An arm piece's picture: framed on the guard of the arm nearer the camera (its skinned vertices, split across the pair). */
function oneSide(obj, box) {
  const v = new THREE.Vector3(), P = [];
  obj.traverse(m => { if (m.isSkinnedMesh && m.visible && !m.userData.isOutline) for (let i = 0; i < m.geometry.attributes.position.count; i += 5) P.push(m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).clone()); });
  if (P.length < 8) return;
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()), ax = s.x >= s.z ? 'x' : 'z';
  const near = P.filter(p => (p[ax] - c[ax]) * (ax === 'z' ? 1 : P.reduce((n, q) => n + (q.z - c.z) * Math.sign(q.x - c.x), 0) >= 0 ? 1 : -1) > 0); // (the half toward the camera, +z)
  if (near.length > 4) box.setFromPoints(near);
}
// the 3D object shown for any item (used by icons and the gallery page)
export function itemModel(id) {
  const it = ITEMS[id];
  if (it.type === 'weapon') { const o = buildWeapon(id); o.rotation.z = -Math.PI * 0.75; o.rotation.y = 0.35; return { obj: o }; }
  if (['head', 'body', 'arms', 'legs'].includes(it.type)) {
    const gear = { weapon: null, head: it.type === 'head' ? id : null, body: it.type === 'body' ? id : 'travel_robe', arms: it.type === 'arms' ? id : null, legs: it.type === 'legs' ? id : null };
    // his own piece where his model has it (his kasa, his mask, his other clothes: player/Outfits.ts, as he wears them in
    // the world), else the plain figure's
    let o = makeWanderer('#3a3a44', gear, { model: PLAYER_MODEL });
    if (!o || !gearShows(o, it)) { releaseCloth(o?.userData.rig?.cloth); o = makeWanderer('#3a3a44', gear); }
    // (the piece alone, if it is a piece of its own: not a very small man. A mask under a kasa's brim is out of sight from
    // above, so that one is his head wearing them)
    o.rotation.y = -Math.PI / 2 + 0.5; return { obj: o, frame: it.look !== 'kasa_mask' && gearOnly(o, it) ? 'gear' : it.type };
  }
  const tool = toolModel(id); if (tool) return { obj: tool }; // the fishing rod (player/Rod.ts)
  const o = itemProp(it); o.rotation.set(0.25, 0.5, 0); return { obj: o };
}

// ---------------------------------------------------------------- the menu's own drawings (ink strokes, currentColor)
const svg = body => `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const DRAWN = {
  weapon: svg('<path d="M15 33C22 24 31 15 43 5c-3 12-12 23-23 33z" fill="currentColor" stroke-width="1.2"/><path d="M10 28l11 12"/><path d="M14 36l-9 8" stroke-width="4.6"/>'),
  bow: svg('<path d="M15 4c20 8 20 32 0 40"/><path d="M15 4v40" stroke-width="1.3"/><path d="M5 24h36"/><path d="M35 18l7 6-7 6" fill="currentColor"/><path d="M5 24l-2-4M5 24l-2 4M9 24l-2-4M9 24l-2 4" stroke-width="1.6"/>'),
  armour: svg('<path d="M10 30C10 12 38 12 38 30z" fill="currentColor" fill-opacity=".28"/><path d="M4 31c11 5 29 5 40 0"/><path d="M24 17C19 12 14 8 9 3M24 17c5-5 10-9 15-14"/><path d="M11 35l-3 8M37 35l3 8M18 37l-1 8M30 37l1 8"/>'),
  food: svg('<path d="M24 6c6 0 18 21 16 29-1 5-31 5-32 0C6 27 18 6 24 6z" fill="currentColor" fill-opacity=".2"/><path d="M17 40V27h14v13" fill="currentColor" stroke-width="1.2"/>'),
  material: svg('<path d="M9 41l11-34M18 43l4-37M30 43L26 6M39 41L28 7"/><path d="M12 25c8 3 16 3 24 0" stroke-width="4"/>'),
  tool: svg('<path d="M15 14c-4 6-4 16 0 22h18c4-6 4-16 0-22z" fill="currentColor" fill-opacity=".2"/><path d="M13 14h22M13 36h22"/><path d="M24 14V6M17 6h14M24 36v7"/><path d="M14 25h20" stroke-width="1.4"/>'),
};
const WEAR = ['head', 'body', 'arms', 'legs', 'charm'];
// (a Spirit Orb is spent at shrines, never sold: it belongs with what you keep, not with what you trade)
const KEY_ITEMS = new Set(['spirit_orb', 'shiraga_lantern']);
const TABS = [
  { id: 'weapon', name: 'Weapons', long: 'Weapons', has: it => it.type === 'weapon' && !classOf(it.id).bow, none: 'No other weapons. Stalls in every town sell them, and beast-folk leave theirs behind.' },
  { id: 'bow', name: 'Bows', long: 'Bows and arrows', has: it => it.type === 'ammo' || (it.type === 'weapon' && !!classOf(it.id).bow), none: 'No bow yet. The market stall in Emberhearth sells a Hunter\'s Yumi, and arrows by the bundle.' },
  { id: 'armour', name: 'Armour', long: 'Armour', has: it => WEAR.includes(it.type), none: 'You wear nothing and carry nothing to wear.' },
  { id: 'food', name: 'Food', long: 'Food', has: it => it.type === 'food', none: 'Nothing to eat. Forage the wilds, fish the rivers, or cook at a pot.' },
  { id: 'material', name: 'Materials', long: 'Materials', has: it => it.type === 'material' && !KEY_ITEMS.has(it.id), none: 'No materials. Beasts leave them, and grass cut with a blade gives straw.' },
  { id: 'tool', name: 'Tools', long: 'Tools and key items', has: () => true, none: 'No tools or keepsakes yet.' }, // (last: nothing can fall out of the menu)
];
const tabOf = it => TABS.findIndex(t => t.has(it));
const SLOTS_SHOWN = [['weapon', 'Hand'], ['head', 'Head'], ['body', 'Body'], ['arms', 'Arms'], ['legs', 'Legs'], ['charm', 'Charm']];
const SORTS = [['type', 'Type'], ['power', 'Power'], ['rarity', 'Rarity']];
const RANK = { legendary: 3, rare: 2, fine: 1, common: 0 };
const CLASS_ORDER = Object.keys(WEAPON_CLASSES);
const power = it => (it.type === 'weapon' ? it.dmg : WEAR.includes(it.type) ? (it.def || 0) * 4 + (it.regen || 0) + (it.stamRegen || 0) : it.type === 'food' ? it.heal + (it.buff ? 40 : 0) : RANK[it.rarity] ?? 0);
const typeRank = it => (it.type === 'weapon' ? CLASS_ORDER.indexOf(it.cls) : it.type === 'ammo' ? 99 : it.type === 'body' ? 1 : it.type === 'arms' ? 1.3 : it.type === 'legs' ? 1.6 : it.type === 'charm' ? 2 : it.type === 'food' && it.ingredient ? 1 : 0);
const SORT_CMP = {
  type: (a, b) => typeRank(a) - typeRank(b) || power(b) - power(a) || a.name.localeCompare(b.name),
  power: (a, b) => power(b) - power(a) || (RANK[b.rarity] ?? 0) - (RANK[a.rarity] ?? 0) || a.name.localeCompare(b.name),
  rarity: (a, b) => (RANK[b.rarity] ?? 0) - (RANK[a.rarity] ?? 0) || power(b) - power(a) || a.name.localeCompare(b.name),
};
const ICON_PX = 128, ICON_BUDGET = 5; // px; ms of icon drawing a frame (one at least: 3D renders are 5-15 ms each on an Iris Xe)
const clock = secs => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
const pct = n => `${Math.round(n * 100)}%`;
const slotOf = it => (it.type === 'weapon' ? 'weapon' : WEAR.includes(it.type) ? it.type : null);
const usedSlots = inv => inv.slots.reduce((n, s) => n + (s ? 1 : 0), 0);
const statRow = (a, b, d = '<td></td>') => `<tr><th>${a}</th><td>${b}</td>${d}</tr>`;

/**
 * E: the bag, a full-screen pause menu in ink, lacquer and gold leaf. Category tabs across the top, a grid of slots with
 * a gold cursor, the wayfarer turning in the middle wearing what is on (and trying on what the cursor is over), and the
 * item's sheet on aged paper at the right with its numbers against what is on now.
 *  - Worn things do not sit in the bag (player/Inventory.js): each tab shows its worn items first, marked with a seal,
 *    as cells of their own. The bag's limit counts bag slots across every tab, so a tab's free cells are the bag's.
 *  - Drawing: built once per open and on a change; moving the cursor only moves a class. Icons are rendered a few per
 *    frame and fade in. The figure is drawn only while the panel is open, and main.ts pauses a solo world and stops
 *    drawing it meanwhile (online the world goes on, undrawn).
 *  - Keys follow the bindings: the Settings layer delivers each action's default code, so "roll" (Q) is what pages left.
 */
export class InventoryUI {
  /**
   * @param {object} o inv (player/Inventory.js), player, combat, cloak (colour), and optionally settings (ui/Settings.ts:
   *   key names for the hints), net (online or not) and post (render/Post.ts: the Pale where he stands, for his grade)
   */
  constructor({ inv, player, combat, cloak, settings = null, net = null, post = null }) {
    Object.assign(this, { inv, player, combat, settings, net, post });
    this.open = false; this.tab = 0; this.cur = 0; this.cells = []; this.memo = {}; this.menu = null;
    this.icons = new Map(); this.queue = []; this.pool = []; this.rotY = -1.2; this.drag = null; this.spin = 0;
    this.sort = 'type'; try { const s = localStorage.getItem('veil.invSort'); if (SORT_CMP[s]) this.sort = s; } catch { /* storage blocked */ }
    this.raf = 0; this.lastT = 0; this.vitalT = 0; this.tryAt = 0; this.shown = ''; this.noteT = 0; this.noteText = '';
    this.lastClick = 0; this.lastCell = -1;
    const canvas = $('invPreview');
    // (no preserveDrawingBuffer: an icon is copied out in the same task it is drawn in)
    this.r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.r.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.r.toneMapping = THREE.CustomToneMapping; this.r.toneMappingExposure = DAY.exposure; // (the game's grade and ACES: DAY)
    this.r.setSize(256, 256, false);
    this.scene = new THREE.Scene();
    this.scene.environment = dayEnvironment(this.r); this.scene.environmentIntensity = DAY.envI;
    this.scene.add(...dayLights());
    this.floorScene = new THREE.Scene(); this.floorScene.add(this.floor());
    // (MSAA in the target: the canvas's own antialias does not reach it)
    this.figRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.gradeU = { tFig: { value: this.figRT.texture }, uPale: { value: 0 }, uExposure: { value: DAY.exposure }, uGrade: { value: DAY.grade } };
    this.grade = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: this.gradeU, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: GRADE_FS,
      transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, depthTest: false, depthWrite: false, toneMapped: false }));
    this.cam = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
    this.model = makeWanderer(cloak, { ...player.gear, drawn: true }, { model: PLAYER_MODEL }); this.scene.add(this.model);
    this.iconScene = new THREE.Scene(); this.iconScene.environment = this.scene.environment; this.iconScene.environmentIntensity = DAY.envI;
    this.iconScene.add(...dayLights());
    this.iconCam = new THREE.PerspectiveCamera(30, 1, 0.01, 50);
    this.iconC = Object.assign(document.createElement('canvas'), { width: ICON_PX, height: ICON_PX }); this.iconG = this.iconC.getContext('2d', { willReadFrequently: true });

    this.buildStatic();
    canvas.addEventListener('pointerdown', e => { this.drag = e.clientX; canvas.setPointerCapture(e.pointerId); canvas.classList.add('held'); this.closeMenu(); });
    canvas.addEventListener('pointermove', e => { if (this.drag != null) { this.rotY += (e.clientX - this.drag) * 0.01; this.drag = e.clientX; } });
    canvas.addEventListener('pointerup', () => { this.drag = null; canvas.classList.remove('held'); });
    addEventListener('keydown', e => this.onKey(e));
    addEventListener('keyup', e => { if (e.code === 'KeyZ' || e.code === 'KeyC') this.spin = 0; });
    addEventListener('blur', () => { this.spin = 0; });
    addEventListener('resize', () => this.closeMenu()); // (it sits beside a cell that has just moved)
    inv.onChange = () => { combat.applyStats(); if (this.open) this.render(); };
  }
  setCloak(color) { setCloak(this.model, color); }
  /** The figure's stage: a soft pool of shadow in a thin gold ring. */
  floor() {
    const c = Object.assign(document.createElement('canvas'), { width: 256, height: 256 }), g = c.getContext('2d');
    const gr = g.createRadialGradient(128, 128, 8, 128, 128, 126);
    gr.addColorStop(0, 'rgba(0,0,0,.72)'); gr.addColorStop(0.5, 'rgba(0,0,0,.4)'); gr.addColorStop(0.88, 'rgba(0,0,0,.08)');
    gr.addColorStop(0.9, 'rgba(232,194,106,.75)'); gr.addColorStop(0.915, 'rgba(232,194,106,.75)'); gr.addColorStop(0.93, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.75).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false }));
    m.position.y = 0.005; return m;
  }
  /**
   * Draw the figure and the icons of what you carry once, while the game loads (main.ts warmShaders): the first E press
   * stalled ~0.4 s compiling this canvas's shaders and uploading the character's textures to it.
   */
  warm() {
    for (const id of [...this.inv.slots.map(s => s?.id), ...Object.values(this.inv.equip)]) if (id && ITEMS[id]) this.icon(id);
    this.wearNow(); animateWanderer(this.model, 0, 0, false, null); this.drawFigure();
  }

  // ---------------------------------------------------------------- opening and closing
  toggle(v) {
    if (v === this.open || (v && this.player.dead)) return;
    this.open = v; this.player.uiOpen = v; this.player.keys.clear();
    $('inv').classList.toggle('show', v);
    if (v) {
      document.exitPointerLock?.(); this.combat.letGo?.();
      this.tryAt = 0; this.lastT = performance.now(); this.hints(); this.render(); this.blip(520, 760);
      this.raf = requestAnimationFrame(t => this.tickLoop(t));
    } else {
      cancelAnimationFrame(this.raf); this.closeMenu(); this.spin = 0; this.drag = null; this.queue.length = 0; this.note('');
      $('view').requestPointerLock?.()?.catch?.(() => {}); // refused (no user gesture, embedded view): keep playing unlocked
    }
  }
  tickLoop(t) {
    if (!this.open) return;
    this.raf = requestAnimationFrame(n => this.tickLoop(n));
    this.update(t);
  }
  /** One frame of the open panel: icons still to draw, the try-on, the figure, the bars. */
  update(now = performance.now()) {
    if (!this.open) return;
    if (now - this.lastT < 14) return; // (a 120 Hz screen: a figure standing about is not worth twice the work)
    const dt = Math.min(0.1, Math.max(0, (now - this.lastT) / 1000)); this.lastT = now;
    if (this.player.dead) { this.toggle(false); return; } // (online the world goes on: a monster can still reach you)
    this.pump();
    if (now - this.tryAt > 140) this.wearNow(); // (a moment after the cursor settles: running through a tab should not swap the gear each step)
    this.rotY += this.spin * dt * 2.2;
    this.model.rotation.y = this.rotY;
    animateWanderer(this.model, now / 1000, 0, false, null);
    this.drawFigure();
    if ((this.vitalT -= dt) <= 0) { this.vitalT = 0.25; this.renderVitals(); }
  }
  drawFigure() {
    const c = this.r.domElement, w = c.clientWidth, h = c.clientHeight, pr = this.r.getPixelRatio();
    if (w && h && (c.width !== Math.round(w * pr) || c.height !== Math.round(h * pr))) {
      this.r.setSize(w, h, false); this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
      const fit = 2 * Math.tan(THREE.MathUtils.degToRad(14)); // (fov 28: the whole figure high, and a long blade held out wide)
      this.dist = Math.max(2.3 / fit, 1.9 / (fit * this.cam.aspect));
    }
    if (this.open && !w) return; // (a window so small the figure is folded away)
    this.cam.position.set(0, 1.05, this.dist ?? 5.8); this.cam.lookAt(0, 1.0, 0);
    // the figure into its linear target, then over the floor's ring graded and tone-mapped as the game does (GRADE_FS)
    const R = this.r, rt = this.figRT;
    if (rt.width !== c.width || rt.height !== c.height) rt.setSize(c.width, c.height);
    R.setClearColor(0, 0); R.setRenderTarget(rt); R.clear(); this.draw(this.scene, this.cam, this.model.userData.outlines); R.setRenderTarget(null);
    R.render(this.floorScene, this.cam);
    const P = this.player.pos; this.gradeU.uPale.value = this.post?.paleAt(P.x, P.z) ?? 0;
    R.autoClear = false; this.grade.render(R); R.autoClear = true;
  }
  /**
   * Draw a scene of the bag's in the day's light (DAY): the rim and cel light from its sun as this camera sees it, and the
   * outlines as thick for the figure's size on screen as the game's camera has them (they are set by distance, for its
   * wider lens: through this one they came out twice as heavy).
   */
  draw(scene, cam, outlines = null) {
    cam.updateMatrixWorld(); _rimView.copy(cam.matrixWorld).invert();
    const k = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) / Math.tan(THREE.MathUtils.degToRad(GAME_FOV / 2)), widths = _widths; widths.length = 0;
    for (const o of outlines ?? []) { const u = o.material.userData.outlineUniforms?.uOutlineWidth; if (u && !widths.includes(u)) { widths.push(u, u.value); u.value *= k; } } // (shared with the game's figures: given back below)
    try { withRim(DAY.sun, DAY.rim, _rimView, () => this.r.render(scene, cam)); }
    finally { for (let i = 0; i < widths.length; i += 2) widths[i].value = widths[i + 1]; }
  }
  /** The figure wears what is on, or what the cursor is over: trying it on changes nothing until you equip it. */
  wearNow() {
    const e = this.inv.equip, gear = { weapon: e.weapon, head: e.head, body: e.body, arms: e.arms ?? null, legs: e.legs ?? null, drawn: true };
    const c = this.cells[this.cur], it = c && !c.worn ? ITEMS[c.id] : null, slot = it && slotOf(it);
    const on = slot && slot !== 'charm';
    if (on) gear[slot] = c.id;
    const k = `${gear.weapon}|${gear.head}|${gear.body}|${gear.arms}|${gear.legs}`, text = on && c.id !== e[slot] && (slot === 'weapon' || gearShows(this.model, it)) ? `Trying on: ${it.name}` : '';
    if (k !== this.shown) { this.shown = k; setGear(this.model, gear); }
    const el = $('invTry');
    if (el.textContent !== text) el.textContent = text;
  }

  // ---------------------------------------------------------------- 3D icons
  /** An item's icon as an image URL, made now if need be (ui/Cooking.ts calls this too). */
  icon(id) {
    if (this.icons.has(id)) return this.icons.get(id);
    const painted = asset('icons', id);
    if (painted && !this.badIcons?.has(id)) { // (the weapons': Blender renders of their models) if the file fails to load, the 3D render below replaces it
      this.icons.set(id, painted);
      const probe = new Image();
      probe.onerror = () => {
        assetFailed(`icon "${id}"`, painted, new Error('image failed to load'), 'using the 3D-rendered icon');
        (this.badIcons ??= new Set()).add(id); this.icons.delete(id);
        if (this.open) this.render();
      };
      probe.src = painted;
      return painted;
    }
    const { obj, frame } = itemModel(id);
    this.iconScene.add(obj); obj.updateMatrixWorld(true);
    const box = new THREE.Box3();
    if (frame === 'gear') {
      obj.traverse(o => { o.skeleton?.update(); if (o.isMesh && o.visible) box.expandByObject(o); });
      if (ITEMS[id].type === 'arms') oneSide(obj, box); // (the pair stood a forearm's length apart came out small)
    } else box.setFromObject(obj);
    if (frame === 'head') { // (the top 0.6 m, and no wider than a hat: the poncho's flare had made it a half-length figure)
      box.min.y = box.max.y - 0.6; const m = box.getCenter(new THREE.Vector3());
      box.min.x = Math.max(box.min.x, m.x - 0.3); box.max.x = Math.min(box.max.x, m.x + 0.3); box.min.z = Math.max(box.min.z, m.z - 0.3); box.max.z = Math.min(box.max.z, m.z + 0.3);
    } else if (frame === 'body') { box.min.y = 0.45; box.max.y = 1.85; }
    const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()), r = Math.max(s.x, s.y, s.z) * 0.62;
    this.iconCam.position.set(c.x, c.y + r * 0.2, c.z + r / Math.tan(THREE.MathUtils.degToRad(15)));
    this.iconCam.lookAt(c);
    // into a corner of the figure's own canvas, copied straight out: resizing the canvas for each icon cost more than
    // the drawing and blanked the figure. The corner is cleared by the figure's next draw, in this same frame
    const R = this.r, gl = R.domElement, pr = R.getPixelRatio();
    if (gl.width < ICON_PX || gl.height < ICON_PX) R.setSize(256, 256, false);
    const px = ICON_PX / pr;
    R.setViewport(0, 0, px, px); R.setScissor(0, 0, px, px); R.setScissorTest(true); R.setClearColor(0, 0);
    this.draw(this.iconScene, this.iconCam, obj.userData.outlines);
    const G = this.iconG; G.clearRect(0, 0, ICON_PX, ICON_PX); G.drawImage(gl, 0, gl.height - ICON_PX, ICON_PX, ICON_PX, 0, 0, ICON_PX, ICON_PX);
    R.setScissorTest(false); R.setViewport(0, 0, gl.width / pr, gl.height / pr);
    this.iconScene.remove(obj); releaseCloth(obj.userData.rig?.cloth); // (his figure's own copy of the cloth material)
    const url = this.iconC.toDataURL();
    this.icons.set(id, url); return url;
  }
  /** Put an item's picture in an img, or ask for it: it fades in when it has been made. */
  setIcon(img, id) {
    if (!this.icons.has(id) && asset('icons', id)) this.icon(id); // (a file: nothing to draw)
    const url = this.icons.get(id);
    if (!url) { if (img.dataset.ic !== id) { img.dataset.ic = id; img.removeAttribute('src'); img.classList.remove('in'); } this.want(id); return; }
    if (img.dataset.ic === id && img.classList.contains('in')) return;
    img.dataset.ic = id; img.decoding = 'sync'; img.src = url; img.classList.add('in');
  }
  want(id) { if (!this.queue.includes(id)) this.queue.push(id); }
  /** Icons a few per frame, from the top of the tab down, so the first look at a big bag never stalls. */
  pump() {
    if (!this.queue.length) return;
    const t0 = performance.now();
    while (this.queue.length) {
      const id = this.queue.shift();
      try { this.icon(id); } catch (e) { console.error(`InventoryUI: no icon for "${id}"`, e); this.icons.set(id, 'data:,'); }
      for (const img of $('inv').querySelectorAll(`img[data-ic="${id}"]`)) { img.src = this.icons.get(id); img.classList.add('in'); }
      if (performance.now() - t0 > ICON_BUDGET) break;
    }
  }

  // ---------------------------------------------------------------- the parts that stay
  buildStatic() {
    $('invTabs').innerHTML = '<kbd id="invPrev" title="Previous category"></kbd>' + TABS.map((t, i) => `<button type="button" role="tab" data-t="${i}" title="${t.long}">${DRAWN[t.id]}<span>${t.name}</span><small></small></button>`).join('') + '<kbd id="invNext" title="Next category"></kbd>';
    $('invVitals').innerHTML = `<div class="seal" aria-hidden="true">荷</div><div class="bars">
      <div class="row lv"><span id="invLv"></span><i><u id="invXp"></u></i><b id="invXpN"></b></div>
      <div class="row hp"><span>Health</span><i><u id="invHp"></u></i><b id="invHpN"></b></div>
      <div class="row st"><span>Stamina</span><i><u id="invSt"></u></i><b id="invStN"></b></div></div>`;
    $('invPurse').innerHTML = [['Atk', 'Attack'], ['Def', 'Armour'], ['Mon', 'Mon'], ['Bag', 'Bag']].map(([k, n]) => `<div id="inv${k}Box"><span>${n}</span><b id="inv${k}"></b></div>`).join('');
    $('invWorn').innerHTML = SLOTS_SHOWN.map(([k, n]) => `<button type="button" class="wc" data-k="${k}"><span class="wi"><img class="ic" alt="" draggable="false"/></span><span>${n}</span></button>`).join('');
    $('inv').addEventListener('mousedown', e => { if (!e.target.closest('canvas')) e.preventDefault(); }); // (a click must not take the keyboard to a button)
    $('invTabs').addEventListener('click', e => {
      const b = e.target.closest('button[data-t]');
      if (b) this.goTab(+b.dataset.t); else if (e.target.id === 'invPrev') this.page(-1); else if (e.target.id === 'invNext') this.page(1);
    });
    $('invTabs').addEventListener('wheel', e => { e.preventDefault(); this.page(e.deltaY > 0 ? 1 : -1); }, { passive: false });
    $('invSort').addEventListener('click', () => this.nextSort());
    const G = $('invGrid');
    G.addEventListener('pointermove', e => { const el = e.target.closest('.cell'); if (!this.menu && el && el._k >= 0 && el._k !== this.cur) this.setCur(el._k, false); });
    G.addEventListener('click', e => {
      const el = e.target.closest('.cell'); if (!el || el._k < 0) { this.closeMenu(); return; }
      const now = performance.now(), again = el._k === this.lastCell && now - this.lastClick < 350; // (a double click: straight to equip or eat)
      this.lastCell = el._k; this.lastClick = again ? 0 : now;
      this.closeMenu(); this.setCur(el._k, false);
      if (again) this.primary(); else this.openMenu();
    });
    G.addEventListener('contextmenu', e => { e.preventDefault(); const el = e.target.closest('.cell'); if (el && el._k >= 0) { this.closeMenu(); this.setCur(el._k, false); this.openMenu(); } });
    $('invWorn').addEventListener('click', e => {
      const b = e.target.closest('.wc'); if (!b) return;
      const k = b.dataset.k, id = this.inv.equip[k], t = id ? tabOf(ITEMS[id]) : 2;
      this.closeMenu(); this.memo[TABS[t].id] = `w:${k}`; this.goTab(t);
    });
    $('invMenu').addEventListener('click', e => {
      e.stopPropagation(); // (the rows are drawn again as they change: what was clicked is gone by the time the panel would ask where it was)
      const b = e.target.closest('[data-do]');
      if (b) { this.menuStep(b.dataset.do); return; }
      const r = e.target.closest('.mi'); if (r && this.menu) { this.menu.at = +r.dataset.i; this.menuPick(); }
    });
    $('inv').addEventListener('click', e => { if (this.menu && !e.target.closest('#invMenu, .cell')) this.closeMenu(); });
  }
  /** The keys on show follow the bindings (ui/Settings.ts). */
  keyOf(id, code) { return keyName(this.settings?.codeOf(id) ?? code); }
  hints() {
    const k = (cap, text) => `<span><kbd>${cap}</kbd>${text}</span>`, back = this.keyOf('roll', 'KeyQ'), on = this.keyOf('eat', 'KeyR');
    $('invPrev').textContent = back; $('invNext').textContent = on;
    $('invSort').innerHTML = `<kbd>${this.keyOf('draw', 'KeyX')}</kbd>Sort: ${SORTS.find(s => s[0] === this.sort)[1]}`;
    $('invHints').innerHTML = this.menu
      ? k('↑ ↓', 'Choose') + (this.menu.rows.some(r => r.max > 1) ? k('← →', 'How many') : '') + k('Enter', 'Confirm') + k('Esc', 'Back')
      : k('↑ ↓ ← →', 'Move') + k(`${back} ${on}`, 'Category') + k('Enter', 'Actions') + k(`Z ${this.keyOf('parry', 'KeyC')}`, 'Turn') + k(`${this.keyOf('inventory', 'KeyE')} Esc`, 'Close')
        + '<span class="mouse">Mouse: click for actions, double click to equip or eat, drag the figure</span>';
    if (!this.noteText) this.note('');
  }
  /** A short word at the foot of the panel; with nothing to say, whether the world is waiting. */
  note(text, bad = false) {
    const el = $('invNote'); clearTimeout(this.noteT); this.noteText = text;
    el.classList.toggle('bad', !!bad); el.classList.toggle('said', !!text);
    el.textContent = text || (this.net?.online ? 'You are online: the world does not stop while you look through your bag.' : 'The world waits.');
    if (text) this.noteT = setTimeout(() => this.note(''), 4000);
  }
  blip(a, b, g = 0.03) { this.combat.sfx?.tone?.(0.06, a, b, g); }

  // ---------------------------------------------------------------- the grid
  /** The current tab's cells: what is worn first, then the bag's items in the chosen order. */
  view() {
    const t = this.tab, inv = this.inv, worn = [], bag = [], cmp = SORT_CMP[this.sort];
    for (const [k] of SLOTS_SHOWN) { const id = inv.equip[k]; if (id && ITEMS[id] && tabOf(ITEMS[id]) === t) worn.push({ worn: k, id, n: 1, key: `w:${k}` }); }
    inv.slots.forEach((s, i) => { if (s && ITEMS[s.id] && tabOf(ITEMS[s.id]) === t) bag.push({ i, id: s.id, n: s.n, key: `b:${i}` }); });
    bag.sort((a, b) => cmp(ITEMS[a.id], ITEMS[b.id]));
    return worn.concat(bag);
  }
  makeCell() {
    const el = document.createElement('div'); el.className = 'cell none'; el.setAttribute('role', 'gridcell');
    el.innerHTML = '<img class="ic" alt="" draggable="false"/><em></em><b></b><i><u></u></i><s></s>';
    [el._ic, el._seal, el._num, el._dur, el._cmp] = el.children; el._bar = el._dur.firstChild; el._k = -1; el._dur.style.display = 'none';
    return el;
  }
  /** What a weapon or armour in the bag is against what is on now: 1 better, -1 worse, 0 no telling. */
  better(c) {
    const it = ITEMS[c.id], slot = slotOf(it); if (!slot || c.worn) return 0;
    const on = ITEMS[this.inv.equip[slot]];
    return Math.sign(slot === 'weapon' ? it.dmg - (on?.dmg ?? 0) : slot === 'charm' ? 0 : (it.def || 0) - (on?.def || 0));
  }
  fillCell(el, c, k) {
    const it = ITEMS[c.id], weapon = it.type === 'weapon';
    el.className = `cell r-${it.rarity}${c.worn ? ' on' : ''}`; el._k = k; el.title = it.name + (c.worn === 'weapon' ? ' (in hand)' : c.worn ? ' (worn)' : '');
    el.style.setProperty('--rc', RARITY[it.rarity].color);
    this.setIcon(el._ic, c.id);
    el._seal.textContent = c.worn === 'weapon' ? '手' : c.worn ? '着' : '';
    el._num.textContent = weapon ? it.dmg : it.def && WEAR.includes(it.type) ? it.def : c.n > 1 || it.type === 'ammo' ? `×${c.n}` : '';
    el._num.className = weapon ? 'atk' : WEAR.includes(it.type) ? 'def' : '';
    const max = weapon ? weaponMaxDurability(c.id) : Infinity, f = Number.isFinite(max) ? this.combat.getWeaponDurability(c.id) / max : 1;
    el._dur.style.display = Number.isFinite(max) ? '' : 'none';
    el._bar.style.width = `${Math.round(f * 100)}%`; el._dur.className = f <= 0.15 ? 'low' : f <= 0.5 ? 'mid' : '';
    const b = this.better(c); el._cmp.textContent = b > 0 ? '▲' : b < 0 ? '▼' : ''; el._cmp.className = b > 0 ? 'up' : 'down';
  }
  blankCell(el) {
    if (el.classList.contains('none') && el._k === -1) return;
    el.className = 'cell none'; el._k = -1; el.title = ''; el._ic.classList.remove('in'); el._ic.removeAttribute('src'); delete el._ic.dataset.ic;
    el._seal.textContent = el._num.textContent = el._cmp.textContent = ''; el._dur.style.display = 'none';
  }
  renderGrid() {
    const G = $('invGrid'), inv = this.inv, was = this.cells[this.cur]?.key ?? this.memo[TABS[this.tab].id];
    const cells = (this.cells = this.view()), total = cells.length + (inv.slots.length - usedSlots(inv)), pool = this.pool;
    while (pool.length < total) pool.push(this.makeCell());
    for (let k = 0; k < total; k++) {
      const el = pool[k];
      if (k < cells.length) this.fillCell(el, cells[k], k); else this.blankCell(el);
      if (el.parentNode !== G) G.append(el);
    }
    for (let k = total; k < pool.length && pool[k].parentNode; k++) pool[k].remove();
    const at = cells.findIndex(c => c.key === was);
    this.cur = at >= 0 ? at : Math.max(0, Math.min(this.cur, cells.length - 1));
    this.memo[TABS[this.tab].id] = cells[this.cur]?.key;
    const empty = $('invEmpty'); empty.textContent = cells.length ? '' : TABS[this.tab].none; empty.classList.toggle('show', !cells.length);
    if (cells.length) { pool[this.cur].classList.add('cur'); pool[this.cur].setAttribute('aria-selected', 'true'); }
  }
  render() {
    const inv = this.inv, used = usedSlots(inv), full = used >= inv.slots.length;
    for (const b of $('invTabs').querySelectorAll('button[data-t]')) {
      const i = +b.dataset.t, on = i === this.tab;
      b.classList.toggle('on', on); b.setAttribute('aria-selected', on);
      const n = inv.slots.reduce((m, s) => m + (s && ITEMS[s.id] && tabOf(ITEMS[s.id]) === i ? 1 : 0), 0);
      b.lastChild.textContent = n || '';
    }
    $('invTabName').textContent = TABS[this.tab].long;
    $('invCount').textContent = full ? 'The bag is full: drop, sell or eat something to make room' : `${inv.slots.length - used} free ${inv.slots.length - used === 1 ? 'slot' : 'slots'} in the bag`;
    $('invCount').classList.toggle('full', full);
    this.renderGrid(); this.renderVitals(); this.renderWorn(); this.renderCard();
    this.tryAt = performance.now();
  }
  renderVitals() {
    const P = this.player, inv = this.inv, st = inv.stats, used = usedSlots(inv);
    const set = (id, v) => { const el = $(id); if (el.textContent !== v) el.textContent = v; };
    set('invLv', `Level ${inv.level}`); set('invXpN', `${inv.xp} / ${inv.xpNext}`); $('invXp').style.width = `${(inv.xp / inv.xpNext) * 100}%`;
    set('invHpN', `${Math.ceil(P.hp)} / ${P.maxHp}`); $('invHp').style.width = `${(P.hp / P.maxHp) * 100}%`;
    set('invStN', `${Math.ceil(P.stamina)} / ${P.maxStamina}`); $('invSt').style.width = `${(P.stamina / P.maxStamina) * 100}%`;
    set('invAtk', `${st.atk}`); set('invDef', `${st.def}`); set('invMon', inv.mon.toLocaleString()); set('invBag', `${used} / ${inv.slots.length}`);
    $('invBagBox').classList.toggle('full', used >= inv.slots.length);
  }
  renderWorn() {
    for (const b of $('invWorn').children) {
      const id = this.inv.equip[b.dataset.k], img = b.querySelector('img');
      b.classList.toggle('bare', !id); b.title = id ? ITEMS[id].name : 'Nothing worn';
      if (id) this.setIcon(img, id); else { img.classList.remove('in'); img.removeAttribute('src'); delete img.dataset.ic; }
    }
  }

  // ---------------------------------------------------------------- the item's sheet
  /** ▲ better, ▼ worse: the arrow says which, the sign says which way the number went (a cheaper dash charge is better). */
  cmp(now, was, upBetter = 1, text = n => n) {
    if (was == null || Math.abs(now - was) < 1e-3) return '<td></td>';
    const d = now - was, good = d * upBetter > 0;
    return `<td class="${good ? 'up' : 'down'}">${good ? '▲' : '▼'} ${d > 0 ? '+' : '−'}${text(Math.abs(d))}</td>`;
  }
  weaponRows(c) {
    const id = c.id, it = ITEMS[id], s = classOf(id), wid = this.inv.equip.weapon, on = !c.worn && ITEMS[wid] ? classOf(wid) : null, onI = on ? ITEMS[wid] : null;
    const max = weaponMaxDurability(id), left = this.combat.getWeaponDurability(id), maxOn = on ? weaponMaxDurability(wid) : null;
    let dur = '<td></td>';
    if (on && max !== maxOn) dur = !Number.isFinite(max) ? '<td class="up">▲</td>' : !Number.isFinite(maxOn) ? '<td class="down">▼</td>' : this.cmp(max, maxOn);
    return statRow('Damage', it.dmg, this.cmp(it.dmg, onI?.dmg))
      + statRow('Speed', pct(s.speed), this.cmp(s.speed, on?.speed, 1, pct))
      + statRow('Reach', `${s.reach.toFixed(1)} m`, this.cmp(s.reach, on?.reach, 1, n => n.toFixed(1)))
      + (s.bow ? '' : statRow('Dash charge', `${dashCost(s, 0)}-${dashCost(s, 1)} stamina`, on && !on.bow ? this.cmp(dashCost(s, 1), dashCost(on, 1), -1) : '<td></td>')) // (what Combat spends; swings are free)
      + statRow('Stagger', s.poise, this.cmp(s.poise, on?.poise))
      + statRow('Critical', `${pct(s.crit)} × ${s.critMul}`, this.cmp(s.crit, on?.crit, 1, pct))
      + statRow('Durability', Number.isFinite(max) ? `${left} / ${max}` : 'never breaks', dur)
      + (s.bow ? statRow('Draw', `${s.bow.draw} s`, this.cmp(s.bow.draw, on?.bow?.draw, -1, n => n.toFixed(2))) + statRow('Arrow speed', `${s.bow.speed} m/s`, this.cmp(s.bow.speed, on?.bow?.speed)) + statRow('Arrows', this.inv.count('arrows')) : '');
  }
  armourRows(c) {
    const it = ITEMS[c.id], on = c.worn ? null : ITEMS[this.inv.equip[it.type]] ?? { def: 0, regen: 0, stamRegen: 0 };
    const total = this.inv.stats.def, after = total + (it.def || 0) - (on?.def || 0);
    return statRow('Defence', it.def || 0, this.cmp(it.def || 0, on?.def))
      + (it.regen || on?.regen ? statRow('Health a second', `+${it.regen || 0}`, this.cmp(it.regen || 0, on?.regen)) : '')
      + (it.stamRegen || on?.stamRegen ? statRow('Stamina a second', `+${it.stamRegen || 0}`, this.cmp(it.stamRegen || 0, on?.stamRegen)) : '')
      + statRow('Armour total', on ? `${total} → ${after}` : total, on ? this.cmp(after, total) : '<td></td>');
  }
  foodRows(it, n) {
    const P = this.player, heal = it.heal > 5000 ? 'all your health' : it.heal ? `${it.heal} health` : 'nothing, eaten raw', b = it.buff && BUFF_INFO[it.buff.kind];
    const row = (a, v) => `<tr><th>${a}</th><td colspan="2">${v}</td></tr>`;
    return row('Restores', heal) + (b ? row('Effect', `${b.name} for ${clock(it.buff.secs)}`) : '')
      + (it.effect && !it.buff ? row('In a pot', `carries ${BUFF_INFO[it.effect]?.name ?? it.effect}`) : '')
      + (it.tags?.length ? row('Kind', it.tags.map(t => KIND[t] ?? t).join(', ')) : '')
      + row('You are at', `${Math.ceil(P.hp)} / ${P.maxHp} health`) + row('Carried', `× ${n}`);
  }
  renderCard() {
    const el = $('invCard'), c = this.cells[this.cur];
    if (!c) { el.innerHTML = `<div class="cdNone"><h3>${TABS[this.tab].long}</h3><p>${TABS[this.tab].none}</p></div>`; return; }
    const it = ITEMS[c.id], R = RARITY[it.rarity], s = it.type === 'weapon' ? classOf(c.id) : null;
    const kind = s ? `${s.name} · ${s.hands === 2 ? 'Two-handed' : 'One-handed'}` : it.type === 'head' ? 'Headgear' : it.type === 'body' ? 'Body armour' : it.type === 'arms' ? 'Arm guards' : it.type === 'legs' ? 'Legs and feet' : it.type === 'charm' ? 'Charm'
      : it.type === 'food' ? (it.ingredient ? 'Ingredient' : 'Food') : it.type === 'ammo' ? 'Arrows for a bow' : KEY_ITEMS.has(c.id) ? 'Key item' : it.type === 'tool' ? 'Tool' : 'Material';
    const onId = slotOf(it) && !c.worn ? this.inv.equip[slotOf(it)] : null;
    const state = c.worn === 'weapon' ? 'In your hand' : c.worn ? 'Worn now' : onId ? `Against your ${ITEMS[onId].name}` : slotOf(it) ? 'Nothing worn here' : '';
    const rows = s ? this.weaponRows(c) : WEAR.includes(it.type) ? this.armourRows(c) : it.type === 'food' ? this.foodRows(it, c.n) : `<tr><th>Carried</th><td colspan="2">× ${c.n}</td></tr>`;
    el.innerHTML = `<div class="cdHead"><span class="cdIc"><img class="ic" alt="" draggable="false"/></span><div><h3 class="${it.name.length > 22 ? 'long' : ''}">${it.name}</h3><div class="cdKind">${kind}</div></div></div>
      <div class="cdMark"><span class="cdStamp r-${it.rarity}">${R.name}</span>${state ? `<span class="cdState${c.worn ? ' on' : ''}">${state}</span>` : ''}</div>
      <table class="cdStats">${rows}</table>
      ${s?.chop ? '<p class="trait">Fells a tree in a few blows (any other blade takes about three times as many).</p>' : ''}${it.use === 'campfire' ? `<p class="trait">${this.keyOf('camp', 'KeyB')}: build a campfire, out in the world.</p>` : ''}${s?.trait ? `<p class="trait">${TRAITS[s.trait.id](s.trait)}</p>` : ''}
      <p class="desc">${it.desc ?? ''}</p><img class="ic cdWash" alt="" draggable="false"/>`;
    for (const img of el.querySelectorAll('img')) this.setIcon(img, c.id);
  }

  // ---------------------------------------------------------------- moving about
  columns() { return getComputedStyle($('invGrid')).gridTemplateColumns.split(' ').length || 1; }
  setCur(k, scroll = true) {
    const old = this.pool[this.cur];
    old?.classList.remove('cur'); old?.removeAttribute('aria-selected');
    this.cur = k; const el = this.pool[k];
    el?.classList.add('cur'); el?.setAttribute('aria-selected', 'true');
    if (scroll) el?.scrollIntoView({ block: 'nearest' });
    this.memo[TABS[this.tab].id] = this.cells[k]?.key;
    this.tryAt = performance.now(); this.renderCard();
  }
  move(dx, dy) {
    const n = this.cells.length; if (!n) { if (dx) this.page(dx); return; }
    const cols = this.columns(), c = this.cur;
    if (dx) {
      const col = c % cols, t = c + dx;
      if ((dx < 0 && col === 0) || (dx > 0 && (col === cols - 1 || t >= n))) { this.page(dx, Math.floor(c / cols)); return; } // over the edge: the next category, on the same row
      this.setCur(t);
    } else {
      let t = c + dy * cols;
      if (t < 0) return;
      if (t >= n) { if (Math.floor((n - 1) / cols) === Math.floor(c / cols)) return; t = n - 1; }
      this.setCur(t);
    }
    this.blip(1500, 1300, 0.012);
  }
  page(d, row = -1) { this.goTab((this.tab + d + TABS.length) % TABS.length, row, d); }
  goTab(t, row = -1, from = 0) {
    this.closeMenu(); this.queue.length = 0; // (what is on show first)
    if (t !== this.tab) this.blip(680, 920);
    this.pool[this.cur]?.classList.remove('cur'); this.pool[this.cur]?.removeAttribute('aria-selected');
    this.tab = t; this.cells = []; this.cur = 0; $('invGrid').scrollTop = 0;
    this.render();
    if (row >= 0 && this.cells.length) { // came over the edge: to the near side of the same row
      const cols = this.columns(), start = Math.min(row * cols, Math.floor((this.cells.length - 1) / cols) * cols);
      this.setCur(from > 0 ? start : Math.min(start + cols - 1, this.cells.length - 1));
    } else this.pool[this.cur]?.scrollIntoView({ block: 'nearest' });
  }
  nextSort() {
    const i = SORTS.findIndex(s => s[0] === this.sort); this.sort = SORTS[(i + 1) % SORTS.length][0];
    try { localStorage.setItem('veil.invSort', this.sort); } catch { /* storage blocked: for this session */ }
    this.blip(900, 1100); this.pool[this.cur]?.classList.remove('cur'); this.hints(); this.render();
  }
  onKey(e) {
    const P = this.player;
    if (P.typing || !this.enabled) return;
    if (e.code === 'KeyE') { if (!e.repeat && (this.open || !P.uiOpen)) { e.preventDefault(); this.toggle(!this.open); } return; }
    if (!this.open) return;
    if (e.code === 'Escape') { if (!e.repeat) { if (this.menu) this.closeMenu(); else this.toggle(false); } return; }
    if (this.menu) { this.menuKey(e); return; }
    const c = e.code;
    if (c === 'ArrowLeft' || c === 'KeyA') this.move(-1, 0);
    else if (c === 'ArrowRight' || c === 'KeyD') this.move(1, 0);
    else if (c === 'ArrowUp' || c === 'KeyW') this.move(0, -1);
    else if (c === 'ArrowDown' || c === 'KeyS') this.move(0, 1);
    else if (c === 'KeyQ' || c === 'PageUp') this.page(-1);
    else if (c === 'KeyR' || c === 'PageDown') this.page(1);
    else if (c === 'Tab') this.page(e.shiftKey ? -1 : 1);
    else if (c.startsWith('Digit') && +c[5] >= 1 && +c[5] <= TABS.length) this.goTab(+c[5] - 1);
    else if ((c === 'Enter' || c === 'Space' || c === 'KeyF') && !e.repeat) this.openMenu();
    else if (c === 'KeyX' && !e.repeat) this.nextSort();
    else if (c === 'KeyZ') this.spin = -1;
    else if (c === 'KeyC') this.spin = 1;
    else return;
    e.preventDefault();
  }

  // ---------------------------------------------------------------- doing things
  /** Why this food should not be eaten now, or ''. */
  noEat(it) {
    if (it.buff) return '';
    if (!it.heal) return 'Better in a pot';
    return this.player.hp >= this.player.maxHp ? 'Health is full' : '';
  }
  rowsFor(c) {
    const it = ITEMS[c.id], rows = [];
    if (c.worn) rows.push(c.worn === 'weapon' ? { label: 'Unequip', off: 'Always a weapon in hand' } : { label: 'Unequip', run: () => this.takeOff(c.worn) });
    else {
      if (it.type === 'food') rows.push({ label: 'Eat', off: this.noEat(it), run: () => this.primary() });
      else if (slotOf(it)) rows.push({ label: 'Equip', run: () => this.primary() });
      else if (it.use === 'campfire') rows.push({ label: 'Build a campfire', run: () => this.primary() });
      rows.push({ label: 'Drop', max: c.n, n: 1, run: r => this.drop(r.n) });
    }
    rows.push({ label: 'Back', run: () => {} });
    return rows;
  }
  openMenu() {
    const c = this.cells[this.cur]; if (!c) return;
    const rows = this.rowsFor(c), first = rows.findIndex(r => !r.off);
    this.menu = { rows, at: first }; // (Back is always there and never off)
    this.blip(760, 900); this.renderMenu(); this.hints();
    this.tryAt = performance.now();
  }
  closeMenu() { if (!this.menu) return; this.menu = null; $('invMenu').classList.remove('show'); this.hints(); }
  renderMenu() {
    const m = this.menu, el = $('invMenu'), cell = this.pool[this.cur];
    el.innerHTML = m.rows.map((r, i) => `<div class="mi${i === m.at ? ' cur' : ''}${r.off ? ' off' : ''}" data-i="${i}" role="menuitem"><span>${r.label}</span>${r.off ? `<small>${r.off}</small>` : ''}${r.max > 1
      ? `<span class="cnt"><button type="button" data-do="-">−</button><b>${r.n}</b><small>of ${r.max}</small><button type="button" data-do="+">+</button><button type="button" data-do="all">All</button></span>` : ''}</div>`).join('');
    el.classList.add('show');
    const a = cell.getBoundingClientRect(), b = el.getBoundingClientRect(), gap = 6;
    let x = a.right + gap, y = a.top;
    if (x + b.width > innerWidth - 4) x = a.left - gap - b.width;
    if (y + b.height > innerHeight - 4) y = innerHeight - 4 - b.height;
    el.style.left = `${Math.max(4, x)}px`; el.style.top = `${Math.max(4, y)}px`;
  }
  menuStep(d) {
    const r = this.menu?.rows.find(q => q.max > 1); if (!r) return;
    r.n = d === 'all' ? r.max : Math.max(1, Math.min(r.max, r.n + (d === '+' ? 1 : -1)));
    this.renderMenu();
  }
  menuKey(e) {
    const m = this.menu, c = e.code, n = m.rows.length;
    if (c === 'ArrowUp' || c === 'KeyW' || c === 'ArrowDown' || c === 'KeyS') {
      const d = c === 'ArrowUp' || c === 'KeyW' ? -1 : 1;
      let t = m.at; do { t = (t + d + n) % n; } while (m.rows[t].off && t !== m.at);
      m.at = t; this.blip(1500, 1300, 0.012); this.renderMenu();
    } else if (c === 'ArrowLeft' || c === 'KeyA' || c === 'ArrowRight' || c === 'KeyD') {
      const r = m.rows[m.at];
      if (r.max > 1) { r.n = Math.max(1, Math.min(r.max, r.n + (c === 'ArrowRight' || c === 'KeyD' ? 1 : -1) * (e.shiftKey ? 10 : 1))); this.renderMenu(); }
    } else if ((c === 'Enter' || c === 'Space' || c === 'KeyF') && !e.repeat) this.menuPick();
    else return;
    e.preventDefault();
  }
  menuPick() {
    const r = this.menu.rows[this.menu.at]; if (r.off) { this.note(r.off, true); return; }
    this.closeMenu(); r.run(r);
  }
  /** The cell's first action: equip, or eat. */
  primary() {
    const c = this.cells[this.cur]; if (!c || c.worn) return;
    const it = ITEMS[c.id], slot = slotOf(it);
    if (it.use) { this.toggle(false); this.onUse?.(c.id); return; } // (world/Campfires.ts: the ghost in front of him, out in the world)
    if (it.type === 'food') {
      const no = this.noEat(it); if (no) { this.note(`${it.name}: ${no.toLowerCase()}`, true); this.blip(240, 180, 0.05); return; }
      const hp = this.player.hp;
      if (this.combat.use(c.i)) { this.note(`${it.name}: ${[this.player.hp > hp ? `+${Math.round(this.player.hp - hp)} health` : '', it.buff ? `${BUFF_INFO[it.buff.kind].name} for ${clock(it.buff.secs)}` : ''].filter(Boolean).join(', ')}`); this.blip(420, 640, 0.06); }
    } else if (slot) {
      this.cells[this.cur] = { ...c, key: `w:${slot}` }; // (the cursor follows the item onto the worn cell)
      if (this.inv.equipAt(c.i)) { this.combat.sfx?.pickup?.(); this.note(`${slot === 'weapon' ? 'In hand' : 'Worn'}: ${it.name}`); }
    }
  }
  takeOff(slot) {
    const inv = this.inv, id = inv.equip[slot]; if (!id) return;
    if (!inv.slots.includes(null)) { this.note(`The bag is full: no room to take off the ${ITEMS[id].name}`, true); this.blip(240, 180, 0.05); return; }
    inv.unequip(slot); this.combat.sfx?.pickup?.(); this.note(`Taken off: ${ITEMS[id].name}`);
  }
  /** Drop: it lands a step in front of you and F picks it up again (world/GroundItems.ts, given as onDrop by main.ts). */
  drop(k) {
    const c = this.cells[this.cur], s = c && this.inv.slots[c.i]; if (!s || s.id !== c.id) return;
    const n = Math.min(k, s.n), it = ITEMS[c.id];
    if (!this.onDrop?.(s.id, n)) return;
    this.inv.removeAt(c.i, n); this.note(`Dropped: ${it.name}${n > 1 ? ` × ${n}` : ''}. It stays where it falls.`);
  }
}
