import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { StationLocation } from '../types/station';
import { parseLocationsCsv, serializeLocationsCsv, slugify } from '../utils/csv';
import bundledCsv from '../../definitions/Ile du Diable locations.csv?raw';

export type SyncStatus =
  | 'loading'
  | 'synced'
  | 'saving'
  | 'external-update'
  | 'static-mode'
  | 'error';

const MAX_HISTORY = 50;

export interface HistoryState {
  locations: StationLocation[];
  past: StationLocation[][];
  future: StationLocation[][];
  /** Incremented only on user-initiated mutations (never on initial load or external disk reload) */
  mutationSeq: number;
}

export type HistoryAction =
  | { type: 'LOAD_EXTERNAL'; locations: StationLocation[] }
  | { type: 'COMMIT'; updater: (prev: StationLocation[]) => StationLocation[] }
  | { type: 'UNDO' }
  | { type: 'REDO' };

export function historyReducer(state: HistoryState, action: HistoryAction): HistoryState {
  switch (action.type) {
    case 'LOAD_EXTERNAL':
      // Reset undo/redo stacks on external disk reload so Ctrl+Z never reverts disk edits to stale snapshots
      return {
        ...state,
        locations: action.locations,
        past: [],
        future: [],
      };
    case 'COMMIT': {
      const next = action.updater(state.locations);
      return {
        locations: next,
        past: [...state.past.slice(-(MAX_HISTORY - 1)), state.locations],
        future: [],
        mutationSeq: state.mutationSeq + 1,
      };
    }
    case 'UNDO': {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      return {
        locations: previous,
        past: state.past.slice(0, -1),
        future: [state.locations, ...state.future.slice(0, MAX_HISTORY - 1)],
        mutationSeq: state.mutationSeq + 1,
      };
    }
    case 'REDO': {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      return {
        locations: next,
        past: [...state.past.slice(-(MAX_HISTORY - 1)), state.locations],
        future: state.future.slice(1),
        mutationSeq: state.mutationSeq + 1,
      };
    }
    default:
      return state;
  }
}

export function useLocationsStore() {
  const [state, dispatch] = useReducer(historyReducer, {
    locations: [],
    past: [],
    future: [],
    mutationSeq: 0,
  });
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('loading');
  const [syncMessage, setSyncMessage] = useState<string>('Loading CSV...');
  const [csvPath, setCsvPath] = useState<string>('definitions/Ile du Diable locations.csv');

  const saveTimerRef = useRef<number | null>(null);
  const canPersistRef = useRef<boolean>(false);
  const locationsRef = useRef<StationLocation[]>(state.locations);
  locationsRef.current = state.locations;

  // Persist to disk cleanly in an effect whenever a user mutation occurs (StrictMode-safe)
  const lastPersistedSeqRef = useRef<number>(0);
  useEffect(() => {
    if (state.mutationSeq === 0 || state.mutationSeq === lastPersistedSeqRef.current) return;
    lastPersistedSeqRef.current = state.mutationSeq;
    if (!canPersistRef.current) return;

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    setSyncStatus('saving');
    setSyncMessage('Writing CSV...');

    const snapshot = state.locations;
    saveTimerRef.current = window.setTimeout(async () => {
      try {
        const csvText = serializeLocationsCsv(snapshot);
        const res = await fetch('/api/locations-csv', {
          method: 'PUT',
          headers: { 'Content-Type': 'text/csv; charset=utf-8' },
          body: csvText,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setSyncStatus('synced');
        setSyncMessage(`Saved ${new Date().toLocaleTimeString()}`);
      } catch (err) {
        setSyncStatus('error');
        setSyncMessage(`Save failed: ${String(err)}`);
      }
    }, 280);
  }, [state.mutationSeq, state.locations]);

  // Clear pending debounce timer on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  // Initial load: live Vite CSV middleware in dev, bundled latest CSV in static production builds
  useEffect(() => {
    if (!import.meta.env.DEV) {
      dispatch({ type: 'LOAD_EXTERNAL', locations: parseLocationsCsv(bundledCsv) });
      canPersistRef.current = false;
      setSyncStatus('static-mode');
      setSyncMessage('Read-only viewer');
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/locations-csv');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const headerPath = res.headers.get('X-Csv-Path');
        if (!cancelled) {
          if (headerPath) setCsvPath(headerPath);
          dispatch({ type: 'LOAD_EXTERNAL', locations: parseLocationsCsv(text) });
          canPersistRef.current = true;
          setSyncStatus('synced');
          setSyncMessage('Synced with disk');
        }
      } catch {
        if (!cancelled) {
          dispatch({ type: 'LOAD_EXTERNAL', locations: parseLocationsCsv(bundledCsv) });
          canPersistRef.current = false;
          setSyncStatus('static-mode');
          setSyncMessage('Read-only viewer');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Live reload when CSV is edited externally (VS Code, LibreOffice, etc.)
  useEffect(() => {
    if (!import.meta.hot) return;
    let statusTimer: number | null = null;
    const handler = (payload: { content: string; path: string }) => {
      dispatch({ type: 'LOAD_EXTERNAL', locations: parseLocationsCsv(payload.content) });
      setSyncStatus('external-update');
      setSyncMessage(`Reloaded from disk (${new Date().toLocaleTimeString()})`);
      if (statusTimer !== null) window.clearTimeout(statusTimer);
      statusTimer = window.setTimeout(() => {
        statusTimer = null;
        setSyncStatus((cur) => (cur === 'external-update' ? 'synced' : cur));
      }, 2500);
    };
    import.meta.hot.on('csv:updated', handler);
    return () => {
      if (statusTimer !== null) window.clearTimeout(statusTimer);
      import.meta.hot?.off('csv:updated', handler);
    };
  }, []);

  const addLocation = useCallback(
    (loc: Omit<StationLocation, 'id'> & { id?: string }): StationLocation => {
      const existingIds = new Set(locationsRef.current.map((l) => l.id));
      const baseId = loc.id?.trim() ? slugify(loc.id) : slugify(loc.name);
      let id = baseId;
      let n = 2;
      while (existingIds.has(id)) {
        id = `${baseId}-${n++}`;
      }
      const created: StationLocation = { ...loc, id };
      dispatch({ type: 'COMMIT', updater: (prev) => [...prev, created] });
      return created;
    },
    []
  );

  const updateLocation = useCallback((id: string, patch: Partial<StationLocation>) => {
    dispatch({
      type: 'COMMIT',
      updater: (prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    });
  }, []);

  const deleteLocation = useCallback((id: string) => {
    dispatch({
      type: 'COMMIT',
      updater: (prev) => prev.filter((l) => l.id !== id),
    });
  }, []);

  const replaceFromCsvText = useCallback((csvText: string) => {
    const parsed = parseLocationsCsv(csvText);
    dispatch({ type: 'COMMIT', updater: () => parsed });
  }, []);

  const undo = useCallback(() => {
    dispatch({ type: 'UNDO' });
  }, []);

  const redo = useCallback(() => {
    dispatch({ type: 'REDO' });
  }, []);

  return {
    locations: state.locations,
    syncStatus,
    syncMessage,
    csvPath,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    addLocation,
    updateLocation,
    deleteLocation,
    replaceFromCsvText,
    undo,
    redo,
  };
}
