"""
Builds the Warden arenas' landmark and boundary pieces in Blender as static glTF models:
  public/assets/arenas/  one landmark per Warden (heart_oak, flagship, eldest_tree, glass_spire, great_anvil, frost_gate,
                         sand_gate, lighthouse, clock_tower, moon_pavilion) and the pieces their rims are made of
                         (menhir, piling, bramble_arch, crystal_cluster, forge_stack, ice_wall, colonnade, reef_rock,
                         half_gear, hedge)
The game (src/world/Arenas.js) places them round each arena at their real size (metres), instanced, one draw per
material: keep each piece to a few plain materials (colour, roughness, metalness, glow) and no textures.
Author: Claude.
Run:  blender -b -P tools/blender/build_arenas.py -- public/assets [name ...]
"""
import sys, os, math, random
sys.path.insert(0, os.path.dirname(__file__))
import bpy
import lib
from lib import Builder, mat

BASE = os.path.join(lib.out_dir('public/assets'), 'arenas')
ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
PREVIEW = os.path.join(ROOT, 'assets_src', 'previews'); os.makedirs(PREVIEW, exist_ok=True)
D = math.degrees

def bent_trunk(b, m, h, r0, r1, segs, lean, seed, base_z=0.0, x0=0.0, y0=0.0):
    """A trunk of `segs` tapered cylinders, each turned a little further than the last: an old, leaning tree."""
    rnd = random.Random(seed); x, y, z = x0, y0, base_z; ax = ay = 0.0; seg = h / segs
    for i in range(segs):
        r = r0 + (r1 - r0) * i / segs; rn = r0 + (r1 - r0) * (i + 1) / segs
        ax += rnd.uniform(-lean, lean); ay += rnd.uniform(-lean, lean)
        dx, dy = math.sin(math.radians(ay)) * seg, -math.sin(math.radians(ax)) * seg
        b.cone(r * 1.04, rn, seg * 1.12, (x + dx / 2, y + dy / 2, z + seg / 2), m, rot=(ax, ay, 0), verts=12)
        x += dx; y += dy; z += seg * math.cos(math.radians(max(abs(ax), abs(ay))))
    return x, y, z

def root_flare(b, m, n, r, length, seed, z=0.6):
    """Buttress roots: cones lying out from the foot of a trunk, dipping into the ground."""
    rnd = random.Random(seed)
    for i in range(n):
        a = i * math.tau / n + rnd.uniform(-0.2, 0.2); L = length * rnd.uniform(0.7, 1.2)
        b.cone(r * rnd.uniform(0.8, 1.1), 0.08, L, (math.cos(a) * L * 0.45, math.sin(a) * L * 0.45, z), m, rot=(0, 100, D(a)), verts=8, scale=(0.6, 1.5, 1))  # (thick at the trunk, tapering out and down into the soil)

def leaf_crown(b, m, ctr, R, n, seed, flat=0.7, size=(2.2, 3.6)):
    rnd = random.Random(seed)
    for i in range(n):
        a = rnd.random() * math.tau; d = R * math.sqrt(rnd.random())
        b.ico(rnd.uniform(*size), (ctr[0] + math.cos(a) * d, ctr[1] + math.sin(a) * d, ctr[2] + rnd.uniform(-1.2, 1.6)), m, sub=2, noise=0.35, seed=seed + i, scale=(1, 1, flat))

# ---------------------------------------------------------------- landmarks
def heart_oak(b):  # Grovekeeper Aurox: the grove's eldest oak, roots arching out of the circle's back, moss on everything
    bark, moss, leaf, leaf2 = mat('OakBark', '#4a3c2c', 0.95), mat('Moss', '#5d7a32', 1.0), mat('OakLeaf', '#4a7a2e', 0.85), mat('OakLeafSun', '#7a9a3a', 0.85)
    top = bent_trunk(b, bark, 11, 2.4, 1.3, 5, 5, 3)
    root_flare(b, bark, 9, 1.0, 9, 4)
    for i, a in enumerate((0.3, 1.5, 2.6, 3.9, 5.1)):  # limbs reaching out and up
        L = 7 + (i % 3) * 1.5
        b.cone(0.9, 0.3, L, (top[0] + math.cos(a) * L * 0.4, top[1] + math.sin(a) * L * 0.4, top[2] - 1.5 + L * 0.3), bark, rot=(0, 55, D(a)), verts=9)
    leaf_crown(b, leaf, (top[0], top[1], top[2] + 2.5), 8, 13, 7, size=(2.6, 3.8))
    leaf_crown(b, leaf2, (top[0], top[1], top[2] + 4.5), 6, 6, 21, size=(2.0, 3.0))
    for i in range(7):  # moss cushions over the root flare
        a = i * 0.9; b.ico(1.3, (math.cos(a) * 2.6, math.sin(a) * 2.6, 0.5), moss, sub=2, noise=0.4, seed=40 + i, scale=(1.4, 1.1, 0.45))

def flagship(b):  # Drowned Matriarch: the admiral's river flagship, half sunk at the rim, its mast broken, a torn teal sail
    hull, deck, sail, rope, lily = mat('HullWood', '#3b3226', 0.9), mat('DeckWood', '#5a4a36', 0.85), mat('Sail', '#5c8a82', 0.95), mat('Rope', '#2a241c', 0.9), mat('Lily', '#4a7a3a', 0.8)
    L, W, H, n = 24.0, 6.4, 4.2, 14  # a lofted hull: sections from bow to stern, keel at z 0
    verts, polys = [], []
    for i in range(n + 1):
        t = i / n; x = -L / 2 + L * t; w = W / 2 * math.sin(math.pi * (0.04 + 0.86 * t)) ** 0.55  # (narrow at the bow, a transom at the stern)
        sheer = H + 1.2 * (abs(t - 0.45) ** 2) * 4
        for k in range(7):
            u = k / 6; a = math.pi * u
            verts.append((x, -math.cos(a) * w, sheer - math.sin(a) * (sheer - 0.2) * (1 - 0.15 * abs(math.cos(a)))))
    for i in range(n):
        for k in range(6): a = i * 7 + k; polys.append((a, a + 1, a + 8, a + 7))
    b.mesh(verts, polys, hull, smooth=True, solidify=0.25)
    b.box((L * 0.86, W * 0.86, 0.2), (0, 0, H - 0.4), deck)
    b.box((4.5, W * 0.7, 2.2), (L * 0.32, 0, H + 0.6), hull, bevel=0.1)  # stern castle
    b.box((4.7, W * 0.74, 0.3), (L * 0.32, 0, H + 1.85), deck)
    b.cyl(0.38, 11, (-1, 0, H + 5.2), hull, rot=(0, 9, 0), verts=10)  # the mast, broken off
    b.cyl(0.22, 9, (-0.2, 0, H + 9.4), hull, rot=(84, 0, 0), verts=8)  # its yard
    sv = [(-0.2 + dx, y, H + 9.3 - dz) for dz, dx, ys in ((0, 0, 1), (5.5, 0.5, 0.8)) for y in (-4 * ys, 4 * ys)]
    b.mesh([sv[0], sv[1], sv[3], sv[2]], [(0, 1, 2, 3)], sail, solidify=0.04)
    for s in (-1, 1): b.cyl(0.05, 9, (-4, s * 2.2, H + 4.5), rope, rot=(s * 28, -25, 0), verts=4)
    for i in range(6): b.cyl(0.9 + (i % 3) * 0.3, 0.06, (-L * 0.3 + i * 2.6, (i % 2 - 0.5) * 9, 1.0), lily, verts=14)  # lily pads by the hull

def eldest_tree(b):  # Elder Thornwyrm: the oldest tree, its heartwood bare, bramble coiled round it the way the wyrm coils
    heart, bram, leaf, sap = mat('Heartwood', '#4a2e1a', 0.9), mat('Bramble', '#3a2618', 0.85), mat('AmberLeaf', '#d07028', 0.8), mat('Sap', '#ffb040', 0.4, emit='#ff9a30', emit_strength=2.0)
    top = bent_trunk(b, heart, 16, 3.4, 1.6, 6, 6, 11)
    root_flare(b, heart, 11, 1.4, 12, 12, z=0.8)
    for i, a in enumerate((0.6, 2.1, 3.5, 5.0)):
        L = 9 + i
        b.cone(1.0, 0.25, L, (top[0] + math.cos(a) * L * 0.42, top[1] + math.sin(a) * L * 0.42, top[2] - 2 + L * 0.3), heart, rot=(0, 58, D(a)), verts=9)
    leaf_crown(b, leaf, (top[0], top[1], top[2] + 2), 9, 11, 31, flat=0.6)
    for k in range(3):  # bramble coils spiralling up the trunk
        b.torus(3.6 - k * 0.5, 0.32, (0.4 * k, 0, 3 + k * 4.2), bram, rot=(8 + k * 5, -6, k * 40), major=28, minor=6)
    rnd = random.Random(5)
    for i in range(14):  # thorns off the coils
        a = rnd.random() * math.tau; z = 3 + rnd.random() * 9; r = 3.4 - (z - 3) * 0.1
        b.cone(0.16, 0.0, 1.0, (math.cos(a) * r, math.sin(a) * r, z), bram, rot=(rnd.uniform(-40, 40), 80, D(a)), verts=4, smooth=False)
    for i in range(5): b.ico(0.45, (math.cos(i * 1.3) * 3.1, math.sin(i * 1.3) * 3.1, 1.5 + i * 1.7), sap, sub=1, scale=(0.6, 0.6, 1.2))  # amber sap welling out

def glass_spire(b):  # Stormglass Roc: the tallest crystal spire, a nest of glass and storm-wrack in its crown
    rock, cry, nest = mat('SpireRock', '#5f6b78', 0.9), mat('Stormglass', '#bfe8ff', 0.08, emit='#8ad0ff', emit_strength=0.35), mat('Nest', '#4a4c52', 0.95)
    b.cone(6, 3.5, 5, (0, 0, 2.5), rock, verts=9, smooth=False)
    b.cone(2.4, 0.2, 30, (0, 0, 18), cry, verts=6, smooth=False)
    rnd = random.Random(3)
    for i in range(9):
        a = i * math.tau / 9 + rnd.uniform(-0.2, 0.2); h = rnd.uniform(7, 17)
        b.cone(1.2, 0.05, h, (math.cos(a) * 2.6, math.sin(a) * 2.6, 3 + h / 2 - 1), cry, rot=(D(math.sin(a)) * 0.35, -D(math.cos(a)) * 0.35, 0), verts=6, smooth=False)
    b.torus(3.4, 0.9, (0, 0, 26), nest, rot=(0, 0, 0), major=20, minor=6)
    for i in range(16):
        a = i * math.tau / 16
        b.cyl(0.12, 4.5, (math.cos(a) * 3.4, math.sin(a) * 3.4, 26.2), nest, rot=(70, 0, D(a) + 90), verts=4)
    for i in range(6): b.cone(0.5, 0.0, 2.5, (math.cos(i) * 2.6, math.sin(i) * 2.6, 27.5), cry, rot=(20, 0, D(i)), verts=5, smooth=False)

def great_anvil(b):  # Pyrelord Vulkara: the Forgemaster's anvil on a stepped plinth, the great hammer leant on it, a glowing quench pit
    bas, iron, glow, stone = mat('Basalt', '#2a2422', 0.9), mat('ForgeIron', '#3c3a3e', 0.45, 0.8), mat('ForgeGlow', '#ff7a2a', 0.5, emit='#ff5a10', emit_strength=4.0), mat('Firebrick', '#5a2e22', 0.9)
    for i, (w, h) in enumerate(((16, 1.2), (12, 1.2), (8.5, 1.0))): b.box((w, w * 0.7, h), (0, 0, sum(x[1] for x in ((16, 1.2), (12, 1.2), (8.5, 1.0))[:i]) + h / 2), bas, bevel=0.15)
    z = 3.4
    b.box((3.2, 2.2, 1.0), (0, 0, z + 0.5), iron, bevel=0.1); b.box((2.0, 1.6, 1.6), (0, 0, z + 1.8), iron, bevel=0.1)  # foot, waist
    b.box((6.0, 2.4, 1.3), (0, 0, z + 3.2), iron, bevel=0.12)  # face
    b.cone(1.1, 0.12, 3.2, (4.6, 0, z + 3.3), iron, rot=(0, 90, 0), verts=12)  # horn
    b.cyl(0.32, 9, (-2.4, 3.4, z + 1.4), mat('HammerHaft', '#3a2a1e', 0.8), rot=(0, 62, 18), verts=8)  # the great hammer, leaning
    b.box((2.6, 1.8, 1.8), (-6.2, 4.6, 0.9 + z - 3.4 + 0.2), iron, rot=(0, 28, 18), bevel=0.1)
    b.cyl(2.0, 0.6, (5.8, -3.6, 1.5), stone, verts=16); b.cyl(1.6, 0.1, (5.8, -3.6, 1.85), glow, verts=16)  # quench pit, glowing
    for s in (-1, 1): b.box((0.4, 0.4, 0.15), (s * 1.6, 1.2, z + 3.9), glow)  # the face still hot at its edges

def frost_gate(b):  # Hoarfrost Colossus: a gatehouse of the Frost Wall, sheathed in ice, banners frozen stiff
    stone, ice, cloth, icicle = mat('WallStone', '#7a8290', 0.9), mat('GlacierIce', '#bfe4ff', 0.12, emit='#9ad8ff', emit_strength=0.15), mat('FrozenBanner', '#344a72', 0.9), mat('Icicle', '#e4f6ff', 0.1)
    for s in (-1, 1):
        b.box((5, 6, 13), (s * 6.5, 0, 6.5), stone, bevel=0.2)  # towers
        b.box((5.8, 6.8, 1.0), (s * 6.5, 0, 13.3), stone, bevel=0.1)
        for k in (-1, 1): b.box((1.2, 1.2, 1.4), (s * 6.5 + k * 2.0, -3.0, 14.4), stone)  # merlons
        b.box((5.4, 6.4, 7), (s * 6.5 + s * 0.3, -0.3, 3.5), ice, rot=(0, s * 2, 0))  # ice grown over the lower walls
        bv = [(s * 6.5 - 1.6, -3.1, 12), (s * 6.5 + 1.6, -3.1, 12), (s * 6.5 + 1.3, -3.25, 5.5), (s * 6.5 - 1.5, -3.2, 6.2)]  # a stiff banner
        b.mesh(bv, [(0, 1, 2, 3)], cloth, solidify=0.05)
        b.box((0.5, 0.06, 4.8), (s * 6.5, -3.32, 9), mat('BannerWhite', '#e8ecf0', 0.9))
    b.box((8, 5, 2.4), (0, 0, 10.6), stone, bevel=0.15)  # lintel over the passage
    b.box((8.4, 5.4, 0.8), (0, 0, 12.1), stone)
    rnd = random.Random(8)
    for i in range(22):
        x = rnd.uniform(-9, 9); y = rnd.choice((-3.4, 3.4)) * (1 if abs(x) > 4 else 0.8); L = rnd.uniform(0.6, 2.6)
        b.cone(0.22, 0.0, L, (x, y, (12.8 if abs(x) > 4 else 9.4) - L / 2), icicle, rot=(180, 0, 0), verts=5, smooth=False)
    b.ico(3.2, (-11, 2, 1.2), ice, sub=1, noise=0.3, seed=2, scale=(1.4, 1, 0.6)); b.ico(2.6, (11.5, -1, 1.0), ice, sub=1, noise=0.3, seed=3, scale=(1.2, 1, 0.6))

def sand_gate(b):  # The Sand Sultan: Governor Rashan's ruined courtyard gate, the crescent of his seal over it
    ss, ssd, gold, red = mat('Sandstone', '#d4b07c', 0.9), mat('SandstoneDark', '#a8845a', 0.9), mat('CourtGold', '#d8a840', 0.3, 0.85), mat('SealRed', '#9a3428', 0.6)
    for s in (-1, 1):
        b.box((3.4, 4, 10), (s * 5, 0, 5), ss, bevel=0.12)
        for k in range(4): b.box((3.8, 4.4, 0.35), (s * 5, 0, 1.5 + k * 2.6), ssd)  # banded courses
        b.box((4.2, 4.8, 0.8), (s * 5, 0, 10.4), ssd, bevel=0.06)
    v, p = [], []  # a round arch over the passage (a half ring, 3.3 m deep)
    n = 14
    for i in range(n + 1):
        a = math.pi * i / n
        for (r, y) in ((3.3, -2), (4.6, -2), (4.6, 2), (3.3, 2)): v.append((math.cos(a) * r, y, 10.8 + math.sin(a) * r * 0.9))
    for i in range(n):
        for k in range(4): a0 = i * 4 + k; a1 = i * 4 + (k + 1) % 4; p.append((a0, a1, a1 + 4, a0 + 4))
    b.mesh(v, p, ss, smooth=False)
    b.box((14, 4.6, 1.2), (0, 0, 15.6), ssd, bevel=0.1)
    b.torus(2.0, 0.42, (0, -2.4, 18.6), gold, rot=(90, 0, 0), major=28, minor=8)  # the crescent: a gold ring with its upper right cut by a red disc
    b.cyl(1.55, 0.3, (0.9, -2.55, 19.3), red, rot=(90, 0, 0), verts=24)
    b.box((1.2, 1.2, 2.2), (0, -2.4, 16.9), gold)
    b.ico(3.5, (-7, -1, 0.2), ssd, sub=2, noise=0.2, seed=1, scale=(1.6, 1.4, 0.35)); b.ico(3.0, (7.5, 1, 0.1), ssd, sub=2, noise=0.2, seed=2, scale=(1.6, 1.3, 0.3))  # sand drifted at the piers

def lighthouse(b):  # Leviathan Moray: the Lantern of the Coast, a broken lantern tower on the reef, its glass still lit
    rock, st, glass, coral, rim = mat('ReefRock', '#46555a', 0.9), mat('TowerStone', '#9a968a', 0.9), mat('SeaGlass', '#5affe0', 0.2, emit='#40ffd0', emit_strength=3.0), mat('CoralPink', '#ff8a7a', 0.6), mat('TowerRim', '#3a3632', 0.6, 0.4)
    b.ico(6, (0, 0, 1.0), rock, sub=2, noise=0.35, seed=4, scale=(1.3, 1.1, 0.55))
    b.cone(3.2, 2.4, 14, (0, 0, 9), st, verts=14)
    for z in (5, 10, 15.5): b.cyl(3.2 - (z - 2) * 0.057 + 0.25, 0.4, (0, 0, z), rim, verts=14)
    b.cyl(2.0, 3.2, (0, 0, 17.6), glass, verts=10)
    for i in range(6): a = i * math.tau / 6; b.box((0.25, 0.25, 3.4), (math.cos(a) * 2.05, math.sin(a) * 2.05, 17.6), rim)
    b.cone(2.8, 0.3, 2.4, (0.4, 0, 20.4), rim, rot=(0, 14, 0), verts=10)  # the cap, knocked askew
    for i in range(9): a = i * 0.7; b.cone(0.3, 0.1, 1.4, (math.cos(a) * 5.4, math.sin(a) * 4.8, 1.8), coral, rot=(20, 0, D(a)), verts=6)

def clock_tower(b):  # The Unwound Beast: the clockmakers' tower, cracked open, its great face and gears showing
    st, br, face, glow, dark = mat('ClockStone', '#8a8470', 0.9), mat('Bronze', '#9a6a30', 0.4, 0.8), mat('ClockFace', '#e6d8b8', 0.7), mat('AmberGlow', '#ffcf6a', 0.5, emit='#ffb040', emit_strength=2.0), mat('ClockDark', '#2a2622', 0.8)
    b.box((7, 7, 2), (0, 0, 1), st, bevel=0.1)
    b.box((5.6, 5.6, 16), (0, 0, 10), st, bevel=0.1)
    b.box((6.2, 6.2, 0.6), (0, 0, 18.3), br)
    b.cyl(2.5, 0.4, (0, -2.9, 14), face, rot=(90, 0, 0), verts=32)
    b.torus(2.6, 0.18, (0, -3.1, 14), br, rot=(90, 0, 0), major=32, minor=6)
    for i in range(12): a = i * math.tau / 12; b.box((0.18, 0.1, 0.5), (math.sin(a) * 2.15, -3.12, 14 + math.cos(a) * 2.15), dark, rot=(0, -D(a), 0))
    b.box((0.22, 0.12, 2.0), (0.45, -3.25, 14.85), br, rot=(0, -28, 0)); b.box((0.3, 0.12, 1.4), (-0.5, -3.3, 13.6), br, rot=(0, -125, 0))
    b.cyl(0.25, 0.3, (0, -3.35, 14), glow, rot=(90, 0, 0), verts=12)
    for (x, z, r, rx) in ((2.9, 7, 2.2, 0), (2.6, 10.5, 1.4, 90)):  # gears out of the cracked side
        b.cyl(r, 0.5, (x, 0.4, z), br, rot=(rx, 90, 0), verts=24)
        for k in range(12): a = k * math.tau / 12; b.box((0.45, 0.5, 0.45), (x + 0.0, 0.4 + math.cos(a) * r * (1 if rx == 0 else 0), z + math.sin(a) * r), br, rot=(D(a), 0, 0))
    b.cone(4.6, 0.2, 5, (0, 0, 21.1), mat('ClockRoof', '#3a4a40', 0.6, 0.3), verts=4, rot=(0, 0, 45), smooth=False)
    b.ico(2.2, (3.5, -2.5, 0.6), st, sub=1, noise=0.4, seed=7, scale=(1.4, 1, 0.5))  # fallen masonry

def moon_pavilion(b):  # The Gardener Without a Face: a moon-viewing pavilion in the garden, wisteria of night-blooms hanging from it
    wood, roof, bloom, bloom2, leaf, stone = mat('PavWood', '#2c2230', 0.7), mat('PavRoof', '#2a2a36', 0.5, 0.2), mat('NightBloom', '#e0a0f4', 0.6, emit='#c070ff', emit_strength=1.2), mat('NightBloomPink', '#ffb0e0', 0.6, emit='#ff70c0', emit_strength=1.0), mat('PavLeaf', '#33473a', 0.85), mat('PavStone', '#8a8494', 0.9)
    b.cyl(6.4, 0.9, (0, 0, 0.45), stone, verts=8, smooth=False)
    for i in range(8): a = i * math.tau / 8 + math.pi / 8; b.cyl(0.22, 6, (math.cos(a) * 5, math.sin(a) * 5, 3.9), wood, verts=8)
    b.torus(5.0, 0.22, (0, 0, 6.9), wood, major=8, minor=4)
    b.cone(7.8, 0.4, 3.2, (0, 0, 8.4), roof, verts=8, smooth=False)
    b.cone(0.6, 0.0, 1.6, (0, 0, 10.6), wood, verts=8)
    rnd = random.Random(6)
    for i in range(30):  # wisteria racemes hanging from the eaves
        a = i * math.tau / 30 + rnd.uniform(-0.05, 0.05); r = 6.2 + rnd.uniform(-0.3, 0.3); L = rnd.uniform(1.4, 2.8)
        b.cone(0.32, 0.06, L, (math.cos(a) * r, math.sin(a) * r, 6.9 - L / 2), bloom if i % 3 else bloom2, rot=(0, 0, D(a)), verts=6)
    for i in range(9): a = i * 0.7; b.ico(1.0, (math.cos(a) * 7.6, math.sin(a) * 7.6, 0.7), leaf, sub=2, noise=0.3, seed=20 + i, scale=(1.2, 1.2, 0.7))

# ---------------------------------------------------------------- rim pieces (instanced round the arenas)
def menhir(b):  # a standing stone, mossed on top and on its north face
    st, moss = mat('MenhirStone', '#8a867c', 0.95), mat('MenhirMoss', '#5f7a34', 1.0)
    b.ico(1.0, (0, 0, 3.0), st, sub=2, noise=0.18, seed=3, scale=(1.3, 0.85, 3.2))
    b.ico(0.9, (0.1, 0, 5.6), moss, sub=2, noise=0.3, seed=4, scale=(1.25, 0.9, 0.55))
    b.ico(0.8, (0, 0.55, 2.6), moss, sub=1, noise=0.3, seed=5, scale=(1.0, 0.35, 1.6))

def piling(b):  # mooring piles lashed together, a rope round them and a paper lantern hung off the tallest
    w, rope, paper = mat('PileWood', '#3e3428', 0.9), mat('PileRope', '#6a5a40', 0.95), mat('PileLantern', '#f4e2b0', 0.8, emit='#ffcf80', emit_strength=0.6)
    for i, (x, y, h) in enumerate(((0, 0, 5.2), (0.55, 0.2, 4.2), (-0.3, 0.5, 3.6))): b.cyl(0.26, h, (x, y, h / 2), w, rot=(i * 3, -i * 2, 0), verts=8)
    b.torus(0.62, 0.07, (0.08, 0.22, 2.8), rope, major=14, minor=4); b.torus(0.62, 0.07, (0.08, 0.22, 3.2), rope, major=14, minor=4)
    b.box((0.08, 1.2, 0.08), (0, -0.6, 5.0), w); b.cyl(0.3, 0.6, (0, -1.15, 4.5), paper, verts=10)

def bramble_arch(b):  # an arch of bramble canes and root, thorned
    br, th = mat('ArchBramble', '#3a2618', 0.85), mat('ArchThorn', '#5a3a22', 0.7)
    b.torus(3.0, 0.38, (0, 0, 0.4), br, rot=(90, 0, 0), major=20, minor=6, half=True)
    b.torus(2.2, 0.26, (0.6, 0.4, 0.2), br, rot=(90, 0, 20), major=16, minor=5, half=True)
    rnd = random.Random(9)
    for i in range(12):
        a = rnd.uniform(0.15, math.pi - 0.15); b.cone(0.12, 0.0, 0.7, (math.cos(a) * 3.0, rnd.uniform(-0.2, 0.2), 0.4 + math.sin(a) * 3.0), th, rot=(90 + rnd.uniform(-40, 40), 0, rnd.uniform(0, 360)), verts=4, smooth=False)

def crystal_cluster(b):  # wind-scoured slate and stormglass
    r, c = mat('ClusterSlate', '#5f6b78', 0.9), mat('ClusterGlass', '#bfe8ff', 0.08, emit='#8ad0ff', emit_strength=0.3)
    b.ico(2.0, (0, 0, 0.6), r, sub=1, noise=0.35, seed=11, scale=(1.4, 1.1, 0.6))
    rnd = random.Random(4)
    for i in range(7):
        a = rnd.random() * math.tau; h = rnd.uniform(2.5, 7)
        b.cone(0.6, 0.03, h, (math.cos(a) * 1.0, math.sin(a) * 0.8, h / 2 + 0.5), c, rot=(rnd.uniform(-22, 22), rnd.uniform(-22, 22), 0), verts=6, smooth=False)

def forge_stack(b):  # a basalt forge chimney, its mouth glowing
    bas, glow, iron = mat('StackBasalt', '#2a2422', 0.9), mat('StackGlow', '#ff7a2a', 0.5, emit='#ff5a10', emit_strength=3.5), mat('StackIron', '#3c3a3e', 0.45, 0.8)
    b.cone(2.0, 1.2, 9, (0, 0, 4.5), bas, verts=6, smooth=False)
    b.box((1.4, 0.3, 1.2), (0, -1.75, 1.5), glow)
    b.cyl(1.35, 0.5, (0, 0, 9.1), iron, verts=6, smooth=False)
    b.cone(1.0, 0.0, 0.9, (0, 0, 9.8), bas, verts=6, smooth=False)

def ice_wall(b):  # a length of the Frost Wall: stone under a skin of ice, icicles off the coping
    st, ice, ic = mat('IceWallStone', '#7a8290', 0.9), mat('IceWallIce', '#bfe4ff', 0.12, emit='#9ad8ff', emit_strength=0.12), mat('IceWallIcicle', '#e4f6ff', 0.1)
    b.box((9, 2.2, 4.2), (0, 0, 2.1), st, bevel=0.12)
    b.box((9.4, 2.6, 0.5), (0, 0, 4.4), st)
    b.box((8.6, 2.6, 2.6), (0.2, -0.25, 1.3), ice, rot=(0, 2, 0))
    rnd = random.Random(2)
    for i in range(10): x = -4.2 + i * 0.95; L = rnd.uniform(0.5, 1.6); b.cone(0.16, 0.0, L, (x, -1.35, 4.15 - L / 2), ic, rot=(180, 0, 0), verts=5, smooth=False)

def colonnade(b):  # two sandstone columns and a broken lintel, sand round their feet
    ss, ssd = mat('ColSandstone', '#d4b07c', 0.9), mat('ColSandstoneDark', '#a8845a', 0.9)
    for x, h in ((-2.4, 8), (2.4, 6.2)):
        b.box((1.8, 1.8, 0.8), (x, 0, 0.4), ssd, bevel=0.06); b.cyl(0.7, h, (x, 0, 0.8 + h / 2), ss, verts=14)
        for k in range(int(h // 2)): b.cyl(0.74, 0.12, (x, 0, 1.6 + k * 2), ssd, verts=14)
        b.box((1.9, 1.9, 0.6), (x, 0, 0.8 + h + 0.3), ssd, bevel=0.05)
    b.box((4.4, 1.6, 0.9), (-1.0, 0, 9.65), ss, rot=(0, 10, 0), bevel=0.06)
    b.ico(1.6, (0, 0.4, 0.1), ssd, sub=2, noise=0.2, seed=3, scale=(2.0, 1.3, 0.3))

def reef_rock(b):  # a tide-worn sea stack, barnacled, coral in its foot
    rk, bar, cor = mat('StackRock', '#46555a', 0.9), mat('Barnacle', '#c8c4b4', 0.9), mat('StackCoral', '#ff8a7a', 0.6)
    b.ico(2.0, (0, 0, 2.6), rk, sub=2, noise=0.3, seed=6, scale=(1.1, 0.95, 1.8))
    b.ico(1.4, (0.6, 0.2, 5.6), rk, sub=2, noise=0.3, seed=7, scale=(0.9, 0.8, 1.0))
    rnd = random.Random(1)
    for i in range(14): a = rnd.random() * math.tau; z = rnd.uniform(0.3, 2.2); b.ico(0.16, (math.cos(a) * 2.05, math.sin(a) * 1.8, z), bar, sub=1)
    for i in range(5): a = i * 1.2; b.cone(0.22, 0.08, 1.1, (math.cos(a) * 2.2, math.sin(a) * 1.9, 0.5), cor, rot=(15, 0, D(a)), verts=6)

def half_gear(b):  # a great bronze gear, half sunk in the ground, the rim of the Beast's ground
    br, dk = mat('GearBronze', '#8a6a3a', 0.4, 0.8), mat('GearDark', '#3a3028', 0.7, 0.5)
    b.torus(4.0, 0.55, (0, 0, 0.6), br, rot=(90, 0, 0), major=36, minor=8)
    for i in range(18): a = i * math.tau / 18; b.box((0.8, 1.1, 1.0), (math.cos(a) * 4.8, 0, 0.6 + math.sin(a) * 4.8), br, rot=(0, -D(a), 0))
    for i in range(6): a = i * math.tau / 6; b.box((0.35, 0.5, 4.0), (math.cos(a) * 2.0, 0, 0.6 + math.sin(a) * 2.0), dk, rot=(0, 90 - D(a), 0))
    b.cyl(1.0, 1.2, (0, 0, 0.6), dk, rot=(90, 0, 0), verts=16)

def hedge(b):  # a clipped hedge with night-blooms in it
    lf, bl = mat('HedgeLeaf', '#2f4a36', 0.9), mat('HedgeBloom', '#f0a8e8', 0.6, emit='#d070ff', emit_strength=0.8)
    b.box((6.0, 1.6, 1.8), (0, 0, 0.9), lf, bevel=0.35)
    rnd = random.Random(3)
    for i in range(18): b.ico(0.16, (rnd.uniform(-2.9, 2.9), rnd.choice((-0.82, 0.82)), rnd.uniform(0.6, 1.75)), bl, sub=1)

BUILD = dict(heart_oak=heart_oak, flagship=flagship, eldest_tree=eldest_tree, glass_spire=glass_spire, great_anvil=great_anvil, frost_gate=frost_gate,
             sand_gate=sand_gate, lighthouse=lighthouse, clock_tower=clock_tower, moon_pavilion=moon_pavilion,
             menhir=menhir, piling=piling, bramble_arch=bramble_arch, crystal_cluster=crystal_cluster, forge_stack=forge_stack, ice_wall=ice_wall,
             colonnade=colonnade, reef_rock=reef_rock, half_gear=half_gear, hedge=hedge)
if __name__ == '__main__':
    only = sys.argv[sys.argv.index('--') + 2:] if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 2 else None
    os.makedirs(BASE, exist_ok=True)
    for name, fn in BUILD.items():
        if only and name not in only: continue
        lib.reset(); b = Builder(); fn(b); b.join()
        lib.preview(os.path.join(PREVIEW, f'arena_{name}.png'), res=(360, 360), elev=18)
        lib.export(os.path.join(BASE, f'{name}.glb'), animations=False)
    print('DONE arenas')
