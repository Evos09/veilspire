r"""
Blender 5.2 Headless 3D Thumbnail Renderer for Veilspire Asset Catalog.
Renders crisp 192x192 studio-lit previews for 3D models (.glb/.gltf) in public/catalog_data.json
that don't yet have a thumbnail (or when --force is passed). Re-run after new Sketchfab downloads!

Usage:
  & "C:\Users\HP\BlenderPortable\Blender Foundation\Blender 5.2\blender.exe" --background --python tools/catalog/render_model_thumbs.py -- --limit 100
"""
import json
import math
import os
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
DROPBOX = ROOT / "dropbox"
THUMBS = ROOT / "public" / "catalog_thumbs"
CAT_JSON = ROOT / "public" / "catalog_data.json"
THUMBS.mkdir(parents=True, exist_ok=True)


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    limit = 120
    source_filter = None
    force = False
    i = 0
    while i < len(argv):
        if argv[i] == "--limit" and i + 1 < len(argv):
            limit = int(argv[i + 1]); i += 2
        elif argv[i] == "--source" and i + 1 < len(argv):
            source_filter = argv[i + 1]; i += 2
        elif argv[i] == "--force":
            force = True; i += 1
        else:
            i += 1
    return limit, source_filter, force


def setup_studio():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x = 192
    sc.render.resolution_y = 192
    sc.render.image_settings.file_format = "JPEG"
    sc.render.image_settings.quality = 85

    world = bpy.data.worlds.new("Studio")
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.09, 0.11, 0.15, 1.0)
        bg.inputs[1].default_value = 0.85

    cam_d = bpy.data.cameras.new("Cam")
    cam = bpy.data.objects.new("Cam", cam_d)
    sc.collection.objects.link(cam)
    sc.camera = cam

    for name, loc, energy, color in (
        ("Key", (4.0, -4.0, 5.0), 4.0, (1.0, 0.96, 0.88)),
        ("Fill", (-4.0, -2.5, 2.5), 1.6, (0.75, 0.85, 1.0)),
    ):
        ld = bpy.data.lights.new(name, "SUN")
        ld.energy = energy
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        sc.collection.objects.link(lo)
    return sc, cam


def frame_and_render(sc, cam, objs, out_path: Path):
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    has_mesh = False
    for o in objs:
        if o.type != "MESH":
            continue
        has_mesh = True
        for corner in o.bound_box:
            w = o.matrix_world @ Vector(corner)
            mn.x = min(mn.x, w.x); mn.y = min(mn.y, w.y); mn.z = min(mn.z, w.z)
            mx.x = max(mx.x, w.x); mx.y = max(mx.y, w.y); mx.z = max(mx.z, w.z)
    if not has_mesh:
        return False
    center = (mn + mx) * 0.5
    rad = max(0.05, (mx - mn).length * 0.5)
    dist = rad * 2.15
    cam.location = center + Vector((dist * 0.72, -dist * 0.78, dist * 0.48))
    cam.rotation_euler = (center - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.clip_start = max(0.005, dist * 0.01)
    cam.data.clip_end = max(50.0, dist * 10.0)
    sc.render.filepath = str(out_path)
    bpy.ops.render.render(write_still=True)
    return out_path.exists()


def main():
    limit, src_filter, force = parse_args()
    data = json.loads(CAT_JSON.read_text(encoding="utf-8"))
    sc, cam = setup_studio()
    base_objs = set(bpy.data.objects)

    rendered = 0
    for it in data["assets"]:
        if rendered >= limit:
            break
        if it["type"] != "model" or it["format"] not in ("glb", "gltf"):
            continue
        if src_filter and it["source"] != src_filter:
            continue
        out_path = THUMBS / f"{it['id']}.jpg"
        if out_path.exists() and not force:
            continue
        src = DROPBOX / it["path"]
        if not src.exists():
            continue
        try:
            bpy.ops.import_scene.gltf(filepath=str(src))
            new_objs = [o for o in bpy.data.objects if o not in base_objs]
            if frame_and_render(sc, cam, new_objs, out_path):
                it["thumb"] = f"catalog_thumbs/{it['id']}.jpg"
                rendered += 1
                print(f"  [{rendered}/{limit}] rendered {it['id']}")
        except Exception as e:
            print(f"  FAILED {it['id']}: {e}")
        finally:
            for o in [o for o in bpy.data.objects if o not in base_objs]:
                bpy.data.objects.remove(o, do_unlink=True)
            for block in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.textures):
                for item in list(block):
                    if item.users == 0:
                        block.remove(item)

    if rendered:
        data["summary"]["thumbnails"] = sum(1 for a in data["assets"] if a.get("thumb"))
        CAT_JSON.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(f"Studio thumbnail render complete: {rendered} models rendered.")


if __name__ == "__main__":
    main()
