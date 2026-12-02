"""
Builds every human in Veilspire as rigged, animated glTF characters that share one skeleton and one
set of animation clips (so the game can drive any of them the same way):

  wanderer.glb   the player / other players — ronin in kimono + hakama, with swappable gear meshes
                 (Hat_kasa, Hat_jingasa, Hat_kabuto, Hachimaki, Topknot, Armor_do, Armor_oyoroi)
  hayame.glb     Master Hayame — elder swordmistress: white hair bun, grey kimono, long haori coat, katana at the hip
  farmer.glb     wide farmer's hat, short kimono with tied-back sleeves, rolled trousers, basket on the back
  merchant.glb   haori coat over kimono, topknot, coin pouch
  monk.glb       shaven head, full-length robe, prayer beads, wooden staff
  fisher.glb     headband, short jacket, rolled trousers, arm wraps

Run:  blender -b -P tools/blender/build_humans.py -- public/assets/characters [names...]
A new character: build its meshes on a rig made from BONES (or its own proportions with the same bone names and axes,
like rig_ronin.py) and call add_clips(rig) - every clip the game plays, with Walk / Run / Sprint retargeted from
motion capture (mocap.py) to that rig's legs; put the ground speeds it returns in LOCO in src/player/Player.js.
Materials named Skin / Hair / Cloak / Hakama are recoloured per character by the game.
Bones: every bone's local X is world +X (see lib.py); weapon_R (child of hand_R) points forward and the
game parents the sword to it; 'back' carries the sheath. Swing clips place their strike at the same
fractions of the clip as MOVES in src/player/Weapons.js.
"""
import sys, os, math
sys.path.insert(0, os.path.dirname(__file__))
import bpy
from mathutils import Matrix, Vector, Euler
import lib
import mocap, saymotion
from lib import Builder, mat

OUT = lib.out_dir('public/assets/characters')
PREVIEW = os.path.join(os.path.dirname(__file__), '..', '..', 'assets_src', 'previews'); os.makedirs(PREVIEW, exist_ok=True)

# ------------------------------------------------------------------ skeleton (shared by everyone)
UP, DOWN, FWD = (0, -1, 0), (0, 1, 0), (0, 0, -1)
BONES = [('hips', (0, 0, 0.93), (0, 0, 1.05), None, UP), ('spine', (0, 0, 1.05), (0, 0, 1.25), 'hips', UP),
         ('chest', (0, 0, 1.25), (0, 0, 1.44), 'spine', UP), ('neck', (0, 0, 1.44), (0, 0, 1.54), 'chest', UP),
         ('head', (0, 0, 1.54), (0, 0, 1.82), 'neck', UP), ('back', (0.04, 0.16, 1.42), (-0.2, 0.2, 1.12), 'chest', UP)]
for s, x in (('L', 1), ('R', -1)):
    BONES += [(f'shoulder_{s}', (0.05 * x, 0, 1.41), (0.19 * x, 0, 1.41), 'chest', UP),
              (f'upper_arm_{s}', (0.21 * x, 0, 1.41), (0.225 * x, 0, 1.15), f'shoulder_{s}', DOWN),
              (f'forearm_{s}', (0.225 * x, 0, 1.15), (0.235 * x, 0, 0.9), f'upper_arm_{s}', DOWN),
              (f'hand_{s}', (0.235 * x, 0, 0.9), (0.24 * x, 0, 0.8), f'forearm_{s}', DOWN),
              (f'thigh_{s}', (0.1 * x, 0, 0.93), (0.105 * x, 0, 0.52), 'hips', DOWN),
              (f'shin_{s}', (0.105 * x, 0, 0.52), (0.105 * x, 0.01, 0.1), f'thigh_{s}', DOWN),
              (f'foot_{s}', (0.105 * x, 0.01, 0.1), (0.105 * x, -0.13, 0.03), f'shin_{s}', FWD)]
BONES.append(('weapon_R', (-0.24, -0.01, 0.85), (-0.24, -0.25, 0.85), 'hand_R', FWD))

# ------------------------------------------------------------------ animation clips (shared)
REST = {'upper_arm_L': (0, 0, -8), 'upper_arm_R': (0, 0, 8), 'forearm_L': (-12, 0, 0), 'forearm_R': (-12, 0, 0)}
def P(base=None, **kw):
    d = dict(REST if base is None else base); d.update(kw)
    if 'loc' in d and not isinstance(d['loc'], tuple): d['loc'] = (0, d['loc'], 0)  # hips local Y = world up
    return d
def mirror(k):
    out = {}
    for n, v in k.items():
        if n.endswith('_L'): out[n[:-1] + 'R'] = (v[0], -v[1], -v[2])
        elif n.endswith('_R'): out[n[:-1] + 'L'] = (v[0], -v[1], -v[2])
        elif n != 'loc' and isinstance(v, tuple): out[n] = (v[0], -v[1], -v[2])
        else: out[n] = v
    return out

def L(up=0.0, fwd=0.0): return (0, up, fwd)  # hips offset: local Y = world up, local Z = forward
# the idle stance (Idle, and where a landing settles): wide, soft knees, arms hanging relaxed
STAND = dict(thigh_L=(-4, 0, -5), shin_L=(8, 0, 0), thigh_R=(-4, 0, 5), shin_R=(8, 0, 0), loc=-0.02,
             upper_arm_L=(4, 0, -10), upper_arm_R=(4, 0, 10), forearm_L=(-18, 0, 0), forearm_R=(-18, 0, 0))

def locomotion(rig, adduct=0.0):
    """Walk (32 frames) and Run (20 frames) cycles, four poses per step (contact, down, passing, up / flight).
    adduct (degrees) swings the thighs in under the body - the scanned Ronin stands with its feet wide apart, so
    without it every step would waddle. The game plays each cycle at speed / its measured ground speed (see
    ground_speed) so planted feet don't slide."""
    def C(name, frames): lib.clip(rig, name, frames, loc_bone='hips')
    def legs(tL, sL, tR, sR, fL=0, fR=0):
        return dict(thigh_L=(tL, 0, adduct), shin_L=(sL, 0, 0), foot_L=(fL, 0, 0), thigh_R=(tR, 0, -adduct), shin_R=(sR, 0, 0), foot_R=(fR, 0, 0))
    def arms(aL, aR, bend=18):  # arms swing opposite the legs, elbows soft
        return dict(upper_arm_L=(aL, 0, -8), forearm_L=(-bend - max(0, -aL) * 0.5, 0, 0), upper_arm_R=(aR, 0, 8), forearm_R=(-bend - max(0, -aR) * 0.5, 0, 0))
    # walk: right foot forward at frame 0; hips lowest just after contact, highest at passing; hips turn with the
    # forward leg and the chest counter-turns; a little forward lean
    W = [(0, P(**legs(18, 22, -26, 4, 12, -6), **arms(-20, 18), hips=(0, 6, 0), chest=(2, -8, 0), spine=(4, 0, 0), loc=-0.02)),        # contact
         (4, P(**legs(10, 34, -20, 18, 16, 0), **arms(-14, 12), hips=(0, 4, 0), chest=(2, -5, 0), spine=(5, 0, 0), loc=-0.04)),          # down
         (8, P(**legs(-18, 58, -4, 6, 10, 0), **arms(0, 0), hips=(0, 0, 0), chest=(2, 0, 0), spine=(4, 0, 0), loc=0.01)),                # passing
         (12, P(**legs(-28, 30, 12, 8, -4, 12), **arms(12, -12), hips=(0, -4, 0), chest=(2, 5, 0), spine=(4, 0, 0), loc=0.015))]         # up
    W += [(f + 16, mirror(p)) for f, p in W] + [(32, W[0][1])]
    C('Walk', W)
    # run: forward lean, contact under the hips, compression, strong push-off, flight with both feet off the ground
    R = [(0, P(**legs(34, 62, -40, 18, 10, -8), **arms(-50, 46, 70), hips=(0, 8, 0), chest=(4, -10, 0), spine=(16, 0, 0), head=(-12, 0, 0), loc=-0.03)),  # contact
         (2, P(**legs(24, 84, -24, 40, 14, 0), **arms(-38, 34, 72), hips=(0, 6, 0), chest=(4, -7, 0), spine=(17, 0, 0), head=(-12, 0, 0), loc=-0.07)),   # down
         (5, P(**legs(-48, 72, 20, 20, 0, 24), **arms(0, 0, 80), hips=(0, 0, 0), chest=(4, 0, 0), spine=(16, 0, 0), head=(-12, 0, 0), loc=0.0)),       # push-off
         (7, P(**legs(-54, 48, 32, 76, -6, 10), **arms(40, -44, 76), hips=(0, -6, 0), chest=(4, 8, 0), spine=(15, 0, 0), head=(-12, 0, 0), loc=0.05))]  # flight
    R += [(f + 10, mirror(p)) for f, p in R] + [(20, R[0][1])]
    C('Run', R)

def ground_speed(rig, clip):
    """Metres per second a planted foot travels backwards in this clip (30 fps) - the speed it is animated for."""
    sc = bpy.context.scene; rig.animation_data.action = bpy.data.actions[clip]
    a0, a1 = (int(v) for v in bpy.data.actions[clip].frame_range)
    feet = [rig.pose.bones['foot_L'], rig.pose.bones['foot_R']]
    def pos(f):
        sc.frame_set(f); return [(rig.matrix_world @ b.head).copy() for b in feet]
    track = [pos(f) for f in range(a0, a1 + 1)]
    ground = min(min(p[0].z, p[1].z) for p in track)
    speeds = []
    for prev, cur in zip(track, track[1:]):
        i = min(range(2), key=lambda j: cur[j].z)             # the lower foot...
        if cur[i].z < ground + 0.04 and prev[i].z < ground + 0.04:  # ...while it is actually planted
            speeds.append((cur[i].y - prev[i].y) * sc.render.fps)  # model faces -Y: a planted foot moves toward +Y
    return sum(speeds) / max(1, len(speeds))

def animate(rig, adduct=0.0):
    """The keyed clips (the Walk / Run here are the fallback when mocap.py has no take for them), keyed after the
    SayMotion reference clips (assets_src/animation_prompts.md): wide weight-bearing stances, hips that drop and
    drive into each strike, anticipation before and follow-through after every attack, two-handed grips that stay
    locked together."""
    def C(name, frames): lib.clip(rig, name, frames, loc_bone='hips')
    # ---- idle: grounded wide stance, soft knees, breathing, slow look left and right
    ST = STAND
    C('Idle', [(0, P(**ST)), (15, P(**ST, chest=(2, 0, 0), head=(-2, 12, 0))), (30, P(**{**ST, 'loc': -0.025}, chest=(-1, 0, 0))),
               (45, P(**ST, chest=(2, 0, 0), head=(-2, -12, 0))), (60, P(**ST))])
    locomotion(rig, adduct)
    # (the jump clips are in jumps(), keyed with planted feet like the dodges)
    # ---- hurt: recoil from a hit to the chest, stagger a step back, recover
    C('Hurt', [(0, P(**ST)),
               (3, P(spine=(-20, 8, 0), chest=(-10, 0, 0), head=(-22, 0, 0), upper_arm_L=(-30, 0, -35), upper_arm_R=(-30, 0, 35), forearm_L=(-40, 0, 0), forearm_R=(-40, 0, 0),
                     thigh_L=(14, 0, -4), shin_L=(12, 0, 0), thigh_R=(-6, 0, 4), loc=L(-0.04, -0.1))),
               (7, P(spine=(-8, 4, 0), head=(-8, 0, 0), thigh_L=(20, 0, -5), shin_L=(18, 0, 0), thigh_R=(-16, 0, 5), shin_R=(22, 0, 0), loc=L(-0.07, -0.14))),
               (14, P(**ST))])
    # ---- death: clutch the stomach, drop to the knees, fall forward face down and lie still
    clutch = dict(upper_arm_L=(-30, 0, -8), forearm_L=(-105, -30, 0), upper_arm_R=(-30, 0, 8), forearm_R=(-105, 30, 0))
    kneel = P(**clutch, thigh_L=(-95, 0, 0), shin_L=(95, 0, 0), thigh_R=(-20, 0, 0), shin_R=(115, 0, 0), spine=(25, 0, 0), head=(20, 0, 0), loc=-0.45)
    down = P(hips=(88, 0, 0), thigh_L=(-10, 0, 0), thigh_R=(-5, 0, 0), shin_L=(10, 0, 0), shin_R=(20, 0, 0), upper_arm_L=(-150, 0, -20), upper_arm_R=(-40, 0, 40),
             forearm_L=(-20, 0, 0), head=(-10, 20, 0), loc=-0.8)
    C('Death', [(0, P(**ST)), (8, P(**clutch, spine=(22, 0, 0), chest=(8, 0, 0), head=(14, 0, 0), thigh_L=(-10, 0, 0), shin_L=(20, 0, 0), loc=-0.08)), (18, kneel),
                (25, P(kneel, hips=(40, 0, 0), spine=(20, 0, 0), loc=-0.55)), (32, down), (40, down)])
    # ---- guard: low wide stance, right foot forward, sword held two-handed in front of the belly
    STANCE = dict(thigh_R=(-18, 0, 7), shin_R=(22, 0, 0), thigh_L=(14, 0, -7), shin_L=(20, 0, 0), foot_L=(-8, 0, 0))
    GUARD = dict(STANCE, upper_arm_R=(-38, 8, 10), forearm_R=(-50, 0, 0), hand_R=(42, 0, 0), upper_arm_L=(-42, 22, -18), forearm_L=(-58, 0, 0), spine=(8, 10, 0))
    C('Guard', [(0, P(**GUARD, loc=-0.07)), (20, P(**GUARD, chest=(3, 0, 0), loc=-0.08)), (40, P(**GUARD, chest=(-1, 0, 0), head=(0, 6, 0), loc=-0.07)),
                (60, P(**GUARD, loc=-0.07))])
    # ---- talk: hand to the chest, then an open explaining gesture, small nods
    t1 = P(**{**ST, 'upper_arm_R': (-20, 0, 4), 'forearm_R': (-112, -35, 0)}, hand_R=(0, 0, 10), head=(5, 0, 0))
    t2 = P(**{**ST, 'upper_arm_R': (-35, 0, 26), 'forearm_R': (-62, 22, 0)}, hand_R=(-10, 0, 30), head=(-3, 6, 0), chest=(0, -6, 0))
    C('Talk', [(0, P(**ST)), (12, t1), (26, t2), (38, P(t2, head=(6, 4, 0))), (50, t1), (60, P(**ST))])
    bow = P(spine=(35, 0, 0), chest=(10, 0, 0), head=(10, 0, 0), upper_arm_L=(-8, 0, -4), upper_arm_R=(-8, 0, 4), thigh_L=(-4, 0, 0), thigh_R=(-4, 0, 0), loc=-0.01)
    C('Bow', [(0, P(**ST)), (12, bow), (30, P(bow, spine=(38, 0, 0))), (45, P(**ST))])

    # ---- attacks: guard -> anticipation -> strike (lunging) -> follow-through -> settle -> guard.
    # (a, b) = strike window as a fraction of the clip, matching MOVES in src/player/Weapons.js.
    BACK = dict(thigh_R=(-8, 0, 7), shin_R=(10, 0, 0), thigh_L=(24, 0, -8), shin_L=(36, 0, 0))  # weight on the rear leg
    LUNGE = dict(thigh_R=(-52, 0, 8), shin_R=(56, 0, 0), thigh_L=(32, 0, -8), shin_L=(18, 0, 0), foot_R=(-10, 0, 0))
    MIDL = dict(thigh_R=(-32, 0, 8), shin_R=(36, 0, 0), thigh_L=(26, 0, -8), shin_L=(26, 0, 0))
    SW = {  # name: (a, b, wind-up arms/torso, mid-strike, follow-through, lunge depth)
        'SlashR': (0.28, 0.55, dict(upper_arm_R=(-82, 80, 0), forearm_R=(-32, 0, 0), hand_R=(60, 0, 0), spine=(4, -40, 0), chest=(0, -20, 0)),
                   dict(upper_arm_R=(-88, 0, 0), forearm_R=(-5, 0, 0), hand_R=(82, 0, 0), spine=(10, 0, 0)),
                   dict(upper_arm_R=(-80, -92, 0), forearm_R=(-8, 0, 0), hand_R=(80, 0, 0), spine=(12, 46, 0), chest=(0, 20, 0)), 1.0),
        'SlashL': (0.28, 0.55, dict(upper_arm_R=(-112, -72, 0), forearm_R=(-62, 0, 0), hand_R=(50, 0, 0), spine=(4, 42, 0), chest=(0, 18, 0)),
                   dict(upper_arm_R=(-96, 0, 0), forearm_R=(-10, 0, 0), hand_R=(78, 0, 0), spine=(10, 0, 0)),
                   dict(upper_arm_R=(-100, 96, 0), forearm_R=(-5, 0, 0), hand_R=(76, 0, 0), spine=(12, -46, 0), chest=(0, -20, 0)), 1.1),
        'Overhead': (0.36, 0.6, dict(upper_arm_R=(-175, 0, 8), forearm_R=(-46, 0, 0), hand_R=(20, 0, 0), spine=(-14, 0, 0), chest=(-6, 0, 0), head=(-8, 0, 0)),
                     dict(upper_arm_R=(-122, 0, 0), forearm_R=(-10, 0, 0), hand_R=(58, 0, 0), spine=(10, 0, 0)),
                     dict(upper_arm_R=(-50, 0, 0), forearm_R=(-4, 0, 0), hand_R=(74, 0, 0), spine=(30, 0, 0), chest=(10, 0, 0), head=(10, 0, 0)), 1.3),
        'Thrust': (0.3, 0.5, dict(upper_arm_R=(-20, 30, 15), forearm_R=(-112, 0, 0), hand_R=(10, 0, 0), spine=(0, -36, 0), chest=(0, -10, 0)),
                   dict(upper_arm_R=(-62, 10, 0), forearm_R=(-58, 0, 0), hand_R=(50, 0, 0), spine=(8, -8, 0)),
                   dict(upper_arm_R=(-88, 0, 0), forearm_R=(-2, 0, 0), hand_R=(88, 0, 0), spine=(18, 18, 0), chest=(8, 8, 0)), 1.5),
        'Spin': (0.25, 0.7, dict(upper_arm_R=(-80, 60, 0), forearm_R=(-6, 0, 0), hand_R=(84, 0, 0), spine=(4, -30, 0)),
                 dict(upper_arm_R=(-84, 0, 0), forearm_R=(-4, 0, 0), hand_R=(84, 0, 0), spine=(6, 0, 0)),
                 dict(upper_arm_R=(-80, -40, 0), forearm_R=(-6, 0, 0), hand_R=(84, 0, 0), spine=(4, 25, 0)), 0.6),
        'Dash': (0.3, 0.62, dict(upper_arm_R=(-40, -62, 0), forearm_R=(-82, 0, 0), hand_R=(40, 0, 0), spine=(26, 30, 0), chest=(4, 10, 0)),
                 dict(upper_arm_R=(-86, 0, 0), forearm_R=(-6, 0, 0), hand_R=(80, 0, 0), spine=(22, 0, 0)),
                 dict(upper_arm_R=(-80, 96, 0), forearm_R=(-5, 0, 0), hand_R=(80, 0, 0), spine=(16, -42, 0), chest=(0, -18, 0)), 1.6),
    }
    def one(k): return {**k, 'upper_arm_L': (18, 0, -34), 'forearm_L': (-32, 0, 0)}
    def two(k):
        k = dict(k); x, y, z = k.get('upper_arm_R', (0, 0, 0))
        k['upper_arm_L'] = (x, y + 26, -z); k['forearm_L'] = k.get('forearm_R', (-10, 0, 0)); k['hand_L'] = k.get('hand_R', (0, 0, 0))
        return k
    def pose(legs, arms, **kw): return P(**{**legs, **arms, **kw})
    k = lambda f: round(30 * f)
    GA = {n: v for n, v in GUARD.items() if n.split('_')[0] in ('upper', 'forearm', 'hand') and n.endswith('_R')}
    for name, (a, b, wind, mid, follow, depth) in SW.items():
        for suffix, fx in (('', one), ('2H', two)):
            g0 = pose(STANCE, fx(GA) if suffix else {**GA, 'upper_arm_L': GUARD['upper_arm_L'], 'forearm_L': GUARD['forearm_L']}, spine=(8, 10, 0), loc=-0.07)
            if name == 'Spin':
                frames = [(0, g0), (k(a), pose(MIDL, fx(wind), loc=L(-0.1, 0)))]
                frames += [(round(k(a) + (k(b) - k(a)) * i / 6), pose(MIDL, fx(wind if i < 3 else mid if i < 5 else follow), hips=(0, 60 * i, 0), loc=L(-0.12, 0.03)))
                           for i in range(1, 7)]
                frames += [(k(b) + 3, pose(MIDL, fx(follow), hips=(0, 360, 0), loc=L(-0.1, 0.03))), (30, P(g0, hips=(0, 360, 0)))]
            else:
                dz, dy = 0.1 * depth, -0.1 - 0.05 * depth
                legs = {**LUNGE, 'thigh_L': (-55, 0, -8), 'shin_L': (60, 0, 0), 'thigh_R': (40, 0, 8), 'shin_R': (26, 0, 0)} if name == 'Dash' else LUNGE
                frames = [(0, g0),
                          (max(2, k(a) - 3), pose(BACK, fx(wind), loc=L(-0.1, -0.05))),       # anticipation: weight back, coiled
                          (k(a), pose(BACK, fx(wind), loc=L(-0.11, -0.04))),
                          (k((a + b) / 2), pose(MIDL, fx(mid), loc=L(dy * 0.8, dz * 0.6))),  # the cut, driving forward
                          (k(b), pose(legs, fx(follow), loc=L(dy, dz))),                       # full extension, deep lunge
                          (min(27, k(b) + 5), pose(legs, fx(follow), loc=L(dy * 0.95, dz))),  # hold the finish
                          (30, g0)]
            C(name + suffix, frames)

# ------------------------------------------------------------------ dodges: hand-keyed, feet planted by IK
# (no take in the CMU set fits a half-second combat roll or a hop to the side). Keys follow the bone conventions of
# the clips above; keyed() eases between them and builds every frame so feet and ground contact are exact.
BODY = {'hips': 0.12, 'spine': 0.13, 'chest': 0.14, 'neck': 0.06, 'head': 0.12, 'shoulder': 0.07, 'upper': 0.06, 'forearm': 0.05,
        'hand': 0.05, 'thigh': 0.08, 'shin': 0.06, 'foot': 0.05}  # radius (m) swept along each bone: where a tumbling body touches

def _ease(keys, f):
    """Clamped cubic through [(frame, value)]: smooth, and never overshoots a key that is a peak or a dip."""
    if f <= keys[0][0]: return keys[0][1]
    if f >= keys[-1][0]: return keys[-1][1]
    k = next(i for i in range(len(keys) - 1) if keys[i + 1][0] >= f)
    def slope(i):
        if i == 0 or i == len(keys) - 1: return 0.0
        (t0, v0), (t1, v1), (t2, v2) = keys[i - 1:i + 2]
        return 0.0 if (v1 - v0) * (v2 - v1) <= 0 else (v2 - v0) / (t2 - t0)
    (t0, v0), (t1, v1) = keys[k], keys[k + 1]
    h = t1 - t0; u = (f - t0) / h
    return (2 * u ** 3 - 3 * u ** 2 + 1) * v0 + (u ** 3 - 2 * u ** 2 + u) * h * slope(k) + (-2 * u ** 3 + 3 * u ** 2) * v1 + (u ** 3 - u ** 2) * h * slope(k + 1)

def keyed(rig, name, keys, spin=(), tilt=0.0, pivot=(0.0, 0.0, 0.0), ground=(), feet=None):
    """A hand-keyed clip built frame by frame.
      keys   [(frame, P(...))]: Euler degrees per bone and the hips offset 'loc', eased between keys (_ease);
      spin   [(frame, degrees)]: the whole body tumbles about the hips' X axis tilted `tilt` degrees about the forward
             axis (a roll over one shoulder), turning round the tucked body's centre of mass `pivot` (metres from the
             hips: sideways, up, forward) instead of the hip joint;
      ground frames on which the body lies on the ground: the hips move up or down until its lowest point touches;
      feet   f(frame) -> {'L' / 'R': (out, forward, up, heel)}: ankle offsets from the rest pose (out = away from the
             body's centre line), the sole flat or raised on its ball by `heel` degrees, planted with two-bone IK."""
    tg = mocap.Target(rig)
    bones = [n for n in tg.order if n in mocap.MAP]
    chan = {b: [(f, P_.get(b, (0, 0, 0))) for f, P_ in keys] for b in bones + ['loc']}
    rest_h = tg.rest['hips'].to_3x3()
    ax = Matrix.Rotation(math.radians(tilt), 3, 'Z') @ Vector((1, 0, 0))
    c = Vector(pivot)  # (in the hips bone's frame: x sideways, y up, z forward)
    B = rig.data.bones
    lengths = {n: (B[n].tail_local - B[n].head_local).length for n in bones}
    poses = []
    for f in range(keys[-1][0] + 1):
        ev = {b: [_ease([(t, v[i]) for t, v in chan[b]], f) for i in range(3)] for b in bones + ['loc']}
        loc = {b: Euler([math.radians(a) for a in ev[b]]).to_matrix() for b in bones}
        off = Vector(ev['loc'])
        if spin:
            R = Matrix.Rotation(math.radians(_ease(list(spin), f)), 3, ax)
            loc['hips'] = R @ loc['hips']; off += c - R @ c
        w = tg.world(loc)
        hips = tg.rest['hips'].translation + rest_h @ off
        plant = (feet(f) if feet else None) or {}
        for s, (out, fwd, up, heel) in plant.items():  # planted feet: flat (or on the ball), pointing forward
            w[f'foot_{s}'] = Matrix.Rotation(math.radians(heel), 3, 'X') @ tg.rest[f'foot_{s}'].to_3x3()
        pose = tg.fk(w, hips)
        if f in ground:  # lowest point of the body volume on the ground
            low = min(min((pose[n] @ Vector((0, lengths[n] * t, 0))).z for t in (0, 0.5, 1)) - BODY[n.split('_')[0]] for n in bones)
            hips = hips - Vector((0, 0, low)); pose = tg.fk(w, hips)
        for s, (out, fwd, up, heel) in plant.items():
            ball = tg.rest[f'foot_{s}'] @ tg.contact[s]['ball']  # the ball of the foot, on the ground at rest
            ball = ball + Vector((out if s == 'L' else -out, -fwd, up))
            ankle = ball - w[f'foot_{s}'] @ tg.contact[s]['ball']  # (contact points are in the foot bone's frame)
            mocap._ik(tg, w, pose, s, ankle); pose = tg.fk(w, hips)
        poses.append(pose)
    tg.key(name, poses)

def dodges(rig):
    """Roll (0.5 s), SidestepR / SidestepL (0.34 s) and Backflip (0.45 s): the lengths of Combat.js DODGE; the game
    plays them by the dodge's progress and moves the character itself (sidesteps and backflips as a physics hop)."""
    # ---- roll over the right shoulder: dive low with the arms reaching, chin tucked, over the shoulder and diagonally
    # across the back in a tight tuck, feet land under the hips in a squat and the body rises into a ready stance
    TUCK = dict(spine=(45, 0, 0), chest=(25, 0, 0), head=(45, 0, 0), thigh_L=(-112, 0, -6), thigh_R=(-112, 0, 6), shin_L=(130, 0, 0), shin_R=(130, 0, 0),
                foot_L=(20, 0, 0), foot_R=(20, 0, 0), upper_arm_L=(-50, 0, -20), forearm_L=(-100, 0, 0), upper_arm_R=(-40, 0, 25), forearm_R=(-90, 0, 0))
    READY = dict(spine=(8, 0, 0), thigh_L=(-22, 0, -5), shin_L=(25, 0, 0), thigh_R=(8, 0, 5), shin_R=(18, 0, 0),
                 upper_arm_L=(-20, 0, -12), forearm_L=(-30, 0, 0), upper_arm_R=(-25, 0, 12), forearm_R=(-35, 0, 0))
    keyed(rig, 'Roll', [
        (0, P(spine=(22, 0, 0), chest=(10, 0, 0), head=(15, 0, 0), thigh_L=(-55, 0, -4), shin_L=(75, 0, 0), thigh_R=(5, 0, 4), shin_R=(40, 0, 0),
              upper_arm_L=(-70, 0, -12), forearm_L=(-15, 0, 0), upper_arm_R=(-80, 0, 12), forearm_R=(-15, 0, 0), loc=-0.3)),
        (2, P(spine=(35, 0, 0), chest=(15, 0, 0), head=(40, 0, 0), thigh_L=(-75, 0, -4), shin_L=(95, 0, 0), thigh_R=(-30, 0, 4), shin_R=(70, 0, 0),
              foot_L=(10, 0, 0), foot_R=(30, 0, 0), upper_arm_L=(-95, 0, -15), forearm_L=(-25, 0, 0), upper_arm_R=(-100, 0, 15), forearm_R=(-30, 0, 0), loc=-0.45)),
        (4, P(**TUCK)), (6, P(**TUCK)), (8, P(**TUCK)),
        (9, P(**{**TUCK, 'thigh_L': (-100, 0, -6), 'thigh_R': (-100, 0, 6), 'shin_L': (125, 0, 0), 'shin_R': (125, 0, 0), 'upper_arm_L': (-70, 0, -15), 'forearm_L': (-40, 0, 0),
                 'upper_arm_R': (-70, 0, 15), 'forearm_R': (-40, 0, 0), 'head': (25, 0, 0), 'spine': (35, 0, 0)})),
        (10, P(spine=(25, 0, 0), chest=(10, 0, 0), head=(5, 0, 0), thigh_L=(-105, 0, -8), shin_L=(130, 0, 0), thigh_R=(-105, 0, 8), shin_R=(130, 0, 0),
               upper_arm_L=(-75, 0, -15), forearm_L=(-20, 0, 0), upper_arm_R=(-75, 0, 15), forearm_R=(-20, 0, 0), loc=-0.5)),
        (12, P(spine=(20, 0, 0), chest=(6, 0, 0), thigh_L=(-80, 0, -6), shin_L=(100, 0, 0), thigh_R=(-60, 0, 6), shin_R=(90, 0, 0),
               upper_arm_L=(-55, 0, -15), forearm_L=(-25, 0, 0), upper_arm_R=(-55, 0, 15), forearm_R=(-30, 0, 0), loc=-0.35)),
        (15, P(**READY, loc=-0.1))],
        spin=[(0, 30), (1, 50), (2, 80), (4, 150), (6, 215), (8, 280), (9, 315), (10, 345), (11, 365), (12, 372), (13, 370), (15, 364)],
        tilt=-20, pivot=(0, 0.15, 0.12), ground=range(2, 10),
        feet=lambda f: {0: {'L': (0, 0.3, 0, 0), 'R': (0, -0.35, 0, 35)}, 1: {'L': (0, 0.25, 0, 20), 'R': (0, -0.38, 0, 55)},
                        10: {'L': (0, 0.3, 0, 0), 'R': (0, 0.15, 0, 0)}, 11: {'L': (0, 0.2, 0, 0), 'R': (0, 0.05, 0, 0)},
                        12: {'L': (0, 0.1, 0, 0), 'R': (0, -0.05, 0, 10)}, 13: {'L': (0, 0.02, 0, 0), 'R': (0, -0.12, 0, 15)},
                        14: {'L': (0, -0.03, 0, 0), 'R': (0, -0.17, 0, 12)}, 15: {'L': (0, -0.06, 0, 0), 'R': (0, -0.2, 0, 10)}}.get(f))
    # ---- sidestep to the right (the game leans the body into it and makes the hop): the left leg drives off from a
    # crouch while the right reaches out, both gather under the body in the air, the right foot lands first and the
    # knees soak up the landing into a guard stance; arms out for balance. The left sidestep is its mirror image.
    side = [
        (0, P(spine=(10, 0, 0), chest=(0, 0, -8), head=(0, 0, -8), thigh_L=(-30, 0, -12), shin_L=(55, 0, 0), thigh_R=(-35, 0, 10), shin_R=(55, 0, 0),
              upper_arm_L=(-20, 0, -35), forearm_L=(-30, 0, 0), upper_arm_R=(-35, 0, 30), forearm_R=(-45, 0, 0), loc=-0.14)),
        (1, P(spine=(8, 0, 0), chest=(0, 0, -8), head=(0, 0, -8), thigh_L=(-12, 0, -22), shin_L=(15, 0, 0), foot_L=(30, 0, 0), thigh_R=(-45, 0, 25), shin_R=(75, 0, 0),
              upper_arm_L=(-22, 0, -45), forearm_L=(-25, 0, 0), upper_arm_R=(-38, 0, 38), forearm_R=(-42, 0, 0), loc=-0.06)),
        (2, P(spine=(6, 0, 0), chest=(0, 0, -6), head=(0, 0, -8), thigh_L=(-10, 0, -25), shin_L=(8, 0, 0), foot_L=(40, 0, 0), thigh_R=(-50, 0, 25), shin_R=(80, 0, 0), foot_R=(10, 0, 0),
              upper_arm_L=(-25, 0, -52), forearm_L=(-25, 0, 0), upper_arm_R=(-40, 0, 42), forearm_R=(-40, 0, 0), loc=0.0)),
        (4, P(spine=(10, 0, 0), chest=(0, 0, -4), head=(0, 0, -6), thigh_L=(-48, 0, -8), shin_L=(88, 0, 0), foot_L=(25, 0, 0), thigh_R=(-52, 0, 18), shin_R=(88, 0, 0), foot_R=(15, 0, 0),
              upper_arm_L=(-25, 0, -45), forearm_L=(-30, 0, 0), upper_arm_R=(-40, 0, 35), forearm_R=(-45, 0, 0), loc=0.02)),
        (6, P(spine=(8, 0, 0), chest=(0, 0, -2), head=(0, 0, -4), thigh_L=(-40, 0, -5), shin_L=(75, 0, 0), foot_L=(15, 0, 0), thigh_R=(-22, 0, 24), shin_R=(28, 0, 0), foot_R=(5, 0, 0),
              upper_arm_L=(-22, 0, -38), forearm_L=(-30, 0, 0), upper_arm_R=(-40, 0, 30), forearm_R=(-45, 0, 0), loc=0.0)),
        (8, P(spine=(10, 0, 0), thigh_L=(-35, 0, 0), shin_L=(60, 0, 0), foot_L=(10, 0, 0), thigh_R=(-25, 0, 15), shin_R=(40, 0, 0),
              upper_arm_L=(-22, 0, -30), forearm_L=(-35, 0, 0), upper_arm_R=(-38, 0, 22), forearm_R=(-48, 0, 0), loc=-0.1)),
        (9, P(spine=(12, 0, 0), thigh_L=(-35, 0, -4), shin_L=(55, 0, 0), thigh_R=(-35, 0, 8), shin_R=(55, 0, 0),
              upper_arm_L=(-22, 0, -22), forearm_L=(-38, 0, 0), upper_arm_R=(-38, 8, 15), forearm_R=(-50, 0, 0), loc=-0.17)),
        (10, P(spine=(8, 10, 0), thigh_L=(14, 0, -7), shin_L=(20, 0, 0), thigh_R=(-18, 0, 7), shin_R=(22, 0, 0),
               upper_arm_L=(-20, 0, -15), forearm_L=(-40, 0, 0), upper_arm_R=(-38, 8, 10), forearm_R=(-50, 0, 0), loc=-0.1))]
    side_feet = {0: {'L': (0.05, 0, 0, 15), 'R': (0.0, 0.05, 0, 25)}, 8: {'R': (0.25, 0, 0, 0)}, 9: {'L': (-0.1, -0.05, 0, 0), 'R': (0.15, 0.02, 0, 0)},
                 10: {'L': (0.05, -0.1, 0, 0), 'R': (0.05, 0.08, 0, 0)}}
    keyed(rig, 'SidestepR', side, feet=side_feet.get)
    flip = {f: {('R' if s == 'L' else 'L'): v for s, v in d.items()} for f, d in side_feet.items()}
    keyed(rig, 'SidestepL', [(f, mirror(k)) for f, k in side], feet=flip.get)
    # ---- backflip: arms swing up and the body extends off the toes, the knees drive up into a tuck (hands to the
    # shins) as the body turns over backwards round its centre of mass, the head comes forward to spot the ground,
    # the legs open and reach down, and the knees and hips soak up the landing with the arms out in front
    FTUCK = dict(spine=(30, 0, 0), chest=(15, 0, 0), thigh_L=(-115, 0, -8), thigh_R=(-115, 0, 8), shin_L=(130, 0, 0), shin_R=(130, 0, 0),
                 foot_L=(25, 0, 0), foot_R=(25, 0, 0), upper_arm_L=(-60, 0, -10), forearm_L=(-80, 0, 0), upper_arm_R=(-60, 0, 10), forearm_R=(-80, 0, 0))
    keyed(rig, 'Backflip', [
        (0, P(spine=(-8, 0, 0), chest=(-5, 0, 0), head=(-15, 0, 0), foot_L=(30, 0, 0), foot_R=(30, 0, 0), shin_L=(5, 0, 0), shin_R=(5, 0, 0),
              upper_arm_L=(-165, 0, -15), forearm_L=(-10, 0, 0), upper_arm_R=(-165, 0, 15), forearm_R=(-10, 0, 0))),
        (2, P(spine=(-5, 0, 0), head=(-30, 0, 0), thigh_L=(-50, 0, -4), thigh_R=(-50, 0, 4), shin_L=(70, 0, 0), shin_R=(70, 0, 0), foot_L=(20, 0, 0), foot_R=(20, 0, 0),
              upper_arm_L=(-175, 0, -15), forearm_L=(-5, 0, 0), upper_arm_R=(-175, 0, 15), forearm_R=(-5, 0, 0))),
        (4, P(**FTUCK, head=(5, 0, 0))), (6, P(**FTUCK, head=(15, 0, 0))), (8, P(**FTUCK, head=(35, 0, 0))),
        (10, P(spine=(15, 0, 0), head=(25, 0, 0), thigh_L=(-65, 0, -6), thigh_R=(-65, 0, 6), shin_L=(70, 0, 0), shin_R=(70, 0, 0), foot_L=(10, 0, 0), foot_R=(10, 0, 0),
               upper_arm_L=(-70, 0, -40), forearm_L=(-20, 0, 0), upper_arm_R=(-70, 0, 40), forearm_R=(-20, 0, 0))),
        (12, P(spine=(20, 0, 0), head=(10, 0, 0), thigh_L=(-35, 0, -5), thigh_R=(-35, 0, 5), shin_L=(40, 0, 0), shin_R=(40, 0, 0),
               upper_arm_L=(-85, 0, -20), forearm_L=(-15, 0, 0), upper_arm_R=(-85, 0, 20), forearm_R=(-15, 0, 0), loc=-0.05)),
        (13, P(spine=(25, 0, 0), head=(0, 0, 0), thigh_L=(-60, 0, -5), thigh_R=(-60, 0, 5), shin_L=(80, 0, 0), shin_R=(80, 0, 0),
               upper_arm_L=(-60, 0, -20), forearm_L=(-25, 0, 0), upper_arm_R=(-60, 0, 20), forearm_R=(-25, 0, 0), loc=-0.25)),
        (14, P(spine=(15, 0, 0), thigh_L=(-35, 0, -5), thigh_R=(-35, 0, 5), shin_L=(50, 0, 0), shin_R=(50, 0, 0),
               upper_arm_L=(-40, 0, -15), forearm_L=(-30, 0, 0), upper_arm_R=(-40, 0, 15), forearm_R=(-30, 0, 0), loc=-0.14))],
        spin=[(0, -5), (2, -45), (4, -120), (6, -200), (8, -270), (10, -320), (12, -345), (13, -350), (14, -357)],
        pivot=(0, 0.15, 0.1),
        feet=lambda f: {0: {'L': (0, 0, 0, 30), 'R': (0, 0, 0, 30)}, 13: {'L': (0, -0.08, 0, 0), 'R': (0, -0.08, 0, 0)},
                        14: {'L': (0, 0.04, 0, 0), 'R': (0, 0.04, 0, 0)}}.get(f))

# ------------------------------------------------------------------ jumps: hand-keyed, played by vertical speed
# The game's jump leaves the ground on the frame Space is pressed (Player.update sets the take-off speed at once), so
# there is no moment for a crouch before it: the clips start at toe-off. No CMU take is used - the walk / run takes
# have no jump, and a captured one would bring a crouch and a ground-contact time the game does not have.
def jumps(rig, adduct=0.0):
    """JumpUp (toe-off to the top of the jump), JumpFall (the top to touching down), their running versions JumpRunUp /
    JumpRunFall (a stride leap off the left foot, leaning into the run, coming down on the right heel like the first
    frame of the stride loops) and JumpLand (0.4 s: the knees and hips soak up the landing, then stand). The game
    (src/player/Player.js) plays the air clips by vertical speed - JumpUp from the take-off speed down to 0, JumpFall
    from 0 to that speed falling, held there on a longer drop - so they fit any jump height, and JumpLand over its own
    length after touchdown, weighted by how hard the landing was. 12 frames each, so the clips' poses sit at the same
    fractions as the keys here. Jump (the top of the jump, held) stays for models and code that know only one airborne
    clip. adduct: as for locomotion(), brings a wide-legged rig's knees in under the body in the air."""
    def C(name, frames): lib.clip(rig, name, frames, loc_bone='hips')
    # where Idle stands the balls of the feet, as keyed() foot offsets: the jump leaves from and lands back in that
    # stance, so blending from and to Idle doesn't slide the feet
    tg = mocap.Target(rig)
    rig.animation_data.action = bpy.data.actions['Idle']; bpy.context.scene.frame_set(0)
    stand = {}
    for s, x in (('L', 1), ('R', -1)):
        d = rig.pose.bones[f'foot_{s}'].matrix @ tg.contact[s]['ball'] - tg.rest[f'foot_{s}'] @ tg.contact[s]['ball']
        stand[s] = (d.x * x, -d.y)
    def planted(heel=0, fwd=None):  # feet on the ground at the stance (fwd: {side: metres forward}), heels raised `heel` deg
        return {s: (stand[s][0], stand[s][1] + (fwd or {}).get(s, 0), 0, heel) for s in (fwd or 'LR')}
    def lg(tL, sL, fL, tR, sR, fR):  # thigh / shin / foot pitch per leg; knees a little apart (4 deg past the adduction)
        return dict(thigh_L=(tL, 0, adduct - 4), shin_L=(sL, 0, 0), foot_L=(fL, 0, 0), thigh_R=(tR, 0, 4 - adduct), shin_R=(sR, 0, 0), foot_R=(fR, 0, 0))
    def ar(xL, oL, eL, xR, oR, eR):  # per arm: pitch (- forward / up), then out to the side (abduction), elbow bend (-)
        # (Euler XYZ: the pitch turns the arm first, so the further it points forward the less `out` spreads it - arms
        # out for balance keep the pitch small; overhead (past -90) a negative `out` opens them into a V)
        return dict(upper_arm_L=(xL, 0, -oL), forearm_L=(eL, 0, 0), upper_arm_R=(xR, 0, oR), forearm_R=(eR, 0, 0))

    # ---- standing jump, off both feet. Toe-off: the body extended up onto the balls of the feet (hips above standing
    # height), ankles pointed, both arms swung up overhead - the swing that helps the push. Rising: the knees tuck up
    # toward the chest (the left higher than the right) and the trunk tips slightly forward over them while the arms
    # come down in front and open out. Top: the hang, knees high, arms out to the sides for balance
    apex = P(**lg(-84, 108, 14, -66, 92, 12), **ar(-35, 62, -30, -38, 64, -32), spine=(10, 0, 0), chest=(4, 0, 0), loc=0.05)
    keyed(rig, 'JumpUp', [
        (0, P(**lg(2, 6, 40, 2, 6, 40), **ar(-155, -10, -14, -158, -12, -12), spine=(3, 0, 0), chest=(-4, 0, 0), head=(-8, 0, 0), loc=0.07)),
        (1, P(**lg(0, 8, 40, 0, 8, 40), **ar(-165, -14, -12, -167, -14, -10), spine=(3, 0, 0), chest=(-3, 0, 0), head=(-6, 0, 0), loc=0.07)),
        (3, P(**lg(-38, 58, 26, -28, 46, 24), **ar(-150, -8, -20, -152, -8, -18), spine=(6, 0, 0), head=(-4, 0, 0), loc=0.07)),
        (6, P(**lg(-66, 92, 18, -52, 78, 16), **ar(-105, 22, -30, -108, 22, -28), spine=(9, 0, 0), chest=(3, 0, 0), head=(-2, 0, 0), loc=0.06)),
        (9, P(**lg(-80, 104, 15, -62, 88, 13), **ar(-55, 50, -32, -58, 52, -32), spine=(10, 0, 0), chest=(4, 0, 0), loc=0.05)),
        (12, apex)],
        feet=lambda f: planted(heel=42) if f == 0 else None)
    # falling: the legs open out of the tuck and reach down for the ground, toes a little pointed (the balls land
    # first), arms wide for balance, the head tipping down to spot the landing; the hips sink so the feet are at the
    # ground as the game's body touches down
    touch = P(**lg(-20, 24, 6, -17, 22, 6), **ar(-40, 48, -38, -42, 48, -38), spine=(8, 0, 0), head=(10, 0, 0), loc=-0.02)
    keyed(rig, 'JumpFall', [
        (0, apex),
        (3, P(**lg(-74, 96, 12, -60, 82, 10), **ar(-30, 68, -28, -32, 70, -28), spine=(9, 0, 0), chest=(3, 0, 0), head=(4, 0, 0), loc=0.05)),
        (6, P(**lg(-52, 66, 10, -44, 56, 9), **ar(-28, 72, -25, -30, 72, -25), spine=(8, 0, 0), chest=(2, 0, 0), head=(8, 0, 0), loc=0.04)),
        (9, P(**lg(-30, 38, 8, -26, 34, 8), **ar(-32, 64, -30, -34, 64, -30), spine=(8, 0, 0), head=(10, 0, 0), loc=0.01)),
        (12, touch)])
    # landing: balls of the feet, then heels down; the hips drop and sit back, the knees bend to ~90 degrees at the
    # deepest (0.1 s after contact), the trunk leans forward over the feet to keep the weight above them and the arms
    # swing forward as a counterweight; then the legs push back up into the idle stance
    keyed(rig, 'JumpLand', [
        (0, touch),
        (1, P(**lg(-34, 44, 0, -32, 42, 0), **ar(-48, 40, -42, -50, 40, -42), spine=(14, 0, 0), chest=(2, 0, 0), head=(6, 0, 0), loc=L(-0.1, -0.02))),
        (3, P(**lg(-70, 90, 0, -68, 88, 0), **ar(-60, 28, -50, -62, 28, -50), spine=(26, 0, 0), chest=(8, 0, 0), head=(-12, 0, 0), loc=L(-0.24, -0.07))),
        (5, P(**lg(-64, 82, 0, -62, 80, 0), **ar(-52, 26, -46, -54, 26, -46), spine=(23, 0, 0), chest=(6, 0, 0), head=(-10, 0, 0), loc=L(-0.2, -0.06))),
        (8, P(**lg(-30, 40, 0, -28, 38, 0), **ar(-22, 18, -30, -23, 18, -30), spine=(12, 0, 0), chest=(2, 0, 0), head=(-4, 0, 0), loc=L(-0.08, -0.03))),
        (12, P(**STAND))],
        feet=lambda f: planted(heel=10 if f == 0 else 0))

    # ---- running jump: a stride leap. Toe-off from the left foot behind the body, the right knee driven up and
    # forward, the opposite (left) arm forward and the right back, the trunk leaning into the run as in Run. In the air
    # the trailing left leg stays back, knee bent, while the arms open out for balance; coming down, the right leg
    # reaches ahead for a heel strike and the left folds behind, the arms back in the run's swing: the pose of the
    # stride loops' first frame, so the run carries straight on from the landing
    lean = dict(spine=(13, 0, 0), chest=(2, 0, 0), head=(-11, 0, 0))
    run_apex = P(**lg(0, 80, 20, -62, 66, 8), **ar(-30, 62, -35, -15, 64, -35), **lean, loc=0.05)
    keyed(rig, 'JumpRunUp', [
        (0, P(**lg(22, 8, 40, -72, 92, 12), **ar(-75, 10, -70, 40, 14, -45), **lean, loc=0.05)),
        (3, P(**lg(28, 40, 35, -76, 88, 10), **ar(-80, 15, -65, 35, 20, -45), **lean, loc=0.05)),
        (6, P(**lg(24, 60, 28, -72, 80, 10), **ar(-60, 35, -55, 15, 45, -40), **lean, loc=0.05)),
        (9, P(**lg(14, 75, 24, -66, 72, 8), **ar(-40, 55, -40, -5, 60, -35), **lean, loc=0.05)),
        (12, run_apex)],
        feet=lambda f: planted(heel=50, fwd={'L': -0.3}) if f == 0 else None)
    keyed(rig, 'JumpRunFall', [
        (0, run_apex),
        (4, P(**lg(-6, 80, 20, -55, 48, 4), **ar(-30, 62, -38, -10, 60, -38), **lean, loc=0.04)),
        (8, P(**lg(6, 75, 22, -46, 28, 0), **ar(-40, 40, -50, 10, 38, -45), **lean, loc=0.0)),
        (12, P(**lg(24, 68, 20, -38, 16, -8), **ar(-48, 16, -70, 40, 16, -60), spine=(15, 0, 0), chest=(2, 0, 0), head=(-12, 0, 0), loc=-0.08))])
    C('Jump', [(0, apex), (20, apex)])

def thigh_splay(rig):
    """Degrees the rig's thighs point outward from straight down in its rest pose (average of both sides)."""
    B = rig.data.bones
    def out(s):
        d = B[f'thigh_{s}'].tail_local - B[f'thigh_{s}'].head_local
        return math.degrees(math.atan2(d.x if s == 'L' else -d.x, -d.z))
    return (out('L') + out('R')) / 2

def add_clips(rig, adduct=0.0):
    """Every clip the game plays, on any rig with the shared skeleton: the keyed clips, the dodges (Roll, SidestepL /
    SidestepR, Backflip), the jumps (JumpUp / JumpFall / JumpLand, JumpRunUp / JumpRunFall, and the old single Jump),
    motion-captured Walk / Run / Sprint (tools/blender/mocap.py) and any SayMotion clips (saymotion.py). Call it once the meshes are skinned to the rig; it leaves the rig in its rest pose on Idle.
    The rig needs the bone names, parents and axes of BONES (every bone's local X along world +X, limbs' local Y down
    the limb, the foot's toward the toes, facing -Y) with the arms hanging at rest; proportions may differ, and the
    clips measure what they need from the rig itself (hip height, leg length, where the heel and ball of each foot
    are). adduct (degrees) brings a wide-legged rig's feet in under the body while moving: whatever rest splay of the
    thighs is left over is kept on top of the captured gait (the Ronin scan stands 14 degrees wide: adduct 9 keeps 5).
    Returns {clip: ground speed m/s} for Walk / Run / Sprint - put them in LOCO in src/player/Player.js."""
    animate(rig, adduct)
    dodges(rig)
    jumps(rig, adduct)
    splay = max(0.0, thigh_splay(rig) - adduct)
    print(f'THIGH SPLAY {thigh_splay(rig):.1f} deg at rest, adduct {adduct} -> {splay:.1f} kept in the captured gait')
    speeds = mocap.apply(rig, splay=splay)
    for n in ('Walk', 'Run'):  # a take missing: the procedural cycle stays, measured the old way
        if n not in speeds: speeds[n] = ground_speed(rig, n)
    print('SayMotion clips:', saymotion.apply(rig))  # text-to-motion clips replace the procedural ones they name
    rig.animation_data.action = bpy.data.actions['Idle']; lib.rest(rig)
    return speeds

# ------------------------------------------------------------------ body parts
SK = (('L', 1), ('R', -1))

def head(b, M, hair='ponytail', old=False):
    b.sphere(0.14, (0, 0, 1.645), M['skin'], 'head', scale=(0.95, 1, 1.08), seg=28, rings=18)
    b.sphere(0.045, (0, -0.03, 1.545), M['skin'], 'neck', scale=(1.1, 1.1, 1.3))
    b.cone(0.052, 0.058, 0.12, (0, 0, 1.49), M['skin'], 'neck', verts=16)
    for sx in (1, -1):
        b.sphere(0.026, (0.05 * sx, -0.122, 1.655), M['eye'], 'head', scale=(0.85, 0.35, 1.15 if old else 1.3), seg=14, rings=10)
        b.sphere(0.008, (0.043 * sx, -0.132, 1.668), M['eyehi'], 'head', seg=8, rings=6)
        b.box((0.048, 0.01, 0.012), (0.052 * sx, -0.128, 1.702), M['brow'], 'head', rot=(0, (-18 if old else -12) * sx, 0))
        b.sphere(0.02, (0.075 * sx, -0.11, 1.61), M['blush'], 'head', scale=(1.2, 0.3, 0.6), seg=10, rings=6)
        b.sphere(0.03, (0.133 * sx, 0.0, 1.64), M['skin'], 'head', scale=(0.45, 0.7, 1))
        if old: b.box((0.03, 0.004, 0.004), (0.085 * sx, -0.118, 1.648), M['line'], 'head', rot=(0, 25 * sx, 0))  # crow's feet
    b.cone(0.016, 0.0, 0.04, (0, -0.145, 1.628), M['skin'], 'head', rot=(90, 0, 0), verts=10)
    b.box((0.032, 0.006, 0.006), (0, -0.131, 1.592), M['mouth'], 'head')
    if hair == 'bald':
        b.sphere(0.143, (0, 0.006, 1.652), M['skin'], 'head', scale=(0.96, 1.01, 1.08))
        return
    h = b.sphere(0.153, (0, 0.012, 1.672), M['hair'], 'head', scale=(1.0, 1.02, 0.98), seg=28, rings=18)
    lib.trim(h, lambda c: (c.y < -0.02 and c.z < 1.69) or c.z < 1.585)
    if hair in ('ponytail', 'short'):
        for a in (-40, -15, 12, 38):
            b.cone(0.032, 0.0, 0.1, (math.sin(math.radians(a)) * 0.12, -0.118, 1.72), M['hair'], 'head', rot=(200, 0, a * 0.6), verts=8)
    if hair == 'ponytail': b.cone(0.05, 0.012, 0.28, (0, 0.15, 1.55), M['hair'], 'head', rot=(-25, 0, 0), verts=12)
    if hair == 'bun':  # elder's bun with a hairpin
        b.sphere(0.075, (0, 0.09, 1.79), M['hair'], 'head', scale=(1, 1, 0.85))
        b.cyl(0.006, 0.26, (0, 0.09, 1.8), M['gold'], 'head', rot=(0, 90, 20), verts=6)
    if hair == 'topknot':
        b.sphere(0.05, (0, 0.06, 1.8), M['hair'], 'head', scale=(1, 1.3, 0.8))
        b.cone(0.02, 0.028, 0.1, (0, 0.03, 1.84), M['under'], 'head', rot=(-60, 0, 0), verts=10)

def torso(b, M, style='kimono'):
    b.cone(0.25, 0.2, 0.44, (0, 0, 1.24), M['cloak'], 'chest', verts=24)
    b.cone(0.26, 0.25, 0.16, (0, 0, 1.12), M['cloak'], 'spine', verts=24)
    for sx in (1, -1):
        b.box((0.04, 0.012, 0.3), (0.05 * sx, -0.207, 1.31), M['under'], 'chest', rot=(-7, 0, -26 * sx), bevel=0.004)
        b.sphere(0.1, (0.2 * sx, 0, 1.41), M['cloak'], 'chest', scale=(1.25, 1.05, 0.65))
    b.cone(0.268, 0.268, 0.13, (0, 0, 1.06), M['belt'], 'spine', verts=24)
    b.box((0.12, 0.08, 0.1), (0, 0.27, 1.06), M['belt'], 'spine', bevel=0.02, smooth=True)
    b.box((0.07, 0.05, 0.16), (0.03, 0.29, 0.98), M['belt'], 'spine', rot=(0, 20, 0), bevel=0.015, smooth=True)
    if style in ('haori', 'haori_long'):  # open coat worn over the kimono
        long = style == 'haori_long'
        segs = [('chest', 1.27, 0.38, 0.29, 0.235), ('spine', 1.03, 0.32, 0.31, 0.29)] + ([('hips', 0.74, 0.28, 0.33, 0.31)] if long else [])
        for part, zc, h, r1, r2 in segs:
            o = b.cone(r1, r2, h, (0, 0.005, zc), M['coat'], part, verts=28, cap=False)
            lib.trim(o, lambda c: c.y < -0.12 and abs(c.x) < 0.075)  # front opening
        for sx in (1, -1): b.box((0.02, 0.02, 0.5 if long else 0.34), (0.08 * sx, -0.25, 1.08 if long else 1.2), M['coat_trim'], 'chest', rot=(-6, 0, -8 * sx))
    if style == 'robe':  # monk: full-length robe with a sash across the chest
        b.cone(0.34, 0.26, 0.88, (0, 0, 0.5), M['cloak'], 'hips', verts=28)
        b.box((0.06, 0.52, 0.03), (0, 0, 1.28), M['coat'], 'chest', rot=(0, 38, 90))
    if style == 'short':  # farmer / fisher: short kimono tucked in
        b.cone(0.27, 0.26, 0.2, (0, 0, 0.92), M['cloak'], 'hips', verts=24)

def arms(b, M, sleeves='wide'):
    for s, sx in SK:
        if sleeves == 'wide':
            b.cone(0.09, 0.13, 0.3, (0.217 * sx, 0, 1.28), M['cloak'], f'upper_arm_{s}', verts=18)
            b.cone(0.105, 0.17, 0.25, (0.228 * sx, 0.005, 1.03), M['cloak'], f'forearm_{s}', verts=18, cap=False)
        else:  # tied-back sleeves with a tasuki cord
            b.cone(0.085, 0.075, 0.28, (0.217 * sx, 0, 1.29), M['cloak'], f'upper_arm_{s}', verts=16)
            b.torus(0.075, 0.01, (0.222 * sx, 0, 1.16), M['cord'], f'upper_arm_{s}')
        b.cone(0.04, 0.034, 0.24, (0.232 * sx, 0, 1.0), M['skin'], f'forearm_{s}', verts=12)
        b.sphere(0.052, (0.238 * sx, -0.012, 0.86), M['skin'], f'hand_{s}', scale=(0.85, 1.05, 1.15))
        b.sphere(0.02, (0.215 * sx, -0.05, 0.88), M['skin'], f'hand_{s}', scale=(1, 1, 1.6))
        b.box((0.07, 0.06, 0.05), (0.24 * sx, -0.03, 0.82), M['skin'], f'hand_{s}', bevel=0.012, smooth=True)  # curled fingers

def legs(b, M, style='hakama'):
    if style == 'hakama':
        b.cone(0.25, 0.3, 0.22, (0, 0, 0.95), M['hakama'], 'hips', verts=24)
        for s, sx in SK:
            b.cone(0.15, 0.13, 0.44, (0.11 * sx, 0, 0.73), M['hakama'], f'thigh_{s}', verts=18)
            b.cone(0.2, 0.15, 0.4, (0.108 * sx, 0.005, 0.32), M['hakama'], f'shin_{s}', verts=18, cap=False)
            for i in range(3): b.box((0.004, 0.36, 0.34), (0.108 * sx + (i - 1) * 0.06, 0.005, 0.3), M['fold'], f'shin_{s}')  # pleats
            b.cone(0.045, 0.05, 0.12, (0.105 * sx, 0.01, 0.12), M['under'], f'shin_{s}', verts=12)
    elif style == 'trousers':
        b.cone(0.24, 0.26, 0.18, (0, 0, 0.95), M['hakama'], 'hips', verts=22)
        for s, sx in SK:
            b.cone(0.11, 0.09, 0.44, (0.105 * sx, 0, 0.73), M['hakama'], f'thigh_{s}', verts=16)
            b.cone(0.09, 0.075, 0.2, (0.105 * sx, 0.005, 0.42), M['hakama'], f'shin_{s}', verts=16)
            b.cone(0.055, 0.045, 0.24, (0.105 * sx, 0.01, 0.2), M['skin'], f'shin_{s}', verts=12)  # rolled up: bare shins
    for s, sx in SK:
        b.sphere(0.05, (0.105 * sx, -0.045, 0.055), M['under'], f'foot_{s}', scale=(0.95, 2.1, 0.8))
        b.box((0.1, 0.25, 0.028), (0.105 * sx, -0.045, 0.014), M['sandal'], f'foot_{s}', bevel=0.008)
        b.box((0.012, 0.02, 0.04), (0.105 * sx, -0.12, 0.04), M['cord'], f'foot_{s}')  # sandal thong

def gear(b, M):  # swappable equipment on the Wanderer
    b.cone(0.5, 0.03, 0.22, (0, 0, 1.845), M['straw'], 'head', obj='Hat_kasa', verts=40)
    b.torus(0.49, 0.012, (0, 0, 1.738), M['lacq'], 'head', obj='Hat_kasa')
    for i in range(12): b.box((0.005, 0.47, 0.005), (0, 0, 1.845), M['straw_dark'], 'head', obj='Hat_kasa', rot=(0, 0, i * 15))  # weave ribs
    for sx in (1, -1): b.cyl(0.004, 0.2, (0.1 * sx, -0.04, 1.63), M['lacq'], 'head', obj='Hat_kasa', rot=(10, 20 * sx, 0), verts=6)
    b.cone(0.36, 0.02, 0.14, (0, 0, 1.79), M['lacq'], 'head', obj='Hat_jingasa', verts=36)
    b.sphere(0.03, (0, 0, 1.86), M['gold'], 'head', obj='Hat_jingasa')
    b.sphere(0.172, (0, 0.005, 1.69), M['lacq'], 'head', obj='Hat_kabuto', scale=(1, 1.05, 0.9))
    for i in range(3): b.cone(0.2 + i * 0.035, 0.215 + i * 0.035, 0.05, (0, 0.03, 1.66 - i * 0.05), M['armor'], 'head', obj='Hat_kabuto', verts=28, cap=False)
    b.torus(0.13, 0.013, (0, -0.16, 1.84), M['gold'], 'head', obj='Hat_kabuto', rot=(90, 0, 0), half=True)
    b.box((0.24, 0.025, 0.035), (0, -0.16, 1.745), M['gold'], 'head', obj='Hat_kabuto')
    b.torus(0.143, 0.018, (0, 0, 1.7), M['under'], 'head', obj='Hachimaki', scale=(1, 1.05, 1))
    b.box((0.03, 0.02, 0.22), (0.04, 0.16, 1.61), M['under'], 'head', obj='Hachimaki', rot=(-20, 0, 12))
    b.sphere(0.05, (0, 0.06, 1.8), M['hair'], 'head', obj='Topknot', scale=(1, 1.3, 0.8))
    b.cone(0.02, 0.028, 0.1, (0, 0.03, 1.84), M['under'], 'head', obj='Topknot', rot=(-60, 0, 0), verts=10)
    for kind, col in (('Armor_do', M['armor']), ('Armor_oyoroi', M['armor_red'])):
        b.cone(0.27, 0.24, 0.42, (0, 0, 1.25), col, 'chest', obj=kind, verts=24)
        for i in range(4): b.cone(0.274, 0.274, 0.012, (0, 0, 1.1 + i * 0.1), M['cord'], 'chest', obj=kind, verts=24, cap=False)
        for i in range(6):
            a = math.radians(i * 60 + 30)
            b.box((0.17, 0.03, 0.22), (math.sin(a) * 0.3, -math.cos(a) * 0.3, 0.91), col, 'hips', obj=kind, rot=(0, 0, math.degrees(a)), bevel=0.008)
        if kind == 'Armor_oyoroi':
            for s, sx in SK:
                b.box((0.035, 0.24, 0.26), (0.3 * sx, 0, 1.27), col, f'upper_arm_{s}', obj=kind, rot=(0, 12 * sx, 0), bevel=0.01)
                for i in range(3): b.box((0.04, 0.25, 0.012), (0.302 * sx, 0, 1.36 - i * 0.08), M['cord'], f'upper_arm_{s}', obj=kind, rot=(0, 12 * sx, 0))

# ------------------------------------------------------------------ designs
def materials(cloak, hakama, hair='#1c1616', skin='#e8b894', coat='#3a3a44', coat_trim='#d8c890'):
    return {
        'skin': mat('Skin', skin), 'hair': mat('Hair', hair), 'cloak': mat('Cloak', cloak), 'hakama': mat('Hakama', hakama),
        'fold': mat('HakamaFold', '#141216'), 'under': mat('Under', '#efe8da'), 'belt': mat('Belt', '#7a5230'),
        'eye': mat('Eye', '#1a1210', 0.3), 'eyehi': mat('EyeHi', '#ffffff', 0.2), 'mouth': mat('Mouth', '#8a3a30'), 'blush': mat('Blush', '#e89a8a'),
        'brow': mat('Brow', '#b8b6b0' if hair == '#e8e6e0' else hair), 'line': mat('Line', '#a07860'),
        'sandal': mat('Sandal', '#8a6a40'), 'cord': mat('Cord', '#6a5a9a'), 'straw': mat('Straw', '#dcbc7c', 0.95), 'straw_dark': mat('StrawDark', '#b8985c', 0.95),
        'lacq': mat('Lacquer', '#1a1614', 0.3), 'gold': mat('Gold', '#e0b040', 0.3, 0.9), 'armor': mat('ArmorLacquer', '#2a2426', 0.35),
        'armor_red': mat('ArmorRed', '#8a1e1a', 0.35), 'coat': mat('Coat', coat), 'coat_trim': mat('CoatTrim', coat_trim),
        'wood': mat('Wood', '#7a5a38', 0.8), 'basket': mat('Basket', '#b89050', 0.95), 'bead': mat('Bead', '#3a2418', 0.4),
    }

def wanderer(b):
    M = materials('#1c1a22', '#26222a'); head(b, M, 'ponytail'); torso(b, M, 'kimono'); arms(b, M); legs(b, M, 'hakama'); gear(b, M)

def hayame(b):
    M = materials('#7a7a82', '#3a3a44', hair='#e8e6e0', skin='#d8a888', coat='#34343e', coat_trim='#c8b890')
    head(b, M, 'bun', old=True); torso(b, M, 'haori_long'); arms(b, M); legs(b, M, 'hakama')
    # katana thrust through the obi at the left hip: hilt forward-up, scabbard sweeping back-down
    b.cone(0.028, 0.022, 0.9, (0.27, 0.22, 0.9), M['lacq'], 'spine', rot=(-68, 0, -8), verts=10)
    b.cyl(0.05, 0.012, (0.29, -0.2, 1.07), M['gold'], 'spine', rot=(-68, 0, -8), verts=16)
    b.cyl(0.018, 0.25, (0.3, -0.32, 1.12), M['under'], 'spine', rot=(-68, 0, -8), verts=8)

def farmer(b):
    M = materials('#6a5a3a', '#4a4030', hair='#2a2018', coat='#8a7a50')
    head(b, M, 'short'); torso(b, M, 'short'); arms(b, M, 'tied'); legs(b, M, 'trousers')
    b.cone(0.44, 0.04, 0.14, (0, 0, 1.81), M['straw'], 'head', verts=36)             # wide farmer's hat
    b.cone(0.2, 0.24, 0.34, (0, 0.26, 1.2), M['basket'], 'chest', verts=16)            # basket on the back
    for i in range(4): b.torus(0.21 + i * 0.01, 0.008, (0, 0.26, 1.07 + i * 0.09), M['wood'], 'chest')
    for sx in (1, -1): b.box((0.02, 0.26, 0.02), (0.14 * sx, 0.1, 1.33), M['cord'], 'chest', rot=(40, 0, 0))

def merchant(b):
    M = materials('#2a3a5a', '#2a2a30', hair='#1a1414', coat='#6a2a2a', coat_trim='#e8c060')
    head(b, M, 'topknot'); torso(b, M, 'haori'); arms(b, M); legs(b, M, 'hakama')
    b.sphere(0.06, (0.2, -0.16, 1.0), M['basket'], 'spine', scale=(1, 0.7, 1.2))       # coin pouch
    b.torus(0.03, 0.006, (0.2, -0.16, 1.07), M['gold'], 'spine')
    for i in range(5): b.box((0.02, 0.005, 0.02), (-0.12 + i * 0.06, -0.3, 1.2), M['gold'], 'chest')

def monk(b):
    M = materials('#b86a2a', '#6a3a1a', hair='#1a1414', skin='#d8a078', coat='#7a2a1a')
    head(b, M, 'bald'); torso(b, M, 'robe'); arms(b, M); legs(b, M, 'robe')
    for i in range(14):  # prayer beads
        a = i / 14 * math.tau
        b.sphere(0.022, (math.sin(a) * 0.17, -math.cos(a) * 0.15 - 0.04, 1.36 - (1 - math.cos(a)) * 0.08), M['bead'], 'chest', seg=8, rings=6)
    b.cyl(0.018, 1.8, (-0.26, -0.06, 0.95), M['wood'], 'hand_R', verts=8)               # staff
    for i in range(3): b.torus(0.03, 0.006, (-0.26, -0.06, 1.8 + i * 0.02), M['gold'], 'hand_R')

def fisher(b):
    M = materials('#3a5a6a', '#2a3a44', hair='#1c1616', skin='#c8906a', coat='#d8d0b8')
    head(b, M, 'ponytail'); torso(b, M, 'short'); arms(b, M, 'tied'); legs(b, M, 'trousers')
    b.torus(0.143, 0.02, (0, 0, 1.7), M['under'], 'head', scale=(1, 1.05, 1))           # headband
    b.box((0.03, 0.02, 0.2), (-0.05, 0.16, 1.62), M['under'], 'head', rot=(-20, 0, -12))
    for s, sx in SK: b.cone(0.07, 0.06, 0.08, (0.232 * sx, 0, 1.08), M['coat'], f'forearm_{s}', verts=12)

def build(name, fn):
    lib.reset()
    rig = lib.armature(BONES, 'Wanderer')
    b = Builder(); fn(b)
    b.join(rig)
    speeds = add_clips(rig)
    print('GROUND SPEED %s: %s m/s' % (name, ', '.join(f'{k} {v:.2f}' for k, v in speeds.items())))
    if name == 'wanderer':  # preview without the stacked alternative hats / armour
        for o in bpy.context.scene.objects:
            if o.name.startswith(('Hat_jingasa', 'Hat_kabuto', 'Hachimaki', 'Topknot', 'Armor')): o.hide_render = True
    lib.preview(os.path.join(PREVIEW, f'human_{name}.png'), zoom=1.1)
    if name == 'wanderer':  # side-view strips of the locomotion and dodge clips, for checking them by eye
        mocap.strip(rig, ['Walk', 'Run', 'Sprint', 'Roll', 'Backflip'], os.path.abspath(os.path.join(PREVIEW, 'human_moves.png')), clay=True)
        mocap.strip(rig, ['SidestepL', 'SidestepR'], os.path.abspath(os.path.join(PREVIEW, 'human_sidesteps.png')), view='front', clay=True)
        mocap.strip(rig, ['JumpUp', 'JumpFall', 'JumpLand', 'JumpRunUp', 'JumpRunFall'], os.path.abspath(os.path.join(PREVIEW, 'human_jumps.png')), clay=True)
        rig.animation_data.action = bpy.data.actions['Idle']; lib.rest(rig)
    for o in bpy.context.scene.objects: o.hide_render = False
    lib.export(os.path.join(OUT, f'{name}.glb'))

if __name__ == '__main__':  # rig_ronin.py imports the skeleton + clips from here
    only = sys.argv[sys.argv.index('--') + 2:] if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 2 else None
    for name, fn in (('wanderer', wanderer), ('hayame', hayame), ('farmer', farmer), ('merchant', merchant), ('monk', monk), ('fisher', fisher)):
        if not only or name in only: build(name, fn)
    print('DONE humans')
