"""Quick CLI query helper for public/catalog_data.json."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = json.loads((ROOT / "public" / "catalog_data.json").read_text(encoding="utf-8"))
A = DATA["assets"]

print("SUMMARY:", json.dumps(DATA["summary"], indent=2))


def find(src, tp, pat, limit=18):
    res = [
        a for a in A
        if (not src or a["source"] == src)
        and (not tp or a["type"] == tp)
        and re.search(pat, a["name"] + " " + a["path"], re.I)
        and not a.get("issues")
    ]
    print(f"\n--- {src} {tp} /{pat}/ ({len(res)} total) ---")
    for x in res[:limit]:
        st = x.get("stats", {})
        print(f"  {x['id']} | {x['name']} | maps={x.get('maps')} tris={st.get('tris')} | {x['path']}")


find("polyhaven", "hdri", r"(meadow|golden|afternoon|mountain|hill|valley|sunset|sunflowers|kloofendal|kiara|syferfontein)", 16)
find("polyhaven", "texture", r"(plaster|stucco)", 10)
find("polyhaven", "texture", r"(wood_plank|weathered_plank|dark_wood|wooden_plank|timber)", 12)
find("polyhaven", "texture", r"(roof|tile|slate)", 12)
find("polyhaven", "texture", r"(cobble|stone_wall|castle_wall|rock_wall|cliff|rock_face)", 14)
find("polyhaven", "texture", r"(bark|thatch|forest_ground|mossy|dirt|mud_forest|grass)", 14)
find("polyhaven", "model", r"(rock|boulder|moss|fern|shrub|bush|tree|stump|log|barrel|crate|lantern|cart|pot|jar|vase|well|bench|fence|ruin|pillar|statue|campfire|bucket|sack)", 45)
find("sketchfab", "model", r"(fern|tree|pine|rock|stone|lantern|shrine|torii|temple|statue|guardian|nio|zuishin|bamboo|aucuba|moss|bridge|house|gate|well|barrel|crate|bonsai|flower|grass|bush|plant)", 45)
