import * as THREE from 'three';
import { classOf } from './Weapons.js';

/**
 * Full W3C Gamepad API controller support (Xbox, PlayStation, Switch Pro) modelled on Breath of the Wild:
 * - Left Stick: 360° analog walk -> jog -> run (radial deadzone + smooth cubic response curve)
 * - Right Stick: smooth camera orbit & FOV-scaled bow aiming
 * - A (0): Jump / Mid-air Wind Glider       | B (1): Tap = Dodge/Roll, Hold = Sprint
 * - X (2): Context Interact / Light Attack  | Y (3): Heavy Attack / Finisher
 * - LB (4) / R3 (11): ZL Target Lock-On     | RB (5): Draw / Sheathe
 * - LT (6): Hold-to-Block & Parry (melee) or Over-the-Shoulder Bow Aim (bow)
 * - RT (7): Light Attack / Charge (melee) or Draw & Fire Bow (bow)
 * - L3 (10): Toggle Crouch Stealth
 * - D-Pad Up / Down (12 / 13): Smooth Bow Sniper Zoom (when aiming) or Exploration Camera Zoom
 * - D-Pad Left (14): Quick Eat              | D-Pad Right (15): Interact (F)
 * - Select (8): World Map (M)               | Start (9): Settings / Close Menu (P / Esc)
 *
 * Leaves keyboard & mouse completely untouched whenever the controller is disconnected or idle.
 */

const STICK_DEADZONE = 0.14;
const TRIGGER_THRESH = 0.35;
const SPRINT_HOLD_S = 0.22;

function radialStick(rawX: number, rawY: number): [number, number] {
  const mag = Math.hypot(rawX, rawY);
  if (mag <= STICK_DEADZONE) return [0, 0];
  const norm = Math.min(1, (mag - STICK_DEADZONE) / (1 - STICK_DEADZONE));
  // Smooth hybrid linear+cubic curve: delicate walk precision near center, snappy full deflection
  const curved = norm * (0.45 + 0.55 * norm * norm);
  const scale = curved / mag;
  return [rawX * scale, rawY * scale];
}

function dispatchKey(code: string, key = code) {
  window.dispatchEvent(new KeyboardEvent('keydown', { code, key, bubbles: true }));
}

export class GamepadController {
  connected = false;
  name = '';
  private prev = new Uint8Array(18);
  private bHeldT = 0;
  private bSprintUsed = false;
  private ltWasDown = false;
  private rtWasDown = false;
  private xWasAttack = false;
  private active = false; // true while a gamepad is providing input
  private hudToast?: (msg: string, color?: string) => void;

  constructor(toast?: (msg: string, color?: string) => void) {
    this.hudToast = toast;
    window.addEventListener('gamepadconnected', (e: GamepadEvent) => {
      this.connected = true;
      this.name = e.gamepad.id;
      this.hudToast?.(`Controller connected: ${e.gamepad.id.slice(0, 38)}`, '#9ad8ff');
    });
    window.addEventListener('gamepaddisconnected', () => {
      const pads = navigator.getGamepads?.() ?? [];
      const next = Array.from(pads).find(Boolean) ?? null;
      this.connected = !!next;
      this.name = next?.id ?? '';
      if (!this.connected) this.hudToast?.('Controller disconnected', '#e0a060');
    });
  }

  private pollPad(): Gamepad | null {
    const list = navigator.getGamepads?.();
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      if (g && g.connected) {
        this.connected = true;
        this.name = g.id;
        return g;
      }
    }
    this.connected = false;
    return null;
  }

  private btnVal(pad: Gamepad, i: number): number {
    const b = pad.buttons[i];
    if (!b) return 0;
    return typeof b.value === 'number' ? b.value : (b.pressed ? 1 : 0);
  }

  private btnDown(pad: Gamepad, i: number): boolean {
    const b = pad.buttons[i];
    return !!(b && (b.pressed || b.value > TRIGGER_THRESH));
  }

  update(dt: number, player: any, combat: any, overridePad: Gamepad | null = null) {
    if (!player || !combat) return;
    const pad = overridePad ?? this.pollPad();
    if (!pad) {
      if (this.active) {
        this.clearPlayerInputs(player, combat);
        this.active = false;
      }
      return;
    }

    const pressed = (i: number) => this.btnDown(pad, i) && !this.prev[i];
    const released = (i: number) => !this.btnDown(pad, i) && !!this.prev[i];

    // Start (9) & Select (8) work even when a UI panel is open so players can close menus with the controller
    if (pressed(9)) {
      if (player.uiOpen) dispatchKey('Escape', 'Escape');
      else dispatchKey('KeyP', 'p');
    }
    if (pressed(8) && !player.typing) {
      dispatchKey('KeyM', 'm');
    }

    // If UI / chat / death is active, zero live locomotion & sync button edge state
    if (player.uiOpen || player.typing || player.dead) {
      this.clearPlayerInputs(player, combat);
      this.syncPrev(pad);
      return;
    }

    this.active = true;
    const isBow = !!classOf(player.gear?.weapon).bow;

    // 1. Left Stick -> 360° analog walk / jog / run
    const [lx, ly] = radialStick(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    player.analogMove.s = lx;
    player.analogMove.f = -ly; // up on stick is -1 -> forward (+1)

    // 2. Right Stick -> smooth camera orbit & FOV-scaled bow aiming
    const [rx, ry] = radialStick(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
    if (rx !== 0 || ry !== 0) {
      const aiming = !!(player.aimingBow || player.bowDraw != null);
      const fovK = aiming && player.camera?.isPerspectiveCamera ? THREE.MathUtils.clamp(player.camera.fov / 60, 0.35, 1) : 1;
      const yawRate = (aiming ? 1.85 : 2.65) * fovK;
      const pitchRate = (aiming ? 1.45 : 1.95) * fovK;
      player.camYaw -= rx * yawRate * dt;
      const minPitch = aiming ? -0.88 : -0.58;
      player.camPitch = THREE.MathUtils.clamp(player.camPitch + ry * pitchRate * dt, minPitch, 1.18);
      player.lookT = performance.now();
    }

    // 3. A (0): Jump / Mid-air Bamboo Wind Glider
    if (pressed(0)) {
      player.gpJumpPressed = true;
    }

    // 4. B (1): BotW classic — Tap to Dodge/Roll/Sidestep/Backflip, Hold while moving to Sprint!
    const bNow = this.btnDown(pad, 1);
    if (bNow) {
      this.bHeldT += dt;
      if (this.bHeldT >= SPRINT_HOLD_S && Math.hypot(lx, ly) > 0.25) {
        player.gpSprint = true;
        this.bSprintUsed = true;
      }
    } else if (released(1)) {
      if (!this.bSprintUsed && this.bHeldT < SPRINT_HOLD_S + 0.08) {
        combat.roll();
      }
      this.bHeldT = 0;
      this.bSprintUsed = false;
      player.gpSprint = false;
    } else {
      player.gpSprint = false;
    }

    // 5. X (2): Context Interact if #actPrompt is visible, else Light Attack / Hold Charged Dash
    const actPromptEl = document.getElementById('actPrompt');
    const promptVisible = !!(actPromptEl && actPromptEl.style.display && actPromptEl.style.display !== 'none');
    if (pressed(2)) {
      if (promptVisible && !player.aimingBow && !combat.bow) {
        dispatchKey('KeyF', 'f');
        this.xWasAttack = false;
      } else {
        combat.triggerPrimaryDown(10);
        this.xWasAttack = true;
      }
    } else if (released(2) && this.xWasAttack) {
      combat.triggerPrimaryUp(true, 10);
      this.xWasAttack = false;
    }

    // 6. Y (3): Heavy Attack / Combo Finisher
    if (pressed(3) && !isBow) {
      combat.request('heavy');
    }

    // 7. LB (4) or R3 (11): ZL Target Lock-On
    if (pressed(4) || pressed(11)) {
      combat.toggleLockOn();
    }

    // 8. RB (5): Draw / Sheathe Weapon (or release wall while climbing)
    if (pressed(5)) {
      if (player.climb) dispatchKey('KeyX', 'x');
      else combat.setDrawn(!player.gear.drawn);
    }

    // 9. LT (6): Over-the-Shoulder Bow Aim (bow) OR Hold-to-Block & Perfect Parry (melee)
    const ltDown = this.btnVal(pad, 6) > TRIGGER_THRESH;
    if (ltDown && !this.ltWasDown) {
      if (isBow) combat.setBowAim(true);
      else combat.setGuardHeld(true);
    } else if (!ltDown && this.ltWasDown) {
      if (combat.aimingBow) combat.setBowAim(false);
      if (combat.guardHeld) combat.setGuardHeld(false);
    }
    this.ltWasDown = ltDown;

    // 10. RT (7): Draw & Fire Bow (bow) OR Primary Attack / Charge (melee)
    const rtDown = this.btnVal(pad, 7) > TRIGGER_THRESH;
    if (rtDown && !this.rtWasDown) {
      combat.triggerPrimaryDown(11);
    } else if (!rtDown && this.rtWasDown) {
      combat.triggerPrimaryUp(true, 11);
    }
    this.rtWasDown = rtDown;

    // 11. L3 (10): Toggle Crouch Stealth
    if (pressed(10) && !player.mount && !player.climb && !player.gliding) {
      player.crouching = !player.crouching;
    }

    // 12. D-Pad Up (12) / Down (13): Smooth Bow Sniper Zoom (while aiming) OR Exploration Camera Distance Zoom!
    const upDown = this.btnDown(pad, 12);
    const downDown = this.btnDown(pad, 13);
    if (upDown || downDown) {
      const dir = upDown ? 1 : -1;
      if (player.aimingBow || player.bowDraw != null) {
        player.bowZoomTarget = THREE.MathUtils.clamp((player.bowZoomTarget ?? 0) + dir * dt * 1.45, 0, 1);
      } else {
        player.camDistTarget = THREE.MathUtils.clamp((player.camDistTarget ?? player.camDist) - dir * dt * 7.5, 1.4, 20);
      }
    }

    // 13. D-Pad Left (14): Quick Eat | D-Pad Right (15): Interact (F)
    if (pressed(14)) combat.eatBest();
    if (pressed(15)) dispatchKey('KeyF', 'f');

    this.syncPrev(pad);
  }

  private clearPlayerInputs(player: any, combat: any) {
    player.analogMove.f = 0;
    player.analogMove.s = 0;
    player.gpSprint = false;
    player.gpJumpPressed = false;
    this.bHeldT = 0;
    this.bSprintUsed = false;
    if (this.ltWasDown) {
      this.ltWasDown = false;
      if (combat.aimingBow) combat.setBowAim(false);
      if (combat.guardHeld) combat.setGuardHeld(false);
    }
    if (this.rtWasDown) {
      this.rtWasDown = false;
      combat.triggerPrimaryUp(false, 11);
    }
    if (this.xWasAttack) {
      this.xWasAttack = false;
      combat.triggerPrimaryUp(false, 10);
    }
  }

  private syncPrev(pad: Gamepad) {
    const n = Math.min(this.prev.length, pad.buttons.length);
    for (let i = 0; i < n; i++) this.prev[i] = this.btnDown(pad, i) ? 1 : 0;
  }
}
