"""
Glider body plan (Author: Claude): a small four-legged beast with gliding membranes (patagia) stretched between its
fore and hind limbs, that floats and drifts through the air. The rest pose is the glide: body level, limbs splayed out
sideways holding the membranes taut, head up, the long tail curled up behind in a question mark; the lowest point
(the belly) sits on z = 0 (the game places the model at its floating height).

Shape 'glider' (flying squirrel, sugar glider, colugo, the spark lemur). Lengths are fractions of the spec height H;
the curled tail usually sets the overall height, so tail.len / tail.curl decide how big the body comes out.

  d = dict(
    body=dict(len (shoulder joint -> hip joint), z (spine height at rest), chest=(w, d), belly=(w, d), hips=(w, d)
              (half width / half depth of the three torso masses), k (blend radius)),
    legs=dict(fspan / hspan (half span to the finger / toe tips), fr=(upper, fore, wrist) / hr=(thigh, shin, ankle)
              radii, fingers (length of the long gripping fingers), toes, claws (claw length, 0 = none)),
    membrane=dict(thick (half thickness), sag (how far the free edge between wrist and ankle bows in toward the body),
                  billow (how far the taut membrane bulges up), tail_web (0..1: a small web from the ankles to the tail
                  base, colugo-style)),
    neck=dict(len, r=(base, top), angle (deg above horizontal)),
    head=dict(preset (core.HEADS key, default 'lemur'), size (cranium radius), pitch, + any core.HEAD_BASE override),
    tail=dict(len, r (base radius), taper (0..1 thinner at the tip), bones (3..8), rise (deg the root points up from
              straight back), curl (deg the tail turns in total; 180+ curls it over into a question mark), bushy (fur
              relief), rings (number of dark / light band pairs; 0 = none), glow (the light bands use the Glow
              material: 0 / 1)),
    sparks=dict(n, len, r) or None      jagged glowing bolts crackling off the tail's light bands (Glow material)
    mask=0..1                           dark 'bandit' mask round the eyes (colour 'detail')
    fur=dict(amount, freq) or None,
    drift=dict(speed (m/s at scale 1), period (s per Walk stroke), stroke (deg of limb paddle), hover (deg in Idle),
               drop (metres the Death fall sinks)),
    attack='spark' (rear up with the membranes spread and the tail cocked over the head, then lunge and whip it down,
                    claws raking) | 'rake' (a lunge with the claws only),
    features=[fn(B, Q)], paint=fn(pc), colors=dict(...), mats=dict(...), tune=fn(B, Q)   (as in the other plans)
  )

The Rig Q: Q.H, Q.p, Q.lm ('head' (core.head), 'neck_base', 'neck_top', 'rump', 'wrist_L' / '_R', 'ankle_L' / '_R',
'tail_pts' (the rest tail polyline), 'membrane_L' / '_R' (outline polygons, XY)), Q.frame (head core.Frame), Q.legs
(dicts: side, front, bones, pts), Q.tail (bone names).

Bones: root (non-deform, body centre) > hips > tail1..tailN, h_upper_L > h_lower_L > h_foot_L; root > spine > chest >
neck > head > jaw, ear_L / ear_R; chest > f_upper_L > f_lower_L > f_hand_L (and _R). Clips: Idle (hover: slow bob,
the membranes breathing), Walk (drift: a slow paddle of all four limbs, the membranes billowing, spine flex, tail as a
rudder), Attack, Hit, Death (the membranes collapse, it rolls over and sinks `drift.drop` metres).
"""
import math

import numpy as np

from core import (Beast, Frame, V, attack_curve, ease, fur, head, horn, log, merge, mix, pulse, ramp, rgb, sd_polygon,
                  shade, side, spec, sstep, strands, tube, unit, wave)

SHAPES = {
    'glider': dict(
        body=dict(len=0.4, z=0.1, chest=(0.08, 0.08), belly=(0.085, 0.085), hips=(0.08, 0.078), k=0.04),
        legs=dict(fspan=0.42, hspan=0.39, fr=(0.034, 0.024, 0.017), hr=(0.045, 0.03, 0.019), fingers=0.07, toes=0.07,
                  claws=0.014),
        membrane=dict(thick=0.011, sag=0.1, billow=0.022, tail_web=0.0),
        neck=dict(len=0.09, r=(0.065, 0.058), angle=46),
        head=dict(preset='lemur', size=0.125, pitch=-4),
        tail=dict(len=1.25, r=0.034, taper=0.35, bones=6, rise=24, curl=255, bushy=1, rings=7, glow=0),
        sparks=None,
        mask=0.0,
        fur=dict(amount=0.004, freq=42),
        drift=dict(speed=1.6, period=1.2, stroke=16, hover=5, drop=1.5),
        attack='rake'),
}


class Rig:
    def __init__(self, B, p):
        self.B, self.p, self.H = B, p, B.H
        self.lm = B.lm; self.legs = []; self.tail = []; self.frame = None


def build(cid, d):
    p = merge(SHAPES['glider'], d); p['shape'] = 'glider'
    B = Beast(cid, 'glider')
    for k, v in (p.get('colors') or {}).items(): B.C[k] = rgb(v) if isinstance(v, str) else np.asarray(v, float)
    for k, v in (p.get('mats') or {}).items(): B.mats[k] = merge(B.mats.get(k, {}), v)
    B.res = B.H / 150                       # the membranes are thin: a finer grid keeps them whole
    Q = Rig(B, p)
    skeleton(B, Q)
    body(B, Q)
    limbs(B, Q)
    membranes(B, Q)
    make_head(B, Q)
    tail(B, Q)
    if p.get('sparks'): sparks(B, Q)
    for f in p.get('features') or []: f(B, Q)
    B.painter(base_paint(Q))
    if p.get('paint'): B.painter(p['paint'])
    t = p['tail']
    if t.get('rings') and t.get('glow'):
        B.skin_material('Glow', lambda pc: pc.tag('tail') * ring_bands(pc, Q)[1])
    B.cam.update(azim=-35, elev=24, zoom=1.0)
    clips(B, Q)
    if p.get('tune'): p['tune'](B, Q)
    return B


# ====================================================================== skeleton
def skeleton(B, Q):
    p, H = Q.p, B.H
    b, L, n = p['body'], p['legs'], p['neck']
    zb = b['z'] * H; ys, yh = -b['len'] / 2 * H, b['len'] / 2 * H
    B.bone('root', (0, 0, zb), (0, -0.15 * H, zb), deform=False)
    B.bone('hips', (0, 0, zb), (0, yh + 0.07 * H, zb - 0.004 * H), 'root')
    B.bone('spine', (0, 0, zb), (0, ys * 0.45, zb + 0.004 * H), 'root')
    nb = np.array([0, ys - 0.05 * H, zb + 0.018 * H])
    B.bone('chest', B.btail('spine'), nb, 'spine')
    a = math.radians(n['angle'])
    nt = nb + np.array([0, -math.cos(a), math.sin(a)]) * n['len'] * H
    B.bone('neck', nb, nt, 'chest')
    Q.lm.update(neck_base=nb, neck_top=nt, rump=np.array([0, yh + 0.07 * H, zb]))
    fs, hs = L['fspan'] * H, L['hspan'] * H
    for s in (1, -1):
        sd = side(s)
        # forelimb splayed out and a little forward: shoulder, elbow, wrist, finger tips
        S = np.array([s * 0.05 * H, ys - 0.01 * H, zb + 0.01 * H]); E = np.array([s * 0.2 * H, ys - 0.065 * H, zb])
        W = np.array([s * (fs - 0.075 * H), ys - 0.105 * H, zb - 0.01 * H]); T = np.array([s * fs, ys - 0.135 * H, zb - 0.012 * H])
        names = [f'f_upper_{sd}', f'f_lower_{sd}', f'f_hand_{sd}']
        for nm, a_, b_, par in zip(names, (S, E, W), (E, W, T), ('chest', names[0], names[1])): B.bone(nm, a_, b_, par)
        Q.legs.append(dict(side=s, front=True, bones=names, pts=[S, E, W, T]))
        # hind limb splayed out and back: hip, knee, ankle, toe tips
        Hp = np.array([s * 0.05 * H, yh, zb - 0.004 * H]); K = np.array([s * 0.19 * H, yh + 0.05 * H, zb - 0.01 * H])
        A = np.array([s * (hs - 0.065 * H), yh + 0.125 * H, zb - 0.016 * H]); Tt = np.array([s * hs, yh + 0.175 * H, zb - 0.02 * H])
        names = [f'h_upper_{sd}', f'h_lower_{sd}', f'h_foot_{sd}']
        for nm, a_, b_, par in zip(names, (Hp, K, A), (K, A, Tt), ('hips', names[0], names[1])): B.bone(nm, a_, b_, par)
        Q.legs.append(dict(side=s, front=False, bones=names, pts=[Hp, K, A, Tt]))
        Q.lm['wrist_' + sd] = W; Q.lm['ankle_' + sd] = A


# ====================================================================== body, limbs, membranes
def body(B, Q):
    p, H = Q.p, B.H
    b = p['body']
    zb = b['z'] * H; ys, yh = -b['len'] / 2 * H, b['len'] / 2 * H; k = b['k'] * H
    cw, cd = np.array(b['chest']) * H; bw, bd = np.array(b['belly']) * H; hw, hd = np.array(b['hips']) * H
    # slender torso: chest, waist, haunches - smooth-unioned into one body
    B.ellipsoid((0, ys + 0.005 * H, zb + 0.004 * H), (cw, 0.12 * H, cd), ['chest', 'spine'], tag='body', k=k)
    B.ellipsoid((0, 0.0, zb - 0.004 * H), (bw, 0.16 * H, bd), ['spine', 'hips'], tag='body', k=k)
    B.ellipsoid((0, yh - 0.01 * H, zb), (hw, 0.12 * H, hd), ['hips'], tag='body', k=k)
    n = p['neck']
    B.limb(Q.lm['neck_base'] + np.array([0, 0.03 * H, -0.02 * H]), Q.lm['neck_top'], n['r'][0] * H, n['r'][1] * H, ['chest', 'neck'],
           tag='neck', k=k * 0.8)
    if p.get('fur'):
        f = p['fur']; B.detail(fur(f['amount'] * H, f['freq'] / H, flow=(0, 1, -0.2)), tags=['body', 'neck', 'thigh', 'shoulder'])


def limbs(B, Q):
    p, H = Q.p, B.H
    L = p['legs']
    for lg in Q.legs:
        s = lg['side']; a, b, c, tip = lg['pts']; up, lo, hd = lg['bones']
        r = np.array(L['fr'] if lg['front'] else L['hr']) * H
        big = 'shoulder' if lg['front'] else 'thigh'
        # the upper limb swells into a shoulder / haunch muscle blended into the flank
        B.limb(a + np.array([-s * 0.02 * H, 0, 0]), b, r[0] * 1.15, r[1] * 1.05, [up], tag=big, k=r[0] * 0.9)
        B.limb(b, c, r[1], r[2], [lo], tag='leg', k=r[1] * 0.5)
        # hand / foot: a small palm and long slender gripping digits fanned toward the tip, each with a claw
        ln = (L['fingers'] if lg['front'] else L['toes']) * H
        d0 = unit(tip - c)
        palm = c + d0 * ln * 0.25
        B.ellipsoid(palm, (r[2] * 1.3, r[2] * 1.2, r[2] * 0.8), [hd], R=_look(d0), tag='paw', k=r[2] * 0.6)
        for i, q in enumerate((-1.5, -0.5, 0.5, 1.5)):
            dd = unit(d0 + unit(np.cross(d0, [0, 0, 1.0])) * q * 0.28 * s)
            e = palm + dd * ln * (1.0 - 0.12 * abs(q))
            B.limb(palm, e, r[2] * 0.42, r[2] * 0.3, [hd], tag='paw', k=r[2] * 0.3)
            if L.get('claws'):
                B.add(horn(e + dd * r[2] * 0.2, dd - np.array([0, 0, 0.5]), L['claws'] * H, r[2] * 0.22, bend_axis=unit(np.cross(dd, [0, 0, 1])),
                           bend=-45, n=4, sides=5, tag='claw', mat='Gloss').rigid(hd))


def _look(fwd):
    """3x3 whose columns are (side, fwd, up) for an ellipsoid lying along fwd."""
    y = unit(fwd); z = np.array([0, 0, 1.0]); z = unit(z - y * (z @ y)); x = np.cross(y, z)
    return np.stack([x, y, z], 1)


def outline(Q, s):
    """The membrane polygon (XY) on side s: along the forelimb, the free edge bowing in from the wrist to the ankle,
    back along the hind limb, and closed inside the body."""
    p, H = Q.p, Q.H
    M = p['membrane']
    fr, hr = [lg for lg in Q.legs if lg['side'] == s and lg['front']][0], [lg for lg in Q.legs if lg['side'] == s and not lg['front']][0]
    S, E, W, T = [q[:2] for q in fr['pts']]; Hp, K, A, Tt = [q[:2] for q in hr['pts']]
    pts = [np.array([s * 0.015 * H, S[1] + 0.02 * H]), S + [0, -0.012 * H], E + [0, -0.014 * H], W + [0, -0.012 * H],
           W + (T - W) * 0.35]
    wa = W + (T - W) * 0.35; an = A + (Tt - A) * 0.3
    for v in np.linspace(0.1, 0.9, 7):   # the free edge: a catenary bowing in toward the body
        q = wa + (an - wa) * v
        q = q + np.array([-s, 0]) * M['sag'] * H * math.sin(math.pi * v) ** 0.85
        pts.append(q)
    pts += [an, A + [0, 0.012 * H], K + [0, 0.014 * H], Hp + [0, 0.012 * H]]
    if M.get('tail_web'):
        rp = Q.lm['rump'][:2]
        pts.append(rp + (A - rp) * (1 - M['tail_web']) + [0, 0.05 * H * M['tail_web']])
    pts.append(np.array([s * 0.015 * H, Hp[1]]))
    return np.array(pts)


def membranes(B, Q):
    """One thin slab per side, smooth-unioned with the flank and limbs so skin, limbs and membrane are one surface.
    Its skin weights split between the limb bones along its edges and the spine, so it stretches with the limbs."""
    p, H = Q.p, B.H
    M = p['membrane']; zb = p['body']['z'] * H
    te = M['thick'] * H
    for s in (1, -1):
        poly = outline(Q, s)
        Q.lm['membrane_' + side(s)] = poly
        xs = np.abs(poly[:, 0]).max(); ymid = poly[:, 1].mean()

        def thick(P, xs=xs):
            return te * (1 + 1.2 * np.exp(-(P[:, 0] / (0.08 * H)) ** 2))

        def mid(P, xs=xs, ymid=ymid):
            u = np.clip((np.abs(P[:, 0]) - 0.05 * H) / (xs - 0.05 * H), 0, 1)
            bulge = np.sin(np.pi * u) * np.exp(-((P[:, 1] - ymid) / (0.22 * H)) ** 2)
            return zb - 0.01 * H - 0.012 * H * u + M['billow'] * H * bulge
        bones = ['spine', 'chest', 'hips'] + [b for lg in Q.legs if lg['side'] == s for b in lg['bones']]
        B.slab(poly, thick, mid, (zb - 0.06 * H, zb + 0.06 * H), bones, tag='membrane', k=0.018 * H, round_=te * 0.8)


# ====================================================================== head + tail
def make_head(B, Q):
    p, H = Q.p, B.H
    hd = dict(p['head'])
    preset = hd.pop('preset'); size = hd.pop('size') * H; pitch = hd.pop('pitch', 0)
    nt = Q.lm['neck_top']
    a = math.radians(pitch)
    fwd = np.array([0, -math.cos(a), math.sin(a)])
    c = nt + fwd * size * 0.5 + np.array([0, 0, size * 0.3])
    F = Frame(c, fwd, (0, 0, 1))
    B.bone('head', nt, c + fwd * size * 1.2, 'neck')
    lm = head(B, F, preset, size=size, **hd)
    Q.frame = F
    return lm


def tail_curve(Q, n=33):
    """The rest tail: from the rump straight back and a little up, turning `curl` degrees about the creature's left
    axis with the bend tightening toward the tip (a spiral / question mark)."""
    p, H = Q.p, Q.H
    t = p['tail']
    L = t['len'] * H
    u = np.linspace(0, 1, n)
    ang = np.radians(t.get('rise', 20) + t.get('curl', 240) * u ** 1.8)
    d = np.stack([np.zeros(n), np.cos(ang), np.sin(ang)], 1)
    pts = [Q.lm['rump'] + np.array([0, -0.03 * H, 0.005 * H])]
    for i in range(1, n): pts.append(pts[-1] + (d[i - 1] + d[i]) * 0.5 * L / (n - 1))
    return np.array(pts)


def tail(B, Q):
    p, H = Q.p, B.H
    t = p['tail']
    if not t or not t.get('len'): return
    pts = tail_curve(Q)
    n = len(pts); nb = t.get('bones', 6)
    idx = np.linspace(0, n - 1, nb + 1).round().astype(int)
    names = []
    for i in range(nb):
        names.append(B.bone(f'tail{i + 1}', pts[idx[i]], pts[idx[i + 1]], 'hips' if i == 0 else names[-1]))
    Q.tail = names
    r0 = t['r'] * H; u = np.linspace(0, 1, n)
    rad = r0 * (1 - t.get('taper', 0.35) * u ** 1.3)
    rad[-1] *= 0.6
    for i in range(n - 1):
        bi = min(int(np.searchsorted(idx, i, side='right')) - 1, nb - 1)
        B.limb(pts[i], pts[i + 1], rad[i], rad[i + 1], names[bi], tag='tail', k=r0 * (1.2 if i == 0 else 0.5))
    if t.get('bushy'):
        B.detail(fur(r0 * 0.14 * t['bushy'], 2.2 / r0, seed=5), tags=['tail'])
    Q.lm['tail_pts'] = pts; Q.lm['tail_tip'] = pts[-1]


def ring_bands(pc, Q):
    """(dark, light) band weights along the tail (0..1 each)."""
    t = Q.p['tail']
    u = pc.along(Q.lm['tail_pts'])
    ph = u * t.get('rings', 7) + 0.25
    f = ph - np.floor(ph)
    light = sstep(0.08, 0.14, f) * (1 - sstep(0.44, 0.5, f)) * sstep(0.02, 0.06, u)
    dark = 1 - light
    return dark, light


def sparks(B, Q):
    """Jagged glowing bolts crackling off the tail's light bands (Glow material, colour 'spark' / accent)."""
    p, H = Q.p, B.H
    sp = p['sparks']; t = p['tail']
    pts = Q.lm['tail_pts']; n = len(pts)
    rng = np.random.default_rng(sp.get('seed', 11))
    rings = t.get('rings', 7)
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1); acc = np.concatenate([[0], np.cumsum(seg)]) / seg.sum()
    for k in range(sp.get('n', 6)):
        # the centre of a light band, a random way round the tail
        band = rng.integers(1, rings)
        u = (band + 0.29 - 0.25) / rings
        i = min(int(np.searchsorted(acc, u)), n - 2)
        c = pts[i]; tg = unit(pts[i + 1] - pts[i])
        o = unit(np.cross(tg, rng.normal(size=3)))
        base = B.surface(c, o, depth=-0.002 * H, span=0.1 * H, tags=('tail',))
        ln = sp.get('len', 0.09) * H * rng.uniform(0.7, 1.2)
        zig = [base]
        d = o
        for j in range(4):
            side_ = unit(np.cross(d, tg)) * (1 if j % 2 == 0 else -1)
            zig.append(zig[-1] + d * ln / 4 + side_ * ln * 0.18 + tg * rng.normal(0, ln * 0.06))
        r = sp.get('r', 0.004) * H
        bolt = tube(zig, np.linspace(r * 1.4, r * 0.3, len(zig)), 4, mat='Glow', tag='spark', smooth=False)
        bolt.ao = False
        bi = min(int(u * len(Q.tail)), len(Q.tail) - 1)
        B.add(bolt.rigid(Q.tail[bi]))


# ====================================================================== colour
def base_paint(Q):
    """Grey-back / pale-belly countershading, a darker upper membrane with a pale rim, dark hands and feet, a mask
    round the eyes, ringed tail."""
    H = Q.H

    def fn(pc):
        C = pc.C
        main, belly, detail = C['main'], C['belly'], C['detail']
        pc.fill(main)
        pc.put(shade(main, 1.12), pc.up(0.3, 0.95) * pc.tag('body', 'neck', 'head') * 0.5)
        under = pc.down(-0.6, 0.1)
        pc.put(belly, under * pc.tag('body', 'neck', 'jaw', 'head', 'muzzle', 'cheek', 'shoulder', 'thigh', 'leg', 'membrane'))
        # the membrane: darker on top toward its free edge, a pale rim along the edge itself
        mem = pc.tag('membrane') * (1 - under)
        dist = np.full(pc.n, 1e9)
        for s in (1, -1):
            dist = np.minimum(dist, np.abs(sd_polygon(pc.P[:, :2], Q.lm['membrane_' + side(s)])))
        outer = sstep(0.08 * H, 0.3 * H, np.abs(pc.P[:, 0]))
        pc.put(shade(main, 0.72), mem * outer * 0.8)
        pc.put(C.get('rim', mix(belly, C['accent'], 0.25)), pc.tag('membrane') * (1 - sstep(0.006 * H, 0.02 * H, dist)) * outer * 0.85)
        pc.put(C.get('paws', detail), pc.tag('paw') * 0.9)
        pc.put(shade(detail, 0.7), pc.tag('claw', 'nostril'))
        pc.put(C.get('nose', detail), pc.tag('nose'))
        pc.put(shade(main, 0.5), pc.tag('lid'))
        pc.put(mix(belly, np.array([0.55, 0.3, 0.3]), 0.3), pc.tag('ear_inner'))
        pc.put(shade(main, 0.7), pc.tag('ear') * 0.6)
        pc.put(C.get('horn', mix(detail, np.array([0.9, 0.85, 0.75]), 0.6)), pc.tag('horn', 'teeth'))
        # dark mask round the eyes, sweeping back toward the ears
        m = Q.p.get('mask') or 0
        hl = pc.lm.get('head')
        if m and hl:
            F = hl['frame']
            headish = pc.tag('head', 'muzzle', 'brow', 'lid', 'cheek', 'jaw')
            for sd in ('L', 'R'):
                e = hl['eye_' + sd]; q = pc.P - e['c']
                dx, df, du = q @ F.left, q @ F.fwd, q @ F.up
                # a teardrop patch round each eye that runs forward and down toward the muzzle
                dd = np.sqrt((dx / 1.2) ** 2 + ((df - e['r'] * 0.35) / 1.55) ** 2 + ((du + e['r'] * 0.3) / 1.1) ** 2)
                pc.put(detail, headish * (1 - sstep(e['r'] * 1.4, e['r'] * 1.8, dd)) * m)
            q = pc.P - F.o
            pc.put(shade(detail, 1.2), pc.tag('muzzle', 'nose') * sstep(0.9 * hl['size'], 1.3 * hl['size'], q @ F.fwd) * m * 0.8)
        # ringed tail
        t = Q.p['tail']
        if t.get('rings') and 'tail_pts' in Q.lm:
            dark, light = ring_bands(pc, Q)
            pc.put(detail, pc.tag('tail') * dark * 0.85)
            pc.put(C.get('band', np.array([0.92, 0.95, 1.0])), pc.tag('tail') * light)
        pc.put(C.get('spark', mix(C['accent'], np.array([1.0, 1.0, 1.0]), 0.5)), pc.tag('spark'))
        n = pc.noise(16 / H, 7, 3)
        pc.col = pc.col * (1 + 0.08 * n[:, None])
    return fn


# ====================================================================== animation
def clips(B, Q):
    p, H = Q.p, B.H
    dr = p['drift']
    T = dr['period']; frames = max(12, int(round(T * 30))); T = frames / 30
    B.meta.update(walk_speed=dr['speed'], walk_stride=dr['speed'] * T, flying=1)
    log(f"drift cycle {T:.2f} s at {dr['speed']:.1f} m/s")
    tails = Q.tail; nt = len(tails)
    amp = dr['stroke']; hov = dr['hover']

    def limbs_(P, u, a, spread=0.0, fold=0.0):
        """Paddle all four limbs: at phase u the forelimbs are raised and forward (u = 0), sweep down and back (the
        power stroke, 0 .. 0.5), and come back up and forward; the hind limbs follow a fifth of a cycle later.
        spread: extra reach (deg, + = limbs stretched out); fold: tucks them in (0..1)."""
        for front, lag, k in ((True, 0.0, 1.0), (False, 0.2, 0.75)):
            ph = 2 * math.pi * (u - lag)
            raise_ = a * k * math.cos(ph); sweep = a * 0.8 * k * math.sin(ph)
            pre = 'f_' if front else 'h_'
            if front:
                P.rot2(pre + 'upper', x=raise_, z=sweep - spread * 0.5 + 35 * fold, y=-6 * k * math.sin(ph))
                P.rot2(pre + 'lower', x=-raise_ * 0.3, z=-8 * fold - 0.25 * a * max(0.0, -math.sin(ph)))
                P.rot2(pre + 'hand', x=-raise_ * 0.4, z=-6 * math.sin(ph) * k)
            else:
                P.rot2(pre + 'upper', x=raise_, z=-sweep * 0.5 + spread * 0.5 - 30 * fold)
                P.rot2(pre + 'lower', x=-raise_ * 0.3, z=10 * fold)
                P.rot2(pre + 'hand', x=-raise_ * 0.4)

    def tail_sway(P, t, a, cycles=1, lag=0.12, pitch=0.0, yaw=0.0):
        for i, tb in enumerate(tails):
            w = (i + 1) / nt
            P.rot(tb, x=pitch / nt + a * 0.6 * wave(t, -lag * (i + 1), cycles) * w, z=yaw / nt + a * wave(t, -lag * (i + 1) - 0.1, cycles) * w)

    def head_look(P, yaw=0.0, pitch=0.0, tilt=0.0):
        P.rot('neck', x=pitch * 0.4, z=yaw * 0.4)
        P.rot('head', x=pitch * 0.6, z=yaw * 0.6, y=tilt)

    def idle(P, t):
        # hover: a slow bob with the membranes breathing, the tail curling and uncurling, looking about
        limbs_(P, t * 2, hov)
        P.move('root', 0, 0, 0.018 * H * wave(t, 0.15, 2) + 0.01 * H * wave(t, 0.0, 1))
        P.rot('root', x=2 * wave(t, 0.3, 2), y=3 * wave(t, 0.0, 1))
        P.rot('spine', x=1.5 * wave(t, 0.2, 2)); P.rot('hips', x=-1.5 * wave(t, 0.2, 2))
        look = wave(t, 0.0, 1)
        head_look(P, yaw=16 * look, pitch=-4 * wave(t, 0.25, 1), tilt=-6 * look)
        tail_sway(P, t, 5, 1, pitch=6 * wave(t, 0.1, 2))
        for e, sg in (('ear_L', 1), ('ear_R', -1)):
            flick = pulse(t, 0.4 if sg > 0 else 0.7, 0.44 if sg > 0 else 0.74, 0.52 if sg > 0 else 0.82)
            P.rot(e, x=-20 * flick, z=sg * 10 * flick)

    def walk(P, t):
        # drifting forward: a slow breast-stroke of all four limbs, the body rising on each power stroke, the spine
        # flexing with it and the tail steering behind
        limbs_(P, t, amp)
        P.move('root', 0, 0, 0.03 * H * wave(t, -0.15))
        P.rot('root', x=-3 * wave(t, 0.05))
        P.rot('spine', x=3 * wave(t, 0.1)); P.rot('hips', x=-4 * wave(t, 0.15))
        head_look(P, pitch=3 * wave(t, 0.1) + 2)
        tail_sway(P, t, 7, 1, lag=0.1, pitch=-5 * wave(t, -0.1))
        for e in ('ear_L', 'ear_R'): P.rot(e, x=8)

    atk = p.get('attack', 'rake')

    def attack(P, t):
        a, s_ = attack_curve(t)
        # rear up with the membranes spread wide and the tail cocked, then lunge: forelimbs rake forward and down
        P.rot('root', x=-22 * a + 16 * s_)
        P.move('root', 0, 0.1 * H * a - 0.35 * H * s_, 0.06 * H * a - 0.05 * H * s_)
        limbs_(P, 0.0, 10 * a, spread=22 * a)
        P.rot2('f_upper', x=10 * a - 30 * s_, z=-26 * a + 34 * s_)
        P.rot2('f_lower', z=-10 * a + 10 * s_)
        P.rot2('f_hand', x=12 * a - 24 * s_)
        P.rot('spine', x=-6 * a + 8 * s_); P.rot('hips', x=6 * a - 6 * s_)
        head_look(P, pitch=18 * a - 14 * s_)
        P.rot('jaw', x=30 * pulse(t, 0.35, 0.57, 0.8))     # (x > 0 opens)
        for e in ('ear_L', 'ear_R'): P.rot(e, x=35 * a + 20 * s_)
        if atk == 'spark':  # the tail swings back and up, then whips forward over the head
            for i, tb in enumerate(tails): P.rot(tb, x=(-10 * a + 26 * s_) * (0.6 + 0.8 * i / nt))
        else:
            tail_sway(P, t, 6, 2, pitch=-15 * a + 10 * s_)

    def hit(P, t):
        k = pulse(t, 0.0, 0.25, 1.0)
        P.rot('root', x=-12 * k, y=10 * k)
        P.move('root', 0, 0.08 * H * k, 0.03 * H * k)
        limbs_(P, 0.25, 0, fold=0.5 * k)
        head_look(P, pitch=-14 * k, yaw=10 * k)
        P.rot('jaw', x=18 * k)
        for e in ('ear_L', 'ear_R'): P.rot(e, x=30 * k)
        for i, tb in enumerate(tails): P.rot(tb, x=-12 * k * (i + 1) / nt, z=10 * k * (i + 1) / nt)

    drop = dr.get('drop', 1.5)

    def death(P, t):
        # a last spasm, then the membranes fold in, it rolls onto its back and sinks, limp
        fl = pulse(t, 0.0, 0.12, 0.3)
        fall = ramp(t, 0.1, 0.9)
        P.rot('root', y=165 * ease(ramp(t, 0.15, 0.8)), x=-10 * fl)
        P.move('root', 0, 0, -(drop / B.scale) * fall ** 1.5 + 0.12 * H * fall)
        limbs_(P, 0.25, 12 * fl, fold=0.8 * fall)
        head_look(P, pitch=20 * fall, yaw=20 * fall, tilt=15 * fall)
        P.rot('jaw', x=18 * ramp(t, 0.5, 0.9))
        for e in ('ear_L', 'ear_R'): P.rot(e, x=25 * fall)
        for i, tb in enumerate(tails): P.rot(tb, x=-(10 + 6 * i) * fall * 0.6, z=8 * fall)

    B.clip('Idle', 3.0, idle)
    B.clip('Walk', T, walk)
    B.clip('Attack', 1.3, attack, loop=False)
    B.clip('Hit', 0.4, hit, loop=False)
    B.clip('Death', 1.2, death, loop=False)
