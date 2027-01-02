import * as THREE from 'three';

export interface ExternalStationMarker {
  id: string;
  text: string;
  localPos: THREE.Vector3;
}

export interface ExternalStationBuildResult {
  group: THREE.Group;
  markers: ExternalStationMarker[];
}

// ============================================================================
// Shared lightweight wireframe geometry batching helpers (zero per-primitive draw calls)
// ============================================================================

function pushSeg(
  dest: number[],
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number
) {
  dest.push(x1, y1, z1, x2, y2, z2);
}

/** Circle/polygon ring in the XZ plane at height y. */
function pushRingY(dest: number[], cx: number, y: number, cz: number, r: number, segs: number) {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    pushSeg(
      dest,
      cx + Math.cos(a0) * r,
      y,
      cz + Math.sin(a0) * r,
      cx + Math.cos(a1) * r,
      y,
      cz + Math.sin(a1) * r
    );
  }
}

/** Cylinder or tapered frustum aligned along the Y axis. */
function pushFrustumY(
  dest: number[],
  cx: number,
  cz: number,
  y0: number,
  y1: number,
  r0: number,
  r1: number,
  segs: number,
  ribStride = 2
) {
  pushRingY(dest, cx, y0, cz, r0, segs);
  pushRingY(dest, cx, y1, cz, r1, segs);
  for (let i = 0; i < segs; i += ribStride) {
    const a = (i / segs) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(dest, cx + c * r0, y0, cz + s * r0, cx + c * r1, y1, cz + s * r1);
  }
}

/** Axis-aligned wireframe box. */
function pushBox(
  dest: number[],
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number
) {
  for (const y of [y0, y1]) {
    pushSeg(dest, x0, y, z0, x1, y, z0);
    pushSeg(dest, x1, y, z0, x1, y, z1);
    pushSeg(dest, x1, y, z1, x0, y, z1);
    pushSeg(dest, x0, y, z1, x0, y, z0);
  }
  pushSeg(dest, x0, y0, z0, x0, y1, z0);
  pushSeg(dest, x1, y0, z0, x1, y1, z0);
  pushSeg(dest, x1, y0, z1, x1, y1, z1);
  pushSeg(dest, x0, y0, z1, x0, y1, z1);
}

/** Lightweight 3-equator wireframe sphere. */
function pushSphere(dest: number[], cx: number, cy: number, cz: number, r: number, segs = 10) {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const c0 = Math.cos(a0) * r;
    const s0 = Math.sin(a0) * r;
    const c1 = Math.cos(a1) * r;
    const s1 = Math.sin(a1) * r;
    pushSeg(dest, cx + c0, cy, cz + s0, cx + c1, cy, cz + s1);
    pushSeg(dest, cx + c0, cy + s0, cz, cx + c1, cy + s1, cz);
    pushSeg(dest, cx, cy + c0, cz + s0, cx, cy + c1, cz + s1);
  }
}

/**
 * Adds a sleek faint wireframe silhouette of a berthed interplanetary passenger/colony ship
 * or bulk tanker parallel to the Y axis at (cx, yCenter, cz).
 */
function pushBerthedShip(
  primaryDest: number[],
  detailDest: number[],
  cx: number,
  yCenter: number,
  cz: number,
  halfLen = 5.4,
  hullR = 1.05
) {
  const yNose = yCenter - halfLen;
  const yFwd = yCenter - halfLen * 0.62;
  const yMid = yCenter + halfLen * 0.35;
  const yEngine = yCenter + halfLen * 0.72;
  const yNozzle = yCenter + halfLen;

  pushFrustumY(primaryDest, cx, cz, yNose, yFwd, hullR * 0.38, hullR, 8, 2);
  pushFrustumY(primaryDest, cx, cz, yFwd, yMid, hullR, hullR, 8, 2);
  pushFrustumY(primaryDest, cx, cz, yMid, yEngine, hullR, hullR * 0.58, 8, 2);
  pushFrustumY(primaryDest, cx, cz, yEngine, yNozzle, hullR * 0.58, hullR * 0.92, 8, 2);
  pushRingY(detailDest, cx, yCenter - halfLen * 0.15, cz, hullR, 8);
  pushRingY(detailDest, cx, yCenter + halfLen * 0.12, cz, hullR, 8);
}

/**
 * Builds the despun (stationary / TRRJ-oriented) external station wireframe per
 * **Rev. 4 Synthesis (`DWG NO. R128-ST-004` & `R128-ST-005`)** at true 1:1 axial scale (1 unit = 10 m).
 *
 * Exact axial stationing mapping from `station_architecture_rev4.md`:
 *   `y_local = (z_rev4 - 1000 m) / 10`
 *   - Reactor Core:                    z =     0 –    35 m  -> y = -100.0 .. -96.5
 *   - Shadow Shield (333 t, 13.3°):    z =    35 –    45 m  -> y =  -96.5 .. -95.5
 *   - Forward Boom Truss (250 kV):     z =    45 –   245 m  -> y =  -95.5 .. -75.5
 *   - Loop 3 Radiator (350°C):         z =   245 –   665 m  -> y =  -75.5 .. -33.5
 *   - Industrial Thermal Buffer:       z =   665 –   680 m  -> y =  -33.5 .. -32.0
 *   - Zero-g Fuel & Industry (350MWe): z =   680 –   950 m  -> y =  -32.0 ..  -5.0
 *   - Aft Hub Bearing & Rotary Union:  z =   950 –   963 m  -> y =   -5.0 ..  -3.7
 *   - 1g Habitat Ring (74 m wide):     z =   963 – 1,037 m  -> y =   -3.7 ..  +3.7
 *   - 30 m Transfer Ring (0.134 g):    z = 1,045 – 1,065 m  -> y =   +4.5 ..  +6.5
 *   - 165 m 360° Spin-Match Drum:      z = 1,065 – 1,230 m  -> y =   +6.5 .. +23.0  (UNOBSTRUCTED!)
 *   - Inboard 0g Passenger Docking:    z = 1,230 – 1,380 m  -> y =  +23.0 .. +38.0  (±X pylons ⊥ fin)
 *   - Thermal Standoff & TRRJ Collar:  z = 1,380 – 1,440 m  -> y =  +38.0 .. +44.0
 *   - Loop 2 Single-Plane Wing (127°C):z = 1,440 – 1,680 m  -> y =  +44.0 .. +68.0  (~720 m span!)
 *   - Inter-Loop Thermal Break:        z = 1,680 – 1,700 m  -> y =  +68.0 .. +70.0
 *   - Loop 1 Single-Plane Wing (7°C):  z = 1,700 – 1,825 m  -> y =  +70.0 .. +82.5  (~815 m span!)
 *   - Forward Mast Tip / Comms Boom:   z = 1,825 – 1,850 m  -> y =  +82.5 .. +85.0
 *
 * All geometry is batched into 3 LineSegments draw calls (primary, fine detail, dashed envelopes).
 */
export function buildExternalStationWireframe(isDark: boolean): ExternalStationBuildResult {
  const group = new THREE.Group();
  group.name = 'external-station-wireframe';

  const primaryPos: number[] = [];
  const detailPos: number[] = [];
  const dashedPos: number[] = [];

  const TAN_CONE = Math.tan((13.3 * Math.PI) / 180); // 0.23639

  /** Helper for tapered single-plane trapezoidal radiator fin in the YZ plane (x = 0). */
  const pushTaperedWing = (
    y0: number,
    y1: number,
    zRoot: number,
    zTip0: number,
    zTip1: number,
    axialRibs: number,
    spanRibs: number
  ) => {
    for (const sign of [-1, 1]) {
      const zr = sign * zRoot;
      const zt0 = sign * zTip0;
      const zt1 = sign * zTip1;

      // Perimeter structural frame
      pushSeg(primaryPos, 0, y0, zr, 0, y1, zr);
      pushSeg(primaryPos, 0, y1, zr, 0, y1, zt1);
      pushSeg(primaryPos, 0, y1, zt1, 0, y0, zt0);
      pushSeg(primaryPos, 0, y0, zt0, 0, y0, zr);

      // Subtle fin structural thickness along X (±0.15) on leading & trailing spars
      for (const dx of [-0.15, 0.15]) {
        pushSeg(detailPos, dx, y0, zr, dx, y0, zt0);
        pushSeg(detailPos, dx, y1, zr, dx, y1, zt1);
      }

      // Axial transverse heat-pipe ribs (root -> tapered outer tip)
      for (let i = 1; i < axialRibs; i++) {
        const u = i / axialRibs;
        const y = y0 + (y1 - y0) * u;
        const zt = zt0 + (zt1 - zt0) * u;
        pushSeg(detailPos, 0, y, zr, 0, y, zt);
      }

      // Spanwise manifold header lines
      for (let s = 1; s < spanRibs; s++) {
        const t = s / spanRibs;
        const za = zr + (zt0 - zr) * t;
        const zb = zr + (zt1 - zr) * t;
        pushSeg(detailPos, 0, y0, za, 0, y1, zb);
      }
    }
  };

  // =========================================================================
  // 1. REACTOR CORE (z = 0 – 35 m -> y = -100.0 .. -96.5)
  // =========================================================================
  {
    pushRingY(primaryPos, 0, -100.0, 0, 1.35, 12);
    pushFrustumY(primaryPos, 0, 0, -99.6, -97.1, 2.55, 2.55, 16, 2);
    pushFrustumY(primaryPos, 0, 0, -97.1, -96.5, 2.55, 1.9, 12, 3);
    // Dome spokes & cooling barrel flutes
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pushSeg(detailPos, c * 2.55, -99.6, s * 2.55, c * 1.35, -100.0, s * 1.35);
      pushSeg(detailPos, c * 2.75, -99.3, s * 2.75, c * 2.75, -97.3, s * 2.75);
    }
    pushRingY(detailPos, 0, -98.35, 0, 2.75, 16);
  }

  // =========================================================================
  // 2. SHADOW SHIELD (z = 35 – 45 m -> y = -96.5 .. -95.5, 333 t, 13.3° cone)
  // =========================================================================
  {
    pushFrustumY(primaryPos, 0, 0, -96.5, -95.5, 1.65, 2.45, 16, 2);
    pushRingY(detailPos, 0, -96.0, 0, 2.05, 16);
  }

  // =========================================================================
  // 3. 1,000 m HVDC BOOM TRUSS (z = 45 – 950 m -> y = -95.5 .. -5.0)
  // =========================================================================
  {
    const yStart = -95.5;
    const yEnd = -5.0;
    const bays = 24;
    const hw = 1.05;

    for (const sx of [-hw, hw]) {
      for (const sz of [-hw, hw]) {
        pushSeg(primaryPos, sx, yStart, sz, sx, yEnd, sz);
      }
    }
    // Dual 250 kV HVDC busbar rails
    for (const sz of [-0.35, 0.35]) {
      pushSeg(detailPos, 0, yStart, sz, 0, yEnd, sz);
    }
    for (let i = 0; i <= bays; i++) {
      const y = yStart + ((yEnd - yStart) * i) / bays;
      pushSeg(primaryPos, -hw, y, -hw, hw, y, -hw);
      pushSeg(primaryPos, hw, y, -hw, hw, y, hw);
      pushSeg(primaryPos, hw, y, hw, -hw, y, hw);
      pushSeg(primaryPos, -hw, y, hw, -hw, y, -hw);
      if (i < bays) {
        const yNext = yStart + ((yEnd - yStart) * (i + 1)) / bays;
        for (const sx of [-hw, hw]) {
          pushSeg(detailPos, sx, y, -hw, sx, yNext, hw);
          pushSeg(detailPos, sx, y, hw, sx, yNext, -hw);
        }
        for (const sz of [-hw, hw]) {
          pushSeg(detailPos, -hw, y, sz, hw, yNext, sz);
          pushSeg(detailPos, hw, y, sz, -hw, yNext, sz);
        }
      }
    }
  }

  // =========================================================================
  // 4. LOOP 3 RADIATOR ARRAY (z = 245 – 665 m -> y = -75.5 .. -33.5)
  //    Fixed 350°C / 71,300 m² trapezoidal fins strictly inside the 13.3° cone
  // =========================================================================
  {
    const zTip0 = (24.5 * TAN_CONE) - 0.5; // ~5.29 (< 5.79 cone)
    const zTip1 = (66.5 * TAN_CONE) - 0.7; // ~15.02 (< 15.72 cone)
    pushTaperedWing(-75.5, -33.5, 1.5, zTip0, zTip1, 18, 4);
    for (const sign of [-1, 1]) {
      for (const yM of [-73.0, -54.5, -36.0]) {
        pushSeg(primaryPos, 0, yM, sign * 1.05, 0, yM, sign * 1.5);
      }
    }
  }

  // =========================================================================
  // 5. INDUSTRIAL THERMAL BUFFER & ZERO-G FUEL / INDUSTRY COMPLEX
  //    Thermal Buffer: z = 665 – 680 m -> y = -33.5 .. -32.0
  //    Zero-g Complex: z = 680 – 950 m -> y = -32.0 .. -5.0 (350 MWe + Bulk Tanker Berths)
  // =========================================================================
  {
    // Plume baffle & thermal transition collar at y = -32.75
    pushRingY(primaryPos, 0, -32.75, 0, 2.8, 12);

    // Main Zero-g Fuel Processing & Isotope Separation Core Frame (y = -30.5 .. -7.5)
    pushBox(primaryPos, -2.2, 2.2, -30.5, -7.5, -2.2, 2.2);
    pushBox(detailPos, -2.2, 2.2, -19.0, -19.0, -2.2, 2.2);

    // Upper (+Z) Refining & Isotope Cracking Modules (y = -27.5 .. -17.5)
    pushBox(primaryPos, -1.8, 1.8, -27.5, -17.5, 2.2, 5.2);
    pushSeg(detailPos, -1.8, -22.5, 5.2, 1.8, -22.5, 5.2);
    pushFrustumY(primaryPos, 0, 3.8, -16.5, -9.5, 1.4, 1.4, 10, 2);

    // Lower (-Z) Trio of Large D-T Cryo-Spheres (matching R128-ST-004 elevation!)
    for (const ySph of [-26.5, -20.5, -14.5]) {
      pushSphere(primaryPos, 0, ySph, -4.4, 1.65, 10);
      pushSeg(detailPos, 0, ySph, -2.2, 0, ySph, -2.75);
    }

    // Lateral (±X) Feedstock Cracking Drums & Bulk Tanker Stand-Off Pylons
    for (const sign of [-1, 1]) {
      // Cryo-spheres on ±X flanks
      pushSphere(primaryPos, sign * 3.8, -13.5, 0, 1.35, 10);
      // Bulk Tanker / Ice Hauler stand-off berthing arms (y = -25.5 & y = -18.5)
      const xIn = sign * 2.2;
      const xOut = sign * 7.4;
      pushBox(primaryPos, Math.min(xIn, xOut), Math.max(xIn, xOut), -26.4, -24.6, -0.55, 0.55);
      pushBox(primaryPos, xOut - sign * 0.35, xOut + sign * 0.85, -26.6, -24.4, -1.1, 1.1);
    }

    // Faint wireframe bulk D-T tanker / ice hauler berthed on Boom-side tanker dock
    pushBerthedShip(detailPos, detailPos, 0, -21.0, -8.8, 5.4, 1.25);
    pushBerthedShip(detailPos, detailPos, -9.2, -25.5, 0, 4.6, 1.15);
  }

  // =========================================================================
  // 6. AFT HUB BEARING & CENTRAL UNPRESSURIZED SPINE THROUGH RING
  //    Aft Hub Bearing: z = 950 – 963 m -> y = -5.0 .. -3.7
  //    Ring Width:      z = 963 – 1,037 m -> y = -3.7 .. +3.7
  //    Transfer Ring:   z = 1,045 – 1,065 m -> y = +4.5 .. +6.5
  // =========================================================================
  {
    // Main unpressurized axial spine through the hub & 165 m Clearance Drum (z = 950..1,230 m)
    pushFrustumY(primaryPos, 0, 0, -5.0, 4.5, 1.45, 1.45, 12, 3);
    pushRingY(primaryPos, 0, -4.35, 0, 2.35, 12); // Aft hub bearing + NH3 rotary fluid union
    pushRingY(primaryPos, 0, 3.9, 0, 2.15, 12);

    // Subtle Stellar-facing Transfer Ring axial shuttle docking plane guide (z = 1,045..1,065 m)
    pushFrustumY(detailPos, 0, 0, 4.5, 6.5, 3.0, 3.0, 16, 4);
  }

  // =========================================================================
  // 7. 165 m UNOBSTRUCTED 360° SPIN-MATCH CLEARANCE DRUM (z = 1,065 – 1,230 m)
  //    y = +6.5 .. +23.0 — ONLY the bare 12 m dia (hw = 0.6) central truss spine!
  //    ZERO stationary radial struts so 2.0 RPM shuttles spin-match & release freely.
  // =========================================================================
  {
    const yStart = 6.5;
    const yEnd = 23.0;
    const bays = 7;
    const hw = 0.6; // 12 m dia bare central truss

    for (const sx of [-hw, hw]) {
      for (const sz of [-hw, hw]) {
        pushSeg(primaryPos, sx, yStart, sz, sx, yEnd, sz);
      }
    }
    for (let i = 0; i <= bays; i++) {
      const y = yStart + ((yEnd - yStart) * i) / bays;
      pushSeg(primaryPos, -hw, y, -hw, hw, y, -hw);
      pushSeg(primaryPos, hw, y, -hw, hw, y, hw);
      pushSeg(primaryPos, hw, y, hw, -hw, y, hw);
      pushSeg(primaryPos, -hw, y, hw, -hw, y, -hw);
      if (i < bays) {
        const yNext = yStart + ((yEnd - yStart) * (i + 1)) / bays;
        pushSeg(detailPos, hw, y, -hw, hw, yNext, hw);
        pushSeg(detailPos, -hw, y, hw, -hw, yNext, -hw);
      }
    }
  }

  // =========================================================================
  // 8. INBOARD 0g PASSENGER DOCKING COMPLEX (z = 1,230 – 1,380 m -> y = +23.0 .. +38.0)
  //    Aft Shuttle Launch Bays directly overlooking the 165 m drum,
  //    quad-redundant armored coolant core, and ±X radial stand-off pylons (⊥ to YZ fin!)
  // =========================================================================
  {
    // Aft-facing Shuttle Launch & Recovery Bay shroud (y = +23.0 .. +25.8)
    pushFrustumY(primaryPos, 0, 0, 23.0, 25.8, 3.2, 2.35, 12, 2);
    // Individual aft shuttle bay pockets around the shroud rim
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const cx = Math.cos(a) * 2.55;
      const cz = Math.sin(a) * 2.55;
      pushBox(detailPos, cx - 0.55, cx + 0.55, 22.8, 24.6, cz - 0.55, cz + 0.55);
    }

    // Main pressurized docking concourse cylinder (y = +25.8 .. +38.0)
    pushFrustumY(primaryPos, 0, 0, 25.8, 38.0, 2.35, 2.35, 12, 2);
    for (const yRib of [29.0, 32.0, 35.0]) {
      pushRingY(detailPos, 0, yRib, 0, 2.5, 12);
    }

    // Quad-redundant Whipple-armored coolant core trunks (Loops 1 & 2 running through central spine)
    for (const [cx, cz] of [
      [0.65, 0.65],
      [-0.65, 0.65],
      [0.65, -0.65],
      [-0.65, -0.65],
    ]) {
      pushSeg(detailPos, cx, 23.0, cz, cx, 44.0, cz);
    }

    // Radial Stand-Off Docking Pylons strictly in ±X safe approach hemispheres (⊥ to YZ radiator fin!)
    for (const yPylon of [29.5, 34.8]) {
      for (const sign of [-1, 1]) {
        const xRoot = sign * 2.35;
        const xTip = sign * 9.8;
        // Tapered stand-off truss pylon
        pushSeg(primaryPos, xRoot, yPylon - 1.35, -0.7, xTip, yPylon - 0.75, -0.55);
        pushSeg(primaryPos, xRoot, yPylon + 1.35, -0.7, xTip, yPylon + 0.75, -0.55);
        pushSeg(primaryPos, xRoot, yPylon - 1.35, 0.7, xTip, yPylon - 0.75, 0.55);
        pushSeg(primaryPos, xRoot, yPylon + 1.35, 0.7, xTip, yPylon + 0.75, 0.55);
        // Pylon tip collar & docking adapter ring
        pushBox(primaryPos, xTip - sign * 0.4, xTip + sign * 0.85, yPylon - 0.9, yPylon + 0.9, -0.9, 0.9);
        // Diagonal bracing
        pushSeg(detailPos, xRoot, yPylon - 1.1, 0, xTip, yPylon + 0.65, 0);
        pushSeg(detailPos, xRoot, yPylon + 1.1, 0, xTip, yPylon - 0.65, 0);
      }
    }

    // Faint visiting passenger / colony ship silhouettes berthed on ±X pylons (clear of YZ fin)
    pushBerthedShip(detailPos, detailPos, 11.4, 30.8, 0, 5.8, 1.1);
    pushBerthedShip(detailPos, detailPos, -11.4, 33.6, 0, 5.2, 1.05);
  }

  // =========================================================================
  // 9. THERMAL STANDOFF & TRRJ TRACKING COLLAR (z = 1,380 – 1,440 m -> y = +38.0 .. +44.0)
  //    Slow rotary joint (1 rev / 9.87 days) keeping single-plane mast edge-on to Ross 128
  // =========================================================================
  {
    // Plume/thermal shield bulkhead disc at y = +39.2
    pushRingY(primaryPos, 0, 39.2, 0, 3.6, 16);
    pushFrustumY(primaryPos, 0, 0, 38.0, 44.0, 1.35, 1.35, 12, 3);
    // TRRJ Rotary Tracking Collar drum (y = +40.6 .. +43.4)
    pushFrustumY(primaryPos, 0, 0, 40.6, 43.4, 3.1, 3.1, 16, 2);
    pushRingY(primaryPos, 0, 41.2, 0, 3.55, 16);
    pushRingY(primaryPos, 0, 42.8, 0, 3.55, 16);
  }

  // =========================================================================
  // 10. OUTBOARD SINGLE-PLANE RADIATOR MAST (z = 1,440 – 1,850 m -> y = +44.0 .. +85.0)
  //     Single flat 2-wing planar fin in YZ plane (view factor = 1.0, strictly inside 13.3° cone)
  // =========================================================================
  {
    // Central tracking radiator mast truss (y = +44.0 .. +82.5)
    const yStart = 44.0;
    const yEnd = 82.5;
    const bays = 12;
    const hw = 0.95;
    for (const sx of [-hw, hw]) {
      for (const sz of [-hw, hw]) {
        pushSeg(primaryPos, sx, yStart, sz, sx, yEnd, sz);
      }
    }
    for (let i = 0; i <= bays; i++) {
      const y = yStart + ((yEnd - yStart) * i) / bays;
      pushSeg(primaryPos, -hw, y, -hw, hw, y, -hw);
      pushSeg(primaryPos, hw, y, -hw, hw, y, hw);
      pushSeg(primaryPos, hw, y, hw, -hw, y, hw);
      pushSeg(primaryPos, -hw, y, hw, -hw, y, -hw);
    }

    // Loop 2: 127°C / 157,400 m² (z = 1,440 – 1,680 m -> y = +44.0 .. +68.0)
    // True 1:1 scale: ~681–794 m cone dia -> wings reach ±33.2 .. ±38.8 (~720 m avg span!)
    const l2Tip0 = 144.0 * TAN_CONE - 0.85; // ~33.19
    const l2Tip1 = 168.0 * TAN_CONE - 0.95; // ~38.76
    pushTaperedWing(44.0, 68.0, 1.85, l2Tip0, l2Tip1, 10, 6);

    // Inter-loop thermal break & reflective baffle (z = 1,680 – 1,700 m -> y = +68.0 .. +70.0)
    pushRingY(primaryPos, 0, 69.0, 0, 2.2, 12);

    // Loop 1: 7°C / 93,800 m² two-phase NH3 (z = 1,700 – 1,825 m -> y = +70.0 .. +82.5)
    // True 1:1 scale: ~804–863 m cone dia -> wings reach ±39.2 .. ±42.1 (~815 m span, wider than Loop 2!)
    const l1Tip0 = 170.0 * TAN_CONE - 0.95; // ~39.24
    const l1Tip1 = 182.5 * TAN_CONE - 1.0;  // ~42.14
    pushTaperedWing(70.0, 82.5, 1.85, l1Tip0, l1Tip1, 6, 6);

    // Root coolant manifold mounting struts
    for (const sign of [-1, 1]) {
      for (const yM of [46.0, 56.0, 66.0, 72.0, 80.5]) {
        pushSeg(primaryPos, 0, yM, sign * 0.95, 0, yM, sign * 1.85);
      }
    }

    // Forward Mast Tip & Comms / Flare-Sensor Boom (z = 1,825 – 1,850 m -> y = +82.5 .. +85.0)
    pushFrustumY(primaryPos, 0, 0, 82.5, 84.4, 1.25, 0.35, 8, 2);
    pushSeg(primaryPos, 0, 84.4, 0, 0, 85.4, 0);
    // Optical/RF comms dish rim at tip
    pushRingY(detailPos, 0, 84.6, 0, 1.6, 12);
  }

  // =========================================================================
  // 11. DASHED ENVELOPES:
  //     - Analytical 13.3° Shadow Cone (R = z * tan(13.3°), z = 45..1,850 m)
  //     - 165 m Clearance Drum boundaries & 2.0 RPM Helical Spin-Match / Tangential Release
  //       (entirely inside z = 1,055..1,230 m — shuttles NEVER fly near Loop 2 or Loop 1!)
  // =========================================================================
  {
    const yCone0 = -95.5; // z = 45 m (shadow shield forward face)
    const yCone1 = 85.0;  // z = 1,850 m (forward mast tip)
    const r0 = 4.5 * TAN_CONE + 1.2; // originates smoothly from shadow shield outer edge
    const r1 = 185.0 * TAN_CONE;     // ~43.73 units (875 m dia at mast tip)
    for (const [dx, dz] of [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
    ]) {
      pushSeg(dashedPos, dx * r0, yCone0, dz * r0, dx * r1, yCone1, dz * r1);
    }

    // Faint dashed clearance drum boundary rings framing z = 1,065..1,230 m
    pushRingY(dashedPos, 0, 22.6, 0, 11.0, 24);
    pushRingY(dashedPos, 0, 6.8, 0, 5.2, 24);

    // Prograde 2.0 RPM Helical Spin-Match Inbound Spiral (directly from Aft Shuttle Launch Bays
    // at y = +23.0 straight down through the 165 m drum into the 30 m Transfer Ring at y = +5.5!)
    for (const startPhi of [Math.PI / 2, (3 * Math.PI) / 2]) {
      const steps = 32;
      let prevX = Math.sin(startPhi) * 3.0;
      let prevY = 23.0;
      let prevZ = -Math.cos(startPhi) * 3.0;
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        // Brief radial swing-out to staging radius (~10.5), then prograde helical spiral inward to 3.8
        const r =
          u < 0.25
            ? 3.0 + (10.5 - 3.0) * (u / 0.25)
            : 10.5 + (3.8 - 10.5) * ((u - 0.25) / 0.75);
        const phi = startPhi + u * Math.PI * 1.85; // Prograde CW (A -> B -> C -> D)
        const y = 23.0 + (5.5 - 23.0) * u;
        const x = Math.sin(phi) * r;
        const z = -Math.cos(phi) * r;
        pushSeg(dashedPos, prevX, prevY, prevZ, x, y, z);
        prevX = x;
        prevY = y;
        prevZ = z;
      }
    }

    // Zero-Δv Tangential 6.28 m/s Release vector (clean radial escape in y = +5.5 plane, 385 m aft of Loop 2!)
    pushSeg(dashedPos, 0, 5.5, -3.8, 12.5, 5.5, -3.8);
    pushSeg(dashedPos, 12.5, 5.5, -3.8, 12.5, 22.8, -2.5);
  }

  // Emit 3 batched LineSegments draw calls
  const primaryGeo = new THREE.BufferGeometry();
  primaryGeo.setAttribute('position', new THREE.Float32BufferAttribute(primaryPos, 3));
  const primaryLines = new THREE.LineSegments(
    primaryGeo,
    new THREE.LineBasicMaterial({
      color: isDark ? 0x94a3b8 : 0x64748b,
      transparent: true,
      opacity: isDark ? 0.24 : 0.26,
      depthWrite: false,
    })
  );
  primaryLines.name = 'external-primary-wireframe';
  primaryLines.renderOrder = 0;
  group.add(primaryLines);

  const detailGeo = new THREE.BufferGeometry();
  detailGeo.setAttribute('position', new THREE.Float32BufferAttribute(detailPos, 3));
  const detailLines = new THREE.LineSegments(
    detailGeo,
    new THREE.LineBasicMaterial({
      color: isDark ? 0x64748b : 0x94a3b8,
      transparent: true,
      opacity: isDark ? 0.14 : 0.15,
      depthWrite: false,
    })
  );
  detailLines.name = 'external-detail-wireframe';
  detailLines.renderOrder = 0;
  group.add(detailLines);

  const dashedGeo = new THREE.BufferGeometry();
  dashedGeo.setAttribute('position', new THREE.Float32BufferAttribute(dashedPos, 3));
  const dashedLines = new THREE.LineSegments(
    dashedGeo,
    new THREE.LineDashedMaterial({
      color: isDark ? 0x64748b : 0x94a3b8,
      transparent: true,
      opacity: isDark ? 0.18 : 0.2,
      dashSize: 2.4,
      gapSize: 1.8,
      depthWrite: false,
    })
  );
  dashedLines.computeLineDistances();
  dashedLines.name = 'external-shadow-cone';
  dashedLines.renderOrder = 0;
  group.add(dashedLines);

  const markers: ExternalStationMarker[] = [
    { id: 'ext-reactor', text: 'REACTOR · 1,333 MWth', localPos: new THREE.Vector3(0, -98.5, 5.4) },
    { id: 'ext-shield', text: 'SHADOW SHIELD · 355 t', localPos: new THREE.Vector3(0, -96.0, -5.2) },
    { id: 'ext-loop3', text: 'LOOP 3 · 350°C (71,300 m²)', localPos: new THREE.Vector3(0, -54.5, 13.5) },
    { id: 'ext-boom', text: '1,000 m HVDC BOOM', localPos: new THREE.Vector3(0, -82.0, -4.0) },
    { id: 'ext-indbay', text: 'ZERO-G D-T FUEL BAY & TANKER BERTHS', localPos: new THREE.Vector3(0, -19.5, -11.2) },
    { id: 'ext-marshalling', text: '165 m 2.0 RPM SPIN-MATCH DRUM', localPos: new THREE.Vector3(0, 14.5, 12.6) },
    { id: 'ext-dock', text: 'INBOARD 0g PASSENGER DOCKING COMPLEX', localPos: new THREE.Vector3(0, 31.0, 11.5) },
    { id: 'ext-trrj', text: 'TRRJ COLLAR (1 REV/9.87 d)', localPos: new THREE.Vector3(0, 42.0, -6.5) },
    { id: 'ext-loop2', text: 'LOOP 2 · 127°C (157,400 m²)', localPos: new THREE.Vector3(0, 56.0, 38.5) },
    { id: 'ext-loop1', text: 'LOOP 1 · 7°C NH₃ (93,800 m²)', localPos: new THREE.Vector3(0, 76.5, 43.2) },
  ];

  return { group, markers };
}

/**
 * Builds the rotating Spoke-D lower-g external industrial & fuel structures (0.134 g – 0.85 g)
 * per **Rev. 4 (`R128-ST-004` & `R128-ST-005`)**, plus a compact Spoke-B trim ballast pod.
 *
 * Rev. 4 gravity progression along Spoke D (-X axis, between Sectors 36 & 37):
 *   - 0.134 g (30 m Transfer Ring): Enlarged Cargo Shuttle Transfer Platform
 *   - 0.30 – 0.55 g (Mid-Spoke D):  Lower-g Cargo Transfer Warehouses & Heavy Lift Truss
 *   - 0.60 – 0.85 g (Outer-Spoke D): Centrifugal D-T Fuel Cryo-Spheres & HVDC Substation Pods
 *     (immediately inward of Terminal D & Fusion Fuel Mgmt Control at S34–36, HVDC D at S37)
 *
 * Batched into 2 faint LineSegments draw calls.
 */
export function buildSpokeDIndustrialWireframe(
  isDark: boolean,
  innerRingR: number,
  transferR: number
): ExternalStationBuildResult {
  const group = new THREE.Group();
  group.name = 'spoke-d-lower-g-wireframe';

  const primaryPos: number[] = [];
  const detailPos: number[] = [];

  const rStart = transferR + 0.5;
  const rEnd = Math.max(rStart + 4.0, innerRingR - 0.35);
  const span = rEnd - rStart;
  const atFrac = (f: number) => -(rStart + span * f); // Spoke D lies along -X

  // 1. Enlarged Spoke-D Cargo Shuttle Transfer Platform at 30 m Transfer Ring (0.134 g)
  {
    const x0 = -(transferR + 1.75);
    const x1 = -(transferR - 0.35);
    pushBox(primaryPos, x0, x1, -1.35, 1.35, -1.95, 1.95);
    pushSeg(detailPos, x0, -1.35, -1.95, x1, 1.35, -1.95);
    pushSeg(detailPos, x0, 1.35, -1.95, x1, -1.35, -1.95);
    pushSeg(detailPos, x0, -1.35, 1.95, x1, 1.35, 1.95);
    pushSeg(detailPos, x0, 1.35, 1.95, x1, -1.35, 1.95);
  }

  // 2. Heavy Widened Spoke-D Cargo Lift Truss (along -X)
  {
    const xA = atFrac(0.08);
    const xB = atFrac(0.99);
    const hy = 0.82;
    const hz = 0.92;
    const bays = 10;
    for (const sy of [-hy, hy]) {
      for (const sz of [-hz, hz]) {
        pushSeg(primaryPos, xA, sy, sz, xB, sy, sz);
      }
    }
    for (let i = 0; i <= bays; i++) {
      const x = xA + ((xB - xA) * i) / bays;
      pushSeg(primaryPos, x, -hy, -hz, x, hy, -hz);
      pushSeg(primaryPos, x, hy, -hz, x, hy, hz);
      pushSeg(primaryPos, x, hy, hz, x, -hy, hz);
      pushSeg(primaryPos, x, -hy, hz, x, -hy, -hz);
      if (i < bays) {
        const xN = xA + ((xB - xA) * (i + 1)) / bays;
        for (const sy of [-hy, hy]) {
          pushSeg(detailPos, x, sy, -hz, xN, sy, hz);
          pushSeg(detailPos, x, sy, hz, xN, sy, -hz);
        }
      }
    }
  }

  // 3. Mid-Spoke D Lower-g Cargo Transfer Warehouses (0.30 – 0.55 g, Rev. 4 spec)
  {
    const bayCount = 3;
    const fStart = 0.14;
    const fEnd = 0.54;
    const baySpan = (fEnd - fStart) / bayCount;
    for (let i = 0; i < bayCount; i++) {
      const xMax = atFrac(fStart + i * baySpan + 0.015);
      const xMin = atFrac(fStart + (i + 1) * baySpan - 0.015);
      for (const sz of [-1, 1]) {
        const zIn = sz * 1.05;
        const zOut = sz * 2.95;
        const z0 = Math.min(zIn, zOut);
        const z1 = Math.max(zIn, zOut);
        pushBox(primaryPos, xMin, xMax, -1.4, 1.4, z0, z1);
        const xMid = (xMin + xMax) / 2;
        pushSeg(detailPos, xMid, -1.4, z0, xMid, 1.4, z0);
        pushSeg(detailPos, xMid, -1.4, z1, xMid, 1.4, z1);
        pushSeg(detailPos, xMin, 0, z0, xMax, 0, z0);
        pushSeg(detailPos, xMin, 0, z1, xMax, 0, z1);
        pushSeg(primaryPos, xMid, -0.6, sz * 0.92, xMid, -0.6, zIn);
        pushSeg(primaryPos, xMid, 0.6, sz * 0.92, xMid, 0.6, zIn);
      }
    }
  }

  // 4. Outer-Spoke D Centrifugal D-T Fuel Cryo-Spheres & HVDC Substation Pods (0.60 – 0.85 g, Rev. 4 spec)
  //    Higher centrifugal gravity settles liquid/vapor D-T ullage right inward of Fuel Mgmt & HVDC D!
  {
    const sphereCount = 3;
    const f0 = 0.62;
    const f1 = 0.92;
    const sphereR = Math.min(0.84, (span * (f1 - f0)) / (sphereCount * 2.15));
    for (let i = 0; i < sphereCount; i++) {
      const u = sphereCount > 1 ? i / (sphereCount - 1) : 0.5;
      const cx = atFrac(f0 + (f1 - f0) * u);
      for (const sz of [-1, 1]) {
        const cz = sz * (0.95 + sphereR + 0.22);
        pushSphere(primaryPos, cx, -0.25, cz, sphereR, 8);
        pushSeg(detailPos, cx, -0.25, sz * 0.92, cx, -0.25, cz - sz * sphereR);
      }
    }
    // Boom-side HVDC Substation & Transformer Pod rack (0.65 – 0.85 g, Lane F side)
    pushBox(primaryPos, atFrac(0.93), atFrac(0.6), -1.9, -0.88, -0.9, 0.9);
    for (let i = 1; i <= 3; i++) {
      const xRib = atFrac(0.6 + (0.33 * i) / 4);
      pushSeg(detailPos, xRib, -1.9, -0.9, xRib, -1.9, 0.9);
      pushSeg(detailPos, xRib, -1.9, -0.9, xRib, -0.88, -0.9);
      pushSeg(detailPos, xRib, -1.9, 0.9, xRib, -0.88, 0.9);
    }
  }

  // 5. Compact Passive Trim Ballast Pod on opposite Spoke B (+X, ~90°–120° trim zone)
  {
    const xb0 = rStart + span * 0.64;
    const xb1 = rStart + span * 0.84;
    pushBox(detailPos, xb0, xb1, -0.65, 0.65, -1.35, -0.45);
    pushBox(detailPos, xb0, xb1, -0.65, 0.65, 0.45, 1.35);
  }

  const primaryGeo = new THREE.BufferGeometry();
  primaryGeo.setAttribute('position', new THREE.Float32BufferAttribute(primaryPos, 3));
  const primaryLines = new THREE.LineSegments(
    primaryGeo,
    new THREE.LineBasicMaterial({
      color: isDark ? 0x94a3b8 : 0x64748b,
      transparent: true,
      opacity: isDark ? 0.28 : 0.3,
      depthWrite: false,
    })
  );
  primaryLines.name = 'spoke-d-primary-wireframe';
  primaryLines.renderOrder = 1;
  group.add(primaryLines);

  const detailGeo = new THREE.BufferGeometry();
  detailGeo.setAttribute('position', new THREE.Float32BufferAttribute(detailPos, 3));
  const detailLines = new THREE.LineSegments(
    detailGeo,
    new THREE.LineBasicMaterial({
      color: isDark ? 0x64748b : 0x94a3b8,
      transparent: true,
      opacity: isDark ? 0.15 : 0.16,
      depthWrite: false,
    })
  );
  detailLines.name = 'spoke-d-detail-wireframe';
  detailLines.renderOrder = 1;
  group.add(detailLines);

  const markers: ExternalStationMarker[] = [
    {
      id: 'ext-spoke-d-ind',
      text: 'SPOKE D LOWER-g IND. & FUEL (0.134–0.85g)',
      localPos: new THREE.Vector3(atFrac(0.62), -2.55, 0),
    },
  ];

  return { group, markers };
}
