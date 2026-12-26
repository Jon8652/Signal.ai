import { useRef, useState } from 'react';
import { PersonalAmounts } from './PersonalAmounts';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { examples, positiveDecimal, type Instrument, type Listing } from '../lib/domain';
import { searchListings } from '../lib/searchListings';
import { applyTrade, type TradeInput } from '../lib/trades';
import { Button, Card, Field, errorText, useAppTheme } from './ui';

type Props = {
  list: Instrument[];
  edit?: Instrument;
  kind: 'Portfolio' | 'Watchlist';
  alpha: string;
  onClose: () => void;
  onSave: (v: Instrument, trade?: TradeInput) => Promise<void>;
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
  const [action, setAction] = useState<'balance' | 'buy' | 'sell'>('balance');
  const [quantity, setQuantity] = useState(''), [price, setPrice] = useState('');
  const saving = useRef(false);
  const current = list.find(i => i.symbol === pick?.symbol);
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
    setAction('balance'); setQuantity(''); setPrice('');
    say('');
    const prior = list.find((x) => x.symbol === item.symbol)?.position;
    shares(prior?.shares || '');
    average(prior?.average || '');
  }
  async function save() {
    if (!pick || saving.current) return;
    if (holding && pick.currency !== 'USD') {
      say('Portfolio holdings use USD. You can watch this listing in its trading currency.');
      return;
    }
    if (holding && action === 'balance' && (!positiveDecimal(qty) || !positiveDecimal(cost, true))) {
      say('Enter positive shares and a non-negative average cost, using a decimal point.');
      return;
    }
    const prior = list.find((x) => x.symbol === pick.symbol);
    wait(true); saving.current = true;
    try {
      if (holding && action !== 'balance') {
        const trade = { side: action, shares: quantity.trim(), price: price.trim() };
        await onSave(applyTrade(prior ?? { ...pick, watched: false }, trade), trade);
      } else await onSave({
        ...pick,
        watched: holding ? !!prior?.watched : true,
        position: holding ? { shares: qty.trim(), average: cost.trim() } : prior?.position,
      });
      onClose();
    } catch (e) {
      say(errorText(e));
    } finally {
      saving.current = false; wait(false);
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
              <PersonalAmounts label="position editor" publicOnly={!holding}>
              {holding && (
                <>
                  <View style={[s.row, { flexWrap: 'wrap' }]}>
                    {(['balance', 'buy', ...(current?.position ? ['sell' as const] : [])] as const).map(id => (
                      <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: action === id }}
                        disabled={busy} onPress={() => { setAction(id); say(''); }}
                        style={{ padding: 10, borderRadius: 8, backgroundColor: action === id ? color.mint : color.card }}>
                        <Text style={s.link}>{id === 'balance' ? 'Balance' : id === 'buy' ? 'Buy' : 'Sell'}</Text>
                      </Pressable>))}
                  </View>
                  {action === 'balance' ? <>
                  <Field label="Shares owned" keyboardType="decimal-pad" value={qty} onChangeText={shares} />
                  <Field
                    label="Average purchase price per share (USD)"
                    keyboardType="decimal-pad"
                    value={cost}
                    onChangeText={average}
                  />
                  <Text style={s.small}>{current?.position ? 'Balance edits are recorded as corrections.' : 'Use Balance for an existing holding or Buy to record a purchase.'}</Text>
                  </> : <>
                    <Field label={action === 'buy' ? 'Shares bought' : 'Shares sold'} keyboardType="decimal-pad" value={quantity} onChangeText={setQuantity} />
                    <Field label="Execution price per share (USD)" keyboardType="decimal-pad" value={price} onChangeText={setPrice} />
                    {current?.position && <Text style={s.small}>Currently held · {current.position.shares} shares</Text>}
                  </>}
                </>
              )}
              <Button disabled={busy} label={!holding ? 'Save to watchlist' : action === 'buy' ? 'Record purchase' : action === 'sell' ? 'Record sale' : 'Save holding'} onPress={save} />
              </PersonalAmounts>
            </Card>
          )}
          {!!msg && <Text style={s.text}>{msg}</Text>}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
