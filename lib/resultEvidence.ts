export const metrics = ['revenue', 'margins', 'guidance'] as const;
export type ResultsSummary = { source: string; revenue?: string; margins?: string; guidance?: string };
export function summaryFromEvidence(raw: any, evidence: string, source: string): ResultsSummary {
  if (!raw || !metrics.every(k => Object.prototype.hasOwnProperty.call(raw, k))) throw Error('The model did not return the requested metrics.');
  const normal = (s: string) => s.replace(/\s+/g, ' ').trim();
  const excerpt = normal(evidence);
  const result: ResultsSummary = { source };
  for (const key of metrics) {
    const field = raw[key];
    if (field == null) continue;
    if (typeof field.text !== 'string' || !field.text.trim() || field.text.length > 700 || typeof field.quote !== 'string') continue;
    const quote = normal(field.quote);
    if (quote.length < 8 || !excerpt.includes(quote)) continue;
    const numbers = (s: string) => s.match(/\d+(?:[.,]\d+)*%?/g) || [];
    const direct = new Set(numbers(quote));
    if (numbers(field.text).every(n => direct.has(n))) result[key] = field.text.trim();
  }
  if (!metrics.some(k => result[k])) throw Error('No supported revenue, margin or guidance summary was available in the release text.');
  return result;
}
