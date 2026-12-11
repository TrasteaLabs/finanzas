# Arquitectura

Resumen operativo. El razonamiento completo y las alternativas descartadas están en las [decisiones](decisiones/).

## Vista general

```
 ┌──────────────┐   HTTPS (Tailscale)   ┌──────────────────────────────┐
 │ App móvil    │ ───────────────────▶ │  Servidor en casa (Docker)    │
 │ (Expo)       │  POST /ingest/events  │                              │
 │ · listener*  │ ◀─────────────────── │  api  ─ ledger-engine (puro)  │
 │ · cola offl. │   GET review queue    │   │  ─ parsers (CSV/N43)      │
 │ · widget*    │                       │   │  ─ connectors (EnableB.)  │
 └──────────────┘                       │   │  ─ categorizer (reglas+IA)│
                                        │   └─ SQLite (un fichero)      │
 ┌──────────────┐   HTTPS               │  web (React) servida por api  │
 │ PC           │ ───────────────────▶ │  mcp-server (stdio/HTTP)      │
 │ navegador /  │                       │  jobs: sync PSD2, resumen sem.│
 │ PWA (Tauri?) │                       └──────────────────────────────┘
 └──────────────┘                                   ▲
 ┌──────────────┐  MCP                              │
 │ Claude (app, │ ──────────────────────────────────┘
 │ Code, móvil) │
 └──────────────┘
```

\* Solo en Android: iOS no permite leer notificaciones de otras apps ni, por ahora, tendrá widget. La app móvil es la misma (Expo) en ambos; en iOS funciona como cliente de consulta y revisión.

## Pipeline de un movimiento

```
captura → staging_events ─▶ conciliar (borrador↔extracto, transferencias, devoluciones)
        ─▶ normalizar comercio ─▶ ¿regla? ──sí──▶ POSTED (explicación: regla X)
                                     │ no
                                     ▼
                              IA (Haiku 5.5) ──conf ≥ 0,90──▶ POSTED (explicación IA)
                                     │ conf < 0,90
                                     ▼
                              PENDING_REVIEW ─▶ yo confirmo/corrijo ─▶ se crea regla
```

Conciliación antes de categorizar:

- **Borrador de notificación ↔ movimiento liquidado**: misma cuenta, mismo importe, fecha de liquidación entre −5 y +1 días, comercio parecido → se fusionan en un asiento `RECONCILED` conservando etiquetas y notas del móvil.
- **Transferencias internas**: salida en una cuenta mía y entrada por el mismo importe en otra en ≤ 4 días hábiles → `TRANSFER`.
- **Devoluciones**: un ingreso atado a un gasto toma la categoría del gasto y la sigue (resta de ese gasto); al desatarlo recupera la suya.
- Si el importe difiere ligeramente (preautorización, comisión) o hay dos candidatos: cola de revisión, nunca duplicar.

## Modelo de datos (SQLite)

| Tabla | Para qué | Campos clave |
|---|---|---|
| `accounts` | Cuentas de activo/pasivo y contrapartidas (comercios, nóminas) | `id, name, type(ASSET/LIABILITY/EXPENSE/REVENUE), currency, opening_balance_cents, opening_date, connection_id?` |
| `journal_entries` | Cabecera de asiento | `id, type, occurred_at, settled_date, status, description, payee_id?, category_id?, explanation` |
| `journal_splits` | Apuntes; por asiento suman 0 | `id, entry_id, account_id, amount_cents, foreign_amount?, foreign_currency?` |
| `staging_events` | Bandeja de entrada de todo lo capturado | `id, source(FILE/ANDROID/PSD2), external_id, fingerprint, raw_text, parsed_json, confidence, matched_entry_id?, status` |
| `categories` | Árbol con color | `id, parent_id, name, color` |
| `rules` | Reglas deterministas, antes que la IA | `id, priority, match_json, action_json, created_from_correction` |
| `recurring` | Recibos detectados | `id, payee_id, expected_amount_cents, cadence, next_due, tolerance` |
| `connections` | Conexiones Enable Banking | `id, bank, session_id, consent_valid_until, status` |

Los tipos de `packages/schema` son la referencia; el esquema SQL se escribe a mano a partir de ellos y las filas se validan con Zod al leerlas ([ADR-0005](decisiones/0005-sqlite-sin-orm.md)).

## Sincronización sin motor de sincronización

- El servidor es la única fuente de verdad; los clientes leen por API.
- El móvil persiste localmente solo `captured_events` (notificación en bruto + parseo + `local_event_id` único). Es append-only. Con red, `POST /ingest/events` en lote; el servidor ignora los ids que ya tiene.
- La cola de revisión se lee del servidor; confirmar o corregir es una llamada API. Sin red, se muestra lo último descargado y se bloquean las acciones.

## Stack

Decidido en [ADR-0004](decisiones/0004-clientes-typescript-expo.md): TypeScript en todo, un solo lenguaje.

- **Servidor y web**: TypeScript, Node 22, pnpm, Vitest, Biome. Framework HTTP ligero (Hono) + SQLite con `node:sqlite` y SQL a mano (sin ORM, ADR-0005); React en la web. Zod para contratos. La web es la app de PC (PWA; Tauri opcional en la fase 6).
- **Móvil**: Expo (React Native + TypeScript), una app para Android y, cuando se quiera, iOS. Cola local en `expo-sqlite`, envío en segundo plano con `expo-background-task`. Módulo nativo Expo en Kotlin solo para el `NotificationListenerService` y el widget de Android.
- **MCP**: SDK oficial de TypeScript, stdio y HTTP.
- **IA**: Claude Haiku 5.5 por API para categorizar (céntimos al mes), con salida estructurada y prefijo cacheado.
- **Infra**: Docker Compose en el servidor de casa, Tailscale, backup del `.sqlite` con rclone.

## Fronteras entre paquetes

```
schema  ◀── ledger-engine ◀── api ──▶ web
   ▲             ▲             ├──▶ mobile
   └── parsers ──┘             ├──▶ mcp
   └── categorizer ────────────┘
```

`schema` no depende de nadie. `ledger-engine`, `parsers` y `categorizer` solo dependen de `schema`. `api` es el único que toca la base de datos del servidor. `web` y `mobile` solo hablan con `api` y comparten los tipos de `schema`.
