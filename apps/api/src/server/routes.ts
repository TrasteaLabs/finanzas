/**
 * Endpoints de la fase 2 (tabla de 2c). Cada cuerpo y cada respuesta se validan con los esquemas
 * de `@finanzas/schema/api` (regla 14). Las escrituras van en una transacción.
 */

import { randomUUID } from "node:crypto";
import { addDays } from "@finanzas/ledger-engine";
import { localDate } from "@finanzas/panel";
import type { NotificationTemplate } from "@finanzas/parsers/notifications";
import {
  AccountCreate,
  AccountPatch,
  AdjustmentPreview,
  AdjustmentRequest,
  AlertSettings,
  AlertsResponse,
  AlertView,
  AppSettings,
  AppSettingsPut,
  AssistantProfile,
  AssistantProfilePut,
  BalanceSetRequest,
  BillDetail,
  BillProposal,
  BillsMonth,
  CreateBillRequest,
  DismissProposalRequest,
  DryRunResult,
  EditLoanRequest,
  EditLoanResult,
  FundResponse,
  GoalInput,
  GoalMove,
  GoalPatch,
  GoalView,
  HomeEstimate,
  LoanDetail,
  LoanInput,
  LoanPreview,
  LoanSummary,
  MergeBillRequest,
  NetWorthResponse,
  NotificationResponse,
  NotifiedBody,
  PatchBillRequest,
  PauseContributionRule,
  PaydayRequest,
  Period,
  PeriodQuery,
  PlanResponse,
  PutContributionRule,
  PutHomeEstimate,
  PutTransferRule,
  RateChangeRequest,
  RateChangeResult,
  RecomputeResult,
  ResolveLoanItem,
  SetSecuresHome,
  SetupPut,
  SimulateRequest,
  SimulateResult,
  TransferRule,
  TransferRulesResponse,
  Valuation,
  ValuationInfo,
  ValuationTarget,
  WeekSummary,
} from "@finanzas/schema";
import {
  AcceptBatchRequest,
  AcceptBatchResponse,
  AcceptProposalResponse,
  AcceptRuleProposalResponse,
  AccountOrderRequest,
  AccountSummary,
  AccountsResponse,
  ApplyRuleResponse,
  BillsQuery,
  CategoriesResponse,
  CategoryResponse,
  ConfirmExactTransfersResponse,
  CorrectionResponse,
  CorrectRequest,
  CreateCategoryRequest,
  CreateReimbursementRequest,
  CreateRuleRequest,
  DashboardQuery,
  DashboardResponse,
  DryRunQuery,
  EntriesCsvQuery,
  EntriesQuery,
  EntriesResponse,
  EntryDetail,
  EntryProposalResponse,
  EntrySummary,
  FlagRequest,
  FlowResponse,
  IgnoreResponse,
  ImportFormFields,
  ImportResponse,
  ImportsResponse,
  IngestRequest,
  IngestResponse,
  IngestStatusResponse,
  MarkTransferRequest,
  MerchantImpact,
  MergeCategoryRequest,
  MergeCategoryResponse,
  MonthDetailResponse,
  MonthQuery,
  MoveOrphanRules,
  MoveOrphanRulesResponse,
  OkResponse,
  OrphanRulesResponse,
  PanelResponse,
  PatchEntryRequest,
  PaydayCandidatesResponse,
  ProposalsResponse,
  ProposeCategoryRequest,
  ProposeRuleRequest,
  RecategorizeRuleRequest,
  RecategorizeRuleResponse,
  ReclassifyResponse,
  ReimbursementCandidatesResponse,
  ReimbursementResponse,
  RemoveBillResponse,
  ReprocessResponse,
  ResultsQuery,
  ResultsResponse,
  ReviewEntryResponse,
  ReviewQuery,
  ReviewRateQuery,
  ReviewRateResponse,
  ReviewResponse,
  RuleImpact,
  RuleProposalResponse,
  RuleResponse,
  RulesResponse,
  SetupResponse,
  SpendingQuery,
  SpendingResponse,
  TransferCandidatesResponse,
  TransferResponse,
  UpdateCategoryRequest,
  UpdateRuleRequest,
} from "@finanzas/schema/api";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { classifierFor, supersedeAiProposals } from "../ai/classifier";
import { runAlerts } from "../alerts/compute";
import { dryRun } from "../alerts/dry-run";
import { confirmNotified, notificationFor } from "../alerts/notify";
import {
  dismissAlert,
  getAlert,
  getSettings,
  getWeek,
  latestWeek,
  saveSettings,
  undismissAlert,
} from "../alerts/store";
import { alertsResponse } from "../alerts/view";
import { assistantProfile, saveWritten } from "../assistant/profile";
import * as billActions from "../bills/actions";
import { billDetail } from "../bills/detail";
import { billsMonth, loadContext, paydayCandidates, proposalsOf } from "../bills/month";
import {
  createCategory,
  deleteCategory,
  getCategory,
  listCategories,
  mergeCategoryInto,
  updateCategory,
} from "../books/categories";
import { entriesCsv } from "../books/csv";
import { dashboard } from "../books/dashboard";
import { getEntryDetail, listEntries } from "../books/entries";
import {
  markTransfer,
  merchantImpact,
  recategorizeRule,
  ruleImpact,
  setExcluded,
  transferCandidates,
  unmarkTransfer,
} from "../books/entry-edit";
import { entryTotals, isFiltered } from "../books/entry-totals";
import { conflict, invalid, notFound } from "../books/errors";
import { flow } from "../books/flow";
import { periodFor } from "../books/period";
import {
  acceptEntryProposal,
  acceptRuleProposal,
  flagEntry,
  listProposals,
  proposeCategory,
  proposeRule,
  rejectEntryProposal,
  rejectRuleProposal,
} from "../books/proposals";
import { confirmMatch, rejectMatch } from "../books/reconcile";
import { candidatesFor, createReimbursement, deleteReimbursement } from "../books/reimbursements";
import { results } from "../books/results";
import {
  acceptBatch,
  acceptFundItem,
  acceptProposal,
  confirmEntry,
  confirmExactTransfers,
  correctEntry,
  ignoreEntry,
  rejectFundItem,
  reviewQueue,
} from "../books/review";
import {
  applyRule,
  createRule,
  deleteRule,
  getRule,
  listRules,
  moveOrphanRules,
  orphanRules,
  updateRule,
} from "../books/rules";
import { spending } from "../books/spending";
import { reviewRate } from "../books/stats";
import { confirmTransfer, rejectTransfer } from "../books/transfers";
import { createUndoStore, withUndo } from "../books/undo";
import { type Db, inTransaction } from "../db/db";
import { transferRules, updateTransferRule } from "../fund/movements";
import { fundResponse, pauseRule, putRule } from "../fund/plan";
import { previewAdjustment, saveAdjustment } from "../fund/position";
import { importStatement } from "../import/importer";
import { loadAccounts, loadImportBatches, saveAccountOrder } from "../import/ledger";
import type { Manifest } from "../import/manifest";
import { ignoreNotification, ingestEvents, ingestStatus, reprocessWaiting } from "../ingest/ingest";
import { changeRate, createLoan, previewLoan, setBalance } from "../loans/create";
import { listLoanSummaries, loanDetail, simulateLoan } from "../loans/detail";
import { editLoan } from "../loans/edit";
import { backupDatabase, databaseDir } from "../loans/reclassify";
import { resolveLoanItem, undoLoanItem } from "../loans/review";
import { getLoan, setSecuresHome } from "../loans/store";
import { monthDetail } from "../panel/month-detail";
import { buildPanel, dataAsOf } from "../panel/panel";
import {
  createGoal,
  deleteGoal,
  patchGoal,
  planOf,
  releaseFromGoal,
  restoreGoal,
  saveToGoal,
} from "../plan/goals";
import { getAppSettings, putAppSettings } from "../plan/settings";
import { createAccount, deleteAccount, patchAccount, withDbAccounts } from "../setup/accounts";
import { finishSetup, putSetup, setupResponse } from "../setup/state";
import { homeEstimate, runHomeEstimateNow, setHomeEstimate } from "../worth/home-estimate";
import { netWorth } from "../worth/net-worth";
import { accountsWithTotal } from "../worth/total";
import { putValuation, valuationInfo } from "../worth/valuations";

/** Tamaño máximo de un extracto subido por `POST /api/imports`. */
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

export interface RouteDeps {
  db: Db;
  manifest?: Manifest | undefined;
  /** Instante actual (ISO). */
  now: () => string;
  /** Id nuevo para reglas. */
  newId: () => string;
  /** Plantillas de notificaciones; por defecto, las de `@finanzas/parsers`. */
  templates?: readonly NotificationTemplate[] | undefined;
}

function describeIssues(error: z.ZodError): string {
  const issue = error.issues[0];
  const where = issue && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
  return `Petición no válida. ${where}${issue?.message ?? ""}`.trim();
}

function validate<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw invalid(describeIssues(result.error));
  return result.data;
}

async function jsonBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  let value: unknown;
  try {
    value = await c.req.json();
  } catch {
    throw invalid("El cuerpo de la petición no es JSON válido.");
  }
  return validate(schema, value);
}

/** Responde validando antes con el esquema del contrato. */
const reply = <S extends z.ZodType>(c: Context, schema: S, value: z.input<S>, status = 200) =>
  c.json(schema.parse(value) as object, status as 200);

export function registerRoutes(app: Hono, deps: RouteDeps): void {
  const { db, now } = deps;
  const tx = <T>(fn: () => T): T => inTransaction(db, fn);
  // «Deshacer» (encargo 023): lo último que se hizo de un toque, y cómo se vuelve atrás.
  const undos = createUndoStore();
  const undoable = <T extends object>(action: () => T): T & { undo: string } => {
    const { result, undo } = tx(() => withUndo(db, action));
    return { ...result, undo: undos.keep(undo) };
  };
  app.post("/api/undo/:id", (c) => {
    tx(() => undos.run(c.req.param("id")));
    return reply(c, OkResponse, { ok: true });
  });

  // --- Cuentas ---------------------------------------------------------------------------
  const todayOf = () => localDate(new Date(now()));
  const accountReply = (c: Context, id: string, status = 200) => {
    const account = accountsWithTotal(db, todayOf(), deps.manifest).find((a) => a.id === id);
    if (account === undefined) throw notFound("No existe esa cuenta.");
    return reply(c, AccountSummary, account, status);
  };
  app.get("/api/accounts", (c) =>
    reply(c, AccountsResponse, { accounts: accountsWithTotal(db, todayOf(), deps.manifest) }),
  );
  // Alta y corrección desde la app (encargo 018).
  app.post("/api/accounts", async (c) => {
    const input = await jsonBody(c, AccountCreate);
    const account = tx(() =>
      createAccount(db, input, { now: now(), today: todayOf(), manifest: deps.manifest }),
    );
    return accountReply(c, account.id, 201);
  });
  app.patch("/api/accounts/:id", async (c) => {
    const patch = await jsonBody(c, AccountPatch);
    const id = c.req.param("id");
    tx(() => patchAccount(db, id, patch, { now: now(), today: todayOf() }));
    // Archivada ya no sale en la lista de cuentas: no hay resumen que devolver (019).
    if (patch.archived === true) return c.body(null, 204);
    return accountReply(c, id);
  });
  // El orden en que se ven (encargo 020): todas las pantallas lo toman de `GET /api/accounts`.
  app.put("/api/accounts/order", async (c) => {
    const { ids } = await jsonBody(c, AccountOrderRequest);
    const known = new Set(loadAccounts(db).map((a) => a.id));
    const unknown = ids.find((id) => !known.has(id));
    if (unknown !== undefined) throw invalid(`No existe la cuenta ${unknown}.`);
    tx(() => saveAccountOrder(db, ids));
    return reply(c, AccountsResponse, {
      accounts: accountsWithTotal(db, todayOf(), deps.manifest),
    });
  });
  app.delete("/api/accounts/:id", (c) => {
    tx(() => deleteAccount(db, c.req.param("id")));
    return c.body(null, 204);
  });

  // --- Primera vez (encargo 018) ----------------------------------------------------------
  app.get("/api/setup", (c) =>
    reply(c, SetupResponse, setupResponse(db, deps.manifest, todayOf())),
  );
  app.put("/api/setup", async (c) => {
    const put = await jsonBody(c, SetupPut);
    tx(() => putSetup(db, put, { now: now(), today: todayOf() }));
    return reply(c, SetupResponse, setupResponse(db, deps.manifest, todayOf()));
  });
  app.post("/api/setup/finish", (c) => {
    tx(() => finishSetup(db, deps.manifest, now()));
    return reply(c, SetupResponse, setupResponse(db, deps.manifest, todayOf()));
  });

  // --- Movimientos -----------------------------------------------------------------------
  app.get("/api/entries", (c) => {
    const query = validate(EntriesQuery, c.req.query());
    return reply(c, EntriesResponse, {
      ...listEntries(db, query),
      ...(query.cursor === undefined && isFiltered(query)
        ? { totals: entryTotals(db, query) }
        : {}),
    });
  });
  // Antes de `/api/entries/:id`: «entries.csv» no es un id.
  app.get("/api/entries.csv", (c) => {
    const query = validate(EntriesCsvQuery, c.req.query());
    const name = `movimientos-${query.from ?? "inicio"}_${query.to ?? "hoy"}.csv`;
    return c.body(entriesCsv(db, query), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
    });
  });
  app.get("/api/entries/:id", (c) => reply(c, EntryDetail, getEntryDetail(db, c.req.param("id"))));
  app.get("/api/entries/:id/reimbursement-candidates", (c) =>
    reply(c, ReimbursementCandidatesResponse, candidatesFor(db, c.req.param("id"))),
  );
  app.post("/api/reimbursements", async (c) => {
    const request = await jsonBody(c, CreateReimbursementRequest);
    const link = tx(() => createReimbursement(db, request, { id: deps.newId(), now: now() }));
    return reply(c, ReimbursementResponse, link, 201);
  });
  app.delete("/api/reimbursements/:id", (c) => {
    tx(() => deleteReimbursement(db, c.req.param("id")));
    return reply(c, OkResponse, { ok: true });
  });
  app.get("/api/entries/:id/merchant", (c) =>
    reply(c, MerchantImpact, merchantImpact(db, c.req.param("id"))),
  );
  // Sin cuerpo, solo esta pata; con `otherEntryId` (020), las dos como un par.
  app.post("/api/entries/:id/transfer", async (c) => {
    const text = await c.req.text();
    let value: unknown = {};
    if (text.trim() !== "") {
      try {
        value = JSON.parse(text);
      } catch {
        throw invalid("El cuerpo de la petición no es JSON válido.");
      }
    }
    const { otherEntryId } = validate(MarkTransferRequest, value);
    const id = c.req.param("id");
    return reply(
      c,
      EntrySummary,
      tx(() => markTransfer(db, id, now(), otherEntryId)),
    );
  });
  app.get("/api/entries/:id/transfer-candidates", (c) =>
    reply(c, TransferCandidatesResponse, {
      candidates: transferCandidates(db, c.req.param("id")),
    }),
  );
  app.delete("/api/entries/:id/transfer", (c) =>
    reply(
      c,
      EntrySummary,
      tx(() => unmarkTransfer(db, c.req.param("id"), now())),
    ),
  );
  app.patch("/api/entries/:id", async (c) => {
    const body = await jsonBody(c, PatchEntryRequest);
    // Fuera del análisis (encargo 020): devuelve el movimiento, no una corrección.
    if ("excludedFromAnalysis" in body) {
      const id = c.req.param("id");
      return reply(
        c,
        EntrySummary,
        tx(() => setExcluded(db, id, body.excludedFromAnalysis, now())),
      );
    }
    const { categoryId, createRule, allOfMerchant } = body;
    const result = tx(() =>
      correctEntry(db, c.req.param("id"), categoryId, {
        applyToGroup: createRule,
        createRule,
        allOfMerchant: createRule && allOfMerchant,
        now: now(),
        newRuleId: deps.newId,
      }),
    );
    return reply(c, CorrectionResponse, result);
  });

  // --- Categorías ------------------------------------------------------------------------
  app.get("/api/categories", (c) =>
    reply(c, CategoriesResponse, { categories: listCategories(db) }),
  );
  app.post("/api/categories", async (c) => {
    const request = await jsonBody(c, CreateCategoryRequest);
    return reply(c, CategoryResponse, { category: tx(() => createCategory(db, request)) }, 201);
  });
  app.patch("/api/categories/:id", async (c) => {
    const update = await jsonBody(c, UpdateCategoryRequest);
    return reply(c, CategoryResponse, {
      category: tx(() => updateCategory(db, c.req.param("id"), update)),
    });
  });
  app.post("/api/categories/:id/merge", async (c) => {
    const { into } = await jsonBody(c, MergeCategoryRequest);
    const counts = tx(() => mergeCategoryInto(db, c.req.param("id"), into));
    return reply(c, MergeCategoryResponse, { into: getCategory(db, into), ...counts });
  });
  app.delete("/api/categories/:id", (c) => {
    tx(() => deleteCategory(db, c.req.param("id")));
    return reply(c, OkResponse, { ok: true });
  });

  // --- Reglas ----------------------------------------------------------------------------
  app.get("/api/rules", (c) => reply(c, RulesResponse, { rules: listRules(db) }));
  // Reglas de una cuenta que ya no existe (019): se pasan a otra o a todas.
  app.get("/api/rules/orphans", (c) => reply(c, OrphanRulesResponse, { orphans: orphanRules(db) }));
  app.post("/api/rules/orphans/move", async (c) => {
    const { from, to } = await jsonBody(c, MoveOrphanRules);
    return reply(
      c,
      MoveOrphanRulesResponse,
      tx(() => moveOrphanRules(db, from, to)),
    );
  });
  app.post("/api/rules", async (c) => {
    const request = await jsonBody(c, CreateRuleRequest);
    const rule = tx(() => createRule(db, request, { id: deps.newId(), now: now() }));
    return reply(c, RuleResponse, { rule }, 201);
  });
  app.patch("/api/rules/:id", async (c) => {
    const update = await jsonBody(c, UpdateRuleRequest);
    return reply(c, RuleResponse, { rule: tx(() => updateRule(db, c.req.param("id"), update)) });
  });
  app.delete("/api/rules/:id", (c) => {
    tx(() => deleteRule(db, c.req.param("id")));
    return reply(c, OkResponse, { ok: true });
  });
  app.get("/api/rules/:id/impact", (c) => reply(c, RuleImpact, ruleImpact(db, c.req.param("id"))));
  app.post("/api/rules/:id/recategorize", async (c) => {
    const { categoryId } = await jsonBody(c, RecategorizeRuleRequest);
    const id = c.req.param("id");
    const changed = tx(() => recategorizeRule(db, id, categoryId));
    return reply(c, RecategorizeRuleResponse, { rule: getRule(db, id), changed });
  });
  app.post("/api/rules/:id/apply", (c) =>
    reply(c, ApplyRuleResponse, { applied: tx(() => applyRule(db, c.req.param("id"))) }),
  );

  // --- Cola de revisión ------------------------------------------------------------------
  app.get("/api/review", (c) => {
    const { month } = validate(ReviewQuery, { month: c.req.query("month") });
    return reply(c, ReviewResponse, reviewQueue(db, month));
  });
  app.post("/api/review/accept-batch", async (c) => {
    const request = await jsonBody(c, AcceptBatchRequest);
    return reply(
      c,
      AcceptBatchResponse,
      undoable(() => acceptBatch(db, request, { now: now(), newRuleId: deps.newId })),
    );
  });
  app.post("/api/review/transfers/confirm-exact", (c) =>
    reply(c, ConfirmExactTransfersResponse, {
      confirmed: tx(() => confirmExactTransfers(db, now())),
    }),
  );
  app.post("/api/review/reclassify", (c) => {
    const superseded = tx(() => supersedeAiProposals(db, now()));
    const classifier = classifierFor(db);
    const merchants = classifier?.waiting() ?? 0;
    classifier?.kick();
    return reply(c, ReclassifyResponse, { superseded, merchants });
  });
  app.post("/api/review/transfers/:id/confirm", (c) =>
    reply(c, TransferResponse, {
      transfer: tx(() => confirmTransfer(db, c.req.param("id"), now())),
    }),
  );
  app.post("/api/review/transfers/:id/reject", (c) =>
    reply(c, TransferResponse, {
      transfer: tx(() => rejectTransfer(db, c.req.param("id"), now())),
    }),
  );
  app.post("/api/review/matches/:id/confirm", (c) =>
    reply(c, ReviewEntryResponse, {
      entry: tx(() => confirmMatch(db, c.req.param("id"), now())),
    }),
  );
  app.post("/api/review/matches/:id/reject", (c) =>
    reply(c, ReviewEntryResponse, {
      entry: tx(() => rejectMatch(db, c.req.param("id"), now())),
    }),
  );
  app.post("/api/review/proposals/:id/accept", (c) =>
    reply(
      c,
      AcceptProposalResponse,
      undoable(() => acceptProposal(db, c.req.param("id"), { now: now(), newRuleId: deps.newId })),
    ),
  );
  app.post("/api/review/fund/:id/accept", (c) => {
    const entry = tx(() => acceptFundItem(db, c.req.param("id"), now()));
    // Un aviso de aportación no hecha no tiene asiento: solo se archiva.
    return entry === null
      ? reply(c, OkResponse, { ok: true })
      : reply(c, ReviewEntryResponse, { entry });
  });
  app.post("/api/review/fund/:id/reject", (c) =>
    reply(c, ReviewEntryResponse, {
      entry: tx(() => rejectFundItem(db, c.req.param("id"), now())),
    }),
  );
  app.post("/api/review/loans/:id/resolve", async (c) => {
    const request = await jsonBody(c, ResolveLoanItem);
    tx(() => resolveLoanItem(db, c.req.param("id"), request, { now: now(), newId: deps.newId }));
    return reply(c, OkResponse, { ok: true });
  });
  app.post("/api/review/loans/:id/undo", (c) => {
    tx(() => undoLoanItem(db, c.req.param("id"), { now: now(), newId: deps.newId }));
    return reply(c, OkResponse, { ok: true });
  });
  app.post("/api/review/notifications/:eventId/ignore", (c) => {
    tx(() => ignoreNotification(db, c.req.param("eventId")));
    return reply(c, OkResponse, { ok: true });
  });
  app.post("/api/review/:entryId/confirm", (c) =>
    reply(c, ReviewEntryResponse, {
      entry: tx(() => confirmEntry(db, c.req.param("entryId"), now())),
    }),
  );
  app.post("/api/review/:entryId/correct", async (c) => {
    const { categoryId, applyToGroup, createRule } = await jsonBody(c, CorrectRequest);
    const result = undoable(() =>
      correctEntry(db, c.req.param("entryId"), categoryId, {
        applyToGroup: applyToGroup && createRule,
        createRule,
        now: now(),
        newRuleId: deps.newId,
      }),
    );
    return reply(c, CorrectionResponse, result);
  });
  app.post("/api/review/:entryId/ignore", (c) =>
    reply(c, IgnoreResponse, {
      entry: tx(() => ignoreEntry(db, c.req.param("entryId"), now())),
    }),
  );

  // --- Ingesta del móvil -----------------------------------------------------------------
  const ingestDeps = () => ({ manifest: deps.manifest, templates: deps.templates, now: now() });
  app.post("/api/ingest/events", async (c) => {
    const request = await jsonBody(c, IngestRequest);
    // Todo el lote en una transacción: si algo falla no queda nada y el móvil reintenta.
    const results = tx(() => ingestEvents(db, request, ingestDeps()));
    return reply(c, IngestResponse, { results });
  });
  app.get("/api/ingest/status", (c) => reply(c, IngestStatusResponse, ingestStatus(db, now())));
  app.post("/api/ingest/reprocess", (c) =>
    reply(
      c,
      ReprocessResponse,
      tx(() => reprocessWaiting(db, ingestDeps())),
    ),
  );

  // --- Importaciones ---------------------------------------------------------------------
  app.post(
    "/api/imports",
    bodyLimit({
      maxSize: MAX_IMPORT_BYTES,
      onError: (c) =>
        c.json({ error: "El fichero pasa de 10 MB: no se importa. Divide el extracto." }, 413),
    }),
    async (c) => {
      let form: Record<string, string | File | (string | File)[]>;
      try {
        form = await c.req.parseBody({ all: true });
      } catch {
        throw invalid("La petición tiene que ser multipart/form-data con un campo «file».");
      }
      const file = form.file;
      if (!(file instanceof File)) throw invalid("Falta el fichero (campo «file»).");
      const rawAccount = form.accountId;
      const fields = validate(ImportFormFields, {
        ...(typeof rawAccount === "string" && rawAccount !== "" ? { accountId: rawAccount } : {}),
      });
      const manifest = withDbAccounts(db, deps.manifest);
      if (!manifest) {
        throw invalid("Aún no hay ninguna cuenta: añade una antes de subir un extracto.");
      }
      const report = importStatement(db, {
        bytes: new Uint8Array(await file.arrayBuffer()),
        fileName: file.name || "extracto",
        accountId: fields.accountId,
        manifest,
        now: now(),
      });
      return reply(c, ImportResponse, report);
    },
  );
  app.get("/api/imports", (c) => reply(c, ImportsResponse, { batches: loadImportBatches(db) }));

  // --- Estadísticas ----------------------------------------------------------------------
  app.get("/api/stats/review-rate", (c) => {
    const { months } = validate(ReviewRateQuery, { months: c.req.query("months") });
    return reply(c, ReviewRateResponse, reviewRate(db, months, now()));
  });

  // --- Asistente MCP (encargo 001, P3) --------------------------------------------------
  app.get("/api/reports/spending", (c) => {
    const { from, to } = validate(SpendingQuery, c.req.query());
    return reply(c, SpendingResponse, spending(db, from, to));
  });
  app.get("/api/reports/results", (c) =>
    reply(c, ResultsResponse, results(db, validate(ResultsQuery, c.req.query()), today())),
  );
  // Crear propuestas: lo único que puede escribir el token del MCP (app.ts, R16).
  const proposalCtx = (prefix: string) => ({ id: `${prefix}_${randomUUID()}`, now: now() });
  app.post("/api/proposals/category", async (c) => {
    const request = await jsonBody(c, ProposeCategoryRequest);
    const proposal = tx(() => proposeCategory(db, request, proposalCtx("cp")));
    return reply(c, EntryProposalResponse, { proposal }, 201);
  });
  app.post("/api/proposals/flag", async (c) => {
    const request = await jsonBody(c, FlagRequest);
    const proposal = tx(() => flagEntry(db, request, proposalCtx("cp")));
    return reply(c, EntryProposalResponse, { proposal }, 201);
  });
  app.post("/api/proposals/rule", async (c) => {
    const request = await jsonBody(c, ProposeRuleRequest);
    const proposal = tx(() => proposeRule(db, request, proposalCtx("rp")));
    return reply(c, RuleProposalResponse, { proposal }, 201);
  });
  app.get("/api/proposals", (c) => reply(c, ProposalsResponse, listProposals(db)));
  // Resolverlas: solo con el token del usuario.
  app.post("/api/proposals/category/:id/accept", (c) =>
    reply(
      c,
      AcceptProposalResponse,
      tx(() => acceptEntryProposal(db, c.req.param("id"), { now: now(), newRuleId: deps.newId })),
    ),
  );
  app.post("/api/proposals/category/:id/reject", (c) =>
    reply(c, EntryProposalResponse, {
      proposal: tx(() => rejectEntryProposal(db, c.req.param("id"), now())),
    }),
  );
  app.post("/api/proposals/rule/:id/accept", (c) =>
    reply(
      c,
      AcceptRuleProposalResponse,
      tx(() => acceptRuleProposal(db, c.req.param("id"), { id: deps.newId(), now: now() })),
    ),
  );
  app.post("/api/proposals/rule/:id/reject", (c) =>
    reply(c, RuleProposalResponse, {
      proposal: tx(() => rejectRuleProposal(db, c.req.param("id"), now())),
    }),
  );

  // --- Dashboard -------------------------------------------------------------------------
  app.get("/api/dashboard", (c) => {
    const { month } = validate(DashboardQuery, { month: c.req.query("month") });
    return reply(c, DashboardResponse, dashboard(db, month));
  });

  // --- Mes de nómina y ajustes de la app (encargo 010, P2) -------------------------------
  app.get("/api/settings/app", (c) => reply(c, AppSettings, getAppSettings(db)));
  app.put("/api/settings/app", async (c) => {
    const patch = await jsonBody(c, AppSettingsPut);
    return reply(
      c,
      AppSettings,
      tx(() => putAppSettings(db, patch, now())),
    );
  });
  app.get("/api/period", (c) => {
    const { month } = validate(PeriodQuery, { month: c.req.query("month") });
    return reply(c, Period, periodFor(db, localDate(new Date(now())), month));
  });
  app.get("/api/reports/month", (c) => {
    const { month } = validate(MonthQuery, { month: c.req.query("month") });
    return reply(c, MonthDetailResponse, monthDetail(db, localDate(new Date(now())), month));
  });
  app.get("/api/reports/flow", (c) => {
    const { month } = validate(PeriodQuery, { month: c.req.query("month") });
    return reply(c, FlowResponse, flow(db, localDate(new Date(now())), month));
  });

  // --- Objetivos, cuenta común y techo (encargo 010, P3) ---------------------------------
  const goalContext = () => ({
    today: localDate(new Date(now())),
    now: now(),
    newId: deps.newId,
    manifest: deps.manifest,
  });
  app.get("/api/plan", (c) =>
    reply(c, PlanResponse, planOf(db, localDate(new Date(now())), deps.manifest)),
  );
  app.post("/api/goals", async (c) => {
    const input = await jsonBody(c, GoalInput);
    return reply(
      c,
      GoalView,
      tx(() => createGoal(db, input, goalContext())),
      201,
    );
  });
  app.patch("/api/goals/:id", async (c) => {
    const patch = await jsonBody(c, GoalPatch);
    return reply(
      c,
      GoalView,
      tx(() => patchGoal(db, c.req.param("id"), patch, goalContext())),
    );
  });
  app.delete("/api/goals/:id", (c) => {
    tx(() => deleteGoal(db, c.req.param("id"), goalContext()));
    return reply(c, OkResponse, { ok: true });
  });
  app.post("/api/goals/:id/restore", (c) =>
    reply(
      c,
      GoalView,
      tx(() => restoreGoal(db, c.req.param("id"), goalContext())),
    ),
  );
  app.post("/api/goals/:id/save", async (c) => {
    const { cents } = await jsonBody(c, GoalMove);
    return reply(
      c,
      PlanResponse,
      tx(() => saveToGoal(db, c.req.param("id"), cents, goalContext())),
    );
  });
  app.post("/api/goals/:id/release", async (c) => {
    const { cents } = await jsonBody(c, GoalMove);
    return reply(
      c,
      PlanResponse,
      tx(() => releaseFromGoal(db, c.req.param("id"), cents, goalContext())),
    );
  });

  // --- Fondo de MyInvestor (encargo 003, P3) ----------------------------------------------
  const today = () => localDate(new Date(now()));
  const planContext = () => ({ today: today(), now: now(), newId: deps.newId });
  app.get("/api/fund", (c) => reply(c, FundResponse, fundResponse(db, today())));
  app.put("/api/fund/rule", async (c) => {
    const input = await jsonBody(c, PutContributionRule);
    return reply(
      c,
      FundResponse,
      tx(() => {
        putRule(db, input, planContext());
        return fundResponse(db, today());
      }),
    );
  });
  app.post("/api/fund/rule/pause", async (c) => {
    const { paused } = await jsonBody(c, PauseContributionRule);
    return reply(
      c,
      FundResponse,
      tx(() => {
        pauseRule(db, paused, planContext());
        return fundResponse(db, today());
      }),
    );
  });
  app.post("/api/fund/adjustment", async (c) => {
    const { confirm, ...input } = await jsonBody(c, AdjustmentRequest);
    return reply(
      c,
      AdjustmentPreview,
      tx(() =>
        confirm
          ? saveAdjustment(db, input, { today: today(), now: now(), id: deps.newId() })
          : previewAdjustment(db, input, today()),
      ),
    );
  });

  // --- Préstamos (encargo 006, P2) -----------------------------------------------------------
  const loanContext = () => ({ today: today(), now: now(), newId: deps.newId });
  app.get("/api/loans", (c) => reply(c, z.array(LoanSummary), listLoanSummaries(db, today())));
  app.get("/api/loans/:id", (c) =>
    reply(c, LoanDetail, loanDetail(db, c.req.param("id"), today())),
  );
  app.post("/api/loans/preview", async (c) =>
    reply(c, LoanPreview, previewLoan(db, await jsonBody(c, LoanInput))),
  );
  app.post("/api/loans", async (c) => {
    const input = await jsonBody(c, LoanInput);
    // La copia de la base va antes de la transacción (VACUUM no puede ir dentro de una) y solo si el
    // alta va a reescribir movimientos ya importados (H6). Si falla, el alta no se hace.
    const dir = databaseDir(db);
    const preview = previewLoan(db, input);
    if (dir !== undefined && preview.matchedPayments + preview.toReview > 0) {
      backupDatabase(db, dir, now());
    }
    return reply(
      c,
      LoanDetail,
      tx(() => createLoan(db, input, loanContext())),
      201,
    );
  });
  app.patch("/api/loans/:id", async (c) => {
    const id = c.req.param("id");
    const request = await jsonBody(c, EditLoanRequest);
    // Como en el alta: si va a convertir cargos en cuotas, antes una copia (fuera de la transacción).
    const dir = databaseDir(db);
    if (request.confirm && dir !== undefined) {
      const seen = editLoan(db, id, { ...request, confirm: false }, loanContext());
      if (seen.matchedPayments > 0) backupDatabase(db, dir, now());
    }
    return reply(
      c,
      EditLoanResult,
      tx(() => editLoan(db, id, request, loanContext())),
    );
  });
  app.post("/api/loans/:id/rate", async (c) => {
    const request = await jsonBody(c, RateChangeRequest);
    return reply(
      c,
      RateChangeResult,
      tx(() => changeRate(db, c.req.param("id"), request, loanContext())),
    );
  });
  app.post("/api/loans/:id/balance", async (c) => {
    const request = await jsonBody(c, BalanceSetRequest);
    return reply(
      c,
      LoanPreview,
      tx(() => setBalance(db, c.req.param("id"), request, loanContext())),
    );
  });

  app.post("/api/loans/:id/home", async (c) => {
    const { securesHome } = await jsonBody(c, SetSecuresHome);
    const id = c.req.param("id");
    if (!getLoan(db, id)) throw notFound(`No existe el préstamo ${id}.`);
    tx(() => setSecuresHome(db, id, securesHome));
    return reply(c, LoanDetail, loanDetail(db, id, today()));
  });

  // --- Patrimonio y simulador (encargo 006, P5) ---------------------------------------------
  app.post("/api/loans/:id/simulate", async (c) => {
    const request = await jsonBody(c, SimulateRequest);
    return reply(c, SimulateResult, simulateLoan(db, c.req.param("id"), request));
  });
  app.get("/api/net-worth", (c) =>
    reply(c, NetWorthResponse, netWorth(db, today(), now(), deps.manifest)),
  );

  // --- Reglas de transferencia y valores a mano (encargo 006, P4) ---------------------------
  app.get("/api/transfer-rules", (c) =>
    reply(c, TransferRulesResponse, { rules: transferRules(db) }),
  );
  app.put("/api/transfer-rules/:id", async (c) => {
    const change = await jsonBody(c, PutTransferRule);
    const rule = tx(() => updateTransferRule(db, c.req.param("id"), change));
    if (!rule) throw notFound(`No existe la regla ${c.req.param("id")}.`);
    return reply(c, TransferRule, rule);
  });
  app.get("/api/valuations", (c) => {
    const target = validate(ValuationTarget, c.req.query("target"));
    return reply(c, ValuationInfo, valuationInfo(db, target, today()));
  });
  app.put("/api/valuations", async (c) => {
    const valuation = await jsonBody(c, Valuation);
    tx(() => putValuation(db, valuation, { today: today(), now: now(), newId: deps.newId }));
    // Un valor a mano de la vivienda es su nuevo punto de partida: se vuelve a estimar ya.
    if (valuation.target === "home") await runHomeEstimateNow(db);
    return reply(c, ValuationInfo, valuationInfo(db, valuation.target, today()));
  });
  // La vivienda que se actualiza sola con el índice del INE (encargo 021).
  app.get("/api/home-estimate", (c) => reply(c, HomeEstimate, homeEstimate(db)));
  app.put("/api/home-estimate", async (c) => {
    const change = await jsonBody(c, PutHomeEstimate);
    const ctx = { today: today(), now: now(), newId: deps.newId };
    // Al encender se consulta ya (el INE tarda poco; si no contesta, se dice y se reintenta mañana).
    if (tx(() => setHomeEstimate(db, change, ctx))) await runHomeEstimateNow(db);
    return reply(c, HomeEstimate, homeEstimate(db));
  });

  // --- Recibos (encargo 007, P2): el mes y las propuestas se calculan al leer; ninguna ruta escribe asientos ---
  const billsContext = () => ({ today: today(), now: now(), newId: deps.newId });
  const billDetailReply = (c: Context, id: string, status = 200) =>
    reply(c, BillDetail, billDetail(db, id, today()), status);
  app.get("/api/bills", (c) => {
    const { month } = validate(BillsQuery, c.req.query());
    return reply(
      c,
      BillsMonth,
      billsMonth(db, month ?? today().slice(0, 7), today(), dataAsOf(db)),
    );
  });
  app.get("/api/bills/proposals", (c) =>
    reply(c, z.array(BillProposal), proposalsOf(loadContext(db, today()))),
  );
  app.post("/api/bills/proposals/dismiss", async (c) => {
    const { key, bandCents } = await jsonBody(c, DismissProposalRequest);
    tx(() => billActions.dismissProposal(db, key, bandCents, billsContext()));
    return reply(c, OkResponse, { ok: true });
  });
  app.post("/api/bills/proposals/undismiss", async (c) => {
    const { key, bandCents } = await jsonBody(c, DismissProposalRequest);
    tx(() => billActions.undismissProposal(db, key, bandCents));
    return reply(c, OkResponse, { ok: true });
  });
  app.get("/api/bills/payday-candidates", (c) =>
    reply(c, PaydayCandidatesResponse, { candidates: paydayCandidates(db, today()) }),
  );
  app.put("/api/bills/payday", async (c) => {
    const { key } = await jsonBody(c, PaydayRequest);
    tx(() => billActions.choosePayday(db, key, billsContext()));
    return reply(c, OkResponse, { ok: true });
  });
  app.delete("/api/bills/payday", (c) => {
    tx(() => billActions.resetPayday(db));
    return reply(c, OkResponse, { ok: true });
  });
  app.get("/api/bills/:id", (c) => billDetailReply(c, c.req.param("id")));
  app.post("/api/bills", async (c) => {
    const request = await jsonBody(c, CreateBillRequest);
    const id = tx(() =>
      "proposal" in request
        ? billActions.acceptProposal(
            db,
            request.proposal.key,
            request.proposal.bandCents,
            billsContext(),
          )
        : billActions.createFromEntry(db, request.entryId, request.period, billsContext()),
    );
    return billDetailReply(c, id, 201);
  });
  app.patch("/api/bills/:id", async (c) => {
    const change = await jsonBody(c, PatchBillRequest);
    tx(() => billActions.patchBill(db, c.req.param("id"), change, billsContext()));
    return billDetailReply(c, c.req.param("id"));
  });
  app.post("/api/bills/:id/merge", async (c) => {
    const { otherId } = await jsonBody(c, MergeBillRequest);
    tx(() => billActions.mergeBills(db, c.req.param("id"), otherId));
    return billDetailReply(c, c.req.param("id"));
  });
  app.delete("/api/bills/:id", (c) => {
    const dismiss = c.req.query("dismiss") === "1";
    const undo = tx(() => billActions.removeBill(db, c.req.param("id"), dismiss, billsContext()));
    return reply(c, RemoveBillResponse, { ok: true, undo: undos.keep(undo) });
  });

  // --- Perfil del asistente (encargo 009, P2): lo escribe el usuario; el token del MCP solo lo lee ---
  app.get("/api/assistant/profile", (c) =>
    reply(c, AssistantProfile, assistantProfile(db, today())),
  );
  app.put("/api/assistant/profile", async (c) => {
    let value: unknown;
    try {
      value = await c.req.json();
    } catch {
      throw invalid("El cuerpo de la petición no es JSON válido.");
    }
    const parsed = AssistantProfilePut.safeParse(value);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join(".");
        if (!(key in fields)) fields[key] = issue.message;
      }
      return c.json({ error: describeIssues(parsed.error), fields }, 400);
    }
    saveWritten(db, parsed.data.written, now());
    return reply(c, AssistantProfile, assistantProfile(db, today()));
  });

  // --- Avisos y resumen (encargo 008, P2): solo hechos propios; ninguna ruta escribe asientos ---
  app.get("/api/alerts", (c) => reply(c, AlertsResponse, alertsResponse(db, now())));
  app.post("/api/alerts/recompute", (c) =>
    reply(c, RecomputeResult, runAlerts(db, now(), { manifest: deps.manifest })),
  );
  app.get("/api/alerts/settings", (c) => reply(c, AlertSettings, getSettings(db)));
  app.put("/api/alerts/settings", async (c) => {
    let value: unknown;
    try {
      value = await c.req.json();
    } catch {
      throw invalid("El cuerpo de la petición no es JSON válido.");
    }
    const parsed = AlertSettings.safeParse(value);
    if (!parsed.success) {
      // Un mensaje por campo, para que la web lo ponga junto al suyo.
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join(".");
        if (!(key in fields)) fields[key] = issue.message;
      }
      return c.json({ error: describeIssues(parsed.error), fields }, 400);
    }
    saveSettings(db, parsed.data, now());
    return reply(c, AlertSettings, parsed.data);
  });
  app.get("/api/alerts/week", (c) => {
    const week = latestWeek(db, addDays(today(), -13)) ?? null;
    return c.json(week === null ? null : WeekSummary.parse(week));
  });
  app.get("/api/alerts/notification", (c) =>
    reply(c, NotificationResponse, notificationFor(db, now())),
  );
  app.post("/api/alerts/notified", async (c) => {
    const body = await jsonBody(c, NotifiedBody);
    if (body.weekStart !== undefined && getWeek(db, body.weekStart) === undefined) {
      throw notFound("No hay resumen de esa semana.");
    }
    confirmNotified(db, now(), body);
    return c.body(null, 204);
  });
  app.get("/api/alerts/dry-run", (c) => {
    const { months, cap } = validate(DryRunQuery, c.req.query());
    return reply(
      c,
      DryRunResult,
      dryRun(db, today(), months, cap === "suggested" ? { suggestedCap: true } : {}),
    );
  });
  const changeAlert = (c: Context, change: (id: number) => AlertView) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || getAlert(db, id) === undefined) {
      throw notFound(`No existe el aviso ${c.req.param("id")}.`);
    }
    return reply(c, AlertView, change(id));
  };
  app.post("/api/alerts/:id/dismiss", (c) =>
    changeAlert(c, (id) => {
      // «Entendido» sobre algo que ya no está abierto no cambia nada: devuelve el aviso como está.
      dismissAlert(db, id, now());
      return getAlert(db, id) as AlertView;
    }),
  );
  app.post("/api/alerts/:id/undismiss", (c) =>
    changeAlert(c, (id) => {
      const current = getAlert(db, id) as AlertView;
      if (current.state === "RESOLVED") {
        throw conflict("Ese aviso ya se resolvió: no se puede deshacer.");
      }
      undismissAlert(db, id);
      return getAlert(db, id) as AlertView;
    }),
  );

  // --- Panel (encargo 002, H1): este mes y 12 meses; nunca llama a la IA ------------------
  app.get("/api/panel", (c) => c.json(PanelResponse.parse(buildPanel(db, now(), deps.manifest))));
}
