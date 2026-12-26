import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import type { useMarketChat } from '../hooks/useMarketChat';
import { chatScrollTarget, followChatScroll, keyboardOverlap, type ChatFollow } from '../lib/chatLayout';
import { PersonalAmounts } from './PersonalAmounts';
import { ChatMarkdown } from './ChatMarkdown';
import { SourceSheet, SourcesButton } from './ChatSources';
import { Button, Card, themedStyles, useAppTheme } from './ui';
import { SavedChatSheet } from './SavedChatSheet';

type State = ReturnType<typeof useMarketChat>;
const starters = [
  { question: 'Analyze my portfolio', mode: 'portfolio' },
  { question: 'Summarize the US trading day', mode: 'market' },
] as const;

const ChatRow = memo(function ChatRow({ turn, minHeight, onAnswerTop, onSources, phase }: {
  turn: State['turns'][number]; minHeight?: number; onAnswerTop?: (y: number) => void;
  onSources: (id: number) => void; phase?: string;
}) {
  const { s, color, mode } = useAppTheme();
  const styles = sheets[mode];
  return <>
    <View style={styles.question}><Text style={s.text}>{turn.question}</Text></View>
    <View style={minHeight === undefined ? undefined : { minHeight }} testID={'chat-reply-' + turn.id}
      onLayout={onAnswerTop && (event => onAnswerTop(event.nativeEvent.layout.y))}>
      {!!turn.answer && <View style={s.card}>
        {!!turn.article && <Text style={s.label}>{turn.article.title}</Text>}
        <ChatMarkdown text={turn.answer} streaming={phase !== undefined} />
        {turn.facts.some(f => !f.sourceOnly) && <PersonalAmounts label="chat figures" publicOnly={!turn.facts.some(f =>
          /portfolio value|session P\/L|largest positions|industry mix| · position| value · | · (bought|sold|opening balance|balance correction|holding removed) · /i.test(f.label))}>
        {turn.facts.map((fact, i) => !fact.sourceOnly && <View key={i} style={styles.fact}>
          <Text style={s.label}>{fact.label}</Text><Text selectable style={s.small}>{fact.detail}</Text>
        </View>)}
        </PersonalAmounts>}
        <SourcesButton sources={turn.sources} onPress={() => onSources(turn.id)} />
      </View>}
      {phase !== undefined && <View style={[s.row, { paddingVertical: 8 }]}><ActivityIndicator size="small" color={color.green} />
        <Text accessibilityLiveRegion="polite" style={[s.small, { flexShrink: 1 }]}>{phase}</Text></View>}
    </View>
  </>;
});

export function MarketChat({ chat, connected, onSetup }: { chat: State; connected: boolean; onSetup: () => void }) {
  const { s, color, mode } = useAppTheme();
  const styles = sheets[mode];
  const scroll = useRef<ScrollView>(null);
  const frame = useRef<View>(null);
  const follow = useRef<ChatFollow>('answer');
  const geometry = useRef<{ y: number; viewport: number; content: number; requested?: number;
    answer?: { id: number; top: number } }>({ y: 0, viewport: 0, content: 0 });
  const [height, setHeight] = useState(0);
  const [inset, setInset] = useState(0);
  const [sourceTurn, setSourceTurn] = useState<number>();
  const [library, setLibrary] = useState(false);
  const closeSources = useCallback(() => setSourceTurn(undefined), []);
  const openSources = useCallback((id: number) => { Keyboard.dismiss(); setSourceTurn(id); }, []);
  const shownSources = sourceTurn === undefined ? undefined : chat.pending && sourceTurn === chat.pendingId
    ? chat.partialSources : chat.turns.find((turn) => turn.id === sourceTurn)?.sources;
  const keyboardTop = useRef<number | undefined>(undefined);
  const measureOverlap = useCallback(() => {
    if (keyboardTop.current === undefined) { setInset(0); return; }
    frame.current?.measureInWindow((_x, y, _w, h) => {
      // Android's measureInWindow uses visible-window coordinates; keyboard events use screen coordinates.
      const topInset = Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 0;
      setInset(keyboardOverlap(y + topInset + h, keyboardTop.current));
    });
  }, []);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    keyboardTop.current = Keyboard.metrics()?.screenY;
    measureOverlap();
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillChangeFrame' : 'keyboardDidShow', (e) => {
      keyboardTop.current = e.endCoordinates.screenY;
      measureOverlap();
    });
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => {
      keyboardTop.current = undefined; setInset(0);
    });
    return () => { show.remove(); hide.remove(); };
  }, [measureOverlap]);
  const busy = !!chat.pending;
  const turns = busy ? [...chat.turns, { id: chat.pendingId, question: chat.pending, answer: chat.partial,
    article: undefined, facts: [], sources: chat.partialSources }] : chat.turns;
  const lastId = turns.at(-1)?.id;
  const alignReply = useCallback(() => {
    const m = geometry.current;
    const answerTop = m.answer?.id === lastId ? m.answer?.top : undefined;
    const target = chatScrollTarget(follow.current, answerTop, m.viewport, m.content);
    if (target === undefined || Math.abs(target - m.y) <= 1 || target === m.requested) return;
    m.requested = target;
    scroll.current?.scrollTo({ y: target, animated: false });
  }, [lastId]);
  const onAnswerTop = useCallback((top: number) => {
    if (lastId === undefined) return;
    geometry.current.answer = { id: lastId, top };
    alignReply();
  }, [lastId, alignReply]);
  useLayoutEffect(() => {
    follow.current = 'answer';
    geometry.current.requested = undefined;
  }, [lastId]);
  return (
    <View ref={frame} collapsable={false} onLayout={measureOverlap} style={{ flex: 1, paddingBottom: inset }}>
      <View style={[s.between, styles.header]}>
        <Text style={s.title}>Chat</Text>
        <View style={s.row}>
          {!!chat.turns.length && <Pressable accessibilityRole="button" accessibilityLabel={chat.starred ? 'Unsave chat' : 'Save chat'}
            accessibilityState={{ selected: chat.starred, disabled: chat.saving || busy }} disabled={chat.saving || busy}
            onPress={() => void chat.changeStar()} style={styles.action}><Text style={[s.link, { fontSize: 22 }]}>{chat.starred ? '★' : '☆'}</Text></Pressable>}
          <Pressable accessibilityRole="button" disabled={chat.saving} onPress={() => { Keyboard.dismiss(); setLibrary(true); }} style={styles.action}><Text style={s.link}>Saved chats</Text></Pressable>
          {(!!chat.turns.length || busy) && <Pressable accessibilityRole="button" onPress={chat.clear} style={styles.action}><Text style={s.link}>New chat</Text></Pressable>}
        </View>
      </View>
      {!!chat.saveError && <View style={s.row}><Text accessibilityLiveRegion="polite" style={s.small}>{chat.saveError}</Text>
        {chat.starred && <Button secondary label="Save again" onPress={() => void chat.changeStar(true)} />}</View>}
      {!!chat.archivedMode && <Text style={[s.small, { paddingHorizontal: 16 }]}>Saved in {chat.archivedMode} mode. A new question starts a chat in your current mode.</Text>}
      <ScrollView ref={scroll} testID="chat-thread" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.thread}
        onLayout={(e) => {
          geometry.current.viewport = e.nativeEvent.layout.height;
          setHeight(e.nativeEvent.layout.height);
          alignReply();
        }} scrollEventThrottle={16}
        onScrollBeginDrag={() => {
          follow.current = 'paused';
          geometry.current.requested = undefined;
        }}
        onScroll={({ nativeEvent: e }) => {
          const m = geometry.current;
          follow.current = followChatScroll(follow.current, m.y, e.contentOffset.y, e.layoutMeasurement.height, e.contentSize.height, m.requested);
          m.y = e.contentOffset.y;
          m.requested = undefined;
        }}
        onContentSizeChange={(_, content) => { geometry.current.content = content; alignReply(); }}>
        {!connected ? <Card><Text style={s.sub}>Connect an AI provider</Text><Text style={s.small}>Enter a model and API key in Settings to ask a question.</Text>
          <Button label="Open Settings" onPress={onSetup} /></Card> :
        !chat.turns.length && !busy && !chat.article && <View style={{ gap: 10 }}>
          <Text style={s.sub}>Ask about your markets</Text>
          <Text style={s.small}>Chat uses your question, relevant reporting, and portfolio weights. Position amounts are calculated on your phone.</Text>
          {starters.map((entry) => <Pressable key={entry.mode} accessibilityRole="button" onPress={() => chat.submit(entry)} style={styles.starter}>
            <Text style={s.link}>{entry.question}  ↗</Text>
          </Pressable>)}
        </View>}
        {turns.map(turn => <ChatRow key={turn.id} turn={turn} onSources={openSources}
          minHeight={turn.id === lastId ? Math.max(0, height - 20) : undefined}
          onAnswerTop={turn.id === lastId ? onAnswerTop : undefined} phase={busy && turn.id === lastId ? chat.phase : undefined} />)}
        {!!chat.error && <View style={{ gap: 8 }}>
          <Text accessibilityLiveRegion="polite" style={{ color: color.red }}>{chat.error}</Text>
          <Button secondary label="Retry question" onPress={chat.retry} />
        </View>}
      </ScrollView>
      {connected && <View style={styles.composer}>
        {!!chat.article && <View style={s.between}><Text numberOfLines={2} style={[s.small, { flex: 1 }]}>{chat.article.title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Remove attached article" onPress={() => chat.attach(undefined)} style={styles.action}><Text style={s.link}>Remove</Text></Pressable></View>}
        <View style={s.row}>
          <TextInput keyboardAppearance={mode} multiline accessibilityLabel="Chat question" placeholder="Ask a question…" placeholderTextColor={color.muted}
            style={[s.field, { flex: 1, maxHeight: 100 }]} value={chat.draft} onChangeText={chat.setDraft} maxLength={2000} />
          <Button label="Send" disabled={busy || !chat.draft.trim()} onPress={() => chat.submit()} />
        </View>
      </View>}
      {!!shownSources?.length && <SourceSheet sources={shownSources} onClose={closeSources} />}
      {library && <SavedChatSheet onClose={() => setLibrary(false)} onOpen={saved => {
        closeSources(); setLibrary(false); chat.openSaved(saved);
      }} />}
    </View>
  );
}
const sheets = themedStyles(({ color }) => StyleSheet.create({
  header: { paddingHorizontal: 20, paddingVertical: 8 },
  thread: { padding: 20, paddingTop: 8, gap: 16 },
  question: { alignSelf: 'flex-end', maxWidth: '92%', padding: 12, borderRadius: 14, backgroundColor: color.mint },
  starter: { padding: 14, backgroundColor: color.card, borderColor: color.line, borderWidth: 1, borderRadius: 12 },
  composer: { paddingHorizontal: 14, paddingVertical: 9, backgroundColor: color.card, borderTopWidth: 1, borderColor: color.line },
  fact: { borderLeftWidth: 2, borderColor: color.line, paddingLeft: 10, gap: 2 },
  action: { paddingHorizontal: 6, paddingVertical: 10 },
}));
