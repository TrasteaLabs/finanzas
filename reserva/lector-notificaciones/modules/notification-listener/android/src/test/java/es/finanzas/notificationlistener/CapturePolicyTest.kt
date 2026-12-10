package es.finanzas.notificationlistener

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CapturePolicyTest {
  private val allowed = setOf("com.example.bank", "com.whatsapp")

  @Test
  fun ignoresPackagesOutsideTheAllowlist() {
    val fields = NotificationFields(title = "Hola", text = "Pago de 10,00 €")
    assertEquals(Decision.IGNORE, CapturePolicy.decide("com.example.other", allowed, fields))
  }

  @Test
  fun ignoresMessagingAppsEvenIfAllowlisted() {
    val fields = NotificationFields(title = "Marta", text = "¿Cenamos?")
    assertEquals(Decision.IGNORE, CapturePolicy.decide("com.whatsapp", allowed, fields))
  }

  @Test
  fun capturesOnlyAllowlistedNonMessagingPackages() {
    assertTrue(CapturePolicy.isCapturable("com.example.bank", allowed))
    assertFalse(CapturePolicy.isCapturable("com.whatsapp", allowed))
    assertFalse(CapturePolicy.isCapturable("com.example.other", allowed))
  }

  @Test
  fun storesAllowlistedNotifications() {
    val fields = NotificationFields(title = "Pago con tarjeta", text = "Has pagado 12,34 €")
    assertEquals(Decision.STORE_FULL, CapturePolicy.decide("com.example.bank", allowed, fields))
  }

  @Test
  fun storesOnlyAMarkerForOtps() {
    val fields = NotificationFields(title = "Código de seguridad", bigText = "Tu código es 482913")
    assertEquals(
      Decision.STORE_OTP_MARKER,
      CapturePolicy.decide("com.example.bank", allowed, fields),
    )
  }

  @Test
  fun looksForOtpsInTextLines() {
    val fields = NotificationFields(title = "Banco", textLines = listOf("Clave: 123456"))
    assertEquals(
      Decision.STORE_OTP_MARKER,
      CapturePolicy.decide("com.example.bank", allowed, fields),
    )
  }
}
