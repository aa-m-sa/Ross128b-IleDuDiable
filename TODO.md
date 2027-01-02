# Project TODO & Future Ideas

## Cinematic 3D Exterior / Orbit View (Blender `.glb` + Baked PBR Pipeline)

- **Goal:** Add a dedicated, lightweight **"Orbit 3D"** view tab inspired by the Rev. 4 matte painting ([ile_du_diable_matte_rev4.jpg](resources/reference/ile_du_diable_matte_rev4.jpg)) and matching the true 1:1 axial specs in [station_architecture_rev4.md](resources/reference/station_architecture_rev4.md) (`z = 0–1,850 m`), while keeping the existing fast CAD Orthographic view untouched.
- **Prerequisite:** Install **Blender** locally (headless CLI `blender --background --python ...` support).

### Planned Pipeline (Tier 2 — Baked PBR Low-Poly Asset)
1. **Parametric Blender Python (`bpy`) Generator Script** (e.g. `scripts/build_station_glb.py`):
   - Generate beveled hard-surface meshes for the Rev. 4 assembly separated into animatable hierarchy nodes:
     - `RotatingRing`: `447.1 m` plated habitat ring (`4.5 t/m²` hull segments + window strips), Spokes A–D, `30 m` Transfer Ring, and Spoke-D lower-g warehouses (`0.30–0.55 g`) + centrifugal D-T cryo-spheres & HVDC pods (`0.60–0.85 g`) + Spoke-B trim ballast.
     - `DespunCore`: `1,333 MWth` Reactor Core, `333 t` Shadow Shield, `1,000 m` HVDC Boom truss, fixed `350°C` Loop 3 fins (warm red-amber emissive map), Zero-g D-T Fuel & Industrial Bay + Bulk Tanker Berths, bare `165 m` clearance drum spine, Inboard `0g` Passenger Docking Complex (`±X` pylons + aft shuttle bays + berthed ships), and TRRJ collar.
     - `TRRJMast`: Single-plane `127°C` Loop 2 (`~720 m` span) and `7°C` Loop 1 (`~815 m` span) tracking radiator wings + forward comms/flare-sensor tip.
   - Generate procedural hull-plate / truss / radiator normal, roughness, and emissive maps and **bake Ambient Occlusion (`aoMap`)** in Blender so crevice depth is free at runtime.
   - Export Draco-compressed `.glb` (`~20k–50k` tris, 2K textures, ~3–8 MB total).
2. **Dedicated "Orbit 3D" Three.js Viewer Tab** (unmounts 2D SVG/Canvas map views while active):
   - Load the `.glb` via `GLTFLoader` + `DRACOLoader`.
   - Lighting: warm M4V Ross 128 directional key light, cool blue Ross 128 b planetshine fill, lightweight `PMREM` environment map, and additive sprite glow for sun/nav beacons/shuttle RCS plumes (no heavy SSAO or multi-pass bloom; DPR capped at `1.25–1.5` for smooth 30–60 fps on older integrated GPUs).
   - Backdrop: 3D Ross 128 b planet limb sphere + Fresnel blue atmospheric rim shader + starfield.
   - Live animation: `2.0 RPM` ring rotation (supporting `Free` & `Ring` frames), optional slow TRRJ feathering preview, and animated shuttles executing `2.0 RPM` helical spin-match approaches inside the `165 m` clearance drum.

---

## UX & Polish Backlog (Tracked from Code Review)

- [ ] **Tab-aware `SVG` / `PNG` export in `TopBar`** ([App.tsx](src/App.tsx), [TopBar.tsx](src/components/TopBar.tsx))
  - Currently `SVG` / `PNG` export buttons silently no-op outside the `Hybrid` tab because `unrolledSvgRef.current` is only mounted on `Hybrid`.
  - Disable `SVG`/`PNG` with a clear tooltip when unavailable, or support capturing the active 3D WebGL canvas for `PNG` export on `Ortho 3D` and `Orbit 3D`.
- [ ] **Index & Inspector sidebar toggle buttons available on all tabs** ([App.tsx](src/App.tsx))
  - Move `Hide Index` / `Hide Inspector` controls out of the `Hybrid`-only `stage-options` bar so users can collapse or restore sidebars directly on `3D Orthographic Focus`, `Orbit 3D`, and `CSV Table`.
- [ ] **Standard keyboard shortcuts (`Ctrl+Y` Redo & `Escape` to deselect)** ([App.tsx](src/App.tsx))
  - Add `Ctrl/Cmd+Y` for Redo (alongside `Ctrl+Shift+Z`) and `Escape` to clear `selectedLocationId` when no text field or lightbox is focused.
- [ ] **Orbit 3D polish items** ([Orbit3DView.tsx](src/components/Orbit3DView.tsx))
  - Rebuild/update CSV-driven D4 skylights live if Deck-4 atriums/open spaces are edited while the `Orbit 3D` tab is open.
  - Persist the `Sun` azimuth slider angle (`sunAngleDeg`) across tab switches (or in `localStorage`).
  - Add fallback selection highlights for `zone: 'spoke'` and `zone: 'hub'` locations (currently `ring` and `transfer_ring` are highlighted).
- [ ] **Clarify or sync TopBar `Legend` spotlight filter vs `LocationIndexSidebar` type dropdown** ([App.tsx](src/App.tsx), [LocationIndexSidebar.tsx](src/components/LocationIndexSidebar.tsx))
  - Decide whether selecting a type in the TopBar Legend should also filter/badge the Index sidebar or explicitly label them as independent spotlight vs list filters.

