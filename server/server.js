// Veilspire multiplayer relay. Holds the shared world clock (mob movement and time of day are
// derived from it on every client), relays player transforms, gear and chat, and keeps the
// authoritative HP of wounded / slain monsters so every player sees the same kills.
//   node server/server.js            (PORT env var, default 8787)
import { WebSocketServer } from 'ws';

const PORT = +(process.env.PORT || 8787);
const TICK_HZ = 15;
const epoch = Date.now();
const now = () => (Date.now() - epoch) / 1000; // world time in seconds
const wss = new WebSocketServer({ port: PORT });
const players = new Map(); // id -> { ws, name, color, gear, p, r, a, q, last, sid }
const mobs = new Map(); // mob id -> { hp, max, deadUntil, lastHit }
let nextId = 1;

const clean = (s, n) => String(s ?? '').replace(/[<>]/g, '').slice(0, n);
const id32 = s => String(s ?? '').replace(/[^a-z0-9_]/gi, '').slice(0, 32);
const cleanGear = g => g && typeof g === 'object' ? { weapon: id32(g.weapon), head: id32(g.head), body: id32(g.body), drawn: !!g.drawn, arms: id32(g.arms), legs: id32(g.legs) } : null; // (arms, legs: appended)
const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const broadcast = (msg, except) => { const s = JSON.stringify(msg); for (const [id, pl] of players) if (id !== except && pl.ws.readyState === 1) pl.ws.send(s); };

wss.on('connection', ws => {
  const id = nextId++;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    const pl = players.get(id);
    if (pl) pl.last = Date.now(); // any message (incl. the 5 s ping from a background tab) keeps the player connected
    if (m.t === 'hello' && !pl) {
      // one session per browser: a reload or a second tab replaces the old connection instead of showing up as a
      // frozen "other player" (the old socket can linger for a while, still at its last position, e.g. mid-jump)
      const sid = id32(m.sid);
      if (sid) for (const [oid, o] of players) if (o.sid === sid) {
        send(o.ws, { t: 'kicked' }); players.delete(oid); broadcast({ t: 'leave', id: oid }); o.ws.close();
        console.log(`~ ${o.name} replaced by a newer tab / reload`);
      }
      const np = { sid, ws, name: clean(m.name, 20) || `Wanderer${id}`, color: /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : '#1c1a22', gear: cleanGear(m.gear), p: [0, 0, 0], r: 0, a: 0, q: 0, last: Date.now() };
      players.set(id, np);
      send(ws, { t: 'welcome', id, time: now(),
        players: [...players].filter(([i]) => i !== id).map(([i, q]) => ({ id: i, name: q.name, color: q.color, gear: q.gear, p: q.p, r: q.r, a: q.a })),
        mobs: [...mobs].map(([mid, s]) => [mid, s.hp, s.max]) });
      broadcast({ t: 'join', id, name: np.name, color: np.color, gear: np.gear }, id);
      console.log(`+ ${np.name} (${players.size} online)`);
    } else if (!pl) return;
    else if (m.t === 's') {
      if (Array.isArray(m.p) && m.p.length === 3 && m.p.every(Number.isFinite)) pl.p = m.p;
      if (Number.isFinite(m.r)) pl.r = m.r;
      pl.a = m.a | 0; pl.q = m.q | 0; pl.h = m.h | 0; pl.last = pl.moved = Date.now();
    } else if (m.t === 'gear') {
      pl.gear = cleanGear(m.gear);
      broadcast({ t: 'gear', id, gear: pl.gear }, id);
    } else if (m.t === 'hit') {
      // respawn delay in seconds: up to 4 h, the 10 in-game days a slain Warden stays dead
      const dmg = +m.dmg, max = +m.max, re = Math.min(14400, Math.max(10, +m.re || 60));
      if (!Number.isInteger(m.id) || !(dmg > 0 && dmg < 1e6) || !(max > 0 && max < 1e7)) return;
      const s = mobs.get(m.id) || { hp: max, max, deadUntil: 0 };
      if (s.deadUntil) return; // already slain
      // players of different levels see the same mob with different max hp: damage counts as a fraction of the hitter's max
      s.hp = Math.max(0, s.hp - dmg * (s.max / max)); if (s.hp < 0.5) s.hp = 0; s.lastHit = now();
      if (s.hp === 0) s.deadUntil = now() + re;
      mobs.set(m.id, s);
      broadcast({ t: 'mob', id: m.id, hp: s.hp, max: s.max, by: id, d: Number.isFinite(+m.d) && Math.abs(+m.d) < 7 ? +m.d : undefined }); // (d: the blow's way: how the body falls for the others)
    } else if (m.t === 'chat') {
      const text = clean(m.text, 200).trim();
      if (text) broadcast({ t: 'chat', id, name: pl.name, text });
    } else if (m.t === 'ping') send(ws, { t: 'pong', c: m.c, time: now() });
  });
  ws.on('close', () => {
    const pl = players.get(id);
    if (pl) { players.delete(id); broadcast({ t: 'leave', id }); console.log(`- ${pl.name} (${players.size} online)`); }
  });
});

const AWAY_MS = 4000; // a connected player whose game stopped sending state (background tab, never spawned) is hidden
setInterval(() => {
  const t = now();
  for (const [mid, s] of mobs) { // respawn the slain, heal the wounded who were left alone
    if ((s.deadUntil && t > s.deadUntil) || (!s.deadUntil && t - s.lastHit > 30)) { mobs.delete(mid); broadcast({ t: 'mob', id: mid, hp: s.max, max: s.max, by: null }); }
  }
  if (!players.size) return;
  broadcast({ t: 'snap', time: t, players: [...players].map(([id, q]) => ({ id, p: q.p, r: q.r, a: q.a, q: q.q, h: q.h | 0, away: !q.moved || Date.now() - q.moved > AWAY_MS ? 1 : 0 })) });
  for (const pl of players.values()) if (Date.now() - pl.last > 90000) pl.ws.terminate(); // idle timeout (dead connections)
}, 1000 / TICK_HZ);

console.log(`Veilspire server on ws://localhost:${PORT}`);
