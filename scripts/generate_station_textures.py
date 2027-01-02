#!/usr/bin/env python3
"""
High-contrast, white-balanced Procedural + CC0-blended PBR texture generator for
Île du Diable (Rev. 4 Synthesis).
Blends real CC0 metal weathering maps from `resources/textures_cc0/` with asymmetric
aerospace titanium paneling, subtle fine seams (zero graph-paper grid), specular-varied
radiator panels, mullioned D4 skylight glazing, and weathered gunmetal steel.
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
    """Crisp cool silver-white 4.5 t/m² aerospace titanium armor plating with fine seams & window strips."""
    brushed = load_img(CC0_DIR / "brushed_metal" / "color.jpg", (size, size), "L")
    brushed_r = load_img(CC0_DIR / "brushed_metal" / "roughness.jpg", (size, size), "L")
    brushed_n = load_img(CC0_DIR / "brushed_metal" / "normalgl.jpg", (size, size), "RGB")
    ind_c = load_img(CC0_DIR / "industrial_plate" / "color.jpg", (size, size), "RGB")
    ind_r = load_img(CC0_DIR / "industrial_plate" / "roughness.jpg", (size, size), "L")
    ind_ao = load_img(CC0_DIR / "industrial_plate" / "ambientocclusion.jpg", (size, size), "L")

    ind_lum = ind_c[..., 0] * 0.3 + ind_c[..., 1] * 0.59 + ind_c[..., 2] * 0.11
    # Bright cool aerospace ceramic-titanium base (matching ile_du_diable_matte_rev4.jpg!)
    weather = np.clip((0.45 * ind_lum + 0.55 * brushed - 0.38) * 0.62 + 0.80, 0.58, 0.94)
    weather *= 0.86 + 0.14 * ind_ao

    rng = np.random.default_rng(42)
    height = np.full((size, size), 0.72, dtype=np.float32)
    tone = np.ones((size, size), dtype=np.float32)
    warmth = np.zeros((size, size), dtype=np.float32)
    rough_mod = np.zeros((size, size), dtype=np.float32)
    emissive = np.zeros((size, size, 3), dtype=np.float32)

    # Asymmetric multi-width armor courses along 48-sector ring
    row_edges = [0, 76, 168, 256, 344, 428, 512, 596, 680, 768, 856, 944, 1024]
    for r_idx in range(len(row_edges) - 1):
        y0, y1 = row_edges[r_idx], row_edges[r_idx + 1]
        cols = 6 if (r_idx % 3 == 0) else 8
        cw = size // cols
        shift = (cw // 2) if (r_idx % 2 == 1) else 0
        for c in range(cols + 1):
            x0 = (c * cw - shift) % size
            v_tone = rng.uniform(0.88, 1.08)
            v_h = rng.uniform(0.64, 0.82)
            v_r = rng.uniform(-0.10, 0.12)
            # Subtle per-panel thermal-cycling age variation (slight warm ivory/tan vs newer neutral plates)
            v_w = rng.uniform(-0.015, 0.045)
            idx_x = (x0 + np.arange(cw)) % size
            tone[y0:y1, idx_x] = v_tone
            height[y0:y1, idx_x] = v_h
            rough_mod[y0:y1, idx_x] = v_r
            warmth[y0:y1, idx_x] = v_w

            # Occasional recessed dark thermal louver / service bay
            if rng.random() < 0.16 and (y1 - y0) > 64:
                hx = (x0 + np.arange(18, cw - 18)) % size
                height[y0 + 18 : y1 - 18, hx] = 0.32
                tone[y0 + 18 : y1 - 18, hx] *= 0.72
                rough_mod[y0 + 18 : y1 - 18, hx] = 0.18

            # Fine crisp architectural vertical seam (2 px, realistic contrast instead of thick black line!)
            seam_x = (x0 + np.arange(2)) % size
            height[y0:y1, seam_x] = 0.22
            tone[y0:y1, seam_x] *= 0.64
            lip_x = (x0 + np.arange(2, 4)) % size
            tone[y0:y1, lip_x] *= 1.05

        height[y0 : y0 + 2, :] = 0.22
        tone[y0 : y0 + 2, :] *= 0.66
        tone[y0 + 2 : y0 + 4, :] *= 1.04

    # Structural sector frame collars (crisp raised titanium bands with baked crevice AO)
    for x0 in range(0, size, size // 4):
        height[:, x0 : x0 + 12] = 0.96
        tone[:, x0 : x0 + 12] *= 0.96
        # Deep shadow crease flanking each raised structural collar
        for off, factor in [(-4, 0.78), (-3, 0.62), (-2, 0.44), (-1, 0.40), (12, 0.40), (13, 0.46), (14, 0.64), (15, 0.80)]:
            col_idx = (x0 + off) % size
            tone[:, col_idx] *= factor
            if abs(off) <= 2 or off in (12, 13):
                height[:, col_idx] = 0.16

    # Horizontal airtight lane bulkhead grooves with soft baked AO bevel
    for y_rib in (0, 344, 680):
        height[y_rib : y_rib + 8, :] = 0.94
        tone[y_rib : y_rib + 8, :] *= 0.92
        for off, factor in [(-3, 0.76), (-2, 0.52), (-1, 0.44), (8, 0.44), (9, 0.54), (10, 0.78)]:
            row_idx = (y_rib + off) % size
            tone[row_idx, :] *= factor
            if off in (-2, -1, 8, 9):
                height[row_idx, :] = 0.18

    # Fine inhabited viewport window strips (subtle crisp lit dots, NOT chunky bars)
    for r_idx in (2, 5, 6, 9):
        y0, y1 = row_edges[r_idx], row_edges[r_idx + 1]
        wy = (y0 + y1) // 2 - 1
        for bx in range(0, size, size // 8):
            if rng.random() < 0.58:
                wx0 = bx + 20
                wx1 = bx + size // 8 - 20
                for seg in range(wx0, wx1, 10):
                    if rng.random() < 0.65:
                        warm = rng.random() < 0.55
                        col = np.array([1.0, 0.86, 0.66]) if warm else np.array([0.82, 0.92, 1.0])
                        intensity = rng.uniform(0.35, 0.85)
                        emissive[wy : wy + 3, seg : min(seg + 5, wx1)] = col * intensity
                        tone[wy - 1 : wy + 4, seg - 1 : min(seg + 6, wx1)] *= 0.42
                        height[wy - 1 : wy + 4, seg - 1 : min(seg + 6, wx1)] = 0.16

    # Subtle aged warm-ivory titanium patina + faint warm-umber crevice weathering along seams/AO
    crevice_patina = np.clip((1.0 - height) * 0.035 + (1.0 - ind_ao) * 0.030, 0.0, 0.065)
    w_shift = warmth + crevice_patina
    base_rgb = np.stack(
        [
            weather * (1.015 + w_shift * 0.85),
            weather * (0.996 + w_shift * 0.20),
            weather * (0.955 - w_shift * 1.10),
        ],
        axis=-1,
    )
    color = np.clip(base_rgb * tone[..., None], 0.12, 0.95)
    normal = blend_normals(brushed_n, height_to_normal(height, strength=4.6), 0.88)
    roughness = np.clip(
        0.34 + 0.34 * (0.55 * brushed_r + 0.45 * ind_r) + rough_mod + (1.0 - height) * 0.22,
        0.20,
        0.90,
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

    ys = np.arange(size, dtype=np.float32)
    flutes = 0.5 + 0.5 * np.sin((ys / size) * 2.0 * np.pi * 80.0)
    height += (flutes[:, None] - 0.5) * 0.16

    cols, rows = 4, 6
    cw, rh = size // cols, size // rows
    for r in range(rows):
        for c in range(cols):
            y0, y1 = r * rh, (r + 1) * rh
            x0, x1 = c * cw, (c + 1) * cw
            cell_tone[y0:y1, x0:x1] = rng.uniform(0.76, 1.24)
            cell_rough[y0:y1, x0:x1] = rng.uniform(-0.14, 0.16)
            frame_mask[y0 : y0 + 10, x0:x1] = 1.0
            frame_mask[y0:y1, x0 : x0 + 12] = 1.0
            height[y0 : y0 + 10, x0:x1] = 0.96
            height[y0:y1, x0 : x0 + 12] = 0.96
            seam_mask[y0 + 10 : y0 + 14, x0 + 12 : x1] = 1.0
            seam_mask[y0 + 10 : y1, x0 + 12 : x0 + 16] = 1.0
            height[y0 + 10 : y0 + 14, x0 + 12 : x1] = 0.14
            height[y0 + 10 : y1, x0 + 12 : x0 + 16] = 0.14
            ym = y0 + rh // 2
            frame_mask[ym : ym + 4, x0:x1] = 0.72
            height[ym : ym + 4, x0:x1] = 0.78

    normal = blend_normals(brushed_n, height_to_normal(height, strength=5.0), 0.9)
    grain = (brushed - 0.5) * 0.18 + (ind_lum - 0.36) * 0.14

    # Loop 2 (127°C): Deep cool charcoal-slate panels + crisp bright silver-titanium grid rails (matte painting contrast!)
    l2_cell = np.clip(0.18 * cell_tone + grain * 0.75, 0.09, 0.32)
    l2_frame = np.clip(0.76 + grain * 0.55, 0.56, 0.90)
    l2_lum = (l2_cell * (1.0 - frame_mask) + l2_frame * frame_mask) * (1.0 - seam_mask * 0.66)
    l2_rgb = np.stack([l2_lum * 0.94, l2_lum * 0.98, l2_lum * 1.07], axis=-1)
    l2_rough = np.clip(
        0.44 * (1.0 - frame_mask) + 0.24 * frame_mask + cell_rough + (brushed_r - 0.5) * 0.16,
        0.16,
        0.82,
    )
    save_rgb(l2_rgb, OUT_DIR / "rad_loop2_color.jpg")
    save_rgb(normal, OUT_DIR / "rad_loop2_normal.jpg")
    save_gray(l2_rough, OUT_DIR / "rad_loop2_roughness.jpg")

    # Loop 1 (7°C NH3): Soft warm-champagne ceramic silver-white thermal panels + crisp dark-steel seams
    l1_cell = np.clip(0.76 * cell_tone + grain * 0.55, 0.56, 0.94)
    l1_frame = np.clip(0.54 + grain * 0.6, 0.36, 0.72)
    l1_lum = (l1_cell * (1.0 - frame_mask) + l1_frame * frame_mask) * (1.0 - seam_mask * 0.60)
    l1_rgb = np.stack([l1_lum * 1.012, l1_lum * 0.996, l1_lum * 0.962], axis=-1)
    l1_rough = np.clip(
        0.38 * (1.0 - frame_mask) + 0.36 * frame_mask + cell_rough + (brushed_r - 0.5) * 0.14,
        0.18,
        0.80,
    )
    save_rgb(l1_rgb, OUT_DIR / "rad_loop1_color.jpg")
    save_rgb(normal, OUT_DIR / "rad_loop1_normal.jpg")
    save_gray(l1_rough, OUT_DIR / "rad_loop1_roughness.jpg")

    # Loop 3 (350°C): Warm oxidized copper-bronze metallic fin (legible against space, never crushed black!)
    l3_cell = np.clip(0.28 * cell_tone + grain * 0.7, 0.16, 0.44)
    l3_frame = np.clip(0.48 + grain * 0.55, 0.34, 0.64)
    l3_lum = (l3_cell * (1.0 - frame_mask) + l3_frame * frame_mask) * (1.0 - seam_mask * 0.58)
    l3_rgb = np.stack([l3_lum * 1.24, l3_lum * 0.84, l3_lum * 0.70], axis=-1)
    v_grad = np.linspace(0.85, 0.15, size, dtype=np.float32)[:, None]
    glow_mask = (1.0 - frame_mask * 0.82) * (1.0 - seam_mask * 0.82) * v_grad * (0.85 + 0.15 * flutes[:, None])
    l3_emissive = np.stack([glow_mask * 0.44, glow_mask * 0.14, glow_mask * 0.05], axis=-1)
    save_rgb(l3_rgb, OUT_DIR / "rad_loop3_color.jpg")
    save_rgb(l3_emissive, OUT_DIR / "rad_loop3_emissive.jpg")
    save_rgb(normal, OUT_DIR / "rad_loop3_normal.jpg")


def generate_utility_metals(size: int = 1024) -> None:
    """Asymmetric aerospace titanium plating (zero uniform graph-paper grid!) & weathered gunmetal steel."""
    br_c = load_img(CC0_DIR / "brushed_metal" / "color.jpg", (size, size), "L")
    br_n = load_img(CC0_DIR / "brushed_metal" / "normalgl.jpg", (size, size), "RGB")
    br_r = load_img(CC0_DIR / "brushed_metal" / "roughness.jpg", (size, size), "L")
    ind_c = load_img(CC0_DIR / "industrial_plate" / "color.jpg", (size, size), "RGB")
    ind_n = load_img(CC0_DIR / "industrial_plate" / "normalgl.jpg", (size, size), "RGB")
    ind_r = load_img(CC0_DIR / "industrial_plate" / "roughness.jpg", (size, size), "L")
    ind_ao = load_img(CC0_DIR / "industrial_plate" / "ambientocclusion.jpg", (size, size), "L")

    ind_lum = ind_c[..., 0] * 0.3 + ind_c[..., 1] * 0.59 + ind_c[..., 2] * 0.11

    # Asymmetric staggered aerospace panels with subtle 2px seams & gentle per-panel age patina
    rng = np.random.default_rng(77)
    p_h = np.full((size, size), 0.72, dtype=np.float32)
    p_t = np.ones((size, size), dtype=np.float32)
    p_w = np.zeros((size, size), dtype=np.float32)
    p_r = np.zeros((size, size), dtype=np.float32)

    bands = [0, 110, 260, 380, 512, 668, 790, 910, 1024]
    for bi in range(len(bands) - 1):
        y0, y1 = bands[bi], bands[bi + 1]
        # Asymmetric horizontal splits per band
        cuts = sorted(set([0, size] + [int(v) for v in rng.integers(64, size - 64, size=rng.integers(3, 6))]))
        for ci in range(len(cuts) - 1):
            x0, x1 = cuts[ci], cuts[ci + 1]
            if x1 - x0 < 28:
                continue
            p_t[y0:y1, x0:x1] = rng.uniform(0.91, 1.07)
            p_h[y0:y1, x0:x1] = rng.uniform(0.66, 0.78)
            p_r[y0:y1, x0:x1] = rng.uniform(-0.08, 0.10)
            p_w[y0:y1, x0:x1] = rng.uniform(-0.012, 0.042)
            # Subtle 2px vertical seam (0.74 contrast instead of harsh 0.45 black!)
            p_h[y0:y1, x0 : min(x0 + 2, size)] = 0.28
            p_t[y0:y1, x0 : min(x0 + 2, size)] *= 0.74
            # Occasional small technical access hatch
            if (x1 - x0) > 100 and (y1 - y0) > 90 and rng.random() < 0.25:
                hx0, hx1 = x0 + 22, x0 + 58
                hy0, hy1 = y0 + 22, y0 + 54
                p_h[hy0:hy1, hx0:hx1] = 0.56
                p_t[hy0:hy1, hx0:hx1] *= 0.88
                p_h[hy0 : hy0 + 2, hx0:hx1] = 0.22
                p_h[hy1 - 2 : hy1, hx0:hx1] = 0.22
                p_h[hy0:hy1, hx0 : hx0 + 2] = 0.22
                p_h[hy0:hy1, hx1 - 2 : hx1] = 0.22
        p_h[y0 : y0 + 2, :] = 0.28
        p_t[y0 : y0 + 2, :] *= 0.74

    panel_n = height_to_normal(p_h, strength=3.4)

    # Soft aged warm-ivory aerospace titanium (Docking Hub, Ships, Cryo-Spheres, Warehouses)
    patina = np.clip((1.0 - p_h) * 0.032 + (1.0 - ind_ao) * 0.028, 0.0, 0.06)
    pw_shift = p_w + patina
    w_lum = np.clip((0.64 * br_c + 0.36 * ind_lum - 0.36) * 0.58 + 0.82, 0.58, 0.94) * (0.86 + 0.14 * ind_ao) * p_t
    w_rgb = np.stack(
        [
            w_lum * (1.015 + pw_shift * 0.85),
            w_lum * (0.996 + pw_shift * 0.20),
            w_lum * (0.955 - pw_shift * 1.10),
        ],
        axis=-1,
    )
    save_rgb(w_rgb, OUT_DIR / "hull_white_color.jpg")
    save_rgb(blend_normals(blend_normals(br_n, ind_n, 0.35), panel_n, 0.78), OUT_DIR / "hull_white_normal.jpg")
    save_gray(np.clip(0.32 + 0.34 * br_r + p_r + (1.0 - p_h) * 0.16, 0.18, 0.86), OUT_DIR / "hull_white_roughness.jpg")

    # Weathered warm oiled-gunmetal steel (softens recessed joints & coffer interiors cleanly!)
    d_lum = np.clip((0.55 * ind_lum + 0.45 * br_c - 0.30) * 0.72 + 0.42, 0.24, 0.62) * (0.80 + 0.20 * ind_ao) * p_t
    d_rgb = np.stack(
        [
            d_lum * (1.015 + patina * 0.75),
            d_lum * (0.985 + patina * 0.15),
            d_lum * (0.950 - patina * 0.85),
        ],
        axis=-1,
    )
    save_rgb(d_rgb, OUT_DIR / "hull_dark_color.jpg")
    save_rgb(blend_normals(ind_n, panel_n, 0.62), OUT_DIR / "hull_dark_normal.jpg")
    save_gray(np.clip(0.32 + 0.38 * ind_r + p_r + (1.0 - p_h) * 0.16, 0.20, 0.86), OUT_DIR / "hull_dark_roughness.jpg")


def generate_skylight_pane(size: int = 256) -> None:
    """Framed, mullioned architectural D4 skylight glazing (replaces flat white sticker slabs)."""
    ys = np.linspace(-1.0, 1.0, size, dtype=np.float32)[:, None]
    xs = np.linspace(-1.0, 1.0, size, dtype=np.float32)[None, :]

    # Soft interior warm-to-cool sunlit architectural skylight gradient (brighter toward center)
    rad = np.clip(1.0 - 0.45 * (xs * xs * 0.7 + ys * ys * 0.7), 0.35, 1.0)
    # Subtle warm interior foliage / sunlit plaza tone variation
    r_ch = rad * 0.95
    g_ch = rad * 0.89
    b_ch = rad * 0.76
    rgb = np.stack([r_ch, g_ch, b_ch], axis=-1)

    # Dark metallic outer frame + architectural cross-mullions (4 x 6 glass panes)
    frame = np.zeros((size, size), dtype=np.float32)
    bw = 14
    frame[:bw, :] = 1.0
    frame[-bw:, :] = 1.0
    frame[:, :bw] = 1.0
    frame[:, -bw:] = 1.0
    for gx in range(size // 4, size, size // 4):
        frame[:, max(0, gx - 3) : min(size, gx + 3)] = 0.88
    for gy in range(size // 6, size, size // 6):
        frame[max(0, gy - 3) : min(size, gy + 3), :] = 0.88

    frame_col = np.array([0.14, 0.16, 0.20], dtype=np.float32)
    out = rgb * (1.0 - frame[..., None]) + frame_col * frame[..., None]
    save_rgb(out, OUT_DIR / "skylight_pane.jpg", quality=90)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print("Generating white-balanced habitat ring hull maps...")
    generate_ring_hull()
    print("Generating radiator maps (Loops 1, 2, 3)...")
    generate_radiators()
    print("Generating asymmetric titanium & gunmetal maps...")
    generate_utility_metals()
    print("Generating framed mullioned D4 skylight map...")
    generate_skylight_pane()
    print("Done.")


if __name__ == "__main__":
    main()
