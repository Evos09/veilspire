"""
Veilspire: the wayfarer's hats and helmets (Author: Claude), modelled for build_outfits.py with outfit_kit.py.

  Head_jingasa         a lacquered iron war hat: a shallow black cone, the spire crest in gold at its front, red
                       lacquer under the brim, a brass bead round the rim, a gilt rosette at the crown, the pad inside
  Head_kabuto (+__gilt) an iron helmet: a ribbed bowl with its visor, a four-lame neck guard laced scarlet and white
                       with its turnbacks at the temples, a gilt band and rosette and the gilded crescent crest
  Head_hood            a road hood of dark cloth: over the head and round the neck, the face open
  Head_hachimaki       a white cotton headband over his brow, the spire in red at the front, knotted behind, its tails
                       loose in the wind

All of them sit on his head as it is in his GLB (tilted back a little, so his face shows from the camera behind him) and
clear of it: each is lifted until every vertex of its inside is at least `GAP` over his head and hair. They move with
the head bone; the hood's skirt with the neck and chest under it, the headband's tails in the wind (_CLOTH).
"""
import math

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

import outfit_kit as K

C = Vector((0.0, -0.088, 1.78))      # his skull's middle, at the brow (measured: head bbox, the radial probe)
GAP = 0.006
TWO_PI = 2 * math.pi


def dir_a(a):
    """The horizontal way at angle a round him: 0 his front (-y), pi/2 his left (+x)."""
    return Vector((math.sin(a), -math.cos(a), 0.0))


def clearance(parts, tree):
    """The least gap between any vertex of parts and his head, along the way out from the skull's middle (negative:
    inside it). The head is star-shaped round C; a nearest-point test is fooled by the hair's inner shells."""
    best = 9.0
    for o in parts:
        for v in o.data.vertices:
            d = v.co - C; L = d.length
            if L < 1e-4: continue
            best = min(best, L - K.radius_at(tree, C, d, 0.4))
    return best


def lift_clear(check, parts, tree, gap=GAP, step=0.002, most=0.08):
    """Raise parts until the ones in check clear his head (tree) by gap."""
    up = 0.0
    while clearance(check, tree) < gap and up < most:
        for o in parts: K.xform(o, Matrix.Translation((0, 0, step)))
        up += step
    print('LIFT %.1f cm' % (up * 100))
    return up


def place(parts, tilt_deg, pivot):
    """Turn parts (built round the origin, z up) back by tilt about his left-right axis and set them at pivot."""
    M = Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(-tilt_deg), 4, 'X')
    for o in parts: K.xform(o, M)


# ------------------------------------------------------------------ the jingasa
def jingasa(A, head):
    R, H = 0.24, 0.105
    z_of = lambda v: H * (1 - v) ** 1.3
    au = lambda u: (u - 0.5) * TWO_PI                  # (u 0.5 his front, the seam behind)
    out = A.rect(TWO_PI * R, R * 1.05, 'lacquer', color='#141210', under='#5a2a18', wear=0.5, wear_edges='b', seed=21,
                 crest_polar=[0.5, 0.62, 0.075, R], crest_color='#c8a048')
    under = A.rect(TWO_PI * R, R, 'lacquer', color='#6a1612', under='#3a1810', wear=0.3, wear_edges='b', seed=22)
    rim = A.rect(TWO_PI * R, 0.03, 'gold', color='#9a7a3a', engrave=False, seed=23)
    knob = A.rect(0.08, 0.04, 'gold', color='#c8a04a', seed=24)
    pad = A.rect(TWO_PI * 0.075, TWO_PI * 0.013, 'cloth', color='#2a2622', seed=25, weave=0.0012)
    P = []
    P.append(K.grid('j_out', lambda u, v: (v * R * math.sin(au(u)), -v * R * math.cos(au(u)), z_of(v)), 48, 12, out, closed=True))
    P.append(K.grid('j_in', lambda u, v: (v * (R - 0.002) * math.sin(au(u)), -v * (R - 0.002) * math.cos(au(u)), z_of(v) - 0.004), 48, 12, under, closed=True, flip=True))
    P.append(K.tube('j_rim', [(R * math.sin(au(i / 48)), -R * math.cos(au(i / 48)), -0.0015) for i in range(48)], 0.0042, rim, sides=6, closed=True))
    P.append(K.xform(K.lathe('j_knob', [(0.0, 0.018), (0.008, 0.017), (0.016, 0.01), (0.024, 0.002), (0.026, -0.002)], knob, nu=16), Matrix.Translation((0, 0, H - 0.002))))
    zp = z_of(0.075 / R) - 0.004 - 0.013
    P.append(K.tube('j_pad', [(0.075 * math.sin(au(i / 32)), -0.075 * math.cos(au(i / 32)), zp) for i in range(32)], 0.013, pad, sides=8, closed=True))
    for o in P: K.smooth_normals(o)
    place(P, 8, Vector((C.x, C.y, 1.83)))
    lift_clear([P[1], P[4]], P, head)
    return {'Head_jingasa': (P, 'lacquer')}


# ------------------------------------------------------------------ the kabuto
def kabuto(A, head, lace=('#b8241c', '#b8241c', '#b8241c', '#e8e0d0')):
    z0, rx, ry, rz = 1.805 - C.z, 0.116, 0.127, 0.128   # (local: round C)
    au = lambda u: (u - 0.5) * TWO_PI
    ell = lambda a, s=1.0: Vector((rx * s * math.sin(a), -ry * s * math.cos(a), 0.0))
    ribs = 32

    def bowl(u, v):
        a = au(u); ph = 0.13 + v * (math.pi / 2 - 0.13)
        s = (a / TWO_PI * ribs) % 1.0; rib = math.exp(-((s - 0.5) / 0.09) ** 2) * min(1.0, v * 3)
        k = 1 + 0.035 * rib
        return (rx * k * math.sin(ph) * math.sin(a), -ry * k * math.sin(ph) * math.cos(a), z0 + rz * math.cos(ph))
    P, G = [], []
    bowl_r = A.rect(TWO_PI * 0.12, 0.2, 'lacquer', color='#1c1a18', under='#4a4038', wear=0.45, wear_edges='', seed=31, relief=0.6)
    P.append(K.grid('k_bowl', bowl, ribs * 4, 11, bowl_r, closed=True))
    # the gilt: band round the rim (koshimaki), rosette over the top hole (tehen)
    band = A.rect(TWO_PI * 0.122, 0.022, 'gold', color='#c09040', seed=32,
                  rivets=[[0.5, 0.03, 0.0022, None]])
    G.append(K.grid('k_band', lambda u, v: tuple(ell(au(u), 1.045) + Vector((0, 0, z0 + 0.016 - v * 0.024))), 96, 2, band, closed=True))
    ros = A.rect(0.1, 0.03, 'gold', color='#d0a84c', seed=33)
    G.append(K.xform(K.lathe('k_tehen', [(0.0, 0.006), (0.012, 0.006), (0.022, 0.002), (0.03, -0.004)], ros, nu=24),
                     Matrix.Translation((0, 0, z0 + rz * math.cos(0.13) + 0.002))))
    # the visor (mabizashi): out and down over his brow, black above, red beneath, a gilt edge
    vis_t = A.rect(0.2, 0.05, 'lacquer', color='#141210', under='#5a2a18', wear=0.5, wear_edges='b', seed=34)
    vis_b = A.rect(0.2, 0.05, 'lacquer', color='#6a1612', wear=0.2, wear_edges='b', seed=35)
    def visor(u, v, drop=0.0):
        a = (u - 0.5) * math.radians(150); L = 0.055 * max(0.0, math.cos(a / math.radians(75) * math.pi / 2)) ** 0.7
        base = ell(a, 1.05) + Vector((0, 0, z0 + 0.004 - drop))
        out = dir_a(a) * math.cos(math.radians(28)) - Vector((0, 0, math.sin(math.radians(28))))
        return tuple(base + out * (L * v) + Vector((0, 0, -0.012 * math.sin(math.pi * u) * v)))
    P.append(K.grid('k_vis_t', visor, 40, 6, vis_t))
    P.append(K.grid('k_vis_b', lambda u, v: visor(u, v, 0.004), 40, 6, vis_b, flip=True))
    G.append(K.tube('k_vis_e', [visor(i / 40, 1.0, 0.002) for i in range(41)], 0.0028, A.rect(0.22, 0.02, 'gold', color='#b08838', engrave=False, seed=36), sides=6))
    # the neck guard (shikoro): four lames, each further out and down, round the back from temple to temple
    for k in range(4):
        a0 = math.radians(78 - k * 6); zt = z0 - 0.002 - k * 0.04; zb = zt - 0.055
        st, sb = 1.05 + 0.17 * k, 1.05 + 0.17 * (k + 1) - 0.015
        span = TWO_PI - 2 * a0; length = span * 0.13 * (st + sb) / 2
        r = A.rect(length, 0.058, 'lames', lacquer='#161412', lace=[lace[k]], style='kebiki', scale=0.018, head=0.24, hem=(k == 3), seed=40 + k)
        def lame(u, v, a0=a0, zt=zt, zb=zb, st=st, sb=sb):
            a = a0 + u * (TWO_PI - 2 * a0); s = st + (sb - st) * v
            return tuple(ell(a, s) + Vector((0, 0, zt + (zb - zt) * v)))
        o = K.grid(f'k_shikoro{k}', lame, 56, 3, r); K.thicken(o, 0.003); P.append(o)
        if k < 2:   # the turnbacks (fukigaeshi): the lame's ends folded out and back beside his temples
            fr = A.rect(0.07, 0.06, 'lacquer', color='#141210', under='#5a2a18', wear=0.4, wear_edges='tblr', seed=46 + k,
                        crest=[[0.45, 0.5, 0.038]] if k == 0 else [], crest_color='#c8a048', bevel='tblr')
            for side in (1, -1):
                a_end = a0 if side > 0 else TWO_PI - a0
                def flap(u, v, a_end=a_end, side=side, zt=zt, zb=zb, st=st, sb=sb):
                    s = st + (sb - st) * v; base = ell(a_end, s) + Vector((0, 0, zt + (zb - zt) * v))
                    t = Vector((math.cos(a_end), math.sin(a_end), 0)) * -side   # (back along the lame)
                    out = dir_a(a_end); fold = math.radians(28 + 10 * v)
                    return tuple(base + (out * math.sin(fold) + t * math.cos(fold) * -1) * (0.065 * u) * (1 - 0.25 * v))
                f = K.grid(f'k_fuki{k}{side}', flap, 6, 4, fr, flip=(side < 0)); K.thicken(f, 0.003); P.append(f)
    # the crest (maedate): a gilded crescent, horns up, over the visor
    R1, R2, d = 0.14, 0.122, 0.055; cz = z0 + 0.012 + R1
    ca = math.acos((R1 ** 2 + d ** 2 - R2 ** 2) / (2 * R1 * d))      # (the horns: where the two circles cross, from up)
    ci = math.acos((R1 * math.cos(ca) - d) / R2)
    yf = -ry * 1.04
    def crescent(u, v):
        t, ti = ca + u * (TWO_PI - 2 * ca), ci + u * (TWO_PI - 2 * ci)   # (round the bottom from horn to horn)
        x = R2 * math.sin(ti) + (R1 * math.sin(t) - R2 * math.sin(ti)) * v
        z = cz + d + R2 * math.cos(ti) + (R1 * math.cos(t) - d - R2 * math.cos(ti)) * v
        return (x, yf - 0.012 + 0.09 * (z - (cz - R1)), z)
    cr = A.rect(0.42, 0.04, 'gold', color='#d8b050', seed=37)
    c = K.grid('k_crest', crescent, 48, 2, cr); K.thicken(c, 0.004, 0.0); G.append(c)
    hold = A.rect(0.05, 0.04, 'gold', color='#b88a3a', seed=38)
    G.append(K.grid('k_hold', lambda u, v: (-0.018 + 0.036 * u, yf - 0.002 - 0.004 * v, z0 + 0.012 + 0.03 * v + 0.0), 2, 2, hold))
    for o in P + G: K.smooth_normals(o)
    place(P + G, 6, C)
    lift_clear([P[0]] + [o for o in P if o.name.startswith('k_shikoro')], P + G, head)
    return {'Head_kabuto': (P, 'lacquer'), 'Head_kabuto__gilt': (G, 'gilt')}


# ------------------------------------------------------------------ the hood
def hood(A, head, wear_tree):
    """Over his head, open over the face and under the chin, its sides and back falling to his collar and resting on it:
    rows by elevation round C (each its surface's distance there, plus the cloth: looser behind, a seam ridge down the
    middle, folds bunched round the face), the low ones kept clear of whatever he wears at the neck (his scarf, the
    neck cloth under a coat)."""
    cw = 0.014
    E = np.radians(np.linspace(86, -66, 26))          # (elevations of the rows over the head)
    nu = 64
    ec, eh, aw = math.radians(-14), math.radians(40), math.radians(50)
    def open_at(e):                                   # (the face's opening: an arch over the brow, open under the chin)
        if e >= ec: return aw * math.sqrt(max(0.0, 1 - ((e - ec) / eh) ** 2))
        return aw * (1 - 0.18 * (ec - e) / (ec - E[-1]))
    ang = lambda e, i: open_at(e) + i / nu * (TWO_PI - 2 * open_at(e))
    unit = lambda e, a: Vector((math.cos(e) * math.sin(a), -math.cos(e) * math.cos(a), math.sin(e)))
    Rr = np.array([[max(K.radius_at(head, C, unit(e, ang(e, i))), 0.06) for i in range(nu + 1)] for e in E])
    for _ in range(5):                                # (cloth bridges the hollows: smoothed outward)
        S = Rr.copy(); S[1:-1, 1:-1] = (Rr[:-2, 1:-1] + Rr[2:, 1:-1] + Rr[1:-1, :-2] + Rr[1:-1, 2:]) / 4
        Rr = np.maximum(Rr, S)
    ax = Vector((0, -0.05, 0))
    def worn(z, a):                                   # (how far out what he wears reaches near (z, a): torn ends stick out)
        return max(K.radius_at(wear_tree, Vector((ax.x, ax.y, z + dz)), dir_a(a + da), 0.2) for dz in (-0.012, 0, 0.012) for da in (-0.08, 0, 0.08))   # (only what is at his neck)
    def clear_row(row, margin):                       # (a row pushed out of it, the push smoothed along the row)
        if min(p.z for p in row) > 1.69: return row
        n = len(row); A_ = [math.atan2(p.x - ax.x, -(p.y - ax.y)) for p in row]
        L = np.array([math.hypot(p.x - ax.x, p.y - ax.y) for p in row]); W = np.array([worn(p.z, a) + margin if p.z < 1.69 else 0 for p, a in zip(row, A_)])
        push = np.maximum(0, W - L)
        for _ in range(3): push[1:-1] = np.maximum(push[1:-1], (push[:-2] + push[2:]) * 0.45)
        return [Vector((ax.x, ax.y, p.z)) + Vector((math.sin(a), -math.cos(a), 0)) * (l + d) for p, a, l, d in zip(row, A_, L, push)]
    verts = []
    for j, e in enumerate(E):
        row = []
        for i in range(nu + 1):
            a = ang(e, i); o = open_at(e)
            behind = 0.5 - 0.5 * math.cos(a)
            loose = 0.012 * behind * max(0.0, math.sin(e + 0.5)) + 0.006 * max(0.0, math.sin(e))
            seam = 0.0035 * (math.exp(-(min(a, TWO_PI - a) / 0.045) ** 2) + math.exp(-((a - math.pi) / 0.045) ** 2)) * (e > math.radians(18))
            near = min(a - o, TWO_PI - o - a) if o > 0 else 9.0   # (round from the face's edge)
            bunch = 0.004 * math.sin(e * 22 + a * 3) * math.exp(-near / 0.25) + 0.0025 * math.sin(a * 9 + e * 4) * max(0.0, -math.sin(e))
            row.append(C + unit(e, a) * (Rr[j, i] + cw + loose + seam + bunch))
        verts.append(clear_row(row, cw))
    rect = A.rect(TWO_PI * 0.15, 0.32, 'cloth', color='#2c2a30', seed=51, dirt=0.04, dirt_edge='b', fray='lrb', weave=0.0014)
    nv = len(verts) - 1
    o = K.grid('h_hood', lambda u, v: tuple(verts[min(nv, round(v * nv))][min(nu, round(u * nu))]), nu, nv, rect)
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    top = [e for e in bm.edges if e.is_boundary and min(v.co.z for v in e.verts) > C.z + 0.08]
    if top: bmesh.ops.edgeloop_fill(bm, edges=top)
    bm.to_mesh(o.data); bm.free()
    K.orient(o, lambda c: (C.x, C.y, C.z) if c.z > 1.66 else (ax.x, ax.y, c.z))
    K.smooth_normals(o)
    return {'Head_hood': ([o], 'cloth')}


# ------------------------------------------------------------------ the hachimaki
def hachimaki(A, head, wear_tree):
    nu, w, th = 96, 0.034, 0.0045
    zf, zb = 1.822, 1.795
    pts = []
    for i in range(nu):
        a = math.pi + i / nu * TWO_PI                 # (from the back round to the back)
        zc = zf + (zb - zf) * (1 - math.cos(a)) / 2
        r = max(K.radius_at(head, Vector((C.x, C.y, zc + dz)), dir_a(a), 0.3) for dz in (-w / 2, -w / 4, 0, w / 4, w / 2))
        pts.append([a, zc, r])
    R_ = np.array([p[2] for p in pts])
    for _ in range(6): R_ = np.maximum(R_, (np.roll(R_, 1) + np.roll(R_, -1) + R_) / 3)
    path = [Vector((C.x, C.y, p[1])) + dir_a(p[0]) * (R_[i] + 0.0045) for i, p in enumerate(pts)]
    band = A.rect(TWO_PI * 0.1, w, 'cloth', color='#e6e0d2', seed=61, weave=0.0011, fray='tb', fray_color='#b8b0a0',
                  crest=[[0.5, 0.5, 0.026]], crest_color='#a82820')
    P = [K.tube('m_band', path, w / 2, band, sides=10, closed=True, flat=th / w, up=(0, 0, 1))]
    # the knot behind and its two tails
    back = path[0]; out = dir_a(math.pi)
    kn = A.rect(0.12, 0.03, 'cloth', color='#e0dacb', seed=62, weave=0.0011)
    knot = [back + out * 0.006 + Vector((0.016 * math.cos(t), 0.01 * math.sin(t) * 0 + 0.006 * math.sin(t), 0.012 * math.sin(t))) for t in np.linspace(0, TWO_PI, 16, endpoint=False)]
    P.append(K.tube('m_knot', knot, 0.009, kn, sides=8, closed=True))
    for side, L, sway in ((1, 0.23, 0.035), (-1, 0.19, -0.03)):
        tr = A.rect(L, w * 0.9, 'cloth', color='#e2dccd', seed=63 + side, weave=0.0011, fray='r', fray_color='#b0a898', dirt=0.06, dirt_edge='r')
        tail = []
        for k in range(12):
            t = k / 11; p = back + out * (0.012 + 0.05 * t ** 1.3) + Vector((side * 0.012 + sway * t, 0, -L * t))
            r_w = K.radius_at(wear_tree, Vector((0, -0.05, p.z)), dir_a(math.pi), 0.4)
            if p.z < 1.7: p.y = max(p.y, -0.05 + r_w + 0.02)
            tail.append(p)
        P.append(K.tube(f'm_tail{side}', tail, w * 0.42, tr, sides=6, flat=0.12, up=(1, 0, 0)))
    for o in P: K.smooth_normals(o)
    return {'Head_hachimaki': (P, 'cloth')}
