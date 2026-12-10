# @finanzas/mcp

Servidor MCP por stdio sobre la API de finanzas (encargo 001, P3). Lo arranca la app de escritorio de Claude en el PC (no Claude Code, por decisión del usuario); cómo conectarlo: [docs/setup.md](../../docs/setup.md#asistente-mcp-encargos-001-y-009).

- **Lectura** (`GET`): `get_balances`, `list_movements`, `spending_by_category`, `get_review_queue`, `list_categories`, `list_bills`.
- **Resumen** (encargo 009): `get_results`, `get_net_worth`, `get_loans`, `get_investments`, `get_profile` y `list_alerts` (solo lee; no descarta avisos). `simulate_prepayment` hace `POST /api/loans/<id>/simulate`: un cálculo sin efectos.
- **Propuesta** (`POST /api/proposals/*`): `propose_category`, `propose_rule`, `flag_for_review`. Quedan pendientes en la cola de la web («Propuestas de Claude») hasta que el usuario las acepta.

Nunca escribe asientos ni cambia saldos (regla 16). Se impone dos veces: la API solo deja al token del MCP (`FINANZAS_MCP_TOKEN`) leer y crear propuestas, y el cliente (`src/api-client.ts`) solo sabe hacer `POST` a esas tres rutas.

**Tope de tamaño:** cada respuesta va en JSON compacto y nunca pasa de 20.000 caracteres (si no cabe, se recorta el array más largo y lo dice en `recortado`). `pnpm run mcp-sizes` (desde la carpeta principal, que tiene el `.env`) imprime cuántos caracteres da cada herramienta con una entrada de uso normal, sin enseñar datos, y sale con 1 si alguna pasa de 20.000 (o una de uso normal, de 6.000).

Variables: `FINANZAS_MCP_TOKEN` (obligatoria) y `FINANZAS_API_URL` (por defecto `http://127.0.0.1:8787`). Los importes van en céntimos y también en texto (`amountCents` y `amountText`, «-12,50 €»).

`@modelcontextprotocol/sdk` solo se usa en este paquete (lo comprueba `src/no-sdk-leak.test.ts`).
