package es.finanzas.notificationlistener

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

/**
 * Una fila de la cola. En las de OTP todo lo que no es paquete y fecha va a null.
 * `localEventId` se pone al capturar y es la clave con la que el servidor evita duplicados.
 */
data class StoredNotification(
  val id: Long,
  val localEventId: String,
  val packageName: String,
  val postedAt: Long,
  val capturedAt: Long,
  val sentAt: Long?,
  val sendError: String?,
  val otpDetected: Boolean,
  val title: String?,
  val text: String?,
  val bigText: String?,
  val subText: String?,
  val extras: String?,
) {
  fun toMap(): Map<String, Any?> =
    mapOf(
      "id" to id,
      "localEventId" to localEventId,
      "package" to packageName,
      "postedAt" to postedAt.toDouble(),
      "capturedAt" to capturedAt.toDouble(),
      "sentAt" to sentAt?.toDouble(),
      "sendError" to sendError,
      "otpDetected" to otpDetected,
      "title" to title.takeUnless { otpDetected },
      "text" to text.takeUnless { otpDetected },
      "bigText" to bigText.takeUnless { otpDetected },
    )

  /** Formato de la exportación de la grabadora (versión 1). */
  fun toJson(): JSONObject {
    val json =
      JSONObject()
        .put("id", id)
        .put("package", packageName)
        .put("postedAt", postedAt)
        .put("postedAtIso", isoDate(postedAt))
        .put("otpDetected", otpDetected)
    if (otpDetected) return json
    return json
      .put("title", title ?: JSONObject.NULL)
      .put("text", text ?: JSONObject.NULL)
      .put("bigText", bigText ?: JSONObject.NULL)
      .put("subText", subText ?: JSONObject.NULL)
      .put("extras", extras?.let { JSONObject(it) } ?: JSONObject.NULL)
  }

  /**
   * Lo que se manda al servidor (`RecorderNotification` de `@finanzas/schema`): las mismas claves
   * siempre, aunque sea un OTP, y entonces sin ningún texto (R21).
   */
  fun toIngestJson(): JSONObject {
    // Un pago en efectivo (3e) guarda su evento `CASH` ya hecho en `extras`.
    if (packageName == CASH_PACKAGE && extras != null) return JSONObject(extras)
    val json = toJson()
    if (otpDetected) {
      json
        .put("title", JSONObject.NULL)
        .put("text", JSONObject.NULL)
        .put("bigText", JSONObject.NULL)
        .put("subText", JSONObject.NULL)
        .put("extras", JSONObject())
    } else if (extras == null) {
      json.put("extras", JSONObject())
    }
    return json
  }
}

/** Paquete falso de las filas de efectivo: comparten la cola, pero no son notificaciones. */
const val CASH_PACKAGE = "es.finanzas.cash"

internal fun isoDate(millis: Long): String =
  SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.ROOT).format(Date(millis))

/** Cuántas hay por enviar (sin contar las marcas de OTP), desde cuándo, y cuántas están apartadas por error. */
data class QueueStats(val pending: Int, val oldestPendingCapturedAt: Long?, val failed: Int)

/**
 * Cola local de lo capturado: una tabla en la que solo se inserta. Nada se borra al enviar, solo
 * se marca (`sent_at`); un lote que el servidor rechaza se aparta con `send_error`.
 */
class NotificationStore(
  context: Context,
  name: String? = "notifications.db",
  private val clock: () -> Long = System::currentTimeMillis,
  private val newId: () -> String = { UUID.randomUUID().toString() },
) : SQLiteOpenHelper(context.applicationContext, name, null, VERSION) {
  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL(
      """
      CREATE TABLE notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        package TEXT NOT NULL,
        posted_at INTEGER NOT NULL,
        otp_detected INTEGER NOT NULL,
        title TEXT,
        text TEXT,
        big_text TEXT,
        sub_text TEXT,
        extras TEXT,
        local_event_id TEXT NOT NULL,
        captured_at INTEGER NOT NULL,
        sent_at INTEGER,
        send_error TEXT
      )
      """.trimIndent(),
    )
    db.execSQL("CREATE UNIQUE INDEX notifications_local_event_id ON notifications (local_event_id)")
  }

  /**
   * v1 (grabadora) → v2 (cola): las filas que ya había reciben su UUID, `captured_at` = su fecha
   * de publicación y quedan sin enviar. Los textos no se tocan.
   */
  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
    if (oldVersion < 2) {
      db.execSQL("ALTER TABLE notifications ADD COLUMN local_event_id TEXT")
      db.execSQL("ALTER TABLE notifications ADD COLUMN captured_at INTEGER")
      db.execSQL("ALTER TABLE notifications ADD COLUMN sent_at INTEGER")
      db.execSQL("ALTER TABLE notifications ADD COLUMN send_error TEXT")
      val ids = mutableListOf<Long>()
      db.rawQuery("SELECT id FROM notifications", null).use { while (it.moveToNext()) ids.add(it.getLong(0)) }
      ids.forEach { id ->
        db.execSQL(
          "UPDATE notifications SET local_event_id = ?, captured_at = posted_at WHERE id = ?",
          arrayOf<Any>(newId(), id),
        )
      }
      db.execSQL("CREATE UNIQUE INDEX notifications_local_event_id ON notifications (local_event_id)")
    }
  }

  fun insertOtpMarker(packageName: String, postedAt: Long): String =
    insert(ContentValues().apply {
      put("package", packageName)
      put("posted_at", postedAt)
      put("otp_detected", 1)
    })

  fun insertFull(packageName: String, postedAt: Long, fields: NotificationFields, extras: JSONObject): String =
    insert(ContentValues().apply {
      put("package", packageName)
      put("posted_at", postedAt)
      put("otp_detected", 0)
      put("title", fields.title)
      put("text", fields.text)
      put("big_text", fields.bigText)
      put("sub_text", fields.subText)
      put("extras", extras.toString())
    })

  /**
   * Encola un pago en efectivo (`CashIngestEvent` ya serializado). El `localEventId` lo pone quien
   * llama y es idempotente: repetirlo no duplica la fila. Devuelve `true` si la fila es nueva.
   */
  fun insertCash(localEventId: String, eventJson: String, capturedAt: Long): Boolean {
    val values =
      ContentValues().apply {
        put("package", CASH_PACKAGE)
        put("posted_at", capturedAt)
        put("otp_detected", 0)
        put("extras", eventJson)
        put("local_event_id", localEventId)
        put("captured_at", capturedAt)
      }
    return writableDatabase.insertWithOnConflict("notifications", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1L
  }

  /** Pone el `localEventId` y la hora de captura, e inserta. Devuelve el `localEventId`. */
  private fun insert(values: ContentValues): String {
    val localEventId = newId()
    values.put("local_event_id", localEventId)
    values.put("captured_at", clock())
    writableDatabase.insertOrThrow("notifications", null, values)
    return localEventId
  }

  fun count(): Int = scalarInt("SELECT COUNT(*) FROM notifications WHERE package != '$CASH_PACKAGE'")

  /** Lo que falta por enviar, de la más antigua a la más reciente. Incluye marcas de OTP (el servidor las ignora). */
  fun pending(limit: Int): List<StoredNotification> =
    query(
      "SELECT * FROM notifications WHERE sent_at IS NULL AND send_error IS NULL ORDER BY id LIMIT ?",
      arrayOf(limit.toString()),
    )

  fun failed(limit: Int): List<StoredNotification> =
    query(
      "SELECT * FROM notifications WHERE sent_at IS NULL AND send_error IS NOT NULL ORDER BY id LIMIT ?",
      arrayOf(limit.toString()),
    )

  fun stats(): QueueStats {
    val where = "sent_at IS NULL AND send_error IS NULL AND otp_detected = 0"
    val oldest =
      readableDatabase.rawQuery("SELECT MIN(captured_at) FROM notifications WHERE $where", null).use {
        it.moveToFirst()
        if (it.isNull(0)) null else it.getLong(0)
      }
    return QueueStats(
      pending = scalarInt("SELECT COUNT(*) FROM notifications WHERE $where"),
      oldestPendingCapturedAt = oldest,
      failed = scalarInt("SELECT COUNT(*) FROM notifications WHERE sent_at IS NULL AND send_error IS NOT NULL"),
    )
  }

  /** Marca como enviadas (solo las que no lo estaban: la primera marca no se pisa). Devuelve cuántas cambiaron. */
  fun markSent(localEventIds: Collection<String>): Int =
    update(localEventIds, "sent_at = ?, send_error = NULL", clock().toString())

  /** Aparta un lote que el servidor ha rechazado: no se reenvía hasta `retryFailed`. */
  fun markFailed(localEventIds: Collection<String>, error: String): Int =
    update(localEventIds, "send_error = ?", error.take(300))

  /** Devuelve a la cola lo apartado por error. */
  fun retryFailed(): Int {
    val statement =
      writableDatabase.compileStatement("UPDATE notifications SET send_error = NULL WHERE sent_at IS NULL AND send_error IS NOT NULL")
    return statement.executeUpdateDelete()
  }

  private fun update(ids: Collection<String>, set: String, value: String): Int {
    var changed = 0
    val db = writableDatabase
    db.beginTransaction()
    try {
      ids.chunked(500).forEach { chunk ->
        val marks = chunk.joinToString(",") { "?" }
        val statement = db.compileStatement("UPDATE notifications SET $set WHERE sent_at IS NULL AND local_event_id IN ($marks)")
        // El primer parámetro es siempre el valor; en `sent_at` va como texto y SQLite lo guarda como entero.
        statement.bindString(1, value)
        chunk.forEachIndexed { index, id -> statement.bindString(index + 2, id) }
        changed += statement.executeUpdateDelete()
      }
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
    return changed
  }

  fun recent(limit: Int): List<StoredNotification> =
    query("SELECT * FROM notifications WHERE package != ? ORDER BY id DESC LIMIT ?", arrayOf(CASH_PACKAGE, limit.toString()))

  fun all(): List<StoredNotification> =
    query("SELECT * FROM notifications WHERE package != ? ORDER BY id", arrayOf(CASH_PACKAGE))

  fun exportJson(): String {
    val items = JSONArray()
    all().forEach { items.put(it.toJson()) }
    return JSONObject()
      .put("format", "finanzas-grabadora")
      .put("version", 1)
      .put("exportedAt", isoDate(clock()))
      .put("notifications", items)
      .toString(2)
  }

  private fun scalarInt(sql: String): Int =
    readableDatabase.rawQuery(sql, null).use {
      it.moveToFirst()
      it.getInt(0)
    }

  private fun query(sql: String, args: Array<String>?): List<StoredNotification> =
    readableDatabase.rawQuery(sql, args).use { cursor ->
      buildList { while (cursor.moveToNext()) add(cursor.toStored()) }
    }

  private fun Cursor.toStored() =
    StoredNotification(
      id = getLong(getColumnIndexOrThrow("id")),
      localEventId = getString(getColumnIndexOrThrow("local_event_id")),
      packageName = getString(getColumnIndexOrThrow("package")),
      postedAt = getLong(getColumnIndexOrThrow("posted_at")),
      capturedAt = getLong(getColumnIndexOrThrow("captured_at")),
      sentAt = longOrNull("sent_at"),
      sendError = stringOrNull("send_error"),
      otpDetected = getInt(getColumnIndexOrThrow("otp_detected")) == 1,
      title = stringOrNull("title"),
      text = stringOrNull("text"),
      bigText = stringOrNull("big_text"),
      subText = stringOrNull("sub_text"),
      extras = stringOrNull("extras"),
    )

  private fun Cursor.stringOrNull(column: String): String? {
    val index = getColumnIndexOrThrow(column)
    return if (isNull(index)) null else getString(index)
  }

  private fun Cursor.longOrNull(column: String): Long? {
    val index = getColumnIndexOrThrow(column)
    return if (isNull(index)) null else getLong(index)
  }

  companion object {
    const val VERSION = 2

    @Volatile private var instance: NotificationStore? = null

    fun get(context: Context): NotificationStore =
      instance ?: synchronized(this) { instance ?: NotificationStore(context).also { instance = it } }
  }
}
