# Estado del proyecto

Actualizado: 2026-12-14 (021 entregado y desplegado).

## Encargo en curso
021-bancos-vivienda-ajustes · fase: entregado · [plan](docs/encargos/021-bancos-vivienda-ajustes/plan.md) · [entrega](docs/encargos/021-bancos-vivienda-ajustes/entrega.md).
Desplegado en el servidor de casa el 2026-12-14, con copia antes. La app del móvil aún es la del 020.
Los encargos anteriores al 018 no son públicos.

## Qué hay hecho
- Servidor (Docker, SQLite) con la web para el PC y la app de Android con dos widgets. Entrada por extractos (BBVA, MyInvestor, Norma 43) y por Enable Banking (BBVA). Revisión con reglas y la inteligencia artificial de respaldo, recibos y avisos, préstamos, patrimonio e inversión, objetivos, y el asistente por MCP.
- Diseño: Cristal 1.6 sobre el rediseño 013 (menú de 5, una cifra arriba, hasta tres zonas), descrito en `DESIGN.md`.
- Empezar (018): asistente de primera vez en la web, de cero (saldos a una fecha de corte) o con el historial; cuentas dadas de alta desde la web, manifiesto opcional; `pnpm run libro-nuevo` para empezar de nuevo conservando categorías, reglas y ajustes.
- Rematar y sin servidor (019): cuentas en Ajustes después del arranque, detectadas al importar por IBAN o últimos dígitos. Sin servidor, la web (instalable, con service worker) y el móvil enseñan lo último con una banda que dice de cuándo es, y apagan lo que escribe.
- Movimientos coherentes (020): la categoría se elige en una lista de dos niveles; un ingreso puede ser la devolución de un gasto y, atado entero, toma su categoría. Atar tiene una sola zona en la hoja (devolución o traspaso con su pareja). «Fuera del análisis» por movimiento. Las cuentas salen en el orden que se elige en Ajustes > Cuentas, también en el móvil y el widget.
- Bancos, vivienda y Ajustes (021): cualquier banco de la lista de Enable Banking, dos del mismo banco y cuentas sin pareja que se asocian a mano; la vivienda puede actualizarse sola cada trimestre con el índice del INE de su comunidad; Ajustes es una portada en tres grupos con una página por entrada.
- Instalación para cualquiera en `docs/setup.md`; datos de prueba inventados en `fixtures/inventados/`.

## Del usuario
- [pc] En Patrimonio > Vivienda, enciende «Actualizar sola» con el valor de partida (compra o tasación), su fecha y tu comunidad. ¿La cifra que sale te cuadra? · Sí / No · recomiendo Sí · 021 · 2026-12-14
- [pc] En Ajustes > Bancos > «Añadir un banco» ya sale la lista entera de Enable Banking (MyInvestor no está en ella y sigue por extracto). ¿Conectas alguno más? · Solo los míos / También el de otra persona / Ninguno · recomiendo Solo los míos · 021 · 2026-12-14
- [fuera] Para el banco de otra persona de la casa, Enable Banking pide un contrato; ¿lo pides? · Pedirlo / No por ahora · recomiendo No por ahora · 021 · 2026-12-14
- [oppo] La app del 021 está compilada en `dist/finanzas-021.apk` (fuera de git), con la misma firma que la del 020. ¿La instalo en el móvil? Hasta entonces, la del 020 falla en Bancos si asocias una cuenta sin IBAN · Sí / Más tarde · recomiendo Sí · 021 · 2026-12-14
- [pc] A fin de diciembre, mira que los recibos de enero pasan solos a pagados y que el ingreso fijo cae el último día hábil · 007 · 2026-11-16

## Pendiente
- Encargo por hacer: llevar los gastos compartidos con otra persona (una cuenta a medias). Se lanza con «quiero…». El asistente dentro de la app, descartado: sigue solo en el chat de Claude.
- Enable Banking: la prueba de 14 días sincronizando sola se dio por buena el 2026-12-06; para cerrarla, el extracto con 0 nuevos y la renovación del permiso.
- Para más adelante (021): el aviso «Conectar el banco» del móvil lleva a la portada de Ajustes y no directo a Bancos; una cuenta asociada sin IBAN no enseña el nombre que le da el banco. Detalle en su entrega.
- Para más adelante (020): en las hojas nativas del móvil, con el teclado abierto, el primer toque solo lo cierra; los recibos y la exportación siguen contando lo que está fuera del análisis. Detalle en su entrega.
- Para más adelante (019): en Inicio, un error del servidor sale como «El servidor de casa no contesta»; la detección por formato puede dar el extracto de una cuenta sin alta a la única del mismo banco; foco tras «Archivar» una cuenta. Detalle en su entrega.
- Avisos de seguridad en dependencias (019): Expo pasó a 58.1, que ya no trae `glob` (sobra su override). Quedan 5 moderados que ninguna versión menor cierra: `minimatch` 10 dentro de `@expo/fingerprint` (herramienta de Expo, solo corre en el PC al compilar; su última versión sigue en la 10) y `css-what` 6 dentro de `react-native-svg` (que solo lee los SVG de la propia app; su última 15.x sigue con `css-select` 5). Se cierran cuando esas dependencias suban.
- Para más adelante: tests Kotlin del módulo nativo; regla `framestats` en `scripts/medidas-gfxinfo.ts`.

## Decisiones que siguen vigentes
- Las reglas que no se tocan están en `CLAUDE.md` («No se toca»).
- Préstamos: la ficha enseña lo ya cargado en el mes (está dentro del gasto), no lo previsto, así que no puede superar el total. Una cuota cobrada unos días tarde cuenta en el mes en que sale el dinero.
- La inteligencia artificial puede ir sin tope de gasto: `AI_MONTHLY_BUDGET_EUR` es opcional y sin ella no hay límite. El gasto del mes se ve en la tabla `ai_usage`.
- Sin CI en GitHub: `pnpm check` (y `pnpm ci:local` si se toca la web) en local.
- Vivienda: el índice del INE es el de la tabla 80270 (base nueva); la anterior, 25171, se quedó en 2025T4.
- Servidor: copia antes de desplegar; compose desde la raíz del repo. Docker no arranca solo al encender el PC: abrirlo y comprobar `/health`.
