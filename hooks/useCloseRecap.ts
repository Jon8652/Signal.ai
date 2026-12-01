import { useEffect } from 'react';
import { AppState, DeviceEventEmitter } from 'react-native';
import { dailyRefreshModule } from '../lib/dailySchedule';

let schedule = Promise.resolve();
export function useCloseRecap(ready: boolean, enabled: boolean, open: (day: string) => void) {
  useEffect(() => {
    const native = dailyRefreshModule;
    if (!ready || !native) return;
    let alive = true;
    const tapped = () => {
      const day = native.takeCloseOpen();
      if (day && /^\d{4}-\d\d-\d\d$/.test(day)) open(day);
    };
    const reconcile = () => {
      tapped();
      schedule = schedule.then(async () => { if (alive) await native.setCloseEnabled(enabled); }).catch(() => {});
    };
    const event = DeviceEventEmitter.addListener('SignalCloseOpened', tapped);
    const activity = AppState.addEventListener('change', (state) => { if (state === 'active') reconcile(); });
    reconcile();
    return () => { alive = false; event.remove(); activity.remove(); };
  }, [ready, enabled, open]);
}
