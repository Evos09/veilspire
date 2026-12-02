/**
 * Fishing.
 * Author: Claude.
 *
 * With a Bamboo Fishing Rod in the bag, stand at the water's edge facing the water: "V  Fish" appears (Interact,
 * which chooses between the water and anything else in reach: world/Interact.ts).
 *  1. The key casts: the line flies out and the float lands 7-12 m out.
 *  2. Wait. The float bobs; a fish nibbles now and then (small dips: don't strike), then bites: the float plunges
 *     with a splash and "!" shows. Press the key (or click) within about a second to hook it; too early or too late and
 *     it gets away.
 *  3. Reel: hold left click (or the key) to reel in, filling the catch bar. The fish fights back in bursts ("Pulling!"):
 *     reeling while it pulls drives the line tension up fast, and at full tension the line snaps. Let go to ease the
 *     tension. Fill the bar to land it; give it slack for too long and it throws the hook.
 * Moving, drawing a weapon, getting hurt or mounting ends it. What bites depends on the region and the hour (TABLE):
 * sea bream and glowfin on the coast (glowfin at night), eels in the marshes, char under the frost, a rare golden koi
 * anywhere. Harder fish pull more often and harder (FIGHT).
 */
import * as THREE from 'three';
import { ITEMS } from '../data/items.js';
import { buildRod } from '../player/Rod.js';
import { mixer } from '../audio/Mixer.js';
import type { Target } from './Interact.js';

export interface FishingHost {
  scene: THREE.Scene;
  land: { heightAt(x: number, z: number): number; regionAt(x: number, z: number): { id: string } | null };
  player: any; // Player.js: pos, facing, keys, mount, dead, uiOpen, typing, act, gear, model, locked, onGround, climb
  inv: any; // has / add / save
  combat: any; // setDrawn
  hour(): number;
  toast(text: string, color?: string): void;
  loot(text: string, color: string): void;
  drops?(at: THREE.Vector3, ids: string[]): void;
  /** The code the Interact key is heard as (ui/Settings.ts heardAs); 'KeyF' when absent. */
  keyCode?(): string;
}

type Fish = { id: string; w: number; night?: boolean; day?: boolean };
/** What bites where (weights). */
const TABLE: Record<string, Fish[]> = {
  coast: [{ id: 'sea_bream', w: 55 }, { id: 'glowfin', w: 30, night: true }, { id: 'glowfin', w: 4, day: true }, { id: 'river_fish', w: 15 }, { id: 'golden_koi', w: 2 }],
  marches: [{ id: 'river_eel', w: 45 }, { id: 'river_fish', w: 50 }, { id: 'golden_koi', w: 3 }],
  frost: [{ id: 'ice_char', w: 60 }, { id: 'river_fish', w: 35 }, { id: 'golden_koi', w: 2 }],
  default: [{ id: 'river_fish', w: 60 }, { id: 'sea_bream', w: 20 }, { id: 'river_eel', w: 10, night: true }, { id: 'glowfin', w: 5, night: true }, { id: 'golden_koi', w: 2 }],
};
/** How hard each fish fights: pulls per second, pull strength, reel speed; its length range. */
const FIGHT: Record<string, { pulls: number; str: number; reel: number; cm: [number, number] }> = {
  river_fish: { pulls: 0.35, str: 0.8, reel: 0.28, cm: [18, 32] }, sea_bream: { pulls: 0.5, str: 1, reel: 0.22, cm: [25, 55] },
  river_eel: { pulls: 0.7, str: 1.1, reel: 0.2, cm: [40, 90] }, ice_char: { pulls: 0.5, str: 1, reel: 0.22, cm: [22, 45] },
  glowfin: { pulls: 0.8, str: 1.25, reel: 0.18, cm: [30, 60] }, golden_koi: { pulls: 1, str: 1.4, reel: 0.15, cm: [45, 80] },
};
type State = 'idle' | 'cast' | 'wait' | 'bite' | 'reel';
const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _o = new THREE.Vector3(), _m = new THREE.Matrix4(), _up = new THREE.Vector3(0, 1, 0);

export class Fishing {
  state: State = 'idle';
  private host: FishingHost;
  private rod: THREE.Group;
  private line: THREE.Line;
  private float: THREE.Mesh;
  private target = new THREE.Vector3(); // where the float lands
  private t = 0; private biteAt = 0; private nibbleT = 0;
  private fish: Fish | null = null;
  private progress = 0; private tension = 0; private pullT = 0; private pulling = 0; private slackT = 0;
  private reeling = false; private clickT = 0;
  private ui: HTMLElement;
  private tgt: Target = { d: 1.5, x: 0, z: 0, label: 'Fish', act: () => { if (this.spot) this.cast(); } };
  private spot: THREE.Vector3 | null = null;
  private startPos = new THREE.Vector3();
  private region = 'default';

  constructor(host: FishingHost) {
    this.host = host;
    const S = host.inv.story; // a rod for every save that has none yet
    if (!S.giftRod) { S.giftRod = true; if (!host.inv.has('fishing_rod')) { host.inv.add('fishing_rod'); host.inv.save(); } }
    this.rod = buildRod(); this.rod.visible = false; host.scene.add(this.rod);
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 12), 3));
    this.line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: '#e8e8e0', transparent: true, opacity: 0.7 })); this.line.frustumCulled = false; this.line.visible = false; host.scene.add(this.line);
    this.float = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), new THREE.MeshStandardMaterial({ color: '#e83a2a', roughness: 0.4 }));
    this.float.add(new THREE.Mesh(new THREE.SphereGeometry(0.071, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#f4f0e8' })));
    this.float.visible = false; host.scene.add(this.float);
    this.ui = document.createElement('div'); this.ui.id = 'fishUI';
    this.ui.innerHTML = '<div class="lbl"></div><div class="bar catch"><span>Catch</span><i></i></div><div class="bar tension"><span>Tension</span><i></i></div>'; document.body.append(this.ui);
    const key = () => host.keyCode?.() ?? 'KeyF';
    addEventListener('keydown', e => { // with the line out the key is the line's (world/Interact.ts leaves it alone: busy); the cast is Interact's (offer())
      const P = host.player; if (e.code !== key() || P.typing || P.uiOpen) return;
      if (this.state === 'reel') { this.reeling = true; e.stopImmediatePropagation(); return; }
      if (e.repeat) return;
      if (this.state !== 'idle') { e.stopImmediatePropagation(); this.press(); }
    }, true);
    addEventListener('keyup', e => { if (e.code === key()) this.reeling = false; });
    addEventListener('mousedown', e => { if (e.button !== 0 || this.state === 'idle' || !host.player.locked) return; if (this.state === 'reel') this.reeling = true; else this.press(); });
    addEventListener('mouseup', e => { if (e.button === 0) this.reeling = false; });
  }

  private sfx(kind: 'cast' | 'plop' | 'splash' | 'click' | 'snap' | 'catch') {
    const m = mixer(); if (!m) return; const t = m.ctx.currentTime;
    if (kind === 'cast') m.burst('sfx', t, 0.35, 3000, 600, 0.08, 0.8);
    else if (kind === 'plop') { m.tone('sfx', t, 0.12, 500, 160, 0.12, 'sine'); m.burst('sfx', t, 0.15, 1500, 600, 0.05, 1); }
    else if (kind === 'splash') { m.burst('sfx', t, 0.4, 2500, 400, 0.2, 0.7); m.tone('sfx', t, 0.15, 300, 120, 0.1, 'sine'); }
    else if (kind === 'click') m.burst('sfx', t, 0.02, 5000, 4000, 0.03, 5);
    else if (kind === 'snap') m.tone('sfx', t, 0.1, 2400, 800, 0.15, 'square');
    else { [523, 659, 784].forEach((f, i) => m.tone('sfx', t + i * 0.09, 0.25, f, f, 0.08, 'triangle')); m.burst('sfx', t, 0.5, 2000, 300, 0.15, 0.7); }
  }

  /** True while the line is out: the Interact key is the line's. */
  get busy() { return this.state !== 'idle'; }
  /** The water in front as something for Interact to choose (world/Interact.ts): "Fish"; null if there is none. */
  offer(): Target | null {
    const s = this.spot, P = this.host.player; if (!s || P.mount || P.dead) return null;
    const o = this.tgt, fx = Math.sin(P.facing), fz = Math.cos(P.facing); o.x = P.pos.x + fx * 1.5; o.z = P.pos.z + fz * 1.5; // (the shore in front of him)
    return o;
  }
  /** Is there water to fish in front of the player? The float's landing point, or null. */
  private findSpot(): THREE.Vector3 | null {
    const H = this.host, P = H.player, L = H.land;
    if (!H.inv.has('fishing_rod') || P.mount || P.climb || P.dead || P.pos.y < -0.6 || !P.onGround) return null;
    const fx = Math.sin(P.facing), fz = Math.cos(P.facing);
    if (L.heightAt(P.pos.x + fx * 3, P.pos.z + fz * 3) > 1.5) return null; // (the shore, not a clifftop)
    for (let d = 7; d <= 12; d++) {
      const x = P.pos.x + fx * d, z = P.pos.z + fz * d;
      if (L.heightAt(x, z) < -0.8) return new THREE.Vector3(x, 0, z);
    }
    return null;
  }

  private cast() {
    const H = this.host, P = H.player;
    this.target.copy(this.spot!); this.state = 'cast'; this.t = 0; this.fish = null;
    this.startPos.copy(P.pos); P.fishing = true; P.keys.clear();
    this.region = H.land.regionAt(this.target.x, this.target.z)?.id ?? 'default';
    if (P.gear.drawn) H.combat.setDrawn(false);
    this.sfx('cast');
  }

  /** F / click while the line is out: strike at a bite; before one, the fish is scared off. */
  private press() {
    if (this.state === 'bite') this.hook();
    else if (this.state === 'wait') this.end('Too early: the fish swims off', '#a0b0c0');
  }

  private pickFish(): Fish {
    const h = this.host.hour(), night = h < 5 || h > 19.5;
    const list = (TABLE[this.region] ?? TABLE.default).filter(f => !(f.night && !night) && !(f.day && night));
    let r = Math.random() * list.reduce((s, f) => s + f.w, 0);
    for (const f of list) if ((r -= f.w) <= 0) return f;
    return list[0];
  }

  private hook() {
    this.state = 'reel'; this.progress = 0.25; this.tension = 0.2; this.pullT = 1; this.pulling = 0; this.slackT = 0;
    this.fish = this.pickFish(); this.sfx('splash');
    this.ui.classList.add('show');
  }

  private end(msg?: string, color?: string) {
    const P = this.host.player;
    this.state = 'idle'; P.fishing = false; this.reeling = false; P.model.userData.fish = null;
    this.ui.classList.remove('show'); this.float.visible = false; this.line.visible = false; this.rod.visible = false;
    if (msg) this.host.toast(msg, color);
  }

  private land() {
    const H = this.host, f = this.fish!, it = (ITEMS as Record<string, { name: string; rarity: string }>)[f.id], F = FIGHT[f.id] ?? FIGHT.river_fish;
    const cm = Math.round(F.cm[0] + Math.random() * (F.cm[1] - F.cm[0])), at = this.float.position.clone();
    this.sfx('catch');
    if (!H.inv.add(f.id)) { this.end('Your bag is full: the fish slips back into the water', '#e0a060'); return; }
    H.inv.save();
    H.loot(`Caught: ${it.name} (${cm} cm)`, it.rarity === 'rare' ? '#ffb840' : '#9fd8ff');
    this.end(f.id === 'golden_koi' ? `A Golden Koi! ${cm} cm of pure luck` : `${it.name}, ${cm} cm`, '#9fd8ff');
    H.drops?.(at, [f.id]);
  }

  update(dt: number, t: number) {
    const H = this.host, P = H.player;
    this.spot = this.state === 'idle' ? this.findSpot() : null;
    if (this.state === 'idle') return;
    // anything that breaks it off
    const moved = Math.hypot(P.pos.x - this.startPos.x, P.pos.z - this.startPos.z) > 0.6;
    if (moved || P.mount || P.dead || P.gear.drawn || P.act?.kind === 'hurt' || P.uiOpen) { this.end(this.state === 'reel' ? 'The fish got away' : undefined, '#a0b0c0'); return; }
    this.t += dt;
    P.facing = Math.atan2(this.target.x - P.pos.x, this.target.z - P.pos.z);
    P.model.userData.fish = this.state === 'reel' && this.reeling ? 2 : 1;
    // the rod in the right hand, out over the water
    const R = P.model.userData.rig, hand = R?.bones?.hand_R ?? P.model.userData.parts?.handR;
    this.rod.visible = true; P.model.updateMatrixWorld(true);
    if (hand) hand.getWorldPosition(this.rod.position); else this.rod.position.copy(P.pos).setY(P.pos.y + 1.1);
    const bend = this.state === 'reel' ? 0.15 + this.tension * 0.35 + (this.pulling > 0 ? 0.15 : 0) : 0;
    const castArc = this.state === 'cast' ? Math.sin(Math.min(1, this.t / 0.6) * Math.PI) * 0.9 : 0; // the cast: the rod whips up and over
    _v.set(this.target.x - P.pos.x, 0, this.target.z - P.pos.z).normalize();
    _a.copy(_v).multiplyScalar(Math.cos(0.55 + castArc - bend)).setY(Math.sin(0.55 + castArc - bend));
    _m.lookAt(_o.set(0, 0, 0), _a.negate(), _up); this.rod.quaternion.setFromRotationMatrix(_m);
    const tip = this.rod.localToWorld((this.rod.userData.tip as THREE.Vector3).clone());
    if (this.state === 'cast') { // the float arcs out
      const k = Math.min(1, (this.t - 0.25) / 0.6);
      if (k > 0) { this.float.visible = true; this.float.position.lerpVectors(tip, this.target, k); this.float.position.y += Math.sin(k * Math.PI) * 3; }
      if (k >= 1) { this.state = 'wait'; this.t = 0; this.biteAt = 3 + Math.random() * 9; this.nibbleT = 1 + Math.random() * 2; this.sfx('plop'); }
    } else {
      let dip = Math.sin(t * 2.3) * 0.02;
      if (this.state === 'wait') {
        if ((this.nibbleT -= dt) < 0) { this.nibbleT = 1.2 + Math.random() * 2.5; dip -= 0.06; if (Math.random() < 0.5) this.sfx('click'); } // a nibble
        if (this.t > this.biteAt) { this.state = 'bite'; this.t = 0; this.sfx('splash'); H.toast('!   Strike now (F or click)', '#ffd24a'); }
      } else if (this.state === 'bite') { dip = -0.25; if (this.t > 1.1) { this.end('Too slow: it stole the bait', '#a0b0c0'); return; } }
      else { // reeling: the float comes in with the catch bar
        dip = -0.1 - (this.pulling > 0 ? 0.1 : 0);
        this.float.position.x = this.target.x + (P.pos.x - this.target.x) * this.progress * 0.8 + Math.sin(t * 7) * 0.05;
        this.float.position.z = this.target.z + (P.pos.z - this.target.z) * this.progress * 0.8;
      }
      this.float.position.y = dip;
    }
    // the line: rod tip to float, sagging (taut while a fish fights)
    this.line.visible = this.float.visible;
    const a = this.line.geometry.getAttribute('position') as THREE.BufferAttribute, sag = this.state === 'reel' ? 0.2 * (1 - this.tension) : 0.8;
    for (let i = 0; i < 12; i++) { const k = i / 11; _v.lerpVectors(tip, this.float.position, k); _v.y -= Math.sin(k * Math.PI) * sag; a.setXYZ(i, _v.x, _v.y, _v.z); }
    a.needsUpdate = true;
    if (this.state === 'reel') this.fight(dt);
  }

  /** The reeling minigame. */
  private fight(dt: number) {
    const F = FIGHT[this.fish!.id] ?? FIGHT.river_fish;
    if (this.pulling > 0) this.pulling -= dt;
    else if ((this.pullT -= dt) < 0) { this.pulling = 0.6 + Math.random() * 0.8; this.pullT = (0.8 + Math.random() * 1.6) / F.pulls; }
    if (this.reeling) {
      this.progress += F.reel * dt * (this.pulling > 0 ? 0.3 : 1);
      this.tension += (this.pulling > 0 ? 0.55 * F.str : 0.12) * dt;
      this.slackT = 0;
      if ((this.clickT -= dt) < 0) { this.clickT = 0.07; this.sfx('click'); }
    } else {
      this.tension = Math.max(0, this.tension - 0.45 * dt);
      if (this.pulling > 0) this.progress -= 0.08 * F.str * dt; // it runs with the line
      this.slackT += dt;
    }
    this.progress = Math.max(0, this.progress);
    this.ui.querySelector('.lbl')!.textContent = this.pulling > 0 ? 'Pulling! Ease off' : this.reeling ? 'Reeling…' : 'Hold left click (or F) to reel';
    this.ui.classList.toggle('pull', this.pulling > 0);
    (this.ui.querySelector('.catch i') as HTMLElement).style.width = `${Math.min(100, this.progress * 100)}%`;
    (this.ui.querySelector('.tension i') as HTMLElement).style.width = `${Math.min(100, this.tension * 100)}%`;
    this.ui.classList.toggle('danger', this.tension > 0.75);
    if (this.tension >= 1) { this.sfx('snap'); this.end('Snap! The line broke', '#e07a6a'); return; }
    if (this.slackT > 4 || (this.progress <= 0 && this.slackT > 1.5)) { this.end('Too much slack: it threw the hook', '#a0b0c0'); return; }
    if (this.progress >= 1) this.land();
  }
}
