# Estado del proyecto

Actualizado: 2026-12-11 (020 entregado).

## Encargo en curso
020-movimientos-coherentes · fase: entregado · [entrega](docs/encargos/020-movimientos-coherentes/entrega.md).
Después va el 021-bancos-vivienda-ajustes, con el [plan](docs/encargos/021-bancos-vivienda-ajustes/plan.md) ya escrito y sin aprobar: se lanza cuando quien usa la app haya probado el 020.
Los encargos anteriores al 018 no son públicos.

## Qué hay hecho
- Servidor (Docker, SQLite) con la web para el PC y la app de Android con dos widgets. Entrada por extractos (BBVA, MyInvestor, Norma 43) y por Enable Banking (BBVA). Revisión con reglas y la inteligencia artificial de respaldo, recibos y avisos, préstamos, patrimonio e inversión, objetivos, y el asistente por MCP.
- Diseño: Cristal 1.6 sobre el rediseño 013 (menú de 5, una cifra arriba, hasta tres zonas), descrito en `DESIGN.md`.
- Empezar (018): asistente de primera vez en la web, de cero (saldos a una fecha de corte) o con el historial; cuentas dadas de alta desde la web, manifiesto opcional; `pnpm run libro-nuevo` para empezar de nuevo conservando categorías, reglas y ajustes.
- Rematar y sin servidor (019): cuentas en Ajustes después del arranque, detectadas al importar por IBAN o últimos dígitos. Sin servidor, la web (instalable, con service worker) y el móvil enseñan lo último con una banda que dice de cuándo es, y apagan lo que escribe.
- Movimientos coherentes (020): la categoría se elige en una lista de dos niveles; un ingreso puede ser la devolución de un gasto y, atado entero, toma su categoría. Atar tiene una sola zona en la hoja (devolución o traspaso con su pareja). «Fuera del análisis» por movimiento. Las cuentas salen en el orden que se elige en Ajustes > Cuentas, también en el móvil y el widget.
- Instalación para cualquiera en `docs/setup.md`; datos de prueba inventados en `fixtures/inventados/`.

## Del usuario
- [pc] En la web de casa, ordena tus cuentas en Ajustes > Cuentas, deja fuera del análisis lo que no es gasto de verdad y ata una devolución. ¿Sale como esperabas? · Sí / No · recomiendo Sí · 020 · 2026-12-11
- [oppo] La app del 020 ya está en el móvil. Abre un movimiento y mira la lista de categorías, «Atar con otro movimiento» y «Análisis». ¿Sale como en la web? · Sí / No · recomiendo Sí · 020 · 2026-12-11
- [oppo] La app nueva ya está en el móvil. Enciende Tailscale y ábrela para que cargue cada pantalla. Después apaga el servidor y abre la web y la app: ¿sale lo último con la banda amarilla y su hora? · Sí / No · recomiendo Sí · 019 · 2026-12-11
- [pc] El servidor ya está en el libro nuevo, vacío y con las reglas de antes. Abre la web y sigue el asistente, que pide elegir «de cero», la fecha de corte, el saldo de cada cuenta a ese día y conectar el banco. Después, da de alta otra vez préstamos, participaciones del fondo y recibos · 018 · 2026-12-10
- [sofá] ¿Te vale el README público de Finanzas, escrito en primera persona como los de Trastea Labs? · Sí / Verlo · recomiendo Verlo · 017 · 2026-12-10
- [pc] Acepta por grupos en Revisión las propuestas de la inteligencia artificial · 014 · 2026-11-19
- [oppo] Abre en el móvil la app del 015 con Tailscale encendido y prueba la hoja de un movimiento. Ojo, que escribe en el libro real · 015 · 2026-11-26
- [fuera] Para cerrar la prueba de Enable Banking, baja el extracto de la cuenta personal y renueva el permiso del banco desde el móvil · 4g · 2026-11-18
- [pc] Activa en Docker Desktop «Start Docker Desktop when you sign in», que hoy no arranca solo y deja el servidor apagado · 4g · 2026-11-26
- [pc] A fin de diciembre, mira que los recibos de enero pasan solos a pagados y que el ingreso fijo cae el último día hábil · 007 · 2026-11-16
- [pc] Hacia el 31 de enero, revisa en la web el tipo de los préstamos de tipo revisable · 006 · 2026-11-15

## Pendiente
- Encargo por hacer: llevar los gastos compartidos con otra persona (una cuenta a medias). Se lanza con «quiero…». El asistente dentro de la app, descartado: sigue solo en el chat de Claude.
- Enable Banking: la prueba de 14 días sincronizando sola se dio por buena el 2026-12-06; para cerrarla, el extracto con 0 nuevos y la renovación del permiso.
- Para más adelante (020): en las hojas nativas del móvil, con el teclado abierto, el primer toque solo lo cierra; los recibos y la exportación siguen contando lo que está fuera del análisis. Detalle en su entrega.
- Para más adelante (019): en Inicio, un error del servidor sale como «El servidor de casa no contesta»; la detección por formato puede dar el extracto de una cuenta sin alta a la única del mismo banco; foco tras «Archivar» una cuenta. Detalle en su entrega.
- Avisos de seguridad en dependencias (019): Expo pasó a 58.1, que ya no trae `glob` (sobra su override). Quedan 5 moderados que ninguna versión menor cierra: `minimatch` 10 dentro de `@expo/fingerprint` (herramienta de Expo, solo corre en el PC al compilar; su última versión sigue en la 10) y `css-what` 6 dentro de `react-native-svg` (que solo lee los SVG de la propia app; su última 15.x sigue con `css-select` 5). Se cierran cuando esas dependencias suban.
- Para más adelante: tests Kotlin del módulo nativo; regla `framestats` en `scripts/medidas-gfxinfo.ts`.

## Decisiones que siguen vigentes
- Las reglas que no se tocan están en `CLAUDE.md` («No se toca»).
- Préstamos: la ficha enseña lo ya cargado en el mes (está dentro del gasto), no lo previsto, así que no puede superar el total. Una cuota cobrada unos días tarde cuenta en el mes en que sale el dinero.
- La inteligencia artificial puede ir sin tope de gasto: `AI_MONTHLY_BUDGET_EUR` es opcional y sin ella no hay límite. El gasto del mes se ve en la tabla `ai_usage`.
- Sin CI en GitHub: `pnpm check` (y `pnpm ci:local` si se toca la web) en local.
- Servidor: copia antes de desplegar; compose desde la raíz del repo. Docker no arranca solo al encender el PC: abrirlo y comprobar `/health`.
