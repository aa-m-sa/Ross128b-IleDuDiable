# Île du Diable — Ring Habitat Mapping Tool

Interactive 2D & 3D orthographic mapping workbench for the **Ross 128 b Orbital Station (Île du Diable)** ring habitat (`48 Sectors × 6 Lanes × 4 Decks | 576 Airtight Blocks`), with live two-way CSV sync.

## Quick Start

Requires **Node.js 20+** and **pnpm**.

```bash
pnpm install
pnpm dev
```

Open `http://localhost:5173`. To preview the read-only viewer locally, open `http://localhost:5173/?view=1`.

Run the unit test suite:

```bash
pnpm test
```

## Two-Way CSV Sync

The single source of truth is `definitions/Ile du Diable locations.csv`:

- **Edit in the app** (drag on the unrolled grid, edit fields in the Inspector, or delete/undo) → automatically writes back to `definitions/Ile du Diable locations.csv` on disk.
- **Edit the CSV directly** in VS Code, LibreOffice, or Excel → Vite's file watcher immediately reloads the updated map in the browser.

### CSV Schema

```csv
id,zone,sector_start,sector_end,lane_start,lane_end,deck_start,deck_end,name,type,layer,notes
```

| Column | Values |
| :--- | :--- |
| `id` | Unique slug (auto-generated if blank) |
| `zone` | `ring`, `transfer_ring`, `spoke`, `hub` |
| `sector_start`, `sector_end` | `1`–`48` (supports wrap-around, e.g. `47` to `2`, or `1` to `48` for ring-wide) |
| `lane_start`, `lane_end` | `A`–`F` on `ring` (`A` = Stellar Side, `F` = Boom Side); `A`–`D` for spokes/transfer docks |
| `deck_start`, `deck_end` | `1`–`4` (`D1` = 1.00 g outer, `D4` = 0.95 g inner) |
| `name` | Display label |
| `type` | `building`, `open_area`, `walkway`, `tramway`, `dock`, `residential`, `commercial`, `industrial`, `utility`, `medical` |
| `layer` | `structure`, `artery`, `atrium`, `bridge` |
| `notes` | Free-text description / lore |

## Views & Controls

- **Unrolled Constant-g Plan**: Split (`01–24 / 25–48`) or single-strip view, Deck switcher (`All`, `D1`–`D4`), bulkhead & artery overlays, and **drag-to-create** on empty grid cells.
- **Axial Ring View**: Circular 48-sector ring from the Stellar Pole with spokes A–D and clickable 30 m transfer ring docks.
- **Live Cross-Section (74 m × 18 m)**: Updates on hover/click for any sector, showing vertical stacking across Lanes A–F and Decks D1–D4.
- **3D Orthographic View**: True orthographic Three.js projection with **Full Ring** and **Sector Cutaway** modes, a **Deck Explode** slider, camera presets (`Iso`, `Top`, `Side`), and click-to-select raycasting.
- **Export**: Download CSV, vector SVG, or 2× PNG plates directly from the top bar.

## Deployment (GitHub Pages Read-Only Viewer)

Production builds (`pnpm build`) automatically:
- Bundle the latest `definitions/Ile du Diable locations.csv` and `definitions/connection-rules.json` directly into the static site.
- Enable **Read-Only Viewer Mode** (hiding editing controls and rendering the Inspector as a clean Location / Lore card).
- Use relative asset paths (`base: './'`) so the bundle works on any GitHub Pages URL or custom domain.

### Publish to GitHub Pages (Free)

1. Push this repository to GitHub (public or private with Pages enabled):
   ```bash
   git remote add origin https://github.com/<your-username>/<repo-name>.git
   git push -u origin master
   ```
2. On GitHub, open **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
3. The included workflow ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)) will automatically run `pnpm test`, build `dist/`, and publish your viewer at:
   `https://<your-username>.github.io/<repo-name>/`

Every time you edit the station locally and push updated `definitions/Ile du Diable locations.csv` or `definitions/connection-rules.json`, GitHub Pages will automatically rebuild and publish the latest map.
