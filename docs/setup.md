# Instalar Finanzas

Finanzas es un servidor que corre en tu PC (o en un mini PC, o en una Raspberry), una web para verlo en el ordenador y una app de Android. Todo es tuyo: tus datos se quedan en tu servidor, en un fichero de SQLite.

Esta guía va de menos a más. Con el primer apartado ya ves la app funcionando, con datos inventados. El resto es para usarla de verdad.

## Lo que hace falta

| Qué | Para qué |
|---|---|
| **Git** | bajar el código |
| **Node 22** (22.13 o más) y **pnpm 10** (`corepack enable`) | compilar y probar |
| **Docker** (Docker Desktop en Windows y macOS) | el servidor de verdad |
| **Tailscale** (opcional) | ver la app desde el móvil o desde fuera de casa sin abrir nada a internet |
| **Android Studio** y **JDK 17** (opcional) | compilar la app de Android |

## 1. Probarla con datos inventados

Sin Docker ni cuentas de nada. Arranca un servidor de prueba con una casa que no existe: una cuenta, doce meses de movimientos, una hipoteca, recibos y un objetivo.

```powershell
git clone https://github.com/TrasteaLabs/finanzas.git
cd finanzas
pnpm install
pnpm --filter @finanzas/api build
pnpm --filter @finanzas/web build
node scripts/datos-inventados.mjs
```

Abre http://127.0.0.1:18900 y pega el token que sale en la consola. Para pararlo, Ctrl+C: la base de prueba se borra sola.

## 2. Tu servidor

### Preparar la configuración

1. En la carpeta del repo, copia `.env.example` a `.env` y pon en `FINANZAS_TOKEN` una contraseña larga y aleatoria (al menos 32 caracteres). Es lo que te pedirá la web. Para generarla:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   El `.env` no se sube nunca a Git (está en `.gitignore`).
2. Crea la carpeta de configuración, fuera del repo: `.finanzas` en tu carpeta de usuario (`%USERPROFILE%\.finanzas` en Windows, `~/.finanzas` en Linux y macOS). Si la quieres en otro sitio, pon su ruta en la variable `FINANZAS_CONFIG_DIR` antes de arrancar Docker.

Las cuentas no hace falta escribirlas antes: se dan de alta desde la web, con un asistente, en cuanto el servidor está en marcha.

### Arrancar

Desde la carpeta del repo:

```powershell
docker compose -f infra/docker-compose.yml up -d --build
```

Cuando `docker compose -f infra/docker-compose.yml ps` diga `healthy`, abre http://127.0.0.1:8787 y pega tu token. Con un servidor sin cuentas, la web te lleva por un asistente de tres pasos.

1. **Cómo empezar.** Hay dos caminos.
   - **De cero.** Pones el saldo de cada cuenta al terminar un día que ya pasó, la fecha de corte, que normalmente es el último día de un mes. La cuenta cuenta desde el día siguiente, y lo anterior de los extractos no se trae porque ya está dentro de ese saldo.
   - **Con el historial.** El saldo de inicio sale del primer extracto que subas de cada cuenta.
2. **Tus cuentas.** Se dan de alta eligiendo el banco o el tipo (BBVA, BBVA PIAS, MyInvestor, otro banco con Norma 43, efectivo), un nombre y el saldo. Si es de BBVA, también el IBAN, para enlazarla con la conexión del banco.
3. **Tus movimientos.** Conectas el banco (si Enable Banking está configurado en el servidor, mira el apartado 5) o subes un extracto (hoy, los de BBVA y MyInvestor; también Norma 43). Se puede dejar para luego e ir directo al panel, y más adelante arrastrar un extracto a la web cuando quieras.

Lo que la app no sabe clasificar va a «Por decidir», en Movimientos: cuando corriges uno, se crea una regla y los siguientes ya entran solos.

Una vez terminado el asistente, las cuentas se llevan desde Ajustes → Cuentas en la web (la portada de Ajustes se explica en el apartado 4). Se puede dar de alta una cuenta (pide su saldo y su fecha), cambiar su nombre, su IBAN o sus últimos dígitos, archivarla (solo si no tiene dinero dentro o no tiene movimientos) y recuperarla. Las reglas de una cuenta que ya no existe se pueden pasar a otra cuenta.

Al importar un extracto con «Detectar por el fichero», la cuenta se reconoce por el IBAN o los últimos dígitos que aparecen en el nombre del fichero, si los escribiste al darla de alta. Si no hay una coincidencia segura, te pregunta la cuenta.

El puerto solo escucha en `127.0.0.1`: desde otro aparato no se entra por la red de casa. Para eso está Tailscale.

Todo lo del servidor (parar, ver los logs, importar por consola, copias de seguridad cifradas en Google Drive, restaurar, pasar a otra máquina) está en [`infra/README.md`](../infra/README.md).

### Si ya tienes un manifiesto (opcional)

Antes, las cuentas se escribían en un `manifest.json` dentro de la carpeta de configuración (ejemplo en [`fixtures/inventados/manifest.json`](../fixtures/inventados/manifest.json)). Ya no hace falta, pero quien lo tiene sigue igual, y sus cuentas se suman a las que des de alta en la web. Para arrancar sin él, renómbralo (por ejemplo, a `manifest.antes.json`), porque sin el fichero el servidor arranca sin manifiesto. En desarrollo, `FINANZAS_MANIFEST=none` hace lo mismo aunque exista el de pruebas. En Docker no sirve, porque el compose fija la ruta. La importación por consola, si el manifiesto configurado no existe, avisa y sigue con las cuentas dadas de alta en la web.

### Empezar de cero con un libro nuevo

Si ya usabas la app y quieres empezar de nuevo sin perder lo que ha aprendido, `pnpm run libro-nuevo` crea una base de datos nueva y vacía. De la anterior copia solo las categorías, las reglas (las que la app aprendió de tus correcciones y las de traspasos) y los ajustes. La anterior no se toca.

Si tenías un `manifest.json`, renómbralo antes de volver a arrancar. Si no, sus cuentas vuelven con todo su historial y el asistente no sale. La conexión con el banco tampoco se trae, y se conecta otra vez en el último paso del asistente.

Antes de nada, haz una copia de seguridad, que se explica en [Copias de seguridad](../infra/README.md#copias-de-seguridad).

Sin Docker, con el servidor parado:

```powershell
pnpm run libro-nuevo --nueva "D:/otra/carpeta/finanzas.sqlite"
pnpm run libro-nuevo --cambiar
```

- `--nueva <ruta.sqlite>` deja el libro nuevo en esa ruta. La anterior es la de `--db`, o la de `FINANZAS_DB_PATH`, o `data/finanzas.sqlite`.
- `--cambiar` pone el libro nuevo en el sitio del anterior y guarda el anterior al lado, sin cambiarle nada, con el nombre `finanzas.sqlite.antes-de-libro-nuevo-AAAAMMDD-HHMMSS`.

Con Docker (dentro no hay pnpm), desde la raíz del repo:

```powershell
docker compose -f infra/docker-compose.yml stop api
docker compose -f infra/docker-compose.yml run --rm --entrypoint node backup /app/apps/api/dist/libro-nuevo.js --cambiar
docker compose -f infra/docker-compose.yml start api
```

Después abre la web y saldrá el asistente de arriba.

## 3. Verla desde el móvil: Tailscale

1. Tailscale en el servidor y en el móvil, con la misma cuenta.
2. En https://login.tailscale.com/admin/dns, activa **MagicDNS** y **HTTPS Certificates**.
3. En el servidor, una vez: `tailscale serve --bg 8787`. Te da la dirección, del tipo `https://<equipo>.<tu-red>.ts.net`.

Desde el móvil, con Tailscale encendido, esa dirección abre la web.

### Ver lo último sin servidor

Si el servidor está apagado o no contesta, la web y la app enseñan lo último que vieron, con una banda arriba («Sin conexión con el servidor. Datos de hoy, 08:30») y un botón «Reintentar». Se pregunta al servidor cada 15 segundos y, cuando contesta, la banda se va sola. Es solo para mirar: los botones que escriben se apagan. Una pantalla que nunca se abrió con servidor enseña su error de siempre. Qué queda guardado en el aparato y cómo se borra, en [`PRIVACY.md`](../PRIVACY.md); el porqué, en la [decisión 0006](decisiones/0006-ver-sin-servidor.md).

Para que la web abra aunque el servidor no conteste, un service worker guarda la propia web (la página, el código, las fuentes y los iconos), nunca los datos de la API. Lo que tienes que saber al instalarla:

- **Hace falta HTTPS o `localhost`.** El service worker solo funciona en HTTPS o en `localhost`/`127.0.0.1`. La dirección HTTPS de Tailscale (`https://pc.example.ts.net`) vale. Una IP por HTTP que no sea la propia máquina no: la web funciona igual, pero sin abrir sin servidor.
- **Se puede instalar como aplicación** desde el navegador, porque la web tiene un manifiesto de aplicación.
- **Después de desplegar,** cada versión trae un service worker nuevo que el navegador instala solo, y la web nueva sale al volver a abrirla o recargar. El servidor manda `Cache-Control: no-cache` para la página, el service worker, el manifiesto y los iconos, y guarda un año los ficheros de `/assets/`, que llevan una huella en el nombre.

## 4. La app de Android

No se reparte compilada: se compila en tu PC. Los pasos están en [`apps/mobile/README.md`](../apps/mobile/README.md). En **Ajustes › Servidor** de la app, que es la última entrada de la portada, se ponen la dirección de Tailscale y el token.

### Ajustes

La portada de Ajustes (`#/ajustes` en la web) es corta y tiene tres grupos.

- **Tu dinero**: Cuentas, Bancos e Importar un extracto.
- **Tus movimientos**: Movimientos y Categorías y reglas.
- **La app**: El mes y el techo, Avisos, Privacidad y Asistente.

Cada entrada dice qué hay dentro y su estado (cuántas cuentas, qué bancos y hasta cuándo, cuántos movimientos esperan revisión, cuántos avisos están encendidos, si el modo privado está puesto) y abre su propia página, con «Volver a Ajustes». El móvil tiene la misma portada, con el mismo orden y los mismos nombres, y «Servidor» al final. Lo que vive en el PC (Cuentas, Importar, Movimientos, Categorías y reglas, Asistente) se abre en la web.

## 5. El banco, solo (opcional)

En vez de bajar extractos, la app puede traer los movimientos del banco cada mañana por [Enable Banking](https://enablebanking.com/), un servicio autorizado de acceso a cuentas (PSD2). Necesitas tu propia cuenta allí:

1. Crea una aplicación y su par de claves. La clave privada va en `.finanzas/enable-banking/<id-de-la-aplicación>.pem`, nunca en el repo.
2. En el `.env`: `ENABLE_BANKING_APP_ID`, `ENABLE_BANKING_PRIVATE_KEY_PATH=/config/enable-banking/<id-de-la-aplicación>.pem` y, si entras por Tailscale, `ENABLE_BANKING_REDIRECT_URL=https://<equipo>.<tu-red>.ts.net/enable-banking/callback` (la misma que registres en su panel).
3. `docker compose -f infra/docker-compose.yml up -d --force-recreate api`.

Después, en la web o en la app de Android, entra en **Ajustes → Bancos → Añadir un banco**:

1. Elige el país y busca tu banco en la lista (es la de Enable Banking; se guarda un día y, si Enable Banking no contesta, se enseña la última con un aviso). Salen como mucho 12 a la vez, el resto escribiendo en el buscador.
2. Al elegirlo, pon «De quién es» si quieres (opcional) y pulsa «Ir a» y el nombre del banco. Se abre la web del banco, donde autorizas. Al volver, la conexión queda hecha.
3. Las cuentas del banco que no tienen pareja en el libro salen aparte. Cada una se puede asociar a una cuenta que ya tengas, dar de alta como cuenta nueva (pide su saldo, y eso se hace en la web) o dejar sin asociar. Una cuenta del libro solo puede estar asociada a una cuenta del banco, y lo que asociaste a mano se conserva al renovar el permiso.

Puedes tener dos conexiones del mismo banco, por ejemplo la tuya y la de otra persona de la casa. Un banco que no esté en la lista no se puede conectar por aquí, y sus movimientos entran subiendo el extracto en Ajustes → Importar un extracto.

**Modo restringido (el gratuito).** Enable Banking solo deja leer las cuentas que hayas vinculado antes en su [panel](https://enablebanking.com/cp/applications), con la persona que tiene la aplicación, y solo cuentas propias. Si al volver del banco falta una cuenta, vincúlala allí y conecta otra vez. Para el banco de otra persona hace falta un contrato con ellos. Conectar su banco aquí deja sus cuentas en el libro y nada más, sin llevar gastos compartidos.

El permiso del banco caduca (con BBVA, a los 180 días); la app avisa antes y se renueva desde el móvil. Las notas de cómo funciona están en [`docs/investigacion/enable-banking.md`](investigacion/enable-banking.md).

### La vivienda, al día sola (opcional)

En la web, en `#/vivienda`, **Actualizar sola** pide el valor de partida (la compra o una tasación), su fecha y la comunidad autónoma. El servidor mira una vez al día (y al encender el servidor o al poner un valor a mano) el índice de precios de vivienda del INE, el general de tu comunidad, que sale por trimestres. Con cada trimestre nuevo apunta un valor estimado, que es el de partida multiplicado por el índice del último trimestre y dividido por el del trimestre de partida, redondeado al céntimo, con fecha del último día de ese trimestre.

- Un valor puesto a mano después pasa a ser el nuevo punto de partida.
- Si el INE no contesta, se queda el último valor y se prueba al día siguiente. Nunca apunta un cero ni un valor a medias.
- Si el trimestre de partida aún no está publicado, vale lo que pusiste hasta que salga.
- Se puede apagar cuando quieras.
- En Patrimonio, la vivienda estimada dice «Estimado con el índice de precios de vivienda del INE» y el trimestre.

Es una estimación del mercado de tu comunidad, no una tasación de tu casa. Necesita que el servidor salga a internet hacia `servicios.ine.es`. Es solo una conexión de salida, y el servidor sigue sin exponerse.

## 6. Que la inteligencia artificial clasifique (opcional)

Lo que ninguna regla reconoce puede clasificarlo Claude. Pon tu clave de la API de Anthropic en `ANTHROPIC_API_KEY` y recrea la API como arriba. Lo que proponga con poca seguridad va igualmente a «Por decidir». Se puede poner un tope de gasto al mes en `AI_MONTHLY_BUDGET_EUR`. Qué datos salen del servidor, en [`PRIVACY.md`](../PRIVACY.md).

## 7. El asistente en la app de escritorio de Claude (opcional)

`apps/mcp` es un servidor MCP: deja a la app de escritorio de Claude leer tus cifras (saldos, movimientos, resultados del mes, préstamos, recibos, avisos) y **proponer** una categoría, una regla o una revisión. No puede escribir asientos ni cambiar saldos: lo que propone espera en «Por decidir» hasta que lo aceptas.

1. Genera otro token (como el de arriba, distinto) y ponlo en `FINANZAS_MCP_TOKEN` del `.env`. Recrea la API.
2. En la app de escritorio de Claude: Ajustes › Desarrollador › Editar configuración. En `claude_desktop_config.json`, añade (con las rutas de tu carpeta del repo):
   ```json
   {
     "mcpServers": {
       "finanzas": {
         "command": "node",
         "args": [
           "<carpeta del repo>/node_modules/tsx/dist/cli.mjs",
           "<carpeta del repo>/apps/mcp/src/server.ts"
         ],
         "env": { "FINANZAS_API_URL": "http://127.0.0.1:8787", "FINANZAS_MCP_TOKEN": "<el token>" }
       }
     }
   }
   ```
3. Reinicia la app de escritorio. En una conversación nueva, «finanzas» sale entre las herramientas.

Si da `Error 401`, el token no coincide con el del servidor (o falta recrear la API). Si cambias el código del MCP con dependencias nuevas, `pnpm install` en la carpeta del repo antes de reiniciar la app.

## Para desarrollar

`pnpm check` pasa el linter, los tipos y los tests; `pnpm dev` arranca la API en desarrollo (sin manifiesto propio usa el de `fixtures/inventados/`, salvo con `FINANZAS_MANIFEST=none`). El resto de comandos y las reglas del proyecto están en [`CLAUDE.md`](../CLAUDE.md) y en [`CONTRIBUTING.md`](../CONTRIBUTING.md).
