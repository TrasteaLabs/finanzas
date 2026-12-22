package es.finanzas.widgets

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import java.io.IOException
import java.util.Calendar
import java.util.TimeZone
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

private val november = PeriodData("2026-11", "2026-11-01", "2026-11-30", false)

/** Cifrado de juguete: invierte los bytes. Basta para comprobar que el token no queda en claro. */
class FakeCipher : TokenCipher {
  override fun encrypt(plain: ByteArray) = plain.reversedArray()

  override fun decrypt(data: ByteArray) = data.reversedArray()
}

class FakeTransport : Transport {
  val calls = mutableListOf<Pair<String, String>>()
  val routes = mutableMapOf<String, () -> HttpResult>()

  override fun get(url: String, token: String): HttpResult {
    calls += url to token
    val route = routes.entries.firstOrNull { url.contains(it.key) } ?: error("ruta no prevista: $url")
    return route.value()
  }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RefresherTest {
  private val tz = TimeZone.getTimeZone("Europe/Madrid")
  private var now = at(2026, Calendar.NOVEMBER, 4, 14, 32)
  private lateinit var credentials: CredentialStore
  private lateinit var snapshots: SnapshotStore
  private lateinit var transport: FakeTransport
  private lateinit var refresher: WidgetRefresher

  private fun at(y: Int, m: Int, d: Int, h: Int, min: Int) =
    Calendar.getInstance(tz).apply { clear(); set(y, m, d, h, min) }.timeInMillis

  @Before
  fun setUp() {
    val context = ApplicationProvider.getApplicationContext<Context>()
    credentials = CredentialStore(context.getSharedPreferences("c", Context.MODE_PRIVATE), FakeCipher())
    snapshots = SnapshotStore(context.getSharedPreferences("s", Context.MODE_PRIVATE))
    snapshots.clear()
    credentials.clear()
    transport = FakeTransport()
    refresher = WidgetRefresher(credentials, snapshots, transport, { now })
    credentials.save("https://pc.example.ts.net/", "tok-secreto-1234")
    routeOk()
  }

  private fun routeOk() {
    transport.routes["/api/panel"] = { HttpResult(200, panel()) }
    transport.routes["/api/entries"] = {
      HttpResult(
        200,
        """{"entries":[{"type":"WITHDRAWAL","amountCents":-8500,"origin":"NOTIFICATION"}],"nextCursor":null}""",
      )
    }
    transport.routes["/api/bank/status"] = {
      HttpResult(
        200,
        """{"configured":true,"connections":[{"aspsp":"bbva","name":"BBVA","status":"EXPIRING","validUntil":"2026-11-14T10:00:00.000Z","daysLeft":9,"lastSyncAt":"2026-11-04T05:00:00.000Z","lastSyncOk":true}],"mismatches":[],"recentRuns":[]}""",
      )
    }
  }

  private fun panel(
    period: String = """{"month":"2026-11","from":"2026-11-01","to":"2026-11-30","kind":"CALENDAR","late":false}""",
    spent: Long = 123456,
  ) =
    """{"period":$period,"balance":{"totalCents":275000},"accounts":[{"name":"BBVA","balanceCents":1,"inTotalCents":250000},{"name":"Fondo","balanceCents":2,"inTotalCents":25000}],"spending":{"totalCents":$spent,"normalCents":150000}}"""

  @Test
  fun `exito - guarda las dos instantaneas con su hora y las peticiones llevan el token`() {
    val result = refresher.refresh()
    assertEquals(mapOf(Kind.SPEND to Outcome.OK, Kind.ACCOUNTS to Outcome.OK, Kind.BANK to Outcome.OK), result)
    assertEquals(SpendData(november, 123456, 150000, 8500, 1), snapshots.spend()!!.data)
    assertEquals(now, snapshots.spend()!!.fetchedAt)
    assertEquals(
      AccountsData(275000, listOf(AccountRow("BBVA", 250000), AccountRow("Fondo", 25000))),
      snapshots.accounts()!!.data,
    )
    assertEquals(Status(Outcome.OK, now), snapshots.status(Kind.SPEND))
    assertTrue(transport.calls.all { it.second == "tok-secreto-1234" })
    assertEquals("https://pc.example.ts.net/api/panel", transport.calls[0].first)
    // El panel se pide una vez para los dos widgets.
    assertEquals(1, transport.calls.count { it.first.endsWith("/api/panel") })
    assertEquals(
      "https://pc.example.ts.net/api/entries?status=DRAFT&from=2026-11-01&to=2026-11-30&limit=500",
      transport.calls[1].first,
    )
  }

  @Test
  fun `sin red - conserva la instantanea y la vuelta de la red la renueva`() {
    refresher.refresh()
    val before = snapshots.spend()
    now += 3_600_000
    transport.routes.keys.forEach { key -> transport.routes[key] = { throw IOException("sin red") } }

    val result = refresher.refresh()
    assertEquals(Outcome.OFFLINE, result[Kind.SPEND])
    assertEquals(Outcome.OFFLINE, result[Kind.ACCOUNTS])
    assertEquals(before, snapshots.spend())
    assertEquals(Status(Outcome.OFFLINE, now), snapshots.status(Kind.SPEND))
    assertEquals(
      "Sin conexión · dato de las 14:32",
      Views.spend(snapshots.spend(), snapshots.status(Kind.SPEND), now, tz).footer,
    )

    routeOk()
    refresher.refresh()
    assertEquals(now, snapshots.spend()!!.fetchedAt)
    assertEquals(Outcome.OK, snapshots.status(Kind.SPEND)!!.outcome)
  }

  @Test
  fun `sin red no se repiten las peticiones`() {
    transport.routes.keys.forEach { key -> transport.routes[key] = { throw IOException("sin red") } }
    refresher.refresh()
    assertEquals(1, transport.calls.size)
  }

  @Test
  fun `401 conserva la instantanea y avisa del token`() {
    refresher.refresh()
    val before = snapshots.accounts()
    transport.routes["/api/panel"] = { HttpResult(401, "{}") }
    val result = refresher.refresh()
    assertEquals(Outcome.UNAUTHORIZED, result[Kind.SPEND])
    assertEquals(Outcome.UNAUTHORIZED, result[Kind.ACCOUNTS])
    assertEquals(before, snapshots.accounts())
    assertEquals("El servidor no acepta el token", Views.accounts(before, snapshots.status(Kind.ACCOUNTS), now, tz).footer)
  }

  @Test
  fun `500 y json raro no pisan la instantanea`() {
    refresher.refresh()
    val before = snapshots.spend()
    transport.routes["/api/panel"] = { HttpResult(500, "error") }
    assertEquals(Outcome.UNEXPECTED, refresher.refresh()[Kind.SPEND])
    transport.routes["/api/panel"] = { HttpResult(200, "<html>") }
    assertEquals(Outcome.UNEXPECTED, refresher.refresh()[Kind.SPEND])
    assertEquals(before, snapshots.spend())
  }

  @Test
  fun `peticion a medias - panel bien y borradores mal no guarda nada del gasto, pero las cuentas si`() {
    transport.routes["/api/entries"] = { HttpResult(500, "") }
    val result = refresher.refresh()
    assertEquals(Outcome.UNEXPECTED, result[Kind.SPEND])
    assertNull(snapshots.spend())
    assertEquals(Outcome.OK, result[Kind.ACCOUNTS])
    assertNotNull(snapshots.accounts())
  }

  @Test
  fun `borradores en varias paginas se suman`() {
    var page = 0
    transport.routes["/api/entries"] = {
      page++
      if (page == 1) {
        HttpResult(200, """{"entries":[{"type":"WITHDRAWAL","amountCents":-100,"origin":"NOTIFICATION"}],"nextCursor":"c 1"}""")
      } else {
        HttpResult(200, """{"entries":[{"type":"WITHDRAWAL","amountCents":-200,"origin":"NOTIFICATION"}],"nextCursor":null}""")
      }
    }
    refresher.refresh()
    assertEquals(300, snapshots.spend()!!.data.inTransitCents)
    assertEquals(2, snapshots.spend()!!.data.inTransitCount)
    assertTrue(transport.calls.any { it.first.endsWith("&cursor=c+1") })
  }

  @Test
  fun `demasiadas paginas de borradores no guarda un en camino falso`() {
    transport.routes["/api/entries"] = { HttpResult(200, """{"entries":[],"nextCursor":"mas"}""") }
    assertEquals(Outcome.UNEXPECTED, refresher.refresh()[Kind.SPEND])
    assertNull(snapshots.spend())
  }

  @Test
  fun `un servidor lento corta el refresco a los 20 segundos sin pisar lo guardado`() {
    refresher.refresh()
    val before = snapshots.spend()
    // El panel tarda 25 s: ya no se piden ni los borradores ni el banco. Las cuentas venían en él (022).
    transport.routes["/api/panel"] = {
      now += 25_000
      HttpResult(200, panel(spent = 9))
    }
    val callsBefore = transport.calls.size
    val result = refresher.refresh()
    assertEquals(Outcome.UNEXPECTED, result[Kind.SPEND])
    assertEquals(Outcome.OK, result[Kind.ACCOUNTS])
    assertEquals(Outcome.UNEXPECTED, result[Kind.BANK])
    assertEquals(before, snapshots.spend())
    assertEquals(1, transport.calls.size - callsBefore)
  }

  @Test
  fun `el estado del banco se guarda y una linea de renovar sale en el widget de cuentas`() {
    refresher.refresh()
    assertEquals(Status(Outcome.OK, now), snapshots.status(Kind.BANK))
    assertEquals(
      "Renovar BBVA en 9 días",
      Views.accounts(snapshots.accounts(), snapshots.status(Kind.ACCOUNTS), now, tz, snapshots.bank()).bank,
    )
  }

  @Test
  fun `un servidor sin banco (404) no estropea gasto ni cuentas`() {
    transport.routes["/api/bank/status"] = { HttpResult(404, "") }
    val result = refresher.refresh()
    assertEquals(Outcome.OK, result[Kind.SPEND])
    assertEquals(Outcome.OK, result[Kind.ACCOUNTS])
    assertEquals(Outcome.UNEXPECTED, result[Kind.BANK])
    assertNull(snapshots.bank())
  }

  @Test
  fun `sin red conserva la ultima linea del banco`() {
    refresher.refresh()
    val before = snapshots.bank()
    transport.routes.keys.forEach { key -> transport.routes[key] = { throw IOException("sin red") } }
    assertEquals(Outcome.OFFLINE, refresher.refresh()[Kind.BANK])
    assertEquals(before, snapshots.bank())
  }

  @Test
  fun `sin conexion configurada`() {
    credentials.clear()
    val result = refresher.refresh()
    assertEquals(Outcome.NOT_CONFIGURED, result[Kind.SPEND])
    assertTrue(transport.calls.isEmpty())
    assertEquals(
      "Configura el servidor en la app",
      Views.spend(null, snapshots.status(Kind.SPEND), now, tz).footer,
    )
  }

  @Test
  fun `con el mes de nomina, el gasto y los borradores son del periodo del panel`() {
    transport.routes["/api/panel"] = {
      HttpResult(200, panel("""{"month":"2026-11","from":"2026-10-30","to":"2026-11-29","kind":"PAYDAY","late":false}"""))
    }
    refresher.refresh()
    assertTrue(transport.calls.any { it.first.contains("from=2026-10-30&to=2026-11-29") })
    val view = Views.spend(snapshots.spend(), snapshots.status(Kind.SPEND), now, tz)
    assertEquals("Gasto de noviembre", view.title)
    assertEquals("del 30 oct al 29 nov", view.range)
  }

  @Test
  fun `una instantanea de otro mes sigue con su nombre hasta el primer refresco bueno`() {
    refresher.refresh()
    now = at(2026, Calendar.DECEMBER, 1, 8, 0)
    transport.routes.keys.forEach { key -> transport.routes[key] = { throw IOException() } }
    refresher.refresh()
    assertEquals("Gasto de noviembre", Views.spend(snapshots.spend(), snapshots.status(Kind.SPEND), now, tz).title)
  }

  @Test
  fun `el token no aparece en nada de lo que se guarda ni en ningun mensaje`() {
    transport.routes["/api/panel"] = { HttpResult(500, "tok-secreto-1234") }
    refresher.refresh()
    val context = ApplicationProvider.getApplicationContext<Context>()
    for (name in listOf("c", "s")) {
      val all = context.getSharedPreferences(name, Context.MODE_PRIVATE).all.values.joinToString("|")
      assertFalse("el token en claro en «$name»", all.contains("tok-secreto-1234"))
    }
  }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CredentialStoreTest {
  private lateinit var context: Context
  private lateinit var store: CredentialStore

  @Before
  fun setUp() {
    context = ApplicationProvider.getApplicationContext()
    context.getSharedPreferences("creds", Context.MODE_PRIVATE).edit().clear().commit()
    store = CredentialStore(context.getSharedPreferences("creds", Context.MODE_PRIVATE), FakeCipher())
  }

  @Test
  fun `guarda y lee la conexion con la direccion normalizada`() {
    assertTrue(store.save(" pc.example.ts.net/ ", "abc123"))
    assertEquals(Connection("https://pc.example.ts.net", "abc123"), store.load())
  }

  @Test
  fun `el token no queda en claro en el almacen`() {
    store.save("https://pc.example.ts.net", "abc123-secreto")
    val raw = context.getSharedPreferences("creds", Context.MODE_PRIVATE).all.values.joinToString("|")
    assertFalse(raw.contains("abc123-secreto"))
  }

  @Test
  fun `vacio o invalido borra la conexion anterior`() {
    store.save("https://pc.example.ts.net", "abc")
    assertFalse(store.save("", "abc"))
    assertNull(store.load())
    store.save("https://pc.example.ts.net", "abc")
    assertFalse(store.save("https://pc.example.ts.net", "  "))
    assertNull(store.load())
    assertFalse(store.save("ftp://x", "abc"))
  }

  @Test
  fun `si el cifrado falla se trata como sin conexion`() {
    store.save("https://pc.example.ts.net", "abc")
    val broken = CredentialStore(context.getSharedPreferences("creds", Context.MODE_PRIVATE), object : TokenCipher {
      override fun encrypt(plain: ByteArray) = plain

      override fun decrypt(data: ByteArray): ByteArray = throw IllegalStateException("clave perdida")
    })
    assertNull(broken.load())
    assertNull(store.load())
  }

  private fun storeWithSnapshots(cipher: TokenCipher = FakeCipher()): Pair<CredentialStore, SnapshotStore> {
    val snapshots = SnapshotStore(context.getSharedPreferences("snap", Context.MODE_PRIVATE))
    val credentials =
      CredentialStore(context.getSharedPreferences("creds", Context.MODE_PRIVATE), cipher) { snapshots.clear() }
    credentials.save("https://pc.example.ts.net", "abc")
    snapshots.saveSpend(Snapshot(SpendData(november, 1, 2, 3, 4), 5))
    snapshots.saveStatus(Kind.SPEND, Status(Outcome.OK, 5))
    return credentials to snapshots
  }

  @Test
  fun `borrar la conexion borra tambien las instantaneas`() {
    val (credentials, snapshots) = storeWithSnapshots()
    credentials.save("", "")
    assertNull(snapshots.spend())
    assertNull(snapshots.status(Kind.SPEND))
  }

  @Test
  fun `cambiar a otra conexion valida conserva las instantaneas`() {
    val (credentials, snapshots) = storeWithSnapshots()
    assertTrue(credentials.save("https://pc.example.ts.net", "otro"))
    assertNotNull(snapshots.spend())
  }

  @Test
  fun `si se pierde la clave del cifrado tambien se borran las instantaneas`() {
    val (_, snapshots) = storeWithSnapshots()
    val lost = object : TokenCipher {
      override fun encrypt(plain: ByteArray) = plain

      override fun decrypt(data: ByteArray): ByteArray = throw IllegalStateException("clave perdida")
    }
    val credentials = CredentialStore(context.getSharedPreferences("creds", Context.MODE_PRIVATE), lost) { snapshots.clear() }
    assertNull(credentials.load())
    assertNull(snapshots.spend())
  }

  @Test
  fun `normalizar direcciones como la app`() {
    assertEquals("https://a.b", ServerUrl.normalize("a.b"))
    assertEquals("http://192.168.1.2:8787", ServerUrl.normalize("http://192.168.1.2:8787/"))
    assertEquals("https://a.b/x", ServerUrl.normalize("https://a.b/x//"))
    assertNull(ServerUrl.normalize(""))
    assertNull(ServerUrl.normalize("ftp://a.b"))
    assertNull(ServerUrl.normalize("no es una dirección"))
  }
}
