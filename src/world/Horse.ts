/**
 * The rideable horse.
 * Author: Claude.
 *
 * Model: public/assets/mounts/horse.glb (tools/blender/build_horse.py), with the clips Idle / Walk / Gallop / Jump and a
 * `saddle` bone the rider sits on.
 * Controls (rebindable in Settings), in the manner of Breath of the Wild:
 *  - H whistles: the horse comes to you. From far away it appears out of sight behind you, then gallops over.
 *  - G mounts / dismounts within 3.5 m: he goes round to the horse's side, gets a foot up and swings over; getting off
 *    he swings a leg back over and steps down (SADDLE, below). Getting off at speed he hops down and runs the speed off;
 *    the horse runs on and slows down by itself (about 2.5 m/s² from a gallop, gentler from slower gaits), then stands and grazes.
 *  - Riding: four gaits, walk / trot / canter / gallop. W moves on at the current gait (from a stand it walks, then
 *    breaks into a trot); a TAP of Shift spurs it up one gait and uses a spur pip; S reins in one gait per press (hold to
 *    keep slowing), then stops, then backs up. With W released it eases down to a stand. A / D steer (slower at speed),
 *    Space jumps. Spur pips: 2 + ceil(bond), at most 6, one back every 2.5 s without spurring; with none left the horse
 *    snorts and refuses. Galloping uses the horse's own stamina (Horse.stamina): run dry and it drops to a canter and
 *    won't gallop until it has a quarter back. The camera settles behind the horse while it moves; the mouse looks round.
 * The horse follows the terrain and looks ahead (look()): it steers round trees, rocks and buildings, slows and stops
 * short of anything it can't get round, and will not run off a cliff or into deep water, ridden or not. Its body pitches
 * with the ground under its front and hind hooves (place()) and near the camera each hoof is set on the ground by leg
 * IK (HorseBody.hooves).
 * Every stable hamlet keeps a paddock of horses in different coats (main.ts): G mounts the nearest one, and the one
 * you ride last is the one H calls. Horses far from the player are taken out of the scene and not animated.
 * While riding, Player.update hands over to ride(). The rider's hips sit on the saddle (HIPS_AT, carried by the saddle
 * bone), each foot reaches its stirrup (ANKLE_AT) by leg IK in player/Player.js ridePose, and the upper body leans into
 * the pace and bobs with the stride; the multiplayer state carries a mounted flag, so other players see the horse too
 * (RemoteHorse).
 * Names and bond (ui/HorseUI.ts): a horse you tame or ride from a stable becomes yours (`owned`) and you name it. Its
 * bond (0-5 hearts) grows while you ride and when you pat it (F while riding). Every heart adds 20 stamina, makes
 * galloping cheaper and gives a spur pip. Held forward it keeps the line the rider last set (aim): only A / D turn it,
 * and after veering round something it comes back onto that line (no drifting, no pulling toward a road).
 * Stablehands list all your horses and bring out the one you pick.
 */
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { toToon, createInvertedHullOutline } from './Assets.js';
import { attach } from './MobLOD.js';
import { mixer } from '../audio/Mixer.js';
import { hoof, horse as horseVoice, GROUND } from '../audio/Foley.js';
import { leaveSaddle, saddleOut, FOOT, rigXf, bendLimb, measureFeet } from '../player/Player.js';

// Section 3.3.2: 4 discrete gaits: Walk (2.2m/s), Trot (5.5m/s), Canter (9.5m/s), Gallop (14.5m/s)
const GAIT = [0, 2.2, 5.5, 9.5, 14.5], BACK = -1.5, GALLOP = GAIT[4];
const WALK_ANIM = 2.2, GALLOP_ANIM = 12; // the clips' natural ground speeds (a trot is the walk clip played fast)
const TROT_AFTER = 1.1;  // s of W at a walk before it breaks into a trot (W alone goes no faster: spur for more)
const EASE_STEP = 0.35;  // s at a gait's speed, with W released, before it drops to the next one down
const REIN_STEP = 0.45;  // s between gait drops while S is held
const ACCEL = 3.6, KICK_ACCEL = 8.5, EASE = 4.5, REIN = 6, BRAKE = 10; // m/s²: speeding up, just spurred, easing off, reined in, obstacle
// Section 3.3.2 Spur System: 5 HUD spur icons; consuming a spur boosts velocity to 14.5m/s for 4.5s; regenerates 1 spur per 4.0s at Canter or below
const SPUR_REFILL = 4.0, SPUR_MAX = 5, BURST = 2.2, BURST_TIME = 4.5;
const WINDED = 0.25; // share of its stamina a horse run dry needs back before it will gallop again
// Looking ahead (look / clearance): rays either side of the heading, sampled every LOOK_STEP m (finely enough that a drop
// is measured the same wherever the samples happen to fall: the ground is cheap to sample)
const RAYS = [0.4, -0.4, 0.8, -0.8, 1.3, -1.3], LOOK_STEP = 0.5;
const BODY = 0.8;      // m: half the horse's width plus a margin, round every probe point
const NOSE = 2.2;      // m from the horse's centre to where it pulls up in front of something
const CLIFF = 2.5, DROP_RUN = 3; // m: ground falling more than CLIFF within DROP_RUN m (steeper than ~40°) is a drop it won't take
const WADE = -0.7;     // ground height (m) below which the water is too deep: horses won't swim
const STEEP = 0.62;    // ground normal's y below which a slope is too steep to go up (~52 degrees)
const JUMPABLE = 1.4;  // m above the ground: lower things (paddock rails) aren't steered round, only braked for
const AVOID_TURN = 1.7; // rad/s: how hard it veers from something ahead
const JUMP = 8;        // m/s up: 1.6 m high, ~0.8 s in the air (clears the 1.25 m paddock rails at a canter or faster)
// Section 3.3.1 Wild Herd AI & Taming:
// Alert radius R_alert = 18m triggers flee behavior (11m/s) unless stealth crouch approach (noise < 20dB).
// Taming state machine: Horse bucks violently, draining player stamina at 18%/s; Soothe rhythmically builds Bond 0 -> 100.
const WANDER = 45, SPOOK_DIST = 18, FLEE_SPEED = 11.0, TAME_TIME = 5.5, TAME_COST = 18;
// Rider placement, measured on horse.glb in the horse's model space (+Z forward, +X its left): the saddle's seat tops out
// at y 1.94 over z 0.1, its pommel rises at z 0.4; the stirrup treads (bottom of the iron rings) hang at x ±0.42, y 1.21,
// z 0.08, just outside the barrel, below the blanket (flat sides from y 1.44 to 1.80, at x ±0.43 after fitTack).
const HIPS_AT = new THREE.Vector3(0, 2.01, 0.15); // the rider's hips bone: hip joints ~7 cm over the seat, thighs over its skirts
const ANKLE_AT = new THREE.Vector3(0.45, 1.33, 0.02); // left ankle (right: x mirrored): ball of the foot on the tread, heel under the hip
const RIDER_HIPS = new THREE.Vector3(0, 0.93, 0.03); // the human rigs' hips above their feet (Idle clip): P.pos is the feet
const SEAT = HIPS_AT.clone().sub(RIDER_HIPS); // the rider's feet origin in the horse's model space (RemoteHorse)
const MOUNT_DIST = 3.5, CALL_TELEPORT = 120;
const HORSE_STAMINA = 150, GALLOP_COST = 14, HORSE_REGEN = 10; // the horse's own stamina pool (per second)
// rad/s A / D turn at a walk (slower at a gallop); how fast the camera swings behind; rad/s back onto the rider's line
// after veering round something; how far off that line (rad) it may be pushed before the line is given up
const TURN_RATE = 2.0, CAM_FOLLOW = 2.5, REAIM = 0.9, AIM_DROP = 1.2;
const TACK = /saddle|blanket|trim|leather|iron|tack/i; // horse.glb materials of the saddle and bridle
const AWAKE_DIST = 100; // m: farther horses are hidden and not animated
// The blanket's flat side panels (and their gold trim) stand ~8 cm off the barrel, where a rider's knees go: they are
// brought in against the barrel once per loaded model (fitTack), so the legs lie outside them instead of inside.
const TACK_IN = 0.055; // m
const GRAZE_NECK = 1.75, GRAZE_HEAD = -0.6; // rad about the bones' X (+ lowers the neck): head down to the grass
const _n = new THREE.Vector3(), _hips = new THREE.Vector3(), _v = new THREE.Vector3(), _q = new THREE.Quaternion();
const _x = new THREE.Vector3(1, 0, 0), _hs: number[] = [];
// Hooves on the ground (HorseBody.hooves), near the camera: each hoof as far over the ground under it as the clip has it
// over the floor, the body let down for the lowest leg, each leg bent by two-bone IK (player/Player.js bendLimb); the
// body's pitch to the slope is Horse.place's. Legs: upper bone, lower bone, hoof (tools/blender/build_horse.py).
const LEGS = ['FL', 'FR', 'BL', 'BR'], HOOF_NEAR = 45, HOOF_DROP = 0.3, HOOF_OFF = 0.3; // m: within this of the camera; most the body sinks; off the ground (a jump)
const HOOF_TILT = Math.tan(0.61); // steepest ground a hoof lies along (35 degrees)
const LEG_PART = ['upper', 'lower', 'hoof'] as const;
const SPINE = [0.65, 0.45], SPINE_AT = [0.95, -0.8]; // m: the body's half width at the middle and at the chest and rump; where those are, ahead of its centre (Horse.move)
const _hb = new THREE.Vector3();
const AXLE = [0.62, 0.72], PITCH_MAX = 0.52; // m from the horse's centre to its front and its hind hooves; steepest pitch (rad: on steeper ground the legs make up the rest, it is not rearing) (Horse.place)
const _hM = new THREE.Matrix4(), _hMi = new THREE.Matrix4(), _h3 = new THREE.Matrix3(), _hUp = new THREE.Vector3(), _hOff = new THREE.Vector3(), _hv = new THREE.Vector3();
const _hH = LEGS.map(() => new THREE.Vector3()), _hK = LEGS.map(() => new THREE.Vector3()), _hA = LEGS.map(() => new THREE.Vector3()), _hD = LEGS.map(() => 0);
const _hQu = LEGS.map(() => new THREE.Quaternion()), _hQl = LEGS.map(() => new THREE.Quaternion()), _hQe = LEGS.map(() => new THREE.Quaternion()), _hq = new THREE.Quaternion(), _hI = new THREE.Quaternion(), _hn = new THREE.Vector3();
// Hoofbeats (HorseBody.onHoof, their sound: audio/Foley.ts): where in the leading clip's stride (its phase, 0..1) each
// hoof comes down, by gait. Set where the clip's own front hooves touch the floor (the walk clip's at 0.425 and 0.925,
// the gallop's hind pair at 0.5-0.6 and front at 0.97-0.08), in each gait's own rhythm: the walk's four even beats,
// the trot's two (a diagonal pair at once), the canter's three, the gallop's four and then a moment in the air. (The
// clips' hooves themselves were no guide: the hind ones hover centimetres up and the front ones dip twice a stride.)
const BEATS = { walk: [0.175, 0.425, 0.675, 0.925], trot: [0.425, 0.925], canter: [0.5, 0.72, 0.97], gallop: [0.5, 0.6, 0.97, 0.08] };
const TROT_FROM = 3.8, GALLOP_FROM = 12; // m/s: the walk clip played faster is a trot, the gallop clip slower a canter (Horse.gaitFor)
const HOOF_HEARD = 60; // m: another horse's hooves are not looked for (the ground under them) beyond this from the camera
const prompt = document.createElement('div'); prompt.id = 'mountPrompt'; document.body.append(prompt); // shared by every horse
// SADDLE: getting on and off. Keyed poses of the rider in the horse's model space, played by the riding pose's own
// two-bone IK (player/Player.js ridePose): so the feet find the real stirrups and the real ground on a slope, the rider
// stays with a horse that is still moving, either side is the same keys mirrored, and every human rig fits (no clip in
// the GLBs). x is toward the side he is on. Each row: time (0..1); hips, the foot on his side (near), the other foot
// (far), each [x, y, z, g], g being how far y is measured from the ground under that point rather than from the horse's
// own floor; the hands [x, y, z]; how much the arms obey and how far those targets replace the reins; the trunk's pitch
// and roll toward the horse and the body's turn (degrees: - faces the horse); the knees (0 forward, 1 out round the
// barrel); toes pointed (degrees). Ankle height on the ground 0.09. The saddle's numbers: HIPS_AT, ANKLE_AT, RIDE.hand.
type SaddleKey = [number, number[], number[], number[], number[], number[], number, number, number, number, number, number, number, number, number];
const SEAT_H = [HIPS_AT.x, HIPS_AT.y, HIPS_AT.z, 0], ST_N = [ANKLE_AT.x, ANKLE_AT.y, ANKLE_AT.z, 0], ST_F = [-ANKLE_AT.x, ANKLE_AT.y, ANKLE_AT.z, 0];
const STAND = [0.85, -0.05]; // m: where he stands to get on and gets off to (x toward his side, z forward)
// (the hands at his sides when he starts and ends standing: the arms come up from there at full weight, a blended raised arm can swing the long way round)
const HANG_N = [STAND[0] + 0.25, 0.85, STAND[1]], HANG_F = [STAND[0] - 0.25, 0.85, STAND[1]];
const UP_H = [STAND[0], 0.93, STAND[1], 1], UP_N = [STAND[0] + 0.12, 0.09, STAND[1] + 0.03, 1], UP_F = [STAND[0] - 0.12, 0.09, STAND[1] - 0.03, 1];
const SADDLE_ON: SaddleKey[] = [ // reach up, crouch, spring with a foot going into the stirrup, stand on it, far leg over the croup, sit
  [0, UP_H, UP_N, UP_F, HANG_N, HANG_F, 0, 1, 0, 0, -35, 0, 0, 0, 0],
  [0.14, [0.8, 0.72, -0.02, 1], [0.95, 0.09, 0.02, 1], [0.72, 0.09, -0.1, 1], [1, 1.05, 0.2], [0.68, 1.1, -0.02], 1, 1, 24, 6, -40, 0.2, 0.1, 0, 0],
  [0.38, [0.68, 1.36, 0, 0.5], [0.5, 1.34, 0.02, 0], [0.74, 0.42, -0.14, 0.5], [0.2, 1.98, 0.38], [0.24, 1.98, -0.14], 1, 1, 30, 14, -30, 0.7, 0, 0, 25],
  [0.58, [0.4, 1.92, 0.04, 0], [0.47, 1.35, 0.02, 0], [0.5, 1.22, -0.5, 0], [0.13, 2.02, 0.42], [0.12, 2, -0.08], 1, 1, 36, 24, -15, 0.9, 0.1, 0, 35],
  [0.8, [0.12, 2.2, 0.1, 0], [0.46, 1.36, 0.02, 0], [-0.2, 2.14, -0.72, 0], [0.12, 2.04, 0.42], [-0.02, 2.02, 0.02], 1, 0.9, 28, 12, -3, 1, 0.4, 0, 30],
  [0.92, [0, 2.07, 0.14, 0], ST_N, [-0.5, 1.72, -0.3, 0], [0.11, 2.1, 0.46], [-0.1, 2.1, 0.44], 1, 0.4, 8, 2, 0, 1, 0.9, 0, 8],
  [1, SEAT_H, ST_N, ST_F, [0.11, 2.17, 0.48], [-0.11, 2.17, 0.48], 1, 0, 0, 0, 0, 1, 1, 0, 0],
];
const SADDLE_OFF: SaddleKey[] = [ // stand in the near stirrup, far leg back over the croup, down the horse's side, far foot on the ground, near foot after it
  [0, SEAT_H, ST_N, ST_F, [0.11, 2.17, 0.48], [-0.11, 2.17, 0.48], 1, 0, 0, 0, 0, 1, 1, 0, 0],
  [0.18, [0.02, 2.18, 0.12, 0], ST_N, [-0.48, 1.95, -0.35, 0], [0.12, 2.04, 0.42], [0, 2.02, 0], 1, 0.8, 20, 6, 0, 1, 0.8, 0, 12],
  [0.4, [0.22, 2.15, 0.08, 0], [0.46, 1.36, 0.02, 0], [-0.05, 2.2, -0.72, 0], [0.14, 2.03, 0.42], [0.1, 2, -0.06], 1, 1, 30, 16, -5, 1, 0.4, 0, 30],
  [0.6, [0.5, 1.82, 0.02, 0], [0.47, 1.35, 0.02, 0], [0.62, 1.12, -0.42, 0], [0.16, 2, 0.42], [0.18, 1.96, -0.1], 1, 1, 30, 20, -20, 0.9, 0.1, 0, 30],
  [0.8, [0.74, 1.1, 0, 0.7], [0.62, 0.85, 0.04, 0.5], [0.78, 0.09, -0.12, 1], [0.85, 1.3, 0.18], [0.5, 1.35, -0.05], 1, 1, 18, 8, -25, 0.25, 0.05, 15, 0],
  [1, UP_H, UP_N, UP_F, HANG_N, HANG_F, 0, 1, 0, 0, 0, 0, 0, 0, 0],
];
const SADDLE_HOP: SaddleKey[] = [ // the same leg over, quick, and away from the horse's side with the legs under him (released in the air)
  [0, SEAT_H, ST_N, ST_F, [0.11, 2.17, 0.48], [-0.11, 2.17, 0.48], 1, 0, 0, 0, 0, 1, 1, 0, 0],
  [0.3, [0.1, 2.3, 0.12, 0], [0.5, 1.5, 0.02, 0], [-0.4, 2.1, -0.35, 0], [0.12, 2.1, 0.4], [0.05, 2.1, 0.1], 1, 1, 18, 6, 0, 0.9, 0.8, 0, 15],
  [0.65, [0.52, 2.18, 0.06, 0], [0.72, 1.4, 0.05, 0], [0.05, 2.3, -0.55, 0], [0.5, 2.05, 0.35], [0.4, 2.05, -0.05], 1, 1, 12, 10, 0, 0.5, 0.4, 5, 25],
  [1, [0.95, 1.82, 0, 0], [1.08, 1.02, 0.08, 0], [0.85, 1.06, -0.12, 0], [1.25, 1.7, 0.1], [0.7, 1.7, -0.05], 1, 1, 5, 0, 0, 0.3, 0.3, 10, 10],
];
const SADDLE_BACK: SaddleKey[] = [ // both sides walled in or too steep: up and back over the croup, down behind it
  [0, SEAT_H, ST_N, ST_F, [0.11, 2.17, 0.48], [-0.11, 2.17, 0.48], 1, 0, 0, 0, 0, 1, 1, 0, 0],
  [0.28, [0, 2.38, -0.05, 0], [0.32, 1.78, -0.1, 0], [-0.32, 1.78, -0.1, 0], [0.12, 2.05, 0.1], [-0.12, 2.05, 0.1], 1, 1, 18, 0, 0, 0.9, 0.9, 0, 10],
  [0.58, [0, 2.5, -0.85, 0], [0.26, 2.02, -0.95, 0], [-0.26, 2.02, -0.95, 0], [0.3, 2.3, -0.75], [-0.3, 2.3, -0.75], 1, 1, 10, 0, 0, 0.5, 0.5, 15, 15],
  [0.82, [0, 1.42, -1.68, 0.7], [0.14, 0.55, -1.68, 0.7], [-0.14, 0.55, -1.7, 0.7], [0.3, 1.25, -1.6], [-0.3, 1.25, -1.6], 1, 1, 10, 0, 0, 0.1, 0.1, 15, 15],
  [1, [0, 0.93, -1.75, 1], [0.12, 0.09, -1.72, 1], [-0.12, 0.09, -1.78, 1], [0.28, 0.85, -1.72], [-0.28, 0.85, -1.72], 0, 1, 0, 0, 0, 0, 0, 0, 0],
];
interface SaddleTrack { ks: number[]; rows: number[][]; open: boolean; dur: number; stand: number[] | null }
const SADDLE_CH = 27;
function saddleTrack(keys: SaddleKey[], dur: number, stand: number[] | null, open = false): SaddleTrack {
  return { ks: keys.map(k => k[0]), rows: keys.map(k => [...k[1], ...k[2], ...k[3], ...k[4], ...k[5], ...k.slice(6) as number[]]), open, dur, stand };
}
const T_ON = saddleTrack(SADDLE_ON, 0.9, STAND), T_OFF = saddleTrack(SADDLE_OFF, 0.75, STAND), T_HOP = saddleTrack(SADDLE_HOP, 0.34, null, true), T_BACK = saddleTrack(SADDLE_BACK, 0.8, [0, -1.75]);
const HOP_SPEED = 3.2;  // m/s: faster than this he hops down; slower, the horse stops under him while he gets off
const WALK_UP = 5;      // m/s: going round to the horse's side (his run)
const HIT_HOLDS = 0.72; // share of the climb after which a blow no longer knocks him off: he is as good as seated
const _ch = new Array<number>(SADDLE_CH).fill(0);
/** The keyed values at time k: per channel a cubic through the keys that never overshoots one that is a peak or a dip. */
function sampleSaddle(T: SaddleTrack, k: number, out: number[]) {
  const K = T.ks, last = K.length - 1; let i = 0; while (i < last - 1 && K[i + 1] < k) i++;
  const t0 = K[i], t1 = K[i + 1], h = t1 - t0, u = THREE.MathUtils.clamp((k - t0) / h, 0, 1), a = T.rows[i], b = T.rows[i + 1];
  const h00 = (2 * u - 3) * u * u + 1, h10 = (u * u - 2 * u + 1) * u, h01 = (3 - 2 * u) * u * u, h11 = (u - 1) * u * u;
  for (let c = 0; c < SADDLE_CH; c++) {
    const s0 = i === 0 ? 0 : ((a[c] - T.rows[i - 1][c]) * (b[c] - a[c]) <= 0 ? 0 : (b[c] - T.rows[i - 1][c]) / (t1 - K[i - 1]));
    const s1 = i + 1 === last ? (T.open ? (b[c] - a[c]) / h : 0) : ((b[c] - a[c]) * (T.rows[i + 2][c] - b[c]) <= 0 ? 0 : (T.rows[i + 2][c] - a[c]) / (K[i + 2] - t0));
    out[c] = h00 * a[c] + h10 * h * s0 + h01 * b[c] + h11 * h * s1;
  }
}
const _fxH = new THREE.Vector3(), _fxB = new THREE.Vector3(), _fxM = new THREE.Vector3(), _fxV = new THREE.Vector3(), _fxS = new THREE.Vector3();
let _fxPsi = 0;
/** Where a keyed point is in the world: model space (x mirrored by `s`), y from the ground under it by g, riding the saddle bone's bob by 1 - g. */
function saddlePoint(out: THREE.Vector3, m: THREE.Object3D, s: number, x: number, y: number, z: number, g: number) {
  const e = m.matrixWorld.elements, sx = s * x; out.set(sx, y, z).applyMatrix4(m.matrixWorld);
  if (g > 0 && FOOT.land) {
    const fl = FOOT.floor ? FOOT.floor(out.x, out.z, m.position.y + 0.5) : -Infinity;
    out.y += g * (Math.max(FOOT.land.heightAt(out.x, out.z), fl, WADE - 0.15) - (e[1] * sx + e[9] * z + e[13])); // (the ground, less the horse's own floor there)
  }
  return out.addScaledVector(_fxB, 1 - g);
}
/** The rider's riding state on his rig (player/Player.js ridePose). */
function rideOf(R: any) {
  const S = R.ride ??= { lean: 0, twist: 0, feet: [new THREE.Vector3(), new THREE.Vector3()] };
  S.feet ??= [new THREE.Vector3(), new THREE.Vector3()]; S.hand ??= [new THREE.Vector3(), new THREE.Vector3()]; S.knee ??= [1, 1]; S.point ??= [0, 0]; S.out = false; S.armW = undefined;
  return S;
}
/** A world point (used up) as an offset from the hips in the rider's frame, facing psi. */
function fromHips(out: THREE.Vector3, v: THREE.Vector3, cp: number, sp: number) { v.sub(_fxH); out.set(v.x * cp - v.z * sp, v.y, v.x * sp + v.z * cp); }
/**
 * Fill in the riding pose for time k of a transition on side s, and _fxH / _fxPsi: where the hips go and which way he
 * faces. `yaw0` / `yawK`: the turn he started with relative to the horse, and how far it has gone over to the keyed one.
 */
function layRider(b: HorseBody, T: SaddleTrack, k: number, s: number, S: any, yaw0: number, yawK: number, bob: number) {
  sampleSaddle(T, k, _ch);
  const m = b.model, c = _ch; b.hips(_fxH);
  _fxB.subVectors(_fxH, _fxV.copy(HIPS_AT).applyMatrix4(m.matrixWorld)); // (the saddle bone's bob and heave)
  saddlePoint(_fxH, m, s, c[0], c[1], c[2], c[3]); _fxH.y += bob;
  _fxPsi = m.rotation.y + THREE.MathUtils.lerp(yaw0, s * c[22] * Math.PI / 180, yawK);
  if (!S) return;
  const cp = Math.cos(_fxPsi), sp = Math.sin(_fxPsi), near = s > 0 ? 0 : 1, far = 1 - near;
  fromHips(S.feet[near], saddlePoint(_fxV, m, s, c[4], c[5], c[6], c[7]), cp, sp); fromHips(S.feet[far], saddlePoint(_fxV, m, s, c[8], c[9], c[10], c[11]), cp, sp);
  fromHips(S.hand[near], saddlePoint(_fxV, m, s, c[12], c[13], c[14], c[3]), cp, sp); fromHips(S.hand[far], saddlePoint(_fxV, m, s, c[15], c[16], c[17], c[3]), cp, sp); // (the hands go by the hips' measure)
  S.handW = c[18]; S.handK = c[19]; S.pitch = c[20] * Math.PI / 180; S.roll = s * c[21] * Math.PI / 180;
  S.knee[near] = c[23]; S.knee[far] = c[24]; S.point[near] = c[25]; S.point[far] = c[26];
}
const SS = THREE.MathUtils.smoothstep;
/** A transition under way: what it plays, on which side, and how the body stood when it began. */
interface SaddleFx { kind: 'walk' | 'on' | 'off' | 'hop' | 'back'; t: number; dur: number; speed: number; side: number; track: SaddleTrack; yaw0: number; roll0: number; pitch0: number; lean: number; twist: number; bob: number; from: THREE.Vector3; prev: THREE.Vector3 }

/** Pull the blanket's side panels and trim in against the barrel (shared geometry: once per loaded model). */
function fitTack(template: THREE.Object3D) {
  if (template.userData.tackFitted) return;
  template.userData.tackFitted = true;
  template.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !/^(blanket|trim)/i.test((m.material as THREE.Material).name)) return;
    const p = m.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i); if (Math.abs(x) > 0.3) p.setX(i, x - Math.sign(x) * TACK_IN); }
    p.needsUpdate = true; m.geometry.computeBoundingBox(); m.geometry.computeBoundingSphere();
  });
}

/** Animated horse body shared by the player's horse and other players' horses. */
class HorseBody {
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction> = {};
  weights: Record<string, number> = {};
  saddle: THREE.Object3D;
  jumpT = -1;
  /** Stride phase (0..1) of the leading gait clip, and whether that's the gallop: the rider bobs in time with it. */
  phase = 0; galloping = false;
  private neck: THREE.Object3D | undefined; private head: THREE.Object3D | undefined;
  private grazeW = 0;
  /** The legs (upper, lower bone, hoof, the hoof's sole points in its frame) and the body bone they hang from; null on a model without them. */
  private legs: { upper: THREE.Object3D; lower: THREE.Object3D; hoof: THREE.Object3D; pts: THREE.Vector3[] }[] | null = null;
  private body: THREE.Object3D | null = null;
  /** Hoof IK: its weight, the body's drop, and the clip's values of the bones it moved last frame (put back if the mixer did not rewrite them). */
  private ik = { w: 0, drop: 0, applied: false, base: [] as THREE.Quaternion[], out: [] as THREE.Quaternion[], baseBody: new THREE.Vector3(), outBody: new THREE.Vector3() };
  /** The rider's hips and ankles (L, R) in the saddle bone's frame, so they ride its bob and pitch. */
  private hipsLocal = new THREE.Vector3();
  private clipList: [string, THREE.AnimationAction][] | null = null; private target: Record<string, number> = {}; // (kept: nothing allocated per horse per frame)
  private anklesLocal = [new THREE.Vector3(), new THREE.Vector3()];
  /** A hoof came down (BEATS: at its place in the clip's stride, each gait in its rhythm), with where the horse is. */
  onHoof: ((at: THREE.Vector3) => void) | null = null;
  private beatPhase = -1; private beatLead: THREE.AnimationAction | null = null;

  constructor(template: THREE.Object3D, coat?: string) {
    fitTack(template);
    this.model = SkeletonUtils.clone(template);
    this.model.rotation.order = 'YXZ'; // heading, then slope pitch
    this.model.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.isOutline) return;
      m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.material = toToon((m.material as THREE.Material).clone());
      const mat = m.material as THREE.MeshStandardMaterial;
      if (coat && mat.color && !TACK.test(mat.name)) mat.color.multiply(new THREE.Color(coat)); // coat colour
      m.add(createInvertedHullOutline(m, { color: '#141226', kWidth: 0.75 }));
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const c of (template.userData.clips as THREE.AnimationClip[]) || []) {
      const a = this.mixer.clipAction(c); a.play(); a.setEffectiveWeight(0); this.actions[c.name] = a;
    }
    if (this.actions.Jump) { this.actions.Jump.setLoop(THREE.LoopOnce, 1); this.actions.Jump.clampWhenFinished = true; }
    this.saddle = this.model.getObjectByName('saddle') ?? this.model;
    this.neck = this.model.getObjectByName('neck'); this.head = this.model.getObjectByName('head');
    // (the hooves' soles: read once per loaded model, standing in its Idle clip)
    const idle = ((template.userData.clips as THREE.AnimationClip[]) || []).find(c => c.name === 'Idle') ?? null;
    if (template.userData.hooves === undefined) try { template.userData.hooves = measureFeet(template, LEGS.map(l => `hoof${l}`), 'root', idle); } catch (e) { template.userData.hooves = null; console.error('horse hooves could not be measured: no hoof placement', e); }
    const pts = template.userData.hooves as THREE.Vector3[][] | null, bone = (n: string) => this.model.getObjectByName(n);
    this.body = bone('root') ?? null;
    if (pts && this.body?.parent && LEGS.every(l => bone(`leg${l}`) && bone(`shin${l}`) && bone(`hoof${l}`)))
      this.legs = LEGS.map((l, i) => ({ upper: bone(`leg${l}`)!, lower: bone(`shin${l}`)!, hoof: bone(`hoof${l}`)!, pts: pts[i] }));
    for (let i = 0; i < 12; i++) { this.ik.base.push(new THREE.Quaternion()); this.ik.out.push(new THREE.Quaternion()); }
    this.model.updateMatrixWorld(true); // still at the origin, unturned, in the bind pose: model space = world space
    this.saddle.worldToLocal(this.hipsLocal.copy(HIPS_AT));
    this.anklesLocal.forEach((a, i) => this.saddle.worldToLocal(a.copy(ANKLE_AT).setX(ANKLE_AT.x * (i ? -1 : 1))));
  }

  /** Blend the clips for a ground speed (m/s); a jump plays once. `graze` lowers the head to the grass; `grounded`: hooves on the ground (hooves()). */
  animate(speed: number, dt: number, graze = false, grounded = true) {
    const A = this.actions, s = Math.abs(speed), L = this.clipList ??= Object.entries(A), target = this.target;
    for (let i = 0; i < L.length; i++) target[L[i][0]] = 0;
    if (this.jumpT >= 0) { target.Jump = 1; if ((this.jumpT += dt) > 1) this.jumpT = -1; }
    else if (s < 0.25) target.Idle = 1;
    else if (s < 6.5) target.Walk = 1; // walk, and the trot as a quick walk
    else target.Gallop = 1;            // canter and gallop
    if (A.Walk) A.Walk.timeScale = THREE.MathUtils.clamp(s / WALK_ANIM, 0.5, 2.8) * (speed < 0 ? -1 : 1);
    if (A.Gallop) A.Gallop.timeScale = THREE.MathUtils.clamp(s / GALLOP_ANIM, 0.6, 1.8);
    for (let i = 0; i < L.length; i++) {
      const n = L[i][0], a = L[i][1], w = this.weights[n] ?? 0, tw = target[n], nw = w + (tw - w) * Math.min(1, dt * 8);
      this.weights[n] = nw < 0.002 ? 0 : nw; a.setEffectiveWeight(this.weights[n]);
    }
    this.mixer.update(dt);
    this.hoovesRestore();
    const lead = (this.weights.Gallop ?? 0) > (this.weights.Walk ?? 0) ? A.Gallop : A.Walk;
    this.galloping = !!lead && lead === A.Gallop;
    this.phase = lead ? ((lead.time / lead.getClip().duration) % 1 + 1) % 1 : 0;
    if (this.onHoof) { // hoofbeats: each of this gait's beats the stride passed since last frame (none as the clip changes, in a jump or standing)
      const ph = this.phase, prev = this.beatPhase, d = ((ph - prev) % 1 + 1.5) % 1 - 0.5; // (signed: backing up runs the walk clip backwards)
      if (grounded && this.jumpT < 0 && s >= 0.25 && lead === this.beatLead && prev >= 0 && d !== 0) {
        const B = this.galloping ? (s < GALLOP_FROM ? BEATS.canter : BEATS.gallop) : s < TROT_FROM ? BEATS.walk : BEATS.trot;
        for (let i = 0; i < B.length; i++) { const k = (((d > 0 ? B[i] - prev : prev - B[i]) % 1) + 1) % 1; if (k > 0 && k <= Math.abs(d)) this.onHoof(this.model.position); }
      }
      this.beatPhase = ph; this.beatLead = lead ?? null;
    }
    // grazing: no clip for it, so the neck and head are bent down on top of Idle (with a little nibbling)
    this.grazeW += ((graze ? 1 : 0) - this.grazeW) * Math.min(1, dt * 1.2);
    if (this.grazeW > 0.002 && this.neck && this.head) {
      const g = this.grazeW, nib = Math.sin(this.mixer.time * 7) * 0.04 * g;
      this.neck.quaternion.multiply(_q.setFromAxisAngle(_x, GRAZE_NECK * g));
      this.head.quaternion.multiply(_q.setFromAxisAngle(_x, GRAZE_HEAD * g + nib));
    }
    this.hooves(dt, grounded && this.jumpT < 0);
  }

  /** Put back the clip's pose on the bones hooves() moved last frame where the mixer has not rewritten them (as player/Player.js feetRestore). */
  private hoovesRestore() {
    const I = this.ik, legs = this.legs; if (!I.applied || !legs) return;
    for (let i = 0; i < 12; i++) { const b = legs[(i / 3) | 0][LEG_PART[i % 3]]; if (I.out[i].equals(b.quaternion)) b.quaternion.copy(I.base[i]); }
    if (I.outBody.equals(this.body!.position)) this.body!.position.copy(I.baseBody);
    I.applied = false;
  }

  /**
   * Hooves on the ground (see LEGS): each hoof's lowest point as far over the ground under it as the clip has it over the
   * floor (a few cm count as down: the gallop never quite set a hoof down), the body let down by the lowest leg's drop,
   * the legs bent to reach; eased off in the air and far from the camera. After the clips (animate).
   */
  private hooves(dt: number, on: boolean) {
    const L = FOOT.land, V = FOOT.view, legs = this.legs, body = this.body, I = this.ik, m = this.model; if (!legs || !body || !L || !V) return;
    const far = Math.hypot(m.position.x - V.x, m.position.z - V.z) > HOOF_NEAR;
    const g0 = far ? 0 : Math.max(L.heightAt(m.position.x, m.position.z), WADE); // (what the horse stands on: Horse.move)
    if (far || Math.abs(m.position.y - g0) > HOOF_OFF) on = false;
    I.w = THREE.MathUtils.clamp(I.w + (on ? dt * 6 : -dt * 10), 0, 1);
    if (I.w <= 0 || far) { I.w = 0; I.drop = 0; return; }
    const w = I.w * I.w * (3 - 2 * I.w), rig = body.parent!;
    // the rig's frame (the body bone's parent) in the world, and back
    m.updateMatrix(); _hM.copy(m.matrix); if (m.parent) _hM.premultiply(m.parent.matrixWorld);
    rig.updateMatrix(); _hM.multiply(rig.matrix); _hMi.copy(_hM).invert(); _h3.setFromMatrix4(_hMi);
    _hUp.set(0, 1, 0).applyMatrix3(_h3).normalize(); const unit = _hv.setFromMatrixColumn(_hM, 1).length(); // (world up in the rig's frame; m per rig unit)
    let drop = 0;
    for (let i = 0; i < 4; i++) {
      const g = legs[i]; rigXf(g.upper, _hH[i], _hQu[i]); rigXf(g.lower, _hK[i], _hQl[i]); rigXf(g.hoof, _hA[i], _hQe[i]);
      let low = Infinity, gap = Infinity;
      for (const p of g.pts) low = Math.min(low, _hv.copy(p).applyQuaternion(_hQe[i]).add(_hA[i]).y); // (off its floor in the rig's frame: the pitch lifts no hoof)
      const up = Math.max(0, low * unit), lift = up * THREE.MathUtils.smoothstep(up, 0.04, 0.22);
      // a hoof on the ground lies along it (at most HOOF_TILT): flat on a hillside it stood on its uphill edge
      _hv.copy(_hA[i]).applyMatrix4(_hM); L.normalAt(_hv.x, _hv.z, _hn);
      const h = Math.hypot(_hn.x, _hn.z), k = h > _hn.y * HOOF_TILT ? (_hn.y * HOOF_TILT) / h : 1; _hn.x *= k; _hn.z *= k;
      _hn.normalize().applyMatrix3(_h3).normalize();
      _hQe[i].premultiply(_hq.setFromUnitVectors(_hUp, _hn).slerp(_hI, 1 - (1 - THREE.MathUtils.smoothstep(lift, 0.02, 0.12)) * w));
      for (const p of g.pts) { _hv.copy(p).applyQuaternion(_hQe[i]).add(_hA[i]).applyMatrix4(_hM); gap = Math.min(gap, _hv.y - Math.max(L.heightAt(_hv.x, _hv.z), WADE)); }
      // (as far over the ground as the body is over its own). The body sinks as far as the lowest hoof must come down,
      // the ground falling away or a hoof the clip holds a few cm up (the hind ones stand 7 cm off the floor in Idle:
      // the legs cannot reach), but not for one swung well up, which is only brought down a little
      _hD[i] = lift - gap + m.position.y - g0; drop = Math.min(drop, _hD[i] + (up - lift) * THREE.MathUtils.smoothstep(up, 0.08, 0.2));
    }
    I.drop += (Math.max(-HOOF_DROP, drop) - I.drop) * Math.min(1, dt * 10);
    I.baseBody.copy(body.position);
    for (let i = 0; i < 12; i++) I.base[i].copy(legs[(i / 3) | 0][LEG_PART[i % 3]].quaternion);
    _hOff.copy(_hUp).multiplyScalar(I.drop * w / unit); body.position.add(_hOff);
    for (let i = 0; i < 4; i++) {
      const g = legs[i], T = _hv.copy(_hUp).multiplyScalar((_hD[i] - I.drop) * w / unit).add(_hA[i]).add(_hOff); // where the hoof goes
      bendLimb(g.upper, g.lower, _hH[i].add(_hOff), _hK[i].add(_hOff), _hA[i].add(_hOff), _hQu[i], _hQl[i], body.quaternion, T);
      g.hoof.quaternion.copy(_hq.copy(_hQl[i]).invert().multiply(_hQe[i])); // (the hoof keeps its angle to the world, tilted to the ground)
    }
    for (let i = 0; i < 12; i++) I.out[i].copy(legs[(i / 3) | 0][LEG_PART[i % 3]].quaternion);
    I.outBody.copy(body.position); I.applied = true;
  }

  /** Start the jump clip. */
  jump() { const J = this.actions.Jump; if (J) { J.reset().play(); this.jumpT = 0; } }

  /** Show or hide the saddle, blanket and bridle (wild horses have none). */
  setTack(on: boolean) {
    this.model.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && TACK.test((m.material as THREE.Material).name)) m.visible = on; });
  }

  /** World point where the rider's hips bone goes: on the saddle, moving with it. */
  hips(out: THREE.Vector3) { this.model.updateMatrixWorld(true); return this.saddle.localToWorld(out.copy(this.hipsLocal)); }
  /** World point of the left (0) or right (1) stirrup's ankle. Call after hips() (it updates the matrices). */
  ankle(i: number, out: THREE.Vector3) { return this.saddle.localToWorld(out.copy(this.anklesLocal[i])); }
}

/** What the horse needs from the world. */
export interface HorseWorld {
  scene: THREE.Scene;
  land: { heightAt(x: number, z: number): number; normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3 };
  /** places.userData.colliders (world/Places.js): pushes the horse out of walls; inside() is its look-ahead probe. */
  colliders?: { resolve(p: THREE.Vector3, r: number): void; inside?(x: number, y: number, z: number, pad?: number): boolean } | null;
  toast(text: string, color?: string): void;
  /** Label of the mount key for the prompt (follows the key bindings); 'G' when absent. */
  mountKey?: () => string;
  /** Label of the Interact key (the vault, a pat, soothing a wild horse; ui/Settings.ts); 'V' when absent. */
  useKey?: () => string;
  /** A wild horse was tamed (main.ts makes it the one you call). */
  onTamed?: (h: Horse) => void;
  /** A hoof of the horse the player rides landed (main.ts: the ground under him, audio/Ambience.ts). */
  hoof?: () => void;
}

/** How far the way is clear along one heading, and whether what stops it is low enough to jump. */
interface Clear { d: number; low: boolean }

export class Horse {
  body: HorseBody;
  pos = new THREE.Vector3();
  yaw = 0; speed = 0; vy = 0; onGround = true;
  /** The heading the rider last steered onto (null: none yet); veering: look() is turning it round something this frame. */
  aim: number | null = null; veering = false;
  /** Nose up (-) or down (+) along the ground under the hooves (rad; Horse.place). */
  pitch = 0;
  /** The horse's stamina (0..maxStamina), separate from the rider's; galloping spends it. */
  stamina = HORSE_STAMINA; maxStamina = HORSE_STAMINA;
  rider: any = null;
  /** Yours (tamed, or ridden from a stable): named, listed at stables. */
  owned = false;
  name: string | null = null;
  /** 0..5 hearts: grows with riding and pats. */
  bond = 0;
  /** Section 3.3.1: 0..100 numerical Bond score (synced with 0..5 bond hearts: bondScore = bond * 20). */
  get bondScore() { return Math.min(100, Math.round(this.bond * 20)); }
  set bondScore(v: number) { this.bond = THREE.MathUtils.clamp(v / 20, 0, 5); this.applyBond(); }
  /** Current gait: -1 backing up, 0 standing, 1 walk, 2 trot, 3 canter, 4 gallop. */
  gait = 0;
  /** Spur pips left (5 HUD spur icons, Section 3.3.2); regenerates 1 per 4.0s at Canter or below. */
  spurs = SPUR_MAX;
  private patT = 0;
  /** A wild horse roams round `home` and has to be tamed (stay on while it bucks) before it will be ridden. */
  wild = false;
  home: [number, number] | null = null;
  private taming = -1; // seconds of bucking survived, -1 when not being tamed
  private tameBond = 0; // 0..100 taming soothe progress
  private vaultAsk = false; // Interact pressed in the saddle on the move: vault at the next step
  private sootheHeld = false;
  private roam: { x: number; z: number; t: number } | null = null;
  private fleeT = 0;
  private goal: THREE.Vector3 | null = null;
  private world: HorseWorld;
  // riding state
  private spurT = 0; private kickT = 0; private burstT = 0; private refuseT = 0;
  private trotT = 0; private easeT = 0; private reinT = 0;
  private held = { shift: false, s: false }; // keys down last frame: a spur is a tap, not a hold
  private winded = false;
  private lean = 0; private twist = 0;
  /** Still running on after the rider got off: it slows down by itself (update), at coastDec m/s². */
  private coast = false; private coastDec = 1;
  private grazeT = 2; private grazing = false; private snortT = 8;
  /** Getting on or off (SADDLE): while it plays nothing else the rider does counts. */
  fx: SaddleFx | null = null;
  /** Called once when the rider is in the saddle (main.ts: the naming dialog for a new horse). */
  onSeated: (() => void) | null = null;
  private offWanted = false; // G during a cut from the saddle: off when the cut is done
  private bob = 0; // the rider's own stride bob, last frame (a hop starts from it)
  /** In the saddle, the transition over. */
  get seated() { return !!this.rider && !this.fx; }
  /** For the network (net/Net.js): 0 no rider to show (still walking up), 1 seated, then per transition and side: 2/3 getting on, 4/5 off, 6/7 hopping off, 8 off behind. */
  get netCode() {
    const F = this.fx; if (!this.rider) return 0; if (!F) return 1; if (F.kind === 'walk') return 0;
    return F.kind === 'back' ? 8 : (F.kind === 'on' ? 2 : F.kind === 'off' ? 4 : 6) + (F.side > 0 ? 0 : 1);
  }
  /** The rider's feet origin at rest in the saddle (what the network carries during a transition: RemoteHorse puts the horse under it). */
  seatPoint(out: THREE.Vector3) {
    const c = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    return out.set(this.pos.x + SEAT.x * c + SEAT.z * sn, this.pos.y + SEAT.y, this.pos.z - SEAT.x * sn + SEAT.z * c);
  }

  /**
   * @param template the loaded horse.glb scene
   * @param world scene, terrain, colliders, HUD toast
   * @param at where the horse first stands (x, z)
   * @param yaw its heading
   * @param coat colour multiplied into its coat (stable horses differ); none: the model's own
   */
  constructor(template: THREE.Object3D, world: HorseWorld, at: [number, number], yaw = 0, coat?: string) {
    this.world = world;
    this.body = new HorseBody(template, coat);
    this.body.model.name = 'horse';
    this.pos.set(at[0], world.land.heightAt(at[0], at[1]), at[1]); this.yaw = yaw;
    this.grazeT = Math.random() * 6;
    world.scene.add(this.body.model);
    this.place();
    // hooves: the one you ride under you (the ground under him), any other where it lands (the ground there)
    this.body.onHoof = at => {
      if (this.rider) { this.world.hoof?.(); return; }
      if (FOOT.view && Math.hypot(at.x - FOOT.view.x, at.z - FOOT.view.z) < HOOF_HEARD) hoof(GROUND.at?.(at.x, at.z, at.y) ?? 'grass', Horse.gaitFor(this.speed), at);
    };
  }

  /** The horse the last nearest() found (the one Interact offers to mount: main.ts). */
  static near: Horse | null = null;
  /** True while Interact's own prompt names that horse: the mount key's prompt waits (one prompt at a time). */
  static quiet = false;
  /**
   * Show the mount prompt for the nearest horse the player could mount (one prompt for all horses).
   * @returns that horse, or null
   */
  static nearest(horses: Horse[], player: any): Horse | null {
    let best: Horse | null = null, bd = MOUNT_DIST;
    if (player && !player.uiOpen && !player.dead && !player.mount && !player.climb) for (const h of horses) {
      const d = Math.hypot(player.pos.x - h.pos.x, player.pos.z - h.pos.z);
      if (!h.rider && d < bd) { bd = d; best = h; }
    }
    Horse.near = best;
    prompt.style.display = best && !Horse.quiet ? 'block' : 'none';
    if (best) prompt.textContent = `${best.mountKey}   ${best.wild ? 'Tame wild horse' : best.name ? `Mount ${best.name} ${best.hearts}` : 'Mount'}`;
    return best;
  }

  /** Whether it's worth updating (someone rides it, it's heading somewhere or still running, or it's in view of the player). */
  awake(p: THREE.Vector3 | null) {
    const on = !!this.rider || !!this.goal || this.fleeT > 0 || this.coast || !p || Math.hypot(p.x - this.pos.x, p.z - this.pos.z) < AWAKE_DIST;
    attach(this.body.model, on); // far horses leave the scene graph: they cost nothing per frame
    return on;
  }

  /** Whether the player is close enough to mount. */
  near(p: THREE.Vector3) { return !this.rider && Math.hypot(p.x - this.pos.x, p.z - this.pos.z) < MOUNT_DIST; }

  /**
   * Get on: he goes round to the horse's side (the one he is on, the left if he is in front or behind, or whichever is
   * free), gets a foot up and swings over (transition). The player's own movement stops and ride() drives both; the horse
   * pulls up under him. A horse still moving is followed, a blow on the way up knocks him off.
   * @param player player/Player.js instance
   */
  mount(player: any) {
    if (this.rider || player.dead || player.act) return;
    this.rider = player; this.goal = null; this.coast = false; this.grazing = false; player.mount = this; player.keys.clear();
    this.gait = 0; this.held.shift = this.held.s = false; this.twist = 0; this.lean = 0.05; this.bob = 0; this.offWanted = false;
    player.camDistWalk = player.camDist; player.camDist = 7.5; player.fovBase ??= player.camera?.fov;
    player.charge = null; player.climb = null;
    const lx = (player.pos.x - this.pos.x) * Math.cos(this.yaw) - (player.pos.z - this.pos.z) * Math.sin(this.yaw);
    const pref = lx < -0.3 ? -1 : 1, side = this.sideFree(pref) || !this.sideFree(-pref) ? pref : -pref;
    this.fx = { kind: 'walk', t: 0, dur: 0, speed: 0, side, track: T_ON, yaw0: 0, roll0: 0, pitch0: 0, lean: 0, twist: 0, bob: 0, from: new THREE.Vector3(), prev: new THREE.Vector3() };
    this.groundPlan(_fxS, side * STAND[0], STAND[1]);
    if (!player.onGround || player.pos.y < -0.9 || Math.hypot(_fxS.x - player.pos.x, _fxS.z - player.pos.z) < 0.5) this.beginOn(player); // (in the air or the water, or already there: straight up)
  }

  /** A point of the horse's ground plan (x its left, z forward), heading only. */
  private groundPlan(out: THREE.Vector3, x: number, z: number) {
    const c = Math.cos(this.yaw), sn = Math.sin(this.yaw); return out.set(this.pos.x + x * c + z * sn, 0, this.pos.z - x * sn + z * c);
  }

  /** Can he get on or off on this side? Firm ground not far above or below the horse, nothing standing there. */
  private sideFree(side: number) {
    const L = this.world.land, C = this.world.colliders;
    for (const d of [0.55, STAND[0], STAND[0] + 0.3]) {
      this.groundPlan(_fxS, side * d, STAND[1]); const g = L.heightAt(_fxS.x, _fxS.z);
      if (g < WADE || Math.abs(g - this.pos.y) > 1.1 || L.normalAt(_fxS.x, _fxS.z, _n).y < STEEP) return false;
      if (C?.inside?.(_fxS.x, g + 0.3, _fxS.z, 0.25) || C?.inside?.(_fxS.x, g + 1.2, _fxS.z, 0.25)) return false;
    }
    return true;
  }

  private beginOn(P: any) {
    const F = this.fx!; let d = P.yaw - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    horseVoice('saddle', null, 1);
    F.kind = 'on'; F.t = 0; F.dur = T_ON.dur; F.speed = P.speed; F.yaw0 = d; F.roll0 = P.lean ?? 0; F.pitch0 = P.pitch ?? 0; F.from.copy(P.model.position); F.prev.copy(F.from);
    const ud = P.model.userData; ud.riding = true; ud.swim = null; ud.air = null; ud.landT = null; P.vel.set(0, 0, 0); P.speed = 0; P.onGround = true;
    const R = ud.rig; if (R) { const S = rideOf(R); S.w = 0; S.lean = S.twist = 0; }
  }

  /** The first steps: on his own feet to the place he gets on from (a few metres at most, and given up on if something blocks it). */
  private walkUp(P: any, dt: number, t: number) {
    const F = this.fx!, C = this.world.colliders as any, L = this.world.land;
    this.groundPlan(_fxS, F.side * STAND[0], STAND[1]);
    const dx = _fxS.x - P.pos.x, dz = _fxS.z - P.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.2 || F.t > 1.2) { this.beginOn(P); return true; }
    const v = Math.min(WALK_UP, 1 + d * 3.5); // (slowing into it: the climb starts from a walk, not a run)
    P.vel.set(dx / d * v, 0, dz / d * v); P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
    C?.resolve(P.pos, 0.4);
    P.pos.y = Math.max(L.heightAt(P.pos.x, P.pos.z), C?.floorAt ? C.floorAt(P.pos.x, P.pos.z, P.pos.y, 0.55) : -Infinity);
    P.facing = d > 0.6 ? Math.atan2(dx, dz) : this.yaw - F.side * 0.6; // (the last steps: turning to the horse)
    P.onGround = true; P.finishUpdate(dt, t, null, false, false);
    return false;
  }

  /** Play a transition one frame on: the horse under him, then the keyed pose, the body placed by its hips. */
  private transition(P: any, dt: number, t: number) {
    const F = this.fx!, up = F.kind === 'walk' || F.kind === 'on';
    if (P.dead || (up && P.act?.kind === 'hurt' && (F.kind === 'walk' || F.t < F.dur * HIT_HOLDS))) { this.letGo(P, 'fall', dt, t); return; } // (never trapped: he falls, and plays on)
    if (F.kind === 'hop') this.run(0, this.coastDec, dt); else this.run(0, BRAKE * 0.7, dt);
    this.body.animate(this.speed, dt, false, this.onGround);
    this.refill(dt);
    F.t += dt;
    if (F.kind === 'walk' && !this.walkUp(P, dt, t)) return;
    const k = Math.min(1, F.t / F.dur), m = P.model, R = m.userData.rig, on = F.kind === 'on', S = R ? rideOf(R) : null;
    const fromK = on ? SS(k, 0, 0.22) : 1, seatK = on ? SS(k, 0.8, 1) : 1 - SS(k, 0, 0.22), out = on ? 0 : 1 - SS(k, 0, 0.35);
    layRider(this.body, F.track, k, F.side, S, F.yaw0, SS(k, 0, 0.3), F.bob * out);
    if (S) { S.w = on ? Math.min(1, k / 0.2) : F.kind === 'hop' ? 1 : Math.min(1, (1 - k) / 0.2); S.lean = on ? this.lean * seatK : F.lean * out; S.twist = F.twist * out; }
    P.speed = 0; P.onGround = true; P.vel.set(0, 0, 0);
    const psi = _fxPsi, cp = Math.cos(psi), sp = Math.sin(psi);
    P.animateSelf(t, F.speed * (1 - SS(k, 0, 0.2))); // (the last steps of the walk die away under the pose)
    const hp = R?.bones?.hips?.position ?? RIDER_HIPS; // (placed by the hips: where they are in the rig this frame, clip or riding pose)
    _fxM.set(_fxH.x - (hp.x * cp + hp.z * sp), _fxH.y - hp.y, _fxH.z - (-hp.x * sp + hp.z * cp));
    if (on) _fxM.lerpVectors(F.from, _fxM, fromK); // (from wherever he really was)
    const stand = F.track.stand;
    if (!on && stand) { saddlePoint(_fxS, this.body.model, stand[0] ? F.side : 1, stand[0], 0, stand[1], 1); _fxM.lerp(_fxS, SS(k, 0.84, 1)); } // (the last of it lands exactly on the ground beside the horse)
    m.position.copy(_fxM); m.rotation.order = 'YXZ'; m.rotation.set(F.roll0 * (1 - fromK), psi - Math.PI / 2, F.pitch0 * (1 - fromK));
    P.yaw = P.facing = psi;
    this.seatPoint(_fxV); P.pos.lerpVectors(_fxM, _fxV, seatK); // (the camera rises and falls with this)
    if (k >= 1) this.finishFx(P, dt, S); else { F.prev.copy(_fxM); P.updateCamera(dt); }
  }

  private finishFx(P: any, dt: number, S: any) {
    const F = this.fx!;
    if (F.kind === 'on') {
      this.fx = null; this.gait = 0; this.vaultAsk = false;
      if (S) { S.w = 1; S.pitch = S.roll = S.handK = 0; S.knee[0] = S.knee[1] = 1; S.point[0] = S.point[1] = 0; }
      P.updateCamera(dt);
      if (this.wild) { this.taming = 0; this.tameBond = 0; this.world.toast(`Wild horse bucking! Press L or ${this.useKey} rhythmically to Soothe before stamina runs out!`, '#e8c26a'); }
      else this.world.toast(`Mounted: W ride · Shift spur (14.5m/s) · S slow · ${this.useKey} vault off (standing: a pat) · ${this.mountKey} get off`, '#e8d8b0');
      const cb = this.onSeated; this.onSeated = null; cb?.();
      if (!this.wild && Math.random() < 0.35) horseVoice('nicker', null, 0.8);
      return;
    }
    const hop = F.kind === 'hop', d = Math.max(dt, 1e-3), vx = (_fxM.x - F.prev.x) / d, vy = (_fxM.y - F.prev.y) / d, vz = (_fxM.z - F.prev.z) / d;
    P.pos.copy(_fxM); P.lean = P.pitch = 0;
    this.leave(P);
    if (hop) { // off into the air, with his own speed less a little: the run on landing takes up the rest
      const hx = Math.sin(this.yaw) * this.speed * 0.2, hz = Math.cos(this.yaw) * this.speed * 0.2;
      P.vel.set(vx - hx, THREE.MathUtils.clamp(vy, -3, 2), vz - hz); P.onGround = false; P.runOut = 1.3; saddleOut(P.model);
    } else { P.vel.set(0, 0, 0); P.onGround = true; leaveSaddle(P.model); this.speed = 0; this.coast = false; }
    P.updateCamera(dt);
  }

  /** What every way of leaving the saddle has in common: nobody on the horse, the camera going back, a moving horse running on. */
  private leave(P: any) {
    this.rider = null; P.mount = null; P.model.userData.riding = false; this.taming = -1; this.fx = null; this.offWanted = false; // (getting off mid-taming: still wild)
    if (P.act?.mounted) P.act = null; // (a cut from the saddle ends with the saddle)
    P.camDist = P.camDistWalk ?? 5.5; P.camSlow = 1.5; if (P.fovBase != null) P.fovTo = P.fovBase;
    P.keys.clear(); P.speed = 0;
    this.coast = Math.abs(this.speed) > 0.3 && !this.wild; this.gait = 0; this.burstT = this.kickT = 0;
    this.coastDec = THREE.MathUtils.clamp(0.1 * Math.abs(this.speed) + 0.4, 0.8, 2.5); // 2.5 m/s² from a gallop, gentler from slower gaits
    if (!this.coast) this.speed = 0;
  }

  /**
   * Off at once, from wherever he is in the air: a vault, being thrown, knocked off or killed. The pose lets go by itself
   * (player/Player.js saddleOut) and the ordinary physics and clips take him from here, this very frame.
   */
  private letGo(P: any, how: 'fall' | 'thrown' | 'vault', dt: number, t: number) {
    const F = this.fx, walking = F?.kind === 'walk', side = F?.side ?? (this.sideFree(1) ? 1 : -1), sx = Math.sin(this.yaw), sz = Math.cos(this.yaw), lx = Math.cos(this.yaw), lz = -Math.sin(this.yaw), v = this.speed;
    const carry = how === 'thrown' ? 0.5 : 0.6, fwd = how === 'vault' ? 4.2 : 0, out = how === 'vault' ? 1.2 : how === 'thrown' ? 3.5 : 1.6, up = how === 'vault' ? 8.8 : how === 'thrown' ? 5 : 1.5;
    if (!walking) { P.pos.copy(P.model.position); P.lean = P.pitch = 0; P.yaw = P.facing = P.model.rotation.y + Math.PI / 2; }
    this.leave(P);
    if (walking) P.vel.set(0, 0, 0);
    else { saddleOut(P.model); P.onGround = false; P.vel.set(sx * (v * carry + fwd) + lx * side * out, up, sz * (v * carry + fwd) + lz * side * out); }
    P.update(dt, t);
  }

  /** The gait nearest a ground speed (m/s): Walk 2.2, Trot 5.5, Canter 9.5, Gallop 14.5. */
  static gaitFor(speed: number) { const s = Math.abs(speed); return s < 0.5 ? 0 : s < 3.8 ? 1 : s < 7.5 ? 2 : s < 12.0 ? 3 : 4; }

  /** Bond as hearts, e.g. "♥♥♡♡♡". */
  get hearts() { const n = Math.floor(this.bond + 1e-6); return '♥'.repeat(n) + '♡'.repeat(5 - n); }

  /** Spur pips this horse can hold: 5 HUD spur icons (Section 3.3.2). */
  get maxSpurs() { return SPUR_MAX; }

  /** Section 3.3.3 Mounted Combat: 1.8x slash damage multiplier while galloping (or 1.35x when mounted at slower gaits). */
  get mountedDamageMultiplier(): number {
    return Math.abs(this.speed) >= GAIT[3] * 0.85 ? 1.8 : 1.35;
  }

  /**
   * Section 3.3.3 Vault Dismount Bullet-Time:
   * Jumping off the saddle launches the rider into the air; holding Bow Aim (RightClick) triggers 0.15x bullet-time.
   */
  vaultDismount(dt: number, t: number) {
    const P = this.rider;
    if (!P) return;
    P.vaultAirborne = true;
    this.letGo(P, 'vault', dt, t); // (straight up out of the saddle, from where he sits)
    this.world.toast('Vault Dismount! Hold Right-Click in mid-air for 0.15x Bullet-Time Aim!', '#7ad8ff');
  }

  /** Pat the horse while riding (Interact standing still: main.ts): a little more bond, at most once every 20 s. */
  pat() {
    if (!this.rider || this.wild || this.patT > 0) return false;
    this.patT = 20; this.bond = Math.min(5, this.bond + 0.25); this.applyBond();
    return true;
  }
  /** Stamina follows the bond. */
  applyBond() { this.maxStamina = HORSE_STAMINA + 20 * Math.floor(this.bond); }

  /** Label of the mount key (see HorseWorld.mountKey). */
  get mountKey() { return this.world.mountKey?.() ?? 'G';
  }
  /** Label of the Interact key (see HorseWorld.useKey). */
  get useKey() { return this.world.useKey?.() ?? 'V'; }
  /** Vault off at the next step of the ride (Interact in the saddle, moving: main.ts). */
  askVault() { this.vaultAsk = true; }

  /**
   * Get off: a leg back over and down the horse's left side (its right, or behind it, when something is in the way or the
   * ground there is too steep), the horse pulling up under him. Going faster than a walk he hops down instead and runs the
   * speed off, and the horse keeps its heading and speed and slows down by itself (update), still looking where it goes.
   * @param now off at once, on the spot, no transition (a fast travel: he is about to be somewhere else)
   */
  dismount(now = false) {
    const P = this.rider; if (!P) return;
    if (now) {
      const s = this.sideFree(1) ? 1 : -1; this.groundPlan(_fxS, s * STAND[0], STAND[1]);
      const x = _fxS.x, z = _fxS.z;
      this.leave(P); leaveSaddle(P.model);
      P.pos.set(x, this.world.land.heightAt(x, z), z); P.vel.set(0, 0, 0); P.onGround = true; P.facing = P.yaw = this.yaw;
      P.model.position.copy(P.pos); P.model.rotation.set(0, P.yaw - Math.PI / 2, 0);
      return;
    }
    if (this.fx) return; // (already on the way, up or down: pressing again does nothing)
    if (P.act?.kind === 'swing') { this.offWanted = true; return; } // (the cut first)
    this.taming = -1; this.offWanted = false; P.keys.clear(); this.gait = 0; this.burstT = this.kickT = 0;
    P.camDist = P.camDistWalk ?? 5.5; P.camSlow = 1.5; // (the camera comes in as he goes down)
    const hop = Math.abs(this.speed) > HOP_SPEED, left = this.sideFree(1), right = this.sideFree(-1), both = left || right;
    if (hop) this.coastDec = THREE.MathUtils.clamp(0.1 * Math.abs(this.speed) + 0.4, 0.8, 2.5);
    const kind = hop ? 'hop' : both ? 'off' : 'back', track = hop ? T_HOP : both ? T_OFF : T_BACK;
    const R = P.model.userData.rig; if (R?.ride) R.ride.w = 1;
    horseVoice('saddle', null, 0.9);
    this.fx = { kind, t: 0, dur: track.dur, speed: 0, side: left || !right ? 1 : -1, track, yaw0: 0, roll0: 0, pitch0: 0, lean: this.lean, twist: this.twist, bob: this.bob, from: new THREE.Vector3().copy(P.model.position), prev: new THREE.Vector3().copy(P.model.position) };
  }

  /**
   * Call the horse to the player. From more than CALL_TELEPORT m away it appears ~45 m behind the camera first.
   * @param player player/Player.js instance
   */
  whistle(player: any) {
    if (this.rider) return;
    const d = Math.hypot(player.pos.x - this.pos.x, player.pos.z - this.pos.z);
    if (d > CALL_TELEPORT) {
      const back = player.camYaw; // the camera sits at (sin camYaw, cos camYaw) from the player
      const L = this.world.land, x = player.pos.x + Math.sin(back) * 45, z = player.pos.z + Math.cos(back) * 45;
      if (L.heightAt(x, z) > -0.6) this.pos.set(x, L.heightAt(x, z), z);
      else this.pos.set(player.pos.x + Math.sin(back) * 8, player.pos.y, player.pos.z + Math.cos(back) * 8);
    }
    this.goal = player.pos.clone(); this.coast = false;
    this.world.toast(d > 8 ? 'You whistle. Your horse is coming.' : 'Your horse is right here.', '#e8d8b0');
    horseVoice(d > 8 ? 'whinny' : 'nicker', this.pos, d > 8 ? 1.1 : 0.8); // (it answers from where it is)
  }

  /**
   * A stablehand brings the horse out: it stands beside the stable at (x, z), rested (full stamina).
   * @returns false while you are riding it
   */
  toStable(x: number, z: number, ry: number) {
    if (this.rider) return false;
    const fx = x + Math.sin(ry) * 4, fz = z + Math.cos(ry) * 4; // in front of the shed
    this.pos.set(fx, this.world.land.heightAt(fx, fz), fz); this.yaw = ry; this.speed = 0; this.goal = null; this.coast = false;
    this.stamina = this.maxStamina; this.spurs = this.maxSpurs; this.place();
    return true;
  }

  /** Per frame, when nobody rides it: run on and slow down after you got off, come to the whistle, roam, or stand and graze. */
  update(dt: number, player: any) {
    if (this.rider) return; // ride() moves it
    this.aim = null; // (a rider's line ends with the ride)
    this.stamina = Math.min(this.maxStamina, this.stamina + HORSE_REGEN * dt);
    this.refill(dt);
    let want = 0;
    if (this.wild && this.home) { // Section 3.3.1: Alert radius R_alert = 18m triggers flee (11m/s) unless stealth crouch approach (< 20dB)
      const p = player?.pos, d = p ? Math.hypot(p.x - this.pos.x, p.z - this.pos.z) : 1e9;
      const crouching = player?.keys?.has('KeyC') || player?.keys?.has('ControlLeft');
      const playerNoiseDb = crouching ? 12 : (player?.speed ?? 0) * 5.2; // a walk or a jog is quiet (4-5 m/s); it is running at them that spooks them. (At 20 dB a plain walk made it bolt at 11 m/s, every time: it could not be reached without holding the parry key)
      if (p && d < SPOOK_DIST && playerNoiseDb >= 29 && !player.mount) this.fleeT = 3.5;
      if (this.fleeT > 0) { this.fleeT -= dt; want = FLEE_SPEED; this.turnToward(Math.atan2(this.pos.x - p!.x, this.pos.z - p!.z), 3, dt); }
      else {
        if (!this.roam || (this.roam.t -= dt) < 0) { const a = Math.random() * Math.PI * 2, r = Math.random() * WANDER; this.roam = { x: this.home[0] + Math.cos(a) * r, z: this.home[1] + Math.sin(a) * r, t: 6 + Math.random() * 10 }; }
        const dx = this.roam.x - this.pos.x, dz = this.roam.z - this.pos.z;
        if (Math.hypot(dx, dz) > 2.5 && this.roam.t < 6) { want = 1.7; this.turnToward(Math.atan2(dx, dz), 1.2, dt); } // (first seconds: grazing)
      }
    }
    if (this.goal) {
      this.coast = false;
      if (player) this.goal.copy(player.pos);
      const dx = this.goal.x - this.pos.x, dz = this.goal.z - this.pos.z, d = Math.hypot(dx, dz);
      if (d < 3) this.goal = null;
      else { want = d > 25 ? 11 : d > 8 ? 5 : 2; this.turnToward(Math.atan2(dx, dz), 3, dt); }
    }
    if (this.coast) { // you got off at speed: it keeps going, easing off (set by how fast it was going) till it stands
      this.run(0, this.coastDec, dt);
      if (Math.abs(this.speed) < 0.05) { this.coast = false; this.speed = 0; this.grazing = false; this.grazeT = 1 + Math.random() * 2; }
    } else if (this.goal || this.fleeT > 0) this.run(want, 4, dt); // on its way somewhere quickly: mind the way
    else { this.speed += (want - this.speed) * Math.min(1, dt * 2.5); this.move(dt); } // ambling round the herd
    // standing about: every so often it puts its head down and grazes for a while
    if (Math.abs(this.speed) < 0.3 && player && (this.snortT -= dt) < 0) { this.snortT = 10 + Math.random() * 16; if (Math.hypot(player.pos.x - this.pos.x, player.pos.z - this.pos.z) < 20) horseVoice('snort', this.pos, 0.5); }
    if (Math.abs(this.speed) < 0.1 && !this.goal) { if ((this.grazeT -= dt) < 0) { this.grazing = !this.grazing; this.grazeT = this.grazing ? 4 + Math.random() * 7 : 3 + Math.random() * 6; } }
    else { this.grazing = false; this.grazeT = Math.max(this.grazeT, 1.5); }
    this.body.animate(this.speed, dt, this.grazing);
  }

  /**
   * Riding: called from Player.update instead of its own movement. Reads the player's keys and camera, moves the horse,
   * seats the rider and updates the rider's animation and camera.
   */
  ride(P: any, dt: number, t: number) {
    if (this.fx) { this.transition(P, dt, t); return; }
    if (P.dead) { this.letGo(P, 'fall', dt, t); return; }
    if (this.offWanted && P.act?.kind !== 'swing') { this.dismount(); this.transition(P, dt, t); return; }
    const k: Set<string> = P.keys;
    if (this.taming >= 0) { this.tame(P, dt, t); return; }
    this.patT = Math.max(0, this.patT - dt);
    if (Math.abs(this.speed) < 0.3 && (this.snortT -= dt) < 0) { this.snortT = 9 + Math.random() * 14; horseVoice('snort', null, 0.45); } // (standing under him: it breathes)
    if (!this.wild && this.bond < 5 && Math.abs(this.speed) > 2) { const b0 = Math.floor(this.bond); this.bond = Math.min(5, this.bond + dt / 240); if (Math.floor(this.bond) > b0) { this.applyBond(); this.world.toast(`${this.name ?? 'Your horse'} trusts you more ${this.hearts}`, '#ff9ab0'); } }
    this.refill(dt);
    this.kickT = Math.max(0, this.kickT - dt); this.burstT = Math.max(0, this.burstT - dt); this.refuseT = Math.max(0, this.refuseT - dt);
    const w = k.has('KeyW'), back = k.has('KeyS'), shift = k.has('ShiftLeft') || k.has('ShiftRight');
    const steer = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    if (shift && !this.held.shift) this.spur(); // a tap: holding Shift doesn't keep spurring
    this.held.shift = shift;
    this.pace(w, back, dt);
    // the horse's own stamina: a gallop spends it (less with more bond); run dry and it drops to a canter, winded
    if (this.gait === 4 && this.speed > GAIT[3]) {
      this.stamina = Math.max(0, this.stamina - GALLOP_COST * (1 - 0.08 * Math.floor(this.bond)) * dt);
      if (this.stamina <= 0) { this.gait = 3; this.winded = true; this.world.toast(`${this.name ?? 'Your horse'} is winded`, '#e0a060'); }
    } else this.stamina = Math.min(this.maxStamina, this.stamina + HORSE_REGEN * dt);
    if (this.winded && this.stamina > this.maxStamina * WINDED) this.winded = false;
    // A / D turn the horse itself (slower at speed); the mouse only moves the camera
    this.yaw -= steer * TURN_RATE * (1 - 0.45 * Math.min(1, Math.abs(this.speed) / GALLOP)) * dt;
    if (steer !== 0 || this.aim == null || (!w && Math.abs(this.speed) < 0.3)) this.aim = this.yaw; // the line held forward is the one he last steered onto (or set off on)
    P.stamina = Math.min(P.maxStamina ?? 100, P.stamina + (12 + (P.stamRegen || 0)) * dt); // the rider rests
    if (Math.abs(this.speed) > 1) { // swing the camera round behind the horse while it moves
      const behind = this.yaw + Math.PI; let d = behind - P.camYaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      P.camYaw += d * Math.min(1, CAM_FOLLOW * dt);
    }
    // Spur boost sets target velocity to 14.5m/s for 4.5s with camera FOV kick and screen shake (Section 3.3.2)
    const want = this.gait < 0 ? BACK : this.burstT > 0 ? Math.max(GAIT[4], GAIT[this.gait]) : GAIT[this.gait];
    if (this.burstT > 0) P.fovTo = 62; else if (P.fovBase != null && P.camera && Math.abs(P.camera.fov - P.fovBase) > 0.03) P.fovTo = P.fovBase; // (Player.updateCamera eases it)
    const rate = want > this.speed ? (this.kickT > 0 ? KICK_ACCEL : ACCEL) : back ? REIN : EASE;
    // Section 3.3.3: Interact on the move (askVault) or Space while aiming the bow / in the air vaults off
    if ((this.vaultAsk || (k.has('Space') && (P.aimingBow || !this.onGround))) && P.act?.kind !== 'swing') {
      k.delete('Space');
      this.vaultAsk = false;
      this.vaultDismount(dt, t);
      return;
    }
    if (k.has('Space') && this.onGround && this.body.jumpT < 0) { this.vy = JUMP; this.onGround = false; this.body.jump(); }
    this.run(want, rate, dt, steer);
    this.reaim(dt);
    this.body.animate(this.speed, dt, false, this.onGround);
    // rider: hips on the saddle, feet in the stirrups; a cut from the saddle turns the upper body toward it (Combat.mountedSwing)
    let turn = 0;
    if (P.act?.kind === 'swing') { turn = P.facing - this.yaw; turn = THREE.MathUtils.clamp(Math.atan2(Math.sin(turn), Math.cos(turn)), -1.3, 1.3); }
    else P.facing = this.yaw;
    this.twist += (turn - this.twist) * Math.min(1, dt * 12);
    this.seatRider(P, dt, t, 0);
    P.speed = Math.abs(this.speed); P.onGround = true; P.vel.set(0, 0, 0);
    P.updateCamera(dt);
  }

  /** W / S: move on, break into a trot, ease down with W released; rein in a gait per press of S, stop, back up. */
  private pace(w: boolean, back: boolean, dt: number) {
    if (back) {
      if (!this.held.s || (this.reinT += dt) > REIN_STEP) { // a press, or held long enough for the next step down
        this.reinT = 0;
        if (this.gait > 0) this.gait--;
        else if (Math.abs(this.speed) < 0.4) this.gait = -1; // standing: back up
      }
      this.trotT = this.easeT = 0; this.burstT = 0;
    } else if (w) {
      if (this.gait <= 0) { this.gait = 1; this.trotT = 0; }
      if (this.gait === 1 && (this.trotT += dt) > TROT_AFTER) this.gait = 2;
      this.easeT = 0;
    } else {
      if (this.gait < 0) this.gait = 0;
      // (a spur launches it even without W: the kick carries it a moment before it starts to ease off)
      if (this.gait > 0 && this.kickT <= 0 && Math.abs(this.speed) <= GAIT[this.gait] + 0.5 && (this.easeT += dt) > EASE_STEP) { this.gait--; this.easeT = 0; }
      this.trotT = 0;
    }
    this.held.s = back;
  }

  /**
   * Section 3.3.2 Spur System:
   * Consuming a spur boosts velocity to 14.5m/s for 4.5s with camera FOV kick and screen shake;
   * regenerates 1 spur per 4.0s at Canter or below.
   */
  private spur() {
    if (this.wild) return;
    const who = this.name ?? 'Your horse';
    if (this.spurs < 1) { this.refuse(`${who} snorts and refuses: no spurs left`); return; }
    if (this.gait >= 3 && (this.winded || this.stamina < 1)) { this.refuse(`${who} is too winded to gallop`); return; }
    this.spurs--; this.spurT = 0; this.kickT = 1.1;
    this.burstT = BURST_TIME; // 4.5s boost at 14.5m/s
    this.gait = 4;
    this.speed = Math.max(this.speed, GAIT[3]) + BURST;
    if (this.rider) this.rider.shake = Math.max(this.rider.shake || 0, 0.45);
    const voiced = horseVoice(Math.random() < 0.3 ? 'whinny' : 'snort', null, 0.8);
    const m = mixer(); if (m && !voiced) { const now = m.ctx.currentTime; m.burst('sfx', now, 0.07, 2600, 1200, 0.16, 2); m.burst('sfx', now + 0.09, 0.05, 2200, 1000, 0.1, 2); }
  }

  /** The horse won't: a snort, and a short note (not more than one every 1.5 s). */
  private refuse(text: string) {
    const m = mixer(); if (m && !horseVoice('snort', null, 1.1)) { const now = m.ctx.currentTime; m.burst('sfx', now, 0.3, 700, 220, 0.3, 0.8); m.burst('sfx', now + 0.32, 0.18, 500, 200, 0.2, 0.8); }
    if (this.refuseT <= 0) { this.world.toast(text, '#e0a060'); this.refuseT = 1.5; }
  }

  /** Spur pips regenerate 1 spur per 4.0s at Canter (gait <= 3) or below (Section 3.3.2). */
  private refill(dt: number) {
    const max = this.maxSpurs;
    if (this.spurs >= max) { this.spurs = max; this.spurT = 0; return; }
    if (this.gait <= 3 && this.burstT <= 0 && (this.spurT += dt) >= SPUR_REFILL) {
      this.spurT = 0;
      this.spurs++;
    }
  }

  /**
   * Back onto the rider's line (aim) once nothing ahead makes it veer and that line is clear again: held forward the horse
   * goes where it was pointed, round a tree and on along the same line, never wandering. Too far off it (a long wall
   * followed), the line is given up and the new heading kept.
   */
  private reaim(dt: number) {
    if (this.aim == null || this.veering || !this.onGround || this.speed <= 0.3) return;
    let d = this.aim - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    if (Math.abs(d) < 1e-3) { this.yaw = this.aim; return; }
    if (Math.abs(d) > AIM_DROP) { this.aim = this.yaw; return; }
    const reach = THREE.MathUtils.clamp(4 + this.speed * 0.7, 5, 16);
    if (this.clearance(this.aim, reach).d >= reach) this.turnToward(this.aim, REAIM, dt);
  }

  /**
   * Seat the rider: hips on the saddle (following the saddle bone's bob and pitch), a stride bob of the rider's own on
   * top, feet at the stirrups and the upper body leaning into the pace (player/Player.js ridePose does the posing).
   * P.pos stays the rider's feet origin (what the network sends and RemoteHorse seats other players by).
   */
  private seatRider(P: any, dt: number, t: number, wobble: number) {
    const b = this.body, s = Math.abs(this.speed), g = this.onGround ? Horse.gaitFor(this.speed) : 3;
    b.hips(_hips);
    // upright at a walk, forward over the withers at a gallop (and over the neck in a jump)
    const lean = (this.onGround ? [0.05, 0.08, 0.28, 0.55, 1][g] : 0.7) + (b.galloping ? 0.1 * Math.sin(b.phase * Math.PI * 2) * Math.min(1, s / GALLOP) : 0);
    this.lean += (lean - this.lean) * Math.min(1, dt * 4);
    // the rider's own bob: rising at the trot, a roll at the canter; at the gallop the knees take up half the saddle's heave
    const ph = b.phase * Math.PI * 2;
    const bob = !this.onGround || this.speed < 0 ? 0 : b.galloping ? (g >= 4 ? -0.06 : -0.03) * Math.max(0, Math.sin(ph + 0.4)) + 0.015 * Math.sin(ph)
      : Math.min(0.035, [0, 0.01, 0.035][g] ?? 0.035) * Math.abs(Math.sin(ph)); // (a spur from a walk: canter speed while the Walk clip still leads. A missing entry here was NaN in the rider's height)
    this.bob = bob;
    const c = Math.cos(this.yaw), sn = Math.sin(this.yaw), H = RIDER_HIPS; // (model +X, +Z turned by the heading)
    // P.pos, the feet origin, sits on the saddle at rest (SEAT: no stride bob), so the camera that follows it stays
    // steady and RemoteHorse, which puts other players' horses under it by SEAT, keeps their hooves on the ground
    P.pos.set(this.pos.x + SEAT.x * c + SEAT.z * sn, this.pos.y + SEAT.y, this.pos.z - SEAT.x * sn + SEAT.z * c);
    P.yaw = this.yaw; // the body faces the horse's way (a cut turns only the upper body: twist)
    const R = P.model.userData.rig;
    if (R) { // ridePose: feet at the live stirrup points, relative to the (bobbing) hips, in the rider's frame
      const r = R.ride ??= { lean: 0, twist: 0, feet: [new THREE.Vector3(), new THREE.Vector3()] };
      r.lean = this.lean; r.twist = this.twist;
      for (let i = 0; i < 2; i++) {
        b.ankle(i, _v).sub(_hips); _v.y -= bob;
        r.feet[i].set(_v.x * c - _v.z * sn, _v.y, _v.x * sn + _v.z * c); // world -> the rider's frame (turn by -yaw)
      }
    }
    P.animateSelf(t);
    // place the model so its hips bone lands exactly on the seat point (the rigs' hips differ a little in height)
    const hp = R?.bones?.hips?.position ?? H;
    P.model.position.set(_hips.x - (hp.x * c + hp.z * sn), _hips.y + bob - hp.y, _hips.z - (-hp.x * sn + hp.z * c));
    P.model.rotation.set(wobble, this.yaw - Math.PI / 2, 0);
  }

  /**
   * Section 3.3.1 Taming State Machine:
   * Horse bucks violently, draining player stamina at 18%/s;
   * pressing Soothe (L, or Interact: heard as KeyF) rhythmically builds Bond from 0 -> 100.
   */
  private tame(P: any, dt: number, t: number) {
    this.taming += dt;
    const maxStam = P.maxStamina ?? 100;
    P.stamina = Math.max(0, P.stamina - (TAME_COST / 100) * maxStam * dt);

    // Rhythmic Soothe input (L or F key tap) builds Bond 0 -> 100
    const sootheDown = P.keys?.has('KeyL') || P.keys?.has('KeyF');
    if (sootheDown && !this.sootheHeld) {
      this.tameBond = Math.min(100, this.tameBond + 22);
      this.world.toast(`Soothing... Bond ${Math.round(this.tameBond)} / 100`, '#ff9ab0');
    }
    this.sootheHeld = !!sootheDown;
    this.tameBond = Math.min(100, this.tameBond + (100 / TAME_TIME) * dt);

    this.yaw += Math.sin(t * 7.3) * 2.2 * dt; this.speed = 2.5 + Math.sin(t * 4.1) * 2.5; // rearing, spinning, lunging
    if (this.onGround && Math.sin(t * 5) > 0.95 && this.body.jumpT < 0) { this.vy = 4; this.onGround = false; this.body.jump(); }
    this.move(dt); this.body.animate(this.speed, dt, false, this.onGround);
    this.lean = 0.3; this.twist = 0; P.facing = this.yaw;
    this.seatRider(P, dt, t, Math.sin(t * 9) * 0.15);
    P.speed = 0; P.onGround = true; P.vel.set(0, 0, 0); P.updateCamera(dt);
    if (P.stamina <= 0) { // thrown off; it bolts
      this.taming = -1; this.letGo(P, 'thrown', dt, t); this.speed = 0; this.coast = false; this.fleeT = 4;
      this.world.toast('It threw you off! (press L/F rhythmically or eat stamina food)', '#e0a060');
    } else if (this.tameBond >= 100 || this.taming >= TAME_TIME) {
      this.taming = -1; this.wild = false; this.home = null; this.speed = 0; this.gait = 0; this.body.setTack(true); // saddled
      this.bond = Math.max(this.bond, 2.5);
      this.applyBond();
      this.world.toast(`Tamed! Bond established (${this.mountKey} to dismount, H whistles).`, '#8ae08a');
      this.world.onTamed?.(this);
    }
  }

  private turnToward(head: number, rate: number, dt: number) {
    let d = head - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += THREE.MathUtils.clamp(d, -rate * dt, rate * dt);
  }

  /**
   * Speed toward `want` at up to `rate` m/s², minding the way ahead (look): veer round what's in the way, brake for
   * what it can't get round. In the air it just carries on.
   * @param steer the rider's A / D (+1 right), so a veer goes the way the rider leans when it's a toss-up
   */
  private run(want: number, rate: number, dt: number, steer = 0) {
    this.veering = false;
    if (this.onGround && (want > 0.3 || this.speed > 0.3)) {
      const L = this.look(steer);
      this.yaw += L.turn * dt; this.veering = L.turn !== 0;
      want = Math.min(want, L.limit);
      if (this.speed > L.limit) rate = Math.max(rate, BRAKE);
    } else if (this.onGround && want < 0 && this.clearance(this.yaw + Math.PI, 3).d < 1.5) want = 0; // backing up: not off a drop or into deep water
    this.speed += THREE.MathUtils.clamp(want - this.speed, -rate * dt, rate * dt);
    this.move(dt);
  }

  /**
   * Look ahead for trees, rocks, walls, drops and deep water (farther the faster it goes).
   * @returns turn: rad/s to veer (+ = left) toward the clearest way; limit: the fastest it may go and still pull up in time
   */
  private look(steer: number) {
    const reach = THREE.MathUtils.clamp(4 + Math.abs(this.speed) * 0.7, 5, 16), ahead = this.clearance(this.yaw, reach);
    if (ahead.d >= reach) return { turn: 0, limit: Infinity };
    const limit = Math.sqrt(2 * BRAKE * Math.max(0, ahead.d - NOSE));
    // a rail it could jump (Space): no veering, and it only slows to a trot (then pulls up right at it: move())
    if (ahead.low) return { turn: 0, limit: ahead.d <= NOSE ? 0 : Math.max(limit, 7) };
    // veer toward the clearest ray, preferring small turns and the way the rider is already steering
    let best = 0, score = -Infinity;
    for (const a of RAYS) {
      const c = this.clearance(this.yaw + a, reach), sc = Math.min(c.d, reach) / reach - 0.12 * Math.abs(a) + (a * steer < 0 ? 0.15 : 0);
      if (sc > score) { score = sc; best = a; }
    }
    return { turn: Math.sign(best) * AVOID_TURN * (0.35 + (1 - ahead.d / reach)), limit };
  }

  /** How far (m) the way is clear along heading `h`, up to `reach` (beyond: clear). */
  private clearance(h: number, reach: number): Clear {
    const L = this.world.land, C = this.world.colliders, sx = Math.sin(h), sz = Math.cos(h), back = Math.round(DROP_RUN / LOOK_STEP);
    const hs = _hs; hs.length = 0; hs.push(L.heightAt(this.pos.x, this.pos.z)); // ground heights so far, one per LOOK_STEP
    // a cliff face is no way to go across either (only up is checked when it already stands on one, so it can get off)
    const onFace = L.normalAt(this.pos.x, this.pos.z, _n).y < STEEP;
    if (onFace && _n.x * sx + _n.z * sz < 0) return { d: 0, low: false }; // (move() won't take it up from here: turn)
    for (let d = LOOK_STEP; d <= reach; d += LOOK_STEP) { // (from right under its chest: a shelf into deep water)
      const x = this.pos.x + sx * d, z = this.pos.z + sz * d, g = L.heightAt(x, z), n = L.normalAt(x, z, _n);
      if (g < WADE) return { d: d - LOOK_STEP, low: false }; // deep water
      // a drop: the ground this far along is CLIFF lower than somewhere in the last DROP_RUN m. The edge is where the
      // highest of those is (at a sheer cliff the last step before it; on a steep slope its top), so it pulls up there
      let top = hs.length - 1;
      for (let i = Math.max(0, hs.length - back); i < hs.length; i++) if (hs[i] > hs[top]) top = i;
      if (g < hs[top] - CLIFF) return { d: top * LOOK_STEP, low: false };
      if (n.y < STEEP && (!onFace || n.x * sx + n.z * sz < 0)) return { d: d - LOOK_STEP, low: false }; // too steep (move() stops it going up)
      if (C?.inside && d >= 1.5) {
        if (C.inside(x, g + JUMPABLE, z, BODY)) return { d, low: false }; // trees, rocks, buildings
        if (C.inside(x, g + 0.4, z, BODY)) return { d, low: true };       // a rail or low wall
      }
      hs.push(g);
    }
    return { d: reach + 1, low: false };
  }

  /** Integrate position: terrain, slopes, deep water, jump arc, colliders. */
  private move(dt: number) {
    const L = this.world.land, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), x0 = this.pos.x, z0 = this.pos.z;
    const nx = this.pos.x + fx * this.speed * dt, nz = this.pos.z + fz * this.speed * dt;
    const nh = L.heightAt(nx, nz), n = L.normalAt(nx, nz, _n);
    const uphill = (nx - this.pos.x) * n.x + (nz - this.pos.z) * n.z < 0;
    if (nh < WADE && nh < L.heightAt(this.pos.x, this.pos.z)) this.speed *= 0.5; // horses won't swim: no deeper than wading depth
    else if (n.y < STEEP && uphill) this.speed *= 0.6; // too steep
    else { this.pos.x = nx; this.pos.z = nz; }
    const C = this.world.colliders; // its body: the middle, the chest and the rump each pushed clear (one circle round the middle let its head and hindquarters into walls)
    if (C) {
      C.resolve(this.pos, SPINE[0]);
      for (const d of SPINE_AT) { _hb.set(this.pos.x + fx * d, this.pos.y, this.pos.z + fz * d); C.resolve(_hb, SPINE[1]); this.pos.x = _hb.x - fx * d; this.pos.z = _hb.z - fz * d; }
    }
    const step = Math.abs(this.speed) * dt; // ran into something and got nowhere: pull up rather than run on the spot
    if (step > 1e-3 && Math.hypot(this.pos.x - x0, this.pos.z - z0) < step * 0.3) this.speed *= 0.5;
    const ground = Math.max(L.heightAt(this.pos.x, this.pos.z), WADE);
    if (!this.onGround) {
      this.vy -= 20 * dt; this.pos.y += this.vy * dt;
      if (this.pos.y <= ground) { this.pos.y = ground; this.vy = 0; this.onGround = true; }
    } else this.pos.y = ground; // (it stands on it: eased, it lagged half a metre into a hill climbed at a gallop)
    this.place(Math.min(1, dt * 10));
  }

  /**
   * The model at the horse's place, pitched along the ground under its front and hind hooves (level in the air): `k` of
   * the way there (eased while it moves; 1 snaps). Its hooves then reach the ground left and right (HorseBody.hooves).
   */
  private place(k = 1) {
    const m = this.body.model, L = this.world.land, sx = Math.sin(this.yaw), sz = Math.cos(this.yaw);
    m.position.copy(this.pos); m.rotation.y = this.yaw;
    const front = L.heightAt(this.pos.x + sx * AXLE[0], this.pos.z + sz * AXLE[0]), back = L.heightAt(this.pos.x - sx * AXLE[1], this.pos.z - sz * AXLE[1]);
    this.pitch += ((this.onGround ? -THREE.MathUtils.clamp(Math.atan2(front - back, AXLE[0] + AXLE[1]), -PITCH_MAX, PITCH_MAX) : 0) - this.pitch) * k;
    m.rotation.x = this.pitch;
  }
}

/** Another player's horse: follows a mounted remote rider (positions come from the network, not physics). */
export class RemoteHorse {
  body: HorseBody;
  private speed = 0;
  constructor(template: THREE.Object3D, scene: THREE.Scene) {
    this.body = new HorseBody(template); scene.add(this.body.model);
    this.body.onHoof = at => { if (FOOT.view && Math.hypot(at.x - FOOT.view.x, at.z - FOOT.view.z) < HOOF_HEARD) hoof(GROUND.at?.(at.x, at.z, at.y) ?? 'grass', Horse.gaitFor(this.speed), at); };
  }
  /** Put the horse under a rider whose feet are at `rider` (SEAT in the horse's model space), facing `yaw`, moving at `speed`. */
  update(rider: THREE.Vector3, yaw: number, speed: number, dt: number) {
    const m = this.body.model, c = Math.cos(yaw), s = Math.sin(yaw), o = SEAT;
    m.position.set(rider.x - (o.x * c + o.z * s), rider.y - o.y, rider.z - (-o.x * s + o.z * c));
    m.rotation.y = yaw; this.speed = speed;
    this.body.animate(speed, dt);
  }
  /**
   * A transition as other players see it (net/Net.js): the same keyed pose, timed from when the code changes, on a horse
   * standing under the seat point the network carries. Call before the rider's animation; {@link RemoteHorse.place} after it.
   * @param rider that player's model @param code Horse.netCode: 2.. a transition, 1 seated, 0 none @param dt s
   * @returns whether a transition is playing
   */
  saddle(rider: THREE.Object3D, code: number, dt: number) {
    if (code !== this.code) { this.code = code; this.t = 0; }
    const R = rider.userData.rig; this.on = code >= 2;
    if (!this.on) { if (R?.ride && code === 1 && !R.ride.out) R.ride = null; return false; }
    this.t += dt;
    const track = code === 8 ? T_BACK : code < 4 ? T_ON : code < 6 ? T_OFF : T_HOP, side = code === 8 || code % 2 === 0 ? 1 : -1;
    const k = Math.min(1, this.t / track.dur), S = R ? rideOf(R) : null;
    layRider(this.body, track, k, side, S, 0, 1, 0);
    if (S) { S.w = code < 4 ? Math.min(1, k / 0.2) : code < 6 || code === 8 ? Math.min(1, (1 - k) / 0.2) : 1; S.lean = S.twist = 0; }
    this.hipsAt.copy(_fxH); this.psi = _fxPsi;
    return true;
  }
  /** After the rider's animation: the body placed by its hips (see saddle). */
  place(rider: THREE.Object3D) {
    if (!this.on) return;
    const hp = rider.userData.rig?.bones?.hips?.position ?? RIDER_HIPS, c = Math.cos(this.psi), s = Math.sin(this.psi);
    rider.position.set(this.hipsAt.x - (hp.x * c + hp.z * s), this.hipsAt.y - hp.y, this.hipsAt.z - (-hp.x * s + hp.z * c));
    rider.rotation.y = this.psi - Math.PI / 2;
  }
  private code = 0; private t = 0; private on = false; private hipsAt = new THREE.Vector3(); private psi = 0;
  dispose() { this.body.model.removeFromParent(); }
}
