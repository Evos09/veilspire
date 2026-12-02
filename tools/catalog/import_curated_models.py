r"""
Step 4: Reusable Curated 3D Model Importer & WebGL Optimizer (Blender 5.2).
Imports selected Poly Haven & Sketchfab models from dropbox/ (read-only), normalizes origin (XY centered, bottom Z=0),
scales to real-world metres, decimates to real-time WebGL budgets, downscales embedded textures to 512px JPEG
for low VRAM & fast streaming, generates LOD1s for instanced flora/rocks, exports GLBs into public/assets/flora/
and public/assets/props/, and updates manifest.json + catalog imported tracking!

Run anytime (and extend CURATED_MODELS when tomorrow's 469 Sketchfab models arrive):
  & "C:\Users\HP\BlenderPortable\Blender Foundation\Blender 5.2\blender.exe" --background --python tools/catalog/import_curated_models.py
"""
import json
import os
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
DROPBOX = ROOT / "dropbox"
PUB = ROOT / "public" / "assets"
FLORA_OUT = PUB / "flora"
PROPS_OUT = PUB / "props"
MANIFEST_PATH = PUB / "manifest.json"
IMPORTED_PATH = ROOT / "tools" / "catalog" / "imported.json"
CAT_PATH = ROOT / "public" / "catalog_data.json"

FLORA_OUT.mkdir(parents=True, exist_ok=True)
PROPS_OUT.mkdir(parents=True, exist_ok=True)

# (out_cat, out_id, catalog_id, rel_path_in_dropbox, target_max_dim_m, target_tris, lod1_tris_or_0, tex_max_px, pick_nodes, role)
# pick_nodes: None = keep all meshes; list[str] = keep only those named nodes (for multi-variant Poly Haven collections)
CURATED_MODELS = [
    # ---- Instanced Flora, Rocks & Forest Understory (with automatic LOD1!) ----
    ("flora", "boulder", "ph_mod_boulder_01", "polyhaven/models/boulder_01/boulder_01_2k.gltf", 2.4, 2200, 500, 512, None, "Photoscanned Hero Boulder (LOD0+LOD1)"),
    ("flora", "crag", "ph_mod_rock_face_01", "polyhaven/models/rock_face_01/rock_face_01_2k.gltf", 3.2, 2400, 550, 512, None, "Photoscanned Mountain Crag Outcrop (LOD0+LOD1)"),
    ("flora", "edgestone", "ph_mod_rock_07", "polyhaven/models/rock_07/rock_07_2k.gltf", 0.72, 850, 220, 512, None, "Roadside & Riverbank Stone (LOD0+LOD1)"),
    ("flora", "fallenlog", "ph_mod_dead_tree_trunk", "polyhaven/models/dead_tree_trunk/dead_tree_trunk_2k.gltf", 3.8, 2200, 500, 512, None, "Mossy Forest Fallen Trunk (LOD0+LOD1)"),
    ("flora", "bush", "ph_mod_shrub_02", "polyhaven/models/shrub_02/shrub_02_2k.gltf", 1.75, 2200, 600, 512, ["shrub_02_b"], "Botanical 3D Woodland Shrub (LOD0+LOD1)"),
    ("flora", "wildflower", "ph_mod_flower_gazania", "polyhaven/models/flower_gazania/flower_gazania_2k.gltf", 0.55, 1400, 380, 512, ["flower_gazania_b_LOD0"], "Golden Meadow Wildflower Cluster (LOD0+LOD1)"),
    # ---- Environmental Storytelling Props (Camps, Villages, Shrines, Ruins) ----
    ("props", "barrel", "ph_mod_Barrel_01", "polyhaven/models/Barrel_01/Barrel_01_2k.gltf", 0.92, 1200, 0, 512, None, "Camp & Village Oak Barrel"),
    ("props", "crate", "ph_mod_wooden_crate_01", "polyhaven/models/wooden_crate_01/wooden_crate_01_2k.gltf", 0.85, 1100, 0, 512, None, "Camp & Village Supply Crate"),
    ("props", "firepit", "ph_mod_stone_fire_pit", "polyhaven/models/stone_fire_pit/stone_fire_pit_2k.gltf", 1.85, 1600, 0, 512, None, "Stone-Ringed Camp Hearth"),
    ("props", "chest", "ph_mod_treasure_chest", "polyhaven/models/treasure_chest/treasure_chest_2k.gltf", 1.05, 2400, 0, 512, None, "Sculpted Iron-Bound Treasure Chest"),
    ("props", "lantern", "ph_mod_wooden_lantern_01", "polyhaven/models/wooden_lantern_01/wooden_lantern_01_2k.gltf", 0.55, 1400, 0, 512, None, "Wooden Camp & Shrine Lantern"),
    ("props", "bucket", "ph_mod_wooden_bucket_01", "polyhaven/models/wooden_bucket_01/wooden_bucket_01_2k.gltf", 0.45, 900, 0, 512, None, "Wooden Village & Camp Bucket"),
    ("props", "ceramic_pot", "ph_mod_ceramic_pot", "polyhaven/models/ceramic_pot/ceramic_pot_2k.gltf", 0.62, 1000, 0, 512, None, "Clay Amphora Village & Camp Pot"),
    ("props", "guardian_nio", "sf_1972_158_pair_of_guardian_kings_nio_2b0872d5", "sketchfab/1972.158 Pair of Guardian Kings (Nio)_2b0872d5.glb", 2.9, 4500, 0, 512, None, "Japanese Nio Guardian Statues for Shrines & Ruins"),
    ("props", "guardian_zuishin", "sf_2020_215_pair_of_guardian_figures_zuishin_cb74e1", "sketchfab/2020.215 Pair of Guardian Figures (Zuishin)_cb74e1c1.glb", 2.4, 4200, 0, 512, None, "Japanese Zuishin Sanctuary Guardians for Shrines & Ruins"),
    ("props", "guardian_zenki", "sf_2012_40_seated_zenki_and_koki_87781ebf", "sketchfab/2012.40 Seated Zenki and Koki_87781ebf.glb", 2.2, 4200, 0, 512, None, "Japanese Zenki & Koki Mountain Shrine Guardians"),
]


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def downscale_images(max_px: int):
    for img in bpy.data.images:
        try:
            if img.size[0] == 0 or img.size[1] == 0:
                continue
            w, h = img.size[0], img.size[1]
            if max(w, h) > max_px:
                scale = max_px / max(w, h)
                img.scale(max(16, int(w * scale)), max(16, int(h * scale)))
            img.pack()
        except Exception:
            pass


def normalize_and_decimate(target_dim: float, target_tris: int, pick_nodes=None):
    # Strip any imported actions/animations so static props never shift off their resting pose
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if pick_nodes:
        want = set(pick_nodes)
        kept = [o for o in meshes if o.name in want]
        if kept:
            for o in meshes:
                if o not in kept:
                    bpy.data.objects.remove(o, do_unlink=True)
            meshes = kept
    if not meshes:
        return None
    # Strip any Armature modifiers / skinning & ensure every mesh is visible and linked in the active view layer
    for o in meshes:
        if o.name not in bpy.context.scene.collection.objects:
            bpy.context.scene.collection.objects.link(o)
        o.hide_viewport = False
        o.hide_render = False
        o.hide_set(False)
        for mod in list(o.modifiers):
            if mod.type == "ARMATURE":
                o.modifiers.remove(mod)
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    # Pick the largest mesh as active so join() never picks a hidden/empty helper
    meshes.sort(key=lambda o: len(o.data.polygons), reverse=True)
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = "Model"
    # Remove any leftover armatures/empties
    for o in list(bpy.data.objects):
        if o != obj:
            bpy.data.objects.remove(o, do_unlink=True)
    # Ensure world transform is identity before vertex normalization
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)

    # Compute bounding box -> center XY, place bottom at Z=0, scale max dim to target_dim
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    for v in obj.data.vertices:
        co = v.co
        mn.x = min(mn.x, co.x); mn.y = min(mn.y, co.y); mn.z = min(mn.z, co.z)
        mx.x = max(mx.x, co.x); mx.y = max(mx.y, co.y); mx.z = max(mx.z, co.z)
    size = mx - mn
    max_d = max(size.x, size.y, size.z, 1e-4)
    sc = target_dim / max_d
    cx, cy = (mn.x + mx.x) * 0.5, (mn.y + mx.y) * 0.5
    obj.data.transform(Matrix.Translation((-cx, -cy, -mn.z)))
    obj.data.transform(Matrix.Scale(sc, 4))

    # Weld un-merged seams so DECIMATE works cleanly on photogrammetry meshes (e.g. boulder_01)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.001)
    bpy.ops.object.mode_set(mode="OBJECT")

    # Decimate to target_tris while preserving UVs and material boundaries
    cur_tris = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
    if cur_tris > target_tris:
        mod = obj.modifiers.new("Dec", "DECIMATE")
        mod.ratio = max(0.015, target_tris / cur_tris)
        bpy.ops.object.modifier_apply(modifier="Dec")
    bpy.ops.object.shade_smooth()
    return obj


def export_glb(obj, out_path: Path, keep_alpha: bool = False):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    # AUTO keeps PNG alpha for MASK/BLEND foliage & glass; JPEG keeps opaque props/statues ultra-compact!
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        use_selection=True,
        export_materials="EXPORT",
        export_image_format="AUTO" if keep_alpha else "JPEG",
        export_jpeg_quality=82,
        export_apply=True,
        export_draco_mesh_compression_enable=False,
    )


def main():
    only = None
    if "--only" in sys.argv:
        idx = sys.argv.index("--only")
        if idx + 1 < len(sys.argv):
            only = set(x.strip() for x in sys.argv[idx + 1].split(",") if x.strip())

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    manifest.setdefault("flora", {})
    manifest.setdefault("flora_lod", {})
    manifest.setdefault("props", {})
    imported = {}
    if IMPORTED_PATH.exists():
        imported = json.loads(IMPORTED_PATH.read_text(encoding="utf-8")).get("imported", {})
    # Remove any superseded model entries that are no longer in CURATED_MODELS
    for stale in ("ph_mod_shrub_03", "ph_mod_fern_02"):
        imported.pop(stale, None)

    ok = 0
    for out_cat, out_id, cat_id, rel_path, target_dim, target_tris, lod1_tris, tex_px, pick_nodes, role in CURATED_MODELS:
        if only is not None and out_id not in only:
            continue
        src = DROPBOX / rel_path
        if not src.exists():
            print(f"  SKIP missing: {src}")
            continue
        print(f"=== Importing {out_cat}/{out_id} <- {rel_path} ===")
        clear_scene()
        try:
            bpy.ops.import_scene.gltf(filepath=str(src))
            downscale_images(tex_px)
            obj = normalize_and_decimate(target_dim, target_tris, pick_nodes=pick_nodes)
            if not obj:
                print(f"  WARN no mesh in {rel_path}")
                continue
            out_dir = FLORA_OUT if out_cat == "flora" else PROPS_OUT
            out_file = out_dir / f"{out_id}.glb"
            keep_alpha = out_id in ("bush", "lantern")
            export_glb(obj, out_file, keep_alpha=keep_alpha)
            rel_out = f"assets/{out_cat}/{out_id}.glb"
            manifest[out_cat][out_id] = rel_out
            tris0 = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
            print(f"  EXPORTED {rel_out} ({tris0} tris, {out_file.stat().st_size // 1024} KB)")

            if lod1_tris > 0:
                cur_t = max(1, tris0)
                if cur_t > lod1_tris:
                    mod = obj.modifiers.new("LodDec", "DECIMATE")
                    mod.ratio = max(0.05, lod1_tris / cur_t)
                    bpy.ops.object.modifier_apply(modifier="LodDec")
                lod_file = out_dir / f"{out_id}_lod1.glb"
                export_glb(obj, lod_file, keep_alpha=keep_alpha)
                manifest["flora_lod"][out_id] = f"assets/{out_cat}/{out_id}_lod1.glb"
                tris1 = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
                print(f"  EXPORTED LOD1 ({tris1} tris, {lod_file.stat().st_size // 1024} KB)")

            imported[cat_id] = {"target": rel_out, "role": role}
            ok += 1
        except Exception as e:
            print(f"  ERROR importing {out_id}: {e}")

    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    IMPORTED_PATH.write_text(json.dumps({"imported": imported}, indent=2) + "\n", encoding="utf-8")

    # Sync imported count into catalog_data.json
    if CAT_PATH.exists():
        cat = json.loads(CAT_PATH.read_text(encoding="utf-8"))
        imp_n = 0
        for a in cat["assets"]:
            if a["id"] in imported:
                a["imported"] = imported[a["id"]]
                imp_n += 1
            else:
                a.pop("imported", None)
        cat["summary"]["imported"] = imp_n
        CAT_PATH.write_text(json.dumps(cat, separators=(",", ":")), encoding="utf-8")

    print(f"\nDONE Step 4: {ok} curated 3D models optimized & exported!")


if __name__ == "__main__":
    main()
