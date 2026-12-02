import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { MOBS } from './data/mobs.js';
import { ITEMS, RARITY } from './data/items.js';
import { Mob } from './world/Mobs.js';
import { BUILD, material } from './world/Flora.js';
import { buildProp } from './world/Places.js';
import { makeClouds } from './world/Land.js';
import { makeNightSky } from './world/NightSky.js';
import { makeWanderer, animateWanderer, loadRig, HUMANS } from './player/Player.js';
import { itemModel } from './ui/InventoryUI.js';
import { loadManifest, preload, prefabParts } from './world/Assets.js';

// gallery.html: a 3D render of every object in the game (characters, creatures, weapons, armour,
// items, buildings, nature) and the sky at five times of day. Click a card to orbit it.
const $ = id => document.getElementById(id);
const timeU = { value: 0 };
const SECTIONS = [
  ['Characters', [
    ['The Wanderer (you)', 'The scanned Ronin decimated, repainted after the concept art and rigged in Blender; clothes in the wind', () => makeWanderer('#8a2a2a', { weapon: 'hinoko', head: null, body: 'travel_robe', drawn: true }, { model: 'wayfarer' })],
    ['The samurai', 'Google Flow + Triverse model, rigged in Blender (the earlier player model)', () => makeWanderer('#8a2a2a', { weapon: 'hinoko', head: null, body: 'travel_robe', drawn: true }, { model: 'hero' })],
    ['The Ronin', 'Scanned high-detail model (the wayfarer is made from it)', () => makeWanderer('#8a2a2a', { weapon: 'hinoko', head: null, body: 'travel_robe', drawn: true }, { model: 'ronin' })],
    ['Wanderer (other gear)', 'Straw kasa, travelling robe, Hinoko katana', () => makeWanderer('#8a2a2a', { weapon: 'hinoko', head: 'straw_kasa', body: 'travel_robe', drawn: true })],
    ['Master Hayame', 'Swordmistress of the Ember Dojo', () => makeWanderer('#7a7a82', { weapon: null, head: null, body: 'travel_robe' }, { model: 'hayame' })],
    ['Farmer', 'Townsfolk', () => makeWanderer('#5a3a2a', { weapon: null, head: null, body: 'travel_robe' }, { model: 'farmer' })],
    ['Merchant', 'Keeps the town shops', () => makeWanderer('#5a3a2a', { weapon: null, head: null, body: 'travel_robe' }, { model: 'merchant' })],
    ['Monk', 'Townsfolk', () => makeWanderer('#5a3a2a', { weapon: null, head: null, body: 'travel_robe' }, { model: 'monk' })],
    ['Fisher', 'Townsfolk', () => makeWanderer('#5a3a2a', { weapon: null, head: null, body: 'travel_robe' }, { model: 'fisher' })],
    ['Armoured samurai', 'Crested kabuto, Ō-yoroi, Temple Nodachi', () => makeWanderer('#2a2a30', { weapon: 'temple_nodachi', head: 'kabuto', body: 'o_yoroi', drawn: true })],
    ['Ashigaru', 'Jingasa, lacquered dō, tachi', () => makeWanderer('#3a4a5a', { weapon: 'ronin_tachi', head: 'jingasa', body: 'ashigaru_do', drawn: true })],
    ['Villager', 'Townsfolk of Somnia', () => makeWanderer('#5a3a2a', { weapon: null, head: 'hachimaki', body: 'travel_robe' })],
  ]],
  ['Creatures & Wardens', Object.values(MOBS).map(d => [d.name, `Lv ${d.level} · ${d.behavior === 'warden' ? 'Warden (boss)' : d.behavior}`, () => {
    const m = new Mob(d, new THREE.Vector3(), 10, null, 7); m.label.visible = false; m.group.scale.setScalar(d.scale); return m.group;
  }])],
  ['Weapons', Object.values(ITEMS).filter(i => i.type === 'weapon').map(i => [i.name, `${RARITY[i.rarity].name} · ${i.cls} · ${i.dmg} dmg`, () => itemModel(i.id)])],
  ['Armour & charms', Object.values(ITEMS).filter(i => ['head', 'body', 'arms', 'legs', 'charm'].includes(i.type)).map(i => [i.name, RARITY[i.rarity].name, () => itemModel(i.id)])],
  ['Food & materials', Object.values(ITEMS).filter(i => ['food', 'material'].includes(i.type) && !i.base).map(i => [i.name, i.type, () => itemModel(i.id)])], // (no Lavish or effect helpings: they look like their dish)
  ['Buildings', [['Machiya house', 'Timber, plaster, kawara roof', 'house'], ['Two-storey house', 'Town houses', 'two'], ['Kura storehouse', 'Town houses', 'kura'], ['Pagoda', 'Centre of every town', 'pagoda'], ['Torii gate', 'Town gates and Warden arenas', 'torii'], ['Stone lantern (tōrō)', 'Glows at night', 'lantern'], ['Cherry tree', 'Town plazas', 'sakura']]
    .map(([n, s, k]) => [n, s, () => buildProp(k), k])],
  ['Nature', Object.keys(BUILD).map(k => [k[0].toUpperCase() + k.slice(1), 'flora / scatter', () => {
    const m = new THREE.InstancedMesh(BUILD[k](), material(k, timeU), 1); m.setMatrixAt(0, new THREE.Matrix4()); return m;
  }, k])],
];
// the rigged people stand in their idle pose, not the bind pose (two steps: the clips blend in over the first)
for (const e of SECTIONS[0][1]) { const make = e[2]; e[2] = () => { const m = make(); animateWanderer(m, 0, 0, false, null); animateWanderer(m, 1, 0, false, null); return m; }; }
const SKIES = [[6.2, 'Dawn'], [11, 'Midday'], [16.9, 'Golden hour'], [19.2, 'Dusk'], [0.5, 'Midnight (moonlit)']];

// ---------------------------------------------------------------- thumbnail renderer
const R = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.05; R.setPixelRatio(1);
const env = new THREE.PMREMGenerator(R).fromScene(new RoomEnvironment(), 0.04).texture;
function studio() {
  const s = new THREE.Scene(); s.environment = env;
  const key = new THREE.DirectionalLight('#fff0d8', 2.6); key.position.set(3, 5, 4);
  const rim = new THREE.DirectionalLight('#8ab0ff', 1.6); rim.position.set(-4, 3, -4);
  s.add(key, rim, new THREE.HemisphereLight('#dde4f0', '#3a3228', 0.6));
  return s;
}
const scene = studio(), cam = new THREE.PerspectiveCamera(30, 1, 0.01, 5000);
function frame(obj, c, box) {
  box ??= new THREE.Box3().setFromObject(obj);
  const ctr = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() * 0.5;
  const d = r / Math.sin(THREE.MathUtils.degToRad(c.fov / 2)) * 1.02;
  c.position.copy(ctr).add(new THREE.Vector3(0.75, 0.42, 1).normalize().multiplyScalar(d));
  c.near = d / 100; c.far = d * 10; c.updateProjectionMatrix(); c.lookAt(ctr);
  return ctr;
}
function unwrap(make) { const made = make(); return made.isObject3D ? { obj: made } : made; }
async function thumb(make) {
  const { obj, frame: f } = unwrap(make);
  await new Promise(r => setTimeout(r, 20)); // let cached AI models (GLB) swap in first
  scene.add(obj); obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  if (f === 'head') box.min.y = box.max.y - 0.6; else if (f === 'body') { box.min.y = 0.45; box.max.y = 1.85; }
  R.setSize(256, 256, false); R.setClearColor(0, 0);
  frame(obj, cam, box); R.render(scene, cam);
  const url = R.domElement.toDataURL('image/png');
  scene.remove(obj);
  return url;
}

// ---------------------------------------------------------------- sky renders (same lighting model as the game)
function skyShot(h) {
  const s = new THREE.Scene(), c = new THREE.PerspectiveCamera(62, 16 / 9, 1, 20000);
  const sky = new Sky(); sky.scale.setScalar(12000); s.add(sky);
  const night = makeNightSky(), clouds = makeClouds(); s.add(night, clouds);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(9000, 64), new THREE.MeshStandardMaterial({ color: '#8a7440', roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -2; s.add(ground);
  const elev = Math.sin(((h - 6) / 24) * Math.PI * 2) * 58, az = ((h / 24) * 360 - 30 + 360) % 360;
  const sun = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elev), THREE.MathUtils.degToRad(az));
  const moon = new THREE.Vector3(-sun.x, Math.abs(sun.y) * 0.7 + 0.45, -sun.z).normalize();
  const day = THREE.MathUtils.smoothstep(elev, -5, 10), golden = 1 - THREE.MathUtils.smoothstep(elev, 4, 35), nightK = 1 - day;
  const u = sky.material.uniforms;
  u.sunPosition.value.copy(sun); u.turbidity.value = 4; u.rayleigh.value = 1.3; u.mieCoefficient.value = 0.0025; u.mieDirectionalG.value = 0.76;
  const sunCol = new THREE.Color(1, 0.93 - golden * 0.28, 0.82 - golden * 0.5).multiplyScalar(day * 3.4);
  const amb = new THREE.Color(0.55, 0.62, 0.78).multiplyScalar(0.25 + 0.75 * day).lerp(new THREE.Color(0.22, 0.28, 0.46), nightK);
  const nu = night.material.uniforms; nu.uNight.value = THREE.MathUtils.smoothstep(nightK, 0.15, 0.9); nu.uMoonDir.value.copy(moon); nu.uTime.value = 3;
  const cu = clouds.material.uniforms; cu.uSunDir.value.copy(day > 0.5 ? sun : moon); cu.uSunCol.value.copy(sunCol).multiplyScalar(0.3 + 0.1 * golden).add(new THREE.Color('#a8bcff').multiplyScalar(0.2 * nightK)); cu.uAmb.value.copy(amb).multiplyScalar(1.1); cu.uTime.value = 40;
  const light = new THREE.DirectionalLight(day > 0.5 ? '#ffe2b0' : '#a8bcff', day > 0.5 ? 3.4 * day : 1.3); light.position.copy(day > 0.5 ? sun : moon); s.add(light, new THREE.HemisphereLight(amb, '#3a3020', 1));
  const look = day > 0.5 ? sun : moon;
  c.position.set(0, 2, 0); c.lookAt(look.x * 100, 22, look.z * 100);
  R.setSize(640, 360, false); R.setClearColor(0, 1);
  R.toneMappingExposure = 0.3 * day + 0.9 * nightK; R.render(s, c); R.toneMappingExposure = 1.05;
  return R.domElement.toDataURL('image/jpeg', 0.9);
}

// ---------------------------------------------------------------- page
const main = $('main');
function section(title, cls = '') {
  const h = document.createElement('h2'); h.textContent = title;
  const g = document.createElement('div'); g.className = `grid ${cls}`;
  main.append(h, g); return g;
}
function card(grid, name, sub, url, make) {
  const c = document.createElement('div'); c.className = 'card';
  const img = document.createElement('img'); img.src = url; img.alt = name;
  const cap = document.createElement('div'); cap.textContent = name;
  const sm = document.createElement('small'); sm.textContent = sub; cap.append(sm);
  c.append(img, cap);
  if (make) c.onclick = () => view(name, make);
  grid.append(c);
}
const next = () => new Promise(r => setTimeout(r, 0));
(async () => {
  let n = 0;
  await loadManifest();
  await loadRig(HUMANS); // every rigged human, the scanned Ronin too (the game itself leaves it out: Player.js loadRig)
  const [, , bGLB, fGLB] = await Promise.all(['weapons', 'mobs', 'buildings', 'flora'].map(preload));
  const ai = (pre, k, h) => { const pm = pre[k] && prefabParts(pre[k], h); if (!pm) return null; const g = new THREE.Group(); pm.parts.forEach(p => g.add(new THREE.Mesh(p.geometry, p.material))); return g; };
  for (const [title, list] of SECTIONS) for (const e of list) {
    const k = e[3]; if (!k) continue;
    const make = e[2]; e[2] = () => ai(title === 'Buildings' ? bGLB : fGLB, k, 6) || make();
  }
  const sky = section('The sky', 'sky');
  for (const [h, name] of SKIES) { card(sky, name, `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`, skyShot(h)); n++; await next(); }
  for (const [title, list] of SECTIONS) {
    const g = section(`${title} (${list.length})`);
    for (const [name, sub, make] of list) {
      try { card(g, name, sub, await thumb(make), make); n++; } catch (e) { console.warn(name, e); }
      $('status').textContent = `${n} renders…`;
      if (n % 4 === 0) await next();
    }
  }
  $('status').textContent = `${n} 3D renders`;
})();

// ---------------------------------------------------------------- interactive viewer
const VR = new THREE.WebGLRenderer({ canvas: $('vcanvas'), antialias: true, alpha: true });
VR.toneMapping = THREE.ACESFilmicToneMapping; VR.setPixelRatio(Math.min(devicePixelRatio, 2));
const vScene = studio(), vCam = new THREE.PerspectiveCamera(30, 1, 0.01, 5000), controls = new OrbitControls(vCam, VR.domElement);
controls.autoRotate = true; controls.autoRotateSpeed = 1.5; controls.enableDamping = true;
let vObj = null, open = false;
function view(name, make) {
  if (vObj) vScene.remove(vObj);
  vObj = unwrap(make).obj; vScene.add(vObj); vObj.updateMatrixWorld(true);
  controls.target.copy(frame(vObj, vCam)); controls.update();
  $('vname').textContent = name; $('viewer').classList.add('show'); open = true;
  const c = $('vcanvas'); VR.setSize(c.clientWidth, c.clientHeight, false);
  loop();
}
function close() { open = false; $('viewer').classList.remove('show'); }
$('viewer').addEventListener('click', e => { if (e.target.id === 'viewer') close(); });
addEventListener('keydown', e => { if (e.code === 'Escape') close(); });
function loop() { if (!open) return; requestAnimationFrame(loop); timeU.value = performance.now() / 1000; controls.update(); VR.render(vScene, vCam); }
