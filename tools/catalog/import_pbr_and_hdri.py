"""
Step 3: Import & Web-Optimize Curated Poly Haven 2K PBR Texture Sets + Sky HDRI into Veilspire.
Reads strictly from C:/Users/HP/Desktop/AAA/dropbox (read-only), resizes textures to crisp 1024px JPEGs
with Albedo + OpenGL Normal + Roughness maps, updates public/assets/manifest.json and tools/catalog/imported.json.
"""
import json
import shutil
from pathlib import Path

from PIL import Image, ImageEnhance

ROOT = Path(__file__).resolve().parents[2]
DROPBOX = ROOT / "dropbox"
PUB_ASSETS = ROOT / "public" / "assets"
BLD_OUT = PUB_ASSETS / "textures" / "buildings"
TER_OUT = PUB_ASSETS / "textures" / "terrain"
FLORA_TEX_OUT = PUB_ASSETS / "textures" / "flora"
PROP_TEX_OUT = PUB_ASSETS / "textures" / "props"
MANIFEST_PATH = PUB_ASSETS / "manifest.json"
IMPORTED_PATH = ROOT / "tools" / "catalog" / "imported.json"
CAT_PATH = ROOT / "public" / "catalog_data.json"

BLD_OUT.mkdir(parents=True, exist_ok=True)
TER_OUT.mkdir(parents=True, exist_ok=True)
FLORA_TEX_OUT.mkdir(parents=True, exist_ok=True)
PROP_TEX_OUT.mkdir(parents=True, exist_ok=True)


def find_map(folder: Path, keys: tuple[str, ...]) -> Path | None:
    for f in sorted(folder.iterdir()):
        if not f.is_file():
            continue
        nm = f.name.lower()
        if any(k in nm for k in keys) and f.suffix.lower() in (".jpg", ".jpeg", ".png"):
            return f
    return None


def export_jpg(src: Path, dst: Path, size=1024, quality=86, desaturate=None, brightness=None, contrast=None):
    with Image.open(src) as im:
        im = im.convert("RGB")
        if im.width > size or im.height > size:
            im = im.resize((size, size), Image.Resampling.LANCZOS)
        if desaturate is not None:
            im = ImageEnhance.Color(im).enhance(desaturate)
        if brightness is not None:
            im = ImageEnhance.Brightness(im).enhance(brightness)
        if contrast is not None:
            im = ImageEnhance.Contrast(im).enhance(contrast)
        im.save(dst, "JPEG", quality=quality, optimize=True)


def export_normal_rough_pack(nor_src: Path, rgh_src: Path | None, dst: Path, size=1024, quality=84):
    """Pack OpenGL Normal X/Y into R/G and Roughness into B (single GPU texture lookup for terrain!)."""
    with Image.open(nor_src) as nim:
        nim = nim.convert("RGB").resize((size, size), Image.Resampling.LANCZOS)
        nr, ng, _ = nim.split()
    if rgh_src and rgh_src.exists():
        with Image.open(rgh_src) as rim:
            rb = rim.convert("L").resize((size, size), Image.Resampling.LANCZOS)
    else:
        rb = Image.new("L", (size, size), 220)
    Image.merge("RGB", (nr, ng, rb)).save(dst, "JPEG", quality=quality, optimize=True)


def record_import(imported: dict, asset_id: str, dest: str, role: str):
    imported[asset_id] = {"target": dest, "role": role}


def main():
    imported = {}
    if IMPORTED_PATH.exists():
        imported = json.loads(IMPORTED_PATH.read_text(encoding="utf-8")).get("imported", {})

    # 1. Sky HDRI: Poly Haven 2K Autumn Meadow (golden-afternoon valley sky -> rich PBR reflections)
    hdri_src = DROPBOX / "polyhaven" / "hdris" / "autumn_meadow" / "autumn_meadow_2k.hdr"
    if hdri_src.exists():
        shutil.copy2(hdri_src, PUB_ASSETS / "env.hdr")
        record_import(imported, "ph_hdri_autumn_meadow", "assets/env.hdr", "Primary World IBL Sky HDRI")
        print("Imported Sky HDRI -> public/assets/env.hdr (Poly Haven Autumn Meadow 2K)")

    # 2. Curated Poly Haven 2K PBR Building Textures (Albedo + NormalGL + Roughness -> 1024px Web JPG)
    building_sets = [
        ("plaster", "painted_plaster_wall", 0.35, 1.06),
        ("wood", "weathered_planks", 0.90, 0.96),
        ("wooddark", "dark_wooden_planks", 0.85, 0.82),
        ("woodl", "oak_wood_planks", 0.95, 1.05),
        ("stone", "cobblestone_02", 0.72, 1.00),
        ("roof", "clay_roof_tiles_02", 0.14, 0.62),  # Authentic Japanese dark slate kawara tiles
        ("hiwada", "chinese_cedar_bark", 0.85, 0.92),  # Authentic Heian cypress-bark roofing
    ]
    for key, ph_dir, sat, bri in building_sets:
        folder = DROPBOX / "polyhaven" / "textures" / ph_dir
        if not folder.exists():
            print(f"  WARN: missing {folder}")
            continue
        diff = find_map(folder, ("_diff_", "_col_", "_albedo"))
        nor = find_map(folder, ("_nor_gl_", "_normal"))
        rgh = find_map(folder, ("_rough_",))
        if diff:
            export_jpg(diff, BLD_OUT / f"{key}.jpg", 1024, 86, desaturate=sat, brightness=bri)
        if nor:
            export_jpg(nor, BLD_OUT / f"{key}_n.jpg", 1024, 84)
        if rgh:
            export_jpg(rgh, BLD_OUT / f"{key}_r.jpg", 512, 82)
        record_import(imported, f"ph_tex_{ph_dir}", f"assets/textures/buildings/{key}.jpg", f"Building PBR ({key}: Albedo+Normal+Roughness)")
        print(f"  Building PBR '{key}' <- polyhaven/{ph_dir} (diff={bool(diff)}, nor={bool(nor)}, rough={bool(rgh)})")

    # 3. Curated Poly Haven 2K Multi-Biome Terrain PBR Sets (Full-Color Albedo + Packed Normal/Roughness!)
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    manifest.setdefault("textures", {})
    # Remove replaced dirt_floor entry if superseded by leafy_grass
    imported.pop("ph_tex_dirt_floor", None)
    terrain_sets = [
        ("ground", "leafy_grass", 0.88, 1.15, 1.08, True, "Terrain Meadow & Earth PBR (Albedo+Normal+Roughness)"),
        ("trail", "ganges_river_pebbles", 0.78, 1.05, 1.08, True, "Terrain Roads, Trails & Riverbank Pebbles PBR"),
        ("rock", "cliff_side", 0.72, 1.08, 1.10, False, "Terrain Mountain Cliffs & Wet Boulders PBR"),
    ]
    for key, ph_dir, sat, bri, con, pack_nr, role in terrain_sets:
        folder = DROPBOX / "polyhaven" / "textures" / ph_dir
        if not folder.exists():
            print(f"  WARN: missing {folder}")
            continue
        diff = find_map(folder, ("_diff_", "_col_"))
        nor = find_map(folder, ("_nor_gl_", "_normal"))
        rgh = find_map(folder, ("_rough_",))
        if diff:
            out_rel = f"assets/textures/terrain/{key}.jpg"
            export_jpg(diff, TER_OUT / f"{key}.jpg", 1024, 86, desaturate=sat, brightness=bri, contrast=con)
            manifest["textures"][key] = out_rel
            record_import(imported, f"ph_tex_{ph_dir}", out_rel, role)
        if nor:
            n_rel = f"assets/textures/terrain/{key}_n.jpg"
            if pack_nr:
                export_normal_rough_pack(nor, rgh, TER_OUT / f"{key}_n.jpg", 1024, 84)
            else:
                export_jpg(nor, TER_OUT / f"{key}_n.jpg", 1024, 84)
            manifest["textures"][f"{key}_n"] = n_rel
        print(f"  Terrain PBR '{key}' <- polyhaven/{ph_dir} (diff={bool(diff)}, nor={bool(nor)}, rough={bool(rgh)})")

    # 4. Authentic Japanese Cedar Tree Bark PBR (brightened/neutralized so per-species vertexColors tint cleanly!)
    bark_folder = DROPBOX / "polyhaven" / "textures" / "japanese_cedar_bark"
    if bark_folder.exists():
        diff = find_map(bark_folder, ("_diff_", "_col_"))
        nor = find_map(bark_folder, ("_nor_gl_", "_normal"))
        rgh = find_map(bark_folder, ("_rough_",))
        if diff:
            export_jpg(diff, FLORA_TEX_OUT / "bark.jpg", 1024, 86, desaturate=0.35, brightness=1.65, contrast=1.18)
            manifest["textures"]["bark"] = "assets/textures/flora/bark.jpg"
        if nor:
            export_jpg(nor, FLORA_TEX_OUT / "bark_n.jpg", 1024, 84)
            manifest["textures"]["bark_n"] = "assets/textures/flora/bark_n.jpg"
        if rgh:
            export_jpg(rgh, FLORA_TEX_OUT / "bark_r.jpg", 512, 82)
            manifest["textures"]["bark_r"] = "assets/textures/flora/bark_r.jpg"
        record_import(imported, "ph_tex_japanese_cedar_bark", "assets/textures/flora/bark.jpg", "Tree Bark & Stumps PBR (Japanese Sugi Cedar)")
        print(f"  Tree Bark PBR <- polyhaven/japanese_cedar_bark (diff={bool(diff)}, nor={bool(nor)}, rough={bool(rgh)})")

    # 5. Weathered Woven Linen Cloth PBR (for Enemy Camp Tents & Banners — light-neutral for material color tinting!)
    linen_folder = DROPBOX / "polyhaven" / "textures" / "rough_linen"
    if linen_folder.exists():
        diff = find_map(linen_folder, ("_diff_", "_col_"))
        nor = find_map(linen_folder, ("_nor_gl_", "_normal"))
        rgh = find_map(linen_folder, ("_rough_",))
        if diff:
            export_jpg(diff, PROP_TEX_OUT / "linen.jpg", 512, 85, desaturate=0.20, brightness=1.32, contrast=1.12)
            manifest["textures"]["linen"] = "assets/textures/props/linen.jpg"
        if nor:
            export_jpg(nor, PROP_TEX_OUT / "linen_n.jpg", 512, 84)
            manifest["textures"]["linen_n"] = "assets/textures/props/linen_n.jpg"
        if rgh:
            export_jpg(rgh, PROP_TEX_OUT / "linen_r.jpg", 512, 82)
            manifest["textures"]["linen_r"] = "assets/textures/props/linen_r.jpg"
        record_import(imported, "ph_tex_rough_linen", "assets/textures/props/linen.jpg", "Camp Tent & Banner Woven Linen PBR")
        print(f"  Cloth PBR <- polyhaven/rough_linen (diff={bool(diff)}, nor={bool(nor)}, rough={bool(rgh)})")

    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    IMPORTED_PATH.write_text(json.dumps({"imported": imported}, indent=2) + "\n", encoding="utf-8")

    # Sync imported flags into catalog_data.json immediately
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
    print("DONE Step 3: PBR textures & Sky HDRI imported and catalog updated!")


if __name__ == "__main__":
    main()
