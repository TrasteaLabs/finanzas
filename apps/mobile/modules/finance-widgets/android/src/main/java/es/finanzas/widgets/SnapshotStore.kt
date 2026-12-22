package es.finanzas.widgets

import android.content.SharedPreferences
import org.json.JSONObject

enum class Kind { SPEND, ACCOUNTS, BANK }

/**
 * Última instantánea buena de cada widget y cómo salió el último intento. Un fallo nunca pisa la
 * instantánea: solo cambia el estado. Preferencias privadas de la app (como la cola de notificaciones).
 */
class SnapshotStore(private val prefs: SharedPreferences) {
  fun saveSpend(snapshot: Snapshot<SpendData>) {
    val d = snapshot.data
    val json =
      JSONObject()
        .put("month", d.period.month)
        .put("from", d.period.from)
        .put("to", d.period.to)
        .put("late", d.period.late)
        .put("spent", d.spentCents)
        .put("normal", d.normalCents ?: JSONObject.NULL)
        .put("inTransit", d.inTransitCents)
        .put("inTransitCount", d.inTransitCount)
        .put("at", snapshot.fetchedAt)
    prefs.edit().putString(SPEND, json.toString()).apply()
  }

  fun spend(): Snapshot<SpendData>? = read(SPEND) { json ->
    Snapshot(
      SpendData(
        period =
          PeriodData(json.getString("month"), json.getString("from"), json.getString("to"), json.getBoolean("late")),
        spentCents = json.getLong("spent"),
        normalCents = if (json.isNull("normal")) null else json.getLong("normal"),
        inTransitCents = json.getLong("inTransit"),
        inTransitCount = json.getInt("inTransitCount"),
      ),
      json.getLong("at"),
    )
  }

  fun saveAccounts(snapshot: Snapshot<AccountsData>) {
    val rows = org.json.JSONArray()
    snapshot.data.accounts.forEach { rows.put(JSONObject().put("name", it.name).put("balance", it.balanceCents)) }
    prefs.edit().putString(ACCOUNTS, JSONObject().put("total", snapshot.data.totalCents).put("accounts", rows).put("at", snapshot.fetchedAt).toString()).apply()
  }

  fun accounts(): Snapshot<AccountsData>? = read(ACCOUNTS) { json ->
    val rows = json.getJSONArray("accounts")
    Snapshot(
      AccountsData(
        json.getLong("total"),
        (0 until rows.length()).map { i ->
          val row = rows.getJSONObject(i)
          AccountRow(row.getString("name"), row.getLong("balance"))
        },
      ),
      json.getLong("at"),
    )
  }

  fun saveBank(snapshot: Snapshot<BankData>) {
    val rows = org.json.JSONArray()
    snapshot.data.connections.forEach {
      rows.put(
        JSONObject()
          .put("name", it.name)
          .put("status", it.status)
          .put("validUntil", it.validUntilMs ?: JSONObject.NULL)
          .put("lastGood", it.lastGoodSyncMs ?: JSONObject.NULL),
      )
    }
    prefs.edit().putString(BANK, JSONObject().put("connections", rows).put("at", snapshot.fetchedAt).toString()).apply()
  }

  fun bank(): Snapshot<BankData>? = read(BANK) { json ->
    val rows = json.getJSONArray("connections")
    Snapshot(
      BankData(
        (0 until rows.length()).map { i ->
          val row = rows.getJSONObject(i)
          BankConnectionData(
            row.getString("name"),
            row.getString("status"),
            if (row.isNull("validUntil")) null else row.getLong("validUntil"),
            if (row.isNull("lastGood")) null else row.getLong("lastGood"),
          )
        },
      ),
      json.getLong("at"),
    )
  }

  fun saveStatus(kind: Kind, status: Status) {
    val json = JSONObject().put("outcome", status.outcome.name).put("at", status.at)
    prefs.edit().putString("status_${kind.name}", json.toString()).apply()
  }

  fun status(kind: Kind): Status? = read("status_${kind.name}") { json ->
    Status(Outcome.valueOf(json.getString("outcome")), json.getLong("at"))
  }

  /** Al borrar la conexión no se queda ningún dato del servidor anterior. */
  fun clear() {
    prefs.edit().clear().apply()
  }

  // Una instantánea ilegible (de otra versión, p. ej.) se trata como si no hubiera.
  private fun <T> read(key: String, parse: (JSONObject) -> T): T? {
    val text = prefs.getString(key, null) ?: return null
    return try {
      parse(JSONObject(text))
    } catch (e: Exception) {
      null
    }
  }

  private companion object {
    const val SPEND = "spend"
    const val ACCOUNTS = "accounts"
    const val BANK = "bank"
  }
}
