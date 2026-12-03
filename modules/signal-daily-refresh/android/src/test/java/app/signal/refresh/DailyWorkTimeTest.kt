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

  @Test fun missedMorningIsDueNowAndCompletedMorningAdvancesToTomorrow() {
    assertEquals(MorningRun("2026-12-03", TimeUnit.HOURS.toMillis(1)), morningRun(london(12, 3, 3)))
    assertEquals(MorningRun("2026-12-03", 0), morningRun(london(12, 3, 4)))
    assertEquals(MorningRun("2026-12-03", 0), morningRun(london(12, 3, 11), "2026-12-02"))
    assertEquals(MorningRun("2026-12-04", TimeUnit.HOURS.toMillis(17)), morningRun(london(12, 3, 11), "2026-12-03"))
  }

  @Test fun firstRunAccountsForLocalClockChanges() {
    assertEquals(TimeUnit.HOURS.toMillis(7), morningRun(london(3, 28, 20), "2026-03-28").delay)
    assertEquals(TimeUnit.HOURS.toMillis(9), morningRun(london(10, 24, 20), "2026-10-24").delay)
  }
}
