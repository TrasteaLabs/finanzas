# ADR-0001: Stack

*2026-11-01 · Estado: **sustituida por [ADR-0004](0004-clientes-typescript-expo.md)** (el requisito de poder ampliar a iOS cambia la elección de cliente móvil)*

## Contexto

Hacen falta tres piezas: servidor, cliente de escritorio y cliente Android. La captura de notificaciones en Android exige código Kotlin sí o sí. El proyecto lo construyen agentes de Claude Code con supervisión mínima, así que pesa mucho el soporte de herramientas y la cantidad de código a mantener. Experiencia previa del autor: web/TypeScript (PersonalOS, Cuaderno).

## Opciones

**A. TypeScript + Kotlin "fino" (recomendada).**
Servidor y web en TypeScript (Node 22, Hono, Drizzle + SQLite, React). El escritorio es la web, con Tauri opcional después. Android nativo en Kotlin + Compose **solo** para listener, cola offline, revisión táctil y widget; lo demás abre la web.
- ✅ Una sola UI grande; lenguaje único en servidor y escritorio; el ecosistema donde Claude Code y el SDK de MCP funcionan mejor; experiencia previa.
- ❌ Dos lenguajes en total; la app Android, aunque fina, es un segundo proyecto de build.

**B. Kotlin Multiplatform + Compose Multiplatform.**
Dominio compartido en Kotlin, UI compartida para Android y escritorio (JVM), servidor en Ktor.
- ✅ Un solo lenguaje; UI nativa en ambos sitios; hay skills de Claude Code (`chrisbanes/skills`, `android/skills`).
- ❌ Menos ecosistema de IA/MCP; escritorio JVM pesado; menos experiencia previa; PowerSync y similares no cubren JVM (aunque no los necesitamos).

**C. Flutter en ambos clientes.** Descartada: añade Dart como tercer lenguaje y el listener sigue siendo Kotlin.

## Decisión

Propuesta: **A**. Se cierra en la primera sesión de la fase 0 y se actualiza el estado de esta ADR. Si se elige B, hay que reescribir `packages/*` en Kotlin antes de la fase 1 (el esqueleto actual es TypeScript).

## Consecuencias

- `packages/` y `apps/api`, `apps/web`, `apps/mcp` en TypeScript; `apps/android` en Kotlin.
- Tooling: pnpm workspaces, Vitest, Biome, TypeScript estricto. Android: Gradle, Kotlin, Compose, Room, Glance.
- Interfaz `BankConnector` para no acoplar a Enable Banking.
