"""
Veilspire: the wayfarer's armour sets and kimono (Author: Claude), modelled for build_outfits.py with outfit_kit.py.

His own clothes are a scan with nothing under them, so a body piece brings its own: a kimono over his torso and arms,
down to the forearms (his bracers or an arm piece take over there) and into the waist (his hakama or a legs piece
there). Over it, per set, the armour: a cuirass (do) of bands or laced lames round a barrel a little out from the
kimono, the tassets (kusazuri) hanging from it round the hips, the shoulder straps, and for the heavier sets shoulder
guards (sode) hanging outside the upper arms. An arm piece is a sleeve over the forearm with its plates and a guard
over the back of the hand; a legs piece is the trousers, leggings and straw sandals of the farmer's figure (Triverse,
on his skeleton: build_outfits.farmer_legs) with shin guards over the leggings and, for the heavier sets, a laced apron
over the thighs.

Nothing scanned exists of his body under the poncho: TORSO is his torso by height, as wide and deep as the clothed
figures on his skeleton (the hero, Hayame) less their cloth; the arms follow his bones. A mannequin of it (torso, neck,
arms to the wrists, joined by a voxel remesh) is weighted to his bones by Blender's bone heat, and the kimono and the
plates over it take their weights from it.

Blender's frame: +x his left, -y his front, z up, metres. Angles t round him: 0 his front, pi/2 his left.
"""
import math

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

import outfit_kit as K

TWO_PI = 2 * math.pi
# his torso: z, half-width, front y, back y, squareness (2 an ellipse, more a box)
TORSO = [(0.94, 0.152, -0.120, 0.110, 2.6), (1.00, 0.151, -0.122, 0.106, 2.6), (1.06, 0.146, -0.124, 0.096, 2.5),
         (1.12, 0.141, -0.126, 0.087, 2.4), (1.20, 0.147, -0.131, 0.083, 2.4), (1.28, 0.158, -0.139, 0.085, 2.4),
         (1.35, 0.166, -0.135, 0.086, 2.6), (1.41, 0.178, -0.118, 0.078, 3.0), (1.45, 0.192, -0.099, 0.064, 3.2),
         (1.48, 0.166, -0.089, 0.052, 2.8), (1.50, 0.108, -0.081, 0.040, 2.2), (1.53, 0.070, -0.076, 0.022, 2.0)]
_TZ = np.array([r[0] for r in TORSO]); _TV = np.array([r[1:] for r in TORSO])


def section(z):
    """His torso's section at height z: (half-width, front y, back y, squareness)."""
    return tuple(np.interp(z, _TZ, _TV[:, k]) for k in range(4))


def torso_pt(z, t, off=0.0, sec=None):
    """The point at angle t round a section (his own at z, or sec), off metres out."""
    a, fy, by, n = sec or section(z)
    yc, b = (fy + by) / 2, (by - fy) / 2; s, c = math.sin(t), math.cos(t)
    return Vector(((a + off) * math.copysign(abs(s) ** (2 / n), s), yc - (b + off) * math.copysign(abs(c) ** (2 / n), c), z))


def bone(arm, n, end='head'):
    b = arm.data.bones[n]; return Vector(b.head_local if end == 'head' else b.tail_local)


def arm_path(arm, s, root=0.075):
    """Root in the shoulder, shoulder, elbow, wrist: the line of one arm (s 'L' or 'R')."""
    sh, el, wr = bone(arm, f'upper_arm_{s}'), bone(arm, f'forearm_{s}'), bone(arm, f'forearm_{s}', 'tail')
    inward = Vector((-1 if s == 'L' else 1, 0, 0))
    return sh + inward * root + Vector((0, 0, 0.004)), sh, el, wr


def along(pts, u):
    """The point a fraction u along a polyline (by length)."""
    L = [0.0]
    for i in range(1, len(pts)): L.append(L[-1] + (pts[i] - pts[i - 1]).length)
    s = u * L[-1]
    for i in range(1, len(pts)):
        if s <= L[i] or i == len(pts) - 1:
            f = (s - L[i - 1]) / max(1e-9, L[i] - L[i - 1]); return pts[i - 1].lerp(pts[i], min(1.0, f))


def polylen(pts):
    return sum((pts[i] - pts[i - 1]).length for i in range(1, len(pts)))


NOATLAS = {'i': 0}


# ------------------------------------------------------------------ the mannequin: the weights' source
def mannequin(arm):
    """His body under the clothes, closed, weighted to his bones by bone heat: what the kimono and plates copy their
    weights from. Torso from TORSO, a neck, the arms to the wrists along his bones."""
    Z0, Z1 = 0.9, 1.53
    parts = [K.grid('mq_t', lambda u, v: tuple(torso_pt(Z1 + (Z0 - Z1) * v, (u - 0.5) * TWO_PI)), 48, 40, NOATLAS, closed=True)]
    parts.append(K.tube('mq_n', [(0, -0.05, 1.46), (0, -0.06, 1.56), (0, -0.075, 1.64)], 0.058, NOATLAS, sides=16))
    for s in 'LR':
        pts = arm_path(arm, s, 0.07)
        rad = lambda u: 0.058 - 0.012 * u if u < 0.45 else 0.046 - 0.012 * (u - 0.45) / 0.55
        parts.append(K.tube(f'mq_a{s}', [along(pts, i / 24) for i in range(25)], rad, NOATLAS, sides=16))
    for o in parts:
        bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.holes_fill(bm, edges=bm.edges, sides=0); bm.to_mesh(o.data); bm.free()
    m = K.join(parts, 'Mannequin')
    r = m.modifiers.new('R', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = 0.008
    sm = m.modifiers.new('S', 'SMOOTH'); sm.factor = 0.6; sm.iterations = 6
    bpy.ops.object.select_all(action='DESELECT'); m.select_set(True); bpy.context.view_layer.objects.active = m
    for md in list(m.modifiers): bpy.ops.object.modifier_apply(modifier=md.name)
    keep = {b.name: b.use_deform for b in arm.data.bones}
    for b in arm.data.bones: b.use_deform = b.name in DEFORM
    bpy.ops.object.select_all(action='DESELECT'); m.select_set(True); arm.select_set(True); bpy.context.view_layer.objects.active = arm
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    for b in arm.data.bones: b.use_deform = keep[b.name]
    n0 = sum(1 for v in m.data.vertices if not v.groups)
    print('MANNEQUIN', len(m.data.vertices), 'verts,', n0, 'without weights')
    m.hide_render = True
    return m


DEFORM = ['hips', 'spine', 'chest', 'neck', 'head', 'shoulder_L', 'upper_arm_L', 'forearm_L', 'hand_L', 'shoulder_R', 'upper_arm_R',
          'forearm_R', 'hand_R', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']


# ------------------------------------------------------------------ the kimono under everything
def kimono(A, arm, S, skirt=False):
    """The kimono: its body from the waist (z_bot) to the collar round his neck, folds settling down it; sleeves from
    inside the shoulder to over the top of his forearm; the collar's two bands crossing on his chest, his left over his
    right. S: the set's colours and cloth. skirt: hanging on over the hips (a kimono worn without a cuirass)."""
    P = []
    z_bot, z_top = (0.80 if skirt else 0.99), 1.515
    def body(u, v):
        t = (u - 0.5) * TWO_PI; z = z_top + (z_bot - z_top) * v
        drape = 0.0035 * math.sin(t * 9 + z * 6) * max(0.0, 1.3 - z) * 2 + 0.002 * math.sin(t * 23 + z * 40) * max(0.0, 1.25 - z)
        sk = 0.0
        if skirt and z < 1.06:                         # (hanging free below the sash: out over the hips, folds deepening)
            k = (1.06 - z) / 0.26; sk = 0.03 * k + 0.012 * k * math.sin(t * 6 + 1.3) + 0.008 * k * math.sin(t * 13)
        sec = section(max(z, 0.94)) if not skirt or z >= 1.06 else section(1.0)
        return tuple(torso_pt(z, t, 0.011 + drape + sk, sec))
    rb = A.rect(1.05, z_top - z_bot + 0.06, 'cloth', color=S['kimono'], seed=S['seed'], dirt=0.12 if skirt else 0.0,
                patches=S.get('patches', 0), patch_colors=S.get('patch_colors', ['#4a5060']), sashiko=S.get('sashiko', 0),
                fray='b' if skirt else '', weave=0.0018)
    P.append(K.grid('ki_body', body, 72, 34 if skirt else 26, rb, closed=True))
    for s in 'LR':
        pts = arm_path(arm, s, 0.06); end = 0.56            # (to over the top of the forearm, the bracer's top)
        line = [along(pts, end * i / 30) for i in range(31)]
        def rad(u, v, s=s):                            # (snug: the folds slant round it, bunch at the elbow, and it hangs looser below)
            el = math.exp(-((u - 0.72) / 0.12) ** 2)
            return (0.054 - 0.006 * u + 0.008 * max(0.0, 0.18 - u) / 0.18 + 0.003 * el
                    + 0.0012 * math.sin(TWO_PI * (2 * v + 5.5 * u) + (1.3 if s == 'L' else 0.4)) * (0.4 + el)
                    + 0.0008 * math.sin(TWO_PI * (3 * v - 8 * u)) * (1 - u) + 0.003 * max(0.0, math.cos(TWO_PI * v)) * u)
        rs = A.rect(polylen(line), TWO_PI * 0.058, 'cloth', color=S['kimono'], seed=S['seed'] + (1 if s == 'L' else 2),
                    patches=(S.get('patches', 0) + 1) // 3, patch_colors=S.get('patch_colors', ['#4a5060']), sashiko=S.get('sashiko', 0),
                    fray='r', weave=0.0018, dirt=0.05, dirt_edge='r', creases=1)
        P.append(K.tube(f'ki_sleeve{s}', line, rad, rs, sides=18))
    # the collar: his left lapel over his right, from behind his neck to the sash; the under one only to where it crosses
    def lapel(side, z_end, t_end):
        pts = []
        for i in range(17):
            k = i / 16; z = 1.505 + (z_end - 1.505) * k
            t = side * (1.3 - 1.25 * k ** 0.8) if k < 0.85 else side * 0.05 + (t_end - side * 0.05) * (k - 0.85) / 0.15
            if i == 0: t = side * 2.2
            pts.append(torso_pt(z, t, 0.016 + 0.004 * (1 - k)))
        return pts
    for side, z_end, t_end, nm in ((1, 1.1, -0.45, 'over'), (-1, 1.3, 0.05, 'under')):
        pts = lapel(side, z_end, t_end)
        rc = A.rect(polylen(pts), 0.05, 'cloth', color=S['collar'], seed=S['seed'] + 5, weave=0.0012)
        P.append(K.tube(f'ki_collar_{nm}', pts, 0.024, rc, sides=6, flat=0.14))
    back = [torso_pt(1.506, t, 0.017) for t in np.linspace(2.2, TWO_PI - 2.2, 9)]
    rc = A.rect(polylen(back), 0.05, 'cloth', color=S['collar'], seed=S['seed'] + 6, weave=0.0012)
    P.append(K.tube('ki_collar_back', back, 0.022, rc, sides=6, flat=0.14))
    if S.get('belt'):                                   # (a sash, or a rope, at the waist)
        kind, col, w = S['belt']
        ring = [torso_pt(1.075, t, 0.026 if skirt else 0.02, section(1.075)) for t in np.linspace(0, TWO_PI, 49)[:-1]]
        rr = A.rect(polylen(ring + [ring[0]]), w * 2, kind, color=col, seed=S['seed'] + 7)
        P.append(K.tube('ki_belt', ring, w, rr, sides=8, closed=True, flat=0.35 if kind == 'cloth' else 1.0, up=(0, 0, 1)))
    for o in P: K.smooth_normals(o)
    return P


# ------------------------------------------------------------------ the cuirass, its tassets, straps and guards
def do_sec(z):
    """The cuirass's own section at z: a barrel (no waist: it stands on the hips), as broad as his chest."""
    lo = section(1.25); hi = section(min(z, 1.36))
    return (max(lo[0], hi[0]), min(lo[1], hi[1]), max(lo[2], hi[2]), max(lo[3], 2.6))


def do_top(t, front=1.40, back=1.43, side=1.27):
    """The cuirass's upper edge: high over the chest and back, low under the arms."""
    c = math.cos(t); return side + ((front if c > 0 else back) - side) * abs(c) ** 1.6


def band(name, rect, zt, zb, off, t0=-math.pi, t1=math.pi, nu=64, flare=0.006, thick=0.003, sec=do_sec, top=None):
    """One plate band of the cuirass between heights zt (or top(t)) and zb, off metres out from its barrel, its lower
    edge a little further out (the band under it tucks behind)."""
    full = t1 - t0 >= TWO_PI - 1e-6
    def fn(u, v):
        t = t0 + (t1 - t0) * u; ztop = top(t) if top else zt; z = ztop + (zb - ztop) * v
        return tuple(torso_pt(z, t, off + flare * v, sec(z)))
    o = K.grid(name, fn, nu, 3, rect, closed=full)
    if thick: K.thicken(o, thick)
    return o


def cuirass(A, S):
    """The cuirass: S['do_bands'] heights from the bottom up to the top plate (its edge do_top), each a painted plate."""
    P = []; zs = S['do_bands']; off = S.get('do_off', 0.03)
    for k in range(len(zs)):
        zb = zs[k]; zt = zs[k + 1] + 0.012 if k + 1 < len(zs) else None
        h = (zt or 1.42) - zb; per = 1.1
        rect = A.rect(per, h + 0.01, **S['do_paint'](k, len(zs)))
        P.append(band(f'do_{k}', rect, zt, zb, off + 0.004 * (len(zs) - k), top=(None if zt else (lambda t: do_top(t, *S.get('do_edge', (1.40, 1.43, 1.27))))),
                      flare=0.004, thick=0.004))
    return P


def kusazuri(A, S):
    """The tassets: S['kusa'] = (number of panels, lames each, lame height, gap between panels in radians), hung round
    the hips from the cuirass's foot, each further out than the one above (a skirt of plates)."""
    n, nl, lh, gap = S['kusa']; P = []; zb0 = S['do_bands'][0] + 0.02; off = S.get('do_off', 0.03) + 0.012
    for p in range(n):
        tc = p * TWO_PI / n if n % 2 else (p + 0.5) * TWO_PI / n   # (odd: one panel at his front; even: two, either side)
        hw = math.pi / n - gap / 2
        for k in range(nl):
            zt = zb0 - k * (lh - 0.012); zb = zt - lh
            fl = lambda z: (zb0 - z) * 0.32
            def fn(u, v, zt=zt, zb=zb, tc=tc, hw=hw):
                t = tc - hw + 2 * hw * u; z = zt + (zb - zt) * v
                return tuple(torso_pt(z, t, off + fl(z) + 0.004 * v, do_sec(1.1)))
            w = 2 * hw * 0.17
            rect = A.rect(w * (1 + 0.3 * k / max(1, nl - 1)), lh + 0.01, **S['kusa_paint'](k, nl))
            o = K.grid(f'ks_{p}_{k}', fn, 14, 2, rect); K.thicken(o, 0.004); P.append(o)
    return P


def straps(A, S):
    """The shoulder straps (watagami): over each shoulder from the back plate's top to the front plate's."""
    P = []
    for s, sg in (('L', 1), ('R', -1)):
        pts = [torso_pt(1.415, sg * (math.pi - 0.62), 0.04), torso_pt(1.465, sg * 2.05, 0.034), torso_pt(1.497, sg * 1.62, 0.026),
               torso_pt(1.48, sg * 1.05, 0.03), torso_pt(1.40, sg * 0.62, 0.04)]
        line = [along(pts, i / 16) for i in range(17)]
        r = A.rect(polylen(line), 0.07, **S['strap_paint'])
        P.append(K.tube(f'wg_{s}', line, 0.032, r, sides=8, flat=0.16))
    return P


def sode(A, arm, S):
    """The shoulder guards: S['sode'] = (lames, width radians round the arm, length m, gap from the arm): curved panels
    hanging outside the upper arms from over the shoulder point, flaring out toward the foot."""
    nl, wid, L, gap = S['sode']; P = []
    for s in 'LR':
        sh, el = bone(arm, f'upper_arm_{s}'), bone(arm, f'forearm_{s}')
        ax = ((el - sh).normalized() + Vector((0, 0, -1))).normalized()   # (hanging half way between the arm and plumb)
        out = Vector((1 if s == 'L' else -1, 0, 0)); out = (out - ax * out.dot(ax)).normalized()
        fwd = ax.cross(out) * (1 if s == 'L' else -1)
        top = sh + Vector((0, 0, 0.01))
        lh = L / nl + 0.012
        for k in range(nl):
            def fn(u, v, k=k):
                d = (k * (lh - 0.012) + v * lh); a = (u - 0.5) * wid
                rr = gap + 0.03 * (d / L) ** 1.3 + 0.004 * v - 0.012 * (1 - math.cos(a))   # (its edges curl in round the arm)
                return tuple(top + ax * d + (out * math.cos(a) + fwd * math.sin(a)) * rr + out * 0.004 * k)
            rect = A.rect(wid * gap * 1.3, lh + 0.01, **S['sode_paint'](k, nl))
            o = K.grid(f'sd_{s}{k}', fn, 12, 2, rect); K.thicken(o, 0.004); P.append(o)
    return P


# ------------------------------------------------------------------ arms: the forearm guards
def kote(A, arm, S):
    """A sleeve over the forearm from the elbow to the wrist (over his bracers' place), its plates along the outer
    side (S['kote_plates'] = (count, width m, painter)) and a guard over the back of the hand."""
    C, H = [], []
    for s, sg in (('L', 1), ('R', -1)):
        el, wr = bone(arm, f'forearm_{s}'), bone(arm, f'forearm_{s}', 'tail'); ax = (wr - el).normalized()
        out = Vector((sg, 0, 0)); out = (out - ax * out.dot(ax)).normalized(); fwd = ax.cross(out) * sg
        top = el - ax * 0.02
        line = [top.lerp(wr + ax * 0.012, i / 20) for i in range(21)]
        rad = lambda u, v: 0.06 - 0.012 * u + 0.0025 * math.sin(TWO_PI * (2 * v + 6 * u)) * (1 - u) * S.get('kote_folds', 1.0)
        rc = A.rect(polylen(line), TWO_PI * 0.06, **S['kote_cloth'])
        C.append(K.tube(f'kt_sl{s}', line, rad, rc, sides=14))
        n, w, paint = S['kote_plates']
        for i in range(n):
            a = (i - (n - 1) / 2) * (w / 0.07) * 1.05
            def fn(u, v, a=a):
                p = top.lerp(wr, 0.1 + 0.82 * v); r = 0.06 - 0.012 * (0.1 + 0.82 * v) + 0.005
                aa = a + (u - 0.5) * (w / r)
                return tuple(p + (out * math.cos(aa) + fwd * math.sin(aa)) * (r + 0.0015 * math.cos((u - 0.5) * math.pi)))
            rp = A.rect(w, (wr - top).length * 0.82, **paint(i))
            o = K.grid(f'kt_pl{s}{i}', fn, 4, 8, rp); K.thicken(o, 0.003); H.append(o)
        # the hand guard (tekko): down the back of the hand from the wrist
        hb, ht = bone(arm, f'hand_{s}'), bone(arm, f'hand_{s}', 'tail'); hx = (ht - hb).normalized()
        hout = Vector((sg, 0, 0)); hout = (hout - hx * hout.dot(hx)).normalized(); hf = hx.cross(hout) * sg
        def tek(u, v):
            p = hb + hx * (-0.01 + 0.085 * v); a = (u - 0.5) * 1.6
            return tuple(p + (hout * math.cos(a) + hf * math.sin(a)) * (0.042 + 0.006 * v) + hout * 0.004)
        rt = A.rect(0.08, 0.09, **S['tekko_paint'])
        o = K.grid(f'kt_tk{s}', tek, 6, 6, rt); K.thicken(o, 0.003); H.append(o)
    for o in C + H: K.smooth_normals(o)
    return C, H


# ------------------------------------------------------------------ legs: shin guards and thigh apron
def suneate(A, arm, S, leg_tree):
    """Shin guards: S['sune'] = (splints, half-span radians round the front, painter) strapped round the shin from under
    the knee to the ankle, each splint out from the leggings under it (measured on the legs: leg_tree)."""
    n, span, paint = S['sune']; P = []
    for s, sg in (('L', 1), ('R', -1)):
        kn, an = bone(arm, f'shin_{s}'), bone(arm, f'shin_{s}', 'tail'); ax = (an - kn).normalized()
        fwd = Vector((0, -1, 0)); fwd = (fwd - ax * fwd.dot(ax)).normalized(); side = ax.cross(fwd) * -1
        z0, z1 = 0.1, 0.86
        def surf(v, a):
            p = kn.lerp(an, z0 + (z1 - z0) * v); d = fwd * math.cos(a) + side * math.sin(a)
            return p, d, K.radius_at(leg_tree, p, d, 0.25)
        R = {}
        for i in range(n + 1):
            for j in range(9):
                a = -span + 2 * span * i / n; R[i, j] = surf(j / 8, a)[2]
        rmax = max(R.values())
        for i in range(n):
            a0, a1 = -span + 2 * span * i / n + 0.03, -span + 2 * span * (i + 1) / n - 0.03
            def fn(u, v, a0=a0, a1=a1):
                a = a0 + (a1 - a0) * u; p, d, r = surf(v, a)
                return tuple(p + d * (max(r, 0.055) + 0.012 + 0.002 * math.cos((u - 0.5) * math.pi)))
            rp = A.rect((a1 - a0) * 0.08, (z1 - z0) * (an - kn).length, **paint(i))
            o = K.grid(f'sn_{s}{i}', fn, 3, 10, rp); K.thicken(o, 0.003); P.append(o)
        # the cloth they are sewn to, and the ties round the calf
        tie = S.get('sune_tie', '#2a2a30')
        for zz in (0.18, 0.78):
            p = kn.lerp(an, zz); ring = []
            for k in range(20):
                a = k / 20 * TWO_PI; d = fwd * math.cos(a) + side * math.sin(a)
                ring.append(p + d * (max(K.radius_at(leg_tree, p, d, 0.25), 0.05) + (0.017 if abs(math.remainder(a, TWO_PI)) < span else 0.006)))
            rr = A.rect(polylen(ring + [ring[0]]), 0.02, 'braid', color=tie, seed=90)
            P.append(K.tube(f'sn_tie{s}{zz}', ring, 0.005, rr, sides=6, closed=True))
    for o in P: K.smooth_normals(o)
    return P


def haidate(A, arm, S, leg_tree):
    """The thigh apron: two laced panels from the waist down over the front of each thigh, S['haidate'] = (lames,
    half-span radians, painter)."""
    nl, span, paint = S['haidate']; P = []
    for s, sg in (('L', 1), ('R', -1)):
        hp, kn = bone(arm, f'thigh_{s}'), bone(arm, f'thigh_{s}', 'tail'); ax = (kn - hp).normalized()
        fwd = Vector((0, -1, 0)); fwd = (fwd - ax * fwd.dot(ax)).normalized(); side = ax.cross(fwd) * -1
        c0 = sg * 0.35
        for k in range(nl):
            v0, v1 = 0.12 + k * 0.68 / nl, 0.12 + (k + 1) * 0.68 / nl + 0.03
            def fn(u, v, v0=v0, v1=v1):
                w = v0 + (v1 - v0) * v; a = c0 + (u - 0.5) * 2 * span; p = hp.lerp(kn, w); d = fwd * math.cos(a) + side * math.sin(a)
                return tuple(p + d * (max(K.radius_at(leg_tree, p, d, 0.3), 0.1) + 0.016 + 0.01 * w + 0.004 * v))
            rp = A.rect(2 * span * 0.13, (v1 - v0) * (kn - hp).length, **paint(k, nl))
            o = K.grid(f'hd_{s}{k}', fn, 10, 2, rp); K.thicken(o, 0.003); P.append(o)
        # the apron's waist cord up to the sash
        top = [hp.lerp(kn, 0.12) + (fwd * math.cos(c0 + a) + side * math.sin(c0 + a)) * 0.15 for a in (-span, 0, span)]
        rr = A.rect(0.3, 0.02, 'braid', color=S.get('sune_tie', '#2a2a30'), seed=91)
        P.append(K.tube(f'hd_cord{s}', top, 0.004, rr, sides=5))
    for o in P: K.smooth_normals(o)
    return P


# ------------------------------------------------------------------ weights
def kusa_weights(co):
    """The tassets hang from the hips; low down, the side ones go a little with the thigh under them."""
    t = max(0.0, min(1.0, (1.05 - co.z) / 0.3)); side = max(-1.0, min(1.0, co.x / 0.15))
    w = {'hips': 1 - 0.5 * t}
    if side > 0.2: w['thigh_L'] = 0.5 * t * side
    elif side < -0.2: w['thigh_R'] = 0.5 * t * -side
    else: w['thigh_L'] = w['thigh_R'] = 0.15 * t
    return w


def sode_weights(s):
    def fn(co):
        t = max(0.0, min(1.0, (1.5 - co.z) / 0.28))
        return {f'shoulder_{s}': 0.6 * (1 - t), f'upper_arm_{s}': 0.4 + 0.6 * t}
    return fn


def thigh_weights(s):
    def fn(co):
        t = max(0.0, min(1.0, (1.0 - co.z) / 0.25)); return {'hips': 1 - t, f'thigh_{s}': t}
    return fn


# ------------------------------------------------------------------ the sets
LEATHER, RIVET = '#3b2416', '#8a7a5a'


def _lames(lacquer, lace, style='kebiki', scale=0.02, head=0.3, hem_color='#b8302a', white_hem=False):
    """A painter for laced lames: the last (lowest) one of each panel hemmed with cross-knots, white-laced if white_hem."""
    def paint(k, n):
        last = k == n - 1
        return dict(kind='lames', lacquer=lacquer, lace=['#e8e0d0'] if (white_hem and last) else lace, style=style, scale=scale,
                    head=head, hem=last, hem_color=hem_color, seed=200 + k * 7 + len(lace))
    return paint


SETS = {
    # the foot soldier's: a cuirass of hardened hide in riveted bands, the top plate black with the spire in gold; five
    # tassets of three hide lames laced in indigo cord; hide splints on the forearms and shins
    'do': dict(seed=100, kimono='#2c3548', collar='#1a2030',
               do_bands=[1.04, 1.10, 1.16, 1.22, 1.29], do_off=0.028,
               do_paint=lambda k, n: (dict(kind='lacquer', color='#16120f', under='#4a2a18', wear=0.45, wear_edges='b', bevel='b', seed=101,
                                           crest=[[0.5, 0.42, 0.075]], crest_color='#c8a048')
                                      if k == n - 1 else dict(kind='leather', color=LEATHER, edges='tb', seed=101 + k, rivets=[[0.3, 0.045, 0.003, RIVET]])),
               kusa=(5, 3, 0.085, 0.1), kusa_paint=_lames(LEATHER, ['#1f2a4a'], 'plate', 0.06, 0.18),
               strap_paint=dict(kind='leather', color='#2e1c12', seed=120),
               kote_cloth=dict(kind='cloth', color='#232b3c', seed=130, weave=0.0016),
               kote_plates=(3, 0.024, lambda i: dict(kind='leather', color=LEATHER, edges='lr', seed=131 + i,
                                                     rivets=[[0.08, 0.03, 0.0025, RIVET], [0.92, 0.03, 0.0025, RIVET]])),
               tekko_paint=dict(kind='leather', color=LEATHER, seed=135, rivets=[[0.3, 0.03, 0.0025, RIVET]]),
               sune=(3, 1.2, lambda i: dict(kind='leather', color=LEATHER, edges='tblr', seed=140 + i,
                                            rivets=[[0.06, 0.03, 0.0025, RIVET], [0.94, 0.03, 0.0025, RIVET]])),
               sune_tie='#1f2a4a', hard=(0.55, 0.0)),
    # the lamellar: rows of small black-lacquered scales laced close in deep indigo (kon-ito), seven tassets of four,
    # shoulder guards of five; mail and iron splints on the forearms, a laced apron over the thighs, iron shin splints
    'kozane': dict(seed=300, kimono='#22262f', collar='#141820',
                   do_bands=[1.04, 1.095, 1.15, 1.205, 1.26, 1.315], do_off=0.03,
                   do_paint=lambda k, n: (dict(kind='lacquer', color='#121010', under='#3a3430', wear=0.4, wear_edges='b', bevel='b', seed=301,
                                               crest=[[0.5, 0.45, 0.06]], crest_color='#b89a50')
                                          if k == n - 1 else _lames('#141210', ['#23366e'], 'kebiki', 0.018, 0.38)(k, n + 99)),
                   kusa=(7, 4, 0.072, 0.05), kusa_paint=_lames('#141210', ['#23366e'], 'kebiki', 0.018, 0.38),
                   sode=(5, 1.9, 0.21, 0.075), sode_paint=_lames('#141210', ['#23366e'], 'kebiki', 0.018, 0.38),
                   strap_paint=dict(kind='leather', color='#1a1614', seed=320, thread='#5a6a9a'),
                   kote_cloth=dict(kind='chain', cloth='#1c2440', seed=330, pitch=0.011),
                   kote_plates=(3, 0.022, lambda i: dict(kind='iron', color='#262422', seed=331 + i, wear_edges='lr',
                                                         rivets=[[0.08, 0.03, 0.0022, None], [0.92, 0.03, 0.0022, None]])),
                   tekko_paint=dict(kind='iron', color='#262422', seed=335, rivets=[[0.25, 0.025, 0.0022, None]]),
                   sune=(5, 1.3, lambda i: dict(kind='iron', color='#262422', seed=340 + i, wear_edges='lr',
                                                rivets=[[0.05, 0.03, 0.0022, None], [0.95, 0.03, 0.0022, None]])),
                   sune_tie='#23366e', haidate=(4, 0.7, _lames('#141210', ['#23366e'], 'kebiki', 0.014, 0.3)), hard=(0.42, 0.1)),
    # the great armour of the Ember Dojo: black lames laced scarlet (hi-odoshi), each panel's foot laced white with red
    # cross-knots; a stencilled hide panel over the front; great shoulder guards; gilt rivets on the shin plates
    'oyoroi': dict(seed=500, kimono='#4a1a16', collar='#2a0e0a',
                   do_bands=[1.04, 1.095, 1.15, 1.205, 1.26, 1.315], do_off=0.032,
                   do_paint=lambda k, n: (dict(kind='lacquer', color='#121010', under='#4a2a18', wear=0.35, wear_edges='b', bevel='tb', seed=501,
                                               crest=[[0.5, 0.45, 0.07]], crest_color='#d8b050')
                                          if k == n - 1 else _lames('#141210', ['#b8241c'], 'kebiki', 0.018, 0.38)(k, n + 99)),
                   front=dict(kind='leather', color='#6a4a2a', edges='lr', seed=510, stitch=False,
                              crest=[[x, y, 0.05] for x in (0.2, 0.5, 0.8) for y in (0.18, 0.5, 0.82)], crest_color='#2a1a10'),
                   kusa=(4, 5, 0.07, 0.05), kusa_paint=_lames('#141210', ['#b8241c'], 'kebiki', 0.018, 0.38, white_hem=True),
                   sode=(7, 2.1, 0.30, 0.08), sode_paint=_lames('#141210', ['#b8241c'], 'kebiki', 0.018, 0.388, white_hem=True),
                   strap_paint=dict(kind='leather', color='#5a3a22', seed=520, rivets=[[0.5, 0.05, 0.003, '#d8b050']]),
                   kote_cloth=dict(kind='chain', cloth='#5a1a14', seed=530, pitch=0.011),
                   kote_plates=(3, 0.022, lambda i: dict(kind='lacquer', color='#121010', under='#4a2a18', wear=0.3, wear_edges='lr', seed=531 + i)),
                   tekko_paint=dict(kind='lacquer', color='#121010', seed=535, crest=[[0.5, 0.5, 0.04]], crest_color='#d8b050'),
                   sune=(5, 1.3, lambda i: dict(kind='iron', color='#1c1a18', seed=540 + i, wear_edges='lr',
                                                rivets=[[0.05, 0.03, 0.0025, '#d8b050'], [0.95, 0.03, 0.0025, '#d8b050']])),
                   sune_tie='#b8241c', haidate=(5, 0.72, _lames('#141210', ['#b8241c'], 'kebiki', 0.014, 0.3, white_hem=True)), hard=(0.38, 0.12)),
    # the ronin's patched kimono: faded rust-brown hemp, patched with what was to hand and quilted in white running
    # stitches, hanging to the thigh over the trousers, tied with a straw rope; cloth wraps on the forearms
    'patched': dict(seed=700, kimono='#5a3c2a', collar='#2a1e18', patches=9, patch_colors=['#3e4656', '#6a5a44', '#4a3a30', '#2e3438'],
                    sashiko=0.016, belt=('braid', '#b8a070', 0.009), skirt=True,
                    kote_cloth=dict(kind='cloth', color='#8a8070', seed=730, weave=0.0012, dirt=0.06, dirt_edge='r', spiral=9), kote_folds=0.4,
                    kote_plates=(0, 0.02, None), tekko_paint=dict(kind='cloth', color='#8a8070', seed=735, weave=0.0012, spiral=3), hard=(0.88, 0.0)),
}
