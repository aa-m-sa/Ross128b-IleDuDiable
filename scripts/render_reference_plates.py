#!/usr/bin/env python3
"""
Parametric Technical Plate Generator — Ross 128 b Orbital Station (Île du Diable)
Generates Rev. 4 (Synthesis) vector SVG plates and high-DPI raster JPGs via Inkscape.

Outputs (in resources/reference/):
  - station_architecture_rev4.svg / .jpg     (DWG NO. R128-ST-004 REV. 4)
  - spoke_d_and_docking_detail_rev4.svg / .jpg (DWG NO. R128-ST-005 REV. 4)

All station geometry is computed from exact Rev. 4 engineering coordinates so that
shadow-cone clearances, radiator envelopes, 3D orthographic projections, helical
spin-match curves, and callout leader targets remain mathematically exact.
"""

from __future__ import annotations

import math
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import List, Sequence, Tuple
from xml.sax.saxutils import escape

# =============================================================================
# 1. PARAMETRIC ENGINEERING SPECIFICATION (REV. 4 SYNTHESIS)
# =============================================================================

@dataclass(frozen=True)
class StationSpec:
    # Radiation shadow cone (Rev. 4.1: 13.7° encloses full 464 m × 80 m armored ring even at Boom edge z=960 m)
    cone_half_angle_deg: float = 13.7

    # Axial stationing z (meters from reactor core apex z=0)
    z_reactor: Tuple[float, float] = (0.0, 35.0)
    z_shield: Tuple[float, float] = (35.0, 45.0)
    z_boom_start: float = 45.0
    z_loop3: Tuple[float, float] = (245.0, 665.0)
    z_ind_bay: Tuple[float, float] = (680.0, 950.0)
    z_ring_center: float = 1000.0
    # Exterior armored hull envelope (48 chunky modular segments): 80 m axial × 36 m radial
    ring_axial_width: float = 80.0
    ring_hab_axial_width: float = 74.0
    ring_diameter: float = 464.0           # R_out = 232.0 m (ext. keel extremities)
    ring_d1_diameter: float = 447.1        # R_D1  = 223.56 m (exact 1.00 g at 2.00 RPM)
    ring_radial_depth: float = 36.0        # R_in  = 196.0 m (Partial D5 coffer rim) to R_out = 232.0 m
    ring_hab_radial_depth: float = 18.0    # D1-D4 habitable core (R = 205.56..223.56 m)

    z_transfer_ring: Tuple[float, float] = (1045.0, 1065.0)
    transfer_ring_radius: float = 30.0

    z_clearance_drum: Tuple[float, float] = (1065.0, 1230.0)  # 165 m unobstructed
    z_dock_complex: Tuple[float, float] = (1230.0, 1380.0)    # 150 m inboard hub
    z_trrj_zone: Tuple[float, float] = (1380.0, 1440.0)       # 60 m thermal buffer
    z_trrj_collar: float = 1412.0

    z_loop2: Tuple[float, float] = (1440.0, 1680.0)           # 240 m, 157,400 m^2
    z_loop1: Tuple[float, float] = (1700.0, 1825.0)           # 125 m, 93,800 m^2
    z_tip: float = 1850.0

    # Spin physics
    rpm: float = 2.0

    @property
    def tan_cone(self) -> float:
        return math.tan(math.radians(self.cone_half_angle_deg))

    def cone_radius(self, z: float) -> float:
        return max(0.0, z * self.tan_cone)

    @property
    def ring_radius(self) -> float:
        return self.ring_diameter / 2.0

    @property
    def omega(self) -> float:
        return self.rpm * 2.0 * math.pi / 60.0

    @property
    def rim_velocity(self) -> float:
        return self.omega * self.ring_radius

    @property
    def transfer_velocity(self) -> float:
        return self.omega * self.transfer_ring_radius

    @property
    def transfer_g(self) -> float:
        return (self.omega ** 2 * self.transfer_ring_radius) / 9.80665


SPEC = StationSpec()

ROOT = Path(__file__).resolve().parent.parent
REF_DIR = ROOT / "resources" / "reference"

W, H = 1600.0, 900.0

# Typography & Stroke Styles
FONT_MAIN = "'Liberation Sans', Arial, sans-serif"
FONT_NARROW = "'Liberation Sans Narrow', 'Liberation Sans', Arial, sans-serif"
FONT_MONO = "'Liberation Mono', monospace"

INK = "#111316"
INK_SOFT = "#3B4048"
INK_FAINT = "#7A828C"
FILL_LIGHT = "#F4F5F7"
FILL_MID = "#E3E6EA"
FILL_DARK = "#C8CDD4"
FILL_SHIP = "#ECEFF2"


def verify_spec(spec: StationSpec) -> None:
    """Assert key hard-SF clearances before rendering."""
    z_boom_rim = spec.z_ring_center - spec.ring_axial_width / 2.0
    ring_boom_margin = spec.cone_radius(z_boom_rim) - spec.ring_radius
    ring_center_margin = spec.cone_radius(spec.z_ring_center) - spec.ring_radius
    assert ring_boom_margin > 1.5, f"Ring Boom edge violates shadow cone: margin={ring_boom_margin:.1f} m"
    l3_avg_span = 2.0 * (spec.cone_radius(0.5 * sum(spec.z_loop3)) - 18.0)
    l3_env = l3_avg_span * (spec.z_loop3[1] - spec.z_loop3[0])
    l2_avg_span = 2.0 * (spec.cone_radius(0.5 * sum(spec.z_loop2)) - 15.0)
    l2_env = l2_avg_span * (spec.z_loop2[1] - spec.z_loop2[0])
    l1_avg_span = 2.0 * (spec.cone_radius(0.5 * sum(spec.z_loop1)) - 15.0)
    l1_env = l1_avg_span * (spec.z_loop1[1] - spec.z_loop1[0])
    assert l3_env > 71300, f"Loop 3 envelope too small: {l3_env:.0f} m^2"
    assert l2_env > 157400, f"Loop 2 envelope too small: {l2_env:.0f} m^2"
    assert l1_env > 93800, f"Loop 1 envelope too small: {l1_env:.0f} m^2"
    print(
        f"[verify] Ring cone margin: +{ring_boom_margin:.1f} m at Boom rim (+{ring_center_margin:.1f} m at center) | "
        f"Loop 3 env: {l3_env:,.0f} m² (req 71,300) | "
        f"Loop 2 env: {l2_env:,.0f} m² (req 157,400) | "
        f"Loop 1 env: {l1_env:,.0f} m² (req 93,800) | "
        f"Transfer ring: {spec.transfer_velocity:.2f} m/s, {spec.transfer_g:.3f} g"
    )


# =============================================================================
# 2. SVG BUILDER PRIMITIVES
# =============================================================================

class SvgCanvas:
    def __init__(self, width: float = W, height: float = H) -> None:
        self.w = width
        self.h = height
        self.defs: List[str] = []
        self.elements: List[str] = []
        self._init_standard_defs()

    def _init_standard_defs(self) -> None:
        self.defs.extend([
            # Sharp engineering arrowhead (end)
            f"""<marker id="arrow" viewBox="0 0 10 6" refX="9" refY="3"
                markerWidth="8" markerHeight="5" orient="auto">
                <path d="M 0 0.5 L 9.5 3 L 0 5.5 L 2 3 Z" fill="{INK}"/>
            </marker>""",
            # Sharp engineering arrowhead (start)
            f"""<marker id="arrow-start" viewBox="0 0 10 6" refX="1" refY="3"
                markerWidth="8" markerHeight="5" orient="auto">
                <path d="M 10 0.5 L 0.5 3 L 10 5.5 L 8 3 Z" fill="{INK}"/>
            </marker>""",
            # Subtle smaller arrowhead for dimension ticks & dense callouts
            f"""<marker id="arrow-sm" viewBox="0 0 10 6" refX="9" refY="3"
                markerWidth="6.5" markerHeight="4.2" orient="auto">
                <path d="M 0 0.8 L 9.2 3 L 0 5.2 L 1.8 3 Z" fill="{INK}"/>
            </marker>""",
            f"""<marker id="arrow-sm-start" viewBox="0 0 10 6" refX="1" refY="3"
                markerWidth="6.5" markerHeight="4.2" orient="auto">
                <path d="M 10 0.8 L 0.8 3 L 10 5.2 L 8.2 3 Z" fill="{INK}"/>
            </marker>""",
            # Small dot marker for leader anchors
            f"""<marker id="dot" viewBox="0 0 6 6" refX="3" refY="3"
                markerWidth="4.5" markerHeight="4.5">
                <circle cx="3" cy="3" r="2.2" fill="{INK}"/>
            </marker>""",
            # 45-degree fine diagonal hatch (shielding / armored core)
            f"""<pattern id="hatch45" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill="{FILL_LIGHT}"/>
                <line x1="0" y1="0" x2="0" y2="6" stroke="{INK_SOFT}" stroke-width="0.7"/>
            </pattern>""",
            # Dense crosshatch for shadow shield
            f"""<pattern id="hatch-shield" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                <rect width="5" height="5" fill="{FILL_MID}"/>
                <line x1="0" y1="0" x2="0" y2="5" stroke="{INK}" stroke-width="0.75"/>
            </pattern>""",
            # Very subtle dot-grid for clearance volumes
            f"""<pattern id="clear-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <line x1="0" y1="0" x2="0" y2="8" stroke="#CBD1D8" stroke-width="0.5"/>
            </pattern>""",
        ])

    def add(self, raw: str) -> None:
        self.elements.append(raw)

    def add_def(self, raw: str) -> None:
        self.defs.append(raw)

    def line(
        self, x1: float, y1: float, x2: float, y2: float,
        stroke: str = INK, sw: float = 1.0, dash: str = "",
        marker_start: str = "", marker_end: str = "", opacity: float = 1.0,
    ) -> None:
        attrs = [
            f'x1="{x1:.2f}"', f'y1="{y1:.2f}"', f'x2="{x2:.2f}"', f'y2="{y2:.2f}"',
            f'stroke="{stroke}"', f'stroke-width="{sw:.2f}"', 'stroke-linecap="round"',
        ]
        if dash:
            attrs.append(f'stroke-dasharray="{dash}"')
        if marker_start:
            attrs.append(f'marker-start="url(#{marker_start})"')
        if marker_end:
            attrs.append(f'marker-end="url(#{marker_end})"')
        if opacity < 1.0:
            attrs.append(f'opacity="{opacity:.2f}"')
        self.add(f"<line {' '.join(attrs)}/>")

    def rect(
        self, x: float, y: float, w: float, h: float,
        fill: str = "none", stroke: str = INK, sw: float = 1.0,
        rx: float = 0.0, dash: str = "", opacity: float = 1.0,
    ) -> None:
        attrs = [
            f'x="{x:.2f}"', f'y="{y:.2f}"', f'width="{w:.2f}"', f'height="{h:.2f}"',
            f'fill="{fill}"', f'stroke="{stroke}"', f'stroke-width="{sw:.2f}"',
        ]
        if rx > 0:
            attrs.append(f'rx="{rx:.2f}"')
        if dash:
            attrs.append(f'stroke-dasharray="{dash}"')
        if opacity < 1.0:
            attrs.append(f'opacity="{opacity:.2f}"')
        self.add(f"<rect {' '.join(attrs)}/>")

    def circle(
        self, cx: float, cy: float, r: float,
        fill: str = "none", stroke: str = INK, sw: float = 1.0, dash: str = "",
    ) -> None:
        attrs = [
            f'cx="{cx:.2f}"', f'cy="{cy:.2f}"', f'r="{r:.2f}"',
            f'fill="{fill}"', f'stroke="{stroke}"', f'stroke-width="{sw:.2f}"',
        ]
        if dash:
            attrs.append(f'stroke-dasharray="{dash}"')
        self.add(f"<circle {' '.join(attrs)}/>")

    def polygon(
        self, pts: Sequence[Tuple[float, float]],
        fill: str = "#FFFFFF", stroke: str = INK, sw: float = 1.0,
        dash: str = "", opacity: float = 1.0, linejoin: str = "round",
    ) -> None:
        pstr = " ".join(f"{x:.2f},{y:.2f}" for x, y in pts)
        attrs = [
            f'points="{pstr}"', f'fill="{fill}"', f'stroke="{stroke}"',
            f'stroke-width="{sw:.2f}"', f'stroke-linejoin="{linejoin}"',
        ]
        if dash:
            attrs.append(f'stroke-dasharray="{dash}"')
        if opacity < 1.0:
            attrs.append(f'opacity="{opacity:.2f}"')
        self.add(f"<polygon {' '.join(attrs)}/>")

    def polyline(
        self, pts: Sequence[Tuple[float, float]],
        stroke: str = INK, sw: float = 1.0, dash: str = "",
        marker_start: str = "", marker_end: str = "", fill: str = "none",
    ) -> None:
        pstr = " ".join(f"{x:.2f},{y:.2f}" for x, y in pts)
        attrs = [
            f'points="{pstr}"', f'fill="{fill}"', f'stroke="{stroke}"',
            f'stroke-width="{sw:.2f}"', 'stroke-linejoin="round"', 'stroke-linecap="round"',
        ]
        if dash:
            attrs.append(f'stroke-dasharray="{dash}"')
        if marker_start:
            attrs.append(f'marker-start="url(#{marker_start})"')
        if marker_end:
            attrs.append(f'marker-end="url(#{marker_end})"')
        self.add(f"<polyline {' '.join(attrs)}/>")

    def path(
        self, d: str, fill: str = "none", stroke: str = INK, sw: float = 1.0,
        dash: str = "", marker_start: str = "", marker_end: str = "", opacity: float = 1.0,
    ) -> None:
        attrs = [
            f'd="{d}"', f'fill="{fill}"', f'stroke="{stroke}"',
            f'stroke-width="{sw:.2f}"', 'stroke-linecap="round"', 'stroke-linejoin="round"',
        ]
        if dash:
            attrs.append(f'stroke-dasharray="{dash}"')
        if marker_start:
            attrs.append(f'marker-start="url(#{marker_start})"')
        if marker_end:
            attrs.append(f'marker-end="url(#{marker_end})"')
        if opacity < 1.0:
            attrs.append(f'opacity="{opacity:.2f}"')
        self.add(f"<path {' '.join(attrs)}/>")

    def text(
        self, x: float, y: float, content: str,
        size: float = 11.0, weight: str = "normal", anchor: str = "start",
        fill: str = INK, family: str = FONT_MAIN, letter_spacing: float = 0.0,
        rotate: float = 0.0, bg_pad: float = 0.0,
    ) -> None:
        lines = content.split("\n")
        line_h = size * 1.24
        if bg_pad > 0:
            # Estimate pill box behind label to keep leaders/grids clean
            max_len = max(len(ln) for ln in lines)
            est_w = max_len * size * 0.56 + 2 * bg_pad
            est_h = len(lines) * line_h + 2 * bg_pad - (line_h - size)
            bx = x - bg_pad
            if anchor == "middle":
                bx = x - est_w / 2.0
            elif anchor == "end":
                bx = x - est_w + bg_pad
            by = y - size + 1.5 - bg_pad
            self.rect(bx, by, est_w, est_h, fill="#FFFFFF", stroke="none", sw=0.0, opacity=0.92)
        for i, ln in enumerate(lines):
            yy = y + i * line_h
            attrs = [
                f'x="{x:.2f}"', f'y="{yy:.2f}"',
                f'font-family="{family}"', f'font-size="{size:.1f}"',
                f'font-weight="{weight}"', f'text-anchor="{anchor}"',
                f'fill="{fill}"',
            ]
            if letter_spacing:
                attrs.append(f'letter-spacing="{letter_spacing:.2f}"')
            if rotate:
                attrs.append(f'transform="rotate({rotate:.2f} {x:.2f} {yy:.2f})"')
            self.add(f"<text {' '.join(attrs)}>{escape(ln)}</text>")

    def leader(
        self,
        target: Tuple[float, float],
        elbow: Tuple[float, float],
        label_pos: Tuple[float, float],
        label: str,
        anchor: str = "start",
        size: float = 10.5,
        weight: str = "bold",
        end_marker: str = "arrow-sm",
        family: str = FONT_NARROW,
        bg_pad: float = 2.0,
    ) -> None:
        """Draw a clean 2-segment CAD leader line from label to exact target."""
        # For centered labels, stop the leader line cleanly short of the text block
        lp = label_pos
        if anchor == "middle":
            dy_sign = 1.0 if target[1] > label_pos[1] else -1.0
            n_lines = label.count("\n") + 1
            if dy_sign > 0:
                # Target is below label -> start line below the last text line
                lp = (label_pos[0], label_pos[1] + (n_lines - 1) * size * 1.24 + 8.0)
            else:
                # Target is above label -> start line above the first text line
                lp = (label_pos[0], label_pos[1] - size - 3.0)
            eb = (lp[0], lp[1]) if abs(elbow[0] - label_pos[0]) < 1.0 and abs(elbow[1] - label_pos[1]) < 1.0 else elbow
            pts = [lp, eb, target]
        else:
            pts = [label_pos, elbow, target]
        self.polyline(pts, stroke=INK, sw=0.95, marker_end=end_marker)
        tx = label_pos[0] + (5.5 if anchor == "start" else -5.5 if anchor == "end" else 0.0)
        ty = label_pos[1] + 3.5
        self.text(tx, ty, label, size=size, weight=weight, anchor=anchor, family=family, bg_pad=bg_pad)

    def dim_h(
        self, x1: float, x2: float, y: float, label: str,
        ext_y: float | None = None, size: float = 10.0, label_above: bool = True,
    ) -> None:
        """Horizontal engineering dimension line with extension lines."""
        if ext_y is not None:
            dy = 5.0 if y < ext_y else -5.0
            self.line(x1, ext_y, x1, y - dy, stroke=INK_SOFT, sw=0.7)
            self.line(x2, ext_y, x2, y - dy, stroke=INK_SOFT, sw=0.7)
        self.line(x1, y, x2, y, stroke=INK, sw=0.9, marker_start="arrow-sm-start", marker_end="arrow-sm")
        mx = 0.5 * (x1 + x2)
        ty = y - 5.0 if label_above else y + 12.0
        self.text(mx, ty, label, size=size, weight="bold", anchor="middle", family=FONT_NARROW, bg_pad=2.0)

    def dim_v(
        self, x: float, y1: float, y2: float, label: str,
        ext_x: float | None = None, size: float = 10.0, side: str = "left",
    ) -> None:
        """Vertical engineering dimension line with extension lines."""
        if ext_x is not None:
            dx = 5.0 if x < ext_x else -5.0
            self.line(ext_x, y1, x - dx, y1, stroke=INK_SOFT, sw=0.7)
            self.line(ext_x, y2, x - dx, y2, stroke=INK_SOFT, sw=0.7)
        self.line(x, y1, x, y2, stroke=INK, sw=0.9, marker_start="arrow-sm-start", marker_end="arrow-sm")
        my = 0.5 * (y1 + y2)
        tx = x - 7.0 if side == "left" else x + 7.0
        anchor = "end" if side == "left" else "start"
        self.text(tx, my - 3.0, label, size=size, weight="bold", anchor=anchor, family=FONT_NARROW, bg_pad=2.0)

    def draw_plate_frame(
        self,
        title: str,
        subtitle: str,
        doc_kind: str,
        dwg_no: str,
        extra_meta: str = "",
    ) -> None:
        """Standard technical monograph outer border, registration ticks, and title block."""
        # White sheet background
        self.rect(0, 0, self.w, self.h, fill="#FFFFFF", stroke="none", sw=0)
        # Outer frame
        m = 26.0
        self.rect(m, m, self.w - 2 * m, self.h - 2 * m, fill="none", stroke=INK, sw=1.8)
        # Outer margin registration ticks (matching Rev. 2/3 plate aesthetic)
        for frac in (0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875):
            xx = m + frac * (self.w - 2 * m)
            sw = 1.8 if abs(frac - 0.5) < 1e-6 else 1.0
            self.line(xx, 6, xx, m, stroke=INK, sw=sw)
            self.line(xx, self.h - m, xx, self.h - 6, stroke=INK, sw=sw)
        for frac in (0.25, 0.5, 0.75):
            yy = m + frac * (self.h - 2 * m)
            sw = 1.8 if abs(frac - 0.5) < 1e-6 else 1.0
            self.line(6, yy, m, yy, stroke=INK, sw=sw)
            self.line(self.w - m, yy, self.w - 6, yy, stroke=INK, sw=sw)

        # Title block top-left
        tx, ty, tw = 40.0, 38.0, 565.0
        self.rect(tx, ty, tw, 92.0, fill="#FFFFFF", stroke=INK, sw=1.5)
        self.line(tx, ty + 34, tx + tw, ty + 34, stroke=INK, sw=1.2)
        self.line(tx, ty + 62, tx + tw, ty + 62, stroke=INK, sw=1.0)
        self.line(tx + 265, ty + 62, tx + 265, ty + 92, stroke=INK, sw=1.0)
        if extra_meta:
            self.line(tx + 415, ty + 62, tx + 415, ty + 92, stroke=INK, sw=1.0)

        self.text(tx + 12, ty + 24, title, size=18.5, weight="bold", letter_spacing=0.4)
        self.text(tx + 12, ty + 53, subtitle, size=13.0, weight="normal", family=FONT_NARROW, letter_spacing=0.3)
        self.text(tx + 12, ty + 75, doc_kind, size=9.2, weight="bold", family=FONT_NARROW)
        self.text(tx + 275, ty + 74, "DWG NO.", size=8.0, fill=INK_SOFT, family=FONT_NARROW)
        self.text(tx + 275, ty + 87, dwg_no, size=11.0, weight="bold", family=FONT_MONO)
        if extra_meta:
            self.text(tx + 425, ty + 74, "PROJECTION / SCALE", size=8.0, fill=INK_SOFT, family=FONT_NARROW)
            self.text(tx + 425, ty + 87, extra_meta, size=9.8, weight="bold", family=FONT_NARROW)

    def render(self) -> str:
        defs_str = "\n".join(self.defs)
        body_str = "\n".join(self.elements)
        return (
            f'<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{int(self.w)}" height="{int(self.h)}" '
            f'viewBox="0 0 {int(self.w)} {int(self.h)}">\n'
            f'<defs>\n{defs_str}\n</defs>\n'
            f'{body_str}\n'
            f'</svg>\n'
        )


# =============================================================================
# 3. PROCEDURAL MECHANICAL DRAWING HELPERS (2D ELEVATION & INSETS)
# =============================================================================

def draw_truss_h(
    svg: SvgCanvas, x1: float, x2: float, yc: float, half_h: float,
    bays: int, sw: float = 0.9, fill: str = "#FFFFFF",
) -> None:
    """Horizontal Warren/X-braced space-frame truss."""
    svg.rect(x1, yc - half_h, x2 - x1, 2 * half_h, fill=fill, stroke=INK, sw=sw * 1.15)
    step = (x2 - x1) / max(1, bays)
    for i in range(bays):
        xa = x1 + i * step
        xb = xa + step
        if i > 0:
            svg.line(xa, yc - half_h, xa, yc + half_h, stroke=INK, sw=sw * 0.8)
        svg.line(xa, yc - half_h, xb, yc + half_h, stroke=INK, sw=sw * 0.72)
        svg.line(xa, yc + half_h, xb, yc - half_h, stroke=INK, sw=sw * 0.72)


def draw_truss_v(
    svg: SvgCanvas, xc: float, y1: float, y2: float, half_w: float,
    bays: int, sw: float = 0.85, fill: str = "#FFFFFF",
) -> None:
    """Vertical X-braced spoke truss."""
    if y2 < y1:
        y1, y2 = y2, y1
    svg.rect(xc - half_w, y1, 2 * half_w, y2 - y1, fill=fill, stroke=INK, sw=sw * 1.15)
    step = (y2 - y1) / max(1, bays)
    for i in range(bays):
        ya = y1 + i * step
        yb = ya + step
        if i > 0:
            svg.line(xc - half_w, ya, xc + half_w, ya, stroke=INK, sw=sw * 0.8)
        svg.line(xc - half_w, ya, xc + half_w, yb, stroke=INK, sw=sw * 0.7)
        svg.line(xc + half_w, ya, xc - half_w, yb, stroke=INK, sw=sw * 0.7)


def draw_radiator_wing_pair(
    svg: SvgCanvas,
    x1: float, x2: float, yc: float,
    inner_gap: float,
    r1: float, r2: float,
    n_ribs: int = 12, n_spars: int = 3,
    fill: str = FILL_LIGHT,
) -> None:
    """Draw symmetric upper + lower planar radiator wings tapering from r1 to r2."""
    for sign in (-1.0, 1.0):
        y_in = yc + sign * inner_gap
        y_out1 = yc + sign * r1
        y_out2 = yc + sign * r2
        pts = [(x1, y_in), (x2, y_in), (x2, y_out2), (x1, y_out1)]
        svg.polygon(pts, fill=fill, stroke=INK, sw=1.25)
        # Longitudinal heat-pipe manifold ribs
        for i in range(1, n_ribs):
            t = i / n_ribs
            xx = x1 + t * (x2 - x1)
            yy_out = y_out1 + t * (y_out2 - y_out1)
            svg.line(xx, y_in, xx, yy_out, stroke=INK_SOFT, sw=0.55)
        # Lateral structural spars
        for j in range(1, n_spars + 1):
            s = j / (n_spars + 1)
            ya = y_in + s * (y_out1 - y_in)
            yb = y_in + s * (y_out2 - y_in)
            svg.line(x1, ya, x2, yb, stroke=INK, sw=0.75)


def draw_colony_ship_h(
    svg: SvgCanvas, xc: float, yc: float, length: float, beam: float, facing_right: bool = True,
) -> None:
    """Clean hard-SF passenger/colony liner silhouette (horizontal)."""
    d = 1.0 if facing_right else -1.0
    hl = length / 2.0
    hb = beam / 2.0
    # Aft engine bell + propellant sphere section + forward hab hull + nose cone
    x_aft = xc - d * hl
    x_nozzle = x_aft + d * (length * 0.14)
    x_tank_end = x_aft + d * (length * 0.48)
    x_hab_end = x_aft + d * (length * 0.80)
    x_nose = xc + d * hl

    # Engine bell
    svg.polygon([
        (x_aft, yc - hb * 0.85), (x_nozzle, yc - hb * 0.45),
        (x_nozzle, yc + hb * 0.45), (x_aft, yc + hb * 0.85),
    ], fill=FILL_DARK, stroke=INK, sw=0.9)
    # Propellant / truss midbody
    svg.rect(min(x_nozzle, x_tank_end), yc - hb * 0.65, abs(x_tank_end - x_nozzle), hb * 1.3,
             fill=FILL_MID, stroke=INK, sw=0.9)
    # Small spherical cryo tanks on midbody
    xm = 0.5 * (x_nozzle + x_tank_end)
    svg.circle(xm, yc - hb * 0.55, hb * 0.48, fill="#FFFFFF", stroke=INK, sw=0.8)
    svg.circle(xm, yc + hb * 0.55, hb * 0.48, fill="#FFFFFF", stroke=INK, sw=0.8)
    # Forward crew/passenger fuselage + conical nose
    svg.polygon([
        (x_tank_end, yc - hb), (x_hab_end, yc - hb),
        (x_nose, yc - hb * 0.25), (x_nose, yc + hb * 0.25),
        (x_hab_end, yc + hb), (x_tank_end, yc + hb),
    ], fill=FILL_SHIP, stroke=INK, sw=1.05)
    # Centerline seam
    svg.line(x_tank_end, yc, x_nose, yc, stroke=INK_SOFT, sw=0.55)


# =============================================================================
# 4. PLATE 1 — MASTER SYSTEM ARCHITECTURE (R128-ST-004 REV. 4)
# =============================================================================

def render_plate_1_architecture(spec: StationSpec) -> SvgCanvas:
    svg = SvgCanvas(W, H)
    svg.draw_plate_frame(
        title="ROSS 128 b ORBITAL STATION — ÎLE DU DIABLE",
        subtitle="400 MWe  |  10,000 POP  |  1 g RING (464 m EXT. / 447.1 m D1)  |  REV. 4.1 (SYNTHESIS)",
        doc_kind="TECHNICAL MONOGRAPH / SYSTEM ARCHITECTURE PLATE",
        dwg_no="R128-ST-004 REV. 4.1",
        extra_meta="1:1 TRUE AXIAL (0.54 px/m)",
    )

    # Coordinate transform for main elevation (1:1 isotropic true scale!)
    # z=0 at x=215, scale=0.545 px/m -> z=1850 at x=1223
    sc = 0.545
    x0 = 215.0
    yc = 328.0

    def zx(z: float) -> float:
        return x0 + z * sc

    # --- 1. Centerline & 13.3° Shadow Cone (TRUE GEOMETRY) ---
    svg.line(zx(-55), yc, zx(1940), yc, stroke=INK_FAINT, sw=0.75, dash="10,4,2,4")
    z_cone_end = 1835.0
    r_cone_end = spec.cone_radius(z_cone_end) * sc
    # Draw exact dashed 13.3° shadow cone lines from z=0 (reactor core center)
    svg.line(zx(0), yc, zx(z_cone_end), yc - r_cone_end, stroke=INK, sw=1.15, dash="7,5")
    svg.line(zx(0), yc, zx(z_cone_end), yc + r_cone_end, stroke=INK, sw=1.15, dash="7,5")
    # Label along top cone line in clean open space above Industrial Bay
    ang_deg = -spec.cone_half_angle_deg
    svg.text(zx(735), yc - spec.cone_radius(735) * sc - 9, "13.7° SHADOW CONE (ALL MASS ENCLOSED)",
             size=9.5, weight="bold", anchor="middle", family=FONT_NARROW, rotate=ang_deg)

    # --- 2. Reactor Core (z = 0..35 m) & Shadow Shield (z = 35..45 m) ---
    # Draw slightly detailed reactor vessel spanning z = -30..35 (core centered around z=0)
    rx1, rx2 = zx(-32), zx(34)
    svg.rect(rx1, yc - 24, rx2 - rx1, 48, fill=FILL_LIGHT, stroke=INK, sw=1.5, rx=8)
    svg.rect(rx1 + 6, yc - 17, rx2 - rx1 - 12, 34, fill=FILL_MID, stroke=INK, sw=0.9, rx=4)
    for ry in (-11, -5, 0, 5, 11):
        svg.line(rx1 + 8, yc + ry, rx2 - 8, yc + ry, stroke=INK_SOFT, sw=0.65)
    # Shadow shield conical frustum (z = 34..68 visually legible with layered pack)
    sh1, sh2 = zx(34), zx(66)
    svg.polygon([
        (sh1, yc - 16), (sh2, yc - 24), (sh2, yc + 24), (sh1, yc + 16),
    ], fill="url(#hatch-shield)", stroke=INK, sw=1.5)
    svg.line(sh1 + 6, yc - 17.5, sh1 + 6, yc + 17.5, stroke=INK, sw=1.0)
    svg.line(sh2 - 5, yc - 22.8, sh2 - 5, yc + 22.8, stroke=INK, sw=1.0)

    # --- 3. 1,000 m HVDC Boom Truss (z = 66..963 m) ---
    draw_truss_h(svg, sh2, zx(963), yc, half_h=9.5, bays=28, sw=0.95)
    # HVDC twin bus lines along boom
    svg.line(sh2, yc - 3.5, zx(963), yc - 3.5, stroke=INK, sw=0.7)
    svg.line(sh2, yc + 3.5, zx(963), yc + 3.5, stroke=INK, sw=0.7)

    # --- 4. Loop 3 Radiator (z = 260..650 m, 350°C, 71,300 m²) ---
    r3_1 = (spec.cone_radius(spec.z_loop3[0]) - 8.0) * sc
    r3_2 = (spec.cone_radius(spec.z_loop3[1]) - 12.0) * sc
    draw_radiator_wing_pair(
        svg, zx(spec.z_loop3[0]), zx(spec.z_loop3[1]), yc,
        inner_gap=11.0, r1=r3_1, r2=r3_2, n_ribs=18, n_spars=2, fill=FILL_LIGHT,
    )

    # --- 5. Zero-g Industrial & D-T Fuel Processing Bay (z = 680..940 m) ---
    ix1, ix2 = zx(700), zx(925)
    # Upper processing refinery modules & cracking stacks
    svg.rect(ix1 + 10, yc - 34, 48, 22, fill=FILL_MID, stroke=INK, sw=1.1, rx=2)
    svg.rect(ix1 + 64, yc - 30, 44, 18, fill=FILL_LIGHT, stroke=INK, sw=1.1, rx=2)
    for cx in (ix1 + 22, ix1 + 42, ix1 + 78, ix1 + 96):
        svg.line(cx, yc - 34, cx, yc - 10, stroke=INK_SOFT, sw=0.7)
    # Lower spherical cryo tanks & bulk tanker berths
    svg.rect(ix1 + 8, yc + 11, 102, 16, fill=FILL_LIGHT, stroke=INK, sw=1.0)
    for cx in (ix1 + 28, ix1 + 56, ix1 + 86):
        svg.circle(cx, yc + 35, 12.5, fill="#FFFFFF", stroke=INK, sw=1.15)
        svg.circle(cx, yc + 35, 8.5, fill=FILL_LIGHT, stroke=INK_SOFT, sw=0.55)
    # Docked bulk tanker silhouette below industrial bay
    draw_colony_ship_h(svg, ix1 + 58, yc + 62, length=74, beam=12, facing_right=False)
    svg.line(ix1 + 44, yc + 47, ix1 + 44, yc + 56, stroke=INK, sw=1.1)
    svg.line(ix1 + 72, yc + 47, ix1 + 72, yc + 56, stroke=INK, sw=1.1)

    # --- 6. Central Unpressurized Hub & 1g Habitat Ring (z = 963..1037 m) ---
    rx_left = zx(spec.z_ring_center - spec.ring_axial_width / 2.0)
    rx_right = zx(spec.z_ring_center + spec.ring_axial_width / 2.0)
    rw = rx_right - rx_left
    r_outer = spec.ring_radius * sc
    r_inner = (spec.ring_radius - spec.ring_radial_depth) * sc

    # Vertical spokes behind hub (top & bottom)
    draw_truss_v(svg, zx(spec.z_ring_center), yc - r_inner, yc - 18, half_w=8.5, bays=7, sw=0.85)
    draw_truss_v(svg, zx(spec.z_ring_center), yc + 18, yc + r_inner, half_w=8.5, bays=7, sw=0.85)

    # Spoke D lower-g industrial & fuel modules mounted along lower spoke (0.13-0.85 g)
    for my in (yc + 34, yc + 52, yc + 70, yc + 88):
        svg.rect(zx(spec.z_ring_center) - 18, my - 6.5, 11, 13, fill=FILL_MID, stroke=INK, sw=0.85, rx=2)
        svg.circle(zx(spec.z_ring_center) + 14, my, 5.8, fill="#FFFFFF", stroke=INK, sw=0.85)

    # Habitat ring outer shell (top & bottom 80 m × 36 m armored cutaway showing D0, D1-D4 core & Partial D5 coffer bay!)
    svg.rect(rx_left, yc - r_outer, rw, 2 * r_outer, fill="none", stroke=INK, sw=1.6, rx=4)
    # Top hull block cutaway (outer keel at top, Partial D5 coffer opening facing inward at bottom)
    top_h = r_outer - r_inner
    svg.rect(rx_left, yc - r_outer, rw, top_h, fill="url(#hatch45)", stroke=INK, sw=1.6, rx=2.5)
    # Habitable core D1-D4 inside top cutaway + Partial D5 coffer recess at inner edge
    hab_pad_x = rw * (3.0 / 80.0)
    hab_top_y = yc - r_outer + top_h * (8.44 / 36.0)
    hab_h = top_h * (18.0 / 36.0)
    coffer_w = rw * (46.0 / 80.0)
    coffer_h = top_h * (7.36 / 36.0)
    svg.rect(rx_left + hab_pad_x, hab_top_y, rw - 2 * hab_pad_x, hab_h, fill="#FFFFFF", stroke=INK, sw=0.85)
    svg.rect(rx_left + (rw - coffer_w) / 2.0, yc - r_inner - coffer_h, coffer_w, coffer_h + 0.5,
             fill="#FFFFFF", stroke=INK, sw=0.85)

    # Bottom hull block cutaway (outer keel at bottom, Partial D5 coffer opening facing inward at top)
    svg.rect(rx_left, yc + r_inner, rw, top_h, fill="url(#hatch45)", stroke=INK, sw=1.6, rx=2.5)
    hab_bot_y = yc + r_outer - top_h * (8.44 / 36.0) - hab_h
    svg.rect(rx_left + hab_pad_x, hab_bot_y, rw - 2 * hab_pad_x, hab_h, fill="#FFFFFF", stroke=INK, sw=0.85)
    svg.rect(rx_left + (rw - coffer_w) / 2.0, yc + r_inner - 0.5, coffer_w, coffer_h + 0.5,
             fill="#FFFFFF", stroke=INK, sw=0.85)

    # Internal lane/deck grid lines inside top & bottom habitable cores
    for y_base in (hab_top_y, hab_bot_y):
        for k in range(1, 6):
            lx = rx_left + hab_pad_x + k * (rw - 2 * hab_pad_x) / 6.0
            svg.line(lx, y_base, lx, y_base + hab_h, stroke=INK_SOFT, sw=0.45)
        svg.line(rx_left + hab_pad_x, y_base + hab_h * 0.5, rx_right - hab_pad_x, y_base + hab_h * 0.5, stroke=INK_SOFT, sw=0.45)

    # Central unpressurized bearing hub
    svg.rect(rx_left - 4, yc - 18, rw + 8, 36, fill=FILL_MID, stroke=INK, sw=1.35, rx=3)
    svg.rect(rx_left + 5, yc - 12, rw - 10, 24, fill="#FFFFFF", stroke=INK, sw=0.85)

    # --- 7. 30 m Transfer Ring (z = 1045..1065 m) ---
    tx1, tx2 = zx(spec.z_transfer_ring[0]), zx(spec.z_transfer_ring[1])
    tr_r = spec.transfer_ring_radius * sc
    # Connecting neck from hub
    svg.rect(rx_right + 4, yc - 9, tx1 - (rx_right + 4), 18, fill=FILL_LIGHT, stroke=INK, sw=1.0)
    # Transfer ring side profile
    svg.rect(tx1, yc - tr_r, tx2 - tx1, 2 * tr_r, fill=FILL_MID, stroke=INK, sw=1.4, rx=2.5)
    svg.rect(tx1 + 2.5, yc - tr_r + 4, tx2 - tx1 - 5, 2 * tr_r - 8, fill="#FFFFFF", stroke=INK_SOFT, sw=0.7)

    # --- 8. 165 m Unobstructed 360° Spin-Match Clearance Drum (z = 1065..1230 m) ---
    cx1, cx2 = zx(spec.z_clearance_drum[0]), zx(spec.z_clearance_drum[1])
    drum_r = 66.0  # schematic free-flight envelope height
    svg.rect(cx1 + 2, yc - drum_r, (cx2 - cx1) - 4, 2 * drum_r,
             fill="url(#clear-hatch)", stroke=INK_FAINT, sw=0.85, dash="4,3", opacity=0.85)
    # Bare 12 m central spine truss running through clearance drum
    draw_truss_h(svg, tx2, cx2, yc, half_h=5.2, bays=9, sw=0.8)
    # Dashed shuttle transfer arc inside drum (from aft shuttle bay to transfer ring)
    svg.path(
        f"M {cx2 - 2:.1f} {yc + 16:.1f} Q {0.5 * (cx1 + cx2):.1f} {yc + 44:.1f} {tx2 + 2:.1f} {yc + tr_r - 3:.1f}",
        stroke=INK, sw=1.1, dash="3,2.5", marker_end="arrow-sm",
    )

    # --- 9. Inboard 0g Passenger Docking Complex (z = 1230..1380 m) ---
    dx1, dx2 = zx(spec.z_dock_complex[0]), zx(spec.z_dock_complex[1])
    d_mid = 0.5 * (dx1 + dx2)
    # Aft-facing shuttle launch & recovery bays (z = 1230..1268)
    svg.polygon([
        (dx1, yc - 22), (dx1 + 22, yc - 14), (dx1 + 22, yc + 14), (dx1, yc + 22),
    ], fill=FILL_LIGHT, stroke=INK, sw=1.25)
    svg.rect(dx1, yc - 21, 14, 10, fill=FILL_MID, stroke=INK, sw=0.9)
    svg.rect(dx1, yc + 11, 14, 10, fill=FILL_MID, stroke=INK, sw=0.9)

    # Main docking hub spine with hatched armored quad-redundant coolant core
    svg.rect(dx1 + 14, yc - 13, (dx2 - dx1) - 14, 26, fill=FILL_LIGHT, stroke=INK, sw=1.35)
    svg.rect(dx1 + 18, yc - 6.5, (dx2 - dx1) - 22, 13, fill="url(#hatch45)", stroke=INK, sw=1.0)

    # Radial stand-off docking pylons + 2 visiting passenger/colony ships (top & bottom)
    for sign in (-1.0, 1.0):
        # Twin angled stand-off truss arms
        svg.polygon([
            (d_mid - 14, yc + sign * 13), (d_mid - 6, yc + sign * 48),
            (d_mid + 2, yc + sign * 48), (d_mid - 4, yc + sign * 13),
        ], fill=FILL_MID, stroke=INK, sw=0.9)
        svg.polygon([
            (d_mid + 16, yc + sign * 13), (d_mid + 8, yc + sign * 48),
            (d_mid + 16, yc + sign * 48), (d_mid + 24, yc + sign * 13),
        ], fill=FILL_MID, stroke=INK, sw=0.9)
        # Docking collar ring
        svg.rect(d_mid - 10, yc + sign * 48 - 2.5, 28, 5, fill=FILL_DARK, stroke=INK, sw=0.85)
        # Docked passenger/colony liner
        draw_colony_ship_h(svg, d_mid + 4, yc + sign * 59, length=68, beam=12.5, facing_right=True)

    # --- 10. Thermal Buffer & TRRJ Tracking Collar (z = 1380..1440 m) ---
    trrj_x1, trrj_x2 = zx(spec.z_trrj_zone[0]), zx(spec.z_trrj_zone[1])
    trrj_xc = zx(spec.z_trrj_collar)
    draw_truss_h(svg, dx2, trrj_x2, yc, half_h=7.5, bays=4, sw=0.9)
    # Thermal baffle shield disk
    svg.rect(trrj_x1 + 3, yc - 20, 4.5, 40, fill=FILL_DARK, stroke=INK, sw=1.1)
    # Prominent TRRJ Rotary Joint Collar
    svg.rect(trrj_xc - 6.5, yc - 16, 13, 32, fill=FILL_MID, stroke=INK, sw=1.45, rx=2)
    svg.line(trrj_xc, yc - 16, trrj_xc, yc + 16, stroke=INK, sw=1.1)
    svg.rect(trrj_xc - 3.5, yc - 20, 7, 4, fill=INK, stroke="none", sw=0)
    svg.rect(trrj_xc - 3.5, yc + 16, 7, 4, fill=INK, stroke="none", sw=0)

    # --- 11. Outboard Single-Plane Radiator Mast (Loops 2 & 1, z = 1440..1825 m) ---
    draw_truss_h(svg, trrj_x2, zx(spec.z_loop1[1]), yc, half_h=7.5, bays=18, sw=0.9)
    # Loop 2 (127°C, 157,400 m², z = 1440..1680) — strictly inside cone!
    r2_1 = (spec.cone_radius(spec.z_loop2[0]) - 15.0) * sc
    r2_2 = (spec.cone_radius(spec.z_loop2[1]) - 15.0) * sc
    draw_radiator_wing_pair(
        svg, zx(spec.z_loop2[0]), zx(spec.z_loop2[1]), yc,
        inner_gap=9.5, r1=r2_1, r2=r2_2, n_ribs=16, n_spars=4, fill=FILL_LIGHT,
    )
    # Inter-loop thermal break baffle (z = 1680..1700)
    tmid = zx(1690.0)
    svg.rect(tmid - 2.5, yc - 16, 5, 32, fill=FILL_DARK, stroke=INK, sw=1.0)
    # Loop 1 (7°C, 93,800 m², z = 1700..1825) — strictly inside cone!
    r1_1 = (spec.cone_radius(spec.z_loop1[0]) - 16.0) * sc
    r1_2 = (spec.cone_radius(spec.z_loop1[1]) - 16.0) * sc
    draw_radiator_wing_pair(
        svg, zx(spec.z_loop1[0]), zx(spec.z_loop1[1]), yc,
        inner_gap=9.5, r1=r1_1, r2=r1_2, n_ribs=9, n_spars=4, fill="#FFFFFF",
    )

    # --- 12. Forward Comms / Flare Sensor Boom (z = 1825..1850 m) ---
    tip_x1, tip_x2 = zx(spec.z_loop1[1]), zx(spec.z_tip + 35)
    svg.rect(tip_x1, yc - 4.5, 16, 9, fill=FILL_MID, stroke=INK, sw=1.0)
    svg.line(tip_x1 + 16, yc, tip_x2, yc, stroke=INK, sw=1.3)
    svg.path(f"M {tip_x1 + 22:.1f} {yc - 11:.1f} Q {tip_x1 + 17:.1f} {yc:.1f} {tip_x1 + 22:.1f} {yc + 11:.1f}",
             stroke=INK, sw=1.2)
    # Rightward Celestial Pole Axis Arrow
    svg.line(tip_x2 + 8, yc, tip_x2 + 82, yc, stroke=INK, sw=1.6, marker_end="arrow")
    svg.text(tip_x2 + 90, yc - 10, "CELESTIAL POLE\n(INERTIALLY FIXED\nSPIN AXIS)",
             size=10.5, weight="bold", anchor="start", family=FONT_NARROW)
    svg.text(tip_x2 + 90, yc + 44, "ROSS 128 & PLANET\n~90° OFF AXIS\n(TRRJ EDGE-ON)",
             size=9.5, weight="normal", anchor="start", fill=INK_SOFT, family=FONT_NARROW)

    # --- 13. Elevation Callouts & Dimension Lines (ZERO OVERLAP) ---
    svg.leader((zx(-2), yc - 24), (zx(-20), yc - 84), (zx(-60), yc - 84),
               "REACTOR CORE\n1,333 MWth", anchor="end")
    svg.leader((zx(50), yc - 21), (zx(75), yc - 104), (zx(98), yc - 104),
               "SHADOW SHIELD\n355 t (2.70 m PACK)", anchor="start")
    svg.leader((zx(455), yc - 0.5 * (r3_1 + r3_2)), (zx(410), yc - 134), (zx(390), yc - 134),
               "LOOP 3: 350°C / 71,300 m²\n(FIXED BOOM FINS)", anchor="end")
    svg.leader((zx(370), yc + 9.5), (zx(315), yc + 114), (zx(295), yc + 114),
               "1,000 m BOOM\n(250 kV HVDC)", anchor="end")
    svg.leader((zx(780), yc + 66), (zx(710), yc + 150), (zx(688), yc + 150),
               "ZERO-G INDUSTRIAL &\nD-T FUEL BAY (350 MWe)\n& BULK TANKER BERTHS", anchor="end")

    # Ring vertical exterior diameter & axial width dimensions
    svg.dim_v(rx_left - 20, yc - r_outer, yc + r_outer, "464 m EXT.\n(447.1 m D1)", ext_x=rx_left - 3, size=8.6, side="left")
    svg.dim_h(rx_left, rx_right, yc + r_outer + 22, "80 m", ext_y=yc + r_outer + 4, size=9.5, label_above=False)

    # Spoke D callout
    svg.leader((zx(spec.z_ring_center) - 18, yc + 86), (zx(910), yc + 188), (zx(892), yc + 188),
               "SPOKE D LOWER-g\nINDUSTRIAL & FUEL\nMODULES (0.134–0.85 g)", anchor="end")

    # Transfer ring callout
    svg.leader((0.5 * (tx1 + tx2), yc + tr_r), (zx(1082), yc + 96), (zx(1088), yc + 96),
               "30 m TRANSFER\nRING (0.134 g)", anchor="start")

    # 165 m clearance drum dimension & callout (well separated!)
    svg.dim_h(cx1, cx2, yc - drum_r - 16, "165 m", ext_y=yc - drum_r - 2, size=9.5, label_above=True)
    svg.text(0.5 * (cx1 + cx2), yc - drum_r - 66,
             "UNOBSTRUCTED\n360° SPIN-MATCH\nCLEARANCE DRUM",
             size=8.6, weight="bold", anchor="middle", family=FONT_NARROW, bg_pad=1.5)

    # Inboard Docking Complex top callout (cleanly above, no crossing!)
    svg.leader((d_mid + 4, yc - 67), (d_mid + 4, yc - 180), (d_mid + 4, yc - 188),
               "INBOARD 0g PASSENGER\nDOCKING COMPLEX\n(SHIPS SHOWN ROTATED 90°)", anchor="middle", size=9.0, bg_pad=1.0)
    # Armored coolant core bottom callout (cleanly inside cone, above bottom dashed line!)
    svg.leader((d_mid + 18, yc + 13), (d_mid - 16, yc + 122), (d_mid - 22, yc + 122),
               "ARMORED QUAD-REDUNDANT\nCOOLANT CORE", anchor="end", size=9.2)
    # TRRJ Collar bottom callout (EXACTLY pointing to TRRJ collar at z=1412, text cleanly below cone!)
    svg.leader((trrj_xc, yc + 20), (trrj_xc - 28, yc + 198), (trrj_xc - 40, yc + 198),
               "TRRJ COLLAR\n(1 REV / 9.87 d)", anchor="end")

    # Loop 2 (above-left in clean whitespace) & Loop 1 (above-right in clean whitespace)
    svg.leader((zx(1515), yc - r2_1 - 12), (zx(1455), yc - 242), (zx(1435), yc - 242),
               "LOOP 2: 127°C / 157,400 m²\n(SINGLE FLAT PLANE)", anchor="end")
    svg.leader((zx(1795), yc - r1_2 + 10), (zx(1855), yc - 252), (zx(1875), yc - 252),
               "LOOP 1: 7°C / 93,800 m²\n(TWO-PHASE NH₃)", anchor="start")

    # Axial scale bar under elevation (cleanly below cone tip!)
    sb_y = 569.0
    svg.line(zx(0), sb_y, zx(1850), sb_y, stroke=INK_SOFT, sw=0.8)
    for zm in (0, 500, 1000, 1230, 1440, 1850):
        xx = zx(zm)
        svg.line(xx, sb_y - 4, xx, sb_y + 4, stroke=INK_SOFT, sw=0.9)
        svg.text(xx, sb_y + 13, f"{zm:,} m" if zm else "z = 0", size=8.4, anchor="middle", fill=INK_SOFT, family=FONT_MONO)

    # =========================================================================
    # BOTTOM INSET 1: AXIAL VIEW (FROM FORWARD POLE)
    # =========================================================================
    bx1, by1, bw1, bh1 = 40.0, 588.0, 476.0, 272.0
    svg.rect(bx1, by1, bw1, bh1, fill="#FFFFFF", stroke=INK, sw=1.35)
    svg.text(bx1 + 12, by1 + 21, "AXIAL VIEW (FROM FORWARD POLE — HUB NTS)", size=11.6, weight="bold", family=FONT_NARROW)

    acx, acy = bx1 + 228.0, by1 + 148.0
    ar_out, ar_in, ar_tr = 94.0, 79.4, 17.5

    # Shaded safe radial approach hemispheres (±65° around horizontal, leaving ±25° keep-out around vertical TRRJ plane)
    for side in (-1, 1):
        a1 = math.radians(-62 if side == 1 else 118)
        a2 = math.radians(62 if side == 1 else 242)
        ro_h = ar_out + 16.0
        p1x, p1y = acx + ro_h * math.cos(a1), acy + ro_h * math.sin(a1)
        p2x, p2y = acx + ro_h * math.cos(a2), acy + ro_h * math.sin(a2)
        svg.path(f"M {p1x:.1f} {p1y:.1f} A {ro_h:.1f} {ro_h:.1f} 0 0 1 {p2x:.1f} {p2y:.1f}",
                 stroke=INK_SOFT, sw=1.1, dash="4,3", marker_start="arrow-sm-start", marker_end="arrow-sm")

    # Vertical dashed TRRJ radiator plane line across the entire axial inset
    svg.line(acx, by1 + 32, acx, by1 + bh1 - 12, stroke=INK, sw=1.1, dash="6,3.5")

    # Outer & inner ring circles
    svg.circle(acx, acy, ar_out, fill=FILL_LIGHT, stroke=INK, sw=1.45)
    svg.circle(acx, acy, ar_in, fill="#FFFFFF", stroke=INK, sw=1.15)
    # 48 subtle sector ticks
    for s in range(48):
        ang = math.radians(s * 7.5)
        svg.line(
            acx + ar_in * math.cos(ang), acy + ar_in * math.sin(ang),
            acx + ar_out * math.cos(ang), acy + ar_out * math.sin(ang),
            stroke=INK_FAINT, sw=0.45,
        )

    # Four spokes (A=top, B=right, C=bottom, D=left)
    draw_truss_v(svg, acx, acy - ar_in, acy - ar_tr, half_w=3.8, bays=8, sw=0.65)
    draw_truss_v(svg, acx, acy + ar_tr, acy + ar_in, half_w=3.8, bays=8, sw=0.65)
    draw_truss_h(svg, acx + ar_tr, acx + ar_in, acy, half_h=3.8, bays=8, sw=0.65)
    draw_truss_h(svg, acx - ar_in, acx - ar_tr, acy, half_h=3.8, bays=8, sw=0.65)

    # Spoke D modules (left spoke)
    for dx_off in (-72, -60, -48, -36):
        svg.rect(acx + dx_off - 4, acy - 12, 8, 7, fill=FILL_MID, stroke=INK, sw=0.7, rx=1.5)
        svg.rect(acx + dx_off - 4, acy + 5, 8, 7, fill=FILL_MID, stroke=INK, sw=0.7, rx=1.5)

    # 30 m Transfer Ring & central unpressurized hub
    svg.circle(acx, acy, ar_tr, fill=FILL_MID, stroke=INK, sw=1.25)
    svg.circle(acx, acy, ar_tr - 4.5, fill="#FFFFFF", stroke=INK, sw=0.85)
    svg.circle(acx, acy, 5.5, fill=FILL_LIGHT, stroke=INK, sw=0.9)

    # Axial Inset Labels
    svg.text(acx + 6, by1 + 43, "SPOKE A (0°)", size=9.2, weight="bold", anchor="start", family=FONT_NARROW)
    svg.text(acx + ar_out + 22, acy + 3, "SPOKE B\n(90°)", size=9.2, weight="bold", anchor="start", family=FONT_NARROW)
    svg.text(acx + 6, by1 + bh1 - 16, "SPOKE C (180°)", size=9.2, weight="bold", anchor="start", family=FONT_NARROW)
    svg.text(bx1 + 14, acy - 2, "SPOKE D\n(270°, S34–39)", size=9.2, weight="bold", anchor="start", family=FONT_NARROW)
    svg.leader((acx, by1 + 52), (bx1 + 115, by1 + 52), (bx1 + 106, by1 + 52),
               "OUTBOARD TRRJ\nRADIATOR PLANE", anchor="end", size=8.6)
    svg.leader((acx - ar_out - 15, acy + 42), (bx1 + 98, by1 + 216), (bx1 + 94, by1 + 216),
               "SAFE RADIAL\nAPPROACH\nHEMISPHERES", anchor="end", size=8.6)
    svg.leader((acx + ar_tr * 0.72, acy + ar_tr * 0.72), (acx + 116, by1 + 228), (acx + 120, by1 + 228),
               "30 m TRANSFER\nRING (0.134 g)", anchor="start", size=8.6)
    svg.leader((acx + 6, acy - ar_tr - 2), (acx + 116, by1 + 78), (acx + 120, by1 + 78),
               "PASSENGER\nSHUTTLE PORTS", anchor="start", size=8.6)

    # =========================================================================
    # BOTTOM INSET 2: INBOARD 0g DOCKING COMPLEX (DETAIL)
    # =========================================================================
    bx2, by2, bw2, bh2 = 532.0, 588.0, 536.0, 272.0
    svg.rect(bx2, by2, bw2, bh2, fill="#FFFFFF", stroke=INK, sw=1.35)
    svg.text(bx2 + 12, by2 + 21, "INBOARD 0g DOCKING COMPLEX & TRRJ INTERFACE (DETAIL)", size=12.0, weight="bold", family=FONT_NARROW)

    dyc = by2 + 148.0
    # Left bare spine from 165 m clearance drum
    draw_truss_h(svg, bx2 + 24, bx2 + 124, dyc, half_h=10.5, bays=6, sw=0.9)
    # Aft-facing shuttle launch & recovery bays
    svg.polygon([
        (bx2 + 120, dyc - 42), (bx2 + 178, dyc - 22), (bx2 + 178, dyc + 22), (bx2 + 120, dyc + 42),
    ], fill=FILL_LIGHT, stroke=INK, sw=1.35)
    # Upper & lower bay hangars
    svg.polygon([(bx2 + 122, dyc - 40), (bx2 + 160, dyc - 27), (bx2 + 160, dyc - 12), (bx2 + 122, dyc - 16)],
                fill=FILL_MID, stroke=INK, sw=1.0)
    svg.polygon([(bx2 + 122, dyc + 40), (bx2 + 160, dyc + 27), (bx2 + 160, dyc + 12), (bx2 + 122, dyc + 16)],
                fill=FILL_MID, stroke=INK, sw=1.0)
    # Small departing shuttle exiting left into clearance drum
    svg.polygon([(bx2 + 95, dyc - 32), (bx2 + 114, dyc - 36), (bx2 + 114, dyc - 26), (bx2 + 95, dyc - 28)],
                fill="#FFFFFF", stroke=INK, sw=0.95)
    svg.line(bx2 + 92, dyc - 30, bx2 + 54, dyc - 36, stroke=INK, sw=0.9, dash="3,2", marker_end="arrow-sm")

    # Main central docking hub drum + cutaway quad-redundant armored coolant core
    svg.rect(bx2 + 178, dyc - 24, 178, 48, fill=FILL_LIGHT, stroke=INK, sw=1.4)
    svg.rect(bx2 + 186, dyc - 13, 162, 26, fill="url(#hatch45)", stroke=INK, sw=1.05)
    # Four parallel armored coolant pipes visible inside core cutaway
    for py in (-8, -2.7, 2.7, 8):
        svg.line(bx2 + 186, dyc + py, bx2 + 348, dyc + py, stroke=INK, sw=1.35)

    # Radial stand-off pylons & 2 docked visiting colony ships (top & bottom)
    px_c = bx2 + 256.0
    for sign in (-1.0, 1.0):
        svg.polygon([
            (px_c - 26, dyc + sign * 24), (px_c - 12, dyc + sign * 68),
            (px_c + 2, dyc + sign * 68), (px_c - 8, dyc + sign * 24),
        ], fill=FILL_MID, stroke=INK, sw=1.0)
        svg.polygon([
            (px_c + 26, dyc + sign * 24), (px_c + 12, dyc + sign * 68),
            (px_c + 26, dyc + sign * 68), (px_c + 40, dyc + sign * 24),
        ], fill=FILL_MID, stroke=INK, sw=1.0)
        svg.rect(px_c - 16, dyc + sign * 68 - 3.5, 44, 7, fill=FILL_DARK, stroke=INK, sw=0.95)
        draw_colony_ship_h(svg, px_c + 8, dyc + sign * 84, length=124, beam=20, facing_right=True)

    # Thermal standoff + TRRJ Collar + root of Loop 2 on right
    draw_truss_h(svg, bx2 + 356, bx2 + 462, dyc, half_h=12, bays=4, sw=0.95)
    svg.rect(bx2 + 368, dyc - 34, 7, 68, fill=FILL_DARK, stroke=INK, sw=1.2)
    svg.rect(bx2 + 404, dyc - 26, 22, 52, fill=FILL_MID, stroke=INK, sw=1.5, rx=3)
    svg.line(bx2 + 415, dyc - 26, bx2 + 415, dyc + 26, stroke=INK, sw=1.2)
    # Root edge of Loop 2 radiator mast at far right of inset
    svg.rect(bx2 + 462, dyc - 95, 52, 82, fill=FILL_LIGHT, stroke=INK, sw=1.2)
    svg.rect(bx2 + 462, dyc + 13, 52, 82, fill=FILL_LIGHT, stroke=INK, sw=1.2)
    for rx in (475, 488, 501):
        svg.line(bx2 + rx, dyc - 95, bx2 + rx, dyc - 13, stroke=INK_SOFT, sw=0.6)
        svg.line(bx2 + rx, dyc + 13, bx2 + rx, dyc + 95, stroke=INK_SOFT, sw=0.6)

    # Inset 2 labels
    svg.text(bx2 + 24, dyc - 18, "← 165 m DRUM", size=8.0, weight="bold", fill=INK_SOFT, family=FONT_NARROW)
    svg.leader((bx2 + 136, dyc - 34), (bx2 + 106, by2 + 62), (bx2 + 102, by2 + 62),
               "SHUTTLE\nLAUNCH BAYS", anchor="end", size=9.0)
    svg.leader((bx2 + 292, dyc - 5), (bx2 + 360, by2 + 62), (bx2 + 364, by2 + 62),
               "QUAD-REDUNDANT\nARMORED COOLANT\nCORE (LOOPS 1 & 2)", anchor="start", size=8.8)
    svg.leader((bx2 + 210, dyc + 84), (bx2 + 148, by2 + 234), (bx2 + 144, by2 + 234),
               "VISITING PASSENGER / COLONY SHIPS\n(≤0.1 m/s; ROTATED 90°, TRUE ±x ⊥ TO FIN)", anchor="end", size=8.4)
    svg.leader((bx2 + 415, dyc + 26), (bx2 + 415, by2 + 236), (bx2 + 415, by2 + 242),
               "TRRJ COLLAR\n(1 REV / 9.87 d)", anchor="middle", size=8.8)
    svg.text(bx2 + 488, dyc + 4, "LOOP 2", size=8.5, weight="bold", anchor="middle", family=FONT_NARROW)

    # =========================================================================
    # BOTTOM INSET 3: ARMORED HULL SECTION (80 m × 36 m EXT. | 74 m × 18 m D1–D4)
    # =========================================================================
    bx3, by3, bw3, bh3 = 1084.0, 588.0, 476.0, 272.0
    svg.rect(bx3, by3, bw3, bh3, fill="#FFFFFF", stroke=INK, sw=1.35)
    svg.text(bx3 + 12, by3 + 21, "HULL SECTION (80 m × 36 m EXT. | 74 m × 18 m D1–D4) — 48 MODULES", size=10.6, weight="bold", family=FONT_NARROW)

    # True-proportion 80 m × 36 m exterior cross-section (scale: 4.05 px/m -> 324.0 × 145.8 px)
    sc_h = 4.05
    hw = 80.0 * sc_h          # 324.0 px
    hh = 36.0 * sc_h          # 145.8 px
    hx = bx3 + 64.0
    hy = by3 + 64.0           # y=hy is R_in=196.0 m (Partial D5 inner coffer rim), y=hy+hh is R_out=232.0 m (Outer keel)

    # Key radial boundaries measured inward from top (R_in = 196.0 m -> y = hy):
    y_coffer_floor = hy + 7.36 * sc_h        # R = 203.36 m (coffer bay floor / skylight glazing plane)
    y_d4_top = hy + 9.56 * sc_h              # R = 205.56 m (D4 ceiling)
    y_d1_bot = hy + 27.56 * sc_h             # R = 223.56 m (D1 floor, 1.00 g)
    y_d0_bot = hy + 30.06 * sc_h             # R = 226.06 m (D0 technical bilge floor, 1.01 g)
    y_shield_bot = hy + 32.56 * sc_h         # R = 228.56 m (outer 4.5 t/m² shield boundary)
    y_keel_bot = hy + hh                     # R = 232.00 m (outer beveled armor keel)

    side_pad = 3.0 * sc_h                    # 3.0 m shielded flat-beveled sidewall per side
    sh_w = 17.0 * sc_h                       # 17.0 m Partial D5 shoulder wall per side (leaves 46 m central coffer bay!)
    ch = 2.2 * sc_h                          # 45° beveled outer armor corner chamfer

    # Outer flat-beveled modular armored hull silhouette (polygon with 45° corner chamfers & recessed central coffer bay!)
    outer_poly = [
        (hx + ch, hy),
        (hx + sh_w, hy),
        (hx + sh_w, y_coffer_floor),
        (hx + hw - sh_w, y_coffer_floor),
        (hx + hw - sh_w, hy),
        (hx + hw - ch, hy),
        (hx + hw, hy + ch),
        (hx + hw, y_keel_bot - ch),
        (hx + hw - ch, y_keel_bot),
        (hx + ch, y_keel_bot),
        (hx, y_keel_bot - ch),
        (hx, hy + ch),
    ]
    svg.polygon(outer_poly, fill="url(#hatch45)", stroke=INK, sw=1.8)

    # Outer armored exoskeleton keel band (R = 228.56..232.0 m)
    svg.line(hx + 2, y_shield_bot, hx + hw - 2, y_shield_bot, stroke=INK, sw=0.9, dash="3,2")

    # Partial D5 shoulder utility corridors inside the 17 m Stellar & Boom coffer borders
    for sx_box in (hx + side_pad, hx + hw - sh_w + 3.0):
        sw_box = sh_w - side_pad - 3.0
        svg.rect(sx_box, hy + 5.5, sw_box, (y_coffer_floor - hy) - 7.5, fill=FILL_LIGHT, stroke=INK, sw=0.85)
    svg.text(hx + sh_w * 0.52, hy + (y_coffer_floor - hy) * 0.56, "D5 UTIL", size=7.2, weight="bold", anchor="middle", family=FONT_NARROW)
    svg.text(hx + hw - sh_w * 0.52, hy + (y_coffer_floor - hy) * 0.56, "D5 UTIL", size=7.2, weight="bold", anchor="middle", family=FONT_NARROW)

    # Recessed framed D4 Skylight pane resting at the bottom of the 46 m coffered bay (R = 203.4 m)
    sky_x = hx + sh_w + 18.0
    sky_w = (hw - 2 * sh_w) - 36.0
    svg.rect(sky_x, y_coffer_floor - 3.0, sky_w, 5.2, fill="#FFFFFF", stroke=INK, sw=1.2)
    for mx in range(1, 5):
        svg.line(sky_x + mx * sky_w / 5.0, y_coffer_floor - 3.0, sky_x + mx * sky_w / 5.0, y_coffer_floor + 2.2, stroke=INK, sw=0.7)
    svg.text(hx + hw / 2.0, y_coffer_floor - 9.0, "COFFERED BAY (46 m × 7.4 m) + D4 SKYLIGHT", size=7.6, weight="bold", anchor="middle", family=FONT_NARROW)

    # Deck 0 Technical Bilge (R = 223.56..226.06 m, 2.5 m)
    iw = hw - 2 * side_pad
    svg.rect(hx + side_pad, y_d1_bot, iw, y_d0_bot - y_d1_bot, fill=FILL_MID, stroke=INK, sw=0.95)
    for k in range(1, 12):
        svg.line(hx + side_pad + k * iw / 12.0, y_d1_bot, hx + side_pad + k * iw / 12.0, y_d0_bot, stroke=INK_SOFT, sw=0.45)
    svg.text(hx + hw / 2.0, y_d0_bot - 2.0, "D0 TECH BILGE (2.5 m · KEEL · BALLAST · HVDC · NH₃)", size=6.7, weight="bold", anchor="middle", family=FONT_NARROW, bg_pad=0.8)

    # Habitable Core D1-D4 (74 m × 18 m, 6 Lanes A..F × 4 Decks)
    ih = y_d1_bot - y_d4_top
    svg.rect(hx + side_pad, y_d4_top, iw, ih, fill="#FFFFFF", stroke=INK, sw=1.25)
    lw, dh = iw / 6.0, ih / 4.0
    lane_names = ["A", "B", "C", "D", "E", "F"]
    for c in range(6):
        lx = hx + side_pad + c * lw
        if c > 0:
            svg.line(lx, y_d4_top, lx, y_d4_top + ih, stroke=INK, sw=0.9)
        svg.text(lx + lw / 2.0, hy - 5.5, f"L{lane_names[c]}", size=7.6, weight="bold", anchor="middle", family=FONT_NARROW)
        for r in range(4):
            dy = y_d4_top + r * dh
            if c == 0 and r > 0:
                svg.line(hx + side_pad, dy, hx + side_pad + iw, dy, stroke=INK, sw=0.8)
            svg.rect(lx + 3, dy + 3, lw - 6, dh - 6, fill=FILL_LIGHT if (c in (2, 3) and r == 0) else "#FFFFFF",
                     stroke=INK_FAINT, sw=0.5)

    # Dimensions & gravity gradient
    svg.dim_h(hx, hx + hw, by3 + 41, "80 m EXT.  (74 m HABITABLE: LANE A STELLAR → LANE F BOOM)", ext_y=hy - 2, size=7.8)
    svg.dim_v(hx - 16, hy, y_keel_bot, "36 m\nEXT.", ext_x=hx - 2, size=8.6, side="left")

    gx = hx + hw + 10
    svg.text(gx, hy + 10, "D5: 0.88 g", size=7.8, weight="bold", fill=INK_SOFT, family=FONT_NARROW)
    svg.text(gx, y_d4_top + 9, "D4: 0.95 g", size=8.2, weight="bold", family=FONT_NARROW)
    svg.line(gx + 22, y_d4_top + 15, gx + 22, y_d1_bot - 14, stroke=INK, sw=1.0, marker_end="arrow-sm")
    svg.text(gx, y_d1_bot - 2, "D1: 1.00 g", size=8.2, weight="bold", family=FONT_NARROW)
    svg.text(gx, y_keel_bot - 2, "D0: 1.01 g", size=7.8, weight="bold", fill=INK_SOFT, family=FONT_NARROW)

    # Bottom callouts on Hull Section (routed cleanly outside D0 bilge label!)
    svg.leader((hx + hw * 0.14, y_d1_bot - 5), (bx3 + 196, by3 + 240), (bx3 + 192, by3 + 240),
               "576 AIRTIGHT BLOCKS (D1–D4)\n48 SECTORS × 6 LANES × 4 DECKS", anchor="end", size=8.0)
    svg.leader((hx + hw * 0.84, y_keel_bot - 4), (bx3 + 356, by3 + 240), (bx3 + 360, by3 + 240),
               "4.5 t/m² BULK SHIELD\n+ KEEL ARMOR (5.9 m)", anchor="start", size=8.0)

    return svg


# =============================================================================
# 5. 3D ORTHOGRAPHIC HIDDEN-LINE PROJECTOR (FOR PLATE 2 ISOMETRIC)
# =============================================================================

Vec3 = Tuple[float, float, float]


def v_add(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def v_sub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def v_dot(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def v_cross(a: Vec3, b: Vec3) -> Vec3:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def v_norm(a: Vec3) -> Vec3:
    m = math.sqrt(v_dot(a, a))
    return (a[0] / m, a[1] / m, a[2] / m) if m > 1e-12 else (0.0, 0.0, 1.0)


class Ortho3DScene:
    """
    Lightweight 3D orthographic painter's-algorithm renderer producing crisp
    technical-pen vector SVG (white/gray occluded faces + black outlines).
    World coordinates:
      z = station spin axis (reactor at negative/0, forward pole at positive)
      x = horizontal radial axis (Spoke D at -x, Spoke B at +x)
      y = vertical radial axis (Spoke A at +y, Spoke C at -y)
    """

    def __init__(
        self,
        cam_dir: Vec3,
        up_hint: Vec3,
        origin_2d: Tuple[float, float],
        scale: float,
    ) -> None:
        self.fwd = v_norm(cam_dir)  # vector pointing FROM scene TOWARD camera
        self.right = v_norm(v_cross(up_hint, self.fwd))
        self.up = v_norm(v_cross(self.fwd, self.right))
        self.ox, self.oy = origin_2d
        self.scale = scale
        # Items: (depth, kind, payload)
        self.items: List[Tuple[float, str, dict]] = []

    def project(self, p: Vec3) -> Tuple[float, float]:
        sx = self.ox + v_dot(p, self.right) * self.scale
        sy = self.oy - v_dot(p, self.up) * self.scale
        return (sx, sy)

    def depth(self, p: Vec3) -> float:
        return v_dot(p, self.fwd)

    def add_poly(
        self, pts3: Sequence[Vec3], fill: str = "#FFFFFF",
        stroke: str = INK, sw: float = 0.85, depth_bias: float = 0.0,
    ) -> None:
        cx = sum(p[0] for p in pts3) / len(pts3)
        cy = sum(p[1] for p in pts3) / len(pts3)
        cz = sum(p[2] for p in pts3) / len(pts3)
        d = self.depth((cx, cy, cz)) + depth_bias
        pts2 = [self.project(p) for p in pts3]
        self.items.append((d, "poly", {"pts": pts2, "fill": fill, "stroke": stroke, "sw": sw}))

    def add_line(
        self, a: Vec3, b: Vec3, stroke: str = INK, sw: float = 0.9,
        dash: str = "", marker_end: str = "", depth_bias: float = 0.0,
    ) -> None:
        mid = (0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1]), 0.5 * (a[2] + b[2]))
        d = self.depth(mid) + depth_bias
        self.items.append((d, "line", {
            "p1": self.project(a), "p2": self.project(b),
            "stroke": stroke, "sw": sw, "dash": dash, "marker_end": marker_end,
        }))

    def add_sphere(
        self, center: Vec3, radius: float, fill: str = "#FFFFFF", stroke: str = INK, sw: float = 0.85,
    ) -> None:
        d = self.depth(center)
        c2 = self.project(center)
        self.items.append((d, "circle", {"c": c2, "r": radius * self.scale, "fill": fill, "stroke": stroke, "sw": sw}))

    def add_cylinder_z(
        self, z1: float, z2: float, r1: float, r2: float | None = None,
        n: int = 16, fill: str = "#FFFFFF", cap_fill: str = FILL_LIGHT, sw: float = 0.85,
    ) -> None:
        if r2 is None:
            r2 = r1
        ring1 = [(r1 * math.cos(2 * math.pi * i / n), r1 * math.sin(2 * math.pi * i / n), z1) for i in range(n)]
        ring2 = [(r2 * math.cos(2 * math.pi * i / n), r2 * math.sin(2 * math.pi * i / n), z2) for i in range(n)]
        # Side quads
        for i in range(n):
            j = (i + 1) % n
            quad = [ring1[i], ring1[j], ring2[j], ring2[i]]
            # Subtle directional shading
            nrm = v_norm(v_cross(v_sub(quad[1], quad[0]), v_sub(quad[3], quad[0])))
            shade = v_dot(nrm, self.fwd)
            f = fill if shade > 0.25 else FILL_LIGHT if shade > -0.15 else FILL_MID
            self.add_poly(quad, fill=f, stroke=INK, sw=sw)
        # End caps
        self.add_poly(ring1, fill=cap_fill, stroke=INK, sw=sw)
        self.add_poly(ring2, fill=cap_fill, stroke=INK, sw=sw)

    def add_box(
        self, cx: float, cy: float, cz: float, sx: float, sy: float, sz: float,
        fill: str = "#FFFFFF", sw: float = 0.8,
    ) -> None:
        hx, hy, hz = sx / 2.0, sy / 2.0, sz / 2.0
        v = [
            (cx + dx, cy + dy, cz + dz)
            for dx in (-hx, hx) for dy in (-hy, hy) for dz in (-hz, hz)
        ]
        faces = [
            ([v[0], v[1], v[3], v[2]], FILL_MID),
            ([v[4], v[6], v[7], v[5]], fill),
            ([v[0], v[4], v[5], v[1]], FILL_LIGHT),
            ([v[2], v[3], v[7], v[6]], fill),
            ([v[0], v[2], v[6], v[4]], FILL_MID),
            ([v[1], v[5], v[7], v[3]], FILL_LIGHT),
        ]
        for pts, f in faces:
            self.add_poly(pts, fill=f, stroke=INK, sw=sw)

    def add_torus_ring(
        self, z_center: float, r_outer: float, r_inner: float, axial_w: float,
        n_seg: int = 48, sw: float = 0.8,
    ) -> None:
        za, zb = z_center - axial_w / 2.0, z_center + axial_w / 2.0
        for i in range(n_seg):
            a0 = 2.0 * math.pi * i / n_seg
            a1 = 2.0 * math.pi * (i + 1) / n_seg
            c0, s0 = math.cos(a0), math.sin(a0)
            c1, s1 = math.cos(a1), math.sin(a1)
            # 4 faces of each rectangular torus segment
            # Front (stellar, zb)
            self.add_poly([
                (r_inner * c0, r_inner * s0, zb), (r_outer * c0, r_outer * s0, zb),
                (r_outer * c1, r_outer * s1, zb), (r_inner * c1, r_inner * s1, zb),
            ], fill="#FFFFFF", stroke=INK, sw=sw)
            # Back (boom, za)
            self.add_poly([
                (r_inner * c0, r_inner * s0, za), (r_inner * c1, r_inner * s1, za),
                (r_outer * c1, r_outer * s1, za), (r_outer * c0, r_outer * s0, za),
            ], fill=FILL_MID, stroke=INK, sw=sw * 0.85)
            # Outer rim
            self.add_poly([
                (r_outer * c0, r_outer * s0, za), (r_outer * c1, r_outer * s1, za),
                (r_outer * c1, r_outer * s1, zb), (r_outer * c0, r_outer * s0, zb),
            ], fill=FILL_LIGHT, stroke=INK, sw=sw)
            # Inner rim
            self.add_poly([
                (r_inner * c0, r_inner * s0, za), (r_inner * c0, r_inner * s0, zb),
                (r_inner * c1, r_inner * s1, zb), (r_inner * c1, r_inner * s1, za),
            ], fill=FILL_MID, stroke=INK, sw=sw * 0.85)

    def add_spoke_truss(self, angle_rad: float, r1: float, r2: float, zc: float, half_w: float = 8.0, bays: int = 8) -> None:
        ca, sa = math.cos(angle_rad), math.sin(angle_rad)
        tx, ty = -sa * half_w, ca * half_w
        # Draw as slender 3D square beam truss
        for i in range(bays):
            ra = r1 + i * (r2 - r1) / bays
            rb = r1 + (i + 1) * (r2 - r1) / bays
            pa = (ra * ca, ra * sa, zc)
            pb = (rb * ca, rb * sa, zc)
            # Front & back faces of truss bay
            q_front = [
                (pa[0] - tx, pa[1] - ty, zc + half_w),
                (pb[0] - tx, pb[1] - ty, zc + half_w),
                (pb[0] + tx, pb[1] + ty, zc + half_w),
                (pa[0] + tx, pa[1] + ty, zc + half_w),
            ]
            self.add_poly(q_front, fill="#FFFFFF", stroke=INK, sw=0.7)
            self.add_line(q_front[0], q_front[2], stroke=INK_SOFT, sw=0.55, depth_bias=0.5)
            self.add_line(q_front[1], q_front[3], stroke=INK_SOFT, sw=0.55, depth_bias=0.5)

    def add_ship_along_z(self, cx: float, cy: float, cz: float, length: float = 112.0, rad: float = 13.0, dir_z: float = 1.0) -> None:
        """3D passenger/colony liner berthed parallel to spine (±z) on ±x radial pylons."""
        n = 10
        segs = [
            (-0.50, -0.36, rad * 0.95, rad * 0.55, FILL_DARK),
            (-0.36, -0.02, rad * 0.72, rad * 0.72, FILL_MID),
            (-0.02,  0.34, rad * 1.00, rad * 1.00, "#FFFFFF"),
            ( 0.34,  0.50, rad * 1.00, rad * 0.22, FILL_LIGHT),
        ]
        for f1, f2, r1, r2, fill in segs:
            z1 = cz + dir_z * f1 * length
            z2 = cz + dir_z * f2 * length
            ring1 = [(cx + r1 * math.cos(2 * math.pi * i / n), cy + r1 * math.sin(2 * math.pi * i / n), z1) for i in range(n)]
            ring2 = [(cx + r2 * math.cos(2 * math.pi * i / n), cy + r2 * math.sin(2 * math.pi * i / n), z2) for i in range(n)]
            for i in range(n):
                j = (i + 1) % n
                self.add_poly([ring1[i], ring1[j], ring2[j], ring2[i]], fill=fill, stroke=INK, sw=0.75)

    def flush(self, svg: SvgCanvas) -> None:
        """Sort back-to-front (ascending depth) and draw into SVG."""
        self.items.sort(key=lambda item: item[0])
        for _, kind, d in self.items:
            if kind == "poly":
                svg.polygon(d["pts"], fill=d["fill"], stroke=d["stroke"], sw=d["sw"])
            elif kind == "line":
                svg.line(
                    d["p1"][0], d["p1"][1], d["p2"][0], d["p2"][1],
                    stroke=d["stroke"], sw=d["sw"], dash=d["dash"], marker_end=d["marker_end"],
                )
            elif kind == "circle":
                svg.circle(d["c"][0], d["c"][1], d["r"], fill=d["fill"], stroke=d["stroke"], sw=d["sw"])


# =============================================================================
# 6. PLATE 2 — HELICAL SPIN-MATCH & SPOKE D DETAIL (R128-ST-005 REV. 4)
# =============================================================================

def build_true_scale_station_3d(
    scene: Ortho3DScene,
    spec: StationSpec,
    include_reactor_and_boom: bool = True,
    include_ring: bool = True,
    include_far_radiators: bool = True,
) -> Tuple[List[Vec3], Vec3, Vec3]:
    """
    Build the Rev. 4 station in TRUE 1:1 physical coordinates (meters) centered
    at z_world = z - spec.z_ring_center (so Habitat Ring sits at z = 0).
    Returns (helical_pts, tangent_start, tangent_end) in world coordinates.
    """
    zc = spec.z_ring_center

    def zw(z_abs: float) -> float:
        return z_abs - zc

    def add_tapered_radiator_panel(
        z1_abs: float, z2_abs: float, inner_gap: float, r1: float, r2: float,
        n_ribs: int, n_spars: int, fill: str,
    ) -> None:
        za, zb = zw(z1_abs), zw(z2_abs)
        for sign in (-1.0, 1.0):
            pts = [
                (0.0, sign * inner_gap, za), (0.0, sign * inner_gap, zb),
                (0.0, sign * r2, zb), (0.0, sign * r1, za),
            ]
            scene.add_poly(pts, fill=fill, stroke=INK, sw=0.95)
            # Longitudinal heat-pipe manifold ribs
            for k in range(1, n_ribs):
                t = k / n_ribs
                zk = za + t * (zb - za)
                rk = r1 + t * (r2 - r1)
                scene.add_line((0.0, sign * inner_gap, zk), (0.0, sign * rk, zk),
                               stroke=INK_SOFT, sw=0.45, depth_bias=0.6)
            # Lateral structural spars
            for j in range(1, n_spars + 1):
                s = j / (n_spars + 1)
                ya = inner_gap + s * (r1 - inner_gap)
                yb = inner_gap + s * (r2 - inner_gap)
                scene.add_line((0.0, sign * ya, za), (0.0, sign * yb, zb),
                               stroke=INK, sw=0.55, depth_bias=0.6)

    if include_reactor_and_boom:
        # Reactor Core (z = 0..35 m) & Shadow Shield (z = 35..66 m)
        scene.add_cylinder_z(zw(-32.0), zw(34.0), 40.0, 40.0, n=12, fill=FILL_LIGHT, sw=0.75)
        scene.add_cylinder_z(zw(34.0), zw(66.0), 30.0, 44.0, n=12, fill=FILL_MID, sw=0.75)
        # 1,000 m HVDC Boom truss core
        scene.add_cylinder_z(zw(66.0), zw(963.0), 14.0, 14.0, n=8, fill=FILL_LIGHT, sw=0.6)
        # Loop 3 (350°C, z = 245..665 m) — true cone taper!
        add_tapered_radiator_panel(
            spec.z_loop3[0], spec.z_loop3[1], inner_gap=18.0,
            r1=spec.cone_radius(spec.z_loop3[0]) - 8.0,
            r2=spec.cone_radius(spec.z_loop3[1]) - 12.0,
            n_ribs=12, n_spars=2, fill=FILL_LIGHT,
        )
        # Zero-g Industrial & D-T Fuel Bay (z = 680..940 m) + Tanker Berths
        scene.add_box(0.0, 38.0, zw(800.0), 40.0, 34.0, 140.0, fill=FILL_MID, sw=0.7)
        for z_sph in (740.0, 800.0, 860.0):
            scene.add_sphere((0.0, -52.0, zw(z_sph)), 22.0, fill="#FFFFFF", sw=0.7)
        scene.add_ship_along_z(0.0, -102.0, zw(800.0), length=135.0, rad=14.0, dir_z=-1.0)

    if include_ring:
        # 1g Habitat Ring (true 447.1 m dia, 74 m wide, 18 m deep!)
        scene.add_torus_ring(
            0.0,
            r_outer=spec.ring_radius,
            r_inner=spec.ring_radius - spec.ring_radial_depth,
            axial_w=spec.ring_axial_width,
            n_seg=48, sw=0.65,
        )
        # 4 Spokes (A=+y, B=+x, C=-y, D=-x)
        for ang in (0.0, math.pi / 2.0, math.pi, 3.0 * math.pi / 2.0):
            scene.add_spoke_truss(
                ang, r1=spec.transfer_ring_radius, r2=spec.ring_radius - spec.ring_radial_depth,
                zc=0.0, half_w=7.5, bays=9,
            )
        # Spoke D (-x) true-scale warehouses (0.30-0.55 g) & cryo-spheres (0.60-0.85 g)
        for rx_pos in (-178.0, -155.0, -132.0):
            scene.add_sphere((rx_pos, 18.0, 0.0), 9.0, fill="#FFFFFF", sw=0.65)
            scene.add_sphere((rx_pos, -18.0, 0.0), 9.0, fill="#FFFFFF", sw=0.65)
        for rx_pos in (-104.0, -84.0, -64.0):
            scene.add_box(rx_pos, 19.0, 0.0, 16.0, 15.0, 18.0, fill=FILL_MID, sw=0.65)
            scene.add_box(rx_pos, -19.0, 0.0, 16.0, 15.0, 18.0, fill=FILL_MID, sw=0.65)

    # Central Hub & 30 m Transfer Ring (z = 1045..1065 m)
    scene.add_cylinder_z(zw(960.0), zw(1045.0), 22.0, 22.0, n=12, fill=FILL_MID, sw=0.75)
    scene.add_torus_ring(zw(1055.0), r_outer=spec.transfer_ring_radius, r_inner=22.0, axial_w=20.0, n_seg=24, sw=0.8)

    # 165 m Unobstructed 360° Spin-Match Clearance Drum (z = 1065..1230 m)
    z_drum_a, z_drum_b = zw(spec.z_clearance_drum[0]), zw(spec.z_clearance_drum[1])
    scene.add_cylinder_z(zw(1045.0), z_drum_b, 8.5, 8.5, n=10, fill=FILL_LIGHT, sw=0.7)

    # Faint clearance-drum guide rings (dashed wireframe)
    for z_abs in (1105.0, 1150.0, 1195.0):
        n_c = 24
        r_c = 54.0
        for i in range(n_c):
            a0 = 2 * math.pi * i / n_c
            a1 = 2 * math.pi * (i + 1) / n_c
            scene.add_line(
                (r_c * math.cos(a0), r_c * math.sin(a0), zw(z_abs)),
                (r_c * math.cos(a1), r_c * math.sin(a1), zw(z_abs)),
                stroke=INK_FAINT, sw=0.5, dash="3,2.5",
            )

    # TRUE 3D Helical Spin-Match Trajectory (z = 1226 -> 1060 m inside 165 m drum!)
    n_hel = 52
    hel_pts: List[Vec3] = []
    for i in range(n_hel + 1):
        t = i / n_hel
        zh = zw(1226.0 * (1.0 - t) + 1060.0 * t)
        rh = 50.0 * (1.0 - t) + spec.transfer_ring_radius * t
        ang = 0.25 + t * 2.1 * math.pi
        hel_pts.append((rh * math.cos(ang), rh * math.sin(ang), zh))
    for i in range(n_hel):
        scene.add_line(
            hel_pts[i], hel_pts[i + 1], stroke=INK, sw=1.15, dash="4,2.5",
            marker_end="arrow-sm" if i == n_hel - 1 else "", depth_bias=80.0,
        )

    # TRUE 3D Zero-Δv Tangential 6.28 m/s Release Trajectory exiting completely clear of radiators
    t_start = (0.0, -spec.transfer_ring_radius, zw(1058.0))
    t_end = (-125.0, -145.0, zw(1058.0))
    scene.add_line(t_start, t_end, stroke=INK, sw=1.25, dash="5,3", marker_end="arrow-sm", depth_bias=90.0)

    # Inboard 0g Ship Docking Complex (z = 1230..1380 m)
    z_dock_a, z_dock_b = zw(spec.z_dock_complex[0]), zw(spec.z_dock_complex[1])
    z_dock_mid = 0.5 * (z_dock_a + z_dock_b)
    # Aft-facing shuttle launch bay cone
    scene.add_cylinder_z(z_dock_a, z_dock_a + 32.0, 34.0, 22.0, n=12, fill=FILL_LIGHT, sw=0.8)
    # Main docking hub drum + armored collar frame
    scene.add_cylinder_z(z_dock_a + 32.0, z_dock_b, 20.0, 20.0, n=12, fill=FILL_MID, sw=0.8)
    # Radial stand-off pylons along ±x (PERPENDICULAR to the y-z radiator plane!)
    for sign in (-1.0, 1.0):
        scene.add_box(sign * 52.0, 0.0, z_dock_mid, 68.0, 9.0, 14.0, fill=FILL_MID, sw=0.75)
        scene.add_ship_along_z(sign * 102.0, 0.0, z_dock_mid, length=124.0, rad=14.0, dir_z=1.0)

    # Thermal Standoff & TRRJ Collar (z = 1380..1440 m)
    scene.add_cylinder_z(z_dock_b, zw(spec.z_trrj_zone[1]), 11.0, 11.0, n=10, fill=FILL_LIGHT, sw=0.75)
    z_trrj = zw(spec.z_trrj_collar)
    scene.add_cylinder_z(z_trrj - 10.0, z_trrj + 10.0, 24.0, 24.0, n=16, fill=FILL_DARK, sw=0.9)

    if include_far_radiators:
        # Mast spine + TRUE 1:1 Loop 2 & Loop 1 Single-Plane 2-Wing Fin (x=0, y-z plane!)
        scene.add_cylinder_z(zw(spec.z_trrj_zone[1]), zw(spec.z_tip), 10.0, 10.0, n=8, fill=FILL_MID, sw=0.7)
        # Loop 2 (127°C, z = 1440..1680 m) — exact cone taper!
        add_tapered_radiator_panel(
            spec.z_loop2[0], spec.z_loop2[1], inner_gap=16.0,
            r1=spec.cone_radius(spec.z_loop2[0]) - 15.0,
            r2=spec.cone_radius(spec.z_loop2[1]) - 15.0,
            n_ribs=10, n_spars=3, fill=FILL_LIGHT,
        )
        # Loop 1 (7°C, z = 1700..1825 m) — exact cone taper (visibly WIDER than Loop 2!)
        add_tapered_radiator_panel(
            spec.z_loop1[0], spec.z_loop1[1], inner_gap=16.0,
            r1=spec.cone_radius(spec.z_loop1[0]) - 16.0,
            r2=spec.cone_radius(spec.z_loop1[1]) - 16.0,
            n_ribs=6, n_spars=3, fill="#FFFFFF",
        )

    return hel_pts, t_start, t_end


def render_plate_2_detail(spec: StationSpec) -> SvgCanvas:
    svg = SvgCanvas(W, H)
    svg.draw_plate_frame(
        title="ROSS 128 b ORBITAL STATION — ÎLE DU DIABLE",
        subtitle="2.0 RPM HELICAL SPIN-MATCH DOCKING & SPOKE D LOWER-g INDUSTRY",
        doc_kind="OPERATIONAL & DOCKING DETAIL PLATE (REV. 4.1 SYNTHESIS)",
        dwg_no="R128-ST-005 REV. 4.1",
        extra_meta="TRUE 1:1 3D ISO + AXIAL",
    )

    # Three-panel layout:
    #   Top-Left:    Full station pulled-back 3/4 isometric (true 1:1 scale!)
    #   Bottom-Left: Zoomed 3/4 isometric of Transfer Ring / 165 m Drum / Docking Hub (Loop 2 clipped!)
    #   Right:       Full forward-pole Axial View (unchanged)
    lx1, ly1_top, lw1, lh1_top = 40.0, 144.0, 776.0, 348.0
    ly1_bot, lh1_bot = 504.0, 356.0
    rx1, ry1, rw1, rh1 = 832.0, 144.0, 728.0, 716.0

    # Clip paths so 3D geometry stays strictly inside its panel frame
    svg.add_def(f'<clipPath id="clip-iso-full"><rect x="{lx1 + 1:.1f}" y="{ly1_top + 28:.1f}" width="{lw1 - 2:.1f}" height="{lh1_top - 29:.1f}"/></clipPath>')
    svg.add_def(f'<clipPath id="clip-iso-zoom"><rect x="{lx1 + 1:.1f}" y="{ly1_bot + 28:.1f}" width="{lw1 - 2:.1f}" height="{lh1_bot - 29:.1f}"/></clipPath>')

    svg.rect(lx1, ly1_top, lw1, lh1_top, fill="#FFFFFF", stroke=INK, sw=1.35)
    svg.rect(lx1, ly1_bot, lw1, lh1_bot, fill="#FFFFFF", stroke=INK, sw=1.35)
    svg.rect(rx1, ry1, rw1, rh1, fill="#FFFFFF", stroke=INK, sw=1.35)

    svg.text(lx1 + 12, ly1_top + 20, "A. FULL STATION 3/4 ISOMETRIC — TRUE 1:1 SCALE (0 – 1,850 m)",
             size=11.0, weight="bold", family=FONT_NARROW)
    svg.text(lx1 + 12, ly1_bot + 20, "B. ZOOMED 3/4 DETAIL: 165 m DRUM & INBOARD 0g DOCKING HUB (LOOP 2 RADIATOR CLIPPED)",
             size=10.6, weight="bold", family=FONT_NARROW)
    svg.text(rx1 + 14, ry1 + 22, "C. AXIAL VIEW (FORWARD POLE — HUB NTS): 2.0 RPM PROGRADE APPROACH & SPOKE D",
             size=10.8, weight="bold", family=FONT_NARROW)

    # =========================================================================
    # PANEL A (TOP-LEFT): PULLED-BACK FULL STATION 3/4 ISO (TRUE 1:1 SCALE!)
    # =========================================================================
    scene_full = Ortho3DScene(
        cam_dir=(-0.56, 0.28, 0.78),
        up_hint=(0.0, 1.0, 0.0),
        origin_2d=(lx1 + 365.0, ly1_top + 190.0),
        scale=0.275,  # entire 1,850 m length + ~830 m Loop 1 span fits INSIDE with clean margin!
    )
    build_true_scale_station_3d(
        scene_full, spec,
        include_reactor_and_boom=True,
        include_ring=True,
        include_far_radiators=True,
    )
    svg.add('<g clip-path="url(#clip-iso-full)">')
    scene_full.flush(svg)
    svg.add('</g>')

    # Clean true-scale callouts for Panel A
    def zp(z_abs: float) -> float:
        return z_abs - spec.z_ring_center

    pA_reac = scene_full.project((0.0, 38.0, zp(10.0)))
    svg.leader(pA_reac, (lx1 + 98, ly1_top + 56), (lx1 + 92, ly1_top + 56),
               "REACTOR\n& SHIELD", anchor="end", size=7.9)

    pA_l3 = scene_full.project((0.0, 76.0, zp(455.0)))
    svg.leader(pA_l3, (lx1 + 215, ly1_top + 56), (lx1 + 220, ly1_top + 56),
               "LOOP 3 (350°C)", anchor="start", size=7.9)

    pA_ind = scene_full.project((0.0, -52.0, zp(800.0)))
    svg.leader(pA_ind, (lx1 + 195, ly1_top + 306), (lx1 + 189, ly1_top + 306),
               "0g FUEL BAY &\nTANKER BERTHS", anchor="end", size=7.8)

    pA_ring = scene_full.project((0.0, -spec.ring_radius, 0.0))
    svg.leader(pA_ring, (lx1 + 332, ly1_top + 322), (lx1 + 326, ly1_top + 322),
               "464 m EXT. RING\n(447.1 m D1 · 36×80 m)", anchor="end", size=7.5)

    pA_dock = scene_full.project((102.0, 14.0, zp(1305.0)))
    svg.leader(pA_dock, (lx1 + 495, ly1_top + 56), (lx1 + 500, ly1_top + 56),
               "INBOARD 0g\nDOCKING HUB", anchor="start", size=7.8)

    pA_l2 = scene_full.project((0.0, 320.0, zp(1560.0)))
    svg.leader(pA_l2, (lx1 + 635, ly1_top + 56), (lx1 + 640, ly1_top + 56),
               "LOOP 2 (127°C)\n~710 m SPAN", anchor="start", size=7.8)

    pA_l1 = scene_full.project((0.0, 360.0, zp(1762.0)))
    svg.leader(pA_l1, (lx1 + 686, ly1_top + 114), (lx1 + 690, ly1_top + 114),
               "LOOP 1 (7°C)\n~805 m SPAN\n(WIDER!)", anchor="start", size=7.8)

    pA_bot = scene_full.project((0.0, -340.0, zp(1620.0)))
    svg.leader(pA_bot, (lx1 + 585, ly1_top + 320), (lx1 + 590, ly1_top + 320),
               "SINGLE FLAT 2-WING FIN\n(TRUE SCALE > RING DIA.)", anchor="start", size=7.8)

    # Ross 128 Edge-On Arrow cleanly INSIDE Panel A lower-right
    svg.line(lx1 + 656, ly1_top + 258, lx1 + 656, ly1_top + 216, stroke=INK, sw=1.4, marker_end="arrow-sm")
    svg.text(lx1 + 664, ly1_top + 236, "ROSS 128\n(EDGE-ON)", size=7.8, weight="bold", anchor="start", family=FONT_NARROW)

    # Inset zoom-box outline around the docking hub area on Panel A
    z_box_pts = [
        scene_full.project((-160.0, 115.0, zp(1025.0))),
        scene_full.project((160.0, 115.0, zp(1470.0))),
    ]
    bx_l = min(z_box_pts[0][0], z_box_pts[1][0]) - 6
    bx_r = max(z_box_pts[0][0], z_box_pts[1][0]) + 6
    by_t = min(z_box_pts[0][1], z_box_pts[1][1]) - 6
    by_b = max(z_box_pts[0][1], z_box_pts[1][1]) + 6
    svg.rect(bx_l, by_t, bx_r - bx_l, by_b - by_t, fill="none", stroke=INK_SOFT, sw=0.95, dash="4,2.5")
    svg.text(bx_l, by_b + 10, "DETAIL B", size=7.6, weight="bold", fill=INK_SOFT, family=FONT_NARROW)

    # =========================================================================
    # PANEL B (BOTTOM-LEFT): ZOOMED 3/4 DOCKING HUB (TRUE 1:1, RADIATORS CLIPPED!)
    # =========================================================================
    scene_zoom = Ortho3DScene(
        cam_dir=(-0.54, 0.32, 0.78),
        up_hint=(0.0, 1.0, 0.0),
        origin_2d=(lx1 + 212.0, ly1_bot + 162.0),
        scale=0.80,  # ~2.9x zoom on the exact same 1:1 station model!
    )
    hel_pts, t_start, t_end = build_true_scale_station_3d(
        scene_zoom, spec,
        include_reactor_and_boom=False,
        include_ring=False,
        include_far_radiators=True,
    )
    svg.add('<g clip-path="url(#clip-iso-zoom)">')
    scene_zoom.flush(svg)
    svg.add('</g>')

    # Clipped Loop 2 note in clean upper-right whitespace
    svg.text(lx1 + lw1 - 14, ly1_bot + 46, "LOOP 2 WING EXTENDS\n~330 m ABOVE & BELOW\n(CLIPPED AT FRAME)",
             size=7.8, weight="bold", anchor="end", fill=INK_SOFT, family=FONT_NARROW, bg_pad=1.5)

    # Clean zoomed callouts on Panel B
    pB_tr = scene_zoom.project((0.0, -spec.transfer_ring_radius, zp(1055.0)))
    svg.leader(pB_tr, (lx1 + 116, ly1_bot + 296), (lx1 + 110, ly1_bot + 296),
               "30 m TRANSFER RING\n(2.0 RPM / 6.28 m/s / 0.134 g)", anchor="end", size=8.2)

    pB_tan = scene_zoom.project(t_end)
    svg.leader(pB_tan, (lx1 + 245, ly1_bot + 334), (lx1 + 239, ly1_bot + 334),
               "TANGENTIAL 6.28 m/s\nRELEASE (CLEAR OF FIN)", anchor="end", size=8.1)

    pB_da = scene_zoom.project((0.0, 56.0, zp(1065.0)))
    pB_db = scene_zoom.project((0.0, 56.0, zp(1230.0)))
    svg.line(pB_da[0], pB_da[1], pB_da[0] + 10, pB_da[1] - 34, stroke=INK_SOFT, sw=0.7)
    svg.line(pB_db[0], pB_db[1], pB_db[0] + 10, pB_db[1] - 34, stroke=INK_SOFT, sw=0.7)
    svg.line(pB_da[0] + 8, pB_da[1] - 30, pB_db[0] + 8, pB_db[1] - 30,
             stroke=INK, sw=0.95, marker_start="arrow-sm-start", marker_end="arrow-sm")
    svg.text(0.5 * (pB_da[0] + pB_db[0]) + 14, 0.5 * (pB_da[1] + pB_db[1]) - 50,
             "165 m UNOBSTRUCTED 360°\nSPIN-MATCH CLEARANCE DRUM",
             size=8.1, weight="bold", anchor="middle", family=FONT_NARROW, bg_pad=1.5)

    pB_hel = scene_zoom.project(hel_pts[22])
    svg.leader(pB_hel, (lx1 + 195, ly1_bot + 56), (lx1 + 190, ly1_bot + 56),
               "2.0 RPM HELICAL\nSPIN-MATCH APPROACH", anchor="end", size=8.1)

    pB_bays = scene_zoom.project((0.0, -30.0, zp(1238.0)))
    svg.leader(pB_bays, (lx1 + 350, ly1_bot + 298), (lx1 + 344, ly1_bot + 298),
               "AFT SHUTTLE\nLAUNCH BAYS", anchor="end", size=8.1)

    pB_dock = scene_zoom.project((0.0, 22.0, zp(1310.0)))
    svg.leader(pB_dock, (lx1 + 432, ly1_bot + 56), (lx1 + 438, ly1_bot + 56),
               "INBOARD 0g\nDOCKING HUB", anchor="start", size=8.2)

    pB_ship = scene_zoom.project((-102.0, -14.0, zp(1305.0)))
    svg.leader(pB_ship, (lx1 + 485, ly1_bot + 332), (lx1 + 478, ly1_bot + 332),
               "DOCKED VISITING SHIPS\n(±x PYLONS, ⊥ TO FIN)", anchor="end", size=8.1)

    pB_trrj = scene_zoom.project((0.0, 24.0, zp(spec.z_trrj_collar)))
    svg.leader(pB_trrj, (lx1 + 610, ly1_bot + 258), (lx1 + 616, ly1_bot + 258),
               "TRRJ COLLAR\n(1 REV / 9.87 d)", anchor="start", size=8.1)

    # =========================================================================
    # PANEL C (RIGHT): AXIAL VIEW (FROM FORWARD POLE — HUB NTS)
    # =========================================================================
    cx, cy = rx1 + 364.0, ry1 + 372.0
    r_sc = 0.965  # 232.0 m * 0.965 = 223.9 px outer radius (fits comfortably in 728 px wide panel)
    ro = spec.ring_radius * r_sc
    ri = (spec.ring_radius - spec.ring_radial_depth) * r_sc
    r_tr = spec.transfer_ring_radius * r_sc * 1.45  # enlarged for legible spoke ports

    # Subtle outer TRRJ radiator plane line (extends cleanly OUTSIDE top & bottom ring margins!)
    svg.line(cx, ry1 + 52, cx, cy - ro - 12, stroke=INK, sw=1.2, dash="6,3.5")
    svg.line(cx, cy + ro + 12, cx, ry1 + rh1 - 24, stroke=INK, sw=1.2, dash="6,3.5")
    svg.line(cx, cy - ro - 12, cx, cy + ro + 12, stroke=INK_FAINT, sw=0.6, dash="4,5")

    # Clear Radial Approach Hemispheres outer curved brackets (left & right)
    for side in (-1, 1):
        a1 = math.radians(-50 if side == 1 else 130)
        a2 = math.radians(50 if side == 1 else 230)
        rh_arc = ro + 24.0
        p1x, p1y = cx + rh_arc * math.cos(a1), cy + rh_arc * math.sin(a1)
        p2x, p2y = cx + rh_arc * math.cos(a2), cy + rh_arc * math.sin(a2)
        svg.path(f"M {p1x:.1f} {p1y:.1f} A {rh_arc:.1f} {rh_arc:.1f} 0 0 1 {p2x:.1f} {p2y:.1f}",
                 stroke=INK_SOFT, sw=1.1, dash="5,3", marker_start="arrow-sm-start", marker_end="arrow-sm")
    svg.text(rx1 + 60, cy - 112, "CLEAR RADIAL\nAPPROACH\nHEMISPHERE", size=8.8, weight="bold", anchor="middle", family=FONT_NARROW)
    svg.text(rx1 + rw1 - 60, cy - 112, "CLEAR RADIAL\nAPPROACH\nHEMISPHERE", size=8.8, weight="bold", anchor="middle", family=FONT_NARROW)

    # Outer & inner 1g habitat ring with 48 sector ticks
    svg.circle(cx, cy, ro, fill=FILL_LIGHT, stroke=INK, sw=1.7)
    svg.circle(cx, cy, ro - 4.0, fill="none", stroke=INK_SOFT, sw=0.6)
    svg.circle(cx, cy, ri, fill="#FFFFFF", stroke=INK, sw=1.35)
    for s in range(48):
        ang = math.radians(s * 7.5)
        svg.line(
            cx + ri * math.cos(ang), cy + ri * math.sin(ang),
            cx + ro * math.cos(ang), cy + ro * math.sin(ang),
            stroke=INK_FAINT, sw=0.55,
        )

    # Prograde spin arrow (clockwise)
    sa1, sa2 = math.radians(-142), math.radians(-115)
    r_spin = ro + 15.0
    svg.path(
        f"M {cx + r_spin * math.cos(sa1):.1f} {cy + r_spin * math.sin(sa1):.1f} "
        f"A {r_spin:.1f} {r_spin:.1f} 0 0 1 {cx + r_spin * math.cos(sa2):.1f} {cy + r_spin * math.sin(sa2):.1f}",
        stroke=INK, sw=1.5, marker_end="arrow",
    )
    svg.text(cx - 186, cy - 202, "PROGRADE SPIN:\n2.0 RPM (30 s/REV)", size=9.2, weight="bold", anchor="middle", family=FONT_NARROW)

    # Four Truss Spokes (A=top, B=right, C=bottom, D=left)
    draw_truss_v(svg, cx, cy - ri, cy - r_tr, half_w=8.0, bays=10, sw=0.8)
    draw_truss_v(svg, cx, cy + r_tr, cy + ri, half_w=8.0, bays=10, sw=0.8)
    draw_truss_h(svg, cx + r_tr, cx + ri, cy, half_h=8.0, bays=10, sw=0.8)
    draw_truss_h(svg, cx - ri, cx - r_tr, cy, half_h=10.0, bays=10, sw=0.85)

    # Spoke A, B, C rim landing ports
    svg.rect(cx - 8.5, cy - ro + 4, 17, 10, fill=FILL_DARK, stroke=INK, sw=0.9)
    svg.rect(cx + ro - 14, cy - 8.5, 10, 17, fill=FILL_DARK, stroke=INK, sw=0.9)
    svg.rect(cx - 8.5, cy + ro - 14, 17, 10, fill=FILL_DARK, stroke=INK, sw=0.9)

    # Small Trim Ballast Pod on outer rim (~126° clockwise from top)
    ba = math.radians(36.0)
    bx_p, by_p = cx + (ro + 4) * math.cos(ba), cy + (ro + 4) * math.sin(ba)
    svg.polygon([
        (cx + ro * math.cos(ba - 0.05), cy + ro * math.sin(ba - 0.05)),
        (cx + (ro + 10) * math.cos(ba - 0.03), cy + (ro + 10) * math.sin(ba - 0.03)),
        (cx + (ro + 10) * math.cos(ba + 0.03), cy + (ro + 10) * math.sin(ba + 0.03)),
        (cx + ro * math.cos(ba + 0.05), cy + ro * math.sin(ba + 0.05)),
    ], fill=FILL_DARK, stroke=INK, sw=1.05)

    # Spoke D tiered lower-g modules
    svg.rect(cx - ro + 3, cy - 18, ro - ri - 5, 36, fill=FILL_MID, stroke=INK, sw=1.15, rx=2)
    svg.text(cx - 0.5 * (ro + ri), cy + 3, "1 g", size=8.2, weight="bold", anchor="middle", family=FONT_NARROW)

    x_cryo_1, x_cryo_2 = cx - 177.0, cx - 125.0
    for xx in (cx - 167.0, cx - 151.0, cx - 135.0):
        svg.circle(xx, cy - 22.0, 7.6, fill="#FFFFFF", stroke=INK, sw=0.95)
        svg.circle(xx, cy - 22.0, 3.8, fill=FILL_LIGHT, stroke=INK_SOFT, sw=0.55)
        svg.circle(xx, cy + 22.0, 7.6, fill=FILL_MID, stroke=INK, sw=0.95)
    x_wh_1, x_wh_2 = cx - 118.0, cx - 71.0
    for xx in (cx - 110.0, cx - 94.0, cx - 78.0):
        svg.rect(xx - 7.0, cy - 28.5, 14.0, 16.5, fill=FILL_LIGHT, stroke=INK, sw=0.9, rx=2)
        svg.rect(xx - 7.0, cy + 12.0, 14.0, 16.5, fill=FILL_LIGHT, stroke=INK, sw=0.9, rx=2)
    svg.rect(cx - 66.0, cy - 18.0, 66.0 - r_tr + 2.0, 36.0, fill=FILL_MID, stroke=INK, sw=1.05, rx=2)

    gy_bar = cy - 44.0
    for xa, xb, glbl in [
        (x_cryo_1, x_cryo_2, "0.60–0.85 g"),
        (x_wh_1, x_wh_2, "0.30–0.55 g"),
        (cx - 66.0, cx - r_tr, "0.134 g"),
    ]:
        svg.line(xa, gy_bar, xb, gy_bar, stroke=INK, sw=0.85)
        svg.line(xa, gy_bar - 4, xa, gy_bar + 4, stroke=INK, sw=0.85)
        svg.line(xb, gy_bar - 4, xb, gy_bar + 4, stroke=INK, sw=0.85)
        svg.text(0.5 * (xa + xb), gy_bar - 7, glbl, size=8.4, weight="bold", anchor="middle", family=FONT_NARROW)

    # 30 m Transfer Ring & central hub
    svg.circle(cx, cy, r_tr, fill=FILL_MID, stroke=INK, sw=1.45)
    svg.circle(cx, cy, r_tr - 7.0, fill="#FFFFFF", stroke=INK, sw=1.0)
    svg.circle(cx, cy, 12.5, fill=FILL_LIGHT, stroke=INK, sw=1.05)

    # Prograde helical approach curve
    h_pts = []
    for i in range(45):
        t = i / 44.0
        ang = math.radians(-82.0 + t * 212.0)
        rr = (ri - 16.0) * (1.0 - t) ** 1.25 + (r_tr + 2.0) * (1.0 - (1.0 - t) ** 1.25)
        h_pts.append((cx + rr * math.cos(ang), cy + rr * math.sin(ang)))
    svg.polyline(h_pts, stroke=INK, sw=1.35, dash="5,3", marker_end="arrow-sm")

    # Zero-Δv tangential undock line
    th_rel = math.radians(-18.0)
    p_rel = (cx + r_tr * math.cos(th_rel), cy + r_tr * math.sin(th_rel))
    tx_u, ty_u = -math.sin(th_rel), math.cos(th_rel)
    p_rel_end = (p_rel[0] + tx_u * 124.0, p_rel[1] + ty_u * 124.0)
    svg.line(p_rel[0], p_rel[1], p_rel_end[0], p_rel_end[1], stroke=INK, sw=1.35, dash="5,3", marker_end="arrow-sm")

    # Panel C Callouts
    svg.text(cx, cy - ro - 24, "SPOKE A (0°)", size=10.0, weight="bold", anchor="middle", family=FONT_NARROW, bg_pad=2.0)
    svg.leader((cx + 9, cy - ro + 9), (cx + 88, ry1 + 66), (cx + 94, ry1 + 66),
               "1st CLASS / DIPLOMATIC\nSHUTTLE PORT", anchor="start", size=8.8)

    svg.text(cx + ro + 16, cy - 6, "SPOKE B\n(90°)", size=9.8, weight="bold", anchor="start", family=FONT_NARROW)
    svg.leader((cx + ro - 5, cy + 7), (cx + ro + 32, cy + 62), (cx + ro + 36, cy + 62),
               "2nd CLASS &\nMAIL SHUTTLE\nPORT", anchor="start", size=8.6)

    svg.text(cx, cy + ro + 32, "SPOKE C (180°)", size=10.0, weight="bold", anchor="middle", family=FONT_NARROW, bg_pad=2.0)
    svg.leader((cx + 9, cy + ro - 9), (cx + 96, ry1 + rh1 - 44), (cx + 102, ry1 + rh1 - 44),
               "STEERAGE SHUTTLE\nPORT (S24–25)", anchor="start", size=8.8)

    svg.text(rx1 + 48, cy - 12, "SPOKE D\n(270°,\nS34–S39)", size=9.5, weight="bold", anchor="middle", family=FONT_NARROW)

    svg.leader((cx - 0.5 * (ro + ri), cy + 18), (rx1 + 108, cy + 102), (rx1 + 102, cy + 102),
               "INDUSTRIAL CARGO\nTERMINAL D & FUEL\nMGMT (S34–S39)", anchor="end", size=8.5)
    svg.leader((cx - 155.0, cy + 30.0), (rx1 + 144, cy + 186), (rx1 + 138, cy + 186),
               "CENTRIFUGAL D-T\nFUEL CRYO-SPHERES\n& HVDC PODS", anchor="end", size=8.5)
    svg.leader((cx - 94.0, cy + 28.5), (rx1 + 178, cy + 252), (rx1 + 172, cy + 252),
               "LOWER-g CARGO\nWAREHOUSES", anchor="end", size=8.5)
    svg.leader((cx - 54.0, cy + 18.0), (cx - 54.0, cy + 84), (cx - 58.0, cy + 84),
               "ENLARGED CARGO\nPLATFORM", anchor="end", size=8.4)

    svg.leader((cx - r_tr * 0.45, cy - r_tr * 0.88), (cx - 60.0, cy - 116), (cx - 64.0, cy - 116),
               "30 m TRANSFER RING\n(v = 6.28 m/s, 0.134 g)", anchor="end", size=8.6)
    svg.leader(h_pts[14], (cx + 184, cy - 190), (cx + 188, cy - 190),
               "PROGRADE HELICAL\nAPPROACH — MATCH 6.28 m/s", anchor="start", size=8.6)
    svg.leader(
        (0.5 * (p_rel[0] + p_rel_end[0]), 0.5 * (p_rel[1] + p_rel_end[1])),
        (cx + 82, cy + 82), (cx + 88, cy + 82),
        "ZERO-Δv\nTANGENTIAL\nUNDOCK", anchor="start", size=8.6,
    )
    svg.leader((bx_p + 4, by_p + 4), (cx + 216, cy + 190), (cx + 220, cy + 190),
               "SMALL TRIM\nBALLAST POD", anchor="start", size=8.6)
    svg.leader((cx, ry1 + rh1 - 38), (cx - 82, ry1 + rh1 - 38), (cx - 88, ry1 + rh1 - 38),
               "OUTBOARD TRRJ\nRADIATOR PLANE\n(±25° KEEP-OUT)", anchor="end", size=8.5)

    return svg


# =============================================================================
# 7. EXPORT PIPELINE (SVG -> INKSCAPE 0.92 PNG -> IMAGEMAGICK JPG)
# =============================================================================

def export_plate(svg: SvgCanvas, stem: str, width_px: int = 3200) -> Tuple[Path, Path]:
    REF_DIR.mkdir(parents=True, exist_ok=True)
    svg_path = REF_DIR / f"{stem}.svg"
    png_tmp = REF_DIR / f".{stem}_tmp.png"
    jpg_path = REF_DIR / f"{stem}.jpg"

    svg_path.write_text(svg.render(), encoding="utf-8")
    print(f"[write] {svg_path}")

    # Inkscape 0.92 headless rasterization
    cmd_ink = ["inkscape", "-z", "-e", str(png_tmp), "-w", str(width_px), str(svg_path)]
    res = subprocess.run(cmd_ink, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"Inkscape failed ({res.returncode}): {res.stderr}")

    # Convert to high-quality white-background JPG
    cmd_conv = ["convert", str(png_tmp), "-background", "white", "-flatten", "-quality", "95", str(jpg_path)]
    res2 = subprocess.run(cmd_conv, capture_output=True, text=True)
    png_tmp.unlink(missing_ok=True)
    if res2.returncode != 0:
        raise RuntimeError(f"ImageMagick convert failed ({res2.returncode}): {res2.stderr}")

    print(f"[render] {jpg_path} ({width_px}px wide)")
    return svg_path, jpg_path


def main() -> int:
    verify_spec(SPEC)
    p1 = render_plate_1_architecture(SPEC)
    export_plate(p1, "station_architecture_rev4")

    p2 = render_plate_2_detail(SPEC)
    export_plate(p2, "spoke_d_and_docking_detail_rev4")
    return 0


if __name__ == "__main__":
    sys.exit(main())
