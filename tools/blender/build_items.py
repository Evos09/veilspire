"""
Veilspire: 3D models for every monster drop and food item (Author: Claude).

Each item is built from primitives in its own recipe (a family of shapes with its own colours, proportions and
details: pelts, gel sacs, antlers, crystal shards, gears, fish, stews ...), about 0.3-0.6 m across, and written to
public/assets/items/<id>.glb (the game fits them to its icons and to the loot that pops out of monsters).
A Workbench preview of each goes to assets_src/previews/items/<id>.png.

  blender -b -P tools/blender/build_items.py -- [only_id ...]
"""
import math, os, random, sys
import bpy
from mathutils import Vector, Euler

sys.path.insert(0, os.path.dirname(__file__))
import lib  # noqa: E402
from lib import Builder, mat  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'public', 'assets', 'items')
PREV = os.path.join(ROOT, 'assets_src', 'previews', 'items')
ONLY = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []


# ------------------------------------------------------------------ helpers
def M(name, col, rough=0.6, metal=0.0, emit=None, es=1.0, alpha=1.0):
    m = mat(name, col, rough, metal, emit, es)
    if alpha < 1:  # glass, gel, membranes (exported as alpha blend)
        m.node_tree.nodes['Principled BSDF'].inputs['Alpha'].default_value = alpha
        try: m.surface_render_method = 'BLENDED'
        except AttributeError: pass
    return m


def rot_to(d):
    """Euler (degrees) turning +Z onto direction d."""
    e = Vector(d).normalized().to_track_quat('Z', 'Y').to_euler()
    return tuple(math.degrees(a) for a in e)


def seg(b, a, c, r1, r2, m, verts=12):
    """A tapered rod from point a to point c (radius r1 -> r2)."""
    a, c = Vector(a), Vector(c); d = c - a
    b.cone(r1, r2, d.length, tuple((a + c) / 2), m, rot=rot_to(d), verts=verts)


def chain(b, pts, r0, r1, m, verts=12):
    """A tapering curved rod through points (antlers, tusks, stingers, tails)."""
    n = len(pts) - 1
    for i in range(n):
        ra, rc = r0 + (r1 - r0) * i / n, r0 + (r1 - r0) * (i + 1) / n
        seg(b, pts[i], pts[i + 1], ra, rc, m, verts)
        if i > 0: b.sphere(ra, pts[i], m, seg=verts, rings=6)


def arc(n, R, a0, a1, z=0.0, rise=0.0, cx=0.0, cz=0.0):
    """Points on a circle in the XZ plane (so the curve stands up), from angle a0 to a1."""
    return [(cx + math.cos(a0 + (a1 - a0) * i / n) * R, rise * i / n, cz + z + math.sin(a0 + (a1 - a0) * i / n) * R) for i in range(n + 1)]


def sheet(b, w, d, m, wave=0.05, seed=0, loc=(0, 0, 0), rot=(0, 0, 0), nx=10, ny=8, thick=0.02, outline=None):
    """A wavy flat sheet (hides, membranes, leaves, petals). outline(u, v) -> keep? trims the shape."""
    rnd = random.Random(seed); verts, faces, idx = [], [], {}
    for j in range(ny + 1):
        for i in range(nx + 1):
            u, v = i / nx, j / ny
            if outline and not outline(u, v): continue
            idx[(i, j)] = len(verts)
            verts.append(((u - 0.5) * w, (v - 0.5) * d, math.sin(u * 7 + seed) * wave + math.cos(v * 5 + seed) * wave * 0.7 + (rnd.random() - 0.5) * wave * 0.3))
    for j in range(ny):
        for i in range(nx):
            q = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
            if all(k in idx for k in q): faces.append([idx[k] for k in q])
    o = b.mesh(verts, faces, m, solidify=thick)
    lib._apply_xf(o, loc, rot, (1, 1, 1))
    return o


def pose(b, since, rot=(0, 0, 0), loc=(0, 0, 0)):
    """Turn (deg, about the origin) then move every part added since b had `since` parts, as one piece: build a thing
    flat, then prop it up so the icon camera (low, from the front) sees its face."""
    for o in b.parts.get('Body', [])[since:]: lib._apply_xf(o, loc, rot, (1, 1, 1))


def leaf(b, base, ang, tilt, L, W, m, seed=0, nx=8, ny=4):
    """A pointed leaf from `base`, pointing along angle `ang` (deg, around Z) and tilted up by `tilt` deg.
    nx / ny: grid along / across it (a big leaf seen close up wants more for a smooth outline)."""
    o = sheet(b, L, W, m, wave=0.004, seed=seed, nx=nx, ny=ny, thick=0.006,
              outline=lambda u, v: abs(v - 0.5) <= 0.5 * math.sin(math.pi * min(1.0, u * 1.02)) + 0.03)
    for vx in o.data.vertices: vx.co.x += L / 2; vx.co.z += (vx.co.x / L) ** 2 * L * 0.25  # curl up toward the tip
    lib._apply_xf(o, base, (0, -tilt, ang), (1, 1, 1))


def bowl(b, key, contents, chunks, seed=0):
    """A lacquered bowl with a soup surface and floating chunks [(colour, n, size)]."""
    b.cone(0.16, 0.26, 0.2, (0, 0, 0.1), M('BowlLacquer', '#2a1410', 0.35), verts=28)
    b.torus(0.255, 0.018, (0, 0, 0.2), M('BowlRim', '#8a2418', 0.35))
    b.cyl(0.24, 0.02, (0, 0, 0.18), M(f'Soup{key}', contents, 0.25), verts=28)
    rnd = random.Random(seed)
    for c, n, s in chunks:
        m = M(f'Chunk{c}', c, 0.6)
        for _ in range(n):
            a, r = rnd.random() * 6.28, rnd.random() * 0.17
            b.ico(s, (math.cos(a) * r, math.sin(a) * r, 0.195), m, noise=0.3, seed=rnd.randint(0, 99), scale=(1, 1, 0.6))
    # steam
    for k in range(3): b.sphere(0.035 + k * 0.01, (0.03 * k - 0.03, 0, 0.3 + k * 0.08), M('Steam', '#ffffff', 0.9, alpha=0.25), noise=0.2, seed=k)
    for k in range(16): a = k / 16 * 6.28; b.box((0.03, 0.006, 0.03), (math.cos(a) * 0.235, math.sin(a) * 0.235, 0.12), M('BowlPattern', '#c8a040', 0.4, 0.6), rot=(0, 0, math.degrees(a) + 90))
    for k in range(6): b.torus(0.012, 0.004, (rnd.uniform(-.15, .15), rnd.uniform(-.15, .15), 0.2), M('Scallion', '#6ac04a', 0.6), major=10, minor=3)
    b.cyl(0.18, 0.015, (0, 0, 0.0), M('BowlFoot', '#1a0c08', 0.4), verts=24)
    for sd in (-1, 1): seg(b, (0.28, sd * 0.03, 0.05), (0.14, sd * 0.02, 0.26), 0.007, 0.004, M('Chopstick', '#3a1a10', 0.5), 6)


# ------------------------------------------------------------------ monster drops
def pelt(b, fur, belly, stripes=None, seed=0):
    sheet(b, 0.62, 0.46, M(f'Fur{fur}', fur, 0.95), wave=0.035, seed=seed, thick=0.035,
          outline=lambda u, v: (u - 0.5) ** 2 / 0.25 + (v - 0.5) ** 2 / 0.25 < 1.0 or (abs(u - 0.5) < 0.12 and v > 0.8) or abs(v - 0.5) < 0.1)
    sheet(b, 0.46, 0.3, M(f'Belly{belly}', belly, 0.9), wave=0.02, seed=seed + 3, thick=0.01, loc=(0, 0, 0.035), outline=lambda u, v: (u - 0.5) ** 2 + (v - 0.5) ** 2 < 0.25)
    if stripes:
        for k in range(4): b.box((0.04, 0.34, 0.01), (-0.18 + k * 0.12, 0, 0.06), M(f'Stripe{stripes}', stripes, 0.9), rot=(0, 0, 8 * (k - 1.5)))
    b.torus(0.07, 0.012, (0.24, 0.14, 0.05), M('Cord', '#6a4a2a', 0.8), rot=(90, 0, 30))
    # detail: fur tufts all round the rim, stitched edge, claws on the leg flaps
    mf, rnd = M(f'FurTuft{fur}', fur, 0.95), random.Random(seed + 11)
    for i in range(56):
        a = i / 56 * 6.28; rx, ry = math.cos(a) * 0.3, math.sin(a) * 0.22
        seg(b, (rx * 0.92, ry * 0.92, 0.02), (rx * 1.08 + rnd.uniform(-.01, .01), ry * 1.1, 0.03 + rnd.uniform(0, .03)), 0.016, 0.002, mf, 5)
    for i in range(28):
        a = i / 28 * 6.28; b.sphere(0.006, (math.cos(a) * 0.2, math.sin(a) * 0.13, 0.05), M('Stitch', '#d8c8a0', 0.8), seg=6, rings=4)
    for sx in (-1, 1):
        for k in range(3): seg(b, (sx * 0.05 + k * 0.012 * sx, 0.24, 0.02), (sx * 0.06 + k * 0.018 * sx, 0.29, 0.02), 0.006, 0.001, M('Claw', '#2a2420', 0.4), 5)


def bristles(b, col, tip):
    m, mt = M(f'Bristle{col}', col, 0.6), M(f'BristleTip{tip}', tip, 0.4)
    for i in range(7):
        a = i * 0.9; x, y = math.cos(a) * 0.04, math.sin(a) * 0.04; top = (x * 3 + 0.02 * i, y * 3, 0.42 + 0.03 * (i % 3))
        seg(b, (x, y, 0), top, 0.018, 0.006, m, 6)
        seg(b, top, (top[0] * 1.08, top[1] * 1.08, top[2] + 0.06), 0.006, 0.001, mt, 6)
    b.cyl(0.075, 0.05, (0, 0, 0.12), M('Cord', '#6a4a2a', 0.8))
    rnd = random.Random(5)
    for i in range(10):  # a second, shorter ring of spines
        a = i * 0.63 + 0.3; x, y = math.cos(a) * 0.06, math.sin(a) * 0.06; top = (x * 2.2, y * 2.2, 0.3 + rnd.random() * 0.06)
        seg(b, (x, y, 0.05), top, 0.012, 0.004, m, 6); seg(b, top, (top[0] * 1.05, top[1] * 1.05, top[2] + 0.04), 0.004, 0.001, mt, 5)
    for k in range(3): b.torus(0.078, 0.009, (0, 0, 0.1 + k * 0.022), M('CordWrap', '#8a6a3a', 0.9), major=24, minor=5)


def gel(b, col, inner, glow=0.0, drip=False, seed=0):
    b.sphere(0.2, (0, 0, 0.18), M(f'Gel{col}', col, 0.05, emit=col if glow else None, es=glow, alpha=0.7), scale=(1, 1, 0.85), noise=0.08, seed=seed, subdiv=1)
    b.sphere(0.08, (0.02, 0.01, 0.17), M(f'GelCore{inner}', inner, 0.3, emit=inner, es=0.8 + glow))
    b.sphere(0.035, (-0.08, -0.12, 0.28), M('Shine', '#ffffff', 0.05, emit='#ffffff', es=0.6))
    if drip: chain(b, [(0.12, 0, 0.1), (0.14, 0, 0.02), (0.14, 0, -0.05)], 0.03, 0.012, M(f'Gel{col}', col, 0.05))
    rnd, mb = random.Random(seed + 7), M(f'Bubble{col}', '#ffffff', 0.05, alpha=0.5)
    for _ in range(9): b.sphere(0.008 + rnd.random() * 0.018, (rnd.uniform(-.12, .12), rnd.uniform(-.12, .12), 0.1 + rnd.random() * 0.16), mb, seg=8, rings=6)
    for k in range(4): b.torus(0.16, 0.004, (0, 0, 0.18), M(f'GelVein{inner}', inner, 0.3, emit=inner, es=0.5 + glow), rot=(90, 0, k * 45), scale=(1, 1, 0.85), major=28, minor=4)


def pouch(b, cloth, dust, seed=0):
    b.sphere(0.17, (0, 0, 0.15), M(f'Pouch{cloth}', cloth, 0.95), scale=(1, 1, 0.9), noise=0.06, seed=seed)
    b.cone(0.09, 0.05, 0.08, (0, 0, 0.31), M(f'Pouch{cloth}', cloth, 0.95))
    b.torus(0.06, 0.012, (0, 0, 0.3), M('Cord', '#6a4a2a', 0.8))
    b.cone(0.05, 0.1, 0.06, (0, 0, 0.37), M(f'Pouch{cloth}', cloth, 0.95))
    md, rnd = M(f'Dust{dust}', dust, 0.4, emit=dust, es=2.0), random.Random(seed)
    for _ in range(14): b.ico(0.014, (0.1 + rnd.random() * 0.2, -0.1 + rnd.random() * 0.2, rnd.random() * 0.06), md, sub=1)
    b.sphere(0.08, (0.2, 0.02, 0.01), md, scale=(1.3, 1, 0.3))
    mc = M(f'PouchFold{cloth}', cloth, 0.95)
    for k in range(7):  # folds of the cloth gathered at the neck
        a = k / 7 * 6.28; seg(b, (math.cos(a) * 0.06, math.sin(a) * 0.06, 0.3), (math.cos(a) * 0.16, math.sin(a) * 0.16, 0.12), 0.012, 0.02, mc, 6)
    b.box((0.08, 0.005, 0.06), (0, -0.172, 0.16), M('Tag', '#e8dcc0', 0.8)); b.box((0.05, 0.006, 0.01), (0, -0.175, 0.17), M('TagInk', '#2a1a1a', 0.8))
    for k in range(10): b.sphere(0.005, (math.cos(k * 0.63) * 0.105, math.sin(k * 0.63) * 0.105, 0.05), M('Stitch', '#d8c8a0', 0.8), seg=6, rings=4)


def antler(b, col, tips, spread=1.0):
    m, mt = M(f'Antler{col}', col, 0.7), M(f'AntlerTip{tips}', tips, 0.5)
    main = [(0, 0, 0), (0.05, 0, 0.14), (0.06 * spread, 0.02, 0.28), (0.02, 0.05, 0.42), (-0.05, 0.06, 0.52)]
    chain(b, main, 0.045, 0.018, m)
    for p, d in [(main[1], (0.14, -0.05, 0.1)), (main[2], (0.12 * spread, 0.1, 0.12)), (main[3], (-0.12, 0.02, 0.1))]:
        q = Vector(p) + Vector(d); chain(b, [p, tuple((Vector(p) + q) / 2 + Vector((0, 0, 0.02))), tuple(q)], 0.028, 0.012, m)
        seg(b, tuple(q), tuple(q + Vector(d).normalized() * 0.06), 0.012, 0.002, mt, 8)
    seg(b, main[-1], (-0.08, 0.07, 0.58), 0.018, 0.002, mt, 8)
    b.cyl(0.06, 0.04, (0, 0, -0.01), M('Burr', '#5a4a38', 0.9), verts=10)
    rnd = random.Random(int(spread * 10))
    for k in range(12):  # pearling: bony bumps round the base
        a = k * 0.52; b.sphere(0.012 + rnd.random() * 0.008, (math.cos(a) * 0.05, math.sin(a) * 0.05, 0.04 + rnd.random() * 0.05), m, seg=8, rings=5)
    for p in main[1:4]:  # grooves along the beam
        b.torus(0.036, 0.004, p, M('Groove', '#6a5a40', 0.9), rot=(80, 10, 0), major=16, minor=4)


def shard(b, col, rune, n=3, seed=0):
    rnd, m = random.Random(seed), M(f'Crystal{col}', col, 0.1, emit=col, es=1.4, alpha=0.9)
    for i in range(n):
        a = i * 6.28 / n + 0.3; tilt = 22 if i else 0
        h = 0.5 if i == 0 else 0.26 + rnd.random() * 0.12
        x, y = (0, 0) if i == 0 else (math.cos(a) * 0.08, math.sin(a) * 0.08)
        b.cone(0.07 if i == 0 else 0.045, 0.0, h, (x, y, h / 2), m, rot=(tilt * math.sin(a), -tilt * math.cos(a), 0), verts=6, smooth=False)
    b.cyl(0.13, 0.05, (0, 0, 0.0), M('ShardBase', '#4a4238', 0.9), verts=7, smooth=False)
    b.torus(0.085, 0.012, (0, 0, 0.14), M(f'Rune{rune}', rune, 0.3, 0.9, emit=rune, es=0.6))
    for i in range(7):  # small crystals crowding the base
        a = i * 0.9 + seed; r = 0.1 + rnd.random() * 0.02
        b.cone(0.022, 0.0, 0.08 + rnd.random() * 0.08, (math.cos(a) * r, math.sin(a) * r, 0.06), m, rot=(30 * math.sin(a), -30 * math.cos(a), 0), verts=6, smooth=False)
    for k in range(6): b.box((0.012, 0.004, 0.02), (math.cos(k * 1.05) * 0.097, math.sin(k * 1.05) * 0.097, 0.14), M(f'Glyph{rune}', rune, 0.3, 0.9, emit=rune, es=1.5), rot=(0, 0, math.degrees(k * 1.05) + 90))
    b.sphere(0.05, (0, 0, 0.2), M(f'CrystalCore{col}', '#ffffff', 0.1, emit=col, es=4.0), seg=10, rings=6)


def stinger(b, col, tip):
    m = M(f'Sting{col}', col, 0.35)
    chain(b, arc(7, 0.26, math.radians(-30), math.radians(150), 0.12), 0.07, 0.012, m)
    b.sphere(0.1, (0.24, 0, 0.0), M(f'StingBulb{col}', col, 0.4), scale=(1.2, 1, 1))
    for k in range(4): b.torus(0.06, 0.008, (0.22 * math.cos(k * 0.6), 0, 0.12 + 0.22 * math.sin(k * 0.6)), M('Segment', '#3a2a1a', 0.6), rot=(0, 90 - k * 35, 0))
    b.sphere(0.02, (-0.24, 0, 0.26), M(f'StingTip{tip}', tip, 0.2, emit=tip, es=0.8))
    for k in range(6):  # barbs along the curve
        a = math.radians(-20 + k * 25); p = (0.26 * math.cos(a), 0, 0.12 + 0.26 * math.sin(a))
        seg(b, p, (p[0] * 1.2, 0.02, p[2] + 0.03), 0.01, 0.001, M('Barb', '#3a2a1a', 0.5), 5)
    b.sphere(0.018, (-0.25, 0, 0.3), M(f'Venom{tip}', tip, 0.1, emit=tip, es=1.5), scale=(1, 1, 1.4))


def core(b, rock, glow, seed=0):
    b.sphere(0.16, (0, 0, 0.17), M(f'CoreGlow{glow}', glow, 0.3, emit=glow, es=3.0))
    rnd, m = random.Random(seed), M(f'CoreRock{rock}', rock, 0.95)
    for i in range(11):  # rock plates with glowing gaps between
        a, e = i * 2.4, (i % 3 - 1) * 0.7
        d = Vector((math.cos(a) * math.cos(e), math.sin(a) * math.cos(e), math.sin(e)))
        b.ico(0.1, tuple(Vector((0, 0, 0.17)) + d * 0.12), m, noise=0.4, seed=rnd.randint(0, 99), scale=(1, 1, 0.6), rot=rot_to(d))
    mv = M(f'CoreVein{glow}', glow, 0.3, emit=glow, es=5.0)
    for i in range(10):  # glowing veins running over the rock
        a, e = i * 1.9, (i % 4 - 1.5) * 0.4
        d1 = Vector((math.cos(a) * math.cos(e), math.sin(a) * math.cos(e), math.sin(e))); d2 = Vector((math.cos(a + 0.6) * math.cos(e + 0.3), math.sin(a + 0.6) * math.cos(e + 0.3), math.sin(e + 0.3)))
        seg(b, tuple(Vector((0, 0, 0.17)) + d1 * 0.19), tuple(Vector((0, 0, 0.17)) + d2 * 0.19), 0.008, 0.004, mv, 5)
    for i in range(6): b.ico(0.025, (math.cos(i) * 0.2, math.sin(i) * 0.2, 0.02), m, noise=0.4, seed=i)


def scale_plate(b, col, edge, metal=0.4, seed=0):
    """A single big armour scale: a curved teardrop, ridged down the middle, rim darker."""
    m, me = M(f'Scale{col}', col, 0.25, metal), M(f'ScaleEdge{edge}', edge, 0.3, metal)
    o = sheet(b, 0.34, 0.46, m, wave=0.0, nx=34, ny=40, thick=0.02,
              outline=lambda u, v: abs(u - 0.5) < 0.5 * math.sin(math.pi * min(1.0, 0.15 + v * 0.95)) ** 0.7 * (1 - v * 0.55))
    for vx in o.data.vertices: vx.co.z += 0.12 - (vx.co.x / 0.17) ** 2 * 0.07 - ((vx.co.y + 0.05) / 0.3) ** 2 * 0.05  # curved like a shell
    lib._apply_xf(o, (0, 0, 0.0), (0, 0, 0), (1, 1, 1))
    seg(b, (0, -0.2, 0.08), (0, 0.22, 0.12), 0.018, 0.008, me, 8)
    for k in (-1, 1): seg(b, (k * 0.05, -0.16, 0.08), (k * 0.03, 0.14, 0.12), 0.008, 0.004, me, 6)
    for k in range(4):  # growth ridges, concentric toward the root
        b.torus(0.07 + k * 0.035, 0.004, (0, -0.1, 0.11 - k * 0.004), me, scale=(1, 0.9, 1), major=28, minor=4, half=True)
    b.sphere(0.02, (0, 0.2, 0.12), me, seg=10, rings=6)


def tail(b, fur, tip):
    pts = [(0, 0, 0.05), (0.1, 0.02, 0.1), (0.2, 0.0, 0.18), (0.26, -0.04, 0.3), (0.24, -0.06, 0.42)]
    m = M(f'Fur{fur}', fur, 0.9)
    for i, p in enumerate(pts): b.sphere(0.07 + 0.02 * math.sin(i), p, m, noise=0.1, seed=i)
    b.cone(0.07, 0.0, 0.16, (0.23, -0.07, 0.52), M(f'Flame{tip}', tip, 0.3, emit=tip, es=3.0))
    mt = M(f'TailTuft{fur}', fur, 0.9)
    for i, p in enumerate(pts):  # tufts all along
        for k in range(5): a = k * 1.25 + i; seg(b, p, (p[0] + math.cos(a) * 0.1, p[1] + math.sin(a) * 0.1, p[2] + 0.03), 0.02, 0.002, mt, 5)
    for k, (s_, h) in enumerate([(0.05, 0.22), (0.035, 0.26)]): b.cone(s_, 0.0, h, (0.23 + k * 0.02, -0.07, 0.55 + k * 0.03), M(f'Flame2{tip}', '#fff4c0', 0.3, emit=tip, es=5.0), rot=(0, 8 * (k + 1), 0))


def spool(b, silk, wood):
    b.cyl(0.07, 0.34, (0, 0, 0.17), M(f'Silk{silk}', silk, 0.5), verts=20)
    for k in range(9): b.torus(0.072, 0.008, (0, 0, 0.03 + k * 0.035), M(f'Silk{silk}', silk, 0.5), major=20, minor=5)
    for z in (0.0, 0.34): b.cyl(0.11, 0.03, (0, 0, z), M(f'Spool{wood}', wood, 0.7))
    chain(b, [(0.07, 0, 0.2), (0.14, 0.02, 0.1), (0.2, 0.0, 0.0)], 0.006, 0.004, M(f'Silk{silk}', silk, 0.5), 5)
    for z in (0.0, 0.34): b.torus(0.105, 0.012, (0, 0, z), M(f'SpoolRim{wood}', '#3a2a1a', 0.6), major=24, minor=6)
    for k in range(3): b.torus(0.08, 0.004, (0, 0, 0.12 + k * 0.08), M('SilkShine', '#fff4e0', 0.2), major=24, minor=4)


def heartwood(b, bark, glow):
    b.cyl(0.17, 0.3, (0, 0, 0.15), M(f'Bark{bark}', bark, 0.95), verts=14, smooth=False)
    for r in (0.15, 0.11, 0.07): b.torus(r, 0.008, (0, 0, 0.301), M('Ring', '#c89a60', 0.8), major=24, minor=4)
    b.cyl(0.05, 0.02, (0, 0, 0.305), M(f'HeartGlow{glow}', glow, 0.3, emit=glow, es=3.5), verts=12)
    for i in range(4): seg(b, (0.12 * math.cos(i * 1.6), 0.12 * math.sin(i * 1.6), 0.25), (0.24 * math.cos(i * 1.6), 0.24 * math.sin(i * 1.6), 0.4), 0.02, 0.004, M(f'Bark{bark}', bark, 0.95), 6)
    mb = M(f'BarkRidge{bark}', '#3a2414', 0.95)
    for k in range(14): a = k / 14 * 6.28; b.box((0.025, 0.02, 0.28), (math.cos(a) * 0.172, math.sin(a) * 0.172, 0.14), mb, rot=(0, 0, math.degrees(a)))
    for k in range(5): a = k * 1.3; seg(b, (math.cos(a) * 0.03, math.sin(a) * 0.03, 0.31), (math.cos(a) * 0.1, math.sin(a) * 0.1, 0.311), 0.006, 0.003, M(f'HeartGlow{glow}', glow, 0.3, emit=glow, es=3.5), 5)


def feather(b, vane, shaft, rot=(0, 0, 0), loc=(0, 0, 0), L=0.5, glow=None, W=0.12, nx=4):
    """W: vane width; nx: columns across it (more give a smoother outline for a broad feather)."""
    o = sheet(b, W, L, M(f'Vane{vane}', vane, 0.4, emit=glow, es=0.8), wave=0.01, nx=nx, ny=14, thick=0.006,
              outline=lambda u, v: abs(u - 0.5) < 0.5 * math.sin(math.pi * min(1.0, v * 1.1 + 0.05)) + 0.02)
    for vx in o.data.vertices: vx.co.x += (vx.co.y / L + 0.5) ** 2 * 0.06
    lib._apply_xf(o, loc, rot, (1, 1, 1))
    q, d = Vector(loc), Vector((0, 1, 0)); d.rotate(Euler([math.radians(a) for a in rot]))
    seg(b, tuple(q - d * L * 0.62), tuple(q + d * L * 0.5), 0.008, 0.003, M(f'Shaft{shaft}', shaft, 0.5), 6)
    mbarb = M(f'Barb{vane}', vane, 0.4, emit=glow, es=0.5)
    side = Vector((1, 0, 0)); side.rotate(Euler([math.radians(a) for a in rot]))
    for k in range(16):  # barbs splitting off the shaft
        t = -0.4 + k / 15 * 0.85; p = q + d * L * t
        for sg in (-1, 1): seg(b, tuple(p), tuple(p + side * sg * 0.055 * W / 0.12 + d * 0.03), 0.0025, 0.001, mbarb, 4)


def jar(b, glass, cork, inner=None, glow=None, swirl=None):
    b.cyl(0.13, 0.26, (0, 0, 0.13), M('Glass', glass, 0.05, alpha=0.35), verts=24)
    b.cyl(0.08, 0.05, (0, 0, 0.285), M('Glass', glass, 0.05, alpha=0.35), verts=20)
    b.cyl(0.075, 0.06, (0, 0, 0.33), M(f'Cork{cork}', cork, 0.9), verts=16)
    if inner: b.cyl(0.115, 0.14, (0, 0, 0.08), M(f'Inner{inner}', inner, 0.3, emit=glow, es=1.5), verts=20)
    if swirl:
        ms = M(f'Swirl{swirl}', swirl, 0.2, emit=swirl, es=2.5)
        for k in range(3): b.torus(0.06 + 0.015 * k, 0.008, (0, 0, 0.08 + k * 0.06), ms, rot=(10 * k, 15, 0), major=20, minor=4)
    b.torus(0.083, 0.01, (0, 0, 0.3), M('JarRope', '#b89060', 0.9), major=24, minor=5)
    seg(b, (0.08, 0, 0.3), (0.1, -0.02, 0.2), 0.006, 0.006, M('JarRope', '#b89060', 0.9), 5)
    b.sphere(0.03, (0, 0, 0.365), M('Wax', '#a02020', 0.4), scale=(1, 1, 0.4))
    b.box((0.12, 0.005, 0.1), (0, -0.131, 0.13), M('Label', '#e8dcc0', 0.8)); b.box((0.06, 0.006, 0.05), (0, -0.134, 0.14), M('LabelInk', '#2a1a1a', 0.8))


def heart_gem(b, col, rim):
    m = M(f'Gem{col}', col, 0.1, emit=col, es=1.6)
    for s in (-1, 1): b.sphere(0.12, (s * 0.08, 0, 0.3), m, seg=10, rings=6, smooth=False)
    b.cone(0.19, 0.0, 0.26, (0, 0, 0.16), m, rot=(180, 0, 0), verts=10, smooth=False)
    b.torus(0.2, 0.012, (0, 0, 0.24), M(f'Rim{rim}', rim, 0.3, 0.9), rot=(90, 0, 0), major=24, minor=6)
    b.sphere(0.07, (0, 0, 0.22), M(f'GemCore{col}', '#ffffff', 0.1, emit=col, es=5.0), seg=10, rings=6)
    for k in range(10): a = k / 10 * 6.28; b.sphere(0.014, (math.cos(a) * 0.2, 0, 0.24 + math.sin(a) * 0.2), M(f'Rim{rim}', rim, 0.3, 0.9), seg=8, rings=5)


def tusk(b, col, band):
    m = M(f'Ivory{col}', col, 0.45)
    chain(b, arc(8, 0.34, math.radians(-90), math.radians(40), 0.36), 0.08, 0.012, m)
    b.torus(0.075, 0.016, (0.0, 0.0, 0.02), M(f'Band{band}', band, 0.3, 0.9), rot=(0, 90, 0))
    pts_ = arc(8, 0.34, math.radians(-90), math.radians(40), 0.36)
    for k in range(4): b.torus(0.06 - k * 0.008, 0.006, pts_[2 + k], M('TuskRing', '#8a7a60', 0.7), rot=(0, 90 - k * 18, 0), major=20, minor=4)
    b.torus(0.07, 0.01, (0.0, 0.0, 0.07), M(f'Band{band}', band, 0.3, 0.9), rot=(0, 90, 0))


def fang(b, col, root):
    chain(b, arc(6, 0.3, math.radians(-70), math.radians(20), 0.3), 0.07, 0.008, M(f'Fang{col}', col, 0.2, emit=col, es=0.3))
    b.sphere(0.09, (0.1, 0, 0.02), M(f'Root{root}', root, 0.8), scale=(1, 1, 0.7))
    pts_ = arc(6, 0.3, math.radians(-70), math.radians(20), 0.3)
    for k in range(3): b.torus(0.055 - k * 0.012, 0.004, pts_[1 + k], M('FangRidge', '#2a8a7a', 0.4), rot=(0, 70 - k * 25, 0), major=16, minor=4)
    b.torus(0.08, 0.012, (0.1, 0, 0.05), M('FangCord', '#6a4a2a', 0.8))


def carapace(b, col, ridge, glass=False):
    m = M(f'Shell{col}', col, 0.15 if glass else 0.3, 0.2 if glass else 0.6, emit=col if glass else None, es=0.5, alpha=0.75 if glass else 1.0)
    b.sphere(0.24, (0, 0, 0.02), m, scale=(0.75, 1, 0.5), seg=24, rings=12)
    b.box((0.015, 0.46, 0.02), (0, 0, 0.13), M(f'Ridge{ridge}', ridge, 0.3, 0.8))
    for s in (-1, 1): b.torus(0.12, 0.01, (s * 0.07, 0.05, 0.08), M(f'Ridge{ridge}', ridge, 0.3, 0.8), rot=(0, 90, 0))
    for s in (-1, 1): seg(b, (s * 0.05, -0.2, 0.05), (s * 0.12, -0.32, 0.08), 0.015, 0.004, M(f'Ridge{ridge}', ridge, 0.3, 0.8), 6)  # horns
    for k in range(4):  # plate seams across the shell
        b.torus(0.18 - k * 0.02, 0.005, (0, -0.12 + k * 0.08, 0.02), M(f'Seam{ridge}', ridge, 0.3, 0.8), rot=(90, 0, 0), scale=(0.75, 1, 0.5), major=28, minor=4, half=True)
    for sd in (-1, 1):
        for k in range(3): seg(b, (sd * 0.14, -0.08 + k * 0.08, 0.0), (sd * 0.24, -0.1 + k * 0.08, -0.06), 0.012, 0.005, M(f'Ridge{ridge}', ridge, 0.3, 0.8), 6)


def conch(b, col, lip):
    m, ml = M(f'Shell{col}', col, 0.4), M(f'Lip{lip}', lip, 0.3)
    for i in range(14):  # a spiral of shrinking whorls
        t = i / 13; a = t * 9; r = 0.16 * (1 - t) + 0.02
        b.sphere(r, (math.cos(a) * 0.05 * (1 - t), math.sin(a) * 0.05 * (1 - t), 0.05 + t * 0.34), m, scale=(1, 1, 0.8), seg=14, rings=8)
    b.cone(0.13, 0.05, 0.14, (0.08, -0.05, 0.08), ml, rot=(0, 70, 30))
    for i in range(1, 12, 2):  # spikes on the whorls
        t = i / 13; a = t * 9; r = 0.16 * (1 - t) + 0.02; c = Vector((math.cos(a) * 0.05 * (1 - t), math.sin(a) * 0.05 * (1 - t), 0.05 + t * 0.34))
        for k in range(3): dd = Vector((math.cos(a + k * 2.1), math.sin(a + k * 2.1), 0.3)).normalized(); seg(b, tuple(c + dd * r * 0.8), tuple(c + dd * (r + 0.04)), 0.012, 0.001, m, 5)


def membrane(b, col, vein):
    sheet(b, 0.5, 0.4, M(f'Membrane{col}', col, 0.2, emit=col, es=1.2, alpha=0.6), wave=0.06, seed=4, thick=0.008,
          outline=lambda u, v: (u - 0.5) ** 2 / 0.25 + (v - 0.5) ** 2 / 0.2 < 1)
    for k in range(5): seg(b, (0, 0, 0.02), (math.cos(k * 1.25) * 0.22, math.sin(k * 1.25) * 0.17, 0.04), 0.008, 0.003, M(f'Vein{vein}', vein, 0.3, emit=vein, es=2.0), 5)
    for k in range(10): a = k * 0.63; seg(b, (math.cos(a) * 0.1, math.sin(a) * 0.08, 0.03), (math.cos(a + 0.3) * 0.2, math.sin(a + 0.3) * 0.16, 0.04), 0.004, 0.002, M(f'Vein{vein}', vein, 0.3, emit=vein, es=2.0), 4)
    b.sphere(0.03, (0, 0, 0.03), M(f'MemCore{col}', '#ffffff', 0.2, emit=col, es=3.0), seg=10, rings=6)


def gear(b, col, n=10, hub='#3a3a40'):
    m = M(f'Gear{col}', col, 0.35, 0.9)
    b.cyl(0.19, 0.06, (0, 0, 0.03), m, verts=32)
    for i in range(n): a = i * 6.28 / n; b.box((0.07, 0.06, 0.06), (math.cos(a) * 0.21, math.sin(a) * 0.21, 0.03), m, rot=(0, 0, math.degrees(a)))
    b.cyl(0.06, 0.1, (0, 0, 0.03), M(f'Hub{hub}', hub, 0.4, 0.8), verts=16)
    for i in range(4): a = i * 1.57 + 0.78; b.cyl(0.035, 0.07, (math.cos(a) * 0.12, math.sin(a) * 0.12, 0.03), M('Hole', '#1a1a1e', 0.9), verts=10)
    for i in range(6):  # bolts round the hub
        a = i * 1.047; b.cyl(0.012, 0.075, (math.cos(a) * 0.085, math.sin(a) * 0.085, 0.03), M('Bolt', '#8a8a90', 0.3, 0.9), verts=6)
    b.torus(0.17, 0.01, (0, 0, 0.062), M(f'GearRim{col}', '#8a6020', 0.35, 0.9), major=40, minor=4)
    b.cyl(0.02, 0.2, (0, 0, 0.03), M('Axle', '#5a5a60', 0.3, 0.9), verts=10)


def spring(b, col, turns=5, R=0.1, H=0.4, flat=False):
    m, pts = M(f'Spring{col}', col, 0.3, 0.9), []
    for i in range(turns * 16 + 1):
        a = i / 16 * 6.28
        r = R * (1 - i / (turns * 16) * 0.85) if flat else R
        pts.append((math.cos(a) * r, math.sin(a) * r, 0.02 if flat else H * i / (turns * 16)))
    for i in range(len(pts) - 1): seg(b, pts[i], pts[i + 1], 0.012, 0.012, m, 6)
    if flat: b.cyl(0.03, 0.05, (0, 0, 0.02), M('Hub', '#3a3a40', 0.4, 0.8)); b.box((0.06, 0.02, 0.2), (R + 0.02, 0, 0.1), m)
    b.sphere(0.022, pts[0], m, seg=10, rings=6); b.sphere(0.022, pts[-1], m, seg=10, rings=6)
    if not flat: seg(b, pts[-1], (pts[-1][0] - 0.06, pts[-1][1], pts[-1][2] + 0.05), 0.012, 0.01, m, 6)


def mote(b, col):
    b.sphere(0.1, (0, 0, 0.2), M(f'Mote{col}', col, 0.2, emit=col, es=4.0))
    b.sphere(0.16, (0, 0, 0.2), M(f'MoteHalo{col}', col, 0.2, emit=col, es=1.0, alpha=0.3))
    rnd, m = random.Random(3), M(f'Bolt{col}', '#ffffff', 0.2, emit=col, es=3.0)
    for _ in range(6):
        d = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1))).normalized(); p = Vector((0, 0, 0.2)) + d * 0.1
        q = p + d * 0.1 + Vector((rnd.uniform(-.04, .04), rnd.uniform(-.04, .04), 0)); r = q + d * 0.08
        chain(b, [tuple(p), tuple(q), tuple(r)], 0.008, 0.003, m, 5)
    for k in range(3): b.torus(0.14 + k * 0.02, 0.004, (0, 0, 0.2), M(f'MoteArc{col}', '#ffffff', 0.2, emit=col, es=3.0), rot=(30 + 50 * k, 20 * k, 0), major=28, minor=4, half=True)


def scythe(b, petal, handle):
    o = sheet(b, 0.5, 0.16, M(f'Petal{petal}', petal, 0.35, emit=petal, es=0.4), wave=0.01, nx=12, ny=4, thick=0.01,
              outline=lambda u, v: 0.5 - 0.3 * math.sin(math.pi * u) - 0.05 < v < 0.5 + 0.5 * math.sin(math.pi * u) + 0.05)
    for vx in o.data.vertices: vx.co.y += -((vx.co.x / 0.25) ** 2) * 0.12
    lib._apply_xf(o, (0.1, 0.1, 0.45), (90, 0, 20), (1, 1, 1))
    seg(b, (-0.12, 0, 0), (-0.14, 0.02, 0.48), 0.018, 0.015, M(f'Handle{handle}', handle, 0.6), 8)
    b.torus(0.03, 0.01, (-0.14, 0.02, 0.44), M('Gold', '#c8a040', 0.3, 0.9))
    for k in range(5): b.torus(0.02, 0.005, (-0.13 - k * 0.002, 0.015, 0.1 + k * 0.05), M('Wrap', '#e8c0d8', 0.8), major=12, minor=4)
    for k in range(3): leaf(b, (0.1, 0.1, 0.45), 40 + k * 30, 10, 0.12, 0.05, M(f'Petal{petal}', petal, 0.35, emit=petal, es=0.4), seed=k)


def gauntlet(b, col, rose):
    m = M(f'Gauntlet{col}', col, 0.35, 0.6)
    b.box((0.18, 0.08, 0.2), (0, 0, 0.18), m, bevel=0.02)
    b.cyl(0.1, 0.16, (0, 0, 0.02), m, verts=16)
    for i in range(4): seg(b, (-0.07 + i * 0.047, 0, 0.28), (-0.075 + i * 0.05, -0.02, 0.4 - abs(i - 1.5) * 0.02), 0.018, 0.013, m, 8)
    seg(b, (0.09, 0, 0.18), (0.14, -0.03, 0.27), 0.02, 0.015, m, 8)
    mr = M(f'Rose{rose}', rose, 0.5)
    for k in range(6): b.sphere(0.03, (math.cos(k) * 0.02, -0.05, 0.2 + math.sin(k) * 0.02), mr, scale=(1, 0.5, 1))
    for i in range(4):  # knuckle plates and rivets
        b.box((0.04, 0.03, 0.03), (-0.07 + i * 0.047, -0.03, 0.28), m, bevel=0.005); b.sphere(0.006, (-0.07 + i * 0.047, -0.047, 0.28), M('Rivet', '#c8a040', 0.3, 0.9), seg=6, rings=4)
    for k in range(4): b.torus(0.1, 0.006, (0, 0, -0.04 + k * 0.035), M('Cuff', '#c8a040', 0.3, 0.9), major=24, minor=4)
    for k in range(4): leaf(b, (0, -0.05, 0.2), k * 90, 20, 0.05, 0.03, M('RoseLeaf', '#2a6a2a', 0.6), seed=k)


def shears(b, blade, grip):
    mb, mg = M(f'Blade{blade}', blade, 0.2, 0.9), M(f'Grip{grip}', grip, 0.4, 0.3)
    for s in (-1, 1):
        o = sheet(b, 0.34, 0.05, mb, wave=0.0, nx=8, ny=2, thick=0.008, outline=lambda u, v: v < 0.5 + 0.5 * (1 - u) + 0.05)
        lib._apply_xf(o, (0.1, 0, 0.3 + s * 0.01), (90, 0, s * 12), (1, 1, 1))
        b.torus(0.05, 0.013, (-0.13, s * 0.05, 0.3), mg, rot=(90, 0, 0))
    b.cyl(0.018, 0.04, (-0.02, 0, 0.3), M('Gold', '#c8a040', 0.3, 0.9), rot=(90, 0, 0))
    b.torus(0.02, 0.006, (-0.02, 0, 0.3), M('Gold', '#c8a040', 0.3, 0.9), rot=(90, 0, 0))
    for sd in (-1, 1): b.torus(0.05, 0.004, (-0.13, sd * 0.05, 0.3), M('GripWrap', '#ffffff', 0.6), rot=(90, 0, 0), major=20, minor=4)


def orb(b):
    b.sphere(0.14, (0, 0, 0.22), M('Orb', '#dff4ff', 0.1, emit='#9fd8ff', es=3.0))
    for k in range(2): b.torus(0.21 + k * 0.03, 0.006, (0, 0, 0.22), M('OrbRing', '#e8f4ff', 0.2, emit='#bfe4ff', es=2.0), rot=(60 + k * 50, 20 * k, 0))
    for k in range(3): b.torus(0.07 + k * 0.02, 0.004, (0, 0, 0.22), M('OrbSwirl', '#ffffff', 0.2, emit='#dff4ff', es=4.0), rot=(k * 60, k * 40, 0), major=24, minor=4)


# ------------------------------------------------------------------ the beasts' drops
# The bestiary was redrawn as made-up animals (data/mobs.js, assets_src/bestiary_spec.json). Each new drop reuses a
# family above in its creature's own colours from the spec, plus one detail from that creature's design, so the drop
# reads as that beast's and not as a generic hide or fang.
def puffcap_fluff(b):
    """A ball of shed puffcap-hare fluff, cream with a few brown dapples, with one of its ear-tip toadstools caught in it
    (the gel family's soft lumpy blob, built up from clumps like a cloud)."""
    mf, md = M('FluffFur', '#e8dcc0', 0.95), M('FluffDapple', '#8a6a4a', 0.95)
    c = Vector((0, 0, 0.15))
    b.sphere(0.15, tuple(c), mf, scale=(1.2, 1, 0.85), noise=0.08, seed=4)
    rnd, n = random.Random(21), 40
    for i in range(n):  # soft clumps all over (a Fibonacci sphere of directions), except into the ground it rests on
        z = 1 - 2 * (i + 0.5) / n; r = math.sqrt(1 - z * z); a = i * 2.39996
        d = Vector((math.cos(a) * r * 1.2, math.sin(a) * r, z * 0.85))
        if d.z < -0.5: continue
        b.sphere(0.055 + rnd.random() * 0.03, tuple(c + d * 0.13), md if rnd.random() < 0.15 else mf, noise=0.3, seed=i, seg=12, rings=8)
    top = Vector((0.04, -0.03, 0.37))  # the toadstool: red-orange cap, cream spots, on a short pale stalk
    seg(b, (0.02, -0.01, 0.22), tuple(top), 0.02, 0.016, M('ToadStalk', '#f4ead8', 0.8), 10)
    b.sphere(0.075, tuple(top), M('ToadCap', '#d8704a', 0.45), scale=(1, 1, 0.55))
    for k in range(9):
        a, e = k * 0.9, math.radians(30 + (k % 3) * 18)
        b.sphere(0.011, (top.x + math.cos(a) * math.cos(e) * 0.074, top.y + math.sin(a) * math.cos(e) * 0.074, top.z + math.sin(e) * 0.041),
                 M('ToadSpot', '#fff6e8', 0.7), scale=(1, 1, 0.45), seg=8, rings=5)


def tanuki_leaf(b):
    """The leaf a tanuki bandit sets on its head to change its shape: broad and green (the leaf family), its stalk bound
    with a cord banded brown and black like a tanuki's ringed tail. Propped up to face you."""
    since = len(b.parts.get('Body', []))
    base, L, W, tilt = (-0.24, 0.0, 0.02), 0.5, 0.34, 6
    leaf(b, base, 0, tilt, L, W, M('TanukiLeaf', '#5a8a36', 0.55), seed=3, nx=24, ny=14)
    ct, st = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))

    def on_leaf(t, y=0.0):  # a point on the leaf's upper face, t from the stalk (0) to the tip (1): the same curl as leaf()
        x, z = t * L, t * t * L * 0.25 + 0.008
        return (base[0] + x * ct - z * st, base[1] + y, base[2] + x * st + z * ct)
    mv = M('TanukiLeafVein', '#8aac5a', 0.6)
    chain(b, [on_leaf(t) for t in (0.0, 0.3, 0.6, 0.93)], 0.008, 0.002, mv, 6)  # midrib
    for t in (0.15, 0.3, 0.45, 0.6, 0.75):
        for sd in (-1, 1): seg(b, on_leaf(t), on_leaf(t + 0.12, sd * W * 0.34 * math.sin(math.pi * min(1.0, t + 0.12))), 0.0035, 0.0015, mv, 4)
    seg(b, base, (base[0] - 0.1, 0.012, 0.006), 0.011, 0.007, M('TanukiStalk', '#4a6a2a', 0.7), 8)
    for k in range(5):  # the banded cord
        b.torus(0.014, 0.0055, (base[0] - 0.02 - k * 0.016, 0.003, 0.016 - k * 0.002), M('TailBand' + str(k % 2), ('#7a5a3a', '#2a2420')[k % 2], 0.85),
                rot=(0, 90, 0), major=12, minor=5)
    pose(b, since, rot=(32, 0, 0), loc=(0, 0, 0.1))


def bat_wing(b):
    """A torn-off panel of mire-bat wing: leathery brown membrane (the membrane family, but opaque: a bat's wing is skin),
    scalloped between four long finger bones, with the hooked claw of the thumb at the wrist. Propped up to face you."""
    since = len(b.parts.get('Body', []))
    Wd, wx, wy = 0.6, -0.26, -0.2  # sheet size; the wrist
    fingers = [(8, 0.5), (32, 0.58), (56, 0.5), (80, 0.4)]  # angle from +x (deg), length (m)

    def reach(th):  # how far the membrane reaches at this angle: out to each finger tip, dipping in a scallop between
        for (a0, l0), (a1, l1) in zip(fingers, fingers[1:]):
            if a0 <= th <= a1:
                f = (th - a0) / (a1 - a0); return (l0 + (l1 - l0) * f) * (1 - 0.3 * math.sin(math.pi * f))
        return 0.0

    def keep(u, v):
        x, y = (u - 0.5) * Wd - wx, (v - 0.5) * Wd - wy
        th = math.degrees(math.atan2(y, x))
        return fingers[0][0] - 3 <= th <= fingers[-1][0] + 3 and math.hypot(x, y) < reach(min(max(th, fingers[0][0]), fingers[-1][0])) + 0.01
    sheet(b, Wd, Wd, M('BatMembrane', '#4a3c2e', 0.6), wave=0.007, seed=5, nx=30, ny=30, thick=0.006, outline=keep)
    mb, mvein = M('BatFinger', '#6a5a44', 0.55), M('BatVein', '#3a2e22', 0.7)
    for a, l in fingers:  # finger bones, bending slightly back toward the trailing edge
        d, n = Vector((math.cos(math.radians(a)), math.sin(math.radians(a)), 0)), Vector((-math.sin(math.radians(a)), math.cos(math.radians(a)), 0))
        chain(b, [(wx + d.x * l * t - n.x * 0.02 * math.sin(math.pi * t), wy + d.y * l * t - n.y * 0.02 * math.sin(math.pi * t), 0.01) for t in (0, 0.45, 0.75, 1.0)], 0.014, 0.004, mb, 8)
    for a in (20, 44, 68):  # veins fanning into the membrane between the fingers
        d = Vector((math.cos(math.radians(a)), math.sin(math.radians(a)), 0))
        seg(b, (wx + d.x * 0.08, wy + d.y * 0.08, 0.008), (wx + d.x * 0.3, wy + d.y * 0.3, 0.008), 0.003, 0.0015, mvein, 4)
    b.sphere(0.03, (wx, wy, 0.012), mb, scale=(1.2, 1, 0.7))  # the wrist, with the thumb and its hooked claw
    chain(b, [(wx, wy, 0.015), (wx - 0.04, wy - 0.035, 0.025), (wx - 0.075, wy - 0.045, 0.03)], 0.012, 0.008, mb, 8)
    chain(b, [(wx - 0.075, wy - 0.045, 0.03), (wx - 0.1, wy - 0.035, 0.045), (wx - 0.11, wy - 0.01, 0.035)], 0.008, 0.001, M('BatClaw', '#2a2218', 0.35), 8)
    mf = M('BatFur', '#3a3228', 0.95)
    for k in range(10):  # the furry stump of the forearm
        a = k * 0.63; seg(b, (wx - 0.01, wy - 0.02, 0.01), (wx - 0.05 + math.cos(a) * 0.03, wy - 0.07 + math.sin(a) * 0.02, 0.02 + (k % 3) * 0.01), 0.012, 0.002, mf, 5)
    pose(b, since, rot=(28, 0, 0), loc=(0, 0, 0.16))


def kappa_shard(b):
    """A piece broken off a kappa reaver's domed shell (the scale family, in shell browns): hexagonal scute seams across
    it, the pale inner layer showing along the break, and a bead of its head-dish water still clinging to it."""
    scale_plate(b, '#6a5a30', '#3a3018', 0.1, 5)
    surf = lambda x, y: 0.12 - (x / 0.17) ** 2 * 0.07 - ((y + 0.05) / 0.3) ** 2 * 0.05 + 0.004  # scale_plate's top face

    def inside(x, y):  # scale_plate's outline, pulled in a little from the rim
        v = y / 0.46 + 0.5
        return 0.02 < v < 0.9 and abs(x) < 0.17 * math.sin(math.pi * min(1.0, 0.15 + v * 0.95)) ** 0.7 * (1 - v * 0.55) * 0.85
    seam, cx, cy, r = M('Scute', '#2a2010', 0.8), 0.0, -0.05, 0.055
    corners = [(cx + math.cos(k * math.pi / 3) * r, cy + math.sin(k * math.pi / 3) * r) for k in range(6)]
    for (x0, y0), (x1, y1) in zip(corners, corners[1:] + corners[:1]):
        seg(b, (x0, y0, surf(x0, y0)), (x1, y1, surf(x1, y1)), 0.005, 0.005, seam, 5)
    for x0, y0 in corners:  # seams from each corner out to the rim, following the dome
        d, pts = Vector((x0 - cx, y0 - cy, 0)).normalized(), [(x0, y0, surf(x0, y0))]
        for s in range(1, 12):
            x, y = x0 + d.x * s * 0.012, y0 + d.y * s * 0.012
            if not inside(x, y): break
            pts.append((x, y, surf(x, y)))
        for p, q in zip(pts, pts[1:]): seg(b, p, q, 0.005, 0.005, seam, 5)
    rnd, bone = random.Random(9), M('ShellBreak', '#d8c89a', 0.9)
    for k in range(7):  # chips of the pale inner shell along the broken round end
        a = math.radians(200 + k * 20); b.ico(0.018 + rnd.random() * 0.01, (math.cos(a) * 0.1, -0.13 + math.sin(a) * 0.08, 0.04), bone, noise=0.5, seed=k, scale=(1, 1, 0.5))
    b.sphere(0.026, (0.035, 0.02, surf(0.035, 0.02) + 0.008), M('RiverWater', '#9fd8c8', 0.05, emit='#9fd8c8', es=0.4, alpha=0.55), scale=(1, 1, 0.5))


def red_bear_pelt(b):
    """An akaguma's red pelt (the pelt family), with the lacquered black shoulder plate (sode) of its ronin days still
    laced onto it: three overlapping lames edged in gold, tied with red silk."""
    pelt(b, '#8a3a1e', '#c88a5a', None, 12)
    lac, gold, lace = M('SodeLacquer', '#2a2a30', 0.25, 0.2), M('SodeGold', '#e8c040', 0.3, 0.9), M('SodeLace', '#b0302a', 0.7)
    for k in range(3):  # lowest lame first, each overlapping the one below like shingles
        y, z = 0.06 - k * 0.055, 0.075 + k * 0.014
        b.box((0.2, 0.065, 0.012), (0.06, y, z), lac, rot=(-14, 0, 6), bevel=0.004)
        b.box((0.204, 0.008, 0.014), (0.06 + math.sin(math.radians(6)) * 0.03, y - 0.03, z - 0.008), gold, rot=(-14, 0, 6))
    for x in (0.0, 0.12):  # the lacing, running down across the lames
        seg(b, (x, 0.09, 0.08), (x + 0.012, -0.1, 0.12), 0.006, 0.006, lace, 6)
    b.torus(0.022, 0.006, (0.06, 0.0, 0.118), gold, rot=(-14, 0, 0), major=16, minor=5)  # the clan's gold mon


def tengu_feather(b):
    """A gale tengu's black crow feather (the feather family, broad and glossy blue-black), bound at the quill with the
    red lacquered cord of its armour and a small brass bead. Stood on its quill, leaning, its face to the front."""
    rot, loc, L = (70, 35, 0), (0, 0, 0.3), 0.56
    feather(b, '#1a1e2a', '#3a4a6a', rot=rot, loc=loc, L=L, W=0.17, nx=12)
    d = Vector((0, 1, 0)); d.rotate(Euler([math.radians(a) for a in rot]))
    q, cord = Vector(loc) - d * L * 0.52, M('TenguCord', '#b0302a', 0.4)
    for k in range(3): b.torus(0.011, 0.0042, tuple(q - d * k * 0.013), cord, rot=rot_to(d), major=12, minor=4)
    tail = q - d * 0.02 + Vector((0.03, -0.02, -0.07))
    seg(b, tuple(q - d * 0.02), tuple(tail), 0.004, 0.004, cord, 5)
    b.sphere(0.012, tuple(tail), M('TenguBead', '#c8a040', 0.3, 0.9), seg=10, rings=6)


def rime_fur(b):
    """A hank of rime-ape fur (the pelt family, snow white over its blue-grey skin), with clumps of icicles frozen into
    the shag."""
    pelt(b, '#e8eef4', '#9aaab8', None, 13)
    ice, rnd = M('RimeIce', '#cfefff', 0.05, emit='#8ad8ff', es=0.6, alpha=0.8), random.Random(13)
    for cx, cy, n in [(-0.16, 0.07, 3), (0.13, -0.05, 4), (0.03, 0.11, 3), (-0.05, -0.1, 2), (0.21, 0.09, 3)]:
        for k in range(n):
            a = k / n * 6.28 + rnd.random(); h = 0.07 + rnd.random() * 0.07; t = 18 + rnd.random() * 18
            d = Vector((math.cos(a) * math.sin(math.radians(t)), math.sin(a) * math.sin(math.radians(t)), math.cos(math.radians(t))))
            p = Vector((cx + math.cos(a) * 0.015, cy + math.sin(a) * 0.015, 0.06)) + d * h / 2
            b.cone(0.016, 0.0, h, tuple(p), ice, rot=rot_to(d), verts=6, smooth=False)
        for k in range(6): b.sphere(0.008, (cx + rnd.uniform(-.05, .05), cy + rnd.uniform(-.05, .05), 0.062), M('Hoarfrost', '#ffffff', 0.4), scale=(1, 1, 0.35), seg=6, rings=4)


def jackal_fang(b):
    """A jackal raider's fang (the fang family, ivory on a tan root) strung on a teal sash cord through one of the gold
    rings the raiders wear in their ears."""
    fang(b, '#f0e8d0', '#c89a5a')
    gold = M('JackalGold', '#d8b040', 0.25, 0.95)
    b.torus(0.036, 0.007, (0.02, 0.0, 0.05), gold, rot=(90, 0, 0), major=24, minor=6)
    teal = M('JackalSash', '#3aa8a0', 0.8)
    for k in range(5):  # the cord's frayed end lying on the ground
        seg(b, (-0.01, 0.0, 0.02), (-0.13 - (k % 2) * 0.02, (k - 2) * 0.018, 0.004), 0.006, 0.004, teal, 5)
    b.cyl(0.012, 0.03, (-0.015, 0.0, 0.02), teal, rot=(0, 90, 0), verts=10)


def glass_horn(b):
    """One of a glasshorn oryx's horns: long, straight and ridged near the base like the tusk family's rings, but of
    translucent sea-glass green, set in a cuff of the oryx's white hide with the black band of its face mask."""
    glass = M('SeaGlass', '#9ff0e8', 0.06, emit='#9ff0e8', es=0.35, alpha=0.75)
    base, tip = Vector((0.0, 0.0, 0.035)), Vector((0.2, 0.05, 0.64))
    d = tip - base; u = d.normalized()
    chain(b, [tuple(base + d * t + Vector((0, 0, math.sin(t * math.pi) * 0.012))) for t in (0, 0.25, 0.5, 0.75, 1.0)], 0.045, 0.005, glass, 14)
    ridge = M('SeaGlassRidge', '#c8fff8', 0.05, emit='#9ff0e8', es=0.6, alpha=0.8)
    for k in range(8):  # the ridges (annulations), crowded near the base and fading out halfway up
        t = 0.05 + k * 0.045 + k * k * 0.002
        b.torus(0.045 - 0.04 * t - 0.002, 0.0045 * (1 - k / 10), tuple(base + d * t + Vector((0, 0, math.sin(t * math.pi) * 0.012))), ridge, rot=rot_to(u), major=18, minor=5)
    b.cyl(0.062, 0.06, tuple(base + u * 0.005), M('OryxHide', '#f0e8d8', 0.95), rot=rot_to(u), verts=18)
    b.torus(0.063, 0.011, tuple(base + u * 0.022), M('OryxMask', '#2a2420', 0.9), rot=rot_to(u), major=24, minor=6)
    b.sphere(0.012, tuple(base + d * 0.8 + Vector((0.01, -0.02, 0.01))), M('Glint', '#ffffff', 0.05, emit='#ffffff', es=4.0), seg=8, rings=5)


def rusted_collar(b):
    """A rust hound's spiked collar: brass gone brown with rust (the gear family's metal), a buckle, and the round tag of
    the clockmaker who kept it, stamped with a cog. Propped up so its spikes show."""
    since = len(b.parts.get('Body', []))
    R, band, brass, rust = 0.17, M('CollarBand', '#6a4028', 0.8, 0.4), M('CollarBrass', '#b08a40', 0.35, 0.9), M('CollarRust', '#8a4a24', 0.95)
    b.torus(R, 0.02, (0, 0, 0), band, scale=(1, 1, 1.5), major=48, minor=8)
    for z in (-0.024, 0.024): b.torus(R + 0.004, 0.005, (0, 0, z), brass, major=48, minor=4)  # brass rims
    rnd = random.Random(8)
    for k in range(11):  # the spikes, all round except at the buckle
        a = math.radians(-90 + 30 + k * 27.3); out = Vector((math.cos(a), math.sin(a), 0))
        b.cone(0.016, 0.0, 0.055, tuple(out * (R + 0.045)), brass, rot=rot_to(out), verts=8)
        b.cyl(0.02, 0.008, tuple(out * (R + 0.02)), brass, rot=rot_to(out), verts=10)
        for _ in range(2): b.ico(0.012, tuple(out * (R + 0.018) + Vector((0, 0, rnd.uniform(-0.02, 0.02)))), rust, noise=0.5, seed=k, scale=(1, 1, 0.6), rot=rot_to(out))
    b.box((0.075, 0.02, 0.07), (0, -R - 0.012, 0), brass, bevel=0.004)  # the buckle: a frame and its tongue
    b.box((0.05, 0.024, 0.045), (0, -R - 0.013, 0), M('BuckleGap', '#2a1a10', 0.9))
    b.box((0.008, 0.03, 0.05), (0, -R - 0.018, 0), brass)
    pose(b, since, rot=(35, 0, 0), loc=(0, 0.02, 0.13))
    # the tag hangs from a small ring under the buckle and lies on the ground in front
    b.torus(0.014, 0.0035, (0, -0.165, 0.03), brass, rot=(0, 90, 0), major=14, minor=4)
    b.cyl(0.048, 0.008, (0, -0.215, 0.006), brass, verts=28)
    b.torus(0.048, 0.004, (0, -0.215, 0.01), M('TagRim', '#8a6a30', 0.35, 0.9), major=28, minor=4)
    cog = M('TagCog', '#6a5020', 0.4, 0.8)
    b.cyl(0.016, 0.004, (0, -0.215, 0.012), cog, verts=16)
    for k in range(8): a = k / 8 * 6.28; b.box((0.008, 0.008, 0.004), (math.cos(a) * 0.02, -0.215 + math.sin(a) * 0.02, 0.012), cog, rot=(0, 0, math.degrees(a)))


def nightbloom_pelt(b):
    """A nightbloom panther's black pelt (the pelt family) whose rosettes are glowing pink night-blooming flowers, with a
    thorny vine trailing across it."""
    pelt(b, '#1e1a2a', '#2e2640', None, 14)
    petal, heart = M('NightPetal', '#ff7ad8', 0.4, emit='#ff7ad8', es=1.6), M('NightHeart', '#c890ff', 0.3, emit='#c890ff', es=2.5)
    for cx, cy, s in [(-0.17, 0.06, 1.0), (-0.04, -0.09, 1.2), (0.1, 0.07, 0.9), (0.2, -0.07, 1.1), (0.02, 0.14, 0.8), (-0.2, -0.1, 0.7)]:
        for k in range(5):
            a = k / 5 * 6.28 + cx * 10
            b.sphere(0.024 * s, (cx + math.cos(a) * 0.024 * s, cy + math.sin(a) * 0.024 * s, 0.065), petal, scale=(1.4, 0.8, 0.3), rot=(0, 0, math.degrees(a)), seg=10, rings=6)
        b.sphere(0.011 * s, (cx, cy, 0.072), heart, seg=8, rings=5)
    vine = M('NightVine', '#2a4a2a', 0.7)
    pts = [(-0.28, -0.02, 0.055), (-0.12, 0.0, 0.07), (0.0, 0.03, 0.07), (0.14, -0.01, 0.07), (0.3, 0.02, 0.055)]
    chain(b, pts, 0.008, 0.005, vine, 6)
    for k, p in enumerate(pts[1:-1]): leaf(b, p, 70 + k * 110, 5, 0.06, 0.03, M('NightLeaf', '#3a6a3a', 0.6), seed=k)


# ------------------------------------------------------------------ food
def onigiri(b, rice='#f4f0e8', grilled=False):
    """A triangular rice ball standing up, a strip of nori wrapped round its base."""
    b.cone(0.2, 0.2, 0.13, (0, 0, 0.12), M(f'Rice{rice}', rice, 0.95), rot=(90, -90, 0), verts=3, bevel=0.035)
    b.box((0.11, 0.145, 0.085), (0, 0, 0.042), M('Nori', '#101a12', 0.7), bevel=0.008)
    if grilled:
        for k in range(3): b.box((0.16, 0.01, 0.015), (0, -0.078, 0.13 + k * 0.045), M('Grill', '#5a2a10', 0.9))
        b.ico(0.03, (0.05, -0.08, 0.26), M('Ember', '#ff7a2a', 0.3, emit='#ff5a1a', es=4.0), sub=1)
    rnd, mr = random.Random(3), M(f'Grain{rice}', rice, 0.9)
    for _ in range(40):  # rice grains on the surface
        a = rnd.random() * 6.28; h = 0.05 + rnd.random() * 0.2; w = 0.19 * (1 - (h - 0.05) / 0.3)
        b.sphere(0.012, (math.cos(a) * w * 0.55, -0.066 if rnd.random() < 0.5 else 0.066, h), mr, scale=(1.6, 0.7, 0.8), seg=6, rings=4)
    for _ in range(12): b.sphere(0.004, (rnd.uniform(-.06, .06), -0.069, rnd.uniform(0.12, 0.22)), M('Sesame', '#1a1a1a', 0.6), seg=5, rings=3)


def herb(b):
    mg = M('Herb', '#4a9a3a', 0.6)
    for i in range(7): leaf(b, (0, 0, 0.05), i * 51, 25 + (i % 3) * 15, 0.26, 0.09, mg, seed=i)
    seg(b, (0, 0, -0.08), (0, 0, 0.06), 0.015, 0.012, M('Stem', '#6a7a2a', 0.8), 6)
    b.torus(0.022, 0.007, (0, 0, -0.02), M('Twine', '#c8a870', 0.9))
    for i in range(7): b.cone(0.004, 0.001, 0.2, (math.cos(math.radians(i * 51)) * 0.08, math.sin(math.radians(i * 51)) * 0.08, 0.1), M('LeafVein', '#9ad07a', 0.6), rot=(0, 60, i * 51), verts=4)
    for k in range(5): b.sphere(0.012, (math.cos(k) * 0.03, math.sin(k) * 0.03, 0.2), M('Blossom', '#f0f0ff', 0.6), seg=6, rings=4)


def bottle(b, liquid, glow):
    b.sphere(0.14, (0, 0, 0.14), M('Glass', '#e8f0f0', 0.05, alpha=0.35))
    b.sphere(0.12, (0, 0, 0.12), M(f'Liquid{liquid}', liquid, 0.1, emit=glow, es=1.5), scale=(1, 1, 0.8))
    b.cyl(0.04, 0.14, (0, 0, 0.32), M('Glass', '#e8f0f0', 0.05, alpha=0.35))
    b.cyl(0.042, 0.05, (0, 0, 0.41), M('Cork', '#8a6a3a', 0.9))
    b.torus(0.045, 0.008, (0, 0, 0.36), M('CordRed', '#b0302a', 0.7))
    b.box((0.12, 0.005, 0.08), (0, -0.142, 0.13), M('Label', '#e8dcc0', 0.8)); b.box((0.05, 0.006, 0.05), (0, -0.145, 0.13), M('LabelMark', '#b0302a', 0.6))
    b.sphere(0.045, (0, 0, 0.44), M('Wax', '#a02020', 0.4), scale=(1, 1, 0.5))
    for k in range(5): b.sphere(0.01, (math.cos(k) * 0.06, math.sin(k) * 0.06, 0.1 + k * 0.02), M('Bubble', '#ffffff', 0.05, alpha=0.5), seg=6, rings=4)


def salve(b):
    b.cone(0.14, 0.12, 0.16, (0, 0, 0.08), M('Clay', '#b87848', 0.8), verts=20)
    b.cyl(0.125, 0.02, (0, 0, 0.16), M('Paste', '#7ab85a', 0.6), verts=20)
    b.sphere(0.05, (0.02, 0, 0.17), M('Paste', '#7ab85a', 0.6), scale=(1, 1, 0.5))
    b.box((0.03, 0.02, 0.2), (0.12, 0, 0.2), M('Spatula', '#d8c098', 0.8), rot=(0, -25, 0))
    b.cyl(0.15, 0.03, (-0.2, 0.05, 0.015), M('Clay', '#b87848', 0.8), verts=20); b.cyl(0.03, 0.03, (-0.2, 0.05, 0.045), M('Clay', '#b87848', 0.8), verts=10)  # the lid, set aside
    b.torus(0.135, 0.01, (0, 0, 0.12), M('Glaze', '#2a4a3a', 0.4), major=24, minor=5)


def mushroom(b):
    for i, (x, y, s) in enumerate([(0, 0, 1.0), (0.1, 0.06, 0.7), (-0.08, 0.07, 0.6)]):
        seg(b, (x, y, 0), (x + 0.01, y, 0.18 * s), 0.035 * s, 0.028 * s, M('Stalk', '#efe4cc', 0.8), 10)
        b.sphere(0.11 * s, (x + 0.01, y, 0.18 * s), M('Cap', '#7a4a2a', 0.7), scale=(1, 1, 0.45))
        for k in range(3): b.box((0.06 * s, 0.008, 0.005), (x + 0.01, y, 0.225 * s), M('CapCut', '#e8d8b8', 0.8), rot=(0, 0, k * 60))
    for i, (x, y, s_) in enumerate([(0, 0, 1.0), (0.1, 0.06, 0.7), (-0.08, 0.07, 0.6)]):
        for k in range(16): a = k / 16 * 6.28; b.box((0.07 * s_, 0.003, 0.012 * s_), (x + 0.01 + math.cos(a) * 0.045 * s_, y + math.sin(a) * 0.045 * s_, 0.165 * s_), M('Gill', '#d8c8a8', 0.8), rot=(0, 0, math.degrees(a)))
        b.torus(0.03 * s_, 0.006 * s_, (x + 0.01, y, 0.12 * s_), M('StalkRing', '#e8dcc0', 0.8), major=12, minor=4)
    for k in range(6): b.ico(0.008, (math.cos(k) * 0.12, math.sin(k) * 0.12, 0.005), M('Soil', '#4a3a2a', 0.9), sub=1)


def fish(b, skin='#7a8a9a', belly='#e8ecef', scale='#9aa8b8', fin='#5a6a7a', deep=1.0, spots=None, glow=None, plate=True, grill=False, key='F'):
    """A fish lying on its side: body, pale belly, tail and dorsal fin, eyes, gill covers, rows of scales, fin rays;
    `deep` makes the body taller (sea bream), `spots` adds speckles, `glow` makes fins and spots shine."""
    m, mb = M(f'FishSkin{key}', skin, 0.3, 0.3), M(f'FishBelly{key}', belly, 0.4)
    mf = M(f'Fin{key}', fin, 0.4, emit=glow, es=1.5) if glow else M(f'Fin{key}', fin, 0.5)
    b.sphere(0.1, (0, 0, 0.1), m, scale=(2.6, 0.55, 0.9 * deep), seg=24, rings=12)
    b.sphere(0.08, (0, 0.0, 0.07), mb, scale=(2.5, 0.52, 0.6 * deep))
    o = sheet(b, 0.12, 0.14 * deep, mf, wave=0.0, nx=3, ny=3, thick=0.008, outline=lambda u, v: abs(v - 0.5) < u * 0.5 + 0.1)
    lib._apply_xf(o, (-0.31, 0, 0.1), (90, 0, 0), (1, 1, 1))
    b.cone(0.05 * deep, 0.0, 0.1, (0.0, 0, 0.1 + 0.09 * deep), mf, rot=(0, -80, 0), verts=4, scale=(1, 0.2, 1))
    for sd in (-1, 1): b.sphere(0.018, (0.2, sd * 0.045, 0.12), M('Eye', '#101010', 0.2))
    if grill:
        for k in range(4): b.torus(0.07 - k * 0.004, 0.005, (-0.1 + k * 0.08, 0, 0.1), M('Grill', '#3a2a1a', 0.9), rot=(0, 90, 0), major=16, minor=4)
    msc = M(f'FishScale{key}', scale, 0.3, 0.4)
    for r in range(3):
        for k in range(9): b.torus(0.018, 0.003, (-0.18 + k * 0.045, 0.052 - r * 0.004, 0.14 - r * 0.03), msc, rot=(90, 0, 0), major=10, minor=3, half=True)
    for sd in (-1, 1): b.torus(0.04, 0.004, (0.14, sd * 0.05, 0.1), M(f'Gill{key}', fin, 0.4), rot=(90, 0, 90), major=12, minor=3, half=True)
    for k in range(5): seg(b, (-0.3, 0, 0.1), (-0.37, 0, 0.04 + k * 0.03 * deep), 0.003, 0.001, mf, 4)
    if spots:
        rnd, ms = random.Random(len(key) * 7), M(f'Spot{key}', spots, 0.3, emit=glow, es=2.0) if glow else M(f'Spot{key}', spots, 0.4)
        for _ in range(24): b.sphere(0.011, (rnd.uniform(-0.2, 0.16), rnd.choice((-1, 1)) * 0.052, rnd.uniform(0.07, 0.15)), ms, seg=6, rings=4)
    if plate: b.cyl(0.18, 0.015, (0, 0, 0.0), M('LeafPlate', '#4a8a3a', 0.6), scale=(2, 1, 1), verts=20)  # on a leaf


def eel(b):
    """A long marsh eel coiled on a leaf."""
    m, mb = M('EelSkin', '#3a4a2a', 0.25, 0.3), M('EelBelly', '#b8b070', 0.4)
    pts = [(math.cos(t) * (0.18 - t * 0.012), math.sin(t) * (0.18 - t * 0.012) * 0.8, 0.05 + t * 0.004) for t in [i * 0.12 for i in range(58)]]
    chain(b, pts, 0.035, 0.012, m, verts=10)
    chain(b, [(x, y, z - 0.012) for x, y, z in pts[:-3]], 0.022, 0.01, mb, verts=8)
    hx, hy, hz = pts[0]
    for sd in (-1, 1): b.sphere(0.009, (hx + 0.01, hy + sd * 0.02, hz + 0.02), M('Eye', '#101010', 0.2))
    b.cyl(0.24, 0.015, (0, 0, 0.0), M('LeafPlate', '#4a8a3a', 0.6), verts=20)


def koi(b):
    """A golden koi: orange-gold with white patches and long flowing fins, in a shallow glazed dish of water."""
    fish(b, skin='#f0a020', belly='#fff4e0', scale='#ffd040', fin='#ffe6b0', deep=1.05, spots='#ffffff', plate=False, grill=False, key='K')
    for sd in (-1, 1):
        o = sheet(b, 0.1, 0.08, M('KoiFin', '#fff0d0', 0.4, alpha=0.8), wave=0.02, nx=4, ny=3, thick=0.004)
        lib._apply_xf(o, (0.08, sd * 0.07, 0.05), (sd * 60, 0, 20), (1, 1, 1))
    b.cyl(0.26, 0.03, (0, 0, -0.01), M('Dish', '#2a3a5a', 0.3), scale=(1.6, 1, 1), verts=32)
    b.cyl(0.24, 0.01, (0, 0, 0.02), M('Water', '#8ac8e8', 0.05, alpha=0.5), scale=(1.6, 1, 1), verts=32)


def shioyaki(b, n=1, key='G'):
    """Salt-grilled fish on bamboo skewers, crisp and charred, salt on the tail, with grated daikon and a leaf."""
    for i in range(n):
        a = (i - (n - 1) / 2) * 0.5
        dx, dy = math.sin(a) * 0.12 * (n > 1), math.cos(a) * 0.1 * (i - (n - 1) / 2)
        b.sphere(0.09, (dx, dy, 0.1), M('GrilledSkin', '#9a6a3a', 0.6), scale=(2.4, 0.55, 0.85), seg=20, rings=10)
        rnd = random.Random(i + 3)
        for _ in range(7): b.box((0.02, 0.004, 0.05), (dx + rnd.uniform(-0.15, 0.15), dy + 0.05, 0.11), M('Char', '#2a1208', 0.9), rot=(0, rnd.uniform(-30, 30), 0))
        b.cone(0.045, 0.0, 0.1, (dx - 0.26, dy, 0.1), M('SaltTail', '#f4f0e8', 0.9), rot=(0, 90, 0), verts=4, scale=(1, 0.2, 1))
        b.sphere(0.015, (dx + 0.18, dy + 0.045, 0.12), M('Eye', '#f0f0e8', 0.4))
        seg(b, (dx + 0.3, dy, 0.1), (dx - 0.35, dy, 0.12), 0.006, 0.005, M('Skewer', '#d8c098', 0.8), 6)
    b.cyl(0.24 if n > 1 else 0.2, 0.018, (0, 0, -0.01), M('Plate', '#e8e0d0', 0.35), scale=(1.5, 1, 1), verts=28)
    b.ico(0.04, (0.2, -0.1, 0.03), M('Daikon', '#f8f8f0', 0.8), noise=0.4, seed=2, sub=1)
    b.cyl(0.06, 0.005, (0.21, -0.1, 0.0), M('ShisoLeaf', '#3a7a3a', 0.6), verts=12)


def unagi_don(b):
    """Glazed eel on rice in a black and red lacquer box (jubako), with pepper and pickles."""
    b.box((0.36, 0.26, 0.12), (0, 0, 0.06), M('LacquerBlack', '#1a1414', 0.25), bevel=0.02)
    b.box((0.33, 0.23, 0.02), (0, 0, 0.115), M('LacquerRed', '#a0201a', 0.3))
    b.box((0.31, 0.21, 0.04), (0, 0, 0.13), M('Rice', '#f4f0e8', 0.95))
    for k in range(3):
        b.box((0.09, 0.19, 0.025), (-0.1 + k * 0.1, 0, 0.162), M('Kabayaki', '#6a3212', 0.35), bevel=0.01)
        for j in range(3): b.box((0.09, 0.004, 0.004), (-0.1 + k * 0.1, -0.06 + j * 0.06, 0.176), M('Char', '#2a1208', 0.9))
    for k in range(3): b.box((0.05, 0.03, 0.01), (0.14, -0.08 + k * 0.03, 0.155), M('Pickle', '#f0d040', 0.6), rot=(10, 0, 20))
    for s_ in (-1, 1): seg(b, (0.22, s_ * 0.015, 0.14), (-0.2, s_ * 0.03, 0.2), 0.008, 0.005, M('Chopstick', '#3a1a10', 0.5), 6)


def pepper(b):
    chain(b, [(0, 0, 0.3), (0.03, 0, 0.22), (0.06, 0, 0.12), (0.04, 0, 0.04), (0.0, 0, 0.0)], 0.05, 0.01, M('Pepper', '#d82818', 0.25))
    b.cone(0.045, 0.02, 0.04, (0, 0, 0.33), M('Calyx', '#3a7a2a', 0.6), verts=6)
    seg(b, (0, 0, 0.34), (0.03, 0, 0.42), 0.01, 0.008, M('Stem', '#3a6a2a', 0.7), 6)
    for k in range(3): b.torus(0.04 - k * 0.008, 0.004, (0.04 - k * 0.012, 0, 0.26 - k * 0.07), M('PepperFold', '#a81810', 0.3), rot=(0, 90, 0), major=14, minor=4, half=True)
    b.sphere(0.012, (0.02, -0.04, 0.24), M('Shine', '#ffffff', 0.05, emit='#ffffff', es=0.4), seg=6, rings=4)


def mint(b):
    ml = M('Mint', '#9ad8d0', 0.5, emit='#7ad0ff', es=0.25)
    seg(b, (0, 0, 0), (0, 0, 0.36), 0.012, 0.008, M('MintStem', '#5a9a8a', 0.6), 6)
    for i in range(8): leaf(b, (0, 0, 0.08 + (i // 2) * 0.07), i * 90 + (i // 2) * 30, 20, 0.12 - (i // 2) * 0.015, 0.07, ml, seed=i)
    for i in range(6): b.sphere(0.01, (math.cos(i) * 0.02, math.sin(i) * 0.02, 0.37), M('MintFlower', '#c8b0ff', 0.5), seg=6, rings=4)
    b.sphere(0.02, (0, 0, 0.0), M('Frost', '#ffffff', 0.2, emit='#bfe8ff', es=0.8), scale=(3, 3, 0.3))


def honey(b):
    mh = M('Honey', '#f0a020', 0.1, emit='#c07010', es=0.3)
    b.cone(0.13, 0.11, 0.22, (0, 0, 0.11), M('HoneyPot', '#d8b070', 0.6), verts=20)
    b.cyl(0.115, 0.02, (0, 0, 0.225), mh, verts=20)
    chain(b, [(0.12, 0, 0.21), (0.135, 0, 0.14), (0.13, 0, 0.1)], 0.02, 0.008, mh, 8)
    seg(b, (0.02, 0, 0.18), (0.1, 0.02, 0.42), 0.012, 0.012, M('Dipper', '#8a6a3a', 0.8), 8)
    for k in range(3): b.torus(0.03 - k * 0.004, 0.01, (0.02, 0, 0.2 - k * 0.02), M('Dipper', '#8a6a3a', 0.8))
    b.torus(0.125, 0.012, (0, 0, 0.19), M('PotRope', '#8a6a3a', 0.9), major=24, minor=5)
    hc = M('Comb', '#e8a030', 0.3, emit='#a06010', es=0.2)
    for k in range(7): a = k * 1.05; b.cyl(0.025, 0.03, (-0.2 + math.cos(a) * (0.05 if k else 0), 0.05 + math.sin(a) * (0.05 if k else 0), 0.015), hc, verts=6)


def bamboo(b):
    for k in range(5):
        r = 0.1 * (1 - k / 5) + 0.02
        b.cone(r + 0.02, r * 0.6, 0.12, (0, 0, 0.05 + k * 0.08), M('Sheath' + str(k % 2), ['#8a7a3a', '#6a7a3a'][k % 2], 0.7), verts=10, rot=(0, 0, k * 30))
    b.cone(0.03, 0.0, 0.12, (0, 0, 0.47), M('ShootTip', '#9ab04a', 0.6), verts=8)
    for k in range(5): b.torus(0.1 * (1 - k / 5) + 0.035, 0.006, (0, 0, 0.1 + k * 0.08), M('Node', '#5a5a2a', 0.8), major=16, minor=4)
    for k in range(4): leaf(b, (0, 0, 0.4), k * 90 + 20, 70, 0.08, 0.03, M('ShootLeaf', '#8ab04a', 0.6), seed=k)


def radish(b):
    chain(b, [(0, 0, 0.26), (0, 0, 0.15), (0.01, 0, 0.05), (0.03, 0, -0.05), (0.04, 0, -0.1)], 0.07, 0.01, M('Daikon', '#f4f0e8', 0.6), 14)
    ml = M('RadishLeaf', '#4a9a3a', 0.6)
    for i in range(6): leaf(b, (0, 0, 0.27), i * 60, 55, 0.2, 0.08, ml, seed=i + 10)
    for k in range(8): a = k * 0.8; seg(b, (0.035, 0, -0.08), (0.035 + math.cos(a) * 0.05, math.sin(a) * 0.05, -0.14 - (k % 3) * 0.02), 0.003, 0.001, M('RootHair', '#e8e0d0', 0.8), 4)
    for k in range(5): b.torus(0.06 - k * 0.008, 0.003, (0.005 * k, 0, 0.2 - k * 0.05), M('RadishLine', '#dcd4c4', 0.7), major=16, minor=3)


def honey_cake(b):
    for k in range(3): b.cyl(0.12 - k * 0.02, 0.07, (0, 0, 0.04 + k * 0.07), M('Mochi', '#f4ecdc', 0.9), verts=24, bevel=0.02)
    b.sphere(0.1, (0, 0, 0.23), M('Honey', '#f0a020', 0.1, emit='#c07010', es=0.3), scale=(1, 1, 0.25))
    b.cyl(0.16, 0.02, (0, 0, 0.0), M('Plate', '#2a3a5a', 0.4), verts=24)
    mh = M('Honey', '#f0a020', 0.1, emit='#c07010', es=0.3)
    for k in range(6): a = k * 1.05; chain(b, [(math.cos(a) * 0.08, math.sin(a) * 0.08, 0.23), (math.cos(a) * 0.1, math.sin(a) * 0.1, 0.16), (math.cos(a) * 0.105, math.sin(a) * 0.105, 0.12)], 0.012, 0.005, mh, 6)
    for k in range(3): leaf(b, (0.12, 0.05, 0.02), k * 40, 5, 0.08, 0.04, M('Garnish', '#4a8a3a', 0.6), seed=k)


def skewer(b):
    seg(b, (-0.02, 0, -0.05), (0.02, 0, 0.5), 0.008, 0.006, M('Skewer', '#d8c098', 0.8), 6)
    for k, c in enumerate(['#8a3a1a', '#6ab04a', '#9a4a22', '#e8a040', '#8a3a1a']):
        b.ico(0.045, (k * 0.007, 0, 0.06 + k * 0.08), M(f'Meat{c}', c, 0.7), noise=0.3, seed=k, sub=1)
    for k in range(5): b.box((0.07, 0.004, 0.006), (k * 0.007, -0.04, 0.06 + k * 0.08), M('Char', '#2a1208', 0.9), rot=(0, 30, 0))
    b.cyl(0.18, 0.015, (0, 0, -0.06), M('Plate', '#2a3a5a', 0.4), scale=(1.4, 0.7, 1), verts=24)


def rice_bowl(b, topping):
    b.cone(0.13, 0.2, 0.16, (0, 0, 0.08), M('Ceramic', '#e8e0d0', 0.3), verts=24)
    b.torus(0.195, 0.012, (0, 0, 0.16), M('Glaze', '#2a4a7a', 0.3))
    b.sphere(0.18, (0, 0, 0.14), M('Rice', '#f4f0e8', 0.95), scale=(1, 1, 0.35))
    for k in range(4): b.cyl(0.04, 0.012, (math.cos(k * 1.6) * 0.07, math.sin(k * 1.6) * 0.07, 0.205), M(f'Top{topping}', topping, 0.5), rot=(10, 10, 0), verts=12)
    for s in (-1, 1): seg(b, (0.2, s * 0.02, 0.2), (-0.12, s * 0.03, 0.26), 0.008, 0.005, M('Chopstick', '#3a1a10', 0.5), 6)
    rnd, mr = random.Random(2), M('Grain', '#fbf8f0', 0.9)
    for _ in range(40): a, r = rnd.random() * 6.28, rnd.random() * 0.15; b.sphere(0.01, (math.cos(a) * r, math.sin(a) * r, 0.2 - r * 0.3), mr, scale=(1.6, 0.8, 0.8), seg=6, rings=4)
    for k in range(3): b.box((0.05, 0.03, 0.01), (0.1, -0.05 + k * 0.035, 0.2), M('Pickle', '#f0d040', 0.6), rot=(10, 0, 20))
    for _ in range(14): b.sphere(0.004, (rnd.uniform(-.1, .1), rnd.uniform(-.1, .1), 0.215), M('Sesame', '#1a1a1a', 0.6), seg=5, rings=3)


def dubious(b):
    b.cyl(0.18, 0.02, (0, 0, 0.0), M('Plate', '#6a6a60', 0.6), verts=24)
    rnd = random.Random(9)
    for k in range(6): b.ico(0.07 + rnd.random() * 0.03, (rnd.uniform(-.08, .08), rnd.uniform(-.08, .08), 0.05 + k * 0.012), M('Mush' + str(k % 3), ['#4a3a4a', '#5a4a3a', '#3a3a2a'][k % 3], 0.9), noise=0.5, seed=k, sub=1)
    for k in range(3): b.sphere(0.03 + k * 0.012, (0.02, 0, 0.2 + k * 0.08), M('Fume', '#8a7aa0', 0.9, alpha=0.4), noise=0.2, seed=k)
    for k in range(5): b.sphere(0.015, (rnd.uniform(-.1, .1), rnd.uniform(-.1, .1), 0.12), M('Blob', '#6a8a3a', 0.2, alpha=0.8), seg=8, rings=5)


# ------------------------------------------------------------------ wood and fire
def billet(b, a, c, r, bark, cut, verts=7):
    """A length of split wood: bark round it, pale cut wood at both ends."""
    a, c = Vector(a), Vector(c); d = (c - a).normalized()
    seg(b, a, c, r, r * 0.9, bark, verts)
    b.cyl(r * 0.88, 0.006, tuple(a - d * 0.002), cut, rot=rot_to(d), verts=verts)
    b.cyl(r * 0.8, 0.006, tuple(c + d * 0.002), cut, rot=rot_to(d), verts=verts)


def firewood(b):
    """An armful: three split lengths, one laid across the others."""
    bark, cut = M('FireBark', '#4f3825', 0.95), M('FireCut', '#c8a064', 0.85)
    billet(b, (-0.19, -0.05, 0.045), (0.19, -0.06, 0.045), 0.045, bark, cut)
    billet(b, (-0.17, 0.05, 0.04), (0.2, 0.06, 0.04), 0.04, bark, cut)
    billet(b, (-0.14, 0.0, 0.11), (0.17, -0.03, 0.115), 0.038, bark, cut)


def wood_bundle(b):
    """Seven logs tied with two turns of straw rope, a carrying loop on top: long along X."""
    bark, bark2, cut, rope = M('FireBark', '#4f3825', 0.95), M('FireBark2', '#6a4c30', 0.95), M('FireCut', '#c8a064', 0.85), M('Rope', '#c8b277', 1.0)
    rnd = random.Random(4); L = 0.32
    spots = [(0, 0, 0.05)] + [(math.cos(a * math.tau / 6) * 0.094, math.sin(a * math.tau / 6) * 0.094, 0.045) for a in range(6)]
    for i, (y, z, r) in enumerate(spots):
        s0, s1 = rnd.uniform(0, 0.05), rnd.uniform(0, 0.05)
        billet(b, (-L + s0, y, z), (L - s1, y, z), r, bark2 if i % 3 == 1 else bark, cut, 8)
    for x in (-0.17, 0.17):
        b.torus(0.145, 0.0115, (x, 0, 0), rope, rot=(0, 90, 0), major=14, minor=5)
        b.torus(0.145, 0.0105, (x + 0.021, 0, 0), rope, rot=(0, 90, 0), major=14, minor=5)
        b.sphere(0.022, (x + 0.01, 0, 0.15), rope, seg=8, rings=5, scale=(1.2, 1, 0.8))
    b.torus(0.17, 0.01, (0, 0, 0.14), rope, rot=(90, 0, 0), major=16, minor=5, scale=(1, 0.28, 1))  # the loop he slings it by


def log(b):
    """A log from a felled tree: a length of trunk in its bark, the pale cut ends ringed, the stub of a branch. Long along X."""
    bark, bark2, cut, ring = M('LogBark', '#4f3825', 0.95), M('LogBark2', '#3a2a1c', 0.95), M('LogCut', '#c8a064', 0.85), M('LogRing', '#9a7444', 0.85)
    billet(b, (-0.33, 0, 0.095), (0.33, 0.01, 0.092), 0.095, bark, cut, 11)
    for x in (-0.335, 0.335):
        for k, r in enumerate((0.06, 0.035)):
            b.torus(r, 0.0035, (x + (0.004 if x > 0 else -0.004), 0.005 * k, 0.094), ring, rot=(0, 90, 0), major=16, minor=4)
    seg(b, (0.06, 0.06, 0.15), (0.12, 0.14, 0.2), 0.024, 0.015, bark2, 6)  # a lopped branch
    b.cyl(0.015, 0.006, (0.122, 0.142, 0.202), cut, rot=(-40, 25, 0), verts=6)


def plank(b):
    """A plank split from a log and planed: a pale board, the grain running along its face, one edge still barked."""
    wood, grain, bark = M('PlankWood', '#b89060', 0.8), M('PlankGrain', '#8a6a40', 0.85), M('PlankBark', '#4f3825', 0.95)
    b.box((0.64, 0.17, 0.032), (0, 0, 0.016), wood, bevel=0.004)
    for k in range(5):
        b.box((0.6 - (k % 2) * 0.12, 0.004, 0.002), ((k % 2) * 0.04, -0.06 + k * 0.03, 0.0325), grain)
    b.box((0.62, 0.012, 0.03), (0, 0.089, 0.016), bark, bevel=0.003)


def campfire(b):
    """A ring of river stones, a tent of logs burnt black at the tips, coals and ash. In the game (world/Campfires.ts) the
    Camp* materials are told apart by name: when the fire has burnt out only the stones and ash stay. About 1.3 m across."""
    rnd = random.Random(11)
    stone, stone2, ash = M('CampStone', '#73706a', 0.95), M('CampStone2', '#5c5a55', 0.95), M('CampAsh', '#5e5a55', 1.0)
    bark, charred, coal = M('CampBark', '#4a3524', 0.95), M('CampChar', '#17110d', 0.9, emit='#ff5a1e', es=0.5), M('CampCoal', '#2a1208', 0.8, emit='#ff6a20', es=2.0)
    n = 10
    for i in range(n):
        a = i / n * math.tau + rnd.uniform(-0.1, 0.1); R = 0.55 + rnd.uniform(-0.03, 0.03); r = rnd.uniform(0.1, 0.145)
        b.ico(r, (math.cos(a) * R, math.sin(a) * R, r * 0.42), stone2 if i % 3 == 1 else stone, sub=2, noise=0.18, seed=i, scale=(1.15, 0.95, 0.72), rot=(0, 0, math.degrees(a)))
    b.ico(0.46, (0, 0, -0.005), ash, sub=2, noise=0.08, seed=3, scale=(1, 1, 0.06))  # the bed of ash
    for i in range(7):
        a = i * 2.4; R = 0.08 + i * 0.038
        b.ico(0.036 + (i % 3) * 0.01, (math.cos(a) * R, math.sin(a) * R, 0.035), coal, sub=1, noise=0.3, seed=20 + i)
    legs = 6
    for i in range(legs):  # the tent: bark at the foot, burnt from the middle up
        a = i / legs * math.tau + 0.3; R = 0.36 + (i % 2) * 0.05; h = 0.5 + (i % 3) * 0.05
        foot = Vector((math.cos(a) * R, math.sin(a) * R, 0.03)); top = Vector((math.cos(a + 0.5) * 0.045, math.sin(a + 0.5) * 0.045, h))
        mid = foot.lerp(top, 0.48); r = 0.042 - (i % 2) * 0.006
        seg(b, foot, mid, r, r * 0.94, bark, 7)
        seg(b, mid, top, r * 0.94, r * 0.62, charred, 7)
        b.sphere(r * 0.94, tuple(mid), charred, seg=7, rings=4)
    for sx, sy in ((1, 0.2), (-0.3, 1)):  # two lying across the foot of it
        seg(b, (sx * 0.34, sy * 0.34, 0.06), (-sx * 0.34, -sy * 0.34, 0.075), 0.048, 0.044, bark, 7)
        seg(b, (sx * 0.13, sy * 0.13, 0.07), (-sx * 0.13, -sy * 0.13, 0.072), 0.05, 0.05, charred, 7)


# ------------------------------------------------------------------ the catalogue
R = {
    # food
    'onigiri': lambda b: onigiri(b), 'ember_onigiri': lambda b: onigiri(b, '#e8d0a0', True), 'healing_herb': herb,
    'dojo_elixir': lambda b: bottle(b, '#ff4a2a', '#ff3a1a'), 'herbal_salve': salve, 'wild_mushroom': mushroom, 'river_fish': fish,
    'spicy_pepper': pepper, 'frost_mint': mint, 'mountain_honey': honey, 'mighty_bamboo': bamboo, 'swift_radish': radish,
    'simple_stew': lambda b: bowl(b, 'S', '#b08850', [('#e8d8b0', 3, 0.03), ('#6a8a3a', 2, 0.025)], 1),
    'hearty_stew': lambda b: bowl(b, 'H', '#9a6a3a', [('#8a4a2a', 4, 0.04), ('#e8a040', 3, 0.03), ('#6a9a3a', 3, 0.025)], 2),
    'spicy_stew': lambda b: bowl(b, 'P', '#c83a1a', [('#e82a10', 4, 0.03), ('#f0e0c0', 3, 0.03)], 3),
    'chilled_soup': lambda b: bowl(b, 'C', '#bfe8e0', [('#7ad0c0', 5, 0.025), ('#ffffff', 3, 0.02)], 4),
    'honey_cake': honey_cake, 'mighty_skewer': skewer, 'swift_rice': lambda b: rice_bowl(b, '#f4f0e8'), 'dubious_food': dubious,
    'spirit_orb': orb,
    # fish (world/Fishing.ts) and fish dishes
    'sea_bream': lambda b: fish(b, '#d8504a', '#f4dcd0', '#f08070', '#c84038', deep=1.35, spots='#6ab0e8', key='B'),
    'ice_char': lambda b: fish(b, '#7a90a8', '#f0a060', '#b0c4d8', '#5a6a80', deep=0.95, spots='#f4f8ff', key='I'),
    'glowfin': lambda b: fish(b, '#1a2a5a', '#3a4a7a', '#2a4a8a', '#4affe0', deep=1.1, spots='#8affef', glow='#4affe0', key='W'),
    'river_eel': eel, 'golden_koi': koi,
    'firewood': firewood, 'wood_bundle': wood_bundle, 'campfire': campfire, 'log': log, 'plank': plank,
    'grilled_fish': lambda b: shioyaki(b, 1), 'fish_feast': lambda b: shioyaki(b, 3), 'unagi_don': unagi_don,
    # monster drops, by region
    'boar_hide': lambda b: pelt(b, '#5a4030', '#8a6a4a', '#3a2a1a', 1), 'thorn_bristle': lambda b: bristles(b, '#4a5a2a', '#9ad04a'),
    'dew_gel': lambda b: gel(b, '#bff4ea', '#7ae0d0', 0.2, seed=1), 'wisp_dust': lambda b: pouch(b, '#8a7a5a', '#ffe066', 2),
    'aurox_antler': lambda b: antler(b, '#b8a070', '#6dbb4a'), 'beacon_shard_i': lambda b: shard(b, '#6dbb4a', '#e8c040', 3, 1),
    'lurker_slime_gland': lambda b: gel(b, '#b8c46a', '#6a7a2a', 0.0, True, 3), 'mire_stinger': lambda b: stinger(b, '#d8b33a', '#6a3a8a'),
    'peat_core': lambda b: core(b, '#3a3024', '#8fb35a', 2), 'matriarch_scale': lambda b: scale_plate(b, '#3a8a7a', '#6fd6c2', 0.5, 1),
    'beacon_shard_ii': lambda b: shard(b, '#6fd6c2', '#e8c040', 4, 2),
    'amber_antler': lambda b: antler(b, '#c89050', '#e08a2e', 1.3), 'ember_tail': lambda b: tail(b, '#c85a1a', '#ffd08a'),
    'root_silk': lambda b: spool(b, '#d8b888', '#6a4a2a'), 'thornwyrm_heartwood': lambda b: heartwood(b, '#5a3a22', '#ff9a3a'),
    'beacon_shard_iii': lambda b: shard(b, '#ff9a3a', '#e8c040', 5, 3),
    'prism_feather': lambda b: feather(b, '#f0f4ff', '#c0c8d8', rot=(20, 10, 30), loc=(0, 0, 0.25), glow='#c8b0ff'),
    'shard_scale': lambda b: scale_plate(b, '#9adcf0', '#e8faff', 0.2, 2), 'captured_breeze': lambda b: jar(b, '#dff0ff', '#8a6a3a', swirl='#8fd0ff'),
    'stormglass_plume': lambda b: [feather(b, c, '#8a9ab0', rot=(r, 0, a), loc=(0.02 * i, 0, 0.26), L=0.5 - i * 0.06, glow='#9fd8ff')
                                   for i, (c, r, a) in enumerate([('#cfefff', 10, 0), ('#a8d8ff', 25, 25), ('#e8f8ff', 25, -25)])],
    'beacon_shard_iv': lambda b: shard(b, '#cfefff', '#e8c040', 6, 4),
    'molten_gel': lambda b: gel(b, '#ffb23a', '#ff4a1a', 1.2, True, 5), 'ash_core': lambda b: core(b, '#2a2624', '#ff7a2a', 5),
    'drake_ember_scale': lambda b: scale_plate(b, '#8a2a1a', '#ff9a3a', 0.6, 3), 'vulkara_heartstone': lambda b: heart_gem(b, '#ff4a1a', '#2a2020'),
    'beacon_shard_v': lambda b: shard(b, '#ff4a1a', '#e8c040', 3, 5),
    'frostfang_pelt': lambda b: pelt(b, '#c8d8e8', '#f0f4f8', '#6fb4ff', 6), 'wraith_frost': lambda b: shard(b, '#e8f8ff', '#9fd8ff', 7, 6),
    'behemoth_tusk': lambda b: tusk(b, '#e8e0d0', '#6fb4ff'), 'colossus_ice_heart': lambda b: heart_gem(b, '#bfe8ff', '#8ab0d0'),
    'beacon_shard_vi': lambda b: shard(b, '#e6f6ff', '#e8c040', 4, 7),
    'venom_sac': lambda b: gel(b, '#4a2a1a', '#9ad02a', 0.3, True, 8), 'serpent_scale': lambda b: scale_plate(b, '#6a3a1a', '#d8a050', 0.3, 4),
    'scarab_glass': lambda b: carapace(b, '#ffd86a', '#8a6a1a', True), 'sultan_carapace': lambda b: carapace(b, '#ffcf3a', '#6a3a8a'),
    'beacon_shard_vii': lambda b: shard(b, '#ffcf3a', '#e8c040', 5, 8),
    'reef_shell': lambda b: conch(b, '#ffd0a0', '#ff8aa0'), 'glow_membrane': lambda b: membrane(b, '#c08aff', '#ffffff'),
    'coral_core': lambda b: core(b, '#e8a090', '#fff0d8', 9), 'leviathan_fang': lambda b: fang(b, '#4affd8', '#2a4a5a'),
    'beacon_shard_viii': lambda b: shard(b, '#4affd8', '#e8c040', 6, 9),
    'sentinel_gear': lambda b: gear(b, '#b8883a', 10), 'spring_coil': lambda b: spring(b, '#ffb03a'),
    'static_mote': lambda b: mote(b, '#3a8aff'), 'mainspring_of_orrery': lambda b: spring(b, '#ffcf6a', 4, 0.2, flat=True),
    'beacon_shard_ix': lambda b: shard(b, '#ffcf6a', '#e8c040', 7, 10),
    'petal_scythe': lambda b: scythe(b, '#ff7ad8', '#3a2030'), 'moonpowder': lambda b: jar(b, '#f4f4ff', '#c8c8d8', '#fff6d8', '#fff0c0'),
    'rose_gauntlet': lambda b: gauntlet(b, '#6a1a3a', '#e04a7a'), 'gardener_s_shears': lambda b: shears(b, '#dfe4ea', '#ffb0e0'),
    'beacon_shard_x': lambda b: shard(b, '#ffb0e0', '#e8c040', 8, 11),
    # the beasts' drops (data/mobs.js), by region
    'puffcap_fluff': puffcap_fluff, 'tanuki_leaf': tanuki_leaf, 'bat_wing_membrane': bat_wing, 'kappa_shell_shard': kappa_shard,
    'red_bear_pelt': red_bear_pelt, 'tengu_feather': tengu_feather, 'rime_fur': rime_fur, 'jackal_fang': jackal_fang,
    'glass_horn': glass_horn, 'rusted_collar': rusted_collar, 'nightbloom_pelt': nightbloom_pelt,
}


def main():
    os.makedirs(OUT, exist_ok=True); os.makedirs(PREV, exist_ok=True)
    done = 0
    for iid, build in R.items():
        if ONLY and iid not in ONLY: continue
        lib.reset(); b = Builder()
        build(b)
        objs = b.join()
        for o in objs.values(): o.name = o.data.name = iid
        lib.preview(os.path.join(PREV, f'{iid}.png'), res=(256, 256), elev=25, azim=35)
        for o in [o for o in bpy.data.objects if o.type in ('CAMERA', 'LIGHT')]: bpy.data.objects.remove(o)
        lib.export(os.path.join(OUT, f'{iid}.glb'), animations=False)
        done += 1
    print('DONE build_items', done)


main()
