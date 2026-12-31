import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StationLocation } from '../types/station';
import type { WalkingConnection } from '../utils/connections';
import { StationTrafficSim } from '../utils/trafficSim';

export type SimTickListener = (sim: StationTrafficSim) => void;

export interface SharedTrafficSim {
  simRef: React.MutableRefObject<StationTrafficSim>;
  running: boolean;
  setRunning: React.Dispatch<React.SetStateAction<boolean>>;
  speed: number;
  setSpeed: React.Dispatch<React.SetStateAction<number>>;
  subscribe: (listener: SimTickListener) => () => void;
  version: number;
}

const SIM_RUNNING_STORAGE_KEY = 'ile-du-diable:sim-running';

function loadInitialSimRunning(): boolean {
  try {
    const saved = window.localStorage.getItem(SIM_RUNNING_STORAGE_KEY);
    if (saved === 'false') return false;
    if (saved === 'true') return true;
  } catch {
    // Ignore storage access errors (private mode / SSR / test env)
  }
  return true;
}

export function useSharedTrafficSim(
  locations: StationLocation[],
  connections: WalkingConnection[],
  selectedLocationId: string | null,
  pedestrianCount = 240
): SharedTrafficSim {
  const [running, setRunning] = useState<boolean>(loadInitialSimRunning);
  const [speed, setSpeed] = useState<number>(1);
  const [version, setVersion] = useState<number>(0);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIM_RUNNING_STORAGE_KEY, String(running));
    } catch {
      // Ignore storage access errors
    }
  }, [running]);

  const simRef = useRef<StationTrafficSim>(
    new StationTrafficSim(locations, connections, selectedLocationId, pedestrianCount)
  );
  const listenersRef = useRef<Set<SimTickListener>>(new Set());
  const runningRef = useRef<boolean>(running);
  const speedRef = useRef<number>(speed);
  runningRef.current = running;
  speedRef.current = speed;

  const locationsRef = useRef<StationLocation[]>(locations);
  const connectionsRef = useRef<WalkingConnection[]>(connections);
  const selectedIdRef = useRef<string | null>(selectedLocationId);
  locationsRef.current = locations;
  connectionsRef.current = connections;
  selectedIdRef.current = selectedLocationId;

  // Rebuild full simulation graph only when station layout or walking connections change
  const isFirstGraphMount = useRef(true);
  useEffect(() => {
    if (isFirstGraphMount.current) {
      isFirstGraphMount.current = false;
      return;
    }
    simRef.current = new StationTrafficSim(
      locations,
      connections,
      selectedIdRef.current,
      pedestrianCount
    );
    setVersion((v) => v + 1);
    listenersRef.current.forEach((fn) => fn(simRef.current));
  }, [locations, connections, pedestrianCount]);

  // Swap only the selected building's interior agents without bumping `version`
  // (avoids tearing down and recreating ~260 SVG nodes across all 4 views on click)
  const isFirstSelMount = useRef(true);
  useEffect(() => {
    if (isFirstSelMount.current) {
      isFirstSelMount.current = false;
      return;
    }
    simRef.current.updateSelectedLocation(
      locationsRef.current,
      connectionsRef.current,
      selectedLocationId
    );
    listenersRef.current.forEach((fn) => fn(simRef.current));
  }, [selectedLocationId]);

  // Single master animation loop driving all subscribed views in lockstep
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      if (runningRef.current) {
        simRef.current.step(dt * speedRef.current);
        listenersRef.current.forEach((fn) => fn(simRef.current));
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const subscribe = useCallback((listener: SimTickListener) => {
    listenersRef.current.add(listener);
    listener(simRef.current);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  return useMemo(
    () => ({
      simRef,
      running,
      setRunning,
      speed,
      setSpeed,
      subscribe,
      version,
    }),
    [running, speed, subscribe, version]
  );
}
