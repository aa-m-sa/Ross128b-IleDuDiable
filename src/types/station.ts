export const SECTORS_COUNT = 48;
export const SECTORS = Array.from({ length: SECTORS_COUNT }, (_, i) => i + 1);

export const LANES = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export type Lane = (typeof LANES)[number];

export const SPOKE_NAMES = ['A', 'B', 'C', 'D'] as const;
export type SpokeName = (typeof SPOKE_NAMES)[number];

export const DECKS = [1, 2, 3, 4] as const;
export type Deck = (typeof DECKS)[number];

export const DECK_INFO: Record<Deck, { label: string; gravity: string; elevation: string }> = {
  1: { label: 'D1 (Outer)', gravity: '1.00 g', elevation: '0.0 m' },
  2: { label: 'D2', gravity: '0.98 g', elevation: '4.5 m' },
  3: { label: 'D3', gravity: '0.97 g', elevation: '9.0 m' },
  4: { label: 'D4 (Inner)', gravity: '0.95 g', elevation: '13.5 m' },
};

export interface SpokeMeta {
  id: SpokeName;
  angleDeg: number;
  betweenSectors: [number, number];
  retrogradeSector: number;
  progradeSector: number;
}

export const SPOKES: SpokeMeta[] = [
  { id: 'A', angleDeg: 0, betweenSectors: [48, 1], retrogradeSector: 48, progradeSector: 1 },
  { id: 'B', angleDeg: 90, betweenSectors: [12, 13], retrogradeSector: 12, progradeSector: 13 },
  { id: 'C', angleDeg: 180, betweenSectors: [24, 25], retrogradeSector: 24, progradeSector: 25 },
  { id: 'D', angleDeg: 270, betweenSectors: [36, 37], retrogradeSector: 36, progradeSector: 37 },
];

export const STATION_SPECS = {
  name: 'ÎLE DU DIABLE',
  subtitle: 'ROSS 128 b ORBITAL STATION',
  drawingNo: 'R128-MAP-004',
  powerMWe: 400,
  population: 10000,
  rpm: 2.0,
  tangentialSpeedMs: 46.8,
  ringDiameterM: 447.1,
  ringCircumferenceM: 1404.7,
  sectorArcM: 1404.7 / 48,
  ringWidthM: 74,
  laneWidthM: 74 / 6,
  hullDepthM: 18,
  deckHeightM: 18 / 4,
  transferRingRadiusM: 30,
  transferRingG: 0.13,
  airtightBlocks: 576,
} as const;

export type Zone = 'ring' | 'transfer_ring' | 'spoke' | 'hub';

export type LocationType =
  | 'building'
  | 'open_area'
  | 'walkway'
  | 'tramway'
  | 'dock'
  | 'residential'
  | 'commercial'
  | 'industrial'
  | 'utility'
  | 'medical'
  | 'emergency'
  | 'security'
  | 'diplomatic'
  | 'hospitality'
  | 'athletics'
  | 'education'
  | 'marker';

export type LocationLayer = 'structure' | 'artery' | 'atrium' | 'bridge' | 'marker';

export interface StationLocation {
  id: string;
  zone: Zone;
  sectorStart: number | null;
  sectorEnd: number | null;
  laneStart: string | null;
  laneEnd: string | null;
  deckStart: Deck | null;
  deckEnd: Deck | null;
  name: string;
  shortName: string;
  type: LocationType;
  layer: LocationLayer;
  notes: string;
}

export interface TypeStyle {
  label: string;
  fill: string;
  stroke: string;
  color3d: string;
  hatch?: 'diag' | 'cross' | 'dots' | 'horiz' | 'none';
}

export const LOCATION_TYPE_STYLES: Record<LocationType, TypeStyle> = {
  building: {
    label: 'Building / Office',
    fill: 'rgba(59, 130, 246, 0.22)',
    stroke: '#2563eb',
    color3d: '#3b82f6',
    hatch: 'diag',
  },
  open_area: {
    label: 'Open Area / Park',
    fill: 'rgba(16, 185, 129, 0.22)',
    stroke: '#059669',
    color3d: '#10b981',
    hatch: 'dots',
  },
  walkway: {
    label: 'Walkway / Boulevard',
    fill: 'rgba(245, 158, 11, 0.28)',
    stroke: '#d97706',
    color3d: '#f59e0b',
    hatch: 'none',
  },
  tramway: {
    label: 'Transit / Tramway',
    fill: 'rgba(239, 68, 68, 0.24)',
    stroke: '#dc2626',
    color3d: '#ef4444',
    hatch: 'none',
  },
  dock: {
    label: 'Shuttle Dock',
    fill: 'rgba(139, 92, 246, 0.25)',
    stroke: '#7c3aed',
    color3d: '#8b5cf6',
    hatch: 'cross',
  },
  residential: {
    label: 'Residential',
    fill: 'rgba(236, 72, 153, 0.20)',
    stroke: '#db2777',
    color3d: '#ec4899',
    hatch: 'horiz',
  },
  commercial: {
    label: 'Commercial',
    fill: 'rgba(6, 182, 212, 0.22)',
    stroke: '#0891b2',
    color3d: '#06b6d4',
    hatch: 'diag',
  },
  industrial: {
    label: 'Industrial',
    fill: 'rgba(100, 116, 139, 0.28)',
    stroke: '#475569',
    color3d: '#64748b',
    hatch: 'cross',
  },
  utility: {
    label: 'Utility / Life Support',
    fill: 'rgba(234, 179, 8, 0.24)',
    stroke: '#a16207',
    color3d: '#eab308',
    hatch: 'horiz',
  },
  medical: {
    label: 'Medical',
    fill: 'rgba(244, 63, 94, 0.22)',
    stroke: '#e11d48',
    color3d: '#f43f5e',
    hatch: 'cross',
  },
  emergency: {
    label: 'Emergency Response',
    fill: 'rgba(185, 28, 28, 0.25)',
    stroke: '#b91c1c',
    color3d: '#b91c1c',
    hatch: 'cross',
  },
  security: {
    label: 'Security',
    fill: 'rgba(30, 58, 138, 0.26)',
    stroke: '#1e3a8a',
    color3d: '#1e40af',
    hatch: 'cross',
  },
  diplomatic: {
    label: 'Diplomatic / Embassies',
    fill: 'rgba(99, 102, 241, 0.22)',
    stroke: '#4f46e5',
    color3d: '#6366f1',
    hatch: 'cross',
  },
  hospitality: {
    label: 'Hospitality / Lodging',
    fill: 'rgba(192, 38, 211, 0.20)',
    stroke: '#a21caf',
    color3d: '#c026d3',
    hatch: 'horiz',
  },
  athletics: {
    label: 'Fitness / Athletics',
    fill: 'rgba(132, 204, 22, 0.22)',
    stroke: '#65a30d',
    color3d: '#84cc16',
    hatch: 'dots',
  },
  education: {
    label: 'Education / Research',
    fill: 'rgba(20, 184, 166, 0.22)',
    stroke: '#0f766e',
    color3d: '#14b8a6',
    hatch: 'diag',
  },
  marker: {
    label: 'Marker / POI',
    fill: '#f97316',
    stroke: '#c2410c',
    color3d: '#f97316',
    hatch: 'none',
  },
};

export const ZONES: Zone[] = ['ring', 'transfer_ring', 'spoke', 'hub'];
export const LOCATION_TYPES: LocationType[] = Object.keys(LOCATION_TYPE_STYLES) as LocationType[];
export const LOCATION_LAYERS: LocationLayer[] = ['structure', 'artery', 'atrium', 'bridge', 'marker'];

export interface OverlapWarning {
  id: string;
  severity: 'error' | 'info';
  locationIds: [string, string];
  message: string;
}
