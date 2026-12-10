# Reserva · lector de notificaciones y cola de pagos

Aquí está guardado el código que leía las notificaciones del banco en el móvil y la cola local de pagos y efectivo. **No se compila ni se prueba**: está fuera de pnpm (no está en `pnpm-workspace.yaml`), de `tsc` (el `tsconfig` del móvil solo ve `apps/mobile`), de Vitest (ningún `include` lo casa) y de Biome (`!reserva` en `biome.json`). La app de producción no lo lleva.

## Por qué se guardó

Encargo 004 (2026-11-08): el banco llega a diario por la API (Enable Banking) y por extractos, así que el lector de notificaciones sobra mientras la API funcione, y el usuario casi no usa efectivo. Se guarda por si un día falla la API y hay que volver a leer notificaciones. La constitución (regla 5) dice desde entonces «dos vías de entrada en producción»; si el lector vuelve, le siguen aplicando las reglas 20 y 21.

## Qué hay

Misma ruta relativa que tenía dentro de `apps/mobile/`:

- `modules/notification-listener/`: el módulo nativo (Kotlin) entero. `CaptureService` (el `NotificationListenerService`), `OtpFilter` (códigos de un solo uso), `Allowlist` (lista blanca), `CapturePolicy`, `NotificationStore` (la cola SQLite `notifications.db`, que también guardaba el efectivo con `enqueueCash`), el módulo Expo, su `AndroidManifest.xml`, `expo-module.config.json`, `index.ts` y los tests `AllowlistRulesTest.kt`, `CapturePolicyTest.kt`, `NotificationStoreTest.kt` y `OtpFilterTest.kt`.
- `src/cash/`: `cash.ts`, `device.ts`, `server.ts` y los tests `cash.test.ts`, `server.test.ts` (alta de efectivo).
- `src/sync/`: `run.ts`, `send.ts` y los tests `run.test.ts`, `send.test.ts` (envío de la cola a `POST /api/ingest/events`). Los tests de `connection.ts` que estaban al final de `run.test.ts` siguen en la app, en `apps/mobile/src/sync/connection.test.ts`: al volver, quítalos de `run.test.ts` para no tenerlos dos veces.
- `src/screens/`: `PaymentsScreen.tsx` (Pagos) y `CashScreen.tsx` (Efectivo).

## Lo que cambió en la app sin moverse

El último commit de `main` con la captura dentro es **`ab65f3674569f54f2f2368c81674a381c8b1e229`** (2026-11-08). Para ver cada fichero como estaba:

| Fichero | Qué cambió | Cómo era |
|---|---|---|
| `apps/mobile/App.tsx` | sin Pagos; pestaña por defecto `review`; `refresh()` sin `send` | `git show ab65f36:apps/mobile/App.tsx` |
| `apps/mobile/src/navigation.tsx` | `TabId` sin `payments` ni `cash` | `git show ab65f36:apps/mobile/src/navigation.tsx` |
| `apps/mobile/src/device.ts` | sin `deviceQueue`, `syncNow`, `notifyStale` ni las claves `finanzas.device` y `finanzas.lastStaleAlertAt`; `refreshNow()` | `git show ab65f36:apps/mobile/src/device.ts` |
| `apps/mobile/src/background.ts` | la tarea `finanzas-sync` llama a `refreshNow()` en vez de `syncNow()` | `git show ab65f36:apps/mobile/src/background.ts` |
| `apps/mobile/src/useOverview.ts` | solo avisos; sin cola, `recent` ni `syncing` | `git show ab65f36:apps/mobile/src/useOverview.ts` |
| `apps/mobile/src/sync/notices.ts` | sin `QueueStats`, `STALE_AFTER_MS`, `shouldAlertStale` ni los avisos `CAPTURE_OFF`, `UNSENT`, `STALE`, `FAILED`, `HIDDEN_CONTENT` (los usa `run.ts`) | `git show ab65f36:apps/mobile/src/sync/notices.ts` |
| `apps/mobile/src/screens/SettingsScreen.tsx` | sin las tarjetas «Captura», «Apps vigiladas» y «Datos» (reintentar apartados, exportar JSON) ni el «contenido oculto» de «Probar conexión»; «Permitir avisos de la app» en su tarjeta «Avisos» | `git show ab65f36:apps/mobile/src/screens/SettingsScreen.tsx` |
| `apps/mobile/src/chunked.ts` | importa `chunkText`/`joinChunks` de `./chunks` (antes de `./cash/cash`) | `git show ab65f36:apps/mobile/src/chunked.ts` |
| `apps/mobile/src/permissions.test.ts` | ahora exige que **no** haya lector (guardia del encargo 004) | `git show ab65f36:apps/mobile/src/permissions.test.ts` |
| `apps/mobile/src/review/notice.test.ts` | `NoticeInput` sin los campos de la cola | `git show ab65f36:apps/mobile/src/review/notice.test.ts` |
| `apps/mobile/package.json` | sin `expo-sharing` (exportar JSON); `test:android` sin `:notification-listener:testDebugUnitTest` | `git show ab65f36:apps/mobile/package.json` |
| `apps/mobile/app.json` | sin el plugin `expo-sharing` | `git show ab65f36:apps/mobile/app.json` |
| `apps/mobile/README.md` | sin la grabadora ni la captura (abajo, en «Del README del móvil») | `git show ab65f36:apps/mobile/README.md` |
| `.claude/rules/mobile.md` | sin las reglas del lector y de la cola (abajo, en «Reglas») | `git show ab65f36:.claude/rules/mobile.md` |

## Cómo volver a meterlo

1. Devolver las carpetas a la app con `git mv` (no copiar: así se conserva la historia): `reserva/lector-notificaciones/modules/notification-listener` → `apps/mobile/modules/notification-listener`, y `src/cash`, `src/sync/run*`, `src/sync/send*`, `src/screens/PaymentsScreen.tsx` y `CashScreen.tsx` a `apps/mobile/src/` en su sitio.
2. Deshacer los cambios de la tabla de arriba con lo que da cada `git show` (a mano, porque después de `ab65f36` hay cosas nuevas en esos ficheros que no hay que perder). `chunks.ts` puede quedarse: `cash.ts` tiene su propia copia de `chunkText`/`joinChunks`.
3. `permissions.test.ts`: la guardia actual falla en cuanto vuelve el módulo; cambiarla por la de antes (el servicio exige `BIND_NOTIFICATION_LISTENER_SERVICE` y ningún manifest pide SMS).
4. `pnpm install` (vuelve `expo-sharing`), `pnpm check` en verde, `pnpm --filter @finanzas/mobile prebuild -- --clean` y `pnpm --filter @finanzas/mobile test:android` con el módulo dentro (los cuatro tests Kotlin tienen que pasar).
5. Constitución: reglas 20 (nada de `READ_SMS`/`RECEIVE_SMS`; lista blanca de apps) y 21 (no guardar el texto de lo que parezca un código de un solo uso; nunca mensajería). La regla 5 hay que cambiarla a mano, con permiso del usuario, para que vuelvan a ser tres vías de entrada.
6. En el móvil: Ajustes de Android → «Acceso a notificaciones» → activar Finanzas (Android lo retiró al desaparecer el servicio).

## Reglas (antes en `.claude/rules/mobile.md`)

- El `NotificationListenerService` solo procesa paquetes de la lista blanca (persistida, editable por el usuario). Mensajería (WhatsApp, Telegram, SMS) se ignora siempre.
- Si una notificación parece un código de un solo uso (OTP), se registra que llegó y **no se guarda su texto**.
- El filtro de OTP y la lista blanca se aplican en el código nativo (Kotlin), antes de guardar nada. El JavaScript nunca ve una notificación que el nativo haya descartado.
- Las plantillas de parseo por banco van en datos (JSON en `assets/` o en la base local), no hardcodeadas en código.
- La cola local es append-only con `local_event_id` único; el envío al servidor es idempotente.
- El módulo nativo (`modules/notification-listener`, Kotlin) solo captura, filtra OTPs y escribe en la base local; no habla con el servidor. La cola es SQLite nativa (`notifications.db`) y el envío en segundo plano usa `expo-background-task`.
- Antes de tocar el módulo nativo, consulta los skills `android/skills` y `chrisbanes/skills` si están instalados.

## Del README del móvil

### Grabadora (fase 0)

El módulo `modules/notification-listener` guarda en una SQLite local (`notifications.db`) las notificaciones de la lista blanca (`Allowlist.kt`: BBVA, MyInvestor, Google Wallet). La mensajería se ignora siempre. Si una notificación parece un OTP se guarda solo `{package, postedAt, otpDetected: true}`, sin texto. Todo eso se decide en Kotlin, antes de escribir nada.

Exportar: botón **Exportar JSON** → menú de compartir de Android (Drive, correo, Archivos…). El fichero `notificaciones-AAAAMMDD-HHMM.json` tiene `format`, `version`, `exportedAt` y la lista `notifications`. Es texto real de tus bancos: no va al repo tal cual. Se deja en `fixtures/raw/notificaciones/`, y nunca se copia al repo: los tests usan las notificaciones inventadas de `fixtures/inventados/notificaciones/`. Cada exportación borra la anterior de la caché del móvil, y la app no entra en la copia de seguridad de Google (`allowBackup: false`).

### Captura y envío (fase 3c)

- **Cola nativa:** cada notificación que pasa la lista blanca y el filtro de OTP se guarda en `notifications.db` con su `local_event_id` (UUID, puesto en Kotlin al capturar), la hora de captura y sin enviar. Nada se borra al enviar: se marca `sent_at`. Un lote que el servidor rechaza (400) se aparta con `send_error` y no bloquea los siguientes (Ajustes → «Reintentar los apartados»).
- **Envío** (`src/sync/send.ts`, lógica pura con `fetch` inyectado): lotes de ≤ 200 a `POST /api/ingest/events` al abrir la app, al volver al primer plano, con «Enviar ahora» y en segundo plano (`expo-background-task`, Android decide cuándo; como pronto cada 15 min). Reintentos con espera creciente; `DUPLICATE` cuenta como enviado; un 401 pide el token otra vez. La clave es `localEventId`, nunca el `entryId` de la respuesta (cambia al fundirse con el extracto).
- **Avisos** (`src/sync/notices.ts`): banda al abrir con pagos sin enviar, captura apagada y contenido oculto por BBVA (de `GET /api/ingest/status`). Notificación de Android si lo más antiguo sin enviar lleva > 24 h (como mucho una al día).
- **Ajustes:** dirección y token (en `expo-secure-store`, el token enmascarado), «Probar conexión», lista blanca editable (la mensajería nunca entra) y exportación JSON de la grabadora.
- **Pestañas:** Pagos, Revisión, Efectivo y Ajustes.
- **Tests:** `pnpm test` (Vitest, `src/sync` y `src/cash`) y `pnpm --filter @finanzas/mobile test:android` (Kotlin, con Robolectric para la cola SQLite).

El servidor sigue aceptando notificaciones y efectivo (`/api/ingest`, la cuenta de efectivo): no hay que tocarlo para volver.

## Lo que quedó en el móvil

La app nueva se instaló encima (`adb install -r`), así que sus datos privados siguen ahí: la base `notifications.db` (la cola, con el texto de lo capturado y el efectivo, todo ya enviado: «Sin enviar: 0» y sin apartados al instalar) y las claves `finanzas.device` y `finanzas.lastStaleAlertAt` del almacén seguro. Nada las lee. Si el lector vuelve, las encuentra y no duplica nada: lo enviado está marcado `sent_at`, el envío es idempotente por `local_event_id` y, como mucho, saldrían marcas de OTP sin texto, que el servidor ignora. Para borrarlas hay que borrar los datos de la app (se pierden la dirección y el token) o añadir código que borre el fichero: está apuntado como pendiente en `ESTADO.md`.
