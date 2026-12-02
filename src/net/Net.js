import * as THREE from 'three';
import { makeWanderer, animateWanderer, setGear, saddleOut, DEFAULT_GEAR, PLAYER_MODEL } from '../player/Player.js';
import { moveOfCode, MOVES, classOf } from '../player/Weapons.js';
import { releaseCloth } from '../render/Cloth.js';

// Multiplayer client. Falls back to single-player if the server is not running.
// World time comes from the server so every client sees the same mobs and time of day.
// Also relays gear (so others see your sword and armour), swing animations and mob damage.
// Each browser has one session id (localStorage 'veil.sid'): opening the game again (a reload, a second tab) takes
// over the old connection, and the older tab stops reconnecting ('kicked') instead of lingering as a ghost player.
const SID_KEY = 'veil.sid';
const _seat = new THREE.Vector3();
function sessionId() {
  try {
    let s = localStorage.getItem(SID_KEY);
    if (!s) { s = Math.random().toString(36).slice(2, 12) + Date.now().toString(36); localStorage.setItem(SID_KEY, s); }
    return s;
  } catch { return ''; } // storage blocked: no takeover, behaves as before
}
function nameTag(text, color = '#e8f0ff') {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d'); g.font = 'bold 30px Segoe UI, sans-serif'; g.textAlign = 'center';
  g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,.7)'; g.strokeText(text, 128, 42); g.fillStyle = color; g.fillText(text, 128, 42);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, transparent: true }));
  s.scale.set(2, 0.5, 1); s.position.y = 2.45; return s;
}

export class Net {
  constructor(scene) {
    this.scene = scene; this.remotes = new Map(); this.offset = null; this.online = false; this.id = null;
    this.onChat = () => {}; this.onStatus = () => {}; this.onMob = () => {}; this.onWelcome = () => {};
    this.makeHorse = null; // set by main.ts once the horse model is loaded: () => RemoteHorse
    this._sent = 0; this.gear = null; this.kicked = false; this.sid = sessionId();
    addEventListener('pagehide', () => { clearTimeout(this._retry); this.kicked = true; this.ws?.close(); }); // leave at once, no ghost
  }
  connect(name, color) {
    this.kicked = false; this._name = name; this._color = color;
    const url = import.meta.env.VITE_SERVER || `ws://${location.hostname}:8787`;
    try { this.ws = new WebSocket(url); } catch { this.onStatus('offline'); return; }
    this.ws.onopen = () => {
      this.ws.send(JSON.stringify({ t: 'hello', name, color, gear: this.gear, sid: this.sid }));
      this._ping = setInterval(() => this.send({ t: 'ping', c: performance.now() }), 5000);
    };
    this.ws.onclose = () => {
      this.online = false; clearInterval(this._ping); this.onStatus('offline'); for (const id of [...this.remotes.keys()]) this.drop(id);
      clearTimeout(this._retry);
      if (this.kicked) { this.onStatus('elsewhere'); return; } // the game is open in another tab: stay out of its way
      this._retry = setTimeout(() => this.connect(name, color), 4000); // keep trying to rejoin
    };
    this.ws.onerror = () => this.onStatus('offline');
    this.ws.onmessage = e => this.handle(JSON.parse(e.data));
  }
  send(m) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  // shared world clock in seconds (local clock until the server answers)
  time() { return performance.now() / 1000 + (this.offset ?? 0); }
  handle(m) {
    if (m.t === 'welcome') {
      this.id = m.id; this.online = true; this.offset = m.time - performance.now() / 1000;
      m.players.forEach(p => this.add(p));
      for (const [id, hp, max] of m.mobs || []) this.onMob(id, hp, null, max);
      this.onWelcome();
    } else if (m.t === 'pong') {
      const rtt = (performance.now() - m.c) / 1000;
      this.offset = m.time + rtt / 2 - performance.now() / 1000;
    } else if (m.t === 'kicked') { this.kicked = true; return; }
    else if (m.t === 'join') this.add(m);
    else if (m.t === 'leave') this.drop(m.id);
    else if (m.t === 'chat') this.onChat(m.name, m.text);
    else if (m.t === 'mob') this.onMob(m.id, m.hp, m.by, m.max, m.d); // (d: the killing blow's way, for how the body falls)
    else if (m.t === 'gear') { const r = this.remotes.get(m.id); if (r) setGear(r.model, { ...DEFAULT_GEAR, ...m.gear }); }
    else if (m.t === 'snap') {
      for (const s of m.players) {
        const r = s.id !== this.id && this.remotes.get(s.id); if (!r) continue;
        r.model.visible = !s.away; // hide sessions that are connected but not playing (no frozen doubles)
        r.buf.push({ time: m.time, p: s.p, r: s.r, a: s.a, q: s.q, h: s.h });
        if (r.buf.length > 30) r.buf.shift();
      }
    }
    this.onStatus(this.online ? 'online' : 'offline');
  }
  add(p) {
    if (this.remotes.has(p.id)) return;
    const model = makeWanderer(p.color, { ...DEFAULT_GEAR, ...p.gear }, { model: PLAYER_MODEL }); model.add(nameTag(p.name));
    model.userData.feetIK = true; // (feet on the ground: player/Player.js feetIK, near the camera)
    model.visible = false; // shown by the first snapshot that says this player is actually playing
    this.scene.add(model);
    this.remotes.set(p.id, { name: p.name, model, buf: p.p ? [{ time: this.time(), p: p.p, r: p.r || 0, a: p.a || 0, q: 0 }] : [], speed: 0, last: new THREE.Vector3(), q: 0, act: null });
  }
  drop(id) { const r = this.remotes.get(id); if (r) { this.scene.remove(r.model); r.horse?.dispose(); releaseCloth(r.model.userData.rig?.cloth); this.remotes.delete(id); } }
  /** Players actually in the game (you + remotes that are playing; connected-but-idle sessions are not counted). */
  get count() { let n = 1; for (const r of this.remotes.values()) if (r.model.visible) n++; return n; }
  /** Reconnect after being replaced by another tab (the player chose to play here again). */
  reclaim() { if (this.kicked && this._name) this.connect(this._name, this._color); }
  sendState(player) {
    const now = performance.now();
    if (!this.online || now - this._sent < 66) return;
    this._sent = now;
    // h: Horse.netCode. During a transition the seat point goes out (the others put a horse under it and play the same keyed poses)
    const M = player.mount, h = M ? M.netCode : 0, p = h >= 2 ? M.seatPoint(_seat) : player.pos, r = h >= 2 ? M.yaw : player.yaw;
    this.send({ t: 's', p: [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)], r: +r.toFixed(3), a: player.anim, q: player.act?.seq || 0, h });
  }
  sendGear(gear) { this.gear = { weapon: gear.weapon, head: gear.head, body: gear.body, drawn: gear.drawn, arms: gear.arms ?? null, legs: gear.legs ?? null }; this.send({ t: 'gear', gear: this.gear }); } // (arms, legs: appended; an older client leaves them out and shows his own)
  /** A blow on a shared mob; `dir` is the blow's way (yaw, rad: from the hitter toward the mob), so a body falls alike for everyone. */
  hitMob(id, dmg, max, respawn, dir) { this.send({ t: 'hit', id, dmg, max, re: respawn, d: Number.isFinite(dir) ? +dir.toFixed(2) : undefined }); }
  chat(text) { this.send({ t: 'chat', text }); }
  update(t, dt) {
    const rt = this.time() - 0.15; // render 150 ms in the past for smooth interpolation
    for (const r of this.remotes.values()) {
      const b = r.buf; if (!b.length) continue;
      const i = b.findIndex(s => s.time > rt);
      let p, yaw, a, q, h;
      if (i <= 0) { const s = b[i === 0 ? 0 : b.length - 1]; p = s.p; yaw = s.r; a = s.a; q = s.q; h = s.h | 0; }
      else {
        const s0 = b[i - 1], s1 = b[i], k = (s0.h | 0) !== (s1.h | 0) ? 1 : (rt - s0.time) / Math.max(1e-3, s1.time - s0.time); // (no gliding between the ground and the seat point when a transition starts or ends)
        p = s0.p.map((v, j) => v + (s1.p[j] - v) * k);
        let dy = s1.r - s0.r; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); yaw = s0.r + dy * k; a = s1.a; q = s1.q; h = s1.h | 0;
      }
      r.model.position.set(p[0], p[1], p[2]);
      r.model.rotation.y = yaw - Math.PI / 2;
      if (q && q !== r.q) { // a new swing or roll started
        r.q = q;
        const gear = r.model.userData.gear, cls = classOf(gear.weapon);
        const move = moveOfCode(a);
        if (move) { r.act = { kind: 'swing', move, k: 0, t: 0, dur: MOVES[move].dur / cls.speed, hands: cls.hands }; if (!gear.drawn) setGear(r.model, { ...gear, drawn: true }); }
        else if (a === 30 || a === 31) r.act = { kind: 'roll', style: a === 31 ? 'back' : 'roll', k: 0, t: 0, dur: a === 31 ? 0.55 : 0.5 }; // (31: a backflip, Player.anim; an older build shows nothing for it)
      }
      if (r.act) { r.act.t += dt; r.act.k = Math.min(1, r.act.t / r.act.dur); if (r.act.k >= 1) r.act = null; }
      const sp = h !== (r.h ?? 0) ? 0 : r.last.distanceTo(r.model.position) / Math.max(dt, 1e-3); r.last.copy(r.model.position);
      r.speed += (Math.min(sp, 16) - r.speed) * Math.min(1, dt * 8);
      const riding = !!h && !!this.makeHorse; // on horseback (world/Horse.ts RemoteHorse)
      if (riding && !r.horse) r.horse = this.makeHorse();
      else if (!riding && r.horse) { r.horse.dispose(); r.horse = null; saddleOut(r.model); } // (a leap or a fall from the seated pose: it lets go by itself)
      r.h = h;
      r.model.userData.riding = riding;
      if (r.horse) { r.horse.body.model.visible = r.model.visible; r.horse.update(r.model.position, yaw, r.speed, dt); r.horse.saddle(r.model, h, dt); }
      animateWanderer(r.model, t, r.act?.kind === 'swing' || riding ? 0 : r.speed, a === 2 && !riding, r.act);
      r.horse?.place(r.model);
    }
  }
}
