# Finanzas: instrucciones para Claude

Finanzas es una aplicación para llevar el dinero de una persona desde su propio servidor: servidor y web (PC) y app de Android con Expo (iOS, más adelante). De Trastea Labs, abierta (GPL-3.0). Todo TypeScript; Kotlin solo en el módulo nativo del móvil. Español en docs, commits y UI; código e identificadores en inglés.

Se lleva con **Becario**: lo nuevo o grande empieza con `/becario:encargo`, que lanza quien mantiene la app; lo pequeño se pide directamente.

Lo que es solo de la casa de quien la mantiene (su servidor, sus móviles, sus cuentas y bancos, cómo trabaja) va en `CLAUDE.local.md`, que no entra en git.

## Comandos

- `pnpm check` → lint + tipos + tests. Tiene que pasar antes de dar nada por hecho; pega la salida como evidencia.
- `pnpm test:watch` mientras desarrollas; `pnpm format`; `pnpm e2e` → Playwright de la web; `pnpm ci:local` → `check` + `e2e` seguidos.
- `pnpm dev` → api (sin `FINANZAS_MANIFEST`, con el manifiesto de `fixtures/inventados/`). Web: `apps/web`. Móvil: `pnpm --filter @finanzas/mobile android` desde la raíz; tests del módulo nativo con `pnpm --filter @finanzas/mobile test:android`.
- Servidor de prueba con una casa inventada (capturas, probar a mano): `node scripts/datos-inventados.mjs` tras compilar api y web (puerto 18900).
- Android: pruebas en un emulador con el paquete de desarrollo `es.finanzas.mobile.dev` (`APP_VARIANT=dev`, «Finanzas dev», HTTP en claro solo hacia localhost). Nunca instales encima de `es.finanzas.mobile`: es la app de verdad, con datos reales.
- Importar un extracto: `pnpm run import <fichero>` (con `run`). Ensayo con el banco: `pnpm run bank-sync --dry-run`.
- Si se toca `infra/`, el Dockerfile, las copias, las migraciones o el arranque del servidor: además `bash infra/ci-docker-test.sh` (contenedores `finanzas-ci-*`, puerto 18787; no toca el servidor de verdad).

## Cómo está organizado

- `apps/api` (servidor, SQLite), `apps/web` (PC), `apps/mobile` (Expo; nativo en `modules/finance-widgets`), `apps/mcp` (asistente).
- `packages/ledger-engine` (libro, puro), `packages/schema` (tipos, fuente única), `packages/parsers` (texto → movimientos), `packages/categorizer` (comercios y reglas), `packages/ai` (proveedores de IA para clasificar), `packages/panel` (cifras y textos que comparten web y móvil).
- Datos de prueba: `fixtures/inventados/`, que escribe `scripts/fixtures-inventados.ts` (determinista; un test compara byte a byte). Si se cambia el generador, se vuelven a escribir y se recalculan las cifras de los tests que dependen de ellos, sin aflojarlos.
- Encargos en `docs/encargos/<NNN-nombre>/` (`plan.md` y `entrega.md`). Son públicos: hablan de «quien mantiene la app» y de «quien la usa», sin nombres ni nada de casa. Decisiones en `docs/decisiones/`; instalación en `docs/setup.md`.
- Los imports entre paquetes son `@finanzas/<nombre>`, nunca rutas relativas entre paquetes.

## No se toca

Producto
- Herramienta personal: un usuario y su servidor (cada persona, el suyo). Sin multiusuario, registro, tiendas ni modo demo.
- El servidor es la única fuente de verdad; los clientes leen por API. Sin motor de sincronización.
- Pregunta en vez de adivinar: nada entra en el libro con confianza < 0,90 sin confirmación humana; va a `PENDING_REVIEW` con la frase que no se entendió.
- Una corrección manual crea o actualiza una regla determinista.
- Dos vías de entrada: archivos (CSV, Norma 43) y Enable Banking; cada una funciona sin la otra. El lector de notificaciones está en `reserva/`.
- El asistente es un MCP, no un chat propio. El MCP solo propone (`PENDING_REVIEW`); nunca asientos ni saldos.

Contabilidad
- Partida doble: toda escritura en el libro pasa por `assertBalanced` de `@finanzas/ledger-engine`.
- Dinero en céntimos enteros (`Cents` de `@finanzas/schema`); nunca decimales. Redondeos, escritos donde apliquen.
- Dos fechas (`occurredAt`, `settledDate`); el saldo usa `settledDate` si existe. Solo `POSTED` y `RECONCILED` afectan al saldo.
- Las transferencias entre cuentas propias no son gasto ni ingreso (`TRANSFER`). Una moneda, EUR.

Código
- `packages/ledger-engine` es puro: sin `fs`, `fetch`, `Date.now()`, `Math.random()` ni entorno. Cobertura 100 %, ramas incluidas.
- `packages/schema` sin red ni base de datos. `packages/parsers` sin base de datos; plantillas por banco en datos, no en `if`s.
- SQLite, un fichero. TypeScript estricto; nada de `any` sin comentario. Tests junto al código (`*.test.ts`, Vitest).

Seguridad y datos
- Prohibido `READ_SMS` y `RECEIVE_SMS`. Nunca se guarda un texto que parezca un OTP ni se procesan apps de mensajería.
- Secretos solo en el `.env` del servidor (fuera del repo); nunca en el móvil, commits ni logs. Credenciales de Enable Banking, bloqueadas para Claude (`deny`).
- Datos reales fuera del repo: `fixtures/raw/`, `~/.finanzas/` y cualquier importe real se leen en local y nunca se copian a tests, docs ni commits. A los tests, solo `fixtures/inventados/`. En informes, «coincide / no coincide», nunca un comercio, recibo o fecha reales. `scripts/casa-fuera.test.ts` falla si entra algo de casa (rutas de un PC, correos personales, IBAN válidos, equipos de Tailscale, nombres de casa por su huella); `scripts/casa-pendiente.json` solo puede bajar.
- El servidor no se expone a internet (Tailscale; puerto en `127.0.0.1`). Nunca `down -v` ni borrar volúmenes; copia antes de desplegar.
- No hay CI en GitHub Actions (apagada el 2026-11-12): no la reactives ni añadas workflows.

## Trampas

- Zod 4: `z.iso.date()`, `z.iso.datetime()`, `z.int()`.
- Windows: Git Bash convierte las rutas que empiezan por `/` en `adb`, `docker` y `gh`: `export MSYS_NO_PATHCONV=1` y rutas de Windows en `adb install`/`pull`. `docker` puede no estar en el PATH: `/c/Program Files/Docker/Docker/resources/bin`. Docker se lanza desde la raíz del repo (el compose lee `../.env`).
- Docker Desktop no arranca si queda colgado `%LOCALAPPDATA%\docker-secrets-engine\engine.sock`: renombra la carpeta y reabre. Al empezar a trabajar con el servidor, comprueba `/health`; si no responde, avisa. Tras cambiar el `.env`: `docker compose up -d --force-recreate <servicio>`.
- Android no compila desde `.claude/worktrees/...` (ruta larga) ni dentro del sandbox de la app de escritorio: worktree de ruta corta (una carpeta con nombre corto en la carpeta del usuario), sandbox desactivado; se borra con `cmd /c rmdir /s /q` y `git worktree prune`. Release: `npx expo prebuild --platform android --no-install` y `node scripts/with-jdk17.mjs gradlew app:assembleRelease`.
- Móvil, hojas nativas (`cristal/Hoja.tsx`): dentro van las tintas del tema oscuro; calcula `texto(useTema())` en un hijo de la hoja (`ConTinta` en `BillsScreen`), no en quien la abre. Los tests de react-native-web no lo ven: lo que añade campos o botones a una hoja o capa se mira en el emulador.
- Filas de dos columnas en el móvil: una etiqueta de más de ~14 caracteres sale cortada («…») solo en el dispositivo (volcado de `uiautomator`).
- `scripts/medir-movil.ts` toca las pestañas por proporción de pantalla: si cambia su número, ajusta `PESTANAS`. Se lanza con `npx tsx scripts/medir-movil.ts <transición>` (con `pnpm run … --` falla).
- La cobertura de cada pase se escribe en una carpeta temporal propia (`vitest.config.ts`), así que dos `pnpm check` a la vez ya no chocan por `coverage/`.
- `pnpm e2e` deja capturas en `apps/web/e2e/capturas/` (fuera de git): se miran, no se versionan.
- Cifras que salen del libro (aportado, ganancia, saldos): el libro puede no tener todo el historial. Pruébalas también con datos reales en local (API desde el contenedor, sin copiarlos al repo) antes de entregar. Un préstamo o cuenta dado de alta con el saldo de hoy deja su historial sin asignar a las cuotas: prueba el alta con historial incluido.
- Un botón flotante en una esquina (el ojo del modo privado) tapa lo de debajo: deja sitio a su lado en las bandas de aviso y míralo con un aviso real.
- El inicio de sesión de Enable Banking no carga en el navegador integrado: para eso, Claude in Chrome.
- El MCP corre desde la carpeta principal del repo: tras añadir dependencias a `apps/mcp`, `pnpm install` ahí antes de reiniciar la app de escritorio. Reiniciarla corta las sesiones en marcha.
- No borres de `%TEMP%` nada que no hayas creado tú, con su ruta exacta.

## Cómo trabajar aquí

- `ESTADO.md` dice dónde está el proyecto: léelo al empezar y reescríbelo (corto, menos de 60 líneas) al terminar una tarea.
- Todo va a `main`: commit y push al acabar, con el `check` en verde. Sin pedir permiso. Commits cortos en español, en imperativo.
- Diseño: `DESIGN.md` (Cristal aplicado a esta app).
- Trabaja en silencio y avisa solo si hay una decisión de quien mantiene la app, un bloqueo o riesgo de perder algo. Al terminar, pocas líneas en lenguaje llano: quien mantiene la app no es programador de oficio.
- Lo que tenga que hacer quien mantiene la app, paso a paso y con enlaces; si lo puedes hacer tú, hazlo.
- En comandos de Bash, rutas escritas tal cual, sin variables ni `$(…)`: el sistema bloquea los que no puede analizar.
