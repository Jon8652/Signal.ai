export type ChatSource = {
  url: string;
  title: string;
  publisher: string;
  at?: number;
  preview?: string;
  access?: string;
};

export type SourceFact = {
  label: string;
  url?: string;
  page?: { title: string; publisher?: string; at?: number; preview?: string; access?: string };
};

export function pageKey(destination: string) {
  let url: URL;
  try { url = new URL(destination); } catch { return destination; }
  url.hash = '';
  for (const key of Array.from(url.searchParams.keys())) {
    if (/^(?:utm_.*|fbclid|gclid|mc_cid|mc_eid|guccounter|guce_referrer.*)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.host.replace(/^www\./, '') + url.pathname.replace(/\/$/, '') + url.search;
}

export function collectChatSources(facts: SourceFact[]): ChatSource[] {
  const pages = new Map<string, ChatSource>();
  for (const fact of facts) {
    if (!fact.url) continue;
    let url: URL;
    try { url = new URL(fact.url); } catch { continue; }
    if (url.protocol !== 'https:' || url.username || url.password) continue;
    const destination = url.href;
    // Ignore attribution parameters and section anchors when counting pages. Preserve
    // meaningful query parameters, which can identify different articles or listings.
    const host = url.hostname.replace(/^www\./, '');
    const key = pageKey(destination);
    if (pages.has(key)) continue;
    pages.set(key, {
      url: destination, title: fact.page?.title ?? fact.label, publisher: fact.page?.publisher ?? host,
      at: fact.page?.at, preview: fact.page?.preview, access: fact.page?.access,
    });
  }
  return [...pages.values()];
}
