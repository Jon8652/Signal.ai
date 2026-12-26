import { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { benchmarkComparison, benchmarkSource, loadBenchmark } from '../lib/portfolioBenchmark';
import type { HistoryPoint } from '../lib/portfolioHistory';
import { Button, useAppTheme } from './ui';

export function PortfolioBenchmark({ points, closes, setCloses }: { points: HistoryPoint[];
  closes?: Record<string, number>; setCloses: (data?: Record<string, number>) => void }) {
  const { s } = useAppTheme();
  const [busy, working] = useState(false), [error, setError] = useState('');
  const first = points[0], last = points.at(-1);
  if (!first || !last || first.day === last.day) return null;
  async function compare() {
    working(true); setError('');
    try { setCloses(await loadBenchmark(first.day, last!.day, AsyncStorage)); }
    catch { setError('Couldn’t get S&P 500 closing prices.'); }
    finally { working(false); }
  }
  const result = closes && benchmarkComparison(points, closes);
  const pct = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  return <View style={{ gap: 5 }}>
    {!closes && <Button secondary disabled={busy} label={busy ? 'Getting S&P 500 closes…' : 'Compare with S&P 500'} onPress={compare} />}
    {!!error && <Text style={s.small}>{error}</Text>}
    {closes && <Button secondary label="Back to full period" onPress={() => setCloses()} />}
    {closes && (result ? <>
      <Text style={s.label}>Price returns · {result.first} – {result.last}</Text>
      <Text style={s.text}>Portfolio {pct(result.portfolio)}  ·  S&amp;P 500 {pct(result.benchmark)}</Text>
      <Text style={s.small}>The index uses completed US closes. Your portfolio uses observations on those dates, which can be earlier or include stale quotes. Both exclude dividends.</Text>
      <Pressable accessibilityRole="link" onPress={() => Linking.openURL(benchmarkSource).catch(() => setError('Couldn’t open the price history.'))}><Text style={s.link}>S&amp;P 500 price history ↗</Text></Pressable>
    </> : <Text style={s.small}>This range needs two portfolio observations on dates with verified S&amp;P 500 closes.</Text>)}
  </View>;
}
