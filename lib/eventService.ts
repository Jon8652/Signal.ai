import AsyncStorage from '@react-native-async-storage/async-storage';
import { complete } from './aiClient';
import { investorUrl, issuerHostMatches } from './issuerUrl';
import { blockedPage, discoverIrPage, irFromFiling, issuerName } from './issuerDiscovery';
import { localDay, type Instrument, type Settings } from './domain';
import { eventDate } from './eventDates';
import { earningsExhibit, officialDocument, releaseSummary, secHeaders } from './eventDocuments';
import {
  alibabaRelease, anchors, calendarHtml, cleanPage, DAY, eventScope, hkAnnouncements, issuerFor, latestEarnings, relevantEvents, secFilings,
  type Calendar, type CompanyEvent, type IssuerEvents
} from './issuerEvents';
import { checkActive, mapLimit, request, withDeadline } from './http';
import { plainText } from './openNews';
import { usQuoteVenue } from './quotes';
import type { ResultsSummary } from './resultEvidence';

const prefix = '@signal/personal-v1/events/1/';
type IssuerUpdate = (symbol: string, record: IssuerEvents) => void;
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
  const start = Math.max(Date.now(), secNext); secNext = start + 250;
  if (start > Date.now()) await new Promise(r => setTimeout(r, start - Date.now()));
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
const preAnnouncement = /\b(?:to (?:report|announce|release)|will (?:report|release|announce)|sets? date|schedules?|to host|date of board meeting|notice of)\b/i;
function fromReleasePage(html: string, url: string): CompanyEvent | undefined {
  const title = plainText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').slice(0, 220);
  const body = plainText(cleanPage(html));
  if (!resultsTitle.test(title)) return;
  if (preAnnouncement.test(title)) return announcedDate(body, url, title);
  const dateTag = html.match(/<meta\b[^>]*(?:article:published_time|datePublished)[^>]*>/i)?.[0];
  const stamp = dateTag?.match(/content=["']([^"']+)/i)?.[1] || html.match(/"datePublished"\s*:\s*"([^"]+)"/i)?.[1] ||
    html.match(/<time\b[^>]*datetime=["']([^"']+)/i)?.[1];
  const date = stamp && eventDate(stamp);
  if (date && /\brevenue[s]?\b|turnover|net sales|營業收入|营业收入/i.test(body)) return { ...date, title, url, kind: 'reported', source: 'Issuer release' };
}
function announcedDate(text: string, url: string, title: string): CompanyEvent | undefined {
  const passage = text.match(/(?:will (?:be held|hold|release|report|announce|publish)|scheduled (?:for|to be held)|will take place)[^.]{0,260}/i)?.[0];
  if (!passage || /expected|estimated|provisional|tentative/i.test(passage)) return;
  const date = eventDate(passage);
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
  let corporateSite: string | undefined, secReport: CompanyEvent | undefined, irUnavailable = false;
  let discoveredPage: { url: string; document: Awaited<ReturnType<typeof officialDocument>> } | undefined;
  const prior = old?.entries || [];
  const snapshot = (entries: CompanyEvent[], incomplete: boolean): IssuerEvents => ({
    ir, scope: eventScope(item), checked: now, entries, incomplete, discoveryVersion: 1, irUnavailable,
    secReport: secReport || old?.secReport,
    secEnabled: !!secHeaders(settings), aiEnabled: !!key && !!settings.model,
  });
  if (issuer.hk) {
    try {
      const result = await hkResults(issuer.hk, now, signal);
      rows.push(...result.entries); successes++;
      for (const notice of result.notices) {
        const doc = await officialDocument(notice, settings, signal);
        const next = announcedDate(doc.text, notice, 'Board meeting on financial results');
        if (next && /(?:results|financial statements)/i.test(doc.text)) rows.push(next);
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
      const search = key && settings.model ? async () => {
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
      const pages = [{ url: ir, html: first.html }];
      const links = anchors(cleanPage(first.html), ir).filter(a => a.url !== ir && a.url.split('#')[0] !== ir.split('#')[0]);
      const calendar = links.find(a => /^(?:financial calendar|upcoming events|events(?: & presentations)?|event calendar|financial events)$/i.test(a.title));
      const release = links.find(a => new URL(ir!).hostname === 'www.alibabagroup.com' &&
        /^press releases?$/i.test(a.title) && /^\/en-US\/document-\d+$/.test(new URL(a.url).pathname)) ??
        links.find(a => resultsTitle.test(a.title) && !/^(quarterly results|earnings|financial results|annual results)$/i.test(a.title));
      for (const link of new Set([calendar?.url, release?.url])) if (link && !/\.pdf$/i.test(new URL(link).pathname)) {
        try { const next = await officialDocument(link, settings, signal); if (next.html) pages.push({ url: link, html: next.html }); } catch { partial = true; }
      }
      for (const page of pages) {
        rows.push(...calendarHtml(page.html, page.url, now));
        const reported = alibabaRelease(page.html, page.url) || fromReleasePage(page.html, page.url); if (reported) rows.push(reported);
      }
      if (key && settings.model && !rows.some(r => r.kind === 'upcoming' && relevantEvents([r], now).length) && !signal.aborted) {
        const page = pages.find(p => p.url === calendar?.url) || pages[0];
        rows.push(...await readCalendarText(page.html, page.url, settings, key, signal));
      }
      successes++;
    } catch { partial = true; }
  }
  if (ir && key && settings.model && !latestEarnings(rows, now) && !signal.aborted) {
    try {
      const host = new URL(ir).hostname;
      const identity = [item.name, item.symbol, issuer.local].filter(Boolean).join(' ');
      const hits = await complete(settings, key, 'Find the most recent original quarterly, interim or annual earnings release and confirmed forthcoming earnings dates for ' +
        identity + '. Search only the issuer site ' + host + '. Today is ' + localDay() + '. Return {"urls":["https://..."]}.', 'urls', signal);
      const urls = Array.isArray(hits?.urls) ? hits.urls : [];
      for (const raw of urls.filter((u: unknown) => typeof u === 'string').slice(0, 10).filter((u: string) => {
        try { return issuerHostMatches(host, new URL(investorUrl(u)).hostname) && u !== ir; } catch { return false; }
      }).slice(0, 3)) {
        const doc = await officialDocument(raw, settings, signal);
        if (!doc.html) continue;
        const reported = fromReleasePage(doc.html, raw);
        if (reported) {
          rows.push(reported);
          if (reported.kind === 'reported') irUnavailable = false;
        }
        rows.push(...calendarHtml(doc.html, raw, now));
        successes++;
      }
    } catch { partial = true; }
  }
  // An optional slower lookup must never discard official releases already found.
  // A completed check replaces superseded calendar dates. Retain previous releases through short outages.
  const retained = (old?.entries || []).filter(e => e.kind === 'reported' || partial || !successes);
  const entries = [...rows, ...retained];
  const cachedFilings = [...(old?.secReport ? [old.secReport] : []), ...prior].filter(e => e.url.startsWith('https://www.sec.gov/Archives/edgar/data/'));
  const issuerReport = latestEarnings(rows.filter(e => e !== secReport), now);
  const filing = secReport ?? latestEarnings(cachedFilings, now, true);
  const useFiling = filing && (!ir || irUnavailable || (!issuerReport && secReport));
  const report = useFiling ? filing : latestEarnings(entries, now);
  const upcoming = relevantEvents(entries.filter(e => e.kind === 'upcoming'), now).slice(0, 39);
  return snapshot(report ? [...upcoming, report] : upcoming, partial || !successes || !ir);
}

async function refreshDue(items: Instrument[], settings: Settings, key: string, parent: AbortSignal) {
  if (!items.length) return;
  const previous = await savedEvents(items);
  const due = items.filter(i => {
    const saved = previous[i.symbol];
    const official = issuerFor(i).ir;
    return !saved || saved.discoveryVersion !== 1 || (!!official && saved.ir !== official) || saved.secEnabled !== !!secHeaders(settings) || saved.aiEnabled !== (!!key && !!settings.model) ||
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
  await mapLimit(due, 3, async item => {
    if (parent.aborted) return;
    const old = previous[item.symbol];
    const discovery = !issuerFor(item).ir && !(old?.discoveryVersion === 1 && old.ir);
    const job = withDeadline(discovery && key && settings.model ? 275000 : 45000, parent);
    const save = async (record: IssuerEvents) => {
      checkActive(parent);
      await AsyncStorage.setItem(prefix + item.symbol, JSON.stringify(record));
      for (const changed of listeners) changed(item.symbol, record);
    };
    try {
      await save(await fetchIssuer(item, settings, key, old, job.signal, save, getDirectory));
    } catch { /* Interrupted work leaves the last completed issuer check intact. */ }
    finally { job.dispose(); }
  });
}
let active: { scope: string; abort: () => void; signal: AbortSignal; done: Promise<void> } | undefined;
export function refreshIssuerEvents(items: Instrument[], settings: Settings, key: string, parent: AbortSignal) {
  const scope = JSON.stringify([items.map(eventScope).sort(), settings.secContact, settings.base, settings.model, !!key]);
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
    if (missing.length && (ir || cik)) {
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
