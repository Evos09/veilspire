"""
Beast definitions, group 1 (Author: Claude): the hoofed, hopping and otter-shaped quadrupeds and the ox Warden.

    thornback_boar, puffcap_hare, barkhide_stag, tundra_behemoth, glasshorn_oryx, shellback_otter, unwound_automaton

Each entry of CREATURES is the definition handed to the creature's body plan (quadruped.py for all of them; see its
docstring for every key). Build with
    blender -b -P tools/blender/beasts/build.py -- --group g1
    blender -b -P tools/blender/beasts/build.py -- --out <scratch dir> puffcap_hare      (trial build)

Local extensions (this group must not edit core.py or the plan modules, which other groups build on in parallel):
  stride=dict(walk=dict(kind, speed, duty, stride, lift, bob, reach), run=dict(...))
      Walk / Run are rebuilt by _install_gait (a tune hook) instead of the plan's locomotion. The plan settles the
      body for every leg, the swinging ones included, so a short-legged beast whose swing foot flicks far back crouched
      almost onto its belly at the ends of each stride. Here only planted feet may lower the body, and by one constant
      amount found over the whole cycle (no bobbing pops when a leg lifts off). stride = stance excursion as a fraction
      of the front leg height; speed m/s at scale 1 (the game time-maps the clip to the speed it really moves at);
      reach = how straight a planted leg may get (fraction of its full length, default 0.985; the plan's own settle
      uses 0.965, but its forelegs stand at about 0.977 already, so every stride began with the body sitting down).
      flex_phase = timing of the spine's flex in a bound / gallop (default: the timing that needs the least crouch).
  _wrap_clip(B, name, fn) adds motion for bones a feature made (trunk, ear tips, gears) on top of a plan clip.
"""
import math

import numpy as np

import quadruped as QP
from core import (V, attack_curve, ball_part, basis, bark, blade, cone_part, crystal, curve, ease, fbm, fur, grounded, horn,
                  keyframes, log, merge_parts, mix, Part, pulse, ramp, rgb, rot_axis, scales, seg_dist, shade, shell, side, sstep, strands,
                  stud, tube, unit, voronoi, wave, warts)

CREATURES = {}


# ==================================================================================================== shared helpers
def _spline(ctrl, n):
    """n points along a Catmull-Rom spline through the control points (antler beams, trunks, straps)."""
    c = np.asarray(ctrl, float)
    P = np.vstack([2 * c[0] - c[1], c, 2 * c[-1] - c[-2]])
    segs = len(c) - 1; out = []
    for i in range(n):
        u = i / (n - 1) * segs; k = min(int(u), segs - 1); t = u - k
        p0, p1, p2, p3 = P[k], P[k + 1], P[k + 2], P[k + 3]
        out.append(0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t ** 3))
    return np.array(out)


def _wrap_clip(B, name, extra):
    """Run extra(P, t) after the plan's clip `name` (secondary motion for bones the plan does not know about)."""
    for i, (n, frames, fn, loop) in enumerate(B.clips):
        if n == name:
            def g(P, t, fn=fn):
                fn(P, t); extra(P, t)
            B.clips[i] = (n, frames, g, loop)


def _replace_clip(B, name, fn, seconds=None, loop=None):
    for i, (n, frames, f0, lp) in enumerate(B.clips):
        if n == name:
            B.clips[i] = (n, frames if seconds is None else max(2, int(round(seconds * 30))), fn, lp if loop is None else loop)


# ---------------------------------------------------------------------------------------------------- gait
def _gait_cfg(B, Q, which):
    """Cycle of the definition's stride[which]: excursion A (m), period T (s, whole frames), ground speed (m/s)."""
    g = Q.p['stride'][which]; H = B.H
    leg = Q.p['legs']['fh'] * H
    duty, A = g['duty'], g['stride'] * leg
    frames = max(8, int(round(A / (duty * g['speed']) * 30)))
    T = frames / 30.0
    speed = A / (duty * T)
    return dict(kind=g['kind'], phases=QP.PHASES[g['kind']], duty=duty, A=A, T=T, frames=frames, speed=speed,
                stride=speed * T, lift=g['lift'] * leg, bob=g.get('bob', 0.01) * H, nod=g.get('nod', 2.5), hop=g.get('hop', 0.0) * H,
                flex=g.get('flex', 8.0), flex_phase=g.get('flex_phase'), reach=g.get('reach', 0.985), crouch=None)


def _legs_upper(lg):
    bn = lg['bones']
    return (bn[1], bn[2]) if lg['front'] else (bn[0], bn[1])


def _body_pose(P, Q, t, G):
    """Everything of a gait frame but the legs' IK: body bob / rock, spine wave, neck, head, tail, ears, shoulder blades."""
    H = Q.H; sh = Q.p['shape']
    kind, duty = G['kind'], G['duty']
    two = kind in ('trot', 'walk', 'pace')
    cyc = [(lg,) + QP.foot_cycle(t - G['phases'][lg['key']], duty, G['A'], G['lift']) for lg in Q.legs]
    if G['hop']:  # a leap: the body only rises while every foot is off the ground (0 as soon as one is planted)
        P.move('root', 0, 0, G['hop'] * min(sw for _, _, _, sw in cyc) ** 1.5)
    if two:
        # the body rises over each planted leg and dips between them: twice a cycle for a trot or a pace, and a
        # four-beat walk rolls from side to side as the weight moves from one lateral pair to the other
        bob = -G['bob'] * math.cos(4 * math.pi * (t - duty / 2))
        P.move('root', 0, 0, bob - _sit(G, t))
        P.rot('root', y=(3.0 if kind == 'walk' else 2.0) * wave(t, 0.1))
    else:
        P.move('root', 0, 0, -G['bob'] * (0.5 + 0.5 * math.sin(2 * math.pi * (t - 0.15))) - _sit(G, t))
        flexa = G['flex']
        P.rot('root', x=-4 * math.sin(2 * math.pi * (t - 0.1)))
        P.rot('spine', x=flexa * math.sin(2 * math.pi * (t + G['flex_phase'])))
        P.rot('hips', x=flexa * math.sin(2 * math.pi * (t + G['flex_phase'])))
    lat = 2.5
    P.rot('spine', z=lat * wave(t, 0.0)); P.rot('chest', z=lat * 0.6 * wave(t, 0.0)); P.rot('hips', z=lat * wave(t, 0.0))
    P.rot('neck1', z=-lat * 0.9 * wave(t, 0.0))
    if two:  # the head nods with every footfall of the forelegs, a little behind the body
        P.rot('neck1', x=G['nod'] * math.cos(4 * math.pi * (t - duty / 2) + 0.6))
    else:
        P.rot('neck1', x=6 * math.sin(2 * math.pi * (t + 0.2)))
    P.rot('head', x=-1.5 * wave(t, 0.3, 2))
    for i, tb in enumerate(Q.tail):
        P.rot(tb, z=(6 + 3 * i) * wave(t, -0.12 * (i + 1)), x=(3 if two else 7) * wave(t, -0.1 * (i + 1), 2 if two else 1))
    for e in ('ear_L', 'ear_R'): P.rot(e, x=4 * wave(t, 0.25, 2))
    feet = []
    for lg, dy, dz, sw in cyc:
        # the shoulder blade swings with the foreleg: its lower end (the shoulder joint) follows the foot back
        if lg['front']: P.rot(lg['bones'][0], x=dy / (Q.p['legs']['fh'] * H) * 25)
        fet = Q.lm['feet'][lg['key']] + np.array([0, dy, dz])
        feet.append((lg, fet, dz, sw, _strut(Q, lg, dy) + sw * (70 if lg['front'] else 35)))
    return feet


def _strut(Q, lg, dy):
    """Cannon (foot bone) swing, degrees, that keeps it in line with the leg as a planted foot passes under the body:
    the fetlock / hock rolls over the planted hoof instead of the body having to sit down to reach it."""
    up = _legs_upper(lg)[0]
    hip = Q.B.bhead(up); f0 = Q.lm['feet'][lg['key']]
    h = hip[2] - f0[2]
    return 0.85 * (math.degrees(math.atan2(f0[1] + dy - hip[1], h)) - math.degrees(math.atan2(f0[1] - hip[1], h)))


def _sit(G, t):
    """How far the body sits down at cycle time t (see _crouch)."""
    c0, c2, f, tp = G['crouch']
    return c0 + c2 * (0.5 + 0.5 * math.cos(2 * math.pi * f * (t - tp)))


def _crouch(P, Q, G, n=60):
    """How far the body must sit down so every PLANTED foot stays in reach through the whole cycle (the swing feet
    may fall short: the IK stretches the leg toward them and they land in reach). The need peaks when the planted legs
    reach furthest fore and aft (touch-down / lift-off), so the answer is a constant sit plus a dip at those beats:
    (c0, c2, beats per cycle, time of the deepest dip), the pair with the least average crouch, a smooth loop."""
    G['crouch'] = (0.0, 0.0, 1, 0.0)
    need = np.zeros(n)
    for i in range(n):
        P.reset()
        for lg, fet, dz, sw, flex in _body_pose(P, Q, i / n, G):
            if dz > 1e-6: continue
            up, lo = _legs_upper(lg)
            w = QP._wrist_for(P, lg, fet, flex); h = P.head(up)
            reach = (P.len(up) + P.len(lo)) * G['reach']
            dv = h - w
            if np.linalg.norm(dv) > reach:
                need[i] = max(need[i], dv[2] - math.sqrt(max(reach * reach - dv[0] ** 2 - dv[1] ** 2, 0.0)))
    P.reset()
    f = {'trot': 2, 'pace': 2, 'walk': 4}.get(G['kind'], 1)
    t = np.arange(n) / n
    tp = t[int(np.argmax(need))]
    shape = 0.5 + 0.5 * np.cos(2 * math.pi * f * (t - tp))
    best = None
    for c2 in np.linspace(0, need.max(), 41):
        c0 = max(0.0, float(np.max(need - c2 * shape)))
        cost = float(np.mean(c0 + c2 * shape)) + 0.25 * c2
        if best is None or cost < best[0]: best = (cost, c0, c2)
    return (best[1], best[2], f, tp)


def _locomotion(P, Q, t, G):
    if G['crouch'] is None:
        if G['flex_phase'] is None and G['kind'] not in ('trot', 'walk', 'pace'):
            # the spine's flex / extension in a bound or gallop carries the shoulders and hips up and down: timed
            # against the legs it makes them crouch to keep the planted feet in reach, timed with them it lends them
            # reach (the hips drop toward the hind feet as they plant far forward). Pick the timing that needs the
            # least crouch.
            best = None
            for ph in np.arange(0.0, 1.0, 0.05):
                G['flex_phase'] = float(ph)
                c0, c2, f, tp = _crouch(P, Q, G)
                if best is None or c0 + 0.5 * c2 < best[0] - 1e-4: best = (c0 + 0.5 * c2, float(ph))
            G['flex_phase'] = best[1]
            log(f"{G['kind']} cycle: spine flex timed at phase {best[1]:.2f}")
        G['crouch'] = _crouch(P, Q, G)
        c0, c2, f, tp = G['crouch']
        log(f"{G['kind']} cycle: body sits {c0 * 1000:.0f} mm lower, dipping {c2 * 1000:.0f} mm more {f}x a cycle, so the "
            f"planted feet stay in reach")
    for lg, fet, dz, sw, flex in _body_pose(P, Q, t, G):
        QP.plant(P, Q, lg, fet, flex=flex, curl=sw * 25)


def _horn_thrust(B, Q, dip=(24, 12, 58), toss=(-6, -4, 16), lunge=0.17, seconds=1.25):
    """Attack for long straight horns / antlers that rise back from the face (the plan's gore only nods them up and
    down): tuck the head low between the shoulders so the points swing round to face the enemy (dip = neck1, neck2,
    head pitch in degrees; the horns turn forward by their sum), rock back, lunge a step with the forefeet, then toss
    the head up (toss) so the points rake upward; recover to the Idle pose."""
    H = B.H
    idle = dict(ry=0.0, rz=0.0, px=0.0, n1=0.0, n2=0.0, hd=0.0, fy=0.0, tl=0.0)
    lower = dict(ry=0.03 * H, rz=-0.03 * H, px=3.0, n1=dip[0] * 0.8, n2=dip[1] * 0.8, hd=dip[2] * 0.8, fy=0.0, tl=6.0)
    wind = dict(ry=0.07 * H, rz=-0.045 * H, px=6.0, n1=dip[0], n2=dip[1], hd=dip[2], fy=0.0, tl=12.0)
    strike = dict(ry=-lunge * H, rz=-0.03 * H, px=-2.0, n1=dip[0] * 0.85, n2=dip[1] * 0.85, hd=dip[2] * 0.85, fy=-lunge * H, tl=-12.0)
    follow = dict(ry=-lunge * H * 0.85, rz=0.0, px=-4.0, n1=toss[0], n2=toss[1], hd=toss[2], fy=-lunge * H, tl=-6.0)
    keys = [(0.0, idle), (0.3, lower), (0.57, wind), (0.66, strike), (0.76, follow), (1.0, idle)]

    def attack(P, t):
        k = keyframes(t, keys)
        P.move('root', 0, k['ry'], k['rz'])
        P.rot('root', x=k['px'])
        P.rot('neck1', x=k['n1']); P.rot('neck2', x=k['n2']); P.rot('head', x=k['hd'])
        for e in ('ear_L', 'ear_R'): P.rot(e, x=20 * ramp(t, 0.1, 0.5) * (1 - ramp(t, 0.8, 1.0)))
        for i, tb in enumerate(Q.tail): P.rot(tb, x=k['tl'], z=6 * wave(t, -0.1 * i, 3) * ramp(t, 0.5, 0.7))
        lift = 0.06 * H * (pulse(t, 0.57, 0.615, 0.66) + pulse(t, 0.8, 0.88, 0.97))
        QP.stand(P, Q, {kk: (0, k['fy'], lift) for kk in ('fL', 'fR')})
    _replace_clip(B, 'Attack', attack, seconds)


def _roll_lift(B, Q, roll):
    """How far the root must rise so the body rolled by `roll` degrees onto its right side (the plan's Death roll)
    still rests ON the ground: a table over the roll angle of the torso's support (the furthest skin point toward the
    ground) measured on the finished SDF skin by rays from the torso's axis, at stations from the withers to the rump.
    Returns fn(angle in degrees) -> metres."""
    H = Q.H
    zc = 0.5 * (Q.p['body']['bottom'] * H + max(Q.lm['withers'][2], Q.lm['rump'][2]))
    angs = np.linspace(0.0, roll, 12)
    lift = []
    for a in angs:
        th = math.radians(a); best = -1e9
        n = np.array([-math.sin(th), 0.0, -math.cos(th)])          # the ground's direction in the body's frame
        for y in np.linspace(Q.y_withers - 0.08 * H, Q.y_rump + 0.1 * H, 12):
            c = np.array([0.0, y, zc])
            for da in (-30, -15, 0, 15, 30):
                d = rot_axis((0, 1, 0), da) @ n
                p = B.surface(c, d, span=0.8 * H)
                best = max(best, float(p @ n))
        lift.append(best)
    lift = np.array(lift)
    return lambda deg: float(np.interp(deg, angs, lift))


def _upright_head(P, fwd0, frac):
    """Roll the head about its own muzzle axis back toward upright by the fraction frac of its current roll (a
    beast lying on its side keeps its horns out of the ground). fwd0: the head's rest forward direction."""
    M = P.carry_rot('head', np.eye(3))                  # rest -> now rotation of the head
    f, u = unit(M @ fwd0), M[:, 2]
    tgt = unit(np.array([0, 0, 1.0]) - f * f[2])
    ang = math.degrees(math.atan2(float(np.cross(u, tgt) @ f), float(u @ tgt)))
    P.rot_world('head', f, ang * frac)


def _death_roll(B, Q, roll=86.0, head_up=0.0, seconds=1.2, margin=0.012):
    """Death that lies on the ground instead of in it. The plan's Death rolls the body about the root (a point on
    the ground under the belly) and lifts it by the belly's half-width only, minus the knee buckle, so every beast of
    this group sank a quarter to a half of its height into the ground as it rolled. Here the lift (_roll_lift) keeps
    the torso's lowest point on the ground at every roll angle: the forelegs buckle first (a kneel), then the body keels over onto its side and settles, the neck goes slack
    and the head comes down beside the body, turned back toward upright by the fraction head_up (so horns and antlers
    stay out of the ground); the legs fold and are carried along, the feet drawn in under the belly so the legs of
    the lower side lie out from it instead of through the ground; still for the last fifth of the clip."""
    H = B.H
    lift = _roll_lift(B, Q, roll)
    fwd0 = Q.frame.fwd

    def death(P, t):
        buckle = ramp(t, 0.0, 0.32); fall = ramp(t, 0.22, 0.78); settle = ramp(t, 0.65, 0.82)
        need = lift(roll * fall) + margin * H                             # fur, shells and harness stand proud of the skin
        P.move('root', 0, 0.02 * H * buckle, max(-0.1 * H * buckle, need) - 0.008 * H * settle)
        P.rot('root', x=6 * buckle * (1 - fall), y=roll * fall)
        P.rot('neck1', x=16 * buckle - 10 * fall, z=-6 * fall)
        P.rot('neck2', x=-4 * fall, z=-4 * fall)
        P.rot('head', x=6 * fall)
        P.rot('jaw', x=-14 * ramp(t, 0.5, 0.8))
        for i, tb in enumerate(Q.tail): P.rot(tb, x=-8 * fall + 4 * settle, z=-6 * fall)
        for e in ('ear_L', 'ear_R'): P.rot(e, x=18 * fall)
        if head_up: _upright_head(P, fwd0, head_up * fall)
        Wr = P.world('root')
        for lg in Q.legs:
            rest = Q.lm['feet'][lg['key']]
            fold = rest + np.array([-rest[0] * 0.9, (-0.05 if lg['front'] else 0.07) * H, 0.16 * H])
            carried = Wr[:3, :3] @ (fold - P.rest_head('root')) + Wr[:3, 3]
            w = ramp(t, 0.05, 0.4) if lg['front'] else ramp(t, 0.25, 0.7)
            f = rest * (1 - fall) + carried * fall
            f = f + np.array([0, 0, 0.1 * H * w * (1 - fall)])            # the knees fold before the roll
            f[2] = max(f[2], 0.05 * H + Q.p['legs']['toe'] * H * fall)       # the hoof / paw below the fetlock too
            QP.plant(P, Q, lg, f, flex=(60 if lg['front'] else 35) * max(w, fall), curl=30 * fall)
    _replace_clip(B, 'Death', death, seconds)


def _install_gait(B, Q):
    """Replace the plan's Walk / Run by _locomotion cycles made from the definition's stride table."""
    GW = _gait_cfg(B, Q, 'walk')
    GR = _gait_cfg(B, Q, 'run') if Q.p['stride'].get('run') else None
    _replace_clip(B, 'Walk', lambda P, t: _locomotion(P, Q, t, GW), GW['T'])
    if GR: _replace_clip(B, 'Run', lambda P, t: _locomotion(P, Q, t, GR), GR['T'])
    else: B.clips = [c for c in B.clips if c[0] != 'Run']
    B.meta.update(walk_speed=GW['speed'], walk_stride=GW['stride'], walk_gait=GW['kind'])
    if GR: B.meta.update(run_speed=GR['speed'], run_stride=GR['stride'])
    else:
        for k in ('run_speed', 'run_stride'): B.meta.pop(k, None)
    log(f"stride table: walk {GW['kind']} {GW['speed']:.2f} m/s, stride {GW['stride']:.2f} m, {GW['frames']} frames"
        + (f"; run {GR['kind']} {GR['speed']:.2f} m/s, stride {GR['stride']:.2f} m, {GR['frames']} frames" if GR else ''))
    return GW, GR


# ---------------------------------------------------------------------------------------------------- small parts
def _whiskers(B, Q, n=4, length=1.5, r=0.012, fan=0.12, seed=31, tag='whisker'):
    """Whiskers fanning out of both whisker pads (strands rigid to the head)."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']; nose = lm['nose']
    for sd in (1, -1):
        roots, dirs = [], []
        for k in range(n):
            p = nose - F.fwd * s * (0.35 + 0.06 * k) + F.left * sd * s * 0.3 - F.up * s * (0.12 + 0.07 * k)
            roots.append(B.surface(p, F.left * sd, depth=0.02 * s, span=s))
            dirs.append(unit(F.left * sd - F.fwd * 0.3 + F.up * (fan - 0.1 * k)))
        B.add(strands(roots, dirs, length * s, r * s, n=4, sides=3, gravity=10, tag=tag, seed=seed + sd, jitter=0.12).rigid('head'))


def _mouth_fill(B, Q):
    """core.head carves the mouth slit clean through the head, so from the side the sky shows through it as a pale
    line. A dark gum / tongue plug inside the slit (on the jaw, so it opens with it) closes it off."""
    lm, F = Q.lm['head'], Q.frame
    if 'mouth' not in lm: return
    s = lm['size']
    c0 = (lm['mouth_L'] + lm['mouth_R']) / 2                    # the corners of the mouth
    c1 = 2 * lm['mouth'] - c0                                     # the slit runs out past the lips: stop short of that
    ax = unit(c1 - c0)
    front = c1 - ax * 0.6 * s
    w = np.linalg.norm(lm['mouth_L'] - lm['mouth_R']) * 0.5
    R = basis(ax, F.up)
    B.add(ball_part((c0 + front) / 2, 1.0, 12, 6, scale=(w * 0.9, np.linalg.norm(front - c0) * 0.55, 0.13 * s), R=R,
                    tag='gums').rigid('jaw'))


def _torso(prims, k=0.05):
    """Feature: the torso sculpted from ellipsoids (y, z, rx, ry, rz, bones), all fractions of H (y < 0 toward the
    chest), smooth-unioned with blend radius k * H. The plan's own three torso ellipsoids are made tiny in those
    definitions: on a long-legged beast they left a waist between chest and rump and a loaf-long body."""
    def fn(B, Q):
        H = B.H
        for y, z, rx, ry, rz, bones in prims:
            B.ellipsoid((0, y * H, z * H), (rx * H, ry * H, rz * H), bones, tag='body', k=k * H)
    return fn


def _cloven_hooves(sole=0.002):
    """Feature (with legs foot='cloven', which the plan does not draw): cloven hooves that stand ON the ground
    whatever the leg thickness (the plan's sink below it on heavy legs): a pastern from the fetlock down to the
    coronet, then two glossy claws, each a rounded wedge with a flat sole at z = 0 and a sloping front wall."""
    def fn(B, Q):
        H = Q.H; L = Q.p['legs']
        for lg in Q.legs:
            toe = lg['bones'][-1]
            a, b = B.bhead(toe), B.btail(toe)
            r = (L['fr'] if lg['front'] else L['hr'])[3] * H
            hh = max(0.04 * H, r * 1.2)
            ln = max(abs(b[1] - a[1]), r * 1.6)
            cor = np.array([a[0], a[1] - 0.25 * ln, hh])
            B.limb(QP._above(a, r), cor, r, r * 1.08, [toe], tag='leg', k=r * 0.5)
            for q in (1, -1):
                c = np.array([a[0] + q * r * 0.5, a[1] - 0.45 * ln, hh * 0.4])
                claw = ball_part(c, 1.0, 9, 6, scale=(r * 0.56, ln * 0.62, hh * 0.72), mat='Gloss', tag='hoof')
                V = claw.V
                V[:, 1] += (V[:, 2] - hh * 0.4) * 0.45                    # the front wall slopes back
                V[:, 2] = np.maximum(V[:, 2], sole * H)                    # a flat sole on the ground
                B.add(claw.rigid(toe))
    return fn


def _common_paint(pc):
    """Colours every creature of the group shares: the mouth plug."""
    pc.put(rgb('#3a1c1c'), pc.tag('gums'))


def _teardrop(c, r, down=(0, 0, -1), mat='Glow', tag='drop', col=None):
    """A hanging drop (sap, dew, meltwater): round belly, drawn to a point where it hangs from."""
    d = unit(down)
    pts = [c - d * r * 1.4, c - d * r * 0.7, c, c + d * r * 0.55, c + d * r * 0.95]
    return tube(pts, [0.0, r * 0.55, r, r * 0.75, 0.0], 8, mat=mat, tag=tag, col=col)


def _leaf(c, n, fwd, r, lobes=((0, 1.0), (55, 0.85), (-55, 0.85), (115, 0.55), (-115, 0.55)), cup=0.15, thick=0.04,
          seg=34, tag='leaf', col=None, mat='Skin'):
    """A flat lobed leaf (maple: the default 5 lobes) lying across normal n, its tip toward fwd, `r` metres long,
    cupped a little, with a short stalk."""
    n = unit(n); f = unit(np.asarray(fwd, float) - n * (np.asarray(fwd, float) @ n)); x = np.cross(n, f)
    c = np.asarray(c, float)
    ring = []
    for k in range(seg):
        a = 360.0 * k / seg - 180.0
        lob = max(w * math.exp(-((a - a0) / 17.0) ** 2) for a0, w in lobes)
        notch = 0.06 * math.cos(math.radians(a) * 14)            # the serrated edge
        rad = r * (0.32 + 0.68 * lob + notch * lob)
        if abs(a) > 160: rad = r * 0.12                            # the stalk notch
        q = f * math.cos(math.radians(a)) * rad + x * math.sin(math.radians(a)) * rad
        ring.append(c + q - n * cup * r * (np.linalg.norm(q) / r) ** 2)
    ring = np.array(ring); th = thick * r
    V = [c + n * th * 0.5] + list(ring + n * th * 0.5) + [c - n * th * 0.5] + list(ring - n * th * 0.5)
    m = seg; top0, bot0 = 0, m + 1
    F = [(top0, 1 + k, 1 + (k + 1) % m) for k in range(m)]
    F += [(bot0, bot0 + 1 + (k + 1) % m, bot0 + 1 + k) for k in range(m)]
    F += [(1 + k, bot0 + 1 + k, bot0 + 1 + (k + 1) % m, 1 + (k + 1) % m) for k in range(m)]
    leaf = Part(V, F, mat, tag)
    stalk = cone_part(c - f * r * 0.1, c - f * r * 0.45, r * 0.035, r * 0.02, 4, mat=mat, tag=tag)
    out = merge_parts([leaf, stalk])
    return out.paint(col) if col is not None else out


def _toadstool(B, tip, d, r, bone, up=(0, 0, 1), seed=0):
    """A toadstool sprouting from an ear tip: a short pale stem bending from the ear's direction d toward `up`, then a
    red-orange cap (a dome with a flatter gilled underside) dotted with cream spots."""
    d, up = unit(d), unit(up)
    p1 = tip + d * r * 0.35
    p2 = p1 + unit(d * 0.3 + up) * r * 0.55
    B.add(tube([tip - d * r * 0.2, p1, p2], [r * 0.3, r * 0.26, r * 0.24], 8, tag='stem').rigid(bone))
    a = unit(unit(p2 - p1) + up)
    R = basis(np.cross(a, [0.3, 0.2, 1.0]) if abs(a[2]) < 0.95 else np.array([0, 1.0, 0]), a)
    R = np.stack([R[:, 0], R[:, 1], a], 1)
    c = p2 + a * r * 0.12
    cap = ball_part(c, r, 16, 8, scale=(1, 1, 0.62), R=R, tag='cap')
    loc = (cap.V - c) @ R
    cap.V = cap.V - np.outer(np.clip(-loc[:, 2], 0, None) * 0.6, a)          # a flatter underside
    top = sstep(-0.12 * r, 0.05 * r, loc[:, 2])
    cap.vtags = {'cap': top, 'gill': 1 - top}
    B.add(cap.rigid(bone))
    rng = np.random.default_rng(seed)
    for k in range(8):
        th = math.radians((12, 38, 60)[k % 3] + rng.uniform(-6, 6)); ph = 2 * math.pi * (k / 8 + rng.uniform(-0.04, 0.04))
        lp = np.array([math.sin(th) * math.cos(ph), math.sin(th) * math.sin(ph), 0.62 * math.cos(th)]) * r
        nl = unit(lp / np.array([1, 1, 0.62 ** 2]))
        B.add(stud(c + R @ lp, R @ nl, r * rng.uniform(0.12, 0.19), h=0.35, seg=6, mat='Skin', tag='capspot').rigid(bone))


# ==================================================================================================== thornback_boar
def _boar_tusks(B, Q):
    """Two ivory tusks growing out of the lower jaw just behind the nose disc: out, up, then curling back toward the eyes."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    for sd in (1, -1):
        guess = F.p(sd * 0.3 * s, 1.25 * s, -0.55 * s)
        base = B.surface(guess, F.left * sd, depth=0.08 * s, span=s)
        d = unit(F.left * sd * 0.55 + F.up * 0.8 + F.fwd * 0.2)
        B.add(horn(base, d, s * 0.95, s * 0.1, bend_axis=unit(np.cross(d, -F.fwd)), bend=100, n=9, sides=8,
                   tip=0.05, tag='tusk', ridges=3).rigid('jaw'))


def _boar_mane(B, Q):
    """A stiff bristle ridge from the crown down the hump, lying back."""
    H = Q.H
    roots, dirs = [], []
    F = Q.frame; lm = Q.lm['head']
    for i, t in enumerate(np.linspace(-0.25, 0.55, 24)):
        if t < 0:  # over the neck: interpolate crown -> withers
            u = (t + 0.25) / 0.25
            p0 = lm['crown'] - F.fwd * lm['size'] * 0.3
            p1, _ = Q.back(0.0)
            p = B.surface(p0 * (1 - u) + p1 * u + V(0, 0, 0.1 * H), (0, 0, 1), depth=0.004 * H, span=0.3 * H)
        else:
            p, _ = Q.back(t, depth=0.004 * H)
        for sx in (-0.012, 0.012):
            roots.append(p + V(sx * H, 0, 0)); dirs.append(unit(V(sx * 8, 0.9, 0.62)))
    mane = strands(roots, dirs, 0.095 * H, 0.013 * H, n=4, sides=3, gravity=12, tag='mane', seed=11, jitter=0.35)
    B.add(mane.follow(['neck1', 'neck2', 'chest', 'spine']))


def _boar_brambles(B, Q):
    """Bramble vines growing out of the spine ridge: two twisting canes with green thorns and a few leaves."""
    H = Q.H
    rng = np.random.default_rng(5)
    for k, sx in enumerate((0.03, -0.03)):
        pts = []
        for t in np.linspace(0.05, 0.9, 12):
            p, _ = Q.back(t, depth=0.006 * H)
            pts.append(p + V(sx * H * math.cos(t * 9 + k * 2), 0, 0.012 * H * (1 + math.sin(t * 7 + k * 2.5))))
        pts = np.array(pts)
        r = np.full(len(pts), 0.012 * H); r[0] = 0.006 * H; r[-1] = 0.004 * H
        B.add(tube(pts, r, 6, tag='vine').follow(['chest', 'spine', 'hips']))
        for i in range(1, len(pts) - 1):
            p = pts[i]
            for j in range(2):
                d = unit(V(rng.uniform(-1, 1), rng.uniform(-0.6, 0.6), 1.2))
                B.add(horn(p + d * 0.008 * H, d, rng.uniform(0.035, 0.06) * H, 0.009 * H, n=3, sides=4, tip=0.0,
                           tag='thorn', mat='Gloss', bend_axis=unit(np.cross(d, V(0, 1, 0))), bend=-25).follow(['chest', 'spine', 'hips']))
            if i % 3 == 1:
                d = unit(V(rng.choice([-1, 1]) * 0.8, rng.uniform(-0.5, 0.5), 0.6))
                B.add(_leaf(p + d * 0.01 * H, unit(V(0, 0, 1) - d * 0.5), d, 0.06 * H, lobes=((0, 1.0), (40, 0.5), (-40, 0.5)),
                            seg=16, tag='leaf').follow(['chest', 'spine', 'hips']))


def _boar_paint(pc):
    C = pc.C
    H = pc.H
    # darker, redder bristly back and face mask; pale snout end; vines / thorns / leaves in the accent greens
    pc.put(shade(C['main'], 0.5), pc.up(0.3, 0.95) * pc.tag('body', 'neck', 'head', 'shoulder') * 0.7)    # dark dorsal saddle
    pc.put(shade(C['main'], 0.45), pc.tag('mane'))
    # grizzled guard hairs: pale flecks over the flanks
    pc.put(mix(C['main'], C['belly'], 0.6), pc.tag('body', 'neck', 'shoulder', 'thigh') * np.clip(pc.noise(70 / H, 4, 1) * 2.2 - 1.0, 0, 1) * 0.5)
    # pale cheeks and a darker face mask down the snout ridge
    lm = pc.lm['head']; F, sz = lm['frame'], lm['size']
    q = pc.P - F.o
    pc.put(mix(C['main'], C['belly'], 0.55), pc.tag('head', 'jaw', 'cheek') * sstep(0.35 * sz, 0.75 * sz, np.abs(q @ F.left)) * sstep(0.2 * sz, -0.3 * sz, q @ F.up) * 0.8)
    pc.put(shade(C['main'], 0.55), pc.tag('muzzle', 'head') * sstep(0.1 * sz, 0.5 * sz, q @ F.up) * sstep(0.2 * sz, 0.8 * sz, q @ F.fwd) * 0.7)
    pc.put(mix(C['main'], C['belly'], 0.45), pc.tag('muzzle') * pc.near(pc.lm['head']['nose'], 0.05 * H, 0.14 * H))
    pc.put(C['nose'], pc.tag('nose'))
    # the dark lips round the mouth slit
    pc.put(shade(C['main'], 0.3), pc.tag('muzzle', 'jaw') * (1 - sstep(0.04 * sz, 0.14 * sz, np.abs(q @ F.up - (-0.5 * sz)))) * sstep(0.3 * sz, 0.6 * sz, q @ F.fwd) * 0.8)
    pc.put(shade(C['accent'], 0.45), pc.tag('vine'))
    pc.put(mix(C['accent'], np.array([0.6, 0.75, 0.2]), 0.35), pc.tag('thorn'))
    pc.put(mix(C['accent'], np.array([0.1, 0.35, 0.05]), 0.3 + 0.3 * (pc.noise(40, 3, 1) > 0)), pc.tag('leaf'))
    pc.put(C['detail'], pc.tag('tusk'))
    pc.put(mix(C['detail'], np.array([0.5, 0.4, 0.25]), 0.35), pc.tag('tusk') * pc.near(lm['mouth'], 0.0, 0.9 * sz))   # stained roots
    _common_paint(pc)


def _boar_tune(B, Q):
    _install_gait(B, Q)
    _death_roll(B, Q, head_up=0.5)


CREATURES['thornback_boar'] = dict(
    shape='hoofed',
    body=dict(withers=0.8, croup=0.6, length=0.58, chest=(0.2, 0.26), belly=(0.17, 0.17), hips=(0.13, 0.15), bottom=0.34,
              hump=0.12, front=0.16, rear=0.06, k=0.07),
    legs=dict(fh=0.38, hh=0.38, fx=0.11, hx=0.09, fr=(0.12, 0.08, 0.056, 0.048), hr=(0.13, 0.078, 0.054, 0.046), toe=0.06,
              foot='cloven'),
    neck=dict(len=0.1, angle=10, r=(0.2, 0.18)),
    head=dict(preset='boar', size=0.18, pitch=-24, drop=0.03, eyes=dict(r=0.16, lid=0.3, iris='#3a1e0e')),
    tail=dict(kind='tuft', len=0.22, r=0.014, droop=70, curl=-20, bones=3),
    fur=dict(amount=0.006, freq=34, flow=(0, 1, -0.3)),
    gait=dict(speed=2.0, stride=0.6, duty=0.45, lift=0.12),
    stride=dict(walk=dict(kind='trot', speed=2.0, duty=0.46, stride=0.58, lift=0.13, bob=0.01, nod=3),
                run=dict(kind='gallop', speed=3.6, duty=0.3, stride=0.62, lift=0.2, bob=0.02, flex=10)),
    attack='gore',
    colors=dict(nose='#b08a84', socks='#2e2018'),
    features=[_cloven_hooves(), _boar_tusks, _boar_mane, _boar_brambles, _mouth_fill],
    paint=_boar_paint,
    tune=_boar_tune,
)


# ==================================================================================================== puffcap_hare
def _curve_frames(pts, up, twist=0.0):
    """Rotation-minimising frames (T, N, Bn) along the polyline pts, N starting toward `up`, rolled about T by up to
    `twist` degrees toward the end; plus the arc length at each point."""
    from core import _frames
    pts = np.asarray(pts, float)
    T, N, Bn = _frames(pts, up=up)
    acc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    if twist:
        a = np.radians(twist) * sstep(0.0, 1.0, acc / acc[-1])[:, None]
        N, Bn = N * np.cos(a) + Bn * np.sin(a), Bn * np.cos(a) - N * np.sin(a)
    return T, N, Bn, acc


def _hare_ear_width(u):
    """Half-width of the hare's ear (x cranium radius) at u (0 root .. 1 tip): rolled root, broad spoon, round tip."""
    return 0.17 + 0.25 * sstep(0.0, 0.5, u) - 0.12 * sstep(0.8, 1.0, u)


def _hare_ears(B, Q):
    """Very long, plush ears rising from the crown and drooping back and out under the weight of the toadstools on
    their tips, which end up beside the shoulders. Each ear is part of the skin (a string of flattened ellipsoids laid
    along a curve that bends in two planes and turns its opening in toward the neck as it droops), narrow and rolled
    at the root, a broad spoon further out, with a shallow hollow carved down its inner face. Two bones per ear
    (ear_L > ear_tip_L) so the tips flop behind the head's motion."""
    lm, F = Q.lm['head'], Q.frame
    s, H = lm['size'], Q.H
    Q.lm['ear_tips'] = []; Q.lm['ear_frames'] = []
    for sd in (1, -1):
        lat = F.left * sd
        base = B.surface(F.p(sd * 0.3 * s, -0.3 * s, 0.7 * s), unit(lat * 0.3 + F.up), depth=0.2 * s, span=1.5 * s)
        # the centreline, in a level frame (the droop is toward the ground whatever the head's pitch)
        up, back, out = np.array([0, 0, 1.0]), -unit(F.fwd * [1, 1, 0]), lat
        ctrl = [base, base + up * 0.7 * s + back * 0.2 * s + out * 0.1 * s,
                base + up * 1.05 * s + back * 0.85 * s + out * 0.4 * s,
                base + up * 0.8 * s + back * 1.6 * s + out * 0.8 * s,
                base + up * 0.15 * s + back * 2.1 * s + out * 1.02 * s,
                base - up * 0.5 * s + back * 2.35 * s + out * 1.1 * s]
        pts = _spline(ctrl, 40)
        # the opening faces forward and a little out at the root, then turns in toward the neck as the ear droops
        T, N, Bn, acc = _curve_frames(pts, unit(F.fwd * 0.9 + lat * 0.3), twist=-sd * 80)
        u = acc / acc[-1]
        mid = int(len(pts) * 0.42)
        e0 = B.bone('ear_' + side(sd), base, pts[mid], 'head')
        e1 = B.bone('ear_tip_' + side(sd), pts[mid], pts[-1], e0)
        for i in range(len(pts) - 1):
            c = (pts[i] + pts[i + 1]) / 2; uc = (u[i] + u[i + 1]) / 2
            half_w = _hare_ear_width(uc) * s
            half_t = s * (0.12 - 0.05 * uc)
            seg = np.linalg.norm(pts[i + 1] - pts[i])
            R = np.stack([Bn[i], T[i], N[i]], 1)
            bones = [e0] if uc < 0.34 else ([e1] if uc > 0.5 else [e0, e1])
            B.ellipsoid(c, (half_w, seg * 1.6, half_t), bones, R=R, tag='ear', k=0.015 * H)
        # the hollow down the inner face (not at the very root, where the ear is a rolled tube)
        for i in range(5, len(pts) - 5, 3):
            cc = pts[i] + N[i] * s * 0.13
            R = np.stack([Bn[i], T[i], N[i]], 1)
            B.carve('ellipsoid', cc, (s * 0.2 * sstep(0.1, 0.4, u[i]) + 1e-3, np.linalg.norm(pts[i + 1] - pts[i]) * 2.5, s * 0.07),
                    R=R, k=0.004 * H)
        tip, prev = pts[-1], pts[-3]
        _toadstool(B, tip - N[-1] * 0.02 * s, unit(tip - prev), 0.5 * s, e1, up=unit(up + out * 0.35), seed=3 + sd)
        Q.lm['ear_tips'].append(tip); Q.lm['ear_frames'].append((pts, N, Bn, u))


def _hare_tail(B, Q):
    """The cotton-ball tail: fluffier than the body."""
    B.detail(fur(0.02 * Q.H, 26 / Q.H, seed=9, clump=0.8), tags=['tail'])


def _hare_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    body = pc.tag('body', 'thigh', 'shoulder', 'neck', 'head', 'muzzle', 'brow', 'jaw', 'leg')
    pc.put(rgb('#e4cca4'), pc.up(0.4, 0.95) * pc.tag('body', 'neck', 'head') * 0.5)                  # a warmer saddle
    # soft brown dapples over the back, flanks and haunches (clusters of big and small), fading out toward the belly
    dap = np.maximum(pc.spots(7 / H, size=0.34, soft=0.16, density=0.62, seed=7),
                     pc.spots(13 / H, size=0.3, soft=0.12, density=0.4, seed=19) * 0.85)
    dap = dap * pc.up(-0.45, 0.2) * np.clip(pc.noise(16 / H, 2, 2) * 0.8 + 0.8, 0, 1)
    pc.put(mix(rgb('#a47a50'), C['detail'], 0.35), dap * body * (1 - pc.tag('muzzle', 'jaw', 'cheek', 'brow')) * 0.9)
    pc.put(C['belly'], pc.down(-0.55, 0.2) * pc.tag('body', 'neck', 'thigh', 'shoulder', 'jaw', 'head', 'leg') * 0.95)
    pc.put(C['belly'], pc.tag('tail', 'paw'))
    # white muzzle and chin, pale eye rings, a pink nose, the ear backs a shade darker with dark rims
    q = pc.P - F.o; f, u = q @ F.fwd, q @ F.up
    pc.put(C['belly'], pc.tag('muzzle', 'jaw', 'cheek') * 0.9)
    for sd in (1, -1):
        e = lm['eye_' + side(sd)]
        pc.put(C['belly'], pc.tag('head', 'brow') * pc.near(e['c'], e['r'] * 1.15, e['r'] * 1.6) * 0.8)
    pc.put(rgb('#e8a0a0'), pc.tag('nose'))
    # the ears: cream backs darkening to brown toward the drooping tips, pink insides (the side the opening faces,
    # inside a pale fur rim)
    ear = pc.tag('ear')
    pc.put(rgb('#dcc4a0'), ear * 0.8)
    for pts, N, Bn, u in pc.lm.get('ear_frames', []):
        i = np.argmin(np.linalg.norm(pc.P[:, None, :] - pts[None], axis=2), axis=1)
        q = pc.P - pts[i]
        into, lat = np.einsum('ij,ij->i', q, N[i]), np.abs(np.einsum('ij,ij->i', q, Bn[i]))
        hw = _hare_ear_width(u[i]) * s
        pc.put(rgb('#f0b0a8'), ear * sstep(0.0, 0.05 * s, into) * (1 - sstep(0.55 * hw, 0.85 * hw, lat)) * sstep(0.08, 0.2, u[i])
               * (1 - sstep(0.85, 0.95, u[i])))
    if pc.lm.get('ear_tips'):
        tips = np.array(pc.lm['ear_tips'])
        dm = np.min(np.linalg.norm(pc.P[:, None, :] - tips[None], axis=2), axis=1)
        pc.put(C['detail'], pc.tag('ear') * (1 - sstep(0.4 * s, 1.3 * s, dm)) * 0.85)
    pc.put(C['accent'], pc.tag('cap'))
    pc.put(rgb('#f4e6c8'), pc.tag('gill', 'capspot', 'stem'))
    _common_paint(pc)
    pc.put(rgb('#f4f0e8'), pc.tag('whisker'))


def _hare_pounce(B, Q):
    """Attack: the hare crouches low on its big hind legs with its ears laid back, then springs up and forward and
    comes down forepaws first in a two-footed stomp (the plan's stomp only reared a little), and hops back."""
    H = B.H
    idle = dict(y=0.0, z=0.0, px=0.0, fy=0.0, fz=0.0, n1=0.0, hd=0.0)
    crouch = dict(y=0.04 * H, z=-0.06 * H, px=5.0, fy=0.0, fz=0.0, n1=8.0, hd=6.0)
    wind = dict(y=0.06 * H, z=-0.085 * H, px=7.0, fy=0.0, fz=0.0, n1=10.0, hd=8.0)
    leap = dict(y=-0.16 * H, z=0.1 * H, px=-20.0, fy=-0.26 * H, fz=0.2 * H, n1=-10.0, hd=-6.0)
    stomp = dict(y=-0.17 * H, z=-0.03 * H, px=5.0, fy=-0.24 * H, fz=0.0, n1=12.0, hd=10.0)
    keys = [(0.0, idle), (0.4, crouch), (0.57, wind), (0.65, leap), (0.73, stomp), (0.8, stomp), (1.0, idle)]

    def attack(P, t):
        k = keyframes(t, keys)
        P.move('root', 0, k['y'], k['z'])
        P.rot('root', x=k['px'])
        P.rot('neck1', x=k['n1']); P.rot('head', x=k['hd'])
        for i, tb in enumerate(Q.tail): P.rot(tb, x=-10 * ramp(t, 0.3, 0.57) * (1 - ramp(t, 0.6, 0.9)))
        back = 0.05 * H * pulse(t, 0.82, 0.9, 0.98)             # the forepaws hop back to their rest spots
        QP.stand(P, Q, {kk: (0, k['fy'], k['fz'] + back) for kk in ('fL', 'fR')})
    _replace_clip(B, 'Attack', attack, 1.25)


def _hare_tune(B, Q):
    _install_gait(B, Q)
    _hare_pounce(B, Q)
    _death_roll(B, Q, head_up=0.5)
    # the long ears flop: the tips trail the head's bounce by a quarter cycle
    def flop(amp, cycles=1):
        def fn(P, t):
            for e, sg in (('ear_tip_L', 1), ('ear_tip_R', -1)):
                P.rot(e, x=-amp * wave(t, -0.25, cycles), z=sg * amp * 0.3 * wave(t, 0.1, cycles))
            for e in ('ear_L', 'ear_R'): P.rot(e, x=-amp * 0.3 * wave(t, -0.1, cycles))
        return fn
    _wrap_clip(B, 'Walk', flop(5)); _wrap_clip(B, 'Run', flop(8))
    _wrap_clip(B, 'Idle', lambda P, t: [P.rot(e, x=3 * wave(t, 0.2, 2)) for e in ('ear_tip_L', 'ear_tip_R')])
    _wrap_clip(B, 'Attack', lambda P, t: [P.rot(e, x=-10 * attack_curve(t)[0] + 12 * attack_curve(t)[1]) for e in ('ear_tip_L', 'ear_tip_R')])
    _wrap_clip(B, 'Hit', lambda P, t: [P.rot(e, x=-10 * pulse(t, 0, 0.3, 1)) for e in ('ear_tip_L', 'ear_tip_R')])
    _wrap_clip(B, 'Death', lambda P, t: [P.rot(e, x=-15 * ramp(t, 0.3, 0.9)) for e in ('ear_tip_L', 'ear_tip_R')])


CREATURES['puffcap_hare'] = dict(
    shape='hopper',
    body=dict(withers=0.52, croup=0.62, length=0.42, chest=(0.16, 0.16), belly=(0.2, 0.2), hips=(0.2, 0.2), bottom=0.25,
              sag=0.02, front=0.1, rear=0.15, k=0.1),
    legs=dict(fh=0.3, hh=0.4, fx=0.075, hx=0.14, fr=(0.058, 0.04, 0.032, 0.036), hr=(0.16, 0.1, 0.058, 0.056), toe=0.15,
              claws=0.012),
    neck=dict(len=0.08, angle=62, r=(0.14, 0.12)),
    head=dict(preset='hare', size=0.165, pitch=-10, ears=None,
              muzzle=dict(start=0.45, len=0.42, base=0.56, tip=0.44, u0=-0.2, u1=-0.32, squash=(1.1, 0.9), k=0.4),
              nose=dict(kind='pad', r=0.17),
              cheeks=dict(r=(0.36, 0.34, 0.32), x=0.42, f=0.62, u=-0.32, k=0.25),
              eyes=dict(r=0.25, iris='#2a1810', lid=0.12, low=0.05, yaw=46, iris_deg=52, pupil_frac=0.55, protrude=0.45)),
    tail=dict(kind='stub', len=0.34, r=0.1, droop=-25, bones=2),
    fur=dict(amount=0.005, freq=30, flow=(0, 1, -0.4)),
    stride=dict(walk=dict(kind='bound', speed=2.2, duty=0.36, stride=0.7, lift=0.22, bob=0.02, flex=12, hop=0.05),
                run=dict(kind='bound', speed=4.0, duty=0.28, stride=0.85, lift=0.3, bob=0.03, flex=16, hop=0.09)),
    attack='stomp',
    colors=dict(socks='#f4ecdc', hoof='#6a5040', nose='#e8a0a0'),
    features=[_hare_ears, _hare_tail, _mouth_fill, lambda B, Q: _whiskers(B, Q, n=4, length=1.7, r=0.014)],
    paint=_hare_paint,
    tune=_hare_tune,
)


# ==================================================================================================== barkhide_stag
# The bark hide: long plates of oak bark running along the body, split by deep fissures and grooved along their length
# (back, shoulders, haunches, neck), vertical ridged bark down the legs. The same functions sculpt it (B.detail) and
# paint it, so the dark colour lies exactly in the fissures the displacement cut.
_STAG_BARK = dict(back=dict(amount=0.014, freq=8.0, stretch=2.2, seed=4), legs=dict(amount=0.008, freq=16.0, axis=(0, 0, 1), seed=6))


def _bark_ridge(P, freq, axis, seed):
    """0..1 ridge value of core.bark at P (1 on a ridge, 0 in a groove)."""
    a = unit(axis); Qp = np.asarray(P, float) - 0.85 * np.outer(P @ a, a)
    return (1 - np.abs(fbm(Qp, freq, 3, seed))) ** 3


def _bark_plates(P, freq, stretch, seed):
    """(plate 0..1 (0 in the fissures), cell id, groove 0..1 along the plate) of the stag's back bark at P: voronoi
    plates `stretch` times longer along the body than across it, with fine grooves running along them."""
    P = np.asarray(P, float)
    f1, f2, cid = voronoi(P * np.array([1.0, 1.0 / stretch, 1.0]), freq, seed, jitter=0.85)
    groove = 1 - np.abs(fbm(P * np.array([1.0, 0.2, 1.0]), freq * 3.2, 2, seed + 5))
    return sstep(0.02, 0.16, f2 - f1), cid, groove ** 2


def _bark_hide(amount, freq, stretch, seed):
    """B.detail displacement of _bark_plates: raised plates, grooved along their length, sunk fissures between."""
    def fn(P, N):
        plate, cid, groove = _bark_plates(P, freq, stretch, seed)
        return amount * (0.5 * plate * (0.75 + 0.25 * groove) * (0.8 + 0.4 * cid) - 0.5 * (1 - plate))
    return fn


def _stag_antlers(B, Q):
    """Huge branching antlers: each beam sweeps out and back from the burr, rises and turns in at the top, with a long
    brow tine and a bez tine low over the face, a trez tine and a crown tine, 5 points a side; amber sap beads hang
    under the tines and orange maple leaves are caught in the forks."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    rng = np.random.default_rng(12)
    leaf_cols = [rgb('#e8622a'), rgb('#f0902c'), rgb('#d8481e')]
    Q.lm['antler_tips'] = []
    for sd in (1, -1):
        def P_(x, f, u): return F.p(sd * x * s, f * s, u * s)
        base = B.surface(P_(0.36, -0.1, 0.6), unit(F.up + F.left * sd * 0.5), depth=0.05 * s, span=1.5 * s)
        ctrl = [base, P_(1.25, -0.75, 1.35), P_(2.5, -1.7, 2.45), P_(3.45, -2.25, 3.8), P_(3.8, -2.0, 5.1), P_(3.35, -1.2, 6.1)]
        pts = _spline(ctrl, 30)
        t = np.linspace(0, 1, len(pts))
        rad = s * (0.3 - 0.17 * t) * (1 + 0.07 * np.sin(t * 41))        # a little knobbly
        rad[-1] = 0.0; rad[-2] *= 0.6
        B.add(tube(pts, rad, 8, tag='antler').rigid('head'))
        # the burr: a rough ring where the antler grows from the pedicle
        B.add(tube([pts[0] - unit(pts[1] - pts[0]) * 0.05 * s, pts[0] + unit(pts[1] - pts[0]) * 0.1 * s],
                   [s * 0.4, s * 0.36], 9, tag='burr').rigid('head'))
        Q.lm['antler_tips'].append(pts[-1])
        # (position along the beam, direction (out, fwd, up), length, bend toward up (deg))
        tines = [(0.06, (0.2, 1.0, 0.3), 2.6, 42), (0.2, (0.3, 1.0, 0.45), 2.1, 35), (0.5, (0.35, 1.0, 0.7), 2.1, 28),
                 (0.8, (0.8, -0.35, 1.0), 1.8, 14)]
        for k, (tt, dv, ln, bend) in enumerate(tines):
            i = int(round(tt * (len(pts) - 1)))
            d = F.d(sd * dv[0], dv[1], dv[2])
            ax = unit(np.cross(d, F.up)) if abs(d @ F.up) < 0.9 else unit(np.cross(d, F.fwd))
            root = pts[i] - d * rad[i] * 0.3
            tine = horn(root, d, ln * s, rad[i] * 0.85, bend_axis=ax, bend=-bend, n=7, sides=7, tip=0.1, tag='antler', mat='Skin')
            B.add(tine.rigid('head'))
            Q.lm['antler_tips'].append(tine.V[-1])
            if k in (0, 2) or (k == 1 and sd > 0):        # sap beads under the tines, hanging straight down
                mid = curve(root, d, ln * s * 0.45, 3, ax, -bend * 0.45)[-1]
                B.add(_teardrop(mid - np.array([0, 0, rad[i] * 0.55]), s * rng.uniform(0.09, 0.12), tag='sap').rigid('head'))
        B.add(_teardrop(pts[6] + F.fwd * rad[6] * 0.7 - np.array([0, 0, rad[6] * 0.6]), s * 0.1, tag='sap').rigid('head'))
        # maple leaves caught in the forks
        for i, (tt, n_) in enumerate(((0.33, (0.4, 1, 0.8)), (0.7, (0.9, 0.3, 0.6)))):
            j = int(round(tt * (len(pts) - 1)))
            c = pts[j] + F.d(sd * 0.3, 0.6, 0.2) * rad[j] * 1.6
            lf = _leaf(c, F.d(sd * n_[0], n_[1], n_[2]), F.d(sd * rng.uniform(0.2, 1), rng.uniform(-0.5, 0.5), -0.6), s * 0.8,
                       seg=22, col=leaf_cols[(i + (sd > 0)) % 3])
            B.add(lf.rigid('head'))


def _stag_bark(B, Q):
    """The bark hide (see _STAG_BARK) over the back, shoulders, haunches and the top of the neck; the belly, throat
    and face stay smooth fawn."""
    H = Q.H
    top = Q.p['body']['bottom'] * H
    bk, lg = _STAG_BARK['back'], _STAG_BARK['legs']
    B.detail(_bark_hide(bk['amount'] * H, bk['freq'], bk['stretch'], bk['seed']), tags=['body', 'shoulder', 'thigh', 'neck'],
             where=lambda P, N: sstep(-0.3, 0.2, N[:, 2]) * sstep(top * 1.05, top * 1.3, P[:, 2]))
    B.detail(bark(lg['amount'] * H, lg['freq'], lg['axis'], lg['seed']), tags=['leg', 'shoulder', 'thigh'],
             where=lambda P, N: (1 - sstep(top * 0.95, top * 1.15, P[:, 2])) * sstep(0.04 * H, 0.09 * H, P[:, 2]))
    Q.lm['bark_top'] = top


def _stag_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    top = pc.lm.get('bark_top', 0.3 * H)
    z = pc.P[:, 2]
    back = pc.tag('body', 'shoulder', 'thigh', 'neck') * sstep(-0.3, 0.2, pc.N[:, 2]) * sstep(top * 1.05, top * 1.3, z)
    legs = pc.tag('leg', 'shoulder', 'thigh') * (1 - sstep(top * 0.95, top * 1.15, z)) * sstep(0.04 * H, 0.09 * H, z)
    bk, lg = _STAG_BARK['back'], _STAG_BARK['legs']
    plate, cid, groove = _bark_plates(pc.P, bk['freq'], bk['stretch'], bk['seed'])
    ridge = np.where(z > top * 1.1, plate * (0.45 + 0.35 * cid + 0.2 * groove), _bark_ridge(pc.P, lg['freq'], lg['axis'], lg['seed']))
    barkish = np.clip(back + legs, 0, 1)
    # bark: brown-grey plates of slightly different shades with near-black fissures, lichen on the top
    pc.put(mix(rgb('#3c2818'), rgb('#7a5c40'), sstep(0.1, 0.9, ridge)), barkish * 0.92)
    pc.put(rgb('#1e150e'), barkish * (1 - sstep(0.02, 0.12, np.where(z > top * 1.1, plate, ridge))) * 0.85)
    pc.put(rgb('#7a8a4a'), back * pc.up(0.5, 0.95) * np.clip(pc.noise(14, 8, 2) * 3 - 1.6, 0, 1) * 0.6)
    # fawn belly, throat and inner legs; a white chin; a pale rump patch round the white tail
    soft = pc.tag('body', 'neck', 'jaw', 'thigh', 'shoulder') * pc.down(-0.5, 0.25)
    pc.put(C['belly'], soft * (1 - barkish))
    q = pc.P - F.o
    pc.put(C['belly'], pc.tag('jaw', 'muzzle') * sstep(-0.1 * s, -0.5 * s, q @ F.up))
    pc.put(rgb('#f2ead8'), pc.tag('jaw') * sstep(0.6 * s, 1.2 * s, q @ F.fwd) * 0.8)
    pc.put(rgb('#ece4d4'), pc.tag('tail', 'tuft'))
    if 'rump' in pc.lm:
        pc.put(mix(C['belly'], rgb('#f0e8d8'), 0.5), pc.tag('body', 'thigh') * pc.near(pc.lm['rump'], 0.04 * H, 0.1 * H))
    # face: a darker brow and nose bridge, pale eye rings, dark nose
    pc.put(shade(C['main'], 0.7), pc.tag('head', 'muzzle', 'brow') * sstep(0.2 * s, 0.6 * s, q @ F.up) * 0.6)
    for sd in (1, -1):
        e = lm['eye_' + side(sd)]
        pc.put(rgb('#e8dcc4'), pc.tag('head', 'brow', 'muzzle') * pc.near(e['c'], e['r'] * 1.1, e['r'] * 1.5) * 0.8)
    pc.put(shade(C['detail'], 0.6), pc.tag('nose'))
    pc.put(mix(C['belly'], rgb('#f0e0c8'), 0.4), pc.tag('ear_inner'))
    # antlers: dark wood at the base lightening to polished ivory tips; amber sap; the leaves keep their own colours
    if pc.lm.get('antler_tips'):
        tips = np.array(pc.lm['antler_tips'])
        dmin = np.min(np.linalg.norm(pc.P[:, None, :] - tips[None], axis=2), axis=1)
        pc.put(shade(C['detail'], 1.3), pc.tag('antler', 'burr'))
        pc.put(rgb('#e8dcc0'), pc.tag('antler') * (1 - sstep(0.05 * s, 0.45 * s, dmin)))
        pc.put(shade(C['detail'], 0.8), pc.tag('burr'))
    pc.put(C['accent'], pc.tag('sap'))
    pc.put(rgb('#231a14'), pc.tag('hoof'))
    _common_paint(pc)


def _stag_tune(B, Q):
    _install_gait(B, Q)
    _horn_thrust(B, Q, dip=(22, 10, 42), toss=(-8, -4, 10), lunge=0.15)
    _death_roll(B, Q, roll=80, head_up=0.9)
    B.cav_strength = 0.4


CREATURES['barkhide_stag'] = dict(
    shape='hoofed',
    # the plan's torso ellipsoids are shrunk out of the way; _torso sculpts a deep chest, high withers, a tucked-up
    # flank and a rounded haunch instead
    body=dict(withers=0.52, croup=0.52, length=0.3, chest=(0.03, 0.03), belly=(0.03, 0.03), hips=(0.03, 0.03), bottom=0.3,
              front=0.12, rear=0.12, k=0.03),
    legs=dict(fh=0.36, hh=0.43, fx=0.062, hx=0.058, fr=(0.058, 0.032, 0.021, 0.019), hr=(0.076, 0.036, 0.021, 0.019), toe=0.045,
              foot='cloven'),
    neck=dict(len=0.27, angle=52, r=(0.088, 0.056)),
    head=dict(preset='deer', size=0.072, pitch=-24,
              eyes=dict(r=0.21, iris='#2a1810', lid=0.2, yaw=52),
              ears=dict(len=1.35, w=0.72, out=68, back=25)),
    tail=dict(kind='tuft', len=0.09, r=0.026, droop=55, curl=0, bones=2),
    fur=dict(amount=0.002, freq=40, flow=(0, 1, -0.4)),
    stride=dict(walk=dict(kind='trot', speed=2.1, duty=0.5, stride=0.7, lift=0.14, bob=0.008, nod=3),
                run=dict(kind='gallop', speed=4.2, duty=0.32, stride=0.8, lift=0.22, bob=0.015, flex=9)),
    attack='gore',
    colors=dict(socks='#2e2218', nose='#1e1612', hoof='#231a14'),
    mats=dict(Glow=dict(emit='accent', strength=2.2)),
    features=[_torso([(-0.1, 0.415, 0.1, 0.19, 0.115, ['chest', 'spine']), (-0.22, 0.4, 0.08, 0.08, 0.095, ['chest']),
                      (-0.12, 0.47, 0.062, 0.14, 0.06, ['chest']), (0.05, 0.43, 0.09, 0.15, 0.088, ['spine', 'hips']),
                      (0.17, 0.445, 0.086, 0.12, 0.084, ['hips'])]),
              _cloven_hooves(), _stag_bark, _stag_antlers, _mouth_fill],
    paint=_stag_paint,
    tune=_stag_tune,
)


# ==================================================================================================== glasshorn_oryx
def _oryx_horns(B, Q):
    """Two very long, straight, slender horns of sea-glass rising back in line with the face, splayed a little: nearly
    parallel-sided spears, ringed with growth ridges over the lower half, drawn to a sharp point; a dark bony root."""
    lm, F = Q.lm['head'], Q.frame
    s, H = lm['size'], Q.H
    Q.lm['horn_bases'] = []; Q.lm['horn_tips'] = []
    for sd in (1, -1):
        base = B.surface(F.p(sd * 0.28 * s, 0.1 * s, 0.7 * s), unit(F.up + F.left * sd * 0.3), depth=0.04 * s, span=1.5 * s)
        d = unit(np.array([0, 0.6, 0.8]) + F.left * sd * 0.09)
        ax = unit(np.cross(d, F.left * sd))
        pts = curve(base, d, 0.37 * H, 44, ax, -5)
        t = np.linspace(0, 1, len(pts))
        r = 0.21 * s * (1 - 0.45 * t) * (1 - sstep(0.72, 1.0, t)) ** 0.55
        r = r * (1 + 0.14 * np.maximum(0, np.sin(t * 2 * math.pi * 10)) ** 2 * (1 - sstep(0.35, 0.6, t)))
        r[-1] = 0.0
        B.add(tube(pts, r, 8, up=ax, mat='Crystal', tag='horn').rigid('head'))
        Q.lm['horn_bases'].append(base); Q.lm['horn_tips'].append(pts[-1])
        # a dark bony core where the horn grows from the skull
        B.add(tube([base - d * 0.12 * s, base + d * 0.08 * s], [0.26 * s, 0.24 * s], 10, tag='horn_root').rigid('head'))


def _oryx_mane(B, Q):
    """A short, dense dark mane along the top of the neck from the poll to the withers, combed back."""
    H = Q.H
    nb, nt = Q.lm['neck_base'], Q.lm['neck_top']
    roots, dirs = [], []
    for u in np.linspace(0.0, 1.0, 22):
        c = nb * (1 - u) + nt * u + np.array([0, 0.02 * H, 0.02 * H])
        for sx in (-0.006, 0.006):
            p = B.surface(c + np.array([sx * H, 0.02 * H, 0]), unit(np.array([sx * 20, 0.45, 1.0])), depth=0.003 * H, span=0.25 * H)
            roots.append(p); dirs.append(unit(np.array([sx * 30, 0.8, 1.0])))
    B.add(strands(roots, dirs, 0.036 * H, 0.009 * H, n=3, sides=3, gravity=20, tag='mane', seed=5, jitter=0.2).follow(['neck1', 'neck2']))


def _oryx_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    blk = C['detail']
    z, y = pc.P[:, 2], pc.P[:, 1]
    b = pc.lm.get('oryx_bottom', 0.33 * H); w = pc.lm['withers'][2]
    ys, yh = pc.lm['withers'][1], pc.lm['rump'][1]
    torso = pc.tag('body', 'shoulder', 'thigh')
    legs = pc.tag('leg', 'shoulder', 'thigh') * (1 - pc.tag('body'))
    sidef = sstep(0.25, 0.5, np.abs(pc.N[:, 0]))
    # the flank band: a crisp black stripe sloping up from the elbow to the stifle, between the tan flank above and the
    # white belly below; it runs on down the upper legs, which are black to the knee / hock
    tt = np.clip((y - ys) / max(yh - ys, 1e-6), 0, 1)
    zc = b + (0.2 + 0.1 * tt) * (w - b)
    half = 0.026 * H
    along = sstep(ys - 0.07 * H, ys - 0.01 * H, y) * (1 - sstep(yh - 0.03 * H, yh + 0.05 * H, y))
    band = (1 - sstep(half * 0.8, half * 1.2, np.abs(z - zc))) * along
    tan = sstep(zc + half * 0.8, zc + half * 1.6, z) * (1 - sstep(w - 0.16 * (w - b), w + 0.01 * H, z)) * along
    pc.put(C['tan'], torso * tan * sidef * 0.92)
    pc.put(C['belly'], torso * (1 - sstep(zc - half * 1.6, zc - half * 0.8, z)) * pc.down(-0.2, 0.3))
    pc.put(blk, np.clip(torso * sidef + legs, 0, 1) * band)
    # legs: black from the band down over the forearm / gaskin to the knee / hock, white socks, a dark coronet
    kz = np.where(y < 0.0, 0.3 * pc.lm.get('oryx_fh', 0.39 * H), 0.36 * pc.lm.get('oryx_hh', 0.46 * H))
    upper = sstep(kz - 0.01 * H, kz + 0.02 * H, z) * (1 - sstep(zc - 0.01 * H, zc + 0.01 * H, z))
    pc.put(blk, legs * upper * 0.95)
    pc.put(blk, pc.tag('leg') * (1 - sstep(0.01 * H, 0.02 * H, np.abs(z - 0.075 * H))) * 0.9)
    # the face: white, with a black crown between the horns, a black blaze down the nose, black bands from the horn
    # roots down through the eyes to the jaw corners, a black nose and lips and a black throat patch
    fz = pc.tag('head', 'muzzle', 'jaw', 'brow', 'cheek', 'lid')
    q = pc.P - F.o; x, f, u = q @ F.left, q @ F.fwd, q @ F.up
    pc.put(C['main'], fz)
    top = sstep(0.1, 0.45, pc.N @ F.up)
    pc.put(blk, fz * top * (1 - sstep(0.2 * s, 0.32 * s, np.abs(x))) * sstep(-0.5 * s, -0.1 * s, f))
    for sd in (1, -1):
        e = lm['eye_' + side(sd)]['c']
        hb = pc.lm['horn_bases'][0 if sd > 0 else 1] if pc.lm.get('horn_bases') else e + F.up * s
        jaw = F.p(sd * 0.42 * s, 0.45 * s, -0.8 * s)
        dd = np.minimum(seg_dist(pc.P, hb, e), seg_dist(pc.P, e, jaw))
        pc.put(blk, fz * (1 - sstep(0.3 * s, 0.4 * s, dd)) * sstep(-0.05 * s, 0.12 * s, x * sd))
    pc.put(blk, pc.tag('nose', 'muzzle', 'jaw') * pc.near(lm['nose'], 0.45 * s, 0.6 * s))
    pc.put(blk, pc.tag('head', 'brow') * top * pc.near(lm['crown'], 0.3 * s, 0.5 * s))
    pc.put(blk, pc.tag('neck', 'jaw') * pc.down(-0.8, -0.2) * sstep(-0.3 * s, -0.9 * s, u) * 0.85)
    pc.put(blk, pc.tag('mane', 'tuft', 'horn_root'))
    pc.put(shade(blk, 1.5), pc.tag('ear') * 0.5)
    pc.put(C['main'], pc.tag('ear_inner'))
    # the glass horns: sea-green at the root, clearer and paler toward the tip
    pc.put(C['glass'], pc.tag('horn'))
    if pc.lm.get('horn_bases'):
        hb = np.array(pc.lm['horn_bases'])
        dm = np.min(np.linalg.norm(pc.P[:, None, :] - hb[None], axis=2), axis=1)
        pc.put(mix(C['glass'], rgb('#e8fff8'), 0.7), pc.tag('horn') * sstep(0.1 * H, 0.45 * H, dm))
    pc.put(C['hoof'], pc.tag('hoof'))
    _common_paint(pc)


def _oryx_tune(B, Q):
    _install_gait(B, Q)
    _horn_thrust(B, Q)
    _death_roll(B, Q, roll=82, head_up=0.9)
    B.lm['oryx_bottom'] = Q.p['body']['bottom'] * B.H
    B.lm['oryx_fh'] = Q.p['legs']['fh'] * B.H; B.lm['oryx_hh'] = Q.p['legs']['hh'] * B.H


CREATURES['glasshorn_oryx'] = dict(
    shape='hoofed',
    body=dict(withers=0.57, croup=0.55, length=0.3, chest=(0.03, 0.03), belly=(0.03, 0.03), hips=(0.03, 0.03), bottom=0.33,
              front=0.12, rear=0.12, k=0.03),
    legs=dict(fh=0.39, hh=0.46, fx=0.07, hx=0.064, fr=(0.066, 0.035, 0.024, 0.022), hr=(0.086, 0.04, 0.024, 0.022), toe=0.05,
              foot='cloven'),
    neck=dict(len=0.22, angle=42, r=(0.1, 0.074)),
    head=dict(preset='deer', size=0.07, pitch=-38,
              muzzle=dict(len=1.25, base=0.5, tip=0.38),
              eyes=dict(r=0.19, iris='#2a1810', yaw=50),
              ears=dict(len=0.95, w=0.5, out=58, back=28)),
    tail=dict(kind='tuft', len=0.24, r=0.02, droop=72, curl=0, bones=3),
    fur=dict(amount=0.002, freq=44, flow=(0, 1, -0.4)),
    stride=dict(walk=dict(kind='trot', speed=2.2, duty=0.5, stride=0.7, lift=0.13, bob=0.008, nod=3),
                run=dict(kind='gallop', speed=4.2, duty=0.32, stride=0.8, lift=0.2, bob=0.015, flex=9)),
    attack='gore',
    colors=dict(tan='#c89a64', glass='#78b898', socks='#f4f0e8', hoof='#1a1614', nose='#1a1614'),
    mats=dict(Crystal=dict(emit='accent', strength=0.22)),
    # a deep chest under slightly raised withers, a belly tucked up toward the flank, a rounded haunch
    features=[_torso([(-0.1, 0.44, 0.11, 0.17, 0.13, ['chest', 'spine']), (-0.21, 0.43, 0.086, 0.08, 0.105, ['chest']),
                      (-0.13, 0.51, 0.07, 0.13, 0.066, ['chest']), (0.04, 0.47, 0.096, 0.14, 0.09, ['spine', 'hips']),
                      (0.16, 0.47, 0.098, 0.11, 0.094, ['hips'])]),
              _cloven_hooves(), _oryx_horns, _oryx_mane, _mouth_fill],
    paint=_oryx_paint,
    tune=_oryx_tune,
)


# ==================================================================================================== shellback_otter
def _shell_plate(B, c, n, fwd, r, kind='scallop', cup=0.3, rows=3, cols=20, tag='shell', seed=0):
    """A shell plate moulded onto the skin around c (outward normal n): its outline is laid on the tangent plane,
    every point is dropped onto the SDF skin below it and raised by the shell's dome, so even a large shell hugs a
    curved back instead of standing off it like a fin. kind 'scallop': a fan of cols / 2 ribs (one rib crest every
    other column, so the ribs are resolved however coarse the mesh) with its hinge toward -fwd; 'clam': an oval with
    concentric growth ridges. vtags: tag, and tag + '_rib' on the rib crests / ridges."""
    n = unit(n); f = unit(np.asarray(fwd, float) - n * (np.asarray(fwd, float) @ n)); x = np.cross(n, f)
    c = np.asarray(c, float); H = B.H
    top, bot, rib = [], [], []
    rhos = np.linspace(0, 1, rows + 1)[1:]
    for rho in [0.0] + list(rhos):
        for j in range(cols if rho > 0 else 1):
            phi = 2 * math.pi * j / cols
            if kind == 'scallop':   # a fan: short behind the hinge, round in front, two little ears at the hinge
                out = 0.55 + 0.45 * (0.5 + 0.5 * math.cos(phi)) ** 0.6 + 0.12 * math.exp(-((abs(phi - math.pi) - 0.55) / 0.2) ** 2)
                crest = max((j % 2 == 0) * rho * (0.4 + 0.6 * (0.5 + 0.5 * math.cos(phi))), 0.8 * (rho > 0.99))
            else:
                out = 1.0 + 0.08 * math.cos(2 * phi)
                crest = max(abs(math.cos(rho * math.pi * 3.5)) ** 6 * rho, 0.8 * (rho > 0.99))
            q = c + (f * math.cos(phi) * 1.1 + x * math.sin(phi) * 0.9) * r * rho * out
            sp = B.surface(q, n, depth=0.0, span=0.25 * H)
            h = cup * r * (1 - rho ** 2) ** 0.7 + 0.1 * r * crest + 0.02 * H * 0.15
            top.append(sp + n * h); bot.append(sp - n * 0.012 * H); rib.append(crest)
    nt = len(top)
    V = top + bot
    F = []
    def ri(i, j): return 0 if i == 0 else 1 + (i - 1) * cols + j % cols
    for j in range(cols):
        F.append((ri(0, 0), ri(1, j), ri(1, j + 1)))
        F.append((nt + ri(0, 0), nt + ri(1, j + 1), nt + ri(1, j)))
    for i in range(1, rows):
        for j in range(cols):
            F.append((ri(i, j), ri(i + 1, j), ri(i + 1, j + 1), ri(i, j + 1)))
            F.append((nt + ri(i, j), nt + ri(i, j + 1), nt + ri(i + 1, j + 1), nt + ri(i + 1, j)))
    for j in range(cols):   # the rim
        F.append((ri(rows, j), nt + ri(rows, j), nt + ri(rows, j + 1), ri(rows, j + 1)))
    p = Part(V, F, 'Gloss', tag)
    rb = np.array(rib + [0.0] * nt)
    p.vtags = {tag: 1 - rb * 0.85, tag + '_rib': rb * 0.85}
    return p


def _barnacle(c, n, r, tag='barnacle'):
    """A little volcano of a barnacle with a dark crater."""
    n = unit(n)
    return tube([c - n * r * 0.3, c + n * r * 0.45, c + n * r * 0.8, c + n * r * 0.55], [r, r * 0.8, r * 0.48, r * 0.2], 6,
                mat='Gloss', tag=tag)


def _otter_armour(B, Q):
    """A patchwork of coral-pink scallop and cockle shells shingled over the back and shoulders (hinges forward, so
    they overlap like roof tiles toward the tail), barnacles crusted between them, and a few broad ribbons of kelp
    draped over the shoulders."""
    H = Q.H
    rng = np.random.default_rng(21)
    bones = ['chest', 'spine', 'hips']
    y0, y1 = Q.y_withers, Q.y_rump
    # (t along the back 0 withers .. 1 rump, angle from the top (deg, + = left), size)
    spots = [(-0.04, 0, 0.15), (0.06, 48, 0.13), (0.06, -48, 0.13), (0.26, 18, 0.15), (0.26, -18, 0.15), (0.46, 44, 0.12),
             (0.46, -44, 0.12), (0.5, 0, 0.14), (0.7, 20, 0.12), (0.7, -20, 0.12), (0.1, 72, 0.1), (0.1, -72, 0.1)]
    zc = 0.5 * (Q.lm['withers'][2] + Q.p['body']['bottom'] * H)
    for k, (t, a, sz) in enumerate(spots):
        y = y0 + (y1 - y0) * t
        a = math.radians(a + rng.uniform(-6, 6))
        d = np.array([math.sin(a), 0, math.cos(a)])
        c = B.surface(np.array([0, y, zc]), d, depth=0.004 * H, span=0.6 * H)
        nrm = B.normal(c)
        fwd = np.array([0, 1.0, 0]) + rng.normal(0, 0.3, 3)       # scallop fans open toward the tail, like roof tiles
        kind = 'clam' if k % 4 == 2 else 'scallop'
        B.add(_shell_plate(B, c, nrm, fwd, sz * H * rng.uniform(0.9, 1.1), kind=kind, cup=rng.uniform(0.1, 0.16),
                           tag='shell2' if k % 3 == 2 else 'shell', seed=k).follow(bones))
    # barnacles crusted in the gaps and on the shoulders
    for k in range(13):
        t = rng.uniform(-0.1, 0.85); a = math.radians(rng.uniform(-70, 70))
        y = y0 + (y1 - y0) * t
        c = B.surface(np.array([0, y, zc]), np.array([math.sin(a), 0, math.cos(a)]), depth=0.002 * H, span=0.6 * H)
        B.add(_barnacle(c, B.normal(c), rng.uniform(0.014, 0.024) * H).follow(bones))
    # kelp: broad ribbons draped from the top of the shoulders down over the flanks, the ends hanging free
    for k, (t, sd) in enumerate(((0.1, 1), (0.5, -1), (0.78, 1))):
        y = y0 + (y1 - y0) * t
        pts = []
        for a in np.linspace(-15, 115, 13):
            ar = math.radians(a) * sd
            d = np.array([math.sin(ar), 0.06 * math.sin(math.radians(a) * 3), math.cos(ar)])
            p = B.surface(np.array([0, y + 0.02 * H * math.sin(a * 0.05), zc]), d, depth=-0.014 * H, span=0.6 * H)
            pts.append(p)
        pts = np.array(pts)
        pts[-2:, 2] -= np.array([0.02, 0.05]) * H          # the ends hang free
        w = 0.1 * H * (0.8 + 0.2 * np.sin(np.linspace(0, 9, len(pts)))) * np.linspace(1, 0.65, len(pts))
        w[-1] *= 0.4
        nrm0 = unit(pts[0] - np.array([0, y, zc]))
        B.add(tube(pts, np.stack([w * 0.05, w * 0.5], 1), 6, up=nrm0, tag='kelp', twist=25 * sd).follow(bones))


def _otter_tail(B, Q):
    """The thick tail flattened into a paddle (a wide flat ellipsoid along its middle)."""
    pts = Q.lm.get('tail_pts')
    if pts is None: return
    t = Q.p['tail']; H = Q.H
    mid = pts[len(pts) // 2]; d = unit(pts[-1] - pts[0])
    R = basis(d, (0, 0, 1))
    B.ellipsoid(mid + d * 0.04 * H, (t['r'] * H * 1.6, t['len'] * H * 0.46, t['r'] * H * 0.52), Q.tail, R=R, tag='tail',
                k=t['r'] * H * 0.8)


def _otter_paws(B, Q):
    """Broad webbed swimmer's paws (legs foot='otterweb', which the plan does not draw): a flat palm on the ground, five
    toes fanned out with dark claws, and the webbing stretched between them."""
    H = Q.H; L = Q.p['legs']
    for lg in Q.legs:
        toe = lg['bones'][-1]
        a, b = B.bhead(toe), B.btail(toe)
        r = (L['fr'] if lg['front'] else L['hr'])[3] * H
        pw = r * (1.9 if lg['front'] else 2.3)             # half-width of the spread paw (the hind ones are the paddles)
        ln = max(abs(b[1] - a[1]), r * 1.6) * (1.0 if lg['front'] else 1.25)
        c = np.array([a[0], a[1] - ln * 0.3, r * 0.66])       # the smooth unions below bulge a little: stand clear of the ground
        B.limb(QP._above(a, r), c + np.array([0, ln * 0.1, 0.1 * r]), r, r * 1.02, [toe], tag='paw', k=r * 0.5)
        B.ellipsoid(c, (pw * 0.78, ln * 0.55, r * 0.58), [toe], tag='paw', k=r * 0.5)
        for q in np.linspace(-1, 1, 5):
            tip = np.array([a[0] + q * pw * 0.9, c[1] - ln * (0.72 - 0.16 * abs(q)), r * 0.36])
            B.limb(np.array([a[0] + q * pw * 0.4, c[1] - ln * 0.15, r * 0.5]), tip, r * 0.32, r * 0.26, [toe], tag='paw', k=r * 0.22)
            d = unit(np.array([q * 0.35, -1.0, -0.5]))
            B.add(grounded(horn(tip + d * r * 0.22, d, L['claws'] * H, r * 0.13, bend_axis=unit(np.cross(d, (0, 0, 1))), bend=-35,
                                n=4, sides=5, tag='claw', mat='Gloss'), H).rigid(toe))
        # the webbing: a thin sheet under and between the toes
        B.ellipsoid(np.array([a[0], c[1] - ln * 0.45, r * 0.36]), (pw * 0.92, ln * 0.38, r * 0.12), [toe], tag='web', k=r * 0.15)


def _otter_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    # sleek dark coat with a wet sheen of lighter guard hairs on top; a grizzled pale head and throat
    pc.put(shade(C['main'], 1.25), pc.tag('body', 'neck', 'tail') * pc.up(0.4, 0.95) * np.clip(pc.noise(30 / H, 3, 2) + 0.3, 0, 1) * 0.5)
    headish = pc.tag('head', 'muzzle', 'jaw', 'cheek', 'brow', 'lid')
    q = pc.P - F.o; f = q @ F.fwd
    pc.put(mix(C['detail'], C['belly'], 0.35), headish * sstep(-0.9 * s, -0.2 * s, f))
    pc.put(C['detail'], pc.tag('muzzle', 'cheek', 'jaw'))
    pc.put(mix(C['detail'], C['belly'], 0.5), pc.tag('neck') * pc.down(-0.7, 0.2) * 0.8)
    pc.put(mix(C['main'], C['detail'], 0.35), pc.tag('neck') * sstep(-0.5 * s, 0.3 * s, (pc.P - lm['back']) @ F.fwd) * 0.6)
    pc.put(np.array([0.02, 0.018, 0.016]), pc.tag('nose'))
    pc.put(shade(C['main'], 0.55), pc.tag('paw', 'ear') * 0.9)
    pc.put(mix(shade(C['main'], 0.45), rgb('#6a5050'), 0.4), pc.tag('web'))
    pc.put(rgb('#1a1210'), pc.tag('claw'))
    pc.put(shade(C['main'], 0.75), pc.tag('tail') * 0.6)
    # shells: coral pink with pale rib crests and dark grooves between the ribs, every third one cream-white;
    # barnacles chalky grey; kelp olive-brown with a paler midrib
    pc.put(shade(C['accent'], 0.72), pc.tag('shell'))
    pc.put(mix(C['accent'], np.array([1.0, 0.92, 0.88]), 0.45), pc.tag('shell_rib'))
    pc.put(mix(C['detail'], C['accent'], 0.35), pc.tag('shell2'))
    pc.put(mix(C['detail'], np.array([1.0, 0.97, 0.93]), 0.6), pc.tag('shell2_rib'))
    pc.put(rgb('#b8b0a4'), pc.tag('barnacle'))
    pc.put(rgb('#4a5418'), pc.tag('kelp'))
    pc.put(rgb('#7a7a28'), pc.tag('kelp') * np.clip(pc.noise(40, 2, 1) + 0.3, 0, 1) * 0.6)
    pc.put(rgb('#f4f0e8'), pc.tag('whisker'))
    _common_paint(pc)


def _otter_tune(B, Q):
    _install_gait(B, Q)
    _death_roll(B, Q, roll=88, head_up=0.4)


CREATURES['shellback_otter'] = dict(
    shape='otter',
    body=dict(withers=0.51, croup=0.55, length=0.7, chest=(0.2, 0.18), belly=(0.21, 0.19), hips=(0.2, 0.18), bottom=0.155,
              front=0.13, rear=0.12, k=0.1),
    legs=dict(fh=0.22, hh=0.25, fx=0.16, hx=0.17, fr=(0.085, 0.058, 0.042, 0.038), hr=(0.11, 0.066, 0.046, 0.04), toe=0.11,
              claws=0.022, foot='otterweb'),
    neck=dict(len=0.16, angle=26, r=(0.16, 0.14)),
    head=dict(preset='otter', size=0.14, pitch=-4,
              eyes=dict(r=0.16, iris='#2a1a12', lid=0.18, yaw=28),
              nose=dict(kind='button', r=0.24)),
    tail=dict(kind='thick', len=0.55, r=0.1, droop=12, curl=10, bones=4),
    fur=dict(amount=0.003, freq=40, flow=(0, 1, -0.2)),
    stride=dict(walk=dict(kind='bound', speed=2.1, duty=0.4, stride=1.05, lift=0.2, bob=0.015, flex=14),
                run=dict(kind='bound', speed=3.8, duty=0.32, stride=1.45, lift=0.3, bob=0.02, flex=18, hop=0.04)),
    attack='bite',
    colors=dict(socks='#3a2418', hoof='#1a1210'),
    features=[_otter_paws, _otter_tail, _otter_armour, _mouth_fill, lambda B, Q: _whiskers(B, Q, n=5, length=1.4, r=0.012, fan=0.2)],
    paint=_otter_paint,
    tune=_otter_tune,
)


# ==================================================================================================== tundra_behemoth
_MAMMOTH_HEAD = dict(
    skull=(0.82, 0.8, 0.95),
    crown=dict(f=-0.15, u=0.55, r=(0.6, 0.62, 0.66), k=0.35),        # the high dome
    muzzle=dict(start=0.3, len=0.55, base=0.62, tip=0.5, u0=-0.2, u1=-0.62, squash=(1.0, 1.0), k=0.35),   # the trunk root
    jaw=dict(start=0.15, len=0.5, base=0.36, tip=0.26, u0=-0.78, u1=-0.95, squash=(0.9, 0.7), k=0.2, hinge=(-0.1, -0.5)),
    mouth=dict(kind='slit', t=0.07, w=1.0, f0=0.3),
    nose=None,
    eyes=dict(r=0.085, x=0.62, f=0.35, u=0.02, yaw=62, pitch=-6, protrude=0.35, lid=0.38, low=0.12, tilt=12, iris='#4a2a14',
              brow=dict(r=0.16, lift=0.85, fwd=0.05, len=1.5, tilt=14, k=0.2)),
    ears=dict(kind='round', len=0.55, w=0.62, x=0.78, f=-0.45, u=0.12, out=78, back=28, cup=0.45, open=55),
)


def _pillar_hind_legs(B, Q):
    """Feature (first in the list): straighten the hind legs into an elephant's columns. The plan builds every hoofed
    hind leg like a deer's, the stifle thrust forward and the hock high and back, which on a mammoth read as a
    crouching frog's leg. The knee drops to half height with only a slight forward bend (so the IK still knows which
    way it folds), the ankle comes down near the ground, and the leg's skin primitives are rebuilt on those joints;
    the foot keeps its rest spot, so the gait and the contacts are unchanged."""
    H = Q.H; L = Q.p['legs']
    r = np.array(L['hr']) * H
    for lg in Q.legs:
        if lg['front']: continue
        up, lo, ft, toe = lg['bones']
        hip, fet = B.bhead(up), B.bhead(toe)
        zh = hip[2]
        knee = np.array([hip[0] * 1.04, (hip[1] + fet[1]) * 0.5 - 0.1 * zh, zh * 0.52])
        hock = np.array([fet[0], fet[1] + 0.02 * zh, max(fet[2] + 0.1 * zh, 0.2 * zh)])
        B.bones[up]['tail'] = knee; B.bones[lo]['head'] = knee; B.bones[lo]['tail'] = hock; B.bones[ft]['head'] = hock
        mine = {up, lo, ft, toe}
        B.S.ops = [p for p in B.S.ops if p.sub or not p.bones or not set(p.bones) <= mine]
        B.limb(hip + np.array([0, 0.03 * H, 0.02 * H]), knee, r[0] * 1.05, r[0] * 0.62, [up], tag='thigh', k=r[0] * 0.8, squash=(0.8, 1.0))
        B.limb(knee, hock, r[1], r[2], [lo], tag='leg', k=r[1] * 0.5)
        B.limb(hock, QP._above(fet, r[3]), r[2], r[3], [ft], tag='leg', k=r[2] * 0.4)


def _mammoth_feet(B, Q):
    """Pillar legs: the plan's ungulate legs zig-zag (the stifle forward, the hock back), so a straight column is
    filled in from the knee / elbow to the fetlock over them, and ends in a round, flat-soled foot with a row of blunt
    toenails at the front."""
    H = Q.H
    for lg in Q.legs:
        toe = lg['bones'][-1]
        a, b = B.bhead(toe), B.btail(toe)
        r = (Q.p['legs']['fr'] if lg['front'] else Q.p['legs']['hr'])[3] * H
        up, lo, ft = (lg['bones'][1:4] if lg['front'] else lg['bones'][0:3])
        top = B.bhead(lo) + np.array([0, 0.01 * H, 0.03 * H])
        B.limb(top, np.array([a[0], a[1], 0.1 * H]), r * 1.18, r * 1.1, [lo, ft], tag='leg', k=r * 0.6)
        c = np.array([a[0], (a[1] + b[1]) * 0.5, 0.055 * H])
        B.ellipsoid(c, (r * 1.3, r * 1.35, 0.055 * H), [toe], tag='foot', k=r * 0.5)
        for q in (-1.5, -0.5, 0.5, 1.5):
            ang = math.radians(q * 24)
            p = c + np.array([math.sin(ang) * r * 1.22, -math.cos(ang) * r * 1.28, -0.025 * H])
            B.add(ball_part(p, r * 0.26, 8, 5, scale=(1.0, 0.7, 0.8), R=basis((math.sin(ang), -math.cos(ang), 0)), mat='Gloss',
                            tag='nail').rigid(toe))


_MAMMOTH_LOCKS = 7.5    # the long hair's lock grooves per metre (sculpted with core.bark; the painter shades the same grooves)


def _mammoth_skirt(B, Q):
    """The long shaggy coat hanging like a skirt from the flanks and belly down to the knees: a slab with vertical
    sides (the curtain) and a scalloped hem, grooved into locks, with a fringe of loose locks along the hem and a few
    icicles frozen into it."""
    H = Q.H; b = Q.p['body']
    ys, yh = -b['length'] / 2 * H, b['length'] / 2 * H
    y0, y1 = ys - (b['chest'][1] * 1.2 + b['front'] * 0.5) * H * 0.75, yh + (b['hips'][1] * 1.1 + b['rear'] * 0.5) * H * 0.62
    yc, ry = (y0 + y1) / 2, (y1 - y0) / 2
    rx = (b['belly'][0] + 0.035) * H
    ang = np.linspace(0, 2 * math.pi, 48, endpoint=False)
    outline = np.stack([rx * np.sin(ang) * (1 + 0.04 * np.cos(ang * 2)), yc + ry * np.cos(ang)], 1)
    top = b['bottom'] * H + 0.2 * (b['withers'] - b['bottom']) * H
    hem0 = 0.29 * H

    def hem(P):
        a = np.arctan2(P[:, 0], P[:, 1] - yc)
        return hem0 + 0.018 * H * np.sin(a * 13) + 0.012 * H * np.sin(a * 7 + 1.0) + 0.03 * H * np.clip((P[:, 1] - yc) / ry, 0, 1)
    B.slab(outline, lambda P: (top - hem(P)) / 2, lambda P: (top + hem(P)) / 2, (hem0 - 0.05 * H, top + 0.02 * H),
           ['chest', 'spine', 'hips'], tag='skirt', k=0.05 * H, round_=0.03 * H)
    B.detail(bark(0.02 * H, _MAMMOTH_LOCKS, axis=(0, 0, 1), seed=12), tags=['skirt'])
    # loose locks along the hem, and icicles
    rng = np.random.default_rng(8)
    roots, dirs, lens = [], [], []
    for a in np.linspace(0, 2 * math.pi, 64, endpoint=False):
        p = np.array([rx * math.sin(a) * 0.97, yc + ry * math.cos(a) * 0.97, 0])
        p[2] = hem(p[None])[0] + 0.03 * H
        roots.append(p); dirs.append(unit(np.array([math.sin(a) * 0.15, math.cos(a) * 0.1, -1.0])))
        lens.append(rng.uniform(0.05, 0.1) * H)
    B.add(strands(roots, dirs, np.array(lens), 0.016 * H, n=4, sides=3, gravity=5, tag='lock', seed=3, jitter=0.3)
          .follow(['chest', 'spine', 'hips']))
    for a in np.linspace(0.3, 2 * math.pi + 0.3, 9, endpoint=False):
        p = np.array([rx * math.sin(a) * 0.99, yc + ry * math.cos(a) * 0.99, 0])
        p[2] = hem(p[None])[0] + 0.01 * H
        B.add(tube([p + np.array([0, 0, 0.01 * H]), p - np.array([0, 0, 0.02 * H]), p - np.array([0, 0, rng.uniform(0.05, 0.08) * H])],
                   [0.011 * H, 0.008 * H, 0.0], 5, mat='Crystal', tag='ice').follow(['chest', 'spine', 'hips']))
    Q.lm['skirt'] = (yc, ry, rx, hem0, top)


def _mammoth_snow(B, Q):
    """Snow lying in drifts on the hump, the back and the top of the dome; shaggy hair on the crown."""
    H = Q.H
    for t, sx, rr in ((0.0, 0.0, 0.1), (0.3, 0.03, 0.085), (0.62, -0.02, 0.07)):
        p, bone = Q.back(t)
        p = B.surface(p + np.array([sx * H, 0, 0]), (0, 0, 1), depth=0.0, span=0.3 * H)
        n = B.normal(p)                     # lie along the slope of the back (level drifts stood off the hump like fins)
        B.ellipsoid(p - n * 0.006 * H, (rr * H * 1.25, rr * H * 1.5, 0.026 * H), [bone], R=basis(np.cross(n, (1, 0, 0)), n), tag='snow',
                    k=0.025 * H)
    lm, F = Q.lm['head'], Q.frame
    B.ellipsoid(lm['crown'] + F.up * 0.02 * H - F.fwd * 0.05 * H, (0.07 * H, 0.06 * H, 0.025 * H), 'head', tag='snow', k=0.025 * H)
    s = lm['size']
    roots, dirs = [], []
    for k in range(18):
        a = 2 * math.pi * k / 18
        p = lm['crown'] + F.left * math.cos(a) * s * 0.35 - F.fwd * (0.25 + 0.2 * math.sin(a)) * s
        roots.append(B.surface(p - F.up * 0.5 * s, F.up, depth=0.02 * s, span=2 * s)); dirs.append(unit(F.up * 0.6 - F.fwd * 0.8 + F.left * math.cos(a) * 0.4))
    B.add(strands(roots, dirs, 0.5 * s, 0.07 * s, n=4, sides=3, gravity=40, tag='hair', seed=4, jitter=0.35).rigid('head'))


def _mammoth_trunk(B, Q):
    """The trunk: a chain of four bones hanging from the end of the snout, curling forward at the tip; ringed skin
    and a two-fingered tip."""
    H = Q.H; lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    m = _MAMMOTH_HEAD['muzzle']
    root = F.p(0, (m['start'] + m['len'] * 0.8) * s, m['u1'] * s)
    ctrl = [root, root + F.fwd * 0.3 * s - np.array([0, 0, 0.35 * s]), np.array([0, root[1] - 0.05 * H, 0.42 * H]),
            np.array([0, root[1] - 0.05 * H, 0.22 * H]), np.array([0, root[1] - 0.09 * H, 0.1 * H]),
            np.array([0, root[1] - 0.15 * H, 0.09 * H])]
    pts = _spline(ctrl, 26)
    L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    names, parent = [], 'head'
    cuts = np.linspace(0, L[-1], 5)
    for i in range(4):
        a = pts[np.searchsorted(L, cuts[i]) if i else 0]; b = pts[min(np.searchsorted(L, cuts[i + 1]), len(pts) - 1)]
        names.append(B.bone(f'trunk{i + 1}', a, b, parent)); parent = names[-1]
    r = 0.075 * H * (1 - 0.62 * (L / L[-1]) ** 0.8)
    B.chain(pts, r, names, tag='trunk', k=0.06 * H, joint_k=0.01 * H)
    tip = pts[-1]; d = unit(pts[-1] - pts[-2])
    for sd in (1, -1):   # the two "fingers" at the tip
        B.ball(tip + d * r[-1] * 0.7 + np.array([sd * r[-1] * 0.4, 0, 0]), r[-1] * 0.45, names[-1], tag='trunk', k=r[-1] * 0.3)
    Q.lm['trunk_pts'] = pts
    Q.trunk = names
    B.detail(lambda P, N: -0.012 * H * (0.5 + 0.5 * np.cos(2 * math.pi * _along(P, pts) * L[-1] / (0.035 * H))) ** 6,
             tags=['trunk'])


def _along(P, pts):
    """0..1 position of each point along the polyline pts (nearest segment)."""
    P = np.asarray(P, float); pts = np.asarray(pts, float)
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1); acc = np.concatenate([[0], np.cumsum(seg)])
    best = np.full(len(P), 1e9); t = np.zeros(len(P))
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]; ab = b - a
        u = np.clip(((P - a) @ ab) / max(ab @ ab, 1e-12), 0, 1)
        d = np.linalg.norm(P - (a + np.outer(u, ab)), axis=1)
        m = d < best; best[m] = d[m]; t[m] = (acc[i] + u[m] * seg[i]) / acc[-1]
    return t


def _mammoth_tusks(B, Q):
    """Four ivory tusks: a long pair sweeping out, down and forward and curling up and in, a short pair below them."""
    H = Q.H; lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    Q.lm['tusk_roots'] = []
    for sd in (1, -1):
        lat = F.left * sd
        base = B.surface(F.p(sd * 0.45 * s, 0.55 * s, -0.55 * s), lat, depth=0.1 * s, span=1.5 * s)
        d = unit(F.fwd * 0.55 - np.array([0, 0, 0.75]) + lat * 0.4)
        B.add(horn(base, d, 0.62 * H, 0.2 * s, bend_axis=unit(np.cross(d, np.array([0, 0, 1.0]))), bend=165, n=16, sides=10,
                   tip=0.05, twist_axis=np.array([0, 0, 1.0]), twist=-sd * 70, ridges=0, tag='tusk').rigid('head'))
        b2 = B.surface(F.p(sd * 0.55 * s, 0.35 * s, -0.75 * s), lat, depth=0.06 * s, span=1.5 * s)
        d2 = unit(F.fwd * 0.6 - np.array([0, 0, 0.5]) + lat * 0.65)
        B.add(horn(b2, d2, 0.2 * H, 0.1 * s, bend_axis=unit(np.cross(d2, np.array([0, 0, 1.0]))), bend=90, n=8, sides=8,
                   tip=0.06, tag='tusk').rigid('head'))
        Q.lm['tusk_roots'] += [base, b2]


def _mammoth_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    hairy = pc.tag('body', 'neck', 'shoulder', 'thigh', 'skirt', 'head', 'lock', 'hair', 'tail', 'tuft', 'leg', 'brow')
    # a warm brown coat, darker and redder in the long skirt, grizzled lighter tips on the shoulders and back
    pc.put(mix(C['main'], C['belly'], sstep(0.55 * H, 0.35 * H, pc.P[:, 2])), hairy)
    pc.put(rgb('#8a5a3a'), hairy * pc.up(0.2, 0.8) * np.clip(pc.noise(22 / H, 5, 2) * 1.5 + 0.3, 0, 1) * 0.55)
    streak = np.clip(fbm(pc.P * np.array([1, 1, 0.15]), 30 / H, 2, 9) * 1.8, -1, 1)
    pc.put(shade(C['belly'], 0.7), pc.tag('skirt', 'lock') * np.clip(-streak, 0, 1) * 0.6)
    pc.put(mix(C['main'], rgb('#b89a78'), 0.5), pc.tag('skirt', 'lock') * np.clip(streak, 0, 1) * 0.4)
    # the locks of the skirt: dark in the grooves the sculpt cut, ginger-tipped on the crests, darker toward the hem
    lock = _bark_ridge(pc.P, _MAMMOTH_LOCKS, (0, 0, 1), 12)
    pc.put(rgb('#2e2018'), pc.tag('skirt') * (1 - sstep(0.03, 0.3, lock)) * 0.75)
    pc.put(rgb('#9a6a44'), pc.tag('skirt') * sstep(0.5, 0.95, lock) * pc.above(0.4 * H, 0.7 * H) * 0.5)
    pc.put(shade(C['belly'], 0.75), pc.tag('skirt', 'lock') * pc.below(0.36 * H, 0.5 * H) * 0.5)
    # dark, bare skin on the trunk tip, the ears, the lower legs and the feet
    pc.put(rgb('#3a2e28'), pc.tag('trunk') * 0.9)
    if pc.lm.get('trunk_pts') is not None:
        pc.put(rgb('#5a4a42'), pc.tag('trunk') * sstep(0.7, 0.95, _along(pc.P, pc.lm['trunk_pts'])))
    pc.put(rgb('#3a2e28'), pc.tag('foot') * 0.9)
    pc.put(rgb('#4a3a30'), pc.tag('leg') * (1 - sstep(0.12 * H, 0.2 * H, pc.P[:, 2])) * 0.8)
    pc.put(rgb('#c8bca8'), pc.tag('nail'))
    pc.put(rgb('#2e2420'), pc.tag('ear') * 0.7)
    pc.put(rgb('#5a3a34'), pc.tag('ear_inner'))
    # frost on every upward surface of the coat, snow drifts on the hump and dome, glassy icicles
    frost = hairy * pc.up(0.35, 0.95) * np.clip(pc.noise(40 / H, 11, 2) * 1.6 + 0.2, 0, 1)
    pc.put(mix(C['accent'], np.array([1.0, 1.0, 1.0]), 0.55), frost * 0.85)
    pc.put(rgb('#f4f8ff'), pc.tag('snow'))
    pc.put(mix(C['accent'], rgb('#f4f8ff'), 0.4), pc.tag('snow') * pc.down(-0.8, 0.3))
    pc.put(mix(C['accent'], rgb('#ffffff'), 0.3), pc.tag('ice'))
    # ivory tusks, darker and stained at the roots
    pc.put(C['detail'], pc.tag('tusk'))
    if pc.lm.get('tusk_roots'):
        tr = np.array(pc.lm['tusk_roots'])
        dmin = np.min(np.linalg.norm(pc.P[:, None, :] - tr[None], axis=2), axis=1)
        pc.put(mix(C['detail'], rgb('#8a6a48'), 0.6), pc.tag('tusk') * (1 - sstep(0.02 * H, 0.12 * H, dmin)))
    _common_paint(pc)


def _mammoth_tune(B, Q):
    _install_gait(B, Q)
    _death_roll(B, Q, roll=78, head_up=0.8, seconds=1.3, margin=0.05)
    tr = getattr(Q, 'trunk', [])

    def sway(amp_z, amp_x, cycles=1, lag=0.12):
        def fn(P, t):
            for i, b in enumerate(tr):
                P.rot(b, z=amp_z * wave(t, -lag * (i + 1), cycles), x=amp_x * wave(t, -lag * (i + 1) + 0.25, cycles * 2))
        return fn
    _wrap_clip(B, 'Idle', sway(5, 3))
    _wrap_clip(B, 'Walk', sway(7, 4))
    _wrap_clip(B, 'Run', sway(10, 6))
    _wrap_clip(B, 'Run', lambda P, t: [P.rot(b, x=-(4 + 4 * i)) for i, b in enumerate(tr)])   # carried a little higher at speed

    def atk(P, t):  # the trunk curls up out of the way as the head lowers, then lashes down with the tusk toss
        a, st = attack_curve(t)
        for i, b in enumerate(tr): P.rot(b, x=-(20 + 14 * i) * a + (10 + 6 * i) * st)
    _wrap_clip(B, 'Attack', atk)
    _wrap_clip(B, 'Hit', lambda P, t: [P.rot(b, x=-(8 + 6 * i) * pulse(t, 0, 0.3, 1)) for i, b in enumerate(tr)])
    _wrap_clip(B, 'Death', lambda P, t: [P.rot(b, x=-(16 + 14 * i) * ramp(t, 0.3, 0.8)) for i, b in enumerate(tr)])


CREATURES['tundra_behemoth'] = dict(
    shape='hoofed',
    body=dict(withers=0.8, croup=0.62, length=0.44, chest=(0.2, 0.22), belly=(0.2, 0.21), hips=(0.165, 0.18), bottom=0.42,
              hump=0.12, front=0.1, rear=0.08, k=0.08),
    legs=dict(fh=0.46, hh=0.47, fx=0.12, hx=0.11, fr=(0.1, 0.085, 0.074, 0.072), hr=(0.11, 0.086, 0.074, 0.072), foot='pillar',
              toe=0.035),
    neck=dict(len=0.05, angle=18, r=(0.2, 0.19)),
    head=dict(preset=_MAMMOTH_HEAD, size=0.15, pitch=-8, drop=0.02),
    tail=dict(kind='tuft', len=0.18, r=0.024, droop=78, curl=0, bones=2),
    fur=dict(amount=0.009, freq=12, flow=(0, 0.3, -1)),
    stride=dict(walk=dict(kind='walk', speed=1.7, duty=0.64, stride=0.55, lift=0.12, bob=0.006, nod=2),
                run=dict(kind='walk', speed=2.8, duty=0.5, stride=0.75, lift=0.15, bob=0.01, nod=3)),
    attack='gore',
    colors=dict(socks='#4a3a30', hoof='#3a2e28'),
    mats=dict(Crystal=dict(emit='accent', strength=0.5)),
    features=[_pillar_hind_legs, _mammoth_feet, _mammoth_skirt, _mammoth_snow, _mammoth_trunk, _mammoth_tusks, _mouth_fill],
    paint=_mammoth_paint,
    tune=_mammoth_tune,
)


# ==================================================================================================== unwound_automaton
# The Unwound Beast (Warden). A Triverse skin is fitted over this rig afterwards (tools/blender/rig_triverse_boss.py
# copies these bone weights onto it and keeps the clips), so the proportions, the rest pose and the silhouette are what
# matter most here: the colossal hump, the low broad head, the horns, the harness and the machine on its back.
_OX_HEAD = dict(
    skull=(0.95, 0.85, 0.8),
    crown=dict(f=0.05, u=0.35, r=(1.0, 0.55, 0.42), k=0.3),                # the broad flat poll between the horns
    muzzle=dict(start=0.4, len=1.3, base=0.78, tip=0.68, u0=-0.1, u1=-0.52, squash=(1.18, 0.9), k=0.45),
    jaw=dict(start=0.2, len=1.2, base=0.55, tip=0.48, u0=-0.58, u1=-0.84, squash=(1.1, 0.7), k=0.25),
    mouth=dict(kind='slit', t=0.08, w=1.45, f0=0.4),
    nose=None,                                                              # _ox_nose: a bovine muzzle plate
    cheeks=dict(r=(0.35, 0.5, 0.35), x=0.62, f=0.35, u=-0.3, k=0.25),
    eyes=dict(r=0.13, x=0.74, f=0.32, u=0.2, yaw=58, pitch=2, protrude=0.5, lid=0.34, low=0.16, tilt=26, iris='#ffcf6a',
              glow=True, pupil='wide', iris_deg=58, pupil_frac=0.32, brow=dict(r=0.24, lift=0.78, fwd=0.15, len=1.9, tilt=30, k=0.25)),
    ears=dict(kind='pointed', len=0.8, w=0.42, x=0.92, f=-0.3, u=0.05, out=98, back=18, cup=0.35, open=70),
)


def _gear(c, axis, R, teeth, width, tooth=0.13, rim=0.2, spokes=5, broken=(), tag='gear', hub_tag='hub'):
    """A spur gear around the axis through c: a toothed rim (the teeth in `broken` snapped off), a hub and spokes."""
    a = unit(axis); e1 = unit(np.cross(a, [0, 0, 1.0]) if abs(a[2]) < 0.9 else np.cross(a, [1.0, 0, 0])); e2 = np.cross(a, e1)
    c = np.asarray(c, float)
    ring = []
    for k in range(teeth):
        for fr, tip in ((0.0, 0), (0.14, 1), (0.36, 1), (0.5, 0)):
            ang = 2 * math.pi * (k + fr) / teeth
            rr = R * (1 + tooth * tip * (k not in broken))
            ring.append((math.cos(ang), math.sin(ang), rr))
    m = len(ring); Ri = R * (1 - rim)
    V = []
    for side_ in (0.5, -0.5):
        for cs, sn, rr in ring: V.append(c + a * width * side_ + (e1 * cs + e2 * sn) * rr)
        for cs, sn, rr in ring: V.append(c + a * width * side_ + (e1 * cs + e2 * sn) * Ri)
    def vi(sd, inner, i): return sd * 2 * m + inner * m + i % m
    F = []
    for i in range(m):
        F.append((vi(0, 0, i), vi(0, 0, i + 1), vi(0, 1, i + 1), vi(0, 1, i)))         # front face
        F.append((vi(1, 0, i), vi(1, 1, i), vi(1, 1, i + 1), vi(1, 0, i + 1)))         # back face
        F.append((vi(0, 0, i), vi(1, 0, i), vi(1, 0, i + 1), vi(0, 0, i + 1)))         # outer wall with the teeth
        F.append((vi(0, 1, i), vi(0, 1, i + 1), vi(1, 1, i + 1), vi(1, 1, i)))         # inner wall
    parts = [Part(V, F, 'Metal', tag, smooth=False)]
    parts.append(tube([c - a * width * 0.9, c + a * width * 0.9], [R * 0.22, R * 0.22], 12, mat='Metal', tag=hub_tag))
    for k in range(spokes):
        ang = 2 * math.pi * (k + 0.25) / spokes; d = e1 * math.cos(ang) + e2 * math.sin(ang)
        parts.append(tube([c + d * R * 0.18, c + d * Ri * 1.02], [(width * 0.3, R * 0.07)] * 2, 4, up=a, mat='Metal', tag=tag, smooth=False))
    return merge_parts(parts)


def _spring(c, axis, r, h, turns, wire, tag='spring'):
    """A coil spring (a helix of wire) from c along axis."""
    a = unit(axis); e1 = unit(np.cross(a, [0, 1.0, 0]) if abs(a[1]) < 0.9 else np.cross(a, [1.0, 0, 0])); e2 = np.cross(a, e1)
    n = int(turns * 14) + 1
    t = np.linspace(0, 1, n)
    pts = np.asarray(c, float) + np.outer(t * h, a) + np.outer(np.cos(2 * math.pi * turns * t) * r, e1) + np.outer(np.sin(2 * math.pi * turns * t) * r, e2)
    return tube(pts, np.full(n, wire), 6, mat='Metal', tag=tag)


def _ox_nose(B, Q):
    """The broad, flat, moist muzzle plate of a bovine across the front of the snout (not a dog's button nose), with
    two big comma-shaped nostrils flaring at its corners."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    m = _OX_HEAD['muzzle']
    tip = F.p(0, (m['start'] + m['len']) * s, m['u1'] * s)
    c = tip + F.fwd * m['tip'] * s * 0.72 + F.up * m['tip'] * s * 0.12
    plate = ball_part(c, 1.0, 16, 8, scale=(m['tip'] * s * 1.05, m['tip'] * s * 0.4, m['tip'] * s * 0.62), R=F.M, mat='Gloss', tag='nose')
    B.add(plate.rigid('head'))
    for sd in (1, -1):
        n0 = c + F.fwd * m['tip'] * s * 0.36 + F.left * sd * m['tip'] * s * 0.55 - F.up * m['tip'] * s * 0.05
        B.add(ball_part(n0, 1.0, 10, 6, scale=(m['tip'] * s * 0.22, m['tip'] * s * 0.12, m['tip'] * s * 0.3),
                        R=F.M @ rot_axis((0, 1, 0), sd * 25), tag='nostril', col=(0.012, 0.01, 0.01)).rigid('head'))
    lm['nose'] = c + F.fwd * m['tip'] * s * 0.4


def _ox_horns(B, Q):
    """Enormous horns: out of the poll sideways, sweeping forward and up and hooking in at the points (an aurochs
    lyre), ringed at the base; the last quarter sheathed in brass with a collar and a brass point."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    Fw = F.at(F.o); Fw.M = basis((0, -1, 0))      # level: the head is carried low and pitched down
    Q.lm['horn_tips'] = []
    for sd in (1, -1):
        def P_(x, f, u): return Fw.p(sd * x * s, f * s, u * s)
        base = B.surface(P_(0.62, -0.05, 0.42), unit(F.left * sd + F.up * 0.35), depth=0.15 * s, span=2 * s)
        ctrl = [base, P_(1.65, -0.12, 0.62), P_(2.65, 0.25, 0.95), P_(3.15, 1.1, 1.6), P_(2.95, 1.85, 2.4), P_(2.45, 2.2, 3.1)]
        pts = _spline(ctrl, 30)
        t = np.linspace(0, 1, len(pts))
        rad = s * (0.36 * (1 - t) ** 0.8 + 0.035) * (1 + 0.06 * np.maximum(0, np.sin(t * 60)) * (1 - t))
        k = int(len(pts) * 0.72)
        B.add(tube(pts[:k + 1], rad[:k + 1], 12, tag='horn', mat='Gloss').rigid('head'))
        # brass sheath, collar ring and point
        cap = pts[k:]; cr = rad[k:] * 1.12
        cr[-1] = 0.0
        tipx = cap[-1] + unit(cap[-1] - cap[-2]) * 0.25 * s
        B.add(tube(np.vstack([cap[:-1], tipx]), np.concatenate([cr[:-1], [0.0]]), 12, mat='Metal', tag='brass').rigid('head'))
        d0 = unit(pts[k + 1] - pts[k - 1])
        B.add(tube([pts[k] - d0 * 0.06 * s, pts[k] + d0 * 0.1 * s], [rad[k] * 1.35, rad[k] * 1.3], 12, mat='Metal', tag='brass').rigid('head'))
        for j in (k + 3, k + 5):
            dj = unit(pts[j + 1] - pts[j - 1])
            B.add(tube([pts[j] - dj * 0.03 * s, pts[j] + dj * 0.03 * s], [rad[j] * 1.22, rad[j] * 1.22], 12, mat='Metal', tag='brass').rigid('head'))
        Q.lm['horn_tips'].append(tipx)


def _ox_shag(B, Q):
    """The shaggy masses under the strands: thick hair bulking out the upper forelegs and the front of the chest,
    a heavy beard under the jaw and a crest of mane over the hump; combed into long vertical locks."""
    H = Q.H; lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    for lg in Q.legs:
        if not lg['front']: continue
        up, lo = lg['bones'][1], lg['bones'][2]
        a, b = B.bhead(up), B.bhead(lo)
        B.limb(a + np.array([0, -0.01 * H, 0.02 * H]), b + np.array([lg['side'] * 0.004 * H, -0.01 * H, -0.04 * H]), 0.13 * H, 0.1 * H,
               [up, 'chest'], tag='mane', k=0.05 * H)
    nb = Q.lm['neck_base']
    B.ellipsoid(nb + np.array([0, -0.05 * H, -0.2 * H]), (0.17 * H, 0.12 * H, 0.2 * H), ['chest', 'neck1'], tag='mane', k=0.06 * H)
    B.ellipsoid(F.p(0, 0.55 * s, -0.95 * s), (0.45 * s, 0.7 * s, 0.55 * s), ['jaw', 'head'], R=F.M, tag='mane', k=0.3 * s)
    B.detail(bark(0.012 * H, 10.0, axis=(0, 0.25, 1), seed=21), tags=['mane'])
    # the bony frame of the hindquarters: hip points and pin bones either side of the tail head, so the rump reads
    # as an ox's angular croup rather than a round bear's behind
    b = Q.p['body']; yh = b['length'] / 2 * H; hw = b['hips'][0] * H; top = b['croup'] * H
    for sd in (1, -1):
        B.ellipsoid((sd * hw * 0.9, yh - 0.03 * H, top - 0.03 * H), (0.04 * H, 0.055 * H, 0.03 * H), ['hips'], tag='body', k=0.035 * H)
        B.ellipsoid((sd * hw * 0.45, yh + 0.1 * H, top - 0.05 * H), (0.03 * H, 0.04 * H, 0.03 * H), ['hips'], tag='body', k=0.03 * H)


def _ox_hair(B, Q):
    """Shaggy dark hair: a beard under the chin, long 'chaps' on the forelegs, a mane over the hump and a forelock."""
    H = Q.H; lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    rng = np.random.default_rng(31)
    # beard
    roots, dirs = [], []
    for k in range(22):
        f = rng.uniform(0.3, 1.3) * s; x = rng.uniform(-0.35, 0.35) * s
        roots.append(B.surface(F.p(x, f, -0.3 * s), -F.up, depth=0.03 * s, span=1.5 * s))
        dirs.append(unit(-F.up * 0.7 + np.array([0, 0, -1.0]) + F.fwd * 0.1))
    B.add(strands(roots, dirs, 0.75 * s, 0.09 * s, n=4, sides=4, gravity=20, tag='hair', seed=2, jitter=0.3).follow(['jaw', 'head']))
    # forelock between the horns
    roots, dirs = [], []
    for k in range(14):
        x = rng.uniform(-0.55, 0.55) * s
        roots.append(B.surface(F.p(x, 0.2 * s, 0.2 * s), F.up, depth=0.03 * s, span=1.5 * s))
        dirs.append(unit(F.up * 0.4 + F.fwd * 1.0 + F.left * x / s * 0.5))
    B.add(strands(roots, dirs, 0.6 * s, 0.08 * s, n=4, sides=4, gravity=35, tag='hair', seed=5, jitter=0.3).rigid('head'))
    # the chaps: long hair hanging from the upper forelegs and the front of the chest
    for lg in Q.legs:
        if not lg['front']: continue
        up, lo = lg['bones'][1], lg['bones'][2]
        a, b = B.bhead(up), B.bhead(lo)
        roots, dirs = [], []
        for k in range(26):
            u = rng.uniform(0.0, 1.05); ang = rng.uniform(-110, 110)
            c = a * (1 - u) + b * u
            d = np.array([lg['side'] * math.sin(math.radians(ang)), -math.cos(math.radians(ang)), 0.0])
            roots.append(B.surface(c, d, depth=0.004 * H, span=0.3 * H)); dirs.append(unit(d * 0.4 + np.array([0, 0, -1.0])))
        B.add(strands(roots, dirs, 0.1 * H, 0.016 * H, n=4, sides=4, gravity=30, tag='hair', seed=7 + lg['side'], jitter=0.35)
              .follow([up, lo, 'chest']))
    # the hump mane
    roots, dirs = [], []
    for t in np.linspace(-0.25, 0.35, 16):
        for sx in (-0.03, 0.0, 0.03):
            if t < 0:
                p = B.surface(Q.lm['neck_base'] * (1 + t * 2) + Q.lm['neck_top'] * (-t * 2) + np.array([sx * H, 0, 0.2 * H]),
                              (0, 0, 1), depth=0.004 * H, span=0.4 * H)
            else:
                p, _ = Q.back(t, depth=0.004 * H); p = p + np.array([sx * H, 0, 0])
            roots.append(p); dirs.append(unit(np.array([sx * 12, -0.3, 1.0])))
    B.add(strands(roots, dirs, 0.07 * H, 0.016 * H, n=4, sides=4, gravity=45, tag='hair', seed=9, jitter=0.35)
          .follow(['neck1', 'neck2', 'chest', 'spine']))


def _ox_harness(B, Q):
    """The broken clockwork harness: a bronze-bound wooden yoke across the shoulders with two bows round the neck,
    a riveted girth and breast strap (one snapped end hanging), and the machine on the back: a brass drum between
    two great gears, a small gear meshing on top, a balance wheel, a coil spring and a mainspring barrel on struts,
    a glowing amber escapement at its heart. The gears and the balance wheel have bones of their own so they tick."""
    H = Q.H; b = Q.p['body']
    rng = np.random.default_rng(4)
    body_bones = ['chest', 'spine', 'hips']
    # ---- yoke: across the top of the neck in front of the hump, a bronze U bow round the neck below it
    nb, nt = Q.lm['neck_base'], Q.lm['neck_top']
    nd = unit(nt - nb)
    yc = nb + nd * 0.2 * np.linalg.norm(nt - nb) + np.array([0, -0.02 * H, 0])
    ytop = B.surface(yc + np.array([0, 0, 0.1 * H]), (0, 0, 1), depth=0.012 * H, span=0.5 * H) + np.array([0, 0, 0.028 * H])
    half = (b['chest'][0] + 0.1) * H
    yk = [ytop + np.array([x, 0, -0.035 * H * (abs(x) / half) ** 2]) for x in np.linspace(-half, half, 9)]
    B.add(tube(yk, np.full(9, 0.03 * H), 10, tag='wood', mat='Cloth').follow(['neck1', 'chest']))
    for sd in (1, -1):
        end = yk[0] if sd < 0 else yk[-1]
        B.add(tube([end - np.array([sd * 0.03 * H, 0, 0]), end + np.array([sd * 0.02 * H, 0, 0])], [0.036 * H, 0.034 * H], 10,
                   mat='Metal', tag='brass').follow(['neck1', 'chest']))
        B.add(ball_part(end + np.array([sd * 0.03 * H, 0, 0]), 0.028 * H, 10, 6, mat='Metal', tag='brass').follow(['neck1', 'chest']))
    ring = B.band(yc, nd, 0.02 * H, 0.01 * H, ['neck1'], n=24, gap=0.012 * H, span=0.6 * H).ring
    lowr = [q for q in ring if q[2] < ytop[2] - 0.03 * H]
    lowr.sort(key=lambda q: math.atan2(q[0], -(q[2] - yc[2])))
    xs = max(abs(q[0]) for q in lowr)
    bow = [np.array([-xs, ytop[1], ytop[2] - 0.01 * H])] + lowr + [np.array([xs, ytop[1], ytop[2] - 0.01 * H])]
    B.add(tube(bow, np.full(len(bow), 0.014 * H), 7, mat='Metal', tag='brass').follow(['neck1', 'chest']))
    for x in (-0.35, -0.12, 0.12, 0.35):   # bronze bands round the beam
        p = yk[4] + np.array([x * half * 2, 0, -0.035 * H * (abs(x * 2)) ** 2])
        B.add(tube([p - np.array([0.008 * H, 0, 0]), p + np.array([0.008 * H, 0, 0])], [0.034 * H] * 2, 10, mat='Metal', tag='brass')
              .follow(['neck1', 'chest']))
    # ---- straps: a girth behind the forelegs, a breast strap across the chest; brass rivets
    ys = -b['length'] / 2 * H
    zc = 0.5 * (b['withers'] + b['bottom']) * H
    girth = B.band((0, ys + 0.12 * H, zc), (0, 1, 0.15), 0.05 * H, 0.012 * H, body_bones, n=30, gap=0.01 * H, mat='Cloth', tag='strap',
                   span=0.8 * H)
    B.add(girth)
    brs = B.band(nb + np.array([0, -0.08 * H, -0.1 * H]), unit(np.array([0, -1.0, 0.55])), 0.045 * H, 0.012 * H, ['chest', 'neck1'],
                 n=28, gap=0.01 * H, mat='Cloth', tag='strap', span=0.8 * H)
    B.add(brs)
    for ring in (girth.ring, brs.ring):
        c = ring.mean(0)
        for k in range(0, len(ring), 3):
            p = ring[k]; n = unit(p - c)
            B.add(stud(p + n * 0.014 * H, n, 0.011 * H, h=0.5, seg=6, mat='Metal', tag='brass').follow(body_bones))
    # a snapped strap end hanging from the girth on the right flank, and a trailing chain on the left
    r0 = min(girth.ring, key=lambda q: q[0] + abs(q[2] - zc) * 0.5)          # the right flank, halfway down
    hang = [r0 + np.array([-0.01 * H, 0, 0]), r0 + np.array([-0.025 * H, 0.02 * H, -0.06 * H]), r0 + np.array([-0.02 * H, 0.05 * H, -0.12 * H]),
            r0 + np.array([0.0, 0.07 * H, -0.17 * H])]
    B.add(tube(hang, [(0.006 * H, 0.024 * H)] * 4, 4, up=(1, 0, 0), mat='Cloth', tag='strap', twist=60).follow(body_bones))
    # ---- the machine on the back
    top, _ = Q.back(0.5)
    R = 0.16 * H; w = 0.065 * H
    ctr = top + np.array([0, 0, R * 0.85])
    Q.lm['machine'] = ctr
    # saddle pad and a brass cradle holding the drum
    pad = B.band(np.array([0, ctr[1], zc]), (0, 1, 0), 0.2 * H, 0.012 * H, body_bones, n=30, gap=0.006 * H, mat='Cloth', tag='strap',
                 span=0.8 * H)
    B.add(pad)
    drum_half = 0.11 * H
    B.add(tube([ctr - np.array([drum_half, 0, 0]), ctr + np.array([drum_half, 0, 0])], [R * 0.72] * 2, 20, mat='Metal', tag='brass').rigid('spine'))
    for x in (-drum_half, -drum_half * 0.3, drum_half * 0.3, drum_half):
        B.add(tube([ctr + np.array([x - 0.008 * H, 0, 0]), ctr + np.array([x + 0.008 * H, 0, 0])], [R * 0.78] * 2, 20, mat='Metal',
                   tag='brass_dark').rigid('spine'))
    for sd in (1, -1):   # struts from the drum down to the pad
        for dy in (-0.09, 0.09):
            a = ctr + np.array([sd * drum_half * 0.8, dy * H, -R * 0.4])
            bb = B.surface(np.array([sd * 0.1 * H, ctr[1] + dy * H, zc]), (sd * 0.5, 0, 1), depth=-0.01 * H, span=0.6 * H)
            B.add(tube([a, bb], [0.012 * H, 0.014 * H], 6, mat='Metal', tag='brass_dark').rigid('spine'))
    # the escapement: an amber glow in a slot on top of the drum
    B.add(ball_part(ctr + np.array([0, 0, R * 0.62]), R * 0.2, 12, 6, scale=(2.2, 0.6, 0.5), mat='Glow', tag='core').rigid('spine'))
    # the great gears either side, on bones of their own (they tick round)
    for sd, teeth, broken in ((1, 18, (3, 4)), (-1, 18, (11,))):  # 18 teeth: _ox_tune turns them by whole pitches
        gc = ctr + np.array([sd * (drum_half + w * 0.8), 0, 0])
        gb = B.bone('gear_' + side(sd), gc, gc + np.array([sd * 0.08 * H, 0, 0]), 'spine')
        B.add(_gear(gc, (1, 0, 0), R * 1.05, teeth, w, broken=broken).rigid(gb))
        B.add(ball_part(gc + np.array([sd * w * 0.95, 0, 0]), R * 0.12, 10, 6, scale=(0.6, 1, 1), mat='Glow', tag='core').rigid(gb))
    # a small gear on top meshing with the drum, and the balance wheel behind it
    tg = ctr + np.array([0, -R * 0.35, R * 1.12])
    gtb = B.bone('gear_T', tg, tg + np.array([0.06 * H, 0, 0]), 'spine')
    B.add(_gear(tg, (1, 0, 0), R * 0.42, 10, w * 0.8, spokes=4).rigid(gtb))
    bc = ctr + np.array([0, R * 0.55, R * 1.05])
    bwb = B.bone('balance', bc, bc + np.array([0, 0, 0.06 * H]), 'spine')
    ring = [bc + np.array([math.cos(a) * R * 0.45, math.sin(a) * R * 0.45, 0]) for a in np.linspace(0, 2 * math.pi, 25)]
    B.add(tube(ring, np.full(25, 0.01 * H), 6, mat='Metal', tag='brass', cap0=False, cap1=False).rigid(bwb))
    for a in (0, math.pi / 2):
        d = np.array([math.cos(a), math.sin(a), 0])
        B.add(tube([bc - d * R * 0.45, bc + d * R * 0.45], [0.007 * H] * 2, 4, mat='Metal', tag='brass').rigid(bwb))
    B.add(tube([bc - np.array([0, 0, R * 0.5]), bc + np.array([0, 0, 0.02 * H])], [0.01 * H] * 2, 6, mat='Metal', tag='brass_dark').rigid('spine'))
    # the coil spring, sprung loose and leaning, and the mainspring barrel with its spiral on the left flank
    sp = ctr + np.array([-drum_half * 0.55, R * 0.25, R * 0.62])
    B.add(_spring(sp, unit(np.array([-0.35, 0.3, 1.0])), R * 0.2, R * 1.25, 6.5, 0.008 * H).rigid('spine'))
    mb = ctr + np.array([drum_half * 0.2, R * 1.25, -R * 0.1])
    B.add(tube([mb - np.array([0.05 * H, 0, 0]), mb + np.array([0.05 * H, 0, 0])], [R * 0.42] * 2, 16, mat='Metal', tag='brass').rigid('spine'))
    th = np.linspace(0, 2 * math.pi * 3.2, 60); rr = R * (0.08 + 0.3 * th / th[-1])
    spiral = np.stack([np.full(60, mb[0] + 0.052 * H), mb[1] + rr * np.cos(th), mb[2] + rr * np.sin(th)], 1)
    B.add(tube(spiral, [(0.004 * H, 0.02 * H)] * 60, 4, up=(0, 1, 0), mat='Metal', tag='brass_dark').rigid('spine'))
    # the great winding key in the back of the drum: the beast is wound down, and the key has its own bone
    kd = unit(np.array([0, 0.55, 0.85])); kb = ctr + np.array([0, R * 0.55, R * 0.45])
    kbone = B.bone('key', kb, kb + kd * 0.1 * H, 'spine')
    B.add(tube([kb - kd * 0.02 * H, kb + kd * 0.16 * H], [0.016 * H, 0.014 * H], 10, mat='Metal', tag='brass').rigid(kbone))
    B.add(tube([kb + kd * 0.03 * H, kb + kd * 0.05 * H], [0.026 * H] * 2, 12, mat='Metal', tag='brass_dark').rigid(kbone))
    kt = kb + kd * 0.19 * H
    side_ax = np.array([1.0, 0, 0])
    for sd in (1, -1):   # the two lobes of the key's bow
        B.add(ball_part(kt + side_ax * sd * 0.055 * H, 1.0, 14, 7, scale=(0.065 * H, 0.05 * H, 0.014 * H), R=basis(side_ax * sd, kd)[:, [1, 2, 0]],
                        mat='Metal', tag='brass').rigid(kbone))
    B.add(ball_part(kt, 0.024 * H, 10, 6, mat='Metal', tag='brass_dark').rigid(kbone))
    # a snapped drive rod sticking up out of the works
    rb = ctr + np.array([drum_half * 0.6, -R * 0.7, R * 0.3])
    B.add(tube([rb, rb + np.array([0.03 * H, -0.06 * H, 0.16 * H])], [0.012 * H, 0.009 * H], 6, mat='Metal', tag='brass_dark').rigid('spine'))


def _ox_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    hide = pc.tag('body', 'neck', 'shoulder', 'thigh', 'leg', 'head', 'muzzle', 'jaw', 'brow', 'cheek', 'tail')
    # dark umber hide, darker still down the legs and on the shaggy front, a paler greyish muzzle
    pc.put(shade(C['main'], 0.7), hide * (1 - sstep(0.15 * H, 0.45 * H, pc.P[:, 2])) * 0.8)
    pc.put(mix(C['main'], C['belly'], 0.4), pc.tag('body', 'thigh') * pc.up(0.3, 0.9) * np.clip(pc.noise(18 / H, 4, 2) + 0.2, 0, 1) * 0.5)
    pc.put(shade(C['main'], 0.62), pc.tag('hair'))
    pc.put(mix(shade(C['main'], 0.62), rgb('#6a5040'), 0.5), pc.tag('hair') * np.clip(pc.noise(60 / H, 2, 1) + 0.3, 0, 1) * 0.6)
    q = pc.P - F.o
    pc.put(rgb('#8a8078'), pc.tag('muzzle', 'jaw') * sstep(0.7 * s, 1.3 * s, q @ F.fwd) * 0.8)
    pc.put(rgb('#2e2624'), pc.tag('nose'))
    pc.put(rgb('#1e1814'), pc.tag('hoof'))
    # horns: pale ivory-grey, darker ringed roots; brass bright with dark verdigris in its creases, darker brass bands
    pc.put(rgb('#d8ccb4'), pc.tag('horn'))
    pc.put(rgb('#6a5a48'), pc.tag('horn') * pc.near(lm['crown'], 0.5 * s, 1.8 * s) * 0.8)
    brass = pc.tag('brass', 'brass_dark', 'gear', 'hub', 'spring')
    pc.put(C['detail'], brass)
    pc.put(shade(C['detail'], 0.6), pc.tag('brass_dark', 'hub'))
    pc.put(rgb('#4a8070'), brass * np.clip(pc.cav * 2.0, 0, 1) * 0.5)
    pc.put(rgb('#5a8a78'), brass * np.clip(pc.noise(50 / H, 6, 2) * 2.5 - 1.5, 0, 1) * 0.4)
    # the leather straps and the old wooden yoke
    pc.put(rgb('#3a2418'), pc.tag('strap'))
    pc.put(mix(rgb('#5a3a22'), rgb('#7a5434'), np.clip(pc.stripes((1, 0, 0), 60 / H, 0.4, 0.2, warp=0.6), 0, 1)), pc.tag('wood'))
    pc.put(C['accent'], pc.tag('core'))
    _common_paint(pc)


def _ox_tune(B, Q):
    GW, GR = _install_gait(B, Q)
    H = B.H
    B.res = H / 150            # a boss: a finer skin (the budget is 40k triangles)
    B.cav_strength = 0.4
    B.cam.update(azim=-40, elev=10)
    tails = Q.tail

    def gears(P, t, turns=1, tick=True):
        """Clockwork: the great gears turn a whole number of tooth pitches per loop (so the loop is seamless), the top
        gear the other way, the balance wheel swings to and fro."""
        k = turns
        step = (math.floor(t * 6 * k) + ease((t * 6 * k) % 1.0 * 3)) / (6 * k) if tick else t
        P.rot('gear_L', y=360 / 18 * k * step); P.rot('gear_R', y=-360 / 18 * k * step)
        P.rot('gear_T', y=-360 / 10 * k * step * 2)
        P.rot('balance', y=70 * math.sin(2 * math.pi * 6 * k * t))
        P.rot('key', y=180 * k * ease(t) if tick else 0.0)          # the winding key: half a turn (the bow is two-fold)
    _wrap_clip(B, 'Idle', lambda P, t: gears(P, t, 1))
    _wrap_clip(B, 'Walk', lambda P, t: gears(P, t, 1, tick=False))
    _wrap_clip(B, 'Run', lambda P, t: gears(P, t, 1, tick=False))

    def attack(P, t):
        """A charge: lower the colossal head and paw the ground twice, rock back on the haunches, then lunge a long
        step and hook the horns up and across; recover to the Idle pose."""
        a, st = attack_curve(t)
        offs = {}
        scrape = sum(pulse(t, t0, t0 + 0.07, t0 + 0.16) for t0 in (0.08, 0.3))
        rake = ramp(t, 0.08, 0.24) * (1 - ramp(t, 0.24, 0.3)) + ramp(t, 0.3, 0.46) * (1 - ramp(t, 0.46, 0.52))
        P.move('root', 0, 0.06 * H * a - 0.24 * H * st, -0.045 * H * a + 0.02 * H * st)
        P.rot('root', x=6 * a - 5 * st, y=-3 * a * scrape)
        P.rot('hips', x=-4 * a)
        P.rot('neck1', x=16 * a - 30 * st, z=-6 * st); P.rot('neck2', x=10 * a - 14 * st)
        P.rot('head', x=16 * a - 26 * st, y=14 * st, z=-8 * st)
        P.rot('jaw', x=-10 * pulse(t, 0.55, 0.66, 0.85))
        offs['fR'] = (0, -0.05 * H * scrape + 0.07 * H * rake - 0.2 * H * st, 0.09 * H * scrape + 0.06 * H * math.sin(math.pi * min(1, st * 1.3)) * (t < 0.8))
        offs['fL'] = (0, -0.2 * H * st, 0.07 * H * math.sin(math.pi * min(1, st * 1.3)) * (t < 0.8))
        for i, tb in enumerate(tails): P.rot(tb, x=-18 * a + 20 * st, z=12 * a * wave(t, -0.1 * i, 3))
        for e in ('ear_L', 'ear_R'): P.rot(e, x=25 * a)
        QP.stand(P, Q, offs)
    _replace_clip(B, 'Attack', attack, 1.35)

    def hit(P, t):
        k = pulse(t, 0.0, 0.22, 1.0)
        P.move('root', 0.02 * H * k, 0.05 * H * k, 0.01 * H * k)
        P.rot('root', x=-5 * k, y=5 * k)
        P.rot('neck1', x=-14 * k, z=8 * k); P.rot('head', x=-12 * k, y=-6 * k)
        P.rot('jaw', x=-18 * k)
        for e in ('ear_L', 'ear_R'): P.rot(e, x=30 * k)
        for tb in tails: P.rot(tb, x=12 * k)
        QP.stand(P, Q)
        P.rot('balance', y=90 * k)
    _replace_clip(B, 'Hit', hit, 0.45)

    lift = _roll_lift(B, Q, 80)

    def death(P, t):
        """The forelegs buckle first (it drops to its knees), the hindquarters follow, then it keels over onto its
        side, the torso resting on the ground (see _death_roll), the head rolled back so a horn does not stab into
        it; the gears run down."""
        kneel = ramp(t, 0.0, 0.35); sink = ramp(t, 0.25, 0.6); fall = ramp(t, 0.5, 0.92)
        need = lift(80 * fall) + 0.01 * H
        P.move('root', 0, 0, max(-0.12 * H * kneel - 0.08 * H * sink, need) - 0.005 * H * fall)
        P.rot('root', x=10 * kneel - 8 * sink, y=80 * fall)
        P.rot('neck1', x=18 * kneel - 26 * fall, z=12 * fall, y=-24 * fall); P.rot('neck2', x=-6 * fall, y=-16 * fall)
        P.rot('head', x=12 * kneel, z=10 * fall)
        _upright_head(P, Q.frame.fwd, fall)
        P.rot('jaw', x=-18 * ramp(t, 0.6, 0.95))
        for i, tb in enumerate(tails): P.rot(tb, x=-10 * fall, z=-8 * fall)
        W = P.world('root')
        for lg in Q.legs:
            rest = Q.lm['feet'][lg['key']]
            fold = rest + np.array([0, (-0.12 if lg['front'] else 0.1) * H, 0.2 * H])
            carried = W[:3, :3] @ (fold - P.rest_head('root')) + W[:3, 3]
            w = ramp(t, 0.1, 0.5) if lg['front'] else ramp(t, 0.35, 0.8)
            f = rest * (1 - w) + carried * w
            f[2] = max(f[2], 0.05 * H)
            QP.plant(P, Q, lg, f, flex=(70 if lg['front'] else 40) * w, curl=30 * w)
        P.rot('gear_L', y=12 * ease(t)); P.rot('gear_R', y=-12 * ease(t)); P.rot('balance', y=40 * math.sin(6 * t) * (1 - t))
    _replace_clip(B, 'Death', death, 1.3)


CREATURES['unwound_automaton'] = dict(
    shape='hoofed',
    body=dict(withers=0.84, croup=0.56, length=0.5, chest=(0.2, 0.25), belly=(0.17, 0.19), hips=(0.13, 0.15), bottom=0.36,
              hump=0.25, front=0.14, rear=0.06, k=0.08),
    legs=dict(fh=0.42, hh=0.43, fx=0.12, hx=0.1, fr=(0.12, 0.078, 0.058, 0.052), hr=(0.13, 0.078, 0.056, 0.05), toe=0.07,
              foot='cloven'),
    neck=dict(len=0.12, angle=4, r=(0.21, 0.16)),
    head=dict(preset=_OX_HEAD, size=0.125, pitch=-32, drop=0.04),
    tail=dict(kind='tuft', len=0.34, r=0.022, droop=80, curl=0, bones=3),
    fur=dict(amount=0.008, freq=16, flow=(0, 0.3, -1)),
    stride=dict(walk=dict(kind='walk', speed=0.9, duty=0.66, stride=0.45, lift=0.11, bob=0.006, nod=2.5),
                run=dict(kind='trot', speed=1.7, duty=0.5, stride=0.62, lift=0.14, bob=0.012, nod=3)),
    attack='gore',
    colors=dict(socks='#2a1e16', hoof='#1e1814'),
    mats=dict(Glow=dict(emit='accent', strength=3.0), Metal=dict(rough=0.3, metal=0.85)),
    features=[_cloven_hooves(), _ox_nose, _ox_shag, _ox_horns, _ox_hair, _ox_harness, _mouth_fill],
    paint=_ox_paint,
    tune=_ox_tune,
)
