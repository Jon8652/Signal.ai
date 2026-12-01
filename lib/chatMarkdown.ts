import MarkdownIt, { type Token } from 'markdown-it';

const parser = new MarkdownIt({ html: false, linkify: false, breaks: true });
export type MarkdownNode = { token: Token; children: MarkdownNode[] };

export function chatLink(value: unknown) {
  if (typeof value !== 'string' || !value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* Incomplete and relative destinations stay plain text. */ }
}

function tree(tokens: Token[]) {
  const nodes: MarkdownNode[] = [];
  const stack = [nodes];
  for (const token of tokens) {
    if (token.nesting === -1) {
      stack.pop();
      continue;
    }
    const children: MarkdownNode[] = token.children ? tree(token.children) : [];
    stack[stack.length - 1].push({ token, children });
    if (token.nesting === 1) stack.push(children);
  }
  return nodes;
}

export function parseChatMarkdown(markdown: string, streaming = false) {
  // Display the citation label while the model is still transmitting its destination.
  const visible = streaming ? markdown.replace(/\[([^\]\n]+)\]\([^\s)\n]*$/, '$1') : markdown;
  return tree(parser.parse(visible, {}));
}
