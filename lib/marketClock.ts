type MarketMinute = { date: string; minute: number; weekday: string };
const zones = new Map<string, { formatter: Intl.DateTimeFormat; minutes: Map<number, MarketMinute> }>();

// A quote batch shares its observation time and often several trade minutes.
// Reuse the exchange-local calendar fields across prices, session checks and the heatmap.
export function marketClock(time: number, zone: string): MarketMinute {
  let state = zones.get(zone);
  if (!state) {
    state = {
      formatter: new Intl.DateTimeFormat('en-US', {
        timeZone: zone, weekday: 'short', month: '2-digit', day: '2-digit', year: 'numeric',
        hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
      }),
      minutes: new Map(),
    };
    zones.set(zone, state);
  }
  const minuteKey = Math.floor(time / 60000);
  const saved = state.minutes.get(minuteKey);
  if (saved) return saved;
  const parts = Object.fromEntries(state.formatter.formatToParts(time).map(part => [part.type, part.value]));
  const value = { date: parts.year + '-' + parts.month + '-' + parts.day, weekday: parts.weekday,
    minute: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
  if (state.minutes.size >= 128) state.minutes.delete(state.minutes.keys().next().value!);
  state.minutes.set(minuteKey, value);
  return value;
}
