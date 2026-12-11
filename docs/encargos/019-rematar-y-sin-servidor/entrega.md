# 019 · Entrega

2026-12-11 · en `main` (e86c806; la parte A en d20e44f) · vuelta atrás: etiqueta `antes-019`

## Qué hace ahora
- Se puede dar de alta, cambiar y archivar una cuenta en Ajustes después del arranque. «Detectar por el fichero» y un Norma 43 de varias cuentas la encuentran por su IBAN o por sus últimos dígitos, y una cuenta que espera su primer extracto no suma 0 € al total.
- Si el servidor no contesta, la web y el móvil enseñan lo último que vieron, con una banda amarilla que dice de cuándo son los datos («Datos de hoy, 10:48»). Lo que escribe se apaga y dice por qué. Cuando vuelve el servidor, la banda se va sola.
- La web se instala como aplicación (manifiesto e iconos) y abre sin servidor gracias a un service worker que se renueva en cada despliegue.

## Cómo verlo
1. Web: ábrela, pasa por las pantallas, para el servidor y recarga. Sale la banda con la hora, y en Ajustes los botones de guardar están apagados. Arranca el servidor y pulsa «Reintentar», o espera 15 s.
2. Móvil: lo mismo, incluso cerrando la app del todo con el servidor parado y volviéndola a abrir.
3. Ajustes › Cuentas › «Añadir una cuenta», y después Importar con «Detectar por el fichero».

Capturas: `web-sin-servidor.jpg`, `web-375-oscuro-sin-servidor.jpg`, `movil-sin-servidor.jpg` (en esta carpeta).

## Comprobado
- `check`: «Tests 3379 passed (3379)», cobertura de los paquetes al 100 %. `pnpm e2e`: 37 passed, con el nuevo `sin-servidor.spec.ts`. `bash infra/ci-docker-test.sh`: «todo bien».
- Navegador, con datos inventados: todas las pantallas sin servidor, en claro y oscuro, a 1080 y 375 px, sin errores ni desbordes. Actualización real del service worker: la caché cambió de versión y la web nueva salió al primer recargar, también sin servidor. Alta de una cuenta en Ajustes e importación de su extracto por detección. Un servidor con manifiesto arranca con sus cifras.
- Emulador, con la app dev: banda junto al ojo con datos guardados en Inicio, Recibos y Revisión tras cerrar la app con el servidor parado. «No es un recibo» apagado. La banda se va sola al volver el servidor.
- Impeccable `audit` de la banda y de Cuentas: nada grave. Se arregló el foco al abrir la hoja de una cuenta.
- Revisión, en dos vueltas (la segunda, «listo»). Se arregló:
  - las lecturas de la web no tenían tope: con el PC dormido se quedaban colgadas. Ahora cortan a los 15 s, como el móvil, también si el cuerpo se queda a medias;
  - un 502 del propio servidor (fallo del banco) se tomaba por «sin conexión». Ahora sale su motivo;
  - el service worker podía guardar la vuelta del banco como portada;
  - una lectura que acababa tras «Salir» o tras cambiar la conexión podía quedar guardada;
  - «Deshacer» seguía activo sin servidor;
  - la caja se pasaba a texto en cada respuesta;
  - una fecha del nombre del fichero podía tomarse por los últimos dígitos de una cuenta.

## Pendiente
- Del usuario: probarlo con el servidor de verdad apagado (abajo, en `ESTADO.md`).
- En el móvil real (el emulador no lo ve): la banda con Tailscale de por medio y el PC dormido. Los últimos arreglos de la revisión (Reintentar destacado, «Deshacer» apagado y caja de la conexión en curso) no se han mirado en el emulador. Son cambios pequeños con tests.
- Para más adelante:
  - en Inicio, un 404 o un error del servidor sale con el título «El servidor de casa no contesta» aunque el servidor contestó (es anterior al 019);
  - «Detectar por el fichero», cuando el nombre no trae IBAN, da el extracto a la única cuenta que admite ese formato, aunque sea de otra cuenta del mismo banco aún sin dar de alta (es anterior al 019);
  - tras «Archivar» una cuenta, el foco del teclado vuelve al principio de la página;
  - un botón apagado sin servidor explica el motivo solo en su `title`; la banda lo dice para toda la pantalla.

## Decisiones tomadas por el camino
- La caja vive en `packages/panel`, pura. Lleva una huella del servidor y el token (nunca el token), tiene un tope de 2 MB y tira primero lo más viejo. Solo se sirve si falta la conexión o hay un 502/503/504 sin el `{ error }` de la API; con un 401 o un error del servidor, nunca.
- Las lecturas tienen tope; lo que escribe no lo tiene, porque una importación puede tardar.
- El service worker se escribió a mano, sin librería. Pide las páginas a la red primero, con 5 s de espera, y los ficheros con huella a la caché. Nunca toca `/api` ni `/health`. Su versión sale de la lista de ficheros, de `index.html` y de su propio código.
- Los últimos dígitos solo valen si un número suelto del nombre es exactamente esos dígitos, o si un número de 10 cifras o más acaba en ellos.
- «Ver la diferencia» y «Comparar con el cuadro» (cálculos por POST) siguen activos sin servidor. Al pulsarlos dicen «se podrá cuando vuelva».
- Modern Web Guidance no tiene guía de service worker, y la de instalar una web estaba restringida. Se usó el manifiesto estándar.

## Quién hizo qué
| Bloque | Quién | Modelo |
|---|---|---|
| 1 Cuentas e importación | construcción | Opus |
| 2 Arranque | construcción | Opus |
| 3 Flecos de pantalla | rutinario | Sonnet |
| 4 Dependencias | rutinario | Sonnet |
| 5 Caja de respuestas | construcción | Opus |
| 6 Móvil | construcción | Opus |
| 7 Web | construcción; barrido de botones, rutinario | Opus, Sonnet |
| 8 Textos | rutinario | Sonnet |
| Revisión (dos vueltas) | revisor | Opus |

Reparto por modelo (de `consumo.py`, últimos 2 días, con el plan y el final del 018): Opus 71 %, sub-Opus 9 %, Fable 8 %, sub-Sonnet 7 %, sub-Haiku 3 %, sub-Fable 1 % · Uso semanal: 51 % → 60 %

## Para la casa
- Un e2e que para su propio servidor deja errores de carga distintos según la carga del PC. Hay que esperar a que la pantalla esté entera antes de pararlo y buscar los botones dentro de la banda.
