import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { getDailyRefreshSchedule, setDailyRefreshEnabled } from '../lib/dailySchedule';

type Schedule = Awaited<ReturnType<typeof getDailyRefreshSchedule>>;

export function useDailySchedule(ready: boolean, enabled: boolean, times: number[]) {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const queued = useRef(Promise.resolve());
  useEffect(() => {
    if (!ready || Platform.OS !== 'android') return;
    let current = true;
    const reconcile = () => {
      // A quick change of preference must reach Android after the previous request.
      queued.current = queued.current.then(async () => {
        if (!current) return;
        try {
          await setDailyRefreshEnabled(enabled, times);
          const status = await getDailyRefreshSchedule();
          if (current) setSchedule(status);
        } catch {
          if (current) setSchedule('unavailable');
        }
      });
    };
    setSchedule(null);
    reconcile();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') reconcile();
    });
    return () => {
      current = false;
      subscription.remove();
    };
  }, [ready, enabled, times]);
  return Platform.OS === 'android' ? schedule : 'unavailable';
}
