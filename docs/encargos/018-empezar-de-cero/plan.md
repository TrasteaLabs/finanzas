# 018 · Empezar de cero

Aprobado: 2026-12-10 · Uso semanal al empezar: pendiente

## Qué se quiere y por qué
Hoy, para empezar a usar Finanzas hay que escribir a mano un fichero con las cuentas y cargar todo el historial del banco, y después clasificar cientos de movimientos antiguos. Es pesado y echa para atrás a cualquiera.

Se quiere que, la primera vez, la app pregunte cómo se quiere empezar. **De cero**, que es poner el saldo de cada cuenta a una fecha y contar solo los movimientos desde el día siguiente, de modo que se va clasificando lo que llega y la app aprende las categorías poco a poco. O **con el historial**, que es lo de hoy, cargando extractos antiguos. Y que las cuentas se creen desde la pantalla, sin ficheros.

Quien mantiene la app va a ser el primero en usarlo: libro nuevo, saldos al último día de un mes y movimientos desde el día 1 del siguiente, conservando las reglas de categorías que la app ya aprendió.

## Qué no entra
- Bancos nuevos. La conexión automática sigue siendo BBVA y la carga de ficheros, BBVA y MyInvestor. Una cuenta de otro banco se puede crear y llevar con extractos en Norma 43.
- El asistente de arranque en el móvil. Se hace en la web; el móvil, sin cuentas, lo dice y manda a la web.
- Cambiar cómo se dan de alta préstamos e inversión: siguen con sus pantallas de hoy, que se abren después del arranque.
- Varios usuarios, registro o modo demo.

## Cómo se hace
Cómo está hoy:
- No hay pantalla de primera vez. La web pide el token (`apps/web/src/screens/Login.tsx`) y enseña vacíos que mandan a importar.
- Las cuentas nacen del manifiesto (`apps/api/src/import/manifest.ts`) y de `ensureAccount` (`apps/api/src/import/importer.ts:99-125`). No hay `POST /api/accounts`, solo `GET` (`apps/api/src/server/routes.ts:275`). `POST /api/imports` exige manifiesto.
- No hay asiento de apertura: el saldo es `openingBalanceCents` más los apuntes asentados desde `openingDate` (`packages/ledger-engine/src/balance.ts:51-77`). Esa pareja ya es, de hecho, «empezar a una fecha».
- La sincronización con el banco nunca pide antes de `openingDate` (`apps/api/src/bank/sync.ts:174-202`) y un extracto anterior se descarta con aviso (`importer.ts:291`).
- Corregir un movimiento a mano ya crea su regla (`apps/api/src/books/review.ts:358-418`), y lo dudoso ya va a Revisión. El aprendizaje no hay que construirlo, hay que comprobar que con un libro vacío funciona bien.
- Hay ajustes globales en `app_settings` (`packages/schema/src/plan.ts:34-45`, `GET/PUT /api/settings/app`).
- Varios identificadores de cuenta están fijos en el código (`bbva`, `myinvestor-cuenta`, `bbva-pias`; `apps/api/src/db/migrations.ts:742-772`, `apps/api/src/worth/valuations.ts:19`, `apps/api/src/fund/config.ts`).

Enfoque:
- **Las cuentas pasan a vivir en la base de datos.** `POST /api/accounts` crea una cuenta con nombre, tipo, entidad, fecha de inicio y saldo a esa fecha; `PATCH` permite corregir nombre, fecha y saldo de inicio mientras se está arrancando. El servidor arranca sin manifiesto. Si hay manifiesto (instalaciones de hoy), se sigue leyendo igual: nada cambia para quien ya la usa.
- **Plantillas por entidad, en datos**: al elegir BBVA o MyInvestor, la cuenta se crea con el identificador que el resto del código espera, para que transferencias internas, fondo y patrimonio sigan funcionando sin tocar esa lógica. «Otro banco» crea una cuenta genérica.
- **Fecha de inicio**: el usuario dice «saldos a tal día» (fecha de corte) y la cuenta se abre el día siguiente con ese saldo. Comprobar en `balance.ts` si `openingDate` es inclusiva y fijarlo con un test de frontera: un movimiento del día de corte no cuenta, uno del día siguiente sí. La forma de empezar y la fecha de corte se guardan en `app_settings` (migración añadiendo al final).
- **Asistente de primera vez en la web**, en Cristal (`DESIGN.md`): aparece cuando no hay ninguna cuenta. Tres pasos: cómo empezar (de cero o con historial, con una frase llana de qué supone cada uno), tus cuentas (añadir una a una, con su saldo a la fecha) y traer movimientos (conectar el banco o subir un extracto; se puede dejar para luego). Con historial, el saldo de inicio sale del primer extracto, como hoy (`extract-first-balance`).
- **Importar y sincronizar respetan la fecha**: ya lo hacen por `openingDate`; el aviso de «movimientos anteriores descartados» se enseña en la pantalla con palabras llanas, no como error.
- **Libro nuevo conservando lo aprendido**: orden `pnpm run libro-nuevo` que crea una base de datos nueva y vacía y copia de la anterior solo categorías, reglas y ajustes; la anterior no se toca. Es la vía para quien ya usaba la app y quiere empezar de cero.
- Alternativa descartada: guardar el saldo inicial como un asiento de apertura. Obligaría a migrar los libros existentes y no aporta nada a un solo usuario.

## Bloques
Construcción: Opus, esfuerzo alto (datos del libro, migración y casos de frontera de fechas). Una sesión.

1. **Cuentas en el servidor** · normal · alta y corrección de cuentas por API, arranque sin manifiesto, plantillas por entidad, ajustes de forma de empezar y fecha de corte. Tests primero.
2. **Frontera de fechas** · normal · tests del día de corte en saldo, importación y sincronización; aviso llano de lo descartado.
3. **Asistente en la web** · normal · los tres pasos, sus estados (vacío, error del banco, dejar para luego) y la vuelta al panel.
4. **Móvil sin cuentas** · rutinario · texto de vacío que manda a la web, con el patrón de los vacíos que ya hay.
5. **Libro nuevo** · normal · la orden `libro-nuevo`, con test de que copia reglas y categorías y no toca la base anterior.
6. **Guía** · rutinario · README y `docs/setup.md`: empezar pasa a ser «abre la web y sigue los pasos».

## Cómo se comprueba
- `pnpm check` y `pnpm ci:local` en verde; `bash infra/ci-docker-test.sh` (arranque del servidor y migraciones).
- Tests nuevos: alta de cuentas, arranque sin manifiesto y con él, frontera del día de corte, `libro-nuevo`, y que una corrección en un libro recién creado deja su regla y clasifica sola la siguiente compra del mismo comercio.
- En el navegador, con un servidor de pruebas vacío y datos inventados: recorrer el asistente de cero (dos cuentas, saldos a fin de mes, subir un extracto que empieza antes de la fecha y ver que solo entra lo posterior y que el saldo cuadra con el del extracto), y otra vez con historial. Claro y oscuro.
- En el emulador: la app dev contra ese servidor vacío enseña el vacío nuevo, y tras el asistente, el panel.
- Un servidor con manifiesto y datos como los de hoy arranca y enseña las mismas cifras que antes.
- Préstamo e inversión dados de alta después del arranque de cero: sus cifras se miran en el servidor de pruebas; lo que no se haya podido ver va en la entrega como «solo en tests».

## Ayudas externas
Impeccable, solo `audit` sobre el asistente, al final.

## Trampas
- Un préstamo o una cuenta dados de alta con el saldo de hoy dejan su historial sin asignar a las cuotas: probar el alta tras empezar de cero, con cuotas ya pagadas antes de la fecha.
- Cifras que salen del libro (aportado, ganancia) con un libro que no tiene historial: mirar qué enseñan Inversión y Patrimonio cuando falta lo anterior a la fecha y que no digan nada falso.
- El manifiesto por defecto de desarrollo apunta a los datos de prueba: el arranque «sin manifiesto» tiene que poder probarse de verdad, sin que ese valor por defecto lo tape.
- Las hojas y campos nuevos del móvil se miran en el emulador, no solo en tests.
- No se toca el servidor real ni su base de datos: el cambio de quien mantiene la app se hace después de la entrega, con copia.

## Del usuario
- Después de la entrega: decidir la fecha de corte, tener a mano el saldo de cada cuenta a ese día y recorrer el asistente en su servidor, ya con el libro nuevo.
