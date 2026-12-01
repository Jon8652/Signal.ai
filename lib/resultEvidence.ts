import { eventDate } from './eventDates.ts';

export const metrics = ['revenue', 'margins', 'guidance'] as const;
export const comparisonPeriods = ['previousQuarter', 'yearAgo'] as const;
export type ComparisonPeriod = typeof comparisonPeriods[number];
type MetricValues = Partial<Record<typeof metrics[number], string>>;
export type Comparison = MetricValues & { sources: string[] };
export type ResultsSummary = MetricValues & { source: string; comparisons?: Partial<Record<ComparisonPeriod, Comparison>> };
export type ReleaseEvidence = { url: string; text: string };
const normal = (s: string) => s.replace(/\s+/g, ' ').trim();
const numbers = (s: string) => s.match(/\d+(?:[.,]\d+)*%?/g) || [];

export function summaryFromEvidence(raw: any, evidence: string, source: string): ResultsSummary {
  if (!raw || !metrics.every(k => Object.prototype.hasOwnProperty.call(raw, k))) throw Error('The model did not return the requested metrics.');
  const excerpt = normal(evidence);
  const result: ResultsSummary = { source };
  for (const key of metrics) {
    const field = raw[key];
    if (field == null) continue;
    if (typeof field.text !== 'string' || !field.text.trim() || field.text.length > 700 || typeof field.quote !== 'string') continue;
    const quote = normal(field.quote);
    if (quote.length < 8 || !excerpt.includes(quote)) continue;
    const direct = new Set(numbers(quote));
    if (numbers(field.text).every(n => direct.has(n))) result[key] = field.text.trim();
  }
  if (!metrics.some(k => result[k])) throw Error('No supported revenue, margin or guidance summary was available in the release text.');
  return result;
}

const quarterly = /\bquarter(?:ly)?\b|\bthree[ -]months?\b|\b(?:13|thirteen)[ -]weeks?\b|\bQ[1-4]\b|季度|三個月|三个月/i;
const periodWording = {
  previousQuarter: /\bsequential(?:ly)?\b|\bquarter[ -](?:on|over|to)[ -]quarter\b|\b(?:previous|prior|preceding) quarter\b|\bQoQ\b|環比|环比/i,
  yearAgo: /\byear[ -](?:on|over)[ -]year\b|\byear[ -]ago\b|\b(?:last|prior|previous) year\b|\byoy\b|同比/i,
};

function fiscalQuarter(period: any, sources: string[]) {
  if (!period || !Number.isInteger(period.source) || typeof period.date !== 'string' || typeof period.quote !== 'string') return;
  const quote = normal(period.quote), date = normal(period.date);
  if (!quarterly.test(quote) || !quote.includes(date) || !sources[period.source]?.includes(quote)) return;
  return eventDate(date)?.day;
}

// Quotes are checked against the numbered documents supplied to the model. An older release must
// identify the matching fiscal quarter, even if its publication date looked like a likely match.
export function comparisonsFromEvidence(raw: any, documents: ReleaseEvidence[]): ResultsSummary['comparisons'] {
  const comparisons: NonNullable<ResultsSummary['comparisons']> = {};
  const sources = documents.map(doc => normal(doc.text));
  const current = fiscalQuarter(raw?.currentQuarter, sources);
  if (!current || raw.currentQuarter.source !== 0) return comparisons;
  for (const period of comparisonPeriods) {
    const entry = raw[period];
    const past = fiscalQuarter(entry?.quarter, sources);
    const days = past ? (Date.parse(current) - Date.parse(past)) / 86400000 : 0;
    const matched = period === 'previousQuarter' ? days >= 76 && days <= 106 : days >= 350 && days <= 380;
    const urls = new Set<string>();
    const values: MetricValues = {};
    for (const metric of metrics) {
      const field = entry?.[metric];
      if (typeof field?.text !== 'string' || !field.text.trim() || field.text.length > 700 || !Array.isArray(field.evidence) ||
        !field.evidence.length || field.evidence.length > 4) continue;
      const refs: { source: number; quote: string }[] = field.evidence;
      if (!refs.every(r => r && Number.isInteger(r.source) && typeof r.quote === 'string' && normal(r.quote).length >= 8 &&
        sources[r.source]?.includes(normal(r.quote)))) continue;
      const direct = refs.every(r => r.source === 0) && refs.some(r => periodWording[period].test(r.quote));
      const dated = matched && refs.some(r => r.source === 0) && refs.some(r => r.source === entry.quarter.source) &&
        refs.every(r => r.source === 0 || r.source === entry.quarter.source) &&
        (entry.quarter.source !== 0 || refs.some(r => r.quote.includes(entry.quarter.date)));
      if (!direct && !dated) continue;
      const supported = new Set(refs.flatMap(r => numbers(r.quote)));
      if (!numbers(field.text).every(n => supported.has(n))) continue;
      values[metric] = field.text.trim();
      refs.forEach(r => urls.add(documents[r.source].url));
    }
    if (urls.size) comparisons[period] = { ...values, sources: [...urls] };
  }
  return comparisons;
}
