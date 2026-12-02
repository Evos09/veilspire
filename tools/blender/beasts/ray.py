"""
Ray body plan (Author: Claude): a floating manta ray. One flat diamond disc (core.Slab) whose wings ripple on two bone
chains per side (leading edge and trailing edge, so the wave runs from front to back as well as out to the tips), curled
cephalic fins, a whip tail, optional glowing back spots and a dangling lantern lure.

Shape 'manta'. Lengths are fractions of the spec height H (the manta is much wider than it is tall: its height is the
body thickness plus the lure stalk).

  d = dict(
    body=dict(span (full width, x H), len (nose -> trailing edge at the middle, x H), thick (about the full thickness
              of the central body, x H), edge (full thickness at the rim, x H), droop (how far the wing tips hang, x H),
              head (half width of the blunt head front, fraction of the half span), sweep (tip position back, -1..1)),
    cephalic=dict(len, r, curl (deg the upright paddle's tip curls in toward the mouth)) or None,
    eyes=dict(r, iris) ,
    tail=dict(len, r, bones, kind='whip', barb (spine length) or 0),
    lure=dict(len, bulb (radius), bend (deg the stalk arcs over), stalk (radius)) or None
                                                           the bulb uses the Crystal material, glowing in `lure_col`
    spots=dict(rows, per_row, r, margin) or None           glowing studs (Glow material, colour 'accent') on the back
    swim=dict(speed (m/s at scale 1), period (s), flap (deg), hover_flap, drop (Death sink, metres)),
    attack='slam' (rear up, then slam down and whip the tail),
    features, paint, colors (lure_col, spot, mouth ...), mats, tune
  )

The Rig Q: Q.H, Q.p, Q.lm ('nose', 'center', 'tail_base', 'tip_L' / '_R', 'head' (eyes), 'outline' (the full polygon),
'lure_bulb'), Q.chains {1: {'front': [..], 'back': [..]}, -1: ...}, Q.tail, Q.mid(P) / Q.thick(P) (the disc's
mid-surface height and half thickness at points P (n, 3)).

Bones: root (non-deform) > body > head > ceph_L / ceph_R, lure1 > lure2; body > wf1_L > wf2_L > wf3_L (leading edge),
body > wb1_L > wb2_L > wb3_L (trailing edge) (and _R); body > tail1..tailN.
Clips: Idle (hover, gentle ripple), Walk (swimming flight: a travelling wave out and back along the wings),
Attack (slam), Hit, Death (flips belly-up and sinks).
"""
import math

import numpy as np

from core import (Beast, Frame, V, attack_curve, ball_part, curve, ease, horn, keyframes, log, make_tail, merge, mix,
                  pulse, ramp, rgb, sd_polygon, shade, shell, side, spec, sstep, stud, tube, unit, wave)

SHAPES = {
    'manta': dict(
        body=dict(span=4.3, len=1.75, thick=0.42, edge=0.03, droop=0.1, head=0.13, sweep=0.2),
        cephalic=dict(len=0.42, r=0.075, curl=70),
        eyes=dict(r=0.05, iris='#c08a20'),
        tail=dict(kind='whip', len=2.0, r=0.04, bones=4, barb=0.0),
        lure=None,
        spots=None,
        swim=dict(speed=2.4, period=1.6, flap=17, hover_flap=8, drop=1.3),
        attack='slam'),
}


class Rig:
    def __init__(self, B, p):
        self.B, self.p, self.H = B, p, B.H
        self.lm = B.lm; self.chains = {}; self.tail = []


def build(cid, d):
    p = merge(SHAPES['manta'], d); p['shape'] = 'manta'
    B = Beast(cid, 'ray')
    for k, v in (p.get('colors') or {}).items(): B.C[k] = rgb(v) if isinstance(v, str) else np.asarray(v, float)
    for k, v in (p.get('mats') or {}).items(): B.mats[k] = merge(B.mats.get(k, {}), v)
    B.res = B.H * 0.02                                  # the disc is wide and flat: a coarser grid keeps it fast
    Q = Rig(B, p)
    disc(B, Q)
    fins(B, Q)
    if p.get('lure'): lure(B, Q)
    if p.get('spots'): spots(B, Q)
    for f in p.get('features') or []: f(B, Q)
    B.painter(base_paint(Q))
    if p.get('paint'): B.painter(p['paint'])
    B.cam.update(azim=-35, elev=32, zoom=1.05)
    clips(B, Q)
    if p.get('tune'): p['tune'](B, Q)
    return B


# ====================================================================== the disc
def outline(p, H):
    b = p['body']
    hs, hl = b['span'] * H / 2, b['len'] * H / 2
    sw = b.get('sweep', 0.2); hw = b.get('head', 0.13)
    half = [(0.0, -1.0), (hw * 0.9, -1.0), (hw * 1.25, -0.96), (0.3, -0.78), (0.55, -0.46), (0.8, -0.1 + sw * 0.4),
            (1.0, sw), (0.9, sw + 0.06), (0.66, sw + 0.1), (0.42, 0.34), (0.24, 0.5), (0.13, 0.66), (0.0, 0.72)]
    pts = [(u * hs, v * hl) for u, v in half]
    right = [(-x, y) for x, y in pts[1:-1]][::-1]
    return np.array(pts + right), hs, hl


def disc(B, Q):
    p, H = Q.p, B.H
    b = p['body']
    poly, hs, hl = outline(p, H)
    tb, te, dr = b['thick'] * H * 0.5, b['edge'] * H * 0.5, b['droop'] * H
    z0 = te + tb * 1.1 + 0.005 * H          # the belly under the centre just touches z = 0

    def thick(P):
        d_in = np.clip(-sd_polygon(P[:, :2], poly), 0, None)
        body = np.exp(-(P[:, 0] / (0.32 * hs)) ** 2 - ((P[:, 1] + 0.05 * hl) / (0.75 * hl)) ** 2)
        wing = np.sqrt(np.clip(d_in / (0.35 * hl), 0, 1))
        return te + tb * 0.35 * wing + tb * body

    def mid(P):
        u = np.abs(P[:, 0]) / hs
        hump = np.exp(-(P[:, 0] / (0.25 * hs)) ** 2 - ((P[:, 1] + 0.2 * hl) / (0.5 * hl)) ** 2)
        return z0 - dr * u ** 1.6 + tb * 0.25 * hump
    Q.mid, Q.thick = mid, thick
    Q.lm.update(nose=np.array([0, -hl, z0]), center=np.array([0, -0.05 * hl, z0]), tail_base=np.array([0, 0.7 * hl, z0]),
                outline=poly, hs=hs, hl=hl, z0=z0)
    # skeleton
    B.bone('root', (0, 0, z0), (0, -0.2 * H, z0), deform=False)
    B.bone('body', (0, 0.4 * hl, z0), (0, -0.45 * hl, z0), 'root')
    B.bone('head', B.btail('body'), (0, -hl * 0.98, z0), 'body')
    chains = {}
    for s in (1, -1):
        sd = side(s)
        fr = [(0.16, -0.62), (0.42, -0.5), (0.7, -0.22), (0.98, b['sweep'] * 0.95)]
        bk = [(0.16, 0.36), (0.38, 0.33), (0.6, 0.3), (0.84, b['sweep'] + 0.05)]
        names = {'front': [], 'back': []}
        for key, pts in (('front', fr), ('back', bk)):
            P3 = [np.array([s * u * hs, v * hl, 0.0]) for u, v in pts]
            for q in P3: q[2] = mid(q.reshape(1, 3))[0]
            parent = 'body'
            for i in range(3):
                nm = B.bone(f"w{'f' if key == 'front' else 'b'}{i + 1}_{sd}", P3[i], P3[i + 1], parent)
                names[key].append(nm); parent = nm
        chains[s] = names
        tipq = np.array([s * hs, b['sweep'] * hl, 0.0]); tipq[2] = mid(tipq.reshape(1, 3))[0]
        Q.lm['tip_' + sd] = tipq
    Q.chains = chains
    allb = ['body', 'head'] + [n for s in (1, -1) for k in ('front', 'back') for n in chains[s][k]]
    zr = (0.0 - 0.05 * H, z0 + tb * 2)
    B.slab(poly, thick, mid, zr, allb, tag='disc', k=0.03 * H, round_=0.004 * H)
    # a soft head bulge and the mouth slot at the blunt front
    B.ellipsoid((0, -0.78 * hl, z0 + tb * 0.1), (hs * b['head'] * 1.2, 0.22 * hl, tb * 0.8), ['head'], tag='disc', k=0.04 * H)
    B.carve('ellipsoid', (0, -hl * 1.0, z0 - tb * 0.15), (hs * b['head'] * 0.85, 0.05 * hl, tb * 0.28), k=0.01 * H)
    Q.lm['mouth'] = np.array([0, -hl * 0.96, z0 - tb * 0.15])
    # tail
    t = p['tail']
    Q.tail, pts = make_tail(B, Q.lm['tail_base'] + np.array([0, -0.04 * hl, 0]), (0, 1, 0.02), t['len'] * H, t['r'] * H, t.get('kind', 'whip'),
                            t.get('bones', 4), 'body', k0=t['r'] * H * 2.5)
    Q.lm['tail_pts'] = pts
    if t.get('barb'):
        base = pts[1]
        B.add(horn(base + np.array([0, 0, t['r'] * H * 0.6]), (0, 1, 0.35), t['barb'] * H, t['r'] * H * 0.5, n=5, sides=5, tag='barb',
                   mat='Gloss').rigid(Q.tail[0]))


def fins(B, Q):
    """Cephalic fins (flat lobes flanking the mouth, rolled under at their tips) and the eyes just behind them."""
    p, H = Q.p, B.H
    hs, hl, z0 = Q.lm['hs'], Q.lm['hl'], Q.lm['z0']
    b = p['body']; c = p.get('cephalic')
    for s in (1, -1):
        sd = side(s)
        base = np.array([s * hs * b['head'] * 1.0, -hl * 0.93, z0 - 0.01 * H])
        if c:
            L = c['len'] * H
            nm = B.bone(f'ceph_{sd}', base, base + np.array([s * 0.1 * L, -L * 0.6, -0.1 * L]), 'head')
            # a flat upright paddle reaching forward and a little down, its tip curling in toward the mouth
            B.add(horn(base + np.array([0, 0.03 * H, 0]), (s * 0.18, -1, -0.22), L, c['r'] * H, bend_axis=(0, 0, s),
                       bend=-c.get('curl', 70), n=12, sides=10, tip=0.4, tag='cephalic', mat='Skin', flat=0.4).rigid(nm))
        e = p.get('eyes')
        if e:
            ec = np.array([s * hs * b['head'] * 1.2, -hl * 0.82, z0 + 0.01 * H])
            look = unit(np.array([s * 1.0, -0.4, 0.2]))
            ec = B.surface(ec, look, depth=e['r'] * H * 0.45, span=0.3 * H)
            B.lm['eye_' + sd] = B.eye(ec, e['r'] * H, look, rgb(e['iris']), bone='head', lid=0.32, low=0.2, tilt=10, side_sign=s,
                                      iris_deg=48)
    B.lm['head'] = dict(frame=Frame(np.array([0, -hl * 0.8, z0]), (0, -1, 0)), size=hs * b['head'],
                        eye_L=B.lm.get('eye_L'), eye_R=B.lm.get('eye_R'))


def lure(B, Q):
    """A slender stalk rising from the head that arcs forward and over (an angler's rod) to a glowing bulb (Crystal
    material) in a little frilled cup."""
    p, H = Q.p, B.H
    L = p['lure']
    z0, hl = Q.lm['z0'], Q.lm['hl']
    base = B.surface(np.array([0, -0.66 * hl, z0]), (0, 0, 1), depth=0.01 * H, span=0.5 * H)
    ln = L['len'] * H
    pts = curve(base, (0, 0.25, 1), ln, 14, bend_axis=(1, 0, 0), bend=L.get('bend', 170))
    half = len(pts) // 2
    B.bone('lure1', pts[0], pts[half], 'head'); B.bone('lure2', pts[half], pts[-1], 'lure1')
    r = L.get('stalk', 0.018) * H
    rad = r * (1.7 - 0.9 * np.linspace(0, 1, len(pts)) ** 0.7)
    B.add(tube(pts, rad, 7, tag='lure').follow(['head', 'lure1', 'lure2'], falloff=8))
    tip = pts[-1]; d = unit(pts[-1] - pts[-2])
    br = L['bulb'] * H
    c = tip + d * br * 0.85
    bulb = ball_part(c, br, 14, 10, scale=(1, 1, 1.12), mat='Crystal', tag='bulb')
    bulb.ao = False
    B.add(bulb.rigid('lure2'))
    # the frilled cup the bulb hangs from
    for k in range(6):
        ang = 2 * math.pi * k / 6
        side_ = unit(np.cross(d, [1.0, 0, 0])) * math.cos(ang) + np.array([1.0, 0, 0]) * math.sin(ang)
        B.add(shell(tip + side_ * br * 0.25, unit(d * 0.6 + side_), -side_, br * 0.8, br * 0.5, cup=0.5, thick=0.2, n=4, m=4,
                    pointed=0.7, tag='lure', inner_tag='lure').rigid('lure2'))
    Q.lm['lure_bulb'] = c


def spots(B, Q):
    """Rows of glowing studs on the back, following the wings' sweep (Glow material, colour 'spot' / accent)."""
    p, H = Q.p, B.H
    sp = p['spots']
    hs, hl = Q.lm['hs'], Q.lm['hl']; poly = Q.lm['outline']
    rng = np.random.default_rng(sp.get('seed', 3))
    rows = sp.get('rows', 4); per = sp.get('per_row', 7); r = sp['r'] * H
    pts = []
    for i in range(rows):
        v = -0.55 + i * 0.22
        for j in range(per):
            u = 0.12 + 0.8 * j / (per - 1)
            q = np.array([u * hs, (v + 0.45 * u * u) * hl + rng.normal(0, 0.02) * hl])
            if -sd_polygon(q.reshape(1, 2), poly)[0] < sp.get('margin', 0.12) * hs: continue
            for s in (1, -1): pts.append(np.array([s * q[0], q[1]]))
    for i in range(3):  # a line down the spine
        pts.append(np.array([0.0, (-0.35 + i * 0.25) * hl]))
    for q in pts:
        top = B.surface(np.array([q[0], q[1], Q.lm['z0']]), (0, 0, 1), depth=-0.002 * H, span=0.5 * H)
        n = B.normal(top)
        size = r * (0.8 + 0.4 * rng.random()) * (1 - 0.35 * abs(q[0]) / hs)
        bones = [Q.chains[1 if q[0] >= 0 else -1][k][j] for k in ('front', 'back') for j in range(3)] + ['body']
        st = stud(top, n, size, 0.3, seg=8, tag='spot')
        st.ao = False
        B.add(st.follow(bones, falloff=6))


# ====================================================================== colour
def base_paint(Q):
    H = Q.H

    def fn(pc):
        C = pc.C
        main, belly = C['main'], C['belly']
        pc.fill(main)
        under = pc.down(-0.3, 0.2)
        pc.put(belly, under * pc.tag('disc', 'tail'))
        # darker rim along the wing edges and a pale chevron on the shoulders (manta "shoulder patches")
        hs, hl = Q.lm['hs'], Q.lm['hl']
        edge = 1 - sstep(0.0, 0.12 * hs, np.clip(-sd_polygon(pc.P[:, :2], Q.lm['outline']), 0, None))
        pc.put(shade(main, 0.6), edge * (1 - under) * 0.7)
        chev = np.exp(-((np.abs(pc.P[:, 0]) - 0.28 * hs) / (0.12 * hs)) ** 2 - ((pc.P[:, 1] - (-0.35 * hl + 0.5 * np.abs(pc.P[:, 0]))) / (0.12 * hl)) ** 2)
        pc.put(mix(main, belly, 0.45), chev * (1 - under) * 0.8)
        pc.put(shade(main, 0.7), pc.tag('cephalic'))
        pc.put(mix(belly, main, 0.5), pc.tag('cephalic') * pc.down(-0.2, 0.3))
        pc.put(shade(main, 0.5), pc.near(Q.lm['mouth'], 0.02 * H, 0.08 * H))
        # gill slits on the underside
        for s in (1, -1):
            for i in range(5):
                c = np.array([s * (0.1 * hs + 0.012 * hs * i), (-0.42 + 0.06 * i) * hl, pc.P[:, 2].min()])
                d = np.abs((pc.P[:, 1] - c[1])) < 0.008 * hl * 3
                pc.put(shade(belly, 0.55), d * (np.abs(np.abs(pc.P[:, 0]) - 0.12 * hs) < 0.05 * hs) * under * 0.8)
        pc.put(C.get('spot', C['accent']), pc.tag('spot'))
        pc.put(C.get('lure_col', C['detail']), pc.tag('bulb'))
        pc.put(shade(main, 0.8), pc.tag('lure'))
        pc.put(shade(main, 0.5), pc.tag('lid'))
        n = pc.noise(12 / H, 7, 3)
        pc.col = pc.col * (1 + 0.08 * n[:, None])
    return fn


# ====================================================================== animation
def clips(B, Q):
    p, H = Q.p, B.H
    sw = p['swim']
    T = sw['period']; frames = int(round(T * 30)); T = frames / 30
    B.meta.update(walk_speed=sw['speed'], walk_stride=sw['speed'] * T, flying=1)
    tails = Q.tail
    ch = Q.chains

    def ripple(P, t, amp, cycles=1, lift=0.0):
        """The wing wave: each bone out along the span lags the one before it, the trailing edge lags the leading
        edge, so the wave runs out to the tips and back across the wing."""
        for s in (1, -1):
            for key, extra in (('front', 0.0), ('back', 0.12)):
                for i, nm in enumerate(ch[s][key]):
                    a = amp * (0.7 + 0.25 * i) * wave(t, -0.09 * i - extra, cycles) + lift * (1 if i == 0 else 0.3)
                    P.rot(nm, x=a, z=(2.5 * i * wave(t, -0.09 * i - extra - 0.25, cycles)) * s)
        return wave(t, 0.0, cycles)

    def tail_wave(P, t, amp, cycles=1):
        for i, tb in enumerate(tails):
            P.rot(tb, z=amp * (0.6 + 0.4 * i) * wave(t, -0.15 * (i + 1), cycles), x=amp * 0.4 * wave(t, -0.12 * (i + 1), cycles * 2))

    def lure_swing(P, t, amp, cycles=1):
        P.rot('lure1', x=amp * 0.5 * wave(t, 0.1, cycles), z=amp * 0.3 * wave(t, 0.3, cycles))
        P.rot('lure2', x=amp * wave(t, -0.1, cycles), z=amp * 0.6 * wave(t, 0.1, cycles))

    def ceph(P, t, curl):
        for s in (1, -1): P.rot(f'ceph_{side(s)}', x=curl, z=s * 4 * wave(t, 0.2, 2))

    def idle(P, t):
        w = ripple(P, t, p['swim']['hover_flap'], 2)
        P.move('root', 0, 0, -0.035 * H * wave(t, 0.1, 2) + 0.02 * H * wave(t, 0.0, 1))   # rises as the wings beat down
        P.rot('root', x=2 * wave(t, 0.2, 2), y=2 * wave(t, 0.0, 1))
        tail_wave(P, t, 6, 1)
        lure_swing(P, t, 10, 2)
        ceph(P, t, 6 * wave(t, 0.0, 1))

    def walk(P, t):
        w = ripple(P, t, p['swim']['flap'], 1)
        P.move('root', 0, 0, -0.06 * H * wave(t, 0.1))
        P.rot('root', x=4 * wave(t, 0.15))
        tail_wave(P, t, 9, 1)
        lure_swing(P, t, 14, 1)
        ceph(P, t, -8)

    def attack(P, t):
        a, s_ = attack_curve(t)
        # rear up with the wings raised, then drive the whole disc down and forward, the tail cracking over
        P.rot('root', x=-24 * a + 22 * s_)
        P.move('root', 0, 0.12 * H * a - 0.45 * H * s_, 0.25 * H * a - 0.2 * H * s_)
        for s in (1, -1):
            for key in ('front', 'back'):
                for i, nm in enumerate(ch[s][key]):
                    P.rot(nm, x=(18 + 8 * i) * a - (22 + 10 * i) * s_ * (1 if key == 'front' else 1.2))
        for i, tb in enumerate(tails): P.rot(tb, x=-(10 + 6 * i) * a + (18 + 10 * i) * s_)
        lure_swing(P, t, 20 * (a + s_), 2)
        ceph(P, t, -20 * a + 25 * s_)

    def hit(P, t):
        k = pulse(t, 0.0, 0.25, 1.0)
        P.rot('root', x=-10 * k, y=8 * k)
        P.move('root', 0, 0.1 * H * k, 0.05 * H * k)
        for s in (1, -1):
            for key in ('front', 'back'):
                for i, nm in enumerate(ch[s][key]): P.rot(nm, x=(12 + 6 * i) * k)
        for i, tb in enumerate(tails): P.rot(tb, x=-15 * k)
        lure_swing(P, t, 25 * k, 1)

    drop = sw.get('drop', 1.3)

    def death(P, t):
        fl = pulse(t, 0.0, 0.12, 0.3)
        fall = ramp(t, 0.1, 0.9)
        P.rot('root', y=160 * ease(ramp(t, 0.15, 0.8)), x=-12 * fl)
        P.move('root', 0, 0, -(drop / B.scale) * fall ** 1.5 + Q.lm['z0'] * 0.3 * fall)
        for s in (1, -1):
            for key in ('front', 'back'):
                for i, nm in enumerate(ch[s][key]): P.rot(nm, x=(15 * fl) - (6 + 4 * i) * fall)
        for i, tb in enumerate(tails): P.rot(tb, z=(8 + 5 * i) * fall, x=-5 * fall)
        lure_swing(P, t, 30 * fall, 1)
        ceph(P, t, 20 * fall)

    B.clip('Idle', 3.0, idle)
    B.clip('Walk', T, walk)
    B.clip('Attack', 1.3, attack, loop=False)
    B.clip('Hit', 0.4, hit, loop=False)
    B.clip('Death', 1.2, death, loop=False)
