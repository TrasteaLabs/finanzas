package es.finanzas.widgets

import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

object Iso {
  /** `2026-11-10T08:00:00.000Z` (el formato del servidor, siempre en UTC) a milisegundos; `null` si no lo es. */
  fun parse(text: String): Long? {
    if (text.length < 19) return null
    return try {
      SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT)
        .apply {
          timeZone = TimeZone.getTimeZone("UTC")
          isLenient = false
        }
        .parse(text.substring(0, 19))
        ?.time
    } catch (e: java.text.ParseException) {
      null
    }
  }
}
