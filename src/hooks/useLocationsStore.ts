import { useCallback, useEffect, useRef, useState } from 'react';
import type { StationLocation } from '../types/station';
import { FALLBACK_CSV, parseLocationsCsv, serializeLocationsCsv, slugify } from '../utils/csv';

export type SyncStatus = 'loading' | 'synced' | 'saving' | 'external-update' | 'static-mode' | 'error';

const MAX_HISTORY = 50;

export function useLocationsStore() {
  const [locations, setLocations] = useState<StationLocation[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('loading');
  const [syncMessage, setSyncMessage] = useState<string>('Loading CSV...');
  const [csvPath, setCsvPath] = useState<string>('definitions/Ile du Diable locations.csv');

  const [past, setPast] = useState<StationLocation[][]>([]);
  const [future, setFuture] = useState<StationLocation[][]>([]);

  const saveTimerRef = useRef<number | null>(null);
  const canPersistRef = useRef<boolean>(false);
  const locationsRef = useRef<StationLocation[]>(locations);
  locationsRef.current = locations;

  const persistToDisk = useCallback((nextLocations: StationLocation[]) => {
    if (!canPersistRef.current) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    setSyncStatus('saving');
    setSyncMessage('Writing CSV...');

    saveTimerRef.current = window.setTimeout(async () => {
      try {
        const csvText = serializeLocationsCsv(nextLocations);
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
  }, []);

  // Initial load from Vite CSV middleware
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/locations-csv');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const headerPath = res.headers.get('X-Csv-Path');
        if (!cancelled) {
          if (headerPath) setCsvPath(headerPath);
          setLocations(parseLocationsCsv(text));
          canPersistRef.current = true;
          setSyncStatus('synced');
          setSyncMessage('Synced with disk');
        }
      } catch {
        if (!cancelled) {
          setLocations(parseLocationsCsv(FALLBACK_CSV));
          canPersistRef.current = false;
          setSyncStatus('static-mode');
          setSyncMessage('Static mode (use Export CSV to save)');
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
    const handler = (payload: { content: string; path: string }) => {
      const parsed = parseLocationsCsv(payload.content);
      setLocations(parsed);
      setSyncStatus('external-update');
      setSyncMessage(`Reloaded from disk (${new Date().toLocaleTimeString()})`);
      window.setTimeout(() => {
        setSyncStatus((cur) => (cur === 'external-update' ? 'synced' : cur));
      }, 2500);
    };
    import.meta.hot.on('csv:updated', handler);
    return () => {
      import.meta.hot?.off('csv:updated', handler);
    };
  }, []);

  const commitChange = useCallback(
    (updater: (prev: StationLocation[]) => StationLocation[]) => {
      setLocations((prev) => {
        const next = updater(prev);
        setPast((h) => [...h.slice(-(MAX_HISTORY - 1)), prev]);
        setFuture([]);
        persistToDisk(next);
        return next;
      });
    },
    [persistToDisk]
  );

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
      commitChange((prev) => [...prev, created]);
      return created;
    },
    [commitChange]
  );

  const updateLocation = useCallback(
    (id: string, patch: Partial<StationLocation>) => {
      commitChange((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    },
    [commitChange]
  );

  const deleteLocation = useCallback(
    (id: string) => {
      commitChange((prev) => prev.filter((l) => l.id !== id));
    },
    [commitChange]
  );

  const replaceFromCsvText = useCallback(
    (csvText: string) => {
      const parsed = parseLocationsCsv(csvText);
      commitChange(() => parsed);
    },
    [commitChange]
  );

  const undo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      setLocations((current) => {
        setFuture((f) => [current, ...f.slice(0, MAX_HISTORY - 1)]);
        persistToDisk(previous);
        return previous;
      });
      return prevPast.slice(0, -1);
    });
  }, [persistToDisk]);

  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      setLocations((current) => {
        setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), current]);
        persistToDisk(next);
        return next;
      });
      return prevFuture.slice(1);
    });
  }, [persistToDisk]);

  return {
    locations,
    syncStatus,
    syncMessage,
    csvPath,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    addLocation,
    updateLocation,
    deleteLocation,
    replaceFromCsvText,
    undo,
    redo,
  };
}
