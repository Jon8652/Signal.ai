import { AppRegistry, DeviceEventEmitter, Platform } from 'react-native';
import { dailyRefreshModule } from './dailySchedule';
import { runBackgroundRefresh } from './signalRefresh';

if (Platform.OS === 'android') {
  AppRegistry.registerHeadlessTask('signal.daily-refresh', () => async ({ token }: { token: string }) => {
    const native = dailyRefreshModule;
    if (!native) return;
    const controller = new AbortController();
    const stopped = DeviceEventEmitter.addListener('SignalDailyRefreshStopped', (id: string) => {
      if (id === token) controller.abort();
    });
    let succeeded = false;
    try {
      // A constraint or an opt-out may have cancelled the work during a cold JS launch.
      if (native.isRunActive(token)) succeeded = (await runBackgroundRefresh(controller.signal)) !== 'failed';
    } catch {
      // WorkManager handles a failed attempt with bounded backoff.
    } finally {
      stopped.remove();
      native.finishRun(token, succeeded);
    }
  });
}
