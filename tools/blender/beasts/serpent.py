"""
Serpent body plan (Author: Claude): a limbless wyrm. One long smooth body lies on the ground in an S-curve with its
fore part reared up cobra-fashion (the head is the highest point), a horned head, an optional frilled hood on the neck,
a spiky dorsal ridge and a tapering tail. Every pose is driven by a curve: the rig lays its bone chains along it
(core.Poser.follow), so the Walk is true serpentine motion - a serpenoid wave that travels back along the body at the
speed the body moves forward, so every point of the body slides along its own track and nothing slips sideways.

Shape 'wyrm'. Lengths are fractions of the spec height H (the reared head sets the height; the body is much longer).

  d = dict(
    body=dict(len (total length, back of the head -> tail tip), r (thickest radius), neck_r (radius behind the head),
              tip_r (radius at the tail tip), flat (0..1: how much the belly is flattened), wide (sideways stretch),
              k (blend radius)),
    pose=dict(raised (length of the reared fore part), rise (height of the neck top above the ground),
              reach (how far the head sits in front of where the body leaves the ground), coil (deg: heading swing of
              the rest S-curve), wavelength (of the rest S-curve)),
    head=dict(preset (core.HEADS key, default 'serpent'), size, pitch, + any core.HEAD_BASE override),
    horns=dict(len, r, bend, spread, lift, ridges) (in head sizes) or None      two backswept horns
    hood=dict(ribs, len (x head size), fan (deg the ribs spread over), tilt (deg up), flare (0..1 at rest), scallop,
              web (0..1 how far the membrane reaches up the ribs)) or None      the frill on the neck: bones hood_L / hood_R
    ridge=dict(n, len, r) or None       dorsal spikes from the neck to the tail
    scales=dict(amount, freq) or None   domed scale relief;  scutes=dict(amount, pitch) belly plates or None
    pattern=dict(kind='diamond' | 'bands' | None, pitch (x H), width (0..1 of the back), outline (0..1)),
    slither=dict(wavelength, amp (deg), period (s), run_wavelength, run_amp, run_period),
    attack='strike' (rear back with the hood flared and the jaw open, then lunge down and snap),
    features=[fn(B, Q)], paint=fn(pc), colors=dict(...), mats=dict(...), tune=fn(B, Q)   (as in the other plans)
  )

The Rig Q: Q.H, Q.p, Q.lm ('head' (core.head), 'G' (where the body leaves the ground), 'neck_top', 'rest_pts' (the rest
spine polyline, head end first), 'rest_s' (arc length along it)), Q.frame (head core.Frame), Q.neck / Q.body (bone
chains, both starting at G), Q.coords(P) -> (s, phi, rad): arc length along the body, angle round it (0 = the back,
+-pi = the belly) and distance from the spine, for painters and details.

Bones: root (non-deform, on the ground under G) > neck1 .. neckN > head > jaw, tongue; neckN > hood_L / hood_R;
root > body1 .. bodyM > tail1 .. tailK. Clips: Idle (a slow hypnotic sway of the reared neck, tongue flicks),
Walk / Run (serpentine), Attack (strike), Hit, Death (the neck crashes down and the body rolls onto its side).
"""
import math

import numpy as np

from core import (Beast, Frame, V, attack_curve, ease, head, horn, keyframes, log, merge, mix, pulse, ramp, rgb, rot_axis,
                  scales, shade, sheet, side, spec, sstep, tube, unit, wave)

SHAPES = {
    'wyrm': dict(
        body=dict(len=5.6, r=0.2, neck_r=0.135, tip_r=0.018, flat=0.84, wide=1.12, k=0.05),
        pose=dict(raised=1.12, rise=0.7, reach=0.34, coil=40, wavelength=2.8),
        head=dict(preset='serpent', size=0.17, pitch=-14),
        horns=dict(len=2.2, r=0.26, bend=-60, spread=28, lift=35, ridges=5),
        hood=dict(ribs=6, len=2.6, fan=95, tilt=20, flare=0.45, scallop=0.25, web=0.85),
        ridge=dict(n=30, len=0.075, r=0.02),
        scales=dict(amount=0.004, freq=30),
        scutes=dict(amount=0.004, pitch=0.055),
        pattern=dict(kind='diamond', pitch=0.36, width=0.95, outline=0.25),
        slither=dict(wavelength=3.0, amp=36, period=1.15, run_wavelength=3.3, run_amp=44, run_period=0.8),
        attack='strike'),
}
NECK_BONES = 5
BODY_BONES = 11
TAIL_BONES = 6


class Rig:
    def __init__(self, B, p):
        self.B, self.p, self.H = B, p, B.H
        self.lm = B.lm; self.neck = []; self.body = []; self.frame = None

    def coords(self, P):
        """(s, phi, rad) of points P (n, 3) against the rest spine: arc length from the head end, the angle round the
        body (0 on the back, +pi/2 the left flank, +-pi the belly) and the distance from the spine."""
        pts, S, Nv, Bv = self.lm['rest_pts'], self.lm['rest_s'], self.lm['rest_N'], self.lm['rest_B']
        P = np.asarray(P, float)
        out_s = np.zeros(len(P)); out_phi = np.zeros(len(P)); out_r = np.full(len(P), 1e9)
        for c0 in range(0, len(P), 20000):
            Q = P[c0:c0 + 20000]
            best = np.full(len(Q), 1e9); s = np.zeros(len(Q)); phi = np.zeros(len(Q))
            for i in range(len(pts) - 1):
                a, b = pts[i], pts[i + 1]; ab = b - a; l2 = max(ab @ ab, 1e-12)
                u = np.clip(((Q - a) @ ab) / l2, 0, 1)
                v = Q - (a + np.outer(u, ab)); d = np.linalg.norm(v, axis=1)
                m = d < best
                if not m.any(): continue
                best[m] = d[m]; s[m] = S[i] + u[m] * (S[i + 1] - S[i])
                nn = Nv[i] * (1 - u[m, None]) + Nv[i + 1] * u[m, None]; bb = Bv[i] * (1 - u[m, None]) + Bv[i + 1] * u[m, None]
                phi[m] = np.arctan2(np.einsum('ij,ij->i', v[m], bb), np.einsum('ij,ij->i', v[m], nn))
            out_s[c0:c0 + 20000], out_phi[c0:c0 + 20000], out_r[c0:c0 + 20000] = s, phi, best
        return out_s, out_phi, out_r


def build(cid, d):
    p = merge(SHAPES['wyrm'], d); p['shape'] = 'wyrm'
    B = Beast(cid, 'serpent')
    for k, v in (p.get('colors') or {}).items(): B.C[k] = rgb(v) if isinstance(v, str) else np.asarray(v, float)
    for k, v in (p.get('mats') or {}).items(): B.mats[k] = merge(B.mats.get(k, {}), v)
    B.res = B.H / 85                        # a long body: a coarser grid keeps the field small (it is decimated anyway)
    Q = Rig(B, p)
    skeleton(B, Q)
    body(B, Q)
    make_head(B, Q)
    if p.get('horns'): horns(B, Q)
    if p.get('hood'): hood(B, Q)
    if p.get('ridge'): ridge(B, Q)
    for f in p.get('features') or []: f(B, Q)
    B.painter(base_paint(Q))
    if p.get('paint'): B.painter(p['paint'])
    B.cam.update(azim=-40, elev=26, zoom=1.0, anim_azim=90, anim_elev=52)
    clips(B, Q)
    if p.get('tune'): p['tune'](B, Q)
    return B


# ====================================================================== curves
def bezier(p0, p1, p2, p3, n=48):
    t = np.linspace(0, 1, n)[:, None]
    return (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t * t * p2 + t ** 3 * p3


def arclen(pts):
    return float(np.linalg.norm(np.diff(pts, axis=0), axis=1).sum())


def neck_curve(G, dG, top, dtop, L, n=48):
    """A smooth curve from G (leaving along dG) to the neck top `top` (arriving along dtop) whose length is L: the
    handle length is solved for, so the neck bones fit it exactly. If the ends are too far apart for L, the neck
    runs straight toward the top and stops short. The curve never dips below G (the neck base lies on the ground)."""
    G, top = np.asarray(G, float), np.asarray(top, float)
    dG, dtop = unit(dG), unit(dtop)
    D = np.linalg.norm(top - G)
    if D >= L * 0.995:
        return G + np.outer(np.linspace(0, L, n), unit(top - G))
    lo, hi = 0.02 * L, 1.6 * L
    for _ in range(30):
        m = 0.5 * (lo + hi)
        c = bezier(G, G + dG * m, top - dtop * m, top, n)
        if arclen(c) < L: lo = m
        else: hi = m
    c = bezier(G, G + dG * hi, top - dtop * hi, top, n)
    c[:, 2] = np.maximum(c[:, 2], G[2])
    return c


def ground_curve(Q, G, amp, wavelength, phase, length, n=None, relax=0.0):
    """The body on the ground from G backward: a serpenoid curve whose heading swings by `amp` degrees with the given
    wavelength; `phase` (cycles) slides the wave toward the tail. The swing fades in over the first half wave behind
    the reared neck, so the neck base stays put. relax (0..1) straightens it (death)."""
    H = Q.H
    n = n or 120
    s = np.linspace(0, length, n)
    env = sstep(0.0, 0.5 * wavelength, s)
    psi = np.radians(amp) * (1 - relax) * env * np.sin(2 * math.pi * (s / wavelength - phase))
    d = np.stack([np.sin(psi), np.cos(psi), np.zeros(n)], 1)
    pts = [np.asarray(G, float)]
    for i in range(1, n): pts.append(pts[-1] + (d[i - 1] + d[i]) * 0.5 * (s[i] - s[i - 1]))
    pts = np.array(pts)
    # the centre line rides at each section's height above the ground (the belly on z = 0)
    sg = s + Q.S_raised
    pts[:, 2] = radius(Q, sg) * Q.p['body']['flat']
    return pts


def radius(Q, sg):
    """Body radius at arc length sg from the head end (metres)."""
    b = Q.p['body']; H = Q.H; L = b['len'] * H
    sg = np.asarray(sg, float)
    grow = sstep(0.0, 0.3 * L, sg)
    r = b['neck_r'] * H + (b['r'] - b['neck_r']) * H * grow
    taper = sstep(0.42 * L, L, sg)
    return r * (1 - taper) ** 1.1 + b['tip_r'] * H * taper


# ====================================================================== skeleton + body
def skeleton(B, Q):
    p, H = Q.p, B.H
    b, po = p['body'], p['pose']
    L = b['len'] * H; Sr = po['raised'] * H; Q.S_raised = Sr
    G = np.array([0, 0.0, radius(Q, Sr) * b['flat']])
    hd = p['head']
    top = G + np.array([0, -po['reach'] * H, po['rise'] * H])
    nk = neck_curve(G, (0, -1, 0), top, (0, -0.15, 1), Sr)
    gr = ground_curve(Q, G, po['coil'], po['wavelength'] * H, 0.0, L - Sr)
    Q.lm.update(G=G, neck_top=nk[-1], neck_pts=nk, ground_pts=gr)
    B.bone('root', (0, 0, 0), (0, -0.3 * H, 0), deform=False)
    # neck chain from G up to the neck top
    idx = np.linspace(0, len(nk) - 1, NECK_BONES + 1).round().astype(int)
    parent = 'root'
    for i in range(NECK_BONES):
        Q.neck.append(B.bone(f'neck{i + 1}', nk[idx[i]], nk[idx[i + 1]], parent)); parent = Q.neck[-1]
    # body + tail chain from G back to the tail tip (bones shorter toward the tip)
    nbt = BODY_BONES + TAIL_BONES
    u = np.linspace(0, 1, nbt + 1); u = u * (1.25 - 0.25 * u)  # a little denser toward the tail tip
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(gr, axis=0), axis=1))])
    parent = 'root'
    for i in range(nbt):
        a = np.array([np.interp(u[i] * s[-1], s, gr[:, k]) for k in range(3)])
        c = np.array([np.interp(u[i + 1] * s[-1], s, gr[:, k]) for k in range(3)])
        nm = f'body{i + 1}' if i < BODY_BONES else f'tail{i - BODY_BONES + 1}'
        Q.body.append(B.bone(nm, a, c, parent)); parent = nm
    # the whole rest spine, head end first, with frames for Q.coords
    pts = np.concatenate([nk[::-1], gr[1:]])
    S = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    T = np.gradient(pts, axis=0); T = unit(T)
    up = np.array([0, 0, 1.0])
    N = up - T * (T @ up)[:, None]
    bad = np.linalg.norm(N, axis=1) < 0.2
    N[bad] = np.array([0, 1.0, 0]) - T[bad] * T[bad, 1:2]
    N = unit(N); Bv = np.cross(T, N)
    Q.lm.update(rest_pts=pts, rest_s=S, rest_N=N, rest_B=Bv, length=S[-1])


def body(B, Q):
    p, H = Q.p, B.H
    b = p['body']
    pts, S = Q.lm['rest_pts'], Q.lm['rest_s']
    Sr = Q.S_raised
    # one chain of tapered capsules along the spine, each skinned to the bone that carries that stretch
    step = max(1, len(pts) // 60)
    sel = list(range(0, len(pts), step))
    if sel[-1] != len(pts) - 1: sel.append(len(pts) - 1)
    for a, c in zip(sel[:-1], sel[1:]):
        mid = (pts[a] + pts[c]) / 2; sm = (S[a] + S[c]) / 2
        bone = _bone_at(B, Q, sm)
        B.limb(pts[a], pts[c], radius(Q, S[a]), radius(Q, S[c]), [bone], tag='neck' if sm < Sr * 0.9 else 'body',
               k=b['k'] * H * 0.5, squash=(b['wide'], b['flat']))
    # the belly: a flatter, wider sole under the ground part (the belly plates), blended in with a small radius: a
    # wide smooth union of overlapping prims bulges the skin (here: down through the ground)
    gp = Q.lm['ground_pts']; ds = (Q.lm['length'] - Sr) / len(gp)
    for i in range(0, len(gp) - 4, 4):
        sg = Sr + i * ds
        r0, r1 = radius(Q, sg), radius(Q, sg + 4 * ds)
        B.limb(gp[i] - np.array([0, 0, r0 * 0.3]), gp[i + 4] - np.array([0, 0, r1 * 0.3]), r0 * 0.7, r1 * 0.7,
               [_bone_at(B, Q, sg)], tag='body', k=r0 * 0.12, squash=(1.35, 0.5))
    if p.get('scales'):
        f = p['scales']; B.detail(scales(f['amount'] * H, f['freq'] / H), tags=['body', 'neck', 'head'])
    if p.get('scutes'):
        f = p['scutes']

        def scute_fn(P, N, f=f):
            s, phi, _ = Q.coords(P)
            u = s / (f['pitch'] * H)
            groove = 1 - sstep(0.0, 0.12, u - np.floor(u))
            return -f['amount'] * H * groove * sstep(2.1, 2.5, np.abs(phi))
        B.detail(scute_fn, tags=['body', 'neck'])


def _bone_at(B, Q, s):
    """The bone that carries the stretch of spine at arc length s (from the head end)."""
    Sr = Q.S_raised
    if s < Sr:
        # the neck chain runs from G (s = Sr) up to the neck top (s = 0)
        k = int((Sr - s) / Sr * NECK_BONES)
        return Q.neck[min(max(k, 0), NECK_BONES - 1)]
    best, bb = 1e9, Q.body[0]
    p = np.asarray(Q.lm['rest_pts'][np.searchsorted(Q.lm['rest_s'], s).clip(0, len(Q.lm['rest_pts']) - 1)])
    for n in Q.body:
        h, t = B.bhead(n), B.btail(n); ab = t - h
        u = np.clip((p - h) @ ab / max(ab @ ab, 1e-12), 0, 1); d = np.linalg.norm(p - (h + u * ab))
        if d < best: best, bb = d, n
    return bb


# ====================================================================== head, horns, hood, ridge
def make_head(B, Q):
    p, H = Q.p, B.H
    hd = dict(p['head'])
    preset = hd.pop('preset'); size = hd.pop('size') * H; pitch = hd.pop('pitch', 0)
    nt = Q.lm['neck_top']
    a = math.radians(pitch)
    fwd = np.array([0, -math.cos(a), math.sin(a)])
    c = nt + fwd * size * 0.55 + np.array([0, 0, size * 0.25])
    F = Frame(c, fwd, (0, 0, 1))
    B.bone('head', nt, c + fwd * size * 1.2, Q.neck[-1])
    lm = head(B, F, preset, size=size, **hd)
    Q.frame = F
    # a forked tongue resting inside the mouth (the Idle flicks it out)
    mo = lm.get('mouth', F.p(0, size * 0.8, -size * 0.3))
    base = mo - F.fwd * size * 0.7
    B.bone('tongue', base, base + F.fwd * size * 0.6, 'head')
    tip = base + F.fwd * size * 0.95
    parts = [tube([base, base + F.fwd * size * 0.6, tip], [size * 0.05, size * 0.04, size * 0.03], 5, tag='tongue')]
    for sd in (1, -1):
        parts.append(tube([tip, tip + F.fwd * size * 0.22 + F.left * sd * size * 0.07], [size * 0.03, 0.0], 5, tag='tongue'))
    for pt in parts: B.add(pt.rigid('tongue'))
    Q.lm['mouth'] = mo
    return lm


def horns(B, Q):
    """Two horns sweeping back (and a little out and up) from the top of the skull, with growth rings."""
    h = Q.p['horns']; lm = Q.lm['head']; F = Q.frame; s = lm['size']
    for sd in (1, -1):
        base = B.surface(F.p(sd * 0.45 * s, -0.1 * s, 0.4 * s), unit(F.up + F.left * sd * 0.6), depth=0.12 * s, span=1.5 * s)
        d = unit(-F.fwd * math.cos(math.radians(h['lift'])) + F.up * math.sin(math.radians(h['lift'])) + F.left * sd * math.tan(math.radians(h['spread'])))
        B.add(horn(base, d, h['len'] * s, h['r'] * s, bend_axis=unit(np.cross(d, F.up)) * sd * 0 + F.left, bend=h['bend'],
                   ridges=h.get('ridges', 0), n=12, sides=10, tip=0.05, tag='horn', mat='Gloss').rigid('head'))
        # a row of small brow spikes above the eye
        e = lm['eye_' + side(sd)]
        for k in range(3):
            q = B.surface(e['c'] + F.up * e['r'] * 1.2 - F.fwd * e['r'] * (0.2 + 0.7 * k), F.up + F.left * sd * 0.5, depth=0.02 * s, span=s)
            dd = unit(-F.fwd * 0.8 + F.up * 0.5 + F.left * sd * 0.4)
            B.add(horn(q, dd, (0.35 - 0.07 * k) * s, 0.07 * s, n=4, sides=5, tip=0.0, tag='horn', mat='Gloss').rigid('head'))


def hood(B, Q):
    """The frill: ribs fanning back from each side of the neck behind the head with a webbed membrane between them and
    a scalloped edge, on bones hood_L / hood_R (rotate their z to flare it; P.rot2('hood', z=-deg) opens both)."""
    p, H = Q.p, B.H
    hd = p['hood']; lm = Q.lm['head']; F = Q.frame; s = lm['size']
    nk = Q.lm['neck_pts'][::-1]                            # neck top first
    L = hd['len'] * s
    # the frill hangs off the neck just behind the head
    i0 = 2; T = unit(nk[i0 - 1] - nk[i0 + 3])                  # the neck direction there (toward the head)
    c = nk[i0]
    N = unit(-F.fwd - T * (T @ -F.fwd))                         # the back of the neck
    Sd = np.cross(T, N)                                          # sideways (left)
    if Sd[0] < 0: Sd = -Sd
    for sd in (1, -1):
        att = B.surface(c, Sd * sd, depth=0.25 * radius(Q, 0.1 * H), span=0.6 * H, tags=('neck',))
        nm = B.bone('hood_' + side(sd), att, att - T * L * 0.6, Q.neck[-1])
        ribs = []
        for k in range(hd['ribs']):
            u = k / max(1, hd['ribs'] - 1)
            b_ = math.radians(15 + hd['fan'] * u)
            out = unit(Sd * sd * math.cos(math.radians(hd['tilt'])) + N * math.sin(math.radians(hd['tilt'])))
            d = unit(-T * math.cos(b_) + out * math.sin(b_) + (T if u < 0.3 else -T) * 0.0)
            ln = L * (0.75 + 0.35 * math.sin(math.pi * (0.2 + 0.7 * u)))
            base = att + T * s * 0.1 * (1 - u) - T * s * 0.25 * u
            pts = np.array([base + d * ln * q + out * ln * 0.12 * math.sin(math.pi * q) for q in np.linspace(0, 1, 6)])
            ribs.append(pts)
            rad = np.linspace(0.07 * s, 0.015 * s, 6)
            B.add(tube(pts, rad, 6, tag='rib', mat='Gloss').rigid(nm))
        # webbing between consecutive ribs, stopping short of the rib tips with a scalloped edge
        for a, b2 in zip(ribs[:-1], ribs[1:]):
            m = 6
            A = np.array([a[0] + (a[-1] - a[0]) * v for v in np.linspace(0, hd['web'], m)])
            Bq = np.array([b2[0] + (b2[-1] - b2[0]) * v for v in np.linspace(0, hd['web'], m)])
            G = []
            for v in np.linspace(0, 1, 5):
                row = A * (1 - v) + Bq * v
                cut = hd['scallop'] * math.sin(math.pi * v)          # the edge sags in between the rib tips
                row[-1] = row[-2] + (row[-1] - row[-2]) * (1 - cut * 2.5)
                G.append(row)
            G = np.array(G)
            sh = sheet(G[0], G[-1], 4, 0.012 * s, tag='frill')
            n1 = 5 * m
            Nn = sh.normals.reshape(-1, 3)
            sh.V[:n1] = G.reshape(-1, 3) + Nn * 0.006 * s; sh.V[n1:] = G.reshape(-1, 3) - Nn * 0.006 * s
            B.add(sh.rigid(nm))
    Q.lm['hood'] = True


def ridge(B, Q):
    """Dorsal spikes from behind the hood to the tail, raked back, shrinking toward the tail."""
    p, H = Q.p, B.H
    r = p['ridge']
    pts, S = Q.lm['rest_pts'], Q.lm['rest_s']; Nv = Q.lm['rest_N']
    Ltot = S[-1]
    for k in range(r['n']):
        u = 0.1 + 0.85 * k / max(1, r['n'] - 1)
        sk = u * Ltot
        i = int(np.searchsorted(S, sk).clip(1, len(S) - 2))
        c = pts[i]; n = Nv[i]; T = unit(pts[i + 1] - pts[i - 1])
        top = B.surface(c, n, depth=0.01 * H, span=0.5 * H, tags=('body', 'neck'))
        size = (1 - 0.65 * u) * (0.85 + 0.3 * (k % 2))
        d = unit(n * 1.0 + T * 0.7)
        B.add(horn(top, d, r['len'] * H * size, r['r'] * H * size, n=4, sides=5, tip=0.0, tag='spike', mat='Gloss',
                   bend_axis=unit(np.cross(d, T)), bend=-20).rigid(_bone_at(B, Q, sk)))


# ====================================================================== colour
def base_paint(Q):
    """Sand back with a chain of dark diamonds (dark outlines), flank spots, pale belly plates with dark seams, a darker
    crown and tail tip, pale horns with dark tips, the frill in the accent colour with dark ribs."""
    H = Q.H

    def fn(pc):
        C = pc.C
        main, belly, acc, det = C['main'], C['belly'], C['accent'], C['detail']
        s, phi, rad = Q.coords(pc.P)
        aphi = np.abs(phi)
        body = pc.tag('body', 'neck', 'head', 'muzzle', 'jaw', 'brow', 'cere')
        pc.fill(main)
        pc.put(shade(main, 1.1), (1 - sstep(0.6, 1.4, aphi)) * 0.4)
        pat = Q.p.get('pattern') or {}
        if pat.get('kind') == 'diamond':
            pitch = pat['pitch'] * H
            u = s / pitch; f = u - np.floor(u) - 0.5
            a = np.abs(f) * 2                                       # 0 at a diamond's centre line .. 1 between diamonds
            b = aphi / (math.pi * 0.5 * pat.get('width', 0.9))       # 0 on the spine .. 1 at the flank edge
            D = a + b
            on = sstep(0.0, 0.25, s / H) * body
            halo = (1 - sstep(0.9, 1.0, D)) * on
            pc.put(mix(main, np.array([1.0, 0.95, 0.85]), 0.3), halo * 0.8)                    # pale halo round each
            pc.put(mix(acc, main, 0.2), (1 - sstep(0.76, 0.8, D)) * on)                       # dark diamond
            pc.put(det, sstep(0.64, 0.68, D) * (1 - sstep(0.8, 0.84, D)) * on * pat.get('outline', 0.3) * 3)  # rim
            pc.put(mix(acc, main, 0.55), (1 - sstep(0.22, 0.3, D)) * on * 0.8)                # lighter heart
            # a dark spot on each flank between the diamonds
            f2 = u - np.floor(u)
            fl = np.exp(-((aphi - 1.75) / 0.25) ** 2) * (1 - sstep(0.12, 0.2, np.minimum(f2, 1 - f2)))
            pc.put(shade(acc, 0.8), fl * body * 0.9)
        elif pat.get('kind') == 'bands':
            u = s / (pat['pitch'] * H)
            pc.put(acc, (1 - sstep(0.2, 0.3, np.abs(u - np.round(u)))) * body * (1 - sstep(1.9, 2.3, aphi)))
        # the belly plates: pale, with darker seams between the plates
        bel = sstep(1.95, 2.35, aphi)
        pc.put(belly, bel * body)
        sc = Q.p.get('scutes') or {}
        if sc:
            u = s / (sc['pitch'] * H)
            pc.put(shade(belly, 0.72), bel * body * (1 - sstep(0.0, 0.12, u - np.floor(u))))
        # darker crown and snout ridge, pale lips / throat; a dark tail tip
        hl = pc.lm.get('head')
        if hl:
            F, sz = hl['frame'], hl['size']
            q = pc.P - F.o
            pc.put(shade(main, 0.62), pc.tag('head', 'muzzle', 'brow') * sstep(0.2 * sz, 0.6 * sz, q @ F.up))
            pc.put(belly, pc.tag('jaw', 'head', 'muzzle') * sstep(-0.2 * sz, -0.5 * sz, q @ F.up) * 0.9)
        pc.put(shade(det, 1.2), sstep(0.8 * Q.lm['length'], Q.lm['length'], s) * pc.tag('body') * 0.8)
        pc.put(shade(main, 0.5), pc.tag('lid'))
        pc.put(C.get('horn', mix(belly, np.array([0.95, 0.92, 0.85]), 0.4)), pc.tag('horn'))
        pc.put(det, pc.tag('spike'))
        pc.put(C.get('frill', mix(acc, np.array([0.9, 0.35, 0.1]), 0.35)), pc.tag('frill'))
        pc.put(det, pc.tag('rib'))
        pc.put(C.get('tongue', np.array([0.35, 0.03, 0.05])), pc.tag('tongue'))
        pc.put(shade(det, 0.4), pc.tag('nostril'))
        n = pc.noise(14 / H, 7, 3)
        pc.col = pc.col * (1 + 0.07 * n[:, None])
    return fn


# ====================================================================== animation
def clips(B, Q):
    p, H = Q.p, B.H
    sl, po = p['slither'], p['pose']
    Sr = Q.S_raised; L = p['body']['len'] * H; Lg = L - Sr + 0.3 * H
    G = Q.lm['G']
    top0 = Q.lm['neck_top']
    fwd0 = Q.frame.fwd
    hood = bool(p.get('hood')); rest_flare = (p.get('hood') or {}).get('flare', 0.5)

    def gait(which):
        lam = (sl['wavelength'] if which == 'walk' else sl['run_wavelength']) * H
        amp = sl['amp'] if which == 'walk' else sl['run_amp']
        per = sl['period'] if which == 'walk' else sl['run_period']
        frames = max(12, int(round(per * 30))); per = frames / 30
        # ground speed: one wavelength of the path per cycle, measured along the travel direction
        u = np.linspace(0, 1, 400, endpoint=False)
        Lam = lam * float(np.mean(np.cos(np.radians(amp) * np.sin(2 * math.pi * u))))
        return dict(lam=lam, amp=amp, T=per, frames=frames, speed=Lam / per)

    GW, GR = gait('walk'), gait('run')
    B.meta.update(walk_speed=GW['speed'], walk_stride=GW['speed'] * GW['T'], run_speed=GR['speed'], run_stride=GR['speed'] * GR['T'])
    log(f"slither {GW['speed']:.2f} m/s ({GW['frames']} frames), run {GR['speed']:.2f} m/s ({GR['frames']} frames)")

    def pose(P, top, dtop, hfwd, amp, lam, phase, jaw=0.0, flare=None, relax=0.0, roll=0.0, tongue=0.0, head_roll=0.0):
        """Lay the neck from G to `top` (arriving along dtop), aim the head along hfwd, lay the body on the ground
        curve; open the jaw (deg), flare the hood (0..1), roll the body over (deg), flick the tongue out (0..1)."""
        nk = neck_curve(G, (0, -1, 0), top, dtop, Sr)
        ext = nk[-1] + unit(nk[-1] - nk[-2]) * 0.3 * H
        P.follow(Q.neck, np.concatenate([nk, [ext]]), roll=[roll] + [0] * (len(Q.neck) - 1))
        P.point('head', hfwd)
        if head_roll: P.rot('head', y=head_roll)
        gp = ground_curve(Q, G, amp, lam, phase, Lg, relax=relax)
        P.follow(Q.body, gp, roll=[roll * 0.9] + [0] * (len(Q.body) - 1))
        P.rot('jaw', x=jaw)      # (x > 0 opens)
        if hood:
            f = rest_flare if flare is None else flare
            P.rot2('hood', z=-(f - rest_flare) * 70)
        if tongue:
            Rh = P.world('head')[:3, :3]
            P.move('tongue', *(Rh[:, 1] * tongue * Q.lm['head']['size'] * 0.75))

    lam0, amp0 = po['wavelength'] * H, po['coil']

    def idle(P, t):
        # the reared neck sways in a slow figure eight, the head held level and watching; two tongue flicks
        sway = wave(t, 0.0, 1); bob = wave(t, 0.25, 2)
        top = top0 + np.array([0.09 * H * sway, 0.02 * H * bob, 0.025 * H * bob])
        hf = unit(fwd0 + np.array([-0.12 * sway, 0, 0.03 * bob]))
        fl = pulse(t, 0.2, 0.24, 0.3) + pulse(t, 0.3, 0.34, 0.4) + pulse(t, 0.7, 0.74, 0.8)
        pose(P, top, (0.08 * sway, -0.15, 1), hf, amp0, lam0, 0.02 * wave(t, 0.0, 1), jaw=3 * fl, tongue=min(1.0, fl),
             flare=rest_flare + 0.08 * wave(t, 0.1, 2))
        for i, tb in enumerate(Q.body[-3:]): P.rot(tb, z=6 * wave(t, -0.15 * i, 2))

    def slither(G_):
        def fn(P, t):
            # serpentine: the wave travels back along the body one wavelength per cycle while the body moves forward
            # the same distance, so every point slides along its own track. The reared neck rides steady above it.
            k = 1.0 if G_ is GW else 1.4
            top = top0 + np.array([0.03 * H * wave(t, 0.1) * k, 0.1 * H * (k - 1), -0.12 * H * (k - 1) + 0.015 * H * wave(t, 0.2, 2)])
            hf = unit(fwd0 + np.array([-0.05 * wave(t, 0.1), 0, -0.1 * (k - 1)]))
            pose(P, top, (0, -0.15 - 0.5 * (k - 1), 1), hf, G_['amp'], G_['lam'], t, flare=rest_flare * (1.1 - 0.3 * (k - 1)))
        return fn

    B.bite = True                   # the strike is a bite: the build log insists on a gape at the strike
    B.tail_floor = 0.0              # the tail lies on the ground (the last pass only keeps it out of it)
    B.torso = list(Q.body)          # a dead serpent rests on its whole body

    def attack(P, t):
        a, s_ = attack_curve(t, 0.57, 0.68)
        # rear back and up with the hood fully flared and the jaw open, then strike forward and down, jaws snapping shut
        top = top0 + np.array([0, 0.25 * H * a - 0.95 * H * s_, 0.12 * H * a - 0.4 * H * s_])
        dtop = unit(np.array([0, -0.1 + 0.5 * a - 1.4 * s_, 1.0 - 0.6 * s_]))
        hf = unit(fwd0 + np.array([0, 0.25 * a, 0.35 * a - 0.45 * s_]))
        bite = pulse(t, 0.35, 0.57, 0.7)   # widest at the strike, snapping shut on the follow-through
        pose(P, top, dtop, hf, amp0, lam0, 0.0, jaw=12 * a + 38 * bite, flare=rest_flare + (1 - rest_flare) * max(a, s_ * 0.8))
        for i, tb in enumerate(Q.body[-4:]): P.rot(tb, z=(10 + 5 * i) * a * wave(t, -0.1 * i, 3))

    def hit(P, t):
        k = pulse(t, 0.0, 0.25, 1.0)
        top = top0 + np.array([0.08 * H * k, 0.2 * H * k, -0.05 * H * k])
        hf = unit(fwd0 + np.array([0.3 * k, 0.1 * k, 0.25 * k]))
        pose(P, top, (0.2 * k, -0.15 + 0.4 * k, 1), hf, amp0, lam0, 0.0, jaw=20 * k, flare=rest_flare + 0.5 * k, head_roll=15 * k)

    def death(P, t):
        # the neck crashes down to one side, the body straightens a little and rolls onto its flank, jaw agape
        fall = ramp(t, 0.1, 0.7); roll = ramp(t, 0.3, 1.0)
        down = G + np.array([0.45 * H, -0.95 * H, radius(Q, 0.2 * H)])
        top = top0 * (1 - fall) + down * fall + np.array([0, 0, 0.1 * H * math.sin(math.pi * fall) * 0.5])
        dtop = unit(np.array([0, -0.15, 1]) * (1 - fall) + np.array([0.5, -1.0, 0]) * fall)
        hf = unit(fwd0 * (1 - fall) + np.array([0.3, -1.0, -0.15]) * fall)
        pose(P, top, dtop, hf, amp0, lam0, 0.0, jaw=30 * ramp(t, 0.5, 0.9), flare=rest_flare * (1 - fall), relax=0.35 * fall,
             roll=80 * ease(roll), head_roll=60 * ease(roll))

    B.clip('Idle', 3.0, idle)
    B.clip('Walk', GW['T'], slither(GW))
    B.clip('Run', GR['T'], slither(GR))
    B.clip('Attack', 1.3, attack, loop=False)
    B.clip('Hit', 0.4, hit, loop=False)
    B.clip('Death', 1.2, death, loop=False)
