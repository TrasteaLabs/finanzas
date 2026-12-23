package es.finanzas.widgets

import java.util.TimeZone

/** Lo ya calculado del widget de gasto; es lo que se guarda como instantánea. */
data class SpendData(
  /** El mismo periodo de Inicio: el mes natural o el de nómina. */
  val period: PeriodData,
  val spentCents: Long,
  /** «Lo normal» de Inicio; `null` sin meses anteriores. */
  val normalCents: Long?,
  val inTransitCents: Long,
  val inTransitCount: Int,
)

data class AccountRow(val name: String, val balanceCents: Long)

/** `totalCents` es el «Saldo total» de Inicio, no una suma hecha aquí. */
data class AccountsData(val totalCents: Long, val accounts: List<AccountRow>)

object Summaries {
  /**
   * Gasto del mes + lo «en camino»: borradores del móvil de tipo gasto (R10: no cuentan en el gasto
   * hasta que llega el extracto). La pata en borrador de un cajero no es `NOTIFICATION`, no entra.
   */
  fun spend(panel: PanelData, drafts: List<DraftEntry>): SpendData {
    val inTransit = drafts.filter { it.origin == "NOTIFICATION" && it.type == "WITHDRAWAL" && it.amountCents < 0 }
    return SpendData(
      period = panel.period,
      spentCents = panel.spentCents,
      normalCents = panel.normalCents,
      inTransitCents = -inTransit.sumOf { it.amountCents },
      inTransitCount = inTransit.size,
    )
  }

  /** Cada cuenta con lo que cuenta en el saldo total (el fondo, a su precio): las filas lo suman. */
  fun accounts(panel: PanelData): AccountsData = AccountsData(panel.totalCents, panel.accounts)
}

/** Textos del widget de gasto, listos para pintar. `null` = esa línea no se muestra. */
data class SpendView(
  val title: String,
  val main: String,
  /** «del 1 al 30 nov», como en Inicio. */
  val range: String?,
  val normal: String?,
  val percent: String?,
  val inTransit: String?,
  val footer: String,
  val footerIsWarning: Boolean,
)

data class AccountsView(
  val title: String,
  val total: String,
  val rows: List<Pair<String, String>>,
  val more: String?,
  /** «Renovar BBVA en N días» o «BBVA sin conexión»; `null` si no hay nada que avisar. */
  val bank: String?,
  val footer: String,
  val footerIsWarning: Boolean,
)

object Views {
  const val MAX_ACCOUNT_ROWS = 5

  private val MONTHS =
    listOf(
      "enero", "febrero", "marzo", "abril", "mayo", "junio",
      "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
    )

  fun monthName(month: String): String {
    val index = (month.substringAfter('-', "").toIntOrNull() ?: 0) - 1
    return MONTHS.getOrNull(index) ?: month
  }

  /** «2026-11-05» → «5 nov». */
  private fun shortDate(date: String): String =
    "${date.takeLast(2).toIntOrNull() ?: date.takeLast(2)} ${monthName(date.take(7)).take(3)}"

  /** Los días del periodo, con el mismo texto que la app (`periodRange` de `@finanzas/panel`). */
  fun range(p: PeriodData): String {
    if (p.late) return "desde el ${shortDate(p.from)}"
    val from = if (p.from.take(7) == p.to.take(7)) shortDate(p.from).substringBefore(' ') else shortDate(p.from)
    return "del $from al ${shortDate(p.to)}"
  }

  fun spend(snapshot: Snapshot<SpendData>?, status: Status?, now: Long, tz: TimeZone): SpendView {
    val footer = Footer.of(status, snapshot?.fetchedAt, now, tz)
    val data = snapshot?.data ?: return SpendView("Gasto del mes", "—", null, null, null, null, footer.text, footer.warning)
    val normal = data.normalCents?.takeIf { it > 0 }
    // Entero, con las mitades hacia arriba; sin decimales.
    val percent =
      if (normal != null) "${Math.floorDiv(data.spentCents * 100 + normal / 2, normal)} % de lo normal" else null
    val inTransit =
      // Una sola línea corta: en un widget de 2×2 celdas no cabe más (el número de pagos se quedó fuera).
      if (data.inTransitCount > 0) "+ ${Money.format(data.inTransitCents)} en camino" else null
    return SpendView(
      // En corto: a 2×2 celdas «Gasto de noviembre» y los céntimos de lo normal salían cortados (024).
      title = "Gasto de ${monthName(data.period.month).take(3)}",
      main = Money.format(data.spentCents),
      range = range(data.period),
      normal = if (normal != null) "Lo normal: ${Money.euros(normal)}" else null,
      percent = percent,
      inTransit = inTransit,
      footer = footer.text,
      footerIsWarning = footer.warning,
    )
  }

  private const val DAY_MS = 24 * 60 * 60 * 1000L
  private const val WARN_DAYS = 15
  private const val STALE_MS = 48 * 60 * 60 * 1000L

  /**
   * La línea del banco del widget «Saldo total», de `GET /api/bank/status`. Las mismas reglas que
   * la banda de la app: caducada o revocada, o más de 48 h sin sincronizar bien → «sin conexión»;
   * 15 días o menos para caducar → «Renovar … en N días». Una conexión que nunca se hizo no avisa.
   */
  fun bankLine(snapshot: Snapshot<BankData>?, now: Long): String? {
    val lines =
      snapshot?.data?.connections.orEmpty().mapNotNull { c ->
        if (c.status == "NOT_CONFIGURED" && c.validUntilMs == null) return@mapNotNull null
        val days = c.validUntilMs?.let { Math.floorDiv(it - now, DAY_MS) }
        val good = c.lastGoodSyncMs
        val stale = if (good == null) c.status == "ERROR" else now - good > STALE_MS
        when {
          c.status == "REVOKED" || c.status == "EXPIRED" || (days != null && days < 0) || stale ->
            "${c.name} sin conexión"
          days != null && days <= WARN_DAYS ->
            "Renovar ${c.name} " + (if (days <= 0) "hoy" else if (days == 1L) "en 1 día" else "en $days días")
          else -> null
        }
      }
    return lines.takeIf { it.isNotEmpty() }?.joinToString("\n")
  }

  fun accounts(
    snapshot: Snapshot<AccountsData>?,
    status: Status?,
    now: Long,
    tz: TimeZone,
    bank: Snapshot<BankData>? = null,
  ): AccountsView {
    val footer = Footer.of(status, snapshot?.fetchedAt, now, tz)
    val data = snapshot?.data ?: return AccountsView("Saldo total", "—", emptyList(), null, bankLine(bank, now), footer.text, footer.warning)
    // En el orden que eligió quien la usa (Ajustes > Cuentas, encargo 020), como en la app.
    val sorted = data.accounts
    val rows = sorted.take(MAX_ACCOUNT_ROWS).map { it.name to Money.format(it.balanceCents) }
    val hidden = sorted.size - rows.size
    return AccountsView(
      title = "Saldo total",
      total = Money.format(data.totalCents),
      rows = rows,
      more = if (hidden > 0) "y $hidden más" else null,
      bank = bankLine(bank, now),
      footer = footer.text,
      footerIsWarning = footer.warning,
    )
  }
}
