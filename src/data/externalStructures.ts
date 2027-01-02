export type ExternalStructureCategory =
  | 'Power & Shielding'
  | 'Thermal Rejection'
  | 'Fuel & Industry'
  | 'Docking & Transit'
  | 'Structural & Comms';

export interface ExternalStructureSpec {
  id: string;
  name: string;
  shortName: string;
  category: ExternalStructureCategory;
  color: string;
  axialRange: string;
  rotationState: string;
  gravity: string;
  tagline: string;
  description: string;
  specs: Array<{ label: string; value: string }>;
}

export const EXTERNAL_STRUCTURES: ExternalStructureSpec[] = [
  {
    id: 'ext-reactor',
    name: 'Primary Reactor Core',
    shortName: 'Reactor Core',
    category: 'Power & Shielding',
    color: '#ef4444',
    axialRange: 'z = 0 – 35 m',
    rotationState: 'Despun (Fixed)',
    gravity: '0.00 g',
    tagline: '1,333 MWth primary power core · 400 MWe net output',
    description:
      'High-output fission/fusion primary power plant coupled to closed Brayton/Rankine turbogenerators at 30% net thermal efficiency. Supplies 350 MWe to the boom-side D-T fuel refinery and 50 MWe across the rotary hub coupler to the 10,000-resident Habitat Ring.',
    specs: [
      { label: 'Thermal Output', value: '1,333 MWth' },
      { label: 'Electrical Output', value: '400 MWe net (30% eff.)' },
      { label: 'Load Split', value: '350 MWe Industry / 50 MWe Ring' },
      { label: 'Heat Rejection', value: '933 MWth via Loop 3 (350°C)' },
    ],
  },
  {
    id: 'ext-shield',
    name: 'Radiation Shadow Shield',
    shortName: 'Shadow Shield',
    category: 'Power & Shielding',
    color: '#f97316',
    axialRange: 'z = 35 – 45 m',
    rotationState: 'Despun (Fixed)',
    gravity: '0.00 g',
    tagline: '355 t layered conical shield · 13.7° safe cone',
    description:
      'Flared tungsten, lithium-6 hydride, and boron-carbide layered shadow cone braced directly into the HVDC boom. Casts a strict 13.7° half-angle radiation shadow that encloses all three radiator loops, the fuel bay, the 464 m armored Habitat Ring, and the passenger docking hub to eliminate fast-neutron and gamma skyshine.',
    specs: [
      { label: 'Shield Mass', value: '355 metric tons' },
      { label: 'Pack Depth', value: '2.70 m (W / ⁶LiH / B₄C / W)' },
      { label: 'Safe Half-Angle', value: '13.7° (D_cone = 0.4876 z)' },
      { label: 'Ring Margin', value: '+2.0 m Boom rim / +11.8 m center' },
    ],
  },
  {
    id: 'ext-boom',
    name: '1,000 m HVDC Boom Truss',
    shortName: 'HVDC Boom',
    category: 'Structural & Comms',
    color: '#64748b',
    axialRange: 'z = 45 – 950 m',
    rotationState: 'Despun (Fixed)',
    gravity: '0.00 g',
    tagline: '250 kV HVDC transmission spine & reactor standoff',
    description:
      'Open-lattice structural spine separating the 1,333 MWth reactor core by a full kilometer from the 1g Habitat Ring. Carries redundant 250 kV high-voltage direct-current transmission buses, telemetry fiber conduits, and Loop 3 liquid-metal manifolds while minimizing scattering cross-section.',
    specs: [
      { label: 'Standoff Span', value: '1,000 m (Reactor to Ring center)' },
      { label: 'Power Bus', value: '250 kV HVDC (400 MWe rated)' },
      { label: 'Structure', value: 'Open titanium/carbon lattice truss' },
      { label: 'Attitude', value: 'Inertially fixed to celestial pole' },
    ],
  },
  {
    id: 'ext-loop3',
    name: 'Loop 3 Fixed Boom Radiator',
    shortName: 'Loop 3 (350°C)',
    category: 'Thermal Rejection',
    color: '#c2410c',
    axialRange: 'z = 245 – 665 m',
    rotationState: 'Despun (Fixed)',
    gravity: '0.00 g',
    tagline: '350°C · 71,300 m² · 933 MWth reactor cycle rejection',
    description:
      'Tapered oxidized bronze-metallic fin array fixed rigidly to the HVDC boom strictly inside the 13.7° shadow cone. Operating at 623 K (15.4 kW/m² two-sided flux), Loop 3 rejects 933 MWth of primary power-cycle waste heat without needing high-temperature rotary liquid-metal seals.',
    specs: [
      { label: 'Operating Temp', value: '350°C (623 K)' },
      { label: 'Planform Area', value: '71,300 m² (78,050 m² envelope)' },
      { label: 'Net Rejection', value: '933 MWth (15% margin)' },
      { label: 'Working Fluid', value: 'Liquid NaK/Na or high-P He/CO₂' },
    ],
  },
  {
    id: 'ext-indbay',
    name: 'Zero-g D-T Fuel & Industrial Bay',
    shortName: '0g Fuel Bay',
    category: 'Fuel & Industry',
    color: '#eab308',
    axialRange: 'z = 680 – 950 m',
    rotationState: 'Despun (Fixed)',
    gravity: '0.00 g',
    tagline: '350 MWe D-T isotope refinery, cryo-spheres & tanker berths',
    description:
      'Île du Diable’s original economic engine: an open-truss microgravity refinery receiving volatile/ice feedstocks from outer-system haulers, cracking and blending Deuterium–Tritium fusion fuel mixtures, and bunkering heavy bulk tankers safely segregated on the Boom pole away from passenger traffic.',
    specs: [
      { label: 'Industrial Load', value: '350 MWe continuous' },
      { label: 'Primary Output', value: 'Refined D-T fusion propellant' },
      { label: 'Storage', value: '8 cradled 0g cryogenic D-T spheres' },
      { label: 'Traffic Class', value: 'Bulk tankers & orbital tugs only' },
    ],
  },
  {
    id: 'ext-hub',
    name: 'Central Hub Bearing & Rotary Interface',
    shortName: 'Central Hub',
    category: 'Structural & Comms',
    color: '#38bdf8',
    axialRange: 'z = 950 – 1,045 m',
    rotationState: 'Despun ↔ 2.0 RPM Interface',
    gravity: '0.00 g (axis)',
    tagline: 'Unpressurized main bearing, 50 MWe HVDC & NH₃ rotary union',
    description:
      'Heavy titanium rotary bearing coupling the 1.5-million-ton 2.0 RPM Habitat Ring to the despun spine. Deliberately unpressurized for crew—avoiding catastrophic single-point failure on a man-rated rotating seal—while transferring 50 MWe HVDC power and 40.5 kg/s two-phase ammonia coolant cleanly across the joint.',
    specs: [
      { label: 'Ring Spin Rate', value: '2.00 RPM (30.0 s/rev)' },
      { label: 'Power Transfer', value: '50 MWe contactless / slip-ring' },
      { label: 'Thermal Union', value: '40.5 kg/s two-phase NH₃ (Loop 1)' },
      { label: 'Crew Passage', value: 'External shuttles via Transfer Ring' },
    ],
  },
  {
    id: 'ext-transfer',
    name: '30 m Transfer Ring',
    shortName: 'Transfer Ring',
    category: 'Docking & Transit',
    color: '#0ea5e9',
    axialRange: 'z = 1,045 – 1,065 m',
    rotationState: 'Rotating (2.0 RPM)',
    gravity: '0.134 g',
    tagline: '60 m dia · 6.28 m/s rim · 4 Spoke shuttle airlocks',
    description:
      'Rotating 30-meter-radius shuttle docking collar bolted structurally to the Hub and all four Spokes. Houses four octagonal pressurized shuttle airlocks matching the station’s class-segregated transit spokes: Spoke A (Diplomatic/1st), Spoke B (2nd/Mail), Spoke C (Steerage), and Spoke D (Cargo).',
    specs: [
      { label: 'Radius / Diameter', value: '30.0 m / 60.0 m' },
      { label: 'Tangential Speed', value: '6.28 m/s (2.00 RPM)' },
      { label: 'Local Gravity', value: '0.134 g' },
      { label: 'Docking Ports', value: '4 Spokes (A, B, C, D)' },
    ],
  },
  {
    id: 'ext-spoke-d-ind',
    name: 'Spoke D Lower-g Industrial Complex',
    shortName: 'Spoke D Industry',
    category: 'Fuel & Industry',
    color: '#f59e0b',
    axialRange: 'Spoke D (270° · S34–39)',
    rotationState: 'Rotating (2.0 RPM)',
    gravity: '0.13 – 0.85 g',
    tagline: 'Tiered lower-g cargo warehouses, centrifugal D-T spheres & HVDC pods',
    description:
      'Reinforced industrial truss along Spoke D linking the 0.134 g Cargo Shuttle Dock down to 1g Terminal D and Fusion Fuel Mgmt Control (Sectors 34–39). Mid-spoke holds pressurized 0.30–0.55 g cargo transfer pods; outer-spoke houses 0.60–0.85 g centrifugal D-T cryo-spheres (natural ullage settling) and HVDC substations, balanced by a trim ballast pod on Spoke B.',
    specs: [
      { label: 'Mid-Spoke Bays', value: '0.30 – 0.55 g cargo transfer pods' },
      { label: 'Outer Cryo-Spheres', value: '0.60 – 0.85 g centrifugal D-T storage' },
      { label: 'Ring Anchor', value: 'Sectors 34–39 (Terminal D / HVDC D)' },
      { label: 'Counterbalance', value: 'Trim ballast pod on opposite Spoke B' },
    ],
  },
  {
    id: 'ext-marshalling',
    name: '165 m Spin-Match Clearance Drum',
    shortName: 'Clearance Drum',
    category: 'Docking & Transit',
    color: '#06b6d4',
    axialRange: 'z = 1,065 – 1,230 m',
    rotationState: 'Clear Flight Volume',
    gravity: '0.00 g',
    tagline: 'Unobstructed 360° corridor for 2.0 RPM helical shuttle transfers',
    description:
      'Dedicated 165-meter-long obstacle-free flight volume surrounding only the bare 12 m central spine truss. Allows orbital transfer shuttles launching from the Inboard 0g Docking Hub to execute smooth 2.0 RPM helical spin-match approaches to the Transfer Ring—and zero-Δv tangential releases—clear of all radiator wings and docked liners.',
    specs: [
      { label: 'Clear Length', value: '165 m (z = 1,065 – 1,230 m)' },
      { label: 'Spine Obstruction', value: '12 m dia bare lattice truss only' },
      { label: 'Approach Profile', value: '2.0 RPM prograde helix (6.28 m/s)' },
      { label: 'Departure Profile', value: 'Passive tangential release' },
    ],
  },
  {
    id: 'ext-dock',
    name: 'Inboard 0g Passenger Docking Complex',
    shortName: '0g Docking Hub',
    category: 'Docking & Transit',
    color: '#3b82f6',
    axialRange: 'z = 1,230 – 1,380 m',
    rotationState: 'Despun (Fixed)',
    gravity: '0.00 g',
    tagline: 'Passenger liner berths, aft shuttle bays & quad-redundant coolant core',
    description:
      'Primary zero-g port for interplanetary passenger liners, colony ships, diplomatic couriers, and mail vessels. Features aft-facing shuttle launch/recovery bays directly overlooking the 165 m clearance drum, skeletal ±Z stand-off docking pylons oriented perpendicular to the radiator plane, and four Whipple-armored external coolant trunks carrying Loops 1 & 2 forward to the TRRJ.',
    specs: [
      { label: 'Axial Length', value: '150 m (z = 1,230 – 1,380 m)' },
      { label: 'Liner Berths', value: 'Skeletal ±Z pylons (⊥ radiator plane)' },
      { label: 'Shuttle Ops', value: 'Aft launch/recovery bays' },
      { label: 'Coolant Core', value: '4× armored trunks (75% N-1 survival)' },
    ],
  },
  {
    id: 'ext-trrj',
    name: 'Thermal Standoff & TRRJ Collar',
    shortName: 'TRRJ Collar',
    category: 'Thermal Rejection',
    color: '#a855f7',
    axialRange: 'z = 1,380 – 1,440 m',
    rotationState: 'Tracked (1 rev / 9.87 d)',
    gravity: '0.00 g',
    tagline: 'Thermal Radiator Rotary Joint feathering Loops 2 & 1 edge-on to Ross 128',
    description:
      'Plume/thermal baffle disk paired with a slow-turning Thermal Radiator Rotary Joint (0.00007 RPM—one revolution per Ross 128 b’s 9.87-day year). Continuously feathers the single-plane Loop 2 and Loop 1 radiator mast edge-on to Ross 128 so both radiating faces stare permanently into deep space with zero station gyroscopic precession.',
    specs: [
      { label: 'Tracking Rate', value: '1 rev / 9.87 days (0.00007 RPM)' },
      { label: 'Solar Alignment', value: 'Continuous edge-on feathering' },
      { label: 'Thermal Load', value: '400 MWth passed (350 L2 + 50 L1)' },
      { label: 'Protection', value: 'Aft RCS plume & thermal shield disk' },
    ],
  },
  {
    id: 'ext-loop2',
    name: 'Loop 2 Tracking Radiator Wing',
    shortName: 'Loop 2 (127°C)',
    category: 'Thermal Rejection',
    color: '#6366f1',
    axialRange: 'z = 1,440 – 1,680 m',
    rotationState: 'TRRJ Tracked',
    gravity: '0.00 g',
    tagline: '127°C · 157,400 m² · 350 MWth industrial & fuel-refinery rejection',
    description:
      'Massive single-plane charcoal-slate radiator wing spanning ~710 m tip-to-tip inside the widest section of the 13.7° shadow cone. Rejects 350 MWth of waste heat piped forward from the Zero-g D-T Fuel & Industrial Bay with a 1.0 deep-space view factor, separated from cold Loop 1 by a 20 m reflective thermal break.',
    specs: [
      { label: 'Operating Temp', value: '127°C (400 K)' },
      { label: 'Planform Area', value: '157,400 m² (~710 m avg span)' },
      { label: 'Net Rejection', value: '350 MWth (15% margin)' },
      { label: 'Working Fluid', value: 'Two-phase water/steam (~160 kg/s)' },
    ],
  },
  {
    id: 'ext-loop1',
    name: 'Loop 1 Tracking Radiator Wing',
    shortName: 'Loop 1 (7°C NH₃)',
    category: 'Thermal Rejection',
    color: '#0284c7',
    axialRange: 'z = 1,700 – 1,825 m',
    rotationState: 'TRRJ Tracked',
    gravity: '0.00 g',
    tagline: '7°C · 93,800 m² · 50 MWth Habitat Ring life-support rejection',
    description:
      'Outboard bright ceramic-white ammonia radiator wing spanning ~805 m tip-to-tip—wider than the entire Habitat Ring diameter. Operating at 280 K to reject the 50 MWth life-support and electrical heat load of the 10,000-resident Habitat Ring, thermally isolated from warmer Loop 2 and continuously feathered edge-on to Ross 128.',
    specs: [
      { label: 'Operating Temp', value: '7°C (280 K)' },
      { label: 'Planform Area', value: '93,800 m² (~805 m avg span)' },
      { label: 'Net Rejection', value: '50 MWth (Habitat Ring ECLSS)' },
      { label: 'Working Fluid', value: 'Two-phase ammonia NH₃ (40.5 kg/s)' },
    ],
  },
  {
    id: 'ext-comms',
    name: 'Forward Deep-Space Comms & Flare Mast',
    shortName: 'Comms & Flare Mast',
    category: 'Structural & Comms',
    color: '#14b8a6',
    axialRange: 'z = 1,825 – 1,850 m',
    rotationState: 'TRRJ / Gimbal',
    gravity: '0.00 g',
    tagline: 'Optical/RF deep-space comms, nav beacons & Ross 128 flare sensors',
    description:
      'Cruciform-finned telemetry and sensor boom crowning the forward Celestial Pole tip of the station at z = 1,850 m, completely clear of docking plumes and structural multipath. Hosts high-gain laser/RF downlinks to Ross 128 b and asteroid mines, plus early-warning X-ray/magnetometer arrays watching Ross 128 for M-dwarf superflares.',
    specs: [
      { label: 'Axial Station', value: 'z = 1,825 – 1,850 m (station tip)' },
      { label: 'Comms Suite', value: 'Optical laser + Ka/X-band deep space' },
      { label: 'Space Weather', value: 'Ross 128 flare & CME early warning' },
      { label: 'Navigation', value: '360° approach transponder beacon' },
    ],
  },
];

export const EXTERNAL_STRUCTURE_BY_ID = new Map<string, ExternalStructureSpec>(
  EXTERNAL_STRUCTURES.map((s) => [s.id, s])
);
