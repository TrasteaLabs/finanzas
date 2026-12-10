/** Textos de las notificaciones que comparten la ingesta y la conciliación. */

const APP_NAMES: Record<string, string> = {
  "com.bbva.bbvacontigo": "BBVA",
  "com.google.android.apps.walletnfcrel": "Google Wallet",
  "com.myinvestor.app": "MyInvestor",
};

/** Nombre de la app para las explicaciones; si no se conoce, el paquete de Android. */
export const appName = (pkg: string) => APP_NAMES[pkg] ?? pkg;

const madrid = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  dateStyle: "short",
  timeStyle: "short",
});

/** Explicación de un borrador recién creado (cita el texto original, R3). */
export function draftExplanation(packageName: string, occurredAt: string, rawText: string): string {
  return `Notificación de ${appName(packageName)} del ${madrid.format(new Date(occurredAt))}: "${rawText}". Es un borrador: no cuenta en el saldo hasta que llegue en el extracto`;
}
