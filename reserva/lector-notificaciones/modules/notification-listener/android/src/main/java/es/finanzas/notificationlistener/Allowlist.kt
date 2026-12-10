package es.finanzas.notificationlistener

import android.content.Context

/**
 * Reglas puras de la lista blanca, sin tipos de Android para poder testearlas.
 * La lista efectiva = los valores por defecto del código, menos los quitados, más los añadidos.
 */
object AllowlistRules {
  val DEFAULT_PACKAGES =
    setOf(
      "com.bbva.bbvacontigo", // BBVA
      "com.myinvestor.es", // MyInvestor
      "com.google.android.apps.walletnfcrel", // Google Wallet
    )

  private val packageName = Regex("^[A-Za-z][A-Za-z0-9_]*([.][A-Za-z][A-Za-z0-9_]*)+$")

  fun isValidPackageName(value: String): Boolean = packageName.matches(value)

  /** Mensajería y nombres que no son un paquete de Android nunca entran. */
  fun isAcceptable(value: String): Boolean =
    isValidPackageName(value) && value !in CapturePolicy.MESSAGING_PACKAGES

  fun effective(added: Set<String>, removed: Set<String>): Set<String> =
    (DEFAULT_PACKAGES - removed) + added.filter(::isAcceptable)

  /** Lo que el usuario ha pedido, ya limpio (sin espacios ni repetidos) y separado en aceptado y rechazado. */
  fun sanitize(requested: Collection<String>): Pair<Set<String>, Set<String>> {
    val cleaned = requested.map { it.trim() }.filter { it.isNotEmpty() }.toSet()
    return cleaned.filter(::isAcceptable).toSet() to cleaned.filterNot(::isAcceptable).toSet()
  }

  /** Cómo guardar una lista deseada: qué se añade a los valores por defecto y qué se les quita. */
  fun diff(desired: Set<String>): Pair<Set<String>, Set<String>> =
    (desired - DEFAULT_PACKAGES) to (DEFAULT_PACKAGES - desired)
}

/**
 * Lista blanca de paquetes cuyas notificaciones se guardan. Los valores por defecto no se copian
 * a las preferencias (solo los añadidos y los quitados), así que corregirlos en el código y
 * reinstalar surte efecto sin borrar datos.
 */
object Allowlist {
  private const val PREFS = "finanzas_notification_listener"
  private const val KEY_ADDED = "added_packages"
  private const val KEY_REMOVED = "removed_packages"

  fun get(context: Context): Set<String> {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    return AllowlistRules.effective(
      added = prefs.getStringSet(KEY_ADDED, emptySet()).orEmpty(),
      removed = prefs.getStringSet(KEY_REMOVED, emptySet()).orEmpty(),
    )
  }

  /** Guarda la lista pedida y devuelve (aceptados, rechazados). Se aplica a la siguiente notificación. */
  fun set(context: Context, requested: Collection<String>): Pair<Set<String>, Set<String>> {
    val (accepted, rejected) = AllowlistRules.sanitize(requested)
    val (added, removed) = AllowlistRules.diff(accepted)
    context
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putStringSet(KEY_ADDED, added)
      .putStringSet(KEY_REMOVED, removed)
      .commit()
    return accepted to rejected
  }
}
