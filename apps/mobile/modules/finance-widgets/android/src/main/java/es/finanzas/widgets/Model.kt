package es.finanzas.widgets

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Una respuesta del servidor que no es lo que dice el contrato (`@finanzas/schema/api`). */
class UnexpectedResponse(message: String) : Exception(message)

/** Lo que el widget de gasto necesita de `GET /api/dashboard`. */
data class DashboardData(val month: String, val expenseCents: Long, val averageCents: Long)

/** Un borrador de `GET /api/entries?status=DRAFT`. */
data class DraftEntry(val origin: String?, val type: String, val amountCents: Long)

data class DraftsPage(val drafts: List<DraftEntry>, val nextCursor: String?)

data class AccountData(
  val name: String,
  val type: String,
  val imported: Boolean,
  val balanceCents: Long,
)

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
  /**
   * Gasto del mes = `totals.expenseCents`; media = suma de `averagePrevious3Cents` de las categorías de
   * gasto sin madre (una hija ya suma en su madre).
   */
  fun dashboard(body: String): DashboardData = parsing {
    val json = JSONObject(body)
    val categories = json.array("categories")
    var average = 0L
    for (i in 0 until categories.length()) {
      val category = categories.opt(i) as? JSONObject ?: throw UnexpectedResponse("categoría inválida")
      if (category.string("kind") == "EXPENSE" && category.nullOrMissing("parentId")) {
        average += category.long("averagePrevious3Cents")
      }
    }
    DashboardData(
      month = json.string("month"),
      expenseCents = json.obj("totals").long("expenseCents"),
      averageCents = average,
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

  fun accounts(body: String): List<AccountData> = parsing {
    val accounts = JSONObject(body).array("accounts")
    (0 until accounts.length()).map { i ->
      val account = accounts.opt(i) as? JSONObject ?: throw UnexpectedResponse("cuenta inválida")
      AccountData(
        name = account.string("name"),
        type = account.string("type"),
        imported = account.opt("imported") as? Boolean ?: throw UnexpectedResponse("«imported» no es un booleano"),
        balanceCents = account.long("balanceCents"),
      )
    }
  }
}
