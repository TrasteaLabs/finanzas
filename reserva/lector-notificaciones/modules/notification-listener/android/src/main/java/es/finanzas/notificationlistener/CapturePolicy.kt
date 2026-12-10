package es.finanzas.notificationlistener

/** Textos de una notificación, ya sacados de sus extras. Sin tipos de Android para poder testearlo. */
data class NotificationFields(
  val title: String? = null,
  val text: String? = null,
  val bigText: String? = null,
  val subText: String? = null,
  val summaryText: String? = null,
  val infoText: String? = null,
  val textLines: List<String> = emptyList(),
) {
  fun all(): List<String?> = listOf(title, text, bigText, subText, summaryText, infoText) + textLines
}

enum class Decision {
  IGNORE,
  STORE_OTP_MARKER,
  STORE_FULL,
}

object CapturePolicy {
  /** Mensajería: se ignora siempre, aunque alguien la meta en la lista blanca. */
  val MESSAGING_PACKAGES =
    setOf(
      "com.whatsapp",
      "com.whatsapp.w4b",
      "org.telegram.messenger",
      "org.telegram.messenger.web",
      "org.thoughtcrime.securesms",
      "com.google.android.apps.messaging",
      "com.android.mms",
      "com.coloros.mms",
      "com.oneplus.mms",
      "com.samsung.android.messaging",
      "com.facebook.orca",
      "com.instagram.android",
    )

  fun isCapturable(packageName: String, allowed: Set<String>): Boolean =
    packageName !in MESSAGING_PACKAGES && packageName in allowed

  fun decide(packageName: String, allowed: Set<String>, fields: NotificationFields): Decision =
    when {
      !isCapturable(packageName, allowed) -> Decision.IGNORE
      OtpFilter.looksLikeOtp(*fields.all().toTypedArray()) -> Decision.STORE_OTP_MARKER
      else -> Decision.STORE_FULL
    }
}
