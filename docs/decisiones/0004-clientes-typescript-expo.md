# ADR-0004: Clientes en TypeScript, app móvil con Expo

*2026-11-01 · Estado: **aceptada**. Sustituye a [ADR-0001](0001-stack.md).*

## Contexto

Requisitos del dueño del proyecto: la app tiene que funcionar en **PC y Android**, con posibilidad de **ampliar a iOS** más adelante. No es ingeniero de software: el código lo escriben agentes de Claude Code y él lo supervisa. Prima, por tanto, que haya **un solo lenguaje**, mucho ecosistema donde los agentes acierten a la primera, y el menor número posible de proyectos de build distintos.

La ADR-0001 proponía TypeScript en servidor y web con una app Android **nativa en Kotlin**. Eso deja iOS fuera: habría que escribir una segunda app en Swift o migrar a Kotlin Multiplatform.

Limitación de plataforma que condiciona todo: **iOS no permite a una app leer las notificaciones de otras apps**. La captura automática de pagos por notificación solo existirá en Android, con cualquier stack.

## Opciones

**A. TypeScript + Kotlin nativo (ADR-0001).** Descartada: iOS exigiría una tercera base de código.

**B. Kotlin Multiplatform + Compose Multiplatform.** Un lenguaje para Android, iOS y escritorio; servidor en Ktor. Es una opción seria, pero: menos ecosistema de MCP e IA, los agentes producen menos código correcto en Kotlin que en TypeScript, cada iteración pasa por Gradle, el escritorio JVM es pesado, y habría que reescribir `packages/*`, que ya existe en TypeScript.

**C. TypeScript en todo + Expo (React Native) para el móvil (elegida).**
- Servidor, web, MCP y paquetes de dominio en TypeScript, como ya están.
- **PC**: la web (React) servida por el servidor, instalable como PWA. Si algún día hace falta ventana propia, Tauri envuelve esa misma web (fase 6, opcional).
- **Móvil**: una sola app **Expo** en `apps/mobile` para Android y, cuando se quiera, iOS. Lo que exige ser nativo se escribe como **módulo Expo** pequeño: en Android, el `NotificationListenerService` y el widget, en Kotlin; en iOS, nada por ahora (sin captura de notificaciones).
- La cola offline de eventos capturados la gestiona la app (SQLite local vía `expo-sqlite`), y el envío al servidor lo hace una tarea en segundo plano (`expo-background-task`, que usa WorkManager en Android).

**D. Flutter.** Descartada: tercer lenguaje (Dart) y el listener sigue siendo Kotlin.

## Decisión

**Opción C.** Un solo lenguaje para el 95 % del código; Kotlin queda reducido a un módulo nativo de unas pocas clases dentro de la app Expo. Android primero (es donde está la captura automática); iOS se añade cuando se quiera con el mismo proyecto, sin reescribir nada.

## Consecuencias

- `apps/android` pasa a llamarse **`apps/mobile`** (Expo, TypeScript + React Native). La parte nativa Android vive dentro, en `apps/mobile/modules/notification-listener/android/` (Kotlin).
- La **constitución** (regla 18) cambia a: TypeScript estricto en servidor, web y móvil; Kotlin y Swift solo en los módulos nativos de la app móvil.
- Herramientas: Android Studio sigue haciendo falta (SDK, emulador, compilar el módulo nativo), pero el día a día es `pnpm` y `npx expo`. Para iOS: un Mac con Xcode, o EAS Build en la nube (de pago), solo cuando llegue el momento.
- Los skills `android/skills` y `chrisbanes/skills` siguen siendo útiles, pero solo para el módulo nativo.
- En iOS la app será **cliente**: cola de revisión, alta rápida de efectivo, consulta. Las vías de entrada allí son archivos y Enable Banking.
- Riesgo asumido: la captura de notificaciones con React Native es menos habitual que con Kotlin puro. Lo mitiga que el servicio nativo escribe en la base de datos local él solo, sin depender de que el JavaScript esté despierto; el JavaScript solo lee y sincroniza.
