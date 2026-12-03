package app.signal.refresh

import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

internal data class MorningRun(val day: String, val delay: Long)

internal fun morningRun(now: Calendar = Calendar.getInstance(), afterDay: String? = null): MorningRun {
  val date = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = now.timeZone }
  val morning = (now.clone() as Calendar).apply {
    set(Calendar.HOUR_OF_DAY, 4)
    set(Calendar.MINUTE, 0)
    set(Calendar.SECOND, 0)
    set(Calendar.MILLISECOND, 0)
    if (date.format(time) == afterDay) add(Calendar.DATE, 1)
  }
  return MorningRun(date.format(morning.time), (morning.timeInMillis - now.timeInMillis).coerceAtLeast(0))
}
