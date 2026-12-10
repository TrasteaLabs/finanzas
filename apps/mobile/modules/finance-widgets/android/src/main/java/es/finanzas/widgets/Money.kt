package es.finanzas.widgets

/** Importes en español como `formatCents` de `@finanzas/schema`: `1.234,56 €`, negativos con «-». */
object Money {
  /** Lo que se pinta en lugar de un importe con el modo privado: igual que `MASKED_AMOUNT` de `@finanzas/panel`. */
  const val MASKED = "•••• €"

  /**
   * Modo privado (encargo 010): `WidgetRuntime.render` lo lee de las preferencias antes de pintar.
   * Con él puesto, `format` no deja ningún importe a la vista.
   */
  @Volatile var hidden: Boolean = false

  fun format(cents: Long, hide: Boolean = hidden): String {
    if (hide) return MASKED
    val sign = if (cents < 0) "-" else ""
    val abs = Math.abs(cents)
    val euros = (abs / 100).toString().reversed().chunked(3).joinToString(".").reversed()
    return "$sign$euros,${(abs % 100).toString().padStart(2, '0')} €"
  }
}
