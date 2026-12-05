import { AppRegistry, DeviceEventEmitter, Platform } from 'react-native';
import { dailyRefreshModule } from './dailySchedule';

if (Platform.OS === 'android') {
  const task = (kind: 'morning' | 'close' | 'news') => async ({ token, day, requestedAt }: { token: string; day?: string; requestedAt?: number }) => {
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
        if (kind === 'close' && day) {
          const { notifyUsClose } = await import('./closeRecapService');
          succeeded = await notifyUsClose(day, token, controller.signal);
        } else if (kind === 'news' && requestedAt && Number.isFinite(requestedAt)) {
          const { continueNews } = await import('./signalRefresh');
          succeeded = await continueNews(requestedAt, controller.signal) === 'updated';
        } else if (kind === 'morning') {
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
  AppRegistry.registerHeadlessTask('signal.daily-refresh', () => task('morning'));
  AppRegistry.registerHeadlessTask('signal.market-close', () => task('close'));
  AppRegistry.registerHeadlessTask('signal.continue-news', () => task('news'));
}
