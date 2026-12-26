import { useMemo, useState } from 'react';
import { FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { priceText, valuation, type Brief, type Instrument, type Quote, type Story, type Settings } from '../lib/domain';
import { PersonalAmounts } from './PersonalAmounts';
import { StockEarnings } from './CompanyEvents';
import { Button, Card, themedStyles, useAppTheme } from './ui';
import { Headline, QuoteLabel } from './MarketViews';

type Props = {
  item: Instrument; quote?: Quote; brief?: Brief; detailKind: 'Portfolio' | 'Watchlist';
  settings: Settings; apiKey: string;
  onEdit: () => void; onRemove: () => void; onClose: () => void; onAnalyze: () => void; onDiscuss: (story: Story) => void;
};
export function StockDetail({ item, quote, brief, detailKind, settings, apiKey, onEdit, onRemove, onClose, onAnalyze, onDiscuss }: Props) {
  const { s, mode } = useAppTheme();
  const styles = sheets[mode];
  const value = valuation(item, quote);
  const [expanded, setExpanded] = useState(false);
  const stories = useMemo(() => brief?.stories.filter((story) => story.symbol === item.symbol).sort((a, b) => b.published - a.published) ?? [],
    [brief?.stories, item.symbol]);
  const header = <View style={styles.section}>
    <Text style={s.text}>
      {item.name} · {item.exchange} · {item.currency}
    </Text>
    <Card>
      <Text style={s.title}>{quote ? priceText(quote.price, item.currency) : '—'}</Text>
      <QuoteLabel item={item} quote={quote} linkExtended />
      {quote?.previous != null && (
        <Text style={s.text}>Previous close · {priceText(quote.previous, item.currency)}</Text>
      )}
      {quote && (
        <Pressable
          accessibilityRole="link"
          onPress={() => Linking.openURL(quote.url).catch(() => {})}
        >
          <Text style={s.link}>Open quote source ↗</Text>
        </Pressable>
      )}
    </Card>
    {item.position && (
      <Card>
        <Text style={s.sub}>Your position</Text>
        <PersonalAmounts label={item.symbol + ' position'}>
        <Text style={s.text}>
          {item.position.shares} shares · average {priceText(Number(item.position.average))}
        </Text>
        {value && (
          <>
            <Text style={s.text}>Market value · {priceText(value.value)}</Text>
            <Text style={s.text}>Cost basis · {priceText(value.cost)}</Text>
            <Text style={s.text}>Day gain/loss · {value.day ? priceText(value.day) : '—'}</Text>
            <Text style={s.text}>Unrealized gain/loss · {priceText(value.gain)}</Text>
          </>
        )}
        </PersonalAmounts>
      </Card>
    )}
    <StockEarnings item={item} settings={settings} apiKey={apiKey} />
    <View style={[s.card, styles.coverageTop]}>
      <Text style={s.sub}>Latest coverage</Text>
    </View>
  </View>;
  const footer = <View style={styles.section}>
    <View style={[s.card, styles.coverageBottom]}>
      {stories.length > 2 && <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
        accessibilityLabel={(expanded ? 'Show fewer headlines for ' : 'Show more headlines for ') + item.symbol}
        onPress={() => setExpanded(value => !value)} style={{ paddingVertical: 8 }}>
        <Text style={s.link}>{expanded ? 'Show fewer' : 'Show ' + (stories.length - 2) + ' more'}</Text>
      </Pressable>}
      <Text style={s.small}>
        {brief?.coverage[item.symbol] || 'Checking sources'}
      </Text>
    </View>
    <Button
      label={detailKind === 'Portfolio' ? 'Edit position' : 'Add or edit holding'}
      onPress={onEdit}
    />
    <Button
      secondary
      label={'Remove from ' + detailKind.toLowerCase()}
      onPress={onRemove}
    />
    <Button label="Analyze Stock" onPress={onAnalyze} />
  </View>;
  return (
    <SafeAreaView style={s.page}>
      <View style={[s.between, { paddingHorizontal: s.body.padding, paddingTop: 6, paddingBottom: 6 }]}>
        <Text style={s.title}>{item.symbol}</Text>
        <Button secondary label="Close" onPress={onClose} />
      </View>
      <FlatList data={expanded ? stories : stories.slice(0, 2)} keyExtractor={(story) => story.url} style={{ flex: 1 }}
        contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
        initialNumToRender={1} maxToRenderPerBatch={2} windowSize={5}
        ListHeaderComponent={header}
        renderItem={({ item: story }) => <View style={[s.card, styles.coverageRow]}>
          <Headline story={story} onDiscuss={onDiscuss} expanded />
        </View>}
        ListFooterComponent={footer} />
    </SafeAreaView>
  );
}

const sheets = themedStyles(({ s }) => StyleSheet.create({
  content: { padding: s.body.padding, paddingBottom: s.body.paddingBottom },
  section: { gap: s.body.gap },
  coverageTop: { borderBottomWidth: 0, borderBottomLeftRadius: 0, borderBottomRightRadius: 0, paddingBottom: s.card.gap },
  coverageRow: { borderRadius: 0, borderTopWidth: 0, borderBottomWidth: 0, paddingTop: 0, paddingBottom: s.card.gap },
  coverageBottom: { borderTopWidth: 0, borderTopLeftRadius: 0, borderTopRightRadius: 0, paddingTop: 0 },
}));
