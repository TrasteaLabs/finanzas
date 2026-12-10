package es.finanzas.notificationlistener

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AllowlistRulesTest {
  private val bbva = "com.bbva.bbvacontigo"

  @Test
  fun defaultsAreTheEffectiveListWhenNothingIsEdited() {
    assertEquals(AllowlistRules.DEFAULT_PACKAGES, AllowlistRules.effective(emptySet(), emptySet()))
  }

  @Test
  fun addedPackagesJoinAndRemovedDefaultsLeave() {
    val result = AllowlistRules.effective(added = setOf("com.example.bank"), removed = setOf(bbva))
    assertTrue("com.example.bank" in result)
    assertFalse(bbva in result)
    assertTrue("com.myinvestor.es" in result)
  }

  @Test
  fun messagingNeverEntersEvenIfSavedInThePreferences() {
    val result = AllowlistRules.effective(added = setOf("com.whatsapp", "org.telegram.messenger"), removed = emptySet())
    assertEquals(AllowlistRules.DEFAULT_PACKAGES, result)
  }

  @Test
  fun sanitizeTrimsDeduplicatesAndRejectsMessagingAndGarbage() {
    val (accepted, rejected) =
      AllowlistRules.sanitize(listOf(" com.example.bank ", "com.example.bank", "", "com.whatsapp", "no es un paquete", "solopalabra"))
    assertEquals(setOf("com.example.bank"), accepted)
    assertEquals(setOf("com.whatsapp", "no es un paquete", "solopalabra"), rejected)
  }

  @Test
  fun diffSeparatesAddedFromRemovedDefaults() {
    val (added, removed) = AllowlistRules.diff(setOf("com.example.bank", "com.myinvestor.es"))
    assertEquals(setOf("com.example.bank"), added)
    assertEquals(setOf(bbva, "com.google.android.apps.walletnfcrel"), removed)
  }

  @Test
  fun diffThenEffectiveRoundTrips() {
    val desired = setOf("com.example.bank", bbva)
    val (added, removed) = AllowlistRules.diff(desired)
    assertEquals(desired, AllowlistRules.effective(added, removed))
  }

  @Test
  fun packageNameShape() {
    assertTrue(AllowlistRules.isValidPackageName("es.finanzas.mobile"))
    assertFalse(AllowlistRules.isValidPackageName("finanzas"))
    assertFalse(AllowlistRules.isValidPackageName("1com.example"))
    assertFalse(AllowlistRules.isValidPackageName("com..example"))
  }
}
