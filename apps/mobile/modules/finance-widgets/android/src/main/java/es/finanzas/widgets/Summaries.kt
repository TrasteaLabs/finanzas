package es.finanzas.widgets

import java.util.TimeZone

/** Lo ya calculado del widget de gasto; es lo que se guarda como instantánea. */
data class SpendData(
  /** `YYYY-MM`. */
  val month: String,
  val spentCents: Long,
  val averageCents: Long,
  val inTransitCents: Long,
  val inTransitCount: Int,
)

data class AccountRow(val name: String, val balanceCents: Long)

data class AccountsData(val accounts: List<AccountRow>)

object Summaries {
  /**
   * Gasto del mes + lo «en camino»: borradores del móvil de tipo gasto (R10: no cuentan en el gasto
   * hasta que llega el extracto). La pata en borrador de un cajero no es `NOTIFICATION`, no entra.
   */
  fun spend(dashboard: DashboardData, drafts: List<DraftEntry>): SpendData {
    val inTransit = drafts.filter { it.origin == "NOTIFICATION" && it.type == "WITHDRAWAL" && it.amountCents < 0 }
    return SpendData(
      month = dashboard.month,
      spentCents = dashboard.expenseCents,
      averageCents = dashboard.averageCents,
      inTransitCents = -inTransit.sumOf { it.amountCents },
      inTransitCount = inTransit.size,
    )
  }

  /** Cuentas propias de activo; una que aún no se ha importado y está a 0 no dice nada. */
  fun accounts(accounts: List<AccountData>): AccountsData =
    AccountsData(
      accounts
        .filter { it.type == "ASSET" && (it.imported || it.balanceCents != 0L) }
        .map { AccountRow(it.name, it.balanceCents) },
    )
}

/** Textos del widget de gasto, listos para pintar. `null` = esa línea no se muestra. */
data class SpendView(
  val title: String,
  val main: String,
  val average: String?,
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

  fun spend(snapshot: Snapshot<SpendData>?, status: Status?, now: Long, tz: TimeZone): SpendView {
    val footer = Footer.of(status, snapshot?.fetchedAt, now, tz)
    val data = snapshot?.data ?: return SpendView("Gasto del mes", "—", null, null, null, footer.text, footer.warning)
    val hasAverage = data.averageCents > 0
    // Entero, con las mitades hacia arriba; sin decimales.
    val percent =
      if (hasAverage) "${Math.floorDiv(data.spentCents * 100 + data.averageCents / 2, data.averageCents)} % de la media" else null
    val inTransit =
      // Una sola línea corta: en un widget de 2×2 celdas no cabe más (el número de pagos se quedó fuera).
      if (data.inTransitCount > 0) "+ ${Money.format(data.inTransitCents)} en camino" else null
    return SpendView(
      title = "Gasto de ${monthName(data.month)}",
      main = Money.format(data.spentCents),
      average = if (hasAverage) "Media: ${Money.format(data.averageCents)}" else null,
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
   * La línea del banco del widget «Saldo de cuentas», de `GET /api/bank/status`. Las mismas reglas que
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
    val data = snapshot?.data ?: return AccountsView("Saldo de cuentas", "—", emptyList(), null, bankLine(bank, now), footer.text, footer.warning)
    // En el orden que eligió quien la usa (Ajustes > Cuentas, encargo 020), como en la app.
    val sorted = data.accounts
    val rows = sorted.take(MAX_ACCOUNT_ROWS).map { it.name to Money.format(it.balanceCents) }
    val hidden = sorted.size - rows.size
    return AccountsView(
      title = "Saldo de cuentas",
      // El total suma todas las cuentas, aunque no quepan en la lista.
      total = Money.format(sorted.sumOf { it.balanceCents }),
      rows = rows,
      more = if (hidden > 0) "y $hidden más" else null,
      bank = bankLine(bank, now),
      footer = footer.text,
      footerIsWarning = footer.warning,
    )
  }
}
