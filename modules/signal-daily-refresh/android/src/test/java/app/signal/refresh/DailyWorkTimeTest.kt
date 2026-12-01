package app.signal.refresh

import java.util.Calendar
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Test

class DailyWorkTimeTest {
  private fun london(month: Int, day: Int, hour: Int) = Calendar.getInstance(TimeZone.getTimeZone("Europe/London")).apply {
    clear()
    set(2026, month - 1, day, hour, 0)
  }

  @Test fun firstRunUsesNextLocalFive() {
    assertEquals(TimeUnit.HOURS.toMillis(2), nextMorningDelay(london(12, 1, 3)))
    assertEquals(0L, nextMorningDelay(london(12, 1, 5)))
    assertEquals(TimeUnit.HOURS.toMillis(15), nextMorningDelay(london(12, 1, 14)))
  }

  @Test fun firstRunAccountsForLocalClockChanges() {
    assertEquals(TimeUnit.HOURS.toMillis(8), nextMorningDelay(london(3, 28, 20)))
    assertEquals(TimeUnit.HOURS.toMillis(10), nextMorningDelay(london(10, 24, 20)))
  }
}
