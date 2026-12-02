"""
Veilspire: Extract, decimate, align, shade, and export all uploaded 3D weapon collections
into public/assets/weapons/<id>.glb matching assets_src/weapons.json.

Sources in assets_src/uploads/:
  - katana_tiers.glb       -> 6 sculpted katana tiers (all swords/daggers/bokken by rarity)
  - spear_collection.glb   -> 6 sculpted spear tiers (all yari & naginata by rarity)
  - samurai_archer_bows.glb -> 6 sculpted bow tiers from top row Z > 0 (all yumi bows by rarity)

Game weapon coordinate convention (glTF Y-up -> Blender Z-up before export):
  - Hand grip at origin (0, 0, 0)
  - Working end (tip / spearhead) along -Z in Blender (exports to -Y in Three.js)
  - Pommel / butt along +Z in Blender (exports to +Y in Three.js)
  - Cutting edge along -X
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

import lib

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
UPLOADS = os.path.join(ROOT, 'assets_src', 'uploads')
OUT = os.path.join(ROOT, 'public', 'assets', 'weapons')
WEAPONS_JSON = os.path.join(ROOT, 'assets_src', 'weapons.json')
os.makedirs(OUT, exist_ok=True)

RARITY_TIER = {'common': 0, 'uncommon': 1, 'fine': 2, 'rare': 3, 'epic': 4, 'legendary': 5}


def hex_to_rgba(h, default=(0.75, 0.78, 0.82, 1.0)):
    if not h or not isinstance(h, str) or not h.startswith('#'):
        return default
    h = h.lstrip('#')
    if len(h) == 6:
        r, g, b = int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0
        # sRGB -> linear
        return (r ** 2.2, g ** 2.2, b ** 2.2, 1.0)
    return default


def make_pbr_mat(name, col_rgba, metallic=0.0, roughness=0.5, emissive=None, em_strength=0.0):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = col_rgba
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    if emissive and em_strength > 0:
        bsdf.inputs['Emission Color'].default_value = emissive
        bsdf.inputs['Emission Strength'].default_value = em_strength
    return m


def extract_row_bins(glb_path, n_bins=6, z_min_filter=None, target_tris=2400):
    """Import a collection sheet GLB, split into n_bins evenly spaced X slices, weld & decimate each."""
    lib.reset()
    bpy.ops.import_scene.gltf(filepath=glb_path)
    src = next(o for o in bpy.data.objects if o.type == 'MESH')
    bpy.context.view_layer.objects.active = src
    src.select_set(True)
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    for o in [o for o in bpy.data.objects if o.type == 'EMPTY']:
        bpy.data.objects.remove(o)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    V = np.empty(len(src.data.vertices) * 3, np.float32)
    src.data.vertices.foreach_get('co', V)
    V = V.reshape(-1, 3)

    if z_min_filter is not None:
        keep_mask = V[:, 2] >= z_min_filter
        x_vals = V[keep_mask, 0]
    else:
        x_vals = V[:, 0]

    xmin, xmax = float(x_vals.min()), float(x_vals.max())
    bin_w = (xmax - xmin) / n_bins
    extracted = []

    for bi in range(n_bins):
        bx0 = xmin + bi * bin_w - 0.005
        bx1 = xmin + (bi + 1) * bin_w + 0.005
        dup = src.copy()
        dup.data = src.data.copy()
        bpy.context.scene.collection.objects.link(dup)
        bm = bmesh.new()
        bm.from_mesh(dup.data)
        to_del = []
        for v in bm.verts:
            if v.co.x < bx0 or v.co.x > bx1 or (z_min_filter is not None and v.co.z < z_min_filter):
                to_del.append(v)
        bmesh.ops.delete(bm, geom=to_del, context='VERTS')
        if len(bm.verts) < 20:
            bm.free()
            bpy.data.objects.remove(dup, do_unlink=True)
            continue
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
        bm.to_mesh(dup.data)
        bm.free()

        bpy.ops.object.select_all(action='DESELECT')
        dup.select_set(True)
        bpy.context.view_layer.objects.active = dup
        cur = len(dup.data.polygons)
        if cur > target_tris:
            mod = dup.modifiers.new('Dec', 'DECIMATE')
            mod.ratio = target_tris / cur
            bpy.ops.object.modifier_apply(modifier='Dec')
        bpy.ops.object.shade_smooth()
        dup.name = f'tier_{bi}'
        extracted.append(dup)
        print(f'  extracted {os.path.basename(glb_path)} tier {bi}: {len(dup.data.polygons)} tris')

    bpy.data.objects.remove(src, do_unlink=True)
    return extracted


def export_weapon_variant(template_obj, spec, kind):
    """Clone template_obj, align & scale to spec, assign multi-zone PBR materials, export GLB."""
    S = spec['shape']
    obj = template_obj.copy()
    obj.data = template_obj.data.copy()
    bpy.context.scene.collection.objects.link(obj)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    V = np.empty(len(obj.data.vertices) * 3, np.float32)
    obj.data.vertices.foreach_get('co', V)
    V = V.reshape(-1, 3)
    mn, mx = V.min(0), V.max(0)
    cx, cy = (mn[0] + mx[0]) * 0.5, (mn[1] + mx[1]) * 0.5
    cur_h = max(1e-4, mx[2] - mn[2])

    # Center X/Y
    obj.data.transform(Matrix.Translation((-cx, -cy, -mn[2])))

    if kind == 'sword':
        # Katanas have pommel at +Z, tip at 0 -> total length = grip + len + 0.04
        # Target: pommel at +(grip - 0.08), tip at -(0.12 + len)
        target_top = S.get('grip', 0.28) - 0.08
        target_bot = -(0.12 + S.get('len', 0.96))
        target_h = target_top - target_bot
        scale = target_h / cur_h
        obj.data.transform(Matrix.Scale(scale, 4))
        obj.data.transform(Matrix.Translation((0, 0, target_bot)))
        # Ensure cutting edge faces -X (if curved, spine curves +X)
        wood = bool(S.get('wood') or S.get('section') == 'wood')
        glow = hex_to_rgba(S.get('glow'), None) if S.get('glow') else None
        m_blade = make_pbr_mat(
            'Blade', hex_to_rgba(S.get('blade'), (0.78, 0.80, 0.84, 1.0)),
            metallic=0.05 if wood else 0.94, roughness=0.68 if wood else 0.16,
            emissive=glow, em_strength=0.65 if glow else 0.0,
        )
        m_guard = make_pbr_mat(
            'Guard', hex_to_rgba(S.get('tsuba') or S.get('fitting'), (0.58, 0.44, 0.22, 1.0)),
            metallic=0.86, roughness=0.34,
        )
        m_grip = make_pbr_mat(
            'Grip', hex_to_rgba(S.get('gripColor') or S.get('wrap'), (0.14, 0.10, 0.10, 1.0)),
            metallic=0.02, roughness=0.82,
        )
        obj.data.materials.clear()
        obj.data.materials.append(m_blade)
        obj.data.materials.append(m_guard)
        obj.data.materials.append(m_grip)
        # Assign material per face by Z position (guard near z = -0.10, grip above -0.08, blade below -0.13)
        for p in obj.data.polygons:
            cz = p.center.z
            if cz > -0.075:
                p.material_index = 2
            elif cz > -0.145:
                p.material_index = 1
            else:
                p.material_index = 0

    elif kind == 'spear':
        # Uploaded spears have spearhead at +Z; flip 180 deg around X so spearhead points down -Z (game -Y)!
        obj.data.transform(Matrix.Rotation(math.pi, 4, 'X'))
        obj.data.transform(Matrix.Translation((0, 0, cur_h)))
        target_top = S.get('grip', 0.90) - 0.08
        target_bot = -(0.12 + S.get('len', 1.28))
        target_h = target_top - target_bot
        scale = target_h / cur_h
        obj.data.transform(Matrix.Scale(scale, 4))
        obj.data.transform(Matrix.Translation((0, 0, target_bot)))
        glow = hex_to_rgba(S.get('glow'), None) if S.get('glow') else None
        m_head = make_pbr_mat(
            'SpearHead', hex_to_rgba(S.get('blade'), (0.78, 0.80, 0.85, 1.0)),
            metallic=0.94, roughness=0.18, emissive=glow, em_strength=0.6 if glow else 0.0,
        )
        m_shaft = make_pbr_mat(
            'Shaft', hex_to_rgba(S.get('shaft'), (0.28, 0.17, 0.10, 1.0)),
            metallic=0.02, roughness=0.72,
        )
        m_tassel = make_pbr_mat(
            'Tassel', hex_to_rgba(S.get('tassel'), (0.58, 0.12, 0.10, 1.0)),
            metallic=0.05, roughness=0.78,
        )
        obj.data.materials.clear()
        obj.data.materials.append(m_shaft)
        obj.data.materials.append(m_head)
        obj.data.materials.append(m_tassel)
        head_cut = target_bot + S.get('headLen', 0.36) * 1.15
        for p in obj.data.polygons:
            cz = p.center.z
            if cz < head_cut:
                p.material_index = 1
            elif cz < head_cut + 0.24 and abs(p.center.x) > 0.028:
                p.material_index = 2
            else:
                p.material_index = 0

    elif kind == 'bow':
        # Bows: top tip at +(grip - 0.08), bottom tip at -(0.12 + len), belly facing -X
        target_top = S.get('grip', 1.13) - 0.08
        target_bot = -(0.12 + S.get('len', 0.53))
        target_h = target_top - target_bot
        scale = target_h / cur_h
        obj.data.transform(Matrix.Scale(scale, 4))
        obj.data.transform(Matrix.Translation((0, 0, target_bot)))
        m_limb = make_pbr_mat(
            'BowLimb', hex_to_rgba(S.get('shaft'), (0.24, 0.14, 0.09, 1.0)),
            metallic=0.04, roughness=0.58,
        )
        m_wrap = make_pbr_mat(
            'BowWrap', hex_to_rgba(S.get('wrap'), (0.55, 0.42, 0.26, 1.0)),
            metallic=0.0, roughness=0.82,
        )
        obj.data.materials.clear()
        obj.data.materials.append(m_limb)
        obj.data.materials.append(m_wrap)
        for p in obj.data.polygons:
            p.material_index = 1 if -0.14 < p.center.z < 0.14 else 0

    out_path = os.path.join(OUT, f"{spec['id']}.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=True,
        export_materials='EXPORT',
        export_apply=True,
    )
    bpy.data.objects.remove(obj, do_unlink=True)


# Classes the uploaded collections do not cover (they hold katanas, plain yari and bows only): a scimitar, a western
# longsword or greatsword, a cleaver, a naginata or a cross-bladed yari made from a katana or a plain spearhead no longer
# looks like its name. These keep the procedural models from build_weapons.py (left alone by this script).
KEEP_OWN_CLS = ('longsword', 'scimitar', 'greatsword', 'naginata')
KEEP_OWN_IDS = ('jumonji_yari',)


def main():
    with open(WEAPONS_JSON, 'r', encoding='utf-8') as f:
        weapons = json.load(f)
    weapons = [w for w in weapons if w['cls'] not in KEEP_OWN_CLS and w['id'] not in KEEP_OWN_IDS]

    # 1. Katanas / Swords / Daggers
    print('=== Extracting katana_tiers.glb ===')
    katanas = extract_row_bins(os.path.join(UPLOADS, 'katana_tiers.glb'), 6, None, 2200)
    sword_specs = [w for w in weapons if w['family'] in ('sword', 'dagger')]
    for idx, spec in enumerate(sword_specs):
        tier = min(len(katanas) - 1, RARITY_TIER.get(spec.get('rarity', 'common'), 0))
        if spec['cls'] == 'nodachi':
            tier = min(len(katanas) - 1, max(tier, 3))
        elif spec['id'] == 'bokken':
            tier = 0
        export_weapon_variant(katanas[tier], spec, 'sword')
    print(f'Exported {len(sword_specs)} sword/dagger GLBs')

    # 2. Spears / Polearms
    print('=== Extracting spear_collection.glb ===')
    spears = extract_row_bins(os.path.join(UPLOADS, 'spear_collection.glb'), 6, None, 2200)
    spear_specs = [w for w in weapons if w['family'] in ('spear', 'polearm')]
    for idx, spec in enumerate(spear_specs):
        tier = min(len(spears) - 1, RARITY_TIER.get(spec.get('rarity', 'common'), 0))
        export_weapon_variant(spears[tier], spec, 'spear')
    print(f'Exported {len(spear_specs)} spear/polearm GLBs')

    # 3. Bows (top row Z > 0.05 of samurai_archer_bows.glb)
    print('=== Extracting samurai_archer_bows.glb ===')
    bows = extract_row_bins(os.path.join(UPLOADS, 'samurai_archer_bows.glb'), 6, 0.05, 1800)
    bow_specs = [w for w in weapons if w['family'] == 'bow']
    for idx, spec in enumerate(bow_specs):
        tier = min(len(bows) - 1, RARITY_TIER.get(spec.get('rarity', 'common'), 0))
        export_weapon_variant(bows[tier], spec, 'bow')
    print(f'Exported {len(bow_specs)} bow GLBs')
    print('ALL UPLOADED WEAPONS EXPORTED!')


if __name__ == '__main__':
    main()
