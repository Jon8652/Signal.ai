import type { Listing } from './domain.ts';
import { investorUrl } from './issuerUrl.ts';
import { plainText } from './openNews.ts';

const irLabel = /^(?:(?:investor|shareholder)s?(?:\s+(?:relations|information|center|centre|website))?|relations investisseurs|actionnaires et investisseurs|investisseurs|investoren|investor relations|inversores|relaciones con inversores|investitori|投資者關係|投资者关系|投資家情報)$/i;
const irText = /investor(?:s| relations)|shareholder information|relations investisseurs|investisseurs|investoren|inversores|investitori|投資者關係|投资者关系|投資家情報/i;
const irPath = /(?:^|[./_-])(?:ir|investors?|investor-relations|shareholders?|financial-results|quarterly-results|investisseurs|investoren|inversores|investitori)(?:[./_-]|$)/i;
export const blockedPage = /just a moment|access denied|verify (?:that )?you are human|checking your browser|enable javascript and cookies to continue|request (?:was )?blocked|robot check/i;

export function issuerName(value: string) {
  return value.normalize('NFKC').toLowerCase()
    .replace(/\s+(?:class\s+[a-z]\b|(?:sponsored\s+)?adr\b|ordinary shares\b|american depositary\b).*$/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/(?:\s+(?:incorporated|corporation|limited|inc|corp|ltd|plc|ag|se|sa|nv|n v|s a))+$/, '');
}

function publicPage(value: unknown) {
  if (typeof value !== 'string') return;
  try {
    const u = new URL(investorUrl(value));
    if (/\.(?:pdf|xml|zip|pptx?)$/i.test(u.pathname)) return;
    u.hash = '';
    return u.href;
  } catch { return; }
}

// An investor link published in the official company's navigation can point to
// a separate IR service. That explicit link also works when the IR host blocks readers.
export function irFromOffice(html: string, home: string) {
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    if (!irLabel.test(plainText(m[2])) || /^[#?]/.test(m[1])) continue;
    try {
      const url = publicPage(new URL(m[1].replace(/&amp;/g, '&'), home).href);
      if (url && irLanding(new URL(url))) return url;
    } catch { /* Another navigation link can still identify the IR page. */ }
  }
}

// Exclude one-off articles and documents. The saved URL should still be useful next quarter.
function irLanding(u: URL) {
  return !/\/(?:news|newsroom|press|news[-/]releases?|press[-/]releases?|articles?|news-details|event-details|document-\d+)\//i.test(u.pathname + '/') &&
    !/(?:\/20\d{2}\/|[?&](?:url|redirect|next|target)=)/i.test(u.pathname + u.search);
}
function isIrAddress(u: URL) {
  return irPath.test(u.hostname.split('.')[0]) || irPath.test(u.pathname);
}

// A registrant sometimes names its IR site in the filing even when EDGAR's
// company record has no website and the IR host itself returns a challenge.
export function irFromFiling(text: string) {
  const reference = /\b(?:our|the company['’]s|our company['’]s)\s+investor[- ]relations\s+(?:website|web site|page|site)\s*(?:(?:is available|is located|can be found|is accessible|is|located)\s+)?(?:at\s+)?[(:,\s]*((?:https?:\/\/|www\.|ir\.|investors?\.)[a-z\d./_?&=%#~-]+)/gi;
  for (const match of text.matchAll(reference)) {
    const address = match[1].replace(/[.,]+$/, '');
    const url = publicPage(/^https?:\/\//i.test(address) ? address.replace(/^http:/i,'https:') : 'https://' + address);
    if (url && irLanding(new URL(url))) return url;
  }
}

export async function discoverIrPage(item: Listing, home: string | undefined, search: (() => Promise<unknown>) | undefined,
  read: (url: string) => Promise<{ html: string }>, signal: AbortSignal) {
  const site = publicPage(home);
  const documentTitle = (html: string) => plainText(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
  if (site) {
    try {
      const { html } = await read(site);
      const linked = irFromOffice(html, site);
      if (linked) return linked;
      if (irLanding(new URL(site)) && irText.test(documentTitle(html))) return site;
    } catch { /* Search can locate a separate IR host. */ }
  }
  if (!search || signal.aborted) return;
  const result = await search();
  if (!Array.isArray(result)) return;
  const root = site && new URL(site).hostname.replace(/^www\./, '');
  const candidates = new Set<string>();
  for (const link of result) {
    const url = link?.symbol === item.symbol && publicPage(link.url);
    if (url && irLanding(new URL(url))) candidates.add(url);
  }
  const name = issuerName(item.name);
  const ticker = item.symbol.replace(/-(?:DE|FR|NL|IT|BE|ES|UK)$/i, '').replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  const venues: Record<string, string> = { NASDAQ: 'NASDAQ(?: GS| Global Select Market)?', 'London Stock Exchange': '(?:LSE|London Stock Exchange)' };
  const exchange = venues[item.exchange] || (/^OTC|^PNK$/i.test(item.exchange) ? 'OTC(?:MKTS|PK|QB|QX|ID)?' : item.exchange.replace(/[.*+?^$()|[\]\\]/g, '\\$&'));
  const quotedListing = new RegExp('(?:^|\\W)' + exchange + '(?:\\s*[:(|\\-]\\s*|\\s+)' + ticker + '(?![\\w.-])', 'i');
  for (const url of [...candidates].slice(0, 4)) {
    if (signal.aborted) return;
    const u = new URL(url);
    if (root) {
      // A distinct, hosted IR domain needs a direct link from the official website.
      if (u.hostname !== root && !u.hostname.endsWith('.' + root)) continue;
    }
    try {
      const { html } = await read(url);
      const title = documentTitle(html);
      const heading = plainText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '');
      if (blockedPage.test(title + ' ' + heading + ' ' + plainText(html.slice(0, 1600)))) {
        if (root && isIrAddress(u)) return url;
        continue;
      }
      if (!irText.test(title + ' ' + heading) && !(root && isIrAddress(u) && irText.test(plainText(html.slice(0, 24000))))) continue;
      if (root) return url;
      // Without a registry website, require issuer branding on the site itself
      // and the exchange-qualified listing on its investor page.
      const labels = u.hostname.split('.');
      const localSuffix = /\.[a-z]{2}$/i.test(u.hostname) && /^(?:co|com|org|net|ac|gov)$/.test(labels.at(-2) || '');
      const brand = labels.at(localSuffix ? -3 : -2);
      const branded = name.split(' ').some(word => word.length >= 3 && brand === word) || brand === name.replace(/ /g, '');
      if (!name || !branded) continue;
      const text = plainText(html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' '));
      const caption = ' ' + issuerName(title + ' ' + heading) + ' ';
      const identified = caption.includes(' ' + name + ' ') || (caption.includes(' ' + brand + ' ') &&
        (' ' + issuerName(text) + ' ').includes(' ' + name + ' '));
      if (identified && quotedListing.test(text)) return url;
    } catch (error) {
      if (root && isIrAddress(u) && error instanceof Error && /\bHTTP (?:401|403|429|451)\b/.test(error.message)) return url;
    }
  }
}
