package es.finanzas.widgets

import java.util.Calendar
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun month(month: String, last: Int) = PeriodData(month, "$month-01", "$month-$last", false)

private val NOVEMBER = month("2026-11", 30)

class MoneyTest {
  @Test
  fun `formatea como formatCents`() {
    assertEquals("1.223 €", Money.euros(122250))
    assertEquals("1.222 €", Money.euros(122249))
    assertEquals("-3 €", Money.euros(-250))
    assertEquals("0 €", Money.euros(-49))
    assertEquals("0,00 €", Money.format(0))
    assertEquals("0,01 €", Money.format(1))
    assertEquals("0,99 €", Money.format(99))
    assertEquals("1.234,56 €", Money.format(123456))
    assertEquals("1.234.567,89 €", Money.format(123456789))
    assertEquals("-1.234,56 €", Money.format(-123456))
    assertEquals("-0,05 €", Money.format(-5))
  }

  @Test
  fun `con el modo privado no queda ningun importe a la vista`() {
    assertEquals("•••• €", Money.format(123456, hide = true))
    assertEquals("•••• €", Money.format(-5, hide = true))
    assertEquals("•••• €", Money.format(0, hide = true))
    assertEquals("1.234,56 €", Money.format(123456, hide = false))
  }

  @Test
  fun `el modo guardado tapa los textos de los widgets y al quitarlo vuelven`() {
    val ok = Status(Outcome.OK, 0L)
    val tz = TimeZone.getTimeZone("Europe/Madrid")
    val spend = Snapshot(SpendData(NOVEMBER, 123456, 150000, 8500, 2), 0)
    val accounts = Snapshot(AccountsData(100000, listOf(AccountRow("Cuenta", 100000))), 0)
    Money.hidden = true
    try {
      val s = Views.spend(spend, ok, 0L, tz)
      assertEquals("•••• €", s.main)
      assertEquals("Lo normal: •••• €", s.normal)
      assertEquals("+ •••• € en camino", s.inTransit)
      assertEquals("82 % de lo normal", s.percent)
      val a = Views.accounts(accounts, ok, 0L, tz)
      assertEquals("•••• €", a.total)
      assertEquals(listOf("Cuenta" to "•••• €"), a.rows)
    } finally {
      Money.hidden = false
    }
    assertEquals("1.234,56 €", Views.spend(spend, ok, 0L, tz).main)
  }
}

class FooterTest {
  private val tz = TimeZone.getTimeZone("Europe/Madrid")

  private fun at(day: Int, hour: Int, minute: Int): Long =
    Calendar.getInstance(tz).apply { clear(); set(2026, Calendar.NOVEMBER, day, hour, minute) }.timeInMillis

  private val now = at(4, 15, 0)

  @Test
  fun `la hora de hoy sale sin fecha y la de otro dia con ella`() {
    assertEquals("14:32", Footer.stamp(at(4, 14, 32), now, tz))
    assertEquals("09:05", Footer.stamp(at(4, 9, 5), now, tz))
    assertEquals("3 nov, 14:32", Footer.stamp(at(3, 14, 32), now, tz))
  }

  @Test
  fun `con exito dice Actualizado`() {
    val footer = Footer.of(Status(Outcome.OK, at(4, 14, 32)), at(4, 14, 32), now, tz)
    assertEquals(FooterText("Actualizado 14:32", false), footer)
  }

  @Test
  fun `sin red enseña la hora del ultimo dato bueno, no la del intento`() {
    val footer = Footer.of(Status(Outcome.OFFLINE, at(4, 14, 55)), at(4, 14, 32), now, tz)
    assertEquals(FooterText("Sin conexión · dato de las 14:32", true), footer)
  }

  @Test
  fun `sin red con un dato de otro dia lleva el dia`() {
    val footer = Footer.of(Status(Outcome.OFFLINE, now), at(3, 14, 32), now, tz)
    assertEquals("Sin conexión · dato del 3 nov, 14:32", footer.text)
  }

  @Test
  fun `token rechazado, respuesta rara y sin configurar`() {
    assertEquals("El servidor no acepta el token", Footer.of(Status(Outcome.UNAUTHORIZED, now), 1L, now, tz).text)
    assertEquals("No se pudo actualizar · dato de las 14:32", Footer.of(Status(Outcome.UNEXPECTED, now), at(4, 14, 32), now, tz).text)
    assertEquals("Configura el servidor en la app", Footer.of(Status(Outcome.NOT_CONFIGURED, now), null, now, tz).text)
  }

  @Test
  fun `sin ningun intento ni dato`() {
    assertEquals(FooterText("Sin datos todavía", false), Footer.of(null, null, now, tz))
    assertEquals("Sin conexión · sin datos todavía", Footer.of(Status(Outcome.OFFLINE, now), null, now, tz).text)
  }
}

class SummariesTest {
  private val tz = TimeZone.getTimeZone("Europe/Madrid")
  private val now = 0L
  private val ok = Status(Outcome.OK, 0L)

  private fun draft(amount: Long, origin: String? = "NOTIFICATION", type: String = "WITHDRAWAL") =
    DraftEntry(origin, type, amount)

  private val panel = PanelData(NOVEMBER, 123456, 150000, 0, emptyList())

  @Test
  fun `en camino suma solo gastos del movil`() {
    val spend =
      Summaries.spend(
        panel,
        listOf(
          draft(-5000),
          draft(-3500),
          draft(2000, type = "DEPOSIT"), // ingreso en borrador
          draft(-1000, origin = null, type = "TRANSFER"), // pata de efectivo de un cajero
          draft(-700, origin = "CASH"),
        ),
      )
    assertEquals(8500, spend.inTransitCents)
    assertEquals(2, spend.inTransitCount)
  }

  @Test
  fun `texto de gasto con media y en camino`() {
    val view = Views.spend(Snapshot(Summaries.spend(panel, listOf(draft(-5000), draft(-3500), draft(-1))), 0), ok, now, tz)
    assertEquals("Gasto de nov", view.title)
    assertEquals("del 1 al 30 nov", view.range)
    assertEquals("1.234,56 €", view.main)
    assertEquals("Lo normal: 1.500 €", view.normal)
    assertEquals("82 % de lo normal", view.percent)
    assertEquals("+ 85,01 € en camino", view.inTransit)
  }

  @Test
  fun `un solo pago en camino y sin pagos no hay linea`() {
    assertEquals("+ 50,00 € en camino", Views.spend(Snapshot(Summaries.spend(panel, listOf(draft(-5000))), 0), ok, now, tz).inTransit)
    assertNull(Views.spend(Snapshot(Summaries.spend(panel, emptyList()), 0), ok, now, tz).inTransit)
  }

  @Test
  fun `sin media no hay porcentaje ni linea de media`() {
    val view = Views.spend(Snapshot(Summaries.spend(panel.copy(normalCents = null), emptyList()), 0), ok, now, tz)
    assertNull(view.normal)
    assertNull(view.percent)
  }

  @Test
  fun `gasto cero, por encima de la media y negativo`() {
    fun percent(spent: Long, avg: Long) = Views.spend(Snapshot(SpendData(NOVEMBER, spent, avg, 0, 0), 0), ok, now, tz).percent
    assertEquals("0 % de lo normal", percent(0, 150000))
    assertEquals("130 % de lo normal", percent(195000, 150000))
    assertEquals("-10 % de lo normal", percent(-15000, 150000))
    assertEquals("0,00 €", Views.spend(Snapshot(SpendData(NOVEMBER, 0, 0, 0, 0), 0), ok, now, tz).main)
  }

  @Test
  fun `el porcentaje redondea la mitad hacia arriba`() {
    // 1/3 = 33,33 %; 2/3 = 66,67 %; 1/200 = 0,5 %
    fun percent(spent: Long, avg: Long) = Views.spend(Snapshot(SpendData(NOVEMBER, spent, avg, 0, 0), 0), ok, now, tz).percent
    assertEquals("33 % de lo normal", percent(100, 300))
    assertEquals("67 % de lo normal", percent(200, 300))
    assertEquals("1 % de lo normal", percent(1, 200))
  }

  @Test
  fun `sin instantanea el widget enseña un guion y el aviso`() {
    val view = Views.spend(null, Status(Outcome.NOT_CONFIGURED, 0), now, tz)
    assertEquals("—", view.main)
    assertEquals("Configura el servidor en la app", view.footer)
    assertTrue(view.footerIsWarning)
  }

  @Test
  fun `el mes de la instantanea da nombre al titulo`() {
    assertEquals("Gasto de oct", Views.spend(Snapshot(SpendData(month("2026-10", 31), 1, 1, 0, 0), 0), ok, now, tz).title)
    assertEquals("Gasto de dic", Views.spend(Snapshot(SpendData(month("2026-12", 31), 1, 1, 0, 0), 0), ok, now, tz).title)
  }

  @Test
  fun `el rango del periodo se dice como en la app`() {
    assertEquals("del 1 al 30 nov", Views.range(NOVEMBER))
    assertEquals("del 30 oct al 29 nov", Views.range(PeriodData("2026-11", "2026-10-30", "2026-11-29", false)))
    assertEquals("desde el 5 oct", Views.range(PeriodData("2026-10", "2026-10-05", "2026-11-12", true)))
  }

  private fun accounts(total: Long, vararg rows: Pair<String, Long>) =
    Snapshot(AccountsData(total, rows.map { AccountRow(it.first, it.second) }), 0)

  @Test
  fun `cuentas - el saldo total es el del panel y van en el orden elegido`() {
    val view = Views.accounts(accounts(7000, "A" to 1000, "B" to 5000, "C" to 1000), ok, now, tz)
    assertEquals("Saldo total", view.title)
    assertEquals("70,00 €", view.total)
    assertEquals(listOf("A" to "10,00 €", "B" to "50,00 €", "C" to "10,00 €"), view.rows)
    assertNull(view.more)
  }

  @Test
  fun `cuentas - mas de las que caben dice cuantas faltan pero el total las incluye`() {
    val rows = (1..7).map { "C$it" to 100L * it }.toTypedArray()
    val view = Views.accounts(accounts(2800, *rows), ok, now, tz)
    assertEquals(5, view.rows.size)
    assertEquals("C1", view.rows.first().first)
    assertEquals("y 2 más", view.more)
    assertEquals("28,00 €", view.total)
  }

  @Test
  fun `cuentas - saldo negativo y ninguna cuenta`() {
    assertEquals("-1,00 €", Views.accounts(accounts(-100, "A" to -100), ok, now, tz).total)
    val empty = Views.accounts(Snapshot(AccountsData(0, emptyList()), 0), ok, now, tz)
    assertEquals("0,00 €", empty.total)
    assertTrue(empty.rows.isEmpty())
    assertFalse(empty.footerIsWarning)
  }
}
