# Ross 128 b Orbital Station — Île du Diable
## Docking, Shuttle Transfer & Fuel Logistics Operations Reference (CONOPS Rev. 4)

| Document ID | Revision | Traffic Authority | Scope |
| :--- | :--- | :--- | :--- |
| `R128-OPS-004` | **Rev. 4 (Synthesis)** | System Traffic Control (`CCC HQ`, Sectors 1–2, Lanes A–B, D1–D2) | Interplanetary Tankers, Passenger Liners, 2.0 RPM Spin-Match Shuttles & Emergency Modes |

> **Companion Plates:** [spoke_d_and_docking_detail_rev4.jpg](file:///home/azathoth/Projekteja/ag_ile_du_diable_maps/resources/reference/spoke_d_and_docking_detail_rev4.jpg) (`R128-ST-005`) and [station_architecture_rev4.jpg](file:///home/azathoth/Projekteja/ag_ile_du_diable_maps/resources/reference/station_architecture_rev4.jpg) (`R128-ST-004`).

---

## 1. Dual-Pole Traffic Segregation (Fuel Depot Heritage)

Because Île du Diable originated as a **Ross 128 b fusion-fuel processing station ("gas station")** before expanding into a `10,000`-resident diplomatic and commercial port, traffic is strictly bifurcated across opposite sides of the `447.1 m` Habitat Ring. The ring itself acts as a physical and procedural firewall between industrial tanker operations and civilian liner traffic.

| Operational Zone | Axial Station (`z`) | Traffic Classes | Primary Cargo / Transfers | Controlling Ring Hub |
| :--- | :--- | :--- | :--- | :--- |
| **Boom-Side Fuel & Bulk Sector** | `680 – 950 m` | Interplanetary D-T tankers, outer-system ice/volatile haulers, ore barges, automated fuel tugs | Raw $\text{H}_2\text{O}$/ice feedstock, bulk Deuterium/Tritium isotopes, refined D-T fuel bunkering, heavy industrial modules | `Fusion Fuel Mgmt Control` (S34–36, Lanes D–F) & `Industrial Cargo Terminal D` (S34–36, Lanes A–B) |
| **Stellar-Side Passenger & Liner Sector** | `1,230 – 1,380 m` | Interstellar/interplanetary passenger liners, colony transports, diplomatic cutters, mail packets, orbital shuttles | Passengers (Diplomatic/1st, 2nd, Steerage), mail, perishables, high-value manufactured goods, crew rotation | `CCC HQ` (S1–2), `Immigration & Customs` (S23–24), `Customs Offices` (S13–14), Spokes A–C |

```mermaid
flowchart TB
    subgraph BOOM["BOOM SIDE (z = 680–950 m): FUEL & HEAVY INDUSTRY"]
        TANKER["Bulk D-T Tankers &<br/>Ice Haulers"] -->|"Radial Offset Capture<br/>(Tug-Assisted)"| BERTH_B["Zero-g Bulk Tanker Berths<br/>& Cryo-Transfer Arms"]
        BERTH_B --> PLANT["D-T Isotope Separation &<br/>Refining Plants (350 MWe)"]
        PLANT -->|"Cargo Shuttles /<br/>Cryo-Pods"| SPOKED["Spoke D Cargo Dock<br/>(0.13 g → 0.85 g Cryo-Spheres)"]
    end

    subgraph STELLAR["STELLAR SIDE (z = 1,230–1,380 m): PASSENGER & LINER PORT"]
        LINER["Passenger & Colony Ships"] -->|"Radial Offset Capture<br/>(±z Hemispheres, Clear of TRRJ Plane)"| BERTH_S["Inboard 0g Docking Complex<br/>(Radial Stand-Off Pylons)"]
        BERTH_S --> BAYS["Aft Shuttle Launch Bays<br/>(z = 1,230 m)"]
        BAYS -->|"165 m Unobstructed<br/>Clearance Drum"| MATCH["2.0 RPM Helical Spin-Match<br/>(0 g → 0.134 g / 6.28 m/s)"]
        MATCH --> RING_DOCKS["30 m Transfer Ring Docks<br/>Spoke A: 1st/Diplo | B: 2nd/Mail<br/>C: Steerage | D: Cargo"]
    end
```

---

## 2. Interplanetary Ship Approach & Departure Protocols

### 2.1 Why Straight-In Axial Approaches Are Prohibited
In Rev. 4, the **Outboard Radiator Mast** (`z = 1,440–1,825 m`) sits forward of the passenger docking hub, and the **Reactor Core** (`z = 0–35 m`) sits aft of the tanker berths. Consequently, straight-in axial (`±z_axis`) approaches are **forbidden** for all vessels:
- A braking failure on an axial approach would send a multi-thousand-ton ship straight down the station spine into the radiators, docking hub, or habitat ring.
- Main fusion/chemical drives must **never** fire toward the station's shadow cone or radiator panels.

### 2.2 Non-Colliding Radial Offset Protocol (Mandatory for All Ships)
1. **Standoff Injection (`5 km` → `2 km`):** Arriving vessels plot a **non-intersecting hyperbolic/offset trajectory** whose miss-distance clears the entire `1,850 m` station envelope by at least `2 km` even on complete engine failure.
2. **Hemisphere Selection (Dynamic TRRJ Keep-Out Plane):**
   - CCC HQ broadcasts the current azimuth of the **Outboard Single-Plane Radiator Mast** (which rotates lazily at `36.5°/day` to stay edge-on to Ross 128).
   - A `±25°` wedge around the radiator plane is designated the **Thermal & Plume Keep-Out Zone**.
   - Arriving passenger liners approach strictly within the two wide **Approach Hemispheres** perpendicular to the radiator plane (`±z_rad`), guaranteeing unobstructed radar/lidar sightlines, zero radiator shadowing, and minimal IR heating on cryogenic ship tanks.
3. **Velocity Match & Main-Engine Lockout (`2 km` Box):** Ships match station orbital velocity outside `2 km`, safe and lock out main drives, and switch to cold-gas/inert RCS or receive **station electric/cold-gas orbital tugs**.
4. **Final Berthing (`≤ 0.10 m/s`):** Station tugs guide the vessel laterally onto one of the radial stand-off docking pylons at the Inboard 0g Docking Complex (`z = 1,230–1,380 m`) or Boom-Side Tanker Berths (`z = 680–950 m`). Maximum contact speed is hard-governed to **`0.10 m/s`** to protect both the docking structure and the quad-redundant armored coolant core inside the central spine.
5. **Departure:** Tugs push departing ships clear to `≥ 1.5 km` in the clear hemisphere before cold-gas separation and main-drive ignition outside `2 km`, with exhaust vectors pointed away from the station.

### 2.3 Boom-Side Fuel Bunkering ("Gas Station" Operations)
- **Raw Feedstock Intake:** Automated ice/volatile haulers dock on the boom-side outer pylons (`z = 700–820 m`), offloading solid water-ice blocks or liquefied volatiles directly into the cracking and electrolysis bays.
- **D-T Processing & Cryo-Storage:** The `350 MWe` industrial bay performs isotope separation, tritium handling, and D-T blending. Bulk reserves are stored in zero-g insulated tanks on the boom and in **centrifugal cryo-spheres along Spoke D** (`0.60–0.85 g`), where artificial gravity provides clean liquid/vapor phase separation (settling ullage without needing ullage thrusters).
- **Quick-Turn Bunkering:** Outbound ships that only need propellant ("gas-and-go") never enter the Stellar-Side passenger corridor; they bunker via umbilical arms at the boom-side tanker berths or via dedicated fuel-tanker tender shuttles at the `2 km` standoff box.

---

## 3. Shuttle Operations & 2.0 RPM Helical Spin-Match Protocol

This is the core daily logistical artery replacing a rotating pressurized hub seal. Moving the Docking Complex inboard to `z = 1,230–1,380 m` reduces the shuttle hop to a short, fast, fully visible transit inside the **`165 m` Unobstructed Spin-Match Clearance Drum (`z = 1,065–1,230 m`)**.

### 3.1 Transfer Ring Dock Assignments (Matching Simulator CSV)
| Transfer Dock | Spoke & Azimuth | Ring Landing Sectors | Traffic & Passenger Class |
| :--- | :--- | :--- | :--- |
| `dock-spoke-a` | **Spoke A (`0°`)** | Sectors 48 / 1 (`Admin Plaza`, `CCC HQ`) | Diplomatic & First Class Passenger Shuttle Dock |
| `dock-spoke-b` | **Spoke B (`90°`)** | Sector 12 (`Intl' Post`, `Customs`, `FGP HQ`) | 2nd Class Passenger & Priority Mail Dock |
| `dock-spoke-c` | **Spoke C (`180°`)** | Sector 24 (`Immigration & Customs`, `Colonists' Staging Hostels`) | Steerage & Colonist Shuttle Dock |
| `dock-spoke-d` | **Spoke D (`270°`)** | Sectors 34–36 (`Terminal D`, `Fuel Mgmt`) | Heavy Cargo & Cryo-Pod Shuttle Dock |

### 3.2 Standard Inbound Flight Profile (`0 g → 0.134 g`)
1. **Launch (`z = 1,230 m`):** A station transfer shuttle (cold-gas $\text{N}_2$ or $\text{H}_2\text{O}$ steam-resistojet RCS—no toxic hypergolics inside the drum) undocks from the aft-facing Shuttle Launch Bays of the Inboard Docking Complex.
2. **Axial Transit (`165 m` Clearance Drum):** Shuttle translates aft toward the rotating Transfer Ring along an outer-radius staging cylinder (`r ≈ 100–140 m`), staying well clear of the central `12 m` spine truss and completely forward of the Habitat Ring's `447.1 m` spokes.
3. **Prograde Helical Spin-Match:** Entering the spin-match envelope (`z ≈ 1,075–1,140 m`), the shuttle fires prograde lateral RCS to spiral inward toward `r = 30.0 m`, matching the Transfer Ring's **`2.0 RPM` (`30.0 s/rev`)** rotation and **`6.28 m/s`** tangential velocity.
4. **Capture & Hard Dock (`z = 1,045–1,065 m`):** Automated lidar/optical docking locks onto the target spoke port (`A`, `B`, `C`, or `D`). Passengers experience a gentle transition from `0 g` to **`0.134 g`**, disembark through the pressurized collar, and descend the spoke elevator to the `1.00 g` ring (`~193 m` descent, `~45–60 s`).
5. **Turnaround Time:** Total gate-to-gate shuttle hop (Docking Complex ↔ Transfer Ring) is **`8–12 minutes`** (vs. `25–35 minutes` with long radiator-bypass detours in Rev. 2).

### 3.3 Standard Outbound Profile (Zero-$\Delta v$ Tangential Release)
1. **Release:** After unlatching from the `30 m` Transfer Ring, the shuttle releases cleanly with zero radial push—instantly departing along a straight tangent line at **`6.28 m/s`** into the unobstructed clearance drum.
2. **Capture & Brake:** At `r ≈ 80–120 m`, the shuttle applies a small `~6.3 m/s` braking burn plus axial translation forward (`+z`) straight into the aft-facing Shuttle Recovery Bays at `z = 1,230 m`.
3. **Why Rev. 4 Eliminates Radiator Strike Risk:** Even if a departing shuttle suffers a **total RCS failure at the exact instant of tangential release**, its `6.28 m/s` tangent vector lies in the plane perpendicular to the spin axis (`z ≈ 1,055 m`)—carrying it cleanly outward into open space (`+r`), **`~385 m` aft of the Outboard Radiator Mast (`z = 1,440 m`)**. It is ballistically impossible for a failed tangential release to hit Loops 1 or 2.

---

## 4. Safety Margins & Off-Nominal Failure Modes

| Failure Scenario | Built-In Architectural Mitigation | Operational Recovery |
| :--- | :--- | :--- |
| **Docking impact at Inboard 0g Hub (`z = 1,230–1,380 m`)** | Tug-only berthing capped at `≤ 0.10 m/s`; radial stand-off pylons act as crushable buffers; Loop 2 & 1 headers sit inside the `12 m` armored central truss in **4 isolated quadrants**. | Auto-valves isolate any breached coolant trunk within `2 s`. Remaining 3 trunks carry `75%` load continuously (habitat Loop 1 stays at `100%`; Boom Industrial Bay sheds `25%` power during repair). |
| **TRRJ Tracking Collar Jam (Radiator Mast stops rotating)** | Fixed at one azimuth, Ross 128 sweeps broadside twice per `9.87-day` orbit. | **Loop 2 (`127°C`)** retains `~70%` capacity even broadside (shed industrial load by `30%` for `~2 days` per half-orbit). **Loop 1 (`7°C`)** temporarily dumps peak habitat heat into emergency water-ice thermal buffers (`Cold Storages`, S38) or runs backup heat-pumps to elevate rejection temperature onto Loop 2 until the TRRJ drive is serviced. |
| **Shuttle RCS failure during 2.0 RPM Spin-Match** | `165 m` unobstructed 360° clearance drum; `385 m` axial separation from radiators. | Failed shuttle drifts radially clear of the ring and docking hub; standby rescue tug from the Inboard Docking Complex intercepts within `3–5 minutes`. |
| **Ross 128 M-Dwarf Superflare (SPE Event)** | Habitat Ring has `4.5 t/m²` bulk shielding; Inboard Docking Complex features a central water-jacketed **Storm Shelter Core** (`10–15 min` warning via forward mast sensors at `z = 1,850 m`). | All shuttle transits hold inside sheltered bays during peak proton flux; visiting ships shelter in their own storm vaults or transfer passengers inboard prior to peak onset. |
| **Spoke D Mass Imbalance (Heavy Cryo-Fuel / Cargo Shift)** | Active trim ballast system opposite Spoke D (`~90°–120°` rim ballast pods + pumped water trim loops). | Automatic water-ballast transfer compensates for cryo-sphere fill/drain cycles so hub bearing dynamic radial loads remain near zero. |
