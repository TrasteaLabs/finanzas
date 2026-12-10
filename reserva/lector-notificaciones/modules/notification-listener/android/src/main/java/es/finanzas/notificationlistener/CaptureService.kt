package es.finanzas.notificationlistener

import android.app.Notification
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/**
 * Recibe las notificaciones del sistema. Filtra lista blanca, mensajería y OTPs aquí, antes de
 * guardar nada: lo descartado no llega ni a la base local ni al JavaScript.
 */
class CaptureService : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification) {
    try {
      capture(sbn)
    } catch (e: Exception) {
      // Sin texto de la notificación en el log: solo el paquete y el tipo de error.
      Log.w(TAG, "No se pudo guardar una notificación de ${sbn.packageName}: ${e.javaClass.simpleName}")
    }
  }

  private fun capture(sbn: StatusBarNotification) {
    val allowed = Allowlist.get(this)
    // Lo que no es de la lista blanca se descarta sin leer siquiera sus textos.
    if (!CapturePolicy.isCapturable(sbn.packageName, allowed)) return
    val fields = (sbn.notification.extras ?: Bundle.EMPTY).toFields()
    val store = NotificationStore.get(this)
    when (CapturePolicy.decide(sbn.packageName, allowed, fields)) {
      Decision.IGNORE -> Unit
      Decision.STORE_OTP_MARKER -> store.insertOtpMarker(sbn.packageName, sbn.postTime)
      Decision.STORE_FULL -> store.insertFull(sbn.packageName, sbn.postTime, fields, metadata(sbn, fields))
    }
  }

  private fun Bundle.toFields() =
    NotificationFields(
      title = text(Notification.EXTRA_TITLE),
      text = text(Notification.EXTRA_TEXT),
      bigText = text(Notification.EXTRA_BIG_TEXT),
      subText = text(Notification.EXTRA_SUB_TEXT),
      summaryText = text(Notification.EXTRA_SUMMARY_TEXT),
      infoText = text(Notification.EXTRA_INFO_TEXT),
      textLines = getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.map { it.toString() }.orEmpty(),
    )

  private fun Bundle.text(key: String): String? = getCharSequence(key)?.toString()

  private fun metadata(sbn: StatusBarNotification, fields: NotificationFields): JSONObject {
    val n = sbn.notification
    return JSONObject()
      .put("key", sbn.key)
      .put("id", sbn.id)
      .put("tag", sbn.tag ?: JSONObject.NULL)
      .put("channelId", n.channelId ?: JSONObject.NULL)
      .put("category", n.category ?: JSONObject.NULL)
      .put("template", n.extras?.getString(Notification.EXTRA_TEMPLATE) ?: JSONObject.NULL)
      .put("ongoing", sbn.isOngoing)
      .put("groupSummary", n.flags and Notification.FLAG_GROUP_SUMMARY != 0)
      .put("summaryText", fields.summaryText ?: JSONObject.NULL)
      .put("infoText", fields.infoText ?: JSONObject.NULL)
      .put("textLines", JSONArray(fields.textLines))
  }

  private companion object {
    const val TAG = "FinanzasCapture"
  }
}
