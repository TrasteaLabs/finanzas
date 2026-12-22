package es.finanzas.widgets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

// `org.json` real: en los tests de JVM puros es un esqueleto vacío, por eso Robolectric.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ResponsesTest {
  private fun panel(
    late: String = "false",
    normal: String = """"normalCents":150000,""",
    accounts: String = """{"name":"BBVA","inTotalCents":1234}""",
  ) =
    """{"period":{"month":"2026-11","from":"2026-10-30","to":"2026-11-29","kind":"PAYDAY","late":$late},"balance":{"totalCents":5000},"accounts":[$accounts],"spending":{$normal"totalCents":123456}}"""

  @Test
  fun `panel - las cifras del servidor tal cual`() {
    assertEquals(
      PanelData(
        PeriodData("2026-11", "2026-10-30", "2026-11-29", false),
        123456,
        150000,
        5000,
        listOf(AccountRow("BBVA", 1234)),
      ),
      Responses.panel(panel()),
    )
    assertNull(Responses.panel(panel(normal = """"normalCents":null,""")).normalCents)
  }

  @Test
  fun `panel - una cuenta que espera su primer extracto no sale`() {
    val accounts = """{"name":"A","inTotalCents":1,"pending":false},{"name":"B","inTotalCents":0,"pending":true}"""
    assertEquals(listOf(AccountRow("A", 1)), Responses.panel(panel(accounts = accounts)).accounts)
  }

  private fun assertUnexpected(block: () -> Unit) {
    try {
      block()
      fail("debía lanzar UnexpectedResponse")
    } catch (e: UnexpectedResponse) {
      // bien
    }
  }

  @Test
  fun `panel - cualquier cosa rara es UnexpectedResponse`() {
    assertUnexpected { Responses.panel("no es json") }
    assertUnexpected { Responses.panel("""{"period":{}}""") }
    assertUnexpected { Responses.panel(panel(late = "1")) }
    assertUnexpected { Responses.panel(panel(normal = "")) }
    assertUnexpected { Responses.panel(panel(normal = """"normalCents":"12",""")) }
    assertUnexpected { Responses.panel(panel(accounts = "1")) }
    assertUnexpected { Responses.panel(panel(accounts = """{"name":"A"}""")) }
  }

  @Test
  fun `borradores - campos y cursor`() {
    val page =
      Responses.drafts(
        """{"entries":[{"type":"WITHDRAWAL","amountCents":-500,"origin":"NOTIFICATION"},{"type":"TRANSFER","amountCents":300}],"nextCursor":"abc"}""",
      )
    assertEquals(listOf(DraftEntry("NOTIFICATION", "WITHDRAWAL", -500), DraftEntry(null, "TRANSFER", 300)), page.drafts)
    assertEquals("abc", page.nextCursor)
    assertNull(Responses.drafts("""{"entries":[],"nextCursor":null}""").nextCursor)
  }

  @Test
  fun `borradores - importe que no es un numero`() {
    assertUnexpected { Responses.drafts("""{"entries":[{"type":"WITHDRAWAL","amountCents":"-5"}],"nextCursor":null}""") }
    assertUnexpected { Responses.drafts("""{"entries":{},"nextCursor":null}""") }
  }

  @Test
  fun `un campo que falta no se lee como null`() {
    // Sin nextCursor la paginación no está terminada.
    assertUnexpected { Responses.drafts("""{"entries":[]}""") }
  }
}
