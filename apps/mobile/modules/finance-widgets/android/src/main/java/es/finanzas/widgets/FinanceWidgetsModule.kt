package es.finanzas.widgets

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Puente con el JavaScript: pasar la conexión al widget y pedir un refresco. El token solo entra, nunca sale. */
class FinanceWidgetsModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() =
    ModuleDefinition {
      Name("FinanceWidgets")

      Function("setConnection") { serverUrl: String, token: String ->
        val configured = WidgetRuntime.credentials(context).save(serverUrl, token)
        // Sin conexión (borrada o inválida) `CredentialStore` ya borró los datos del servidor anterior.
        if (!configured) WidgetRuntime.render(context)
        configured
      }

      Function("refresh") { WidgetRuntime.refreshAsync(context) }

      // Modo privado: los widgets pintan «•••• €» en lugar de los importes.
      Function("setPrivate") { on: Boolean -> WidgetRuntime.setPrivate(context, on) }
    }
}
