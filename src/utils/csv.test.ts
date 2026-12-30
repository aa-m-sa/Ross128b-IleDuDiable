import { describe, expect, it } from 'vitest';
import {
  CSV_HEADERS,
  FALLBACK_CSV,
  parseCsvRows,
  parseLocationsCsv,
  serializeLocationsCsv,
  slugify,
} from './csv';
import type { StationLocation } from '../types/station';

describe('CSV utilities', () => {
  it('parses RFC-4180 quoted fields, escaped quotes, BOM, and CRLF', () => {
    const raw = '\uFEFFa,b,c\r\n"hello, world","quoted ""text""","line1\nline2"\r\n';
    const rows = parseCsvRows(raw);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(['a', 'b', 'c']);
    expect(rows[1]).toEqual(['hello, world', 'quoted "text"', 'line1\nline2']);
  });

  it('round-trips locations through serialize -> parse without losing fields', () => {
    const sample: StationLocation[] = [
      {
        id: 'vaatturi-ziekekik',
        zone: 'ring',
        sectorStart: 1,
        sectorEnd: 1,
        laneStart: 'E',
        laneEnd: 'E',
        deckStart: 1,
        deckEnd: 1,
        name: "Vaatturi Ziek'ek'ik'n koju",
        shortName: "Ziek'ek'ik",
        type: 'marker',
        layer: 'marker',
        notes: 'Tailor stall, "ground level" arcade',
      },
      {
        id: 'albert-blvd',
        zone: 'ring',
        sectorStart: 1,
        sectorEnd: 48,
        laneStart: 'C',
        laneEnd: 'C',
        deckStart: 1,
        deckEnd: 1,
        name: 'Albert Boulevard',
        shortName: 'Albert Blvd',
        type: 'walkway',
        layer: 'artery',
        notes: 'Main ring-wide pedestrian boulevard',
      },
      {
        id: 'dock-a',
        zone: 'transfer_ring',
        sectorStart: null,
        sectorEnd: null,
        laneStart: 'A',
        laneEnd: null,
        deckStart: null,
        deckEnd: null,
        name: 'Spoke A Transfer Dock',
        shortName: 'Dock A',
        type: 'dock',
        layer: 'structure',
        notes: '0.13g shuttle dock',
      },
    ];

    const csv = serializeLocationsCsv(sample);
    expect(csv.split('\n')[0]).toBe(CSV_HEADERS.join(','));

    const parsed = parseLocationsCsv(csv);
    expect(parsed).toEqual(sample);
  });

  it('infers default layer when layer column is omitted or empty', () => {
    const csv = [
      'id,zone,sector_start,sector_end,lane_start,lane_end,deck_start,deck_end,name,short_name,type,layer,notes',
      'm1,ring,5,5,C,C,1,1,Test Marker,,marker,,',
      't1,ring,1,48,D,D,1,1,Ring Tram,,tramway,,',
      'b1,ring,2,3,A,B,1,2,Office Block,,building,,',
    ].join('\n');

    const parsed = parseLocationsCsv(csv);
    expect(parsed.map((l) => l.layer)).toEqual(['marker', 'artery', 'structure']);
  });

  it('parses the built-in FALLBACK_CSV cleanly with unique IDs', () => {
    const parsed = parseLocationsCsv(FALLBACK_CSV);
    expect(parsed.length).toBeGreaterThan(5);
    const ids = new Set(parsed.map((l) => l.id));
    expect(ids.size).toBe(parsed.length);
  });

  it('slugifies names safely into lowercase URL/ID-safe slugs', () => {
    expect(slugify("Vaatturi Ziek'ek'ik'n koju")).toBe('vaatturi-ziek-ek-ik-n-koju');
    expect(slugify('  D-D Mercantile Tower  ')).toBe('d-d-mercantile-tower');
  });
});
