package app.signal.refresh

import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

// NYSE core equities session, including scheduled holidays and half days.
// https://www.nyse.com/trade/hours-calendars
internal object UsMarketCalendar {
  private val eastern = TimeZone.getTimeZone("America/New_York")
  internal const val FEED_DELAY = 16 * 60_000L
  data class Session(val day: String, val previous: String, val closeAt: Long)

  private fun dateId(c: Calendar) = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = eastern }.format(c.time)
  private fun calendar(time: Long) = Calendar.getInstance(eastern, Locale.US).apply { timeInMillis = time }
  private fun day(c: Calendar, offset: Int) = (c.clone() as Calendar).apply { add(Calendar.DATE, offset) }

  private fun goodFriday(year: Int): String {
    // Gregorian computus (Meeus/Jones/Butcher).
    val a = year % 19
    val b = year / 100
    val c = year % 100
    val h = (19*a + b - b/4 - (b - (b+8)/25 + 1)/3 + 15) % 30
    val l = (32 + 2*(b%4) + 2*(c/4) - h - c%4) % 7
    val m = (a + 11*h + 22*l) / 451
    val p = h + l - 7*m + 114
    val easter = calendar(0).apply { clear(); set(year, p/31 - 1, p%31 + 1, 12, 0) }
    return dateId(day(easter, -2))
  }

  private fun close(c: Calendar): Long? {
    val dow = c.get(Calendar.DAY_OF_WEEK)
    if (dow == Calendar.SATURDAY || dow == Calendar.SUNDAY) return null
    val month = c.get(Calendar.MONTH) + 1
    val d = c.get(Calendar.DAY_OF_MONTH)
    val year = c.get(Calendar.YEAR)
    fun observed(m: Int, n: Int) = month == m && (d == n ||
      (dow == Calendar.FRIDAY && d == n-1) || (dow == Calendar.MONDAY && d == n+1))
    if ((month == 1 && (d == 1 || (dow == Calendar.MONDAY && d == 2))) ||
      (dow == Calendar.MONDAY && ((month in 1..2 && d in 15..21) || (month == 5 && d >= 25) || (month == 9 && d <= 7))) ||
      (month in 3..4 && dateId(c) == goodFriday(year)) || observed(6,19) || observed(7,4) || observed(12,25) ||
      (month == 11 && dow == Calendar.THURSDAY && d in 22..28) || dateId(c) == "2025-01-09") return null
    val short = (month == 7 && d == 3) || (month == 12 && d == 24) ||
      (month == 11 && dow == Calendar.FRIDAY && d in 23..29)
    return (c.clone() as Calendar).apply {
      set(Calendar.HOUR_OF_DAY, if (short) 13 else 16)
      set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }.timeInMillis
  }

  fun closeMinute(date: String): Int {
    val (year, month, day) = date.split("-").map { it.toInt() }
    val local = calendar(0).apply { clear(); set(year, month-1, day, 12, 0) }
    val end = close(local) ?: return 0
    return calendar(end).get(Calendar.HOUR_OF_DAY) * 60
  }

  fun next(now: Long): Session = find(now, true)
  fun latest(now: Long): Session = find(now, false)
  private fun find(now: Long, next: Boolean): Session {
    var c = calendar(now)
    while (true) {
      val end = close(c)
      if (end != null && (if (next) end + FEED_DELAY > now else end <= now)) {
        var previous = day(c, -1)
        while (close(previous) == null) previous = day(previous, -1)
        return Session(dateId(c), dateId(previous), end)
      }
      c = day(c, if (next) 1 else -1)
    }
  }
}
