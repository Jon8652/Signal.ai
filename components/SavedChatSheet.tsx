import { useEffect, useRef, useState } from 'react';
import { FlatList, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { chatLibrary } from '../lib/storage';
import type { SavedChat } from '../lib/savedChats';
import { Button, errorText, useAppTheme } from './ui';

export function SavedChatSheet({ onClose, onOpen }: {
  onClose: () => void; onOpen: (saved: Awaited<ReturnType<typeof chatLibrary.open>>) => void;
}) {
  const { s, color } = useAppTheme();
  const [entries, setEntries] = useState<SavedChat[]>([]);
  const [message, say] = useState('Loading…');
  const mounted = useRef(false), selected = useRef('');
  useEffect(() => {
    mounted.current = true;
    chatLibrary.list().then(rows => {
      if (mounted.current) { setEntries(rows); say(rows.length ? '' : 'Star a conversation in Chat to find it here.'); }
    }).catch(e => { if (mounted.current) say(errorText(e)); });
    return () => { mounted.current = false; };
  }, []);
  async function open(id: string) {
    selected.current = id;
    try {
      const saved = await chatLibrary.open(id);
      if (mounted.current && id === selected.current) onOpen(saved);
    } catch (e) { if (mounted.current) say(errorText(e)); }
  }
  return <Modal backdropColor={color.paper} animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={s.page}>
      <View style={[s.between, { padding: 16 }]}><Text style={s.sub}>Saved chats</Text><Button secondary label="Close" onPress={onClose} /></View>
      <FlatList data={entries} contentContainerStyle={s.body} keyExtractor={row => row.id}
        ListHeaderComponent={message ? <Text style={s.small}>{message}</Text> : null}
        renderItem={({ item }) => <Pressable style={s.card} accessibilityRole="button" onPress={() => open(item.id)}>
          <Text style={s.sub} numberOfLines={2}>{item.title}</Text><Text style={s.small}>
            {new Date(item.updated).toLocaleDateString()} · {item.count} {item.count === 1 ? 'reply' : 'replies'}
          </Text></Pressable>} />
    </SafeAreaView>
  </Modal>;
}
