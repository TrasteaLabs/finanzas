# 018 · Entrega

2026-12-10 · en `main` (`fae8ab0`) · vuelta atrás: etiqueta `antes-018` (local)

## Qué hace ahora
- La primera vez que se abre la web con un servidor sin cuentas sale un asistente de tres pasos. Primero se elige cómo empezar, **de cero** (saldo de cada cuenta al terminar un día ya pasado, y se cuenta desde el siguiente) o **con el historial** (el saldo de inicio sale del primer extracto). Después se dan de alta las cuentas y por último se conecta el banco o se sube un extracto, o se deja para luego.
- El servidor arranca sin manifiesto. Las cuentas viven en la base de datos, y quien ya tenía manifiesto sigue igual, con sus cuentas sumadas a las nuevas.
- Al importar, lo anterior al inicio no se trae y se dice en una frase llana, sin aviso de error.
- El móvil sin cuentas dice que se empieza en la web.
- `pnpm run libro-nuevo` crea una base vacía con las categorías, las reglas y los ajustes de la anterior, que no se toca.

## Cómo verlo
1. Con un servidor de prueba vacío (`FINANZAS_MANIFEST=none` y una base nueva), abre la web y entra con su token. Sale el asistente.
2. Para quien ya usa la app: copia de seguridad, `pnpm run libro-nuevo --cambiar` con el servidor parado (en Docker, lo que dice `docs/setup.md`, «Empezar de cero con un libro nuevo»), y abre la web.

Capturas: `cuentas-de-cero-claro.jpg`, `cuentas-historial-oscuro.jpg`, `movil-sin-cuentas.jpg` (en esta carpeta).

## Comprobado
- `check`: `Test Files  240 passed (240)` · `Tests  3298 passed (3298)`. Dos tests lentos de antes, el de H15 y el de `reclassify`, fallaron una vez por carga y pasaron al repetir.
- `pnpm ci:local`: 3297 tests y 36 e2e en verde (los e2e arrancan servidores con manifiesto, así que lo de antes enseña las mismas cifras). `bash infra/ci-docker-test.sh`: «Prueba de Docker: todo bien». El `dist/libro-nuevo.js` empaquetado, probado contra una base en marcha.
- Navegador, contra servidores vacíos con datos inventados:
  - De cero, con corte el 30 de septiembre, dos cuentas de BBVA y sus extractos, que empiezan en 2025. Solo entra lo posterior (62 y 2 movimientos, 772 y 57 dejados fuera), y los saldos coinciden con el último del extracto.
  - Con el historial, una cuenta de BBVA y efectivo. El saldo de inicio sale del primer movimiento, y el final coincide con el del extracto.
  - Claro y oscuro, a 1024 y a 375 px sin desborde, consola sin errores.
- Emulador, con la app dev contra un servidor vacío. Enseña el vacío nuevo («Aún no hay ninguna cuenta»), y tras el arranque, el panel.
- Inversión tras empezar de cero, en el servidor de prueba. El fondo empieza sin participaciones y lo aportado solo cuenta lo posterior. Con «Mis participaciones» (ya existía) se ponen las reales y lo invertido, y Patrimonio cuadra. El asistente lo avisa.
- Préstamo dado de alta tras empezar de cero: solo en tests (su alta no cambia en este encargo). El formulario lista ya las cuentas nuevas como cuenta de cargo.
- Impeccable `audit` del asistente. Lo único grave era el foco al cambiar de paso, que se perdía, y está arreglado (va al título del paso, con test). Lo demás está bien: tokens, oscuro, 375 px, etiquetas y títulos.
- Revisión: dos fallos bloqueantes, arreglados.
  - Con el historial, MyInvestor, PIAS y Norma 43 empezaban en 0 € sin arreglo posible, porque sus extractos no traen saldo. Ahora piden saldo y fecha. Solo la cuenta de BBVA saca el inicio del extracto.
  - `libro-nuevo` con el manifiesto aún en su sitio no abría el asistente y traía sus cuentas. La orden y la guía dicen ahora que se renombre antes de arrancar.
  - Segunda vuelta: quedaba una cuenta de BBVA cuyo primer extracto es un Norma 43, que sin saldos la dejaba en 0. Ahora su saldo de inicio se corrige con «Cambiar» mientras dura el arranque. El aviso del manifiesto va antes de las órdenes en la guía.
  - También arreglado: renombrar una cuenta con su primer extracto daba error. Y el asistente dice que se suba primero el extracto más antiguo.

## Pendiente
- Del usuario: decidir la fecha de corte, tener a mano el saldo de cada cuenta a ese día y pasar su servidor al libro nuevo. Va en `ESTADO.md`.
- En el móvil real (el emulador no lo ve): nada.
- Para más adelante:
  - Dar de alta una cuenta después de terminar el arranque. Hoy solo se puede dentro del asistente, o con manifiesto.
  - El vacío nuevo, visto en la web, ofrece «Abrir la web» estando ya en ella. Solo se ve si falla `/api/setup` con un servidor sin cuentas.
  - De la revisión, sin bloquear:
    - Cambiar la fecha de corte a mitad del arranque deja el saldo escrito para la fecha anterior.
    - «Detectar por el fichero» y un Norma 43 de varias cuentas no encuentran las cuentas dadas de alta en la web, que no tienen nombres de fichero ni referencia. Hay que elegir la cuenta.
    - Una cuenta que espera su primer extracto sale con 0 € en el panel.
    - Un id de la web puede coincidir con el de una cuenta del manifiesto aún sin importar.
    - Con una fecha de corte de hace más de 90 días y solo el banco, queda un hueco.
    - Las reglas limitadas a una cuenta antigua se copian, pero no vuelven a aplicarse.
    - En Docker, tras renombrar el manifiesto, la importación por consola (`dist/cli.js`) sigue buscándolo. Hay que añadir `--manifest none`, o que la orden haga lo mismo que el arranque.
    - Si se cambia de «de cero» a «con historial» a mitad del arranque, renombrar una cuenta que ya tiene movimientos da error. Es poco probable.

## Decisiones tomadas por el camino
- Las cuentas viven en la base. El manifiesto se suma, no se sustituye, y los ids fijos (`bbva-pias`, `myinvestor-cuenta`, `efectivo`) salen de plantillas en datos.
- La fecha de corte tiene que ser un día ya terminado (anterior a hoy).
- El saldo de inicio se puede corregir mientras dura el arranque o la cuenta no tiene movimientos. Quitar una cuenta, solo durante el arranque y sin movimientos.
- Con el historial, el banco no sincroniza una cuenta hasta su primer extracto, porque sin él no hay saldo de inicio.
- Lo anterior al inicio se cuenta en una frase llana, no como aviso.
- `libro-nuevo` trae también las reglas de traspasos y el perfil escrito del asistente, y vuelve a dejar el arranque sin hacer. No trae la cuenta común de los ajustes, porque su cuenta aún no existe.
- `--cambiar` renombra la base anterior en vez de copiarla, y no hace nada si tiene cambios a medio guardar.

## Quién hizo qué
| Bloque | Quién | Modelo |
|---|---|---|
| 1 Cuentas en el servidor | construcción | Opus |
| 2 Frontera de fechas | construcción | Opus |
| 3 Asistente en la web | construcción | Opus |
| 4 Móvil sin cuentas | rutinario | Sonnet |
| 5 Libro nuevo | construcción | Opus |
| 6 Guía | rutinario | Sonnet |
| Revisión | revisor | Opus |

Reparto por modelo (de `consumo.py`): Opus 77 %, Fable 7 %, Sonnet 5 % (rutinarios), Haiku 5 %, Opus en subagentes 5 % (revisor) · Uso semanal: 35 % → 40 %
