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
3. Dentro, un `manifest.json` con tus cuentas. Toma como ejemplo [`fixtures/inventados/manifest.json`](../fixtures/inventados/manifest.json): cada cuenta lleva un `id`, un `name`, el saldo con el que empieza (`openingBalanceCents`, en céntimos, y `openingDate`) y de dónde sale ese saldo (`openingSource`). En `files` van los nombres de los extractos que se importan a esa cuenta, y en `parsers`, los formatos que admite (`bbva-cuenta`, `bbva-pias`, `myinvestor`…, los de [`packages/parsers/src/csv/`](../packages/parsers/src/csv/)). Sin manifiesto el servidor arranca igual, pero no puede importar.

### Arrancar

Desde la carpeta del repo:

```powershell
docker compose -f infra/docker-compose.yml up -d --build
```

Cuando `docker compose -f infra/docker-compose.yml ps` diga `healthy`, abre http://127.0.0.1:8787 y pega tu token. Para traer los movimientos, arrastra a la web el extracto que bajas de tu banco (hoy, los de BBVA y MyInvestor; también Norma 43). Lo que la app no sabe clasificar va a Revisión: cuando corriges uno, se crea una regla y los siguientes ya entran solos.

El puerto solo escucha en `127.0.0.1`: desde otro aparato no se entra por la red de casa. Para eso está Tailscale.

Todo lo del servidor (parar, ver los logs, importar por consola, copias de seguridad cifradas en Google Drive, restaurar, pasar a otra máquina) está en [`infra/README.md`](../infra/README.md).

## 3. Verla desde el móvil: Tailscale

1. Tailscale en el servidor y en el móvil, con la misma cuenta.
2. En https://login.tailscale.com/admin/dns, activa **MagicDNS** y **HTTPS Certificates**.
3. En el servidor, una vez: `tailscale serve --bg 8787`. Te da la dirección, del tipo `https://<equipo>.<tu-red>.ts.net`.

Desde el móvil, con Tailscale encendido, esa dirección abre la web.

## 4. La app de Android

No se reparte compilada: se compila en tu PC. Los pasos están en [`apps/mobile/README.md`](../apps/mobile/README.md). En **Ajustes** de la app se ponen la dirección de Tailscale y el token.

## 5. El banco, solo (opcional)

En vez de bajar extractos, la app puede traer los movimientos del banco cada mañana por [Enable Banking](https://enablebanking.com/), un servicio autorizado de acceso a cuentas (PSD2). Necesitas tu propia cuenta allí:

1. Crea una aplicación y su par de claves. La clave privada va en `.finanzas/enable-banking/<id-de-la-aplicación>.pem`, nunca en el repo.
2. En el `.env`: `ENABLE_BANKING_APP_ID`, `ENABLE_BANKING_PRIVATE_KEY_PATH=/config/enable-banking/<id-de-la-aplicación>.pem` y, si entras por Tailscale, `ENABLE_BANKING_REDIRECT_URL=https://<equipo>.<tu-red>.ts.net/enable-banking/callback` (la misma que registres en su panel).
3. `docker compose -f infra/docker-compose.yml up -d --force-recreate api` y, en la app de Android, **Ajustes › Banco › Conectar**.

El permiso del banco caduca (con BBVA, a los 180 días); la app avisa antes y se renueva desde el móvil. Las notas de cómo funciona están en [`docs/investigacion/enable-banking.md`](investigacion/enable-banking.md).

## 6. Que la inteligencia artificial clasifique (opcional)

Lo que ninguna regla reconoce puede clasificarlo Claude. Pon tu clave de la API de Anthropic en `ANTHROPIC_API_KEY` y recrea la API como arriba. Lo que proponga con poca seguridad va igualmente a Revisión. Se puede poner un tope de gasto al mes en `AI_MONTHLY_BUDGET_EUR`. Qué datos salen del servidor, en [`PRIVACY.md`](../PRIVACY.md).

## 7. El asistente en la app de escritorio de Claude (opcional)

`apps/mcp` es un servidor MCP: deja a la app de escritorio de Claude leer tus cifras (saldos, movimientos, resultados del mes, préstamos, recibos, avisos) y **proponer** una categoría, una regla o una revisión. No puede escribir asientos ni cambiar saldos: lo que propone espera en Revisión hasta que lo aceptas.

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

`pnpm check` pasa el linter, los tipos y los tests; `pnpm dev` arranca la API en desarrollo (sin manifiesto propio usa el de `fixtures/inventados/`). El resto de comandos y las reglas del proyecto están en [`CLAUDE.md`](../CLAUDE.md) y en [`CONTRIBUTING.md`](../CONTRIBUTING.md).
