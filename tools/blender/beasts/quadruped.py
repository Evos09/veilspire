"""
Quadruped body plan (Author: Claude): four-legged mammals and reptiles.

A creature definition (creatures_g*.py) is a dict handed to build(cid, d). Every length is a fraction of the spec
height H (metres) unless it says otherwise; anything left out comes from the sub-shape preset SHAPES[shape]
(shape defaults to the spec's "shape"):

  'hoofed'  boar, stag, oryx, ox, behemoth: cannon bones, hooves, trotting gait, 'gore' attack
  'paw'     fox, wolf, hound, panther, lion: digitigrade paws with claws, trotting gait, 'bite' attack
  'sprawl'  lizard, salamander, newt: low body, elbows out, S-bending spine, 'bite' attack
  'hopper'  hare: huge hind legs and long hind feet, small front legs, bounding gait, 'stomp' attack
  'otter'   otter, weasel: long low body, short legs, webbed paws, bounding gait, 'bite' attack

  d = dict(
    shape='hoofed',
    body=dict(withers, croup,        back height at the shoulders / hips
              length,                shoulder joint -> hip joint
              chest=(w, d), belly=(w, d), hips=(w, d),   half-width / half-depth of the torso at 3 stations
              bottom,                height of the chest floor;  sag: extra belly drop
              hump,                  shoulder hump (boar, bison);  front / rear: chest / rump overhang
              k),                    torso blend radius
    legs=dict(fh, hh,                shoulder / hip joint heights (leg length)
              fx, hx,                half stance width of the front / hind feet
              fr=(top, elbow, wrist, fetlock), hr=(...)   radii along the front / hind leg
              foot='hoof' | 'paw' | 'claw' | 'web',  toe (toe length), claws (claw length, 0 = none),
              splay),                sprawl: sideways reach of the upper leg
    neck=dict(len, angle (deg above horizontal), r=(base, top)),
    head=dict(preset (core.HEADS key), size (cranium radius), pitch (deg, - = nose down), drop, + any HEAD_BASE override),
    tail=dict(kind='tuft' | 'bushy' | 'long' | 'thick' | 'whip' | 'stub' | 'none', len, r, droop (deg below horizontal),
              curl (deg, + = the tip curls up), bones (2..6)),   (core.make_tail)
    fur=dict(amount, freq, flow) or None,   sculpted fur clumps on the torso / neck / upper legs
    gait=dict(walk='trot' | 'walk' | 'pace' | 'bound', run='gallop' | 'bound' | 'trot',
              speed, run_speed     m/s at scale 1, or 'game' (the presets): what the game moves this beast at
                                   (core.game_speeds), so the clip plays at 1.0, kept within the shape's range (SPEEDS)
              duty,                fraction of the walk cycle a foot is down (run_duty: the run's; default 0.22 gallop,
                                   0.3 bound, a sprawler's trot 0.72 x duty)
              stride,              stance excursion as a fraction of the front leg height fh (x 1.35 for the run)
              lift, bob,           swing foot lift (x fh), body bob (x H)
              walk_frames, run_frames   cycle length (default: from the excursion, within FRAMES: a sprawler walks in
                                   14-18 frames and runs in 10-12)
              hop, flex, pitch,    gallop / bound: the body's rise in the flight (x H), spine arch (deg), body rock (deg)
              lat, scap, ret)      lateral spine wave (deg; sprawlers 22 / 25: the S-bend), shoulder-blade swing,
                                   how fast the swing foot still drifts back as it lifts and lands (x ground speed)
              The cycle always keeps its speed: when the excursion it needs is beyond the legs' reach (with a
              sprawler's girdle swing) the stance gets shorter and the flight longer (a flying trot, a gallop with
              two suspensions). The body sits down by a smooth envelope just far enough for every planted foot.
    attack='gore' | 'bite' | 'swipe' | 'stomp',   (a sprawler's bite is a low lunge; a bite gapes widest at the strike)
    features=[fn(B, Q), ...],        extra modelling after the body (horns, ridges, shells...); Q is the Rig below
    paint=fn(pc),                    extra painter run after the plan's base colouring (see core.PaintCtx)
    colors=dict(nose='#..', ...),    extra named colours for painters (merged into B.C); the base painter uses
                                     'nose', 'socks' (lower legs), 'hoof' (hooves, claws), 'horn' (horns, teeth, tusks)
    mats=dict(Glow=dict(strength=4)),
    tune=fn(B, Q),                   last-chance hook before finish (B.res, B.tri_budget, B.cam...)
  )

The Rig Q gives features the anatomy: Q.H, Q.lm (landmarks: 'head' dict from core.head, 'neck_base', 'rump',
'tail_tip', 'withers', 'feet' {key: rest fetlock}), Q.back(t) -> (point on the back skin, spine bone) for t in 0..1
(0 = withers, 1 = rump), Q.spine = ['hips', 'spine', 'chest'], Q.neck, Q.tail (bone lists), Q.legs (dicts), Q.frame
(head core.Frame), Q.p (the merged definition).

Bones: root (non-deform, on the ground) > hips > tail1.. / h_upper_L > h_lower_L > h_foot_L > h_toe_L;
root > spine > chest > neck1 > neck2 > head > jaw, ear_L / ear_R; chest > f_scap_L > f_upper_L > f_lower_L > f_foot_L
> f_toe_L (and _R). Clips: Idle, Walk, Run, Attack, Hit, Death (feet planted by IK; no sliding: the stance foot moves
back exactly at the walk speed, and the swing leaves and lands drifting back - see swing_foot). B.contacts holds the
fetlocks, so finish() reports any foot slide. Death: paw / hoofed / hopper / otter beasts roll onto their right side,
sprawlers belly-flop; core's last pass rests the torso on the ground and swings the neck, head, legs (B.death_chains)
and tail onto it. The toes are B.ground_chains (they never curl into the ground). The jaw opens with x > 0.
Gait helpers for definitions: gait(B, Q, which) -> G, locomotion(P, Q, t, G) poses a frame, gait_body / crouch /
swing_foot are its parts; the older stand / settle / plant / foot_cycle / swing_y / PHASES are unchanged.
"""
import math

import numpy as np

from core import (Beast, Frame, V, attack_curve, ball_part, carried, ease, fur, game_speeds, grounded, head, horn, log, make_tail,
                  merge, mix, pulse, ramp, rgb, rot_x, shade, side, skinned, spec, sstep, strands, tube, unit, wave)

SHAPES = {
    'hoofed': dict(
        body=dict(withers=0.8, croup=0.76, length=0.78, chest=(0.17, 0.2), belly=(0.17, 0.19), hips=(0.15, 0.17),
                  bottom=0.38, sag=0.0, hump=0.0, front=0.14, rear=0.12, k=0.06),
        legs=dict(fh=0.52, hh=0.6, fx=0.1, hx=0.1, fr=(0.08, 0.045, 0.032, 0.03), hr=(0.1, 0.055, 0.032, 0.03),
                  foot='hoof', toe=0.07, claws=0.0, splay=0.0),
        neck=dict(len=0.24, angle=40, r=(0.11, 0.075)),
        head=dict(preset='deer', size=0.1, pitch=-20, drop=0.0),
        tail=dict(kind='tuft', len=0.28, r=0.025, droop=65, curl=0, bones=3),
        fur=dict(amount=0.004, freq=34, flow=(0, 1, -0.4)),
        gait=dict(walk='trot', run='gallop', speed='game', duty=0.52, stride=0.8, lift=0.09, bob=0.012, run_speed='game'),
        attack='gore'),
    'paw': dict(
        body=dict(withers=0.78, croup=0.76, length=0.72, chest=(0.14, 0.19), belly=(0.12, 0.14), hips=(0.13, 0.15),
                  bottom=0.42, sag=-0.02, hump=0.0, front=0.12, rear=0.1, k=0.06),
        legs=dict(fh=0.55, hh=0.6, fx=0.085, hx=0.09, fr=(0.075, 0.042, 0.03, 0.034), hr=(0.1, 0.05, 0.03, 0.034),
                  foot='paw', toe=0.075, claws=0.035, splay=0.0),
        neck=dict(len=0.22, angle=42, r=(0.1, 0.07)),
        head=dict(preset='canine', size=0.1, pitch=-8, drop=0.0),
        tail=dict(kind='bushy', len=0.5, r=0.06, droop=55, curl=15, bones=4),
        fur=dict(amount=0.006, freq=30, flow=(0, 1, -0.5)),
        gait=dict(walk='trot', run='gallop', speed='game', duty=0.5, stride=0.85, lift=0.1, bob=0.01, run_speed='game'),
        attack='bite'),
    'sprawl': dict(
        body=dict(withers=0.52, croup=0.5, length=0.95, chest=(0.2, 0.14), belly=(0.24, 0.15), hips=(0.19, 0.13),
                  bottom=0.2, sag=0.02, hump=0.0, front=0.2, rear=0.14, k=0.08),
        legs=dict(fh=0.34, hh=0.34, fx=0.42, hx=0.42, fr=(0.075, 0.055, 0.04, 0.035), hr=(0.085, 0.06, 0.042, 0.035),
                  foot='claw', toe=0.12, claws=0.04, splay=0.26),
        neck=dict(len=0.12, angle=12, r=(0.14, 0.12)),
        head=dict(preset='lizard', size=0.16, pitch=-4, drop=0.0),
        tail=dict(kind='thick', len=1.3, r=0.13, droop=10, curl=0, bones=5),
        fur=None,
        gait=dict(walk='trot', run='trot', speed='game', duty=0.55, stride=0.9, lift=0.1, bob=0.006, run_speed='game'),
        attack='bite'),
    'hopper': dict(
        body=dict(withers=0.62, croup=0.7, length=0.55, chest=(0.15, 0.17), belly=(0.17, 0.19), hips=(0.19, 0.2),
                  bottom=0.3, sag=0.02, hump=0.0, front=0.12, rear=0.14, k=0.08),
        legs=dict(fh=0.34, hh=0.42, fx=0.08, hx=0.12, fr=(0.06, 0.035, 0.028, 0.03), hr=(0.14, 0.07, 0.035, 0.04),
                  foot='paw', toe=0.2, claws=0.02, splay=0.0),
        neck=dict(len=0.14, angle=55, r=(0.12, 0.09)),
        head=dict(preset='hare', size=0.12, pitch=-10, drop=0.0),
        tail=dict(kind='stub', len=0.12, r=0.08, droop=0, curl=0, bones=2),
        fur=dict(amount=0.006, freq=28, flow=(0, 1, -0.3)),
        gait=dict(walk='bound', run='bound', speed='game', duty=0.4, stride=0.9, lift=0.12, bob=0.05, run_speed='game'),
        attack='stomp'),
    'otter': dict(
        body=dict(withers=0.6, croup=0.64, length=1.05, chest=(0.15, 0.15), belly=(0.17, 0.17), hips=(0.16, 0.17),
                  bottom=0.28, sag=0.0, hump=0.0, front=0.16, rear=0.14, k=0.1),
        legs=dict(fh=0.3, hh=0.34, fx=0.13, hx=0.14, fr=(0.07, 0.05, 0.04, 0.04), hr=(0.09, 0.06, 0.045, 0.045),
                  foot='web', toe=0.1, claws=0.02, splay=0.0),
        neck=dict(len=0.2, angle=30, r=(0.14, 0.12)),
        head=dict(preset='otter', size=0.13, pitch=-6, drop=0.0),
        tail=dict(kind='thick', len=0.9, r=0.1, droop=15, curl=0, bones=5),
        fur=dict(amount=0.003, freq=40, flow=(0, 1, -0.2)),
        gait=dict(walk='bound', run='bound', speed='game', duty=0.45, stride=0.9, lift=0.08, bob=0.03, run_speed='game'),
        attack='bite'),
}

PHASES = {  # leg phase offsets (fraction of the cycle at which each foot touches down)
    'trot': dict(fL=0.0, hR=0.0, fR=0.5, hL=0.5),
    'walk': dict(hL=0.0, fL=0.25, hR=0.5, fR=0.75),
    'pace': dict(fL=0.0, hL=0.0, fR=0.5, hR=0.5),
    'bound': dict(hL=0.0, hR=0.04, fL=0.5, fR=0.56),
    'gallop': dict(hL=0.0, hR=0.1, fR=0.48, fL=0.58),
}


class Rig:
    """Anatomy handed to features and clips (see the module docstring)."""
    def __init__(self, B, p):
        self.B, self.p, self.H = B, p, B.H
        self.lm = B.lm; self.legs = []; self.spine = ['hips', 'spine', 'chest']; self.neck = []; self.tail = []

    def back(self, t, depth=0.0):
        """Point on the back skin at t (0 withers .. 1 rump) and the spine bone that carries it."""
        y = self.y_withers + (self.y_rump - self.y_withers) * t
        z_top = self.lm['withers'][2] + 0.3 * self.H
        p = self.B.surface((0, y, z_top), (0, 0, 1), depth=depth, span=0.6 * self.H)
        bone = 'chest' if t < 0.35 else ('spine' if t < 0.65 else 'hips')
        return p, bone


def build(cid, d):
    sp = spec(cid)
    shape = d.get('shape') or sp.get('shape') or 'hoofed'
    p = merge(SHAPES[shape], d); p['shape'] = shape
    B = Beast(cid, 'quadruped')
    for k, v in (p.get('colors') or {}).items(): B.C[k] = rgb(v) if isinstance(v, str) else np.asarray(v, float)
    for k, v in (p.get('mats') or {}).items(): B.mats[k] = merge(B.mats.get(k, {}), v)
    Q = Rig(B, p)
    skeleton(B, Q)
    body(B, Q)
    legs(B, Q)
    make_head(B, Q)
    tail(B, Q)
    for f in p.get('features') or []: f(B, Q)
    B.painter(base_paint(Q))
    if p.get('paint'): B.painter(p['paint'])
    clips(B, Q)
    if p.get('tune'): p['tune'](B, Q)
    return B


# ====================================================================== skeleton
def skeleton(B, Q):
    p, H = Q.p, B.H
    b, L, n = p['body'], p['legs'], p['neck']
    ys, yh = -b['length'] / 2 * H, b['length'] / 2 * H
    top_s, top_h, bot = b['withers'] * H, b['croup'] * H, b['bottom'] * H
    dep_s = (top_s - bot) / 2; dep_h = (top_h - bot - b['sag'] * H * 0.5) / 2
    zsp_s = top_s - dep_s * 0.55; zsp_h = top_h - dep_h * 0.55    # the spine runs through the upper torso
    ymid = (ys + yh) * 0.5 + 0.02 * H; zmid = (zsp_s + zsp_h) / 2
    Q.y_withers, Q.y_rump = ys, yh + b['rear'] * H * 0.6
    B.bone('root', (0, ymid, 0), (0, ymid - 0.25 * H, 0), deform=False)
    B.bone('hips', (0, ymid, zmid), (0, yh + b['rear'] * H * 0.5, zsp_h - 0.02 * H), 'root')
    B.bone('spine', (0, ymid, zmid), (0, (ys + ymid) / 2, (zsp_s + zmid) / 2), 'root')
    neck_base = np.array([0, ys - b['front'] * H * 0.55, top_s - dep_s * 0.45])
    B.bone('chest', B.btail('spine'), neck_base, 'spine')
    a = math.radians(n['angle'])
    nd = np.array([0, -math.cos(a), math.sin(a)])
    nl = n['len'] * H
    n1 = neck_base + nd * nl * 0.5; n2 = neck_base + nd * nl
    B.bone('neck1', neck_base, n1, 'chest'); B.bone('neck2', n1, n2, 'neck1')
    Q.neck = ['neck1', 'neck2']
    Q.lm.update(withers=np.array([0, ys, top_s]), neck_base=neck_base, neck_top=n2, rump=np.array([0, yh + b['rear'] * H, zsp_h]))
    # legs
    sh = p['shape']
    for front in (True, False):
        for s in (1, -1):
            key = ('f' if front else 'h') + side(s)
            if front:
                zs = L['fh'] * H; x = L['fx'] * H; y0 = ys
                if sh == 'sprawl':
                    sx = x - L['splay'] * H
                    j = [np.array([s * sx * 0.55, y0, zs + 0.02 * H]), np.array([s * sx, y0 - 0.01 * H, zs]),
                         np.array([s * x, y0 - 0.02 * H, zs * 0.55]), np.array([s * x, y0 - 0.05 * H, zs * 0.12]),
                         np.array([s * (x + 0.02 * H), y0 - 0.06 * H, zs * 0.06])]
                    tip = j[-1] + np.array([s * 0.03 * H, -L['toe'] * H, -zs * 0.06])
                else:
                    wz = 0.26 if sh == 'hoofed' else 0.18
                    j = [np.array([s * x * 0.55, y0 + 0.02 * H, top_s - dep_s * 0.25]), np.array([s * x, y0 - 0.02 * H, zs]),
                         np.array([s * x * 1.05, y0 + 0.06 * zs, zs * 0.6]), np.array([s * x, y0 + 0.01 * zs, zs * wz]),
                         np.array([s * x, y0 - 0.03 * zs, zs * (0.09 if sh == 'hoofed' else 0.06)])]
                    tip = np.array([s * x, j[-1][1] - L['toe'] * H, 0.0])
                names = [f'f_scap_{side(s)}', f'f_upper_{side(s)}', f'f_lower_{side(s)}', f'f_foot_{side(s)}', f'f_toe_{side(s)}']
                parent = 'chest'
                pts = j + [tip]
                for i, nm in enumerate(names):
                    B.bone(nm, pts[i], pts[i + 1], parent); parent = nm
                Q.legs.append(dict(key=key, side=s, front=True, bones=names, chain=names[1:], pole=(0, 1, 0), flex=1.0))
            else:
                zh = L['hh'] * H; x = L['hx'] * H; y0 = yh
                if sh == 'sprawl':
                    # hip joint, knee out to the side, ankle, ball of the foot: the IK bends femur + shin like the
                    # forelimb's humerus + forearm
                    sx = x - L['splay'] * H
                    j = [np.array([s * sx, y0 + 0.01 * H, zh]), np.array([s * x, y0 + 0.02 * H, zh * 0.5]),
                         np.array([s * x, y0, zh * 0.12]), np.array([s * (x + 0.015 * H), y0 - 0.03 * H, zh * 0.06])]
                    tip = j[-1] + np.array([s * 0.03 * H, -L['toe'] * H, -zh * 0.06])
                elif sh == 'hopper':
                    j = [np.array([s * x, y0, zh]), np.array([s * x * 1.1, y0 - 0.2 * zh, zh * 0.55]),
                         np.array([s * x, y0 + 0.28 * zh, zh * 0.25]), np.array([s * x, y0 + 0.12 * zh, 0.03 * H])]
                    tip = np.array([s * x, j[-1][1] - L['toe'] * H, 0.0])
                else:
                    j = [np.array([s * x, y0, zh]), np.array([s * x * 1.1, y0 - 0.14 * zh, zh * 0.62]),
                         np.array([s * x, y0 + 0.12 * zh, zh * (0.3 if sh == 'hoofed' else 0.26)]),
                         np.array([s * x, y0 + 0.07 * zh, zh * (0.08 if sh == 'hoofed' else 0.05)])]
                    tip = np.array([s * x, j[-1][1] - L['toe'] * H, 0.0])
                names = [f'h_upper_{side(s)}', f'h_lower_{side(s)}', f'h_foot_{side(s)}', f'h_toe_{side(s)}']
                parent = 'hips'
                pts = j + [tip]
                for i, nm in enumerate(names):
                    B.bone(nm, pts[i], pts[i + 1], parent); parent = nm
                Q.legs.append(dict(key=key, side=s, front=False, bones=names, chain=names, pole=(0, -1, 0), flex=0.6))
    if sh == 'sprawl':
        for lg in Q.legs: lg['pole'] = (lg['side'] * 1.0, 0.0, 0.8)  # elbows and knees out and up
    Q.lm['feet'] = {lg['key']: B.bhead(lg['chain'][-1]) for lg in Q.legs}
    B.contacts = [(lg['chain'][-1], 'head') for lg in Q.legs]


# ====================================================================== body skin
def body(B, Q):
    p, H = Q.p, B.H
    b = p['body']
    ys, yh = -b['length'] / 2 * H, b['length'] / 2 * H
    top_s, top_h, bot = b['withers'] * H, b['croup'] * H, b['bottom'] * H
    k = b['k'] * H
    cw, cd = b['chest'][0] * H, b['chest'][1] * H
    bw, bd = b['belly'][0] * H, b['belly'][1] * H
    hw, hd = b['hips'][0] * H, b['hips'][1] * H
    ymid = (ys + yh) / 2
    # chest (deep, forward), barrel (belly), rump - smooth-unioned into one torso
    B.ellipsoid((0, ys - b['front'] * H * 0.25, top_s - cd), (cw, cd * 1.2 + b['front'] * H * 0.5, cd), ['chest', 'spine'], tag='body', k=k)
    B.ellipsoid((0, ymid, (top_s + top_h) / 2 - bd - b['sag'] * H * 0.5), (bw, (yh - ys) * 0.42, bd), ['spine', 'hips'], tag='body', k=k)
    B.ellipsoid((0, yh + b['rear'] * H * 0.1, top_h - hd), (hw, hd * 1.1 + b['rear'] * H * 0.5, hd), ['hips'], tag='body', k=k)
    if b.get('hump'):
        hu = b['hump'] * H
        B.ellipsoid((0, ys + 0.04 * H, top_s - hu * 0.9), (cw * 0.75, cd * 0.9, hu * 1.6), ['chest', 'spine'], tag='body', k=k)
    # neck: a tapering limb from the chest into the head
    n = p['neck']
    nb, nt = Q.lm['neck_base'], Q.lm['neck_top']
    B.limb(nb + np.array([0, 0.02 * H, -0.03 * H]), nt, n['r'][0] * H, n['r'][1] * H, ['neck1', 'neck2'], tag='neck', k=k * 0.8,
           squash=(0.85, 1.0))
    if p.get('fur'):
        f = p['fur']
        B.detail(fur(f['amount'] * H, f['freq'] / H, flow=f.get('flow')), tags=['body', 'neck', 'thigh', 'shoulder'])


def legs(B, Q):
    p, H = Q.p, B.H
    L = p['legs']
    for lg in Q.legs:
        s = lg['side']; bn = lg['bones']
        r = np.array(L['fr'] if lg['front'] else L['hr']) * H
        if lg['front']:
            sc, up, lo, ft, toe = bn
            # shoulder blade + upper arm muscle blended into the chest side
            a, c = B.bhead(sc), B.bhead(up)
            B.limb(a * [0.6, 1, 1], c, r[0] * 0.8, r[0], [sc], tag='shoulder', k=r[0] * 0.8, squash=(0.6, 1.0))
            B.limb(c, B.bhead(lo), r[0], r[1], [up], tag='leg', k=r[0] * 0.5)
            B.limb(B.bhead(lo), B.bhead(ft), r[1], r[2], [lo], tag='leg', k=r[1] * 0.4)
            B.limb(B.bhead(ft), _above(B.bhead(toe), r[3]), r[2], r[3], [ft], tag='leg', k=r[2] * 0.4)
        else:
            up, lo, ft, toe = bn
            a, kn = B.bhead(up), B.bhead(lo)
            # the ham: a big thigh muscle from the hip to the stifle
            B.limb(a + np.array([-s * 0.0, 0.03 * H, 0.02 * H]), kn, r[0] * 1.05, r[0] * 0.55, [up], tag='thigh', k=r[0] * 0.8,
                   squash=(0.75, 1.0))
            B.limb(kn, B.bhead(ft), r[1], r[2], [lo], tag='leg', k=r[1] * 0.5)
            B.limb(B.bhead(ft), _above(B.bhead(toe), r[3]), r[2], r[3], [ft], tag='leg', k=r[2] * 0.4)
            # heel point of the hock
            B.ball(B.bhead(ft) + np.array([0, 0.012 * H, 0.005 * H]), r[2] * 1.05, [ft], tag='leg', k=r[2] * 0.5)
        foot(B, Q, lg, r)


def _above(p, r):
    """p lifted so a ball of radius r around it stays above the ground."""
    p = np.array(p, float); p[2] = max(p[2], r * 1.02); return p


def foot(B, Q, lg, r):
    """Hoof / paw / claw / web at the end of a leg (toe bone)."""
    p, H = Q.p, B.H
    L = p['legs']; s = lg['side']
    toe = lg['bones'][-1]
    a, b = B.bhead(toe), B.btail(toe)
    kind = L['foot']
    if kind == 'hoof':
        # pastern down to the coronet, then a cloven hoof: two glossy wedges
        cor = np.array([a[0], (a[1] + b[1]) / 2 + 0.005 * H, 0.035 * H])
        B.limb(a, cor, r[3], r[3] * 1.15, [toe], tag='leg', k=r[3] * 0.5)
        hw = r[3] * 1.2
        for q in (1, -1):
            base = cor + np.array([q * hw * 0.42, 0.0, 0.0])
            pts = [base + np.array([0, 0.004 * H, 0.004 * H]), base + np.array([q * 0.002 * H, -0.02 * H, -0.02 * H]),
                   np.array([base[0] + q * 0.003 * H, b[1] + 0.004 * H, 0.004 * H])]
            rad = [(hw * 0.55, hw * 0.62), (hw * 0.62, hw * 0.55), (hw * 0.3, hw * 0.06)]
            B.add(tube(pts, rad, 10, up=(0, 0, 1), mat='Gloss', tag='hoof').rigid(toe))
            B.add(ball_part(np.array([base[0], a[1] + 0.012 * H, 0.012 * H]), hw * 0.45, 8, 6, scale=(1, 0.9, 1.1), mat='Gloss',
                            tag='hoof').rigid(toe))
    elif kind in ('paw', 'web'):
        # a rounded paw with four toe beads and small claws
        ln = np.linalg.norm(b - a)
        pc = a + (b - a) * 0.45 + np.array([0, 0, 0.01 * H])
        pc[2] = max(pc[2], r[3] * 0.87)                     # the pad rests on the ground, not through it
        pw = r[3] * (1.35 if kind == 'paw' else 1.6)
        B.ellipsoid(pc, (pw, ln * 0.55, r[3] * 0.85), [toe], tag='paw', k=r[3] * 0.6)
        for i, q in enumerate((-1.5, -0.5, 0.5, 1.5)):
            tp = np.array([a[0] + q * pw * 0.45, b[1] + 0.012 * H + abs(q) * 0.008 * H, r[3] * 0.45])
            B.ball(tp, r[3] * 0.42, [toe], tag='paw', k=r[3] * 0.3)
            if L.get('claws'):
                B.add(grounded(horn(tp + np.array([0, -r[3] * 0.25, r[3] * 0.1]), (0, -1, -0.8), L['claws'] * H, r[3] * 0.18,
                                    bend_axis=(1, 0, 0), bend=40, n=5, sides=5, tag='claw', mat='Gloss'), H).rigid(toe))
        if kind == 'web':
            B.ellipsoid(np.array([a[0], b[1] + 0.02 * H, r[3] * 0.25]), (pw * 1.05, ln * 0.35, r[3] * 0.2), [toe], tag='paw', k=r[3] * 0.3)
    elif kind == 'claw':
        # splayed lizard foot: a sole and four long toes with hooked claws
        pc = a + (b - a) * 0.25
        pc[2] = max(pc[2], r[3] * 0.72)
        B.ellipsoid(pc, (r[3] * 1.3, r[3] * 1.2, r[3] * 0.7), [toe], tag='paw', k=r[3] * 0.6)
        d0 = unit(b - a)
        for q in (-1.2, -0.4, 0.4, 1.2):
            dd = unit(d0 + np.array([s * q * 0.0 + q * 0.45, 0, 0]))
            tip = pc + dd * np.linalg.norm(b - a) * (1.0 - abs(q) * 0.2)
            tip[2] = r[3] * 0.25
            B.limb(pc, tip, r[3] * 0.4, r[3] * 0.25, [toe], tag='paw', k=r[3] * 0.3)
            if L.get('claws'):
                B.add(grounded(horn(tip + dd * r[3] * 0.15, dd - np.array([0, 0, 0.6]), L['claws'] * H, r[3] * 0.16,
                                    bend_axis=unit(np.cross(dd, [0, 0, 1])), bend=-35, n=5, sides=5, tag='claw', mat='Gloss'), H).rigid(toe))


# ====================================================================== head + tail
def make_head(B, Q):
    p, H = Q.p, B.H
    hd = dict(p['head'])
    preset = hd.pop('preset'); size = hd.pop('size') * H; pitch = hd.pop('pitch', 0); drop = hd.pop('drop', 0) * H
    nt = Q.lm['neck_top']
    a = math.radians(pitch)
    fwd = np.array([0, -math.cos(a), math.sin(a)])
    c = nt + np.array([0, -size * 0.45, size * 0.25 - drop])
    F = Frame(c, fwd, (0, 0, 1))
    B.bone('head', nt, c + fwd * size * 1.3, 'neck2')
    lm = head(B, F, preset, size=size, **hd)
    Q.frame = F
    return lm


def tail(B, Q):
    p, H = Q.p, B.H
    t = p['tail']
    kind = t.get('kind', 'none')
    if not kind or kind == 'none': return
    root = Q.lm['rump'] + np.array([0, -0.02 * H, -0.01 * H])
    droop = math.radians(t.get('droop', 45))
    d = np.array([0, math.cos(droop), -math.sin(droop)])
    Q.tail, pts = make_tail(B, root, d, t['len'] * H, t['r'] * H, kind, t.get('bones', 3), 'hips', curl=t.get('curl', 0))
    Q.lm['tail_tip'] = pts[-1]; Q.lm['tail_pts'] = pts


# ====================================================================== colour
def base_paint(Q):
    """Back-to-belly countershading, darker lower legs, dark hooves / claws / nose, pale inner ears, lids."""
    H = Q.H

    def fn(pc):
        C = pc.C
        main, belly, detail = C['main'], C['belly'], C['detail']
        pc.fill(main)
        pc.put(shade(main, 1.12), pc.up(0.2, 0.9) * 0.5)                            # sun-bleached back
        pc.put(belly, pc.down(-0.75, 0.05) * pc.tag('body', 'neck', 'jaw', 'thigh', 'shoulder', 'cheek', 'head', 'muzzle', 'tail'))
        pc.put(C.get('socks', shade(mix(main, detail, 0.25), 0.5)), pc.below(0.1 * H, 0.3 * H) * pc.tag('leg', 'paw') * 0.9)  # dark socks
        pc.put(C.get('hoof', shade(mix(main, detail, 0.3), 0.3)), pc.tag('hoof', 'claw', 'nostril'))
        pc.put(C.get('nose', shade(detail, 0.6)), pc.tag('nose'))
        pc.put(shade(main, 0.55), pc.tag('lid'))
        pc.put(mix(belly, np.array([0.55, 0.3, 0.3]), 0.35), pc.tag('ear_inner'))
        pc.put(mix(C.get('horn', detail), np.array([0.9, 0.85, 0.75]), 0.0), pc.tag('horn', 'teeth', 'tusk'))
        n = pc.noise(18 / H, 7, 3)
        pc.col = pc.col * (1 + 0.1 * n[:, None])                                         # mottled coat
    return fn


# ====================================================================== animation
def plant(P, Q, lg, fet, flex=0.0, curl=0.0):
    """Put leg lg's fetlock (toe bone head) at world point fet; the cannon swings back by `flex` degrees about the
    creature's left axis, the toe keeps its rest world orientation (flat on the ground) then curls by `curl`."""
    bn = lg['bones']
    if lg['front']: up, lo, ft, toe = bn[1:]
    else: up, lo, ft, toe = bn
    d0 = unit(P.rest_tail(ft) - P.rest_head(ft))
    d = rot_x(flex) @ d0
    wrist = np.asarray(fet, float) - d * P.len(ft)
    P.ik(up, lo, wrist, lg['pole'])
    P.point(ft, d)
    P.keep(toe)
    if curl: P.rot(toe, x=curl)


def _wrist_for(P, lg, fet, flex):
    bn = lg['bones']
    ft = bn[3] if lg['front'] else bn[2]
    d = rot_x(flex) @ unit(P.rest_tail(ft) - P.rest_head(ft))
    return np.asarray(fet, float) - d * P.len(ft)


def settle(P, Q, targets, slack=0.97):
    """Lower the body (the root) until every leg can reach its foot target with the knee still a little bent:
    targets = [(leg, fetlock point, flex)]. A foot whose target is out of reach would drag instead of staying planted.
    Returns how far the body was lowered."""
    drop = 0.0
    for _ in range(3):
        worst = 0.0
        for lg, fet, flex in targets:
            bn = lg['bones']
            up, lo = (bn[1], bn[2]) if lg['front'] else (bn[0], bn[1])
            w = _wrist_for(P, lg, fet, flex); h = P.head(up)
            reach = (P.len(up) + P.len(lo)) * slack
            dv = h - w; D = float(np.linalg.norm(dv))
            if D > reach:
                # vertical drop that brings the hip / shoulder back within reach of the wrist
                horiz = math.hypot(dv[0], dv[1])
                need = dv[2] - math.sqrt(max(reach * reach - horiz * horiz, 0.0))
                worst = max(worst, need)
        if worst <= 1e-5: break
        P.move('root', 0, 0, -worst); drop += worst
    return drop


def stand(P, Q, offs=None):
    """All feet planted at their rest spots (plus optional per-leg offsets {key: (dx, dy, dz)}); the body settles
    first if a foot would be out of reach."""
    tg = []
    for lg in Q.legs:
        f = Q.lm['feet'][lg['key']].copy()
        if offs and lg['key'] in offs: f = f + np.asarray(offs[lg['key']], float)
        tg.append((lg, f, 0.0))
    settle(P, Q, tg)
    for lg, f, _ in tg: plant(P, Q, lg, f)


def _reach(B, lg):
    """How far (metres, fore or aft of its rest spot) leg lg can carry its wrist while the knee keeps a little bend and
    the body crouches (settle) by at most a quarter of the leg's height."""
    bn = lg['bones']
    up, lo, ft = (bn[1], bn[2], bn[3]) if lg['front'] else (bn[0], bn[1], bn[2])
    h = B.bhead(up); w = B.bhead(ft)
    L = (np.linalg.norm(B.btail(up) - h) + np.linalg.norm(B.btail(lo) - B.bhead(lo))) * 0.96
    dz, dx = (h[2] - w[2]) * 0.75, h[0] - w[0]
    r = math.sqrt(max(L * L - dz * dz - dx * dx, 0.0))
    return max(0.2 * r, r - abs(w[1] - h[1]))


def swing_y(s, duty, A):
    """Foot travel during the swing (s 0..1): a cubic Hermite from +A/2 back to -A/2 that leaves and lands moving
    backward at the stance (ground) speed, so the foot neither skids as it lifts off nor as it touches down."""
    m = A * (1 - duty) / duty                          # the stance velocity in swing-phase units
    h00 = 2 * s ** 3 - 3 * s ** 2 + 1; h10 = s ** 3 - 2 * s ** 2 + s; h01 = -2 * s ** 3 + 3 * s ** 2; h11 = s ** 3 - s ** 2
    return h00 * (A / 2) + h10 * m + h01 * (-A / 2) + h11 * m


def foot_cycle(u, duty, A, lift):
    """(dy, dz, swing 0..1) of a foot at cycle phase u: stance moves it back from -A/2 to +A/2 at the ground speed,
    the swing brings it forward on an arc (swing_y)."""
    u = u % 1.0
    if u < duty:
        s = u / duty
        return A * (s - 0.5), 0.0, 0.0
    s = (u - duty) / (1 - duty)
    dz = lift * math.sin(math.pi * s) ** 0.8
    return swing_y(s, duty, A), dz, math.sin(math.pi * s)


# ---------------------------------------------------------------------------------------------------- gaits
# A cycle keeps the speed it is asked for (the game moves the beast at that pace: a clip made slower slides). The
# stance excursion A = speed x duty x T must fit the legs' reach, so a fast cycle gets a short stance and a flight
# phase instead (a gallop / bound / flying trot: stride = stance excursion + the distance flown), never a lower speed.
GAIT_PHASES = dict(PHASES, gallop=dict(hL=0.0, hR=0.08, fR=0.42, fL=0.5))   # rotary gallop: both hinds, then both fores
FRAMES = {('walk', False): (8, 30), ('run', False): (8, 20), ('walk', True): (14, 18), ('run', True): (10, 12)}
SPEEDS = dict(hoofed=((1.2, 2.8), (3.0, 6.5)), paw=((1.6, 3.2), (4.0, 7.5)), sprawl=((1.6, 2.6), (2.8, 4.5)),
              hopper=((1.6, 3.0), (3.5, 6.5)), otter=((1.4, 2.6), (3.0, 5.0)))


def swing_foot(u, duty, A, lift, ret=0.3):
    """(dy, dz, swing 0..1) of a foot at cycle phase u. The stance carries it back from -A/2 to +A/2 at the ground
    speed; the swing brings it forward on an arc that leaves and lands still drifting back at `ret` x the ground speed
    (swing_y matches the ground speed exactly, which at a gallop's low duty flings the foot far behind the hip)."""
    u %= 1.0
    if u < duty: return A * (u / duty - 0.5), 0.0, 0.0
    s = (u - duty) / (1 - duty)
    m = ret * A * (1 - duty) / duty
    h00 = 2 * s ** 3 - 3 * s ** 2 + 1; h10 = s ** 3 - 2 * s ** 2 + s; h01 = -2 * s ** 3 + 3 * s ** 2; h11 = s ** 3 - s ** 2
    return (h00 - h01) * A / 2 + (h10 + h11) * m, lift * math.sin(math.pi * s) ** 0.8, math.sin(math.pi * s)


def _speed(B, Q, which):
    """The cycle's ground speed (m/s, authored size): the definition's number, or 'game': what the game moves the beast
    at (core.game_speeds: playback rate 1.0) within the shape's plausible range, the game's band (rate 0.72..1.55)
    winning over the range."""
    g = Q.p['gait']; v = g['speed'] if which == 'walk' else g.get('run_speed', 'game')
    k = 1.0 / B.est_scale()      # the speeds are exported m/s (what the GLB is stamped with); the cycle is authored
    if v != 'game': return float(v) * k
    lo, hi = SPEEDS.get(Q.p['shape'], ((1.4, 3.0), (3.0, 6.0)))[0 if which == 'walk' else 1]
    gs = game_speeds(B.id)
    if not gs or gs['airborne']: return (lo + hi) / 2 * k
    ideal = (gs['walk'] if which == 'walk' else gs['run']) / gs['scale']
    return float(np.clip(np.clip(ideal, lo, hi), ideal / 1.55, ideal / 0.72)) * k


def gait(B, Q, which='walk'):
    """A gait cycle (walk or run) from the definition's gait dict: kind, speed, cycle length, duty, the stance excursion
    the legs can reach, lift / bob / hop and the gallop's spine flex and body pitch. See the module docstring."""
    g = Q.p['gait']; H = B.H; sh = Q.p['shape']; sprawl = sh == 'sprawl'
    kind = g['walk'] if which == 'walk' else (g.get('run') or g['walk'])
    two = kind in ('trot', 'walk', 'pace')
    speed = _speed(B, Q, which)
    if which == 'walk': duty = g['duty']
    else: duty = g.get('run_duty') or (0.22 if kind == 'gallop' else 0.3 if kind == 'bound' else max(0.36, g['duty'] * 0.72))
    fh = Q.p['legs']['fh'] * H
    lat = g.get('lat', (22.0 if which == 'walk' else 25.0) if sprawl else 2.5)
    ret = g.get('ret', 0.3)
    # how far the planted feet may travel: the legs' reach over the swing's overshoot; a sprawler's girdles swing the
    # shoulders and hips along with the feet (the S-bend adds to the stride)
    ov = max(abs(swing_foot(duty + (1 - duty) * x, duty, 1.0, 0.0, ret)[0]) for x in np.linspace(0, 1, 41)) * 2
    amax = min(_reach(B, lg) for lg in Q.legs) * 2 / max(ov, 1.0)
    if sprawl: amax += 2 * min(Q.p['legs']['fx'], Q.p['legs']['hx']) * H * math.sin(math.radians(lat * 0.5))
    A = min(g['stride'] * fh * (1.0 if which == 'walk' else 1.35), amax)
    lo, hi = FRAMES[(which, sprawl)]
    frames = g.get(which + '_frames') or min(max(int(round(A / (duty * speed) * 30)), lo), hi)
    T = frames / 30.0
    A = speed * duty * T
    if A > amax * 1.001:   # a cycle this long carries the feet out of reach: a shorter stance, more flight
        duty = max(0.16 if not two else 0.3, amax / (speed * T)); A = speed * duty * T
        if A > amax * 1.001:
            speed = amax / (duty * T); A = amax
            log(f'{which}: {frames} frames at duty {duty:.2f} cannot reach the requested speed: {speed:.2f} m/s')
    return dict(which=which, kind=kind, ph=GAIT_PHASES[kind], phases=GAIT_PHASES[kind], duty=duty, A=A, T=T, frames=frames,
                speed=speed, stride=speed * T, lift=g['lift'] * fh * (1.3 if which == 'run' else 1.0),
                bob=g['bob'] * H * (0.0 if which == 'run' and not two else 1.0),
                hop=g.get('hop', 0.0 if which == 'walk' else (0.035 if kind == 'gallop' else 0.03 if kind == 'bound' else 0.0)) * H,
                flex=g.get('flex', (12.0 if kind == 'gallop' else 14.0 if sh in ('otter', 'hopper') else 9.0) if not two else 0.0),
                pitch=g.get('pitch', 5.0 if kind == 'gallop' else 4.0 if not two else 0.0), lat=lat, ret=ret,
                scap=g.get('scap', 40.0 if sh == 'paw' else 25.0), fold=1.0, roll=2.0, nod=2.5, tail=1.0, sprawl=sprawl,
                sit=None, amax=amax)


def gait_setup(B, Q, which='walk'):
    """(The old name of gait().)"""
    return gait(B, Q, which)


def _strut(Q, lg, dy):
    """Cannon swing (degrees) that keeps a planted foot's cannon in line with its leg as the body passes over it."""
    bn = lg['bones']; up = bn[1] if lg['front'] else bn[0]
    hip = Q.B.bhead(up); f0 = Q.lm['feet'][lg['key']]
    h = hip[2] - f0[2]
    return 0.85 * (math.degrees(math.atan2(f0[1] + dy - hip[1], h)) - math.degrees(math.atan2(f0[1] - hip[1], h)))


def gait_body(P, Q, t, G, sit=True):
    """Pose everything of gait frame t but the legs' IK; returns the feet [(leg, fetlock target, dz, flex, curl)]."""
    H = Q.H; duty, A, kind = G['duty'], G['A'], G['kind']
    two = kind in ('trot', 'walk', 'pace')
    cyc = [(lg,) + swing_foot(t - G['ph'][lg['key']], duty, A, G['lift'], G['ret']) for lg in Q.legs]
    air = min(c[3] for c in cyc)                                  # > 0 only while every foot is off the ground
    z = G['hop'] * air ** 1.2 - (G['sit'](t) if sit and G['sit'] else 0.0)
    if two:
        z -= G['bob'] * math.cos(4 * math.pi * (t - duty / 2))
        P.rot('root', y=G['roll'] * wave(t, 0.1))
        P.rot('neck1', x=G['nod'] * math.cos(4 * math.pi * (t - duty / 2) + 0.6))
    else:
        # gallop / bound: the back arches in the gathered flight (the hind legs swinging forward under the belly) and
        # stretches as the forelegs land; the body pitches nose-up on the hind feet and nose-down onto the fore feet
        arch = G['flex'] * (0.5 + 0.5 * math.cos(2 * math.pi * (t - 0.95)))
        rock = G['pitch'] * math.sin(2 * math.pi * (t - 0.25))
        P.rot('spine', x=arch); P.rot('hips', x=-1.2 * arch); P.rot('root', x=rock)
        P.rot('neck1', x=-0.4 * arch - 0.7 * rock); P.rot('head', x=-0.3 * rock)
        z -= G['bob'] * (0.5 + 0.5 * math.sin(2 * math.pi * (t - 0.15)))
    P.move('root', 0, 0, z)
    lat = G['lat']
    if G['sprawl']:
        # the standing wave of a trotting lizard: the trunk bends into a C one way, then the other; the shoulder girdle
        # turns the planted foreleg's shoulder back through its stance and the hip girdle the planted hind leg's hip
        c = math.cos(2 * math.pi * (t - G['ph']['fL']))
        P.rot('spine', z=lat * 0.22 * c); P.rot('chest', z=lat * 0.28 * c); P.rot('hips', z=lat * 0.5 * c)
        P.rot('neck1', z=-lat * 0.38 * c); P.rot('neck2', z=-lat * 0.12 * c)
        for i, tb in enumerate(Q.tail):
            P.rot(tb, z=-lat * G['tail'] * (0.3 + 0.08 * i) * math.cos(2 * math.pi * (t - G['ph']['fL'] - 0.12 * (i + 1))),
                  x=1.5 * wave(t, -0.1 * i, 2))
        P.rot('root', y=G['roll'] * c)
    else:
        P.rot('spine', z=lat * wave(t)); P.rot('chest', z=lat * 0.6 * wave(t)); P.rot('hips', z=lat * wave(t))
        P.rot('neck1', z=-lat * 0.9 * wave(t))
        for i, tb in enumerate(Q.tail):
            P.rot(tb, z=G['tail'] * (6 + 3 * i) * wave(t, -0.12 * (i + 1)),
                  x=G['tail'] * (3 if two else 7) * wave(t, -0.1 * (i + 1), 2 if two else 1))
    P.rot('head', x=-1.5 * wave(t, 0.3, 2))
    for e in ('ear_L', 'ear_R'): P.rot(e, x=4 * wave(t, 0.25, 2) + (10 if not two else 0))
    fh = Q.p['legs']['fh'] * H
    feet = []
    for lg, dy, dz, sw in cyc:
        # the shoulder blade swings with the foreleg: the shoulder joint follows the foot back through the stance
        if lg['front'] and not G['sprawl']: P.rot(lg['bones'][0], x=dy / fh * G['scap'])
        fl = sw * (70 if lg['front'] else 35) * G['fold'] + (0.0 if G['sprawl'] else _strut(Q, lg, dy))
        feet.append((lg, Q.lm['feet'][lg['key']] + V(0, dy, dz), dz, fl, sw * 25 * G['fold']))
    return feet


def crouch(P, Q, G, n=48):
    """How far the body sits down at each moment of the cycle so every planted foot stays in reach: a smooth periodic
    envelope over the need at n samples (no bobbing pops when a leg lifts off). A sprawler's belly is kept 1.5 cm off
    the ground (the need is capped there, and the log says how far the feet then fall short)."""
    need = np.zeros(n); cap = np.full(n, 1e9)
    pr = getattr(Q.B, 'probe', None)
    for i in range(n):
        P.reset()
        for lg, fet, dz, fl, cu in gait_body(P, Q, i / n, G, sit=False):
            if dz > 1e-6: continue
            bn = lg['bones']; up, lo = (bn[1], bn[2]) if lg['front'] else (bn[0], bn[1])
            w = _wrist_for(P, lg, fet, fl); h = P.head(up)
            reach = (P.len(up) + P.len(lo)) * 0.97; dv = h - w
            if np.linalg.norm(dv) > reach:
                need[i] = max(need[i], dv[2] - math.sqrt(max(reach * reach - dv[0] ** 2 - dv[1] ** 2, 0.0)))
        if G['sprawl'] and pr is not None:
            cap[i] = float(skinned(P, pr, carried(pr, ['hips', 'spine', 'chest']))[:, 2].min()) - 0.015 / P.s
    P.reset()
    k = max(1, n // 12)
    env = np.max([np.roll(need, j) for j in range(-k, k + 1)], 0)
    g = np.exp(-0.5 * (np.arange(-2 * k, 2 * k + 1) / k) ** 2); g /= g.sum()
    env = sum(w * np.roll(env, j) for j, w in zip(range(-2 * k, 2 * k + 1), g))
    env = env + max(0.0, float(np.max(need - env)))
    short = float(np.max(env - np.maximum(np.minimum(env, cap), 0.0)))
    env = np.maximum(np.minimum(env, cap), 0.0)
    log(f"{G['which']}: {G['kind']} {G['speed']:.2f} m/s, {G['frames']} frames, duty {G['duty']:.2f}, stance excursion "
        f"{G['A']:.3f} m (reach {G['amax']:.3f}), stride {G['stride']:.2f} m; body sits {env.min() * 1000:.0f}.."
        f"{env.max() * 1000:.0f} mm lower" + (f'; belly clearance leaves the feet up to {short * 1000:.0f} mm short' if short > 1e-4 else ''))
    ts = np.arange(n + 1) / n; ev = np.r_[env, env[0]]
    return lambda t: float(np.interp(t % 1.0, ts, ev))


def locomotion(P, Q, t, G, amp=1.0):
    """Pose gait frame t (G from gait()): the body, then every leg planted / swinging by IK."""
    if G['sit'] is None: G['sit'] = crouch(P, Q, G)
    for lg, fet, dz, fl, cu in gait_body(P, Q, t, G): plant(P, Q, lg, fet, flex=fl, curl=cu)


def clips(B, Q):
    p, H = Q.p, B.H
    sh = p['shape']
    GW = gait(B, Q, 'walk'); GR = gait(B, Q, 'run')
    B.meta.update(walk_speed=GW['speed'], walk_stride=GW['stride'], walk_gait=GW['kind'], run_speed=GR['speed'],
                  run_stride=GR['stride'])
    k = B.est_scale()
    log(f"walk: {GW['kind']} {GW['speed'] * k:.2f} m/s, {GW['frames']} frames, duty {GW['duty']:.2f}, stride {GW['stride'] * k:.2f} m; "
        f"run: {GR['kind']} {GR['speed'] * k:.2f} m/s, {GR['frames']} frames, duty {GR['duty']:.2f}, stride {GR['stride'] * k:.2f} m "
        f"(exported size, scale ~{k:.2f})")
    tails = Q.tail
    atk = p.get('attack', 'gore')
    # the shared last pass (core.Beast._final_clips): toes never curl into the ground, a dead body rests on its torso,
    # shoulders and thighs (everything else hanging off them is laid on the ground), a bite must open the mouth
    B.ground_chains += [([lg['bones'][-1]], 0.001) for lg in Q.legs]
    B.torso = list(Q.spine) + [lg['bones'][0] for lg in Q.legs]   # a body on its side rests on its shoulders and thighs
    B.bite = atk == 'bite'

    def idle(P, t):
        P.move('root', 0, 0, -0.004 * H * (0.5 - 0.5 * math.cos(2 * math.pi * t * 2)))
        P.rot('chest', x=0.8 * wave(t, 0, 2))
        look = math.sin(2 * math.pi * t)
        P.rot('neck1', x=3 * wave(t, 0.1), z=6 * look)
        P.rot('neck2', z=4 * look); P.rot('head', z=5 * look, y=-3 * look)
        P.rot('jaw', x=1.5 * (0.5 - 0.5 * wave(t, 0.25, 2)))       # the lips part a little with each breath (x > 0 opens)
        for e, sgn in (('ear_L', 1), ('ear_R', -1)):
            flick = pulse(t, 0.3 if sgn > 0 else 0.62, 0.34 if sgn > 0 else 0.66, 0.42 if sgn > 0 else 0.74)
            P.rot(e, x=-18 * flick, z=sgn * 10 * flick)
        for i, tb in enumerate(tails):
            P.rot(tb, z=(5 + 4 * i) * wave(t, -0.1 * i, 2), x=2 * wave(t, -0.1 * i))
        stand(P, Q)

    def walk(P, t):
        locomotion(P, Q, t, GW)

    def run(P, t):
        locomotion(P, Q, t, GR)

    def gape(t, deg):
        """Jaw opening (x > 0) of a bite: it opens through the wind-up, gapes widest at the strike (57 %) and snaps shut."""
        return deg * (ramp(t, 0.25, 0.55) if t < 0.6 else 1 - ramp(t, 0.6, 0.7))

    def attack(P, t):
        a, s = attack_curve(t)
        offs = {}
        if atk == 'gore':
            # lower the head and rock back onto the haunches, then lunge a step and toss the tusks / horns up
            P.move('root', 0, 0.07 * H * a - 0.16 * H * s, -0.03 * H * a + 0.01 * H * s)
            P.rot('root', x=5 * a - 3 * s)
            P.rot('neck1', x=18 * a - 30 * s); P.rot('neck2', x=8 * a - 12 * s); P.rot('head', x=14 * a - 22 * s, y=6 * s)
            P.rot('jaw', x=10 * a)
            step = -0.16 * H * s
            for k in ('fL', 'fR'): offs[k] = (0, step, 0.05 * H * math.sin(math.pi * min(1, s * 1.2)) * (t < 0.75))
        elif atk == 'bite' and sh == 'sprawl':
            # a lizard draws back low, the neck coiled into an S and the tail swinging round, then shoots forward flat
            # along the ground with the jaws gaping, snaps, and settles back; the head never rears above the back
            coil, reach = 12.0, 0.2
            P.move('root', 0, 0.06 * H * a - reach * H * s, -0.012 * H * a)
            P.rot('spine', z=0.5 * coil * a - 0.2 * coil * s); P.rot('chest', z=0.4 * coil * a)
            P.rot('neck1', x=5 * a - 3 * s, z=-coil * a); P.rot('neck2', x=-3 * a + 2 * s, z=0.6 * coil * a)
            P.rot('head', x=-8 * a + 2 * s, z=0.3 * coil * a)
            P.rot('jaw', x=gape(t, 40))
            step = math.sin(math.pi * min(1.0, s * 1.25)) * (t < 0.8)
            back = math.sin(math.pi * (t - 0.72) / 0.28) if t > 0.72 else 0.0     # the paws step back, not slide back
            for k in ('fL', 'fR'): offs[k] = (0, -reach * H * s * 0.9, 0.05 * H * step + 0.03 * H * back)
        elif atk == 'bite':
            # crouch back on the haunches with the head low and the ears pinned, spring forward with the forepaws off the
            # ground and the jaws gaping, then step back into the stance
            P.move('root', 0, 0.06 * H * a - 0.2 * H * s, -0.06 * H * a + 0.02 * H * s)
            P.rot('root', x=4 * a - 6 * s); P.rot('spine', x=5 * a - 4 * s)
            P.rot('neck1', x=14 * a - 18 * s); P.rot('neck2', x=6 * a - 8 * s); P.rot('head', x=-14 * a + 12 * s)
            P.rot('jaw', x=gape(t, 36))
            for e in ('ear_L', 'ear_R'): P.rot(e, x=35 * a + 20 * s)
            hop = math.sin(math.pi * min(1.0, s * 1.25)) * (t < 0.8)
            back = math.sin(math.pi * (t - 0.72) / 0.28) if t > 0.72 else 0.0
            offs = {'fL': (0, -0.22 * H * s, 0.12 * H * hop + 0.05 * H * back), 'fR': (0, -0.21 * H * s, 0.1 * H * hop + 0.04 * H * back)}
        elif atk == 'swipe':
            P.move('root', 0.03 * H * a, 0.05 * H * a - 0.06 * H * s, -0.02 * H * a)
            P.rot('root', y=4 * a - 6 * s)
            P.rot('neck1', x=-8 * a + 10 * s, z=8 * a - 8 * s); P.rot('jaw', x=25 * pulse(t, 0.35, 0.57, 0.8))
            offs['fR'] = (-0.06 * H * a + 0.04 * H * s, -0.1 * H * a - 0.16 * H * s, 0.3 * H * a * (1 - s) + 0.02 * H * s * (t < 0.8))
        elif atk == 'stomp':
            # rear up on the hind legs, then slam the front feet down
            P.move('root', 0, 0.05 * H * a - 0.08 * H * s, 0.02 * H * a)
            P.rot('root', x=-22 * a + 4 * s)
            P.rot('neck1', x=10 * a - 6 * s); P.rot('head', x=12 * a)
            for k in ('fL', 'fR'): offs[k] = (0, -0.05 * H * a - 0.1 * H * s, 0.35 * H * a)
        if not (atk == 'bite' and sh == 'sprawl'):
            for i, tb in enumerate(tails): P.rot(tb, x=10 * a - 12 * s, z=6 * s * wave(t, -0.1 * i, 2))
        else:
            for i, tb in enumerate(tails): P.rot(tb, z=(-4 * a + 12 * s) * (0.6 + 0.15 * i), x=2 * a)
        stand(P, Q, offs)

    def hit(P, t):
        k = pulse(t, 0.0, 0.25, 1.0)
        P.move('root', 0, 0.05 * H * k, 0.01 * H * k)
        P.rot('root', x=-4 * k, y=3 * k)
        P.rot('neck1', x=-12 * k, z=6 * k); P.rot('head', x=-10 * k)
        P.rot('jaw', x=14 * k)
        for e in ('ear_L', 'ear_R'): P.rot(e, x=30 * k)
        for tb in tails: P.rot(tb, x=10 * k)
        stand(P, Q)

    bw = p['body']['belly'][0] * H

    def death(P, t):
        # the legs buckle, then it rolls onto its right side: the roll pivots on the ground under the body, so the spine
        # rises to about a body half-width as it goes over (the shared last pass then lays the torso exactly on the
        # ground and swings the neck, head, legs and tail onto it)
        buckle = ramp(t, 0.0, 0.35)
        fall = ramp(t, 0.25, 0.8)
        roll = 88 * fall
        P.move('root', 0, 0, -0.12 * H * buckle * (1 - fall) + bw * math.sin(math.radians(roll)) * 0.95)
        P.rot('root', y=roll)
        P.rot('neck1', x=20 * buckle - 10 * fall, z=15 * fall); P.rot('neck2', z=10 * fall); P.rot('head', x=10 * fall, z=10 * fall)
        P.rot('jaw', x=16 * ramp(t, 0.5, 0.9))
        for i, tb in enumerate(tails): P.rot(tb, x=-10 * fall, z=(20 if i == 0 else 8) * fall)   # down onto the ground, not up
        for e in ('ear_L', 'ear_R'): P.rot(e, x=20 * fall)
        # legs: planted while buckling, then carried with the body in a loose fold
        W = P.world('root')
        for lg in Q.legs:
            rest = Q.lm['feet'][lg['key']]
            fold = rest + np.array([0, (-0.05 if lg['front'] else 0.08) * H, 0.18 * H])
            carried_ = W[:3, :3] @ (fold - P.rest_head('root')) + W[:3, 3]
            f = rest * (1 - fall) + carried_ * fall
            plant(P, Q, lg, f, flex=40 * fall, curl=30 * fall)

    def belly_flop(P, t):
        # a sprawler does not roll over: its legs give way, the belly comes down flat (the last pass rests it on the
        # ground), the legs splay out, the body lists a little and the head and tail sag
        fall = ramp(t, 0.08, 0.5); lst = ramp(t, 0.3, 0.8)
        P.rot('root', y=8 * lst)
        P.move('root', 0, 0, -p['body']['bottom'] * H * 0.9 * fall)
        P.rot('neck1', x=8 * fall, z=10 * lst); P.rot('neck2', x=4 * fall); P.rot('head', x=10 * ramp(t, 0.4, 0.85), z=12 * lst)
        P.rot('jaw', x=14 * ramp(t, 0.45, 0.9))
        for i, tb in enumerate(tails): P.rot(tb, z=(3 + 2 * i) * lst, x=-3 * fall)
        for lg in Q.legs:
            off = V(lg['side'] * 0.1 * H * fall, (-0.05 if lg['front'] else 0.06) * H * fall, 0.0)
            plant(P, Q, lg, Q.lm['feet'][lg['key']] + off, flex=15 * fall, curl=-10 * fall)

    B.clip('Idle', 3.0, idle)
    B.clip('Walk', GW['T'], walk)
    B.clip('Run', GR['T'], run)
    B.clip('Attack', 1.25, attack, loop=False)
    B.clip('Hit', 0.4, hit, loop=False)
    B.clip('Death', 1.2, belly_flop if sh == 'sprawl' else death, loop=False)
