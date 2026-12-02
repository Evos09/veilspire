import * as THREE from 'three';
import { MOBS } from '../data/mobs.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { manifest, loadGLB, toon, toToon } from './Assets.js';
import { buildWeapon } from '../player/Weapons.js';
import { sites } from '../data/discovery.js';
export { loadManifest } from './Assets.js';
import { rng, hash } from './noise.js';
import { REGIONS, BOSS_SITES, TOWNS, WORLD } from '../data/world.js';
import { creature } from '../audio/Foley.js';
import { deaths, addDissolve, dissolveUniforms } from './MobDeath.js';
import { riverAt } from './Rivers.js';

let _glintTex = null;
/** Shared crisp starburst canvas texture for BotW-style pre-strike weapon-tip telegraph glints (built once). */
function telegraphTexture() {
  if (_glintTex) return _glintTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 30);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.22, 'rgba(255,235,170,0.92)');
  gr.addColorStop(0.55, 'rgba(255,130,60,0.35)');
  gr.addColorStop(1, 'rgba(255,80,20,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  // Crisp 4-point star flare spikes so the parry glint reads unmistakably at any combat distance
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.beginPath();
  g.moveTo(32, 2); g.lineTo(35, 29); g.lineTo(62, 32); g.lineTo(35, 35);
  g.lineTo(32, 62); g.lineTo(29, 35); g.lineTo(2, 32); g.lineTo(29, 29);
  g.closePath(); g.fill();
  _glintTex = new THREE.CanvasTexture(c);
  return _glintTex;
}

// ---------------------------------------------------------------- bodies
// Every archetype returns { root, parts, height }. `parts` are pivots the animator moves.
// Models face +X. These are the fallbacks shown until (or if) a creature's Blender model loads; every creature is a
// beast (data/mobs.js), so there are no insect or slime bodies any more.
const mat = (c, o = {}) => { const rest = { ...o }; delete rest.roughness; delete rest.metalness; delete rest.flatShading; return toon({ color: c, ...rest }); }; // cel-shaded
const mesh = (geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; return o; };
const pivot = (parent, x, y, z) => { const p = new THREE.Group(); p.position.set(x, y, z); parent.add(p); return p; };

function eyes(parent, x, y, spread, size, color) {
  const m = new THREE.MeshStandardMaterial({ color: '#111', emissive: color, emissiveIntensity: 2.5 });
  for (const s of [-1, 1]) parent.add(mesh(new THREE.SphereGeometry(size, 6, 4), m, x, y, s * spread));
}

const BODIES = {
  quadruped(def) {
    const [c1, c2] = def.colors, m1 = mat(c1), m2 = mat(c2), root = new THREE.Group(), parts = { legs: [] };
    const big = def.scale > 2 || /behemoth/.test(def.id);
    const body = mesh(new THREE.CapsuleGeometry(0.55, 1.3, 4, 8), m1, 0, 1.15, 0); body.rotation.z = Math.PI / 2; root.add(body);
    const neck = pivot(root, 0.95, 1.35, 0); parts.head = neck;
    neck.add(mesh(new THREE.BoxGeometry(0.7, 0.6, 0.6), m1, 0.35, 0.1, 0));
    neck.add(mesh(new THREE.BoxGeometry(0.45, 0.35, 0.42), m1, 0.8, -0.02, 0));
    eyes(neck, 0.62, 0.28, 0.22, 0.07, def.behavior === 'territorial' ? '#ff4030' : '#ffe080');
    if (/stag|aurox|behemoth|lizard|oryx/.test(def.id) || big) { // antlers / horns / tusks
      for (const s of [-1, 1]) {
        const h = pivot(neck, 0.35, 0.4, s * 0.25); h.rotation.x = s * 0.5;
        h.add(mesh(new THREE.ConeGeometry(0.08, 0.9, 5), m2, 0, 0.45, 0));
        const b = pivot(h, 0, 0.5, 0); b.rotation.z = -0.8; b.add(mesh(new THREE.ConeGeometry(0.06, 0.5, 5), m2, 0, 0.25, 0));
      }
    }
    if (/aurox/.test(def.id)) for (let i = 0; i < 5; i++) neck.add(mesh(new THREE.IcosahedronGeometry(0.28, 0), mat('#5aa040'), 0.3 + Math.cos(i) * 0.3, 1.2 + (i % 2) * 0.3, Math.sin(i * 2) * 0.6));
    for (let i = 0; i < 6; i++) root.add(mesh(new THREE.ConeGeometry(0.12, 0.45, 5), m2, -0.7 + i * 0.28, 1.75, 0)); // spines / mane
    const tail = pivot(root, -1.2, 1.3, 0); parts.tail = tail;
    const tm = mesh(new THREE.ConeGeometry(0.12, 0.8, 5), /fox/.test(def.id) ? mat(c2, { emissive: c2, emissiveIntensity: 0.8 }) : m1, -0.35, -0.1, 0);
    tm.rotation.z = Math.PI / 2 + 0.4; tail.add(tm);
    for (const [x, z] of [[0.7, 0.35], [0.7, -0.35], [-0.7, 0.35], [-0.7, -0.35]]) {
      const hip = pivot(root, x, 0.95, z); hip.add(mesh(new THREE.CylinderGeometry(0.12, 0.09, 0.95, 6), m1, 0, -0.47, 0)); parts.legs.push(hip);
    }
    return { root, parts, height: 2 };
  },
  wisp(def) { // a glowing floater: the fallback of the lantern ray and the spark lemur
    const [c1, c2] = def.colors, root = new THREE.Group(), parts = { motes: [] };
    const core = mesh(new THREE.IcosahedronGeometry(0.45, 1), new THREE.MeshStandardMaterial({ color: c1, emissive: c1, emissiveIntensity: 2.2 }), 0, 1.6, 0);
    root.add(core); parts.body = core;
    if (/ray/.test(def.id)) { // a flat diamond with a whip tail instead of an orb
      core.scale.set(1.9, 0.28, 1.5); core.material.emissiveIntensity = 0.5;
      const tail = mesh(new THREE.ConeGeometry(0.05, 1.6, 4), mat(c2, { emissive: c2, emissiveIntensity: 1.2 }), -1.4, 1.6, 0); tail.rotation.z = Math.PI / 2; root.add(tail);
    }
    const halo = mesh(new THREE.SphereGeometry(0.9, 12, 8), new THREE.MeshBasicMaterial({ color: c2, transparent: true, opacity: 0.18, depthWrite: false }), 0, 1.6, 0);
    halo.castShadow = false; root.add(halo); parts.halo = halo;
    for (let i = 0; i < 5; i++) { const p = pivot(root, 0, 1.6, 0); p.add(mesh(new THREE.OctahedronGeometry(0.08), new THREE.MeshBasicMaterial({ color: c2 }), 0.9, 0, 0)); p.rotation.set(i, i * 1.3, 0); parts.motes.push(p); }
    return { root, parts, height: 2.2 };
  },
  bird(def) {
    const [c1, c2] = def.colors, m1 = mat(c1), m2 = mat(c2, /prism|stormglass/.test(def.id) ? { metalness: 0.4, roughness: 0.2, emissive: c2, emissiveIntensity: 0.25 } : {}), root = new THREE.Group(), parts = { wings: [] };
    const drake = /drake/.test(def.id), glowWings = /owl/.test(def.id); // (the dusk owl's moon-pale wing bands)
    const body = mesh(new THREE.SphereGeometry(0.5, 10, 8), m1); body.scale.set(1.6, 0.8, 0.8); root.add(body);
    const head = pivot(root, 0.8, 0.25, 0); parts.head = head;
    head.add(mesh(new THREE.SphereGeometry(0.28, 8, 6), m1));
    const beak = mesh(new THREE.ConeGeometry(0.1, 0.4, 5), mat('#e0b040'), 0.3, -0.05, 0); beak.rotation.z = -Math.PI / 2; head.add(beak);
    eyes(head, 0.15, 0.1, 0.13, 0.05, drake ? '#ffa020' : '#fff');
    if (drake) for (const s of [-1, 1]) { const h = mesh(new THREE.ConeGeometry(0.05, 0.35, 4), m2, -0.1, 0.25, s * 0.12); h.rotation.z = 0.8; head.add(h); }
    for (const s of [-1, 1]) {
      const w = pivot(root, 0, 0.1, s * 0.3);
      const wg = new THREE.BoxGeometry(1.1, 0.05, 1.8); wg.translate(0, 0, s * 0.9);
      w.add(mesh(wg, glowWings ? new THREE.MeshStandardMaterial({ color: c1, emissive: c2, emissiveIntensity: 0.6, side: THREE.DoubleSide }) : m2));
      parts.wings.push(w);
    }
    root.add(mesh(new THREE.BoxGeometry(0.7, 0.05, 0.5), m2, -0.9, 0, 0));
    return { root, parts, height: 1.2 };
  },
  golem(def) {
    const [c1, c2] = def.colors, m1 = mat(c1, { roughness: 0.95 }), glow = mat(c2, { emissive: c2, emissiveIntensity: 1.8 }), root = new THREE.Group(), parts = { legs: [], arms: [] };
    const torso = pivot(root, 0, 1.8, 0); parts.torso = torso;
    torso.add(mesh(new THREE.DodecahedronGeometry(0.9, 0), m1, 0, 0.2, 0));
    torso.add(mesh(new THREE.IcosahedronGeometry(0.3, 0), glow, 0.7, 0.2, 0));
    const head = pivot(torso, 0.1, 1.05, 0); parts.head = head; head.add(mesh(new THREE.BoxGeometry(0.55, 0.5, 0.55), m1)); eyes(head, 0.28, 0.05, 0.12, 0.07, c2);
    if (/pyrelord/.test(def.id)) head.add(mesh(new THREE.ConeGeometry(0.4, 0.6, 7, 1, true), glow, 0, 0.5, 0));
    for (const s of [-1, 1]) {
      const sh = pivot(torso, 0, 0.5, s * 1.05); sh.add(mesh(new THREE.DodecahedronGeometry(0.35, 0), m1)); sh.add(mesh(new THREE.BoxGeometry(0.45, 1.3, 0.45), m1, 0, -0.75, 0));
      sh.add(mesh(new THREE.DodecahedronGeometry(0.38, 0), m1, 0, -1.5, 0)); parts.arms.push(sh);
      const hip = pivot(root, 0, 1.1, s * 0.45); hip.add(mesh(new THREE.BoxGeometry(0.5, 1.1, 0.5), m1, 0, -0.55, 0)); parts.legs.push(hip);
    }
    return { root, parts, height: 3.2 };
  },
  serpent(def) {
    const [c1, c2] = def.colors, root = new THREE.Group(), parts = { segs: [] }, n = 14;
    const lit = /moray|matriarch/.test(def.id);
    for (let i = 0; i < n; i++) {
      const r = 0.45 * (1 - i / (n + 4));
      const s = mesh(new THREE.SphereGeometry(r, 8, 6), mat(i % 3 === 0 ? c2 : c1, i % 3 === 0 && lit ? { emissive: c2, emissiveIntensity: 1.2 } : {}), -i * 0.55, 0.45, 0);
      root.add(s); parts.segs.push(s);
    }
    const head = parts.segs[0];
    head.scale.set(1.5, 1.1, 1.2);
    const jaw = mesh(new THREE.ConeGeometry(0.25, 0.5, 6), mat(c1), 0.45, -0.05, 0); jaw.rotation.z = -Math.PI / 2; head.add(jaw);
    eyes(head, 0.25, 0.2, 0.2, 0.07, c2);
    if (/matriarch/.test(def.id)) for (let i = 0; i < 5; i++) head.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 8), mat('#4a8a3a'), Math.cos(i) * 0.2, 0.4, Math.sin(i * 2) * 0.25));
    if (/thornwyrm/.test(def.id)) for (let i = 0; i < n; i += 2) parts.segs[i].add(mesh(new THREE.ConeGeometry(0.08, 0.5, 4), mat(c2), 0, 0.4, 0));
    return { root, parts, height: 1 };
  },
  humanoid(def) {
    const [c1, c2] = def.colors, m1 = mat(c1, { metalness: /brass|automaton|sentinel|knight/.test(def.id) ? 0.6 : 0.1 }), m2 = mat(c2, { emissive: c2, emissiveIntensity: 0.6 });
    const root = new THREE.Group(), parts = { legs: [], arms: [] };
    const torso = pivot(root, 0, 1.45, 0); parts.torso = torso;
    torso.add(mesh(new THREE.BoxGeometry(0.45, 0.8, 0.7), m1, 0, 0.25, 0));
    const head = pivot(torso, 0, 0.9, 0); parts.head = head;
    if (/gardener/.test(def.id)) {
      head.add(mesh(new THREE.SphereGeometry(0.22, 12, 8), mat('#f4f0ea', { roughness: 0.3, flatShading: false })));
      head.add(mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.04, 16), mat('#d8c890'), 0, 0.15, 0));
      head.add(mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.2, 12), mat('#d8c890'), 0, 0.25, 0));
      torso.add(mesh(new THREE.ConeGeometry(0.55, 1.4, 10), m1, 0, -0.3, 0));
    } else {
      head.add(mesh(new THREE.BoxGeometry(0.35, 0.38, 0.35), m1));
      head.add(mesh(new THREE.BoxGeometry(0.05, 0.08, 0.2), new THREE.MeshStandardMaterial({ color: '#111', emissive: c2, emissiveIntensity: 3 }), 0.18, 0.02, 0));
    }
    if (/knight/.test(def.id)) for (let i = 0; i < 6; i++) torso.add(mesh(new THREE.IcosahedronGeometry(0.1, 0), m2, 0.25, Math.sin(i) * 0.4 + 0.3, Math.cos(i * 2) * 0.3));
    for (const s of [-1, 1]) {
      const sh = pivot(torso, 0, 0.6, s * 0.45); sh.add(mesh(new THREE.BoxGeometry(0.18, 0.8, 0.18), m1, 0, -0.4, 0)); parts.arms.push(sh);
      const hip = pivot(root, 0, 0.95, s * 0.18); hip.add(mesh(new THREE.BoxGeometry(0.2, 0.95, 0.2), m1, 0, -0.47, 0)); parts.legs.push(hip);
    }
    if (def.weapon) { // the beast-folk's real sword (the one it drops), held forward in the right hand (+Z side)
      const sword = buildWeapon(def.weapon, false); sword.position.set(0.05, -0.78, 0); sword.rotation.z = Math.PI * 0.55;
      parts.arms[1].add(sword); parts.weapon = sword;
    } else if (!def.native) { // Wardens: a plain blade (the Gardener's shears); native beast-folk without a sword fight bare-fisted
      const weapon = /gardener/.test(def.id) ? new THREE.BoxGeometry(0.06, 1.6, 0.25) : new THREE.BoxGeometry(0.08, 1.3, 0.12);
      parts.arms[1].add(mesh(weapon, mat('#c8c8d0', { metalness: 0.9, roughness: 0.2 }), 0.2, -0.9, 0));
    }
    return { root, parts, height: 2.4 };
  },
};

// ---------------------------------------------------------------- level scaling
// Field mobs follow the player's level (Combat.scaleMobs), so no region is out of reach: each species sits at the player's
// level -1 .. +2, by how tough it is among its region's mobs. Wardens (bosses) keep their fixed level.
const LEVEL_OFFSET = {};
for (const r of REGIONS) {
  const lv = r.mobs.map(([id]) => MOBS[id]?.level ?? 1), min = Math.min(...lv);
  for (const [id] of r.mobs) if (MOBS[id]) LEVEL_OFFSET[id] = Math.min(2, (MOBS[id].level - min) - 1);
}
/** Stat multiplier of a level (hp and attack grow ~15% per level). */
export const levelScale = lv => 1 + 0.15 * (lv - 1);

// ---------------------------------------------------------------- labels
function label(def, level = def.level) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d'), boss = def.behavior === 'warden';
  g.font = `bold ${boss ? 44 : 40}px Segoe UI, sans-serif`; g.textAlign = 'center';
  g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,.75)';
  g.strokeText(def.name, 256, 52); g.fillStyle = boss ? '#ff6a6a' : def.behavior === 'territorial' ? '#ffb070' : '#e8f0ff'; g.fillText(def.name, 256, 52);
  const lvText = lv => {
    g.clearRect(0, 64, 512, 36); g.font = 'bold 30px Segoe UI, sans-serif'; g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,.75)';
    g.strokeText(`Lv ${lv}`, 256, 92); g.fillStyle = '#ffe070'; g.fillText(`Lv ${lv}`, 256, 92);
  };
  lvText(level);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
  s.scale.set(4, 1, 1); s.renderOrder = 10;
  s.userData.bar = f => {
    g.clearRect(130, 100, 252, 16);
    g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(136, 102, 240, 11);
    g.fillStyle = boss ? '#e03040' : f < 0.3 ? '#e0a030' : '#40d060'; g.fillRect(138, 104, 236 * Math.max(0, f), 7);
    tex.needsUpdate = true;
  };
  s.userData.poise = p => {
    g.clearRect(130, 116, 252, 11);
    g.fillStyle = 'rgba(0,0,0,.65)'; g.fillRect(136, 117, 240, 7);
    g.fillStyle = p <= 0.01 ? '#ff3040' : p < 0.35 ? '#ffb030' : '#f0d868';
    g.fillRect(138, 118, 236 * Math.max(0, Math.min(1, p)), 5);
    tex.needsUpdate = true;
  };
  s.userData.level = lv => { lvText(lv); tex.needsUpdate = true; };
  let lastAlert = '';
  s.userData.alert = mark => {
    if (mark === lastAlert) return;
    lastAlert = mark;
    g.clearRect(410, 0, 102, 92);
    if (mark) {
      g.font = '900 62px Segoe UI, sans-serif'; g.textAlign = 'center';
      g.lineWidth = 10; g.strokeStyle = 'rgba(0,0,0,.85)';
      g.strokeText(mark, 462, 66);
      g.fillStyle = mark === '!' ? '#ff4438' : '#ffd84a';
      g.fillText(mark, 462, 66);
    }
    tex.needsUpdate = true;
  };
  s.userData.bar(1);
  s.userData.poise(1);
  return s;
}

// ---------------------------------------------------------------- AI-generated GLB override
function glbFor(def) {
  const key = manifest.mobs?.[def.id] ? def.id : def.variantOf;
  const path = key && manifest.mobs?.[key];
  return path ? loadGLB(path, `mob model "${key}"`) : null; // resolves to null if it fails: the procedural body stays
}

// ---------------------------------------------------------------- Mob
// Movement is a pure function of (seed, world time), so every multiplayer client that shares the
// server clock sees the same mob in the same place without any mob network traffic.
const SPEED = { grazer: 2.2, roamer: 3, territorial: 3.4, warden: 1.2, floater: 1.6 };
const ARENA_FLOOR = 45; // m from its heart: how far a Warden follows you (its arena's floor; the rim stands from 47 m)
const SWIMMER = /otter|lurker|matriarch|moray/;
const inTown = (x, z) => TOWNS.some(t => Math.hypot(x - t.p[0], z - t.p[1]) < t.r + 10);
const _s = new THREE.Vector3(), _s2 = new THREE.Vector3(), _probe = new THREE.Vector3(); // (scratch)
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _n = new THREE.Vector3(), _c = new THREE.Vector3(), _m4 = new THREE.Matrix4(), _box = new THREE.Box3(), _col = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), smooth = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
/** Lightweight obstacle + deep-water hazard probe for grounded mobs (zero allocations). */
function mobHazard(x, y, z, r, land, colliders, swimmer, airborne) {
  if (airborne) return false;
  if (colliders?.inside(x, y + Math.min(1.1, Math.max(0.55, r * 0.8)), z, Math.max(0.28, r * 0.62))) return true;
  if (!swimmer) {
    const h = land.heightAt(x, z);
    if (h < -0.35) return true; // deep sea
    const rv = riverAt(x, z);
    if (rv && rv.d <= rv.hw + 0.25 && rv.L - h > 0.65) return true; // deep river channel
  }
  return false;
}
// The Death clip's last pose of each kind (Mob.measureDeath): the lying body's box in the group's frame, before its scale
const POSE = new Map();
// beasts whose Death rolls onto the right side (tools/blender/beasts/quadruped.py); the sprawlers belly-flop instead
const ROLL = new Set(['hoofed', 'paw', 'hopper', 'otter']);
const GRAVITY = 11, MAX_TILT = 0.7, GRID = new Float32Array(9), UNDER = new Float32Array(96); // m/s² for a body dropping out of the air; rad: the steepest ground a body lies along (40°)
// Hit radius of a native beast as a fraction of its standing height, by body shape (data/mobs.js `shape`): long, low
// bodies (lizards, otters, the sand wyrm, the manta's wings) reach much further from their centre than they stand tall;
// beast-folk on two legs are slim.
const RADIUS = { hoofed: 0.45, paw: 0.45, hopper: 0.4, sprawl: 0.75, otter: 0.7, upright: 0.3, brute: 0.35, knuckle: 0.4,
  bird: 0.5, bat: 0.5, drake: 0.6, manta: 1.3, glider: 0.5, wyrm: 1.0 };

export class Mob {
  constructor(def, home, zoneR, land, seed) {
    this.def = def; this.land = land; this.home = home.clone(); this.zoneR = zoneR; this.seed = seed;
    const r = rng(seed);
    const body = (BODIES[def.archetype] ?? BODIES.quadruped)(def);
    this.parts = body.parts; this.bodyH = body.height;
    if (def.native && def.archetype !== 'wisp') { // fallback body at the beast's real height, so it matches the model it stands in for
      body.root.scale.setScalar(def.height / body.height); this.bodyH = def.height; // (wisps: their height is mostly hover)
      this.parts.weapon?.scale.setScalar(body.height / def.height); // its sword stays real-size, as on the model and in the bag
    }
    this.weapon = this.parts.weapon ?? null; // the sword it carries (hidden once it has dropped it: die / revive)
    this.group = new THREE.Group(); this.group.name = def.id;
    this.model = body.root;
    this.group.add(this.model);
    this.group.scale.setScalar(def.scale * (0.9 + r() * 0.2));
    this.label = label(def);
    this.label.position.y = this.bodyH + 0.9 + (def.archetype === 'wisp' ? 0.4 : 0);
    this.label.scale.multiplyScalar(1 / Math.max(1, def.scale * 0.5));
    this.group.add(this.label);
    this.group.traverse(o => { o.userData.mob = this; });
    this.pos = home.clone(); this.heading = r() * Math.PI * 2; this.phase = r() * 10;
    this.period = 12 + r() * 10; this.flyH = 18 + r() * 25;
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3();
    // combat
    this.id = seed; this.boss = def.behavior === 'warden';
    this.maxHp = Math.round(def.hp * (this.boss ? 0.72 : 1.15)); this.hp = this.maxHp;
    this.maxPoise = this.boss ? 300 : Math.round(THREE.MathUtils.clamp(def.hp * 0.55, 75, 200)); this.poise = this.maxPoise;
    this.guardBreakT = 0; this.staggerT = 0;
    this.level = def.level; this.atk = def.atk; this.levelOffset = LEVEL_OFFSET[def.id] ?? 0;
    this.dead = false; this.gone = false; this.aggro = null; this.atkT = 0; this.cool = 0.6; this.hits = 0; this.flash = 0; this.leashT = 0;
    this.atkKind = 'normal'; this.atkWindup = 0.54; this.atkDur = 0.96; this.comboLeft = 0;
    this.strafeDir = r() < 0.5 ? -1 : 1; this.strafeT = 1.4 + r() * 1.4;
    this.evadeT = 0; this.evadeDir = 1; this.evadeCool = 0;
    this.leanZ = 0; this.leanX = 0; this.lungeOff = 0; this.recoil = 0;
    this.staggerDip = 0; this._rear = 0; this._lunge = 0; this.glint = null;
    this.aware = 0; this.alertT = 0; this.investigatePos = null;
    this.kbVx = 0; this.kbVz = 0; // live directional knockback impulse velocity
    this.leashPos = new THREE.Vector3(); this.deathT = 0;
    this.radius = def.native ? Math.max(0.35, (RADIUS[def.shape] ?? 0.45) * def.height * def.scale * (this.boss ? 1.15 : 1))
      : (def.archetype === 'serpent' ? 1.2 : def.archetype === 'golem' ? 1 : 0.7) * def.scale;
    this.reach = this.radius + 1.3 + (this.boss ? def.scale * 0.5 : 0) + (def.weapon ? 0.4 * def.scale : 0); // (a sword reaches further than claws)
    this.collectMats();
    // death (die / updateDead): the crumble's uniforms, where the killing blow came from, the fall worked out at death
    this.dis = dissolveUniforms(); this.prepDissolve();
    this.blowX = 0; this.blowZ = 0; this.hasBlow = false; this.dP = null; this.deathK = 0; this.decayAt = Infinity;
    this.landed = false; this.still = false; this.noShadow = false; this.mirror = false;
    const p = glbFor(def);
    if (p) this.modelReady = p.then(scene => scene && this.useGLB(scene)).catch(e => { // a model that loads but can't be used: keep the procedural body
      if (!this.isGLB) this.mixer = this.actions = this.animW = undefined;
      console.error(`mob "${def.id}": model unusable, keeping the procedural body`, e);
    });
  }
  get airborne() { return this.def.behavior === 'flyer' || this.def.behavior === 'floater'; }
  /** Under 1: this point is inside the body (an upright ellipse round its heading, as tall as the model). Only for `solid` mobs. */
  inBody(x, y, z) {
    if (y > this.pos.y + this.bodyTop || y < this.pos.y - 1) return 99;
    const dx = x - this.pos.x, dz = z - this.pos.z, s = Math.sin(this.heading), c = Math.cos(this.heading);
    const a = (dx * s + dz * c) / this.bodyA, b = (dx * c - dz * s) / this.bodyB; return a * a + b * b;
  }
  useGLB(scene) {
    const d = this.def, m = SkeletonUtils.clone(scene); // skinned meshes need their own skeleton per monster
    const box = new THREE.Box3().setFromObject(m), size = box.getSize(new THREE.Vector3());
    // tools/blender/beasts stamps its models (scene extras `beast`): real metres, and the ground speed of the Walk / Run cycles
    this.gait = scene.userData.beast ?? null;
    let k = this.bodyH / Math.max(size.y, 0.001) * (d.archetype === 'serpent' ? 2 : 1);
    // a stamped beast keeps its own size (the group applies def.scale); an older file of any size is fitted to the spec
    // height (its size alone cannot tell: the old wolf file stands 1.56x the spec height, the old stag 1.32x)
    if (d.native) k = this.gait ? 1 : d.height / Math.max(size.y, 0.001);
    m.scale.setScalar(k); m.position.y = -box.min.y * k;
    m.rotation.y = Math.PI / 2; // glTF models face +Z; ours face +X
    const clips = scene.userData.clips || [];
    if (clips.length) { // rigged Blender model: Idle / Walk / (Run) / Attack / Hit / Death
      this.mixer = new THREE.AnimationMixer(m); this.actions = {}; this.animW = {};
      for (const c of clips) { const a = this.mixer.clipAction(c); a.setEffectiveWeight(0); a.play(); this.actions[c.name] = a; }
      m.traverse(o => { if (o.isSkinnedMesh) o.frustumCulled = false; });
    }
    m.traverse(o => { if (o.isMesh) { o.castShadow = true; o.userData.mob = this; } });
    m.traverse(o => { if (o.isMesh) o.material = toToon(o.material.clone()); });
    this.group.remove(this.model); this.model = m; this.group.add(m); this.parts = {}; this.isGLB = true;
    if (d.native) { this.bodyH = size.y * k; this.label.position.y = this.bodyH + 0.9; } // name tag just above the real model
    // the body as a solid for the camera and for not standing inside it: a Warden is 8 m tall, its mesh is black from within
    const gs = k * this.group.scale.x; this.solid = !this.airborne && size.y * gs > 2.6;
    this.bodyA = Math.max(size.z, 0.1) * gs * 0.42; this.bodyB = Math.max(size.x, 0.1) * gs * 0.42; this.bodyTop = size.y * gs;
    this.collectMats(); this.prepDissolve();
    // the sword in its right hand: the player's convention (Player.js makeRigged), the bone's +Y runs from the grip along
    // the blade. Added after collectMats so hit flashes and the death fade leave its (shared) materials alone.
    this.weapon = null;
    const hand = d.weapon && m.getObjectByName('weapon_R');
    if (hand) {
      const grip = new THREE.Group(); grip.rotation.z = Math.PI; grip.add(buildWeapon(d.weapon, false)); hand.add(grip);
      // a real-size sword in the model's metres, even if the rig carries a scale of its own (an unapplied armature scale)
      m.updateMatrixWorld(true);
      const rel = _s.setFromMatrixScale(hand.matrixWorld).x / Math.max(1e-6, _s2.setFromMatrixScale(m.matrixWorld).x);
      if (Math.abs(rel - 1) > 0.01) grip.scale.setScalar(1 / rel);
      grip.traverse(o => { o.userData.mob = this; });
      grip.visible = !this.dead; this.weapon = grip;
    }
  }
  // deterministic waypoint k inside the home zone (falls back to home if it lands in water or a town)
  waypoint(k, out) {
    const a = hash(this.seed, k, 1) * Math.PI * 2, d = Math.sqrt(hash(this.seed, k, 2)) * this.zoneR;
    const x = this.home.x + Math.cos(a) * d, z = this.home.z + Math.sin(a) * d;
    const y = this.land.heightAt(x, z);
    if ((!this.airborne && y < (SWIMMER.test(this.def.id) ? -3 : 0.3)) || inTown(x, z)) return out.copy(this.home);
    return out.set(x, y, z);
  }
  // blend the rigged model's clips smoothly from AI state with non-linear anticipation/strike/recovery curves
  animateRig(t, moving) {
    const dt = this._lastT == null ? 0 : Math.min(0.1, Math.max(0, t - this._lastT)); this._lastT = t;
    const A = this.actions, L = this.clipList ??= Object.entries(A), target = this.target ??= {}, timed = this.timed ??= {};
    for (let i = 0; i < L.length; i++) { const n = L[i][0]; target[n] = 0; timed[n] = -1; }
    const stunned = (this.guardBreakT ?? 0) > 0 || (this.staggerT ?? 0) > 0;
    if (this.dead) { // the blow's flinch carries into the fall (updateDead times both)
      target.Death = 1; timed.Death = this.deathK;
      const st = this.dP?.stag ?? 0.14; if (A.Hit && this.deathT < st) { target.Hit = 0.85 * (1 - this.deathT / st); timed.Hit = 0.3 + 0.7 * this.deathT / st; }
    } else if (stunned) {
      if (A.Hit) { target.Hit = 0.65; timed.Hit = 0.42 + Math.sin(t * 5 + this.phase) * 0.08; }
      target.Idle = 0.55;
    } else if (this.atkT > 0) {
      target.Attack = 1;
      const wu = this.atkWindup || (this.boss ? 0.85 : 0.54);
      const rec = Math.max(0.28, (this.atkDur || wu + 0.42) - wu);
      // Non-linear BotW telegraph curve: coiled anticipation -> brief readable peak-windup hold -> explosive strike -> smooth follow-through
      let ak;
      if (this.atkT < wu) {
        const u = Math.min(1, this.atkT / wu);
        // Reach peak anticipation by u=0.68 and hold coiled through the final telegraph glint window so parries feel crisp and fair
        ak = u < 0.68 ? 0.45 * (1 - Math.pow(1 - u / 0.68, 2.2)) : 0.45 + 0.04 * ((u - 0.68) / 0.32);
      } else {
        const u = Math.min(1, (this.atkT - wu) / rec);
        ak = 0.49 + 0.51 * Math.pow(u, 0.52); // explosive snap through impact, ease into recovery
      }
      timed.Attack = Math.min(0.999, ak);
    } else {
      const running = moving && (this.aggro && !this._strafing && A.Run);
      target[!moving ? 'Idle' : running ? 'Run' : 'Walk'] = 1;
    }
    if (this.flash > 0 && !this.dead && !stunned) {
      target.Hit = Math.max(target.Hit ?? 0, this.atkT > 0 ? 0.38 : 0.78);
      timed.Hit = Math.min(0.99, 1 - this.flash / 0.16);
    }
    const snap = this.dead && this.mirror;
    for (let i = 0; i < L.length; i++) {
      const n = L[i][0], a = L[i][1], w = this.animW[n] ?? 0, tw = target[n];
      const rate = this.dead ? 24 : n === 'Attack' ? (tw > w ? 18 : 11) : n === 'Hit' ? 20 : 10;
      const nw = snap ? tw : w + (tw - w) * Math.min(1, dt * rate);
      this.animW[n] = nw < 0.002 ? 0 : nw; a.setEffectiveWeight(this.animW[n]);
      if (timed[n] >= 0) { a.timeScale = 0; a.time = timed[n] * a.getClip().duration * 0.999; }
      else a.timeScale = this.clipRate(n);
    }
    this.mixer.update(dt);
  }
  // playback speed of a looping clip. A stamped beast knows the ground speed its Walk / Run cycle was made for (m/s at
  // the model's size), so it plays at the pace the mob really moves (wandering, or chasing: updateAggro) and its feet do
  // not slide; flyers and other models keep the old guess.
  clipRate(n) {
    const d = this.def, base = SPEED[d.behavior] || 2.5, made = n === 'Walk' ? this.gait?.walk_speed : n === 'Run' ? this.gait?.run_speed : 0;
    if (!(made > 0) || this.airborne) return n === 'Walk' ? Math.min(2, 0.6 + base * 0.25) : 1;
    const v = base * Math.sqrt(d.scale) * (this.aggro ? 1.9 * (this.boss ? 1.6 : 1) : 1);
    return THREE.MathUtils.clamp(v / (made * this.model.scale.x * this.group.scale.x), 0.5, 2);
  }
  // ---------------------------------------------------------------- combat
  collectMats() {
    this.mats = [];
    this.model.traverse(o => { if (o.isMesh && o.material.emissive) { o.material.forceSinglePass = true; this.mats.push({ m: o.material, e: o.material.emissive.clone(), i: o.material.emissiveIntensity, o: o.material.opacity, tr: o.material.transparent }); } }); // (forceSinglePass: a two-sided material fading out in death was drawn twice, its shader rebuilt each time: a stall at the first kill)
  }
  // returns true if this hit killed it
  damage(dmg) {
    if (this.dead) return false;
    this.hp = Math.max(0, this.hp - dmg); this.flash = 0.16; this.recoil = 1; this.label.userData.bar(this.hp / this.maxHp);
    if (this.hp <= 0) { this.die(); return true; }
    creature(this, 'hurt'); // (its cry, placed where it stands: audio/Foley.ts)
    return false;
  }
  /** Scale a field mob to `level` (hp, attack, label); its health keeps the same fraction. Bosses ignore it. */
  setLevel(level) {
    if (this.boss || level === this.level) return;
    const k = levelScale(level) / levelScale(this.def.level), f = this.hp / this.maxHp;
    this.level = level; this.atk = this.def.atk * k;
    this.maxHp = Math.round(this.def.hp * k); this.hp = Math.round(f * this.maxHp);
    this.label.userData.level(level); this.label.userData.bar(this.hp / this.maxHp);
  }
  setHp(hp) { this.hp = hp; this.label.userData.bar(hp / this.maxHp); if (hp <= 0 && !this.dead) this.die(); else if (hp > 0 && this.dead) this.revive(); }
  die() {
    this.dead = true; this.deathT = 0; this.aggro = null; this.atkT = 0; this.setFlash(null, 0); this.setGlint(0);
    this.landed = false; this.still = false; this.noShadow = false; this.deathK = 0; this.decayAt = Infinity;
    creature(this, 'death');
    if (!this.land) return; // (a model shown on its own, the gallery: no ground to fall on)
    this.planDeath();
    if (this.boss) this.decayAt = this.dP.landT + 1.1; else deaths?.add(this); // (a Warden goes into light soon after its fall; a body lies a while)
    this.soulAt = Math.round((this.decayAt + 0.7) * 1000); // (story/Story.js: a Warden's soul speaks as its body goes)
  }
  /** Dead and already gone, with no fall (a kill from before you joined, a Warden slain earlier: player/Combat.js). */
  dieQuiet() {
    this.dead = true; this.gone = true; this.deathT = 99; this.aggro = null; this.atkT = 0; this.decayAt = 0; this.still = true;
    this.label.userData.bar?.(0);
  }
  revive() {
    this.dead = false; this.gone = false; this.hp = this.maxHp; this.label.userData.bar(1);
    this.model.rotation.x = 0; this.group.quaternion.identity(); this.group.rotation.set(0, this.heading - Math.PI / 2, 0);
    if (this.mirror) { this.model.scale.x = Math.abs(this.model.scale.x); this.mirror = false; }
    const D = this.dis.uDis.value; D.x = D.z = 0;
    this.landed = this.still = this.noShadow = false; this.deathK = 0; this.decayAt = Infinity;
    if (this.weapon) this.weapon.visible = true;
    for (const s of this.mats) { s.m.opacity = s.o; s.m.transparent = s.tr; }
    deaths?.remove(this);
  }
  /** Where the blow that may kill it comes from (player/Combat.js strike: the player; an arrow: back along its flight; online: the killer). */
  blowFrom(x, z) { this.blowX = x; this.blowZ = z; this.hasBlow = true; }
  /** The crumble (world/MobDeath.ts) on every lit material of the body, driven by this mob's own uniforms; not its sword's (shared). */
  prepDissolve() {
    const skip = this.parts?.weapon, U = this.dis; let w = 0;
    const walk = o => {
      if (o === skip) return;
      if (o.isMesh) for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (addDissolve(m, U) && !w) w = o.getWorldScale(_s).x;
      for (const c of o.children) walk(c);
    };
    this.group.updateMatrixWorld(true); walk(this.model);
    // about four cells to the metre on a man-sized body, whatever units its model is in; coarser on a big one (on a
    // Warden's 8 m the same cells read as confetti)
    U.uDis.value.w = 4.5 * (w || 1) / Math.max(1, Math.sqrt(this.bodyH * this.group.scale.x / 1.6));
  }
  /** Length of the Death clip it falls with (s), 0 for none (the procedural bodies topple instead). Duelist has its own. */
  deathClip() { return this.actions?.Death?.getClip().duration ?? 0; }
  /** Pose the body at this point of its fall (deathK 0..1 through the Death clip). Duelist poses its human rig instead. */
  deathPose(dt) { if (this.mixer) this.animateRig((this._lastT ?? 0) + dt, false); }
  /**
   * The Death clip's last pose, measured once per kind (at load, main.ts warmShaders; else at its first death): the box
   * the lying body fills in the group's frame (before its scale), and how far into the clip it is down. Sampled from the
   * skinned vertices themselves, so a clip that ends a little off the ground is laid on it all the same.
   */
  measureDeath() {
    const key = this.poseKey(); if (POSE.has(key)) return POSE.get(key);
    const meshes = this.deathMeshes(); if (!meshes?.length) return null;
    this.group.updateMatrixWorld(true); _m4.copy(this.group.matrixWorld).invert();
    const K = 10, cy = [], b = _box.makeEmpty(), last = [];
    for (let k = 0; k <= K; k++) {
      this.poseAt(k / K); this.model.updateMatrixWorld(true);
      let sum = 0, n = 0;
      for (const mesh of meshes) {
        const cnt = mesh.geometry.attributes.position.count, step = Math.max(1, Math.floor(cnt / 260));
        for (let i = 0; i < cnt; i += step) { mesh.getVertexPosition(i, _s).applyMatrix4(mesh.matrixWorld).applyMatrix4(_m4); sum += _s.y; n++; if (k === K) { b.expandByPoint(_s); last.push(_s.x, _s.y, _s.z); } }
      }
      cy.push(sum / Math.max(1, n));
    }
    this.poseAt(-1); const dur = this.deathClip();
    let landK = 1; for (let k = 0; k <= K; k++) if (cy[k] <= cy[K] + 0.15 * (cy[0] - cy[K])) { landK = Math.max(0.3, k / K); break; }
    // what it lies on: the points of its underside (the lowest eighth of it), at most 32, to lay it on the real ground
    const under = []; for (let i = 0; i < last.length; i += 3) if (last[i + 1] < b.min.y + 0.125 * (b.max.y - b.min.y)) under.push(last[i], last[i + 1], last[i + 2]);
    const every = Math.max(1, Math.ceil(under.length / 3 / 32)), bottom = [];
    for (let i = 0; i < under.length; i += 3 * every) bottom.push(under[i], under[i + 1], under[i + 2]);
    const P = { cx: (b.min.x + b.max.x) / 2, cz: (b.min.z + b.max.z) / 2, minY: b.min.y, maxY: b.max.y, hx: (b.max.x - b.min.x) / 2, hz: (b.max.z - b.min.z) / 2, landK, dur, bottom: new Float32Array(bottom) };
    POSE.set(key, P);
    return P;
  }
  /** Which measured pose is its own (world/Duelist.js: by its look). */
  poseKey() { return this.def.id; }
  /** The meshes its lying pose is measured on (the skinned body; not its sword), or null without a Death clip. */
  deathMeshes() {
    if (!this.isGLB || !this.actions?.Death) return null;
    const M = []; this.model.traverse(o => { if (o.isSkinnedMesh) M.push(o); }); return M;
  }
  /** Pose the body k (0..1) through its Death clip for measuring; k < 0: done (the next animateRig poses it again). */
  poseAt(k) {
    const D = this.actions.Death;
    if (k < 0) { D.time = 0; return; }
    for (const [, a] of this.clipList ??= Object.entries(this.actions)) a.setEffectiveWeight(a === D ? 1 : 0);
    D.timeScale = 0; D.time = k * D.getClip().duration * 0.999; this.mixer.update(0);
  }
  /** The way its Death clip falls, from where it faces (rad): a biped onto its back, a rolling beast onto its right side. */
  fallOff(plan) { return plan === 'biped' ? Math.PI : this.isGLB && plan === 'quadruped' && ROLL.has(this.def.shape) ? -Math.PI / 2 : Math.PI; }
  /** Without a measured Death pose (a human duelist, a procedural body): the standing body laid down behind its feet. */
  standingPose() {
    const G = this.group, v = this.model.visible, q = _q.copy(G.quaternion); _c.copy(G.position); _s.copy(G.scale);
    this.model.visible = true; G.position.set(0, 0, 0); G.quaternion.identity(); G.scale.set(1, 1, 1); G.updateMatrixWorld(true); // (in its own frame: a box taken turned and turned back grows)
    const b = _box.setFromObject(this.model); this.model.visible = v; G.position.copy(_c); G.quaternion.copy(q); G.scale.copy(_s); G.updateMatrixWorld(true);
    const h = Math.max(0.3, b.max.y - b.min.y), fz = Math.max(0.15, (b.max.z - b.min.z) / 2), fx = Math.max(0.15, (b.max.x - b.min.x) / 2);
    return { cx: -h * 0.48, cz: 0, minY: 0, maxY: fz * 1.4, hx: h / 2, hz: fz, landK: 0.75, dur: this.deathClip() || 1.1, h, fx, fz }; // (fx, fz: half its length and width standing)
  }
  /**
   * Work out the fall when it dies: which way (away from the killing blow), how far it is knocked, how long it takes
   * (heavier bodies fall slower), and where and how it will lie (along the slope under it, on the water if it dies in
   * the sea). Kept in this.dP, made once per mob and reused.
   */
  planDeath() {
    const d = this.def, s = this.group.scale.x, L = this.land;
    const P = this.dP ??= { b: new THREE.Vector3(), start: new THREE.Vector3(), end: new THREE.Vector3(), rest: new THREE.Vector3(), at: new THREE.Vector3(), c: new THREE.Vector3(), h: new THREE.Vector3(),
      qTilt: new THREE.Quaternion(), qEnd: new THREE.Quaternion(), yaw0: 0, dYaw: 0, K: 0, stag: 0, clip: 1, landK: 0.75, landT: 1, stillT: 2, decay: 2.4, size: 1,
      air: false, y: 0, vy: 0, landedAt: 0, rigid: false, th: 0, om: 0, w: 0, axis: new THREE.Vector3(), look: null, emit: 0 };
    const size = P.size = this.bodyH * s; // (standing height, m)
    const plan = d.plan ?? (d.archetype === 'humanoid' ? 'biped' : d.archetype), off = this.fallOff(plan);
    let bx = this.pos.x - this.blowX, bz = this.pos.z - this.blowZ, bl = Math.hypot(bx, bz);
    if (!this.hasBlow || bl < 1e-3) { bx = Math.sin(this.heading + off); bz = Math.cos(this.heading + off); bl = 1; } // (no word of the blow: it falls the way its clip does)
    this.hasBlow = false; P.b.set(bx / bl, 0, bz / bl);
    const toward = Math.atan2(P.b.x, P.b.z);
    const clip = this.deathClip(), pose = this.measureDeath() ?? this.standingPose();
    P.rigid = !clip;
    // turn as it staggers so the clip's fall goes away from the blow: a biped falls on its back, a rolling beast onto
    // its right side, or mirrored onto its left, whichever is the shorter turn; the rest just fall where they stand
    // (a procedural body, without a clip, topples the same ways: a biped over its heels, anything else onto a side)
    let want = this.heading, cap = 0, side = 0;
    this.mirror = false;
    if ((P.rigid && plan !== 'biped') || (this.isGLB && plan === 'quadruped' && ROLL.has(d.shape))) {
      const r = toward + Math.PI / 2, l = toward - Math.PI / 2; side = Math.abs(wrap(l - this.heading)) < Math.abs(wrap(r - this.heading)) ? -1 : 1;
      this.mirror = !P.rigid && side < 0; want = side > 0 ? r : l; cap = this.boss ? 0.5 : 1.1;
    } else if (plan === 'biped') { want = toward - off; cap = this.boss ? 0.5 : 1.75; } // (on its back: facing the blow; a human falls on its face, world/Duelist.js)
    if (this.mirror) this.model.scale.x = -Math.abs(this.model.scale.x);
    P.yaw0 = this.heading; P.dYaw = THREE.MathUtils.clamp(wrap(want - this.heading), -cap, cap);
    const heavy = this.boss ? 2.1 : THREE.MathUtils.clamp(Math.sqrt(size / 1.7), 1, 1.6);
    P.stag = this.boss ? 0.4 : 0.14; P.clip = (pose.dur || 1.2) * heavy; P.landK = pose.landK;
    P.landT = P.stag * 0.5 + P.landK * P.clip; P.stillT = P.stag * 0.5 + P.clip + 0.3; P.decay = this.boss ? 3.6 : 2.4;
    P.K = this.boss ? 0.3 : THREE.MathUtils.clamp(1.15 - size * 0.18, 0.25, 0.9);
    P.start.copy(this.pos); P.end.copy(this.pos).addScaledVector(P.b, P.K);
    const ground = L.heightAt(P.end.x, P.end.z);
    P.air = this.airborne && this.pos.y - Math.max(ground, 0) > 0.6; P.y = this.pos.y; P.vy = 0.8; P.landedAt = 0;
    // where it will lie: its footprint's centre on the ground, the body tilted to the ground's slope about it
    const yawEnd = this.heading + P.dYaw; P.qEnd.setFromAxisAngle(UP, yawEnd - Math.PI / 2);
    if (P.rigid) { // a procedural body topples about its edge: over its heels, or onto the side away from the blow
      const f = side ? yawEnd - side * Math.PI / 2 : yawEnd + Math.PI; P.b.set(Math.sin(f), 0, Math.cos(f)); P.end.copy(P.start).addScaledVector(P.b, P.K); // (the way it goes over)
      P.c.set(0, 0, 0); P.w = Math.max(0.12, (side ? pose.fz : pose.fx) * s); // (half its width, or its depth)
      P.th = 0.06; P.om = 0.9; P.axis.set(P.b.z, 0, -P.b.x); P.qTilt.identity();
      P.at.copy(P.end).addScaledVector(P.b, P.w + pose.h * s * 0.5); P.at.y = Math.max(L.heightAt(P.at.x, P.at.z), -0.3);
      P.h.set(pose.h * s * 0.45, P.w * 0.8, pose.h * s * 0.45);
    } else {
      P.c.set(pose.cx, pose.minY, this.mirror ? -pose.cz : pose.cz);
      _c.copy(P.c).multiplyScalar(s).applyQuaternion(P.qEnd).add(P.end);
      // the ground under it: a plane fitted to the ground under its underside (pose.bottom), else to a 3 x 3 grid of
      // heights over the box it will lie in; then it is let down (or lifted) until its underside rests on the ground
      // itself at its highest point there, nowhere in it
      const x = _c.x, z = _c.z, thick = (pose.maxY - pose.minY) * s, B = pose.bottom, nb = B ? Math.min(32, B.length / 3) : 0, U = UNDER, mz = this.mirror ? -1 : 1;
      let hy = 0, ok = false;
      if (nb >= 6) {
        let mx = 0, mzz = 0, mh = 0, suu = 0, suv = 0, svv = 0, suh = 0, svh = 0;
        for (let i = 0; i < nb; i++) { _s.set(B[3 * i], B[3 * i + 1], mz * B[3 * i + 2]).multiplyScalar(s).applyQuaternion(P.qEnd).add(P.end); const h = L.heightAt(_s.x, _s.z); U[3 * i] = _s.x; U[3 * i + 1] = h; U[3 * i + 2] = _s.z; mx += _s.x; mzz += _s.z; mh += h; }
        mx /= nb; mzz /= nb; mh /= nb;
        for (let i = 0; i < nb; i++) { const u = U[3 * i] - mx, v = U[3 * i + 2] - mzz, h = U[3 * i + 1] - mh; suu += u * u; suv += u * v; svv += v * v; suh += u * h; svh += v * h; }
        const det = suu * svv - suv * suv;
        if (det > 1e-4) { const gx = (suh * svv - svh * suv) / det, gz = (svh * suu - suh * suv) / det; _n.set(-gx, 1, -gz).normalize(); hy = mh + gx * (x - mx) + gz * (z - mzz); ok = true; }
      }
      if (!ok) { // (no underside to go by: the box, raised over a hump in the middle by up to a third of its thickness)
        const eu = Math.max(0.3, pose.hx * s * 0.8), ev = Math.max(0.3, pose.hz * s * 0.8), H = GRID; let sum = 0, su = 0, sv = 0;
        for (let i = -1, k = 0; i <= 1; i++) for (let j = -1; j <= 1; j++, k++) {
          _s.set(i * eu, 0, j * ev).applyQuaternion(P.qEnd); const h = H[k] = L.heightAt(x + _s.x, z + _s.z); sum += h; su += h * i; sv += h * j;
        }
        const gu = su / (6 * eu), gv = sv / (6 * ev); let raise = 0; hy = sum / 9;
        for (let i = -1, k = 0; i <= 1; i++) for (let j = -1; j <= 1; j++, k++) raise = Math.max(raise, H[k] - (hy + gu * i * eu + gv * j * ev));
        hy += Math.min(raise, thick * 0.35);
        _s.set(1, 0, 0).applyQuaternion(P.qEnd); _s2.set(0, 0, 1).applyQuaternion(P.qEnd); // (its length and its width, on the ground)
        _n.set(-(gu * _s.x + gv * _s2.x), 1, -(gu * _s.z + gv * _s2.z)).normalize();
      }
      const sea = hy < 0; if (sea) { hy = -thick * 0.35; _n.copy(UP); } // dies in the sea: floats, low in the water
      P.qTilt.setFromUnitVectors(UP, _n);
      const ang = 2 * Math.acos(Math.min(1, Math.abs(P.qTilt.w))); if (ang > MAX_TILT) P.qTilt.slerp(_qi.identity(), 1 - MAX_TILT / ang);
      P.at.set(x, hy, z);
      _q.copy(P.qTilt).multiply(P.qEnd); P.rest.copy(P.c).multiplyScalar(s).applyQuaternion(_q).negate().add(P.at);
      if (ok && !sea) { // settle: its underside down on the ground, none of it in it
        let up = -Infinity;
        for (let i = 0; i < nb; i++) { _s.set(B[3 * i], B[3 * i + 1], mz * B[3 * i + 2]).multiplyScalar(s).applyQuaternion(_q).add(P.rest); up = Math.max(up, L.heightAt(_s.x, _s.z) - _s.y); }
        P.rest.y += up; P.at.y += up;
      }
      const hh = Math.max(pose.hx, pose.hz) * s * 0.75; P.h.set(hh, Math.max(0.1, (pose.maxY - pose.minY) * s * 0.45), hh);
    }
    P.look = deaths?.lookAt(d, this.boss, P.at.x, P.at.z) ?? null; P.emit = 0;
  }
  /** The middle of the body where it lies on the ground (loot bursts from it): the killing spot if it is not down yet. */
  bodyAt(out) { return this.dead && this.dP ? out.copy(this.dP.at) : out.copy(this.pos); }
  /** BotW directional knockback velocity on living enemies (bosses & heavy bodies resist more). */
  applyKnockback(dx, dz, power) {
    if (this.dead || this.airborne) return;
    const resist = this.boss ? 0.16 : this.def.archetype === 'golem' ? 0.35 : Math.min(1, 1.35 / Math.max(0.8, this.def.scale));
    this.kbVx += dx * power * resist;
    this.kbVz += dz * power * resist;
  }
  /** BotW stealth-aware detection (Unaware -> ? Suspicious -> ! Alerted + pack war-cry). */
  sense(dt, P, target, peers) {
    if (this.dead || this.aggro || this.boss) return;
    const dx = P.pos.x - this.pos.x, dz = P.pos.z - this.pos.z, d = Math.hypot(dx, dz);
    const baseR = this.camp ? 16.5 : 11.5;
    const crouchMul = P.crouching ? 0.48 : 1.0;
    const sprintMul = P.speed > 7.2 ? 1.45 : P.speed < 0.4 ? 0.82 : 1.0;
    // Sight cone: enemies see clearly ahead (+dot), only hear very close behind (-dot)
    const fwdDot = d > 1e-3 ? (dx * Math.sin(this.heading) + dz * Math.cos(this.heading)) / d : 1;
    const coneMul = fwdDot > 0.25 ? 1.0 : fwdDot > -0.2 ? 0.65 : 0.34;
    const effR = baseR * crouchMul * sprintMul * coneMul;
    if (d < effR) {
      const rate = (1.65 - 0.85 * (d / effR)) * (P.crouching ? 0.45 : 1.0) * (P.speed > 7.2 ? 1.8 : 1.0);
      this.aware = Math.min(1, this.aware + rate * dt);
      this.investigatePos ??= new THREE.Vector3();
      this.investigatePos.copy(P.pos);
      if (this.aware >= 1) {
        this.aware = 0; this.investigatePos = null; this.alertT = 1.1;
        this.label?.userData?.alert?.('!');
        this.engage(target);
        // Alert nearby packmates / camp guards within 14 m!
        if (peers) for (let i = 0; i < peers.length; i++) {
          const o = peers[i];
          if (o !== this && !o.dead && !o.aggro && !o.boss && !o.passive && Math.hypot(o.pos.x - this.pos.x, o.pos.z - this.pos.z) < 14) {
            o.alertT = 0.9; o.label?.userData?.alert?.('!'); o.engage(target);
          }
        }
      } else if (this.aware > 0.22) {
        this.label?.userData?.alert?.('?');
      }
    } else if (this.aware > 0) {
      this.aware = Math.max(0, this.aware - 0.32 * dt);
      if (this.aware < 0.15) { this.investigatePos = null; this.label?.userData?.alert?.(''); }
    }
  }
  engage(target) {
    if (this.dead || this.aggro) return;
    this.aggro = target; this.cool = 0.6; this.atkT = 0; this.calm = false; this.hold = 0; this.aware = 0; this.investigatePos = null; // (a blow ends a story calm)
    if (this.alertT <= 0) { this.alertT = 0.9; this.label?.userData?.alert?.('!'); }
    if (performance.now() - (this.callT ?? -1e9) > 8000) { this.callT = performance.now(); creature(this, 'call'); } // (a growl, a Warden's roar: not again for a while)
  }
  disengage() { this.aggro = null; this.atkT = 0; this.aware = 0; this.investigatePos = null; this.alertT = 0; this.label?.userData?.alert?.(''); this.leashPos.copy(this.pos); this.leashT = 1.6; this.setFlash(null, 0); this.setGlint(0); }
  /** BotW-style pre-strike weapon-tip / head telegraph glint (0 hides it; >0 pulses warmly or crimson before active hit frames). */
  setGlint(strength, color = '#ffe680') {
    if (strength <= 0.001) { if (this.glint) this.glint.visible = false; return; }
    if (!this.glint) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: telegraphTexture(), color: '#ffe680', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      sp.renderOrder = 11; sp.visible = false;
      this.group.add(sp);
      this.glint = sp;
    }
    const sp = this.glint;
    sp.visible = true;
    sp.material.color.set(color);
    sp.material.opacity = Math.min(1, strength * 1.15);
    const invS = 1 / Math.max(0.25, this.group.scale.x);
    const sz = (this.boss ? 2.6 : 1.15) * (0.45 + 0.95 * strength) * invS;
    sp.scale.set(sz, sz, 1);
    // Position at weapon tip in group-local space when armed, otherwise above head/front claws
    if (this.weapon && this.weapon.visible) {
      this.group.updateMatrixWorld(true);
      this.weapon.updateWorldMatrix(true, false);
      const tip = this.weapon.userData?.tip;
      if (tip) _s.copy(tip).applyMatrix4(this.weapon.matrixWorld);
      else _s.set(0, -0.75, 0).applyMatrix4(this.weapon.matrixWorld);
      this.group.worldToLocal(_s);
      sp.position.copy(_s);
    } else {
      sp.position.set(this.bodyH * 0.35, this.bodyH * 0.78, 0);
    }
  }
  setFlash(color, amt) {
    for (const s of this.mats) {
      if (amt > 0) { s.m.emissive.set(color); s.m.emissiveIntensity = amt; } else { s.m.emissive.copy(s.e); s.m.emissiveIntensity = s.i; }
    }
  }
  /**
   * The fall, the stillness and the going. The blow's flinch carries into a stagger, knocked a little way back, turning
   * so the Death clip goes away from the blow; the clip lays it down (slower for a heavier body) and it settles along the
   * ground under it, or drops out of the air to it. Then it lies still (nothing is animated) until decayAt, and goes
   * the way of its land (world/MobDeath.ts): tinted, then cut away piece by piece with its flakes and motes.
   */
  updateDead(dt) {
    if (this.gone) return;
    this.deathT += dt;
    const P = this.dP, T = this.deathT;
    if (!P) { if (T > 0.5) this.gone = true; return; } // (no ground to fall on)
    if (!this.still) this.fall(P, dt, T);
    if (T >= this.decayAt) this.decay(P, dt, (T - this.decayAt) / P.decay);
  }
  fall(P, dt, T) {
    const G = this.group, kb = 1 - (1 - Math.min(1, T / (P.stag + 0.5 * P.clip))) ** 2;
    this.pos.copy(P.start).addScaledVector(P.b, P.K * kb); // (where it lies is where it is: sounds, loot)
    const yaw = P.yaw0 + P.dYaw * smooth(T / (P.stag + 0.35 * P.clip));
    _q2.setFromAxisAngle(UP, yaw - Math.PI / 2);
    this.deathK = Math.min(1, Math.max(0, (T - P.stag * 0.5) / P.clip));
    let e;
    if (P.rigid) { // tip about its edge like a felled post: faster as it goes, a bounce or two, then rest
      if (!this.landed) {
        P.om += (3 * 9.8 / (2 * Math.max(0.4, P.size))) * Math.sin(P.th + 0.05) * Math.min(dt, 0.05); P.th += P.om * Math.min(dt, 0.05);
        if (P.th >= Math.PI / 2) { P.th = Math.PI / 2; if (P.om > 0.7) P.om *= -0.28; else { P.om = 0; this.onLanded(P); } }
      }
      _q.setFromAxisAngle(P.axis, P.th); G.quaternion.multiplyQuaternions(_q, _q2);
      _c.copy(this.pos).addScaledVector(P.b, P.w); _c.y = Math.max(this.land.heightAt(_c.x, _c.z), -0.3); // the edge it pivots on
      G.position.copy(P.b).multiplyScalar(P.w).applyQuaternion(_q).negate().add(_c);
      if (this.landed && T > P.landedAt + 0.4) this.still = true;
      return;
    }
    if (P.air) { // out of the air: the clip plays as it drops, and it lies along the ground once it is down
      if (P.y > P.rest.y) { P.vy -= GRAVITY * dt; P.y = Math.max(P.rest.y, P.y + P.vy * dt); if (P.y === P.rest.y) P.landedAt = T; }
      if (!this.landed && P.y === P.rest.y && T >= P.landT) this.onLanded(P); // (down when it has dropped and the clip has laid it on the ground)
      this.pos.y = P.y; e = P.y === P.rest.y ? smooth((T - P.landedAt) / 0.25) : 0;
      _c.set(this.pos.x, P.y, this.pos.z);
    } else {
      e = smooth(this.deathK / P.landK);
      if (!this.landed && T >= P.landT) this.onLanded(P);
      _c.copy(this.pos);
    }
    G.quaternion.multiplyQuaternions(_q.copy(_qi.identity()).slerp(P.qTilt, e), _q2);
    G.position.lerpVectors(_c, P.rest, e);
    this.deathPose(dt);
    if (this.deathK >= 1 && this.landed && T >= Math.max(P.stillT, P.landedAt + 0.3)) this.still = true; // (from here nothing is posed or moved)
  }
  /** The body is down: the thud, dust where it lands, the ground shaking under a heavy one, a Warden's element bursting from it. */
  onLanded(P) {
    this.landed = true; if (!P.air) P.landedAt = this.deathT; // (out of the air: set as it reached the ground)
    creature(this, 'fall');
    const D = deaths; if (!D || !this.group.parent) return; // (nobody sees it)
    if (P.size > 1.4) D.dust(P.at, Math.min(6, P.size * 0.35), 5 + P.size * 2.5, this.land.groundAt ? _col.copy(this.land.groundAt(P.at.x, P.at.z, _col)).multiplyScalar(1.35) : _col.set('#8a7a60'));
    if (this.boss && P.look) D.slam(P.at, this.radius, P.look);
    else if (P.size > 2.6) D.thud(P.at, Math.min(1, P.size / 7));
  }
  /** Going (k 0..1): the tint first, then the cut, its flakes and motes; the sword with the body. */
  decay(P, dt, k) {
    const U = this.dis, D = U.uDis.value, L = P.look;
    if (L) { U.uDisTint.value.copy(L.tint); U.uDisEdge.value.copy(L.edge); }
    D.y = this.boss ? 0.12 : 0.07; D.z = smooth(k / 0.35) * (this.boss ? 0.7 : 0.9);
    D.x = k < 0.18 ? 0 : 1.04 * Math.min(1, (k - 0.18) / 0.82);
    this.noShadow = D.x > 0; // (the shadow pass has no crumble: no shadow while it goes; world/MobLOD.ts)
    if (this.weapon && D.x > 0.45) this.weapon.visible = false;
    if (L && deaths && this.group.parent && D.x > 0 && D.x < 1) { // its flakes, while it is in view
      const total = deaths.count(this.boss ? 240 : 18 + P.size * 14);
      P.emit = Math.min(P.emit + total * dt / (P.decay * 0.82), 12);
      for (; P.emit >= 1; P.emit--) deaths.emit(L, _c.copy(P.at).setY(P.at.y + P.h.y), P.h, this.boss ? 1.6 : 1);
    }
    if (k >= 1) { this.gone = true; deaths?.remove(this); }
  }
  updateAggro(t, dt) {
    const T = this.aggro, d = this.def, P = T.pos, L = this.land;
    const dx = P.x - this.pos.x, dz = P.z - this.pos.z, dist = Math.hypot(dx, dz) || 1e-4;
    const leashR = this.boss ? (this.site?.r ?? 55) + 8 : this.zoneR + 55;
    if (!T.alive || T.safe || Math.hypot(P.x - this.home.x, P.z - this.home.z) > leashR + 28) { this.disengage(); return false; }

    // Decrement stun / stagger / evade timers
    if ((this.guardBreakT ?? 0) > 0) this.guardBreakT = Math.max(0, this.guardBreakT - dt);
    if ((this.staggerT ?? 0) > 0) this.staggerT = Math.max(0, this.staggerT - dt);
    if (this.evadeCool > 0) this.evadeCool -= dt;
    this.recoil = Math.max(0, (this.recoil ?? 0) - dt * 5.5);

    const stunned = (this.guardBreakT ?? 0) > 0 || (this.staggerT ?? 0) > 0;
    const phase2 = this.boss && this.hp < this.maxHp * 0.5;
    const agile = !this.boss && (/wolf|panther|fox|ronin|tengu|bandit|raider|knight|ape|lemur|hound/i.test(d.id) || !!d.weapon);
    const prevHeading = this.heading;

    let df = Math.atan2(dx, dz) - this.heading; df = Math.atan2(Math.sin(df), Math.cos(df));
    const turnRate = stunned ? 1.1 : this.atkT > 0 ? (this.atkT < this.atkWindup * 0.68 ? 4.8 : 1.2) : 8.2;
    const maxStep = (stunned ? 1.4 : this.atkT > 0 ? 4.5 : 8.5) * dt;
    this.heading += THREE.MathUtils.clamp(df * (1 - Math.exp(-dt * turnRate)), -maxStep, maxStep);
    const turnVel = Math.max(-4, Math.min(4, (this.heading - prevHeading) / Math.max(0.008, dt)));

    let moving = false, rear = 0, lunge = 0, hopY = 0;
    this._strafing = false;
    const sp = (SPEED[d.behavior] || 2.6) * 2.05 * Math.sqrt(d.scale) * (this.boss ? (phase2 ? 1.85 : 1.65) : 1);
    const maxR = this.boss ? ARENA_FLOOR - this.radius * 0.5 : leashR;
    const cols = T.colliders ?? null, swimmer = SWIMMER.test(d.id), airborne = this.airborne;
    // Obstacle & deep-water aware movement with smooth forward-probe steering (zero allocations)
    const moveStep = (mx, mz, steer = true) => {
      const mlen = Math.hypot(mx, mz);
      if (mlen < 1e-6) return false;
      let sx = mx, sz = mz;
      if (steer && !airborne) {
        const probeD = Math.max(mlen, this.radius + 0.95);
        const ux = mx / mlen, uz = mz / mlen;
        const px = this.pos.x + ux * probeD, pz = this.pos.z + uz * probeD;
        if (mobHazard(px, this.pos.y, pz, this.radius, L, cols, swimmer, false)) {
          // Test left/right deflection angles (+42° / -42° then +80° / -80°) to glide smoothly around rocks, trees, walls & rivers
          const pref = this.strafeDir || 1;
          let found = false;
          for (let pass = 0; pass < 2 && !found; pass++) {
            const ang = pass === 0 ? 0.74 : 1.38;
            const ca = Math.cos(ang), sa = Math.sin(ang) * pref;
            const lx = ux * ca - uz * sa, lz = ux * sa + uz * ca;
            if (!mobHazard(this.pos.x + lx * probeD, this.pos.y, this.pos.z + lz * probeD, this.radius, L, cols, swimmer, false)) {
              sx = lx * mlen; sz = lz * mlen; found = true;
            } else {
              const rx = ux * ca + uz * sa, rz = -ux * sa + uz * ca;
              if (!mobHazard(this.pos.x + rx * probeD, this.pos.y, this.pos.z + rz * probeD, this.radius, L, cols, swimmer, false)) {
                sx = rx * mlen; sz = rz * mlen; found = true;
              }
            }
          }
          if (!found) return false;
        }
      }
      const fx = this.pos.x + sx, fz = this.pos.z + sz;
      if (Math.hypot(fx - this.home.x, fz - this.home.z) >= maxR) return false;
      if (!airborne && mobHazard(fx, this.pos.y, fz, this.radius * 0.75, L, null, swimmer, false)) return false;
      this.pos.x = fx; this.pos.z = fz;
      if (cols && !airborne) {
        _probe.copy(this.pos);
        if (cols.resolve(_probe, Math.max(0.32, this.radius * 0.65))) { this.pos.x = _probe.x; this.pos.z = _probe.z; }
      }
      return true;
    };

    // Apply decaying directional knockback velocity cleanly within leash/arena & collider bounds
    if (Math.abs(this.kbVx) > 0.04 || Math.abs(this.kbVz) > 0.04) {
      moveStep(this.kbVx * dt, this.kbVz * dt, false);
      const damp = Math.exp(-9.5 * dt);
      this.kbVx *= damp; this.kbVz *= damp;
    } else {
      this.kbVx = this.kbVz = 0;
    }
    if (this.alertT > 0) {
      this.alertT = Math.max(0, this.alertT - dt);
      if (this.alertT === 0) this.label?.userData?.alert?.('');
    }
    // BotW Pack Attack-Token Coordinator: at most 2 non-boss packmates attack simultaneously while others circle-strafe!
    const packCanAttack = () => {
      if (this.boss || !this._peers) return true;
      let active = 0;
      for (let i = 0; i < this._peers.length; i++) {
        const o = this._peers[i];
        if (o !== this && !o.dead && o.aggro && o.atkT > 0 && Math.hypot(o.pos.x - this.pos.x, o.pos.z - this.pos.z) < 18) active++;
      }
      return active < 2;
    };

    const startAttack = (kind, combo = 0) => {
      if (!packCanAttack()) { this.cool = 0.42; return; }
      this.atkKind = kind; this.comboLeft = combo;
      const spdK = phase2 ? 0.82 : 1;
      this.atkWindup = (kind === 'quick' ? 0.42 : kind === 'heavy' ? 0.78 : kind === 'lunge' ? 0.64 : kind === 'slam' ? 0.90 : (this.boss ? 0.76 : 0.54)) * spdK;
      this.atkDur = this.atkWindup + (kind === 'quick' ? 0.30 : kind === 'slam' ? 0.50 : 0.38) * spdK;
      this.atkT = 1e-4; this.struck = false; this.swung = false;
      if ((kind === 'slam' || kind === 'heavy') && performance.now() - (this.callT ?? -1e9) > 3600) { this.callT = performance.now(); creature(this, 'call'); }
    };

    if (stunned) {
      this.atkT = 0; this.evadeT = 0; this.setGlint(0);
    } else if (this.evadeT > 0) {
      // Reactive agile sidestep / tactical post-combo backstep hop
      this.evadeT = Math.max(0, this.evadeT - dt); this.setGlint(0);
      const u = 1 - this.evadeT / 0.34;
      const sx = -dz / dist * this.evadeDir, sz = dx / dist * this.evadeDir;
      const bx = -dx / dist, bz = -dz / dist;
      moveStep((sx * 0.68 + bx * 0.72) * sp * 1.45 * dt, (sz * 0.68 + bz * 0.72) * sp * 1.45 * dt);
      hopY = Math.sin(u * Math.PI) * 0.52;
      moving = true;
    } else if (this.atkT > 0) {
      this.atkT += dt;
      const wu = this.atkWindup, slam = this.atkKind === 'slam', heavy = this.atkKind === 'heavy', isLunge = this.atkKind === 'lunge';
      if (this.atkT < wu) {
        rear = this.atkT / wu;
        if (isLunge && this.atkT > wu * 0.48 && dist > this.reach * 0.7) {
          moveStep((dx / dist) * sp * 1.55 * dt, (dz / dist) * sp * 1.55 * dt);
          hopY = Math.sin(((this.atkT - wu * 0.48) / (wu * 0.52)) * Math.PI) * 0.55;
          moving = true;
        }
      } else {
        lunge = Math.max(0, 1 - (this.atkT - wu) / Math.max(0.24, this.atkDur - wu));
        if ((isLunge || heavy) && this.atkT < wu + 0.16 && dist > this.reach * 0.65) {
          moveStep((dx / dist) * sp * 1.35 * dt, (dz / dist) * sp * 1.35 * dt);
        }
      }
      if (!this.swung && this.atkT >= wu - 0.13) { this.swung = true; creature(this, 'swing'); }
      // BotW crisp pre-strike weapon-tip glint + rim cue in final 0.26 s before active hit frames -> fair, skill-based parrying & dodging!
      const glintWin = 0.26;
      const inGlint = this.atkT >= wu - glintWin && this.atkT < wu;
      if (inGlint) {
        const gu = (this.atkT - (wu - glintWin)) / glintWin;
        const pulse = Math.sin(gu * Math.PI);
        const glintCol = (slam || heavy) ? '#ff4824' : isLunge ? '#ff8830' : '#ffe680';
        this.setGlint(0.35 + 0.65 * pulse, glintCol);
      } else {
        this.setGlint(0);
      }
      if (this.flash <= 0) {
        const glowCol = inGlint ? (slam || heavy ? '#ff4a20' : '#ffe688') : (slam ? '#ff3010' : heavy ? '#ff5818' : '#ff9838');
        const glowAmt = this.atkT < wu ? (inGlint ? (this.boss ? 0.34 : 0.46) : (this.boss ? 0.16 : 0.14) * (this.atkT / wu)) : 0;
        this.setFlash(glowCol, glowAmt);
      }
      if (!this.struck && this.atkT >= wu) {
        this.struck = true; this.hits++;
        const r = slam ? this.reach * 1.95 : (heavy || isLunge) ? this.reach * 1.35 : this.reach * 1.22;
        const dmgMult = slam ? (phase2 ? 1.45 : 1.28) : heavy ? 1.15 : isLunge ? 1.02 : this.atkKind === 'quick' ? 0.72 : 0.86;
        if (dist < r && (slam || Math.abs(df) < 1.25)) T.hurt(Math.round(this.atk * dmgMult * (0.9 + Math.random() * 0.22)), this);
        T.fx?.(slam ? 'slam' : 'strike', this, r);
      }
      if (this.atkT >= this.atkDur) {
        if (this.comboLeft > 0 && dist < this.reach * 1.55) {
          // Immediately chain into the next combo strike!
          startAttack(this.boss && this.comboLeft === 1 && phase2 ? 'slam' : 'quick', this.comboLeft - 1);
        } else {
          const wasComboOrHeavy = this.atkKind === 'heavy' || this.atkKind === 'quick' || this.atkKind === 'lunge';
          this.atkT = 0; this.setGlint(0);
          const baseCool = this.boss ? (phase2 ? 0.52 : 0.75) : (agile ? 0.72 : 0.95);
          this.cool = baseCool + hash(this.seed, this.hits, 3) * 0.55;
          // Agile & weapon pack enemies briefly backstep after landing a combo/heavy strike for readable BotW spacing
          if ((agile || d.weapon) && this.evadeCool <= 0 && hash(this.seed, this.hits, 7) < (wasComboOrHeavy ? 0.52 : 0.32)) {
            this.evadeT = 0.34; this.evadeDir = hash(this.seed, this.hits, 9) < 0.5 ? -1 : 1; this.evadeCool = 2.4;
          }
        }
      }
    } else {
      this.setGlint(0);
      // Tactical movement: chase when far, circle-strafe & flank during cooldowns or while waiting for pack attack token
      this.cool -= dt;
      if ((this.strafeT -= dt) <= 0) { this.strafeT = 1.4 + hash(this.seed, Math.floor(t), 11) * 1.6; this.strafeDir = -this.strafeDir; }
      const hasToken = packCanAttack();
      const wantDist = this.reach * (hasToken ? 0.90 : 1.48); // waiting packmates hold readable outer flanking ring!
      // Angular flanking bias: if a packmate occupies a similar bearing around the player, steer opposite to spread out into a semicircle
      let flankBias = 0;
      if (this._peers && !this.boss) {
        const myAng = Math.atan2(this.pos.x - P.x, this.pos.z - P.z);
        for (let i = 0; i < this._peers.length; i++) {
          const o = this._peers[i];
          if (o === this || o.dead || !o.aggro) continue;
          const ox = o.pos.x - P.x, oz = o.pos.z - P.z;
          if (ox * ox + oz * oz > 196) continue;
          const da = wrap(myAng - Math.atan2(ox, oz));
          if (Math.abs(da) < 0.85) flankBias += da >= 0 ? 1 : -1;
        }
        if (flankBias !== 0) this.strafeDir = flankBias > 0 ? 1 : -1;
      }
      if (dist > wantDist * 1.25) {
        if (hasToken && this.cool <= 0 && dist < this.reach * 2.35 && dist > this.reach * 1.15 && (this.boss || agile)) {
          startAttack('lunge', this.boss ? 1 : 0);
        } else {
          // Curved flanking approach instead of rigid straight-line bee-line
          const sx = -dz / dist * this.strafeDir * 0.28, sz = dx / dist * this.strafeDir * 0.28;
          moving = moveStep(((dx / dist) + sx) * sp * dt, ((dz / dist) + sz) * sp * dt);
        }
      } else if (this.cool <= 0 && hasToken) {
        const roll = hash(this.seed, this.hits + 1, 5);
        if (this.boss) {
          if (this.hits % 3 === 2) startAttack('slam', phase2 ? 1 : 0);
          else if (roll < 0.45) startAttack('normal', phase2 ? 2 : 1);
          else startAttack('heavy', 0);
        } else if (d.weapon || agile) {
          if (roll < 0.38) startAttack('quick', 1); // 2-hit fast combo!
          else if (roll < 0.68) startAttack('heavy', 0);
          else startAttack('normal', 0);
        } else {
          startAttack(roll < 0.35 ? 'heavy' : 'normal', 0);
        }
      } else {
        // Circle-strafe smoothly around the player at readable combat spacing while waiting for an opening or attack token!
        const sx = -dz / dist * this.strafeDir, sz = dx / dist * this.strafeDir;
        const radial = dist < wantDist * 0.80 ? -0.45 : dist > wantDist * 1.18 ? 0.38 : 0;
        const strafeSp = sp * (this.boss ? 0.42 : hasToken ? 0.54 : 0.62);
        moving = moveStep((sx + (dx / dist) * radial) * strafeSp * dt, (sz + (dz / dist) * radial) * strafeSp * dt);
        this._strafing = true;
      }
      // Peer separation so enemy packs never stack on one point
      if (this._peers && !this.boss) {
        for (let i = 0; i < this._peers.length; i++) {
          const o = this._peers[i];
          if (o === this || o.dead || !o.aggro) continue;
          const px = this.pos.x - o.pos.x, pz = this.pos.z - o.pos.z, d2 = px * px + pz * pz;
          const minSep = (this.radius + o.radius) * 1.45;
          if (d2 > 1e-4 && d2 < minSep * minSep) {
            const pd = Math.sqrt(d2), push = (minSep - pd) * 2.5 * dt;
            moveStep((px / pd) * push, (pz / pd) * push, false);
          }
        }
      }
    }

    this._rear = rear; this._lunge = lunge;
    let y = Math.max(L.heightAt(this.pos.x, this.pos.z), SWIMMER.test(d.id) ? -0.6 * d.scale : -1);
    if (this.airborne) y = Math.max(y, P.y + (d.behavior === 'flyer' ? 1.8 : 1.2));
    if (this.boss) y += 0.1;
    this.pos.y += (y - this.pos.y) * Math.min(1, dt * 6);
    this.group.position.set(this.pos.x, this.pos.y + hopY, this.pos.z);
    this.group.rotation.y = this.heading - Math.PI / 2;
    this.animate(t, moving || lunge > 0);

    // Connected whole-body secondary motion & weighty stagger dip (applies smoothly to BOTH rigged GLBs and procedural bodies!)
    const targetLeanZ = stunned
      ? -0.26 + Math.sin(t * 4.2 + this.phase) * 0.09
      : rear * (this.boss ? 0.18 : 0.28) - lunge * (this.boss ? 0.24 : 0.34) + this.recoil * 0.26 - (moving && !this._strafing ? 0.07 : 0);
    const targetLeanX = stunned
      ? Math.cos(t * 3.6 + this.phase) * 0.11
      : THREE.MathUtils.clamp(-turnVel * 0.07 + (this._strafing ? this.strafeDir * 0.09 : 0), -0.24, 0.24);
    const targetLunge = stunned ? -0.08 : lunge * (this.boss ? 0.42 : 0.48) - rear * 0.18 - this.recoil * 0.22;
    const targetDip = stunned ? -Math.min(0.28, this.bodyH * 0.11) : -this.recoil * 0.08;
    const sm = 1 - Math.exp(-dt * 14);
    this.leanZ += (targetLeanZ - this.leanZ) * sm;
    this.leanX += (targetLeanX - this.leanX) * sm;
    this.lungeOff += (targetLunge - this.lungeOff) * sm;
    this.staggerDip += (targetDip - this.staggerDip) * sm;
    this.model.rotation.z = this.leanZ;
    this.model.rotation.x = this.leanX;
    this.model.position.x = this.lungeOff;
    if (!this.isGLB) this.model.position.y = this.staggerDip;
    return true;
  }
  update(t, dt) {
    if (this.flash > 0) { this.flash -= dt; this.setFlash('#ff3030', this.flash > 0 ? (this.boss ? 0.1 : 0.3) : 0); } // (a Warden fills the screen: 0.35 turned all of it flat red)
    if (this.dead) return this.updateDead(dt);
    if (this.hold > 0) { // a story beat (story/Chapters.ts): it stops where it is, turns toward holdAt and listens
      this.hold -= dt;
      if (this.holdAt) { let df = Math.atan2(this.holdAt.x - this.pos.x, this.holdAt.z - this.pos.z) - this.heading; df = Math.atan2(Math.sin(df), Math.cos(df)); this.heading += df * Math.min(1, dt * 1.5); }
      this.group.position.copy(this.pos); this.group.rotation.y = this.heading - Math.PI / 2; this.animate(t, false);
      return;
    }
    if (this.aggro && this.updateAggro(t, dt)) return;
    if (this.alertT > 0) { this.alertT = Math.max(0, this.alertT - dt); if (this.alertT === 0 && this.aware < 0.22) this.label?.userData?.alert?.(''); }
    // BotW Curious/Suspicious (?) state: pause patrol, turn toward the disturbance, and step cautiously to investigate!
    if (this.investigatePos && this.aware > 0.22 && !this.airborne) {
      const ix = this.investigatePos.x - this.pos.x, iz = this.investigatePos.z - this.pos.z, id = Math.hypot(ix, iz);
      if (id > 1.8) {
        let df = Math.atan2(ix, iz) - this.heading; df = Math.atan2(Math.sin(df), Math.cos(df));
        this.heading += df * Math.min(1, dt * 4.5);
        const step = Math.min(id - 1.5, 1.45 * dt);
        const nx = this.pos.x + (ix / id) * step, nz = this.pos.z + (iz / id) * step;
        if (Math.hypot(nx - this.home.x, nz - this.home.z) < this.zoneR + 12 && !mobHazard(nx, this.pos.y, nz, this.radius, this.land, null, SWIMMER.test(this.def.id), false)) {
          this.pos.x = nx; this.pos.z = nz;
          this.pos.y = this.land.heightAt(this.pos.x, this.pos.z);
        }
      }
      this.group.position.copy(this.pos);
      this.group.rotation.y = this.heading - Math.PI / 2;
      this.animate(t, id > 1.8);
      return;
    }
    this.model.rotation.z *= 0.85; this.model.rotation.x *= 0.85; this.model.position.x *= 0.85;
    if (!this.isGLB) this.model.position.y *= 0.85;
    this._rear = 0; this._lunge = 0;
    const d = this.def, b = d.behavior, L = this.land;
    let moving = false;
    if (b === 'flyer') {
      const o = t * (0.2 + 3 / (this.zoneR + 20)) + this.phase, rr = this.zoneR * 0.7;
      const x = this.home.x + Math.cos(o) * rr, z = this.home.z + Math.sin(o) * rr;
      this.pos.set(x, Math.max(L.heightAt(x, z), 0) + this.flyH + Math.sin(t * 0.7 + this.phase) * 3, z);
      this.heading = Math.atan2(-Math.sin(o), Math.cos(o));
      moving = true;
    } else {
      const tt = t + this.phase * 7, k = Math.floor(tt / this.period), local = tt - k * this.period;
      const A = this.waypoint(k, this._a), B = this.waypoint(k + 1, this._b);
      const dist = Math.hypot(B.x - A.x, B.z - A.z), speed = (SPEED[b] || 2.5) * Math.sqrt(d.scale);
      const travel = Math.min(this.period * 0.8, dist / speed);
      const f = travel > 0.01 ? Math.min(1, local / travel) : 1;
      this.pos.x = A.x + (B.x - A.x) * f; this.pos.z = A.z + (B.z - A.z) * f;
      if (f < 1 && dist > 0.5) {
        moving = true;
        let df = Math.atan2(B.x - A.x, B.z - A.z) - this.heading; df = Math.atan2(Math.sin(df), Math.cos(df));
        this.heading += df * Math.min(1, dt * 4);
      }
      let y = L.heightAt(this.pos.x, this.pos.z);
      if (b === 'floater') y = Math.max(y, 0) + 1.5 + Math.sin(t * 1.3 + this.phase) * 0.6;
      else if (SWIMMER.test(d.id) && y < 0) y = Math.max(y, -0.6 * d.scale);
      if (b === 'warden') y += 0.1;
      this.pos.y = y;
    }
    if (this.leashT > 0) { // walk back onto the shared path after a fight
      this.leashT = Math.max(0, this.leashT - dt);
      this.pos.lerp(this.leashPos, this.leashT / 1.6);
      moving = true;
    }
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.heading - Math.PI / 2; // heading measured from +Z, models face +X
    this.animate(t, moving);
  }
  animate(t, moving) {
    const P = this.parts, ph = t * (moving ? 7 : 1.5) + this.phase;
    if (this.mixer) return this.animateRig(t, moving);
    if (this.isGLB) { this.model.rotation.z = this.airborne ? Math.sin(t * 2 + this.phase) * 0.08 : 0; return; }
    P.legs?.forEach((l, i) => { l.rotation.z = moving ? Math.sin(ph + (i % 2 ? Math.PI : 0) + (i > 1 ? Math.PI / 2 : 0)) * 0.5 : 0; });
    const stunned = (this.guardBreakT ?? 0) > 0 || (this.staggerT ?? 0) > 0;
    const rear = this._rear ?? 0, lunge = this._lunge ?? 0;
    P.arms?.forEach((a, i) => {
      if (stunned) { a.rotation.z = -0.35 + Math.sin(t * 4 + i) * 0.12; }
      else if (this.atkT > 0 && i === 1) { a.rotation.z = rear * 2.15 - lunge * 1.45; }
      else if (this.atkT > 0 && i === 0) { a.rotation.z = -rear * 0.5 + lunge * 0.45; }
      else { a.rotation.z = moving ? Math.sin(ph + (i ? 0 : Math.PI)) * 0.5 : Math.sin(t + i) * 0.05; }
    });
    if (P.head) P.head.rotation.z = stunned ? -0.45 + Math.sin(t * 4.5 + this.phase) * 0.12 : rear > 0 ? rear * 0.35 : lunge > 0 ? -lunge * 0.25 : moving ? Math.sin(ph * 0.5) * 0.08 : Math.sin(t * 0.7 + this.phase) * 0.15 - (this.def.behavior === 'grazer' ? 0.35 : 0);
    if (P.tail) P.tail.rotation.y = Math.sin(t * 3 + this.phase) * 0.4;
    if (P.torso) P.torso.rotation.x = Math.sin(t * 1.2 + this.phase) * 0.03;
    P.wings?.forEach((w, i) => { w.rotation.x = (i ? 1 : -1) * Math.sin(t * 6 + this.phase) * 0.6; });
    if (this.def.archetype === 'wisp') { // orbs spin; the ray's flat body rolls like a swimming wing
      if (/ray/.test(this.def.id)) P.body.rotation.x = Math.sin(t * 1.6 + this.phase) * 0.25; else P.body.rotation.y = t;
      P.halo.scale.setScalar(1 + Math.sin(t * 3 + this.phase) * 0.12);
    }
    P.motes?.forEach((m, i) => { m.rotation.y = t * (1 + i * 0.2); m.rotation.z = Math.sin(t + i) * 0.4; });
    P.segs?.forEach((s, i) => {
      s.position.z = Math.sin(t * (moving ? 5 : 1.5) - i * 0.55 + this.phase) * 0.35 * Math.min(1, i / 3 + 0.2);
      s.position.y = 0.45 + (i === 0 ? Math.sin(t) * 0.15 + 0.3 : 0);
    });
  }
}

// ---------------------------------------------------------------- spawning across the continent
export function spawnMobs(land) {
  const group = new THREE.Group(); group.name = 'mobs';
  const mobs = [], r = rng(WORLD.seed + 4441);
  let seed = 1;
  for (const reg of REGIONS) {
    reg.mobs.forEach(([id, count]) => {
      const def = MOBS[id], clusters = Math.max(2, Math.round(count / 5));
      for (let c = 0; c < clusters; c++) {
        let home = null;
        for (let k = 0; k < 60 && !home; k++) {
          const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 650;
          const x = reg.c[0] + Math.cos(a) * d, z = reg.c[1] + Math.sin(a) * d;
          if (land.regionAt(x, z) !== reg || inTown(x, z) || BOSS_SITES.some(b => Math.hypot(x - b.p[0], z - b.p[1]) < 90)) continue;
          const y = land.heightAt(x, z);
          if (y < 0.5 && !SWIMMER.test(id) && !['flyer', 'floater'].includes(def.behavior)) continue;
          home = new THREE.Vector3(x, y, z);
        }
        if (!home) continue;
        const n = Math.round(count / clusters);
        for (let i = 0; i < n; i++) {
          const m = new Mob(def, home, def.behavior === 'flyer' ? 55 : 35, land, seed++);
          mobs.push(m); group.add(m.group);
        }
      }
    });
  }
  // enemy camps (data/discovery.ts): four guards each, staying close to their fire
  for (const [ci, c] of sites(land).camps.entries()) {
    const def = MOBS[c.mob]; if (!def) continue;
    for (let i = 0; i < c.n; i++) {
      const a = (i / c.n) * Math.PI * 2, home = new THREE.Vector3(c.x + Math.cos(a) * 4, 0, c.z + Math.sin(a) * 4); home.y = land.heightAt(home.x, home.z);
      const m = new Mob(def, home, 6, land, 80000 + ci * 10 + i); m.camp = c.id; mobs.push(m); group.add(m.group);
    }
  }
  const wardens = BOSS_SITES.map((b, i) => {
    const w = new Mob(MOBS[b.warden], new THREE.Vector3(b.p[0], land.heightAt(b.p[0], b.p[1]), b.p[1]), 12, land, 90000 + i);
    w.site = b; mobs.push(w); group.add(w.group);
    return w;
  });
  // Outer Lands (data/lands.js): populate every biome lobe across the full 10 km ring so exploration is lively everywhere
  const ro = rng(WORLD.seed + 9119); let os = 120000;
  for (const reg of REGIONS) {
    const outerCenters = (reg.extra ?? []).filter(([ex, ez]) => Math.hypot(ex, ez) > 2200);
    const centers = outerCenters.length ? outerCenters : [[Math.cos(Math.atan2(reg.c[1], reg.c[0])) * 3400, Math.sin(Math.atan2(reg.c[1], reg.c[0])) * 3400]];
    reg.mobs.forEach(([id, count]) => {
      const def = MOBS[id], clusters = Math.max(centers.length, Math.round((count * 0.65) / 5));
      for (let c = 0; c < clusters; c++) {
        const ctr = centers[c % centers.length];
        let home = null;
        for (let k = 0; k < 60 && !home; k++) {
          const a = ro() * Math.PI * 2, d = 140 + Math.sqrt(ro()) * 850, x = ctr[0] + Math.cos(a) * d, z = ctr[1] + Math.sin(a) * d;
          if (!land.isOuter(x, z) || land.regionAt(x, z) !== reg || inTown(x, z) || BOSS_SITES.some(b => Math.hypot(x - b.p[0], z - b.p[1]) < 95)) continue;
          const y = land.heightAt(x, z);
          if (y < 0.5 && !SWIMMER.test(id) && !['flyer', 'floater'].includes(def.behavior)) continue;
          home = new THREE.Vector3(x, y, z);
        }
        if (!home) continue;
        const n = Math.max(2, Math.round((count * 0.55) / clusters));
        for (let i = 0; i < n; i++) { const m = new Mob(def, home, def.behavior === 'flyer' ? 55 : 35, land, os++); mobs.push(m); group.add(m.group); }
      }
    });
  }
  for (const m of mobs) m._peers = mobs;
  return { group, mobs, wardens };
}
