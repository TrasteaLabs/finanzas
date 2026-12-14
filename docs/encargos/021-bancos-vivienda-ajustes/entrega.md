# 021 · Entrega

2026-12-14 · en `main` (fc85e46) · vuelta atrás: etiqueta `antes-021`

## Qué hace ahora
- **Bancos** (Ajustes > Bancos): se elige cualquier banco de la lista de Enable Banking, con país y buscador, y se pueden tener dos conexiones del mismo banco (la de otra persona de la casa, con «de quién es»). Las cuentas que el banco da y no casan con ninguna del libro salen «sin pareja», con Asociar, Dar de alta y Desasociar.
- **Vivienda** («Actualizar sola», en Patrimonio > Vivienda): con un valor de partida, su fecha y la comunidad autónoma, el valor se mueve cada trimestre con el índice de precios de vivienda del INE. Se consulta una vez al día. En Patrimonio dice de qué trimestre es la estimación.
- **Ajustes**: una portada corta en tres grupos («Tu dinero», «Tus movimientos», «La app»). Cada entrada dice lo que hay dentro y cómo está, y lleva a su propia página con «Volver a Ajustes». El móvil es igual, y además tiene «Servidor».

## Cómo verlo
1. En la web de casa, abre Ajustes. Desde allí, Bancos y «Añadir un banco».
2. En Patrimonio > Vivienda, pulsa «Actualizar sola» y pon el valor de partida, su fecha y la comunidad.
3. En el móvil hace falta la app nueva. La del 019/020 falla en Bancos en cuanto se asocia a mano una cuenta sin IBAN.

Capturas (datos inventados): `ajustes-movil-claro.png`, `bancos-movil-oscuro.png`, `vivienda-oscuro.png`.

## Comprobado
- `check`: Test Files 259 passed (259) · Tests 3541 passed (3541).
- `pnpm e2e`: 37 de 37. En la última pasada, `sin-servidor` falló una vez por tiempo y pasó al repetirlo solo. `bash infra/ci-docker-test.sh`: «todo bien».
- **Copia del libro real**, en local y sin copiar nada al repo:
  - Con la estimación apagada, el patrimonio coincide con el de antes.
  - Las conexiones reales y sus cuentas asociadas coinciden tras las migraciones.
  - Con la estimación encendida, solo cambia la vivienda, y el neto cambia justo eso.
  - Todo coincide.
- **Navegador**, con Enable Banking falso y datos inventados:
  - Buscar un banco con el teclado, empezar a conectarlo y volver.
  - Asociar una cuenta sin pareja.
  - Encender «Actualizar sola»: la cifra cuadra con el índice.
  - Recorrer Ajustes con ratón y teclado.
  - axe sin fallos en claro y oscuro, a 390 y 1280 px.
  - Impeccable `audit` de Ajustes y Bancos: nada grave. Solo `page-has-heading-one` en el móvil, que ya pasaba en toda la app.
- **Emulador** (`es.finanzas.mobile.dev`): portada de Ajustes con sus estados, Servidor, Bancos con una conexión y «Añadir un banco», y Patrimonio con la vivienda estimada.
- **Desplegado** con copia antes, en local y en Drive. `/health` responde con `schemaVersion` 25. La conexión real con el banco sigue igual: misma sesión, estado, caducidad y cuentas.
- **Revisión**: lista, sin bloqueantes. Arreglado:
  - La serie del INE que se usaba (tabla 25171) se quedó en 2025T4, porque el INE cambió de base. Ahora se usan las de la tabla 80270, comprobadas una a una por su nombre. Con eso se quitó el arreglo de «no avisar de valor viejo», que solo tapaba la serie parada.
  - En Patrimonio, una vivienda estimada que se queda vieja ahora lo dice.
  - Al cambiar de comunidad con una consulta en marcha, se vuelve a consultar con la nueva y se borran las estimaciones de la anterior.
  - «Desasociar» dura: ni al renovar ni al dar un IBAN se vuelve a asociar sola.
  - Dos altas del mismo banco casi a la vez ya no se pisan.
  - Al probar, también se arregló esto:
    - Un valor de partida más antiguo que el último puesto a mano se ignoraba sin decir nada. Ahora lo explica.
    - En el móvil, los estados de la portada no se refrescaban al guardar el servidor.
    - Faltaban títulos de Ajustes en orden (axe).
    - La versión del pie seguía en 016.

## Pendiente
- Del usuario: poner el valor de partida de la casa con su fecha y su comunidad; conectar los bancos que quiera; instalar la app nueva en el móvil. Están en `ESTADO.md`.
- En el móvil real: la pasada de la app nueva al instalarla.
- Para más adelante:
  - En el móvil, el aviso «Conectar el banco» de Inicio lleva a la portada de Ajustes y no directo a Bancos.
  - En Bancos, una cuenta asociada sin IBAN solo enseña el nombre de la cuenta del libro, no el de la del banco.
  - Si Enable Banking pide un contrato para el banco de otra persona, la app lo explica pero no lo resuelve.

## Decisiones tomadas por el camino
- **Bancos**
  - Cada conexión tiene su identificador (`bbva`, `bbva-2`…). Solo puede haber una autorización en marcha por banco a la vez.
  - Una cuenta del libro solo puede asociarse a una del banco. Lo asociado a mano se conserva al renovar, por la huella de la cuenta.
  - No se enseñan logos de los bancos.
  - Dar de alta una cuenta nueva se hace en la web, no en el móvil.
  - La dirección sigue siendo `#/banco`.
- **Vivienda**
  - Solo se estima un trimestre posterior al del valor de partida, con fecha de fin de trimestre.
  - El punto de partida es siempre el último valor puesto a mano. Uno nuevo descarta las estimaciones posteriores, y no se admite uno más antiguo que el último.
  - Al encenderla o cambiar los datos, la respuesta espera al INE, con un máximo de 20 s.
- **Ajustes**
  - Movimientos no lleva «Volver a Ajustes» porque también se llega desde Patrimonio.

## Quién hizo qué
| Bloque | Quién | Modelo |
|---|---|---|
| 1 Bancos, servidor | construcción | Opus |
| 2 Bancos, pantallas | construcción | Opus |
| 3 Vivienda, servidor | construcción | Opus |
| 4 Vivienda, pantallas | construcción | Opus |
| 5 Ajustes | construcción | Opus |
| 6 Textos y documentos | rutinario | Sonnet |
| 7 Prueba y despliegue | construcción | Opus |
| Revisión | revisor | Opus |

Reparto por modelo (de `consumo.py`, dos días): Opus 80 %, Fable 8 %, Haiku (subagente) 6 %, Opus (subagentes) 4 %, Sonnet (subagente) 1 % · Uso semanal: 2 % → 7 %

## Para la casa
- Una serie pública que se queda parada no da error, solo deja de traer datos nuevos. Conviene mirar la fecha del último dato al integrar una fuente, no solo que conteste.
