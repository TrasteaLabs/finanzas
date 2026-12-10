#!/usr/bin/env bash
# Prueba de las imágenes de Docker (trabajo `docker` de la CI, fase 2, paquete 2e). Desde la raíz:
#
#   bash infra/ci-docker-test.sh
#
# Construye las imágenes amd64 y comprueba: el contexto no lleva secretos ni extractos (.dockerignore),
# la API no corre como root, /health 200 y /api/accounts 401 sin token, una copia hecha mientras la
# API escribe pasa integrity_check, la copia sube cifrada (con un remoto crypt local en lugar de
# Drive), restaurar da el mismo --stats, y sin red rclone falla con la copia local presente.
set -euo pipefail
# En Windows (Git Bash) las rutas que empiezan por «/» se convierten solas y rompen `docker`
# (encargo 011): se apaga la conversión y las rutas de carpetas que se montan van en formato Windows.
export MSYS_NO_PATHCONV=1

API_IMAGE=finanzas-api:ci
BACKUP_IMAGE=finanzas-backup:ci
API=finanzas-ci-api
PORT=18787
TOKEN=$(openssl rand -hex 32)
WORK=$(mktemp -d)
# Ruta de `$WORK` tal como la entiende Docker: en Windows `cygpath -w`, en Linux la misma.
WORK_DOCKER=$(cygpath -w "$WORK" 2>/dev/null || echo "$WORK")
DATA_VOL=finanzas-ci-data
BACKUPS_VOL=finanzas-ci-backups

cleanup() {
  docker rm -f "$API" >/dev/null 2>&1 || true
  docker volume rm -f "$DATA_VOL" "$BACKUPS_VOL" >/dev/null 2>&1 || true
  rm -f .env.ci-sentinel fixtures/raw/ci-sentinel.txt
  [ -z "${CREATED_ENV:-}" ] || rm -f .env
  rm -rf data/ci-sentinel coverage/ci-sentinel node_modules/ci-sentinel
  sudo rm -rf "$WORK" 2>/dev/null || rm -rf "$WORK"
}
trap cleanup EXIT

step() { echo; echo "== $*"; }
fail() { echo "MAL: $*" >&2; exit 1; }

step "El contexto de construcción no lleva secretos ni extractos"
[ -e .env ] || { touch .env; CREATED_ENV=1; }
touch .env.ci-sentinel fixtures/raw/ci-sentinel.txt
mkdir -p data/ci-sentinel coverage/ci-sentinel node_modules/ci-sentinel .claude
docker build -q -t finanzas-ci-context -f - . >/dev/null <<'EOF'
FROM alpine:3.22
COPY . /ctx
EOF
for path in .env .env.ci-sentinel fixtures data coverage node_modules .git .claude; do
  if docker run --rm finanzas-ci-context sh -c "test -e '/ctx/$path'"; then
    fail "el contexto contiene $path"
  fi
  echo "OK  sin $path"
done
docker run --rm finanzas-ci-context sh -c "test -f /ctx/pnpm-lock.yaml" || fail "falta pnpm-lock.yaml"
docker rmi -f finanzas-ci-context >/dev/null

step "docker-compose.yml publica solo 127.0.0.1:8787 (regla 24)"
docker compose -f infra/docker-compose.yml config --format json | node -e '
  const c = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const ports = Object.entries(c.services).flatMap(([s, v]) => (v.ports ?? []).map((p) => [s, p]));
  const ok = ports.length === 1 && ports[0][0] === "api" &&
    ports[0][1].host_ip === "127.0.0.1" && ports[0][1].published === "8787";
  if (!ok) { console.error("MAL: puertos publicados", JSON.stringify(ports)); process.exit(1); }
'
echo "OK  solo api en 127.0.0.1:8787"

step "Construir las imágenes (amd64)"
docker build --platform linux/amd64 --target api -t "$API_IMAGE" -f infra/api.Dockerfile .
docker build --platform linux/amd64 --target backup -t "$BACKUP_IMAGE" -f infra/api.Dockerfile .

step "Las imágenes no corren como root"
for image in "$API_IMAGE" "$BACKUP_IMAGE"; do
  uid=$(docker run --rm --entrypoint id "$image" -u)
  [ "$uid" != "0" ] || fail "$image corre como root"
  echo "OK  $image corre con uid $uid"
done

step "Arrancar la API"
docker run -d --name "$API" -e FINANZAS_TOKEN="$TOKEN" -e FINANZAS_MANIFEST=/config/manifest.json \
  -p "127.0.0.1:$PORT:8787" -v "$DATA_VOL:/data" "$API_IMAGE" >/dev/null
for _ in $(seq 60); do
  status=$(docker inspect -f '{{.State.Health.Status}}' "$API")
  [ "$status" = healthy ] && break
  sleep 1
done
[ "$status" = healthy ] || { docker logs "$API"; fail "la API no queda healthy ($status)"; }
echo "OK  healthy"
expect() {
  local code
  code=$(curl -s -o "$WORK_DOCKER/curl.out" -w '%{http_code}' "${@:3}" "http://127.0.0.1:$PORT$1")
  [ "$code" = "$2" ] || fail "$1 → $code (esperado $2)"
  echo "OK  $1 → $code"
}
expect /health 200
expect /api/accounts 401
expect /api/accounts 200 -H "authorization: Bearer $TOKEN"
expect / 200
# Primero el log entero y luego el grep: con pipefail, `docker logs | grep -q` falla a veces
# porque grep cierra la tubería al encontrar el texto y docker logs muere por SIGPIPE.
api_logs=$(docker logs "$API" 2>&1)
grep -q "no podrá importar" <<<"$api_logs" || fail "falta el aviso de manifiesto ausente"
echo "OK  sin manifiesto arranca y lo avisa"

step "rclone con un remoto crypt local en lugar de Google Drive"
mkdir -p "$WORK/rclone" "$WORK/remote" "$WORK/sinred"
chmod 777 "$WORK/remote"
obscure() { docker run --rm --entrypoint rclone "$BACKUP_IMAGE" obscure "$1"; }
cat >"$WORK/rclone/rclone.conf" <<EOF
[gdrive-crypt]
type = crypt
remote = /remote/cifrado
password = $(obscure "$(openssl rand -hex 16)")
password2 = $(obscure "$(openssl rand -hex 16)")
EOF
cat >"$WORK/sinred/rclone.conf" <<EOF
[nored]
type = webdav
url = http://192.0.2.1/
vendor = other

[gdrive-crypt]
type = crypt
remote = nored:finanzas
password = $(obscure "$(openssl rand -hex 16)")
EOF
backup() {
  docker run --rm -v "$DATA_VOL:/data" -v "$BACKUPS_VOL:/backups" -v "$WORK_DOCKER/remote:/remote" \
    -v "$WORK_DOCKER/rclone:/config/rclone:ro" "$@"
}
local_backups() {
  docker run --rm -v "$BACKUPS_VOL:/backups" --entrypoint sh "$BACKUP_IMAGE" \
    -c 'ls /backups | grep -c "^finanzas-.*\.sqlite$" || true'
}

step "Copia mientras la API escribe (importar los fixtures)"
docker cp fixtures/inventados/. "$API:/tmp/fx"
import_all() {
  for f in fixtures/inventados/*.xlsx fixtures/inventados/*.csv; do
    docker exec "$API" node --disable-warning=ExperimentalWarning dist/cli.js \
      "/tmp/fx/$(basename "$f")" --manifest /tmp/fx/manifest.json >/dev/null
  done
}
import_all &
importer=$!
sleep 0.5
backup "$BACKUP_IMAGE" run-once
wait "$importer" || fail "la importación falló"
echo "OK  copia durante la importación con integrity_check ok"

step "Reiniciar la API (da de alta la cuenta del fondo, encargo 003) y copia completa"
# Al arrancar con la cuenta de MyInvestor ya importada, la API crea `myinvestor-fondo`. Pasa aquí, en
# la base viva, para que la copia y la base viva tengan las mismas cuentas; el arranque que sigue a
# restaurar (más abajo) no cambia nada si el alta es idempotente.
docker restart "$API" >/dev/null
for _ in $(seq 60); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$API")" = healthy ] && break
  sleep 1
done
sleep 1
backup "$BACKUP_IMAGE" run-once
listed=$(backup --entrypoint rclone "$BACKUP_IMAGE" --config /config/rclone/rclone.conf \
  lsf gdrive-crypt:finanzas)
echo "$listed"
[ "$(echo "$listed" | grep -c '^finanzas-')" = 2 ] || fail "rclone lsf no lista las 2 copias"
if [ -n "$(find "$WORK/remote" -name 'finanzas-*')" ]; then
  fail "en el remoto hay nombres sin cifrar"
fi
echo "OK  en el remoto todo está cifrado"

step "Restaurar la última copia y comparar --stats con la base viva"
live=$(docker exec "$API" node --disable-warning=ExperimentalWarning dist/cli.js --stats)
restored=$(backup "$BACKUP_IMAGE" restore)
echo "$restored"
echo "$restored" | grep -q "integrity_check: ok" || fail "restore sin integrity_check ok"
grep -q "asientos: [1-9]" <<<"$live" || fail "la base viva está vacía"
[ "$(grep -E '^ *[a-z-]+: ' <<<"$restored" | grep -v integrity_check)" = "$live" ] \
  || fail "--stats de la copia restaurada distinto del de la base viva"
echo "OK  --stats igual que la base viva"

step "Sustituir la base con la API parada"
backup "$BACKUP_IMAGE" apply && fail "apply con la API en marcha tenía que fallar"
docker stop "$API" >/dev/null
backup "$BACKUP_IMAGE" apply
docker start "$API" >/dev/null
for _ in $(seq 60); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$API")" = healthy ] && break
  sleep 1
done
after=$(docker exec "$API" node --disable-warning=ExperimentalWarning dist/cli.js --stats)
[ "$after" = "$live" ] || fail "--stats tras apply distinto"
echo "OK  la API arranca con la base restaurada"

step "Sin red: rclone falla, código ≠ 0 y la copia local se queda"
before=$(local_backups)
sleep 1
if docker run --rm --network none -v "$DATA_VOL:/data" -v "$BACKUPS_VOL:/backups" \
  -v "$WORK_DOCKER/sinred:/config/rclone:ro" -e RCLONE_RETRIES=1 -e RCLONE_LOW_LEVEL_RETRIES=1 \
  -e RCLONE_CONTIMEOUT=3s "$BACKUP_IMAGE" run-once; then
  fail "run-once sin red terminó con código 0"
fi
[ "$(local_backups)" = $((before + 1)) ] || fail "no quedó la copia local"
echo "OK  código ≠ 0 y copia local presente"

echo
echo "Prueba de Docker: todo bien"
