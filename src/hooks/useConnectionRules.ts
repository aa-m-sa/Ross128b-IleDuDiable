import { useEffect, useState } from 'react';
import { DEFAULT_CONNECTION_RULES, type ConnectionRules } from '../utils/connections';
import bundledRules from '../../definitions/connection-rules.json';

function mergeRules(raw: unknown): ConnectionRules {
  if (!raw || typeof raw !== 'object') return DEFAULT_CONNECTION_RULES;
  const obj = raw as Partial<ConnectionRules>;
  return {
    maxAlleySteps:
      typeof obj.maxAlleySteps === 'number'
        ? obj.maxAlleySteps
        : DEFAULT_CONNECTION_RULES.maxAlleySteps,
    allowVerticalLifts:
      typeof obj.allowVerticalLifts === 'boolean'
        ? obj.allowVerticalLifts
        : DEFAULT_CONNECTION_RULES.allowVerticalLifts,
    connectToWalkways:
      typeof obj.connectToWalkways === 'boolean'
        ? obj.connectToWalkways
        : DEFAULT_CONNECTION_RULES.connectToWalkways,
    connectToAtriums:
      typeof obj.connectToAtriums === 'boolean'
        ? obj.connectToAtriums
        : DEFAULT_CONNECTION_RULES.connectToAtriums,
    directBuildingLinks:
      obj.directBuildingLinks && typeof obj.directBuildingLinks === 'object'
        ? obj.directBuildingLinks
        : DEFAULT_CONNECTION_RULES.directBuildingLinks,
  };
}

export function useConnectionRules(): ConnectionRules {
  const [rules, setRules] = useState<ConnectionRules>(() => mergeRules(bundledRules));

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/connection-rules');
        if (!res.ok) return;
        const json = await res.json();
        if (!cancelled) setRules(mergeRules(json));
      } catch {
        // Fallback to bundled connection-rules.json in static builds
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!import.meta.hot) return;
    const handler = (payload: { content: string }) => {
      try {
        const parsed = JSON.parse(payload.content);
        setRules(mergeRules(parsed));
      } catch (err) {
        console.error('[connection-rules] Invalid JSON:', err);
      }
    };
    import.meta.hot.on('rules:updated', handler);
    return () => {
      import.meta.hot?.off('rules:updated', handler);
    };
  }, []);

  return rules;
}
