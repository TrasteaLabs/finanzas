package es.finanzas.widgets

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent

/**
 * Los dos widgets se refrescan igual: pintan al momento lo último guardado y piden el dato nuevo al
 * servidor fuera del hilo principal (`goAsync` mantiene vivo el receptor hasta que acaba).
 */
abstract class BaseWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    refresh(context)
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == WidgetRuntime.ACTION_REFRESH) {
      refresh(context)
    } else {
      super.onReceive(context, intent)
    }
  }

  private fun refresh(context: Context) {
    WidgetRuntime.render(context)
    val pending = goAsync()
    WidgetRuntime.refreshAsync(context) { pending.finish() }
  }
}

class SpendWidgetProvider : BaseWidgetProvider()

class AccountsWidgetProvider : BaseWidgetProvider()
