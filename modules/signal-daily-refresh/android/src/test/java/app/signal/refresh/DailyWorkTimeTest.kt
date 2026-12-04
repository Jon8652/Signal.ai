package app.signal.refresh

import java.util.Calendar
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Test

class DailyWorkTimeTest {
  private fun london(month: Int, day: Int, hour: Int, minute: Int = 0) = Calendar.getInstance(TimeZone.getTimeZone("Europe/London")).apply {
    clear()
    set(2026, month - 1, day, hour, minute)
  }

  @Test fun missedMorningIsDueNowAndCompletedMorningAdvancesToTomorrow() {
    val plan = MorningPlan(london(12, 3, 6), listOf(DEFAULT_MINUTE))
    assertEquals(MorningRun("2026-12-03/0420", london(12, 3, 7).timeInMillis), plan.next(null))
    assertEquals("2026-12-02/0420", plan.latestDue().slot)
    val morning = MorningPlan(london(12, 3, 7), listOf(DEFAULT_MINUTE))
    assertEquals(morning.next(null), morning.latestDue())
    assertEquals("2026-12-04/0420", morning.next(morning.latestDue().slot).slot)
  }

  @Test fun multipleSlotsRunInOrderAndOfflineCatchUpCoversTheLatestMissedSlot() {
    val times = listOf(420, 495, 610)
    val first = MorningPlan(london(12, 3, 7, 20), times)
    assertEquals("2026-12-03/0420", first.latestDue().slot)
    assertEquals(london(12, 3, 8, 15).timeInMillis, first.next(first.latestDue().slot).at)
    val late = MorningPlan(london(12, 3, 11), times)
    assertEquals("2026-12-03/0610", late.next(first.latestDue().slot).slot)
    assertEquals("2026-12-04/0420", late.next(late.latestDue().slot).slot)
  }
  @Test fun firstRunAccountsForLocalClockChanges() {
    for ((date, hours) in listOf(london(3, 28, 20) to 10L, london(10, 24, 20) to 12L)) {
      val plan = MorningPlan(date, listOf(DEFAULT_MINUTE))
      assertEquals(TimeUnit.HOURS.toMillis(hours), plan.next(plan.latestDue().slot).at - date.timeInMillis)
    }
    val gap = MorningPlan(london(3, 29, 0), listOf(90, 120))
    assertEquals(london(3, 29, 2).timeInMillis, gap.next(null).at)
    val overlap = MorningPlan(london(10, 25, 3), listOf(90))
    assertEquals("2026-10-26/0090", overlap.next(overlap.latestDue().slot).slot)
  }
}
