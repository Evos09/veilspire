/**
 * VR: play in a headset through WebXR (a Quest on Link / Air Link, or any PC headset the browser can reach).
 * Author: Claude.
 *
 * The game keeps running as it is; this module only swaps how it is seen and driven while a session is on:
 *  - the camera hangs in a rig. Third person (default): the rig follows a few metres behind the hero, so the world
 *    moves like a diorama round you and the body, sword and animations stay visible. First person (Y): the rig sits
 *    on the hero and the body is hidden.
 *  - the post chain cannot draw into a headset, so main.ts renders the scene directly while `active`; a plain
 *    distance fog stands in for the post fog.
 *  - the controllers act as the keyboard and mouse (Player.keys, Combat.request, and key taps for F / Q / R):
 *      left stick   move (the way you look is forward)      right stick   snap turn
 *      left grip    sprint                                  right trigger light attack
 *      left trigger interact: use / talk / gather           right grip    heavy attack
 *      X            eat (R)                                 A             jump / let go
 *      Y            first / third person                    B             dodge (Q)
 */
import * as THREE from 'three';

const SNAP = Math.PI / 6, STICK = 0.4, BACK = 3, EYE = 1.6; // rad per snap turn; stick threshold; m behind the hero; m, a standing eye height
const _e = new THREE.Euler();

type Hooks = {
  player(): any; combat(): any; land(): any; started(): boolean; fogColor(): THREE.Color;
  /** A session began / ended: main.ts moves its frame loop onto / off the headset's clock. */
  onStart(): void; onEnd(): void;
  /** Leave the title screen and the prologue: nobody can click ENTER or press a key with a headset on. */
  begin(): void;
};

export class VR {
  active = false;
  firstPerson = false;
  /** Which way the rig faces (rad, same convention as Player.camYaw); the head turns on top of it. */
  yaw = 0;
  readonly rig = new THREE.Group();
  private session: any = null;
  private fog = new THREE.FogExp2('#b0c0d0', 0.00035);
  private was: Record<string, boolean> = {}; // last frame's buttons, for edges
  private snapped = false;
  private btn: HTMLButtonElement | null = null;
  // a small read-out pinned below the view: what the controllers report and what the game made of it (until the in-headset HUD exists)
  private dbg = document.createElement('canvas');
  private dbgTex = new THREE.CanvasTexture(this.dbg);
  private dbgMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.15), new THREE.MeshBasicMaterial({ map: this.dbgTex, transparent: true, depthTest: false, fog: false, toneMapped: false }));
  private dbgT = 0;
  private lines: string[] = [];

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, private h: Hooks) {
    scene.add(this.rig); this.rig.add(camera);
    this.dbg.width = 1024; this.dbg.height = 256;
    this.dbgMesh.position.set(0, -0.32, -1); this.dbgMesh.renderOrder = 999; this.dbgMesh.visible = false; camera.add(this.dbgMesh); // (the rig stays at the origin outside VR, so nothing else changes)
    const xr = (navigator as any).xr;
    xr?.isSessionSupported?.('immersive-vr').then((ok: boolean) => { if (ok) this.mountButton(); }).catch(() => {});
  }

  private mountButton() {
    const b = this.btn = document.createElement('button');
    b.textContent = 'ENTER VR';
    b.style.cssText = 'position:fixed;right:1rem;bottom:1rem;z-index:60;padding:.5rem 1.2rem;font:400 .8rem Georgia,serif;letter-spacing:.2em;color:#f0e6d0;' +
      'background:rgba(0,0,0,.5);border:.0625rem solid rgba(232,194,106,.7);border-radius:.125rem;cursor:pointer';
    b.addEventListener('click', () => this.toggle());
    document.body.appendChild(b);
  }

  /** Start or end a session (needs a click or key press: browsers refuse otherwise). */
  toggle() {
    if (this.session) { this.session.end(); return; }
    (navigator as any).xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] }).then((s: any) => this.start(s))
      .catch((e: unknown) => console.error('VR session refused (vr/VR.ts toggle): staying on the flat screen', e));
  }

  private async start(s: any) {
    const r = this.renderer;
    r.xr.enabled = true; r.xr.setReferenceSpaceType('local-floor');
    await r.xr.setSession(s);
    this.session = s; this.active = true; this.yaw = this.h.player()?.camYaw ?? 0; this.was = {};
    this.scene.fog = this.fog; this.dbgMesh.visible = true;
    if (this.btn) this.btn.textContent = 'EXIT VR';
    s.addEventListener('end', () => this.end());
    this.h.onStart();
    if (!this.h.started()) this.h.begin(); // straight into the game, on the controllers
  }

  private end() {
    const P = this.h.player();
    this.session = null; this.active = false; this.renderer.xr.enabled = false;
    this.rig.position.set(0, 0, 0); this.rig.rotation.set(0, 0, 0); this.rig.updateMatrixWorld(true);
    this.scene.fog = null; this.dbgMesh.visible = false;
    if (P) { P.keys.clear(); P.locked = false; if (this.firstPerson) P.model.visible = true; }
    if (this.btn) this.btn.textContent = 'ENTER VR';
    this.h.onEnd();
  }

  private hold(code: string, on: boolean) { const P = this.h.player(); if (on && !P.uiOpen && !P.typing) P.keys.add(code); else P.keys.delete(code); }
  private tap(code: string) { for (const t of ['keydown', 'keyup']) dispatchEvent(new KeyboardEvent(t, { code, bubbles: true })); }
  /** True on the frame a button goes down. */
  private edge(id: string, on: boolean) { const hit = on && !this.was[id]; this.was[id] = on; return hit; }

  /** Start of a frame: read the head and the controllers into the game's own inputs. */
  pre() {
    const P = this.h.player(); if (!P || !this.session) return;
    // the camera still holds last frame's head pose (local to the rig) here: Player.updateCamera has not run yet
    P.camYaw = this.yaw + _e.setFromQuaternion(this.camera.quaternion, 'YXZ').y; // walk the way you look
    if (!this.h.started()) { // still on the title (the world was loading when the session began): any trigger starts the game
      for (const src of this.session.inputSources) if (src.gamepad?.buttons[0]?.pressed) this.h.begin();
      return;
    }
    P.locked = true; P.uiOpen = false; P.typing = false; // no panel or chat box can be closed from inside a headset yet, so none may hold the controls // (mouse-look is off in a headset, but attacks and prompts check for it)
    let n = 0; this.lines.length = 0;
    for (const src of this.session.inputSources) {
      const g = src.gamepad, B = (i: number) => !!g && (!!g.buttons[i]?.pressed || (g.buttons[i]?.value ?? 0) > 0.5);
      // which hand: what the runtime says, else the order they were listed in (some runtimes report 'none')
      const hand = src.handedness === 'left' || src.handedness === 'right' ? src.handedness : n === 0 ? 'left' : 'right'; n++;
      if (!g) { this.lines.push(`${hand}: no gamepad (${src.targetRayMode})`); continue; }
      // the thumbstick is axes 2, 3 on the standard layout; some runtimes put it on 0, 1
      const ax = g.axes, far = (a: number, b: number) => Math.abs(ax[a] ?? 0) + Math.abs(ax[b] ?? 0);
      const [ix, iy] = ax.length >= 4 && far(2, 3) >= far(0, 1) ? [2, 3] : [0, 1], x = ax[ix] ?? 0, y = ax[iy] ?? 0;
      this.lines.push(`${hand}[${src.handedness}/${g.mapping || '-'}] stick ${x.toFixed(1)},${y.toFixed(1)} btn ${g.buttons.map((b: any, i: number) => (b.pressed || b.value > 0.5 ? i : '')).join('') || '-'}`);
      if (hand === 'left') {
        this.hold('KeyW', y < -STICK); this.hold('KeyS', y > STICK); this.hold('KeyA', x < -STICK); this.hold('KeyD', x > STICK);
        this.hold('ShiftLeft', B(1));
        if (this.edge('use', B(0))) this.tap('KeyF');
        if (this.edge('eat', B(4))) this.tap('KeyR');
        if (this.edge('view', B(5))) { this.firstPerson = !this.firstPerson; P.model.visible = !this.firstPerson; }
      } else {
        if (Math.abs(x) < 0.3) this.snapped = false;
        else if (Math.abs(x) > 0.7 && !this.snapped) { this.snapped = true; this.yaw -= Math.sign(x) * SNAP; }
        if (this.edge('light', B(0))) this.h.combat().request('light');
        if (this.edge('heavy', B(1))) this.h.combat().request('heavy');
        this.hold('Space', B(4));
        if (this.edge('dodge', B(5))) this.tap('KeyQ');
      }
    }
    if (!n) this.lines.push('no controllers reported', `session ${this.session.visibilityState}, page ${document.hasFocus() ? 'focused' : 'NOT focused'}`);
    this.lines.push(`keys ${[...P.keys].join(' ') || '-'}  speed ${(P.speed ?? 0).toFixed(1)}  yaw ${(this.yaw * 57.3).toFixed(0)}${P.dead ? '  DEAD' : ''}${P.act ? '  act ' + P.act.kind : ''}`);
  }

  private drawDebug() {
    const c = this.dbg.getContext('2d')!; c.clearRect(0, 0, 1024, 256); c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(0, 0, 1024, 256);
    c.fillStyle = '#f0e6d0'; c.font = '40px monospace';
    (this.lines.length ? this.lines : [this.h.started() ? 'waiting for input' : 'title screen: pull a trigger to start']).slice(0, 5).forEach((l, i) => c.fillText(l, 16, 48 + i * 50));
    this.dbgTex.needsUpdate = true;
  }

  /** End of a frame, before drawing: put the rig where the eyes should be. */
  place() {
    const P = this.h.player(), rig = this.rig;
    this.fog.color.copy(this.h.fogColor());
    if (++this.dbgT % 6 === 0) this.drawDebug();
    if (!P || !this.h.started()) { rig.position.copy(this.camera.position); rig.position.y -= EYE; rig.rotation.set(0, 0, 0); return; } // title: the slow orbit
    const back = this.firstPerson ? 0 : BACK, x = P.pos.x + Math.sin(this.yaw) * back, z = P.pos.z + Math.cos(this.yaw) * back;
    const y = this.firstPerson ? P.pos.y : Math.max(P.pos.y + 0.3, this.h.land().heightAt(x, z) + 0.1); // never with the floor under the ground
    rig.position.set(x, y, z); rig.rotation.set(0, this.yaw, 0);
  }
}
