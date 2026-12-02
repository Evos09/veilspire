"""
Veilspire Reusable Asset Catalog Scanner & Thumbnail Generator.
Scans C:/Users/HP/Desktop/AAA/dropbox recursively (READ-ONLY — never modifies or deletes source files),
indexes every Poly Haven, ambientCG, Kenney, Quaternius, and Sketchfab asset, detects duplicates & issues,
extracts/generates crisp thumbnails into public/catalog_thumbs/, and writes public/catalog_data.json
for the visual catalog browser at http://localhost:5176/catalog.html.

Re-run anytime (e.g. when the remaining 469 Sketchfab models finish downloading):
    python tools/catalog/scan_dropbox.py
"""
import concurrent.futures
import io
import json
import math
import os
import re
import struct
import time
import zipfile
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
DROPBOX = ROOT / "dropbox"
THUMBS = ROOT / "public" / "catalog_thumbs"
OUT_JSON = ROOT / "public" / "catalog_data.json"
IMPORTED_JSON = ROOT / "tools" / "catalog" / "imported.json"
THUMBS.mkdir(parents=True, exist_ok=True)

THUMB_SIZE = (192, 192)
MAX_WORKERS = min(12, (os.cpu_count() or 4) * 2)

# Keyword-based categorization tailored for open-world environment art
CAT_RULES = [
    ("trees", r"\b(tree|pine|birch|oak|maple|spruce|cedar|willow|palm|sakura|cherry|bonsai|bamboo|stump|trunk|bark|woodland|forest|cypress|fir)\b"),
    ("bushes", r"\b(bush|shrub|hedge|fern|bramble|aucuba|foliage|ivy|vine|moss|lichen|thicket|underbrush)\b"),
    ("grass", r"\b(grass|reed|cattail|turf|lawn|meadow|clover|wheat|rice|hay|straw|thatch)\b"),
    ("flowers", r"\b(flower|blossom|petal|rose|lily|lotus|tulip|daisy|plant|pot_plant|herb|mushroom|fungi|toadstool)\b"),
    ("rocks", r"\b(rock|boulder|stone|cliff|crag|pebble|gravel|cobble|slate|granite|marble|basalt|limestone|sandstone|slate|rubble|quarry|lava)\b"),
    ("mountains", r"\b(mountain|terrain|heightmap|hill|canyon|valley|peak|ridge|volcano|snow|glacier|ice|frost|dune|desert|sand)\b"),
    ("water", r"\b(water|river|lake|ocean|sea|pond|waterfall|stream|foam|wet|puddle|coral|shell|driftwood|boat|ship|dock|pier)\b"),
    ("ruins", r"\b(ruin|ancient|temple|shrine|torii|pagoda|statue|buddha|bodhisattva|nio|zuishin|jizo|pillar|column|arch|monument|tomb|grave|relic|castle|fort)\b"),
    ("buildings", r"\b(house|building|roof|tile|kawara|wall|plaster|stucco|brick|wood_plank|planks|beam|door|window|shoji|bridge|fence|gate|barn|tower|village|town|city|medieval|japanese|dungeon|road|asphalt|concrete|paving|floor|parq|timber|log)\b"),
    ("furniture", r"\b(chair|table|bench|bed|desk|cabinet|shelf|stool|sofa|couch|lamp|lantern|chandelier|candle|mirror|rug|carpet|curtain|tatami|futon|chest|crate|barrel|bucket|pot|vase|bowl|cup|plate|jar|jug|amphora|basket|sack)\b"),
    ("weapons", r"\b(sword|katana|spear|bow|arrow|axe|shield|dagger|knife|blade|weapon|gun|armor|helmet|kabuto)\b"),
    ("characters", r"\b(character|human|man|woman|samurai|knight|monster|enemy|animal|bird|fish|horse|wolf|bear|deer|fox|dragon|creature|skeleton|goblin|dinosaur|newt|snapper|cucumber)\b"),
    ("props", r"\b(prop|cart|wagon|wheel|tool|hammer|anvil|forge|campfire|fire|torch|sign|banner|flag|rope|chain|book|scroll|bottle|coin|food|bread|fruit|apple|meat|camp|tent|well|bell|gong|drum|wood|metal|iron|brass|gold|copper|rust|fabric|cloth|leather)\b"),
]


def classify(name: str, source: str, kind: str) -> str:
    if kind == "hdri":
        return "hdris"
    s = re.sub(r"[_\-\./\\]+", " ", name.lower())
    for cat, pat in CAT_RULES:
        if re.search(pat, s):
            return cat
    if kind in ("texture", "decal", "atlas", "substance"):
        return "textures"
    if kind == "terrain":
        return "terrain"
    return "props" if kind in ("model", "pack") else "materials"


def norm_key(name: str) -> str:
    s = re.sub(r"_[0-9a-f]{8}$", "", name.lower())
    s = re.sub(r"(_\d+k.*|-jpg.*|-png.*|_1k|_2k|_4k|\d+)$", "", s)
    s = re.sub(r"[^a-z0-9]+", "", s)
    return s


def save_thumb_img(img: Image.Image, out_path: Path) -> bool:
    try:
        img = img.convert("RGB")
        img.thumbnail(THUMB_SIZE, Image.Resampling.LANCZOS)
        # Center-crop or letterbox cleanly to square for consistent grid aesthetics
        bg = Image.new("RGB", img.size)
        bg.paste(img)
        bg.save(out_path, "JPEG", quality=82, optimize=True)
        return True
    except Exception:
        return False


def make_hdr_thumb(hdr_path: Path, out_path: Path) -> tuple[bool, list[int] | None]:
    """Fast Radiance RGBE .hdr reader -> tone-mapped equirectangular JPEG thumbnail."""
    try:
        with open(hdr_path, "rb") as f:
            header_lines = []
            while True:
                line = f.readline()
                if not line:
                    return False, None
                header_lines.append(line)
                if line in (b"\n", b"\r\n"):
                    break
            res_line = f.readline().decode("ascii", errors="ignore").strip()
            m = re.search(r"-Y\s+(\d+)\s+\+X\s+(\d+)", res_line)
            if not m:
                return False, None
            h, w = int(m.group(1)), int(m.group(2))
            if out_path.exists():
                return True, [w, h]
            # Decode RLE scanlines (sample every 8th row for super-fast 1000-HDRI thumbnailing!)
            step = max(1, h // 96)
            rows = []
            for y in range(h):
                b = f.read(4)
                if len(b) < 4:
                    break
                if b[0] == 2 and b[1] == 2 and ((b[2] << 8) | b[3]) == w:
                    scan = bytearray(w * 4)
                    for ch in range(4):
                        x = 0
                        while x < w:
                            cnt = f.read(1)
                            if not cnt:
                                break
                            c = cnt[0]
                            if c > 128:
                                run = c - 128
                                val = f.read(1)[0]
                                scan[ch * w + x : ch * w + x + run] = bytes([val]) * run
                                x += run
                            else:
                                data = f.read(c)
                                scan[ch * w + x : ch * w + x + c] = data
                                x += c
                    if y % step == 0:
                        arr = np.frombuffer(scan, dtype=np.uint8).reshape(4, w)
                        rows.append(arr[:, :: max(1, w // 192)])
                else:
                    # Uncompressed fallback
                    rest = f.read((w - 1) * 4)
                    if y % step == 0:
                        raw = np.frombuffer(b + rest, dtype=np.uint8).reshape(w, 4).T
                        rows.append(raw[:, :: max(1, w // 192)])
            if not rows:
                return False, [w, h]
            rgbe = np.stack(rows, axis=1)  # (4, H', W')
            exp = rgbe[3].astype(np.float32)
            scale = np.where(exp > 0, np.ldexp(1.0, (exp - 136).astype(np.int32)), 0.0)
            rgb = rgbe[:3].astype(np.float32) * scale[None, :, :]
            rgb = np.transpose(rgb, (1, 2, 0))
            # Auto-exposure ACES-ish Reinhard + gamma 2.2
            med = float(np.percentile(rgb, 65)) + 1e-4
            rgb = rgb * (0.45 / med)
            rgb = rgb / (1.0 + rgb)
            rgb = np.power(np.clip(rgb, 0.0, 1.0), 1.0 / 2.2)
            im = Image.fromarray((rgb * 255).astype(np.uint8), "RGB")
            im = im.resize((192, 96), Image.Resampling.LANCZOS)
            im.save(out_path, "JPEG", quality=82, optimize=True)
            return True, [w, h]
    except Exception:
        return False, None


def inspect_glb_header(glb_path: Path) -> tuple[dict, bytes | None]:
    """Read GLB JSON chunk (mesh/tri stats) and extract first embedded base-color image bytes if present."""
    stats = {}
    img_bytes = None
    try:
        with open(glb_path, "rb") as f:
            magic, ver, total_len = struct.unpack("<III", f.read(12))
            if magic != 0x46546C67:  # 'glTF'
                return {"broken": "Invalid GLB magic"}, None
            c_len, c_type = struct.unpack("<II", f.read(8))
            if c_type != 0x4E4F534A:  # 'JSON'
                return {"broken": "Missing JSON chunk"}, None
            j = json.loads(f.read(c_len).decode("utf-8", errors="ignore"))
            bin_start = 12 + 8 + c_len
            bin_data = None
            if bin_start + 8 <= total_len:
                b_len, b_type = struct.unpack("<II", f.read(8))
                if b_type == 0x004E4942:  # 'BIN\0'
                    bin_data = f.read(min(b_len, 16 * 1024 * 1024))  # cap read for fast preview
            meshes = j.get("meshes", [])
            accessors = j.get("accessors", [])
            tris = 0
            verts = 0
            for m in meshes:
                for p in m.get("primitives", []):
                    if "indices" in p and p["indices"] < len(accessors):
                        tris += accessors[p["indices"]].get("count", 0) // 3
                    pos_i = p.get("attributes", {}).get("POSITION")
                    if pos_i is not None and pos_i < len(accessors):
                        verts += accessors[pos_i].get("count", 0)
            stats = {"meshes": len(meshes), "verts": verts, "tris": tris, "materials": len(j.get("materials", []))}
            # Grab embedded texture preview if available
            images = j.get("images", [])
            bvs = j.get("bufferViews", [])
            if bin_data and images:
                # Prefer baseColorTexture of first material
                img_idx = 0
                for mat in j.get("materials", []):
                    pbr = mat.get("pbrMetallicRoughness", {})
                    if "baseColorTexture" in pbr:
                        ti = pbr["baseColorTexture"]["index"]
                        texs = j.get("textures", [])
                        if ti < len(texs) and "source" in texs[ti]:
                            img_idx = texs[ti]["source"]
                            break
                if img_idx < len(images):
                    bv_i = images[img_idx].get("bufferView")
                    if bv_i is not None and bv_i < len(bvs):
                        bv = bvs[bv_i]
                        off = bv.get("byteOffset", 0)
                        ln = bv.get("byteLength", 0)
                        if off + ln <= len(bin_data):
                            img_bytes = bin_data[off : off + ln]
    except Exception as e:
        stats = {"broken": str(e)}
    return stats, img_bytes


def inspect_gltf_json(gltf_path: Path) -> tuple[dict, list[str]]:
    issues = []
    stats = {}
    try:
        j = json.loads(gltf_path.read_text(encoding="utf-8", errors="ignore"))
        meshes = j.get("meshes", [])
        accessors = j.get("accessors", [])
        tris = 0
        verts = 0
        for m in meshes:
            for p in m.get("primitives", []):
                if "indices" in p and p["indices"] < len(accessors):
                    tris += accessors[p["indices"]].get("count", 0) // 3
                pos_i = p.get("attributes", {}).get("POSITION")
                if pos_i is not None and pos_i < len(accessors):
                    verts += accessors[pos_i].get("count", 0)
        stats = {"meshes": len(meshes), "verts": verts, "tris": tris, "materials": len(j.get("materials", []))}
        for buf in j.get("buffers", []):
            uri = buf.get("uri", "")
            if uri and not uri.startswith("data:") and not (gltf_path.parent / uri).exists():
                issues.append(f"Missing buffer: {uri}")
        for im in j.get("images", []):
            uri = im.get("uri", "")
            if uri and not uri.startswith("data:") and not (gltf_path.parent / uri).exists():
                issues.append(f"Missing texture: {uri}")
    except Exception as e:
        issues.append(f"Corrupt glTF: {e}")
    return stats, issues


def scan_polyhaven_hdris() -> list[dict]:
    base = DROPBOX / "polyhaven" / "hdris"
    if not base.exists():
        return []
    items = []
    for d in sorted(base.iterdir()):
        if not d.is_dir():
            continue
        hdrs = list(d.glob("*.hdr")) + list(d.glob("*.exr"))
        if not hdrs:
            items.append({
                "id": f"ph_hdri_{d.name}", "name": d.name.replace("_", " ").title(),
                "source": "polyhaven", "type": "hdri", "category": "hdris",
                "path": str(d.relative_to(DROPBOX)).replace("\\", "/"),
                "format": "missing", "size": 0, "issues": ["Empty HDRI folder"],
            })
            continue
        f = hdrs[0]
        sz = f.stat().st_size
        items.append({
            "id": f"ph_hdri_{d.name}", "name": d.name.replace("_", " ").title(),
            "source": "polyhaven", "type": "hdri", "category": "hdris",
            "path": str(f.relative_to(DROPBOX)).replace("\\", "/"),
            "format": f.suffix.lstrip(".").lower(), "size": sz,
            "issues": ["Empty file"] if sz < 100 else [],
            "_src": f,
        })
    return items


def scan_polyhaven_textures() -> list[dict]:
    base = DROPBOX / "polyhaven" / "textures"
    if not base.exists():
        return []
    items = []
    for d in sorted(base.iterdir()):
        if not d.is_dir():
            continue
        files = [f for f in d.iterdir() if f.is_file()]
        total_sz = sum(f.stat().st_size for f in files)
        maps = {}
        diff_file = None
        for f in files:
            nm = f.name.lower()
            if "_diff_" in nm or "_col_" in nm or "_albedo" in nm:
                maps["albedo"] = f.name
                diff_file = f
            elif "_nor_" in nm or "_normal" in nm:
                maps["normal"] = f.name
            elif "_rough_" in nm:
                maps["roughness"] = f.name
            elif "_ao_" in nm:
                maps["ao"] = f.name
            elif "_arm_" in nm:
                maps["arm"] = f.name
            elif "_disp_" in nm:
                maps["displacement"] = f.name
        issues = []
        if not diff_file:
            issues.append("No albedo/diffuse map found")
        if "normal" not in maps:
            issues.append("No normal map")
        items.append({
            "id": f"ph_tex_{d.name}", "name": d.name.replace("_", " ").title(),
            "source": "polyhaven", "type": "texture", "category": classify(d.name, "polyhaven", "texture"),
            "path": str(d.relative_to(DROPBOX)).replace("\\", "/"),
            "format": "jpg/pbr", "size": total_sz, "maps": list(maps.keys()),
            "issues": issues, "_thumb_img": diff_file,
        })
    return items


def scan_polyhaven_models() -> list[dict]:
    base = DROPBOX / "polyhaven" / "models"
    if not base.exists():
        return []
    items = []
    for d in sorted(base.iterdir()):
        if not d.is_dir():
            continue
        gltfs = list(d.glob("*.gltf")) + list(d.glob("*.glb"))
        total_sz = sum(f.stat().st_size for f in d.rglob("*") if f.is_file())
        tex_dir = d / "textures"
        thumb_img = None
        if tex_dir.exists():
            diffs = [f for f in tex_dir.iterdir() if f.is_file() and ("diff" in f.name.lower() or "col" in f.name.lower())]
            if diffs:
                thumb_img = diffs[0]
            else:
                imgs = [f for f in tex_dir.iterdir() if f.suffix.lower() in (".jpg", ".jpeg", ".png")]
                if imgs:
                    thumb_img = imgs[0]
        if not gltfs:
            items.append({
                "id": f"ph_mod_{d.name}", "name": d.name.replace("_", " ").title(),
                "source": "polyhaven", "type": "model", "category": classify(d.name, "polyhaven", "model"),
                "path": str(d.relative_to(DROPBOX)).replace("\\", "/"),
                "format": "missing", "size": total_sz, "issues": ["No glTF/GLB file in folder"],
            })
            continue
        f = gltfs[0]
        stats, issues = inspect_gltf_json(f) if f.suffix.lower() == ".gltf" else (inspect_glb_header(f)[0], [])
        if "broken" in stats:
            issues.append(stats["broken"])
        items.append({
            "id": f"ph_mod_{d.name}", "name": d.name.replace("_", " ").title(),
            "source": "polyhaven", "type": "model", "category": classify(d.name, "polyhaven", "model"),
            "path": str(f.relative_to(DROPBOX)).replace("\\", "/"),
            "format": f.suffix.lstrip(".").lower(), "size": total_sz, "stats": stats,
            "issues": issues, "_thumb_img": thumb_img, "_model_path": f,
        })
    return items


def scan_ambientcg() -> list[dict]:
    base = DROPBOX / "ambientcg"
    if not base.exists():
        return []
    kind_map = {
        "Material": "texture", "PlainTexture": "texture", "Atlas": "atlas", "Decal": "decal",
        "Terrain": "terrain", "HDRI": "hdri", "HDRIElement": "hdri", "3DModel": "model",
        "Brush": "brush", "Substance": "substance",
    }
    items = []
    for sub in sorted(base.iterdir()):
        if not sub.is_dir():
            continue
        kind = kind_map.get(sub.name, "texture")
        for f in sorted(sub.iterdir()):
            if not f.is_file():
                continue
            stem = f.stem
            clean = re.sub(r"_(1K|2K|4K).*$", "", stem, flags=re.I)
            sz = f.stat().st_size
            items.append({
                "id": f"acg_{sub.name.lower()}_{clean}", "name": re.sub(r"([a-z])([A-Z0-9])", r"\1 \2", clean),
                "source": "ambientcg", "type": kind, "category": classify(clean, "ambientcg", kind),
                "path": str(f.relative_to(DROPBOX)).replace("\\", "/"),
                "format": f.suffix.lstrip(".").lower(), "size": sz,
                "issues": ["Empty archive"] if sz < 100 else [], "_zip": f if f.suffix.lower() == ".zip" else None,
            })
    return items


def scan_zips(source: str) -> list[dict]:
    base = DROPBOX / source
    if not base.exists():
        return []
    items = []
    for f in sorted(base.rglob("*.zip")):
        pack_name = f.parent.name if f.parent != base else f.stem
        nice = re.sub(r"^(kenney_|quaternius__)", "", pack_name).replace("-", " ").replace("_", " ").strip().title()
        sz = f.stat().st_size
        items.append({
            "id": f"{source}_{re.sub(r'[^a-z0-9]+', '_', pack_name.lower())}_{f.stem[:12].lower()}",
            "name": nice, "source": source, "type": "pack",
            "category": classify(nice + " " + f.stem, source, "pack"),
            "path": str(f.relative_to(DROPBOX)).replace("\\", "/"),
            "format": "zip", "size": sz,
            "issues": ["Empty archive"] if sz < 100 else [], "_zip": f,
        })
    return items


def scan_sketchfab() -> list[dict]:
    base = DROPBOX / "sketchfab"
    if not base.exists():
        return []
    items = []
    for f in sorted(base.iterdir()):
        if not f.is_file() or f.suffix.lower() not in (".glb", ".gltf", ".fbx", ".obj"):
            continue
        sz = f.stat().st_size
        clean = re.sub(r"_[0-9a-f]{8}$", "", f.stem).replace("_", " ").strip()
        items.append({
            "id": f"sf_{re.sub(r'[^a-z0-9]+', '_', f.stem.lower())[:48]}",
            "name": clean, "source": "sketchfab", "type": "model",
            "category": classify(clean, "sketchfab", "model"),
            "path": str(f.relative_to(DROPBOX)).replace("\\", "/"),
            "format": f.suffix.lstrip(".").lower(), "size": sz,
            "issues": ["Empty model file"] if sz < 256 else [], "_glb": f if f.suffix.lower() == ".glb" else None,
        })
    return items


def process_asset(item: dict) -> dict:
    """Generate thumbnail + inspect metadata (runs in worker threads)."""
    thumb_file = THUMBS / f"{item['id']}.jpg"
    has_thumb = thumb_file.exists()

    if item["source"] == "polyhaven" and item["type"] == "hdri" and "_src" in item:
        ok, dims = make_hdr_thumb(item["_src"], thumb_file)
        if dims:
            item["dims"] = dims
        has_thumb = ok
    elif "_thumb_img" in item and item["_thumb_img"] is not None:
        if not has_thumb:
            try:
                with Image.open(item["_thumb_img"]) as im:
                    item["dims"] = [im.width, im.height]
                    has_thumb = save_thumb_img(im, thumb_file)
            except Exception as e:
                item["issues"].append(f"Thumb read failed: {e}")
        else:
            try:
                with Image.open(item["_thumb_img"]) as im:
                    item["dims"] = [im.width, im.height]
            except Exception:
                pass
    elif "_zip" in item and item["_zip"] is not None:
        zp = item["_zip"]
        try:
            with zipfile.ZipFile(zp, "r") as z:
                names = z.namelist()
                item["fileCount"] = len(names)
                exts = sorted({Path(n).suffix.lower().lstrip(".") for n in names if "." in Path(n).name})[:6]
                item["contents"] = exts
                # Detect PBR maps inside ambientCG zips
                if item["source"] == "ambientcg":
                    maps = []
                    for tag, label in (("_color", "albedo"), ("_normalgl", "normal"), ("_roughness", "roughness"), ("_ambientocclusion", "ao"), ("_displacement", "displacement"), ("_metalness", "metalness")):
                        if any(tag in n.lower() for n in names):
                            maps.append(label)
                    if maps:
                        item["maps"] = maps
                if not has_thumb:
                    # Pick best preview image inside zip (Color/Preview/Sample/first jpg or png)
                    img_cands = [n for n in names if Path(n).suffix.lower() in (".jpg", ".jpeg", ".png") and "__macosx" not in n.lower()]
                    pick = None
                    for prio in ("preview", "sample", "_color", "albedo", "diff", "colormap"):
                        for n in img_cands:
                            if prio in n.lower():
                                pick = n
                                break
                        if pick:
                            break
                    if not pick and img_cands:
                        pick = img_cands[0]
                    if pick:
                        raw = z.read(pick)
                        with Image.open(io.BytesIO(raw)) as im:
                            item["dims"] = [im.width, im.height]
                            has_thumb = save_thumb_img(im, thumb_file)
        except Exception as e:
            item["issues"].append(f"Corrupt ZIP: {e}")
    elif "_glb" in item and item["_glb"] is not None:
        stats, img_bytes = inspect_glb_header(item["_glb"])
        if "broken" in stats:
            item["issues"].append(stats["broken"])
        else:
            item["stats"] = stats
        if not has_thumb and img_bytes:
            try:
                with Image.open(io.BytesIO(img_bytes)) as im:
                    has_thumb = save_thumb_img(im, thumb_file)
            except Exception:
                pass

    # Strip internal path objects before JSON serialization
    for k in list(item.keys()):
        if k.startswith("_"):
            del item[k]
    if has_thumb:
        item["thumb"] = f"catalog_thumbs/{item['id']}.jpg"
    return item


def main():
    t0 = time.time()
    print(f"Scanning asset library at {DROPBOX} ...")
    raw = (
        scan_polyhaven_hdris()
        + scan_polyhaven_textures()
        + scan_polyhaven_models()
        + scan_ambientcg()
        + scan_zips("quaternius")
        + scan_zips("kenney")
        + scan_sketchfab()
    )
    print(f"Discovered {len(raw)} assets across 5 sources. Generating thumbnails & metadata...")

    # Load imported tracking file
    imported = {}
    if IMPORTED_JSON.exists():
        try:
            imported = json.loads(IMPORTED_JSON.read_text(encoding="utf-8")).get("imported", {})
        except Exception:
            imported = {}

    done = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
        for i, item in enumerate(ex.map(process_asset, raw), 1):
            done.append(item)
            if i % 500 == 0 or i == len(raw):
                print(f"  processed {i}/{len(raw)} ({time.time() - t0:.1f}s)")

    # Duplicate detection by normalized name + type
    by_norm = defaultdict(list)
    for it in done:
        k = (it["type"], norm_key(it["name"]))
        if len(k[1]) >= 4:
            by_norm[k].append(it)
    dup_count = 0
    for k, grp in by_norm.items():
        if len(grp) > 1:
            for it in grp:
                it["duplicateOf"] = [o["id"] for o in grp if o["id"] != it["id"]][:5]
                dup_count += 1

    # Mark imported status
    imp_count = 0
    for it in done:
        if it["id"] in imported or it["path"] in imported:
            it["imported"] = imported.get(it["id"]) or imported.get(it["path"])
            imp_count += 1

    # Summary stats
    by_src = defaultdict(int)
    by_cat = defaultdict(int)
    by_type = defaultdict(int)
    thumbs_ok = 0
    issues_n = 0
    total_bytes = 0
    for it in done:
        by_src[it["source"]] += 1
        by_cat[it["category"]] += 1
        by_type[it["type"]] += 1
        total_bytes += it.get("size", 0)
        if it.get("thumb"):
            thumbs_ok += 1
        if it.get("issues"):
            issues_n += 1

    payload = {
        "generatedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "root": str(DROPBOX),
        "summary": {
            "total": len(done),
            "thumbnails": thumbs_ok,
            "imported": imp_count,
            "duplicates": dup_count,
            "issues": issues_n,
            "totalGB": round(total_bytes / (1024 ** 3), 2),
            "bySource": dict(sorted(by_src.items())),
            "byCategory": dict(sorted(by_cat.items(), key=lambda kv: -kv[1])),
            "byType": dict(sorted(by_type.items(), key=lambda kv: -kv[1])),
        },
        "assets": done,
    }
    OUT_JSON.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"DONE in {time.time() - t0:.1f}s! {len(done)} assets indexed, {thumbs_ok} thumbnails ready, {dup_count} duplicates flagged, {issues_n} issues found.")
    print(f"Catalog written to {OUT_JSON}")


if __name__ == "__main__":
    main()
