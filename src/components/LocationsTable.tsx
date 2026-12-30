import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import {
  LOCATION_TYPES,
  LOCATION_TYPE_STYLES,
  type LocationType,
  type StationLocation,
} from '../types/station';
import { computeFloorAreaSqM, formatCoordSummary } from '../utils/geometry';

interface LocationsTableProps {
  locations: StationLocation[];
  selectedLocationId: string | null;
  onSelectLocation: (id: string) => void;
  onJumpToSector: (sector: number) => void;
}

export const LocationsTable: React.FC<LocationsTableProps> = ({
  locations,
  selectedLocationId,
  onSelectLocation,
  onJumpToSector,
}) => {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<LocationType | 'all'>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return locations.filter((l) => {
      if (typeFilter !== 'all' && l.type !== typeFilter) return false;
      if (!q) return true;
      return (
        l.name.toLowerCase().includes(q) ||
        l.id.toLowerCase().includes(q) ||
        l.notes.toLowerCase().includes(q) ||
        formatCoordSummary(l).toLowerCase().includes(q)
      );
    });
  }, [locations, query, typeFilter]);

  return (
    <div className="table-panel">
      <div className="table-toolbar">
        <div className="search-box">
          <Search size={14} />
          <input
            type="text"
            placeholder="Filter locations, sectors, notes..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as LocationType | 'all')}
        >
          <option value="all">All types ({locations.length})</option>
          {LOCATION_TYPES.map((t) => (
            <option key={t} value={t}>
              {LOCATION_TYPE_STYLES[t].label}
            </option>
          ))}
        </select>
      </div>

      <div className="table-scroll">
        <table className="loc-table">
          <thead>
            <tr>
              <th>Location</th>
              <th>Coordinates</th>
              <th>Type</th>
              <th>Layer</th>
              <th>Area (m²)</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((loc) => {
              const style = LOCATION_TYPE_STYLES[loc.type];
              const isSel = loc.id === selectedLocationId;
              const area = computeFloorAreaSqM(loc);
              return (
                <tr
                  key={loc.id}
                  className={isSel ? 'is-selected' : ''}
                  onClick={() => {
                    onSelectLocation(loc.id);
                    if (loc.sectorStart != null) onJumpToSector(loc.sectorStart);
                  }}
                >
                  <td>
                    <span
                      className="inline-swatch"
                      style={{ background: style.fill, borderColor: style.stroke }}
                    />
                    <strong>{loc.name}</strong>
                  </td>
                  <td className="mono">{formatCoordSummary(loc)}</td>
                  <td>{style.label}</td>
                  <td className="mono">{loc.layer}</td>
                  <td className="mono">{area > 0 ? Math.round(area).toLocaleString() : '—'}</td>
                  <td className="notes-cell">{loc.notes}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
