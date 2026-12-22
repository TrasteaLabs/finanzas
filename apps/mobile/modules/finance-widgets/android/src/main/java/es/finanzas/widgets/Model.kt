package es.finanzas.widgets

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Una respuesta del servidor que no es lo que dice el contrato (`@finanzas/schema/api`). */
class UnexpectedResponse(message: String) : Exception(message)

/** Los días que cuenta el gasto: el mes natural o el de nómina (`PanelResponse.period`). */
data class PeriodData(val month: String, val from: String, val to: String, val late: Boolean)

/**
 * Lo que los dos widgets necesitan de `GET /api/panel` (022): las mismas cifras de Inicio, ya
 * calculadas por el servidor. Aquí no se suma ni se promedia nada.
 */
data class PanelData(
  val period: PeriodData,
  val spentCents: Long,
  /** «Lo normal»; `null` sin meses anteriores. */
  val normalCents: Long?,
  val totalCents: Long,
  val accounts: List<AccountRow>,
)

/** Un borrador de `GET /api/entries?status=DRAFT`. */
data class DraftEntry(val origin: String?, val type: String, val amountCents: Long)

data class DraftsPage(val drafts: List<DraftEntry>, val nextCursor: String?)

/** Una conexión de `GET /api/bank/status`, reducida a lo que el widget necesita. */
data class BankConnectionData(
  val name: String,
  val status: String,
  /** Hasta cuándo vale el permiso (ms); `null` si nunca se conectó. */
  val validUntilMs: Long?,
  /** Fin de la última sincronización buena (ms), o `null` si no se sabe. */
  val lastGoodSyncMs: Long?,
)

data class BankData(val connections: List<BankConnectionData>)

private fun JSONObject.long(name: String): Long {
  val value = opt(name)
  // `org.json` convierte «12» en 12 si se le pide; el contrato dice que es un número.
  if (value !is Number) throw UnexpectedResponse("«$name» no es un número")
  return value.toLong()
}

private fun JSONObject.string(name: String): String =
  opt(name) as? String ?: throw UnexpectedResponse("«$name» no es un texto")

private fun JSONObject.array(name: String): JSONArray =
  opt(name) as? JSONArray ?: throw UnexpectedResponse("«$name» no es una lista")

/** `isNull` da `true` también si la clave no existe; el contrato dice que el campo viene, con `null`. */
private fun JSONObject.nullOrMissing(name: String): Boolean {
  if (!has(name)) throw UnexpectedResponse("falta «$name»")
  return isNull(name)
}

private fun JSONObject.obj(name: String): JSONObject =
  opt(name) as? JSONObject ?: throw UnexpectedResponse("«$name» no es un objeto")

private inline fun <T> parsing(block: () -> T): T =
  try {
    block()
  } catch (e: JSONException) {
    throw UnexpectedResponse("JSON mal formado")
  }

/** Lectura tolerante de las respuestas: lo que no encaja es `UnexpectedResponse`, nunca otra excepción. */
object Responses {
  /** `GET /api/panel`: el gasto del periodo con «lo normal», el saldo total y con cuánto cuenta cada cuenta. */
  fun panel(body: String): PanelData = parsing {
    val json = JSONObject(body)
    val period = json.obj("period")
    val spending = json.obj("spending")
    val accounts = json.array("accounts")
    PanelData(
      period =
        PeriodData(
          month = period.string("month"),
          from = period.string("from"),
          to = period.string("to"),
          late = period.opt("late") as? Boolean ?: throw UnexpectedResponse("«late» no es un booleano"),
        ),
      spentCents = spending.long("totalCents"),
      normalCents = if (spending.nullOrMissing("normalCents")) null else spending.long("normalCents"),
      totalCents = json.obj("balance").long("totalCents"),
      accounts =
        (0 until accounts.length()).mapNotNull { i ->
          val account = accounts.opt(i) as? JSONObject ?: throw UnexpectedResponse("cuenta inválida")
          // Una cuenta que espera su primer extracto aún no tiene saldo: ni fila ni total.
          if (account.opt("pending") == true) null
          else AccountRow(account.string("name"), account.long("inTotalCents"))
        },
    )
  }

  fun drafts(body: String): DraftsPage = parsing {
    val json = JSONObject(body)
    val entries = json.array("entries")
    val drafts =
      (0 until entries.length()).map { i ->
        val entry = entries.opt(i) as? JSONObject ?: throw UnexpectedResponse("movimiento inválido")
        DraftEntry(
          origin = entry.opt("origin") as? String,
          type = entry.string("type"),
          amountCents = entry.long("amountCents"),
        )
      }
    DraftsPage(drafts, if (json.nullOrMissing("nextCursor")) null else json.string("nextCursor"))
  }

  /**
   * `GET /api/bank/status`. La última sincronización buena sale de las ejecuciones recientes con
   * resultado `OK` y de `lastSyncAt` si `lastSyncOk` es verdadero.
   */
  fun bank(body: String): BankData = parsing {
    val json = JSONObject(body)
    val goodRuns = mutableListOf<Long>()
    val runs = json.array("recentRuns")
    for (i in 0 until runs.length()) {
      val run = runs.opt(i) as? JSONObject ?: throw UnexpectedResponse("ejecución inválida")
      if (run.string("result") == "OK" && !run.nullOrMissing("finishedAt")) {
        Iso.parse(run.string("finishedAt"))?.let { goodRuns += it }
      }
    }
    val connections = json.array("connections")
    BankData(
      (0 until connections.length()).map { i ->
        val c = connections.opt(i) as? JSONObject ?: throw UnexpectedResponse("conexión inválida")
        val good = goodRuns.toMutableList()
        if (c.opt("lastSyncOk") == true && !c.nullOrMissing("lastSyncAt")) {
          Iso.parse(c.string("lastSyncAt"))?.let { good += it }
        }
        BankConnectionData(
          name = c.string("name"),
          status = c.string("status"),
          validUntilMs = if (c.nullOrMissing("validUntil")) null else Iso.parse(c.string("validUntil")),
          lastGoodSyncMs = good.maxOrNull(),
        )
      },
    )
  }
}
