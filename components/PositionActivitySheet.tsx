import { useEffect, useState } from 'react';
import { FlatList, Modal, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PersonalAmounts } from './PersonalAmounts';
import { loadPositionActivity } from '../lib/storage';
import { activityDetail, activityLabels, type PositionActivity } from '../lib/trades';
import { Button, Card, errorText, useAppTheme } from './ui';

export function PositionActivitySheet({ onClose }: { onClose: () => void }) {
  const { s, color } = useAppTheme();
  const [rows, setRows] = useState<PositionActivity[]>([]);
  const [message, setMessage] = useState('Loading…');
  useEffect(() => {
    let open = true;
    loadPositionActivity().then(result => {
      if (open) { setRows(result.reverse()); setMessage('Record a buy or sale in the position editor to start your history.'); }
    }).catch(e => { if (open) setMessage(errorText(e)); });
    return () => { open = false; };
  }, []);
  return <Modal backdropColor={color.paper} onRequestClose={onClose} animationType="slide">
    <SafeAreaView style={s.page}>
      <View style={[s.between, { padding: 16 }]}><Text style={s.sub}>Position activity</Text><Button secondary label="Close" onPress={onClose} /></View>
      <FlatList data={rows} contentContainerStyle={s.body} keyExtractor={(_, i) => String(i)}
        ListEmptyComponent={<Text style={s.small}>{message}</Text>}
        renderItem={({ item }) => <Card><Text style={s.sub}>{item.symbol} · {activityLabels[item.kind]}</Text>
          <PersonalAmounts label={item.symbol + ' trade'}><Text style={s.text}>{activityDetail(item)}</Text></PersonalAmounts>
          <Text style={s.small}>{new Date(item.at).toLocaleString()}</Text></Card>} />
    </SafeAreaView>
  </Modal>;
}
