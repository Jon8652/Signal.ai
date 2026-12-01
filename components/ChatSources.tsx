import { memo } from 'react';
import { Alert, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import ArrowUpRight from 'lucide-react-native/dist/esm/icons/arrow-up-right.js';
import ChevronRight from 'lucide-react-native/dist/esm/icons/chevron-right.js';
import X from 'lucide-react-native/dist/esm/icons/x.js';
import type { ChatSource } from '../lib/chatSources';
import { markPageRead } from '../lib/personalBrief';
import { themedStyles, useAppTheme } from './ui';

const markColors = ['#28584C', '#48627C', '#795740'];

function PublisherMark({ publisher, index }: { publisher: string; index: number }) {
  const styles = sheets[useAppTheme().mode];
  const words = publisher.split(/[\s.·]+/).filter(Boolean);
  const letters = /^[A-Z]{2,4}$/.test(words[0] ?? '') ? words[0] :
    (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '').slice(0, 2)).toUpperCase();
  return <View style={[styles.mark, { backgroundColor: markColors[index % markColors.length] }]}>
    <Text allowFontScaling={false} style={styles.initials}>{letters}</Text>
  </View>;
}

export function SourcesButton({ sources, onPress }: { sources: ChatSource[]; onPress: () => void }) {
  const { color, mode } = useAppTheme();
  const styles = sheets[mode];
  if (!sources.length) return null;
  const count = sources.length + (sources.length === 1 ? ' source' : ' sources');
  const publishers = [...new Set(sources.map((source) => source.publisher))].slice(0, 3);
  return <Pressable accessibilityRole="button" accessibilityLabel={'View ' + count} onPress={onPress}
    style={({ pressed }) => [styles.hitArea, pressed && { opacity: 0.7 }]}>
    <View style={styles.pill}>
      <View style={styles.marks} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {publishers.map((publisher, index) => <PublisherMark key={publisher} publisher={publisher} index={index} />)}
      </View>
      <Text style={styles.count}>{count}</Text>
      <ChevronRight size={14} color={color.muted} />
    </View>
  </Pressable>;
}

export const SourceSheet = memo(function SourceSheet({ sources, onClose }: { sources: ChatSource[]; onClose: () => void }) {
  const { color, s, mode } = useAppTheme();
  const styles = sheets[mode];
  return <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
    <SafeAreaProvider style={styles.shade}>
      <Pressable accessible={false} importantForAccessibility="no" onPress={onClose} style={StyleSheet.absoluteFill} />
      <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.sheet} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <View style={styles.sheetHeader}>
          <Text accessibilityRole="header" style={s.sub}>Sources</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close sources" onPress={onClose} style={styles.close}>
            <X size={21} color={color.ink} />
          </Pressable>
        </View>
        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={styles.results}>
          {sources.map((source) => {
            const date = source.at ? new Date(source.at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
            const meta = [source.publisher, date, source.access].filter(Boolean).join(' · ');
            const read = () => markPageRead(source);
            const link = Platform.OS === 'web' ? { href: source.url, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' }, onPress: read } :
              { onPress: () => void Linking.openURL(source.url).then(read).catch(() => Alert.alert('Could not open source', source.url)) };
            return <Pressable key={source.url} accessibilityRole="link" accessibilityLabel={source.title + ', ' + meta}
              {...link} style={({ pressed }) => [styles.result, pressed && { backgroundColor: color.mint }]}>
              <View style={s.between}>
                <Text style={[s.small, { flex: 1 }]}>{meta}</Text>
                <ArrowUpRight size={16} color={color.green} />
              </View>
              <Text style={styles.headline}>{source.title}</Text>
              {!!source.preview && <Text numberOfLines={3} style={s.small}>{source.preview}</Text>}
            </Pressable>;
          })}
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  </Modal>;
});

const sheets = themedStyles(({ color }) => StyleSheet.create({
  hitArea: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 5, paddingHorizontal: 9,
    borderRadius: 20, backgroundColor: color.paper, borderWidth: 1, borderColor: color.line },
  marks: { flexDirection: 'row', paddingLeft: 5 },
  mark: { marginLeft: -5, width: 23, height: 23, alignItems: 'center', justifyContent: 'center', borderRadius: 12,
    borderWidth: 1.5, borderColor: color.paper },
  initials: { fontWeight: '700', fontSize: 8, letterSpacing: -0.3, color: '#FFF' },
  count: { color: color.ink, fontSize: 13, fontWeight: '600' },
  shade: { flex: 1, backgroundColor: 'rgba(13,31,25,0.42)', justifyContent: 'flex-end' },
  sheet: { maxHeight: '82%', backgroundColor: color.card, borderTopLeftRadius: 22, borderTopRightRadius: 22, overflow: 'hidden' },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 20, paddingRight: 8,
    paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  results: { paddingHorizontal: 12, paddingVertical: 10, gap: 6 },
  result: { padding: 12, borderRadius: 10, backgroundColor: color.paper, gap: 4 },
  headline: { color: color.ink, fontWeight: '600', fontSize: 16, lineHeight: 22 },
}));
