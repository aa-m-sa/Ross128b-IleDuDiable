import { describe, expect, it } from 'vitest';
import { historyReducer, type HistoryState } from './useLocationsStore';
import type { StationLocation } from '../types/station';

function loc(id: string): StationLocation {
  return {
    id,
    zone: 'ring',
    sectorStart: 1,
    sectorEnd: 1,
    laneStart: 'A',
    laneEnd: 'A',
    deckStart: 1,
    deckEnd: 1,
    name: id,
    shortName: '',
    type: 'building',
    layer: 'structure',
    notes: '',
  };
}

describe('useLocationsStore historyReducer', () => {
  it('tracks undo/redo across commits and caps history at 50 entries', () => {
    let state: HistoryState = {
      locations: [loc('base')],
      past: [],
      future: [],
      mutationSeq: 0,
    };

    for (let i = 1; i <= 55; i++) {
      state = historyReducer(state, {
        type: 'COMMIT',
        updater: (prev) => [...prev, loc(`b-${i}`)],
      });
    }

    expect(state.past).toHaveLength(50);
    expect(state.mutationSeq).toBe(55);
    expect(state.locations).toHaveLength(56);

    const undone = historyReducer(state, { type: 'UNDO' });
    expect(undone.locations).toHaveLength(55);
    expect(undone.future).toHaveLength(1);
    expect(undone.mutationSeq).toBe(56);

    const redone = historyReducer(undone, { type: 'REDO' });
    expect(redone.locations).toHaveLength(56);
    expect(redone.future).toHaveLength(0);
    expect(redone.mutationSeq).toBe(57);
  });

  it('clears stale undo/redo stacks on LOAD_EXTERNAL without bumping mutationSeq', () => {
    let state: HistoryState = {
      locations: [loc('initial')],
      past: [],
      future: [],
      mutationSeq: 0,
    };
    state = historyReducer(state, {
      type: 'COMMIT',
      updater: (prev) => [...prev, loc('local-edit')],
    });
    state = historyReducer(state, { type: 'UNDO' });
    expect(state.past.length + state.future.length).toBeGreaterThan(0);
    const seqBeforeReload = state.mutationSeq;

    // External disk edit arrives
    const reloaded = historyReducer(state, {
      type: 'LOAD_EXTERNAL',
      locations: [loc('from-disk-1'), loc('from-disk-2')],
    });

    expect(reloaded.locations.map((l) => l.id)).toEqual(['from-disk-1', 'from-disk-2']);
    expect(reloaded.past).toEqual([]);
    expect(reloaded.future).toEqual([]);
    expect(reloaded.mutationSeq).toBe(seqBeforeReload);

    // Pressing Ctrl+Z after external reload must be a no-op (never reverts disk edit)
    const afterUndo = historyReducer(reloaded, { type: 'UNDO' });
    expect(afterUndo).toBe(reloaded);
  });
});
