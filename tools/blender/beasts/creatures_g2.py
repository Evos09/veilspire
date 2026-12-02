"""
Beast definitions, group 2 (Author: Claude): the paw and sprawl quadrupeds - cinder_fox, frostfang_wolf, rust_hound,
nightbloom_panther, the Sand Sultan (sultan_scarabex, a Warden boss), bog_lurker, shardback_lizard, magma_salamander.

Each entry of CREATURES is the definition handed to the creature's body plan (the plan comes from its spec entry in
assets_src/bestiary_spec.json; see the plan module's docstring for every key, and creatures_g1.py / g3 / g5 for worked
examples). Build with  blender -b -P tools/blender/beasts/build.py -- <id>   (or --group g2)

The plan modules are shared by every group, so what this group needs beyond quadruped.py lives here (it replaces the
plan's clips and wraps a few Beast methods per creature; the shared files are untouched):
  gaits     _gaits(B, Q, walk, run) replaces the plan's Walk / Run with cycles made from a speed, a cycle length and a
            duty factor (_gait). A gallop has two suspension phases, so its stride is the stance excursion plus the
            flight (the plan shortened the excursion to the legs' reach and kept the cadence, so its runs came out
            barely faster than the walks); the back arches and stretches and the body pitches. A sprawler trots with
            a 20-25 degree lateral S-bend whose shoulder and hip girdles carry the feet. The body sits just low enough
            for every planted foot to reach (_crouch).
  mouths    _mouth_open(B, Q, ...) makes the head's mouth slit a real split: the whole lower jaw, chin and lower lip
            follow 'jaw' (blending to the head round the corners and under the throat only), with a dark mouth pocket,
            a tongue and teeth on both jaws. The slit must be at least ~2 skin-grid cells wide to open (head
            mouth=dict(t=...) in head units), so the loops press the lips together (_jaw rest < 0).
  ground    _finish_clips(B, Q) is the last pass over every clip, on the posed finished skin (_probe): tails (and
            the lurker's toes) swing up so their skin stays above the ground, a dying body comes to rest on the ground
            instead of sinking into it, Attack and Hit start and end on Idle's first tail pose, and the build log
            reports the lowest skin point of every clip.
  _post(B, fn)          run fn(clip name, P, t) after each frame's pose: bones the plan does not know (the fox's side
                        tails, the salamander's gills, the monitor's tongue) and the jaw (_jaw).
  _clip(B, name, ...)   replace one of the plan's clips (_lunge_bite, _cat_swipe, _sprawl_lunge, _sprawl_death, ...).
  _ribcage(...)         a deep chest behind the shoulders (the plan's chest ellipsoid grows forward with its depth).
  _plate(...)           a solid armour plate hugging the skin (the Sultan's scarab wing-cases).
The plan's clips turn the jaw with x < 0, which lifts it into the muzzle (x > 0 drops the jaw tip), so every creature
here poses its own jaw in _post (_jaw).
"""
import math
import os

import numpy as np
from mathutils import Quaternion

import quadruped as QP
from core import (HEAD_BASE, HEADS, V, Box, Part, attack_curve, ball_part, basis, crystal, feather, fbm, fur, horn, keyframes,
                  log, make_tail, merge, merge_parts, mix, pulse, ramp, rgb, rot_x, rot_z, scales, shade, shell, side, sstep, strands,
                  stud, tube, unit, voronoi, warn, warts, wave)

CREATURES = {}


# ==================================================================================================== shared helpers
def _post(B, extra):
    """Run extra(clip name, P, t) after the plan's pose in every clip (see the module docstring)."""
    def wrap(name, fn):
        def run(P, t):
            fn(P, t); extra(name, P, t)
        return run
    B.clips = [(n, fr, wrap(n, fn), loop) for n, fr, fn, loop in B.clips]


def _clip(B, name, seconds, fn, loop=False):
    """Replace the plan's clip `name` in place (call before _post so the post pass wraps the new clip too)."""
    frames = max(2, int(round(seconds * 30)))
    B.clips = [(n, frames, fn, loop) if n == name else (n, fr, f, lp) for n, fr, f, lp in B.clips]


def _set(P, b, x=0.0, y=0.0, z=0.0):
    """Give bone b exactly this local rotation, dropping whatever the plan did to it."""
    if b not in P.q: return
    P.q[b] = Quaternion(); P._dirty(b); P.rot(b, x, y, z)


def _copy(P, dst, src, x=0.0, y=0.0, z=0.0):
    """Bone dst takes src's local rotation (a side tail moving like the middle one), plus a little of its own."""
    P.q[dst] = P.q[src].copy(); P._dirty(dst); P.rot(dst, x, y, z)


def _jaw(name, P, t, rest=0.0, bite=30.0, hit=12.0, open_at=(0.25, 0.55), shut_at=(0.62, 0.7)):
    """The jaw for every clip: `rest` degrees in the loops (< 0 presses the lips together over the open slit),
    opening by `bite` through the Attack's wind-up so the mouth gapes widest at the strike (57 %), then snapping shut;
    a yelp in Hit, panting in Run, falling open in Death. Idle starts on `rest`, where Attack and Hit end."""
    if 'jaw' not in P.q: return
    if name == 'Attack': x = rest + bite * (ramp(t, *open_at) if t < shut_at[0] else 1 - ramp(t, *shut_at))
    elif name == 'Hit': x = rest + hit * pulse(t, 0.0, 0.25, 1.0)
    elif name == 'Death': x = rest + (16 - rest) * ramp(t, 0.45, 0.9)
    elif name == 'Idle': x = rest + 2.0 * (0.5 - 0.5 * math.cos(4 * math.pi * t))
    elif name == 'Run': x = rest + 7.0 + 3.0 * (0.5 - 0.5 * math.cos(2 * math.pi * t))
    else: x = rest
    _set(P, 'jaw', x=x)


def _stand(P, Q, offs=None, free=()):
    """quadruped.stand, except that the legs in `free` (a raised paw) are left out of the settle: the body only sits
    down for the feet that are on the ground."""
    tg = []
    for lg in Q.legs:
        f = Q.lm['feet'][lg['key']].copy()
        if offs and lg['key'] in offs: f = f + np.asarray(offs[lg['key']], float)
        tg.append((lg, f))
    QP.settle(P, Q, [(lg, f, 0.0) for lg, f in tg if lg['key'] not in free])
    for lg, f in tg: QP.plant(P, Q, lg, f)


# ==================================================================================================== skin probe, ground
def _probe(B):
    """Keep the finished skin (every vertex with its top-4 bone weights) when finish() makes the mesh object, so clip
    functions can see where their posed skin is (the plan only knows bones: tails and dying bodies sank into the ground
    unnoticed), and log the lowest skin point of every clip as it is baked."""
    if getattr(B, 'probing', False): return
    B.probing = True
    make, bake = B._mesh_object, B._bake

    def mesh_object(Vs, faces, fmat, fsmooth, col, names, order, Wt, part_faces, rig):
        ob = make(Vs, faces, fmat, fsmooth, col, names, order, Wt, part_faces, rig)
        B.probe = dict(V=np.c_[np.asarray(Vs, float), np.ones(len(Vs))], order=np.asarray(order), W=np.asarray(Wt, float),
                       names=list(names), masks={})
        return ob

    def bake_logged(rig, P, name, frames, fn):
        low = [1e9, 0.0]

        def posed(P, t):
            fn(P, t)
            z = float(_skinned(P, B.probe)[:, 2].min()) * P.s
            if z < low[0]: low[:] = [z, t]
        act = bake(rig, P, name, frames, posed)
        (log if low[0] > -0.005 else warn)(f'ground {name}: lowest skin point {low[0] * 1000:+.0f} mm (t = {low[1]:.2f})')
        return act
    B._mesh_object, B._bake = mesh_object, bake_logged


def _skinned(P, pr, sel=None):
    """Posed positions (authored metres) of the probed skin vertices sel (index array; None = all): linear blend
    skinning with the Poser's current bone matrices, as Blender's armature modifier and three.js deform the mesh."""
    M = np.stack([np.array(P.world_m(n) @ P.rest_inv[n])[:3] for n in pr['names']])
    V_, o, W = (pr['V'], pr['order'], pr['W']) if sel is None else (pr['V'][sel], pr['order'][sel], pr['W'][sel])
    return np.einsum('nk,nkij,nj->ni', W, M[o], V_) / P.s


def _carried(pr, bones, thresh=0.5):
    """Indices of the probed vertices carried (skin weight > thresh) by the bones `bones` (cached per bone set)."""
    key = (tuple(sorted(bones)), thresh)
    if key not in pr['masks']:
        idx = [i for i, n in enumerate(pr['names']) if n in set(bones)]
        pr['masks'][key] = np.nonzero((pr['W'] * np.isin(pr['order'], idx)).sum(1) > thresh)[0]
    return pr['masks'][key]


def _lift_chain(P, B, chain, floor):
    """Swing each bone of chain (parent first) up about the level axis across it, just enough that the lowest skin it
    carries (with everything hanging from it) stays at `floor` (authored metres) or above: a tail dragging through the
    ground, a head pitched into it. A bone already clear is left alone, so this only ever corrects."""
    pr = B.probe
    for b in chain:
        if b not in P.q: continue
        sel = _carried(pr, P.desc[b])
        if not len(sel): continue
        for _ in range(3):
            p = _skinned(P, pr, sel); i = int(np.argmin(p[:, 2])); dz = floor - p[i, 2]
            if dz <= 1e-5: break
            lev = p[i] - P.head(b); lh = math.hypot(lev[0], lev[1])
            if lh < 1e-4: break
            P.rot_world(b, unit(np.cross(lev, V(0, 0, 1))), math.degrees(math.asin(min(1.0, dz / lh))) * 1.02)


def _lift_root(P, B, bones, floor):
    """Raise the whole body until the skin carried by `bones` (None = all of it) is at `floor` or above."""
    sel = _carried(B.probe, bones) if bones else None
    dz = floor - float(_skinned(P, B.probe, sel)[:, 2].min())
    if dz > 0: P.move('root', 0, 0, dz)


def _finish_clips(B, Q, tails=None, toes=False, floor=0.01, flop=30.0):
    """The last pass over every clip (call it at the end of tune, after _post), on the posed skin (_probe):
      - Attack and Hit start and end on Idle's first tail pose, so the tail does not snap when the game blends back;
      - every tail chain (and with toes=True every toe) swings up just enough to keep its skin `floor` metres
        (exported) above the ground: the plan's tail waves and droops ignore the ground;
      - Death: the torso comes to rest on the ground, the neck and head, the tails and the legs are swung up onto it,
        and anything still under it lifts the whole body (the plan's roll pivots on the ground and sinks the spine).
        The plan rolls a paw beast onto its right side and swings the tail to its left, i.e. up into the air: `flop`
        degrees swing the tails the other way, down onto the ground (0 for the sprawlers' belly-flop)."""
    _probe(B)
    tails = tails if tails is not None else ([list(Q.tail)] if Q.tail else [])
    tb = [b for ch in tails for b in ch]
    legs = [list(lg['bones']) for lg in Q.legs]
    idle0 = {}

    def wrap(name, fn):
        def run(P, t):
            fn(P, t)
            if name == 'Idle' and not idle0 and t == 0.0: idle0.update({b: P.q[b].copy() for b in tb})
            if name in ('Attack', 'Hit') and idle0:
                for b in tb: P.q[b] = P.q[b] @ idle0[b]; P._dirty(b)
            if name == 'Death':
                f = 0.002 / P.s
                for ch in tails:
                    for i, b in enumerate(ch): P.rot(b, z=flop * (1.0 if i == 0 else 0.5) * ramp(t, 0.3, 0.85))
                _lift_root(P, B, ['hips', 'spine', 'chest'], f)
                for ch in [['neck1', 'neck2', 'head']] + tails + legs: _lift_chain(P, B, ch, f)
                _lift_root(P, B, None, f)
            else:
                for ch in tails: _lift_chain(P, B, ch, floor / P.s)
                if toes:
                    for lg in Q.legs: _lift_chain(P, B, [lg['bones'][-1]], 0.001 / P.s)
        return run
    B.clips = [(n, fr, wrap(n, fn), lp) for n, fr, fn, lp in B.clips]


# ==================================================================================================== gaits
PHASES = dict(QP.PHASES, gallop=dict(hL=0.0, hR=0.08, fR=0.42, fL=0.5))   # rotary gallop: both hinds, then both fores


def _foot(u, duty, A, lift, ret=0.3):
    """(dy, dz, swing 0..1) of a foot at cycle phase u. The stance carries it back from -A/2 to +A/2 at the ground
    speed; the swing brings it forward on an arc that leaves and lands still drifting back at `ret` x the ground speed
    (quadruped.swing_y matches it exactly, which at a gallop's low duty flings the foot far behind the hip)."""
    u %= 1.0
    if u < duty: return A * (u / duty - 0.5), 0.0, 0.0
    s = (u - duty) / (1 - duty)
    m = ret * A * (1 - duty) / duty
    h00 = 2 * s ** 3 - 3 * s ** 2 + 1; h10 = s ** 3 - 2 * s ** 2 + s; h01 = -2 * s ** 3 + 3 * s ** 2; h11 = s ** 3 - s ** 2
    return (h00 - h01) * A / 2 + (h10 + h11) * m, lift * math.sin(math.pi * s) ** 0.8, math.sin(math.pi * s)


def _gait(Q, which, kind, speed, frames, duty, lift=0.1, bob=0.01, hop=0.0, flex=0.0, pitch=0.0, lat=None, ret=0.3,
          scap=25.0, fold=1.0, roll=2.0, nod=2.5, tail=1.0):
    """A gait cycle: `speed` m/s (authored), `frames` long, each foot planted for `duty` of it, so the stance excursion
    is A = speed x duty x T and the stride speed x T. lift / bob / hop (the whole body rising while every foot is off the
    ground) are fractions of H; flex / pitch the gallop's back arch and body rock, lat the lateral spine wave, scap the
    shoulder blade swing (degrees); fold scales how far the legs fold in the swing."""
    sprawl = Q.p['shape'] == 'sprawl'
    T = frames / 30.0
    return dict(which=which, kind=kind, ph=PHASES[kind], duty=duty, A=speed * duty * T, T=T, frames=frames, speed=speed,
                stride=speed * T, lift=lift * Q.H, bob=bob * Q.H, hop=hop * Q.H, flex=flex, pitch=pitch,
                lat=(24.0 if sprawl else 2.5) if lat is None else lat, ret=ret, scap=scap, fold=fold, roll=roll, nod=nod,
                tail=tail, sprawl=sprawl, sit=None)


def _strut(Q, lg, dy):
    """Cannon swing (degrees) that keeps a planted foot's cannon in line with its leg as the body passes over it."""
    bn = lg['bones']; up = bn[1] if lg['front'] else bn[0]
    hip = Q.B.bhead(up); f0 = Q.lm['feet'][lg['key']]
    h = hip[2] - f0[2]
    return 0.85 * (math.degrees(math.atan2(f0[1] + dy - hip[1], h)) - math.degrees(math.atan2(f0[1] - hip[1], h)))


def _gait_body(P, Q, t, G, sit=True):
    """Pose everything of gait frame t but the legs' IK; returns the feet [(leg, fetlock target, dz, flex, curl)]."""
    H = Q.H; duty, A, kind = G['duty'], G['A'], G['kind']
    two = kind in ('trot', 'walk', 'pace')
    cyc = [(lg,) + _foot(t - G['ph'][lg['key']], duty, A, G['lift'], G['ret']) for lg in Q.legs]
    air = min(c[3] for c in cyc)                                  # > 0 only while every foot is off the ground
    z = G['hop'] * air ** 1.2 - (G['sit'](t) if sit and G['sit'] else 0.0)
    if two:
        z -= G['bob'] * math.cos(4 * math.pi * (t - duty / 2))
        P.rot('root', y=G['roll'] * wave(t, 0.1))
        P.rot('neck1', x=G['nod'] * math.cos(4 * math.pi * (t - duty / 2) + 0.6))
    else:
        # gallop: the back arches in the gathered flight (the hind legs swinging forward under the belly, the rump
        # tucking down onto them) and lies straight as the forelegs land; the body pitches nose-up on the hind feet and
        # nose-down onto the fore feet (so the shoulders come down to meet them)
        arch = G['flex'] * (0.5 + 0.5 * math.cos(2 * math.pi * (t - 0.95)))
        rock = G['pitch'] * math.sin(2 * math.pi * (t - 0.25))
        P.rot('spine', x=arch); P.rot('hips', x=-1.2 * arch); P.rot('root', x=rock)
        P.rot('neck1', x=-0.4 * arch - 0.7 * rock); P.rot('head', x=-0.3 * rock)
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


def _crouch(P, Q, G, n=48):
    """How far the body sits down at each moment of the cycle so every planted foot stays in reach: a smooth periodic
    envelope over the need at n samples. A sprawler's belly is kept 1.5 cm off the ground (the need is capped there,
    and the log says how far the feet then fall short)."""
    need = np.zeros(n); cap = np.full(n, 1e9)
    pr = getattr(Q.B, 'probe', None)
    for i in range(n):
        P.reset()
        for lg, fet, dz, fl, cu in _gait_body(P, Q, i / n, G, sit=False):
            if dz > 1e-6: continue
            bn = lg['bones']; up, lo = (bn[1], bn[2]) if lg['front'] else (bn[0], bn[1])
            w = QP._wrist_for(P, lg, fet, fl); h = P.head(up)
            reach = (P.len(up) + P.len(lo)) * 0.97; dv = h - w
            if np.linalg.norm(dv) > reach:
                need[i] = max(need[i], dv[2] - math.sqrt(max(reach * reach - dv[0] ** 2 - dv[1] ** 2, 0.0)))
        if G['sprawl'] and pr is not None:
            cap[i] = float(_skinned(P, pr, _carried(pr, ['hips', 'spine', 'chest']))[:, 2].min()) - 0.015 / P.s
    P.reset()
    if os.environ.get('BEAST_DEBUG'): log('crouch need (mm):', ' '.join(f'{v * 1000:.0f}' for v in need))
    k = max(1, n // 12)
    env = np.max([np.roll(need, j) for j in range(-k, k + 1)], 0)
    g = np.exp(-0.5 * (np.arange(-2 * k, 2 * k + 1) / k) ** 2); g /= g.sum()
    env = sum(w * np.roll(env, j) for j, w in zip(range(-2 * k, 2 * k + 1), g))
    env = env + max(0.0, float(np.max(need - env)))
    short = float(np.max(env - np.maximum(np.minimum(env, cap), 0.0)))
    env = np.maximum(np.minimum(env, cap), 0.0)
    log(f"{G['which']}: {G['kind']} {G['speed']:.2f} m/s, {G['frames']} frames, duty {G['duty']:.2f}, stance excursion "
        f"{G['A']:.3f} m, stride {G['stride']:.2f} m; body sits {env.min() * 1000:.0f}..{env.max() * 1000:.0f} mm lower"
        + (f'; belly clearance leaves the feet up to {short * 1000:.0f} mm short' if short > 1e-4 else ''))
    ts = np.arange(n + 1) / n; ev = np.r_[env, env[0]]
    return lambda t: float(np.interp(t % 1.0, ts, ev))


def _gaits(B, Q, walk, run=None):
    """Replace the plan's Walk / Run by _gait cycles (dicts of _gait's keyword arguments; run=None drops Run) and stamp
    their speeds for the game."""
    out = {}
    for name, cfg in (('Walk', walk), ('Run', run)):
        if cfg is None:
            B.clips = [c for c in B.clips if c[0] != name]; continue
        G = _gait(Q, name, **cfg)

        def fn(P, t, G=G):
            if G['sit'] is None: G['sit'] = _crouch(P, Q, G)
            for lg, fet, dz, fl, cu in _gait_body(P, Q, t, G): QP.plant(P, Q, lg, fet, flex=fl, curl=cu)
        B.clips = [(name, G['frames'], fn, True) if c[0] == name else c for c in B.clips]
        out[name] = G
    B.meta.update(walk_speed=out['Walk']['speed'], walk_stride=out['Walk']['stride'], walk_gait=out['Walk']['kind'])
    if 'Run' in out: B.meta.update(run_speed=out['Run']['speed'], run_stride=out['Run']['stride'])
    else:
        for k in ('run_speed', 'run_stride'): B.meta.pop(k, None)
    return out


# ==================================================================================================== mouths
def _slot(Q):
    """The mouth slit core.head() carves, in head units: corner (f0, u0), far end (f2, u2) out past the lip tip f1,
    thickness t, half-width w; the jaw hinge (hf, hu); the muzzle and jaw parameters."""
    p = _head_params(Q); m, j, mo = p['muzzle'], p['jaw'], p['mouth']
    top = m['u1'] - m['tip'] * (m.get('squash') or (1, 1))[1]
    bot = j['u1'] + j['tip'] * (j.get('squash') or (1, 1))[1]
    u2 = mo['u'] if mo.get('u') is not None else 0.5 * (top + bot)
    u0 = mo['corner_u'] if mo.get('corner_u') is not None else 0.5 * (m['u0'] + j['u0'])
    f1 = m['start'] + m['len'] + m['tip']
    hf, hu = j.get('hinge', (-0.2, -0.3))
    return dict(f0=mo['f0'], u0=u0, f1=f1, f2=f1 + 0.4, u2=u2, t=mo['t'], w=mo['w'] * (m['base'] + j['base']) * 0.5,
                hf=hf, hu=hu, m=m, j=j)


def _slot_u(sl, f):
    """Height (head units) of the slit's mid-line at f."""
    return sl['u0'] + (np.asarray(f, float) - sl['f0']) * (sl['u2'] - sl['u0']) / (sl['f2'] - sl['f0'])


def _half_width(c, f):
    """Half-width (head units) of a muzzle / jaw limb c (core.head's dict) at f."""
    u = np.clip((f - c['start']) / max(c['len'], 1e-6), 0, 1)
    return (c['base'] + (c['tip'] - c['base']) * u) * (c.get('squash') or (1, 1))[0]


def _mouth_open(B, Q, teeth=(10, 8), tooth=(0.09, 0.03), fangs=(0.3, 0.065), lower_fangs=0.6, tongue=0.55, close=0.85,
                lips='#1a1412', pocket='#3a1014', gums='#8a3440', tongue_col='#c0505c', teeth_col='#f2ead8',
                fang_back=0.28, fang_mat='Gloss', fang_tag='teeth', fang_x=0.7, fang_bend=-12):
    """Make the mouth a real split. Skin under the slit's mid-line follows the jaw (fully from the mouth corner
    forward, fading back to the hinge under the throat), everything above it the head; teeth rows on both jaws (upper,
    lower counts; tooth = (length, radius) in head units), upper fangs (length, radius; `fang_back` head units behind
    the lip tip, their own material / paint tag) and lower ones `lower_fangs` as long, a tongue lying in the lower jaw,
    and a painter for the dark mouth pocket, gums, lips, teeth and tongue. Sets Q.jaw_rest, the jaw angle that presses
    the lips together over the slit (`close` of the way), for _jaw's rest."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']; sl = _slot(Q); m, j = sl['m'], sl['j']
    L = math.hypot(sl['f1'] - sl['hf'], _slot_u(sl, sl['f1']) - sl['hu'])
    Q.jaw_rest = -math.degrees(sl['t'] / L) * close
    body_weights = B._body_weights

    def weights(Vb, Tb, M):
        W = body_weights(Vb, Tb, M)
        names = B._deform_bones(); ih, ij = names.index('head'), names.index('jaw')
        q = (Vb - F.o) / s; f, u = q @ F.fwd, q @ F.up
        jw = sstep(0.3 * sl['t'], -0.3 * sl['t'], u - _slot_u(sl, f)) * sstep(sl['hf'], sl['f0'], f)
        tot = W[:, ih] + W[:, ij]
        W[:, ij] = tot * jw; W[:, ih] = tot * (1 - jw)
        return W
    B._body_weights = weights
    # teeth along the roof and the floor of the slit, a little inside the lips
    f_a, f_b = sl['f0'] + 0.12, sl['f1'] - 0.18

    def row(n, c, lower):
        pts = []
        for q in np.linspace(0.1, 1.0, max(1, (n + 1) // 2)):
            f = f_a + q * (f_b - f_a)
            u = _slot_u(sl, f) + (-0.5 if lower else 0.5) * sl['t']
            for sd in (1, -1): pts.append(F.p(sd * _half_width(c, f) * 0.72 * s, f * s, u * s))
        return pts
    from core import teeth_row
    if teeth[0]: B.add(teeth_row(row(teeth[0], m, False), tooth[0] * s, tooth[1] * s, down=-F.up).rigid('head'))
    if teeth[1]: B.add(teeth_row(row(teeth[1], j, True), tooth[0] * s * 0.85, tooth[1] * s, down=F.up).rigid('jaw'))
    if fangs:
        fl, fr = fangs
        f = sl['f1'] - fang_back
        for sd in (1, -1):
            u = _slot_u(sl, f)
            B.add(horn(F.p(sd * _half_width(m, f) * fang_x * s, f * s, (u + 0.5 * sl['t']) * s), -F.up + F.fwd * 0.1, fl * s, fr * s,
                       bend_axis=F.left, bend=fang_bend, n=6, sides=6, mat=fang_mat, tag=fang_tag).rigid('head'))
            if lower_fangs:
                ff = f + 0.1
                B.add(horn(F.p(sd * _half_width(j, ff) * 0.66 * s, ff * s, (_slot_u(sl, ff) - 0.5 * sl['t']) * s), F.up + F.fwd * 0.1,
                           fl * lower_fangs * s, fr * 0.9 * s, bend_axis=F.left, bend=10, n=5, sides=6, tag='teeth').rigid('jaw'))
    if tongue:
        fs = np.linspace(sl['f0'] + 0.1, sl['f1'] - 0.3, 7)
        pts = [F.p(0, f * s, (_slot_u(sl, f) - 0.5 * sl['t'] - 0.03) * s) for f in fs]
        wr = np.array([_half_width(j, f) for f in fs]) * tongue * s
        wr[-1] *= 0.55
        B.add(tube(pts, np.stack([np.full(7, 0.07 * s), wr], 1), 10, up=F.up, tag='tongue').rigid('jaw'))
    c0, c1 = F.p(0, sl['f0'] * s, sl['u0'] * s), F.p(0, sl['f2'] * s, sl['u2'] * s)
    box = Box((c0 + c1) * 0.5, [sl['w'] * s, np.linalg.norm(c1 - c0) * 0.5, sl['t'] * s * 0.5], R=basis(c1 - c0, F.up),
              round=sl['t'] * s * 0.49, bones=None)
    cols = {k: (rgb(v) if isinstance(v, str) else v) for k, v in dict(lips=lips, pocket=pocket, gums=gums, tongue=tongue_col,
                                                                    teeth=teeth_col).items()}

    def paint(pc):
        face = pc.tag('head', 'muzzle', 'jaw', 'cheek', 'brow')
        d = box.dist(pc.P) / (sl['t'] * s)
        f = ((pc.P - F.o) @ F.fwd) / s
        inside = face * (1 - sstep(0.12, 0.45, d))
        pc.put(mix(cols['gums'], cols['pocket'], sstep(sl['f1'] - 0.5, sl['f0'] + 0.2, f)), inside)
        if cols['lips'] is not None: pc.put(cols['lips'], face * sstep(0.12, 0.45, d) * (1 - sstep(0.7, 1.4, d)))
        pc.put(cols['teeth'], pc.tag('teeth'))
        pc.put(cols['tongue'], pc.tag('tongue'))
        pc.put(shade(cols['tongue'], 0.7), pc.tag('tongue') * pc.down(-0.6, 0.2))
    B.painter(paint)
    for p in B.parts:
        if p.tag in ('teeth', 'tongue'): p.ao = True
    return sl


# ==================================================================================================== clips
def _sprawl_death(Q):
    """A sprawler does not roll onto its side: its legs give way, the belly comes down flat onto the ground (not into
    it: the lowest torso skin stops 2 mm above it), the legs splay out, the body lists a little and the head and tail
    sag (_finish_clips keeps them on the ground)."""
    H = Q.H

    def fn(P, t):
        fall = ramp(t, 0.08, 0.5); lst = ramp(t, 0.3, 0.8)
        P.rot('root', y=8 * lst)
        P.rot('neck1', x=8 * fall, z=10 * lst); P.rot('neck2', x=4 * fall); P.rot('head', x=10 * ramp(t, 0.4, 0.85), z=12 * lst)
        for i, tb in enumerate(Q.tail): P.rot(tb, z=(3 + 2 * i) * lst, x=-3 * fall)
        pr = getattr(Q.B, 'probe', None)
        if pr is not None:
            low = float(_skinned(P, pr, _carried(pr, ['hips', 'spine', 'chest']))[:, 2].min())
            P.move('root', 0, 0, -(low - 0.002 / P.s) * fall)
        for lg in Q.legs:
            off = V(lg['side'] * 0.1 * H * fall, (-0.05 if lg['front'] else 0.06) * H * fall, 0.0)
            QP.plant(P, Q, lg, Q.lm['feet'][lg['key']] + off, flex=15 * fall, curl=-10 * fall)
    return fn


def _lunge_bite(Q, reach=0.2):
    """Canine attack: it crouches back on its haunches with the head low and ears pinned, springs forward with the
    forepaws off the ground and the jaws gaping (the jaw is posed in _post by _jaw), then steps back into its stance."""
    H = Q.H

    def fn(P, t):
        a, s = attack_curve(t)
        P.move('root', 0, 0.06 * H * a - reach * H * s, -0.06 * H * a + 0.02 * H * s)
        P.rot('root', x=4 * a - 6 * s)
        P.rot('spine', x=5 * a - 4 * s)
        P.rot('neck1', x=14 * a - 18 * s); P.rot('neck2', x=6 * a - 8 * s); P.rot('head', x=-10 * a + 12 * s)
        for e in ('ear_L', 'ear_R'): P.rot(e, x=35 * a + 20 * s)
        for i, tb in enumerate(Q.tail): P.rot(tb, x=-8 * a + 6 * s, z=10 * s * wave(t, -0.1 * i, 2))
        hop = math.sin(math.pi * min(1.0, s * 1.25)) * (t < 0.8)
        back = math.sin(math.pi * (t - 0.72) / 0.28) if t > 0.72 else 0.0    # the paws step back, not slide back
        offs = {'fL': (0, -reach * H * s * 1.1, 0.12 * H * hop + 0.05 * H * back),
                'fR': (0, -reach * H * s * 1.05, 0.1 * H * hop + 0.04 * H * back)}
        QP.stand(P, Q, offs)
    return fn


def _sprawl_lunge(Q, reach=0.22, coil=12.0):
    """Lizard attack: it draws back low, the neck coiled into an S and the tail swinging round, then shoots forward
    flat along the ground with the jaws gaping (_jaw), snaps, and settles back. The head never rears above the back."""
    H = Q.H

    def fn(P, t):
        a, s = attack_curve(t)
        P.move('root', 0, 0.06 * H * a - reach * H * s, -0.012 * H * a)
        P.rot('spine', z=0.5 * coil * a - 0.2 * coil * s); P.rot('chest', z=0.4 * coil * a)
        P.rot('neck1', x=5 * a - 3 * s, z=-coil * a); P.rot('neck2', x=-3 * a + 2 * s, z=0.6 * coil * a)
        P.rot('head', x=-5 * a + 2 * s, z=0.3 * coil * a)
        for i, tb in enumerate(Q.tail): P.rot(tb, z=(-4 * a + 12 * s) * (0.6 + 0.15 * i), x=2 * a)
        step = math.sin(math.pi * min(1.0, s * 1.25)) * (t < 0.8)
        back = math.sin(math.pi * (t - 0.72) / 0.28) if t > 0.72 else 0.0
        offs = {'fL': (0, -reach * H * s * 0.9, 0.05 * H * step + 0.03 * H * back),
                'fR': (0, -reach * H * s * 0.85, 0.05 * H * step + 0.03 * H * back)}
        QP.stand(P, Q, offs)
    return fn


def _along(P, pts):
    """(t, d): the 0..1 position along the polyline pts nearest to each point of P (n, 3), and the distance to it."""
    pts = np.asarray(pts, float); P = np.asarray(P, float)
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1); acc = np.concatenate([[0], np.cumsum(seg)])
    best = np.full(len(P), 1e9); t = np.zeros(len(P))
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]; ab = b - a
        u = np.clip(((P - a) @ ab) / max(ab @ ab, 1e-12), 0, 1)
        d = np.linalg.norm(P - (a + np.outer(u, ab)), axis=1)
        m = d < best; best[m] = d[m]; t[m] = (acc[i] + u[m] * seg[i]) / acc[-1]
    return t, best


def _dense(pts, n):
    """pts resampled to n points evenly along its length."""
    pts = np.asarray(pts, float)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]); u = np.linspace(0, s[-1], n)
    return np.stack([np.interp(u, s, pts[:, k]) for k in range(3)], 1)


def _tangent(n):
    """Two unit vectors across the normal n."""
    n = unit(n); e1 = unit(np.cross(n, V(0, 0, 1)) if abs(n[2]) < 0.9 else np.cross(n, V(1, 0, 0)))
    return e1, np.cross(n, e1)


def _head_params(Q):
    """The head's parameters merged exactly as core.head() merged them."""
    hd = dict(Q.p['head']); pre = hd.pop('preset')
    for k in ('size', 'pitch', 'drop'): hd.pop(k, None)
    return merge(merge(HEAD_BASE, HEADS[pre] if isinstance(pre, str) else pre), hd)


def _mouth(Q):
    """Mouth geometry in head units (as core.head() carved it): front f of the lip line, its height u, the corner."""
    p = _head_params(Q)
    m, j, mo = p['muzzle'], p['jaw'], p['mouth']
    top = m['u1'] - m['tip'] * (m.get('squash') or (1, 1))[1]
    bot = j['u1'] + j['tip'] * (j.get('squash') or (1, 1))[1]
    u1 = mo['u'] if mo.get('u') is not None else 0.5 * (top + bot)
    u0 = mo['corner_u'] if mo.get('corner_u') is not None else 0.5 * (m['u0'] + j['u0'])
    tipf = m['start'] + m['len'] + m['tip']
    return dict(f0=mo['f0'], u0=u0, f1=tipf, u1=u1, t=mo['t'], w=mo['w'] * (m['base'] + j['base']) * 0.5, m=m, j=j)


def _crystal_cluster(B, p, n, length, r, bone, seed, back=V(0, 1, 0), lean=0.35, tag='crystal', k=3):
    """k faceted crystals growing out of the skin at p (normal n): one big one leaning back, smaller ones splayed."""
    rng = np.random.default_rng(seed)
    e1, e2 = _tangent(n)
    for i in range(k):
        if i == 0: d = unit(n + back * lean)
        else:
            a = rng.uniform(0, 2 * math.pi); d = unit(n + (e1 * math.cos(a) + e2 * math.sin(a)) * rng.uniform(0.5, 0.9) + back * lean * 0.5)
        sc = 1.0 if i == 0 else rng.uniform(0.45, 0.7)
        base = p + (e1 * rng.uniform(-1, 1) + e2 * rng.uniform(-1, 1)) * r * 0.6 * (i > 0) - n * r * 0.5
        c = crystal(base, d, length * sc, r * sc, sides=6, tip=0.3, tag=tag)
        c.rigid(bone) if isinstance(bone, str) else c.follow(bone)
        B.add(c)


def _plate(G, N, thick, gap=0.0, mat='Metal', tag='plate', col=None):
    """A curved plate hugging a surface: G (rows, cols, 3) skin points, N their outward normals, `thick` metres thick
    (scalar or per point), floating `gap` above the skin. Closed (top, underside and the four edges) so it reads solid
    from every side; finish() makes the winding consistent."""
    G = np.asarray(G, float); N = unit(np.asarray(N, float))
    r, c = G.shape[:2]
    th = np.broadcast_to(np.asarray(thick, float), (r, c))
    top = G + N * (gap + th)[..., None]; bot = G + N * gap
    n1 = r * c
    Vv = np.concatenate([top.reshape(-1, 3), bot.reshape(-1, 3)])
    def vi(l, i, j): return l * n1 + i * c + j
    F = []
    for i in range(r - 1):
        for j in range(c - 1):
            F.append((vi(0, i, j), vi(0, i, j + 1), vi(0, i + 1, j + 1), vi(0, i + 1, j)))
            F.append((vi(1, i, j), vi(1, i + 1, j), vi(1, i + 1, j + 1), vi(1, i, j + 1)))
    for i in range(r - 1):
        F.append((vi(0, i, 0), vi(0, i + 1, 0), vi(1, i + 1, 0), vi(1, i, 0)))
        F.append((vi(0, i, c - 1), vi(1, i, c - 1), vi(1, i + 1, c - 1), vi(0, i + 1, c - 1)))
    for j in range(c - 1):
        F.append((vi(0, 0, j), vi(1, 0, j), vi(1, 0, j + 1), vi(0, 0, j + 1)))
        F.append((vi(0, r - 1, j), vi(0, r - 1, j + 1), vi(1, r - 1, j + 1), vi(1, r - 1, j)))
    return Part(Vv, F, mat, tag, col)


def _skin_grid(B, Q, t0, t1, th_lo, th_hi, rows, cols, tags=('body',)):
    """Points and normals of the torso skin on a (rows, cols) grid: rows run from t0 to t1 along the back (Q.back's
    0 withers .. 1 rump), columns sweep round the body from angle th_lo(u) to th_hi(u) (degrees from straight up,
    + = the creature's left) at each row u (0..1). Only prims tagged `tags` count, so a mane or thigh does not lift it."""
    H = Q.H
    zc = B.bhead('hips')[2]
    G = np.zeros((rows, cols, 3)); N = np.zeros_like(G)
    for i, u in enumerate(np.linspace(0, 1, rows)):
        t = t0 + (t1 - t0) * u
        y = Q.y_withers + (Q.y_rump - Q.y_withers) * t
        c = V(0, y, zc)
        a0, a1 = th_lo(u), th_hi(u)
        for j, v in enumerate(np.linspace(0, 1, cols)):
            th = math.radians(a0 + (a1 - a0) * v)
            d = V(math.sin(th), 0, math.cos(th))
            p = B.surface(c + d * 0.05 * H, d, span=0.6 * H, tags=list(tags))
            G[i, j] = p; N[i, j] = B.normal(p)
    return G, N




def _glow_eyes_as(B, mat):
    """Glowing irises use the Glow material (core.eye); a beast whose Glow means something else (flowers) moves them
    to another emissive slot so they can glow in their own colour."""
    for p in B.parts:
        if p.tag == 'eye' and p.mat == 'Glow': p.mat = mat


def _ribcage(B, Q, w, l, d, dy=0.1, k=0.05):
    """A ribcage behind the shoulders (half-width w, half-length l, half-depth d, fractions of H): the plan's chest
    ellipsoid grows forward with its depth (a pigeon chest on deep-chested beasts), so a deep chest is sculpted here
    and the plan's own chest kept small."""
    H = Q.H
    c = V(0, Q.y_withers + dy * H, Q.lm['withers'][2] - d * H * 0.97)
    return B.ellipsoid(c, (w * H, l * H, d * H), ['chest', 'spine'], tag='body', k=k * H)


def _tufts(spots, length, width, tag='tuft', seed=0, lift=0.3, curl=-15.0, cup=-0.35, thick=0.4, n=4, m=3, jitter=0.2):
    """Fur shingles: one pointed convex tuft (core.shell) per spot (root, flow, normal), lying back along the flow and
    lifting off the skin toward its tip. Overlapping rows of them read as a shaggy clumped ruff or mane (BotW-style fur
    cards) where thin strands read as spikes. Returns the merged Part (skin it with .follow / .rigid)."""
    rng = np.random.default_rng(seed)
    out = []
    for root, flow, nrm in spots:
        nrm = unit(nrm); fl = unit(np.asarray(flow, float) - nrm * (np.asarray(flow, float) @ nrm))
        d = unit(fl + nrm * lift + rng.normal(0, jitter * 0.5, 3))
        L = length * rng.uniform(1 - jitter, 1 + jitter); W = width * rng.uniform(1 - jitter, 1 + jitter)
        sh = shell(np.asarray(root, float) - d * L * 0.08, d, nrm, L, W * 0.5, cup=cup, thick=thick, n=n, m=m,
                   curl=curl * rng.uniform(0.6, 1.4), tag=tag, pointed=1.0)
        sh.vtags = None   # one paint region for both faces (the tuft's own tag)
        out.append(sh)
    return merge_parts(out)


def _ring_spots(B, a, b, us, count, tags, flow_back=0.8, down=0.25, depth=0.0, skip=None, reach=0.6):
    """(root, flow, normal) spots in rings round the axis a -> b (a neck), at fractions `us` along it, `count` per
    ring, found on the skin of prims tagged `tags`; the flow runs out, back toward a and a little down.
    skip(d) -> True drops a direction (e.g. the nape)."""
    H = B.H
    ax = unit(b - a); e1 = V(1, 0, 0); e2 = unit(np.cross(ax, e1))
    out = []
    for k, u in enumerate(us):
        c = a + (b - a) * u
        for j in range(count):
            ph = 2 * math.pi * (j + 0.5 * (k % 2)) / count
            d = e1 * math.cos(ph) + e2 * math.sin(ph)
            if skip is not None and skip(d, u): continue
            p = B.surface(c + d * reach * H, d, depth=depth, span=reach * 1.4 * H, tags=list(tags))
            out.append((p, unit(d * 0.6 - ax * flow_back + V(0, 0, -down)), B.normal(p)))
    return out


def _teeth(B, Q, upper, lower, length, r):
    """Rows of small teeth along both lips (core.head()'s own rows pass a colour to merge_parts, which cannot merge
    coloured parts, so teeth that must line a whole mouth are built here; the base painter colours tag 'teeth')."""
    from core import teeth_row
    s, F = Q.lm['head']['size'], Q.frame
    mo = _mouth(Q); m, j = mo['m'], mo['j']
    ff = mo['f1'] - 0.2 * m['tip'] - 0.1

    def row(nn, wbase, wtip, du):
        pts = []
        for q in np.linspace(0.15, 1.0, max(1, (nn + 1) // 2)):
            f = mo['f0'] + q * (ff - mo['f0']); u = mo['u0'] + q * (mo['u1'] - mo['u0']); wq = (wbase * (1 - q) + wtip * q) * 0.72
            for sd in (1, -1): pts.append(F.p(sd * wq * s, f * s, (u + du) * s))
        return pts
    B.add(teeth_row(row(upper, m['base'], m['tip'], mo['t'] * 0.45), length * s, r * s, down=-F.up).rigid('head'))
    B.add(teeth_row(row(lower, j['base'], j['tip'], -mo['t'] * 0.45), length * s, r * s, down=F.up).rigid('jaw'))


def _cat_jowls(B, Q):
    """A cat's round face: full jowls flaring out below and behind the eyes, so the head reads round from the front."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    for sd in (1, -1):
        B.ellipsoid(F.p(sd * 0.6 * s, 0.22 * s, -0.32 * s), (0.36 * s, 0.36 * s, 0.32 * s), 'head', R=F.M, tag='cheek', k=0.14 * s)


# big-cat head: domed skull, short broad muzzle with whisker pads either side of the nose, forward eyes, rounded ears
BIGCAT = dict(preset='feline', skull=(1.0, 0.88, 0.86), crown=dict(f=0.2, u=0.32, r=(0.72, 0.62, 0.52), k=0.3),
              muzzle=dict(start=0.5, len=0.42, base=0.52, tip=0.42, u0=-0.24, u1=-0.36, squash=(1.1, 0.85), k=0.35),
              jaw=dict(start=0.3, len=0.5, base=0.38, tip=0.28, u0=-0.55, u1=-0.66, squash=(0.95, 0.7), k=0.2),
              nose=dict(kind='pad', r=0.19),
              eyes=dict(r=0.2, x=0.44, f=0.66, u=0.14, yaw=16, lid=0.28, low=0.12, tilt=14, pupil='slit',
                        brow=dict(r=0.22, lift=0.8, len=1.3, tilt=14, k=0.25)),
              ears=dict(kind='pointed', len=0.55, w=0.72, x=0.62, f=-0.18, u=0.68, out=36, back=12, cup=0.5, open=28),
              cheeks=dict(r=(0.3, 0.3, 0.26), x=0.26, f=0.95, u=-0.36, k=0.18),
              teeth=dict(fangs=(0.22, 0.07)))


# ==================================================================================================== cinder_fox
def _fox_body(B, Q):
    """A lean fox: a ribcage down to the elbows behind the shoulders, the belly tucked up behind it."""
    _ribcage(B, Q, 0.1, 0.15, 0.14, dy=0.1)


def _fox_tails(B, Q):
    """The kitsune's three tails, each on its own root at the rump and fanned up and back: the plan's middle tail rises
    steeply, the left one sweeps out and up, the right one lower and out, so all three read from the side and from the
    front instead of merging into one mass or sticking out sideways like wings."""
    t, H = Q.p['tail'], Q.H
    Q.lm['tails'] = [(list(Q.tail), Q.lm['tail_pts'])]
    Q.side_tails = []
    for sd, elev, yaw, k in ((1, 8, 26, 0.94), (-1, -8, 30, 0.9)):
        root = Q.lm['rump'] + V(sd * 0.035 * H, -0.035 * H, -0.022 * H)
        e = math.radians(elev)
        d = rot_z(-sd * yaw) @ V(0, math.cos(e), math.sin(e))
        names, pts = make_tail(B, root, d, t['len'] * H * k, t['r'] * H * 0.92, 'bushy', t.get('bones', 3), 'hips',
                               curl=t['curl'] * 1.15, name='tail' + side(sd) + '_')
        B.details.pop()   # make_tail queued the fur relief for every 'tail' prim again: one pass is enough
        Q.lm['tails'].append((names, pts)); Q.side_tails.append((sd, names))

    def tail_t(pc):
        tt = np.zeros(pc.n); best = np.full(pc.n, 1e9)
        for _, pts in Q.lm['tails']:
            u, d = _along(pc.P, pts); m = d < best; best[m] = d[m]; tt[m] = u[m]
        return tt
    Q.lm['tail_t'] = tail_t   # painters see B.lm (the same dict) as pc.lm
    # the embers glow over the last 30 %: orange (Glow), then a white-hot tip (Crystal, brighter and paler)
    B.skin_material('Glow', lambda pc: pc.tag('tail') * sstep(0.69, 0.71, tail_t(pc)))
    B.skin_material('Crystal', lambda pc: pc.tag('tail') * sstep(0.89, 0.91, tail_t(pc)))


def _fox_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    q = pc.P - F.o; x, f, u = q @ F.left, q @ F.fwd, q @ F.up
    headish = pc.tag('head', 'muzzle', 'jaw', 'brow', 'cheek', 'lid')
    white = C['belly']
    # white lower jaw, lips and cheeks below the eye line, running down the throat into a white chest bib
    pc.put(white, pc.tag('jaw'))
    pc.put(white, headish * sstep(-0.12 * s, -0.4 * s, u) * sstep(-0.4 * s, 0.1 * s, f))
    pc.put(white, pc.tag('cheek') * 0.9)
    nb = pc.lm['neck_base']
    bib = pc.tag('neck', 'body') * sstep(0.05, 0.55, -pc.N[:, 1] - 0.4 * pc.N[:, 2]) * pc.below(nb[2] + 0.02 * H, nb[2] + 0.12 * H)         * sstep(nb[1] + 0.2 * H, nb[1] + 0.05 * H, pc.P[:, 1])
    pc.put(white, bib)
    pc.put(white, pc.tag('neck') * pc.down(-0.5, 0.2))
    # the kitsune's dark tear line from the inner eye corner down to the lip
    for sd in (1, -1):
        e = lm['eye_' + side(sd)]['c']; m = lm['mouth_' + side(sd)]
        a = e + F.fwd * 0.12 * s - F.up * 0.1 * s; b = m + F.fwd * 0.25 * s
        t, d = _along(pc.P, [a, b])
        pc.put(shade(C['detail'], 1.2), headish * (1 - sstep(0.05 * s, 0.1 * s, d)) * sstep(0.0, 0.15, t) * 0.85)
    # muzzle top a touch darker, black nose; dark ear backs and black tips over cream insides
    pc.put(shade(C['main'], 0.75), pc.tag('muzzle') * sstep(0.1 * s, 0.4 * s, u) * 0.6)
    pc.put(C['detail'], pc.tag('ear'))
    pc.put(mix(white, C['accent'], 0.25), pc.tag('ear_inner'))
    for sd in (1, -1):
        pc.put(C['detail'], pc.tag('ear', 'ear_inner') * (1 - pc.near(lm['ear_' + side(sd)], 0.95 * s, 1.15 * s)) * 0.9 *
               (np.sign(pc.P[:, 0]) == sd))
    # black stockings up to the elbows and hocks
    pc.put(C['socks'], pc.tag('leg', 'paw') * pc.below(0.2 * H, 0.3 * H))
    # the tails: russet at the root, kindling to ember orange, then yellow and a white-hot tip over the last 30 %
    tt = pc.lm['tail_t'](pc)
    tail = pc.tag('tail')
    pc.put(mix(C['main'], C['ember'], 0.45), tail * sstep(0.45, 0.66, tt))
    pc.put(C['ember'], tail * sstep(0.62, 0.76, tt))
    pc.put(C['accent'], tail * sstep(0.78, 0.9, tt))
    pc.put(C['hot'], tail * sstep(0.9, 0.98, tt))


def _fox_tune(B, Q):
    B.res = B.H / 140
    _mouth_open(B, Q, teeth=(10, 8), tooth=(0.09, 0.03), fangs=(0.28, 0.06))
    _gaits(B, Q, walk=dict(kind='trot', speed=2.95, frames=10, duty=0.38, lift=0.11, bob=0.012, scap=40),
           run=dict(kind='gallop', speed=5.9, frames=9, duty=0.2, lift=0.15, hop=0.03, flex=12, pitch=5, bob=0.0, scap=40))
    _clip(B, 'Attack', 1.2, _lunge_bite(Q, 0.22))
    main = Q.tail

    def extra(name, P, t):
        _jaw(name, P, t, rest=Q.jaw_rest, bite=34)
        for k, (sd, names) in enumerate(Q.side_tails):
            fan, sway = 0.0, 0.0
            if name == 'Attack':
                a, s = attack_curve(t); fan = 16 * a + 8 * s
            elif name == 'Idle': sway = 5 * wave(t, 0.2 + 0.3 * k, 2)
            elif name in ('Walk', 'Run'): sway = 4 * wave(t, 0.15 * (k + 1))
            elif name == 'Death': fan = -10 * ramp(t, 0.3, 0.9)
            for i, b in enumerate(names):
                _copy(P, b, main[min(i, len(main) - 1)], z=(-sd * fan if i == 0 else 0) + sway * (0.5 + 0.5 * i))
    _post(B, extra)
    _finish_clips(B, Q, tails=[list(Q.tail)] + [names for _, names in Q.side_tails], flop=55)


CREATURES['cinder_fox'] = dict(
    body=dict(withers=0.62, croup=0.62, length=0.56, chest=(0.09, 0.1), belly=(0.08, 0.085), hips=(0.095, 0.115), bottom=0.36,
              sag=-0.02, front=0.03, rear=0.07, k=0.05),
    legs=dict(fh=0.45, hh=0.49, fx=0.07, hx=0.072, fr=(0.062, 0.033, 0.022, 0.027), hr=(0.085, 0.04, 0.024, 0.027),
              toe=0.065, claws=0.025),
    neck=dict(len=0.17, angle=44, r=(0.11, 0.075)),
    head=dict(preset='canine', size=0.09, pitch=-6, skull=(0.85, 0.92, 0.78),
              muzzle=dict(len=1.25, base=0.44, tip=0.2), jaw=dict(len=1.15, base=0.3, tip=0.16), mouth=dict(t=0.2),
              eyes=dict(iris='#f0a020', tilt=20, liner=0.8, r=0.17),
              ears=dict(len=1.5, w=1.25, x=0.52, u=0.66, out=26, back=8, cup=0.5, open=22),
              cheeks=dict(r=(0.34, 0.3, 0.3), x=0.55, f=0.12, u=-0.32, k=0.22), teeth=None),
    tail=dict(kind='bushy', len=0.62, r=0.075, droop=-22, curl=32, bones=3),
    fur=dict(amount=0.005, freq=34, flow=(0, 1, -0.4)),
    colors=dict(socks='#2a1a14', ember='#ff6a14', hot='#fff4d4', nose='#1a1210'),
    mats=dict(Glow=dict(emit='ember', strength=1.6), Crystal=dict(emit='#ffe49a', strength=2.6, rough=0.6)),
    features=[_fox_body, _fox_tails],
    paint=_fox_paint,
    tune=_fox_tune,
)


# ==================================================================================================== frostfang_wolf
def _wolf_body(B, Q):
    """Deep chest to the elbows; the loins lean behind it."""
    _ribcage(B, Q, 0.135, 0.2, 0.19, dy=0.1)


def _locks(B, spots, length, r0, bones, tag='ruff', k=0.01, tip=0.35, droop=0.4, lift=0.2, seed=0, jitter=0.2):
    """Fur clumps grown out of the skin as part of it: per spot (root, flow, normal) a tapered SDF lock in two
    segments that lifts off the skin and then droops along the flow, smooth-blended into the coat (small k), so a ruff
    or mane reads as the pelt itself, not as loose shells standing off it."""
    rng = np.random.default_rng(seed)
    for root, flow, nrm in spots:
        root, flow, nrm = np.asarray(root, float), unit(np.asarray(flow, float)), unit(np.asarray(nrm, float))
        L = length * rng.uniform(1 - jitter, 1 + jitter); r = r0 * rng.uniform(1 - 0.5 * jitter, 1 + 0.5 * jitter)
        mid = root + unit(flow + nrm * lift) * L * 0.5
        end = mid + unit(flow - V(0, 0, droop)) * L * 0.5
        B.limb(root - nrm * r * 0.6, mid, r, r * 0.62, bones, tag=tag, k=k)
        B.limb(mid, end, r * 0.62, r * tip, bones, tag=tag, k=k * 0.4)


def _wolf_ruff(B, Q):
    """The shaggy ruff: a thick collar of fur round the neck and over the shoulders, its surface made of clumped locks
    that flow back and down along the neck and are part of the skin, with fur relief combed the same way; sideburns
    sweeping back off the cheeks."""
    H = Q.H
    a, b = Q.lm['neck_base'], Q.lm['neck_top']
    B.ellipsoid(a + (b - a) * 0.3 + V(0, 0.01 * H, -0.01 * H), (0.135 * H, 0.12 * H, 0.155 * H), ['neck1', 'chest'], tag='ruff', k=0.05 * H)
    B.ellipsoid(a + (b - a) * 0.75 + V(0, 0.02 * H, 0.0), (0.105 * H, 0.09 * H, 0.115 * H), ['neck2', 'neck1'], tag='ruff', k=0.04 * H)
    B.ellipsoid(a + V(0, 0.08 * H, 0.0), (0.13 * H, 0.1 * H, 0.115 * H), ['chest'], tag='ruff', k=0.05 * H)   # over the shoulders
    spots = _ring_spots(B, a, b, (-0.25, 0.0, 0.25, 0.5, 0.75, 1.0), 13, ['ruff'], flow_back=1.0, down=0.6, depth=0.02 * H)
    _locks(B, spots, 0.11 * H, 0.034 * H, ['neck1', 'neck2', 'chest'], k=0.014 * H, seed=9)
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    cs = []
    for sd in (1, -1):
        for u, f in ((-0.4, -0.05), (-0.1, -0.15), (0.2, -0.3)):
            p = B.surface(F.p(sd * 0.7 * s, f * s, u * s), F.left * sd, depth=0.05 * s, span=s)
            cs.append((p, -F.fwd + F.left * sd * 0.5 - F.up * 0.35, B.normal(p)))
    _locks(B, cs, 0.5 * s, 0.13 * s, ['head'], k=0.06 * s, seed=3, droop=0.2)
    B.detail(fur(0.012 * H, 14.0 / H, flow=(0, 0.7, -0.7), clump=0.9, seed=5), tags=['ruff'])


def _wolf_frost(B, Q):
    """Clusters of frost crystals frozen into the fur of the shoulders and along the back."""
    H = Q.H
    rng = np.random.default_rng(17)
    spots = [(0.04, 40), (0.04, -40), (0.16, 22), (0.2, -25), (0.36, 12), (0.47, -30), (0.62, 28), (0.74, -8), (0.9, 20)]
    for i, (t, ang) in enumerate(spots):
        y = Q.y_withers + (Q.y_rump - Q.y_withers) * t
        th = math.radians(ang); d = V(math.sin(th), 0, math.cos(th))
        p = B.surface(V(0, y, B.bhead('hips')[2]) + d * 0.05 * H, d, depth=0.006 * H, span=0.6 * H)
        bone = 'chest' if t < 0.35 else ('spine' if t < 0.65 else 'hips')
        big = 1.0 if t < 0.25 else 0.7
        _crystal_cluster(B, p, B.normal(p), rng.uniform(0.1, 0.13) * H * big, 0.022 * H * big, bone, seed=30 + i, lean=0.5,
                         tag='frost', k=3)


def _wolf_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    q = pc.P - F.o; u, f = q @ F.up, q @ F.fwd
    frost, grey = C['frost'], C['saddle']
    dark = shade(grey, 0.62)
    # a grey-blue saddle over the back, the top of the neck and ruff and the top of the tail, its edge broken up by the
    # fur, with a darker line down the spine and a dark tail tip; pale flanks, belly, chest and legs
    edge = np.clip(pc.noise(9 / H, 5, 2) * 0.4, -0.3, 0.3)
    top = pc.tag('body', 'neck', 'ruff', 'tail', 'thigh', 'shoulder')
    pc.put(grey, top * sstep(-0.3 + edge, 0.3 + edge, pc.N[:, 2]))
    pc.put(dark, pc.tag('body', 'neck', 'tail', 'ruff') * sstep(0.8, 0.97, pc.N[:, 2]) * 0.55)
    pc.put(dark, pc.tag('tail') * sstep(0.8, 0.95, pc.along(pc.lm['tail_pts'])) * 0.8)
    pc.put(C['belly'], pc.tag('body', 'neck', 'ruff', 'thigh', 'leg', 'shoulder') * pc.down(-0.5, 0.1) * 0.9)
    # frosty highlights in the ruff's clumps
    pc.put(mix(C['main'], frost, 0.3), pc.tag('ruff') * np.clip(pc.noise(26 / H, 3, 1) * 1.6, 0, 1) * 0.45)
    # the face: a pale mask (cheeks, lips, jaw, round the eyes), a grey-blue forehead, a darker ridge down the muzzle
    pc.put(grey, pc.tag('head', 'brow') * sstep(0.2 * s, 0.65 * s, u) * 0.9)
    pc.put(dark, pc.tag('muzzle') * sstep(0.45, 0.85, pc.N @ F.up) * sstep(0.7 * s, 1.3 * s, f) * 0.85)
    pc.put(C['belly'], pc.tag('jaw', 'cheek'))
    for sd in (1, -1):
        e = lm['eye_' + side(sd)]
        pc.put(C['belly'], pc.tag('head', 'brow', 'muzzle', 'cheek') * pc.near(e['c'] - F.up * 0.2 * s + F.fwd * 0.1 * s, 0.15 * s, 0.32 * s) * 0.8)
    # ears: dark backs, pale insides
    pc.put(shade(C['detail'], 0.95), pc.tag('ear'))
    pc.put(mix(C['belly'], frost, 0.25), pc.tag('ear_inner'))
    pc.put(C['ice'], pc.tag('icefang'))
    pc.put(mix(C['ice'], frost, 0.4), pc.tag('frost'))
    pc.put(mix(C['main'], frost, 0.2), pc.tag('paw') * 0.5)


def _wolf_tune(B, Q):
    B.res = B.H / 140
    B.ao_strength = 0.75; B.cav_strength = 0.45     # a white coat needs its shading painted in to read under toon light
    _mouth_open(B, Q, teeth=(10, 8), tooth=(0.08, 0.028), fangs=(0.44, 0.085), fang_back=0.58, fang_mat='Crystal',
                fang_tag='icefang', fang_x=0.86, fang_bend=-20, lower_fangs=0.45)
    _gaits(B, Q, walk=dict(kind='trot', speed=2.6, frames=13, duty=0.4, lift=0.1, bob=0.012, scap=40),
           run=dict(kind='gallop', speed=5.3, frames=11, duty=0.2, lift=0.15, hop=0.03, flex=11, pitch=5, bob=0.0, scap=40))
    _clip(B, 'Attack', 1.25, _lunge_bite(Q, 0.2))
    _post(B, lambda name, P, t: _jaw(name, P, t, rest=Q.jaw_rest, bite=36))
    _finish_clips(B, Q)


CREATURES['frostfang_wolf'] = dict(
    body=dict(withers=0.78, croup=0.73, length=0.64, chest=(0.12, 0.12), belly=(0.105, 0.11), hips=(0.115, 0.14), bottom=0.4,
              sag=-0.03, front=0.03, rear=0.08, k=0.06),
    legs=dict(fh=0.54, hh=0.57, fx=0.085, hx=0.085, fr=(0.082, 0.044, 0.031, 0.037), hr=(0.1, 0.05, 0.031, 0.037), toe=0.08, claws=0.03),
    neck=dict(len=0.2, angle=36, r=(0.13, 0.09)),
    head=dict(preset='canine', size=0.12, pitch=-10, skull=(1.0, 0.95, 0.84), crown=dict(f=0.2, u=0.3, r=(0.8, 0.62, 0.6), k=0.3),
              muzzle=dict(start=0.5, len=1.15, base=0.62, tip=0.4, u0=-0.12, u1=-0.3, squash=(1.0, 0.92), k=0.35),
              jaw=dict(start=0.2, len=1.1, base=0.46, tip=0.3, u0=-0.5, u1=-0.58, squash=(0.9, 0.7)), mouth=dict(t=0.15),
              eyes=dict(iris='#8fd4ff', glow=True, r=0.16, x=0.52, f=0.62, u=0.3, tilt=20, lid=0.3, low=0.12, liner=0.6,
                        brow=dict(r=0.24, lift=0.78, len=1.35, tilt=14)),
              ears=dict(len=1.0, w=0.72, x=0.56, u=0.72), cheeks=dict(r=(0.42, 0.45, 0.4), x=0.62, f=0.1, u=-0.25, k=0.25), teeth=None),
    tail=dict(kind='bushy', len=0.55, r=0.085, droop=58, curl=18, bones=4),
    fur=dict(amount=0.005, freq=38, flow=(0, 1, -0.5)),
    colors=dict(socks='#c4d0dc', nose='#1e2630', frost='#8fc4f0', ice='#d8f4ff', saddle='#667a92'),
    mats=dict(Crystal=dict(emit='accent', strength=0.9), Glow=dict(strength=2.2)),
    features=[_wolf_body, _wolf_ruff, _wolf_frost],
    paint=_wolf_paint,
    tune=_wolf_tune,
)


# ==================================================================================================== rust_hound
def _hound_body(B, Q):
    """The sighthound torso: a narrow keel whose deepest point is just behind the elbows at elbow height, sweeping up
    in one S-curve into a sharp tuck under the arched loin (a long egg pitched nose-down, and a slim high loin)."""
    H = Q.H
    zw = Q.lm['withers'][2]
    B.ellipsoid(V(0, Q.y_withers + 0.07 * H, zw - 0.19 * H), (0.07 * H, 0.18 * H, 0.13 * H), ['chest', 'spine'], R=rot_x(28),
                tag='body', k=0.04 * H)
    y = Q.y_withers + (Q.y_rump - Q.y_withers) * 0.62
    B.ellipsoid(V(0, y, zw - 0.045 * H), (0.062 * H, 0.16 * H, 0.05 * H), ['spine', 'hips'], tag='body', k=0.035 * H)


def _hound_ribs(B, Q):
    """Visible ribs: four or five shallow bands curving down the upper flank behind the shoulder."""
    H = Q.H
    y0 = Q.y_withers + 0.06 * H; y1 = y0 + 0.24 * H
    zt = Q.lm['withers'][2]
    sp = 0.045 * H

    def ribs(P, N):
        z = P[:, 2]
        w = (P[:, 1] - y0 + 0.3 * (zt - z)) / sp          # ribs sweep back as they run down
        ridge = (0.5 + 0.5 * np.cos(2 * math.pi * w)) ** 2
        m = sstep(y0 - 0.02 * H, y0 + 0.04 * H, P[:, 1]) * (1 - sstep(y1 - 0.06 * H, y1, P[:, 1])) \
            * sstep(zt - 0.3 * H, zt - 0.22 * H, z) * (1 - sstep(zt - 0.12 * H, zt - 0.06 * H, z)) * sstep(0.4, 0.75, np.abs(N[:, 0]))
        return 0.0035 * H * (ridge - 0.4) * m
    B.detail(ribs, tags=['body'])
    Q.lm['ribs'] = ribs


def _hound_collar(B, Q):
    """The old masters' spiked brass collar with a round name tag hanging under the throat."""
    H = Q.H
    a, b = Q.lm['neck_base'], Q.lm['neck_top']
    c = a + (b - a) * 0.35; ax = unit(b - a)
    band = B.band(c, ax, 0.055 * H, 0.014 * H, ['neck1'], n=24, gap=0.004 * H, tags=['neck'], mat='Metal', tag='collar')
    B.add(band)
    ring = band.ring
    for k, q in enumerate(ring):
        if k % 2: continue
        out = unit((q - c) - ax * ((q - c) @ ax))
        B.add(horn(q + out * 0.012 * H, out, 0.045 * H, 0.011 * H, n=4, sides=6, tip=0.0, mat='Metal', tag='spike').rigid('neck1'))
    lo = ring[np.argmin(ring[:, 2] - 0.3 * ring[:, 1])]          # the lowest, most forward point of the ring
    out = unit((lo - c) - ax * ((lo - c) @ ax))
    loop = lo + out * 0.018 * H
    th = np.linspace(0, 2 * math.pi, 9)
    B.add(tube([loop + (V(0, 0, -1) * math.cos(a_) + V(1, 0, 0) * math.sin(a_)) * 0.012 * H for a_ in th],
               np.full(9, 0.003 * H), 5, cap0=False, cap1=False, mat='Metal', tag='medal').rigid('neck1'))
    dc = loop + V(0, 0, -0.045 * H)
    fwd = unit(V(0, -1, 0.15))
    B.add(tube([dc - fwd * 0.004 * H, dc + fwd * 0.004 * H], [0.03 * H, 0.03 * H], 16, mat='Metal', tag='medal').rigid('neck1'))


def _hound_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    f = (pc.P - F.o) @ F.fwd
    yw = pc.lm['withers'][1]
    coat = pc.tag('body', 'neck', 'thigh', 'shoulder', 'leg', 'head', 'muzzle', 'tail', 'brow', 'cheek')
    # a darker back, a lighter chest and belly
    pc.put(shade(C['main'], 0.62), coat * sstep(0.2, 0.8, pc.N[:, 2]) * 0.85)
    pc.put(C['chest'], pc.tag('body', 'neck', 'thigh') * pc.down(-0.55, 0.05))
    # brindle: dark streaks slanting down and back over the flanks and the hind legs, broken up
    st = pc.stripes((0, 1, 0.7), 1 / (0.045 * H), width=0.28, soft=0.08, warp=1.1, seed=6)
    flank = pc.tag('body') * (1 - sstep(0.22 * H, 0.34 * H, np.abs(pc.P[:, 1] - yw - 0.3 * H))) * (1 - pc.down(-0.6, 0.0))
    hind = pc.tag('thigh') + pc.tag('leg') * (pc.P[:, 1] > yw + 0.2 * H)
    pc.put(C['streak'], np.clip(flank + hind, 0, 1) * st * np.clip(pc.noise(7 / H, 11, 2) + 0.75, 0, 1) * 0.85)
    # the ribs: faint grooves between the bands
    rb = pc.lm['ribs'](pc.P, pc.N) / (0.0035 * H)
    pc.put(shade(C['main'], 0.55), pc.tag('body') * np.clip(-rb * 1.5, 0, 1) * 0.6)
    # dark in the tuck under the loin
    pc.put(shade(C['streak'], 0.8), pc.tag('body') * pc.down(-0.9, -0.2) * sstep(0.25 * H, 0.4 * H, pc.P[:, 1] - yw) * 0.6)
    # a dark muzzle and ears, a darker brow ridge
    pc.put(shade(C['streak'], 0.8), pc.tag('muzzle', 'jaw') * sstep(0.5 * s, 1.3 * s, f) * 0.9)
    pc.put(shade(C['main'], 0.5), pc.tag('brow') * 0.7)
    pc.put(shade(C['main'], 0.55), pc.tag('ear'))
    pc.put(mix(C['main'], C['belly'], 0.4), pc.tag('ear_inner'))
    # brass: warm metal with a little green verdigris
    metal = pc.tag('collar', 'spike', 'medal')
    pc.put(C['brass'], metal)
    pc.put(mix(C['brass'], np.array([0.12, 0.3, 0.2]), 0.5), metal * np.clip(pc.noise(60 / H, 4, 2) * 2 - 0.6, 0, 1) * 0.6)
    pc.put(shade(C['brass'], 1.35), pc.tag('medal') * 0.6)


def _hound_tune(B, Q):
    B.res = B.H / 150
    B.ao_strength = 0.6
    _mouth_open(B, Q, teeth=(12, 10), tooth=(0.08, 0.028), fangs=(0.3, 0.06), fang_back=0.4, lower_fangs=0.55)
    _gaits(B, Q, walk=dict(kind='trot', speed=2.5, frames=14, duty=0.42, lift=0.1, bob=0.01, scap=35),
           run=dict(kind='gallop', speed=5.5, frames=12, duty=0.2, lift=0.16, hop=0.035, flex=13, pitch=5, bob=0.0, scap=40))
    _clip(B, 'Attack', 1.2, _lunge_bite(Q, 0.22))
    _post(B, lambda name, P, t: _jaw(name, P, t, rest=Q.jaw_rest, bite=36))
    _finish_clips(B, Q)


CREATURES['rust_hound'] = dict(
    body=dict(withers=0.76, croup=0.74, length=0.56, chest=(0.07, 0.08), belly=(0.055, 0.05), hips=(0.09, 0.105), bottom=0.4,
              sag=-0.09, front=0.02, rear=0.06, k=0.045),
    legs=dict(fh=0.58, hh=0.62, fx=0.065, hx=0.07, fr=(0.062, 0.031, 0.021, 0.026), hr=(0.088, 0.036, 0.022, 0.026), toe=0.075, claws=0.028),
    neck=dict(len=0.28, angle=42, r=(0.085, 0.052)),
    head=dict(preset='canine', size=0.078, pitch=-16, skull=(0.72, 1.0, 0.74), crown=None,
              muzzle=dict(start=0.4, len=1.65, base=0.44, tip=0.2, u0=-0.1, u1=-0.32), jaw=dict(start=0.2, len=1.55, base=0.3, tip=0.15, u1=-0.55),
              mouth=dict(t=0.2),
              eyes=dict(iris='#ffb03a', glow=True, r=0.15, x=0.52, f=0.64, u=0.26, tilt=26, lid=0.26, low=0.22, liner=0.0,
                        brow=dict(r=0.22, lift=0.62, len=1.5, tilt=30, k=0.2)),
              nose=dict(kind='button', r=0.15),
              ears=dict(kind='pointed', len=1.05, w=0.72, x=0.58, f=-0.3, u=0.5, out=62, back=82, cup=0.6, open=100, curl=35, thick=0.16),
              teeth=None),
    tail=dict(kind='whip', len=0.7, r=0.03, droop=55, curl=70, bones=4),
    fur=dict(amount=0.0025, freq=50, flow=(0, 1, -0.3)),
    colors=dict(socks='#4a2818', nose='#1a1210', brass='#c09a48', streak='#2a1208', chest='#c08a62'),
    mats=dict(Glow=dict(strength=2.6), Metal=dict(rough=0.4)),
    features=[_hound_body, _hound_ribs, _hound_collar],
    paint=_hound_paint,
    tune=_hound_tune,
)


# ==================================================================================================== nightbloom_panther
def _feline_face(B, Q, nose_w=0.34, nose_h=0.26, whiskers=3, bridge=None, chin=0.2, cheekbone=(0.62, 0.36, -0.1)):
    """A big cat's face over core.head's feline preset (the head gets nose=None): strong cheekbones flaring below and
    behind the eyes, a wide triangular nose leather (wide at the top, pointed at the bottom) with nostrils at its lower
    corners, the upper lip split below it (the philtrum), a defined chin, and whiskers out of the puffy pads (the head's
    'cheek' ellipsoids either side of the nose). bridge=(width, height) adds a broad flat nose bridge from the brow to
    the leather (a lion's long face)."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']; p = _head_params(Q); m, j = p['muzzle'], p['jaw']
    cx, cf, cu = cheekbone
    for sd in (1, -1):
        B.ellipsoid(F.p(sd * cx * s, cf * s, cu * s), (0.26 * s, 0.36 * s, 0.19 * s), 'head', R=F.M, tag='cheek', k=0.12 * s)
    tipf = m['start'] + m['len']
    tip = F.p(0, tipf * s, m['u1'] * s)
    if bridge:
        bw, bh = bridge
        B.limb(F.p(0, 0.35 * s, 0.4 * s), tip + F.up * m['tip'] * s * 0.55, bw * s, bw * 0.85 * s, 'head', tag='muzzle', k=0.12 * s,
               squash=(1.35, bh))
    # the nose leather: a rounded triangle lying on the front of the muzzle, its top edge wide, its point down on the lip
    c = tip + F.fwd * m['tip'] * s * 0.82 + F.up * m['tip'] * s * 0.2
    nb = ball_part(V(0, 0, 0), 1.0, 14, 8, scale=(nose_w * s, 0.16 * s, nose_h * s))
    L = nb.V.copy(); lo = np.clip(-L[:, 2] / (nose_h * s), 0, 1)
    L[:, 0] *= 1 - 0.62 * lo ** 1.2                     # narrow toward the bottom point
    L[:, 1] *= 1 - 0.3 * lo
    nb.V = c + L @ F.M.T
    nb.mat, nb.tag = 'Gloss', 'nose'
    B.add(nb.rigid('head'))
    for sd in (1, -1):
        B.add(ball_part(c + F.left * sd * nose_w * 0.42 * s - F.up * nose_h * 0.35 * s + F.fwd * 0.1 * s, 0.07 * s, 6, 4,
                        scale=(1.2, 0.6, 0.7), R=F.M, tag='nostril', col=(0.01, 0.01, 0.012)).rigid('head'))
    lm['nose'] = c + F.fwd * 0.16 * s
    # the split upper lip: a groove from under the nose down the middle of the lip
    a = c - F.up * nose_h * 0.8 * s + F.fwd * 0.12 * s
    B.carve('limb', a, a - F.up * 0.3 * s - F.fwd * 0.04 * s, 0.045 * s, 0.03 * s, k=0.03 * s)
    # the chin
    if chin:
        jt = F.p(0, (j['start'] + j['len']) * s, j['u1'] * s)
        B.ellipsoid(jt - F.up * j['tip'] * s * 0.35 + F.fwd * 0.02 * s, (chin * s, chin * 0.8 * s, chin * 0.7 * s), 'jaw', R=F.M,
                    tag='jaw', k=0.08 * s)
    if whiskers:
        for sd in (1, -1):
            roots, dirs = [], []
            for k in range(whiskers):
                q = F.p(sd * 0.28 * s, (tipf + 0.05 - 0.12 * k) * s, (m['u1'] - 0.12 - 0.07 * k) * s)
                roots.append(B.surface(q, F.left * sd, depth=0.02 * s, span=s))
                dirs.append(unit(F.left * sd - F.fwd * 0.35 + F.up * (0.12 - 0.12 * k)))
            B.add(strands(roots, dirs, 1.3 * s, 0.018 * s, n=4, sides=3, gravity=12, tag='whisker', seed=41 + sd, jitter=0.1).rigid('head'))
    Q.lm['pads'] = [F.p(sd * 0.24 * s, (tipf + 0.05) * s, (m['u1'] - 0.2) * s) for sd in (1, -1)]


def _bloom(p, n, r, rot, C):
    """One night-blooming flower lying on the coat at p (normal n), about 50 triangles: five rounded petals cupped up
    round an emissive heart, deep magenta at the base to pink at the rim (Glow). Each petal has both faces, so it reads
    from any side. Returns two Parts (petals, heart) with their colours."""
    n = unit(n); e1, e2 = _tangent(n)
    Vp, Fp, Cp = [], [], []
    for k in range(5):
        a = rot + 2 * math.pi * k / 5
        base = len(Vp)
        Vp.append(p + n * 0.12 * r); Cp.append(C['petal0'])
        for da, rho in ((-0.5, 0.5), (-0.24, 0.95), (0.24, 0.95), (0.5, 0.5)):
            d = e1 * math.cos(a + da) + e2 * math.sin(a + da)
            Vp.append(p + d * rho * r + n * (0.14 + 0.4 * rho * rho) * r); Cp.append(mix(C['petal0'], C['accent'], rho ** 0.7))
        Fp += [(base, base + 1, base + 2), (base, base + 2, base + 3), (base, base + 3, base + 4)]
    m = len(Vp)
    Vp = np.array(Vp); Vp = np.concatenate([Vp, Vp - n * 0.06 * r]); Cp = np.concatenate([Cp, Cp])
    Fp = Fp + [(a + m, c + m, b + m) for a, b, c in Fp]
    petals = Part(Vp, Fp, 'Glow', 'petal', col=Cp)
    heart = ball_part(p + n * 0.2 * r, 0.24 * r, 5, 3, scale=(1, 1, 0.8), R=basis(e1, n), mat='Glow', tag='bloom', col=C['bloom'])
    return petals, heart


def _panther_body(B, Q):
    """Long low muscular body: a deep ribcage, heavy shoulders."""
    H = Q.H
    _ribcage(B, Q, 0.14, 0.2, 0.155, dy=0.1)
    for s in (1, -1):   # the shoulder muscle mass over each scapula
        B.ellipsoid(V(s * 0.095 * H, Q.y_withers + 0.02 * H, Q.lm['withers'][2] - 0.1 * H), (0.07 * H, 0.12 * H, 0.1 * H),
                    ['chest', 'f_scap_' + side(s)], tag='body', k=0.05 * H)


def _panther_blooms(B, Q):
    """The rosettes of the coat are flowers: open rosettes of three to five small blooms round a darker ring, scattered
    (not in rows, and not mirrored) over the shoulders, the flanks and the haunches, a couple on the neck. Every
    rosette, flowering or not, is also painted into the coat (dark rings on the darker coat)."""
    H = Q.H
    rng = np.random.default_rng(23)
    zc = B.bhead('hips')[2] - 0.05 * H
    Q.lm['rosettes'] = []
    blooms = 0
    for sd in (1, -1):
        cells = [(t, a) for t in np.linspace(-0.02, 1.0, 7) for a in (62, 96)]
        for i, (t, ang) in enumerate(cells):
            t += rng.uniform(-0.05, 0.05); ang += rng.uniform(-12, 12)
            y = Q.y_withers + (Q.y_rump - Q.y_withers) * t
            th = math.radians(ang); d = V(sd * math.sin(th), 0, math.cos(th))
            c = B.surface(V(0, y, zc) + d * 0.05 * H, d, depth=-0.002 * H, span=0.6 * H, tags=['body'])
            n = B.normal(c)
            R = rng.uniform(0.042, 0.055) * H
            flower = rng.uniform() < 0.45
            Q.lm['rosettes'].append((c, R, flower))
            if not flower: continue
            bone = ['chest', 'spine'] if t < 0.4 else (['spine', 'hips'] if t < 0.7 else ['hips'])
            e1, e2 = _tangent(n); k = int(rng.integers(3, 5)); a0 = rng.uniform(0, 2 * math.pi)
            for q in range(k):
                a = a0 + 2 * math.pi * q / k + rng.uniform(-0.3, 0.3)
                g = c + (e1 * math.cos(a) + e2 * math.sin(a)) * R
                p = B.surface(g + n * 0.03 * H, n, depth=-0.002 * H, span=0.08 * H, tags=['body'])
                for part in _bloom(p, B.normal(p), rng.uniform(0.017, 0.023) * H, rng.uniform(0, 1.3), B.C): B.add(part.follow(bone))
                blooms += 1
    a, b = Q.lm['neck_base'], Q.lm['neck_top']
    for sd, u, up in ((1, 0.45, 0.35), (-1, 0.7, 0.55)):
        c = a + (b - a) * u; d = unit(V(sd, 0, up))
        p = B.surface(c + d * 0.2 * H, d, depth=-0.002 * H, span=0.3 * H, tags=['neck'])
        for part in _bloom(p, B.normal(p), 0.02 * H, rng.uniform(0, 1.3), B.C): B.add(part.follow(['neck1', 'neck2']))
        Q.lm['rosettes'].append((p, 0.03 * H, True)); blooms += 1
    log(f'panther: {blooms} blooms in {sum(f for _, _, f in Q.lm["rosettes"])} flowering rosettes of {len(Q.lm["rosettes"])}')


def _panther_vines(B, Q):
    """A dark flowering vine trailing along the spine and winding loosely round the root of the tail, with a few leaves
    and loose petals."""
    H = Q.H
    rng = np.random.default_rng(5)
    back = []
    for t in np.linspace(0.05, 1.02, 18):
        y = Q.y_withers + (Q.y_rump - Q.y_withers) * t
        x = 0.02 * H * math.sin(t * 11)
        back.append(B.surface(V(x, y, Q.lm['withers'][2] + 0.3 * H), (0, 0, 1), depth=-0.005 * H, span=0.6 * H, tags=['body', 'neck']))
    back = np.array(back)
    B.add(tube(back, np.full(len(back), 0.007 * H), 5, tag='vine').follow(['chest', 'spine', 'hips']))
    tp = _dense(Q.lm['tail_pts'], 40)
    tr = Q.p['tail']['r'] * H
    hel = []
    for i, p in enumerate(tp[:16]):
        u = i / 39
        dd = unit(tp[min(i + 1, 39)] - tp[max(i - 1, 0)]); e1, e2 = _tangent(dd)
        a = u * 2.2 * math.pi
        hel.append(p + (e1 * math.cos(a) + e2 * math.sin(a)) * (tr * (1 - 0.6 * u) + 0.005 * H))
    hel = np.concatenate([[back[-1] + (hel[0] - back[-1]) * 0.5], hel])
    B.add(tube(hel, np.linspace(0.0065, 0.0035, len(hel)) * H, 5, tag='vine').follow(Q.tail, falloff=6))
    for run, bones in ((back, ['chest', 'spine', 'hips']), (hel, Q.tail)):
        for i in range(2, len(run) - 1, 4):
            p = run[i]; dd = unit(run[i + 1] - run[i - 1])
            nrm = B.normal(p)
            side_ = unit(np.cross(nrm, dd)) * (1 if i % 2 else -1)
            leaf = shell(p, unit(side_ + dd * 0.4 + nrm * 0.3), nrm, 0.04 * H, 0.018 * H, cup=0.25, thick=0.2, n=3, m=3, tag='leaf')
            leaf.vtags = None
            B.add(leaf.follow(bones))
            if rng.uniform() < 0.3:
                pt = feather(p + nrm * 0.004 * H, unit(-side_ + dd * 0.5), 0.028 * H, 0.02 * H, nrm, n=3, tip=0.6, mat='Glow', tag='petal')
                pt.col = np.tile(B.C['accent'], (len(pt.V), 1))
                B.add(pt.follow(bones))


def _panther_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    coat = pc.tag('body', 'neck', 'thigh', 'shoulder', 'leg', 'tail', 'head', 'cheek', 'muzzle', 'brow', 'jaw', 'paw')
    # a violet sheen on top, a dusky belly
    pc.put(mix(C['main'], C['detail'], 0.14), coat * pc.up(0.3, 0.9) * 0.6)
    pc.put(C['belly'], coat * pc.down(-0.6, 0.1) * 0.6)
    # rosettes in the coat: a ring darker than the coat round a slightly paler heart, every flower cluster sitting on
    # one, plus a scatter of smaller painted ones
    f1, f2, _ = voronoi(pc.Ps, 1 / (0.075 * H), 3)
    ring = (1 - sstep(0.05, 0.12, np.abs(f1 - 0.3))) * sstep(0.05, 0.2, f2 - f1)
    fur_ = pc.tag('body', 'thigh', 'shoulder', 'neck')
    pc.put(shade(C['main'], 0.45), fur_ * ring * 0.7)
    for c, R, flower in pc.lm['rosettes']:
        d = np.linalg.norm(pc.P - c, axis=1) / R
        pc.put(mix(C['main'], C['detail'], 0.2), coat * (1 - sstep(0.55, 0.8, d)) * 0.8)
        pc.put(shade(C['main'], 0.4), coat * (1 - sstep(0.12, 0.3, np.abs(d - 1.0))))
        if flower: pc.put(mix(C['main'], C['accent'], 0.25), coat * (1 - sstep(0.12, 0.45, np.abs(d - 1.0))) * 0.5)
    # the face: a slightly paler muzzle and chin, whisker-pad dots, a dark violet nose leather
    q = pc.P - F.o
    pc.put(mix(C['main'], C['belly'], 0.9), pc.tag('muzzle', 'jaw', 'cheek') * sstep(0.0, -0.4 * s, q @ F.up) * 0.6)
    for pad in pc.lm['pads']:
        pc.put(shade(C['main'], 0.4), pc.tag('cheek', 'muzzle') * pc.near(pad, 0.12 * s, 0.24 * s) * pc.spots(1 / (0.05 * s), size=0.3, soft=0.1))
    pc.put(mix(C['detail'], C['main'], 0.75), pc.tag('ear_inner'))
    pc.put(C['whisker'], pc.tag('whisker'))
    pc.put(C['vine'], pc.tag('vine'))
    pc.put(C['leaf'], pc.tag('leaf'))
    pc.put(shade(C['leaf'], 0.6), pc.tag('leaf') * pc.down(-0.2, 0.3))


def _cat_swipe(Q, paw='fR', reach=0.24, high=0.62):
    """Big-cat attack: the weight rocks back onto the haunches, one forepaw rises above the head with the claws
    spread, then rakes down and across in front of the chest with a roll of the shoulder (the strike at 57 %), and the
    cat settles back onto four feet. The raised paw is left out of the body's settle, so the body does not sink to
    reach it."""
    H = Q.H
    sd = 1 if paw.endswith('L') else -1
    lg = next(lg for lg in Q.legs if lg['key'] == paw)
    toe = lg['bones'][-1]
    keys = [(0.0, dict(ry=0.0, rz=0.0, px=0.0, cr=0.0, n1=0.0, hd=0.0, hz=0.0, x=0.0, y=0.0, z=0.0, toe=0.0, tl=0.0)),
            (0.3, dict(ry=0.05, rz=0.01, px=-7.0, cr=-4.0, n1=-5.0, hd=5.0, hz=-4.0, x=0.0, y=-0.04, z=high * 0.45, toe=-25.0, tl=8.0)),
            (0.57, dict(ry=0.09, rz=0.025, px=-14.0, cr=-9.0, n1=-9.0, hd=10.0, hz=-8.0, x=-0.03, y=-0.08, z=high, toe=-55.0, tl=14.0)),
            (0.64, dict(ry=-0.06, rz=-0.015, px=5.0, cr=13.0, n1=8.0, hd=-6.0, hz=6.0, x=0.1, y=-reach, z=0.1, toe=-35.0, tl=-10.0)),
            (0.76, dict(ry=-0.07, rz=-0.02, px=4.0, cr=8.0, n1=5.0, hd=-3.0, hz=4.0, x=0.13, y=-reach * 0.8, z=0.02, toe=-10.0, tl=-6.0)),
            (1.0, dict(ry=0.0, rz=0.0, px=0.0, cr=0.0, n1=0.0, hd=0.0, hz=0.0, x=0.0, y=0.0, z=0.0, toe=0.0, tl=0.0))]

    def fn(P, t):
        k = keyframes(t, keys)
        P.move('root', 0, k['ry'] * H, k['rz'] * H)
        P.rot('root', x=k['px'])
        P.rot('chest', y=-sd * k['cr'])
        P.rot('neck1', x=k['n1'], z=-sd * k['hz'] * 0.5); P.rot('head', x=k['hd'], z=-sd * k['hz'] * 0.5)
        for e in ('ear_L', 'ear_R'): P.rot(e, x=30 * ramp(t, 0.1, 0.5) * (1 - ramp(t, 0.8, 1.0)))
        for i, tb in enumerate(Q.tail): P.rot(tb, x=k['tl'], z=8 * wave(t, -0.1 * i, 2) * ramp(t, 0.5, 0.7))
        _stand(P, Q, {paw: (-sd * k['x'] * H, k['y'] * H, k['z'] * H)}, free=(paw,))
        P.rot(toe, x=k['toe'])
    return fn


def _panther_tune(B, Q):
    B.res = B.H / 140
    _glow_eyes_as(B, 'Crystal')   # violet eyes (Crystal glows in 'detail'); Glow is the pink of the flowers
    _mouth_open(B, Q, teeth=(8, 8), tooth=(0.07, 0.026), fangs=(0.24, 0.065), fang_back=0.12, lower_fangs=0.6, lips='#08060c',
                close=1.0)
    _gaits(B, Q, walk=dict(kind='trot', speed=2.4, frames=13, duty=0.42, lift=0.1, bob=0.01, scap=40),
           run=dict(kind='gallop', speed=5.2, frames=12, duty=0.2, lift=0.15, hop=0.03, flex=14, pitch=5, bob=0.0, scap=40))
    _clip(B, 'Attack', 1.25, _cat_swipe(Q))
    _post(B, lambda name, P, t: _jaw(name, P, t, rest=Q.jaw_rest, bite=26))
    _finish_clips(B, Q)


CREATURES['nightbloom_panther'] = dict(
    body=dict(withers=0.64, croup=0.64, length=0.84, chest=(0.115, 0.11), belly=(0.11, 0.11), hips=(0.125, 0.135), bottom=0.33,
              sag=-0.01, front=0.04, rear=0.09, k=0.07, hump=0.02),
    legs=dict(fh=0.44, hh=0.49, fx=0.1, hx=0.1, fr=(0.105, 0.058, 0.043, 0.05), hr=(0.12, 0.058, 0.04, 0.05), toe=0.1, claws=0.03),
    neck=dict(len=0.22, angle=22, r=(0.14, 0.1)),
    head=merge(BIGCAT, dict(size=0.115, pitch=-4, skull=(1.0, 0.9, 0.76), crown=dict(f=0.25, u=0.26, r=(0.74, 0.62, 0.46), k=0.3),
                            muzzle=dict(start=0.5, len=0.5, base=0.5, tip=0.4, u0=-0.2, u1=-0.32, squash=(1.3, 0.8), k=0.3),
                            jaw=dict(start=0.3, len=0.58, base=0.38, tip=0.27, u0=-0.58, u1=-0.68, squash=(1.0, 0.72)),
                            mouth=dict(t=0.15, corner_u=-0.62), nose=None,
                            cheeks=dict(r=(0.27, 0.25, 0.24), x=0.21, f=0.98, u=-0.4, k=0.14),
                            eyes=dict(iris='#c890ff', glow=True, pupil='round', pupil_frac=0.42, liner=0.7, r=0.19, x=0.45, f=0.7, u=0.12,
                                      yaw=16, protrude=0.22, lid=0.34, low=0.22, tilt=16,
                                      brow=dict(r=0.25, lift=0.62, fwd=0.2, len=1.5, tilt=12, k=0.18)),
                            ears=dict(kind='fin', len=0.48, w=0.66, x=0.8, f=-0.22, u=0.4, out=66, back=16, cup=0.5, open=40),
                            teeth=None)),
    tail=dict(kind='long', len=1.05, r=0.05, droop=48, curl=80, bones=5),
    fur=dict(amount=0.0015, freq=50, flow=(0, 1, -0.3)),
    colors=dict(socks='#16121e', nose='#1a141e', bloom='#ffe8b0', petal0='#9a1070', vine='#243a24', leaf='#3a6a34', whisker='#b8a8c8'),
    mats=dict(Glow=dict(emit='accent', strength=1.4), Crystal=dict(emit='detail', strength=1.3)),
    features=[_panther_body, lambda B, Q: _feline_face(B, Q, nose_w=0.22, nose_h=0.17, bridge=(0.2, 0.6)), _panther_blooms,
              _panther_vines],
    paint=_panther_paint,
    tune=_panther_tune,
)


# ==================================================================================================== sultan_scarabex
def _lion_body(B, Q):
    """A powerful lion torso: a deep ribcage and heavy shoulders."""
    H = Q.H
    _ribcage(B, Q, 0.19, 0.23, 0.19, dy=0.1)
    for s in (1, -1):
        B.ellipsoid(V(s * 0.13 * H, Q.y_withers + 0.02 * H, Q.lm['withers'][2] - 0.12 * H), (0.09 * H, 0.14 * H, 0.13 * H),
                    ['chest', 'f_scap_' + side(s)], tag='body', k=0.06 * H)


def _lion_face(B, Q):
    """The lion's long flat nose bridge from the brow to the nose leather (the head preset's muzzle is a round cat's)."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    B.limb(F.p(0, 0.3 * s, 0.42 * s), F.p(0, 1.3 * s, 0.0), 0.3 * s, 0.24 * s, 'head', tag='muzzle', k=0.12 * s, squash=(1.25, 0.7))


def _lion_mane(B, Q):
    """The Sultan's mane: a huge dark-gold ruff framing the face and falling over the neck, chest and withers (skin
    volume with heavy clumped relief), shingled with big pointed locks in rings round the face and down the neck,
    and braids hung with gold beads."""
    H = Q.H
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    a, b = Q.lm['neck_base'], Q.lm['neck_top']
    k = 0.04 * H
    B.ellipsoid(a + (b - a) * 0.55 + V(0, 0.03 * H, 0.02 * H), (0.25 * H, 0.2 * H, 0.27 * H), ['neck1', 'neck2'], tag='mane', k=k)
    B.ellipsoid(F.p(0, -0.95 * s, -0.08 * s), (1.6 * s, 0.95 * s, 1.35 * s), ['head', 'neck2'], R=F.M, tag='mane', k=k)
    B.ellipsoid(a + V(0, -0.04 * H, -0.13 * H), (0.18 * H, 0.14 * H, 0.21 * H), ['chest', 'neck1'], tag='mane', k=k)   # chest mane
    B.ellipsoid(a + V(0, 0.02 * H, 0.03 * H), (0.21 * H, 0.1 * H, 0.15 * H), ['chest', 'neck1'], tag='mane', k=k)      # withers
    B.detail(fur(0.018 * H, 9.0 / H, flow=(0, 0.8, -1.0), clump=0.9, seed=13), tags=['mane'])
    # rings of locks framing the face, each ring a little further back and longer
    face = []
    for ring, (f, n, rho) in enumerate(((-0.3, 16, 1.2), (-0.75, 18, 1.5), (-1.2, 20, 1.7))):
        c = F.p(0, f * s, 0.0)
        for j in range(n):
            ph = 2 * math.pi * (j + 0.5 * (ring % 2)) / n
            d = unit(F.left * math.cos(ph) + F.up * math.sin(ph) * 1.0)
            p = B.surface(c + d * rho * 0.5 * s, unit(d + F.fwd * 0.25), depth=0.06 * s, span=2.5 * s, tags=['mane'])
            face.append((p, unit(d * 0.45 - F.fwd * 1.0 - F.up * 0.5), B.normal(p)))
    B.add(_tufts(face, 1.0 * s, 0.66 * s, tag='lock', seed=19, lift=0.12, curl=8, n=5, m=3, jitter=0.3).follow(['head', 'neck2', 'neck1']))
    # down the neck, the chest and over the withers
    spots = _ring_spots(B, a, b, (-0.35, -0.05, 0.25, 0.55), 16, ['mane'], flow_back=0.9, down=0.7, depth=0.05 * s)
    B.add(_tufts(spots, 0.17 * H, 0.11 * H, tag='lock', seed=7, lift=0.2, curl=6, n=5, m=3, jitter=0.3).follow(['neck1', 'neck2', 'chest']))
    # braids with gold beads, three a side, hanging from the lower rim of the mane
    e1 = V(1, 0, 0); e2 = unit(np.cross(unit(b - a), e1))
    for sd in (1, -1):
        for i, (u, ph) in enumerate(((0.9, 0.05), (0.45, -0.15))):
            c = a + (b - a) * u
            d = unit(e1 * sd * 0.85 + e2 * ph - V(0, 0, 0.5))
            root = B.surface(c + d * 0.4 * H, d, depth=0.03 * H, span=0.6 * H, tags=['mane'])
            L = (0.2 + 0.04 * i) * H
            pts = np.array([root + V(sd * 0.012 * H * j / 8, 0.01 * H * j / 8, -L * j / 8) for j in range(9)])
            rad = 0.014 * H * (1 + 0.28 * np.abs(np.sin(np.arange(9) * 2.3))) * np.linspace(1, 0.6, 9)
            bone = 'head' if u > 0.8 else ('neck2' if u > 0.4 else 'neck1')
            B.add(tube(pts, rad, 6, tag='braid', twist=200).rigid(bone))
            for j in (3, 6):
                B.add(ball_part(pts[j], 0.02 * H, 10, 6, scale=(1, 1, 0.75), mat='Metal', tag='bead').rigid(bone))
            B.add(tube([pts[-1], pts[-1] - V(0, 0, 0.03 * H)], [0.018 * H, 0.0], 8, mat='Metal', tag='bead').rigid(bone))


def _lion_armour(B, Q):
    """Golden armour shaped like a scarab's shell on the Sultan's back: two domed wing-cases (elytra) meeting in a seam
    down the spine, ridged lengthwise with a raised rim and rounded rear ends, and a broad shield (pronotum) over the
    withers in front of them."""
    H = Q.H
    gold, dark = B.C['gold'], B.C['gold2']
    rows, cols = 32, 15

    def elytron_width(u):   # outline: straight seam, round shoulder, widest ahead of the middle, rounded rear end
        front = 0.6 + 0.4 * math.sqrt(min(1.0, u / 0.1))
        rear = math.sqrt(max(0.0, 1 - ((u - 0.45) / 0.57) ** 2)) if u > 0.45 else 1.0
        return max(0.06, front * rear)

    for sd in (1, -1):
        G, N = _skin_grid(B, Q, 0.2, 1.04, lambda u: 2.0 * sd, lambda u: sd * (2.0 + 108 * elytron_width(u)), rows, cols)
        uu, vv = np.meshgrid(np.linspace(0, 1, rows), np.linspace(0, 1, cols), indexing='ij')
        ridge = 0.5 + 0.5 * np.cos(vv * 2 * math.pi * 5)
        rim = np.clip(sstep(0.82, 1.0, vv) + sstep(0.06, 0.0, uu) + sstep(0.94, 1.0, uu) + sstep(0.08, 0.0, vv), 0, 1)
        dome = np.sin(math.pi * np.clip(vv * 0.9 + 0.05, 0, 1)) * np.sin(math.pi * np.clip(uu * 0.9 + 0.08, 0, 1))
        th = 0.024 * H * (1 + 1.2 * dome + 0.2 * ridge + 0.5 * rim)
        col = mix(gold, dark, np.clip(0.6 * (1 - ridge) ** 3 + 0.55 * rim, 0, 1).ravel())
        pl = _plate(G, N, th, gap=0.012 * H, mat='Metal', tag='plate', col=np.concatenate([col, shade(col, 0.5)]))
        B.add(pl.follow(['chest', 'spine', 'hips']))
    rows, cols = 12, 23
    G, N = _skin_grid(B, Q, 0.04, 0.25, lambda u: -80 + 14 * (1 - u), lambda u: 80 - 14 * (1 - u), rows, cols)
    uu, vv = np.meshgrid(np.linspace(0, 1, rows), np.linspace(0, 1, cols), indexing='ij')
    rim = np.clip(sstep(0.14, 0.0, uu) + sstep(0.86, 1.0, uu) + sstep(0.08, 0.0, vv) + sstep(0.92, 1.0, vv), 0, 1)
    dome = np.sin(math.pi * vv) * np.sin(math.pi * np.clip(uu * 0.9 + 0.1, 0, 1))
    keel = 1 - sstep(0.0, 0.06, np.abs(vv - 0.5))   # a raised ridge down the middle
    th = 0.026 * H * (1 + 0.5 * rim + 0.7 * dome + 0.4 * keel)
    col = mix(gold, dark, np.clip(0.55 * rim + 0.3 * keel, 0, 1).ravel())
    B.add(_plate(G, N, th, gap=0.03 * H, mat='Metal', tag='plate', col=np.concatenate([col, shade(col, 0.5)])).follow(['chest', 'spine']))


def _lion_jewels(B, Q):
    """A jewelled gold collar where the mane meets the chest (purple gems, three hanging jewels), a gem set in the brow,
    and gold bands round the forelegs."""
    H = Q.H
    a, b = Q.lm['neck_base'], Q.lm['neck_top']
    c = a + V(0, 0.0, -0.04 * H); ax = unit(b - a)
    band = B.band(c, ax, 0.06 * H, 0.016 * H, ['neck1', 'chest'], n=30, gap=0.012 * H, tags=['mane', 'neck', 'body'], mat='Metal',
                  tag='collar', lean=-15)
    B.add(band)
    ring = band.ring
    for k, q in enumerate(ring):
        out = unit((q - c) - ax * ((q - c) @ ax))
        if k % 3 == 0:
            B.add(stud(q + out * 0.02 * H, out, 0.018 * H, h=0.6, seg=10, mat='Crystal', tag='gem').rigid('neck1'))
    lo = np.argsort(ring[:, 2])[:5]
    for i in sorted(lo, key=lambda i: ring[i, 1])[:3]:
        q = ring[i]; out = unit((q - c) - ax * ((q - c) @ ax))
        top = q + out * 0.02 * H
        B.add(tube([top, top - V(0, 0, 0.05 * H)], [0.005 * H, 0.005 * H], 5, mat='Metal', tag='collar').rigid('neck1'))
        B.add(ball_part(top - V(0, 0, 0.075 * H), 0.024 * H, 10, 8, scale=(0.9, 0.7, 1.3), mat='Crystal', tag='gem').rigid('neck1'))
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    p = B.surface(F.p(0, 0.55 * s, 0.45 * s), unit(F.up + F.fwd * 0.6), depth=0.0, span=s)
    nrm = B.normal(p)
    B.add(stud(p, nrm, 0.13 * s, h=0.35, seg=12, mat='Metal', tag='collar').rigid('head'))
    B.add(stud(p + nrm * 0.03 * s, nrm, 0.08 * s, h=0.7, seg=10, mat='Crystal', tag='gem').rigid('head'))
    for lg in Q.legs:
        if not lg['front']: continue
        lo_, ft = lg['bones'][2], lg['bones'][3]
        pa, pb = B.bhead(ft), B.bhead(lo_)
        cc = pa + (pb - pa) * 0.12
        B.add(B.band(cc, unit(pb - pa), 0.05 * H, 0.012 * H, [lo_], n=18, gap=0.005 * H, tags=['leg'], mat='Metal', tag='collar'))


def _lion_tailcap(B, Q):
    """The gold cap over the base of the tail's tuft."""
    H = Q.H
    pts = Q.lm['tail_pts']
    a, b = pts[-2], pts[-1]; d = unit(b - a); ln = np.linalg.norm(b - a)
    r = Q.p['tail']['r'] * H * 0.62
    B.add(tube([a + d * 0.2 * ln, a + d * 0.55 * ln, b + d * 0.01 * H], [r * 1.15, r * 1.35, r * 1.1], 12, mat='Metal', tag='cap').rigid(Q.tail[-1]))
    B.add(tube([b - d * 0.004 * H, b + d * 0.012 * H], [r * 1.45, r * 1.2], 12, mat='Metal', tag='cap').rigid(Q.tail[-1]))


def _lion_scar(B, Q):
    """An old claw scar across the Sultan's left eye: a shallow groove from the brow to the cheek."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    e = lm['eye_L']['c']
    a = e + F.up * 0.55 * s - F.left * 0.12 * s + F.fwd * 0.05 * s; b = e - F.up * 0.6 * s + F.left * 0.12 * s + F.fwd * 0.02 * s
    Q.lm['scar'] = (a, b)

    def groove(P, N):
        _, d = _along(P, [a, b])
        return -0.012 * s * (1 - sstep(0.02 * s, 0.07 * s, d))
    B.detail(groove, tags=['head', 'brow', 'muzzle', 'cheek'])


def _lion_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    q = pc.P - F.o; u = q @ F.up
    headish = pc.tag('head', 'muzzle', 'jaw', 'brow', 'cheek', 'lid')
    # the mane: dark gold, darkest in the hollows and round the face, lighter sun-bleached tips
    mane = pc.tag('mane', 'lock', 'braid')
    pc.put(C['mane'], mane)
    pc.put(C['mane2'], mane * np.clip(pc.noise(14 / H, 21, 2) * 1.6 + 0.2, 0, 1) * 0.6)
    pc.put(C['mane2'], pc.tag('lock') * pc.up(0.2, 0.9) * 0.4)
    pc.put(shade(C['mane'], 0.55), pc.tag('mane') * pc.near(F.o + F.fwd * 0.2 * s, 1.1 * s, 1.7 * s) * 0.7)
    pc.put(shade(C['mane'], 0.7), pc.tag('braid') * 0.6)
    # pale muzzle, chin and eye rims; dark lips and ear backs
    pc.put(C['belly'], pc.tag('muzzle', 'jaw', 'cheek') * sstep(0.0, -0.3 * s, u) * 0.9)
    pc.put(mix(C['belly'], np.array([1, 1, 1]), 0.3), pc.tag('jaw') * 0.7)
    for sd in (1, -1):
        e = lm['eye_' + side(sd)]
        pc.put(C['belly'], headish * pc.near(e['c'] - F.up * 0.25 * s, 0.1 * s, 0.25 * s) * 0.6)
        # dark eye rims and lids (core's liner would use the spec 'detail' colour, the Sultan's gem purple)
        pc.put(shade(C['mane'], 0.35), pc.tag('lid') + headish * pc.near(e['c'], e['r'] * 1.0, e['r'] * 1.5) * 0.9)
    pc.put(shade(C['main'], 0.75), pc.tag('head', 'brow') * sstep(0.3 * s, 0.7 * s, u) * 0.5)
    for sd in (1, -1):
        e = lm['eye_' + side(sd)]['c']
        _, d = _along(pc.P, [e + F.fwd * 0.15 * s - F.left * sd * 0.1 * s, e + F.fwd * 0.55 * s - F.left * sd * 0.28 * s - F.up * 0.25 * s])
        pc.put(shade(C['mane'], 0.5), headish * (1 - sstep(0.035 * s, 0.07 * s, d)) * 0.8)
    pc.put(shade(C['mane'], 0.7), pc.tag('ear') * 0.8)
    # the scar: pale tissue with darker edges
    a, b = pc.lm['scar']
    _, d = _along(pc.P, [a, b])
    pc.put(shade(C['main'], 0.5), headish * (1 - sstep(0.06 * s, 0.1 * s, d)) * 0.7)
    pc.put(mix(C['belly'], np.array([0.8, 0.5, 0.45]), 0.4), headish * (1 - sstep(0.025 * s, 0.05 * s, d)))
    pc.put(C['mane'], pc.tag('tuft'))
    pc.put(C['gold'], pc.tag('bead', 'cap', 'collar'))
    pc.put(C['nose'], pc.tag('nose'))
    pc.put(shade(C['nose'], 0.4), pc.tag('muzzle') * pc.near(lm['nose'], 0.25 * s, 0.35 * s) * 0.5)
    pc.put(C['gem'], pc.tag('gem'))


def _lion_attack(Q):
    """The Sultan rears onto its haunches with a roar, forepaws high and claws out, then crashes down on both paws
    with a biting lunge and settles back."""
    H = Q.H

    def fn(P, t):
        a, s = attack_curve(t)
        land = ramp(t, 0.6, 0.66)
        # the body pitches about the root under its middle: lift it too, so the haunches sink but never sit down
        P.move('root', 0, 0.08 * H * a - 0.18 * H * s, 0.12 * H * a - 0.015 * H * s)
        P.rot('root', x=-20 * a + 7 * s)
        P.rot('spine', x=-5 * a + 2 * s); P.rot('chest', x=-7 * a + 3 * s)
        P.rot('neck1', x=-10 * a + 20 * s); P.rot('neck2', x=-6 * a + 10 * s); P.rot('head', x=-14 * a + 10 * s, y=4 * s)
        for i, tb in enumerate(Q.tail): P.rot(tb, x=14 * a - 10 * s, z=8 * s * wave(t, -0.12 * i, 2))
        for e in ('ear_L', 'ear_R'): P.rot(e, x=30 * a)
        offs = {}
        for k in ('fL', 'fR'):
            sd = 1 if k == 'fL' else -1
            lift = 0.4 * H * a * (1 - land)
            back = 0.05 * H * math.sin(math.pi * (t - 0.72) / 0.28) if t > 0.72 else 0.0   # the paws step back off the ground
            offs[k] = (sd * 0.02 * H * a, -0.14 * H * a - 0.26 * H * s, lift + back)
        QP.stand(P, Q, offs)
    return fn


def _lion_tune(B, Q):
    B.res = B.H / 150          # a finer skin grid: the Warden is seen huge and close
    _clip(B, 'Attack', 1.4, _lion_attack(Q))

    def extra(name, P, t):
        if name == 'Attack':
            a, s = attack_curve(t)
            _set(P, 'jaw', x=34 * a + 26 * pulse(t, 0.6, 0.66, 0.74))     # roaring through the wind-up, a bite on landing
        else:
            _jaw(name, P, t, rest=0.0, bite=30, hit=18)
    _post(B, extra)


CREATURES['sultan_scarabex'] = dict(
    body=dict(withers=0.68, croup=0.64, length=0.84, chest=(0.15, 0.13), belly=(0.15, 0.14), hips=(0.14, 0.16), bottom=0.34, sag=0.0,
              front=0.04, rear=0.09, k=0.07, hump=0.02),
    legs=dict(fh=0.5, hh=0.54, fx=0.12, hx=0.105, fr=(0.13, 0.075, 0.058, 0.064), hr=(0.14, 0.07, 0.05, 0.058), toe=0.13, claws=0.045),
    neck=dict(len=0.2, angle=30, r=(0.17, 0.14)),
    head=merge(BIGCAT, dict(size=0.165, pitch=-4, skull=(1.05, 0.9, 0.88), crown=dict(f=0.3, u=0.25),
                            muzzle=dict(start=0.4, len=0.62, base=0.62, tip=0.55, u0=-0.2, u1=-0.42, squash=(1.1, 0.95)),
                            jaw=dict(start=0.2, len=0.7, base=0.46, tip=0.36, u0=-0.6, u1=-0.8, squash=(1.0, 0.8)),
                            nose=dict(kind='pad', r=0.27),
                            cheeks=dict(r=(0.34, 0.3, 0.3), x=0.3, f=1.0, u=-0.46),
                            eyes=dict(iris='#ffb030', pupil='round', r=0.16, x=0.46, f=0.7, u=0.2, yaw=14, tilt=22, lid=0.36, low=0.16,
                                      liner=0.0, iris_deg=46, brow=dict(r=0.3, lift=0.72, len=1.6, tilt=24)),
                            ears=dict(kind='round', len=0.45, w=0.55, x=0.7, u=0.62, out=45),
                            teeth=dict(fangs=(0.3, 0.08)))),
    tail=dict(kind='tuft', len=0.82, r=0.036, droop=45, curl=65, bones=5),
    fur=dict(amount=0.004, freq=40, flow=(0, 1, -0.4)),
    gait=dict(walk='walk', speed=2.4, stride=0.9, duty=0.6, lift=0.1, run_speed=5.0),
    colors=dict(mane='#7a4814', mane2='#c08a34', gold='#f0b830', gold2='#8a5a14', gem='#8a3ac0', nose='#8a5040', socks='#b07a44',
                hoof='#2a2018'),
    mats=dict(Metal=dict(rough=0.28), Crystal=dict(emit='gem', strength=1.2)),
    features=[_lion_body, _cat_jowls, _lion_face, _lion_mane, _lion_armour, _lion_jewels, _lion_tailcap, _lion_scar],
    paint=_lion_paint,
    tune=_lion_tune,
)


# ==================================================================================================== bog_lurker
def _lurker_eyes(B, Q):
    """Frog eyes: each bulging eyeball sits on a mound on top of the flat head (the mound is built after the eye, so
    the eye's socket is carved again through it)."""
    lm = Q.lm['head']; F = Q.frame
    for sd in (1, -1):
        e = lm['eye_' + side(sd)]
        c, r = e['c'], e['r']
        B.ellipsoid(c - F.up * r * 0.55 + F.left * sd * r * 0.1, (r * 1.25, r * 1.2, r * 0.95), 'head', R=F.M, tag='head', k=r * 0.6)
        B.carve('ball', c, r * 1.03, k=r * 0.25)


def _lurker_skin(B, Q):
    """Warty back, damp smooth belly, moss growing in the hollows (a soft fuzz where the moss patches are painted)."""
    H = Q.H
    top = lambda P, N: sstep(-0.25, 0.45, N[:, 2])
    B.detail(warts(0.011 * H, 9.0 / H, size=0.42, seed=8), tags=['body', 'neck', 'head', 'tail', 'thigh', 'shoulder', 'brow'], where=top)
    B.detail(warts(0.005 * H, 22.0 / H, size=0.4, seed=3), tags=['body', 'neck', 'head', 'tail', 'thigh', 'shoulder', 'leg'], where=top)
    moss = lambda P, N: np.clip(fbm(np.abs(P) * [1, 1, 1], 5.0 / H, 3, 31) * 2.2 - 0.1, 0, 1) * sstep(0.2, 0.7, N[:, 2])
    B.detail(fur(0.006 * H, 70.0 / H, clump=0.3, seed=2), tags=['body', 'neck', 'tail', 'head'], where=moss)
    Q.lm['moss'] = moss


def _lurker_feet(B, Q):
    """Big webbed feet: the toes get round toe pads and the webbing between them."""
    H = Q.H; L = Q.p['legs']
    for lg in Q.legs:
        toe = lg['bones'][-1]
        r3 = np.array(L['fr'] if lg['front'] else L['hr'])[3] * H
        a, b = B.bhead(toe), B.btail(toe)
        ln = np.linalg.norm(b - a); d0 = unit(b - a)
        pc = a + (b - a) * 0.25; pc[2] = max(pc[2], r3 * 0.72)
        tips = []
        for q in (-1.2, -0.4, 0.4, 1.2):
            dd = unit(d0 + V(q * 0.45, 0, 0)); tip = pc + dd * ln * (1.0 - abs(q) * 0.2); tip[2] = r3 * 0.25
            tips.append(tip)
            B.ball(tip + dd * r3 * 0.2 + V(0, 0, r3 * 0.12), r3 * 0.42, [toe], tag='paw', k=r3 * 0.25)
        for i in range(3):
            m = (tips[i] + tips[i + 1]) / 2 * 0.8 + pc * 0.2
            B.limb(pc + V(0, 0, -r3 * 0.25), V(m[0], m[1], r3 * 0.28), r3 * 0.5, r3 * 0.42, [toe], tag='web', k=r3 * 0.3, squash=(1.8, 0.45))


def _lurker_teeth(B, Q):
    """Small pointed teeth lining the whole gape."""
    _teeth(B, Q, 20, 18, 0.1, 0.035)


def _lurker_lilies(B, Q):
    """Three little lily sprouts rooted in the moss on its back: round pads and a half-open pink-white bud."""
    H = Q.H
    rng = np.random.default_rng(12)
    for t, x in ((0.18, 0.1), (0.52, -0.13), (0.82, 0.06)):
        y = Q.y_withers + (Q.y_rump - Q.y_withers) * t
        p = B.surface(V(x * H, y, Q.lm['withers'][2] + 0.3 * H), (0, 0, 1), depth=0.004 * H, span=0.6 * H)
        n = B.normal(p)
        bone = 'chest' if t < 0.35 else ('spine' if t < 0.65 else 'hips')
        e1, e2 = _tangent(n)
        for k in range(3):
            a = rng.uniform(0, 2 * math.pi) + k * 2.1
            d = unit(e1 * math.cos(a) + e2 * math.sin(a) + n * 0.08)
            pad = shell(p + n * 0.004 * H, d, n, rng.uniform(0.09, 0.12) * H, 0.05 * H, cup=-0.08, thick=0.12, n=5, m=5, pointed=0.0, tag='lily')
            pad.vtags = None
            B.add(pad.rigid(bone))
        stem = np.array([p + n * 0.0 * H, p + n * 0.05 * H + e1 * 0.01 * H, p + n * 0.1 * H + e1 * 0.005 * H])
        B.add(tube(stem, [0.008 * H, 0.007 * H, 0.006 * H], 5, tag='lily').rigid(bone))
        tip = stem[-1]
        for k in range(5):
            a = 2 * math.pi * k / 5 + t
            d = unit(n * 1.0 + (e1 * math.cos(a) + e2 * math.sin(a)) * 0.55)
            pt = feather(tip, d, 0.06 * H, 0.034 * H, unit(np.cross(d, np.cross(n, d)) + 1e-6), n=3, tip=0.3, tag='bud')
            B.add(pt.rigid(bone))


def _lurker_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    body = pc.tag('body', 'neck', 'head', 'tail', 'thigh', 'shoulder', 'leg', 'muzzle', 'jaw', 'brow', 'paw', 'web')
    # blotchy darker back, moss patches in the hollows, a pale speckled belly and throat
    pc.put(shade(C['main'], 0.7), body * pc.up(0.3, 0.9) * np.clip(pc.noise(7 / H, 4, 2) + 0.5, 0, 1) * 0.7)
    moss = pc.lm['moss'](pc.P, pc.N)
    pc.put(C['moss'], body * moss)
    pc.put(C['moss2'], body * moss * np.clip(pc.noise(40 / H, 6, 1) * 2, 0, 1) * 0.7)
    belly = body * pc.down(-0.45, 0.2)
    pc.put(C['belly'], belly)
    pc.put(C['speck'], belly * pc.spots(1 / (0.03 * H), size=0.22, soft=0.06, density=0.7, seed=5) * 0.8)
    # yellow-green stripe along each side of the back (a dorsolateral fold)
    pc.put(C['detail'], body * (1 - sstep(0.02 * H, 0.05 * H, np.abs(np.abs(pc.P[:, 0]) - 0.22 * H))) * pc.up(0.1, 0.6) * 0.5)
    # the mouth: a pale lip line and a dark pink inside where the slot opens
    mo = pc.lm['_mouth']
    q = pc.P - F.o; x, f, u = q @ F.left, q @ F.fwd, q @ F.up
    band = 1 - sstep(mo['t'] * s * 0.8, mo['t'] * s * 2.0, np.abs(u - (mo['u1'] + mo['u0']) * 0.5 * s))
    inside = pc.tag('head', 'muzzle', 'jaw') * band * sstep(0.55, 0.85, np.abs(pc.N @ F.up)) * sstep(mo['f1'] * s * 1.02, mo['f1'] * s * 0.8, f)
    pc.put(C['mouth'], inside)
    pc.put(mix(C['belly'], C['detail'], 0.3), pc.tag('jaw', 'muzzle') * band * (1 - sstep(0.55, 0.85, np.abs(pc.N @ F.up))) * 0.6)
    # webs darker and a little translucent-looking, lilies and buds
    pc.put(shade(C['main'], 0.8), pc.tag('web'))
    pc.put(C['lily'], pc.tag('lily'))
    pc.put(mix(C['lily'], C['moss2'], 0.4), pc.tag('lily') * pc.up(0.5, 0.9) * 0.4)
    pc.put(C['bloom'], pc.tag('bud'))


def _lurker_attack(Q):
    """Ambush: it sinks and draws its head back with the mouth gaping, then lunges forward and snaps shut."""
    H = Q.H

    def fn(P, t):
        a, s = attack_curve(t)
        P.move('root', 0, 0.07 * H * a - 0.22 * H * s, -0.04 * H * a + 0.03 * H * s)
        P.rot('root', x=4 * a - 5 * s)
        P.rot('neck1', x=-10 * a + 6 * s); P.rot('head', x=-12 * a + 8 * s)
        for i, tb in enumerate(Q.tail): P.rot(tb, z=6 * a * wave(t, -0.1 * i, 3), x=4 * a)
        offs = {}
        for lg in Q.legs:
            if lg['front']: offs[lg['key']] = (0, -0.16 * H * s, 0.06 * H * math.sin(math.pi * min(1.0, s * 1.2)) * (t < 0.75))
        QP.stand(P, Q, offs)
    return fn


def _lurker_tune(B, Q):
    Q.lm['_mouth'] = _mouth(Q)
    _clip(B, 'Attack', 1.25, _lurker_attack(Q))
    _clip(B, 'Death', 1.2, _sprawl_death(Q))
    _post(B, lambda name, P, t: _jaw(name, P, t, rest=7.0, bite=48, hit=16))


CREATURES['bog_lurker'] = dict(
    body=dict(withers=0.44, croup=0.46, length=0.72, chest=(0.3, 0.15), belly=(0.36, 0.17), hips=(0.3, 0.16), bottom=0.14, sag=0.04,
              front=0.2, rear=0.16, k=0.1),
    legs=dict(fh=0.34, hh=0.36, fx=0.55, hx=0.55, splay=0.3, fr=(0.1, 0.075, 0.04, 0.05), hr=(0.13, 0.085, 0.04, 0.05), foot='claw',
              toe=0.17, claws=0.0),
    neck=dict(len=0.06, angle=8, r=(0.26, 0.24)),
    head=dict(preset='lizard', size=0.3, pitch=2, skull=(1.2, 0.95, 0.5),
              muzzle=dict(start=0.25, len=0.75, base=0.95, tip=0.72, u0=-0.08, u1=-0.14, squash=(1.35, 0.45), k=0.4),
              jaw=dict(start=-0.05, len=1.15, base=0.9, tip=0.7, u0=-0.32, u1=-0.34, squash=(1.35, 0.42), k=0.3, hinge=(-0.35, -0.2)),
              mouth=dict(t=0.1, w=1.35, f0=-0.3),
              eyes=dict(r=0.25, x=0.52, f=0.2, u=0.45, yaw=35, pitch=12, protrude=0.75, lid=0.12, low=0.06, tilt=8, iris='#e8d84a',
                        glow=True, pupil='wide', iris_deg=58, pupil_frac=0.4, brow=None),
              teeth=None),
    tail=dict(kind='thick', len=0.95, r=0.16, droop=6, curl=0, bones=5),
    gait=dict(speed=2.0, stride=0.95, duty=0.42, lift=0.12),
    colors=dict(moss='#5a7a2a', moss2='#8aa848', lily='#3a7a30', bloom='#f4d8e4', speck='#5a5a3a', mouth='#7a2a30',
                nose='#2a3020', socks='#2e3a22', horn='#e8e0c0'),
    mats=dict(Glow=dict(strength=2.4)),
    features=[_lurker_eyes, _lurker_skin, _lurker_feet, _lurker_teeth, _lurker_lilies],
    paint=_lurker_paint,
    tune=_lurker_tune,
)


# ==================================================================================================== shardback_lizard
def _shard_tongue(B, Q):
    """A long forked tongue lying in the mouth on its own bone, so the clips can flick it out."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    mo = _mouth(Q)
    u = mo['u1'] * s
    a = F.p(0, (mo['f1'] - 1.5) * s, u); b = F.p(0, (mo['f1'] - 0.25) * s, u)
    B.bone('tongue', a, b, 'jaw')
    r = mo['t'] * s * 0.35
    pts = [a + (b - a) * k / 5 for k in range(6)]
    parts = [tube(pts, np.linspace(r, r * 0.6, 6), 6, tag='tongue')]
    for sd in (1, -1):
        parts.append(tube([b, b + F.fwd * 0.16 * s + F.left * sd * 0.07 * s, b + F.fwd * 0.34 * s + F.left * sd * 0.12 * s],
                          [r * 0.6, r * 0.4, 0.0], 5, tag='tongue'))
    B.add(merge_parts(parts).rigid('tongue'))
    Q.tongue_len = 1.1 * s


def _shard_spines(B, Q):
    """The double row of pale-blue quartz spines along the back: hexagonal prisms in clusters of two or three, leaning
    out to either side so the pair of rows reads from any angle, biggest over the shoulders and shrinking down the
    neck and the tail (Crystal: they glow faintly). Banded scales on the skin."""
    H = Q.H
    zc = B.bhead('hips')[2]
    i = 0
    for t in (-0.02, 0.1, 0.22, 0.35, 0.49, 0.63, 0.77, 0.9, 1.02):
        size = 0.38 + 0.72 * math.exp(-((t - 0.1) / 0.24) ** 2) - 0.1 * sstep(0.7, 1.0, t)
        y = Q.y_withers + (Q.y_rump - Q.y_withers) * t
        bone = 'chest' if t < 0.35 else ('spine' if t < 0.65 else 'hips')
        for sd in (1, -1):
            th = math.radians(sd * 16); d = V(math.sin(th), 0, math.cos(th))
            p = B.surface(V(0, y + sd * 0.02 * H, zc) + d * 0.05 * H, d, depth=0.012 * H, span=0.5 * H, tags=['body'])
            n = unit(B.normal(p) + V(sd * 0.55, 0.3, 0))
            _crystal_cluster(B, p, n, 0.27 * H * size, 0.045 * H * size, bone, seed=100 + i, back=V(0, 1, 0), lean=0.25,
                             tag='shard', k=2)
            i += 1
    a, b = Q.lm['neck_base'], Q.lm['neck_top']
    for u in (0.25, 0.6, 0.9):
        c = a + (b - a) * u
        for sd in (1, -1):
            d = unit(V(sd * 0.3, 0, 1))
            p = B.surface(c + d * 0.2 * H, d, depth=0.008 * H, span=0.3 * H, tags=['neck'])
            _crystal_cluster(B, p, unit(B.normal(p) + V(sd * 0.4, 0.4, 0)), 0.09 * H * (1 - 0.35 * u), 0.018 * H * (1 - 0.3 * u),
                             'neck1' if u < 0.5 else 'neck2', seed=200 + int(u * 10) + sd, lean=0.4, tag='shard', k=2)
    pts = Q.lm['tail_pts']
    for j in range(1, 6):
        c = pts[j]
        for sd in (1, -1):
            d = unit(V(sd * 0.3, 0, 1))
            p = B.surface(c + d * 0.2 * H, d, depth=0.008 * H, span=0.3 * H, tags=['tail'])
            _crystal_cluster(B, p, unit(B.normal(p) + V(sd * 0.4, 0.5, 0)), 0.09 * H * (1 - 0.14 * j), 0.018 * H * (1 - 0.1 * j),
                             Q.tail[min(j // 2, len(Q.tail) - 1)], seed=300 + j * 2 + sd, lean=0.4, tag='shard', k=1)
    B.detail(scales(0.0035 * H, 40.0 / H, flow=(0, 1, 0)), tags=['body', 'neck', 'tail', 'thigh', 'shoulder', 'leg', 'head', 'muzzle', 'jaw'])


def _shard_paint(pc):
    C, H = pc.C, pc.H
    body = pc.tag('body', 'neck', 'tail', 'thigh', 'shoulder', 'leg', 'head', 'muzzle', 'jaw', 'brow', 'paw')
    # slate bands across the back and tail with rows of pale speckles (the monitor's ocelli) in the light bands
    bands = pc.stripes((0, 1, 0), 1 / (0.13 * H), width=0.45, soft=0.1, warp=0.6, seed=2)
    pc.put(C['band'], body * bands * pc.up(-0.3, 0.4) * 0.85)
    sp = pc.spots(1 / (0.028 * H), size=0.25, soft=0.06, density=0.55, seed=9)
    pc.put(C['speck'], body * (1 - bands) * sp * pc.up(-0.2, 0.4) * 0.55)
    pc.put(C['belly'], body * pc.down(-0.5, 0.15) * 0.9)
    pc.put(shade(C['belly'], 0.8), body * pc.down(-0.5, 0.15) * pc.stripes((0, 1, 0), 1 / (0.02 * H), width=0.2, soft=0.05) * 0.5)
    pc.put(C['tongue'], pc.tag('tongue'))
    pc.put(C['quartz'], pc.tag('shard'))
    pc.put(mix(C['quartz'], np.array([1, 1, 1]), 0.5), pc.tag('shard') * pc.above(pc.H * 0.45, pc.H * 0.62))


def _shard_tune(B, Q):
    _clip(B, 'Attack', 1.25, _sprawl_lunge(Q, 0.16))
    _clip(B, 'Death', 1.2, _sprawl_death(Q))
    F = Q.frame

    def extra(name, P, t):
        _jaw(name, P, t, rest=0.0, bite=38)
        out = 0.0
        if name == 'Idle': out = pulse(t, 0.2, 0.25, 0.32) + pulse(t, 0.36, 0.41, 0.48) + pulse(t, 0.8, 0.85, 0.92)
        elif name == 'Attack': out = pulse(t, 0.1, 0.18, 0.3) + pulse(t, 0.32, 0.4, 0.5)
        if out:
            fwd = P.carry_rot('head', F.M)[:, 1]
            P.move('tongue', *(fwd * Q.tongue_len * out))
    _post(B, extra)


CREATURES['shardback_lizard'] = dict(
    body=dict(withers=0.42, croup=0.4, length=1.0, chest=(0.17, 0.12), belly=(0.2, 0.13), hips=(0.16, 0.12), bottom=0.17, sag=0.02,
              front=0.18, rear=0.14, k=0.08),
    legs=dict(fh=0.32, hh=0.32, fx=0.38, hx=0.4, splay=0.22, fr=(0.07, 0.05, 0.036, 0.032), hr=(0.085, 0.056, 0.035, 0.032), foot='claw',
              toe=0.12, claws=0.055),
    neck=dict(len=0.34, angle=16, r=(0.13, 0.085)),
    head=dict(preset='lizard', size=0.12, pitch=-8, skull=(0.64, 1.0, 0.55),
              muzzle=dict(start=0.3, len=1.45, base=0.46, tip=0.25, u0=-0.08, u1=-0.2, squash=(0.95, 0.75), k=0.45),
              jaw=dict(start=0.0, len=1.6, base=0.42, tip=0.22, u0=-0.34, u1=-0.36, squash=(0.95, 0.5)),
              eyes=dict(r=0.17, x=0.5, f=0.45, u=0.3, yaw=48, lid=0.5, low=0.3, tilt=14, iris='#d8a830', pupil='round',
                        brow=dict(r=0.24, lift=0.7, len=1.4, tilt=16))),
    tail=dict(kind='thick', len=1.55, r=0.12, droop=8, curl=-4, bones=6),
    gait=dict(speed=2.2, stride=1.0, duty=0.52, lift=0.12),
    colors=dict(band='#343c48', speck='#b8c4c4', tongue='#3a3a70', nose='#2a3040', socks='#3a4450', quartz='#6ab8e0'),
    mats=dict(Crystal=dict(emit='accent', strength=0.8)),
    features=[_shard_tongue, _shard_spines],
    paint=_shard_paint,
    tune=_shard_tune,
)


# ==================================================================================================== magma_salamander
def _sala_tail(B, Q):
    """The newt's flat paddle tail: a tall thin keel along the plan's tail, deepest a third of the way out and riding
    high (more fin above than below), kept off the ground."""
    H = Q.H
    pts = Q.lm['tail_pts']; r = Q.p['tail']['r'] * H
    n = len(pts)
    h = lambda u: r * (0.8 + 1.3 * math.sin(math.pi * min(1.0, u * 1.3)) ** 0.8) * (1 - 0.7 * u ** 2)
    for i in range(1, n - 1):
        u0, u1 = i / (n - 1), (i + 1) / (n - 1)
        a, b = pts[i].copy(), pts[i + 1].copy()
        ha, hb = h(u0), h(u1)
        a[2] += ha * 0.35; b[2] += hb * 0.35
        ha = min(ha, a[2] - 0.02 * H); hb = min(hb, b[2] - 0.02 * H)
        B.limb(a, b, ha, hb, Q.tail[min(i // 2, len(Q.tail) - 1)], tag='tail', k=r * 0.4, squash=(0.28, 1.0))


def _sala_gills(B, Q):
    """Feathery external gills: three long stalks each side behind the head, fanned out and fringed on both edges
    with filaments, glowing like embers (Glow), on a bone of their own each side so they can breathe."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    Q.gills = []
    for sd in (1, -1):
        base0 = F.p(sd * 0.8 * s, -0.55 * s, 0.05 * s)
        g = B.bone('gill_' + side(sd), base0, base0 + unit(-F.fwd + F.left * sd * 0.8) * 0.5 * s, 'head')
        Q.gills.append(g)
        parts = []
        for k, (uu, rise, ln) in enumerate(((0.32, 0.9, 1.15), (0.05, 0.35, 1.3), (-0.22, -0.1, 1.1))):
            guess = F.p(sd * 0.85 * s, -0.45 * s, uu * s)
            root = B.surface(guess, F.left * sd, depth=0.06 * s, span=s)
            d = unit(-F.fwd * 1.0 + F.left * sd * 0.6 + F.up * rise)
            stalk = np.array([root + d * ln * s * j / 8 + F.up * 0.12 * s * math.sin(math.pi * j / 8) - F.fwd * 0.1 * s * (j / 8) ** 2
                              for j in range(9)])
            parts.append(tube(stalk, np.linspace(0.13, 0.035, 9) * s, 6, tag='gill'))
            roots, dirs = [], []
            for j in range(1, 9):
                tg = unit(stalk[min(j + 1, 8)] - stalk[j - 1])
                for q in (1, -1):
                    nn = unit(np.cross(tg, d if abs(rise) >= 0.5 else F.up)) * q
                    roots.append(stalk[j]); dirs.append(unit(nn + tg * 0.45))
            parts.append(strands(roots, dirs, 0.38 * s, 0.06 * s, n=3, sides=4, gravity=0, tag='gill', seed=k + (sd > 0) * 7, jitter=0.25))
        gp = merge_parts(parts)
        gp.mat = 'Glow'
        B.add(gp.rigid(g))


def _sala_skin(B, Q):
    """Basalt skin: a faint rocky grain, with the lava cracks sunk in as grooves (the same pattern the painter lights)."""
    H = Q.H
    f = 1 / (0.15 * H)

    def cracks(P):
        f1, f2, _ = voronoi(np.abs(P) * [1, 1, 1] + [0.37, 0, 0], f, 6, jitter=0.85)
        return 1 - sstep(0.02, 0.05, f2 - f1)

    def where(P, N):
        return sstep(0.1, 0.55, N[:, 2])
    Q.lm['cracks'] = lambda P, N: cracks(P) * where(P, N)
    B.detail(lambda P, N: -0.006 * H * cracks(P), tags=['body', 'neck', 'tail', 'head'], where=where)
    B.detail(fur(0.0025 * H, 30.0 / H, clump=0.2, seed=4), tags=['body', 'neck', 'tail', 'head', 'thigh', 'shoulder', 'leg'])


def _sala_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    skin = pc.tag('body', 'neck', 'tail', 'head', 'thigh', 'shoulder', 'leg', 'muzzle', 'jaw', 'brow', 'paw')
    pc.put(C['basalt'], skin * pc.up(0.2, 0.9) * 0.6)
    pc.put(C['belly'], skin * pc.down(-0.5, 0.1) * 0.9)
    # lava cracks: an orange rim round a yellow-hot core, and a warm glow bleeding into the stone beside them
    cr = pc.lm['cracks'](pc.P, pc.N) * pc.tag('body', 'neck', 'tail', 'head')
    pc.put(C['accent'], cr)
    pc.put(C['detail'], skin * sstep(0.6, 0.95, cr))
    # gills: deep red at the root to orange and a yellow-hot tip
    gw = pc.tag('gill')
    b0 = np.where((pc.P[:, 0] >= 0)[:, None], pc.B.bhead('gill_L'), pc.B.bhead('gill_R'))
    u = np.clip(np.linalg.norm(pc.P - b0, axis=1) / (1.1 * s), 0, 1)
    pc.put(mix(C['gill'], C['accent'], sstep(0.15, 0.55, u)), gw)
    pc.put(C['detail'], gw * sstep(0.7, 1.0, u))


def _sala_tune(B, Q):
    B.skin_material('Glow', lambda pc: pc.lm['cracks'](pc.P, pc.N) * pc.tag('body', 'neck', 'tail', 'head'))
    _clip(B, 'Attack', 1.25, _sprawl_lunge(Q, 0.16))
    _clip(B, 'Death', 1.2, _sprawl_death(Q))

    def extra(name, P, t):
        _jaw(name, P, t, rest=0.0, bite=34)
        cyc = {'Idle': 3, 'Walk': 1, 'Run': 1}.get(name)
        for g in Q.gills:
            sd = 1 if g.endswith('_L') else -1
            if cyc: P.rot(g, z=-sd * 8 * wave(t, 0.0, cyc), x=4 * wave(t, 0.25, cyc))
            elif name == 'Attack':
                a, st = attack_curve(t); P.rot(g, z=sd * 18 * a, x=-10 * a)
            elif name == 'Hit': P.rot(g, z=sd * 14 * pulse(t, 0, 0.3, 1))
            elif name == 'Death': P.rot(g, x=20 * ramp(t, 0.3, 1.0))
    _post(B, extra)


CREATURES['magma_salamander'] = dict(
    body=dict(withers=0.44, croup=0.42, length=0.9, chest=(0.22, 0.15), belly=(0.25, 0.155), hips=(0.2, 0.14), bottom=0.15, sag=0.03,
              front=0.18, rear=0.14, k=0.1),
    legs=dict(fh=0.3, hh=0.3, fx=0.4, hx=0.4, splay=0.24, fr=(0.08, 0.065, 0.035, 0.045), hr=(0.1, 0.07, 0.033, 0.045), foot='claw',
              toe=0.11, claws=0.0),
    neck=dict(len=0.08, angle=8, r=(0.22, 0.2)),
    head=dict(preset='lizard', size=0.21, pitch=-2, skull=(1.15, 0.95, 0.58),
              muzzle=dict(start=0.3, len=0.55, base=0.85, tip=0.68, u0=-0.1, u1=-0.18, squash=(1.3, 0.55), k=0.4),
              jaw=dict(start=0.0, len=0.95, base=0.8, tip=0.62, u0=-0.35, u1=-0.36, squash=(1.3, 0.5)),
              mouth=dict(t=0.06, w=1.3, f0=-0.25, corner_u=-0.12),
              eyes=dict(r=0.12, x=0.58, f=0.5, u=0.35, yaw=40, lid=0.2, low=0.15, tilt=0, iris='#ff8a1a', glow=True, pupil='round',
                        brow=dict(r=0.16, lift=0.8, len=1.1, tilt=4))),
    tail=dict(kind='thick', len=1.15, r=0.085, droop=2, curl=0, bones=5),
    gait=dict(speed=2.0, stride=0.9, duty=0.42, lift=0.1),
    colors=dict(basalt='#1a1618', gill='#a01a08', nose='#1a1618', socks='#1e1a1c'),
    mats=dict(Glow=dict(emit='accent', strength=2.8)),
    features=[_sala_tail, _sala_gills, _sala_skin],
    paint=_sala_paint,
    tune=_sala_tune,
)
