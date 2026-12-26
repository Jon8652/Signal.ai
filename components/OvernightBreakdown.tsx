import { PersonalAmounts } from './PersonalAmounts';
import { useEffect } from 'react';
import { AppState, FlatList, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { labelTime, priceText } from '../lib/domain';
import { overnightDateLabel, type Portfolio } from '../lib/portfolio';
import { useAppTheme } from './ui';

export function OvernightBreakdown({ overnight, privateMode, onClose }: {
  overnight: Portfolio['overnight']; privateMode: boolean; onClose: () => void;
}) {
  const { color, s, mode } = useAppTheme();
  useEffect(() => {
    if (!privateMode) return;
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') onClose(); });
    return () => subscription.remove();
  }, [privateMode, onClose]);

  return <Modal animationType="slide" backdropColor={color.paper} onRequestClose={onClose}>
    <SafeAreaProvider style={s.page}><SafeAreaView style={s.page}>
      <View style={[s.between, { paddingHorizontal: 20, paddingVertical: 8, flexShrink: 0 }]}>
        <Text accessibilityRole="header" style={[s.sub, { flex: 1 }]}>{overnight.label} value by holding</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close breakdown"
          style={{ padding: 12 }} onPress={onClose}><Text style={s.link}>Close</Text></Pressable>
      </View>
      <FlatList testID="overnight-list" style={{ flex: 1, minHeight: 0 }} contentContainerStyle={s.body}
        indicatorStyle={mode === 'dark' ? 'white' : 'black'} data={overnight.rows} keyExtractor={(row) => row.symbol}
        ListHeaderComponent={<Text style={s.small}>{overnightDateLabel(overnight.day)} · {overnight.rows.length} holdings</Text>}
        renderItem={({ item: row }) => <View style={s.card} testID={'overnight-row-' + row.symbol}>
          <View style={s.between}><Text style={s.sub}>{row.symbol}</Text>
            <Text style={s.text}>{row.price == null ? 'Awaiting a verified price' : priceText(row.price)}</Text></View>
          <PersonalAmounts label={row.symbol + ' overnight position'}>
            <Text style={s.sub}>{row.value ? priceText(row.value) : '—'}</Text>
            <Text style={s.text}>{row.shares} shares{row.price == null ? '' : ' × ' + priceText(row.price)}</Text>
          </PersonalAmounts>
          {row.kind === 'overnight' && <Text style={s.small}>{row.tradeSession} trade · {labelTime(row.tradeAt!)}</Text>}
          {row.kind === 'intraday' && <Text style={s.small}>Intraday trade · {labelTime(row.tradeAt!)}</Text>}
          {row.close != null && <Text style={s.small}>Last close · {priceText(row.close)}{row.closeDay ? ' · ' + row.closeDay : ''}</Text>}
        </View>}
      />
    </SafeAreaView></SafeAreaProvider>
  </Modal>;
}
