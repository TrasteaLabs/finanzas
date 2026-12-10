package es.finanzas.notificationlistener

/**
 * Detecta notificaciones que parecen un código de un solo uso (constitución, R21).
 * Patrón simple a propósito: una palabra clave y un número de 4 a 8 cifras (o "123 456").
 * Ante la duda descarta: perder una notificación de pago cuesta menos que guardar un OTP.
 */
object OtpFilter {
  private val keyword =
    Regex(
      "(?iu)\\b(c[oó]digos?|claves?|otp|contrase[ñn]as?|verificaci[oó]n|pin|code|password|token|firma|un solo uso)\\b",
    )
  private val code = Regex("(?<!\\d)(\\d{4,8}|\\d{3}[ -]\\d{3})(?!\\d)")

  fun looksLikeOtp(vararg texts: String?): Boolean {
    val joined = texts.filterNotNull().joinToString("\n")
    return keyword.containsMatchIn(joined) && code.containsMatchIn(joined)
  }
}
