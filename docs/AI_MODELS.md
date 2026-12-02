# Free Hugging Face models for Veilspire (checked 2026-09-25)

All of these run as free **ZeroGPU Spaces** (quota per account per day). The ones marked ✅ are wired into `tools/generate_assets.py`.

| Need | Model / Space | Status | Notes |
|---|---|---|---|
| Mob & character concept art | `black-forest-labs/FLUX.1-schnell` | ✅ | ~5 s per image, very cheap on quota, excellent quality |
| Higher-end images | `Qwen/Qwen-Image` (Qwen-Image-2.1), `krea/Krea-2`, `black-forest-labs/FLUX.2-klein-9B` | alt | Currently the top trending text-to-image models, and heavier on quota |
| Image → 3D mob models | `microsoft/TRELLIS.2` | ✅ primary | Best free image-to-3D, with textured GLB output |
| Image → 3D (fallback) | `tencent/Hunyuan3D-2.1`, `tencent/Hunyuan3D-2` | ✅ fallback | PBR textures, good for bosses |
| Image → 3D (fast) | `stabilityai/stable-fast-3d` | ✅ fallback | Seconds per model, lower detail |
| Video cinematics (closest free model to Seedance 2) | `Lightricks/ltx-video-distilled` (LTX-2.x) | ✅ | Stratum intro flyovers. LTX-2.5 weights are the most-liked open video model |
| Video (quality) | Wan 2.2 (`Wan-AI/Wan2.2-I2V-A14B`), MiniMax-H3 open weights | alt | Needs a big GPU or a community Space. Best for trailers |
| Music / ambience | `stabilityai/stable-audio-3` | ✅ | 60 s biome loops |
| Voice (NPCs, later) | `Qwen/Qwen3-TTS` | later | For when NPCs get dialogue |
| 3D world scenes | `tencent/HunyuanWorld-Mirror` | later | Could turn concept art into explorable scene geometry |

**Seedance 2 comparison:** no free model fully matches it yet. LTX-2.5 and Wan 2.2 are the closest open options, and LTX is the one with a free Space that has a working API.

## Using it
```bash
hf auth login
python tools/generate_assets.py --stage concepts
python tools/generate_assets.py --stage models --floors 1
python tools/generate_assets.py --stage skies
python tools/generate_assets.py --stage videos --floors 1
python tools/generate_assets.py --stage music
```
The script resumes where it left off and stops cleanly when the daily quota is used up. A free account gets a few minutes of GPU per day, which is roughly 2–4 TRELLIS models. HF PRO gives about 8× that.
