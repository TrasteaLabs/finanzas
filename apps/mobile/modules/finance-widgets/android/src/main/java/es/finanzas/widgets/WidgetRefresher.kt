package es.finanzas.widgets

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.Calendar
import java.util.TimeZone

data class HttpResult(val status: Int, val body: String)

/** Lo único que el refresco necesita de la red; en los tests es falso. Lanza `IOException` si no hay red. */
interface Transport {
  @Throws(IOException::class)
  fun get(url: String, token: String): HttpResult
}

class HttpTransport(private val timeoutMs: Int = 8_000) : Transport {
  override fun get(url: String, token: String): HttpResult {
    val connection = URL(url).openConnection() as HttpURLConnection
    try {
      connection.connectTimeout = timeoutMs
      connection.readTimeout = timeoutMs
      connection.setRequestProperty("Authorization", "Bearer $token")
      connection.setRequestProperty("Accept", "application/json")
      val status = connection.responseCode
      val stream = if (status in 200..299) connection.inputStream else connection.errorStream
      return HttpResult(status, stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty())
    } finally {
      connection.disconnect()
    }
  }
}

/**
 * Pide al servidor lo que enseñan los widgets y lo guarda. Cada widget es independiente: si falla
 * uno no se toca el otro, y un fallo (sin red, 401, respuesta rara, una petición a medias) conserva la
 * instantánea anterior. No escribe nada en el log: el token nunca sale de aquí.
 */
class WidgetRefresher(
  private val credentials: CredentialStore,
  private val snapshots: SnapshotStore,
  private val transport: Transport,
  private val now: () -> Long,
  private val timeZone: () -> TimeZone = { TimeZone.getDefault() },
) {
  private class Failure(val outcome: Outcome) : Exception()

  private var startedAt = 0L

  fun refresh(): Map<Kind, Outcome> {
    startedAt = now()
    val connection = credentials.load()
    val results = linkedMapOf<Kind, Outcome>()
    if (connection == null) {
      Kind.values().forEach { kind ->
        snapshots.saveStatus(kind, Status(Outcome.NOT_CONFIGURED, now()))
        results[kind] = Outcome.NOT_CONFIGURED
      }
      return results
    }

    // Sin red o con el token rechazado, las demás peticiones fallarían igual: no se repiten.
    var blocked: Outcome? = null
    fun section(kind: Kind, block: () -> Unit) {
      val outcome = blocked ?: attempt(block)
      if (outcome == Outcome.OFFLINE || outcome == Outcome.UNAUTHORIZED) blocked = outcome
      snapshots.saveStatus(kind, Status(outcome, now()))
      results[kind] = outcome
    }

    section(Kind.SPEND) { snapshots.saveSpend(Snapshot(fetchSpend(connection), now())) }
    section(Kind.ACCOUNTS) { snapshots.saveAccounts(Snapshot(fetchAccounts(connection), now())) }
    // El banco va el último y aparte: un servidor sin la fase 4 (404) no estropea los otros dos.
    section(Kind.BANK) { snapshots.saveBank(Snapshot(Responses.bank(get(connection, "/api/bank/status")), now())) }
    return results
  }

  private fun attempt(block: () -> Unit): Outcome =
    try {
      block()
      Outcome.OK
    } catch (f: Failure) {
      f.outcome
    } catch (e: UnexpectedResponse) {
      Outcome.UNEXPECTED
    } catch (e: Exception) {
      Outcome.UNEXPECTED
    }

  private fun get(connection: Connection, path: String): String {
    // Tope total: un servidor lento pero vivo no puede tener el receptor abierto indefinidamente.
    if (now() - startedAt > DEADLINE_MS) throw Failure(Outcome.UNEXPECTED)
    val response =
      try {
        transport.get(connection.baseUrl + path, connection.token)
      } catch (e: IOException) {
        throw Failure(Outcome.OFFLINE)
      }
    return when {
      response.status == 401 -> throw Failure(Outcome.UNAUTHORIZED)
      response.status !in 200..299 -> throw Failure(Outcome.UNEXPECTED)
      else -> response.body
    }
  }

  /** Dashboard del mes en curso y los borradores de ese mes (todas las páginas, como mucho 5). */
  private fun fetchSpend(connection: Connection): SpendData {
    val calendar = Calendar.getInstance(timeZone()).apply { timeInMillis = now() }
    val year = calendar.get(Calendar.YEAR)
    val month = calendar.get(Calendar.MONTH) + 1
    val last = calendar.getActualMaximum(Calendar.DAY_OF_MONTH)
    val monthText = "%04d-%02d".format(year, month)

    val dashboard = Responses.dashboard(get(connection, "/api/dashboard?month=$monthText"))
    val drafts = mutableListOf<DraftEntry>()
    var cursor: String? = null
    var pages = 0
    do {
      var path = "/api/entries?status=DRAFT&from=$monthText-01&to=$monthText-%02d&limit=500".format(last)
      if (cursor != null) path += "&cursor=" + URLEncoder.encode(cursor, "UTF-8")
      val page = Responses.drafts(get(connection, path))
      drafts += page.drafts
      cursor = page.nextCursor
      pages++
    } while (cursor != null && pages < MAX_PAGES)
    // Con más borradores de los que caben en las páginas, el «en camino» sería falso: mejor no guardar nada.
    if (cursor != null) throw Failure(Outcome.UNEXPECTED)
    return Summaries.spend(dashboard, drafts)
  }

  private fun fetchAccounts(connection: Connection): AccountsData =
    Summaries.accounts(Responses.accounts(get(connection, "/api/accounts")))

  private companion object {
    const val MAX_PAGES = 5
    const val DEADLINE_MS = 20_000L
  }
}
