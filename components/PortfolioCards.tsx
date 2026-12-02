import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { priceText, type Instrument, type PortfolioPage } from '../lib/domain';
import type { Portfolio } from '../lib/portfolio';
import { HeatmapKey, HoldingsHeatmap, useHeatmapLayout } from './HoldingsHeatmap';
import { themedStyles, useAppTheme } from './ui';
import { holdingsHeatmap, overnightDateLabel } from '../lib/portfolio';

const pages = ['Value', 'Heatmap'];
const HeatmapContents = memo(function HeatmapContents({ portfolio, width, onOpen }: {
  portfolio: Portfolio; width: number; onOpen: (item: Instrument) => void;
}) {
  const { tiles, day, period } = useMemo(() => holdingsHeatmap(portfolio), [portfolio]);
  const { mode } = useAppTheme();
  const styles = cardStyles[mode];
  const map = useHeatmapLayout(tiles, width);
  const label = useMemo(() => day && overnightDateLabel(day), [day]);
  const changeLabel = period === 'Overnight' ? 'Overnight change vs close' :
    period === 'Session' ? 'Day & overnight change vs close' : 'Day change vs close';
  return <>
    <Text style={styles.heading}>Holdings heatmap</Text>
    {tiles.length ? <>
      <Text style={styles.caption}>{label ? label + ' · ' : ''}{changeLabel} · Size by value</Text>
      <HoldingsHeatmap {...map} width={width} onOpen={onOpen} />
      <HeatmapKey cells={map.cells} onOpen={onOpen} />
      {tiles.some(t => t.change === null) && <Text style={styles.caption}>—  Change unavailable</Text>}
      {tiles.length < portfolio.holdings.length && <Text style={styles.caption}>{tiles.length} of {portfolio.holdings.length} holdings priced</Text>}
    </> : <Text style={styles.caption}>
      {portfolio.holdings.length ? 'Waiting for the first verified price.' : 'Your priced holdings will appear here.'}
    </Text>}
  </>;
});

export type PortfolioCardPreferences = {
  privateMode?: boolean;
  active?: boolean;
  initialPage?: PortfolioPage;
  onPageChange?: (page: PortfolioPage) => void;
};
export const PortfolioCards = memo(function PortfolioCards({ portfolio, onOpen, onOpenOvernight, active = true, privateMode = false, initialPage = 'value', onPageChange }:
  { portfolio: Portfolio; onOpenOvernight: () => void; onOpen: (item: Instrument) => void } & PortfolioCardPreferences) {
  const { holdings, tiles, total, gain, overnight } = portfolio;
  const { s, color, mode } = useAppTheme();
  const styles = cardStyles[mode];
  const [revealed, setRevealed] = useState(false);
  const masked = privateMode && !(active && revealed);
  useLayoutEffect(() => {
    if (!active || !privateMode) setRevealed(false);
  }, [active, privateMode]);
  useEffect(() => {
    if (!privateMode) return;
    const hide = () => setRevealed(false);
    const changes = AppState.addEventListener('change', (state) => { if (state !== 'active') hide(); });
    // Opening a native Modal gives its dialog the activity's window focus.
    // Mask the card on focus loss; leaving the app also dismisses the breakdown.
    const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', () => setRevealed(false)) : null;
    return () => { changes.remove(); blur?.remove(); };
  }, [privateMode]);
  const nightDate = useMemo(() => overnightDateLabel(overnight.day), [overnight.day]);
  const window = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const width = measuredWidth || Math.max(1, window.width - 2 * s.body.padding);
  const [page, setPage] = useState(() => initialPage === 'heatmap' ? 1 : 0);
  const [prepared, prepare] = useState(page === 1);
  const [swiping, setSwiping] = useState(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const selected = useRef(page);
  const aligning = useRef(true);
  const pager = useRef<ScrollView>(null);
  useLayoutEffect(() => {
    aligning.current = true;
    pager.current?.scrollTo({ x: selected.current * width, animated: false });
  }, [width]);
  function select(index: number) {
    if (index === 1) prepare(true);
    if (selected.current !== index) onPageChange?.(index === 0 ? 'value' : 'heatmap');
    selected.current = index;
    setPage(index);
    setSwiping(false);
  }
  const compact = page === 0 && !swiping;
  function settle(event: NativeSyntheticEvent<NativeScrollEvent>) {
    if (aligning.current) return;
    const x = event.nativeEvent.contentOffset.x;
    const index = Math.min(1, Math.max(0, Math.round(x / width)));
    if (Math.abs(x - index * width) <= 1) select(index);
  }
  const usable = Math.max(1, width - 32);
  const totalText = masked ? '••••••' : tiles.length || !holdings.length ? priceText(total) : '—';
  const gainText = masked ? '' : tiles.length ? priceText(gain) + ' unrealized gain/loss' :
    holdings.length ? 'Waiting for holding prices' : 'Add a holding to track its value';
  const headline = <>
    <View style={styles.headLine}>
      <Text style={styles.eyebrow}>PORTFOLIO VALUE · USD</Text>
      {privateMode && <Text style={styles.nightCoverage}>{masked ? 'Tap to reveal' : 'Tap to hide'}</Text>}
    </View>
    <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.total, masked && styles.hiddenAmount]}>{totalText}</Text>
    <Text style={styles.caption}>{masked ? <><Text style={styles.hiddenAmount}>••••</Text> unrealized gain/loss</> : gainText}
      {tiles.length < holdings.length ? ' · ' + tiles.length + '/' + holdings.length + ' priced' : ''}</Text>
  </>;
  const overnightAmounts = <View style={styles.nightLine}>
    <Text style={styles.nightValue}>{overnight.label} · {masked ? <Text style={styles.hiddenAmount}>••••••</Text> : overnight.value ? priceText(overnight.value) : '—'}</Text>
    <Text style={[styles.caption, !masked && overnight.gain &&
      { color: overnight.gain.gt(0) ? '#A5E6BF' : overnight.gain.lt(0) ? '#FFB6AB' : '#C3D6CC' }]}>
      {masked ? <><Text style={styles.hiddenAmount}>••••</Text> vs close</> : overnight.gain ? (overnight.gain.gt(0) ? '+' : '') + priceText(overnight.gain) +
        (overnight.olderCloseSymbols.length ? ' vs last known close' : ' vs close') : 'Change unavailable'}
    </Text>
  </View>;
  return (
    <View onLayout={(event) => {
      if (event.nativeEvent.layout.width > 0) setMeasuredWidth(event.nativeEvent.layout.width);
    }} style={{ gap: 2 }}>
      <View style={{ overflow: 'hidden', borderRadius: 18 }}>
        <ScrollView
          horizontal pagingEnabled nestedScrollEnabled
          ref={pager} showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ alignItems: 'flex-start' }}
          removeClippedSubviews={false}
          onTouchStart={(event) => {
            // Start laying out the offscreen tiles at touch-down, before a swipe.
            // A remembered heatmap mounts in full on the initial render.
            prepare(true);
            if (Platform.OS === 'web') {
              aligning.current = false;
              touchStart.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
            }
          }}
          onContentSizeChange={() => {
            if (aligning.current && selected.current === 1) pager.current?.scrollTo({ x: width, animated: false });
          }}
          onScrollBeginDrag={() => { aligning.current = false; setSwiping(true); }}
          onMomentumScrollEnd={settle}
          onScrollEndDrag={settle}
          {...(Platform.OS === 'web' ? {
            onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
              if (aligning.current) return;
              const x = event.nativeEvent.contentOffset.x;
              if (x > 1 && x < width - 1) setSwiping(true);
              else settle(event);
            },
            scrollEventThrottle: 64,
            onPointerDown: () => { aligning.current = false; },
            onWheel: () => { aligning.current = false; },
            onTouchMove: compact ? (event) => {
              if (!touchStart.current) return;
              const dx = touchStart.current.x - event.nativeEvent.pageX;
              if (dx > 5 && dx > Math.abs(touchStart.current.y - event.nativeEvent.pageY)) setSwiping(true);
            } : undefined,
          } : {})}
        >
          <View testID="portfolio-value" style={[styles.value, { width }]}
            importantForAccessibility={page === 0 ? 'auto' : 'no-hide-descendants'} aria-hidden={page !== 0}>
            {privateMode ? <Pressable accessibilityRole="button"
              accessibilityLabel={masked ? 'Reveal portfolio totals' : totalText + ', ' + gainText + '. Hide portfolio totals'}
              onPress={() => setRevealed(masked)} style={styles.headline}>{headline}</Pressable> : headline}
            {!!holdings.length && <View style={styles.overnight} testID="overnight-value">
              {masked && <Pressable accessibilityRole="button" accessibilityLabel={'Reveal ' + overnight.label.toLowerCase() + ' totals'}
                onPress={() => setRevealed(true)}>{overnightAmounts}</Pressable>}
              <Pressable accessibilityRole="button" accessibilityLabel={'See ' + overnight.label.toLowerCase() + ' value by holding'}
                onPress={() => { setRevealed(false); onOpenOvernight(); }} style={[styles.disclosure, masked && styles.maskedDisclosure]}>
                {!masked && overnightAmounts}
                <Text style={styles.nightCoverage}>{nightDate}{overnight.coverage && ' · ' + overnight.coverage} ›</Text>
                {!!overnight.missingSymbols.length && <Text style={styles.nightCoverage}>
                  Awaiting a price for {overnight.missingSymbols.join(', ')}
                </Text>}
              </Pressable>
            </View>}
          </View>
          <View style={{ width }}>
            <View testID="portfolio-heatmap" style={[styles.chart, { width }, compact && styles.parkedChart]}
              importantForAccessibility={page === 1 ? 'auto' : 'no-hide-descendants'} aria-hidden={page !== 1}>
              {(prepared || !compact) && <HeatmapContents portfolio={portfolio} width={usable} onOpen={onOpen} />}
            </View>
          </View>
        </ScrollView>
      </View>
      <View style={styles.navigation}>
        {pages.map((label, index) => (
          <Pressable key={label} accessibilityRole="tab" aria-selected={page === index}
            onPress={() => {
              aligning.current = true;
              select(index);
              pager.current?.scrollTo({ x: index * width, animated: false });
            }}
            style={styles.tab}>
            <View style={[styles.mark, page === index && styles.activeMark]} />
            <Text style={[styles.tabLabel, page === index && { color: color.green }]}>{label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
});

const cardStyles = themedStyles(({ s, color }) => StyleSheet.create({
  hiddenAmount: { color: 'rgba(223,240,230,0.10)', textShadowColor: '#D7E9DF', textShadowRadius: 7,
    textShadowOffset: { width: 0, height: 0 }, letterSpacing: 1 },
  headLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 8 },
  headline: { gap: 7 },
  value: { backgroundColor: '#182D28', padding: 20, gap: 7, justifyContent: 'center', minHeight: 138, borderRadius: 18 },
  chart: { backgroundColor: '#172B26', padding: 16, gap: 6, minHeight: 138, borderRadius: 18 },
  // The offscreen chart stays laid out at full size. It occupies vertical space
  // only during horizontal paging and while selected, without resizing per frame.
  parkedChart: { position: 'absolute', top: 0, left: 0 },
  eyebrow: { ...s.label, color: '#B9D6C7' },
  total: { color: '#FFFFFF', fontSize: 38, fontWeight: '700', letterSpacing: -1.2, fontVariant: ['tabular-nums'] },
  caption: { color: '#C3D6CC', fontSize: 13, lineHeight: 18 },
  overnight: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#47635A', marginTop: 4, paddingTop: 10, gap: 3 },
  disclosure: { gap: 3 },
  maskedDisclosure: { minHeight: 34, justifyContent: 'center' },
  nightLine: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, alignItems: 'baseline' },
  nightValue: { color: '#EBF5F0', fontSize: 16, lineHeight: 22, fontWeight: '600', fontVariant: ['tabular-nums'] },
  nightCoverage: { color: '#B5C9BF', fontSize: 12, lineHeight: 16 },
  heading: { color: '#FFFFFF', fontSize: 21, fontWeight: '700', letterSpacing: -0.4 },
  navigation: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  tab: { flexDirection: 'row', gap: 6, minHeight: 44, paddingHorizontal: 8, alignItems: 'center' },
  tabLabel: { color: color.muted, fontWeight: '600', fontSize: 13 },
  mark: { height: 5, width: 5, borderRadius: 3, backgroundColor: '#A6B6AE' },
  activeMark: { width: 16, backgroundColor: color.green },
}));
