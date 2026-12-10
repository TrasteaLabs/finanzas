package es.finanzas.notificationlistener

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.test.core.app.ApplicationProvider
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NotificationStoreTest {
  private lateinit var context: Context
  private var now = 1_000L
  private lateinit var store: NotificationStore

  private val fields = NotificationFields(title = "Pago", text = "Has pagado 12,34 €")
  private val extras = JSONObject().put("key", "0|app|1").put("textLines", JSONArray())

  @Before
  fun setUp() {
    context = ApplicationProvider.getApplicationContext()
    context.deleteDatabase(DB)
    store = NotificationStore(context, DB, clock = { now })
  }

  @After
  fun tearDown() {
    store.close()
    context.deleteDatabase(DB)
  }

  @Test
  fun everyCapturedNotificationGetsItsOwnUuidAndIsUnsent() {
    val a = store.insertFull("com.example.bank", 500, fields, extras)
    val b = store.insertFull("com.example.bank", 600, fields, extras)
    assertFalse(a == b)
    // Es un UUID válido (lo exige `z.uuid()` del servidor).
    assertEquals(a, UUID.fromString(a).toString())
    val pending = store.pending(10)
    assertEquals(listOf(a, b), pending.map { it.localEventId })
    assertTrue(pending.all { it.sentAt == null && it.sendError == null })
  }

  @Test
  fun capturedAtIsTheClockAtInsertion() {
    now = 7_777
    store.insertFull("com.example.bank", 500, fields, extras)
    assertEquals(7_777L, store.pending(1).single().capturedAt)
  }

  @Test
  fun markSentKeepsTheRowAndTakesItOutOfThePendingList() {
    val a = store.insertFull("com.example.bank", 500, fields, extras)
    val b = store.insertFull("com.example.bank", 600, fields, extras)
    now = 9_000
    assertEquals(1, store.markSent(listOf(a)))
    assertEquals(listOf(b), store.pending(10).map { it.localEventId })
    assertEquals(2, store.count()) // append-only: nada se borra
    assertEquals(9_000L, store.all().first { it.localEventId == a }.sentAt)
  }

  @Test
  fun markSentTwiceKeepsTheFirstMark() {
    val a = store.insertFull("com.example.bank", 500, fields, extras)
    now = 2_000
    store.markSent(listOf(a))
    now = 3_000
    assertEquals(0, store.markSent(listOf(a)))
    assertEquals(2_000L, store.all().single().sentAt)
  }

  @Test
  fun failedBatchesAreSetAsideAndRetryPutsThemBack() {
    val a = store.insertFull("com.example.bank", 500, fields, extras)
    val b = store.insertFull("com.example.bank", 600, fields, extras)
    assertEquals(1, store.markFailed(listOf(a), "HTTP 400"))
    assertEquals(listOf(b), store.pending(10).map { it.localEventId })
    assertEquals(listOf(a), store.failed(10).map { it.localEventId })
    assertEquals(QueueStats(pending = 1, oldestPendingCapturedAt = 1_000, failed = 1), store.stats())
    assertEquals(1, store.retryFailed())
    assertEquals(listOf(a, b), store.pending(10).map { it.localEventId })
    assertEquals(0, store.stats().failed)
  }

  @Test
  fun aSentRowCannotBeSetAsideAsFailedAfterwards() {
    val a = store.insertFull("com.example.bank", 500, fields, extras)
    store.markSent(listOf(a))
    assertEquals(0, store.markFailed(listOf(a), "HTTP 400"))
    assertNull(store.all().single().sendError)
  }

  @Test
  fun statsIgnoreOtpMarkersAndTrackTheOldestPending() {
    now = 1_000
    store.insertOtpMarker("com.example.bank", 400)
    now = 2_000
    val first = store.insertFull("com.example.bank", 500, fields, extras)
    now = 3_000
    store.insertFull("com.example.bank", 600, fields, extras)
    assertEquals(QueueStats(2, 2_000, 0), store.stats())
    now = 4_000
    store.markSent(listOf(first))
    assertEquals(QueueStats(1, 3_000, 0), store.stats())
  }

  @Test
  fun emptyQueueHasNoOldest() {
    assertEquals(QueueStats(0, null, 0), store.stats())
  }

  @Test
  fun otpMarkersKeepNoTextAndAreSentWithEmptyFields() {
    store.insertOtpMarker("com.example.bank", 400)
    val row = store.pending(1).single()
    assertTrue(row.otpDetected)
    assertNull(row.title)
    assertNull(row.text)
    assertNull(row.bigText)
    assertNull(row.extras)
    val json = row.toIngestJson()
    assertTrue(json.getBoolean("otpDetected"))
    assertTrue(json.isNull("title"))
    assertTrue(json.isNull("text"))
    assertTrue(json.isNull("bigText"))
    assertTrue(json.isNull("subText"))
    assertEquals(0, json.getJSONObject("extras").length())
    assertNotNull(json.getString("postedAtIso"))
  }

  @Test
  fun ingestJsonCarriesTheRecordedFieldsAndExtras() {
    store.insertFull("com.example.bank", 1_700_000_000_000, fields, extras)
    val json = store.pending(1).single().toIngestJson()
    assertEquals("com.example.bank", json.getString("package"))
    assertEquals(1_700_000_000_000, json.getLong("postedAt"))
    assertEquals("Pago", json.getString("title"))
    assertEquals("Has pagado 12,34 €", json.getString("text"))
    assertTrue(json.isNull("bigText"))
    assertEquals("0|app|1", json.getJSONObject("extras").getString("key"))
    assertFalse(json.getBoolean("otpDetected"))
  }

  @Test
  fun pendingRespectsTheLimitAndKeepsTheCaptureOrder() {
    val ids = (1..5).map { store.insertFull("com.example.bank", it * 100L, fields, extras) }
    assertEquals(ids.take(3), store.pending(3).map { it.localEventId })
  }

  @Test
  fun upgradeFromTheRecorderGivesEachOldRowAUuidAndLeavesItUnsent() {
    store.close()
    context.deleteDatabase(DB)
    // Base de la grabadora (v1): sin cola.
    val path = context.getDatabasePath(DB)
    path.parentFile?.mkdirs()
    SQLiteDatabase.openOrCreateDatabase(path, null).use { db ->
      db.execSQL(
        "CREATE TABLE notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, package TEXT NOT NULL, " +
          "posted_at INTEGER NOT NULL, otp_detected INTEGER NOT NULL, title TEXT, text TEXT, big_text TEXT, " +
          "sub_text TEXT, extras TEXT)",
      )
      db.execSQL("INSERT INTO notifications (package, posted_at, otp_detected, title) VALUES ('com.example.bank', 1234, 0, 'Viejo')")
      db.execSQL("INSERT INTO notifications (package, posted_at, otp_detected) VALUES ('com.example.bank', 5678, 1)")
      db.version = 1
    }
    var n = 0
    store = NotificationStore(context, DB, clock = { now }, newId = { "00000000-0000-4000-8000-00000000000${++n}" })
    val rows = store.all()
    assertEquals(listOf<String?>("Viejo", null), rows.map { it.title })
    assertEquals(2, rows.map { it.localEventId }.toSet().size)
    assertEquals(listOf(1234L, 5678L), rows.map { it.capturedAt })
    assertTrue(rows.all { it.sentAt == null && it.sendError == null })
    // Y después se captura con normalidad.
    store.insertFull("com.example.bank", 9, fields, extras)
    assertEquals(3, store.count())
  }

  @Test
  fun cashEventSharesTheQueueButIsNotANotification() {
    val id = "11111111-1111-4111-8111-111111111111"
    val event = JSONObject().put("type", "CASH").put("localEventId", id).put("amountCents", -1250)
    now = 4_000
    assertTrue(store.insertCash(id, event.toString(), now))
    // Tocar dos veces «Guardar» no duplica la fila.
    assertFalse(store.insertCash(id, event.toString(), now))

    val pending = store.pending(10).single()
    assertEquals(id, pending.localEventId)
    assertEquals(4_000L, pending.capturedAt)
    // Se manda tal cual el evento `CASH`.
    assertEquals(event.toString(), pending.toIngestJson().toString())
    // Cuenta en la cola...
    assertEquals(1, store.stats().pending)
    assertEquals(4_000L, store.stats().oldestPendingCapturedAt)
    // ...pero no es una notificación: ni en lo reciente, ni en el total, ni en la exportación.
    assertTrue(store.recent(10).isEmpty())
    assertEquals(0, store.count())
    assertEquals(0, JSONObject(store.exportJson()).getJSONArray("notifications").length())

    assertEquals(1, store.markSent(listOf(id)))
    assertTrue(store.pending(10).isEmpty())
  }

  private companion object {
    const val DB = "store-test.db"
  }
}
