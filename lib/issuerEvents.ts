import { issuerHostMatches } from './issuerUrl.ts';
import { plainText } from './openNews.ts';
import { eventDate, validDay, type EventDate } from './eventDates.ts';
import { localDay, type Instrument } from './domain.ts';

export const DAY = 86400000;
export type CompanyEvent = EventDate & { kind: 'upcoming' | 'reported'; title: string; url: string; source: string };
export type IssuerEvents = {
  checked: number; ir?: string; entries: CompanyEvent[]; incomplete?: boolean; scope: string;
  secEnabled?: boolean; aiEnabled?: boolean; discoveryVersion?: number; secReport?: CompanyEvent; irUnavailable?: boolean;
  calendarChecked?: boolean; calendarVersion?: number; searchChecked?: number;
};
export type Calendar = Record<string, IssuerEvents>;
export type Issuer = { ir?: string; cik?: string; hk?: { code: string; id: number }; local?: string };
const profiles: Record<string, Issuer> = {
  BABA: { ir: 'https://www.alibabagroup.com/en-US/ir-financial-reports-quarterly-results', cik: '1577552', local: '阿里巴巴 · 9988.HK', hk: { code: '09988', id: 1000015694 } },
  NBIS: { ir: 'https://nebius.com/financials', cik: '1513845' },
  CRWV: { ir: 'https://investors.coreweave.com/financials/quarterly-results/', cik: '1769628' },
  AMZN: { ir: 'https://ir.aboutamazon.com/quarterly-results/default.aspx', cik: '1018724' },
  XIACY: { ir: 'https://ir.mi.com/news-events/event-calendar', local: '小米集团 · 1810.HK', hk: { code: '01810', id: 190371 } },
  BYDDY: { ir: 'https://www.bydglobal.com/en/investor-relations', local: '比亚迪 · 1211.HK / 002594.SZ', hk: { code: '01211', id: 2696 } },
  META: { ir: 'https://investor.atmeta.com/investor-events/default.aspx', cik: '1326801' },
  NVDA: { ir: 'https://investor.nvidia.com/events-and-presentations/events-and-presentations/default.aspx', cik: '1045810' },
  AVGO: { ir: 'https://investors.broadcom.com/company-information/events-presentations', cik: '1730168' },
  SOFI: { ir: 'https://investors.sofi.com/events-and-presentations/default.aspx', cik: '1818874' },
  NIO: { ir: 'https://ir.nio.com/news-events/events', cik: '1736541' },
  RKLB: { ir: 'https://investors.rocketlabcorp.com/', cik: '1819994' },
  GOOGL: { ir: 'https://abc.xyz/investor/', cik: '1652044' },
  IREN: { ir: 'https://www.iren.com/investors/reports', cik: '1878848' },
  SAP: { ir: 'https://www.sap.com/investors/en/financial-documents-and-events/events.html', cik: '1000184' },
  ASML: { ir: 'https://www.investor.asml.com/financial-events', cik: '937966' },
};
for (const [alias, key] of Object.entries({
  XIACF: 'XIACY', '1810.HK': 'XIACY', BYDDF: 'BYDDY', '1211.HK': 'BYDDY', '002594.SZ': 'BYDDY',
  GOOG: 'GOOGL', 'SAP-DE': 'SAP', 'ASML-NL': 'ASML', '9988.HK': 'BABA'
})) profiles[alias] = profiles[key];
export function issuerFor(item: Instrument): Issuer {
  const profile = profiles[item.symbol];
  return { ...profile, ...(item.irUrl ? { ir: item.irUrl } : {}) };
}
export function eventScope(item: Instrument) { return JSON.stringify([item.symbol, item.name, item.exchange, item.irUrl || '']); }

const reportLookback = 400;
export function inWindow(event: CompanyEvent, now = Date.now()) {
  if (event.at !== undefined) return event.kind === 'reported' ? event.at <= now && event.at >= now - reportLookback * DAY :
    event.at >= now && event.at <= now + 90 * DAY;
  const today = localDay(now);
  return event.kind === 'reported' ? event.day >= localDay(now - reportLookback * DAY) && event.day <= today :
    event.day <= localDay(now + 90 * DAY) && event.day >= today;
}
export function relevantEvents(entries: CompanyEvent[], now = Date.now()) {
  const seen = new Set<string>();
  return entries.filter(e => inWindow(e, now)).sort((a, b) => {
    const cmp = (a.at ?? Date.parse(a.day)).valueOf() - (b.at ?? Date.parse(b.day)).valueOf();
    return a.kind === b.kind ? (a.kind === 'upcoming' ? cmp : -cmp) : a.kind === 'upcoming' ? -1 : 1;
  }).filter(e => {
    const key = e.kind + '|' + e.day + '|' + e.title.toLowerCase().trim();
    const identity = e.kind + '|' + e.url + '|' + e.day;
    if (seen.has(key) || seen.has(identity) && e.kind === 'reported') return false;
    seen.add(key); seen.add(identity); return true;
  });
}
const topic = /earnings|results|quarterly|annual meeting|shareholder|investor day|capital markets|conference|fireside|dividend|financial report|業績|业绩|股東|股东/i;
const tentative = /estimated|tentative|unconfirmed|cancelled|canceled|postponed|rumou?r|預計|预计/i;
const earnings = /(?:financial|quarterly|interim|annual|quarter|year.end|half.year|preliminary|fiscal|q[1-4])\s+(?:\w+\s+){0,3}results|results announcement|quarterly report|interim report|annual report|announces?.{1,30}results|reports?.{1,30}results|production and sales volume/i;
export function latestEarnings(entries: CompanyEvent[], now = Date.now(), newestFiling = false) {
  const priority: Record<string, number> = { 'Issuer release': 0, 'Original earnings release': 1, 'SEC earnings exhibit': 1, 'HKEX issuer release': 2, 'SEC filing': 3 };
  return entries.filter(e => e.kind === 'reported' && inWindow(e, now) &&
    !/\b(?:production and sales volume|deliveries|poll results|board meeting|transcript|webcast|conference call|to (?:report|announce|release)|notice of)\b/i.test(e.title) &&
    (earnings.test(e.title) || /\bearnings\b|業績|业绩|\b(?:10-[QK]|20-F|40-F)\b/i.test(e.title)))
    .sort((a, b) => b.day.localeCompare(a.day) || (newestFiling ? (b.at ?? 0) - (a.at ?? 0) : 0) || (priority[a.source] ?? 4) - (priority[b.source] ?? 4) ||
      (b.at ?? 0) - (a.at ?? 0) || a.url.localeCompare(b.url))[0];
}

export function alibabaRelease(html: string, url: string): CompanyEvent | undefined {
  const page = new URL(url);
  const id = page.pathname.match(/^\/en-US\/document-(\d+)$/)?.[1];
  if (!id || page.hostname !== 'www.alibabagroup.com') return;
  const data = html.match(/window\.__ICE_PAGE_PROPS__\s*=\s*([\s\S]+?)\s*;?\s*<\/script>/)?.[1];
  if (!data) return;
  try {
    const doc = JSON.parse(data).document;
    if (String(doc?.documentId) !== id || typeof doc.documentTitle !== 'string' || !earnings.test(doc.documentTitle)) return;
    const date = eventDate(String(doc.documentPublishTimeLocal));
    const pdf = anchors(String(doc.documentContent), url).find(a =>
      new URL(a.url).hostname === 'data.alibabagroup.com' && /\.pdf$/i.test(new URL(a.url).pathname) &&
      /results/i.test(a.title + ' ' + a.url));
    if (date && pdf) return { ...date, title: doc.documentTitle, url: pdf.url, kind: 'reported', source: 'Issuer release' };
  } catch { return; }
}
export function sourceLink(raw: string, base: string) {
  try {
    const u = new URL(raw.replace(/&amp;/g, '&'), base);
    const origin = new URL(base);
    const approvedCdn = /(?:^|\.)(?:q4cdn\.com|gcs-web\.com)$/.test(u.hostname);
    if (u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      (issuerHostMatches(u.hostname, origin.hostname) || approvedCdn)) return u.href;
  } catch { }
}
export function anchors(html: string, base: string) {
  return [...html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map(m => ({ url: sourceLink(m[1], base), title: plainText(m[2]) })).filter((a): a is { url: string; title: string } => !!a.url);
}
export function cleanPage(html: string) {
  return html.replace(/<(script|style|nav|footer|header)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
}
export function calendarHtml(html: string, base: string, now = Date.now()) {
  const entries: CompanyEvent[] = [];
  const monthFirst = new URL(base).hostname === 'investors.broadcom.com' || /<html\b[^>]*\blang=["']en-US["']/i.test(html);
  function upcoming(title: string, date: EventDate | undefined, url: string) {
    if (date && topic.test(title) && !tentative.test(title)) entries.push({ ...date, title: title.slice(0, 220), url, kind: 'upcoming', source: 'Investor relations' });
  }
  function schema(value: any) {
    if (Array.isArray(value)) { value.forEach(schema); return; }
    if (!value || typeof value !== 'object') return;
    if (value['@graph']) schema(value['@graph']);
    if (/Event$/.test(value['@type']) && typeof value.name === 'string' && typeof value.startDate === 'string' &&
      (!value.eventStatus || /EventScheduled$/.test(value.eventStatus))) {
      upcoming(plainText(value.name), eventDate(value.startDate), sourceLink(String(value.url || base), base) || base);
    }
  }
  for (const m of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { schema(JSON.parse(m[1])); } catch { } }
  const page = cleanPage(html);
  if (new URL(base).hostname === 'nebius.com') {
    for (const card of page.split(/<div class="pc-attachment-card__wrap[^"]*">/).slice(1)) {
      const period = plainText(card.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)?.[1] || '');
      const date = eventDate(card.match(/class="pc-attachment-card__date">([^<]+)/)?.[1] || '');
      const release = anchors(card.split('</ul>')[0], base).find(a => /^earnings release$/i.test(a.title) &&
        new URL(a.url).hostname === 'assets.nebius.com' && /\.pdf$/i.test(new URL(a.url).pathname));
      if (date && /^Q[1-4] 20\d\d$/.test(period) && release)
        entries.push({ ...date, source: 'Issuer release', kind: 'reported', title: 'Nebius ' + period + ' financial results', url: release.url });
    }
  }
  for (const m of page.matchAll(/<(tr|article|li)\b[^>]*>([\s\S]{1,9000}?)<\/\1>/gi)) {
    const text = plainText(m[2]); if (tentative.test(text)) continue;
    const link = anchors(m[2], base).find(a => topic.test(a.title));
    const labels = [...m[2].matchAll(/<(h[2-5]|td)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(n => plainText(n[2]));
    const title = link?.title ?? labels.find(label => topic.test(label)) ?? '';
    const stamp = eventDate(m[2].match(/<time[^>]*datetime=["']([^"']+)/i)?.[1] || '');
    const date = stamp?.at !== undefined ? stamp : eventDate(text, monthFirst) ?? stamp;
    if (!date) continue;
    // A past webcast is not evidence that results were actually published. Require the row to
    // link a release/report itself before putting it in Just reported.
    const release = anchors(m[2], base).find(a => earnings.test(a.title) &&
      !/presentation|webcast|conference|call\b|schedule|\bto (?:announce|release|report)|notice of/i.test(a.title) &&
      (/\.pdf(?:[?#]|$)|\/static-files\/|\/news-release|\/press-release/i.test(a.url) || /\b(?:announces|reports)\b/i.test(a.title)));
    if (release) entries.push({ ...date, title: release.title.slice(0, 220), url: release.url, kind: 'reported', source: 'Issuer release' });
    // A news archive dates its headlines by publication, including notices that announce a later event.
    if (!release && !/\b(?:to (?:report|announce|release|host)|sets? (?:the )?date|notice of|will (?:report|announce|release))\b/i.test(title) &&
      (/calendar|events/i.test(base) || /<time\b/i.test(m[2]) || /upcoming events/i.test(plainText(page.slice(Math.max(0, m.index! - 800), m.index)))))
      upcoming(title, date, link?.url || base);
  }
  return relevantEvents(entries, now);
}

export function hkAnnouncements(raw: string, code: string, now: number) {
  const entries: CompanyEvent[] = [], notices: string[] = [];
  const rows = JSON.parse(JSON.parse(raw).result);
  if (!Array.isArray(rows)) throw Error('Exchange feed unavailable.');
  for (const row of rows) {
    if (typeof row.STOCK_CODE !== 'string' || !plainText(row.STOCK_CODE).split(/\s+/).includes(code) ||
      !/^\/listedco\/listconews\/sehk\/[\w/.-]+\.pdf$/i.test(row.FILE_LINK)) continue;
    const m = /^(\d\d)\/(\d\d)\/(\d{4}) (\d\d:\d\d)$/.exec(row.DATE_TIME);
    if (!m) continue;
    const date = eventDate(m[3] + '-' + m[2] + '-' + m[1] + 'T' + m[4] + ':00+08:00');
    if (!date || !date.at || date.at > now) continue;
    const title = plainText(String(row.TITLE)), url = 'https://www1.hkexnews.hk' + row.FILE_LINK;
    if (/notice of board meeting|date of board meeting/i.test(title) && date.at > now - 35 * DAY) notices.push(url);
    else if (earnings.test(title) && !/notice of|delay|poll results|date of|notification|announcement of board meeting/i.test(title))
      entries.push({ ...date, title, url, kind: 'reported', source: 'HKEX issuer release' });
  }
  return { entries: relevantEvents(entries, now), notices: notices.slice(0, 1) };
}

export function secFilings(raw: any, cik: string, now: number) {
  if (Number(raw.cik) !== Number(cik) || !raw.filings?.recent) throw Error('SEC issuer mismatch.');
  const r = raw.filings.recent;
  const entries: CompanyEvent[] = [];
  for (let i = 0; i < r.form.length; i++) {
    const form = r.form[i], day = r.filingDate[i];
    if (!validDay(day) || day < localDay(now - reportLookback * DAY)) continue;
    const earnings8k = form === '8-K' && /(?:^|[,\s])2\.02(?:$|[,\s])/.test(r.items?.[i] || '');
    const description = String(r.primaryDocDescription?.[i] || '');
    if (!earnings8k && !['10-Q', '10-K', '20-F', '40-F'].includes(form) &&
      !(form === '6-K' && (earnings.test(description) || /\bearnings (?:release|report)\b/i.test(description)))) continue;
    const id = r.accessionNumber[i], doc = r.primaryDocument[i];
    if (!/^\d{10}-\d{2}-\d{6}$/.test(id) || !/^[\w.-]+\.html?$/i.test(doc)) continue;
    const root = 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + id.replace(/-/g, '') + '/';
    const date = eventDate(String(r.acceptanceDateTime?.[i] || ''));
    entries.push({
      day, ...(date?.at !== undefined ? { at: date.at } : {}), kind: 'reported', source: 'SEC filing',
      title: earnings8k ? 'Earnings release · Form 8-K' : (form === '6-K' ? description : (form === '10-Q' ? 'Quarterly report' : 'Annual report') + ' · Form ' + form),
      url: root + (earnings8k ? id + '-index.htm' : doc)
    });
  }
  return relevantEvents(entries, now);
}
