# Ross 128 b Orbital Station — Île du Diable
## System Architecture Monograph & Engineering Baseline (Rev. 4 — Synthesis Configuration)

| Document ID | Revision | Baseline Role | Power / Population | Ring Spec |
| :--- | :--- | :--- | :--- | :--- |
| `R128-ST-004` | **Rev. 4.1 (Synthesis)** | Orbital D-T Fuel Depot, Industrial Transit Node & 1g Habitat | `1,333 MWth / 400 MWe` \| `10,000 Pop.` | `447.1 m D1 / 464.0 m Ext. Dia \| 80 m × 36 m Hull \| 2.0 RPM` |

> **Companion Plates:** [station_architecture_rev4.jpg](file:///home/azathoth/Projekteja/ag_ile_du_diable_maps/resources/reference/station_architecture_rev4.jpg) (`R128-ST-004`) and [spoke_d_and_docking_detail_rev4.jpg](file:///home/azathoth/Projekteja/ag_ile_du_diable_maps/resources/reference/spoke_d_and_docking_detail_rev4.jpg) (`R128-ST-005`).
> **Supersedes:** `R128-ST-001` (Draft), `R128-ST-002` (Rev. 2), and `R128-ST-003` (Rev. 3) (archived in [archive/](file:///home/azathoth/Projekteja/ag_ile_du_diable_maps/resources/reference/archive/)) regarding axial placement of the 0g Docking Complex, radiator geometry, and attitude-control architecture. All **Ring Habitat** geometry (`48 Sectors × 6 Lanes × 4 Decks = 576 Airtight Blocks`), **Spokes A–D**, and **30 m Transfer Ring** definitions in [Ile du Diable locations.csv](file:///home/azathoth/Projekteja/ag_ile_du_diable_maps/definitions/Ile%20du%20Diable%20locations.csv) remain unchanged and fully compatible.

---

## 1. Design Philosophy & Historical Origin

Île du Diable was not originally conceived as a luxury passenger terminal. At the start of Ross 128 b colonization, the station was built as an **orbital "gas station" and industrial transit node**:

1. **Primary Original Function — Fusion Fuel Logistics & Processing:** Receiving raw volatile/ice feedstocks and bulk isotopes from outer-system haulers, refining and blending **Deuterium–Tritium (D-T) fusion propellant mixtures** in microgravity (`350 MWe` dedicated industrial load on the reactor boom), and bunkering interplanetary tankers and planetary transfer vehicles.
2. **Secondary Original Function — Industrial Transit & Staging:** Zero-g cargo transshipment, lower-g centrifugal cryogenic storage and warehousing along **Spoke D** (`0.13–0.85 g`), and light 1g machine shops (`Sectors 34–39`).
3. **Subsequent Expansion — 10,000-Person Administrative & Commercial Metropolis:** As Ross 128 b grew, the 1g habitat ring evolved into a major diplomatic, commercial, customs, and residential hub (`50 MWe` habitat load) while retaining the rugged, segregated spine layout of its fuel-depot origins.

### Core Architectural Constraints Preserved
- **No pressurized man-rated rotating seal:** To avoid single-point catastrophic wear and maintenance overhead on a large-diameter rotating pressure bearing, there is **no direct pressurized passenger passage** between the 2.0 RPM habitat ring and the non-rotating central axis. All personnel and pressurized cargo cross via external shuttles docking at the **30 m radius Transfer Ring** (`0.134 g`, `6.28 m/s`).
- **Dual-pole traffic segregation:** Dirty, hazardous, high-mass **fuel tanker and bulk industrial traffic** docks exclusively on the **Boom Side (Lane F side)** at the Zero-g Industrial Bay. **Passenger liners, colony ships, mail, and diplomatic vessels** dock exclusively on the **Stellar / Forward Side (Lane A side)**.
- **Strict 13.7° radiation shadow cone:** All major structural mass—including all three radiator loops and the full `464.0 m × 80.0 m` armored habitat hull (`R_out = 232.0 m` even at its aft-most Boom rim `z = 960 m`)—remains strictly inside the shadow cone cast by the `355 t` shadow shield to prevent fast-neutron/gamma skyshine scattering into the habitat ring and docking complex.

---

## 2. Why Rev. 4 (Synthesis) Replaces Rev. 2

In Rev. 2, placing **Loops 2 & 1** (~`251,200 m²` of fragile coolant panels) *between* the Transfer Ring and the tip-mounted 0g Docking Complex forced every passenger shuttle to fly past the radiators, put heavy docked ships at the end of a long lever arm, and introduced wing-to-wing self-irradiation in a cruciform layout.

**Rev. 4 Synthesis** combines two structural fixes:
1. **Inboard Docking, Outboard Radiators:** The **0g Passenger Docking Complex** moves immediately outboard of the unobstructed `165 m` spin-match clearance drum. Shuttles make a short, clean hop and never fly near any radiator.
2. **Outboard Single-Plane Tracking Radiator Mast:** Loops 2 & 1 sit at the far forward pole where the `13.3°` shadow cone is widest (`681–863 m` diameter), arranged in a **single flat plane** (view factor `1.0`) mounted on a slow **Thermal Radiator Rotary Joint (TRRJ)** collar so both loops stay permanently edge-on to Ross 128.

```mermaid
flowchart LR
    R["Reactor Core<br/>1,333 MWth<br/>z = 0–35 m"] --> S["Shadow Shield<br/>355 t (13.7° cone)<br/>z = 35–45 m"]
    S --> L3["1,000 m HVDC Boom<br/>+ Loop 3 (350°C)<br/>z = 45–665 m"]
    L3 --> IND["Zero-g Fuel & Industry<br/>350 MWe + Tanker Berths<br/>z = 680–950 m"]
    IND --> RING["1g Habitat Ring<br/>447.1 m D1 / 464 m Ext.<br/>80 m × 36 m | z = 960–1,040 m"]
    RING --> TR["30 m Transfer Ring<br/>0.134 g | 6.28 m/s<br/>z = 1,045–1,065 m"]
    TR --> DRUM["360° Clearance Drum<br/>Unobstructed Spin-Match<br/>z = 1,065–1,230 m"]
    DRUM --> DOCK["0g Passenger Docking<br/>Inboard Hub + Shuttle Bays<br/>z = 1,230–1,380 m"]
    DOCK --> TRRJ["Thermal Buffer &<br/>TRRJ Collar (1 rev/9.87 d)<br/>z = 1,380–1,440 m"]
    TRRJ --> RAD["Single-Plane Radiator Mast<br/>Loop 2 (127°C) & Loop 1 (7°C)<br/>z = 1,440–1,825 m"]
```

---

## 3. Orbital Regime & Attitude Control (Zero-Precession Baseline)

### 3.1 Orbital Placement
Île du Diable occupies a **high circular equatorial parking orbit** around Ross 128 b:

| Parameter | Baseline Value | Rationale |
| :--- | :--- | :--- |
| **Orbital Altitude** | `~20,000 km` (`r ≈ 27,200 km`, assuming $R_p \approx 7,200\text{ km}$) | Outside deep gravity well and near-planet radiation/flare hazards; minimal planetshine. |
| **Orbital Period** | `~10.1 hours` (assuming $M_p \approx 1.5\,M_\oplus$) | Regular equatorial launch windows to/from Ross 128 b spaceports. |
| **Orbital Velocity / Escape $\Delta v$** | `v_orb ≈ 4.70 km/s` \| `Δv_esc ≈ 1.95 km/s` | Low capture/departure cost for interplanetary D-T fuel tankers ("gas station" efficiency). |
| **Planetshine View Factor** | `< 0.07` nadir (`< 0.015` on edge-on radiator faces) | Negligible IR heat load on `7°C` Loop 1 even over Ross 128 b's dayside. |

### 3.2 Inertially Fixed Spin Axis (Solving Gyroscopic Precession)
With `4.5 t/m²` bulk radiation shielding over a `447.1 m × (74 m × 18 m)` torus, the rotating habitat ring has a total mass of **`~1.5 × 10⁶ metric tons`** and spin angular momentum:

$$L = I\omega \approx \left(1.5 \times 10^9\text{ kg}\right)(223.55\text{ m})^2(0.20944\text{ rad/s}) \approx 1.57 \times 10^{13}\text{ N}\cdot\text{m}\cdot\text{s}$$

Precessing a single ring to track Ross 128 around its `9.87-day` orbit (`36.5°/day`) would demand `~116 MN·m` of continuous torque (`116 kN` thrust on a `1,000 m` arm)—physically prohibitive without a counter-rotating twin ring.

**Rev. 4 Solution:**
- The station's spin axis is **inertially fixed perpendicular to Ross 128 b's heliocentric orbital plane** (pointing at the system's celestial pole). Continuous precession torque is **zero**.
- **Ross 128 (M4V red dwarf)** remains permanently **~90° off the spin axis**, sweeping 360° around the station's equatorial plane once every `9.87 days`.
- **Ross 128 b (the planet)** also remains **~90° off the spin axis** in the equatorial plane.
- Because the **Outboard Radiator Mast** sits on a slow **TRRJ tracking collar** (`1 revolution per 9.87 days ≈ 0.00007 RPM`), the single-plane radiator array continuously feathers **edge-on to Ross 128** while rotating almost imperceptibly. Its flat radiating faces stare into deep space ($\pm\hat{z}_{\text{rad}}$) year-round.
- **CSV / App Naming Continuity:**
  - **Stellar Side (`Lane A` / Forward Pole):** Faces the open celestial pole and passenger docking complex (clean starfield views, high real-estate value—matching `Mid-lux Residential Block 40` lore).
  - **Boom Side (`Lane F` / Reactor Pole):** Faces the 1,000 m industrial spine, fuel refinery, and reactor (industrial/cluttered views—matching `Lower Mid Residential F` lore).

---

## 4. Master Axial Stationing Table (`z = 0 m` to `1,850 m`)

All axial coordinates are measured from the reactor core center (`z = 0 m`) toward the Stellar/Forward Pole. Shadow cone diameter follows $D_{\text{cone}}(z) = 2 z \tan(13.7^\circ) = 0.4876\,z$.

| Axial Zone (`z`) | Length | Cone Dia. ($D_{\text{cone}}$) | Subsystem / Element | Rotation State | Primary Function & Key Specs |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `0 – 35 m` | `35 m` | — | **Reactor Core** | Fixed | `1,333 MWth` fission/fusion primary core + Brayton/Rankine power conversion (`400 MWe` net, `30%` eff.). |
| `35 – 45 m` | `10 m` | — | **Shadow Shield** | Fixed | `355 t` layered cone (`35 cm W / 220 cm ⁶LiH / 5 cm B₄C / 10 cm W`, `2.70 m` shield pack); defines `13.7°` half-angle safe cone enclosing the full `464 m` armored ring. |
| `45 – 245 m` | `200 m` | `22 – 119 m` | **Forward Boom Truss** | Fixed | Open-lattice `250 kV HVDC` transmission spine + thermal stand-off from reactor. |
| `245 – 665 m` | `420 m` | `119 – 324 m` | **Loop 3 Radiator Array** | Fixed | `350°C` (`623 K`), `71,300 m²` planform (`933 MWth` primary power-cycle heat rejection). Fixed trapezoidal fins inside cone (`~75,200 m²` usable envelope, `~1.05×` margin). |
| `665 – 680 m` | `15 m` | `324 – 332 m` | **Industrial Thermal Buffer** | Fixed | Plume baffle & structural transition to fuel refinery. |
| `680 – 950 m` | `270 m` | `332 – 463 m` | **Zero-g Industrial & Fuel Complex** | Fixed | `350 MWe` industrial load. **D-T isotope separation & mixing plants**, cryo-liquefaction, volatile/ice feedstock crackers, and **Heavy Bulk Tanker Berths** (segregated boom-side fuel docks). |
| `950 – 960 m` | `10 m` | `463 – 468 m` | **Aft Hub Bearing & Rotary Interface** | Interface | Unpressurized main ring bearing, contactless/slip-ring `50 MWe` HVDC coupler, and compact two-phase $\text{NH}_3$ Loop 1 rotary fluid union (`40.5 kg/s`). |
| `960 – 1,040 m` | `80 m` | `468 – 507 m` | **1g Rotating Habitat Ring & Spokes** | **2.0 RPM** | **`464.0 m` ext. dia (`447.1 m` D1 floor at `1.00 g`), `80 m` axial × `36 m` radial armored hull** (`48` chunky flat-beveled modular segments w/ deep inter-module joints). Houses `2.5 m` **Deck 0** outer technical bilge + outer keel/shield (`R = 223.6–232.0 m`), `74 m × 18 m` habitable **`D1–D4`** core (`576` airtight blocks, `R = 205.6–223.6 m`), and `7.4 m` **Partial Deck 5** 48-bay coffered inner gallery (`R = 196.0–203.4 m`, recessed D4 skylights at coffer floor). **Spoke D** (`270°`, S34–39) hosts lower-g (`0.13–0.85 g`) warehouses, centrifugal cryo-spheres, and HVDC pods. |
| `1,045 – 1,065 m` | `20 m` | `510 – 519 m` | **30 m Transfer Ring** | **2.0 RPM** | `30.0 m` radius (`60.0 m` dia), `6.28 m/s` tangential velocity, `0.134 g`. Four spoke docks: **Spoke A** (Diplomatic/1st), **Spoke B** (2nd/Mail), **Spoke C** (Steerage), **Spoke D** (Cargo). |
| `1,065 – 1,230 m` | `165 m` | `519 – 600 m` | **360° Spin-Match Clearance Drum** | Clear Volume | Completely unobstructed free-flight volume around the bare central spine (`12 m` dia truss). Dedicated to `2.0 RPM` helical spin-match approaches & `6.28 m/s` tangential departures. |
| `1,230 – 1,380 m` | `150 m` | `600 – 673 m` | **Inboard 0g Docking Complex** | Fixed | **Passenger & Colony Ship Hub.** Aft-facing shuttle launch/recovery bays directly overlooking the clearance drum; 4–8 radial stand-off docking pylons for visiting liners; armored quad-redundant coolant core running through central spine. |
| `1,380 – 1,440 m` | `60 m` | `673 – 702 m` | **Thermal Standoff & TRRJ Collar** | Transition | Plume/thermal shield + slow **Thermal Radiator Rotary Joint** (`1 rev / 9.87 days`, `0.00007 RPM`) feeding Loops 2 & 1 onto the tracking mast. |
| `1,440 – 1,680 m` | `240 m` | `702 – 819 m` | **Loop 2 Radiator Wing (Single Plane)** | **TRRJ Tracked** | `127°C` (`400 K`), `157,400 m²` planform (`350 MWth` industrial & D-T processing heat). Single flat plane (`~708 m` avg usable span × `240 m` = `169,800 m²` envelope inside cone). |
| `1,680 – 1,700 m` | `20 m` | `819 – 829 m` | **Inter-Loop Thermal Break** | **TRRJ Tracked** | Structural gap + reflective baffle isolating `127°C` Loop 2 from `7°C` Loop 1. |
| `1,700 – 1,825 m` | `125 m` | `829 – 890 m` | **Loop 1 Radiator Wing (Single Plane)** | **TRRJ Tracked** | `7°C` (`280 K`), `93,800 m²` planform (`50 MWth` habitat ring heat). Single flat plane (`~803 m` avg usable span × `125 m` = `100,400 m²` envelope inside cone). |
| `1,825 – 1,850 m` | `25 m` | `890 – 902 m` | **Forward Mast Tip & Comms/Sensor Boom** | **TRRJ / Gimbal** | Optical/RF deep-space comms, navigation beacons, and flare-monitoring sensors clear of docking traffic. |

---

## 5. Power & Thermal Rejection Architecture

### 5.1 Three-Loop Thermal Budget (Verified)
Assuming $\epsilon = 0.90$ two-sided flat-plate radiation ($q_{\text{gross}} = 2 \epsilon \sigma T^4$ per $\text{m}^2$ of planform area) and a `~15%` real-world derating factor for fin root-to-tip $\Delta T$, micrometeoroid header redundancy, and residual planetshine:

| Loop | Temp ($T$) | Source Load | Planform Area | Gross Radiative Flux ($2\epsilon\sigma T^4$) | Gross Capacity | Net Rated Rejection (`0.85×`) | Working Fluid & Flow |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Loop 3** | `350°C` (`623 K`) | Reactor power cycle waste heat | `71,300 m²` | `15,388 W/m²` | `1,097 MWth` | **`933 MWth`** | Liquid metal (NaK/Na) or high-P He/CO₂; fixed boom fins. |
| **Loop 2** | `127°C` (`400 K`) | Zero-g Fuel & Industrial Bay (`350 MWe`) | `157,400 m²` | `2,616 W/m²` | `412 MWth` | **`350 MWth`** | Two-phase water/steam (`~160 kg/s`) or pressurized water (`ΔT = 40 K`, `~2,050 kg/s`) via 4 armored spine mains. |
| **Loop 1** | `7°C` (`280 K`) | 1g Habitat Ring life support (`50 MWe`) | `93,800 m²` | `629 W/m²` | `59 MWth` | **`50 MWth`** | **Two-phase ammonia ($\text{NH}_3$)** (`h_fg ≈ 1,236 kJ/kg` ⇒ `~40.5 kg/s`, `~64 L/s` liquid return). |
| **Total** | — | **`1,333 MWth`** | **`322,500 m²`** | — | `1,568 MWth` | **`1,333 MWth`** | Full energy balance closed with 15% operational margin. |

### 5.2 Engineering Notes on Critical Interfaces
1. **Why Loop 3 does not need to rotate:** At `350°C`, two-sided emission is `~15.4 kW/m²`. Even when Ross 128 (`~1,880 W/m²`, absorbed `~600–900 W/m²` on one face) shines broadside twice every `9.87 days`, the net penalty is `< 6%`—well inside the `15%` margin. Fixing Loop 3 directly to the reactor boom avoids high-temperature rotary liquid-metal seals.
2. **Why Loop 1 uses Two-Phase Ammonia across the Hub Bearing:** A single-phase water loop at `ΔT = 10 K` would require `~1,200 kg/s` across the rotating hub interface. Two-phase ammonia cuts flow by **30×** to **`~40.5 kg/s`**, allowing a compact, unmanned, double-walled rotary fluid union with leak-recovery scavenging—orders of magnitude simpler and safer than a `4 m` man-rated pressurized passenger bearing.
3. **Armored Spine Core through the Inboard Docking Complex:** Because Loop 2 (`350 MWth`) and Loop 1 (`50 MWth`) traverse the `150 m` Inboard Docking Complex (`z = 1,230–1,380 m`) to reach the TRRJ collar, their mains are split into **four independent, Whipple-armored axial trunks** inside the `12 m` structural truss core with automatic sector isolation valves. Losing any single trunk retains `75%` immediate cooling capacity (100% with industrial load shedding).
4. **Why Loop 2 stays on the Forward Pole rather than the Boom:** Fitting `157,400 m²` on the `1,000 m` boom alongside Loop 3 (`71,300 m²`) and the `270 m` Zero-g Industrial Complex is impossible inside the `13.3°` cone without stretching the boom to `~1,500 m`. Moving Loop 2 outboard of the docking complex utilizes the `681–794 m` wide cone for short, stiff wings with a `1.0` view factor.

---

## 6. Habitat Ring & Spoke Geometry Summary (`80 m × 36 m` Armored Hull, Unchanged `D1–D4` Habitable Core)

| Parameter | Value | Notes |
| :--- | :--- | :--- |
| **Habitable D1 Floor Radius / Dia** | `223.56 m` / `447.1 m` | Exact `1.00 g` at `2.00 RPM` (`46.8 m/s` rim speed); circumference `1,404.6 m` (`48 Sectors`, `~29.3 m` arc/sector). |
| **Exterior Armored Envelope** | **`464.0 m` ext. dia × `80.0 m` axial × `36.0 m` radial** | `R_out = 232.0 m` (outer keel armor extremities) to `R_in = 196.0 m` (Partial-D5 coffer rim), built as **48 chunky flat-beveled modular hull segments** separated by deep recessed inter-module joints. |
| **Outer Keel, Shield & Deck 0 (`R = 223.56–232.0 m`)** | `8.44 m` radial outboard of D1 | **`2.50 m` Deck 0 Technical Bilge (`1.01 g`)** (`2.0 m` clear crawlway + `0.5 m` D1 slab for tension keel girders, active trim-ballast tanks, gravity sumps, HVDC & $\text{NH}_3$ return headers) + **`2.50 m` `4.5 t/m²` bulk shield & pressure shell** + **`3.44 m` beveled exoskeleton keel armor**. |
| **Habitable Core (`D1–D4`, `R = 205.56–223.56 m`)** | `74.0 m` axial × `18.0 m` radial | `6 Lanes` (`A` Stellar → `F` Boom, `±37 m` + `3.0 m` shielded beveled sidewalls per side) × `4 Decks` (`D1` `1.00 g` → `D4` `0.95 g`) = `576` airtight blocks (unchanged CSV baseline). |
| **Inner Roof & Partial Deck 5 Coffered Gallery (`R = 196.0–205.56 m`)** | `9.56 m` radial inboard of D4 | `2.20 m` overhead `4.5 t/m²` roof shield / recessed radiation-shielded D4 skylight glazing at the **coffer floor (`R = 203.4 m`)** + **`7.36 m` Partial Deck 5 (`0.88–0.90 g`)** forming **48 uniform repeating coffer bays** (`46 m` central trench across Lanes B–E framed by `17 m` Stellar & Boom roof utility shoulders, crane rails, louver drives, and oblique solar-flare baffle walls). |
| **Rotation Rate** | `2.00 RPM` (`30.0 s/rev`, `ω = 0.2094 rad/s`) | Zero precession torque; D1 floor remains exactly `1.00 g`. |
| **30 m Transfer Ring** | `30.0 m` radius (`60.0 m` dia) | `6.28 m/s` tangential speed, `0.134 g` radial gravity; spokes A, B, C, D. |
| **Spoke D (`270°`, S34–39)** | Lower-g industrial & fuel spine | `0.13–0.55 g` cargo warehouses & enlarged cargo platform; `0.60–0.85 g` centrifugal D-T fuel cryo-spheres & HVDC pods feeding `Terminal D` and `Fusion Fuel Mgmt Control`. Trim ballast pod opposite Spoke D (`~90°–120°` trim zone) maintains dynamic balance. |
