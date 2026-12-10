# ADR-0002: SQLite en lugar de Postgres + Redis

*2026-11-01 · Estado: aceptada. La parte "vía Drizzle" la sustituye la [ADR-0005](0005-sqlite-sin-orm.md) (2026-11-02): `node:sqlite` y SQL a mano.*

## Contexto

El informe de mercado proponía Postgres 16 + Redis 7 con un mutex en Redis para serializar autenticaciones con Redsys. Es un proyecto de un solo usuario en un servidor de casa.

## Decisión

**SQLite** (vía Drizzle), un fichero en `data/`. El mutex por banco se implementa en memoria del proceso de la API (hay un solo proceso). Sin Redis.

## Consecuencias

- Copia de seguridad = `sqlite3 .backup` + rclone. Restaurar = copiar el fichero.
- Menos piezas que mantener en Docker.
- Si algún día hiciera falta concurrencia de escritores o varios procesos, se escribe una ADR que sustituya a esta y se migra con Drizzle.
