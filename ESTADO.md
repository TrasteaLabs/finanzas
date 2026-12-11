# Estado del proyecto

Actualizado: 2026-12-11 (019 en construcción).

## Encargo en curso
019-rematar-y-sin-servidor · fase: construcción (bloque 3 de 8) · [plan](docs/encargos/019-rematar-y-sin-servidor/plan.md).
Último entregado: 018-empezar-de-cero · [entrega](docs/encargos/018-empezar-de-cero/entrega.md).
Los encargos anteriores al 018 no son públicos.

## Qué hay hecho
- Servidor (Docker, SQLite) con la web para el PC y la app de Android con dos widgets. Entrada por extractos (BBVA, MyInvestor, Norma 43) y por Enable Banking (BBVA). Revisión con reglas y la inteligencia artificial de respaldo, recibos y avisos, préstamos, patrimonio e inversión, objetivos, y el asistente por MCP.
- Diseño: Cristal 1.6 sobre el rediseño 013 (menú de 5, una cifra arriba, hasta tres zonas), descrito en `DESIGN.md`.
- Empezar (018): asistente de primera vez en la web, de cero (saldos a una fecha de corte) o con el historial; cuentas dadas de alta desde la web, manifiesto opcional; `pnpm run libro-nuevo` para empezar de nuevo conservando categorías, reglas y ajustes.
- Instalación para cualquiera en `docs/setup.md`; datos de prueba inventados en `fixtures/inventados/`.

## Del usuario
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
- Para más adelante (014): Revisión a 1080 px y Flujo muy ancho en pantallas grandes; número de «Suscripciones» con las paradas; test H15 lento con carga. Del 015: barra superior en claro con el ojo poco visible; «Todavía no tienes recibos» con cuotas de préstamo.
- Para más adelante (018): dar de alta una cuenta después del arranque; «Detectar por el fichero» y Norma 43 de varias cuentas con cuentas de la web; cambiar la fecha de corte a mitad del arranque; `--manifest none` en la importación por consola en Docker. Lista completa en su entrega.
- Avisos de seguridad en dependencias (2026-12-10): cerrados la crítica, las altas y las bajas con `pnpm.overrides` en el `package.json` raíz (`cross-spawn`, `ws`, `node-forge`, `terser`, `glob` 13). Quedan 7 moderados, todos en la app móvil y sus herramientas, que piden un salto mayor de una dependencia interna: `glob` 14 y `minimatch` 11 (herramientas de Expo, solo corren en el PC al compilar) y `css-what` 8 (dentro de `react-native-svg`, que solo lee SVG de la propia app). Se cierran al subir Expo y `react-native-svg` a una versión que ya los traiga; al hacerlo, quitar los overrides que sobren.
- Para más adelante: tests Kotlin del módulo nativo; regla `framestats` en `scripts/medidas-gfxinfo.ts`.

## Decisiones que siguen vigentes
- Las reglas que no se tocan están en `CLAUDE.md` («No se toca»).
- Préstamos: la ficha enseña lo ya cargado en el mes (está dentro del gasto), no lo previsto, así que no puede superar el total. Una cuota cobrada unos días tarde cuenta en el mes en que sale el dinero.
- La inteligencia artificial puede ir sin tope de gasto: `AI_MONTHLY_BUDGET_EUR` es opcional y sin ella no hay límite. El gasto del mes se ve en la tabla `ai_usage`.
- Sin CI en GitHub: `pnpm check` (y `pnpm ci:local` si se toca la web) en local.
- Servidor: copia antes de desplegar; compose desde la raíz del repo. Docker no arranca solo al encender el PC: abrirlo y comprobar `/health`.
