# 021 · Bancos a elegir, vivienda al día y Ajustes

Aprobado: 2026-12-14 · Uso semanal al empezar: 2 %

Va después del 020. Antes de construir, lee su entrega: Ajustes ya tendrá el orden de las cuentas.

## Qué se quiere y por qué
Quien usa la app quiere tres cosas.

En «Conectar bancos» solo puede conectar un banco, y quiere ver todos los que ofrece Enable Banking para probar con otros y conectar los que le hagan falta, también el de otra persona de la casa. Hoy la lista está escrita en el código con un solo banco.

En Patrimonio, el valor de la vivienda es una cifra que pone a mano y que se queda vieja. Quiere que se actualice sola con una estimación, como hace la app de su banco. No hay un servicio abierto que valore por dirección, así que ha elegido partir de un valor suyo con su fecha (la compra o una tasación) y moverlo cada trimestre con el índice de precios de vivienda del INE de su comunidad autónoma.

Y la pantalla de Ajustes le parece «cero intuitiva»: no encuentra las cosas. Hay pantallas enteras (Movimientos, Importar, Banco, Categorías) escondidas debajo. Quiere que se entienda de un vistazo. Es lo menos urgente de las tres.

## Qué no entra
- Un banco que no esté en Enable Banking no se puede conectar por esta vía (pasa con alguno de los suyos): sigue entrando por extracto. La pantalla lo dice claro en vez de callarlo.
- Valorar la vivienda por dirección, catastro o portales inmobiliarios.
- Llevar los gastos compartidos con otra persona: conectar su banco deja las cuentas en el libro, nada más.
- Rediseñar otras pantallas.

## Cómo se hace

### Bancos
- Hoy: `DEFAULT_ASPSPS` en `apps/api/src/bank/service.ts` solo tiene un banco y `bank(aspsp)` rechaza cualquier otro. Una conexión por banco (`bank_connections`, clave `aspsp`). Al volver de la autorización, cada cuenta del banco se asocia a la del libro con el mismo IBAN, o queda sin asociar. Pantallas: `apps/web/src/screens/Bank.tsx` y `apps/mobile/src/screens/BankSection.tsx`. Lo investigado está en `docs/investigacion/enable-banking.md`.
- Se quiere: la API pide a Enable Banking la lista de bancos del país (por defecto España, con opción de cambiar de país) y la sirve a los clientes, guardada un día para no pedirla en cada visita. La pantalla enseña «Añadir un banco» con buscador sobre esa lista, y debajo las conexiones que ya hay, como hoy. Se puede conectar cualquiera de la lista.
- Las cuentas que lleguen sin pareja en el libro se pueden, desde esa misma pantalla, asociar a una cuenta existente o dar de alta como cuenta nueva (el alta desde la web ya existe desde el 018 y el 019). Sin eso, conectar un banco nuevo no sirve de nada.
- Comprueba en la documentación de Enable Banking si la aplicación, en su modo actual, solo deja autorizar cuentas dadas de alta antes en su panel. Si es así, la pantalla lo explica con el enlace al panel, y queda como paso de quien usa la app.
- Comprueba también si puede haber dos conexiones al mismo banco (dos personas de la casa con el mismo banco). Si la clave por banco lo impide, cámbiala con una migración que solo añada.
- Las credenciales de Enable Banking están vedadas a quien construye: todo se prueba con el banco de mentira del sandbox y con dobles. La conexión real la hace quien usa la app.

### Vivienda
- Hoy: tabla `valuations` (histórico, `target = 'home'`), `apps/api/src/worth/valuations.ts`, aviso de valor viejo a los 12 meses, pantalla `Vivienda` en `apps/web/src/screens/ManualAsset.tsx`. El móvil solo lee. No se guarda ni dirección ni comunidad.
- Se quiere: en la pantalla de la vivienda, «Actualizar sola» con tres datos, que son el valor de partida, su fecha y la comunidad autónoma. Con eso el servidor consulta el índice de precios de vivienda del INE (general, por comunidad, trimestral; su API es abierta y sin clave; confirma la tabla y el formato leyendo su documentación) y, cuando sale un trimestre nuevo, apunta una valoración nueva que es el valor de partida por el cociente de índices. Cada fila guarda de dónde viene (a mano o estimada, columna nueva).
- Un valor puesto a mano después pasa a ser el nuevo punto de partida. Se puede apagar.
- La consulta va con las tareas diarias del servidor. Si el INE no contesta, se queda el último valor y se reintenta otro día; nunca se apunta un cero ni un valor a medias. El trimestre del valor de partida puede no estar publicado aún: se usa el último que haya y se corrige cuando salga.
- El cálculo es una función pura con sus redondeos escritos (céntimos enteros) y tests.
- En Patrimonio, web y móvil, bajo la cifra, de dónde sale: «Estimado con el índice de precios de vivienda del INE, <trimestre>». El aviso de valor viejo no salta mientras la estimación esté al día.

### Ajustes
- Hoy: `apps/web/src/screens/Settings.tsx` (Plan, Cuentas, Avisos, Privacidad, Datos, Asistente) con cuatro pantallas escondidas debajo; `apps/mobile/src/screens/SettingsScreen.tsx`.
- Se quiere: que cada cosa se encuentre por lo que uno quiere hacer. La forma la decides tú con `DESIGN.md`. Como mínimo: una portada corta de Ajustes con entradas claras, cada una con una línea que diga qué hay dentro y su estado (cuántas cuentas, qué bancos conectados y hasta cuándo, cuántos movimientos por revisar); Bancos, Importar, Categorías y Movimientos dejan de estar escondidas; los ajustes sueltos van agrupados dentro, no todos en una página larga. El móvil sigue el mismo orden y los mismos nombres.
- No se pierde ningún ajuste: inventaría antes todo lo que hay y comprueba al final que todo sigue alcanzable.

## Bloques
Construcción: Opus, esfuerzo alto (migraciones, un servicio externo nuevo y código existente). Una sesión.

1. **Bancos, servidor** · normal · lista de bancos de Enable Banking, conectar cualquiera, asociar o dar de alta cuentas sin pareja.
2. **Bancos, pantallas** · normal · «Añadir un banco» con buscador en web y móvil, y lo que no se puede conectar, dicho claro.
3. **Vivienda, servidor** · normal · cálculo puro, consulta al INE, tarea diaria, origen de cada valoración.
4. **Vivienda, pantallas** · normal · activar y ver la estimación en la web; de dónde sale la cifra en web y móvil.
5. **Ajustes** · normal · portada y agrupación en web, mismo orden en el móvil.
6. **Textos y documentos** · rutinario · `docs/setup.md`, `docs/investigacion/enable-banking.md`, `DESIGN.md`.
7. **Prueba y despliegue** · normal · ver abajo.

## Cómo se comprueba
- `pnpm check` y `pnpm e2e` en verde; `bash infra/ci-docker-test.sh` por las migraciones y las tareas del servidor.
- Tests nuevos: lista de bancos con doble (y qué pasa si Enable Banking falla); asociar y dar de alta cuentas sin pareja; cálculo de la vivienda con trimestres límite (sin dato del trimestre de partida, INE caído, valor a mano posterior, apagar y encender); que todos los ajustes de antes siguen existiendo.
- Con una copia del libro real, en local: el patrimonio solo cambia por la vivienda estimada; las conexiones de banco que ya había siguen como estaban.
- En el navegador: buscar y empezar a conectar un banco del sandbox, asociar una cuenta sin pareja, activar la estimación de la vivienda con datos inventados, recorrer Ajustes entero con ratón y teclado.
- En el emulador: Bancos, Patrimonio y Ajustes.
- Despliegue al final: copia antes, `/health`, y las conexiones reales siguen vivas.

## Ayudas externas
Impeccable `audit` sobre Ajustes y Bancos antes de la revisión. Modern Web Guidance para el buscador de bancos.

## Trampas
- El inicio de sesión de Enable Banking no carga en el navegador integrado.
- Una segunda conexión no puede pisar la sesión ni las cuentas de la primera.
- El servidor no se expone a internet: la consulta al INE es de salida y no cambia eso. Sin red, la app sigue igual.
- Cifras que salen del libro: probar el patrimonio con la copia real, no solo con los datos inventados.
- Los importes, fechas y nombres del libro real no pasan a los tests ni a los commits, tampoco como ejemplo: en el 020 se colaron dos importes y quedaron en el historial público.
- Reordenar Ajustes cambia rutas y textos que nombran tests y documentos: inventario antes.

## Del usuario
- Después de la entrega: poner el valor de partida de la vivienda, su fecha y su comunidad; conectar los bancos que quiera (el inicio de sesión del banco solo lo puede hacer él).
