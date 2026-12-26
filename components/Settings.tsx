import { useState } from 'react';
import { Linking, PermissionsAndroid, Platform, Pressable, Switch, Text, View } from 'react-native';
import { streamChat } from '../lib/aiClient';
import { chatApis, searchApis, newsModes, normalizeBase, type Keys, type Settings as Preferences } from '../lib/domain';
import { searchRoute } from '../lib/responsesSearch';
import { testSearch } from '../lib/news';
import type { DailyRefreshSchedule } from '../lib/dailySchedule';
import { dailyRefreshModule } from '../lib/dailySchedule';
import { BackgroundRefreshCard } from './BackgroundRefreshCard';
import { Button, Card, Field, errorText, useAppTheme } from './ui';

const newsHelp = {
  strict: 'Selected newsrooms, regulators and company newsrooms.',
  normal: 'Broader business and investing coverage, screened for relevance and quality.',
  flexible: 'Also includes independent blogs, social posts and translated reporting. Reputable coverage comes first.',
};

const apiNames = { chat: 'Chat Completions', responses: 'Responses', off: 'Off', auto: 'Auto' };
const searchHelp = {
  off: 'Chat uses publisher feeds and verified coverage from your brief.',
  responses: 'Uses the Responses web search tool. Chat can still use your brief if search fails.',
  chat: 'Uses Chat Completions with web search options. Choose a search-capable model.',
  dashscope: 'Uses DashScope search through Chat Completions.',
};

function ApiPicker<T extends keyof typeof apiNames>({ label, choices, value, select }: {
  label: string; choices: readonly T[]; value: T; select: (choice: T) => void;
}) {
  const { s, color } = useAppTheme();
  return <View style={{ gap: 6 }}>
    <Text style={s.label}>{label}</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {choices.map(choice => {
        const selected = choice === value;
        return <Pressable key={choice} accessibilityRole="radio" accessibilityState={{ checked: selected }}
          accessibilityLabel={label + ' · ' + apiNames[choice]} onPress={() => select(choice)}
          style={{ flexBasis: '47%', flexGrow: 1, minHeight: 44, justifyContent: 'center', padding: 6,
            backgroundColor: selected ? color.green : color.paper, borderRadius: 9 }}>
          <Text style={{ textAlign: 'center', color: selected ? color.onAccent : color.ink, fontWeight: '600' }}>{apiNames[choice]}</Text>
        </Pressable>;
      })}
    </View>
  </View>;
}

export function Settings({
  initial,
  keys,
  used,
  schedule,
  onSave,
}: {
  initial: Preferences;
  keys: Keys;
  used: number;
  schedule: DailyRefreshSchedule | null;
  onSave: (v: Preferences, k: Keys) => Promise<void>;
}) {
  const { s, color } = useAppTheme();
  const [v, set] = useState(initial),
    [k, setK] = useState(keys),
    [status, say] = useState(''),
    [testResult, setTestResult] = useState(''),
    [busy, working] = useState(false);
  const route = searchRoute(v);
  function change(next: Preferences) {
    setTestResult('');
    set(next);
  }
  async function action(task: 'save' | 'chat' | 'search') {
    working(true);
    say('');
    try {
      const cfg = { ...v, base: normalizeBase(v.base), model: v.model.trim(), searchModel: v.searchModel.trim() };
      if (task === 'save') {
        if (cfg.secContact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cfg.secContact)) throw Error('Enter a valid SEC contact email or leave the field empty.');
        await onSave(cfg, { qwen: k.qwen.trim(), alpha: k.alpha.trim() });
        say('Settings saved.');
      }
      if (task === 'chat') {
        setTestResult('Testing chat…');
        await streamChat(cfg, k.qwen, 'Reply with the single word OK.', () => {});
        setTestResult('Chat verified · ' + apiNames[cfg.chatApi]);
      }
      if (task === 'search') {
        setTestResult('Testing web search…');
        const article = await testSearch(cfg, k.qwen);
        setTestResult('Web search verified · ' + article.publisher + ' · ' +
          new Date(article.published).toLocaleDateString() + '\n' + article.title);
      }
    } catch (e) {
      if (task === 'save') say(errorText(e));
      else setTestResult(errorText(e) + (task === 'search' ? ' Chat can still use your brief.' : ''));
    } finally {
      working(false);
    }
  }
  return (
    <>
      <Card>
        <Text style={s.sub}>AI provider</Text>
        <Field
          label="Base URL"
          autoCapitalize="none"
          keyboardType="url"
          value={v.base}
          onChangeText={(base) => {
            let same = false;
            try {
              same = new URL(base).origin === new URL(v.base).origin;
            } catch {}
            if (!same) setK({ ...k, qwen: '' });
            change({ ...v, base, ...(!same && { chatApi: 'chat', searchApi: 'auto', searchModel: '' }) });
          }}
        />
        <Field
          label="Model"
          autoCapitalize="none"
          value={v.model}
          onChangeText={(model) => change({ ...v, model })}
          placeholder="Model ID from your provider"
        />
        <Field
          label="API key"
          autoCapitalize="none"
          secureTextEntry
          value={k.qwen}
          onChangeText={(qwen) => { setTestResult(''); setK({ ...k, qwen }); }}
        />
        <ApiPicker label="Chat and analysis" choices={chatApis} value={v.chatApi} select={chatApi => change({ ...v, chatApi })} />
        <ApiPicker label="Web search" choices={searchApis} value={v.searchApi} select={searchApi => change({ ...v, searchApi })} />
        <Text style={s.small}>{v.searchApi === 'auto' && route === 'off' ? 'Auto uses publisher feeds for this provider. Choose an API to try web search.' : searchHelp[route]}</Text>
        {route !== 'off' && <Field label="Search model · optional" placeholder="Use chat model" autoCapitalize="none"
          value={v.searchModel} onChangeText={searchModel => change({ ...v, searchModel })} />}
        <View style={[s.row, { flexWrap: 'wrap' }]}>
          <Button secondary label="Test chat" disabled={busy} onPress={() => action('chat')} />
          {route !== 'off' && <Button secondary label="Test web search" disabled={busy} onPress={() => action('search')} />}
        </View>
        {!!testResult && <Text accessibilityLiveRegion="polite" style={s.text}>{testResult}</Text>}
      </Card>
      <Card>
        <Text style={s.sub}>Market data</Text>
        <Field
          label="Alpha Vantage API key · optional"
          autoCapitalize="none"
          secureTextEntry
          value={k.alpha}
          onChangeText={(alpha) => setK({ ...k, alpha })}
        />
        <Text style={s.small}>
          {used} of 25 requests used by this phone in the last 24 hours. This key supplies a daily close when
          intraday feeds are unavailable.
        </Text>
      </Card>
      <BackgroundRefreshCard enabled={v.dailyRefresh} saved={initial.dailyRefresh} schedule={schedule}
        times={v.refreshTimes} savedTimes={initial.refreshTimes} onTimesChange={refreshTimes => set(old => ({ ...old, refreshTimes }))}
        onChange={(dailyRefresh) => set({ ...v, dailyRefresh })} />
      {Platform.OS === 'android' && <Card>
        <View style={s.between}><Text style={[s.sub, { flex: 1 }]}>US market close recap</Text>
          <Switch accessibilityLabel="US market close recap" value={!!v.closeAlerts} onValueChange={async (enabled) => {
            if (enabled && Number(Platform.Version) >= 33) {
              const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
              if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
                say('Allow notifications in Android settings to receive the closing recap.'); return;
              }
            }
            if (enabled && !dailyRefreshModule?.canNotify()) { say('Enable US market close notifications in Android settings.'); return; }
            set((current) => ({ ...current, closeAlerts: enabled }));
          }} /></View>
        <Text style={s.small}>A brief update after the US equity close, including early closes. Tap it for the session in Chat. Delayed quotes and Android battery settings can affect delivery.</Text>
        {!dailyRefreshModule?.canNotify() && <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()}>
          <Text style={s.link}>Open Android notification settings</Text></Pressable>}
      </Card>}
      <Card>
        <View style={s.between}>
          <Text style={s.sub}>Private mode</Text>
          <Switch accessibilityLabel="Private mode" value={v.privateMode} onValueChange={(privateMode) => set({ ...v, privateMode })} />
        </View>
        <Text style={s.small}>Hide portfolio totals and gains until you tap to reveal them.</Text>
        {v.privateMode && <>
          {['Hide totals only', 'Hide all personal amounts'].map((label, i) =>
            <Pressable key={label} accessibilityRole="radio" accessibilityState={{ checked: !!v.hidePositions === !!i }}
              onPress={() => set({ ...v, hidePositions: !!i })} style={{ paddingVertical: 12 }}>
              <Text style={s.link}>{!!v.hidePositions === !!i ? '●  ' : '○  '}{label}</Text>
            </Pressable>)}
          <Text style={s.small}>Hide all also covers positions, trades and personal figures in Chat. Public quotes stay visible. Your own messages may contain amounts.</Text>
        </>}
      </Card>
      <Card>
        <Text style={s.sub}>Brief preferences</Text>
        <Text style={s.label}>News sources</Text>
        <View accessibilityRole="radiogroup" style={[s.row, { gap: 4 }]}>
          {newsModes.map((mode) => {
            const selected = v.newsMode === mode;
            return <Pressable key={mode} accessibilityRole="radio" aria-checked={selected} accessibilityState={{ checked: selected }}
              onPress={() => set({ ...v, newsMode: mode })}
              style={{ flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, borderRadius: 9,
                backgroundColor: selected ? color.green : color.paper }}>
              <Text style={{ color: selected ? color.onAccent : color.ink, fontWeight: '600' }}>
                {mode.charAt(0).toUpperCase() + mode.slice(1)}
              </Text>
            </Pressable>;
          })}
        </View>
        <Text style={s.small}>{newsHelp[v.newsMode]}</Text>
        <Field
          label="Topics"
          value={v.topics}
          placeholder="e.g. semiconductors, EVs, interest rates"
          maxLength={220}
          onChangeText={(topics) => set({ ...v, topics })}
        />
      </Card>
      <Card><Text style={s.sub}>SEC filings</Text>
        <Text style={s.small}>Enter a contact email to enable EDGAR filing checks alongside investor-relations pages. Signal.ai sends it to the SEC with each request.</Text>
        <Field label="SEC contact email (optional)" value={v.secContact || ''} autoCapitalize="none" keyboardType="email-address"
          maxLength={254} onChangeText={email=>set({...v,secContact:email.trim() || undefined})}/>
      </Card>
      <Button label={busy ? 'Working…' : 'Save settings'} disabled={busy} onPress={() => action('save')} />
      {!!status && (
        <Text accessibilityLiveRegion="polite" style={s.text}>
          {status}
        </Text>
      )}
    </>
  );
}
