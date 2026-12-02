"""
Veilspire: modular building generator (roadmap step 7). Author: Claude

Assembles whole buildings from the part kit in tools/building_parts/ (built by tools/blender/build_parts.py) by
following the recipes in tools/building_parts/recipes.json. For each recipe it writes:
  public/assets/buildings/gen/<name>.glb   the building (one mesh per material) plus an empty node "Door" at the
                                           entrance, which the game uses for door triggers
  assets_src/previews/gen_<name>.png       a quick Workbench render
  public/assets/interiors/interior_<name>.glb   its ground-floor room (roadmap step 8), authored in the same space
                                           as the building, with "Exit" / "Spawn" / "Light*" marker nodes
It also adds the building to the "buildings_gen" section of public/assets/manifest.json (and the room to
"interiors"). src/world/Places.js
prefers those generated models over the static public/assets/buildings/*.glb and falls back to the static ones
if one is missing.

The roadmap suggested three-gltf-exporter, but that is a JavaScript library, so the assembly runs in Blender's
Python (the same toolchain as the rest of tools/blender). This script is an ordinary Python CLI that starts
Blender itself:

  python tools/generate_buildings.py                 # every recipe
  python tools/generate_buildings.py house kura      # just these
  python tools/generate_buildings.py --parts         # rebuild the part kit first
  BLENDER=/path/to/blender python tools/generate_buildings.py

Recipe fields (metres; one bay = parts.json "bay"):
  bays [x, z]      footprint in bays (width along the front, depth)
  walls            "timber" (plaster + posts + shoji) or "kura" (storehouse)
  veranda          engawa along the front (timber only)
  roof             {"rise": m}: hip roof rise above the eaves
  upper            optional second storey: {"bays": [x, z], "height": 0..1 of a storey, "roof": {...}}
"""
import json
import math
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
PARTS = os.path.join(ROOT, 'tools', 'building_parts')
OUT = os.path.join(ROOT, 'public', 'assets', 'buildings', 'gen')
OUT_INT = os.path.join(ROOT, 'public', 'assets', 'interiors')
MANIFEST = os.path.join(ROOT, 'public', 'assets', 'manifest.json')
PREVIEW = os.path.join(ROOT, 'assets_src', 'previews')
DEFAULT_BLENDER = r'C:/Users/HP/BlenderPortable/Blender Foundation/Blender 5.2/blender.exe'

try:
    import bpy  # present only when Blender runs this file
except ImportError:
    bpy = None


# ---------------------------------------------------------------- CLI (plain Python)
def cli():
    """Run Blender on this file (and on build_parts.py first when asked or when the kit is missing)."""
    args = list(sys.argv[1:])
    blender = os.environ.get('BLENDER', DEFAULT_BLENDER)
    if '--parts' in args or not os.path.exists(os.path.join(PARTS, 'parts.json')):
        args = [a for a in args if a != '--parts']
        subprocess.run([blender, '-b', '-P', os.path.join(ROOT, 'tools', 'blender', 'build_parts.py'), '--', PARTS], check=True)
    res = subprocess.run([blender, '-b', '-P', os.path.abspath(__file__), '--', *args], capture_output=True, text=True)
    for line in res.stdout.splitlines():
        if line.startswith(('GEN ', 'EXPORTED', 'DONE')): print(line)
    if res.returncode or 'DONE generate_buildings' not in res.stdout:
        sys.stderr.write(res.stdout[-4000:] + res.stderr[-4000:])
        sys.exit(res.returncode or 1)
    update_manifest([ln.split()[1] for ln in res.stdout.splitlines() if ln.startswith('GEN ')])


def update_manifest(names):
    """Point manifest.json "buildings_gen" at the generated files (keeps the file's key order and LF endings)."""
    with open(MANIFEST, encoding='utf-8') as f:
        man = json.load(f)
    gen, rooms = man.setdefault('buildings_gen', {}), man.setdefault('interiors', {})
    for n in names:
        gen[n] = f'assets/buildings/gen/{n}.glb'
        rooms[n] = f'assets/interiors/interior_{n}.glb'
    with open(MANIFEST, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(man, f, indent=2)
        f.write('\n')
    print('manifest: buildings_gen / interiors =', ', '.join(sorted(gen)))


# ---------------------------------------------------------------- assembly (inside Blender)
def blender_main():
    """Build every requested recipe; prints 'GEN <name> ...' per building and 'DONE generate_buildings'."""
    from mathutils import Matrix
    sys.path.insert(0, os.path.join(ROOT, 'tools', 'blender'))
    import lib

    with open(os.path.join(PARTS, 'parts.json')) as f: kit = json.load(f)
    with open(os.path.join(PARTS, 'recipes.json')) as f: recipes = json.load(f)
    BAY, STORY, RW, RD, RR = kit['bay'], kit['story'], kit['roof']['w'], kit['roof']['d'], kit['roof']['rise']
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    only = [a for a in argv if not a.startswith('-')]
    os.makedirs(OUT, exist_ok=True); os.makedirs(PREVIEW, exist_ok=True)

    for name, rc in recipes.items():
        if name.startswith('_') or (only and name not in only): continue
        lib.reset()
        tpl, mats, placed = {}, {}, []

        def part(p):
            """Import a kit part once; its materials are merged by name with the other parts'."""
            if p not in tpl:
                before = set(bpy.data.objects)
                bpy.ops.import_scene.gltf(filepath=os.path.join(PARTS, f'{p}.glb'))
                new = [o for o in bpy.data.objects if o not in before]
                mesh = next(o for o in new if o.type == 'MESH')
                mw = mesh.matrix_world.copy(); mesh.parent = None; mesh.matrix_world = mw
                for o in new:
                    if o is not mesh: bpy.data.objects.remove(o)
                for s in mesh.material_slots:
                    s.material = mats.setdefault(s.material.name.split('.')[0], s.material)
                tpl[p] = mesh
            return tpl[p]

        def put(p, x, y, z, rot=0.0, scale=(1, 1, 1)):
            """Place a copy of part `p` at (x, y, z), turned `rot` degrees about Z and scaled."""
            t = part(p)
            o = t.copy(); o.data = t.data.copy(); bpy.context.scene.collection.objects.link(o)
            o.matrix_world = Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(rot), 4, 'Z') @ Matrix.Diagonal((*scale, 1)) @ t.matrix_world
            placed.append(o)
            return o

        def storey(bx, bz, z0, walls, height=1.0, door=True, veranda=False):
            """Walls of one storey around a bx x bz bay footprint standing at z0 (each side's first post is its corner)."""
            w, d = bx * BAY, bz * BAY
            kura = walls == 'kura'
            for rot, n, side in ((0, bx, 'front'), (180, bx, 'back'), (-90, bz, 'left'), (90, bz, 'right')):
                for i in range(n):
                    u = -n * BAY / 2 + BAY * (i + 0.5)  # bay centre along the side, left to right seen from outside
                    mid = i == n // 2
                    if kura: p = 'wall_kura_door' if (side == 'front' and mid and door) else 'wall_kura'
                    elif side == 'front': p = 'wall_door' if (mid and door) else 'wall_window'
                    elif side == 'back': p = 'wall_window' if i % 2 else 'wall'
                    else: p = 'wall_window' if 0 < i < n - 1 or n <= 2 else 'wall'
                    x, y = {'front': (u, -d / 2), 'back': (-u, d / 2), 'left': (-w / 2, -u), 'right': (w / 2, u)}[side]
                    put(p, x, y, z0, rot, (1, 1, height))
                    if veranda and side == 'front': put('veranda_steps' if (mid and door) else 'veranda', x, y, z0)  # steps up to the door
            if veranda:
                put('post', w / 2, -d / 2 - 1.1, z0, 0, (0.7, 0.7, height))  # the veranda's last post

        walls = rc.get('walls', 'timber')
        bx, bz = rc['bays']
        w, d = bx * BAY, bz * BAY
        # the doorway's x: storey() puts it in bay n // 2 of the front, which on an even front (house, two: 4 bays) is
        # half a bay right of the middle. The Door markers and the room's doorway go there too (they sat at x = 0, so
        # the game's door leaves, steps and doorway stood a metre from the drawn ones: src/world/Interiors.ts)
        dx = -bx * BAY / 2 + BAY * (bx // 2 + 0.5)
        veranda = rc.get('veranda', False) and walls != 'kura'
        put('foundation', 0, 0, 0, 0, (w + 0.8, d + 0.8, 0.9))
        put('floor', 0, 0, 0.85, 0, (w + 0.3, d + 0.3, 1))
        base = 1.0
        storey(bx, bz, base, walls, veranda=veranda)
        eave = base + STORY + (0.6 if walls == 'kura' else 0)
        roof = 'roof_tile' if walls == 'kura' else 'roof_hip'  # storehouses: tiles; houses: the cypress-bark irimoya
        put(roof, 0, 0, eave, 0, (w / RW, d / RD, rc.get('roof', {}).get('rise', 2.5) / RR))
        up = rc.get('upper')
        if up:
            ubx, ubz = up['bays']; h = up.get('height', 0.75)
            z1 = eave + 0.2
            put('floor', 0, 0, z1 - 0.15, 0, (ubx * BAY + 0.3, ubz * BAY + 0.3, 1))
            storey(ubx, ubz, z1, walls, height=h, door=False)
            put('roof_hip', 0, 0, z1 + STORY * h, 0, (ubx * BAY / RW, ubz * BAY / RD, up.get('roof', {}).get('rise', 2.0) / RR))

        # one object (one primitive per material) plus the entrance marker
        for t in tpl.values(): bpy.data.objects.remove(t)
        bpy.ops.object.select_all(action='DESELECT')
        for o in placed: o.select_set(True)
        bpy.context.view_layer.objects.active = placed[0]
        bpy.ops.object.join()
        body = bpy.context.active_object; body.name = body.data.name = name
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)  # parts were scaled: UVs need metres
        lib.world_uvs(body)  # textures tile at real-world size (tools/make_building_textures.py)
        door = bpy.data.objects.new('Door', None)  # in front of the door, at floor level
        door.location = (dx, -d / 2 - (1.8 if veranda else 0.9), base)
        bpy.context.scene.collection.objects.link(door)
        if walls != 'kura':  # hinge points of the doorway's two door leaves (the game swings them open, src/world/Places.js)
            for nm, sx in (('DoorL', -1), ('DoorR', 1)):
                e = bpy.data.objects.new(nm, None); e.location = (dx + sx * 0.64, -d / 2 - 0.12, base)
                bpy.context.scene.collection.objects.link(e)
        lib.preview(os.path.join(PREVIEW, f'gen_{name}.png'), res=(360, 360), elev=20)
        for o in [o for o in bpy.data.objects if o.type in ('CAMERA', 'LIGHT')]: bpy.data.objects.remove(o)
        lib.export(os.path.join(OUT, f'{name}.glb'), animations=False)
        interior(lib, name, w, d, base, STORY, walls, dx)
        print(f'GEN {name} {len(placed)} parts {w:.0f}x{d:.0f} m')
    print('DONE generate_buildings')


def interior(lib, name, w, d, base, story, walls, dx=0.0):
    """The ground-floor room of a building, in the building's own space (floor at z = base, front wall at y = -d/2),
    its doorway at x = dx (the building's door bay)."""
    if 'build_props' not in sys.modules:  # it reads its output folder from argv at import time: give it the default
        saved, sys.argv = sys.argv, [sys.argv[0], '--', os.path.join(ROOT, 'public', 'assets')]
        try: import build_props  # noqa: F401
        finally: sys.argv = saved
    from build_props import M
    from lib import Builder, mat
    lib.reset(); b = Builder(); m = M()
    tatami, edge, straw = mat('Tatami', '#c9c08a', 0.9), mat('TatamiEdge', '#2a2a22', 0.8), mat('Straw', '#c8a860', 0.95)
    kura = walls == 'kura'
    t = 0.17 if kura else 0.12  # inner face of the outer walls
    xi, yi, h = w / 2 - t, d / 2 - t, story + (0.6 if kura else 0) - 0.1
    b.box((2 * xi, 2 * yi, 0.1), (0, 0, base - 0.05), m['woodl'])
    if not kura:  # tatami mats (0.9 x 1.8) with dark borders
        nx, ny = int(2 * xi / 1.8), int(2 * yi / 0.9)
        for i in range(nx):
            for j in range(ny):
                x, y = -nx * 0.9 + 0.9 + i * 1.8, -ny * 0.45 + 0.45 + j * 0.9
                b.box((1.76, 0.86, 0.05), (x, y, base + 0.025), tatami)
                b.box((1.8, 0.9, 0.04), (x, y, base + 0.015), edge)
    for sx in (-1, 1):  # inner wall faces, ceiling, beams
        b.box((0.05, 2 * yi, h), (sx * xi, 0, base + h / 2), m['plaster'])
    b.box((2 * xi, 0.05, h), (0, yi, base + h / 2), m['plaster'])
    for sx in (-1, 1):  # front wall either side of the doorway (at dx)
        b.box((xi - sx * dx - 0.8, 0.05, h), ((sx * xi + dx + sx * 0.8) / 2, -yi, base + h / 2), m['plaster'])
    b.box((1.6, 0.05, h - 2.2), (dx, -yi, base + 2.2 + (h - 2.2) / 2), m['plaster'])
    b.box((2 * xi, 2 * yi, 0.08), (0, 0, base + h + 0.04), m['wood'], obj='Ceiling')
    for i in range(int(2 * xi / 1.5) + 1):
        b.box((0.14, 2 * yi, 0.16), (-xi + i * 1.5, 0, base + h - 0.06), m['wood'], obj='Ceiling')
    for y in (-yi + 0.02, yi - 0.02):  # nageshi rail and posts
        b.box((2 * xi, 0.08, 0.12), (0, y, base + 2.3), m['wood'])
    for sx in (-1, 1):
        for sy in (-1, 1): b.box((0.18, 0.18, h), (sx * (xi - 0.09), sy * (yi - 0.09), base + h / 2), m['wood'])
    for sx in (-1, 1): b.box((0.14, 0.14, 2.2), (dx + sx * 0.85, -yi + 0.05, base + 1.1), m['wood'])  # door frame
    b.box((1.84, 0.14, 0.14), (dx, -yi + 0.05, base + 2.2), m['wood'])
    if kura:  # storehouse: rice bales, crates and a jar
        for i, (x, y) in enumerate(((-xi + 0.6, yi - 0.5), (-xi + 1.5, yi - 0.5), (-xi + 1.05, yi - 0.5))):
            b.cyl(0.35, 0.9, (x, y, base + 0.35 + (0.65 if i == 2 else 0)), straw, rot=(0, 90, 0), verts=12)
        for x in (xi - 0.6, xi - 1.4): b.box((0.7, 0.7, 0.7), (x, yi - 0.5, base + 0.35), m['wood'], bevel=0.03)
        b.box((0.6, 0.6, 0.6), (xi - 0.6, yi - 0.5, base + 1.0), m['woodl'], bevel=0.03)
        b.cyl(0.3, 0.7, (xi - 0.6, -yi + 1.2, base + 0.35), m['stoned'], verts=16)
        lights = [(0, 0, base + h - 0.3)]
        b.box((0.25, 0.25, 0.3), lights[0], m['fire'])
    else:  # living room: low table, cushions, tansu chest, scroll, two andon lamps
        b.cyl(0.55, 0.05, (0, 0.3, base + 0.33), m['wood'], verts=24)
        for a in range(4):
            b.box((0.06, 0.06, 0.3), (0.3 * (1 if a % 2 else -1), 0.3 + 0.3 * (1 if a // 2 else -1), base + 0.15), m['wood'])
        for x, y in ((0, -0.45), (0, 1.05), (-0.8, 0.3), (0.8, 0.3)): b.box((0.5, 0.5, 0.08), (x, y, base + 0.09), m['noren'], bevel=0.03)
        b.box((1.3, 0.45, 1.1), (xi - 0.9, yi - 0.25, base + 0.55), m['wood'], bevel=0.02)
        for k in range(3): b.box((0.18, 0.04, 0.05), (xi - 0.9, yi - 0.5, base + 0.25 + k * 0.33), m['gold'])
        b.box((0.55, 0.02, 1.2), (-xi + 1.4, yi - 0.05, base + 1.5), m['shoji'])
        b.box((0.62, 0.03, 0.06), (-xi + 1.4, yi - 0.06, base + 2.12), m['lacquer'])
        lights = [(-xi + 0.45, -yi + 0.45, base + 0.4), (xi - 0.45, -yi + 0.45, base + 0.4)]
        for L in lights:
            b.box((0.3, 0.3, 0.55), L, m['fire'])
            b.box((0.36, 0.36, 0.05), (L[0], L[1], L[2] + 0.3), m['wood'])
            b.box((0.36, 0.36, 0.05), (L[0], L[1], base + 0.1), m['wood'])
    parts = b.join()
    for nm, loc in [('Exit', (dx, -yi + 0.4, base)), ('Spawn', (dx, -yi + 1.4, base))] + [(f'Light{i}', L) for i, L in enumerate(lights)]:
        e = bpy.data.objects.new(nm, None); e.location = loc; bpy.context.scene.collection.objects.link(e)
    e = bpy.data.objects.new('Room', None); e.location = (0, 0, base); e.scale = (xi, yi, h)  # extent, read by the game
    bpy.context.scene.collection.objects.link(e)
    os.makedirs(OUT_INT, exist_ok=True)
    parts['Ceiling'].hide_render = True  # look into the room from above
    lib.preview(os.path.join(PREVIEW, f'interior_{name}.png'), res=(360, 360), elev=55, zoom=1.3)
    parts['Ceiling'].hide_render = False
    for o in [o for o in bpy.data.objects if o.type in ('CAMERA', 'LIGHT')]: bpy.data.objects.remove(o)
    lib.export(os.path.join(OUT_INT, f'interior_{name}.glb'), animations=False)


if __name__ == '__main__':
    if bpy is None: cli()
    else: blender_main()
