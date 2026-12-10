// Pasa la conexión al módulo nativo de los widgets y le pide un refresco. El widget habla solo con el
// servidor desde Kotlin (con la app cerrada no hay JavaScript), así que necesita la dirección y el
// token; allí el token se guarda cifrado con una clave del Keystore (R22).

/** Lo que usamos del módulo nativo `FinanceWidgets` (`modules/finance-widgets`). */
export interface WidgetsModule {
  setConnection(serverUrl: string, token: string): boolean;
  refresh(): void;
  /** Modo privado (010, P1): los widgets pintan «•••• €» en lugar de los importes. */
  setPrivate(on: boolean): void;
}

/**
 * Deja los widgets con la conexión actual y los refresca. Nunca lanza: un fallo de los widgets no puede
 * romper el envío ni los ajustes. Sin módulo (iOS) no hace nada.
 */
export function syncWidgets(
  widgets: WidgetsModule | null,
  settings: { serverUrl: string; token: string },
  hidden: boolean,
): void {
  if (!widgets) return;
  try {
    widgets.setConnection(settings.serverUrl, settings.token);
    widgets.setPrivate(hidden);
    widgets.refresh();
  } catch {
    // Sin widgets, la app sigue igual.
  }
}
