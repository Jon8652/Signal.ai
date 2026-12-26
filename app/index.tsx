import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AmountPrivacy } from '../components/PersonalAmounts';
import { useSignal } from '../hooks/useSignal';
import { useDailySchedule } from '../hooks/useDailySchedule';
import { useCloseRecap } from '../hooks/useCloseRecap';
import { InstrumentEditor } from '../components/InstrumentEditor';
import { BriefView, BriefVisibility, Positions } from '../components/MarketViews';
import { StockDetail } from '../components/StockDetail';
import { Settings } from '../components/Settings';
import { MarketChat } from '../components/MarketChat';
import { BackupCard } from '../components/BackupCard';
import { IssuerSources } from '../components/IssuerSources';
import { useMarketChat } from '../hooks/useMarketChat';
import { errorText, useAppTheme } from '../components/ui';
import { type Instrument, type Keys, type Settings as SignalSettings, type Snapshot, type Story } from '../lib/domain';
import { upsertInstrument } from '../lib/portfolio';
import { prioritizeTabPress, remainingTabPressMs } from '../lib/http';

const tabs = ['Brief', 'Portfolio', 'Watchlist', 'Chat', 'Settings'] as const;
type Tab = (typeof tabs)[number];
type MountedTabs = Partial<Record<Tab, 'prepared' | 'opened'>>;
type ChatIntent = { article: Story } | { stock: Instrument } | { closeDay: string };
const dataTabs = ['Brief', 'Portfolio', 'Watchlist'] as const;

// A prepared screen refreshes just its first rows when quotes arrive. After the
// user visits it, freeze the hidden list and its scroll offset until they return.
const TabContents = memo(function TabContents({ children }: {
  visible: boolean; brief: boolean; preparedQuotes?: Snapshot['quotes']; children: ReactNode;
}) {
  return <>{children}</>;
}, (old, next) => !next.visible && (next.brief || (!old.visible && old.preparedQuotes === next.preparedQuotes)));

function ChatSession({ visible, intent, items, snapshot, settings, keys, onSetup }: {
  visible: boolean; intent: ChatIntent | null; items: Instrument[]; snapshot: Snapshot;
  settings: SignalSettings; keys: Keys; onSetup: () => void;
}) {
  // Streaming state stays inside Chat even if the user switches tabs mid-answer.
  const chat = useMarketChat(items, snapshot, settings, keys);
  const handled = useRef<ChatIntent | null>(null);
  useLayoutEffect(() => {
    if (!intent || handled.current === intent) return;
    handled.current = intent;
    if ('article' in intent) chat.discuss(intent.article);
    else if ('stock' in intent) void chat.analyze(intent.stock);
    else void chat.openClose(intent.closeDay);
  }, [intent, chat]);
  return visible ? <MarketChat chat={chat} connected={!!keys.qwen && !!settings.model} onSetup={onSetup} /> : null;
}

export default function Home() {
  const { s, color } = useAppTheme();
  const [restores, setRestores] = useState(0);
  const [{ tab, mounted }, navigate] = useState<{ tab: Tab; mounted: MountedTabs }>({ tab: 'Brief', mounted: { Brief: 'opened' } });
  const go = useCallback((next: Tab) => {
    Keyboard.dismiss();
    navigate(old => old.tab === next ? old : { tab: next, mounted: { ...old.mounted, [next]: 'opened' } });
  }, []);
  const [intent, setIntent] = useState<ChatIntent | null>(null);
  const [editor, edit] = useState<{ kind: 'Portfolio' | 'Watchlist'; item?: Instrument } | null>(null);
  const [selected, select] = useState(''),
    [detailKind, setDetailKind] = useState<'Portfolio' | 'Watchlist'>('Portfolio');
  const { model, ready, phase, notice, refresh, saveItems, configure, choosePortfolioPage, restore, retryStartup, loadFailed, cacheIssue } =
    useSignal(tab === 'Brief' || tab === 'Chat' || !!selected);
  const { items, snapshot, settings, keys, keysStatus, used } = model;
  // Build one first screenful between network responses. A tap can always open a
  // tab directly, including before the cached brief has had an idle frame.
  const canPrepare = ready && !!phase && !selected && !editor && tab !== 'Chat' && tab !== 'Settings';
  const nextList = canPrepare && (['Watchlist', 'Portfolio'] as const).find(name => !mounted[name] &&
    items.some(item => name === 'Portfolio' ? item.position : item.watched));
  useEffect(() => {
    if (!nextList || typeof requestIdleCallback !== 'function' || typeof cancelIdleCallback !== 'function') return;
    let idle: number | undefined;
    const prepareWhenIdle = () => {
      try {
        idle = requestIdleCallback(() => {
          if (AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
          const delay = remainingTabPressMs();
          if (delay) { timer = setTimeout(prepareWhenIdle, delay); return; }
          startTransition(() => navigate(old => old.mounted[nextList] ? old :
            { ...old, mounted: { ...old.mounted, [nextList]: 'prepared' } }));
        });
      } catch { /* Navigation still mounts the list if the native idle scheduler is unavailable. */ }
    };
    // Leave the first few frames free for someone who taps as soon as refresh starts.
    let timer = setTimeout(prepareWhenIdle, 100);
    return () => {
      clearTimeout(timer);
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [nextList, tab]);
  const providerReady = keysStatus === 'ready';
  const schedule = useDailySchedule(ready, settings.dailyRefresh, settings.refreshTimes);
  const openRecap = useCallback((closeDay: string) => {
    edit(null); select(''); setIntent({ closeDay }); go('Chat');
  }, [go]);
  useCloseRecap(ready, !!settings.closeAlerts, openRecap);
  const discuss = useCallback((story: Story) => {
    setIntent({ article: story });
    select('');
    go('Chat');
  }, [go]);
  const setup = useCallback(() => go('Settings'), [go]);
  const addHolding = useCallback(() => edit({ kind: 'Portfolio' }), []);
  const addWatched = useCallback(() => edit({ kind: 'Watchlist' }), []);
  const openHolding = useCallback((stock: Instrument) => {
    setDetailKind('Portfolio');
    select(stock.symbol);
  }, []);
  const openWatched = useCallback((stock: Instrument) => {
    setDetailKind('Watchlist');
    select(stock.symbol);
  }, []);
  const item = items.find((i) => i.symbol === selected),
    quote = item ? snapshot.quotes[item.symbol] : undefined;
  function remove(i: Instrument) {
    Alert.alert(
      'Remove ' + i.symbol + '?',
      detailKind === 'Portfolio'
        ? 'This logs a removal. To record a sale and its price, use Edit position → Sell.'
        : 'Remove this listing from the watchlist?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            const changed = {
              ...i,
              ...(detailKind === 'Portfolio' ? { position: undefined } : { watched: false }),
            };
            try {
              await saveItems(
                items
                  .map((x) => (x.symbol === i.symbol ? changed : x))
                  .filter((x) => x.watched || x.position),
              );
              select('');
            } catch (e) {
              Alert.alert('Could not save', errorText(e));
            }
          },
        },
      ],
    );
  }
  if (loadFailed) return <SafeAreaView style={s.page}><View style={s.body}>
    <Text style={s.title}>Couldn’t open your saved portfolio</Text>
    <Text style={s.text}>Your personal records have been left in place. Unlock your phone and try again. Keep the app installed to preserve your data.</Text>
    <Pressable accessibilityRole="button" onPress={retryStartup} style={{ paddingVertical: 14 }}><Text style={s.link}>Try again</Text></Pressable>
  </View></SafeAreaView>;
  return (
    <AmountPrivacy enabled={!!(settings.privateMode && settings.hidePositions)} screen={tab + selected + (editor ? 'editing' : '')}>
    <SafeAreaView style={s.page}>
      {cacheIssue && !snapshot.completedBrief && <Pressable accessibilityRole="button" onPress={refresh} style={{ padding: 12 }}>
        <Text style={s.link}>Some saved news couldn’t be opened. Tap to refresh.</Text>
      </Pressable>}
      <View style={{ ...s.between, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 9 }}>
        <Text style={{ fontSize: 23, fontWeight: '800', letterSpacing: -1, color: color.green }}>Signal.ai</Text>
        {phase ? (
          <View style={s.row}>
            <ActivityIndicator size="small" color={color.green} />
            <Text style={s.small}>{phase}</Text>
          </View>
        ) : (
          ready && (
            <Pressable accessibilityRole="button" onPress={refresh} style={{ padding: 8 }}>
              <Text style={s.link}>Refresh ↻</Text>
            </Pressable>
          )
        )}
      </View>
      <View style={{ flex: 1 }}>
        <BriefVisibility.Provider value={tab === 'Brief' && !selected && !editor}>
        {dataTabs.filter(name => mounted[name]).map((name) => {
          const visible = tab === name;
          const active = visible && !selected && !editor;
          return <View key={name} style={[StyleSheet.absoluteFill, !visible && { opacity: 0 }]}
            pointerEvents={visible ? 'auto' : 'none'} aria-hidden={!visible}
            importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}>
            <TabContents visible={active} brief={name === 'Brief'} preparedQuotes={mounted[name] === 'prepared' ? snapshot.quotes : undefined}>
              {name === 'Brief' && ready ? (
                <BriefView key={restores} snapshot={snapshot} items={items} hasAi={!!settings.model && (!providerReady || !!keys.qwen)}
                  eventSettings={settings} eventKey={keys.qwen} onAddHolding={addHolding} onDiscuss={discuss} notice={notice} onRefresh={refresh} />
              ) : ready && name !== 'Brief' ? (
                <Positions key={restores} items={items} quotes={snapshot.quotes} holding={name === 'Portfolio'}
                  notice={notice} onRefresh={refresh}
                  active={active} privateMode={settings.privateMode}
                  initialPage={model.portfolioPage} onPageChange={choosePortfolioPage}
                  onAdd={name === 'Portfolio' ? addHolding : addWatched}
                  onOpen={name === 'Portfolio' ? openHolding : openWatched} />
              ) : <View style={s.body}>
                <Text style={s.title}>{name === 'Brief' ? 'Daily brief' : name}</Text>
                {!!notice && <Text style={s.small} accessibilityLiveRegion="polite">{notice}</Text>}
                <ActivityIndicator color={color.green} />
              </View>}
            </TabContents>
          </View>;
        })}
        </BriefVisibility.Provider>
        {tab === 'Settings' && <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>
          <Text style={s.title}>Settings</Text>
          {!!notice && <Text style={s.small} accessibilityLiveRegion="polite">{notice}</Text>}
          {ready && providerReady ? <><Settings key={restores} initial={settings} keys={keys} used={used} schedule={schedule} onSave={configure} />
            <IssuerSources items={items} onSave={saveItems}/>
            <BackupCard data={model} onRestore={async (data) => {
              await restore(data); setIntent(null); setRestores(n => n + 1);
            }} /></>
            : keysStatus !== 'error' && <ActivityIndicator color={color.green} />}
        </ScrollView>}
        {ready && providerReady && mounted.Chat && <ChatSession key={restores} visible={tab === 'Chat'} intent={intent}
          items={items} snapshot={snapshot} settings={settings} keys={keys} onSetup={setup} />}
        {tab === 'Chat' && !providerReady && (keysStatus === 'error' ? <View style={s.body}><Text style={s.small}>{notice}</Text></View> :
          <ActivityIndicator color={color.green} />)}
      </View>
      <View
        style={{
          ...s.row,
          gap: 0,
          paddingHorizontal: 6,
          borderTopWidth: 1,
          borderColor: color.line,
          backgroundColor: color.card,
        }}
      >
        {tabs.map((t) => (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: t === tab }}
            aria-selected={t === tab}
            key={t}
            onPressIn={t !== tab ? prioritizeTabPress : undefined}
            onPress={() => go(t)}
            style={{
              flex: 1,
              alignItems: 'center',
              paddingVertical: 16,
              borderTopWidth: 3,
              borderColor: t === tab ? color.green : 'transparent',
            }}
          >
            <Text
              style={{
                fontSize: 14,
                fontWeight: t === tab ? '700' : '500',
                color: t === tab ? color.green : color.muted,
              }}
            >
              {t}
            </Text>
          </Pressable>
        ))}
      </View>
      {item && !editor && (
        <Modal backdropColor={color.paper} animationType="none" onRequestClose={() => select('')}>
          <StockDetail key={item.symbol} item={item} quote={quote} brief={snapshot.history[0]} detailKind={detailKind} settings={settings} apiKey={keys.qwen}
            onClose={() => select('')} onEdit={() => edit({ kind: 'Portfolio', item })} onRemove={() => remove(item)}
            onDiscuss={discuss} onAnalyze={() => {
              select('');
              go('Chat');
              setIntent({ stock: item });
            }} />
        </Modal>
      )}
      {editor && (
        <InstrumentEditor
          list={items}
          edit={editor.item}
          kind={editor.kind}
          alpha={keys.alpha}
          onClose={() => edit(null)}
          onSave={async (v, trade) => {
            await saveItems(upsertInstrument(items, v).filter(i => i.watched || i.position), trade && { symbol: v.symbol, input: trade });
          }}
        />
      )}
    </SafeAreaView>
    </AmountPrivacy>
  );
}
