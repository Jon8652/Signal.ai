export type EventDate = { day: string; at?: number };
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const zones: Record<string, string> = {
  HKT: '+08:00', UTC: 'Z', GMT: 'Z', BST: '+01:00', CET: '+01:00', CEST: '+02:00',
  EST: '-05:00', EDT: '-04:00', PST: '-08:00', PDT: '-07:00', ET: 'America/New_York', PT: 'America/Los_Angeles'
};
export function validDay(day: string) {
  const n = Date.parse(day + 'T12:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === day;
}
// Keep undated times and all-day dates in the issuer's calendar. Convert only an actual zoned instant.
export function eventDate(text: string, monthFirst = false): EventDate | undefined {
  // Only interpret ambiguous numeric dates when the issuer calendar's format is known.
  if (monthFirst) text = text.replace(/\b(\d{1,2})\/(\d{1,2})\/(20\d\d)\b/g,
    (_, month: string, day: string, year: string) => year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0'));
  text = text.replace(/\b([ap])\.m\./gi, '$1m')
    .replace(/\bEastern Standard Time\b/gi, 'EST').replace(/\bEastern Daylight Time\b/gi, 'EDT').replace(/\bEastern Time\b/gi, 'ET')
    .replace(/\bPacific Standard Time\b/gi, 'PST').replace(/\bPacific Daylight Time\b/gi, 'PDT').replace(/\bPacific Time\b/gi, 'PT')
    .replace(/\b(?:Hong Kong|Beijing) (?:Time|Standard Time)\b/gi, 'HKT')
    .replace(/\b(?:GMT|UTC)\s*([+-])(\d{1,2})(?::?(\d{2}))?\b/gi,
      (_, sign: string, hours: string, minutes?: string) => sign + hours.padStart(2, '0') + ':' + (minutes || '00'));
  const m = text.match(/\b(20\d\d)-(\d\d)-(\d\d)\b|\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+(20\d\d)\b|\b(\d{1,2})\s+([A-Za-z]{3,9})\.?[,]?\s+(20\d\d)\b|\b(20\d\d)年(\d{1,2})月(\d{1,2})日/i)
    ?? text.match(/\b(20\d\d)-(\d\d)-(\d\d)(?=T)/);
  if (!m) return;
  const year = m[1] || m[6] || m[9] || m[10];
  const month = m[2] || m[11] || String(months.indexOf((m[4] || m[8]).slice(0, 3).toLowerCase()) + 1);
  const day = [year, month.padStart(2, '0'), (m[3] || m[5] || m[7] || m[12]).padStart(2, '0')].join('-');
  if (!validDay(day)) return;
  const time = text.slice((m.index ?? 0) + m[0].length).match(/^[\sT,–—@(-]*(?:at\s+)?(\d{1,2}):(\d\d)(?::(\d\d)(?:\.\d+)?)?\s*(am|pm)?\s*\(?(Z|[+-]\d{2}:?\d{2}|HKT|UTC|GMT|BST|CEST|CET|EST|EDT|PST|PDT|ET|PT)\b/i);
  if (!time) return { day };
  let hour = Number(time[1]);
  if (+time[2] > 59 || hour > 23 || (time[4] && (hour < 1 || hour > 12))) return { day };
  if (time[4]) hour = hour % 12 + (time[4].toLowerCase() === 'pm' ? 12 : 0);
  let zone = zones[time[5].toUpperCase()] ?? time[5].toUpperCase();
  if (zone.includes('/')) {
    const local = day + 'T' + String(hour).padStart(2, '0') + ':' + time[2];
    // Match the real timezone rules on the event date, including DST transitions.
    const f = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });
    const matches = (zone.endsWith('York') ? ['-04:00', '-05:00'] : ['-07:00', '-08:00']).filter(offset => {
      const parts = Object.fromEntries(f.formatToParts(new Date(local + offset)).map(p => [p.type, p.value]));
      return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute === local;
    });
    if (matches.length !== 1) return { day };
    zone = matches[0];
  }
  const at = Date.parse(day + 'T' + String(hour).padStart(2, '0') + ':' + time[2] + ':' + (time[3] || '00') + zone);
  return Number.isFinite(at) ? { day, at } : { day };
}
export function dateLabel(date: EventDate) {
  if (date.at === undefined) return new Date(date.day + 'T12:00:00Z').toLocaleDateString(undefined,
    { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) + ' · date only';
  return new Date(date.at).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}
