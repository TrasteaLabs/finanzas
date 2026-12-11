# 020 · Entrega

2026-12-11 · en `main` (795f1b0) · vuelta atrás: etiqueta `antes-020`

## Qué hace ahora
- La categoría se elige en una lista desplegable, en web y móvil: al abrirla se ven todas las que valen, en sus dos niveles, y escribir acorta la lista. Un gasto ve las de gasto; un ingreso, primero las de ingreso y aparte «Es la devolución de un gasto de…». El servidor lo valida igual por todos los caminos.
- Atar tiene una sola zona en la hoja, «Atar con otro movimiento». Un ingreso atado entero toma la categoría del gasto y la sigue; al desatarlo vuelve a la suya. Un traspaso a mano ofrece la otra pata, y una propuesta pendiente se decide en la misma hoja. En el móvil, Revisión confirma de una vez los traspasos exactos y ata devoluciones.
- «Fuera del análisis» deja un movimiento sin contar como ingreso ni gasto, sin tocar el saldo. Se pone y se quita desde la hoja, y se ve atenuado y con su marca. En la web tiene filtro en Movimientos; en el móvil sale aparte en el detalle del mes.
- Las cuentas salen en el orden que se elija en Ajustes > Cuentas (Subir y Bajar, con teclado). Lo siguen Inicio, Patrimonio, los selectores, el móvil y el widget de saldos.

## Cómo verlo
1. En la web de casa, Ajustes > Cuentas: Subir y Bajar. Después, Inicio y Patrimonio.
2. En Movimientos, abre uno. Están las zonas Categoría (la lista), Atar con otro movimiento y Análisis.
3. En el móvil, con la app del 020 instalada: Inicio > Resto del gasto > un movimiento, y la pestaña Revisión.

Capturas (datos inventados): `web-selector-categoria.png`, `movil-hoja-atar.png`, `movil-revision.png`.

## Comprobado
- `check`: Test Files 253 passed (253) · Tests 3451 passed (3451) · ledger-engine al 100 %.
- `pnpm e2e`: 37 de 37 (dos fallaron por un error del disco al escribir la traza y pasaron al repetirlos). `bash infra/ci-docker-test.sh`: «todo bien». Tests del módulo nativo: en verde.
- Copia del libro real: la migración no pierde nada (mismas filas en todas las tablas). Saldos, patrimonio, meses y cuentas coinciden antes y después. Los dos ejemplos de quien usa la app, sobre la copia: la devolución atada queda con la categoría del gasto y el neto esperado, y desatada recupera la suya; el movimiento de paso, fuera del análisis, no cuenta como gasto del mes y el saldo y el neto no cambian. Todo coincide.
- Navegador, con la copia y con datos inventados: el selector con ratón y teclado, atar y desatar, excluir y volver a incluir, y reordenar cuentas visto en Inicio y Patrimonio. axe sin fallos en claro y oscuro.
- Emulador (`es.finanzas.mobile.dev`): la hoja con el selector, Atar y Análisis; el apartado de excluidos del mes; Revisión con «Confirmar la exacta» y «Es la devolución de un gasto».
- Desplegado con copia antes (local y Drive). `/health` responde con `schemaVersion` 23. En el servidor de verdad, saldos, neto, meses y orden de cuentas coinciden con los de antes del despliegue.
- Revisión: lista, sin bloqueantes. Arreglado:
  - El orden guardado se perdía, porque la API reordenaba por id. Visto al probar con la copia.
  - Un ingreso atado solo en parte no se podía categorizar. Ahora solo hereda si está atado entero.
  - Una regla podía categorizar un ingreso atado, y al desatarlo no volvía a la cola.
  - Fila de 0,00 en el detalle del mes con un ingreso atado entero.
  - El asistente podía proponer sobre lo atado o lo excluido.
  - Lo que vuelve a contar no se podía reclasificar con la inteligencia artificial.
  - El widget ordenaba por saldo y no por el orden elegido.

## Pendiente
- Del usuario: probar en la web de casa (ordenar cuentas, excluir lo que no es gasto de verdad, atar una devolución) e instalar la app del 020 en el móvil. Está en `ESTADO.md`.
- En el móvil real: la pasada de la app nueva al instalarla.
- Para más adelante:
  - En las hojas nativas del móvil, con el teclado abierto, el primer toque solo cierra el teclado. Ya pasaba antes del 020.
  - Los recibos siguen contando los movimientos excluidos, porque son flujo de caja. La exportación CSV los lista sin marca.
  - Una versión anterior de la API abre la base migrada, pero no ve las marcas: para volver atrás, la copia.
  - Escribir en el selector busca dentro de las palabras («rest» encuentra «Préstamos»).

## Decisiones tomadas por el camino
- La categoría heredada se calcula al leer, no se escribe. Así sigue al gasto y al desatar no hay nada que deshacer. Solo hereda un ingreso atado entero; lo que sobra de uno atado en parte es ingreso de verdad y lleva la suya.
- Las reglas no tocan un ingreso atado.
- La lista de categorías va dentro de la hoja, no en otra hoja encima.
- Los mensajes del servidor dicen «atar», como la interfaz. La nota que se guarda en el libro al atar no cambia.
- Los totales del día en Movimientos incluyen los excluidos, porque son el dinero que se movió.
- En el libro real, la devolución del ejemplo ya estaba atada: se probó desatando y volviendo a atar sobre la copia.

## Quién hizo qué
| Bloque | Quién | Modelo |
|---|---|---|
| 1 Datos y cifras | construcción | Opus |
| 2 Atar, una sola lógica | construcción | Opus |
| 3 Web | construcción | Opus |
| 4 Móvil | construcción | Opus |
| 5 Asistente y textos | rutinario | Sonnet |
| 6 Libro real y despliegue | construcción | Opus |
| Revisión | revisor | Opus |

Reparto por modelo (de `consumo.py`, últimos dos días, junto con el 019): Opus 74 %, Fable 8 %, subagentes Opus 7 %, Sonnet 6 %, Haiku 4 % · Uso semanal: 70 % → 78 %

## Para la casa
- En este Windows, compilar Android y pasar Vitest fallaron a ratos con «UNKNOWN: unknown error, open» (o «cannot open file» del NDK) en ficheros que existen. Repetir funcionó; parar los demonios de Gradle (`gradlew --stop`) ayudó.
- `export MSYS_NO_PATHCONV=1` en la misma orden que `pnpm` rompe pnpm, que busca corepack en `C:\c\Program Files\...`. Se exporta solo en las órdenes de `adb`, `docker` y `gh`.
