package es.finanzas.notificationlistener

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Puente con el JavaScript: lectura de la cola, marcas de enviado, lista blanca, permiso y exportación. */
class NotificationListenerModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val component: ComponentName
    get() = ComponentName(context, CaptureService::class.java)

  override fun definition() =
    ModuleDefinition {
      Name("NotificationListener")

      Function("isAccessGranted") {
        val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners")
        enabled?.split(":")?.contains(component.flattenToString()) == true
      }

      Function("openAccessSettings") {
        val intent =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
              .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, component.flattenToString())
          } else {
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
          }
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }

      Function("getAllowedPackages") { Allowlist.get(context).sorted() }

      Function("getDefaultPackages") { AllowlistRules.DEFAULT_PACKAGES.sorted() }

      // Guarda la lista pedida; el servicio la lee en la siguiente notificación. La mensajería no entra.
      Function("setAllowedPackages") { packages: List<String> ->
        val (accepted, rejected) = Allowlist.set(context, packages)
        mapOf("allowed" to accepted.sorted(), "rejected" to rejected.sorted())
      }

      // Cola de envío. El nativo solo guarda y marca; quien habla con el servidor es el JavaScript.
      Function("getPendingEvents") { limit: Int ->
        NotificationStore.get(context).pending(limit).map {
          mapOf(
            "localEventId" to it.localEventId,
            "capturedAt" to it.capturedAt.toDouble(),
            "notification" to it.toIngestJson().toString(),
          )
        }
      }

      Function("getQueueStats") {
        val stats = NotificationStore.get(context).stats()
        mapOf(
          "pending" to stats.pending,
          "oldestPendingCapturedAt" to stats.oldestPendingCapturedAt?.toDouble(),
          "failed" to stats.failed,
        )
      }

      // Pago en efectivo (3e): entra en la misma cola. Idempotente por `localEventId`.
      Function("enqueueCash") { localEventId: String, eventJson: String, capturedAt: Double ->
        NotificationStore.get(context).insertCash(localEventId, eventJson, capturedAt.toLong())
      }

      Function("markSent") { ids: List<String> -> NotificationStore.get(context).markSent(ids) }

      Function("markFailed") { ids: List<String>, error: String -> NotificationStore.get(context).markFailed(ids, error) }

      Function("retryFailed") { NotificationStore.get(context).retryFailed() }

      Function("getFailed") { limit: Int -> NotificationStore.get(context).failed(limit).map { it.toMap() } }

      Function("count") { NotificationStore.get(context).count() }

      Function("getRecent") { limit: Int -> NotificationStore.get(context).recent(limit).map { it.toMap() } }

      // Escribe el JSON en la caché de la app y devuelve su URI para compartirlo.
      // Borra antes las exportaciones anteriores: llevan texto real y no hacen falta.
      AsyncFunction("exportJson") {
        val dir = File(context.cacheDir, "exports")
        dir.deleteRecursively()
        dir.mkdirs()
        val stamp = SimpleDateFormat("yyyyMMdd-HHmm", Locale.ROOT).format(Date())
        val file = File(dir, "notificaciones-$stamp.json")
        file.writeText(NotificationStore.get(context).exportJson())
        "file://${file.absolutePath}"
      }
    }
}
