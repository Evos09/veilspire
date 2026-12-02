"""
Veilspire: modular building parts (roadmap step 7). Author: Claude

Builds the kit that tools/generate_buildings.py assembles into whole buildings and writes each part to
tools/building_parts/<part>.glb (plus parts.json with the kit's dimensions). The parts reuse the materials and
detail builders of tools/blender/build_props.py, so generated buildings match the hand-built ones.

Style: Heian-period noble houses (shinden-zukuri): vermilion-lacquered posts and tie beams over white plaster,
shitomido (black lattice shutters, the upper half propped open) with bamboo blinds (sudare) behind, a raised
veranda with a vermilion railing capped in gold (giboshi) and steps up to the door, bronze hanging lanterns
(tsuri-doro), and a curved hip-and-gable roof (irimoya) of cypress bark (hiwada) with vermilion bargeboards.
Storehouses (kura) keep their tiled roof ('roof_tile').

Kit conventions (Blender units = metres, Z up; glTF export converts to Y up):
  BAY   = 2.0   width of one wall bay (x from -BAY/2 to +BAY/2)
  STORY = 3.8   wall height of one storey (z from 0 to STORY; the generator lifts it onto the plinth)
  walls stand on the y = 0 plane with their outside facing -y
  foundation  1 x 1 x 1 plinth, centred on x/y, base at z = 0 (the generator scales it to the footprint)
  roof_hip    irimoya roof for an 8 x 6 m footprint with a rise of ROOF_RISE, eaves at z = 0 (scaled per building)
  roof_tile   tiled hip roof, same frame (storehouses)

  blender -b -P tools/blender/build_parts.py -- tools/building_parts
"""
import os
import sys
import json
import math

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402,F401
import lib  # noqa: E402
from lib import Builder  # noqa: E402
from build_props import M as props_M, hip_roof  # noqa: E402
from lib import mat  # noqa: E402


def M():
    """The props' materials plus the kit's own: lacquer, bark roofing, blinds, bronze."""
    return {**props_M(), 'wooddark': mat('WoodDark', '#3a2c24', 0.85), 'verm': mat('Vermilion', '#b23c1c', 0.42),
            'hiwada': mat('Hiwada', '#6a4630', 0.9), 'hiwadae': mat('HiwadaEdge', '#3a281c', 0.9),
            'sudare': mat('Sudare', '#c8ae72', 0.85), 'sudaree': mat('SudareEdge', '#2e4a34', 0.8),
            'bronze': mat('Bronze', '#6a5634', 0.45, 0.75)}

OUT = lib.out_dir('tools/building_parts')
BAY, STORY, ROOF_W, ROOF_D, ROOF_RISE = 2.0, 3.8, 8.0, 6.0, 2.5
DOOR_W, DOOR_H = 1.28, 2.1  # doorway of the 'wall_door' bay


def beams(b, m, w, h, low=0.35):
    """Vermilion tie beams (nageshi) across the outside face of a wall bay."""
    for zz in [z for z in (low, h * 0.62, h - 0.1) if z is not None]:  # low=None: none across a doorway
        b.box((w + 0.02, 0.14, 0.17), (0, -0.13, zz), m['verm'], bevel=0.015)


def tsuri_doro(b, m, x, z, y=-0.6):
    """Bronze hanging lantern on a chain from a bracket: hexagonal glowing body, corner ribs, a small roof."""
    b.box((0.05, -y, 0.05), (x, y / 2, z + 0.62), m['verm'])  # bracket arm
    b.cyl(0.012, 0.3, (x, y, z + 0.45), m['bronze'], verts=6)  # chain
    b.cone(0.26, 0.04, 0.16, (x, y, z + 0.28), m['bronze'], verts=6)  # roof
    b.cyl(0.14, 0.3, (x, y, z + 0.06), m['fire'], verts=6)  # the glowing firebox
    for k in range(6):
        a = k * math.pi / 3
        b.box((0.02, 0.02, 0.32), (x + math.cos(a) * 0.15, y + math.sin(a) * 0.15, z + 0.06), m['bronze'])
    b.cyl(0.16, 0.03, (x, y, z - 0.1), m['bronze'], verts=6)
    b.cone(0.04, 0.0, 0.08, (x, y, z + 0.4), m['gold'], verts=6)


def hisashi(b, m, w, z, depth=1.0, pitch=20):
    """Small bark-roofed pent over the doorway, on two vermilion brackets."""
    t = math.radians(pitch)
    b.box((w, depth, 0.1), (0, -0.2 - depth / 2 * math.cos(t), z - depth / 2 * math.sin(t)), m['hiwada'], rot=(-pitch, 0, 0))
    b.box((w + 0.05, 0.1, 0.12), (0, -0.2 - depth * math.cos(t), z - depth * math.sin(t) - 0.05), m['hiwadae'])  # thick bark edge
    for k in (-1, 1):
        b.box((0.09, depth * 0.8, 0.12), (k * (w / 2 - 0.15), -0.2 - depth * 0.4, z - 0.32), m['verm'], rot=(-pitch * 0.5, 0, 0))


def lattice(b, m, cx, cz, lw, lh, yy, rot=0.0):
    """Black lattice panel (bars every ~0.14 m) on a dark board; rot (degrees) swings it about its top edge."""
    parts = [((lw, 0.06, lh), (0, 0, 0), m['wooddark'])]
    n, k = max(2, int(lw / 0.14)), max(2, int(lh / 0.14))
    for i in range(1, n): parts.append(((0.025, 0.05, lh), (-lw / 2 + i * lw / n, -0.035, 0), m['black']))
    for j in range(1, k): parts.append(((lw, 0.05, 0.025), (0, -0.035, -lh / 2 + j * lh / k), m['black']))
    a = math.radians(rot)
    for sz, (ox, oy, oz), mm in parts:
        dz = oz - lh / 2  # relative to the hinge (the top edge)
        py, pz = oy * math.cos(a) - dz * math.sin(a), oy * math.sin(a) + dz * math.cos(a) + lh / 2
        b.box(sz, (cx + ox, yy + py, cz + pz), mm, rot=(rot, 0, 0))


def shitomido(b, m, w, z0, z1, y=-0.12):
    """Window: a lattice shutter, the lower half fixed, the upper half propped out; behind it a green-edged bamboo
    blind (sudare) and a paper screen that glows at night."""
    zm = (z0 + z1) / 2
    b.box((w - 0.1, 0.03, z1 - z0 - 0.1), (0, y + 0.07, (z0 + z1) / 2), m['shoji'])
    b.box((w - 0.16, 0.02, z1 - zm - 0.08), (0, y + 0.03, (zm + z1) / 2 + 0.02), m['sudare'])
    for zz in (z1 - 0.07, zm + 0.1): b.box((w - 0.16, 0.025, 0.05), (0, y + 0.02, zz), m['sudaree'])
    lattice(b, m, 0, (z0 + zm) / 2, w - 0.12, zm - z0 - 0.04, y - 0.02)
    lattice(b, m, 0, (zm + z1) / 2, w - 0.12, z1 - zm - 0.04, y - 0.05, rot=-55)
    for zz in (z0, zm, z1): b.box((w, 0.1, 0.06), (0, y - 0.02, zz), m['verm'])


def wall(b, m, kind='plain'):
    """One BAY-wide wall bay: vermilion post and tie beams over plaster; 'window' a shitomido, 'door' a doorway."""
    h = STORY
    b.box((0.26, 0.26, h + 0.05), (-BAY / 2, 0, h / 2), m['verm'], bevel=0.02)
    if kind == 'door':  # a real doorway (DOOR_W x DOOR_H); the game hangs hinged doors in it (Places.js, markers DoorL / DoorR)
        pier = (BAY - DOOR_W) / 2
        for k in (-1, 1): b.box((pier, 0.2, h), (k * (BAY / 2 - pier / 2), 0, h / 2), m['plaster'])
        b.box((DOOR_W, 0.2, h - DOOR_H), (0, 0, DOOR_H + (h - DOOR_H) / 2), m['plaster'])
        for k in (-1, 1): b.box((0.14, 0.3, DOOR_H), (k * (DOOR_W / 2 + 0.07), 0, DOOR_H / 2), m['verm'], bevel=0.01)  # door posts
        b.box((DOOR_W + 0.42, 0.3, 0.16), (0, 0, DOOR_H + 0.08), m['verm'], bevel=0.01)  # lintel
        b.box((DOOR_W, 0.3, 0.06), (0, 0, 0.03), m['wood'])  # threshold
        b.box((DOOR_W + 0.2, 0.05, 0.42), (0, -0.17, DOOR_H + 0.5), m['sudare'])  # a rolled-up blind over the door
        b.box((DOOR_W + 0.2, 0.06, 0.06), (0, -0.18, DOOR_H + 0.3), m['sudaree'])
        beams(b, m, BAY, h, low=None)
        hisashi(b, m, BAY + 0.3, 2.85)
        tsuri_doro(b, m, 0.8, 1.9)
    else:
        b.box((BAY, 0.2, h), (0, 0, h / 2), m['plaster'])
        b.box((BAY, 0.05, 0.3), (0, -0.12, 0.15), m['wooddark'])  # dark skirting board
        beams(b, m, BAY, h, low=0.35)
        if kind == 'window':
            shitomido(b, m, BAY - 0.36, 0.5, h * 0.62 - 0.1)


def wall_kura(b, m, door=False):
    """Storehouse bay: thick plaster with a namako (tile-grid) lower band; `door` adds the black iron door."""
    h = STORY + 0.6
    b.box((BAY, 0.3, h), (0, 0, h / 2), m['plaster'])
    b.box((BAY + 0.02, 0.35, h * 0.35), (0, 0, h * 0.175), m['namako'])
    for i in range(4):
        b.box((0.05, 0.02, h * 0.45), (-BAY / 2 + 0.25 + i * 0.5, -0.19, h * 0.175), m['plaster'], rot=(0, 45, 0))
    if door:
        b.box((1.4, 0.25, 2.1), (0, -0.2, 1.05), m['black'], bevel=0.04)
        for k in (-1, 1): b.box((0.65, 0.3, 2.0), (k * 1.1, -0.22, 1.05), m['plaster'], rot=(0, 0, k * 25), bevel=0.04)
        b.box((0.9, 0.2, 0.8), (0, -0.15, h * 0.78), m['black'], bevel=0.03)


def giboshi(b, m, x, y, z):
    """Gold onion-shaped cap on a railing post."""
    b.cyl(0.06, 0.04, (x, y, z), m['gold'], verts=10)
    b.sphere(0.07, (x, y, z + 0.07), m['gold'], seg=12, rings=8)
    b.cone(0.05, 0.0, 0.1, (x, y, z + 0.16), m['gold'], verts=10)


def veranda(b, m, steps=False):
    """One bay of raised veranda (sunoko-en) with its outer post and a vermilion railing (koran); `steps` leaves a gap
    in the railing and adds a stair (kizahashi) down to the ground."""
    b.box((BAY, 1.2, 0.14), (0, -0.6, -0.05), m['woodl'], bevel=0.02)
    b.box((BAY, 0.08, 0.2), (0, -1.2, -0.12), m['verm'])  # edge beam
    b.box((0.18, 0.18, STORY), (-BAY / 2, -1.1, STORY / 2), m['verm'], bevel=0.02)
    if not steps:
        for zz in (0.72, 0.36): b.box((BAY, 0.07, 0.07), (0, -1.14, zz), m['verm'], bevel=0.01)
        for k in (0.3, 0.55, 0.8): b.box((0.05, 0.05, 0.72), (-BAY / 2 + k * BAY, -1.14, 0.36), m['verm'])
        b.box((0.09, 0.09, 0.8), (-BAY / 2 + 0.14, -1.14, 0.4), m['verm'])
        giboshi(b, m, -BAY / 2 + 0.14, -1.14, 0.82)
    else:  # five steps down the ~1 m plinth, flanked by rail posts
        for i in range(5):  # solid treads down to the ground (the floor is ~1 m up)
            top = -0.2 * (i + 1); hgt = top + 1.05
            b.box((1.4, 0.3, hgt), (0, -1.36 - 0.3 * i, top - hgt / 2), m['woodl'], bevel=0.01)
        for k in (-1, 1):
            b.box((0.1, 1.8, 0.16), (k * 0.75, -1.95, -0.5), m['verm'], rot=(34, 0, 0))  # stringers, high at the veranda
            b.box((0.09, 0.09, 0.8), (k * 0.75, -1.14, 0.4), m['verm'])
            giboshi(b, m, k * 0.75, -1.14, 0.82)


def foundation(b, m):
    """Raised floor plinth: a stone base, the shadowed space under the floor, a vermilion band under the sill."""
    b.box((1, 1, 0.18), (0, 0, 0.09), m['stone'], bevel=0.01)
    b.box((0.94, 0.94, 0.7), (0, 0, 0.53), m['wooddark'])
    b.box((1, 1, 0.12), (0, 0, 0.94), m['verm'])


def irimoya(b, m, w, d, rise, over=1.25, lift=0.55, thick=0.3, sg=0.5, nu=20, ns=12):
    """Hip-and-gable roof of cypress bark: hip slopes below, a vertical gable (tsuma) at each end above height
    rise * f(sg), the long slopes running out past the gables; upturned corners; thick bark eaves; vermilion
    bargeboards (hafu) with gold studs and pendants; a bark ridge. Eaves at z = 0, long side along x."""
    ew, ed = w / 2 + over, d / 2 + over
    xg = max(0.3, ew - ed * sg * 1.05)  # where each gable stands
    og = 0.35  # how far the long slopes run past the gable
    f = lambda s: s ** 1.5  # concave profile: flatter at the eaves, steep near the ridge
    verts, polys = [], []

    def grid(pt, nu_, ns_):
        base = len(verts)
        for j in range(ns_ + 1):
            for i in range(nu_ + 1): verts.append(pt(i / nu_, j / ns_))
        for j in range(ns_):
            for i in range(nu_):
                a = base + j * (nu_ + 1) + i
                polys.append((a, a + 1, a + nu_ + 2, a + nu_ + 1))
    for side in (-1, 1):
        def long_pt(u, s, side=side):  # the long slope: its ends follow the hips up to the gable, then run past it
            X = ew + (xg - ew) * (s / sg) if s <= sg else xg + og * (s - sg) / (1 - sg)
            return ((2 * u - 1) * X, side * ed * (1 - s), rise * f(s) + lift * abs(2 * u - 1) ** 4 * (1 - s) ** 2)
        grid(long_pt, nu, ns)

        def end_pt(v, s, side=side):  # the hip end slope, from the end eave up to the gable's foot
            s2 = s * sg
            return (side * (ew + (xg - ew) * (s2 / sg)), (2 * v - 1) * ed * (1 - s2), rise * f(s2) + lift * abs(2 * v - 1) ** 4 * (1 - s2) ** 2)
        grid(end_pt, nu, max(2, ns // 2))
    b.mesh(verts, polys, m['hiwada'], smooth=True, solidify=thick)
    hg, yg = rise * f(sg), ed * (1 - sg)
    for sx in (-1, 1):  # gables: plaster triangle with vermilion lattice, bargeboards, gold studs and pendant
        xp = sx * (xg + 0.02)
        b.mesh([(xp, -yg, hg), (xp, yg, hg), (xp, 0, rise)], [(0, 1, 2)], m['plaster'], smooth=False, solidify=0.08)
        for k in (-0.5, 0.0, 0.5):
            hh = (rise - hg) * (1 - abs(k) * 1.6)
            b.box((0.06, 0.06, hh), (xp + sx * 0.03, k * yg * 0.9, hg + hh / 2), m['verm'])
        b.box((0.08, 2 * yg, 0.1), (xp + sx * 0.03, 0, hg + 0.05), m['verm'])
        xb = sx * (xg + og + 0.05)
        L = math.hypot(yg + 0.35, rise - hg + 0.15)
        ang = math.degrees(math.atan2(rise - hg, yg + 0.35))
        for sy in (-1, 1):
            b.box((0.1, L, 0.22), (xb, sy * (yg + 0.35) / 2, (hg + rise) / 2), m['verm'], rot=(-sy * ang, 0, 0), bevel=0.02)  # (outer end low, apex high)
            for k in (0.3, 0.65): b.sphere(0.045, (xb + sx * 0.05, sy * (yg + 0.35) * (1 - k), hg + (rise - hg) * k + 0.06), m['gold'], seg=8, rings=6)
        b.cone(0.16, 0.0, 0.22, (xb + sx * 0.02, 0, rise - 0.15), m['gold'], verts=8)  # gegyo pendant under the apex
    b.box((2 * (xg + og) + 0.3, 0.42, 0.3), (0, 0, rise + 0.1), m['hiwadae'], bevel=0.06)  # ridge
    b.box((2 * (xg + og) + 0.3, 0.2, 0.08), (0, 0, rise + 0.28), m['hiwada'])


PARTS = {
    'foundation': foundation,
    'floor': lambda b, m: b.box((1, 1, 0.15), (0, 0, 0.075), m['woodl'], bevel=0.01),
    'wall': lambda b, m: wall(b, m),
    'wall_window': lambda b, m: wall(b, m, 'window'),
    'wall_door': lambda b, m: wall(b, m, 'door'),
    'wall_kura': lambda b, m: wall_kura(b, m),
    'wall_kura_door': lambda b, m: wall_kura(b, m, door=True),
    'post': lambda b, m: b.box((0.26, 0.26, STORY + 0.05), (0, 0, STORY / 2), m['verm'], bevel=0.02),
    'veranda': veranda,
    'veranda_steps': lambda b, m: veranda(b, m, steps=True),
    'roof_hip': lambda b, m: irimoya(b, m, ROOF_W, ROOF_D, ROOF_RISE),
    'roof_tile': lambda b, m: hip_roof(b, m['roof'], ROOF_W, ROOF_D, ROOF_RISE, 1.2, 0.45, 0, m['ridge']),
}

if __name__ == '__main__':
    only = sys.argv[sys.argv.index('--') + 2:] if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 2 else None
    for name, fn in PARTS.items():
        if only and name not in only: continue
        lib.reset(); b = Builder()
        fn(b, M())
        b.join()
        lib.export(os.path.join(OUT, f'{name}.glb'), animations=False)
    with open(os.path.join(OUT, 'parts.json'), 'w', newline='\n') as f:
        json.dump({'bay': BAY, 'story': STORY, 'roof': {'w': ROOF_W, 'd': ROOF_D, 'rise': ROOF_RISE}, 'parts': sorted(PARTS)}, f, indent=2)
        f.write('\n')
    print('DONE parts', OUT)
