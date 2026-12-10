# ADR-0005: SQLite con `node:sqlite` y SQL a mano, sin Drizzle

*2026-11-02 · Estado: **aceptada**. Sustituye la parte "vía Drizzle" de la [ADR-0002](0002-sqlite.md); el resto de la 0002 sigue vigente.*

## Contexto

La ADR-0002 eligió SQLite "vía Drizzle". En la fase 1 la CLI de importación se hizo con `node:sqlite` (incluido en Node ≥ 22.13) y SQL escrito a mano: sin dependencia nativa que compilar en Windows, y con cada fila leída de vuelta validada con los esquemas Zod de `@finanzas/schema`. Funciona y está probado contra los fixtures. Antes de la fase 2 (la API) hay que decidir si se añade Drizzle.

## Opciones

**A. Seguir sin ORM (elegida).** `node:sqlite`, SQL a mano en `apps/api`, migraciones numeradas propias con `PRAGMA user_version`.
- ✅ Cero dependencias nuevas; nada que compilar; lo de la fase 1 se queda como está.
- ✅ Son unas diez tablas y un solo usuario; `apps/api` es el único que toca la base (arquitectura), así que el SQL está en un solo sitio.
- ✅ Los tipos siguen saliendo de `@finanzas/schema`, como pide la regla 14: las filas se validan con Zod al leerlas, y los tests sobre una base en memoria detectan cualquier error de SQL.
- ❌ Las consultas no las comprueba el compilador; los filtros dinámicos (movimientos) se construyen a mano con parámetros.
- ❌ Las migraciones son código propio (pocas líneas, con test).

**B. Drizzle sobre `node:sqlite`.** El soporte de Drizzle para `node:sqlite` es reciente; habría que reescribir la capa de datos de la fase 1 y definir el esquema dos veces (Zod y Drizzle) o derivar uno de otro.

**C. Drizzle sobre `better-sqlite3`.** Lo más probado, pero añade un módulo nativo que compilar en Windows y en la imagen `arm64`, justo lo que la fase 1 evitó.

## Decisión

**A.** Reglas para que no se degrade:
- Todo el SQL vive en `apps/api/src/db/` y en los módulos de datos de `apps/api`; nada de SQL en rutas HTTP.
- Siempre parámetros (`?`), nunca texto concatenado con datos del usuario.
- Toda fila que se lee y forma parte del dominio se valida con su esquema de `@finanzas/schema`.
- Migraciones numeradas, una transacción cada una, con test de que se aplican sobre una base vacía.

## Cuándo revisarla

Se escribe una ADR nueva si pasa alguna de estas cosas: se migra a Postgres (condición de la ADR-0002), aparece un segundo proceso que escribe en la base de forma continua (la CLI puntual dentro del contenedor y la copia de seguridad están previstas y no cuentan), o el SQL a mano empieza a dar fallos que el tipado habría evitado (más de dos en una fase).

## Consecuencias

- La fase 2 no añade ORM. La arquitectura deja de decir "Drizzle".
- La base v1 de la fase 1 no se migra: se regenera desde los fixtures (además cambian las huellas de BBVA, ver la spec de la fase 2). Las migraciones protegen los datos a partir de la v2.
