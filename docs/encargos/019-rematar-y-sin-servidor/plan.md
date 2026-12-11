# 019 · Rematar y ver los datos sin servidor

Aprobado: 2026-12-11 · Uso semanal al empezar: 51 %

## Qué se quiere y por qué
Quien mantiene la app va a empezar a usarla de verdad con el libro nuevo del 018, y quiere encontrarla terminada. Son dos cosas.

**Rematar.** El 018 y los encargos anteriores dejaron una lista de flecos «para más adelante». Varios molestan justo al empezar: no se puede añadir una cuenta una vez terminado el arranque, la importación no reconoce sola las cuentas dadas de alta desde la web, y una cuenta que espera su primer extracto sale con 0 €. Se cierran todos los que se puedan cerrar bien.

**Ver los datos sin servidor.** El servidor vive en un PC de casa y, si está apagado o dormido, la web y el móvil no enseñan nada. Se quiere que, cuando el servidor no responde, la app enseñe lo último que vio, diciendo de cuándo es. Solo para mirar: nada se cambia sin servidor.

## Qué no entra
- Cambiar datos sin servidor (clasificar, pagar un recibo, importar). Sin servidor los botones que escriben se apagan y lo dicen.
- Un motor de sincronización o una copia del libro en el cliente. Lo que se guarda es la última respuesta de cada pantalla, tal cual llegó.
- Mover el servidor a otro sitio (la nube, otro aparato). Se estudia aparte.
- Subir Expo o React Native a una versión mayor solo por los avisos moderados que quedan. Si una versión menor los cierra, sí.

## Cómo se hace
Cómo está hoy:
- Ni la web ni el móvil guardan respuestas. El móvil usa hooks propios sobre `createCaller` (`apps/mobile/src/http.ts:39`), que ya distingue `OFFLINE` de los demás errores; la web, `createApi` (`apps/web/src/api.ts`) y `useLoad` (`apps/web/src/useLoad.ts`). Sin red enseñan un estado de error con «Reintentar» (`EstadoCentro` en el móvil, `ui.tsx:30-69` y `Home.tsx:171-186` en la web).
- Lo único que se guarda es un saldo (`finanzas.saldoVisto`, en `apps/mobile/src/home/lastSeen.ts` y `apps/web/src/screens/home/Saldo.tsx`) y, en Android, las instantáneas de los widgets con su `fetchedAt` (`SnapshotStore.kt`), que ya enseñan su antigüedad.
- La web no tiene service worker, manifiesto de aplicación ni carpeta `public/`. Se construye con Vite 8. El servidor no manda `ETag` ni `Cache-Control`.
- Las cuentas se dan de alta solo dentro del asistente (`apps/web`, pantallas de `setup`; `POST` y `PATCH /api/accounts`).
- La importación por consola busca el manifiesto aunque el arranque del contenedor ya sepa ir sin él (`infra/api.Dockerfile:49-51`, `apps/api/src/import/manifest.ts:130`).

Enfoque de «sin servidor»:
- **Una caja de últimas respuestas en cada cliente.** Toda lectura (`GET`) que sale bien se guarda con su ruta y la hora. Si la siguiente falla por falta de conexión (no por un 401 ni por un error del servidor), se devuelve la guardada, marcada como antigua. El punto de entrada es único, `createCaller` en el móvil y `createApi` en la web, para que ninguna pantalla lo haga por su cuenta.
- **Dónde se guarda.** En el móvil, en un fichero dentro de la carpeta privada de la app (no en SecureStore, que es para cosas pequeñas). En la web, en IndexedDB. Con un tope de tamaño y borrado de lo más viejo. Al cerrar sesión o cambiar de servidor o de token, la caja se vacía.
- **La web tiene que abrirse sin servidor.** Un service worker guarda la propia web (HTML, código, fuentes e iconos) para que cargue aunque el servidor no conteste, y un manifiesto de aplicación permite instalarla. El service worker no guarda las respuestas de la API, de eso se ocupa la caja, para tener una sola regla de qué es antiguo.
- **Se dice siempre.** Una banda en Cristal, arriba, con «Sin conexión con el servidor. Datos del 3 de marzo, 08:30» y un «Reintentar». Las cifras antiguas nunca se enseñan como si fueran de ahora. Lo que escribe se apaga con su explicación. Una pantalla que nunca se abrió con servidor enseña el vacío de hoy.
- **Modo privado.** Lo guardado respeta el modo privado al enseñarse, igual que lo recibido.
- **Regla «el servidor es la única fuente de verdad».** Se mantiene: los clientes siguen leyendo por la API y no calculan nada; lo guardado es una foto de la última lectura y no se puede editar. Se deja escrito en `docs/decisiones/` y en `PRIVACY.md` (qué queda guardado en el aparato y cómo se borra).
- Alternativa descartada: una copia de la base de datos en el móvil. Sería un motor de sincronización, que el proyecto no quiere.

Enfoque de «rematar»:
- **Cuentas después del arranque.** En Ajustes de la web, «Cuentas», con alta, cambio de nombre y archivo usando la misma hoja del asistente. Una cuenta nueva pide su fecha y su saldo de inicio. El saldo de inicio de una cuenta con movimientos no se toca.
- **Importar con cuentas de la web.** «Detectar por el fichero» y un Norma 43 de varias cuentas encuentran las cuentas dadas de alta desde la web por su IBAN o sus últimos dígitos, que se pueden escribir al darlas de alta. Si no hay coincidencia segura, se pregunta la cuenta, como hoy.
- **Fecha de corte.** Cambiarla a mitad del arranque avisa de las cuentas cuyo saldo se escribió para la fecha anterior y pide confirmarlo o corregirlo.
- **Cuenta que espera su primer extracto.** Sale como «esperando el primer extracto», sin cifra, y no entra en el total.
- **Identificadores.** Un id creado desde la web no puede coincidir con uno del manifiesto.
- **Consola en Docker.** La importación por consola hace lo mismo que el arranque cuando el manifiesto configurado no existe.
- **Vacío del móvil visto en la web.** No ofrece «Abrir la web» estando ya en ella.
- **Fecha de corte de hace más de 90 días con solo el banco.** El asistente avisa del hueco y pide un extracto para cubrirlo.
- **Reglas limitadas a una cuenta que ya no existe.** En Ajustes, las reglas huérfanas se pueden pasar a otra cuenta o a todas.
- **De antes.** Revisión a 1080 px y Flujo en pantallas muy anchas; el número de «Suscripciones» con las paradas; el ojo del modo privado poco visible en la barra clara del móvil; «Todavía no tienes recibos» cuando hay cuotas de préstamo; el test H15, que falla con carga.
- **Avisos de dependencias.** Mirar si una versión menor de Expo o de `react-native-svg` cierra los 7 moderados. Si no, se quedan como están, con su motivo en `ESTADO.md`.

## Bloques
Construcción: Opus, esfuerzo alto (caja de respuestas con casos límite, service worker y arreglos sobre código existente). Una sesión. Primero la parte A entera, fusionada en `main` con su `check`; después la B.

Parte A, rematar:
1. **Cuentas e importación** · normal · cuentas en Ajustes, detección por IBAN, ids sin choque, cuenta que espera extracto, consola en Docker. Tests primero.
2. **Arranque** · normal · cambio de fecha de corte, aviso del hueco de 90 días, reglas huérfanas.
3. **Flecos de pantalla** · rutinario · Revisión a 1080 px, Flujo ancho, Suscripciones, ojo en claro, vacío de recibos, vacío del móvil en la web, test H15.
4. **Dependencias** · rutinario · probar versiones menores y quitar los `overrides` que sobren.

Parte B, sin servidor:
5. **Caja de respuestas** · normal · la lógica común (qué se guarda, cuándo se sirve lo antiguo, tope, vaciado), en `packages/panel` si puede ser pura, con el almacenamiento de cada cliente por fuera. Tests primero.
6. **Móvil** · normal · almacenamiento en fichero, banda de «sin conexión», botones que escriben apagados, en todas las pestañas.
7. **Web** · normal · IndexedDB, service worker y manifiesto de aplicación, la misma banda.
8. **Textos** · rutinario · decisión en `docs/decisiones/`, `PRIVACY.md`, README y `docs/setup.md`.

## Cómo se comprueba
- `pnpm check` y `pnpm ci:local` en verde; `bash infra/ci-docker-test.sh` (cambia lo que entra en la imagen y la consola).
- Tests nuevos: la caja (se sirve lo antiguo solo si falla la conexión, nunca con un 401 ni con un error del servidor; tope; vaciado al cambiar de token), detección de cuenta por IBAN, cuenta que espera extracto fuera del total, cambio de fecha de corte.
- Navegador, con el servidor de datos inventados (`node scripts/datos-inventados.mjs`): abrir todas las pantallas, parar el servidor, recargar y ver que la web abre, enseña lo último con su banda y apaga lo que escribe; arrancar el servidor y ver que la banda se va sola. Claro y oscuro, a 1080 y a 375 px. Un e2e de Playwright que haga ese recorrido.
- Emulador, con la app dev: lo mismo, cerrando la app del todo con el servidor parado y volviéndola a abrir. Mirar la banda con el ojo del modo privado al lado.
- Cuentas: en un servidor de pruebas que ya terminó el arranque, dar de alta una cuenta en Ajustes e importar su extracto con «Detectar por el fichero».
- Un servidor con manifiesto y datos como los de antes arranca y enseña las mismas cifras.

## Ayudas externas
Modern Web Guidance para el service worker y el manifiesto de aplicación. Impeccable, solo `audit` de la banda y de «Cuentas», al final.

## Trampas
- Un service worker mal hecho deja a la gente con una web vieja para siempre: versión nueva al desplegar, sin guardar `index.html` de forma indefinida, y probar una actualización de verdad (construir, abrir, cambiar algo, construir otra vez, recargar).
- El service worker solo funciona en HTTPS o en `localhost`. La dirección de Tailscale es HTTPS; `127.0.0.1` por HTTP también vale.
- Lo guardado son datos de dinero en el aparato: fuera de las copias de seguridad de Android si se puede (`allowBackup`), y nunca el token dentro de la caja.
- Las bandas de aviso dejan sitio al ojo del modo privado.
- Las hojas del móvil llevan las tintas del tema oscuro: los botones apagados se miran en el emulador.
- Dos `pnpm check` a la vez chocan por `coverage/`.
- No se toca el servidor real, ni su base, ni la app de verdad del móvil. El despliegue y la instalación los hace la sesión de encargo al cierre.

## Del usuario
- Después de la entrega: recorrer el asistente en su servidor con su fecha de corte y sus saldos, e instalar la app nueva en el móvil.
