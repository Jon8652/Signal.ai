import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { examples, positiveDecimal, type Instrument, type Listing } from '../lib/domain';
import { searchListings } from '../lib/searchListings';
import { Button, Card, Field, errorText, useAppTheme } from './ui';

type Props = {
  list: Instrument[];
  edit?: Instrument;
  kind: 'Portfolio' | 'Watchlist';
  alpha: string;
  onClose: () => void;
  onSave: (v: Instrument) => Promise<void>;
};
export function InstrumentEditor({ list, edit, kind, alpha, onClose, onSave }: Props) {
  const { s, color } = useAppTheme();
  const [query, setQuery] = useState(''),
    [rows, setRows] = useState<Listing[]>([]),
    [pick, setPick] = useState<Listing | undefined>(edit);
  const [qty, shares] = useState(edit?.position?.shares || ''),
    [cost, average] = useState(edit?.position?.average || '');
  const [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const holding = kind === 'Portfolio';
  async function find(text: string) {
    if (!text.trim()) return;
    setQuery(text);
    say('');
    wait(true);
    try {
      const result = await searchListings(text, alpha);
      setRows(result);
      if (!result.length) say('No verified listing found. Try an exchange-qualified ticker.');
    } catch (e) {
      say(errorText(e));
    } finally {
      wait(false);
    }
  }
  function choose(item: Listing) {
    setPick(item);
    say('');
    const prior = list.find((x) => x.symbol === item.symbol)?.position;
    shares(prior?.shares || '');
    average(prior?.average || '');
  }
  async function save() {
    if (!pick) return;
    if (holding && pick.currency !== 'USD') {
      say('Portfolio holdings use USD. You can watch this listing in its trading currency.');
      return;
    }
    if (holding && (!positiveDecimal(qty) || !positiveDecimal(cost, true))) {
      say('Enter positive shares and a non-negative average cost, using a decimal point.');
      return;
    }
    const prior = list.find((x) => x.symbol === pick.symbol);
    wait(true);
    try {
      await onSave({
        ...pick,
        watched: holding ? !!prior?.watched : true,
        position: holding ? { shares: qty.trim(), average: cost.trim() } : prior?.position,
      });
      onClose();
    } catch (e) {
      say(errorText(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Modal backdropColor={color.paper} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.page}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>
          <View style={s.between}>
            <Text style={s.title}>
              {edit ? 'Edit' : 'Add'} {holding ? 'holding' : 'stock'}
            </Text>
            <Button secondary label="Close" disabled={busy} onPress={onClose} />
          </View>
          {!edit && (
            <Card>
              <Field
                label="Company or ticker"
                placeholder="META, BYDDY, SAP-DE, ASML-NL"
                value={query}
                onChangeText={setQuery}
                returnKeyType="search"
                onSubmitEditing={() => find(query)}
                autoCapitalize="characters"
              />
              <Button
                label={busy ? 'Looking up…' : 'Find listing'}
                disabled={busy || !query.trim()}
                onPress={() => find(query)}
              />
              {!rows.length && (
                <View style={{ ...s.row, flexWrap: 'wrap' }}>
                  {examples.map((x) => (
                    <Pressable
                      key={x.symbol}
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => find(x.symbol)}
                      style={{ padding: 7 }}
                    >
                      <Text style={s.link}>{x.symbol}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
              {rows.map((x) => (
                <Pressable
                  accessibilityRole="button"
                  key={x.symbol}
                  onPress={() => choose(x)}
                  style={{ paddingVertical: 8 }}
                >
                  <Text style={s.link}>
                    {x.symbol} · {x.exchange} · {x.currency}
                  </Text>
                  <Text style={s.small}>{x.name}</Text>
                </Pressable>
              ))}
            </Card>
          )}
          {pick && (
            <Card>
              <Text style={s.sub}>
                {pick.symbol} · {pick.name}
              </Text>
              <Text style={s.small}>
                {pick.exchange} · {pick.currency}
              </Text>
              {holding && (
                <>
                  <Field label="Shares owned" keyboardType="decimal-pad" value={qty} onChangeText={shares} />
                  <Field
                    label="Average purchase price per share (USD)"
                    keyboardType="decimal-pad"
                    value={cost}
                    onChangeText={average}
                  />
                </>
              )}
              <Button disabled={busy} label={holding ? 'Save holding' : 'Save to watchlist'} onPress={save} />
            </Card>
          )}
          {!!msg && <Text style={s.text}>{msg}</Text>}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
