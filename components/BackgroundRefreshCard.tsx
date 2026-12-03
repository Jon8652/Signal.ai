import { useEffect, useState } from 'react';
import { Alert, AppState, Linking, Pressable, Switch, Text, View } from 'react-native';
import { labelTime, type BackgroundRefreshStatus } from '../lib/domain';
import { dailyRefreshModule, type DailyRefreshSchedule } from '../lib/dailySchedule';
import { loadBackgroundStatus, subscribeBackgroundStatus } from '../lib/storage';
import { Card, useAppTheme } from './ui';

export function BackgroundRefreshCard({ enabled, saved, schedule, onChange }: {
  enabled: boolean;
  saved: boolean;
  schedule: DailyRefreshSchedule | null;
  onChange: (enabled: boolean) => void;
}) {
  const { s, color } = useAppTheme();
  const [history, setHistory] = useState<BackgroundRefreshStatus | null>();
  const [showHelp, setShowHelp] = useState(false);
  const [timing, setTiming] = useState<Awaited<ReturnType<NonNullable<typeof dailyRefreshModule>['getMorningTiming']>>>();
  useEffect(() => {
    let revision = 0;
    const read = async () => {
      const reading = ++revision;
      const [next, work] = await Promise.all([loadBackgroundStatus().catch(() => null), dailyRefreshModule?.getMorningTiming().catch(() => undefined)]);
      if (reading === revision) { setHistory(next); setTiming(work); }
    };
    const unsubscribe = subscribeBackgroundStatus(read);
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') void read(); });
    void read();
    const timer = saved ? setInterval(() => { if (AppState.currentState === 'active') void read(); }, 60000) : undefined;
    return () => { revision++; clearInterval(timer); unsubscribe(); subscription.remove(); };
  }, [saved, schedule]);

  function scheduleMessage() {
    if (enabled !== saved) return 'Save settings to turn daily refresh ' + (enabled ? 'on.' : 'off.');
    if (schedule === 'restricted') return 'Android is restricting Signal.ai’s background activity.';
    if (!saved) return '';
    if (schedule === null) return 'Checking the background schedule…';
    if (schedule === 'unavailable') return 'Background scheduling is unavailable.';
    if (schedule === 'off') return 'Daily refresh hasn’t been scheduled.';
    if (timing?.running) return 'Background refresh in progress.';
    if (history && !history.lastAttemptAt && !history.lastSuccessAt && !timing?.lastStart) return 'Android has not started the first background refresh yet.';
    return '';
  }
  const message = scheduleMessage();
  const restricted = schedule === 'restricted';
  return <Card>
    <View style={s.between}>
      <Text accessibilityRole="header" style={[s.sub, { flex: 1 }]}>Daily background refresh</Text>
      <Switch accessibilityLabel="Daily background refresh" value={enabled} onValueChange={onChange}
        trackColor={{ true: color.green }} />
    </View>
    <Text style={s.small}>Daily target · 4:00 am local time. A missed run stays queued for Wi-Fi or mobile data. Android can delay it while the battery is low or the phone is idle.</Text>
    {!!message && <Text accessibilityLiveRegion="polite" style={s.text}>{message}</Text>}
    {saved && !!timing?.nextAt && <Text style={s.small}>Next eligible run · {labelTime(timing.nextAt)}</Text>}
    {!!timing?.lastStart && <Text style={s.small}>Last Android attempt · {labelTime(timing.lastStart)}</Text>}
    {!!history?.lastSuccessAt && <Text style={s.small}>Last successful background refresh · {labelTime(history.lastSuccessAt)}</Text>}
    {!!history?.lastAttemptAt && (history.outcome === 'partial' || history.outcome === 'failed') && <Text style={s.small}>
      {history.outcome === 'partial' ? 'Partial refresh' : 'Refresh failed'} · {labelTime(history.lastAttemptAt)}
    </Text>}
    {history === null && <Text style={s.small}>Background refresh history is unavailable.</Text>}
    {saved && enabled && <>
      {!restricted && <Pressable accessibilityRole="button" accessibilityState={{ expanded: showHelp }}
        onPress={() => setShowHelp((open) => !open)}
        style={{ minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' }}>
        <Text style={s.link}>{showHelp ? 'Hide refresh help' : 'Refresh arriving late?'}</Text>
      </Pressable>}
      {(restricted || showHelp) && <>
        <Text style={s.small}>Check that Signal.ai can run in the background under App info → Battery. After a force stop, open Signal.ai once to resume updates.</Text>
        <Text style={s.small}>Some phones also have an Autostart switch. On Xiaomi, look under Settings → Apps → Permissions → Background autostart and enable Signal.ai.</Text>
        <Pressable accessibilityRole="button" onPress={() =>
          void Linking.openSettings().catch(() => Alert.alert('App battery settings', 'Open Android Settings → Apps → Signal.ai → Battery.'))}
          style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }}>
          <Text style={s.link}>Open Signal.ai’s Android settings</Text>
        </Pressable>
      </>}
    </>}
  </Card>;
}
