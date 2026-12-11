/**
 * Propuestas de Claude por el MCP (encargo 001, P3; regla 16: el MCP solo propone).
 *
 * - Categoría y petición de revisión: una fila de `category_proposals` con `source = 'MCP'` y
 *   estado `PENDING`. No toca el asiento: la categoría solo cambia cuando el usuario la acepta
 *   (`acceptProposal`, la misma lógica que una corrección, que crea la regla).
 * - Regla: una fila de `rule_proposals` en `PENDING`. Aceptarla crea la regla con la lógica de
 *   `POST /api/rules`.
 *
 * Una propuesta nueva de Claude para un movimiento sustituye a la que tuviera pendiente: en la
 * cola solo se ve la última.
 */
import { normalizeMerchant } from "@finanzas/categorizer";
import type { Rule } from "@finanzas/schema";
import { Rule as RuleSchema } from "@finanzas/schema";
import type {
  CorrectionResponse,
  FlagRequest,
  McpEntryProposal,
  ProposalsResponse,
  ProposeCategoryRequest,
  ProposeRuleRequest,
  RuleProposal,
} from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { assignableCategory, fittingCategory } from "./categories";
import { getEntryRow, getEntrySummary, IN_PROPOSED_PAIR_SQL, selectEntryRows } from "./entries";
import { conflict, notFound } from "./errors";
import { acceptProposal } from "./review";
import { createRule } from "./rules";

interface Ctx {
  id: string;
  now: string;
}

interface EntryProposalRow {
  id: string;
  entry_id: string;
  category_id: string | null;
  explanation: string | null;
  status: "PENDING" | "ACCEPTED" | "REJECTED";
  created_at: string;
}

interface RuleProposalRow {
  id: string;
  match_json: string;
  category_id: string;
  reason: string;
  status: "PENDING" | "ACCEPTED" | "REJECTED";
  created_at: string;
}

const toEntryProposal = (db: Db, r: EntryProposalRow): McpEntryProposal => ({
  id: r.id,
  kind: r.category_id === null ? "FLAG" : "CATEGORY",
  categoryId: r.category_id,
  reason: r.explanation ?? "",
  status: r.status,
  createdAt: r.created_at,
  entry: getEntrySummary(db, r.entry_id),
});

const toRuleProposal = (r: RuleProposalRow): RuleProposal => ({
  id: r.id,
  match: RuleSchema.shape.match.parse(JSON.parse(r.match_json)),
  categoryId: r.category_id,
  reason: r.reason,
  status: r.status,
  createdAt: r.created_at,
});

const ENTRY_PROPOSAL_SELECT = `SELECT id, entry_id, category_id, explanation, status, created_at
  FROM category_proposals WHERE source = 'MCP'`;

function getEntryProposal(db: Db, id: string): EntryProposalRow {
  const row = db.prepare(`${ENTRY_PROPOSAL_SELECT} AND id = ?`).get(id) as
    | EntryProposalRow
    | undefined;
  if (!row) throw notFound("Esa propuesta de Claude no existe.");
  return row;
}

function getRuleProposal(db: Db, id: string): RuleProposalRow {
  const row = db.prepare("SELECT * FROM rule_proposals WHERE id = ?").get(id) as
    | RuleProposalRow
    | undefined;
  if (!row) throw notFound("Esa propuesta de regla no existe.");
  return row;
}

const alreadyResolved = () => conflict("Esa propuesta ya está resuelta: recarga la cola.");

/** El movimiento existe y admite categoría (no es una transferencia ni está en una propuesta). */
function proposableEntry(db: Db, entryId: string) {
  const row = getEntryRow(db, entryId);
  if (row.type === "TRANSFER") {
    throw conflict("Es una transferencia entre cuentas propias: no lleva categoría.");
  }
  if (selectEntryRows(db, `e.id = ? AND ${IN_PROPOSED_PAIR_SQL}`, [entryId]).length > 0) {
    throw conflict("Está en una transferencia propuesta: hay que confirmarla o rechazarla antes.");
  }
  if (row.excluded_at !== null) {
    throw conflict("Está fuera del análisis: no hace falta categorizarlo.");
  }
  if (row.category_from !== null) {
    throw conflict("Está atado como devolución de un gasto y lleva su categoría.");
  }
  return row;
}

function insertEntryProposal(
  db: Db,
  entryId: string,
  description: string,
  categoryId: string | null,
  reason: string,
  ctx: Ctx,
): McpEntryProposal {
  db.prepare(
    `UPDATE category_proposals SET status = 'REJECTED', resolved_at = ?
     WHERE source = 'MCP' AND status = 'PENDING' AND entry_id = ?`,
  ).run(ctx.now, entryId);
  db.prepare(
    `INSERT INTO category_proposals (id, entry_id, merchant_key, source, status, category_id,
       explanation, created_at)
     VALUES (?, ?, ?, 'MCP', 'PENDING', ?, ?, ?)`,
  ).run(ctx.id, entryId, normalizeMerchant(description), categoryId, reason, ctx.now);
  return toEntryProposal(db, getEntryProposal(db, ctx.id));
}

/** `POST /api/proposals/category`: deja la propuesta pendiente; el asiento no cambia. */
export function proposeCategory(
  db: Db,
  request: ProposeCategoryRequest,
  ctx: Ctx,
): McpEntryProposal {
  const row = proposableEntry(db, request.entryId);
  fittingCategory(db, request.categoryId, row.amount_cents);
  if (row.category_id === request.categoryId) {
    throw conflict("El movimiento ya tiene esa categoría: no hay nada que proponer.");
  }
  return insertEntryProposal(
    db,
    request.entryId,
    row.description,
    request.categoryId,
    request.reason,
    ctx,
  );
}

/** `POST /api/proposals/flag`: Claude pide que se revise; el asiento no cambia. */
export function flagEntry(db: Db, request: FlagRequest, ctx: Ctx): McpEntryProposal {
  const row = proposableEntry(db, request.entryId);
  return insertEntryProposal(db, request.entryId, row.description, null, request.reason, ctx);
}

/** `POST /api/proposals/rule`: deja la regla propuesta; no se crea ninguna regla. */
export function proposeRule(db: Db, request: ProposeRuleRequest, ctx: Ctx): RuleProposal {
  assignableCategory(db, request.categoryId);
  db.prepare(
    `INSERT INTO rule_proposals (id, match_json, category_id, reason, status, created_at)
     VALUES (?, ?, ?, ?, 'PENDING', ?)`,
  ).run(ctx.id, JSON.stringify(request.match), request.categoryId, request.reason, ctx.now);
  return toRuleProposal(getRuleProposal(db, ctx.id));
}

/** `GET /api/proposals`: lo pendiente de Claude, lo más nuevo primero. */
export function listProposals(db: Db): ProposalsResponse {
  const entries = (
    db
      .prepare(`${ENTRY_PROPOSAL_SELECT} AND status = 'PENDING' ORDER BY created_at DESC, id DESC`)
      .all() as unknown as EntryProposalRow[]
  ).map((r) => toEntryProposal(db, r));
  const rules = (
    db
      .prepare(
        "SELECT * FROM rule_proposals WHERE status = 'PENDING' ORDER BY created_at DESC, id DESC",
      )
      .all() as unknown as RuleProposalRow[]
  ).map(toRuleProposal);
  return { entries, rules };
}

/**
 * `POST /api/proposals/category/:id/accept`: pone la categoría como una corrección (crea la regla
 * del comercio) y la propuesta pasa a `ACCEPTED`. Solo para propuestas de categoría.
 */
export function acceptEntryProposal(
  db: Db,
  id: string,
  options: { now: string; newRuleId: () => string },
): CorrectionResponse {
  const row = getEntryProposal(db, id);
  if (row.status !== "PENDING") throw alreadyResolved();
  if (row.category_id === null) {
    throw conflict("Es una petición de revisión, no propone categoría: descártala o corrígelo.");
  }
  return acceptProposal(db, id, options);
}

/** `POST /api/proposals/category/:id/reject`: la propuesta (o petición de revisión) se descarta. */
export function rejectEntryProposal(db: Db, id: string, now: string): McpEntryProposal {
  const row = getEntryProposal(db, id);
  if (row.status !== "PENDING") throw alreadyResolved();
  db.prepare("UPDATE category_proposals SET status = 'REJECTED', resolved_at = ? WHERE id = ?").run(
    now,
    id,
  );
  return toEntryProposal(db, getEntryProposal(db, id));
}

/** `POST /api/proposals/rule/:id/accept`: crea la regla (como `POST /api/rules`). */
export function acceptRuleProposal(
  db: Db,
  id: string,
  ctx: Ctx,
): { rule: Rule; proposal: RuleProposal } {
  const row = getRuleProposal(db, id);
  if (row.status !== "PENDING") throw alreadyResolved();
  const proposal = toRuleProposal(row);
  const rule = createRule(
    db,
    { match: proposal.match, action: { categoryId: proposal.categoryId } },
    ctx,
  );
  db.prepare("UPDATE rule_proposals SET status = 'ACCEPTED', resolved_at = ? WHERE id = ?").run(
    ctx.now,
    id,
  );
  return { rule, proposal: toRuleProposal(getRuleProposal(db, id)) };
}

/** `POST /api/proposals/rule/:id/reject`. */
export function rejectRuleProposal(db: Db, id: string, now: string): RuleProposal {
  const row = getRuleProposal(db, id);
  if (row.status !== "PENDING") throw alreadyResolved();
  db.prepare("UPDATE rule_proposals SET status = 'REJECTED', resolved_at = ? WHERE id = ?").run(
    now,
    id,
  );
  return toRuleProposal(getRuleProposal(db, id));
}
