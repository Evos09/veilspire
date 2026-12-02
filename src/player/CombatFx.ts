/**
 * Combat feedback visuals: incoming-hit direction indicators and the parry flash.
 * Author: Claude (roadmap step 11).
 *
 * HitDirections draws a red arc at the edge of the screen pointing toward whatever just hit the player (relative
 * to where the camera looks), fading out over ~0.9 s; several can show at once. ParryFlash briefly pushes the
 * post chain's bloom (even on presets with bloom off) and fades a white overlay, which reads as the blade
 * flashing on a perfect parry. Floating damage numbers stay in player/Combat.js (Combat.number).
 */
import type * as THREE from 'three';

interface Indicator { el: HTMLElement; t: number }

export class HitDirections {
  private layer: HTMLElement;
  private list: Indicator[] = [];
  static readonly LIFE = 0.9;

  /** @param layer the HUD's fx layer (full-screen, pointer-events none) */
  constructor(layer: HTMLElement) { this.layer = layer; }

  /**
   * Show an indicator for a hit coming from `from`.
   * @param from attacker world position
   * @param player player world position
   * @param camYaw player.camYaw (the camera looks along (-sin, -cos))
   * @param strong bigger / brighter arc (boss slams)
   */
  add(from: THREE.Vector3, player: THREE.Vector3, camYaw: number, strong = false) {
    const dx = from.x - player.x, dz = from.z - player.z;
    // clockwise screen angle of the attacker from "straight ahead" (camera right = ahead - 90 deg in atan2(x, z) terms)
    const ahead = Math.atan2(-Math.sin(camYaw), -Math.cos(camYaw)), dir = Math.atan2(dx, dz);
    const a = -(dir - ahead);
    const el = document.createElement('div'); el.className = 'hitDir' + (strong ? ' strong' : '');
    el.style.transform = `translate(-50%, -50%) rotate(${a}rad) translateY(-34vmin)`;
    this.layer.append(el); this.list.push({ el, t: 0 });
    while (this.list.length > 6) this.list.shift()!.el.remove();
  }

  /** Fade and remove indicators. Call every frame. */
  update(dt: number) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const it = this.list[i]; it.t += dt;
      it.el.style.opacity = String(Math.max(0, 1 - it.t / HitDirections.LIFE));
      if (it.t >= HitDirections.LIFE) { it.el.remove(); this.list.splice(i, 1); }
    }
  }
}

/** What the flash needs from the post chain (render/Post.ts). */
export interface BloomTarget { bloom: { enabled: boolean; strength: number } }

export class ParryFlash {
  private t = 0; private base = { enabled: false, strength: 0 };
  private overlay: HTMLElement;
  private post: BloomTarget;
  static readonly LIFE = 0.35;

  constructor(post: BloomTarget, layer: HTMLElement) {
    this.post = post;
    this.overlay = document.createElement('div'); this.overlay.className = 'parryFlash'; layer.append(this.overlay);
  }

  /** Start a flash (restarting one already running). */
  trigger() {
    if (this.t <= 0) this.base = { enabled: this.post.bloom.enabled, strength: this.post.bloom.strength };
    this.t = ParryFlash.LIFE;
  }

  /** Whether a flash is running. */
  get active() { return this.t > 0; }

  /** Animate the flash and restore the bloom settings afterwards. Call every frame. */
  update(dt: number) {
    if (this.t <= 0) return;
    this.t = Math.max(0, this.t - dt);
    const k = this.t / ParryFlash.LIFE, b = this.post.bloom;
    if (this.t > 0) { b.enabled = true; b.strength = this.base.strength + 1.4 * k * k; this.overlay.style.opacity = String(0.55 * k * k); }
    else { b.enabled = this.base.enabled; b.strength = this.base.strength; this.overlay.style.opacity = '0'; }
  }
}
