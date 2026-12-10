# El servidor

El servidor (API y web) corre en Docker: Docker Desktop en un PC con Windows o macOS, o Docker Engine en Linux (un mini PC, una Raspberry). Se entra desde el móvil y desde otros equipos por Tailscale. Cada día se hace una copia de la base que se cifra y se sube a Google Drive. La primera instalación, paso a paso, está en [`docs/setup.md`](../docs/setup.md).

> **Con el PC apagado o dormido no hay servidor.** Ni la web ni el móvil podrán entrar, y la copia del día se hará la próxima vez que el PC esté encendido (el servicio de copias mira cada hora si la última tiene más de 23 h).

## Qué hay aquí

| Fichero | Para qué |
|---|---|
| `api.Dockerfile` | Construye la imagen: la API con la web dentro (`api`) y la de las copias, que añade rclone (`backup`). Sale para `amd64` y `arm64`. |
| `docker-compose.yml` | Los dos servicios: `api` y `backup`. |
| `backup.mjs`, `backup-lib.mjs` | Las copias de seguridad. |
| `restore.mjs` | Restaurar una copia. |
| `ci-docker-test.sh`, `backup-lib.test.mjs` | Las pruebas de Docker: `bash infra/ci-docker-test.sh` levanta contenedores de prueba aparte (`finanzas-ci-*`, puerto 18787) y no toca el servidor de verdad. |

Fuera del repo, en la carpeta de configuración (`.finanzas` en tu carpeta de usuario: `%USERPROFILE%\.finanzas` en Windows, `~/.finanzas` en Linux y macOS):
- `manifest.json` y `saldos.json` (opcionales): si ya los tenías, tus cuentas y sus saldos. El ejemplo, en `fixtures/inventados/`. Las cuentas nuevas se dan de alta desde la web y se suman a las del manifiesto, si lo hay.
- `rclone/rclone.conf`: el acceso a Google Drive y el remoto cifrado.
- `enable-banking/<id-de-la-aplicación>.pem`, si usas Enable Banking.

En la raíz del repo, el `.env` (no se sube a GitHub) tiene que llevar `FINANZAS_TOKEN`: al menos 32 caracteres aleatorios. Es la contraseña que pide la web.

Si la carpeta de configuración está en otro sitio, antes de los comandos se pone su ruta en `FINANZAS_CONFIG_DIR`: `$env:FINANZAS_CONFIG_DIR = "D:/otra/carpeta"` en PowerShell o `export FINANZAS_CONFIG_DIR=/otra/carpeta` en Linux.

## Arrancar, parar y ver qué pasa

Todos los comandos, desde la raíz del repo en PowerShell. Si estás dentro de `infra/`, quita `-f infra/docker-compose.yml`.

| Para | Comando |
|---|---|
| Arrancar (y reconstruir si cambió el código) | `docker compose -f infra/docker-compose.yml up -d --build` |
| Ver si va bien (`api` tiene que decir `healthy`) | `docker compose -f infra/docker-compose.yml ps` |
| Ver los logs | `docker compose -f infra/docker-compose.yml logs -f api` (o `backup`) |
| Parar | `docker compose -f infra/docker-compose.yml stop` |
| Parar y quitar los contenedores (la base se queda) | `docker compose -f infra/docker-compose.yml down` |

Comprobar desde el propio PC: `curl.exe http://127.0.0.1:8787/health`. El puerto solo escucha en `127.0.0.1`, así que desde otro aparato de casa por la IP de la red local **no** responde. Es a propósito: el servidor no se expone ni a la red de casa ni a internet.

Para que arranque solo al encender el PC: en Docker Desktop → Settings → General, activa **Start Docker Desktop when you sign in to your computer**. Los contenedores tienen `restart: unless-stopped`: vuelven solos salvo que los hayas parado tú.

**Nunca uses `down -v`**: la `-v` borra los volúmenes, es decir, la base y las copias locales.

## Importar desde la línea de comandos

Lo normal es importar arrastrando el fichero en la web. Desde la consola, el fichero tiene que estar dentro del contenedor:

```powershell
docker compose -f infra/docker-compose.yml cp "C:\ruta\extracto.xlsx" api:/tmp/
docker compose -f infra/docker-compose.yml exec api node dist/cli.js "/tmp/extracto.xlsx"
docker compose -f infra/docker-compose.yml exec api node dist/cli.js --stats
docker compose -f infra/docker-compose.yml exec api node dist/cli.js --verify /config/saldos.json
```

La CLI usa la misma base y el mismo manifiesto (si lo hay) que la API, sin pasar `--db` ni `--manifest`.

## Entrar desde el móvil: Tailscale

1. Tailscale instalado en el PC y en el móvil, con la misma cuenta.
2. En https://login.tailscale.com/admin/dns: **MagicDNS** y **HTTPS Certificates** activados.
3. En el PC, una sola vez (se queda configurado aunque reinicies):
   ```powershell
   tailscale serve --bg 8787
   ```
   Te dice la dirección: `https://<nombre-del-pc>.<tu-tailnet>.ts.net`.
4. Desde el móvil, con Tailscale conectado, abre esa dirección. `.../health` tiene que responder `{"ok":true,...}`.

Para quitarlo: `tailscale serve reset`. Para ver qué está publicado: `tailscale serve status`.

## Copias de seguridad

**Qué hace:** cada día, `backup` hace una copia coherente de la base (`VACUUM INTO`, vale aunque la API esté escribiendo) y comprueba que está sana (`integrity_check`). Guarda las 14 últimas en el volumen `finanzas_backups` y las sube a Google Drive con `rclone`. Antes de salir del PC se cifran con el remoto `crypt`: Google solo ve ficheros ilegibles con nombres ilegibles. En Drive se borran las de más de 90 días. Si la subida falla (sin red, por ejemplo), la copia local se queda y se reintenta cada hora.

**Configurar rclone** (una vez):

```powershell
rclone config --config $env:USERPROFILE\.finanzas\rclone\rclone.conf
```

- Remoto `gdrive`, tipo `drive`, scope `drive.file`, autorizar en el navegador.
- Remoto `gdrive-crypt`, tipo `crypt`, remote `gdrive:finanzas-copias`, cifrado de nombres `standard`, contraseña y *salt* generadas (`g`).

> 🔐 **La contraseña y el *salt* del remoto `crypt` hay que guardarlos aparte**, en un sitio seguro fuera de este PC (un gestor de contraseñas, por ejemplo). Están dentro de `rclone.conf`, pero si el PC se pierde se pierde con él, y **sin ellos las copias de Drive no se pueden abrir de ninguna forma**.

Si algún día dejan de subir, se ve en `docker compose -f infra/docker-compose.yml logs backup`. Lo normal es que Google haya retirado el permiso; se vuelve a autorizar en el PC con `rclone config reconnect gdrive: --config $env:USERPROFILE\.finanzas\rclone\rclone.conf`.

**Hacer una copia ahora y ver que ha subido:**

```powershell
docker compose -f infra/docker-compose.yml run --rm backup run-once
rclone --config $env:USERPROFILE\.finanzas\rclone\rclone.conf lsf gdrive-crypt:finanzas
```

## Restaurar una copia

1. Bajar la última copia de Drive, descifrarla y comprobarla. No toca la base viva: la deja en el volumen de copias como `restaurada.sqlite` y muestra su `--stats`. Para una copia concreta, añade su nombre (`... restore finanzas-20261102-030000.sqlite`).
   ```powershell
   docker compose -f infra/docker-compose.yml run --rm backup restore
   ```
2. Compararla con la base viva, si sigue existiendo:
   ```powershell
   docker compose -f infra/docker-compose.yml exec api node dist/cli.js --stats
   ```
3. Sustituir la base, con la API parada. La base anterior se guarda como `finanzas.sqlite.antes-de-restaurar`:
   ```powershell
   docker compose -f infra/docker-compose.yml stop api
   docker compose -f infra/docker-compose.yml run --rm backup apply
   docker compose -f infra/docker-compose.yml start api
   ```

## Pasar a otra máquina (Raspberry, mini PC…)

La imagen sale también para `arm64`. En la máquina nueva:

1. Instalar Docker y Tailscale; clonar el repo; copiar el `.env` y la carpeta de configuración (`manifest.json` y `saldos.json`, si los usas, y `rclone/rclone.conf`). Si no tienes el `rclone.conf`, vuelve a configurarlo con la **misma** contraseña y *salt* del `crypt`.
2. `export FINANZAS_CONFIG_DIR=/ruta/a/la/config` (en Linux) y `docker compose -f infra/docker-compose.yml up -d --build`.
3. Restaurar la última copia como arriba (`restore` y después `apply` con la API parada).
4. `tailscale serve --bg 8787` en la máquina nueva y, en el PC viejo, `tailscale serve reset` y `docker compose -f infra/docker-compose.yml down`.

Para comprobar antes que la imagen de `arm64` se construye:

```powershell
docker buildx build --platform linux/arm64 -f infra/api.Dockerfile .
```
