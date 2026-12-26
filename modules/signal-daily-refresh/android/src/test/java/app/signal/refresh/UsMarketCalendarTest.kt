package app.signal.refresh

import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Test

class UsMarketCalendarTest {
  private fun at(time: String) = Instant.parse(time).toEpochMilli()

  @Test fun schedulesInEasternTimeThroughBothDstTransitions() {
    for ((open, close) in mapOf(
      "2026-03-06" to "21:00", "2026-03-09" to "20:00",
      "2026-10-30" to "20:00", "2026-11-02" to "21:00"
    )) {
      val session = UsMarketCalendar.next(at("${open}T12:00:00Z"))
      assertEquals(open, session.day)
      assertEquals(at("${open}T${close}:00Z"), session.closeAt)
    }
  }

  @Test fun quoteClockMatchesCoreSessions() {
    assertEquals(960, UsMarketCalendar.closeMinute("2026-11-25"))
    assertEquals(0, UsMarketCalendar.closeMinute("2026-11-26"))
    assertEquals(780, UsMarketCalendar.closeMinute("2026-11-27"))
  }

  @Test fun followsPublishedHolidaysAndHalfDays() {
    val thanksgiving = UsMarketCalendar.next(at("2026-11-26T09:00:00Z"))
    assertEquals(at("2026-11-27T18:00:00Z"), thanksgiving.closeAt)
    assertEquals("2026-11-25", thanksgiving.previous)
    assertEquals("2026-11-30", UsMarketCalendar.next(at("2026-11-27T18:16:00Z")).day)
    assertEquals("2026-11-27", UsMarketCalendar.latest(at("2026-11-30T14:00:00Z")).day)
    assertEquals(at("2028-07-03T17:00:00Z"), UsMarketCalendar.next(at("2028-07-02T10:00:00Z")).closeAt)
    assertEquals("2026-07-06", UsMarketCalendar.next(at("2026-07-03T10:00:00Z")).day)
    assertEquals("2027-12-31", UsMarketCalendar.next(at("2027-12-31T10:00:00Z")).day)
    assertEquals("2026-04-06", UsMarketCalendar.next(at("2026-04-03T10:00:00Z")).day)
    assertEquals(at("2026-12-24T18:00:00Z"), UsMarketCalendar.next(at("2026-12-24T12:00:00Z")).closeAt)
  }
}
