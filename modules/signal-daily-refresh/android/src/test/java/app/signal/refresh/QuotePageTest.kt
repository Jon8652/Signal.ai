package app.signal.refresh

import org.junit.Assert.assertEquals
import org.junit.Test

class QuotePageTest {
  @Test fun keepsOriginalQuoteAndSummaryRecordsInOrder() {
    val prefix = "<script type=\"application/json\" data-sveltekit-fetched data-url=\"https://query1.finance.yahoo.com/v7/finance/"
    val quotes = prefix + "quote?symbols=NVDA\">" + """{"body":"market observations"}""" + "</script>"
    val summary = prefix + "quoteSummary/BYDDY\">café</SCRIPT>"
    val chart = prefix + "chart/NVDA\">unrelated history</script>"
    val widgets = "<script>window.widget='" + "unrelated content".repeat(30000) + "'</script>"
    assertEquals(quotes + summary, QuotePage.extract(widgets + chart + quotes + "<div>Hello</div>" + summary))
  }

  @Test fun skipsUnmarkedMalformedAndOversizedPages() {
    val unmarked = "<script data-url=\"/finance/quote?symbols=META\">sample</script>"
    assertEquals("", QuotePage.extract(unmarked))
    assertEquals("", QuotePage.extract("<script data-sveltekit-fetched data-url=\"/finance/quote?symbols=META\">"))
    assertEquals("", QuotePage.extract("x".repeat(5_000_001)))
  }
}
