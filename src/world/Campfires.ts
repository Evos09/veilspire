/**
 * Campfires. A Bundle of Wood (data/items.js, crafted in the K panel) is set down and lit: the camp key (B, or "Build a
 * campfire" in the bag) shows a ghost of the fire in front of him, green where it can go and red where it cannot; the key
 * again or a click confirms, he kneels and strikes a light, and it burns.
 *  - Near a lit fire F offers its menu (through world/Discovery.ts addUse: same prompt, same key): cook, rest until a chosen
 *    hour (the same wait as the story's, main.ts waitUntil; offline only), add wood, put it out. Close by, it keeps out the
 *    mountain cold and dries you out (player/Buffs.ts, main.ts) and mends you slowly out of a fight.
 *  - It burns for BURN in-game hours, faster in the rain, then falls to embers, then ash, then goes. Saved in KEY with the
 *    time it has left; at most MAX_FIRES, the oldest goes out. Local to this player online (the server relays gear and
 *    swings, not the world's fires).
 *  - One thing in the chemistry (world/Chemistry.ts): a fire is registered there as a static fire, so it can set a crate
 *    alight. It is too small for a thermal, nothing there burns grass, and mobs take no notice of it.
 *
 * What it costs, and why it is built this way:
 *  - The six fires exist from load: MAX_FIRES hidden copies of the stone ring, one instanced draw for every flame, ember and
 *    puff of smoke (animated wholly in the vertex shader from uniforms, nothing rebuilt), and a ghost. All of them are drawn
 *    in the warm-up (main.ts warmShaders, showFx): lighting one compiles no shader.
 *  - It adds no light: world/Places.js keeps a small pool of point lights for the lanterns nearest the player, and a fire
 *    near you borrows one (`spots`). A new light in the scene would recompile every lit material, mid-game.
 *  - With no fire near, there is no draw at all and the per-frame work is a few comparisons over six slots.
 * Author: Claude.
 */
import * as THREE from 'three';
import { inTown } from '../player/Combat.js';
import { PADS } from '../data/world.js';

export interface CampHost {
  scene: THREE.Scene;
  land: { heightAt(x: number, z: number): number; slopeAt(x: number, z: number): number; normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3; pathAt(x: number, z: number): number };
  colliders: { inside(x: number, y: number, z: number, pad?: number): boolean; floorAt(x: number, z: number, y: number, reach?: number): number };
  player: any; // player/Player.js: pos, facing, camYaw, uiOpen, keys, mount, climb, dead, hp, maxHp, stamina
  inv: { count(id: string): number; take(id: string, n?: number): boolean; add(id: string, n?: number): boolean; save(): void };
  combat: any; // player/Combat.js: nearby, sparks, sfx, setDrawn
  chemistry: any; // world/Chemistry.ts: registerEntity, removeEntity
  discovery: { addUse(u: FireUse): void };
  /** The campfire's Blender model (tools/blender/build_items.py), and the bundle's. Null: a plain ring of stones. */
  model: THREE.Object3D | null;
  bundle: THREE.Object3D | null;
  /** How much rain and what sky (world/Weather.ts). */
  weather(): { wetness: number; sky: string };
  /** True inside a room (world/Interiors.ts). */
  indoors(): boolean;
  /** Seconds the time of day has been moved on by waiting (main.ts clockShift), and seconds of world time in an hour. */
  shifted(): number; hourS: number;
  hour(): number;
  waitUntil(h: number, said: string): boolean;
  canWait(): boolean;
  cook(): void;
  toast(text: string, color?: string): void;
  keyName(id: string): string;
}

/** One fire's F prompt in world/Discovery.ts: it moves with the slot. */
type FireUse = { x: number; y: number; z: number; r: number; label(): string; act(): void };
/** What world/Places.js's light pool reads. */
export type FireSpot = { on: boolean; x: number; y: number; z: number; k: number };
type Fire = {
  i: number; spot: FireSpot; state: 'off' | 'lit' | 'ash'; left: number; ash: number; born: number; lit: number; told: boolean; unlit: boolean; spark: number; use: FireUse;
  g: THREE.Object3D; logs: THREE.Object3D[]; coals: THREE.Object3D[]; ent: any; disc: [number, number, number];
};

const KEY = 'veil.camp.v1';
export const MAX_FIRES = 6;
const BURN = 8, ADD_WOOD = 2, ADD_BUNDLE = 8, ADD_LOG = 6, MAX_BURN = 16, ASH_H = 1, EMBERS = 0.6; // in-game hours: a bundle's (or a log's) burn; firewood's, a bundle's and a log's addition; at most; ash lying; flames sink below this
const WOOD_PER_FEED = 2, WARM_R = 5.5, USE_R = 2.8, SOLID_R = 0.62, SHOW_R = 170, HEAL = 0.006, REST_HEAL = 0.125, GAP = 6; // firewood per feed; m; m; m; m; share of health a second; a night's rest per hour; m between fires
const AHEAD = 1.5, BESIDE = 1.1, GHOST_OK = '#1f8a35', GHOST_NO = '#a81e14'; // m in front of him the fire goes; the ghost's colours (dark: the frame is drawn bright, and a pale one reads white)
const KNEEL_T = 1.5, STRIKE = [0.5, 1.05] as const; // s: all of it; the sparks, then it catches
// one flame's worth of quads: tongues, the halo, embers, smoke
const TONGUES = 7, HALO = 1, EMBER_N = 8, SMOKE_N = 5, PER_FIRE = TONGUES + HALO + EMBER_N + SMOKE_N;

const REST_AT: [number, string][] = [[6, 'dawn'], [12, 'midday'], [18, 'dusk'], [0, 'midnight']];
const _n = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _q = new THREE.Quaternion();
const clockText = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;

// Every flame, ember and puff is one quad of one instanced draw; aInst: which fire, what it is, its place in the set.
const FX_VERT = /* glsl */`
  attribute vec4 aInst; attribute vec2 aRnd;
  uniform vec4 uFires[${MAX_FIRES}]; uniform float uTime, uDetail;
  varying vec2 vUv; varying vec4 vD;
  void main() {
    vec4 F = uFires[int(aInst.x)]; float kind = aInst.y, ph = aInst.z, r1 = aRnd.x, r2 = aRnd.y, a = ph * 6.2832, life = 0.0;
    if (F.w < 0.01 || (uDetail < 0.5 && (kind == 1.0 || kind == 2.0))) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vUv = vec2(0.0); vD = vec4(0.0); return; } // (Low: no embers, no smoke)
    vec3 c = F.xyz; float W = 1.0, H = 1.0;
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    if (kind == 0.0) { // a tongue of flame, standing up however you look at it, foot on the logs
      float rr = 0.03 + r1 * 0.2, sc = mix(0.7, 1.15, r2) * (0.35 + 0.65 * F.w);
      c += vec3(cos(a) * rr, 0.02, sin(a) * rr);
      W = 0.95 * sc; H = (0.8 + 0.75 * (1.0 - r1)) * sc * (0.92 + 0.12 * sin(uTime * (3.0 + r2 * 4.0) + a));
      up = vec3(0.0, 1.0, 0.0); c += up * H * 0.5;
    } else if (kind == 1.0) { // an ember: rises, wanders, goes out
      life = fract(uTime * (0.2 + 0.2 * r1) + ph);
      float s = a + life * (5.0 + r2 * 5.0), o = 0.12 + life * (0.3 + r1 * 0.6);
      c += vec3(cos(s) * o, 0.25 + life * (2.6 + r2 * 1.8), sin(s) * o);
      W = H = (0.024 + 0.02 * r2) * (0.5 + 0.5 * F.w);
    } else if (kind == 2.0) { // thin smoke: rises, spreads, drifts off with the wind
      life = fract(uTime * (0.06 + 0.03 * r1) + ph);
      c += vec3(0.55 * life * life * 3.0 + sin(uTime * 0.5 + a) * 0.12, 0.8 + life * 6.0, 0.3 * life * life * 3.0 + cos(uTime * 0.4 + a) * 0.12);
      W = H = 0.32 + life * 1.5;
    } else { c.y += 0.5; W = H = 5.0; } // the glow in the air round it
    vUv = position.xy * 2.0; vD = vec4(kind, life, r1, F.w);
    vec3 wp = c + right * position.x * W + up * position.y * H;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }`;
const FX_FRAG = /* glsl */`
  uniform float uTime, uNight; varying vec2 vUv; varying vec4 vD;
  void main() {
    float kind = vD.x, life = vD.y, r = vD.z, k = vD.w;
    if (kind < 0.5) {
      float y = vUv.y * 0.5 + 0.5;
      float x = vUv.x + sin(y * 5.5 - uTime * (7.0 + r * 3.0) + r * 20.0) * 0.2 * y + sin(y * 13.0 - uTime * (13.0 + r * 5.0) + r * 9.0) * 0.08 * y;
      float w = mix(0.66, 0.02, pow(y, 0.8)) * smoothstep(-0.02, 0.12, y);
      float body = smoothstep(1.0, 0.1, abs(x) / max(w, 0.001)) * (1.0 - smoothstep(0.7, 1.0, y));
      float heat = body * (1.0 - y * 0.85);
      vec3 col = mix(vec3(0.75, 0.07, 0.008), vec3(1.0, 0.3, 0.025), smoothstep(0.03, 0.34, heat));
      col = mix(col, vec3(1.0, 0.6, 0.14), smoothstep(0.34, 0.72, heat));
      float g = mix(1.3, 1.7, uNight) * smoothstep(0.0, 0.5, k + 0.15);
      gl_FragColor = vec4(col * body * g, body * mix(0.55, 0.35, uNight)); // (by day it must cover a bright sky, not only add to it)
    } else if (kind < 1.5) {
      float a = smoothstep(1.0, 0.1, length(vUv)) * smoothstep(1.0, 0.75, life) * step(0.02, life);
      gl_FragColor = vec4(vec3(1.0, 0.45, 0.1) * a * 5.0, a * 0.2);
    } else if (kind < 2.5) {
      float a = smoothstep(1.0, 0.05, length(vUv)) * sin(life * 3.1416) * mix(0.3, 0.13, uNight) * k;
      gl_FragColor = vec4(mix(vec3(0.5, 0.48, 0.46), vec3(0.1, 0.1, 0.13), uNight) * a, a);
    } else {
      float fl = 0.88 + 0.12 * sin(uTime * 9.0 + r * 40.0) * sin(uTime * 3.7), a = exp(-dot(vUv, vUv) * 5.0) - exp(-5.0);
      gl_FragColor = vec4(vec3(1.0, 0.42, 0.13) * max(a, 0.0) * (0.03 + 0.5 * uNight) * fl * k, 0.0);
    }
  }`;

/** A plain ring of stones and a tent of logs, should the model not have loaded. */
function plainModel(): THREE.Object3D {
  const g = new THREE.Group(), stone = new THREE.MeshStandardMaterial({ color: '#73706a', roughness: 0.95 }), bark = new THREE.MeshStandardMaterial({ color: '#4a3524', roughness: 0.95 });
  stone.name = 'CampStone'; bark.name = 'CampBark';
  const s = new THREE.DodecahedronGeometry(0.12);
  for (let i = 0; i < 10; i++) { const m = new THREE.Mesh(s, stone), a = i * 0.628; m.position.set(Math.cos(a) * 0.55, 0.05, Math.sin(a) * 0.55); g.add(m); }
  const l = new THREE.CylinderGeometry(0.03, 0.045, 0.6, 6);
  for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(l, bark), a = i * 1.257; m.position.set(Math.cos(a) * 0.16, 0.25, Math.sin(a) * 0.16); m.rotation.set(Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6); g.add(m); }
  return g;
}

export class Campfires {
  /** The six slots, for world/Places.js's light pool and the map. */
  spots: FireSpot[] = [];
  /** Standing by a lit fire now: warm, drying out. */
  warm = false;
  /** 0..1: how near a lit fire you are, for its sound (audio/Ambience.ts). */
  crackle = 0;
  /** Choosing where to put a fire. */
  placing = false;

  private host: CampHost;
  private fires: Fire[] = [];
  private root = new THREE.Group();
  private fx: THREE.Mesh;
  private u: { uTime: { value: number }; uNight: { value: number }; uDetail: { value: number }; uFires: { value: THREE.Vector4[] } };
  private glow: THREE.MeshStandardMaterial[] = [];
  private ghost: THREE.Object3D; private ghostMat: THREE.MeshBasicMaterial; private ghostRing: THREE.Mesh;
  private ghostAt = new THREE.Vector3(); private why = ''; private hintText = '';
  private hint: HTMLElement; private menuEl: HTMLElement; private at: Fire | null = null; private openedAt = 0;
  private kneelT = -1; private kneelFire: Fire | null = null; private sparked = 0; private spent = 'wood_bundle'; // (what the fire being lit was built from: given back if it never catches)
  private seq = 0; private lastShift = 0; private saveT = 0; private bundleT = 0; private clearOut: [number, number, number][] = [];
  private bundleOn: THREE.Object3D | null = null;

  constructor(host: CampHost) {
    this.host = host;
    this.root.name = 'campfires'; host.scene.add(this.root);
    const src = host.model ?? plainModel();
    for (let i = 0; i < MAX_FIRES; i++) {
      const g = src.clone(true); g.visible = false; g.matrixAutoUpdate = false; this.root.add(g);
      const logs: THREE.Object3D[] = [], coals: THREE.Object3D[] = [];
      g.traverse(o => {
        const m = o as THREE.Mesh; if (!m.isMesh) return;
        const name = (m.material as THREE.Material).name, st = name.startsWith('CampStone');
        m.castShadow = st; m.receiveShadow = true; // (the stones' shadows hold it to the ground; the logs stand in the flames' light)
        if (name === 'CampBark' || name === 'CampChar') logs.push(m);
        if (name === 'CampCoal') coals.push(m);
        const mat = m.material as THREE.MeshStandardMaterial;
        if ((name === 'CampChar' || name === 'CampCoal') && !this.glow.includes(mat)) this.glow.push(mat);
      });
      const spot: FireSpot = { on: false, x: 0, y: 0, z: 0, k: 0 }; this.spots.push(spot);
      const use: FireUse = { x: 1e7, y: 0, z: 1e7, r: USE_R, label: () => (fire.state === 'lit' && !fire.unlit && !this.placing ? 'Sit by the fire' : ''), act: () => this.open(fire) };
      const fire: Fire = { i, spot, state: 'off', left: 0, ash: 0, born: 0, lit: 1, told: false, unlit: false, spark: 0, use, g, logs, coals, ent: null, disc: [0, 0, 1.25] };
      this.fires.push(fire); host.discovery.addUse(use);
    }
    // the one draw for every fire's flames
    const quad = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry(), n = MAX_FIRES * PER_FIRE;
    geo.index = quad.index; geo.setAttribute('position', quad.getAttribute('position')); geo.instanceCount = n;
    const inst = new Float32Array(n * 4), rnd = new Float32Array(n * 2);
    let v = 0;
    const put = (fire: number, kind: number, j: number, count: number) => {
      inst.set([fire, kind, (j + 0.13 * (fire % 3)) / count, 0], v * 4);
      rnd.set([(Math.sin(v * 12.9898) * 43758.5453) % 1 * 0.5 + 0.5, (Math.sin(v * 78.233) * 12345.678) % 1 * 0.5 + 0.5], v * 2); v++;
    };
    for (let f = 0; f < MAX_FIRES; f++) {
      for (let j = 0; j < TONGUES; j++) put(f, 0, j, TONGUES);
      put(f, 3, 0, 1);
      for (let j = 0; j < EMBER_N; j++) put(f, 1, j, EMBER_N);
      for (let j = 0; j < SMOKE_N; j++) put(f, 2, j, SMOKE_N);
    }
    geo.setAttribute('aInst', new THREE.InstancedBufferAttribute(inst, 4)); geo.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rnd, 2));
    this.u = { uTime: { value: 0 }, uNight: { value: 0 }, uDetail: { value: 1 }, uFires: { value: Array.from({ length: MAX_FIRES }, () => new THREE.Vector4()) } };
    // (premultiplied: a colour with no alpha adds, as flames do; with alpha it covers, as smoke does: one material, one draw)
    this.fx = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: FX_VERT, fragmentShader: FX_FRAG, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, side: THREE.DoubleSide }));
    this.fx.frustumCulled = false; this.fx.visible = false; this.fx.renderOrder = 4; this.fx.name = 'campfireFlames'; this.root.add(this.fx);
    // the ghost: the same model in one see-through colour (a colour change is no new shader)
    this.ghostMat = new THREE.MeshBasicMaterial({ color: GHOST_OK, transparent: true, opacity: 0.5, depthWrite: false });
    const gh = src.clone(true); gh.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = this.ghostMat; m.castShadow = false; m.receiveShadow = false; } });
    this.ghostRing = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.82, 32).rotateX(-Math.PI / 2), this.ghostMat); this.ghostRing.position.y = 0.04; gh.add(this.ghostRing);
    gh.visible = false; this.ghost = gh; this.root.add(gh);
    // his load: the bundle slung behind him while there is one in the bag (player/Player.js CARRY.load)
    const spot = host.player.model.userData.parts?.carry?.load;
    if (host.bundle && spot) { const b = this.bundleOn = host.bundle.clone(true); b.visible = false; b.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; }); spot.add(b); }
    this.hint = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'campHint' }));
    this.menuEl = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'campMenu' }));
    this.menuEl.addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-do]'); if (b && !b.disabled) this.act(b.dataset.do!); });
    addEventListener('keydown', e => { // F / Esc close it (not the press that opened it); digits choose (capture: the menu has the keys while it is up)
      if (!this.at || e.repeat) return;
      if ((e.code === 'Escape' || e.code === 'KeyF') && performance.now() - this.openedAt > 250) { e.stopImmediatePropagation(); this.close(); return; }
      if (e.code.startsWith('Digit')) { const b = this.menuEl.querySelector<HTMLButtonElement>(`button[data-n="${e.code[5]}"]`); if (b && !b.disabled) { e.stopImmediatePropagation(); this.act(b.dataset.do!); } }
    }, true);
    addEventListener('mousedown', e => { // choosing a place: a click confirms, the right button cancels (player/Combat.js holds its swing while P.placing)
      if (!this.placing || host.player.uiOpen) return;
      if (e.button === 0) this.confirm(); else if (e.button === 2) this.cancel();
    });
    document.addEventListener('pointerlockchange', () => { if (this.placing && !document.pointerLockElement) this.cancel(); }); // (Esc while the mouse is held: no key event arrives)
    addEventListener('pagehide', () => this.save());
    this.load();
  }

  // ---------------------------------------------------------------- choosing a place
  /** The camp key, or "Build a campfire" in the bag: start choosing a place; pressed again, set it down. */
  key() {
    if (this.kneelT >= 0 || this.at) return;
    if (this.placing) this.confirm(); else this.begin();
  }
  begin() {
    const H = this.host, P = H.player;
    if (P.dead || P.typing) return;
    if (!this.fuel()) { H.toast(`You have no wood for a fire: a bundle of wood or a log. ${H.keyName('craft')}: tie four firewood with two straw`, '#e0a060'); return; }
    if (P.mount) { H.toast('Get off your horse first', '#e0a060'); return; }
    if (P.climb || !P.onGround) return;
    this.placing = true; P.placing = true; this.ghost.visible = true;
    H.combat.sfx.tone(0.08, 500, 620, 0.04);
  }
  /** What a fire is built from: a bundle of wood if he has one, else a log from a tree he felled (world/Woodcutting.ts); null if neither. */
  private fuel() { const I = this.host.inv; return I.count('wood_bundle') > 0 ? 'wood_bundle' : I.count('log') > 0 ? 'log' : null; }
  /** Stop choosing. */
  cancel() { this.placing = false; this.host.player.placing = false; this.ghost.visible = false; this.setHint(''); }
  /** Why a fire cannot go here, or '' if it can. */
  whyNot(x: number, y: number, z: number): string {
    const H = this.host, L = H.land, P = H.player;
    if (H.indoors()) return 'Not indoors';
    if (y < 0.25 || P.pos.y < -0.5) return 'Not in the water';
    if (Math.abs(y - P.pos.y) > 1.6) return 'Too far above or below you';
    if (L.slopeAt(x, z) > 0.14) return 'Too steep here';
    for (const [ox, oz] of [[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]]) if (Math.abs(L.heightAt(x + ox, z + oz) - y) > 0.3) return 'Too steep here';
    if (inTown(_n.set(x, y, z)) || PADS.some((p: { p: number[]; r: number }) => Math.hypot(x - p.p[0], z - p.p[1]) < p.r)) return 'Not in a town or on a plaza';
    if (L.pathAt(x, z) > 0.3) return 'Not on the road';
    if (H.colliders.inside(x, y + 0.4, z, 0.8) || H.colliders.floorAt(x, z, y + 1, 1.2) > y + 0.1) return 'Something is in the way';
    for (const f of this.fires) if (f.state !== 'off' && Math.hypot(f.spot.x - x, f.spot.z - z) < GAP) return 'Too close to another fire';
    return '';
  }
  private confirm() {
    const H = this.host, P = H.player;
    if (P.act && P.act.kind !== 'hurt') return;
    this.choosing(); if (!this.placing) return; // (pressed again before a frame has run: the place and the reason are this moment's, not the last fire's)
    if (this.why) { H.toast(this.why, '#e0a060'); H.combat.sfx.tone(0.1, 240, 180, 0.05); return; }
    const fuel = this.fuel(); if (!fuel || !H.inv.take(fuel, 1)) { this.cancel(); return; }
    this.spent = fuel; H.inv.save();
    const { x, y, z } = this.ghostAt;
    this.cancel();
    if (H.combat.setDrawn && P.gear?.drawn) H.combat.setDrawn(false);
    const fire = this.slot();
    this.lay(fire, x, y, z); fire.lit = 0; fire.spot.k = 0; fire.left = BURN; fire.ash = 0; fire.born = this.seq++; fire.told = false;
    fire.state = 'lit'; fire.unlit = true; this.kneelFire = fire; this.kneelT = 0; this.sparked = 0;
    P.uiOpen = true; P.keys.clear(); P.facing = Math.atan2(x - P.pos.x, z - P.pos.z);
    H.combat.sfx.tone(0.14, 180, 130, 0.09, 'triangle'); // (the logs set down)
  }
  /** A free slot, or the oldest fire's. */
  private slot(): Fire {
    const free = this.fires.find(f => f.state === 'off'); if (free) return free;
    const old = this.fires.reduce((a, b) => (b.born < a.born ? b : a));
    this.host.toast('Your oldest fire goes out', '#e0d0a8');
    this.douse(old);
    return old;
  }
  /** Put a slot's model on the ground at (x, y, z), lying along the slope. */
  private lay(f: Fire, x: number, y: number, z: number) {
    f.spot.x = x; f.spot.y = y; f.spot.z = z; f.spot.on = true; f.disc[0] = x; f.disc[1] = z;
    this.host.land.normalAt(x, z, _n); _q.setFromUnitVectors(_up, _n);
    f.g.position.set(x, y - 0.015, z); f.g.quaternion.copy(_q); f.g.rotation.y += f.i * 1.3; f.g.updateMatrix(); f.g.updateMatrixWorld(true);
    f.use.x = x; f.use.y = y; f.use.z = z;
    for (const m of f.logs) m.visible = true;
    for (const m of f.coals) m.visible = true;
    if (!f.ent) f.ent = this.host.chemistry?.registerEntity({ id: `campfire_${f.i}_${this.seq}`, material: 'wood', temperature: 450, wetness: 0, charge: 0, burning: true, burnTimer: 0, fireRadius: 1.2, frozen: false, frozenTimer: 0, frictionMu: 0.6, crackleTimer: 0, hp: 9999, maxHp: 9999, mass: 100, pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3(), isStaticFire: true, ownFlame: true });
  }
  /** The fire is gone. */
  private douse(f: Fire) {
    if (f.ent) { this.host.chemistry?.removeEntity(f.ent); f.ent = null; }
    f.state = 'off'; f.spot.on = false; f.spot.k = 0; f.g.visible = false; f.use.x = f.use.z = 1e7; f.unlit = false;
    if (this.at === f) this.close();
    this.saveSoon();
  }
  /** It has burnt out: stones and a bed of ash for a while. */
  private toAsh(f: Fire) {
    if (f.ent) { this.host.chemistry?.removeEntity(f.ent); f.ent = null; }
    f.state = 'ash'; f.ash = ASH_H; f.spot.k = 0; for (const m of f.logs) m.visible = false; for (const m of f.coals) m.visible = false;
    if (this.at === f) this.close();
    this.saveSoon();
  }

  // ---------------------------------------------------------------- per frame
  /** @param night 0 day .. 1 night */
  update(dt: number, t: number, night: number) {
    const H = this.host, P = H.player, p = P.pos as THREE.Vector3;
    this.u.uTime.value = t; this.u.uNight.value = night;
    // the fires' clock: what the world has run, and any hours waited (main.ts clockShift; time in the bag does not count)
    const sh = H.shifted(), dh = (dt + Math.max(0, sh - this.lastShift)) / H.hourS; this.lastShift = sh;
    const W = H.weather(), wet = W.wetness, rate = 1 + 3 * wet + (W.sky === 'thunderstorm' || W.sky === 'storm' ? 4 * wet : 0) + (W.sky === 'blizzard' ? 2 : W.sky === 'snow' ? 0.5 : 0);
    let warm = false, near = Infinity, any = false, active = false;
    for (const f of this.fires) {
      const S = f.spot;
      if (f.state === 'off') { this.u.uFires.value[f.i].w = 0; continue; }
      active = true;
      const d = Math.hypot(S.x - p.x, S.z - p.z), shown = d < SHOW_R;
      if (f.g.visible !== shown) f.g.visible = shown;
      if (f.state === 'ash') {
        this.u.uFires.value[f.i].w = 0;
        if ((f.ash -= dh) <= 0) this.douse(f);
        continue;
      }
      if (!f.unlit) {
        f.left -= dh * rate;
        f.lit = Math.min(1, f.lit + dt / 2.5);
        if (f.left <= 0) { if (d < 60) H.toast(wet > 0.3 ? 'The rain has put your fire out' : 'Your fire has burnt down to ash', '#e0d0a8'); this.toAsh(f); this.u.uFires.value[f.i].w = 0; continue; }
        if (!f.told && wet > 0.3 && d < 40) { f.told = true; H.toast('The rain is eating your fire', '#e0d0a8'); }
        if (f.left < EMBERS * 0.5) for (const m of f.logs) if (m.visible) m.visible = false; // (fallen in: only coals)
      }
      if (f.spark > 0) f.spark = Math.max(0, f.spark - dt * 5);
      const k = f.unlit ? f.spark : THREE.MathUtils.smoothstep(f.left, 0.05, EMBERS) * (1 - 0.3 * wet) * f.lit;
      S.k = k;
      const v = this.u.uFires.value[f.i]; v.set(S.x, S.y, S.z, shown ? k : 0); if (shown && k > 0) any = true;
      if (d < WARM_R && Math.abs(S.y - p.y) < 3 && k > 0.15) warm = true;
      if (k > 0.05 && d < near) near = d;
    }
    if (this.fx.visible !== any) this.fx.visible = any;
    if (any) { const fl = 1 + 0.25 * Math.sin(t * 7.3) * Math.sin(t * 2.9); for (const m of this.glow) m.emissiveIntensity = m.name === 'CampCoal' ? 1.8 * fl : 0.7 * fl; }
    this.warm = warm;
    this.crackle = near < 16 ? (1 - near / 16) ** 1.4 : 0;
    if (warm && !P.dead && P.hp < P.maxHp && !this.inFight()) P.hp = Math.min(P.maxHp, P.hp + P.maxHp * HEAL * dt);
    if (active) {
      // stepping into the fire: the ring pushes you out (no collider: a fire comes and goes, the world's are fixed)
      if (!P.mount && !P.climb) for (const f of this.fires) {
        if (f.state === 'off') continue;
        const dx = p.x - f.spot.x, dz = p.z - f.spot.z, d = Math.hypot(dx, dz);
        if (d < SOLID_R && d > 1e-3 && Math.abs(f.spot.y - p.y) < 1) { p.x = f.spot.x + (dx / d) * SOLID_R; p.z = f.spot.z + (dz / d) * SOLID_R; }
      }
      this.saveT += dt;
    }
    if (this.saveT > 15) this.save();
    if (this.kneelFire) this.kneeling(dt);
    if (this.placing) this.choosing();
    if (this.bundleOn && (this.bundleT -= dt) <= 0) { this.bundleT = 0.25; this.bundleOn.visible = H.inv.count('wood_bundle') > 0; }
  }
  private inFight() { return (this.host.combat.nearby as { aggro: boolean; dead: boolean }[]).some(m => m.aggro && !m.dead); }
  /** The ghost in front of him, its colour, the hint. */
  private choosing() {
    const H = this.host, P = H.player;
    if (P.dead || P.uiOpen || P.mount || P.climb || !this.fuel()) { this.cancel(); return; }
    // in front of him and a step to the camera's right: dead ahead of the camera, his own back hid the fire he had just lit
    const fx = -Math.sin(P.camYaw), fz = -Math.cos(P.camYaw), rx = Math.cos(P.camYaw), rz = -Math.sin(P.camYaw), x = P.pos.x + fx * AHEAD + rx * BESIDE, z = P.pos.z + fz * AHEAD + rz * BESIDE, y = H.land.heightAt(x, z);
    this.ghostAt.set(x, y, z);
    this.why = this.whyNot(x, y, z);
    this.ghost.position.set(x, y, z); H.land.normalAt(x, z, _n); this.ghost.quaternion.setFromUnitVectors(_up, _n);
    this.ghostMat.color.set(this.why ? GHOST_NO : GHOST_OK);
    const key = H.keyName('camp');
    this.setHint(this.why ? `<b class="no">${this.why}</b>  ·  right click: cancel` : `${key} or click: light it  ·  right click: cancel`);
  }
  private setHint(html: string) { if (html !== this.hintText) { this.hintText = html; this.hint.innerHTML = html; this.hint.style.display = html ? 'block' : 'none'; } }
  /** He kneels, strikes sparks into the kindling, it catches, he stands. */
  private kneeling(dt: number) {
    const H = this.host, P = H.player, f = this.kneelFire!, T = (this.kneelT += dt), ud = P.model.userData;
    ud.kneel = THREE.MathUtils.smoothstep(T, 0, 0.3) * (1 - THREE.MathUtils.smoothstep(T, KNEEL_T - 0.3, KNEEL_T));
    ud.kneelStrike = T > STRIKE[0] && T < STRIKE[1];
    P.keys.clear();
    if (P.dead) { // never lit: the wood is not lost
      ud.kneel = null; ud.kneelStrike = false; this.kneelFire = null; this.kneelT = -1; P.uiOpen = false;
      H.inv.add(this.spent, 1); this.douse(f); return;
    }
    if (T > STRIKE[0] && T < STRIKE[1] && (this.sparked -= dt) <= 0) { // flint on steel
      this.sparked = 0.16; f.spark = 0.2; // (a catch of flame in the kindling, the light jumping with it)
      H.combat.sfx.noise(0.03, 5200, 3000, 0.1, 4); H.combat.sfx.tone(0.02, 2600, 2100, 0.04);
    }
    if (T >= STRIKE[1] && f.unlit) { // it catches
      f.unlit = false; f.lit = 0.02; this.saveSoon();
      H.combat.sfx.noise(0.5, 300, 1400, 0.14, 0.7);
    }
    if (T >= KNEEL_T) { ud.kneel = null; ud.kneelStrike = false; this.kneelFire = null; this.kneelT = -1; P.uiOpen = false; }
  }

  /** The discs of grass to part (world/Grass.ts via Forage.clears): round each fire, and the ghost, ahead of `first`. */
  clears(first: readonly [number, number, number][]): readonly [number, number, number][] {
    const out = this.clearOut; out.length = 0;
    for (const f of this.fires) if (f.state !== 'off') out.push(f.disc);
    if (!out.length && !this.placing) return first;
    if (this.placing) { this.ghostDisc[0] = this.ghostAt.x; this.ghostDisc[1] = this.ghostAt.z; out.push(this.ghostDisc); }
    for (const c of first) out.push(c);
    return out;
  }
  private ghostDisc: [number, number, number] = [0, 0, 1.25];

  // ---------------------------------------------------------------- the menu
  private open(f: Fire) {
    const P = this.host.player; if (this.placing) return;
    this.at = f; this.openedAt = performance.now();
    P.uiOpen = true; P.keys.clear(); document.exitPointerLock?.();
    this.menuEl.classList.add('show'); this.render();
  }
  /** Close the menu. @param lock take the mouse back */
  close(lock = true) {
    if (!this.at) return;
    this.at = null; this.menuEl.classList.remove('show');
    const P = this.host.player; P.uiOpen = false; P.keys.clear();
    if (lock) (document.getElementById('view') as any)?.requestPointerLock?.()?.catch?.(() => {});
  }
  private act(what: string) {
    const H = this.host, P = H.player, f = this.at; if (!f) return;
    if (what === 'cook') { this.close(false); H.cook(); return; }
    if (what === 'out') { this.close(); this.toAsh(f); f.ash = 0.25; H.combat.sfx.noise(0.5, 900, 300, 0.1, 0.8); H.toast('You kick the fire apart', '#e0d0a8'); return; }
    if (what.startsWith('feed')) {
      const [id, n, add] = what === 'feedBundle' ? ['wood_bundle', 1, ADD_BUNDLE] : what === 'feedLog' ? ['log', 1, ADD_LOG] : ['firewood', WOOD_PER_FEED, ADD_WOOD];
      if (!H.inv.take(id, n)) return;
      f.left = Math.min(MAX_BURN, f.left + add); f.told = false; for (const m of f.logs) m.visible = true;
      H.inv.save(); this.saveSoon(); H.combat.sfx.tone(0.12, 190, 120, 0.09, 'triangle'); H.combat.sfx.noise(0.25, 700, 1500, 0.08, 0.8);
      this.render(); return;
    }
    if (what.startsWith('rest')) {
      const at = REST_AT[+what.slice(4)]; if (!at) return;
      const hours = (((at[0] - H.hour()) % 24) + 24) % 24 || 24;
      if (!H.waitUntil(at[0], `You rest by the fire until ${at[1]}.`)) return;
      this.close(false);
      P.uiOpen = true; P.keys.clear();
      setTimeout(() => { // (under the curtain)
        P.hp = Math.min(P.maxHp, P.hp + P.maxHp * Math.min(1, hours * REST_HEAL)); P.stamina = P.maxStamina;
        P.uiOpen = false; (document.getElementById('view') as any)?.requestPointerLock?.()?.catch?.(() => {});
      }, 700);
    }
  }
  private render() {
    const H = this.host, f = this.at; if (!f) return;
    const rows: string[] = []; let n = 1;
    const row = (what: string, label: string, sub: string, ok = true) => `<button type="button" data-do="${what}" data-n="${n}" ${ok ? '' : 'disabled'}><kbd>${n++}</kbd><span>${label}<small>${sub}</small></span></button>`;
    const hour = H.hour(), online = !H.canWait(), fight = this.inFight();
    rows.push(row('cook', 'Cook', 'Put a pot over it'));
    rows.push('<h4>Rest</h4>');
    REST_AT.forEach(([h, name], i) => {
      const hrs = (((h - hour) % 24) + 24) % 24 || 24;
      rows.push(row(`rest${i}`, `Until ${name}`, online ? 'Online the hours are everyone\'s' : fight ? 'Not with enemies on you' : `${clockText(h)}, ${Math.round(hrs)} h: ${hrs * REST_HEAL >= 1 ? 'all your health' : `${Math.round(hrs * REST_HEAL * 100)}% of your health`}${hrs > f.left ? '; the fire will not last' : ''}`, !online && !fight));
    });
    rows.push('<h4>Feed it</h4>');
    const wood = H.inv.count('firewood'), bundles = H.inv.count('wood_bundle'), logs = H.inv.count('log'), room = f.left < MAX_BURN - 0.5;
    rows.push(row('feedWood', `${WOOD_PER_FEED} firewood`, `+${ADD_WOOD} hours; you have ${wood}`, wood >= WOOD_PER_FEED && room));
    rows.push(row('feedBundle', 'A bundle of wood', `+${ADD_BUNDLE} hours; you have ${bundles}`, bundles >= 1 && room));
    if (logs) rows.push(row('feedLog', 'A log', `+${ADD_LOG} hours; you have ${logs}`, room)); // (only once he has felled a tree)
    rows.push(row('out', 'Put it out', 'Kick it apart'));
    this.menuEl.innerHTML = `<h3>Campfire</h3><p class="state">It is ${clockText(hour)}. The fire will burn for about ${f.left >= 1 ? `${Math.round(f.left)} more ${Math.round(f.left) === 1 ? 'hour' : 'hours'}` : 'less than an hour'}${H.weather().wetness > 0.3 ? ', less in this rain' : ''}.</p><div class="rows">${rows.join('')}</div><p class="hint">Sitting close keeps out the cold, dries you out and mends you slowly. ${H.keyName('interact')} or Esc to get up.</p>`;
  }

  // ---------------------------------------------------------------- graphics, warm-up, the save
  /** Graphics detail (GraphicsOptions.detail): Low has no embers or smoke, only the flames. */
  setDetail(d: number) { this.u.uDetail.value = d; }
  /**
   * For the frame drawn at load (main.ts warmShaders): a fire, its flames and the ghost in the scene, so lighting the first
   * one compiles nothing. Returns the undo.
   */
  showFx(): () => void {
    const f = this.fires.find(q => q.state === 'off') ?? this.fires[0], was = f.g.visible, v = this.u.uFires.value[f.i], vw = v.w, on = this.fx.visible;
    const shown = [f.g, this.ghost, this.fx], culled: THREE.Object3D[] = [];
    f.g.visible = this.ghost.visible = this.fx.visible = true; v.w = 1; f.g.updateMatrixWorld(true);
    for (const o of shown) o.traverse(c => { if (c.frustumCulled) { c.frustumCulled = false; culled.push(c); } });
    return () => { f.g.visible = was; this.ghost.visible = false; this.fx.visible = on; v.w = vw; for (const c of culled) c.frustumCulled = true; };
  }
  /** Lit or dying fires, for the map: [x, z] of each lit one. */
  get lit() { return this.fires.filter(f => f.state === 'lit'); }
  private saveSoon() { this.saveT = 1e9; }
  /** Write the fires and the hours each has left. */
  save() {
    this.saveT = 0;
    const r = (v: number) => Math.round(v * 100) / 100, fires = this.fires.filter(f => f.state !== 'off').map(f => [r(f.spot.x), r(f.spot.z), r(f.left), r(f.state === 'ash' ? f.ash : 0), f.born]);
    try { localStorage.setItem(KEY, JSON.stringify({ v: 1, fires })); } catch { /* storage blocked: the fires forget on reload */ }
  }
  private load() {
    let d: any; try { d = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return; }
    if (!Array.isArray(d?.fires)) return;
    for (const row of d.fires.slice(0, MAX_FIRES)) {
      if (!Array.isArray(row)) continue;
      const [x, z, left, ash, born] = row;
      if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(left)) continue;
      const f = this.fires.find(q => q.state === 'off')!;
      this.lay(f, x, this.host.land.heightAt(x, z), z);
      f.left = Math.min(MAX_BURN, left); f.born = Number.isFinite(born) ? born : 0; this.seq = Math.max(this.seq, f.born + 1); f.lit = 1; f.spot.k = 1; f.state = 'lit';
      if (ash > 0) { this.toAsh(f); f.ash = ash; }
    }
    this.saveT = 0;
  }
}
