# 024 · Entrega

2026-12-23 · en `main` (@@HASH@@) · vuelta atrás: etiqueta `antes-024`

## Qué hace ahora
- **Cada pantalla, con una cifra arriba y lo secundario en hojas**, en la web y en el móvil. Inicio son tres zonas, con las cuentas junto a su saldo, y la gráfica del año pasa al detalle del mes.
- **Patrimonio y sus fichas van en filas.** Las cuotas de un préstamo se abren aparte. En la web se puede **editar un préstamo** (nombre, texto que lo reconoce y día de cobro) y enseña antes cómo quedará.
- **Recibos es una sola lista**, con la agenda y los posibles recibos en hojas. Un recibo se puede **cambiar** en su propia hoja.
- **Movimientos agrupa por día sin cajas** y la hoja de cada uno abre plegada. «Por decidir» enseña cada grupo en una fila. Categorías es una lista limpia, con las reglas aparte y confirmación al fusionar o borrar.
- **Ajustes guarda al tocar.** El modo privado es un interruptor, añadir un banco va en una hoja, e Importar no deja enviar dos veces y dice qué hacer después («Ver los nuevos», «Decidir»).

## Cómo verlo
1. En la web, abre Inicio, Recibos y Patrimonio. En la ficha de un préstamo está «Editar».
2. En el servidor de casa y en el móvil se verá cuando se desplieguen (está en `ESTADO.md`).

Capturas (datos inventados): `web-inicio.png`, `web-recibos.png`, `movil-inicio.png`, `movil-recibos.png`.

## Comprobado
- `pnpm check`, sobre lo último: lint y tipos bien · Tests 3773 passed, 1 skipped · ramas 2042/2042.
- `pnpm e2e`: 37 de 38 en el pase completo. El que faltaba esperaba «1 nuevos», que ahora dice «1 nuevo»; corregido, pasa.
- **Navegador**, a 390, 1280, 1600 y 2560 px, claro y oscuro: todas las pantallas del encargo y sus hojas, también con un aviso delante. Impeccable `detect`: nada.
- **Emulador** de 360 dp, oscuro y claro: las cinco pestañas (ya cabe «Movimientos»), las hojas de un movimiento y de un recibo sin nada bajo la barra del sistema, cambiar un recibo a un nombre largo, decidir un grupo y su «Deshacer», el interruptor del modo privado, la ficha de un préstamo y los dos widgets. Tests nativos, bien.
- **Día de cobro con historial real** (copia local, ya borrada): en los tres préstamos y con nueve días distintos, la cuota, la deuda y los pagos coinciden antes y después.
- **Revisión**, dos vueltas. La primera encontró 1 fallo bloqueante, 1 importante y 4 menores; la segunda, 2 bloqueantes en el arreglo del primero y 2 menores. Arreglado:
  - Cambiar el día de cobro de un préstamo podía cambiar su cuota, o dar por pagada una cuota que no lo estaba. Ahora el sitio de un saldo puesto lo dicen los cargos del banco. Este último arreglo lleva tests, pero no una tercera revisión.
  - En el móvil se perdía una categoría elegida mientras se guardaba otra.
  - El aviso quedaba tapado dentro de una hoja, «Cambiar» un recibo no cerraba y «Reactivar» no decía nada si el recibo se paraba solo.

## Pendiente
- Del usuario: desplegar y pasar la app al móvil. Está en `ESTADO.md`.
- En el móvil real: tocar una notificación (no se ha probado en el emulador).
- Para más adelante:
  - Editar un préstamo es solo de la web; el móvil lo dice en la ficha. El fondo, en el móvil, sigue abriendo solo «De dónde sale».
  - El aviso de «Reactivar» y el bloqueo de la fila mientras se guarda no tienen test en el móvil.
  - Código que ya no se usa: `home/GroupDetail.tsx`, dos tarjetas de `home/Cards.tsx` y la ruta `/api/stats/review-rate`.

## Decisiones tomadas por el camino
- Al cambiar el día de cobro, un saldo puesto o una amortización puede mover su fecha unos días, para que ninguna cuota se descuente dos veces.
- Lo que se enseña antes de guardar un préstamo es el cambio de verdad, hecho y deshecho, así que siempre coincide.
- «Decidir» en Importar lleva el total de la cola, no solo lo recién llegado. «Ver los nuevos» filtra por cuenta solo si es una.
- En la barra del móvil, cada pestaña ocupa lo que pide su nombre. Con cinco iguales, «Movimientos» no cabía.
- Los bloques 3 a 5 se comprobaron juntos, por falta de memoria en el PC.

## Quién hizo qué
| Bloque | Quién | Modelo |
|---|---|---|
| 1 Repaso visual del móvil | construcción | Opus |
| 2 Inicio y el mes | construcción | Opus |
| 3 Patrimonio y fichas | construcción | Opus |
| 4 Recibos | construcción | Opus |
| 5 Movimientos, «Por decidir» y Categorías | construcción | Opus |
| 6 Ajustes, Bancos, Importar y entrada | rutinario, con retoques de la construcción | Sonnet |
| Revisión, dos vueltas | revisor | Opus |

Reparto por modelo (de `consumo.py`): Opus 83 %, Opus (subagentes) 12 %, Sonnet (subagente) 6 % · Uso semanal: 28 % → 33 %
