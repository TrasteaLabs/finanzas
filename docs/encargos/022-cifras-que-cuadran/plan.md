# 022 · Cifras que cuadran y se explican

Aprobado: 2026-12-22 · Uso semanal al empezar: 18 %

Primero de tres encargos que salen de una revisión completa de la app (2026-12-22): este, [023 · Encontrar las cosas](../023-encontrar-las-cosas/plan.md) y [024 · Pantallas más ligeras](../024-pantallas-mas-ligeras/plan.md). Van seguidos y en ese orden; cada uno se entrega por separado.

## Qué se quiere y por qué
Quien usa la app dice que hay «cifras que no entiendo». La revisión lo confirma con causas concretas: la misma magnitud se calcula de dos o tres formas según la pantalla, hay sumas a la vista que no cuadran, y casi ninguna cifra dice qué incluye ni de qué fechas es.

Cuando esto esté hecho, cada cifra grande significa lo mismo en la web, el móvil, los widgets y el asistente; lo que se ve sumado en pantalla, suma; y al tocar cualquier cifra grande se abre una hoja «De dónde sale esta cifra» con el periodo, qué incluye, qué no y la suma con sus partes.

## Qué no entra
- Cambiar el menú, mover Movimientos o crear pantallas nuevas (023).
- Quitar zonas o rediseñar pantallas (024). Aquí solo cambian cifras, sus textos y la hoja nueva.
- Cambiar qué cuenta como gasto para el techo y los avisos: su definición se queda, se explica.
- Editar o borrar un préstamo mal dado de alta, y renombrar un recibo (024).
- Los hallazgos marcados «sospecha» que al comprobarlos no se confirmen: van a la entrega como «no era».

## Cómo se hace
Los hallazgos vienen de leer el código; las líneas son las del commit `f098e76`. Quien construye confirma cada uno con un test que falle antes de arreglarlo.

**Regla general.** Una cifra se calcula en un solo sitio (el servidor o `packages/panel`) y los clientes la pintan. Los widgets y el MCP no recalculan.

### A. Gasto del mes
1. Las tres fichas no suman el total. Préstamos y Resto son lo cargado; Suscripciones es el coste mensual teórico, con las anuales prorrateadas (`apps/api/src/panel/spending.ts:138-196`). Arreglo: la ficha enseña lo cargado en el periodo y «cuestan X al mes» pasa a la línea de apoyo. Préstamos + Suscripciones + Resto = Gasto, con test.
2. La ficha Préstamos enseña cuotas pagadas y abre «Debo» (la deuda): `apps/web/src/screens/home/Gasto.tsx:13`, `apps/mobile/src/home/sections.ts:99`. Arreglo: abre el detalle del mes en Préstamos.
3. Una categoría en negativo por devoluciones se quita de la barra anual y la barra supera el gasto real (`packages/panel/src/spending.ts:177-179`).
4. En Movimientos, filtrar por un grupo deja fuera sus subcategorías (`apps/api/src/books/entries.ts:236` compara el id exacto; el mes suma los detalles en su grupo, `apps/api/src/panel/month-detail.ts:62`), y «Sin categoría» incluye traspasos sin categoría (línea 234). Arreglo: el grupo incluye sus detalles y «Sin categoría» excluye traspasos, para que la lista cuadre con el mes.
5. «Adónde fue el dinero» de un mes pasado enseña el mes actual: `Flujo` pide `viewing ?? undefined` (`apps/web/src/screens/home/Flujo.tsx:123`).
6. El detalle del mes lleva céntimos en el total y euros enteros en las categorías: mismo formato en los dos.

### B. Un periodo y una media
1. Con el mes de nómina activado, Inicio, detalle y techo van de cobro a cobro; el widget, Recibos y `get_results` del MCP usan el mes natural (`modules/finance-widgets/.../WidgetRefresher.kt:109-115`, `apps/api/src/bills/month.ts:369`, `apps/api/src/books/results.ts:112-115`). Arreglo: el widget y el MCP leen el periodo del panel. Recibos sigue en mes natural (un recibo es de un mes de calendario) y lo dice. Bajo cada cifra de gasto, «del X al Y».
2. La media tiene tres cálculos: «Lo normal» (hasta 3 meses anteriores con datos, `apps/api/src/panel/spending.ts:129-135`), la de categoría y la del widget (dividen siempre entre 3, `apps/api/src/books/dashboard.ts:36,160`, `Model.kt:72-86`) y la de la gráfica (hasta 12 meses, con el mes sin acabar, `packages/panel/src/spending.ts:192-193`). Arreglo: un cálculo en el servidor, meses enteros, dividido entre los que haya; la gráfica saca el mes en curso de su media.
3. «Lo normal» compara un mes a medias con meses enteros. Arreglo: el texto dice «en un mes entero» y, donde ya existe el cálculo «a estas alturas» (el aviso de ritmo), se usa ese.
4. «Gasto del año» son los últimos 12 meses: se titula así.
5. El techo, el aviso de ritmo y el resumen semanal excluyen préstamos, lo sin categoría y el fondo (`apps/api/src/books/dashboard.ts:209-227`) y solo dicen «gasto corriente» o «Llevas X este mes» (`apps/web/src/screens/Settings.tsx:414`, `packages/panel/src/alerts.ts:176,215`). Arreglo: «sin préstamos ni lo que falta por clasificar» en los tres.
6. El widget de gasto dice «% de la media» (`Summaries.kt:86`) y la app «Lo normal»: mismo nombre y misma cifra.

### C. Saldo, patrimonio e inversión
1. «X más que el <cierre anterior>» mezcla dos valoraciones: hoy cuenta el fondo a precio y el plan de ahorro a su valor, y el cierre los cuenta por lo aportado (`apps/api/src/panel/panel.ts:222-259`, `apps/api/src/panel/history.ts:49`, `apps/api/src/worth/net-worth.ts:185-200`). Una vivienda sin valor a esa fecha cuenta 0 y aparece entera como subida. Arreglo: valorar el cierre con el precio y el valor de su fecha; si no los hay, no se enseña la diferencia (se dice «sin dato del mes pasado»).
2. El último punto de la línea de 12 meses dice «Hoy» con el saldo contable y puede no coincidir con el Saldo total: mismo valor.
3. «Debo» es tu parte y cada tarjeta enseña la deuda entera (`apps/web/src/screens/Worth.tsx:83,273`, `apps/mobile/src/screens/WorthScreen.tsx:158,470`); la ficha dice «Lo que debes» con el total (`Loan.tsx:72-73`). Arreglo: tu parte en grande y «de X en total» debajo, en tarjeta y ficha.
4. La vivienda resta tu parte de la hipoteca al valor completo (`apps/api/src/worth/net-worth.ts:83-96`): con una casa a medias, «Ya es tuyo» y el neto salen inflados. Arreglo: la vivienda guarda «tu parte» (por defecto, la misma del préstamo al que va unida; 100 % si no hay), se pregunta en su página y se aplica al valor. Migración solo añadiendo.
5. El widget «Saldo de cuentas» suma saldos contables y no es el «Saldo total» (`Summaries.kt:36-41,144`): usa el total del panel y su nombre.
6. La página del fondo no dice cuánto vale ni cuánto se gana, aunque la respuesta lo trae (`apps/web/src/screens/Investment.tsx:102-137`, `packages/schema/src/fund.ts:74-76`; el texto «Ganas X» existe en `packages/panel/src/view.ts:459` y nadie lo pinta). Arreglo: «Vale X · has puesto Y · ganas Z (%)» con la fecha del precio, en web y móvil.
7. «Tengo +X − Debo −Y» lleva doble signo (`Worth.tsx:363`, `WorthScreen.tsx:115`): «Tengo X · Debo Y».
8. Sospecha: con el mes de nómina, la fecha de referencia del neto en Inicio puede no ser la del cálculo (`packages/panel/src/view.ts:630`).

### D. Recibos
1. La cifra grande no sigue a la pestaña, no incluye cuotas sin decirlo, y «N recibos» cuenta parados y los que no tocan (`apps/web/src/screens/Bills.tsx:157,228,232`, `apps/mobile/src/screens/bills/Listo.tsx:131`). El «al mes» de «Todo» sí incluye cuotas (`packages/panel/src/billtabs.ts:79-81`). Arreglo: cifra, barra y número salen de la pestaña elegida, con un cálculo común en `packages/panel`.
2. «Libre hasta la nómina» no dice que mira solo la cuenta donde se cobra (`apps/api/src/bills/month.ts:277-297`), «Recibos (5)» cuenta también cuotas y traspasos (`bills/FreeSheet.tsx:105`), y en el móvil sigue siendo el de hoy al mirar otro mes (`Listo.tsx:136-154`). Arreglo: nombra la cuenta, cuenta cada línea por separado y solo sale en el mes actual.
3. Un recibo pagado tiene un importe en la fila (lo pagado, `bills/Filas.tsx:36-38`) y otro en la hoja (lo previsto, `HojaRecibo.tsx:102`). Arreglo: lo pagado arriba y, si difiere, «esperaba X».
4. El resumen semanal dice «recibos y cuotas» pero las cuotas pagadas no entran porque no llevan fecha de pago (`apps/api/src/bills/month.ts:201,435`).

### E. «De dónde sale esta cifra» (función nueva)
Al tocar una cifra grande (o su «?» accesible por teclado) se abre una hoja con cuatro cosas: de qué fechas es, qué incluye, qué no incluye y la suma con sus partes, cada parte con su importe. Las partes que tengan pantalla llevan a ella.

- Cifras con hoja: Saldo total, Gasto del mes (y sus tres fichas), Lo normal, Patrimonio neto, Tengo, Debo, Ya es tuyo, valor y ganancia del fondo, Queda por pagar, Libre hasta la nómina (ya tiene la suya: se alinea), el techo.
- Los textos y la forma de los datos, en `packages/panel` (un módulo nuevo, por ejemplo `explica.ts`), los mismos para web y móvil. Las partes con importe las da el servidor en la misma respuesta que la cifra, no se recalculan en el cliente. La suma de las partes es la cifra, con test por cada una.
- Web: la `Hoja` de siempre. Móvil: `cristal/Hoja.tsx`, con las tintas calculadas dentro (ver Trampas de `CLAUDE.md`).
- La tabla «Qué es cada cifra» de abajo es la definición de partida.

| Cifra | Definición |
|---|---|
| Saldo total | Cuentas, fondo a precio y plan de ahorro a su valor; sin vivienda ni deudas; incluye lo «fuera del análisis» |
| Gasto del mes | Todo el gasto del periodo, con la cuota entera de los préstamos; las devoluciones atadas restan; no cuentan traspasos, pendientes ni «fuera del análisis»; lo sin categoría sí |
| Préstamos / Suscripciones / Resto | Cuotas cargadas / recibos de suscripción cargados / lo demás |
| Lo normal | Media de los meses enteros anteriores, hasta 3 |
| Techo | Gasto sin préstamos, sin lo que falta por clasificar y sin el fondo |
| Tengo / Debo / Neto | Saldo total más tu parte de la vivienda / tu parte de las deudas / la resta |
| Ya es tuyo | Tu parte de la vivienda menos tu parte de la hipoteca |
| Ganancia del fondo | Valor menos lo aportado, y su % sobre lo aportado; no es anual |
| Libre hasta la nómina | Saldo de la cuenta de la nómina menos recibos, cuotas y traspasos pendientes hasta el cobro |

### F. Textos y entradas de importe (rutinario)
- Un solo lector de importes: `parseMoney` (`apps/web/src/screens/LoanNew.tsx:24`) en Avisos (`Settings.tsx:87-90`, donde «7.500» guarda 7,50 €), Techo (`home/Techo.tsx:10-15`) e Inversión (`Investment.tsx:20-24`). El primero es un fallo: lleva test.
- La hora de sincronización del banco sale en UTC (`apps/web/src/screens/Bank.tsx:49,292,351`): hora de Madrid.
- Un nombre por cosa: «Sin categoría» (no «Sin clasificar»), «Préstamos» (no «Cuotas de préstamo»), «Pagado» (no «Pasado»).
- Sin jerga a la vista: «Contabilizado», «Conciliado», «Borrador» (`Entries.tsx:17-22`) pasan a «Confirmado», «Comprobado con el banco», «Sin confirmar»; «la otra pata» (`packages/panel/src/entrysheet.ts:214`) a «el otro movimiento»; «el libro» en la banda del banco (`Bank.tsx:93`) a «la app»; «Cuadro de amortización» a «Todas las cuotas»; «Pagado 15 %» del préstamo a «Devuelto el 15 %»; «12 % a revisión» a «necesitaron tu ayuda».
- «Nuevo este mes» de una categoría explica que no hubo gasto en los 3 meses anteriores.

## Bloques
Construcción: Opus, esfuerzo alto (fallos en código existente, una migración y muchos casos límite). Una sesión.

1. **Gasto del mes** · normal · apartado A, con sus tests.
2. **Un periodo y una media** · normal · apartado B, en servidor, widgets (Kotlin) y MCP.
3. **Saldo, patrimonio e inversión** · normal · apartado C, con la migración de «tu parte» de la vivienda.
4. **Recibos** · normal · apartado D.
5. **De dónde sale esta cifra** · normal · apartado E, en web y móvil.
6. **Textos y entradas de importe** · rutinario · apartado F; el patrón es `parseMoney` en `LoanNew.tsx` y los textos de `packages/panel`.

Al cerrar: `VERSION_APP` a 022, `DESIGN.md` con la hoja nueva y los nombres que cambian, `ESTADO.md`.

## Cómo se comprueba
- `pnpm check` y `pnpm ci:local` en verde.
- Tests nuevos: cada suma que se ve en pantalla (fichas = gasto, tarjetas = Debo, partes de la hoja = cifra, categorías = total del mes, lista filtrada = grupo del mes); periodo de nómina frente a mes natural en panel, widget y MCP; la media con 0, 1, 2 y 3 meses de historia; préstamo y vivienda compartidos al 50 %; categoría en negativo; «7.500» en cada campo de importe.
- Si cambia el generador de `fixtures/inventados/`, se reescriben y se recalculan las cifras de los tests que dependen de ellos, sin aflojarlos.
- Con datos reales, en local: sobre una copia del libro sacada del contenedor a la carpeta temporal de la sesión, comparar cada cifra grande antes y después y dar por buena cada diferencia con su causa. En la entrega, solo «coincide / no coincide / cambia por <causa>», sin importes.
- En el navegador (`node scripts/datos-inventados.mjs`, configuración `inventados` de `.claude/launch.json`): Inicio, mes actual y uno pasado, Patrimonio, fondo, Recibos por pestañas; abrir la hoja de cada cifra y comprobar la suma; teclado y lector.
- En el emulador (`es.finanzas.mobile.dev`, que hoy no está instalada: hay que compilarla): las mismas hojas, y los dos widgets frente a Inicio con el mes de nómina activado.

## Ayudas externas
Ninguna.

## Trampas
- Cifras del libro: el libro puede no tener todo el historial. La comparación con datos reales es parte del encargo, no un extra.
- Los datos reales no pasan a tests, docs ni commits; a los tests, solo inventados.
- Valorar un cierre pasado necesita precio y valor de esa fecha: si no existen, no se inventan.
- Las hojas nativas del móvil no se ven en los tests de react-native-web: se miran en el emulador.
- Etiquetas de más de ~14 caracteres en filas de dos columnas se cortan en el dispositivo («del X al Y», «de X en total»).
- Android no compila desde `.claude/worktrees/` ni con el sandbox: carpeta de ruta corta.
- Al cambiar nombres visibles, buscar tests y e2e que los fijan a mano.

## Del usuario
- Nada antes. Después de la entrega: desplegar en el servidor y una pasada en el móvil se le proponen como decisión en `ESTADO.md`.
