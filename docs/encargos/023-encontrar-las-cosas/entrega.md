# 023 · Entrega

2026-12-22 · en `main` (91bbd6f) · vuelta atrás: etiqueta `antes-023`

## Qué hace ahora
- **El mismo menú en la web y en el móvil**, que es Inicio, Movimientos, Recibos, Patrimonio y Ajustes. «Por decidir» (antes Revisión) está arriba de Movimientos, solo cuando hay algo, con su número en el menú.
- **El móvil tiene su lista de movimientos**, con buscador, filtros de cuenta, categoría, mes y tipo, y el total de lo filtrado.
- **De una cifra a sus movimientos.** Las categorías del mes, las cuentas y «Entraron» abren Movimientos ya filtrado, con la misma cifra arriba. Los filtros puestos se ven y se quitan con un toque.
- **Siempre hay vuelta.** «Atrás» vuelve a donde se estaba, y las cifras del móvil se ponen al día al volver a la app o al tirar hacia abajo. Los avisos y las bandas van directos a su sitio.
- **«Deshacer»** al poner una categoría, al aceptar una propuesta o un grupo entero y en «No es un recibo».

## Cómo verlo
1. En la web, pulsa una cuenta en Inicio, o una categoría en el detalle del mes. Se abre Movimientos con su cifra.
2. En el servidor de casa y en el móvil se verá cuando se desplieguen (está en `ESTADO.md`).

Capturas (datos inventados): `web-movimientos.png`, `movil-movimientos.png`, `movil-deshacer.png`.

## Comprobado
- `pnpm check`, sobre lo último: lint y tipos bien · Tests 3723 passed, 1 skipped · ramas 2023/2023.
- `pnpm e2e`, también sobre lo último: 37 de 37.
- **Navegador**, a 1280 px en claro y oscuro y a 390 px en oscuro: del recibo, la categoría y la cuenta a sus movimientos y vuelta, «Por decidir» con el teclado, «Deshacer» y la nómina. La cifra de una cuenta normal, de un plan de ahorro con valor y de una que espera su extracto coincide con la de Inicio. Impeccable `detect`: nada.
- **Emulador**: las cinco pestañas, «Atrás», buscador y filtros, la hoja de un movimiento con el teclado abierto, «Deshacer», refresco al volver y al tirar, sin servidor, claro y oscuro.
- **Revisión**, dos vueltas. La primera encontró 1 fallo bloqueante, 5 menores y una falta del plan; la segunda, ninguno bloqueante. Arreglado:
  - Al tocar una cuenta de inversión, Movimientos enseñaba lo apuntado y no lo que vale.
  - «Deshacer» fallaba si la regla de antes usaba una categoría ya archivada.
  - «Por decidir» del móvil no se refrescaba, y el número del menú no bajaba al corregir desde el mes.
  - Ajustes del móvil volvía a abrir Bancos solo.
  - Quedaban textos con el nombre «Revisión», y faltaban en el móvil los enlaces a importar y a categorías y reglas (ahora en «Más»).
  - Al refrescar «Por decidir», podía perderse lo que se decidía en ese momento (segunda vuelta).
- **Después de fusionar**, el `check` dio dos rojos sueltos. El de velocidad del panel era carga del PC: tarda 27 ms de media y el límite es 200. El otro era un parpadeo real en «Por decidir» de la web, donde al cambiar de mes el selector iba un instante por detrás de la lista. Está arreglado, y tres tests que lo tapaban ya simulan lo que manda el servidor.

## Pendiente
- Del usuario: desplegar y pasar la app al móvil. Está en `ESTADO.md`.
- En el móvil real (no se ha probado en el emulador): tocar una notificación y los widgets.
- Para más adelante:
  - Desplegar siempre el servidor antes que la app. Con un servidor anterior, Movimientos del móvil no enseña el total de lo filtrado.
  - Si entre una acción y su «Deshacer» entra un movimiento que la regla nueva categoriza, ese conserva la categoría. Es muy raro.
  - Textos que no concuerdan con el uno, como «1 movimientos más categorizados» y «1 grupos».
  - La ficha del plan de ahorro dice «a precio del fondo» en Inicio. Ya pasaba antes.
  - En la web a 390 px, «Usar la media…» se sale de lado y «El mes empieza» sale repetido. Encaja en el 024.

## Decisiones tomadas por el camino
- «Movimientos» sale de la portada de Ajustes. «Por decidir» es una línea que se despliega en la web y una pantalla encima de la lista en el móvil.
- Una propuesta del asistente sobre algo que ya está en la cola no cuenta dos veces.
- El total de lo filtrado lo calcula el servidor, y solo sale con algún filtro puesto.
- Suscripciones lleva a Movimientos si hay cobros este mes; si no, a Recibos. «Resto» y Préstamos siguen en el detalle del mes.
- En el móvil, el aviso de un recibo abre la pestaña Recibos; en la web, el propio recibo.
- «Deshacer» se guarda en la memoria del servidor, sin migración. Recuerda las 20 últimas acciones, cada una se deshace una vez y se olvidan al reiniciar. Si algo cambió después, lo dice y no deshace a medias.
- «Dejar sin categoría» y lo que propone el asistente no llevan «Deshacer».
- Los avisos con botón duran 8 segundos, porque con 4 no daba tiempo a tocarlos.

## Quién hizo qué
| Bloque | Quién | Modelo |
|---|---|---|
| 1 Menú nuevo y «Por decidir» | construcción | Opus |
| 2 Movimientos en el móvil | construcción | Opus |
| 3 Del número a sus movimientos | construcción | Opus |
| 4 Caminos y vueltas en el móvil | construcción | Opus |
| 5 Deshacer | construcción | Opus |
| 6 Enlaces y vueltas de la web | rutinario, con retoques de la construcción | Sonnet |
| Revisión, dos vueltas | revisor | Opus |

Reparto por modelo (de `consumo.py`): Opus 88 %, Opus (subagentes) 10 %, Sonnet (subagente) 3 % · Uso semanal: 24 % → 28 %
