package app.signal.refresh

import java.util.regex.Pattern

internal object QuotePage {
  private val script = Pattern.compile("<script\\b[^>]*>", Pattern.CASE_INSENSITIVE)

  // Yahoo embeds many datasets in a single listing page. Pass only the original
  // quote scripts back to Hermes, where the normal listing and time checks run.
  fun extract(html: String): String {
    if (html.length > 5_000_000) return ""
    val tags = script.matcher(html)
    return buildString {
      var from = 0
      while (tags.find(from)) {
        val end = html.indexOf("</script>", tags.end(), ignoreCase = true)
        if (end < 0) break
        from = end + "</script>".length
        val tag = tags.group()
        if (tag.contains("data-sveltekit-fetched", ignoreCase = true) &&
          (tag.contains("/finance/quote?") || tag.contains("/finance/quoteSummary/"))) {
          append(html, tags.start(), from)
        }
      }
    }
  }
}
