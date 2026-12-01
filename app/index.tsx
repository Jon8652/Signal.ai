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

const tabs = ['Brief', 'Portfolio', 'Watchlist', 'Chat', 'Settings'] as const;
type Tab = (typeof tabs)[number];
type ChatIntent = { article: Story } | { stock: Instrument } | { closeDay: string };
const dataTabs = ['Brief', 'Portfolio', 'Watchlist'] as const;

// Keep each visited list at its original size and scroll offset. Only the visible
// list receives new quotes, headlines and callbacks; on return it gets the latest.
const TabContents = memo(function TabContents({ children }: { visible: boolean; brief: boolean; children: ReactNode }) {
  return <>{children}</>;
}, (old, next) => !next.visible && (next.brief || !old.visible));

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
  const [{ tab, mounted }, navigate] = useState<{ tab: Tab; mounted: Tab[] }>({ tab: 'Brief', mounted: ['Brief'] });
  const go = useCallback((next: Tab) => {
    Keyboard.dismiss();
    navigate((old) => old.tab === next ? old : { tab: next, mounted: old.mounted.includes(next) ? old.mounted : [...old.mounted, next] });
  }, []);
  const [intent, setIntent] = useState<ChatIntent | null>(null);
  const [editor, edit] = useState<{ kind: 'Portfolio' | 'Watchlist'; item?: Instrument } | null>(null);
  const [selected, select] = useState(''),
    [detailKind, setDetailKind] = useState<'Portfolio' | 'Watchlist'>('Portfolio');
  const { model, ready, phase, notice, refresh, saveItems, configure, choosePortfolioPage, restore } =
    useSignal(tab === 'Brief' || tab === 'Chat' || !!selected);
  const { items, snapshot, settings, keys, keysStatus, used } = model;
  // Build one first screenful between network responses. A tap can always open a
  // tab directly, including before the cached brief has had an idle frame.
  const canPrepare = ready && !!phase && !selected && !editor && tab !== 'Chat' && tab !== 'Settings';
  const nextList = canPrepare && (['Portfolio', 'Watchlist'] as const).find(name => !mounted.includes(name) &&
    items.some(item => name === 'Portfolio' ? item.position : item.watched));
  useEffect(() => {
    if (!nextList || typeof requestIdleCallback !== 'function' || typeof cancelIdleCallback !== 'function') return;
    let idle: number | undefined;
    const frame = requestAnimationFrame(() => {
      try {
        idle = requestIdleCallback(() => {
          if (AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
          startTransition(() => navigate(old => old.mounted.includes(nextList) ? old :
            { ...old, mounted: [...old.mounted, nextList] }));
        });
      } catch { /* Navigation still mounts the list if the native idle scheduler is unavailable. */ }
    });
    return () => {
      cancelAnimationFrame(frame);
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [nextList]);
  const providerReady = keysStatus === 'ready';
  const schedule = useDailySchedule(ready, settings.dailyRefresh);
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
        ? 'Remove this holding from your portfolio?'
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
  return (
    <SafeAreaView style={s.page}>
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
        {dataTabs.filter((name) => mounted.includes(name)).map((name) => {
          const visible = tab === name;
          const active = visible && !selected && !editor;
          return <View key={name} style={[StyleSheet.absoluteFill, !visible && { opacity: 0 }]}
            pointerEvents={visible ? 'auto' : 'none'} aria-hidden={!visible}
            importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}>
            <TabContents visible={active} brief={name === 'Brief'}>
              {name === 'Brief' && ready ? (
                <BriefView key={restores} snapshot={snapshot} items={items} hasAi={!!settings.model && (!providerReady || !!keys.qwen)}
                  eventSettings={settings} eventKey={keys.qwen} onSetup={setup} onDiscuss={discuss} notice={notice} onRefresh={refresh} />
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
        {ready && providerReady && mounted.includes('Chat') && <ChatSession key={restores} visible={tab === 'Chat'} intent={intent}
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
          <StockDetail item={item} quote={quote} brief={snapshot.history[0]} detailKind={detailKind} settings={settings} apiKey={keys.qwen}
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
          onSave={async (v) => {
            await saveItems(upsertInstrument(items, v));
          }}
        />
      )}
    </SafeAreaView>
  );
}
