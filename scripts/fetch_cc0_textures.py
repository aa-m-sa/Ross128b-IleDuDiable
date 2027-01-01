#!/usr/bin/env python3
"""
Downloads curated CC0 1K PBR texture packs from ambientCG and Poly Haven
into `public/textures/cc0/` for the Île du Diable Orbit 3D exterior view.
"""

from __future__ import annotations

import io
import json
import os
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "resources" / "textures_cc0"
UA = "IleDuDiableStationMap/1.0 (https://github.com/ile-du-diable; CC0 texture fetch)"


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=45) as resp:
        return resp.read()


def download_ambientcg(asset_id: str, dest_name: str) -> list[str]:
    url = f"https://ambientcg.com/get?file={asset_id}_1K-JPG.zip"
    print(f"[ambientCG] Downloading {asset_id} (1K-JPG)...")
    data = fetch_bytes(url)
    dest = OUT_DIR / dest_name
    dest.mkdir(parents=True, exist_ok=True)
    saved: list[str] = []
    wanted_suffixes = (
        "_Color.jpg",
        "_NormalGL.jpg",
        "_Roughness.jpg",
        "_Metalness.jpg",
        "_AmbientOcclusion.jpg",
    )
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        for member in zf.namelist():
            base = os.path.basename(member)
            for suf in wanted_suffixes:
                if base.endswith(suf):
                    short = suf.lstrip("_").lower()
                    out_path = dest / short
                    out_path.write_bytes(zf.read(member))
                    saved.append(f"{dest_name}/{short} ({out_path.stat().st_size // 1024} KB)")
    return saved


def download_polyhaven(asset_id: str, dest_name: str) -> list[str]:
    print(f"[Poly Haven] Querying {asset_id} (1k JPG)...")
    meta = json.loads(fetch_bytes(f"https://api.polyhaven.com/files/{asset_id}").decode("utf-8"))
    dest = OUT_DIR / dest_name
    dest.mkdir(parents=True, exist_ok=True)
    saved: list[str] = []

    map_keys = [
        ("Diffuse", "color.jpg"),
        ("nor_gl", "normalgl.jpg"),
        ("Rough", "roughness.jpg"),
        ("AO", "ambientocclusion.jpg"),
    ]
    for api_key, out_name in map_keys:
        entry = meta.get(api_key, {}).get("1k", {}).get("jpg")
        if not entry or "url" not in entry:
            continue
        raw = fetch_bytes(entry["url"])
        out_path = dest / out_name
        out_path.write_bytes(raw)
        saved.append(f"{dest_name}/{out_name} ({len(raw) // 1024} KB)")
    return saved


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    all_saved: list[str] = []

    ambient_assets = [
        ("MetalPlates006", "metal_plates"),
        ("SolarPanel002", "solar_panel"),
        ("Metal032", "brushed_metal"),
    ]
    for asset_id, folder in ambient_assets:
        try:
            all_saved.extend(download_ambientcg(asset_id, folder))
        except Exception as exc:
            print(f"  WARN: {asset_id} failed: {exc}")

    try:
        all_saved.extend(download_polyhaven("metal_plate_02", "industrial_plate"))
    except Exception as exc:
        print(f"  WARN: Poly Haven metal_plate_02 failed: {exc}")

    attr = """# CC0 PBR Texture Attribution

All base PBR textures in this folder are Public Domain (**CC0 1.0**):

- `metal_plates/` — **MetalPlates006 (1K-JPG)** from [ambientCG](https://ambientcg.com/view?id=MetalPlates006) (CC0)
- `solar_panel/` — **SolarPanel002 (1K-JPG)** from [ambientCG](https://ambientcg.com/view?id=SolarPanel002) (CC0)
- `brushed_metal/` — **Metal032 (1K-JPG)** from [ambientCG](https://ambientcg.com/view?id=Metal032) (CC0)
- `industrial_plate/` — **metal_plate_02 (1k JPG)** from [Poly Haven](https://polyhaven.com/a/metal_plate_02) (CC0)
"""
    (OUT_DIR / "ATTRIBUTION.md").write_text(attr, encoding="utf-8")

    print("\nDownloaded files:")
    for item in all_saved:
        print(f"  - {item}")
    if not all_saved:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
