// Core hours in New York minutes. Android uses the same calendar as the
// notification worker. The portable fallback is for web and Node.
let nativeClose: ((day: string) => number) | undefined;
const cache = new Map<string, number>();
export function useSessionCalendar(close: (day: string) => number) {
  nativeClose = close;
  cache.clear();
}
export function usCloseMinute(day: string) {
  let end = cache.get(day);
  if (end === undefined) {
    end = nativeClose ? nativeClose(day) : portableClose(day);
    if (cache.size >= 512) cache.clear();
    cache.set(day, end);
  }
  return end;
}

function portableClose(day: string) {
  const date = new Date(day + 'T12:00Z');
  const y = date.getUTCFullYear(), m = date.getUTCMonth() + 1, d = date.getUTCDate(), w = date.getUTCDay();
  if (!w || w === 6) return 0;
  const observed = (month: number, n: number) => m === month &&
    (d === n || (w === 5 && d === n - 1) || (w === 1 && d === n + 1));
  if (day === '2025-01-09' || (m === 1 && (d === 1 || (w === 1 && d === 2))) ||
      (w === 1 && ((m <= 2 && d >= 15 && d <= 21) || (m === 5 && d >= 25) || (m === 9 && d <= 7))) ||
      observed(6, 19) || observed(7, 4) || observed(12, 25) || (m === 11 && w === 4 && d >= 22 && d <= 28)) return 0;
  if (w === 5 && (m === 3 || m === 4)) {
    // Good Friday, two days before Gregorian Easter.
    const floor = Math.floor, a = y % 19, b = floor(y / 100), c = y % 100;
    const h = (19*a + b - floor(b/4) - floor((b - floor((b+8)/25) + 1)/3) + 15) % 30;
    const l = (32 + 2*(b%4) + 2*floor(c/4) - h - c%4) % 7;
    const p = h + l - 7*floor((a + 11*h + 22*l)/451) + 114;
    if (date.getTime() === Date.UTC(y, floor(p/31)-1, p%31-1, 12)) return 0;
  }
  return (m === 7 && d === 3) || (m === 12 && d === 24) || (m === 11 && w === 5 && d >= 23 && d <= 29) ? 780 : 960;
}
