import { AppRegistry, DeviceEventEmitter, Platform } from 'react-native';
import { dailyRefreshModule } from './dailySchedule';

if (Platform.OS === 'android') {
  const task = (close: boolean) => async ({ token, day }: { token: string; day?: string }) => {
    const native = dailyRefreshModule;
    if (!native) return;
    const controller = new AbortController();
    const stopped = DeviceEventEmitter.addListener('SignalDailyRefreshStopped', (id: string) => {
      if (id === token) controller.abort();
    });
    let succeeded = false;
    try {
      // A constraint or an opt-out may have cancelled the work during a cold JS launch.
      if (native.isRunActive(token)) {
        if (close && day) {
          const { notifyUsClose } = await import('./closeRecapService');
          succeeded = await notifyUsClose(day, token, controller.signal);
        } else if (!close) {
          const { runBackgroundRefresh } = await import('./signalRefresh');
          succeeded = !controller.signal.aborted && (await runBackgroundRefresh(controller.signal)) === 'updated';
        }
      }
    } catch {
      // WorkManager handles a failed attempt with bounded backoff.
    } finally {
      stopped.remove();
      native.finishRun(token, succeeded);
    }
  };
  AppRegistry.registerHeadlessTask('signal.daily-refresh', () => task(false));
  AppRegistry.registerHeadlessTask('signal.market-close', () => task(true));
}
