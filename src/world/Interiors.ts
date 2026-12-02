/**
 * Walk-in building interiors: rooms that exist inside the buildings, in the world, with no scene cut.
 * Author: Claude.
 *
 * Every generated building records its entrance (world/Places.js -> places.userData.doors): the Door marker in front of
 * the doorway, the building's transform (`model`: its authored Blender space -> world), its collider box (`hc`) and its
 * two hinged door leaves (`leaf`). The room is public/assets/interiors/interior_<kind>.glb (tools/generate_buildings.py),
 * authored in the same space as the building, so placed with the building's transform it fits inside the walls.
 *
 * Near a building (ROOM_NEAR m) its room is put into the world scene with its floor, the veranda (solid either side of
 * the entrance) and the steps up to the door. A building solid as it is drawn (Places.js: its walls, doorway and roof)
 * keeps its own walls round the room and a block across the doorway while the door is shut; a plain box round a
 * building is swapped for the room's four walls with a doorway. Walking into a shut door swings it open (Interact too). You
 * just walk up the steps and in: from a few metres out the camera glides in close and lines up behind you with the
 * doorway, so it follows you through the opening with no jump or cut, stays under the ceiling inside, and eases back
 * out as you leave. Rooms farther than ROOM_FAR m are taken out again. If a room model is missing, a plain procedural
 * room is used instead.
 */
import * as THREE from 'three';
import { asset, loadGLB } from './Assets.js';
import { mixer } from '../audio/Mixer.js';
import type { Target } from './Interact.js';

/** A collider shape from Places.js makeColliders (only the flags used here; R: a drawn solid, the building as it is drawn). */
interface Shape { off?: boolean; top: number; R?: number }
interface Colliders {
  box(x: number, z: number, ry: number, hx: number, hz: number, top: number, o?: Record<string, unknown>): Shape;
}
/** Door leaves of one doorway (Places.js): `want` 0 shut / 1 open, `open` the current swing 0..1; `block` across the doorway while shut. */
interface Leaf { want: number; open: number; block?: Shape | null }
/** An entrance as recorded by Places.js. */
export interface Door {
  id: string; kind: string; town: string; x: number; y: number; z: number; ry: number;
  model: THREE.Matrix4; hc: Shape | null; leaf: Leaf | null;
}

/** What Interiors needs from main.ts. */
export interface InteriorHost {
  world: THREE.Scene;
  player: any; // player/Player.js: pos, camera, camDist, uiOpen, typing, dead, mount
  colliders: Colliders;
  land: { heightAt(x: number, z: number): number };
  toast(text: string, color?: string): void;
}

interface Room {
  door: Door; root: THREE.Object3D; shapes: Shape[]; doorway: Shape | null; gate: THREE.Vector3;
  inv: THREE.Matrix4; ext: THREE.Vector3; base: number; ceilY: number;
  /** Where the room's hearth light hangs (world) and how far it reaches. */
  lampAt: THREE.Vector3; lampReach: number;
}

const ROOM_NEAR = 30, ROOM_FAR = 42, MAX_ROOMS = 3; // m: rooms are built within ROOM_NEAR of their door, removed beyond ROOM_FAR
const DOOR_REACH = 2.4; // m from the door marker to use the door (Interact: world/Interact.ts)
const WALL = 0.3, GAP = 0.72; // wall collider thickness; half width of the walkable doorway (the opening is 1.28 m)
const STEP = 0.45; // m per step up to the floor
const VERANDA = 1.2, TREAD = 0.3; // house veranda depth and stair tread (model units, tools/blender/build_parts.py veranda)
const APPROACH = 5, INSIDE_CAM = 2.6; // m from the doorway where the camera starts to come in; camera distance inside
const DUCK = 2.2; // m from the doorway (or inside) where he passes under a lintel lower than he is tall and does not start climbing (Player.duck)

export class Interiors {
  /** The room the player stands in, or null outside (FastTravel and the camera check it). */
  room: Room | null = null;
  private host: InteriorHost;
  private doors: Door[];
  private built = new Map<string, Room>();
  private active = new Set<Room>();
  private loading = new Set<string>();
  private models = new Map<string, Promise<THREE.Object3D | null>>();
  private scanT = 0;
  private at: Door | null = null; // the door the player can use now
  private tgt: Target = { d: 0, x: 0, z: 0, label: '', act: () => { const L = this.at?.leaf; if (L) { L.want = L.want ? 0 : 1; playShojiSlide(L.want === 1); } } };
  // One light serves every room: the one you stand in, or the nearest with its door in reach. It stays in the scene, dark
  // when no room is near: the number of lights is part of every lit material's shader, and a light per room (0-4 of them as
  // you walk past houses) recompiled every material in view each time that number changed, a freeze of up to seconds.
  private lamp = new THREE.PointLight('#ff9e4a', 0, 16, 1.8);
  private lampFor: Room | null = null;
  private resolved = new Map<string, THREE.Object3D | null>();

  /**
   * @param host scene, player, colliders, terrain, HUD hooks from main.ts
   * @param doors entrances from places.userData.doors
   */
  constructor(host: InteriorHost, doors: Door[]) {
    this.host = host; this.doors = doors;
    host.world.add(this.lamp);
  }

  /** The door in reach as something for Interact to choose (world/Interact.ts), "Slide open the door"; null if none. */
  offer(): Target | null {
    const d = this.at, P = this.host.player; if (!d?.leaf || P.mount) return null;
    const o = this.tgt; o.x = d.x; o.z = d.z; o.d = Math.hypot(P.pos.x - d.x, P.pos.z - d.z);
    o.label = d.leaf.want ? 'Slide the door shut' : 'Slide the door open';
    return o;
  }

  /** Load the room models of every kind of building (main.ts build), so walking up to a house parses nothing. */
  async preload() { await Promise.all([...new Set(this.doors.map(d => d.kind))].map(k => this.roomModel(k))); }
  /**
   * For the frame drawn at load (main.ts warmShaders): one furnished room of each kind in the scene, always drawn, so its
   * shaders and textures are ready before you walk up to a door. Returns the undo.
   */
  showFx() {
    const shown: THREE.Object3D[] = [];
    for (const [kind, m] of this.resolved) {
      const o = m ? m.clone() : fallbackRoom(), R = o.getObjectByName('Room');
      populateInteriorProps(o, R ? R.scale.clone() : new THREE.Vector3(3, 3.2, 2.5), R ? R.position.y : 1, kind);
      o.traverse(q => { q.frustumCulled = false; q.castShadow = false; q.receiveShadow = true; });
      this.host.world.add(o); shown.push(o);
    }
    return () => { for (const o of shown) o.removeFromParent(); };
  }

  /** Number of entrances (for play-tests). */
  get count() { return this.doors.length; }

  /** Build / remove rooms near the player, the door prompt, the doorway blocker, the camera inside. Call after the player moved. */
  update(dt: number) {
    const P = this.host.player, p = P.pos as THREE.Vector3;
    if ((this.scanT -= dt) <= 0) { this.scanT = 0.25; this.scan(p); }
    // the door you stand at
    let at: Door | null = null, best = DOOR_REACH;
    for (const r of this.active) {
      const d = r.door, dist = Math.hypot(p.x - d.x, p.z - d.z);
      if (dist < best && Math.abs(p.y - d.y) < 2.5) { best = dist; at = d; }
      if (r.doorway) r.doorway.off = !d.leaf || d.leaf.open > 0.6; // shut door: the doorway is blocked (a drawn building: its leaf's own block, Places.js)
      // walking into a shut door pushes it open (F works too)
      if (d.leaf && !d.leaf.want && !P.mount && Math.hypot(p.x - r.gate.x, p.z - r.gate.z) < 1.5 && Math.abs(p.y - r.gate.y) < 1.5
        && P.speed > 0.5 && P.vel.x * (r.gate.x - p.x) + P.vel.z * (r.gate.z - p.z) > 0) {
        d.leaf.want = 1;
        playShojiSlide(true);
      }
    }
    this.at = at;
    // Walking in with no cut: from a few metres out the camera glides in close (P.camCap, eased in Player.updateCamera)
    // and swings round behind you along the door's axis, so it follows you through the doorway instead of popping
    // through the wall; inside it stays close and under the ceiling. Walking out, the same in reverse.
    let inRoom: Room | null = null;
    for (const r of this.active) if (this.contains(r, p)) { inRoom = r; break; }
    let lit = inRoom, litD = Infinity;
    if (!lit) for (const r of this.active) { const dg = Math.hypot(p.x - r.door.x, p.z - r.door.z); if (dg < litD) { litD = dg; lit = r; } }
    if (lit !== this.lampFor) { this.lampFor = lit; if (lit) { this.lamp.position.copy(lit.lampAt); this.lamp.distance = lit.lampReach; } }
    this.lamp.intensity = !lit ? 0 : lit === inRoom ? 2.6 : 0.85;
    let cap = Infinity, axis: number | null = null, duck = !!inRoom;
    for (const r of this.active) {
      const dg = Math.hypot(p.x - r.gate.x, p.z - r.gate.z);
      if (dg < DUCK && Math.abs(p.y - r.gate.y) < 1.5) duck = true;
      if (r !== inRoom && (dg > APPROACH || Math.abs(p.y - r.gate.y) > 2.5)) continue;
      cap = Math.min(cap, r === inRoom ? INSIDE_CAM : INSIDE_CAM + (dg / APPROACH) * 3); // closer to the door, closer the camera
      if (dg < APPROACH && P.speed > 0.5 && !P.mount) { // heading for the doorway (in or out): line the camera up with it
        const inx = r.gate.x - r.door.x, inz = r.gate.z - r.door.z, l = Math.hypot(inx, inz) || 1, dir = P.vel.x * inx / l + P.vel.z * inz / l;
        if (Math.abs(dir) > P.speed * 0.5) axis = Math.atan2(inx / l, inz / l) + (dir > 0 ? Math.PI : 0); // camera behind you along the axis
      }
    }
    P.camCap = cap;
    if (axis != null) { let d = axis - P.camYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); P.camYaw += d * Math.min(1, dt * 2.5); }
    this.room = inRoom;
    // half the doorways are drawn lower than he is tall (1.35-1.75 m in the smaller houses): through them, and under the
    // room's ceiling, his head passes under the lintel instead of the lintel stopping him at the door; and walking at a
    // door (or a wall in the room) goes in, it does not start a climb up the wall over it
    P.duck = duck;
    if (inRoom) { const cam = P.camera as THREE.Camera; cam.position.y = Math.min(cam.position.y, inRoom.ceilY - 0.3); }
  }

  /** Whether the point lies inside a room (in its footprint, between floor and ceiling). */
  private contains(r: Room, p: THREE.Vector3) {
    const l = _v.copy(p).applyMatrix4(r.inv);
    return Math.abs(l.x) < r.ext.x && Math.abs(l.z) < r.ext.z && l.y > r.base - 0.6 && l.y < r.base + r.ext.y;
  }

  /** Keep the rooms of the (up to MAX_ROOMS) nearest buildings in the world; take far ones out. */
  private scan(p: THREE.Vector3) {
    for (const r of [...this.active]) if (Math.hypot(p.x - r.door.x, p.z - r.door.z) > ROOM_FAR && r !== this.room) this.deactivate(r);
    const near = this.doors.map(d => [d, Math.hypot(p.x - d.x, p.z - d.z)] as const).filter(([, d]) => d < ROOM_NEAR).sort((a, b) => a[1] - b[1]).slice(0, MAX_ROOMS);
    for (const [d] of near) {
      const r = this.built.get(d.id);
      if (r) { if (!this.active.has(r)) this.activate(r); continue; }
      if (this.loading.has(d.id)) continue;
      this.loading.add(d.id);
      this.roomModel(d.kind).then(m => { const room = this.build(d, m); this.built.set(d.id, room); this.activate(room); })
        .catch(e => console.error(`Interiors: no room for ${d.id} (the building stays solid)`, e))
        .finally(() => this.loading.delete(d.id));
    }
  }

  private activate(r: Room) {
    if (this.active.size >= MAX_ROOMS + 1) { // too many: drop the farthest
      const p = this.host.player.pos, far = [...this.active].filter(x => x !== this.room).sort((a, b) => Math.hypot(p.x - b.door.x, p.z - b.door.z) - Math.hypot(p.x - a.door.x, p.z - a.door.z))[0];
      if (far) this.deactivate(far);
    }
    this.host.world.add(r.root);
    for (const s of r.shapes) s.off = false;
    if (r.door.hc && r.door.hc.R == null) r.door.hc.off = true; // (a box round the building gives way to the room's walls; drawn walls are the room's own)
    this.active.add(r);
  }

  private deactivate(r: Room) {
    r.root.removeFromParent();
    for (const s of r.shapes) s.off = true;
    if (r.door.hc && r.door.hc.R == null) r.door.hc.off = false;
    this.active.delete(r);
  }

  /** The room model for a building kind (cached); null when the file is missing or failed to load. */
  private roomModel(kind: string) {
    if (!this.models.has(kind)) {
      const path = asset('interiors', kind) as string | null;
      this.models.set(kind, (path ? loadGLB(path, `interior "${kind}"`) : Promise.resolve(null)).then((m: THREE.Object3D | null) => { const r = m ? selfLit(m) : null; this.resolved.set(kind, r); return r; }));
    }
    return this.models.get(kind)!;
  }

  /** Place a room (the GLB, or a procedural stand-in) with the building's transform and make its colliders (off). */
  private build(door: Door, model: THREE.Object3D | null): Room {
    const root = model ? model.clone() : fallbackRoom();
    root.matrixAutoUpdate = false; root.matrix.copy(door.model); root.updateMatrixWorld(true);
    root.traverse(o => { o.castShadow = false; o.receiveShadow = true; }); // (the building's own walls shade it)
    const R = root.getObjectByName('Room'); // position = floor centre, scale = (inner half width, height, inner half depth)
    const ext = R ? R.scale.clone() : new THREE.Vector3(3, 3.2, 2.5), base = R ? R.position.y : 1;
    const layoutSeed = Math.abs(Math.round(door.x * 13 + door.z * 7)) % 4;
    populateInteriorProps(root, ext, base, door.kind, layoutSeed);
    const M = door.model, s = new THREE.Vector3().setFromMatrixScale(M).x;
    const world = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(M);
    const floorY = world(0, base, 0).y, ceilY = world(0, base + ext.y, 0).y, top = ceilY + 3;
    const C = this.host.colliders, shapes: Shape[] = [], xi = ext.x, zi = ext.z;
    const box = (lx: number, lz: number, hx: number, hz: number, h: number, o: Record<string, unknown> = { noClimb: true }) => {
      const p = world(lx, base, lz), c = C.box(p.x, p.z, door.ry, hx * s, hz * s, h, { off: true, ...o }); shapes.push(c); return c;
    };
    // walls (the building's front, +z, has the doorway). The doorway, its steps and the lane up to it are on the door
    // marker's line, x = lx: on a front of an even number of bays (house, two) that is the bay right of the middle, a
    // metre off the building's axis (tools/generate_buildings.py); built on the axis, you walked up unseen steps beside
    // the drawn ones, through the wall next to the doorway.
    const inv = new THREE.Matrix4().copy(M).invert(), lD = new THREE.Vector3(door.x, door.y, door.z).applyMatrix4(inv), lDoor = lD.z, lx = lD.x;
    // (a building solid as it is drawn, Places.js, has its own walls round the room and a block across its doorway while
    // the door is shut: walls of the room's here stood 8 cm outside the drawn ones, up through the roof, and were not
    // for climbing, so near a room the house could not be climbed)
    const drawn = door.hc?.R != null, out = WALL / 2 / s, W = xi + 2 * out;
    const span = (a: number, b: number, z: number, hz: number, h: number, o?: Record<string, unknown>) => { if (b - a > 1e-3) box((a + b) / 2, z, (b - a) / 2, hz, h, o); };
    let doorway: Shape | null = null;
    if (!drawn) {
      box(-(xi + out), 0, out, zi + 2 * out, top); box(xi + out, 0, out, zi + 2 * out, top); box(0, -(zi + out), W, out, top);
      span(-W, lx - GAP / s, zi + out, out, top); span(lx + GAP / s, W, zi + out, out, top); // the front either side of the doorway
      doorway = box(lx, zi + out, GAP / s, out, top);
    }
    // floor, then the way up to the door
    box(0, 0, xi + 2 * out, zi + 2 * out, floorY, { floor: true });
    if (door.kind !== 'kura') {
      // houses (tools/blender/build_parts.py): a raised veranda VERANDA deep along the front and five treads of TREAD
      // (model units, 0.2 high each) down from its edge in line with the door. The veranda either side of the entrance
      // is solid (you can't walk under it, you can hop up onto it); the entrance lane and the treads are floors to walk up.
      const wall = zi + 0.12, edge = wall + VERANDA, halfW = xi + 0.32, lane = 0.8;
      box(lx, (wall + edge) / 2, lane, VERANDA / 2 + 0.05, floorY, { floor: true });
      span(-halfW, lx - lane, (wall + edge) / 2, VERANDA / 2, floorY, {}); span(lx + lane, halfW, (wall + edge) / 2, VERANDA / 2, floorY, {});
      for (let i = 0; i < 5; i++) box(lx, edge + TREAD * (i + 0.5), 0.75, TREAD / 2 + 0.02, floorY - 0.2 * (i + 1) * s, { floor: true });
      // on a slope the ground can lie lower than the last tread: carry on down (unseen steps) until it is within a step
      for (let i = 5, top = floorY - 1.0 * s; i < 12; i++) {
        const at = world(lx, base, edge + TREAD * (i + 0.5)), g = this.host.land.heightAt(at.x, at.z);
        if (top - g < 0.3) break;
        top -= Math.min(0.3, top - g); box(lx, edge + TREAD * (i + 0.5), 0.75, TREAD / 2 + 0.02, top, { floor: true });
      }
    } else { // storehouses: a short run of steps out to the door marker
      box(lx, (zi + lDoor) / 2, GAP / s + 0.5, Math.max(0.2, (lDoor - zi) / 2 + 0.1), floorY, { floor: true });
      const ground = this.host.land.heightAt(door.x, door.z), rise = floorY - ground, n = Math.max(0, Math.ceil(rise / STEP) - 1);
      for (let i = 1; i <= n; i++) box(lx, lDoor + (i * 0.5) / s, GAP / s + 0.4, 0.3 / s, floorY - (rise * i) / (n + 1), { floor: true });
    }
    return { door, root, shapes, doorway, gate: world(lx, base, zi + out), inv, ext, base, ceilY, lampAt: world(0, base + ext.y * 0.55, 0), lampReach: Math.max(ext.x, ext.z) * 3.2 };
  }
}

const _v = new THREE.Vector3();

/** Authentic wooden Shoji / Fusuma rail-sliding sound effect + end-stop clack. */
export function playShojiSlide(open: boolean) {
  const m = mixer();
  if (!m || m.ctx.state !== 'running') return;
  const now = m.ctx.currentTime;
  // Cedar rail friction hiss
  m.burst('sfx', now, 0.34, open ? 820 : 680, open ? 1180 : 520, 0.085, 2.2, 'bandpass');
  // Soft wooden end-stop clack
  m.tone('sfx', now + 0.32, 0.06, open ? 260 : 190, 120, 0.09, 'triangle');
}

/**
 * Populate Sengoku / Shinto interior props on the 1-Ken (1.8m x 1.8m) grid:
 * Tatami mats, sunken Irori hearth fire pit + warm point light, hanging Kakemono calligraphy scroll,
 * Katana-kake weapon rack, and Zabuton floor cushions.
 */
function populateInteriorProps(root: THREE.Object3D, ext: THREE.Vector3, base: number, kind: string, layout = 0) {
  const props = new THREE.Group();
  props.name = 'InteriorProps';
  const P = (PROPS ??= makeProps());

  // Storehouse (kura): wooden storage shelves, crates, and sake casks
  if (kind === 'kura') {
    const crateGeo = new THREE.BoxGeometry(0.75, 0.72, 0.75);
    const caskGeo = new THREE.CylinderGeometry(0.32, 0.34, 0.78, 10);
    for (const [cx, cz, stacked] of [[-ext.x + 0.65, -ext.z + 0.65, true], [ext.x - 0.65, -ext.z + 0.65, false], [-ext.x + 0.65, 0.2, false]]) {
      const c1 = new THREE.Mesh(crateGeo, P.wood); c1.position.set(cx as number, base + 0.36, cz as number); props.add(c1);
      if (stacked) { const c2 = new THREE.Mesh(crateGeo, P.wood); c2.position.set(cx as number, base + 1.08, cz as number); c2.rotation.y = 0.25; props.add(c2); }
    }
    for (let i = 0; i < 3; i++) {
      const cask = new THREE.Mesh(caskGeo, P.cushion);
      cask.position.set(ext.x - 0.6, base + 0.39, -0.4 + i * 0.78);
      props.add(cask);
    }
    root.add(props);
    return;
  }

  // Helper: laid futon bedding (mattress + folded quilt + pillow)
  const addFuton = (fx: number, fz: number, rot = 0) => {
    const fg = new THREE.Group(); fg.position.set(fx, base, fz); fg.rotation.y = rot;
    const mat = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.09, 1.85), P.scroll); mat.position.y = 0.045; fg.add(mat);
    const quilt = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.08, 1.25), P.cushion); quilt.position.set(0, 0.11, 0.24); fg.add(quilt);
    const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.11, 0.24), P.scroll); pillow.position.set(0, 0.12, -0.68); fg.add(pillow);
    props.add(fg);
  };
  // Helper: low wooden tea / dining table
  const addTable = (tx: number, tz: number, w = 1.15, d = 0.72) => {
    const tg = new THREE.Group(); tg.position.set(tx, base, tz);
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), P.wood); top.position.y = 0.36; tg.add(top);
    const legGeo = new THREE.BoxGeometry(0.07, 0.34, 0.07);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, P.wood); leg.position.set(sx * (w * 0.42), 0.17, sz * (d * 0.4)); tg.add(leg);
    }
    props.add(tg);
  };
  // Helper: wooden tansu chest
  const addChest = (cx: number, cz: number, rot = 0) => {
    const chest = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.92, 0.52), P.wood);
    chest.position.set(cx, base + 0.46, cz); chest.rotation.y = rot;
    props.add(chest);
  };

  // 1. Tatami mats (1.8m x 0.9m) laid across floor
  const cols = Math.max(2, Math.floor((ext.x * 1.8) / 1.8));
  const rows = Math.max(2, Math.floor((ext.z * 1.8) / 0.9));
  const tatamiInst = new THREE.InstancedMesh(P.tatamiGeo, P.tatami, cols * rows);
  const m4 = new THREE.Matrix4();
  let idx = 0;
  const hasHearth = layout !== 2;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const tx = (i - (cols - 1) * 0.5) * 1.78;
      const tz = (j - (rows - 1) * 0.5) * 0.88;
      if (hasHearth && Math.abs(tx) < 0.65 && Math.abs(tz) < 0.65) m4.makeScale(0, 0, 0);
      else m4.makeTranslation(tx, base + 0.02, tz);
      tatamiInst.setMatrixAt(idx++, m4);
    }
  }
  tatamiInst.instanceMatrix.needsUpdate = true;
  props.add(tatamiInst);

  // 2. Sunken Irori Hearth (for layouts 0, 1, 3)
  if (hasHearth) {
    const iroriFrame = new THREE.Mesh(P.frameGeo, P.wood); iroriFrame.position.set(0, base + 0.06, 0); props.add(iroriFrame);
    const iroriAsh = new THREE.Mesh(P.ashGeo, P.ash); iroriAsh.position.set(0, base + 0.05, 0); props.add(iroriAsh);
    const embers = new THREE.Mesh(P.emberGeo, P.ember); embers.scale.set(1.2, 0.5, 1.2); embers.position.set(0, base + 0.11, 0); props.add(embers);
  }

  // 3. Layout-specific floor plan & furnishings
  if (layout === 0) {
    // Cozy cottage: hearth + cushions + corner futon + low tea table + scroll
    for (const [cx, cz] of [[-0.95, 0], [0.95, 0], [0, -0.95]]) {
      const c = new THREE.Mesh(P.cushionGeo, P.cushion); c.position.set(cx, base + 0.045, cz); props.add(c);
    }
    addFuton(ext.x - 0.85, -ext.z + 1.1, 0);
    addTable(-ext.x + 0.9, -ext.z + 0.9, 1.0, 0.68);
  } else if (layout === 1) {
    // Two-room family home: partial shoji divider separating living hearth from sleeping alcove (2 futons + tansu)
    const divH = Math.min(2.1, ext.y * 0.72), divW = Math.max(1.2, ext.x * 0.85);
    const divider = new THREE.Mesh(new THREE.BoxGeometry(divW, divH, 0.08), P.scroll);
    divider.position.set(ext.x - divW * 0.5 - 0.15, base + divH * 0.5, -0.2);
    props.add(divider);
    const divFrame = new THREE.Mesh(new THREE.BoxGeometry(divW + 0.08, 0.1, 0.12), P.wood);
    divFrame.position.set(ext.x - divW * 0.5 - 0.15, base + divH, -0.2);
    props.add(divFrame);
    addFuton(ext.x - 0.72, -ext.z + 1.05, 0);
    if (ext.x > 2.6) addFuton(ext.x - 1.85, -ext.z + 1.05, 0);
    addChest(-ext.x + 0.85, -ext.z + 0.42, 0);
    for (const [cx, cz] of [[-0.95, 0.1], [0, 0.95]]) {
      const c = new THREE.Mesh(P.cushionGeo, P.cushion); c.position.set(cx, base + 0.045, cz); props.add(c);
    }
  } else if (layout === 2) {
    // Artisan / Merchant home: long workbench counter, storage crates, tansu chest, back futon
    addTable(0, -0.1, Math.min(2.4, ext.x * 1.1), 0.78);
    const crateGeo = new THREE.BoxGeometry(0.65, 0.65, 0.65);
    for (const [cx, cz] of [[-ext.x + 0.55, -ext.z + 0.55], [-ext.x + 0.55, -ext.z + 1.3], [ext.x - 0.55, 0.5]]) {
      const cr = new THREE.Mesh(crateGeo, P.wood); cr.position.set(cx, base + 0.325, cz); props.add(cr);
    }
    addChest(0, -ext.z + 0.42, 0);
    addFuton(ext.x - 0.82, -ext.z + 1.08, 0);
  } else {
    // Warrior / Samurai lodge: hearth + weapon rack + lacquered stand + dining table + futon
    for (const [cx, cz] of [[-0.95, 0], [0.95, 0]]) {
      const c = new THREE.Mesh(P.cushionGeo, P.cushion); c.position.set(cx, base + 0.045, cz); props.add(c);
    }
    addFuton(ext.x - 0.82, -ext.z + 1.05, 0);
    addTable(0, -ext.z + 0.95, 1.35, 0.75);
    const rack = new THREE.Group();
    rack.position.set(-ext.x + 0.24, base + 0.35, -0.3);
    rack.add(new THREE.Mesh(P.rackGeo, P.wood));
    const bladeRack = new THREE.Mesh(P.bladeGeo, P.border); bladeRack.rotation.x = Math.PI / 2; bladeRack.position.set(0.04, 0.22, 0); rack.add(bladeRack);
    props.add(rack);
  }

  // 4. Hanging Kakemono calligraphy scroll on back wall (-Z)
  const scrollPaper = new THREE.Mesh(P.scrollGeo, P.scroll);
  scrollPaper.position.set(layout === 1 ? -ext.x * 0.35 : 0, base + ext.y * 0.56, -ext.z + 0.06);
  props.add(scrollPaper);
  const scrollRoller = new THREE.Mesh(P.rollerGeo, P.border);
  scrollRoller.rotation.z = Math.PI / 2;
  scrollRoller.position.set(layout === 1 ? -ext.x * 0.35 : 0, base + ext.y * 0.56 - 0.68, -ext.z + 0.06);
  props.add(scrollRoller);

  root.add(props);
}
/** One set of materials and shapes for every room's furnishings: a room coming into reach builds nothing new for the GPU. */
let PROPS: ReturnType<typeof makeProps> | null = null;
function makeProps() {
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
  return {
    tatami: std({ color: '#b8a968', roughness: 0.88, emissive: '#3a321a', emissiveIntensity: 0.14 }), border: std({ color: '#283428', roughness: 0.9 }),
    wood: std({ color: '#4a3220', roughness: 0.85, emissive: '#22140a', emissiveIntensity: 0.15 }), ash: std({ color: '#585450', roughness: 0.95 }),
    ember: std({ color: '#ff5218', emissive: '#ff4810', emissiveIntensity: 2.2, roughness: 0.4 }), cushion: std({ color: '#324868', roughness: 0.85, emissive: '#141e2c', emissiveIntensity: 0.15 }),
    scroll: std({ color: '#f0ead8', roughness: 0.9, emissive: '#685e48', emissiveIntensity: 0.18 }),
    tatamiGeo: new THREE.BoxGeometry(1.72, 0.03, 0.84), frameGeo: new THREE.BoxGeometry(1.1, 0.12, 1.1), ashGeo: new THREE.BoxGeometry(0.92, 0.08, 0.92), emberGeo: new THREE.DodecahedronGeometry(0.22, 1),
    cushionGeo: new THREE.BoxGeometry(0.52, 0.07, 0.52), scrollGeo: new THREE.BoxGeometry(0.55, 1.35, 0.02), rollerGeo: new THREE.CylinderGeometry(0.025, 0.025, 0.64, 8),
    rackGeo: new THREE.BoxGeometry(0.28, 0.55, 0.75), bladeGeo: new THREE.CylinderGeometry(0.022, 0.022, 0.95, 8),
  };
}

/** Rooms are lit from within (lamps, paper walls): each material glows a little with its own colours. */
function selfLit(model: THREE.Object3D) {
  const done = new Map<THREE.Material, THREE.Material>();
  model.traverse(o => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const src = m.material as THREE.MeshStandardMaterial;
    if (!done.has(src)) {
      const c = src.clone();
      if (!/fire/i.test(c.name)) { c.emissive = new THREE.Color('#8a6a50'); c.emissiveMap = c.map ?? null; c.emissiveIntensity = 0.16; }
      if (/plaster/i.test(c.name)) c.color.multiplyScalar(0.8); // (bare white walls read as glare indoors)
      done.set(src, c);
    }
    m.material = done.get(src)!;
  });
  return model;
}

/** Stand-in room (authored-space conventions of tools/generate_buildings.py) for a missing interior model. */
function fallbackRoom(): THREE.Object3D {
  const g = new THREE.Group(), xi = 3, zi = 2.5, h = 3.2, base = 1;
  const wallMat = new THREE.MeshStandardMaterial({ color: '#e8e0d0', roughness: 0.9, side: THREE.BackSide, emissive: '#6a5a48' });
  const box = new THREE.Mesh(new THREE.BoxGeometry(xi * 2, h, zi * 2), wallMat); box.position.set(0, base + h / 2, 0); g.add(box);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(xi * 2, zi * 2), new THREE.MeshStandardMaterial({ color: '#b8a070', roughness: 0.9, emissive: '#4a3a28' }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = base + 0.01; g.add(floor);
  const room = new THREE.Object3D(); room.name = 'Room'; room.position.set(0, base, 0); room.scale.set(xi, h, zi); g.add(room);
  return g;
}
