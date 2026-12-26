import { memo, useEffect, useMemo, useState } from 'react';
import { AppState, Platform, Pressable, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { emptyHistory, historyRanges, historyWindow, type HistoryRange } from '../lib/portfolioHistory';
import { priceText } from '../lib/domain';
import { loadPerformanceHistory, subscribePerformance } from '../lib/storage';
import { Card, useAppTheme } from './ui';
import { chartPeriod } from '../lib/portfolioBenchmark';
import { PortfolioBenchmark } from './PortfolioBenchmark';

export const PortfolioHistoryCard = memo(function PortfolioHistoryCard({ privateMode, active, now }: {
  privateMode: boolean; active: boolean; now: number;
}) {
  const { s, color } = useAppTheme();
  const [expanded, expand] = useState(false), [range, setRange] = useState<HistoryRange>('1M');
  const [measure, setMeasure] = useState<'Return' | 'Value'>('Return'), [history, setHistory] = useState(emptyHistory);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!privateMode) return;
    if (!active) expand(false);
    const hide = () => expand(false);
    const change = AppState.addEventListener('change', state => { if (state !== 'active') hide(); });
    const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', hide) : null;
    return () => { change.remove(); blur?.remove(); };
  }, [privateMode, active]);
  useEffect(() => {
    if (!expanded || !active) return;
    let current = true, updated = false;
    const remove = subscribePerformance(value => { updated = true; setError(false); setHistory(value); });
    void loadPerformanceHistory().then(value => { if (current && !updated) { setHistory(value); setError(false); } },
      () => { if (current && !updated) setError(true); });
    return () => { current = false; remove(); };
  }, [expanded, active]);
  const [comparison, setComparison] = useState<{ scope: string; data: Record<string, number> }>();
  const period = useMemo(() => expanded ? historyWindow(history.points, range, now) : [], [expanded, history.points, range, now]);
  const scope = range + period[0]?.day + period.at(-1)?.day;
  const closes = measure === 'Return' && comparison?.scope === scope ? comparison.data : undefined;
  const { visible: window, comparing, fullStart, fullReturn, beforeClose, baseIndex, baseGain } =
    useMemo(() => chartPeriod(history.points, period, closes), [history.points, period, closes]);
  const first = window[0], latest = window.at(-1);
  const pct = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  const format = (n: number) => measure === 'Return' ? pct(n) : priceText(n);
  const { count, low, high, end, path, dots } = useMemo(() => {
    const series = window.map(p => measure === 'Value' ? p.value : 100 * (p.index / baseIndex - 1));
    const numbers = series.filter((n): n is number => n !== null);
    const low = Math.min(...numbers), high = Math.max(...numbers);
    const start = first ? Date.parse(first.day) : 0;
    const duration = latest ? Date.parse(latest.day) - start : 0;
    let path = '', startSegment = true;
    const dots: { x: number; y: number }[] = [];
    series.forEach((n, i) => {
      if (n === null) { startSegment = true; return; }
      const x = 3 + (duration ? (Date.parse(window[i].day) - start) / duration : 0) * 294;
      const y = 6 + (high === low ? 0.5 : (high - n) / (high - low)) * 58;
      path += (startSegment ? 'M' : 'L') + x + ' ' + y + ' ';
      if (startSegment || series[i + 1] == null) dots.push({ x, y });
      startSegment = false;
    });
    return { count: numbers.length, low, high, end: series.at(-1), path, dots };
  }, [window, first, latest, measure, baseIndex]);
  function options<T extends string>(choices: readonly T[], selected: T, select: (v: T) => void) {
    return <View style={s.row}>{choices.map(v => <Pressable key={v} onPress={() => select(v)} accessibilityRole="button"
      accessibilityState={{ selected: selected === v }} style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 7,
        backgroundColor: v === selected ? color.mint : color.card }}><Text style={[s.link, { color: v === selected ? color.green : color.muted }]}>{v}</Text></Pressable>)}</View>;
  }
  return <Card>
    <Pressable onPress={() => expand(!expanded)} accessibilityRole="button" accessibilityState={{ expanded }} style={s.between}>
      <Text style={s.sub}>Performance history</Text><Text style={s.link}>{expanded ? 'Hide' : 'Show'}</Text>
    </Pressable>
    {expanded && (active || !privateMode) && <>
      {options(historyRanges, range, setRange)}
      {options(['Return', 'Value'] as const, measure, setMeasure)}
      {error ? <Text style={s.small}>Couldn’t load performance history.</Text> : !latest ? <Text style={s.small}>No priced observations in this period.</Text>
        : <>
          <Text style={s.sub}>{end == null ? 'Value unavailable' : format(end)}</Text>
          {measure === 'Return' && <>
            <Text style={s.label}>{comparing ? 'Comparison from ' + first.day : 'Full period from ' + (fullStart ?? 'first tracked price')}</Text>
            <Text style={s.small}>{priceText(latest.gain - baseGain)} tracked price gain/loss</Text>
          </>}
          {count > 0 && <Svg height={70} width="100%" viewBox="0 0 300 70" preserveAspectRatio="none" accessible={false}>
            <Path d={path} stroke={color.green} strokeWidth={2} fill="none" />
            {dots.map(({ x, y }) => <Circle key={x} cx={x} cy={y} r={2} fill={color.green} />)}
          </Svg>}
          <View style={s.between}><Text style={s.small}>{first.day}</Text>{latest.day !== first.day && <Text style={s.small}>{latest.day}</Text>}</View>
          {count > 1 && <Text style={s.small}>Low {format(low)} · High {format(high)}</Text>}
          {!!beforeClose.length && <Text style={s.small}>Observed before the US close · {beforeClose.slice(0, 3).join(', ')}
            {beforeClose.length > 3 ? ' and ' + (beforeClose.length - 3) + ' more' : ''}</Text>}
          {comparing && fullReturn !== undefined && <Text style={s.small}>Full period · {fullStart ?? 'First tracked price'} to {period.at(-1)?.day} · {pct(fullReturn)}</Text>}
          {latest.value === null && <Text style={s.small}>Some holdings are awaiting their first price.</Text>}
        </>}
      <Text style={s.small}>{comparing ? 'Chart and comparison start at the first shared observation.' : 'The full return includes the move from the prior tracked price when available.'} Returns exclude deposits, withdrawals and dividends.</Text>
      {measure === 'Return' && <PortfolioBenchmark key={scope} points={period} closes={closes}
        setCloses={data => setComparison(data ? { scope, data } : undefined)} />}
    </>}
  </Card>;
});
