package es.finanzas.widgets

import java.util.Calendar
import java.util.TimeZone

enum class Outcome { OK, OFFLINE, UNAUTHORIZED, UNEXPECTED, NOT_CONFIGURED }

/** Cómo salió el último intento de refresco de un widget y cuándo se hizo. */
data class Status(val outcome: Outcome, val at: Long)

/** Un dato ya calculado con la hora en que se obtuvo del servidor. */
data class Snapshot<T>(val data: T, val fetchedAt: Long)

data class FooterText(val text: String, val warning: Boolean)

object Footer {
  private val SHORT_MONTHS =
    listOf("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")

  private fun sameDay(a: Calendar, b: Calendar) =
    a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR)

  private fun calendar(at: Long, tz: TimeZone) = Calendar.getInstance(tz).apply { timeInMillis = at }

  private fun time(c: Calendar) = "%02d:%02d".format(c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE))

  /** `14:32` si es de hoy; si no, `3 nov, 14:32`. */
  fun stamp(at: Long, now: Long, tz: TimeZone): String {
    val then = calendar(at, tz)
    if (sameDay(then, calendar(now, tz))) return time(then)
    return "${then.get(Calendar.DAY_OF_MONTH)} ${SHORT_MONTHS[then.get(Calendar.MONTH)]}, ${time(then)}"
  }

  /** `dato de las 14:32` o `dato del 3 nov, 14:32`. */
  private fun dataFrom(at: Long, now: Long, tz: TimeZone): String {
    val then = calendar(at, tz)
    return if (sameDay(then, calendar(now, tz))) "dato de las ${time(then)}" else "dato del ${stamp(at, now, tz)}"
  }

  /** `fetchedAt`: hora del dato que se enseña, o `null` si no hay ninguno. */
  fun of(status: Status?, fetchedAt: Long?, now: Long, tz: TimeZone): FooterText {
    val data = fetchedAt?.let { dataFrom(it, now, tz) }
    return when (status?.outcome) {
      null -> FooterText(if (data == null) "Sin datos todavía" else data.replaceFirstChar { it.uppercase() }, false)
      Outcome.NOT_CONFIGURED -> FooterText("Configura el servidor en la app", true)
      Outcome.OK -> FooterText("Actualizado ${stamp(status.at, now, tz)}", false)
      Outcome.UNAUTHORIZED -> FooterText("El servidor no acepta el token", true)
      Outcome.OFFLINE -> FooterText("Sin conexión · ${data ?: "sin datos todavía"}", true)
      Outcome.UNEXPECTED -> FooterText(if (data == null) "No se pudo actualizar" else "No se pudo actualizar · $data", true)
    }
  }
}
