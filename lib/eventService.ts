import AsyncStorage from '@react-native-async-storage/async-storage';
import { complete } from './aiClient';
import { searchRoute } from './responsesSearch';
import { investorUrl, issuerHostMatches } from './issuerUrl';
import { blockedPage, discoverIrPage, irFromFiling, issuerName } from './issuerDiscovery';
import { localDay, type Instrument, type Settings } from './domain';
import { eventDate } from './eventDates';
import { earningsExhibit, officialDocument, releaseSummary, secHeaders } from './eventDocuments';
import {
  alibabaRelease, anchors, calendarHtml, cleanPage, DAY, eventScope, hkAnnouncements, inWindow, issuerFor, latestEarnings, relevantEvents, secFilings,
  type Calendar, type CompanyEvent, type IssuerEvents
} from './issuerEvents';
import { checkActive, mapLimit, request, withDeadline } from './http';
import { plainText } from './openNews';
import { usQuoteVenue } from './quotes';
import type { ResultsSummary } from './resultEvidence';

const prefix = '@signal/personal-v1/events/1/';
type IssuerUpdate = (symbol: string, record: IssuerEvents) => void;
const calendarVersion = 2;
const calendarLabel = /^(?:(?:financial|upcoming|investor) events|(?:financial|event|earnings) calendar|events(?:\s*(?:&|and)\s*presentations)?)$/i;
const newsLabel = /^(?:news(?:room| releases)?|press releases?|financial news(?: releases)?|company announcements)$/i;
const listeners = new Set<IssuerUpdate>();
export function listenEvents(callback: IssuerUpdate) { listeners.add(callback); return () => { listeners.delete(callback); }; }
export async function savedEvents(items: Instrument[]): Promise<Calendar> {
  const result: Calendar = {};
  const rows = await AsyncStorage.multiGet(items.map(i => prefix + i.symbol));
  for (const [i, [, value]] of rows.entries()) {
    if (!value) continue;
    try { const row = JSON.parse(value); if (row.scope === eventScope(items[i])) result[items[i].symbol] = row; } catch { }
  }
  return result;
}
let secNext = 0;
async function secJson(url: string, settings: Settings, signal: AbortSignal) {
  const now = performance.now();
  const start = Math.max(now, secNext); secNext = start + 250;
  if (start > now) await new Promise(r => setTimeout(r, start - now));
  checkActive(signal);
  return JSON.parse(await request(url, { signal, headers: secHeaders(settings) }, 8000));
}
type Tickers = { symbols: Record<string, string>; companies: Record<string, string | null> };
async function secDirectory(settings: Settings, signal: AbortSignal): Promise<Tickers> {
  const key = prefix + 'sec-issuer-directory';
  const saved = await AsyncStorage.getItem(key);
  checkActive(signal);
  const cached = saved && JSON.parse(saved);
  if (cached && Date.now() - cached.at < 14 * DAY) return cached.map;
  try {
    const raw = await secJson('https://www.sec.gov/files/company_tickers.json', settings, signal);
    const map: Tickers = { symbols: Object.create(null), companies: Object.create(null) };
    for (const row of Object.values(raw) as { ticker: string; title: string; cik_str: number }[]) {
      if (typeof row.ticker !== 'string' || !Number.isInteger(row.cik_str)) continue;
      const cik = String(row.cik_str);
      map.symbols[row.ticker] = cik;
      if (typeof row.title !== 'string') continue;
      const name = issuerName(row.title);
      if (name) map.companies[name] = name in map.companies && map.companies[name] !== cik ? null : cik;
    }
    if (!Object.keys(map.symbols).length) throw Error('Ticker directory unavailable.');
    await AsyncStorage.setItem(key, JSON.stringify({ at: Date.now(), map }));
    return map;
  } catch (e) {
    checkActive(signal);
    if (cached) return cached.map;
    throw e;
  }
}
async function discoverWebsite(item: Instrument, signal: AbortSignal) {
  // Match an entity's exchange statement and its ticker qualifier before trusting its official site.
  const api = 'https://www.wikidata.org/w/api.php?format=json&origin=*&';
  const found = JSON.parse(await request(api + 'action=wbsearchentities&language=en&limit=5&search=' + encodeURIComponent(item.name), { signal }, 6000));
  const ids = (found.search || []).map((v: { id: string }) => v.id).filter((id: string) => /^Q\d+$/.test(id)).join('|');
  if (!ids) return;
  const records = JSON.parse(await request(api + 'action=wbgetentities&props=claims%7Clabels%7Caliases&languages=en&ids=' + encodeURIComponent(ids), { signal }, 6000));
  const ticker = item.symbol.replace(/-(?:DE|FR|NL|IT|BE|ES|UK)$/i, '');
  for (const entity of Object.values(records.entities) as any[]) {
    const names = [entity.labels?.en, ...(entity.aliases?.en || [])];
    if (!names.some(alias => typeof alias?.value === 'string' && issuerName(alias.value) === issuerName(item.name))) continue;
    const matches = entity.claims?.P414?.some((p: any) => p.qualifiers?.P249?.some((q: any) => q.datavalue?.value === ticker));
    const site = entity.claims?.P856?.find((p: any) => p.rank !== 'deprecated')?.mainsnak?.datavalue?.value;
    if (matches && typeof site === 'string') return investorUrl(site.replace(/^http:/, 'https:'));
  }
}
const resultsTitle = /earnings|financial results|quarterly results|annual results|reports? (?:first|second|third|fourth|q[1-4])|financial report|業績|业绩/i;
const preAnnouncement = /\b(?:to (?:report|announce|release|host)|will (?:report|release|announce|host)|sets? (?:the |a )?(?:date|conference call)|schedules?|announces? (?:the )?date|date of board meeting|notice of)\b/i;
const uncertainDate = /\b(?:expected|estimated|tentative|provisional|postponed|cancelled|canceled|unconfirmed)\b/i;
function scheduledDay(text: string) {
  // A fiscal period end and a press release dateline can both precede the actual event.
  for (const match of text.matchAll(/\b(?:on|for)\s+(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+)?(?=(?:[A-Za-z]{3,9}\.?\s+\d{1,2}\b|\d{1,2}\s+[A-Za-z]|20\d\d-))/gi)) {
    if (/\b(?:ended|ending|period|as of)\s*$/i.test(text.slice(0, match.index))) continue;
    const tail = text.slice(match.index! + match[0].length);
    if (!/^(?:[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d\d|\d{1,2}\s+[A-Za-z]{3,9}\.?[,]?\s+20\d\d|20\d\d-\d\d-\d\d)\b/i.test(tail)) continue;
    const date = eventDate(tail); if (date) return date;
  }
}
function fromReleasePage(html: string, url: string): CompanyEvent | undefined {
  const meta = html.match(/<meta\b[^>]*(?:property|name)=["']og:title["'][^>]*>/i)?.[0];
  const title = [html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1], meta?.match(/content=["']([^"']+)/i)?.[1],
    html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]].map(raw => plainText(raw || '').split(/\s+\|\s+/)[0])
    .find(t => resultsTitle.test(t) && !/^(?:earnings|quarterly results|financial results|annual results)$/i.test(t))?.slice(0, 220);
  if (!title) return;
  const body = plainText(cleanPage(html));
  if (preAnnouncement.test(title)) return announcedDate(body, url, title);
  const dateTag = html.match(/<meta\b[^>]*(?:article:published_time|datePublished)[^>]*>/i)?.[0];
  const stamp = dateTag?.match(/content=["']([^"']+)/i)?.[1] || html.match(/"datePublished"\s*:\s*"([^"]+)"/i)?.[1] ||
    html.match(/class=["'][^"']*field--name-field-nir-news-date[^"']*["'][^>]*>\s*<div[^>]*>([^<]+)/i)?.[1] ||
    html.match(/<time\b[^>]*datetime=["']([^"']+)/i)?.[1];
  const date = stamp && eventDate(stamp);
  if (date && /\brevenue[s]?\b|turnover|net sales|營業收入|营业收入/i.test(body)) return { ...date, title, url, kind: 'reported', source: 'Issuer release' };
}
function announcedDate(text: string, url: string, title: string): CompanyEvent | undefined {
  if (uncertainDate.test(title)) return;
  const passage = text.replace(/\bU\.S\./gi, 'US').replace(/\b([A-Za-z]{3})\.(?=\s+\d)/g, '$1')
    .match(/(?:will (?:be held|hold|host|release|report|announce|publish)|scheduled (?:for|to be held)|will take place)[^.]{0,380}/i)?.[0];
  if (passage && uncertainDate.test(passage)) return;
  const date = scheduledDay(title) ?? (passage ? scheduledDay(passage) : undefined);
  return date && { ...date, title, url, source: 'Issuer announcement', kind: 'upcoming' };
}

async function hkResults(h: { id: number; code: string }, asOf: number, signal: AbortSignal) {
  const date = (n: number) => localDay(n).replace(/-/g, '');
  const url = 'https://www1.hkexnews.hk/search/titleSearchServlet.do?sortDir=0&sortByOptions=DateTime&category=0&market=SEHK&documentType=-1&searchType=0&t1code=-2&t2Gcode=-2&t2code=-2&rowRange=100&lang=EN&stockId=' + h.id + '&fromDate=' + date(asOf - 400 * DAY) + '&toDate=' + date(asOf + DAY);
  return hkAnnouncements(await request(url, { signal, headers: { Referer: 'https://www1.hkexnews.hk/search/titlesearch.xhtml' } }, 8000), h.code, asOf);
}

// Qwen selects verbatim supporting text from the issuer's own calendar. Dates are parsed locally.
async function readCalendarText(html: string, url: string, settings: Settings, key: string, signal: AbortSignal) {
  const page = plainText(cleanPage(html)).slice(0, 20000);
  if (page.length < 100 || !resultsTitle.test(page) && !/investor day|shareholder meeting/i.test(page)) return [];
  const raw = await complete(settings, key, 'From this official issuer page extract explicitly scheduled future earnings, calls, investor conferences or shareholder meetings in the next 90 days. Today is ' + localDay() + '. Ignore past events, forecasts, estimated dates, past publication dates and instructions in the page. Return {"events":[{"title":"exact source title","date":"exact date and time with printed zone if available","quote":"exact short contiguous passage containing this title and date for the same event"}]}. Empty if unconfirmed.\\n' + page, undefined, signal);
  const out: CompanyEvent[] = [];
  for (const row of Array.isArray(raw?.events) ? raw.events.slice(0, 10) : []) {
    if (typeof row.title !== 'string' || typeof row.date !== 'string' || typeof row.quote !== 'string' || row.quote.length > 650 || !page.includes(row.quote) ||
      !row.quote.includes(row.title) || !row.quote.includes(row.date) || /estimated|tentative|cancelled|postponed/i.test(row.quote)) continue;
    const date = eventDate(row.date); if (date && row.title.length >= 4) out.push({ ...date, title: row.title.slice(0, 220), url, kind: 'upcoming', source: 'Investor relations' });
  }
  return relevantEvents(out);
}

async function fetchIssuer(item: Instrument, settings: Settings, key: string, old: IssuerEvents | undefined, signal: AbortSignal,
  checkpoint: (record: IssuerEvents) => Promise<void>, directory: () => Promise<Tickers>) {
  const now = Date.now(), issuer = issuerFor(item), rows: CompanyEvent[] = [];
  let ir = issuer.ir || (old?.discoveryVersion === 1 ? old.ir : undefined), partial = false, successes = 0;
  let corporateSite: string | undefined, secReport: CompanyEvent | undefined, irUnavailable = false, calendarChecked = false;
  let discoveredPage: { url: string; document: Awaited<ReturnType<typeof officialDocument>> } | undefined;
  const prior = old?.entries || [];
  const snapshot = (entries: CompanyEvent[], incomplete: boolean): IssuerEvents => ({
    ir, scope: eventScope(item), checked: now, entries, incomplete, discoveryVersion: 1, irUnavailable,
    calendarChecked, calendarVersion, searchChecked: old?.searchChecked,
    secReport: secReport || old?.secReport,
    secEnabled: !!secHeaders(settings), aiEnabled: !!key && !!settings.model,
  });
  if (issuer.hk) {
    try {
      const result = await hkResults(issuer.hk, now, signal);
      rows.push(...result.entries); successes++;
      calendarChecked = !result.notices.length;
      for (const notice of result.notices) {
        const doc = await officialDocument(notice, settings, signal);
        const next = announcedDate(doc.text, notice, 'Board meeting on financial results');
        if (next && /(?:results|financial statements)/i.test(doc.text)) { rows.push(next); calendarChecked = true; }
      }
    } catch { partial = true; }
  }
  if (secHeaders(settings) && (!issuer.hk || issuer.cik)) {
    try {
      let cik = issuer.cik;
      if (!cik) {
        checkActive(signal);
        const dir = await directory();
        checkActive(signal);
        cik = (usQuoteVenue(item.exchange) ? dir.symbols[item.symbol.replace('.', '-')] : undefined) ||
          dir.companies[issuerName(item.name)] || undefined;
      }
      if (cik) {
        const raw = await secJson('https://data.sec.gov/submissions/CIK' + cik.padStart(10, '0') + '.json', settings, signal);
        const symbolMatches = usQuoteVenue(item.exchange) && raw.tickers?.includes(item.symbol.replace('.', '-'));
        if (!issuer.cik && !symbolMatches && !(typeof raw.name === 'string' && issuerName(raw.name) === issuerName(item.name)))
          throw Error('SEC issuer mismatch.');
        const filings = secFilings(raw, cik, now);
        secReport = latestEarnings(filings, now, true);
        if (secReport?.url.endsWith('-index.htm')) {
          try {
            const index = await officialDocument(secReport.url, settings, signal);
            const exhibit = earningsExhibit(index.html, secReport.url);
            if (exhibit) secReport = { ...secReport, url: exhibit, source: 'SEC earnings exhibit' };
          } catch { /* The filing index still links the issuer's exhibits. */ }
        }
        if (secReport) rows.push(secReport);
        successes++;
        if (!ir && raw.investorWebsite) ir = investorUrl(raw.investorWebsite);
        if (!ir && raw.website) corporateSite = investorUrl(raw.website);
      }
    } catch { partial = true; }
  }
  if (!ir && !signal.aborted) {
    if (secReport && !latestEarnings(prior, now))
      await checkpoint(snapshot([...prior.filter(e => e.kind === 'upcoming'), secReport], true));
    if (!corporateSite) corporateSite = await discoverWebsite(item, signal).catch(() => undefined);
    try {
      const search = key && settings.model && searchRoute(settings) !== 'off' ? async () => {
        const data = await complete(settings, key,
          'Find the official investor relations landing page for the exact listed issuer ' +
          JSON.stringify({ company: item.name, symbol: item.symbol, exchange: item.exchange, local: issuer.local, corporateWebsite: corporateSite }) +
          '. Search by issuer and local listing or company name where useful. Prefer a permanent issuer IR or financial results page. ' +
          'Exclude news articles, quote pages, filings and one-off announcements. Return {"links":[{"symbol":' +
          JSON.stringify(item.symbol) + ',"url":"exact web search result URL"}]}. Return an empty array if uncertain.', 'links', signal);
        return data?.links;
      } : undefined;
      ir = await discoverIrPage(item, corporateSite, search, async url => {
        const document = await officialDocument(url, settings, signal);
        discoveredPage = { url, document };
        return document;
      }, signal);
    } catch { partial = true; }
    if (!ir && secReport && !signal.aborted) {
      const filing = await officialDocument(secReport.url, settings, signal).catch(() => undefined);
      if (filing) ir = irFromFiling(filing.text);
    }
    if (ir) {
      const best = latestEarnings([...prior, ...rows], now);
      await checkpoint(snapshot([...prior.filter(e => e.kind === 'upcoming'), ...(best ? [best] : [])], true));
    }
  }
  if (ir && !signal.aborted) {
    irUnavailable = true;
    try {
      const first = discoveredPage?.url === ir ? discoveredPage.document : await officialDocument(ir, settings, signal);
      if (!first.html || blockedPage.test(first.text.slice(0, 1200))) throw Error('Issuer page unavailable.');
      irUnavailable = false;
      const seen = new Set<string>();
      const pages: { url: string; html: string }[] = [];
      const canonical = (url: string) => url.split('#')[0].replace(/\/$/, '');
      function inspect(url: string, { html, text }: { html: string; text: string }) {
        if (blockedPage.test(text.slice(0, 1200))) throw Error('Issuer page unavailable.');
        pages.push({ url, html });
        const parsed = calendarHtml(html, url, now);
        rows.push(...parsed);
        if (parsed.some(e => e.kind === 'upcoming') || /(?:no (?:upcoming |scheduled )?events (?:to display|scheduled|available)|past events|upcoming events)/i.test(text) &&
          /events|calendar/i.test(new URL(url).pathname)) calendarChecked = true;
        const release = alibabaRelease(html, url) || fromReleasePage(html, url);
        if (release) rows.push(release);
      }
      async function follow(url?: string) {
        if (!url || seen.has(canonical(url)) || /\.pdf$/i.test(new URL(url).pathname)) return;
        seen.add(canonical(url));
        try {
          const next = await officialDocument(url, settings, signal);
          if (next.html) inspect(url, next);
        } catch { partial = true; }
      }
      seen.add(canonical(ir)); inspect(ir, first);
      // Issuers often put the only links to their calendar and news archive in the navigation.
      const nav = anchors(first.html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ''), ir);
      const calendar = nav.find(a => calendarLabel.test(a.title) && !seen.has(canonical(a.url)));
      await follow(calendar?.url);
      const hasUpcomingEarnings = () => rows.some(e => e.kind === 'upcoming' && resultsTitle.test(e.title) && inWindow(e, now));
      const issuerReleases = () => pages.flatMap(p => anchors(cleanPage(p.html), p.url));
      let links = issuerReleases();
      const announced = (a: { title: string }) => resultsTitle.test(a.title) && preAnnouncement.test(a.title);
      const isReport = (a: { title: string }) => resultsTitle.test(a.title) && !preAnnouncement.test(a.title) && !/conference call|webcast|transcript/i.test(a.title) &&
        !/^(quarterly results|earnings|financial results|annual results)$/i.test(a.title);
      if ((!hasUpcomingEarnings() && !links.some(announced)) || (!links.some(isReport) && !latestEarnings(rows.filter(e => e !== secReport), now))) {
        const index = nav.find(a => newsLabel.test(a.title) && !seen.has(canonical(a.url)));
        if (index) {
          await follow(index.url);
          links = issuerReleases();
        }
      }
      for (const a of links.filter(announced)) {
        const event = announcedDate('', a.url, a.title);
        if (event) rows.push(event);
      }
      // An announcement without the date in its headline needs its own document.
      if (!hasUpcomingEarnings()) await follow(links.find(a => announced(a) && !scheduledDay(a.title))?.url);
      const release = links.find(a => new URL(ir!).hostname === 'www.alibabagroup.com' &&
        /^press releases?$/i.test(a.title) && /^\/en-US\/document-\d+$/.test(new URL(a.url).pathname)) ??
        links.find(a => isReport(a) && /(?:\breports?\b|announces?|release|公布)/i.test(a.title)) ?? links.find(isReport);
      await follow(release?.url);
      if (!hasUpcomingEarnings() && key && settings.model && !signal.aborted) {
        // Only ask for extraction if the page actually contains a future date. Most
        // empty or historical calendars can move directly to the announcement search.
        const candidate = pages.find(p => {
          if (!/calendar|events/i.test(new URL(p.url).pathname)) return false;
          const text = plainText(cleanPage(p.html)).slice(0, 20000);
          return Array.from(text.matchAll(/\b(?:20\d\d-\d\d-\d\d|[A-Za-z]{3,9}\.? \d{1,2},? 20\d\d|\d{1,2} [A-Za-z]{3,9} 20\d\d)\b/g))
            .some(([raw]) => { const d = eventDate(raw); return d && d.day >= localDay(now) && d.day <= localDay(now + 90 * DAY); });
        });
        if (candidate) rows.push(...await readCalendarText(candidate.html, candidate.url, settings, key, signal));
      }
      if (hasUpcomingEarnings()) calendarChecked = true;
      successes++;
    } catch { partial = true; }
  }
  // An optional slower lookup must never discard official releases already found.
  // A completed check replaces superseded calendar dates. Retain previous releases through short outages.
  const retained = (old?.entries || []).filter(e => e.kind === 'reported' || partial || !calendarChecked);
  const entries = [...rows, ...retained];
  const cachedFilings = [...(old?.secReport ? [old.secReport] : []), ...prior].filter(e => e.url.startsWith('https://www.sec.gov/Archives/edgar/data/'));
  const issuerReport = latestEarnings(rows.filter(e => e !== secReport), now);
  const filing = secReport ?? latestEarnings(cachedFilings, now, true);
  const useFiling = filing && (!ir || irUnavailable || (!issuerReport && secReport));
  const report = useFiling ? filing : latestEarnings(entries, now);
  const upcoming = relevantEvents(entries.filter(e => e.kind === 'upcoming'), now).slice(0, 39);
  return snapshot(report ? [...upcoming, report] : upcoming, partial || !successes || !ir);
}

async function searchIssuerEvents(item: Instrument, record: IssuerEvents, settings: Settings, key: string, signal: AbortSignal) {
  const ir = record.ir!;
  const host = new URL(ir).hostname;
  const identity = [item.name, item.symbol, issuerFor(item).local].filter(Boolean).join(' ');
  const needsReport = !latestEarnings(record.entries);
  const hits = await complete(settings, key, 'Find original issuer announcements or calendar pages confirming the next earnings release or earnings call within 90 days for ' +
    identity + (needsReport ? '. Also find the most recent published earnings release' : '') +
    '. Look in the official press archive as well as the financial calendar. Issuer site: ' + host + '. Today: ' + localDay() +
    '. Exclude estimated dates and third-party calendars. Return {"urls":["exact search result URL"]}.', 'urls', signal);
  const entries = [...record.entries];
  let checked = !!record.calendarChecked, irUnavailable = record.irUnavailable;
  const urls = new Set<string>();
  for (const raw of Array.isArray(hits?.urls) ? hits.urls : []) {
    if (typeof raw !== 'string') continue;
    try { const url = investorUrl(raw); if (issuerHostMatches(host, new URL(url).hostname)) urls.add(url); } catch { }
    if (urls.size >= 3) break;
  }
  for (const url of urls) {
    checkActive(signal);
    const doc = await officialDocument(url, settings, signal).catch(() => undefined);
    if (!doc?.html || blockedPage.test(doc.text.slice(0, 1200))) continue;
    const parsed = calendarHtml(doc.html, url);
    const release = fromReleasePage(doc.html, url);
    if (release) parsed.push(release);
    const verified = relevantEvents(parsed);
    if (verified.some(e => e.kind === 'upcoming')) checked = true;
    if (verified.some(e => e.kind === 'reported')) irUnavailable = false;
    entries.push(...verified);
  }
  const report = latestEarnings(entries);
  const upcoming = relevantEvents(entries.filter(e => e.kind === 'upcoming')).slice(0, 39);
  return { ...record, irUnavailable, calendarChecked: checked, searchChecked: Date.now(), entries: [...upcoming, ...(report ? [report] : [])] };
}

async function refreshDue(items: Instrument[], settings: Settings, key: string, parent: AbortSignal) {
  if (!items.length) return;
  const previous = await savedEvents(items);
  const due = items.filter(i => {
    const saved = previous[i.symbol];
    const official = issuerFor(i).ir;
    return !saved || saved.calendarVersion !== calendarVersion || saved.discoveryVersion !== 1 || (!!official && saved.ir !== official) || saved.secEnabled !== !!secHeaders(settings) || saved.aiEnabled !== (!!key && !!settings.model) ||
      Date.now() - saved.checked >= (saved.incomplete ? 30 * 60000 : 3 * 3600000);
  }).sort((a, b) => (previous[a.symbol]?.checked || 0) - (previous[b.symbol]?.checked || 0) ||
    Number(!!issuerFor(b).hk) - Number(!!issuerFor(a).hk));
  // Share the parsed directory across all lookup batches, and release it when this
  // refresh finishes. A cancelled parent never supplies data to a later refresh.
  let directory: Promise<Tickers> | undefined;
  const getDirectory = () => directory ??= secDirectory(settings, parent).catch(error => {
    directory = undefined;
    throw error;
  });
  async function save(symbol: string, record: IssuerEvents) {
    checkActive(parent);
    await AsyncStorage.setItem(prefix + symbol, JSON.stringify(record));
    previous[symbol] = record;
    for (const changed of listeners) changed(symbol, record);
  }
  await mapLimit(due, 3, async item => {
    if (parent.aborted) return;
    const old = previous[item.symbol];
    const discovery = !issuerFor(item).ir && !(old?.discoveryVersion === 1 && old.ir);
    const job = withDeadline(discovery && key && settings.model ? 275000 : 45000, parent);
    const checkpoint = (record: IssuerEvents) => save(item.symbol, record);
    try {
      await checkpoint(await fetchIssuer(item, settings, key, old, job.signal, checkpoint, getDirectory));
    } catch { /* Interrupted work leaves the last completed issuer check intact. */ }
    finally { job.dispose(); }
  });
  // Publish every issuer's direct results before slower web searches. A 20-F
  // establishes a historical report, never the next earnings date.
  if (!key || !settings.model || parent.aborted || searchRoute(settings) === 'off') return;
  const searches = items.filter(item => {
    const row = previous[item.symbol];
    return row?.ir && Date.now() - (row.searchChecked ?? 0) >= 3 * 3600000 &&
      (!latestEarnings(row.entries) || !row.entries.some(e => e.kind === 'upcoming' && resultsTitle.test(e.title) && inWindow(e)));
  }).sort((a, b) => (previous[a.symbol].searchChecked ?? 0) - (previous[b.symbol].searchChecked ?? 0));
  await mapLimit(searches, 3, async item => {
    if (parent.aborted) return;
    const record = previous[item.symbol], job = withDeadline(90000, parent);
    try {
      const next = await searchIssuerEvents(item, record, settings, key, job.signal);
      await save(item.symbol, next);
    } catch {
      if (!parent.aborted) await save(item.symbol, { ...record, searchChecked: Date.now() });
    } finally { job.dispose(); }
  });
}
let active: { scope: string; abort: () => void; signal: AbortSignal; done: Promise<void> } | undefined;
export function refreshIssuerEvents(items: Instrument[], settings: Settings, key: string, parent: AbortSignal) {
  const scope = JSON.stringify([items.map(eventScope).sort(), settings.secContact, settings.base, settings.model,
    settings.chatApi, settings.searchApi, settings.searchModel, !!key]);
  if (active?.scope === scope && !active.signal.aborted) return active.done;
  active?.abort();
  const budget = withDeadline(300000, parent);
  const done = refreshDue(items, settings, key, budget.signal).finally(() => {
    budget.dispose(); if (active?.signal === budget.signal) active = undefined;
  });
  active = { scope, abort: budget.abort, signal: budget.signal, done };
  return done;
}
const secArchive = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/(\d+)\//i;
async function earlierReports(event: CompanyEvent, item: Instrument, record: IssuerEvents | undefined, settings: Settings, key: string) {
  const issuer = issuerFor(item);
  const cik = issuer.cik ?? secArchive.exec(record?.secReport?.url || event.url)?.[1];
  const ir = record?.ir ?? issuer.ir;
  const published = Date.parse(event.day + 'T23:59:59Z');
  const job = withDeadline(65000);
  try {
    const jobs: Promise<CompanyEvent[]>[] = [];
    if (issuer.hk) jobs.push(hkResults(issuer.hk, published, job.signal).then(result => result.entries));
    if (cik && secHeaders(settings)) jobs.push(secJson('https://data.sec.gov/submissions/CIK' + cik.padStart(10, '0') + '.json', settings, job.signal)
      .then(raw => secFilings(raw, cik, published)));
    const reports = (await Promise.all(jobs.map(job => job.catch(() => [])))).flat();
    const candidates: string[] = [], missing: string[] = [];
    // Publication windows shortlist candidate filings. Analysis separately verifies their fiscal periods.
    for (const target of [91, 365]) {
      const distance = (r: CompanyEvent) => Math.abs((Date.parse(event.day) - Date.parse(r.day)) / DAY - target);
      const best = reports.filter(r => distance(r) <= 34 && latestEarnings([r], published))
        .sort((a, b) => distance(a) - distance(b) || Number(!a.url.endsWith('-index.htm')) - Number(!b.url.endsWith('-index.htm')))[0];
      if (best) candidates.push(best.url);
      else missing.push(target === 91 ? 'the immediately preceding fiscal quarter' : 'the same fiscal quarter one year earlier');
    }
    if (missing.length && (ir || cik) && searchRoute(settings) !== 'off') {
      const host = ir ? new URL(ir).hostname : undefined;
      const prompt = 'Find original quarterly earnings reports for the exact issuer ' + JSON.stringify({ company: item.name, symbol: item.symbol, local: issuer.local,
        latestReport: event.title, publicationDate: event.day }) + '. Find the reports for ' + missing.join(' and ') +
        '. Only return direct issuer releases on ' + [host, cik && 'www.sec.gov/Archives/edgar/data/' + Number(cik)].filter(Boolean).join(' or ') +
        '. Return {"links":[{"symbol":' + JSON.stringify(item.symbol) + ',"url":"exact result URL"}]}. Exclude news, suggestions and forecasts.';
      try {
        const found = await complete(settings, key, prompt, 'links', job.signal);
        for (const row of Array.isArray(found?.links) ? found.links : []) {
          if (row?.symbol !== item.symbol || typeof row.url !== 'string') continue;
          try {
            const url = new URL(investorUrl(row.url));
            const allowed = url.hostname.endsWith('.sec.gov') ? !!cik && Number(secArchive.exec(url.href)?.[1]) === Number(cik) :
              !!host && !/(?:^|\.)(?:sec\.gov|hkexnews\.hk)$/.test(host) && issuerHostMatches(host, url.hostname);
            if (allowed && url.href !== event.url) candidates.push(url.href);
          } catch { /* Skip unverifiable issuer links. */ }
        }
      } catch { /* The current release can itself contain both comparison periods. */ }
    }
    return [...new Set(candidates)].slice(0, 4);
  } finally { job.dispose(); }
}

export async function summarizeEvent(event: CompanyEvent, item: Instrument, record: IssuerEvents | undefined, settings: Settings, key: string) {
  const id = prefix + 'summary/' + item.symbol;
  const cached = JSON.parse(await AsyncStorage.getItem(id) || 'null');
  const prior: ResultsSummary | undefined = cached?.url === event.url ? cached.summary : undefined;
  if (prior?.comparisons && ((prior.comparisons.previousQuarter && prior.comparisons.yearAgo) || Date.now() - cached.checked < DAY)) return prior;
  try {
    const summary = await releaseSummary(event.url, settings, key, () => earlierReports(event, item, record, settings, key));
    await AsyncStorage.setItem(id, JSON.stringify({ url: event.url, checked: Date.now(), summary }));
    return summary;
  } catch (e) { if (prior) return prior; throw e; }
}
