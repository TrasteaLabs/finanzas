package es.finanzas.notificationlistener

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OtpFilterTest {
  @Test
  fun detectsSixDigitCodeWithKeyword() {
    assertTrue(OtpFilter.looksLikeOtp("Tu código de verificación es 482913"))
    assertTrue(OtpFilter.looksLikeOtp("Clave de un solo uso: 123456. No la compartas"))
    assertTrue(OtpFilter.looksLikeOtp("OTP 908172 para confirmar la operación"))
  }

  @Test
  fun detectsSigningAndTokenWording() {
    assertTrue(OtpFilter.looksLikeOtp("Firma la operación con 482913"))
    assertTrue(OtpFilter.looksLikeOtp("Token 77881122"))
  }

  @Test
  fun ignoresCaseAndAccents() {
    assertTrue(OtpFilter.looksLikeOtp("CÓDIGO: 556677"))
    assertTrue(OtpFilter.looksLikeOtp("codigo 556677"))
    assertTrue(OtpFilter.looksLikeOtp("Your verification code is 1234"))
  }

  @Test
  fun detectsCodeSplitAcrossFields() {
    assertTrue(OtpFilter.looksLikeOtp("Código de firma", null, "Introduce 735193 en la app"))
  }

  @Test
  fun detectsCodeWithSpaceInTheMiddle() {
    assertTrue(OtpFilter.looksLikeOtp("Tu clave es 123 456"))
  }

  @Test
  fun keepsPaymentNotifications() {
    assertFalse(OtpFilter.looksLikeOtp("Pago con tarjeta", "Has pagado 12,34 € en SUPERMERCADO EJEMPLO"))
    assertFalse(OtpFilter.looksLikeOtp("Transferencia recibida", "Has recibido 1.250,00 €"))
    assertFalse(OtpFilter.looksLikeOtp("Bizum recibido de Persona Ejemplo", "25,00 €: cena"))
  }

  @Test
  fun keepsKeywordWithoutCode() {
    assertFalse(OtpFilter.looksLikeOtp("Has cambiado tu clave de acceso"))
  }

  @Test
  fun keepsNumbersWithoutKeyword() {
    assertFalse(OtpFilter.looksLikeOtp("Compra de 1234 € en ELECTRONICA EJEMPLO"))
  }

  @Test
  fun doesNotTakeLongNumbersAsCodes() {
    assertFalse(OtpFilter.looksLikeOtp("Clave de referencia del recibo 1234567890123"))
  }

  @Test
  fun handlesEmptyInput() {
    assertFalse(OtpFilter.looksLikeOtp())
    assertFalse(OtpFilter.looksLikeOtp(null, null))
  }
}
