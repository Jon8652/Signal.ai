package app.signal.refresh

import java.util.Calendar

internal fun nextMorningDelay(now: Calendar = Calendar.getInstance()): Long {
  val morning = (now.clone() as Calendar).apply {
    set(Calendar.HOUR_OF_DAY, 5)
    set(Calendar.MINUTE, 0)
    set(Calendar.SECOND, 0)
    set(Calendar.MILLISECOND, 0)
    if (before(now)) add(Calendar.DATE, 1)
  }
  return morning.timeInMillis - now.timeInMillis
}
