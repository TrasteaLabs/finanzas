import type { EntryFilters, HomeInput } from "@finanzas/panel";
import {
  AlertsResponse,
  AlertView,
  AppSettings,
  type AppSettingsPut,
  BillDetail,
  BillProposal,
  BillsMonth,
  type CreateBillRequest,
  type GoalInput,
  type GoalPatch,
  GoalView,
  LoanDetail,
  NetWorthResponse,
  NotificationResponse,
  type NotifiedBody,
  type PatchBillRequest,
  Period,
  PlanResponse,
  RecomputeResult,
  type SimulateRequest,
  SimulateResult,
  WeekSummary,
} from "@finanzas/schema";
import {
  AccountsResponse,
  CategoriesResponse,
  type CorrectEntryRequest,
  CorrectionResponse,
  type CreateReimbursementRequest,
  EntriesResponse,
  EntryDetail,
  EntrySummary,
  MerchantImpact,
  MonthDetailResponse,
  OkResponse,
  PanelResponse,
  RecategorizeRuleResponse,
  ReimbursementCandidatesResponse,
  ReimbursementResponse,
  RemoveBillResponse,
  RuleImpact,
  TransferCandidatesResponse,
  TransferResponse,
} from "@finanzas/schema/api";
import { type ClientConfig, createCaller, type Result } from "../http";

/** `204 sin cuerpo`: no hay nada que validar. */
const NoContent = { safeParse: () => ({ success: true as const, data: null }) };

/** Cliente del panel: `GET /api/panel` con el token y la respuesta validada con `PanelResponse`. */
export function createPanelClient(config: ClientConfig) {
  const call = createCaller(config);
  return {
    loadPanel: () => call("GET", "/api/panel", PanelResponse),
    /** Patrimonio: Tengo, Debo y el neto (encargo 006, P6). */
    getNetWorth: () => call("GET", "/api/net-worth", NetWorthResponse),
    /** Las cuentas una a una, para la zona «Cuentas» de Patrimonio (013). */
    getAccounts: () => call("GET", "/api/accounts", AccountsResponse),
    /** La ficha de un préstamo con su cuadro. */
    getLoan: (id: string) => call("GET", `/api/loans/${encodeURIComponent(id)}`, LoanDetail),
    /** «¿Y si amortizo?»: solo calcula, no apunta nada. */
    simulateLoan: (id: string, body: SimulateRequest) =>
      call("POST", `/api/loans/${encodeURIComponent(id)}/simulate`, SimulateResult, { body }),
    /** Recibos (encargo 007, P5): el mes (`YYYY-MM`; sin él, el de hoy). */
    getBills: (month?: string) => call("GET", "/api/bills", BillsMonth, { query: { month } }),
    /** La hoja de un recibo. */
    getBill: (id: string) => call("GET", `/api/bills/${encodeURIComponent(id)}`, BillDetail),
    /** Los «posibles recibos». */
    getBillProposals: () => call("GET", "/api/bills/proposals", BillProposal.array()),
    /** Añade un recibo desde una propuesta o un movimiento. */
    createBill: (body: CreateBillRequest) => call("POST", "/api/bills", BillDetail, { body }),
    /** Cambia su nombre o su periodo, o lo para y lo reactiva (024). */
    patchBill: (id: string, body: PatchBillRequest) =>
      call("PATCH", `/api/bills/${encodeURIComponent(id)}`, BillDetail, { body }),
    /** Quita un recibo; con `dismiss`, «No es un recibo» (no vuelve a proponerse). */
    deleteBill: (id: string, dismiss = false) =>
      call("DELETE", `/api/bills/${encodeURIComponent(id)}`, RemoveBillResponse, {
        query: { dismiss: dismiss ? "1" : undefined },
      }),
    /** Deshace lo último que se hizo de un toque (023), con el `undo` de su respuesta. */
    undo: (id: string) => call("POST", `/api/undo/${encodeURIComponent(id)}`, OkResponse),
    /** Descarta una propuesta. */
    dismissProposal: (key: string, bandCents: number) =>
      call("POST", "/api/bills/proposals/dismiss", OkResponse, { body: { key, bandCents } }),
    /** Deshace el descarte de una propuesta. */
    undismissProposal: (key: string, bandCents: number) =>
      call("POST", "/api/bills/proposals/undismiss", OkResponse, { body: { key, bandCents } }),
    /** Avisos (encargo 008, P4): los abiertos, los recientes y los recuentos. */
    getAlerts: () => call("GET", "/api/alerts", AlertsResponse),
    /** El último resumen de la semana, o `null` si aún no hay. */
    getWeek: () => call("GET", "/api/alerts/week", WeekSummary.nullable()),
    /** «Entendido»: devuelve el aviso como queda. */
    dismissAlert: (id: number) =>
      call("POST", `/api/alerts/${encodeURIComponent(String(id))}/dismiss`, AlertView),
    /** «Deshacer» el «Entendido». */
    undismissAlert: (id: number) =>
      call("POST", `/api/alerts/${encodeURIComponent(String(id))}/undismiss`, AlertView),
    /** Vuelve a mirar los datos y apunta los avisos nuevos (el «Reintentar» tras un error). */
    recomputeAlerts: () => call("POST", "/api/alerts/recompute", RecomputeResult),
    /** «El mes empieza» (encargo 010, P2): lee y guarda el ajuste del servidor. */
    getAppSettings: () => call("GET", "/api/settings/app", AppSettings),
    putAppSettings: (body: AppSettingsPut) =>
      call("PUT", "/api/settings/app", AppSettings, { body }),
    /** El periodo de las cifras, el de hoy o el de `month`. */
    getPeriod: (month?: string) => call("GET", "/api/period", Period, { query: { month } }),
    /** Objetivos, cuenta común y techo (encargo 010, P3): el plan completo. */
    getPlan: () => call("GET", "/api/plan", PlanResponse),
    createGoal: (body: GoalInput) => call("POST", "/api/goals", GoalView, { body }),
    /** Edita nombre, meta o fecha (parcial). */
    patchGoal: (id: string, body: GoalPatch) =>
      call("PATCH", `/api/goals/${encodeURIComponent(id)}`, GoalView, { body }),
    /** Borrado lógico: «Deshacer» es `restoreGoal`. */
    deleteGoal: (id: string) => call("DELETE", `/api/goals/${encodeURIComponent(id)}`, OkResponse),
    restoreGoal: (id: string) =>
      call("POST", `/api/goals/${encodeURIComponent(id)}/restore`, GoalView),
    /** Aparta de la cuenta común; un 400 trae la frase («Solo hay N € libres…»). */
    saveToGoal: (id: string, cents: number) =>
      call("POST", `/api/goals/${encodeURIComponent(id)}/save`, PlanResponse, { body: { cents } }),
    releaseFromGoal: (id: string, cents: number) =>
      call("POST", `/api/goals/${encodeURIComponent(id)}/release`, PlanResponse, {
        body: { cents },
      }),
    /** El detalle del mes (014, `YYYY-MM`; sin él, el de hoy): categorías, comercios y gastos. */
    getMonth: (month?: string) =>
      call("GET", "/api/reports/month", MonthDetailResponse, { query: { month } }),
    getCategories: () => call("GET", "/api/categories", CategoriesResponse),
    /** La lista de movimientos (023), con los filtros de la pantalla y por páginas. */
    getEntries: (filters: EntryFilters, page: { limit: number; cursor?: string }) =>
      call("GET", "/api/entries", EntriesResponse, {
        query: { ...filters, limit: String(page.limit), cursor: page.cursor },
      }),
    /** La hoja de un movimiento (015, las mismas rutas que `EntrySheet` de la web). */
    getEntry: (id: string) => call("GET", `/api/entries/${encodeURIComponent(id)}`, EntryDetail),
    /** Qué tocaría «todos los de este comercio». */
    getMerchantImpact: (id: string) =>
      call("GET", `/api/entries/${encodeURIComponent(id)}/merchant`, MerchantImpact),
    /** Cambiar la categoría: «solo este» (`createRule: false`) o todo el comercio. */
    patchEntry: (id: string, body: CorrectEntryRequest) =>
      call("PATCH", `/api/entries/${encodeURIComponent(id)}`, CorrectionResponse, { body }),
    /** Fuera del análisis (020): sacarlo de las cifras o volver a contarlo; el saldo no cambia. */
    setExcluded: (id: string, excludedFromAnalysis: boolean) =>
      call("PATCH", `/api/entries/${encodeURIComponent(id)}`, EntrySummary, {
        body: { excludedFromAnalysis },
      }),
    getRuleImpact: (id: string) =>
      call("GET", `/api/rules/${encodeURIComponent(id)}/impact`, RuleImpact),
    recategorizeRule: (id: string, categoryId: string) =>
      call("POST", `/api/rules/${encodeURIComponent(id)}/recategorize`, RecategorizeRuleResponse, {
        body: { categoryId },
      }),
    deleteRule: (id: string) => call("DELETE", `/api/rules/${encodeURIComponent(id)}`, OkResponse),
    /** Para un ingreso, los gastos de los que puede ser la devolución. */
    getRefundCandidates: (id: string) =>
      call(
        "GET",
        `/api/entries/${encodeURIComponent(id)}/reimbursement-candidates`,
        ReimbursementCandidatesResponse,
      ),
    createRefund: (body: CreateReimbursementRequest) =>
      call("POST", "/api/reimbursements", ReimbursementResponse, { body }),
    deleteRefund: (id: string) =>
      call("DELETE", `/api/reimbursements/${encodeURIComponent(id)}`, OkResponse),
    /** La otra pata posible de un traspaso (020): otra cuenta tuya, mismo importe al revés. */
    getTransferCandidates: (id: string) =>
      call(
        "GET",
        `/api/entries/${encodeURIComponent(id)}/transfer-candidates`,
        TransferCandidatesResponse,
      ),
    /** Marca un traspaso entre cuentas propias: con su otra pata (las dos) o solo este. */
    markTransfer: (id: string, otherEntryId?: string) =>
      call(
        "POST",
        `/api/entries/${encodeURIComponent(id)}/transfer`,
        EntrySummary,
        otherEntryId === undefined ? {} : { body: { otherEntryId } },
      ),
    /** Desmarca lo marcado a mano; si tiene pareja, las dos patas. */
    unmarkTransfer: (id: string) =>
      call("DELETE", `/api/entries/${encodeURIComponent(id)}/transfer`, EntrySummary),
    /** Decidir en la hoja un traspaso propuesto (020), como en Revisión. */
    confirmTransfer: (transferId: string) =>
      call(
        "POST",
        `/api/review/transfers/${encodeURIComponent(transferId)}/confirm`,
        TransferResponse,
      ),
    rejectTransfer: (transferId: string) =>
      call(
        "POST",
        `/api/review/transfers/${encodeURIComponent(transferId)}/reject`,
        TransferResponse,
      ),
    /** Qué notificar ahora: lo decide el servidor (ventana, máximo al día, agrupado). */
    getNotification: () => call("GET", "/api/alerts/notification", NotificationResponse),
    /** Confirma lo que el móvil sí enseñó (204). */
    postNotified: (body: NotifiedBody) => call("POST", "/api/alerts/notified", NoContent, { body }),
  };
}

export type PanelApi = ReturnType<typeof createPanelClient>;

/** Lo que sale de la llamada, en la forma que pide `homeView`: el panel o el error con su causa. */
export function toHomeInput(result: Result<PanelResponse>): HomeInput {
  return result.ok
    ? { status: "ok", panel: result.data }
    : { status: "error", cause: result.error.message };
}
