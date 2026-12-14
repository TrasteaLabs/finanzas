/**
 * Migraciones del esquema, en orden. Cada una se aplica en su transacción y deja
 * `PRAGMA user_version` = su número (ADR-0005: SQL a mano, sin ORM).
 *
 * La primera es la 2: la base de la fase 1 tenía `user_version` = 1 y no se migra (se borra y se
 * reimporta desde los extractos, que no hay datos que conservar). Para cambiar el esquema se
 * añade una migración nueva al final; nunca se edita una ya publicada.
 */
import { TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";

export interface Migration {
  version: number;
  /** Qué hace, en una frase. */
  name: string;
  sql: string;
}

interface SeedCategory {
  id: string;
  name: string;
  kind: "EXPENSE" | "INCOME";
  color: string;
  parentId?: string;
}

/**
 * Árbol de categorías de una base nueva (encargo 014): 13 categorías generales (11 de gasto, 2 de
 * ingreso), con hijas solo en Comida (y en Préstamos, una por préstamo, que se crean al dar de alta
 * cada uno). Una base nueva lo obtiene aplicando todas las migraciones: la 20 cambia el árbol de la
 * 6 por este si la base está vacía (un test comprueba que el resultado es exactamente este).
 * `prestamos` es `LOAN_GROUP` (lo siembra la migración 11).
 */
export const DEFAULT_CATEGORIES: ReadonlyArray<SeedCategory> = [
  { id: "casa", name: "Casa", kind: "EXPENSE", color: "#6d4c41" },
  { id: "prestamos", name: "Préstamos", kind: "EXPENSE", color: "#455a64" },
  { id: "comida", name: "Comida", kind: "EXPENSE", color: "#43a047" },
  {
    id: "supermercado",
    name: "Supermercado",
    kind: "EXPENSE",
    color: "#66bb6a",
    parentId: "comida",
  },
  {
    id: "restaurantes",
    name: "Restaurantes",
    kind: "EXPENSE",
    color: "#9ccc65",
    parentId: "comida",
  },
  { id: "transporte", name: "Transporte", kind: "EXPENSE", color: "#1e88e5" },
  { id: "suscripciones", name: "Suscripciones", kind: "EXPENSE", color: "#00acc1" },
  { id: "ocio-viajes", name: "Ocio y viajes", kind: "EXPENSE", color: "#d81b60" },
  { id: "salud", name: "Salud y cuidado", kind: "EXPENSE", color: "#e53935" },
  { id: "compras", name: "Compras", kind: "EXPENSE", color: "#fb8c00" },
  { id: "seguros-impuestos", name: "Seguros e impuestos", kind: "EXPENSE", color: "#5e35b1" },
  { id: "inversion", name: "Inversión", kind: "EXPENSE", color: "#3949ab" },
  { id: "otros", name: "Otros", kind: "EXPENSE", color: "#757575" },
  { id: "nomina", name: "Nómina", kind: "INCOME", color: "#2e7d32" },
  { id: "otros-ingresos", name: "Otros ingresos", kind: "INCOME", color: "#7cb342" },
];

/**
 * Árbol de la migración 6 tal como se publicó (antes era la lista por defecto). No se toca: la
 * migración 6 sale de aquí.
 */
const V6_CATEGORIES: ReadonlyArray<SeedCategory> = [
  { id: "casa", name: "Casa", kind: "EXPENSE", color: "#6d4c41" },
  { id: "vivienda", name: "Vivienda", kind: "EXPENSE", color: "#8d6e63", parentId: "casa" },
  { id: "suministros", name: "Suministros", kind: "EXPENSE", color: "#fdd835", parentId: "casa" },
  { id: "comida", name: "Comida", kind: "EXPENSE", color: "#43a047" },
  {
    id: "supermercado",
    name: "Supermercado",
    kind: "EXPENSE",
    color: "#66bb6a",
    parentId: "comida",
  },
  {
    id: "restaurantes",
    name: "Restaurantes",
    kind: "EXPENSE",
    color: "#9ccc65",
    parentId: "comida",
  },
  { id: "transporte", name: "Transporte", kind: "EXPENSE", color: "#1e88e5" },
  { id: "salud", name: "Salud", kind: "EXPENSE", color: "#e53935" },
  { id: "compras", name: "Compras", kind: "EXPENSE", color: "#fb8c00" },
  { id: "ocio-suscripciones", name: "Ocio y suscripciones", kind: "EXPENSE", color: "#ad1457" },
  { id: "ocio", name: "Ocio", kind: "EXPENSE", color: "#d81b60", parentId: "ocio-suscripciones" },
  {
    id: "suscripciones",
    name: "Suscripciones",
    kind: "EXPENSE",
    color: "#00acc1",
    parentId: "ocio-suscripciones",
  },
  { id: "otros", name: "Otros", kind: "EXPENSE", color: "#757575" },
  { id: "seguros", name: "Seguros", kind: "EXPENSE", color: "#5e35b1", parentId: "otros" },
  {
    id: "impuestos-comisiones",
    name: "Impuestos y comisiones",
    kind: "EXPENSE",
    color: "#546e7a",
    parentId: "otros",
  },
  { id: "otros-gastos", name: "Varios", kind: "EXPENSE", color: "#9e9e9e", parentId: "otros" },
  { id: "nomina", name: "Nómina", kind: "INCOME", color: "#2e7d32" },
  { id: "otros-ingresos", name: "Otros ingresos", kind: "INCOME", color: "#7cb342" },
  {
    id: "intereses",
    name: "Intereses",
    kind: "INCOME",
    color: "#00897b",
    parentId: "otros-ingresos",
  },
];

/**
 * Siembra de la v2 tal como se publicó. No se toca: una migración publicada no se edita, y la
 * migración 6 parte de este árbol.
 */
const V2_CATEGORIES: ReadonlyArray<SeedCategory> = [
  { id: "vivienda", name: "Vivienda", kind: "EXPENSE", color: "#8d6e63" },
  { id: "comida", name: "Comida", kind: "EXPENSE", color: "#43a047" },
  {
    id: "supermercado",
    name: "Supermercado",
    kind: "EXPENSE",
    color: "#66bb6a",
    parentId: "comida",
  },
  {
    id: "restaurantes",
    name: "Restaurantes",
    kind: "EXPENSE",
    color: "#9ccc65",
    parentId: "comida",
  },
  { id: "transporte", name: "Transporte", kind: "EXPENSE", color: "#1e88e5" },
  { id: "suministros", name: "Suministros", kind: "EXPENSE", color: "#fdd835" },
  { id: "salud", name: "Salud", kind: "EXPENSE", color: "#e53935" },
  { id: "seguros", name: "Seguros", kind: "EXPENSE", color: "#5e35b1" },
  { id: "compras", name: "Compras", kind: "EXPENSE", color: "#fb8c00" },
  { id: "ocio", name: "Ocio", kind: "EXPENSE", color: "#d81b60" },
  { id: "suscripciones", name: "Suscripciones", kind: "EXPENSE", color: "#00acc1" },
  {
    id: "impuestos-comisiones",
    name: "Impuestos y comisiones",
    kind: "EXPENSE",
    color: "#546e7a",
  },
  { id: "otros-gastos", name: "Otros gastos", kind: "EXPENSE", color: "#9e9e9e" },
  { id: "nomina", name: "Nómina", kind: "INCOME", color: "#2e7d32" },
  { id: "intereses", name: "Intereses", kind: "INCOME", color: "#00897b" },
  { id: "otros-ingresos", name: "Otros ingresos", kind: "INCOME", color: "#7cb342" },
];

const quote = (value: string): string => `'${value.replaceAll("'", "''")}'`;

const seedCategories = V2_CATEGORIES.map(
  (c, i) =>
    `INSERT INTO categories (id, name, kind, parent_id, color, position) VALUES (${quote(c.id)}, ${quote(c.name)}, ${quote(c.kind)}, ${c.parentId ? quote(c.parentId) : "NULL"}, ${quote(c.color)}, ${i});`,
).join("\n");

const V2 = `
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('ASSET', 'LIABILITY', 'EXPENSE', 'REVENUE')),
  currency TEXT NOT NULL,
  opening_balance_cents INTEGER NOT NULL,
  opening_date TEXT NOT NULL,
  iban TEXT,
  institution TEXT,
  import_config_id TEXT,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE import_batches (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  file_name TEXT NOT NULL,
  file_sha256 TEXT NOT NULL,
  parser_id TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  movement_count INTEGER NOT NULL,
  new_count INTEGER NOT NULL,
  duplicate_count INTEGER NOT NULL,
  ignored_count INTEGER NOT NULL,
  first_date TEXT,
  last_date TEXT,
  warnings TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE staging_events (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id),
  external_id TEXT,
  fingerprint TEXT NOT NULL UNIQUE,
  raw_text TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  occurred_at TEXT,
  booking_date TEXT,
  value_date TEXT,
  description TEXT,
  amount_cents INTEGER,
  balance_after_cents INTEGER,
  import_batch_id TEXT REFERENCES import_batches(id),
  confidence REAL,
  status TEXT NOT NULL,
  matched_entry_id TEXT
);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('EXPENSE', 'INCOME')),
  parent_id TEXT REFERENCES categories(id),
  color TEXT NOT NULL CHECK (color GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'),
  archived INTEGER NOT NULL DEFAULT 0,
  -- Orden de presentación entre hermanas.
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE rules (
  id TEXT PRIMARY KEY,
  priority INTEGER NOT NULL DEFAULT 0,
  -- Rule.match y Rule.action de @finanzas/schema, en JSON.
  match_json TEXT NOT NULL,
  action_json TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('MANUAL', 'CORRECTION')),
  created_at TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('WITHDRAWAL', 'DEPOSIT', 'TRANSFER')),
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PENDING_REVIEW', 'POSTED', 'RECONCILED')),
  occurred_at TEXT NOT NULL,
  settled_date TEXT,
  description TEXT NOT NULL,
  payee_id TEXT,
  category_id TEXT REFERENCES categories(id),
  category_source TEXT CHECK (category_source IN ('RULE', 'MANUAL')),
  rule_id TEXT REFERENCES rules(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  explanation TEXT
);

CREATE TABLE splits (
  entry_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  amount_cents INTEGER NOT NULL,
  memo TEXT,
  PRIMARY KEY (entry_id, position)
);

CREATE TABLE entry_staging_events (
  entry_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  staging_event_id TEXT NOT NULL REFERENCES staging_events(id),
  PRIMARY KEY (entry_id, staging_event_id)
);

-- Pares de asientos que parecen una transferencia entre cuentas propias (regla 11). Una pata
-- está como mucho en un par: el que la propuso, aunque luego se rechace.
CREATE TABLE transfer_candidates (
  id TEXT PRIMARY KEY,
  outgoing_entry_id TEXT NOT NULL UNIQUE REFERENCES journal_entries(id),
  incoming_entry_id TEXT NOT NULL UNIQUE REFERENCES journal_entries(id),
  from_account_id TEXT NOT NULL REFERENCES accounts(id),
  to_account_id TEXT NOT NULL REFERENCES accounts(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  business_days_apart INTEGER NOT NULL CHECK (business_days_apart >= 0),
  status TEXT NOT NULL CHECK (status IN ('PROPOSED', 'CONFIRMED', 'REJECTED')),
  created_at TEXT NOT NULL,
  decided_at TEXT,
  CHECK (outgoing_entry_id <> incoming_entry_id)
);

CREATE INDEX splits_account ON splits(account_id);
CREATE INDEX journal_entries_settled_date ON journal_entries(settled_date);
CREATE INDEX journal_entries_category ON journal_entries(category_id);
CREATE INDEX staging_events_account ON staging_events(account_id);
CREATE INDEX import_batches_account ON import_batches(account_id);
CREATE INDEX categories_parent ON categories(parent_id);
CREATE INDEX transfer_candidates_status ON transfer_candidates(status);

-- Cuenta puente de las transferencias confirmadas (decisión 7). Oculta en los listados.
INSERT INTO accounts (id, name, type, currency, opening_balance_cents, opening_date)
VALUES (${quote(TRANSFER_BRIDGE_ACCOUNT_ID)}, 'Transferencias internas', 'ASSET', 'EUR', 0, '2000-01-01');

${seedCategories}
`;

/**
 * Fase 3b: notificaciones del móvil y conciliación con el extracto. Solo añade: la base real tiene
 * trabajo del usuario.
 */
const V3 = `
-- Notificaciones (source = 'ANDROID'). La notificación completa se guarda para reprocesarla con
-- plantillas o tarjetas nuevas; la de un OTP, sin ningún texto (regla 21).
ALTER TABLE staging_events ADD COLUMN device TEXT;
ALTER TABLE staging_events ADD COLUMN package_name TEXT;
ALTER TABLE staging_events ADD COLUMN android_key TEXT;
-- SHA-256 del título y el texto: Android vuelve a publicar la misma notificación con otro id.
ALTER TABLE staging_events ADD COLUMN content_hash TEXT;
ALTER TABLE staging_events ADD COLUMN template_id TEXT;
-- Motivo de IGNORED o PENDING_REVIEW: OTP, HIDDEN_CONTENT, NOT_A_TRANSACTION, UNKNOWN_FORMAT, NO_ACCOUNT.
ALTER TABLE staging_events ADD COLUMN reason TEXT;
ALTER TABLE staging_events ADD COLUMN card_last4 TEXT;
ALTER TABLE staging_events ADD COLUMN card_alias TEXT;
ALTER TABLE staging_events ADD COLUMN posted_at TEXT;
ALTER TABLE staging_events ADD COLUMN notification_json TEXT;

CREATE UNIQUE INDEX staging_events_android_event ON staging_events(external_id)
  WHERE source = 'ANDROID';
CREATE INDEX staging_events_android_key ON staging_events(package_name, android_key);
CREATE INDEX staging_events_status ON staging_events(status);

-- Último lote recibido de cada móvil (GET /api/ingest/status).
CREATE TABLE ingest_devices (
  device TEXT PRIMARY KEY,
  last_received_at TEXT NOT NULL
);

-- Parejas borrador (notificación) ↔ asiento del extracto que decide una persona. El borrador se
-- borra al fundirse, así que no lleva clave ajena; una pareja rechazada no se vuelve a proponer.
CREATE TABLE reconcile_candidates (
  id TEXT PRIMARY KEY,
  draft_entry_id TEXT NOT NULL,
  bank_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  amount_cents INTEGER NOT NULL,
  days_apart INTEGER NOT NULL,
  similarity REAL NOT NULL CHECK (similarity >= 0 AND similarity <= 1),
  explanation TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PROPOSED', 'CONFIRMED', 'REJECTED')),
  created_at TEXT NOT NULL,
  decided_at TEXT,
  UNIQUE (draft_entry_id, bank_entry_id)
);
CREATE UNIQUE INDEX reconcile_candidates_one_proposed ON reconcile_candidates(draft_entry_id)
  WHERE status = 'PROPOSED';
CREATE INDEX reconcile_candidates_status ON reconcile_candidates(status);
`;

/** Fase 3e: efectivo. Solo añade. */
const V4 = `
-- PAIR: dos movimientos de cuentas propias (fase 2). CASH_WITHDRAWAL: retirada (o ingreso) de
-- efectivo en el banco; la pata de la cuenta efectivo es un borrador hasta que se confirma.
ALTER TABLE transfer_candidates ADD COLUMN kind TEXT NOT NULL DEFAULT 'PAIR'
  CHECK (kind IN ('PAIR', 'CASH_WITHDRAWAL'));
-- Categoría que pidió un pago en efectivo del móvil (source = 'CASH'), para reprocesarlo.
ALTER TABLE staging_events ADD COLUMN category_id TEXT;
CREATE UNIQUE INDEX staging_events_cash_event ON staging_events(external_id)
  WHERE source = 'CASH';
`;

/**
 * Fase 4a: Enable Banking. Solo añade. La sesión del banco no sirve sin la clave privada, que
 * nunca está en la base (R22).
 */
const V5 = `
-- Una conexión por banco (la nueva sustituye a la vieja al renovar).
CREATE TABLE bank_connections (
  aspsp TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- País del banco en Enable Banking (ES).
  country TEXT NOT NULL,
  session_id TEXT NOT NULL UNIQUE,
  valid_until TEXT NOT NULL,
  -- REVOKED o ERROR los pone la sincronización; EXPIRING y EXPIRED se calculan con valid_until.
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'ERROR')),
  -- [{uid, accountId|null, ibanLast4|null, name|null}]: accountId null = sin asociar.
  accounts_json TEXT NOT NULL DEFAULT '[]',
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Autorizaciones empezadas: state aleatorio de un solo uso y 15 min de vida.
CREATE TABLE bank_auth_requests (
  state TEXT PRIMARY KEY,
  aspsp TEXT NOT NULL,
  client TEXT NOT NULL CHECK (client IN ('MOBILE', 'WEB')),
  created_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX bank_auth_requests_aspsp ON bank_auth_requests(aspsp, created_at);

-- Una fila por ejecución de la sincronización: es el registro de los 14 días seguidos.
CREATE TABLE bank_sync_runs (
  id TEXT PRIMARY KEY,
  triggered_by TEXT NOT NULL CHECK (triggered_by IN ('SCHEDULED', 'STARTUP', 'MANUAL')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  result TEXT NOT NULL CHECK (result IN ('RUNNING', 'OK', 'PARTIAL', 'ERROR')),
  new_count INTEGER NOT NULL DEFAULT 0 CHECK (new_count >= 0),
  matched_count INTEGER NOT NULL DEFAULT 0 CHECK (matched_count >= 0),
  ignored_count INTEGER NOT NULL DEFAULT 0 CHECK (ignored_count >= 0),
  -- BankSyncAccountReport[] de @finanzas/schema/api (con el cuadre de saldo de cada cuenta).
  accounts_json TEXT NOT NULL DEFAULT '[]',
  error TEXT
);
CREATE INDEX bank_sync_runs_started ON bank_sync_runs(started_at);

-- Clave del movimiento entre sincronizaciones (entry_reference o transaction_id). Sin UNIQUE:
-- el emparejamiento de 4d decide qué hacer si el banco repite una.
CREATE INDEX staging_events_psd2_external ON staging_events(account_id, external_id)
  WHERE source = 'PSD2';
`;

/** Grupos nuevos de la migración 6 (los demás ya existían en la v2). */
const V6_GROUPS = ["casa", "ocio-suscripciones", "otros"];

/** Categoría de la v2 → grupo del que pasa a colgar en la migración 6. */
const V6_PARENTS: ReadonlyArray<[string, string]> = V6_CATEGORIES.flatMap((c) =>
  c.parentId !== undefined && V2_CATEGORIES.some((o) => o.id === c.id && o.parentId === undefined)
    ? [[c.id, c.parentId] as [string, string]]
    : [],
);

/**
 * Encargo 001, P0: categorías en dos niveles, 7 grupos de gasto. Solo toca filas de categorías
 * con los `id` por defecto; ningún asiento ni regla cambia de categoría (conservan el `id`). Lo
 * que el usuario ya cambió se respeta: un grupo que ya existe no se sobrescribe y una categoría
 * solo se cuelga de su grupo si hoy está en el primer nivel, no tiene hijas y el grupo es de su
 * mismo tipo, está en el primer nivel y no está archivado.
 */
const V6 = `
${V6_CATEGORIES.filter((c) => V6_GROUPS.includes(c.id))
  .map(
    (c) =>
      `INSERT OR IGNORE INTO categories (id, name, kind, parent_id, color, position) VALUES (${quote(c.id)}, ${quote(c.name)}, ${quote(c.kind)}, NULL, ${quote(c.color)}, 0);`,
  )
  .join("\n")}

${V6_PARENTS.map(
  ([child, group]) =>
    `UPDATE categories SET parent_id = ${quote(group)}
WHERE id = ${quote(child)} AND parent_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM categories h WHERE h.parent_id = ${quote(child)})
  AND EXISTS (SELECT 1 FROM categories g WHERE g.id = ${quote(group)} AND g.parent_id IS NULL
    AND g.archived = 0 AND g.kind = categories.kind);`,
).join("\n")}

UPDATE categories SET name = 'Varios' WHERE id = 'otros-gastos' AND name = 'Otros gastos';

UPDATE categories SET position = CASE id
${V6_CATEGORIES.map((c, i) => `  WHEN ${quote(c.id)} THEN ${i}`).join("\n")}
END
WHERE id IN (${V6_CATEGORIES.map((c) => quote(c.id)).join(", ")});
`;

/**
 * Encargo 001, P1: la IA categoriza lo que ninguna regla reconoce.
 *
 * - `journal_entries` se reconstruye para que el CHECK de `category_source` admita 'AI' (SQLite no
 *   cambia un CHECK con ALTER). Las claves ajenas están activas y no se pueden apagar dentro de la
 *   transacción, así que borrar la tabla arrastra en cascada sus apuntes y sus vínculos con la
 *   bandeja de entrada: se copian antes a tablas temporales y se reponen después. Las claves se
 *   comprueban al confirmar (`defer_foreign_keys`), cuando todo vuelve a estar en su sitio.
 * - `category_proposals`: lo que propone la IA (o, en P3, Claude por el MCP) para cada movimiento.
 *   Un movimiento sin categoría se manda a la IA solo si no tiene ninguna fila; un ERROR se
 *   reintenta como mucho 3 veces.
 * - `ai_usage`: gasto estimado de la IA por mes (el de la llamada), para el tope (H5).
 */
const V7 = `
PRAGMA defer_foreign_keys = ON;

CREATE TEMP TABLE m7_entries AS SELECT * FROM journal_entries;
CREATE TEMP TABLE m7_splits AS SELECT * FROM splits;
CREATE TEMP TABLE m7_links AS SELECT * FROM entry_staging_events;

DROP TABLE journal_entries;
CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('WITHDRAWAL', 'DEPOSIT', 'TRANSFER')),
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PENDING_REVIEW', 'POSTED', 'RECONCILED')),
  occurred_at TEXT NOT NULL,
  settled_date TEXT,
  description TEXT NOT NULL,
  payee_id TEXT,
  category_id TEXT REFERENCES categories(id),
  category_source TEXT CHECK (category_source IN ('RULE', 'MANUAL', 'AI')),
  rule_id TEXT REFERENCES rules(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  explanation TEXT
);
INSERT INTO journal_entries (id, type, status, occurred_at, settled_date, description, payee_id,
    category_id, category_source, rule_id, reviewed_at, explanation)
  SELECT id, type, status, occurred_at, settled_date, description, payee_id, category_id,
    category_source, rule_id, reviewed_at, explanation
  FROM m7_entries;
CREATE INDEX journal_entries_settled_date ON journal_entries(settled_date);
CREATE INDEX journal_entries_category ON journal_entries(category_id);

DELETE FROM splits;
INSERT INTO splits (entry_id, position, account_id, amount_cents, memo)
  SELECT entry_id, position, account_id, amount_cents, memo FROM m7_splits;
DELETE FROM entry_staging_events;
INSERT INTO entry_staging_events (entry_id, staging_event_id)
  SELECT entry_id, staging_event_id FROM m7_links;
DROP TABLE m7_entries;
DROP TABLE m7_splits;
DROP TABLE m7_links;

CREATE TABLE category_proposals (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  -- Comercio normalizado (normalizeMerchant): una llamada por comercio.
  merchant_key TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('AI', 'MCP')),
  status TEXT NOT NULL CHECK (status IN ('AUTO', 'PENDING', 'ACCEPTED', 'REJECTED', 'ERROR')),
  category_id TEXT,
  confidence REAL,
  explanation TEXT,
  -- Consultas que hizo a internet, en JSON (se enseñan en la cola).
  searches_json TEXT NOT NULL DEFAULT '[]',
  provider TEXT,
  model TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX category_proposals_entry ON category_proposals(entry_id);
CREATE INDEX category_proposals_status_merchant ON category_proposals(status, merchant_key);

CREATE TABLE ai_usage (
  -- YYYY-MM: el mes en que se hizo la llamada.
  month TEXT PRIMARY KEY,
  calls INTEGER NOT NULL DEFAULT 0,
  searches INTEGER NOT NULL DEFAULT 0,
  -- Millonésimas de euro (estimación con la tabla de precios).
  cost_micro_eur INTEGER NOT NULL DEFAULT 0
);
`;

/** Migración 8 (encargo 001, P3): reglas que propone Claude por el MCP (R16: solo propone). */
const V8 = `
CREATE TABLE rule_proposals (
  id TEXT PRIMARY KEY,
  match_json TEXT NOT NULL,
  category_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED')),
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX rule_proposals_status ON rule_proposals(status);
`;

/**
 * Migración 9 (encargo 002, P5): la frase del mes con IA. Una fila por día (`day` único, fecha de
 * Madrid): el escritor no vuelve a llamar a la IA el mismo día. `facts_json` guarda los hechos
 * (agregados, sin datos personales) con los que se escribió.
 */
const V9 = `
CREATE TABLE panel_sentences (
  id TEXT PRIMARY KEY,
  -- YYYY-MM-DD, fecha local de Madrid: una frase por día.
  day TEXT NOT NULL UNIQUE,
  month TEXT NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('AI', 'RULES')),
  facts_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX panel_sentences_month ON panel_sentences(month, day);
`;

/**
 * Migración 10 (encargo 003, P1): el fondo de MyInvestor. Todas las tablas del encargo de una vez
 * (P2 y P3 las usan): fondo, precios diarios, ejecuciones del precio, regla de aportación,
 * previstas, ajustes de participaciones, propuestas de reclasificación y pasos de datos. Más la
 * columna que enlaza la pata inferida de una transferencia con el asiento de origen. Solo crea
 * tablas y una columna: reclasificar el historial lo hace código (pasa por `assertBalanced`).
 */
const V10 = `
CREATE TABLE funds (
  id TEXT PRIMARY KEY,
  isin TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  cash_account_id TEXT NOT NULL REFERENCES accounts(id)
);
CREATE TABLE fund_prices (
  fund_id TEXT NOT NULL REFERENCES funds(id),
  date TEXT NOT NULL,
  -- Valor liquidativo en diezmilésimas de euro (14,3854 € = 143854).
  nav_e4 INTEGER NOT NULL CHECK (nav_e4 > 0),
  source TEXT NOT NULL CHECK (source IN ('YAHOO', 'FT', 'MANUAL')),
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (fund_id, date)
);
CREATE TABLE fund_price_runs (
  id TEXT PRIMARY KEY,
  fund_id TEXT NOT NULL,
  run_date TEXT NOT NULL,
  started_at TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('OK', 'NO_NEW', 'ERROR')),
  source TEXT,
  latest_date TEXT,
  error TEXT
);
CREATE TABLE fund_contribution_rules (
  id TEXT PRIMARY KEY,
  fund_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  -- 1 = lunes … 7 = domingo.
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  paused INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE fund_planned_buys (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES fund_contribution_rules(id),
  due_date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PLANNED', 'CONFIRMED', 'MISSED')),
  entry_id TEXT REFERENCES journal_entries(id),
  decided_at TEXT,
  dismissed_at TEXT,
  UNIQUE (rule_id, due_date)
);
CREATE TABLE fund_unit_adjustments (
  id TEXT PRIMARY KEY,
  fund_id TEXT NOT NULL,
  as_of TEXT NOT NULL,
  units_e6 INTEGER NOT NULL CHECK (units_e6 >= 0),
  computed_units_e6 INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE fund_reclass_proposals (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL UNIQUE REFERENCES journal_entries(id),
  status TEXT NOT NULL CHECK (status IN ('PROPOSED', 'ACCEPTED', 'REJECTED')),
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE TABLE data_steps (
  name TEXT PRIMARY KEY,
  done_at TEXT NOT NULL,
  detail TEXT
);
ALTER TABLE journal_entries ADD COLUMN inferred_from_entry_id TEXT REFERENCES journal_entries(id);
`;

/** El grupo de gasto «Préstamos» (migración 11): cada préstamo cuelga de él con su propia categoría. */
export const LOAN_GROUP: SeedCategory = {
  id: "prestamos",
  name: "Préstamos",
  kind: "EXPENSE",
  color: "#455a64",
};

/**
 * Migración 11 (encargo 006, P2): deudas y patrimonio. Todas las tablas del encargo de una vez
 * (P3-P5 las usan): préstamos, tramos de comisión, eventos que rehacen el cuadro, pagos y avisos,
 * reglas «concepto → cuenta» (la del 003 y la de los PIAS) y valores puestos a mano. Más tres
 * semillas: el grupo de gasto «Préstamos», la cuenta interna `loan-equity` (contrapartida de las
 * aperturas y los ajustes de saldo; archivada, no sale en ningún listado) y las dos reglas de
 * transferencia. Solo crea tablas y filas sueltas: no toca ningún asiento.
 */
const V11 = `
CREATE TABLE loans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  lender TEXT NOT NULL,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
  pay_account_id TEXT NOT NULL REFERENCES accounts(id),
  category_id TEXT NOT NULL REFERENCES categories(id),
  principal_cents INTEGER NOT NULL CHECK (principal_cents > 0),
  signed_on TEXT NOT NULL,
  first_due_on TEXT NOT NULL,
  term_months INTEGER NOT NULL CHECK (term_months BETWEEN 1 AND 480),
  -- Tipo en millonésimas: 2,35 % = 23500.
  rate_e6 INTEGER NOT NULL CHECK (rate_e6 >= 0),
  due_rule TEXT NOT NULL CHECK (due_rule IN ('EOM', 'DAY')),
  due_day INTEGER,
  business_day TEXT NOT NULL CHECK (business_day IN ('PREVIOUS', 'NONE')),
  day_count TEXT NOT NULL CHECK (day_count IN ('30_360', 'ACT_365')),
  adjustment TEXT NOT NULL CHECK (adjustment IN ('NONE', 'WITH_FIRST', 'SEPARATE')),
  concept_pattern TEXT NOT NULL,
  -- Mi parte en puntos básicos: 10000 = 100 %.
  share_bp INTEGER NOT NULL DEFAULT 10000 CHECK (share_bp BETWEEN 1 AND 10000),
  compensation_pattern TEXT,
  compensation_name TEXT,
  created_at TEXT NOT NULL,
  closed_on TEXT
);
CREATE TABLE loan_fee_tiers (
  loan_id TEXT NOT NULL REFERENCES loans(id),
  position INTEGER NOT NULL,
  pct_e6 INTEGER NOT NULL CHECK (pct_e6 >= 0),
  basis TEXT NOT NULL CHECK (basis IN ('YEARS_SINCE_SIGNING', 'TIME_REMAINING')),
  from_months INTEGER NOT NULL DEFAULT 0,
  to_months INTEGER,
  is_max INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (loan_id, position)
);
CREATE TABLE loan_events (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL REFERENCES loans(id),
  kind TEXT NOT NULL CHECK (kind IN ('RATE_CHANGE', 'PREPAYMENT', 'BALANCE_SET')),
  effective_on TEXT NOT NULL,
  installment INTEGER,
  rate_e6 INTEGER,
  amount_cents INTEGER,
  mode TEXT CHECK (mode IN ('REDUCE_PAYMENT', 'REDUCE_TERM')),
  entry_id TEXT REFERENCES journal_entries(id),
  created_at TEXT NOT NULL
);
CREATE INDEX loan_events_loan ON loan_events(loan_id);
CREATE TABLE loan_payments (
  entry_id TEXT PRIMARY KEY REFERENCES journal_entries(id),
  loan_id TEXT NOT NULL REFERENCES loans(id),
  kind TEXT NOT NULL CHECK (kind IN ('OPENING', 'BALANCE_SET', 'INSTALLMENT', 'PREPAYMENT', 'INTEREST', 'COMPENSATION')),
  installment INTEGER,
  due_on TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE loan_review_items (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL REFERENCES loans(id),
  entry_id TEXT REFERENCES journal_entries(id),
  kind TEXT NOT NULL CHECK (kind IN ('UNMATCHED', 'MISSED', 'RECLASSIFY')),
  due_on TEXT,
  expected_cents INTEGER,
  explanation TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'RESOLVED')),
  resolution TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  UNIQUE (loan_id, kind, entry_id, due_on)
);
CREATE TABLE transfer_rules (
  id TEXT PRIMARY KEY,
  pattern TEXT NOT NULL,
  from_bank TEXT NOT NULL DEFAULT 'bbva',
  to_account_id TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (pattern, to_account_id)
);
CREATE TABLE valuations (
  id TEXT PRIMARY KEY,
  -- 'home' o 'account:<id de la cuenta>'.
  target TEXT NOT NULL,
  value_cents INTEGER NOT NULL CHECK (value_cents >= 0),
  as_of TEXT NOT NULL,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO categories (id, name, kind, parent_id, color, position)
VALUES (${quote(LOAN_GROUP.id)}, ${quote(LOAN_GROUP.name)}, ${quote(LOAN_GROUP.kind)}, NULL,
  ${quote(LOAN_GROUP.color)}, (SELECT COALESCE(MAX(position), 0) + 1 FROM categories));

INSERT OR IGNORE INTO accounts (id, name, type, currency, opening_balance_cents, opening_date, archived)
VALUES ('loan-equity', 'Contrapartida de préstamos', 'REVENUE', 'EUR', 0, '2000-01-01', 1);

INSERT INTO transfer_rules (id, pattern, from_bank, to_account_id, active, created_at)
VALUES ('tr_inversion', 'inversion', 'bbva', 'myinvestor-cuenta', 1, '2026-11-12T00:00:00.000Z');
INSERT INTO transfer_rules (id, pattern, from_bank, to_account_id, active, created_at)
VALUES ('tr_pias', 'cuotas sucesivas', 'bbva', 'bbva-pias',
  CASE WHEN EXISTS (SELECT 1 FROM accounts WHERE id = 'bbva-pias') THEN 1 ELSE 0 END,
  '2026-11-12T00:00:00.000Z');
`;

/**
 * Migración 12 (encargo 003, P5, H4b): el ajuste a mano de las participaciones admite, opcional, lo
 * invertido real a esa fecha. `NULL` = el ajuste no trae ese dato. Solo añade una columna: no toca
 * ningún asiento.
 */
const V12 = `
ALTER TABLE fund_unit_adjustments ADD COLUMN invested_cents INTEGER CHECK (invested_cents IS NULL OR invested_cents >= 0);
`;

/**
 * Migración 13 (encargo 007, P2): Recibos y recurrentes. Cuatro tablas sueltas: las plantillas de
 * los recibos que el usuario ha aceptado, las claves de origen con que se reconocen sus cargos, lo
 * que descartó («No es un recibo») y la nómina que eligió a mano. Un recibo no es un asiento: nada
 * de esto toca `journal_entries` ni `splits`, y todo lo demás (propuestas, estado del mes,
 * subidas) se calcula al leer.
 */
const V13 = `
CREATE TABLE bills (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('BILL', 'OWN_TRANSFER')),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  period TEXT NOT NULL CHECK (period IN ('MONTHLY', 'BIMONTHLY', 'QUARTERLY', 'SEMIANNUAL', 'ANNUAL')),
  anchor_on TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  variable INTEGER NOT NULL DEFAULT 0,
  origin TEXT NOT NULL CHECK (origin IN ('DETECTED', 'MANUAL')),
  paused_on TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE bill_keys (
  bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  band_cents INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bill_id, key, band_cents)
);
CREATE TABLE bill_dismissals (
  key TEXT NOT NULL,
  band_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (key, band_cents)
);
CREATE TABLE bill_payday (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  key TEXT NOT NULL,
  chosen_at TEXT NOT NULL
);
`;

/**
 * Migración 14 (encargo 006, P9): un préstamo puede ser la deuda de la vivienda (la hipoteca). Solo
 * añade una columna con 0 por defecto: no toca ningún asiento ni el saldo de nadie.
 */
const V14 = `
ALTER TABLE loans ADD COLUMN secures_home INTEGER NOT NULL DEFAULT 0 CHECK (secures_home IN (0, 1));
`;

/**
 * V15 (encargo 008, Avisos y resumen): los hechos de cada aviso (con su clave única, para no
 * repetir nunca), una fila por pasada (con la instantánea de patrimonio para los hitos), los
 * resúmenes semanales, las notificaciones dadas (el máximo al día) y los ajustes. Solo tablas
 * nuevas: no toca ningún asiento ni el saldo de nadie.
 */
const V15 = `
CREATE TABLE alerts (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('PACE', 'BILL_LATE', 'BILL_UP', 'PAYDAY_SHORT', 'SAVINGS_RATE', 'IDLE_MONEY', 'MILESTONE')),
  level TEXT NOT NULL CHECK (level IN ('IMPORTANT', 'INFO')),
  state TEXT NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN', 'RESOLVED', 'DISMISSED')),
  facts_json TEXT NOT NULL,
  created_on TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  dismissed_at TEXT,
  notified_at TEXT
);
CREATE INDEX alerts_state ON alerts (state, level, created_on);
CREATE TABLE alert_runs (
  day TEXT PRIMARY KEY,
  ran_at TEXT NOT NULL,
  created INTEGER NOT NULL,
  resolved INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL
);
CREATE TABLE weekly_summaries (
  week_start TEXT PRIMARY KEY,
  facts_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  notified_at TEXT
);
CREATE TABLE alert_notifications (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('ALERTS', 'WEEK')),
  sent_at TEXT NOT NULL,
  alert_ids TEXT NOT NULL
);
CREATE INDEX alert_notifications_day ON alert_notifications (day, kind);
CREATE TABLE alert_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

/**
 * Migración 16 (encargo 009, P2): la parte escrita del perfil del asistente. Una sola fila (sin
 * fila = sin texto). La parte generada no se guarda: se calcula al pedirla.
 */
const V16 = `
CREATE TABLE assistant_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  written TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

/**
 * Migración 17 (encargo 010, P2): los ajustes de la app (una sola fila: sin fila = valores por
 * defecto), los objetivos de ahorro (borrado lógico) y los dos tipos de aviso nuevos del techo y de
 * la cuenta común. SQLite no cambia un CHECK: `alerts` se rehace (crear, copiar con sus `id`, borrar,
 * renombrar y volver a crear el índice). Ningún aviso se pierde; no toca asientos ni saldos. Las
 * tablas de los objetivos se crean ya aquí para que haya un solo despliegue con migración.
 */
const V17 = `
CREATE TABLE app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  target_cents INTEGER NOT NULL CHECK (target_cents > 0),
  saved_cents INTEGER NOT NULL DEFAULT 0 CHECK (saved_cents >= 0),
  due_on TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE TABLE alerts_v17 (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('PACE', 'BILL_LATE', 'BILL_UP', 'PAYDAY_SHORT', 'SAVINGS_RATE', 'IDLE_MONEY', 'MILESTONE', 'SPEND_CAP', 'GOALS_OVERUSED')),
  level TEXT NOT NULL CHECK (level IN ('IMPORTANT', 'INFO')),
  state TEXT NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN', 'RESOLVED', 'DISMISSED')),
  facts_json TEXT NOT NULL,
  created_on TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  dismissed_at TEXT,
  notified_at TEXT
);
INSERT INTO alerts_v17 (id, key, type, level, state, facts_json, created_on, created_at, resolved_at, dismissed_at, notified_at)
  SELECT id, key, type, level, state, facts_json, created_on, created_at, resolved_at, dismissed_at, notified_at FROM alerts;
DROP TABLE alerts;
ALTER TABLE alerts_v17 RENAME TO alerts;
CREATE INDEX alerts_state ON alerts (state, level, created_on);
`;

/**
 * V18 (encargo 011, H1): un solo grupo «Préstamos». La categoría antigua `prestamo` (hoja de gasto
 * sin padre, con ese mismo nombre) pasa a «Otros préstamos» dentro del grupo `prestamos`. Solo si
 * nadie la tocó: sin renombrar, sin hijas, de gasto y con el grupo presente. No toca `entries`,
 * `postings` ni `rules`: lo que apuntaba a `prestamo` sigue apuntando.
 */
const V18 = `
UPDATE categories
SET parent_id = 'prestamos',
    name = 'Otros préstamos',
    position = (SELECT COALESCE(MAX(position), 0) + 1 FROM categories WHERE parent_id = 'prestamos')
WHERE id = 'prestamo'
  AND parent_id IS NULL
  AND name = 'Préstamos'
  AND kind = 'EXPENSE'
  AND NOT EXISTS (SELECT 1 FROM categories WHERE parent_id = 'prestamo')
  AND EXISTS (SELECT 1 FROM categories WHERE id = 'prestamos' AND parent_id IS NULL);
`;

/**
 * V19 (encargo 011, H2): los nombres de recibo ya guardados pierden las palabras repetidas
 * seguidas. Usa la función SQL `collapse_repeats` (db.ts, que no se quita nunca). Un nombre que el
 * usuario escribió a mano conserva sus mayúsculas: solo cambia la repetición.
 */
const V19 = `
UPDATE bills SET name = collapse_repeats(name) WHERE collapse_repeats(name) <> name AND collapse_repeats(name) <> '';
`;

/**
 * V20 (encargo 014). Todo el esquema del encargo en una sola migración:
 *
 * - `bills.category_id`: la categoría de un recibo (opcional). Suscripción = recibo de la categoría
 *   `suscripciones`. No es clave ajena dura para que fusionar o borrar una categoría no falle por un
 *   recibo: la fusión la mueve y la lectura ignora un id que ya no existe.
 * - `reimbursements`: devoluciones enganchadas a un gasto (un Bizum que devuelve mi parte). Une dos
 *   asientos ya asentados por unos céntimos; no toca importes ni saldos. Si se borra un asiento, se
 *   van sus enganches.
 * - Solo en una base vacía (sin asientos, reglas, propuestas, préstamos ni recibos): el árbol de la
 *   migración 6 se cambia por `DEFAULT_CATEGORIES` (13 categorías). Una base con datos no se toca:
 *   la suya se ordena con `--simplify-categories`, que fusiona por nombre.
 */
const V20 = `
ALTER TABLE bills ADD COLUMN category_id TEXT;

-- Reclasificar con la lista corta: una propuesta de la IA caducada no impide volver a mandarla.
ALTER TABLE category_proposals ADD COLUMN superseded_at TEXT;

CREATE TABLE reimbursements (
  id TEXT PRIMARY KEY,
  income_entry_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  expense_entry_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  created_at TEXT NOT NULL,
  UNIQUE (income_entry_id, expense_entry_id),
  CHECK (income_entry_id <> expense_entry_id)
);
CREATE INDEX reimbursements_expense ON reimbursements(expense_entry_id);

CREATE TEMP TABLE m20_fresh AS SELECT (
  NOT EXISTS (SELECT 1 FROM journal_entries)
  AND NOT EXISTS (SELECT 1 FROM rules)
  AND NOT EXISTS (SELECT 1 FROM rule_proposals)
  AND NOT EXISTS (SELECT 1 FROM category_proposals)
  AND NOT EXISTS (SELECT 1 FROM staging_events WHERE category_id IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM loans)
  AND NOT EXISTS (SELECT 1 FROM bills)
) AS fresh;

DELETE FROM categories
WHERE (SELECT fresh FROM m20_fresh) = 1 AND id <> ${quote(LOAN_GROUP.id)} AND parent_id IS NOT NULL;
DELETE FROM categories
WHERE (SELECT fresh FROM m20_fresh) = 1 AND id <> ${quote(LOAN_GROUP.id)};

${DEFAULT_CATEGORIES.filter((c) => c.id !== LOAN_GROUP.id)
  .map(
    (c) =>
      `INSERT INTO categories (id, name, kind, parent_id, color, position) SELECT ${quote(c.id)}, ${quote(c.name)}, ${quote(c.kind)}, ${c.parentId ? quote(c.parentId) : "NULL"}, ${quote(c.color)}, 0 WHERE (SELECT fresh FROM m20_fresh) = 1;`,
  )
  .join("\n")}

UPDATE categories SET position = CASE id
${DEFAULT_CATEGORIES.map((c, i) => `  WHEN ${quote(c.id)} THEN ${i}`).join("\n")}
END
WHERE (SELECT fresh FROM m20_fresh) = 1 AND id IN (${DEFAULT_CATEGORIES.map((c) => quote(c.id)).join(", ")});

DROP TABLE m20_fresh;
`;

/**
 * Migración 21 (encargo 018): las cuentas dadas de alta desde la app. Cada una guarda su plantilla
 * (la entidad), los formatos de extracto que admite y cómo sabe su saldo de inicio: a una fecha de
 * corte (`CUTOFF`) o con el primer extracto (`FROM_EXTRACT`, pendiente hasta que llega:
 * `opening_resolved_at` vacío). Solo añade una tabla: no toca ninguna cuenta ni asiento.
 */
const V21 = `
CREATE TABLE account_setup (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  template TEXT NOT NULL,
  parsers_json TEXT,
  opening_kind TEXT NOT NULL CHECK (opening_kind IN ('CUTOFF', 'FROM_EXTRACT')),
  opening_resolved_at TEXT,
  created_at TEXT NOT NULL
);
`;

// Encargo 019: los últimos dígitos de una cuenta de la app, para reconocer sus extractos sin IBAN.
const V22 = `
ALTER TABLE account_setup ADD COLUMN digits TEXT;
`;

/**
 * Migración 23 (encargo 020). Solo añade dos columnas:
 *
 * - `journal_entries.excluded_at`: el movimiento está fuera del análisis (cuándo se sacó). No cuenta
 *   en ingresos ni gastos (`ledgerRows`), pero sí en saldos, patrimonio y conciliación.
 * - `accounts.position`: el orden en que se ven las cuentas. Las que ya hay conservan el de hoy (por
 *   id); una cuenta nueva llega sin posición y se ve al final.
 */
const V23 = `
ALTER TABLE journal_entries ADD COLUMN excluded_at TEXT;
ALTER TABLE accounts ADD COLUMN position INTEGER;
UPDATE accounts SET position = (SELECT COUNT(*) FROM accounts a WHERE a.id < accounts.id);
`;

/**
 * Migración 24 (encargo 021): cualquier banco de Enable Banking, y dos conexiones del mismo banco.
 * Solo añade columnas. `bank_connections.aspsp` pasa a ser el identificador de la conexión (la que
 * ya había sigue siendo `bbva`; otra del mismo banco sería `bbva-2`), y el banco está en `name` y
 * `country`, que ya existían.
 *
 * - `bank_connections.label`: de quién es, para distinguir dos del mismo banco.
 * - `bank_auth_requests.bank_name`, `bank_country` y `label`: el banco que se está autorizando,
 *   porque una conexión nueva aún no tiene fila.
 */
const V24 = `
ALTER TABLE bank_connections ADD COLUMN label TEXT;
ALTER TABLE bank_auth_requests ADD COLUMN bank_name TEXT;
ALTER TABLE bank_auth_requests ADD COLUMN bank_country TEXT;
ALTER TABLE bank_auth_requests ADD COLUMN label TEXT;
`;

/**
 * Encargo 021, la vivienda que se actualiza sola. Solo añade:
 * - `valuations.source`: `MANUAL` (lo de siempre) o `ESTIMATED` (con el índice del INE), y
 *   `valuations.quarter`, el trimestre del índice de un valor estimado.
 * - `home_estimate`: una sola fila con si está encendida, la comunidad y la última consulta.
 * - `ine_ipv`: la serie del índice que se ha leído, en milésimas, para no depender de que el INE
 *   conteste cada día.
 */
const V25 = `
ALTER TABLE valuations ADD COLUMN source TEXT NOT NULL DEFAULT 'MANUAL'
  CHECK (source IN ('MANUAL', 'ESTIMATED'));
ALTER TABLE valuations ADD COLUMN quarter TEXT;
CREATE TABLE home_estimate (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  region TEXT,
  waiting_base INTEGER NOT NULL DEFAULT 0 CHECK (waiting_base IN (0, 1)),
  last_check_date TEXT,
  last_check_ok INTEGER,
  last_check_error TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE ine_ipv (
  series TEXT NOT NULL,
  quarter TEXT NOT NULL,
  value_e3 INTEGER NOT NULL CHECK (value_e3 > 0),
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (series, quarter)
);
`;

export const MIGRATIONS: readonly Migration[] = [
  { version: 2, name: "Esquema v2: categorías, reglas, revisión y transferencias", sql: V2 },
  { version: 3, name: "Notificaciones del móvil y conciliación con el extracto", sql: V3 },
  { version: 4, name: "Efectivo: pagos del móvil y retiradas de cajero", sql: V4 },
  { version: 5, name: "Enable Banking: conexiones, autorizaciones y sincronizaciones", sql: V5 },
  { version: 6, name: "Categorías en dos niveles: 7 grupos de gasto", sql: V6 },
  { version: 7, name: "IA: origen AI, propuestas de categoría y gasto del mes", sql: V7 },
  { version: 8, name: "MCP: propuestas de reglas de Claude", sql: V8 },
  { version: 9, name: "Panel: frase del mes con IA", sql: V9 },
  { version: 10, name: "Fondo de MyInvestor: precios, aportaciones y pasos de datos", sql: V10 },
  {
    version: 11,
    name: "Deudas y patrimonio: préstamos, reglas de transferencia y valores",
    sql: V11,
  },
  { version: 12, name: "Fondo de MyInvestor: lo invertido real en el ajuste", sql: V12 },
  { version: 13, name: "Recibos y recurrentes: plantillas, claves, descartes y nómina", sql: V13 },
  { version: 14, name: "Préstamos: la deuda de la vivienda", sql: V14 },
  { version: 15, name: "Avisos y resumen: avisos, pasadas, resúmenes y ajustes", sql: V15 },
  { version: 16, name: "Asistente: la parte escrita del perfil", sql: V16 },
  { version: 17, name: "Ajustes de la app, objetivos y avisos de techo y cuenta común", sql: V17 },
  {
    version: 18,
    name: "Préstamos: la categoría antigua pasa a «Otros préstamos» dentro del grupo",
    sql: V18,
  },
  { version: 19, name: "Recibos: nombres sin palabras repetidas", sql: V19 },
  {
    version: 20,
    name: "Escritorio y datos: 13 categorías, recibos con categoría y devoluciones",
    sql: V20,
  },
  { version: 21, name: "Empezar de cero: cuentas dadas de alta desde la app", sql: V21 },
  { version: 22, name: "Cuentas: últimos dígitos para reconocer sus extractos", sql: V22 },
  { version: 23, name: "Movimientos fuera del análisis y orden de las cuentas", sql: V23 },
  { version: 24, name: "Bancos: cualquiera de la lista y dos del mismo banco", sql: V24 },
  { version: 25, name: "Vivienda: valor estimado con el índice del INE", sql: V25 },
];

/** Versión de esquema que espera esta versión de la aplicación. */
export const SCHEMA_VERSION = MIGRATIONS.at(-1)?.version ?? 0;
