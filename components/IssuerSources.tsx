import { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import type { Instrument } from '../lib/domain';
import { investorUrl } from '../lib/issuerUrl';
import { issuerFor } from '../lib/issuerEvents';
import { useIssuerRecord } from '../hooks/useIssuerCalendar';
import { Button, Card, Field, errorText, useAppTheme } from './ui';

export function IssuerSources({ items, onSave }: { items: Instrument[]; onSave: (items: Instrument[]) => Promise<void> }) {
  const { s } = useAppTheme();
  const [open, toggle] = useState(false), [symbol, select] = useState(''), [draft, edit] = useState(''), [msg, say] = useState(''), [busy, wait] = useState(false);
  const chosen = items.find(i => i.symbol === symbol);
  const record = useIssuerRecord(open ? chosen : undefined);
  const source = chosen && (issuerFor(chosen).ir || record?.ir);
  const filing = record?.entries.find(e => e.source === 'SEC filing' || e.url.startsWith('https://www.sec.gov/Archives/'));
  if (!items.length) return null;
  return <Card>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => toggle(!open)}>
      <Text style={s.sub}>Issuer sources {open ? '▴' : '▾'}</Text>
    </Pressable>
    {open && <>
      <Text style={s.small}>Signal.ai looks up and saves each issuer’s investor-relations page. Select a stock to view or change its source.</Text>
      <View style={[s.row, { flexWrap: 'wrap' }]}>{items.map(i => <Pressable accessibilityRole="button" key={i.symbol} disabled={busy}
        onPress={() => { select(i.symbol); edit(i.irUrl || ''); say(''); }} style={{ padding: 7 }}><Text style={s.link}>{i.symbol}</Text></Pressable>)}</View>
      {chosen && <>
        <Text style={s.label}>{chosen.name}{issuerFor(chosen).local ? ' · ' + issuerFor(chosen).local : ''}</Text>
        {source ? <Pressable accessibilityRole="link" onPress={() => Linking.openURL(source).catch(() => say('Could not open issuer page.'))}>
          <Text style={s.link}>{source} ↗</Text></Pressable> :
          <Text style={s.small}>{record ? 'No issuer website found on the last check.' : 'Issuer website lookup pending.'}</Text>}
        {!source && filing && <Pressable accessibilityRole="link" onPress={() => Linking.openURL(filing.url).catch(() => say('Could not open filing.'))}>
          <Text style={s.link}>Latest SEC filing ↗</Text></Pressable>}
        <Field label="Investor-relations URL override" value={draft} autoCapitalize="none" keyboardType="url" editable={!busy}
          placeholder="Optional" onChangeText={edit} />
        <Button secondary disabled={busy} label="Save issuer page" onPress={async () => {
          wait(true); say('');
          try {
            const irUrl = draft.trim() ? investorUrl(draft) : undefined;
            await onSave(items.map(i => i.symbol === symbol ? { ...i, irUrl } : i)); say('Issuer page saved.');
          } catch (e) { say(errorText(e)); } finally { wait(false); }
        }} />
      </>}
      {!!msg && <Text style={s.small}>{msg}</Text>}
    </>}
  </Card>;
}
