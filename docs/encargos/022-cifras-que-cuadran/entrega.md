# 022 · Entrega

2026-12-22 · en `main` (306f4db) · vuelta atrás: etiqueta `antes-022`

## Qué hace ahora
- **Cada cifra se explica.** Al lado de cada cifra grande hay un «?». Abre «De dónde sale»: de qué fechas es, qué cuenta, qué no, y la suma con sus partes. Donde hay pantalla, la parte lleva a ella.
- **Lo que se ve sumado, suma.** Préstamos, Suscripciones y Resto dan el gasto del mes. Las tarjetas dan «Debo». La lista filtrada da lo mismo que el mes.
- **Una sola media y un solo mes.** «Lo normal» es la media de hasta 3 meses enteros, y es la misma en Inicio, el detalle, las categorías, el widget y el asistente. Con el mes de nómina activado, todos cuentan los mismos días.
- **Saldo y patrimonio se comparan con la misma vara.** El cierre anterior usa el precio y el valor de su fecha. Si faltan, dice «sin dato del mes pasado».
- **Tu parte.** La vivienda guarda qué parte es tuya, y los préstamos enseñan tu parte en grande.
- **Recibos.** La cifra sigue a la pestaña elegida. «Libre hasta la nómina» dice qué cuenta mira.

## Cómo verlo
1. En la web, abre Inicio y pulsa el «?» de «Gasto de…». Haz lo mismo en Patrimonio y Recibos.
2. Tu parte de la vivienda se pone en Patrimonio > Vivienda.
3. En el servidor de casa y en el móvil se verá cuando se desplieguen (está en `ESTADO.md`).

Capturas (datos inventados): `web-hoja-gasto.png`, `movil-inicio-oscuro.png`, `movil-hoja-tengo.png`.

## Comprobado
- `check`: lint y tipos bien · Tests 3640 passed (1222 + 1340 + 1078) · ramas 1860/1860. Pasado por partes. En la última pasada, con el PC sin memoria, murieron algunos procesos de tests; repetidas esas partes enteras, en verde.
- `pnpm e2e`: 37 de 37. En la última pasada uno agotó el tiempo y pasó al repetirlos todos. Kotlin: 61 de 61.
- **Copia del libro real**, en local y sin copiar nada al repo:
  - Libro actual: saldo, gasto, ingresos, neto, Tengo, Debo y libre coinciden. Cambia Suscripciones, que ahora es lo cobrado y antes lo que cuestan al mes. Cambia el último punto de la línea, que ahora es el saldo total.
  - Libro anterior, con todo el historial: lo mismo. Además cambian los cierres, porque el fondo va a precio y el plan de ahorro a su valor de entonces, y «libre», porque cuenta lo del mes pasado que aún no se ha cobrado.
- **Navegador**, a 390 y 1280 px, en claro y oscuro: todas las hojas suman, se abren y cierran con el teclado y el foco vuelve a su sitio. axe, sin fallos en las hojas. Impeccable `audit`: nada grave.
- **Emulador**: Inicio, detalle del mes, Patrimonio, Recibos, el techo y sus hojas; claro y oscuro. Los dos widgets dan las mismas cifras que Inicio con el mes de nómina.
- **Revisión**, dos vueltas. La primera encontró 2 fallos bloqueantes y 5 menores; la segunda, ninguno bloqueante. Arreglado:
  - «Libre hasta la nómina» olvidaba una cuota de fin de mes sin cobrar al llegar el día 1, y lo que vence mientras la nómina se retrasa.
  - «Lo normal» tomaba por entero un primer mes con pocos días. Ahora pide el 90 % de sus días.
  - Una cuenta dada de alta después del cierre, con dinero dentro, parecía una subida.
  - Con la nómina retrasada, pedir el mes siguiente contaba días dos veces.
  - Textos inexactos en «Lo normal», Suscripciones y las instrucciones del asistente.

## Pendiente
- Del usuario: desplegar y pasar la app al móvil. Está en `ESTADO.md`.
- En el móvil real: los widgets y las hojas, al instalar la app.
- Para más adelante:
  - En la web a 390 px, las pestañas de Recibos se salen de lado y en Patrimonio el icono pisa el nombre de la cuenta. Ya pasaba antes; encaja en el 024.
  - Las barras de la gráfica anual son más estrechas de lo que pide la accesibilidad. El selector de mes del detalle hace lo mismo.
  - Un recibo cobrado más de 7 días tarde, o con más de un 25 % de cambio, no se enlaza con su cargo y sigue como retrasado ese mes. Ya pasaba antes.
  - Con el mes de nómina, si un mes no tiene cobro propio, la media de 3 del asistente puede usar un mes menos que la de Inicio.
  - Si una cuenta empieza justo el día 1 con su saldo, ese cierre sale sin dato, aunque se podría calcular.
  - Avisos de seguridad: `vite` subió a la 8.3.8, que cerraba uno crítico. Quedan dos altos: `plist` 3.1.1 dentro de `xcode` (su parche es la 5.0.1, un salto mayor que no se fuerza) y `parse5` 8.1.0 dentro de `jsdom` (solo en los tests; lo cierra la 8.1.1). El resto son moderados.

## Decisiones tomadas por el camino
- Con el mes a medias, cada categoría dice «lo normal en un mes entero» en vez de comparar.
- Recibos sigue en mes natural y lo dice. El número de cada pestaña es lo que toca este mes.
- Un cierre sin precio de hasta 10 días antes no se compara. En la línea va «por lo aportado».
- Si se corrige a mano el saldo de un préstamo después de un cierre, el neto de ese cierre queda sin dato.
- Tu parte de la vivienda va en los ajustes, sin migración. Por defecto, la del préstamo al que va unida.
- La ficha Préstamos lleva al detalle del mes, o a Recibos si aún no se ha cobrado ninguna cuota.
- Suscripciones se explica por comercios, sin enlace, porque un comercio no tiene pantalla propia.
- Si un servidor de antes manda partes que no suman la cifra, la suma no se enseña.
- La sospecha C8 (la fecha del neto con el mes de nómina) era un fallo real y está arreglada.

## Quién hizo qué
| Bloque | Quién | Modelo |
|---|---|---|
| 1 Gasto del mes | construcción | Opus |
| 2 Un periodo y una media | construcción | Opus |
| 3 Saldo, patrimonio e inversión | construcción | Opus |
| 4 Recibos | construcción | Opus |
| 5 De dónde sale esta cifra | construcción | Opus |
| 6 Textos y entradas de importe | rutinario, con retoques de la construcción | Sonnet |
| Revisión, dos vueltas | revisor | Opus |

Reparto por modelo (de `consumo.py`): Opus 85 %, Opus (subagentes) 12 %, Sonnet (subagente) 3 % · Uso semanal: 18 % → 24 %

## Para la casa
- Gradle no ve los cambios en `packages/`: la app sale con los textos de antes y dice que ha compilado bien. Hay que forzar ese paso con `app:createBundleReleaseJsAndAssets --rerun`.
- Con varias sesiones compilando a la vez, el PC se queda sin memoria y da rojos falsos («Cannot find module», «UNKNOWN»). El `check` por partes, con menos procesos, sí pasa.
