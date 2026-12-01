import { memo, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import type { Instrument, Settings } from '../lib/domain';
import { dateLabel } from '../lib/eventDates';
import { summarizeEvent } from '../lib/eventService';
import { eventScope, inWindow, latestEarnings, type CompanyEvent } from '../lib/issuerEvents';
import { useIssuerCalendar, useIssuerRecord } from '../hooks/useIssuerCalendar';
import { metrics, type ResultsSummary } from '../lib/resultEvidence';
import { Button, Card, errorText, useAppTheme } from './ui';

function EventRow({ event, item, settings, apiKey }: { event: CompanyEvent; item: Instrument; settings: Settings; apiKey: string }) {
  const { s } = useAppTheme();
  const [summary, setSummary] = useState<ResultsSummary>(), [busy, working] = useState(false), [error, say] = useState('');
  async function summarize() {
    working(true); say('');
    try { setSummary(await summarizeEvent(event, item.symbol, settings, apiKey)); } catch (e) { say(errorText(e)); }
    finally { working(false); }
  }
  return <View style={{ gap: 4 }}>
    <Text style={s.label}>{item.symbol} · {dateLabel(event)}</Text>
    <Text style={s.text}>{event.title}</Text>
    <Pressable accessibilityRole="link" style={{ paddingVertical: 5 }} onPress={() => Linking.openURL(summary?.source || event.url).catch(() => say('Could not open source.'))}>
      <Text style={s.link}>{event.source} ↗</Text>
    </Pressable>
    {event.kind === 'reported' && !summary && !!apiKey && !!settings.model &&
      <Pressable disabled={busy} accessibilityRole="button" style={{ paddingVertical: 6 }} onPress={summarize}>
        <Text style={s.link}>{busy ? 'Reading original release…' : 'Summarize with Qwen'}</Text>
      </Pressable>}
    {summary && metrics.map(field => <Text key={field} style={s.small}><Text style={{ fontWeight: '700' }}>{field[0].toUpperCase() + field.slice(1)}  </Text>{summary[field] || 'Not found in the release excerpt.'}</Text>)}
    {!!error && <Text accessibilityLiveRegion="polite" style={s.small}>{error}</Text>}
  </View>;
}
export const CompanyEvents = memo(function CompanyEvents({ items, settings, apiKey }: { items: Instrument[]; settings: Settings; apiKey: string }) {
  const { s } = useAppTheme();
  const cache = useIssuerCalendar(items);
  const [show, setShow] = useState(false);
  if (!items.length) return null;
  const rows = items.flatMap(item => cache[item.symbol]?.scope === eventScope(item) ? cache[item.symbol].entries
    .filter(event => event.kind === 'upcoming' && inWindow(event)).map(event => ({ item, event })) : []);
  const partial = items.some(i => !cache[i.symbol] || cache[i.symbol].incomplete);
  const entries = rows.sort((a, b) => {
    const delta = (a.event.at ?? Date.parse(a.event.day)) - (b.event.at ?? Date.parse(b.event.day));
    return delta || a.item.symbol.localeCompare(b.item.symbol);
  });
  return <Card>
    <Text style={s.sub}>Coming up</Text>
    {!entries.length && <Text style={s.small}>No confirmed dates in the next 90 days.
      {partial ? ' Some issuer sources are still unavailable or unchecked.' : ''}</Text>}
    {(show ? entries : entries.slice(0, 3)).map(({ item, event }) => <View key={item.symbol + event.url + event.day + event.title} style={{ gap: 8 }}>
      <View style={s.rule} /><EventRow item={item} event={event} settings={settings} apiKey={apiKey} />
    </View>)}
    {entries.length > 3 && <Button secondary label={show ? 'Show fewer' : 'Show all ' + entries.length} onPress={() => setShow(!show)} />}
  </Card>;
});

export function StockEarnings({ item, settings, apiKey }: { item: Instrument; settings: Settings; apiKey: string }) {
  const { s } = useAppTheme();
  const record = useIssuerRecord(item);
  const report = record && latestEarnings(record.entries);
  return <Card>
    <Text style={s.sub}>Latest earnings report</Text>
    {report ? <EventRow key={item.symbol + report.url} item={item} event={report} settings={settings} apiKey={apiKey} /> :
      <Text style={s.small}>{!record ? 'Awaiting the first issuer check.' : record.irUnavailable && !settings.secContact ?
        'Issuer page unavailable. Add a contact email in Settings to check SEC filings.' : 'No verified earnings report found yet.'}</Text>}
  </Card>;
}
