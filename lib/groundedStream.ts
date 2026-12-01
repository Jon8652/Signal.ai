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

export function readGroundedStream(raw: string, sources: Source[], needsRefs: boolean) {
  const paragraphs: string[] = [];
  const cited = new Set<number>();
  for (const block of raw.slice(0, 18000).trimStart().split(/\r?\n[ \t]*\r?\n/)) {
    const marker = /^\s*\[\[([\d, ]+)\]\]\s*/.exec(block);
    const refs = marker ? [...new Set(marker[1].split(',').map((id) => id.trim())
      .filter((id) => /^\d+$/.test(id)).map(Number).filter((id) => id < sources.length))] : [];
    if ((needsRefs && !refs.length) || (!marker && block.startsWith('[['))) continue;
    // The source sheet constructs links from verified evidence separately.
    const rawProse = block.slice(marker?.[0].length ?? 0).replace(/[[\]<>]/g, '').trim();
    const prose = rawProse.split('\n').map(checkedLine).join('\n').trim();
    if (!prose) continue;
    refs.forEach((id) => cited.add(id));
    paragraphs.push(prose);
  }
  return { text: paragraphs.join('\n\n'), refs: [...cited] };
}
