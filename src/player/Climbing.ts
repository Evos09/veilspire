import * as THREE from 'three';

// ============================================================================
// SECTION 3.1: 360° FREE CLIMBING ENGINE (there is no glider: a jump or a drop off a face is a fall)
// ============================================================================

export const COS_50_DEG = Math.cos((50 * Math.PI) / 180); // ~0.6427876

// Stamina depletion coefficients:
// dS/dt = -(S_base + S_angle * (1.0 - N_y) + S_move * ||V_climb||)
const S_BASE = 2.0;
const S_ANGLE = 4.2;
const S_MOVE = 3.5;

const CHEST_PROBE_Y = 1.35;
const KNEE_PROBE_Y = 0.45;
const PROBE_DIST = 0.72;
const PROBE_SLICE = 0.2; // (m, half the height of the body slice a probe tests)
const HANDHOLD_DIST = 0.45;

export interface ProbeHit {
  hit: boolean;
  normal: THREE.Vector3;
  point: THREE.Vector3;
  topY: number;
  terrain: boolean;
}

export interface ClimbState {
  nx: number;
  ny: number;
  nz: number;
  terrain: boolean;
  vu?: number;
  vs?: number;
  tilt?: number;
  handholdDist: number;
  handholdCount: number;
  leapTimer: number;
  slipTimer: number;
  ledgeHoist: null | {
    t: number;
    dur: number;
    startPos: THREE.Vector3;
    targetPos: THREE.Vector3;
  };
}

const _probeDir = new THREE.Vector3();
const _probePt = new THREE.Vector3();
const _normTmp = new THREE.Vector3();

/**
 * Cast a horizontal probe ray at height offset `heightOffset` along `forwardYaw` to detect climbable walls/slopes.
 */
export function castClimbProbe(
  pos: THREE.Vector3,
  forwardYaw: number,
  heightOffset: number,
  land: { heightAt(x: number, z: number): number; normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3 },
  colliders?: {
    inside?(x: number, y: number, z: number, r?: number): boolean;
    resolve?(p: THREE.Vector3, r?: number, step?: number, slope?: number, h?: number): { top: number; noClimb?: boolean } | null;
    floorAt?(x: number, z: number, y: number, r?: number): number;
  } | null,
  out: ProbeHit = blankHit(),
): ProbeHit {
  const fx = Math.sin(forwardYaw);
  const fz = Math.cos(forwardYaw);
  _probeDir.set(fx, 0, fz);
  const py = pos.y + heightOffset;

  // 1. Check structural colliders & Cryonis pillars along ray
  if (colliders?.resolve) {
    const steps = 4;
    for (let i = 1; i <= steps; i++) {
      const d = (i / steps) * PROBE_DIST;
      // a slice of the body round the probe's height, not a whole body standing on it: that reached 1.7 m higher and
      // found the wall over a doorway or the eave over a veranda, and started a climb in front of a door
      _probePt.set(pos.x + fx * d, py - PROBE_SLICE, pos.z + fz * d);
      const bx = _probePt.x;
      const bz = _probePt.z;
      const hit = colliders.resolve(_probePt, 0.36, 0.05, 0, PROBE_SLICE * 2);
      if (hit && !hit.noClimb && py < hit.top - 0.05) {
        let nx = _probePt.x - bx;
        let nz = _probePt.z - bz;
        const nl = Math.hypot(nx, nz);
        if (nl > 1e-5) {
          nx /= nl;
          nz /= nl;
        } else {
          nx = -fx;
          nz = -fz;
        }
        out.hit = true; out.normal.set(nx, 0, nz); out.point.copy(_probePt); out.topY = hit.top; out.terrain = false;
        return out;
      }
    }
  }

  // 2. Check steep terrain along probe ray
  const tx = pos.x + fx * (PROBE_DIST * 0.65);
  const tz = pos.z + fz * (PROBE_DIST * 0.65);
  const th = land.heightAt(tx, tz);
  if (th >= py - 0.15) {
    const n = land.normalAt(tx, tz, _normTmp);
    // Surface normal dot product N_wall · (0, 1, 0) < cos(50°)
    if (n.y < COS_50_DEG) {
      out.hit = true; out.normal.copy(n); out.point.set(tx, py, tz); out.topY = th + 2.0; out.terrain = true;
      return out;
    }
  }

  out.hit = false; out.normal.set(0, 1, 0); out.point.set(tx, py, tz); out.topY = -Infinity; out.terrain = false;
  return out;
}
const blankHit = (): ProbeHit => ({ hit: false, normal: new THREE.Vector3(0, 1, 0), point: new THREE.Vector3(), topY: -Infinity, terrain: false });
// (one result, rewritten by each probe and read at once: two probes every frame you are moving)
const _probe = { chest: blankHit(), knee: blankHit(), isWallContact: false, isLedgeTop: false };

/**
 * Dual-probe (chest + knee) surface & ledge detection (Section 3.1.1 & 3.1.4).
 */
export function probeWallAndLedge(
  pos: THREE.Vector3,
  forwardYaw: number,
  land: { heightAt(x: number, z: number): number; normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3 },
  colliders?: any,
): { chest: ProbeHit; knee: ProbeHit; isWallContact: boolean; isLedgeTop: boolean } {
  const chest = castClimbProbe(pos, forwardYaw, CHEST_PROBE_Y, land, colliders, _probe.chest);
  const knee = castClimbProbe(pos, forwardYaw, KNEE_PROBE_Y, land, colliders, _probe.knee);
  const activeHit = chest.hit ? chest : knee;
  const isWallContact = activeHit.hit && activeHit.normal.y < COS_50_DEG;
  // Ledge Grab & Hoist: upper probe detects empty air while lower probe detects solid wall
  const isLedgeTop = !chest.hit && knee.hit && knee.normal.y < COS_50_DEG;
  _probe.isWallContact = isWallContact; _probe.isLedgeTop = isLedgeTop;
  return _probe;
}

/**
 * Compute stamina depletion rate dS/dt (Section 3.1.2):
 * dS/dt = -(S_base + S_angle * (1.0 - N_y) + S_move * ||V_climb||)
 */
export function computeClimbStaminaDrain(ny: number, climbSpeed: number): number {
  const nyClamped = THREE.MathUtils.clamp(ny, -0.5, 1.0);
  return S_BASE + S_ANGLE * (1.0 - nyClamped) + S_MOVE * climbSpeed;
}

/**
 * Evaluate rain slip check on every 4th handhold when Weather.wetness > 0.4 (Section 3.1.3):
 * P(slip) = 0.85 * slopeSteepness
 */
export function evaluateRainSlip(
  climb: ClimbState,
  stepDist: number,
  wetness: number,
  rng: () => number = Math.random,
): { slipped: boolean; dropMeters: number; extraStaminaRatio: number } {
  climb.handholdDist += stepDist;
  if (climb.handholdDist < HANDHOLD_DIST) {
    return { slipped: false, dropMeters: 0, extraStaminaRatio: 0 };
  }
  while (climb.handholdDist >= HANDHOLD_DIST) {
    climb.handholdDist -= HANDHOLD_DIST;
    climb.handholdCount++;
    if (wetness > 0.4 && climb.handholdCount % 4 === 0) {
      const slopeSteepness = THREE.MathUtils.clamp(1.0 - (climb.ny ?? 0), 0.15, 1.0);
      const pSlip = 0.85 * slopeSteepness;
      if (rng() < pSlip) {
        return { slipped: true, dropMeters: 1.8, extraStaminaRatio: 0.15 };
      }
    }
  }
  return { slipped: false, dropMeters: 0, extraStaminaRatio: 0 };
}

// ============================================================================
// THE CLIMBER ON THE SURFACE
// Where the body goes on a wall, a rock or a mountainside, and where each hand and foot holds on, all found on the real
// surface: the terrain as it is drawn (Land.heightAt is its triangles) and every solid shape (colliders.inside). The body
// used to stand a fixed step off the slope under its feet, leaning to that one slope: where the face steepened above
// him, or bulged, his chest, hat and hands went into the mountain (20-30 cm). Now rays in front of the body find the
// face from the shins to over the head, a plane is fitted through them (smoothed), the body lies along it, and the hands
// and feet hold on where rays meet the face, each hold kept where it is in the world while the body moves past it.
// Player.finishUpdate places the model by it; Player.js climbPose poses the limbs on it and keeps the torso off it.
// Author: Claude.
// ============================================================================

/** What a climber holds on to: the terrain (its drawn triangles) and anything solid (buildings, walls, rocks, ice pillars). */
export interface ClimbWorld {
  land: { heightAt(x: number, z: number): number };
  colliders?: { inside(x: number, y: number, z: number, pad?: number): boolean } | null;
}
const RAY_STEP = 0.06;
const solidAt = (W: ClimbWorld, x: number, y: number, z: number) => y < W.land.heightAt(x, z) || !!W.colliders?.inside(x, y, z, 0);
/**
 * How far along the ray from (ox, oy, oz) in the unit direction (dx, dy, dz) the climbable surface is, NaN if it is not
 * within `max` m. Marched RAY_STEP at a time, the crossing then halved to under a millimetre. A ray that starts in the
 * rock backs out along -d first and gives minus the depth it started at.
 */
export function surfaceRay(W: ClimbWorld, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): number {
  let a = NaN, b = NaN;
  if (solidAt(W, ox, oy, oz)) { for (let t = -RAY_STEP; t >= -1; t -= RAY_STEP) if (!solidAt(W, ox + dx * t, oy + dy * t, oz + dz * t)) { a = t; b = t + RAY_STEP; break; } }
  else for (let t = RAY_STEP; t <= max + 1e-6; t += RAY_STEP) if (solidAt(W, ox + dx * t, oy + dy * t, oz + dz * t)) { a = t - RAY_STEP; b = t; break; }
  if (Number.isNaN(a)) return NaN;
  for (let i = 0; i < 7; i++) { const m = (a + b) / 2; if (solidAt(W, ox + dx * m, oy + dy * m, oz + dz * m)) b = m; else a = m; }
  return (a + b) / 2;
}

/** Heights (m up the face from the feet) and offsets to his left the face is sampled at in front of the body. */
export const CLIMB_COL_H = [0.3, 0.7, 1.05, 1.35, 1.35, 1.35, 1.65, 1.95];
export const CLIMB_COL_X = [0, 0, 0, 0, 0.22, -0.22, 0, 0];
/** m from the face to the line of the body (the model's up axis through the feet origin): climbPose pushes the torso out from there if the face bulges. */
export const CLIMB_STAND = 0.26;
/** m climbed per full cycle of the four limbs; the share of the cycle a limb holds on. */
export const CLIMB_STRIDE = 0.9, CLIMB_STANCE = 0.62;
// each limb's place in the cycle (left hand, right hand, left foot, right foot: a foot moves with the opposite hand, a
// touch after it), where it holds at mid-stance (m to his left, m up from the feet), how far off the face it swings.
// (The feet at 0.38 stepped up to 15 cm under the hip joint: the leg folded flat, the knee under the foot or in the wall.)
const OFFS = [0, 0.5, 0.55, 0.05], HOME = [[0.22, 1.42], [-0.22, 1.42], [0.18, 0.24], [-0.18, 0.24]], LIFT = [0.12, 0.12, 0.09, 0.09];
// getting on (and catching hold after a leap): each limb goes from where it was to its first hold, left hand first, then
// the right foot, the right hand and the left foot (s after the start), each taking ENTRY s
const ENTRY = 0.24, ENTRY_AT = [0, 0.12, 0.19, 0.07];
const LET_GO = 0.3;  // m: a hold this far from where the limb would hold now (the face turning under him, a corner) is let go and a new one taken, over REGRIP s
const REGRIP = 0.2;
const SETTLE = 1.8;  // cycles a second: stopping, a hand or foot in mid-move finishes it, then all four hold still
/** The cycle's pace: slow as a hand takes its hold, fastest halfway through the next reach as the other hand pulls, so
 *  the body rises in a pull after each reach. As the cycle runs on the distance climbed, the time spent in a stretch of it
 *  goes as 1 / surge: surge = 1 / (1 + s cos) spends exactly the steady speed's time per cycle, the same speed on average. */
const SURGE = 0.45;

/** One hand or foot. cur: where it is now (world, on the face or in the air); n: the face's outward normal there; kind: 0 nothing to hold (in the air), 1 the face, 2 the top of a ledge. */
export interface ClimbLimb { cur: THREE.Vector3; at: THREE.Vector3; to: THREE.Vector3; from: THREE.Vector3; n: THREE.Vector3; kind: number; toKind: number; planted: boolean; re: number }

const _o = new THREE.Vector3(), _t = new THREE.Vector3(), _sp = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const NRM_D = 0.07, _abcd = [_a, _b, _c, _d]; // m either side of a hold the face is found again, for its slope there

/**
 * The climber's body on the surface (one per player). Player.updateClimb moves the feet origin (P.pos) and calls advance()
 * with the distance covered; update() then finds the face, where the body goes (root, pitch, yaw) and where each limb is.
 * mode: 'climb'; 'leap' (the climbing jump: k its progress, the hands let go and reach up); 'mantle' (over the top:
 * k its progress, the hands on the lip, the feet stepping up to stand).
 */
export class ClimbBody {
  /** The face's outward normal in front of the body (smoothed), its up direction and the climber's left along it. */
  n = new THREE.Vector3(0, 0, 1); up = new THREE.Vector3(0, 1, 0); left = new THREE.Vector3(1, 0, 0);
  /** The face under the feet origin, where the model's origin goes on it, and that place less P.pos (kept after letting go, to ease out of it). */
  foot = new THREE.Vector3(); root = new THREE.Vector3(); off = new THREE.Vector3();
  /** The body's lean along the face (rad, forward into it) and its heading (facing into it). */
  pitch = 0; yaw = 0;
  /** The face straight in front of the body at CLIMB_COL_H (hit[k] false where there is none: over the top, past an edge). */
  col = CLIMB_COL_H.map(() => new THREE.Vector3()); hit = CLIMB_COL_H.map(() => false);
  limbs: ClimbLimb[] = OFFS.map(() => ({ cur: new THREE.Vector3(), at: new THREE.Vector3(), to: new THREE.Vector3(), from: new THREE.Vector3(), n: new THREE.Vector3(0, 0, 1), kind: 0, toKind: 0, planted: false, re: REGRIP }));
  /** The cycle (0..1, advanced by distance climbed), the way the holds move over the face (to his left, up), the blend in and out (Player). */
  ph = 0; dx = 0; dy = 1; w = 0;
  mode: 'climb' | 'leap' | 'mantle' = 'climb'; k = 0;
  /** Mantle: where the hands go on top (the middle between them), where the feet end up standing, and the ground's normal at each. */
  lip = new THREE.Vector3(); stand = new THREE.Vector3(); lipN = new THREE.Vector3(0, 1, 0); standN = new THREE.Vector3(0, 1, 0);
  /** Mantle onto the top of a mountainside (the body goes up the ground first and the feet step after it), not a wall's. */
  slopeTop = false;
  private fresh = true; private W: ClimbWorld | null = null;
  private start = OFFS.map(() => new THREE.Vector3()); private entry = OFFS.map(() => ENTRY); private onFace = false;

  /**
   * Onto a face with this outward normal: the holds are found anew. from: where each limb's hold point is now (world:
   * left hand, right hand, left foot, right foot), for it to go from there to its first hold.
   */
  begin(n: THREE.Vector3, from?: THREE.Vector3[]) {
    this.n.copy(n).normalize(); this.frame(); this.fresh = true; this.mode = 'climb'; this.k = 0; this.ph = 0; this.dx = 0; this.dy = 1;
    for (let i = 0; i < 4; i++) { if (from) this.start[i].copy(from[i]); this.entry[i] = from ? -ENTRY_AT[i] : ENTRY; }
    this.onFace = !from;
  }
  /** After a leap: every hold found again, each limb going to it from where it is in the air. */
  regrip() { this.fresh = true; for (let i = 0; i < 4; i++) { this.start[i].copy(this.limbs[i].cur); this.entry[i] = -ENTRY_AT[i] * 0.5; } }
  /** Move the cycle on by a distance climbed over the face (m). */
  advance(dist: number) { this.ph = (this.ph + dist / CLIMB_STRIDE) % 1; }
  /** How fast to climb at this point of the cycle, times the steady speed. */
  surge() { return 1 / (1 + SURGE * Math.cos(4 * Math.PI * this.ph)); }
  /** How far the world point p is off the surface in front of it, along the face's normal (m, < 0 in it); Infinity if there is none within a metre. */
  gap(p: THREE.Vector3) {
    const n = this.n, W = this.W; if (!W) return Infinity;
    const t = surfaceRay(W, p.x + n.x * 0.6, p.y + n.y * 0.6, p.z + n.z * 0.6, -n.x, -n.y, -n.z, 1.6);
    return Number.isNaN(t) ? Infinity : 0.6 - t;
  }
  /** How far the world point p is above the surface straight under it (m, < 0 in it); Infinity if there is none within 0.6 m. */
  below(p: THREE.Vector3) {
    const W = this.W; if (!W) return Infinity;
    const t = surfaceRay(W, p.x, p.y + 0.3, p.z, 0, -1, 0, 0.9);
    return Number.isNaN(t) ? Infinity : t - 0.3;
  }
  /** Is a hand or foot between holds? */
  swinging() { for (let i = 0; i < 4; i++) if ((this.ph + OFFS[i]) % 1 >= CLIMB_STANCE) return true; return false; }

  private frame() {
    const n = this.n; this.up.set(-n.x * n.y, 1 - n.y * n.y, -n.z * n.y);
    if (this.up.lengthSq() < 1e-6) this.up.set(0, 0, 1); this.up.normalize();
    this.left.crossVectors(n, this.up).normalize();
  }
  /** Where the ray from (x to his left, h up) meets the face, into out; false if it does not. */
  private ray(W: ClimbWorld, x: number, h: number, out: THREE.Vector3): boolean {
    const n = this.n; _o.copy(this.foot).addScaledVector(this.up, h).addScaledVector(this.left, x).add(n);
    const t = surfaceRay(W, _o.x, _o.y, _o.z, -n.x, -n.y, -n.z, 2.4);
    if (Number.isNaN(t)) return false;
    out.copy(_o).addScaledVector(n, -t); return true;
  }
  /**
   * A point on the face at (x to his left, h up) from the feet, and the face's own normal right there (the hand or foot
   * lies on that, not on the plane through the whole body's face: on rough rock the two differ by tens of degrees).
   * Returns 1 on the face, 2 on top of a ledge (hands only), 0 none (in the air in front of him).
   */
  private find(W: ClimbWorld, x: number, h: number, hand: boolean, out: THREE.Vector3, nOut: THREE.Vector3): number {
    const f = this.foot, n = this.n, u = this.up, l = this.left;
    if (this.ray(W, x, h, out)) {
      nOut.copy(n);
      if (this.ray(W, x + NRM_D, h, _a) && this.ray(W, x - NRM_D, h, _b) && this.ray(W, x, h + NRM_D, _c) && this.ray(W, x, h - NRM_D, _d)) {
        _sp.subVectors(_a, _b); _t.subVectors(_c, _d); _t.cross(_sp).normalize(); // (up x left: out of the face)
        if (_t.dot(n) > 0.35) nOut.copy(_t);
        // in a hollow the face round the hold stands out of its plane: the hold is that much out from it, or the hand's edge goes in
        let e = 0; for (const p of _abcd) e = Math.max(e, _sp.subVectors(p, out).dot(nOut));
        out.addScaledVector(nOut, e);
      }
      return 1;
    }
    if (hand) { // over the top edge: the hand goes on top of it, a little way in
      _o.copy(f).addScaledVector(u, h + 0.3).addScaledVector(l, x).addScaledVector(n, -0.24);
      const d = surfaceRay(W, _o.x, _o.y, _o.z, 0, -1, 0, 0.9);
      if (!Number.isNaN(d)) { out.copy(_o); out.y -= d; nOut.set(0, 1, 0); return 2; }
    }
    out.copy(f).addScaledVector(u, h).addScaledVector(l, x).addScaledVector(n, CLIMB_STAND - 0.08); nOut.copy(n); return 0;
  }

  /**
   * Each frame on the face. pos: the feet origin (P.pos); moving: keys held to climb; vs, vu: the climbing speed to his
   * left and up (m/s, for the way the holds move). Mantle: Player sets mode, k, lip and stand first.
   */
  update(dt: number, pos: THREE.Vector3, W: ClimbWorld, moving: boolean, vs: number, vu: number) {
    const n = this.n; this.W = W;
    // the face under the feet origin
    let t = surfaceRay(W, pos.x + n.x, pos.y + n.y, pos.z + n.z, -n.x, -n.y, -n.z, 2.5);
    if (Number.isNaN(t)) t = 1;
    this.foot.copy(pos).addScaledVector(n, 1 - t);
    this.frame();
    // the face in front of the body, and the plane through it: e = how far it stands out toward him, = b h + c x
    let shh = 0, sxx = 0, shx = 0, she = 0, sxe = 0, cnt = 0;
    for (let k = 0; k < CLIMB_COL_H.length; k++) {
      const h = CLIMB_COL_H[k], x = CLIMB_COL_X[k];
      _o.copy(this.foot).addScaledVector(this.up, h).addScaledVector(this.left, x).add(n);
      const d = surfaceRay(W, _o.x, _o.y, _o.z, -n.x, -n.y, -n.z, 2.4);
      this.hit[k] = !Number.isNaN(d);
      if (!this.hit[k]) continue;
      this.col[k].copy(_o).addScaledVector(n, -d);
      const e = 1 - d; shh += h * h; sxx += x * x; shx += h * x; she += h * e; sxe += x * e; cnt++;
    }
    if (cnt >= 3 && shh > 1e-3) {
      const det = shh * sxx - shx * shx;
      let b = det > 1e-4 ? (she * sxx - sxe * shx) / det : she / shh, c = det > 1e-4 ? (sxe * shh - she * shx) / det : 0;
      b = THREE.MathUtils.clamp(b, -1.2, 1.2); c = THREE.MathUtils.clamp(c, -1.2, 1.2);
      _t.copy(n).addScaledVector(this.up, -b).addScaledVector(this.left, -c).normalize();
      if (this.fresh) n.copy(_t); else n.lerp(_t, Math.min(1, dt * 7)).normalize();
      if (n.y > 0.85 || n.y < -0.25) { const y = THREE.MathUtils.clamp(n.y, -0.25, 0.85), s = Math.sqrt((1 - y * y) / Math.max(1e-6, n.x * n.x + n.z * n.z)); n.set(n.x * s, y, n.z * s); }
      this.frame();
    }
    if (!this.onFace) { // (a limb that starts in the face, a foot of a body that stood on ground too steep to stand on: out onto it)
      this.onFace = true;
      for (const s of this.start) { const d = surfaceRay(W, s.x + n.x * 0.6, s.y + n.y * 0.6, s.z + n.z * 0.6, -n.x, -n.y, -n.z, 1.2); if (d < 0.6) s.addScaledVector(n, 0.6 - d); }
    }
    this.root.copy(this.foot).addScaledVector(n, CLIMB_STAND);
    this.off.subVectors(this.root, pos);
    this.pitch = -Math.asin(THREE.MathUtils.clamp(n.y, -1, 1)); this.yaw = Math.atan2(-n.x, -n.z);
    // the way the holds move: the way you climb (turned smoothly)
    const sp = Math.hypot(vs, vu);
    if (moving && sp > 0.05) { const k = Math.min(1, dt * 10); this.dx += (vs / sp - this.dx) * k; this.dy += (vu / sp - this.dy) * k; }
    const dl = Math.hypot(this.dx, this.dy) || 1;
    if (!moving && this.mode === 'climb' && this.swinging()) { // stopping: the move in hand is finished, then all four hold
      const to = this.ph < 0.5 ? 0.5 : 1; this.ph = Math.min(to, this.ph + dt * SETTLE) % 1;
    }
    // the limbs
    const a = CLIMB_STANCE * CLIMB_STRIDE / 2, dx = this.dx / dl, dy = this.dy / dl;
    for (let i = 0; i < 4; i++) {
      const L = this.limbs[i], hand = i < 2, q = (this.ph + OFFS[i]) % 1, hx = HOME[i][0], hh = HOME[i][1], ky = hand ? 1 : 0.85;
      if (this.mode === 'leap' && this.k > 0.18) { // the climbing jump: hands up off the face, feet pushing off then trailing
        const r = THREE.MathUtils.smoothstep(this.k, 0.18, 0.45);
        L.cur.copy(this.foot).addScaledVector(this.left, hx * (hand ? 0.9 : 1)).addScaledVector(this.up, hand ? hh + 0.45 * r : hh - 0.25 * r).addScaledVector(n, hand ? CLIMB_STAND - 0.1 + 0.04 * r : 0.05 + 0.1 * r);
        L.n.copy(n); L.kind = 0; L.planted = false; continue;
      }
      if (this.mode === 'mantle' && (hand || this.k > 0.4)) { this.mantleLimb(i, L, W); continue; }
      if (q < CLIMB_STANCE || this.fresh) { // holding on
        const o = this.fresh && q >= CLIMB_STANCE ? a * (2 * THREE.MathUtils.smoothstep((q - CLIMB_STANCE) / (1 - CLIMB_STANCE), 0, 1) - 1) : a * (1 - 2 * q / CLIMB_STANCE);
        const x = hx + dx * o, h = hh + dy * o * ky;
        if (this.fresh || !L.planted || L.kind === 0) { // just took it (or nothing to hold: it goes along in the air)
          if (!this.fresh && !L.planted && L.toKind) { L.at.copy(L.to); L.kind = L.toKind; }
          else L.kind = this.find(W, x, h, hand, L.at, L.n);
          L.planted = true; L.re = REGRIP;
        } else if (L.re < REGRIP) { // moving to a new hold, out of turn
          L.re += dt; const u = Math.min(1, L.re / REGRIP), e = u * u * (3 - 2 * u);
          L.toKind = this.find(W, x, h, hand, L.to, L.n);
          L.cur.lerpVectors(L.from, L.to, e).addScaledVector(n, LIFT[i] * Math.sin(u * Math.PI));
          if (u >= 1) { L.at.copy(L.to); L.kind = L.toKind; }
          continue;
        } else { // still holding, unless the body has gone so far from it that it must take another
          _sp.copy(L.at).sub(this.foot).addScaledVector(this.left, -x).addScaledVector(this.up, -h); _sp.addScaledVector(n, -_sp.dot(n)); // (along the face: not how far it stands out)
          if (_sp.lengthSq() > LET_GO * LET_GO) { L.from.copy(L.at); L.re = 0; }
        }
        L.cur.copy(L.at);
      } else { // between holds: to the next one ahead, off the face on the way
        const u = (q - CLIMB_STANCE) / (1 - CLIMB_STANCE), e = u * u * (3 - 2 * u);
        if (L.planted) { L.from.copy(L.at); L.planted = false; }
        L.toKind = this.find(W, hx + dx * a, hh + dy * a * ky, hand, L.to, L.n);
        L.cur.lerpVectors(L.from, L.to, e).addScaledVector(n, LIFT[i] * Math.sin(u * Math.PI));
        L.kind = L.toKind;
      }
      if (this.entry[i] < ENTRY) { // getting on: from where it was to there
        this.entry[i] += dt; const u = THREE.MathUtils.clamp(this.entry[i] / ENTRY, 0, 1), e = u * u * (3 - 2 * u);
        L.cur.lerpVectors(this.start[i], L.cur, e).addScaledVector(n, LIFT[i] * Math.sin(u * Math.PI));
      }
    }
    this.fresh = false;
  }
  /** Over the top: both hands on the lip, then the right foot steps up onto the top and the left one after it. */
  private mantleLimb(i: number, L: ClimbLimb, W: ClimbWorld) {
    const k = this.k, l = this.left;
    if (i < 2) {
      const s = i ? -1 : 1;
      L.cur.copy(this.lip).addScaledVector(l, 0.22 * s); L.n.copy(this.lipN); L.kind = 2; L.planted = true;
      if (k > 0.72) { const r = THREE.MathUtils.smoothstep(k, 0.72, 0.95); L.cur.y += 0.25 * r; L.kind = r > 0.5 ? 0 : 2; } // (pushing off it, letting go)
      return;
    }
    // (onto a mountain's top the body is still on its way up the ground until late: a foot sent up to stand at the start
    // of it was out of reach, and the leg reaching for it went through the rounded lip, the foot 15 cm into the ground)
    const s = i === 3 ? -1 : 1, k0 = this.slopeTop ? (i === 3 ? 0.6 : 0.72) : i === 3 ? 0.4 : 0.56, r = THREE.MathUtils.clamp((k - k0) / 0.2, 0, 1), SS = THREE.MathUtils.smoothstep;
    if (r <= 0) { L.from.copy(L.cur); return; } // (where it is: on its hold, or still on the way to it)
    L.planted = false;
    _t.copy(this.stand).addScaledVector(l, 0.12 * s);
    if (this.slopeTop) { _sp.subVectors(this.stand, this.lip).setY(0).normalize(); _t.addScaledVector(_sp, -0.1); }
    let d = surfaceRay(W, _t.x, _t.y + 0.6, _t.z, 0, -1, 0, 1.4); if (!Number.isNaN(d)) _t.y += 0.6 - d; // (the ground where that foot stands: a mountain's top is not level)
    // up the face until it is over the edge, then in over the top and down onto it (straight across, it went through the edge)
    const over = Math.max(L.from.y, _t.y + 0.15), inw = SS(r, 0.4, 1);
    L.cur.lerpVectors(L.from, _t, inw); L.cur.y = L.from.y + (over - L.from.y) * SS(r, 0, 0.5); L.cur.y += (_t.y - L.cur.y) * SS(r, 0.75, 1);
    if (inw > 0) { d = surfaceRay(W, L.cur.x, L.cur.y + 0.6, L.cur.z, 0, -1, 0, 0.6); if (!Number.isNaN(d) && d < 0.6) L.cur.y += 0.6 - d; } // (never under the ground on the way: a rounded lip stands above both ends)
    L.n.copy(this.standN); L.kind = r >= 1 ? 2 : 0;
  }
}
