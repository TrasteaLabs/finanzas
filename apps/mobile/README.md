# @finanzas/mobile

App móvil con **Expo** (React Native + TypeScript). Una sola base de código para Android y, cuando se quiera, iOS ([ADR-0004](../../docs/decisiones/0004-clientes-typescript-expo.md)).

Qué hace:

- **Movimientos**, con su buscador y sus filtros, y arriba **Por decidir**, lo que el servidor no ha sabido categorizar (Android e iOS).
- **Ajustes:** dirección y token del servidor (en `expo-secure-store`, el token enmascarado), «Probar conexión», permiso de avisos y **Banco** (conectar y renovar Enable Banking, con avisos de caducidad).
- **Widgets nativos** de saldos y gasto (`modules/finance-widgets`, Kotlin; hablan solos con el servidor).
- Avisos en la banda de arriba (`src/sync/notices.ts`): servidor sin configurar, token rechazado y avisos del banco. Al abrir, al volver al primer plano y en segundo plano (`expo-background-task`, como pronto cada 15 min) se refrescan los widgets y el estado del banco (`refreshNow()` en `src/device.ts`).

**Sin lector de notificaciones ni efectivo** desde el encargo 004: los movimientos llegan del banco por la API y por extractos. El lector (`NotificationListenerService`, filtro de OTP, lista blanca), la cola local y Efectivo están guardados, fuera de la compilación, en [`reserva/lector-notificaciones/`](../../reserva/lector-notificaciones/LEEME.md), con los pasos para volver a meterlos.

Fases:

- **Fase 3**: la app.
- **Fase 7**: iOS, como cliente de revisión y consulta.

## Comandos

`android/` no está en el repo: se genera con `expo prebuild` (Continuous Native Generation). Todos los scripts usan el JDK 17 (`FINANZAS_JDK17_HOME` o el primer `jdk-17*` de `%LOCALAPPDATA%\Programs\Java`) sin tocar el `JAVA_HOME` global.

- `pnpm --filter @finanzas/mobile prebuild -- --clean` genera `android/` desde cero (así no queda nada de un módulo que ya no está).
- `pnpm --filter @finanzas/mobile android` compila la variante release (lleva el JavaScript dentro, no necesita Metro) y la instala en el dispositivo conectado.
- `pnpm --filter @finanzas/mobile test:android` ejecuta los tests Kotlin de los widgets (`:finance-widgets:testDebugUnitTest`). No está en la CI.
- Con varios dispositivos en adb: `node scripts/with-jdk17.mjs gradlew assembleRelease` y `adb -s <serie> install -r android/app/build/outputs/apk/release/app-release.apk`.

En Windows la compilación nativa necesita rutas cortas: por eso la raíz usa `node-linker=hoisted` (`.npmrc`), el plugin `plugins/with-cxx-staging-dir.js` saca la carpeta intermedia de CMake a `~/.cxx-f` y, aun así, la release con `react-native-svg` solo compila desde una carpeta corta: un worktree en `%USERPROFILE%\<abreviatura>` (`git worktree add --detach …`, `pnpm install` dentro, y se borra al acabar). Desde una carpeta de ruta larga la carpeta de objetos llega a 260 caracteres y Windows corta en 248.

Prohibido por constitución (R20): permisos de lectura de SMS. R20 y R21 (lector y OTP) vuelven a aplicar si el lector sale de la reserva.

Skills recomendados para los módulos nativos: `android/skills` (oficial de Google), `chrisbanes/skills`.
