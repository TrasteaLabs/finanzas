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
  private fun category(kind: String, parent: String?, average: Long) =
    """{"categoryId":"x","name":"n","kind":"$kind","color":null,"parentId":${parent?.let { "\"$it\"" }},"totalCents":1,"averagePrevious3Cents":$average}"""

  @Test
  fun `dashboard - gasto del total y media de las categorias de gasto sin madre`() {
    val body =
      """{"month":"2026-11","categories":[${category("EXPENSE", null, 100000)},${category("EXPENSE", "p", 40000)},${category("INCOME", null, 999)},${category("EXPENSE", null, 50000)}],"totals":{"expenseCents":123456,"incomeCents":1}}"""
    assertEquals(DashboardData("2026-11", 123456, 150000), Responses.dashboard(body))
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
  fun `dashboard - cualquier cosa rara es UnexpectedResponse`() {
    assertUnexpected { Responses.dashboard("no es json") }
    assertUnexpected { Responses.dashboard("""{"month":"2026-11"}""") }
    assertUnexpected { Responses.dashboard("""{"month":"2026-11","categories":[],"totals":{"expenseCents":"12"}}""") }
    assertUnexpected { Responses.dashboard("""{"month":1,"categories":[],"totals":{"expenseCents":1}}""") }
    assertUnexpected { Responses.dashboard("""{"month":"2026-11","categories":[1],"totals":{"expenseCents":1}}""") }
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
    // Sin parentId la categoría no es «sin madre»; sin nextCursor la paginación no está terminada.
    val noParent = """{"categoryId":"x","name":"n","kind":"EXPENSE","totalCents":1,"averagePrevious3Cents":5}"""
    assertUnexpected {
      Responses.dashboard("""{"month":"2026-11","categories":[$noParent],"totals":{"expenseCents":1}}""")
    }
    assertUnexpected { Responses.drafts("""{"entries":[]}""") }
  }

  @Test
  fun `cuentas`() {
    val accounts =
      Responses.accounts(
        """{"accounts":[{"name":"BBVA","type":"ASSET","imported":true,"balanceCents":1234},{"name":"Hipoteca","type":"LIABILITY","imported":false,"balanceCents":-5}]}""",
      )
    assertEquals(
      listOf(AccountData("BBVA", "ASSET", true, 1234), AccountData("Hipoteca", "LIABILITY", false, -5)),
      accounts,
    )
    assertUnexpected { Responses.accounts("""{"accounts":[{"name":"x","type":"ASSET","balanceCents":1}]}""") }
    assertUnexpected { Responses.accounts("""{"cuentas":[]}""") }
  }
}
