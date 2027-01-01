#!/usr/bin/env python3
"""
High-contrast Procedural + CC0-blended PBR texture generator for Île du Diable (Rev. 4 Synthesis).
Blends real CC0 metal weathering maps from `resources/textures_cc0/` with crisp hard-SF
hull plating, recessed bulkhead seams, AO crevices, specular-varied radiator panels,
realistic dull-copper 350°C Loop 3 thermal fins, and procedural planet backup maps.
"""

from __future__ import annotations

from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CC0_DIR = ROOT / "resources" / "textures_cc0"
OUT_DIR = ROOT / "public" / "textures" / "station"


def load_img(path: Path, size: tuple[int, int], mode: str = "RGB") -> np.ndarray:
    img = Image.open(path).convert(mode).resize(size, Image.BILINEAR)
    return np.asarray(img, dtype=np.float32) / 255.0


def save_rgb(arr: np.ndarray, path: Path, quality: int = 88) -> None:
    clamped = np.clip(arr * 255.0, 0, 255).astype(np.uint8)
    Image.fromarray(clamped, mode="RGB").save(path, quality=quality, optimize=True)


def save_gray(arr: np.ndarray, path: Path, quality: int = 86) -> None:
    clamped = np.clip(arr * 255.0, 0, 255).astype(np.uint8)
    Image.fromarray(clamped, mode="L").save(path, quality=quality, optimize=True)


def height_to_normal(height: np.ndarray, strength: float = 4.5) -> np.ndarray:
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -dx
    ny = dy
    nz = np.ones_like(height)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-8
    out = np.stack([nx / norm * 0.5 + 0.5, ny / norm * 0.5 + 0.5, nz / norm * 0.5 + 0.5], axis=-1)
    return np.clip(out, 0.0, 1.0)


def blend_normals(base_n: np.ndarray, detail_n: np.ndarray, detail_weight: float = 0.85) -> np.ndarray:
    b = base_n * 2.0 - 1.0
    d = detail_n * 2.0 - 1.0
    nx = b[..., 0] + d[..., 0] * detail_weight
    ny = b[..., 1] + d[..., 1] * detail_weight
    nz = b[..., 2] * np.maximum(0.2, d[..., 2])
    length = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-8
    return np.clip(np.stack([nx / length, ny / length, nz / length], axis=-1) * 0.5 + 0.5, 0.0, 1.0)


def generate_ring_hull(size: int = 1024) -> None:
    """High-contrast weathered titanium 4.5 t/m² armor hull with deep AO seams, grilles & window strips."""
    brushed = load_img(CC0_DIR / "brushed_metal" / "color.jpg", (size, size), "L")
    brushed_r = load_img(CC0_DIR / "brushed_metal" / "roughness.jpg", (size, size), "L")
    brushed_n = load_img(CC0_DIR / "brushed_metal" / "normalgl.jpg", (size, size), "RGB")
    ind_c = load_img(CC0_DIR / "industrial_plate" / "color.jpg", (size, size), "RGB")
    ind_r = load_img(CC0_DIR / "industrial_plate" / "roughness.jpg", (size, size), "L")
    ind_ao = load_img(CC0_DIR / "industrial_plate" / "ambientocclusion.jpg", (size, size), "L")

    ind_lum = ind_c[..., 0] * 0.3 + ind_c[..., 1] * 0.59 + ind_c[..., 2] * 0.11
    weather = np.clip((0.62 * ind_lum + 0.38 * brushed - 0.34) * 0.95 + 0.62, 0.25, 0.86)
    weather *= 0.72 + 0.28 * ind_ao

    rng = np.random.default_rng(42)
    height = np.full((size, size), 0.74, dtype=np.float32)
    tone = np.ones((size, size), dtype=np.float32)
    rough_mod = np.zeros((size, size), dtype=np.float32)
    emissive = np.zeros((size, size, 3), dtype=np.float32)

    cols, rows = 8, 12
    cw, rh = size // cols, size // rows
    for r in range(rows):
        y0, y1 = r * rh, (r + 1) * rh
        shift = (cw // 2) if (r % 2 == 1) else 0
        for c in range(cols + 1):
            x0 = (c * cw - shift) % size
            v_tone = rng.uniform(0.76, 1.14)
            v_h = rng.uniform(0.60, 0.86)
            v_r = rng.uniform(-0.14, 0.16)
            idx_x = (x0 + np.arange(cw)) % size
            tone[y0:y1, idx_x] = v_tone
            height[y0:y1, idx_x] = v_h
            rough_mod[y0:y1, idx_x] = v_r

            # Occasional dark recessed service hatch / radiator louver pocket on hull
            if rng.random() < 0.22:
                hx = (x0 + np.arange(16, cw - 16)) % size
                height[y0 + 18 : y1 - 18, hx] = 0.28
                tone[y0 + 18 : y1 - 18, hx] *= 0.56
                rough_mod[y0 + 18 : y1 - 18, hx] = 0.22

            # Deep dark vertical panel seam + beveled lip highlight
            seam_x = (x0 + np.arange(4)) % size
            height[y0:y1, seam_x] = 0.08
            tone[y0:y1, seam_x] *= 0.34
            lip_x = (x0 + np.arange(4, 7)) % size
            tone[y0:y1, lip_x] *= 1.12

        # Deep horizontal seam + beveled highlight
        height[y0 : y0 + 4, :] = 0.08
        tone[y0 : y0 + 4, :] *= 0.36
        tone[y0 + 4 : y0 + 6, :] *= 1.10

    # Heavy raised structural bulkhead ribs every 2 columns (sector frames) with crevice AO
    for c in range(0, cols, 2):
        x0 = c * cw
        height[:, x0 : x0 + 14] = 0.98
        tone[:, x0 : x0 + 14] *= 0.82
        height[:, (x0 - 4) % size : x0] = 0.10
        tone[:, (x0 - 4) % size : x0] *= 0.32
        height[:, x0 + 14 : x0 + 18] = 0.10
        tone[:, x0 + 14 : x0 + 18] *= 0.32

    # Horizontal airtight lane bulkhead collars
    for y_rib in (0, size // 3, (2 * size) // 3):
        height[y_rib : y_rib + 10, :] = 0.96
        tone[y_rib : y_rib + 10, :] *= 0.78
        tone[(y_rib - 3) % size : y_rib, :] *= 0.38
        tone[y_rib + 10 : y_rib + 13, :] *= 0.38

    # Subtle inhabited warm-amber & cool-white recessed viewport clusters
    for r in (2, 5, 6, 9):
        wy = r * rh + rh // 2 - 2
        for c in range(cols):
            if rng.random() < 0.6:
                wx0 = c * cw + 22
                wx1 = c * cw + cw - 22
                for seg in range(wx0, wx1, 10):
                    if rng.random() < 0.68:
                        warm = rng.random() < 0.7
                        col = np.array([1.0, 0.78, 0.48]) if warm else np.array([0.75, 0.88, 1.0])
                        intensity = rng.uniform(0.35, 0.92)
                        emissive[wy : wy + 3, seg : min(seg + 6, wx1)] = col * intensity
                        tone[wy - 2 : wy + 5, seg - 1 : min(seg + 7, wx1)] *= 0.25
                        height[wy - 2 : wy + 5, seg - 1 : min(seg + 7, wx1)] = 0.10

    base_rgb = np.stack([weather * 0.97, weather * 0.98, weather * 1.01], axis=-1)
    color = np.clip(base_rgb * tone[..., None], 0.05, 0.88)
    normal = blend_normals(brushed_n, height_to_normal(height, strength=6.0), 0.92)
    roughness = np.clip(
        0.34 + 0.38 * (0.45 * brushed_r + 0.55 * ind_r) + rough_mod + (1.0 - height) * 0.28,
        0.18,
        0.94,
    )

    save_rgb(color, OUT_DIR / "ring_hull_color.jpg")
    save_rgb(normal, OUT_DIR / "ring_hull_normal.jpg")
    save_gray(roughness, OUT_DIR / "ring_hull_roughness.jpg")
    save_rgb(emissive, OUT_DIR / "ring_hull_emissive.jpg")


def generate_radiators(size: int = 1024) -> None:
    """High-contrast panel-varied radiators matching ile_du_diable_matte_rev4.jpg."""
    brushed = load_img(CC0_DIR / "brushed_metal" / "color.jpg", (size, size), "L")
    brushed_r = load_img(CC0_DIR / "brushed_metal" / "roughness.jpg", (size, size), "L")
    brushed_n = load_img(CC0_DIR / "brushed_metal" / "normalgl.jpg", (size, size), "RGB")
    ind_lum = load_img(CC0_DIR / "industrial_plate" / "color.jpg", (size, size), "L")

    rng = np.random.default_rng(108)
    height = np.full((size, size), 0.52, dtype=np.float32)
    cell_tone = np.ones((size, size), dtype=np.float32)
    cell_rough = np.zeros((size, size), dtype=np.float32)
    frame_mask = np.zeros((size, size), dtype=np.float32)
    seam_mask = np.zeros((size, size), dtype=np.float32)

    # Crisp parallel heat-pipe corrugations
    ys = np.arange(size, dtype=np.float32)
    flutes = 0.5 + 0.5 * np.sin((ys / size) * 2.0 * np.pi * 80.0)
    height += (flutes[:, None] - 0.5) * 0.16

    # Bold structural radiator sub-frames (4 x 6 modular bays with bright metallic rails & deep seams)
    cols, rows = 4, 6
    cw, rh = size // cols, size // rows
    for r in range(rows):
        for c in range(cols):
            y0, y1 = r * rh, (r + 1) * rh
            x0, x1 = c * cw, (c + 1) * cw
            # Noticeable panel-to-panel tonal & specular variation so sunlight catches bays differently!
            cell_tone[y0:y1, x0:x1] = rng.uniform(0.75, 1.24)
            cell_rough[y0:y1, x0:x1] = rng.uniform(-0.14, 0.16)
            # Thick structural metallic rails
            frame_mask[y0 : y0 + 11, x0:x1] = 1.0
            frame_mask[y0:y1, x0 : x0 + 13] = 1.0
            height[y0 : y0 + 11, x0:x1] = 0.96
            height[y0:y1, x0 : x0 + 13] = 0.96
            # Recessed dark AO groove flanking every rail
            seam_mask[y0 + 11 : y0 + 15, x0 + 13 : x1] = 1.0
            seam_mask[y0 + 11 : y1, x0 + 13 : x0 + 17] = 1.0
            height[y0 + 11 : y0 + 15, x0 + 13 : x1] = 0.12
            height[y0 + 11 : y1, x0 + 13 : x0 + 17] = 0.12
            # Mid-panel secondary horizontal manifold bar
            ym = y0 + rh // 2
            frame_mask[ym : ym + 5, x0:x1] = 0.75
            height[ym : ym + 5, x0:x1] = 0.80

    normal = blend_normals(brushed_n, height_to_normal(height, strength=5.2), 0.9)
    grain = (brushed - 0.5) * 0.18 + (ind_lum - 0.36) * 0.16

    # Loop 2 (127°C): Dark slate-graphite panels + crisp lighter metallic structural frames
    l2_cell = np.clip(0.20 * cell_tone + grain, 0.08, 0.38)
    l2_frame = np.clip(0.56 + grain * 0.7, 0.36, 0.74)
    l2_lum = l2_cell * (1.0 - frame_mask) + l2_frame * frame_mask
    l2_lum *= 1.0 - seam_mask * 0.65
    l2_rgb = np.stack([l2_lum * 0.95, l2_lum * 0.98, l2_lum * 1.06], axis=-1)
    l2_rough = np.clip(
        0.42 * (1.0 - frame_mask) + 0.28 * frame_mask + cell_rough + (brushed_r - 0.5) * 0.18,
        0.16,
        0.82,
    )
    save_rgb(l2_rgb, OUT_DIR / "rad_loop2_color.jpg")
    save_rgb(normal, OUT_DIR / "rad_loop2_normal.jpg")
    save_gray(l2_rough, OUT_DIR / "rad_loop2_roughness.jpg")

    # Loop 1 (7°C NH3): Lighter weathered silver-titanium panels (distinct contrast vs Loop 2!)
    l1_cell = np.clip(0.58 * cell_tone + grain, 0.36, 0.82)
    l1_frame = np.clip(0.40 + grain * 0.7, 0.24, 0.58)
    l1_lum = l1_cell * (1.0 - frame_mask) + l1_frame * frame_mask
    l1_lum *= 1.0 - seam_mask * 0.62
    l1_rgb = np.stack([l1_lum * 0.99, l1_lum * 1.0, l1_lum * 1.03], axis=-1)
    l1_rough = np.clip(
        0.34 * (1.0 - frame_mask) + 0.42 * frame_mask + cell_rough + (brushed_r - 0.5) * 0.16,
        0.16,
        0.78,
    )
    save_rgb(l1_rgb, OUT_DIR / "rad_loop1_color.jpg")
    save_rgb(normal, OUT_DIR / "rad_loop1_normal.jpg")
    save_gray(l1_rough, OUT_DIR / "rad_loop1_roughness.jpg")

    # Loop 3 (350°C = 623 K): Realistic dark oxidized bronze/copper-rust metallic fin (NOT neon red!)
    # Subtle dull cherry-ember warmth near root only, matching ile_du_diable_matte_rev4.jpg
    l3_cell = np.clip(0.24 * cell_tone + grain, 0.10, 0.40)
    l3_frame = np.clip(0.36 + grain * 0.6, 0.22, 0.52)
    l3_lum = (l3_cell * (1.0 - frame_mask) + l3_frame * frame_mask) * (1.0 - seam_mask * 0.65)
    l3_rgb = np.stack([l3_lum * 1.38, l3_lum * 0.82, l3_lum * 0.64], axis=-1)
    v_grad = np.linspace(0.95, 0.22, size, dtype=np.float32)[:, None]
    glow_mask = (1.0 - frame_mask * 0.82) * (1.0 - seam_mask * 0.8) * v_grad * (0.85 + 0.15 * flutes[:, None])
    l3_emissive = np.stack([glow_mask * 0.72, glow_mask * 0.20, glow_mask * 0.06], axis=-1)
    save_rgb(l3_rgb, OUT_DIR / "rad_loop3_color.jpg")
    save_rgb(l3_emissive, OUT_DIR / "rad_loop3_emissive.jpg")
    save_rgb(normal, OUT_DIR / "rad_loop3_normal.jpg")


def generate_utility_metals(size: int = 1024) -> None:
    """Crisp paneled white-titanium & dark industrial gunmetal with real CC0 weathering + panel seams."""
    br_c = load_img(CC0_DIR / "brushed_metal" / "color.jpg", (size, size), "L")
    br_n = load_img(CC0_DIR / "brushed_metal" / "normalgl.jpg", (size, size), "RGB")
    br_r = load_img(CC0_DIR / "brushed_metal" / "roughness.jpg", (size, size), "L")
    ind_c = load_img(CC0_DIR / "industrial_plate" / "color.jpg", (size, size), "RGB")
    ind_n = load_img(CC0_DIR / "industrial_plate" / "normalgl.jpg", (size, size), "RGB")
    ind_r = load_img(CC0_DIR / "industrial_plate" / "roughness.jpg", (size, size), "L")
    ind_ao = load_img(CC0_DIR / "industrial_plate" / "ambientocclusion.jpg", (size, size), "L")

    ind_lum = ind_c[..., 0] * 0.3 + ind_c[..., 1] * 0.59 + ind_c[..., 2] * 0.11

    # Add subtle spacecraft panel seam grid to utility metals so cylinders/modules never look bare
    rng = np.random.default_rng(77)
    p_h = np.full((size, size), 0.72, dtype=np.float32)
    p_t = np.ones((size, size), dtype=np.float32)
    step = size // 8
    for r in range(8):
        y0, y1 = r * step, (r + 1) * step
        for c in range(8):
            x0, x1 = c * step, (c + 1) * step
            p_t[y0:y1, x0:x1] = rng.uniform(0.86, 1.12)
            p_h[y0:y1, x0 : x0 + 4] = 0.14
            p_t[y0:y1, x0 : x0 + 4] *= 0.45
        p_h[y0 : y0 + 4, :] = 0.14
        p_t[y0 : y0 + 4, :] *= 0.45
    panel_n = height_to_normal(p_h, strength=4.2)

    # Aerospace white-titanium (Docking Hub, Ships, Cryo-Spheres, Warehouses)
    w_lum = np.clip((0.52 * br_c + 0.48 * ind_lum - 0.32) * 0.85 + 0.68, 0.32, 0.88) * (0.72 + 0.28 * ind_ao) * p_t
    w_rgb = np.stack([w_lum * 0.98, w_lum * 0.99, w_lum * 1.02], axis=-1)
    save_rgb(w_rgb, OUT_DIR / "hull_white_color.jpg")
    save_rgb(blend_normals(blend_normals(br_n, ind_n, 0.55), panel_n, 0.8), OUT_DIR / "hull_white_normal.jpg")
    save_gray(np.clip(0.32 + 0.38 * br_r + (1.0 - p_h) * 0.24, 0.18, 0.88), OUT_DIR / "hull_white_roughness.jpg")

    # Dark industrial gunmetal (Reactor, Shadow Shield, Boom Industrial Core, Bulk Tankers)
    d_lum = np.clip(ind_lum * 0.82 + (br_c - 0.5) * 0.22, 0.12, 0.52) * (0.68 + 0.32 * ind_ao) * p_t
    d_rgb = np.stack([d_lum * 0.95, d_lum * 0.97, d_lum * 1.04], axis=-1)
    save_rgb(d_rgb, OUT_DIR / "hull_dark_color.jpg")
    save_rgb(blend_normals(ind_n, panel_n, 0.7), OUT_DIR / "hull_dark_normal.jpg")
    save_gray(np.clip(0.34 + 0.44 * ind_r + (1.0 - p_h) * 0.22, 0.20, 0.90), OUT_DIR / "hull_dark_roughness.jpg")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print("Regenerating high-contrast habitat ring hull maps...")
    generate_ring_hull()
    print("Regenerating high-contrast radiator maps (Loops 1, 2, 3)...")
    generate_radiators()
    print("Regenerating paneled titanium & gunmetal maps...")
    generate_utility_metals()
    print("Done.")


if __name__ == "__main__":
    main()
