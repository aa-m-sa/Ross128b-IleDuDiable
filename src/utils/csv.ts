import {
  LOCATION_LAYERS,
  LOCATION_TYPES,
  ZONES,
  type Deck,
  type LocationLayer,
  type LocationType,
  type StationLocation,
  type Zone,
} from '../types/station';

export const CSV_HEADERS = [
  'id',
  'zone',
  'sector_start',
  'sector_end',
  'lane_start',
  'lane_end',
  'deck_start',
  'deck_end',
  'name',
  'short_name',
  'type',
  'layer',
  'notes',
] as const;

/**
 * RFC-4180 compliant CSV parser (supports quoted fields, escaped quotes, embedded commas/newlines).
 */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const normalized = text.replace(/^\uFEFF/, ''); // strip BOM if present

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (normalized[i + 1] === '\n') i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

export function slugify(text: string): string {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return base || `loc-${Date.now().toString(36)}`;
}

function parseIntOrNull(val: string | undefined): number | null {
  if (!val || val.trim() === '') return null;
  const n = Number.parseInt(val.trim(), 10);
  return Number.isNaN(n) ? null : n;
}

function parseDeckOrNull(val: string | undefined): Deck | null {
  const n = parseIntOrNull(val);
  if (n === 1 || n === 2 || n === 3 || n === 4) return n;
  return null;
}

function parseZone(val: string | undefined): Zone {
  const v = (val ?? '').trim().toLowerCase() as Zone;
  return ZONES.includes(v) ? v : 'ring';
}

function parseType(val: string | undefined): LocationType {
  const v = (val ?? '').trim().toLowerCase().replace(/\s+/g, '_') as LocationType;
  return LOCATION_TYPES.includes(v) ? v : 'building';
}

function parseLayer(val: string | undefined, type: LocationType): LocationLayer {
  const v = (val ?? '').trim().toLowerCase() as LocationLayer;
  if (LOCATION_LAYERS.includes(v)) return v;
  if (type === 'marker') return 'marker';
  if (type === 'walkway' || type === 'tramway') return 'artery';
  return 'structure';
}

export function parseLocationsCsv(csvText: string): StationLocation[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (col: string) => headers.indexOf(col);

  const usedIds = new Set<string>();
  const locations: StationLocation[] = [];

  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const get = (col: string) => {
      const i = idx(col);
      return i >= 0 && i < cells.length ? cells[i].trim() : '';
    };

    const name = get('name') || get('place') || `Unnamed ${r}`;
    let id = get('id') || slugify(name);
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${slugify(name)}-${suffix++}`;
    }
    usedIds.add(id);

    const zone = parseZone(get('zone'));
    const type = parseType(get('type'));
    const layer = parseLayer(get('layer'), type);

    const sectorStart = parseIntOrNull(get('sector_start'));
    const sectorEnd = parseIntOrNull(get('sector_end')) ?? sectorStart;
    const laneStart = get('lane_start').toUpperCase() || null;
    const laneEnd = get('lane_end').toUpperCase() || laneStart;
    const deckStart = parseDeckOrNull(get('deck_start'));
    const deckEnd = parseDeckOrNull(get('deck_end')) ?? deckStart;

    locations.push({
      id,
      zone,
      sectorStart,
      sectorEnd,
      laneStart,
      laneEnd,
      deckStart,
      deckEnd,
      name,
      shortName: get('short_name'),
      type,
      layer,
      notes: get('notes'),
    });
  }

  return locations;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value == null) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeLocationsCsv(locations: StationLocation[]): string {
  const lines: string[] = [CSV_HEADERS.join(',')];
  for (const loc of locations) {
    const row = [
      loc.id,
      loc.zone,
      loc.sectorStart ?? '',
      loc.sectorEnd ?? '',
      loc.laneStart ?? '',
      loc.laneEnd ?? '',
      loc.deckStart ?? '',
      loc.deckEnd ?? '',
      loc.name,
      loc.shortName ?? '',
      loc.type,
      loc.layer,
      loc.notes,
    ].map(escapeCsvCell);
    lines.push(row.join(','));
  }
  return `${lines.join('\n')}\n`;
}

export const FALLBACK_CSV = `id,zone,sector_start,sector_end,lane_start,lane_end,deck_start,deck_end,name,type,layer,notes
dock-spoke-a,transfer_ring,,,A,A,,,Diplomatic & First Class Shuttle Dock,dock,structure,Spoke A (0°) transfer ring connector
dock-spoke-b,transfer_ring,,,B,B,,,2nd Class & Mail Dock,dock,structure,Spoke B (90°) transfer ring connector
dock-spoke-c,transfer_ring,,,C,C,,,Steerage Shuttle Dock,dock,structure,Spoke C (180°) transfer ring connector
dock-spoke-d,transfer_ring,,,D,D,,,Cargo Shuttle Dock,dock,structure,Spoke D (270°) transfer ring connector
public-tram,ring,1,48,D,D,1,1,Public Transport Tram,tramway,artery,"Transport hubs at spoke connectors, retrograde side (S12, S24, S36, S48)"
main-promenade,ring,1,48,C,C,3,3,The Main Promenade Walkway,walkway,artery,Emergency airtight bulkhead every 6 sectors
albert-boulevard,ring,1,48,C,C,1,1,The Albert Boulevard,walkway,artery,Emergency airtight bulkhead every 4 sectors
admin-plaza-park,ring,1,2,B,D,1,4,Admin Plaza & Park,open_area,atrium,"Skylight throughout to D4; D4 ceiling has scenic window; nearby buildings have balconies and windows towards Plaza"
admin-plaza-hall,ring,48,48,C,D,1,1,Admin Plaza Hall,open_area,structure,Corridor hall extension of Admin Plaza
public-admin-bldg,ring,3,4,A,D,1,3,The Public Admin Building,building,bridge,Office building; bridges Lanes C-D transit arteries
dd-mercantile-tower,ring,3,4,E,F,1,4,D-D Mercantile Tower,building,structure,Commercial / mercantile office tower
mesp-free-clinic,ring,46,48,E,F,1,4,MeSP Central Free Clinic,building,structure,Central free clinic and medical facility
office-modules-s45-48,ring,45,48,A,B,1,4,Office Modules,building,structure,Modular administrative offices
`;
