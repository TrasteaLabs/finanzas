import {
  type Caja,
  claveDe,
  falloDeEstado,
  SIN_CONEXION_ESCRIBIR,
  sirveLoGuardado,
} from "@finanzas/panel";
import {
  AdjustmentPreview,
  type AdjustmentRequest,
  AlertSettings,
  AlertsResponse,
  AlertView,
  AppSettings,
  type AppSettingsPut,
  AssistantProfile,
  type AssistantProfilePut,
  type BalanceSetRequest,
  BillDetail,
  type BillPeriod,
  BillProposal,
  BillsMonth,
  type CreateBillRequest,
  type EditLoanRequest,
  EditLoanResult,
  FundResponse,
  type GoalInput,
  type GoalPatch,
  GoalView,
  HomeEstimate,
  LoanDetail,
  type LoanInput,
  LoanPreview,
  LoanSummary,
  NetWorthResponse,
  Period,
  PlanResponse,
  type PutContributionRule,
  type PutHomeEstimate,
  type PutTransferRule,
  type RateChangeRequest,
  RateChangeResult,
  RecomputeResult,
  type ResolveLoanItem,
  type SimulateRequest,
  SimulateResult,
  TransferRule,
  TransferRulesResponse,
  type Valuation,
  ValuationInfo,
  type ValuationTarget,
  WeekSummary,
} from "@finanzas/schema";
import {
  ApiError,
  FlowResponse,
  OkResponse,
  PaydayCandidatesResponse,
  RemoveBillResponse,
  ReviewEntryResponse,
} from "@finanzas/schema/api";
import { z } from "zod";
import { cajaWeb, conexion } from "./conexion";

/** El cuerpo de un 400 con una frase por campo (ajustes de avisos). */
const FieldErrors = z.object({ fields: z.record(z.string(), z.string()) });

const TOKEN_KEY = "finanzas.token";

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

/** Error de la API: `status` HTTP y la frase en español que manda el servidor. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Una frase por campo cuando el servidor rechaza un formulario (`400 { error, fields }`). */
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export interface Api {
  get<S extends z.ZodType>(
    path: string,
    schema: S,
    query?: Record<string, string | undefined>,
  ): Promise<z.infer<S>>;
  send<S extends z.ZodType>(
    method: "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    schema: S,
    body?: unknown,
  ): Promise<z.infer<S>>;
  upload<S extends z.ZodType>(path: string, schema: S, form: FormData): Promise<z.infer<S>>;
}

export interface ApiOptions {
  /**
   * La caja de últimas respuestas para un token (019). Por defecto, la de IndexedDB; `null` en un
   * navegador sin ella.
   */
  caja?: (token: string) => Promise<Caja | null>;
}

const SIN_CONEXION = "No se puede conectar con el servidor. ¿Está en marcha?";

/** Lo que espera una lectura antes de darse por sin servidor y enseñar lo guardado. */
export const LECTURA_MAX_MS = 15_000; // como el móvil

/**
 * Cliente tipado: valida cada respuesta con su esquema (regla 14). Un 401 llama a `onUnauthorized`.
 *
 * Sin servidor (019): cada lectura que sale bien se guarda en la caja; si la siguiente falla por
 * falta de conexión (sin respuesta, o un 502/503/504 de lo que está delante), se devuelve la
 * guardada y `conexion` pasa a «sin conexión» con su hora, que es lo que enseña la banda. Con un
 * 401 o un error del servidor, nunca. Lo que escribe no se guarda ni se sirve de la caja.
 */
export function createApi(
  getToken: () => string | null,
  onUnauthorized: () => void,
  options: ApiOptions = {},
): Api {
  const cajaDe = options.caja ?? cajaWeb;

  /** Lo guardado para `key`, si cumple el esquema; si no hay, falla diciendo que no hay conexión. */
  async function guardada<S extends z.ZodType>(key: string, schema: S): Promise<z.infer<S>> {
    const caja = await cajaDe(getToken() ?? "").catch(() => null);
    const entry = caja?.leer(key);
    const parsed = entry === undefined ? null : schema.safeParse(entry.body);
    if (entry !== undefined && parsed?.success) {
      conexion.sinConexion(entry.savedAt);
      return parsed.data;
    }
    conexion.sinConexion(null);
    throw new ApiRequestError(0, SIN_CONEXION);
  }

  async function call<S extends z.ZodType>(
    path: string,
    schema: S,
    init: RequestInit,
    key?: string,
  ): Promise<z.infer<S>> {
    const token = getToken();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token ?? ""}`);
    // Una lectura tiene tiempo máximo: con el PC dormido o apagado detrás de Tailscale la conexión
    // se queda colgada (20 s o más) en vez de fallar, y la pantalla esperaría todo ese rato antes
    // de enseñar lo guardado. Lo que escribe no lo tiene: una importación puede tardar.
    const corte = key === undefined ? null : new AbortController();
    const timer = corte === null ? null : setTimeout(() => corte.abort(), LECTURA_MAX_MS);
    let res: Response;
    let data: unknown;
    try {
      res = await fetch(path, { ...init, headers, ...(corte ? { signal: corte.signal } : {}) });
      data = await res.json().catch(() => null);
      // El cuerpo cortado a medias (el PC se durmió respondiendo) es estar sin servidor, no un `null`.
      if (corte?.signal.aborted) throw new Error("corte");
    } catch {
      if (key !== undefined) return guardada(key, schema);
      conexion.sinConexion(null);
      throw new ApiRequestError(0, SIN_CONEXION_ESCRIBIR);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
    if (!res.ok && sirveLoGuardado(falloDeEstado(res.status, data))) {
      if (key !== undefined) return guardada(key, schema);
      conexion.sinConexion(null);
      throw new ApiRequestError(res.status, SIN_CONEXION_ESCRIBIR);
    }
    conexion.enLinea();
    if (res.status === 401) {
      onUnauthorized();
      throw new ApiRequestError(401, "El token no es válido.");
    }
    if (!res.ok) {
      const err = ApiError.safeParse(data);
      const fields = FieldErrors.safeParse(data);
      throw new ApiRequestError(
        res.status,
        err.success ? err.data.error : `Error ${res.status} del servidor.`,
        fields.success ? fields.data.fields : undefined,
      );
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success)
      throw new ApiRequestError(
        res.status,
        "La respuesta del servidor no tiene el formato esperado.",
      );
    // Solo con la sesión con la que se pidió: lo que llega tras «Salir» o con otro token no se guarda.
    if (key !== undefined && token && getToken() === token) {
      const savedAt = new Date().toISOString();
      void cajaDe(token)
        .then((caja) => caja?.guardar(key, data, savedAt))
        .catch(() => {});
    }
    return parsed.data;
  }
  return {
    get(path, schema, query = {}) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") qs.set(k, v);
      const s = qs.toString();
      return call(s ? `${path}?${s}` : path, schema, {}, claveDe(path, query));
    },
    send(method, path, schema, body) {
      return call(
        path,
        schema,
        body === undefined
          ? { method }
          : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      );
    },
    upload(path, schema, form) {
      return call(path, schema, { method: "POST", body: form });
    },
  };
}

/**
 * Acepta un aviso del fondo (`POST /api/review/fund/:id/accept`, encargo 003): una compra pasa a
 * aportación (devuelve su asiento) o una aportación prevista no hecha se archiva (`{ ok: true }`).
 */
export function acceptFundItem(api: Api, id: string) {
  return api.send(
    "POST",
    `/api/review/fund/${encodeURIComponent(id)}/accept`,
    ReviewEntryResponse.or(OkResponse),
  );
}

/** Deja una compra del fondo como está (`POST /api/review/fund/:id/reject`). */
export function rejectFundItem(api: Api, id: string) {
  return api.send("POST", `/api/review/fund/${encodeURIComponent(id)}/reject`, ReviewEntryResponse);
}

/** El fondo: posición, regla de aportación y previstas (`GET /api/fund`, encargo 003, P3). */
export function getFund(api: Api) {
  return api.get("/api/fund", FundResponse);
}

/** Define o cambia la aportación semanal (`PUT /api/fund/rule`). */
export function putFundRule(api: Api, rule: PutContributionRule) {
  return api.send("PUT", "/api/fund/rule", FundResponse, rule);
}

/** Pausa o reanuda la aportación (`POST /api/fund/rule/pause`). */
export function pauseFundRule(api: Api, paused: boolean) {
  return api.send("POST", "/api/fund/rule/pause", FundResponse, { paused });
}

/** Ajuste de participaciones: sin `confirm`, solo la diferencia; con `confirm`, lo guarda. */
export function postFundAdjustment(api: Api, request: AdjustmentRequest) {
  return api.send("POST", "/api/fund/adjustment", AdjustmentPreview, request);
}

/** Una línea por préstamo (`GET /api/loans`, encargo 006, P2). */
export function getLoans(api: Api) {
  return api.get("/api/loans", z.array(LoanSummary));
}

/** La ficha de un préstamo con su cuadro (`GET /api/loans/:id`). */
export function getLoan(api: Api, id: string) {
  return api.get(`/api/loans/${encodeURIComponent(id)}`, LoanDetail);
}

/** «La app calculaba X; tú dices Y», sin guardar nada (`POST /api/loans/preview`). */
export function previewLoan(api: Api, input: z.input<typeof LoanInput>) {
  return api.send("POST", "/api/loans/preview", LoanPreview, input);
}

/** Da de alta un préstamo y devuelve su ficha (`POST /api/loans`). */
export function createLoan(api: Api, input: z.input<typeof LoanInput>) {
  return api.send("POST", "/api/loans", LoanDetail, input);
}

/** Corrige nombre, concepto o día de cobro (024); sin `confirm`, solo la vista previa. */
export function editLoan(api: Api, id: string, request: z.input<typeof EditLoanRequest>) {
  return api.send("PATCH", `/api/loans/${encodeURIComponent(id)}`, EditLoanResult, request);
}

/** Cambia el tipo aplicado desde una cuota; sin `confirm`, solo la vista previa. */
export function changeLoanRate(api: Api, id: string, request: z.input<typeof RateChangeRequest>) {
  return api.send("POST", `/api/loans/${encodeURIComponent(id)}/rate`, RateChangeResult, request);
}

/** Pone el saldo pendiente a una fecha; sin `confirm`, solo la diferencia. */
export function setLoanBalance(api: Api, id: string, request: z.input<typeof BalanceSetRequest>) {
  return api.send("POST", `/api/loans/${encodeURIComponent(id)}/balance`, LoanPreview, request);
}

/** Resuelve un aviso de préstamo de la cola (`POST /api/review/loans/:id/resolve`, encargo 006, P3). */
export function resolveLoanItem(api: Api, id: string, request: z.input<typeof ResolveLoanItem>) {
  return api.send(
    "POST",
    `/api/review/loans/${encodeURIComponent(id)}/resolve`,
    OkResponse,
    request,
  );
}

/** Deshace la resolución de un aviso de préstamo (`POST /api/review/loans/:id/undo`). */
export function undoLoanItem(api: Api, id: string) {
  return api.send("POST", `/api/review/loans/${encodeURIComponent(id)}/undo`, OkResponse);
}

/** Las reglas «concepto → cuenta» (`GET /api/transfer-rules`, encargo 006, P4). */
export function getTransferRules(api: Api) {
  return api.get("/api/transfer-rules", TransferRulesResponse);
}

/** Activa, desactiva o cambia el texto de una regla (`PUT /api/transfer-rules/:id`). */
export function putTransferRule(api: Api, id: string, change: PutTransferRule) {
  return api.send("PUT", `/api/transfer-rules/${encodeURIComponent(id)}`, TransferRule, change);
}

/** El valor a mano de la vivienda o de una cuenta, con su fecha (`GET /api/valuations?target=`). */
export function getValuations(api: Api, target: ValuationTarget) {
  return api.get("/api/valuations", ValuationInfo, { target });
}

/** Pone un valor a mano (`PUT /api/valuations`): no crea ningún asiento. */
export function putValuation(api: Api, valuation: Valuation) {
  return api.send("PUT", "/api/valuations", ValuationInfo, valuation);
}

/** Si la vivienda se actualiza sola con el índice del INE (`GET /api/home-estimate`, encargo 021). */
export function getHomeEstimate(api: Api) {
  return api.get("/api/home-estimate", HomeEstimate);
}

/** Enciende o apaga la estimación; al encender, contesta tras consultar al INE. */
export function putHomeEstimate(api: Api, change: PutHomeEstimate) {
  return api.send("PUT", "/api/home-estimate", HomeEstimate, change);
}

/** Marca o desmarca un préstamo como la deuda de la vivienda (`POST /api/loans/:id/home`, P9). */
export function setLoanHome(api: Api, id: string, securesHome: boolean) {
  return api.send("POST", `/api/loans/${encodeURIComponent(id)}/home`, LoanDetail, {
    securesHome,
  });
}

/** Patrimonio: Tengo, Debo y el neto (`GET /api/net-worth`, encargo 006, P5). */
export function getNetWorth(api: Api) {
  return api.get("/api/net-worth", NetWorthResponse);
}

/** «¿Y si amortizo X?»: solo calcula, no apunta nada (`POST /api/loans/:id/simulate`). */
export function simulateLoan(api: Api, id: string, request: z.input<typeof SimulateRequest>) {
  return api.send("POST", `/api/loans/${encodeURIComponent(id)}/simulate`, SimulateResult, request);
}

// --- Recibos (encargo 007, P3) --------------------------------------------------------------

const billPath = (id: string) => `/api/bills/${encodeURIComponent(id)}`;

/** El mes de Recibos (`GET /api/bills?month=`); sin mes, el de hoy. */
export function getBills(api: Api, month?: string) {
  return api.get("/api/bills", BillsMonth, { month });
}

/** La hoja de un recibo (`GET /api/bills/:id`). */
export function getBill(api: Api, id: string) {
  return api.get(billPath(id), BillDetail);
}

/** Los «posibles recibos» (`GET /api/bills/proposals`). */
export function getBillProposals(api: Api) {
  return api.get("/api/bills/proposals", z.array(BillProposal));
}

/** Añade un recibo desde una propuesta o desde un movimiento (`POST /api/bills`). */
export function createBill(api: Api, request: CreateBillRequest) {
  return api.send("POST", "/api/bills", BillDetail, request);
}

/** Cambia el nombre o el periodo, o para/reactiva un recibo (`PATCH /api/bills/:id`). */
export function patchBill(
  api: Api,
  id: string,
  change: { name?: string; period?: BillPeriod; paused?: boolean; categoryId?: string | null },
) {
  return api.send("PATCH", billPath(id), BillDetail, change);
}

/** «Es el mismo que otro»: une `otherId` en `id` (`POST /api/bills/:id/merge`). */
export function mergeBills(api: Api, id: string, otherId: string) {
  return api.send("POST", `${billPath(id)}/merge`, BillDetail, { otherId });
}

/** Quita un recibo; con `dismiss`, «No es un recibo» (no vuelve a proponerse). */
export function deleteBill(api: Api, id: string, dismiss = false) {
  return api.send("DELETE", `${billPath(id)}${dismiss ? "?dismiss=1" : ""}`, RemoveBillResponse);
}

/** Deshace lo último que se hizo de un toque (`POST /api/undo/:id`, encargo 023). */
export function undoAction(api: Api, id: string) {
  return api.send("POST", `/api/undo/${encodeURIComponent(id)}`, OkResponse);
}

/** Descarta una propuesta (`POST /api/bills/proposals/dismiss`). */
export function dismissProposal(api: Api, key: string, bandCents: number) {
  return api.send("POST", "/api/bills/proposals/dismiss", OkResponse, { key, bandCents });
}

/** Deshace el descarte de una propuesta. */
export function undismissProposal(api: Api, key: string, bandCents: number) {
  return api.send("POST", "/api/bills/proposals/undismiss", OkResponse, { key, bandCents });
}

/** Los orígenes de ingresos entre los que elegir la nómina. */
export function getPaydayCandidates(api: Api) {
  return api.get("/api/bills/payday-candidates", PaydayCandidatesResponse);
}

/** Elige a mano la nómina (`PUT /api/bills/payday`). */
export function setPayday(api: Api, key: string) {
  return api.send("PUT", "/api/bills/payday", OkResponse, { key });
}

/** Vuelve a la nómina automática (`DELETE /api/bills/payday`). */
export function clearPayday(api: Api) {
  return api.send("DELETE", "/api/bills/payday", OkResponse);
}

// --- Mes de nómina (encargo 010, P2) -----------------------------------------------------------

/** Los ajustes de la app (`GET /api/settings/app`). */
export function getAppSettings(api: Api) {
  return api.get("/api/settings/app", AppSettings);
}

/** Guarda solo lo que trae (`PUT /api/settings/app`); un 400 trae la frase en `fields`. */
export function putAppSettings(api: Api, patch: AppSettingsPut) {
  return api.send("PUT", "/api/settings/app", AppSettings, patch);
}

/** El periodo de las cifras: el de hoy o el de `month` (`GET /api/period`). */
export function getPeriod(api: Api, month?: string) {
  return api.get("/api/period", Period, month === undefined ? undefined : { month });
}

// --- Avisos y resumen (encargo 008, P3) -------------------------------------------------------

/** Los avisos abiertos y los de los últimos 7 días (`GET /api/alerts`). */
export function getAlerts(api: Api) {
  return api.get("/api/alerts", AlertsResponse);
}

/** El resumen de la última semana, o `null` si aún no hay (`GET /api/alerts/week`). */
export function getWeek(api: Api) {
  return api.get("/api/alerts/week", WeekSummary.nullable());
}

/** El perfil del asistente: lo escrito y el texto exacto que verá Claude (`GET /api/assistant/profile`). */
export function getAssistantProfile(api: Api) {
  return api.get("/api/assistant/profile", AssistantProfile);
}

/** Guarda lo escrito; un texto vacío lo borra. Devuelve el perfil nuevo. */
export function putAssistantProfile(api: Api, body: AssistantProfilePut) {
  return api.send("PUT", "/api/assistant/profile", AssistantProfile, body);
}

/** Los ajustes de avisos (`GET /api/alerts/settings`). */
export function getAlertSettings(api: Api) {
  return api.get("/api/alerts/settings", AlertSettings);
}

/** Los guarda; un 400 trae `ApiRequestError.fields` con la frase de cada campo. */
export function putAlertSettings(api: Api, settings: AlertSettings) {
  return api.send("PUT", "/api/alerts/settings", AlertSettings, settings);
}

/** Vuelve a calcular los avisos ahora (`POST /api/alerts/recompute`). */
export function recomputeAlerts(api: Api) {
  return api.send("POST", "/api/alerts/recompute", RecomputeResult);
}

/** «Entendido»: el aviso no vuelve (`POST /api/alerts/:id/dismiss`). */
export function dismissAlert(api: Api, id: number) {
  return api.send("POST", `/api/alerts/${id}/dismiss`, AlertView);
}

/** «Deshacer» el «Entendido». */
export function undismissAlert(api: Api, id: number) {
  return api.send("POST", `/api/alerts/${id}/undismiss`, AlertView);
}

/** Aviso a la insignia de «Inicio» de que los avisos importantes cambiaron (tras «Entendido»…). */
export const ALERTS_CHANGED = "finanzas:alerts-changed";
export const notifyAlertsChanged = () => window.dispatchEvent(new Event(ALERTS_CHANGED));

/**
 * Aviso de que cambió un movimiento o algo de «Por decidir» (023): el número del menú, la zona y la
 * lista vuelven a pedir lo suyo en el acto, sin esperar a cambiar de pantalla.
 */
export const ENTRIES_CHANGED = "finanzas:entries-changed";
export const notifyEntriesChanged = () => window.dispatchEvent(new Event(ENTRIES_CHANGED));

// --- Objetivos, cuenta común y techo (encargo 010, P3) -----------------------------------------

/** «Adónde fue el dinero» del periodo de `month` (sin él, el de hoy): `GET /api/reports/flow`. */
export function getFlow(api: Api, month?: string) {
  return api.get("/api/reports/flow", FlowResponse, month === undefined ? undefined : { month });
}

/** La cuenta común, los objetivos y el techo (`GET /api/plan`). */
export function getPlan(api: Api) {
  return api.get("/api/plan", PlanResponse);
}

export function createGoal(api: Api, input: GoalInput) {
  return api.send("POST", "/api/goals", GoalView, input);
}

export function patchGoal(api: Api, id: string, patch: GoalPatch) {
  return api.send("PATCH", `/api/goals/${encodeURIComponent(id)}`, GoalView, patch);
}

/** Borrado lógico: «Deshacer» es `restoreGoal`. */
export function deleteGoal(api: Api, id: string) {
  return api.send("DELETE", `/api/goals/${encodeURIComponent(id)}`, OkResponse);
}

export function restoreGoal(api: Api, id: string) {
  return api.send("POST", `/api/goals/${encodeURIComponent(id)}/restore`, GoalView);
}

/** Aparta `cents` de la cuenta común; un 400 trae la frase («Solo hay N € libres…»). */
export function saveToGoal(api: Api, id: string, cents: number) {
  return api.send("POST", `/api/goals/${encodeURIComponent(id)}/save`, PlanResponse, { cents });
}

export function releaseFromGoal(api: Api, id: string, cents: number) {
  return api.send("POST", `/api/goals/${encodeURIComponent(id)}/release`, PlanResponse, { cents });
}

// --- Movimientos en CSV (encargo 010, P4; H17) --------------------------------------------------

/** Lo que queda tras bajar el CSV: el nombre del fichero y cuántas filas lleva (sin la cabecera). */
export interface CsvDownload {
  filename: string;
  rows: number;
}

/**
 * Baja `GET /api/entries.csv` con el token y lo guarda con un `<a download>`. Un fallo del
 * servidor sale con su frase (un 400 trae `{ error }`).
 */
export async function downloadEntriesCsv(query: Record<string, string>): Promise<CsvDownload> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== "") qs.set(k, v);
  const s = qs.toString();
  let res: Response;
  try {
    res = await fetch(s ? `/api/entries.csv?${s}` : "/api/entries.csv", {
      headers: { Authorization: `Bearer ${tokenStore.get() ?? ""}` },
    });
  } catch {
    throw new ApiRequestError(0, "No se puede conectar con el servidor. ¿Está en marcha?");
  }
  if (!res.ok) {
    const data: unknown = await res.json().catch(() => null);
    const err = ApiError.safeParse(data);
    throw new ApiRequestError(
      res.status,
      err.success ? err.data.error : `Error ${res.status} del servidor.`,
    );
  }
  const blob = await res.blob();
  const text = await blob.text();
  const filename =
    /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ??
    "movimientos.csv";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return { filename, rows: csvRecordCount(text) };
}

/**
 * Los movimientos de un CSV: los registros menos la cabecera. Un salto de línea entre comillas
 * (un concepto con varias líneas) no separa registros, y una última línea vacía no cuenta.
 */
export function csvRecordCount(text: string): number {
  let records = 0;
  let inQuotes = false;
  let pending = false;
  for (const ch of text) {
    if (ch === '"') {
      inQuotes = !inQuotes;
      pending = true;
    } else if (ch === "\n" && !inQuotes) {
      records++;
      pending = false;
    } else if (ch !== "\r" || inQuotes) {
      pending = true;
    }
  }
  if (pending) records++;
  return Math.max(0, records - 1);
}
