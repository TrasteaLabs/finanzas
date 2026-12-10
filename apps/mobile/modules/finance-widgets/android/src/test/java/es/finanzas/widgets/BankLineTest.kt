package es.finanzas.widgets

import java.io.IOException
import java.util.Calendar
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
/** La línea del banco del widget «Saldo de cuentas» (fase 4e): estado → texto. */
class BankLineTest {
  private val tz = TimeZone.getTimeZone("Europe/Madrid")
  private val day = 24 * 60 * 60 * 1000L
  private val hour = 60 * 60 * 1000L
  private val now = Calendar.getInstance(tz).apply { clear(); set(2026, Calendar.NOVEMBER, 10, 9, 0) }.timeInMillis

  private fun bank(
    status: String = "ACTIVE",
    validInDays: Long? = 100,
    goodHoursAgo: Long? = 2,
    name: String = "BBVA",
  ) =
    Snapshot(
      BankData(
        listOf(
          BankConnectionData(
            name,
            status,
            validInDays?.let { now + it * day + 3 * hour },
            goodHoursAgo?.let { now - it * hour },
          ),
        ),
      ),
      now,
    )

  private fun line(snapshot: Snapshot<BankData>?) = Views.bankLine(snapshot, now)

  @Test
  fun `lejos de caducar y sincronizando no hay linea`() {
    assertNull(line(bank()))
    assertNull(line(null))
  }

  @Test
  fun `a 16 dias no, a 15 si`() {
    assertNull(line(bank(validInDays = 16)))
    assertEquals("Renovar BBVA en 15 días", line(bank(status = "EXPIRING", validInDays = 15)))
  }

  @Test
  fun `un dia, el dia de la caducidad`() {
    assertEquals("Renovar BBVA en 1 día", line(bank(validInDays = 1)))
    assertEquals("Renovar BBVA hoy", line(bank(validInDays = 0)))
  }

  @Test
  fun `caducada, revocada o pasada de fecha - BBVA sin conexion`() {
    assertEquals("BBVA sin conexión", line(bank(status = "EXPIRED", validInDays = -3)))
    assertEquals("BBVA sin conexión", line(bank(status = "REVOKED")))
    // El servidor aun no la marco, pero la fecha ya paso.
    assertEquals("BBVA sin conexión", line(bank(status = "ACTIVE", validInDays = -1)))
  }

  @Test
  fun `mas de 48 horas sin sincronizar bien - BBVA sin conexion`() {
    assertNull(line(bank(goodHoursAgo = 47)))
    assertEquals("BBVA sin conexión", line(bank(goodHoursAgo = 49)))
    assertEquals("BBVA sin conexión", line(bank(status = "ERROR", goodHoursAgo = null)))
    // Recien conectada y sin ninguna sincronizacion todavia: no es un fallo.
    assertNull(line(bank(goodHoursAgo = null)))
  }

  @Test
  fun `nunca conectada no dice nada`() {
    assertNull(line(bank(status = "NOT_CONFIGURED", validInDays = null, goodHoursAgo = null)))
  }

  @Test
  fun `la linea sale en el widget de cuentas, con y sin instantanea de cuentas`() {
    val ok = Status(Outcome.OK, now)
    val withAccounts = Snapshot(AccountsData(listOf(AccountRow("A", 100))), now)
    assertEquals(
      "BBVA sin conexión",
      Views.accounts(withAccounts, ok, now, tz, bank(status = "REVOKED")).bank,
    )
    assertEquals("BBVA sin conexión", Views.accounts(null, ok, now, tz, bank(status = "REVOKED")).bank)
    assertNull(Views.accounts(withAccounts, ok, now, tz).bank)
  }

  @Test
  fun `la respuesta de status se lee con la ultima sincronizacion buena`() {
    val body =
      """{"configured":true,"mismatches":[],"connections":[
        {"aspsp":"bbva","name":"BBVA","status":"EXPIRING","validUntil":"2026-11-24T10:00:00.000Z","daysLeft":14,
         "lastSyncAt":"2026-11-10T07:00:00.000Z","lastSyncOk":false},
        {"aspsp":"otro","name":"Otro","status":"NOT_CONFIGURED","validUntil":null,"daysLeft":null,
         "lastSyncAt":null,"lastSyncOk":null}],
       "recentRuns":[
        {"result":"ERROR","finishedAt":"2026-11-10T07:00:00.000Z"},
        {"result":"OK","finishedAt":"2026-11-09T07:00:05.000Z"},
        {"result":"RUNNING","finishedAt":null}]}"""
    val data = Responses.bank(body)
    assertEquals(2, data.connections.size)
    assertEquals(Iso.parse("2026-11-24T10:00:00.000Z"), data.connections[0].validUntilMs)
    assertEquals(Iso.parse("2026-11-09T07:00:05.000Z"), data.connections[0].lastGoodSyncMs)
    assertNull(data.connections[1].validUntilMs)
  }

  @Test(expected = UnexpectedResponse::class)
  fun `una respuesta de status rara es UnexpectedResponse`() {
    Responses.bank("""{"connections":"no"}""")
  }

  @Test
  fun `fechas ISO`() {
    assertEquals(1_700_000_000_000L, Iso.parse("2023-11-14T22:13:20.000Z"))
    assertNull(Iso.parse("ayer"))
    assertNull(Iso.parse("2026-13-45T00:00:00Z"))
  }
}
