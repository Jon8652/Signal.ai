import { createContext, memo, startTransition, useCallback, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { FlatList, Linking, Pressable, RefreshControl, Text, useWindowDimensions, View } from 'react-native';
import {
  labelTime,
  priceText,
  weekInReview,
  type Instrument,
  type Quote,
  type Snapshot,
  type Story,
} from '../lib/domain';
import { listedQuotes, withinTradingHours } from '../lib/quotes';
import { visibleExtended } from '../lib/extendedQuotes';
import { Button, Card, useAppTheme } from './ui';
import { PersonalAmounts } from './PersonalAmounts';
import { OvernightBreakdown } from './OvernightBreakdown';
import { CompanyEvents } from './CompanyEvents';
import { briefListings, portfolioSummary } from '../lib/portfolio';
import { PortfolioCards, type PortfolioCardPreferences } from './PortfolioCards';
import { PortfolioHistoryCard } from './PortfolioHistoryCard';
import { PositionActivitySheet } from './PositionActivitySheet';
import { briefSections, watchInsights } from '../lib/briefSections';
import { largestMove, nextUnread } from '../lib/briefActivity';
import { markPageRead } from '../lib/personalBrief';
import { useBriefVisit } from '../hooks/useBriefVisit';

export function QuoteLabel({ quote, item, linkExtended = false }: { quote?: Quote; item: Instrument; linkExtended?: boolean }) {
  const { s } = useAppTheme();
  if (!quote) return <Text style={s.small}>Price unavailable</Text>;
  const current = Date.now() - quote.at <= 15 * 60000;
  const status = quote.daily
    ? 'Daily close'
    : current
      ? quote.delayed
        ? 'Delayed trade'
        : 'Intraday trade'
      : withinTradingHours(item, Date.now())
        ? 'Last reported trade'
        : 'Last session trade';
  const when = quote.daily ? new Date(quote.at).toISOString().slice(0, 10) : labelTime(quote.at);
  const extended = visibleExtended(item, quote);
  const extendedLabel = extended && <>
    <Text style={linkExtended ? s.link : s.text}>{extended.session} · {priceText(extended.price, quote.currency)}</Text>
    <Text style={s.small}>{labelTime(extended.at)} · {extended.source}{linkExtended ? ' ↗' : ''}</Text>
  </>;
  return (
    <View style={{ gap: 3 }}>
    {extended && (linkExtended ? <Pressable accessibilityRole="link"
      onPress={() => Linking.openURL(extended.url).catch(() => {})}>{extendedLabel}</Pressable> : extendedLabel)}
    <Text style={s.small}>
      {status} · {when} · {quote.source}
    </Text>
    </View>
  );
}
function Delta({ n, currency = 'USD' }: { n: number; currency?: string }) {
  const { color } = useAppTheme();
  return (
    <Text style={{ color: n < 0 ? color.red : color.green, fontWeight: '700' }}>
      {n > 0 ? '+' : ''}
      {priceText(n, currency)}
    </Text>
  );
}
const PositionRow = memo(function PositionRow({ item, quote, holding, value, onOpen }: {
  item: Instrument; quote?: Quote; holding: boolean; value?: number; onOpen: (i: Instrument) => void;
}) {
  const { s } = useAppTheme();
  return <View style={s.card}>
    <Pressable accessibilityRole="button" onPress={() => onOpen(item)} style={{ gap: 6 }}>
    <View style={s.between}>
      <View style={{ flex: 1 }}>
        <Text style={s.sub}>{item.symbol}</Text>
        <Text numberOfLines={1} style={s.small}>{item.name}</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={s.sub}>{quote ? priceText(quote.price, item.currency) : '—'}</Text>
        {quote?.previous != null && <Delta n={quote.price - quote.previous} currency={item.currency} />}
      </View>
    </View>
    <QuoteLabel item={item} quote={quote} />
    </Pressable>
    {holding && <PersonalAmounts label={item.symbol + ' position'}><Pressable accessibilityRole="button" onPress={() => onOpen(item)}><Text style={s.small}>
      {item.position?.shares} shares · {value === undefined ? 'valuation unavailable' : priceText(value) + ' value'}
    </Text></Pressable></PersonalAmounts>}
  </View>;
});

const positionKey = (row: { item: Instrument }) => row.item.symbol;

export const Positions = memo(function Positions({
  items,
  quotes: incomingQuotes,
  holding,
  onAdd,
  onOpen,
  notice,
  onRefresh,
  active = true,
  privateMode = false,
  initialPage,
  onPageChange,
}: {
  items: Instrument[];
  quotes: Record<string, Quote>;
  holding: boolean;
  notice?: string;
  onRefresh?: () => void;
  onAdd: () => void;
  onOpen: (i: Instrument) => void;
} & PortfolioCardPreferences) {
  const { s, color } = useAppTheme();
  const [showActivity, setShowActivity] = useState(false);
  const { height } = useWindowDimensions();
  // Revealing a prepared list takes priority over recalculating it with an incoming
  // quote batch. All valuations and row labels use the same map until it commits.
  const deferred = useDeferredValue(incomingQuotes);
  const quotes = useMemo(() => listedQuotes(items, deferred), [items, deferred]);
  const [fullList, setFullList] = useState(active);
  const expandList = useCallback(() => setFullList(true), []);
  useEffect(() => {
    if (!active || fullList) return;
    // A prepared screen keeps its existing cells for the reveal frame. A scroll
    // can expand the list immediately, including during the deferred update.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => startTransition(expandList));
    });
    return () => cancelAnimationFrame(frame);
  }, [active, fullList, expandList]);
  const [showOvernight, setShowOvernight] = useState(false);
  const openOvernight = useCallback(() => setShowOvernight(true), []);
  const closeOvernight = useCallback(() => setShowOvernight(false), []);
  useLayoutEffect(() => { if (!active) closeOvernight(); }, [active, closeOvernight]);
  const [sessionTime, setSessionTime] = useState(Date.now);
  useEffect(() => {
    if (!holding || !active) return;
    const tick = () => {
      const now = Date.now();
      setSessionTime(previous => Math.floor(previous / 60000) === Math.floor(now / 60000) ? previous : now);
    };
    tick();
    const timer = setInterval(tick, 60000);
    return () => clearInterval(timer);
  }, [holding, active]);
  const portfolio = useMemo(() => holding ? portfolioSummary(items, quotes, sessionTime) : null, [holding, items, quotes, sessionTime]);
  const rows = useMemo(() => portfolio?.holdings ?? items.filter(item => item.watched).map(item => ({ item, amounts: null })),
    [portfolio, items]);
  const renderPosition = useCallback(({ item: { item, amounts } }: { item: (typeof rows)[number] }) => (
    <View style={{ paddingTop: s.body.gap }}>
      <PositionRow item={item} quote={quotes[item.symbol]} holding={holding} value={amounts?.value.toNumber()} onOpen={onOpen} />
    </View>
  ), [quotes, holding, onOpen, s]);
  const cards = useMemo(() => portfolio && <>
    <PortfolioCards portfolio={portfolio} onOpen={onOpen} onOpenOvernight={openOvernight}
      active={active} privateMode={privateMode} initialPage={initialPage} onPageChange={onPageChange} />
    <PortfolioHistoryCard privateMode={privateMode} active={active} now={sessionTime} />
  </>, [portfolio, onOpen, openOvernight, active, privateMode, initialPage, onPageChange, sessionTime]);
  const header = useMemo(() => (
    <View style={{ gap: s.body.gap }}>
      <Text style={s.title}>{holding ? 'Portfolio' : 'Watchlist'}</Text>
      {!!notice && <Text style={s.small} accessibilityLiveRegion="polite">{notice}</Text>}
      {cards}
      <View style={s.between}>
        <Text style={s.sub}>{holding ? 'Holdings' : 'Watched stocks'} · {rows.length}</Text>
        <Button secondary label={holding ? 'Add holding' : 'Add stock'} onPress={onAdd} />
      </View>
      {!rows.length && <Card>
        <Text style={s.text}>{holding ? 'Enter your shares and average purchase price.' : 'Add a listing to follow its price and news.'}</Text>
      </Card>}
      {holding && <Pressable accessibilityRole="button" onPress={() => setShowActivity(true)} style={{ alignSelf: 'flex-start', paddingVertical: 8 }}>
        <Text style={s.link}>Position activity</Text></Pressable>}
    </View>
  ), [s, holding, notice, cards, rows.length, onAdd]);
  // Prepare only the screenful that a user can see on first navigation. Once opened,
  // keep the full list, including while a stock detail is covering a scrolled list.
  const firstRows = Math.max(3, Math.ceil((height - (holding ? 300 : 80)) / 110));
  const listRows = useMemo(() => fullList || rows.length <= firstRows ? rows : rows.slice(0, firstRows), [fullList, rows, firstRows]);
  const list = useMemo(() => <FlatList style={s.page} data={listRows} renderItem={renderPosition} keyExtractor={positionKey}
    keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: s.body.padding, paddingBottom: s.body.paddingBottom }}
    ListHeaderComponent={header} initialNumToRender={firstRows} maxToRenderPerBatch={4} windowSize={5}
    onScrollBeginDrag={expandList} removeClippedSubviews={false} refreshControl={onRefresh &&
      <RefreshControl refreshing={false} onRefresh={onRefresh} tintColor={color.green} />} />,
  [s, listRows, renderPosition, header, firstRows, expandList, onRefresh, color.green]);
  return (
    <>
      {list}
      {showActivity && active && <PositionActivitySheet onClose={() => setShowActivity(false)} />}
      {portfolio && active && showOvernight && <OvernightBreakdown overnight={portfolio.overnight}
        privateMode={privateMode} onClose={closeOvernight} />}
    </>
  );
});
export const Headline = memo(function Headline({ story, onDiscuss, expanded = false }: { story: Story; onDiscuss?: (story: Story) => void; expanded?: boolean }) {
  const { s } = useAppTheme();
  const open = () => Linking.openURL(story.url).then(() => markPageRead(story)).catch(() => {});
  const contents = <>
    <Text style={[s.text, { fontWeight: '600' }]}>{story.title}</Text>
    {!!story.summary && <Text numberOfLines={expanded ? undefined : 3} style={s.small}>{story.summary}</Text>}
    <Text style={s.small}>{story.publisher} · {labelTime(story.published)}{story.translated ? ' · Translated' : ''}
      {story.access ? ' · ' + story.access : ''}{expanded ? '' : ' ↗'}</Text>
  </>;
  return (
    <View>
      {expanded ? <View style={{ gap: 4, paddingVertical: 8 }}>{contents}</View> :
        <Pressable accessibilityRole="link" onPress={open} style={{ gap: 4, paddingVertical: 8 }}>{contents}</Pressable>}
      <View style={s.row}>
        {expanded && <Pressable accessibilityRole="link" accessibilityLabel={'Open ' + story.title} onPress={open}
          style={{ paddingVertical: 8 }}><Text style={s.link}>Open source ↗</Text></Pressable>}
        {onDiscuss && <Pressable accessibilityRole="button" accessibilityLabel={'Discuss ' + story.title}
          onPress={() => { markPageRead(story); onDiscuss(story); }} style={{ paddingVertical: 8 }}><Text style={s.link}>Discuss in Chat</Text></Pressable>}
      </View>
    </View>
  );
});
export const BriefVisibility = createContext(true);

function SinceCheckedCard({ privateMode, items, snapshot, onDiscuss }: {
  privateMode: boolean; items: Instrument[]; snapshot: Snapshot; onDiscuss?: (s: Story) => void;
}) {
  const { s } = useAppTheme();
  const active = useContext(BriefVisibility);
  const visit = useBriefVisit(active, items, snapshot.quotes);
  const [revealed, setRevealed] = useState(false);
  useLayoutEffect(() => { if (!visit.viewing || !privateMode) setRevealed(false); }, [visit.viewing, privateMode]);
  const move = useMemo(() => visit.previous && largestMove(visit.previous, visit.marks), [visit.previous, visit.marks]);
  const brief = snapshot.history[0];
  const unread = useMemo(() => visit.viewing && visit.read && nextUnread(brief, items, visit.read, Date.now(), visit.previous?.viewedAt),
    [visit.viewing, visit.read, brief, items, visit.previous]);
  const largest = move?.largest;
  return <Card>
    <Text style={s.sub}>Since you last checked</Text>
    {visit.unavailable ? <Text style={s.small}>Couldn’t access your last visit.</Text> :
      visit.previous === undefined ? <Text style={s.small}>Loading your last visit…</Text> :
      !visit.previous ? <Text style={s.small}>Your next visit will show which holding moved the most.</Text> :
      largest ? <View style={{ gap: 2 }}>
        <Text style={s.small}>Largest holding move since {labelTime(visit.previous.viewedAt)}</Text>
        {privateMode && !(revealed && visit.viewing) ?
          <Pressable accessibilityRole="button" accessibilityLabel={'Reveal ' + largest.symbol + ' change'}
            onPress={() => setRevealed(true)} style={{ paddingVertical: 5 }}>
            <Text style={s.link}>{largest.symbol} · Tap to reveal</Text>
          </Pressable> :
          <Text style={s.text}>{largest.symbol} · {(largest.dollars.gt(0) ? '+' : '') + priceText(largest.dollars)} ({largest.percent > 0 ? '+' : ''}{largest.percent.toFixed(2)}%)</Text>}
      </View> : <Text style={s.small}>{move?.comparable ? 'No price change in comparable holdings.' :
        'Waiting for prices on holdings present at both checks.'}</Text>}
    {unread ? <View><Text style={s.label}>UNREAD · {unread.symbol}</Text><Headline story={unread} onDiscuss={onDiscuss} /></View> :
      !!visit.read && <Text style={s.small}>No unread headline from the last 48 hours.</Text>}
  </Card>;
}

export const BriefView = memo(function BriefView({
  eventSettings, eventKey = '',
  snapshot,
  items,
  onAddHolding,
  hasAi,
  onDiscuss,
  notice,
  onRefresh,
}: {
  snapshot: Snapshot;
  eventSettings?: import('../lib/domain').Settings;
  eventKey?: string;
  items: Instrument[];
  onAddHolding?: () => void;
  hasAi: boolean;
  onDiscuss?: (story: Story) => void;
  notice?: string;
  onRefresh?: () => void;
}) {
  const { s } = useAppTheme();
  const b = snapshot.history[0];
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const tracked = useMemo(() => briefListings(items, snapshot.quotes), [items, snapshot.quotes]);
  const deltas = useMemo(() => tracked
    .flatMap((i) => {
      const q = snapshot.quotes[i.symbol];
      return q && q.previous !== null
        ? [{ symbol: i.symbol, change: (q.price / q.previous - 1) * 100, q }]
        : [];
    })
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change)), [tracked, snapshot.quotes]);
  const weekend = [0, 6].includes(new Date().getDay());
  const weekly = weekend ? weekInReview(snapshot.history) : [];
  // A price update only affects the news list if it changes the order of the tickers.
  const order = ['Market', ...tracked.map(i => i.symbol)].join('\n');
  const sections = useMemo(() => order.split('\n'), [order]);
  const rows = useMemo(() => b ? briefSections(b, sections) : [], [b, sections]);
  const insights = useMemo(() => {
    if (!b) return [];
    const sectionRank = new Map(sections.map((symbol, i) => [symbol, i]));
    return watchInsights(b).sort((a, b) =>
      (sectionRank.get(a.article.symbol) ?? Infinity) - (sectionRank.get(b.article.symbol) ?? Infinity));
  }, [b, sections]);
  const header = (
    <View style={{ gap: s.body.gap }}>
      <Text style={s.title}>Daily brief</Text>
      {!hasAi && onAddHolding && !items.some(i => i.position) && <Card>
        <Text style={s.sub}>Explore the brief</Text>
        <Text style={s.small}>Read publisher headlines for the market and your watchlist. No API key required.</Text>
        <Button label="Add a holding" onPress={onAddHolding} />
      </Card>}
      <SinceCheckedCard privateMode={!!eventSettings?.privateMode} items={items} snapshot={snapshot} onDiscuss={onDiscuss} />
      {!!notice && <Text style={s.small} accessibilityLiveRegion="polite">{notice}</Text>}
      {!!deltas.length && (
        <Card>
          <Text style={s.label}>MARKET SIGNAL · TRACKED LISTINGS</Text>
          <Text style={s.sub}>
            {deltas.filter((d) => d.change > 0).length} higher · {deltas.filter((d) => d.change < 0).length}{' '}
            lower
          </Text>
          {deltas.slice(0, 2).map((d) => (
            <Text key={d.symbol} style={s.text}>
              {d.symbol} {d.change >= 0 ? '+' : ''}
              {d.change.toFixed(2)}% vs. previous close{' '}
              <Text style={s.small}>
                · {d.q.daily ? new Date(d.q.at).toISOString().slice(0, 10) : labelTime(d.q.at)}
              </Text>
            </Text>
          ))}
        </Card>
      )}
      {eventSettings && <CompanyEvents items={items} settings={eventSettings} apiKey={eventKey}/>}
      {!b && (
        <Card>
          <Text style={s.sub}>Daily brief</Text>
          <Text style={s.small}>Verified headlines appear here after the first successful refresh.</Text>
        </Card>
      )}
      {b && (
        <>
          <Text style={s.small}>
            {b.savedPreview ? 'Saved coverage' : b.partial ? 'Partial update' : 'Updated'} {labelTime(b.checked)} · {b.curated ? 'Selected by AI' : 'Publisher feed'}
          </Text>
          {!!insights?.length && (
            <Card>
              <Text style={s.sub}>What to watch</Text>
              {insights.map((x) => (
                <View key={x.topic} style={{ gap: 3 }}>
                  <Text style={s.label}>{x.topic}</Text>
                  <Headline story={x.article} onDiscuss={onDiscuss} />
                  <Text style={s.small}>{x.followUp}</Text>
                </View>
              ))}
            </Card>
          )}
        </>
      )}
    </View>
  );
  const footer = weekend ? <View style={{ gap: s.body.gap, paddingTop: s.body.gap }}>
      <Card>
          <Text style={s.sub}>Week in review</Text>
          <Text style={s.small}>
            {weekly.length
              ? 'Saved sessions · ' + weekly.map((w) => w.day).join(', ')
              : 'No weekday briefs saved this week.'}
          </Text>
          {weekly
            .flatMap((w) => w.stories.slice(0, 1))
            .filter((a, i, arr) => arr.findIndex((z) => z.url === a.url) === i)
            .map((st) => (
              <Headline key={st.url} story={st} onDiscuss={onDiscuss} />
            ))}
      </Card>
    </View> : null;
  const renderSection = useCallback(({ item: { symbol, preview, more, coveredAbove } }: { item: (typeof rows)[number] }) => {
      const key = (b.newsMode ?? 'strict') + '-' + symbol;
      const display = expanded[key] ? [...preview, ...more].sort((a, z) => z.published - a.published) : preview;
      return <View style={{ paddingTop: s.body.gap }}><Card>
        <Text style={s.sub}>{symbol === 'Market' ? 'Market briefing' : symbol}</Text>
        {b.coverage[symbol] === 'Lookup unavailable' && <Text style={s.small}>Refresh unavailable</Text>}
        {display.length ? display.map((story) => <Headline key={story.url} story={story} onDiscuss={onDiscuss} />) :
          <Text style={s.small}>{coveredAbove ? 'Covered above' : b.coverage[symbol] || 'Awaiting refresh'}</Text>}
        {more.length > 0 && <Pressable accessibilityRole="button" accessibilityState={{ expanded: !!expanded[key] }}
          accessibilityLabel={(expanded[key] ? 'Show fewer headlines for ' : 'Show more headlines for ') + symbol}
          onPress={() => setExpanded((old) => ({ ...old, [key]: !old[key] }))}
          style={{ alignSelf: 'flex-start', paddingVertical: 8 }}>
          <Text style={s.link}>{expanded[key] ? 'Show fewer' : 'Show ' + more.length + ' more'}</Text>
        </Pressable>}
      </Card></View>;
    }, [b, expanded, onDiscuss, s]);
  return <FlatList data={rows} keyExtractor={sectionKey} keyboardShouldPersistTaps="handled"
    contentContainerStyle={{ padding: s.body.padding, paddingBottom: s.body.paddingBottom }}
    initialNumToRender={2} maxToRenderPerBatch={3} windowSize={5}
    onRefresh={onRefresh} refreshing={false} ListHeaderComponent={header} ListFooterComponent={footer} renderItem={renderSection} />;
});

const sectionKey = (row: { symbol: string }) => row.symbol;
