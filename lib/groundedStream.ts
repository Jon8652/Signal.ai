type Source = { label: string; url?: string };

// Only the app can insert a market figure or an actionable link. Source IDs are
// interpreted before Markdown is rendered, including on incomplete network chunks.
export const uncheckedFigure = /[\p{N}$£€¥%]|https?:|www\.|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[a-z]+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|dollars?|cents?|bucks?|pounds?|euros?|pence|parity)\b/iu;

function checkedLine(line: string) {
  // Keep the rest of a paragraph if a later sentence attempts to insert a price.
  // An ordered-list marker is Markdown, and a phrase such as "one of the holdings"
  // conveys no market figure. Neither exception applies to the actual list text.
  const pieces = line.split(/([.!?])(?=\s)/);
  let kept = '';
  for (let i = 0; i < pieces.length; i += 2) {
    const sentence = pieces[i] + (pieces[i + 1] ?? '');
    const check = sentence.replace(/^\s*\d{1,2}[.)](?=\s|$)/, '')
      .replace(/\bone of (?:the|my|your|its|our|their|those|these)\b/gi, 'among');
    if (!uncheckedFigure.test(check)) kept += sentence;
  }
  return kept;
}

function checkedBlock(block: string, sources: Source[], needsRefs: boolean) {
  const marker = /^\s*\[\[([\d, ]+)\]\]\s*/.exec(block);
  const refs = marker ? [...new Set(marker[1].split(',').map((id) => id.trim())
    .filter((id) => /^\d+$/.test(id)).map(Number).filter((id) => id < sources.length))] : [];
  if ((needsRefs && !refs.length) || (!marker && block.startsWith('[['))) return;
  // The source sheet constructs links from verified evidence separately.
  const rawProse = block.slice(marker?.[0].length ?? 0).replace(/[[\]<>]/g, '').trim();
  const prose = rawProse.split('\n').map(checkedLine).join('\n').trim();
  if (prose) return { text: prose, refs };
}

// Only the trailing paragraph can still change. A partial sentence must be checked
// again when more tokens arrive, including when a number or URL crosses two chunks.
export function createGroundedReader(sources: Source[], needsRefs: boolean) {
  const cited = new Set<number>();
  let complete = '', tail = '', length = 0, started = false;
  let result: { text: string; refs: number[] } = { text: '', refs: [] };
  return (delta: string) => {
    if (!delta || length >= 18000) return result;
    tail += delta.slice(0, 18000 - length);
    length += delta.length;
    if (!started) { tail = tail.trimStart(); started = tail.length > 0; }
    const blocks = tail.split(/\r?\n[ \t]*\r?\n/);
    tail = blocks.pop()!;
    for (const block of blocks) {
      const safe = checkedBlock(block, sources, needsRefs);
      if (!safe) continue;
      complete += (complete ? '\n\n' : '') + safe.text;
      for (const id of safe.refs) cited.add(id);
    }
    const current = checkedBlock(tail, sources, needsRefs);
    const refs = [...cited];
    if (current) for (const id of current.refs) if (!cited.has(id)) refs.push(id);
    result = { text: current ? complete + (complete ? '\n\n' : '') + current.text : complete, refs };
    return result;
  };
}

export function readGroundedStream(raw: string, sources: Source[], needsRefs: boolean) {
  return createGroundedReader(sources, needsRefs)(raw);
}
