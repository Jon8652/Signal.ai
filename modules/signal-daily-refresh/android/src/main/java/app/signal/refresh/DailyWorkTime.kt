package app.signal.refresh

import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

internal const val DEFAULT_MINUTE = 7 * 60
internal data class MorningRun(val slot: String, val at: Long)

internal class MorningPlan(val now: Calendar, private val minutes: List<Int>) {
  private val date = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = now.timeZone }
  private fun slots(offset: Int): List<MorningRun> {
    val day = (now.clone() as Calendar).apply { add(Calendar.DATE, offset) }
    val prefix = date.format(day.time) + "/"
    return minutes.map { minute ->
      val time = (day.clone() as Calendar).apply {
        set(Calendar.HOUR_OF_DAY, minute / 60)
        set(Calendar.MINUTE, minute % 60)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
      }
      // If a clock change skipped this local minute, use the first valid minute
      // after the jump. A repeated autumn time still has a single slot ID.
      if (time.get(Calendar.HOUR_OF_DAY) * 60 + time.get(Calendar.MINUTE) != minute) {
        val previous = time.clone() as Calendar
        while (true) {
          previous.add(Calendar.MINUTE, -1)
          if (date.format(previous.time) != date.format(time.time) ||
            previous.get(Calendar.HOUR_OF_DAY) * 60 + previous.get(Calendar.MINUTE) < minute) break
          time.timeInMillis = previous.timeInMillis
        }
      }
      MorningRun(prefix + minute.toString().padStart(4, '0'), time.timeInMillis)
    }
  }
  private val today = slots(0)
  fun latestDue() = today.lastOrNull { it.at <= now.timeInMillis } ?: slots(-1).last()
  fun next(after: String?): MorningRun {
    val remaining = today.filter { after == null || it.slot > after }
    return remaining.lastOrNull { it.at <= now.timeInMillis } ?: remaining.firstOrNull() ?: slots(1).first()
  }
}
