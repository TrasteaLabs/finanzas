package es.finanzas.widgets

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.util.Log
import android.content.SharedPreferences
import android.widget.RemoteViews
import java.util.TimeZone
import java.util.concurrent.Executors

/** Cableado con Android: dónde se guardan las cosas, el hilo de red y el pintado de los `RemoteViews`. */
object WidgetRuntime {
  const val ACTION_REFRESH = "es.finanzas.widgets.REFRESH"

  private const val KEY_PRIVATE = "private"

  private val worker = Executors.newSingleThreadExecutor()

  private fun prefs(context: Context, name: String): SharedPreferences =
    context.applicationContext.getSharedPreferences(name, Context.MODE_PRIVATE)

  /** Al borrarse la conexión (o perderse la clave) se borran también los datos del servidor anterior. */
  fun credentials(context: Context) =
    CredentialStore(prefs(context, "finance_widgets_credentials"), KeystoreCipher()) { snapshots(context).clear() }

  fun snapshots(context: Context) = SnapshotStore(prefs(context, "finance_widgets_snapshots"))

  // Aparte de las instantáneas: borrar la conexión (`snapshots().clear()`) no debe apagar el modo privado.
  private fun settings(context: Context) = prefs(context, "finance_widgets_settings")

  /** Modo privado (encargo 010, P1): lo guarda y vuelve a pintar los widgets al momento. */
  fun setPrivate(context: Context, on: Boolean) {
    settings(context).edit().putBoolean(KEY_PRIVATE, on).apply()
    // Si pintar falla, el modo ya quedó guardado y el siguiente refresco lo aplica.
    try {
      render(context)
    } catch (e: Exception) {
      Log.w("WidgetRuntime", "No se pudo repintar al cambiar el modo privado", e)
    }
  }

  /** Pinta los dos widgets con lo último guardado, sin tocar la red. */
  // Una a la vez: `Money.hidden` es global y dos pintados a la vez (worker y `setPrivate`) se lo pisarían.
  @Synchronized
  fun render(context: Context) {
    val manager = AppWidgetManager.getInstance(context)
    val store = snapshots(context)
    val now = System.currentTimeMillis()
    val tz = TimeZone.getDefault()
    // El modo se lee antes de componer ningún texto: los importes salen ya tapados.
    Money.hidden = settings(context).getBoolean(KEY_PRIVATE, false)

    manager.getAppWidgetIds(ComponentName(context, SpendWidgetProvider::class.java)).forEach { id ->
      val view = Views.spend(store.spend(), store.status(Kind.SPEND), now, tz)
      manager.updateAppWidget(id, spendViews(context, view))
    }
    manager.getAppWidgetIds(ComponentName(context, AccountsWidgetProvider::class.java)).forEach { id ->
      val view = Views.accounts(store.accounts(), store.status(Kind.ACCOUNTS), now, tz, store.bank())
      manager.updateAppWidget(id, accountsViews(context, view))
    }
  }

  /** Refresca desde el servidor y vuelve a pintar. Bloquea: llamarlo siempre fuera del hilo principal. */
  fun refreshBlocking(context: Context) {
    try {
      WidgetRefresher(credentials(context), snapshots(context), HttpTransport(), System::currentTimeMillis).refresh()
      render(context)
    } catch (e: Exception) {
      // Un fallo de los widgets (red, pintado) nunca debe tumbar la app: este hilo no tiene quien lo recoja.
    }
  }

  /** Refresco en segundo plano; `done` se llama al acabar (los receptores lo usan para `finish()`). */
  fun refreshAsync(context: Context, done: () -> Unit = {}) {
    val app = context.applicationContext
    worker.execute {
      try {
        refreshBlocking(app)
      } finally {
        done()
      }
    }
  }

  private fun refreshIntent(context: Context, provider: Class<*>) =
    android.app.PendingIntent.getBroadcast(
      context,
      provider.hashCode(),
      android.content.Intent(context, provider).setAction(ACTION_REFRESH),
      android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE,
    )

  private fun openAppIntent(context: Context): android.app.PendingIntent? {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    return android.app.PendingIntent.getActivity(
      context,
      0,
      launch,
      android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private fun warningColor(context: Context, warning: Boolean): Int =
    context.getColor(if (warning) R.color.widget_warning else R.color.widget_secondary)

  private fun spendViews(context: Context, view: SpendView): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.widget_spend)
    views.setTextViewText(R.id.title, view.title)
    views.setTextViewText(R.id.main, view.main)
    fun line(id: Int, text: String?) {
      views.setTextViewText(id, text.orEmpty())
      views.setViewVisibility(id, if (text == null) android.view.View.GONE else android.view.View.VISIBLE)
    }
    line(R.id.range, view.range)
    line(R.id.normal, view.normal)
    line(R.id.percent, view.percent)
    line(R.id.in_transit, view.inTransit)
    views.setTextViewText(R.id.footer, view.footer)
    views.setTextColor(R.id.footer, warningColor(context, view.footerIsWarning))
    views.setOnClickPendingIntent(R.id.refresh, refreshIntent(context, SpendWidgetProvider::class.java))
    openAppIntent(context)?.let { views.setOnClickPendingIntent(R.id.root, it) }
    return views
  }

  private fun accountsViews(context: Context, view: AccountsView): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.widget_accounts)
    views.setTextViewText(R.id.title, view.title)
    views.setTextViewText(R.id.main, view.total)
    val names = intArrayOf(R.id.row1_name, R.id.row2_name, R.id.row3_name, R.id.row4_name, R.id.row5_name)
    val amounts = intArrayOf(R.id.row1_amount, R.id.row2_amount, R.id.row3_amount, R.id.row4_amount, R.id.row5_amount)
    val rowIds = intArrayOf(R.id.row1, R.id.row2, R.id.row3, R.id.row4, R.id.row5)
    for (i in rowIds.indices) {
      val row = view.rows.getOrNull(i)
      views.setViewVisibility(rowIds[i], if (row == null) android.view.View.GONE else android.view.View.VISIBLE)
      if (row != null) {
        views.setTextViewText(names[i], row.first)
        views.setTextViewText(amounts[i], row.second)
      }
    }
    views.setTextViewText(R.id.more, view.more.orEmpty())
    views.setViewVisibility(R.id.more, if (view.more == null) android.view.View.GONE else android.view.View.VISIBLE)
    views.setTextViewText(R.id.bank, view.bank.orEmpty())
    views.setViewVisibility(R.id.bank, if (view.bank == null) android.view.View.GONE else android.view.View.VISIBLE)
    views.setTextViewText(R.id.footer, view.footer)
    views.setTextColor(R.id.footer, warningColor(context, view.footerIsWarning))
    views.setOnClickPendingIntent(R.id.refresh, refreshIntent(context, AccountsWidgetProvider::class.java))
    openAppIntent(context)?.let { views.setOnClickPendingIntent(R.id.root, it) }
    return views
  }
}
