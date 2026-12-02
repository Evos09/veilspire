"""
Biped body plan (Author: Claude): beast-folk on two legs, with clothing / armour and a sword in the right hand.

A creature definition (creatures_g*.py) is a dict handed to build(cid, d). Lengths are fractions of the spec height H
(metres) unless noted; anything left out comes from the sub-shape preset SHAPES[shape] (default: the spec's "shape"):

  'upright'  tanuki, kappa, tengu, jackal, shark-kin, stag-knight: upright torso, human-like walk
  'brute'    oni, bear: heavy hunched torso, huge arms, short thick legs, wide rolling walk
  'knuckle'  apes / baboons: long arms, strongly hunched, knuckle-walks on both hands (on the left hand only when the
             right one holds a sword)

  d = dict(
    shape='upright',
    body=dict(hip,                   hip joint height (leg length)
              shoulder,              shoulder joint height before leaning
              lean,                  degrees the upper body leans forward (hunch)
              pelvis=(w, d, h), belly=(w, d, h), chest=(w, d, h)   half sizes of the three torso masses
              belly_z, belly_f,      belly centre height / forward offset (pot bellies: big belly, belly_f > 0)
              shoulder_w,            half distance between the shoulder joints
              traps,                 trapezius / shoulder hump size (brutes), 0 = none
              k),                    torso blend radius
    legs=dict(x, r=(thigh, knee, ankle), foot='paw' | 'hoof' | 'claw' | 'web' | 'bare', foot_len, digi (0 plantigrade
              .. 1 digitigrade hock), claws (claw length), calf (calf muscle size)),
    arms=dict(len (shoulder -> wrist), r=(upper, elbow, wrist), hand (fist radius), hang (deg out from the body),
              claws, bulk (forearm muscle, brutes ~1.3)),
    neck=dict(len, r=(base, top), angle (deg above horizontal)),
    head=dict(preset (core.HEADS key), size (cranium radius), pitch, + any core.HEAD_BASE override),
    tail=dict(kind='none' | 'tuft' | 'bushy' | 'long' | 'thick' | 'whip' | 'stub', len, r, droop, curl, bones),
    fur=dict(amount, freq, flow) or None,
    gear=[dict(kind=...), ...]       clothing and armour, see GEAR below
    gait=dict(speed, run_speed,      m/s at scale 1 (exported size), or 'game' (the presets): the pace the game moves
                                     this beast at (core.game_speeds), within the shape's range (SPEEDS)
              stride, duty, lift, bob, sway, run_duty (default 0.62 x duty), ret),   a cycle keeps its speed: the stance
                                     stays within the legs' reach (higher cadence; at a run a longer flight)
    attack='cut' (sword; the default with a spec weapon) | 'smash' (two-fist overhead slam) | 'claw' (swipe),
    weapon=dict(len, grip, tilt)     preview-only sword size (metres; default from the spec weapon class) and how far
                                     the rest blade dips below horizontal (deg)
    features=[fn(B, Q), ...], paint=fn(pc), colors=dict(...), mats=dict(...), tune=fn(B, Q)
  )

GEAR (each a dict with kind=...; colours come from colour names: 'cloth' (default: spec detail), 'cloth2', 'straw',
'metal', 'trim'; every garment has a `col` key naming the colour it uses):
  kasa      conical straw hat: r (x head size), h, tilt=(back, side) degrees, lift, ragged (0..1)
  sash      cloth band round the waist with a knot and two hanging tails: z (height, fraction of H), width, tails (len)
  cape      short ragged cape from the shoulders: len, width, ragged, flare, collar (bool)
  skirt     hakama / loincloth / tassets from the waist: z, len, flare, split (front / back panels only)
  wraps     cloth wraps round wrists / ankles: where=('wrist', 'ankle'), width
  headband  band round the brow: width, tails
  pauldron  metal shoulder plates: size, side=('L', 'R')
  plate     metal chest plate / breastplate: z, width, h

The Rig Q gives features the anatomy: Q.H, Q.p (merged definition), Q.lm (landmarks: 'head' (core.head), 'pelvis',
'chest', 'neck_base', 'neck_top', 'shoulder_L' / '_R', 'hip_L' / '_R', 'rump', 'grip'), Q.frame (head core.Frame),
Q.legs / Q.arms (dicts with the bone names), Q.tail (bone names), Q.weapon (spec weapon dict or None).

Bones: root (non-deform, ground) > hips > spine > chest > neck > head > jaw, ear_L / ear_R; chest > clav_L > arm_L >
fore_L > hand_L (and _R; hand_R > weapon_R, non-deform: the game's sword hangs there, +Y along the blade, +X the cutting
edge); hips > thigh_L > shin_L > foot_L > toe_L; hips > tail1..; chest > cape1 > cape2 (with a cape).
Clips: Idle (guard stance), Walk, Run, Attack (sword cut / smash / claw), Hit, Death (falls on its back). The feet are
planted by IK at the ground speed (quadruped.swing_y: no skid at lift-off or landing) and the pelvis dips when a long
stride needs it (Body.settle); knuckle-walkers' arms are sized so the fists rest on the ground (arms.len=None).
"""
import math

import numpy as np

from core import (Beast, Frame, V, attack_curve, ball_part, blade, ease, fur, game_speeds, head, horn, keyframes, log, make_tail,
                  merge, mix, pulse, ramp, rgb, rot_axis, rot_x, shade, sheet, side, spec, sstep, strands, tube, unit, wave)
from quadruped import swing_foot, swing_y  # noqa: F401 (swing_y: older definitions import it from here)

SHAPES = {
    'upright': dict(
        body=dict(hip=0.44, shoulder=0.74, lean=4, pelvis=(0.1, 0.075, 0.075), belly=(0.1, 0.08, 0.1), belly_z=0.55,
                  belly_f=0.0, chest=(0.12, 0.08, 0.1), shoulder_w=0.12, traps=0.0, k=0.045),
        legs=dict(x=0.06, r=(0.06, 0.038, 0.028), foot='paw', foot_len=0.12, digi=0.0, claws=0.014, calf=1.0),
        arms=dict(len=0.36, r=(0.04, 0.031, 0.025), hand=0.036, hang=12, claws=0.012, bulk=1.0),
        neck=dict(len=0.06, r=(0.05, 0.045), angle=78),
        head=dict(preset='canine', size=0.085, pitch=-2),
        tail=dict(kind='none'),
        fur=dict(amount=0.005, freq=32, flow=(0, 0.3, -1)),
        gear=[],
        gait=dict(speed='game', stride=1.05, duty=0.5, lift=0.12, bob=0.014, run_speed='game', sway=0.012),
        attack=None),
    'brute': dict(
        body=dict(hip=0.38, shoulder=0.76, lean=18, pelvis=(0.13, 0.1, 0.09), belly=(0.15, 0.12, 0.13), belly_z=0.55,
                  belly_f=0.01, chest=(0.17, 0.12, 0.14), shoulder_w=0.17, traps=0.07, k=0.06),
        legs=dict(x=0.085, r=(0.085, 0.055, 0.042), foot='paw', foot_len=0.13, digi=0.0, claws=0.02, calf=1.2),
        arms=dict(len=0.42, r=(0.07, 0.055, 0.045), hand=0.058, hang=16, claws=0.018, bulk=1.35),
        neck=dict(len=0.04, r=(0.08, 0.07), angle=45),
        head=dict(preset='bear', size=0.085, pitch=-6),
        tail=dict(kind='none'),
        fur=dict(amount=0.007, freq=26, flow=(0, 0.3, -1)),
        gear=[],
        gait=dict(speed='game', stride=1.0, duty=0.55, lift=0.09, bob=0.016, run_speed='game', sway=0.02),
        attack=None),
    'knuckle': dict(
        body=dict(hip=0.4, shoulder=0.8, lean=38, pelvis=(0.11, 0.09, 0.085), belly=(0.12, 0.1, 0.12), belly_z=0.56,
                  belly_f=0.0, chest=(0.15, 0.11, 0.13), shoulder_w=0.15, traps=0.05, k=0.055),
        legs=dict(x=0.075, r=(0.07, 0.045, 0.034), foot='bare', foot_len=0.14, digi=0.0, claws=0.0, calf=1.0),
        arms=dict(len=None, r=(0.055, 0.042, 0.034), hand=0.045, hang=10, claws=0.0, bulk=1.15),
        neck=dict(len=0.03, r=(0.07, 0.06), angle=30),
        head=dict(preset='ape', size=0.085, pitch=-4),
        tail=dict(kind='none'),
        fur=dict(amount=0.008, freq=24, flow=(0, 0.4, -1)),
        gear=[],
        gait=dict(speed='game', stride=0.95, duty=0.6, lift=0.08, bob=0.012, run_speed='game', sway=0.014),
        attack=None),
}

# preview sword sizes by weapon class (metres: blade length, grip length), as src/player/Weapons.js builds them
SWORDS = dict(bokken=(0.95, 0.28), katana=(0.98, 0.28), tachi=(1.08, 0.3), wakizashi=(0.58, 0.18), longsword=(0.9, 0.16),
              scimitar=(0.86, 0.15), nodachi=(1.5, 0.48), greatsword=(1.38, 0.42))


class Rig:
    """Anatomy handed to features and clips (see the module docstring)."""
    def __init__(self, B, p):
        self.B, self.p, self.H = B, p, B.H
        self.lm = B.lm; self.legs = []; self.arms = []; self.tail = []; self.frame = None
        self.weapon = B.spec.get('weapon')

    def torso_point(self, z, ang, depth=0.0):
        """Point on the torso skin at height z (metres) and angle ang (degrees; 0 = front, 90 = left side, 180 = back)."""
        c = self.lm['spine_axis'](z)
        a = math.radians(ang); d = np.array([math.sin(a), -math.cos(a), 0.0])
        return self.B.surface(c, d, depth=depth, span=0.4 * self.H, tags=('pelvis', 'belly', 'chest', 'body'))


def build(cid, d):
    sp = spec(cid)
    shape = d.get('shape') or sp.get('shape') or 'upright'
    p = merge(SHAPES[shape], d); p['shape'] = shape
    B = Beast(cid, 'biped')
    for k, v in (p.get('colors') or {}).items(): B.C[k] = rgb(v) if isinstance(v, str) else np.asarray(v, float)
    B.C.setdefault('cloth', shade(B.C['detail'], 1.0)); B.C.setdefault('cloth2', shade(B.C['detail'], 0.6))
    B.C.setdefault('straw', rgb('#c9a86a')); B.C.setdefault('metal', rgb('#8a8a90')); B.C.setdefault('trim', rgb('#c8a040'))
    for k, v in (p.get('mats') or {}).items(): B.mats[k] = merge(B.mats.get(k, {}), v)
    Q = Rig(B, p)
    if p.get('attack') is None: p['attack'] = 'cut' if Q.weapon else ('smash' if shape == 'brute' else 'claw')
    skeleton(B, Q)
    body(B, Q)
    limbs(B, Q)
    make_head(B, Q)
    if p['tail'].get('kind', 'none') not in (None, 'none'): tail(B, Q)
    for g in p.get('gear') or []: GEAR[g['kind']](B, Q, g)
    for f in p.get('features') or []: f(B, Q)
    B.painter(base_paint(Q))
    if p.get('paint'): B.painter(p['paint'])
    if Q.weapon: B.preview_props.append(preview_sword(Q))
    B.cam.update(azim=-32, elev=8)
    clips(B, Q)
    if p.get('tune'): p['tune'](B, Q)
    return B


# ====================================================================== skeleton
def skeleton(B, Q):
    p, H = Q.p, B.H
    b, L, A, n = p['body'], p['legs'], p['arms'], p['neck']
    hip = b['hip'] * H
    pc = np.array([0, 0.0, hip + 0.035 * H])                      # pelvis centre
    R = rot_x(b['lean'])                                           # the upper body leans forward about the pelvis

    def up(z, f=0.0):  # a point of the (upright-authored) upper body at height z, f forward, after the lean
        return pc + R @ np.array([0, -f, z - pc[2]])
    sh = b['shoulder'] * H
    waist = up(pc[2] + 0.1 * H)
    chest0 = up(sh - 0.2 * H)
    neck_base = up(sh + 0.02 * H, 0.0)
    tl = math.tan(math.radians(b['lean']))
    Q.lm['spine_axis'] = lambda z: np.array([0.0, -tl * (z - pc[2]), z])   # the leaning spine's axis at height z
    B.bone('root', (0, 0, 0), (0, -0.2 * H, 0), deform=False)
    B.bone('hips', pc, waist, 'root')
    B.bone('spine', waist, chest0, 'hips')
    B.bone('chest', chest0, neck_base, 'spine')
    a = math.radians(n['angle'])
    nd = np.array([0, -math.cos(a), math.sin(a)])
    neck_top = neck_base + nd * n['len'] * H
    B.bone('neck', neck_base, neck_top, 'chest')
    Q.lm.update(pelvis=pc, waist=waist, chest=up(sh - 0.12 * H), neck_base=neck_base, neck_top=neck_top,
                rump=pc + np.array([0, 0.06 * H + b['pelvis'][1] * H * 0.6, -0.01 * H]), up=up)
    # legs
    for s in (1, -1):
        x = L['x'] * H; sd = side(s)
        hj = np.array([s * x, 0.005 * H, hip])
        heel = 0.05 * H + L.get('digi', 0) * 0.1 * H
        knee = np.array([s * x * 1.05, -0.03 * H, hip * 0.5 + heel * 0.45])
        ankle = np.array([s * x, 0.02 * H + L.get('digi', 0) * 0.03 * H, heel])
        fl = L['foot_len'] * H
        ball = np.array([s * x * 1.05, ankle[1] - fl * (0.62 + 0.15 * L.get('digi', 0)), 0.022 * H])
        tip = np.array([s * x * 1.08, ball[1] - fl * 0.38, 0.012 * H])
        names = [f'thigh_{sd}', f'shin_{sd}', f'foot_{sd}', f'toe_{sd}']
        pts = [hj, knee, ankle, ball, tip]
        parent = 'hips'
        for i, nm in enumerate(names):
            B.bone(nm, pts[i], pts[i + 1], parent); parent = nm
        Q.legs.append(dict(side=s, bones=names, hip=hj, ball=ball, key='h' + sd))
        Q.lm['hip_' + sd] = hj
    # arms
    lean_f = -(R @ np.array([0, 0, 1.0]))[1]  # forward shift per metre of height (hunch)
    for s in (1, -1):
        sd = side(s)
        sj = up(sh, 0.0) + np.array([s * b['shoulder_w'] * H, 0.0, 0.0])
        cl0 = up(sh - 0.015 * H, -0.005 * H) + np.array([s * 0.025 * H, 0, 0])
        hang = math.radians(A['hang'])
        dn = np.array([s * math.sin(hang), 0.0, -math.cos(hang)])
        if p['shape'] == 'knuckle':
            dn = unit(np.array([s * math.sin(hang), -0.12, -math.cos(hang)]))
        if p['shape'] == 'knuckle' and not A.get('len'):
            # the arm is exactly long enough for the fist (hand bone + knuckles) to rest on the ground
            ln = (sj[2] - A['hand'] * H * 2.25) / -dn[2]
        else:
            ln = A['len'] * H
        elbow = sj + dn * ln * 0.5 + np.array([0, 0.025 * H, 0])     # elbows a little back
        wrist = sj + dn * ln + np.array([0, -0.01 * H, 0])
        hl = A['hand'] * H * 2.1
        hand_end = wrist + dn * hl
        names = [f'clav_{sd}', f'arm_{sd}', f'fore_{sd}', f'hand_{sd}']
        B.bone(names[0], cl0, sj, 'chest')
        B.bone(names[1], sj, elbow, names[0])
        B.bone(names[2], elbow, wrist, names[1])
        B.bone(names[3], wrist, hand_end, names[2])
        Q.arms.append(dict(side=s, bones=names, shoulder=sj, wrist=wrist, knuckle=hand_end, key='f' + sd))
        Q.lm['shoulder_' + sd] = sj
    # the sword: grip centre inside the right fist, blade forward and a little down, cutting edge down
    arm = [a for a in Q.arms if a['side'] < 0][0]
    w, e = B.bhead(arm['bones'][3]), B.btail(arm['bones'][3])
    grip = w + (e - w) * 0.55
    tilt = math.radians((p.get('weapon') or {}).get('tilt', 12))
    bd = np.array([0.0, -math.cos(tilt), -math.sin(tilt)])
    edge = unit(np.array([0, -math.sin(tilt), math.cos(tilt)]) * -1)   # facing down / forward
    Q.lm['grip'] = grip
    Q.blade_rest = (bd, edge)
    B.bone('weapon_R', grip, grip + bd * 0.25 * H, arm['bones'][3], deform=False, roll=np.cross(edge, bd))
    B.contacts = [(lg['bones'][2], 'tail') for lg in Q.legs]  # the balls of the feet


# ====================================================================== body skin
def body(B, Q):
    p, H = Q.p, B.H
    b = p['body']; up = Q.lm['up']; pc = Q.lm['pelvis']
    k = b['k'] * H
    pw, pd, ph = np.array(b['pelvis']) * H
    bw, bd_, bh = np.array(b['belly']) * H
    cw, cd, chh = np.array(b['chest']) * H
    R = rot_x(b['lean'])
    B.ellipsoid(pc + np.array([0, 0.008 * H, 0.01 * H]), (pw, pd, ph), ['hips'], R=R, tag='pelvis', k=k)
    for s in (1, -1):  # glutes
        B.ellipsoid(pc + np.array([s * pw * 0.45, pd * 0.55, -ph * 0.05]), (pw * 0.55, pd * 0.55, ph * 0.75), ['hips'], R=R,
                    tag='pelvis', k=k * 0.8)
    bc = up(b['belly_z'] * H, b['belly_f'] * H)
    B.ellipsoid(bc, (bw, bd_, bh), ['spine', 'hips'], R=R, tag='belly', k=k)
    cc = up(b['shoulder'] * H - chh * 0.75, 0.005 * H)
    B.ellipsoid(cc, (cw, cd, chh), ['chest', 'spine'], R=R, tag='chest', k=k)
    if b.get('traps'):
        tr = b['traps'] * H
        B.ellipsoid(up(b['shoulder'] * H + tr * 0.1, -0.035 * H), (cw * 0.8, cd * 0.7, tr * 1.2), ['chest', 'neck'], R=R, tag='chest', k=k)
    for a in Q.arms:  # deltoids
        r0 = p['arms']['r'][0] * H
        B.ellipsoid(a['shoulder'] + np.array([a['side'] * r0 * 0.15, 0, r0 * 0.1]), (r0 * 1.2, r0 * 1.15, r0 * 1.25),
                    [a['bones'][0], a['bones'][1]], tag='shoulder', k=k * 0.7)
    n = p['neck']
    B.limb(Q.lm['neck_base'] - (Q.lm['neck_top'] - Q.lm['neck_base']) * 0.3, Q.lm['neck_top'], n['r'][0] * H, n['r'][1] * H,
           ['neck', 'chest'], tag='neck', k=k * 0.8)
    if p.get('fur'):
        f = p['fur']
        B.detail(fur(f['amount'] * H, f['freq'] / H, flow=f.get('flow')), tags=['pelvis', 'belly', 'chest', 'neck', 'shoulder', 'arm', 'thigh'])


def limbs(B, Q):
    p, H = Q.p, B.H
    L, A = p['legs'], p['arms']
    for lg in Q.legs:
        s = lg['side']; th, sh_, ft, toe = lg['bones']
        r = np.array(L['r']) * H
        hj, kn, an = B.bhead(th), B.bhead(sh_), B.bhead(ft)
        B.limb(hj + np.array([-s * r[0] * 0.2, 0.0, r[0] * 0.35]), kn, r[0] * 1.1, r[1], [th], tag='thigh', k=r[0] * 0.8,
               squash=(0.9, 1.05))
        B.limb(kn, an, r[1], r[2], [sh_], tag='leg', k=r[1] * 0.5)
        # calf muscle behind the shin
        B.ellipsoid(kn + (an - kn) * 0.32 + np.array([0, r[1] * 0.45, 0]), (r[1] * 0.85 * L.get('calf', 1), r[1] * 0.9 * L.get('calf', 1),
                    np.linalg.norm(an - kn) * 0.3), [sh_], tag='leg', k=r[1] * 0.5)
        foot(B, Q, lg, r)
    for a in Q.arms:
        s = a['side']; cl, up_, fo, ha = a['bones']
        r = np.array(A['r']) * H
        sj, el, wr = B.bhead(up_), B.bhead(fo), B.bhead(ha)
        B.limb(sj, el, r[0], r[1], [up_], tag='arm', k=r[0] * 0.6)
        bulk = A.get('bulk', 1.0)
        B.limb(el, wr, r[1] * bulk, r[2], [fo], tag='arm', k=r[1] * 0.4)
        if bulk > 1.05:  # forearm muscle
            B.ellipsoid(el + (wr - el) * 0.3 + np.array([-s * 0.0, -r[1] * 0.2, 0]), (r[1] * bulk * 0.95, r[1] * bulk, np.linalg.norm(wr - el) * 0.3),
                        [fo], tag='arm', k=r[1] * 0.4)
        hand(B, Q, a, r)


def foot(B, Q, lg, r):
    p, H = Q.p, B.H
    L = p['legs']; s = lg['side']
    th, sh_, ft, toe = lg['bones']
    an, ball, tip = B.bhead(ft), B.bhead(toe), B.btail(toe)
    kind = L.get('foot', 'paw')
    fl = L['foot_len'] * H
    if kind in ('paw', 'claw', 'web', 'bare'):
        w = r[2] * (1.35 if kind != 'bare' else 1.15)
        heel = np.array([an[0], an[1] + r[2] * 0.3, r[2] * 0.75])
        B.limb(an, heel, r[2], r[2] * 0.85, [ft], tag='foot', k=r[2] * 0.5)
        B.limb(heel, ball + np.array([0, 0, r[2] * 0.2]), r[2] * 0.9, w * 0.72, [ft], tag='foot', k=r[2] * 0.5, squash=(w / r[2], 0.75))
        n = 4 if kind != 'bare' else 5
        for i, q in enumerate(np.linspace(-1, 1, n)):
            spread = 0.55 if kind != 'claw' else 0.9
            tp = np.array([ball[0] + q * w * spread, tip[1] + abs(q) * fl * 0.08, r[2] * 0.35])
            base = np.array([ball[0] + q * w * 0.45, ball[1] + fl * 0.05, r[2] * 0.45])
            B.limb(base, tp, r[2] * 0.36, r[2] * 0.3, [toe], tag='foot', k=r[2] * 0.25)
            if L.get('claws'):
                B.add(horn(tp + np.array([0, -r[2] * 0.2, r[2] * 0.05]), (0, -1, -0.7), L['claws'] * H, r[2] * 0.14,
                           bend_axis=(1, 0, 0), bend=40, n=4, sides=5, tag='claw', mat='Gloss').rigid(toe))
        if kind == 'web':
            B.ellipsoid(np.array([ball[0], (ball[1] + tip[1]) / 2, r[2] * 0.2]), (w * 0.95, fl * 0.3, r[2] * 0.12), [toe], tag='foot', k=r[2] * 0.2)
    elif kind == 'hoof':
        B.limb(an, ball, r[2], r[2] * 1.05, [ft], tag='leg', k=r[2] * 0.4)
        hw = r[2] * 1.1
        for q in (1, -1):
            base = ball + np.array([q * hw * 0.42, 0.005 * H, 0.0])
            pts = [base + np.array([0, 0.004 * H, 0.03 * H]), base + np.array([0, -0.02 * H, 0.012 * H]),
                   np.array([base[0], tip[1], 0.004 * H])]
            B.add(tube(pts, [(hw * 0.55, hw * 0.62), (hw * 0.62, hw * 0.55), (hw * 0.3, hw * 0.06)], 10, up=(0, 0, 1), mat='Gloss',
                       tag='hoof').rigid(toe))


def hand(B, Q, a, r):
    """A beast paw closed into a fist (the right one round the sword grip) with a thumb and small claws."""
    p, H = Q.p, B.H
    A = p['arms']; s = a['side']
    wr, he = B.bhead(a['bones'][3]), B.btail(a['bones'][3])
    hb = a['bones'][3]
    dn = unit(he - wr); hr = A['hand'] * H
    c = wr + dn * hr * 1.05
    B.ellipsoid(c, (hr * 0.78, hr * 1.02, hr * 1.1), [hb], tag='hand', k=hr * 0.6)
    # knuckle row across the front-bottom of the fist
    for q in np.linspace(-1, 1, 4):
        kp = c + dn * hr * 0.7 + np.array([0, q * hr * 0.62, 0]) + np.array([s * hr * 0.25, 0, 0])
        B.ball(kp, hr * 0.32, [hb], tag='hand', k=hr * 0.2)
        if A.get('claws'):
            B.add(horn(kp + np.array([-s * hr * 0.35, 0, -hr * 0.1]), (-s, 0, -0.4), A['claws'] * H, hr * 0.12, n=4, sides=5,
                       tag='claw', mat='Gloss', bend_axis=(0, 1, 0), bend=s * 30).rigid(hb))
    # thumb wrapping over the front
    B.limb(c + np.array([-s * hr * 0.5, -hr * 0.55, hr * 0.35]), c + np.array([-s * hr * 0.2, -hr * 0.9, -hr * 0.15]),
           hr * 0.3, hr * 0.26, [hb], tag='hand', k=hr * 0.25)


# ====================================================================== head + tail
def make_head(B, Q):
    p, H = Q.p, B.H
    hd = dict(p['head'])
    preset = hd.pop('preset'); size = hd.pop('size') * H; pitch = hd.pop('pitch', 0); hd.pop('drop', None)
    nt = Q.lm['neck_top']
    a = math.radians(pitch)
    fwd = np.array([0, -math.cos(a), math.sin(a)])
    c = nt + np.array([0, -size * 0.25, size * 0.6])
    F = Frame(c, fwd, (0, 0, 1))
    B.bone('head', nt, c + fwd * size * 1.2 + np.array([0, 0, size * 0.2]), 'neck')
    lm = head(B, F, preset, size=size, **hd)
    Q.frame = F
    return lm


def tail(B, Q):
    p, H = Q.p, B.H
    t = p['tail']
    droop = math.radians(t.get('droop', 45))
    d = np.array([0, math.cos(droop), -math.sin(droop)])
    Q.tail, pts = make_tail(B, Q.lm['rump'], d, t['len'] * H, t['r'] * H, t.get('kind', 'long'), t.get('bones', 3), 'hips',
                            curl=t.get('curl', 0))
    Q.lm['tail_pts'] = pts; Q.lm['tail_tip'] = pts[-1]


# ====================================================================== gear
def _col(B, g, default):
    c = g.get('col', default)
    return B.C[c] if isinstance(c, str) and c in B.C else (rgb(c) if isinstance(c, str) else np.asarray(c, float))


def g_kasa(B, Q, g):
    """Conical straw hat sitting down on the crown, tilted back / sideways, with a woven look, binding rings, an
    optional ragged rim and a chin cord."""
    lm = Q.lm['head']; F = Q.frame; s = lm['size']
    R = g.get('r', 2.0) * s; h = g.get('h', 0.7) * s
    tb, ts = g.get('tilt', (10, 8))
    up = rot_axis(F.left, -tb) @ (rot_axis(F.fwd, ts) @ F.up)
    # seat it: the cone's inside meets the skull on a ring ~0.62 s from the crown axis
    seat = 0.62 * s
    drop = h * (1 - (seat / R) ** 1.1)
    top = lm['crown'] - up * (0.22 * s - g.get('lift', 0.0) * s) - up * drop
    rng = np.random.default_rng(g.get('seed', 2))
    n = 28
    e1 = unit(np.cross(up, F.fwd)); e2 = np.cross(up, e1)
    V = [top + up * h]; F_ = []
    rings = [0.12, 0.45, 0.8, 1.0]
    for ri, rr in enumerate(rings):
        for k in range(n):
            a = 2 * math.pi * k / n
            rad = R * rr
            if rr == 1.0 and g.get('ragged', 0): rad *= 1 - g['ragged'] * 0.12 * rng.random()
            V.append(top + up * h * (1 - rr ** 1.1) + (e1 * math.cos(a) + e2 * math.sin(a)) * rad)
    # underside (a little inside the upper cone)
    base = len(V)
    for k in range(n):
        a = 2 * math.pi * k / n
        V.append(top + up * (h * 0.25) + (e1 * math.cos(a) + e2 * math.sin(a)) * R * 0.3)
    for k in range(n): F_.append((0, 1 + k, 1 + (k + 1) % n))
    for ri in range(len(rings) - 1):
        a0, a1 = 1 + ri * n, 1 + (ri + 1) * n
        for k in range(n): F_.append((a0 + k, a1 + k, a1 + (k + 1) % n, a0 + (k + 1) % n))
    rim = 1 + (len(rings) - 1) * n
    for k in range(n): F_.append((rim + k, base + k, base + (k + 1) % n, rim + (k + 1) % n))
    F_.append(tuple(base + k for k in range(n))[::-1])
    from core import Part
    part = Part(V, F_, 'Cloth', 'hat').rigid('head')
    B.add(part)
    Q.lm['hat'] = dict(top=top, up=up, R=R, h=h)
    if g.get('cord', True):  # chin cord from the brim's inside down under the jaw
        chin = lm.get('chin', F.p(0, 0.6 * s, -0.8 * s))
        for sd in (1, -1):
            a0 = top + up * h * (1 - (0.75 * s / R) ** 1.1) + (F.left * sd) * 0.75 * s
            mid = F.p(sd * 0.72 * s, 0.15 * s, -0.55 * s)
            pts = np.array([a0, (a0 + mid) / 2 + F.left * sd * 0.08 * s, mid, (mid + chin) / 2 + F.left * sd * 0.1 * s - F.up * 0.1 * s,
                            chin - F.up * 0.06 * s])
            B.add(tube(pts, np.full(5, 0.028 * s), 5, mat='Cloth', tag='cord').rigid('head'))
        B.C.setdefault('cord', shade(_col(B, g, 'straw'), 0.45))
    col = _col(B, g, 'straw')

    def paint(pc):  # radial weave strips, darker concentric binding rings, a darker weathered crown
        q = pc.P - top
        ang = np.arctan2(q @ e2, q @ e1); rad = np.linalg.norm(q - np.outer(q @ up, up), axis=1) / R
        weave = 0.88 + 0.12 * np.cos(ang * 40)
        rings_ = 1 - 0.3 * sstep(0.6, 0.9, np.cos(rad * 2 * math.pi * 3.5))
        c = col[None, :] * (weave * rings_)[:, None] * (0.8 + 0.2 * sstep(0.1, 0.5, rad))[:, None]
        pc.put(c, pc.tag('hat'))
    B.painter(paint)


def g_sash(B, Q, g):
    """A cloth band round the waist, knotted at the front left with two hanging tails."""
    H = Q.H
    z = g.get('z', 0.5) * H
    c = Q.lm['spine_axis'](z)
    band = B.band(c, (0, 0, 1), g.get('width', 0.05) * H, 0.012 * H, ['hips', 'spine'], tags=('pelvis', 'belly', 'chest'),
                  tag='sash', lean=Q.p['body']['lean'] * 0.5, gap=0.003 * H)
    B.add(band)
    ring = band.ring
    kn = ring[np.argmin(ring[:, 1] - ring[:, 0] * 0.8)]            # front-left
    B.add(ball_part(kn + unit(kn - c) * 0.012 * H, 0.03 * H, 10, 6, scale=(1.1, 0.8, 0.9), mat='Cloth', tag='sash').follow(['hips', 'spine']))
    tl = g.get('tails', 0.2) * H
    for q, ang in ((0.0, 8), (0.03 * H, -14)):
        d = unit(np.array([math.sin(math.radians(ang)) + 0.25, -0.2, -1]))
        root = kn + unit(kn - c) * 0.02 * H + np.array([q * 0.3, 0, -0.01 * H])
        pts = np.array([root + d * tl * u + np.array([0.0, -0.01 * H * math.sin(u * 3), 0]) for u in np.linspace(0, 1, 5)])
        B.add(blade(pts, np.linspace(0.035, 0.028, 5) * H, unit(kn - c), 0.18, mat='Cloth', tag='sash').follow(['hips', 'thigh_L']))
    B.C.setdefault('sash', _col(B, g, 'cloth'))


def g_cape(B, Q, g):
    """A short ragged cape hanging from the shoulders down the back, on two cape bones that swing."""
    H = Q.H
    L = g.get('len', 0.3) * H; W = g.get('width', 1.0)
    sl, sr = Q.lm['shoulder_L'], Q.lm['shoulder_R']
    top_c = (sl + sr) / 2 + np.array([0, 0.03 * H, 0.03 * H])
    B.bone('cape1', top_c + np.array([0, 0.05 * H, 0]), top_c + np.array([0, 0.08 * H, -L * 0.5]), 'chest')
    B.bone('cape2', B.btail('cape1'), B.btail('cape1') + np.array([0, 0.03 * H, -L * 0.5]), 'cape1')
    rng = np.random.default_rng(g.get('seed', 7))
    m = 11; rows = 6
    A_, B_ = [], []
    r0 = Q.p['arms']['r'][0] * H
    mid = Q.lm['neck_base'] + np.array([0, 0.05 * H, -0.01 * H])
    for j in range(m):
        u = -1 + 2 * j / (m - 1)
        sp = sl if u > 0 else sr
        tip = sp + np.array([0, 0.015 * H, r0 * 1.15])            # on top of the deltoid
        p0 = mid * (1 - u * u) + tip * (u * u) + np.array([0, 0.02 * H * (1 - u * u), 0.01 * H * (1 - u * u)])
        rag = 1 - g.get('ragged', 0.3) * rng.random() * (0.3 + 0.7 * abs(math.sin(j * 1.7)))
        bot = np.array([p0[0] * (1 + g.get('flare', 0.25)), p0[1] + 0.08 * H, p0[2] - L * rag])
        A_.append(p0); B_.append(bot)
    A_, B_ = np.array(A_), np.array(B_)
    # push the cape outside the back / buttocks along its length
    G = []
    for i in range(rows + 1):
        v = i / rows
        row = A_ * (1 - v) + B_ * v
        for j in range(m):
            q = B.surface(row[j] - np.array([0, 0.2 * H, 0]), (0, 1, 0), depth=-0.015 * H, span=0.35 * H,
                          tags=('pelvis', 'belly', 'chest', 'shoulder', 'tail'))
            if q[1] > row[j][1]: row[j][1] = q[1]
        G.append(row)
    G = np.array(G)
    part = sheet(G[0], G[-1], rows, 0.008 * H, mat='Cloth', tag='cape')
    part.V[: (rows + 1) * m] = G.reshape(-1, 3) + part.normals.reshape(-1, 3) * 0.004 * H
    part.V[(rows + 1) * m:] = G.reshape(-1, 3) - part.normals.reshape(-1, 3) * 0.004 * H
    B.add(part.follow(['chest', 'cape1', 'cape2'], falloff=6.0))
    if g.get('collar', True):
        c = (sl + sr) / 2 + np.array([0, 0.0, 0.0])
        B.add(B.band(Q.lm['neck_base'] + np.array([0, 0, 0.005 * H]), unit(Q.lm['neck_top'] - Q.lm['neck_base']), 0.04 * H, 0.014 * H,
                     ['chest', 'neck'], tags=('neck', 'chest', 'shoulder'), tag='cape', gap=0.004 * H))
    Q.cape = ['cape1', 'cape2']


def g_skirt(B, Q, g):
    """Hakama / loincloth / armour tassets from the waist: a flared tube (or front / back panels) that follows the thighs."""
    H = Q.H
    z0 = g.get('z', 0.46) * H; L = g.get('len', 0.22) * H; fl = g.get('flare', 0.3)
    c0 = Q.lm['spine_axis'](z0)
    n = 24; rows = 5
    ring0 = np.array([B.surface(c0, (math.sin(2 * math.pi * k / n), -math.cos(2 * math.pi * k / n), 0), depth=-0.006 * H,
                                span=0.4 * H, tags=('pelvis', 'belly')) for k in range(n)])
    V, F_ = [], []
    for i in range(rows + 1):
        v = i / rows
        for k in range(n):
            q = ring0[k]; out = unit((q - c0) * [1, 1, 0])
            V.append(q + out * fl * L * v ** 1.2 + np.array([0, 0, -L * v]))
    V = np.array(V)
    th = 0.008 * H
    Vin = V - np.concatenate([unit((V - np.array([c0[0], c0[1], 0])) * [1, 1, 0])]) * th
    Vall = np.concatenate([V, Vin]); m1 = len(V)
    for i in range(rows):
        for k in range(n):
            a, b = i * n + k, i * n + (k + 1) % n
            F_.append((a, b, b + n, a + n)); F_.append((m1 + a, m1 + a + n, m1 + b + n, m1 + b))
    for k in range(n):
        a, b = k, (k + 1) % n
        F_.append((a, m1 + a, m1 + b, b))
        a2, b2 = rows * n + k, rows * n + (k + 1) % n
        F_.append((a2, b2, m1 + b2, m1 + a2))
    from core import Part
    part = Part(Vall, F_, 'Cloth', g.get('tag', 'skirt'))
    if g.get('split'):  # front and back panels only: drop the faces on the sides
        keep = []
        for f in part.F:
            cx = np.mean([abs(part.V[i][0]) for i in f])
            if cx < Q.p['legs']['x'] * H * 1.2: keep.append(f)
        part.F = keep
    B.add(part.follow(['hips', 'thigh_L', 'thigh_R'], falloff=5.0))


def g_wraps(B, Q, g):
    H = Q.H
    for where in g.get('where', ('wrist',)):
        if where == 'wrist':
            for a in Q.arms:
                fo = a['bones'][2]; w0, w1 = B.bhead(fo), B.btail(fo)
                for u in (0.72, 0.86):
                    c = w0 + (w1 - w0) * u
                    B.add(B.band(c, w1 - w0, g.get('width', 0.022) * H, 0.006 * H, [fo], tags=('arm',), tag='wrap', gap=0.002 * H, span=0.1 * H))
        if where == 'ankle':
            for lg in Q.legs:
                sh_ = lg['bones'][1]; k0, k1 = B.bhead(sh_), B.btail(sh_)
                for u in (0.7, 0.85):
                    c = k0 + (k1 - k0) * u
                    B.add(B.band(c, k1 - k0, g.get('width', 0.022) * H, 0.006 * H, [sh_], tags=('leg',), tag='wrap', gap=0.002 * H, span=0.1 * H))
    B.C.setdefault('wrap', _col(B, g, 'cloth2'))


def g_headband(B, Q, g):
    lm = Q.lm['head']; F = Q.frame; s = lm['size']
    c = F.p(0, -0.05 * s, 0.35 * s)
    band = B.band(c, F.up, g.get('width', 0.18) * s, 0.05 * s, ['head'], tags=('head',), tag='headband', gap=0.01 * s, span=2 * s)
    B.add(band)
    if g.get('tails', 0.8):
        back = band.ring[np.argmax(band.ring @ F.fwd * -1)]
        for q in (1, -1):
            d = unit(-F.fwd * 0.7 - F.up * 0.8 + F.left * q * 0.3)
            pts = np.array([back + d * g['tails'] * s * u for u in np.linspace(0, 1, 5)])
            B.add(blade(pts, np.full(5, 0.16 * s), F.left, 0.2, mat='Cloth', tag='headband').follow(['head', 'neck']))


def g_pauldron(B, Q, g):
    H = Q.H
    for a in Q.arms:
        if side(a['side']) not in g.get('side', ('L', 'R')): continue
        sj = a['shoulder']; s = a['side']
        r = g.get('size', 0.07) * H
        for i in range(g.get('plates', 3)):
            c = sj + np.array([s * r * 0.35, 0, r * (0.5 - i * 0.42)])
            from core import shell
            pl = shell(c - np.array([0, r * 0.9, 0]), (0, 1, 0), np.array([-s * 0.8, 0, -0.6]), r * 1.8, r * (1.25 - i * 0.12),
                       cup=0.55, thick=0.12, n=5, m=6, pointed=0.0, mat='Metal', tag='armor', inner_tag='armor')
            B.add(pl.follow([a['bones'][0], a['bones'][1]], falloff=8.0))


def g_plate(B, Q, g):
    H = Q.H
    z = g.get('z', 0.62) * H
    c = Q.lm['spine_axis'](z)
    B.add(B.band(c, (0, 0, 1), g.get('h', 0.16) * H, 0.012 * H, ['chest', 'spine'], tags=('chest', 'belly'), mat='Metal',
                 tag='armor', lean=Q.p['body']['lean'], gap=0.006 * H))


GEAR = dict(kasa=g_kasa, sash=g_sash, cape=g_cape, skirt=g_skirt, wraps=g_wraps, headband=g_headband, pauldron=g_pauldron,
            plate=g_plate)


def preview_sword(Q):
    """A plain preview-only sword on weapon_R (never exported: the game hangs the real item model there)."""
    cls = (Q.weapon or {}).get('cls', 'katana')
    ln, gl = (Q.p.get('weapon') or {}).get('len'), (Q.p.get('weapon') or {}).get('grip')
    dl, dg = SWORDS.get(cls, (0.9, 0.25))
    ln, gl = ln or dl, gl or dg

    def fn(B, rig):
        import bpy
        from mathutils import Vector
        me = bpy.data.meshes.new('PreviewSword')
        w = 0.032
        # bone space: +Y along the blade from the grip centre, +X the cutting edge
        Vv = [(-w * 0.5, 0.1, -0.004), (w * 0.5, 0.1, -0.004), (w * 0.5, 0.1, 0.004), (-w * 0.5, 0.1, 0.004),
              (-w * 0.5, 0.1 + ln * 0.93, -0.003), (w * 0.2, 0.1 + ln, 0), (-w * 0.5, 0.1 + ln * 0.93, 0.003),
              (-0.016, -gl / 2, -0.016), (0.016, -gl / 2, -0.016), (0.016, 0.09, -0.016), (-0.016, 0.09, -0.016),
              (-0.016, -gl / 2, 0.016), (0.016, -gl / 2, 0.016), (0.016, 0.09, 0.016), (-0.016, 0.09, 0.016)]
        Ff = [(0, 1, 5, 4), (2, 3, 6, 5), (3, 0, 4, 6), (1, 2, 5), (0, 3, 2, 1),
              (7, 8, 9, 10), (11, 14, 13, 12), (7, 11, 12, 8), (8, 12, 13, 9), (9, 13, 14, 10), (10, 14, 11, 7)]
        me.from_pydata(Vv, [], Ff); me.update()
        m = bpy.data.materials.new('PreviewSteel'); m.use_nodes = True
        bs = m.node_tree.nodes.get('Principled BSDF'); bs.inputs['Base Color'].default_value = (0.75, 0.76, 0.78, 1)
        bs.inputs['Metallic'].default_value = 0.9; bs.inputs['Roughness'].default_value = 0.25
        me.materials.append(m)
        ob = bpy.data.objects.new('PreviewSword', me); bpy.context.scene.collection.objects.link(ob)
        ob.parent = rig; ob.parent_type = 'BONE'; ob.parent_bone = 'weapon_R'
        ob.location = Vector((0, -rig.data.bones['weapon_R'].length, 0))  # bone parenting starts at the tail
        return [ob]
    return fn


# ====================================================================== colour
def base_paint(Q):
    """Back / belly countershading, darker hands and feet, pale inner ears, cloth colours for the garments."""
    H = Q.H

    def fn(pc):
        C = pc.C
        main, belly = C['main'], C['belly']
        pc.fill(main)
        pc.put(shade(main, 1.1), pc.up(0.3, 0.9) * 0.4)
        front = np.clip(-(pc.N[:, 1]) * 1.4 - 0.2, 0, 1) * pc.tag('belly', 'chest', 'pelvis', 'neck')
        pc.put(belly, front * 0.85)
        pc.put(C.get('paws', shade(main, 0.6)), pc.tag('hand', 'foot') * 0.8)
        pc.put(C.get('hoof', shade(mix(main, C['detail'], 0.3), 0.3)), pc.tag('hoof', 'claw', 'nostril'))
        pc.put(C.get('nose', shade(C['detail'], 0.35)), pc.tag('nose'))
        pc.put(shade(main, 0.55), pc.tag('lid'))
        pc.put(mix(belly, np.array([0.55, 0.3, 0.3]), 0.35), pc.tag('ear_inner'))
        pc.put(C.get('horn', mix(C['detail'], np.array([0.9, 0.85, 0.75]), 0.5)), pc.tag('horn', 'teeth', 'tusk'))
        cl = pc.tag('sash', 'cape', 'skirt', 'headband')
        pc.put(C.get('sash', C['cloth']), pc.tag('sash'))
        pc.put(C['cloth'], pc.tag('cape', 'headband'))
        pc.put(C.get('skirt', C['cloth2']), pc.tag('skirt'))
        pc.put(C.get('wrap', C['cloth2']), pc.tag('wrap'))
        pc.put(C['metal'], pc.tag('armor'))
        pc.put(C.get('cord', shade(C['straw'], 0.45)), pc.tag('cord'))
        # cloth weave / wear: faint mottling and darker hems
        pc.col = pc.col * (1 + 0.06 * pc.noise(40 / H, 5, 2)[:, None] * cl[:, None])
        n = pc.noise(18 / H, 7, 3)
        pc.col = pc.col * (1 + 0.08 * n[:, None] * (1 - cl[:, None]))
    return fn


# ====================================================================== animation
def blade_rot(d, edge):
    """World rotation of weapon_R for a blade pointing along d with its cutting edge facing `edge`."""
    y = unit(d); x = np.asarray(edge, float); x = unit(x - y * (x @ y)); z = np.cross(x, y)
    return np.stack([x, y, z], 1)


class Body:
    """Posing helpers shared by the clips (all in the authored frame)."""
    def __init__(self, B, Q):
        self.B, self.Q, self.H = B, Q, B.H
        self.legs = {lg['side']: lg for lg in Q.legs}; self.arms = {a['side']: a for a in Q.arms}

    def foot(self, P, s, ball, pitch=0.0, toe=0.0):
        """Plant leg s's ball of the foot at `ball`; pitch lifts the heel (deg, + = heel up, - = toes up); the knee
        points forward. toe curls the toes (deg)."""
        lg = self.legs[s]; th, sh_, ft, tb = lg['bones']
        v = P.rest_tail(ft) - P.rest_head(ft)
        ankle = np.asarray(ball, float) - rot_x(pitch) @ v
        P.ik(th, sh_, ankle, (s * 0.12, -1, 0.05))
        P.point(ft, np.asarray(ball, float) - P.head(ft))
        P.keep(tb)
        if toe: P.rot(tb, x=toe)

    def settle(self, P, feet, slack=0.97):
        """Lower the body until both legs reach their targets with the knees still a little bent: feet = [(s, ball,
        pitch)] as for foot(). A target out of reach would leave the foot short of it, skidding."""
        for _ in range(3):
            worst = 0.0
            for s, ball, pitch in feet:
                th, sh_, ft, tb = self.legs[s]['bones']
                v = P.rest_tail(ft) - P.rest_head(ft)
                ankle = np.asarray(ball, float) - rot_x(pitch) @ v
                dv = P.head(th) - ankle; D = float(np.linalg.norm(dv))
                reach = (P.len(th) + P.len(sh_)) * slack
                if D > reach:
                    horiz = math.hypot(dv[0], dv[1])
                    worst = max(worst, dv[2] - math.sqrt(max(reach * reach - horiz * horiz, 0.0)))
            if worst <= 1e-5: return
            P.move('root', 0, 0, -worst)

    def wrist_for(self, P, s, grip, Rw):
        """Wrist position (and hand rotation) that puts the right fist's grip at `grip` with the sword at world
        rotation Rw."""
        a = self.arms[s]; hb = a['bones'][3]
        R_h0 = P.rest_rot(hb); R_w0 = P.rest_rot('weapon_R')
        Rh = Rw @ R_w0.T @ R_h0
        g_local = R_h0.T @ (self.Q.lm['grip'] - self.B.bhead(hb))
        return np.asarray(grip, float) - Rh @ g_local, Rh

    def sword(self, P, grip, d, edge, pole=(-0.6, 0.6, -0.5)):
        """Right arm IK: grip centre at `grip`, blade along d, cutting edge facing `edge`."""
        Rw = blade_rot(d, edge)
        wrist, Rh = self.wrist_for(P, -1, grip, Rw)
        a = self.arms[-1]
        P.ik(a['bones'][1], a['bones'][2], wrist, pole)
        P.orient(a['bones'][3], Rh)

    def fist(self, P, s, wrist, pole, hand_dir=None):
        """Arm s: wrist at `wrist` (IK), the hand pointing along hand_dir (default: continue the forearm)."""
        a = self.arms[s]
        P.ik(a['bones'][1], a['bones'][2], wrist, pole)
        if hand_dir is not None: P.point(a['bones'][3], hand_dir)

    def knuckle(self, P, s, knuck, pole):
        """Arm s knuckle-walking: the knuckles (hand tail) at `knuck`, the hand keeping its rest orientation."""
        a = self.arms[s]; hb = a['bones'][3]
        wrist = np.asarray(knuck, float) - (P.rest_tail(hb) - P.rest_head(hb))
        P.ik(a['bones'][1], a['bones'][2], wrist, pole)
        P.keep(hb)


SPEEDS = dict(upright=((1.4, 2.6), (3.5, 6.5)), brute=((1.2, 2.4), (3.0, 5.5)), knuckle=((1.2, 2.4), (3.0, 5.5)))


def _speed(B, Q, run):
    """Ground speed of the cycle (authored m/s): the definition's number (exported m/s at scale 1, what the GLB is
    stamped with) or 'game': what the game moves this beast at (core.game_speeds), within the shape's range SPEEDS."""
    g = Q.p['gait']; v = g['run_speed'] if run else g['speed']
    k = 1.0 / B.est_scale()
    if v != 'game': return float(v) * k
    lo, hi = SPEEDS.get(Q.p['shape'], ((1.4, 2.6), (3.0, 6.0)))[1 if run else 0]
    gs = game_speeds(B.id)
    if not gs or gs['airborne']: return (lo + hi) / 2 * k
    ideal = (gs['run'] if run else gs['walk']) / gs['scale']
    return float(np.clip(np.clip(ideal, lo, hi), ideal / 1.55, ideal / 0.72)) * k


def _leg_reach(B, Q, drop):
    """How far fore or aft of its rest spot (metres) a planted foot can be while the hip, lowered by `drop`, keeps the
    knee a little bent."""
    th, sh_, ft, tb = Q.legs[0]['bones']
    L = (np.linalg.norm(B.btail(th) - B.bhead(th)) + np.linalg.norm(B.btail(sh_) - B.bhead(sh_))) * 0.96
    hip, ank = B.bhead(th), B.bhead(ft)
    dz, dx = hip[2] - drop - ank[2], hip[0] - ank[0]
    return math.sqrt(max(L * L - dz * dz - dx * dx, 0.0)) - abs(ank[1] - hip[1]) * 0.5


def gait_setup(B, Q, run=False):
    """Walk / run cycle. It keeps the requested speed: the stance excursion A = speed x duty x T is held within the
    legs' reach by the cadence (walk) or by a shorter stance and a longer flight (run: duty < 0.5, both feet off the
    ground between steps), so the pelvis never has to drop to reach a foot (it used to sink until the thighs went
    through the ground)."""
    g = Q.p['gait']; H = B.H
    leg = Q.p['body']['hip'] * H
    speed = _speed(B, Q, run)
    duty = g.get('run_duty') or g['duty'] * 0.62 if run else g['duty']
    ret = g.get('ret', 0.3)
    ov = max(abs(swing_foot(duty + (1 - duty) * x, duty, 1.0, 0.0, ret)[0]) for x in np.linspace(0, 1, 41)) * 2
    amax = 2 * _leg_reach(B, Q, 0.03 * H + (0.03 * H if run else 0.0)) / max(ov, 1.0)
    A = min(g['stride'] * leg * (1.25 if run else 1.0), amax)  # how far a planted foot travels back during its stance
    fmin = 8 if run else 10
    frames = max(fmin, int(A / (duty * speed) * 30)); T = frames / 30.0
    A = speed * duty * T
    if A > amax * 1.001:
        if run: duty = max(0.2, amax / (speed * T)); A = speed * duty * T
        if A > amax * 1.001:
            speed = amax / (duty * T); A = amax
            log(f"{'run' if run else 'walk'}: the legs cannot reach that speed in {frames} frames: {speed * B.est_scale():.2f} m/s")
    return dict(duty=duty, A=A, T=T, frames=frames, speed=speed, stride=speed * T, lift=g['lift'] * leg * (1.3 if run else 1.0),
                bob=g['bob'] * H * (1.8 if run else 1.0), sway=g.get('sway', 0.012) * H, run=run, ret=ret, amax=amax)


def swing_arc(u, duty, A, lift, ret=0.3):
    """(dy, dz, s) for a foot at phase u: stance from -A/2 (front) to +A/2 (back), then an arc forward that leaves and
    lands still drifting back (quadruped.swing_foot), so the foot never skids and is not flung far behind at a run."""
    u = u % 1.0
    if u < duty: return A * (u / duty - 0.5), 0.0, -1.0
    s = (u - duty) / (1 - duty)
    return swing_foot(u, duty, A, 0.0, ret)[0], lift * math.sin(math.pi * s) ** 0.9, s


def clips(B, Q):
    p, H = Q.p, B.H
    Bd = Body(B, Q)
    shape = p['shape']
    GW = gait_setup(B, Q); GR = gait_setup(B, Q, run=True)
    B.meta.update(walk_speed=GW['speed'], walk_stride=GW['stride'], run_speed=GR['speed'], run_stride=GR['stride'])
    k = B.est_scale()
    log(f"walk {GW['speed'] * k:.2f} m/s {GW['frames']} frames, duty {GW['duty']:.2f}, stride {GW['stride'] * k:.2f} m; run "
        f"{GR['speed'] * k:.2f} m/s {GR['frames']} frames, duty {GR['duty']:.2f} (exported size, scale ~{k:.2f})")
    B.ground_chains += [([lg['bones'][3]], 0.001) for lg in Q.legs]   # the toes never curl into the ground
    tails = Q.tail; cape = getattr(Q, 'cape', [])
    armed = Q.weapon is not None
    knuckle = shape == 'knuckle'
    balls = {lg['side']: lg['ball'].copy() for lg in Q.legs}
    knucks = {a['side']: B.btail(a['bones'][3]) for a in Q.arms}
    grip0 = Q.lm['grip']; bd0, e0 = Q.blade_rest
    sh = {a['side']: a['shoulder'] for a in Q.arms}
    lean = p['body']['lean']
    crouch = 0.03 * H if shape != 'knuckle' else 0.0

    # guard pose of the sword arm, relative to the rest body (the chest carries it while walking)
    guard_grip = np.array([-0.07 * H, -0.2 * H, grip0[2] + 0.1 * H]) if not knuckle else grip0 + np.array([0.02 * H, -0.12 * H, 0.12 * H])
    guard_d = unit(np.array([0.25, -0.75, 0.6])); guard_e = unit(np.array([0.0, -0.5, -0.8]))

    def upper(P, bend=0.0, twist=0.0, side_=0.0):
        """Distribute a forward bend / twist / side lean over hips->spine->chest (degrees in total)."""
        for b, w in (('spine', 0.45), ('chest', 0.55)):
            P.rot(b, x=bend * w, y=twist * w, z=side_ * w)

    def arms_idle(P, t_amp=1.0, swing=0.0, sword=None):
        """Sword arm at guard (carried by the chest), left arm hanging with a swing (deg, + = forward)."""
        if armed:
            g, d, e = sword or (guard_grip, guard_d, guard_e)
            gw = P.carry('chest', g); dw = P.carry_rot('chest', blade_rot(d, e))
            Bd.sword(P, gw, dw[:, 1], dw[:, 0])
        else:
            a = Bd.arms[-1]
            P.rot(a['bones'][1], x=swing); P.rot(a['bones'][2], x=-12 - max(0, -swing) * 0.5)
        a = Bd.arms[1]
        P.rot(a['bones'][1], x=-swing); P.rot(a['bones'][2], x=-14 - max(0, swing) * 0.5)

    def secondary(P, t, amp=1.0, cyc=1):
        for i, tb in enumerate(tails):
            P.rot(tb, z=(4 + 3 * i) * amp * wave(t, -0.12 * (i + 1), cyc), x=3 * amp * wave(t, -0.1 * (i + 1), cyc * 2))
        for i, cb in enumerate(cape):
            P.rot(cb, x=-(4 + 3 * i) * amp - 3 * amp * wave(t, -0.15 * (i + 1), cyc * 2), z=2 * amp * wave(t, -0.2, cyc))

    # ---------------------------------------------------------------- Idle
    def idle(P, t):
        br = wave(t, 0, 2)                       # breathing, twice per clip
        shift = wave(t, 0.0, 1)                  # weight shift left / right once per clip
        P.move('root', 0.008 * H * shift, 0, -crouch - 0.004 * H * (0.5 + 0.5 * br))
        P.rot('hips', z=-1.5 * shift)
        upper(P, bend=1.5 * br, side_=1.2 * shift)
        look = math.sin(2 * math.pi * t)
        P.rot('neck', x=-2 * br, z=5 * look); P.rot('head', z=6 * look, y=-3 * look, x=2 * wave(t, 0.3, 2))
        P.rot('jaw', x=1.5 * (0.5 - 0.5 * br))     # (x > 0 opens the jaw)
        for e, sg in (('ear_L', 1), ('ear_R', -1)):
            fl = pulse(t, 0.3 if sg > 0 else 0.62, 0.34 if sg > 0 else 0.66, 0.42 if sg > 0 else 0.74)
            P.rot(e, x=-16 * fl, z=sg * 10 * fl)
        if knuckle:
            for s in (1, -1):
                if not (armed and s < 0): Bd.knuckle(P, s, knucks[s], (s * 0.3, 1, 0))
            if armed: arms_idle(P)
        else:
            arms_idle(P, swing=2 * br)
        secondary(P, t, 0.8, 2)
        for s in (1, -1): Bd.foot(P, s, balls[s])

    # ---------------------------------------------------------------- Walk / Run
    def locomotion(P, t, G):
        duty, A, lift = G['duty'], G['A'], G['lift']
        run = G['run']
        ph = {1: 0.0, -1: 0.5}                      # left foot strikes at t = 0, the right at 0.5
        # pelvis: vaulting walk (highest at mid-stance) or springy run (lowest at mid-stance), sway over the stance foot
        mid = duty / 2
        bob = G['bob'] * math.cos(4 * math.pi * (t - mid)) * (1 if duty >= 0.5 else -1)
        sway = G['sway'] * math.cos(2 * math.pi * (t - mid))
        P.move('root', sway, 0, bob - crouch - (0.03 * H if run else 0.0))
        # the pelvis turns with the forward leg and drops on the swinging side; the chest counter-turns
        P.rot('hips', y=-7 * wave(t, 0.25), z=3 * math.cos(2 * math.pi * (t - mid)))
        upper(P, bend=(12 if run else 3) + (lean * 0.1), twist=9 * wave(t, 0.25), side_=-2 * math.cos(2 * math.pi * (t - mid)))
        P.rot('neck', y=4 * wave(t, 0.25), x=-(8 if run else 2)); P.rot('head', x=1.5 * math.cos(4 * math.pi * (t - mid)))
        for e in ('ear_L', 'ear_R'): P.rot(e, x=5 * wave(t, 0.2, 2))
        feet = []
        for s in (1, -1):
            dy, dz, sw = swing_arc(t - ph[s], duty, A, lift)
            b = balls[s] + np.array([0, dy, dz])
            pitch = 0.0
            u = (t - ph[s]) % 1.0
            if sw < 0: pitch = 32 * ramp(u / duty, 0.72, 1.0)            # heel rises before toe-off
            else: pitch = 32 * (1 - ramp(sw, 0.0, 0.35)) - 14 * pulse(sw, 0.5, 0.85, 1.0)
            feet.append((s, b, pitch, 18 * pulse(sw, 0.0, 0.2, 0.6) if sw >= 0 else 0))
        Bd.settle(P, [f[:3] for f in feet])                               # (a long stride: the pelvis dips to reach)
        for s, b, pitch, toe in feet: Bd.foot(P, s, b, pitch, toe=toe)
        # arms: opposite to the legs (the left arm forward when the right leg is)
        swing = -(35 if run else 20) * wave(t, 0.25)          # + = left arm forward (the right leg is forward)
        if knuckle:
            for s in (1, -1):
                if armed and s < 0: continue
                dy, dz, sw = swing_arc(t - ph[-s] - 0.25, duty, A * 0.9, lift * 0.8)
                Bd.knuckle(P, s, knucks[s] + np.array([0, dy, dz]), (s * 0.3, 1, 0))
            if armed: arms_idle(P)
        else:
            arms_idle(P, swing=swing)
        secondary(P, t, 1.4 if run else 1.0, 2)

    def walk(P, t): locomotion(P, t, GW)
    def run(P, t): locomotion(P, t, GR)

    # ---------------------------------------------------------------- Attack
    atk = p['attack']
    if atk == 'cut':
        # a diagonal down-cut (kesa-giri): the sword rises over the right shoulder while the body coils right,
        # then whips down across the front to the left hip with a step, and settles back into guard
        g_w = np.array([-0.16 * H, 0.06 * H, sh[-1][2] + 0.14 * H]); d_w = unit(np.array([-0.25, 0.6, 0.6])); e_w = unit(np.array([0.1, -0.9, 0.4]))
        g_s = np.array([0.02 * H, -0.3 * H, sh[-1][2] - 0.12 * H]); d_s = unit(np.array([0.5, -0.8, -0.2])); e_s = unit(np.array([0.3, 0.0, -1.0]))
        g_f = np.array([0.12 * H, -0.2 * H, Q.lm['pelvis'][2] + 0.02 * H]); d_f = unit(np.array([0.7, -0.2, -0.65])); e_f = unit(np.array([0.5, 0.6, -0.4]))
        keys = [(0.0, dict(g=guard_grip, d=guard_d, e=guard_e, tw=0.0, bend=0.0, lean=0.0, dz=0.0, step=0.0, pl=np.array([-0.6, 0.6, -0.5]))),
                (0.57, dict(g=g_w, d=d_w, e=e_w, tw=-24.0, bend=-6.0, lean=0.03 * H, dz=-0.02 * H, step=0.0, pl=np.array([-1.0, 0.2, 0.2]))),
                (0.66, dict(g=g_s, d=d_s, e=e_s, tw=18.0, bend=16.0, lean=-0.1 * H, dz=-0.05 * H, step=1.0, pl=np.array([-0.7, 0.3, -0.8]))),
                (0.76, dict(g=g_f, d=d_f, e=e_f, tw=26.0, bend=18.0, lean=-0.11 * H, dz=-0.055 * H, step=1.0, pl=np.array([-0.5, 0.5, -0.8]))),
                (1.0, dict(g=guard_grip, d=guard_d, e=guard_e, tw=0.0, bend=0.0, lean=0.0, dz=0.0, step=0.0, pl=np.array([-0.6, 0.6, -0.5])))]

    def attack(P, t):
        a, s_ = attack_curve(t)
        if atk == 'cut':
            k = keyframes(t, keys)
            P.move('root', 0, k['lean'], k['dz'] - crouch)
            upper(P, bend=k['bend'], twist=k['tw'])
            P.rot('hips', y=k['tw'] * 0.4)
            P.rot('neck', y=-k['tw'] * 0.5, x=-k['bend'] * 0.3); P.rot('head', y=-k['tw'] * 0.3, x=-k['bend'] * 0.2)
            gw = k['g'] + np.array([0, k['lean'] * 0.6, k['dz']])
            Bd.sword(P, gw, k['d'], k['e'], pole=k['pl'])
            # the free arm swings out for balance
            a_ = Bd.arms[1]
            P.rot(a_['bones'][1], x=-25 * a + 30 * s_, z=-30 * a - 10 * s_); P.rot(a_['bones'][2], x=-30 * a - 20 * s_)
            step = k['step']                          # the right foot steps in with the cut and back after it
            lift = 0.06 * H * math.sin(math.pi * min(1, max(0, (t - 0.57) / 0.09))) * (t < 0.66)                 + 0.05 * H * math.sin(math.pi * min(1, max(0, (t - 0.8) / 0.18))) * (t > 0.8)
            Bd.foot(P, -1, balls[-1] + np.array([0, -0.16 * H * step, lift]))
            Bd.foot(P, 1, balls[1], pitch=14 * step)
            for e in ('ear_L', 'ear_R'): P.rot(e, x=20 * a)
            P.rot('jaw', x=22 * pulse(t, 0.35, 0.57, 0.8))     # a battle cry through the cut
        else:
            if atk == 'smash':
                # both fists rise overhead, the body rears back, then slams down in front
                P.move('root', 0, 0.04 * H * a - 0.1 * H * s_, -crouch - 0.02 * H * a - 0.06 * H * s_)
                upper(P, bend=-14 * a + 34 * s_)
                P.rot('neck', x=10 * a - 16 * s_)
                for side_ in (1, -1):
                    a_ = Bd.arms[side_]
                    P.rot(a_['bones'][1], x=-150 * a - 70 * s_, z=side_ * 10 * a); P.rot(a_['bones'][2], x=-40 * a - 10 * s_)
            else:  # claw swipe with the right arm
                P.move('root', 0, 0.03 * H * a - 0.08 * H * s_, -crouch - 0.02 * H * (a + s_))
                upper(P, bend=-4 * a + 16 * s_, twist=-25 * a + 30 * s_)
                a_ = Bd.arms[-1]
                P.rot(a_['bones'][1], x=-110 * a - 40 * s_, z=40 * a - 60 * s_); P.rot(a_['bones'][2], x=-60 * a + 30 * s_)
                a_ = Bd.arms[1]
                P.rot(a_['bones'][1], x=-30 * a + 20 * s_); P.rot(a_['bones'][2], x=-40 * a)
            P.rot('jaw', x=28 * pulse(t, 0.35, 0.57, 0.85))
            Bd.foot(P, -1, balls[-1] + np.array([0, -0.12 * H * s_, 0])); Bd.foot(P, 1, balls[1])
        secondary(P, t, 1.2, 1)

    # ---------------------------------------------------------------- Hit / Death
    def hit(P, t):
        k = pulse(t, 0.0, 0.25, 1.0)
        P.move('root', 0, 0.04 * H * k, -crouch - 0.02 * H * k)
        upper(P, bend=-12 * k, twist=6 * k, side_=4 * k)
        P.rot('neck', x=-10 * k, z=6 * k); P.rot('head', x=-8 * k, y=5 * k)
        P.rot('jaw', x=14 * k)
        for e in ('ear_L', 'ear_R'): P.rot(e, x=28 * k)
        if armed:
            arms_idle(P, sword=(guard_grip + np.array([0, 0.06 * H, 0.08 * H]) * k, guard_d, guard_e))
        else:
            arms_idle(P, swing=-18 * k)
        secondary(P, t, 1.0 + k, 1)
        for s in (1, -1): Bd.foot(P, s, balls[s])

    pelvis_d = p['body']['pelvis'][1] * H
    hip = Q.lm['pelvis'][2]

    def death(P, t):
        st = ramp(t, 0.0, 0.3)                     # stagger back half a step
        fall = ramp(t, 0.18, 0.8) ** 1.3           # then topple onto the back
        ang = 84 * fall
        # the root pivots at the ground under the pelvis: slide it so the pelvis lands a little behind the feet,
        # resting on its own thickness
        P.move('root', 0, 0.05 * H * st - 0.45 * hip * fall,
               -crouch * (1 - fall) - 0.03 * H * st * (1 - fall) + (pelvis_d * 0.95 - hip * math.cos(math.radians(84))) * fall
               + 0.015 * H * pulse(t, 0.8, 0.86, 0.96))
        P.rot('root', x=-ang)
        upper(P, bend=-10 * st + 14 * fall, twist=10 * fall)
        P.rot('neck', x=16 * fall, z=12 * fall); P.rot('head', z=18 * ramp(t, 0.6, 1.0), x=-8 * fall)
        P.rot('jaw', x=16 * ramp(t, 0.55, 0.9))
        for e in ('ear_L', 'ear_R'): P.rot(e, x=25 * fall)
        for i, tb in enumerate(tails): P.rot(tb, x=-12 * fall, z=8 * fall)
        for i, cb in enumerate(cape): P.rot(cb, x=30 * fall)
        for s in (1, -1):                          # arms flung out, then limp beside the body
            a_ = Bd.arms[s]
            P.rot(a_['bones'][1], x=-50 * fall - 25 * st, z=s * -55 * fall); P.rot(a_['bones'][2], x=-25 * fall)
        for s in (1, -1):                          # feet stay down (flat: a heel-down pitch about the ball sank the heels
            Bd.foot(P, s, balls[s] + np.array([s * 0.02 * H * fall, 0.03 * H * st - 0.02 * H * fall, 0]))   # into the ground)

    B.clip('Idle', 3.0, idle)
    B.clip('Walk', GW['T'], walk)
    B.clip('Run', GR['T'], run)
    B.clip('Attack', 1.25, attack, loop=False)
    B.clip('Hit', 0.4, hit, loop=False)
    B.clip('Death', 1.2, death, loop=False)
