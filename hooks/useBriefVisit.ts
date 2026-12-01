import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { holdingMarks, type BriefVisit } from '../lib/briefActivity';
import { briefActivity } from '../lib/personalBrief';
import type { Instrument, Quote } from '../lib/domain';

export function useBriefVisit(visible: boolean, items: Instrument[], quotes: Record<string, Quote>) {
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [previous, setPrevious] = useState<BriefVisit | null>();
  const [unavailable, setUnavailable] = useState(false);
  const read = useSyncExternalStore(briefActivity.subscribe, briefActivity.readKeys, briefActivity.readKeys);
  const viewing = visible && foreground;
  const marks = useMemo(() => viewing ? holdingMarks(items, quotes) : [], [viewing, items, quotes]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    setForeground(AppState.currentState === 'active');
    return () => sub.remove();
  }, []);
  useEffect(() => {
    let cancelled = false;
    setPrevious(undefined);
    setUnavailable(false);
    if (viewing) {
      void briefActivity.load().then(() => {
        if (!cancelled) setPrevious(briefActivity.currentVisit());
      }).catch(() => { if (!cancelled) setUnavailable(true); });
    }
    return () => { cancelled = true; };
  }, [viewing]);
  useEffect(() => {
    if (!viewing || previous === undefined || AppState.currentState !== 'active') return;
    // The comparison stays anchored throughout this visit. Persist each set of marks
    // actually shown so even a cold restart picks up where the user left the brief.
    void briefActivity.recordVisit({ viewedAt: Date.now(), marks }).catch(() => setUnavailable(true));
  }, [viewing, previous, marks]);
  return { previous, marks, read, unavailable, viewing };
}
