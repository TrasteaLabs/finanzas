# Decisiones (ADR)

Una decisión por fichero, numeradas. Formato: contexto, opciones, decisión, consecuencias, estado. Una ADR no se edita cuando cambia la decisión: se escribe otra que la sustituye.

| Nº | Decisión | Estado |
|---|---|---|
| [0001](0001-stack.md) | Stack: TypeScript + Kotlin fino (A) frente a Kotlin Multiplatform (B) | Sustituida por 0004 |
| [0002](0002-sqlite.md) | SQLite en lugar de Postgres + Redis | Aceptada (sin Drizzle: 0005) |
| [0003](0003-sin-motor-de-sync.md) | Servidor como única fuente de verdad, sin motor de sincronización | Aceptada |
| [0004](0004-clientes-typescript-expo.md) | TypeScript en todo; app móvil con Expo (Android ahora, iOS después); PC = web | **Aceptada** |
| [0005](0005-sqlite-sin-orm.md) | SQLite con `node:sqlite` y SQL a mano, sin Drizzle (sustituye esa parte de la 0002) | **Aceptada** |
| [0006](0006-ver-sin-servidor.md) | Ver lo último sin servidor: la última respuesta de cada lectura, solo para mirar (complementa la 0003) | **Aceptada** |
