/**
 * The things you use in the story's chapters (data/chapters.ts spots), and the marks the chapters leave on the world:
 *  banner_down   a torn war banner lying in the grass (taken: gone)
 *  banner_post   a ring of stones round a socket (used: the banner stands in it, its cloth stirring)
 *  offering      a wayside shrine with an empty dish (used: a bowl of chestnut rice and a thread of incense smoke)
 *  signal        a stone fire-ring, stacked wood and a signal pole (used: a tall fire and smoke, seen from far off)
 *  lantern       an unlit paper lantern on a post (used: lit, glowing)
 *  lantern_hang  an empty lantern post with a hook (used: a lantern hangs from it, lit and swaying a little)
 *  lantern_wall  a lantern on an iron bracket out from a wall, in front of a window (a prop: Sumi's inn)
 *  float_lantern a lit paper lantern on a little float at the water's edge (used: it drifts out and away)
 *  clock         a ruin clock on a stone column (used: its hands move again and the pendulum swings)
 *  box           a lacquered box on a low stand (used: its lid off, leaning on the stand)
 *  gate          the Spire gate: dark pillars and a lintel over the trail, two paper lanterns (used: lit, a veil of warm light)
 *  mask          a white mask hung on a peg (a prop: the Ember shrine)
 *  mask_down     the mask lying face up where it fell (a prop: the Spire gate; the change plays the fall)
 *  glow          a marker stone
 * plus camps of the Hollow Choir (tents, a fire, white banners with a black ring), thorns round a Warden's arena, puffs of
 * smoke, and one beacon: a pillar of light over the place the objective leads to. Everything is built once, drawn within
 * its range (checked twice a second) and animated only while drawn and near.
 * Author: Claude.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { maskShell } from './Duelist.js';

interface Land { heightAt(x: number, z: number): number }
interface Colliders { box(x: number, z: number, ry: number, hx: number, hz: number, top: number, o?: object): unknown; circle(x: number, z: number, r: number, top: number, o?: object): unknown }

const M = (color: string, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o });
const MAT = {
  wood: M('#6a4a30'), woodDark: M('#3a281a'), stone: M('#8a8478'), stoneDark: M('#5e5a52'), lacquer: M('#a8302a', { roughness: 0.45 }),
  brass: M('#b08a40', { metalness: 0.75, roughness: 0.35 }), dial: M('#e8e0c8', { roughness: 0.6 }), ink: M('#1a1714'),
  rice: M('#f2e6c4', { roughness: 0.9 }), chestnut: M('#8a5428', { roughness: 0.7 }), bowl: M('#2a1a14', { roughness: 0.35 }),
  tent: M('#9c9890', { side: THREE.DoubleSide }), thorn: M('#3a2618', { roughness: 0.95 }), thornTip: M('#c86a2a', { roughness: 0.6, emissive: '#5a2008', emissiveIntensity: 0.4 }),
  paperOff: M('#d8cdb0', { roughness: 0.9 }), paperLit: M('#ffd89a', { emissive: '#ff9a40', emissiveIntensity: 2.2, roughness: 0.9 }),
  black: M('#1d1816', { roughness: 0.5 }), gold: M('#c8a048', { metalness: 0.7, roughness: 0.35 }), straw: M('#b89a5a', { roughness: 1 }), cord: M('#8a2420', { roughness: 0.8 }),
  // flames are additive and a little brighter than white (linear HDR), so they glow through the grade and bloom at night
  flame: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.5, 1.1) }), // (its colour tints the flame billboards: flames())
  glow: new THREE.SpriteMaterial({ color: new THREE.Color(1.6, 0.55, 0.12), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
  ring: new THREE.MeshBasicMaterial({ color: '#ffd88a', transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
};
const shadowed = <T extends THREE.Object3D>(o: T) => { o.traverse(c => { if ((c as THREE.Mesh).isMesh && !((c as THREE.Mesh).material as THREE.Material).transparent) { c.castShadow = true; c.receiveShadow = true; } }); return o; };
const UP = new THREE.Vector3(0, 1, 0);
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); return o; };

/** Banner cloth: Sōen's ox on green, or the Choir's black ring on white. Torn cloth gets a ragged lower edge. */
function clothTexture(kind: 'ox' | 'choir', torn: boolean) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 320;
  const g = c.getContext('2d')!;
  g.fillStyle = kind === 'ox' ? '#2f5a26' : '#ece8de'; g.fillRect(0, 0, 128, 320);
  g.strokeStyle = kind === 'ox' ? '#c8b070' : '#2a2a2e'; g.lineWidth = 6; g.strokeRect(7, 7, 114, 306);
  if (kind === 'ox') { // an ox head: broad muzzle, two sweeping horns, in old gold
    g.fillStyle = '#d8c080'; g.strokeStyle = '#d8c080'; g.lineWidth = 9; g.lineCap = 'round';
    g.beginPath(); g.moveTo(30, 98); g.quadraticCurveTo(20, 60, 44, 56); g.stroke();
    g.beginPath(); g.moveTo(98, 98); g.quadraticCurveTo(108, 60, 84, 56); g.stroke();
    g.beginPath(); g.ellipse(64, 112, 26, 30, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(64, 140, 18, 13, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#2f5a26'; for (const x of [55, 73]) { g.beginPath(); g.arc(x, 142, 3.5, 0, 7); g.fill(); }
    g.fillStyle = '#d8c080'; g.font = 'bold 54px serif'; g.textAlign = 'center'; g.fillText('牛', 64, 236); // (ushi, the ox)
  } else { g.strokeStyle = '#141416'; g.lineWidth = 14; g.beginPath(); g.arc(64, 120, 34, 0, 7); g.stroke(); }
  if (torn) { // ragged bottom and a rent up the middle (alpha), and grime
    g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.moveTo(0, 320);
    for (let x = 0; x <= 128; x += 8) g.lineTo(x, 262 + ((x * 37) % 41));
    g.lineTo(128, 320); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(58, 320); g.lineTo(66, 205); g.lineTo(72, 320); g.fill();
    g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgba(40,30,20,.28)';
    for (let i = 0; i < 40; i++) g.fillRect((i * 53) % 128, (i * 97) % 300, 6 + (i % 5) * 4, 3 + (i % 3) * 3);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
const clothMat = (kind: 'ox' | 'choir', torn: boolean) => new THREE.MeshStandardMaterial({ map: clothTexture(kind, torn), side: THREE.DoubleSide, roughness: 0.95, alphaTest: 0.5 });

/** A hanging cloth 0.9 x 2.4 m from its top edge (origin), with a vertex wave you call per frame. */
function hangingCloth(mat: THREE.Material, w = 0.9, h = 2.4) {
  const geo = new THREE.PlaneGeometry(w, h, 1, 10); geo.translate(w / 2, -h / 2, 0);
  const m = new THREE.Mesh(geo, mat); m.castShadow = true;
  const pos = geo.attributes.position as THREE.BufferAttribute, rest = Float32Array.from(pos.array as Float32Array);
  const wave = (t: number, amp = 1) => {
    for (let i = 0; i < pos.count; i++) { const y = rest[i * 3 + 1], x = rest[i * 3]; pos.setZ(i, Math.sin(t * 2.1 + y * 1.6 + x) * 0.07 * amp * (-y / h) + Math.sin(t * 3.7 + y * 3) * 0.02 * amp * (-y / h)); }
    pos.needsUpdate = true;
  };
  return { m, wave };
}

/** Flickering flames: an outer cone ring and a bright core; returns its animator. */
/** A flame: a soft teardrop, white-gold at the root fading through orange to nothing (shared). */
let flameTex: THREE.Texture | null = null;
function flameTexture() {
  if (flameTex) return flameTex;
  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const g = c.getContext('2d')!;
  g.translate(32, 100); g.scale(1, 2.6); // an upward-stretched glow, its heart low
  const gr = g.createRadialGradient(0, 0, 0, 0, -6, 30);
  gr.addColorStop(0, 'rgba(255,248,220,1)'); gr.addColorStop(0.25, 'rgba(255,200,90,0.95)'); gr.addColorStop(0.55, 'rgba(255,110,30,0.6)'); gr.addColorStop(1, 'rgba(200,40,10,0)');
  g.fillStyle = gr; g.beginPath(); g.arc(0, -6, 30, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return (flameTex = t);
}
/** Flickering fire of size s (m): tongues of flame (additive billboards) round a bright heart, and the glow it throws. */
function flames(g: THREE.Object3D, s: number) {
  const f = new THREE.Group(); g.add(f);
  const tongues = Array.from({ length: 6 }, (_, i) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTexture(), color: MAT.flame.color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    const a = i * 2.4, r = i ? 0.22 * s : 0, w = (i ? 0.7 : 1.1) * s, h = (i ? 1.3 + (i % 3) * 0.25 : 1.9) * s;
    sp.position.set(Math.cos(a) * r, h * 0.42, Math.sin(a) * r); sp.scale.set(w, h, 1); f.add(sp);
    return { sp, w, h, x: sp.position.x, z: sp.position.z };
  });
  const glow = new THREE.Sprite(MAT.glow); glow.material.map = smokeTexture(); glow.scale.setScalar(3.2 * s); glow.position.y = 0.5 * s; f.add(glow); // the light it throws
  return (t: number) => { // (a plain loop: no closure per frame)
    for (let i = 0; i < tongues.length; i++) {
      const q = tongues[i], k = 1 + Math.sin(t * (7.3 + i) + i * 1.9) * 0.16 + Math.sin(t * 17 + i) * 0.05;
      q.sp.scale.set(q.w * (1.05 - (k - 1) * 0.5), q.h * k, 1); q.sp.position.set(q.x + Math.sin(t * 2.3 + i) * 0.05 * s, q.h * k * 0.42, q.z);
      q.sp.material.opacity = 0.75 + Math.sin(t * 11 + i * 3) * 0.12;
    }
    glow.material.opacity = 0.45 + Math.sin(t * 9) * 0.06;
  };
}

/** A soft round smoke texture (shared). */
let smokeTex: THREE.Texture | null = null;
function smokeTexture() {
  if (smokeTex) return smokeTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return (smokeTex = new THREE.CanvasTexture(c));
}
/** A column of smoke: `n` sprites rising from y0, recycled; returns its animator. */
function smokeColumn(g: THREE.Object3D, n: number, y0: number, rise: number, size: number, color = '#8a8680', opacity = 0.35) {
  const S = Array.from({ length: n }, (_, i) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTexture(), color, transparent: true, opacity: 0, depthWrite: false }));
    g.add(s); return { s, k: i / n };
  });
  return (dt: number) => {
    for (const p of S) {
      p.k = (p.k + dt / 7) % 1; const k = p.k;
      p.s.position.set(Math.sin(k * 5 + p.k * 9) * 0.4 * k * size, y0 + k * rise, Math.cos(k * 4) * 0.3 * k * size);
      p.s.scale.setScalar(size * (0.4 + k * 1.6)); p.s.material.opacity = opacity * Math.sin(Math.PI * k);
    }
  };
}

/** The warm halo round a lit paper lantern (shared; additive, so it blooms at dusk and night). */
let haloMat: THREE.SpriteMaterial | null = null;
function halo(s: number, y: number) {
  haloMat ??= new THREE.SpriteMaterial({ map: smokeTexture(), color: new THREE.Color(1.5, 0.75, 0.3), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
  const h = new THREE.Sprite(haloMat); h.scale.setScalar(s); h.position.y = y; return h;
}
/**
 * A paper lantern (chōchin) hanging from its top at the origin: dark caps, the paper body and a halo while lit.
 * Its body is `paper` (swap MAT.paperOff / MAT.paperLit to light it); the halo is the returned group's last child.
 */
function chochin(r = 0.2, h = 0.42) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.14, 4), MAT.woodDark, 0, -0.07, 0)); // the cord
  g.add(mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.7, 0.05, 12), MAT.black, 0, -0.16, 0), mesh(new THREE.CylinderGeometry(r * 0.7, r * 0.62, 0.05, 12), MAT.black, 0, -0.18 - h, 0));
  const paper = mesh(new THREE.SphereGeometry(r, 14, 10), MAT.paperOff, 0, -0.17 - h / 2, 0); paper.scale.y = h / (2 * r); g.add(paper);
  const glow = halo(r * 7, -0.17 - h / 2); glow.visible = false; g.add(glow);
  return { g, paper, glow };
}
/** A straw broom (Ren sweeping the dojo yard): its handle along -Y from the hand that holds it. */
export function broom() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.016, 0.018, 1.0, 6), MAT.wood, 0, -0.4, 0));
  g.add(mesh(new THREE.ConeGeometry(0.16, 0.42, 9, 1, true), MAT.straw, 0, -1.02, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 8), MAT.cord, 0, -0.84, 0));
  return shadowed(g);
}

/** Kinds whose "before" pieces stay when used (the used state adds to them). */
const KEEP = new Set(['banner_post', 'offering', 'signal', 'clock', 'lantern', 'lantern_hang', 'lantern_wall', 'gate', 'box']);

/** One usable spot in the world. */
export class SpotView {
  readonly g = new THREE.Group();
  used = false; target = false;
  /** Seconds since it was used (drives the change). */
  private k = 99;
  private before = new THREE.Group(); private after = new THREE.Group();
  private ring: THREE.Mesh;
  private anim: ((dt: number, t: number, k: number) => void)[] = [];
  constructor(readonly kind: string, readonly x: number, readonly y: number, readonly z: number, readonly range: number) {
    this.g.add(this.before, this.after);
    this.ring = mesh(new THREE.RingGeometry(1.1, 1.45, 40), MAT.ring, 0, 0.08, 0); this.ring.rotation.x = -Math.PI / 2; this.ring.visible = false; this.g.add(this.ring);
  }
  /** Show the used state; `now` plays the change (else it is simply so, e.g. on load). */
  set(used: boolean, now = false) { this.used = used; this.k = now ? 0 : 99; this.before.visible = !used || KEEP.has(this.kind); this.after.visible = used; this.lit?.(used); }
  /** Kinds whose lanterns light when used (swaps their paper, shows their halo). */
  private lit: ((on: boolean) => void) | null = null;
  tick(dt: number, t: number) {
    this.k += dt;
    this.ring.visible = this.target && !this.used;
    if (this.ring.visible) { const p = 1 + Math.sin(t * 2.4) * 0.08; this.ring.scale.set(p, p, 1); (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.35 + Math.sin(t * 2.4) * 0.15; }
    for (const a of this.anim) a(dt, t, this.k);
  }
  /** Build the pieces of each kind. `face` turns its front toward an angle (rad). `water` = where a float goes. */
  build(face: number, water: [number, number] | null, land: Land, col: Colliders | null) {
    const B = this.before, A = this.after, gx = this.x, gz = this.z, gy = this.y;
    this.g.rotation.y = -face; // (local +X turns to the heading `face` in the x / z plane)
    if (this.kind === 'banner_down') {
      const pole = mesh(new THREE.CylinderGeometry(0.04, 0.045, 2.3, 8), MAT.woodDark, 0.2, 0.06, 0); pole.rotation.z = Math.PI / 2 - 0.05; B.add(pole);
      const stub = mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.9, 8), MAT.woodDark, -1.25, 0.07, 0.35); stub.rotation.set(0.4, 0, Math.PI / 2 + 0.1); B.add(stub);
      const cg = new THREE.PlaneGeometry(0.95, 2.2, 6, 12), p = cg.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 7 + p.getY(i) * 3) * 0.06 + Math.cos(p.getY(i) * 5) * 0.04);
      cg.computeVertexNormals();
      const cloth = mesh(cg, clothMat('ox', true), 0.35, 0.09, 0.55); cloth.rotation.set(-Math.PI / 2, 0, 1.35); B.add(cloth);
    } else if (this.kind === 'banner_post') {
      for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2, s = mesh(new THREE.DodecahedronGeometry(0.22 + (i % 3) * 0.05, 0), MAT.stoneDark, Math.cos(a) * 0.62, 0.12, Math.sin(a) * 0.62); s.rotation.set(i, i * 2, 0); B.add(s); }
      B.add(mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.22, 10), MAT.stoneDark, 0, 0.1, 0));
      const side = new THREE.Group(); side.rotation.y = Math.PI / 2; A.add(side); // the cloth faces back along the way you came
      const pole = mesh(new THREE.CylinderGeometry(0.05, 0.06, 4.4, 8), MAT.woodDark, 0, 2.2, 0); side.add(pole);
      const bar = mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.05, 6), MAT.woodDark, 0.45, 4.15, 0); bar.rotation.z = Math.PI / 2; side.add(bar);
      const { m, wave } = hangingCloth(clothMat('ox', true)); m.position.set(0.02, 4.12, 0); side.add(m);
      col?.circle(gx, gz, 0.4, gy + 4.2, { noClimb: true });
      this.anim.push((_dt, t, k) => { if (!this.used) return; A.scale.y = Math.min(1, 0.05 + k / 1.4); wave(t, Math.min(1, k)); });
    } else if (this.kind === 'offering') { // a hokora: a little wooden shrine on a stone plinth, its door and ledge toward the road (-X)
      B.add(mesh(new THREE.BoxGeometry(1.0, 0.42, 0.8), MAT.stoneDark, 0, 0.21, 0), mesh(new THREE.BoxGeometry(0.4, 0.14, 0.9), MAT.stoneDark, -0.62, 0.07, 0)); // plinth, step
      B.add(mesh(new THREE.BoxGeometry(0.62, 0.66, 0.56), MAT.wood, 0.08, 0.75, 0), mesh(new THREE.BoxGeometry(0.03, 0.42, 0.3), MAT.ink, -0.235, 0.74, 0)); // body, its dark doorway
      B.add(mesh(new THREE.BoxGeometry(0.05, 0.08, 0.64), MAT.lacquer, -0.24, 1.06, 0), mesh(new THREE.BoxGeometry(0.05, 0.66, 0.05), MAT.lacquer, -0.24, 0.75, 0.29), mesh(new THREE.BoxGeometry(0.05, 0.66, 0.05), MAT.lacquer, -0.24, 0.75, -0.29));
      for (const s of [-1, 1]) { const r = mesh(new THREE.BoxGeometry(1.0, 0.05, 0.52), MAT.woodDark, 0.06, 1.24, s * 0.21); r.rotation.x = s * 0.62; B.add(r); } // roof, deep eaves
      B.add(mesh(new THREE.BoxGeometry(1.04, 0.07, 0.07), MAT.woodDark, 0.06, 1.4, 0));
      B.add(mesh(new THREE.BoxGeometry(0.28, 0.05, 0.62), MAT.lacquer, -0.36, 0.44, 0), mesh(new THREE.CylinderGeometry(0.17, 0.15, 0.03, 16), MAT.bowl, -0.38, 0.48, 0)); // ledge, dish
      for (let i = 0; i < 4; i++) { // thorn canes growing out of the plinth, where he last sat
        const R = 0.42 + i * 0.07, c = mesh(new THREE.TorusGeometry(R, 0.022, 4, 10, Math.PI * 0.9), MAT.thorn, 0.1 + (i % 2) * 0.2, 0.12, (i - 1.5) * 0.24);
        c.rotation.set(0, i * 1.7, 0.2 * i); B.add(c);
        for (let k = 1; k < 5; k++) { const th = k * 0.55, tp = mesh(new THREE.ConeGeometry(0.02, 0.12, 4), MAT.thornTip, Math.cos(th) * (R + 0.04), Math.sin(th) * (R + 0.04), 0); tp.rotation.z = th - Math.PI / 2; c.add(tp); } // thorns along the cane
      }
      const bowl = mesh(new THREE.CylinderGeometry(0.12, 0.075, 0.1, 16), MAT.bowl, -0.38, 0.54, 0); A.add(bowl);
      const rice = mesh(new THREE.SphereGeometry(0.11, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), MAT.rice, -0.38, 0.58, 0); rice.scale.y = 0.7; A.add(rice);
      for (let i = 0; i < 5; i++) A.add(mesh(new THREE.SphereGeometry(0.026, 6, 4), MAT.chestnut, -0.38 + Math.cos(i * 1.3) * 0.055, 0.635, Math.sin(i * 1.3) * 0.055));
      const inc = new THREE.Group(); inc.position.set(-0.42, 0, 0.22); A.add(inc);
      inc.add(mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.3, 4), MAT.lacquer, 0, 0.6, 0));
      const smoke = smokeColumn(inc, 5, 0.76, 1.6, 0.25, '#d8d4cc', 0.3); smoke(0); // incense
      this.anim.push(dt => { if (this.used) smoke(dt); });
      col?.box(gx, gz, this.g.rotation.y, 0.5, 0.42, gy + 0.42);
    } else if (this.kind === 'signal') {
      for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2, s = mesh(new THREE.DodecahedronGeometry(0.32 + (i % 2) * 0.08, 0), MAT.stoneDark, Math.cos(a) * 1.35, 0.2, Math.sin(a) * 1.35); s.rotation.set(i, i * 3, 0); B.add(s); }
      for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2, l = mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.9, 6), MAT.wood, Math.cos(a) * 0.35, 0.8, Math.sin(a) * 0.35); l.rotation.set(-Math.sin(a) * 0.35, 0, Math.cos(a) * 0.35); B.add(l); } // (leaning in: a stack ready to light)
      B.add(mesh(new THREE.CylinderGeometry(0.07, 0.09, 7.5, 7), MAT.woodDark, -2.2, 3.75, 0));
      const { m: flag, wave } = hangingCloth(new THREE.MeshStandardMaterial({ color: '#b84a30', side: THREE.DoubleSide, roughness: 0.95 }), 1.4, 0.7);
      flag.rotation.z = -Math.PI / 2; flag.position.set(-2.2, 7.3, 0); B.add(flag);
      const fire = flames(A, 2.2); const smoke = smokeColumn(A, 8, 3.2, 26, 3.2, '#6a6660', 0.32);
      this.anim.push((dt, t) => { wave(t, 0.8); if (this.used) { fire(t); smoke(dt); } });
      col?.circle(gx, gz, 1.5, gy + 0.6, { noClimb: true });
      col?.circle(gx - Math.cos(face) * 2.2, gz - Math.sin(face) * 2.2, 0.15, gy + 7.5, { noClimb: true }); // (the pole, behind)
    } else if (this.kind === 'lantern' || this.kind === 'lantern_hang') { // a post with an arm toward the front; the lantern hangs from its end
      B.add(mesh(new THREE.CylinderGeometry(0.06, 0.08, 2.3, 7), MAT.woodDark, 0, 1.15, 0));
      B.add(mesh(new THREE.BoxGeometry(0.62, 0.06, 0.06), MAT.woodDark, 0.26, 2.2, 0), mesh(new THREE.BoxGeometry(0.04, 0.3, 0.04), MAT.woodDark, 0.08, 2.05, 0).rotateZ(-0.8));
      B.add(mesh(new THREE.BoxGeometry(0.26, 0.12, 0.26), MAT.stoneDark, 0, 0.06, 0)); // (its footing stone)
      const L = chochin(); L.g.position.set(0.5, 2.17, 0); (this.kind === 'lantern' ? B : A).add(L.g);
      this.lit = on => { L.paper.material = on ? MAT.paperLit : MAT.paperOff; L.glow.visible = on; };
      if (this.kind === 'lantern_hang') this.anim.push((_dt, t, k) => { if (this.used) { L.g.rotation.z = Math.sin(t * 1.3) * 0.05; L.g.scale.setScalar(Math.min(1, 0.2 + k * 1.6)); } }); // (hung up, then sways in the wind)
      col?.circle(gx, gz, 0.15, gy + 2.3, { noClimb: true });
    } else if (this.kind === 'float_lantern') {
      const fl = new THREE.Group(); this.g.add(fl);
      fl.add(mesh(new THREE.BoxGeometry(0.55, 0.06, 0.55), MAT.wood, 0, 0.03, 0));
      fl.add(mesh(new THREE.BoxGeometry(0.3, 0.38, 0.3), MAT.paperLit, 0, 0.25, 0));
      fl.add(mesh(new THREE.BoxGeometry(0.36, 0.04, 0.36), MAT.woodDark, 0, 0.46, 0));
      const wx = water?.[0] ?? gx, wz = water?.[1] ?? gz, len = Math.max(1, Math.hypot(wx - gx, wz - gz)), dx = (wx - gx) / len, dz = (wz - gz) / len;
      let reach = 0; // how far the water runs ahead of it: it stops short of the far bank instead of sliding up onto the land
      for (let d = 1; d <= 60; d++) { if (land.heightAt(gx + dx * d, gz + dz * d) < -0.3) reach = d; else if (reach) break; }
      reach = Math.max(0, reach - 2.5);
      let drift = 0;
      this.anim.push((dt, t, k) => {
        if (!this.used) { fl.position.set(0, 0.02, 0); return; }
        drift = Math.min(reach, drift + dt * (k < 3 ? 1.1 : 0.45)); // pushed off, then the current takes it
        const x = gx + dx * drift, z = gz + dz * drift + Math.sin(k * 0.3) * 0.6, y = Math.max(0.02, land.heightAt(x, z) + 0.02) + Math.sin(t * 1.7) * 0.03;
        fl.position.set(x - gx, y - gy, z - gz).applyAxisAngle(UP, -this.g.rotation.y);
        fl.visible = k < 75;
      });
    } else if (this.kind === 'clock') { // Tokiwa's ruin clock: a stone column under a little roof, a brass-rimmed dial facing out (+X), a pendulum in a niche below
      B.add(mesh(new THREE.BoxGeometry(1.15, 0.25, 1.15), MAT.stoneDark, 0, 0.125, 0), mesh(new THREE.BoxGeometry(0.8, 1.9, 0.8), MAT.stone, 0, 1.2, 0));
      B.add(mesh(new THREE.BoxGeometry(1.0, 0.14, 1.0), MAT.stoneDark, 0, 2.2, 0));
      const roof = mesh(new THREE.ConeGeometry(0.85, 0.5, 4), MAT.woodDark, 0, 2.52, 0); roof.rotation.y = Math.PI / 4; B.add(roof);
      const dial = mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.06, 28), MAT.dial, 0.41, 1.62, 0); dial.rotation.z = Math.PI / 2; B.add(dial);
      const rim = mesh(new THREE.TorusGeometry(0.35, 0.03, 6, 28), MAT.brass, 0.44, 1.62, 0); rim.rotation.y = Math.PI / 2; B.add(rim);
      for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, m = mesh(new THREE.BoxGeometry(0.01, i % 3 ? 0.04 : 0.07, 0.015), MAT.ink, 0.445, 1.62 + Math.cos(a) * 0.28, Math.sin(a) * 0.28); m.rotation.x = -a; B.add(m); } // hour marks
      const hand = (len: number, w: number, at: number) => { const g = new THREE.Group(); g.position.set(0.45 + at, 1.62, 0); g.add(mesh(new THREE.BoxGeometry(0.012, len, w), MAT.ink, 0, len * 0.4, 0)); B.add(g); return g; };
      const hour = hand(0.2, 0.035, 0), minute = hand(0.29, 0.022, 0.01); hour.rotation.x = 2.2; minute.rotation.x = 0.4; // (stopped at the minute of the Binding)
      B.add(mesh(new THREE.SphereGeometry(0.025, 8, 6), MAT.brass, 0.47, 1.62, 0));
      B.add(mesh(new THREE.BoxGeometry(0.02, 0.62, 0.42), MAT.ink, 0.401, 0.82, 0)); // the pendulum's niche
      const pend = new THREE.Group(); pend.position.set(0.42, 1.08, 0); B.add(pend);
      pend.add(mesh(new THREE.BoxGeometry(0.01, 0.4, 0.015), MAT.brass, 0, -0.2, 0), mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 16), MAT.brass, 0, -0.42, 0).rotateZ(Math.PI / 2));
      this.anim.push((_dt, t, k) => {
        if (!this.used) return;
        const tick = Math.floor(t + k); minute.rotation.x = 0.4 + tick * 0.105; hour.rotation.x = 2.2 + tick * 0.00875; // (the hands move on, one beat a second)
        pend.rotation.x = Math.sin((t + k) * Math.PI) * 0.32 * Math.min(1, k / 1.5);
      });
      col?.box(gx, gz, this.g.rotation.y, 0.58, 0.58, gy + 2.2);
    } else if (this.kind === 'box') { // a black lacquered document box with gold bands on a low stand (sand drifts round it); opened, its lid leans on the stand
      const T = 0.34; // (the stand's top)
      B.add(mesh(new THREE.BoxGeometry(0.95, 0.05, 0.62), MAT.wood, 0, T - 0.025, 0));
      for (const x of [-0.42, 0.42]) for (const z of [-0.26, 0.26]) B.add(mesh(new THREE.BoxGeometry(0.06, T - 0.05, 0.06), MAT.woodDark, x, (T - 0.05) / 2, z));
      B.add(mesh(new THREE.BoxGeometry(0.58, 0.26, 0.4), MAT.black, 0, T + 0.13, 0));
      for (const x of [-0.18, 0.18]) B.add(mesh(new THREE.BoxGeometry(0.035, 0.265, 0.405), MAT.gold, x, T + 0.13, 0));
      const shut = new THREE.Group(); B.add(shut);
      shut.add(mesh(new THREE.BoxGeometry(0.6, 0.08, 0.42), MAT.black, 0, T + 0.3, 0), mesh(new THREE.BoxGeometry(0.1, 0.085, 0.425), MAT.gold, 0, T + 0.3, 0), mesh(new THREE.BoxGeometry(0.12, 0.03, 0.12), MAT.cord, 0, T + 0.35, 0));
      const lid = mesh(new THREE.BoxGeometry(0.6, 0.08, 0.42), MAT.black, -0.5, 0.24, 0); lid.rotation.z = -1.1; A.add(lid); // (leaning on the stand)
      A.add(mesh(new THREE.BoxGeometry(0.5, 0.02, 0.32), MAT.cord, 0, T + 0.245, 0)); // the cloth the seal was wrapped in
      this.lit = on => { shut.visible = !on; };
      col?.box(gx, gz, this.g.rotation.y, 0.48, 0.32, gy + T + 0.34);
    } else if (this.kind === 'gate') { // across the trail: pillars to either side of the way through (local z), the front toward the Spire's ground (+X)
      const W = 3.6, H = 7.4;
      for (const s of [-1, 1]) {
        B.add(mesh(new THREE.CylinderGeometry(0.3, 0.34, H, 12), MAT.black, 0, H / 2, s * W));
        B.add(mesh(new THREE.CylinderGeometry(0.55, 0.62, 0.45, 12), MAT.stoneDark, 0, 0.22, s * W));
        col?.circle(gx - s * W * Math.sin(face), gz + s * W * Math.cos(face), 0.36, gy + H, { noClimb: true });
      }
      B.add(mesh(new THREE.BoxGeometry(0.42, 0.34, 2 * W + 0.8), MAT.black, 0, H - 1.0, 0)); // the tie beam
      const top = mesh(new THREE.BoxGeometry(0.62, 0.42, 2 * W + 2.6), MAT.black, 0, H + 0.2, 0); B.add(top); // the lintel, its ends lifted a little
      for (const s of [-1, 1]) { const e = mesh(new THREE.BoxGeometry(0.6, 0.3, 1.1), MAT.black, 0, H + 0.36, s * (W + 1.25)); e.rotation.x = s * 0.22; B.add(e); }
      B.add(mesh(new THREE.BoxGeometry(0.14, 0.95, 0.7), MAT.lacquer, 0.02, H - 0.42, 0)); // a plaque between the beams
      const lamps = [-1, 1].map(s => { const L = chochin(0.28, 0.6); L.g.position.set(0.05, H - 1.17, s * 1.5); B.add(L.g); return L; });
      const vg = new THREE.PlaneGeometry(2 * W - 0.6, H - 1.3), veilMat = new THREE.MeshBasicMaterial({ color: '#ffc77a', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
      { const c = document.createElement('canvas'); c.width = 4; c.height = 64; const g2 = c.getContext('2d')!, gr = g2.createLinearGradient(0, 0, 0, 64);
        gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.7)'); gr.addColorStop(1, 'rgba(255,255,255,1)'); g2.fillStyle = gr; g2.fillRect(0, 0, 4, 64);
        veilMat.alphaMap = new THREE.CanvasTexture(c); }
      const veil = mesh(vg, veilMat, 0, (H - 1.3) / 2, 0); veil.rotation.y = Math.PI / 2; A.add(veil); // the light of the open Spire, in the gateway
      this.lit = on => { for (const L of lamps) { L.paper.material = on ? MAT.paperLit : MAT.paperOff; L.glow.visible = on; } };
      this.anim.push((_dt, t, k) => { if (this.used) veilMat.opacity = Math.min(1, k / 3) * (0.16 + Math.sin(t * 1.1) * 0.04); });
    } else if (this.kind === 'mask') { // a peg-post with a cross-piece, a red cord, and the mask hung on it facing out (+X)
      A.add(mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.7, 7), MAT.woodDark, 0, 0.85, 0), mesh(new THREE.BoxGeometry(0.05, 0.05, 0.5), MAT.woodDark, 0.02, 1.55, 0));
      A.add(mesh(new THREE.TorusGeometry(0.07, 0.006, 4, 12), MAT.cord, 0.06, 1.48, 0).rotateY(Math.PI / 2));
      const m = maskShell('#a8242a', true); m.scale.setScalar(1.15); m.position.set(0.1, 1.33, 0); A.add(m);
      col?.circle(gx, gz, 0.12, gy + 1.7, { noClimb: true });
    } else if (this.kind === 'mask_down') { // Ren's mask where he let it fall, face up on the stones; front (+X) the way he faced
      const m = maskShell('#a8242a', true), held = new THREE.Quaternion(), rest = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.25, 0, Math.PI / 2)); A.add(m);
      let still = false;
      this.anim.push((_dt, _t, k) => { // it drops from his hand and tips onto its back (once: then it lies still)
        if (still && k > 0.6) return;
        const f = Math.min(1, k / 0.55), e = f * f; still = f >= 1;
        m.position.set(-0.25 * (1 - f), 0.012 + 1.35 * (1 - e), 0); m.quaternion.slerpQuaternions(held, rest, e);
      });
    } else if (this.kind === 'lantern_wall') { // an iron bracket from the wall (the origin: its mount) out over the window (+X), the lantern on its end
      B.add(mesh(new THREE.BoxGeometry(0.03, 0.18, 0.1), MAT.black, 0.015, 0, 0), mesh(new THREE.BoxGeometry(0.46, 0.03, 0.03), MAT.black, 0.23, 0.03, 0));
      B.add(mesh(new THREE.BoxGeometry(0.02, 0.3, 0.02), MAT.black, 0.12, -0.04, 0).rotateZ(0.85)); // its brace
      const L = chochin(0.17, 0.34); L.g.position.set(0.42, 0.03, 0); B.add(L.g);
      this.lit = on => { L.paper.material = on ? MAT.paperLit : MAT.paperOff; L.glow.visible = on; };
      this.anim.push((_dt, t) => { L.g.rotation.z = Math.sin(t * 1.1) * 0.04; }); // (the mountain wind)
    } else { // glow: a marker stone
      B.add(mesh(new THREE.BoxGeometry(0.5, 1.2, 0.35), MAT.stone, 0, 0.6, 0));
    }
    shadowed(this.g);
    this.set(false);
  }
}

/** Camps of the Hollow Choir: tents, a fire, white banners marked with a black ring, cut lanterns. */
export class CampView {
  readonly g = new THREE.Group();
  private fire: THREE.Group = new THREE.Group();
  private anim: ((dt: number, t: number) => void)[] = [];
  out = false;
  constructor(readonly x: number, readonly y: number, readonly z: number, col: Colliders | null) {
    const g = this.g;
    for (let i = 0; i < 2; i++) {
      const a = i * 2.6 + 0.8, tx = Math.cos(a) * 6.5, tz = Math.sin(a) * 6.5;
      g.add(mesh(new THREE.ConeGeometry(1.8, 2.3, 4, 1, true), MAT.tent, tx, 1.15, tz)); (g.children.at(-1) as THREE.Mesh).rotation.y = a + Math.PI / 4;
      g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6), MAT.woodDark, tx, 1.3, tz));
      col?.circle(x + tx, z + tz, 1.4, y + 2.2, { noClimb: true });
    }
    for (let i = 0; i < 2; i++) { // white banners with the black ring
      const a = i * 3.0 + 2.2, bx = Math.cos(a) * 8.5, bz = Math.sin(a) * 8.5;
      g.add(mesh(new THREE.CylinderGeometry(0.05, 0.06, 4.2, 7), MAT.woodDark, bx, 2.1, bz));
      const bar = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.95, 6), MAT.woodDark, bx + 0.42, 3.95, bz); bar.rotation.z = Math.PI / 2; g.add(bar);
      const { m, wave } = hangingCloth(clothMat('choir', false), 0.85, 2.1); m.position.set(bx, 3.92, bz); g.add(m);
      this.anim.push((_dt, t) => wave(t + i * 2, 0.7));
    }
    for (let i = 0; i < 6; i++) { // lanterns cut loose from the river and stacked to rot
      const l = mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.36, 8), MAT.paperOff, 3.2 + (i % 3) * 0.42, 0.18 + Math.floor(i / 3) * 0.3, -3.4 + (i % 2) * 0.3);
      l.rotation.set(Math.PI / 2 * (i % 2), i, 0.3 * i); g.add(l);
    }
    for (let i = 0; i < 4; i++) { const l = mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.9), MAT.woodDark, Math.cos(i * 1.6) * 0.3, 0.08, Math.sin(i * 1.6) * 0.3); l.rotation.set(Math.PI / 2, i * 0.8, 0); g.add(l); }
    g.add(this.fire); const f = flames(this.fire, 0.75); this.anim.push((_dt, t) => f(t));
    const smoke = smokeColumn(this.fire, 5, 1.2, 9, 1.2, '#7a7670', 0.25); this.anim.push(dt => smoke(dt));
    shadowed(g);
  }
  /** Cleared: the fire is out. */
  putOut() { this.out = true; this.fire.visible = false; }
  tick(dt: number, t: number) { for (const a of this.anim) a(dt, t); }
}

/** Bramble and thorn round a Warden's arena: draws back (pull()) and withers away (wither()). */
export class ThornRing {
  readonly g = new THREE.Group();
  private want = 1; private cur = 1; private gone = false;
  constructor(cx: number, cz: number, land: Land, gaps: number[]) {
    const body: THREE.BufferGeometry[] = [], tips: THREE.BufferGeometry[] = [], cy = land.heightAt(cx, cz);
    const spike = new THREE.ConeGeometry(0.26, 3.2, 5), tip = new THREE.ConeGeometry(0.06, 0.34, 4), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const cane = new THREE.TorusGeometry(1.6, 0.09, 4, 12, Math.PI);
    for (let i = 0; i < 60; i++) {
      const a = i / 60 * Math.PI * 2;
      if (gaps.some(gp => Math.abs(Math.atan2(Math.sin(a - gp), Math.cos(a - gp))) < 0.2)) continue; // the ways in stay open
      { const r = 50.5 + (i % 3), x = Math.cos(a) * r, z = Math.sin(a) * r, y = land.heightAt(cx + x, cz + z) - cy - 0.4, s = 0.8 + (i % 5) * 0.15; // an arching cane
        body.push(cane.clone().applyMatrix4(m4.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(0, -a + (i % 2 ? 0.4 : -0.4), 0.15)), new THREE.Vector3(s, s * 1.3, s)))); }
      for (let k = 0; k < 6; k++) {
        const r = 48.5 + ((i * 7 + k * 3) % 6) * 0.9, aa = a + (k - 2.5) * 0.016, x = Math.cos(aa) * r, z = Math.sin(aa) * r, y = land.heightAt(cx + x, cz + z) - cy - 0.3;
        const lean = 0.3 + (k % 3) * 0.2, s = 0.8 + ((i + k) % 5) * 0.25;
        e.set(Math.sin(aa) * lean * (k % 2 ? 1 : -1), i * 1.3 + k, Math.cos(aa) * lean); q.setFromEuler(e);
        body.push(spike.clone().applyMatrix4(m4.compose(new THREE.Vector3(x, y + 1.4 * s, z), q, new THREE.Vector3(s, s, s))));
        for (let j = 0; j < 3; j++) {
          const h = (j - 1) * 0.9 * s, off = new THREE.Vector3(0.2, h, 0).applyQuaternion(q).multiplyScalar(1);
          tips.push(tip.clone().applyMatrix4(m4.compose(new THREE.Vector3(x + off.x, y + 1.4 * s + off.y, z + off.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, j * 2, -1.2)), new THREE.Vector3(s, s, s))));
        }
      }
    }
    const a = new THREE.Mesh(mergeGeometries(body), MAT.thorn), b = new THREE.Mesh(mergeGeometries(tips), MAT.thornTip);
    a.castShadow = true; a.receiveShadow = true; this.g.add(a, b);
    this.g.position.set(cx, cy, cz);
  }
  /** The thorns draw back a little (an offering was made). */
  pull(now = true) { this.want = 0.55; if (!now) this.cur = this.want; this.apply(); }
  /** The Warden is free: the thorns wither into the ground. */
  wither(now = true) { this.gone = true; this.want = 0; if (!now) { this.cur = 0; this.g.visible = false; } }
  private apply() { const k = this.cur; this.g.scale.set(1 + (1 - k) * 0.12, Math.max(0.001, k), 1 + (1 - k) * 0.12); }
  tick(dt: number) {
    if (Math.abs(this.cur - this.want) < 1e-3) return;
    this.cur += Math.sign(this.want - this.cur) * Math.min(Math.abs(this.want - this.cur), dt * (this.gone ? 0.35 : 0.3));
    this.apply(); if (this.gone && this.cur <= 0.001) this.g.visible = false;
  }
}

/** Grey smoke that blooms and fades where someone vanishes. */
class Puff {
  readonly g = new THREE.Group(); t = 0;
  private s: THREE.Sprite[] = [];
  constructor(x: number, y: number, z: number) {
    for (let i = 0; i < 9; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTexture(), color: '#b8b4ae', transparent: true, opacity: 0.6, depthWrite: false }));
      s.position.set(Math.cos(i * 2.4) * 0.5, 0.4 + (i % 3) * 0.55, Math.sin(i * 2.4) * 0.5); this.g.add(s); this.s.push(s);
    }
    this.g.position.set(x, y, z);
  }
  tick(dt: number) {
    this.t += dt; const k = this.t / 2.4;
    for (let i = 0; i < this.s.length; i++) { const s = this.s[i]; s.scale.setScalar(0.8 + k * 3.2 + (i % 3) * 0.3); s.position.y += dt * 0.5; s.material.opacity = 0.6 * Math.max(0, 1 - k); }
    return k < 1;
  }
}

/** All the story's things in the world, and the beacon over the next place to go. */
export class StorySpots {
  private views: SpotView[] = []; private camps: CampView[] = []; private thorns: ThornRing[] = []; private puffs: Puff[] = [];
  private beacon: THREE.Mesh; private beaconAt: [number, number] | null = null;
  private scanT = 0;
  constructor(private scene: THREE.Scene, private land: Land, private col: Colliders | null) {
    const c = document.createElement('canvas'); c.width = 4; c.height = 128; // fades out upward and at the foot
    const g = c.getContext('2d')!, gr = g.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.92, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 4, 128);
    const tex = new THREE.CanvasTexture(c);
    this.beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.35, 90, 14, 1, true).translate(0, 45, 0),
      new THREE.MeshBasicMaterial({ color: '#ffcf7a', alphaMap: tex, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    this.beacon.visible = false; this.beacon.renderOrder = 5; scene.add(this.beacon);
  }
  /** A usable spot (`face`: the angle its front looks along; `y`: its height, the ground's by default). */
  spot(kind: string, x: number, z: number, face: number, water: [number, number] | null = null, y = this.land.heightAt(x, z)) {
    const range = kind === 'signal' ? 1400 : kind === 'lantern_hang' ? 900 : kind === 'banner_post' || kind === 'gate' ? 500 : 260; // (fires and the lookout lantern are seen from far off)
    const v = new SpotView(kind, x, y, z, range); // (y: a lantern up on a wall stands above the ground)
    v.build(face, water, this.land, this.col); v.g.position.set(x, v.y, z); v.g.visible = false;
    this.scene.add(v.g); this.views.push(v); return v;
  }
  camp(x: number, z: number) { const c = new CampView(x, this.land.heightAt(x, z), z, this.col); c.g.position.set(x, c.y, z); c.g.visible = false; this.scene.add(c.g); this.camps.push(c); return c; }
  thornRing(cx: number, cz: number, gaps: number[]) { const r = new ThornRing(cx, cz, this.land, gaps); this.scene.add(r.g); this.thorns.push(r); return r; }
  /** Smoke where someone vanishes. */
  puff(x: number, y: number, z: number) { const p = new Puff(x, y, z); this.scene.add(p.g); this.puffs.push(p); }
  /** The pillar of light over the next place to go (null: none). */
  setBeacon(p: [number, number] | null) { this.beaconAt = p; if (p) this.beacon.position.set(p[0], this.land.heightAt(p[0], p[1]), p[1]); this.beacon.visible = !!p; }

  update(dt: number, t: number, at: { x: number; z: number }) {
    if ((this.scanT -= dt) <= 0) {
      this.scanT = 0.5;
      for (const v of this.views) v.g.visible = !v.g.userData.off && Math.hypot(at.x - v.x, at.z - v.z) < v.range; // (off: its chapter no longer shows it)
      for (const c of this.camps) c.g.visible = Math.hypot(at.x - c.x, at.z - c.z) < 400;
    }
    for (const v of this.views) if (v.g.visible && (Math.hypot(at.x - v.x, at.z - v.z) < 220 || v.kind === 'signal' || v.kind === 'lantern_hang')) v.tick(dt, t);
    for (const c of this.camps) if (c.g.visible && Math.hypot(at.x - c.x, at.z - c.z) < 200) c.tick(dt, t);
    for (const r of this.thorns) r.tick(dt);
    for (let i = this.puffs.length - 1; i >= 0; i--) if (!this.puffs[i].tick(dt)) { this.puffs[i].g.removeFromParent(); this.puffs.splice(i, 1); }
    if (this.beaconAt) { // fades out as you arrive, pulses gently
      const d = Math.hypot(at.x - this.beaconAt[0], at.z - this.beaconAt[1]);
      (this.beacon.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.smoothstep(d, 10, 40) * (0.32 + Math.sin(t * 1.6) * 0.08);
    }
  }
}
