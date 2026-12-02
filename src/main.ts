import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { REGIONS, TOWNS, BOSS_SITES, SPAWN, WILD_HERDS, HAMLETS } from './data/world.js';
import { MOBS } from './data/mobs.js';
import { TITLE } from './data/story.js';
import { loadLand, Terrain, detailTextures, makeOcean, makeClouds, setCloudDetail, waterShader, setWaterLand, setWaterDetail, waterAt } from './world/Land.js';
import { Weather } from './world/Weather.js';
import { Climate } from './world/Climate.js';
import { Discovery } from './world/Discovery.js';
import { Cooking } from './ui/Cooking.js';
import { Buffs } from './player/Buffs.js';
import { LootFx } from './player/LootFx.js';
import { GroundItems } from './world/GroundItems.js';
import { Forage } from './world/Forage.js';
import { VR } from './vr/VR.js';
import { sheltered } from './data/discovery.js';
import { makeNightSky } from './world/NightSky.js';
import { Grass } from './world/Grass.js';
import { Flora, DRAWN_SOLID } from './world/Flora.js';
import { standingField } from './world/Solids.js';
import { buildPlaces } from './world/Places.js';
import { spawnMobs } from './world/Mobs.js';
import { loadManifest, preload, asset, assetFailed, assetFailures, onAssetFailure, loadTexture, loadTextureAsync, loadGLB, loadGLTF } from './world/Assets.js';
import { Player, loadRig, setCloak, makeWanderer, FOOT, STEP } from './player/Player.js';
import { GamepadController } from './player/Gamepad.js';
import { Inventory } from './player/Inventory.js';
import { Combat } from './player/Combat.js';
import { InventoryUI, setItemModels } from './ui/InventoryUI.js';
import { Story } from './story/Story.js';
import { Net } from './net/Net.js';
import { Post } from './render/Post.js';
import { hdrEnv, loadHDREnvironment } from './render/Environment.js';
import { GraphicsSettings, type GraphicsOptions } from './ui/GraphicsSettings.js';
import { updateCharacterLOD, setCharacterDetail } from './render/CharacterLOD.js';
import { setRimDetail, updateRim } from './render/Rim.js';
import { setClothDetail, WIND } from './render/Cloth.js';
import { MobLOD } from './world/MobLOD.js';
import { Deaths, useDeaths } from './world/MobDeath.js';
import { ArenaFx } from './world/ArenaFx.js';
import { SwimFx } from './world/SwimFx.js';
import { Duelist } from './world/Duelist.js';
import { Interiors } from './world/Interiors.js';
import { Journal } from './ui/Journal.js';
import { Settings, keyName, heardAs } from './ui/Settings.js';
import { Crafting } from './ui/Crafting.js';
import { Shop } from './ui/Shop.js';
import { FastTravel } from './world/FastTravel.js';
import { Horse, RemoteHorse } from './world/Horse.js';
import { makeBoats, type Boat } from './world/Boat.js';
import { buildRivers, type RiversHandle } from './world/Rivers.js';
import { buildAtmosphere, type AtmosphereHandle } from './world/Atmosphere.js';
import { Breakables } from './world/Breakables.js';
import { RIVERS } from './data/lands.js';
import { riverLine } from './world/riverCourse.js';
import { mixer } from './audio/Mixer.js';
import { Music } from './audio/Music.js';
import { Ambience } from './audio/Ambience.js';
import { sounds } from './audio/Sounds.js';
import { GROUND, footstep, horse as horseVoice, type Surface } from './audio/Foley.js';
import { inTown } from './player/Combat.js';
import { HorseUI } from './ui/HorseUI.js';
import { WorldMap, MAP_WORLD } from './ui/WorldMap.js';
import { Fishing } from './world/Fishing.js';
import { SideQuests } from './story/SideQuests.js';
import { Chapters } from './story/Chapters.js';
import { Pale } from './render/Pale.js';
import { sites } from './data/discovery.js';
import { ChemistryEngine } from './world/Chemistry.js';
import { Woodcutting } from './world/Woodcutting.js';
import { Campfires } from './world/Campfires.js';
import { RuneSystem, type RuneKind } from './player/Runes.js';
import { Interact, type Target } from './world/Interact.js';

declare global { interface Window { __veil: any } } // debug / play-test handle, see the end of this file
// accessibility / key bindings first: its key-remapping listener must run before every other key handler (ui/Settings.ts)
const settings = new Settings();
const START = SPAWN!; // data/world.js marks exactly one town as the start

/** DOM lookup for the fixed HUD elements declared in index.html (they always exist, so the result is non-null). */
const $ = (id: string): any => document.getElementById(id);
const store = { get: (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* blocked */ } } };
let loadT0 = performance.now(), loadStep = '';
const setLoad = (msg: string, k?: number) => { if (loadStep) console.log(`load: ${loadStep} ${Math.round(performance.now() - loadT0)} ms`); loadStep = msg; loadT0 = performance.now(); $('loadMsg').textContent = msg; if (k != null) $('loadBar').style.width = `${Math.round(k * 100)}%`; };
const nextFrame = () => new Promise(r => setTimeout(r, 16)); // lets the loading bar paint; not tied to rAF, which pauses in background tabs
document.querySelectorAll('.logo').forEach(e => { e.textContent = TITLE.name; });
$('title').querySelector('.sub').textContent = TITLE.sub;

// ------------------------------------------------------------------ renderer / scene
const canvas: HTMLCanvasElement = $('view');
// antialias covers the default framebuffer (the final post blit, and the headset's in VR); the 3D scene's own anti-aliasing
// is the graphics preset's (FXAA or MSAA in render/Post.ts)
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// The sun's shadow map is a depth texture (PCF compares against it), but three also gives it a colour target and
// writes it in the shadow pass. Nothing reads that colour: masked off, the pass costs half (2.5 ms of an Iris Xe's
// frame in a town, 1.5 ms on the plains) and the shadows are the same to the pixel.
{
  const sm = renderer.shadowMap, color = renderer.state.buffers.color, draw = sm.render.bind(sm);
  sm.render = (...a: Parameters<typeof draw>) => {
    if (sm.type === THREE.VSMShadowMap) { draw(...a); return; } // (VSM keeps its moments in the colour)
    color.setMask(false); color.setLocked(true);
    try { draw(...a); } finally { color.setLocked(false); color.setMask(true); }
  };
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.3, 16000);
const post = new Post(renderer, scene, camera);
// VR (vr/VR.ts): in a headset the scene is drawn directly (no post chain) on the headset's own frame clock
const vr = new VR(renderer, scene, camera, { player: () => state.player, combat: () => state.combat, land: () => state.land, started: () => !!state.started,
  fogColor: () => post.u.uFogCol.value,
  begin: () => { if (state.started || !state.invUI) return; $('playBtn').click(); setTimeout(() => dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true })), 400); }, // (Escape skips the prologue)
  onStart: () => renderer.setAnimationLoop((t: number) => frame(t)),
  onEnd: () => { renderer.setAnimationLoop(null); camera.fov = 58; camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); gfx.applyNow(); requestAnimationFrame(frame); } });

const sky = new Sky(); sky.scale.setScalar(12000); scene.add(sky);
const nightSky = makeNightSky(); scene.add(nightSky);
const clouds = makeClouds(); scene.add(clouds);
const sun = new THREE.DirectionalLight('#ffe2b0', 3); // the sun by day, the moon by night
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 800 });
sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.5;
const hemi = new THREE.HemisphereLight('#c8d8f0', '#5a4a30', 0.8);
scene.add(sun, sun.target, hemi);
const ocean = makeOcean(); scene.add(ocean);
const weather = new Weather(scene); // clouds, snow (world/Weather.ts)
const swimFx = new SwimFx(scene, waterAt); // rings, the wake and drops round a swimmer (world/SwimFx.ts)
let climate: Climate | null = null; // the heat, cold, sand, ash and mist of each land (world/Climate.ts; made with the land in build())
// sound: a generated score per region + combat drums, and the ambience / footsteps (src/audio). Browsers only allow audio
// after a click or key, so the shared context resumes on the first one
const music = new Music(), ambience = new Ambience();
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => mixer()?.resume());
let dayK = 1; // 0 night .. 1 day (applyTime)

// ------------------------------------------------------------------ graphics presets (ui/GraphicsSettings.ts)
// The preset (auto-picked from the GPU on first run, O to change) sets render scale, MSAA, bloom, SSAO and the
// shadow-map size; dynamic resolution then trims the render scale to hold the target frame rate.
const oceanFull = ocean.material as THREE.MeshPhysicalMaterial;
let grassSys: { setAmount(amount: number): void } | null = null; // (world/Grass.js, once built)
let oceanSimple: THREE.MeshStandardMaterial | null = null; // no clearcoat / physical layers: several ms cheaper on iGPUs
/** Systems that follow the preset's world detail (GraphicsOptions.detail), added by build() as they are made. */
const detailSys: { setDetail(d: number): void }[] = [weather, swimFx];
function applyGraphics(o: GraphicsOptions, pixelRatio: number) {
  const sea = ocean as THREE.Mesh; // makeOcean() is typed with its physical material
  if (o.water === 'simple') {
    if (!oceanSimple) waterShader(oceanSimple = new THREE.MeshStandardMaterial({ color: oceanFull.color, roughness: 0.1, metalness: 0,
      transparent: true, opacity: oceanFull.opacity, normalMap: oceanFull.normalMap, normalScale: oceanFull.normalScale }));
    sea.material = oceanSimple;
  } else sea.material = oceanFull;
  setCloudDetail(clouds, o.detail ?? 1); setWaterDetail(o.detail ?? 1); setRimDetail(o.detail ?? 1); setClothDetail(o.detail ?? 1); for (const s of detailSys) s.setDetail(o.detail ?? 1); // (shore foam, rim light, ground relief, wind)
  setCharacterDetail(o.characters);
  grassSys?.setAmount(o.grass ?? 0.75);
  renderer.setPixelRatio(pixelRatio); renderer.setSize(innerWidth, innerHeight);
  post.setOptions({ msaa: o.msaa, bloom: o.bloom, ssao: o.ssao, bloomStrength: o.bloomStrength, ssaoRadius: o.ssaoRadius, detail: o.detail ?? 1 }); post.setSize(innerWidth, innerHeight);
  sun.castShadow = o.shadows > 0; shadowEvery = (o.detail ?? 1) < 2 ? 2 : 1;
  if (o.shadows > 0 && sun.shadow.mapSize.x !== o.shadows) { sun.shadow.mapSize.set(o.shadows, o.shadows); sun.shadow.map?.dispose(); sun.shadow.map = null; }
}
// Below High the sun's shadow map is drawn every other frame: a shadow one frame late cannot be seen, and in a town the
// pass is 3 ms of the GPU's frame and 2.5 ms of the CPU's.
let shadowEvery = 1, shadowN = 0;
renderer.shadowMap.autoUpdate = false;
const gfx = new GraphicsSettings(renderer, applyGraphics);
gfx.onScale = s => post.setScale(s);
// settings panel (P, or the title screen button): freezes the player and frees the mouse while open
settings.mount();
settings.onToggle = (open: boolean) => {
  const P = state.player; if (!P) return;
  P.uiOpen = open; P.keys.clear();
  if (open) document.exitPointerLock?.(); else if (state.started) (canvas.requestPointerLock?.() as Promise<void> | undefined)?.catch?.(() => {});
};
$('settingsBtn').addEventListener('click', () => settings.toggle(true));
// the controls hint follows the key bindings
settings.subscribe(() => {
  const k = (id: string) => keyName(settings.codeOf(id)), move = ['forward', 'left', 'back', 'right'].map(k).join('');
  $('title').querySelector('.keys').innerHTML = `${move} move · ${k('sprint')} sprint · ${k('jump')} jump (press <b>${k('jump')}</b> in mid-air: Bamboo Wind Glider — soar over fires for updrafts!) · <b>Ctrl</b> stealth crouch (Sneakstrike behind unaware foes) · <b>Tab / Middle click</b> ZL Target Lock-On · Mouse look · <b>Left click</b> slash combo · <b>Hold left click</b> dash attack (stamina) · <b>Right click</b> heavy (mid-combo: finisher) · <b>With a bow, hold either button</b> to draw, let go to shoot (in mid-air: Bullet-Time!) · <b>Attack while sprinting</b> running slash · <b>Attack in the air</b> plunge · ${k('roll')} dodge (+ A/D sidestep, + S backflip; last-moment dodge: Ghost Cuts!) · ${k('parry')} parry · ${k('draw')} draw / sheathe · ${k('eat')} eat · ${k('inventory')} inventory · <b>${k('interact')}</b> interact · ${k('map')} map · ${k('journal')} journal · ${k('craft')} crafting · ${k('camp')} campfire · ${k('whistle')} call horse · ${k('mount')} mount · Walk into a wall to climb · ${k('rune')} rune · ${k('graphics')} graphics · ${k('settings')} settings`;
});
const mobLOD = new MobLOD();
// grass density stays its own (reload-time) setting; with none saved it follows the preset (Low -> Grass: Low)
gfx.mountPanel(document.body);
gfx.onAutoLower = (what: string) => hud.toast(`Graphics: ${what} for smoother play (O to change)`, '#e8d8b0');
gfx.applyNow();

// ------------------------------------------------------------------ HUD (used by combat + story)
let toastTimer = 0, bannerTimer = 0, tipTimer = 0, bossName: string | null = null, bossF = -1, bossFill: HTMLElement | null = null;
/** Quest objective shown in the HUD (see Story.objective()); p is an optional [x, z] world marker. */
interface Quest { title: string; text: string; p?: [number, number] | null }
const hud = {
  fxLayer: $('fx'),
  toast(text: string, color = '#fff') { const el = $('toast'); el.textContent = text; el.style.color = color; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 1800); },
  loot(text: string, color: string) {
    const d = document.createElement('div'); d.textContent = text; d.style.color = color; $('loot').prepend(d);
    while ($('loot').children.length > 7) $('loot').lastChild.remove();
    setTimeout(() => d.classList.add('old'), 3500); setTimeout(() => d.remove(), 5000);
  },
  banner(h: string, sub: string) { const el = $('banner'); el.querySelector('h2').textContent = h; el.querySelector('p').textContent = sub; el.classList.add('show'); clearTimeout(bannerTimer); bannerTimer = setTimeout(() => el.classList.remove('show'), 4200); },
  boss(name: string | null, f: number) { // (every frame: the page is only touched when something has changed)
    if (name !== bossName) { bossName = name; const el = $('bossBar'); el.classList.toggle('show', !!name); if (name) { el.querySelector('span').textContent = name; bossF = -1; } }
    if (name && f !== bossF) { bossF = f; bossFill ??= $('bossBar').querySelector('i'); bossFill!.style.width = `${f * 100}%`; }
  },
  hurt() { const el = $('hurtFlash'); el.classList.remove('on'); void el.offsetWidth; el.classList.add('on'); },
  death(by?: string) { $('death').querySelector('p').textContent = by ? `Slain by ${by}` : ''; $('death').classList.add('show'); },
  respawned(town: string) { $('death').classList.remove('show'); hud.toast(`You wake in ${town}`, '#e8c26a'); },
  quest(q: Quest) { state.quest = q; $('questTitle').textContent = q.title; $('questText').textContent = q.text; },
  /**
   * A first-time tip, once per save (story.tips, saved with the bag): how to dodge and parry when a blade is first drawn,
   * how to shoot when a bow is first taken up. The keys are as bound now; it stays TIP_S s, then fades.
   */
  tip(kind: 'fight' | 'bow') {
    const S = state.inv?.story; if (!S || !state.started) return; // (not at load: a bow worn in the save is taken up before the title)
    const seen = (S.tips ??= {}) as Record<string, number>; if (seen[kind]) return;
    seen[kind] = 1; state.inv.save();
    const k = (id: string) => `<kbd>${keyName(settings.codeOf(id))}</kbd>`;
    $('tip').innerHTML = kind === 'fight'
      ? `<b>Blade drawn</b>${k('roll')} dodge · ${k('back')}+${k('roll')} backflip, attack as you land to leap in · ${k('parry')} parry just before a blow lands · attack right after a dodge to counter · hold attack to charge a dash (stamina) · all moves: ${k('settings')}`
      : `<b>Bow</b>hold attack to draw, let go to shoot · ${k('roll')} dodges as with a blade · arrows at any market stall`;
    $('tip').classList.add('show'); clearTimeout(tipTimer); tipTimer = setTimeout(() => $('tip').classList.remove('show'), TIP_S * 1000);
  },
};
const TIP_S = 9;
const ROCK_CELL = 0.08; // m: the grid of a rock's drawn solid (world/Solids.ts)

// ------------------------------------------------------------------ world build
/**
 * Everything the game loop works on. World systems are created in build() and are only read after it has
 * finished, so they are typed as always present; they stay `any` until their modules are converted to TypeScript.
 */
interface VeilState {
  land: any; terrain: any; grass: any; flora: any; places: any; mobs: any; player: any; net: any; inv: any; story: any; combat: any; invUI: any; interiors: any; journal: any; travel: any; crafting: any; shop: any; horse: any; horses: any[]; discovery: any;
  chemistry: ChemistryEngine | null; runes: RuneSystem | null;
  glowMats: { mat: THREE.MeshStandardMaterial; day: number; night: number }[];
  region: any; started: boolean; hourOverride: number | null; quest: Quest | null;
}
const state: VeilState = { land: null, terrain: null, grass: null, flora: null, places: null, mobs: null, player: null, net: null, inv: null, story: null, combat: null, invUI: null, interiors: null, journal: null, travel: null, crafting: null, shop: null, horse: null, horses: [], discovery: null,
  chemistry: null, runes: null,
  glowMats: [], region: null, started: false, hourOverride: null, quest: null };
const timeU = { value: 0 };

// ------------------------------------------------------------------ asset failure notice (loading + title screens)
/** Show / refresh the small non-fatal "some assets failed" notice while loading and on the title (hidden once playing). */
function assetNotice() {
  const el = $('assetNote'), n = assetFailures.length;
  el.classList.toggle('show', n > 0 && !state.started);
  if (!n) return;
  el.textContent = `Some assets failed to load — using placeholders (${n})`;
  el.title = assetFailures.map(f => `${f.kind}: ${f.path}`).join('\n');
}
onAssetFailure(assetNotice);
/** build() failed with nothing left to fall back to (e.g. the terrain bake): say so on the loading screen instead of hanging. */
function loadFailed(e: unknown): false {
  console.error('Veilspire failed to load', e);
  const m = $('loadMsg'); m.textContent = 'The world failed to load — see the browser console (F12), then reload'; m.classList.add('error');
  return false;
}

// Every awaited load below is guarded: a failed asset is logged (console.error, naming it) and replaced by its
// procedural version / placeholder, so only a failed terrain bake stops the game (see loadFailed()).
const _gp = { x: 0, z: 0 };
/** The ground at a place, for the sound of feet, hooves and falls there (the player's own comes from audio/Ambience.ts, by the same rules). */
function groundAt(x: number, z: number, y: number): Surface {
  const L = state.land, h = L.heightAt(x, z) as number, reg = L.regionAt(x, z)?.id;
  if (h < -0.15 && y < 0.3) return 'water'; // (wading)
  if (y - h > 0.35) return 'stone'; // up on a rock, a floor, a bridge
  _gp.x = x; _gp.z = z; if (inTown(_gp)) return 'stone';
  if (reg === 'dunes') return 'sand';
  if (reg === 'frost' || y > 330) return 'snow';
  return reg === 'caldera' || reg === 'ruins' || state.grass.bladesAt(x, z) < 0.15 ? 'dirt' : 'grass';
}

async function build() {
  void sounds().load(); // (the recorded sounds: fetched and decoded while the world is baked, audio/Sounds.ts)
  // baked HDR sky light (render/Environment.ts), loaded in parallel and never awaited (an optional asset must not hold up
  // the world); never rejects (null = failed). It lights the world until the first live-sky capture (refreshEnv), or
  // from whenever it arrives if that capture has already failed.
  void loadHDREnvironment(renderer, pmrem).then(tex => { if (tex && (!envRT || envMode === 'hdr')) useHDREnv(); });
  let manifest: Record<string, any> = {};
  try { manifest = await loadManifest(); } // resolves to {} itself on failure; guarded anyway
  catch (e) { assetFailed('manifest', 'assets/manifest.json', e, 'continuing without it'); }
  if (asset('art', 'title')) $('loading').style.background = `#0a0908 center / cover no-repeat url(${asset('art', 'title')})`;
  // models: one failing category never blocks the others (and each resolves with whatever did load)
  const loads = await Promise.allSettled([preload('buildings'), preload('flora'), loadRig(), preload('buildings_gen'), preload('buildings_lod'), preload('arenas')]);
  const [staticBuildingGLB, floraGLB, , genBuildingGLB, buildingLodGLB, arenaGLB] = loads.map((r, i) => {
    if (r.status === 'fulfilled') return r.value;
    assetFailed(['building models', 'flora models', 'character models', 'generated buildings', 'building LODs', 'arena models'][i], ['assets/buildings/', 'assets/flora/', 'assets/characters/', 'assets/buildings/gen/', 'assets/buildings/gen/', 'assets/arenas/'][i], r.reason, i === 3 ? 'using the static building models' : i === 4 ? 'drawing full buildings at every distance' : i === 5 ? 'the arenas without their landmarks' : 'using the procedural versions');
    return {};
  });
  // modular buildings (tools/generate_buildings.py, roadmap step 7) replace the static models they share a name with;
  // a generated file that failed to load leaves its static model in place
  const buildingGLB = { ...staticBuildingGLB, ...genBuildingGLB };
  setLoad('Dreaming the continent…', 0);
  try { state.land = await loadLand((k: number) => setLoad('Dreaming the continent…', k * 0.6)); }
  catch (e) { throw new Error('the terrain bake failed (src/world/Land.js loadLand) and the world cannot exist without it', { cause: e }); }
  setLoad('Raising terrain…', 0.62); await nextFrame();
  climate = new Climate(scene, state.land, { scene: post.overlay, uniforms: post.depthUniforms() }); detailSys.push(climate); climate.setDetail(gfx.opts.detail ?? 1);
  const details = detailTextures(manifest);
  state.terrain = new Terrain(state.land, details); scene.add(state.terrain.group);
  detailSys.push(state.terrain); state.terrain.setDetail(gfx.opts.detail ?? 1); // (relief in the soil up close)
  setWaterLand(state.land, details.ground); // (the water's depth from the height map, its foam from the soil noise)
  setLoad('Growing grass…', 0.7); await nextFrame();
  state.grass = new Grass(state.land, +store.get('veil.grass', '1'), gfx.opts.detail ?? 1); scene.add(state.grass.group);
  grassSys = state.grass; state.grass.setAmount(gfx.opts.grass ?? 0.75); // the preset's amount, at most the title screen's choice
  setLoad('Planting forests…', 0.75); await nextFrame();
  const floraLOD = await preload('flora_lod'); // decimated far versions (tools/blender/make_lod.py); missing ones: full model everywhere
  try { state.flora = new Flora(state.land, timeU, floraGLB, floraLOD); } // a model that loaded but can't be instanced: all-procedural flora
  catch (e) { assetFailed('flora models', 'assets/flora/', e, 'rebuilding with procedural flora'); state.flora = new Flora(state.land, timeU, {}); }
  try { state.flora.makeImpostors(renderer); } catch (e) { console.error('flora impostors failed: far trees keep their meshes', e); }
  scene.add(state.flora.group);
  detailSys.push(state.flora); state.flora.setDetail(gfx.opts.detail ?? 1); // (the trees in the wind)
  setLoad('Raising castles, pagodas and shrines…', 0.84); await nextFrame();
  try { state.places = buildPlaces(state.land, state.glowMats, buildingGLB, buildingLodGLB, arenaGLB); } // (arenaGLB: each Warden's landmark and rim, world/Arenas.js)
  catch (e) { assetFailed('building models', 'assets/buildings/', e, 'rebuilding with procedural buildings'); state.glowMats.length = 0; state.places = buildPlaces(state.land, state.glowMats, {}); }
  scene.add(state.places);
  if (state.places.userData.fireFx) scene.add(state.places.userData.fireFx); // the stone lanterns' flames and lights (world/Places.js lanternFires)
  // towns, arenas and forests never move: their matrices are computed once, not walked every frame
  for (const g of [...state.places.children, state.flora.group]) { g.traverse((o: THREE.Object3D) => { o.updateMatrix(); o.matrixAutoUpdate = false; }); g.updateMatrixWorld(true); }
  // trees and rocks are solid (rocks can be climbed): world/Flora.js records a circle per plant
  { // trunks are circles; rocks and ruins are solid as they are drawn near him (their circles had stood up to 2 m off the
    // stone, and the great gears had none): each its own field, made within 40 m of him, a few a frame, 64 at most
    const C = state.places.userData.colliders, fl = state.flora, boxes: Record<string, THREE.Box3> = {}, _c = new THREE.Vector3();
    for (const s of fl.solids ?? []) {
      const [x, z, r, top, noClimb, type, mm] = s, o = noClimb ? { noClimb: true } : {};
      if (!mm || !DRAWN_SOLID.has(type) || !fl.geos?.[type]) { s[7] = C.circle(x, z, r, top, o); continue; } // (kept: a felled tree's circle becomes its stump's, world/Woodcutting.ts)
      const parts = fl.geos[type].map((p: { geometry: THREE.BufferGeometry }) => p.geometry), e = mm.elements;
      const bb = boxes[type] ??= parts.reduce((b: THREE.Box3, g: THREE.BufferGeometry) => { g.computeBoundingBox(); return b.union(g.boundingBox!); }, new THREE.Box3());
      let reach = 0;
      for (let k = 0; k < 8; k++) { _c.set(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z).applyMatrix4(mm); reach = Math.max(reach, Math.hypot(_c.x - e[12], _c.z - e[14])); }
      const sh = C.lazy(x, e[13], z, reach, r, top, () => { const F = standingField(parts, e, ROCK_CELL, ROCK_CELL / 2); sh.top = sh.hit.top = e[13] + F.top; return F; }, o);
    }
  }
  // the Outer Lands' plants come and go with their cells (world/Flora.js makeOuter): trunks and rocks as circles
  state.flora.onSolid = (s: any[]) => { s[7] = state.places.userData.colliders.circle(s[0], s[1], s[2], s[3], s[4] ? { noClimb: true } : {}); };
  state.flora.offSolid = (s: any[]) => { if (s[7]) state.places.userData.colliders.remove(s[7]); };
  setLoad('Waking the creatures…', 0.94); await nextFrame();
  state.mobs = spawnMobs(state.land); scene.add(state.mobs.group);
  state.player = new Player(state.land, camera, canvas);
  state.player.swimFx = swimFx;
  state.player.colliders = state.places.userData.colliders;
  // what feet stand on (player/Player.js feetIK): the terrain, and floors, steps and tops a foot can step onto (as Player.land_)
  const solids = state.places.userData.colliders;
  Object.assign(FOOT, { land: state.land, floor: (x: number, z: number, y: number) => solids.floorAt(x, z, y, 0.55), view: camera.position });
  // footsteps as feet come down (Player.js STEP, a heel strike in the clip): his own on the ground under him
  // (audio/Ambience.ts), anyone else's (other players, townsfolk, duelists) placed where they walk
  STEP.on = (model: THREE.Object3D, _foot: number, speed: number) => {
    if (model === state.player?.model) { ambience.foot(speed); return; }
    const p = model.position; footstep(groundAt(p.x, p.z, p.y), speed, p, 0.75);
  };
  GROUND.at = groundAt;
  scene.add(state.player.model);
  // start in Emberhearth's plaza near Master Hayame
  state.player.spawn(START.p[0] + 4, START.p[1] - 26);
  state.player.camYaw = 0; state.player.facing = state.player.yaw = Math.PI;
  state.net = new Net(scene);
  state.inv = new Inventory();
  state.story = new Story({ scene, land: state.land, player: state.player, inv: state.inv, hud, getName: () => store.get('veil.name', 'Wanderer'), keyName: useKey });
  state.combat = new Combat({ scene, camera, player: state.player, inv: state.inv, mobs: state.mobs.mobs, net: state.net, hud, story: state.story, post });
  state.combat.grass = state.grass;
  state.chemistry = new ChemistryEngine(scene, state.land);
  state.runes = new RuneSystem(scene, state.land, state.chemistry);
  state.combat.chemistry = state.chemistry;
  state.chemistry.warn = (text: string) => hud.toast(text, '#ffe08a');
  state.combat.runes = state.runes;
  // Hook Cryonis ice pillars into world colliders so player can stand on and climb them
  {
    const baseResolve = solids.resolve.bind(solids);
    const baseFloorAt = solids.floorAt.bind(solids);
    const baseInside = solids.inside.bind(solids);
    const _cryoV = new THREE.Vector3();
    solids.resolve = (p: { x: number; y: number; z: number }, rad = 0.4, step?: number, slope?: number, tall?: number) => {
      const h = baseResolve(p, rad, step, slope, tall);
      _cryoV.set(p.x, p.y, p.z);
      const ch = state.runes?.resolveCryonisCollider(_cryoV, rad);
      if (ch) { p.x = _cryoV.x; p.z = _cryoV.z; }
      return ch ?? h;
    };
    solids.floorAt = (x: number, z: number, y: number, reach = 0.3, pad = 0.15) => {
      return Math.max(baseFloorAt(x, z, y, reach, pad), state.runes?.floorAtCryonis(x, z, y, reach) ?? -Infinity);
    };
    solids.inside = (x: number, y: number, z: number, pad = 0.25) => {
      if (baseInside(x, y, z, pad)) return true;
      for (const pil of state.runes?.cryonisPillars ?? []) {
        const hw = pil.halfWidth + pad;
        if (Math.abs(x - pil.pos.x) < hw && Math.abs(z - pil.pos.z) < hw && y <= pil.pos.y + pil.currentHeight) return true;
      }
      return false;
    };
  }
  detailSys.push(state.combat); state.combat.setDetail(gfx.opts.detail ?? 1); // (the dash charge's light)
  // how the slain fall and go (world/MobDeath.ts): the bodies kept, the look of each land, the crumble's flakes and motes
  deathFx = new Deaths({ scene, player: state.player, regionAt: (x: number, z: number) => state.land.regionAt(x, z), freed: () => state.inv.story.freed ?? [], ring: (p: THREE.Vector3, r: number) => state.combat.ring(p, r) });
  useDeaths(deathFx); detailSys.push(deathFx); deathFx.setDetail(gfx.opts.detail ?? 1);
  arenaFx = new ArenaFx(scene, BOSS_SITES, (x: number, z: number) => state.land.heightAt(x, z)); detailSys.push(arenaFx); arenaFx.setDetail(gfx.opts.detail ?? 1); // (pollen, embers, frost, petals... over each Warden's ground)
  state.player.hp = state.player.maxHp;
  state.invUI = new InventoryUI({ inv: state.inv, player: state.player, combat: state.combat, cloak: '#1c1a22', settings, net: state.net, post });
  // quest journal (J): objective, choices, completed objectives, map with quest pins (ui/Journal.ts, roadmap step 10)
  state.journal = new Journal({ story: state.story, player: state.player, side: () => side ? { done: side.done, list: side.lines(99) } : null, chapters: () => state.story.chapters ?? null, drawMap: (c: HTMLCanvasElement) => {
    const g = c.getContext('2d')!; g.drawImage(mapImg, 0, 0, c.width, c.height); if (worldMap) { g.drawImage(worldMap.fogCanvas(), 0, 0, c.width, c.height); worldMap.drawOverlay(g, c.width, 1.1); }
    drawMarkers(g, c.width, 1.1);
  } });
  // walk-in rooms inside the generated buildings: Interact at the door opens it, then walk in (world/Interiors.ts)
  const interiors = state.interiors = new Interiors({ world: scene, player: state.player, colliders: state.places.userData.colliders, land: state.land, toast: (t: string, c?: string) => hud.toast(t, c) }, state.places.userData.doors ?? []);
  await interiors.preload();
  // optional roadmap step 13: fast travel between discovered waypoints (click them on the M map) and crafting (K)
  const found = sites(state.land); // shrines are waypoints too, once reached
  state.travel = new FastTravel({ player: state.player, combat: state.combat, interiors: state.interiors, toast: (t: string, c?: string) => hud.toast(t, c),
    extra: found.shrines.map(sh => ({ id: sh.id, name: `Shrine (${REGIONS.find(r => r.id === sh.region)?.name ?? sh.region})`, p: [sh.x, sh.z] as [number, number], r: 12 })) });
  // the player's horse waits beside the start town's plaza (world/Horse.ts); H calls it, G mounts. Every stable hamlet
  // keeps a paddock of horses too: mount any of them and it becomes the horse you call
  const horseGLB = asset('mounts', 'horse') ? await loadGLB(asset('mounts', 'horse'), 'horse') : null;
  if (horseGLB) {
    const hw = { scene, land: state.land, colliders: state.places.userData.colliders, toast: (t: string, c?: string) => hud.toast(t, c), mountKey: () => keyName(settings.codeOf('mount')), useKey, hoof: () => ambience.hoof(),
      onTamed: (h: Horse) => { state.horse = h; h.owned = true; saveHorses(); setTimeout(() => horseUI?.name(h), 1200); } };
    state.horse = new Horse(horseGLB, hw, [START.p[0] + 16, START.p[1] + 12]); (state.horse as any).key = 'start'; state.horse.owned = true;
    state.horses = [state.horse];
    const COATS = ['#ffffff', '#b08a6a', '#6a5040', '#e8dcc8', '#4a3a32', '#c8b090'];
    for (const [i, s] of (state.places.userData.stables ?? []).entries())
      for (const [j, [x, z, ry]] of (s.horses ?? []).entries()) { const h = new Horse(horseGLB, hw, [x, z], ry, COATS[(i * 3 + j) % COATS.length]); (h as any).key = `${s.id}:${j}`; state.horses.push(h); }
    // wild herds (data/world.js WILD_HERDS): they graze and wander, bolt if you sprint at them; mount one to tame it
    const WILD_COATS = ['#d8b890', '#8a6a50', '#f0ece4', '#5a4538', '#b8a080', '#3a302c', '#c89a70'];
    for (const [hi, [hx, hz, count]] of WILD_HERDS.entries()) for (let j = 0; j < count; j++) {
      const a = j * 2.4 + hi, x = hx + Math.cos(a) * (4 + j * 3), z = hz + Math.sin(a) * (4 + j * 3);
      if (state.land.heightAt(x, z) < 1) continue;
      const h = new Horse(horseGLB, hw, [x, z], a * 3, WILD_COATS[(hi * 3 + j) % WILD_COATS.length]);
      h.wild = true; h.home = [hx, hz]; h.body.setTack(false); (h as any).key = `wild${hi}:${j}`; state.horses.push(h);
    }
    loadHorses();
    state.net.makeHorse = () => new RemoteHorse(horseGLB, scene);
  }
  // a rowing boat moored off each harbour (world/Boat.ts): Interact to get in
  boats = makeBoats(scene, { land: state.land, colliders: state.places.userData.colliders, toast: (t: string, c?: string) => hud.toast(t, c) });
  // flowing rivers, arched bridges, and snowy mountain frozen waterfalls (world/Rivers.ts)
  rivers = buildRivers(scene, state.land, state.places.userData.colliders);
  // living world atmosphere: dusk/night fireflies, drifting leaves/petals, town & camp smoke plumes, soaring birds
  atmosphere = buildAtmosphere(scene, state.land);
  state.crafting = new Crafting({ inv: state.inv, player: state.player, loot: (t: string, c: string) => hud.loot(t, c), toast: (t: string, c?: string) => hud.toast(t, c) });
  // market stalls: talk to a town's merchant to buy with mon / sell materials (ui/Shop.ts, data/shops.ts)
  state.shop = new Shop({ inv: state.inv, player: state.player, loot: (t: string, c: string) => hud.loot(t, c), toast: (t: string, c?: string) => hud.toast(t, c), keyName: () => useKey() });
  state.story.onShop = (town: string, name: string) => state.shop.show(town, name);
  // cooking pots, hidden chests, enemy camps, shrines and Kodama (world/Discovery.ts); dishes give buffs (player/Buffs.ts)
  state.player.buffs = new Buffs();
  // the drops and foods as 3D models (tools/blender/build_items.py): inventory icons and loot bursting out of monsters
  const itemGLBs = await preload('items');
  setItemModels(itemGLBs);
  lootFx = new LootFx(scene, state.land, state.player, () => state.combat.sfx.tone(0.08, 1200, 1600, 0.05)); // (chests and fish: straight into the bag)
  // a monster's drops, and whatever you drop from the bag, lie on the ground until Interact picks them up
  // (world/GroundItems.ts; saved as veil.ground.v1; world/Interact.ts chooses it, made at the end of build())
  ground = new GroundItems({ scene, camera, land: state.land, colliders: state.places.userData.colliders, player: state.player, inv: state.inv,
    loot: (t: string, c: string) => hud.loot(t, c), toast: (t: string, c?: string) => hud.toast(t, c),
    chime: () => state.combat.sfx.pickup(), thud: () => state.combat.sfx.tone(0.12, 260, 140, 0.1, 'triangle'),
    canAct: () => state.started && !state.player.typing && !state.story.dialog, keyName: useKey });
  state.combat.ground = ground; state.invUI.onDrop = (id: string, n: number) => ground!.drop(id, n);
  // BotW destructible wooden crates, oak barrels & clay pots (shatter into 3D splinters + burst real loot!)
  breakables = new Breakables({ scene, land: state.land, burst: (at, drops, sp) => ground?.burst(at, drops, sp) });
  state.combat.breakables = breakables;
  // Seed smashable supply crates, barrels & ceramic pots just outside Emberhearth's northern gate & Y-crossroads
  {
    const spots: [number, number, 'crate' | 'barrel' | 'pot', string, number][] = [
      [START.p[0] + 12, START.p[1] - 124, 'crate', 'crate', 1.25],     // (92, 296) right outside northern gate road
      [START.p[0] + 13.4, START.p[1] - 124.6, 'barrel', 'barrel', 1.15],
      [START.p[0] + 11.2, START.p[1] - 125.4, 'pot', 'ceramic_pot', 1.25],
      [START.p[0] + 15, START.p[1] - 172, 'crate', 'crate', 1.25],     // (95, 248) Goldenreach Plains Y-crossroads
      [START.p[0] + 16.3, START.p[1] - 172.8, 'barrel', 'barrel', 1.15],
      [START.p[0] + 14.2, START.p[1] - 173.4, 'pot', 'ceramic_pot', 1.25],
    ];
    for (const [bx, bz, bkind, pid, scMul] of spots) {
      const url = asset('props', pid);
      if (!url) continue;
      void loadGLB(url, `breakable "${pid}"`).then((sc: THREE.Object3D | null) => {
        if (!sc) return;
        const m = sc.clone(true), by = state.land.heightAt(bx, bz);
        m.position.set(bx, by, bz); m.rotation.y = (bx * 1.7 + bz) % 6.28; m.scale.setScalar(scMul);
        scene.add(m);
        breakables?.register(bkind, m, bx, by, bz, bkind === 'pot' ? 0.68 : 0.88);
      });
    }
  }
  const cooking = new Cooking({ inv: state.inv, player: state.player, loot: (t: string, c: string) => hud.loot(t, c), toast: (t: string, c?: string) => hud.toast(t, c),
    icon: (id: string) => state.invUI.icon(id), keyName: () => useKey() });
  state.discovery = new Discovery({ scene, land: state.land, player: state.player, inv: state.inv, mobs: state.mobs.mobs, colliders: state.places.userData.colliders,
    cook: () => cooking.show(), stats: () => state.combat.applyStats(), toast: (t: string, c?: string) => hud.toast(t, c), loot: (t: string, c: string) => hud.loot(t, c),
    banner: (h: string, s: string) => hud.banner(h, s), sfx: state.combat.sfx, drops: (at: THREE.Vector3, ids: string[]) => lootFx?.spawn(at, ids), breakables });
  // BotW Thermal Updraft Chemistry: soaring with the Bamboo Wind Glider over lit campfires, enemy camp hearths, or the volcanic caldera lifts you skyward!
  const campCenters = found.camps.map(c => [c.x, c.z] as [number, number]);
  state.player.updraftAt = (x: number, y: number, z: number) => {
    let lift = 0;
    if (camp?.spots) for (const s of camp.spots) {
      if (!s.on) continue;
      const d = Math.hypot(x - s.x, z - s.z);
      if (d < 5.5 && y >= s.y - 0.5 && y < s.y + 22) lift = Math.max(lift, (1 - d / 5.5) * (1 - (y - s.y) / 24));
    }
    for (let i = 0; i < campCenters.length; i++) {
      const [cx, cz] = campCenters[i], d = Math.hypot(x - cx, z - cz);
      if (d < 5.0) {
        const cy = state.land.heightAt(cx, cz);
        if (y >= cy - 0.5 && y < cy + 20) lift = Math.max(lift, (1 - d / 5.0) * (1 - (y - cy) / 22));
      }
    }
    if (state.land.regionAt(x, z)?.id === 'caldera') lift = Math.max(lift, 0.42);
    return lift;
  };
  // stables (world/Places.js): a stablehand at each brings your horse there, rested
  for (const s of state.places.userData.stables ?? []) {
    const [x, z] = s.hand;
    const m = makeWanderer('#5a4a2a', { weapon: null, head: 'hachimaki', body: 'travel_robe' } as any, { model: 'farmer' });
    state.story.addNpc(`stable:${s.id}`, 'Stablehand', x, z, m, '#d8a05a', null, 'farmer');
  }
  // horse names, bond and the stable register (ui/HorseUI.ts)
  horseUI = new HorseUI({ player: state.player, horses: () => state.horses, current: () => state.horse, save: saveHorses, toast: (t: string, c?: string) => hud.toast(t, c),
    bringOut: (h: Horse, id: string) => {
      const s = state.places.userData.stables.find((q: any) => q.id === id); if (!s) return;
      if (state.player.mount) { hud.toast('Get off your horse first', '#e0a060'); return; }
      state.horse = h; h.toStable(s.x, s.z, s.ry); saveHorses();
      hud.toast(`${h.name ?? 'Your horse'} is saddled and rested, waiting by the stable.`, '#e8d8b0');
    } });
  // townsfolk requests: "!" over their heads, Interact to hear them (story/SideQuests.ts)
  const levelUp = () => { const P = state.player; state.combat.sfx.level(); state.combat.applyStats(); state.combat.scaleMobs(); P.hp = P.maxHp; P.stamina = P.maxStamina; hud.banner(`Level ${state.inv.level}`, `Max stamina ${P.maxStamina}.`); };
  side = new SideQuests({ inv: state.inv, npcs: () => state.story.npcs, camps: found.camps,
    campCleared: (id: string) => state.mobs.mobs.filter((m: any) => m.camp === id).every((m: any) => m.dead),
    worldDay: () => Math.floor((16.9 + (clockT(state.net.time()) / (DAY_MINUTES * 60)) * 24) / 24),
    loot: (t: string, c: string) => hud.loot(t, c), banner: (h: string, sub: string) => hud.banner(h, sub), levelUp });
  state.story.side = side;
  side.refresh(questMark);
  // townsfolk walk to work, stroll, go home at night; merchants close their stalls (story/Routines.ts)
  state.story.startRoutines({ doors: state.places.userData.doors ?? [], colliders: state.places.userData.colliders, hour: () => hourNow(state.net.time()) });
  // the story chapter by chapter: a person in a town, a task, the Warden, the way back, Ren and Hayame's letters
  // (story/Chapters.ts, data/chapters.ts; after the townsfolk, so the chapter people stand clear of their routines)
  state.story.chapters = new Chapters({ story: state.story, scene, land: state.land, player: state.player, inv: state.inv, hud, mobs: state.mobs, combat: state.combat,
    colliders: state.places.userData.colliders, addUse: (u, clear) => state.discovery.addUse(u, clear), clear: (x, z, r) => state.discovery.addClear(x, z, r), solids: () => state.flora.solids ?? [], hour: () => hourNow(state.net.time()), getName: () => store.get('veil.name', 'Wanderer'),
    waitUntil, canWait: () => !state.net.online, doors: () => state.places.userData.doors ?? [], // (dusk at the shore and the Spire gate; Sumi's inn window)
    levelUp, burst: (at, drops) => { if (ground) ground.burst(at, drops, 1); else for (const [id, n] of drops) state.inv.add(id, n); }, mark: questMark, keyName: useKey });
  pale = new Pale(state.land, () => state.inv.story.freed); // the washed-out land round bound Wardens (render/Pale.ts)
  pale.attachEcology(scene);
  state.story.onStable = (id: string) => {
    const s = state.places.userData.stables.find((q: any) => q.id === id);
    if (s) horseUI!.stable(id, (HAMLETS.find(h => h.id === id)?.name ?? 'Stable').replace(/ stables$/, ' Stables'));
  };
  // fishing: Interact at the water's edge with a rod (world/Fishing.ts)
  fishing = new Fishing({ scene, land: state.land, player: state.player, inv: state.inv, combat: state.combat, hour: () => hourNow(state.net.time()),
    toast: (t: string, c?: string) => hud.toast(t, c), loot: (t: string, c: string) => hud.loot(t, c), drops: (at: THREE.Vector3, ids: string[]) => lootFx?.spawn(at, ids),
    keyCode: () => heardAs('interact') });
  // plants to gather all over the continent: herbs, roots, mushrooms, berries, fruit trees (world/Forage.ts; saved as
  // veil.forage.v1; gathered with Interact)
  forage = new Forage({ scene, land: state.land, colliders: state.places.userData.colliders, player: state.player, inv: state.inv, leaves: state.flora.leafMaterial(),
    loot: (t: string, c: string) => hud.loot(t, c), toast: (t: string, c?: string) => hud.toast(t, c), sfx: state.combat.sfx,
    drops: (at: THREE.Vector3, ids: string[]) => lootFx?.spawn(at, ids),
    canAct: () => state.started && !state.story.dialog });
  // felling trees for their wood: swings landing on a trunk (world/Woodcutting.ts; saved as veil.trees.v1)
  state.combat.wood = wood = new Woodcutting({ land: state.land, solids: state.flora.solids ?? [], fruit: forage.spots, player: state.player, combat: state.combat, ground,
    flora: state.flora, toast: (t: string, c?: string) => hud.toast(t, c) });
  state.flora.onCell = (solids: any[], on: boolean) => wood?.track(solids, on); // (the Outer Lands' trees as their cells come and go)
  // a bundle of wood set down and lit: cook, rest, warm up (world/Campfires.ts; saved as veil.camp.v1)
  camp = new Campfires({ scene, land: state.land, colliders: state.places.userData.colliders, player: state.player, inv: state.inv, combat: state.combat, chemistry: state.chemistry, discovery: state.discovery,
    model: (itemGLBs as Record<string, THREE.Object3D>).campfire ?? null, bundle: (itemGLBs as Record<string, THREE.Object3D>).wood_bundle ?? null, weather: () => weather, indoors: () => !!state.interiors?.room,
    shifted: () => clockShift, hourS: (DAY_MINUTES * 60) / 24, hour: () => hourNow(state.net.time()), waitUntil, canWait: () => !state.net.online, cook: () => cooking.show(),
    toast: (t: string, c?: string) => hud.toast(t, c), keyName: (id: string) => keyName(settings.codeOf(id)) });
  detailSys.push(camp); camp.setDetail(gfx.opts.detail ?? 1); // (Low: no embers or smoke)
  state.invUI.onUse = () => camp!.begin();
  { const t0 = performance.now(); buildMaps(); console.info(`map drawn in ${Math.round(performance.now() - t0)} ms`); }
  // the M map: fog of war, pins, zoom / pan, found shrines and camps (ui/WorldMap.ts)
  const S = state.inv.story;
  worldMap = new WorldMap({ canvas: $('fullmap'), story: S, save: () => state.inv.save(),
    drawBase: (g, size, zoom) => { g.drawImage(mapImg, 0, 0, size, size); drawRoads(g, size, zoom); },
    drawMarks: (g, size, k) => drawMarkers(g, size, k, true),
    pick: (x, z, r) => { const n = state.travel?.pick(x, z, r); if (n && state.travel.travel(n.id)) { $('mapOverlay').classList.remove('show'); (canvas.requestPointerLock?.() as Promise<void> | undefined)?.catch?.(() => {}); } },
    sites: [...found.shrines.map(sh => ({ id: sh.id, x: sh.x, z: sh.z, kind: 'shrine' as const, done: () => (S.shrines ?? []).includes(sh.id) })),
      ...found.camps.map(c => ({ id: c.id, x: c.x, z: c.z, kind: 'camp' as const, done: () => (S.chests ?? []).includes(`${c.id}_chest`) }))] });
  if (worldMap.progress === 0) for (const n of state.travel.nodes) if (state.travel.known(n.id)) worldMap.reveal(n.p[0], n.p[1], 300); // places you knew before the fog
  makeInteract();
  console.log(`world: ${state.flora.count} flora instances, ${state.mobs.mobs.length} mobs`);
}

/**
 * Build the shaders while the loading screen is still up. Every material in the world is compiled, the driver linking
 * them side by side (KHR_parallel_shader_compile); then one real frame of the title view is drawn, with bloom on, the
 * blade's and the loot's effects shown and the sun's shadow reaching over the whole world. That frame builds what only
 * a draw builds: the shadow pass's depth shaders, the post chain's, ANGLE's per-draw variants. Then the inventory's
 * preview is drawn once. A shader compiled when its material first came into view stalled that frame for 50-600 ms, a
 * set of them for seconds. Never throws: whatever is left compiles on first use.
 */
async function warmShaders() {
  setLoad('Preparing shaders…', 1); await nextFrame();
  const rt = renderer.getRenderTarget(), bloom = post.bloom.enabled, sc = sun.shadow.camera, box = [sc.left, sc.right, sc.top, sc.bottom, sc.far];
  const undo: (() => void)[] = [];
  try {
    // every kind of monster, once: their models (shaders, buffers, textures) are ready before you first meet one
    await Promise.all(state.mobs.mobs.map((m: any) => m.modelReady));
    const seen = new Set<string>(), reps = state.mobs.mobs.filter((m: any) => !seen.has(m.def.id) && seen.add(m.def.id)), culled: THREE.Object3D[] = [];
    for (const m of reps) m.measureDeath?.(); // (each kind's lying pose, once: world/Mobs.js; else the first kill of a kind measures it)
    // a slain duelist's crumble: its body is a copy made in a story scene (world/Duelist.js), so one of each look stands in the compile
    camera.getWorldDirection(_wv); const at = camera.position.clone().addScaledVector(_wv, 8);
    const duelists = (['choir', 'ren'] as const).map((look, i) => { const d: any = new Duelist((MOBS as any)[look === 'ren' ? 'ren_asagiri' : 'choir_acolyte'], at, state.land, 99990 + i, look); d.group.traverse((o: THREE.Object3D) => { o.frustumCulled = false; }); scene.add(d.group); d.measureDeath(); return d; }); // (and how each lies)
    undo.push(() => { for (const d of duelists) d.group.removeFromParent(); });
    for (const m of reps) m.model.traverse((o: THREE.Object3D) => { if (o.frustumCulled) { o.frustumCulled = false; culled.push(o); } });
    mobLOD.pin = new Set(reps);
    undo.push(() => { mobLOD.pin = null; for (const o of culled) o.frustumCulled = true; });
    state.places.userData.showAll = true; undo.push(() => { state.places.userData.showAll = false; }); // (every Warden arena drawn, however far: its pieces' shadow shaders too)
    undo.push(state.interiors.showFx(), state.discovery.showFx(), forage?.showFx() ?? (() => {}), state.flora.showFx(), weather.showFx(), climate?.showFx() ?? (() => {}), swimFx.showFx()); // (snow, sand, ash, breath, the water round a swimmer)
    renderer.setRenderTarget(post.sceneRT); // (the scene is drawn into the post chain's HDR target: linear, no tone mapping)
    const items = ground?.showItems(), ready = renderer.compileAsync(scene, camera);
    renderer.setRenderTarget(rt);
    await ready;
    items?.();
    undo.push(state.combat.showFx(), ground?.showFx() ?? (() => {}), camp?.showFx() ?? (() => {}), deathFx?.showFx() ?? (() => {}), arenaFx?.showFx() ?? (() => {}));
    Object.assign(sc, { left: -2500, right: 2500, top: 2500, bottom: -2500, far: 3000 }); sc.updateProjectionMatrix();
    post.bloom.enabled = true; frame(performance.now(), true); // (bloom: a perfect parry turns it on even on presets without it: CombatFx.ts)
    post.sync(); // (waits until it is drawn)
    state.invUI?.warm();
  } catch (e) { console.error('shader warm-up failed (main.ts warmShaders): shaders compile on first use instead', e); }
  finally {
    for (const u of undo) u();
    [sc.left, sc.right, sc.top, sc.bottom, sc.far] = box; sc.updateProjectionMatrix();
    post.bloom.enabled = bloom; renderer.setRenderTarget(rt);
  }
  setLoad('Ready', 1);
}

// ------------------------------------------------------------------ your horse, saved (veil.horses)
// Which horse is yours (by key: 'start', '<stable id>:<n>', 'wild<herd>:<n>'), where it stands, its stamina, and every
// wild horse you have tamed (they stay tame and saddled). Saved on mount / dismount / taming and every few seconds.
function saveHorses() {
  const H = state.horse as any; if (!H) return;
  const tamed = state.horses.filter((h: any) => String(h.key).startsWith('wild') && !h.wild).map((h: any) => h.key);
  const info: Record<string, { name: string | null; bond: number }> = {}; // every horse you own: its name and bond (ui/HorseUI.ts)
  for (const h of state.horses as any[]) if (h.owned) info[h.key] = { name: h.name, bond: +h.bond.toFixed(3) };
  store.set('veil.horses', JSON.stringify({ mine: H.key, x: H.pos.x, z: H.pos.z, yaw: H.yaw, stamina: H.stamina, tamed, info }));
}
function loadHorses() {
  let d: any; try { d = JSON.parse(store.get('veil.horses', 'null')); } catch { return; }
  if (!d) return;
  for (const h of state.horses as any[]) {
    if (d.tamed?.includes(h.key)) { h.wild = false; h.home = null; h.body.setTack(true); h.owned = true; }
    const i = d.info?.[h.key]; if (i) { h.owned = true; h.name = i.name ?? null; h.bond = Math.min(5, Math.max(0, +i.bond || 0)); h.applyBond(); }
  }
  const mine = (state.horses as any[]).find(h => h.key === d.mine);
  if (!mine) return;
  state.horse = mine; mine.wild = false; mine.home = null; mine.body.setTack(true); mine.owned = true;
  if (Number.isFinite(d.x) && Number.isFinite(d.z)) { mine.pos.set(d.x, state.land.heightAt(d.x, d.z), d.z); mine.yaw = d.yaw ?? 0; }
  if (Number.isFinite(d.stamina)) mine.stamina = d.stamina;
}
let horseSaveT = 0;
let horseUI: HorseUI | null = null;
let worldMap: WorldMap | null = null;
let fishing: Fishing | null = null;
let side: SideQuests | null = null, sideT = 0;
let pale: Pale | null = null;
/** "!" / "?" floating over a townsperson with a request (story/SideQuests.ts). */
function questMark(text: string, color: string) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!; g.font = 'bold 54px Georgia, serif'; g.textAlign = 'center';
  g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(text, 32, 52); g.fillStyle = color; g.fillText(text, 32, 52);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, transparent: true })); sp.scale.setScalar(0.55); sp.position.y = 2.85;
  return sp;
}
let lootFx: LootFx | null = null;
let deathFx: Deaths | null = null;
let arenaFx: ArenaFx | null = null; // the air of the Warden arenas (world/ArenaFx.ts)
const _wv = new THREE.Vector3();
let ground: GroundItems | null = null;
let forage: Forage | null = null;
let wood: Woodcutting | null = null;
let camp: Campfires | null = null;
const gamepad = new GamepadController((m, c) => hud.toast(m, c));
const NO_CLEARS: [number, number, number][] = [];
const disarm = () => state.combat.setDrawn(false); // (a lightning strike knocks the blade back into its sheath: world/Chemistry.ts)
const RUNE_NAME: Record<RuneKind, string> = { magnesis: 'Lodestone', stasis: 'Stillness', cryonis: 'Ice Pillar', bomb_sphere: 'Round Charge', bomb_cube: 'Square Charge' };
/** What the rune key says when its rune has nothing to act on (the charges always throw or burst). */
const RUNE_MISS: Record<RuneKind, string> = { magnesis: 'Lodestone: aim at something iron (a crate, a boulder)', stasis: 'Stillness: aim at a foe or a crate', cryonis: 'Ice Pillar: aim at water', bomb_sphere: 'Round Charge', bomb_cube: 'Square Charge' };
const CLOTH_WIND: Record<string, number> = { clear: 3, cloudy: 4, snow: 5, blizzard: 11 }; // m/s by the weather (world/Weather.ts sky)
const _grey = new THREE.Color(), FOG_DENSITY = 0.00045, AIR = 0.0002, FALLOFF = 0.012; // (Post.ts default fog density, aerial perspective per metre, fog thinning with height)
const _haze = new THREE.Color(), _lightK = new THREE.Color(), _frostRim = new THREE.Color();
/** What world/Climate.ts is told each frame (filled in, not built). */
const climateIn = { x: 0, z: 0, alt: 0, hour: 12, day: 1, sky: 'clear', room: false, model: null as THREE.Object3D | null, facing: 0, speed: 0, light: new THREE.Color() };
/** Out of the sun under a tree's crown (world/Flora.js solids: x, z, trunk radius, top, -, kind): in the heat, shade cools. */
const CROWN: Record<string, number> = { umbrella: 4.2, autumn: 3.4, pine: 2.4, snowpine: 2.4, willow: 3.6, palm: 2.8, glowtree: 2.9 }; // (world/Trees.ts crownR, a little in)
let shadeT = 0, shaded = false, groundSnow = 0;
function inShade(x: number, z: number) {
  for (const s of state.flora.solids ?? []) { const r = CROWN[s[5]]; if (r && (s[0] - x) ** 2 + (s[1] - z) ** 2 < r * r) return true; }
  return false;
}
/**
 * The weather's and the land's climate in the light (after applyTime, every frame): grey skies dim the sun and grey the
 * fog; the heat brightens the sun, hazes the distance gold, pales the sky and warms the grade, and the air shimmers
 * far off (render/Post.ts uHeat); the caldera's ash reddens the sun and browns the air; the cold turns the air blue-white
 * and the grade cool and grey; snow fills the air at any height, and a blizzard closes the view to a white-out; the
 * marshes and woods lie in mist at dawn. The cloth's wind follows the weather and the gusts (render/Cloth.ts).
 */
function applyClimate(dt: number, cam: THREE.Vector3) {
  const o = weather.overcast, C = climate!, day = dayK, U = post.u;
  const heat = C.heat, dry = heat * (1 - C.ash), ash = C.ash, cold = C.cold, mist = C.mist;
  const snowy = Math.min(1, weather.snowfall * cold * 1.8), white = weather.gale * cold; // (snow falls only where it is cold)
  sun.intensity *= (1 - 0.75 * o) * (1 + 0.15 * dry) * (1 - 0.3 * ash) * (1 - 0.6 * white);
  sun.color.lerp(_haze.setRGB(1, 0.62, 0.42), ash * 0.35); // (applyTime sets both afresh each frame)
  hemi.intensity = hemi.intensity * (1 - 0.3 * o) * (1 + 0.12 * dry) + weather.flash * 2.2;
  renderer.toneMappingExposure *= (1 - 0.3 * o + weather.flash * 0.25) * (1 + 0.07 * dry * day);
  if (envMode === 'hdr') scene.environmentIntensity *= 1 - 0.6 * o; // (applyTime resets it each frame in this mode)
  const su = sky.material.uniforms; su.turbidity.value += 8 * dry + 5 * ash + 3 * snowy; su.mieCoefficient.value *= 1 + 1.6 * dry + ash; // (a pale, glaring sky in the heat)
  const fogC = U.uFogCol.value as THREE.Color, airC = U.uAirCol.value as THREE.Color;
  fogC.lerp(_grey.setRGB(0.52, 0.55, 0.6).multiplyScalar(0.3 + 0.7 * day), o * 0.7); airC.lerp(_grey, o * 0.7);
  _haze.setRGB(1, 0.82, 0.58).multiplyScalar(0.3 + 0.7 * day); fogC.lerp(_haze, dry * 0.6); airC.lerp(_haze, dry * 0.6); // a gold heat haze
  _haze.setRGB(0.5, 0.35, 0.28).multiplyScalar(0.35 + 0.65 * day); fogC.lerp(_haze, ash * 0.7); airC.lerp(_haze, ash * 0.6); // brown-red ash
  _haze.setRGB(0.82, 0.88, 0.96).multiplyScalar(0.25 + 0.75 * day); fogC.lerp(_haze, cold * (0.3 + 0.65 * Math.max(snowy, white))); airC.lerp(_haze, cold * 0.35); // cold blue-white
  _haze.setRGB(0.82, 0.84, 0.86).multiplyScalar(0.35 + 0.65 * day); fogC.lerp(_haze, mist * 0.6); // dawn mist
  // the fog thins with height (Post.ts): mist lies low; snow fills the air at any height. The air round you is set by
  // what it is like where you stand: its density at the camera's height
  const fall = FALLOFF * (1 + 2 * mist) * (1 - 0.9 * snowy) * (1 - 0.6 * ash), shown = Math.min(fall, 1 / 45);
  const near = state.interiors?.room ? 0 : Math.max(snowy * 0.0016 + white * 0.011, mist * 0.0035, ash * 0.0009); // (not in a room: its walls keep the snow and mist out)
  U.uFalloff.value = fall;
  U.uDensity.value = Math.max(FOG_DENSITY * weather.fog * (1 + 2.5 * dry) * (1 + 2 * ash), near * Math.exp(Math.max(0, cam.y) * shown));
  U.uAir.value = AIR * (0.6 + 0.4 * weather.fog) * (1 + 1.6 * dry); U.uSunCol.value.multiplyScalar((1 - 0.8 * o) * (1 - 0.7 * white));
  U.uWhite.value = state.interiors?.room ? 0 : Math.max(white * 0.95, mist * 0.25, snowy * 0.3);
  U.uHeat.value = state.interiors?.room ? 0 : heat * (0.35 + 0.65 * day);
  // fresh snow settles on the ground round you while it snows (over a minute or so) and melts away slowly after
  // and in a cold land (the Frostveil Peaks) snow lies on its ledges and gentle ground all the time, not only above 330 m:
  // most of the peaks stand 0-300 m high, so they had been grey rock and pale grass at -11 °C, with snow underfoot by its sound
  groundSnow += (snowy - groundSnow) * Math.min(1, dt / (snowy > groundSnow ? 40 : 150)); state.terrain.snowLine.value = 330 - 170 * groundSnow - 260 * cold;
  const G = U.uGrade.value as THREE.Vector4; G.z = 0.03 + 0.07 * dry + 0.05 * ash - 0.05 * cold; G.y *= 1 + 0.06 * dry - 0.14 * cold * (0.4 + 0.6 * snowy); // (applyTime sets G.y)
  // fewer clouds over the dunes, the ash's pall over the caldera
  clouds.material.uniforms.uCover.value = Math.max(-0.6, Math.min(1, o - 0.6 * dry * C.sand + 0.3 * ash));
  const gale = (CLOTH_WIND[weather.sky] ?? 3) + (C.sand * 6 + cold * 3) * C.gust; WIND.speed += (gale - WIND.speed) * Math.min(1, dt * 0.3); // (the cloth's wind: render/Cloth.ts)
}

// ------------------------------------------------------------------ time of day (shared via the server clock)
// By night the directional light becomes a bright blue moon, the hemisphere light stays up and
// exposure rises, so the world reads as "moonlit" rather than black.
const sunDir = new THREE.Vector3(), moonDir = new THREE.Vector3(), keyDir = new THREE.Vector3();
const sunCol = new THREE.Color(), keyCol = new THREE.Color(), amb = new THREE.Color(), fogDay = new THREE.Color();
const airDay = new THREE.Color(0.47, 0.57, 0.72), airGold = new THREE.Color(0.78, 0.6, 0.5); // the air far off: blue by day, warm low sun
// (night: a blue-violet sky light and a moon bright enough to see by, colours kept: render/Post.ts)
const fogNight = new THREE.Color('#26386a'), nightAmb = new THREE.Color(0.27, 0.3, 0.52), moonCol = new THREE.Color('#aebeff'), white = new THREE.Color('#fff');
const groundDay = new THREE.Color('#5a4a30'), groundNight = new THREE.Color('#30354a'), rimCol = new THREE.Color(), _moon = new THREE.Color(), _rim = new THREE.Color(); // (no allocation per frame)
const DAY_MINUTES = 24; // one in-game day = 24 real minutes
const SUN_DAY = 2.6; // sunlight intensity at full day (was 3.4: players found the midday glare hard to see through)
const MOON = 1.9; // moonlight at full night (1.35 left the land too dark to see by)
const NIGHT_FILL = 0.4, nightFill = new THREE.Color(); // by night, moonlight on people and creatures from the camera's side (render/Rim.ts uFill)
let clockShift = 0; // s the time of day runs ahead of the world clock after waiting (offline only: waitUntil)
/** The world clock as the time of day reads it (mobs and weather keep net.time() itself). */
const clockT = (worldT: number) => worldT + (state.net.online ? 0 : clockShift);
const hourNow = (worldT: number): number => state.hourOverride ?? (16.9 + (clockT(worldT) / (DAY_MINUTES * 60)) * 24) % 24;
/**
 * Wait for game hour `h` (story/Chapters.ts: dusk at the Tidewatch shore and the Spire gate). Offline the clock is this
 * game's own: the screen goes dark, the time of day moves on, `said` is shown. Online it is the server's, shared by
 * everyone, and one player cannot move it: false.
 */
function waitUntil(h: number, said: string): boolean {
  if (state.net.online) return false;
  const fade = document.getElementById('travelFade'); fade?.classList.add('show'); // (world/FastTravel.ts's curtain)
  setTimeout(() => {
    clockShift += (((h - hourNow(state.net.time())) % 24 + 24) % 24) * DAY_MINUTES * 60 / 24;
    envT = 99; // (the sky's light now, not up to 15 s from now: the land stood white for that long after a wait into the dark)
    hud.toast(said, '#e8d8b0'); setTimeout(() => fade?.classList.remove('show'), 300);
  }, 450);
  return true;
}
function applyTime(h: number, t: number) {
  const elev = Math.sin(((h - 6) / 24) * Math.PI * 2) * 58;
  const az = ((h / 24) * 360 - 30 + 360) % 360; // late afternoon sun sits north-west: backlit plains when heading out of town
  sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elev), THREE.MathUtils.degToRad(az));
  moonDir.set(-sunDir.x, Math.abs(sunDir.y) * 0.7 + 0.45, -sunDir.z).normalize();
  const u = sky.material.uniforms;
  u.sunPosition.value.copy(sunDir); u.turbidity.value = 4; u.rayleigh.value = 1.3; u.mieCoefficient.value = 0.0025; u.mieDirectionalG.value = 0.76;
  const day = THREE.MathUtils.smoothstep(elev, -5, 10), night = 1 - day, golden = 1 - THREE.MathUtils.smoothstep(elev, 4, 35);
  dayK = day;
  sunCol.setRGB(1, 0.93 - golden * 0.28, 0.82 - golden * 0.5).multiplyScalar(day * SUN_DAY);
  // key light: sun by day, moon by night
  const moonUp = night > 0.5;
  keyDir.copy(moonUp ? moonDir : sunDir);
  sun.color.setRGB(1, 0.93 - golden * 0.28, 0.82 - golden * 0.5).lerp(moonCol, night);
  sun.intensity = moonUp ? MOON * night : SUN_DAY * day;
  keyCol.copy(sunCol).add(_moon.copy(moonCol).multiplyScalar(0.45 * night));
  amb.setRGB(0.55, 0.62, 0.78).multiplyScalar(0.25 + 0.75 * day).lerp(nightAmb, night);
  // (more sky light while the sun is low: the sky is then most of the light, and plazas in a building's or a
  // mountain's shadow at dusk went almost black under a bright sky)
  hemi.intensity = 0.3 + 0.8 * day + 1.15 * night + 0.6 * golden * day; hemi.color.copy(amb).multiplyScalar(1.4); hemi.groundColor.copy(groundDay).lerp(groundNight, night);
  // rim light on the people (render/Rim.ts): the sky's colour and a little of the sun's (golden at dusk); the moon's by night
  // (brighter by night: his dark clothes against a dark land were one black shape)
  rimCol.copy(amb).multiplyScalar(0.15).add(_moon.copy(keyCol).multiplyScalar(0.1)).add(_rim.copy(moonCol).multiplyScalar(0.3 * night));
  fogDay.setRGB(0.8, 0.7 - golden * 0.06, 0.54 - golden * 0.12).multiplyScalar(0.85);
  post.u.uFogCol.value.copy(fogDay).lerp(fogNight, night);
  post.u.uAirCol.value.copy(airDay).lerp(airGold, golden * 0.7 * day).lerp(fogNight, night);
  post.u.uNight.value = THREE.MathUtils.smoothstep(night, 0.3, 0.95);
  post.u.uSunCol.value.copy(sunCol).multiplyScalar(0.22).add(_moon.copy(moonCol).multiplyScalar(0.08 * night));
  post.u.uSunDir.value.copy(keyDir);
  renderer.toneMappingExposure = 0.6 * day + 1.05 * night;
  post.u.uGrade.value.y = 1.12 + 0.04 * night; // (colour kept by night: it was cut to 0.7 here, and the land went grey)
  const nu = nightSky.material.uniforms; nu.uNight.value = THREE.MathUtils.smoothstep(night, 0.15, 0.9); nu.uMoonDir.value.copy(moonDir); nu.uTime.value = t;
  nightSky.visible = nu.uNight.value > 0.001; // (a full-screen pass: skipped by day)
  const cu = clouds.material.uniforms;
  // (by night the clouds are dark blue with moonlit edges, the stars between them: lit by the brighter night sky light
  // they had turned into a pale lilac overcast)
  cu.uSunDir.value.copy(keyDir); cu.uSunCol.value.copy(keyCol).multiplyScalar(0.3 + 0.1 * golden + 0.15 * night); cu.uAmb.value.copy(amb).multiplyScalar(1.1 - 0.85 * night).lerp(white, 0.2 * day);
  if (envMode === 'hdr') // static env (live capture off): dim it with the sun like the capture would (~ sin(elev) + 0.1, 1 at ~17:00)
    scene.environmentIntensity = (scene.environment === hdrEnv.texture ? hdrEnv.intensity : SKY_ENV_INTENSITY) * day * (Math.max(0, Math.sin(THREE.MathUtils.degToRad(elev))) + 0.1) / 0.38;
  for (const g of state.glowMats) g.mat.emissiveIntensity = THREE.MathUtils.lerp(g.night, g.day, day);
  const hh = Math.floor(h), mm = Math.floor((h - hh) * 60), clock = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  if (clock !== shownClock) $('clockT').textContent = shownClock = clock; // (the page only touched when the minute turns)
}

// ------------------------------------------------------------------ maps (minimap + full map, M)
// the map image: MAP px over the whole world (MAP_WORLD m, the Outer Lands too: 10 m a pixel)
const MAP = 1024;
const SUN_MAP = new THREE.Vector3(-1, 1.6, -1).normalize(); // the map's light: from the north-west, high
let mapImg!: HTMLCanvasElement; // built once by buildMaps()
let borderImg!: HTMLCanvasElement; // coastline & landmass border outline drawn over fog of war (no biome colors)
function buildMaps() {
  const L = state.land, c = document.createElement('canvas'); c.width = c.height = MAP;
  const g = c.getContext('2d')!, img = g.createImageData(MAP, MAP), col = new THREE.Color(), tip = new THREE.Color(), n = new THREE.Vector3();
  const bc = document.createElement('canvas'); bc.width = bc.height = MAP;
  const bg = bc.getContext('2d')!, bimg = bg.createImageData(MAP, MAP);
  // the heights once, a pixel apart with a border (slopes and the hill shading come from them: a million pixels at
  // ten height reads each took seconds)
  const S = MAP + 2, px = MAP_WORLD / MAP, H = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) H[y * S + x] = L.heightAt((x - 0.5) * px - MAP_WORLD / 2, (y - 0.5) * px - MAP_WORLD / 2);
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
    const wx = (x + 0.5) * px - MAP_WORLD / 2, wz = (y + 0.5) * px - MAP_WORLD / 2, k = (y + 1) * S + x + 1, h = H[k], i = (y * MAP + x) * 4;
    const hx = (H[k + 1] - H[k - 1]) / (2 * px), hz = (H[k + S] - H[k - S]) / (2 * px);
    if (h < 0) col.setRGB(0.12, Math.max(0.12, 0.34 + h / 150), Math.max(0.2, 0.44 + h / 150));
    else {
      L.groundColor(wx, wz, h, Math.hypot(hx, hz), hz, col).convertLinearToSRGB();
      const d = L.grassAt(wx, wz); // (the baked tip: blended over the regions' borders as on the ground, with the plains' ripe patches)
      if (d > 0.3) col.lerp(L.grassTipAt(wx, wz, tip), d * 0.4);
      // Coastline border pixel: land adjacent to sea -> antique parchment-ink outline (never reveals biomes)
      if (H[k - 1] < 0 || H[k + 1] < 0 || H[k - S] < 0 || H[k + S] < 0 || H[k - S - 1] < 0 || H[k - S + 1] < 0 || H[k + S - 1] < 0 || H[k + S + 1] < 0) {
        bimg.data[i] = 204; bimg.data[i + 1] = 182; bimg.data[i + 2] = 140; bimg.data[i + 3] = 165;
      }
    }
    // hill shading: the light on the ground's slope over two pixels, within bounds (a lightness step per metre of an 8 m
    // drop turned the peaks' cliffs and ledges into bands of black and white)
    n.set(-hx, 1, -hz).normalize();
    col.multiplyScalar(THREE.MathUtils.clamp(1 + (n.dot(SUN_MAP) - SUN_MAP.y) * 0.9, 0.7, 1.25));
    img.data[i] = Math.min(255, col.r * 255); img.data[i + 1] = Math.min(255, col.g * 255); img.data[i + 2] = Math.min(255, col.b * 255); img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  bg.putImageData(bimg, 0, 0);
  borderImg = bc;
  // Flowing rivers rendered onto the world map
  g.save();
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const rv of RIVERS) {
    g.strokeStyle = rv.glacial ? 'rgba(110,190,230,0.85)' : 'rgba(56,146,168,0.85)';
    g.lineWidth = Math.max(1.8, (rv.pts[0][2] + rv.pts[rv.pts.length - 1][2]) * 0.08);
    g.beginPath();
    const line = riverLine(rv.pts); // (the course the channel was cut along: world/riverCourse.js)
    for (let i = 0; i < line.length; i += 4) {
      const mx = (line[i][0] / MAP_WORLD + 0.5) * MAP, my = (line[i][1] / MAP_WORLD + 0.5) * MAP;
      if (i) g.lineTo(mx, my); else g.moveTo(mx, my);
    }
    g.stroke();
  }
  g.restore();
  // roads (solid) and trails (dashed) from the bake (world/trails.js), lines over the 8 m pixels: drawn into the image
  // for the minimap and the journal's map; the M map draws them again over it at its own zoom (drawRoads), sharp
  roadLines = { road: new Path2D(), trail: new Path2D() };
  for (const p of L.paths ?? []) {
    const q = roadLines[p.kind === 'road' ? 'road' : 'trail'];
    for (let i = 0; i < p.pts.length; i += 2) if (i) q.lineTo(p.pts[i] / MAP_WORLD + 0.5, p.pts[i + 1] / MAP_WORLD + 0.5); else q.moveTo(p.pts[i] / MAP_WORLD + 0.5, p.pts[i + 1] / MAP_WORLD + 0.5);
  }
  drawRoads(g, MAP, 1, 0.45);
  mapImg = c;
}
let roadLines: { road: Path2D; trail: Path2D } | null = null; // (in map units: 0..1 across the world)
const ROAD_STYLE = [['road', 3, null, '#f4e2b0'], ['trail', 2.2, [5, 3.5], '#e8d098']] as const; // kind, px wide, dashes (px), colour
/**
 * The roads (solid) and trails (dashed, on a dark edge so they read on pale ground too) into a map `size` px across
 * that is shown at `zoom`: the lines are as wide on screen at every zoom, `k` times the M map's.
 */
function drawRoads(g: CanvasRenderingContext2D, size: number, zoom = 1, k = 1) {
  if (!roadLines) return;
  const u = k / (size * zoom); g.save(); g.scale(size, size); g.lineJoin = g.lineCap = 'round';
  for (const [kind, w, dash, colour] of ROAD_STYLE) {
    g.setLineDash([]); g.strokeStyle = 'rgba(38,26,14,.7)'; g.lineWidth = (w + 2.6) * u; g.stroke(roadLines[kind]);
    g.setLineDash(dash ? dash.map(v => v * u) : []); g.strokeStyle = colour; g.lineWidth = w * u; g.stroke(roadLines[kind]);
  }
  g.restore();
}
const toMap = (v: number, size: number) => (v / MAP_WORLD + 0.5) * size;
function drawMarkers(g: CanvasRenderingContext2D, size: number, scale = 1, labels = scale > 1) {
  if (borderImg) g.drawImage(borderImg, 0, 0, size, size); // crisp landmass border outline over fog of war (no biomes)
  g.textAlign = 'center';
  const fs = labels ? scale / 1.6 : 1, font = (f: string, px: number) => { g.font = f.replace('#', `${(px * fs).toFixed(1)}px`); }; // (zoomed M map: labels keep their size)
  const seenAt = (wx: number, wz: number) => !!worldMap?.seen(wx, wz);
  for (const t of TOWNS) {
    if (!state.travel?.known(t.id) && !seenAt(t.p[0], t.p[1])) continue; // hidden until physically discovered
    const x = toMap(t.p[0], size), y = toMap(t.p[1], size);
    g.fillStyle = '#ffcf6a'; g.beginPath(); g.arc(x, y, 5 * scale, 0, 7); g.fill();
    if (state.travel?.known(t.id)) { g.strokeStyle = '#fff4d0'; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 8.5 * scale, 0, 7); g.stroke(); } // waypoint
    if (labels) { font('600 # Segoe UI', 13); g.fillStyle = '#fff'; g.fillText(t.name, x, y - 10 * fs); }
  }
  for (const s of state.places?.userData.stables ?? []) { // stables: small brown squares (discovered only)
    if (!seenAt(s.x, s.z)) continue;
    const x = toMap(s.x, size), y = toMap(s.z, size); g.fillStyle = '#c8905a'; g.fillRect(x - 3 * scale, y - 3 * scale, 6 * scale, 6 * scale);
  }
  // Harbours, ruins, and islet shrines: hidden until physically discovered under fog of war
  for (const c of (state.places?.userData.coastal ?? []) as { name: string; x: number; z: number; kind: string }[]) {
    if (!seenAt(c.x, c.z)) continue;
    const x = toMap(c.x, size), y = toMap(c.z, size), k = scale;
    if (c.kind === 'harbour') { g.strokeStyle = '#9fd4ff'; g.lineWidth = 1.8 * k; g.beginPath(); g.moveTo(x, y - 5 * k); g.lineTo(x, y + 4 * k); g.moveTo(x - 3 * k, y - 2.5 * k); g.lineTo(x + 3 * k, y - 2.5 * k); g.moveTo(x - 4.5 * k, y + 1 * k); g.quadraticCurveTo(x, y + 7 * k, x + 4.5 * k, y + 1 * k); g.stroke(); }
    else { g.fillStyle = c.kind === 'ruin' ? '#c8bca8' : '#e8c890'; g.fillRect(x - 1.6 * k, y - 4 * k, 3.2 * k, 7 * k); g.fillRect(x - 3 * k, y + 2.5 * k, 6 * k, 1.6 * k); g.fillRect(x + 1.6 * k, y - 4 * k, 1.4 * k, 2 * k); }
    if (labels) { font('# Segoe UI', 12); g.fillStyle = c.kind === 'harbour' ? '#cfe8ff' : '#e8dcc0'; g.fillText(c.name, x, y - 9 * fs); }
  }
  const pal = settings.palette(); // colour-blind safe when enabled (ui/Settings.ts)
  // Boss / Warden arenas and biome labels are intentionally omitted from all maps.
  for (const n of state.travel?.nodes ?? []) if (n.id.startsWith('shrine') && state.travel.known(n.id)) { // shrine waypoints
    const x = toMap(n.p[0], size), y = toMap(n.p[1], size); g.strokeStyle = '#fff4d0'; g.lineWidth = 1.5 * Math.max(0.6, scale / 1.6); g.beginPath(); g.arc(x, y, 8.5 * scale, 0, 7); g.stroke();
  }
  for (const pin of state.journal?.pins() ?? []) { // completed quest locations (journal pins)
    if (!seenAt(pin.p[0], pin.p[1])) continue;
    const x = toMap(pin.p[0], size), y = toMap(pin.p[1], size);
    g.strokeStyle = settings.colorblind ? pal.good : pin.color; g.lineWidth = 2 * Math.max(1, scale * 0.8); g.beginPath();
    g.moveTo(x - 4 * scale, y); g.lineTo(x - scale, y + 3.5 * scale); g.lineTo(x + 5 * scale, y - 4 * scale); g.stroke();
  }
  for (const q of side?.active ?? []) if (q.p && seenAt(q.p[0], q.p[1])) { // side requests only shown once area is explored
    const qx = toMap(q.p[0], size), qy = toMap(q.p[1], size), k = 5 * scale;
    g.strokeStyle = '#ffd24a'; g.lineWidth = 1.5; g.setLineDash([2, 2]); g.beginPath(); g.moveTo(qx, qy - k); g.lineTo(qx + k, qy); g.lineTo(qx, qy + k); g.lineTo(qx - k, qy); g.closePath(); g.stroke(); g.setLineDash([]);
    if (labels) { font('# Segoe UI', 11); g.fillStyle = '#ffd24a'; g.fillText(q.title, qx, qy - k - 4 * fs); }
  }
  if (state.quest?.p && seenAt(state.quest.p[0], state.quest.p[1])) { // objective marker only in explored territory
    const qx = toMap(state.quest.p[0], size), qy = toMap(state.quest.p[1], size);
    g.strokeStyle = pal.objective; g.lineWidth = 2.5; g.beginPath(); g.moveTo(qx, qy - 9 * scale); g.lineTo(qx + 7 * scale, qy); g.lineTo(qx, qy + 9 * scale); g.lineTo(qx - 7 * scale, qy); g.closePath(); g.stroke();
  }
  for (const f of camp?.lit ?? []) { // your fires: an orange ember
    const x = toMap(f.spot.x, size), y = toMap(f.spot.z, size); g.fillStyle = '#ff9a3a'; g.strokeStyle = '#3a1a08'; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 3 * scale, 0, 7); g.fill(); g.stroke();
  }
  for (const r of state.net.remotes.values()) { g.fillStyle = '#6affff'; g.beginPath(); g.arc(toMap(r.model.position.x, size), toMap(r.model.position.z, size), 3.5 * scale, 0, 7); g.fill(); }
  const p = state.player, px = toMap(p.pos.x, size), py = toMap(p.pos.z, size), a = Math.atan2(Math.cos(p.yaw), Math.sin(p.yaw));
  g.fillStyle = '#ffffff'; g.strokeStyle = '#000'; g.lineWidth = 1.5; g.beginPath();
  g.moveTo(px + Math.cos(a) * 8 * scale, py + Math.sin(a) * 8 * scale);
  g.lineTo(px + Math.cos(a + 2.5) * 5 * scale, py + Math.sin(a + 2.5) * 5 * scale);
  g.lineTo(px + Math.cos(a - 2.5) * 5 * scale, py + Math.sin(a - 2.5) * 5 * scale);
  g.closePath(); g.fill(); g.stroke();
}
function drawMinimap() {
  const c = $('minimap'), g = c.getContext('2d'), s = c.width, p = state.player.pos, big = s * 6 * (MAP_WORLD / 4096); // ~680 m across
  g.clearRect(0, 0, s, s); g.save(); g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 2, 0, 7); g.clip();
  g.translate(s / 2 - toMap(p.x, big), s / 2 - toMap(p.z, big));
  g.drawImage(mapImg, 0, 0, big, big);
  if (worldMap) { g.drawImage(worldMap.fogCanvas(), 0, 0, big, big); worldMap.drawOverlay(g, big); }
  drawMarkers(g, big);
  g.restore();
  g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 2; g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 2, 0, 7); g.stroke();
  g.fillStyle = '#fff'; g.font = '700 12px Segoe UI'; g.textAlign = 'center'; g.fillText('N', s / 2, 14);
}
function drawFullMap() { worldMap?.draw(); } // (fast travel: click a ringed waypoint; ui/WorldMap.ts)

// ------------------------------------------------------------------ HUD
let regionTimer = 0;
let edgeToldAt = -1e9; // (when the sea's edge last turned him back)
function regionToast(name: string) { const el = $('regionToast'); el.textContent = name; el.classList.add('show'); clearTimeout(regionTimer); regionTimer = setTimeout(() => el.classList.remove('show'), 3500); }
function compass() {
  const P = state.player, bearing = (((-P.camYaw * 180) / Math.PI) % 360 + 360) % 360; // 0 = north (-Z), 90 = east
  $('compassStrip').style.transform = `translateX(${(200 - (bearing + 360) * 4) / 16}rem)`; // 25rem strip, 0.25rem per degree
  const q = state.quest, mk = $('questMark');
  if (q?.p && worldMap?.seen(q.p[0], q.p[1])) {
    const dx = q.p[0] - P.pos.x, dz = q.p[1] - P.pos.z, b = (Math.atan2(dx, -dz) * 180) / Math.PI;
    let d = b - bearing; d = ((d + 540) % 360) - 180;
    mk.style.display = Math.abs(d) < 48 ? 'block' : 'none'; mk.style.left = `${(200 + d * 4) / 16}rem`;
    $('questDist').textContent = `${Math.round(Math.hypot(dx, dz))} m`;
  } else { mk.style.display = 'none'; $('questDist').textContent = ''; }
  // map pins (ui/WorldMap.ts) as coloured markers on the strip
  const pins = worldMap?.pins ?? [];
  while (pinMarks.length < pins.length) { const e = document.createElement('div'); e.className = 'pinMark'; $('compass').append(e); pinMarks.push(e); }
  pinMarks.forEach((e, i) => {
    const p = pins[i]; if (!p) { e.style.display = 'none'; return; }
    const dx = p.x - P.pos.x, dz = p.z - P.pos.z; let d = (Math.atan2(dx, -dz) * 180) / Math.PI - bearing; d = ((d + 540) % 360) - 180;
    e.style.display = Math.abs(d) < 48 ? 'block' : 'none'; e.style.left = `${(200 + d * 4) / 16}rem`; e.style.setProperty('--c', p.c);
  });
}
const pinMarks: HTMLElement[] = [];
(function buildCompass() {
  const strip = $('compassStrip'), names: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  for (let d = 0; d <= 1080; d += 15) {
    const s = document.createElement('span'), k = d % 360;
    s.style.left = `${d / 4}rem`; s.className = names[k] ? (k % 90 ? 'mid' : 'card') : 'tick'; s.textContent = names[k] || '·';
    strip.append(s);
  }
})();
function addChat(name: string, text: string) {
  const d = document.createElement('div'); d.append(Object.assign(document.createElement('b'), { textContent: `${name}: ` }), text);
  $('chatLog').append(d); while ($('chatLog').children.length > 8) $('chatLog').firstChild.remove();
  setTimeout(() => d.classList.add('old'), 12000);
}
addEventListener('keydown', e => {
  if (!state.started) return;
  const input = $('chatInput'), P = state.player;
  if (e.code === 'Enter') {
    if (!P.typing && P.uiOpen) return;
    if (!P.typing) { P.typing = true; P.keys.clear(); input.style.display = 'block'; input.focus(); document.exitPointerLock?.(); }
    else { const t = input.value.trim(); if (t) (state.net.online ? state.net.chat(t) : addChat('You', t)); input.value = ''; input.style.display = 'none'; input.blur(); P.typing = false; }
    e.preventDefault();
  } else if (e.code === 'Escape' && P.typing) { input.value = ''; input.style.display = 'none'; input.blur(); P.typing = false; }
  else if (e.code === 'Escape' && camp?.placing) camp.cancel();
  else if (e.code === 'KeyB' && !P.typing && !P.uiOpen && !e.repeat) camp?.key(); // build a campfire (world/Campfires.ts)
  else if ((e.code === 'KeyO' || (e.code === 'Escape' && gfx.open)) && !P.typing && (!P.uiOpen || gfx.open)) { // graphics panel
    const show = e.code === 'KeyO' ? !gfx.open : false; gfx.toggle(show); P.uiOpen = show; P.keys.clear();
    if (show) document.exitPointerLock?.(); else (canvas.requestPointerLock?.() as Promise<void> | undefined)?.catch?.(() => {});
  }
  else if ((e.code === 'KeyP' || (e.code === 'Escape' && settings.open)) && !P.typing && (!P.uiOpen || settings.open)) settings.toggle(e.code === 'KeyP' ? !settings.open : false);
  else if ((e.code === 'KeyJ' || (e.code === 'Escape' && state.journal.open)) && !P.typing && (!P.uiOpen || state.journal.open)) { // journal
    const show = e.code === 'KeyJ' ? !state.journal.open : false; state.journal.toggle(show);
    if (!show) (canvas.requestPointerLock?.() as Promise<void> | undefined)?.catch?.(() => {});
  }
  else if ((e.code === 'KeyK' || (e.code === 'Escape' && state.crafting.open)) && !P.typing && (!P.uiOpen || state.crafting.open)) { // crafting
    const show = e.code === 'KeyK' ? !state.crafting.open : false; state.crafting.toggle(show);
    if (!show) (canvas.requestPointerLock?.() as Promise<void> | undefined)?.catch?.(() => {});
  }
  else if (e.code === 'KeyG' && !P.typing && !P.uiOpen && state.horse && !e.repeat) { // mount / dismount
    const near = Horse.nearest(state.horses, P);
    if (P.mount) { P.mount.dismount(); saveHorses(); } // (does nothing while he is getting on or off)
    else if (near) mountNear(near);
    else if (!P.climb && P.onGround) hud.toast('Your horse is too far away (H to call it)', '#e0a060');
  }
  else if (e.code === 'KeyH' && !P.typing && !P.uiOpen && state.horse && !e.repeat) state.horse.whistle(P); // call the horse
  else if (e.code === 'KeyM' && !P.typing && !P.uiOpen) { // the mouse is freed so waypoints can be clicked
    const m = $('mapOverlay'); m.classList.toggle('show');
    if (m.classList.contains('show')) { worldMap?.open(P.pos.x, P.pos.z); drawFullMap(); document.exitPointerLock?.(); } else (canvas.requestPointerLock?.() as Promise<void> | undefined)?.catch?.(() => {});
  }
  else if (!P.typing && !P.uiOpen && !e.repeat && state.runes) {
    const runeMap: Record<string, RuneKind> = {
      Digit1: 'magnesis',
      Digit2: 'stasis',
      Digit3: 'cryonis',
      Digit4: 'bomb_sphere',
      Digit5: 'bomb_cube',
    };
    if (runeMap[e.code]) {
      state.runes.selectRune(runeMap[e.code]);
      hud.toast(`Rune: ${RUNE_NAME[state.runes.activeRune]}`, '#88e2ff');
    } else if (e.code === 'KeyZ') {
      const next = state.runes.cycleRune();
      hud.toast(`Rune: ${RUNE_NAME[next]}`, '#88e2ff');
    } else if (e.code === heardAs('rune') && !P.mount) useRune(); // (the rune whatever is in reach; Interact uses it with nothing in reach)
  }
});

// ------------------------------------------------------------------ Interact: one key for what is in reach (world/Interact.ts)
// V by default, and F (the old talk / pick-up key) too: the rebinding layer (ui/Settings.ts) delivers both as KeyF. Loot,
// plants, people, doors, chests, pots, fires, the water, arrows in the ground, a horse: the one he faces and is nearest is
// chosen and named in one prompt; with none in reach the key vaults off a moving horse, pats a still one, or uses the rune.
// A capture listener added now, at load, runs before every handler build() adds; it leaves the key to a menu, a
// conversation (story/Story.js) or the line out fishing (world/Fishing.ts), which have it then.
let interact: Interact | null = null;
const useKey = () => keyName(settings.codeOf('interact'));
/** The rune key, or Interact with nothing in reach: the rune, or what it needs to take hold of. */
function useRune() {
  const P = state.player;
  if (state.runes && !state.runes.triggerRune(P, camera, state.mobs.mobs)) hud.toast(RUNE_MISS[state.runes.activeRune], '#88e2ff');
  return true;
}
/** Get on a horse (G, or Interact at it): the one you ride becomes the one you call. */
function mountNear(near: Horse) {
  const P = state.player; near.mount(P);
  if (!near.wild && P.mount === near) { state.horse = near; if (!near.owned || !near.name) { near.owned = true; near.onSeated = () => setTimeout(() => horseUI?.name(near), 300); } saveHorses(); }
}
/** The sources, once build() has made them (each a thing to use in reach, filled in each frame: nothing allocated). */
function makeInteract() {
  const P = state.player, I = interact = new Interact({ player: P, keyName: useKey, canAct: () => state.started && !state.story.dialog && !fishing?.busy, fallback: () => {
    const H = P.mount;
    if (H?.boat) { H.dismount(); return true; }
    if (H) {
      if (H.wild) return false; // (soothing a wild horse: the key goes on to the ride, world/Horse.ts tame)
      if (Math.abs(H.speed) > 0.5) { H.askVault(); return true; }
      if (H.pat()) { hud.toast(`${H.name ?? 'Your horse'} nickers happily ${H.hearts}`, '#ff9ab0'); if (!horseVoice('nicker')) state.combat.sfx.tone(0.25, 520, 780, 0.08); saveHorses(); }
      return true;
    }
    return useRune();
  } });
  I.add({ target: () => ground?.offer() ?? null });
  I.add({ target: () => forage?.offer() ?? null });
  I.add({ target: () => state.story.offer() });
  I.add({ target: () => state.discovery.nearUse() });
  I.add({ target: () => state.interiors.offer() });
  I.add({ target: () => fishing?.offer() ?? null, bias: 1 });
  // an arrow stuck in the ground: back into the quiver
  const arrow: Target = { d: 0, x: 0, z: 0, label: 'Pick up the arrow', act: () => { const A = state.combat.arrows, i = A.stuckNear(P.pos, 1.8); if (i >= 0 && A.take(i)) { state.inv.add('arrows', 1); state.inv.save(); hud.loot('+1 Arrows', '#d8d4cc'); state.combat.sfx.pickup(); } } };
  I.add({ target: () => {
    if (P.mount || P.climb) return null;
    const A = state.combat.arrows, i = A.stuckNear(P.pos, 1.8); if (i < 0) return null;
    const a = A.a[i].p; arrow.x = a.x; arrow.z = a.z; arrow.d = Math.hypot(a.x - P.pos.x, a.z - P.pos.z); return arrow;
  } });
  // your horse, or any to mount: after loot and people at the same distance (G mounts too, with its own prompt)
  const horse: Target = { d: 0, x: 0, z: 0, label: '', act: () => { if (Horse.near && !P.mount) mountNear(Horse.near); } };
  I.add({ bias: 0.6, target: () => {
    const h = Horse.near; if (!h || P.mount || P.climb) return null;
    horse.x = h.pos.x; horse.z = h.pos.z; horse.d = Math.hypot(h.pos.x - P.pos.x, h.pos.z - P.pos.z);
    horse.label = h.wild ? 'Tame the wild horse' : h.name ? `Mount ${h.name}` : 'Mount'; return horse;
  } });
  horseTgt = horse;
  // a rowing boat: get in at it; in it, the key steps out (the fallback)
  let boatAt: Boat | null = null; // (the one in reach: nothing allocated per frame)
  const boatTgt: Target = { d: 0, x: 0, z: 0, label: '', act: () => { if (P.mount?.boat) P.mount.dismount(); else boatAt?.mount(P); } };
  I.add({ target: () => {
    if (P.mount?.boat) { boatTgt.label = 'Step out of the boat'; boatTgt.x = P.pos.x; boatTgt.z = P.pos.z; boatTgt.d = 0; return boatTgt; }
    for (const b of boats) if (b.near(P)) { boatAt = b; boatTgt.label = 'Get in the boat'; boatTgt.x = b.pos.x; boatTgt.z = b.pos.z; boatTgt.d = Math.hypot(b.pos.x - P.pos.x, b.pos.z - P.pos.z); return boatTgt; }
    return null;
  } });
}
let horseTgt: Target | null = null;
let boats: Boat[] = [];
let rivers: RiversHandle | null = null;
let atmosphere: AtmosphereHandle | null = null;
let breakables: Breakables | null = null;
addEventListener('keydown', e => {
  if (e.code !== heardAs('interact') || !state.started || !interact) return;
  const P = state.player;
  if (P.typing || P.uiOpen || P.dead || state.story.dialog || fishing?.busy) return; // a menu, a conversation, the line out: the key is theirs
  if (e.repeat) { if (!P.mount?.wild) e.stopImmediatePropagation(); return; } // (held: the loot gathers on, world/GroundItems.ts)
  if (interact.press()) e.stopImmediatePropagation();
}, true);
addEventListener('keyup', e => { if (e.code === heardAs('interact')) interact?.release(); }, true);
addEventListener('blur', () => interact?.release());

// ------------------------------------------------------------------ loop
let last = performance.now(), fpsT = 0, fpsN = 0, hudT = 0, envT = 99, mapT = false, shownMon = -1, shownBuffs = '', shownTemp = NaN, shownClock = '';
const pmrem = new THREE.PMREMGenerator(renderer);
let envRT: THREE.WebGLRenderTarget | null = null;
// Image-based lighting follows the day: refreshEnv() re-captures the live Sky into a PMREM every ENV_EVERY s. The baked HDR
// (render/Environment.ts) lights the world until the first capture and, if capturing fails, for good ('hdr' mode,
// dimmed with the sun in applyTime()). __veil.envMode('hdr' | 'sky') switches by hand.
// (0.45 washed the noon world out: the sky capture holds the sun, and it lit the plains a pale mint with half of their brightness from nowhere)
const SKY_ENV_INTENSITY = 0.24, ENV_EVERY = 15; // (s; a capture is a 15 ms bump in a frame, and in 15 s the sun moves less than 4 degrees)
let envMode: 'sky' | 'hdr' = 'sky';
/** Light the scene with the baked HDR environment; false while it isn't loaded (or failed to). */
function useHDREnv(): boolean {
  if (!hdrEnv.texture) return false;
  scene.environment = hdrEnv.texture; scene.environmentIntensity = hdrEnv.intensity;
  return true;
}
/** Capture the live procedural Sky into scene.environment (every ENV_EVERY s from frame()); if that throws, switch to the baked HDR. */
function refreshEnv() {
  if (envMode !== 'sky') return;
  try {
    const s = new THREE.Scene(); s.add(sky.clone());
    const rt = pmrem.fromScene(s, 0, 1, 20000);
    scene.environment = rt.texture; scene.environmentIntensity = SKY_ENV_INTENSITY;
    envRT?.dispose(); envRT = rt;
  } catch (e) {
    envMode = 'hdr';
    console.error(`Sky environment capture failed (main.ts refreshEnv): ${useHDREnv() ? 'lighting with the baked HDR' : 'keeping the last capture'} from now on`, e);
  }
}
// (filled in each frame, not built: main.ts's own share of the allocations)
const musicState = { region: 'plains', town: false, night: false, combat: 0 as 0 | 1 | 2 };
const ambienceState = { region: 'plains', day: 1, alt: 0, town: false, room: false, rain: 0, x: 0, z: 0, speed: 0, onGround: true, swimming: false, climbing: false, horse: null as number | null, birdsongGain: 1, fire: 0, grassy: 1, raised: false,
  heightAt: (x: number, z: number) => state.land.heightAt(x, z) as number };
let backdropStale = false;
let frameFailed = false;
/**
 * One frame, and the next one asked for whatever happens: an exception used to skip the request at the end of the frame,
 * and the game stood still for good on whatever was last drawn. A bad frame is logged (the first time) and the next one tries again.
 */
function frame(now: number, manual = false) {
  try { step(now, manual); }
  catch (e) { if (!frameFailed) { frameFailed = true; console.error('A frame failed (main.ts step); carrying on', e); } }
  if (!manual && !vr.active) requestAnimationFrame(frame);
}
function step(now: number, manual: boolean) {
  const menu = state.started && state.invUI?.open && !vr.active; // the bag fills the screen (ui/InventoryUI.js): nothing behind it needs drawing
  if (menu && !state.net.online) { // ... and alone, nothing needs to happen: the world's clock stops too (Net.time)
    const real = Math.max(0, now - last), dt = Math.min(0.05, real / 1000); last = Math.max(last, now);
    state.net.offset = (state.net.offset ?? 0) - real / 1000;
    timeU.value = now / 1000; // (the wind in the figure's clothes)
    ambienceState.speed = 0; ambienceState.horse = null; // (no footsteps under the menu)
    music.update(dt, musicState); ambience.update(dt, ambienceState);
    if (backdropStale) { backdropStale = false; post.render(); } // (a resize blanked the frame behind the panel)
    return;
  }
  if (!manual && !menu && now > last && !vr.active) gfx.frame(now - last); // dynamic resolution watches real frame times only
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = Math.max(last, now); // (never backwards: tick() can run the clock ahead of real time)
  const net = state.net, worldT = net.time(), t = now / 1000, P = state.player;
  timeU.value = t;
  if (vr.active) vr.pre();
  if (state.started) {
    gamepad.update(dt, P, state.combat);
    state.combat.update(dt);
    P.underRoof = !!state.interiors?.room;
    state.chemistry?.update(dt * state.combat.timeScale, P, weather, state.combat.nearby, disarm); // (fire and frost keep the world's time)
    state.runes?.update(dt, P, camera, state.combat.nearby);
    P.timeK = state.combat.heroScale; P.update(dt, t); P.sane(); // (his own pace in Ghost Cuts' slow motion: player/Combat.js slowMo)
    state.interiors.update(dt);
    state.travel.update(dt);
    state.discovery?.update(dt, t);
    state.story.chapters?.update(dt, t);
    fishing?.update(dt, t);
    worldMap?.update(dt, P.pos.x, P.pos.z, P.pos.y);
    lootFx?.update(dt);
    ground?.update(dt);
    breakables?.update(dt * state.combat.timeScale);
    wood?.update(dt); // (a tree falling; now and then, the felled ones grown back)
    forage?.update(dt, t);
    camp?.update(dt, t, 1 - dayK);
    if (camp?.warm) P.wetness = 0; // (a fire dries you out)
    { const near = state.discovery?.nearClears ?? NO_CLEARS, first = camp ? camp.clears(near) : near; state.grass.setClear(forage ? forage.clears(first) : first); }
    // Section 1.3.3: Interactive Grass Push Colliders (horse hooves, nearby mobs/bosses)
    const G = state.grass, hp = state.horse?.pos;
    G.beginPush();
    if (hp) G.push(hp.x, hp.y, hp.z, 1.7);
    for (const m of state.combat.nearby) if (!m.dead) G.push(m.pos.x, m.pos.y, m.pos.z, Math.max(1.2, m.radius * 1.3));
  } // (grass parts round shrines, camps, chests, and the low plants to gather)
  else { // title screen: slow cinematic orbit over the plains toward the northern peaks
    const a = t * 0.03, cx = START.p[0], cz = START.p[1] - 260;
    camera.position.set(cx + Math.sin(a) * 90, state.land.heightAt(cx, cz) + 12, cz + Math.cos(a) * 90);
    camera.lookAt(0, 140, -1350);
  }
  const cam = camera.position;
  sounds().listen(camera); // (placed sounds are heard from the camera)
  for (const h of state.horses) if (h.awake(state.started ? P.pos : null)) h.update(dt, state.started ? P : null); // (rides are driven from Player.update)
  for (const b of boats) if (!b.rider) b.bob(t, dt); // moored skiffs ride the waves and luff their sails
  if (state.horses.length) Horse.nearest(state.horses, state.started ? P : null); // mount prompt
  if (state.started && (horseSaveT += dt) > 5) { horseSaveT = 0; saveHorses(); }
  applyTime(hourNow(worldT), t);
  if (climate) rimCol.add(_frostRim.setRGB(0.05, 0.07, 0.1).multiplyScalar(climate.cold * (0.4 + 0.6 * dayK))); // (a cold sheen of frost on the people up in the peaks)
  updateRim(keyDir, rimCol, camera.matrixWorldInverse, nightFill.copy(moonCol).multiplyScalar(NIGHT_FILL * (1 - dayK)));
  if ((envT += dt) > ENV_EVERY) { refreshEnv(); envT = 0; }
  state.terrain.update(cam);
  state.flora.update(cam);
  state.grass.update(t, cam, state.started ? P.pos : null, keyDir, keyCol, amb);
  clouds.material.uniforms.uTime.value = t; clouds.position.copy(cam); sky.position.copy(cam); nightSky.position.copy(cam);
  ocean.position.x = Math.round(cam.x / 100) * 100; ocean.position.z = Math.round(cam.z / 100) * 100; ocean.userData.update(t);
  rivers?.update(t, keyDir, dayK);
  atmosphere?.update(t, cam, dayK, 1.2 + Math.sin(t * 0.25) * 0.6, 0.5 + Math.cos(t * 0.2) * 0.4, state.land.regionAt(cam.x, cam.z)?.id ?? 'plains');
  state.places.userData.updateLOD?.(cam); // far towns: decimated buildings, no props
  if (state.player) state.places.userData.updateDoors?.(state.player.pos, dt); // doors swing open as you walk up
  if (state.player) state.places.userData.colliders.update(state.player.pos.x, state.player.pos.z); // (the rocks' drawn shapes near him: world/Solids.ts LazyFields)
  if (state.player?.atEdge && t - edgeToldAt > 8) { edgeToldAt = t; hud.toast('The open sea runs strong out here: the currents turn you back toward land', '#a8d8f0'); } // (Player.js: the world's edge, data/lands.js SEA_EDGE)
  state.places.userData.updateFires?.(t, dt, state.started ? P.pos : cam, 1 - dayK, camp?.spots); // lantern flames flicker; their light gathers round the player by night (and a campfire borrows one)
  const wdt = dt * (state.combat?.timeScale ?? 1); // (Ghost Cuts slow the world: player/Combat.js slowMo)
  mobLOD.update(state.mobs.mobs, camera, worldT, wdt); // draw range, 3 LOD levels and frustum culling (world/MobLOD.ts)
  deathFx?.update(wdt); // (the flakes and motes of bodies going: world/MobDeath.ts)
  arenaFx?.update(dt, t, camera, dayK, climateIn.light, post.sceneRT.height); // (the arena you are in: its air)
  state.story.update(t, dt);
  if (state.started && interact) { interact.update(); Horse.quiet = !!horseTgt && interact.current === horseTgt; } // (one prompt: the mount key's waits while Interact names the horse)
  net.update(t, dt);
  updateCharacterLOD(P.model, cam); // scanned characters: full scan up close, decimated body far away and for shadows
  for (const r of net.remotes.values()) updateCharacterLOD(r.model, cam);
  if (state.started) net.sendState(P);
  const focus = state.started ? P.pos : cam; // texel-snapped shadow frustum follows the player with zero shimmer
  const shTexel = 140 / Math.max(512, sun.shadow.mapSize.x);
  sun.target.position.set(
    Math.round(focus.x / shTexel) * shTexel,
    Math.round(focus.y / shTexel) * shTexel,
    Math.round(focus.z / shTexel) * shTexel,
  );
  sun.position.copy(sun.target.position).addScaledVector(keyDir, 400);
  const reg = state.land.regionAt(cam.x, cam.z), here = state.started ? P.pos : cam, room = !!state.interiors?.room;
  // weather over the time of day (grey skies dim the sun, thicken and grey the fog), and each land's own climate over
  // both: heat, sand, ash, the cold of the heights, dawn mist (world/Climate.ts, applyClimate)
  weather.update(dt, t, worldT, reg?.id ?? 'plains', cam, here.y, room, dayK, climate!.cold, climate!.gust);
  applyClimate(dt, cam);
  { const I = climateIn; I.x = here.x; I.z = here.z; I.alt = here.y; I.hour = hourNow(worldT); I.day = dayK; I.sky = weather.sky; I.room = room;
    I.model = state.started && !P.dead ? P.model : null; I.facing = state.started ? P.facing : 0; I.speed = state.started ? (P.mount ? Math.abs(P.mount.speed) * 0.5 : P.speed) : 0;
    I.light.copy(hemi.color).multiplyScalar(hemi.intensity).add(_lightK.copy(sun.color).multiplyScalar(sun.intensity * 0.8)).multiplyScalar(1 / Math.PI); // (what a sunlit matte surface gets: three's Lambert is albedo / pi)
    climate!.update(dt, t, I);
    // the flakes: lit as the snow on the ground, and never darker than the air round them (in falling snow the light comes
    // from all round; lit by the dimmed sun alone they showed grey against the snow and the white-out)
    const F = weather.light, air = post.u.uFogCol.value as THREE.Color; F.copy(I.light).multiplyScalar(1.3);
    F.setRGB(Math.max(F.r, air.r * 1.4), Math.max(F.g, air.g * 1.4), Math.max(F.b, air.b * 1.4)); }
  if (state.player) state.player.wet = weather.wet && !camp?.warm;
  swimFx.update(dt, state.started && !P.mount ? P.swimmer ?? null : null, climateIn.light); // (the rings and drops round him in the sea)
  post.u.uPale.value = state.started && pale ? pale.update(dt, P.pos.x, P.pos.z) : 0; // the Pale: bound Wardens' lands washed out
  if (pale && post.u.uPaleRegions) post.u.uPaleRegions.value = pale.regionsUniform;
  if (!(state.started && P.buffs)) post.u.uFrostEdge.value = post.u.uHeatEdge.value = 0;
  else { // food buffs count down; cold peaks / hot sands get to you without the right one (player/Buffs.ts)
    const C = climate!, B = P.buffs, water = P.pos.y < -0.9 || (P.pos.y < 0.3 && state.land.heightAt(P.pos.x, P.pos.z) < -0.15);
    if ((shadeT -= dt) <= 0) { shadeT = 0.5; shaded = C.heat > 0.3 && dayK > 0.3 && !P.mount && inShade(P.pos.x, P.pos.z); }
    const warn = B.update(dt, P, { region: reg?.id ?? 'plains', alt: P.pos.y, day: dayK, safe: sheltered(P.pos.x, P.pos.z) || room, warm: camp?.warm, heat: C.heat, cold: C.cold, shade: shaded, water });
    if (warn) hud.toast(warn, B.feel === 'cold' ? '#9fd0ff' : '#ffb070');
    post.u.uFrostEdge.value = B.feel === 'cold' ? B.strain : 0; post.u.uHeatEdge.value = B.feel === 'hot' ? B.strain * 0.8 : 0;
  }
  if (state.started) { // music and the sounds of the world
    let fight: 0 | 1 | 2 = 0; for (const m of state.combat.nearby) if (m.aggro && !m.dead) { if (m.boss) { fight = 2; break; } fight = 1; }
    const inT = inTown(P.pos), M = musicState, A = ambienceState, rid = reg?.id ?? 'plains';
    M.region = rid; M.town = inT; M.night = dayK < 0.4; M.combat = fight;
    music.update(dt, M);
    A.region = rid; A.day = dayK; A.alt = P.pos.y; A.town = inT; A.room = !!state.interiors?.room; A.rain = weather.wet ? 1 : 0;
    A.x = P.pos.x; A.z = P.pos.z; A.speed = P.speed; A.onGround = P.onGround; A.swimming = P.pos.y < -0.9; A.climbing = !!P.climb; A.horse = P.mount && !P.mount.boat ? P.mount.speed : null;
    A.birdsongGain = pale?.birdsongGain ?? 1.0; A.fire = camp?.crackle ?? 0;
    A.grassy = state.grass.bladesAt(P.pos.x, P.pos.z); A.raised = !P.mount && P.pos.y - state.land.heightAt(P.pos.x, P.pos.z) > 0.35; // (footsteps: grass only where it is drawn)
    ambience.update(dt, A);
  }
  if (state.started && (hudT += dt) > 0.1) {
    hudT = 0;
    if (reg && reg !== state.region) { state.region = reg; regionToast(reg.name); }
    if ((mapT = !mapT)) drawMinimap(); // (five times a second is plenty for a map)
    compass();
    $('hp').style.width = `${(P.hp / P.maxHp) * 100}%`; $('hpText').textContent = `${Math.ceil(P.hp)} / ${P.maxHp}`;
    $('stam').style.width = `${(P.stamina / P.maxStamina) * 100}%`; $('stamWrap').style.opacity = P.stamina < P.maxStamina - 1 ? 1 : 0;
    $('stamWrap').style.width = `${13.75 * Math.min(1.4, P.maxStamina / 100)}rem`; // the bar grows a little with max stamina
    const H = P.mount?.boat ? null : P.mount; $('horseName').style.display = H ? 'block' : 'none'; $('horseRow').style.display = H ? 'flex' : 'none'; // the horse's own stamina and spurs, while riding
    if (H) {
      $('horseStam').style.width = `${(H.stamina / H.maxStamina) * 100}%`; $('horseName').textContent = H.wild ? 'Wild horse' : `${H.name ?? 'Your horse'}  ${H.hearts}`;
      const pips = H.wild ? '' : Array.from({ length: H.maxSpurs }, (_, i) => `<i${i < H.spurs ? ' class="on"' : ''}></i>`).join('');
      if ($('horseSpurs').innerHTML !== pips) $('horseSpurs').innerHTML = pips;
    }
    horseUI?.updateHUD(H);
    if (state.inv.mon !== shownMon) { shownMon = state.inv.mon; $('purse').textContent = `${shownMon.toLocaleString()} mon`; }
    const buffs = P.buffs?.html() ?? ''; if (buffs !== shownBuffs) $('buffs').innerHTML = shownBuffs = buffs;
    if (side) { const html = side.lines(3).map(l => `<div class="sq${l.ok ? ' ok' : ''}"><b>${l.q.title}</b> · ${l.prog}</div>`).join(''); if ($('sideQuests').innerHTML !== html) $('sideQuests').innerHTML = html; }
    if (side && (sideT += 0.1) > 2) { sideT = 0; side.refresh(); } // (bag changes can make a request ready)
    const tc = Math.round(climate?.temp ?? 20); if (tc !== shownTemp) { shownTemp = tc; const el = $('temp'); el.textContent = `${tc}°C`; el.className = tc >= 33 ? 'hot' : tc <= 2 ? 'cold' : ''; } // (the climate's temperature by the clock)
    $('lvl').textContent = `Lv ${state.inv.level}`; $('xp').style.width = `${(state.inv.xp / state.inv.xpNext) * 100}%`;
    $('online').textContent = net.online ? `${net.count} online` : net.kicked ? 'playing in another tab' : 'offline (solo)';
    $('coords').textContent = `${reg?.name ?? 'Open sea'} · ${Math.round(P.pos.x)}, ${Math.round(P.pos.z)}`;
    if ($('mapOverlay').classList.contains('show')) drawFullMap();
  }
  fpsT += dt; fpsN++; if (fpsT > 0.5) { $('fps').textContent = `${Math.round(fpsN / fpsT)} fps`; fpsT = fpsN = 0; }
  renderer.shadowMap.needsUpdate = !state.started || vr.active || ++shadowN % shadowEvery === 0;
  if (vr.active) { vr.place(); renderer.setRenderTarget(null); renderer.render(scene, camera); } else if (!menu) post.render();
}

addEventListener('resize', () => { if (vr.active) return; camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); gfx.applyNow(); backdropStale = true; }); // re-sizes the renderer and post chain

// ------------------------------------------------------------------ title screen
settings.subscribe(() => { if (state.started) hud.quest(state.story.objective()); }); // (the objective names the talk key)
$('nameInput').value = store.get('veil.name', `Ronin${Math.floor(Math.random() * 900 + 100)}`);
$('colorInput').value = store.get('veil.color', '#1c1a22');
$('grassQ').value = store.get('veil.grass', '1');
$('grassQ').addEventListener('change', (e: Event) => { store.set('veil.grass', (e.target as HTMLSelectElement).value); location.reload(); });
$('gfxQ').value = gfx.opts.preset === 'custom' ? 'custom' : gfx.opts.preset;
$('gfxQ').addEventListener('change', (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v !== 'custom') gfx.setPreset(v as any); });
$('playBtn').addEventListener('click', () => {
  if (!state.invUI) return; // still loading
  const name = $('nameInput').value.trim() || 'Wanderer', color = $('colorInput').value;
  store.set('veil.name', name); store.set('veil.color', color);
  setCloak(state.player.model, color); state.invUI.setCloak(color);
  state.net.onChat = addChat;
  state.net.onStatus = (s: string) => {
    $('online').textContent = s === 'online' ? `${state.net.count} online` : s === 'elsewhere' ? 'playing in another tab' : 'offline (solo)';
    if (s === 'elsewhere') hud.toast('Veilspire is open in another tab. Click "playing in another tab" to play here.', '#e0a060');
  };
  $('online').addEventListener('click', () => state.net.reclaim());
  state.net.connect(name, color);
  $('title').classList.remove('show'); $('assetNote').classList.remove('show');
  state.story.prologue(() => {
    $('hud').classList.add('show');
    state.started = true; state.region = null; state.invUI.enabled = true;
    hud.quest(state.story.objective());
    (canvas.requestPointerLock?.() as Promise<void> | undefined)?.catch?.(() => {}); // the browser may refuse without a user gesture
  });
});

if (await build().then(() => true, loadFailed)) {
  // the sky set to the hour, then captured (its default sun is a zero vector: a capture of that lit everything white),
  // before the shaders are compiled: the environment map is part of every lit material's program
  applyTime(hourNow(state.net.time()), performance.now() / 1000); refreshEnv(); envT = 0;
  await warmShaders();
  await sounds().load(); // (decoded before the first swing: no wait at the first sound; it never fails, a failed group stays synthesised)
  $('loading').classList.add('hide');
  $('title').classList.add('show');
  requestAnimationFrame(frame);
}
// debug handle (also used for automated play-testing: tick(n) advances n frames even in a background tab)
window.__veil = { state, scene, camera, renderer, post, setHour: (h: number | null) => (state.hourOverride = h), tick: (n = 1, dt = 1 / 30) => { for (let i = 0; i < n; i++) frame(last + dt * 1000, true); },
  assets: { loadTexture, loadTextureAsync, loadGLB, loadGLTF, failures: assetFailures }, // the game's own (failure-safe) loaders, for testing the fallbacks
  hdrEnv, // the baked HDR environment (render/Environment.ts)
  settings, // accessibility / key bindings (ui/Settings.ts)
  get weather() { return weather; }, get climate() { return climate; }, get discovery() { return state.discovery; }, get horse() { return state.horse; }, get travel() { return state.travel; }, get crafting() { return state.crafting; }, // step 13 (world/FastTravel.ts, ui/Crafting.ts)
  gfx, // graphics presets / dynamic resolution (ui/GraphicsSettings.ts); gfx.stats() gives the smoothed frame time
  mobLOD, // mob LOD / culling (world/MobLOD.ts); mobLOD.stats counts mobs per level each frame
  get deaths() { return deathFx; }, // bodies and their going (world/MobDeath.ts)
  get interiors() { return state.interiors; }, // door triggers / rooms (world/Interiors.ts)
  get fishing() { return fishing; }, get worldMap() { return worldMap; }, get horseUI() { return horseUI; }, music, ambience, sounds: sounds(), // (world/Fishing.ts, ui/WorldMap.ts, ui/HorseUI.ts, src/audio)
  get ground() { return ground; }, // loot on the ground (world/GroundItems.ts)
  get camp() { return camp; }, get forage() { return forage; }, get wood() { return wood; }, // plants to gather (world/Forage.ts), wood from trees (world/Woodcutting.ts)
  get chapters() { return state.story?.chapters; }, get pale() { return pale; }, // the story's chapters (story/Chapters.ts), the Pale (render/Pale.ts)
  gamepad, // W3C Gamepad controller support (player/Gamepad.ts)
  wind: WIND, // the wind the clothes feel (render/Cloth.ts): set from the weather each frame
  /** Get / set the environment source: 'sky' = live capture every 6 s (default), 'hdr' = the baked HDR (the capture-failure fallback). */
  envMode: (m?: 'sky' | 'hdr') => { if (m === 'hdr') { envMode = 'hdr'; useHDREnv(); } else if (m === 'sky') { envMode = 'sky'; envT = 99; } return envMode; } };
