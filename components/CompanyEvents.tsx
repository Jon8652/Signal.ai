import { memo, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import type { Instrument, Settings } from '../lib/domain';
import { dateLabel } from '../lib/eventDates';
import { summarizeEvent } from '../lib/eventService';
import { eventScope, inWindow, latestEarnings, type CompanyEvent, type IssuerEvents } from '../lib/issuerEvents';
import { useIssuerCalendar, useIssuerRecord } from '../hooks/useIssuerCalendar';
import { comparisonPeriods, metrics, type ResultsSummary } from '../lib/resultEvidence';
import { markPageRead } from '../lib/personalBrief';
import { Button, Card, errorText, useAppTheme } from './ui';

function EventRow({ event, item, record, settings, apiKey }: { event: CompanyEvent; item: Instrument; record?: IssuerEvents; settings: Settings; apiKey: string }) {
  const { s } = useAppTheme();
  const [summary, setSummary] = useState<ResultsSummary>(), [busy, working] = useState(false), [error, say] = useState('');
  async function summarize() {
    working(true); say('');
    markPageRead({ url: event.url, title: event.title, publisher: event.source });
    try {
      const result = await summarizeEvent(event, item, record, settings, apiKey);
      if (result.source !== event.url) markPageRead({ url: result.source, title: event.title, publisher: event.source });
      setSummary(result);
    } catch (e) { say(errorText(e)); }
    finally { working(false); }
  }
  return <View style={{ gap: 4 }}>
    <Text style={s.label}>{item.symbol} · {dateLabel(event)}</Text>
    <Text style={s.text}>{event.title}</Text>
    <Pressable accessibilityRole="link" style={{ paddingVertical: 5 }} onPress={() => Linking.openURL(summary?.source || event.url)
      .then(() => markPageRead({ url: summary?.source || event.url, title: event.title, publisher: event.source })).catch(() => say('Could not open source.'))}>
      <Text style={s.link}>{event.source} ↗</Text>
    </Pressable>
    {event.kind === 'reported' && !summary && !!apiKey && !!settings.model &&
      <Pressable disabled={busy} accessibilityRole="button" style={{ paddingVertical: 6 }} onPress={summarize}>
        <Text style={s.link}>{busy ? 'Checking earnings and earlier quarters…' : 'Summarize with Qwen'}</Text>
      </Pressable>}
    {summary && metrics.map(field => <Text key={field} style={s.small}><Text style={{ fontWeight: '700' }}>{field[0].toUpperCase() + field.slice(1)}  </Text>{summary[field] || 'Not found in the release excerpt.'}</Text>)}
    {summary && comparisonPeriods.map(period => {
      const comparison = summary.comparisons?.[period];
      const label = period === 'previousQuarter' ? 'Previous quarter' : 'Same quarter last year';
      return <View key={period} style={{ gap: 4, marginTop: 6 }}>
        <Text style={s.label}>{label}</Text>
        {comparison ? <>
          {metrics.map(field => comparison[field] && <Text key={field} style={s.small}>{comparison[field]}</Text>)}
          {comparison.sources.filter(url => url !== summary.source).map(url => <Pressable key={url} accessibilityRole="link"
            onPress={() => Linking.openURL(url).then(() => markPageRead({ url })).catch(() => say('Could not open source.'))}>
            <Text style={s.link}>Earlier report · {new URL(url).hostname} ↗</Text>
          </Pressable>)}
        </> : <Text style={s.small}>A comparable quarterly figure could not be verified.</Text>}
      </View>;
    })}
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
  const records = items.map(i => cache[i.symbol]).filter((r, i) => r?.scope === eventScope(items[i]));
  const checked = records.filter(r => r.calendarChecked).length;
  const entries = rows.sort((a, b) => {
    const delta = (a.event.at ?? Date.parse(a.event.day)) - (b.event.at ?? Date.parse(b.event.day));
    return delta || a.item.symbol.localeCompare(b.item.symbol);
  });
  return <Card>
    <Text style={s.sub}>Coming up</Text>
    {!entries.length && <Text style={s.small}>{!records.length ? 'Awaiting the first issuer calendar check.' : checked === items.length
      ? 'The checked issuer sources list no confirmed events in the next 90 days.' : 'No upcoming dates verified yet.'}</Text>}
    {!!records.length && checked < items.length && <Text style={s.small}>Calendar coverage · {checked} of {items.length} listings verified. Other calendars are unavailable or still being checked.</Text>}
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
    {report ? <EventRow key={item.symbol + report.url} item={item} event={report} record={record} settings={settings} apiKey={apiKey} /> :
      <Text style={s.small}>{!record ? 'Awaiting the first issuer check.' : record.irUnavailable && !settings.secContact ?
        'Issuer page unavailable. Add a contact email in Settings to check SEC filings.' : 'No verified earnings report found yet.'}</Text>}
  </Card>;
}
