"""
Winged body plan (Author: Claude): flyers with two wings. The rest pose hovers: the body tilted up (`pitch`), the wings
spread level, the legs hanging, feet at z = 0 (the game places this origin at the flying height).

  'bird'   feathered: hawk, owl (primaries on the hand, secondaries on the forearm, covert rows, a fanned tail)
  'bat'    membrane wings on long finger bones, furry body, big ears, short legs
  'drake'  wyvern: membrane wings with a thumb claw, long neck and tail, two strong legs

  d = dict(
    shape='bird',
    body=dict(len, r=(w, d, h) (chest half sizes), pitch (deg the body tilts up from horizontal at rest),
              hips=(w, d, h), k),
    legs=dict(len (hip -> ground), x (half stance), r=(thigh, shin, tarsus), foot='talon' | 'claw', toe (length),
              talon (claw length), trousers (feathered shins, birds), scales (tarsus scute rings)),
    neck=dict(len, r=(base, top), angle, bones (1..3)),
    head=dict(preset, size, pitch, + core.HEAD_BASE overrides),
    wings=dict(span (shoulder -> wing tip, fraction of H), arm=(upper, fore, hand) fractions of the skeletal span,
               chord (wing depth at the body, fraction of H), sweep (deg the rest wing sweeps back), dihedral (deg up),
               primaries, secondaries, feather (primary length, fraction of H), coverts (rows),
               tips=dict(len, r) crystal tips on the flight feathers (Crystal material) or None,
               fingers (bat / drake finger count 2..4), finger_len (fractions of span), scallop (trailing edge sag),
               thumb (claw length) ),
    tail=dict(kind='fan' (bird) | core.make_tail kinds, len, r / width, feathers, spread (deg), droop (deg below
              horizontal; keep the tip above the feet), curl, bones),
    crest=dict(n, len, r) swept-back crest feathers (birds) or None,
    fur=dict(...) / scales=dict(amount, freq) / feathers=dict(amount, freq) body relief,
    flight=dict(speed (m/s at scale 1), flaps (per Walk cycle), up, down (stroke angles), hover_rate, drop (Death fall, metres)),
    attack='talons' | 'bite' | 'claw',
    features, paint, colors, mats, tune   (as in the other plans)
  )

The Rig Q: Q.H, Q.p, Q.lm ('head', 'chest', 'pelvis', 'shoulder_L' / '_R', 'wing_tip_L' / '_R', 'tail_base', 'hip_L'
/ '_R'), Q.frame (head core.Frame), Q.body_frame (a core.Frame along the body), Q.wings {1: dict(bones, pts), -1: ...},
Q.legs, Q.tail.

Bones: root (non-deform, at the body centre) > body > chest > neck1.. > head > jaw, ear_L / ear_R; chest > wing_L >
fore_L > hand_L (+ bat / drake: finger1_L..); body > thigh_L > shin_L > tarsus_L > toes_L; body > tail1 (> tailfan_L /
tailfan_R for birds, or tail2.. for long tails). Clips: Idle (hover), Walk (forward flight), Attack, Hit, Death (tumbles
and drops `flight.drop` metres).
"""
import math

import numpy as np

from core import (Beast, Frame, Part, V, attack_curve, ball_part, blade, crystal, ease, feather, feathers, fur, grounded,
                  head, horn, keyframes, log, make_tail, merge, mix, pulse, ramp, rgb, rot_axis, rot_x, scales, shade, sheet,
                  side, spec, sstep, strands, tube, unit, wave)

SHAPES = {
    'bird': dict(
        body=dict(len=0.46, r=(0.15, 0.17, 0.19), pitch=52, hips=(0.11, 0.12, 0.12), k=0.06),
        legs=dict(len=0.3, x=0.07, r=(0.07, 0.045, 0.02), foot='talon', toe=0.08, talon=0.04, trousers=True, scales=True),
        neck=dict(len=0.1, r=(0.1, 0.085), angle=70, bones=2),
        head=dict(preset='hawk', size=0.12, pitch=-6),
        wings=dict(span=1.15, arm=(0.3, 0.36, 0.34), chord=0.38, sweep=8, dihedral=6, primaries=9, secondaries=10,
                   feather=0.42, coverts=2, tips=None, fingers=0, finger_len=None, scallop=0.0, thumb=0.0),
        tail=dict(kind='fan', len=0.36, width=0.07, feathers=11, spread=34, droop=35),
        crest=None,
        feathers=dict(amount=0.004, freq=34),
        flight=dict(speed=3.0, flaps=1, up=48, down=-34, hover_rate=2.0, drop=1.6),
        attack='talons'),
    'bat': dict(
        body=dict(len=0.36, r=(0.13, 0.13, 0.17), pitch=70, hips=(0.1, 0.1, 0.1), k=0.06),
        legs=dict(len=0.2, x=0.08, r=(0.04, 0.03, 0.02), foot='claw', toe=0.05, talon=0.03, trousers=False, scales=False),
        neck=dict(len=0.05, r=(0.1, 0.09), angle=80, bones=1),
        head=dict(preset='bat', size=0.12, pitch=-4),
        wings=dict(span=1.6, arm=(0.28, 0.4, 0.32), chord=0.45, sweep=4, dihedral=4, primaries=0, secondaries=0,
                   feather=0.0, coverts=0, tips=None, fingers=3, finger_len=(0.62, 0.55, 0.45), scallop=0.1, thumb=0.05),
        tail=dict(kind='none'),
        crest=None,
        fur=dict(amount=0.006, freq=30),
        flight=dict(speed=2.8, flaps=1, up=55, down=-40, hover_rate=2.2, drop=1.6),
        attack='bite'),
    'drake': dict(
        body=dict(len=0.5, r=(0.13, 0.17, 0.15), pitch=38, hips=(0.11, 0.12, 0.11), k=0.06),
        legs=dict(len=0.36, x=0.1, r=(0.085, 0.05, 0.03), foot='claw', toe=0.09, talon=0.04, trousers=False, scales=True),
        neck=dict(len=0.34, r=(0.09, 0.06), angle=55, bones=3),
        head=dict(preset='lizard', size=0.09, pitch=-10),
        wings=dict(span=1.5, arm=(0.3, 0.38, 0.32), chord=0.5, sweep=6, dihedral=8, primaries=0, secondaries=0,
                   feather=0.0, coverts=0, tips=None, fingers=3, finger_len=(0.7, 0.6, 0.48), scallop=0.12, thumb=0.07),
        tail=dict(kind='thick', len=0.9, r=0.08, droop=12, curl=20, bones=4),
        crest=None,
        scales=dict(amount=0.004, freq=30),
        flight=dict(speed=3.2, flaps=1, up=45, down=-35, hover_rate=1.6, drop=1.6),
        attack='bite'),
}


class Rig:
    def __init__(self, B, p):
        self.B, self.p, self.H = B, p, B.H
        self.lm = B.lm; self.legs = []; self.wings = {}; self.tail = []; self.neck = []; self.frame = None
        self.fans = []


def build(cid, d):
    sp = spec(cid)
    shape = d.get('shape') or sp.get('shape') or 'bird'
    p = merge(SHAPES[shape], d); p['shape'] = shape
    B = Beast(cid, 'winged')
    for k, v in (p.get('colors') or {}).items(): B.C[k] = rgb(v) if isinstance(v, str) else np.asarray(v, float)
    for k, v in (p.get('mats') or {}).items(): B.mats[k] = merge(B.mats.get(k, {}), v)
    Q = Rig(B, p)
    skeleton(B, Q)
    body(B, Q)
    legs(B, Q)
    make_head(B, Q)
    if shape == 'bird': bird_wings(B, Q)
    else: membrane_wings(B, Q)
    tail(B, Q)
    if p.get('crest'): crest(B, Q)
    for f in p.get('features') or []: f(B, Q)
    B.painter(base_paint(Q))
    if p.get('paint'): B.painter(p['paint'])
    B.cam.update(azim=-30, elev=14)
    clips(B, Q)
    if p.get('tune'): p['tune'](B, Q)
    return B


# ====================================================================== skeleton
def skeleton(B, Q):
    p, H = Q.p, B.H
    b, L, n, W = p['body'], p['legs'], p['neck'], p['wings']
    bl = b['len'] * H; r = np.array(b['r']) * H
    pitch = math.radians(b['pitch'])
    fwd = np.array([0, -math.cos(pitch), math.sin(pitch)])
    hip_z = L['len'] * H
    # the hips sit behind / below the body centre along the tilted body axis
    c0 = np.array([0, 0.0, hip_z]) + fwd * bl * 0.22 + np.array([0, 0, r[2] * 0.45])
    Fb = Frame(c0, fwd, (0, 0, 1))
    Q.body_frame = Fb
    B.bone('root', c0, c0 + fwd * 0.15 * H, deform=False)
    tb = Fb.p(0, -bl * 0.5, -r[2] * 0.15)
    B.bone('body', tb, c0, 'root')
    nb = Fb.p(0, bl * 0.42, r[2] * 0.3)
    B.bone('chest', c0, nb, 'body')
    a = math.radians(n['angle'])
    nd = np.array([0, -math.cos(a), math.sin(a)])
    nbones = n.get('bones', 2)
    pts = [nb + nd * n['len'] * H * i / nbones for i in range(nbones + 1)]
    if p['shape'] == 'drake':  # an S-curved neck: forward first, then up
        pts = [nb + unit(fwd + nd) * n['len'] * H * (i / nbones) + np.array([0, 0, 1]) * n['len'] * H * 0.25 * (i / nbones) ** 2
               for i in range(nbones + 1)]
    parent = 'chest'
    for i in range(nbones):
        Q.neck.append(B.bone(f'neck{i + 1}', pts[i], pts[i + 1], parent)); parent = Q.neck[-1]
    Q.lm.update(chest=Fb.p(0, bl * 0.2, 0), pelvis=Fb.p(0, -bl * 0.25, 0), neck_base=nb, neck_top=pts[-1], tail_base=tb)
    # legs hang from the hips
    for s in (1, -1):
        sd = side(s)
        hj = Fb.p(s * L['x'] * H, -bl * 0.18, -r[2] * 0.55)
        lt = L['len'] * H
        knee = hj + np.array([s * 0.005 * H, -lt * 0.28, -hj[2] * 0.3])
        ankle = np.array([s * L['x'] * H * 1.05, hj[1] + lt * 0.12, hj[2] * 0.38])
        toes = np.array([s * L['x'] * H * 1.05, ankle[1] - L['toe'] * H * 0.3, 0.02 * H])
        tip = toes + np.array([0, -L['toe'] * H * 0.9, -0.01 * H])
        names = [f'thigh_{sd}', f'shin_{sd}', f'tarsus_{sd}', f'toes_{sd}']
        pp = [hj, knee, ankle, toes, tip]
        parent = 'body'
        for i, nm in enumerate(names):
            B.bone(nm, pp[i], pp[i + 1], parent); parent = nm
        Q.legs.append(dict(side=s, bones=names, pts=pp))
        Q.lm['hip_' + sd] = hj
    # wings: shoulder -> elbow -> wrist -> hand tip, spread level and swept back a little
    sp = W['span'] * H; ar = W['arm']
    sw = math.radians(W.get('sweep', 6)); dh = math.radians(W.get('dihedral', 5))
    for s in (1, -1):
        sd = side(s)
        sh = Fb.p(s * r[0] * 0.75, bl * 0.22, r[2] * 0.55)
        dirs = [unit(np.array([s * math.cos(dh), 0.12, math.sin(dh)])), unit(np.array([s * math.cos(dh), -0.14, math.sin(dh) * 0.5])),
                unit(np.array([s * math.cos(dh + 0.05), math.tan(sw) + 0.08, math.sin(dh)]))]
        el = sh + dirs[0] * sp * ar[0]; wr = el + dirs[1] * sp * ar[1]; tp = wr + dirs[2] * sp * ar[2]
        names = [f'wing_{sd}', f'fore_{sd}', f'hand_{sd}']
        B.bone(names[0], sh, el, 'chest'); B.bone(names[1], el, wr, names[0]); B.bone(names[2], wr, tp, names[1])
        wd = dict(bones=names, pts=[sh, el, wr, tp], side=s, fingers=[])
        if W.get('fingers'):
            fl = W['finger_len'] or (0.6, 0.5, 0.4)
            nf = W['fingers']
            for i in range(nf):
                # finger 1 continues the hand to the tip; the others fan back toward the body
                ang = math.radians(8 + i * (62 / max(1, nf - 1)))
                d = unit(np.array([s * math.cos(ang), math.sin(ang), -0.04]))
                ftp = wr + d * sp * fl[min(i, len(fl) - 1)]
                nm = B.bone(f'finger{i + 1}_{sd}', wr, ftp, names[1])
                wd['fingers'].append((nm, wr, ftp))
        Q.wings[s] = wd
        Q.lm['shoulder_' + sd] = sh; Q.lm['wing_tip_' + sd] = tp


# ====================================================================== body, legs, head
def body(B, Q):
    p, H = Q.p, B.H
    b = p['body']; Fb = Q.body_frame
    bl = b['len'] * H; r = np.array(b['r']) * H; k = b['k'] * H
    R = Fb.M
    # chest (big flight muscles), belly, hips, a tapering rump into the tail
    B.ellipsoid(Fb.p(0, bl * 0.12, r[2] * 0.05), (r[0], r[1] * 1.15, r[2]), ['chest', 'body'], R=R, tag='body', k=k)
    B.ellipsoid(Fb.p(0, -bl * 0.18, -r[2] * 0.1), np.array(b['hips']) * H, ['body'], R=R, tag='body', k=k)
    B.limb(Fb.p(0, -bl * 0.2, 0), Q.lm['tail_base'], b['hips'][0] * H * 0.8, b['hips'][0] * H * 0.35, ['body'], tag='body', k=k)
    n = p['neck']
    B.limb(Q.lm['neck_base'] - (Q.lm['neck_top'] - Q.lm['neck_base']) * 0.2, Q.lm['neck_top'], n['r'][0] * H, n['r'][1] * H,
           ['chest'] + Q.neck, tag='neck', k=k * 0.8)
    if p['shape'] == 'drake':
        for i in range(len(Q.neck)):  # a smooth S-neck through every joint
            B.limb(B.bhead(Q.neck[i]), B.btail(Q.neck[i]), n['r'][0] * H * (1 - 0.3 * i / len(Q.neck)),
                   n['r'][0] * H * (1 - 0.3 * (i + 1) / len(Q.neck)), [Q.neck[i]], tag='neck', k=k * 0.6)
    tags = ['body', 'neck', 'thigh']
    if p.get('feathers'):
        f = p['feathers']; B.detail(feathers(f['amount'] * H, f['freq'] / H, flow=-Fb.fwd), tags=tags)
    if p.get('fur'):
        f = p['fur']; B.detail(fur(f['amount'] * H, f['freq'] / H, flow=-Fb.fwd), tags=tags)
    if p.get('scales'):
        f = p['scales']; B.detail(scales(f['amount'] * H, f['freq'] / H, flow=-Fb.fwd), tags=tags)


def legs(B, Q):
    p, H = Q.p, B.H
    L = p['legs']
    for lg in Q.legs:
        s = lg['side']; th, sh_, ta, to = lg['bones']
        hj, kn, an, tt, tip = lg['pts']
        r = np.array(L['r']) * H
        B.limb(hj, kn, r[0], r[1], [th], tag='thigh', k=r[0] * 0.8)
        if L.get('trousers'):  # feathered "trousers" down to the ankle
            B.limb(kn, an + (kn - an) * 0.1, r[1] * 1.15, r[2] * 1.6, [sh_], tag='thigh', k=r[1] * 0.6)
        else:
            B.limb(kn, an, r[1], r[2] * 1.1, [sh_], tag='leg', k=r[1] * 0.5)
        B.limb(an, _above(tt, r[2] * 0.9), r[2], r[2] * 0.9, [ta], tag='shank', k=r[2] * 0.4)
        # toes: three forward, one back (hallux), each with a curved talon
        tl = L['toe'] * H
        for i, ang in enumerate((-24, 0, 24, 180)):
            a = math.radians(ang)
            d = unit(np.array([s * math.sin(a) * (1 if ang != 180 else 0.2), -math.cos(a), -0.05]))
            ln = tl * (1.0 if ang == 0 else (0.62 if ang == 180 else 0.85))
            e = tt + d * ln
            e[2] = max(e[2], r[2] * 0.47)
            B.limb(_above(tt, r[2] * 0.62), e, r[2] * 0.62, r[2] * 0.45, [to], tag='shank', k=r[2] * 0.3)
            if L.get('talon'):
                B.add(grounded(horn(e + d * r[2] * 0.2, d - np.array([0, 0, 0.4]), L['talon'] * H, r[2] * 0.38,
                                    bend_axis=unit(np.cross(d, [0, 0, 1])), bend=-70, n=5, sides=5, tag='talon', mat='Gloss'), H).rigid(to))
        if L.get('scales'):
            for u in np.linspace(0.15, 0.85, 5):  # scute rings down the tarsus
                c = an + (tt - an) * u
                B.torus(c, r[2] * 0.95, r[2] * 0.18, tt - an, [ta], tag='shank', k=r[2] * 0.1)


def _above(p, r):
    """p lifted so a ball of radius r around it stays above the ground."""
    p = np.array(p, float); p[2] = max(p[2], r * 1.02); return p


def make_head(B, Q):
    p, H = Q.p, B.H
    hd = dict(p['head'])
    preset = hd.pop('preset'); size = hd.pop('size') * H; pitch = hd.pop('pitch', 0)
    nt = Q.lm['neck_top']
    a = math.radians(pitch)
    fwd = np.array([0, -math.cos(a), math.sin(a)])
    c = nt + fwd * size * 0.45 + np.array([0, 0, size * 0.4])
    F = Frame(c, fwd, (0, 0, 1))
    B.bone('head', nt, c + fwd * size * 1.2, Q.neck[-1])
    lm = head(B, F, preset, size=size, **hd)
    Q.frame = F
    return lm


def crest(B, Q):
    """Swept-back crest feathers from the crown and nape."""
    c = Q.p['crest']; lm = Q.lm['head']; F = Q.frame; s = lm['size']
    n = c.get('n', 7)
    for i in range(n):
        u = i / max(1, n - 1)
        base = B.surface(F.p(0, (0.3 - 1.1 * u) * s, 0.9 * s), F.up * 0.8 - F.fwd * 0.4 * u, depth=0.05 * s, span=1.5 * s)
        for q in ((0,) if i % 2 == 0 else (-0.25, 0.25)):
            d = unit(-F.fwd * 1.0 + F.up * (c.get('rise', 0.2) - 0.35 * u) + F.left * q)
            B.add(feather(base + F.left * q * s * 0.5, d, c.get('len', 0.8) * s * (1.1 - 0.5 * abs(u - 0.35)), c.get('r', 0.22) * s,
                          F.up, bend=-8, n=4, tip=0.2, tag='crest').rigid('head'))


# ====================================================================== wings
def bird_wings(B, Q):
    """Feathered wings: a slim flattened arm skin, primaries fanned on the hand, secondaries along the forearm,
    tertials at the body and rows of coverts overlapping them. Feathers are rigid to their bone (the ones near a
    joint follow both bones), so the wing folds and twists with the rig."""
    p, H = Q.p, B.H
    W = p['wings']
    fl = W['feather'] * H
    k = p['body']['k'] * H
    for s, wd in Q.wings.items():
        sh, el, wr, tp = wd['pts']
        wb, fb, hb = wd['bones']
        chord = W['chord'] * H
        # the leading edge: a flattened tapering arm, and a patagium web from the shoulder to the wrist
        B.limb(sh, el, 0.07 * H, 0.045 * H, [wb], tag='wingarm', k=k, squash=(1.6, 0.55))
        B.limb(el, wr, 0.045 * H, 0.03 * H, [fb], tag='wingarm', k=0.03 * H, squash=(1.6, 0.5))
        B.limb(wr, tp, 0.03 * H, 0.012 * H, [hb], tag='wingarm', k=0.02 * H, squash=(1.5, 0.5))
        nrm = np.array([0, 0, 1.0])
        back = np.array([0, 1.0, 0])
        # primaries: fanned from the hand, the outermost pointing out along the hand, the innermost backward
        npri = W['primaries']
        for i in range(npri):
            u = i / max(1, npri - 1)                         # 0 = outermost
            base = tp + (wr - tp) * (0.15 + 0.8 * u) + np.array([0, 0.012 * H, 0])
            outd = unit(tp - wr)
            d = unit(outd * math.cos(math.radians(8 + 72 * u)) + back * math.sin(math.radians(8 + 72 * u)))
            ln = fl * (0.82 + 0.28 * math.sin(math.pi * (0.25 + 0.6 * u))) * (1 - 0.3 * u ** 2)
            f = feather(base, d, ln, fl * 0.22, nrm, bend=s * -6, n=5, tip=0.3, tag='primary')
            f.V[:, 2] += 0.004 * H * i                        # slightly stacked: inner feathers over outer ones
            B.add(f.follow([fb, hb], falloff=10) if u > 0.8 else f.rigid(hb))
            tips = W.get('tips')
            if tips:
                end = base + d * ln * 0.97
                B.add(crystal(end - d * tips.get('len', 0.12) * H * 0.35, d, tips.get('len', 0.12) * H, tips.get('r', 0.022) * H,
                              sides=4, tag='tip').rigid(hb))
        # secondaries along the forearm, pointing back and a little out
        nsec = W['secondaries']
        for i in range(nsec):
            u = i / max(1, nsec - 1)                         # 0 = at the wrist
            base = wr + (el - wr) * u + np.array([0, 0.01 * H, 0])
            d = unit(back + np.array([s * (0.25 - 0.2 * u), 0, 0]))
            ln = fl * (0.68 - 0.06 * u)
            f = feather(base, d, ln, fl * 0.24, nrm, n=5, tip=0.5, tag='secondary')
            f.V[:, 2] += 0.002 * H * (nsec - i)
            B.add(f.follow([fb, hb] if u < 0.15 else [fb], falloff=10) if u < 0.15 else f.rigid(fb))
            tips = W.get('tips')
            if tips and i % 2 == 0:
                end = base + d * ln * 0.97
                B.add(crystal(end - d * tips.get('len', 0.12) * H * 0.3, d, tips.get('len', 0.12) * H * 0.7, tips.get('r', 0.022) * H * 0.8,
                              sides=4, tag='tip').rigid(fb))
        # tertials: from the elbow to the body, filling the gap, following the humerus
        for i in range(4):
            u = (i + 0.5) / 4
            base = el + (sh - el) * u + np.array([0, 0.015 * H, 0])
            d = unit(back + np.array([s * -0.15 * u, 0, -0.1]))
            B.add(feather(base, d, fl * (0.6 - 0.12 * u), fl * 0.26, nrm, n=4, tip=0.5, tag='tertial').follow([wb, 'chest'] if u > 0.7 else [wb], falloff=8))
        # covert rows on top: short overlapping feathers along the arm
        for row in range(W.get('coverts', 2)):
            m = 9
            for i in range(m):
                u = i / (m - 1)
                pts = [tp, wr, el, sh]
                seg = u * 3 * 0.95; j = min(int(seg), 2); f_ = seg - j
                base = pts[j] + (pts[j + 1] - pts[j]) * f_ + np.array([0, 0.02 * H + row * fl * 0.2, 0.01 * H + 0.006 * H * (2 - row)])
                d = unit(back + np.array([s * 0.2 * (1 - u), 0, -0.05]))
                bone = [hb, fb, wb][j]
                f = feather(base, d, fl * (0.36 - 0.1 * row) * (0.7 + 0.3 * u), fl * 0.2, nrm, n=4, tip=0.55, tag='covert')
                B.add(f.rigid(bone))


def membrane_wings(B, Q):
    """Membrane wings (bat, drake): bony arm and finger skin, and thin sheets between the fingers and from the last
    finger back to the body and leg, with a scalloped trailing edge. Each sheet follows the bones along its edges,
    so it stretches and folds with the fingers."""
    p, H = Q.p, B.H
    W = p['wings']
    k = p['body']['k'] * H
    thick = 0.006 * H
    for s, wd in Q.wings.items():
        sh, el, wr, tp = wd['pts']
        wb, fb, hb = wd['bones']
        B.limb(sh, el, 0.055 * H, 0.035 * H, [wb], tag='wingarm', k=k, squash=(1.1, 0.8))
        B.limb(el, wr, 0.035 * H, 0.025 * H, [fb], tag='wingarm', k=0.025 * H)
        B.ball(wr, 0.03 * H, [fb], tag='wingarm', k=0.015 * H)
        fingers = wd['fingers']
        for nm, a, b_ in fingers:
            B.limb(a, b_, 0.018 * H, 0.007 * H, [nm], tag='finger', k=0.012 * H)
        if W.get('thumb'):
            d = unit(np.array([s * 0.3, -1.0, 0.25]))
            B.add(horn(wr + d * 0.02 * H, d, W['thumb'] * H, 0.012 * H, bend_axis=unit(np.cross(d, [0, 0, 1])), bend=60, n=5,
                       sides=5, tag='talon', mat='Gloss').rigid(fb))
        # membranes: between consecutive fingers, then from the last finger to the flank / thigh
        m = 7; rows = 5
        sc = W.get('scallop', 0.1)
        edges = [(nm, np.array([a + (b_ - a) * u for u in np.linspace(0, 1, m)])) for nm, a, b_ in fingers]
        panels = []
        for i in range(len(edges) - 1):
            panels.append((edges[i], edges[i + 1]))
        # the body panel: from the arm (shoulder -> wrist) to a trailing edge running from the flank to the last finger tip
        lg = [l for l in Q.legs if l['side'] == s][0]
        hip, knee, ankle = lg['pts'][0], lg['pts'][1], lg['pts'][2]
        lastn, last = edges[-1]
        arm_line = np.array([sh + (el - sh) * u * 2 if u < 0.5 else el + (wr - el) * (u * 2 - 1) for u in np.linspace(0, 1, m)])
        trail = np.array([(hip * 0.5 + knee * 0.5) + (last[-1] - (hip * 0.5 + knee * 0.5)) * u for u in np.linspace(0, 1, m)])
        for (na, A), (nb_, Bp) in panels:
            G = _panel(A, Bp, rows, sc * np.linalg.norm(A[-1] - Bp[-1]), wr)
            B.add(_sheet_part(G, thick, 'membrane').follow([na, nb_], falloff=6))
        G = _panel(arm_line, trail, rows, 0.0, None, sag_last=sc * np.linalg.norm(trail[-1] - trail[0]) * 0.5)
        B.add(_sheet_part(G, thick, 'membrane').follow([wb, fb, lastn, 'body', lg['bones'][0]], falloff=6))
        # propatagium: the small web in front of the elbow
        front = np.array([sh + (wr - sh) * u + np.array([0, -0.05 * H * math.sin(math.pi * u), 0]) for u in np.linspace(0, 1, m)])
        G = _panel(np.array([sh + (el - sh) * u * 2 if u < 0.5 else el + (wr - el) * (u * 2 - 1) for u in np.linspace(0, 1, m)]), front, 2, 0, None)
        B.add(_sheet_part(G, thick, 'membrane').follow([wb, fb], falloff=6))


def _panel(A, Bp, rows, scallop, apex, sag_last=0.0):
    """Grid between two edges; the far (free) end of the rows bows in toward the apex by `scallop` (the catenary of a
    membrane between two finger tips); sag_last bows the last row (a trailing edge) inward instead."""
    A = np.asarray(A, float); Bp = np.asarray(Bp, float); m = len(A)
    G = []
    for i in range(rows + 1):
        v = i / rows
        row = A * (1 - v) + Bp * v
        if scallop and apex is not None:
            w = np.linspace(0, 1, m) ** 2 * math.sin(math.pi * v)
            row = row + unit(apex - row) * (scallop * w)[:, None]
        G.append(row)
    G = np.array(G)
    if sag_last:
        u = np.linspace(0, 1, m)
        inward = unit(G[0] - G[-1])
        for i in range(rows + 1):
            G[i] = G[i] + inward * (sag_last * np.sin(np.pi * u) * (i / rows) ** 2)[:, None]
    return G


def _sheet_part(G, thick, tag):
    rows = len(G) - 1
    p = sheet(G[0], G[-1], rows, thick, tag=tag)
    m = G.shape[1]; n1 = (rows + 1) * m
    N = p.normals.reshape(-1, 3)
    p.V[:n1] = G.reshape(-1, 3) + N * thick * 0.5
    p.V[n1:] = G.reshape(-1, 3) - N * thick * 0.5
    return p


# ====================================================================== tail
def tail(B, Q):
    p, H = Q.p, B.H
    t = p['tail']
    kind = t.get('kind', 'none')
    if not kind or kind == 'none': return
    Fb = Q.body_frame
    root = Q.lm['tail_base']
    droop = math.radians(t.get('droop', 30))       # below horizontal, whatever the body's pitch
    d = np.array([0, math.cos(droop), -math.sin(droop)])
    if kind == 'fan':
        L = t['len'] * H
        B.bone('tail1', root, root + d * L * 0.25, 'body')
        for s in (1, -1):
            B.bone(f'tailfan_{side(s)}', B.btail('tail1'), B.btail('tail1') + d * L * 0.7 + Fb.left * s * L * 0.2, 'tail1')
        Q.tail = ['tail1']; Q.fans = ['tailfan_L', 'tailfan_R']
        B.limb(root, B.btail('tail1'), p['body']['hips'][0] * H * 0.3, 0.02 * H, ['tail1'], tag='body', k=0.03 * H)
        n = t.get('feathers', 11); spr = math.radians(t.get('spread', 30))
        for i in range(n):
            u = -1 + 2 * i / (n - 1)
            dd = unit(d * math.cos(spr * u) + Fb.left * math.sin(spr * u))
            base = B.btail('tail1') - d * 0.02 * H + Fb.left * u * 0.02 * H
            f = feather(base, dd, L * (0.92 + 0.08 * math.cos(u * math.pi / 2)), t.get('width', 0.07) * H, Fb.up, n=5, tip=0.55,
                        tag='tailfeather')
            f.V += Fb.up * 0.003 * H * (1 - abs(u))
            bones = ['tailfan_L'] if u > 0.15 else (['tailfan_R'] if u < -0.15 else ['tailfan_L', 'tailfan_R'])
            B.add(f.follow(bones) if len(bones) > 1 else f.rigid(bones[0]))
        Q.lm['tail_pts'] = np.array([root, B.btail('tail1'), B.btail('tail1') + d * L])
    else:
        Q.tail, pts = make_tail(B, root, d, t['len'] * H, t['r'] * H, kind, t.get('bones', 3), 'body', curl=t.get('curl', 0))
        Q.lm['tail_pts'] = pts


# ====================================================================== colour
def base_paint(Q):
    H = Q.H

    def fn(pc):
        C = pc.C
        main, belly = C['main'], C['belly']
        Fb = Q.body_frame
        pc.fill(main)
        # the underside (the belly side of the tilted body) is pale; the back darker
        under = np.clip(-(pc.N @ Fb.up) * 1.3 + (pc.N @ Fb.fwd) * 0.6, 0, 1) * pc.tag('body', 'neck', 'thigh')
        pc.put(belly, under * 0.9)
        pc.put(shade(main, 0.8), pc.up(0.4, 0.95) * pc.tag('body') * 0.4)
        pc.put(C.get('feet', C['detail']), pc.tag('shank'))
        pc.put(C.get('talon', np.array([0.03, 0.03, 0.03])), pc.tag('talon'))
        pc.put(C.get('beak', C['detail']), pc.tag('beak', 'cere'))
        pc.put(C.get('nose', shade(C['detail'], 0.35)), pc.tag('nose'))
        pc.put(shade(main, 0.6), pc.tag('lid'))
        pc.put(mix(belly, np.array([0.55, 0.3, 0.3]), 0.35), pc.tag('ear_inner'))
        pc.put(C.get('horn', mix(C['detail'], np.array([0.9, 0.85, 0.75]), 0.5)), pc.tag('horn', 'teeth'))
        # flight feathers: darker toward the tips; wing membranes a translucent-looking darker main
        pc.put(shade(main, 0.75), pc.tag('primary', 'secondary', 'tertial'))
        pc.put(C.get('membrane', shade(main, 0.7)), pc.tag('membrane'))
        pc.put(shade(main, 0.55), pc.tag('finger', 'wingarm') * (1 if Q.p['shape'] != 'bird' else 0))
        pc.put(C['accent'], pc.tag('tip'))
        n = pc.noise(20 / H, 7, 3)
        pc.col = pc.col * (1 + 0.08 * n[:, None])
    return fn


# ====================================================================== animation
def clips(B, Q):
    p, H = Q.p, B.H
    fl = p['flight']; shape = p['shape']
    speed = fl['speed']
    T_walk = 1.0 / fl.get('flap_hz', 1.6 if shape != 'drake' else 1.1)
    frames = max(12, int(round(T_walk * 30))); T_walk = frames / 30
    B.meta.update(walk_speed=speed, walk_stride=speed * T_walk, flying=1)
    log(f'flight cycle {T_walk:.2f} s at {speed:.1f} m/s')
    up_a, dn_a = fl['up'], fl['down']
    tails = Q.tail; fans = Q.fans; neck = Q.neck
    fingers = {s: [f[0] for f in Q.wings[s]['fingers']] for s in (1, -1)}
    rest_pitch = p['body']['pitch']

    def stroke(u):
        """Wing beat at phase u: (lift 0..1 of the humerus, fold 0..1): a quick downstroke (0 .. 0.45) and a slower,
        folded upstroke."""
        u = u % 1.0
        if u < 0.45:
            s = u / 0.45; return 1 - ease(s), 0.15 * math.sin(math.pi * s)
        s = (u - 0.45) / 0.55; return ease(s), math.sin(math.pi * s) ** 0.8

    def wings(P, u, amp=1.0, fold_amp=1.0, pitch_comp=0.0, sweep=0.0, spread=1.0):
        lift, fold = stroke(u)
        ang = dn_a + (up_a - dn_a) * lift
        ang *= amp
        f = fold * fold_amp
        P.rot2('wing', x=ang, y=-pitch_comp + 8 * (1 - lift) * amp - 10 * f, z=sweep + 12 * f)
        P.rot2('fore', x=-8 * f, z=-28 * f)
        P.rot2('hand', x=-10 * f + 6 * (1 - lift) * amp, y=-18 * f, z=42 * f)
        for s in (1, -1):  # the fingers close up on the upstroke (z + sweeps back; mirrored on the right)
            for i, nm in enumerate(fingers[s]): P.rot(nm, z=s * (8 + 10 * i) * f * spread)
        return lift

    def legs_tucked(P, k):
        for lg in Q.legs:
            th, sh_, ta, to = lg['bones']
            P.rot(th, x=55 * k); P.rot(sh_, x=-40 * k); P.rot(ta, x=70 * k); P.rot(to, x=40 * k)

    def legs_dangle(P, t, k=1.0, open_=0.0):
        for lg in Q.legs:
            th, sh_, ta, to = lg['bones']
            sw = 4 * wave(t, 0.1 * lg['side'], 1) * k
            P.rot(th, x=sw); P.rot(ta, x=-sw * 0.8); P.rot(to, x=-25 * open_ + 10 * (1 - open_))

    def head_steady(P, body_pitch_delta, bob=0.0):
        # neck compensates the body's pitch so the head keeps looking ahead
        n = len(neck)
        for nb in neck: P.rot(nb, x=-body_pitch_delta / (n + 1) + bob)
        P.rot('head', x=-body_pitch_delta / (n + 1))

    def idle(P, t):
        # hover: the body stays tilted up, quick shallow beats, tail fanned and legs hanging
        cyc = int(round(3.0 / (T_walk * 0.8)))
        u = t * cyc
        lift = wings(P, u, amp=0.8, fold_amp=0.5, sweep=-6)
        P.move('root', 0, 0, (0.03 * H) * math.sin(2 * math.pi * (u - 0.2)) + 0.02 * H * wave(t, 0, 1))
        P.rot('root', x=-3 * math.sin(2 * math.pi * (u - 0.25)))
        head_steady(P, -3 * math.sin(2 * math.pi * (u - 0.25)))
        P.rot('head', z=12 * math.sin(2 * math.pi * t), y=-5 * math.sin(2 * math.pi * t))
        for tb in tails: P.rot(tb, x=-6 + 4 * math.sin(2 * math.pi * (u - 0.4)))
        for i, fb_ in enumerate(fans): P.rot(fb_, z=(8 if i == 0 else -8) + 3 * math.sin(2 * math.pi * u))
        legs_dangle(P, t, 1.0, 0.3)

    def walk(P, t):
        # forward flight: the body pitched down near level, full beats, legs tucked, tail closed
        dp = rest_pitch - 8
        P.rot('root', x=dp + 3 * math.sin(2 * math.pi * (t - 0.3)))
        lift = wings(P, t, amp=1.0, fold_amp=1.0, pitch_comp=dp, sweep=-4)
        P.move('root', 0, 0, 0.035 * H * math.sin(2 * math.pi * (t - 0.2)))
        head_steady(P, dp + 3 * math.sin(2 * math.pi * (t - 0.3)))
        for i, tb in enumerate(tails): P.rot(tb, x=-dp * 0.3 / max(1, len(tails)) + 3 * wave(t, -0.1 * i), z=2 * wave(t, -0.15 * i))
        for i, fb_ in enumerate(fans): P.rot(fb_, z=(-4 if i == 0 else 4))
        legs_tucked(P, 1.0)

    atk = p.get('attack', 'talons')
    B.bite = atk == 'bite'          # the build log then insists on a gape at the strike

    def attack(P, t):
        a, s_ = attack_curve(t)
        u = t * 2
        if atk == 'talons':
            # rear up with the wings high, feet thrown forward with the talons open; then a lunge: the wings drive
            # down, the feet rake down and close
            P.rot('root', x=-18 * a + 30 * s_)
            P.move('root', 0, 0.08 * H * a - 0.3 * H * s_, 0.06 * H * a - 0.12 * H * s_)
            P.rot2('wing', x=up_a * 1.1 * a + dn_a * 1.2 * s_, z=-14 * a + 10 * s_, y=10 * s_)
            P.rot2('fore', z=-10 * a); P.rot2('hand', z=10 * a - 10 * s_, x=8 * a)
            for lg in Q.legs:
                th, sh_, ta, to = lg['bones']
                P.rot(th, x=-50 * a - 20 * s_); P.rot(sh_, x=10 * a); P.rot(ta, x=-30 * a + 20 * s_); P.rot(to, x=-35 * a + 45 * s_)
            head_steady(P, -18 * a + 30 * s_)
            P.rot('head', x=-10 * a + 10 * s_)
            P.rot('jaw', x=25 * pulse(t, 0.3, 0.57, 0.8))     # (x > 0 opens)
            for tb in tails: P.rot(tb, x=-20 * a + 10 * s_)
            for i, fb_ in enumerate(fans): P.rot(fb_, z=(16 if i == 0 else -16) * a)
        else:
            # bite / claw: mantle the wings, draw the head back, then snap forward
            P.rot('root', x=-8 * a + 22 * s_)
            P.move('root', 0, 0.06 * H * a - 0.25 * H * s_, 0.04 * H * a - 0.08 * H * s_)
            P.rot2('wing', x=up_a * 0.9 * a + dn_a * 0.8 * s_, z=-20 * a + 14 * s_)
            P.rot2('fore', z=-20 * a); P.rot2('hand', z=20 * a)
            n = len(neck)
            for nb in neck: P.rot(nb, x=(-20 * a + 26 * s_) / n)
            P.rot('head', x=-8 * a + 6 * s_)
            P.rot('jaw', x=40 * pulse(t, 0.35, 0.57, 0.72))   # widest at the strike
            for e in ('ear_L', 'ear_R'): P.rot(e, x=25 * a)
            for tb in tails: P.rot(tb, x=10 * a - 14 * s_, z=8 * s_)
            legs_dangle(P, t, 0.5, a)

    def hit(P, t):
        k = pulse(t, 0.0, 0.25, 1.0)
        P.rot('root', x=-14 * k, y=8 * k)
        P.move('root', 0, 0.08 * H * k, 0.03 * H * k)
        P.rot2('wing', x=40 * k, z=-10 * k); P.rot2('hand', z=20 * k)
        head_steady(P, 10 * k)
        P.rot('head', x=-12 * k, z=10 * k); P.rot('jaw', x=20 * k)
        for e in ('ear_L', 'ear_R'): P.rot(e, x=25 * k)
        for tb in tails: P.rot(tb, x=-15 * k)
        legs_dangle(P, t, 1.0, k)

    drop = fl.get('drop', 1.6)

    def death(P, t):
        # a last flail, then the wings go limp and the body tumbles back and drops, ending belly-up
        fl_ = pulse(t, 0.0, 0.12, 0.3)
        fall = ramp(t, 0.1, 0.85)
        P.move('root', 0, 0.15 * H * fall, -(drop / B.scale) * fall ** 1.6)   # drop is in game metres
        P.rot('root', x=-(rest_pitch + 70) * fall, y=35 * fall)
        P.rot2('wing', x=40 * fl_ - 20 * fall, z=-10 * fl_ + 25 * fall, y=20 * fall)
        P.rot2('fore', z=-30 * fall, x=-20 * fall); P.rot2('hand', z=40 * fall, x=-15 * fall)
        for s in (1, -1):
            for i, nm in enumerate(fingers[s]): P.rot(nm, z=s * 12 * i * fall)
        n = len(neck)
        for nb in neck: P.rot(nb, x=25 * fall / n, z=20 * fall / n)
        P.rot('head', x=20 * fall, z=15 * fall); P.rot('jaw', x=22 * ramp(t, 0.4, 0.8))
        for tb in tails: P.rot(tb, x=10 * fall)
        for lg in Q.legs:
            th, sh_, ta, to = lg['bones']
            P.rot(th, x=40 * fall); P.rot(ta, x=40 * fall); P.rot(to, x=50 * fall)

    B.clip('Idle', 3.0, idle)
    B.clip('Walk', T_walk, walk)
    B.clip('Attack', 1.25, attack, loop=False)
    B.clip('Hit', 0.4, hit, loop=False)
    B.clip('Death', 1.2, death, loop=False)
