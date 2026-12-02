"""
Builds every Veilspire weapon (assets_src/weapons.json, written by tools/export_weapons.mjs from src/data/weapons.js) in
Blender: public/assets/weapons/<id>.glb and a transparent inventory icon, public/assets/icons/<id>.png, and lists them in
public/assets/manifest.json. The numbers in a weapon's `shape` are metres and are the ones the game fights with, so a long
blade here is a long reach there. Author: Claude (the blades' first version and the beast-folk's DETAILS: earlier work).

A weapon is its shape, not one model with another colour:
  blades: lofted real cross-sections along the sori (single-edged: spine, shinogi, hamon line, edge; double-edged: edges,
    bevels, flats and a fuller; wood: an oval). The hamon line moves with `hamon`, the tip follows `tip`, wear bites the edge.
  fittings: guards from a radial outline (`guard`), a grip by `wrap` (the diamonds of a silk tsuka, leather ridges, cord, bare
    wood), a pommel, a tassel.
  the other families: spear heads (leaf, long, crossed moons, cut bamboo), the naginata's blade on its pole, axe heads,
    the iron-studded club, the two limbs of a yumi (its string is drawn by the game: player/Weapons.js).

Coordinates (Blender): Z is the weapon's length: the right hand at the origin, the working end toward -Z, the tip at
z = -0.12 - len, the pommel or butt at z = grip - 0.08; X is across the blade: the edge at -X. glTF makes Z the game's +Y.

Keep a weapon to a few materials and about 2000 triangles: each material is two draws in the hand (the outline).

Run:  node tools/export_weapons.mjs
      blender -b -P tools/blender/build_weapons.py -- public/assets [id ...]
      blender -b -P tools/blender/build_weapons.py -- public/assets --lineup out.png [--only family,family]
"""
import sys, os, math, json, random
sys.path.insert(0, os.path.dirname(__file__))
import bpy
import lib
from lib import Builder, mat

BASE = os.path.abspath(lib.out_dir('public/assets'))  # absolute: Blender resolves relative render paths oddly
ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
WEAPONS = json.load(open(os.path.join(ROOT, 'assets_src', 'weapons.json'), encoding='utf-8'))
for sub in ('weapons', 'icons'): os.makedirs(os.path.join(BASE, sub), exist_ok=True)


def rgb(h): return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))
def hexcol(c): return '#%02x%02x%02x' % tuple(int(max(0, min(1, v)) * 255) for v in c)
def mix(a, b, k): return hexcol(tuple(x + (y - x) * k for x, y in zip(rgb(a), rgb(b))))


def faces_to_mesh(b, verts, faces, material, smooth=False):
    """A part from a shared vertex list: only the vertices these faces use (several materials share one loft)."""
    if not faces: return
    idx, out = {}, []
    for f in faces:
        for v in f:
            if v not in idx: idx[v] = len(out); out.append(verts[v])
    b.mesh(out, [tuple(idx[v] for v in f) for f in faces], material, smooth=smooth)


def loft(rings, cap0=True, cap1=True):
    """Rings of equal length -> vertices and a list per ring side: quads[k] are the faces on side k."""
    n = len(rings[0]); verts = [p for r in rings for p in r]; sides = [[] for _ in range(n)]
    for i in range(len(rings) - 1):
        for k in range(n):
            a, c = i * n + k, i * n + (k + 1) % n
            sides[k].append((a, c, c + n, a + n))
    caps = []
    if cap0: caps.append(tuple(range(n))[::-1])
    if cap1: caps.append(tuple((len(rings) - 1) * n + k for k in range(n)))
    return verts, sides, caps


def tube(b, stations, material, sides=8, smooth=True, cx=0.0, flat_caps=True):
    """A tube along Z: stations = [(z, rx, ry)], or (z, rx, ry, cx)."""
    rings = []
    for st in stations:
        z, rx, ry = st[:3]; c = st[3] if len(st) > 3 else cx
        rings.append([(c + rx * math.cos(k / sides * math.tau), ry * math.sin(k / sides * math.tau), z) for k in range(sides)])
    v, s, caps = loft(rings, flat_caps, flat_caps)
    faces_to_mesh(b, v, [f for side in s for f in side] + caps, material, smooth)


def plate(b, r_fn, z, thick, material, n=24, cx=0.0):
    """A guard: a prism whose outline is r_fn(angle)."""
    rt, rb = [], []
    for k in range(n):
        a = k / n * math.tau; r = r_fn(a)
        rb.append((cx + r * math.cos(a), r * math.sin(a), z - thick / 2)); rt.append((cx + r * math.cos(a), r * math.sin(a), z + thick / 2))
    v, s, caps = loft([rb, rt])
    faces_to_mesh(b, v, [f for side in s for f in side] + caps, material, True)
    return b


# ------------------------------------------------------------------ the blade
# From the game's camera a blade is mostly seen from behind, along its spine: a true 7 mm spine is a hairline at 5 m.
# Blades are drawn a little broader and much thicker than the real thing, so a sword reads as a sword from there.
READ, READ_TH = 1.18, 1.9


def off(S):
    """Single-edged blades lie with their width centred on the hand (the spine at +off, the edge at off - width)."""
    return S['width'] * 0.45 if S.get('section', 'single') != 'double' else 0.0


def prof(S, t):
    """Spine x (or the centre line, double-edged) and width at t (0 heel, 1 tip)."""
    L, W, cv = S['len'], S['width'], S.get('curve', 0) or 0
    sx = cv * t ** 1.6 * L * 0.9 + off(S)
    fl = S.get('flare')
    w = W * (0.8 + fl * math.sin(t * math.pi * 0.85)) if fl else W * (1 - (1 - S.get('taper', 0.75)) * t)
    w *= READ  # (see READ)
    tip = S.get('tip', 'kissaki')
    if tip == 'kissaki' and t > 0.9: w *= max(0.04, (1 - t) / 0.1) ** 0.55
    elif tip == 'spear' and t > 0.8: w *= max(0.02, (1 - t) / 0.2) ** 0.9
    elif tip == 'round' and t > 0.93: w *= math.sqrt(max(0.02, 1 - ((t - 0.93) / 0.07) ** 2))
    elif tip == 'clip' and t > 0.78:  # the spine falls to meet the edge
        u = (t - 0.78) / 0.22; k = min(0.97, u ** 1.3 * 0.97)
        sx -= w * k; w *= 1 - k
    elif tip == 'square' and t > 0.965: w *= 1 - (t - 0.965) / 0.035 * 0.4
    ric = (S.get('ricasso') or 0) / L
    if t < ric: w *= 0.62
    return sx, w


def hamon_at(style, t):
    if style == 'wave': return 0.7 + 0.07 * math.sin(t * 27)
    if style == 'flame': return 0.62 + 0.2 * abs(math.sin(t * 17 + t * t * 9)) ** 1.6
    if style == 'bolt': return 0.62 + 0.2 * abs(((t * 7.5) % 1) * 2 - 1)
    if style == 'straight': return 0.74
    return 0.93  # none: only a narrow ground edge


def blade(b, S, P, z0=-0.12):
    L = S['len']; sec = S.get('section', 'single'); wear = S.get('wear', 0) or 0
    rnd = random.Random(sum(map(ord, S.get('_id', 'x'))))
    if sec == 'wood':
        N = 16; rings = []
        for i in range(N + 1):
            t = i / N; sx, w = prof(S, t); a, c = w / 2, max(0.002, w * 0.36); cx = sx - w / 2
            rings.append([(cx + a * math.cos(k / 8 * math.tau), c * math.sin(k / 8 * math.tau), z0 - t * L) for k in range(8)])
        v, s, caps = loft(rings)
        main, dark = [], []
        for side in s:
            run = 0
            for f in side:  # long dark streaks of grain along the blade
                run = run - 1 if run > 0 else (rnd.randint(2, 5) if rnd.random() < 0.3 else 0)
                (dark if (run > 0 and S.get('grain')) else main).append(f)
        faces_to_mesh(b, v, main + caps, P['blade'], False)
        faces_to_mesh(b, v, dark, P['grain'], False)
        return
    bites = {}
    if wear:  # the edge is chewed: a few rings stand back from the line
        for _ in range(int(wear * 9)): bites[rnd.randint(2, 28)] = rnd.uniform(0.06, 0.2) * wear + 0.04
    if sec == 'double':
        N = 18; rings = []; fuller = S.get('fuller')
        for i in range(N + 1):
            t = i / N; cx, w = prof(S, t); th = max(0.006, w * S.get('thick', 0.2) * READ_TH)
            g = w * 0.15; inset = 0.42 if fuller and t < 0.62 else 1.0; bev = w * 0.16
            e1, e2 = cx - w / 2, cx + w / 2
            rings.append([(e1, 0), (e1 + bev, th * 0.3), (cx - g, th * 0.48), (cx, th * 0.5 * inset), (cx + g, th * 0.48), (e2 - bev, th * 0.3),
                          (e2, 0), (e2 - bev, -th * 0.3), (cx + g, -th * 0.48), (cx, -th * 0.5 * inset), (cx - g, -th * 0.48), (e1 + bev, -th * 0.3)])
            rings[-1] = [(x, y, z0 - t * L) for x, y in rings[-1]]
        v, s, caps = loft(rings)
        ric = (S.get('ricasso') or 0) / L
        edge = []; body = list(caps)
        for k, side in enumerate(s):
            for j, f in enumerate(side):
                sharp = k in (0, 5, 6, 11) and (j + 0.5) / N >= ric
                (edge if sharp else body).append(f)
        faces_to_mesh(b, v, body, P['blade']); faces_to_mesh(b, v, edge, P['edge'])
        return
    style = S.get('hamon') or 'none'
    N = 40 if style in ('wave', 'flame', 'bolt') else 28
    if S.get('curve', 0) < 0.02 and style == 'none': N = 16
    W0 = S['width']; r = 0.72 if S.get('slab') or W0 >= 0.09 else 0.3; k_th = S.get('thick', 0.22)
    rings = []
    for i in range(N + 1):
        t = i / N; sx, w = prof(S, t)
        th = min(0.05, max(0.003, w * k_th * READ_TH))
        w_edge = w * (1 - bites.get(i, 0))
        hl = max(r + 0.04, min(0.94, hamon_at(style, t)))
        yh = th / 2 * (1 - (hl - r) / (1 - r))
        rings.append([(sx, th * 0.34, 0), (sx - w * r, th / 2, 0), (sx - w * hl, yh, 0), (sx - w_edge, 0, 0), (sx - w * hl, -yh, 0), (sx - w * r, -th / 2, 0), (sx, -th * 0.34, 0)])
        rings[-1] = [(x, y, z0 - t * L) for x, y, _ in rings[-1]]
    v, s, caps = loft(rings)
    edge = s[2] + s[3]; body = [f for k, side in enumerate(s) if k not in (2, 3) for f in side] + caps
    faces_to_mesh(b, v, body, P['blade']); faces_to_mesh(b, v, edge, P['edge'])


def on_blade(S, t, across, face=0.0, z0=-0.12):
    """A point on the blade: across = 0 on the spine .. 1 on the edge; face = -1 / 1 on either flat."""
    sx, w = prof(S, t); th = min(0.032, w * 0.22)
    return (sx - w * across, face * th * 0.42, z0 - t * S['len'])


# ------------------------------------------------------------------ guards, grips, pommels
def guard(b, S, P, z=-0.1):
    kind = S.get('guard', 'round'); R = S.get('guardR', 0.05); fit = P['fit']
    if kind == 'none' or kind is None:
        tube(b, [(z - 0.02, 0.022, 0.016), (z + 0.03, 0.021, 0.016)], fit, sides=8)  # (a collar only: hilt meets scabbard)
        return
    if S.get('gearGuard'):
        r0 = min(R, 0.085)
        plate(b, lambda a: r0 * (0.88 + 0.14 * (1 if math.cos(a * 12) > 0 else 0)), z, 0.014, fit, n=48)
        tube(b, [(z - 0.012, 0.012, 0.012), (z + 0.012, 0.012, 0.012)], P['gold'], sides=8)
        return
    if kind in ('cross', 'drop'):
        droop = 0.05 if kind == 'drop' else 0
        rings = []
        for i in range(9):
            u = i / 8 * 2 - 1; x = u * R; zz = z - droop * abs(u) ** 2
            h = 0.016 * (1.25 - 0.45 * abs(u)); d = 0.016 * (1.2 - 0.45 * abs(u))
            rings.append([(x, d * math.cos(k / 6 * math.tau), zz + h * math.sin(k / 6 * math.tau)) for k in range(6)])
        v, s, caps = loft(rings)
        faces_to_mesh(b, v, [f for side in s for f in side] + caps, fit, True)
        for sx in (-1, 1): b.ico(0.021, (sx * R, 0, z - droop), fit, sub=1, smooth=True)
        return
    shapes = {
        'washer': lambda a: R, 'round': lambda a: R, 'small': lambda a: R,
        'oval': lambda a: R / math.sqrt(math.cos(a) ** 2 + (math.sin(a) / 0.82) ** 2),
        'mokko': lambda a: R * (0.82 + 0.18 * abs(math.cos(a * 2)) ** 0.7),
        'square': lambda a: R / (abs(math.cos(a)) ** 5 + abs(math.sin(a)) ** 5) ** 0.2 * 0.92,
        'flower': lambda a: R * (0.78 + 0.22 * abs(math.cos(a * 2.5))),
        'leaf': lambda a: R * (0.82 + 0.34 * abs(math.cos(a)) ** 2.2),
    }
    n = 30 if kind in ('flower', 'mokko') else 20
    plate(b, shapes.get(kind, shapes['round']), z, 0.006 if kind == 'small' else 0.009, P['blade'] if kind == 'washer' and S.get('section') == 'wood' else fit, n=n)
    if kind in ('round', 'oval'):  # a raised rim
        scale = (1, 0.82 if kind == 'oval' else 1, 1)
        b.torus(R * 0.98, 0.0035, (0, 0, z), fit, major=20, minor=4, scale=scale)


def grip_part(b, S, P, z0, z1, rx=0.0175, ry=0.0135):
    """The grip from z0 (guard) to z1 (pommel), by its wrap."""
    style = S.get('wrap') or 'plain'; wrap, acc = P['wrap'], P['acc']
    L = z1 - z0
    if style == 'diamond':  # a silk wrap: diamonds of silk over ray skin. Each ring is turned half a step on the last
        n, rows = 8, max(4, int(L / 0.03))
        rings = []
        for i in range(rows + 1):
            u = i / rows; waist = 1 - 0.1 * math.sin(u * math.pi)
            rings.append([(rx * waist * math.cos((j + (i % 2) * 0.5) / n * math.tau), ry * waist * math.sin((j + (i % 2) * 0.5) / n * math.tau), z0 + u * L) for j in range(n)])
        verts = [p for r in rings for p in r]; silk, skin = [], []
        for i in range(rows):
            for j in range(n):
                a0, a1 = i * n + j, i * n + (j + 1) % n
                c0 = (i + 1) * n + (j if i % 2 == 0 else (j + 1) % n)  # the vertex of the next ring between a0 and a1
                c1 = (i + 1) * n + ((j + 1) % n if i % 2 == 0 else (j + 2) % n)
                up, down = (a0, a1, c0), (a1, c1, c0)
                (silk if (i + 1) % 2 else skin).append(up)
                (silk if i % 2 else skin).append(down)
        faces_to_mesh(b, verts, silk, wrap, False); faces_to_mesh(b, verts, skin, acc, False)
        return
    if style in ('leather', 'cord', 'rattan'):
        step = 0.018 if style == 'leather' else 0.012 if style == 'rattan' else 0.024
        rows = max(3, int(L / step)); st = []
        for i in range(rows + 1):
            u = i / rows; rr = 1.0 + (0.1 if i % 2 else 0.0)
            st.append((z0 + u * L, rx * rr, ry * rr))
        tube(b, st, wrap, sides=8, smooth=False)
        return
    mat_ = P['blade'] if style == 'bare' and S.get('section') == 'wood' else wrap
    tube(b, [(z0, rx, ry), (z0 + L * 0.5, rx * 0.94, ry * 0.94), (z1, rx * 1.02, ry * 1.02)], mat_, sides=8)


def pommel(b, S, P, z):
    kind = S.get('pommel', 'none'); fit = P['fit']
    if kind == 'kashira': tube(b, [(z - 0.016, 0.0185, 0.0145), (z + 0.006, 0.019, 0.015), (z + 0.012, 0.012, 0.009)], fit, sides=8)
    elif kind == 'cap': tube(b, [(z - 0.008, 0.0165, 0.013), (z + 0.006, 0.014, 0.011)], fit, sides=8)
    elif kind == 'wheel': b.cyl(0.03, 0.018, (0, 0, z + 0.016), fit, rot=(90, 0, 0), verts=12)
    elif kind == 'ball': b.ico(0.032, (0, 0, z + 0.022), fit, sub=2, smooth=True, scale=(1, 0.85, 1))
    elif kind == 'hook':
        st = [(z + i * 0.012, 0.016 - i * 0.002, 0.012 - i * 0.0015, -(i * 0.011) ** 1.4 * 1.5) for i in range(5)]
        tube(b, st, fit, sides=6)


def tassel(b, S, P, z):
    col = S.get('tassel')
    if not col: return
    t = mat('Tassel', col, 0.85)
    b.torus(0.01, 0.0028, (0.02, 0, z), t, rot=(90, 0, 0), major=8, minor=4)
    b.cone(0.006, 0.016, 0.09, (0.033, 0, z - 0.06), t, verts=6, smooth=False)


def sword_hilt(b, S, P):
    grip = S['grip']; W = S['width']; top = grip - 0.09
    guard(b, S, P)
    if S.get('section') == 'wood':
        grip_part(b, S, P, -0.09, top, 0.0185, 0.0145)
        pommel(b, S, P, top)
        return
    if S.get('section') == 'double' or S.get('slab'):
        grip_part(b, S, P, -0.09, top, 0.0185, 0.015)
        tube(b, [(-0.135, W * 0.42, 0.012), (-0.105, W * 0.46, 0.014)], P['fit'], sides=6)  # the guard's langet over the blade
    else:
        # habaki: the collar at the blade's foot
        x = off(S) - W * 0.5
        b.box((W * 1.12, 0.012, 0.036), (x, 0, -0.127), P['gold'] if S.get('fitting') or not S.get('wear') else P['fit'])
        grip_part(b, S, P, -0.09, top)
        if (S.get('wrap') or '') == 'diamond':  # menuki under the silk
            b.ico(0.007, (0.0, 0.0155, grip * 0.28 - 0.05), P['gold'], sub=1, scale=(1.6, 0.4, 2.4))
            b.ico(0.007, (0.0, -0.0155, grip * 0.28 - 0.05), P['gold'], sub=1, scale=(1.6, 0.4, 2.4))
    pommel(b, S, P, top)
    tassel(b, S, P, top)


def hamon_details(b, S, P):
    """What each named blade has that no other has (data/weapons.js look)."""
    z0 = -0.12
    if S.get('spur'):  # the hook on the Boarsplitter's spine
        x, _, z = on_blade(S, 0.62, 0)
        rings = [[(x + 0.002, -0.009, z + 0.03), (x + 0.002, 0.009, z + 0.03), (x + 0.002, 0.009, z - 0.03), (x + 0.002, -0.009, z - 0.03)],
                 [(x + 0.05, -0.006, z - 0.02), (x + 0.05, 0.006, z - 0.02), (x + 0.05, 0.006, z - 0.04), (x + 0.05, -0.006, z - 0.04)],
                 [(x + 0.07, -0.002, z - 0.06), (x + 0.07, 0.002, z - 0.06), (x + 0.07, 0.002, z - 0.062), (x + 0.07, -0.002, z - 0.062)]]
        v, s, caps = loft(rings); faces_to_mesh(b, v, [f for side in s for f in side] + caps, P['blade'])
    if S.get('runes'):  # names down the flat
        rn = mat('Rune', S['runes'], 0.4, emit=S['runes'], emit_strength=1.2)
        for i in range(9):
            for f in (-1, 1):
                x, y, z = on_blade(S, 0.08 + i * 0.09, 0.5, f * 1.2)
                b.box((0.02 + 0.012 * (i % 3), 0.003, 0.03), (x + (0.008 if i % 2 else -0.008), y, z), rn)
    if S.get('moss'):  # moss along the spine
        ms = mat('Moss', '#4a8a3a', 0.9, emit='#3aaa2a', emit_strength=0.3)
        for i in range(8):
            b.ico(0.009 + 0.004 * (i % 3), on_blade(S, 0.08 + i * 0.1, 0.02, 0), ms, sub=1, scale=(1.1, 0.9, 1.7))
    if S.get('spines'):  # thorns along the back
        for i in range(10):
            x, _, z = on_blade(S, 0.08 + i * 0.09, 0)
            b.cone(0.006, 0.0, 0.03, (x + 0.012, 0, z - 0.006), P['fit'], rot=(0, 115, 0), verts=5, smooth=False)
    if S.get('frost'):  # ice along the edge
        for i in range(9):
            x, _, z = on_blade(S, 0.1 + i * 0.09, 1)
            b.cone(0.005, 0.0, 0.016 + 0.008 * (i % 3), (x - 0.006, 0, z), P['edge'], rot=(0, -60 + 15 * (i % 3), 0), verts=4, smooth=False)
    if S.get('cracks'):  # the forge still shows through it
        for i in range(7):
            for f in (-1, 1):
                x, y, z = on_blade(S, 0.1 + i * 0.12, 0.3 + 0.14 * (i % 3), f * 1.3)
                b.box((0.004, 0.003, 0.05), (x, y, z), P['edge'], rot=(0, (-25 if i % 2 else 30), 0))


# ------------------------------------------------------------------ polearm heads, axes, clubs, the bow
def shaft(b, S, P, z_top, z_bottom):
    """A pole from the butt (z_top) to where the head starts (z_bottom)."""
    R = S.get('shaftR', 0.018); wood = P['shaft']
    tube(b, [(z_bottom, R * 0.92, R * 0.92), (0, R, R), (z_top, R * 1.02, R * 1.02)], wood, sides=8)
    if S.get('head') == 'bamboo': return
    # the butt's iron shoe, the socket, a wrapped hand-hold where each hand goes
    tube(b, [(z_top - 0.09, R * 1.08, R * 1.08), (z_top, R * 0.95, R * 0.95), (z_top + 0.012, R * 0.3, R * 0.3)], P['fit'], sides=8)
    tube(b, [(z_bottom - 0.005, R * 0.95, R * 0.95), (z_bottom + 0.1, R * 1.14, R * 1.14), (z_bottom + 0.11, R * 1.14, R * 1.14), (z_bottom + 0.13, R * 1.02, R * 1.02)], P['fit'], sides=8)
    if S.get('wrap') == 'bands':
        for z in (-0.5, -0.15, 0.2, 0.55):
            if z_bottom + 0.3 < z < z_top - 0.18:
                tube(b, [(z, R * 1.14, R * 1.14), (z + 0.03, R * 1.14, R * 1.14)], P['wrap'], sides=8, smooth=False)
    t = S.get('tassel')
    if t:
        c = mat('Tassel', t, 0.85); b.cone(R * 1.15, R * 2.6, 0.13, (0, 0, z_bottom + 0.2), c, verts=7, smooth=False)


def spear_head(b, S, P, tip_z):
    h = S.get('head'); L, W = S.get('headLen', 0.3), S.get('width', 0.04)
    base = tip_z + L
    if h == 'bamboo':  # the pole itself, cut on the slant and charred at the point
        R = S.get('shaftR', 0.018); rings = []
        for i in range(6):
            u = i / 5; z = base - u * L; rr = R * (1 - u * 0.15)
            rings.append([((rr * math.cos(k / 8 * math.tau)) * (1 - u) + (-R) * u, rr * math.sin(k / 8 * math.tau) * (1 - u), z + (0 if u < 1 else 0)) for k in range(8)])
        v, s, caps = loft(rings); faces_to_mesh(b, v, [f for side in s for f in side] + caps, P['shaft'], True)
        node = mat('Node', mix(S.get('shaft', '#a8a860'), '#2a2410', 0.55), 0.8)
        b.cyl(R * 1.25, 0.012, (0, 0, base + 0.02), node, verts=8)
        for z in (-0.35, 0.05, 0.42): b.cyl(R * 1.16, 0.012, (0, 0, z), node, verts=8)
        char = mat('Char', '#1a1410', 0.95)
        b.cone(R * 0.6, 0.0, L * 0.3, (-R * 0.8, 0, tip_z + L * 0.15), char, rot=(180, 0, 0), verts=6, smooth=False)
        return
    # a three- or four-edged blade: its width by leaf or long taper
    long_ = h == 'long'; N = 12; rings = []
    for i in range(N + 1):
        t = i / N
        w = W * (0.55 + 0.45 * min(1, t / 0.12)) * (1 - t) ** 0.55 if long_ else W * (0.45 + 1.1 * math.sin(min(1, t * 1.4) * math.pi * 0.72)) * (1 - t) ** 0.8
        w = max(0.0008, w); th = w * (0.34 if long_ else 0.26)
        z = base - t * L
        rings.append([(-w / 2, 0, z), (0, th, z), (w / 2, 0, z), (0, -th, z)])
    v, s, caps = loft(rings)
    faces_to_mesh(b, v, s[0] + s[3] + caps, P['blade']); faces_to_mesh(b, v, s[1] + s[2], P['edge'])
    if h == 'cross':  # the crossed moons
        zc = base - L * 0.1; span = W * 3.6
        for side in (-1, 1):
            rings = []
            for i in range(7):
                u = i / 6; x = side * (0.012 + u * span); hh = 0.016 * (1 - u) ** 0.5 + 0.0012; dz = -u * u * span * 0.62
                rings.append([(x, 0.005 * (1 - u) + 0.0008, zc + dz + hh), (x, 0, zc + dz + hh * 1.5), (x, -0.005 * (1 - u) - 0.0008, zc + dz + hh), (x, -0.005 * (1 - u) - 0.0008, zc + dz - hh), (x, 0, zc + dz - hh * 1.5), (x, 0.005 * (1 - u) + 0.0008, zc + dz - hh)])
            v, s, caps = loft(rings)
            faces_to_mesh(b, v, [f for k, q in enumerate(s) if k not in (0, 3) for f in q] + caps, P['blade'])
            faces_to_mesh(b, v, s[0] + s[3], P['edge'])


def axe_head(b, S, P, tip_z):
    kind = S.get('axe', 'plain'); H = S.get('headLen', 0.18); W = S.get('width', 0.17)
    y0 = tip_z + H / 2; R = S.get('shaftR', 0.018)
    outlines = {
        'plain': (lambda u: H * (0.26 + 0.2 * u), lambda u: H * (0.26 + 0.32 * u ** 1.3)),
        'bearded': (lambda u: H * (0.24 + 0.12 * u), lambda u: H * (0.22 + 0.95 * u ** 2.6)),
        'broad': (lambda u: H * (0.2 + 0.32 * u ** 1.6), lambda u: H * (0.2 + 0.42 * u ** 1.6)),
        'double': (lambda u: H * (0.16 + 0.44 * u ** 1.9), lambda u: H * (0.16 + 0.44 * u ** 1.9)),
    }
    top, bot = outlines.get(kind, outlines['plain'])
    def wing(sign, width):
        N = 9; rings = []
        for i in range(N + 1):
            u = i / N; x = sign * (R * 0.9 + u * width); th = 0.02 * (1 - u) ** 0.8 + 0.0006
            zt, zb = y0 + top(u), y0 - bot(u)
            rings.append([(x, th, zt), (x, -th, zt), (x, -th, zb), (x, th, zb)])
        v, s, caps = loft(rings)
        faces_to_mesh(b, v, s[0] + s[1] + s[2] + s[3] + caps[:1], P['blade'])
        # the ground edge: the last ring of the wing
        e = 0.14
        rings2 = [[(rings[N][0][0] * (1 - e) + sign * 0.0 , 0.004, rings[N][0][2]), (rings[N][0][0] * (1 - e), -0.004, rings[N][1][2]), (rings[N][0][0] * (1 - e), -0.004, rings[N][2][2]), (rings[N][0][0] * (1 - e), 0.004, rings[N][3][2])],
                  [(rings[N][0][0] + sign * 0.004, 0.0004, rings[N][0][2]), (rings[N][0][0] + sign * 0.004, -0.0004, rings[N][1][2]), (rings[N][0][0] + sign * 0.004, -0.0004, rings[N][2][2]), (rings[N][0][0] + sign * 0.004, 0.0004, rings[N][3][2])]]
        v, s, caps = loft(rings2); faces_to_mesh(b, v, [f for q in s for f in q] + caps, P['edge'])
    wing(-1, W)
    if kind == 'double': wing(1, W)
    tube(b, [(y0 - H * 0.3, R * 1.5, R * 1.3), (y0 + H * 0.3, R * 1.5, R * 1.3)], P['blade'] if S.get('axe') == 'plain' else P['fit'], sides=6, smooth=False)  # the eye round the haft
    if kind == 'broad':  # the spike behind the head
        b.cone(0.022, 0.0, 0.14, (R + 0.07, 0, y0), P['blade'], rot=(0, 90, 0), verts=5, smooth=False)
    if kind == 'bearded' and S.get('fitting'):
        b.box((0.012, 0.03, H * 0.5), (0, 0, y0), P['fit'])


def club(b, S, P, tip_z, butt_z):
    R = S.get('width', 0.06); gr = S.get('shaftR', 0.02); L = S['len']
    col = P['blade'] if S.get('metal') else P['shaft_head']
    head_top = tip_z; grip_end = -0.12 + 0.02
    st = [(butt_z, gr * 1.15, gr * 1.15), (butt_z - 0.02, gr, gr), (grip_end, gr * 1.05, gr * 1.05), (grip_end - L * 0.22, R * 0.5, R * 0.5), (grip_end - L * 0.5, R * 0.8, R * 0.8),
          (grip_end - L * 0.82, R, R), (head_top + 0.04, R * 0.98, R * 0.98), (head_top + 0.008, R * 0.74, R * 0.74), (head_top, R * 0.36, R * 0.36)]
    tube(b, st, col, sides=6 if S.get('metal') else 8, smooth=False)
    if S.get('rope'):
        rp = mat('Rope', '#b09a6a', 0.95)
        for z in (grip_end - L * 0.12, grip_end - L * 0.42, head_top + 0.1):
            for k in range(3):
                b.torus(R * (0.42 if z > grip_end - L * 0.2 else 0.85) + 0.004, 0.0055, (0, 0, z + k * 0.012), rp, major=10, minor=4)
    rows = S.get('studs', 0) or 0
    for r in range(rows):
        u = r / max(1, rows - 1); z = head_top + 0.07 + u * L * 0.5
        rr = R * (0.96 - u * 0.45)
        for k in range(6):
            a = (k + (r % 2) * 0.5) / 6 * math.tau
            x, y = math.cos(a) * rr, math.sin(a) * rr
            if S.get('spikes'):
                d = (math.degrees(math.atan2(y, x)))
                b.cone(0.012, 0.0, 0.05, (x * 1.12, y * 1.12, z), P['fit'], rot=(0, 90, d), verts=5, smooth=False)
            else:
                b.ico(0.0095, (x * 1.01, y * 1.01, z), P['fit'], sub=1, smooth=False, scale=(1, 1, 0.8))
    # the grip's own binding
    tube(b, [(grip_end + 0.0, gr * 1.14, gr * 1.14), (butt_z - 0.03, gr * 1.14, gr * 1.14)], P['wrap'], sides=8, smooth=False)
    tube(b, [(butt_z - 0.022, gr * 1.28, gr * 1.28), (butt_z + 0.004, gr * 1.2, gr * 1.2)], P['fit'], sides=8)
    if S.get('glow'):  # storm-glass in the head
        for k in range(3):
            a = k / 3 * math.tau
            b.ico(0.018, (math.cos(a) * R * 0.96, math.sin(a) * R * 0.96, head_top + 0.17), P['edge'], sub=1, smooth=False)


def bow(b, S, P):
    """Two limbs from the grip: the top one (+Z) twice as long as the lower, as a yumi's is. The tips lean to +X, the string's side."""
    top, low = S['grip'] - 0.08, 0.12 + S['len']; W = S.get('width', 0.026)
    def limb(sign, L):
        N = 10; rings = []
        for i in range(N + 1):
            u = i / N; z = sign * u * L; bend = 0.08 * u ** 1.7 - 0.024 * math.sin(u * math.pi)  # (a slight reflex: it lies back at the grip, forward at the tips)
            hw = W / 2 * (1 - 0.6 * u) ; th = W * 0.36 * (1 - 0.5 * u)
            rings.append([(bend + th, hw, z), (bend - th, hw, z), (bend - th, -hw, z), (bend + th, -hw, z)])
        v, s, caps = loft(rings)
        faces_to_mesh(b, v, [f for q in s for f in q] + caps, P['shaft'], False)
        # lacquer bindings along the limb and a horn cap at the nock
        for u in (0.3, 0.55, 0.78):
            z = sign * u * L; bend = 0.08 * u ** 1.7 - 0.024 * math.sin(u * math.pi); th = W * 0.42 * (1 - 0.5 * u); hw = W * 0.56 * (1 - 0.6 * u)
            b.box((th * 2, hw * 2, 0.012), (bend, 0, z), P['wrap'])
        bend = 0.08
        b.cone(W * 0.34, W * 0.12, 0.03, (bend, 0, sign * (L + 0.012)), P['fit'], rot=(0 if sign > 0 else 180, 0, 0), verts=6, smooth=False)
    limb(1, top); limb(-1, low)
    grip_part(b, dict(S, wrap='rattan'), P, -0.075, 0.075, W * 0.72, W * 0.62)
    tube(b, [(0.09, W * 0.6, W * 0.62), (0.1, W * 0.6, W * 0.62)], P['fit'], sides=6)
    if S.get('glow'):
        for u in (0.4, 0.7):
            z = u * top; bend = 0.08 * u ** 1.7 - 0.024 * math.sin(u * math.pi)
            b.box((W * 0.9, W * 0.9, 0.018), (bend, 0, z), P['edge'])


# ------------------------------------------------------------------ the beast-folk's blades (data/mobs.js `weapon`)
# One detail each from the item's description, so a sword reads as the one that creature carried.
def kappa_details(b, S, P):  # always cold and a little damp: beads of river water on the flats, a reed cord at the hilt
    drop = mat('Water', '#cfeef0', 0.02, 0.1)
    for i, t in enumerate((0.1, 0.2, 0.31, 0.42, 0.5, 0.63, 0.75)):
        b.ico(0.0035 + 0.0015 * (i % 3), on_blade(S, t, 0.3 + 0.12 * (i % 4), 1 if i % 2 else -1), drop, sub=1, scale=(1, 0.55, 1.3))
    reed = mat('Reed', '#6a8a4a', 0.8)
    for k in range(3): b.torus(0.021, 0.0035, (0, 0, 0.04 + k * 0.012), reed, major=10, minor=4, scale=(1, 0.8, 1))


def akaguma_details(b, S, P):  # a field sword for a bear's grip: a thick hemp cord round the upper grip, three claw scores
    hemp = mat('Hemp', '#a88a5a', 0.95)
    for k in range(5): b.torus(0.022, 0.005, (0, 0, -0.05 + k * 0.016), hemp, major=10, minor=4, scale=(1, 0.8, 1))
    for i in range(3):
        a, c = on_blade(S, 0.18 + i * 0.035, 0.15, 1), on_blade(S, 0.26 + i * 0.035, 0.7, 1)
        b.box((0.004, 0.002, math.dist(a, c)), tuple((p + q) / 2 for p, q in zip(a, c)), P['fit'], rot=(0, math.degrees(math.atan2(c[0] - a[0], c[2] - a[2])), 0))


def tengu_details(b, S, P):  # a black crow feather hung from the pommel on a red cord
    grip = S['grip']; cord = mat('Cord', '#b0302a', 0.7)
    b.torus(0.01, 0.003, (0.022, 0, grip - 0.085), cord, rot=(90, 0, 0), major=8, minor=4)
    b.cyl(0.003, 0.05, (0.037, 0, grip - 0.106), cord, rot=(0, 145, 0), verts=5)
    b.ico(0.024, (0.056, 0, grip - 0.21), mat('Feather', '#1a1e2a', 0.5), sub=2, scale=(0.5, 0.1, 3.8))


def oni_details(b, S, P):  # a slab of iron: rivets through the heel, a hanging ring on the spine
    for t, a in ((0.05, 0.3), (0.05, 0.7), (0.12, 0.5)):
        for f in (-1, 1): b.ico(0.009, on_blade(S, t, a, f * 1.25), P['fit'], sub=1, smooth=True, scale=(1, 0.6, 1))
    x, _, z = on_blade(S, 0.3, 0.12)
    b.torus(0.03, 0.006, (x + 0.02, 0, z), P['fit'], rot=(90, 0, 0), major=14, minor=4)


def jackal_details(b, S, P):  # a notch carved into the grip for every caravan
    notch = mat('GripNotch', '#1a0a1a', 0.9)
    for k in range(6): b.box((0.006, 0.03, 0.004), (0.019, 0, -0.04 + k * 0.016), notch)


def reef_details(b, S, P):  # living coral crusting the guard, barnacles on the ricasso
    coral, pale = mat('Coral', '#e07a8a', 0.7), mat('CoralTip', '#ffc8c0', 0.6)
    for i, (x, a) in enumerate(((-0.08, 70), (-0.04, 110), (0.05, 60), (0.09, 120), (0.0, 90))):
        base = (x, 0.012 * (1 if i % 2 else -1), -0.1)
        tip = (x + math.cos(math.radians(a)) * 0.05, base[1] * 2, -0.1 - math.sin(math.radians(a)) * 0.05 * (1 if i % 2 else -0.6))
        mid = tuple((p + q) / 2 for p, q in zip(base, tip))
        b.ico(0.009, mid, coral, sub=1, scale=(1, 1, 2.2), rot=(0, 90 - a, 0))
        b.ico(0.007, tip, pale, sub=1)
    for i, t in enumerate((0.03, 0.07, 0.1)):
        for f in (-1, 1): b.cone(0.007, 0.003, 0.006, on_blade(S, t, 0.3 + 0.15 * i, f * 1.4), mat('Barnacle', '#d8d0c0', 0.8), rot=(90 * f, 0, 0), verts=6, smooth=False)


def ruin_details(b, S, P):  # the brass fittings still tick: a small gear set upright into the tsuba, half sunk
    brass = P['fit']; cx, cz = 0.034, -0.088
    b.cyl(0.026, 0.007, (cx, 0, cz), brass, rot=(90, 0, 0), verts=14)
    for k in range(10):
        a = k / 10 * math.tau
        b.box((0.009, 0.007, 0.007), (cx + math.cos(a) * 0.029, 0, cz + math.sin(a) * 0.029), brass, rot=(0, -math.degrees(a), 0))


def thorn_details(b, S, P):  # rose thorns along the back of the blade, a rose in bloom at the guard
    thorn = mat('Thorn', '#2a3a2a', 0.6)
    for i in range(9):
        x, _, z = on_blade(S, 0.1 + i * 0.085, 0.0)
        b.cone(0.008, 0.0, 0.034, (x + 0.012, 0, z - 0.006), thorn, rot=(0, 115, 0), verts=5, smooth=False)
    petal = mat('Petal', '#e04a7a', 0.5, emit='#ff7ad8', emit_strength=0.4)
    cx, cz = 0.045, -0.07  # the rose sits on the tsuba beside the grip
    for k in range(7):
        a = k / 7 * math.tau
        b.ico(0.016, (cx + math.cos(a) * 0.014, 0, cz + math.sin(a) * 0.014), petal, sub=1, scale=(1.3, 0.6, 0.8), rot=(0, -math.degrees(a), 0))
    b.ico(0.011, (cx, 0, cz), P['wrap'], sub=1, scale=(1, 1.3, 1))


DETAILS = dict(kappa_wakizashi=kappa_details, akaguma_nodachi=akaguma_details, tengu_tachi=tengu_details, oni_cleaver=oni_details,
               jackal_scimitar=jackal_details, reefblade=reef_details, ruin_katana=ruin_details, thorn_katana=thorn_details)


def palette(S):
    wood = S.get('section') == 'wood' or S.get('wood')
    g = S.get('glow'); wear = S.get('wear', 0) or 0; col = S.get('blade', '#dfe4ea')
    metal_ = not wood and not (S.get('head') == 'club' and not S.get('metal'))
    # (a mirror-bright blade in this light is a white stripe: the flat is dull forged steel, the ground edge and hamon bright,
    # so the line between them, and a blade's own colour, can be seen)
    steel = col if not metal_ else mix(col, '#50545a', 0.4 if not g else 0.18)
    P = dict(
        blade=mat('Blade', steel, 0.78 if not metal_ else 0.4 + 0.3 * wear, 0 if not metal_ else 0.72, emit=g, emit_strength=0.35),
        edge=mat('Edge', S.get('edge') or (g if g else mix(col, '#ffffff', 0.4)), 0.24, 0.9, emit=g, emit_strength=1.4),
        fit=mat('Fitting', S.get('fitting') or S.get('tsuba') or '#6a5a3a', 0.45, 0.7),
        wrap=mat('Wrap', S.get('gripColor') or ('#3a2414' if wood else '#1a1414'), 0.85),
        acc=mat('Accent', mix('#a8a294', S.get('gripColor') or '#1a1414', 0.15), 0.7),
        gold=mat('Gold', S.get('fitting') or '#a8863a', 0.5, 0.6),
    )
    if S.get('grain'): P['grain'] = mat('Grain', mix(col, '#20100a', 0.5), 0.85)
    if S.get('head') and S.get('shaft'):
        P['shaft'] = mat('Shaft', S['shaft'], 0.62)
        if S.get('head') == 'club': P['shaft_head'] = mat('ClubWood', col, 0.8)
    return P


def weapon(d):
    S = dict(d['shape'], _id=d['id']); fam = d['family']; head = S.get('head')
    P = palette(S); b = Builder()
    tip_z = -0.12 - S['len']; butt_z = S['grip'] - 0.08
    if head == 'bow':
        bow(b, S, P)
    elif head == 'club':
        club(b, S, P, tip_z, butt_z)
    elif head == 'axe':
        shaft(b, S, P, butt_z, tip_z + 0.02); axe_head(b, S, P, tip_z)
    elif head == 'naginata':
        L = S['headLen']; base = tip_z + L
        B = dict(S, len=L, section='single', hamon=S.get('hamon', 'wave'))
        blade(b, B, P, z0=base)
        x = off(B) - S['width'] * 0.5
        b.box((S['width'] * 1.12, 0.014, 0.05), (x, 0, base + 0.02), P['gold'])
        plate(b, lambda a: 0.044 / math.sqrt(math.cos(a) ** 2 + (math.sin(a) / 0.8) ** 2), base + 0.052, 0.008, P['fit'], n=14)
        shaft(b, S, P, butt_z, base + 0.054)
    elif head:
        shaft(b, S, P, butt_z, tip_z + S.get('headLen', 0.3)); spear_head(b, S, P, tip_z)
    else:
        blade(b, S, P); sword_hilt(b, S, P); hamon_details(b, S, P)
        if d['id'] in DETAILS: DETAILS[d['id']](b, S, P)
    return b.join()


def tri_count():
    return sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.context.scene.objects if o.type == 'MESH')


def icon(path, d):
    sc = bpy.context.scene
    sc.render.film_transparent = True
    for o in sc.objects:
        if o.type != 'MESH': continue
        if d and d['family'] in ('spear', 'polearm'):  # (a pole that fills the icon leaves its head a dot: show the working end)
            top = -0.12 - d['shape']['len'] + 1.05
            lib.trim(o, lambda c: c.z > top)
        o.rotation_euler = (0, math.radians(-45), 0)  # diagonal, hilt top-right
    lib.preview(path, res=(256, 256), elev=0, azim=0, zoom=1.15)


def arrows_icon(path):
    """The bundle of arrows in the bag (the arrow itself is drawn by the game: player/Arrows.ts)."""
    lib.reset(); b = Builder()
    shaft_, head_, flet = mat('ArrowShaft', '#a88a5a', 0.7), mat('ArrowHead', '#c8ccd2', 0.25, 0.9), mat('ArrowFletch', '#e8e0d0', 0.8)
    for i, (dx, dy) in enumerate(((0, 0), (0.02, 0.012), (-0.02, 0.012), (0.012, -0.018), (-0.012, -0.018))):
        tube(b, [(-0.32, 0.005, 0.005), (0.34, 0.005, 0.005)], shaft_, sides=5, cx=dx)
        b.cone(0.012, 0.0, 0.05, (dx, 0, -0.34), head_, rot=(180, 0, 0), verts=4, smooth=False)
        for a in (0, 120, 240):
            ca, sa = math.cos(math.radians(a)), math.sin(math.radians(a))
            b.box((0.024, 0.0015, 0.1), (dx + ca * 0.012, sa * 0.012, 0.28), flet, rot=(0, 0, a))
    tube(b, [(-0.02, 0.036, 0.03), (0.02, 0.036, 0.03)], mat('ArrowCord', '#6a1a14', 0.9), sides=10)
    b.join()
    icon(path, None)


def lineup(path, only):
    """Everything at true scale on one sheet, with a person-height bar: the check that no two look alike."""
    lib.reset()
    x, z = 0.0, 0.0; row = 0.0; WIDTH = 8.4; labels = []
    items = [d for d in WEAPONS if not only or d['family'] in only]
    for d in items:
        S = d['shape']; hgt = S['len'] + 0.12 + max(0, S['grip'] - 0.08); wid = max(0.24, (S.get('guardR') or 0) * 2.2, (S.get('width') or 0) * 2.4, 0.26)
        if x + wid > WIDTH: x = 0; z -= row + 0.5; row = 0
        lib.MATS.clear()
        for o in weapon(d).values(): o.location = (x + wid / 2, 0, z - max(0, S['grip'] - 0.08))
        labels.append((d['name'], x, z + 0.06))
        row = max(row, hgt); x += wid + 0.06
    for name, lx, lz in labels:
        cu = bpy.data.curves.new('t', 'FONT'); cu.body = name[:26]; cu.size = 0.038
        ob = bpy.data.objects.new('t', cu); bpy.context.scene.collection.objects.link(ob); ob.location = (lx, 0, lz); ob.rotation_euler = (math.radians(90), 0, 0)
        cu.materials.append(mat('Label', '#101010', 1))
    sc = bpy.context.scene; sc.render.film_transparent = False
    sc.world = bpy.data.worlds.new('W'); sc.display.shading.background_type = 'WORLD'
    lib.preview(path, res=(2400, int(2400 * max(0.5, (-z + row + 0.6) / WIDTH))), elev=0, azim=0, zoom=1.12)


argv = sys.argv[sys.argv.index('--') + 2:] if '--' in sys.argv else []
if '--lineup' in argv:
    i = argv.index('--lineup'); fams = argv[argv.index('--only') + 1].split(',') if '--only' in argv else None
    lineup(argv[i + 1], fams)
else:
    only = argv or None; mani_path = os.path.join(BASE, 'manifest.json')
    tris = {}
    for d in WEAPONS:
        if only and d['id'] not in only: continue
        lib.reset(); weapon(d); tris[d['id']] = tri_count()
        lib.export(os.path.join(BASE, 'weapons', f"{d['id']}.glb"), animations=False)
        icon(os.path.join(BASE, 'icons', f"{d['id']}.png"), d)
    if not only or 'arrows' in only: arrows_icon(os.path.join(BASE, 'icons', 'arrows.png'))
    M = json.load(open(mani_path, encoding='utf-8'))
    for d in WEAPONS:
        M.setdefault('weapons', {})[d['id']] = f"assets/weapons/{d['id']}.glb"; M.setdefault('icons', {})[d['id']] = f"assets/icons/{d['id']}.png"
    M['icons']['arrows'] = 'assets/icons/arrows.png'
    json.dump(M, open(mani_path, 'w', encoding='utf-8'), indent=2)
    print('TRIS', sorted(tris.items(), key=lambda kv: -kv[1])[:12])
print('DONE weapons')
