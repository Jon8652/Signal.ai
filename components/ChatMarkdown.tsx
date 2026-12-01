import { memo, useMemo, type ReactNode } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { chatLink, parseChatMarkdown, type MarkdownNode } from '../lib/chatMarkdown';
import { markPageRead } from '../lib/personalBrief';
import { themedStyles, useAppTheme } from './ui';

const renderers = themedStyles(({ s, color }) => {
  const style = StyleSheet.create({
    group: { gap: 8 },
    bold: { fontWeight: '700' }, italic: { fontStyle: 'italic' }, strike: { textDecorationLine: 'line-through' },
    heading: { fontSize: 16, lineHeight: 22 }, link: { color: color.green, textDecorationLine: 'underline', fontWeight: '600' },
    code: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', backgroundColor: color.paper },
    codeBlock: { padding: 10, borderRadius: 8 }, quote: { paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: color.green, gap: 6 },
    list: { gap: 4 }, listBody: { flex: 1, gap: 4 }, row: { flexDirection: 'row', gap: 7 },
    cell: { flex: 1, paddingVertical: 4, borderBottomColor: color.line, borderBottomWidth: 1 },
  });

  function inline({ token, children }: MarkdownNode, index: number): ReactNode {
    const inner = children.map(inline);
    switch (token.type) {
      case 'strong_open': return <Text key={index} style={style.bold}>{inner}</Text>;
      case 'em_open': return <Text key={index} style={style.italic}>{inner}</Text>;
      case 's_open': return <Text key={index} style={style.strike}>{inner}</Text>;
      case 'code_inline': return <Text key={index} style={style.code}>{token.content}</Text>;
      case 'hardbreak':
      case 'softbreak': return '\n';
      case 'link_open': {
        const href = chatLink(token.attrGet('href'));
        if (!href) return inner;
        const read = () => markPageRead({ url: href });
        const navigation = Platform.OS === 'web' ? { href, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' }, onPress: read } :
          { onPress: () => void Linking.openURL(href).then(read).catch(() => {}) };
        return <Text key={index} accessibilityRole="link" style={style.link} {...navigation}>{inner}</Text>;
      }
      case 'image': return token.content;
      default: return children.length ? inner : token.content;
    }
  }

  function block({ token, children }: MarkdownNode, index: number): ReactNode {
    switch (token.type) {
      case 'inline': return <Text key={index} selectable style={s.text}>{children.map(inline)}</Text>;
      case 'heading_open':
        return <Text key={index} accessibilityRole="header" style={[s.sub, token.tag !== 'h1' && style.heading]}>
          {children.map(inline)}</Text>;
      case 'blockquote_open': return <View key={index} style={style.quote}>{children.map(block)}</View>;
      case 'fence':
      case 'code_block': return <Text key={index} selectable style={[s.text, style.code, style.codeBlock]}>{token.content.trimEnd()}</Text>;
      case 'hr': return <View key={index} style={s.rule} />;
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const start = Number(token.attrGet('start') || 1);
        return <View key={index} style={style.list}>{children.map((item, row) => <View key={row} style={style.row}>
          <Text style={s.text}>{token.type === 'bullet_list_open' ? '•' : start + row + '.'}</Text>
          <View style={style.listBody}>{item.children.map(block)}</View>
        </View>)}</View>;
      }
      case 'tr_open': return <View key={index} style={style.row}>{children.map(block)}</View>;
      case 'td_open':
      case 'th_open': return <View key={index} style={style.cell}>{children.map(block)}</View>;
      default: return <View key={index} style={style.group}>{children.map(block)}</View>;
    }
  }

  return { block, group: style.group };
});

export const ChatMarkdown = memo(function ChatMarkdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const { block, group } = renderers[useAppTheme().mode];
  const rendered = useMemo(() => parseChatMarkdown(text, streaming).map(block), [text, streaming, block]);
  return <View style={group}>{rendered}</View>;
});
